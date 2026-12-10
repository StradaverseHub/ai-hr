"""Mid-Year slice 9b, the three leader agents' system prompts (department review, calibration assistant, Grade H): the
fixture re-derives exactly from OneHR's own code, the generated words file is current, the scope guard ends every chat prompt
and no journey prompt, and every guard is falsified by a mutation.

Run: python3 -m unittest scripts/onehr-parity/tests/test_midyear_9b.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_9b as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old, new, guard): each removes or weakens one rule; at least one case result must change.
MUTANTS = (
    ("_dept_review_system", '"calibration" if axis == "pm" else "calibration_pot") if not closed else ""',
     '"calibration" if axis == "pm" else "calibration_pot") if True else ""', "late-note-skipped-when-closed"),
    ("_dept_review_system", "    if _ln:", "    if False:", "late-note"),
    ("_dept_review_system", "    if _rn:", "    if False:", "reedit-note"),
    ("_dept_review_system", "    if closed:", "    if False:", "closed"),
    ("_dept_review_system", '    elif ctx["session"] and ctx["session"]["locked_at"]:', "    elif False:", "locked"),
    ("_dept_review_system", 'r["score"] if r.get("pot_final", True) else None', 'r["score"] if True else None', "pot-final"),
    ("_dept_review_system", "    if kind == \"potential\":", "    if False:", "360-anonymity"),
    ("_dept_review_system", "    parts.append(_AGENT_SCOPE_GUARD)", "    pass", "scope-guard"),
    ("_dept_review_system", "    parts.append(_LIST_REPLY_RULE)", "    pass", "list-rule"),
    ("_dept_review_system", "    if journey:", "    if False:", "journey"),
    ("_dept_review_system", "if axis != \"pm\" else \"\") + \"):\\n\"", "if False else \"\") + \"):\\n\"", "axis-header"),
    ("_pm_calib_assist_system", '    if tier == "hod":', "    if False:", "hod-delegation"),
    ("_pm_calib_assist_system", '"person" if tol == 1 else "people"', '"people"', "tol-plural"),
    ("_pm_calib_assist_system", 'if (tier == "buceo" and curve_pass_for(', 'if (tier == "bgceo" and curve_pass_for(', "special-pass-tier"),
    ("_pm_calib_assist_system", '    if ctx["session"] and ctx["session"]["locked_at"]:', "    if False:", "locked"),
    ("_pm_calib_assist_system", "    if _gn:", "    if False:", "group-note"),
    ("_pm_calib_assist_system", "    if _tn:", "    if False:", "tbox-note"),
    ("_pm_calib_assist_system", "    if tier in _PAST_TALENT_TIERS:", "    if False:", "past-talent"),
    ("_pm_calib_assist_system", 'if tier == "buceo" else ""   # more time', 'if False else ""   # more time', "late-note"),
    ("_pm_calib_assist_system", "    if _ln:", "    if False:", "late-note-line"),
    ("_pm_calib_assist_system", "    parts.append(_AGENT_SCOPE_GUARD)", "    pass", "scope-guard"),
    ("_pm_calib_assist_system", "    parts.append(_LIST_REPLY_RULE)", "    pass", "list-rule"),
    ("_pm_calib_assist_system", "    if journey:", "    if False:", "journey"),
    ("_calib_tbox_prompt_note", '    if tier != "buceo" or not', '    if False or not', "tbox-tier"),
    ("_calib_tbox_prompt_note", '"Potential" if axis == "performance" else "the Talent Box"', '"the Talent Box"', "tbox-next"),
    ("_calib_multi_bu_prompt", "    if n < 2:", "    if n < 1:", "multi-bu-min"),
    ("_calib_multi_bu_prompt", '== "size"', '!= "size"', "multi-mode"),
    ("_calib_over_framework", "if abs(g) > tol}", "if abs(g) >= tol}", "breach-strict"),
    ("pm_calibration_target_gaps", "round(target[b] / 100 * total)", "int(target[b] / 100 * total)", "half-even-rounding"),
    ("_late_agent_note", "    if not n:", "    if False:", "late-none"),
    ("_dept_review_reedit_note", "if _dept_review_reedit(", "if not _dept_review_reedit(", "reedit-test"),
    ("_gh_agent_system", "        if onp:", "        if False:", "onp"),
    ("_gh_agent_system", 'if st["signed"] else', "if False else", "signed"),
    ("_gh_agent_system", '"Submitted." if v["cur"]["signed"] else', '"Submitted." if False else', "hod-signed"),
    ("_gh_agent_system", '("Off the curve: " + v["curve_words"] + ".") if v["off_curve"] else', '"The spread fits the curve." if True else', "off-curve"),
    ("_gh_agent_system", '    if kind == "hod":', "    if False:", "kind"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear9b(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_generated_words_are_current(self):
        gen = os.path.join(os.path.dirname(HERE), "gen_midyear_leader_prompt.py")
        env = dict(os.environ, ONEHR_CHECKOUT=REPO)
        r = subprocess.run([sys.executable, gen, "--check"], capture_output=True, text=True, env=env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_scope_guard_ends_every_chat_prompt_and_no_journey_prompt(self):
        ns = mod.namespace(self.src, CASES[0])
        g, lr = ns["_AGENT_SCOPE_GUARD"], ns["_LIST_REPLY_RULE"]
        self.assertTrue(g and lr)
        chat = [c for c in CASES if not c.get("journey")]
        journey = [c for c in CASES if c.get("journey")]
        self.assertGreater(len(chat), 20)
        self.assertGreater(len(journey), 3)
        for c in chat:
            self.assertTrue(EXPECTED[c["id"]].endswith(lr + "\n\n" + g), c["id"])
        for c in journey:
            self.assertNotIn(g, EXPECTED[c["id"]], c["id"])
            self.assertNotIn(lr, EXPECTED[c["id"]], c["id"])

    def test_every_guard_is_falsified(self):
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard):
                try:
                    got = mod.derive(self.src, DOC, (name, old, new))
                except (TypeError, KeyError):   # the mutant breaks the prompt outright: caught
                    continue
                moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                self.assertTrue(moved, "mutant %s not caught" % guard)


if __name__ == "__main__":
    unittest.main()
