"""Performance Core slice F: leader_role_of, the pinned final result and the Early Year predicate re-derive exactly from
OneHR's own code, and every guard is falsified.

Run: python3.11 -m unittest discover -s scripts/onehr-parity/tests -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import copy
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_f  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", slice_f.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
FIXTURE = json.load(open(slice_f.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, a case that must move): each removes one rule.
MUTANTS = (
    ("leader_role_of", "return \"admin\"", "return None", "admin"),
    ("leader_role_of", "return \"bgceo\"", "return None", "bgceo_of_subject_group"),
    ("leader_role_of", "return \"group\"", "return None", "group_chief_of_calibration_group"),
    ("leader_role_of", "    if is_buceo_of(", "    if False and is_buceo_of(", "buceo_of_subject_unit"),
    ("leader_role_of", "and hod_has_role(db, viewer[\"id\"])", "", "hod_who_is_group_chief_elsewhere_loses_role_so_nobody"),
    ("leader_role_of", "if subject[\"manager_id\"] == viewer[\"id\"]:", "if False:", "line_manager"),
    ("leader_role_of", "or viewer[\"id\"] == subject[\"id\"]", "", "self_admin"),
    ("hod_has_role", "hod_id not in _hod_review_holders(db)", "True", "hod_who_is_buceo_elsewhere_loses_role"),
    ("final_result", "if not _pin[\"band\"]:", "if False:", "band_empty"),
    ("final_result", "_pin[\"stage\"] or \"Final\"", "_pin[\"stage\"]", "stage_null_final"),
    ("final_result", "get(\"score_valid\", True)", "get(\"score_valid\", False)", "score_valid_missing"),
    ("final_result", "        except ValueError:\n            _valid = True", "        except ValueError:\n            _valid = False",
     "detail_broken_json"),
    ("early_year_sql", "OR COALESCE(%s.half, -1)=0", "", "kind_null_half_0"),
    ("early_year_sql", "COALESCE(%s.kind, '')='early_year' OR ", "", "kind_early_year_half_1"),
)


def _derive_with(src, name, old, new, case):
    s = copy.deepcopy(src)
    line, seg = s["app"][name]
    if old not in seg:
        raise AssertionError("mutant text not found in %s: %r" % (name, old))
    s["app"][name] = (line, seg.replace(old, new, 1))
    c = next(c for c in slice_f.CASES if c["id"] == case)
    try:
        return slice_f.run_case(s, c)
    except Exception as e:  # a mutant that breaks the code is caught too
        return {"error": repr(e)}


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class SliceF(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = slice_f.load(REPO)

    def test_fixture_exists_and_rederives_exactly(self):
        self.assertTrue(os.path.exists(slice_f.FIXTURE_PATH))
        self.assertEqual(slice_f.results(self.src), FIXTURE["results"])
        self.assertEqual(slice_f.provenance(self.src), FIXTURE["provenance"])
        self.assertEqual(slice_f.main(["--repo", REPO, "--check"]), 0)

    def test_overlap_order(self):
        self.assertEqual(EXPECTED["bgceo_beats_group_chief"], "bgceo")
        self.assertEqual(EXPECTED["buceo_beats_lm"], "buceo")
        self.assertEqual(EXPECTED["hod_beats_lm"], "hod")
        self.assertIsNone(EXPECTED["self_admin"])
        self.assertEqual({c["group"] for c in slice_f.CASES}, {"relation", "pin", "early_year"})

    def test_every_guard_is_falsified(self):
        for name, old, new, case in MUTANTS:
            with self.subTest(name=name, old=old):
                got = _derive_with(self.src, name, old, new, case)
                want = EXPECTED[case]
                if slice_f.CASES and next(c for c in slice_f.CASES if c["id"] == case)["group"] == "early_year":
                    got = got.get("expected") if isinstance(got, dict) else got
                self.assertNotEqual(got, want, "mutant on %s not caught by %s" % (name, case))


if __name__ == "__main__":
    unittest.main()
