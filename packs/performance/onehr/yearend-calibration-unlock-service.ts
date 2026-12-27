// Year-End slice 2c, part 2: a BU calibration group's unlock, `calibration_bugroup_unlock` (OneHR app.py @ cc994df2 L101324 `_unlock_scope`,
// tier "bugrp" ONLY; L102000s `_unlock_route`). Gate order is OneHR's, one for one: the route's 404 (no group) BEFORE its 403 (not super);
// the r1_undo parse; then the scope: 403, `_unlock_facts` 404, the reopen choice (`reopen_parts`) and what is offered for it, "isn't locked",
// results released to leaders, a BG CEO's lock above (the higher rank wins), a late pass that still runs, the days and the reason (past
// the deadline), the seat; then the writes (one transaction: a refused late pass rolls them back), the rating-record refresh, the chat
// section marks, the late pass or the in-app note, the activity row and the words.
// Start fresh (`fresh=1`, slice 4f) runs for this tier: parts all / perf / pot / tbox, rules in yearend-calibration-fresh-service.ts. The Round 1 undo (`r1_undo`, slice 4e) runs through `h.r1`: every ticked unit is checked
// before anything is written, one refusal stops the whole unlock, and a tick with no `h.r1` wired throws (never silently dropped). A malformed `r1_undo` is refused.
import { groupScopeKey } from './yearend-calibration-group-model';
import { isSuper } from './yearend-talent-move-model';
import { type MoveUser } from './yearend-talent-move-service';
import { type BuGroup } from './yearend-calibration-group-service';
import { createMemoryLockStore, type Flash, type Form, type LockHooks, type LockPerson, type LockStore, type Reply } from './yearend-calibration-lock-service';
import type { GroupWorld } from './yearend-calibration-group-service';
import type { CalibSession } from './yearend-talent-move-service';
import type { R1Ops, R1Prep } from './yearend-tbox-r1-undo-service';
import { freshCopyAndClear, tboxWritten, tboxWrittenUndo, ADJ_COLUMNS, MOVE_COLUMNS, type AdjRow, type FreshCopy, type FreshAxis, type FreshStore, type TboxMove, type TboxNote, type TboxWritten } from './yearend-calibration-fresh-service';

export type UnlockPart = 'all' | 'tbox' | 'perf' | 'pot';
const UNLOCK_PARTS: readonly UnlockPart[] = ['all', 'tbox', 'perf', 'pot'];
const PART_ACTIONS: Record<UnlockPart, string> = {
  all: 'calibration_unlock_both', tbox: 'calibration_unlock_tbox', perf: 'calibration_unlock_perf_tbox', pot: 'calibration_unlock_pot_tbox',
};
const PART_AXES: Partial<Record<UnlockPart, string[]>> = { perf: ['pm'], pot: ['pot'] };
const DAYS_MIN = 1; const DAYS_MAX = 14; const REASON_MAX = 500;
const CELLS = ['pm_buceo', 'pot_buceo'] as const;

export interface UnlockLeader { id: number; full_name: string | null; left_at: string | null; employee_id: string | null }
/** A late-pass row as the shims pass it around (`_late_insert`'s row, or the in-app note's stand-in). */
export interface LateRow {
  id: number | null; user_id: number; cell: string; reason: string | null; until_at: string | null;
  cycle_id?: number; subject_id?: number; window_open?: boolean; stage?: string; fresh?: boolean; part?: string;
}
export interface UnlockStore extends LockStore, FreshStore {
  /** The calibrator, from users: id, name and left_at (null = still here). */
  leader(id: number): UnlockLeader | null;
  /** pm_calibration_sessions WHERE cycle_id=pid AND tier='buceo' AND scope_key (no business group). */
  perfSession(periodId: number, key: string): Promise<CalibSession | null>;
  /** calib_tbox_locks WHERE cycle_id IN (pid, cid) AND scope_key: any row. A missing table (OneHR before its migration, `_unlock_tbox_locked` catches the OperationalError) reads as NO lock: that rule is stated here, the oracle's
   *  `fr-tbox-no-table` case mutates only the world; a Postgres store has the table from the migration and never meets it. */
  tboxLockAny(periodId: number, cycleId: number, key: string): Promise<boolean>;
  begin(): void;
  rollback(): void;
  commit(): void;
  /** UPDATE pm_calibration_sessions SET locked_at=NULL, locked_by=NULL WHERE cycle_id = periodId AND tier = 'buceo' AND scope_key = key (the table has NO business group). */
  unlockPerf(periodId: number, key: string): Promise<void>;
  /** UPDATE calibration_sessions SET locked_at=NULL, locked_by=NULL WHERE cycle_id = cycleId AND tier = 'buceo' AND business_group = bg (the KEY's business group, which a forged key makes differ from the group's own) AND scope_key = key. */
  unlockPot(cycleId: number, bg: string | null, key: string): Promise<void>;
  /** DELETE FROM calib_tbox_locks / calib_tbox_moves WHERE cycle_id IN (pid, cid) AND scope_key. */
  deleteTboxLocks(periodId: number, cycleId: number, key: string): Promise<void>;
  deleteTboxMoves(periodId: number, cycleId: number, key: string): Promise<void>;
  /** `_unlock_sessions`: the session ids of the scope. pm: pm_calibration_sessions WHERE cycle_id = periodId AND tier = 'buceo' AND scope_key = key (no business group). pot: calibration_sessions WHERE
   *  cycle_id = cycleId AND tier = 'buceo' AND business_group = bg (the KEY's) AND scope_key = key. A Start fresh clears exactly these sessions' rows, so a wrong filter clears another group's. */
  sessionIds(periodId: number, cycleId: number, bg: string | null, key: string): Promise<{ pm: number[]; pot: number[] }>;
  /** `_tbox_writes_forget`: DELETE FROM calib_tbox_writes WHERE axis AND session_id IN ids. `ids` is NEVER empty: the service skips the call for an empty list (Python's `IN (NULL)` matches nothing, and Postgres has no
   *  `IN ()`), so a store need not handle one (the oracle's world throws on it). */
  forgetWrites(axis: 'perf' | 'pot', ids: readonly number[]): Promise<void>;
}
export interface UnlockHooks extends LockHooks {
  /** Slice 4e: the Round 1 undo (an unlock that ticks it). Absent = no undo is offered. */
  r1?: R1Ops;
  windowState(cell: string): Promise<string>; // window_state(db, cell, cid)
  windowCloseDate(cell: string): string | null; // window_dates(db, cell, cid)[1]
  daysUntilMyt(days: number): string; // _days_until_myt: 'YYYY-MM-DD HH:MM:SS' (MYT)
  lateHeldRows(uid: number, cell: string, cycleId: number, key: string): Promise<{ until_at: string | null }[]>;
  lateCheck(leader: UnlockLeader, cell: string, key: string): Promise<{ c: unknown; why: string | null }>; // _late_check(unlocking=True)
  lateInsert(me: MoveUser, leader: UnlockLeader, c: unknown, until: string | null, reason: string | null): Promise<LateRow>;
  lateNoteLands(row: LateRow): Promise<boolean>;
  latePostNote(row: LateRow, name: string): Promise<boolean>;
  lateEmail(row: LateRow, leader: UnlockLeader): Promise<string>;
  chatSectionMark(uid: number, cycleId: number, tier: string, key: string): Promise<void>;
  recordRefreshAxes(periodId: number, ids: number[], what: string, uid: number, axes: string[]): Promise<void>;
  bgClosedBoth(periodId: number, bg: string | null, key: string): Promise<string | null>; // _bg_closed(db, "both", pid, bg, scope)
  lateLeaderOut(cell: string, cycleId: number, key: string, bg: string | null): Promise<boolean>;
}

// ---- Python's dates, spelled out (UTC fields stand for a wall-clock reading) ----
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = (n: number) => String(n).padStart(2, '0');
/** `_parse_when`: strip, T to space; three formats; null if unparseable. Returns epoch ms of the wall clock read as UTC. */
export function parseWhen(v: string | null | undefined): number | null {
  if (!v) return null;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?: (\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(v.trim().replace(/T/g, ' '));
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0', m[6] ?? '0'].map(Number);
  const t = Date.UTC(y, mo - 1, d, h, mi, s);
  const x = new Date(t);
  return x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d && h < 24 && mi < 60 && s < 60 ? t : null;
}
/** `_when_disp`: '29 Jun 2026, 09:00', or ''. */
export function whenDisp(v: string | null | undefined): string {
  const t = parseWhen(v); if (t === null) return '';
  const x = new Date(t);
  return `${p2(x.getUTCDate())} ${MON[x.getUTCMonth()]} ${x.getUTCFullYear()}, ${p2(x.getUTCHours())}:${p2(x.getUTCMinutes())}`;
}
/** `_late_when`: '8 Nov 2026, 23:59', or ''. */
export function lateWhen(v: string | null | undefined): string {
  const t = parseWhen(v); if (t === null) return '';
  const x = new Date(t);
  return `${x.getUTCDate()} ${MON[x.getUTCMonth()]} ${x.getUTCFullYear()}, ${p2(x.getUTCHours())}:${p2(x.getUTCMinutes())}`;
}
const fmt = (t: number, secs: boolean): string => {
  const x = new Date(t);
  return `${x.getUTCFullYear()}-${p2(x.getUTCMonth() + 1)}-${p2(x.getUTCDate())} ${p2(x.getUTCHours())}:${p2(x.getUTCMinutes())}${secs ? `:${p2(x.getUTCSeconds())}` : ''}`;
};
/** `_late_utc`: MYT minus 8 hours, stored. */
export const lateUtc = (t: number): string => fmt(t - 8 * 3600_000, true);
/** `_late_disp`: stored UTC read as MYT. */
export const lateDisp = (utc: string | null | undefined): string => { const t = parseWhen(utc); return t === null ? '' : lateWhen(fmt(t + 8 * 3600_000, true)); };

/** `_days_clean` (REOPEN_DAYS_MIN..MAX; a plus sign is allowed, a fraction is not). */
export function daysClean(raw: string | undefined): number | null {
  const s = String(raw).trim();
  if (!/^[+-]?\d+$/.test(s)) return null;
  const n = Number(s);
  if (!(n >= DAYS_MIN && n <= DAYS_MAX)) return null;
  return /^\+*\d+$/.test(s) ? n : null;
}
const wordsJoin = (xs: readonly string[]): string => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** `_unlock_mail_words`: who got a note and an email, grouped by what happened to the email. */
export function unlockMailWords(sent: readonly [string, string, boolean][]): string {
  const NOTED: Record<string, [string, string]> = {
    'Emailed them.': ['has a note in OneHR and was emailed.', 'have a note in OneHR and were emailed.'],
    'The email to them failed to send.': ['has a note in OneHR; the email failed to send.', 'have a note in OneHR; the email failed to send.'],
    'No email: this server sends none.': ['has a note in OneHR; this server sends no email.', 'have a note in OneHR; this server sends no email.'],
    "No email: there's no address on file for them.": ["has a note in OneHR; there's no email address on file.", "have a note in OneHR; there's no email address on file."],
  };
  const BARE: Record<string, [string, string]> = {
    'Emailed them.': ['was emailed.', 'were emailed.'],
    'The email to them failed to send.': ["wasn't emailed: the email failed to send.", "weren't emailed: the email failed to send."],
    'No email: this server sends none.': ["wasn't emailed: this server sends no email.", "weren't emailed: this server sends no email."],
    "No email: there's no address on file for them.": ["wasn't emailed: there's no email address on file.", "weren't emailed: there's no email address on file."],
  };
  const groups = new Map<string, { out: string; noted: boolean; names: string[] }>();
  for (const [name, out, noted] of sent) {
    const k = `${out}\u0000${noted}`;
    if (!groups.has(k)) groups.set(k, { out, noted, names: [] });
    groups.get(k)!.names.push(name);
  }
  return [...groups.values()].map((g) => {
    const t = g.noted
      ? (NOTED[g.out] ?? ['has a note in OneHR; the email may not have gone.', 'have a note in OneHR; the email may not have gone.'])
      : (BARE[g.out] ?? ['may not have been emailed.', 'may not have been emailed.']);
    return `${wordsJoin(g.names)} ${g.names.length === 1 ? t[0] : t[1]}`;
  }).join(' ');
}

/** `_late_reason_error`: the remark the leader sees. */
export function reasonError(h: UnlockHooks, r: string | null): string | null {
  if (!r) return 'Give your remark: the leader sees it.';
  if (Array.from(r).length > REASON_MAX) return `Keep the reason under ${REASON_MAX} characters.`;
  if (h.move.storedTextRefusal(r, 'manager')) return 'Reword the reason: it reads like an instruction rather than a reason.';
  return null;
}
export const pyStrip = (s: string): string => s.replace(/^\s+|\s+$/g, '');

/** `_tbox_writes_forget` for one axis: an empty id list is Python's `IN (NULL)` (matches nothing), so it makes NO store call: a Postgres store never sees `IN ()` (the store contract: `forgetWrites` takes a non-empty list). */
async function forgetIds(s: UnlockStore, axis: 'perf' | 'pot', ids: readonly number[]): Promise<void> {
  if (ids.length) await s.forgetWrites(axis, ids);
}

/** `_unlock_scope`, tier bugrp. */
export async function unlockBugrp(s: UnlockStore, h: UnlockHooks, u: MoveUser, grp: BuGroup, periodId: number, cycleId: number,
  days: string | undefined, remarkIn: string | undefined, parts: unknown, fresh: boolean, r1: readonly string[] = [], keyBg: string = grp.business_group): Promise<[boolean, string]> {
  // The two business groups of a calibration group's key (Python: `_unlock_facts` reads the group's session with `g["business_group"]`, but `f["bg"]` is the KEY's, and
  // every other read and write of the Unlock uses `f["bg"]`: the pot session's UPDATE, `_unlock_sessions`, the offer, the release and higher-lock checks, the population, the
  // Round 1 units). So `bg` (the group's own) is read only for the facts' `locked_pot`; every other read below uses `keyBg`. A real key carries the group's own, a forged one differs.
  if (!isSuper(u)) throw new Error('aborted:403');
  const bg = grp.business_group; const gk = groupScopeKey(grp.id);
  const name = grp.name;
  const cal = grp.calibrator_id === null ? null : s.leader(grp.calibrator_id);
  const who = (cal && cal.full_name) || 'the calibrator';
  const leaders: UnlockLeader[] = cal && !cal.left_at ? [cal] : [];
  const pmRow = await s.perfSession(periodId, gk);
  // Store contract (3c): Python's `sess(..., bg)` drops the business-group filter when the group's own business_group is '' (`if bg`); `potSession` here filters strictly, so a group stored with '' (never made by the admin pickers) would read differently. Not ported.
  const potRow = await s.potSession(cycleId, bg, gk);
  const lockedPm = pmRow?.locked_at ?? null; const lockedPot = potRow?.locked_at ?? null;

  // the reopen choice
  // Python: a str is stripped (blank = all), None = all, anything else is refused
  const part = (typeof parts === 'string' ? (parts || 'all').trim() : parts == null ? 'all' : null) as UnlockPart;
  if (!UNLOCK_PARTS.includes(part)) return [false, "That reopen choice didn't come through. Nothing was unlocked."];
  if (part !== 'all') {
    // `_unlock_parts_offer` reads locked_pot with the KEY's business group (`_unlock_facts` read it with the group's own above): a forged key offers nothing
    const potOffer = keyBg === bg ? potRow : await s.potSession(cycleId, keyBg, gk);
    const by: (number | null)[] = [];
    if (pmRow) by.push(pmRow.locked_by ?? null);
    if (potOffer) by.push(potOffer.locked_by ?? null);
    const named = !!(lockedPm && lockedPot && grp.calibrator_id !== null && await s.calibTboxNamed(grp.calibrator_id));
    const tboxOk = by.length === 2 && by.every((x) => !!x) && !(grp.calibrator_id !== null && by.includes(grp.calibrator_id));
    const offer = !named ? [] : UNLOCK_PARTS.filter((p) => p !== 'tbox' || tboxOk);
    if (!offer.includes(part)) return [false, `${name} reopens as a whole: only Everything applies here (Talent Box only needs both tables locked by Group People for a named calibrator). Nothing was unlocked.`];
  }
  let closed = false;
  for (const c of CELLS) if ((await h.windowState(c)) === 'closed') { closed = true; break; }
  let lockedAny = !!(lockedPm || lockedPot);
  if (part === 'tbox') {
    lockedAny = await s.tboxLockAny(periodId, cycleId, gk);
    if (!lockedAny && !closed) return [false, `${name}'s Talent Box isn't locked: ${who} can already move on it. Nothing was changed.`];
  } else if (!lockedAny && !closed) return [false, `${name} isn't locked.`];
  if (await h.lateLeaderOut('pm_buceo', cycleId, gk, keyBg)) return [false, `Results are released to leaders for ${name}, so it can't be unlocked.`];
  const hi = await h.bgClosedBoth(periodId, keyBg, gk);
  if (hi) {
    const w = `its BG CEO locked ${name}`;
    return [false, `${w[0].toUpperCase()}${w.slice(1)}. The higher rank's lock wins, pass or not: unlock it first.`];
  }
  let running = '';
  if (closed && leaders.length) {
    const ends: string[] = [];
    let all = true;
    for (const L of leaders) {
      const rows = await h.lateHeldRows(L.id, 'pm_buceo', cycleId, gk);
      if (!rows.length) { all = false; break; }
      ends.push(rows[0].until_at ?? '');
    }
    if (all) running = lateDisp(ends.reduce((a, b) => (b < a ? b : a)));
  }
  // Start fresh lifts the "pass still runs" refusal: the unlock goes on
  if (fresh) { /* no refusal */ } else if (!lockedAny && running) return [false, part === 'tbox' ? `${name}'s Talent Box isn't locked, and their late pass still runs.` : `${name} isn't locked, and their late pass still runs.`];

  const remark = (pyStrip(remarkIn ?? '').split(/\s+/).filter(Boolean).join(' ')) || null;
  let until: string | null = null; let daysN: number | null = null; let reason: string | null = null;
  if (closed) {
    const when = whenDisp(h.windowCloseDate('pm_buceo')) || whenDisp(h.windowCloseDate('pot_buceo'));
    if (!running) {
      daysN = daysClean(days);
      if (daysN === null) return [false, `Say how many days it stays open, from ${DAYS_MIN} to ${DAYS_MAX}${when ? `: it closed on ${when}, so it needs an end` : ''}.`];
    }
    // OneHR runs `_late_reason_error` either way; a pass that stands keeps no new reason
    const bad = reasonError(h, remark);
    if (bad) return [false, bad];
    reason = running ? null : remark;
    until = daysN ? h.daysUntilMyt(daysN) : null;
    if (!leaders.length) return [false, `${name} has nobody holding the seat, so there is nobody to give the time to. Seat someone first.`];
  }

  // Slice 4e: the Round 1 undo ticked on the unlock: every check runs before anything is written
  const r1Preps: R1Prep[] = [];
  const posted = new Set(r1.filter((x) => x));
  if (closed && posted.size) {
    if (!h.r1) throw new Error('Round 1 undo ticked on an unlock with no h.r1 hook wired');
    for (const x of await h.r1.lateUnits(keyBg, gk)) {
      if (!posted.has(x.unit)) continue;
      const [prep, why] = await h.r1.revertCheck(u, keyBg, x.unit, remark);
      if (why || !prep) return [false, `Nothing was unlocked. ${why} Untick its undo to unlock alone.`];
      prep.via = leaders.map((L) => L.employee_id || String(L.id)).join(', ');
      r1Preps.push(prep);
    }
  }

  // `_unlock_sessions`, read before the writes: the rows they unlock (a Start fresh clears these sessions' moves)
  const freshSess = fresh ? await s.sessionIds(periodId, cycleId, keyBg, gk) : { pm: [] as number[], pot: [] as number[] };
  // the writes: one transaction
  s.begin();
  let ids: LockPerson[];
  if (part === 'tbox') {
    await s.deleteTboxLocks(periodId, cycleId, gk);
    ids = await h.potScopePopulation(keyBg, grp.company, grp.id);
  } else {
    if (lockedAny) {
      if (part === 'all' || part === 'perf') await s.unlockPerf(periodId, gk);
      if (part === 'all' || part === 'pot') await s.unlockPot(cycleId, keyBg, gk);
      await s.deleteTboxLocks(periodId, cycleId, gk);
      await s.deleteTboxMoves(periodId, cycleId, gk);
      const o = await s.sessionIds(periodId, cycleId, keyBg, gk);
      if (part === 'all' || part === 'perf') await forgetIds(s, 'perf', o.pm);
      if (part === 'all' || part === 'pot') await forgetIds(s, 'pot', o.pot);
    }
    ids = await h.potScopePopulation(keyBg, grp.company, grp.id);
  }
  let freshN = 0; let tboxUndone: TboxWritten | null = null;
  if (fresh && part === 'tbox') {
    // Talent Box only: the held moves go, and what the box Lock wrote onto the locked tables is undone (a copy of all of it is kept; no other move is touched)
    const heldRows: TboxMove[] = await s.heldMoves(periodId, cycleId, gk);
    tboxUndone = await tboxWritten(s, freshSess, periodId, cycleId, gk); // read while the held moves are still there (the legacy match reads them)
    await freshCopyAndClear(s, { cycleId, part: 'bugrp_tbox', scopeKey: gk, byAdmin: u.id, pmSessions: [], potSessions: [], pre: {
      tbox_moves: heldRows,
      tbox_written: tboxUndone.restore.map((r) => ({ axis: r.axis, row: r.row, prev: r.prev })),
      tbox_written_legacy: tboxUndone.legacy.map((r) => ({ axis: r.axis, row: r.row })) } });
    await tboxWrittenUndo(s, tboxUndone);
    await forgetIds(s, 'perf', freshSess.pm); await forgetIds(s, 'pot', freshSess.pot);
    await s.deleteTboxMoves(periodId, cycleId, gk);
    freshN = heldRows.length + tboxUndone.restore.length + tboxUndone.legacy.length;
  } else if (fresh) {
    // only the axis that opens starts fresh: the locked one keeps every move on it
    const pmS = part === 'pot' ? [] : freshSess.pm; const potS = part === 'perf' ? [] : freshSess.pot;
    freshN = await freshCopyAndClear(s, { cycleId, part: 'bugrp', scopeKey: gk, byAdmin: u.id, pmSessions: pmS, potSessions: potS });
    await forgetIds(s, 'perf', pmS); await forgetIds(s, 'pot', potS); // the cleared tables' notes of what a box Lock wrote there go with their rows
  }
  const refreshAxes = PART_AXES[part] ?? ['pm', 'pot'];
  if (lockedAny) await h.recordRefreshAxes(periodId, ids.map((p) => p.id), 'calib_unlock_bugrp', u.id, refreshAxes);
  else if (fresh) await h.recordRefreshAxes(periodId, ids.map((p) => p.id), 'calib_unlock_bugrp', u.id, refreshAxes); // a fresh unlock of an unlocked-but-closed scope still refreshes
  for (const L of leaders) await h.chatSectionMark(L.id, cycleId, 'bugrp', gk);

  const given: [LateRow, UnlockLeader, boolean][] = []; const told: [LateRow, UnlockLeader, boolean][] = []; let held = false;
  const heldTold: [LateRow, UnlockLeader, boolean][] = []; // a Start fresh while their pass still runs: they are told what was cleared all the same
  if (closed) {
    for (const L of leaders) {
      const hr = await h.lateHeldRows(L.id, 'pm_buceo', cycleId, gk);
      if (hr.length) {
        held = true;
        if (fresh) {
          const row: LateRow = { id: null, cycle_id: cycleId, user_id: L.id, cell: 'pm_buceo', subject_id: L.id, until_at: hr[0].until_at, reason: remark ?? '', window_open: true, stage: 'calibration', fresh: true, part };
          heldTold.push([row, L, await h.latePostNote(row, L.full_name ?? '')]);
        }
        continue;
      }
      const { c, why } = await h.lateCheck(L, 'pm_buceo', gk);
      if (why) { s.rollback(); return [false, `${why} Nothing was unlocked.`]; }
      const row = await h.lateInsert(u, L, c, until, reason);
      row.fresh = !!fresh; row.part = part;
      given.push([row, L, await h.lateNoteLands(row)]);
    }
  } else {
    const closeAt = parseWhen(h.windowCloseDate('pm_buceo') || h.windowCloseDate('pot_buceo'));
    for (const L of leaders) {
      const row: LateRow = { id: null, cycle_id: cycleId, user_id: L.id, cell: 'pm_buceo', subject_id: L.id, until_at: closeAt === null ? null : lateUtc(closeAt),
        reason: remark ?? '', window_open: true, stage: 'calibration', fresh: !!fresh, part };
      told.push([row, L, await h.latePostNote(row, L.full_name ?? '')]);
    }
  }
  const r1Said: string[] = [];
  try {
    if (h.r1) for (const prep of r1Preps) r1Said.push(await h.r1.revertApply(u as MoveUser & { id: number }, prep));
    // (a Start fresh has refreshed the record already)
    if (!fresh) if (r1Preps.length && !lockedAny) await h.recordRefreshAxes(periodId, ids.map((p) => p.id), 'calib_unlock_bugrp', u.id, PART_AXES[part] ? [...PART_AXES[part]!] : ['pm', 'pot']);
  } catch (e) { s.rollback(); throw e; }
  const axes = part === 'tbox' ? 'Talent Box only; performance and potential stay locked'
    : part === 'perf' ? 'performance and the Talent Box; potential stays locked'
      : part === 'pot' ? 'potential and the Talent Box; performance stays locked'
        : ([['performance', lockedPm], ['potential', lockedPot]] as const).filter(([, at]) => at).map(([w]) => w).join(' and ') || 'its locks';
  const state = lockedAny ? `unlocked (${axes})` : part !== 'all' ? `reopened with a late pass (${axes})` : 'reopened with a late pass (nothing was locked)';
  const untilWords = until ? `; open until ${lateWhen(until.slice(0, 16))} MYT (${daysN} day${daysN === 1 ? '' : 's'}) for ${given.map(([, L]) => L.full_name ?? '').join(', ')}` : '';
  const freshSaid = fresh ? `; started fresh: ${freshN} saved row${freshN === 1 ? '' : 's'} cleared, a copy kept` : '';
  await s.base.log({ user_id: u.id, action: PART_ACTIONS[part], detail: `calibration group ${state}: ${name}${untilWords}${freshSaid}`, target_user_id: null });
  s.commit();

  const sent: [string, string, boolean][] = [];
  for (const [row, L, noted] of [...given, ...told, ...heldTold]) sent.push([L.full_name ?? '', await h.lateEmail(row, L), noted]);
  let msg = lockedAny ? `${name} is unlocked, performance and potential together.` : `${name} is reopened.`;
  if (part === 'tbox') msg = `${name}'s Talent Box is reopened; performance and potential stay locked.`;
  else if (part === 'perf') msg = `${name}'s performance and Talent Box are unlocked; potential stays locked.`;
  else if (part === 'pot') msg = `${name}'s potential and Talent Box are unlocked; performance stays locked.`;
  if (fresh && part !== 'tbox') {
    msg += part !== 'all' && freshN ? ` It starts fresh: its ${part === 'perf' ? 'performance' : 'potential'} moves are cleared (a copy is kept in the audit)`
      : freshN ? ' It starts fresh: its moves and remarks are cleared (a copy is kept in the audit)' : ' It had no moves or remarks to clear';
    msg += '.';
  }
  if (fresh && part === 'tbox' && tboxUndone) {
    const back = tboxUndone.restore.filter((r) => r.prev !== null).length;
    const below = tboxUndone.restore.length - back + tboxUndone.legacy.length;
    const undone = [back ? `${back} back to the move the lock replaced` : '', below ? `${below} back to the band below` : ''].filter((w) => w).join('; ');
    msg += ` It starts fresh: their held moves are cleared${back || below ? `, and what their last Talent Box lock wrote is undone: ${undone}` : ''} (a copy is kept in the audit).`;
  }
  if (given.length) {
    msg += ` ${given.map(([, L]) => L.full_name ?? '').join(', ')} has until ${lateWhen((until ?? '').slice(0, 16))} MYT to finish it.`;
    if (sent.length) msg += ` ${unlockMailWords(sent)}`;
  } else if (told.length) msg += ` ${unlockMailWords(sent)}`;
  else if (held) msg += ` Their late pass is still open.${heldTold.length ? ` ${unlockMailWords(sent)}` : ''}`;
  else if (part !== 'tbox') msg += ` They can move their people and lock again${fresh ? '' : '; what they moved stays'}.`;
  else msg += ` They can move on their Talent Box and lock it again on the talent status ratio${fresh ? '; their held moves are cleared' : '; their placements stay'}.`;
  if (r1Said.length) msg += ` ${r1Said.join(' ')}`;
  return [true, msg];
}

/** `_admin_next`: a same-site /admin/ path in `next`, else the default. */
function adminNext(form: Form, dflt: string): string {
  const v = form.next;
  return typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') && v.startsWith('/admin/') ? v : dflt;
}

/** `calibration_bugroup_unlock` + `_unlock_route`. */
export async function unlockRoute(s: UnlockStore, h: UnlockHooks, u: MoveUser, gid: number, periodId: number, cycleId: number, form: Form): Promise<Reply> {
  const grp = s.group(gid);
  if (!grp) return { ret: { aborted: 404 }, flash: [] };
  if (!isSuper(u)) return { ret: { aborted: 403 }, flash: [] };
  const back = '/admin_calibration_locks';
  const raw = (form.r1_undo ?? '').trim();
  let r1List: string[] = [];
  if (raw && raw !== '0') {
    let r1: unknown = null;
    try { r1 = JSON.parse(raw); } catch { r1 = null; }
    if (!Array.isArray(r1) || !r1.every((x) => typeof x === 'string')) {
      const flash: Flash[] = [["The AI pre-calibration tick didn't come through. Nothing was unlocked.", 'error']];
      return { ret: { redirect: adminNext(form, back) }, flash };
    }
    r1List = r1 as string[];
  }
  let ok: boolean; let msg: string;
  try { [ok, msg] = await unlockBugrp(s, h, u, grp, periodId, cycleId, form.days, form.remark, form.reopen_parts, form.fresh === '1', r1List); } catch (e) {
    if (e instanceof Error && e.message === 'aborted:403') return { ret: { aborted: 403 }, flash: [] };
    throw e;
  }
  return { ret: { redirect: adminNext(form, back) }, flash: [[msg, ok ? 'ok' : 'error']] };
}

type Snap = { pot: CalibSession[]; perf: CalibSession[]; locks: LockRow[]; moves: MoveRow[]; writes: WriteRow[]; copies: CopyRow[] };
export interface LockRow { cycle_id: number; scope_key: string; locked_at: string | null; locked_by: number | null }
export type MoveRow = { cycle_id: number; scope_key: string; subject_id: number } & Record<string, unknown>;
export interface WriteRow { axis: 'perf' | 'pot'; session_id: number; subject_id?: number; written_band?: string | null; written_by?: number | null; prev?: string | null }
export type CopyRow = FreshCopy & { id: number };
type AdjSource = Record<string, unknown>[];
export interface UnlockWorld extends GroupWorld {
  calib_tbox_writes?: WriteRow[]; calib_tbox_moves?: MoveRow[] & GroupWorld['calib_tbox_moves'];
  /** Read through the world on every call (a sibling store may replace the array), so a transaction around the world covers them. */
  pm_calibration_adjustments?: AdjSource; calibration_adjustments?: AdjSource;
}
const adjRow = (r: Record<string, unknown>): AdjRow => Object.fromEntries(ADJ_COLUMNS.map((c) => [c, r[c] ?? null])) as AdjRow;
const moveRow = (r: Record<string, unknown>): TboxMove => Object.fromEntries(MOVE_COLUMNS.map((c) => [c, r[c] ?? null])) as TboxMove;
const num = (a: number, b: number): number => a - b;

/** An in-memory unlock store over the lock store's tables (tests; synthetic rows only). */
export function createMemoryUnlockStore(world: UnlockWorld, now: () => string, periodId: number, cycleId: number): UnlockStore & { tables: ReturnType<typeof createMemoryLockStore>['tables'] & { locks: LockRow[]; moves: MoveRow[]; writes: WriteRow[]; copies: CopyRow[] } } {
  const ls = createMemoryLockStore(world, now, periodId, cycleId);
  const t = ls.tables;
  const locks: LockRow[] = ((world.calib_tbox_locks ?? []) as LockRow[]).map((x) => ({ ...x }));
  const moves: MoveRow[] = ((world.calib_tbox_moves ?? []) as unknown as MoveRow[]).map((x) => ({ ...x }));
  const writes: WriteRow[] = (world.calib_tbox_writes ?? []).map((x) => ({ ...x }));
  const copies: CopyRow[] = [];
  const adj = (axis: FreshAxis): AdjSource => { const k = axis === 'perf' ? 'pm_calibration_adjustments' : 'calibration_adjustments'; return (world[k] ??= []); };
  let snap: Snap | null = null;
  const swap = <T>(into: T[], from: T[]) => { into.splice(0, into.length, ...from); };
  return {
    ...ls, tables: Object.assign(t, { locks, moves, writes, copies }),
    leader: (id) => { const x = (world.users ?? []).find((y) => y.id === id); return x ? { id: x.id, full_name: x.full_name, left_at: x.left_at ?? null, employee_id: (x as { employee_id?: string | null }).employee_id ?? null } : null; },
    async perfSession(pid, key) { return t.sessions.perf.find((x) => x.cycle_id === pid && x.tier === 'buceo' && x.scope_key === key) ?? null; },
    async tboxLockAny(pid, cid, key) { return locks.some((x) => (x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key); },
    begin() { snap = { pot: structuredClone(t.sessions.pot), perf: structuredClone(t.sessions.perf), locks: structuredClone(locks), moves: structuredClone(moves), writes: structuredClone(writes), copies: structuredClone(copies) }; },
    rollback() { if (snap) { swap(t.sessions.pot, snap.pot); swap(t.sessions.perf, snap.perf); swap(locks, snap.locks); swap(moves, snap.moves); swap(writes, snap.writes); swap(copies, snap.copies); } snap = null; },
    commit() { snap = null; },
    async unlockPerf(pid, key) { for (const x of t.sessions.perf) if (x.cycle_id === pid && x.tier === 'buceo' && x.scope_key === key) { x.locked_at = null; x.locked_by = null; } },
    async unlockPot(cid, bg, key) { for (const x of t.sessions.pot) if (x.cycle_id === cid && x.tier === 'buceo' && x.business_group === bg && x.scope_key === key) { x.locked_at = null; x.locked_by = null; } },
    async deleteTboxLocks(pid, cid, key) { swap(locks, locks.filter((x) => !((x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key))); },
    async deleteTboxMoves(pid, cid, key) { swap(moves, moves.filter((x) => !((x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key))); },
    async sessionIds(pid, cid, bg, key) {
      return {
        pm: t.sessions.perf.filter((x) => x.cycle_id === pid && x.tier === 'buceo' && x.scope_key === key).map((x) => x.id),
        pot: t.sessions.pot.filter((x) => x.cycle_id === cid && x.tier === 'buceo' && x.business_group === bg && x.scope_key === key).map((x) => x.id),
      };
    },
    async forgetWrites(axis, ids) { swap(writes, writes.filter((x) => !(x.axis === axis && ids.includes(x.session_id)))); },
    async heldMoves(pid, cid, key) {
      return moves.filter((x) => (x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key).map(moveRow)
        .sort((a, b) => a.cycle_id - b.cycle_id || a.subject_id - b.subject_id);
    },
    async notedRows(axis, sessionId) {
      const out: { note: TboxNote; row: AdjRow }[] = [];
      for (const w of [...writes].filter((x) => x.axis === axis && x.session_id === sessionId).sort((a, b) => num(a.subject_id ?? 0, b.subject_id ?? 0))) {
        const a = adj(axis).find((r) => r.session_id === w.session_id && r.subject_id === w.subject_id);
        if (a) out.push({ note: { axis, session_id: w.session_id, subject_id: w.subject_id ?? 0, written_band: w.written_band ?? null, written_by: w.written_by ?? null, prev: w.prev ?? null }, row: adjRow(a) });
      }
      return out;
    },
    async movedRows(axis, sessionId, pid, cid, key) {
      const out: { move: TboxMove; row: AdjRow }[] = [];
      // Python has NO ORDER BY here: the plan walks the adjustment table first (its UNIQUE(session_id, subject_id) index, so by subject) and looks each held move up by primary key
      // (cycle_id IN (pid, cid) ascending, scope_key, subject_id), so the order is (subject_id, cycle_id): a subject with a move at both cycle ids comes out twice, in a row (the same
      // adjustment row, so the cycle order WITHIN a subject cannot be seen in the answer; the sort keeps it for determinism). The subject order is pinned by the oracle case
      // l-order-both-cycles (SQLite 3.54, no ANALYZE: the planner's choice, an index order, not an ORDER BY: a Postgres store must spell it out).
      for (const m of moves.filter((x) => (x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key).map(moveRow).sort((a, b) => a.subject_id - b.subject_id || a.cycle_id - b.cycle_id)) {
        const a = adj(axis).find((r) => r.session_id === sessionId && r.subject_id === m.subject_id);
        if (a) out.push({ move: m, row: adjRow(a) });
      }
      return out;
    },
    async notedSubjects(axis, sessionId) { return writes.filter((x) => x.axis === axis && x.session_id === sessionId).map((x) => x.subject_id ?? 0); },
    async adjustmentsOf(axis, ids) {
      if (!ids.length) return [];
      return adj(axis).filter((r) => ids.includes(r.session_id as number)).map(adjRow).sort((a, b) => a.session_id - b.session_id || a.subject_id - b.subject_id);
    },
    async deleteAdjustments(axis, ids) { if (!ids.length) return; const k = axis === 'perf' ? 'pm_calibration_adjustments' : 'calibration_adjustments'; world[k] = adj(axis).filter((r) => !ids.includes(r.id as number)); },
    async updateAdjustment(axis, id, set) { for (const r of adj(axis)) if (r.id === id) Object.assign(r, set); },
    async insertFreshCopy(c) { copies.push({ ...c, id: Math.max(0, ...copies.map((x) => x.id)) + 1 }); },
  };
}
