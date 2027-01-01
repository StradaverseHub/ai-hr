/** The Executive Chairman's review page, worked out from the rows `app.onehr_ye_chair_read` gives (OneHR `_chair_people`,
 * `_chair_units_text`, `_chair_scope`). Pure: who takes part, the joined units and the final bands each keep their one home. */
import { chairLeavesUnmoderated, type ChairSeat } from './chair-model';
import { CHAIR_SOURCE, type EffectiveBand } from './core-bands';
import { mytDate } from './notice-bar';
import { properName } from './source-guards';
import { calibJoin, displayBg, displayCompany, displayMapOf, type UnitEnv } from './yearend-calibration-unit-model';
import { talentCategory } from './yearend-talent-move-model';
import { inPopulation, PM_LABEL_NAMES, populationFacts, type PopulationTables } from './yearend-tbox-round2-read-service';

export interface ChairPersonRow {
  id: number; role: string; business_group: string; company: string | null; department: string | null; job_grade: string | null;
  manager_id: number | null; left_at: string | null; is_demo: number | null; user_role_id: number | null; years_of_service: number | null;
  confirmed: boolean; released: boolean; full_name: string | null; employee_id: string | null; job_title: string | null;
  /** Their line manager's name, only where released. */
  manager_name: string | null;
}
type Rows = readonly Record<string, unknown>[];
export interface ChairRead {
  me: number | null;
  cycle: ({ id: number; name: string } & Record<string, unknown>) | null;
  open: boolean;
  released_at: string | null;
  people: readonly ChairPersonRow[];
  exclusions: Rows; offline: Rows; participants: Rows; roles: Rows; role_modules: Rows; settings: Rows; joins: Rows;
  unit_locks: readonly { business_group: string; company: string }[];
  whole_locks: readonly string[];
}
/** A person's two bands as they stand now. */
export type ChairBands = ReadonlyMap<number, { pm: EffectiveBand; pot: EffectiveBand }>;

export type ChairPerson = {
  id: number; name: string; employeeId: string; title: string; group: string; unit: string; company: string; department: string;
  grade: string | null; performance: string; potential: string; category: string;
  /** Nobody moderates this person's KPIs: they report to him and his Moderate switch is off. */
  noModerator: boolean;
};
export type ChairUnit = { key: string; label: string; locked: boolean; n: number };
export type ChairGroup = {
  key: string; label: string; released: boolean; units: ChairUnit[];
  n: number; superStar: number; star: number; solidCore: number; pip: number;
};
export type ChairReview = { cycle: string | null; releasedAt: string | null; groups: ChairGroup[]; people: ChairPerson[] };

const FINAL_SOURCES: ReadonlySet<string> = new Set(['bgceo', 'group', CHAIR_SOURCE, 'super']);
const PERFORMANCE: ReadonlySet<string> = new Set(['UA', 'BE', 'ME', 'AE', 'OU']);
const POTENTIAL: ReadonlySet<string> = new Set(['High', 'Mid', 'Low']);
const lower = (s: string) => s.toLowerCase();
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `_myt_date_str`: a stored UTC time as its Malaysian day; a bare date is a day already. */
export const releaseDay = (v: string | null): string | null =>
  !v ? null : v.length <= 10 ? v : mytDate(new Date(`${v.slice(0, 19).replace(' ', 'T')}Z`));

/** Everyone the cycle's population rule lets in, his own row included: the groups and units are counted over them. */
export function chairPopulation(r: ChairRead, nowMs: number = Date.now()): ChairPersonRow[] {
  if (!r.open || !r.cycle) return [];
  const facts = populationFacts({
    cycles: [r.cycle], cycle_exclusions: r.exclusions, offline_results: r.offline, cycle_participants: r.participants,
    user_roles: r.roles, user_role_modules: r.role_modules, app_settings: r.settings,
  } as unknown as PopulationTables, nowMs);
  // The rule compares a date with today; the read says only whether the date has come.
  return r.people.filter((p) => inPopulation({ ...p, confirmation_date: p.confirmed ? '0001-01-01' : null }, facts, { bgceoBox: false }));
}

export function chairReview(r: ChairRead, population: readonly ChairPersonRow[], bands: ChairBands, seat: ChairSeat): ChairReview {
  const cid = r.cycle?.id ?? null;
  const env: UnitEnv = { w: { users: [], calib_unit_joins: r.joins as never }, calibu: false, cache: new Map() };
  const maps = displayMapOf(env);
  const whole = new Set(r.whole_locks);
  const lockedUnits = new Set(r.unit_locks.map((l) => JSON.stringify([l.business_group, l.company])));
  const groups = new Map<string, ChairGroup & { byKey: Map<string, ChairUnit> }>();
  const group = (bg: string) => {
    let g = groups.get(bg);
    if (!g) {
      g = { key: bg, label: displayBg(maps, bg) || bg, released: false, units: [], n: 0, superStar: 0, star: 0, solidCore: 0, pip: 0, byKey: new Map() };
      groups.set(bg, g);
    }
    return g;
  };
  // Units calibrated together are one unit, under their lead.
  const unitKey = (bg: string, company: string) => calibJoin(env, cid, bg, company)?.lead ?? company;
  for (const p of population) {
    if (!p.company) continue;
    const bg = p.business_group;
    const g = group(bg);
    const key = unitKey(bg, p.company);
    if (g.byKey.has(key)) continue;
    g.byKey.set(key, {
      key, label: calibJoin(env, cid, bg, key)?.label || displayCompany(maps, bg, key) || key,
      locked: whole.has(bg) || lockedUnits.has(JSON.stringify([bg, key])), n: 0,
    });
  }

  // The seat speaks in employment ids and these rows in Year-End ids: his own id stands for his seat.
  const seatId = (id: number | null) => (id === null ? null : id === r.me ? seat.chair : String(id));
  const people: ChairPerson[] = [];
  for (const p of population) {
    if (!p.released || p.id === r.me) continue;
    const b = bands.get(p.id);
    const pm = b?.pm.band ?? '';
    const pot = b?.pot.band ?? '';
    if (!b || !PERFORMANCE.has(pm) || !POTENTIAL.has(pot) || !FINAL_SOURCES.has(b.pm.source) || !FINAL_SOURCES.has(b.pot.source)) continue;
    const category = talentCategory(pm, pot) ?? '';
    const g = group(p.business_group);
    const unit = p.company ? unitKey(p.business_group, p.company) : '';
    g.released = true;
    g.n += 1;
    if (category === 'Super Star') g.superStar += 1;
    else if (category === 'Star') g.star += 1;
    else if (category === 'PIP/Improvement') g.pip += 1;
    else g.solidCore += 1;
    const u = g.byKey.get(unit);
    if (u) u.n += 1;
    people.push({
      id: p.id, name: p.full_name ?? '', employeeId: p.employee_id ?? '', title: String(properName(p.job_title ?? '')),
      group: p.business_group, unit, company: displayCompany(maps, p.business_group, p.company) ?? '',
      department: String(properName(p.department ?? '')), grade: p.job_grade, performance: pm, potential: pot, category,
      noModerator: chairLeavesUnmoderated(seat, seatId(p.id), seatId(p.manager_id)),
    });
  }
  people.sort((a, b) => order(lower(a.name), lower(b.name)) || a.id - b.id);
  return {
    cycle: r.cycle?.name ?? null,
    releasedAt: releaseDay(r.released_at),
    people,
    groups: [...groups.values()]
      .sort((a, b) => Number(b.released) - Number(a.released) || b.n - a.n || order(lower(a.label), lower(b.label)))
      .map(({ byKey, ...g }) => ({ ...g, units: [...byKey.values()].sort((a, b) => order(lower(a.label), lower(b.label))) })),
  };
}

export type ChairPick = { group?: string | null; unit?: string | null };
export type ChairView = {
  cycle: string | null; releasedAt: string | null;
  /** The pick as it was taken: '' is every group, or every unit. */
  group: string; unit: string; label: string | null;
  /** Nothing of this pick is released: no count and no name comes with it. */
  notReleased: boolean;
  /** `n` is null for a group with nothing released. */
  groups: { key: string; label: string; released: boolean; n: number | null }[];
  units: ChairUnit[];
  unitsLocked: number; unitsAll: number;
  totals: { n: number; superStar: number; star: number; solidCore: number; pip: number } | null;
  people: ChairPerson[];
};

/** `_chair_scope` and the card's data. An unknown group or unit widens the pick; a group with nothing released stays picked. */
export function chairView(r: ChairReview, pick: ChairPick = {}): ChairView {
  const g = r.groups.find((x) => x.key === pick.group) ?? null;
  const unit = g?.released ? g.units.find((u) => u.key === pick.unit) ?? null : null;
  const notReleased = g ? !g.released : !r.groups.some((x) => x.released);
  const people = notReleased ? [] : r.people.filter((p) => (!g || p.group === g.key) && (!unit || p.unit === unit.key));
  const count = (category: string) => people.filter((p) => p.category === category).length;
  const counted = (g ? [g] : r.groups.filter((x) => x.released)).flatMap((x) => x.units);
  const [superStar, star, pip] = [count('Super Star'), count('Star'), count('PIP/Improvement')];
  return {
    cycle: r.cycle, releasedAt: r.releasedAt, group: g?.key ?? '', unit: unit?.key ?? '', label: unit?.label ?? g?.label ?? null, notReleased,
    groups: r.groups.map((x) => ({ key: x.key, label: x.label, released: x.released, n: x.released ? x.n : null })),
    units: g?.released ? g.units : [],
    unitsLocked: counted.filter((u) => u.locked).length, unitsAll: counted.length,
    totals: notReleased ? null : { n: people.length, superStar, star, pip, solidCore: people.length - superStar - star - pip },
    people,
  };
}

export type ChairSummary = {
  name: string; kpiBand: string; potentialBand: string; talentStatus: string;
  jobTitle: string; unit: string; businessGroup: string; lineManager: string;
};

/** `chair_person_summary`: these facts and nothing else. No remark, 360 line, KPI line, competency, Career Plan or past
 * talent status. Null for anyone who is not on his box. */
export function chairSummary(r: ChairRead, review: ChairReview, id: number): ChairSummary | null {
  const p = review.people.find((x) => x.id === id);
  if (!p) return null;
  const g = review.groups.find((x) => x.key === p.group);
  return {
    name: p.name, kpiBand: `${p.performance} (${PM_LABEL_NAMES[p.performance] ?? p.performance})`, potentialBand: p.potential,
    talentStatus: p.category, jobTitle: p.title, unit: g?.units.find((u) => u.key === p.unit)?.label ?? '',
    businessGroup: g?.label ?? '', lineManager: r.people.find((x) => x.id === id)?.manager_name ?? '',
  };
}

export type ChairStars = {
  /** The group it was narrowed to, as it shows; null for every group. */
  scope: string | null; group: string; unit: string;
  /** In the file's column order: name, employee ID, job title, business group, unit, department, job grade, line manager,
   * KPI band, potential band, talent status. */
  rows: string[][];
};

/** `chair_stars_download`: the Stars and Super Stars of the pick the page shows, in the record's own spelling. */
export function chairStars(r: ChairRead, review: ChairReview, pick: ChairPick = {}): ChairStars {
  const view = chairView(review, pick);
  const raw = new Map(r.people.map((p) => [p.id, p]));
  const sorted = view.people.filter((p) => p.category === 'Super Star' || p.category === 'Star')
    .sort((a, b) => order(lower(a.group), lower(b.group)) || order(lower(a.unit), lower(b.unit)) || order(lower(a.name), lower(b.name)) || a.id - b.id);
  return {
    scope: view.group ? view.groups.find((g) => g.key === view.group)?.label ?? view.group : null, group: view.group, unit: view.unit,
    rows: sorted.map((p) => {
      const u = raw.get(p.id)!;
      return [p.name, p.employeeId, u.job_title ?? '', u.business_group, u.company ?? '', u.department ?? '', u.job_grade ?? '',
        u.manager_name ?? '', p.performance, p.potential, p.category];
    }),
  };
}
