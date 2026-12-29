import type { Mutant, PyOnly } from './yearend-4c-mutant-list';

// Year-End 4f part 2, list C: the proofs and the rest. EQUIVALENT rows run every oracle case unchanged (the reason is the proof, re-proved against the TS); PYTHON_ONLY rows are Python
// rows with no TS line to edit (the reason says why); MUTANTS_C are the TS-only rules (the keyBg parameter, the `parts` refusal, the held-pass note, the empty-list returns, the row
// orders), killed but untagged because the Python sweep has no row for them; KNOWN_CASE_GAPS is what no oracle case can pin (two unreachable forged-key reads, 17 Dec).
const P = 'packs/performance/onehr/';
const UL = `${P}yearend-calibration-unlock-service.ts`;
const FR = `${P}yearend-calibration-fresh-service.ts`;
const m = (tags: string | string[], file: string, from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [file]: [[from, to]] } });
const py = (tags: string | string[], why: string): PyOnly => ({ tags: ([] as string[]).concat(tags), why });

const SESS = "const freshSess = fresh ? await s.sessionIds(periodId, cycleId, keyBg, gk) : { pm: [] as number[], pot: [] as number[] };";
const MOVE_HOLDS_NULL = "return band !== null && band !== undefined && band !== '' && sqlEq(row.adjusted_band, band)";
const HELD_SORTED = 'return moves.filter((x) => (x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key).map(moveRow)\n        .sort((a, b) => a.cycle_id - b.cycle_id || a.subject_id - b.subject_id);';
const HELD_UNSORTED = 'return moves.filter((x) => (x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key).map(moveRow);';
const HELD_BY_SUBJECT = 'return moves.filter((x) => (x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key).map(moveRow)\n        .sort((a, b) => a.subject_id - b.subject_id);';
const NOTE_BAND = 'return nz(row.adjusted_band) === nz(note.written_band) && sqlEq(';

// ---- EQUIVALENT: the Python rows whose clause has a TS twin that no case can tell from the original
export const EQUIVALENT: Mutant[] = [
  // `fresh_sess` is read for every call (a read) but only used under `fresh`: the store's read writes nothing
  m('fr-all', UL, SESS, 'const freshSess = await s.sessionIds(periodId, cycleId, keyBg, gk);'),
  // an empty step: `_fresh_ids([])` is NULL, `rowid IN (NULL)` deletes nothing: here `deleteAdjustments` with no ids is a no-op by contract
  m('fr-copy', FR, "if (perf.length) await s.deleteAdjustments('perf'", "if (true) await s.deleteAdjustments('perf'"),
  m('fr-copy', FR, "if (pot.length) await s.deleteAdjustments('pot'", "if (true) await s.deleteAdjustments('pot'"),
  // SQLite accepts `IN ()` and it matches nothing, like `IN (NULL)`: the store's `adjustmentsOf([])` is [] either way (`[].includes` is never true)
  m('fr-copy', UL, 'if (!ids.length) return [];\n      return adj(axis)', 'return adj(axis)'),
  // adjusted_band and original_band are NOT NULL in OneHR: COALESCE on them never changes them; every adjustment row the cases hold carries both
  m('w-coalesce-band', FR, NOTE_BAND, 'return row.adjusted_band === nz(note.written_band) && sqlEq('),
  m('l-original-null', FR, 'nz(row.original_band) !== row.adjusted_band', 'row.original_band !== row.adjusted_band'),
  // a NULL band makes `m.band != ''` NULL (false): the null test is implied (here `sqlEq(row.adjusted_band, band)` is false for a null band, the next clause)
  m('l-null-band', FR, MOVE_HOLDS_NULL, "return band !== '' && sqlEq(row.adjusted_band, band)"),
  // `_unlock_parts_offer` offers "tbox" only when both tables are locked and `len(by) == 2`: both sessions exist, `ss` is never empty
  m('w-no-session', FR, 'if (!ss.length) continue;', 'if (false) continue;'),
  // one pm session per scope key (calibration group): the slice is the whole list (only `ss[0]` is read)
  m('w-no-session', FR, "['perf', sessions.pm.slice(0, 1)]", "['perf', sessions.pm]"),
  m('w-no-session', FR, "['pot', sessions.pot.slice(0, 1)]", "['pot', sessions.pot]"),
  // a stored prev is a dict of the row's columns (never empty), and JSON text parsed here is an object or null: `!prev` is `=== null`
  m('w-prev-none', FR, 'if (prev === null) { await s.deleteAdjustments(axis, [row.id]); continue; }', 'if (!prev) { await s.deleteAdjustments(axis, [row.id]); continue; }'),
  // TS-only: an empty list is a no-op in the store contract, so the early return of each write is not a rule
  m('fr-copy', UL, 'async deleteAdjustments(axis, ids) { if (!ids.length) return; const k', 'async deleteAdjustments(axis, ids) { const k'),
  // the service guards the empty list itself (`forgetIds`): the store's `IN ()` never happens, and the world's store throws on one (a Postgres store would). Killed in MUTANTS_C: 'x-forget-empty'.
  // TS-only: the shortcut `keyBg === bg ? potRow` reads the same row the second read would
  m('x-forged-key', UL, 'const potOffer = keyBg === bg ? potRow : await s.potSession(cycleId, keyBg, gk);', 'const potOffer = await s.potSession(cycleId, keyBg, gk);'),
  // TS-only: a Start fresh reads ONE session an axis (`pm_calibration_sessions` and `calibration_sessions` are both UNIQUE(cycle_id, tier, scope_key), and the read pins cycle, tier 'buceo'
  // and the group's one scope key), so `adjustmentsOf` is called with one session id and its (session_id, subject_id) order is its subject order
  m('fr-copy', UL, '.sort((a, b) => a.session_id - b.session_id || a.subject_id - b.subject_id);', '.sort((a, b) => a.subject_id - b.subject_id);'),
  // TS-only: the legacy rows are the ADJUSTMENT rows, so a subject's two moves (one a cycle id) give the same row twice: their order within the subject shows in no answer
  m('l-order-both-cycles', UL, '.map(moveRow).sort((a, b) => a.subject_id - b.subject_id || a.cycle_id - b.cycle_id)) {', '.map(moveRow).sort((a, b) => a.subject_id - b.subject_id)) {'),
];

// ---- PYTHON_ONLY: no TS line to edit
export const PYTHON_ONLY: PyOnly[] = [
  // Python EQUIVALENT rows (the AI loop and the kind table)
  py('fr-ai-none', 'Python EQUIVALENT rows 1, 3, 4, 5, 6, 7 (`_unlock_fresh_ai` loop, `ai_preps`, `fresh_ai`, the refusal, `picked`, the revert check): the TS has no AI loop at all, a BU calibration group holds no AI moves (the Python function returns [] for tier bugrp), so there is no line to edit.'),
  py('fr-copy', 'Python EQUIVALENT rows 8, 9 (`why=remark`, `why=None` of the soft_remove step): the TS freshCopyAndClear has no `why`, the calib_tier arm has delete steps only.'),
  py('fr-copy', 'Python EQUIVALENT rows 10, 11, 12 (`FRESH_KINDS` KeyError for an unknown kind, the `blank` action): the TS has the one kind calib_tier and the one action, delete; there is no kind table to edit.'),
  py('fr-copy', 'Python EQUIVALENT rows 14, 15 (`str(scope_key)`, `me["id"] if me else None`): the TS passes a text scope key and a numeric byAdmin through typed parameters; the coercions have no TS counterpart.'),
  py('fr-copy', 'Python EQUIVALENT rows 17, 18 (`_fresh_ids`: `int(x)`): a Python coercion; the TS store takes number arrays (row 16, the `NULL` placeholder for an empty `IN`, has its EQUIVALENT twin: the empty-list return of adjustmentsOf).'),
  py('fr-audit-count', 'Python EQUIVALENT row 19 (`found[:2]` in the total): the third step (talent_box_remarks) never holds a row for tier bugrp; the TS has no such step, `total` is perf + pot.'),
  py('fr-copy', 'Python EQUIVALENT rows 20, 22 (`_fresh_subj` with `subjects`): a Python SQL-text clause reached only when `subjects` is not None (bgceo only); the TS FreshScope has no `subjects`.'),
  py('fr-store-none', 'Python EQUIVALENT row 21 (`if sc.get("store")` in FRESH_KINDS) and the MUTANT rows `store=f["scope"]`, `store=f["bg"]`, `else ("1", [])`, `_unlock_fresh_store` for a group (the talent_box_remarks step): the TS has no remarks step and no `store` key, `remarks` is the literal []; the twin is the TS-only row that puts a row in it (MUTANTS_C).'),
  // Python MUTANT rows with no TS line
  py('fr-all', 'Python MUTANT `subjects=ids` (always pass the picked people): the TS FreshScope has no `subjects`, a bugrp Start fresh never picks people (`picked` is bgceo only).'),
  py('fr-no-prerun', 'Python MUTANT `if tier in ("bgceo", "group", "bugrp"): _prerun_on_event`: the TS unlock service calls no pre-run hook for any tier (the world\'s `prerunOnEvent` is a no-op and records nothing), so adding the call is an addition, not an edit of a TS line; the replay case f-all pins that no prerun is recorded.'),
  py('fr-fresh-any', 'Python MUTANTS `_unlock_fresh_store` / `_unlock_fresh_ai` for a tier other than bgceo (131 cases carry this tag): the TS freshCopyAndClear is bugrp only by construction, there is no per-tier store or AI step to flip.'),
  py('fr-store-none', 'Python MUTANT `_unlock_fresh_store` returning the BG for a group tier: the TS has no group tier.'),
];

// ---- the TS-only rules, killed (untagged: the Python sweep has no row for them)
export const MUTANTS_C: Mutant[] = [
  m('x-forged-key', UL, 'const potOffer = keyBg === bg ? potRow : await s.potSession(cycleId, keyBg, gk);', 'const potOffer = potRow;'),
  // the empty-list guard (MEDIUM 1, 17 Dec): the world's store throws on `forgetWrites(axis, [])`, as a Postgres `IN ()` would: removing the guard crashes the Start fresh of a perf / pot part (the locked axis is [])
  m('x-forget-empty', UL, 'if (ids.length) await s.forgetWrites(axis, ids);', 'await s.forgetWrites(axis, ids);'),
  m('x-part-invalid', UL, "const part = (typeof parts === 'string' ? (parts || 'all').trim() : parts == null ? 'all' : null) as UnlockPart;", "const part = (parts == null ? 'all' : String(parts).trim()) as UnlockPart;"),
  m('fr-held-told', UL, "reason: remark ?? '', window_open: true, stage: 'calibration', fresh: true, part };", "reason: '', window_open: true, stage: 'calibration', fresh: true, part };"),
  m('fr-store-none', FR, 'remarks: [] as unknown[]', "remarks: [{ business_group: 'x' }] as unknown[]"),
  // the row orders: the UNIQUE-index order of the adjustment table, the primary-key order of the box tables
  // the Python (cid, cid) row on the locks table: killed, but by the cases that hold a lock on the period id, not by its tagged case (the moves twin in list A lands there)
  m('fr-box-lock-cycles-locks', UL, 'async deleteTboxLocks(pid, cid, key) { swap(locks, locks.filter((x) => !((x.cycle_id === pid || x.cycle_id === cid)', 'async deleteTboxLocks(pid, cid, key) { swap(locks, locks.filter((x) => !((x.cycle_id === cid || x.cycle_id === cid)'),
  m('order-adjustments', UL, '.sort((a, b) => a.session_id - b.session_id || a.subject_id - b.subject_id);', ';'),
  m('order-adjustments', UL, '.sort((a, b) => a.session_id - b.session_id || a.subject_id - b.subject_id);', '.sort((a, b) => a.id - b.id);'),
  // the rows that were KNOWN_CASE_GAPS, now killed (17 Dec): the pot step of the copy holds several rows (f-all-many-pot-rows), the held and legacy moves and the noted rows come back
  // in a scrambled insertion order with a subject at both cycle ids (l-order-both-cycles, w-order-notes); the two held-note fields are now recorded by the oracle's note hook
  m('fr-copy', FR, "const pot = await s.adjustmentsOf('pot', sc.potSessions);", "const pot = (await s.adjustmentsOf('pot', sc.potSessions)).slice(0, 1);"),
  m('order-held', UL, HELD_SORTED, HELD_UNSORTED),
  m('order-held', UL, HELD_SORTED, HELD_BY_SUBJECT),
  m('order-noted', UL, '.sort((a, b) => num(a.subject_id ?? 0, b.subject_id ?? 0))', ''),
  // a forged key's reads (review 17 Dec): the KEY's business group, never the group's own `bg`, in the released-to-leaders check, the BG CEO's higher lock, the Round 1 units and the people the record refresh covers
  // (the refresh hook records the population ids: a forged key's is empty, the group's own would hold the group's people). Each has a Python twin in test_yearend_4f.py and an oracle case carrying its tag.
  m('x-forged-key-released', UL, "if (await h.lateLeaderOut('pm_buceo', cycleId, gk, keyBg))", "if (await h.lateLeaderOut('pm_buceo', cycleId, gk, bg))"),
  m('x-forged-key-higher', UL, 'const hi = await h.bgClosedBoth(periodId, keyBg, gk);', 'const hi = await h.bgClosedBoth(periodId, bg, gk);'),
  m('x-forged-key-r1-units', UL, 'await h.r1.lateUnits(keyBg, gk)', 'await h.r1.lateUnits(bg, gk)'),
  m('x-forged-key-unlock', UL, "    ids = await h.potScopePopulation(keyBg, grp.company, grp.id);\n  }\n  let freshN", "    ids = await h.potScopePopulation(bg, grp.company, grp.id);\n  }\n  let freshN"),
];

/** KNOWN_CASE_GAPS: TS-only rows no oracle case kills. NOT killed; the sweep asserts each still survives. Two rows, both UNREACHABLE under a forged key (a key whose business group differs from the group's), so no case can be built:
 *  - the Round 1 revert check's business group: `lateUnits` (read with the KEY's group) covers a unit only when the calibration group's business group equals the key's (`_tb_r1_scope_units`), so under a forged key
 *    it is always empty and every posted unit is dropped before the revert check runs;
 *  - the Talent Box part's population: part "tbox" is offered only when the KEY's pot session AND the group's own pot session (the facts' `locked_pot`) are both locked, and calibration_sessions is
 *    UNIQUE(cycle_id, tier, scope_key), so one scope key holds ONE business group: a forged key never offers the part (x-forged-key-tbox pins the refusal).
 *  The "never" holds for a NON-EMPTY group business group (3c, 4f re-check NIT). `calib_bu_groups.business_group` is NOT NULL but may be '': then Python's `_unlock_facts` `sess(..., bg)` drops the business-group
 *  filter (`if bg`), so the facts' `locked_pot` reads the scope key's one row whatever its group, while `UnlockStore.potSession` filters strictly (`x.business_group === bg`; `_unlock_parts_offer` is strict in Python too).
 *  A group stored with '' is not reachable from the admin pickers; a store that must serve one answers the FACTS read of `potSession` without the filter when bg is ''. Not ported: no oracle case builds such a group. */
export const KNOWN_CASE_GAPS: Mutant[] = [
  m('x-forged-key-r1-check', UL, 'h.r1.revertCheck(u, keyBg, x.unit, remark)', 'h.r1.revertCheck(u, bg, x.unit, remark)'),
  m('x-forged-key-tbox', UL, "await s.deleteTboxLocks(periodId, cycleId, gk);\n    ids = await h.potScopePopulation(keyBg, grp.company, grp.id);", "await s.deleteTboxLocks(periodId, cycleId, gk);\n    ids = await h.potScopePopulation(bg, grp.company, grp.id);"),
];
