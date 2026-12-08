"""Year-End slice 2c: the calibration group's lock route fixture re-derives exactly, and every guard is falsified.

Run: python3 -m unittest scripts/onehr-parity/tests/test_yearend_2c.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import yearend_2c  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", yearend_2c.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(yearend_2c.CASES_PATH))["cases"]
FIXTURE = json.load(open(yearend_2c.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

L = "calibration_bugroup_lock"
STEP = "calib_tbox_step"
GATE = "_calib_curve_gate"
REPLY = "_lock_reply"
BACK = "_pot_calib_back"
# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    (L, "if not grp:\n        abort(404)", "if False:\n        abort(404)", "lk-404"),
    (L, "if not (u[\"id\"] == grp[\"calibrator_id\"] or is_super(u)):", "if False:", "lk-403"),
    (L, "u[\"id\"] == grp[\"calibrator_id\"] or is_super(u)", "u[\"id\"] == grp[\"calibrator_id\"]", "lk-super"),
    (L, "if _lo:", "if False:", "lk-leader"),
    (L, "leader_ability_off(db, u, leader_tier_ability(\"buceo\", \"lock\", key))",
     "leader_ability_off(db, u, leader_tier_ability(\"buceo\", \"lock\", \"x\"))", "lk-leader-key"),
    (L, "leader_tier_ability(\"buceo\", \"lock\", key)", "leader_tier_ability(\"buceo\", \"move\", key)", "lk-leader-key"),
    (L, "if _tb == \"refuse\":", "if False:", "lk-tbox-refuse"),
    (L, "_tb = calib_tbox_step(db, u, bg, [key])", "_tb = None", "lk-tbox-save"),
    (L, "_tb = calib_tbox_step(db, u, bg, [key])", "_tb = calib_tbox_step(db, u, bg, [])", "lk-tbox-mine"),
    (L, "if session_row and session_row[\"locked_at\"]:", "if False:", "lk-already"),
    (L, "return jsonify(ok=True, already=True)", "return jsonify(ok=True)", "lk-already-ajax"),
    (L, "if request.form.get(\"ajax\") == \"1\":", "if False:", "lk-already-ajax"),
    (L, "if _bgc:", "if False:", "lk-bg"),
    (L, "if _w:", "if False:", "lk-window"),
    (L, "window_closed_tier(db, \"buceo\", \"pot\", cid, scope=[key])", "window_closed_tier(db, \"buceo\", \"pm\", cid, scope=[key])",
     "lk-window-pot"),
    (L, "if not _calib_scope_scored(db, population, cid, session_row):", "if False:", "lk-nobody"),
    (L, "(bg, grp[\"company\"], grp[\"id\"])", "(bg, grp[\"company\"], 0)", "lk-pop"),
    (L, "if _why:", "if False:", "lk-breach"),
    (L, "if _blk and _ovr:", "if _ovr:", "lk-override-log"),
    (L, "{_ovr[:200]}", "{_ovr}", "lk-override-200"),
    (L, "log_activity(db, u[\"id\"], \"calibration_override\"", "log_activity(db, u[\"id\"], \"calibration_x\"", "lk-override-log"),
    (L, "if _tb == \"save\":", "if False:", "lk-tbox-nolock"),
    (L, "[p[\"id\"] for p in population], \"pot_calib_lock_buceo\"", "[], \"pot_calib_lock_buceo\"", "lk-refresh"),
    (L, "\"pot_calib_lock_buceo\", u[\"id\"])", "\"pot_calib_lock\", u[\"id\"])", "lk-refresh"),
    (L, "SET locked_at=datetime('now'), locked_by=? WHERE id=?\",\n               (u[\"id\"],",
     "SET locked_at=datetime('now'), locked_by=? WHERE id=?\",\n               (0,", "lk-ok"),
    (L, "_get_or_create_calibration_session(db, cid, \"buceo\", key, bg,", "_get_or_create_calibration_session(db, cid, \"buceo\", key, \"x\",",
     "lk-create"),
    (L, "log_activity(db, u[\"id\"], \"calibration_lock\"", "log_activity(db, u[\"id\"], \"calibration_x\"", "lk-log"),
    (L, "_late_after_lock(db, u, \"buceo\", bg, key, {\"scope_key\": key})", "pass", "lk-late"),
    (L, "\"Calibration locked and submitted upward.\"", "\"Locked.\"", "lk-msg"),
    (L, "return _lock_reply(False, \"Already locked.\", _back)", "return _lock_reply(True, \"Already locked.\", _back)", "lk-already"),
    (L, "_pot_calib_back(url_for(", "(lambda d: d)(url_for(", "lk-return"),
    (BACK, "if rt.startswith(\"/review/journey\") and \"//\" not in rt and \"\\\\\" not in rt:", "if rt.startswith(\"/review/journey\") and \"\\\\\" not in rt:",
     "lk-return-bad"),
    (BACK, "if rt.startswith(\"/review/journey\") and", "if rt and", "lk-return-host"),
    (STEP, "if not u or not calib_tbox_named(db, u[\"id\"]):", "if not u:", "lk-tbox-named"),
    (STEP, "if not any((bg, k) in mine for k in keys):", "if False:", "lk-tbox-mine"),
    ("leader_can", "or _row_get(u, \"role\") == \"admin\":", "or False:", "lk-leader-super"),
    (L, "if session_row and session_row[\"locked_at\"]:",
     "if session_row and session_row[\"locked_at\"] and not _bg_closed(db, \"pot\", cid, bg, key):", "lk-already-first"),
    (L, "if _lo:", "if _lo and calib_tbox_step(db, u, bg, [key]) != \"refuse\":", "lk-leader-before-tbox"),
    (L, "_why, _ovr = _calib_curve_gate(_blk)", "_why, _ovr = (None, \"\") if _tb == \"save\" else _calib_curve_gate(_blk)",
     "lk-curve-before-save"),
    (L, "if _blk and _ovr:", "if _blk and _ovr and _tb != \"save\":", "lk-override-save"),
    (GATE, "(request.form.get(\"override_reason\") or \"\").strip()", "(request.form.get(\"override_reason\") or \"\")", "lk-override"),
    (REPLY, "(200 if ok else 400)", "(400 if ok else 400)", "lk-ajax-ok"),
    (STEP, "return \"save\" if request.form.get(\"tbox_save\") == \"1\" else \"refuse\"", "return \"save\"", "lk-tbox-refuse"),
    (GATE, "ovr = \"\" if calib_lock_strict() else", "ovr = \"\" if False else", "lk-strict"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class YearEnd2c(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = yearend_2c.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(yearend_2c.derive(self.src, CASES), EXPECTED)
        self.assertEqual(yearend_2c.provenance(self.src), FIXTURE["provenance"])

    def test_every_case_is_tagged(self):
        for c in CASES:
            self.assertTrue(c.get("guards"), c["id"])

    def test_every_guard_is_falsified(self):
        tagged = {g for c in CASES for g in c["guards"]}
        caught = set()
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard, old=old):
                self.assertIn(guard, tagged)
                self.assertEqual(self.src["app"][name][1].count(old), 1)
                got = yearend_2c.derive(self.src, CASES, (name, old, new))
                moved = [c["id"] for c in CASES if guard in c["guards"] and got[c["id"]] != EXPECTED[c["id"]]]
                self.assertTrue(moved, "mutant on %s not caught by a %s case" % (name, guard))
                caught.add(guard)
        self.assertEqual(tagged - caught, set())


if __name__ == "__main__":
    unittest.main()
