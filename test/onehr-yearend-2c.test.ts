import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as gmodel from '../packs/performance/onehr/yearend-calibration-group-model';
import * as gsvc from '../packs/performance/onehr/yearend-calibration-group-service';
import * as tmodel from '../packs/performance/onehr/yearend-talent-move-model';
import * as perms from '../packs/performance/onehr/yearend-permissions';
import * as tsvc from '../packs/performance/onehr/yearend-talent-move-service';
import * as lsvc from '../packs/performance/onehr/yearend-calibration-lock-service';
import * as fresh from '../packs/performance/onehr/yearend-calibration-fresh-service';
import * as usvc from '../packs/performance/onehr/yearend-calibration-unlock-service';

// Year-End slice 2c: `calibration_bugroup_lock` (OneHR app.py @ cc994df2 L111820) and `calibration_bugroup_unlock` (tier bugrp), held to OneHR's own Python
// (scripts/onehr-parity/yearend_2c.py derives the fixture; synthetic rows only), then to one hand-written mutant per guard tag.
interface Case {
  id: string; kind: string; guards: string[]; uid: number; gid: number; form: Record<string, string>; world: gsvc.GroupWorld;
  stubs: { strict?: boolean; scored?: number; breaches?: string[]; bg_closed?: string | null; window_pm?: string | null; window_pot?: string | null;
    closes?: Record<string, string | null>; emails?: Record<string, string>; late_check_why?: Record<string, string | null>; late_held_by?: Record<string, { until_at: string | null }[]>;
    late_leader_out?: boolean | string; note_lands?: boolean; window_state?: Record<string, string> };
  pot_population?: number[];
}
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-2c.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-2c-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected]));
const PERIOD_ID = 7;
const CYCLE_ID = 8;
const NOW = '2099-01-01 00:00:00';
const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
const LOCK = 'yearend-calibration-lock-service.ts';
const UNLOCK = 'yearend-calibration-unlock-service.ts';
const LOCKS = CASES.filter((c) => c.kind === 'lock');
const UNLOCKS = CASES.filter((c) => c.kind === 'unlock');

type Mod = typeof lsvc;
function loadAny(file: string, edits: [string, string][]): Record<string, unknown> {
  let src = readFileSync(join(ROOT, file), 'utf8');
  for (const [from, to] of edits) {
    expect(src.split(from).length - 1, `edit must match exactly once: ${from}`).toBe(1);
    src = src.replace(from, () => to);
  }
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  const req = (q: string): unknown => {
    if (q === './yearend-calibration-group-service') return gsvc;
    if (q === './yearend-calibration-group-model') return gmodel;
    if (q === './yearend-talent-move-model') return tmodel;
    if (q === './yearend-permissions') return perms;
    if (q === './yearend-talent-move-service') return tsvc;
    if (q === './yearend-calibration-lock-service') return lsvc;
    if (q === './yearend-calibration-fresh-service') return fresh;
    throw new Error(`unexpected import ${q}`);
  };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, req);
  return mod.exports;
}
const load = (edits: [string, string][]): Mod => loadAny(LOCK, edits) as Mod;
const loadUl = (edits: [string, string][]): typeof usvc => loadAny(UNLOCK, edits) as typeof usvc;

async function run(m: Mod, c: Case): Promise<unknown> {
  const store = m.createMemoryLockStore(c.world, () => NOW, PERIOD_ID, CYCLE_ID);
  const refresh: unknown[] = []; const lateAfter: unknown[] = []; const saved: unknown[] = []; const calls: unknown[] = [];
  const hooks = {
    move: { unitOut: async () => null, activeCycleName: async () => '2026 Year-End', storedTextRefusal: () => null, superRemarkNow: () => null, prerunOnEvent: async () => {} } as unknown as tsvc.TalentMoveHooks,
    bgClosed: async () => c.stubs.bg_closed ?? null,
    windowClosedPot: async () => c.stubs.window_pot ?? null,
    windowClosedPm: async () => c.stubs.window_pm ?? null,
    potScopePopulation: async (bg: string | null, company: string, gid: number) => {
      calls.push(['population', 'buceo', [bg, company, gid]]);
      return (c.pot_population ?? []).map((id) => ({ id, full_name: null, company: null }));
    },
    calibScopeScored: async () => (c.stubs.scored ?? 1) !== 0,
    potCalibLockBreaches: async () => c.stubs.breaches ?? [],
    calibBreachMessage: (b: readonly string[]) => `Off the curve: ${b.join('; ')}`,
    calibLockStrict: () => c.stubs.strict === true,
    recordRefresh: async (cy: number, ids: number[], what: string) => { refresh.push([cy, ids, what]); },
    lateAfterLock: async (u: tsvc.MoveUser, tier: string, bg: string | null, key: string, scope: { scope_key: string }) => { lateAfter.push([u.id, tier, bg, key, scope]); },
    calibTboxSaveReply: async (u: tsvc.MoveUser, cy: number, key: string, part: string, label: string, back: string, form: lsvc.Form) => {
      saved.push([u.id, cy, key, part, label]);
      return m.lockReply(form, true, 'Saved. Go on to the next step.', back, { saved: true });
    },
  } as unknown as lsvc.LockHooks;
  const u = (await store.base.user(c.uid))!;
  const r = await m.groupLock(store, hooks, u, c.gid, CYCLE_ID, c.form);
  const t = store.tables;
  const sess = (rows: { id: number; cycle_id: number; tier: string; scope_key: string; business_group: string | null; scope_label: string | null; locked_at: string | null; locked_by?: number | null }[]) =>
    [...rows].sort((a, b) => a.id - b.id).map((x) => ({ id: x.id, cycle_id: x.cycle_id, tier: x.tier, scope_key: x.scope_key, business_group: x.business_group, scope_label: x.scope_label, locked_at: x.locked_at === NOW ? 'NOW' : x.locked_at ?? null, locked_by: x.locked_by ?? null }));
  const log = (t.activity as { user_id: number; action: string; detail: string }[]).map((x) => ({ user_id: x.user_id, action: x.action, detail: x.detail }));
  return JSON.parse(JSON.stringify({ ret: r.ret, flash: r.flash, refresh, lateAfter, saved, calls, pot: sess(t.sessions.pot), pm: sess(t.sessions.perf), log }));
}

describe('Year-End slice 2c: the BU calibration group lock matches OneHR', () => {
  it('has a fixture row for every case', () => { expect(LOCKS.length).toBeGreaterThan(30); expect(UNLOCKS.length).toBeGreaterThan(60); expect(EXPECTED.size).toBe(CASES.length); });
  it.each(LOCKS.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(await run(lsvc, c)).toEqual(JSON.parse(JSON.stringify(EXPECTED.get(c.id))));
  });
});

// Hand-written mutants: each tag has one edit that removes or weakens that one rule; it must fail a case TAGGED with it.
type Hand = [tag: string, ...pairs: [from: string, to: string][]];
const SAVE = "if (tb === 'save') return h.calibTboxSaveReply(";
const HAND: Hand[] = [
  ['lk-404', ["if (!grp) return { ret: { aborted: 404 }, flash: [] };", '']],
  ['lk-403', ["if (!(u.id === grp.calibrator_id || isSuper(u))) return { ret: { aborted: 403 }, flash: [] };", '']],
  ['lk-super', ['u.id === grp.calibrator_id || isSuper(u)', 'u.id === grp.calibrator_id']],
  ['lk-leader', ['if (lo) return lockReply(form, false, lo, back);', '']],
  ['lk-leader-super', ['leaderAbilityOff(s.base, h.move, u, ', "leaderAbilityOff(s.base, h.move, { ...u, role: 'user' }, "]],
  ['lk-leader-key', ["leaderTierAbility('buceo', 'lock', key)", "leaderTierAbility('buceo', 'move', key)"]],
  ['lk-leader-before-tbox', ['if (lo) return lockReply(form, false, lo, back);', 'if (lo && !(await s.calibTboxNamed(u.id))) return lockReply(form, false, lo, back);']],
  ['lk-tbox-named', ['if (await s.calibTboxNamed(u.id)) {', 'if (true) {']],
  ['lk-tbox-mine', ['b === bg && k === key', 'false']],
  ['lk-tbox-refuse', ["if (tb === 'refuse') return lockReply(form, false, CALIB_TBOX_LOCK_MSG, back);", '']],
  ['lk-tbox-save', [SAVE, 'if (false) return h.calibTboxSaveReply(']],
  ['lk-tbox-nolock', [SAVE, 'if (false) return h.calibTboxSaveReply(']],
  ['lk-already', ['if (row?.locked_at) {', 'if (false) {']],
  ['lk-already-ajax', ["if (form.ajax === '1') return { ret: { ok: true, already: true }, flash: [] };", '']],
  ['lk-already-first', ['if (row?.locked_at) {', 'if (row?.locked_at && !(await h.bgClosed(cycleId, bg, key))) {']],
  ['lk-bg', ['if (bgc) return lockReply(form, false, bgc, back);', '']],
  ['lk-window', ['if (w) return lockReply(form, false, w, back);', '']],
  ['lk-window-pot', ['h.windowClosedPot(key)', '(h as unknown as { windowClosedPm(k: string): Promise<string | null> }).windowClosedPm(key)']],
  ['lk-nobody', ['if (!(await h.calibScopeScored(population, cycleId, row))) return lockReply(form, false, NOBODY_SCORED_MSG, back);', '']],
  ['lk-pop', ['h.potScopePopulation(bg, grp.company, grp.id)', 'h.potScopePopulation(bg, grp.company, 0)']],
  ['lk-breach', ['if (blk.length && !ovr) return lockReply(form, false, h.calibBreachMessage(blk), back);', '']],
  ['lk-override', ['if (blk.length && !ovr) return', 'if (blk.length) return']],
  ['lk-override-log', ['if (blk.length && ovr) await', 'if (ovr) await']],
  ['lk-override-save', ['if (blk.length && ovr) await', "if (blk.length && ovr && tb !== 'save') await"]],
  ['lk-override-200', ['.slice(0, 200)', '.slice(0, 300)']],
  ['lk-strict', ["h.calibLockStrict() ? '' :", "false ? '' :"]],
  ['lk-curve-before-save', ['if (blk.length && !ovr) return', "if (tb !== 'save' && blk.length && !ovr) return"]],
  ['lk-create', ["getOrCreateSession(s.base, 'pot', cycleId, 'buceo'", "getOrCreateSession(s.base, 'pot', cycleId, 'bgceo'"]],
  ['lk-ok', ['await s.lockSession(row.id, u.id);', '']],
  ['lk-refresh', ["await h.recordRefresh(cycleId, population.map((p) => p.id), 'pot_calib_lock_buceo', u.id);", '']],
  ['lk-log', ["action: 'calibration_lock',", "action: 'calibration_lockx',"]],
  ['lk-late', ["await h.lateAfterLock(u, 'buceo', bg, key, { scope_key: key });", '']],
  ['lk-msg', ["const LOCKED_MSG = 'Calibration locked and submitted upward.';", "const LOCKED_MSG = 'Locked.';"]],
  ['lk-ajax-ok', ["if (form.ajax === '1') return { ret: [{ ok,", 'if (false) return { ret: [{ ok,']],
  ['lk-return', ['? rt : dflt;', '? dflt : dflt;']],
  ['lk-return-bad', ["!rt.includes('//') && ", '']],
  ['lk-return-host', ["rt.startsWith('/review/journey') && ", '']],
];

describe('Year-End slice 2c hand-written mutants', () => {
  it('every guard tag has a hand-written mutant', () => {
    const tagged = new Set(LOCKS.flatMap((c) => c.guards));
    expect([...tagged].filter((g) => !HAND.some((h) => h[0] === g)).sort()).toEqual([]);
    expect(HAND.filter((h) => !tagged.has(h[0])).map((h) => h[0])).toEqual([]);
  });
  it.each(HAND.map((h) => [h[0], h] as const))('without %s a case tagged with it fails', async (tag, h) => {
    const m = load(h.slice(1) as [string, string][]);
    let failed = false;
    for (const c of LOCKS.filter((x) => x.guards.includes(tag))) {
      try { if (JSON.stringify(await run(m, c)) !== JSON.stringify(JSON.parse(JSON.stringify(EXPECTED.get(c.id))))) failed = true; } catch { failed = true; }
    }
    expect(failed).toBe(true);
  }, 30000);
  it('the unmutated source passes through the same loader', async () => {
    const m = load([]);
    for (const c of LOCKS) expect(await run(m, c)).toEqual(JSON.parse(JSON.stringify(EXPECTED.get(c.id))));
  });
});

// ---- the unlock route ----
const HOURS8 = 8 * 3600_000;
const p2 = (n: number) => String(n).padStart(2, '0');
const stamp = (t: number, secs: boolean) => { const x = new Date(t); return `${x.getUTCFullYear()}-${p2(x.getUTCMonth() + 1)}-${p2(x.getUTCDate())} ${p2(x.getUTCHours())}:${p2(x.getUTCMinutes())}${secs ? `:${p2(x.getUTCSeconds())}` : ''}`; };

async function runUnlock(m: typeof usvc, c: Case): Promise<unknown> {
  const world = c.world as unknown as usvc.UnlockWorld;
  const store = m.createMemoryUnlockStore(world, () => NOW, PERIOD_ID, CYCLE_ID);
  const refresh: unknown[] = []; const calls: unknown[] = [];
  const ul = { late_insert: [] as unknown[], marks: [] as unknown[], posts: [] as unknown[], emails: [] as unknown[], notes: [] as unknown[], checks: [] as unknown[] };
  const st = c.stubs;
  const hooks = {
    move: { unitOut: async () => null, activeCycleName: async () => '2026 Year-End', storedTextRefusal: (t: string) => (/ignore previous/i.test(t) ? 'refused' : null), superRemarkNow: () => null, prerunOnEvent: async () => {} } as unknown as tsvc.TalentMoveHooks,
    potScopePopulation: async (bg: string | null, company: string, gid: number) => {
      calls.push(['population', 'buceo', [bg, company, gid]]);
      return (c.pot_population ?? []).map((id) => ({ id, full_name: null, company: null }));
    },
    windowState: async (cell: string) => st.window_state?.[cell] ?? 'open',
    windowCloseDate: (cell: string) => st.closes?.[cell] ?? null,
    daysUntilMyt: (n: number) => stamp(Date.UTC(2026, 11, 8, 18) + n * 86400_000, true),
    lateHeldRows: async (uid: number, cell: string, cid: number, key: string) => { ul.checks.push(['held', uid, cell, cid, [key]]); return (st.late_held_by?.[String(uid)] ?? []).map((x) => ({ ...x })); },
    lateCheck: async (leader: usvc.UnlockLeader, cell: string) => { ul.checks.push(['check', leader.id, cell, 'grp:1', true]); return { c: { cell }, why: st.late_check_why?.[String(leader.id)] ?? null }; },
    lateInsert: async (me: tsvc.MoveUser, leader: usvc.UnlockLeader, cc: { cell: string }, until: string | null, reason: string | null) => {
      void me;
      const until_at = until ? stamp(Date.UTC(+until.slice(0, 4), +until.slice(5, 7) - 1, +until.slice(8, 10), +until.slice(11, 13), +until.slice(14, 16)), false) : null;
      ul.late_insert.push([leader.id, cc.cell, until_at, reason]);
      const t = until ? Date.UTC(+until.slice(0, 4), +until.slice(5, 7) - 1, +until.slice(8, 10), +until.slice(11, 13), +until.slice(14, 16), +until.slice(17, 19)) - HOURS8 : null;
      return { id: 500 + leader.id, user_id: leader.id, cell: cc.cell, reason, until_at: t === null ? null : stamp(t, true) } as usvc.LateRow;
    },
    lateNoteLands: async () => st.note_lands ?? true,
    latePostNote: async (row: usvc.LateRow) => { ul.posts.push([row.user_id, row.until_at, row.reason, row.fresh, row.part]); return st.note_lands ?? true; },
    lateEmail: async (row: usvc.LateRow, leader: usvc.UnlockLeader) => { ul.emails.push([leader.id, row.part]); return st.emails?.[String(leader.id)] ?? 'Emailed them.'; },
    chatSectionMark: async (uid: number, cid: number, tier: string, key: string) => { ul.marks.push([uid, cid, tier, key]); },
    recordRefreshAxes: async (pid: number, ids: number[], what: string, _uid: number, axes: string[]) => { refresh.push([pid, [...ids].sort((a, b) => a - b), what, [...axes]]); },
    bgClosedBoth: async () => st.bg_closed ?? null,
    lateLeaderOut: async () => !!st.late_leader_out,
  } as unknown as usvc.UnlockHooks;
  const u = (await store.base.user(c.uid))!;
  const r = await m.unlockRoute(store, hooks, u, c.gid, PERIOD_ID, CYCLE_ID, c.form);
  const t = store.tables;
  const sess = (rows: { id: number; cycle_id: number; tier: string; scope_key: string; business_group: string | null; scope_label: string | null; locked_at: string | null; locked_by?: number | null }[]) =>
    [...rows].sort((a, b) => a.id - b.id).map((x) => ({ id: x.id, cycle_id: x.cycle_id, tier: x.tier, scope_key: x.scope_key, business_group: x.business_group, scope_label: x.scope_label, locked_at: x.locked_at === NOW ? 'NOW' : x.locked_at ?? null, locked_by: x.locked_by ?? null }));
  const log = (t.activity as { user_id: number; action: string; detail: string }[]).map((x) => ({ user_id: x.user_id, action: x.action, detail: x.detail }));
  const tboxLocks = [...t.locks].sort((a, b) => a.cycle_id - b.cycle_id || (a.scope_key < b.scope_key ? -1 : a.scope_key > b.scope_key ? 1 : 0))
    .map((x) => ({ cycle_id: x.cycle_id, scope_key: x.scope_key, locked_at: x.locked_at === NOW ? 'NOW' : x.locked_at ?? null, locked_by: x.locked_by ?? null }));
  const tboxMoves = [...t.moves].sort((a, b) => a.subject_id - b.subject_id).map((x) => ({ cycle_id: x.cycle_id, scope_key: x.scope_key, subject_id: x.subject_id }));
  const tboxWrites = [...t.writes].sort((a, b) => (a.axis < b.axis ? -1 : a.axis > b.axis ? 1 : a.session_id - b.session_id)).map((x) => ({ axis: x.axis, session_id: x.session_id }));
  return JSON.parse(JSON.stringify({ ret: r.ret, flash: r.flash, refresh, lateAfter: [], saved: [], calls, pot: sess(t.sessions.pot), pm: sess(t.sessions.perf), log, ul, tboxLocks, tboxMoves, tboxWrites }));
}
const want = (id: string): string => JSON.stringify(JSON.parse(JSON.stringify(EXPECTED.get(id))));

describe('Year-End slice 2c: the BU calibration group unlock matches OneHR', () => {
  it.each(UNLOCKS.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(await runUnlock(usvc, c)).toEqual(JSON.parse(want(c.id)));
  });
});

const HAND_UL: Hand[] = [
  ['ul-403-first', ["if (!isSuper(u)) return { ret: { aborted: 403 }, flash: [] };", ''], ["if (!isSuper(u)) throw new Error('aborted:403');", '']],
  ['ul-404', ['if (!grp) return { ret: { aborted: 404 }, flash: [] };', 'if (!grp) return { ret: { aborted: 403 }, flash: [] };']],
  ['ul-notlocked', ["} else if (!lockedAny && !closed) return", '} else if (false) return']],
  ['ul-ok', ["if (part === 'all' || part === 'perf') await s.unlockPerf(periodId, gk);", '']],
  ['ul-sessions-clear', ["if (part === 'all' || part === 'pot') await s.unlockPot(cycleId, keyBg, gk);", '']],
  ['ul-pot-bg', ['await s.unlockPot(cycleId, keyBg, gk);', 'await s.unlockPot(cycleId, null, gk);']],
  ['ul-tbox-clear', ["await s.deleteTboxLocks(periodId, cycleId, gk);\n      await s.deleteTboxMoves(periodId, cycleId, gk);", '']],
  ['ul-writes-forget', ["if (part === 'all' || part === 'perf') await forgetIds(s, 'perf', o.pm);", '']],
  ['ul-refresh', ['if (lockedAny) await h.recordRefreshAxes(', 'if (false) await h.recordRefreshAxes(']],
  ['ul-mark', ["for (const L of leaders) await h.chatSectionMark(L.id, cycleId, 'bugrp', gk);", '']],
  ['ul-told', ["told.push([row, L, await h.latePostNote(row, L.full_name ?? '')]);", '']],
  ['ul-log', ['action: PART_ACTIONS[part],', "action: 'x',"]],
  ['ul-msg-all', ['`${name} is unlocked, performance and potential together.`', '`${name} is unlocked.`']],
  ['ul-until-open', ['until_at: closeAt === null ? null : lateUtc(closeAt),', 'until_at: null,']],
  ['ul-axes', ["PART_AXES[part] ?? ['pm', 'pot']", "PART_AXES[part] ?? ['pm']"]],
  ['ul-open-nodate', ['until_at: closeAt === null ? null : lateUtc(closeAt),', "until_at: closeAt === null ? '' : lateUtc(closeAt),"]],
  ['ul-axes-pm', ["['performance', lockedPm]", "['performance', !lockedPm]"]],
  ['ul-axes-pot', ["['potential', lockedPot]", "['potential', !lockedPot]"]],
  ['ul-released', ["if (await h.lateLeaderOut(", "if (false && await h.lateLeaderOut("]],
  ['ul-higher', ['if (hi) {', 'if (false) {']],
  ['ul-higher-first', ['if (hi) {', 'if (hi && !closed) {']],
  ['ul-remark-norm', ["(pyStrip(remarkIn ?? '').split(/\\s+/).filter(Boolean).join(' '))", "pyStrip(remarkIn ?? '')"]],
  ['ul-next', ["v.startsWith('/admin/') ? v : dflt;", "v.startsWith('/admin/') ? dflt : dflt;"]],
  ['ul-next-bad', ["return typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') && v.startsWith('/admin/') ? v : dflt;", "return typeof v === 'string' ? v : dflt;"]],
  ['ul-r1-bad', ["if (!Array.isArray(r1) || !r1.every((x) => typeof x === 'string')) {", 'if (false) {']],
  ['ul-r1-zero', ["if (raw && raw !== '0') {", 'if (raw) {']],
  ['ul-closed-ok', ["if (closed) {\n    const when", "if (false) {\n    const when"]],
  ['ul-pass-insert', ['await h.lateInsert(u, L, c, until, reason);', 'await h.lateInsert(u, L, c, null, reason);']],
  ['ul-until-words', ['; open until ${lateWhen', '; open till ${lateWhen']],
  ['ul-given-msg', ["MYT to finish it.`", "MYT to finish.`"]],
  ['ul-closed-any', ['for (const c of CELLS) if (', "for (const c of ['pm_buceo'] as const) if ("]],
  ['ul-days-plus', ['/^[+-]?\\d+$/', '/^-?\\d+$/']],
  ['ul-day-singular', ["daysN === 1 ? '' : 's'", "daysN === 1 ? 's' : 's'"]],
  ['ul-days-max', ['n <= DAYS_MAX', 'n < DAYS_MAX']],
  ['ul-days-missing', ['if (daysN === null) return [false,', 'if (false) return [false,']],
  ['ul-days-when', ["${when ? `: it closed on ${when}, so it needs an end` : ''}", '']],
  ['ul-days-range', ['n >= DAYS_MIN && n <= DAYS_MAX', 'true']],
  ['ul-days-frac', ['/^[+-]?\\d+$/', '/^[+-]?\\d+(\\.\\d+)?$/'], ['return /^\\+*\\d+$/.test(s) ? n : null;', 'return n;']],
  ['ul-days-when2', ["const when = whenDisp(h.windowCloseDate('pm_buceo')) || whenDisp(h.windowCloseDate('pot_buceo'));", "const when = whenDisp(h.windowCloseDate('pm_buceo'));"]],
  ['ul-remark-missing', ["if (!r) return 'Give your remark: the leader sees it.';", '']],
  ['ul-remark-instr', ["if (h.move.storedTextRefusal(r, 'manager')) return", 'if (false) return']],
  ['ul-remark-long', ['if (Array.from(r).length > REASON_MAX) return', 'if (false) return']],
  ['ul-remark-500', ['Array.from(r).length > REASON_MAX', 'Array.from(r).length >= REASON_MAX']],
  ['ul-days-first', ['if (!running) {\n      daysN = daysClean(days);', 'const bad0 = reasonError(h, remark); if (bad0) return [false, bad0];\n    if (!running) {\n      daysN = daysClean(days);']],
  ['ul-no-leader', ['if (!leaders.length) return [false, ', 'if (false) return [false, ']],
  ['ul-check-rollback', ['{ s.rollback(); return [false,', '{ return [false,']],
  ['ul-mail-words', ["NOTED[g.out] ?? ['has a note in OneHR; the email may not have gone.'", "NOTED[g.out] ?? ['has a note; the email may not have gone.'"]],
  ['ul-note-lands', ['given.push([row, L, await h.lateNoteLands(row)]);', 'given.push([row, L, true]);']],
  ['ul-running-held', ['if (all) running =', 'if (false) running =']],
  ['ul-held-msg', ['else if (held) msg', 'else if (false) msg']],
  ['ul-running-nodays', ['if (!running) {\n      daysN = daysClean(days);', 'if (true) {\n      daysN = daysClean(days);']],
  ['ul-running-remark', ['const bad = reasonError(h, remark);', 'const bad = running ? null : reasonError(h, remark);']],
  ['ul-running-notlocked', ['if (!lockedAny && running) return', 'if (false) return']],
  ['ul-running-notlocked-tbox', ["Talent Box isn't locked, and their", "Talent Box isn't locked and their"]],
  ['ul-closed-nolock', ['} else if (!lockedAny && !closed) return', '} else if (!lockedAny) return']],
  ['ul-closed-tbox-nolock', ['if (!lockedAny && !closed) return [false, `${name}\'s Talent Box', 'if (!lockedAny) return [false, `${name}\'s Talent Box']],
  ['ul-nolock-nowrites', ["if (lockedAny) {\n      if (part === 'all'", "if (true) {\n      if (part === 'all'"]],
  ['ul-nolock-part-msg', ["'reopened with a late pass (nothing was locked)'", "'reopened (nothing was locked)'"]],
  ['ul-part-all', [": part !== 'all' ? `reopened", ": part === 'all' ? `reopened"]],
  ['ul-released-closed', ["if (await h.lateLeaderOut('pm_buceo', cycleId, gk, keyBg)) return", "if (!closed && await h.lateLeaderOut('pm_buceo', cycleId, gk, keyBg)) return"]],
  ['ul-part-bad', ['if (!UNLOCK_PARTS.includes(part)) return', 'if (false) return']],
  ['ul-part-blank', ["(parts || 'all').trim()", 'parts.trim()']],
  ['ul-part-notoffered', ['if (!offer.includes(part)) return', 'if (false) return']],
  ['ul-part-both-locked', ['lockedPm && lockedPot && grp.calibrator_id', '(lockedPm || lockedPot) && grp.calibrator_id']],
  ['ul-part-named', ['grp.calibrator_id !== null && await s.calibTboxNamed(grp.calibrator_id))', 'grp.calibrator_id !== null)']],
  ['ul-part-perf', ["are unlocked; potential stays locked.", "are unlocked, potential stays locked."]],
  ['ul-perf-axes', ["'performance and the Talent Box; potential stays locked'", "'performance'"]],
  ['ul-perf-repin', ["perf: ['pm'],", "perf: ['pm', 'pot'],"]],
  ['ul-part-pot', ["are unlocked; performance stays locked.", "are unlocked, performance stays locked."]],
  ['ul-pot-axes', ["'potential and the Talent Box; performance stays locked'", "'potential'"]],
  ['ul-pot-repin', ["pot: ['pot']", "pot: ['pm', 'pot']"]],
  ['ul-part-tbox', ['is reopened; performance and potential stay locked.', 'is reopened, performance and potential stay locked.']],
  ['ul-tbox-axes', ["'Talent Box only; performance and potential stay locked'", "'Talent Box only'"]],
  ['ul-tbox-repin', ["PART_AXES[part] ?? ['pm', 'pot']", "PART_AXES[part] ?? ['pm']"]],
  ['ul-tbox-scope', ["await s.deleteTboxLocks(periodId, cycleId, gk);\n    ids =", "await s.deleteTboxLocks(periodId, cycleId, 'x');\n    ids ="]],
  ['ul-tbox-only', ["await s.deleteTboxLocks(periodId, cycleId, gk);\n    ids =", "await s.deleteTboxLocks(periodId, cycleId, gk); await s.unlockPerf(periodId, gk);\n    ids ="]],
  ['ul-tbox-notlocked', ['lockedAny = await s.tboxLockAny(periodId, cycleId, gk);', 'lockedAny = !!(lockedPm || lockedPot);']],
  ['ul-closed-part', ['if (!offer.includes(part)) return', 'if (!closed && !offer.includes(part)) return']],
];

describe('Year-End slice 2c unlock hand-written mutants', () => {
  it('every unlock guard tag has a hand-written mutant', () => {
    const tagged = new Set(UNLOCKS.flatMap((c) => c.guards));
    expect([...tagged].filter((g) => !HAND_UL.some((h) => h[0] === g)).sort()).toEqual([]);
    expect(HAND_UL.filter((h) => !tagged.has(h[0])).map((h) => h[0])).toEqual([]);
  });
  it.each(HAND_UL.map((h) => [h[0], h] as const))('without %s a case tagged with it fails', async (tag, h) => {
    const m = loadUl(h.slice(1) as [string, string][]);
    let failed = false;
    for (const c of UNLOCKS.filter((x) => x.guards.includes(tag))) {
      try { if (JSON.stringify(await runUnlock(m, c)) !== want(c.id)) failed = true; } catch { failed = true; }
    }
    expect(failed).toBe(true);
  }, 30000);
  it('the unmutated unlock source passes through the same loader', async () => {
    const m = loadUl([]);
    for (const c of UNLOCKS) expect(await runUnlock(m, c)).toEqual(JSON.parse(want(c.id)));
  });
});
