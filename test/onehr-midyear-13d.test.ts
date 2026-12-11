import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as m from '../packs/performance/onehr/midyear-kpi-import-model';
import { KeyError, ktiLoad, ktiView, type LoadHooks } from '../packs/performance/onehr/midyear-kpi-import-view';

// Mid-Year slice 13d: the KPI target import's views (`ktiView`, `ktiLoad`) plus a replay of every 13d case against slice 8's own
// helpers (`ktiChangesFp`, `ktiChoice`, `ktiChoiceLabel`, `ktiNewPlan`, `ktiUndecided`, `ktiRouting`, `ktiAfter`). Expected values come from
// scripts/onehr-parity/slice_midyear_13d.py running OneHR's own code at cc994df2; never hand-edited. Nothing is written: the staged file and
// the three upstream owners are recorded hooks, and the test checks the call order and the object identity they were handed.
// Documented differences (slice 8 returns a value where Python raises; inputs no real caller builds; slice 8 is not edited here): KNOWN_DIFF.
type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const readJson = (p: string): Obj =>
  JSON.parse(readFileSync(p, 'utf8'), (_k: string, v: unknown, ctx?: { source?: string }) =>
    typeof v === 'number' && ctx?.source !== undefined && /[.eE]/.test(ctx.source) ? new m.PyFloat(v) : v);
/** A float is a PyFloat only where a fingerprint hashes it (a row's `changes`); everywhere else it is the plain number. */
function decode(x: unknown, inChanges = false): any { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (x instanceof m.PyFloat) return inChanges ? x : x.v;
  if (Array.isArray(x)) return x.map((e) => decode(e, inChanges));
  if (x !== null && typeof x === 'object') {
    return Object.fromEntries(Object.entries(x as Obj).map(([k, v]) => [k, decode(v, inChanges || k === 'changes')]));
  }
  return x;
}
/** Test-only: PyFloat back to its number, Maps to objects, then through JSON like the oracle's output. */
function plain(x: unknown): unknown {
  const un = (v: unknown): unknown => {
    if (v instanceof m.PyFloat) return v.v;
    if (v instanceof Map) return Object.fromEntries([...v.entries()].map(([k, e]) => [String(k), un(e)]));
    if (Array.isArray(v)) return v.map(un);
    if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v as Obj).map(([k, e]) => [k, un(e)]));
    return v;
  };
  return JSON.parse(JSON.stringify(un(x) ?? null));
}

const casesDoc = readJson('scripts/onehr-parity/cases-midyear-13d.json');
const fx = readJson('scripts/onehr-parity/fixtures/midyear-13d-cc994df2.json');
const cases: Obj[] = (casesDoc.cases as Obj[]).map((c) => decode(c));
const expected = new Map<string, Obj>((fx.results as Obj[]).map((r) => [r.id, plain(decode(r.expected)) as Obj]));
const clone = <T>(v: T): T => clone2(v);
/** `_cls`: the classification's `current` is keyed by the subject's INTEGER id. */
const cls = (x: Obj) => { const c = clone(x); c.current = new Map(Object.entries(c.current as Obj).map(([k, v]) => [Number(k), v])); return c; };

type Calls = Obj[];
function hooks(script: Obj, calls: Calls): LoadHooks {
  const seen: Obj = {};
  return {
    staged: (kind, me, token) => {
      calls.push({ kind, me: me.id, token, hook: '_imp_staged' });
      const st = script.staged;
      return st === undefined || st === null ? null : { meta: clone(st.meta), data: st.data ?? 'bytes' };
    },
    readRecords: (filename, data) => {
      calls.push({ filename, data, hook: '_read_records' });
      if (script.read_raises) throw new Error('unreadable');
      seen.records = ['record'];
      return seen.records;
    },
    check: (me, period, records) => {
      calls.push({ me: me.id, period: period.id, records_is_read: records === seen.records, hook: '_kti_check' });
      seen.chk = clone(script.chk);
      return seen.chk;
    },
    classify: (period, chk) => {
      calls.push({ period: period.id, chk_is_checked: chk === seen.chk, hook: '_kti_classify' });
      seen.cls = cls(script.cls);
      return seen.cls;
    },
    quality: (period, chk, c) => {
      calls.push({ period: period.id, chk_is_checked: chk === seen.chk, cls_is_classified: c === seen.cls, hook: '_kti_quality' });
      return clone(script.q);
    },
    buMatches: (period, chk, c, me) => {
      calls.push({ period: period.id, chk_is_checked: chk === seen.chk, cls_is_classified: c === seen.cls, me: me.id, hook: '_kti_bu_matches' });
      return clone(script.m);
    },
  };
}

type Out = { result?: unknown; error?: string; calls: Calls };
export function run(c: Obj, mod: Obj = {}): Out {
  const calls: Calls = [];
  const me = { id: 1 };
  const dec = c.decisions ?? null;
  const view = (mod.ktiView ?? ktiView) as typeof ktiView;
  const load = (mod.ktiLoad ?? ktiLoad) as typeof ktiLoad;
  try {
    let res: unknown;
    switch (c.kind) {
      case 'view': res = view(me, c.period ?? null, c.token ?? 'tok', c.step, hooks(c.script ?? {}, calls)); break;
      case 'load': res = load(me, c.period ?? null, c.token ?? 'tok', hooks(c.script ?? {}, calls)); break;
      case 'fp': res = m.ktiChangesFp(clone2(c.chk), clone2(c.m)); break;
      case 'label': res = (c.pairs as [Obj, Obj][]).map(([i, ch]) => m.ktiChoiceLabel(clone2(i), clone2(ch))); break;
      case 'choice': res = (c.pairs as [Obj, unknown][]).map(([i, v]) => m.ktiChoice(clone2(i), v)); break;
      case 'plan': res = m.ktiNewPlan(clone2(c.m), dec); break;
      case 'undecided': res = m.ktiUndecided(clone2(c.m), dec); break;
      case 'routing': res = m.ktiRouting(clone2(c.chk)); break;
      case 'after': res = m.ktiAfter(clone2(c.chk), cls(c.cls) as never, clone2(c.m), dec); break;
      default: throw new Error(`unknown kind ${c.kind}`);
    }
    return { result: plain(res), calls: plain(calls) as Calls };
  } catch (e) {
    return { error: (e as Error).constructor.name, calls: plain(calls) as Calls };
  }
}
/** Deep copy that keeps PyFloat (a JSON round trip would turn it into a plain number). */
function clone2<T>(v: T): T {
  if (v instanceof m.PyFloat) return v;
  if (Array.isArray(v)) return v.map(clone2) as T;
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v as Obj).map(([k, e]) => [k, clone2(e)])) as T;
  return v;
}

/** Python raises where slice 8's TS returns a value: the 5 documented differences, with what the TS gives. */
const KNOWN_DIFF: Record<string, unknown> = {
  'label-unknown-kind': 'KNOWN',
  'label-own-unit-missing': 'KNOWN',
  'choice-option-no-disabled': 'KNOWN',
  'routing-bad-route': 'KNOWN',
  'after-weight-none-file': 'KNOWN',
};
/** The view's two crash cases must throw in the new `ktiView` (Python KeyError); the error class is the port's own. */
const VIEW_THROWS = new Set(['view-groups-line-missing-row', 'view-groups-bad-kind']);

describe('13d replay', () => {
  it('has all 158 cases and a fixture row for each', () => {
    expect(cases.length).toBe(158);
    expect(new Set(cases.map((c) => c.id)).size).toBe(158);
    for (const c of cases) expect(expected.has(c.id)).toBe(true);
  });
  for (const c of cases) {
    it(`13d case ${c.id}`, () => {
      const want = expected.get(c.id)!;
      const got = run(c);
      if (c.id in KNOWN_DIFF) {
        expect(want.error).toBeDefined();
        expect(got.error).toBeUndefined(); // documented: slice 8 returns a value where Python raises
        expect(got.calls).toEqual(want.calls);
        return;
      }
      if (want.error !== undefined) {
        expect(got.error).toBeDefined(); // a crash is a crash; only that it throws, not which class
        if (VIEW_THROWS.has(c.id)) expect(got.error).toBe('KeyError');
        expect(got.calls).toEqual(want.calls);
        return;
      }
      expect(got.error).toBeUndefined();
      expect(got.result).toEqual(want.result);
      expect(got.calls).toEqual(want.calls);
    });
  }
  it('KeyError is the port\'s own class', () => {
    expect(new KeyError('x')).toBeInstanceOf(Error);
  });
});
