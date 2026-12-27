// Year-End 4e part 3: TS mutant rows, second half (Python MUTANTS rows from line 141 of test_yearend_4e.py to the end: the undo's check and apply, the Unlock gates before it,
// and the read gates under it). One row per Python row whose rule the TS holds, one exact-text edit each (a SQL clause has no text twin: the equivalent rule in the
// service or in the world's store port, a dropped clause is a dropped condition). Test: test/onehr-yearend-4e-mutants.test.ts.
import type { Edits, Mutant, PyOnly } from './yearend-4c-mutant-list';
const P = 'packs/performance/onehr/';
const R1 = `${P}yearend-tbox-r1-undo-service.ts`; const UL = `${P}yearend-calibration-unlock-service.ts`; const M2 = `${P}yearend-tbox-round2-model.ts`;
const WORLD = 'test/support/yearend-4e-world.ts';
const m = (tags: string | string[], file: string, from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [file]: [[from, to]] } });
const mm = (tags: string | string[], edits: Edits): Mutant => ({ tags: ([] as string[]).concat(tags), edits });

const REL_TABLES = "['leader_releases', 'result_releases', 'talent_releases']";
const BAND = 'row && row.adjusted_by === null && row.adjusted_band === m.band_to';

export const MUTANTS_B: Mutant[] = [
  // ---- _tb_r1_revert_check (L141-148)
  m('rv-released-leader', R1, 'if (roundReleased(p, ctx, members)) return [null,', 'if (false) return [null,'),
  m('rv-reason-stored', R1, 'return [{ ctx, pid, bg, key, label, reason }, null];', 'return [{ ctx, pid, bg, key, label, reason: unit }, null];'),
  m('rv-join-key', R1, 'return [{ ctx, pid, bg, key, label, reason }, null];', 'return [{ ctx, pid, bg, key: unit, label, reason }, null];'),
  m('rv-join-label', R1, 'Results are released for people of ${label}, so', 'Results are released for people of ${key}, so'),
  m(['rv-unit-lock', 'rv-refusal-text'], R1, 'locked ${label} on the Talent Box, so', 'locked ${label} on the Box, so'),
  m(['rv-refusal-text', 'r1-round2-refuses'], R1, 'is in Round 2, so its AI', 'is in Round 2 so its AI'),
  m('rv-refusal-text', R1, 'Results are released for people of', 'Results are released of'),
  // ---- the gates of the Unlock before the undo (L150-157)
  m('r1-released-refuses', UL, "if (await h.lateLeaderOut('pm_buceo', cycleId, gk, keyBg)) return", "if (false && await h.lateLeaderOut('pm_buceo', cycleId, gk, keyBg)) return"),
  m('higher-before-r1', UL, '  if (hi) {\n    const w = ', '  if (false) {\n    const w = '),
  m('r1-refuse-running', UL, "if (!lockedAny && running) return [false, part === 'tbox'", "if (false) return [false, part === 'tbox'"),
  m('r1-running-no-days', UL, '    if (!running) {\n      daysN = daysClean(days);', '    if (true) {\n      daysN = daysClean(days);'),
  m('r1-after-seat', UL, 'if (!leaders.length) return [false, `${name} has nobody', 'if (false) return [false, `${name} has nobody'),
  m('r1-after-days', UL, 'if (daysN === null) return [false, `Say how many', 'if (false) return [false, `Say how many'),
  m('r1-after-reason', UL, 'if (bad) return [false, bad];', 'if (false) return [false, bad];'),
  m('r1-after-pass', UL, 'if (why) { s.rollback();', 'if (false) { s.rollback();'),
  // ---- the group's active filter (L157)
  m('lu-group-active', 'packs/performance/onehr/yearend-calibration-group-service.ts', '.filter((x) => x.active === 1)) {', '.filter((x) => true)) {'),
  // ---- the read gates under it: label, ctx, round state (L158-164)
  m('rv-label', M2, 'return p.companyShort(company) || p.displayCompany(bg, company) || company;', 'return p.displayCompany(bg, company) || company;'),
  m('rv-label-no-request', M2, 'if (company && (p.hasRequestContext?.() ?? true)) {', 'if (company) {'),
  m('rv-ctx-name', M2, 'Nobody in ${p.displayBg(bg) || bg} is in', 'Nobody in ${bg} is in'),
  m('rv-ctx-none', M2, 'if (ctx) return [ctx, null];', 'return [ctx!, null];'),
  m('r1-round2-state', M2, "if (!row || row.actual_pct === null) return 'none';", "if (!row || false) return 'none';"),
  m('r1-round2-state', M2, "if (row.locked_at) return 'locked';", "if (false) return 'locked';"),
  m('r1-round2-state', M2, 'if (row.mode) {', 'if (row.mode || row.curve_before) {'),
  // ---- the Round 2 rows and the unit locks (L165-168): the clause is a condition in the model / the world's port
  m('rv-round2-open', M2, 'members.filter((m) => have.has(m))', 'members.filter((m) => !have.has(m))'),
  m('rv-round2-own-bg', M2, '.filter((r) => r.business_group === bg).map', '.filter((r) => bg !== undefined).map'),
  m('rv-round2-period', WORLD, 'rounds: (pid) => rounds().filter((r) => r.period_id === pid)', 'rounds: (pid) => rounds().filter((r) => pid !== undefined)'),
  m('rv-unit-lock-period', WORLD, 't.talent_box_bu_locks.filter((r) => r.period_id === pid && r.business_group === bg)', 't.talent_box_bu_locks.filter((r) => pid !== undefined && r.business_group === bg)'),
  // ---- _tb_round_released (L169-177)
  m(['rv-released-own-unit', 'r1-released-own-unit'], M2, "members.includes(x.company || '')", 'true'),
  m('rv-released-own-unit', M2, "members.includes(x.company || '')", "!members.includes(x.company || '')"),
  m('rv-released-leader', WORLD, REL_TABLES, "['result_releases', 'talent_releases']"),
  m('rv-released-result', WORLD, REL_TABLES, "['leader_releases', 'talent_releases']"),
  m('rv-released-talent', WORLD, REL_TABLES, "['leader_releases', 'result_releases']"),
  m('rv-released-cycle', WORLD, 'cy.has(r.cycle_id) && set.has(', 'cy.has(r.cycle_id) && false && set.has('),
  m('rv-released-cycle', M2, '[ctx.period!.id, ctx.cycle_id as number]', '[ctx.cycle_id as number, ctx.cycle_id as number]'),
  m('rv-released-cycle', M2, '[ctx.period!.id, ctx.cycle_id as number]', '[ctx.period!.id, ctx.period!.id]'),
  // ---- _tb_r1_revert_apply: the writes (L178-214)
  // Python's `ses` is one expression for both axes: one row editing both. The pot half alone survives (no case reaches an apply with the Talent Box session absent): a case gap, reported.
  mm('rv-no-session', { [R1]: [['perf: ctx.pm_session ? (', 'perf: true ? ('], ['pot: ctx.pot_session ? (', 'pot: true ? (']] }),
  m('rv-axis-table', R1, 'const sid = sessions[m.axis];', "const sid = sessions[m.axis === 'perf' ? 'pot' : 'perf'];"),
  m('rv-own-unit-moves', WORLD, 'r.business_group === bg && r.company === company && !r.reverted_at).sort', 'r.business_group === bg && company !== undefined && !r.reverted_at).sort'),
  m('rv-own-period-moves', WORLD, 'live(\'tb_r1_autofit_moves\').filter((r) => r.period_id === pid && ', "live('tb_r1_autofit_moves').filter((r) => pid !== undefined && "),
  m('rv-skip-reverted-move', WORLD, 'r.company === company && !r.reverted_at).sort((a, b) => a.id - b.id)', 'r.company === company).sort((a, b) => a.id - b.id)'),
  m('rv-no-row-closed', R1, '} else if (row) {', '} else if (true) {'),
  m('rv-band-differs-kept', R1, BAND, 'row && row.adjusted_by === null'),
  m('rv-human-kept', R1, BAND, 'row && row.adjusted_band === m.band_to'),
  mm(['rv-human-kept', 'rv-band-differs-kept'], { [R1]: [[BAND, 'row']] }),
  m('rv-msg', R1, 'undone++; changed.add', 'undone += 2; changed.add'),
  m('rv-kept-msg', R1, 'kept++;', 'kept += 2;'),
  m(['rv-prerun', 'rv-changed-set'], R1, 'undone++; changed.add(m.subject_id);', 'undone++;'),
  m('rv-changed-set', R1, 'changed.add(m.subject_id);', 'changed.add(m.id);'),
  m('rv-human-kept', R1, 'kept++;\n        await store.markMove(m.id, me.id, true);', 'kept++;\n        await store.markMove(m.id, me.id, false);'),
  m('rv-move-reverted', R1, 'undone++; changed.add(m.subject_id);\n        await store.markMove(m.id, me.id, false);', 'undone++; changed.add(m.subject_id);'),
  // kept branch (markMove(..., true)): no Python row, so no mutant here (known case gap: not oracle-visible)
  m('rv-no-row-closed', R1, '} else {\n        await store.markMove(m.id, me.id, false);\n      }', '} else {\n      }'),
  m('rv-all-kept-no-prerun', R1, 'if (changed.size) await hooks.preRun', 'if (true) await hooks.preRun'),
  m('rv-sorted', R1, '[...changed].sort((a, b) => a - b)', '[...changed]'),
  m('rv-prerun', R1, "'talent_box_move');", "'talent_box_moved');"),
  m('rv-prerun', R1, 'await hooks.preRun(pid,', 'await hooks.preRun(ctx.cycle_id as number,'),
  m('rv-fit-reverted', WORLD, 'x.business_group === bg && x.company === company)) { r.reverted_at', 'x.business_group === bg)) { r.reverted_at'),
  m('rv-reason-stored', R1, 'await store.markFit(pid, bg, key, me.id, reason);', "await store.markFit(pid, bg, key, me.id, '');"),
  m('rv-no-via', R1, 'const via = prep.via ? `', 'const via = true ? `'),
  m('r1-via', R1, 'with the late pass for ${prep.via}`', 'with the late pass for ${prep.via} `'),
  m('rv-msg-singular', R1, "${undone} move${S(undone)} back, ${kept} kept (the BG CEO's own)", "${undone} move${'s'} back, ${kept} kept (the BG CEO's own)"),
  m('rv-kept-msg', R1, "back${kept ? `, ${kept} kept as the BG CEO's own` : ''}).`", 'back).`'),
  m('rv-msg-singular', R1, '(${undone} move${S(undone)} back${kept', "(${undone} move${'s'} back${kept"),
  m('rv-audit', R1, "'tb_r1_autofit_revert', detail", "'tb_r1_autofit_reverted', detail"),
  m('rv-audit', R1, "store.log(me.id, 'tb_r1_autofit_revert'", "store.log(null as never, 'tb_r1_autofit_revert'"),
];

export const EQUIVALENT_B: Mutant[] = [];
export const PYTHON_ONLY_B: PyOnly[] = [];
