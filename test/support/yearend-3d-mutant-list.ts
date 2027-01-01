import type { Mutant } from './yearend-4c-mutant-list';

// Year-End 3d-1: TS twins of the Python rows of scripts/onehr-parity/tests/test_yearend_3d.py, one text edit per row on the buceo Unlock service (and the 4e world's buceo hooks).
// A kill must land in a case tagged with one of the row's guards.
const B = 'packs/performance/onehr/yearend-calibration-unlock-buceo-service.ts';
const W = 'test/support/yearend-4e-world.ts';
const m = (tags: string | string[], file: string, from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [file]: [[from, to]] } });

export const MUTANTS_3D: Mutant[] = [
  // ---- facts
  m('units-read-by-period', B, 'calibJoin(p, periodId, bg, company)', 'calibJoin(p, periodId + 1, bg, company)'),
  m(['writes-every-unit', 'three-units'], B, 'const units = j ? [...j.members] : [company];', 'const units = [company];'),
  m(['facts-lead', 'facts-lead-from-member'], B, 'const lead = units[0];', 'const lead = units[units.length - 1];'),
  m('facts-lead-from-member', B, 'holder: holderOf(bg, lead)', 'holder: holderOf(bg, company)'),
  m(['left-holder-refuses', 'left-holder-open-no-note'], B, 'f.holder && !f.holder.left_at ? [f.holder] : []', 'f.holder ? [f.holder] : []'),
  m('pass-given', B, 'f.holder && !f.holder.left_at ? [f.holder] : []', '[]'),
  m('locked-pm-only-axes', B, 'for (const k of units) lockedPm ??=', 'for (const k of units.slice(-1)) lockedPm ??='),
  m(['locked-first-of-units', 'locked-pm-only'], B, 'for (const k of units) lockedPm ??=', 'for (const k of units.slice(0, 1)) lockedPm ??='),
  m('locked-pot-only-axes', B, 'for (const k of units) lockedPot ??=', 'for (const k of units.slice(-1)) lockedPot ??='),
  m('locked-first-of-units', B, 'for (const k of units) lockedPot ??=', 'for (const k of units.slice(0, 1)) lockedPot ??='),
  m('facts-label-short', B, 'buLabel(p, bg, lead) || p.displayCompany(bg, lead) || lead', 'p.displayCompany(bg, lead) || lead'),
  // ---- higher
  m('higher-joined-unit', B, 'for (const sc of units) {\n    if (await h.bgClosedBoth', 'for (const sc of [lead]) {\n    if (await h.bgClosedBoth'),
  m(['higher-label-display', 'higher-unit-label'], B, '`its BG CEO locked ${h.displayCompany(bg, sc) || sc}`', '`its BG CEO locked ${sc}`'),
  m(['higher-period-or-cycle', 'higher-bg-session-both-axes', 'higher-bg-session-pot'], B, 'h.bgClosedBoth(periodId, bg, sc)', 'h.bgClosedBoth(cycleId, bg, sc)'),
  // ---- scope
  m('parts-only-all', B, "if (part !== 'all') return", "if (false) return"),
  m('parts-unknown', B, '!UNLOCK_PARTS.includes(part)', 'false'),
  m('isnt-locked', B, 'if (!lockedAny && !closed) return', 'if (false) return'),
  m(['released-lead-unit', 'released-joined-unit'], B, "h.lateLeaderOut('pm_buceo', cycleId, lead, bg)", "h.lateLeaderOut('pm_buceo', cycleId, units[units.length - 1], bg)"),
  m('running-not-locked-refuses', B, 'if (!lockedAny && running) return', 'if (false) return'),
  m('no-holder-refuses', B, 'if (!leaders.length) return [false, `${name} has nobody', 'if (false) return [false, `${name} has nobody'),
  m('writes-every-unit', B, 'if (lockedAny) for (const k of units) { await s.unlockPerf', 'if (lockedAny) for (const k of [lead]) { await s.unlockPerf'),
  m('refresh-ids-all-units', B, 'h.unitsPopulation(bg, units)', 'h.unitsPopulation(bg, [lead])'),
  m('refresh-only-if-locked', B, 'if (lockedAny) await h.recordRefreshAxes', 'await h.recordRefreshAxes'),
  m('refresh-buceo', B, 'if (lockedAny) await h.recordRefreshAxes', 'if (false) await h.recordRefreshAxes'),
  m('chat-mark-lead', B, "chatSectionMark(L.id, cycleId, 'buceo', lead)", "chatSectionMark(L.id, cycleId, 'buceo', units[units.length - 1])"),
  m('running-scope-lead', B, "const rows = await h.lateHeldRows(L.id, 'pm_buceo', cycleId, lead);", "const rows = await h.lateHeldRows(L.id, 'pm_buceo', cycleId, units[units.length - 1]);"),
  m('pass-given', B, "h.lateCheck(L, 'pm_buceo', lead)", "h.lateCheck(L, 'pm_buceo', units[units.length - 1])"),
  m('audit-bu-calibration', B, '`BU calibration ${state}', '`calibration group ${state}'),
  m('403', B, "if (!isSuper(u)) throw new Abort(403);", "if (false) throw new Abort(403);"),
  m('404', B, 'if (!f) throw new Abort(404);', 'if (false) throw new Abort(404);'),
  m('parts-blank-all', B, "(parts || 'all').trim()", "(parts.trim() || 'all')"),
  m('parts-not-str', B, "parts == null ? 'all' : null", "'all'"),
  m('parts-all-ok', B, "if (part !== 'all') return", "if (true) return"),
  m('days-closed-on', B, " || whenDisp(h.windowCloseDate('pot_buceo'));\n    if (!running)", ";\n    if (!running)"),
  m('days-closed-on', B, "whenDisp(h.windowCloseDate('pm_buceo')) || whenDisp(h.windowCloseDate('pot_buceo'));\n    if (!running)", "'the 1st';\n    if (!running)"),
  m('close-date-from-pm', B, "parseWhen(h.windowCloseDate('pm_buceo') || h.windowCloseDate('pot_buceo'))", "parseWhen(h.windowCloseDate('pot_buceo'))"),
  m('close-date-fallback-pot', B, "parseWhen(h.windowCloseDate('pm_buceo') || h.windowCloseDate('pot_buceo'))", "parseWhen(h.windowCloseDate('pm_buceo'))"),
  m('close-date-none', B, "parseWhen(h.windowCloseDate('pm_buceo') || h.windowCloseDate('pot_buceo'))", "parseWhen('2026-12-31 12:00')"),
  m('inside-window-note', B, 'until_at: closeAt === null ? null : lateUtc(closeAt),', 'until_at: null,'),
  m('inside-window-note', B, "reason: remark ?? '', window_open", "reason: '', window_open"),
  m('audit-super-remark', B, 'withSuperRemark(`BU calibration ${state}: ${name}${untilWords}`, h.superRemarkNow())', '`BU calibration ${state}: ${name}${untilWords}`'),
  m('pass-refused-rolls-back', B, 's.rollback(); return [false, `${why} Nothing was unlocked.`]', 'return [false, `${why} Nothing was unlocked.`]'),
  m('pass-held-skips-insert', B, 'held = true; continue;', 'held = true;'),
  m('audit-bu-calibration', B, "const state = lockedAny ? `unlocked (${axes})`", "const state = lockedAny ? `unlocked`"),
  m('running-no-days', B, 'if (!running) {\n      daysN = daysClean(days);', 'if (true) {\n      daysN = daysClean(days);'),
  m('higher-lead-unit', B, 'if (await h.bgClosedBoth(periodId, bg, sc)) {', 'if (false) {'),
  m('higher-before-days', B, 'if (await h.bgClosedBoth(periodId, bg, sc)) {', 'if (days === undefined && (await h.bgClosedBoth(periodId, bg, sc))) {'),
  m('higher-own-units-only', B, 'for (const sc of units) {\n    if (await h.bgClosedBoth', "for (const sc of [...units, 'CoC']) {\n    if (await h.bgClosedBoth"),
  m('writes-only-this-scope', B, 'if (lockedAny) for (const k of units) { await s.unlockPerf', "if (lockedAny) for (const k of [...units, 'CoC']) { await s.unlockPerf"),
  // ---- 3d-2: the Round 1 undo ticked on a buceo Unlock
  m('br-closed-only', B, 'if (closed && posted.size) {', 'if (posted.size) {'),
  m(['br-undo', 'br-joined-offered'], B, 'if (!posted.has(x.unit)) continue;', 'if (posted.has(x.unit)) continue;'),
  m(['br-covered-only', 'br-lock-own-unit'], B, 'if (!posted.has(x.unit)) continue;', ''),
  m('br-scope-key', B, 'h.r1.lateUnits(bg, lead)', "h.r1.lateUnits(bg, 'CoC')"),
  m('br-reason', B, 'h.r1.revertCheck(u, bg, x.unit, remark)', 'h.r1.revertCheck(u, bg, x.unit, reason)'),
  m(['br-whole-step', 'br-released-refuses'], B, 'if (why || !prep) return [false, `Nothing was unlocked.', 'if (false) return [false, `Nothing was unlocked.'),
  m('br-audit', 'packs/performance/onehr/yearend-tbox-r1-undo-service.ts', 'if (sr && !detail.includes(sr)) detail =', 'if (false) detail ='),
  m(['br-undo', 'br-two-units'], B, 'r1Preps.push(prep);', ''),
  m(['br-undo', 'br-moves-back', 'br-audit', 'br-fit-reverted'], B, 'if (h.r1) for (const prep of r1Preps) r1Said.push', 'if (false) for (const prep of r1Preps) r1Said.push'),
  m('br-refusal-text', B, '`Nothing was unlocked. ${why} Untick its undo to unlock alone.`', '`${why}`'),
  m('br-refusal-text', B, '`Nothing was unlocked. ${why} Untick its undo to unlock alone.`', '`Nothing was unlocked. ${why}`'),
  m('br-via', B, 'leaders.map((L) => L.employee_id || String(L.id))', 'leaders.map((L) => String(L.id))'),
  m('br-via-fallback', B, 'leaders.map((L) => L.employee_id || String(L.id))', "leaders.map((L) => L.employee_id || '')"),
  m('br-no-refresh-locked', B, 'if (r1Preps.length && !lockedAny) await', 'if (r1Preps.length) await'),
  m('br-refresh-unlocked', B, 'if (r1Preps.length && !lockedAny) await', 'if (r1Preps.length && lockedAny) await'),
  m('br-refresh-unlocked', B, 'if (r1Preps.length && !lockedAny) await', 'if (!lockedAny) await'),
  m('br-refresh-unlocked', B, 'if (r1Preps.length && !lockedAny) await', 'if (false) await'),
  m('br-refresh-event', B, "'calib_unlock_buceo', u.id, ['pm', 'pot']);\n  } catch", "'calib_unlock', u.id, ['pm', 'pot']);\n  } catch"),
  m('br-refresh-ids', B, "'calib_unlock_buceo', u.id, ['pm', 'pot']);\n  } catch", "'calib_unlock_buceo', u.id, ['pm']);\n  } catch"),
  m('br-refresh-ids', B, "await h.recordRefreshAxes(periodId, ids.map((p) => p.id), 'calib_unlock_buceo', u.id, ['pm', 'pot']);\n  } catch", "await h.recordRefreshAxes(cycleId, ids.map((p) => p.id), 'calib_unlock_buceo', u.id, ['pm', 'pot']);\n  } catch"),
  m('br-tx-rollback', B, '} catch (e) { s.rollback(); throw e; }', '} catch (e) { throw e; }'),
  m(['br-undo', 'br-kept-msg', 'br-moves-back'], B, 'if (r1Said.length) msg +=', 'if (false) msg +='),
];

/** Rows that must change NO answer: the proof is the comment (and the test asserts it). */
export const EQUIVALENT_3D: (Mutant & { why: string })[] = [
  { ...m('br-scope-lead', B, 'h.r1.lateUnits(bg, lead)', 'h.r1.lateUnits(bg, units[units.length - 1])'), why: 'a fit is offered when its joined set contains the key and every member of a well-formed join (each member row names the lead, and the lead has its own row) has the same joined set: the lead and any joined unit offer the same fits (br-lu-lead / br-lu-nonlead pin it); only a key outside the join changes the answer (br-scope-key)' },
  { ...m('nothing-locked-closed-reopens', B, 'if (lockedAny) for (const k of units) {', 'for (const k of units) {'), why: 'with nothing locked every session row already has locked_at NULL: unlockPerf / unlockPot set NULL over NULL and change nothing the world can see' },
];
