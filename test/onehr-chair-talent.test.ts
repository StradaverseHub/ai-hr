/** The Executive Chairman's talent chat and insight over more than one Year-End, and who may reach an earlier one. No database. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import {
  chairInsight, EMPTY_STATE, insightPeople, NO_PAST, runTool, talentWorld, type Say, type TalentJobs, type TalentPast, type TalentRow,
} from '../packs/performance/onehr/chair-talent-model';
import type { ChairPerson, ChairReview } from '../packs/performance/onehr/chair-review-model';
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

describe('who may reach an earlier talent status this way', () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && /\.(ts|tsx|mjs|js|sh|sql)$/.test(f.name)).map((f) => join(f.parentPath, f.name));
  const holding = (dirs: string[], word: string) => dirs.flatMap(files).filter((f) => !f.includes('node_modules') && readFileSync(f, 'utf8').includes(word)).sort();
  it('only his chat and his insight call the function', () => {
    expect(holding(['app', 'packs', 'lib', 'core', 'scripts', 'components', 'db'], 'onehr_chair_talent_past'))
      .toEqual(['db/migrations/20600_onehr_chair_talent_past.sql', 'packs/performance/onehr/chair-talent-model.ts', 'packs/performance/onehr/chair-talent-service.ts']);
    const service = readFileSync('packs/performance/onehr/chair-talent-service.ts', 'utf8');
    expect(service.match(/select app\.onehr_chair_talent_past/g)).toHaveLength(1);
    expect(service).not.toMatch(/export (async )?(function|const) pastTalent/);
    // Two calls: the chat's world and his own Talent Box page.
    expect(service.match(/pastTalent\(tx, (true|false)\)/g)).toEqual(['pastTalent(tx, false)', 'pastTalent(tx, true)']);
  });
});
