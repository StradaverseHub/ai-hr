"""Mid-Year slice 9a, the line manager and leader team chat prompt: the fixture re-derives exactly from OneHR's own code, the
generated words file is current, the scope guard and the list rule are in every prompt, and every guard is falsified by a mutation.

Run: python3 -m unittest scripts/onehr-parity/tests/test_midyear_9a.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_9a as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old, new, guard): each removes or weakens one rule; at least one case result must change.
MUTANTS = (
    ("_journey_team_agent_system", "parts.append(_AGENT_SCOPE_GUARD)", "pass", "scope-guard"),
    ("_journey_team_agent_system", "parts.append(_LIST_REPLY_RULE)", "pass", "list-rule"),
    ("_journey_team_agent_system", "if is_opener:", "if False:", "opener"),
    ("_journey_team_agent_system", '    if mode == "summary" and active_stage not in', '    if False and active_stage not in', "summary-mode"),
    ("_journey_team_agent_system", "in _PROFILE_TOOL_TIERS", "in ()", "profile-tools"),
    ("_journey_team_agent_system", "if reports and _team_all_done(reports)", "if False", "all-done-gate"),
    ("_journey_team_stage_task", 'if data.get("my_locked"):', "if False:", "my-locked"),
    ("_journey_team_stage_task", 'if data["reviewed"]:', "if False:", "reviewed"),
    ("_journey_team_stage_task", 'if data.get("missed"):', "if False:", "missed"),
    ("_journey_team_stage_task", 'if data["status"] == "closed":', "if False:", "plan-closed"),
    ("_journey_team_stage_task", 'if not data.get("remark_mine"):', "if False:", "remark-mine"),
    ("_team_all_done", 'r["scope_locked"] if "scope_locked" in r else r["done"]', 'r.get("done")', "scope-locked"),
    ("_journey_team_next_stage", "i + 1 < len(keys)", "True and i + 1 < len(keys) - 1", "next-bound"),
    ("_journey_team_profiles", 'if r[col] not in (None, "")', "if r[col] is not None", "profile-blank-skip"),
    # `_journey_team_profiles`' WHO (the ids, `with_direct`) is the caller's batched read, a hook: only its projection is ported.
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear9a(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_case_count(self):
        self.assertEqual(len(CASES), 114)

    def test_generated_words_are_current(self):
        gen = os.path.join(os.path.dirname(HERE), "gen_midyear_team_prompt.py")
        r = subprocess.run([sys.executable, gen, "--check"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_scope_guard_and_list_rule_in_every_prompt(self):
        ns = mod.namespace(self.src, CASES[0])
        g, lr = ns["_AGENT_SCOPE_GUARD"], ns["_LIST_REPLY_RULE"]
        self.assertTrue(g and lr)
        prompts = [c for c in CASES if c["kind"] == "prompt"]
        self.assertGreater(len(prompts), 20)
        for c in prompts:
            self.assertIn(g, EXPECTED[c["id"]], c["id"])
            self.assertIn(lr, EXPECTED[c["id"]], c["id"])

    def test_every_guard_is_falsified(self):
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard):
                got = mod.derive(self.src, DOC, (name, old, new))
                moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                self.assertTrue(moved, "mutant %s not caught" % guard)


if __name__ == "__main__":
    unittest.main()
