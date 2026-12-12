"""Mid-Year slice 7c, the journey agent's welcome and start picker: the fixture re-derives exactly from OneHR's own
code, and every guard (each regex, the start pick, holding, pending, the steer, the screen) is falsified.

Run: python3 scripts/onehr-parity/tests/test_midyear_7c.py   (or unittest discover on this folder)
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import copy
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_7c as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
SOURCE = json.load(open(mod.SOURCE_PATH))
TABLES = mod.tables_of(SOURCE)
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

def norm(x):
    return json.loads(json.dumps(x))


# Not mutated, as equivalent: the DB-head and hold_card checks in _journey_intro_holding repeat what _journey_intro_span checks
# on the same transcript (the span ones are falsified). (definition, old text, new text, guard, a case that must change). `old` occurs exactly once in its definition.
MUTANTS = (
    ("_journey_intro_start_pick", "if holding:\n        return hit or", "if False:\n        return hit or", "a named part is read only while holding", "pick-hold-let's_do_my_competency-22"),
    ("_journey_intro_start_pick", "return hit if m in offered else None", "return hit", "a chip counts only while it is the latest chips", "pick-nohold-not-latest-chips"),
    ("_journey_intro_start_pick", "return hit or _journey_intro_named(starts, st, m)", "return hit", "holding still reads a named part", "pick-hold-competency-10"),
    ("_journey_intro_named", "len(m) > 60", "len(m) > 6000", "a long message names no part", "pick-hold-can_you_go_and_take_a_go-82"),
    ("_journey_intro_named", "len(hits) == 1", "len(hits) >= 1", "two parts named is no pick", "named-two-hits-go"),
    ("_journey_intro_named", "if x[\"key\"] not in keys:\n            continue", "pass", "only a part on offer can be named", "pick-hold-done-part"),
    ("_journey_intro_steer", "_INTRO_TOPICS[nxt:]", "_INTRO_TOPICS", "the steer lists only what is still to come", "steer-3"),
    ("_journey_intro_answer", " or ai_draft.screen_message(msg)", "", "the screen runs first", "answer-screened-carry"),
    ("_journey_intro_answer", "if _INTRO_CARRY_ON not in offered:", "if False:", "the carry-on chip must have been offered", "answer-cut-nochips-Carry_on_with_the_in-23"),
    ("_journey_intro_answer", "if nxt is None:\n        return None", "if False:\n        return None", "no answer once the offer is made", "answer-offer-made"),
    ("_journey_intro_answer", "len(m) <= 40 and _INTRO_CARRY_RE", "_INTRO_CARRY_RE", "carry-on words bounded at 40", "answer-cutchips-carry_on_with_the_in-77"),
    ("_journey_intro_answer", "len(m) <= 40 and _INTRO_SKIP_RE", "_INTRO_SKIP_RE", "skip words bounded at 40", "answer-cutchips-skip_the_introductio-75"),
    ("_journey_intro_answer", "return len(steps) - 1", "return nxt", "a skip goes to the offer", "answer-cutchips-Skip_the_intro-14"),
    ("_journey_intro_pending", "(len(steps) - 1) in got", "False", "nothing pending once the offer is made", "pending-full"),
    ("_journey_intro_pending", "not got", "False", "nothing pending before the welcome begins", "pending-empty"),
    ("_journey_intro_left", "last.get(\"role\") != \"agent\" or ", "", "the cut line must be the agent's", "left-user-echo"),
    ("_journey_intro_left", " or last.get(\"content\") not in {s[\"say\"] for s in steps}", "", "the cut line must be a welcome line", "left-agent-other"),
    ("_journey_intro_span", "or _INTRO_OLD_OFFER in c", "", "the old offer never holds", "span-old"),
    ("_journey_intro_span", "c in starts or ", "", "the pick's line ends the hold", "span-picked"),
    ("_journey_intro_span", "(m.get(\"stage\") and m.get(\"stage\") != first)", "False", "another part's line ends the hold", "span-otherstage"),
    ("_journey_intro_span", "msgs[0].get(\"content\") != steps[0][\"say\"]", "False", "the transcript must open with the welcome", "span-wronghead"),
    ("_journey_intro_span", "not steps[-1].get(\"hold_card\")", "False", "only a held offer holds", "span-offer-no-hold"),
    ("_journey_intro_offer", "if not starts:", "if False:", "the old offer when no part is left", "offer-none"),
    ("_journey_intro_offer", "len(starts) > 1 else", "len(starts) > 5 else", "suggest KPI first only with a choice", "offer-base"),
    ("_journey_intro_starts", "live[k].get(\"state\") != REVIEW_STATE_DONE", "True", "a done part is not offered", "starts-done"),
    ("_journey_intro_starts", " and not live[k].get(\"bu_only\")]", "]", "a BU part is never recommended", "starts-bu"),
    ("_journey_kpi_bu_only", "(\"account\", \"checkin\")", "(\"account\",)", "BU-only reads both KPI keys", "bu-only-yes"),
    ("_is_year_end", "return h in (\"2\", \"HY2\", \"H2\")", "return h in (\"2\",)", "string halves", "yearend-hy2"),
    ("_is_year_end", "if h is None:", "if False:", "no half is not year end", "steps-half-None"),
    ("_journey_intro_steps", "if not st.get(\"period\") or not active_stage:", "if not st.get(\"period\"):", "no part to start gives no welcome", "steps-no-stage"),
    ("_journey_intro_steps", "if csf_step:", "if False:", "CSF line", "steps-csf"),
    ("_journey_intro_steps", "if is_chair(u):", "if False:", "Chairman's welcome", "steps-chair"),
)

# The seven regexes: each replaced by one that never matches; a named case must change.
REGEX_GUARDS = (
    ("_INTRO_GREET_RE", "named-greet-Hi,_360_feed"),
    ("_INTRO_GO_RE", "pick-hold-go_to_my_kpi_and_compete-27"),
    ("_INTRO_ASK_RE", "named-ask-with-go"),
    ("_JOURNEY_PICK_LEAD_RE", "named-lead-back_to_competency"),
    ("_JOURNEY_PICK_TAIL_RE", "named-tail"),
    ("_INTRO_CARRY_RE", "answer-cutchips-go_on-5"),
    ("_INTRO_SKIP_RE", "answer-cutchips-skip-4"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear7c(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_case_ids_are_unique(self):
        ids = [c["id"] for c in DOC["cases"]]
        self.assertEqual(len(ids), len(set(ids)))

    def test_fixture_rederives_exactly(self):
        self.assertEqual(norm(mod.derive(self.src, TABLES, DOC)), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_every_guard_is_falsified(self):
        for name, old, new, guard, case in MUTANTS:
            with self.subTest(guard=guard):
                self.assertEqual(self.src["app"][name][1].count(old), 1, "old text must occur once in " + name)
                got = norm(mod.derive(self.src, TABLES, DOC, (name, old, new)))
                self.assertNotEqual(got[case], EXPECTED[case], "mutant '%s' not caught by %s" % (guard, case))

    def test_every_regex_is_falsified(self):
        for name, case in REGEX_GUARDS:
            with self.subTest(regex=name):
                t = copy.deepcopy(TABLES)
                t["regexes"][name]["src"] = "(?!)"
                got = norm(mod.derive(self.src, t, DOC))
                self.assertNotEqual(got[case], EXPECTED[case], "regex %s not caught by %s" % (name, case))

    def test_no_total_score_in_an_answer(self):
        for cid, exp in EXPECTED.items():
            self.assertNotIn("totalScore", json.dumps(exp), cid)


if __name__ == "__main__":
    unittest.main()
