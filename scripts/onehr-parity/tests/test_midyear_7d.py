"""Mid-Year slice 7d, the journey agent's system prompt: the fixture re-derives exactly from OneHR's own code, the generated
words file is current, the scope guard is in every prompt and the list rule in none, and every guard is falsified by a mutation.

Run: python3 -m unittest scripts/onehr-parity/tests/test_midyear_7d.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_7d as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old, new, guard): each removes or weakens one rule; at least one case result must change.
MUTANTS = (
    ("_journey_agent_system", "    parts.append(_AGENT_SCOPE_GUARD)", "    pass", "scope-guard"),
    ("_journey_agent_system", "    if locked:", "    if False:", "locked"),
    ("_journey_agent_system", "    if is_chair(u):", "    if False:", "chair"),
    ("_journey_agent_system", "    if _gh_prompt:", "    if False:", "gradeh"),
    ("_journey_agent_system", "    if mem:", "    if False:", "memory"),
    ("_journey_agent_system", "    if csf_line:", "    if False:", "csf"),
    ("_journey_agent_system", "    if _late:", "    if False:", "late"),
    ("_journey_agent_system", "    if just_saved:", "    if False:", "just-saved"),
    ("_journey_agent_system", "    if just_submitted:", "    if False:", "just-submitted"),
    ("_journey_agent_system", "    if is_opener:", "    if False:", "opener"),
    ("_journey_agent_system", "x[\"state\"] in (REVIEW_STATE_OPEN, REVIEW_STATE_WAITING)", "True", "done-remaining"),
    ("_journey_agent_system", '"" if career27_ye(db) else ", or sharing a plan"', '"" if False else ", or sharing a plan"', "career27"),
    ("_journey_agent_system", "if _mfa_security_shown(db, u) else", "if False else", "mfa"),
    ("_journey_agent_system", "if history_cycles(db, u[\"id\"]) else", "if False else", "history"),
    ("s27_mail_words", "    for on_, off_ in _S27_MAIL_OFF:", "    for on_, off_ in []:", "mail-off"),
    ("s27_mail_words", "        if s27_email_on():\n            return text", "        if False:\n            return text", "mail-on"),
    ("_journey_oneway_prompt", "    if not s27_cycle_exists(db):", "    if False:", "oneway-gate"),
    ("_journey_idp_locked", "    if not st.get(\"participant\", True):\n        return False", "    pass", "idp-participant"),
    ("_fb_remark_why", "if reason == \"all_developing\":", "if False:", "fbwhy"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear7d(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_generated_words_are_current(self):
        gen = os.path.join(os.path.dirname(HERE), "gen_midyear_journey_prompt.py")
        r = subprocess.run([sys.executable, gen, "--check"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_scope_guard_in_every_prompt_and_list_rule_in_none(self):
        guard = self.src["app"]["_AGENT_SCOPE_GUARD"][1]
        self.assertTrue(guard)
        ns = mod.namespace(self.src, CASES[0])
        g = ns["_AGENT_SCOPE_GUARD"]
        lr = ns.get("_LIST_REPLY_RULE") or "LIST_REPLY_RULE_NEVER_MATCHED"
        prompts = [c for c in CASES if c["kind"] == "prompt"]
        self.assertGreater(len(prompts), 20)
        for c in prompts:
            self.assertIn(g, EXPECTED[c["id"]], c["id"])
            self.assertNotIn(lr, EXPECTED[c["id"]], c["id"])

    def test_every_guard_is_falsified(self):
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard):
                got = mod.derive(self.src, DOC, (name, old, new))
                moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                self.assertTrue(moved, "mutant %s not caught" % guard)


if __name__ == "__main__":
    unittest.main()
