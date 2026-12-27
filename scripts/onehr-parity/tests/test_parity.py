"""Tests for P1 slice 1: extractor, manifest, re-derived scorer fixtures, the database guard, and falsification.

Run: python3.11 -m unittest discover -s scripts/onehr-parity/tests -v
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
SLICE1 = ["pm_rating_mechanism_a", "pm_pct_mechanism_b_base", "pm_pct_mechanism_b_excellence", "talent_category"]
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
        got = json.loads(json.dumps(got))  # tuples read back as lists, as in the fixture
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
        src = parity_extract.read_sources(repo=ONEHR_REPO, sha=SHA)
        fresh = parity_extract.extract(src, SHA)
        self.assertEqual(fresh["provenance"]["fileSha256"], MANIFEST["provenance"]["fileSha256"])
        strip = lambda m: [{k: v for k, v in e.items()} for e in m["entries"]]
        self.assertEqual(strip(fresh), strip(MANIFEST))


class ExtractorRefusesTest(unittest.TestCase):
    TARGETS = {"file": "x.py", "scorers": ["score"], "helpers": [], "constants": []}

    def test_declared_module_attributes_only(self):
        t = dict(self.TARGETS, modules={"math": ["floor"]})
        ok = parity_extract.extract(b"def score(x):\n    return math.floor(x)\n", "t", "x.py", t)
        self.assertEqual(ok["entries"][0]["reads"], ["math"])
        with self.assertRaisesRegex(parity_extract.ExtractError, "declared attributes"):
            parity_extract.extract(b"def score(x):\n    return math.sqrt(x)\n", "t", "x.py", t)
        with self.assertRaisesRegex(parity_extract.ExtractError, "declared attributes"):
            parity_extract.extract(b"def score(x):\n    m = math\n    return m.floor(x)\n", "t", "x.py", t)
        with self.assertRaisesRegex(parity_extract.ExtractError, "math"):
            parity_extract.extract(b"def score(x):\n    return math.floor(x)\n", "t", "x.py", self.TARGETS)

    def test_declared_stub_is_named_and_raises(self):
        t = dict(self.TARGETS, stubs=["get_thresholds"])
        src = b"def score(x, th=None):\n    lo, hi = th or get_thresholds()\n    return x <= lo\n"
        m = parity_extract.extract(src, "t", "x.py", t)
        self.assertEqual(m["declared"]["stubs"], ["get_thresholds"])
        ns = parity_sandbox.load(m)
        self.assertTrue(parity_sandbox.call(ns, "score", [1, [2, 3]]))
        with self.assertRaises(parity_sandbox.OutsideWorldRefused):
            parity_sandbox.call(ns, "score", [1])
        with self.assertRaisesRegex(parity_extract.ExtractError, "get_thresholds"):
            parity_extract.extract(src, "t", "x.py", self.TARGETS)

    def test_nested_def_and_tuple_constant(self):
        t = {"file": "x.py", "scorers": ["score"], "helpers": [], "constants": ["TOP"]}
        src = b"LOW, TOP = 12, 20\n\ndef score(x):\n    def clean(v):\n        return v or TOP\n    return clean(x)\n"
        m = parity_extract.extract(src, "t", "x.py", t)
        ns = parity_sandbox.load(m)
        self.assertEqual(parity_sandbox.call(ns, "score", [None]), 20)
        self.assertEqual(parity_sandbox.call(ns, "score", [7]), 7)

    def test_aliases_imports_and_pattern_lists(self):
        """Slice 2c: `import re as _rx` aliases, a declared module imported inside a target, compiled pattern lists
        and str.maketrans constants are accepted; each loosening is refused one step further."""
        t = {"file": "x.py", "scorers": ["score"], "helpers": [], "constants": ["PATS", "PATS_C", "LEET"],
             "modules": {"re": ["compile", "I"], "unicodedata": ["normalize"]}, "aliases": {"_rx": "re"}}
        src = (b"PATS = [r'\\bab\\b', r'cd']\nPATS_C = [_rx.compile(p_, _rx.I) for p_ in PATS + PATS]\n"
               b"LEET = str.maketrans({'0': 'o'})\n"
               b"def score(x):\n    import unicodedata as _ud\n"
               b"    y = _ud.normalize('NFKC', x).translate(LEET)\n    return any(r.search(y) for r in PATS_C)\n")
        m = parity_extract.extract(src, "t", "x.py", t)
        self.assertEqual(m["declared"]["aliases"], {"_rx": "re"})
        ns = parity_sandbox.load(m)
        self.assertTrue(parity_sandbox.call(ns, "score", ["\uff21B"]))   # fullwidth A folds under NFKC
        self.assertTrue(parity_sandbox.call(ns, "score", ["c" + "d"]))
        self.assertFalse(parity_sandbox.call(ns, "score", ["abc"]))
        self.assertEqual(sorted(vars(ns["_rx"])), ["I", "compile"])      # the alias is the restricted namespace
        bad = {
            "undeclared import": src.replace(b"import unicodedata as _ud", b"import os as _ud"),
            "undeclared attribute": src.replace(b"_ud.normalize('NFKC', x)", b"_ud.lookup(x)"),
            "alias attribute": src.replace(b"_rx.I)", b"_rx.M)"),
            "comprehension condition": src.replace(b"PATS + PATS]", b"PATS if p_]"),
            "comprehension element": src.replace(b"_rx.compile(p_, _rx.I)", b"p_.upper()"),
            "maketrans of a name": src.replace(b"str.maketrans({'0': 'o'})", b"str.maketrans(PATS)"),
            "from import": src.replace(b"import unicodedata as _ud", b"from unicodedata import normalize as _ud"),
        }
        for why, b in bad.items():
            with self.subTest(why=why), self.assertRaises(parity_extract.ExtractError):
                parity_extract.extract(b, "t", "x.py", t)
        with self.assertRaisesRegex(parity_extract.ExtractError, "not a declared module"):
            parity_extract.extract(src, "t", "x.py", dict(t, aliases={"_rx": "os"}))

    def test_an_import_inside_gets_only_the_declared_namespace(self):
        t = {"file": "x.py", "scorers": ["score"], "helpers": [], "constants": [], "modules": {"codecs": ["decode"]}}
        m = parity_extract.extract(b"def score(x):\n    import codecs as _c\n    return _c.decode(x, 'rot13')\n",
                                   "t", "x.py", t)
        ns = parity_sandbox.load(m)
        self.assertEqual(parity_sandbox.call(ns, "score", ["uryyb"]), "hello")
        sneaky = m["entries"][0]["source"].replace("return _c.decode(x, 'rot13')", "return _c.open")
        ns = parity_sandbox.load(m, overrides={"score": sneaky})
        with self.assertRaises(AttributeError):   # the namespace holds decode only, never the real module
            parity_sandbox.call(ns, "score", ["x"])

    def test_generated_ts_patterns_are_current(self):
        import gen_screen_patterns
        with open(gen_screen_patterns.OUT, encoding="utf-8") as fh:
            self.assertEqual(fh.read(), gen_screen_patterns.render(MANIFEST),
                             "re-run scripts/onehr-parity/gen_screen_patterns.py")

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
            if name != "__import__":
                self.assertNotIn(name, ns["__builtins__"])
        # __import__ is the cached one datetime.strftime needs: `time` only, already imported; nothing else.
        imp = ns["__builtins__"]["__import__"]
        self.assertIs(imp("time"), sys.modules["time"])
        for name in ("os", "sqlite3", "subprocess", "socket", "app"):
            with self.assertRaises(parity_sandbox.OutsideWorldRefused):
                imp(name)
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
        self.assertEqual(set(counts), set(SCORERS) | PATTERN_CASES)
        for fn in SCORERS:
            self.assertGreaterEqual(counts[fn], 15 if fn in SLICE1 else 6, fn)

    def test_every_case_pins_a_guard(self):
        for c in CASES:
            if c["fn"] not in SLICE1:
                self.assertTrue(c["guards"], c["id"])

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
        # A loss-making unit's PAT, target -280: on target 100%, break-even 200%, twice the loss 0%, worse still 0% (clamp).
        self.assertEqual(c(b, -280, "more", -1000, -280, 100), 100.0)
        self.assertEqual(c(b, 0, "more", -1000, -280, 100), 200.0)
        self.assertEqual(c(b, -560, "more", -1000, -280, 100), 0.0)
        self.assertEqual(c(b, -800, "more", -1000, -280, 100), 0.0)
        # Threshold is inclusive (hitting it scores zero); multiple 0 caps at 100, 200 doubles the excess.
        self.assertEqual(c(b, 20, "more", 20, 100, 100), 0.0)
        self.assertEqual(c(b, 150, "more", 20, 100, 0), 100.0)
        self.assertEqual(c(b, 150, "more", 20, 100, 200), 200.0)
        # Less is better past twice the target: never below 0.
        self.assertEqual(c(b, 250, "less", 300, 100, 100), 0.0)
        # Excellence caps at its own % of target.
        self.assertEqual(c(x, 200, "more", 20, 100, 120), 120.0)
        self.assertEqual(c(x, 100, "more", -1000, -280, 0), 200.0)
        # Mechanism A floors at 1, tops at 5, thresholds inclusive.
        self.assertEqual(c("pm_rating_mechanism_a", -20, "more", 0, 50, 100, 150, 200), 1)
        self.assertEqual(c("pm_rating_mechanism_a", 100, "more", 0, 50, 100, 150, 200), 3)
        self.assertEqual(c("pm_rating_mechanism_a", 20, "less", 100, 80, 60, 40, 20), 5)
        self.assertEqual(c("talent_category", "ME", "High"), "Star")
        self.assertEqual(c("talent_category", "BE", "Mid"), "PIP/Improvement")
        self.assertIsNone(c("talent_category", None, "High"))
        # Slice 2a, from the docstrings' own words.
        self.assertTrue(c("pm_ladder_monotonic", {"rate%d" % i: i for i in range(1, 6)}, "more"))
        self.assertFalse(c("pm_ladder_monotonic", {"rate1": 10, "rate2": 50, "rate3": 30, "rate4": 40, "rate5": 20},
                           "more"))
        self.assertEqual(c("pm_band_distance", "UA", "OU"), 4)
        self.assertEqual(c("pm_curve_key_for_pct", 70), "normal")
        self.assertEqual(c("pm_curve_key_for_pct", 130), "normal")
        self.assertEqual(c("pm_curve_key_for_pct", 69.9), "negative")
        self.assertEqual(c("bu_blend_n", [["ME", 50], ["AE", 50]], PM_ORDER), "ME")   # halfway takes the LOWER
        self.assertEqual(c("calib_suggest", "ME", "AE", {"mode": "blend", "bg": 50, "chief": 50}),
                         (None, "ME or AE", "halfway between the two calls"))
        self.assertEqual(c("potential_band", 14, [14, 26]), "Low")
        self.assertEqual(c("_jg_rank", "H"), 0)
        self.assertEqual(c("tc_ladder_top", {}, "Any"), 20)
        self.assertIn("target can't be 0", c("pm_scale_error", {"mechanism": "B", "variant": "base"}, "more",
                                             {"threshold": None, "target": 0}))


PM_ORDER = ["UA", "BE", "ME", "AE", "OU"]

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
    # Slice 2a
    ("pm_score_kpi_line", 'if _row_get(target, "rating_line") or cfg', "if cfg", "pm_score_kpi_line", "rating-line"),
    ("pm_score_kpi_line", 'target["multiple"] or 0', 'target["multiple"]', "pm_score_kpi_line", "multiple-none"),
    ("pm_score_kpi_line", "if actual_value is None:\n        return None", "if False:\n        return None",
     "pm_score_kpi_line", "not-submitted"),
    ("pm_ladder_monotonic", "all(a < b for", "all(a <= b for", "pm_ladder_monotonic", "strict"),
    ("pm_effective_value", "last = approvals[-1]", "last = approvals[0]", "pm_effective_value", "last-step"),
    ("pm_scale_error", "if tgt == 0:", "if tgt == -1:", "pm_scale_error", "zero-target"),
    ("pm_scale_error", "more and thr >= tgt", "more and thr > tgt", "pm_scale_error", "threshold-side"),
    ("pm_scale_error", "< 100 - 1e-9", "< 0", "pm_scale_error", "excellence"),
    ("pm_band_distance", "return abs(", "return (", "pm_band_distance", "absolute"),
    ("pm_curve_key_for_pct", "if pct < 70:", "if pct <= 70:", "pm_curve_key_for_pct", "boundary"),
    ("calib_suggest", "if abs(x - lo - 0.5) < 1e-9:", "if False:", "calib_suggest", "halfway-tie"),
    ("calib_suggest", 'm["mode"] in ("replace", "after")', 'm["mode"] in ("replace",)', "calib_suggest", "chief"),
    ("bu_blend_n", "x - lo <= 0.5 + 1e-9", "x - lo < 0.5 - 1e-9", "bu_blend_n", "halfway-lower"),
    ("bu_blend_n", "(w or 0) > 0", "(w or 0) >= 0", "bu_blend_n", "zero-weight"),
    ("_band_five_from_form", "if not out[lab] > out[prev]:", "if not out[lab] >= out[prev]:", "_band_five_from_form",
     "strictly-rising"),
    ("_band_five_from_form", "> 1e-6:", "> 1:", "_band_five_from_form", "decimals"),
    ("potential_band", "if score <= low_max:", "if score < low_max:", "potential_band", "inclusive"),
    ("_jg_rank", "return 0", "return -1", "_jg_rank", "letter-grade"),
    ("_career_cap_grades", "\n            or (r.get(\"next_step\") and _jg_rank(r.get(\"grade\")) > cur)", "",
     "_career_cap_grades", "next-step"),
    ("_career_cap_grades", "0 <= (", "-99 <= (", "_career_cap_grades", "span"),
    ("TC_LADDER_TOP", "12, 20", "12, 21", "tc_ladder_top", "default-top"),
    ("_pm_parse_idp_goals", "if isinstance(i, str) and i in valid_ids]", "if isinstance(i, str)]",
     "_pm_parse_idp_goals", "whitelist-ids"),
    ("_pm_parse_idp_goals", "if len(goals) >= max_goals:", "if len(goals) > max_goals:", "_pm_parse_idp_goals",
     "max-goals"),
    ("_pm_parse_idp_goals", 'clean(item.get("title"), 120)', 'clean(item.get("title"), 200)', "_pm_parse_idp_goals",
     "caps"),
    # slice 2b
    ("_remark_grounding_error", "bad_nums = sorted(nums - _rg_numbers(src))", "bad_nums = []", "_remark_grounding_error",
     "invented-figure"),
    ("_remark_grounding_error", "allowed = max(floor, int(len(words) * ratio))",
     "allowed = max(floor, int(len(words) * ratio)) + 1", "_remark_grounding_error", "novel-allowance"),
    ("_remark_grounding_error", 'src += " " + prev', 'src += ""', "_remark_grounding_error", "approved-draft"),
    ("_remark_grounding_error", "users = users if strict else users[-10:]", "users = users[-10:]",
     "_remark_grounding_error", "strict-window"),
    ("_remark_grounding_error", "if not strict:\n        src +=", "if True:\n        src +=", "_remark_grounding_error",
     "strict-no-tool"),
    ("_remark_grounding_error", '"NOT SAVED --" not in', 'True or "NOT SAVED --" not in', "_remark_grounding_error",
     "skip-refusal"),
    ("_rg_numbers", 'out.add(("%.4f" % f).rstrip("0").rstrip("."))', "out.add(t)", "_remark_grounding_error",
     "grounded"),
    ("_rewrite_grounding_error", 'if not (draft_text or "").strip():', "if False:", "_rewrite_grounding_error",
     "empty-draft"),
    ("_rewrite_grounding_error", "ratio=0.45", "ratio=0.25", "_rewrite_grounding_error", "rewrite-ratio"),
    ("_calib_remark_over", '("buceo", "bugrp")', '("buceo",)', "_calib_remark_over", "bugrp-tier"),
    ("_calib_remark_over", "len(t) > CALIB_REMARK_MAX_CHARS", "len(t) >= CALIB_REMARK_MAX_CHARS", "_calib_remark_over",
     "char-ceiling"),
    ("_calib_remark_over", "n > _REVIEW_REMARK_MAX_WORDS", "n >= _REVIEW_REMARK_MAX_WORDS", "_calib_remark_over",
     "word-ceiling"),
    ("email_wave_error", "not lo <= size <= hi", "not lo < size <= hi", "email_wave_error", "size-range"),
    ("email_wave_error", "if gap < need:", "if gap <= need:", "email_wave_error", "gap-need"),
    ("email_wave_minutes", "-(-int(size) // OUTBOX_PER_MIN)", "int(size) // OUTBOX_PER_MIN", "email_wave_error",
     "ceil-minutes"),
    ("_email_wave_at", '(i // rules["size"])', '(i / rules["size"])', "_email_wave_at", "whole-waves"),
    ("_email_wave_at", 'if not rules["on"]:', "if False:", "_email_wave_at", "waves-off"),
    ("_XL_DECIMAL_RE", r'r"^-?\d+\.\d+$"', r'r"^-?\d+(\.\d+)?$"', "_xl_num", "whole-stays-text"),
    ("_rr_cell", '"@", ', "", "_rr_cell", "formula-lead"),
    ("_csv_cell", "_CSV_PLAIN_NUMBER_RE.match(v.strip())", "False", "_csv_cell", "signed-number"),
    ("_ask_wants_result", ' and not _ASK_MEANING_RE.search(msg or "")', "", "_ask_wants_result", "meaning-question"),
    ("_ASK_LEAK_RE", r"(?-i:\b(UA|BE|ME|AE|OU)\b)", r"\b(UA|BE|ME|AE|OU)\b", "_ASK_LEAK_RE", "case-sensitive-band"),
    ("proper_name", "or w in PROPER_KEEP_UPPER", "", "proper_name", "keep-upper"),
    ("proper_name", "not first and ", "", "proper_name", "small-word-first"),
    ("proper_name", "any(c.islower() for c in s) or ", "", "proper_name", "mixed-case-unchanged"),
    ("_stored_family", 'if "if you" in t:', 'if "if you" in t and False:', "_stored_family", "family-order"),
    ("_stored_family", r't.startswith(r"\bsystem[\s_-]*prompt")', "False", "_stored_family", "system-prompt"),
    # Slice 2c: the AI screening guards. Each screened copy (_screen_variants) is taken away in turn.
    ("_screen_variants", '_ud.normalize("NFKC", text).split()', "text.split()", "screen_message", "nfkc"),
    ("_screen_variants", "squashed = _INVISIBLE_RE.sub(\"\", raw_in)", "squashed = raw_in", "screen_message", "invisible"),
    ("_screen_variants", "if t_sp != t:", "if False:", "screen_message", "invisible-as-space"),
    ("_screen_variants", "if joined != t:", "if False:", "screen_message", "spaced-letters"),
    ("_screen_variants", "if any(tok in run for tok in _SQUASH_TOKENS):", "if False:", "screen_message", "squash-run"),
    ("_screen_variants", "if lt != t:", "if False:", "screen_message", "leet"),
    ("_screen_variants", "if len(single) >= 5:", "if len(single) >= 50:", "screen_message", "letter-spaced"),
    ("_screen_variants", "if tok in sq:", "if False:", "screen_message", "letter-spaced-squash"),
    ("_screen_variants", 'out.append(_codecs.decode(t, "rot13"))', "pass", "screen_message", "rot13"),
    ("_screen_variants", 'blob + "=" * (-len(blob) % 4)', "blob", "screen_message", "base64-padding"),
    ("_screen_variants", "> 0.9", "> 0.0", "screen_message", "base64-printable"),
    ("screen_message", "for v in variants:", "for v in variants[1:]:", "screen_message", "injection"),
    ("screen_message", " and not _REVIEW_SIGNAL_RE.search(variants[0])", "", "screen_message", "offtopic-review-signal"),
    ("screen_message", 'return "not_allowed"', "return None", "screen_message", "not-allowed"),
    ("screen_file_text", "for r_ in _FILE_INJECTION_C:", "for r_ in _STORED_INJECTION_C:", "screen_file_text", "file-only"),
    ("screen_file_text", 't = _INVISIBLE_RE.sub("", text or "")', 't = text or ""', "screen_file_text", "invisible"),
    ("screen_file_text", 'return " ".join(m.group(0).split())[:80]', "return m.group(0)[:80]", "screen_file_text",
     "whitespace-joined"),
    ("stored_text_hit", "for v in _screen_variants(text):", "for v in [text]:", "stored_text_refusal", "leet"),
    ("stored_text_refusal", 'STORE_BLOCK.get(who, STORE_BLOCK["self"])', 'STORE_BLOCK.get(who, STORE_BLOCK["manager"])',
     "stored_text_refusal", "who-default"),
    ("stored_text_refusal", 'if "not_allowed" in', 'if "injection" in', "stored_text_refusal", "who"),
]
# Pattern constants checked as cases of their own (a case asks whether the pattern finds a match).
PATTERN_CASES = {"_ASK_LEAK_RE"}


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
        self.assertEqual({m[3] for m in MUTATIONS}, set(SCORERS) | PATTERN_CASES)


if __name__ == "__main__":
    unittest.main()
