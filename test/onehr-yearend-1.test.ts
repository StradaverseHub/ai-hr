import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as model from '../packs/performance/onehr/yearend-talent-move-model';
import * as perms from '../packs/performance/onehr/yearend-permissions';
import * as realSvc from '../packs/performance/onehr/yearend-talent-move-service';

// Year-End slice 1: the Talent Box move and the super admin's band remark gate, held to OneHR's own Python
// (scripts/onehr-parity/yearend_1.py derives the fixture from app.py at cc994df2; synthetic rows only).
type Svc = typeof realSvc;
type Model = typeof model;
type Perms = typeof perms;
interface Case {
  id: string; kind: 'apply' | 'gate' | 'pure'; guards: string[];
  world?: realSvc.MemoryWorld; rows?: Record<string, { perf_band: string | null; pot_band: string | null; overall: string | null }>;
  population?: number[]; call?: { uid: number; tier: string; subject: number; perf?: string | null; pot?: string | null; just?: string | null; fit?: boolean; gp?: boolean; behalf?: boolean };
  ctx?: Record<string, unknown>; stubs?: Record<string, unknown>; super_remark?: string | null;
  request?: { method?: string; endpoint: string; uid?: number; path?: string; form?: Record<string, string>; json?: Record<string, unknown> | null; headers?: Record<string, string>; gradeh_on?: boolean };
  fn?: string; args?: unknown[];
}
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-1.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-1-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected]));
const PERIOD_ID = 7;
const CYCLE_ID = 8;
const NOW = '2099-01-01 00:00:00';
const shimRefusal = (t: string) => ((t ?? '').toLowerCase().includes('ignore previous') ? true : null);
const SESSION_COLS = ['id', 'cycle_id', 'tier', 'scope_key', 'business_group', 'scope_label', 'locked_at'] as const;
const ADJ_COLS = ['id', 'session_id', 'subject_id', 'original_band', 'adjusted_band', 'justification', 'adjusted_by', 'adjusted_at', 'seen_band', 'pinned', 'gp_set', 'gp_prev'] as const;
const pick = (r: Record<string, unknown>, cols: readonly string[]) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null]));

async function runApply(svc: Svc, c: Case) {
  const st = c.stubs ?? {};
  const store = svc.createMemoryTalentMoveStore(c.world ?? {}, () => NOW);
  let r1Records = 0;
  const hooks: realSvc.TalentMoveHooks = {
    offlineRefusal: async () => (st.offline as string) ?? null,
    moduleOffMsg: async () => (st.module_off as string) ?? null,
    cgTboxMove: async () => [true, 'CG_TBOX_MOVE'],
    roundMoveGate: async () => ((st.round as [realSvc.RoundGate | null, string | null]) ?? [null, null]),
    r1GpTake: async (_u, _c, _s, just) => {
      const r = st.r1 as [string | null, false | 'before' | 'after', string?] | undefined;
      return r ? [r[0], r[1], r.length > 2 ? r[2]! : just] : [null, false, just];
    },
    r1GpRecords: async () => { r1Records += 1; },
    windowClosedTier: async () => (st.window as string) ?? null,
    unitOut: async () => (st.unit_out ? { label: st.unit_out as string } : null),
    activeCycleName: async () => '2026 Year-End',
    buLockOf: async () => (st.bu_lock as string) ?? null,
    roundOpenNote: async () => (st.round_note as string) || '',
    gcReadsOnly: async () => (st.gc_reads as string) ?? null,
    bgClosed: async () => (st.bg_closed as string) ?? null,
    talentBoxRows: async () => Object.entries(c.rows ?? {}).sort(([a], [b]) => Number(a) - Number(b)).map(([k, v]) => ({ userId: Number(k), ...v })),
    ratioRefusal: async () => (st.ratio as string) ?? null,
    prerunOnEvent: async () => {},
    storedTextRefusal: shimRefusal,
    superRemarkNow: () => c.super_remark ?? null,
  };
  const call = c.call!;
  const u = (await store.user(call.uid))!;
  const pop = (c.world?.users ?? []).filter((x) => c.population!.includes(x.id)).sort((a, b) => a.id - b.id)
    .map((x) => ({ id: x.id, full_name: x.full_name, company: x.company }));
  const base = { scope_key: 'BGA|CoA', business_group: 'BGA', scope_label: 'CoA', ...(c.ctx ?? {}) } as { scope_key: string; business_group: string; scope_label: string };
  const ctx: realSvc.MoveCtx = {
    ...base, period: { id: PERIOD_ID }, cycle_id: CYCLE_ID, population: pop,
    pm_session: await store.session('perf', PERIOD_ID, call.tier, base.scope_key),
    pot_session: await store.session('pot', CYCLE_ID, call.tier, base.scope_key),
  };
  const seeded = new Set([...(c.world?.pm_calibration_adjustments ?? []), ...(c.world?.calibration_adjustments ?? [])].map((r) => r.adjusted_at ?? null));
  let ret: unknown;
  try {
    ret = await svc.talentBoxApply(store, hooks, u, call.tier, ctx, call.subject, call.perf ?? null, call.pot ?? null, call.just ?? null,
      { fit: call.fit, gp: call.gp, behalf: call.behalf });
  } catch (e) {
    if ((e as Error).name !== 'GPRowRemarkRequired') throw e;
    ret = { raised: 'GPRowRemarkRequired', msg: (e as Error).message };
  }
  const adj = (rows: realSvc.CalibAdjustment[]) => [...rows].sort((a, b) => a.id - b.id).map((r) => {
    const d = pick(r as unknown as Record<string, unknown>, ADJ_COLS);
    if (!seeded.has(d.adjusted_at as string | null)) d.adjusted_at = 'NOW';
    return d;
  });
  const t = store.tables;
  return {
    ret, pm: adj(t.adj.perf), pot: adj(t.adj.pot),
    pmSessions: t.sessions.perf.map((s) => pick(s as unknown as Record<string, unknown>, SESSION_COLS)),
    potSessions: t.sessions.pot.map((s) => pick(s as unknown as Record<string, unknown>, SESSION_COLS)),
    log: t.activity, r1Records,
  };
}

async function runGate(svc: Svc, c: Case) {
  const rq = c.request!;
  const store = svc.createMemoryTalentMoveStore(c.world ?? {}, () => NOW);
  const r = await svc.superBandRemarkGate(store, {
    method: rq.method ?? 'POST', endpoint: rq.endpoint, path: rq.path ?? '/x', userId: rq.uid ?? null,
    form: rq.form ?? {}, json: rq.json ?? null, headers: rq.headers ?? {},
  }, !!rq.gradeh_on, shimRefusal);
  const prior = c.super_remark ?? null;
  if (r.kind === 'pass') return { ret: null, flash: [], remark: r.remark ?? prior };
  if (r.kind === 'json') return { ret: { json: r.body, status: r.status }, flash: [], remark: prior };
  return { ret: 'REDIRECT', flash: [r.flash], remark: prior };
}

function runPure(m: Model, p: Perms, c: Case) {
  const a = c.args ?? [];
  switch (c.fn) {
    case '_calib_self_msg': return m.calibSelfMsg(a[0] as string);
    case '_calib_remark_over': return m.calibRemarkOver(a[0] as string, a[1] as string | null);
    case 'leader_tier_ability': return p.leaderTierAbility(a[0] as string, a[1] as string, a[2]);
    case 'talent_category': return m.talentCategory(a[0] as string | null, a[1] as string | null);
    case '_super_band_action': return m.superBandAction(a[0] as string, a[1] as Record<string, string>);
    default: throw new Error(`unknown pure fn ${c.fn}`);
  }
}

async function run(svc: Svc, m: Model, p: Perms, c: Case): Promise<unknown> {
  if (c.kind === 'apply') return runApply(svc, c);
  if (c.kind === 'gate') return runGate(svc, c);
  return runPure(m, p, c);
}

describe('Year-End slice 1 parity (OneHR cc994df2)', () => {
  it('the fixture is OneHR-derived and covers every case', () => {
    expect(FIX.provenance.onehrCommit).toBe('cc994df2');
    expect(CASES.length).toBeGreaterThan(100);
    expect(CASES.every((c) => EXPECTED.has(c.id))).toBe(true);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(JSON.parse(JSON.stringify(await run(realSvc, model, perms, c)))).toEqual(EXPECTED.get(c.id));
  });
});

// Falsification: the real source with one rule removed, transpiled and run; a case tagged with that guard must fail.
const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
function transpile(file: string, from: string | null, to: string, req: (p: string) => unknown): Record<string, unknown> {
  let src = readFileSync(join(ROOT, file), 'utf8');
  if (from !== null) {
    expect(src.split(from).length - 1, `${file}: ${from}`).toBe(1);
    src = src.replace(from, to);
  }
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, req);
  return mod.exports;
}
function mutated(file: 'S' | 'M' | 'P', from: string, to: string) {
  const fm = file === 'M' ? [from, to] as const : [null, ''] as const;
  const m = transpile('yearend-talent-move-model.ts', fm[0], fm[1], () => { throw new Error('model imports nothing'); }) as unknown as Model;
  const fp = file === 'P' ? [from, to] as const : [null, ''] as const;
  const p = transpile('yearend-permissions.ts', fp[0], fp[1], () => ({})) as unknown as Perms;
  const fs = file === 'S' ? [from, to] as const : [null, ''] as const;
  const s = transpile('yearend-talent-move-service.ts', fs[0], fs[1], (q) => {
    if (q === './yearend-talent-move-model') return m;
    if (q === './yearend-permissions') return p;
    if (q === './yearend-tbox-round2-service') return {}; // slice 3b-1 hooks factory only; slice 1 injects its own hooks
    throw new Error(`unexpected import ${q}`);
  }) as unknown as Svc;
  return { s, m, p };
}
async function failsATaggedCase(guard: string, file: 'S' | 'M' | 'P', from: string, to: string): Promise<boolean> {
  const { s, m, p } = mutated(file, from, to);
  for (const c of CASES.filter((x) => x.guards.includes(guard))) {
    let got: unknown;
    try { got = JSON.parse(JSON.stringify(await run(s, m, p, c))); } catch { return true; }
    if (JSON.stringify(got) !== JSON.stringify(EXPECTED.get(c.id)) && !isDeepEqual(got, EXPECTED.get(c.id))) return true;
  }
  return false;
}
function isDeepEqual(a: unknown, b: unknown): boolean {
  try { expect(a).toEqual(b); return true; } catch { return false; }
}

const MUTANTS: [string, 'S' | 'M' | 'P', string, string][] = [
  ['admin-bypass', 'S', "if (!ability || u.role === 'admin') return true;", 'if (!ability) return true;'],
  ['admin-round', 'S', 'const adminRound = !!(rnd && rnd.super_ok);', 'const adminRound = false;'],
  ['audit', 'S', '${subject.full_name} (${ctx.scope_label}): ${changed', '${subject.full_name}: ${changed'],
  ['audit-remark', 'M', 'if (!remark || (detail && detail.includes(remark))) return detail;', 'if (!remark) return detail;'],
  ['axis-only', 'S', 'if (newPerf && newPerf !== row.perf_band) {\n    // PM', 'if (newPerf || newPot) {\n    // PM'],
  ['band-valid-perf', 'S', "if (newPerf && !(PM_BAND_ORDER as readonly string[]).includes(newPerf))", 'if (false)'],
  ['band-valid-pot', 'S', "if (newPot && !(TALENT_POTENTIAL_ORDER as readonly string[]).includes(newPot))", 'if (false)'],
  ['bg-closed', 'S', "const bgc = tier === 'buceo' ?", 'const bgc = false ?'],
  ['bu-lock', 'S', 'if (bul) {', 'if (false) {'],
  ['bu-lock-note', 'S', 'return [false, note ? `${bul} is locked; ${note}`', 'return [false, false ? `${bul} is locked; ${note}`'],
  ['category', 'M', 'return TALENT_BOX_CATEGORIES[`${perf}|${pot}`] ?? null;', 'return null;'],
  ['gc-reads', 'S', "const gro = tier === 'bgceo' ? await h.gcReadsOnly(subjectId) : null;", 'const gro = null;'],
  ['gp-clear', 'S', 'if (gpRemarkIsNew(justification, r)) return null;', ''],
  ['gp-keep', 'S', 'return actorId === null || isSuper(await store.user(actorId));', 'return false;'],
  ['gp-prev', 'M', 'if (existing.gp_set === 1) return existing.gp_prev;', ''],
  ['gp-row', 'S', 'return gpRemarkIsNew(remark, gp) ? null : GP_ROW_REMARK_MSG;', 'return null;'],
  ['gp-set', 'S', 'adjusted_by: actorId, seen_band: seen || \'\', gp_set: gp ? 1 : null,', "adjusted_by: actorId, seen_band: seen || '', gp_set: null,"],
  ['gp-skips-window', 'S', 'const w = adminRound || gp ? null', 'const w = adminRound ? null'],
  ['gp-super-only', 'S', 'let gp = !!opts.gp && isSuper(u);', 'let gp = !!opts.gp;'],
  ['gp-writer-skip', 'S', 'if (!r || r.gp_set !== 1 || isSuper(await store.user(actorId))) return null;', 'return null;'],
  ['group-lock', 'S', "if (tier === 'group') {", 'if (false) {'],
  ['leader-grp', 'P', "return `${scopeIsGroup(scope) ? 'cg' : 'bu'}.${kind}`;", 'return `bu.${kind}`;'],
  ['leader-off', 'S', 'return !(await store.leaderOff()).has(ability);', 'return true;'],
  ['locked', 'S', '((ctx.pm_session && ctx.pm_session.locked_at) || (ctx.pot_session && ctx.pot_session.locked_at))', 'false'],
  ['module-off', 'S', 'if (mo) return [false, mo];', ''],
  ['no-change', 'S', 'if (!changed.length) return [true, NO_CHANGE_MSG];', ''],
  ['nothing', 'S', 'if (!newPerf && !newPot) return [false, NOTHING_MSG];', ''],
  ['offline', 'S', 'if (ofm) return [false, ofm];', ''],
  ['perf-not-final', 'S', 'if (!row.overall && !row.perf_band && !(CALIB_AXIS_TIERS as readonly string[]).includes(tier)) {', 'if (false) {'],
  ['r1-after', 'S', "if (r1gp === 'after') await h.r1GpRecords(u, ctx, subjectId);", ''],
  ['r1-before', 'S', "+ (r1gp === 'before' ?", '+ (false ?'],
  ['r1-skip', 'S', "if (tier === 'bgceo' && !(fit || gp || rnd) && isSuper(u)) {", 'if (isSuper(u)) {'],
  ['r1-why', 'S', 'if (why1) return [false, why1];', ''],
  ['ratio', 'S', 'if (full) return [false, full];', ''],
  ['round-gate', 'S', 'if (rerr) return [false, rerr];', ''],
  ['round-remark-fill', 'S', "if (adminRound && !(justification ?? '').trim()) justification = rnd!.remark || justification;", ''],
  ['round-suffix', 'S', "+ (rnd ? `; Round 2", '+ (false ? `; Round 2'],
  ['scope', 'S', 'if (!subject) return [false, NOT_IN_SCOPE_MSG];', "if (!subject) return [false, ''];"],
  ['self-move', 'S', 'if (subjectId === u.id) return [false, calibSelfMsg(tier)];', ''],
  ['self-msg', 'M', "if (tier === 'hod') return \"You can't review your own band -- your BU CEO does that.\";", ''],
  ['session-create', 'S', "await store.createSession(axis, { cycle_id: cycleId, tier, scope_key: scopeKey, business_group: bg, scope_label: label });", "await store.createSession(axis, { cycle_id: cycleId, tier, scope_key: scopeKey, business_group: null, scope_label: label });"],
  ['session-reuse', 'S', 'if (row) return row;', ''],
  ['store-text', 'S', "if (h.storedTextRefusal((justification ?? '').trim(), 'manager')) return [false, STORE_TEXT_REFUSAL];", ''],
  ['super-remark-just', 'S', 'if (!justification && h.superRemarkNow()) justification = h.superRemarkNow();', ''],
  ['tbx', 'S', 'if (ctx.tbx && !fit) return', 'if (false) return'],
  ['tier-ability', 'P', "if (role === 'hod' && kind === 'lock') return 'hod.move';", ''],
  ['unit-out', 'S', 'if (x) return `${x.label} isn', 'if (false) return `${x.label} isn'],
  ['update', 'S', 'adjusted_band: adjusted, justification, seen_band: seen || \'\', adjusted_by: actorId,', "adjusted_band: existing.adjusted_band, justification, seen_band: seen || '', adjusted_by: actorId,"],
  ['window', 'S', 'if (w) return [false, w];', ''],
  ['write-perf', 'S', "changed.push(`performance ${row.perf_band || 'none'} → ${newPerf}`);", ''],
  ['write-pot', 'S', "changed.push(`potential ${row.pot_band || 'none'} → ${newPot}`);", ''],
  ['remark-over-chars', 'M', 'return n > CALIB_REMARK_MAX_CHARS', 'return false'],
  ['remark-over-words', 'M', 'return n > REVIEW_REMARK_MAX_WORDS ?', 'return false ?'],
  ['gate-action', 'M', 'return acts === null || acts.has(', 'return true || acts.has('],
  ['gate-default-action', 'M', "form.action || SUPER_BAND_DEFAULT_ACTION[endpoint] || ''", "form.action || ''"],
  ['gate-empty', 'M', "if (!remark) return [null, \"Write your remark first", "if (false) return [null, \"Write your remark first"],
  ['gate-endpoint', 'M', 'if (!(endpoint in SUPER_BAND_ENDPOINTS)) return false;', 'if (!(endpoint in SUPER_BAND_ENDPOINTS)) return true;'],
  ['gate-gradeh', 'S', '&& !gradehOn) return', '&& false) return'],
  ['gate-json', 'S', "if (xr === 'XMLHttpRequest' || xr === 'fetch' || isJson) return", 'if (false) return'],
  ['gate-max', 'M', 'if ([...remark].length > SUPER_BAND_REMARK_MAX)', 'if (false)'],
  ['gate-method', 'S', "if (rq.method !== 'POST' || !rq.userId", 'if (!rq.userId'],
  ['gate-normalise', 'M', "const remark = pyWords(raw ?? '').join(' ');", "const remark = (raw ?? '');"],
  ['gate-override', 'S', 'let raw: unknown = rq.form.remark || rq.form.override_reason;', 'let raw: unknown = rq.form.remark;'],
  ['gate-reword', 'M', "if (storedTextRefusal(remark, 'manager'))", 'if (false)'],
  ['gate-round-remark', 'S', "&& TB_ROUND_REMARK_ENDPOINTS.has(rq.endpoint)) {", '&& false) {'],
  ['gate-super', 'S', 'if (!me || !isSuper(me)) return', 'if (!me) return'],
];

describe('Year-End slice 1 falsification', () => {
  it.each(MUTANTS)('without %s a tagged case fails', async (guard, file, from, to) => {
    expect(CASES.some((c) => c.guards.includes(guard)), `no case tagged ${guard}`).toBe(true);
    expect(await failsATaggedCase(guard, file, from, to)).toBe(true);
  }, 30000);
  it('every guard tag has a mutant', () => {
    const tagged = new Set(CASES.flatMap((c) => c.guards));
    const have = new Set(MUTANTS.map((m) => m[0]));
    expect([...tagged].filter((g) => !have.has(g)).sort()).toEqual([]);
  });
});
