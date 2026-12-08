import { describe, expect, it } from 'vitest';
import * as m from '../packs/performance/onehr/midyear-kpi-import-model';
import casesDoc from '../scripts/onehr-parity/cases-midyear-8.json';
import fixture from '../scripts/onehr-parity/fixtures/midyear-8-cc994df2.json';

// Mid-Year slice 8: the KPI targets import (File, Quality, Changes, Apply). Expected values come from
// scripts/onehr-parity/slice_midyear_8.py running OneHR's own code at cc994df2 on synthetic rows; never hand-edited.
// Nothing is written: every database step is a recorded hook. Quirks kept on purpose (each has a case):
//  1 ktiPostStep duplicates impPost with its own words and has no refusal rollback path.
//  2 impUndecided honours an item default; ktiUndecided does not.
//  3 A target pick on a tie stays undecided.
//  4 An admin-role subject reads as "Unknown Employee ID".
//  5 The clean count excludes flagged rows except look_skips.
//  6 ktiNames' word boundary is [A-Za-z0-9].
//  7 impItems mutates its input; impPost re-runs changes() but keeps the old items.
//  8 ktiOldApproverCols matches only the lowercase "approver [123]( employee id)?".
//  9 ktiScaleText omits Multiple when it is 0; ktiChoiceLabel prints "None" for a null unit.
// 10 kpiLineName(null, "x") is " · x"; ktiNum yields floats, so a sig hashes differently from an int-valued one.
// 11 ktiAfter's cls.current int-vs-string key miss; pick returns "" on the first present empty value.
type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Case = Obj & { id: string; kind: string; guards: string[] };
const cases = (casesDoc as unknown as { cases: Case[] }).cases;
const fx = fixture as unknown as { results: { id: string; expected: unknown }[] };
const expected = new Map(fx.results.map((r) => [r.id, r.expected]));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const NOW = '2026-12-08 02:00:00';

const unitNorm = (raw: unknown): string | null => {
  const s = String(raw ?? '').split(/\s+/).filter(Boolean).join(' ');
  if (!s) return null;
  return s.toLowerCase().replaceAll(' ', '') === 'rm(mil)' ? 'RM (mil)' : s.slice(0, 40);
};
const deps: Partial<m.Deps> = {
  unitNorm,
  refusal: (t: string) => t.toLowerCase().includes('ignore previous'),
  focusSep: ' · ',
  displayCompany: (_bg: unknown, co: unknown) => co as string,
};
const norm = (x: unknown) => JSON.parse(JSON.stringify(m.toPlain(x) ?? null));

function run(c0: Case, mod: typeof m = m): unknown {
  const c = clone(c0);
  const calls: unknown[][] = [];
  const meta: Obj = { ...(c.meta ?? {}) };
  const form: Obj = { ...(c.form ?? {}) };
  const a: Obj = c.args ?? {};
  const world: Obj = c.world ?? {};
  const me = { id: c.me ?? 1 };
  const period = { id: 5, name: c.periodName ?? 'Mid-Year' };
  const urlFor = (e: string, kw: Obj = {}) => {
    const ks = Object.keys(kw).sort();
    return e + (ks.length ? '?' + ks.map((k) => `${k}=${String(kw[k])}`).join('&') : '');
  };
  const spec: Obj = {
    page: 'admin_import_x',
    changes: () => clone(c.ch ?? { decide: [], fp: [] }),
    apply: (_ctx: unknown, dec: Obj) => {
      calls.push(['apply', { ...dec }]);
      if (c.applyRaises) throw new mod.ImportRefusal(c.applyRaises);
      return { ...(c.applyResult ?? { added: 1 }) };
    },
  };
  if (c.spec?.answers) spec.answers = (u: Obj) => (c.spec.answers as unknown[]).includes(u.id);
  const ctx: Obj = c.ctx ?? { errors: [] };
  const kept = c.kept !== false;
  const metaSet = (kind: string, token: string, kw: Obj) => { calls.push(['metaSet', kind, token, kw]); Object.assign(meta, kw); };
  const io = {
    form: { get: (k: string) => (k in form ? (form[k] as string) : null), has: (k: string) => k in form },
    urlFor,
    flash: (msg: string, cat = 'message') => { calls.push(['flash', msg, cat]); },
    redirect: (u: string) => { calls.push(['redirect', u]); return u; },
    metaSet,
    unstage: (kind: string) => { calls.push(['unstage', kind]); },
    backup: (kind: string): [string | null, string] => {
      calls.push(['backup', kind]);
      const b = 'backup' in c ? c.backup : '/backups/x.db';
      return b ? [b, ''] : [null, c.backupWhy ?? 'the backup failed'];
    },
    isSuper: () => Boolean(c.super),
    now: () => NOW,
    rollback: () => { calls.push(['rollback']); },
    spec: () => spec,
    load: () => (kept ? { spec, meta, ctx, q: c.quality } : null),
  };
  const kio = {
    ...io,
    load: () => (kept ? { meta, chk: ctx, cls: { current: new Map(Object.entries(c.cls?.current ?? {})) }, q: c.quality, m: c.m } : null),
    apply: (_chk: Obj, _m: Obj, dec: Obj) => { calls.push(['ktiApply', { ...dec }]); return { ...(c.applyResult ?? { added: 1 }) }; },
    commit: () => { calls.push(['commit']); },
    redoFlush: (uid: unknown) => { calls.push(['redoFlush', uid]); },
    logAndFlash: () => { calls.push(['logAndFlash']); },
  };
  if (meta.changes === '__FP__') meta.changes = mod.impFp((c.ch ?? {}).fp);
  else if (meta.changes === '__KFP__') meta.changes = mod.ktiChangesFp(c.ctx ?? {}, c.m ?? {});
  const wrap = (out: unknown) => ({ out, calls });
  const h: m.CheckHooks = {
    resolveMany: (eids) => Object.fromEntries(Object.entries((world.resolved ?? {}) as Obj).filter(([e]) => eids.includes(e)).map(([e, v]) => [e, [v[0], Boolean(v[1])] as [Obj, boolean]])),
    canAccess: (_u, bg) => !((world.outside ?? []) as unknown[]).includes(bg),
    isParticipant: (s) => !((world.notPart ?? []) as unknown[]).includes(s.employee_id),
    setupReleasedAt: (uid) => ((world.released ?? []) as unknown[]).includes(uid),
    bgConfig: (bg) => (((world.bgConfig ?? []) as unknown[]).includes(bg) ? { business_group: bg, mechanism: 'A' } : null),
    kpiValues: (_r, _cfg, name) => {
      const got = world.values?.[name];
      if (got == null) return [{ method: 'More', unit: '%', weightage: 10, rate1: 1, rate2: 2, rate3: 3, rate4: 4, rate5: 5, threshold: null, target: null, multiple: null, excellence: null, approver_ids: [], category: '', description: '' }, null];
      return got.err ? [null, got.err] : [got.vals, null];
    },
    kpiModerator: (_s, raw) => {
      const got = world.moderators?.[raw || ''];
      return got?.err ? [null, got.err] : [got ?? { route: 'lm', moderator_name: 'LM', approver_ids: [9] }, null];
    },
  };
  const k = c.kind;
  const f = mod as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  switch (k) {
    case 'fp': return norm(f.impFp(a.obj));
    case 'quality': {
      const s: Obj = { ...a.spec };
      const ke = s.ktiErr; delete s.ktiErr;
      if (ke) s.err_kind = f.ktiErrKind;
      return norm(f.impQuality(s, a.ctx));
    }
    case 'errKind': return norm(a.kti ? f.ktiErrKind(a.why) : f.impErrKind({ fix_kinds: a.fix_kinds ?? [] }, a.why));
    case 'items': return norm({ items: f.impItems(a.ch), ch: a.ch });
    case 'reason': {
      const dec = a.decisions ?? {};
      return norm({
        issue: f.impReasonIssue(a.ch, dec, deps),
        undecided: f.impUndecided(a.ch, dec).map((i: Obj) => i.key),
        hits: (a.ch.decide ?? []).filter((g: Obj) => g.reason).map((g: Obj) => f.impReasonHits(g.reason, g, dec)),
      });
    }
    case 'reasonText': return norm(f.impReasonTextIssue(a.txt, a.mx, a.missing, deps));
    case 'stepsOnly': return norm(wrap(f.impStepsOnly('admin_import_x', io)));
    case 'impPost': return norm(wrap(f.impPost('x', me, io as never, deps)));
    case 'ktiPost': return norm(wrap(f.ktiPostStep(me, period, form.token ?? '', kio as never)));
    case 'ktiCheck': return norm(f.ktiCheck(me, period, a.records, h, deps));
    case 'libRow': return norm(f.ktiLibRow({ 'BG\u0001k': a.rows }, 'BG', 'k', a.co));
    case 'sigId': return norm(a.target ? f.ktiSigId(f.ktiTargetSig(a.target, deps)) : f.ktiSigId(a.sig));
    case 'newPlan': return norm(f.ktiNewPlan(a.m, a.decisions));
    case 'ktiUndecided': return norm(f.ktiUndecided(a.m, a.decisions).map((i: Obj) => i.key));
    case 'routing': return norm(f.ktiRouting(a.chk));
    case 'after': return norm(f.ktiAfter(a.chk, { current: new Map(Object.entries(a.cls?.current ?? {})) }, a.m, a.decisions));
    case 'changesFp': return norm(f.ktiChangesFp(a.chk, a.m));
    case 'oldApprover': return norm(f.ktiOldApproverCols(a.records));
    case 'pure': {
      const p = a.params as unknown[];
      switch (a.fn) {
        case '_kti_names': return Boolean(f.ktiNames(...(p as [string, string])));
        case '_kti_num': return norm(f.ktiNum(p[0]));
        case '_kti_scale_text': return norm(f.ktiScaleText(...(p as [Obj, string])));
        case '_kti_pick_setup': return norm(f.ktiPickSetup(...(p as [Obj[], Obj])));
        case '_kti_choice': return norm(f.ktiChoice(...(p as [Obj, unknown])));
        case '_kti_qualifier': return norm(f.ktiQualifier(p[0]));
        case '_kti_named_in': return norm(f.ktiNamedIn(...(p as [Obj, string[]])));
        case '_kti_choice_label': return norm(f.ktiChoiceLabel(...(p as [Obj, Obj])));
        case '_records_left_note': return norm(f.recordsLeftNote(p[0]));
        case '_kti_same_scale': return norm(f.ktiSameScale(...(p as [Obj, Obj])));
        case '_kti_target_sig': return norm(f.ktiTargetSig(p[0], deps));
        case 'kpi_line_name': return norm(f.kpiLineName(p[0], p[1], deps));
        case '_kti_unit_terms': return norm(f.ktiUnitTerms(p[0], p[1], p[2], deps));
        case '_kti_lib_row': return norm(f.ktiLibRow(p[0], ...(p.slice(1) as [string, string, string])));
        default: throw new Error('unknown pure fn ' + String(a.fn));
      }
    }
    default: throw new Error('unknown kind ' + k);
  }
}

describe('Mid-Year slice 8: KPI targets import parity with OneHR cc994df2', () => {
  it('has one fixture result per case', () => {
    expect(cases.length).toBe(212);
    expect(expected.size).toBe(cases.length);
  });
  for (const c of cases) {
    it(`${c.kind} ${c.id}`, () => {
      expect(expected.has(c.id)).toBe(true);
      expect(run(c)).toEqual(expected.get(c.id));
    });
  }
});

describe('Mid-Year slice 8: guard falsification (a flipped guard must fail parity)', () => {
  const mutate = (patch: Partial<typeof m>, ids: string[]) => {
    const mod = { ...m, ...patch } as typeof m;
    const failed = cases.filter((c) => ids.includes(c.id) || ids.length === 0).filter((c) => {
      try { return JSON.stringify(run(c, mod)) !== JSON.stringify(expected.get(c.id)); } catch { return true; }
    });
    expect(failed.length).toBeGreaterThan(0);
  };
  it('a hash that drops the first 8 chars to 7 is caught', () => {
    mutate({ ktiSigId: (s: unknown) => m.ktiSigId(s).slice(0, 7) }, cases.filter((c) => c.kind === 'sigId').map((c) => c.id));
  });
  it('an import that applies without the super admin check is caught', () => {
    mutate({ impPost: (k, u, io, d) => m.impPost(k, u, { ...io, isSuper: () => true }, d) }, cases.filter((c) => c.kind === 'impPost').map((c) => c.id));
  });
  it('a scale compare that ignores every column is caught', () => {
    mutate({ ktiSameScale: () => true }, cases.filter((c) => c.kind === 'pure' && c.args.fn === '_kti_same_scale').map((c) => c.id));
  });
  it('an old-approver check that matches nothing is caught', () => {
    mutate({ ktiOldApproverCols: () => false }, cases.filter((c) => c.kind === 'oldApprover').map((c) => c.id));
  });
});
