#!/usr/bin/env python3
"""Mid-Year slice 13c-ii-a: the hand-written TS mutants of the BU KPI writers (midyear-bu-kpi-writers.ts, and the 13c-i helpers
buTouch / buKpiGuests in midyear-kpi-import-apply.ts), each with a stable name (a reviewer maps a name to its guard and to the case that
kills it). Applies one mutant at a time, runs test/onehr-midyear-13c2.test.ts, restores the file, and fails if a mutant SURVIVES, is not killed
by its NAMED case, or the pattern is not unique. EQUIVALENT mutants carry a written proof and are not run.
Usage: mutants_midyear_13c2.py [name ...] (TEST_DATABASE_URL / TEST_MIGRATION_DATABASE_URL are set to dummies here for the no-db config)"""
import json
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
W = "packs/performance/onehr/midyear-bu-kpi-writers.ts"
Q = "packs/performance/onehr/midyear-kpi-import-apply.ts"
TEST = "test/onehr-midyear-13c2.test.ts"
# name: (file, old, new, the test name (case id) that must be among the failures)
MUTANTS = {
    # ---- flow27 / cols
    "M_flow27_from_2028": (W, "return y !== null && y >= 2027;\n}", "return y !== null && y >= 2028;\n}", 'flow27-row-2027'),
    "M_flow27_id_from_2028": (W, "cache.set(k, y !== null && y >= 2027);", "cache.set(k, y !== null && y >= 2028);", 'flow27-id-2027'),
    "M_flow27_id_from_2026": (W, "cache.set(k, y !== null && y >= 2027);", "cache.set(k, y !== null && y >= 2026);", 'flow27-id-2026'),
    "M_flow27_row_from_2026": (W, "return y !== null && y >= 2027;\n}", "return y !== null && y >= 2026;\n}", 'flow27-row-2026'),
    "M_flow27_no_cache": (W, "if (!cache.has(k)) {", "if (true) {", 'flow27-cache-stale-within-one-request'),
    "M_flow27_cache_key_shared": (W, "const k = `_f27_${key}`;", "const k = '_f27_';", 'flow27-cache-miss-reads-fresh'),
    "M_flow27_no_falsy": (W, "if (falsy) return false;", "", 'flow27-none'),
    "M_flow27_id_no_int_parse": (W, "const key = pyIntParse(String(cycle));", "const key = Number(cycle);", 'flow27-str-float'),
    "M_flow27_year_text_loose": (W, "(typeof y === 'number' && Number.isInteger(y) ? y : null)", "(y === null || y === undefined || Number.isNaN(Number(y)) ? null : Number(y))", 'flow27-dict-text-2027'),
    "M_flow27_missing_cycle_row": (W, "const y = flow27Year(r !== undefined ? col(r, 'year') : null);", "const y = flow27Year(r !== undefined ? col(r, 'year') : 2027);", 'flow27-id-missing'),
    "M_flow27_id_bad_text_true": (W, "if (key === null) return false;", "if (key === null) return true;", 'flow27-id-str-words'),
    "M_cols_no_mid": (W, "return [...BU_SCALE_COLS, ...(cycleFlow27(db, h, act) ? BU_MID_COLS : [])];", "return [...BU_SCALE_COLS];", 'cols-id-flow'),
    "M_cols_always_mid": (W, "return [...BU_SCALE_COLS, ...(cycleFlow27(db, h, act) ? BU_MID_COLS : [])];", "return [...BU_SCALE_COLS, ...BU_MID_COLS];", 'cols-id-plain'),
    "M_cols_no_scale": (W, "return [...BU_SCALE_COLS, ...(cycleFlow27", "return [...(cycleFlow27", 'cols-id-flow'),
    "M_save_cols_no_mid": (W, "const cols: readonly string[] = [...BU_SAVE_COLS, ...(cycleFlow27(db, h, act) ? BU_MID_COLS : [])];", "const cols: readonly string[] = [...BU_SAVE_COLS];", 'so-insert-flow27-mid-given'),
    "M_save_cols_always_mid": (W, "const cols: readonly string[] = [...BU_SAVE_COLS, ...(cycleFlow27(db, h, act) ? BU_MID_COLS : [])];", "const cols: readonly string[] = [...BU_SAVE_COLS, ...BU_MID_COLS];", 'so-insert-nonflow-mid-given'),
    # ---- band / grade / weight
    "M_band_none_grade": (W, "if (g === null || g === undefined) return null;", "if (g === null || g === undefined) return new Map([['w', null]]);", 'band-none-grade'),
    "M_band_min_exclusive": (W, "g >= numJ(mn)", "g > numJ(mn)", 'band-low-edge'),
    "M_band_max_exclusive": (W, "g <= numJ(mx)", "g < numJ(mx)", 'band-high-edge'),
    "M_band_max_zero_open": (W, "(mx === null || g <= numJ(mx))", "(!truthyJ(mx) || g <= numJ(mx))", 'band-max-zero-above'),
    "M_band_last_wins": (W, "numJ(mx))) return b;\n  }\n  return null;", "numJ(mx))) found = b;\n  }\n  return found;", 'band-first-wins'),
    "M_band_null_bands_iterated": (W, "for (const b of truthyJ(bands) ? pyIter(bands) : []) {", "for (const b of pyIter(bands)) {", 'band-none-bands'),
    "M_wt_grade_no_default_bands": (W, "(pyTruthy(bj) ? bj : '[]')", "bj", 'wt-grade-no-bands-none'),
    "M_wt_grade_no_band_none": (W, "if (!truthyJ(b)) return null;", "if (b === null) return null;", 'wt-review-grade-bands-band-no-keys'),
    "M_wt_mode_grade_off": (W, "if (mode === 'grade') {", "if (mode === 'gradeX') {", 'wt-grade-band'),
    "M_wt_mode_own_off": (W, "if (mode === 'own') {", "if (mode === 'ownX') {", 'wt-own-line'),
    "M_wt_one_weight_from_line": (W, "  return col(s, 'weight');\n}", "  return truthyRec(line) ? col(line, 'weightage') : col(s, 'weight');\n}", 'wt-one-not-ignoring-line'),
    "M_wt_own_line_truthy": (W, "if (truthyRec(line)) return col(line, 'weightage');", "if (line !== null) return col(line, 'weightage');", 'wt-own-empty-line-falsy'),
    "M_wt_guest_line_none_ignored": (W, "if (truthyRec(line) && col(line, 'weightage') !== null) return col(line, 'weightage');", "if (truthyRec(line)) return col(line, 'weightage');", 'wt-guest-line-weight-none-uses-guest'),
    "M_wt_guest_line_never": (W, "if (truthyRec(line) && col(line, 'weightage') !== null) return col(line, 'weightage');", "", 'wt-guest-line-weight'),
    "M_wt_guest_eid_raw": (W, "return guests.get(jaEid(col(person, 'employee_id')));", "return guests.get(String(col(person, 'employee_id')));", 'wt-guest-lowercase-eid'),
    "M_wt_added_eid_raw": (W, "return getJ(added, jaEid(col(person, 'employee_id')));", "return getJ(added, String(col(person, 'employee_id')));", 'wt-own-no-line-added-padded-person'),
    "M_wt_added_default_json": (W, "(pyTruthy(col(s, 'carriers_json')) ? col(s, 'carriers_json') : '{}')", "col(s, 'carriers_json')", 'wt-own-no-line-no-json'),
    "M_wt_added_bad_json_raises": (W, "if (e instanceof PyError && e.name === 'JSONDecodeError') added = new Map();\n      else throw e;", "throw e;", 'wt-own-no-line-bad-json'),
    # ---- add weight
    "M_aw_no_percent_strip": (W, ".replaceAll('%', '')", "", 'ag-weight-pct'),
    "M_aw_no_strip": (W, "pyFloatParse(pyStrip(pyStr(", "pyFloatParse((pyStr(", 'aw-review-00'),
    "M_aw_nonfinite_kept": (W, "return Number.isFinite(w) ? w : 0.0;", "return w;", 'ag-weight-nan'),
    "M_aw_words_raise": (W, "if (e instanceof Error && e.message === 'ValueError') return 0.0;\n    throw e;", "throw e;", 'ag-weight-words'),
    "M_aw_words_one": (W, "if (e instanceof Error && e.message === 'ValueError') return 0.0;", "if (e instanceof Error && e.message === 'ValueError') return 1.0;", 'ag-weight-words'),
    "M_aw_abs": (W, "return Number.isFinite(w) ? w : 0.0;", "return Number.isFinite(w) ? Math.abs(w) : 0.0;", 'aw-19'),
    # ---- pool
    "M_pool_chunk_901": (W, "i += 900) {\n    const part = ids.slice(i, i + 900);", "i += 901) {\n    const part = ids.slice(i, i + 901);", 'pool-chunks-901'),
    "M_pool_chunk_899": (W, "i += 900) {\n    const part = ids.slice(i, i + 900);", "i += 899) {\n    const part = ids.slice(i, i + 899);", 'pool-chunks-900'),
    "M_pool_part_899": (W, "ids.slice(i, i + 900)", "ids.slice(i, i + 899)", 'pool-chunks-900'),
    "M_pool_part_901": (W, "ids.slice(i, i + 900)", "ids.slice(i, i + 901)", 'pool-chunks-901'),
    "M_pool_step_899": (W, "i += 900)", "i += 899)", 'pool-chunks-900'),
    "M_pool_ids_unsorted": (W, "const ids = [...guests.keys()].sort(cpCmp);", "const ids = [...guests.keys()];", 'pool-chunks-901-keys-reversed'),
    "M_pool_ids_reverse": (W, "[...guests.keys()].sort(cpCmp)", "[...guests.keys()].sort((a, b) => cpCmp(b, a))", 'pool-chunks-901'),
    "M_pool_order_id": (W, "ORDER BY full_name`", "ORDER BY id`", 'pool-order-by-name-not-id'),
    "M_pool_order_none": (W, " ORDER BY full_name`", "`", 'pool-order-by-name-not-id'),
    "M_pool_order_desc": (W, "ORDER BY full_name`", "ORDER BY full_name DESC`", 'pool-order-by-name-not-id'),
    "M_pool_admins": (W, " AND role!='admin'", "", 'pool-filters'),
    "M_pool_demo": (W, " AND COALESCE(is_demo,0)=0", "", 'pool-filters'),
    "M_pool_no_trim": (W, "UPPER(TRIM(employee_id)) IN", "UPPER(employee_id) IN", 'pool-padded-eid-matches'),
    "M_pool_no_upper": (W, "UPPER(TRIM(employee_id)) IN", "TRIM(employee_id) IN", 'so-made-flag-and-own-guests'),
    "M_pool_takes_part": (W, " AND ${h.participantSql('', 'pm')}", "", 'pool-filters'),
    "M_pool_any_group": (W, "WHERE business_group=? AND role!='admin'", "WHERE ?=? AND role!='admin'", 'pool-filters'),
    "M_pool_group_arg": (W, "[col(s, 'business_group'), ...part]", "[col(s, 'company'), ...part]", 'pool-filters'),
    "M_pool_no_dedup_person": (W, "if (!have.has(col(r, 'id')) && guests.has(", "if (guests.has(", 'pool-dedup-person-first'),
    "M_pool_people_dropped": (W, "const out: Rec[] = [...people];", "const out: Rec[] = [];", 'pool-people-order-kept'),
    "M_pool_row_trimmed": (W, "out.push({ ...r });", "out.push({ id: r.id, employee_id: r.employee_id });", 'pool-full-rows'),
    "M_pool_no_copy_alias": (W, "const out: Rec[] = [...people];\n  const guests = buKpiGuests(s);\n  if (guests.size === 0) return out;", "const out: Rec[] = people;\n  const guests = buKpiGuests(s);\n  if (guests.size === 0) return out;", 'pool-no-guests-result-is-a-copy'),
    # ---- remark / log
    "M_remark_always_append": (W, "if (detail.includes(r)) return detail;", "", 'remark-detail-with-remark-direct'),
    "M_remark_separator": (W, "`${detail} · remark: ${r}`", "`${detail} - remark: ${r}`", 'remark-detail-plain-direct'),
    "M_remark_empty_detail": (W, "return `remark: ${pyStr(r)}`;", "return detail as any;", 'remark-empty-detail-direct'),
    "M_remark_no_remark": (W, "if (!pyTruthy(r)) return detail as any;", "", 'remark-no-remark-direct'),
    "M_remark_none_detail_text": (W, "return `remark: ${pyStr(r)}`;", "return `remark: ${pyStr(r)}${pyStr(detail)}`;", 'remark-none-detail-direct'),
    "M_log_no_remark": (W, "withSuperRemark(h, detail), target]", "detail, target]", 'so-audit-remark-appended'),
    "M_log_actor_target": (W, "[actorId, action, withSuperRemark(h, detail), target]", "[target, action, withSuperRemark(h, detail), actorId]", 'so-audit-actor-and-action'),
    "M_log_target_dropped": (W, "withSuperRemark(h, detail), target]", "withSuperRemark(h, detail), null]", 'ag-ok-basic'),
    # ---- unit row
    "M_unit_row_star_default": (W, "(pyTruthy(libCo) ? libCo : '*') === co", "libCo === co", 'unit_row-lib-company-empty-direct'),
    "M_unit_row_flag_never": (W, "(pyTruthy(libCo) ? libCo : '*') === co) {", "false) {", 'unit_row-flag-own'),
    "M_unit_row_flag_word": (W, "return [col(lib, 'id'), 'flag'];", "return [col(lib, 'id'), 'copy'];", 'unit_row-flag-own'),
    "M_unit_row_flag_no_bu_level": (W, "UPDATE pm_kpi_library SET bu_level=1, updated_at=datetime('now'), updated_by=? WHERE id=?", "UPDATE pm_kpi_library SET updated_at=datetime('now'), updated_by=? WHERE id=?", 'unit_row-flag-own'),
    "M_unit_row_flag_by": (W, "[col(me, 'id'), col(lib, 'id')]);\n    return", "[null, col(lib, 'id')]);\n    return", 'unit_row-flag-sets-updated-by'),
    "M_unit_row_numbers_copied": (W, "'updated_by', ...LIB_NUMBER_COLS]);", "'updated_by']);", 'unit_row-copy-drops-numbers'),
    "M_unit_row_skip_updated_by": (W, "'created_by', 'updated_at', 'updated_by', ...LIB", "'created_by', 'updated_at', ...LIB", 'unit_row-copy-carries-no-updated-by'),
    "M_unit_row_skip_created_by": (W, "'id', 'created_at', 'created_by', 'updated_at'", "'id', 'created_at', 'updated_at'", 'unit_row-copy-new'),
    "M_unit_row_inactive": (W, "{ company: co, bu_level: 1, active: 1 }", "{ company: co, bu_level: 1 }", 'unit_row-copy-from-inactive-lib'),
    "M_unit_row_no_bu_level": (W, "{ company: co, bu_level: 1, active: 1 }", "{ company: co, active: 1 }", 'unit_row-copy-new'),
    "M_unit_row_company_kept": (W, "{ company: co, bu_level: 1, active: 1 }", "{ bu_level: 1, active: 1 }", 'unit_row-copy-new-from-other-unit'),
    "M_unit_row_values_dropped": (W, "for (const c of cols) vals[c] = ownGet(lib, c);", "for (const c of cols) vals[c] = null;", 'unit_row-copy-new'),
    "M_unit_row_same_company": (W, "WHERE business_group=? AND company=? AND department=? AND tier_n=? AND job_grade=? AND kpi_name=?'", "WHERE business_group=? AND department=? AND tier_n=? AND job_grade=? AND kpi_name=?'", 'unit_row-copy-existing-inactive'),
    "M_unit_row_same_company_arg": (W, "[col(lib, 'business_group'), co, col(lib, 'department')", "[col(lib, 'business_group'), col(lib, 'company'), col(lib, 'department')", 'unit_row-copy-existing-inactive'),
    "M_unit_row_same_word": (W, "return [same.id, 'copy'];", "return [same.id, 'flag'];", 'unit_row-copy-existing-inactive'),
    "M_unit_row_same_by": (W, "[...cols.map((c) => vals[c]), col(me, 'id'), same.id]", "[...cols.map((c) => vals[c]), null, same.id]", 'unit_row-copy-existing-lib-updated-by'),
    "M_unit_row_new_by": (W, "[...cols.map((c) => vals[c]), col(me, 'id')]);\n  return [Number", "[...cols.map((c) => vals[c]), null]);\n  return [Number", 'unit_row-copy-new'),
    "M_unit_row_new_word": (W, "return [Number(r.lastInsertRowid), 'copy'];", "return [Number(r.lastInsertRowid), 'flag'];", 'unit_row-copy-new'),
    "M_unit_row_dept_ignored": (W, "AND department=? AND tier_n=?", "AND tier_n=?", 'unit_row-copy-existing-different-dept-is-new'),
    "M_unit_row_bg_ignored": (W, "WHERE business_group=? AND company=? AND department=?", "WHERE company=? AND department=?", 'unit_row-copy-existing-different-bg-is-new'),
    "M_unit_row_tier_ignored": (W, "AND tier_n=? AND job_grade=?", "AND job_grade=?", 'unit_row-copy-existing-different-tier-is-new'),
    "M_unit_row_grade_ignored": (W, "AND job_grade=? AND kpi_name=?", "AND kpi_name=?", 'unit_row-copy-existing-different-grade-is-new'),
    # ---- trail
    "M_trail_with_results": (W, "if (truthyJ(col(n, 'with_results'))) s +=", "if (false) s +=", 'trail-with-results'),
    "M_trail_remoderated": (W, "if (truthyJ(col(n, 'remoderated'))) s +=", "if (false) s +=", 'trail-remoderated'),
    "M_trail_differs": (W, "if (truthyJ(col(n, 'differs'))) s +=", "if (false) s +=", 'trail-held-differs'),
    "M_trail_held_other_sign": (W, "numJ(col(n, 'held')) - numJ(col(n, 'differs'))", "numJ(col(n, 'held'))", 'trail-held-differs'),
    "M_trail_held_gate_positive": (W, "if (heldOther !== 0) s +=", "if (heldOther > 0) s +=", 'trail-held-less-than-differs'),
    "M_trail_held_gate_never": (W, "if (heldOther !== 0) s +=", "if (false) s +=", 'trail-held-acted'),
    "M_trail_own": (W, "if (truthyJ(col(n, 'own'))) s +=", "if (false) s +=", 'trail-own'),
    "M_trail_kept": (W, "if (truthyJ(opt('kept_moderated'))) s +=", "if (false) s +=", 'trail-kept-moderated'),
    "M_trail_released": (W, "if (truthyJ(opt('released'))) s +=", "if (false) s +=", 'trail-released'),
    "M_trail_set_aside": (W, "if (truthyJ(opt('set_aside'))) s +=", "if (false) s +=", 'trail-set-aside'),
    "M_trail_kept_zero": (W, "if (truthyJ(opt('kept_moderated'))) s +=", "if (opt('kept_moderated') !== undefined) s +=", 'trail-kept-moderated-zero'),
    "M_trail_released_zero": (W, "if (truthyJ(opt('released'))) s +=", "if (opt('released') !== undefined) s +=", 'trail-released-zero'),
    "M_trail_set_aside_zero": (W, "if (truthyJ(opt('set_aside'))) s +=", "if (opt('set_aside') !== undefined) s +=", 'trail-set-aside-zero'),
    "M_trail_word_results": (W, "with results took the target", "with results took the targets", 'trail-with-results'),
    "M_trail_word_remoderated": (W, "went back to their moderators", "went back to the moderator", 'trail-remoderated'),
    "M_trail_word_differs": (W, "held: the method or unit differs", "held: method or unit differs", 'trail-held-differs'),
    "M_trail_word_acted": (W, "held: someone acted on them", "held: someone acted", 'trail-held-acted'),
    "M_trail_word_own": (W, "kept their own in a KPI import", "kept their own", 'trail-own'),
    "M_trail_word_kept": (W, "(the Department Review has started: the line is scored against the new target)", "(the Department Review has started)", 'trail-kept-moderated'),
    "M_trail_word_released": (W, "left as they are: their result is released", "left as they are", 'trail-released'),
    "M_trail_word_set_aside": (W, "skipped: the Confirmations import set their KPI lines aside", "skipped", 'trail-set-aside'),
    "M_trail_kept_reads_n": (W, "${fmtD(n.kept_moderated)} kept their", "${fmtD(n.released)} kept their", 'trail-all'),
    # ---- flush
    "M_flush_cycle_gate": (W, "|| !pyTruthy(cycleId)) return [0, 0, 0];", "|| false) return [0, 0, 0];", 'flush-no-cycle-zero'),
    "M_flush_touched_none_gate": (W, "if (touched === null || touched.size === 0 ||", "if (touched.size === 0 ||", 'flush-none-touched'),
    "M_flush_again_set": (W, ".filter(([, r]) => r).map(", ".filter(([, r]) => !r).map(", 'flush-mixed'),
    "M_flush_plain_set": (W, ".filter(([, r]) => !r).map(", ".filter(([, r]) => r).map(", 'flush-mixed'),
    "M_flush_room_start": (W, "let room = RR_CAPTURE_BATCH;", "let room = RR_CAPTURE_BATCH - 1;", 'flush-cap-300-retarget-250-plain-100'),
    "M_flush_batch_299": (W, "export const RR_CAPTURE_BATCH = 300;", "export const RR_CAPTURE_BATCH = 299;", 'flush-cap-exactly-300-retarget'),
    "M_flush_batch_301": (W, "export const RR_CAPTURE_BATCH = 300;", "export const RR_CAPTURE_BATCH = 301;", 'flush-cap-301-retarget'),
    "M_flush_again_event": (W, "again, 'bu_kpi_retarget', room", "again, event, room", 'flush-mixed'),
    "M_flush_plain_event": (W, "plain, event, room", "plain, 'bu_kpi_retarget', room", 'flush-event-name-given'),
    "M_flush_room_not_shrunk": (W, "left += c; room -= a;", "left += c;", 'flush-cap-300-retarget-250-plain-100'),
    "M_flush_room_shrinks_by_asked": (W, "left += c; room -= a;", "left += c; room -= b;", 'flush-room-shrinks-by-done-only'),
    "M_flush_plain_room_dropped": (W, "plain, event, room)", "plain, event, RR_CAPTURE_BATCH)", 'flush-cap-300-retarget-250-plain-100'),
    "M_flush_plain_done": (W, "    const [a, b, c] = h.kpeRecordsFollow(db, me, cycleId, plain, event, room);\n    done += a; ask += b; left += c;", "    const [a, b, c] = h.kpeRecordsFollow(db, me, cycleId, plain, event, room);\n    ask += b; left += c;", 'flush-sums-both-groups'),
    "M_flush_plain_ask": (W, "    const [a, b, c] = h.kpeRecordsFollow(db, me, cycleId, plain, event, room);\n    done += a; ask += b; left += c;", "    const [a, b, c] = h.kpeRecordsFollow(db, me, cycleId, plain, event, room);\n    done += a; left += c;", 'flush-sums-both-groups'),
    "M_flush_plain_left": (W, "    const [a, b, c] = h.kpeRecordsFollow(db, me, cycleId, plain, event, room);\n    done += a; ask += b; left += c;", "    const [a, b, c] = h.kpeRecordsFollow(db, me, cycleId, plain, event, room);\n    done += a; ask += b;", 'flush-sums-both-groups'),
    "M_flush_again_done": (W, "done += a; ask += b; left += c; room -= a;", "ask += b; left += c; room -= a;", 'flush-sums-both-groups'),
    "M_flush_again_ask": (W, "done += a; ask += b; left += c; room -= a;", "done += a; left += c; room -= a;", 'flush-sums-both-groups'),
    "M_flush_again_left": (W, "done += a; ask += b; left += c; room -= a;", "done += a; ask += b; room -= a;", 'flush-sums-both-groups'),
    # ---- touch / guests (13c-i helpers)
    "M_touch_never": (Q, "if (touched !== null && pyTruthy(uid)) touched.set(", "if (false) touched.set(", 'touch-empty-plain'),
    "M_touch_none_ok": (Q, "if (touched !== null && pyTruthy(uid)) touched.set(", "if (pyTruthy(uid)) touched!.set(", 'touch-none'),
    "M_touch_uid_zero": (Q, "if (touched !== null && pyTruthy(uid)) touched.set(", "if (touched !== null) touched.set(", 'touch-falsy-uid-zero'),
    "M_touch_drops_retarget": (Q, "touched.set(uid, pyTruthy(retarget) || Boolean(touched.get(uid)));", "touched.set(uid, pyTruthy(retarget));", 'touch-keeps-retarget'),
    "M_touch_always_true": (Q, "touched.set(uid, pyTruthy(retarget) || Boolean(touched.get(uid)));", "touched.set(uid, true);", 'touch-plain-stays-plain'),
    "M_touch_never_true": (Q, "touched.set(uid, pyTruthy(retarget) || Boolean(touched.get(uid)));", "touched.set(uid, false);", 'touch-empty-retarget'),
    "M_touch_strict_bool": (Q, "touched.set(uid, pyTruthy(retarget) || Boolean(touched.get(uid)));", "touched.set(uid, retarget === true || Boolean(touched.get(uid)));", 'touch-truthy-non-bool-retarget'),
    "M_touch_prior_ignored": (Q, "pyTruthy(retarget) || Boolean(touched.get(uid))", "pyTruthy(retarget) || touched.get(uid) === true", 'touch-truthy-non-bool-prior'),
    "M_guests_nan_kept": (Q, "out.set(e, w !== null && Number.isFinite(w) ? w : null);", "out.set(e, w);", 'guests-weight-finite'),
    "M_guests_blank_key": (Q, "    if (!e) continue;\n    let w: number | null;", "    let w: number | null;", 'guests-blank-eid'),
    "M_guests_key_raw": (Q, "const e = jaEid(k);\n    if (!e) continue;", "const e = String(k);\n    if (!e) continue;", 'guests-dup-after-norm'),
    "M_guests_str_weight_none": (Q, "w = pyFloatParse(w0);", "w = null;", 'guests-bad-weights'),
    "M_guests_str_weight_nan_catch": (Q, "      } catch {\n        w = null;\n      }", "      } catch {\n        w = 0;\n      }", 'guests-bad-weights'),
    "M_guests_bool_weight": (Q, "else if (typeof w0 === 'boolean') w = w0 ? 1 : 0;", "else if (typeof w0 === 'boolean') w = null;", 'guests-bad-weights'),
    "M_guests_float_weight": (Q, "else if (w0 instanceof PyFloat) w = w0.v;", "else if (w0 instanceof PyFloat) w = null;", 'guests-plain'),
    "M_guests_not_map": (Q, "if (!(g instanceof Map)) return new Map();\n  const out", "const out", 'guests-guests-list'),
    "M_guests_data_not_map": (Q, "const g = data instanceof Map ? (data.has('guests') ? data.get('guests') : null) : null;", "const g = data.get('guests');", 'guests-json-null'),
    "M_guests_bad_json_raises": (Q, "if (e instanceof PyError && e.name === 'JSONDecodeError') return new Map();\n      throw e;", "throw e;", 'guests-bad-json'),
    "M_guests_nonstr_json": (Q, "if (typeof text !== 'string') return new Map();", "", 'guests-nonstr-json-direct'),
    # ---- save_one
    "M_so_no_pick_lib": (W, "if (pyTruthy(col(st, 'pick'))) {", "if (false) {", 'so-pick-flag'),
    "M_so_pick_library_id": (W, "st.library_id = lid;", "", 'so-pick-flag'),
    "M_so_pick_made": (W, "    made = how;\n", "", 'so-pick-flag'),
    "M_so_made_no_carry": (W, "if (truthyJ(made)) setItem(data, 'made', made);", "", 'so-made-carried'),
    "M_so_guests_no_carry": (W, "if (guestsSaved !== null && !inData(data, 'guests')) setItem(data, 'guests', guestsSaved);", "", 'so-guests-carried'),
    "M_so_guests_overwrite": (W, "if (guestsSaved !== null && !inData(data, 'guests')) setItem(data, 'guests', guestsSaved);", "if (guestsSaved !== null) setItem(data, 'guests', guestsSaved);", 'so-made-flag-and-own-guests'),
    "M_so_carriers_unwritten": (W, "    st.carriers_json = pyJsonDumps(data);\n  }", "  }", 'so-made-carried'),
    "M_so_saved_made_ignored": (W, "getJ(pyJsonLoads(row.carriers_json), 'made') : null;", "null : null;", 'so-made-carried'),
    "M_so_saved_guests_ignored": (W, "getJ(pyJsonLoads(row.carriers_json), 'guests') : null;", "null : null;", 'so-guests-carried'),
    "M_so_gate_made_only": (W, "if (truthyJ(made) || (guestsSaved !== null && !inData(data, 'guests'))) {", "if (truthyJ(made)) {", 'so-guests-carried'),
    "M_so_guests_saved_empty_kept": (W, "const guestsSaved = truthyJ(gs) ? gs : null;", "const guestsSaved = gs === undefined ? null : gs;", 'so-guests-saved-empty-map'),
    "M_so_mid_default_dropped": (W, "if (!Object.hasOwn(st, c)) st[c] = row !== undefined ? col(row, c) : null;", "if (!Object.hasOwn(st, c)) st[c] = null;", 'so-update-flow27-mid-from-row'),
    "M_so_mid_overwrites_given": (W, "if (!Object.hasOwn(st, c)) st[c] = row !== undefined ? col(row, c) : null;", "st[c] = row !== undefined ? col(row, c) : null;", 'so-update-flow27-mid-given'),
    "M_so_update_branch": (W, "  if (row !== undefined) {\n    dbRun(db, `UPDATE", "  if (false) {\n    dbRun(db, `UPDATE", 'so-update-nonflow-mid-from-row'),
    "M_so_update_sid": (W, "    sid = row.id;", "    sid = 1;", 'so-update-row-id-not-one'),
    "M_so_update_by": (W, "[...cols.map((c) => col(st, c)), col(me, 'id'), row.id]", "[...cols.map((c) => col(st, c)), null, row.id]", 'so-update-nonflow-mid-from-row'),
    "M_so_update_where": (W, "[...cols.map((c) => col(st, c)), col(me, 'id'), row.id]", "[...cols.map((c) => col(st, c)), col(me, 'id'), 1]", 'so-update-row-id-not-one'),
    "M_so_insert_by": (W, "...cols.map((c) => col(st, c)), col(me, 'id')]).lastInsertRowid", "...cols.map((c) => col(st, c)), null]).lastInsertRowid", 'so-insert-plain'),
    "M_so_insert_bg_co": (W, "[col(act, 'id'), bg, co, col(st, 'kpi_name'), ...cols", "[col(act, 'id'), co, bg, col(st, 'kpi_name'), ...cols", 'so-insert-plain'),
    "M_so_row_lookup_cycle": (W, "WHERE cycle_id=? AND business_group=? AND company=? AND kpi_name=?',\n    [col(act, 'id'), bg, co, col(st, 'kpi_name')]", "WHERE business_group=? AND company=? AND kpi_name=?',\n    [bg, co, col(st, 'kpi_name')]", 'so-update-other-cycle-is-insert'),
    "M_so_row_lookup_name": (W, "WHERE cycle_id=? AND business_group=? AND company=? AND kpi_name=?',\n    [col(act, 'id'), bg, co, col(st, 'kpi_name')]", "WHERE cycle_id=? AND business_group=? AND company=?',\n    [col(act, 'id'), bg, co]", 'so-update-other-name-is-insert'),
    "M_so_row_lookup_unit": (W, "WHERE cycle_id=? AND business_group=? AND company=? AND kpi_name=?',\n    [col(act, 'id'), bg, co, col(st, 'kpi_name')]", "WHERE cycle_id=? AND kpi_name=?',\n    [col(act, 'id'), col(st, 'kpi_name')]", 'so-update-other-unit-is-insert'),
    "M_so_locked_ok": (W, "{ lockedOk: true, touched }", "{ lockedOk: false, touched }", 'so-apply-locked-ok-and-no-only'),
    "M_so_touched_dropped": (W, "{ lockedOk: true, touched }", "{ lockedOk: true }", 'so-touched-passed-through-to-apply'),
    "M_so_pool_dropped": (W, "buKpiPool(db, h, act, srow, people), { lockedOk", "people, { lockedOk", 'so-pool-guests-on-apply'),
    "M_so_added_w_never": (W, "  if (truthyJ(addedW)) {\n    const clean", "  if (false) {\n    const clean", 'so-added-w-cleaned-keeps-guests-and-made'),
    "M_so_clean_keeps_added_w": (W, "filter(([a]) => a !== 'added_w'));", "filter(() => true));", 'so-added-w-g-formats'),
    "M_so_clean_sid": (W, "UPDATE pm_bu_kpis SET carriers_json=? WHERE id=?', [pyJsonDumps(clean), sid]", "UPDATE pm_bu_kpis SET carriers_json=? WHERE id=?', [pyJsonDumps(clean), 1]", 'so-update-row-id-not-one-added-w'),
    "M_so_srow_not_reread": (W, "[pyJsonDumps(clean), sid]);\n    srow = db.get('SELECT * FROM pm_bu_kpis WHERE id=?', [sid]) as Rec;", "[pyJsonDumps(clean), sid]);", 'so-added-w-g-formats'),
    "M_so_gh_never": (W, "  if (ghRefresh) {", "  if (false) {", 'so-gh-on-ok'),
    "M_so_gh_always": (W, "  if (ghRefresh) {", "  if (true) {", 'so-gh-off-no-refresh-call'),
    "M_so_gh_refusal_ignored": (W, "if (!ok) throw new GradehRefusal(pyStr(why));", "", 'so-gh-refusal-insert-catch-commit'),
    "M_so_gh_ok_falsy": (W, "if (!ok) throw new GradehRefusal(pyStr(why));", "if (ok === false) throw new GradehRefusal(pyStr(why));", 'so-gh-on-zero-ok-value'),
    "M_so_gh_why": (W, "new GradehRefusal(pyStr(why))", "new GradehRefusal('refused')", 'so-gh-refusal-message'),
    "M_so_gh_why_none": (W, "new GradehRefusal(pyStr(why))", "new GradehRefusal(String(why))", 'so-gh-refusal-why-none'),
    "M_so_gh_before_audit": (W, "  leaderLog(db, h, col(me, 'id'), 'pm_bu_kpi', detail, null);\n  return [srow, n];", "  return [srow, n];", 'so-audit-actor-and-action'),
    "M_so_log_target": (W, "'pm_bu_kpi', detail, null);", "'pm_bu_kpi', detail, col(me, 'id'));", 'so-insert-plain'),
    "M_so_log_pick_suffix": (W, "', made a BU KPI for this unit only, from the KPI library' : '';", "'' : '';", 'so-audit-pick-suffix-and-added-w'),
    "M_so_log_added_sep": (W, "suffix += ` · ${fmtD(pyLen(addedW))} added who did not carry it", "suffix += `, ${fmtD(pyLen(addedW))} added who did not carry it", 'so-audit-pick-suffix-and-added-w'),
    "M_so_log_added_unsorted": (W, "const items = [...addedW].sort((a, b) => cpCmp(a[0], b[0]));", "const items = [...addedW];", 'so-added-w-g-formats'),
    "M_so_log_added_count": (W, "${fmtD(pyLen(addedW))} added who", "${fmtD(1)} added who", 'so-audit-pick-suffix-and-added-w'),
    "M_so_log_added_pct": (W, "${pyStr(e)} at ${fmtGv(w)}%`", "${pyStr(e)} at ${fmtD(w)}%`", 'so-added-w-g-formats'),
    "M_so_log_count_singular": (W, "${isOne(stN) ? 'person' : 'people'} ` +\n    `(${fmtD(col(n, 'added'))}", "${'people'} ` +\n    `(${fmtD(col(n, 'added'))}", 'so-insert-n1-singular'),
    "M_so_log_n_from_people": (W, "set for ${fmtD(stN)} ${isOne", "set for ${fmtD(people.length)} ${isOne", 'so-log-n-differs-from-people'),
    "M_so_log_counts_order": (W, "(${fmtD(col(n, 'added'))} added, ${fmtD(col(n, 'updated'))} updated, ${fmtD(col(n, 'removed'))} taken off${buApplyTrail(n)})${suffix}`;", "(${fmtD(col(n, 'updated'))} updated, ${fmtD(col(n, 'added'))} added, ${fmtD(col(n, 'removed'))} taken off${buApplyTrail(n)})${suffix}`;", 'so-audit-trail-none'),
    "M_so_log_no_trail": (W, "taken off${buApplyTrail(n)})${suffix}`;", "taken off)${suffix}`;", 'so-audit-trail-all'),
    "M_so_log_label_company": (W, "return pyTruthy(d) ? (d as string) : pyStr(co);", "return pyStr(co);", 'so-audit-display-scripted'),
    "M_so_log_label_empty_is_display": (W, "return pyTruthy(d) ? (d as string) : pyStr(co);", "return d !== null ? (d as string) : pyStr(co);", 'so-audit-display-empty-falls-to-company'),
    "M_so_returns_n": (W, "  return [srow, n];", "  return [srow, srow];", 'so-insert-plain'),
    # ---- add_guest
    "M_ag_person_empty": (W, "const pid = truthyRec(person) ? col(person, 'id') : null;", "const pid = col(person as Rec, 'id');", 'ag-person-none-refused'),
    "M_ag_weight_none_blank": (W, "weight !== null && weight !== undefined ? weight : '', adopt", "weight, adopt", 'ag-refused-weight-none-passes-empty'),
    "M_ag_refusal_ignored": (W, "if (pyTruthy(why)) return [null, why as string];", "", 'ag-refused'),
    "M_ag_refusal_text": (W, "if (pyTruthy(why)) return [null, why as string];", "if (pyTruthy(why)) return [null, NOT_PLANNED];", 'ag-refused'),
    "M_ag_adopt_check_off": (W, "if (pyTruthy(adopt) && db.get('SELECT 1 FROM pm_kpi_targets WHERE", "if (false && db.get('SELECT 1 FROM pm_kpi_targets WHERE", 'ag-adopt-missing-line'),
    "M_ag_adopt_cycle": (W, "WHERE id=? AND subject_id=? AND cycle_id=?', [adopt, col(p, 'id'), col(act, 'id')]", "WHERE id=? AND subject_id=?', [adopt, col(p, 'id')]", 'ag-adopt-wrong-cycle'),
    "M_ag_adopt_subject": (W, "WHERE id=? AND subject_id=? AND cycle_id=?', [adopt, col(p, 'id'), col(act, 'id')]", "WHERE id=? AND cycle_id=?', [adopt, col(act, 'id')]", 'ag-adopt-wrong-subject'),
    "M_ag_adopt_id": (W, "WHERE id=? AND subject_id=? AND cycle_id=?', [adopt, col(p, 'id'), col(act, 'id')]", "WHERE subject_id=? AND cycle_id=?', [col(p, 'id'), col(act, 'id')]", 'ag-adopt-missing-line'),
    "M_ag_eid_raw": (W, "const eid = jaEid(col(p, 'employee_id'));", "const eid = String(col(p, 'employee_id'));", 'ag-lowercase-padded-eid'),
    "M_ag_weight_raw": (W, "const w = buAddWeight(weight);", "const w = Number(weight);", 'ag-weight-pct'),
    "M_ag_data_default": (W, "const data: any = pyTruthy(col(srow, 'carriers_json')) ? pyJsonLoads(srow.carriers_json) : new Map();\n  const g0", "const data: any = new Map();\n  const g0", 'ag-ok-basic'),
    "M_ag_guests_reset": (W, "    guests = new Map(g0);\n  } else guests = new Map();", "    guests = new Map();\n  } else guests = new Map();", 'ag-existing-guest-replaced'),
    "M_ag_guest_weight": (W, "guests.set(eid, new PyFloat(w));", "guests.set(eid, new PyFloat(0));", 'ag-ok-basic'),
    "M_ag_guests_stored": (W, "  data.set('guests', guests);\n", "", 'ag-ok-basic'),
    "M_ag_update_by": (W, "[pyJsonDumps(data), col(me, 'id'), col(srow, 'id')]", "[pyJsonDumps(data), null, col(srow, 'id')]", 'ag-ok-basic'),
    "M_ag_adopt_link": (W, "if (pyTruthy(adopt)) dbRun(db, 'UPDATE pm_kpi_targets SET bu_kpi_id=?, bu_keep_own=0 WHERE id=?', [srow.id, adopt]);", "", 'ag-adopt-ok'),
    "M_ag_adopt_keep_own": (W, "SET bu_kpi_id=?, bu_keep_own=0 WHERE", "SET bu_kpi_id=?, bu_keep_own=1 WHERE", 'ag-adopt-ok'),
    "M_ag_adopt_link_id": (W, "[srow.id, adopt]);\n  const n", "[0, adopt]);\n  const n", 'ag-adopt-ok'),
    "M_ag_apply_row": (W, "h.buKpiApply(db, me, act, row, [p as Rec]", "h.buKpiApply(db, me, act, srow, [p as Rec]", 'ag-ok-basic'),
    "M_ag_apply_only": (W, "{ only: (p as Rec).id, touched }", "{ touched }", 'ag-ok-basic'),
    "M_ag_apply_touched": (W, "{ only: (p as Rec).id, touched }", "{ only: (p as Rec).id }", 'ag-touched-collects'),
    "M_ag_apply_locked": (W, "{ only: (p as Rec).id, touched }", "{ only: (p as Rec).id, touched, lockedOk: true }", 'ag-ok-basic'),
    "M_ag_adopt_held": (W, "? isZero(col(n, 'held')) && isZero(col(n, 'added'))", "? isZero(col(n, 'added'))", 'ag-adopt-held-rollback'),
    "M_ag_adopt_added": (W, "? isZero(col(n, 'held')) && isZero(col(n, 'added'))", "? isZero(col(n, 'held'))", 'ag-adopt-added-rollback'),
    "M_ag_adopt_linked": (W, "AND bu_kpi_id=?', [adopt, srow.id])", "AND bu_kpi_id=?', [adopt, 0])", 'ag-adopt-line-unlinked-by-apply'),
    "M_ag_added_exactly_one": (W, "    : isOne(col(n, 'added'));", "    : !isZero(col(n, 'added'));", 'ag-notadopt-added-two-rollback'),
    "M_ag_not_ok": (W, "if (!ok) return [null, NOT_PLANNED];", "", 'ag-adopt-held-rollback'),
    "M_ag_carry_people": (W, "pyLen(truthyJ(pp) ? pp : []) + guests.size", "guests.size", 'ag-ok-basic'),
    "M_ag_carry_singular": (W, "nCarry === 1 ? 'person' : 'people'", "'people'", 'ag-ok-n-carry-singular'),
    "M_ag_log_person": (W, "leaderLog(db, h, col(me, 'id'), 'pm_bu_kpi', detail, (p as Rec).id);", "leaderLog(db, h, col(me, 'id'), 'pm_bu_kpi', detail, null);", 'ag-ok-basic'),
    "M_ag_log_counts_order": (W, "(${fmtD(col(n, 'added'))} added, ${fmtD(col(n, 'updated'))} updated, ${fmtD(col(n, 'removed'))} taken off) · 1 added", "(${fmtD(col(n, 'updated'))} updated, ${fmtD(col(n, 'added'))} added, ${fmtD(col(n, 'removed'))} taken off) · 1 added", 'ag-ok-basic'),
    "M_ag_log_person_company": (W, "${lab(col(p, 'business_group'), col(p, 'company'))} at", "${lab(bg, co)} at", 'ag-ok-basic'),
    "M_ag_log_weight_g": (W, "at ${fmtGv(w)}%)${pyTruthy(adopt)", "at ${fmtD(w)}%)${pyTruthy(adopt)", 'ag-ok-basic'),
    "M_ag_log_company": (W, "${lab(bg, co)}: '${pyStr(col(srow, 'kpi_name'))}'", "${lab(col(p, 'business_group'), col(p, 'company'))}: '${pyStr(col(srow, 'kpi_name'))}'", 'ag-ok-basic'),
    "M_ag_log_adopt": (W, "' · their imported line joined it' : ''", "'' : ''", 'ag-adopt-ok'),
    "M_ag_returns_n": (W, "  return [n, null];", "  return [row, null];", 'ag-ok-basic'),
    "M_ag_lab_company": (W, "return pyTruthy(d) ? (d as string) : pyStr(b);", "return pyStr(b);", 'ag-display-scripted'),
    "M_tx_begin_dropped": (Q, "if (!db.inTransaction()) db.begin();", "", 'so-gh-refusal-insert-catch-rollback'),
    "M_band_no_w_key": (W, "if (!(b instanceof Map) || !b.has('w')) throw keyErr('w');", "if (!(b instanceof Map) || !b.has('w')) return null;", 'wt-grade-band-no-w-key'),
    "M_band_min_text": (W, "g >= numJ(mn)", "g >= (mn as any)", 'band-min-empty-text'),
    "M_band_min_zero_open": (W, "(mn === null || g >= numJ(mn))", "(!truthyJ(mn) || g >= numJ(mn))", 'band-min-zero-negative-grade'),
    "M_flow_year_float": (W, "(typeof y === 'number' && Number.isInteger(y) ? y : null)", "(typeof y === 'number' ? y : null)", 'flow27-id-year-2027-5'),
    "M_ag_person_truthy": (W, "truthyRec(person) ? col(person, 'id') : null", "person ? col(person, 'id') : null", 'ag-person-empty-record-direct'),
    "M_remark_type_remark": (W, "typeof r !== 'string' || typeof detail !== 'string'", "typeof detail !== 'string'", 'remark-nonstr-remark-direct'),
    "M_isone_float": (W, " || (v instanceof PyFloat && v.v === 1)", "", 'so-log-n-float-one'),
}

# name: the written proof that the mutant behaves the same (not run)
EQUIVALENT = {
    "buFollowFlush empty-touched gate (touched.size === 0)": "an empty touched map yields empty again and plain lists, so neither follow call runs: the same [0, 0, 0] with or without the early return; null touched is the killable half (M_flush_touched_none_gate)",
    "withSuperRemark detail type check (typeof detail !== 'string')": "a non-string detail reaches `detail.includes`, which JavaScript refuses with a TypeError as Python's `r in detail` does; the same class name, case remark-nonstr-detail-direct pins it",
    "fmtD trailing + 0": "String(-0) is \"0\" in JS, as Python's \"%d\" % -0.5; `Math.trunc(x) + 0` and `Math.trunc(x)` print the same (case trail-minus-fraction shows the sign is dropped by the trunc)",
    "buKpiWeight gradeNum(job_grade 'H')": "gradeNum('H') is already None, so forcing None for H changes nothing",
    "flush-again-cap": "room is still RR_CAPTURE_BATCH when the retargeted pass runs, so passing the constant gives the same value",
    "flush-again-sums-done": "done, ask and left are all 0 before the first pass, so `done = a` and `done += a` are the same",
    "flush-again-sums-ask": "same: ask is 0 before the retargeted pass",
    "flush-again-sums-left": "same: left is 0 before the retargeted pass",
    "ag-pid-default": "pid is only a truth test (`if pyTruthy(pid)`); null and 0 are both falsy, so the default value never shows",
    "guests-empty-text": "an empty text and null are both caught by the guard and answered with an empty map",
    "aw-none-text": "'None' raises ValueError and answers 0.0, the same as the blank text a null gives",
    "so-guests-saved-empty": "{} and null are both falsy and the saved guests are only read as a truth value, so `guestsSaved` keeps no empty map",
    "so-clean-made": "made is already put in data whenever it is truthy, so the `clean.set('made', made)` line is a repeat",
    "pool-ja-eid-recheck": "the SQL already matched the normalised keys (UPPER(TRIM())), so the `guests.has(jaEid())` re-check never rejects a row",
    "pool-dedup-guests": "users.id is a primary key, so the SELECT cannot return one id twice and the have.add after a push changes nothing",
    "pool-copy-noop": "people is not read again after the copy, so mutating the copy or the original looks the same to the caller",
    "year-bool": "True and False are below FLOW27_FROM_YEAR (2027), as 1 and 0 are: the same answer as not an int",
    "year-zero": "0 is below the threshold, like None",
    "flow27-bool": "True raises ValueError in int(str(x).strip()), answered False; False is stopped by `not cycle`",
    "pool-no-guests-fast-path (closure only)": "people always carry `id` in the closure that calls this, so the fast path and the full path agree",
    "wt-guest-empty-guard (closure only)": "people always carry employee_id in the closure that calls this, so the empty guard never changes the answer",
    "rowget-default (closure only)": "the closure's callers pass no default; the port keeps `default` for the reachable branches only",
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
            if os.environ.get("DISCOVER"):
                with open(os.environ["DISCOVER"], "a") as fh:
                    fh.write(json.dumps([name, n, [t.split(" ")[-1] if not t.endswith(" (direct)") else t.split(" ")[-2] for t in failed]]) + "\n")
            if n == 0:
                print(name, "SURVIVED", flush=True)
                bad += 1
            elif not any(t.endswith(" " + case) or t.endswith(" " + case + " (direct)") for t in failed):
                print(name, "KILLED but NOT by the named case %s (first: %s)" % (case, ", ".join(x.split(" ")[-1] for x in failed[:4])), flush=True)
                bad += 1
            else:
                print(name, "KILLED by", case, flush=True)
    finally:
        for f, s in srcs.items():
            open(os.path.join(ROOT, f), "w").write(s)
    print("%d mutants, %d bad, %d EQUIVALENT (proved, not run)" % (len(todo), bad, len(EQUIVALENT)))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
