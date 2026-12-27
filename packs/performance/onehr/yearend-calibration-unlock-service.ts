// Year-End slice 2c, part 2: a BU calibration group's unlock, `calibration_bugroup_unlock` (OneHR app.py @ cc994df2 L101324 `_unlock_scope`,
// tier "bugrp" ONLY; L102000s `_unlock_route`). Gate order is OneHR's, one for one: the route's 404 (no group) BEFORE its 403 (not super);
// the r1_undo parse; then the scope: 403, `_unlock_facts` 404, the reopen choice (`reopen_parts`) and what is offered for it, "isn't locked",
// results released to leaders, a BG CEO's lock above (the higher rank wins), a late pass that still runs, the days and the reason (past
// the deadline), the seat; then the writes (one transaction: a refused late pass rolls them back), the rating-record refresh, the chat
// section marks, the late pass or the in-app note, the activity row and the words.
// Start fresh (`fresh=1`) and a Round 1 undo (`r1_undo`) belong to other tiers' slice 4: they throw here. A malformed `r1_undo` is refused.
import { groupScopeKey } from './yearend-calibration-group-model';
import { isSuper } from './yearend-talent-move-model';
import { type MoveUser } from './yearend-talent-move-service';
import { type BuGroup } from './yearend-calibration-group-service';
import { createMemoryLockStore, type Flash, type Form, type LockHooks, type LockPerson, type LockStore, type Reply } from './yearend-calibration-lock-service';
import type { GroupWorld } from './yearend-calibration-group-service';
import type { CalibSession } from './yearend-talent-move-service';

export type UnlockPart = 'all' | 'tbox' | 'perf' | 'pot';
const UNLOCK_PARTS: readonly UnlockPart[] = ['all', 'tbox', 'perf', 'pot'];
const PART_ACTIONS: Record<UnlockPart, string> = {
  all: 'calibration_unlock_both', tbox: 'calibration_unlock_tbox', perf: 'calibration_unlock_perf_tbox', pot: 'calibration_unlock_pot_tbox',
};
const PART_AXES: Partial<Record<UnlockPart, string[]>> = { perf: ['pm'], pot: ['pot'] };
const DAYS_MIN = 1; const DAYS_MAX = 14; const REASON_MAX = 500;
const CELLS = ['pm_buceo', 'pot_buceo'] as const;

export interface UnlockLeader { id: number; full_name: string | null; left_at: string | null }
/** A late-pass row as the shims pass it around (`_late_insert`'s row, or the in-app note's stand-in). */
export interface LateRow {
  id: number | null; user_id: number; cell: string; reason: string | null; until_at: string | null;
  cycle_id?: number; subject_id?: number; window_open?: boolean; stage?: string; fresh?: boolean; part?: string;
}
export interface UnlockStore extends LockStore {
  /** The calibrator, from users: id, name and left_at (null = still here). */
  leader(id: number): UnlockLeader | null;
  /** pm_calibration_sessions WHERE cycle_id=pid AND tier='buceo' AND scope_key (no business group). */
  perfSession(periodId: number, key: string): Promise<CalibSession | null>;
  /** calib_tbox_locks WHERE cycle_id IN (pid, cid) AND scope_key: any row. */
  tboxLockAny(periodId: number, cycleId: number, key: string): Promise<boolean>;
  begin(): void;
  rollback(): void;
  commit(): void;
  /** UPDATE …sessions SET locked_at=NULL, locked_by=NULL. */
  unlockPerf(periodId: number, key: string): Promise<void>;
  unlockPot(cycleId: number, bg: string | null, key: string): Promise<void>;
  /** DELETE FROM calib_tbox_locks / calib_tbox_moves WHERE cycle_id IN (pid, cid) AND scope_key. */
  deleteTboxLocks(periodId: number, cycleId: number, key: string): Promise<void>;
  deleteTboxMoves(periodId: number, cycleId: number, key: string): Promise<void>;
  /** `_unlock_sessions`: the session ids of the scope, perf and pot. */
  sessionIds(periodId: number, cycleId: number, bg: string | null, key: string): Promise<{ pm: number[]; pot: number[] }>;
  /** `_tbox_writes_forget`: DELETE FROM calib_tbox_writes WHERE axis AND session_id IN ids. */
  forgetWrites(axis: 'perf' | 'pot', ids: readonly number[]): Promise<void>;
}
export interface UnlockHooks extends LockHooks {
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
function parseWhen(v: string | null | undefined): number | null {
  if (!v) return null;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?: (\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(v.trim().replace(/T/g, ' '));
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0', m[6] ?? '0'].map(Number);
  const t = Date.UTC(y, mo - 1, d, h, mi, s);
  const x = new Date(t);
  return x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d && h < 24 && mi < 60 && s < 60 ? t : null;
}
/** `_when_disp`: '29 Jun 2026, 09:00', or ''. */
function whenDisp(v: string | null | undefined): string {
  const t = parseWhen(v); if (t === null) return '';
  const x = new Date(t);
  return `${p2(x.getUTCDate())} ${MON[x.getUTCMonth()]} ${x.getUTCFullYear()}, ${p2(x.getUTCHours())}:${p2(x.getUTCMinutes())}`;
}
/** `_late_when`: '8 Nov 2026, 23:59', or ''. */
function lateWhen(v: string | null | undefined): string {
  const t = parseWhen(v); if (t === null) return '';
  const x = new Date(t);
  return `${x.getUTCDate()} ${MON[x.getUTCMonth()]} ${x.getUTCFullYear()}, ${p2(x.getUTCHours())}:${p2(x.getUTCMinutes())}`;
}
const fmt = (t: number, secs: boolean): string => {
  const x = new Date(t);
  return `${x.getUTCFullYear()}-${p2(x.getUTCMonth() + 1)}-${p2(x.getUTCDate())} ${p2(x.getUTCHours())}:${p2(x.getUTCMinutes())}${secs ? `:${p2(x.getUTCSeconds())}` : ''}`;
};
/** `_late_utc`: MYT minus 8 hours, stored. */
const lateUtc = (t: number): string => fmt(t - 8 * 3600_000, true);
/** `_late_disp`: stored UTC read as MYT. */
const lateDisp = (utc: string | null | undefined): string => { const t = parseWhen(utc); return t === null ? '' : lateWhen(fmt(t + 8 * 3600_000, true)); };

/** `_days_clean` (REOPEN_DAYS_MIN..MAX; a plus sign is allowed, a fraction is not). */
function daysClean(raw: string | undefined): number | null {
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
function reasonError(h: UnlockHooks, r: string | null): string | null {
  if (!r) return 'Give your remark: the leader sees it.';
  if (Array.from(r).length > REASON_MAX) return `Keep the reason under ${REASON_MAX} characters.`;
  if (h.move.storedTextRefusal(r, 'manager')) return 'Reword the reason: it reads like an instruction rather than a reason.';
  return null;
}
const pyStrip = (s: string): string => s.replace(/^\s+|\s+$/g, '');

/** `_unlock_scope`, tier bugrp. */
export async function unlockBugrp(s: UnlockStore, h: UnlockHooks, u: MoveUser, grp: BuGroup, periodId: number, cycleId: number,
  days: string | undefined, remarkIn: string | undefined, parts: string | undefined, fresh: boolean): Promise<[boolean, string]> {
  if (!isSuper(u)) throw new Error('aborted:403');
  if (fresh) throw new Error('Start fresh on a BU calibration group arrives in slice 4');
  const bg = grp.business_group; const gk = groupScopeKey(grp.id);
  const name = grp.name;
  const cal = grp.calibrator_id === null ? null : s.leader(grp.calibrator_id);
  const who = (cal && cal.full_name) || 'the calibrator';
  const leaders: UnlockLeader[] = cal && !cal.left_at ? [cal] : [];
  const pmRow = await s.perfSession(periodId, gk);
  const potRow = await s.potSession(cycleId, bg, gk);
  const lockedPm = pmRow?.locked_at ?? null; const lockedPot = potRow?.locked_at ?? null;

  // the reopen choice
  const part = (parts === undefined ? 'all' : (parts || 'all').trim()) as UnlockPart;
  if (!UNLOCK_PARTS.includes(part)) return [false, "That reopen choice didn't come through. Nothing was unlocked."];
  if (part !== 'all') {
    const by: (number | null)[] = [];
    if (pmRow) by.push(pmRow.locked_by ?? null);
    if (potRow) by.push(potRow.locked_by ?? null);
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
  if (await h.lateLeaderOut('pm_buceo', cycleId, gk, bg)) return [false, `Results are released to leaders for ${name}, so it can't be unlocked.`];
  const hi = await h.bgClosedBoth(periodId, bg, gk);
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
  if (!lockedAny && running) return [false, part === 'tbox' ? `${name}'s Talent Box isn't locked, and their late pass still runs.` : `${name} isn't locked, and their late pass still runs.`];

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

  // the writes: one transaction
  s.begin();
  let ids: LockPerson[];
  if (part === 'tbox') {
    await s.deleteTboxLocks(periodId, cycleId, gk);
    ids = await h.potScopePopulation(bg, grp.company, grp.id);
  } else {
    if (lockedAny) {
      if (part === 'all' || part === 'perf') await s.unlockPerf(periodId, gk);
      if (part === 'all' || part === 'pot') await s.unlockPot(cycleId, bg, gk);
      await s.deleteTboxLocks(periodId, cycleId, gk);
      await s.deleteTboxMoves(periodId, cycleId, gk);
      const o = await s.sessionIds(periodId, cycleId, bg, gk);
      if (part === 'all' || part === 'perf') await s.forgetWrites('perf', o.pm);
      if (part === 'all' || part === 'pot') await s.forgetWrites('pot', o.pot);
    }
    ids = await h.potScopePopulation(bg, grp.company, grp.id);
  }
  if (lockedAny) await h.recordRefreshAxes(periodId, ids.map((p) => p.id), 'calib_unlock_bugrp', u.id, PART_AXES[part] ?? ['pm', 'pot']);
  for (const L of leaders) await h.chatSectionMark(L.id, cycleId, 'bugrp', gk);

  const given: [LateRow, UnlockLeader, boolean][] = []; const told: [LateRow, UnlockLeader, boolean][] = []; let held = false;
  if (closed) {
    for (const L of leaders) {
      const hr = await h.lateHeldRows(L.id, 'pm_buceo', cycleId, gk);
      if (hr.length) { held = true; continue; }
      const { c, why } = await h.lateCheck(L, 'pm_buceo', gk);
      if (why) { s.rollback(); return [false, `${why} Nothing was unlocked.`]; }
      const row = await h.lateInsert(u, L, c, until, reason);
      row.fresh = false; row.part = part;
      given.push([row, L, await h.lateNoteLands(row)]);
    }
  } else {
    const closeAt = parseWhen(h.windowCloseDate('pm_buceo') || h.windowCloseDate('pot_buceo'));
    for (const L of leaders) {
      const row: LateRow = { id: null, cycle_id: cycleId, user_id: L.id, cell: 'pm_buceo', subject_id: L.id, until_at: closeAt === null ? null : lateUtc(closeAt),
        reason: remark ?? '', window_open: true, stage: 'calibration', fresh: false, part };
      told.push([row, L, await h.latePostNote(row, L.full_name ?? '')]);
    }
  }
  const axes = part === 'tbox' ? 'Talent Box only; performance and potential stay locked'
    : part === 'perf' ? 'performance and the Talent Box; potential stays locked'
      : part === 'pot' ? 'potential and the Talent Box; performance stays locked'
        : ([['performance', lockedPm], ['potential', lockedPot]] as const).filter(([, at]) => at).map(([w]) => w).join(' and ') || 'its locks';
  const state = lockedAny ? `unlocked (${axes})` : part !== 'all' ? `reopened with a late pass (${axes})` : 'reopened with a late pass (nothing was locked)';
  const untilWords = until ? `; open until ${lateWhen(until.slice(0, 16))} MYT (${daysN} day${daysN === 1 ? '' : 's'}) for ${given.map(([, L]) => L.full_name ?? '').join(', ')}` : '';
  await s.base.log({ user_id: u.id, action: PART_ACTIONS[part], detail: `calibration group ${state}: ${name}${untilWords}`, target_user_id: null });
  s.commit();

  const sent: [string, string, boolean][] = [];
  for (const [row, L, noted] of [...given, ...told]) sent.push([L.full_name ?? '', await h.lateEmail(row, L), noted]);
  let msg = lockedAny ? `${name} is unlocked, performance and potential together.` : `${name} is reopened.`;
  if (part === 'tbox') msg = `${name}'s Talent Box is reopened; performance and potential stay locked.`;
  else if (part === 'perf') msg = `${name}'s performance and Talent Box are unlocked; potential stays locked.`;
  else if (part === 'pot') msg = `${name}'s potential and Talent Box are unlocked; performance stays locked.`;
  if (given.length) {
    msg += ` ${given.map(([, L]) => L.full_name ?? '').join(', ')} has until ${lateWhen((until ?? '').slice(0, 16))} MYT to finish it.`;
    if (sent.length) msg += ` ${unlockMailWords(sent)}`;
  } else if (told.length) msg += ` ${unlockMailWords(sent)}`;
  else if (held) msg += ' Their late pass is still open.';
  else if (part !== 'tbox') msg += ' They can move their people and lock again; what they moved stays.';
  else msg += ' They can move on their Talent Box and lock it again on the talent status ratio; their placements stay.';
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
  if (raw && raw !== '0') {
    let r1: unknown = null;
    try { r1 = JSON.parse(raw); } catch { r1 = null; }
    if (!Array.isArray(r1) || !r1.every((x) => typeof x === 'string')) {
      const flash: Flash[] = [["The AI pre-calibration tick didn't come through. Nothing was unlocked.", 'error']];
      return { ret: { redirect: adminNext(form, back) }, flash };
    }
    if (r1.some((x) => x)) throw new Error('A Round 1 undo on a BU calibration group arrives in slice 4');
  }
  let ok: boolean; let msg: string;
  try { [ok, msg] = await unlockBugrp(s, h, u, grp, periodId, cycleId, form.days, form.remark, form.reopen_parts, form.fresh === '1'); } catch (e) {
    if (e instanceof Error && e.message === 'aborted:403') return { ret: { aborted: 403 }, flash: [] };
    throw e;
  }
  return { ret: { redirect: adminNext(form, back) }, flash: [[msg, ok ? 'ok' : 'error']] };
}

type Snap = { pot: CalibSession[]; perf: CalibSession[]; locks: LockRow[]; moves: MoveRow[]; writes: WriteRow[] };
export interface LockRow { cycle_id: number; scope_key: string; locked_at: string | null; locked_by: number | null }
export interface MoveRow { cycle_id: number; scope_key: string; subject_id: number }
export interface WriteRow { axis: 'perf' | 'pot'; session_id: number }
export interface UnlockWorld extends GroupWorld { calib_tbox_writes?: WriteRow[]; calib_tbox_moves?: MoveRow[] & GroupWorld['calib_tbox_moves'] }

/** An in-memory unlock store over the lock store's tables (tests; synthetic rows only). */
export function createMemoryUnlockStore(world: UnlockWorld, now: () => string, periodId: number, cycleId: number): UnlockStore & { tables: ReturnType<typeof createMemoryLockStore>['tables'] & { locks: LockRow[]; moves: MoveRow[]; writes: WriteRow[] } } {
  const ls = createMemoryLockStore(world, now, periodId, cycleId);
  const t = ls.tables;
  const locks: LockRow[] = ((world.calib_tbox_locks ?? []) as LockRow[]).map((x) => ({ ...x }));
  const moves: MoveRow[] = ((world.calib_tbox_moves ?? []) as unknown as MoveRow[]).map((x) => ({ ...x }));
  const writes: WriteRow[] = (world.calib_tbox_writes ?? []).map((x) => ({ ...x }));
  let snap: Snap | null = null;
  const swap = <T>(into: T[], from: T[]) => { into.splice(0, into.length, ...from); };
  return {
    ...ls, tables: Object.assign(t, { locks, moves, writes }),
    leader: (id) => { const x = (world.users ?? []).find((y) => y.id === id); return x ? { id: x.id, full_name: x.full_name, left_at: x.left_at ?? null } : null; },
    async perfSession(pid, key) { return t.sessions.perf.find((x) => x.cycle_id === pid && x.tier === 'buceo' && x.scope_key === key) ?? null; },
    async tboxLockAny(pid, cid, key) { return locks.some((x) => (x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key); },
    begin() { snap = { pot: structuredClone(t.sessions.pot), perf: structuredClone(t.sessions.perf), locks: structuredClone(locks), moves: structuredClone(moves), writes: structuredClone(writes) }; },
    rollback() { if (snap) { swap(t.sessions.pot, snap.pot); swap(t.sessions.perf, snap.perf); swap(locks, snap.locks); swap(moves, snap.moves); swap(writes, snap.writes); } snap = null; },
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
  };
}
