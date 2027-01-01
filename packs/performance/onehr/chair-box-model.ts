/** What the Chairman's Talent Box page shows over his review (OneHR `_chair_box_payload`): the people Group People rated offline, in
 * its cells and counts only, and the filter line (`calib_chain`, `_chair_offline_people`). Pure. The review itself never holds
 * somebody offline, so the summary, the stars file, the insight and the chat, which read the review, cannot either. */
import { CHAIR_FILTERS, type ChairFilter } from './chair-model';
import { chairView, type ChairPerson, type ChairPick, type ChairRead, type ChairReview, type ChairView } from './chair-review-model';
import { properName } from './source-guards';
import { calibJoin, displayCompany, displayMapOf, type UnitEnv } from './yearend-calibration-unit-model';
import { TALENT_CATEGORY_ORDER } from './yearend-tbox-enforce-model';
import { talentCategory } from './yearend-talent-move-model';

export interface ChairBoxMore {
  filters: readonly string[];
  offline: readonly { id: number; name: string | null; business_group: string; company: string; department: string | null; job_grade: string | null;
    performance: string; potential: string; label: string | null }[];
  places: readonly { id: number; cost_centre: string; branch: string }[];
}
export const NO_MORE: ChairBoxMore = { filters: [], offline: [], places: [] };
export type ChairPicks = Partial<Record<ChairFilter, readonly string[]>>;
export type ChairBoxPerson = ChairPerson & { offline: boolean };
export type ChairChip = {
  key: ChairFilter;
  /** What is picked, in the order it was picked; `NOT_SET` is the people with none. */
  values: string[];
  /** The label of the one value picked; null for several, none, or only "not set". */
  one: string | null;
  options: { key: string; label: string; n: number }[];
  /** How many have none; 0 offers no such choice. */
  notSet: number;
};
export type ChairBoxView = Omit<ChairView, 'people'> & {
  people: ChairBoxPerson[];
  /** The filters to name while no group is picked. */
  hint: ChairFilter[];
  chips: ChairChip[];
};

export const NOT_SET = '~none';
const PICKS_CAP = 40;
const GRADES = [['12-14', 12, 14, '12–14'], ['15-18', 15, 18, '15–18'], ['19-', 19, Infinity, '19+']] as const;
const lower = (s: string) => s.toLowerCase();
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `_chair_offline_people`, asked again of the review: a group with somebody released, a unit that is there and locked, once each. */
export function chairOffline(read: ChairRead, review: ChairReview, more: ChairBoxMore): ChairBoxPerson[] {
  const env: UnitEnv = { w: { users: [], calib_unit_joins: read.joins as never }, calibu: false, cache: new Map() };
  const maps = displayMapOf(env);
  const seen = new Set(review.people.map((p) => p.id));
  const out: ChairBoxPerson[] = [];
  for (const o of more.offline) {
    const g = review.groups.find((x) => x.key === o.business_group);
    const unit = calibJoin(env, read.cycle?.id ?? null, o.business_group, o.company)?.lead ?? o.company;
    if (!g?.released || !g.units.some((u) => u.key === unit && u.locked) || o.id === read.me || seen.has(o.id)) continue;
    seen.add(o.id);
    out.push({
      id: o.id, name: o.name ?? '', employeeId: '', title: '', group: g.key, unit, company: displayCompany(maps, g.key, o.company) ?? '',
      department: String(properName(o.department ?? '')), grade: o.job_grade, performance: o.performance, potential: o.potential,
      category: o.label && TALENT_CATEGORY_ORDER.includes(o.label) ? o.label : talentCategory(o.performance, o.potential) ?? '',
      noModerator: false, offline: true,
    });
  }
  return out.sort((a, b) => order(lower(a.name), lower(b.name)) || a.id - b.id);
}

type Value = { key: string; label: string };
function gradeOf(grade: string | null): Value {
  const v = (grade ?? '').trim();
  const band = /^\d+$/.test(v) ? GRADES.find(([, from, to]) => Number(v) >= from && Number(v) <= to) : undefined;
  return band ? { key: band[0], label: band[3] } : { key: 'other', label: '' };
}
const gradeRank = (key: string) => { const i = GRADES.findIndex(([k]) => k === key); return i < 0 ? GRADES.length : i; };

/** `calib_chain`: each filter counts the people the earlier ones leave; a value nobody there has is dropped, so it never widens
 * the list. Any of a filter's values, all of the filters. */
export function chairChain(pool: readonly ChairBoxPerson[], filters: readonly ChairFilter[], picks: ChairPicks,
  value: (p: ChairBoxPerson, key: ChairFilter) => Value): { chips: ChairChip[]; people: ChairBoxPerson[] } {
  const chips: ChairChip[] = [];
  let left = [...pool];
  for (const key of filters) {
    const options = new Map<string, { key: string; label: string; n: number }>();
    let notSet = 0;
    for (const p of left) {
      const v = value(p, key);
      if (!v.key) { notSet += 1; continue; }
      const have = options.get(v.key);
      if (have) have.n += 1; else options.set(v.key, { ...v, n: 1 });
    }
    // A department has no "not set" choice, as in OneHR.
    if (key === 'dept') notSet = 0;
    const wanted = [...new Set(picks[key] ?? [])].filter((v) => v.length <= 300).slice(0, PICKS_CAP);
    const values = wanted.filter((v) => options.has(v) || (v === NOT_SET && notSet > 0));
    if (options.size + (notSet ? 1 : 0) < 2 && !values.length) continue;
    chips.push({
      key, values, one: values.length === 1 ? options.get(values[0]!)?.label ?? null : null, notSet,
      options: [...options.values()].sort((a, b) => (key === 'jg' ? gradeRank(a.key) - gradeRank(b.key) : order(lower(a.label), lower(b.label)) || order(a.key, b.key))),
    });
    if (values.length) left = left.filter((p) => values.includes(value(p, key).key || NOT_SET));
  }
  return { chips, people: left };
}

/** The page's box. The offline people join a group's and a unit's count and the cells; the filters narrow what the pick already
 * shows, and only inside one released group. */
export function chairBoxView(read: ChairRead, review: ChairReview, more: ChairBoxMore, pick: ChairPick = {}, picks: ChairPicks = {}): ChairBoxView {
  const base = chairView(review, pick);
  const offline = chairOffline(read, review, more);
  const filters = CHAIR_FILTERS.filter((k) => more.filters.includes(k));
  const all: ChairBoxPerson[] = base.notReleased ? [] : [
    ...base.people.map((p) => ({ ...p, offline: false })),
    ...offline.filter((p) => (!base.group || p.group === base.group) && (!base.unit || p.unit === base.unit)),
  ].sort((a, b) => order(lower(a.name), lower(b.name)) || a.id - b.id);
  const rows = new Map(read.people.map((p) => [p.id, p]));
  const away = new Map(more.offline.map((p) => [p.id, p]));
  const places = new Map(more.places.map((p) => [p.id, p]));
  const value = (p: ChairBoxPerson, key: ChairFilter): Value => {
    if (key === 'jg') return gradeOf(p.grade);
    if (key === 'dept') {
      const raw = ((p.offline ? away.get(p.id) : rows.get(p.id))?.department ?? '').trim();
      return { key: raw, label: String(properName(raw)) };
    }
    const raw = (key === 'cc' ? places.get(p.id)?.cost_centre : places.get(p.id)?.branch) ?? '';
    return { key: raw.trim(), label: raw.trim() };
  };
  const { chips, people } = base.group ? chairChain(all, filters, picks, value) : { chips: [], people: all };
  const count = (category: string) => people.filter((p) => p.category === category).length;
  const [superStar, star, pip] = [count('Super Star'), count('Star'), count('PIP/Improvement')];
  return {
    ...base, people, chips, hint: base.group || base.notReleased ? [] : filters,
    groups: base.groups.map((g) => (g.n === null ? g : { ...g, n: g.n + offline.filter((p) => p.group === g.key).length })),
    units: base.units.map((u) => ({ ...u, n: u.n + offline.filter((p) => p.group === base.group && p.unit === u.key).length })),
    totals: base.totals && { n: people.length, superStar, star, pip, solidCore: people.length - superStar - star - pip },
  };
}
