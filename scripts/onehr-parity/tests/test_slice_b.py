"""Performance Core slice B: the band-reader and BU-name fixture re-derives exactly, and every guard is falsified.

Run: python3.11 -m unittest discover -s scripts/onehr-parity/tests -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_b  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", slice_b.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(slice_b.CASES_PATH))["cases"]
FIXTURE = json.load(open(slice_b.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    ("released_final_band", "if not result_released(db, kind, subject[\"id\"], cycle_id):", "if False:", "release-gate"),
    ("result_released", "AND kind=?", "AND kind=kind OR ?=''", "kind"),
    ("final_result", "if _pin:", "if False:", "pin-first"),
    ("final_result", "if not _pin[\"band\"]:", "if False:", "pin-empty"),
    ("pm_effective_band", "elif needs_lock:\n            lock_sql = \"AND cs.locked_at IS NOT NULL \"", "elif needs_lock:\n            lock_sql = \"\"", "lock-required"),
    ("pm_effective_band", "(\"hod\", str(subject[\"hod_id\"]) if subject[\"hod_id\"] else None, True)):", "):", "tier-locked"),
    ("pm_effective_band", "(\"super\", PM_SUPER_SCOPE_KEY, False),", "", "super-no-lock"),
    ("pm_effective_band", "if tier == \"group\" and calib_group_mode_for(db, gid, subject)[\"mode\"] == \"blend\":", "if False:", "blend"),
    ("pm_effective_band", "l.period_id=cs.cycle_id AND l.business_group=cs.scope_key AND l.company=?)) ", "l.period_id=cs.cycle_id AND l.business_group=cs.scope_key AND l.company<>?)) ", "bu-lock"),
    ("pm_effective_band", "\"gl.cycle_id=cs.cycle_id AND gl.group_id=? AND gl.subject_id=ca.subject_id)) \")", "\"0)) \")", "group-person-lock"),
    ("pm_effective_band", "if tier == \"buceo\" and bu_shared(db, subject):", "if False:", "bu-shared"),
    ("pm_effective_band", "if cb:", "if False:", "chair"),
    ("pm_effective_band", "if not key or tier in skip_tiers:", "if not key:", "skip-tiers"),
    ("pm_effective_band", "skip_tiers = tuple(skip_tiers) + _MY_SKIP_TIERS", "pass", "mid-year"),
    ("_late_pin_raw", "return pin if pin else raw_band", "return raw_band", "late-pin"),
    ("_late_band_pin", "if row is None or not _late_pin_holds(db, cycle_id, subject_id, axis, row):", "if row is None:", "late-pin"),
    ("_rr_tier_bands", "if tier == \"super\" and not adj:", "if False:", "super-needs-row"),
    ("_rr_tier_bands", "if not ses or (tier != \"super\" and not locked_at):", "if not ses or (tier != \"super\" and not locked_at) or not db.execute(\"SELECT 1 FROM %s WHERE session_id=? AND subject_id=?\" % adj_t, (ses[\"id\"], subject[\"id\"])).fetchone():", "no-row-fallthrough"),
    ("final_result", "final = any(t in (\"bgceo\", \"group\", CHAIR_TIER, \"super\") for t in done)", "final = any(t in (\"super\",) for t in done)", "final-tier"),
    ("final_result", "or (not hod_has_role(db, subject[\"hod_id\"]) and bool(raw))", "", "mid-year"),
    ("final_result", "if not band or (kind == \"pot\" and not pot_band_places(eff)):", "if False:", "no-band"),
    ("talent_chain_pick", "if band:", "if band is not None:", "falsy"),
    ("talent_chain_pick", "return default, \"default\"", "return None, \"default\"", "default"),
    ("pot_default_band", "if subject_id not in defaults:", "if True:", "pot-default-new"),
    ("pot_default_band", "or POT_DEFAULT_BAND_NEW", "or POT_DEFAULT_BAND", "pot-default-new"),
    ("pot_default_band", "(getattr(defaults, \"pot\", None) or {}).get(subject_id) or ", "", "pot-default-set"),
    ("_pm_bu_names_map", "if sid is not None and held and sid not in held:", "if False:", "link-is-truth"),
    ("_pm_bu_names_map", "if sid is not None and held and sid not in held:", "if sid is not None and sid not in (held or {None}):", "no-evidence"),
    ("_pm_bu_names_map", "out[u[\"id\"]].add(\" \".join((r[\"kpi_name\"] or \"\").lower().split()))", "pass", "guest"),
    ("_pm_bu_library_rows", "WHERE active=1 AND bu_level=1", "WHERE bu_level=1", "active-bu-only"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class SliceB(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = slice_b.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(slice_b.derive(self.src, CASES), EXPECTED)
        self.assertEqual(slice_b.provenance(self.src), FIXTURE["provenance"])

    def test_every_case_is_tagged(self):
        for c in CASES:
            self.assertTrue(c.get("guards"), c["id"])

    def test_every_guard_is_falsified(self):
        tagged = {g for c in CASES for g in c["guards"]}
        caught = set()
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard):
                self.assertIn(guard, tagged)
                got = slice_b.derive(self.src, CASES, (name, old, new))
                moved = [c["id"] for c in CASES if guard in c["guards"] and got[c["id"]] != EXPECTED[c["id"]]]
                self.assertTrue(moved, "mutant on %s not caught by a %s case" % (name, guard))
                caught.add(guard)
        # every guard but the ones only order-tagged or descriptive has a mutant
        self.assertEqual(tagged - caught, {"order", "lm-raw", "chain-order", "raw-not-a-tier", "own-move", "own-entry",
                                           "pot-default", "no-key", "group", "by-name", "normalise", "cycle"})


if __name__ == "__main__":
    unittest.main()
