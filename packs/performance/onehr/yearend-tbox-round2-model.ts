/**
 * Year-End slice 3b-1: Talent Box Round 2 state and gates (OneHR app.py @ cc994df2).
 *
 * Round 2 is the second pass over a calibrated unit: after the BG CEO locks Round 1 and the actual PAT is in, the unit's
 * `tb_rounds` row says who may still move people (the BG CEO until the lock-by day, then Group People), whether the unit is
 * waiting, open, due or locked, and who may move whom. Everything here is pure: the caller supplies the rows through
 * `R2Ports` (one snapshot per request), nothing reads a database or the clock by itself.
 *
 * Not in 3b-1: `_tb_r2_curve_dict` / `_tb_r2_as_round1` (3b-3), `_tb_round_seated` and the writers (3b-2).
 *
 * Python exceptions the oracle records (`ValueError` from `.index()` on an unknown column) are reproduced as a local class so
 * the parity harness can compare them; nothing here catches them.
 */
import { isSuper, tbUnitKey, type TbAdmin, type TbCtx, type TbJoin, type TbPorts } from './yearend-tbox-enforce-model';

export { isSuper };

/** Python's ValueError: `list.index()` on a value that is not in the list (`_tb_r2_moves_since_round1`). */
export class ValueError extends Error { override name = 'ValueError'; }

// ---------------------------------------------------------------------------------------------------------------- types

/** A `tb_rounds` row (all 23 columns; unset ones are null). */
export interface R2Row {
  id: number; period_id: number; cycle_id: number | null; business_group: string; company: string;
  forecast_pct: number | null; actual_pct: number | null; curve_before: string | null; curve_after: string | null;
  r1_taken_at: string | null; actual_set_at: string | null; actual_set_by: number | string | null; actual_remark: string | null;
  mode: string | null; opened_at: string | null; opened_by: number | string | null; remark: string | null; due_at: string | null;
  cleared_bg_lock: number | null; emailed_at: string | null; reminded_at: string | null; locked_at: string | null; locked_by: number | string | null;
}
/** A `calib_unit_joins` row. */
export interface JoinRow { cycle_id: number; business_group: string; company: string; lead: string; curve_of: string | null }
export interface R2Join { lead: string; members: string[]; label: string; curve_of: string }
export interface R2Group { lead: string; members: string[]; follow: string; join: R2Join | null }
export type R2State = 'none' | 'locked' | 'open' | 'due' | 'same' | 'waiting';
export type R2Open = R2Row & { state: R2State };
export type R2Gate = R2Open & { super_ok: boolean };
export interface R2User extends TbAdmin { id?: number | string; bgceo_bg?: string | null }
export interface R2Person { id: number | string; company?: string | null; business_group?: string | null }
export interface R2Session { locked_at?: string | null }
export interface R2Ctx extends TbCtx {
  scope_key?: unknown; population: readonly R2Person[]; pm_session?: R2Session | null; pot_session?: R2Session | null;
}

/**
 * What the model reads. The service fills these from ONE batched read per population; the model never loops a query.
 * `rounds(pid)` come back ordered by (business_group, company), the order SQLite's UNIQUE(period_id, business_group, company)
 * index gives (`_tb_round_bgceo_lock_refusal` returns the first match).
 */
export interface R2Ports {
  nowMyt(): string;                                   // _now_myt
  hasRequestContext?(): boolean;                      // flask has_request_context (absent = true): a joined unit's label reads only inside a request
  joinRows(): readonly JoinRow[];                     // calib_unit_joins
  rounds(pid: number): readonly R2Row[];              // tb_rounds of the period
  roundById(id: number): R2Row | null;                // tb_rounds WHERE id = ?
  cycleRounds(id: number): readonly R2Row[];          // tb_rounds with period_id = id OR cycle_id = id
  lockCompanies(pid: number, bg: string): readonly string[]; // talent_box_bu_locks companies of (period, bg), '' included
  released(ids: readonly (number | string)[], cycleIds: readonly number[]): boolean; // leader / result / talent releases
  activeCycleId(): number;
  companyShort(company: string): string | null;
  displayBg(bg: string): string;
  displayCompany(bg: string, company: string): string;
  orgMap(): Readonly<Record<string, readonly string[]>>;
  activePeriod(): { id: number } | null;
  resolve(u: R2User | null, bg: string): R2Ctx | null; // _talent_box_resolve; null = HTTPException
  superRemark(): string | null;                       // _super_remark_now
}

// ------------------------------------------------------------------------------------------------------------ time helpers

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HOUR = 3600_000;
const pad2 = (n: number): string => String(n).padStart(2, '0');

/** `datetime.strptime` for "%Y-%m-%d[ %H:%M[:%S]]": 4-digit year, 1-2 digit rest, range checked; epoch ms (naive UTC) or null. */
function strptime(s: string, withTime: 'sec' | 'min' | 'none'): number | null {
  const re = withTime === 'sec' ? /^(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{1,2}):(\d{1,2})$/
    : withTime === 'min' ? /^(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{1,2})$/ : /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
  const m = re.exec(s);
  if (!m) return null;
  const [y, mo, d, h, mi, se] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0', m[6] ?? '0'].map(Number);
  if (y < 1 || h > 23 || mi > 59 || se > 59) return null;
  const t = Date.UTC(y, mo - 1, d, h, mi, se);
  const u = new Date(t);
  return u.getUTCFullYear() === y && u.getUTCMonth() === mo - 1 && u.getUTCDate() === d ? t : null;
}
const fmtMin = (t: number): string => {
  const u = new Date(t);
  return `${u.getUTCFullYear()}-${pad2(u.getUTCMonth() + 1)}-${pad2(u.getUTCDate())} ${pad2(u.getUTCHours())}:${pad2(u.getUTCMinutes())}`;
};
const norm = (raw: unknown): string => String(raw).trim().replace(/T/g, ' ');

/** _myt (app.py L9068): a stored UTC time shown in Malaysia (+8h) as "YYYY-MM-DD HH:MM"; anything unparseable passes through. */
export function myt<T>(ts: T): T | string {
  if (!ts) return ts;
  const s = norm(ts);
  for (const k of ['sec', 'min'] as const) {
    const t = strptime(s, k);
    if (t !== null) return fmtMin(t + 8 * HOUR);
  }
  return ts;
}

/** _parse_when (L18488): "YYYY-MM-DD[ HH:MM[:SS]]" (a "T" works too) as epoch ms, else null. A date alone is 00:00. */
export function parseWhen(raw: unknown): number | null {
  if (!raw) return null;
  const s = norm(raw);
  for (const k of ['sec', 'min', 'none'] as const) {
    const t = strptime(s, k);
    if (t !== null) return t;
  }
  return null;
}

/** _utc_now (L17915): `_now_myt() - 8h`, as epoch ms. */
export function utcNow(p: Pick<R2Ports, 'nowMyt'>): number { return (parseWhen(p.nowMyt()) as number) - 8 * HOUR; }

/** _today_myt (L18473): `_now_myt().date()` as "YYYY-MM-DD". */
export function todayMyt(p: Pick<R2Ports, 'nowMyt'>): string { return fmtMin(parseWhen(p.nowMyt()) as number).slice(0, 10); }

/** _late_when (L137341): "5 Dec 2026, 09:00" (the day is not zero padded), "" when it does not parse. */
export function lateWhen(raw: unknown): string {
  const t = parseWhen(raw);
  if (t === null) return '';
  const u = new Date(t);
  return `${u.getUTCDate()} ${MONTHS[u.getUTCMonth()]} ${u.getUTCFullYear()}, ${pad2(u.getUTCHours())}:${pad2(u.getUTCMinutes())}`;
}
/** _late_disp (L137347): a stored UTC time in MYT, in words. */
export function lateDisp(u: unknown): string { return lateWhen(myt(u)); }

/** `.split(",")[0]` of `_late_disp`: the day part ("5 Dec 2026"). */
const dueDay = (raw: unknown): string => lateDisp(raw).split(',')[0];

/** `date.fromisoformat` (Python 3.15 accepts "YYYY-MM-DD" and "YYYYMMDD"): [y, m, d] or null. */
export function isoDate(s: string): [number, number, number] | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(s);
  if (!m || (s.includes('-') && s.length !== 10)) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1) return null;
  const u = new Date(Date.UTC(y, mo - 1, d));
  return u.getUTCFullYear() === y && u.getUTCMonth() === mo - 1 && u.getUTCDate() === d ? [y, mo, d] : null;
}
const isoStr = (u: Date): string => `${String(u.getUTCFullYear()).padStart(4, '0')}-${pad2(u.getUTCMonth() + 1)}-${pad2(u.getUTCDate())}`;
const dayName = (u: Date): string => DAYS[(u.getUTCDay() + 6) % 7];

// ---------------------------------------------------------------------------------------------------------- calib joins

/** _join_label (L11440): "A", "A and B", "A, B and C" (company display names). */
export function joinLabel(p: Pick<R2Ports, 'displayCompany'>, bg: string, members: readonly string[]): string {
  const names = members.map((m) => p.displayCompany(bg, m) || m);
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * calib_join (L11415) over `calib_unit_joins` rows: the lead, members (lead first), label and the curve-follow of the units
 * calibrated together with `company` in a cycle; null when it is not joined (or any argument is blank).
 */
export function calibJoin(p: Pick<R2Ports, 'joinRows' | 'displayCompany'>, cid: number, bg: string, company: string): R2Join | null {
  if (!(cid && bg && company)) return null;
  const rows = p.joinRows().filter((r) => r.cycle_id === cid && r.business_group === bg);
  const r = rows.find((x) => x.company === company);
  if (!r) return null;
  const mine = rows.filter((x) => x.lead === r.lead).sort((a, b) => (a.company < b.company ? -1 : a.company > b.company ? 1 : 0));
  const mem = [r.lead, ...mine.map((x) => x.company).filter((m) => m !== r.lead)];
  if (mem.length > 1) {
    const cof = mine.map((x) => x.curve_of).find((c) => !!c) ?? null;
    return { lead: r.lead, members: mem, label: joinLabel(p, bg, mem), curve_of: cof && mem.includes(cof) ? cof : r.lead };
  }
  return null;
}

/** `_tb_unit_key` needs only `calibJoin` of the enforce ports: hand it exactly that. */
const tp = (p: R2Ports): TbPorts => ({ calibJoin: (c: number, b: string, co: string): TbJoin | null => calibJoin(p, c, b, co) }) as unknown as TbPorts;
const unitKey = (p: R2Ports, ctx: R2Ctx, co: string): string => tbUnitKey(tp(p), ctx, co);

/** _tb_unit_members (L63082): the units calibrated with `key`, else just it. */
export function unitMembers(p: R2Ports, ctx: R2Ctx, key: string): string[] {
  const j = calibJoin(p, ctx.cycle_id || ctx.period!.id, ctx.business_group, key);
  return j ? j.members : [key];
}

/** _talent_box_bu_label (L63197): a unit's short name; a joined unit's lead reads "A, B and C". */
export function buLabel(p: R2Ports, bg: string, company: string): string {
  const short = (m: string): string => p.companyShort(m) || p.displayCompany(bg, m) || m;
  if (company && (p.hasRequestContext?.() ?? true)) {
    const j = calibJoin(p, p.activeCycleId(), bg, company);
    if (j && j.lead === company) {
      return [j.members.slice(0, -1).map(short).join(', '), short(j.members[j.members.length - 1])].join(' and ');
    }
  }
  return p.companyShort(company) || p.displayCompany(bg, company) || company;
}

/** _tb_round_label (L109178): the unit's label, falling back to the lead itself. */
export function roundLabel(p: R2Ports, bg: string, lead: string): string { return buLabel(p, bg, lead) || lead; }

// ------------------------------------------------------------------------------------------------------- round rows

/** _tb_round_row (L109108): one unit's Round 2 row for a period, or null. */
export function roundRow(p: R2Ports, pid: number, bg: string, company: string): R2Row | null {
  if (!company) return null;
  return p.rounds(pid).find((r) => r.business_group === bg && r.company === company) ?? null;
}

/**
 * _tb_round_state (L109116): none (no row or no actual PAT yet) / locked / open or due (a mode is set; 'due' only for a
 * BG CEO round past its lock-by time) / same (curves agree: no Round 2 needed) / waiting (curves differ, nobody opened it).
 */
export function roundState(p: Pick<R2Ports, 'nowMyt'>, row: R2Row | null): R2State {
  if (!row || row.actual_pct === null) return 'none';
  if (row.locked_at) return 'locked';
  if (row.mode) {
    const due = row.due_at ? parseWhen(row.due_at) : null;
    return row.mode === 'bgceo' && due !== null && due < utcNow(p) ? 'due' : 'open';
  }
  return (row.curve_before || 'normal') === (row.curve_after || 'normal') ? 'same' : 'waiting';
}

/** _tb_round_unit_open (L109130): is a Round 2 open (mode set, not locked) for this unit in this cycle / period id. */
export function roundUnitOpen(p: R2Ports, cycleId: number, bg: string, company: string): boolean {
  if (!(cycleId && bg && company)) return false;
  return p.cycleRounds(cycleId).some((r) => r.business_group === bg && r.company === company && r.mode !== null && r.locked_at === null);
}

/** _tb_round_open_units (L109138): the open Round 2 rows of a business group by company, each with its state. */
export function roundOpenUnits(p: R2Ports, pid: number, bg: string): Record<string, R2Open> {
  const out: Record<string, R2Open> = {};
  for (const r of p.rounds(pid)) {
    if (r.business_group === bg && r.mode !== null && r.locked_at === null) out[r.company] = { ...r, state: roundState(p, r) };
  }
  return out;
}

/** `int(raw_id)` of _tb_round_remark_of (L109150): a number is truncated, a numeric string parsed, anything else is null. */
export function remarkRoundId(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.trunc(raw) : null;
  if (typeof raw === 'string' && /^\s*[+-]?\d+\s*$/.test(raw)) return parseInt(raw, 10);
  return null;
}

/** _tb_round_remark_of (L109150): the remark of an OPEN round (`int(raw)` first), else null. */
export function roundRemarkOf(p: R2Ports, raw: unknown): string | null {
  const rid = remarkRoundId(raw);
  if (rid === null) return null;
  const r = p.roundById(rid);
  return r && r.mode !== null && r.locked_at === null ? r.remark : null;
}

/** _tb_round_group (L109160): the units of a joined group (lead, members, the unit whose curve they follow). */
export function roundGroup(p: R2Ports, cid: number, bg: string, company: string): R2Group {
  const j = calibJoin(p, cid, bg, company);
  if (!j) return { lead: company, members: [company], follow: company, join: null };
  return { lead: j.lead, members: [...j.members], follow: j.members.includes(j.curve_of) ? j.curve_of : j.lead, join: j };
}

/** _tb_round_rows_of (L109170): the Round 2 rows of the group's units, in member order, skipping a unit with none. */
export function roundRowsOf(p: R2Ports, pid: number, bg: string, members: readonly string[]): R2Row[] {
  const have = new Map(p.rounds(pid).filter((r) => r.business_group === bg).map((r) => [r.company, r] as const));
  return members.filter((m) => have.has(m)).map((m) => have.get(m) as R2Row);
}

/** _tb_round_ctx (L109182): the BG CEO's calibration context for a group, or (null, why) when nobody there is in calibration. */
export function roundCtx(p: R2Ports, me: R2User | null, bg: string): [R2Ctx | null, string | null] {
  const ctx = p.resolve(me, bg);
  if (ctx) return [ctx, null];
  return [null, `Nobody in ${p.displayBg(bg) || bg} is in calibration this cycle.`];
}

/** _tb_round_locked (L109192): every unit of the group has its Round 1 lock, or both sessions are locked. */
export function roundLocked(p: R2Ports, ctx: R2Ctx, members: readonly string[]): boolean {
  const locks = new Set(p.lockCompanies(ctx.period!.id, ctx.business_group).filter((c) => c !== ''));
  if (members.every((m) => locks.has(m))) return true;
  return !!(ctx.pm_session && ctx.pm_session.locked_at && ctx.pot_session && ctx.pot_session.locked_at);
}

/** _tb_round_released (L109202): has any person of these units had results released (leader, result or talent release). */
export function roundReleased(p: R2Ports, ctx: R2Ctx, members: readonly string[]): boolean {
  const ids = ctx.population.filter((x) => members.includes(x.company || '')).map((x) => x.id);
  if (!ids.length) return false;
  return p.released(ids, [ctx.period!.id, ctx.cycle_id as number]);
}

/**
 * _tb_round_release_hold (L109216): the units whose Round 2 is still waiting, open or due among these people, as labels, so a
 * release can say who it holds. The unit's group is read with the PERIOD id as the cycle id (as OneHR does).
 */
export function releaseHold(p: R2Ports, periodId: number, subs: readonly { business_group: string; company?: string | null }[]): string[] {
  const held = new Set<string>();
  for (const r of p.rounds(periodId)) if (['waiting', 'open', 'due'].includes(roundState(p, r))) held.add(`${r.business_group}\u0000${r.company}`);
  if (!held.size) return [];
  const out = new Set<string>();
  for (const s of subs) {
    const bg = s.business_group, co = s.company || '';
    if (held.has(`${bg}\u0000${co}`)) out.add(roundLabel(p, bg, roundGroup(p, periodId, bg, co).lead));
  }
  return [...out].sort();
}

/** _tb_round_open_note (L109233): "Round 2 is open for A, B." (the BG CEO's open units only, unless super). */
export function openNote(p: R2Ports, u: R2User | null, ctx: R2Ctx): string {
  const sup = isSuper(u);
  const names = new Set(Object.values(roundOpenUnits(p, ctx.period!.id, ctx.business_group))
    .filter((r) => sup || r.mode === 'bgceo').map((r) => roundLabel(p, ctx.business_group, unitKey(p, ctx, r.company))));
  return names.size ? `Round 2 is open for ${[...names].sort().join(', ')}.` : '';
}

// -------------------------------------------------------------------------------------------------------- the gates

/** _tb_r1_super_move_refusal (L109242): why Group People cannot move this person on Round 1, or null. */
export function r1SuperMoveRefusal(p: R2Ports, u: R2User | null, ctx: R2Ctx, company: string | null | undefined, behalf = false): string | null {
  if (!isSuper(u)) return 'Only the super admin can move people on Round 1.';
  if (!company) return 'That person has no business unit.';
  const pid = ctx.period!.id, bg = ctx.business_group;
  const members = roundGroup(p, ctx.cycle_id || pid, bg, company).members;
  if (!behalf && !roundLocked(p, ctx, members)) return 'The BG CEO is still placing this unit: Group People can move people once it is locked.';
  const rr = roundRowsOf(p, pid, bg, members);
  if (rr.some((r) => r.locked_at)) return "This unit's Round 2 is locked, so its bands can't be moved.";
  if (rr.some((r) => r.actual_pct !== null)) return 'Round 1 is locked as a record now the actual PAT is in: move people on Round 2.';
  if (roundReleased(p, ctx, members)) return "Results for this unit are released, so its bands can't be moved.";
  return null;
}

/** _tb_r1_gp_take (L109270): [refusal, taken ("after" | "before" | false), remark] for Group People's move on Round 1. */
export function r1GpTake(p: R2Ports, u: R2User | null, ctx: R2Ctx, subjectId: number | string, justification: string | null, behalf = false): [string | null, false | 'before' | 'after', string | null] {
  const subj = ctx.population.find((x) => x.id === subjectId);
  if (!(subj && subj.company)) return [null, false, justification];
  const locked = roundLocked(p, ctx, unitMembers(p, ctx, unitKey(p, ctx, subj.company)));
  if (!(locked || behalf)) return [null, false, justification];
  if (locked && behalf) return ['The unit was locked meanwhile: open it again to move people after the lock.', false, justification];
  const why = r1SuperMoveRefusal(p, u, ctx, subj.company, !locked);
  if (why) return [why, false, justification];
  if (!(justification || '').trim()) justification = p.superRemark() || justification;
  if (!(justification || '').trim()) {
    return [locked ? "Write your remark: Group People's move on a locked Round 1 needs one." : 'Write your remark: a move for the BG CEO needs one.', false, justification];
  }
  return [null, locked ? 'after' : 'before', justification];
}

/**
 * _tb_round_move_gate (L109307): [the person's open Round 2 row (with `super_ok`), why they cannot be moved now]. Only the BG CEO
 * tier is gated: with an open Round 2 on the unit the BG CEO moves until the lock-by day, Group People after (or on an admin round).
 */
export function moveGate(p: R2Ports, u: R2User | null, tier: string, ctx: R2Ctx, subjectId: number | string): [R2Gate | null, string | null] {
  if (tier !== 'bgceo') return [null, null];
  const pid = ctx.period!.id, bg = ctx.business_group;
  const opens = roundOpenUnits(p, pid, bg);
  if (!Object.keys(opens).length) return [null, null];
  const subj = ctx.population.find((x) => x.id === subjectId);
  if (!subj) return [null, null];
  const sup = isSuper(u), co = subj.company || '';
  const rnd = opens[co];
  if (rnd) {
    const gate: R2Gate = { ...rnd, super_ok: !!(sup && (rnd.mode === 'admin' || rnd.state === 'due')) };
    const day = rnd.due_at ? dueDay(rnd.due_at) : '';
    if (rnd.mode === 'bgceo' && rnd.state === 'due' && !sup) return [gate, `Round 2 closed on ${day}; Group People finish it.`];
    if (rnd.mode === 'bgceo' && rnd.state === 'open' && sup) return [gate, `Round 2 for ${roundLabel(p, bg, unitKey(p, ctx, co))} is with the BG CEO until ${day}.`];
    return [gate, null];
  }
  if (!co && p.lockCompanies(pid, bg).includes('')) return [null, `People with no business unit are locked. ${openNote(p, u, ctx)}`];
  return [null, null];
}

/** _tb_round_bgceo_lock_refusal (L109340): a BG CEO cannot lock a unit whose Round 2 closed (Group People finish it). */
export function bgceoLockRefusal(p: R2Ports, u: R2User | null, ctx: R2Ctx, co: string): string | null {
  if (isSuper(u)) return null;
  const members = unitMembers(p, ctx, co);
  for (const r of Object.values(roundOpenUnits(p, ctx.period!.id, ctx.business_group))) {
    if (members.includes(r.company) && r.mode === 'bgceo' && r.state === 'due') return `Round 2 closed on ${dueDay(r.due_at)}; Group People finish it.`;
  }
  return null;
}

/** _tb_round_whole_lock_refusal (L109350): the whole-group lock waits for every open Round 2. */
export function wholeLockRefusal(p: R2Ports, ctx: R2Ctx): string | null {
  const opens = roundOpenUnits(p, ctx.period!.id, ctx.business_group);
  if (!Object.keys(opens).length) return null;
  const names = [...new Set(Object.keys(opens).map((c) => roundLabel(p, ctx.business_group, unitKey(p, ctx, c))))].sort();
  return `Round 2 is still open for ${names.join(', ')}: lock that unit first.`;
}

/** TB_ROUND_WORKING_DAYS: the default lock-by is this many working days on. */
export const TB_ROUND_WORKING_DAYS = 5;

/** _tb_round_due_on (L109359): [the lock-by day (ISO), why not]; blank = five working days from today (MYT). */
export function dueOn(p: Pick<R2Ports, 'nowMyt'>, rawIn: unknown, todayIn?: string | null): [string | null, string | null] {
  const today = todayIn || todayMyt(p);
  const raw = String(rawIn || '').trim();
  if (!raw) {
    const [y, m, dd] = isoDate(today) as [number, number, number];
    const d = new Date(Date.UTC(y, m - 1, dd));
    let n = 0;
    while (n < TB_ROUND_WORKING_DAYS) {
      d.setUTCDate(d.getUTCDate() + 1);
      if (d.getUTCDay() >= 1 && d.getUTCDay() <= 5) n += 1;
    }
    return [isoStr(d), null];
  }
  const got = isoDate(raw.slice(0, 10));
  if (!got) return [null, 'Pick the lock-by day.'];
  const d = isoStr(new Date(Date.UTC(got[0], got[1] - 1, got[2])));
  if (d < today) return [null, "The lock-by day can't be in the past."];
  return [d, null];
}

/** is_bgceo_of (L13356): the person is the BG CEO of this business group. */
export const isBgceoOf = (u: R2User | null, bg: string): boolean => !!u && u.bgceo_bg === bg;

/**
 * _tb_round_actor (L109755): [rows, members, lead, why] for a BG CEO or the super admin acting on one unit's open Round 2.
 * The group is read with the PERIOD id as the cycle id (as OneHR does).
 */
export function actor(p: R2Ports, u: R2User | null, bg: string | null, company: string | null, applying = false): [R2Row[] | null, string[] | null, string | null, string | null] {
  const period = p.activePeriod();
  if (!period || !company) return [null, null, null, 'Which business unit?'];
  const pid = period.id;
  if (!bg || !(p.orgMap()[bg] ?? []).includes(company)) return [null, null, null, "That isn't a business unit of this cycle."];
  const grp = roundGroup(p, pid, bg, company);
  const rows = roundRowsOf(p, pid, bg, grp.members);
  const st = rows.length && rows.length === grp.members.length ? roundState(p, rows[0]) : 'none';
  const none: [null, null, null, string] = [null, null, null, 'There is no open Round 2 for that unit.'];
  if (st !== 'open' && st !== 'due') return none;
  if (!isSuper(u)) {
    if (!isBgceoOf(u, bg) || rows[0].mode !== 'bgceo') return none;
    if (st === 'due') return [null, null, null, `Round 2 closed on ${dueDay(rows[0].due_at)}; Group People finish it.`];
  } else if (applying && !(rows[0].mode === 'admin' || st === 'due')) {
    return [null, null, null, `Round 2 for ${roundLabel(p, bg, grp.lead)} is with the BG CEO until ${dueDay(rows[0].due_at)}.`];
  }
  return [rows, grp.members, grp.lead, null];
}

// ------------------------------------------------------------------------------------------------- the Round 2 card

/** _tb_r2_when (L105680): "Fri 1 Jan" (with ", 18:00" when `clock`) for a stored UTC time shown in MYT; "" when it has no time. */
export function tbR2When(raw: unknown, clock = false): string {
  const t = strptime(String(myt(raw)).slice(0, 16), 'min');
  if (t === null) return '';
  const u = new Date(t);
  return `${dayName(u)} ${u.getUTCDate()} ${MONTHS[u.getUTCMonth()]}${clock ? `, ${pad2(u.getUTCHours())}:${pad2(u.getUTCMinutes())}` : ''}`;
}

/** _tb_r2_on (L105690): "Wed 9 Dec 2026" for a date (a time after it is ignored); "" when it is not a date. */
export function tbR2On(iso: unknown): string {
  const got = isoDate(String(iso).slice(0, 10));
  if (!got) return '';
  const u = new Date(Date.UTC(got[0], got[1] - 1, got[2]));
  return `${dayName(u)} ${u.getUTCDate()} ${MONTHS[u.getUTCMonth()]} ${u.getUTCFullYear()}`;
}

/** TALENT_PERF_GROUP_OF / _ORDER: Performance ratings in the three columns. */
export const TALENT_PERF_GROUP_OF: Readonly<Record<string, string>> = { UA: 'low', BE: 'low', ME: 'mid', AE: 'high', OU: 'high' };
export const TALENT_PERF_GROUP_ORDER: readonly string[] = ['low', 'mid', 'high'];
/** TB_R2_RANK / TB_R2_POT_RANK: how high a category and a Potential row sit. */
export const TB_R2_RANK: Readonly<Record<string, number>> = { 'PIP/Improvement': 0, 'Solid Core': 1, Star: 2, 'Super Star': 3 };
export const TB_R2_POT_RANK: Readonly<Record<string, number>> = { Low: 0, Mid: 1, High: 2 };

/** _tb_r2_cell_key (L105708, "%s|%s" % (GROUP_OF.get(perf), pot)): "high|Mid"; a missing side prints as Python's "None". */
export function tbR2CellKey(perf: string | null | undefined, pot: string | null | undefined): string {
  return `${perf != null && Object.hasOwn(TALENT_PERF_GROUP_OF, perf) ? TALENT_PERF_GROUP_OF[perf] : 'None'}|${pot ?? 'None'}`;
}

export interface R2Mark { perf?: string | null; pot?: string | null; category?: string | null }
export interface R2CardPerson { id: number | string; category: string; moved?: boolean; up?: boolean; from_cat?: string; from_key?: string }
export interface R2Cell { key: string; col: string; pot: string; people: R2CardPerson[]; moved?: number }
export interface R2Payload { cells: R2Cell[]; moved_n?: number }

function indexOrThrow(list: readonly string[], v: string): number {
  const i = list.indexOf(v);
  if (i < 0) throw new ValueError(`'${v}' is not in list`);
  return i;
}

/**
 * _tb_r2_moves_since_round1 (L105752): rewrites the Round 2 card IN PLACE with who moved since the BG CEO's Round 1 record
 * (`moved`, `up`, `from_cat`, `from_key`) and the cells' and the foot's counts. A person with no Round 1 mark counts as not moved.
 * An unknown column on a same-rank move throws `ValueError`, as Python's `.index()` does.
 */
export function tbR2MovesSinceRound1(payload: R2Payload, marks: ReadonlyMap<number | string, R2Mark>): void {
  for (const c of payload.cells) {
    c.moved = 0;
    for (const person of c.people) {
      const mk = marks.get(person.id);
      const k1 = mk && mk.perf && mk.pot ? tbR2CellKey(mk.perf, mk.pot) : null;
      if (k1 && k1 !== c.key && mk!.category) {
        const a = TB_R2_RANK[person.category] ?? 0, b = TB_R2_RANK[mk!.category!] ?? 0;
        const up = a !== b ? a > b
          : indexOrThrow(TALENT_PERF_GROUP_ORDER, c.col) + (TB_R2_POT_RANK[c.pot] ?? 0)
            > indexOrThrow(TALENT_PERF_GROUP_ORDER, k1.split('|')[0]) + (TB_R2_POT_RANK[k1.split('|')[1]] ?? 0);
        Object.assign(person, { moved: true, up, from_cat: mk!.category, from_key: k1 });
        c.moved += 1;
      } else {
        Object.assign(person, { moved: false, up: false, from_cat: '', from_key: '' });
      }
    }
  }
  payload.moved_n = payload.cells.reduce((n, c) => n + (c.moved as number), 0);
}
