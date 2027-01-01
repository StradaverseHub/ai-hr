/** The Executive Chairman's talent chat and the insight over his Talent Box (live OneHR's `_ec_*`, `ec_talent` and the counts of
 * `_chair_insight_compute`), without a model: the message is read by rule, the tools work the answer out, and every number shown comes
 * from them. Pure: the service reads, this decides. What it never holds, so can never say: a 360 rater or remark, a KPI line, a
 * competency answer, Career Plan text, an AI chat,
 * and a result not released to leaders. Earlier Year-Ends' talent status comes in from app.onehr_chair_talent_past, for him alone. */
import { careerRoutes, requiredSkills, resolveTechnicalProfile } from './career-model';
import { PM_LABEL_NAMES } from './yearend-tbox-round2-read-service';
import { releaseDay, type ChairPerson, type ChairRead, type ChairReview } from './chair-review-model';
import type { Policy } from './model';
import { AGENT_SCOPE_GUARD } from './midyear-agent-text';
import { properName } from './source-guards';
import { sourceFigure, sourceRound } from './source-numeric';
import { displayBg, displayCompany, displayMapOf } from './yearend-calibration-unit-model';

export const CHAIR_TALENT = { minGrade: 12, maxGrade: 23, perMinute: 6, listMax: 25, listDefault: 10, fitGrade: 18, coverMin: 70, messageMax: 600 } as const;
/** The chips he can press first. They are sent as they stand, so the reader below knows each of them. */
export const CHAIR_CHIPS = ['Who are our key people?', 'Who could fit a new role I describe?',
  `Show the Stars and Super Stars at JG ${CHAIR_TALENT.fitGrade} and above`, 'Compare two people'] as const;
const FIRST = 'Open the first person', TOP_TWO = 'Compare the top two', FIND = 'Yes, find people', SKILLS = 'Change the skills', GRADE = 'Change the grade';

/** The screen's words: `onehr.chairTalent.say`. */
export type Say = (key: string, values?: Record<string, string | number>) => string;
type Profile = Policy['profiles'][number];
/** One row of app.onehr_chair_talent_people(). */
export type TalentRow = {
  id: number; employment: string | null; company_id: string | null; name: string | null; eid: string | null; title: string | null;
  department: string | null; grade: number; group: string; company: string | null; manager: string | null; joined: string | null; service: number | null;
};
export type TalentJobs = Pick<Policy, 'profiles' | 'skills' | 'careerRoutes'> & { keyRule: Record<string, string> };
export type KeyRule = { years: number; grade: number; sole: boolean };
/** One Year-End's status. `imported`: Group People's own record from before OneHR. */
export type Talent = { year: number; status: string; performance: string; potential: string; imported: boolean };
/** Earlier Year-Ends, as app.onehr_chair_talent_past gives them: newest first for each person, his own reach only. `ref` is the newest. */
export type TalentPast = { ref: number | null; rows: { id: number; year: number; status: string; performance: string | null; potential: string | null; imported: boolean }[] };
/** The Year-End the insight falls back to before this one's first release (app.onehr_chair_talent_last): `records` when it is Group People's
 * records and not a release. Nobody is named in it. */
export type TalentLast = { year: number; records: boolean; label: string | null; released_at: string | null; next: string | null;
  people: { id: number; group: string; company: string | null; department: string | null; status: string }[]; past: { id: number; year: number; status: string }[] };
export const NO_PAST: TalentPast = { ref: null, rows: [] };
type Person = {
  id: number; employment: string; name: string; eid: string; title: string; rawTitle: string; department: string; grade: number;
  group: string; groupKey: string; unit: string; unitKey: string; manager: string; years: number | null; yearsWord: string;
  profile: Profile | null; skills: Record<string, number> | null;
  /** Every Year-End on record, newest first; `talent` is the newest. */
  history: Talent[]; talent: Talent | null;
};
export type TalentWorld = {
  people: Person[]; byId: Map<number, Person>; profiles: Profile[]; routes: NonNullable<Policy['careerRoutes']>;
  /** Every active skill of the job architecture: lower-case title to the title as it is spelt. */
  skills: Map<string, string>; levels: Map<string, number>;
  /** The Year-End the key-person rule runs to. */
  year: number | null; rule: KeyRule; keys: Map<number, string>;
};

// ---- what he can see ----------------------------------------------------------------------------------------------------------
const flat = (v: unknown) => String(v ?? '').split(/\s+/).filter(Boolean).join(' ');
const low = (v: unknown) => flat(v).toLowerCase();

/** `_ec_years`: from the joined date to today in Malaysia, else the roster's own count, one decimal. `today` is YYYY-MM-DD. */
export function yearsWithUs(joined: string | null, service: number | null, today: string): number | null {
  const day = (joined ?? '').slice(0, 10);
  if (/^\d{4}-\d\d-\d\d$/.test(day) && day <= today) return sourceFigure((Date.parse(today) - Date.parse(day)) / 86_400_000 / 365.25, 1);
  return service == null ? null : sourceFigure(Number(service), 1);
}
/** `person_service`'s length, in words. */
export function yearsWord(joined: string | null, service: number | null, today: string, say: Say): string {
  const day = (joined ?? '').slice(0, 10);
  if (/^\d{4}-\d\d-\d\d$/.test(day)) {
    if (day > today) return say('notOnRecord');
    const at = (d: string) => d.split('-').map(Number) as [number, number, number];
    const [y1, m1, d1] = at(day), [y2, m2, d2] = at(today), months = (y2 - y1) * 12 + m2 - m1 - (d2 < d1 ? 1 : 0);
    const years = Math.floor(months / 12), rest = months % 12;
    return [years ? say('years', { n: years }) : '', rest ? say('months', { n: rest }) : ''].filter(Boolean).join(' ') || say('underMonth');
  }
  if (service == null) return say('notOnRecord');
  return service >= 1 ? say('aboutYears', { n: Math.trunc(service) }) : say('underYear');
}

/** `ec_key_rule`: as saved, else 2 Year-Ends, JG 18, sole holder. */
export function keyRule(saved: Record<string, string>): KeyRule {
  const num = (key: string, lo: number, hi: number, otherwise: number) => {
    const v = saved[key]?.trim() ? Math.trunc(Number(saved[key])) : NaN;
    return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : otherwise;
  };
  return { years: num('ec_key_min_years', 1, 10, 2), grade: num('ec_key_min_grade', CHAIR_TALENT.minGrade, CHAIR_TALENT.maxGrade, 18), sole: saved.ec_key_sole_holder !== '0' };
}
export const keyRuleWords = (r: KeyRule, say: Say) => say(r.sole ? 'keyRuleSole' : 'keyRule', { years: r.years, grade: r.grade });

/** `_ec_match`: the share of a role's skills that a person's own job already asks, by skill title. Never "ready". */
export type Match = { shared: number; total: number; pct: number | null; gaps: string[] };
export function skillsMatch(have: Record<string, number> | null, need: Record<string, number>): Match {
  const titles = Object.keys(need), gaps = titles.filter((t) => !have || !Object.hasOwn(have, t)).sort();
  const shared = titles.length - gaps.length;
  return { shared, total: titles.length, pct: titles.length ? sourceRound((100 * shared) / titles.length) : null, gaps };
}

/** Everyone in reach with the job profile Group People mapped them to. A profile matched on the title alone, or picked by the person in
 * the Career Plan, is a guess here and is not used (`_ec_profiles`). */
export function talentWorld(rows: readonly TalentRow[], jobs: TalentJobs, review: ChairReview, cycleYear: number | null, past: TalentPast, today: string, say: Say): TalentWorld {
  const maps = displayMapOf({ w: { users: [], calib_unit_joins: [] as never }, calibu: false, cache: new Map() });
  const profiles = jobs.profiles.filter((p) => p.active !== false);
  const assigned = new Map<string, Profile[]>(), titled = new Map<string, Profile[]>();
  const push = (m: Map<string, Profile[]>, key: string, p: Profile) => { const a = m.get(key); if (a) a.push(p); else m.set(key, [p]); };
  for (const p of profiles) {
    for (const e of p.employmentIds ?? []) push(assigned, e, p);
    if (!p.employmentIds?.length && p.jobTitle) push(titled, p.jobTitle.trim(), p);
  }
  const needs = new Map<string, Record<string, number>>();
  const needOf = (p: Profile) => { let n = needs.get(p.id); if (!n) needs.set(p.id, n = requiredSkills(p)); return n; };
  const profileOf = (r: TalentRow): Profile | null => {
    if (!r.employment || !r.company_id) return null;
    const near = [...(assigned.get(r.employment) ?? []), ...(titled.get((r.title ?? '').trim()) ?? [])];
    if (!near.length) return null;
    try {
      const hit = resolveTechnicalProfile(near, { companyId: r.company_id, employmentId: r.employment, department: r.department ?? '', title: r.title ?? '', grade: String(r.grade) });
      return hit && (hit.source === 'assigned' || hit.source === 'roster') ? hit.profile : null;
    } catch { return null; /* two profiles assigned: none of them is his to guess at */ }
  };
  // `_chair_talent_view`: this cycle's Year-End once anyone in it is released to leaders, else the newest earlier one.
  const year = review.people.length ? cycleYear : past.ref;
  const earlier = new Map<number, Talent[]>();
  for (const { id, performance, potential, ...r } of past.rows) {
    const one = { ...r, performance: performance ? PM_LABEL_NAMES[performance] ?? performance : '', potential: potential ?? '' };
    const all = earlier.get(id); if (all) all.push(one); else earlier.set(id, [one]);
  }
  const released = new Map<number, ChairPerson>(review.people.map((p) => [p.id, p]));
  const people = rows.map((r): Person => {
    const profile = profileOf(r), need = profile ? needOf(profile) : {}, now = released.get(r.id);
    const history: Talent[] = [...(now && cycleYear ? [{ year: cycleYear, status: now.category, performance: PM_LABEL_NAMES[now.performance] ?? now.performance, potential: now.potential, imported: false }] : []),
      ...(earlier.get(r.id) ?? [])];
    return {
      id: r.id, employment: r.employment ?? '', name: r.name ?? '', eid: r.eid ?? '', title: properName(r.title ?? ''), rawTitle: r.title ?? '',
      department: r.department ?? '', grade: r.grade, groupKey: r.group, group: displayBg(maps, r.group) || r.group,
      unitKey: r.company ?? '', unit: displayCompany(maps, r.group, r.company) || '', manager: r.manager ?? '',
      years: yearsWithUs(r.joined, r.service, today), yearsWord: yearsWord(r.joined, r.service, today, say),
      profile, skills: Object.keys(need).length ? need : null,
      history, talent: history[0] ?? null,
    };
  });
  const skills = new Map<string, string>(), levels = new Map<string, number>();
  for (const s of [...(jobs.skills ?? []), ...profiles.flatMap((p) => p.competencies)]) {
    const title = flat(s.skillTitle), key = title.toLowerCase();
    if (!title) continue;
    if (!skills.has(key)) skills.set(key, s.skillTitle!.trim());
    levels.set(key, Math.max(levels.get(key) ?? 0, s.skillLevel ?? 0));
  }
  const rule = keyRule(jobs.keyRule);
  const holder = (p: Person) => p.profile ? `p${p.profile.id}` : `t${low(p.rawTitle)}|${low(p.department)}|${p.grade}`;
  const holders = new Map<string, number>();
  for (const p of people) holders.set(holder(p), (holders.get(holder(p)) ?? 0) + 1);
  const keys = new Map<number, string>();
  // A Star or Super Star in each of the last Year-Ends the rule asks for, the newest included; a year not on record breaks the run.
  const star = (p: Person, y: number) => p.history.some((h) => h.year === y && STARS.has(h.status));
  if (year) for (const p of people) {
    if (p.grade < rule.grade || !Array.from({ length: rule.years }, (_, i) => year - i).every((y) => star(p, y)) || (rule.sole && holders.get(holder(p)) !== 1)) continue;
    const role = properName(p.profile ? p.profile.jobTitle ?? p.profile.name : p.rawTitle);
    const sole = rule.sole && !!role;
    keys.set(p.id, rule.years > 1 ? say(sole ? 'keyWhyRunSole' : 'keyWhyRun', { years: rule.years, from: String(year - rule.years + 1), to: String(year), grade: p.grade, role })
      : say(sole ? 'keyWhySole' : 'keyWhy', { year: String(year), grade: p.grade, role }));
  }
  return { people, byId: new Map(people.map((p) => [p.id, p])), profiles, routes: jobs.careerRoutes ?? [], skills, levels, year, rule, keys };
}
const STARS = new Set(['Star', 'Super Star']);
const RANK: Record<string, number> = { 'Super Star': 4, Star: 3, 'Solid Core': 2, 'PIP/Improvement': 1 };

// ---- what a reply draws -------------------------------------------------------------------------------------------------------
export type PersonRow = {
  id: number; name: string; eid: string; title: string; grade: number; unit: string; group: string; yearsWord: string; key: boolean;
  talent: string; match: string; gaps: string[]; gapsMore: number; incumbent: boolean;
};
export type NextRole = { title: string; grade: string; match: string; gaps: string[]; gapsMore: number };
export type PersonCard = PersonRow & { manager: string; keyWhy: string; jobProfile: string; history: Talent[]; nextRoles: NextRole[] };
export type RoleReading = { title: string; gradeMin: number; gradeMax: number | null; skills: string[]; newSkills: string[] };
export type ChairRender =
  | { type: 'shortlist'; title: string; total: number; rows: PersonRow[]; hasMatch: boolean; note: string }
  | { type: 'person'; person: PersonCard }
  | { type: 'role'; reading: RoleReading }
  | { type: 'keyPeople'; rule: string; total: number; rows: (PersonRow & { why: string; cover: string; uncovered: boolean })[] }
  | { type: 'compare'; names: string[]; rows: { label: string; values: string[] }[] }
  | { type: 'link'; label: string; href: string };
/** What the browser hands back with the next message. Every id in it is looked up in his reach again. */
export type ChairState = { listed: number[]; reading: RoleReading | null; waiting: 'skills' | 'grade' | 'role' | 'people' | null };
export const EMPTY_STATE: ChairState = { listed: [], reading: null, waiting: null };
/** `listed` counts the people of a list; `opened` is each person whose record was shown. Both go to the audit log. */
export type ToolResult = {
  say: string; render?: ChairRender; quick: string[]; state: ChairState; tool: string; found?: number; opened?: string[]; how?: 'opened' | 'compared';
};

/** `_ec_talent_line`: the newest Year-Ends, three in a list and six on a person's own card. */
const talentLine = (p: Person, say: Say, years = 3) => p.history.slice(0, years).map((h) => `${h.year} ${h.status}`).join(', ') || say('noRecord');
function personRow(w: TalentWorld, p: Person, say: Say, m?: Match, incumbent = false): PersonRow {
  return {
    id: p.id, name: p.name, eid: p.eid, title: p.title, grade: p.grade, unit: p.unit, group: p.group, yearsWord: p.yearsWord, key: w.keys.has(p.id),
    talent: talentLine(p, say), match: m?.total ? say('skillsMatch', { shared: m.shared, total: m.total }) : '', gaps: m?.gaps.slice(0, 3) ?? [],
    gapsMore: Math.max(0, (m?.gaps.length ?? 0) - 3), incumbent,
  };
}
/** `_ec_next_roles`: the two closest next roles by the Career Plan's own route reader, with no personal answers. */
function nextRoles(w: TalentWorld, p: Person, say: Say): NextRole[] {
  if (!p.profile) return [];
  return careerRoutes(p.profile, w.profiles, {}, w.routes, 6).slice(0, 2).map(({ profile }) => {
    const m = skillsMatch(p.skills, requiredSkills(profile));
    return { title: properName(profile.jobTitle ?? profile.name), grade: flat(profile.grade), match: m.total ? say('skillsMatch', { shared: m.shared, total: m.total }) : '',
      gaps: m.gaps.slice(0, 3), gapsMore: Math.max(0, m.gaps.length - 3) };
  });
}
const personCard = (w: TalentWorld, p: Person, say: Say): PersonCard => ({
  ...personRow(w, p, say), manager: p.manager, keyWhy: w.keys.get(p.id) ?? '', jobProfile: p.profile ? properName(p.profile.jobTitle ?? p.profile.name) : '',
  talent: talentLine(p, say, 6), history: p.history, nextRoles: nextRoles(w, p, say),
});
/** `_ec_cover`: the closest other person, at the key person's grade less two or above. */
function coverOf(w: TalentWorld, p: Person, say: Say): { cover: string; uncovered: boolean } {
  if (!p.skills) return { cover: say('coverNotWorkedOut'), uncovered: false };
  let best: { pct: number; name: string } | null = null;
  for (const q of w.people) {
    if (q.id === p.id || q.grade < p.grade - 2 || !q.skills) continue;
    const pct = skillsMatch(q.skills, p.skills).pct;
    if (pct !== null && (!best || pct > best.pct)) best = { pct, name: q.name };
  }
  return best && best.pct >= CHAIR_TALENT.coverMin ? { cover: `${best.name} · ${best.pct}%`, uncovered: false }
    : { cover: say('coverNone', { pct: CHAIR_TALENT.coverMin }), uncovered: true };
}

// ---- the tools ----------------------------------------------------------------------------------------------------------------
export type FindArgs = { group?: string; unit?: string; job?: string; gradeMin?: number; gradeMax?: number; talent?: string[]; yearsMin?: number; yearsMax?: number; keyOnly?: boolean };
export type RoleArgs = { title: string; gradeMin?: number; gradeMax?: number | null; skills: string[] };
export type Command =
  | { tool: 'find_people'; args: FindArgs } | { tool: 'person_history'; who: string | number } | { tool: 'skills_search'; query: string }
  | { tool: 'role_reading'; args: RoleArgs } | { tool: 'fit_for_role'; args: RoleArgs & { profileId?: string } } | { tool: 'key_people'; group?: string }
  | { tool: 'compare'; who: (string | number)[] } | { tool: 'go_to'; place: 'my_360' | 'leaders_box' | 'group_box'; group?: string }
  | { tool: 'ask'; say: string; waiting: ChairState['waiting'] };
const has = (q: string, ...values: string[]) => values.some((v) => low(v).includes(low(q)));
const clampGrade = (n: number) => Math.max(CHAIR_TALENT.minGrade, Math.min(CHAIR_TALENT.maxGrade, Math.trunc(n)));

function resolvePerson(w: TalentWorld, who: string | number, say: Say): Person | string {
  if (typeof who === 'number') return w.byId.get(who) ?? say('noOne', { grade: CHAIR_TALENT.minGrade });
  const q = low(who);
  if (!q) return say('who');
  let hit = w.people.filter((p) => p.eid.toLowerCase() === q);
  if (!hit.length) hit = w.people.filter((p) => low(p.name) === q);
  if (!hit.length) hit = w.people.filter((p) => q.split(' ').every((word) => p.name.toLowerCase().includes(word)));
  if (hit.length === 1) return hit[0]!;
  return hit.length ? say('whichOne', { names: hit.slice(0, 6).map((p) => `${p.name} (${[p.title, p.unit, p.eid].filter(Boolean).join(', ')})`).join('; ') })
    : say('noOne', { grade: CHAIR_TALENT.minGrade });
}
function splitSkills(w: TalentWorld, names: readonly string[]): { have: string[]; fresh: string[] } {
  const have: string[] = [], fresh: string[] = [];
  for (const n of names.map(flat).filter(Boolean)) {
    const known = w.skills.get(n.toLowerCase());
    if (known) { if (!have.includes(known)) have.push(known); } else if (!fresh.some((f) => low(f) === low(n))) fresh.push(n.slice(0, 60));
  }
  return { have: have.slice(0, 12), fresh: fresh.slice(0, 6) };
}
const profilesTitled = (w: TalentWorld, title: string) => w.profiles.filter((p) => low(title) && (low(p.jobTitle ?? p.name) === low(title) || low(properName(p.jobTitle ?? p.name)) === low(title)))
  .sort((a, b) => flat(a.grade).localeCompare(flat(b.grade)) || a.id.localeCompare(b.id));

export function runTool(w: TalentWorld, c: Command, state: ChairState, say: Say): ToolResult {
  const next: ChairState = { ...state, waiting: null };
  const only = (text: string, quick: string[] = []): ToolResult => ({ say: text, quick, state: next, tool: c.tool });
  const listQuick = (n: number) => (n > 1 ? [FIRST, TOP_TWO] : n ? [FIRST] : []);
  switch (c.tool) {
    case 'ask': return { say: c.say, quick: [], state: { ...next, waiting: c.waiting }, tool: 'ask' };
    case 'find_people': {
      const a = { ...c.args };
      let readAs = '';
      const inGroup = (q: string) => (p: Person) => has(q, p.group, p.groupKey), inUnit = (q: string) => (p: Person) => has(q, p.unit, p.unitKey);
      if (a.unit && !a.group && !w.people.some(inUnit(a.unit)) && w.people.some(inGroup(a.unit))) { readAs = say('readAsGroup', { name: a.unit }); a.group = a.unit; a.unit = undefined; }
      else if (a.group && !a.unit && !w.people.some(inGroup(a.group)) && w.people.some(inUnit(a.group))) { readAs = say('readAsUnit', { name: a.group }); a.unit = a.group; a.group = undefined; }
      const rows = w.people.filter((p) => (!a.group || inGroup(a.group)(p)) && (!a.unit || inUnit(a.unit)(p)) && (!a.job || has(a.job, p.rawTitle, p.title, p.department))
        && (a.gradeMin === undefined || p.grade >= a.gradeMin) && (a.gradeMax === undefined || p.grade <= a.gradeMax)
        && (a.yearsMin === undefined || (p.years !== null && p.years >= a.yearsMin)) && (a.yearsMax === undefined || (p.years !== null && p.years <= a.yearsMax))
        && (!a.keyOnly || w.keys.has(p.id)) && (!a.talent?.length || (!!p.talent && a.talent.includes(p.talent.status))))
        .sort((x, y) => y.grade - x.grade || (y.years ?? 0) - (x.years ?? 0) || low(x.name).localeCompare(low(y.name)) || x.id - y.id);
      const shown = rows.slice(0, CHAIR_TALENT.listDefault);
      const note = [readAs, rows.length > shown.length ? say('firstOf', { shown: shown.length, total: rows.length }) : ''].filter(Boolean).join(' ');
      next.listed = shown.map((p) => p.id);
      return { say: rows.length ? say('found', { n: rows.length }) : say(a.talent?.length && !w.year ? 'noYearEnd' : 'foundNone'), quick: listQuick(shown.length), state: next, tool: c.tool, found: rows.length,
        render: { type: 'shortlist', title: say('peopleFound'), total: rows.length, rows: shown.map((p) => personRow(w, p, say)), hasMatch: false, note } };
    }
    case 'person_history': {
      const p = resolvePerson(w, c.who, say);
      if (typeof p === 'string') return only(p);
      next.listed = [p.id];
      return { say: say('hereIs', { name: p.name }), quick: [], state: next, tool: c.tool, opened: [p.employment], how: 'opened', render: { type: 'person', person: personCard(w, p, say) } };
    }
    case 'skills_search': {
      const words = low(c.query).slice(0, 60).split(' ').filter((x) => x.length >= 2).slice(0, 4);
      if (!words.length) return only(say('skillWord'));
      const hits = [...w.skills.entries()].filter(([key]) => words.every((x) => key.includes(x))).map(([, title]) => title).sort().slice(0, 12);
      return only(hits.length ? say('skillsFound', { skills: hits.join(', ') }) : say('skillsNone'));
    }
    case 'role_reading': {
      const title = flat(c.args.title).slice(0, 80);
      if (!title) return { ...only(say('roleName')), state: { ...next, waiting: 'role' } };
      let min = clampGrade(c.args.gradeMin ?? CHAIR_TALENT.fitGrade), max = c.args.gradeMax == null ? null : clampGrade(c.args.gradeMax);
      if (max !== null && max < min) [min, max] = [max, min];
      const { have, fresh } = splitSkills(w, c.args.skills);
      const reading = { title, gradeMin: min, gradeMax: max, skills: have, newSkills: fresh };
      next.reading = reading;
      return { say: say(have.length ? 'roleRead' : 'roleNoSkills'), quick: [], state: next, tool: c.tool, render: { type: 'role', reading } };
    }
    case 'fit_for_role': {
      const a = c.args, { have, fresh } = splitSkills(w, a.skills);
      let title = flat(a.title).slice(0, 80), need: Record<string, number> = {}, target: Profile | null = null;
      if (a.profileId) target = w.profiles.find((p) => p.id === a.profileId) ?? null;
      else if (!a.skills.length) {
        const hits = profilesTitled(w, title);
        if (hits.length > 1) return only(say('whichJob', { jobs: hits.slice(0, 6).map((p) => `${properName(p.jobTitle ?? p.name)} JG ${flat(p.grade)}`).join('; ') }));
        if (!hits.length) return only(say('noSuchJob'));
        target = hits[0]!;
      }
      if (target) { need = requiredSkills(target); title ||= properName(target.jobTitle ?? target.name); }
      else for (const s of have) need[s] = w.levels.get(s.toLowerCase()) ?? 0;
      if (!Object.keys(need).length) return only(say('nothingToMatch'));
      let min = clampGrade(a.gradeMin ?? CHAIR_TALENT.fitGrade), max = a.gradeMax == null ? null : clampGrade(a.gradeMax);
      if (max !== null && max < min) [min, max] = [max, min];
      const pool = w.people.filter((p) => p.grade >= min && (max === null || p.grade <= max)), without = pool.filter((p) => !p.skills).length;
      const scored = pool.flatMap((p) => { const m = p.skills ? skillsMatch(p.skills, need) : null; return m?.shared ? [{ p, m, incumbent: !!target && p.profile?.id === target.id }] : []; })
        .sort((x, y) => (y.m.pct ?? 0) - (x.m.pct ?? 0) || (RANK[y.p.talent?.status ?? ''] ?? 0) - (RANK[x.p.talent?.status ?? ''] ?? 0)
          || (y.p.years ?? 0) - (x.p.years ?? 0) || low(x.p.name).localeCompare(low(y.p.name)) || x.p.id - y.p.id);
      const shown = scored.slice(0, CHAIR_TALENT.listDefault);
      next.listed = shown.map((x) => x.p.id);
      const role = title || say('theRole');
      return { say: [scored.length ? say('fits', { grade: min, role }) : say('fitsNone', { grade: min, role }), fresh.length ? say('notMatched', { skills: fresh.join(', '), n: fresh.length }) : ''].filter(Boolean).join(' '),
        quick: listQuick(shown.length), state: next, tool: c.tool, found: scored.length,
        render: { type: 'shortlist', title: say('whoFits', { role }), total: scored.length, rows: shown.map((x) => personRow(w, x.p, say, x.m, x.incumbent)), hasMatch: true,
          note: [scored.length > shown.length ? say('firstOf', { shown: shown.length, total: scored.length }) : '', without ? say('noProfile', { n: without, grade: min }) : '', say('suggestion')].filter(Boolean).join(' ') } };
    }
    case 'key_people': {
      const rule = keyRuleWords(w.rule, say);
      if (!w.year) return only(say('noYearEnd'));
      const people = w.people.filter((p) => w.keys.has(p.id) && (!c.group || has(c.group, p.group, p.groupKey)))
        .sort((x, y) => y.grade - x.grade || low(x.name).localeCompare(low(y.name)) || x.id - y.id), shown = people.slice(0, CHAIR_TALENT.listMax);
      next.listed = shown.map((p) => p.id);
      return { say: say('keyFound', { n: people.length, rule }), quick: listQuick(shown.length), state: next, tool: c.tool, found: people.length,
        render: { type: 'keyPeople', rule, total: people.length, rows: shown.map((p) => ({ ...personRow(w, p, say), why: w.keys.get(p.id)!, ...coverOf(w, p, say) })) } };
    }
    case 'compare': {
      const found: Person[] = [];
      for (const who of c.who.slice(0, 4)) {
        const p = resolvePerson(w, who, say);
        if (typeof p === 'string') return only(p);
        if (!found.includes(p)) found.push(p);
      }
      if (found.length < 2) return only(say('compareWho'));
      const cards = found.map((p) => personCard(w, p, say)), row = (key: string, value: (x: PersonCard) => string) => ({ label: say(`row.${key}`), values: cards.map(value) });
      next.listed = found.map((p) => p.id);
      return { say: say('compared', { n: found.length }), quick: [FIRST], state: next, tool: c.tool, opened: found.map((p) => p.employment), how: 'compared',
        render: { type: 'compare', names: cards.map((x) => x.name), rows: [row('job', (x) => x.title), row('grade', (x) => `JG ${x.grade}`), row('unit', (x) => x.unit), row('group', (x) => x.group),
          row('manager', (x) => x.manager || say('notOnRecord')), row('years', (x) => x.yearsWord), row('key', (x) => say(x.key ? 'yes' : 'no')), row('talent', (x) => x.talent),
          row('next', (x) => (x.nextRoles[0] ? `${x.nextRoles[0].title} · ${x.nextRoles[0].match}` : say('noneOnRecord')))] } };
    }
    case 'go_to': {
      const group = c.group && w.people.find((p) => has(c.group!, p.group, p.groupKey))?.groupKey;
      const href = c.place === 'my_360' ? '/performance' : c.place === 'leaders_box' ? '/performance/yearend/talent-box/chair/leaders'
        : `/performance/yearend/talent-box/chair${group ? `?group=${encodeURIComponent(group)}` : ''}`;
      return { ...only(say('goTo')), render: { type: 'link', label: say(`place.${c.place}`), href } };
    }
  }
}

// ---- reading a message --------------------------------------------------------------------------------------------------------
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (text: string, name: string) => low(name).length >= 2 && new RegExp(`(^|[^a-z0-9])${esc(low(name))}(?=$|[^a-z0-9])`).test(text);
/** The longest of these names that the message holds as whole words. */
const named = (text: string, names: Iterable<string>) => [...new Set(names)].filter((n) => mentions(text, n)).sort((a, b) => b.length - a.length)[0];
const cut = (v: string) => v.replace(/^[\s:,"'“”‘’-]+|[\s.?!,"'“”‘’-]+$/g, '');
function gradesIn(text: string): { gradeMin?: number; gradeMax?: number } {
  const JG = '(?:jg|job grades?|grades?)\\s*';
  const between = new RegExp(`${JG}(\\d{1,2})\\s*(?:to|-|–|and)\\s*(?:${JG})?(\\d{1,2})`).exec(text);
  if (between) return { gradeMin: clampGrade(Math.min(+between[1]!, +between[2]!)), gradeMax: clampGrade(Math.max(+between[1]!, +between[2]!)) };
  const one = new RegExp(`${JG}(\\d{1,2})\\s*(and above|or above|and up|or higher|\\+|and below|or below|or lower)?`).exec(text);
  if (!one) return {};
  const n = clampGrade(+one[1]!);
  if (/below|lower/.test(one[2] ?? '')) return { gradeMax: n };
  return one[2] || /\b(above|from|at least|minimum)\s+(?:jg|job grade|grade)/.test(text) ? { gradeMin: n } : { gradeMin: n, gradeMax: n };
}
const skillList = (text: string) => text.split(/\s*(?:,|;|\n|\band\b|&)\s*/i).map(cut).filter((s) => s.length >= 2).slice(0, 18);

/** His message as one command, or null when no rule reads it. Names are only matched against people in his reach by the tools. */
export function readCommand(w: TalentWorld, message: string, state: ChairState, say: Say): Command | null {
  const raw = flat(message), text = raw.toLowerCase(), t = cut(text);
  const ask = (key: string, waiting: ChairState['waiting']): Command => ({ tool: 'ask', say: say(key), waiting });
  if (t === low(SKILLS)) return state.reading ? ask('whichSkills', 'skills') : ask('describeRole', 'role');
  if (t === low(GRADE)) return state.reading ? ask('whichGrade', 'grade') : ask('describeRole', 'role');
  if (t === low(CHAIR_CHIPS[3])) return ask('compareWho', 'people');
  if (t === cut(low(CHAIR_CHIPS[1]))) return ask('describeRole', 'role');
  const r = state.reading;
  if (r && (t === low(FIND) || t === 'yes')) return { tool: 'fit_for_role', args: { title: r.title, gradeMin: r.gradeMin, gradeMax: r.gradeMax, skills: [...r.skills, ...r.newSkills] } };
  if (r && state.waiting === 'grade') {
    const g = gradesIn(/\b(jg|grade)/.test(text) ? text : `jg ${text}`);
    if (g.gradeMin || g.gradeMax) return { tool: 'role_reading', args: { title: r.title, skills: [...r.skills, ...r.newSkills], gradeMin: g.gradeMin, gradeMax: g.gradeMax === g.gradeMin ? null : g.gradeMax } };
  }
  // A question of its own is read as one, not as the answer to what was last asked of him.
  const waiting = /^(?:who|show|open|tell|find|compare|what|where|how|go to|see)\b/.test(t) ? null : state.waiting;
  const order = ['first', 'second', 'third', 'fourth', 'fifth'], nth = /^(?:open|show|see) the (first|second|third|fourth|fifth)(?: person| one)?$/.exec(t);
  if (nth) { const id = state.listed[order.indexOf(nth[1]!)]; return id === undefined ? ask('noList', null) : { tool: 'person_history', who: id }; }
  const top = /^compare the (?:top|first) (two|three|four|2|3|4)$/.exec(t);
  if (top) { const n = { two: 2, three: 3, four: 4 }[top[1]!] ?? Number(top[1]); return state.listed.length < 2 ? ask('noList', null) : { tool: 'compare', who: state.listed.slice(0, n) }; }
  const group = named(text, w.people.flatMap((p) => [p.group, p.groupKey]));
  if (/\bkey (?:people|persons?|talents?)\b|\bcritical (?:people|roles?)\b|\bwho(?:'s| is| are) key\b/.test(text)) return { tool: 'key_people', group };
  const versus = /^compare\s+(.+)$/i.exec(raw)?.[1] ?? (waiting === 'people' ? raw : null);
  if (versus) {
    const who = cut(versus).split(/\s*(?:,|;|\bvs\.?|\bversus\b|\bwith\b|\bagainst\b|\band\b|\bto\b|&)\s*/i).map(cut).filter(Boolean);
    return who.length < 2 ? ask('compareWho', 'people') : { tool: 'compare', who };
  }
  const going = /\b(open|go to|take me|where|link|show me my|see my)\b/.test(text);
  if (going && /\b(my|360) ?(360|ratings?)\b/.test(text)) return { tool: 'go_to', place: 'my_360' };
  if (going && /\bleaders'? ?(talent )?box\b|\bmy leaders\b/.test(text)) return { tool: 'go_to', place: 'leaders_box' };
  if (going && /\btalent box\b/.test(text)) return { tool: 'go_to', place: 'group_box', group };
  // A role he describes: its name, its grade and its skills, drawn back to him before anyone is looked for.
  const skillPart = /\b(?:skills?(?: (?:are|is|in|of|like|such as|needed))?|who knows?|needs?|needing|requires?|requiring)\b[\s:]*(.+)$/i.exec(raw)?.[1] ?? '';
  const noGrade = (v: string) => v.replace(/[\s,]*(?:\b(?:at|from|for|between)\s+)?\b(?:jg|job grades?|grades?)\s*\d.*$/i, '');
  const newRole = /\bnew (?:role|position|job)\b|\brole (?:called|named)\b/.test(text);
  if (newRole || waiting === 'role') {
    const title = cut(noGrade(((/\b(?:called|named|titled)\b[\s:,]*(.+)$/i.exec(raw) ?? /\bnew (?:role|position|job)(?: (?:of|for|as))?\b[\s:,]*(.+)$/i.exec(raw))?.[1] ?? raw)
      .replace(/^(?:a|an|the)\s+/i, '').split(/\s*(?:,|;|\bwith\b|\bwho\b|\bthat\b|\bneeds?\b|\bneeding\b|\bskills?\b|\brequir)/i)[0] ?? ''));
    return { tool: 'role_reading', args: { title, ...gradesIn(text), gradeMax: null, skills: skillList(noGrade(skillPart)) } };
  }
  if (r && waiting === 'skills') return { tool: 'role_reading', args: { title: r.title, gradeMin: r.gradeMin, gradeMax: r.gradeMax, skills: skillList(raw.replace(/^skills?\s*:?/i, '')) } };
  const fit = /\bwho\b.*?\b(?:fits?|fill|do|take(?: over)?|be|suits?)\b\s+(?:for\s+|as\s+)?(?:the |our |a |an )?(.+)$/i.exec(raw)?.[1] ?? /\bfits?\b.*?\bfor\b\s+(?:the |our |a |an )?(.+)$/i.exec(raw)?.[1];
  if (fit) {
    const grades = gradesIn(text), args = { gradeMin: grades.gradeMin, gradeMax: grades.gradeMax ?? null };
    const title = cut(noGrade(fit).replace(/\s+(?:role|job|position)s?$/i, '')), exact = profilesTitled(w, title);
    const wanted = /\bjg\s*(\d{1,2})\b/.exec(low(fit))?.[1], picked = exact.length > 1 && wanted ? exact.filter((p) => flat(p.grade).replace(/^jg\s*/i, '') === wanted) : exact;
    if (picked.length === 1 && exact.length > 1) return { tool: 'fit_for_role', args: { title, skills: [], profileId: picked[0]!.id } };
    const skills = exact.length ? [] : skillList(noGrade(skillPart));
    return { tool: 'fit_for_role', args: { title: skills.length ? '' : title, ...args, skills } };
  }
  const skill = /\bskills?\b(?: (?:for|like|about|on|in|matching|called))?\s+(.+)$/i.exec(raw)?.[1] ?? /\b(?:find|search|look for)\s+(.+?)\s+skills?\b/i.exec(raw)?.[1];
  if (skill) return { tool: 'skills_search', query: cut(skill) };
  const about = /^(?:show(?: me)?|open|see|tell me about|what about|who is|who's|history of|(?:show(?: me)?|open|see|give me|what is|what's)?\s*(?:the )?(?:history|record|profile|card) (?:of|for))\s+(.+?)(?:'s (?:history|record|profile|card))?$/i.exec(cut(raw))?.[1];
  // Filters: whatever of a grade, a status, years, a group, a unit or a job the message names.
  const args: FindArgs = { ...gradesIn(text) };
  const talent = [/\bsuper ?stars?\b/.test(text) ? 'Super Star' : '', /\bstars?\b/.test(text.replace(/\bsuper ?stars?\b/g, '')) ? 'Star' : '',
    /\bsolid core\b/.test(text) ? 'Solid Core' : '', /\bpip\b|\bimprovement\b/.test(text) ? 'PIP/Improvement' : ''].filter(Boolean);
  if (talent.length) args.talent = talent;
  const over = /(?:over|more than|at least|above)\s+(\d{1,2})\s+years?/.exec(text) ?? /(\d{1,2})\s*(?:\+|or more)\s*years?/.exec(text) ?? /(\d{1,2})\s+years? (?:or more|and above)/.exec(text);
  const under = /(?:under|less than|below|up to|at most)\s+(\d{1,2})\s+years?/.exec(text);
  if (over) args.yearsMin = Number(over[1]);
  if (under) args.yearsMax = Number(under[1]);
  const person = about !== undefined && typeof resolvePerson(w, cut(about), say) !== 'string' ? cut(about) : null;
  if (person && !talent.length) return { tool: 'person_history', who: person };
  if (group) args.group = group;
  const unit = named(text, w.people.flatMap((p) => [p.unit, p.unitKey]).filter((u) => low(u) !== low(group)));
  if (unit) args.unit = unit;
  const job = named(text.replace(/s\b/g, ''), w.people.flatMap((p) => [p.title, p.department]).filter((j) => low(j) !== low(group) && low(j) !== low(unit)).map((j) => low(j).replace(/s\b/g, '')));
  if (job) args.job = w.people.flatMap((p) => [p.title, p.department]).find((j) => low(j).replace(/s\b/g, '') === job);
  if (Object.values(args).some((v) => v !== undefined)) return { tool: 'find_people', args };
  if (about) return { tool: 'person_history', who: cut(about) };
  // A name or an Employee ID on its own.
  return raw.split(' ').length <= 6 && w.people.some((p) => low(p.name) === t || low(p.eid) === t || (t.length >= 3 && t.split(' ').every((x) => low(p.name).includes(x)))) ? { tool: 'person_history', who: cut(raw) } : null;
}

// ---- the prompt and the leak check --------------------------------------------------------------------------------------------
/** For a message no rule reads: the prompt that would let a model pick which tool was meant, from closed facts only (never his words, a
 * name or a number). Nothing sends it yet: the repo's owner approves each kind of AI request first, so for now such a message gets the
 * fixed words. */
export function chairTalentPrompt(seen: { grade: boolean; status: boolean; job: boolean; people: 0 | 1 | 2 }) {
  return {
    system: ['You pick which one of the talent partner\'s tools a question was meant for. Return exactly JSON {"tool":"<one of the tools>"} or {"tool":null}.',
      'No name, number or word of the question is supplied, and none may be invented. You rate, rank and recommend nobody.', AGENT_SCOPE_GUARD].join('\n\n'),
    prompt: JSON.stringify({ tools: ['find_people', 'person_history', 'skills_search', 'role_reading', 'fit_for_role', 'key_people', 'compare', 'go_to'],
      names: { grade: seen.grade, status: seen.status, job: seen.job, people: seen.people } }),
  };
}
/** `_PROMPT_LEAK_RE` of ai_draft.py: phrases found only in the agents' own instructions. */
const LEAK = new RegExp(['SCOPE -- stay on task', 'THEIR OWN WORDS --', 'HOW THE REMARK STEP WORKS', '\\(AUTHORITATIVE', 'TOOLS for "action"', 'JSON API for a performance-review',
  'STATUS for .{0,40}\\(AUTHORITATIVE', 'JUST SUBMITTED', 'SAVE NOW: if their latest', 'CONVERSATION SO FAR \\(oldest first\\)', 'Reply as the assistant with ONLY a single JSON object',
  'LEARNING COACH RULES', 'PAGE FACTS \\(from OneHR', "JSON API for .{0,100}'s learning coach", 'Reply as the coach with ONLY', "You are OneHR's L&D agent", 'FACTS \\(from OneHR, authoritative\\)',
  'Reply as the agent with ONLY', 'HOW 2027 KPI SETTING WORKS', 'THEIR 2027 TABLE \\(from OneHR', 'Reply as the KPI helper with ONLY'].join('|'), 'i');
/** `_ec_leaks`, over every word of the reply, its table and its chips. */
export const chairTalentLeaks = (reply: unknown): boolean => {
  const words = (v: unknown): string[] => typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(words) : [];
  return words(reply).some((v) => LEAK.test(v));
};

// ---- the insight --------------------------------------------------------------------------------------------------------------
export type ChairFinding = { key: 'run3' | 'topDept' | 'bgShare' | 'moved'; figure: string; sentence: string; n: number; /** Opens the people behind it; null for an earlier Year-End, whose people are not on the box. */ show: string | null };
const n = (v: number) => v.toLocaleString('en-US');
const talented = (p: ChairPerson) => STARS.has(p.category);
/** The department, or departments level with it, holding the most Stars and Super Stars. */
function topDepartments(r: ChairReview) {
  const by = new Map<string, ChairPerson[]>();
  for (const p of r.people) if (talented(p) && p.department.trim()) { const k = JSON.stringify([p.group, p.unit, low(p.department)]); by.set(k, [...(by.get(k) ?? []), p]); }
  const best = Math.max(0, ...[...by.values()].map((v) => v.length));
  const label = (g: string) => r.groups.find((x) => x.key === g)?.label ?? g;
  const tied = [...by.values()].filter((v) => v.length === best).sort(([a], [b]) => low(label(a!.group)).localeCompare(low(label(b!.group))) || low(a!.unit).localeCompare(low(b!.unit)) || low(a!.department).localeCompare(low(b!.department)));
  return { best, tied, label };
}
/** The findings set against earlier Year-Ends: who is a Star or Super Star three years running, and who became one this year or stopped
 * being one. No record of the year before means nothing to say, never a zero. */
function againstPast(r: ChairReview, year: number | null, past: TalentPast) {
  const by = new Map<number, Map<number, string>>();
  for (const h of past.rows) { const own = by.get(h.id) ?? new Map<number, string>(); own.set(h.year, h.status); by.set(h.id, own); }
  const at = (p: ChairPerson, back: number) => (year ? by.get(p.id)?.get(year - back) : undefined), was = (p: ChairPerson, back: number) => STARS.has(at(p, back) ?? '');
  return {
    run: r.people.filter((p) => talented(p) && was(p, 1) && was(p, 2)),
    first: r.people.filter((p) => talented(p) && at(p, 1) !== undefined && ![1, 2, 3].some((back) => was(p, back))),
    out: r.people.filter((p) => !talented(p) && was(p, 1)),
  };
}
export type ChairInsightCard = { title: string; stamp: string; /** Which Year-End it is, when it is not this one. */ source: string | null; items: ChairFinding[] };
/** `_chair_insight_compute`. Counts of released final bands in fixed sentences: no model words them. Null while nothing is released.
 * `earlier`: these are an earlier Year-End's, so the sentences name their year. */
export function chairInsight(r: ChairReview, year: number | null, past: TalentPast, say: Say, earlier = false): ChairInsightCard | null {
  const items: ChairFinding[] = [], { best, tied, label } = topDepartments(r), { run, first, out } = againstPast(r, year, past);
  if (run.length) {
    const by = new Map<string, number>();
    for (const p of run) by.set(p.group, (by.get(p.group) ?? 0) + 1);
    const top = [...by].sort(([a, x], [b, y]) => y - x || low(label(a)).localeCompare(low(label(b)))), most = top[0]!;
    const where = run.length === 1 || (top.length > 1 && most[1] === top[1]![1]) ? '' : say(top.length === 1 ? 'insight.run3All' : 'insight.run3Most', { n: most[1], group: label(most[0]) });
    items.push({ key: 'run3', figure: String(run.length), n: run.length, show: '?show=run3#chair-show',
      sentence: [say('insight.run3', { n: run.length, a: String(year! - 2), b: String(year! - 1), c: String(year) }), where].filter(Boolean).join(' ') });
  }
  if (best) {
    const p = tied[0]![0]!, unit = r.groups.find((g) => g.key === p.group)?.units.find((u) => u.key === p.unit)?.label ?? '';
    const place = say(unit ? 'insight.placeUnit' : 'insight.place', { department: properName(p.department), unit, group: label(p.group) });
    items.push({ key: 'topDept', figure: String(best), n: tied.flat().length, show: '?show=top_dept#chair-show',
      sentence: tied.length === 1 ? say('insight.topDept', { best, place }) : say('insight.topDeptTied', { count: tied.length, best, place }) });
  }
  const open = r.groups.filter((g) => g.released && g.n), all = open.reduce((a, g) => a + g.n, 0), stars = (g: { superStar: number; star: number }) => g.superStar + g.star, allStars = open.reduce((a, g) => a + stars(g), 0);
  if (open.length > 1 && allStars) {
    const g = [...open].sort((a, b) => stars(b) / b.n - stars(a) / a.n || stars(b) - stars(a) || low(a.label).localeCompare(low(b.label)))[0]!;
    if (stars(g) * all > allStars * g.n) {
      const share = `${((100 * stars(g)) / g.n).toFixed(1)}%`;
      items.push({ key: 'bgShare', figure: share, n: stars(g), show: `?show=talent&group=${encodeURIComponent(g.key)}#chair-show`,
        sentence: say('insight.bgShare', { share, group: g.label, stars: n(stars(g)), people: n(g.n), whole: `${((100 * allStars) / all).toFixed(1)}%`, allStars: n(allStars), all: n(all) }) });
    }
  }
  if (first.length || out.length) {
    items.push({ key: 'moved', figure: String(first.length || out.length), n: first.length + out.length, show: '?show=moved#chair-show',
      sentence: say(`insight.${!first.length ? 'movedOut' : out.length ? 'movedBoth' : 'movedIn'}${earlier ? 'Then' : ''}`, { first: first.length, out: out.length, ...(earlier ? { now: String(year), ago: String(year! - 1) } : {}) }) });
  }
  if (!items.length) return null;
  return { title: say('insight.title', { cycle: r.cycle ?? '' }), stamp: r.releasedAt ? say('insight.stampReleased', { date: r.releasedAt }) : say('insight.stamp'), source: null, items };
}
/** `_chair_talent_view` past its first step: the same findings over the latest released Year-End, its source named and nothing to open. */
export function chairLastInsight(last: TalentLast, joins: ChairRead['joins'], say: Say): ChairInsightCard | null {
  const maps = displayMapOf({ w: { users: [], calib_unit_joins: joins as never }, calibu: false, cache: new Map() });
  const people = last.people.map((p): ChairPerson => ({ id: p.id, name: '', employeeId: '', title: '', group: p.group, unit: p.company ?? '',
    company: displayCompany(maps, p.group, p.company) ?? '', department: p.department ?? '', grade: null, performance: '', potential: '', category: p.status, noModerator: false }));
  const groups = [...new Set(people.map((p) => p.group))].map((key): ChairReview['groups'][number] => {
    const own = people.filter((p) => p.group === key), count = (category: string) => own.filter((p) => p.category === category).length;
    const [superStar, star, pip] = [count('Super Star'), count('Star'), count('PIP/Improvement')];
    return { key, label: displayBg(maps, key) || key, released: true, n: own.length, superStar, star, pip, solidCore: own.length - superStar - star - pip,
      units: [...new Map(own.filter((p) => p.unit).map((p) => [p.unit, { key: p.unit, label: p.company || p.unit, locked: false, n: 0 }])).values()] };
  });
  const label = last.label ?? say('insight.yearEnd', { year: String(last.year) }), releasedAt = releaseDay(last.released_at);
  const found = chairInsight({ cycle: label, releasedAt, people, groups }, last.year,
    { ref: last.year, rows: last.past.map((h) => ({ ...h, performance: null, potential: null, imported: last.records })) }, say, true);
  if (!found) return null;
  const source = [last.records ? say('insight.sourceRecords', { cycle: label }) : releasedAt ? say('insight.sourceReleased', { cycle: label, date: releasedAt }) : say('insight.source', { cycle: label }),
    last.next ? say('insight.sourceNext', { cycle: last.next }) : ''].filter(Boolean).join(' · ');
  return { ...found, source, stamp: last.records ? say('insight.stampRecords', { cycle: label }) : found.stamp, items: found.items.map((i) => ({ ...i, show: null })) };
}
/** The people an insight's link narrows the box to, or null when the link names no finding. */
export function insightPeople(r: ChairReview, year: number | null, past: TalentPast, show: string | undefined): ReadonlySet<number> | null {
  const ids = (people: ChairPerson[]) => (people.length ? new Set(people.map((p) => p.id)) : null), { run, first, out } = againstPast(r, year, past);
  if (show === 'run3') return ids(run);
  if (show === 'moved') return ids([...first, ...out]);
  if (show === 'top_dept') { const { best, tied } = topDepartments(r); return best ? new Set(tied.flat().map((p) => p.id)) : null; }
  return show === 'talent' ? new Set(r.people.filter(talented).map((p) => p.id)) : null;
}
