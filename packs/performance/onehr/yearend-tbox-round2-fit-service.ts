import { createHash } from 'node:crypto';
import { pyTruthy } from './source-rules';
import { pyIntDecimal, pyIntStrip } from './midyear-py-text';
import { PyBigInt, truthyJ } from './midyear-py-json';
import { PyFloat, pyFloatRepr } from './midyear-kpi-import-model';
import { PM_BAND_ORDER, isSuper, withSuperRemark } from './yearend-talent-move-model';
import { calibJoin, roundLabel, buLabel, type R2Ctx, type R2Join, type R2User } from './yearend-tbox-round2-model';
import { round2Actor, snapshot, type Round2Env } from './yearend-tbox-round2-service';
import { MemoryRound2WriteStore, type R2Actor, type Round2WriteStore, type WriteTables } from './yearend-tbox-round2-write-service';
import { leaderTierAbility } from './yearend-permissions';
import { tbUnitKey } from './yearend-tbox-enforce-model';
import type { TbPorts } from './yearend-tbox-enforce-model';

// Year-End slice 3b-3 part 1 (OneHR cc994df2 app.py): the Talent Box Round 2 "Suggest with AI" fit and "Apply all":
// _tb_round_fit L109782, _tb_round_fit_words L109816, _tb_round_fit_apply L109840, _tb_fit_apply_core L109862,
// _pat_fit_fingerprint L46650, _tb_r1_note L110489.
//
// !!! NOT SHIPPABLE ON ITS OWN. `_pm_calib_fit_moves` (the engine that works out WHICH moves bring a unit closer to its curve) is a
// typed HOOK ONLY here (`FitHooks.fitMoves`): it is not ported. "Suggest with AI" cannot ship until that hook is really ported
// and parity-checked; the same goes for `pm_final_overalls`, `pm_curve_for_scope`, `_pm_calib_assist_rows`, `pm_band_distribution`,
// `_pm_calib_resolve`, `_talent_box_resolve`, `_talent_box_apply` (all hooks), and `leader_ability_off`.
//
// Per-person commits: `_talent_box_apply` commits itself, and there is NO wrapping transaction, so an uncaught error keeps every
// person already applied. The audit row is written (and committed) once, after the loop, only when something applied.

/** Werkzeug's HTTPException: a hook throws it where OneHR calls abort(); the fit catches it where OneHR does. */
export class HttpAbort extends Error {
  override name = 'HTTPException';
  constructor(readonly status: number) { super(`HTTP ${status}`); }
}

export interface FitMove { id: number | string; from: string; to: string; [k: string]: unknown }
export interface FitResult { moves: readonly FitMove[]; within_after: unknown; unscored: unknown; message: unknown }
export interface FitCurve { label: string; key: string; pct: unknown; dist: Readonly<Record<string, number>> }
export interface FitPerson { id: number | string; company?: string | null; business_group?: string | null }
/** The calibration context `_pm_calib_resolve` gives, then narrowed to one unit (`c2`). */
export interface FitCtx extends R2Ctx { population: readonly FitPerson[]; overalls?: Readonly<Record<string, number>>; join?: R2Join }

/** The rest of OneHR the fit calls. Each is one call; none is ported here. */
export interface FitHooks {
  /** leader_ability_off(db, u, ability): the sentence that says the ability is off, or null. */
  abilityOff(u: R2Actor, ability: string): Promise<string | null>;
  /** _pm_calib_resolve(db, u, "bgceo", bg=bg): throws HttpAbort when the box is not theirs. */
  resolveBgceo(u: R2Actor, tier: string, bg: string): Promise<FitCtx>;
  /** pm_final_overalls(db, period id, ids). */
  finalOveralls(periodId: number, ids: readonly (number | string)[]): Promise<Readonly<Record<string, number>>>;
  /** _pm_calib_fit_moves(db, u, ctx, "bgceo"): NOT PORTED. */
  fitMoves(u: R2Actor, tier: string, c2: FitCtx): Promise<FitResult>;
  /** pm_curve_for_scope(db, ctx). */
  curveFor(c2: FitCtx): Promise<FitCurve>;
  /** _pm_calib_assist_rows(db, ctx, tier). */
  assistRows(tier: string, c2: FitCtx): Promise<unknown>;
  /** pm_band_distribution(rows). */
  bandDistribution(rows: unknown): Promise<Readonly<Record<string, number>>>;
  /** _talent_box_resolve(db, u, tier, admin_view=, bg=): throws HttpAbort. */
  talentBoxResolve(u: R2Actor, tier: string, adminView: boolean, bg: string): Promise<unknown>;
  /** _talent_box_apply(...): one person's move; commits itself. Returns [ok, message]. */
  talentBoxApply(u: R2Actor, tier: string, ctx: unknown, sid: number, perf: string, pot: string, note: string, fit: boolean): Promise<[boolean, string]>;
}

export interface FitDoneRow {
  period_id: number; business_group: string; company: string; done_by: number | string | null; done_at: string | null;
  applied: number | null; skipped: number | null; auto: number | null; reverted_at: string | null; reverted_by: number | string | null;
  revert_reason: string | null; note_dismissed_at: string | null;
}

/** tb_r1_fit_done: the note reads one live auto row; dismissing stamps `note_dismissed_at`. */
export interface Round2FitStore extends Round2WriteStore {
  /** SELECT applied, note_dismissed_at WHERE (period, bg, company) AND auto = 1 AND reverted_at IS NULL. */
  fitDoneAuto(periodId: number, bg: string, company: string): Promise<{ applied: number | null; note_dismissed_at: string | null } | null>;
  /** UPDATE ... SET note_dismissed_at = datetime('now') WHERE (period, bg, company) AND auto = 1 AND reverted_at IS NULL. */
  dismissFitNote(periodId: number, bg: string, company: string): Promise<void>;
}

export interface Round2FitDeps { store: Round2FitStore; env: Round2Env; hooks: FitHooks }

const snap = (d: Round2FitDeps) => snapshot(d.store, d.env, {});
const asActor = (u: R2User): R2Actor => u as R2Actor;

// ------------------------------------------------------------------------------------------------------------ small ports

/** Python round(): half to even. */
export function pyRound(x: number): number {
  const f = Math.floor(x);
  const diff = x - f;
  if (diff < 0.5) return f;
  if (diff > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

/** json.dumps of a string (ensure_ascii). */
function pyJsonStr(s: string): string {
  let out = '"';
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    const ch = s[i];
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (c < 0x20 || c > 0x7e) out += `\\u${c.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}
const pyJsonVal = (v: unknown): string => (typeof v === 'string' ? pyJsonStr(v) : v === null || v === undefined ? 'null' : typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v));

/** _pat_fit_fingerprint (L46650): the first 16 hex of sha256 over json.dumps([(id, from, to), ...]): the Suggest's identity. */
export function patFitFingerprint(moves: readonly FitMove[]): string {
  const body = `[${moves.map((m) => `[${pyJsonVal(m.id)}, ${pyJsonVal(m.from)}, ${pyJsonVal(m.to)}]`).join(', ')}]`;
  return createHash('sha256').update(body, 'utf8').digest('hex').slice(0, 16);
}

/** PM_LABEL_NAMES (the band names a person reads). */
const PM_LABEL_NAMES: Readonly<Record<string, string>> = {
  UA: 'Unacceptable', BE: 'Below Expectation', ME: 'Meet Expectation', AE: 'Above Expectation', OU: 'Outstanding',
};
const label = (b: string): string => (Object.hasOwn(PM_LABEL_NAMES, b) ? PM_LABEL_NAMES[b] : b);
const num = (o: Readonly<Record<string, number>>, k: string): number => (Object.hasOwn(o, k) ? o[k] : 0);

/** _tb_round_fit_words (L109816): the agent's one message about the curve and the moves. */
export function roundFitWords(unit: string, curve: FitCurve, counts: Readonly<Record<string, number>>, fit: FitResult): string {
  let n = 0;
  for (const k of Object.keys(counts)) n += counts[k];
  const cols: readonly (readonly string[])[] = [['UA', 'BE'], ['ME'], ['AE', 'OU']];
  const exp = cols.map((bs) => { let s = 0; for (const b of bs) s += num(curve.dist, b); return pyRound((s * n) / 100.0); });
  const have = cols.map((bs) => { let s = 0; for (const b of bs) s += num(counts, b); return s; });
  const head = `On the ${curve.label} curve ${unit} expects about ${exp[0]} Low, ${exp[1]} Mid and ${exp[2]} High performers; you have ${have[0]}, ${have[1]} and ${have[2]}.`;
  const moves = fit.moves;
  if (!moves.length) return head + (pyTruthy(fit.within_after as never) ? ' That is already within the curve, so I have no moves to suggest.' : " I can't find a move that brings it closer; that part is your judgement.");
  const grp = new Map<string, { f: string; t: string; c: number }>();
  for (const m of moves) {
    const k = JSON.stringify([m.from, m.to]);
    const g = grp.get(k);
    if (g) g.c += 1; else grp.set(k, { f: m.from, t: m.to, c: 1 });
  }
  const order = (b: string): number => { const i = (PM_BAND_ORDER as readonly string[]).indexOf(b); return i >= 0 ? i : 9; };
  const sorted = [...grp.values()].sort((a, b) => (a.c !== b.c ? b.c - a.c : order(a.f) - order(b.f)));
  const bits = sorted.map((g) => `${g.c} ${g.c === 1 ? 'person' : 'people'} from ${label(g.f)} to ${label(g.t)}`);
  const joined = bits.length > 1 ? [bits.slice(0, -1).join(', '), bits[bits.length - 1]].join(' and ') : bits[0];
  const within = pyTruthy(fit.within_after as never);
  return `${head} I'd move ${joined}, those nearest the line first. They're marked on the box: Apply all, or move anyone yourself.${within ? '' : ' These bring it closer; the rest needs your judgement.'}`;
}

// ------------------------------------------------------------------------------------------------------------------- fit

export interface FitOut {
  ok: boolean; error: string | null;
  moves?: readonly FitMove[]; within_after?: unknown; unscored?: unknown; message?: unknown; fp?: string; unit?: string; company?: string;
  curve?: string; curve_key?: string; curve_pct?: unknown; count?: number; chat?: string; round_ids?: (number | string)[];
}

/** _tb_round_fit (L109782): the AI's suggested moves for one unit (a joined group's lead), or why not. */
export async function roundFit(d: Round2FitDeps, u: R2User, bg: string, company: string): Promise<FitOut> {
  const me = asActor(u);
  const [rows, members, lead, why] = await round2Actor(d.store, d.env, u, bg, company, false);
  if (why) return { ok: false, error: why };
  const off = await d.hooks.abilityOff(me, leaderTierAbility('bgceo', 'fit', null) as string);
  if (off) return { ok: false, error: off };
  let ctx: FitCtx;
  try { ctx = await d.hooks.resolveBgceo(me, 'bgceo', bg); } catch (e) {
    if (e instanceof HttpAbort) return { ok: false, error: "That business group's Talent Box isn't yours." };
    throw e;
  }
  const mem = members as string[];
  const pop = ctx.population.filter((p) => mem.includes(p.company || ''));
  if (!pop.length) return { ok: false, error: 'Nobody in that unit is in calibration this cycle.' };
  const periodId = ctx.period!.id;
  const j = calibJoin(await snap(d), periodId, bg, lead as string);
  const overalls = await d.hooks.finalOveralls(periodId, pop.map((p) => p.id));
  const c2: FitCtx = { ...ctx, population: pop, overalls, ...(j ? { join: j } : {}) };
  const fit = await d.hooks.fitMoves(me, 'bgceo', c2);
  const curve = await d.hooks.curveFor(c2);
  const fp = patFitFingerprint(fit.moves);
  const unit = roundLabel(await snap(d), bg, lead as string);
  const chat = roundFitWords(unit, curve, await d.hooks.bandDistribution(await d.hooks.assistRows('bgceo', c2)), fit);
  return {
    ok: true, error: null, moves: fit.moves, within_after: fit.within_after, unscored: fit.unscored, message: fit.message, fp, unit,
    company: lead as string, curve: curve.label, curve_key: curve.key, curve_pct: curve.pct, count: fit.moves.length, chat,
    round_ids: (rows ?? []).map((r) => r.id),
  };
}

// ------------------------------------------------------------------------------------------------------------------ apply

/** Python's OverflowError (int(float('inf'))): not one of the errors the Apply all loop catches, so it ends the request. */
export class OverflowError extends Error { override name = 'OverflowError'; }
/** int(x) as Python does it on a value from `json.loads` (the Mid-Year parser: a `PyFloat`, a `PyBigInt`, a `Map` for an object): bool 0/1, float truncated (NaN a ValueError, an infinity an OverflowError), str with sign / underscores / Python 3.11's Unicode digits / int()'s edge strip; anything else throws. */
export function pyIntLoose(v: unknown): number {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof PyBigInt) return v.v < BigInt(0) ? -Infinity : Infinity; // an exact huge int: it equals no real id
  if (typeof v === 'number' || v instanceof PyFloat) {
    const x = v instanceof PyFloat ? v.v : v;
    if (Number.isNaN(x)) throw new TypeError('int'); // ValueError
    if (!Number.isFinite(x)) throw new OverflowError('int');
    return Math.trunc(x);
  }
  if (typeof v === 'string') {
    const s = pyIntStrip(v);
    const n = pyIntDecimal(s);
    if (n === null) throw new TypeError('int');
    return n;
  }
  throw new TypeError('int');
}
const pyStrOr = (v: unknown, dflt: string): string => {
  if (!truthyJ(v)) return dflt;
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') return String(v);
  if (v instanceof PyFloat) return pyFloatRepr(v.v);
  if (v instanceof PyBigInt) return v.v.toString();
  return JSON.stringify(v instanceof Map ? Object.fromEntries(v) : v); // a list or dict: never a band code, so never held
};

export type MoveKey = readonly [number | string, string, string, string];

/**
 * _tb_fit_apply_core (L109862): apply the wanted moves the fit still holds, one person at a time (each commits itself, so an
 * uncaught error keeps the earlier ones). A person's two axes go in one call. Returns [applied, skipped, reasons].
 */
export async function fitApplyCore(d: Round2FitDeps, u: R2User, bg: string, now: readonly MoveKey[], wanted: unknown, adminView = false): Promise<[number, number, string[]]> {
  const me = asActor(u);
  const held = new Set(now.map((k) => JSON.stringify(k)));
  const per = new Map<number, Map<string, string>>();
  const order: number[] = [];
  let skipped = 0;
  const list = Array.isArray(wanted) ? wanted.slice(0, 300) : [];
  for (const m of list) {
    let key: [number, string, string, string];
    try {
      if (!(m instanceof Map)) throw new TypeError('get');
      const o = m as Map<string, unknown>;
      const ax = pyStrOr(o.get('axis'), 'perf');
      key = [pyIntLoose(o.has('id') ? o.get('id') : null), ax, pyStrOr(o.get('from'), ''), pyStrOr(o.get('to'), '')];
    } catch (e) { if (e instanceof OverflowError) throw e; skipped += 1; continue; }
    const got = per.get(key[0]);
    if (!held.has(JSON.stringify(key)) || (got !== undefined && got.has(key[1]))) { skipped += 1; continue; }
    if (!per.has(key[0])) order.push(key[0]);
    if (!got) per.set(key[0], new Map());
    per.get(key[0])!.set(key[1], key[3]);
  }
  let applied = 0;
  const whys: string[] = [];
  for (const sid of order) {
    const mv = per.get(sid)!;
    let ctx: unknown;
    try { ctx = await d.hooks.talentBoxResolve(me, 'bgceo', adminView, bg); } catch (e) {
      if (e instanceof HttpAbort) { skipped += mv.size; continue; }
      throw e;
    }
    const [ok, msg] = await d.hooks.talentBoxApply(me, 'bgceo', ctx, sid, mv.get('perf') || '', mv.get('pot') || '', '', true);
    if (ok) applied += mv.size;
    else { skipped += mv.size; if (!whys.includes(msg)) whys.push(msg); }
  }
  return [applied, skipped, whys];
}

export interface FitApplyOut { ok: boolean; error: string | null; applied: number; skipped: number; skipped_why?: string[] }

/** _tb_round_fit_apply (L109840): apply the wanted moves of a fresh Suggest; the audit row only when something applied. */
export async function roundFitApply(d: Round2FitDeps, u: R2User, bg: string, company: string, wanted: unknown): Promise<FitApplyOut> {
  const me = asActor(u);
  const [, , , why] = await round2Actor(d.store, d.env, u, bg, company, true);
  if (why) return { ok: false, error: why, applied: 0, skipped: 0 };
  const fit = await roundFit(d, u, bg, company);
  if (!fit.ok) return { ok: false, error: fit.error, applied: 0, skipped: 0 };
  const now: MoveKey[] = (fit.moves ?? []).map((m) => [m.id, 'perf', m.from, m.to] as const);
  const [applied, skipped, whys] = await fitApplyCore(d, u, bg, now, wanted, isSuper(u));
  if (applied) {
    await d.store.logActivity(me.id, 'tb_round_fit_apply', withSuperRemark(`${fit.unit}: Suggest with AI applied ${applied} move${applied === 1 ? '' : 's'}, ${skipped} skipped`, d.env.superRemark()));
    await d.store.commit();
  }
  return { ok: true, error: null, applied, skipped, skipped_why: whys.slice(0, 3) };
}

// ------------------------------------------------------------------------------------------------------------------- note

export interface R1Note { unit: string; label: string; n_moves: number; bg: string; dismiss_url: string; words: string }

/** _tb_r1_note (L110489): the BG CEO's one-time note that AI+ placed a unit on the curve before they opened it. */
export async function r1Note(d: Round2FitDeps, ctx: R2Ctx, bg: string, unit: string | null | undefined): Promise<R1Note | null> {
  if (!unit) return null;
  const p = await snap(d);
  const key = tbUnitKey({ calibJoin: (c: number, b: string, co: string) => calibJoin(p, c, b, co) } as unknown as TbPorts, ctx, unit);
  const r = await d.store.fitDoneAuto(ctx.period!.id, bg, key);
  if (!r || r.note_dismissed_at || !((r.applied || 0) > 0)) return null;
  const n = Math.trunc(r.applied as number);
  return {
    unit: key, label: buLabel(p, bg, key), n_moves: n, bg, dismiss_url: '/tb_r1_note_dismiss',
    words: `Its BU CEO didn't calibrate ${buLabel(p, bg, key)}, so AI+ placed it on the curve before you opened it: ${n} move${n === 1 ? '' : 's'}. Show moved lists them. Move anyone you need into a status with room; nothing is final until you lock.`,
  };
}

// ----------------------------------------------------------------------------------------------------- in-memory store

export interface FitTables extends WriteTables { tb_r1_fit_done: FitDoneRow[] }

export class MemoryRound2FitStore extends MemoryRound2WriteStore implements Round2FitStore {
  constructor(private readonly ft: FitTables, private readonly clock: () => string) { super(ft, clock); }
  async fitDoneAuto(periodId: number, bg: string, company: string): Promise<{ applied: number | null; note_dismissed_at: string | null } | null> {
    const r = this.ft.tb_r1_fit_done.find((x) => x.period_id === periodId && x.business_group === bg && x.company === company && x.auto === 1 && x.reverted_at === null);
    return r ? { applied: r.applied, note_dismissed_at: r.note_dismissed_at } : null;
  }
  async dismissFitNote(periodId: number, bg: string, company: string): Promise<void> {
    await this.begin(); // the UPDATE opens the implicit transaction
    for (const r of this.ft.tb_r1_fit_done) {
      if (r.period_id === periodId && r.business_group === bg && r.company === company && r.auto === 1 && r.reverted_at === null) r.note_dismissed_at = this.clock();
    }
  }
}
