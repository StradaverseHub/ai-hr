"""Mid-Year slice 7a, Ask OneHR (the dashboard guide): the fixture re-derives exactly from OneHR's own code, the generated
regex file is current, and every guard is falsified by a recorded mutation.

Run: python3 -m unittest discover -s scripts/onehr-parity/tests -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_7a as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    # the reply backstop: case-sensitive band codes, the named bands, the potential phrases
    ("_ASK_LEAK_RE", r'(?-i:\b(UA|BE|ME|AE|OU)\b)', r'\b(UA|BE|ME|AE|OU)\b', "leak"),
    ("_ASK_LEAK_RE", r'(?-i:\bStars?\b)', r'\bStars?\b', "leak"),
    ("_ASK_LEAK_RE", r'(?-i:\bStars?\b)|', '', "leak"),
    ("_ASK_LEAK_RE", r'\b(super ?stars?|solid core|pip ?/ ?improvement)\b', r'\b(super ?stars?|pip ?/ ?improvement)\b', "leak"),
    ("_ASK_LEAK_RE", r'\b(high|medium|mid|low) potential\b', r'\b(high|medium|mid) potential\b', "leak"),
    ("_ASK_LEAK_RE", r'\bpotential band (of |is )?(high|medium|mid|low)\b', r'\bpotential band (of |is )?(high|medium|mid)\b', "leak"),
    # who rated me
    ("_ASK_RATER_RE", r'\b(me|my)\b|', r'\b(me)\b|', "rater"),
    ("_ASK_RATER_RE", r'\b(name|names|identity|identify)\b', r'\b(name|names|identity)\b', "rater"),
    ("_ASK_RATER_RE", r'\bwhich\b.{0,20}', r'\bwhich\b.{0,2}', "rater"),
    # how a score is worked out: topic AND method
    ("_ASK_SCORING_RE", r'(?=.*(\bcalculat\w*|', r'(?=.*(', "scoring"),
    ("_ASK_SCORING_RE", r'\bformula\w*|\bweight\w*|', r'\bformula\w*|', "scoring"),
    ("_ASK_SCORING_RE", r'\bhow (?:do|does|did|will|would|much)\b.{0,50}\baffects?\b|', '', "scoring"),
    ("_ASK_SCORING_RE", r'\bmethod\w*|', '', "scoring"),
    ("_ASK_SCORING_RE", r'talent status|performance|kpis?', r'talent status|kpis?', "scoring"),
    ("_ASK_SCORING_RE", r'(360|three.?sixty|', r'(', "scoring"),
    # the value of a result
    ("_ask_wants_result", ' and not _ASK_MEANING_RE.search(msg or "")', '', "result"),
    ("_ask_wants_result", 'bool(_ASK_RESULT_RE.search(msg or ""))', 'False', "result"),
    ("_ask_wants_result", 'not _ASK_MEANING_RE.search(msg or "")', 'True', "result"),
    # the go-words that open the intent gate
    ("_ASK_GO_RE", r'|show me|', r'|', "go"),
    ("_ASK_GO_RE", r'\b(where(', r'\b(wherever(', "go"),
    # cards
    ("_ask_cards", '"link"]) < 3', '"link"]) < 4', "cards.cap"),
    ("_ask_cards", '"link"]) < 3', '"link"]) < 2', "cards.cap"),
    ("_ask_cards", 'elif k_ in gmap:', 'elif False:', "cards.guide"),
    ("_ask_cards", 'if k_ in seen:\n            continue', 'if False:\n            continue', "cards"),
    ("_ask_cards", 'text = re.sub(r"\\s{2,}", " ", _ASK_MARK_RE.sub("", say or "")).strip()', 'text = re.sub(r"\\s{2,}", " ", (say or "")).strip()', "cards.unknown"),
    ("_ask_cards", '"UNANSWERED" in seen', 'False', "cards.unanswered"),
    ("_ask_cards", r'text = re.sub(r"\s+([.,;:!?])", r"\1", text)', 'pass', "cards.text"),
    ("_ask_card", '"history": bool(v_.get("history"))', '"history": v_.get("history")', "cards"),
    ("_ask_card", '"label": v_["label"]', '"label": v_["source"]', "cards"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear7a(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        got = mod.derive(self.src, DOC)
        texts = got.pop("__texts__")
        self.assertEqual(texts, FIXTURE["texts"])
        self.assertEqual(got, EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_regex_file_is_current(self):
        self.assertEqual(open(mod.TS_PATH).read(), mod.ts_regex_file(self.src))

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
                got.pop("__texts__")
                moved = [c["id"] for c in CASES if guard in c["guards"] and got[c["id"]] != EXPECTED[c["id"]]]
                self.assertTrue(moved, "mutant on %s not caught by a %s case" % (name, guard))
                caught.add(guard)
        # every guard but the plain intent-key ones (key, gate, how27, team, system) has a mutant here
        self.assertEqual({"leak", "rater", "scoring", "result", "go", "cards", "cards.cap", "cards.guide",
                          "cards.unknown", "cards.unanswered", "cards.text"} - caught, set())


if __name__ == "__main__":
    unittest.main()
