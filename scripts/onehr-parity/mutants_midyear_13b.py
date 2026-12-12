#!/usr/bin/env python3
"""Mid-Year slice 13b part 2: the hand-written TS mutants of the KPI import quality step, each with a stable name (a reviewer maps a name to
its guard and to the case that kills it). Applies one mutant at a time to midyear-kpi-import-quality.ts (or the model for the fmtG tie guard),
runs test/onehr-midyear-13b.test.ts, restores the file, and fails if a mutant SURVIVES, is not killed by its NAMED case, or the pattern
is not unique. EQUIVALENT mutants carry a written proof and are not run.
Usage: mutants_midyear_13b.py  (TEST_DATABASE_URL / TEST_MIGRATION_DATABASE_URL are set to dummies here for the no-db config)"""
import json
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
Q = "packs/performance/onehr/midyear-kpi-import-quality.ts"
M = "packs/performance/onehr/midyear-kpi-import-model.ts"
TEST = "test/onehr-midyear-13b.test.ts"
# name: (file, old, new, the test name (case id) that must be among the failures)
MUTANTS = {
    # fix
    "M_fix_row": (Q, "fix.get(e.kind)!.push(e.row);", "fix.get(e.kind)!.push(e.kind);", "fix-one"),
    "M_fix_one_group": (Q, "if (!fix.has(e.kind)) fix.set(e.kind, []);\n    fix.get(e.kind)!.push(e.row);", "if (!fix.has('x')) fix.set('x', []);\n    fix.get('x')!.push(e.row);", "fix-tie-kinds"),
    "M_fix_n_distinct": (Q, "n: v.length, rows:", "n: new Set(v).size, rows:", "fix-group-sort"),
    "M_fix_rows_dedup": (Q, "rows: [...new Set(v)].sort(", "rows: [...v].sort(", "fix-group-sort"),
    "M_fix_rows_sorted": (Q, "rows: [...new Set(v)].sort((a, b) => (a as number) - (b as number))", "rows: [...new Set(v)]", "fix-group-sort"),
    "M_fix_rows_string_sort": (Q, "[...new Set(v)].sort((a, b) => (a as number) - (b as number))", "[...new Set(v)].sort()", "10 comes after 9 and 2"),
    "M_fix_sort_count_direction": (Q, "b.n - a.n || cpCmp(a.kind, b.kind)", "a.n - b.n || cpCmp(a.kind, b.kind)", "fix-group-sort"),
    "M_fix_sort_tie_kind": (Q, "b.n - a.n || cpCmp(a.kind, b.kind)", "b.n - a.n", "fix-tie-kinds"),
    "M_fix_sort_kind_only": (Q, "b.n - a.n || cpCmp(a.kind, b.kind)", "cpCmp(a.kind, b.kind)", "fix-group-sort"),
    "M_fix_sort_code_point": (Q, "cpCmp(a.kind, b.kind)", "a.kind.toLowerCase().localeCompare(b.kind.toLowerCase())", "fix-case-order"),
    "M_fix_sort_locale": (Q, "cpCmp(a.kind, b.kind)", "a.kind.localeCompare(b.kind)", "fix-case-order"),
    "M_n_fix_rows": (Q, "n_fix: new Set(errors.map((e) => e.row)).size", "n_fix: errors.length", "fix-n-fix-unique"),
    # weights
    "M_weights_one_person": (Q, "if (!byPerson.has(r.subject_id)) byPerson.set(r.subject_id, []);\n    byPerson.get(r.subject_id)!.push(r);", "if (!byPerson.has(1)) byPerson.set(1, []);\n    byPerson.get(1)!.push(r);", "w-three-people"),
    "M_weights_sorted_people": (Q, "for (const [sid, rs] of byPerson) {", "for (const [sid, rs] of [...byPerson].sort((a, b) => Number(a[0]) - Number(b[0]))) {", "w-order-people"),
    "M_weights_current_other_person": (Q, "cls.current.get(sid) ?? []", "(cls.current.get(1) ?? [])", "w-current-sid-isolated"),
    "M_weights_current_dropped": (Q, "weights.set(n, pyTruthy(t.weightage) ? t.weightage : 0)", "weights.set(n, 0)", "w-current-only-kept"),
    "M_weights_skip_ignored": (Q, "if (!pyTruthy(r.skip)) weights.set", "if (true) weights.set", "w-skip-no-add"),
    "M_weights_skip_inverted": (Q, "if (!pyTruthy(r.skip)) weights.set", "if (pyTruthy(r.skip)) weights.set", "w-skip-no-override"),
    "M_weights_key_base_name": (Q, "weights.set(r.kpi_name, r.weightage)", "weights.set(r.base_name, r.weightage)", "w-key-is-kpi-name"),
    "M_weights_override_adds": (Q, "weights.set(r.kpi_name, r.weightage)", "weights.set(r.kpi_name, (weights.get(r.kpi_name) ?? 0) + r.weightage)", "w-current-ok"),
    "M_weights_later_row_loses": (Q, "weights.set(r.kpi_name, r.weightage)", "weights.set(r.kpi_name, weights.get(r.kpi_name) ?? r.weightage)", "w-later-wins"),
    "M_weights_total_file_only": (Q, "for (const w of weights.values()) total += w;", "for (const r of rs) total += r.weightage;", "w-current-only-kept"),
    "M_weights_abs_under": (Q, "Math.abs(total - 100) > 0.005", "total - 100 > 0.005", "w-under"),
    "M_weights_abs_over": (Q, "Math.abs(total - 100) > 0.005", "100 - total > 0.005", "w-over"),
    "M_weights_tol_tighter": (Q, "Math.abs(total - 100) > 0.005", "Math.abs(total - 100) > 0.004", "w-100-tol-low"),
    "M_weights_tol_looser": (Q, "Math.abs(total - 100) > 0.005", "Math.abs(total - 100) > 0.006", "w-over-tol-mid"),
    "M_weights_tol_none": (Q, "Math.abs(total - 100) > 0.005", "Math.abs(total - 100) > 0", "w-100-tol-low"),
    "M_weights_tol_wide": (Q, "Math.abs(total - 100) > 0.005", "Math.abs(total - 100) > 0.5", "w-over"),
    "M_weights_no_round": (Q, "fmtG(round2(total))", "fmtG(total)", "w-round-detail"),
    "M_weights_round_1": (Q, "const round2 = (x: number): number => (x < 0 ? -pyRound2(-x) : pyRound2(x));", "const round2 = (x: number): number => Math.round(x * 10) / 10;", "w-round-detail"),
    "M_weights_round_half_up": (Q, "const round2 = (x: number): number => (x < 0 ? -pyRound2(-x) : pyRound2(x));", "const round2 = (x: number): number => Math.round(x * 100) / 100;", "w-total-half-even"),
    "M_weights_no_g": (Q, "fmtG(round2(total))", "String(round2(total))", "w-g-exponent"),
    "M_weights_g_digits": (Q, "fmtG(round2(total))", "round2(total).toPrecision(8).replace(/\\.?0+$/, '')", "w-g-5-digits"),
    "M_weights_detail_eid_last": (Q, "detail: `${pyStr(rs[0]!.eid)} totals", "detail: `${pyStr(rs[rs.length - 1]!.eid)} totals", "w-eid-first-row"),
    "M_weights_detail_words": (Q, "% after the import`", " after the import`", "w-under"),
    "M_weights_row_last": (Q, "look.weights!.push({ row: rs[0]!.row,", "look.weights!.push({ row: rs[rs.length - 1]!.row,", "w-order-people"),
    "M_weights_eid_last": (Q, "eid: rs[0]!.eid, rows: rs.map", "eid: rs[rs.length - 1]!.eid, rows: rs.map", "w-eid-first-row"),
    "M_weights_rows_first_only": (Q, "rows: rs.map((r) => r.row),", "rows: [rs[0]!.row],", "clean-weights-flags-all-rows"),
    "M_weights_rows_not_skipped": (Q, "rows: rs.map((r) => r.row),", "rows: rs.filter((r) => !pyTruthy(r.skip)).map((r) => r.row),", "clean-weights-flags-all-rows"),
    # linked
    "M_linked_required": (Q, "(chk.linked ?? []) as Rec[]", "(chk.linked) as Rec[]", "no-linked-key"),
    "M_linked_detail_order": (Q, "is ${pyStr(x.name)} (main ID ${pyStr(x.main)})", "is ${pyStr(x.main)} (main ID ${pyStr(x.name)})", "linked-one"),
    "M_linked_detail_words": (Q, "(main ID ${", "(main id ${", "linked-one"),
    "M_linked_rows_empty": (Q, "look.linked!.push({ row: x.row, eid: x.eid, rows: [x.row],", "look.linked!.push({ row: x.row, eid: x.eid, rows: [],", "linked-one"),
    # not taking part
    "M_np_by_row": (Q, "if (!np.has(x.eid)) np.set(x.eid, []);\n    np.get(x.eid)!.push(x.row);", "if (!np.has(x.row)) np.set(x.row, []);\n    np.get(x.row)!.push(x.row);", "np-many-rows"),
    "M_np_plural_two": (Q, "rws.length === 1 ? '' : 's'", "rws.length < 3 ? '' : 's'", "np-groups"),
    "M_np_plural_always": (Q, "rws.length === 1 ? '' : 's'", "'s'", "np-one-row"),
    "M_np_plural_never": (Q, "rws.length === 1 ? '' : 's'", "''", "np-many-rows"),
    "M_np_row_last": (Q, "look.not_part!.push({ row: rws[0],", "look.not_part!.push({ row: rws[rws.length - 1],", "np-many-rows"),
    "M_np_rows_first_only": (Q, "eid, rows: rws, detail", "eid, rows: rws.slice(0, 1), detail", "np-many-rows"),
    "M_np_detail_words": (Q, "skipped` });", "skipped.` });", "np-one-row"),
    # units
    "M_units_typed_required": (Q, "if (pyTruthy(r.unit_typed) && r.unit_typed !==", "if (r.unit_typed !==", "unit-typed-empty"),
    "M_units_equal": (Q, "r.unit_typed !== (pyTruthy(r.unit) ? r.unit : '')", "r.unit_typed === (pyTruthy(r.unit) ? r.unit : '')", "unit-differs"),
    "M_units_no_unit_words": (Q, "pyTruthy(r.unit) ? pyStr(r.unit) : '(no unit)'", "pyStr(r.unit)", "unit-none"),
    "M_units_no_unit_words_empty": (Q, "${pyTruthy(r.unit) ? pyStr(r.unit) : '(no unit)'}", "${r.unit === null ? '(no unit)' : pyStr(r.unit)}", "unit-empty"),
    "M_units_detail_order": (Q, '`"${pyStr(r.unit_typed)}" is stored as ${pyTruthy(r.unit) ? pyStr(r.unit) : \'(no unit)\'}`', '`"${pyTruthy(r.unit) ? pyStr(r.unit) : \'(no unit)\'}" is stored as ${pyStr(r.unit_typed)}`', "unit-differs"),
    # library
    "M_lib_active_ignored": (Q, "if (Number(r.active) === 1) lib.add", "if (true) lib.add", "lib-inactive"),
    "M_lib_active_truthy": (Q, "if (Number(r.active) === 1) lib.add", "if (pyTruthy(r.active)) lib.add", "lib-active-2"),
    "M_lib_active_not_zero": (Q, "if (Number(r.active) === 1) lib.add", "if (r.active !== 0) lib.add", "lib-active-null"),
    "M_lib_name_not_folded": (Q, "lib.add(pair(r.business_group, kpiKey(r.kpi_name as string | null)))", "lib.add(pair(r.business_group, r.kpi_name))", "lib-fold-lib-name"),
    "M_lib_group_dropped": (Q, "lib.add(pair(r.business_group, kpiKey(r.kpi_name as string | null)))", "lib.add(pair('', kpiKey(r.kpi_name as string | null)))", "clean-person"),
    "M_lib_alias_dropped": (Q, "for (const r of h.aliasRows()) lib.add(pair(r.business_group, r.alias_key));", "", "lib-alias"),
    "M_lib_alias_folded": (Q, "lib.add(pair(r.business_group, r.alias_key))", "lib.add(pair(r.business_group, kpiKey(r.alias_key as string)))", "lib-alias-not-folded"),
    "M_lib_alias_group_dropped": (Q, "lib.add(pair(r.business_group, r.alias_key))", "lib.add(pair('', r.alias_key))", "lib-alias"),
    "M_lib_lookup_kpi_name": (Q, "const k = pair(r.business_group, kpiKey(r.base_name));", "const k = pair(r.business_group, kpiKey(r.kpi_name));", "lib-uses-base-name"),
    "M_lib_lookup_not_folded": (Q, "const k = pair(r.business_group, kpiKey(r.base_name));", "const k = pair(r.business_group, r.base_name);", "lib-fold-base-name"),
    "M_lib_lookup_group_dropped": (Q, "const k = pair(r.business_group, kpiKey(r.base_name));", "const k = pair('', kpiKey(r.base_name));", "lib-per-bg"),
    "M_lib_absent_inverted": (Q, "if (!lib.has(k)) {", "if (lib.has(k)) {", "lib-absent"),
    "M_lib_once_per_key": (Q, "if (seen) seen.rows.push(r.row);", "if (false) seen.rows.push(r.row);", "lib-twice-appends"),
    "M_lib_rows_prepended": (Q, "if (seen) seen.rows.push(r.row);", "if (seen) seen.rows.unshift(r.row);", "lib-twice-appends"),
    "M_lib_detail_kpi_name": (Q, "detail: `\"${pyStr(r.base_name)}\"` };", "detail: `\"${pyStr(r.kpi_name)}\"` };", "lib-detail-base-name"),
    "M_lib_detail_unquoted": (Q, "detail: `\"${pyStr(r.base_name)}\"` };", "detail: `${pyStr(r.base_name)}` };", "lib-absent"),
    "M_lib_eid_last": (Q, "const f = { row: r.row, eid: r.eid, rows: [r.row], detail: `\"", "const f = { row: r.row, eid: 'x', rows: [r.row], detail: `\"", "lib-absent"),
    "M_lib_unseen_replaced": (Q, "seenLib.set(k, f);", "seenLib.set(k + 'x', f);", "lib-twice-appends"),
    # assembling
    "M_look_all_groups": (Q, "KTI_LOOK.filter(([k]) => look[k]!.length)", "KTI_LOOK.filter(() => true)", "empty"),
    "M_look_wording_one": (Q, "look[k]!.length === 1 ? one : many", "look[k]!.length >= 1 ? one : many", "linked-many"),
    "M_look_wording_many": (Q, "look[k]!.length === 1 ? one : many", "many", "linked-one"),
    "M_look_n": (Q, "n: look[k]!.length, found", "n: 1, found", "linked-many"),
    "M_flag_linked": (Q, "g.key !== 'not_part' && g.key !== 'linked'", "g.key !== 'not_part'", "linked-not-flagged"),
    "M_flag_not_part": (Q, "g.key !== 'not_part' && g.key !== 'linked'", "g.key !== 'linked'", "np-not-flagged"),
    "M_flag_neither": (Q, "g.key !== 'not_part' && g.key !== 'linked'", "true", "linked-not-flagged"),
    "M_flag_first_row_only": (Q, "for (const rw of f.rows) flagged.add(rw);", "flagged.add(f.row);", "clean-library-flags-appended"),
    "M_clean_inverted": (Q, "!flagged.has(r.row)", "flagged.has(r.row)", "clean-person"),
    "M_n_look_count": (Q, "lookL.reduce((s, g) => s + g.n, 0)", "lookL.length", "n-look-sum"),
    "M_rows_valid_count": (Q, "rows: chk.rows,", "rows: valid.length,", "rows-passthrough"),
    "M_fp_no_fix": (Q, "impFp([fixL, lookL.map(", "impFp([[], lookL.map(", "fp-differs-fix"),
    "M_fp_no_look": (Q, "impFp([fixL, lookL.map((g) => [g.key, g.found.map((f) => [f.eid ?? null, f.detail])])])", "impFp([fixL, []])", "fp-detail-text"),
    "M_fp_no_key": (Q, "lookL.map((g) => [g.key, g.found.map(", "lookL.map((g) => [g.found.map(", "look-order"),
    "M_fp_no_eid": (Q, "[f.eid ?? null, f.detail]", "[f.detail]", "fp-detail-text"),
    "M_fp_no_detail": (Q, "[f.eid ?? null, f.detail]", "[f.eid ?? null]", "fp-detail-text"),
    # fmtG tie (the model)
    "M_fmtg_tie_up": (M, "Number(xd[5]) % 2 === 0", "false", "123456.5 -> 123456"),
    "M_fmtg_tie_odd_down": (M, "Number(xd[5]) % 2 === 0", "true", "123457.5 -> 123458"),
}
# EQUIVALENT: not run, each with its proof.
EQUIVALENT = {
    "E_fix_has_check": "`if (!fix.has(kind)) fix.set(kind, [])` -> `fix.set(kind, fix.get(kind) ?? [])`: same Map content and order (set on an existing key keeps position).",
    "E_flagged_set": "flagged as a Set versus an array: only `has` is read, so membership is all that matters.",
    "E_weights_null_current": "`weights.set(n, t.weightage)` for a NULL current weight: the sum does `total += null`, and JS adds null as 0, the same as the `or 0` guard (the weight column is a number or null, never undefined).",
    "E_weights_tol_ge": "`>= 0.005` for `> 0.005`: a total's distance from 100 is a multiple of the double spacing there (2^-46, 1.4e-14), and the double 0.005 is not a multiple of it, so the distance never equals 0.005 exactly; the two agree on every reachable total (checked at the nearest doubles to 100.005 and 99.995).",
    "E_units_empty_unit_is_empty": "`typed !== unit` for `typed !== (unit or '')`: typed is already truthy (the guard before it), so it is never '' and never equals either null or '': both forms are true for a null or empty stored unit, and the same for any other.",
    "E_pair_null": "`a ?? null` in `pair`: JSON.stringify turns undefined array entries into null already; the hooks never return undefined for these columns.",
    "E_lookL_eid_null": "`f.eid ?? null` in the fingerprint: an eid is a string or null in every shape the check returns; undefined cannot occur (the hooks' typed rows), and impFp prints undefined as null anyway.",
}


def run(files):
    out = os.path.join(tempfile.mkdtemp(), "r.json")
    env = dict(os.environ, TEST_DATABASE_URL="postgres://x@127.0.0.1:1/none", TEST_MIGRATION_DATABASE_URL="postgres://x@127.0.0.1:1/none")
    subprocess.run(["node_modules/.bin/vitest", "run", "-c", "vitest.nodb.config.ts", TEST, "--reporter=json", "--outputFile=" + out],
                   cwd=ROOT, capture_output=True, text=True, env=env)
    try:
        data = json.load(open(out))
    except Exception:
        return None
    return [t["fullName"] + "" for f in data["testResults"] for t in f["assertionResults"] if t["status"] == "failed"], data["numFailedTests"]


def main():
    srcs = {}
    bad = 0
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
            elif not any(case in t for t in failed):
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
