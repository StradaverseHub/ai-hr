"""Mid-Year slice 7b, Help quick answers: the fixture re-derives exactly from OneHR's own code, and every guard is falsified.

Run: python3 -m unittest discover -s scripts/onehr-parity/tests -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_7b as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
TABLES = mod.tables_of(json.load(open(mod.SOURCE_PATH)))
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, guard, a case that must change). `old` occurs exactly once in its definition.
MUTANTS = (
    ("_help_items", "if not notes_on:\n                continue", "pass", "ready_note gate", "rj_dept_ready_off"),
    ("_help_items", "len(out) < HELP_LIST_MAX", "True", "list cap", "admin_person_super"),
    ("_help_items", "if k.startswith(\"s27_\"):", "if False:", "2027 mail words", "dash_s27_mailoff"),
    ("help_answers", "_it = _it[:HELP_LIST_MAX - 2] + _it[-1:]", "_it = _it[:HELP_LIST_MAX - 1]", "chat history when full", "dash_chat_history_full"),
    ("help_answers", "if n[\"closes\"] or n[\"kind\"] == \"fix\":", "if n[\"closes\"]:", "notice fix counts as closing", "dash_notice_fix"),
    ("help_answers", "if n[\"closes\"] or n[\"kind\"] == \"fix\":", "if False:", "notice closes", "dash_notice_closes"),
    ("help_answers", "    except sqlite3.Error:\n        pass\n    # Quick start", "    except sqlite3.Error:\n        raise\n    # Quick start", "round 2 read swallowed", "rj_bg_round2_err"),
    ("help_answers", "(view or \"mine\") == \"bg\" and u[\"bgceo_bg\"]:\n        q_, a_ = HELP_QA[\"bg_offcurve\"]", "(view or \"mine\") == \"bg\":\n        q_, a_ = HELP_QA[\"bg_offcurve\"]", "off-curve needs a seat", "rj_bg_cal"),
    ("help_answers", "(\"team\", \"dept\", \"bu\", \"bg\"):", "(\"team\",):", "quick start views", "rj_dept_quick"),
    ("help_answers", "stage == \"account\" and pm_added_open_lines", "pm_added_open_lines", "added KPI only at account", "rj_kpi_added_checkin"),
    ("help_answers", "stage == \"competency\" and tc_added_open", "tc_added_open", "added competency only at competency", "rj_tc_added_feedback"),
    ("help_answers", "_drop = max((j for j in range(len(_it) - 1) if _it[j].get(\"key\") != \"chat_history\"), default=None)", "_drop = len(_it) - 2", "history drawer spares chat history", "dash_chat_history_full"),
    ("_help_oneway_first", "if _s27_is_done(db, u[\"id\"], cyc[\"id\"]):", "if False:", "done 2027 report card", "oneway_done_first"),
    ("_help_oneway_first", "if _review_manages(db, u):", "if True:", "manager's way", "dash_s27_notpart"),
    ("_help_oneway_first", "if plan_checkins_ended(db) and ", "if ", "plan ref needs ended check-ins", "oneway_plan_years_not_ended"),
    ("_help_oneway_first", " and any(y[\"status\"] for y in _plan_years(db, u))", "", "plan ref needs a year", "oneway_plan_ended_noyears"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear7b(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, TABLES, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_every_guard_is_falsified(self):
        for name, old, new, guard, case in MUTANTS:
            with self.subTest(guard=guard):
                self.assertEqual(self.src["app"][name][1].count(old), 1, "old text must occur once in " + name)
                got = mod.derive(self.src, TABLES, DOC, (name, old, new))
                self.assertNotEqual(got[case], EXPECTED[case], "mutant '%s' not caught by %s" % (guard, case))

    def test_no_total_score_in_an_answer(self):
        for cid, exp in EXPECTED.items():
            self.assertNotIn("totalScore", json.dumps(exp), cid)


if __name__ == "__main__":
    unittest.main()
