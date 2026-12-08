import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as gmodel from '../packs/performance/onehr/yearend-calibration-group-model';
import * as gsvc from '../packs/performance/onehr/yearend-calibration-group-service';
import * as tmodel from '../packs/performance/onehr/yearend-talent-move-model';
import * as perms from '../packs/performance/onehr/yearend-permissions';
import * as tsvc from '../packs/performance/onehr/yearend-talent-move-service';

// Year-End slice 2: BU calibration groups, the Group Chief / BG CEO split, the calibrator's own Talent Box, the group reset and
// the Group Chief's one-by-one lock, held to OneHR's own Python (scripts/onehr-parity/yearend_2.py derives the fixture from
// app.py at cc994df2; synthetic rows only).
type GM = typeof gmodel; type GS = typeof gsvc; type TM = typeof tmodel;
interface Case {
  id: string; kind: string; guards: string[]; world?: gsvc.GroupWorld; stubs?: Record<string, unknown>; rows?: { id: number; perf_band: string | null; pot_band: string | null; overall: string | null; base_perf?: string | null; base_pot?: string | null }[];
  gid?: number; uid?: number; subjects?: number[]; hods?: number[]; bare?: boolean; ctx?: Record<string, unknown>; population?: number[]; call?: { uid: number; subject: number; perf?: string | null; pot?: string | null; just?: string | null };
  remark?: string | null; sids?: number[]; overalls?: Record<string, string>; incoming?: Record<string, string | null>; pot_effective?: Record<string, string | null>;
  request?: { uid: number; form: Record<string, string> }; args?: unknown[]; super_remark?: string | null;
}
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-2.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-2-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected]));
const PERIOD_ID = 7;
const CYCLE_ID = 8;
const NOW = '2099-01-01 00:00:00';
const shimRefusal = (t: string) => ((t ?? '').toLowerCase().includes('ignore previous') ? true : null);
const SESSION_COLS = ['id', 'cycle_id', 'tier', 'scope_key', 'business_group', 'scope_label', 'locked_at', 'locked_by'] as const;
const ADJ_COLS = ['id', 'session_id', 'subject_id', 'original_band', 'adjusted_band', 'justification', 'adjusted_by', 'adjusted_at', 'seen_band', 'pinned', 'gp_set', 'gp_prev'] as const;
const pick = (r: object, cols: readonly string[]) => Object.fromEntries(cols.map((c) => [c, (r as Record<string, unknown>)[c] ?? null]));
const sortedBy = <T,>(rows: T[], key: (r: T) => number) => [...rows].sort((a, b) => key(a) - key(b));

interface Mods { gm: GM; gs: GS; tm: TM; ts: typeof tsvc }

function seededOf(c: Case): Set<string | null> {
  const w = c.world ?? ({} as gsvc.GroupWorld);
  const s = new Set<string | null>();
  for (const r of [...(w.pm_calibration_adjustments ?? []), ...(w.calibration_adjustments ?? [])]) s.add(r.adjusted_at ?? null);
  for (const r of w.calib_tbox_moves ?? []) s.add(r.moved_at ?? null);
  return s;
}
const adjDump = (rows: tsvc.CalibAdjustment[], seeded: Set<string | null>) => sortedBy(rows, (r) => r.id).map((r) => {
  const d = pick(r, ADJ_COLS); if (d.adjusted_at !== null && !seeded.has(d.adjusted_at as string)) d.adjusted_at = 'NOW'; return d;
});
const logOf = (rows: object[], cols: string[]) => rows.map((r) => pick(r, cols));

function moveHooks(m: Mods, c: Case): tsvc.TalentMoveHooks {
  return {
    unitOut: async () => null, activeCycleName: async () => '2026 Year-End', storedTextRefusal: shimRefusal,
    superRemarkNow: () => c.super_remark ?? null, prerunOnEvent: async () => {},
  } as unknown as tsvc.TalentMoveHooks;
}

async function runGroups(m: Mods, c: Case) {
  const w = c.world!; const idx = m.gs.buildBuGroups(w); const users = new Map(w.users.map((u) => [u.id, u]));
  const kinds = m.gs.hodSeatKinds(w, idx); const out: Record<string, unknown> = {};
  for (const sid of c.subjects ?? []) {
    const u = users.get(sid)!;
    const s = c.bare ? { id: u.id, business_group: u.business_group, company: u.company } : u;
    const gs = m.gs.buGroupsOfPerson(idx, s);
    out[String(sid)] = { groups: gs.map((g) => g.id), key: m.gs.buScopeKey(idx, s), keys: m.gs.buScopeKeys(idx, s), may_hold: gs.map((g) => m.gs.buMayHold(g, sid)), tags: gs.map((g) => g.roleTag) };
  }
  out.hod = Object.fromEntries((c.hods ?? []).map((h) => [String(h), [m.gs.hodHasRole(kinds, h), m.gs.gradehHodHasRole(kinds, h)]]));
  out.kinds = kinds.map((k) => [...k].sort((a, b) => a - b));
  return out;
}

function tboxCtx(m: Mods, store: ReturnType<GS['createMemoryGroupStore']>, c: Case): gsvc.TboxCtx {
  const cx = c.ctx as { scope_key: string; business_group: string; scope_label: string; tier?: string; sess_tier?: string };
  const t = store.tables; const tier = cx.sess_tier ?? 'buceo';
  const find = (ss: tsvc.CalibSession[], cid: number) => ss.find((s) => s.cycle_id === cid && s.tier === tier && s.scope_key === cx.scope_key) ?? null;
  const w = c.world!; const pop = (c.population ?? []).slice().sort((a, b) => a - b).map((id) => w.users.find((u) => u.id === id)!).map((u) => ({ id: u.id, full_name: u.full_name, company: u.company }));
  return { ...cx, period: { id: PERIOD_ID }, cycle_id: CYCLE_ID, population: pop, pm_session: find(t.sessions.perf, PERIOD_ID), pot_session: find(t.sessions.pot, CYCLE_ID), grp: store.idx.all.get(c.gid!) ?? null } as gsvc.TboxCtx;
}
function tboxHooks(m: Mods, c: Case): gsvc.TboxHooks {
  const st = c.stubs ?? {};
  return {
    bgClosed: async (_ctx, company) => ((company === null ? st.bg_closed : st.bg_closed_unit) as string) ?? null,
    windowClosed: async (which) => ((which === 'pm' ? st.window_pm : st.window_pot) as string) ?? null,
    rows: async () => (c.rows ?? []).map((r) => ({ userId: r.id, perf_band: r.perf_band, pot_band: r.pot_band, overall: r.overall,
      category: r.perf_band && r.pot_band ? m.tm.talentCategory(r.perf_band, r.pot_band) : null, tbx_base_perf: r.base_perf ?? null, tbx_base_pot: r.base_pot ?? null })),
    ratio: async () => (st.ratio as gsvc.RatioEntry) ?? null,
    move: moveHooks(m, c),
  } as unknown as gsvc.TboxHooks;
}

async function runCgstate(m: Mods, c: Case) {
  const store = m.gs.createMemoryGroupStore(c.world!, () => NOW, PERIOD_ID, CYCLE_ID);
  return { state: await m.gs.cgTboxState(store.tbox, tboxHooks(m, c), tboxCtx(m, store, c)) };
}
async function runCgmove(m: Mods, c: Case) {
  const store = m.gs.createMemoryGroupStore(c.world!, () => NOW, PERIOD_ID, CYCLE_ID);
  const h = tboxHooks(m, c); const ctx = tboxCtx(m, store, c);
  ctx.tbx = await m.gs.cgTboxState(store.tbox, h, ctx);
  const call = c.call!; const u = (await store.base.user(call.uid))!;
  let ret: unknown;
  try { ret = await m.gs.cgTboxMove(store.tbox, h, u, ctx, call.subject, call.perf ?? null, call.pot ?? null, call.just ?? null); } catch (e) {
    if ((e as Error).name !== 'GPRowRemarkRequired') throw e;
    ret = { raised: 'GPRowRemarkRequired', msg: (e as Error).message };
  }
  const seeded = seededOf(c);
  return { ret, tbx: ctx.tbx, moves: store.moves.map((r) => { const d = pick(r, ['cycle_id', 'scope_key', 'subject_id', 'perf_band', 'pot_band', 'perf_from', 'pot_from', 'justification', 'moved_by', 'moved_at']); if (d.moved_at !== null && !seeded.has(d.moved_at as string)) d.moved_at = 'NOW'; return d; }),
    log: logOf(store.tables.activity, ['user_id', 'action', 'detail', 'target_user_id']) };
}
async function runReset(m: Mods, c: Case) {
  const st = c.stubs ?? {};
  const store = m.gs.createMemoryGroupStore(c.world!, () => NOW, PERIOD_ID, CYCLE_ID);
  const hooks: gsvc.ResetHooks = {
    move: moveHooks(m, c), bgClosedAny: async () => (st.bg_closed_any as string) ?? null, lateLeaderOut: async () => !!st.late_leader_out,
    lateRefusal: async () => (st.late as string) ?? null, lateHeld: async () => !!st.late_held,
  };
  const me = (await store.base.user(c.uid!))!;
  let ret: unknown;
  try { ret = await m.gs.buGroupReset(store.reset, hooks, me, c.gid!, c.remark ?? null); } catch (e) {
    if (!(e instanceof m.gs.Abort)) throw e;
    ret = { aborted: e.code };
  }
  const seeded = seededOf(c);
  return { ret, pm: adjDump(store.tables.adj.perf, seeded), pot: adjDump(store.tables.adj.pot, seeded), log: logOf(store.tables.activity, ['user_id', 'action', 'detail']) };
}
async function runGrouplock(m: Mods, c: Case) {
  const st = c.stubs ?? {};
  const store = m.gs.createMemoryGroupStore(c.world!, () => NOW, PERIOD_ID, CYCLE_ID);
  const refresh: [number, number[], string][] = [];
  const hooks: gsvc.GroupLockHooks = {
    move: moveHooks(m, c), windowClosedGroup: async () => (st.window_group as string) ?? null,
    incoming: async (sid) => c.incoming?.[String(sid)] ?? null, potEffective: async (sid) => c.pot_effective?.[String(sid)] ?? null,
    recordRefresh: async (pid, ids, why) => { refresh.push([pid, [...ids].sort((a, b) => a - b), why]); },
  };
  const cx = c.ctx as { business_group: string | null; scope_label?: string };
  const w = c.world!;
  const ctx: gsvc.GroupLockCtx = {
    period: { id: PERIOD_ID }, business_group: cx.business_group ?? null, scope_label: cx.scope_label ?? 'Finance',
    session: store.tables.sessions.perf.find((s) => s.cycle_id === PERIOD_ID && s.tier === 'group' && s.scope_key === String(c.gid)) ?? null,
    overalls: new Map(Object.entries(c.overalls ?? {}).map(([k, v]) => [Number(k), v])),
    population: (c.population ?? []).slice().sort((a, b) => a - b).map((id) => w.users.find((u) => u.id === id)!).map((u) => ({ id: u.id, full_name: u.full_name, company: u.company })),
  };
  const u = (await store.base.user(c.uid!))!;
  const [done, skipped] = await m.gs.groupLockPeople(store.lockStore, hooks, u, ctx, c.gid!, c.sids ?? []);
  const seeded = seededOf(c); const lk = (rows: object[]) => rows.map((r) => pick(r, ['cycle_id', 'group_id', 'subject_id', 'band', 'locked_by']));
  const t = store.tables;
  return { ret: [done, skipped], refresh, locks: lk(store.locks.perf), potLocks: lk(store.locks.pot), log: logOf(t.activity, ['user_id', 'action', 'detail']),
    pm: adjDump(t.adj.perf, seeded), pot: adjDump(t.adj.pot, seeded),
    pmSessions: sortedBy(t.sessions.perf, (s) => s.id).map((s) => pick(s, SESSION_COLS)), potSessions: sortedBy(t.sessions.pot, (s) => s.id).map((s) => pick(s, SESSION_COLS)) };
}
async function runMode(m: Mods, c: Case) {
  const store = m.gs.createMemoryGroupStore(c.world!, () => NOW, PERIOD_ID, CYCLE_ID); const s = store.mode; const gid = c.gid!;
  const mo = m.gm.calibGroupMode(await s.setting(m.gm.calibGroupModeKey(gid)));
  const on = (await s.setting(m.gm.calibNobgceoKey(gid))) === '1';
  const seats = await s.bgceoSeatsByBg();
  const members = await s.members(gid);
  const n = on && mo.mode === 'blend' ? members.filter((x) => m.gm.calibHasNoBgceo(seats, x.business_group ?? '', x.id)).length : 0;
  const people: Record<string, unknown> = {};
  for (const sid of c.subjects ?? []) {
    const subj = (await s.user(sid))!; const mf = await m.gs.modeFor(s, gid, subj);
    people[String(sid)] = { modeFor: mf, share: m.gm.gcChiefShare(mf), group: await s.groupOf(sid), reads: await m.gs.gcReadsOnly(s, sid), noBg: m.gm.calibHasNoBgceo(seats, subj.business_group ?? '', sid) };
  }
  return { mode: mo, share: m.gm.gcChiefShare(mo), word: m.gm.calibGroupModeWord(mo), nobgceoOn: on, n, words: m.gm.calibGroupModeWords(mo, n), people };
}
async function runAdmin(m: Mods, c: Case) {
  const store = m.gs.createMemoryGroupStore(c.world!, () => NOW, PERIOD_ID, CYCLE_ID); const rq = c.request!;
  const me = await store.base.user(rq.uid);
  const r = await m.gs.adminCalibrationGroupAction(store.mode, me, rq.form, PERIOD_ID);
  const settings = [...store.settings.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, value]) => ({ key, value }));
  return { ret: r.aborted !== undefined ? { aborted: r.aborted } : { redirect: r.redirect }, flash: r.flash, settings, log: logOf(r.log, ['user_id', 'action', 'detail']), refresh: r.refresh };
}
async function runSeat(m: Mods, c: Case) {
  const st = c.stubs ?? {}; const store = m.gs.createMemoryGroupStore(c.world!, () => NOW, PERIOD_ID, CYCLE_ID);
  const me = (await store.base.user(c.uid!))!; const a = c.args as unknown[];
  const actor = { isSuper: m.tm.isSuper(me), isSubAdmin: !!(st.sub_admin ?? false), hasTick: !!(st.seat_item ?? true), canAccessBg: !!(st.access_bg ?? true), canAccessUnit: !!(st.access ?? true) };
  return m.gm.seatScopeError(actor, a[0] as string, ((a[2] as string | null) || a[1]) as string, !!a[3], !!a[2]);
}

async function run(m: Mods, c: Case): Promise<unknown> {
  switch (c.kind) {
    case 'groups': return runGroups(m, c);
    case 'cgstate': return runCgstate(m, c);
    case 'cgmove': return runCgmove(m, c);
    case 'reset': return runReset(m, c);
    case 'grouplock': return runGrouplock(m, c);
    case 'mode': return runMode(m, c);
    case 'suggest': return m.gm.calibSuggest(c.args![0] as string | null, c.args![1] as string | null, c.args![2] as gmodel.GroupMode, (c.args![3] as string[] | undefined) ?? m.tm.PM_BAND_ORDER);
    case 'adminmode': return runAdmin(m, c);
    case 'seat': return runSeat(m, c);
    default: throw new Error(`unknown kind ${c.kind}`);
  }
}
const REAL: Mods = { gm: gmodel, gs: gsvc, tm: tmodel, ts: tsvc };
const norm = (v: unknown) => JSON.parse(JSON.stringify(v === undefined ? null : v));

describe('Year-End slice 2 parity (OneHR cc994df2)', () => {
  it('the fixture is OneHR-derived and covers every case', () => {
    expect(FIX.provenance.onehrCommit).toBe('cc994df2');
    expect(CASES.length).toBeGreaterThan(100);
    expect(CASES.every((c) => EXPECTED.has(c.id))).toBe(true);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(norm(await run(REAL, c))).toEqual(EXPECTED.get(c.id));
  });
});

// Falsification. Every guard tag is tied to a case; the real source is mutated one operator at a time (an `if` forced false or
// true, a comparison or `&&` / `||` swapped, a `!` dropped, a string emptied, a number bumped), transpiled and run against every case.
// A tag is falsified when a mutant fails a case tagged with it. Mutants come from the TypeScript AST, so no hand-kept strings.
const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
type Edit = { start: number; end: number; text: string; what: string };
function edits(file: string): Edit[] {
  const src = readFileSync(join(ROOT, file), 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.ES2022, true);
  const out: Edit[] = [];
  const swap: Record<number, [string, string]> = {
    [ts.SyntaxKind.EqualsEqualsEqualsToken]: ['===', '!=='], [ts.SyntaxKind.ExclamationEqualsEqualsToken]: ['!==', '==='],
    [ts.SyntaxKind.AmpersandAmpersandToken]: ['&&', '||'], [ts.SyntaxKind.BarBarToken]: ['||', '&&'],
    [ts.SyntaxKind.LessThanToken]: ['<', '<='], [ts.SyntaxKind.GreaterThanToken]: ['>', '>='],
    [ts.SyntaxKind.LessThanEqualsToken]: ['<=', '<'], [ts.SyntaxKind.GreaterThanEqualsToken]: ['>=', '>'],
    [ts.SyntaxKind.QuestionQuestionToken]: ['??', '||'],
  };
  const visit = (n: ts.Node): void => {
    if (ts.isIfStatement(n)) {
      const e = n.expression; const t = src.slice(e.getStart(sf), e.end);
      out.push({ start: e.getStart(sf), end: e.end, text: 'false', what: `if(${t.slice(0, 40)})->false` }, { start: e.getStart(sf), end: e.end, text: 'true', what: `if(${t.slice(0, 40)})->true` });
    }
    if (ts.isBinaryExpression(n) && swap[n.operatorToken.kind]) {
      const tk = n.operatorToken; out.push({ start: tk.getStart(sf), end: tk.end, text: swap[tk.kind][1], what: `${swap[tk.kind][0]}->${swap[tk.kind][1]}@${tk.getStart(sf)}` });
    }
    if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.ExclamationToken) out.push({ start: n.getStart(sf), end: n.operand.getStart(sf), text: '', what: `!drop@${n.getStart(sf)}` });
    if (ts.isStringLiteral(n) && n.text.length > 1 && !ts.isImportDeclaration(n.parent) && !ts.isPropertyAssignment(n.parent) && !ts.isElementAccessExpression(n.parent)) out.push({ start: n.getStart(sf), end: n.end, text: "'zz'", what: `str@${n.getStart(sf)}` });
    if (ts.isNumericLiteral(n) && !ts.isPropertySignature(n.parent)) out.push({ start: n.getStart(sf), end: n.end, text: `(${n.text}+1)`, what: `num@${n.getStart(sf)}` });
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}
type Req = (p: string) => unknown;
function load(file: string, edit: Edit | null, req: Req): Record<string, unknown> {
  let src = readFileSync(join(ROOT, file), 'utf8');
  if (edit) src = src.slice(0, edit.start) + edit.text + src.slice(edit.end);
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, req);
  return mod.exports;
}
function build(which: 'gs' | 'gm', edit: Edit): Mods {
  const gm = (which === 'gm' ? load('yearend-calibration-group-model.ts', edit, (q) => (q === './yearend-permissions' ? perms : (() => { throw new Error(q); })())) : gmodel) as GM;
  const gs = (which === 'gs' ? load('yearend-calibration-group-service.ts', edit, (q) => REQS(q, gm)) : which === 'gm' ? load('yearend-calibration-group-service.ts', null, (q) => REQS(q, gm)) : gsvc) as GS;
  return { gm, gs, tm: tmodel, ts: tsvc };
}
function REQS(q: string, gm: GM): unknown {
  if (q === './yearend-calibration-group-model') return gm;
  if (q === './yearend-talent-move-model') return tmodel;
  if (q === './yearend-permissions') return perms;
  if (q === './yearend-talent-move-service') return tsvc;
  throw new Error(`unexpected import ${q}`);
}
async function killedTags(which: 'gs' | 'gm', edit: Edit): Promise<Set<string>> {
  const out = new Set<string>(); let m: Mods;
  try { m = build(which, edit); } catch { return out; } // a mutant that does not load is not a falsification of any one rule
  for (const c of CASES) {
    let got: unknown;
    try { got = norm(await run(m, c)); } catch { c.guards.forEach((g) => out.add(g)); continue; }
    if (JSON.stringify(got) !== JSON.stringify(EXPECTED.get(c.id))) c.guards.forEach((g) => out.add(g));
  }
  return out;
}

describe('Year-End slice 2 falsification', () => {
  const MUTS: ['gs' | 'gm', Edit][] = [...edits('yearend-calibration-group-service.ts').map((e) => ['gs', e] as ['gs', Edit]), ...edits('yearend-calibration-group-model.ts').map((e) => ['gm', e] as ['gm', Edit])];
  let killed = new Set<string>();
  it('mutants are generated from both slice 2 sources', () => { expect(MUTS.length).toBeGreaterThan(300); });
  it('the real source passes every case, so a failing mutant is a real falsification', async () => {
    for (const c of CASES) expect(norm(await run(REAL, c)), c.id).toEqual(EXPECTED.get(c.id));
  });
  it('every guard tag is falsified by a mutant that fails a case tagged with it', async () => {
    for (const [w, e] of MUTS) (await killedTags(w, e)).forEach((t) => killed.add(t));
    const tagged = new Set(CASES.flatMap((c) => c.guards));
    expect(CASES.every((c) => c.guards.length > 0)).toBe(true);
    expect([...tagged].filter((g) => !killed.has(g)).sort()).toEqual([]);
    killed = new Set();
  }, 280000);
});
