// Mid-Year slice 13b part 2: the KPI targets import's quality step. The TS port equals the fixture OneHR's own Python produced
// (cc994df2, `_kti_quality` with its real `_imp_fp` / `_kpi_key` / `_KTI_LOOK`) on synthetic worlds: the fix groups, the look groups
// (weights, linked, not taking part, units, library), the clean count and the fingerprint. 12 cases are `direct: true`: shapes the
// real tables never produce (NULL active / name / weight), kept because the port's own guards must hold. Named mutants:
// scripts/onehr-parity/mutants_midyear_13b.py (each names its killing case).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ktiQuality, type QualityHooks } from '../packs/performance/onehr/midyear-kpi-import-quality';
import { fmtG } from '../packs/performance/onehr/midyear-kpi-import-model';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-13b-cc994df2.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-13b.json', 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const want = new Map<string, unknown>((fx.results as { id: string; expected: unknown }[]).map((r) => [r.id, r.expected]));
const rows: Row[] = cases.cases;

/** The oracle's `cls`: per person, the current lines name -> {weightage}, in the case's order. */
function clsOf(c: Row) {
  const current = new Map<unknown, Map<string, Row>>();
  for (const [sid, name, wt] of c.current as [unknown, string, unknown][]) {
    if (!current.has(sid)) current.set(sid, new Map());
    current.get(sid)!.set(name, { weightage: wt });
  }
  return { current };
}
function hooksOf(c: Row, calls: string[]): QualityHooks {
  return {
    libraryRows: () => { calls.push('library'); return (c.w.library ?? []).map((l: Row) => ({ business_group: l.business_group, kpi_name: l.kpi_name, active: l.active ?? null })); },
    aliasRows: () => { calls.push('aliases'); return (c.w.aliases ?? []).map((a: Row) => ({ business_group: a.business_group, alias_key: a.alias_key })); },
  };
}

describe('Mid-Year 13b: the KPI import quality, replayed against OneHR\'s own answers', () => {
  it('has every case answered, 12 of them direct', () => {
    expect(rows.length).toBe(88);
    expect(want.size).toBe(88);
    expect(rows.filter((r) => r.direct).length).toBe(12);
  });
  for (const c of rows) {
    it(`${c.id}${c.direct ? ' (direct)' : ''}`, () => {
      const calls: string[] = [];
      const got = ktiQuality(structuredClone(c.chk), clsOf(c), hooksOf(c, calls));
      expect(JSON.parse(JSON.stringify(got))).toEqual(want.get(c.id));
      expect(calls).toEqual(['library', 'aliases']); // one read each, nothing else
    });
  }
});

// Python's `'%g' % x` rounds an exact tie half to even (the values below were printed by CPython).
describe('fmtG: six significant digits as Python prints them', () => {
  const py: [number, string][] = [
    [123456.5, '123456'], [123457.5, '123458'], [999999.5, '1e+06'], [100.125, '100.125'], [1e6, '1e+06'], [1234567.5, '1.23457e+06'],
    [12345.67, '12345.7'], [99999.95, '99999.9'], [1e-5, '1e-05'], [-123456.5, '-123456'], [0.5, '0.5'], [2.5e20, '2.5e+20'],
    [0.0001234565, '0.000123457'], [100, '100'], [33.33, '33.33'], [-0.25, '-0.25'],
  ];
  for (const [n, s] of py) it(`${n} -> ${s}`, () => expect(fmtG(n)).toBe(s));
});

// Hand checks of Python behaviours no oracle case reaches (CPython: `sorted({10, 9, 2})` is [2, 9, 10]).
describe('fix rows sort as numbers', () => {
  it('10 comes after 9 and 2', () => {
    const chk = { errors: [10, 2, 9, 10].map((row) => ({ row, kind: 'k' })), valid: [], not_part: [], rows: 10 };
    const got = ktiQuality(chk, { current: new Map() }, { libraryRows: () => [], aliasRows: () => [] });
    expect(got.fix).toEqual([{ kind: 'k', n: 4, rows: [2, 9, 10] }]);
  });
});
