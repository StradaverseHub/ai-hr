import { curveKeyForPct } from './source-rules';
import { talentCategory } from './yearend-talent-move-model';
import {
  ratioAllowance, ratioSettingsFor, tbRulesWords, TB_LIMIT_EXEMPT_TIERS, TB_RATIO_LOCK_TIERS, TB_RATIO_STATUSES,
  type TbResolved, type TbScopes,
} from './yearend-tbox-limits-model';

// Year-End slice 3a-ii: the Talent Box limits ENFORCEMENT (OneHR app.py @ cc994df2). Limits are OFF until the master switch is on and HARD when on;
// the super admin and the Executive Chairman are exempt (TB_LIMIT_EXEMPT_TIERS), only the BG CEO's box is gated (TB_RATIO_LOCK_TIERS). Pure: every
// read of the world (joins, PAT curves, special passes, locks, rows, the box's context) comes through `TbPorts`, in the order OneHR makes it.
// Returned shapes keep OneHR's snake_case keys, so the fixture held to OneHR's own Python compares byte for byte.

export const TB_R1_FIT_SMALL = 10; // app.py L20606
export const TALENT_PIP = 'PIP/Improvement';
export const TALENT_CATEGORY_ORDER: readonly string[] = [TALENT_PIP, 'Solid Core', 'Star', 'Super Star']; // L40877
/** PM_CURVE_LABELS (L40604), first element only: the curve's name on the box. */
export const PM_CURVE_NAMES: Readonly<Record<string, string>> = { negative: 'Negatively skewed', normal: 'Normal', positive: 'Positively skewed' };

/** Python's KeyError, so a missing curve is the same refusal to run as in OneHR. */
export class KeyError extends Error { override name = 'KeyError'; }
const keyMissing = (k: string): never => { throw new KeyError(k); }; // a Python dict index with no such key

export interface TbJoin { lead: string; members: string[]; curve_of?: string | null }
export interface TbCtx {
  business_group: string; period: { id: number } | null; cycle_id?: number | null; scope_label?: string; tier?: string | null;
}
export interface TbRow {
  user: { id: string; company: string | null }; perf_band: string | null; pot_band: string | null; category: string | null;
  offline?: boolean; uncounted?: boolean;
}
export interface TbAdmin { role?: string | null; admin_bg?: string | null }
export interface TbPorts {
  /** calib_join (the shim holds the guard: no cycle, group or unit = no join). */
  calibJoin(cycleId: number | null | undefined, bg: string, company: string): TbJoin | null;
  /** pm_curve_for(...)["key"]. */
  pmCurveKey(periodId: number, bg: string, company: string): string;
  /** curve_pass_for: the unit's special-pass rows ([] for a tier that holds none). */
  curvePass(tier: string, bg: string, unit: string): Record<string, unknown>[];
  /** _tb_bu_locks: the units the BG CEO already locked. */
  buLocks(periodId: number, bg: string): string[];
  /** The unit's short name: COMPANY_SHORT, else display_company, else the unit (_talent_box_bu_label, no request context). */
  buLabel(bg: string, company: string): string;
  /** _talent_box_resolve; null when OneHR aborts (HTTPException). */
  resolve(u: TbAdmin | null, tier: string, adminView: boolean, bg: string): TbCtx | null;
  /** talent_box_rows, then tb_counted_rows(..., "ratio"): the whole scope's counted rows. */
  countedRows(ctx: TbCtx): TbRow[];
}

export interface TbStatus {
  cat: string; n: number; target: number; min: number; max: number; pct: number; allow: number; state: string; word: string;
  need: number; over: number; fits: boolean; full: boolean;
}
export type TbMove = [number, string, string];
export interface TbEntry {
  unit: string; label: string; headcount: number; curve_key: string; curve: string; small: boolean; statuses: TbStatus[]; fits: boolean;
  moves: TbMove[]; guide: string; free: { cat: string; n: number }[]; source: string; source_label: string; allow_words: string;
  reason: string; offline_words?: string; curve_pass?: boolean;
}
type Counts = Record<string, number>;

const gated = (tier: string | null | undefined): boolean => !!tier && TB_RATIO_LOCK_TIERS.includes(tier) && !TB_LIMIT_EXEMPT_TIERS.includes(tier);

/** is_super (L11231): an admin with no business group. */
export function isSuper(u: TbAdmin | null | undefined): boolean { return !!(u && u.role === 'admin') && !u!.admin_bg; }

/** _tb_unit_key (L63074): the lead of the units calibrated together with `company`, else itself. */
export function tbUnitKey(p: TbPorts, ctx: TbCtx, company: string): string {
  if (!company) return company || '';
  const j = p.calibJoin(ctx.cycle_id || ctx.period!.id, ctx.business_group, company);
  return j ? j.lead : company;
}

/** _tb_follow_key (L41395): the unit key the "who follows the ratio" picker stores for a unit (the join lead, else itself). */
export function tbFollowKey(p: TbPorts, cid: number | null | undefined, bg: string, company: string): string {
  if (!company) return '';
  const j = p.calibJoin(cid, bg, company);
  return j ? j.lead : company;
}

/** tb_unit_fn (L41378): row -> the Talent Box unit it counts in. */
export function tbUnitFn(p: TbPorts, ctx: TbCtx, tier: string): (r: TbRow) => string {
  if (tier === 'group') return () => '';
  if (tier === 'bgceo') {
    const memo = new Map<string, string>();
    return (r) => {
      const co = r.user.company || '';
      if (!memo.has(co)) memo.set(co, tbUnitKey(p, ctx, co));
      return memo.get(co)!;
    };
  }
  return (r) => r.user.company || '';
}

/** tb_unit_label (L41404). */
export function tbUnitLabel(p: TbPorts, ctx: TbCtx, tier: string, unit: string): string {
  if (tier === 'group') return ctx.scope_label as string;
  return p.buLabel(ctx.business_group, unit) || unit || 'this business unit';
}

/** _tb_unit_curve_key (L41411): the PAT curve a unit follows (a group, or a unit with none entered, is the normal curve). */
export function tbUnitCurveKey(p: TbPorts, tier: string, ctx: TbCtx, unit: string): string {
  if (tier === 'group') return curveKeyForPct(null);
  const bg = ctx.business_group;
  const pid = ctx.period!.id;
  if (tier === 'bgceo' && unit) {
    const j = p.calibJoin(ctx.cycle_id || pid, bg, unit);
    if (j) {
      const follow = j.curve_of && j.members.includes(j.curve_of) ? j.curve_of : j.lead;
      return p.pmCurveKey(pid, bg, follow);
    }
  }
  return p.pmCurveKey(pid, bg, unit);
}

/** _tb_ratio_target (L41425): headcount x pct / 100 to a whole person, half up, in exact decimal arithmetic. */
export function tbRatioTarget(headcount: number, pct: number): number {
  let s = String(pct);
  if (/e/i.test(s)) s = pct.toFixed(12);
  const [whole, frac = ''] = s.split('.');
  const num = BigInt(whole + frac);
  const big = (n: number): bigint => BigInt(n); // no 1n literals: the repo targets ES2017
  let den = big(100);
  for (let i = 0; i < frac.length; i++) den *= big(10);
  const hc = BigInt(Math.trunc(headcount));
  const two = big(2);
  return Number((two * hc * num + den) / (two * den));
}

/** tb_ratio_status (L41430). */
export function tbRatioStatus(cat: string, n: number, headcount: number, pct: number, allow: number, small = false): TbStatus {
  let tg = tbRatioTarget(headcount, pct);
  if (!small && (cat === 'Star' || cat === 'Super Star') && headcount >= TB_R1_FIT_SMALL) tg = Math.max(tg, 1);
  const lo = small ? 0 : Math.max(0, tg - allow);
  const hi = tg + allow;
  const need = Math.max(0, lo - n);
  const over = Math.max(0, n - hi);
  let state: string, word: string;
  if (need) { state = 'under'; word = `${need} short`; }
  else if (over) { state = 'over'; word = `${over} over`; }
  else if (n === hi) { state = 'full'; word = 'Full'; }
  else if (n === hi - 1) { state = 'near'; word = '1 left'; }
  else if (n === lo && lo > 0) { state = 'atmin'; word = 'At minimum'; }
  else { state = 'ok'; word = 'On curve'; }
  return { cat, n, target: tg, min: lo, max: hi, pct, allow, state, word, need, over, fits: !(need || over), full: n >= hi };
}

/** _tb_ratio_moves (L41457): the fewest moves that bring every checked status inside its range, nearest status first. */
export function tbRatioMoves(sts: Record<string, TbStatus>, counts: Counts): TbMove[] {
  const order = TALENT_CATEGORY_ORDER;
  const cnt: Counts = { ...counts };
  const need: Counts = {};
  const over: Counts = {};
  for (const [c, s] of Object.entries(sts)) { if (s.need) need[c] = s.need; if (s.over) over[c] = s.over; }
  const moves: TbMove[] = [];
  const near = (c: string, pool: string[]): string[] =>
    [...pool].sort((a, b) => Math.abs(order.indexOf(a) - order.indexOf(c)) - Math.abs(order.indexOf(b) - order.indexOf(c)) || order.indexOf(a) - order.indexOf(b));
  const mv = (k: number, a: string, b: string): void => { moves.push([k, a, b]); cnt[a] = (cnt[a] ?? 0) - k; cnt[b] = (cnt[b] ?? 0) + k; };
  for (const c of order) {
    for (const o of near(c, Object.keys(over).filter((x) => over[x]))) {
      if (need[c]) { const k = Math.min(need[c], over[o]); mv(k, o, c); need[c] -= k; over[o] -= k; }
    }
  }
  for (const c of order) {
    for (const o of near(c, order.filter((x) => x !== c))) {
      if (!need[c]) break;
      const room = (cnt[o] ?? 0) - (o in sts ? sts[o].min : 0);
      if (room > 0) { const k = Math.min(need[c], room); mv(k, o, c); need[c] -= k; }
    }
  }
  for (const c of order) {
    for (const o of near(c, order.filter((x) => x !== c))) {
      if (!over[c]) break;
      const room = o in sts ? sts[o].max - (cnt[o] ?? 0) : over[c];
      if (room > 0) { const k = Math.min(over[c], room); mv(k, c, o); over[c] -= k; }
    }
  }
  const merged: TbMove[] = [];
  for (const [k, a, b] of moves) {
    const hit = merged.find((m) => m[1] === a && m[2] === b);
    if (hit) hit[0] += k; else merged.push([k, a, b]);
  }
  return merged;
}

/** _tb_ratio_unit (L41509): [statuses, moves, free]; an unticked status (and, in a small unit, all but Star and Super Star) is a count only. */
export function tbRatioUnit(catsN: Counts, headcount: number, curveKey: string, lim: TbResolved): [Record<string, TbStatus>, TbMove[], { cat: string; n: number }[]] {
  const small = headcount < TB_R1_FIT_SMALL;
  const sts: Record<string, TbStatus> = {};
  const free: { cat: string; n: number }[] = [];
  for (const [k, cat] of TB_RATIO_STATUSES) {
    if (!lim.ticks[k] || (small && cat !== 'Star' && cat !== 'Super Star')) { free.push({ cat, n: catsN[cat] ?? 0 }); continue; }
    sts[cat] = tbRatioStatus(cat, catsN[cat] ?? 0, headcount, (lim.pct[curveKey] ?? keyMissing(curveKey))[k], ratioAllowance(headcount, k, lim), small);
  }
  return [sts, tbRatioMoves(sts, catsN), free];
}

/** tb_ratio_moves_words (L41525). */
export function tbRatioMovesWords(moves: readonly TbMove[]): string { return moves.map(([k, a, b]) => `Move ${k} from ${a} to ${b}.`).join(' '); }

/** tb_ratio_reason (L41530): what is off and the moves that fix it, or "". */
export function tbRatioReason(e: Pick<TbEntry, 'statuses' | 'moves'>): string {
  const bad = e.statuses.filter((s) => !s.fits);
  if (!bad.length) return '';
  const offs = bad.map((s) => (s.need ? `${s.cat} needs ${s.need} more` : `${s.cat} is ${s.over} over`));
  const what = offs.length === 1 ? offs[0] : `${offs.slice(0, -1).join(', ')} and ${offs[offs.length - 1]}`;
  const how = e.moves.map(([k, a, b]) => `move ${k} from ${a} to ${b}`).join('; ');
  return how ? `${what}. ${how.slice(0, 1).toUpperCase() + how.slice(1)}, then lock.` : `${what}. Move people until each fits, then lock.`;
}

/** _tb_ratio_entry (L41631). */
export function tbRatioEntry(unit: string, label: string, catsN: Counts, headcount: number, key: string, lim: TbResolved): TbEntry {
  const [sts, moves, free] = tbRatioUnit(catsN, headcount, key, lim);
  if (!(key in PM_CURVE_NAMES)) throw new KeyError(key);
  const statuses = TALENT_CATEGORY_ORDER.filter((c) => c in sts).map((c) => sts[c]);
  const e: TbEntry = {
    unit, label, headcount, curve_key: key, curve: PM_CURVE_NAMES[key], small: headcount < TB_R1_FIT_SMALL, statuses,
    fits: Object.values(sts).every((s) => s.fits), moves, guide: tbRatioMovesWords(moves), free, source: lim.source,
    source_label: lim.source_label, allow_words: lim.rules && lim.rules.length ? tbRulesWords(lim.rules) : '', reason: '',
  };
  e.reason = tbRatioReason(e);
  return e;
}

/** tb_offline_ratio_words: what a unit's ratio says about its offline people (they stay), or "". */
export function tbOfflineRatioWords(e: Pick<TbEntry, 'statuses'>, rows: readonly TbRow[]): string {
  const off: Counts = {};
  for (const r of rows) if (r.offline) off[r.category as string] = (off[r.category as string] ?? 0) + 1;
  if (!Object.keys(off).length) return '';
  const bits: string[] = [];
  const alone: string[] = [];
  for (const st of e.statuses ?? []) {
    const nOff = off[st.cat] ?? 0;
    if (st.fits || !nOff || !st.over) continue;
    bits.push(`${nOff} in ${st.cat} rated offline by Group People: they stay`);
    if (st.max !== null && st.max !== undefined && nOff > st.max) alone.push(st.cat);
  }
  let w = bits.length ? `(${bits.join('; ')})` : '';
  if (alone.length) w += `${w ? ' ' : ''}Group People's offline results alone put ${alone.join(' and ')} over the ratio: ask Group People.`;
  return w;
}

/** tb_ratio_check (L41543): THE ONE CHECK of the ratio, {unit: entry}; {} off the gated tier or with the master switch off. */
export function tbRatioCheck(p: TbPorts, sc: TbScopes, ctx: TbCtx, rows: readonly TbRow[], tier?: string | null): Record<string, TbEntry> {
  const t = tier || ctx.tier;
  if (!gated(t)) return {};
  if (!sc.master) return {};
  const unitOf = tbUnitFn(p, ctx, t as string);
  const by = new Map<string, TbRow[]>();
  for (const r of rows) {
    if (r.perf_band && r.pot_band) {
      const u = unitOf(r);
      if (!by.has(u)) by.set(u, []);
      by.get(u)!.push(r);
    }
  }
  const out: Record<string, TbEntry> = {};
  for (const [unit, rs] of by) {
    const lim = ratioSettingsFor(sc, ctx.business_group, unit);
    if (!lim.on) continue;
    const key = tbUnitCurveKey(p, t as string, ctx, unit);
    const catsN: Counts = {};
    for (const r of rs) catsN[r.category as string] = (catsN[r.category as string] ?? 0) + 1;
    const e = tbRatioEntry(unit, tbUnitLabel(p, ctx, t as string, unit), catsN, rs.length, key, lim);
    out[unit] = e;
    const ow = tbOfflineRatioWords(e, rs);
    if (ow) {
      e.offline_words = ow;
      e.guide = [e.guide, ow].filter(Boolean).join(' ');
      e.reason = [e.reason, ow].filter(Boolean).join(' ');
    }
    e.curve_pass = !!(!e.fits && p.curvePass(t as string, ctx.business_group, unit).length);
  }
  return out;
}

/** tb_status_full (L41600): {cat, n, max} when `cat` is at or past its maximum in the unit, else null. */
export function tbStatusFull(cat: string, catsN: Counts, headcount: number, curveKey: string, lim: TbResolved | null): { cat: string; n: number; max: number } | null {
  if (!lim || !lim.on || headcount <= 0) return null;
  const st = tbRatioUnit(catsN, headcount, curveKey, lim)[0][cat];
  if (!st || st.n < st.max) return null;
  return { cat, n: st.n, max: st.max };
}

/** tb_status_full_words. */
export function tbStatusFullWords(full: { cat: string; max: number }): string { return `${full.cat} is full (max ${full.max}). Move someone out first.`; }

/** curve_pass_ratio_words (L12146): "Super Star 6 over, PIP 1 short". */
export function curvePassRatioWords(entry: Pick<TbEntry, 'statuses'> | null | undefined): string {
  return (entry?.statuses ?? []).filter((s) => !s.fits).map((s) => `${s.cat} ${s.word}`).join(', ');
}

/** tb_limit_lock_refusal (L41644): why a unit can't be locked (off its ratio, no override), or "". `lifted` gets the special-pass rows. */
export function tbLimitLockRefusal(p: TbPorts, sc: TbScopes, tier: string, ctx: TbCtx, units?: string[] | null, lifted?: Record<string, unknown>[] | null): string {
  if (!gated(tier)) return '';
  const st = tbRatioCheck(p, sc, ctx, p.countedRows(ctx), tier);
  let list = units;
  if (list === undefined || list === null) {
    const done = new Set(ctx.period ? p.buLocks(ctx.period.id, ctx.business_group) : []);
    list = Object.keys(st).sort().filter((u) => !done.has(u));
  }
  const bad: TbEntry[] = [];
  for (const u of list) {
    if (st[u] && !st[u].fits) {
      const ps = p.curvePass(tier, ctx.business_group, u);
      if (ps.length) {
        if (lifted) { const w = `${st[u].label}: ${curvePassRatioWords(st[u])}`; lifted.push(...ps.map((x) => ({ ...x, _off: w }))); }
      } else bad.push(st[u]);
    }
  }
  if (!bad.length) return '';
  const e = bad[0];
  const offs = e.statuses.filter((s) => !s.fits).map((s) => `${s.cat} ${s.n} (target ${s.target} ±${s.allow})`).join(', ');
  let msg = `${e.label} can't be locked yet: off its talent status ratio, ${offs}. ${e.guide || 'Move people until each status fits.'} Then lock.`;
  if (bad.length > 1) msg += bad.length === 2 ? ' 1 more unit is off its ratio too.' : ` ${bad.length - 1} more units are off their ratios too.`;
  return msg;
}

/** tb_ratio_bg_lock_refusal (L41679): the same refusal for a route with no Talent Box context of its own (builds the BG CEO's box for `bg`). */
export function tbRatioBgLockRefusal(p: TbPorts, sc: TbScopes, u: TbAdmin | null, bg: string, lifted?: Record<string, unknown>[] | null): string {
  if (!TB_RATIO_LOCK_TIERS.includes('bgceo') || !sc.master) return '';
  const ctx = p.resolve(u, 'bgceo', true, bg);
  if (!ctx) return '';
  return tbLimit(p, sc, ctx, lifted);
}
function tbLimit(p: TbPorts, sc: TbScopes, ctx: TbCtx, lifted?: Record<string, unknown>[] | null): string {
  return tbLimitLockRefusal(p, sc, 'bgceo', ctx, undefined, lifted);
}

/** _tb_full_axis_refusal (L41694): the full-status rule for the BG CEO's older one-axis writers; the super admin is exempt. */
export function tbFullAxisRefusal(p: TbPorts, sc: TbScopes, u: TbAdmin | null, bg: string, subjectId: string | null | undefined, perf?: string | null, pot?: string | null): string {
  if (isSuper(u) || !subjectId || !(perf || pot)) return '';
  const ctx = p.resolve(u, 'bgceo', false, bg);
  if (!ctx) return '';
  return tbRatioMoveRefusal(p, sc, ctx, 'bgceo', p.countedRows(ctx), subjectId, perf, pot);
}

/** tb_ratio_move_refusal (L41708): a move INTO a status already at its maximum is refused; a move within a status, or out of one, never. */
export function tbRatioMoveRefusal(p: TbPorts, sc: TbScopes, ctx: TbCtx, tier: string, rows: readonly TbRow[], subjectId: string, newPerf?: string | null, newPot?: string | null): string {
  if (!gated(tier)) return '';
  const row = rows.find((r) => r.user.id === subjectId);
  if (!row) return '';
  const perf = newPerf || row.perf_band;
  const pot = newPot || row.pot_band;
  const cat = talentCategory(perf, pot);
  if (!cat || (cat === row.category && row.perf_band && row.pot_band)) return '';
  if (!sc.master) return '';
  const unitOf = tbUnitFn(p, ctx, tier);
  const unit = unitOf(row);
  const rs = rows.filter((r) => unitOf(r) === unit && r.perf_band && r.pot_band);
  const catsN: Counts = {};
  for (const r of rs) catsN[r.category as string] = (catsN[r.category as string] ?? 0) + 1;
  const full = tbStatusFull(cat, catsN, rs.length, tbUnitCurveKey(p, tier, ctx, unit), ratioSettingsFor(sc, ctx.business_group, unit));
  return full ? tbStatusFullWords(full) : '';
}
