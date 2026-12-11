"""Mid-Year slice 12b-i, the plan part's fit fallback: the fixture re-derives exactly from OneHR's own code, and every guard is
falsified by a mutation of that code.

Run: python3 -m unittest scripts/onehr-parity/tests/test_midyear_12b_i.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_12b_i as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old, new, guard): each removes or weakens one rule; at least one case result must change.
MUTANTS = (
    ("_idp_fit_floor", "    if not goals:\n", "    if False:\n", "no-goals"),
    ("_idp_fit_floor", '    if facts.get("no_action"):', "    if False:", "no-action"),
    ("_idp_fit_floor", '", ".join(facts["no_action"][:2])', '", ".join(facts["no_action"])', "no-action-two"),
    ("_idp_fit_floor", "return len(nw & words) * 2 >= len(nw)", "return len(nw & words) >= 1", "covers-half"),
    ("_idp_fit_floor", "return len(nw & words) * 2 >= len(nw)", "return len(nw & words) * 2 > len(nw)", "covers-half-edge"),
    ("_idp_fit_floor", 'if n.strip() else True', 'if n.strip() else False', "covers-blank"),
    ("_idp_fit_floor", 'return bool(re.search(r"\\b%s\\b" % re.escape(n.strip().lower()), goal_text))', 'return False', "covers-regex"),
    ("_idp_fit_floor", "    if needs and not covered:", "    if False:", "needs-uncovered"),
    ("_idp_fit_floor", "    needs = dev + weak", "    needs = dev", "needs-weak-kpis"),
    ("_idp_fit_floor", "    if not direction:", "    if False:", "no-direction"),
    ("_idp_fit_floor", 'and facts.get("pm_mod") in ("UA", "BE"):', ":", "step-up-low-mod"),
    ("_idp_fit_floor", 'elif _IDP_STEP_UP_RE.search(facts.get("step_text") or "") and', "elif", "step-up-re"),
    ("_idp_fit_floor", '    if facts.get("self_ahead"):', "    if False:", "self-ahead"),
    ("_idp_fit_floor", '("your moderation" if mine\n', '("your moderation" if True\n', "self-ahead-mine"),
    ("_idp_fit_floor", '        if verdict == "fits":\n            verdict = "partly_fits"\n        whys.append("their own',
     '        verdict = "partly_fits"\n        whys.append("their own', "self-ahead-keeps-not-yet"),
    ("_idp_fit_floor", 'if facts.get("has_kpis") and not facts.get("pm_lines"):', 'if not facts.get("pm_lines"):', "kpis-not-in"),
    ("_idp_fit_floor", '", ".join(covered[:2]) if covered else', '", ".join(covered) if covered else', "why-covered-two"),
    ("_idp_fit_floor", '("; " + "; ".join(whys[1:3]) if len(whys) > 1 else "")', '""', "why-joins"),
    ("_idp_fit_floor", '"; ".join(whys[1:3])', '"; ".join(whys[1:])', "why-three"),
    ("_idp_fit_floor", "return verdict, why, steps[:3]", "return verdict, why, steps", "steps-three"),
    ("_idp_fit_scores", '("your moderation", "your review") if mine', '("your moderation", "your review") if True', "scores-mine"),
    ("_idp_fit_scores", '    if facts.get("pm_self"):', "    if True:", "scores-pm"),
    ("_idp_fit_scores", 'facts["pm_mod"] or "not yet"', 'facts["pm_mod"]', "scores-pm-not-yet"),
    ("_idp_fit_scores", 'facts.get("tm_mod") or "not yet"', 'facts.get("tm_mod")', "scores-tm-not-yet"),
    ("_idp_fit_scores", '    if facts.get("tm_self"):', "    if False:", "scores-tm"),
    ("_idp_fit_plain", 'if g.get("area")]', "]", "plain-area-blank"),
    ("_idp_fit_plain", '"" if len(goals) == 1 else "s"', '"s"', "plain-plural"),
    ('_idp_fit_plain', '"; ".join(goals[:3])', '"; ".join(goals)', "plain-goals-three"),
    ("_idp_fit_plain", 'facts["direction"][:160].rstrip(" .;,")', 'facts["direction"]', "plain-direction-cut"),
    ("_idp_fit_plain", '", ".join(facts["developing"][:3])', '", ".join(facts["developing"])', "plain-developing-three"),
    ("_idp_fit_plain", "    if not parts:", "    if False:", "plain-why-fallback"),
    ("_idp_fit_words", "if w not in _IDP_FIT_STOP", "if True", "words-stop"),
    ("_idp_fit_words", 'r"[a-z]{4,}"', 'r"[a-z]{3,}"', "words-four"),
    ("first", '.title()', '', "first-title"),
    ("first", 'else "them"', 'else ""', "first-them"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear12bI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_case_count(self):
        self.assertEqual(len(CASES), 51)

    def test_every_guard_is_falsified(self):
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard):
                if name == "first":
                    self.assertEqual(self.src["first"].count(old), 1, guard)
                try:
                    got = mod.derive(self.src, DOC, (name, old, new))
                    moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                except (KeyError, TypeError, AttributeError, ValueError, IndexError):
                    moved = ["raised"]   # a crash on a case is a catch too
                self.assertTrue(moved, "mutant %s not caught" % guard)
