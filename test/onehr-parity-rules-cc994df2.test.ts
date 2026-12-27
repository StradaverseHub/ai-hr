import { describe, expect, it } from 'vitest';
import {
  bandDistance, bandFiveFromForm, buBlendN, calibSuggest, careerCapGrades, curveKeyForPct, effectiveValue, jgRank,
  ladderMonotonic, parseIdpGoals, potentialBand, pyFloat, pyRound2, scaleError, scoreKpiLine, tcLadderTop,
} from '../packs/performance/onehr/source-rules';
import manifest from '../scripts/onehr-parity/parity-manifest.json';
import casesDoc from '../scripts/onehr-parity/cases.json';
import fixture from '../scripts/onehr-parity/fixtures/scorers-cc994df2.json';
import targets from '../scripts/onehr-parity/targets.json';

// ai-hr rewrite P1 slice 2a. Expected values come from running OneHR's own extracted functions at cc994df2
// (scripts/onehr-parity/derive.py, never hand-edited); this file holds the TypeScript port in source-rules.ts to them.
type Case = { id: string; fn: string; args: unknown[]; guards: string[] };
type Fn = (...a: never[]) => unknown;
type Impl = Record<string, Fn>;
const cases = casesDoc.cases as Case[];
const expected = new Map(fixture.results.map((r) => [r.id, r.expected as unknown]));
const port: Impl = {
  pm_score_kpi_line: scoreKpiLine,
  pm_ladder_monotonic: ladderMonotonic,
  pm_effective_value: effectiveValue,
  pm_scale_error: scaleError,
  pm_band_distance: bandDistance,
  pm_curve_key_for_pct: curveKeyForPct,
  calib_suggest: calibSuggest,
  bu_blend_n: buBlendN,
  _band_five_from_form: bandFiveFromForm,
  potential_band: potentialBand,
  _career_cap_grades: careerCapGrades,
  _jg_rank: jgRank,
  tc_ladder_top: tcLadderTop,
  _pm_parse_idp_goals: parseIdpGoals,
};
const rules = Object.keys(port);
const slice1 = ['pm_rating_mechanism_a', 'pm_pct_mechanism_b_base', 'pm_pct_mechanism_b_excellence', 'talent_category'];

/** Deep equality on JSON values: Python's tuples are JSON arrays, None is null; key order does not matter. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k)
    && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function run(impl: Impl, c: Case): unknown {
  try {
    return (impl[c.fn] as (...a: unknown[]) => unknown)(...structuredClone(c.args));
  } catch (e) {
    return `raised ${(e as Error).message}`;
  }
}
const mismatches = (impl: Impl, fn: string) => cases.filter((c) => c.fn === fn && !same(run(impl, c), expected.get(c.id)));

describe('OneHR parity cc994df2, slice 2a: coverage', () => {
  it('ports every scorer target that slice 1 did not', () => {
    // Slice 2b's scorers are held by onehr-parity-guards-cc994df2.test.ts.
    expect([...slice1, ...rules].every((r) => targets.scorers.includes(r))).toBe(true);
    expect(manifest.entries.filter((e) => e.role === 'scorer').map((e) => e.name).sort()).toEqual([...targets.scorers].sort());
    expect(Object.keys(fixture.caseCounts)).toEqual(expect.arrayContaining([...targets.scorers]));
  });

  it('records the declared modules and stubs the extracted code may reach', () => {
    expect(manifest.declared.modules).toMatchObject({ math: ['floor', 'isfinite'], json: ['loads'] });
    expect(manifest.declared.stubs).toEqual(['get_thresholds']);
  });

  it('has guard-tagged cases for every rule', () => {
    for (const fn of rules) {
      const own = cases.filter((c) => c.fn === fn);
      expect(own.length, fn).toBeGreaterThanOrEqual(6);
      for (const c of own) expect(c.guards.length, c.id).toBeGreaterThan(0);
    }
  });
});

describe('OneHR parity cc994df2, slice 2a: the TypeScript port', () => {
  for (const fn of rules) {
    it(`${fn} matches every fixture case exactly`, () => expect(mismatches(port, fn).map((c) => c.id)).toEqual([]));
  }

  it('gives the values OneHR documents', () => {
    // Written from the rules' own words, not read from the fixture.
    expect(ladderMonotonic({ rate1: 10, rate2: 50, rate3: 30, rate4: 40, rate5: 20 }, 'more')).toBe(false);
    expect(bandDistance('UA', 'OU')).toBe(4);
    expect(curveKeyForPct(70)).toBe('normal');
    expect(curveKeyForPct(130)).toBe('normal');
    expect(buBlendN([['ME', 50], ['AE', 50]], ['UA', 'BE', 'ME', 'AE', 'OU'])).toBe('ME');
    expect(calibSuggest('ME', 'AE', { mode: 'blend', bg: 50, chief: 50 })).toEqual([null, 'ME or AE', 'halfway between the two calls']);
    expect(potentialBand(14, [14, 26])).toBe('Low');
    expect(() => potentialBand(14)).toThrow(/thresholds/);
    expect(jgRank('H')).toBe(0);
    expect(tcLadderTop({}, 'Any')).toBe(20);
  });

  it('reads numbers the way Python float() does', () => {
    expect(pyFloat('1_000.5')).toBe(1000.5);
    expect(pyFloat('.5')).toBe(0.5);
    expect(pyFloat('2.')).toBe(2);
    expect(pyFloat('-Infinity')).toBe(-Infinity);
    // Python round(v, 2): exact value, ties to even.
    expect([3.005, 1.125, 1.375, 2.675, 4.5].map(pyRound2)).toEqual([3, 1.12, 1.38, 2.67, 4.5]);
    for (const bad of ['', '.', '1__0', '_1', '0x10', '1e', 'abc']) expect(() => pyFloat(bad), bad).toThrow();
  });
});

// Falsification: each mutant breaks one guard; the fixture must catch it on a case tagged with that guard.
type Line = Parameters<typeof scoreKpiLine>[1];
const mutants: { name: string; fn: string; guard: string; impl: Fn }[] = [
  { name: 'rating line ignored', fn: 'pm_score_kpi_line', guard: 'rating-line',
    impl: ((c: { mechanism: 'A' | 'B'; variant: string }, t: Line, a: number | null) => scoreKpiLine(c, { ...t, rating_line: null }, a)) as Fn },
  { name: 'null multiple not read as 0', fn: 'pm_score_kpi_line', guard: 'multiple-none',
    impl: ((c: { mechanism: 'A' | 'B'; variant: string }, t: Line, a: number | null) => scoreKpiLine(c, { ...t, multiple: t.multiple ?? 100 }, a)) as Fn },
  { name: 'ladder allows equal rungs', fn: 'pm_ladder_monotonic', guard: 'strict',
    impl: ((t: Record<string, number>, m: string) => ladderMonotonic(t, m) || (t.rate1 <= t.rate2 && t.rate2 <= t.rate3 && t.rate3 <= t.rate4 && t.rate4 <= t.rate5 && m === 'more')) as Fn },
  { name: 'first approval, not last', fn: 'pm_effective_value', guard: 'last-step',
    impl: ((t: Parameters<typeof effectiveValue>[0]) => effectiveValue({ ...t, approvals: t.approvals ? [...t.approvals].reverse() : t.approvals })) as Fn },
  { name: 'zero target allowed', fn: 'pm_scale_error', guard: 'zero-target',
    impl: ((c: never, m: string, v: Record<string, number | null>, n?: string) => (v.target === 0 ? null : scaleError(c, m, v, n))) as Fn },
  { name: 'excellence not checked', fn: 'pm_scale_error', guard: 'excellence',
    impl: ((c: { mechanism: 'A' | 'B'; variant: string } | null, m: string, v: never, n?: string) => scaleError(c && { ...c, variant: 'base' }, m, v, n)) as Fn },
  { name: 'signed distance', fn: 'pm_band_distance', guard: 'absolute',
    impl: ((a: string, b: string) => { const o = ['UA', 'BE', 'ME', 'AE', 'OU']; return o.includes(a) && o.includes(b) ? o.indexOf(b) - o.indexOf(a) : 0; }) as Fn },
  { name: '70 reads as negative', fn: 'pm_curve_key_for_pct', guard: 'boundary',
    impl: ((p: number | null) => (p !== null && p <= 70 ? 'negative' : curveKeyForPct(p))) as Fn },
  { name: 'no halfway tie', fn: 'calib_suggest', guard: 'halfway-tie',
    impl: ((...a: Parameters<typeof calibSuggest>) => { const r = calibSuggest(...a); return r[1] ? [r[1].split(' or ')[1], null, 'the blend of the two calls'] : r; }) as Fn },
  { name: 'halfway takes the higher', fn: 'bu_blend_n', guard: 'halfway-lower',
    impl: ((p: [string | null, number | null][], o: string[]) => { const r = buBlendN(p, o); const ps = p.filter(([b, w]) => b && o.includes(b) && (w || 0) > 0); const x = ps.reduce((s, [b, w]) => s + o.indexOf(b as string) * (w as number), 0) / ps.reduce((s, [, w]) => s + (w as number), 0); return r && Math.abs(x - Math.floor(x) - 0.5) < 1e-9 ? o[Math.floor(x) + 1] : r; }) as Fn },
  { name: 'equal starts allowed', fn: '_band_five_from_form', guard: 'strictly-rising',
    impl: ((f: Record<string, string>) => { const r = bandFiveFromForm(f); return r[1]?.includes('must start higher than') && !r[1].includes('UA') ? [{}, null] : r; }) as Fn },
  { name: 'cut-off exclusive', fn: 'potential_band', guard: 'inclusive',
    impl: ((s: number | null, t?: [number, number]) => (s !== null && t && s === t[0] ? 'Mid' : potentialBand(s, t))) as Fn },
  { name: 'letter grade -1', fn: '_jg_rank', guard: 'letter-grade',
    impl: ((g: unknown) => (jgRank(g) === 0 ? -1 : jgRank(g))) as Fn },
  { name: 'next step dropped', fn: '_career_cap_grades', guard: 'next-step',
    impl: ((r: { grade?: unknown; next_step?: unknown }[], c: unknown, s?: number) => careerCapGrades(r.map((x) => ({ ...x, next_step: false })), c, s)) as Fn },
  { name: 'default top 21', fn: 'tc_ladder_top', guard: 'default-top',
    impl: ((t: Record<string, Record<string, unknown> | null>, b: string) => { const r = tcLadderTop(t, b); return r === 20 ? 21 : r; }) as Fn },
  { name: 'ids not whitelisted', fn: '_pm_parse_idp_goals', guard: 'whitelist-ids',
    impl: ((raw: string | null, _v: string[], n: number) => parseIdpGoals(raw, [...'abcdefghijklmnopqrstuvwxyz'].flatMap((x) => [x, `${x}1`, `${x}2`, 'zz']), n)) as Fn },
  { name: 'one goal too many', fn: '_pm_parse_idp_goals', guard: 'max-goals',
    impl: ((raw: string | null, v: string[], n: number) => parseIdpGoals(raw, v, n + 1)) as Fn },
];

describe('OneHR parity cc994df2, slice 2a: falsification', () => {
  it('passes the unmutated port (control)', () => {
    for (const fn of rules) expect(mismatches(port, fn)).toEqual([]);
  });

  for (const m of mutants) {
    it(`catches "${m.name}" on a ${m.guard} case`, () => {
      const caught = mismatches({ ...port, [m.fn]: m.impl }, m.fn);
      expect(caught.length).toBeGreaterThan(0);
      expect(caught.some((c) => c.guards.includes(m.guard))).toBe(true);
    });
  }

  it('falsifies every rule except the one-line default holders', () => {
    const hit = new Set(mutants.map((m) => m.fn));
    expect(rules.filter((r) => !hit.has(r))).toEqual([]);
  });
});
