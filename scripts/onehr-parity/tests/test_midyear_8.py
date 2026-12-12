"""Mid-Year slice 8, the KPI targets import (four steps: File, Quality, Changes, final preview and Apply): the fixture
re-derives exactly from OneHR's own code, and every guard is falsified by a mutant of that code.

Run: python3 -m unittest scripts/onehr-parity/tests/test_midyear_8.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_8 as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def setUpModule():
    mod.slice_a.require_python_pin("test_midyear_8")

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    # the quality step
    ("_imp_quality", 'max(0, rows - len(bad | flagged)', 'max(0, rows - len(bad)', "look-skips"),
    ("_imp_quality", 'if g["key"] not in spec.get("look_skips", ())', 'if True', "look-skips"),
    ("_imp_quality", 'sum(1 for e in ctx["errors"] if not e.get("row"))', '0', "clean"),
    ("_imp_quality", '"n_fix": len(ctx["errors"])', '"n_fix": len(bad)', "clean"),
    ("_imp_quality", '"n_look": sum(g["n"] for g in look_l)', '"n_look": len(look_l)', "n_look"),
    ("_imp_quality", 'key=lambda x: (-x["n"], x["kind"]))', 'key=lambda x: (x["n"], x["kind"]))', "fix-sort"),
    ("_imp_quality", 'one if len(look.get(k) or ()) == 1 else many', 'one', "look-what"),
    ("_imp_quality", '"rows": sorted({r for r in v if r})', '"rows": sorted(v)', "fix-sort"),
    ("_imp_quality", '(f.get("eid"), f["detail"])', '(f.get("eid"),)', "look-what"),
    ("_imp_err_kind", 'return "Other"', 'return "Fix"', "errKind"),
    ("_imp_err_kind", 're.search(pat, why, re.I)', 're.search(pat, why)', "errKind"),
    ("_kti_err_kind", 'if "Weightage" in v:', 'if False:', "ktiErrKind"),
    # items and answers
    ("_imp_items", 'if g.get("info"):', 'if False:', "info-skip"),
    ("_imp_items", 'it.setdefault("fid", "d_" + hashlib.sha1(it["key"].encode()).hexdigest()[:10])', 'it.setdefault("fid", "d_" + hashlib.sha1(it["key"].encode()).hexdigest()[:9])', "fid"),
    ("_imp_items", 'it.setdefault("options", g["options"])', 'pass', "options-default"),
    ("_imp_undecided", '(decisions.get(it["key"]) or it.get("default"))', 'decisions.get(it["key"])', "undecided-default"),
    ("_imp_undecided", 'not in {o for o, _l in it["options"]}', 'is None', "undecided-option"),
    # reasons
    ("_imp_reason_hits", 'if rs.get("for"):', 'if False:', "reason-hit-for"),
    ("_imp_reason_hits", 'rs.get("only", {it["key"]})', '{it["key"]}', "reason-hit-only"),
    ("_imp_reason_hits", 'decisions.get(it["key"]) == rs["needs"]', 'True', "reason-hit-needs"),
    ("_imp_reason_text_issue", 'if len(txt) > mx:', 'if len(txt) >= mx:', "reason-max"),
    ("_imp_reason_text_issue", 'if not txt:\n        return missing', 'if not txt:\n        return None', "reason-missing"),
    ("_imp_reason_text_issue", 'if ai_draft.stored_text_refusal(txt, "manager"):', 'if False:', "reason-refusal"),
    ("_imp_reason_text_issue", 'txt = (txt or "").strip()', 'txt = txt or ""', "reasonText"),
    ("_imp_reason_issue", 'if not rs or not _imp_reason_hits(rs, g, decisions):', 'if not rs:', "reason-hit-needs"),
    ("_imp_reason_issue", 'decisions.get(rs["key"])', 'decisions.get("zz")', "reason-ok"),
    ("_imp_steps_only", 'flash(IMP_STEPS_ONLY_MSG, "error")', 'pass', "steps-only"),
    # the shared POST machine
    ("_imp_post", 'if q["n_look"] and request.form.get("ack") != "1":', 'if False:', "quality-ack"),
    ("_imp_post", 'if meta.get("quality") != q["fingerprint"]:', 'if False:', "fp-mismatch"),
    ("_imp_post", 'if ctx["errors"]:', 'if False:', "ctx-errors"),
    ("_imp_post", 'if not got:', 'if False:', "expired"),
    ("_imp_post", 'if not _imp_answers(spec, me):\n                flash("The super admin answers these: ask them to import this file.", "error")\n                return here("changes")\n            for it in items:',
     'for it in items:', "non-answerer"),
    ("_imp_post", 'if val in {o for o, _l in it["options"]}:', 'if val:', "decide-store"),
    ("_imp_post", 'if left:\n            flash("Answer each one', 'if False:\n            flash("Answer each one', "to-apply-left"),
    ("_imp_post", 'if why:\n            flash(why, "error")\n            return here("changes")', 'if False:\n            flash(why, "error")\n            return here("changes")', "reason-gate"),
    ("_imp_post", '_imp_meta_set(kind, token, changes=_imp_fp(ch["fp"]))', 'pass', "changes-fp"),
    ("_imp_post", 'if meta.get("changes") != _imp_fp(ch["fp"]) or _imp_undecided(ch, decisions) or _imp_reason_issue(ch, decisions):',
     'if _imp_undecided(ch, decisions) or _imp_reason_issue(ch, decisions):', "apply-recheck"),
    ("_imp_post", 'if not backup:', 'if False:', "backup-gate"),
    ("_imp_post", 'except ValueError as e:   # refused part way: none of it is kept\n            db.rollback()', 'except ValueError as e:\n            pass', "apply-rollback"),
    ("_imp_post", 'txt = " ".join(request.form.get(rs["fid"], "").split())', 'txt = request.form.get(rs["fid"], "")', "reason-tidy"),
    ("_imp_post", '_imp_unstage(kind, token)', 'pass', "apply-ok"),
    ("_imp_post", 'if items and not _imp_answers(spec, me):\n            flash("The super admin answers these: ask them to import this file.", "error")\n            return here("changes")\n        backup',
     'backup', "answerer-spec"),
    # the KPI targets import's own POST machine
    ("_kti_post_step", 'if not is_super(me):\n                flash("The super admin decides whether these lines join their unit\'s BU KPI: ask them to import "\n                      "this file.", "error")\n                return here("changes")',
     'pass', "non-super"),
    ("_kti_post_step", 'if any(i["status"] == "decide" for i in m["items"]) and not is_super(me):', 'if False:', "non-super"),
    ("_kti_post_step", '_redo_flush(db, me["id"])', 'pass', "redo-flush"),
    ("_kti_post_step", 'if q["n_look"] and request.form.get("ack") != "1":', 'if False:', "quality-ack"),
    ("_kti_post_step", 'if meta.get("quality") != q["fingerprint"]:', 'if False:', "fp-mismatch"),
    ("_kti_post_step", 'if meta.get("changes") != _kti_changes_fp(chk, m) or _kti_undecided(m, decisions):', 'if _kti_undecided(m, decisions):', "apply-recheck"),
    ("_kti_post_step", 'if not backup:', 'if False:', "backup-gate"),
    ("_kti_post_step", 'if v is not None and _kti_choice(i, v) is not None:', 'if v is not None:', "decide-store"),
    ("_kti_post_step", 'if v and v in {t["id"] for t in g["targets"]}:', 'if v:', "target-pick"),
    ("_kti_post_step", 'if left:\n            flash("Decide every line', 'if False:\n            flash("Decide every line', "to-apply-left"),
    ("_kti_post_step", 'weights_off=sum(1 for p in after if p["weight_off"])', 'weights_off=0', "result"),
    ("_kti_post_step", 'if chk["errors"]:', 'if False:', "ctx-errors"),
    ("_kti_post_step", 'if not got:', 'if False:', "expired"),
    # KPI helpers
    ("_kti_changes_fp", 'o["disabled"]', 'False', "changes-fp"),
    ("_kti_changes_fp", 'i["why"]', '0', "changes-fp"),
    ("_kti_changes_fp", '(t["id"], t["n"])', '(t["id"],)', "changes-fp"),
    ("_kti_choice", 'and not o["disabled"]', '', "choice-disabled"),
    ("_kti_choice", 'if v == "own":', 'if False:', "choice"),
    ("_kti_new_plan", 'sorted(plan.values(), key=lambda g: ((g["unit"] or "").lower(), (g["kpi"] or "").lower()))',
     'list(plan.values())', "new-plan-sort"),
    ("_kti_new_plan", 'by_id.get(pick) or by_id.get(pg["default"])', 'by_id.get(pg["default"])', "new-plan-tie"),
    ("_kti_new_plan", 'pg["holders" if it["unit_co"] == g["co"] else "guests"]', 'pg["holders"]', "new-plan"),
    ("_kti_new_plan", 'if g is None:', 'if False:', "new-plan"),
    ("_kti_undecided", 'if i["status"] == "decide" and', 'if', "kti-undecided"),
    ("_kti_undecided", 'if g["target"] is None', 'if False', "undecided-target"),
    ("_kti_old_approver_cols", 'and _pick(rec, k)', '', "old-approver"),
    ("_kti_old_approver_cols", '( employee id)?', '', "old-approver"),
    ("_kti_sig_id", 'hashlib.sha1', 'hashlib.md5', "sig-id"),
    ("_kti_sig_id", '[:8]', '[:7]', "sig-id"),
    ("_kti_lib_row", 'x["company"] or "*") != co', 'x["company"] or "*") == co', "lib-row"),
    ("_kti_lib_row", 'if not any(x["bu_level"] for x in rows):\n        return None, False', 'if not rows:\n        return None, False', "lib-row"),
    ("_kti_lib_row", 'here.sort(key=lambda x: x["id"])', 'here.sort(key=lambda x: -x["id"])', "lib-row"),
    # the check
    ("_kti_check", 'if not can_access(me, subject["business_group"], subject["company"]):', 'if False:', "outside"),
    ("_kti_check", 'if not is_participant(db, subject, period):', 'if False:', "not-part"),
    ("_kti_check", 'if setup_released_at(db, subject["id"], period["id"], "pm"):', 'if False:', "released"),
    ("_kti_check", 'if not cfg:', 'if False:', "no-scoring"),
    ("_kti_check", 'if verr:', 'if False:', "values-err"),
    ("_kti_check", 'if merr:', 'if False:', "mm-err"),
    ("_kti_check", 'if not eid:\n            err(row_n, "", "No Employee ID"', 'if False:\n            err(row_n, "", "No Employee ID"', "no-eid"),
    ("_kti_check", 'if eid.upper().startswith("EXAMPLE-"):', 'if False:', "example-row"),
    ("_kti_check", 'if file_cycle and file_cycle !=', 'if False and file_cycle !=', "cycle"),
    ("_kti_check", 'if not kpi_name:\n            err(', 'if False:\n            err(', "no-name"),
    ("_kti_check", 'if seen_keys[key_] == eid:', 'if True:', "dup-linked"),
    ("_kti_check", 'if key_ in seen_keys:', 'if False:', "dup"),
    ("_kti_check", 'if not subject:\n            err(', 'if False:\n            err(', "unknown"),
    ("_kti_check", 'if via_link:', 'if False:', "linked"),
    ("_kti_check", 'if not eid and not kpi_name:\n            continue', 'if False:\n            continue', "blank-line"),
    ("_kti_check", 'blank_rows += 1', 'pass', "blank-row"),
    ("_kti_check", 'if got and got[0]["role"] != "admin" else', 'if got else', "unknown"),
)


def mutation(name, old, new):
    return (name, old, new)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear8(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(json.loads(json.dumps(mod.derive(self.src, json.loads(json.dumps(DOC))), default=str)), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_every_case_is_tagged(self):
        for c in CASES:
            self.assertTrue(c.get("guards"), c["id"])

    def test_every_mutant_is_caught(self):
        tagged = {g for c in CASES for g in c["guards"]}
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard, old=old[:50]):
                self.assertIn(guard, tagged)
                got = json.loads(json.dumps(mod.derive(self.src, json.loads(json.dumps(DOC)), mutation(name, old, new)), default=str))
                moved = [c["id"] for c in CASES if guard in c["guards"] and got[c["id"]] != EXPECTED[c["id"]]]
                self.assertTrue(moved, "mutant on %s not caught by a %s case" % (name, guard))

    def test_known_quirks(self):
        # _imp_undecided honours an item default; _kti_undecided never does: both kept as OneHR has them
        tagged = {g for c in CASES for g in c["guards"]}
        self.assertIn("undecided-default", tagged)
        self.assertIn("kti-undecided", tagged)


if __name__ == "__main__":
    unittest.main()
