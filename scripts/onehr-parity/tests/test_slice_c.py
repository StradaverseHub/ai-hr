"""Performance Core slice C: the late-pin, potential and Chairman fixture re-derives exactly, and every guard is falsified.

Run: python3.11 -m unittest discover -s scripts/onehr-parity/tests -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_c  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", slice_c.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(slice_c.CASES_PATH))["cases"]
FIXTURE = json.load(open(slice_c.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    ("_late_band_pin", "if row is None or not _late_pin_holds(db, cycle_id, subject_id, axis, row):", "if row is None:", "late-holds"),
    ("_late_pin_holds", "now[t] == at for t", "True for t", "same-lock"),
    ("_late_pin_holds", "any(t in now and now[t] == at for t, at in taken.items())",
     "any(now.get(x) == at for x in now for t, at in taken.items())", "same-tier"),
    ("_late_pin_holds", "cache[key] = any(", "cache[key] = all(", "any-lock"),
    ("_late_pin_holds", "return True   # no record", "return False   # no record", "no-record"),
    ("_late_pin_raw", "return pin if pin else raw_band", "return pin if pin is not None else raw_band", "empty-pin"),
    ("_late_band_decided", "if bands.get(CHAIR_TIER):", "if False:", "chair-at"),
    ("_rr_tier_bands", "locked_at, locked_by = bl[\"locked_at\"], bl[\"locked_by\"]", "pass", "bu-lock-at"),
    ("_rr_tier_bands", "locked_at, locked_by = gl[\"locked_at\"], gl[\"locked_by\"]", "pass", "group-lock-at"),
    ("_rr_tier_bands", "prov[tier] = {\"locked_at\": sh[2][\"locked_at\"]", "prov[tier] = {\"locked_at\": \"x\"", "panel-at"),
    ("_rr_tier_bands", "if not ses or (tier != \"super\" and not locked_at):", "if not ses or not locked_at:", "super-at"),
    ("_rr_tier_bands", "cb = None if mid_year else _chair_locked_band", "cb = _chair_locked_band", "chair-mid"),
    ("_rr_tier_bands", "(\"pm_group_locks\" if axis == \"pm\" else \"pot_group_locks\")", "\"pm_group_locks\"", "pot-group-lock"),
    ("_rr_tier_bands", "(\"period_id\" if axis == \"pm\" else \"cycle_id\")", "\"period_id\"", "pot-bu-lock"),
    ("_rr_tier_bands", "_RR_PM_TIERS) if axis == \"pm\"", "_RR_PM_TIERS) if True", "pot-axis"),
    ("pot_band_places", "if eff.get(\"score_valid\") or (eff.get(\"source\") or \"raw\") != \"raw\":", "if True:", "pot-places"),
    ("final_result", "valid = bool(eff.get(\"score_valid\"))", "valid = True", "pot-valid"),
    ("final_result", "raw = eff.get(\"band\") if (eff.get(\"source\") == \"raw\" and valid) else None", "raw = None", "pot-raw"),
    ("final_result", "if not band or (kind == \"pot\" and not pot_band_places(eff)):", "if not band:", "pot-places"),
    ("final_result", "if _pin:", "if False:", "pot-pin"),
    ("final_result", "or (not hod_has_role(db, subject[\"hod_id\"]) and bool(raw))", "", "pot-mid-year"),
    ("final_result", "final = any(t in (\"bgceo\", \"group\", CHAIR_TIER, \"super\") for t in done)",
     "final = any(t in (\"bgceo\", \"group\", \"super\") for t in done)", "chair-final"),
    ("final_result", "final = any(t in (\"bgceo\", \"group\", CHAIR_TIER, \"super\") for t in done)",
     "final = any(t in (CHAIR_TIER, \"super\") for t in done)", "pot-final"),
    ("effective_band", "if not cycle_has_potential(db, cycle_id):", "if False:", "no-potential"),
    ("effective_band", "(\"OR 1\" if tier == \"super\" else \"\")", "\"\"", "pot-super"),
    ("effective_band", "if tier == \"group\" and calib_group_mode_for(db, gid, subject)[\"mode\"] == \"blend\":", "if False:", "pot-blend"),
    ("effective_band", "if tier == \"buceo\" and bu_shared(db, subject):", "if False:", "pot-panel"),
    ("effective_band", "(\"bgceo\", bg), (\"buceo\", bu_scope_key(db, subject)),", "(\"bgceo\", bg),", "pot-order"),
    ("effective_band", "\"AND (cs.locked_at IS NOT NULL \" + bu + \") AND ca.subject_id=?\"", "\"AND (1 \" + bu + \") AND ca.subject_id=?\"", "pot-lock"),
    ("effective_band", "skip_tiers = tuple(skip_tiers) + _MY_SKIP_TIERS", "pass", "pot-mid-year"),
    ("effective_band", "(\"group\", str(gid) if gid else None),", "(\"group\", None),", "pot-group"),
    ("effective_band", "pot_group_locks gl", "pm_group_locks gl", "pot-group-lock"),
    ("effective_band", "talent_box_bu_locks l WHERE l.cycle_id=cs.cycle_id", "talent_box_bu_locks l WHERE l.period_id=cs.cycle_id", "pot-bu-lock"),
    ("chair_on", "return os.environ.get(\"ONEHR_CHAIR\") == \"1\"", "return True", "chair-flag"),
    ("_chair_tier_counts", "not (set(skip_tiers or ()) - {\"super\"})", "\"chair\" not in set(skip_tiers or ())", "chair-skip"),
    ("_chair_locks", "WHERE cycle_id=?\", (cycle_id,))", "WHERE 1 OR cycle_id=?\", (cycle_id,))", "chair-cycle"),
    ("pm_effective_band", "(\"super\", PM_SUPER_SCOPE_KEY, False),", "", "chair-order"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class SliceC(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = slice_c.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(slice_c.derive(self.src, CASES), EXPECTED)
        self.assertEqual(slice_c.provenance(self.src), FIXTURE["provenance"])

    def test_every_case_is_tagged(self):
        for c in CASES:
            self.assertTrue(c.get("guards"), c["id"])

    def test_every_guard_is_falsified(self):
        tagged = {g for c in CASES for g in c["guards"]}
        caught = set()
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard):
                self.assertIn(guard, tagged)
                got = slice_c.derive(self.src, CASES, (name, old, new))
                moved = [c["id"] for c in CASES if guard in c["guards"] and got[c["id"]] != EXPECTED[c["id"]]]
                self.assertTrue(moved, "mutant on %s not caught by a %s case" % (name, guard))
                caught.add(guard)
        self.assertEqual(tagged - caught, set())

    def test_chair_is_off_by_default(self):
        os.environ.pop("ONEHR_CHAIR", None)
        ns = slice_c.namespace(self.src)
        self.assertFalse(ns["chair_on"]())


if __name__ == "__main__":
    unittest.main()
