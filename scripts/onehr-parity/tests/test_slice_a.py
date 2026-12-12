"""Performance Core slice A: the participation and seat fixture re-derives exactly, and every guard is falsified.

Run: python3.11 -m unittest discover -s scripts/onehr-parity/tests -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.dirname(HERE)
sys.path.insert(0, PKG)

import slice_a  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(slice_a.CASES_PATH))["cases"]
FIXTURE = json.load(open(slice_a.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    ("participation", 'if u["left_at"]:', "if False:", "left"),
    ("participation", "if is_grade_h(u) and not _career:", "if False:", "grade-h-first"),
    ("participation", "if below_min_grade(db, u, cyc) is not None:", "if False:", "floor-before-override"),
    ("below_min_grade", "n < mg", "n <= mg", "jg-floor"),
    ("grade_num", "if t.isdigit() else None", "if t.isalnum() else None", "letter-grade"),
    ("participation", 'if cyc and not _career and u["id"] in _offline_pm_ids(db, cyc["id"]):', "if False:", "offline"),
    ("unit_out", '(not x["department"] or x["department"] == dept)', '(not x["department"])', "unit-out"),
    ("participation", "if unit_out(db, u, cyc):", "if False:", "unit-before-override"),
    ("urole_auto_full", "cd <= _today_myt().isoformat()", "cd < _today_myt().isoformat()", "confirm-by-day"),
    ("urole_auto_full", '(_row_get(u, "years_of_service") or 0) > 1', '(_row_get(u, "years_of_service") or 0) >= 1',
     "service-switch"),
    ("idp_participation", 'if cyc and _excl_idp_out(db, cyc["id"], u["id"]):', "if False:", "career-excluded"),
    ("hod_has_role", "hod_id not in _hod_review_holders(db)", "hod_id not in _hod_seat_kinds(db)[0]", "hod-calibrator"),
    ("gradeh_hod_has_role", "hod_id not in _hod_seat_kinds(db)[0]", "hod_id not in _hod_review_holders(db)",
     "gradeh-calibrator-keeps"),
    ("_hod_seat_kinds", "COALESCE(bgceo_bg,'')!='' OR ", "", "gradeh-ceo"),
    ("calibration_tier_of", 'if u["bgceo_bg"]:', "if False:", "both-seats"),
)


@unittest.skipUnless(HAVE, "OneHR checkout not present (set ONEHR_REPO)")
class SliceATest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = slice_a.load(REPO)
        cls.today = slice_a.today_myt()

    def test_fixture_rederives_exactly(self):
        got = slice_a.derive(self.src, CASES, self.today)
        self.assertEqual({k: v for k, v in got.items()}, EXPECTED)
        self.assertEqual(FIXTURE["provenance"], slice_a.provenance(self.src))

    def test_relative_dates_hold_on_another_day(self):
        import datetime as dt
        # the SQL predicate reads SQLite's clock, so only the Python mirror can move days: compare it alone
        for shift in (-200, 365):
            day = self.today + dt.timedelta(days=shift)
            for c in CASES:
                if c["kind"] != "participation":
                    continue
                ns = slice_a.namespace(self.src, day)
                db = slice_a.build_db(ns, c["world"], day)
                u = db.execute("SELECT * FROM users WHERE id=1").fetchone()
                got = list(ns["participation"](db, u, None, c.get("module")))
                db.close()
                self.assertEqual(got, [EXPECTED[c["id"]]["takingPart"], EXPECTED[c["id"]]["why"]], c["id"])

    def test_every_guard_has_a_case_and_a_mutant(self):
        tagged = {g for c in CASES for g in c["guards"]}
        self.assertTrue({m[3] for m in MUTANTS} <= tagged)

    def test_each_mutant_is_caught_on_its_guard(self):
        for name, old, new, guard in MUTANTS:
            with self.subTest(guard=guard, name=name):
                got = slice_a.derive(self.src, CASES, self.today, mutate=(name, old, new))
                changed = [c["id"] for c in CASES if got[c["id"]] != EXPECTED[c["id"]] and guard in c["guards"]]
                self.assertTrue(changed, "mutant %s / %s changed no %s case" % (name, old, guard))

    def test_sql_and_python_disagreement_is_refused(self):
        # the oracle itself: drop Grade H from the SQL predicate only, and a Grade H case must be refused
        with self.assertRaises(AssertionError):
            c = next(c for c in CASES if c["id"] == "p04-gradeh-no-floor")
            slice_a.run_case(self.src, c, self.today, mutate=("participant_sql", "AND {no360_sql(prefix)} ", ""))


if __name__ == "__main__":
    unittest.main()
