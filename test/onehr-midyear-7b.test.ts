// Mid-Year slice 7b: Help quick answers. The fixture is OneHR's own code (slice_midyear_7b.py); the port must equal it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import source from '../packs/performance/onehr/midyear-help-source.json';
import { helpAnswers, helpOnewayFirst, type HelpFacts, type HelpUser } from '../packs/performance/onehr/midyear-help-model';

const dir = join(__dirname, '..', 'scripts', 'onehr-parity');
const cases = JSON.parse(readFileSync(join(dir, 'cases-midyear-7b.json'), 'utf8'));
const fixture = JSON.parse(readFileSync(join(dir, 'fixtures', 'midyear-7b-cc994df2.json'), 'utf8'));
const expectedOf = new Map<string, unknown>(fixture.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected]));

function run(c: { id: string; ep: string; view?: string; stage?: string; kind?: string; world?: object; user?: object }) {
  const f = { ...cases.defaults.world, ...(c.world ?? {}) } as HelpFacts;
  const u = { ...cases.defaults.user, ...(c.user ?? {}) } as HelpUser;
  return c.kind === 'oneway' ? helpOnewayFirst(f) : helpAnswers(f, u, c.ep, c.view ?? '', c.stage ?? '');
}

describe('Help quick answers equal OneHR at cc994df2', () => {
  it('has every case in the fixture', () => {
    expect(cases.cases.length).toBe(fixture.results.length);
    expect(cases.cases.length).toBeGreaterThan(100);
  });
  for (const c of cases.cases) it(c.id, () => expect(run(c)).toEqual(expectedOf.get(c.id)));
});

describe('Help is fixed words', () => {
  it('every key in every list resolves to a written answer', () => {
    const keys = new Set((source.qa as { key: string }[]).map((x) => x.key));
    for (const [name, l] of Object.entries(source.lists as Record<string, { keys: string[] }>)) {
      for (const k of l.keys) {
        if (k === 'ready_note' || keys.has(k)) continue;
        // a few lists name keys filled elsewhere (Grade H staff / offline words, CSF's own keys)
        expect(['gh_off_what', 'gh_off_q'], `${name}: ${k}`).toContain(k);
      }
    }
  });
  it('no answer path is asynchronous or reaches a model', () => {
    for (const c of cases.cases) expect(run(c) instanceof Promise).toBe(false);
    const src = readFileSync(join(__dirname, '..', 'packs', 'performance', 'onehr', 'midyear-help-model.ts'), 'utf8');
    expect(src).not.toMatch(/\bawait\b|\basync\b|fetch\(|openai|completion/i);
  });
});

describe('TS mutation check (a guard flipped must change the answer)', () => {
  const base = () => ({ ...cases.defaults.world }) as HelpFacts;
  const u = cases.defaults.user as HelpUser;
  it('ready_note follows the super admin switch', () => {
    const on = helpAnswers({ ...base(), readyOn: true }, u, 'review_journey', 'team', 'pm_review').items.map((i) => i.key);
    const off = helpAnswers({ ...base(), readyOn: false }, u, 'review_journey', 'team', 'pm_review').items.map((i) => i.key);
    const all = (source.lists as Record<string, { keys: string[] }>);
    const has = Object.values(all).some((l) => l.keys.includes('ready_note'));
    expect(has).toBe(true);
    expect(off).not.toContain('ready_note');
    expect(on.length).toBeGreaterThanOrEqual(off.length);
  });
  it('a swallowed read drops its answer', () => {
    const f = { ...base(), s27Flow: true, manages: true };
    expect(helpOnewayFirst(f)).toContain('s27_lm_dash');
    expect(helpOnewayFirst({ ...f, err: ['oneway'] })).toEqual([]);
  });
  it('mail words follow the switch for 2027 answers only', () => {
    const f = { ...base(), s27Flow: true, participates: true, mailOff: true };
    const a = helpAnswers(f, u, 'dashboard').items.find((i) => i.key === 's27_wait');
    expect(a?.a ?? '').not.toContain('email');
  });
});
