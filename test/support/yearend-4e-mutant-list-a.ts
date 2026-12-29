import type { Mutant, PyOnly } from './yearend-4c-mutant-list';

// Year-End 4e part 3, list A: the twins of scripts/onehr-parity/tests/test_yearend_4e.py EQUIVALENT (all 22 rows) and MUTANTS up to line 140 (the unlock's undo, the late units and
// the scope, and the revert's guards up to the Round 2 rows). A row edits the RULE the TS holds: SQL text has no text twin, so a dropped clause is a dropped condition
// (in the service, or in the world's store port where the Python clause is in the store's SQL).
const P = 'packs/performance/onehr/';
const R1 = `${P}yearend-tbox-r1-undo-service.ts`;
const UL = `${P}yearend-calibration-unlock-service.ts`;
const M2 = `${P}yearend-tbox-round2-model.ts`;
const WORLD = 'test/support/yearend-4e-world.ts';
const m = (tags: string | string[], file: string, from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [file]: [[from, to]] } });

const IFC = 'if (closed && posted.size) {';
const REFUSAL = 'return [false, `Nothing was unlocked. ${why} Untick its undo to unlock alone.`];';
const VIA = 'prep.via = leaders.map((L) => L.employee_id || String(L.id)).join(\', \');';
const REFRESH = "if (r1Preps.length && !lockedAny) await h.recordRefreshAxes(periodId, ids.map((p) => p.id), 'calib_unlock_bugrp', u.id, PART_AXES[part] ? [...PART_AXES[part]!] : ['pm', 'pot']);";
const AUTO_FITS = "live('tb_r1_fit_done').filter((r) => r.period_id === pid && r.business_group === bg && r.auto === 1 && !r.reverted_at).map(";
const FIT_EXISTS = "live('tb_r1_fit_done').some((r) => r.period_id === pid && r.business_group === bg && r.company === company && r.auto === 1 && !r.reverted_at)";
const LOCKS = 'members.some((m) => buLocks.has(m)) || roundLocked(p, ctx, members) || ctx.pm_session?.locked_at || ctx.pot_session?.locked_at';
const ROUND2 = "roundRowsOf(p, pid, bg, members).some((r) => ['open', 'due'].includes(roundState(p, r)))";

export const MUTANTS_A: Mutant[] = [
  // ---- _unlock_scope: when and what it undoes
  m('r1-reason', UL, 'revertCheck(u, keyBg, x.unit, remark)', 'revertCheck(u, keyBg, x.unit, reason)'),
  m('r1-undo', UL, IFC, 'if (false) {'),
  m('r1-closed-only', UL, IFC, 'if (posted.size) {'),
  m('r1-undo', UL, 'if (!posted.has(x.unit)) continue;', 'if (posted.has(x.unit)) continue;'),
  m(['r1-covered-only', 'r1-lock-own-unit'], UL, 'if (!posted.has(x.unit)) continue;', 'if (!posted.has(x.unit)) void 0;'),
  m('r1-undo', UL, 'for (const x of await h.r1.lateUnits(keyBg, gk)) {', 'for (const x of await h.r1.lateUnits(keyBg, String(grp.id))) {'),
  m(['r1-lock-refuses', 'r1-whole-step'], UL, 'if (why || !prep) return [false, `Nothing was unlocked.', 'if (false) return [false, `Nothing was unlocked.'),
  m('r1-refusal-text', UL, REFUSAL, 'return [false, why];'),
  m('r1-refusal-text', UL, REFUSAL, 'return [false, `Nothing was unlocked. ${why}`];'),
  m('r1-refusal-text', UL, REFUSAL, 'return [false, `Nothing was unlocked. Untick its undo to unlock alone.`];'),
  m('r1-via', UL, VIA, "prep.via = leaders.map((L) => String(L.id)).join(', ');"),
  m('r1-via-fallback', UL, VIA, "prep.via = leaders.map((L) => L.employee_id || '').join(', ');"),
  m(['r1-undo', 'r1-two-units'], UL, 'r1Preps.push(prep);', 'void prep;'),
  m(['r1-undo', 'r1-moves-back', 'r1-audit', 'r1-fit-reverted'], UL,
    'if (h.r1) for (const prep of r1Preps) r1Said.push(await h.r1.revertApply(u as MoveUser & { id: number }, prep));', 'if (h.r1) for (const prep of r1Preps) void prep;'),
  m('r1-refresh-once', UL, 'if (r1Preps.length && !lockedAny) await h.recordRefreshAxes(', 'if (r1Preps.length) await h.recordRefreshAxes('),
  m('r1-refresh-unlocked', UL, 'if (r1Preps.length && !lockedAny) await h.recordRefreshAxes(', 'if (r1Preps.length && lockedAny) await h.recordRefreshAxes('),
  m('r1-refresh-unlocked', UL, 'if (r1Preps.length && !lockedAny) await h.recordRefreshAxes(', 'if (!lockedAny) await h.recordRefreshAxes('),
  m('r1-refresh-unlocked', UL, 'if (r1Preps.length && !lockedAny) await h.recordRefreshAxes(', 'if (false) await h.recordRefreshAxes('),
  m('r1-refresh-ids', UL, REFRESH, REFRESH.replace("PART_AXES[part] ? [...PART_AXES[part]!] : ['pm', 'pot']", "['pm']")),
  m('r1-refresh-ids', UL, REFRESH, REFRESH.replace('recordRefreshAxes(periodId,', 'recordRefreshAxes(cycleId,')),
  m('r1-refresh-ids', UL, REFRESH, REFRESH.replace("'calib_unlock_bugrp'", "'calib_unlock'")),
  m('r1-tx-rollback', UL, "['pm', 'pot']);\n  } catch (e) { s.rollback(); throw e; }", "['pm', 'pot']);\n  } catch (e) { throw e; }"),

  // ---- _tb_r1_late_units and the scope it reads
  m('lu-empty-args', R1, 'if (!bg || !scopeKey) return [];', 'if (!bg || !scopeKey) return null as unknown as R1LateUnit[];'),
  m('r1-no-period', R1, 'if (!period) return [];\n    const fits', 'if (false) return [];\n    const fits'),
  // the Python clause is in the store's SQL: the world's store port holds the same filter
  m('r1-period', WORLD, AUTO_FITS, AUTO_FITS.replace('r.period_id === pid && ', '')),
  m('r1-bg', WORLD, AUTO_FITS, AUTO_FITS.replace('r.business_group === bg && ', '')),
  m(['r1-auto-fit-only', 'lu-auto-only'], WORLD, AUTO_FITS, AUTO_FITS.replace('r.auto === 1 && ', '')),
  m(['r1-live-fit-only', 'lu-live-only'], WORLD, AUTO_FITS, AUTO_FITS.replace(' && !r.reverted_at', '')),
  // no fits (the dropped table reads as none) answers None instead of []
  m('r1-no-table', R1, 'if (!fits.length) return [];', 'if (!fits.length) return null as unknown as R1LateUnit[];'),
  m(['lu-plain-key', 'lu-group-units'], R1, 'if (reach.some((m) => covered.has(m))) out.push(', 'if (true) out.push('),
  m('lu-join-covers', R1, 'const reach = [...unitMembers(p, ctx, key), key];', 'const reach = [key];'),
  m(['lu-sorted', 'r1-sorted'], R1, 'const x = a.label.toLowerCase(); const y = b.label.toLowerCase();', 'const x = a.label; const y = b.label;'),
  m('lu-label', R1, 'out.push({ unit: key, label: buLabel(p, bg, key) || key })', 'out.push({ unit: key, label: key })'),
  m('lu-group-units', R1, 'out.push({ unit: key,', 'out.push({ unit: bg,'),
  m('lu-group-units', R1, "if (k.startsWith('grp:')) {", 'if (false) {'),
  m('lu-group-units', R1, 'store.groupUnits(k.slice(4))', 'store.groupUnits(k.slice(5))'),
  m('lu-group-bg', R1, 'return g && g.business_group === bg ? new Set(g.units)', 'return g ? new Set(g.units)'),
  m('lu-group-units', R1, 'return g && g.business_group === bg ? new Set(g.units)', 'return g && g.business_group !== bg ? new Set(g.units)'),
  m('lu-group-units', R1, 'new Set(g.units) : new Set();', 'new Set() : new Set();'),
  m('lu-group-missing', R1, 'return g && g.business_group === bg ?', 'return true && g!.business_group === bg ?'),

  // ---- _tb_r1_autofit_revert / _tb_r1_revert_check: the guards, in order
  m(['rv-super', 'rv-reason', 'rv-no-fit'], R1, "if (why || !prep) return [false, why ?? ''];", "if (false) return [false, why ?? ''];"),
  m('rv-fit-reverted', R1, 'store.commit();\n  return [true, msg];', 'return [true, msg];'),
  m('rv-super', R1, "if (why || !prep) return [false, why ?? ''];", "if (why || !prep) return [true, why ?? ''];"),
  m('rv-super', R1, "if (!isSuper(me)) return [null, 'Only the super admin undoes the AI calibration.'];", "if (false) return [null, 'Only the super admin undoes the AI calibration.'];"),
  m('rv-super', R1, "'Only the super admin undoes the AI calibration.'", "'Only the super admin undoes the AI calibration'"),
  m(['rv-reason', 'rv-reason-stored'], R1, "const reason = (reasonIn ?? '').replace(/^\\s+|\\s+$/g, '');", "const reason = (reasonIn ?? '');"),
  m('rv-reason', R1, "const reason = (reasonIn ?? '').replace(/^\\s+|\\s+$/g, '');", "const reason = reasonIn!.replace(/^\\s+|\\s+$/g, '');"),
  m('rv-reason', R1, "if (!reason) return [null, 'Say why", "if (false) return [null, 'Say why"),
  m('rv-period', R1, "if (!period) return [null, 'There is no active cycle.'];", "if (false) return [null, 'There is no active cycle.'];"),
  m('rv-period', R1, "'There is no active cycle.'", "'There is no active cycle'"),
  m('rv-ctx-none', R1, 'if (!ctx) return [null, why];', 'if (false) return [null, why];'),
  m('rv-join-key', R1, 'const key = tbUnitKey(p, ctx, unit);', 'const key = unit;'),
  m('rv-join-members', R1, 'const members = unitMembers(p, ctx, key);', 'const members = [key];'),
  m('rv-join-label', R1, 'const label = buLabel(p, bg, key) || key;', 'const label = unit;'),
  m('rv-fit-auto', WORLD, FIT_EXISTS, FIT_EXISTS.replace(' && r.auto === 1', '')),
  m('rv-fit-live', WORLD, FIT_EXISTS, FIT_EXISTS.replace(' && !r.reverted_at', '')),
  m('rv-fit-period', WORLD, FIT_EXISTS, FIT_EXISTS.replace('r.period_id === pid && ', '')),
  m('rv-fit-bg', WORLD, FIT_EXISTS, FIT_EXISTS.replace('r.business_group === bg && ', '')),
  m('rv-no-fit', R1, 'if (!(await store.fitExists(pid, bg, key))) return [null,', 'if (false) return [null,'),
  m('rv-join-label', R1, '[null, `${label} has no AI calibration to undo.`]', '[null, `${key} has no AI calibration to undo.`]'),
  m('rv-join-lock-any', R1, LOCKS, LOCKS.replace('members.some((m) => buLocks.has(m)) ||', 'false ||')),
  m('rv-session-lock-pm', R1, LOCKS, LOCKS.replace(' || ctx.pm_session?.locked_at', '')),
  m('rv-session-lock-pot', R1, LOCKS, LOCKS.replace(' || ctx.pot_session?.locked_at', '')),
  m('rv-round2-open', R1, "['open', 'due'].includes(roundState(p, r))", "['due'].includes(roundState(p, r))"),
  m('r1-round2-due', R1, "['open', 'due'].includes(roundState(p, r))", "['open'].includes(roundState(p, r))"),
  m(['rv-round2-open', 'r1-round2-refuses'], R1, `if (${ROUND2}) {`, 'if (false) {'),
  m('rv-join-members', R1, 'roundRowsOf(p, pid, bg, members)', 'roundRowsOf(p, pid, bg, [key])'),
];

/** Each EQUIVALENT row must leave every case's answer unchanged; the comment is the proof (the test asserts it). */
export const EQUIVALENT_A: Mutant[] = [
  // an empty posted set makes every unit hit `continue`: the loop does nothing
  m('r1-not-posted', UL, IFC, 'if (closed) {'),
  // a blank posted unit is never a fit's key (a fit's company is never ''): the loop skips it as not posted whether or not the set kept it
  m('r1-blank-skipped', UL, 'new Set(r1.filter((x) => x))', 'new Set(r1)'),
  // shadowed by the line's own member-lock clause and the pm/pot session clauses: roundLocked is true only when all members are locked (so some are) or both sessions are locked
  m('rv-join-lock-all', R1, LOCKS, LOCKS.replace('roundLocked(p, ctx, members)', 'false')),
  // only the label differs ('due' vs 'open'): the caller refuses on both
  m('r1-round2-due', M2, 'due < utcNow(p)', 'due > utcNow(p)'),
  // a lock row with company '' could only match a member key of '': members are fit keys, never ''
  m('rv-unit-lock-blank', R1, ".filter((c) => c !== '')", ''),
  // a calibration group has ONE calibrator: one leader, so the separator is never printed
  m('r1-via', UL, VIA, "prep.via = leaders.map((L) => L.employee_id || String(L.id)).join(',');"),
  // no fits: the loop below adds nothing and the sort of [] is []
  m('lu-no-fits', R1, 'if (!fits.length) return [];', 'if (false) return [];'),
  // the join's members always hold its lead, else [key]: the key is in the members already
  m('lu-join-covers', R1, 'const reach = [...unitMembers(p, ctx, key), key];', 'const reach = unitMembers(p, ctx, key);'),
  // the label read ends in `|| company`: a non-empty fit key is never falsy there
  m('lu-label', R1, 'label: buLabel(p, bg, key) || key })', 'label: buLabel(p, bg, key) })'),
  // shadowed by the caller: revertCheck refuses on any member lock first, so roundLocked never sees a member lock this changes
  m('rv-join-lock-all', M2, 'if (members.every((m) => locks.has(m))) return true;', 'if (members.some((m) => locks.has(m))) return true;'),
  // shadowed: the caller's own pm / pot session clauses refuse a one-axis lock too
  m('rv-session-lock-both', M2, 'return !!(ctx.pm_session && ctx.pm_session.locked_at && ctx.pot_session && ctx.pot_session.locked_at);',
    'return !!(ctx.pm_session && ctx.pm_session.locked_at || ctx.pot_session && ctx.pot_session.locked_at);'),
  // the caller refuses on 'open' and on 'due' alike: only the label differs
  m('r1-round2-due', M2, "return row.mode === 'bgceo' && due !== null && due < utcNow(p) ? 'due' : 'open';", "return 'open';"),
  // the column is NULL or a non-empty mode text: never ''
  m('r1-round2-state', M2, 'if (row.mode) {', 'if (row.mode !== null) {'),
  // the caller treats 'same' and 'waiting' alike (neither refuses)
  m('r1-round2-state', M2, "return (row.curve_before || 'normal') === (row.curve_after || 'normal') ? 'same' : 'waiting';", "return 'waiting';"),
  // roundRowsOf returns only rows that exist: row is never null here
  m('r1-round2-state', M2, "if (!row || row.actual_pct === null) return 'none';", "if (row!.actual_pct === null) return 'none';"),
  // no ids: the lookup below finds no release and the answer is false
  m('rv-released-empty', M2, 'if (!ids.length) return false;', 'if (false) return false;'),
];

/** Python rows with no TS rule to edit. */
export const PYTHON_ONLY_A: PyOnly[] = [
  { tags: ['r1-undo'], why: 'the tier leg (bugrp only, buceo, both): the TS unlockBugrp is the bugrp unlock alone and has no tier concept; the BU CEO leg is not in this oracle (its own 4f row)' },
  { tags: ['lu-sorted'], why: 'the Python `or ""` guards a None label; the TS label is a string by type (buLabel always returns one), so the guard has no TS text' },
  { tags: ['rv-delete-row'], why: 'the world store port deletes the adjustment by id alone (the clause adjusted_by IS NULL is the Python SQL); the TS already makes the same delete, so the equivalent edit is the existing code' },
  { tags: ['rv-ctx-none'], why: 'the round_ctx parameter (the read-only offers\' argument) does not exist on the TS revertCheck, which always builds its own ctx; no twin exists, 4f re-proves it' },
  { tags: ['rv-ctx-none'], why: 'the round_ctx is-None swap has no TS twin: the TS revertCheck has no round_ctx parameter to swap' },
];
