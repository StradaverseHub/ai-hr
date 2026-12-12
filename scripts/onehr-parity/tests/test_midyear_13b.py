"""Mid-Year slice 13b, the KPI targets import's quality step: the fixture re-derives exactly from OneHR's own code, and every guard
is falsified by a mutation of that code.

Run: python3 -m unittest scripts/onehr-parity/tests/test_midyear_13b.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_13b as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def setUpModule():
    mod.slice_a.require_python_pin("test_midyear_13b")

Q = "_kti_quality"
# (definition, old, new, guard): each removes or weakens one rule; at least one case result must change.
MUTANTS = (
    # fix
    (Q, 'fix.setdefault(e["kind"], []).append(e["row"])', 'fix.setdefault(e["kind"], []).append(e["kind"])', "fix-row"),
    (Q, 'fix.setdefault(e["kind"], []).append(e["row"])', 'fix.setdefault("x", []).append(e["row"])', "fix-by-kind"),
    (Q, '"n": len(v)', '"n": len(set(v))', "fix-n-counts-duplicates"),
    (Q, '"rows": sorted(set(v))', '"rows": sorted(v)', "fix-rows-dedup"),
    (Q, '"rows": sorted(set(v))', '"rows": v', "fix-rows-sorted"),
    (Q, 'key=lambda x: (-x["n"], x["kind"])', 'key=lambda x: (x["n"], x["kind"])', "fix-sort-count-direction"),
    (Q, 'key=lambda x: (-x["n"], x["kind"])', 'key=lambda x: (-x["n"],)', "fix-sort-tie-kind"),
    (Q, 'key=lambda x: (-x["n"], x["kind"])', 'key=lambda x: (x["kind"],)', "fix-sort-count"),
    (Q, 'len({e["row"] for e in chk["errors"]})', 'len(chk["errors"])', "n-fix-distinct-rows"),
    # weights
    (Q, 'by_person.setdefault(r["subject_id"], []).append(r)', 'by_person.setdefault(1, []).append(r)', "weights-per-person"),
    (Q, 'for sid, rs in by_person.items():', 'for sid, rs in sorted(by_person.items()):', "weights-first-seen-order"),
    (Q, 'cls["current"].get(sid, {})', 'cls["current"].get(1, {})', "weights-current-of-this-person"),
    (Q, 'cls["current"].get(sid, {})', 'cls["current"][sid]', "weights-current-default"),
    (Q, '(t["weightage"] or 0)', 't["weightage"]', "weights-null-current-is-0"),
    (Q, '(t["weightage"] or 0)', '0', "weights-current-counts"),
    (Q, 'if not r["skip"]:', 'if True:', "weights-skip-ignored"),
    (Q, 'if not r["skip"]:', 'if r["skip"]:', "weights-skip-inverted"),
    (Q, 'weights[r["kpi_name"]] = r["weightage"]', 'weights[r["base_name"]] = r["weightage"]', "weights-key-kpi-name"),
    (Q, 'weights[r["kpi_name"]] = r["weightage"]', 'weights[r["kpi_name"]] = weights.get(r["kpi_name"], 0) + r["weightage"]',
     "weights-override-not-add"),
    (Q, 'weights[r["kpi_name"]] = r["weightage"]', 'weights[r["kpi_name"]] = weights.get(r["kpi_name"], r["weightage"])',
     "weights-later-row-wins"),
    (Q, 'total = sum(weights.values())', 'total = sum(r["weightage"] for r in rs)', "weights-total-includes-current"),
    (Q, 'abs(total - 100) > 0.005', 'total - 100 > 0.005', "weights-abs-under"),
    (Q, 'abs(total - 100) > 0.005', '100 - total > 0.005', "weights-abs-over"),
    (Q, 'abs(total - 100) > 0.005', 'abs(total - 100) > 0.004', "weights-tolerance-tighter"),
    (Q, 'abs(total - 100) > 0.005', 'abs(total - 100) > 0.006', "weights-tolerance-looser"),
    (Q, 'abs(total - 100) > 0.005', 'abs(total - 100) > 0', "weights-tolerance-none"),
    (Q, 'abs(total - 100) > 0.005', 'abs(total - 100) > 0.5', "weights-tolerance-wide"),
    (Q, 'round(total, 2)', 'total', "weights-round"),
    (Q, 'round(total, 2)', 'round(total, 1)', "weights-round-1"),
    (Q, 'round(total, 2)', 'round(total, 3)', "weights-round-3"),
    (Q, 'round(total, 2)', 'round(total)', "weights-round-0"),
    (Q, '%g%% after the import', '%s%% after the import', "weights-g-format"),
    (Q, '"%s totals %g%% after the import" % (rs[0]["eid"],', '"%s totals %g%% after the import" % (rs[-1]["eid"],', "weights-detail-eid-first"),
    (Q, '"%s totals %g%% after the import"', '"%s totals %g after the import"', "weights-detail-words"),
    (Q, 'look["weights"].append({"row": rs[0]["row"]', 'look["weights"].append({"row": rs[-1]["row"]', "weights-row-first"),
    (Q, '"eid": rs[0]["eid"], "rows"', '"eid": rs[-1]["eid"], "rows"', "weights-eid-first"),
    (Q, '"rows": [r["row"] for r in rs]', '"rows": [rs[0]["row"]]', "weights-rows-all"),
    (Q, '"rows": [r["row"] for r in rs]', '"rows": [r["row"] for r in rs if not r["skip"]]', "weights-rows-include-skipped"),
    # linked
    (Q, 'chk.get("linked", ())', 'chk["linked"]', "linked-default"),
    (Q, '"Row %d: %s is %s (main ID %s)" % (x["row"], x["eid"], x["name"], x["main"])',
     '"Row %d: %s is %s (main ID %s)" % (x["row"], x["eid"], x["main"], x["name"])', "linked-detail-order"),
    (Q, '"Row %d: %s is %s (main ID %s)"', '"Row %d: %s is %s (main id %s)"', "linked-detail-words"),
    (Q, '"rows": [x["row"]],\n                               "detail": "Row', '"rows": [],\n                               "detail": "Row', "linked-rows"),
    # not taking part
    (Q, 'np_.setdefault(x["eid"], []).append(x["row"])', 'np_.setdefault(x["row"], []).append(x["row"])', "np-group-by-eid"),
    (Q, '"" if len(rws) == 1 else "s"', '"" if len(rws) < 3 else "s"', "np-plural-two"),
    (Q, '"" if len(rws) == 1 else "s"', '"s"', "np-plural-always"),
    (Q, '"" if len(rws) == 1 else "s"', '""', "np-plural-never"),
    (Q, '"row": rows[0]'.replace("rows", "rws"), '"row": rws[-1]', "np-row-first"),
    (Q, '"rows": rws,', '"rows": rws[:1],', "np-rows-all"),
    (Q, '"%s: %d row%s skipped"', '"%s: %d row%s skipped."', "np-detail-words"),
    # units
    (Q, 'if r["unit_typed"] and r["unit_typed"] != (r["unit"] or ""):', 'if r["unit_typed"] != (r["unit"] or ""):', "units-typed-required"),
    (Q, 'if r["unit_typed"] and r["unit_typed"] != (r["unit"] or ""):', 'if r["unit_typed"] and r["unit_typed"] == (r["unit"] or ""):',
     "units-differs"),
    (Q, 'r["unit"] or "(no unit)"', 'r["unit"]', "units-no-unit-words"),
    (Q, '\'"%s" is stored as %s\' % (r["unit_typed"], r["unit"] or "(no unit)")', '\'"%s" is stored as %s\' % (r["unit"] or "(no unit)", r["unit_typed"])',
     "units-detail-order"),
    # library
    (Q, 'WHERE active=1', 'WHERE active>=0', "lib-active-nonzero"),
    (Q, 'WHERE active=1', 'WHERE active>0', "lib-active-positive"),
    (Q, 'WHERE active=1', 'WHERE 1', "lib-active-ignored"),
    (Q, 'WHERE active=1', 'WHERE active IS NOT 0', "lib-active-not-zero"),
    (Q, '{(r[0], _kpi_key(r[1])) for r in db.execute("SELECT business_group, kpi_name', '{(r[0], r[1]) for r in db.execute("SELECT business_group, kpi_name',
     "lib-name-folded"),
    (Q, '{(r[0], _kpi_key(r[1])) for r in db.execute("SELECT business_group, kpi_name', '{("", _kpi_key(r[1])) for r in db.execute("SELECT business_group, kpi_name',
     "lib-group-kept"),
    (Q, 'lib |= {(r[0], r[1])', 'lib = {(r[0], r[1])', "lib-alias-added"),
    (Q, 'lib |= {(r[0], r[1])', 'lib |= {(r[0], _kpi_key(r[1]))', "lib-alias-not-folded"),
    (Q, 'lib |= {(r[0], r[1])', 'lib |= {("", r[1])', "lib-alias-group"),
    (Q, 'alias_key FROM pm_kpi_aliases', 'into_name FROM pm_kpi_aliases', "lib-alias-column"),
    (Q, 'k = (r["business_group"], _kpi_key(r["base_name"]))', 'k = (r["business_group"], _kpi_key(r["kpi_name"]))', "lib-lookup-base-name"),
    (Q, 'k = (r["business_group"], _kpi_key(r["base_name"]))', 'k = (r["business_group"], r["base_name"])', "lib-lookup-folded"),
    (Q, 'k = (r["business_group"], _kpi_key(r["base_name"]))', 'k = ("", _kpi_key(r["base_name"]))', "lib-lookup-group"),
    (Q, 'if k not in lib:', 'if k in lib:', "lib-absent-inverted"),
    (Q, 'if k in seen_lib:', 'if False:', "lib-once-per-key"),
    (Q, 'seen_lib[k]["rows"].append(r["row"])', 'seen_lib[k]["rows"].insert(0, r["row"])', "lib-rows-appended"),
    (Q, '"detail": \'"%s"\' % r["base_name"]', '"detail": \'"%s"\' % r["kpi_name"]', "lib-detail-base-name"),
    (Q, '"detail": \'"%s"\' % r["base_name"]', '"detail": r["base_name"]', "lib-detail-quoted"),
    (Q, 'seen_lib[k] = {"row": r["row"], "eid": r["eid"], "rows": [r["row"]]', 'seen_lib[k] = {"row": r["row"], "eid": "", "rows": [r["row"]]}'
     ' or {"row": r["row"], "eid": r["eid"], "rows": [r["row"]]', "lib-eid"),
    # assembling
    (Q, 'if look[k]]', ']', "look-only-found"),
    (Q, 'one if len(look[k]) == 1 else many', 'one if len(look[k]) >= 1 else many', "look-plural-wording"),
    (Q, 'one if len(look[k]) == 1 else many', 'many', "look-wording-many"),
    (Q, '"n": len(look[k])', '"n": 1', "look-n"),
    (Q, 'not in ("not_part", "linked")', 'not in ("not_part",)', "flag-linked-excluded"),
    (Q, 'not in ("not_part", "linked")', 'not in ("linked",)', "flag-not-part-excluded"),
    (Q, 'not in ("not_part", "linked")', 'not in ()', "flag-both-excluded"),
    (Q, 'for rw in f["rows"]}', 'for rw in [f["row"]]}', "flag-all-rows"),
    (Q, 'if r["row"] not in flagged', 'if r["row"] in flagged', "clean-inverted"),
    (Q, '"n_look": sum(g["n"] for g in look_l)', '"n_look": len(look_l)', "n-look-sum"),
    (Q, '"rows": chk["rows"]', '"rows": len(chk["valid"])', "rows-passthrough"),
    (Q, 'fp = _imp_fp([fix_l, [(g["key"]', 'fp = _imp_fp([[(g["key"]', "fp-reads-fix"),
    (Q, 'fp = _imp_fp([fix_l, [(g["key"], [(f["eid"], f["detail"]) for f in g["found"]]) for g in look_l]])',
     'fp = _imp_fp([fix_l, []])', "fp-reads-look"),
    (Q, '[(g["key"], [(f["eid"], f["detail"])', '[([(f["eid"], f["detail"])', "fp-reads-key"),
    (Q, '(f["eid"], f["detail"])', '(f["detail"],)', "fp-reads-eid"),
    (Q, '(f["eid"], f["detail"])', '(f["eid"],)', "fp-reads-detail"),
    ("_imp_fp", "[:16]", "[:15]", "fp-length"),
    ("_imp_fp", "hashlib.sha1", "hashlib.md5", "fp-sha1"),
    ("_imp_fp", "ensure_ascii=False", "ensure_ascii=True", "fp-non-ascii"),
    ("_kpi_key", '" ".join((name or "").lower().split())', '" ".join((name or "").split())', "key-lower"),
    ("_kpi_key", '" ".join((name or "").lower().split())', '(name or "").lower()', "key-whitespace"),
    ("_kpi_key", '" ".join((name or "").lower().split())', '" ".join((name or "").lower().split(" "))', "key-collapse"),
    # review round: the Python behaviours a port must copy
    (Q, 'round(total, 2)', 'int(total * 100 + 0.5) / 100', "weights-round-half-up"),
    (Q, '%g%% after the import', '%.8g%% after the import', "weights-g-digits"),
    (Q, 'key=lambda x: (-x["n"], x["kind"])', 'key=lambda x: (-x["n"], x["kind"].lower())', "fix-sort-code-point"),
    ("_kpi_key", '" ".join((name or "").lower().split())', '" ".join(__import__("re").split(r"[ \\t\\n\\r\\f\\v]+", (name or "").lower().strip()))',
     "key-ascii-whitespace-only"),
    ("_kpi_key", '" ".join((name or "").lower().split())', '" ".join((name or "").lower().replace("\\ufeff", " ").split())', "key-feff-as-space"),
    ("_kpi_key", '" ".join((name or "").lower().split())', '" ".join((name or "").lower().replace("\\x85", "").split())', "key-nel-dropped"),
    ("_KTI_LOOK", '("units", "unit written another way", "units written another way"', '("units", "unit written another way", "units written another way."',
     "look-words-units"),
)

# (definition, old, new, why it moves nothing): each must leave every result unchanged.
EQUIVALENT = (
    # Weights are sums of JSON numbers near 100, so total-100 is a multiple of 2**-46 (floats in [64,128)) or larger than 28 away;
    # the float 0.005 is not such a multiple (asserted below), so abs(total-100) can never equal it and > is the same as >=.
    (Q, 'abs(total - 100) > 0.005', 'abs(total - 100) >= 0.005', "tolerance-edge-unreachable"),
    # every value reaching the fingerprint is JSON-native, and fix_l's dict keys (kind, n, rows) are already in sorted order.
    ("_imp_fp", "sort_keys=True, ", "", "fp-sort-keys"),
    ("_imp_fp", "default=str, ", "", "fp-default-str"),
    # unit_typed is a non-empty string here, so it differs from None exactly as it differs from "".
    (Q, 'r["unit_typed"] != (r["unit"] or "")', 'r["unit_typed"] != r["unit"]', "units-or-empty"),
)


def sqlite3_error():
    import sqlite3
    return sqlite3.Error


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear13b(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_case_count(self):
        self.assertEqual(len(CASES), 88)

    def test_direct_cases_are_labelled(self):
        direct = sorted(c["id"] for c in CASES if c.get("direct"))
        self.assertEqual(direct, sorted(["w-eid-first-row", "lib-eid-first-row", "fix-group-sort", "fix-n-fix-unique", "np-not-flagged",
                                         "clean-count-mixed", "w-zero", "unit-typed-none", "lib-active-null", "lib-null-name-row",
                                         "w-null-current", "w-null-current-flag"]))

    def test_no_case_crashes(self):
        self.assertEqual([i for i, e in EXPECTED.items() if "error" in e], [])

    def test_tolerance_edge_is_unreachable(self):
        num, den = (0.005).as_integer_ratio()
        self.assertGreater(den, 2 ** 46)   # not a multiple of 2**-46, the spacing of floats in [64, 128)

    def test_equivalent_mutants_move_nothing(self):
        for name, old, new, guard in EQUIVALENT:
            with self.subTest(guard=guard):
                self.assertEqual(mod.derive(self.src, DOC, (name, old, new)), EXPECTED)

    def test_every_guard_is_falsified(self):
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard):
                got = mod.derive(self.src, DOC, (name, old, new))
                moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                self.assertTrue(moved, "mutant %s not caught" % guard)


if __name__ == "__main__":
    unittest.main()
