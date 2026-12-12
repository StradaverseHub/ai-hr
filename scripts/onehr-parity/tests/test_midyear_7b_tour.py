"""Mid-Year slice 7b, the tour: the fixture re-derives exactly, the words file is what the generator writes, and each guard in
OneHR's own onboarding.js filter is falsified by a recorded mutant (the text changes once, a named page changes)."""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import gen_midyear_tour as gen  # noqa: E402
import slice_midyear_tour as sl  # noqa: E402

# (old text, new text, page whose stops must change)
MUTANTS = [
    ("(!s.only || document.querySelector(s.only))", "(true)", "chair_no_ec"),
    ("(!s.not || !document.querySelector(s.not))", "(true)", "chair_page"),
    ("return n.getClientRects().length > 0;", "return true;", "tools_one_hidden"),
    ("s.all ? found : [found[0]]", "[found[0]]", "tools_all"),
    ("(window.onehrIsPhone && window.onehrIsPhone() && s.phone) ? s.phone : s.sel", "s.sel", "phone_foot"),
    ("if (!s.all) break;", "", "first_only_when_not_all"),
    ("return s.nodes.length;", "return true;", "empty_page"),
]


class Tour(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = gen.source()
        cls.cases = json.load(open(sl.CASES_PATH))

    def test_fixture_and_words_rederive(self):
        self.assertEqual(sl.main.__name__, "main")
        res = sl.derive(self.src, self.cases)
        fx = json.load(open(sl.FIXTURE_PATH, encoding="utf-8"))
        self.assertEqual({r["id"]: r["expected"] for r in fx["results"]}, res)
        self.assertEqual(json.load(open(gen.OUT, encoding="utf-8")), gen.build(self.src))
        self.assertEqual(len(res), 24)

    def test_every_guard_is_falsified(self):
        base = sl.derive(self.src, self.cases)
        for old, new, page in MUTANTS:
            with self.subTest(old=old):
                self.assertEqual(self.src.count(old), 1)
                mut = sl.derive(self.src, self.cases, (old, new))
                self.assertNotEqual(mut[page], base[page], "mutant not caught by " + page)

    def test_no_total_score(self):
        self.assertNotIn("totalScore", open(gen.OUT, encoding="utf-8").read())


if __name__ == "__main__":
    unittest.main()
