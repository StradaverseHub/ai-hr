#!/usr/bin/env python3
"""Mid-Year slice 13a part 2: the hand-written TS mutants, each with a stable name (a reviewer maps a name to its guard and to the case that
kills it). Applies one mutant at a time to midyear-kpi-import-classify.ts, runs test/onehr-midyear-13a.test.ts, restores the file, and
fails if a mutant SURVIVES (the suite still passes) or the pattern is not unique.
Usage: mutants_midyear_13a.py  (needs TEST_DATABASE_URL / TEST_MIGRATION_DATABASE_URL set to any value for the no-db config)"""
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, "packs/performance/onehr/midyear-kpi-import-classify.ts")
INTKEY = "[...lines].sort((a, b) => Number(!/^\\d+$/.test(String(a[0]))) - Number(!/^\\d+$/.test(String(b[0]))))"
# name: (old, new, the case that must kill it)
MUTANTS = {
    "M_intkey_order": ("    for (const [n, t] of lines) {\n", "    for (const [n, t] of %s) {\n" % INTKEY, "A_intkey_total, A3_intkey_total_flips_100"),
    "M_roots_has_baseKey": ("roots.length > 0 || c.roots.has(baseKey) || c.roots.has(", "roots.length > 0 || c.roots.has(", "C_tab_root_xgroup"),
    "M_alias_or_name": ("pyStr(aliasOf || s.kpi_name)", "pyStr(aliasOf)", "D_alias_empty_null_setup"),
    "M_names_nullish_question_mark": ("pyStr(names.has(ap[0]) ? names.get(ap[0]) : '?')", "pyStr(names.get(ap[0]) ?? '?')", "B_null_fullname"),
    "M_names_has_missing": ("pyStr(names.has(ap[0]) ? names.get(ap[0]) : '?')", "pyStr(names.get(ap[0]))", "cl_mod_unknown_name (base case)"),
    "M_lib_first_wins": ("(c.libs[k] ??= []).push({ ...lr });", "(c.libs[k] = []).push({ ...lr });", "E_lib_two_rows"),
}


def main():
    orig = open(SRC).read()
    bad = 0
    try:
        for name, (old, new, case) in MUTANTS.items():
            if orig.count(old) != 1:
                print(name, "PATTERN NOT UNIQUE")
                bad += 1
                continue
            open(SRC, "w").write(orig.replace(old, new))
            r = subprocess.run(["npx", "vitest", "run", "--config", "vitest.nodb.config.ts", "test/onehr-midyear-13a.test.ts"], cwd=ROOT, capture_output=True, text=True)
            killed = r.returncode != 0
            print(name, "KILLED" if killed else "SURVIVED", "(case: %s)" % case)
            if not killed:
                bad += 1
    finally:
        open(SRC, "w").write(orig)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
