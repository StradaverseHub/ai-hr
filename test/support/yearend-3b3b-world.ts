import * as read from '../../packs/performance/onehr/yearend-tbox-round2-read-service';
import { MemoryReadStore } from '../../packs/performance/onehr/yearend-tbox-round2-read-memory';

// Year-End slice 3b-3 part 2a: the world -> store adapter and the case runner shared by the replay (test/onehr-yearend-3b3b.test.ts) and the TS
// mutant sweep (test/onehr-yearend-3b3b-mutants.test.ts). No vitest import: the sweep transpiles this file's text with one edit to run the cases (the 'W' mutants target packs/performance/onehr/yearend-tbox-round2-read-memory.ts, the store's SQL twins, as the Python sweep mutates OneHR's SQL text).
export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Call { fn?: string; args?: unknown[]; me?: number; values?: Record<string, string>; noRequest?: boolean; sameRequest?: boolean; cache?: Record<string, unknown>; pin?: number[]; kw?: Record<string, unknown>; exec?: string }
export interface Stubs { assist?: boolean; tm_on?: boolean; quick_start?: boolean; window_msg?: string | null; units?: number; scope_tier?: string; no_period?: boolean; active_cycle?: number | null; ability_off?: unknown; resolve_abort_at?: number; company_short?: Record<string, string> }
export interface Case { id: string; guards: string[]; world: Record<string, Row[]>; ctx: any; stubs: Stubs; calls: Call[] } // eslint-disable-line @typescript-eslint/no-explicit-any
const DEFAULT_NOW = '2026-12-10 12:00:00';
export const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
export const norm = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
const REQ_FREE = (): read.Req => ({ on: true, values: {}, cache: new Map() });
/** What a later slice adds to the runner: its own argument kinds and functions (3b-3 2b: $r2, $rs, the decorate and the admin toggle). */
export interface World { c: Case; store: MemoryReadStore; env: read.ReadEnv; req: read.Req; users: Map<number, Row>; me: Row | null }
export interface Ext {
  arg?: (a: unknown, w: World) => Promise<{ v: unknown } | undefined>;
  fn?: (name: string, w: World, args: any[], a: any[]) => Promise<{ ret: unknown } | undefined>; // eslint-disable-line @typescript-eslint/no-explicit-any
}
export async function run(c: Case, seed: Record<string, Row[]>, mutateEnv?: (e: read.ReadEnv) => read.ReadEnv, ext?: Ext): Promise<unknown> {
  const st = c.stubs;
  const store = new MemoryReadStore(c.world, seed);
  const users = new Map<number, Row>(store.t.users.map((u) => [u.id, { ...u, is_demo: u.is_demo ?? 0 }]));
  let hooks: unknown[][] = [];
  let resolves = 0;
  let me: Row | null = null;
  const env0: read.ReadEnv = {
    nowMyt: () => DEFAULT_NOW, activeCycleId: () => ('active_cycle' in st ? st.active_cycle : 8) as number, activePmPeriod: () => (st.no_period ? null : { id: 7 }),
    companyShort: (co) => (st as { company_short?: Record<string, string> }).company_short?.[co] ?? null, displayCompany: (b, co) => (co ? (st as { co_names?: Record<string, string> }).co_names?.[`${b}|${co}`] || co : co),
    assistOn: (u) => { hooks.push(['assistOn', u.id]); return st.assist ?? true; },
    moduleOn: (k) => { hooks.push(['moduleOn', k]); return st.tm_on ?? true; },
    quickStartPass: (cell) => { hooks.push(['quickStart', cell]); return st.quick_start ?? false; },
    windowClosed: (cell) => { hooks.push(['windowClosed', cell]); return st.window_msg ?? null; },
    tierOf: (u) => { hooks.push(['tierOf', u.id]); return st.scope_tier === 'bgceo' ? [['bgceo', 'BGA']] : st.scope_tier === 'buceo' ? [['buceo', 'CoA']] : []; },
    resolve: (_u, bg) => { resolves += 1; hooks.push(['talentBoxResolve', 'bgceo', false, bg]); return st.resolve_abort_at === resolves ? null : copy(c.ctx); },
    fitOff: (u) => { hooks.push(['abilityOff', u.id, 'bg.fit']); return !!st.ability_off; },
    calibScopeUnits: (k, p) => { hooks.push(['calibScopeUnits', k, p]); return st.units ?? 1; },
    urlFor: (n) => `/${n}`, currentUser: () => me as never,
  };
  const env = mutateEnv ? mutateEnv(env0) : env0;
  let req = REQ_FREE();
  const out: unknown[] = [];
  for (const call of c.calls) {
    hooks = [];
    if (!call.sameRequest) req = REQ_FREE();
    req.on = !call.noRequest;
    for (const [k, v] of Object.entries(call.cache ?? {})) req.cache.set(k, copy(v));
    req.values = { ...(call.values ?? {}) };
    const who = call.me ?? ((call.args ?? []).find((a) => a && typeof a === 'object' && Object.keys(a as object).length === 1 && '$user' in (a as object)) as { $user: number } | undefined)?.$user;
    me = who ? users.get(who) ?? null : null;
    const world: World = { c, store, env, req, users, me };
    const args: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const a of call.args ?? []) {
      const x = ext?.arg ? await ext.arg(a, world) : undefined;
      if (x) { args.push(x.v); continue; }
      args.push(((): any => { // eslint-disable-line @typescript-eslint/no-explicit-any
        if (a && typeof a === 'object' && !Array.isArray(a) && Object.keys(a as object).length === 1) {
          const k = Object.keys(a as object)[0];
          if (k === '$db') return null;
          if (k === '$ctx') return copy(c.ctx);
          if (k === '$user') return users.get((a as Record<string, number>).$user) ?? null;
          if (k === '$marks') return Object.fromEntries(Object.entries((a as Record<string, Record<string, unknown>>).$marks).map(([i, v]) => [Number(i), v]));
        }
        return copy(a);
      })());
    }
    const hasDb = !!(call.args ?? [])[0] && typeof (call.args ?? [])[0] === "object" && "$db" in ((call.args ?? [])[0] as object);
    const a = hasDb ? args.slice(1) : args; // drop the $db slot
    let res: Record<string, unknown>;
    try {
      if (call.exec) { store.exec(call.exec); res = { ret: 'exec' }; } else {
        let ret: unknown;
        const rule = (): Promise<read.CalibRule> => read.loadCalibRule(store);
        switch (call.fn) {
          case '_tb_rounds_for_bg': ret = await read.tbRoundsForBg(store, env, a[0], a[1]); break;
          case '_tb_round_open_pushed': ret = await read.tbRoundOpenPushed(store, env, a[0], a[1]); break;
          case '_tb_round1_view': ret = await read.tbRound1View(store, a[0]); break;
          case '_tb_round_day': ret = read.tbRoundDay(a[0], a[1]); break;
          case '_tb_round_pushed': ret = await read.tbRoundPushed(store, env, req, a[0], a[1]); break;
          case '_tb_round_unit_view': ret = read.tbRoundUnitView(args[0]); break;
          case '_tb_round_bg_view': ret = await read.tbRoundBgView(store, env, req, a[0], a[1], a[2]); break;
          case '_tb_round_steps': ret = await read.tbRoundSteps(store, env, req, a[0]); break;
          case '_journey_talent_box_scope': ret = await read.journeyTalentBoxScope(store, env, req, a[0], false, !!call.kw?.exists); break;
          case '_tb_round_perf_curve': ret = read.tbRoundPerfCurve(await rule(), args[0], args[1], args[2]); break;
          case '_tb_round_pat_words': ret = read.tbRoundPatWords(args[0]); break;
          case '_tb_round_brief': ret = read.tbRoundBrief(args[0]); break;
          case '_tb_round_say': ret = read.tbRoundSay(args[0]); break;
          case '_tb_r2_curve_dict': ret = read.tbR2CurveDict(await rule(), args[0], args[1], args[2], args[3], args[4], args[5]); break;
          case '_tb_initials': ret = read.tbInitials(args[0]); break;
          case '_tb_r2_as_round1': read.tbR2AsRound1(await rule(), args[0], args[1], args[2]); ret = null; break;
          case '_journey_talent_box_company': ret = await read.journeyTalentBoxCompany(store, env, req); break;
          case 'window_state': ret = await read.windowState(store, env, a[0]); break;
          default: { const x = ext?.fn ? await ext.fn(call.fn as string, world, args, a) : undefined; if (!x) throw new Error(`unknown fn ${call.fn}`); ret = x.ret; }
        }
        res = { ret: call.fn === '_tb_r2_as_round1' ? null : ret };
        if (call.fn === '_tb_r2_as_round1') res = { ret: null };
        for (const i of call.pin ?? []) (res.after ??= [] as unknown[]) && (res.after as unknown[]).push(norm(args[i]));
      }
    } catch (e) {
      const n = (e as Error).name;
      if (!['KeyError', 'ValueError', 'TypeError', 'ZeroDivisionError', 'AttributeError'].includes(n)) throw e;
      res = { raised: n };
    }
    res.hooks = hooks;
    res.txOpen = false;
    const tables: Record<string, Row[]> = {};
    const dump: [string, (a: Row, b: Row) => number][] = [['tb_rounds', (x, y) => x.id - y.id], ['tb_round1_marks', (x, y) => x.round_id - y.round_id || x.subject_id - y.subject_id], ['talent_box_bu_locks', (x, y) => x.id - y.id]];
    for (const [n, cmp] of dump) if (store.t[n].length) tables[n] = [...store.t[n]].sort(cmp);
    res.tables = tables;
    out.push(norm(res));
  }
  return { calls: out };
}
