"""Mid-Year slice 12b-ii, the Talent Box assistant prompt: the fixture re-derives exactly from OneHR's own code, and every guard is
falsified by a mutation of that code.

Run: python3 -m unittest scripts/onehr-parity/tests/test_midyear_12b_ii.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_12b_ii as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old, new, guard): each removes or weakens one rule; at least one case result must change.
MUTANTS = (
    # _talent_box_system
    ("_talent_box_system", "if not sc:", "if False:", "dispatch-no-scope"),
    ("_talent_box_system", 'if sc[0] == "group":', 'if sc[0] == "xgroup":', "dispatch-group"),
    ("_talent_box_system", 'if sc[0] == "buceo":', 'if sc[0] == "xbuceo":', "dispatch-buceo"),
    ("_talent_box_system", "for c in ov.get(\"cells\") or [] for p in c[\"people\"]][:150]", "for c in ov.get(\"cells\") or [] for p in c[\"people\"]]", "people-cut-150"),
    ("_talent_box_system", "TALENT_SOURCE_LABEL.get(p.get(\"perf_src\"), p.get(\"perf_src\"))", "p.get(\"perf_src\")", "perf-source-label"),
    ("_talent_box_system", "TALENT_SOURCE_LABEL.get(p.get(\"pot_src\"), p.get(\"pot_src\"))", "p.get(\"pot_src\")", "pot-source-label"),
    ("_talent_box_system", '**({"offline": True} if p.get("offline") else {})', "", "offline-flag"),
    ("_talent_box_system", 'p.get("perf_src") == "default" or p.get("pot_src") == "default"', 'p.get("perf_src") == "default"', "default-count-pot"),
    ("_talent_box_system", 'p.get("perf_src") == "default" or p.get("pot_src") == "default"', 'p.get("pot_src") == "default"', "default-count-perf"),
    ("_talent_box_system", 'ov.get("scope_label", "their business group")', 'ov.get("scope_label") or "their business group"', "bg-scope-default"),
    ("_talent_box_system", 'ov.get("company_label") or "the whole business group"', 'ov.get("company_label")', "bg-company-default"),
    ("_talent_box_system", 'if c.get("tb_gp") else "locked by you")', 'if True else "locked by you")', "bg-unit-gp"),
    ("_talent_box_system", 'if c.get("tb_locked") else "not locked yet"', 'if True else "not locked yet"', "bg-unit-locked"),
    ("_talent_box_system", '("" if c.get("locked") else', '("" if False else', "bg-unit-locked-bu"),
    ("_talent_box_system", 'if c.get("tbx_open") else', 'if False else', "bg-unit-tbx-open"),
    ("_talent_box_system", '(ov.get("n_bu_locked") or 0, ov.get("n_bu") or 0)', '(ov.get("n_bu_locked"), ov.get("n_bu") or 0)', "bg-n-bu-locked-default"),
    ("_talent_box_system", '(ov.get("n_bu_locked") or 0, ov.get("n_bu") or 0)', '(ov.get("n_bu_locked") or 0, ov.get("n_bu"))', "bg-n-bu-default"),
    ("_talent_box_system", "_lb = _tb_limits_brief(ov.get(\"limits\"))", "_lb = ''", "bg-limits-brief"),
    ("_talent_box_system", "_rb = _tb_round_brief(ov)", "_rb = ''", "bg-round-brief"),
    ("_talent_box_system", "_r1 = _tb_r1_brief(ov)", "_r1 = ''", "bg-r1-brief"),
    ("_talent_box_system", 'if ov.get("locked"):', 'if False:', "bg-locked-note"),
    ("_talent_box_system", 'elif ov.get("bu_locked"):', 'elif False:', "bg-bu-locked-note"),
    ("_talent_box_system", 'if ov.get("bu_locked_gp") else ""', 'if True else ""', "bg-bu-locked-gp"),
    ("_talent_box_system", '_late_agent_note(db, u, "talent_box")', '_late_agent_note(db, u, "group_calib")', "bg-late-stage"),
    # _tb_bu_system
    ("_tb_bu_system", 'ov.get("scope_label", "their group")', 'ov.get("scope_label") or "their group"', "bu-scope-default"),
    ("_tb_bu_system", 'ov.get("company_label") or "their whole group"', 'ov.get("company_label")', "bu-company-default"),
    ("_tb_bu_system", 'if ov.get("tbx") else\n', 'if False else\n', "bu-lock-tbx"),
    ("_tb_bu_system", '("the talent status ratio fits" if ov.get("tbx") else "both curves fit")', '"both curves fit"', "bu-fits-tbx"),
    ("_tb_bu_system", '("the talent status ratio fits" if ov.get("tbx") else "both curves fit")', '"the talent status ratio fits"', "bu-fits-both"),
    ("_tb_bu_system", "_lb = _tb_limits_brief(ov.get(\"limits\"))", "_lb = ''", "bu-limits-brief"),
    ("_tb_bu_system", 'if ov.get("both_locked"):', 'if False:', "bu-both-locked"),
    # _tb_group_system
    ("_tb_group_system", "[:150]\n", "\n", "group-differs-cut"),
    ("_tb_group_system", 'if (p.get("bgc_perf"), p.get("bgc_pot")) != (p.get("perf"), p.get("pot"))', 'if p.get("bgc_perf") != p.get("perf")', "group-differs-pot"),
    ("_tb_group_system", 'if (p.get("bgc_perf"), p.get("bgc_pot")) != (p.get("perf"), p.get("pot"))', 'if p.get("bgc_pot") != p.get("pot")', "group-differs-perf"),
    ("_tb_group_system", 'p.get("bgc_perf") or "-"', 'p.get("bgc_perf")', "group-bgc-perf-dash"),
    ("_tb_group_system", 'p.get("bgc_pot") or "-"', 'p.get("bgc_pot")', "group-bgc-pot-dash"),
    ("_tb_group_system", 'ov.get("placed") or 0', 'ov.get("placed")', "group-placed-default"),
    ("_tb_group_system", 'ov.get("mode_word") or ""', 'ov.get("mode_word")', "group-mode-default"),
    ("_tb_group_system", 'if ov.get("group_pills") else []', 'if True else []', "group-pills-on"),
    ("_tb_group_system", 'c.get("mode_word") or ""', 'c.get("mode_word")', "group-pill-mode"),
    ("_tb_group_system", '"locked" if c.get("tb_locked") else "not locked"', '"locked"', "group-pill-locked"),
    ("_tb_group_system", 'if ov.get("both_locked"):', 'if False:', "group-both-locked"),
    ("_tb_group_system", "_lb = _tb_limits_brief(ov.get(\"limits\"))", "_lb = ''", "group-limits-brief"),
    ("_tb_group_system", "if has_request_context() else \"\"", "if True else \"\"", "group-in-request"),
    ("_tb_group_system", '"group_calib")', '"talent_box")', "group-late-stage"),
    # limits
    ("_tb_limits_bits", 'if st["need"] else', 'if False else', "bits-need"),
    ("_tb_limits_bits", 'if st["over"] else', 'if False else', "bits-over"),
    ("_tb_limits_bits", 'if st.get("full") else', 'if False else', "bits-full"),
    ("_tb_limits_bits", "(lim or {}).get(\"statuses\") or []", "(lim or {})[\"statuses\"]", "bits-statuses-missing"),
    ("_tb_limits_brief", "if not bits:", "if False:", "limits-empty"),
    ("_tb_limits_brief", 'lim.get("unit") or "this unit"', 'lim.get("unit")', "limits-unit-default"),
    ("_tb_limits_brief", 'if lim.get("curve") else ""', 'if True else ""', "limits-curve"),
    ("_tb_limits_brief", "if free else \"\"", "if True else \"\"", "limits-free"),
    ("_tb_limits_brief", 'if lim.get("guide") else', 'if False else', "limits-guide"),
    ("_tb_limits_brief", 'if lim.get("curve_pass") else ""', 'if True else ""', "limits-special"),
    # round
    ("_tb_round_pat_words", 'v["forecast"] or "not entered"', 'v["forecast"]', "pat-forecast"),
    ("_tb_round_pat_words", '(v["before"] or "Normal")', 'v["before"]', "pat-before"),
    ("_tb_round_pat_words", 'v["actual"] or "not entered"', 'v["actual"]', "pat-actual"),
    ("_tb_round_pat_words", '(v["after"] or "Normal")', 'v["after"]', "pat-after"),
    ("_tb_round_brief", "if not r2:", "if False:", "round-none"),
    ("_tb_round_brief", 'if st == "open" else', 'if False else', "round-open"),
    ("_tb_round_brief", 'if st == "due" else', 'if False else', "round-due"),
    ("_tb_round_brief", 'v["locked"] or "the day"', 'v["locked"]', "round-locked-day"),
    ("_tb_round_brief", "if on:", "if False:", "round-on"),
    ("_tb_round_brief", 'if r2.get("tab") == "1":', 'if False:', "round-tab1"),
    ("_tb_round_brief", 'on["before"] or "Normal"', 'on["before"]', "round-tab1-before"),
    ("_tb_round_brief", 'if r2.get("r1_day") else ""', 'if True else ""', "round-r1-day"),
    ("_tb_round_brief", 'elif on["state"] == "open":', 'elif False:', "round-on-open"),
    ("_tb_round_brief", 'elif on["state"] == "due":', 'elif False:', "round-on-due"),
    ("_tb_round_brief", 'on["locked"] or "the day"', 'on["locked"]', "round-on-locked-day"),
    # r1
    ("_tb_r1_brief", "if not r:", "if False:", "r1-empty"),
    ("_tb_r1_brief", '"" if r["n_moves"] == 1 else "s"', '"s"', "r1-plural"),
    # _tb_r1_brief: `or {}` on a null note is an equivalent mutant (`not None` returns the same empty string), not listed.
    # late note
    ("_late_agent_note", "if not n", "if False", "late-none"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear12bII(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_case_count(self):
        self.assertEqual(len(CASES), 75)

    def test_every_guard_is_falsified(self):
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard):
                try:
                    got = mod.derive(self.src, DOC, (name, old, new))
                    moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                except (KeyError, TypeError, AttributeError, ValueError):
                    moved = ["raised"]   # a crash on a case is a catch too
                self.assertTrue(moved, "mutant %s not caught" % guard)


if __name__ == "__main__":
    unittest.main()
