import type { Mutant } from './yearend-4c-mutant-list';

// Year-End 4f part 2, list A: the TS twins of scripts/onehr-parity/tests/test_yearend_4f.py MUTANTS for `_unlock_scope` (tier bugrp): the part and its offer, the unlock writes under the
// fresh paths, the Talent Box only branch, the other parts, the held pass and the notes, the rollbacks, the audit and the messages. One row per DISTINCT Python edit (a Python edit with
// several guards is one row with all its tags); a row edits the RULE the TS holds, one text edit each (list B and C: the store, the fresh service, the TS-only rows and the proofs).
const P = 'packs/performance/onehr/';
const UL = `${P}yearend-calibration-unlock-service.ts`;
const WORLD = 'test/support/yearend-4f-world.ts';
const m = (tags: string | string[], file: string, from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [file]: [[from, to]] } });

const PART = "const part = (typeof parts === 'string' ? (parts || 'all').trim() : parts == null ? 'all' : null) as UnlockPart;";
const REFUSE = "if (fresh) { /* no refusal */ } else if (!lockedAny && running)";
const LOCKANY = 'lockedAny = await s.tboxLockAny(periodId, cycleId, gk);';
const FORGET_PERF = "if (part === 'all' || part === 'perf') await forgetIds(s, 'perf', o.pm);";
const FORGET_POT = "if (part === 'all' || part === 'pot') await forgetIds(s, 'pot', o.pot);";
const FRESH_AXES = "const pmS = part === 'pot' ? [] : freshSess.pm; const potS = part === 'perf' ? [] : freshSess.pot;";
const FRESH_CALL = "freshCopyAndClear(s, { cycleId, part: 'bugrp', scopeKey: gk, byAdmin: u.id, pmSessions: pmS, potSessions: potS });";
const NOTE_FORGET = "await forgetIds(s, 'perf', pmS); await forgetIds(s, 'pot', potS);";
const TBOX_FORGET = "await forgetIds(s, 'perf', freshSess.pm); await forgetIds(s, 'pot', freshSess.pot);";
const FRESH_N = 'freshN = heldRows.length + tboxUndone.restore.length + tboxUndone.legacy.length;';
const REFRESH_LOCKED = "if (lockedAny) await h.recordRefreshAxes(periodId, ids.map((p) => p.id), 'calib_unlock_bugrp', u.id, refreshAxes);";
const HELD_ROW = "const row: LateRow = { id: null, cycle_id: cycleId, user_id: L.id, cell: 'pm_buceo', subject_id: L.id, until_at: hr[0].until_at, reason: remark ?? '', window_open: true, stage: 'calibration', fresh: true, part };";
const OPEN_ROW = "const row: LateRow = { id: null, cycle_id: cycleId, user_id: L.id, cell: 'pm_buceo', subject_id: L.id, until_at: closeAt === null ? null : lateUtc(closeAt),\n        reason: remark ?? '', window_open: true, stage: 'calibration', fresh: !!fresh, part };";
const R1_APPLY = 'if (h.r1) for (const prep of r1Preps) r1Said.push(await h.r1.revertApply(u as MoveUser & { id: number }, prep));';
const BELOW = 'const below = tboxUndone.restore.length - back + tboxUndone.legacy.length;';
const UNDONE = "const undone = [back ? `${back} back to the move the lock replaced` : '', below ? `${below} back to the band below` : ''].filter((w) => w).join('; ');";
const TBOX_MSG_OPEN = "${back || below ? `, and what their last Talent Box lock wrote is undone: ${undone}` : ''}";
const PASS_REFUSED = "if (why) { s.rollback(); return [false, `${why} Nothing was unlocked.`]; }";

export const MUTANTS_A: Mutant[] = [
  // ---- _unlock_scope: the part and its offer
  m('x-part-invalid', UL, 'if (!UNLOCK_PARTS.includes(part)) return [false,', 'if (false) return [false,'),
  m('fr-parts-default', UL, PART, PART.replace("(parts || 'all').trim()", "(parts || 'all')")),
  m('fr-parts-default', UL, PART, PART.replace("(parts || 'all').trim()", 'parts.trim()')),
  m('x-part-invalid', UL, PART, PART.replace("parts == null ? 'all' : null", "'all'")),
  m(['fr-parts-need-both', 'fr-parts-need-named', 'fr-tbox-needs-other-lock'], UL, 'if (!offer.includes(part)) return [false,', 'if (false) return [false,'),
  m('fr-all-needs-no-name', UL, "if (part !== 'all') {\n", 'if (true) {\n'),
  m('fr-tbox-lock-holder', UL, LOCKANY, 'lockedAny = false;'),
  m(['fr-tbox-unlocked-closed', 'fr-tbox-unlocked-open'], UL, LOCKANY, 'lockedAny = true;'),
  m('fr-tbox-unlocked-open', UL, "if (!lockedAny && !closed) return [false, `${name}'s Talent Box isn't locked", "if (false) return [false, `${name}'s Talent Box isn't locked"),
  m('fr-running-fresh-ok', UL, REFUSE, 'if (false) { /* no refusal */ } else if (!lockedAny && running)'),
  m('fr-running-nofresh-refused', UL, REFUSE, 'if (true) { /* no refusal */ } else if (!lockedAny && running)'),
  m(['fr-running-nofresh-refused', 'fr-running-fresh-ok'], UL, REFUSE, 'if (!fresh) { /* no refusal */ } else if (!lockedAny && running)'),
  m('fr-tbox-running-unlocked', UL, "return [false, part === 'tbox' ? `", 'return [false, false ? `'),
  // ---- the unlock writes the fresh paths sit on
  m('fr-box-lock-goes', UL, 'await s.deleteTboxLocks(periodId, cycleId, gk);\n      await s.deleteTboxMoves(periodId, cycleId, gk);\n      const o', 'await s.deleteTboxMoves(periodId, cycleId, gk);\n      const o'),
  m('fr-held-go', UL, 'await s.deleteTboxMoves(periodId, cycleId, gk);\n      const o', 'const o'),
  m('fr-box-lock-cycles', UL, 'async deleteTboxLocks(pid, cid, key) { swap(locks, locks.filter((x) => !((x.cycle_id === pid || x.cycle_id === cid)', 'async deleteTboxLocks(pid, cid, key) { swap(locks, locks.filter((x) => !((x.cycle_id === pid || x.cycle_id === pid)'),
  // the Python (cid, cid) edit hits both tables; the case's box lock is on the cycle id and its held moves on the period id, so the moves table is the one that tells it from the original (the locks twin is a gap, list C)
  m('fr-box-lock-cycles', UL, 'async deleteTboxMoves(pid, cid, key) { swap(moves, moves.filter((x) => !((x.cycle_id === pid || x.cycle_id === cid)', 'async deleteTboxMoves(pid, cid, key) { swap(moves, moves.filter((x) => !((x.cycle_id === cid || x.cycle_id === cid)'),
  m('n-nofresh-forget', UL, FORGET_PERF, "if (part === 'all') await forgetIds(s, 'perf', o.pm);"),
  m('n-nofresh-forget', UL, FORGET_POT, "if (part === 'all') await forgetIds(s, 'pot', o.pot);"),
  m('n-nofresh-forget', UL, FORGET_POT, "await forgetIds(s, 'pot', o.pot);"),
  m('n-nofresh-forget', UL, FORGET_PERF, "await forgetIds(s, 'perf', o.pm);"),
  m('n-nofresh-forget', UL, 'if (lockedAny) {\n      if (part ===', 'if (false) {\n      if (part ==='),
  m('fr-no-unlock-writes', UL, 'if (lockedAny) {\n      if (part ===', 'if (true) {\n      if (part ==='),
  m(['fr-tbox-lock-holder', 'fr-tbox-unlocked-closed'], UL, LOCKANY, 'lockedAny = (await s.tboxLockAny(periodId, cycleId, gk)) || lockedAny;'),
  m('fr-all-one-table', UL, 'let lockedAny = !!(lockedPm || lockedPot);', 'let lockedAny = !!(lockedPm && lockedPot);'),
  // ---- the Talent Box only + Start fresh branch
  m('p-nofresh', UL, "if (fresh && part === 'tbox') {\n", "if (part === 'tbox') {\n"),
  m('fr-tbox', UL, "if (fresh && part === 'tbox') {\n", 'if (false) {\n'),
  m('l-moves-cycle', UL, 'return moves.filter((x) => (x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key).map(moveRow)\n', 'return moves.filter((x) => (x.cycle_id === pid || x.cycle_id === pid) && x.scope_key === key).map(moveRow)\n'),
  m('l-moves-cycle', UL, 'return moves.filter((x) => (x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key).map(moveRow)\n', 'return moves.filter((x) => (x.cycle_id === cid || x.cycle_id === cid) && x.scope_key === key).map(moveRow)\n'),
  m('l-moves-scope', UL, 'return moves.filter((x) => (x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key).map(moveRow)\n', 'return moves.filter((x) => (x.cycle_id === pid || x.cycle_id === cid)).map(moveRow)\n'),
  m(['fr-tbox-undo', 'fr-tbox-copy'], UL, 'tboxUndone = await tboxWritten(s, freshSess, periodId, cycleId, gk);', 'tboxUndone = { restore: [], legacy: [] };'),
  m('fr-tbox-copy', UL, "part: 'bugrp_tbox'", "part: 'bugrp'"),
  m('fr-tbox-copy', UL, "part: 'bugrp_tbox', scopeKey: gk,", "part: 'bugrp_tbox', scopeKey: '',"),
  m('fr-tbox-keeps-tables', UL, 'pmSessions: [], potSessions: [], pre: {', 'pmSessions: freshSess.pm, potSessions: freshSess.pot, pre: {'),
  m('fr-tbox-keeps-tables', UL, 'pmSessions: [], potSessions: [], pre: {', 'pmSessions: freshSess.pm, potSessions: [], pre: {'),
  m('fr-tbox-copy', UL, 'tbox_moves: heldRows,', 'tbox_moves: [],'),
  m('fr-tbox-copy', UL, 'tbox_written: tboxUndone.restore.map((r) => ({ axis: r.axis, row: r.row, prev: r.prev })),', 'tbox_written: [],'),
  m('fr-tbox-copy', UL, 'tbox_written: tboxUndone.restore.map((r) => ({ axis: r.axis, row: r.row, prev: r.prev })),', 'tbox_written: tboxUndone.restore.map((r) => ({ axis: r.axis, row: r.row })),'),
  m('fr-tbox-copy', UL, 'tbox_written_legacy: tboxUndone.legacy.map((r) => ({ axis: r.axis, row: r.row })) } });', 'tbox_written_legacy: [] } });'),
  m('fr-tbox-undo', UL, 'await tboxWrittenUndo(s, tboxUndone);', ''),
  m('fr-forget-tbox', UL, TBOX_FORGET, ''),
  m('fr-forget-tbox', UL, TBOX_FORGET, "await forgetIds(s, 'perf', freshSess.pm); await forgetIds(s, 'pot', []);"),
  m('fr-forget-tbox', UL, TBOX_FORGET, "await forgetIds(s, 'perf', freshSess.pot); await forgetIds(s, 'pot', freshSess.pm);"),
  m('fr-tbox-moves', UL, 'await s.deleteTboxMoves(periodId, cycleId, gk);\n    freshN', 'freshN'),
  m('fr-tbox-moves', UL, 'async deleteTboxMoves(pid, cid, key) { swap(moves, moves.filter((x) => !((x.cycle_id === pid || x.cycle_id === cid)', 'async deleteTboxMoves(pid, cid, key) { swap(moves, moves.filter((x) => !((x.cycle_id === pid || x.cycle_id === pid)'),
  m('fr-audit-count', UL, FRESH_N, 'freshN = tboxUndone.restore.length + tboxUndone.legacy.length;'),
  m('fr-audit-count', UL, FRESH_N, 'freshN = heldRows.length + tboxUndone.legacy.length;'),
  m('fr-audit-count', UL, FRESH_N, 'freshN = heldRows.length + tboxUndone.restore.length;'),
  // ---- the other parts' Start fresh
  m('fr-all', UL, '} else if (fresh) {\n    // only the axis', '} else if (false) {\n    // only the axis'),
  m('fr-axis-perf', UL, FRESH_AXES, "const pmS = part === 'pot' ? [] : freshSess.pm; const potS = freshSess.pot;"),
  m('fr-axis-perf', UL, FRESH_AXES, "const pmS = part === 'pot' || part === 'perf' ? [] : freshSess.pm; const potS = freshSess.pot;"),
  m('fr-axis-pot', UL, FRESH_AXES, "const pmS = freshSess.pm; const potS = part === 'perf' ? [] : freshSess.pot;"),
  m('fr-axis-pot', UL, FRESH_AXES, "const pmS = freshSess.pm; const potS = part === 'perf' || part === 'pot' ? [] : freshSess.pot;"),
  m('fr-copy', UL, FRESH_CALL, FRESH_CALL.replace("part: 'bugrp'", 'part')),
  m('fr-copy', UL, FRESH_CALL, FRESH_CALL.replace('{ cycleId,', '{ cycleId: periodId,')),
  m(['fr-axis-perf', 'fr-axis-pot', 'fr-all'], UL, FRESH_CALL, FRESH_CALL.replace('pmSessions: pmS, potSessions: potS', 'pmSessions: potS, potSessions: pmS')),
  m('fr-forget-fresh', UL, NOTE_FORGET, ''),
  m(['fr-forget-fresh', 'fr-forget-pot'], UL, NOTE_FORGET, "await forgetIds(s, 'perf', pmS); await forgetIds(s, 'pot', []);"),
  m(['fr-forget-fresh', 'fr-forget-perf'], UL, NOTE_FORGET, "await forgetIds(s, 'perf', []); await forgetIds(s, 'pot', potS);"),
  m(['fr-forget-perf', 'fr-forget-pot'], UL, NOTE_FORGET, "await forgetIds(s, 'perf', freshSess.pm); await forgetIds(s, 'pot', freshSess.pot);"),
  m(['fr-refresh-fresh', 'fr-unlocked-still-clears'], UL, 'else if (fresh) await h.recordRefreshAxes(', 'else if (false) await h.recordRefreshAxes('),
  m('p-nofresh', UL, REFRESH_LOCKED, REFRESH_LOCKED.replace('if (lockedAny)', 'if (lockedAny && fresh)')),
  m('fr-refresh-axes', UL, "const refreshAxes = PART_AXES[part] ?? ['pm', 'pot'];", "const refreshAxes = ['pm', 'pot'];"),
  // ---- the held pass and the notes (fresh flag and part reach the leader's note)
  m('fr-held-nofresh', UL, 'if (fresh) {\n          const row: LateRow', 'if (true) {\n          const row: LateRow'),
  m('fr-held-told', UL, 'if (fresh) {\n          const row: LateRow', 'if (false) {\n          const row: LateRow'),
  m('fr-held-note-part', UL, HELD_ROW, HELD_ROW.replace('fresh: true, part }', "fresh: true, part: 'all' }")),
  m('fr-held-told', UL, HELD_ROW, HELD_ROW.replace('fresh: true, part }', 'fresh: false, part }')),
  m('fr-held-told', UL, "heldTold.push([row, L, await h.latePostNote(row, L.full_name ?? '')]);", 'void row;'),
  m('p-nofresh', UL, 'row.fresh = !!fresh; row.part = part;', 'row.fresh = true; row.part = part;'),
  m('fr-given-fresh-flag', UL, 'row.fresh = !!fresh; row.part = part;', 'row.fresh = false; row.part = part;'),
  m('fr-given-part', UL, 'row.fresh = !!fresh; row.part = part;', "row.fresh = !!fresh; row.part = 'all';"),
  m('fr-open-note', UL, OPEN_ROW, OPEN_ROW.replace('fresh: !!fresh, part }', 'fresh: false, part }')),
  m('fr-open-note-part', UL, OPEN_ROW, OPEN_ROW.replace('fresh: !!fresh, part }', "fresh: !!fresh, part: 'all' }")),
  m('fr-held-told', UL, '[...given, ...told, ...heldTold]', '[...given, ...told]'),
  // ---- rollbacks
  m('x-pass-rollback', UL, PASS_REFUSED, 'if (why) { return [false, `${why} Nothing was unlocked.`]; }'),
  m(['r-tx-rollback', 'fr-rollback'], UL, '} catch (e) { s.rollback(); throw e; }\n  const axes', '} catch (e) { throw e; }\n  const axes'),
  m('r-refresh-once', UL, 'if (!fresh) if (r1Preps.length && !lockedAny)', 'if (r1Preps.length && !lockedAny)'),
  m('r-refresh-nofresh', UL, 'if (!fresh) if (r1Preps.length && !lockedAny)', 'if (!fresh) if (r1Preps.length)'),
  // ---- the audit and the messages
  m('fr-audit', UL, '; started fresh: ${freshN} saved row${', '; started fresh: ${freshN} row${'),
  m(['fr-tbox-open-window', 'fr-open-note'], UL, '} else {\n    const closeAt = parseWhen(', '} else if (false) {\n    const closeAt = parseWhen('),
  m('fr-open-no-days', UL, 'if (closed) {\n    const when = whenDisp(', 'if (true) {\n    const when = whenDisp('),
  m('fr-running-no-days', UL, 'if (!running) {\n      daysN = daysClean(days);', 'if (true) {\n      daysN = daysClean(days);'),
  m('x-super', UL, "if (!isSuper(u)) throw new Error('aborted:403');\n  const bg", "if (false) throw new Error('aborted:403');\n  const bg"),
  m('x-not-locked', UL, "else if (!lockedAny && !closed) return [false, `${name} isn't locked.`];", "else if (false) return [false, `${name} isn't locked.`];"),
  m('x-higher', UL, 'if (hi) {\n    const w', 'if (false) {\n    const w'),
  m('x-released', UL, "if (await h.lateLeaderOut('pm_buceo', cycleId, gk, keyBg)) return", "if (false && await h.lateLeaderOut('pm_buceo', cycleId, gk, keyBg)) return"),
  m('x-days', UL, 'if (daysN === null) return [false, `Say how many days', 'if (false) return [false, `Say how many days'),
  m('x-remark', UL, 'if (bad) return [false, bad];', 'if (false) return [false, bad];'),
  m('x-remark-norm', UL, "const remark = (pyStrip(remarkIn ?? '').split(/\\s+/).filter(Boolean).join(' ')) || null;", "const remark = (remarkIn ?? '') || null;"),
  m('x-no-seat', UL, 'if (!leaders.length) return [false,', 'if (false) return [false,'),
  m('x-pass-text', UL, PASS_REFUSED, 'if (why) { s.rollback(); return [false, why]; }'),
  m(['r-both', 'r-both-tbox'], UL, R1_APPLY, 'void 0;'),
  m('r-whole-step', UL, 'if (why || !prep) return [false, `Nothing was unlocked.', 'if (false) return [false, `Nothing was unlocked.'),
  m(['n-nofresh-tbox', 'fr-tbox-keeps-tables'], UL, "if (part === 'tbox') {\n    await s.deleteTboxLocks(", "if (false) {\n    await s.deleteTboxLocks("),
  m('fr-msg-plural', UL, 'saved row${freshN === 1 ?', "saved row${false ?"),
  m('fr-msg-plural', UL, 'saved row${freshN === 1 ?', 'saved row${freshN === 2 ?'),
  m('p-nofresh', UL, 'const freshSaid = fresh ? `', 'const freshSaid = true ? `'),
  m('p-nofresh', UL, "if (fresh && part !== 'tbox') {\n    msg +=", "if (part !== 'tbox') {\n    msg +="),
  m('fr-tbox-msg', UL, "if (fresh && part !== 'tbox') {\n    msg +=", 'if (fresh) {\n    msg +='),
  m(['fr-msg-perf', 'fr-msg-pot'], UL, "${part === 'perf' ? 'performance' : 'potential'} moves are cleared", "${part === 'perf' ? 'potential' : 'performance'} moves are cleared"),
  m('fr-msg-empty-axis', UL, "part !== 'all' && freshN ?", "part !== 'all' ?"),
  m('fr-msg-fresh', UL, "part !== 'all' && freshN ?", 'freshN ?'),
  m('fr-msg-empty', UL, ": freshN ? ' It starts fresh: its moves and remarks", ": true ? ' It starts fresh: its moves and remarks"),
  m('fr-msg-empty', UL, ": ' It had no moves or remarks to clear';", ": '';"),
  m('fr-msg-empty', UL, ": ' It had no moves or remarks to clear';", ": ' It had no moves to clear';"),
  m('fr-tbox-msg-parts', UL, 'const back = tboxUndone.restore.filter((r) => r.prev !== null).length;', 'const back = tboxUndone.restore.filter((r) => r.prev === null).length;'),
  m('fr-tbox-msg-parts', UL, BELOW, 'const below = tboxUndone.restore.length - back;'),
  m('fr-tbox-msg-parts', UL, BELOW, 'const below = tboxUndone.restore.length + back + tboxUndone.legacy.length;'),
  m('fr-tbox-msg-parts', UL, BELOW, 'const below = tboxUndone.legacy.length;'),
  m('fr-tbox-msg-parts', UL, TBOX_MSG_OPEN, TBOX_MSG_OPEN.replace('back || below', 'back && below')),
  m('fr-tbox-msg-parts', UL, TBOX_MSG_OPEN, TBOX_MSG_OPEN.replace('back || below', 'back')),
  m('fr-tbox-msg-parts', UL, TBOX_MSG_OPEN, TBOX_MSG_OPEN.replace('back || below', 'below')),
  m('fr-tbox-msg-parts', UL, UNDONE, UNDONE.replace("[back ? `${back} back to the move the lock replaced` : '',", '[`${back} back to the move the lock replaced`,')),
  m('fr-tbox-msg-parts', UL, UNDONE, UNDONE.replace("below ? `${below} back to the band below` : ''", '`${below} back to the band below`')),
  m('fr-tbox-msg-parts', UL, UNDONE, UNDONE.replace(".join('; ')", ".join(', ')")),
  m('fr-all-tail', UL, "else if (part !== 'tbox') msg +=", "else if (part === 'tbox') msg +="),
  m('fr-all-tail', UL, "lock again${fresh ? '' : '; what they moved stays'}", "lock again${'; what they moved stays'}"),
  m('fr-tbox-tail', UL, "${fresh ? '; their held moves are cleared' : '; their placements stay'}", "${'; their placements stay'}"),
  m('p-tbox-tail', UL, "${fresh ? '; their held moves are cleared' : '; their placements stay'}", "${'; their held moves are cleared'}"),
  m('fr-pot', UL, "pot: 'calibration_unlock_pot_tbox'", "pot: 'calibration_unlock_perf_tbox'"),
  m('fr-perf', UL, "perf: 'calibration_unlock_perf_tbox'", "perf: 'calibration_unlock_pot_tbox'"),
  m('fr-tbox', UL, "tbox: 'calibration_unlock_tbox'", "tbox: 'calibration_unlock_both'"),
  // ---- _unlock_parts_offer / _unlock_tbox_locked
  m('fr-parts-need-both', UL, 'const named = !!(lockedPm && lockedPot && grp.calibrator_id', 'const named = !!(lockedPm || lockedPot && grp.calibrator_id'),
  m('fr-parts-need-both', UL, 'const named = !!(lockedPm && lockedPot && grp.calibrator_id', 'const named = !!(grp.calibrator_id'),
  m('fr-parts-need-named', UL, ' && await s.calibTboxNamed(grp.calibrator_id));', ');'),
  m('fr-parts-need-named', UL, ' && await s.calibTboxNamed(grp.calibrator_id));', ' && !(await s.calibTboxNamed(grp.calibrator_id)));'),
  m('fr-tbox-needs-other-lock', UL, 'by.length === 2 && by.every((x) => !!x) && !(', 'by.length === 2 && !('),
  m('fr-tbox-needs-other-lock', UL, 'by.length === 2 && by.every((x) => !!x) && !(grp.calibrator_id !== null && by.includes(grp.calibrator_id));', 'by.length === 2 && by.every((x) => !!x);'),
  m('fr-tbox-needs-other-lock', UL, 'UNLOCK_PARTS.filter((p) => p !== \'tbox\' || tboxOk)', 'UNLOCK_PARTS.filter(() => true)'),
  m('fr-tbox', UL, 'UNLOCK_PARTS.filter((p) => p !== \'tbox\' || tboxOk)', "UNLOCK_PARTS.filter((p) => p !== 'tbox')"),
  m('fr-tbox', UL, "async perfSession(pid, key) { return t.sessions.perf.find((x) => x.cycle_id === pid && x.tier", "async perfSession(pid, key) { return t.sessions.perf.find((x) => x.cycle_id === cycleId && x.tier"),
  m('fr-tbox-lock-holder', UL, 'async tboxLockAny(pid, cid, key) { return locks.some((x) => (x.cycle_id === pid || x.cycle_id === cid)', 'async tboxLockAny(pid, cid, key) { return locks.some((x) => (x.cycle_id === pid || x.cycle_id === pid)'),
  m('fr-tbox-lock-holder', UL, 'async tboxLockAny(pid, cid, key) { return locks.some((x) => (x.cycle_id === pid || x.cycle_id === cid)', 'async tboxLockAny(pid, cid, key) { return locks.some((x) => (x.cycle_id === cid || x.cycle_id === cid)'),
  m('fr-tbox-lock-scope', UL, 'return locks.some((x) => (x.cycle_id === pid || x.cycle_id === cid) && x.scope_key === key); },', 'return locks.some((x) => (x.cycle_id === pid || x.cycle_id === cid)); },'),
  m('x-forged-key', UL, 'by.length === 2 && by.every', 'by.length >= 0 && by.every'),
  // a dropped calib_tbox_locks table reads as no lock (`except OperationalError: return None`): the world's store port holds that catch
  m('fr-tbox-no-table', WORLD, "(missing.has('calib_tbox_locks') ? false : origLockAny(pid, cid, key))", "(missing.has('calib_tbox_locks') ? (() => { throw namedError('OperationalError'); })() : origLockAny(pid, cid, key))"),
];
