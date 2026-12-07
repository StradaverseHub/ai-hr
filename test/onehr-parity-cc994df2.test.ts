import { describe, expect, it } from 'vitest';
import { scoreKPI } from '../packs/performance/onehr/model';
import {
  applyMultiple, pctBTransform, pctMechanismBBase, pctMechanismBExcellence, ratingMechanismA, talentCategory,
  type Method,
} from '../packs/performance/onehr/source-scorers';
import manifest from '../scripts/onehr-parity/parity-manifest.json';
import casesDoc from '../scripts/onehr-parity/cases.json';
import fixture from '../scripts/onehr-parity/fixtures/scorers-cc994df2.json';

// ai-hr rewrite P1 slice 1. The fixture's expected values come from running OneHR's own extracted functions at
// cc994df2 (scripts/onehr-parity/derive.py, never hand-edited); this file holds the TypeScript port to them.
type Case = { id: string; fn: string; args: unknown[]; guards: string[] };
type Impl = Record<string, (...a: never[]) => unknown>;
const cases = casesDoc.cases as Case[];
const expected = new Map(fixture.results.map((r) => [r.id, r.expected as unknown]));
const port: Impl = {
  pm_rating_mechanism_a: ratingMechanismA,
  pm_pct_mechanism_b_base: pctMechanismBBase,
  pm_pct_mechanism_b_excellence: pctMechanismBExcellence,
  talent_category: talentCategory,
};
const scorers = Object.keys(port);

/** Cases (of one scorer, or all) where `impl` disagrees with the OneHR fixture. Python's None is JSON null. */
function mismatches(impl: Impl, fn?: string): Case[] {
  return cases.filter((c) => (fn ? c.fn === fn : c.fn in impl) && (impl[c.fn] as (...a: unknown[]) => unknown)(...c.args) !== expected.get(c.id));
}

describe('OneHR parity baseline cc994df2: provenance', () => {
  it('binds the fixture to the manifest it was derived from', () => {
    expect(manifest.provenance.onehrCommit).toBe('cc994df2');
    expect(fixture.provenance.onehrCommit).toBe(manifest.provenance.onehrCommit);
    expect(fixture.provenance.fileSha256).toBe(manifest.provenance.fileSha256);
    expect(fixture.provenance.functions).toEqual(Object.fromEntries(manifest.entries.map((e) => [e.name, e.astSha256])));
  });

  it('has an expected value for every case and covers every scorer', () => {
    expect(cases.length).toBe(fixture.results.length);
    expect(cases.filter((c) => c.fn in port).length).toBe(103);
    expect(cases.length).toBeGreaterThan(100);
    for (const c of cases) expect(expected.has(c.id), c.id).toBe(true);
    // Slice 2a adds its own scorers; test/onehr-parity-rules-cc994df2.test.ts checks the full set.
    expect(Object.keys(fixture.caseCounts)).toEqual(expect.arrayContaining(scorers));
    expect(manifest.entries.filter((e) => e.role === 'scorer').map((e) => e.name)).toEqual(expect.arrayContaining(scorers));
  });

  it('carries negative-target and clamp cases for the scorers that need them', () => {
    const tags = (fn: string) => new Set(cases.filter((c) => c.fn === fn).flatMap((c) => c.guards));
    expect([...tags('pm_rating_mechanism_a')]).toEqual(expect.arrayContaining(['negative-target', 'floor-at-1']));
    for (const fn of ['pm_pct_mechanism_b_base', 'pm_pct_mechanism_b_excellence'])
      expect([...tags(fn)]).toEqual(expect.arrayContaining(['negative-target', 'clamp-at-0', 'zero-gate']));
  });
});

describe('OneHR parity baseline cc994df2: the TypeScript port', () => {
  for (const fn of scorers) {
    it(`${fn} matches every fixture case exactly`, () => {
      const n = cases.filter((c) => c.fn === fn).length;
      expect(n).toBeGreaterThanOrEqual(15);
      expect(mismatches(port, fn).map((c) => c.id)).toEqual([]);
    });
  }

  it('gives the values OneHR documents for a loss target (Signature PAT, -343)', () => {
    // Written from OneHR's stated rule, not read from the fixture.
    expect(pctMechanismBBase(-343, 'more', -1000, -343, 100)).toBe(100);
    expect(pctMechanismBBase(0, 'more', -1000, -343, 100)).toBe(200);
    expect(pctMechanismBBase(-686, 'more', -1000, -343, 100)).toBe(0);
    expect(pctMechanismBBase(-800, 'more', -1000, -343, 100)).toBe(0);
    expect(pctMechanismBBase(250, 'less', 300, 100, 100)).toBe(0);
    expect(pctMechanismBExcellence(100, 'more', -1000, -343, 0)).toBe(200);
    expect(applyMultiple(150, 0)).toBe(100);
    expect(pctBTransform(-343, 'less', -343)).toBe(100);
    expect(ratingMechanismA(-20, 'more', 0, 50, 100, 150, 200)).toBe(1);
    expect(talentCategory('ME', 'High')).toBe('Star');
    expect(talentCategory('XX', 'High')).toBeNull();
    expect(talentCategory('toString', 'High')).toBeNull();
  });
});

// Falsification: each mutant breaks one guard; the fixture must catch it on a case tagged with that guard.
const gate = (a: number, m: Method, t: number) => (m === 'more' ? a <= t : a >= t);
const noFlip = (v: number, m: Method, t: number) => (m !== 'more' ? (2 - v / t) * 100 : (v / t) * 100);
const mutants: { name: string; scorer: string; guard: string; impl: (...a: never[]) => unknown }[] = [
  { name: 'A: no floor', scorer: 'pm_rating_mechanism_a', guard: 'floor-at-1',
    impl: (a: number, m: Method, ...r: number[]) => { let x = 0; r.forEach((t, i) => { if (m === 'more' ? a >= t : a <= t) x = i + 1; }); return x; } },
  { name: 'A: strict thresholds', scorer: 'pm_rating_mechanism_a', guard: 'inclusive-threshold',
    impl: (a: number, m: Method, ...r: number[]) => { let x = 1; r.forEach((t, i) => { if (m === 'more' ? a > t : a < t) x = i + 1; }); return x; } },
  { name: 'B base: gate exclusive', scorer: 'pm_pct_mechanism_b_base', guard: 'zero-gate',
    impl: (a: number, m: Method, th: number, t: number, mul: number) => ((m === 'more' ? a < th : a > th) ? 0 : applyMultiple(pctBTransform(a, m, t), mul)) },
  { name: 'B base: no clamp', scorer: 'pm_pct_mechanism_b_base', guard: 'clamp-at-0',
    impl: (a: number, m: Method, th: number, t: number, mul: number) => { if (gate(a, m, th)) return 0; const raw = pctBTransform(a, m, t); return raw <= 100 ? raw : 100 + (raw - 100) * mul / 100; } },
  { name: 'B base: no negative flip', scorer: 'pm_pct_mechanism_b_base', guard: 'negative-target',
    impl: (a: number, m: Method, th: number, t: number, mul: number) => (gate(a, m, th) ? 0 : applyMultiple(noFlip(a, m, t), mul)) },
  { name: 'B excellence: no negative flip', scorer: 'pm_pct_mechanism_b_excellence', guard: 'negative-target',
    impl: (a: number, m: Method, th: number, t: number, e: number) => { if (gate(a, m, th)) return 0; const o = Math.min(noFlip(a, m, t), noFlip(e, m, t)); return o > 0 ? o : 0; } },
  { name: 'B excellence: no clamp', scorer: 'pm_pct_mechanism_b_excellence', guard: 'clamp-at-0',
    impl: (a: number, m: Method, th: number, t: number, e: number) => (gate(a, m, th) ? 0 : Math.min(pctBTransform(a, m, t), pctBTransform(e, m, t))) },
  { name: 'B excellence: no cap', scorer: 'pm_pct_mechanism_b_excellence', guard: 'excellence-cap',
    impl: (a: number, m: Method, th: number, t: number) => { if (gate(a, m, th)) return 0; const o = pctBTransform(a, m, t); return o > 0 ? o : 0; } },
  { name: 'talent: one cell moved', scorer: 'talent_category', guard: 'table',
    impl: (p: string | null, q: string | null) => (p === 'ME' && q === 'High' ? 'Super Star' : talentCategory(p, q)) },
  { name: 'talent: axes swapped', scorer: 'talent_category', guard: 'table',
    impl: (p: string | null, q: string | null) => talentCategory(q, p) },
];

describe('OneHR parity baseline cc994df2: falsification', () => {
  it('passes the unmutated port (control)', () => expect(mismatches(port)).toEqual([]));

  for (const m of mutants) {
    it(`catches "${m.name}" on a ${m.guard} case`, () => {
      const caught = mismatches({ ...port, [m.scorer]: m.impl }, m.scorer);
      expect(caught.length).toBeGreaterThan(0);
      expect(caught.some((c) => c.guards.includes(m.guard))).toBe(true);
    });
  }

  it('falsifies every scorer at least once', () => expect(new Set(mutants.map((m) => m.scorer))).toEqual(new Set(scorers)));
});

describe('OneHR parity baseline cc994df2: the native scorer gap (input to P2 step 5)', () => {
  // model.ts scoreKPI still follows a644fd6. Record exactly where it parts from cc994df2 so the gap cannot grow
  // or shrink silently; P2 step 5 moves scoreKPI onto source-scorers and empties this list.
  const nativeImpl: Impl = {
    pm_rating_mechanism_a: (a: number, method: Method, ...rates: number[]) =>
      scoreKPI(a, { mechanism: 'A', method, rates: rates as [number, number, number, number, number] }),
    pm_pct_mechanism_b_base: (a: number, method: Method, threshold: number, target: number, multiple: number) =>
      scoreKPI(a, { mechanism: 'B', method, variant: 'base', threshold, target, multiple, excellence: null }),
    pm_pct_mechanism_b_excellence: (a: number, method: Method, threshold: number, target: number, excellence: number) =>
      scoreKPI(a, { mechanism: 'B', method, variant: 'excellence', threshold, target, multiple: 0, excellence }),
    talent_category: talentCategory,
  };
  const close = (a: unknown, b: unknown) => typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-9 : a === b;

  it('differs from cc994df2 only on negative-target and clamp-at-0 cases', () => {
    const differ = cases.filter((c) => c.fn in nativeImpl && c.fn !== 'talent_category'
      && !close((nativeImpl[c.fn] as (...a: unknown[]) => unknown)(...c.args), expected.get(c.id)));
    expect(differ.length).toBeGreaterThan(0);
    for (const c of differ) expect(c.guards.some((g) => g === 'negative-target' || g === 'clamp-at-0'), c.id).toBe(true);
  });
});
