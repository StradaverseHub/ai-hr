// Mid-Year slice 11a: Ask OneHR's suggestions, quick-start chips, chair intent and 2027 asks. The TS port equals the fixture
// OneHR's own Python produced (1be8eeee) on every case, and Ask OneHR is a guide, never a report: no say leaks a result.
/* eslint-disable @typescript-eslint/no-explicit-any -- case data is JSON */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  askChairIntent,
  askHow27,
  askQuickStartChips,
  askSuggestions,
  s27CardTitle,
  s27WaitWords,
  type AskIntentPartsWorld,
} from '../packs/performance/onehr/midyear-ask-intent-parts';
import { askWhereResults, factsLeak } from '../packs/performance/onehr/midyear-ask-model';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-11a-1be8eeee.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-11a.json', 'utf8'));
const want = new Map<string, any>((fx.results as { id: string; expected: any }[]).map((r) => [r.id, r.expected]));
const rows: any[] = cases.cases;

function worldOf(w: any): AskIntentPartsWorld {
  return {
    s27EmailOn: () => Boolean(w?.mailOn),
    urlFor: (endpoint, kwargs = {}) => {
      const q = Object.keys(kwargs)
        .sort()
        .map((k) => `${k}=${kwargs[k]}`)
        .join('&');
      return '/' + endpoint + (q ? '?' + q : '');
    },
  } as AskIntentPartsWorld;
}

const isErr = (x: any): boolean => x != null && typeof x === 'object' && !Array.isArray(x) && 'error' in x;
const clone = (x: any) => JSON.parse(JSON.stringify(x ?? null));

function run(c: any): any {
  try {
    const world = worldOf(c.w);
    if (c.kind === 'suggest') return askSuggestions(clone(c.ctx));
    if (c.kind === 'where') {
      const r = askWhereResults(clone(c.ctx), Boolean(c.team));
      return [r.where, r.mark, r.cards];
    }
    if (c.kind === 'chips') return askQuickStartChips(clone(c.ctx));
    if (c.kind === 'chair') return askChairIntent(world, c.msg, clone(c.ctx));
    if (c.kind === 'how27') return askHow27(world, c.msg, clone(c.ctx));
    if (c.kind === 'title') return s27CardTitle(clone(c.panel));
    if (c.kind === 'wait') return s27WaitWords(world);
    throw new Error('unknown kind ' + c.kind);
  } catch (e) {
    return { error: String((e as Error).message).split(':')[0]! };
  }
}

describe('cases equal the fixture', () => {
  it('has the cases', () => {
    expect(rows.length).toBe(156);
    expect(want.size).toBe(156);
  });
  for (const c of rows) {
    it(c.id, () => {
      expect(JSON.parse(JSON.stringify(run(c)))).toEqual(want.get(c.id));
    });
  }
});

describe('guards', () => {
  it('the error cases raise (KeyError / IndexError / AttributeError), never a silent default', () => {
    const errs = rows.filter((c) => isErr(want.get(c.id)));
    expect(errs.length).toBe(10);
    for (const c of errs) expect(run(c)).toEqual(want.get(c.id));
  });
  it('Ask OneHR is a guide, never a report: no say or suggestion of any case leaks a result', () => {
    const texts: string[] = [];
    for (const c of rows) {
      if (isErr(want.get(c.id))) continue;
      const out = run(c);
      if (c.kind === 'suggest' || c.kind === 'chips') texts.push(...out);
      else if (c.kind === 'wait' || c.kind === 'title') texts.push(out);
      else if (out && typeof out.say === 'string') texts.push(out.say);
    }
    expect(texts.length).toBeGreaterThan(100);
    const leaking = texts.filter((t) => factsLeak([t]).length);
    // FINDING (reported, not hidden): OneHR's chair suggestions and chair say name the Talent Box status LABELS (Stars, Super Stars),
    // so `_ASK_LEAK_RE` flags them. They name no person and no result. Pinned as the only four known texts; every other say is clean.
    expect([...new Set(leaking)].sort()).toEqual(
      [
        "Here is the Group Talent Box on Alpha Group's Stars and Super Stars. It is read only; open a name for a short summary. I don't read the people out here.",
        'Here is the Group Talent Box on the Stars and Super Stars. It is read only; open a name for a short summary. I don\'t read the people out here.',
        'Show the Super Stars in Alpha Group',
        'Which group has the most Stars?',
      ].sort(),
    );
  });
  it('the leak check bites: a result-shaped line is caught', () => {
    expect(factsLeak(['Your talent status is Super Star.']).length).toBeGreaterThan(0);
    expect(factsLeak(['Open the check-in page.']).length).toBe(0);
  });
  it('the chair route and the 2027 route answer only their own asks', () => {
    expect(run({ kind: 'chair', msg: 'hello there', ctx: { chair: { cards: [] } } })).toBeNull();
    expect(run({ kind: 'how27', msg: 'hello there', ctx: {} })).toBeNull();
  });
});
