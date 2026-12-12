#!/usr/bin/env python3
"""Mid-Year slice 13c-ii-b: the hand-written TS mutants of the BU KPI apply (midyear-bu-kpi-apply.ts), each with a stable name (a reviewer
maps a name to its guard and to the case that kills it). Applies one mutant at a time, runs test/onehr-midyear-13c2b.test.ts, restores the
file, and fails if a mutant SURVIVES, is not killed by its NAMED case, or the pattern is not unique. EQUIVALENT mutants carry a written
proof and are not run. The baseline runs first and must be green.
Usage: mutants_midyear_13c2b.py [name ...]   (DISCOVER=<file> appends each mutant's failing case ids)"""
import json
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
A = "packs/performance/onehr/midyear-bu-kpi-apply.ts"
TEST = "test/onehr-midyear-13c2b.test.ts"
# name: (file, old, new, the test name (case id) that must be among the failures)
MUTANTS = {
    # ---- buLineLocked / buLineUnitFill
    "M_locked_no_checkin": (A, " UNION SELECT 1 FROM pm_checkins WHERE kpi_target_id=? LIMIT 1', bvs([tid, tid, tid])", " LIMIT 1', bvs([tid, tid])", 'ap-locked-by-checkin-held'),
    "M_locked_no_result": (A, " UNION SELECT 1 FROM pm_kpi_results WHERE kpi_target_id=?", "", 'ap-adopt-by-name-ci'),
    "M_unitfill_draft_ignored": (A, " && !pyTruthy(r[0]!.draft)", "", 'ap-locked-ok-unit-fill-draft-held'),
    "M_unitfill_moderation_ignored": (A, " && !db.get('SELECT 1 FROM pm_kpi_approvals WHERE kpi_target_id=? LIMIT 1', bvs([tid]))", "", 'ap-locked-ok-unit-fill-moderated-held'),
    # ---- buNum / buMeaning
    "M_num_string_kept": (A, "return pyFloatParse(v);", "return v;", 'nu-values'),
    "M_num_bool_inverted": (A, "if (typeof v === 'boolean') return v ? 1 : 0;\n  if (typeof v === 'bigint')", "if (typeof v === 'boolean') return v ? 0 : 1;\n  if (typeof v === 'bigint')", 'nu-values'),
    "M_meaning_no_lower": (A, "return [pyStrip(m).toLowerCase(),", "return [pyStrip(m),", 'me-pairs'),
    "M_meaning_no_strip": (A, "return [pyStrip(m).toLowerCase(),", "return [m.toLowerCase(),", 'me-pairs'),
    "M_meaning_unit_raw": (A, "kpiUnitNormalise(unit as string | null) || ''];", "pyStr(unit ?? '')];", 'ap-locked-ok-same-meaning-unit-alias-updates'),
    # ---- eidResolve(Many)
    "M_eid_no_strip": (A, "const e = pyStrip(pyTruthy(eid) ? (eid as string) : '');", "const e = pyTruthy(eid) ? (eid as string) : '';", 'mo-matrix-lm-id-with-spaces-is-trimmed'),
    "M_eid_removed_link_resolves": (A, "WHERE l.removed_at IS NULL AND", "WHERE", 'mo-matrix-removed-link-not-resolved'),
    "M_eid_link_flag_false": (A, "out.set(r.linked_eid, [r, true]);", "out.set(r.linked_eid, [r, false]);", "em-linked-ids-flag-and-removed-link"),
    "M_eid_many_no_strip": (A, "eids.map((x) => (typeof x === 'string' ? pyStrip(x) : x))", "eids", "em-padded-and-repeated-ids-key-by-the-stripped-id"),
    # ---- review round (11 Dec): the unwrap, the acted_by fallback, the id sort, the 500-batches, the Python-falsy options, the eid type check
    "M_norm_pyfloat_not_unwrapped": (A, "typeof v === 'bigint' ? Number(v) : v instanceof PyFloat ? v.v : v);", "typeof v === 'bigint' ? Number(v) : v);", 'ap-grade-weight-band-float-same-line-unchanged'),
    "M_reopen_cut_no_acted_by": (A, "(pyTruthy(r.approver_id) ? r.approver_id : r.acted_by) === approverId", "r.approver_id === approverId", 'rs-no-approver-row-argument-matches-acted-by'),
    "M_reopen_who_no_acted_by": (A, "const who = pyTruthy(r.approver_id) ? r.approver_id : r.acted_by;", "const who = r.approver_id;", 'bm-approval-without-approver-row-uses-acted-by'),
    "M_back_sids_unsorted": (A, "[...new Set(changed.map(([p]) => col(p, 'id') as number))].sort((a, b) => a - b);", "[...new Set(changed.map(([p]) => col(p, 'id') as number))];", 'bm-people-descending-ids-refresh-sorted'),
    "M_eid_many_batch_step_main": (A, "for (let i = 0; i < ids.length; i += 500) {", "for (let i = 0; i < ids.length; i += 1000) {", 'em-501-main-ids-two-batches'),
    "M_eid_many_batch_step_rest": (A, "for (let i = 0; i < rest.length; i += 500) {", "for (let i = 0; i < rest.length; i += 1000) {", 'em-501-linked-ids-two-batches'),
    "M_opt_null_is_default": (A, "const optOn = (v: boolean | null | undefined): boolean => (v === undefined ? true : pyTruthy(v));", "const optOn = (v: boolean | null | undefined): boolean => v ?? true;", 'adminKpiInsert: an explicit null option is falsy, like Python None'),
    "M_eid_nonstring_not_raised": (A, "if (pyTruthy(eid) && typeof eid !== 'string') throw", "if (false) throw", 'eidResolve: a truthy non-string raises like Python'),
    # ---- moderator
    "M_mod_admin_matrix_allowed": (A, "if (mm !== null && mm.role === 'admin') mm = null;", "", 'mo-matrix-admin'),
    "M_mod_left_matrix_allowed": (A, "if (mm === null || pyTruthy(mm.left_at))", "if (mm === null)", 'mo-matrix-left'),
    "M_mod_self_matrix_allowed": (A, "if (mm.id === col(subject, 'id')) return", "if (false) return", 'mo-matrix-self'),
    "M_mod_matrix_always_matrix": (A, "route: lm ? 'lm' : 'matrix'", "route: 'matrix'", 'mo-matrix-is-lm'),
    "M_mod_chair_lm_ignored": (A, "(lm && pmChairUnmoderated(h, db, subject.id, mm.id))", "(false)", 'mo-matrix-is-lm-chair'),
    "M_mod_chair_delegate_ignored": (A, "(!lm && pmChairDelegateBarred(h, db, subject.manager_id, mm.id))", "(false)", 'mo-matrix-other-delegate-barred'),
    "M_mod_lm_chair_ignored": (A, "if (pmChairUnmoderated(h, db, subject.id, subject.manager_id)) return", "if (false) return", 'mo-lm-chair-unmoderated'),
    "M_mod_none_route_lm": (A, "return [{ approver_ids: [], route: 'none', moderator_name: null }, null];\n}", "return [{ approver_ids: [subject.manager_id], route: 'lm', moderator_name: null }, null];\n}", 'ap-guest-covered-other-unit'),
    "M_chair_off_still_chair": (A, "if (!h.chairOn()) return null;", "", 'mo-lm-chair-off'),
    "M_chair_runtime_swallow_all": (A, "if (e instanceof PyError && e.name === 'RuntimeError') return null;", "return null;", "mo-lm-chair-raises-other-error-propagates"),
    "M_chair_moderate_tick_ignored": (A, "st.chair !== null && !st.ticks.moderate ? st.chair : null", "st.chair !== null ? st.chair : null", 'mo-lm-chair-on-but-moderates'),
    "M_chair_subject_is_chair": (A, "managerId === cid && subjectId !== cid;", "managerId === cid;", "mo-lm-chair-manages-themself"),
    # ---- adminKpiInsert
    "M_insert_no_moderator_rows": (A, "  pmSetModerator(db, tid, col(mod, 'approver_ids'));\n", "", 'ap-add-added-w'),
    "M_insert_redo_always": (A, "if (optOn(o.redo)) {", "if (true) {", 'ai-no-redo'),
    "M_insert_withhold_always_note": (A, "if (!optOn(o.notify) && h.redoWithhold(db, act, p, me.id)) how += REDO_NOT_EMAILED;", "if (!optOn(o.notify)) how += REDO_NOT_EMAILED;", 'ai-not-notified'),
    "M_insert_notify_ignored": (A, "if (!optOn(o.notify) && h.redoWithhold", "if (h.redoWithhold", 'ap-add-added-w'),
    "M_insert_log_always": (A, "if (optOn(o.log)) {", "if (true) {", 'ap-add-added-w'),
    "M_insert_no_library_words": (A, "${lib !== null ? ' from the library' : ''}", "", 'ai-with-library-and-link'),
    "M_insert_weight_str": (A, "pctG(col(vals, 'weightage'))", "pyStr(col(vals, 'weightage'))", 'ai-weight-g-format'),
    # ---- setupReleasedMany / confirmationSetAsideIds
    "M_rel_no_talent_kind": (A, "kind IN (?, 'talent') AND", "kind IN (?) AND", 'ap-released-leader-talent'),
    "M_rel_max_not_min": (A, "SELECT sid, MIN(t) AS rel", "SELECT sid, MAX(t) AS rel", 'rm-earliest-of-two-releases'),
    "M_rel_batch_800": (A, "k += 400) {", "k += 800) {", 'rm-401-ids-batches'),
    "M_rel_falsy_cycle_scans": (A, "if (!pyTruthy(cycleId)) return out;\n  for (let k", "for (let k", 'rm-cycle-zero-direct'),
    "M_rel_empty_time_released": (A, "if (pyTruthy(r.rel)) out.set(r.sid, r.rel);", "out.set(r.sid, r.rel);", 'rm-basic'),
    "M_aside_no_rating_line": (A, " AND EXISTS (SELECT 1 FROM pm_kpi_targets t WHERE t.cycle_id=a.cycle_id AND t.subject_id=a.subject_id AND t.rating_line=1)", "", 'ap-aside-needs-rating-line'),
    "M_aside_any_source": (A, "AND a.source='confirmations' AND", "AND", 'ap-aside-other-source-ignored'),
    # ---- nr unlock / reopen seed
    "M_nr_unlock_other_person": (A, "if (approverId !== null && approverId !== r.manager_id) continue;", "", "rs-approver-3-step-and-after-earlier-kept-nr-of-other-lm-kept"),
    "M_nr_lines_only_ignored": (A, "${linesOnly ? ` AND kpi_target_id IN (${ph})` : ''}", "", "rs-approver-2-lines-only-nr"),
    "M_seed_cut_all": (A, "if (!cut.has(r.tid)) cut.set(r.tid, r.seq);", "cut.set(r.tid, r.seq);", 'bm-two-moderators-lifted-in-order'),
    "M_seed_keeps_approvals": (A, "for (const [tid, seq] of cut) dbRun(db, 'DELETE FROM pm_kpi_approvals WHERE kpi_target_id=? AND seq>=?', [tid, seq]);", "", 'ap-locked-ok-moderated-remoderates'),
    "M_seed_adjust_value_always": (A, "r.action === 'adjust' ? r.adjusted_value : null", "r.adjusted_value", "bm-confirm-keeps-no-figure"),
    "M_seed_earlier_seq_moved": (A, "|| r.seq < cut.get(r.tid)!) continue;", "|| r.seq < 0) continue;", "rs-approver-3-step-and-after-earlier-kept-nr-of-other-lm-kept"),
    # ---- notice / mchat
    "M_notice_no_plural": (A, "const many = names.length > 1;", "const many = false;", 'bm-lifts-moderation-notes-approvers'),
    "M_notice_lifted_plural_off": (A, "lifted.length > 1 ? 'are' : 'is'", "'is'", 'bm-lifts-moderation-notes-approvers'),
    "M_notice_no_lifted_sentence": (A, "if (lifted.length) txt +=", "if (false) txt +=", 'ap-locked-ok-moderated-remoderates'),
    "M_notice_lm_threshold": (A, "const lm = lifted.length > 1;", "const lm = lifted.length > 0;", 'ap-locked-ok-moderated-remoderates'),
    "M_mchat_never_throws": (A, "throw new PyError('Unsupported'", "return null; // throw new PyError('Unsupported'", "the leader-tier scopes of the manager chat raise (the request context is not in this port)"),
    "M_mchat_scoped_stage_unscoped": (A, "'calibration_pot', 'talent_box'", "'talent_box'", "the leader-tier scopes of the manager chat raise (the request context is not in this port)"),
    # ---- back to moderation
    "M_back_keep_lifts": (A, "    if (keep) {\n      moved = new Map();", "    if (false) {\n      moved = new Map();", 'ap-late-moderated-keeps-moderation'),
    "M_back_no_remoderated_count": (A, "out.remoderated = col(out, 'remoderated') + mine.length;", "", 'ap-locked-ok-moderated-remoderates'),
    "M_back_kept_not_counted": (A, "out.kept_moderated = col(out, 'kept_moderated') + mine.length;", "", 'ap-late-moderated-keeps-moderation'),
    "M_back_all_lines_lifted": (A, "let mine = lines.filter((t) => had.has(t.id));", "let mine = lines;", 'ap-locked-ok-result-updates-with-results'),
    "M_back_moderators_unsorted": (A, "[...moved.keys()].sort((a, b) => a - b))", "[...moved.keys()])", "bm-moderators-descending-told-in-id-order"),
    "M_back_touched_ignored": (A, "if (touched !== null) for (const sid of sids) buTouch(touched, sid, true);\n  else h.ratingRecordRefresh", "if (false) for (const sid of sids) buTouch(touched, sid, true);\n  h.ratingRecordRefresh", 'ap-locked-ok-result-updates-with-results'),
    "M_back_refresh_commit": (A, "'bu_kpi_retarget', me.id, false);", "'bu_kpi_retarget', me.id, true);", 'ap-locked-ok-moderated-no-touched-refreshes'),
    "M_back_empty_still_notes": (A, "if (!sids.length) return;\n  const tids", "const tids", 'bm-nothing-changed'),
    # ---- buLineRelease
    "M_release_added_returns": (A, "if (truthyJ(getJ(prev, 'added'))) {", "if (false) {", 'ap-linked-not-covered-added-removed'),
    "M_release_returned_keeps_link": (A, "bu_kpi_id=NULL, bu_prev_json=NULL, updated_at", "bu_prev_json=NULL, updated_at", 'ap-linked-not-covered-adopted-returned'),
    "M_release_bad_json_throws": (A, "    if (!isJsonLoadError(e)) throw e;\n    prev = new Map();\n  }\n  if (truthyJ(getJ(prev, 'added')))", "    throw e;\n  }\n  if (truthyJ(getJ(prev, 'added')))", 'rel-bad-prev-json'),
    "M_release_no_mid_cols": (A, "const back = [...BU_PREV_COLS, ...BU_MID_COLS].filter", "const back = [...BU_PREV_COLS].filter", 'ap-mid-release-returns-mid'),
    "M_release_restores_all_cols": (A, ".filter((c) => prev.has(c));\n  dbRun(db, `UPDATE", ".filter((c) => true);\n  dbRun(db, `UPDATE", 'ap-linked-not-covered-adopted-returned'),
    # ---- buFillCarry
    "M_carry_includes_draft": (A, "AND COALESCE(r.draft,0)=0 AND t.id NOT IN", "AND t.id NOT IN", 'ap-carry-draft-fill-ignored'),
    "M_carry_includes_person_result": (A, "AND r.admin_filled=1 AND COALESCE", "AND COALESCE", 'ap-carry-person-result-ignored'),
    "M_carry_oldest_first": (A, "ORDER BY r.submitted_at DESC, r.id DESC LIMIT 1", "ORDER BY r.submitted_at ASC, r.id ASC LIMIT 1", 'ap-carry-latest-fill-wins'),
    "M_carry_id_tiebreak_asc": (A, "ORDER BY r.submitted_at DESC, r.id DESC LIMIT 1", "ORDER BY r.submitted_at DESC, r.id ASC LIMIT 1", 'fc-carry-latest-id-tie'),
    "M_carry_source_not_excluded": (A, "AND t.id NOT IN (${tids", "AND t.id IN (${tids", "fc-carry-latest-id-tie"),
    "M_carry_locked_overwritten": (A, "if (!t || buLineLocked(db, tid)) continue;", "if (!t) continue;", 'fc-carry-skips-locked-target'),
    "M_carry_wrong_setup": (A, "WHERE id=? AND cycle_id=? AND bu_kpi_id=?', bvs([tid, col(act, 'id'), col(s, 'id')]))", "WHERE id=?', bvs([tid]))", "fc-tid-of-another-cycle-direct"),
    "M_carry_no_prerun": (A, "if (sids.size) h.prerunOnEvent(db, col(act, 'id'), [...sids], 'pm_bu_fill');", "", 'ap-carry-added-takes-fill'),
    "M_carry_falsy_ids_kept": (A, "tids0.filter((x) => pyTruthy(x)).map", "tids0.map", 'fc-line-id-zero-direct'),
    "M_carry_count_off": (A, "    n += 1;\n  }\n  if (sids.size)", "    n += 2;\n  }\n  if (sids.size)", 'ap-carry-added-takes-fill'),
    # ---- buKpiApply
    "M_apply_only_ignored": (A, "const pool = people.filter((p) => only === null || col(p, 'id') === only);", "const pool = people;", 'ap-only-one-person'),
    "M_apply_rel_ignores_locked_ok": (A, "const rel = lockedOk ? setupReleasedMany", "const rel = true ? setupReleasedMany", 'ap-released-ignored-without-locked-ok'),
    "M_apply_late_guard_dropped": (A, "if (late && (!t || ownGet(t, 'bu_kpi_id') !== s.id || ownGet(t, 'weightage') === null)) continue;", "", 'ap-late-nobody-added'),
    "M_apply_late_link_ignored": (A, "|| ownGet(t, 'bu_kpi_id') !== s.id || ownGet(t, 'weightage') === null)) continue;", "|| ownGet(t, 'weightage') === null)) continue;", 'ap-late-not-linked-skipped'),
    "M_apply_aside_counts_removal": (A, "if (!remove && buKpiCovers(s, p)) out.set_aside += 1;", "if (buKpiCovers(s, p)) out.set_aside += 1;", 'ap-aside-removal-not-counted'),
    "M_apply_aside_counts_uncovered": (A, "if (!remove && buKpiCovers(s, p)) out.set_aside += 1;", "if (!remove) out.set_aside += 1;", 'ap-aside-not-covered-not-counted'),
    "M_apply_aside_not_first": (A, "    if (aside.has(p.id)) {", "    if (false) {", 'ap-aside-skipped-counted'),
    "M_apply_released_always_counted": (A, "if (t || buKpiCovers(s, p)) out.released += 1;", "out.released += 1;", 'ap-released-not-covered-no-line-not-counted'),
    "M_apply_released_needs_line": (A, "if (t || buKpiCovers(s, p)) out.released += 1;", "if (t) out.released += 1;", 'ap-released-covered-no-line-counted'),
    "M_apply_keep_own_ignores_link": (A, "pyTruthy(ownGet(t, 'bu_keep_own')) && ownGet(t, 'bu_kpi_id') !== s.id", "pyTruthy(ownGet(t, 'bu_keep_own'))", 'ap-keep-own-linked-still-applies'),
    "M_apply_keep_own_off": (A, "if (t && pyTruthy(ownGet(t, 'bu_keep_own')) &&", "if (false && t && pyTruthy(ownGet(t, 'bu_keep_own')) &&", 'ap-keep-own-unlinked'),
    "M_apply_late_weight_recomputed": (A, "const w: any = late ? col(t, 'weightage') :", "const w: any =", 'ap-late-linked-retargets-at-held-weight'),
    "M_apply_remove_still_applies": (A, "remove || !buKpiCovers(s, p) ? null", "!buKpiCovers(s, p) ? null", 'ap-remove-all'),
    "M_apply_uncovered_still_applies": (A, "remove || !buKpiCovers(s, p) ? null", "remove ? null", 'ap-add-lm-moderator'),
    "M_apply_release_unlinked": (A, "if (t && ownGet(t, 'bu_kpi_id') === s.id) {\n        if (buLineLocked(db, t.id)) out.held += 1;", "if (t) {\n        if (buLineLocked(db, t.id)) out.held += 1;", 'ap-remove-all'),
    "M_apply_release_locked_released": (A, "        if (buLineLocked(db, t.id)) out.held += 1;\n        else {", "        if (false) out.held += 1;\n        else {", 'ap-locked-removal-held'),
    "M_apply_release_untouched": (A, "          out[buLineRelease(db, me, t)] += 1;\n          buTouch(touched, p.id);", "          out[buLineRelease(db, me, t)] += 1;", 'ap-linked-not-covered-added-removed'),
    "M_apply_locked_ok_ignored": (A, "if (locked && !lockedOk) {", "if (locked) {", 'ap-locked-ok-result-updates-with-results'),
    "M_apply_locked_not_held": (A, "if (locked && !lockedOk) {", "if (false) {", 'ap-locked-held-no-locked-ok'),
    "M_apply_meaning_unit_ignored": (A, "(a[0] !== b[0] || a[1] !== b[1]) && !buLineUnitFill", "(a[0] !== b[0]) && !buLineUnitFill", 'ap-locked-ok-differs-unit-held'),
    "M_apply_meaning_method_ignored": (A, "(a[0] !== b[0] || a[1] !== b[1]) && !buLineUnitFill", "(a[1] !== b[1]) && !buLineUnitFill", 'ap-locked-ok-differs-method-held'),
    "M_apply_unitfill_exempt_dropped": (A, "(a[0] !== b[0] || a[1] !== b[1]) && !buLineUnitFill(db, t.id))", "(a[0] !== b[0] || a[1] !== b[1]))", 'ap-locked-ok-unit-fill-differs-updates'),
    "M_apply_differs_not_counted": (A, "          out.held += 1;\n          out.differs += 1;", "          out.held += 1;", 'ap-locked-ok-differs-unit-held'),
    "M_apply_differs_not_held": (A, "          out.held += 1;\n          out.differs += 1;", "          out.differs += 1;", 'ap-locked-ok-differs-unit-held'),
    "M_apply_name_not_compared": (A, "const cur = [col(t, 'kpi_name'), col(t, 'weightage')", "const cur = [col(s, 'kpi_name'), col(t, 'weightage')", "ap-only-name-case-differs"),
    "M_apply_link_not_compared": (A, "col(t, 'method'), ownGet(t, 'bu_kpi_id'), ownGet(t, 'library_id')", "col(t, 'method'), s.id, ownGet(t, 'library_id')", "ap-only-link-differs"),
    "M_apply_unit_not_compared": (A, "ownGet(t, 'library_id'), ownGet(t, 'unit'), pyTruthy(ownGet(t, 'focus'))", "ownGet(t, 'library_id'), col(s, 'unit'), pyTruthy(ownGet(t, 'focus'))", "ap-only-unit-differs"),
    "M_apply_library_not_compared": (A, "ownGet(t, 'bu_kpi_id'), ownGet(t, 'library_id'), ownGet(t, 'unit')", "ownGet(t, 'bu_kpi_id'), col(s, 'library_id'), ownGet(t, 'unit')", 'ap-update-with-library-change'),
    "M_apply_focus_not_compared": (A, "pyTruthy(ownGet(t, 'focus')) ? t.focus : null, pyTruthy(ownGet(t, 'description'))", "null, pyTruthy(ownGet(t, 'description'))", "ap-only-focus-differs"),
    "M_apply_description_not_compared": (A, "pyTruthy(ownGet(t, 'description')) ? t.description : null, ...scale", "null, ...scale", "ap-only-description-differs"),
    "M_apply_compare_strict_types": (A, "if (cur.some((v, i) => norm(v) !== norm(nw[i]))) {", "if (cur.some((v, i) => v !== nw[i])) {", 'ap-int-beyond-float-library-id-direct'),
    "M_apply_prev_always_refreshed": (A, "let prev: any = ownGet(t, 'bu_kpi_id') !== null ? ownGet(t, 'bu_prev_json') : null;", "let prev: any = null;", 'ap-update-float-tie'),
    "M_apply_prev_unlinked_kept": (A, "ownGet(t, 'bu_kpi_id') !== null ? ownGet(t, 'bu_prev_json') : null", "ownGet(t, 'bu_prev_json')", 'ap-unlinked-line-stale-prev-ignored'),
    "M_apply_prev_mid_always": (A, "...(midOn ? BU_MID_COLS : [])].map", "...BU_MID_COLS].map", 'ap-adopt-by-name-ci'),
    "M_apply_prev_no_mid": (A, "...(midOn ? BU_MID_COLS : [])].map", "].map", 'ap-mid-adopt-prev-holds-mid'),
    "M_apply_prev_added_backfilled": (A, "if (!truthyJ(getJ(pd, 'added')) && ['focus', 'description']", "if (['focus', 'description']", 'ap-update-float-tie'),
    "M_apply_prev_bad_json_throws": (A, "            if (!isJsonLoadError(e)) throw e;\n            pd = new Map();", "            throw e;", 'ap-update-prev-bad-json'),
    "M_apply_prev_backfill_description_only": (A, "for (const c of ['focus', 'description']) if (!pd.has(c))", "for (const c of ['description']) if (!pd.has(c))", 'ap-update-linked-target-changed-prev-kept'),
    "M_apply_clears_focus_not": (A, "focus=NULL, description=NULL, bu_kpi_id=?, library_id=?", "bu_kpi_id=?, library_id=?", 'ap-adopt-by-name-ci'),
    "M_apply_updated_not_counted": (A, "        out.updated += 1;\n        buTouch(touched, p.id);", "        buTouch(touched, p.id);", 'ap-adopt-by-name-ci'),
    "M_apply_update_untouched": (A, "        out.updated += 1;\n        buTouch(touched, p.id);", "        out.updated += 1;", 'ap-locked-ok-weight-only-no-retarget-flag'),
    "M_apply_joined_always": (A, "if (ownGet(t, 'bu_kpi_id') !== s.id) joined.push(t.id);", "joined.push(t.id);", 'ap-carry-already-linked-not-touched'),
    "M_apply_joined_never": (A, "if (ownGet(t, 'bu_kpi_id') !== s.id) joined.push(t.id);", "", 'ap-carry-adopted-takes-fill'),
    "M_apply_with_results_not_counted": (A, "          out.with_results += 1;\n", "", 'ap-locked-ok-result-updates-with-results'),
    "M_apply_retarget_always_moved": (A, "retarget.push([p, t, BU_SCALE_COLS.some((c) => buNum(col(t, c)) !== buNum(vals[c]))]);", "retarget.push([p, t, true]);", 'ap-locked-ok-weight-only-no-retarget-flag'),
    "M_apply_retarget_never_moved": (A, "retarget.push([p, t, BU_SCALE_COLS.some((c) => buNum(col(t, c)) !== buNum(vals[c]))]);", "retarget.push([p, t, false]);", 'ap-locked-ok-result-updates-with-results'),
    "M_apply_retarget_raw_compare": (A, "buNum(col(t, c)) !== buNum(vals[c])", "col(t, c) !== vals[c]", 'ap-int-beyond-float-multiple-direct'),
    "M_apply_retarget_keep_ignored": (A, "out, touched, late);", "out, touched, false);", 'ap-late-moderated-keeps-moderation'),
    "M_apply_add_no_mid": (A, "    if (midOn) dbRun(db, `UPDATE pm_kpi_targets SET ${BU_MID_COLS", "    if (false) dbRun(db, `UPDATE pm_kpi_targets SET ${BU_MID_COLS", 'ap-mid-add-writes-mid-columns'),
    "M_apply_add_prev_not_added": (A, "pyJsonDumps(new Map([['added', 1]]))", "pyJsonDumps(new Map([['added', 0]]))", 'ap-add-added-w'),
    "M_apply_add_description_kept": (A, "    vals.description = null;\n", "    vals.description = col(s, 'description');\n", 'ap-add-added-w'),
    "M_apply_add_not_counted": (A, "    out.added += 1;\n    buTouch(touched, p.id);\n    joined.push(tid);", "    buTouch(touched, p.id);\n    joined.push(tid);", 'ap-add-added-w'),
    "M_apply_add_untouched": (A, "    out.added += 1;\n    buTouch(touched, p.id);", "    out.added += 1;", 'ap-touched-add'),
    "M_apply_add_not_joined": (A, "    buTouch(touched, p.id);\n    joined.push(tid);", "    buTouch(touched, p.id);", 'ap-carry-added-takes-fill'),
    "M_apply_add_no_library": (A, "const lib = pyTruthy(col(s, 'library_id')) ? { id: s.library_id } : null;", "const lib = null;", 'ap-add-library-linked'),
    "M_apply_add_logs": (A, "{ buKpiId: s.id, log: false }", "{ buKpiId: s.id }", 'ap-add-added-w'),
    "M_apply_add_no_link": (A, "{ buKpiId: s.id, log: false }", "{ buKpiId: null, log: false }", 'ap-add-added-w'),
    "M_apply_no_carry": (A, "if (joined.length) out.carried = buFillCarry(db, h, me, act, s, joined);", "", 'ap-carry-added-takes-fill'),
    "M_apply_no_retarget_pass": (A, "if (retarget.length) buKpiBackToModeration", "if (false) buKpiBackToModeration", 'ap-locked-ok-result-updates-with-results'),
    "M_apply_mid_off_scale": (A, "const midOn = scale.length !== BU_SCALE_COLS.length;", "const midOn = false;", 'ap-mid-add-writes-mid-columns'),
    "M_apply_mid_on_always": (A, "const midOn = scale.length !== BU_SCALE_COLS.length;", "const midOn = true;", 'ap-adopt-by-name-ci'),
    "M_apply_have_unlinked_first": (A, "ORDER BY (bu_kpi_id IS NULL), id`", "ORDER BY id`", 'ap-have-prefers-the-linked-line'),
    "M_apply_have_name_case_sensitive": (A, "OR lower(kpi_name)=lower(?))", "OR kpi_name=?)", 'ap-adopt-by-name-ci'),
    "M_apply_have_last_wins": (A, "if (!have.has(r.subject_id)) have.set(r.subject_id, { ...r });", "have.set(r.subject_id, { ...r });", 'ap-have-prefers-the-linked-line'),
    "M_apply_bind_only_ignored": (A, "buKpiApply: (me, act, s, people, only, touched) => buKpiApply(db, h, me, act, s, people, { only, touched }),", "buKpiApply: (me, act, s, people, only, touched) => buKpiApply(db, h, me, act, s, people, { touched }),", "the bound apply passes `only` through"),
}

# name: why no test can tell it from the original
EQUIVALENT = {
    # name: (file, exact old text, exact new text, proof). Each is applied and the whole test file must stay green.
    "M_unitfill_len_ge1": (A, "return r.length === 1 && pyTruthy(r[0]!.admin_filled)", "return r.length >= 1 && pyTruthy(r[0]!.admin_filled)",
                           "pm_kpi_results.kpi_target_id is UNIQUE (schema, and OneHR's DDL), so the read returns 0 or 1 rows; a direct insert of a second result for one target "
                           "raises IntegrityError (checked on the oracle's schema)."),
    "M_eid_link_wins_main": (A, "const rest = ids.filter((e) => !out.has(e));", "const rest = ids;",
                             "the linked read then also asks for IDs that already resolved as a main ID, but its own `if (!out.has(linked_eid))` guard discards those rows; "
                             "the result Map is identical (case em-main-id-wins-over-a-link passes with it)."),
    "M_eid_main_later_row_wins": (A, "if (!out.has(r.employee_id)) out.set(r.employee_id, [r, false]);", "out.set(r.employee_id, [r, false]);",
                                  "users.employee_id is UNIQUE, so one row per ID in the main-ID read and the order never matters."),
    "M_aside_batch_1800": (A, "i += 900) {\n    const part = ids.slice(i, i + 900);", "i += 1800) {\n    const part = ids.slice(i, i + 1800);",
                           "only the batch size; the union of the parts is the same set. node:sqlite and Python 3.11's SQLite both allow 32766 variables, so the 1801 bound "
                           "values still run (sa-901-ids-batches passes with it). Only a 999-variable engine could tell them apart."),
    "M_apply_empty_pool_continues": (A, "if (!pool.length) return out;", "",
                                     "every later read is over an empty pool (`IN ()` is valid SQLite; setupReleasedMany and confirmationSetAsideIds return empty), the loop does "
                                     "not run and retarget / joined stay empty, so the same `out` comes back (ap-no-people and ap-only-nobody pass with it)."),
}


def run(files):
    out = os.path.join(tempfile.mkdtemp(), "r.json")
    env = dict(os.environ, TEST_DATABASE_URL="postgres://x@127.0.0.1:1/none", TEST_MIGRATION_DATABASE_URL="postgres://x@127.0.0.1:1/none")
    subprocess.run(["node_modules/.bin/vitest", "run", "-c", "vitest.nodb.config.ts", TEST, "--reporter=json", "--outputFile=" + out],
                   cwd=ROOT, capture_output=True, text=True, env=env)
    try:
        data = json.load(open(out))
        if not data["numTotalTests"]:
            return None
    except Exception:
        return None
    return [t["fullName"] + "" for f in data["testResults"] for t in f["assertionResults"] if t["status"] == "failed"], data["numFailedTests"]


def main():
    only = set(sys.argv[1:])
    srcs = {}
    bad = 0
    base = run(None)
    if base is None or base[1] != 0:
        print("BASELINE NOT GREEN: %s" % (base,))
        sys.exit(2)
    print("baseline green", flush=True)
    todo = {k: v for k, v in MUTANTS.items() if not only or k in only}
    try:
        for name, (f, old, new, case) in todo.items():
            p = os.path.join(ROOT, f)
            srcs.setdefault(f, open(p).read())
            orig = srcs[f]
            if orig.count(old) != 1:
                print(name, "PATTERN NOT UNIQUE (%d)" % orig.count(old), flush=True)
                bad += 1
                continue
            open(p, "w").write(orig.replace(old, new))
            try:
                res = run(f)
            finally:
                open(p, "w").write(orig)
            if res is None:
                print(name, "NO RESULT (compile error?)", flush=True)
                bad += 1
                continue
            failed, n = res
            ids = [t.split(" ")[-1] if not t.endswith(" (direct)") else t.split(" ")[-2] for t in failed]
            if os.environ.get("DISCOVER"):
                with open(os.environ["DISCOVER"], "a") as fh:
                    fh.write(json.dumps([name, n, ids]) + "\n")
            if n == 0:
                print(name, "SURVIVED", flush=True)
                bad += 1
            elif not any(t.endswith(" " + case) or t.endswith(" " + case + " (direct)") for t in failed):
                print(name, "KILLED but NOT by the named case %s (first: %s)" % (case, ", ".join(ids[:4])), flush=True)
                bad += 1
            else:
                print(name, "KILLED by", case, flush=True)
        for name, (f, old, new, proof) in EQUIVALENT.items():
            if only and name not in only:
                continue
            p = os.path.join(ROOT, f)
            srcs.setdefault(f, open(p).read())
            orig = srcs[f]
            if orig.count(old) != 1:
                print(name, "EQUIVALENT: PATTERN NOT UNIQUE (%d)" % orig.count(old), flush=True)
                bad += 1
                continue
            open(p, "w").write(orig.replace(old, new))
            try:
                res = run(f)
            finally:
                open(p, "w").write(orig)
            if res is None or res[1] != 0:
                print(name, "EQUIVALENT but the tests FAIL: %s" % (res,), flush=True)
                bad += 1
            else:
                print(name, "EQUIVALENT confirmed (tests stay green)", flush=True)
    finally:
        for f, s in srcs.items():
            open(os.path.join(ROOT, f), "w").write(s)
    print("%d mutants, %d bad, %d EQUIVALENT (proved, run green)" % (len(todo), bad, len(EQUIVALENT)))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
