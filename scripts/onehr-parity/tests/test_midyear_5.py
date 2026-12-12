"""Mid-Year slice 5, competencies (self-assessment and the manager review): the fixture re-derives exactly from OneHR's own
code, and every guard is falsified.

Run: python3 -m unittest discover -s scripts/onehr-parity/tests -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_5 as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.

MUTANTS = (
    # who may answer
    ("tc_can_self_edit", 'assessment["status"] == "pending"', 'assessment["status"] != "reviewed"', "edit.pending"),
    ("tc_can_self_edit", "return assessment is None or", "return assessment is not None and", "edit.pending"),
    ("_tc_self_editable", 'not in ("submitted", "reviewed")', 'not in ("reviewed",)', "edit.demo"),
    ("_tc_self_editable", "if is_demo_account(u):", "if False:", "edit.demo"),   # caught by an unknown status only
    ("tc_added_open", "AND a.added_open=1 AND", "AND", "added.open"),
    ("tc_added_open", "AND ta.status='submitted'", "AND ta.status<>'reviewed'", "added.status"),
    # tc_added_open's `if not cid: return []` is an equivalent mutant here (cycle_id=0 / NULL matches no row); kept in TS.
    ("tc_added_open", "WHERE a.cycle_id=? AND a.subject_id=?", "WHERE ? IS NOT NULL AND a.subject_id=?", "added.cycle"),
    ("tc_row_open", 'any(r["id"] == assignment_id', 'any(r["id"] != assignment_id', "added.open"),
    # progress
    ("_tc_progress", '"SELECT COUNT(*) FROM tc_assignments WHERE cycle_id=? AND subject_id=?",',
     '"SELECT COUNT(*)+1 FROM tc_assignments WHERE cycle_id=? AND subject_id=?",', "progress.total"),
    ("_tc_progress", "AND sc.answer IS NOT NULL", "AND 1", "progress.done"),
    ("_tc_progress", '"JOIN tc_assignments a ON a.id = sc.assignment_id "\n        "WHERE sc.assessment_id=? AND a.cycle_id=? AND a.subject_id=? "',
     '"LEFT JOIN tc_assignments a ON a.id = sc.assignment_id "\n        "WHERE sc.assessment_id=? AND (a.cycle_id=? OR a.id IS NULL) AND (a.subject_id=? OR a.id IS NULL) "', "progress.orphan"),
    # score
    ("_tc_rows_score", "max_score += weight", 'max_score += weight if r["answer"] else 0', "score.max"),
    ("_tc_rows_score", "score += weight\n", "score += 1\n", "score.demo"),
    ("_tc_rows_score", '(r["manager_answer"] or r["answer"])', '(r["answer"] or r["manager_answer"])', "score.effective"),
    ("_tc_rows_score", 'score += pts.vn if r["is_future"] else pts.vc', "score += 0", "score.dev"),
    ("_tc_rows_score", "if answered == 0:\n        return None, max_score", "if False:\n        return None, max_score", "score.none"),
    ("tc_score", 'source = "none"', 'source = "self"', "score.behalf"),
    # rows
    ("_tc_rows", 'r["effective"] = r["manager_answer"] or r["answer"]', 'r["effective"] = r["answer"]', "rows.effective"),
    ("_tc_rows", 'r["manager_answer"] != r["answer"])', "True)", "rows.moderated"),
    ("_tc_rows", 'cat = r["skill_category"] or "Other"', 'cat = r["skill_category"]', "rows.groups"),
    ("_tc_rows", 'and own_view_before_release(db, viewer, cycle_id, "pot"))', ")", "rows.own"),
    ("_tc_rows", 'own_only = bool(viewer is not None and _row_get(viewer, "id") == subject_id',
     "own_only = bool(viewer is not None", "rows.own"),
    ("_tc_rows", 'r["manager_answer"], r["manager_remark"] = None, ""', 'r["manager_remark"] = ""', "rows.own"),
    # the person's answer writer
    ("_tc_tool_set_competency", 'return {"ok": True, "competency": row["title"],', 'return {"ok": True, "competency": "",', "set.ok"),
    ("_tc_tool_set_competency", "ans = _TC_ANSWER_MAP.get(", "ans = dict(yes='yes', no='no').get(", "set.map"),
    ("_tc_tool_set_competency", 'if ans not in ("yes", "no"):', "if False:", "set.answer"),
    ("_tc_tool_set_competency", '"WHERE a.id=? AND a.subject_id=? AND a.cycle_id=?", (aid, u["id"], cid)',
     '"WHERE a.id=? AND ? IS NOT NULL AND a.cycle_id=?", (aid, u["id"], cid)', "set.own"),
    ("_tc_tool_set_competency", 'return {"ok": False, "error": "need an assignment_id"}', "aid = 11", "set.id"),
    ("_tc_tool_set_competency", 'if _w:\n        return {"ok": False, "error": _w}', 'if False:\n        return {"ok": False, "error": _w}', "set.window"),
    ("_tc_tool_set_competency", 'if not _tc_self_editable(u, assessment) and not tc_row_open(db, u["id"], cid, _aid):',
     "if False:", "set.locked"),
    ("_tc_tool_set_competency", 'and not tc_row_open(db, u["id"], cid, _aid):', ":", "set.added"),
    ("_tc_tool_set_competency", "if note and _reply_is_stub(note, _COMPETENCY_NOTE_STUBS):", "if False:", "set.stub"),
    ("_reply_is_stub", "if len(t) < 6:", "if len(t) < 1:", "set.stub"),
    ("_tc_tool_set_competency", 'if _serr:\n        return {"ok": False, "error": _serr}', 'if False:\n        return {"ok": False, "error": _serr}', "set.screen"),
    ("_tc_tool_set_competency", "remark=COALESCE(excluded.remark, tc_scores.remark)", "remark=excluded.remark", "set.coalesce"),
    ("tc_get_or_create_assessment", "if row:\n        return row", "if True:\n        return row", "set.create"),
    # the remark
    ("_card_remark_text_error", "if n > _REVIEW_REMARK_MAX_WORDS:", "if n >= _REVIEW_REMARK_MAX_WORDS:", "remark.ceiling"),
    ("_card_remark_text_error", "n = len(text.split())", "n = len(text.split()) // 2", "remark.ceiling"),
    ("_card_remark_text_error", "if text and ai_draft.stored_text_refusal(text):", "if False:", "remark.screen"),
    ("_tc_write_overall_note", '((text or "").strip()[:2000] or None, assessment_id)', '((text or "")[:2000] or None, assessment_id)', "note.write"),
    ("_tc_write_overall_note", '((text or "").strip()[:2000] or None, assessment_id)', '((text or "").strip()[:2000], assessment_id)', "note.clear"),
    ("_tc_write_overall_note", '((text or "").strip()[:2000] or None, assessment_id)', '((text or "").strip() or None, assessment_id)', "note.cap"),
    # the context
    ("_tc_context", "if not assignments:\n        return None", "if False:\n        return None", "ctx.none"),
    ("_tc_context", "editable = _tc_self_editable(u, assessment)", "editable = True", "ctx.editable"),
    ("_tc_context", "added_only = bool(added)", "added_only = False", "ctx.added"),
    # the remark gate
    ("_tc_remark_gate", 'if ctx is None or not ctx["rows"]:', "if False:", "gate.none"),
    ("_tc_remark_gate", 'return {"required": True, "written"', 'return {"required": False, "written"', "gate.required"),
    ("_tc_remark_gate", '"written": bool(_competency_overall_note(db, u).strip())', '"written": bool(_competency_overall_note(db, u))', "gate.written"),
    ("_tc_remark_gate", '"all_developing": all(a_ == "no" for a_ in answers)}', '"all_developing": False}', "gate.alldev"),
    ("_tc_remark_gate", '"all_answered": all(a_ in ("yes", "no") for a_ in answers),\n            "all_developing"',
     '"all_answered": True,\n            "all_developing"', "gate.answered"),
    ("_tc_remark_gate", 'if ctx["added_only"]:', "if False:", "gate.added"),
    # the submit
    ("_tc_submit", "db.execute(\"UPDATE tc_assessments SET status='submitted', \"", "db.execute(\"UPDATE tc_assessments SET status='pending', \"", "submit.ok"),
    ("_tc_do_submit", 'if rg["required"] and not rg["written"]:', "if False:", "submit.remark"),
    ("_tc_submit", "if not total or done < total:", "if not total:", "submit.complete"),
    ("_tc_do_submit", 'if not tc_assignments_for(db, cid, u["id"]):', "if False:", "submit.nothing"),
    ("_tc_submit", '_w = window_closed(db, "tc_self")', "_w = None", "submit.window"),
    ("_tc_do_submit", "if _mo:\n        return False, _mo", "if False:\n        return False, _mo", "submit.module"),
    ("_tc_submit", 'return False, "Your technical competency assessment has already been submitted."', "return True, None", "submit.again"),
    ("_tc_submit_added", "SET added_open=0 WHERE", "SET added_open=1 WHERE", "submit.added"),
    ("_tc_submit_added", "if blank:\n", "if False:\n", "submit.addedblank"),
    ("_tc_submit_added", '"y" if len(rows) == 1 else "ies"', '"ies"', "submit.addedblank"),
    # the line manager's call on one competency
    ("_tc_override_one", '"answer": (TC_ANSWER_LABELS.get(answer) if answer else None)}', '"answer": answer}', "ovr.ok"),
    ("_tc_override_one", "manager_answer=COALESCE(excluded.manager_answer, tc_scores.manager_answer)", "manager_answer=excluded.manager_answer", "ovr.coalesce"),
    ("_tc_override_one", 'if answer is not None and answer not in ("yes", "no"):', "if False:", "ovr.answer"),
    ("_tc_override_one", 'if not any(r["id"] == subject_id for r in _tc_reports_for(db, u["id"], cid)):', "if False:", "ovr.report"),
    ("_tc_override_one", 'if not _report_takes_part(db, subject_id, "competency"):', "if False:", "ovr.out"),
    ("_tc_override_one", '_w = window_closed(db, "tc_approve", subject_id=subject_id)', "_w = None", "ovr.window"),
    ("_tc_override_one", '"lm.behalf" if behalf else "lm.competency"', '"lm.behalf" if behalf else "lm.x"', "ovr.ability"),
    ("_tc_override_one", 'if assessment["status"] != "submitted" and not behalf:', "if False:", "ovr.status"),
    ("_tc_override_one", '"WHERE a.id=? AND a.subject_id=? AND a.cycle_id=?", (aid, subject_id, cid)',
     '"WHERE a.id=? AND ? IS NOT NULL AND a.cycle_id=?", (aid, subject_id, cid)', "ovr.row"),
    ("_tc_override_one", "if _serr:", "if False:", "ovr.screen"),
    ("_tc_override_one", "and not behalf:", "and not False:", "ovr.behalf"),
    ("_tc_override_one", '"lm.behalf" if behalf else "lm.competency"', '"lm.competency" if behalf else "lm.competency"', "ovr.behalfability"),
    # on their behalf
    ("_tc_behalf_state", 'return leader_ability_off(db, u, "lm.behalf")', 'return "x"', "bs.open"),
    ("_tc_behalf_state", 'if status in ("submitted", "reviewed"):', 'if status in ("submitted",):', "bs.submitted"),
    ("_tc_behalf_state", 'if not _behalf_part_closed(db, "tc_self", cid, subject_id):', "if False:", "bs.closed"),
    ("_tc_behalf_state", "if w:\n        return w", "if False:\n        return w", "bs.window"),
    ("_tc_behalf_state", "return \"They aren't someone whose competency you review.\"", "pass", "bs.report"),
    ("_tc_behalf_state", 'return _report_part_refusal("competency")', "pass", "bs.out"),
    ("_tc_behalf_state", 'return leader_ability_off(db, u, "lm.behalf")', "return None", "bs.ability"),
    ("_tc_behalf_state", "if status is None:", "if True:", "bs.given"),
    # the lock
    ("_tc_approve_assessment", "\"UPDATE tc_assessments SET status='reviewed', reviewed_at=datetime('now'), \"",
     "\"UPDATE tc_assessments SET status='submitted', reviewed_at=datetime('now'), \"", "apv.ok"),
    ("_tc_approve_assessment", 'blank = [r for r in rows if not r["effective"]]', 'blank = [r for r in rows if not r["answer"]]', "apv.effective"),
    ("_tc_approve_assessment", "if blank:\n", "if False:\n", "apv.complete"),
    ("_tc_approve_assessment", 'if assessment["status"] != "submitted":', "if False:", "apv.status"),
    ("_tc_approve_assessment", "if open_:", "if False:", "apv.added"),
    ("_tc_approve_assessment", '"a competency" if len(open_) == 1 else "%d competencies" % len(open_)', '"a competency"', "apv.added"),
    ("_tc_approve_assessment", "if req and not", "if False and not", "apv.remark"),
    ("_tc_approve_assessment", '_w = window_closed(db, "tc_approve", subject_id=subject_id)', "_w = None", "apv.window"),
    ("_tc_approve_assessment", '"lm.behalf" if behalf else "lm.competency"', '"lm.behalf" if behalf else "lm.x"', "apv.ability"),
    ("_tc_approve_assessment", 'if not _report_takes_part(db, subject_id, "competency"):', "if False:", "apv.out"),
    ("_tc_approve_assessment", 'if not any(r["id"] == subject_id for r in _tc_reports_for(db, u["id"], cid)):', "if False:", "apv.report"),
    ("_tc_behalf_approve", "reviewed_by=?, on_behalf=1 ", "reviewed_by=?, on_behalf=0 ", "apv.behalf"),
    ("_tc_behalf_approve", 'blank = [r for r in rows if r.get("manager_answer") not in ("yes", "no")]',
     'blank = [r for r in rows if not r.get("effective")]', "apv.behalfblank"),
    ("_tc_behalf_approve", "if not rows or blank:", "if blank:", "apv.behalfblank"),
    ("_tc_behalf_approve", 'if not (_row_get(rem, "manager_overall_remark") or "").strip():', "if False:", "apv.behalfremark"),
    # the manager's remark
    ("_tc_manager_remark_write", 'return {"ok": True, "words": n}, None', 'return {"ok": True, "words": 0}, None', "mr.ok"),
    ("_tc_manager_remark_write", "if n > _REVIEW_REMARK_MAX_WORDS:", "if n > _REVIEW_REMARK_MAX_WORDS + 1:", "mr.ceiling"),
    ("_tc_manager_remark_write", '(remark or None, a["id"])', '(remark, a["id"])', "mr.clear"),
    ("_tc_manager_remark_write", 'if remark and ai_draft.stored_text_refusal(remark, "manager"):', "if False:", "mr.screen"),
    ("_tc_manager_remark_write", 'if not a or (a["status"] != "submitted" and not behalf):', "if not a:", "mr.status"),
    ("_tc_manager_remark_write", "a = tc_get_or_create_assessment(db, cid, subject_id) if behalf else", "a = None if behalf else", "mr.behalf"),
    ("_tc_manager_remark_write", '_w = window_closed(db, "tc_approve", subject_id=subject_id)', "_w = None", "mr.window"),
    ("_tc_manager_remark_write", '"lm.behalf" if behalf else "lm.competency"', '"lm.behalf" if behalf else "lm.x"', "mr.ability"),
    ("_tc_manager_remark_write", 'if not _report_takes_part(db, subject_id, "competency"):', "if False:", "mr.out"),
    ("_tc_manager_remark_write", 'if not any(r["id"] == subject_id for r in _tc_reports_for(db, u["id"], cid)):', "if False:", "mr.report"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear5(unittest.TestCase):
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

    def test_remark_ceiling_refuses_never_trims(self):
        # over 300 words is refused by both writers, and nothing is stored
        self.assertEqual(EXPECTED["remark-301"][0], "too_long")
        self.assertIsNone(EXPECTED["remark-300"])
        self.assertEqual(EXPECTED["mr-301"]["err"]["reason"], "too_long")
        self.assertIsNone(EXPECTED["mr-301"]["state"]["assessments"][0][5])


if __name__ == "__main__":
    unittest.main()
