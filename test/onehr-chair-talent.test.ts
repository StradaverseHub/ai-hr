/** The Executive Chairman's talent chat and insight over more than one Year-End, and who may reach an earlier one. No database. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import {
  chairInsight, chairLastInsight, EMPTY_STATE, insightPeople, NO_PAST, runTool, talentWorld, type Say, type TalentJobs, type TalentLast, type TalentPast, type TalentRow,
} from '../packs/performance/onehr/chair-talent-model';
import type { ChairPerson, ChairReview } from '../packs/performance/onehr/chair-review-model';
import { chairBoxView, NO_MORE, NOT_SET, type ChairBoxMore } from '../packs/performance/onehr/chair-box-model';
import { chairYearEnd, leadersStep } from '../packs/performance/onehr/chair-leaders-model';
import type { ChairRead } from '../packs/performance/onehr/chair-review-model';
import { createTranslator } from 'next-intl';

const t = createTranslator({ locale: 'en', messages: en, namespace: 'onehr.chairTalent.say' as never }) as unknown as Say;
const row = (id: number, title = `Role ${id}`): TalentRow => ({ id, employment: null, company_id: null, name: `Person ${id}`, eid: `E${id}`, title,
  department: 'Ops', grade: 19, group: 'BGA', company: 'CoA', manager: null, joined: null, service: 4 });
const now = (id: number, category: string, group = 'BGA'): ChairPerson => ({ id, name: `Person ${id}`, employeeId: `E${id}`, title: 'Role', group, unit: 'CoA',
  company: 'CoA', department: 'Ops', grade: '19', performance: 'AE', potential: 'High', category, noModerator: false });
const review = (people: ChairPerson[]): ChairReview => ({ cycle: 'FY2026 Year-End', releasedAt: null, people,
  groups: [...new Set(people.map((p) => p.group))].map((key) => ({ key, label: key, units: [] })) as never });
const past = (...rows: [id: number, year: number, status: string, imported?: boolean][]): TalentPast => ({
  ref: rows.length ? Math.max(...rows.map((r) => r[1])) : null,
  rows: rows.map(([id, year, status, imported = true]) => ({ id, year, status, imported, performance: 'AE', potential: 'High' })) });
const jobs = (years: number): TalentJobs => ({ profiles: [], skills: [], careerRoutes: [], keyRule: { ec_key_min_years: String(years) } });
const world = (people: TalentRow[], r: ChairReview, p: TalentPast, years = 2) => talentWorld(people, jobs(years), r, 2026, p, '2027-01-01', t);

describe('key people over the Year-Ends the rule asks for', () => {
  it('names who was a Star or Super Star in each of them, and says which years', () => {
    const w = world([row(1), row(2), row(3)], review([now(1, 'Star'), now(2, 'Star'), now(3, 'Super Star')]),
      past([1, 2025, 'Super Star'], [2, 2025, 'Solid Core'], [3, 2024, 'Star']));
    expect([...w.keys]).toEqual([[1, 'Star or Super Star for 2 Year-Ends running (2025-2026), JG 19, the only holder of Role 1']]);
  });
  it('uses the newest earlier Year-End while nothing of this one is released', () => {
    const w = world([row(1), row(2)], review([]), past([1, 2025, 'Star'], [1, 2024, 'Star'], [2, 2025, 'Star']));
    expect([w.year, [...w.keys.keys()]]).toEqual([2025, [1]]);
    expect(w.byId.get(1)!.talent).toMatchObject({ year: 2025, status: 'Star', imported: true });
  });
  it('with one Year-End in the rule, asks for no earlier one', () => {
    expect([...world([row(1)], review([now(1, 'Star')]), NO_PAST, 1).keys.values()]).toEqual(['Star or Super Star for the latest Year-End (2026), JG 19, the only holder of Role 1']);
  });
  it('shows every Year-End on the person, newest first, and three in a list', () => {
    const w = world([row(1)], review([now(1, 'Star')]), past([1, 2025, 'Solid Core'], [1, 2024, 'Star'], [1, 2023, 'Super Star']));
    expect(w.byId.get(1)!.history.map((h) => [h.year, h.status, h.imported])).toEqual([[2026, 'Star', false], [2025, 'Solid Core', true], [2024, 'Star', true], [2023, 'Super Star', true]]);
    const listed = runTool(w, { tool: 'key_people' } as never, EMPTY_STATE, t);
    expect(JSON.stringify(listed)).not.toContain('2023 Super Star');
  });
});

describe('the insight set against earlier Year-Ends', () => {
  const say = (r: ChairReview, p: TalentPast) => Object.fromEntries((chairInsight(r, 2026, p, t)?.items ?? []).map((i) => [i.key, [i.n, i.sentence]]));
  it('three years running: every one of the three, and where most of them are', () => {
    const r = review([now(1, 'Star'), now(2, 'Star'), now(3, 'Super Star', 'BGB'), now(4, 'Solid Core')]);
    const p = past(...[1, 2, 3, 4].flatMap((id): [number, number, string][] => [[id, 2025, 'Star'], [id, 2024, 'Super Star']]));
    expect(say(r, p).run3).toEqual([3, '3 have been a Star or Super Star three years running (2024, 2025 and 2026). 2 of them are in BGA.']);
    expect(insightPeople(r, 2026, p, 'run3')).toEqual(new Set([1, 2, 3]));
  });
  it('says nothing of a year nobody has a record of', () => {
    const r = review([now(1, 'Star')]);
    expect(say(r, past([1, 2025, 'Star'])).run3).toBeUndefined();
    expect(Object.keys(say(r, NO_PAST))).not.toContain('moved');
  });
  it('first time this year, and last year but not now; no record of last year is not a first time', () => {
    const r = review([now(1, 'Star'), now(2, 'Solid Core'), now(3, 'Star'), now(4, 'Star')]);
    const p = past([1, 2025, 'Solid Core'], [2, 2025, 'Star'], [4, 2025, 'Solid Core'], [4, 2023, 'Star']);
    expect(say(r, p).moved).toEqual([2, '1 is a Star or Super Star for the first time this year; 1 who was last year is not now.']);
    expect(insightPeople(r, 2026, p, 'moved')).toEqual(new Set([1, 2]));
    expect(say(review([now(2, 'Solid Core'), now(5, 'Star')]), past([2, 2025, 'Star'], [5, 2025, 'Star'])).moved![1]).toBe('1 who was a Star or Super Star last year is not now.');
  });
});

describe('before this Year-End\'s first release', () => {
  const last = (over: Partial<TalentLast> = {}): TalentLast => ({ year: 2025, records: false, label: 'FY2025 Year-End', released_at: '2026-01-05T04:00:00Z', next: 'FY2026 Year-End',
    people: [[1, 'Star'], [2, 'Solid Core'], [3, 'Super Star']].map(([id, status]) => ({ id: id as number, group: 'BGA', company: 'CoA', department: 'Ops', status: status as string })),
    past: [{ id: 1, year: 2024, status: 'Solid Core' }, { id: 2, year: 2024, status: 'Star' }], ...over });
  const card = (over?: Partial<TalentLast>) => chairLastInsight(last(over), [], t)!;
  it('names the Year-End it counts, when it was released and what comes next', () => {
    expect(card()).toMatchObject({ title: expect.stringContaining('FY2025 Year-End'), source: 'Latest released: FY2025 Year-End · released to leaders 2026-01-05 · the FY2026 Year-End shows here once released to leaders' });
    expect(card({ records: true, label: null, released_at: null, next: null })).toMatchObject({ source: 'Latest released: 2025 Year-End, from Group People’s records',
      stamp: 'Counted from the 2025 Year-End talent statuses in Group People’s records' });
  });
  it('gives counts with the years named, no person and nothing to open', () => {
    const c = card(), text = JSON.stringify(c);
    expect(c.items.length).toBeGreaterThan(0);
    expect(c.items.every((i) => i.show === null)).toBe(true);
    expect(c.items.find((i) => i.key === 'moved')!.sentence).toBe('1 is a Star or Super Star for the first time in 2025; 1 who was in 2024 is not now.');
    expect(text).not.toMatch(/this year|last year/);
  });
  it('this Year-End\'s own insight names no other source and keeps its links', () => {
    const c = chairInsight(review([now(1, 'Star'), now(2, 'Star')]), 2026, NO_PAST, t)!;
    expect(c.source).toBeNull(); expect(c.items.every((i) => i.show)).toBe(true);
  });
  it('has nothing to say of nobody', () => expect(chairLastInsight(last({ people: [] }), [], t)).toBeNull());
});

describe('who may reach an earlier talent status this way', () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && /\.(ts|tsx|mjs|js|sh|sql)$/.test(f.name)).map((f) => join(f.parentPath, f.name));
  const holding = (dirs: string[], word: string) => dirs.flatMap(files).filter((f) => !f.includes('node_modules') && readFileSync(f, 'utf8').includes(word)).sort();
  it('only his chat and his insight call the function', () => {
    expect(holding(['app', 'packs', 'lib', 'core', 'scripts', 'components', 'db'], 'onehr_chair_talent_past'))
      .toEqual(['db/migrations/20033_onehr_chair_talent_past.sql', 'db/migrations/20036_onehr_chair_talent_last.sql', 'packs/performance/onehr/chair-talent-model.ts', 'packs/performance/onehr/chair-talent-service.ts']);
    const service = readFileSync('packs/performance/onehr/chair-talent-service.ts', 'utf8');
    expect(service.match(/select app\.onehr_chair_talent_past/g)).toHaveLength(1);
    expect(service).not.toMatch(/export (async )?(function|const) (past|last)Talent/);
    expect(holding(['app', 'packs', 'lib', 'core', 'scripts', 'components', 'db'], 'onehr_chair_talent_last'))
      .toEqual(['db/migrations/20036_onehr_chair_talent_last.sql', 'packs/performance/onehr/chair-talent-model.ts', 'packs/performance/onehr/chair-talent-service.ts']);
    expect(service.match(/lastTalent\)/g)).toHaveLength(1);
    // Two calls: the chat's world and his own Talent Box page.
    expect(service.match(/pastTalent\(tx, (true|false)\)/g)).toEqual(['pastTalent(tx, false)', 'pastTalent(tx, true)']);
  });
});

describe('his Talent Box with the people rated offline', () => {
  const group = (key: string, released: boolean, units: [string, boolean][], n: number) => ({ key, label: key, released, n, superStar: 0, star: 0, solidCore: 0, pip: 0,
    units: units.map(([k, locked]) => ({ key: k, label: k, locked, n: k === 'CoA' ? n : 0 })) });
  const r: ChairReview = { ...review([now(1, 'Star'), { ...now(2, 'Solid Core'), department: 'Sales', grade: '13' }]),
    groups: [group('BGA', true, [['CoA', true], ['CoB', false]], 2), group('BGB', false, [['CoA', true]], 1)] };
  const read = { me: 9, cycle: { id: 5, name: 'FY2026 Year-End' }, joins: [], people: [{ id: 1, department: 'Ops' }, { id: 2, department: 'Sales' }] } as unknown as ChairRead;
  const off = (id: number, more = {}): ChairBoxMore['offline'][number] => ({ id, name: `Person ${id}`, business_group: 'BGA', company: 'CoA', department: 'Ops', job_grade: '16', performance: 'AE', potential: 'High', label: null, ...more });
  const box = (more: Partial<ChairBoxMore>, pick = {}, picks = {}) => chairBoxView(read, r, { ...NO_MORE, ...more }, pick, picks);
  const ids = (v: ReturnType<typeof box>) => v.people.map((p) => p.id);

  it('counts each once in the group, the unit and the cells, tagged offline', () => {
    const v = box({ offline: [off(3, { label: 'Star' }), off(3)] }, { group: 'BGA' });
    expect(v.people.map((p) => [p.id, p.offline])).toEqual([[1, false], [2, false], [3, true]]);
    expect([v.groups.find((g) => g.key === 'BGA')!.n, v.units.find((u) => u.key === 'CoA')!.n, v.totals]).toEqual([3, 3, { n: 3, superStar: 0, star: 2, pip: 0, solidCore: 1 }]);
    expect(r.people.map((p) => p.id)).toEqual([1, 2]);
  });
  it('leaves out an unlocked or unknown unit, a group not released, himself, and who is there already', () => {
    const v = box({ offline: [off(1), off(4, { company: 'CoB' }), off(5, { company: 'CoZ' }), off(6, { business_group: 'BGB' }), off(7, { business_group: 'BGZ' }), off(9)] });
    expect(ids(v)).toEqual([1, 2]);
    expect(v.groups.find((g) => g.key === 'BGA')!.n).toBe(2);
  });

  const filters = ['dept', 'jg', 'cc', 'branch'];
  it('names the filters until a group is picked, and has no line while none is ticked', () => {
    expect(box({ filters })).toMatchObject({ hint: filters, chips: [] });
    expect(box({}, { group: 'BGA' })).toMatchObject({ hint: [], chips: [] });
    expect(ids(box({}, { group: 'BGA' }, { dept: ['Sales'] }))).toEqual([1, 2]);
    expect(ids(box({ filters }, {}, { dept: ['Sales'] }))).toEqual([1, 2]);
  });
  it('any value of one filter, all of the filters, offline people too', () => {
    const more = { filters, offline: [off(3)], places: [{ id: 1, cost_centre: 'C1', branch: '' }, { id: 3, cost_centre: '', branch: '' }] };
    const at = (picks: object) => box(more, { group: 'BGA' }, picks);
    expect(ids(at({ dept: ['Ops'] }))).toEqual([1, 3]);
    expect(ids(at({ dept: ['Ops', 'Sales'] }))).toEqual([1, 2, 3]);
    expect(ids(at({ dept: ['Ops'], jg: ['15-18'] }))).toEqual([3]);
    expect(ids(at({ cc: [NOT_SET] }))).toEqual([2, 3]);
    expect(at({ dept: ['Ops'] }).chips.map((c) => [c.key, c.one, c.notSet])).toEqual([['dept', 'Ops', 0], ['jg', null, 0], ['cc', null, 1]]);
    expect(at({ dept: ['Ops'] }).totals!.n).toBe(2);
  });
  it('a value nobody has is dropped, and a group not released stays without a name or a count', () => {
    expect(ids(box({ filters }, { group: 'BGA' }, { dept: ['Sales', 'Nowhere'] }))).toEqual([2]);
    expect(ids(box({ filters }, { group: 'BGA' }, { dept: ['Nowhere'], jg: ['12-14'] }))).toEqual([2]);
    const shut = box({ filters, offline: [off(6, { business_group: 'BGB' }), off(7)], places: [{ id: 6, cost_centre: 'C6', branch: 'B6' }] }, { group: 'BGB' }, { dept: ['Ops'] });
    expect(shut).toMatchObject({ people: [], chips: [], hint: [], totals: null });
    expect(shut.groups.find((g) => g.key === 'BGB')!.n).toBeNull();
  });
});

describe('his Year-End on the Performance page', () => {
  const placed = { shown: { pm: 'ME', pot: 'Mid' } } as never, waiting = { shown: { pm: 'ME', pot: null } } as never;
  const box = { locked: false, closed: false, opensOn: null, people: [placed, waiting] };
  it('the step for his leaders\' box follows the box', () => {
    const say = (more: object) => { const x = leadersStep({ ...box, ...more }); return [x.say, x.state, x.link, x.done, x.n, x.date]; };
    expect(say({})).toEqual(['placed', 'turn', true, 1, 2, null]);
    expect(say({ people: [] })).toEqual(['noLeaders', 'later', false, 0, 0, null]);
    expect(say({ closed: true, opensOn: '2 Dec' })).toEqual(['opensOn', 'later', false, 1, 2, '2 Dec']);
    expect(say({ closed: true })).toEqual(['notOpen', 'later', false, 1, 2, null]);
    expect(say({ locked: true })).toEqual(['locked', 'done', true, 1, 2, null]);
    expect(say({ locked: true, closed: true })).toEqual(['locked', 'done', false, 1, 2, null]);
  });
  it('his ratings, his leaders, then the day the results went out', () => {
    const at = (n: number, done: number, released_at: string | null = null) => chairYearEnd({ cycle: 'FY2026 Year-End', n, done, released_at }, box).steps.map((x) => [x.key, x.say, x.link]);
    expect(at(0, 0)[0]).toEqual(['ratings', 'noRatings', false]);
    expect(at(3, 1)).toEqual([['ratings', 'ratedOf', true], ['leaders', 'placed', true], ['results', 'notYet', false]]);
    expect(at(3, 3, '2026-12-20 04:00:00')).toEqual([['ratings', 'doneOf', false], ['leaders', 'placed', true], ['results', 'released', false]]);
    expect(chairYearEnd({ cycle: null, n: 0, done: 0, released_at: null }, null)).toEqual({ title: null, steps: [] });
  });
  it('a switched-off box has no step', () => {
    expect(chairYearEnd({ cycle: 'FY2026 Year-End', n: 0, done: 0, released_at: null }, null).steps.map((x) => x.key)).toEqual(['ratings', 'results']);
  });
});
