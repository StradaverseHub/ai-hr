import { describe, expect, it } from 'vitest';
import {
  askLeaks, askWantsResult, calibRemarkOver, csvCell, emailWaveAt, emailWaveError, properName, remarkGroundingError,
  rewriteGroundingError, rrCell, rrExportHeader, storedFamily, storeBlock, xlNum, type WaveRules,
} from '../packs/performance/onehr/source-guards';
import manifest from '../scripts/onehr-parity/parity-manifest.json';
import casesDoc from '../scripts/onehr-parity/cases.json';
import fixture from '../scripts/onehr-parity/fixtures/scorers-cc994df2.json';
import targets from '../scripts/onehr-parity/targets.json';

// ai-hr rewrite P1 slice 2b. Expected values come from running OneHR's own extracted functions at cc994df2
// (scripts/onehr-parity/derive.py, never hand-edited); this file holds the TypeScript port in source-guards.ts to them.
type Case = { id: string; fn: string; args: unknown[]; guards: string[] };
type Fn = (...a: never[]) => unknown;
type Impl = Record<string, Fn>;
const cases = casesDoc.cases as Case[];
const expected = new Map(fixture.results.map((r) => [r.id, r.expected as unknown]));
const port: Impl = {
  _remark_grounding_error: remarkGroundingError,
  _rewrite_grounding_error: rewriteGroundingError,
  _calib_remark_over: calibRemarkOver,
  email_wave_error: emailWaveError,
  _email_wave_at: emailWaveAt,
  _xl_num: xlNum,
  _rr_cell: rrCell,
  _csv_cell: csvCell,
  _ask_wants_result: askWantsResult,
  _ASK_LEAK_RE: askLeaks,
  proper_name: properName,
  _stored_family: storedFamily,
};
const guards = Object.keys(port);
type Entry = { name: string; file: string; source: string };
const entries = manifest.entries as Entry[];
const entry = (name: string) => entries.find((e) => e.name === name);

/** Case inputs are JSON: {"$datetime": "..."} is a naive UTC datetime in OneHR, a UTC instant here. */
function decode(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decode);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Object.keys(o).length === 1 && typeof o.$datetime === 'string') return new Date(`${o.$datetime}Z`);
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decode(x)]));
  }
  return v;
}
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
    return (impl[c.fn] as (...a: unknown[]) => unknown)(...(decode(structuredClone(c.args)) as unknown[]));
  } catch (e) {
    return `raised ${(e as Error).message}`;
  }
}
const mismatches = (impl: Impl, fn: string) => cases.filter((c) => c.fn === fn && !same(run(impl, c), expected.get(c.id)));

describe('OneHR parity cc994df2, slice 2b: coverage and provenance', () => {
  it('ports every 2b target and records each in the manifest', () => {
    for (const fn of guards.filter((g) => g !== '_ASK_LEAK_RE')) expect(targets.scorers, fn).toContain(fn);
    expect(targets.constants).toContain('_ASK_LEAK_RE');
    for (const fn of guards) expect(entry(fn), fn).toBeDefined();
    for (const fn of guards) expect(Object.keys(fixture.caseCounts), fn).toContain(fn);
  });

  it('reads ai_draft.py as a second source file, with its own SHA256', () => {
    expect(targets.fileOf).toMatchObject({ _stored_family: 'ai_draft.py', STORE_BLOCK: 'ai_draft.py' });
    expect(entry('_stored_family')?.file).toBe('ai_draft.py');
    expect(entry('proper_name')?.file).toBe('app.py');
    const files = manifest.provenance.files as Record<string, string>;
    expect(Object.keys(files).sort()).toEqual(['ai_draft.py', 'app.py']);
    expect(files['app.py']).toBe(manifest.provenance.fileSha256);
    expect(files['ai_draft.py']).toMatch(/^[0-9a-f]{64}$/);
    expect(files['ai_draft.py']).not.toBe(files['app.py']);
    expect(fixture.provenance.files).toEqual(files);
  });

  it('declares re (pure attributes only) and timedelta, nothing that reaches out', () => {
    // The whole declaration, slice 2c's screening modules included: widening it must change this test.
    expect(manifest.declared.modules).toEqual({
      math: ['floor', 'isfinite'], json: ['loads'],
      re: ['compile', 'search', 'findall', 'sub', 'split', 'fullmatch', 'I', 'S', 'M'],
      base64: ['b64decode'], unicodedata: ['normalize'], codecs: ['decode'],
    });
    expect(manifest.declared.names).toEqual({ timedelta: 'datetime.timedelta' });
  });

  it('has guard-tagged cases for every 2b function', () => {
    for (const fn of guards) {
      const own = cases.filter((c) => c.fn === fn);
      expect(own.length, fn).toBeGreaterThanOrEqual(6);
      for (const c of own) expect(c.guards.length, c.id).toBeGreaterThan(0);
    }
  });

  it('holds the export header and the stored-note table to their extracted literals', () => {
    const header = entry('_RR_EXPORT_HEADER')?.source ?? '';
    expect(rrExportHeader).toHaveLength(44);
    expect([...header.matchAll(/"([^"]+)"/g)].map((m) => m[1])).toEqual([...rrExportHeader]);
    expect(entry('STORE_BLOCK')?.source).toBe('STORE_BLOCK = {"self": ("injection",), "manager": ("injection", "not_allowed")}');
    expect(storeBlock).toEqual({ self: ['injection'], manager: ['injection', 'not_allowed'] });
  });
});

describe('OneHR parity cc994df2, slice 2b: the TypeScript port', () => {
  for (const fn of guards) {
    it(`${fn} matches every fixture case exactly`, () => expect(mismatches(port, fn).map((c) => c.id)).toEqual([]));
  }
});

const mutants: { name: string; fn: string; guard: string; impl: Fn }[] = [
  { name: 'invented figure ignored', fn: '_remark_grounding_error', guard: 'invented-figure',
    impl: ((h: never, t: string, ...r: never[]) => remarkGroundingError(h, t.replace(/\d+(\.\d+)?%?|\btwo\b/g, ''), ...r)) as Fn },
  { name: 'one more new word allowed', fn: '_remark_grounding_error', guard: 'novel-allowance',
    impl: ((h: never, t: string, e?: string, tool?: string, ratio?: number, strict?: boolean, floor = 3) =>
      remarkGroundingError(h, t, e, tool, ratio, strict, floor + 1)) as Fn },
  { name: 'approved draft not read', fn: '_remark_grounding_error', guard: 'approved-draft',
    impl: ((h: { role: string; content: string }[] | null, ...r: never[]) =>
      remarkGroundingError((h ?? []).filter((m) => m.role !== 'agent'), ...(r as unknown as [string]))) as Fn },
  { name: 'rewrite ratio 25%', fn: '_rewrite_grounding_error', guard: 'rewrite-ratio',
    impl: ((d: string, i: string, c: string, t: string) => {
      if (!(d || '').trim()) return rewriteGroundingError(d, i, c, t);
      const e = remarkGroundingError([{ role: 'user', content: `${d} ${i}` }], t, c, 'rewrite', 0.25);
      return e ? (rewriteGroundingError(d, i, c, t) ?? 'refused at 25%') : null;
    }) as Fn },
  { name: 'group calibrator counts words', fn: '_calib_remark_over', guard: 'bugrp-tier',
    impl: ((tier: string, t: string) => calibRemarkOver(tier === 'bugrp' ? 'hod' : tier, t)) as Fn },
  { name: 'gap may equal the send time', fn: 'email_wave_error', guard: 'gap-need',
    impl: ((s: number, g: number) => emailWaveError(s, g === null ? g : g - 1)) as Fn },
  { name: 'fractional waves', fn: '_email_wave_at', guard: 'whole-waves',
    impl: ((i: number, r: WaveRules, s: Date) => emailWaveAt(i, { ...r, size: r.size, gap: r.gap }, new Date(s.getTime() + (i % r.size) * 60_000))) as Fn },
  { name: 'whole numbers become numbers', fn: '_xl_num', guard: 'whole-stays-text',
    impl: ((v: unknown) => (typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : xlNum(v))) as Fn },
  { name: '@ not guarded', fn: '_rr_cell', guard: 'formula-lead',
    impl: ((v: unknown) => (typeof v === 'string' && v.startsWith('@') ? v : rrCell(v))) as Fn },
  { name: 'signed numbers guarded', fn: '_csv_cell', guard: 'signed-number', impl: rrCell as Fn },
  { name: 'meaning questions answered', fn: '_ask_wants_result', guard: 'meaning-question',
    impl: ((m: string | null) => askWantsResult((m || '').replace(/\bmean\w*|\bdefin\w*|\bexplain what|\bwhat is an? |\bwhat are the/gi, 'tell me'))) as Fn },
  { name: 'band codes any case', fn: '_ASK_LEAK_RE', guard: 'case-sensitive-band',
    impl: ((t: string) => askLeaks(t.toUpperCase().replace(/STARS?/g, (s) => s.toLowerCase()))) as Fn },
  { name: 'short forms lowered', fn: 'proper_name', guard: 'keep-upper',
    impl: ((s: unknown) => (typeof s === 'string' ? properName(s.replace(/\b(QAQC|BKG|CEO|HR)\b/g, '$1X')) : s)) as Fn },
  { name: 'first small word lowered', fn: 'proper_name', guard: 'small-word-first',
    impl: ((s: unknown) => { const r = properName(s); return typeof r === 'string' ? r.replace(/^Of\b/, 'of') : r; }) as Fn },
  { name: '"if you" checked after "you are"', fn: '_stored_family', guard: 'family-order',
    impl: ((t: string) => (t.includes("you(?:'re| are) (?:an? |the )") ? 'reading / summarising AI' : storedFamily(t))) as Fn },
];

describe('OneHR parity cc994df2, slice 2b: falsification', () => {
  it('passes the unmutated port (control)', () => {
    for (const fn of guards) expect(mismatches(port, fn)).toEqual([]);
  });

  for (const m of mutants) {
    it(`catches "${m.name}" on a ${m.guard} case`, () => {
      const caught = mismatches({ ...port, [m.fn]: m.impl }, m.fn);
      expect(caught.length).toBeGreaterThan(0);
      expect(caught.some((c) => c.guards.includes(m.guard))).toBe(true);
    });
  }

  it('falsifies every 2b function', () => {
    const hit = new Set(mutants.map((m) => m.fn));
    expect(guards.filter((g) => !hit.has(g))).toEqual([]);
  });
});
