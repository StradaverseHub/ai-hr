"""Mid-Year slice 2, the line manager's assessment, on behalf, and the moderation chain: the fixture re-derives exactly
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

import slice_midyear_2 as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    # nobody sets their own band; a part's refusal words
    ("_calib_self_msg", 'if tier == "hod":', "if False:", "calib.self"),
    ("_report_part_refusal", '_REPORT_PART_WORDS.get(module, "This part")', '"This part"', "part.words"),
    # the Executive Chairman's rule
    ("_pm_chair_unmod_id", "if not chair_on():", "if False:", "chair.on"),
    ("_pm_chair_unmod_id", 'not st["ticks"]["moderate"]', "True", "chair.tick"),
    ("_pm_chair_unmod_id", "except RuntimeError:", "except KeyError:", "chair.raises"),
    ("_pm_chair_unmoderated", " and subject_id != cid", "", "chair.self"),
    ("_pm_chair_delegate_barred", '_chair_state(db)["delegate"] == uid', "True", "chair.delegate"),
    ("_pm_mod_ability", 'r["manager_id"] == u["id"]', "False", "ability.lm"),
    # the chain
    ("pm_next_approver", "return chain[acted]", "return chain[0]", "chain.next"),
    ("_pm_line_actionable_by", 't["next_approver"]["approver_id"] == me_id', "True", "chain.actionable"),
    ("_pm_line_actionable_by", '(bool(t["result"]) or bool(t.get("on_behalf")))', 'bool(t["result"])', "chain.on_behalf"),
    ("_pm_approver_done", "and acted and not any", "and not any", "chain.done"),
    ("attach_pm_chains", "len(acted) >= len(chain)", "len(acted) > len(chain)", "chain.locked"),
    ("attach_pm_chains", "bool(chain) and ", "", "chain.empty"),
    ("attach_pm_chains", 't["result"]["admin_filled"])', "False)", "chain.admin_filled"),
    ("attach_pm_chains", 'if row["draft"] and not include_drafts:', "if False:", "chain.draft"),
    ("attach_pm_chains", 'if _row_get(row, "removed_at"):', "if False:", "chain.removed"),
    ("pm_period_locked_for", "return False", "return True", "chain.period"),
    ("pm_period_locked_for", 'return all(t["locked"] for t in targets)', 'return any(t["locked"] for t in targets)', "chain.period"),
    ("_pm_team_mine", 'c["approver_id"] == u["id"]', "True", "chain.mine"),
    ("pm_effective_value", 'if last["action"] == "adjust"', "if False", "chain.value"),
    # one moderation (_pm_moderate_commit)
    ("_pm_moderate_commit", 'action, adjusted_value = "adjust", value', 'action, adjusted_value = "confirm", value', "mod.value"),
    ("_pm_moderate_commit", "if _w:", "if False:", "mod.window"),
    ("_pm_moderate_commit", "if _lo:", "if False:", "mod.ability"),
    ("_pm_mod_refusal", "return _PM_CHAIR_UNMOD_WHY", "return None", "mod.chair"),
    ("_pm_moderate_commit", "if not target:", "if False:", "mod.found"),
    ("_pm_moderate_commit", 'if not _report_takes_part(db, target["subject_id"], "pm"):', "if False:", "mod.part"),
    ("_pm_moderate_commit", 'if not _pm_line_actionable_by(target, u["id"]):', "if False:", "mod.actionable"),
    ("_pm_moderate_commit", "if value is None or not math.isfinite(value):", "if not math.isfinite(value or 0):", "mod.number"),
    ("_pm_moderate_commit", "if value is None or not math.isfinite(value):", "if value is None:", "mod.finite"),
    ("_pm_moderate_commit", "_rl = _rating_line_error(target, value)", "_rl = None", "mod.rating"),
    ("_pm_moderate_commit", "_rl = _rating_line_error(target, adjusted_value)", "_rl = None", "mod.rating_draft"),
    ("_pm_moderate_commit", 'adjusted_value = existing["adjusted_value"] if existing else None', "adjusted_value = None", "mod.draft"),
    ("_pm_moderate_commit", "if _serr:", "if False:", "mod.screen"),
    ("_pm_moderate_commit", "if missing:", "if False:", "mod.remark"),
    ("_pm_remark_missing", "and not _pm_manager_has_remark(db, u, cycle_id, subject_id)", "", "mod.remark"),
    ("_pm_remark_applies", 'r["manager_id"] == u["id"]', "True", "mod.remark"),
    ("_pm_manager_has_remark", "AND TRIM(COALESCE(remark,''))<>''", "", "mod.remark"),
    ("_pm_remark_missing", "sb != mb", "True", "mod.remark"),
    # the line manager's overall remark (_pm_manager_remark_write)
    ("_pm_manager_remark_write", "elif remark:", "elif True:", "rem.write"),
    ("_pm_manager_remark_write", "if _w:", "if False:", "rem.window"),
    ("_pm_manager_remark_write", "if _lo:", "if False:", "rem.ability"),
    ("_pm_manager_remark_write", 'if not _report_takes_part(db, subject_id, "pm"):', "if False:", "rem.part"),
    ("_pm_manager_remark_write", "if not mine:", "if False:", "rem.mine"),
    ("_pm_manager_remark_write", 'if all(t["locked"] for t in mine):', "if False:", "rem.locked"),
    ("_pm_manager_remark_write", "if _pm_approver_done(u, mine):", "if False:", "rem.done"),
    ("_pm_manager_remark_write", "if n > _REVIEW_REMARK_MAX_WORDS:", "if n > _REVIEW_REMARK_MAX_WORDS + 1:", "rem.words"),
    ("_pm_manager_remark_write", 'if remark and ai_draft.stored_text_refusal(remark, "manager"):', "if False:", "rem.screen"),
    # on behalf: the gate (_pm_behalf_state, _behalf_part_closed, _pm_behalf_lines)
    ("_pm_behalf_state", "return lines, lo", "return [], lo", "beh.state"),
    ("_pm_behalf_state", "if not period:", "if False:", "beh.period"),
    ("_pm_behalf_state", 'if not _report_takes_part(db, subject_id, "pm"):', "if False:", "beh.part"),
    ("_pm_behalf_state", "if _pm_chair_unmod_subject(db, subject_id):", "if False:", "beh.chair"),
    ("_pm_behalf_state", "if subject_id in kpis_bu_only_ids(", "if False and subject_id in kpis_bu_only_ids(", "beh.bu_only"),
    ("_pm_behalf_state", "not in bu]", "not in set()]", "beh.bu_name"),
    ("_pm_behalf_state", "AND status='approved'", "AND 1=1", "beh.status"),
    ("_pm_behalf_state", 'if not lines or pm_review_locked(db, subject_id, period["id"]):', "if not lines:", "beh.nothing"),
    ("_pm_behalf_lines", 't["next_approver"]["approver_id"] == u["id"]', "True", "beh.nothing"),
    ("_pm_behalf_state", 'if not _behalf_part_closed(db, "pm_results", period["id"], subject_id):', "if False:", "beh.part_closed"),
    ("_behalf_part_closed", "if _late_held_rows(db, subject_id, cell, cycle_id, subject_id):", "if False:", "beh.part_closed"),
    ("_behalf_part_closed", "AND closed_at IS NULL ", "", "beh.part_closed"),
    ("_behalf_part_closed", "AND (until_at IS NULL OR until_at > datetime('now')) ", "", "beh.part_closed"),
    ("_behalf_part_closed", 'window_state(db, cell, cycle_id) != "closed"', "False", "beh.part_closed"),
    ("_pm_behalf_state", "if w:", "if False:", "beh.window"),
    ("_pm_behalf_ability", 'return "lm.behalf" if', 'return "mx.behalf" if', "beh.ability"),
    # on behalf: a draft figure and the confirm
    ("_pm_behalf_draft", "if value is None:", "if False:", "beh.figure"),
    ("_pm_behalf_draft", "_rl = _rating_line_error(t, value)", "_rl = None", "beh.rating"),
    ("_pm_behalf_commit", '_rl = _rating_line_error(t, drafts.get(t["id"]))', "_rl = None", "beh.rating"),
    ("_pm_behalf_draft", "if not t:", "if False:", "beh.mine"),
    ("_pm_behalf_draft", "if why:", "if False:", "beh.closed"),
    ("_pm_behalf_commit", "if why:", "if False:", "beh.closed"),
    ("_pm_behalf_commit", '"n": len(lines)', '"n": 0', "beh.commit"),
    ("_pm_behalf_commit", "acted_by, on_behalf) VALUES (?,?,'adjust',NULL,?,NULL,?,1)",
     "acted_by, on_behalf) VALUES (?,?,'adjust',NULL,?,NULL,?,0)", "beh.on_behalf"),
    ("_pm_behalf_commit", "if missing:", "if False:", "beh.incomplete"),
    ("_pm_behalf_commit", 'if not (mr and (mr["remark"] or "").strip()):', "if not mr:", "beh.remark"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear2(unittest.TestCase):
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

    def test_no_total_score_in_a_moderation(self):
        banned = {"score", "total", "totalScore", "self_score", "mine_preview", "self_preview"}
        for c in CASES:
            if c["kind"] in ("moderate", "behalfCommit"):
                exp = EXPECTED[c["id"]]
                res = exp.get("result") if isinstance(exp, dict) else None
                self.assertFalse(banned & set(exp if isinstance(exp, dict) else {}), c["id"])
                self.assertFalse(banned & set(res if isinstance(res, dict) else {}), c["id"])


if __name__ == "__main__":
    unittest.main()
