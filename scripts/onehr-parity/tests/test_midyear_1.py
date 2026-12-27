"""Mid-Year slice 1, the KPI check-in: the fixture re-derives exactly from OneHR's own code, and every guard is falsified.

Run: python3 -m unittest discover -s scripts/onehr-parity/tests -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_1 as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    # the window (window_state / window_closed / _parse_when)
    ("window_closed", "if st == \"open\":", "if st == \"never\":", "window.open"),
    ("window_state", "if o and now < o:", "if False:", "window.not_open"),
    ("window_state", "if c and now > c:", "if c and now >= c:", "window.closed"),
    ("window_closed", "if st == \"closed\" and _reopen_pass(", "if False and _reopen_pass(", "window.reopen_pass"),
    ("window_closed", "if st == \"closed\" and _late_pass(", "if False and _late_pass(", "window.late_pass"),
    ("window_closed", "if allow_added and st == \"closed\" and _added_pass(", "if False and _added_pass(", "window.added_pass"),
    ("window_closed", "if st == \"not_open\" and quick_start_pass(", "if False and quick_start_pass(", "window.quick_start"),
    ("window_state", "if not o and cycle_opens_by_date(", "if False and cycle_opens_by_date(", "window.opens_by_date"),
    ("_parse_when", "\"%Y-%m-%d %H:%M\", \"%Y-%m-%d\")", "\"%Y-%m-%d\")", "window.parse"),
    ("window_closed", "if cell not in _WINDOW_SUBJECT:", "if False:", "window.cell"),
    # the cycle half (half 0 is falsy)
    ("cycle_row_is_mid_year", "int(h) == 1", "int(h) >= 1", "half.mid"),
    ("cycle_row_is_early_year", "int(h) == 0", "int(h) == 1", "half.early_zero"),
    ("cycle_row_is_early_year", "if (_row_get(c, \"kind\") or \"\") == \"early_year\":", "if False:", "half.early_kind"),
    # a figure (_agent_figure)
    ("_agent_figure", "re.sub(r\"[\\s,]\", \"\",", "re.sub(r\"[\\s]\", \"\",", "figure.parse"),
    ("_agent_figure", "if s.endswith(\"%\") and (pct_ok or kpi_unit_normalise(unit) == \"%\"):", "if False:", "figure.pct"),
    ("_agent_figure", "if v is None or not math.isfinite(v):", "if v is None:", "figure.finite"),
    # a 1-5 rating line
    ("_rating_line_error", "not (1 <= v <= 5)", "not (0 <= v <= 6)", "rating.range"),
    ("_rating_line_error", "v != int(v) or ", "", "rating.whole"),
    ("_rating_line_error", "if val is None or not kpi_is_rating_line(t):", "if not kpi_is_rating_line(t):", "rating.none"),
    ("kpi_is_rating_line", "return (kpi_unit_normalise(unit) or \"\").lower() == \"rating\"", "return True", "rating.line"),
    # recording one draft figure (_review_record_one)
    ("_review_record_one", "res = {\"ok\": True,", "res = {\"ok\": False,", "record.ok"),
    ("_review_record_one", "if _w:", "if False:", "record.window"),
    ("_review_record_one", "if val != val or val in (float(\"inf\"), float(\"-inf\")):", "if False:", "record.finite"),
    ("_review_record_one", "if not targets:", "if False:", "record.own"),
    ("_review_record_one", "in pm_bu_level_names(db, u, cid):", "in set():", "record.bu_level"),
    ("_review_record_one", "_lk = pm_locked_line_refusal(db, u[\"id\"], cid, kpi_id)", "_lk = None", "record.locked"),
    ("pm_locked_line_refusal", "if kpi_id is not None and kpi_id in pm_added_open_ids(", "if False and kpi_id in pm_added_open_ids(", "record.added"),
    ("_review_record_one", "if not _review_line_editable(u, t):", "if False:", "record.editable"),
    ("_review_record_one", "_rl = _rating_line_error(t, val)", "_rl = None", "record.rating"),
    # the Confirm (_review_do_confirm and its gates)
    ("_review_do_confirm", "return True, None", "return False, None", "confirm.ok"),
    ("_review_do_confirm", "if _w:", "if False:", "confirm.window"),
    ("_review_do_confirm", "if kpis_bu_only(db, u, cid):", "if False:", "confirm.bu_only"),
    ("_review_do_confirm", "if missing:", "if False:", "confirm.unkeyed"),
    ("_review_submit_blockers", "if hi_no_file:", "if False:", "confirm.file"),
    ("_review_submit_blockers", "if not _review_overall_remark(db, u).strip():", "if False:", "confirm.remark"),
    ("_review_do_confirm", "if _review_unified_on(u):", "if not _review_unified_on(u):", "confirm.unified"),
    ("_review_do_confirm", "if pm_review_locked(db, u[\"id\"], cid):", "if False:", "confirm.locked"),
    ("_review_added_check", "t[\"id\"] in ids", "t[\"id\"] in set()", "confirm.added"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear1(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_every_case_is_tagged(self):
        for c in CASES:
            self.assertTrue(c.get("guards"), c["id"])

    def test_every_guard_is_falsified(self):
        tagged = {g for c in CASES for g in c["guards"]}
        caught = set()
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard):
                self.assertIn(guard, tagged)
                got = mod.derive(self.src, DOC, (name, old, new))
                moved = [c["id"] for c in CASES if guard in c["guards"] and got[c["id"]] != EXPECTED[c["id"]]]
                self.assertTrue(moved, "mutant on %s not caught by a %s case" % (name, guard))
                caught.add(guard)
        self.assertEqual(tagged - caught, set())

    def test_no_total_score_in_a_confirm(self):
        for c in CASES:
            if c["kind"] == "confirm":
                self.assertFalse({"score", "total", "totalScore"} & set(EXPECTED[c["id"]]), c["id"])


if __name__ == "__main__":
    unittest.main()
