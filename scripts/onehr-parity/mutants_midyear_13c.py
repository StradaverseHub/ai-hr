#!/usr/bin/env python3
"""Mid-Year slice 13c-i part 2: the hand-written TS mutants of the KPI targets import's apply step, each with a stable name (a reviewer maps a name
to its guard and to the case that kills it). Applies one mutant at a time to midyear-kpi-import-apply.ts, runs test/onehr-midyear-13c.test.ts,
restores the file, and fails if a mutant SURVIVES, is not killed by its NAMED case, or the pattern is not unique. EQUIVALENT mutants carry a
written proof and are not run.
Usage: mutants_midyear_13c.py  (TEST_DATABASE_URL / TEST_MIGRATION_DATABASE_URL are set to dummies here for the no-db config)"""
import json
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
Q = "packs/performance/onehr/midyear-kpi-import-apply.ts"
JSONF = "packs/performance/onehr/midyear-py-json.ts"
TEST = "test/onehr-midyear-13c.test.ts"
# name: (file, old, new, the test name (case id) that must be among the failures)
MUTANTS = {
    "M_eid_dot0_any": (Q, "t.endsWith('.0') && pyIsDigit(t.slice(0, -2))", "t.endsWith('.0')", 'join-eid-nondigit-dot-zero'),
    "M_eid_no_upper": (Q, 'pyStr(raw)).toUpperCase();\n  return t.endsWith', 'pyStr(raw));\n  return t.endsWith', 'new-holders-sorted-deduped'),
    "M_eid_no_dot0": (Q, "? t.slice(0, -2) : t;", "? t : t;", "join-eid-normalised"),
    "M_guests_throw_on_bad_json": (Q, "e.name === 'JSONDecodeError') return new Map();", "e.name === 'JSONDecodeError') throw e;", 'buKpiGuests reads bad JSON as no guests (54181)'),
    "M_guests_keep_empty_key": (Q, "if (!e) continue;", "", "join-guest-empty-key"),
    "M_guests_key_raw": (Q, "const e = jaEid(k);", "const e = k;", "join-guest-key-normalised"),
    "M_covers_no_unit_check": (Q, "if (person.business_group !== s.business_group || person.company !== s.company) return false;", "", "join-other-unit-eid-listed"),
    "M_covers_unit_company_only": (Q, "person.business_group !== s.business_group || person.company !== s.company", "person.company !== s.company", "join-other-bg-same-company"),
    "M_covers_guest_ignored": (Q, "if (buKpiGuests(s).has(jaEid(col(person, 'employee_id')))) return true;", "", "join-covered-by-guest"),
    "M_covers_everyone_false": (Q, "if (mode === 'everyone') return true;", "if (mode === 'everyone') return false;", "join-everyone-covered"),
    "M_covers_dept_no_trim": (Q, 'pyStrip(person.department)', 'person.department', 'join-departments-covered'),
    "M_covers_dept_null_as_text": (Q, "pyTruthy(person.department) ? pyStrip(person.department) : ''", 'pyStrip(String(person.department))', 'buKpiCovers: an empty department matches an empty list entry; an unknown mode covers nobody (54243)'),
    "M_covers_grade_min_exclusive": (Q, "g >= numJ(data.get('min'))", "g > numJ(data.get('min'))", 'join-grade-edge-min'),
    "M_covers_grade_max_exclusive": (Q, "g <= numJ(data.get('max'))", "g < numJ(data.get('max'))", 'join-grade-edge-max'),
    "M_covers_grade_letter_ok": (Q, "return g !== null && (getJ", "return (g === null || true) && (getJ", "join-grade-letter"),
    "M_covers_grade_no_min": (Q, "(getJ(data, 'min') === null || g >= numJ(data.get('min')))", 'true', 'join-grade-below'),
    "M_covers_grade_no_max": (Q, "(getJ(data, 'max') === null || g <= numJ(data.get('max')))", 'true', 'join-grade-above'),
    "M_covers_people_ignored_grade_mode": (Q, "if (mode === 'pick' || mode === 'holders') {", "if (mode === 'pick') {", "join-already-in"),
    "M_covers_unknown_mode_true": (Q, 'pySetOf(truthyJ(p) ? p : []));\n  }\n  return false;', 'pySetOf(truthyJ(p) ? p : []));\n  }\n  return true;', 'buKpiCovers: an empty department matches an empty list entry; an unknown mode covers nobody (54243)'),
    "M_covers_people_null_throws": (Q, 'strIn(jaEid(person.employee_id), pySetOf(truthyJ(p) ? p : []))', 'strIn(jaEid(person.employee_id), pySetOf(p))', 'join-people-null'),
    "M_refusal_why_ignored": (Q, "if (pyTruthy(why)) return why as string;", "", "new-cycle-refusal"),
    "M_refusal_not_holders": (Q, "srow.carriers !== 'holders' || srow.weight_mode !== 'own'", "srow.weight_mode !== 'own'", "buAddCycleRefusal refuses a setup that is not holders at its own weight (54660)"),
    "M_touch_zero": (Q, "if (touched !== null && pyTruthy(uid))", "if (touched !== null)", "create-subject-zero"),
    "M_touch_retarget_lost": (Q, "pyTruthy(retarget) || Boolean(touched.get(uid))", "pyTruthy(retarget)", "buTouch keeps an earlier retarget flag and sets it on request (141647)"),
    "M_redo_per_person": (Q, "if (!per.has(p.id)) per.set(p.id, []);", "per.set(p.id, []);", "create-two-lines-one-person"),
    "M_redo_per_cycle": (Q, "if (!b.has(act.id)) b.set(act.id, new Map());", "b.set(act.id, new Map());", "create-two-people"),
    "M_moderator_no_delete": (Q, "dbRun(db, 'DELETE FROM pm_kpi_target_approvers WHERE kpi_target_id=?', [kpiTargetId]);", "", "update-clears-chain"),
    "M_moderator_seq_zero": (Q, "let seq = 1;", "let seq = 0;", "create-two-approvers"),
    "M_setup_lib_missing_ok": (Q, "if (!lib0 || tr === null ||", "if (tr === null ||", "new-lib-missing"),
    "M_setup_exists_ignored": (Q, "if (db.get('SELECT 1 FROM pm_bu_kpis WHERE cycle_id=? AND business_group=? AND company=? AND kpi_name=?', [act.id, col(g, 'bg'), col(g, 'co'), lib.kpi_name])) return null;", "", "new-setup-exists"),
    "M_setup_exists_any_unit": (Q, "AND business_group=? AND company=? AND kpi_name=?', [act.id, col(g, 'bg'), col(g, 'co'), lib.kpi_name]", "AND kpi_name=?', [act.id, lib.kpi_name]", "new-setup-exists-other-unit"),
    "M_setup_exists_any_cycle": (Q, "WHERE cycle_id=? AND business_group=? AND company=? AND kpi_name=?', [act.id,", "WHERE business_group=? AND company=? AND kpi_name=?', [", "new-setup-exists-other-cycle"),
    "M_setup_eids_unsorted": (Q, "].sort(cpCmp);\n  const st", "];\n  const st", "new-holders-ids-descending"),
    "M_setup_eids_not_deduped": (Q, "...new Set(\n      (col(g, 'holders') as Rec[]).map(", "...Array.from(\n      (col(g, 'holders') as Rec[]).map(", "ktiMakeSetup lists one holder once, sorted, and raises TypeError for a holder with no user (48434)"),
    "M_setup_eids_raw": (Q, "return jaEid(u.employee_id);", "return u.employee_id;", "new-holders-sorted-deduped"),
    "M_setup_unit_lib_first": (Q, "kpiUnitNormalise(pyTruthy(col(tr, 'unit')) ? tr.unit : lib.unit)", "kpiUnitNormalise(lib.unit)", "new-unit-from-target"),
    "M_setup_unit_target_only": (Q, "kpiUnitNormalise(pyTruthy(col(tr, 'unit')) ? tr.unit : lib.unit)", "kpiUnitNormalise(tr.unit)", "new-unit-from-library"),
    "M_setup_unit_raw": (Q, "kpiUnitNormalise(pyTruthy(col(tr, 'unit')) ? tr.unit : lib.unit)", "(pyTruthy(col(tr, 'unit')) ? tr.unit : lib.unit)", "new-unit-alias"),
    "M_setup_n_holders_only": (Q, "(g.holders as unknown[]).length + (col(g, 'guests') as unknown[]).length", "(g.holders as unknown[]).length", "new-guests-only"),
    "M_setup_pick_inverted": (Q, "pick: !pyTruthy(col(g, 'bu_here')),", "pick: pyTruthy(col(g, 'bu_here')),", "new-bu-here"),
    "M_setup_weight_mode": (Q, "weight_mode: 'own',\n    weight: null,", "weight_mode: 'shared',\n    weight: null,", "new-holder"),
    "M_setup_carriers": (Q, "carriers: 'holders',\n    carriers_json", "carriers: 'pick',\n    carriers_json", "new-holder"),
    "M_setup_json_sorted_keys": (Q, "carriers_json: pyJsonDumps(new Map([['people', eids]])),", 'carriers_json: JSON.stringify({ people: eids }),', 'new-holder'),
    "M_setup_gradeh_rethrown": (Q, "if (e instanceof GradehRefusal) return null;", "", "new-fell-twice"),
    "M_setup_any_error_swallowed": (Q, "if (e instanceof GradehRefusal) return null;", "return null;", "new-setup-raises-other"),
    "M_setup_missing_holder_swallowed": (Q, "if (!u) throw new PyError('TypeError', \"'NoneType' object is not subscriptable\");", "if (!u) return 'x';", "ktiMakeSetup lists one holder once, sorted, and raises TypeError for a holder with no user (48434)"),
    "M_join_no_person_check": (Q, "if (!s || !person) return false;", "if (!s) return false;", "join-person-missing"),
    "M_join_setup_prefers_item": (Q, "[pyTruthy(setupId) ? setupId : col(it, 'setup_id')]", "[col(it, 'setup_id')]", "join-uses-choice-setup"),
    "M_join_adds_any_mode": (Q, "if (s.carriers !== 'pick' && s.carriers !== 'holders') return false;", "", "join-departments-not"),
    "M_join_adds_holders_only": (Q, "s.carriers !== 'pick' && s.carriers !== 'holders'", "s.carriers !== 'holders'", "join-pick-add"),
    "M_join_no_dedupe": (Q, "if (!ppl.includes(e)) ppl.push(e);", "ppl.push(e);", "join-other-unit-eid-listed"),
    "M_join_drops_other_keys": (Q, "data.set('people', ppl);", "data = new Map([['people', ppl]]);", 'join-keeps-guests'),
    "M_join_no_updated_by": (Q, "carriers_json=?, updated_by=?, updated_at", "carriers_json=?, updated_by=updated_by, updated_at", "join-holders-add"),
    "M_join_no_reread": (Q, "s = db.get('SELECT * FROM pm_bu_kpis WHERE id=?', [s.id])!;", "", "ktiBuJoin reads an empty carriers text as {} and hands the writer the setup it just updated (48460)"),
    "M_join_empty_json_throws": (Q, 'let data: any = pyTruthy(s.carriers_json) ? pyJsonLoads(s.carriers_json) : new Map();', 'let data: any = pyJsonLoads(s.carriers_json);', 'ktiBuJoin reads an empty carriers text as {} and hands the writer the setup it just updated (48460)'),
    "M_join_data_falsy_kept": (Q, 'if (!truthyJ(data)) data = new Map();', '', 'join-person-of-other-unit-list-json'),
    "M_join_bu_keep_own_kept": (Q, "SET bu_kpi_id=?, bu_keep_own=0 WHERE id=?", "SET bu_kpi_id=? WHERE id=?", "join-resets-keep-own"),
    "M_join_held_not_undone": (Q, "dbRun(db, 'UPDATE pm_kpi_targets SET bu_kpi_id=NULL WHERE id=? AND bu_prev_json IS NULL', [tid]);", "", "join-held"),
    "M_join_held_prev_undone": (Q, "WHERE id=? AND bu_prev_json IS NULL'", "WHERE id=?'", "join-held-prev"),
    "M_join_held_still_true": (Q, "return false;\n  }\n  h.buFillCarry", "return true;\n  }\n  h.buFillCarry", "join-held"),
    "M_join_no_fill": (Q, "h.buFillCarry(me, act, s, [tid]);\n  return true;", "return true;", "join-holders-add"),
        "M_guest_setup_missing_ok": (Q, "if (!s || !w) return 'its BU KPI is not there any more';", "if (!w) return 'its BU KPI is not there any more';", "guest-setup-missing"),
    "M_guest_line_missing_ok": (Q, "if (!s || !w) return", "if (!s) return", "guest-line-gone"),
    "M_guest_weight_stale": (Q, "w.weightage, tid, touched)[1]", "null, tid, touched)[1]", "guest-weight-after-update"),
    "M_guest_reason_slot": (Q, "touched)[1];\n}", "touched)[0] as any;\n}", "guest-refused"),
    "M_apply_skip_ignored": (Q, "if (pyTruthy(col(r, 'skip'))) continue;", "", "skip-row"),
    "M_apply_update_inverted": (Q, "if (pyTruthy(col(r, 'existing_id'))) {", "if (!pyTruthy(col(r, 'existing_id'))) {", "update-existing"),
    "M_apply_update_no_updated_by": (Q, "updated_at=datetime('now'), updated_by=? WHERE id=?`,\n        [...UPDATE_COLS.map((c) => col(r, c)), me.id, tid],", "updated_at=datetime('now'), updated_by=updated_by WHERE id=?`,\n        [...UPDATE_COLS.map((c) => col(r, c)), tid],", "update-existing"),
    "M_apply_update_collects_redo": (Q, "      updated += 1;\n", "      updated += 1;\n      redoCollect(h, period, { id: r.subject_id }, { kind: 'kpi', tid, name: r.kpi_name });\n", "update-no-redo"),
    "M_apply_create_no_redo": (Q, "      redoCollect(h, period, { id: r.subject_id }, { kind: 'kpi', tid, name: r.kpi_name });\n", "", "create-one"),
    "M_apply_redo_name": (Q, "{ kind: 'kpi', tid, name: r.kpi_name }", "{ kind: 'kpi', tid, name: r.category }", "create-one"),
    "M_apply_created_count": (Q, "      created += 1;", "      created += 2;", "create-one"),
    "M_apply_updated_count": (Q, "      updated += 1;", "      updated += 2;", "update-existing"),
    "M_apply_no_moderator": (Q, "pmSetModerator(db, tid, col(r, 'approver_ids'));", "", "create-two-approvers"),
    "M_apply_no_touch": (Q, "buTouch(touched, r.subject_id);", "", "mixed-lines"),
    "M_apply_tid_key_name_only": (Q, "`${one(sid)}\\u0000${one(name)}`", "`${one(name)}`", "two-items-order"),
    "M_apply_tid_key_subject_only": (Q, "`${one(sid)}\\u0000${one(name)}`", "`${one(sid)}`", "ktiApply finds a person\'s line by person AND name, so a second line of the same person is not linked by the first one\'s decision"),
    "M_apply_decide_all": (Q, "if (col(it, 'status') !== 'decide') continue;", "", "not-decide"),
    "M_apply_no_tid_continue": (Q, "if (!pyTruthy(tid) || ch === null) continue;", "if (ch === null) continue;", "own-skipped-row"),
    "M_apply_choice_null_continue": (Q, "if (!pyTruthy(tid) || ch === null) continue;", "if (!pyTruthy(tid)) continue;", "no-decision"),
    "M_apply_own_no_keep": (Q, "dbRun(db, 'UPDATE pm_kpi_targets SET bu_keep_own=1 WHERE id=?', [tid]);", "", "own-sets-keep-own"),
    "M_apply_own_no_count": (Q, "      kept += 1;", "", "own-kept"),
    "M_apply_own_no_continue": (Q, "      kept += 1;\n      continue;", "      kept += 1;", "own-kept"),
    "M_apply_saved_sid": (Q, "if (ch.kind === 'saved') sid = col(ch, 'setup_id');", "if (ch.kind === 'saved') sid = col(it, 'setup_id');", "join-uses-choice-setup"),
    "M_apply_new_gkey_missing_ok": (Q, "if (!plan.has(gk)) throw keyErr(String(gk));", "if (!plan.has(gk)) continue;", "new-gkey-missing"),
    "M_apply_new_not_cached": (Q, "if (!newId.has(gk)) {", "if (true) {", "new-two-lines-one-gkey"),
    "M_apply_made_count": (Q, "made += pyTruthy(id) ? 1 : 0;", "made += 1;", "new-lib-missing"),
    "M_apply_fell_cached": (Q, "newId.set(gk, id);", "if (id !== null) newId.set(gk, id);", "new-fell-twice"),
    "M_apply_fell_words": (Q, "could not be set up`", "could not be made`", "new-lib-missing"),
    "M_apply_fell_not_continue": (Q, "could not be set up`]);\n        continue;", "could not be set up`]);", "new-fell-guest-and-setup-id"),
    "M_apply_fell_unit": (Q, "${pyStr(ch.unit)} could", "${pyStr(it.unit_co)} could", "new-lib-missing"),
    "M_apply_join_company_cmp": (Q, "if (col(it, 'unit_co') === col(ch, 'co')) {", "if (col(it, 'unit_co') !== col(ch, 'co')) {", "guest-joins"),
    "M_apply_join_count": (Q, "joined += 1;", "joined += 2;", "join-holders-add"),
    "M_apply_guest_count": (Q, "guests += 1;", "guests += 2;", "guest-joins"),
    "M_apply_guest_fell_eid": (Q, "else fell.push([it.eid, it.kpi_name, why]);", "else fell.push([it.subject_id, it.kpi_name, why]);", "guest-refused"),
    "M_apply_guest_empty_why": (Q, "if (why === null || why === undefined) guests += 1;", "if (!pyTruthy(why)) guests += 1;", "guest-empty-why"),
    "M_apply_no_flush": (Q, "const [, , left] = h.buFollowFlush(me, period.id, touched, 'kpi_import');", "const left = 0;", "flush-left"),
    "M_apply_flush_event": (Q, "touched, 'kpi_import')", "touched, 'kpi')", "flush-left"),
    "M_apply_redo_kept_on_raise": (Q, "    h.redoBucket().clear();\n    throw e;", "    throw e;", "flush-raises"),
    "M_apply_redo_cleared_on_success": (Q, "    return apply(db, h, me, period, chk, m, decisions);", "    const r = apply(db, h, me, period, chk, m, decisions);\n    h.redoBucket().clear();\n    return r;", "create-one"),
    "M_getj_null_nonobject": (JSONF, "if (!(d instanceof Map)) throw new PyError('AttributeError', \"object has no attribute 'get'\");", "if (!(d instanceof Map)) return null;", "join-grade-json-list"),
    "M_json_after_everyone": (Q, "  const data: any = pyTruthy(text) ? pyJsonLoads(text) : new Map();\n  if (mode === 'everyone') return true;", "  if (mode === 'everyone') return true;\n  const data: any = pyTruthy(text) ? pyJsonLoads(text) : new Map();", "join-everyone-bad-json"),
    "M_covers_grade_no_trunc": (Q, "return Math.trunc(jg);", "return jg;", "join-grade-int-float-edge"),
    "M_covers_unit_co_no_col": (Q, "if (col(it, 'unit_co') === col(ch, 'co')) {", "if (it.unit_co === ch.co) {", "item-missing-unit-co"),
    "M_covers_ch_co_no_col": (Q, "if (col(it, 'unit_co') === col(ch, 'co')) {", "if (col(it, 'unit_co') === ch.co) {", "choice-missing-co"),
    "M_moderator_deduped": (Q, "for (const aid of approverIds) {", "for (const aid of new Set(approverIds)) {", "create-duplicate-approver"),
    "M_eid_strip_spaces_only": (Q, "const t = pyStrip(raw === null || raw === undefined ? '' : pyStr(raw)).toUpperCase();", "const t = (raw === null || raw === undefined ? '' : pyStr(raw)).replace(/^ +| +$/g, '').toUpperCase();", "join-eid-strip-python"),
    "M_apply_tid_key_untyped": (Q, "typeof v === 'string' ? `s${v}` : typeof v === 'boolean'", "typeof v === 'string' ? `n${v}` : typeof v === 'boolean'", "tid-key-int-str"),
}
# EQUIVALENT: not run, each with its proof.
EQUIVALENT = {
    "E_apply_decision_key_missing": "`dec[it.key]` for `Object.hasOwn(dec, it.key) ? dec[it.key] : null`: a missing key gives undefined instead of null, and ktiChoice matches an option by `o.value === v` (option values are strings, never null or undefined) and 'own' by string, so both find no option; item keys are 'id|name' strings, so no prototype key (toString) can reach dec.",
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
    srcs = {}
    bad = 0
    base = run(None)
    if base is None or base[1] != 0:
        print("BASELINE NOT GREEN: %s" % (base,))
        sys.exit(2)
    print("baseline green")
    try:
        for name, (f, old, new, case) in MUTANTS.items():
            p = os.path.join(ROOT, f)
            srcs.setdefault(f, open(p).read())
            orig = srcs[f]
            if orig.count(old) != 1:
                print(name, "PATTERN NOT UNIQUE (%d)" % orig.count(old))
                bad += 1
                continue
            open(p, "w").write(orig.replace(old, new))
            try:
                res = run(f)
            finally:
                open(p, "w").write(orig)
            if res is None:
                print(name, "NO RESULT (compile error?)")
                bad += 1
                continue
            failed, n = res
            if n == 0:
                print(name, "SURVIVED")
                bad += 1
            elif not any(t.endswith(" " + case) or t.endswith(" " + case + " (direct)") for t in failed):
                print(name, "KILLED but NOT by the named case %s (first: %s)" % (case, failed[0] if failed else "?"))
                bad += 1
            else:
                print(name, "KILLED by", case)
    finally:
        for f, s in srcs.items():
            open(os.path.join(ROOT, f), "w").write(s)
    print("%d mutants, %d bad, %d EQUIVALENT (proved, not run)" % (len(MUTANTS), bad, len(EQUIVALENT)))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
