"""Mid-Year slice 3, the HOD's Department Review: the fixture re-derives exactly
from OneHR's own code, and every guard is falsified.

Run: python3 -m unittest discover -s scripts/onehr-parity/tests -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_3 as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    # who holds the review: a calibrator is no HOD
    ("_hod_review_holders", 'cache["_hrholders"] = ceo | cal', 'cache["_hrholders"] = ceo', "holders.cal"),
    ("_hod_review_holders", 'cache["_hrholders"] = ceo | cal', 'cache["_hrholders"] = cal', "holders.ceo"),
    ("hod_has_role", "bool(hod_id) and ", "", "hasrole.none"),
    ("_hod_ids_with_review", "if i and i not in held", "if i not in held", "withreview.falsy"),
    ("_hod_review_skip_sql", 'return " AND 0", []', 'return "", []', "skip"),
    # the departments still open under a BU CEO
    ("_hod_reviews_open", 'hods = [r for r in hods if r["hod_id"] in keep]', "hods = list(hods)", "open.calib"),
    ("_hod_reviews_open", "AND scope_key=? AND locked_at IS NOT NULL\"", "AND scope_key=?\"", "open.locked"),
    ("_hod_reviews_open", "f\"AND role!='admin' AND hod_id IS NOT NULL", "f\"AND hod_id IS NOT NULL", "open.admin"),
    ("_hod_reviews_open", 'tbl = "pm_calibration_sessions" if axis == "pm" else "calibration_sessions"', 'tbl = "pm_calibration_sessions"', "open.axis"),
    ("_hod_reviews_open", "if not (cycle_id and business_group and company):", "if not (business_group and company):", "open.args"),
    # each HOD's parts
    ("hod_review_axes", "if not (cyc and cycle_module_on(module, db)):", "if not cyc:", "axes.module"),
    ("hod_review_axes", "if scored is None or h in scored:", "if True:", "axes.scored"),
    ("hod_review_axes", "tier='hod' AND locked_at IS NOT NULL AND scope_key IN", "tier='hod' AND scope_key IN", "axes.locked"),
    ("hod_review_axes", "ids = _hod_ids_with_review(db, sorted({int(i) for i in hod_ids or [] if i}))", "ids = sorted({int(i) for i in hod_ids or [] if i})", "axes.calib"),
    ("hod_review_submitted", "for v in (axes or {}).values() if v is not None)", "for v in (axes or {}).values())", "submitted"),
    # closed: the HOD's own window and pass, then the locks above
    ("_hod_review_closed", "if msg:", "if False:", "closed.window"),
    ("_hod_review_closed", "scope=[str(int(hod_id))] if hod_id else None", "scope=None", "closed.scope"),
    ("_hod_review_closed", "None if skip_window else", "None if False else", "closed.skip"),
    ("_hod_review_closed", 'return hit["msg"] if hit else None', "return None", "closed.order"),
    ("_hod_higher_lock_info", "business_group='') AND locked_at IS NOT NULL\"", "business_group='')\"", "lock.buceo"),
    ("_hod_higher_lock_info", " OR business_group IS NULL OR business_group=''", "", "lock.bgnull"),
    ("_hod_higher_lock_info", "if key != co:", "if False:", "lock.calibrator"),
    ("_hod_higher_lock_info", "if not cycle_id:", "if False:", "lock.cycle"),
    ("_bg_closed", "hit = True", "hit = False", "lock.bgceo"),
    ("_bg_closed", "hit = bool(company) and db.execute(", "hit = False and db.execute(", "lock.tbunit"),
    ("_bg_closed", "hit = hit or bool(company) and _tb_round_unit_open(", "hit = hit or False and _tb_round_unit_open(", "lock.round"),
    ("_bg_closed", '("pm", "pot") if axis == "both" else (axis,)', '("pm", "pot")', "lock.axis"),
    ("_bg_lock_at", "SELECT MIN(locked_at) FROM talent_box_bu_locks", "SELECT MAX(locked_at) FROM talent_box_bu_locks", "lock.at"),
    # the remark
    ("_hod_remark_needed", '(new_band or "") != (came_in or "")', "True", "remark.needed"),
    ("_hod_remark_needed", 'tier == "hod" and ', "", "remark.tier"),
    ("_hod_remark_needed", 'not (justification or "").strip()', 'not (justification or "")', "remark.text"),
    ("_calib_remark_over", 'if tier in ("buceo", "bugrp"):', 'if tier in ("buceo",):', "over.buceo"),
    ("_calib_remark_over", "if len(t) > CALIB_REMARK_MAX_CHARS:", "if len(t) >= CALIB_REMARK_MAX_CHARS:", "over.chars"),
    ("_calib_remark_over", "if n > _REVIEW_REMARK_MAX_WORDS:", "if n >= _REVIEW_REMARK_MAX_WORDS:", "over.words"),
    ("_hod_keep_saved_remark", 'if (saved or "").strip() and _THIS_REMARK_RE.search(msg):', 'if (saved or "").strip():', "keep.re"),
    ("_hod_keep_saved_remark", 'if (saved or "").strip() and _THIS_REMARK_RE.search(msg):', "if _THIS_REMARK_RE.search(msg):", "keep.saved"),
    # saved once, and the late pass that reopens it
    ("_hod_saved_already", "is None:\n        return False", "is None:\n        return True", "saved.row"),
    ("_hod_saved_already", " AND COALESCE(gp_set,0)!=1", "", "saved.gp"),
    ("_hod_saved_already", "return not _hod_pass_reedit(db, axis, session_id)", "return True", "saved.pass"),
    ("_hod_pass_reedit", "WHERE id=? AND tier='hod'\"", "WHERE id=?\"", "pass.tier"),
    ("_hod_pass_reedit", 'scope=[str(s["scope_key"])]', "scope=None", "pass.scope"),
    ("_hod_pass_reedit", '"pm_hod" if axis == "pm" else "pot_hod"', '"pm_hod"', "pass.cell"),
    ("_hod_saved_msg", 'name or "them"', 'name or ""', "saved.msg"),
    ("_dept_review_reedit", "if not data or not data.get(\"review\") or", "if not data or", "reedit.review"),
    ("_dept_review_reedit", 'data.get("locked") or ', "", "reedit.locked"),
    ("_dept_review_reedit", ' or data.get("closed")', "", "reedit.closed"),
    ("_hod_reedit_pass", 'scope=[str(u["id"])]', "scope=None", "reedit.scope"),
    ("_hod_reedit_pass", '"pm_hod" if stage == "calibration" else "pot_hod"', '"pm_hod"', "reedit.stage"),
    # unassigned and the order
    ("_dept_review_unassigned", 'if not r.get("is_self") and ', "if ", "unassigned.self"),
    ("_dept_review_unassigned", ' and not r.get("super_override")', "", "unassigned.super"),
    ("_dept_review_unassigned", ' or (pot and not r.get("current_band"))', "", "unassigned.pot"),
    ("_dept_review_unassigned_msg", '" and %d more" % (len(names) - 5) if len(names) > 5 else ""', '""', "unassigned.msg5"),
    ("_dept_review_unassigned_msg", '"person" if n == 1 else "people"', '"people"', "unassigned.plural"),
    ("_pot_default_words", '" or ".join(b)', '" and ".join(b)', "unassigned.potwords"),
    ("_dept_review_rank", "if adjusted or not_theirs:", "if adjusted:", "rank"),
    ("_dept_review_rank", "return 0 if needs_band else 1", "return 1", "rank"),
    # complete, and after submit
    ("_dept_review_complete", ' or d.get("locked")', "", "complete.locked"),
    ("_dept_review_complete", ' or d.get("closed")', "", "complete.closed"),
    ("_dept_review_complete", ' or d.get("unassigned")', "", "complete.unassigned"),
    ("_dept_review_complete", "return bool(rows) and ", "return ", "complete.rows"),
    ("_dept_review_complete", ' and not r.get("is_self")', "", "complete.self"),
    ("_dept_review_after_submit", 'if not d.get("locked"):', "if False:", "after.notlocked"),
    ("_dept_review_after_submit", 'if other in live and not od.get("locked")', 'if not od.get("locked")', "after.live"),
    ("_dept_review_after_submit", 'and not od.get("locked") and not od.get("closed"):', 'and not od.get("closed"):', "after.otherlocked"),
    ("_dept_review_after_submit", ' and not od.get("closed"):', ":", "after.otherclosed"),
    ("_dept_review_after_submit", '"person" if n == 1 else "people"', '"people"', "after.plural"),
    # the Remarks box: the person guard and the save
    ("_dept_review_person", 'stage not in ("calibration", "calibration_pot") or ', "", "person.stage"),
    ("_dept_review_person", ' or _journey_view_tier(db, u) != "hod"', "", "person.tier"),
    ("_dept_review_person", "pid = int(want)", "pid = want", "person.int"),
    ("_dept_review_person", 'if r["id"] == pid', "if True", "person.mine"),
    ("_dept_review_save_remark", "if band not in order:", "if False:", "save.band"),
    ("_dept_review_save_remark", '"" if row.get("band_default") else ', "", "save.default"),
    ("_dept_review_save_remark", 'band = band.upper() if stage == "calibration" else band.capitalize()', "band = band", "save.case"),
    ("_dept_review_save_remark", "if not row:", "if False:", "save.notmine"),
    ("_dept_review_save_remark", "return (row, None) if not err else (None, err)", "return (row, None)", "save.err"),
    ("_dept_review_save_remark", 'if stage == "calibration":\n        _s, err', 'if True:\n        _s, err', "save.pot"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear3(unittest.TestCase):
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
            with self.subTest(name=name, guard=guard, old=old):
                self.assertIn(guard, tagged)
                got = mod.derive(self.src, DOC, (name, old, new))
                moved = [c["id"] for c in CASES if guard in c["guards"] and got[c["id"]] != EXPECTED[c["id"]]]
                self.assertTrue(moved, "mutant on %s not caught by a %s case" % (name, guard))
                caught.add(guard)
        self.assertEqual(tagged - caught, set())

    def test_no_rater_or_score_reaches_the_review_helpers(self):
        # the review helpers return sentences, ids and bands; never a total score
        for c in CASES:
            self.assertNotIn("score", json.dumps(EXPECTED[c["id"]]).lower(), c["id"])


if __name__ == "__main__":
    unittest.main()
