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
import * as coreSeats from '../packs/performance/onehr/core-seats';
import * as hodModel from '../packs/performance/onehr/yearend-calibration-hod-model';
import * as unitModel from '../packs/performance/onehr/yearend-calibration-unit-model';
import * as r2read from '../packs/performance/onehr/yearend-tbox-round2-read-service';
import * as enforceModel from '../packs/performance/onehr/yearend-tbox-enforce-model';
import * as rsvc from '../packs/performance/onehr/yearend-calibration-resolve-service';

// Year-End slice 2c-3: `_pm_calib_resolve` for tier "group" and a BU calibration group (OneHR app.py @ cc994df2 L100105) and the route gates of
// `pm_calibration_group_lock_people` (L105231), held to OneHR's own Python (scripts/onehr-parity/yearend_2c3.py derives the fixture; synthetic
// rows only), then to hand-written mutants: each tag's mutant removes or weakens that one rule and must fail a case TAGGED with it.
interface Case {
  id: string; kind: 'resolve' | 'lockpeople'; guards: string[]; uid: number; world: gsvc.GroupWorld; stubs: { no_period?: boolean; window_group?: string | null };
  overalls?: Record<string, string>; tier?: string; kw?: rsvc.ResolveKw; method?: string; endpoint?: string;
  gid?: number; form?: Record<string, string | string[]>; headers?: Record<string, string>; incoming?: Record<string, string | null>; pot_effective?: Record<string, string | null>;
}
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-2c3.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-2c3-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected]));
const PERIOD_ID = 7;
const CYCLE_ID = 8;
const NOW = '2099-01-01 00:00:00';
const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
const RES = 'yearend-calibration-resolve-service.ts';
const TSVC = 'yearend-talent-move-service.ts';
const GSVC = 'yearend-calibration-group-service.ts';
const PERMS = 'yearend-permissions.ts';
const RESOLVES = CASES.filter((c) => c.kind === 'resolve');
const LOCKS = CASES.filter((c) => c.kind === 'lockpeople');

type Mod = typeof rsvc;
const MODS: Record<string, unknown> = {
  './yearend-calibration-group-service': gsvc, './yearend-calibration-group-model': gmodel, './yearend-talent-move-model': tmodel,
  './yearend-permissions': perms, './yearend-talent-move-service': tsvc, './yearend-calibration-lock-service': lsvc,
  './yearend-tbox-round2-service': {}, // slice 3b-1 hooks factory only; these suites inject their own hooks
  './core-seats': coreSeats, './yearend-calibration-hod-model': hodModel, './yearend-calibration-unit-model': unitModel, './yearend-tbox-round2-read-service': r2read, './yearend-tbox-enforce-model': enforceModel, // slice 4c: the tier hod
};
function loadAny(file: string, edits: [string, string][], over: Record<string, unknown> = {}): Record<string, unknown> {
  let src = readFileSync(join(ROOT, file), 'utf8');
  for (const [from, to] of edits) {
    expect(src.split(from).length - 1, `edit must match exactly once: ${from}`).toBe(1);
    src = src.replace(from, () => to);
  }
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  const req = (q: string): unknown => {
    if (q in over) return over[q];
    if (q in MODS) return MODS[q];
    throw new Error(`unexpected import ${q}`);
  };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, req);
  return mod.exports;
}
/** The resolver module with one edit in `file`: an edit to another module is loaded first and handed to the resolver through its imports. */
function build(file: string, edits: [string, string][]): Mod {
  if (file === RES) return loadAny(RES, edits) as Mod;
  const mutated = loadAny(file, edits);
  if (file === TSVC) { // the in-memory group store builds on the talent-move store: hand it the mutated one too
    const g = loadAny(GSVC, [], { './yearend-talent-move-service': mutated });
    return loadAny(RES, [], { './yearend-talent-move-service': mutated, './yearend-calibration-group-service': g }) as Mod;
  }
  return loadAny(RES, [], { [`./${file.replace(/\.ts$/, '')}`]: mutated }) as Mod;
}

const shimRefusal = (t: string) => ((t ?? '').toLowerCase().includes('ignore previous') ? true : null);
const SESSION_COLS = ['id', 'cycle_id', 'tier', 'scope_key', 'business_group', 'scope_label', 'locked_at', 'locked_by'] as const;
const ADJ_COLS = ['id', 'session_id', 'subject_id', 'original_band', 'adjusted_band', 'justification', 'adjusted_by', 'adjusted_at', 'seen_band', 'pinned', 'gp_set', 'gp_prev'] as const;
/** OneHR's BU group dict also carries derived people / dept maps and `split`, which the TS BuGroup holds differently (slice 2c-2's model): compare the scope's own columns. */
const GRP_COLS = ['id', 'name', 'business_group', 'company', 'calibrator_id', 'panel_id', 'active', 'units'] as const;
const POP_COLS = ['id', 'role', 'admin_bg', 'full_name', 'company', 'business_group', 'department', 'bgceo_bg', 'buceo_company', 'left_at'] as const;
const pick = (r: object, cols: readonly string[]) => Object.fromEntries(cols.map((c) => [c, (r as Record<string, unknown>)[c] ?? null]));
const sortedBy = <T,>(rows: T[], key: (r: T) => number) => [...rows].sort((a, b) => key(a) - key(b));
const norm = (v: unknown) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const moveHooks = {
  unitOut: async () => null, activeCycleName: async () => '2026 Year-End', storedTextRefusal: shimRefusal, superRemarkNow: () => null, prerunOnEvent: async () => {},
} as unknown as tsvc.TalentMoveHooks;

function seededOf(c: Case): Set<string | null> {
  const w = c.world;
  const s = new Set<string | null>();
  for (const r of [...(w.pm_calibration_adjustments ?? []), ...(w.calibration_adjustments ?? [])]) s.add(r.adjusted_at ?? null);
  for (const r of w.calib_tbox_moves ?? []) s.add(r.moved_at ?? null);
  return s;
}
const adjDump = (rows: tsvc.CalibAdjustment[], seeded: Set<string | null>) => sortedBy(rows, (r) => r.id).map((r) => {
  const d = pick(r, ADJ_COLS); if (d.adjusted_at !== null && !seeded.has(d.adjusted_at as string)) d.adjusted_at = 'NOW'; return d;
});

async function runResolve(m: Mod, c: Case): Promise<unknown> {
  const store = m.createMemoryResolveStore(c.world, () => NOW, PERIOD_ID, CYCLE_ID, { noPeriod: c.stubs.no_period, overalls: c.overalls });
  const u = (await store.base.user(c.uid))! as unknown as rsvc.ResolveUser;
  let r: rsvc.ResolveOut;
  try { r = await m.calibResolve(store.resolve, moveHooks, u, c.tier!, c.kw!, c.method ?? 'GET', c.endpoint ?? 'pm_calibration_group_view'); } catch (e) {
    if (e instanceof (gsvc.Abort as unknown as new (code: number) => Error) || (e as { code?: number }).code !== undefined) return { aborted: (e as { code: number }).code };
    throw e;
  }
  const out: Record<string, unknown> = {
    period: r.period, population: r.population.map((p) => pick(p, POP_COLS)), session: r.session ? pick(r.session, SESSION_COLS) : null,
    overalls: Object.fromEntries([...r.overalls.entries()].map(([k, v]) => [String(k), v])), scopeKey: r.scopeKey, scopeLabel: r.scopeLabel,
    businessGroup: r.businessGroup, actorId: r.actorId, scopeWhere: r.scopeWhere,
  };
  if (r.grp) out.grp = pick(r.grp, GRP_COLS);
  if (r.others) out.others = r.others;
  return norm(out);
}
async function runLockpeople(m: Mod, c: Case): Promise<unknown> {
  (globalThis as unknown as { __all: unknown }).__all = c.world.users;
  const store = m.createMemoryResolveStore(c.world, () => NOW, PERIOD_ID, CYCLE_ID, { noPeriod: c.stubs.no_period, overalls: c.overalls });
  const refresh: [number, number[], string][] = []; const calls: unknown[] = [];
  const hooks: gsvc.GroupLockHooks = {
    move: moveHooks, windowClosedGroup: async (gid: number) => { calls.push(['window', 'group', 'both', [String(gid)]]); return c.stubs.window_group ?? null; },
    incomings: async (ov) => new Map([...ov.keys()].map((sid) => [sid, c.incoming?.[String(sid)] ?? null] as const)),
    potEffectives: async (ids) => new Map(ids.map((sid) => [sid, c.pot_effective?.[String(sid)] ?? null] as const)),
    recordRefresh: async (pid, ids, why) => { refresh.push([pid, [...ids].sort((a, b) => a - b), why]); },
  };
  const u = (await store.base.user(c.uid))! as unknown as rsvc.ResolveUser;
  const r = await m.groupLockPeopleRoute(store.route, hooks, u, c.gid!, { method: c.method ?? 'POST', endpoint: c.endpoint ?? 'pm_calibration_group_lock_people', headers: c.headers ?? {}, form: c.form ?? {} });
  const seeded = seededOf(c); const lk = (rows: object[]) => rows.map((x) => pick(x, ['cycle_id', 'group_id', 'subject_id', 'band', 'locked_by']));
  const t = store.tables;
  return norm({
    ret: r.ret, flash: r.flash, refresh, calls, locks: lk(store.locks.perf), potLocks: lk(store.locks.pot),
    log: t.activity.map((x: object) => pick(x, ['user_id', 'action', 'detail'])), pm: adjDump(t.adj.perf, seeded), pot: adjDump(t.adj.pot, seeded),
    pmSessions: sortedBy(t.sessions.perf, (s) => s.id).map((s) => pick(s, SESSION_COLS)), potSessions: sortedBy(t.sessions.pot, (s) => s.id).map((s) => pick(s, SESSION_COLS)),
  });
}
const run = (m: Mod, c: Case) => (c.kind === 'resolve' ? runResolve(m, c) : runLockpeople(m, c));
/** OneHR's grp dump carries `split` (the BU split share), which slice 2c-3 does not port. */
const expectedOf = (c: Case): unknown => {
  const e = norm(EXPECTED.get(c.id)) as Record<string, unknown>;
  if (e?.grp) e.grp = pick(e.grp as object, GRP_COLS);
  return e;
};

describe('Year-End slice 2c-3: the calibration resolver and the Group Chief lock-people route match OneHR', () => {
  it('is OneHR-derived and has a fixture row for every case', () => {
    expect(FIX.provenance.onehrCommit).toBe('cc994df2');
    expect(RESOLVES.length).toBeGreaterThan(40); expect(LOCKS.length).toBeGreaterThan(35); expect(EXPECTED.size).toBe(CASES.length);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(await run(rsvc, c)).toEqual(expectedOf(c));
  });
  it('reads the store once per population (one batched read each)', async () => {
    const c = RESOLVES.find((x) => x.id === 'g-ok')!;
    const store = rsvc.createMemoryResolveStore(c.world, () => NOW, PERIOD_ID, CYCLE_ID, { overalls: c.overalls });
    const u = (await store.base.user(c.uid))! as unknown as rsvc.ResolveUser;
    await rsvc.calibResolve(store.resolve, moveHooks, u, 'group', c.kw!, 'GET', 'pm_calibration_group_view');
    expect(store.reads).toEqual({ population: 1, overalls: 1 });
  });
  it('the plain buceo and bgceo tiers read the unit world (4d part 1); none supplied is refused', async () => {
    const c = RESOLVES.find((x) => x.id === 'g-ok')!;
    const store = rsvc.createMemoryResolveStore(c.world, () => NOW, PERIOD_ID, CYCLE_ID);
    const u = (await store.base.user(c.uid))! as unknown as rsvc.ResolveUser;
    for (const [tier, kw] of [['buceo', { bg: 'BGA', company: 'CoA' }], ['bgceo', { bg: 'BGA' }]] as [string, rsvc.ResolveKw][]) {
      await expect(rsvc.calibResolve(store.resolve, moveHooks, u, tier, kw, 'GET', 'pm_calibration_group_view')).rejects.toThrow(/unit world/);
    }
  });
});

// Hand-written mutants: [tags, file, ...edits]. Each tag's mutant must fail a case TAGGED with it. A POST-only test before the classic check never
// decides (a GET already answers "view"), so rs-post-only and rb-post-only are equivalent mutants, as in the Python.
type Hand = [tags: string[], file: string, ...pairs: [from: string, to: string][]];
const EQUIVALENT = ['rs-post-only', 'rb-post-only'];
const VIEW = "if (!(await leaderCan(s.base, h, u, leaderTierAbility(tier, 'view', kw)))";
const SESS = "s.base.session('perf', period.id, tier, scopeKey)";
const CLASSIC = "['pm_calibration_', 'calibration_', 'talent_box_'].some";
const DEPT = "pyStrip(p.department ?? '') === pyStrip(dept)";
const HAND: Hand[] = [
  [['rs-period', 'rb-period', 'rt-period'], RES, ['if (!period) throw new Abort(404);', '']],
  [['rs-view', 'rb-view', 'rt-view-gate'], RES, [VIEW, 'if (false']],
  [['rs-view-ok'], RES, [VIEW, 'if (true']],
  [['rs-view-key'], RES, ["leaderTierAbility(tier, 'view', kw)", "leaderTierAbility(tier, 'move', kw)"]],
  [['rb-view-scope'], RES, ["leaderTierAbility(tier, 'view', kw)", "leaderTierAbility(tier, 'view', undefined)"]],
  [['rs-leader-admin', 'rb-leader-admin'], TSVC, ["if (!ability || u.role === 'admin') return true;", 'if (!ability) return true;']],
  [['rs-post-kind', 'rb-post-kind', 'rt-lock-gate'], RES, ['&& leaderClassicPost(endpoint) && !(await', '&& leaderClassicPost(endpoint) && false && !(await']],
  [['rs-post-view'], RES, [VIEW, "if (method === 'GET' && !(await leaderCan(s.base, h, u, leaderTierAbility(tier, 'view', kw)))"]],
  [['rs-classic-prefix'], RES, [CLASSIC, '[""].some']],
  [['rs-classic-prefix'], RES, [CLASSIC, "['pm_calibration_', 'talent_box_'].some"]],
  [['rs-classic-prefix'], RES, [CLASSIC, "['pm_calibration_', 'calibration_'].some"]],
  [['rs-chat-skip', 'rb-chat-skip'], RES, ["&& !endpoint.includes('chat')", '']],
  [['rs-kind-lock-people', 'rt-lock-kind'], RES, ["|| endpoint.endsWith('_lock_people')", '|| false']],
  [['rs-kind-lock'], RES, ["endpoint.endsWith('_lock') ||", 'false ||']],
  [['rs-kind-move'], RES, ["? 'lock' : 'move'", "? 'lock' : 'lock'"]],
  [['rs-kind-lock-key'], RES, ["? 'lock' : 'move'", "? 'move' : 'move'"]],
  [['rs-kind-move-key'], PERMS, ['  return `${role}.${kind}`;', '  return `${role}.move`;']],
  // the group branch
  [['rs-group-404', 'rt-404'], RES, ['if (!group) throw new Abort(404);', '']],
  [['rs-group-403', 'rt-403'], RES, ['if (!(u.id === group.calibrator_id || isSuper(u))) throw new Abort(403);', '']],
  [['rs-group-super', 'rt-super'], RES, ['u.id === group.calibrator_id || isSuper(u)', 'u.id === group.calibrator_id']],
  [['rs-where'], RES, ['params = [gid]; label = group.name;', 'params = [0]; label = group.name;']],
  [['rs-label'], RES, ['label = group.name;', "label = '';"]],
  // the BU calibration group branch
  [['rb-404'], RES, ['if (!grp || grp.business_group !== bg || grp.company !== company) throw new Abort(404);',
    'if (!grp) throw new Abort(403);\n    if (grp.business_group !== bg || grp.company !== company) throw new Abort(404);']],
  [['rb-unit'], RES, ['grp.company !== company', 'grp.company !== grp.company']],
  [['rb-bg-match'], RES, ['grp.business_group !== bg', 'grp.business_group !== grp.business_group']],
  [['rb-403'], RES, ['if (!(u.id === grp.calibrator_id || isSuper(u))) throw new Abort(403);', '']],
  [['rb-super'], RES, ['u.id === grp.calibrator_id || isSuper(u)', 'u.id === grp.calibrator_id']],
  [['rb-label'], RES, ['label = buGroupLabel(grp);', "label = '';"]],
  [['rb-where-bg'], RES, ['params = [bg, grp.id];', "params = ['', grp.id];"]],
  [['rb-where-group'], RES, ['params = [bg, grp.id];', 'params = [bg, 0];']],
  [['rb-grp'], RES, ['out.grp = grp!;', '']],
  [['rb-others'], RES, ['out.others = [];', 'out.others = [1 as never];']],
  [['rs-bg', 'rb-bg'], RES, ['businessGroup: population[0].business_group', "businessGroup: ''"]],
  // the shared tail (the first two are the in-memory store's own query)
  [['rs-admin-out', 'rb-admin-out'], RES, ["world.users.filter((x) => x.role !== 'admin' && member.has(x.id)", 'world.users.filter((x) => member.has(x.id)']],
  [['rs-pop', 'rb-pop'], RES, ["((a.full_name ?? '') < (b.full_name ?? '') ? -1 : (a.full_name ?? '') > (b.full_name ?? '') ? 1 : 0)", 'a.id - b.id']],
  [['rs-empty', 'rb-empty', 'rt-empty'], RES, ['if (!population.length) throw new Abort(403);', 'if (!population.length) throw new Abort(404);']],
  [['rs-key', 'rb-key'], RES, ["tier === 'buceo' ? groupScopeKey(grp!.id) : String(kw.group_id);", "'x';"]],
  [['rs-key'], RES, ['String(kw.group_id);', "'0';"]],
  [['rb-key'], RES, ['groupScopeKey(grp!.id)', 'String(grp!.id)']],
  [['rs-session', 'rb-session'], RES, ['const session = await ' + SESS + ';', 'const session = null;']],
  // the lookup lives in the in-memory talent-move store (`session`): each mutant drops one of its keys, so the other scope's session is found
  [['rs-session-key', 'rb-session-key'], TSVC, ['s.tier === tier && s.scope_key === scopeKey)', 's.tier === tier)']],
  [['rs-session-tier'], TSVC, ['s.cycle_id === cycleId && s.tier === tier && s.scope_key', 's.cycle_id === cycleId && s.scope_key']],
  [['rs-session-cycle'], TSVC, ['s.cycle_id === cycleId && s.tier === tier && s.scope_key', 's.tier === tier && s.scope_key']],
  [['rs-overalls', 'rb-overalls'], RES, ['s.overalls(period.id, population.map((p) => p.id))', 's.overalls(period.id, population.slice(0, 1).map((p) => p.id))']],
  [['rs-actor', 'rb-actor'], RES, ['actorId: u.id', 'actorId: 0']],
  [['rs-where', 'rb-where'], RES, ['scopeWhere: [where, [...params]]', 'scopeWhere: [where, []]']],
  // the route
  [['rt-xhr-header', 'rt-xhr-ok'], RES, ["req.headers['X-Requested-With'] === 'XMLHttpRequest'", "req.headers['X-Requested-With'] === 'x'"]],
  [['rt-xhr-header'], RES, ["req.headers['X-Requested-With'] === 'XMLHttpRequest'", "req.headers['X-Requested-With'] !== undefined"]],
  [['rt-xhr-form'], RES, ["one(req.form.ajax) === '1'", 'one(req.form.ajax) !== undefined']],
  [['rt-xhr-form'], RES, [" || one(req.form.ajax) === '1'", '']],
  [['rt-window-args'], RES, ['h.windowClosedGroup(gid)', 'h.windowClosedGroup(0)']],
  [['rt-window-first'], RES, ['if (w) return err(w, { window_closed: true });', 'if (w && many(req.form.sid).length) return err(w, { window_closed: true });']],
  [['rt-window-form', 'rt-window-xhr'], RES, ['if (w) return err(w, { window_closed: true });', '']],
  [['rt-window-form'], RES, ["flash: [[msg, 'error'] as Flash]", "flash: [[msg, 'ok'] as Flash]"]],
  [['rt-window-xhr'], RES, ['{ window_closed: true }', '{ window_closed: false }']],
  [['rt-dept-first'], RES, ['if (dept !== undefined) {', 'if (false) {']],
  [['rt-dept-empty'], RES, ['if (dept !== undefined) {', 'if (dept) {']],
  [['rt-dept'], RES, [DEPT + ' && ', '']],
  [['rt-dept-strip'], RES, [DEPT, "(p.department ?? '') === pyStrip(dept)"]],
  [['rt-dept-strip'], RES, [DEPT, "pyStrip(p.department ?? '') === dept"]],
  [['rt-dept-case'], RES, [DEPT, "pyStrip(p.department ?? '').toLowerCase() === pyStrip(dept).toLowerCase()"]],
  [['rt-dept-bg'], RES, ["(p.business_group ?? '') === dbg", 'true']],
  [['rt-dept-bg-default'], RES, ["one(req.form.dept_bg) || ''", 'one(req.form.dept_bg)']],
  [['rt-dept-bu'], RES, ["(p.company ?? '') === dbu", 'true']],
  [['rt-dept-bu-none'], RES, ['dbu === undefined || ', 'false || ']],
  [['rt-dept-bu-empty'], RES, ['dbu === undefined || ', '!dbu || ']],
  [['rt-dept-pop'], RES, ['ctx.population.filter(', '(globalThis as unknown as { __all: gsvc.GroupUser[] }).__all.filter(']],
  [['rt-sid-list'], RES, ['many(req.form.sid)', 'many(req.form.sid).slice(0, 1)']],
  [['rt-sid-digit'], RES, ['.filter((x) => /^[0-9]+$/.test(x))', ".filter((x) => x.trim() !== '')"]],
  [['rt-nosids', 'rt-nosids-xhr'], RES, ['if (!sids.length) return err(', 'if (false) return err(']],
  [['rt-nosids'], RES, ["'Tick the people to lock, or choose a department.'", "'Tick people.'"]],
  [['rt-nosids-xhr'], RES, ['{ ok: false, error: msg, ...extra }', '{ ok: true, error: msg, ...extra }']],
  [['rt-msg', 'rt-ok'], RES, ['locked: their calls go to the super admin for the final band.', 'locked.']],
  [['rt-nobody'], RES, ["'Nobody was locked.'", "'No one locked.'"]],
  [['rt-nobody-xhr'], RES, ['error: done.length ? null : msg }', 'error: null }']],
  [['rt-skipped'], RES, [' Skipped: ', ' Skip: ']],
  [['rt-skipped-xhr'], RES, ['locked: done.length, message', 'locked: 0, message']],
  [['rt-xhr-ok'], RES, ['ok: done.length > 0,', 'ok: true,']],
  [['rt-skip5'], RES, ['skipped.slice(0, 5)', 'skipped.slice(0, 6)']],
  [['rt-ok'], RES, ["done.length ? 'ok' : 'error'", "'ok'"]],
  [['rt-back'], RES, ['/pm_calibration_group_view/group_id=${gid}', '/pm_calibration_group_view/group_id=${0}']],
  [['rt-skipped-self'], GSVC, ['if (sid === u.id) {', 'if (false) {']],
];
const FLAT = HAND.flatMap((h, i) => h[0].map((tag) => [`${tag} #${i}`, tag, h] as const));

describe('Year-End slice 2c-3 hand-written mutants', () => {
  it('every guard tag has a hand-written mutant, and every mutant a tag', () => {
    const tagged = new Set(CASES.flatMap((c) => c.guards));
    expect([...tagged].filter((g) => !EQUIVALENT.includes(g) && !HAND.some((h) => h[0].includes(g))).sort()).toEqual([]);
    expect([...new Set(HAND.flatMap((h) => h[0]))].filter((t) => !tagged.has(t))).toEqual([]);
    expect(EQUIVALENT.every((t) => tagged.has(t) && !HAND.some((h) => h[0].includes(t)))).toBe(true);
  });
  it.each(FLAT.map((x) => [x[0], x[1], x[2]] as const))('without %s a case tagged with it fails', async (_name, tag, h) => {
    const m = build(h[1], h.slice(2) as [string, string][]);
    let failed = false;
    for (const c of CASES.filter((x) => x.guards.includes(tag))) {
      try { if (JSON.stringify(await run(m, c)) !== JSON.stringify(expectedOf(c))) failed = true; } catch { failed = true; }
    }
    expect(failed).toBe(true);
  }, 30000);
  it('the unmutated source passes through the same loader', async () => {
    const m = build(RES, []);
    for (const c of CASES) expect(await run(m, c)).toEqual(expectedOf(c));
    const t = build(TSVC, []); const g = build(GSVC, []);
    for (const c of CASES.slice(0, 20)) { expect(await run(t, c)).toEqual(expectedOf(c)); expect(await run(g, c)).toEqual(expectedOf(c)); }
  });
});
