"""Tests for P1 slice 1: extractor, manifest, re-derived scorer fixtures, the database guard, and falsification.

Run: python3 -m unittest discover -s scripts/onehr-parity/tests -v
"""
import ast
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.dirname(HERE)
sys.path.insert(0, PKG)

import derive  # noqa: E402
import parity_extract  # noqa: E402
import parity_sandbox  # noqa: E402

MANIFEST = derive.load_json(os.path.join(PKG, "parity-manifest.json"))
CASES = derive.load_json(os.path.join(PKG, "cases.json"))["cases"]
SHA = MANIFEST["provenance"]["onehrCommit"]
FIXTURE = derive.load_json(os.path.join(PKG, "fixtures", "scorers-%s.json" % SHA))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}
SCORERS = parity_extract.load_targets()["scorers"]
ONEHR_REPO = os.environ.get(
    "ONEHR_REPO",
    os.path.abspath(os.path.join(PKG, "..", "..", "..", "..", "leadership-360-staging")))


def mismatches(ns, fn=None):
    """Cases (of one scorer, or all) whose result differs from the committed fixture."""
    bad = []
    for c in CASES:
        if fn and c["fn"] != fn:
            continue
        try:
            got = parity_sandbox.call(ns, c["fn"], c["args"])
        except Exception as exc:  # a mutation that crashes also counts as caught
            got = "raised %s" % type(exc).__name__
        if got != EXPECTED[c["id"]]:
            bad.append(c)
    return bad


class ManifestTest(unittest.TestCase):
    def test_provenance(self):
        p = MANIFEST["provenance"]
        self.assertEqual(p["onehrCommit"], "cc994df2")
        self.assertEqual(p["extractorVersion"], parity_extract.EXTRACTOR_VERSION)
        self.assertRegex(p["fileSha256"], r"^[0-9a-f]{64}$")
        self.assertTrue(p["extractedAtMYT"].endswith("+08:00"))

    def test_every_target_recorded_once(self):
        t = parity_extract.load_targets()
        want = set(t["scorers"] + t["helpers"] + t["constants"])
        names = [e["name"] for e in MANIFEST["entries"]]
        self.assertEqual(sorted(names), sorted(want))
        for e in MANIFEST["entries"]:
            self.assertGreater(e["line"], 0)
            self.assertGreaterEqual(e["endLine"], e["line"])
            if e["kind"] == "function":
                self.assertTrue(e["signature"].startswith(e["name"] + "("))

    def test_hashes_match_recorded_source(self):
        # The stored segment is what the sandbox runs; its AST hash must be the one recorded.
        for e in MANIFEST["entries"]:
            node = ast.parse(e["source"]).body[0]
            self.assertEqual(parity_extract.ast_sha256(node), e["astSha256"], e["name"])

    def test_fixture_provenance_follows_manifest(self):
        p = FIXTURE["provenance"]
        self.assertEqual(p["onehrCommit"], SHA)
        self.assertEqual(p["fileSha256"], MANIFEST["provenance"]["fileSha256"])
        self.assertEqual(p["functions"], {e["name"]: e["astSha256"] for e in MANIFEST["entries"]})

    @unittest.skipUnless(os.path.isdir(os.path.join(ONEHR_REPO, ".git")) or
                         os.path.isfile(os.path.join(ONEHR_REPO, ".git")),
                         "OneHR checkout not present (set ONEHR_REPO)")
    def test_manifest_matches_baseline_source(self):
        src = parity_extract.read_source(repo=ONEHR_REPO, sha=SHA)
        fresh = parity_extract.extract(src, SHA)
        self.assertEqual(fresh["provenance"]["fileSha256"], MANIFEST["provenance"]["fileSha256"])
        strip = lambda m: [{k: v for k, v in e.items()} for e in m["entries"]]
        self.assertEqual(strip(fresh), strip(MANIFEST))


class ExtractorRefusesTest(unittest.TestCase):
    TARGETS = {"file": "x.py", "scorers": ["score"], "helpers": [], "constants": []}

    def test_refuses_an_app_global(self):
        src = b"def score(x):\n    return get_db().execute('select 1')\n"
        with self.assertRaisesRegex(parity_extract.ExtractError, "get_db"):
            parity_extract.extract(src, "t", "x.py", self.TARGETS)

    def test_refuses_open_and_imports(self):
        with self.assertRaisesRegex(parity_extract.ExtractError, "open"):
            parity_extract.extract(b"def score(p):\n    return open(p).read()\n", "t", "x.py", self.TARGETS)
        with self.assertRaisesRegex(parity_extract.ExtractError, "import"):
            parity_extract.extract(b"def score(p):\n    import os\n    return p\n", "t", "x.py", self.TARGETS)

    def test_refuses_duplicate_and_missing(self):
        dup = b"def score(x):\n    return 1\n\ndef score(x):\n    return 2\n"
        with self.assertRaisesRegex(parity_extract.ExtractError, "found 2"):
            parity_extract.extract(dup, "t", "x.py", self.TARGETS)
        with self.assertRaisesRegex(parity_extract.ExtractError, "found 0"):
            parity_extract.extract(b"x = 1\n", "t", "x.py", self.TARGETS)

    def test_refuses_a_computed_constant(self):
        t = {"file": "x.py", "scorers": [], "helpers": [], "constants": ["T"]}
        with self.assertRaisesRegex(parity_extract.ExtractError, "not a literal"):
            parity_extract.extract(b"T = load_table()\n", "t", "x.py", t)

    def test_docstring_and_comments_do_not_change_the_hash(self):
        a = ast.parse("def f(x):\n    '''doc'''\n    return x + 1\n").body[0]
        b = ast.parse("def f(x):\n    # note\n    return x + 1\n").body[0]
        c = ast.parse("def f(x):\n    return x + 2\n").body[0]
        self.assertEqual(parity_extract.ast_sha256(a), parity_extract.ast_sha256(b))
        self.assertNotEqual(parity_extract.ast_sha256(a), parity_extract.ast_sha256(c))


class DatabaseGuardTest(unittest.TestCase):
    def test_guard_refuses_sqlite_files_and_processes(self):
        import sqlite3
        with parity_sandbox.no_outside_world():
            with self.assertRaises(parity_sandbox.OutsideWorldRefused):
                sqlite3.connect(":memory:")
            with self.assertRaises(parity_sandbox.OutsideWorldRefused):
                open(os.path.join(tempfile.gettempdir(), "leadership360.db"), "rb")
            with self.assertRaises(parity_sandbox.OutsideWorldRefused):
                subprocess.run(["true"])

    def test_guard_is_off_outside(self):
        import sqlite3
        sqlite3.connect(":memory:").close()  # the guard must not leak past its block

    def test_sandbox_has_no_app_or_db(self):
        ns = parity_sandbox.load(MANIFEST)
        for name in ("DB_PATH", "get_db", "open", "__import__", "exec", "eval"):
            self.assertNotIn(name, ns)
            self.assertNotIn(name, ns["__builtins__"])
        for mod in ("flask", "app"):
            self.assertNotIn(mod, sys.modules)

    def test_extracted_code_cannot_reach_out(self):
        bad = dict(MANIFEST)
        bad["entries"] = [dict(e) for e in MANIFEST["entries"]]
        ns = parity_sandbox.load(bad, overrides={
            "talent_category": "def talent_category(a, b):\n    return open('leadership360.db')\n"})
        with self.assertRaises(NameError):  # open is not even a name in the sandbox
            parity_sandbox.call(ns, "talent_category", ["ME", "High"])


class FixtureTest(unittest.TestCase):
    def test_case_counts(self):
        counts = FIXTURE["caseCounts"]
        self.assertEqual(set(counts), set(SCORERS))
        for fn in SCORERS:
            self.assertGreaterEqual(counts[fn], 15, fn)

    def test_every_scorer_has_negative_and_clamp_cases(self):
        tags = {}
        for c in CASES:
            tags.setdefault(c["fn"], set()).update(c["guards"])
        self.assertIn("negative-target", tags["pm_rating_mechanism_a"])
        self.assertIn("floor-at-1", tags["pm_rating_mechanism_a"])
        for fn in ("pm_pct_mechanism_b_base", "pm_pct_mechanism_b_excellence"):
            self.assertTrue({"negative-target", "clamp-at-0", "zero-gate"} <= tags[fn], fn)

    def test_fixture_rederives_exactly(self):
        ns = parity_sandbox.load(MANIFEST)
        self.assertEqual(mismatches(ns), [])
        self.assertEqual(len(EXPECTED), len(CASES))

    def test_a644fd6_golden_cases_still_hold(self):
        reg = FIXTURE["regressionA644fd6"]
        self.assertIsNotNone(reg)
        self.assertEqual(reg["changed"], [])
        self.assertEqual(reg["unchanged"], reg["cases"])

    def test_independent_values(self):
        """Written by hand from OneHR's stated rules, not from running OneHR."""
        ns = parity_sandbox.load(MANIFEST)
        c = lambda fn, *a: parity_sandbox.call(ns, fn, list(a))
        b, x = "pm_pct_mechanism_b_base", "pm_pct_mechanism_b_excellence"
        # Signature PAT, target -343: on target 100%, break-even 200%, twice the loss 0%, worse still 0% (clamp).
        self.assertEqual(c(b, -343, "more", -1000, -343, 100), 100.0)
        self.assertEqual(c(b, 0, "more", -1000, -343, 100), 200.0)
        self.assertEqual(c(b, -686, "more", -1000, -343, 100), 0.0)
        self.assertEqual(c(b, -800, "more", -1000, -343, 100), 0.0)
        # Threshold is inclusive (hitting it scores zero); multiple 0 caps at 100, 200 doubles the excess.
        self.assertEqual(c(b, 20, "more", 20, 100, 100), 0.0)
        self.assertEqual(c(b, 150, "more", 20, 100, 0), 100.0)
        self.assertEqual(c(b, 150, "more", 20, 100, 200), 200.0)
        # Less is better past twice the target: never below 0.
        self.assertEqual(c(b, 250, "less", 300, 100, 100), 0.0)
        # Excellence caps at its own % of target.
        self.assertEqual(c(x, 200, "more", 20, 100, 120), 120.0)
        self.assertEqual(c(x, 100, "more", -1000, -343, 0), 200.0)
        # Mechanism A floors at 1, tops at 5, thresholds inclusive.
        self.assertEqual(c("pm_rating_mechanism_a", -20, "more", 0, 50, 100, 150, 200), 1)
        self.assertEqual(c("pm_rating_mechanism_a", 100, "more", 0, 50, 100, 150, 200), 3)
        self.assertEqual(c("pm_rating_mechanism_a", 20, "less", 100, 80, 60, 40, 20), 5)
        self.assertEqual(c("talent_category", "ME", "High"), "Star")
        self.assertEqual(c("talent_category", "BE", "Mid"), "PIP/Improvement")
        self.assertIsNone(c("talent_category", None, "High"))


# Each mutation breaks one guard. (entry to mutate, text, replacement, scorer whose fixture must catch it, guard tag)
MUTATIONS = [
    ("pm_rating_mechanism_a", "rating = 1\n", "rating = None\n", "pm_rating_mechanism_a", "floor-at-1"),
    ("pm_rating_mechanism_a", "actual >= threshold if", "actual > threshold if", "pm_rating_mechanism_a",
     "inclusive-threshold"),
    ("pm_pct_mechanism_b_base", "if actual <= threshold:", "if actual < threshold:", "pm_pct_mechanism_b_base",
     "zero-gate"),
    ("pm_apply_multiple", "if raw <= 0:", "if raw < -1e9:", "pm_pct_mechanism_b_base", "clamp-at-0"),
    ("pm_pct_b_transform", '(method != "more") != (target < 0)', '(method != "more")', "pm_pct_mechanism_b_base",
     "negative-target"),
    ("pm_pct_b_transform", '(method != "more") != (target < 0)', '(method != "more")',
     "pm_pct_mechanism_b_excellence", "negative-target"),
    ("pm_pct_mechanism_b_excellence", "return out if out > 0 else 0.0", "return out",
     "pm_pct_mechanism_b_excellence", "clamp-at-0"),
    ("pm_pct_mechanism_b_excellence", "out = min(raw, cap)", "out = raw", "pm_pct_mechanism_b_excellence",
     "excellence-cap"),
    ("talent_category", ".get((performance_band, potential_band))", ".get((potential_band, performance_band))",
     "talent_category", "table"),
    ("TALENT_BOX_CATEGORIES", '("ME", "High"): "Star"', '("ME", "High"): "Super Star"', "talent_category", "table"),
]


class FalsificationTest(unittest.TestCase):
    """Mutate each guard in a copy of the extracted source and require the committed fixture to catch it."""

    def test_unmutated_control_passes(self):
        self.assertEqual(mismatches(parity_sandbox.load(MANIFEST)), [])

    def test_each_mutation_is_caught_by_its_guard_cases(self):
        by_name = {e["name"]: e for e in MANIFEST["entries"]}
        for entry, old, new, scorer, guard in MUTATIONS:
            with self.subTest(entry=entry, guard=guard, scorer=scorer):
                src = by_name[entry]["source"]
                self.assertEqual(src.count(old), 1, "mutation target must occur exactly once")
                ns = parity_sandbox.load(MANIFEST, overrides={entry: src.replace(old, new)})
                caught = mismatches(ns, scorer)
                self.assertTrue(caught, "mutation not caught")
                self.assertTrue(any(guard in c["guards"] for c in caught),
                                "caught, but not by a case tagged %s" % guard)

    def test_every_scorer_is_falsified(self):
        self.assertEqual({m[3] for m in MUTATIONS}, set(SCORERS))


if __name__ == "__main__":
    unittest.main()
