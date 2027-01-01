// Year-End slice 4b (TS port): the LATE-PASS CLOSE, ported from OneHR app.py @ cc994df2 (_late_close L137454, _late_sess_locked L137495,
// _late_scope_locked L137500, _late_bg_units L137509, _late_group_locked L137524, _late_after_lock L137532, _late_close_scopes L137563,
// hod_review_axes L32831, hod_review_submitted L32876, _hod_ids_with_review L13322, cg_tbox_open_scopes L41799, cycle_has_potential L43420,
// _st_day L152134). Every read and write goes through `CloseStore` (one batched query each); the clocks, the active cycle and PM period, the
// module switch, the request cache and `_bg_closed` are `CloseEnv` seams. `_bg_closed` and `cg_tbox_state` are NOT re-ported: the env's
// `bgClosed` is midyear-hod-review-model `bgClosed` and the state rule is yearend-calibration-group-service `cgTboxState` (review M2).
// Traps kept (review M1, L3): an empty scope list still counts as an UPDATE that opened the caller's transaction (`markWrite`, then 0, because
// Postgres rejects `IN ()`); `_late_close` returns 0 first for an empty subject / scope list; closed_at is the UTC text 'YYYY-MM-DD HH:MM:SS'
// (`env.nowUtc()`); COUNT(*) may arrive as a string (`lateBgUnits` coerces); one unit with two lock rows: the later row wins (the store orders by id); `_st_day` takes a
// one-digit month or day; `_myt` passes garbage through; `hod_review_axes` takes Python `int()` of each id; `cycle_module_on` is read only when
// that axis has an id. The CALLER commits (the store's `txOpen`).
import { cgTboxState, type TboxCtx, type TboxHooks, type TboxStore } from './yearend-calibration-group-service';
import type { CalibSession } from './yearend-talent-move-service';
import { LATE_CELL_ALIAS, lateCtxScopes, lateScopes, GC_SCOPE_PREFIX, BU_GROUP_PREFIX } from './yearend-late-pass-model';
import { ValueError, myt } from './yearend-tbox-round2-model';

export type SessionTable = 'pm_calibration_sessions' | 'calibration_sessions';
export type ScopeVal = string | number | null;
export interface CloseQuery {
  cycleId: number; userId: number; cells: readonly string[]; kind: string; by: number | null; nowUtc: string;
  /** Only a pass still running counts (`kind === 'used'`): the store adds `until_at IS NOT NULL AND until_at > nowUtc`. The model decides this, the store only filters. */
  running: boolean;
  subjectEq: number | null; subjectIn: readonly number[] | null; scopes: readonly (string | null)[] | null;
}
export interface CgGroup { id: number; business_group: string; calibrator_id: number | null; company: string; units: readonly string[] }
export interface CloseStore {
  /** The caller's transaction is open (an UPDATE ran, even one that matched nothing). */
  markWrite(): void;
  /**
   * `_late_close`'s UPDATE, plain filters only (every rule is decided by the model): set closed_at = nowUtc, closed_by = by, close_kind = kind on the rows with
   * cycle_id = cycleId AND user_id = userId AND cell IN cells AND closed_at IS NULL (a NULL cell never matches);
   * AND (running ? until_at > nowUtc : no expiry test; a NULL until_at never matches `>`);
   * AND (subjectIn !== null ? subject_id IN subjectIn : none) AND (subjectEq !== null ? subject_id = subjectEq : none) (a NULL subject never matches);
   * AND (scopes !== null ? scope_key IN scopes, compared as text, a NULL scope_key never matches : none). Returns the rows closed.
   * Never called with an empty `cells`, `subjectIn` or `scopes` (Postgres rejects `IN ()`; the model returns first).
   * A missing late_passes table throws an error named `OperationalError`: in Postgres a failed statement aborts the caller's transaction, so a store that keeps
   * this fallback MUST run the statement inside a SAVEPOINT (or drop the fallback: migrations run first).
   */
  closeRows(q: CloseQuery): Promise<number>;
  /**
   * `_late_close_scopes`'s UPDATE: set closed_at = nowUtc, closed_by = by, close_kind = 'used' on the rows with cycle_id = cycleId AND cell IN cells AND closed_at IS NULL
   * AND scope_key IN scopes (text, NULL never matches) AND until_at > nowUtc (NULL never matches). Never called with an empty scope list. A missing table
   * throws `OperationalError` (same SAVEPOINT rule as closeRows).
   */
  closeScopes(q: { cycleId: number; cells: readonly string[]; scopes: readonly (string | null)[]; by: number | null; nowUtc: string }): Promise<number>;
  /** SELECT 1 FROM <tbl> WHERE cycle_id = ? AND tier = ? AND scope_key = ? (text) AND business_group = ? (NULL bg matches nothing) AND locked_at IS NOT NULL. */
  sessLocked(tbl: SessionTable, cycleId: number, tier: string, key: string, bg: string | null): Promise<boolean>;
  /** The same for tier 'group' (no business group). */
  groupSessLocked(tbl: SessionTable, cycleId: number, key: string): Promise<boolean>;
  cycleNoPotential(cycleId: number): Promise<boolean>;
  /** [company, n] of a business group's Talent Box units (calibration population incl. the BG CEO box exclusion, role != 'admin', company not blank), company bytes order. COUNT(*) may arrive as a string (bigint): the model coerces. */
  bgUnits(bg: string | null): Promise<readonly (readonly [string, number | string])[]>;
  /** talent_box_bu_locks of the group for the cycle (period_id OR cycle_id), ORDER BY id. */
  buLocks(cycleId: number, bg: string | null): Promise<readonly { company: string; locked_at: string | null }[]>;
  /**
   * hod_review_axes reads, each over one chunk of ids (the filters below are the store's; no case pins the admin filter of hodsScored (known gap),
   * a store MUST still apply it):
   * hodsWithPeople: the distinct hod_id in `ids` of users with role != 'admin' who are in the calibration population WITHOUT the BG CEO box exclusion
   *   (`inPopulation(u, facts, { bgceoBox: false })`, calibration_population_sql).
   * hodsScored: the distinct hod_id in `ids` of users with role != 'admin', in the PM population (`populationFacts(..., ['pm'])`, bgceoBox false), who hold a
   *   KPI target (pm_kpi_targets.subject_id = the user) for the period `periodId`.
   * hodsLocked: the scope_keys (text) in `scopeKeys` of the axis's session table (pm: pm_calibration_sessions, pot: calibration_sessions) with cycle_id = cycleId
   *   AND tier = 'hod' AND locked_at IS NOT NULL.
   */
  hodsWithPeople(ids: readonly number[]): Promise<ReadonlySet<number>>;
  hodsScored(ids: readonly number[], periodId: number): Promise<ReadonlySet<number>>;
  hodsLocked(axis: 'pm' | 'pot', cycleId: number, scopeKeys: readonly string[]): Promise<ReadonlySet<string>>;
  hodHolders(): Promise<ReadonlySet<number>>; // _hod_review_holders
  /** cg_tbox_open_scopes reads. */
  namedPeople(): Promise<ReadonlySet<number>>; // calib_tbox_people (a missing table: none)
  namedOne(uid: number): Promise<boolean>;
  /** A missing calib_tbox_locks table throws an error named `OperationalError` (the state is then none; ONLY this read is caught, see cgTboxOpenScopes). In Postgres run it in a SAVEPOINT. */
  tboxLock(cycleId: number, scopeKey: string): Promise<{ locked_at: string | null; locked_by: number | null } | null>;
  groups(): Promise<readonly CgGroup[]>; // bu_groups_all
  /** The first matching row by `ORDER BY id` (Python `fetchone()`, rowid order). */
  session(tbl: SessionTable, cycleId: number, tier: string, key: string): Promise<CalibSession | null>;
  userName(id: number): Promise<string | null>;
}
export interface CloseEnv {
  activeCycleId(): Promise<number | null>;
  activePmPeriodId(): Promise<number | null>;
  cycleModuleOn(key: string): Promise<boolean>;
  /** 'YYYY-MM-DD HH:MM:SS' UTC now (SQLite datetime('now')). */
  nowUtc(): string;
  /** The request cache (`_req_cache`): a fresh Map each call outside a request. */
  cache(): Map<string, unknown>;
  /** midyear-hod-review-model `bgClosed(w, 'both', cycleId, bg, company)`. */
  bgClosedBoth(cycleId: number, bg: string, company: string): Promise<string | null>;
}
export interface OpenBox { businessGroup: string; key: string; calibratorId: number | null; name: string; units: readonly string[] }
export interface BgUnit { company: string; n: number; locked: boolean; at: string }
export interface Axes { pm: boolean | null; pot: boolean | null }

const truthy = (x: unknown): boolean => !(x === null || x === undefined || x === 0 || x === '' || x === false || (Array.isArray(x) && x.length === 0));
const pyRepr = (x: unknown): string => (typeof x === 'string' ? `'${x}'` : pyStr(x));
/** `str(x)` as Python prints it: None, True / False, a list as `[5, 'a']`. */
const pyStr = (x: unknown): string => (x === null || x === undefined ? 'None' : x === true ? 'True' : x === false ? 'False' : Array.isArray(x) ? `[${x.map(pyRepr).join(', ')}]` : String(x));
/** SQLite TEXT affinity: a bound number equals the text of the same digits, so scope keys are compared as text. */
const textOf = (v: ScopeVal): string | null => (v === null || v === undefined ? null : String(v));

/** `datetime.strptime(s, '%Y-%m-%d')` then '%d %b %Y' without the leading zero; '' when it does not parse. */
export function stDay(raw: unknown): string {
  const s = pyStr(raw).slice(0, 10);
  const m = /^(\d{4})-(1[0-2]|0[1-9]|[1-9])-(3[01]|[12]\d|0[1-9]|[1-9]| [1-9])$/.exec(s);
  if (!m) return '';
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3].trim());
  const dt = new Date(Date.UTC(2000, mo - 1, d)); dt.setUTCFullYear(y);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d} ${MON[mo - 1]} ${y}`;
}

/** Python `int(x)` for the ids hod_review_axes takes: a number (cut toward zero), a bool, or a string of digits (sign, underscores, outer spaces, any script's digits). */
export function pyInt(x: unknown): number {
  if (typeof x === 'boolean') return x ? 1 : 0;
  if (typeof x === 'number') { if (!Number.isFinite(x)) throw new ValueError('cannot convert'); return Math.trunc(x); }
  if (typeof x !== 'string') throw Object.assign(new Error('int() argument'), { name: 'TypeError' });
  const t = x.trim();
  const m = /^([+-]?)(\p{Nd}+(?:_\p{Nd}+)*)$/u.exec(t);
  if (!m) throw new ValueError(`invalid literal for int(): ${x}`);
  let n = 0;
  for (const ch of m[2].replace(/_/g, '')) {
    const cp = ch.codePointAt(0) as number; let start = cp;
    while (/^\p{Nd}$/u.test(String.fromCodePoint(start - 1))) start--;
    n = n * 10 + ((cp - start) % 10);
  }
  return m[1] === '-' ? -n : n;
}

export async function cycleHasPotential(s: CloseStore, env: CloseEnv, cycleId: number | null): Promise<boolean> {
  if (!cycleId) return true;
  const c = env.cache(); const k = `_hp_${cycleId}`;
  if (!c.has(k)) c.set(k, !(await s.cycleNoPotential(cycleId)));
  return c.get(k) as boolean;
}

/** `_late_close`: close the person's open pass(es) for these cells. Returns how many closed. The caller commits. */
export async function lateClose(s: CloseStore, env: CloseEnv, userId: number | null, cells: string | readonly string[], kind = 'used',
  opt: { cycleId?: number | null; subjectId?: unknown; scope?: unknown; by?: number | null } = {}): Promise<number> {
  const cid = opt.cycleId || (await env.activeCycleId());
  if (!cid || !userId) return 0;
  const list = typeof cells === 'string' ? [cells] : cells;
  const expanded: string[] = [];
  for (const cc of list) expanded.push(...(Object.prototype.hasOwnProperty.call(LATE_CELL_ALIAS, cc) ? LATE_CELL_ALIAS[cc] : [cc]));
  let subjectEq: number | null = null; let subjectIn: number[] | null = null;
  const sid = opt.subjectId;
  if (Array.isArray(sid)) { if (!sid.length) return 0; subjectIn = sid as number[]; } else if (sid !== null && sid !== undefined) subjectEq = sid as number;
  const sc = lateScopes(opt.scope);
  if (sc !== null && !sc.length) return 0;
  // `cell IN ()` is an empty UPDATE in SQLite (a transaction opened, 0 rows) and a syntax error in Postgres. (A missing late_passes table would raise before any
  // transaction in SQLite; that corner is not mirrored for an empty list, the table always exists once migrated.)
  if (!expanded.length) { s.markWrite(); return 0; }
  try {
    return await s.closeRows({ cycleId: cid, userId, cells: expanded, kind, running: kind === 'used', by: opt.by ?? null, nowUtc: env.nowUtc(), subjectEq, subjectIn, scopes: sc });
  } catch (e) {
    if ((e as Error).name === 'OperationalError') return 0;
    throw e;
  }
}

/** `_late_close_scopes`: close every running pass for these scopes of a leader cell as used. */
export async function lateCloseScopes(s: CloseStore, env: CloseEnv, cell: string, scopes: readonly ScopeVal[], cid: number, by: number | null = null): Promise<number> {
  const cells = Object.prototype.hasOwnProperty.call(LATE_CELL_ALIAS, cell) ? LATE_CELL_ALIAS[cell] : [cell];
  if (!scopes.length) { s.markWrite(); return 0; } // `IN ()` is empty in SQLite and a syntax error in Postgres; the UPDATE still opened the transaction
  return s.closeScopes({ cycleId: cid, cells, scopes: scopes.map(textOf), by, nowUtc: env.nowUtc() });
}

export const lateSessLocked = (s: CloseStore, cid: number, tbl: SessionTable, tier: string, key: ScopeVal, bg: string | null): Promise<boolean> =>
  s.sessLocked(tbl, cid, tier, textOf(key) as string, bg);

export async function lateGroupLocked(s: CloseStore, env: CloseEnv, cid: number, gid: ScopeVal): Promise<boolean> {
  const key = pyStr(gid);
  if (!(await s.groupSessLocked('pm_calibration_sessions', cid, key))) return false;
  return !(await cycleHasPotential(s, env, cid)) || s.groupSessLocked('calibration_sessions', cid, key);
}

/** `cg_tbox_open_scopes`: every named calibrator's box still open on its own placements. Cached per request. */
export async function cgTboxOpenScopes(s: CloseStore, env: CloseEnv): Promise<readonly OpenBox[]> {
  const c = env.cache();
  if (c.has('_cgtb_open')) return c.get('_cgtb_open') as OpenBox[];
  const out: OpenBox[] = [];
  const named = await s.namedPeople();
  const pid = await env.activePmPeriodId(); const cid = await env.activeCycleId();
  if (named.size && pid && cid) {
    // only the lock read's missing-table error is Python's `except OperationalError` (before the migration): namedOne / bgClosedBoth errors go through
    const lockMissing = new Error('calib_tbox_locks missing');
    const store: Pick<TboxStore, 'tboxLock' | 'calibTboxNamed'> = { tboxLock: async (a, b) => { try { return await s.tboxLock(a, b); } catch (e) { throw (e as Error).name === 'OperationalError' ? lockMissing : e; } }, calibTboxNamed: (uid) => calibTboxNamed(s, env, uid) };
    const hooks: Pick<TboxHooks, 'bgClosed'> = { bgClosed: (ctx) => env.bgClosedBoth(ctx.period.id, ctx.business_group as string, ctx.scope_key) };
    for (const g of await s.groups()) {
      if (g.calibrator_id === null || !named.has(g.calibrator_id)) continue;
      const key = BU_GROUP_PREFIX + String(g.id);
      const pm = await s.session('pm_calibration_sessions', pid, 'buceo', key);
      const pot = await s.session('calibration_sessions', cid, 'buceo', key);
      const ctx: TboxCtx = { tier: 'buceo', grp: g, cycle_id: cid, scope_key: key, pm_session: pm, pot_session: pot, period: { id: pid }, business_group: g.business_group, scope_label: '', population: [] };
      let st: Awaited<ReturnType<typeof cgTboxState>> = null;
      try { st = await cgTboxState(store, hooks, ctx); } catch (e) { if (e !== lockMissing) throw e; } // the lock table is missing (before its migration): the plain box
      if (st && st.open) out.push({ businessGroup: g.business_group, key, calibratorId: g.calibrator_id, name: (await s.userName(g.calibrator_id)) ?? '', units: [...g.units] });
    }
  }
  c.set('_cgtb_open', out);
  return out;
}
/** `calib_tbox_named`: cached per request under `_tbn_<uid>`. */
export async function calibTboxNamed(s: CloseStore, env: CloseEnv, uid: number | null): Promise<boolean> {
  if (!uid) return false;
  const c = env.cache(); const k = `_tbn_${uid}`;
  if (!c.has(k)) c.set(k, await s.namedOne(uid));
  return c.get(k) as boolean;
}

/** `_late_scope_locked`: a BU CEO's unit / group (buceo) or business group (bgceo) is locked on every axis the cycle has. */
export async function lateScopeLocked(s: CloseStore, env: CloseEnv, cid: number, tier: string, key: ScopeVal, bg: string | null): Promise<boolean> {
  if (tier === 'buceo' && cid === (await env.activeCycleId())) {
    if (typeof key === 'string' && (await cgTboxOpenScopes(s, env)).some((b) => b.businessGroup === bg && b.key === key)) return false;
  }
  if (!(await lateSessLocked(s, cid, 'pm_calibration_sessions', tier, key, bg))) return false;
  return !(await cycleHasPotential(s, env, cid)) || lateSessLocked(s, cid, 'calibration_sessions', tier, key, bg);
}

/** `_late_bg_units`: ([units], whole group locked). */
export async function lateBgUnits(s: CloseStore, env: CloseEnv, cid: number, bg: string | null): Promise<[BgUnit[], boolean]> {
  const units = await s.bgUnits(bg);
  const locks = new Map<string, string | null>();
  for (const r of await s.buLocks(cid, bg)) locks.set(r.company, r.locked_at); // the later row wins
  const whole = await lateScopeLocked(s, env, cid, 'bgceo', bg, bg);
  return [units.map(([company, n]) => ({
    company, n: Number(n), locked: whole || locks.has(company),
    at: locks.has(company) && truthy(locks.get(company)) ? stDay(myt(locks.get(company) as string)) : '',
  })), whole];
}

/** `hod_review_axes`: {hod id: {pm, pot}} for the HODs with a Department Review. null = the part does not apply. */
export async function hodReviewAxes(s: CloseStore, env: CloseEnv, hodIds: readonly unknown[] | null | undefined): Promise<Map<number, Axes>> {
  const asInts = [...new Set((hodIds ?? []).filter(truthy).map(pyInt))].sort((a, b) => a - b);
  const held = await s.hodHolders();
  const ids = asInts.filter((i) => i && !held.has(i));
  const out = new Map<number, Axes>();
  if (!ids.length) return out;
  const pid = await env.activePmPeriodId(); const cid = await env.activeCycleId();
  const chunks: number[][] = [];
  for (let i = 0; i < ids.length; i += 800) chunks.push(ids.slice(i, i + 800));
  const has = new Set<number>();
  for (const ch of chunks) for (const h of await s.hodsWithPeople(ch)) has.add(h);
  for (const h of has) out.set(h, { pm: null, pot: null });
  for (const [axis, module] of [['pm', 'pm'], ['pot', 'calibration']] as const) {
    const cyc = axis === 'pm' ? pid : cid;
    if (!(cyc && (await env.cycleModuleOn(module)))) continue;
    let scored: Set<number> | null = null;
    if (axis === 'pm') { scored = new Set(); for (const ch of chunks) for (const h of await s.hodsScored(ch, cyc)) scored.add(h); }
    const locked = new Set<string>();
    for (const ch of chunks) for (const k of await s.hodsLocked(axis, cyc, ch.map(String))) locked.add(k);
    for (const h of has) if (scored === null || scored.has(h)) (out.get(h) as Axes)[axis] = locked.has(String(h));
  }
  return out;
}
/** `hod_review_submitted`: every part that applies is locked (none applies = true). */
export const hodReviewSubmitted = (axes: Partial<Axes> | null | undefined): boolean => Object.values(axes ?? {}).filter((v) => v !== null && v !== undefined).every(Boolean);

/** `_late_after_lock`: a leader locked; the pass for that scope is used once nothing of it is left open. The caller commits. */
export async function lateAfterLock(s: CloseStore, env: CloseEnv, u: { id?: number | null } | null, tier: string, bg: string | null, scope: ScopeVal,
  ctx: Parameters<typeof lateCtxScopes>[0] = null): Promise<number> {
  const cid = await env.activeCycleId();
  if (!cid || !['hod', 'buceo', 'bgceo', 'group'].includes(tier)) return 0;
  env.cache().delete('_cgtb_open');
  const by = u?.id ?? null;
  if (tier === 'hod') {
    let hid: number;
    try { hid = pyInt(pyStr(scope)); } catch (e) { if ((e as Error).name === 'ValueError') return 0; throw e; }
    if (hodReviewSubmitted((await hodReviewAxes(s, env, [hid])).get(hid))) return lateCloseScopes(s, env, 'pm_hod', [String(hid)], cid, by);
    return 0;
  }
  if (tier === 'group') {
    if (await lateGroupLocked(s, env, cid, scope)) return lateCloseScopes(s, env, 'tb_bgceo', [GC_SCOPE_PREFIX + pyStr(scope)], cid, by);
    return 0;
  }
  if (tier === 'buceo') {
    const ctxScopes = lateCtxScopes(ctx);
    const scopes: ScopeVal[] = ctxScopes.length ? ctxScopes : [scope];
    for (const k of scopes) if (!(await lateScopeLocked(s, env, cid, 'buceo', k, bg))) return 0;
    return lateCloseScopes(s, env, 'pm_buceo', scopes, cid, by);
  }
  const [units, whole] = await lateBgUnits(s, env, cid, bg);
  if (whole || (units.length && units.every((x) => x.locked))) return lateCloseScopes(s, env, 'tb_bgceo', [bg], cid, by);
  return 0;
}
