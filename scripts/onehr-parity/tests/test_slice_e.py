"""Performance Core slice E: Help's fixed answers re-derive exactly from OneHR's own code, and every guard is falsified.

Run: python3.11 -m unittest discover -s scripts/onehr-parity/tests -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import copy
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_e  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", slice_e.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
FIXTURE = json.load(open(slice_e.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, the case that must move): each removes one rule of OneHR's Help list.
MUTANTS = (
    ("_help_items", "k not in seen and ", "", "items_dedupe_cap"),          # a repeated key shows twice
    ("_help_items", " and len(out) < HELP_LIST_MAX", "", "items_dedupe_cap"),  # more than five answers
    ("_help_items", "if k in HELP_QA and", "if k in HELP_QA or True and", "items_dedupe_cap"),  # an unknown key
    ("_help_mine_kpi_keys", "\"kpi_nr\" if k == \"kpi_agent\" else k", "k", "mine_kpi_nr"),  # the NR swap
    ("_help_mine_kpi_keys", "if cyc is None or not _pm_nr_cycle_ok(db, cyc):", "if False:", "mine_kpi"),  # the gate
)


def _derive_with(src, name, old, new):
    s = copy.deepcopy(src)
    line, seg = s["app"][name]
    if old not in seg:
        raise AssertionError("mutant text not found in %s: %r" % (name, old))
    s["app"][name] = (line, seg.replace(old, new, 1))
    try:
        return slice_e.derive(s)
    except Exception as e:  # a mutant that breaks the code is caught too
        return {"error": repr(e)}


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class SliceE(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = slice_e.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(slice_e.derive(self.src), EXPECTED)
        self.assertEqual(slice_e.provenance(self.src), FIXTURE["provenance"])
        self.assertEqual(slice_e.main(["--repo", REPO, "--check"]), 0)

    def test_lists_are_not_empty_and_capped(self):
        for cid in ("mine_kpi", "mine_kpi_nr", "team_kpi", "admin"):
            items = EXPECTED[cid]["items"]
            self.assertTrue(items, cid)
            self.assertLessEqual(len(items), 5, cid)

    def test_every_guard_is_falsified(self):
        for name, old, new, case in MUTANTS:
            with self.subTest(name=name, old=old):
                got = _derive_with(self.src, name, old, new)
                self.assertNotEqual(got.get(case), EXPECTED[case], "mutant on %s not caught by %s" % (name, case))


if __name__ == "__main__":
    unittest.main()
