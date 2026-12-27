// Year-End slice 4f: an Unlock's "Start fresh" on a BU calibration group (tier bugrp), the rules of OneHR app.py @ cc994df2: `_fresh_copy_and_clear` L136476 (kind
// "calib_tier", FRESH_KINDS L136361), `_tbox_written` L41999, `_tbox_written_undo` L42034, `_tbox_writes_forget` L42049, `_lm_rows` / `_fresh_ids` L136326.
// The RULES live here (which row a box Lock wrote and is still as it wrote it, which legacy placement goes, what the copy holds, what is cleared); the store
// (`FreshStore`) only reads and writes rows, and every filter it applies is spelled in its contract below. A store never decides a rule: SQL's NULL = NULL is never
// true and an empty list is `IN ()` / `IN (NULL)` (matches nothing, and Postgres has no `IN ()`): both are handled once, here (the copy's steps and `deleteAdjustments`) and in the unlock service (`forgetIds`).
//
// SQLite -> Postgres traps the store contract carries (the TS in-memory store is the oracle's twin, a Postgres store must match it):
//  - rows come back in the order named per method (the UNIQUE-index order of the adjustment table, the primary-key order of the box tables; `movedRows` in the adjustment table's order, see its note), never by id;
//  - every adjustment row carries ALL of `ADJ_COLUMNS` and every held move ALL of `MOVE_COLUMNS` (an absent column reads null): the copy shows them;
//  - bigint counts and ids are numbers; text compares (`adjusted_at >= moved_at`) are plain code-unit text compares of 'YYYY-MM-DD HH:MM:SS';
//  - a note's `prev` is JSON TEXT, returned as it is stored (parsed here).

export type FreshAxis = 'perf' | 'pot';
/** `TBOX_ADJ_TABLES`: the adjustment table of each axis (pm_calibration_adjustments, calibration_adjustments). */
export const TBOX_ADJ_TABLES: Record<FreshAxis, string> = { perf: 'pm_calibration_adjustments', pot: 'calibration_adjustments' };
/** The adjustment tables' live columns (OneHR's `PRAGMA table_info`, which `_tbox_written_undo` intersected a note with: here the list is explicit). */
export const ADJ_COLUMNS = ['id', 'session_id', 'subject_id', 'original_band', 'adjusted_band', 'justification', 'adjusted_by', 'adjusted_at', 'seen_band', 'pinned', 'gp_set', 'gp_prev'] as const;
/** calib_tbox_moves' live columns. */
export const MOVE_COLUMNS = ['cycle_id', 'scope_key', 'subject_id', 'perf_band', 'pot_band', 'perf_from', 'pot_from', 'justification', 'moved_by', 'moved_at'] as const;

/** One row of an adjustment table, every column of `ADJ_COLUMNS` present. */
export type AdjRow = { id: number; session_id: number; subject_id: number; original_band: string | null; adjusted_band: string | null; adjusted_by: number | null;
  adjusted_at: string | null; gp_set: number | null } & Record<string, unknown>;
/** One held Talent Box move (calib_tbox_moves), every column of `MOVE_COLUMNS` present. */
export type TboxMove = { cycle_id: number; scope_key: string; subject_id: number; perf_band: string | null; pot_band: string | null; moved_by: number | null; moved_at: string | null } & Record<string, unknown>;
/** One note of what a box Lock wrote (calib_tbox_writes); `prev` is the stored JSON text. */
export interface TboxNote { axis: FreshAxis; session_id: number; subject_id: number; written_band: string | null; written_by: number | null; prev: string | null }
/** `_tbox_written`'s answer: `restore` = [axis, the row as the lock wrote it, the row it wrote over or null], `legacy` = [axis, the row]. */
export interface TboxWritten { restore: { axis: FreshAxis; row: AdjRow; prev: Record<string, unknown> | null }[]; legacy: { axis: FreshAxis; row: AdjRow }[] }
export interface FreshCopy {
  cycle_id: number; subject_id: number | null; kind: string; part_or_tier: string; scope_key: string; actor_id: number | null; by_admin: number | null;
  /** The payload as JSON text (`json.dumps(payload, default=str)`). */
  payload: string;
}

/** The rows an Unlock's Start fresh reads and writes. Inside the caller's transaction (`begin` / `commit` / `rollback` of the unlock store): it never commits. */
export interface FreshStore {
  /** calib_tbox_moves WHERE cycle_id IN (pid, cid) AND scope_key, ALL columns, ORDER BY cycle_id, scope_key, subject_id. */
  heldMoves(periodId: number, cycleId: number, key: string): Promise<TboxMove[]>;
  /** calib_tbox_writes w INNER JOIN the axis's adjustment table a ON a.session_id = w.session_id AND a.subject_id = w.subject_id WHERE w.axis AND w.session_id = ?
   *  (the SESSION is pinned: another group's row of the same subject is not a match), ORDER BY w.subject_id. No other filter: the rule is `noteHolds`. */
  notedRows(axis: FreshAxis, sessionId: number): Promise<{ note: TboxNote; row: AdjRow }[]>;
  /** calib_tbox_moves m INNER JOIN the axis's adjustment table a ON a.session_id = ? AND a.subject_id = m.subject_id WHERE m.cycle_id IN (pid, cid) AND m.scope_key = ?
   *  (the SESSION is pinned), ORDER BY a.subject_id, m.cycle_id. No other filter: the rule is `moveHolds`. OneHR's query has NO ORDER BY: its plan walks `a` by its UNIQUE(session_id, subject_id)
   *  index and looks each move up by primary key, so a subject with moves at both cycle ids comes out twice in a row (oracle case l-order-both-cycles; the pair is one and the same row, so only the subject order shows). A Postgres
   *  store must spell that order out. */
  movedRows(axis: FreshAxis, sessionId: number, periodId: number, cycleId: number, key: string): Promise<{ move: TboxMove; row: AdjRow }[]>;
  /** subject_id of calib_tbox_writes WHERE axis AND session_id. */
  notedSubjects(axis: FreshAxis, sessionId: number): Promise<number[]>;
  /** The axis's adjustment rows WHERE session_id IN (ids), ORDER BY session_id, subject_id (the table's UNIQUE-index order, NOT id order). [] for no ids, without a query. */
  adjustmentsOf(axis: FreshAxis, sessionIds: readonly number[]): Promise<AdjRow[]>;
  /** DELETE FROM the axis's adjustment table WHERE id IN (ids): one statement; no ids = nothing. */
  deleteAdjustments(axis: FreshAxis, ids: readonly number[]): Promise<void>;
  /** UPDATE the axis's adjustment table SET (exactly these columns) WHERE id = ?. Never called with an empty `set`. */
  updateAdjustment(axis: FreshAxis, id: number, set: Record<string, unknown>): Promise<void>;
  /** INSERT INTO reopen_fresh_copies (created_at is the database's). */
  insertFreshCopy(copy: FreshCopy): Promise<void>;
}

/** SQL's COALESCE(x, ''). */
const nz = (v: string | null | undefined): string => v ?? '';
/** SQL's `a = b`: never true when either side is NULL (JS `null === null` is). */
const sqlEq = <T,>(a: T | null | undefined, b: T | null | undefined): boolean => a !== null && a !== undefined && b !== null && b !== undefined && a === b;

/** A noted write still stands: the row holds the band and the writer the lock gave it, and Group People has not set it since (`COALESCE(a.adjusted_band,'') = COALESCE(w.written_band,'') AND a.adjusted_by = w.written_by AND COALESCE(a.gp_set,0) != 1`). */
export function noteHolds(row: AdjRow, note: TboxNote): boolean {
  return nz(row.adjusted_band) === nz(note.written_band) && sqlEq(row.adjusted_by, note.written_by) && (row.gp_set ?? 0) !== 1;
}
/** A placement written before the lock kept notes: a held move's band on its row, by the mover, not Group People's, written at or after the move, and a band that moved off what it inherited. The note-less check (`NOT EXISTS calib_tbox_writes`) is the caller's. */
export function moveHolds(axis: FreshAxis, row: AdjRow, move: TboxMove): boolean {
  const band = axis === 'perf' ? move.perf_band : move.pot_band;
  return band !== null && band !== undefined && band !== '' && sqlEq(row.adjusted_band, band) && sqlEq(row.adjusted_by, move.moved_by) && (row.gp_set ?? 0) !== 1
    && row.adjusted_at !== null && move.moved_at !== null && row.adjusted_at >= move.moved_at && nz(row.original_band) !== row.adjusted_band;
}

const copyOf = <T extends object>(r: T): T => ({ ...r });

/** `_tbox_written`: what the calibrator's box Lock wrote onto the group's two locked tables, still as it wrote it. `sessions` = `_unlock_sessions` (only the first of each axis is read). Read while the held moves are still there. */
export async function tboxWritten(s: FreshStore, sessions: { pm: readonly number[]; pot: readonly number[] }, periodId: number, cycleId: number, key: string): Promise<TboxWritten> {
  const out: TboxWritten = { restore: [], legacy: [] };
  for (const [axis, ss] of [['perf', sessions.pm.slice(0, 1)], ['pot', sessions.pot.slice(0, 1)]] as const) {
    if (!ss.length) continue;
    for (const { note, row } of await s.notedRows(axis, ss[0])) {
      if (!noteHolds(row, note)) continue;
      // an empty-string prev counts as "no prev" (Python: `if r["_w_prev"]`): the row goes
      out.restore.push({ axis, row: copyOf(row), prev: note.prev ? (JSON.parse(note.prev) as Record<string, unknown>) : null });
    }
    const noted = new Set(await s.notedSubjects(axis, ss[0]));
    for (const { move, row } of await s.movedRows(axis, ss[0], periodId, cycleId, key)) {
      if (!moveHolds(axis, row, move) || noted.has(row.subject_id)) continue;
      out.legacy.push({ axis, row: copyOf(row) });
    }
  }
  return out;
}

/** `_tbox_written_undo`: put back what `tboxWritten` found (the caller copies the rows first): a noted row returns to the row it wrote over (only the columns of `ADJ_COLUMNS` the note holds), or goes when there was none; a legacy row goes. The notes are forgotten by the caller. */
export async function tboxWrittenUndo(s: FreshStore, found: TboxWritten): Promise<void> {
  for (const { axis, row, prev } of found.restore) {
    if (prev === null) { await s.deleteAdjustments(axis, [row.id]); continue; }
    const set: Record<string, unknown> = {};
    for (const c of ADJ_COLUMNS) if (c in prev) set[c] = prev[c];
    if (!Object.keys(set).length) throw Object.assign(new Error('near "WHERE": syntax error'), { name: 'OperationalError' });
    await s.updateAdjustment(axis, row.id, set);
  }
  for (const { axis, row } of found.legacy) await s.deleteAdjustments(axis, [row.id]);
}

export interface FreshScope {
  cycleId: number; part: string; scopeKey: string; byAdmin: number | null;
  /** The sessions to clear: `_unlock_sessions` (the axis that does not open is []). */
  pmSessions: readonly number[]; potSessions: readonly number[];
  /** Rows another step clears first, copied as they are (the tbox part's held moves and written rows). */
  pre?: Record<string, unknown[]>;
}

/** `_fresh_copy_and_clear` kind "calib_tier" for a BU calibration group (no `store` key: the group has no per-person remark of its own, so FRESH_KINDS' `remarks` step runs as `WHERE 0` and the payload's `remarks` is always []). Keep a copy of the tier's moves on both axes in `reopen_fresh_copies`, then clear them; nothing is written when there is nothing. Returns the number of rows cleared. */
export async function freshCopyAndClear(s: FreshStore, sc: FreshScope): Promise<number> {
  const perf = await s.adjustmentsOf('perf', sc.pmSessions);
  const pot = await s.adjustmentsOf('pot', sc.potSessions);
  const pre = sc.pre ?? {};
  const total = perf.length + pot.length;
  if (!total && !Object.values(pre).some((v) => v.length)) return 0;
  const withRowid = (rows: readonly AdjRow[]): Record<string, unknown>[] => rows.map((r) => ({ _rowid: r.id, ...r }));
  const payload = { perf_moves: withRowid(perf), pot_moves: withRowid(pot), remarks: [] as unknown[], ...pre };
  await s.insertFreshCopy({ cycle_id: sc.cycleId, subject_id: null, kind: 'calib_tier', part_or_tier: sc.part, scope_key: sc.scopeKey, actor_id: null, by_admin: sc.byAdmin, payload: JSON.stringify(payload) });
  if (perf.length) await s.deleteAdjustments('perf', perf.map((r) => r.id));
  if (pot.length) await s.deleteAdjustments('pot', pot.map((r) => r.id));
  return total;
}
