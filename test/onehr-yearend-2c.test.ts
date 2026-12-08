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

// Year-End slice 2c, part 1: `calibration_bugroup_lock` (OneHR app.py @ cc994df2 L111820), held to OneHR's own Python
// (scripts/onehr-parity/yearend_2c.py derives the fixture; synthetic rows only), then to one hand-written mutant per guard tag.
interface Case {
  id: string; kind: string; guards: string[]; uid: number; gid: number; form: Record<string, string>; world: gsvc.GroupWorld;
  stubs: { strict?: boolean; scored?: number; breaches?: string[]; bg_closed?: string | null; window_pm?: string | null; window_pot?: string | null };
  pot_population: number[];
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

type Mod = typeof lsvc;
function load(edits: [string, string][]): Mod {
  let src = readFileSync(join(ROOT, LOCK), 'utf8');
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
    throw new Error(`unexpected import ${q}`);
  };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, req);
  return mod.exports as Mod;
}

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
      return c.pot_population.map((id) => ({ id, full_name: null, company: null }));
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
  it('has a fixture row for every case', () => { expect(CASES.length).toBeGreaterThan(30); expect(EXPECTED.size).toBe(CASES.length); });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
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
    const tagged = new Set(CASES.flatMap((c) => c.guards));
    expect([...tagged].filter((g) => !HAND.some((h) => h[0] === g)).sort()).toEqual([]);
    expect(HAND.filter((h) => !tagged.has(h[0])).map((h) => h[0])).toEqual([]);
  });
  it.each(HAND.map((h) => [h[0], h] as const))('without %s a case tagged with it fails', async (tag, h) => {
    const m = load(h.slice(1) as [string, string][]);
    let failed = false;
    for (const c of CASES.filter((x) => x.guards.includes(tag))) {
      try { if (JSON.stringify(await run(m, c)) !== JSON.stringify(JSON.parse(JSON.stringify(EXPECTED.get(c.id))))) failed = true; } catch { failed = true; }
    }
    expect(failed).toBe(true);
  }, 30000);
  it('the unmutated source passes through the same loader', async () => {
    const m = load([]);
    for (const c of CASES) expect(await run(m, c)).toEqual(JSON.parse(JSON.stringify(EXPECTED.get(c.id))));
  });
});
