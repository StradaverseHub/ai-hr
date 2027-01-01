import type { Edits, Mutant } from './yearend-4c-mutant-list';

// Year-End 4f part 2, list B: the TS twins of test_yearend_4f.py MUTANTS for the store rules and the service rules: `_fresh_copy_and_clear` (the calib_tier arm), `FRESH_KINDS`' two moves
// tables, `_tbox_written`, `_tbox_written_undo`, `_tbox_writes_forget`, and the review-17-Dec rows. Where the Python clause sits in the store's SQL, the twin edits the store the world
// runs (`createMemoryUnlockStore`, in the unlock service file): the contract in yearend-calibration-fresh-service.ts says which filter the store applies, and a store never decides a rule.
const P = 'packs/performance/onehr/';
const UL = `${P}yearend-calibration-unlock-service.ts`;
const FR = `${P}yearend-calibration-fresh-service.ts`;
const m = (tags: string | string[], file: string, from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [file]: [[from, to]] } });
/** Two edits of ONE Python edit that spans two TS sites (a table name the Python names once; a `tbl` the TS reads in two store methods). */
const mm = (tags: string | string[], edits: Edits): Mutant => ({ tags: ([] as string[]).concat(tags), edits });

/** The legacy join's TS twin: the held moves walked in the adjustment table's order, a subject's two cycles lower id first. */
const MOVED_SORT = '.map(moveRow).sort((a, b) => a.subject_id - b.subject_id || a.cycle_id - b.cycle_id)) {';
const NOTHING = 'if (!total && !Object.values(pre).some((v) => v.length)) return 0;';
const PAYLOAD = 'const payload = { perf_moves: withRowid(perf), pot_moves: withRowid(pot), remarks: [] as unknown[], ...pre };';
const INSERT = "await s.insertFreshCopy({ cycle_id: sc.cycleId, subject_id: null, kind: 'calib_tier', part_or_tier: sc.part, scope_key: sc.scopeKey, actor_id: null, by_admin: sc.byAdmin, payload: JSON.stringify(payload) });";
const ADJ_K = "const adj = (axis: FreshAxis): AdjSource => { const k = axis === 'perf' ? 'pm_calibration_adjustments' : 'calibration_adjustments'; return (world[k] ??= []); };";
const DEL_ADJ = "async deleteAdjustments(axis, ids) { if (!ids.length) return; const k = axis === 'perf' ? 'pm_calibration_adjustments' : 'calibration_adjustments'; world[k] = adj(axis).filter((r) => !ids.includes(r.id as number)); },";
const ADJ_OF = 'return adj(axis).filter((r) => ids.includes(r.session_id as number)).map(adjRow)';
const NOTED_ROWS = 'for (const w of [...writes].filter((x) => x.axis === axis && x.session_id === sessionId).sort(';
const NOTED_JOIN = 'const a = adj(axis).find((r) => r.session_id === w.session_id && r.subject_id === w.subject_id);';
const MOVED_FOR = 'for (const m of moves.filter((x) => (x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key).map(moveRow)';
const MOVED_JOIN = 'const a = adj(axis).find((r) => r.session_id === sessionId && r.subject_id === m.subject_id);';
const NOTED_SUBJ = 'async notedSubjects(axis, sessionId) { return writes.filter((x) => x.axis === axis && x.session_id === sessionId).map((x) => x.subject_id ?? 0); },';
const FORGET = 'async forgetWrites(axis, ids) { swap(writes, writes.filter((x) => !(x.axis === axis && ids.includes(x.session_id)))); },';
const FORGET_POT = "if (part === 'all' || part === 'pot') await forgetIds(s, 'pot', o.pot);";
const NOTE_HOLDS = 'return nz(row.adjusted_band) === nz(note.written_band) && sqlEq(row.adjusted_by, note.written_by) && (row.gp_set ?? 0) !== 1;';
const MOVE_HOLDS = "return band !== null && band !== undefined && band !== '' && sqlEq(row.adjusted_band, band) && sqlEq(row.adjusted_by, move.moved_by) && (row.gp_set ?? 0) !== 1\n    && row.adjusted_at !== null && move.moved_at !== null && row.adjusted_at >= move.moved_at && nz(row.original_band) !== row.adjusted_band;";
const SESSIONS = "for (const [axis, ss] of [['perf', sessions.pm.slice(0, 1)], ['pot', sessions.pot.slice(0, 1)]] as const) {";
const PREV = 'prev: note.prev ? (JSON.parse(note.prev) as Record<string, unknown>) : null });';
const UNDO_DEL = 'if (prev === null) { await s.deleteAdjustments(axis, [row.id]); continue; }';

export const MUTANTS_B: Mutant[] = [
  // ---- _fresh_copy_and_clear (the calib_tier arm)
  m('fr-nothing', FR, NOTHING, 'if (false) return 0;'),
  m('fr-tbox-copy', FR, NOTHING, 'if (!total) return 0;'),
  m('fr-copy', FR, NOTHING, 'if (!total || !Object.values(pre).some((v) => v.length)) return 0;'),
  m('fr-copy', FR, NOTHING, 'if (!Object.values(pre).some((v) => v.length)) return 0;'),
  m('fr-tbox-copy', FR, PAYLOAD, PAYLOAD.replace(', ...pre', '')),
  m('fr-copy', FR, PAYLOAD, PAYLOAD.replace('perf_moves: withRowid(perf), pot_moves: withRowid(pot)', 'perf_moves: [], pot_moves: []')),
  m('fr-copy', FR, '({ _rowid: r.id, ...r })', '({ ...r })'),
  m('fr-copy', FR, "const perf = await s.adjustmentsOf('perf', sc.pmSessions);", "const perf = (await s.adjustmentsOf('perf', sc.pmSessions)).slice(0, 1);"),
  m('fr-copy', FR, INSERT, INSERT.replace('part_or_tier: sc.part', "part_or_tier: 'calib_tier'")),
  m('fr-copy', FR, INSERT, INSERT.replace('subject_id: null', 'subject_id: 0')),
  m('fr-copy', FR, INSERT, INSERT.replace('actor_id: null', 'actor_id: sc.byAdmin')),
  m('fr-copy', FR, INSERT, INSERT.replace('by_admin: sc.byAdmin', 'by_admin: null')),
  m('fr-moves-cleared', UL, DEL_ADJ, DEL_ADJ.replace('!ids.includes(r.id as number)', 'ids.includes(r.id as number)')),
  m('fr-moves-cleared', FR, "if (perf.length) await s.deleteAdjustments('perf', perf.map((r) => r.id));", ''),
  m('fr-moves-cleared', FR, "if (pot.length) await s.deleteAdjustments('pot', pot.map((r) => r.id));", ''),
  m(['fr-audit-count', 'fr-msg-fresh'], FR, '  return total;', '  return 0;'),
  m('fr-audit-count', FR, '  return total;', '  return total + 1;'),
  // ---- FRESH_KINDS: which table and which sessions each axis clears
  mm('fr-axis-perf', { [UL]: [[ADJ_K, ADJ_K.replace("axis === 'perf' ? 'pm_calibration_adjustments' : 'calibration_adjustments'", "'calibration_adjustments'")], [DEL_ADJ, DEL_ADJ.replace("axis === 'perf' ? 'pm_calibration_adjustments' : 'calibration_adjustments'", "'calibration_adjustments'")]] }),
  mm('fr-axis-pot', { [UL]: [[ADJ_K, ADJ_K.replace("axis === 'perf' ? 'pm_calibration_adjustments' : 'calibration_adjustments'", "'pm_calibration_adjustments'")], [DEL_ADJ, DEL_ADJ.replace("axis === 'perf' ? 'pm_calibration_adjustments' : 'calibration_adjustments'", "'pm_calibration_adjustments'")]] }),
  m('fr-axis-perf', FR, "const perf = await s.adjustmentsOf('perf', sc.pmSessions);", "const perf = await s.adjustmentsOf('perf', sc.potSessions);"),
  m('fr-axis-pot', FR, "const pot = await s.adjustmentsOf('pot', sc.potSessions);", "const pot = await s.adjustmentsOf('pot', sc.pmSessions);"),
  m('fr-gp-rows-go', UL, ADJ_OF, ADJ_OF.replace('ids.includes(r.session_id as number))', "ids.includes(r.session_id as number) && (axis !== 'perf' || r.gp_set == null))")),
  m('fr-keep-other', UL, ADJ_OF, ADJ_OF.replace('ids.includes(r.session_id as number))', "((r.session_id as number) > 0 || ids.includes(r.session_id as number)) || axis !== 'perf')")),
  m('fr-keep-other', UL, ADJ_OF, ADJ_OF.replace('ids.includes(r.session_id as number))', "((r.session_id as number) > 0 || ids.includes(r.session_id as number)) || axis !== 'pot')")),
  // ---- _tbox_written
  m('w-restore-axis', FR, SESSIONS, SESSIONS.replace("['perf', sessions.pm.slice(0, 1)], ['pot', sessions.pot.slice(0, 1)]", "['perf', sessions.pot.slice(0, 1)], ['pot', sessions.pm.slice(0, 1)]")),
  m('w-note-axis', UL, NOTED_ROWS, NOTED_ROWS.replace('x.axis === axis && ', 'true && ')),
  m('w-note-session', UL, NOTED_ROWS, NOTED_ROWS.replace(' && x.session_id === sessionId', '')),
  m('w-note-join', UL, NOTED_JOIN, 'const a = adj(axis).find((r) => r.session_id === w.session_id);'),
  m(['w-by-match', 'w-by-null'], FR, NOTE_HOLDS, NOTE_HOLDS.replace('sqlEq(row.adjusted_by, note.written_by)', 'true')),
  m('w-gp-null', FR, NOTE_HOLDS, NOTE_HOLDS.replace('(row.gp_set ?? 0) !== 1', 'row.gp_set != null && row.gp_set !== 1')),
  m('w-gp-set', FR, NOTE_HOLDS, NOTE_HOLDS.replace(' && (row.gp_set ?? 0) !== 1', '')),
  m('w-coalesce-band', FR, NOTE_HOLDS, NOTE_HOLDS.replace('nz(row.adjusted_band) === nz(note.written_band)', 'nz(row.adjusted_band) === note.written_band')),
  m('w-band-match', FR, NOTE_HOLDS, NOTE_HOLDS.replace('nz(row.adjusted_band) === nz(note.written_band)', 'true')),
  // the Python mutant also crashes on the empty-string prev (its own case, tagged w-prev-null-text): a crash in a tagged case is a kill
  m(['w-prev-none', 'w-prev-null-text'], FR, PREV, 'prev: JSON.parse(note.prev!.toString()) as Record<string, unknown> });'),
  m('w-prev-null-text', FR, PREV, 'prev: note.prev !== null ? (JSON.parse(note.prev) as Record<string, unknown>) : null });'),
  m('w-prev-json', UL, 'row: adjRow(a) });\n      }\n      return out;\n    },\n    async movedRows', 'row: { ...adjRow(a), _w_prev: w.prev ?? null } });\n      }\n      return out;\n    },\n    async movedRows'),
  m(['w-restore', 'w-prev-json'], FR, PREV, 'prev: null });'),
  // legacy: a placement written before the lock kept notes
  m(['l-axis-perf', 'l-delete'], FR, "const band = axis === 'perf' ? move.perf_band : move.pot_band;", "const band = axis === 'perf' ? move.pot_band : move.perf_band;"),
  m('l-moves-join', UL, MOVED_JOIN, 'const a = adj(axis).find((r) => r.session_id === sessionId);'),
  m('l-moves-scope', UL, MOVED_FOR, MOVED_FOR.replace(' && x.scope_key === key', '')),
  m('l-moves-cycle', UL, MOVED_FOR, MOVED_FOR.replace('x.cycle_id === pid || x.cycle_id === cid', 'x.cycle_id === pid || x.cycle_id === pid')),
  m('l-moves-cycle', UL, MOVED_FOR, MOVED_FOR.replace('x.cycle_id === pid || x.cycle_id === cid', 'x.cycle_id === cid || x.cycle_id === cid')),
  m('l-null-band', FR, MOVE_HOLDS, MOVE_HOLDS.replace(" && band !== ''", '')),
  m('l-band', FR, MOVE_HOLDS, MOVE_HOLDS.replace('sqlEq(row.adjusted_band, band)', 'true')),
  m('l-by', FR, MOVE_HOLDS, MOVE_HOLDS.replace('sqlEq(row.adjusted_by, move.moved_by)', 'true')),
  m('l-gp-null', FR, MOVE_HOLDS, MOVE_HOLDS.replace('(row.gp_set ?? 0) !== 1', 'row.gp_set != null && row.gp_set !== 1')),
  m('l-gp', FR, MOVE_HOLDS, MOVE_HOLDS.replace(' && (row.gp_set ?? 0) !== 1', '')),
  m('l-time-equal', FR, MOVE_HOLDS, MOVE_HOLDS.replace('row.adjusted_at >= move.moved_at', 'row.adjusted_at > move.moved_at')),
  m('l-time', FR, MOVE_HOLDS, MOVE_HOLDS.replace(' && row.adjusted_at !== null && move.moved_at !== null && row.adjusted_at >= move.moved_at', '')),
  m(['l-time', 'l-time-equal'], FR, MOVE_HOLDS, MOVE_HOLDS.replace('row.adjusted_at >= move.moved_at', 'row.adjusted_at <= move.moved_at')),
  m('l-time-text', FR, MOVE_HOLDS, MOVE_HOLDS.replace('row.adjusted_at >= move.moved_at', "row.adjusted_at.replace('T', ' ') >= move.moved_at.replace('T', ' ')")),
  m('l-original', FR, MOVE_HOLDS, MOVE_HOLDS.replace(' && nz(row.original_band) !== row.adjusted_band', '')),
  m('l-no-note', FR, 'if (!moveHolds(axis, row, move) || noted.has(row.subject_id)) continue;', 'if (!moveHolds(axis, row, move)) continue;'),
  m('l-note-axis', UL, NOTED_SUBJ, NOTED_SUBJ.replace('x.axis === axis && ', 'true && ')),
  m('l-note-session', UL, NOTED_SUBJ, NOTED_SUBJ.replace(' && x.session_id === sessionId', '')),
  m('l-note-subject', FR, '|| noted.has(row.subject_id)) continue;', '|| noted.size) continue;'),
  m('l-delete', FR, 'out.legacy.push({ axis, row: copyOf(row) });', 'void 0;'),
  // the TS reads two tables in two store methods where the Python reads `tbl` once: one Python edit, two TS sites
  mm(['w-pot-table', 'w-restore-axis'], { [UL]: [[NOTED_JOIN, NOTED_JOIN.replace('adj(axis)', "adj(axis === 'perf' ? 'pot' : 'perf')")], [MOVED_JOIN, MOVED_JOIN.replace('adj(axis)', "adj(axis === 'perf' ? 'pot' : 'perf')")]] }),
  // ---- _tbox_written_undo
  m('w-prev-none', FR, UNDO_DEL, 'if (prev === null) { await s.deleteAdjustments(axis, [row.id]); }'),
  m('w-prev-none', FR, UNDO_DEL, 'if (false) { continue; }'),
  m('w-prev-columns', FR, 'for (const c of ADJ_COLUMNS) if (c in prev) set[c] = prev[c];', 'for (const c of ADJ_COLUMNS) if (true) set[c] = prev[c];'),
  m('w-prev-columns', FR, 'for (const c of ADJ_COLUMNS) if (c in prev) set[c] = prev[c];', "for (const c of ADJ_COLUMNS) if (c in prev && c !== 'adjusted_by') set[c] = prev[c];"),
  m('w-restore', FR, 'await s.updateAdjustment(axis, row.id, set);', 'await s.updateAdjustment(axis, row.id + 1000, set);'),
  mm('w-pot-table', { [FR]: [[UNDO_DEL, "if (prev === null) { await s.deleteAdjustments('perf', [row.id]); continue; }"], ['await s.updateAdjustment(axis, row.id, set);', "await s.updateAdjustment('perf', row.id, set);"]] }),
  m('l-delete', FR, 'for (const { axis, row } of found.legacy) await s.deleteAdjustments(axis, [row.id]);', ''),
  m('l-axis-pot', FR, 'for (const { axis, row } of found.legacy) await s.deleteAdjustments(axis, [row.id]);', "for (const { axis, row } of found.legacy) await s.deleteAdjustments('perf', [row.id]);"),
  // ---- review 17 Dec: the legacy / restore joins pin their session; the note seams' whole row
  m('l-session', UL, MOVED_JOIN, 'const a = adj(axis).find((r) => r.subject_id === m.subject_id);'),
  m('w-restore-session', UL, NOTED_JOIN, 'const a = adj(axis).find((r) => r.subject_id === w.subject_id);'),
  m('fr-held-told', UL, 'until_at: hr[0].until_at, reason: remark ?? \'\', window_open: true, stage', "until_at: null, reason: remark ?? '', window_open: true, stage"),
  m('fr-held-told', UL, "stage: 'calibration', fresh: true, part };", "stage: 'group_calib', fresh: true, part };"),
  m('fr-held-told', UL, "cell: 'pm_buceo', subject_id: L.id, until_at: hr[0].until_at", "cell: 'x', subject_id: L.id, until_at: hr[0].until_at"),
  m('fr-open-note', UL, 'until_at: closeAt === null ? null : lateUtc(closeAt),', 'until_at: null,'),
  m('fr-open-note', UL, "stage: 'calibration', fresh: !!fresh, part };", "stage: 'group_calib', fresh: !!fresh, part };"),
  m('fr-open-note', UL, "cell: 'pm_buceo', subject_id: L.id, until_at: closeAt === null", "cell: 'x', subject_id: L.id, until_at: closeAt === null"),
  // ---- _tbox_writes_forget
  m('n-axis-key', UL, FORGET, FORGET.replace('x.axis === axis && ', '')),
  m('fr-forget-pot', UL, FORGET, FORGET.replace('x.axis === axis', "x.axis === 'perf'")),
  m('n-other-session-kept', UL, FORGET, FORGET.replace(' && ids.includes(x.session_id)', '')),
  // the Python loop forgets every axis of the call; the TS calls once per axis: the fresh path's pot call is the twin that no other row covers
  // (the Python edit is in the shared `_tbox_writes_forget`: it stops after the first axis for the unlock's forget AND the fresh forget, two TS call sites)
  mm('fr-forget-all', { [UL]: [["await forgetIds(s, 'perf', pmS); await forgetIds(s, 'pot', potS);", "await forgetIds(s, 'perf', pmS);"], [FORGET_POT, '']] }),
  // ---- review 17 Dec, second pass: the held pass's note row (the oracle's note hook now records subject_id and window_open), the plan order of `_tbox_written`, the box moves of a scope
  // nothing is locked in, and a forged key's reads (the key's business group, not the group's)
  m('fr-held-told', UL, "cell: 'pm_buceo', subject_id: L.id, until_at: hr[0].until_at", "cell: 'pm_buceo', subject_id: 0, until_at: hr[0].until_at"),
  m('fr-held-told', UL, "window_open: true, stage: 'calibration', fresh: true, part };", "window_open: false, stage: 'calibration', fresh: true, part };"),
  // `ORDER BY m.cycle_id, m.subject_id` (the primary-key order the first port guessed) and `ORDER BY a.id` (the TS has no adjustment id on a move: no sort at all is the twin)
  m('l-order-both-cycles', UL, MOVED_SORT, ".map(moveRow).sort((a, b) => a.cycle_id - b.cycle_id || a.subject_id - b.subject_id)) {"),
  m('l-order-both-cycles', UL, MOVED_SORT, '.map(moveRow)) {'),
  // `ORDER BY w.subject_id DESC`
  m('w-order-notes', UL, '.sort((a, b) => num(a.subject_id ?? 0, b.subject_id ?? 0))', '.sort((a, b) => num(b.subject_id ?? 0, a.subject_id ?? 0))'),
  // `_uw = db.execute if (locked_any or fresh)`: an unlock write in a scope nothing is locked in
  m('fr-unlocked-keeps-moves', UL, 'if (lockedAny) {\n      if (part === \'all\' || part === \'perf\') await s.unlockPerf', 'if (lockedAny || fresh) {\n      if (part === \'all\' || part === \'perf\') await s.unlockPerf'),
  // the tbox part's delete of the held moves is not behind `_uw`
  m('fr-tbox-unlocked-deletes-moves', UL, 'await s.deleteTboxMoves(periodId, cycleId, gk);\n    freshN', 'if (lockedAny) await s.deleteTboxMoves(periodId, cycleId, gk);\n    freshN'),
  // a forged key: the pot UPDATE and `_unlock_sessions` read the KEY's business group (`bg` is the group's, read only for the facts' locked_pot)
  m(['x-forged-key-unlock', 'x-forged-key-fresh'], UL, 'await s.unlockPot(cycleId, keyBg, gk)', 'await s.unlockPot(cycleId, bg, gk)'),
  m('x-forged-key-fresh', UL, 'const freshSess = fresh ? await s.sessionIds(periodId, cycleId, keyBg, gk)', 'const freshSess = fresh ? await s.sessionIds(periodId, cycleId, bg, gk)'),
  m(['x-forged-key-unlock', 'x-forged-key-fresh'], UL, 'const o = await s.sessionIds(periodId, cycleId, keyBg, gk);', 'const o = await s.sessionIds(periodId, cycleId, bg, gk);'),
];
