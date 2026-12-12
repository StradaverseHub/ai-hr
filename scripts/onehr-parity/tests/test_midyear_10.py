"""Mid-Year slice 10, Ask OneHR's facts (`_ask_facts`, `_ask_facts_csf`): the fixture re-derives exactly from OneHR's own code,
the case count is pinned, and every guard (each `if` the cases drive, plus the `and`/`or` and gate mutants below) is falsified by a mutation.

Run: python3 -m unittest scripts/onehr-parity/tests/test_midyear_10.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_10 as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old, new): each negates or weakens one branch; at least one case result must change.
# The first 58 negate every `if` / `elif` whose text is unique in its definition; the rest weaken `and`/`or` and gates.
# Equivalent, so not listed: `"bgceo" in TB_RATIO_LOCK_TIERS` -> True (the pinned constant holds "bgceo").
MUTANTS = (
    ('_ask_facts', '        if not (href or panel or mark or history):', '        if not (not (href or panel or mark or history)):'),
    ('_ask_facts', '            if (v_.get("href"), v_.get("panel"), v_.get("arg"), v_.get("mark"), bool(v_.get("history"))) == (href, panel, arg, mark, bool(history)):', '            if not ((v_.get("href"), v_.get("panel"), v_.get("arg"), v_.get("mark"), bool(v_.get("history"))) == (href, panel, arg, mark, bool(history))):'),
    ('_ask_facts', '        if history:', '        if not (history):'),
    ('_ask_facts', '    if chat_history_on():', '    if not (chat_history_on()):'),
    ('_ask_facts', '    if _c27:', '    if not (_c27):'),
    ('_ask_facts', '            if _p.get("late") and _p.get("note"):', '            if not (_p.get("late") and _p.get("note")):'),
    ('_ask_facts', '            elif _p.get("until"):', '            elif not (_p.get("until")):'),
    ('_ask_facts', '    if lms_on():', '    if not (lms_on()):'),
    ('_ask_facts', '    if cyc and ctx.get("awaiting_open"):', '    if not (cyc and ctx.get("awaiting_open")):'),
    ('_ask_facts', '    elif cyc:', '    elif not (cyc):'),
    ('_ask_facts', '    if here:', '    if not (here):'),
    ('_ask_facts', '        if here.get("not_required"):', '        if not (here.get("not_required")):'),
    ('_ask_facts', '        if here.get("done"):', '        if not (here.get("done")):'),
    ('_ask_facts', '    if rail:', '    if not (rail):'),
    ('_ask_facts', '    if ctx.get("not_in"):', '    if not (ctx.get("not_in")):'),
    ('_ask_facts', '    if team:', '    if not (team):'),
    ('_ask_facts', '    if sc27 and sc27.get("counts"):', '    if not (sc27 and sc27.get("counts")):'),
    ('_ask_facts', '    if ctx.get("leaders") and ready_rules()["enabled"]:', '    if not (ctx.get("leaders") and ready_rules()["enabled"]):'),
    ('_ask_facts', '    if ctx.get("mode") == "running":', '    if not (ctx.get("mode") == "running"):'),
    ('_ask_facts', '        if ctx.get("bu_status"):', '        if not (ctx.get("bu_status")):'),
    ('_ask_facts', '            if calib_tbox_named(db, u["id"]) and calib_tbox_scopes(db, u["id"]):', '            if not (calib_tbox_named(db, u["id"]) and calib_tbox_scopes(db, u["id"])):'),
    ('_ask_facts', '        if (ctx.get("bu_status") or {}).get("group"):', '        if not ((ctx.get("bu_status") or {}).get("group")):'),
    ('_ask_facts', '            if (ctx.get("bu_status") or {}).get("group_tag") == "BGCFO":', '            if not ((ctx.get("bu_status") or {}).get("group_tag") == "BGCFO"):'),
    ('_ask_facts', '        elif ctx.get("bu_status"):', '        elif not (ctx.get("bu_status")):'),
    ('_ask_facts', '        elif ctx.get("bg_status"):', '        elif not (ctx.get("bg_status")):'),
    ('_ask_facts', '        elif ctx.get("not_in"):', '        elif not (ctx.get("not_in")):'),
    ('_ask_facts', '        if ctx.get("subs"):', '        if not (ctx.get("subs")):'),
    ('_ask_facts', '        if (ctx.get("bg_status") or {}).get("scope") == "group":', '        if not ((ctx.get("bg_status") or {}).get("scope") == "group"):'),
    ('_ask_facts', '        elif ctx.get("bu_status") or ctx.get("bg_status"):', '        elif not (ctx.get("bu_status") or ctx.get("bg_status")):'),
    ('_ask_facts', '        if ctx.get("bu_status") or ctx.get("bg_status") or "hod" in ((ctx.get("subs") or {}).get("kinds") or ()):', '        if not (ctx.get("bu_status") or ctx.get("bg_status") or "hod" in ((ctx.get("subs") or {}).get("kinds") or ())):'),
    ('_ask_facts', '        if ctx.get("bg_status"):', '        if not (ctx.get("bg_status")):'),
    ('_ask_facts', '            if _ru:', '            if not (_ru):'),
    ('_ask_facts', '            if _tg:', '            if not (_tg):'),
    ('_ask_facts', '        if last.get("own") and rec.get("card"):', '        if not (last.get("own") and rec.get("card")):'),
    ('_ask_facts', '        elif last.get("own"):', '        elif not (last.get("own")):'),
    ('_ask_facts', '        if rec.get("led"):', '        if not (rec.get("led")):'),
    ('_ask_facts', '        if rec.get("plan"):', '        if not (rec.get("plan")):'),
    ('_ask_facts', '    if ctx.get("history_on"):', '    if not (ctx.get("history_on")):'),
    ('_ask_facts', '    if lrn and lrn.get("card"):', '    if not (lrn and lrn.get("card")):'),
    ('_ask_facts', '    if "staff" in _gh_aud:', '    if not ("staff" in _gh_aud):'),
    ('_ask_facts', '    elif "offline" in _gh_aud:', '    elif not ("offline" in _gh_aud):'),
    ('_ask_facts', '    if ctx.get("gradeh") and "lm" in _gh_aud:', '    if not (ctx.get("gradeh") and "lm" in _gh_aud):'),
    ('_ask_facts', '    if "hod" in _gh_aud:', '    if not ("hod" in _gh_aud):'),
    ('_ask_facts', '    if "buceo" in _gh_aud:', '    if not ("buceo" in _gh_aud):'),
    ('_ask_facts', '    if ch:', '    if not (ch):'),
    ('_ask_facts', '        if ch.get("insight"):', '        if not (ch.get("insight")):'),
    ('_ask_facts', '        if (ch["steps"][1] or {}).get("url"):', '        if not ((ch["steps"][1] or {}).get("url")):'),
    ('_ask_facts', '        if (ch.get("ratings") or {}).get("url"):', '        if not ((ch.get("ratings") or {}).get("url")):'),
    ('_ask_facts', '    if pnl and not pnl.get("early_year") and cycle_module_on("review", db):', '    if not (pnl and not pnl.get("early_year") and cycle_module_on("review", db)):'),
    ('_ask_facts', '        if views:', '        if not (views):'),
    ('_ask_facts', '                if v == CHAIRL_VIEW and _view_not_open(db, u, v):', '                if not (v == CHAIRL_VIEW and _view_not_open(db, u, v)):'),
    ('_ask_facts', '    if cid:', '    if not (cid):'),
    ('_ask_facts', '            if _cycle_unused_why(ctx["cycle"], cell):', '            if not (_cycle_unused_why(ctx["cycle"], cell)):'),
    ('_ask_facts', '        if cal:', '        if not (cal):'),
    ('_ask_facts_csf', '    if line:', '    if not (line):'),
    ('_ask_facts_csf', '    if csf_on():', '    if not (csf_on()):'),
    ('_ask_facts_csf', '        if sline:', '        if not (sline):'),
    ('_parse_when', '    if not raw:', '    if not (not raw):'),
    ('_ask_facts', 'if ctx.get("leaders") and ready_rules()["enabled"]:', 'if ctx.get("leaders") and True:'),
    ('_ask_facts', 'if ctx.get("leaders") and ready_rules()["enabled"]:', 'if ctx.get("leaders") or ready_rules()["enabled"]:'),
    ('_ask_facts', 'if (v_.get("href"), v_.get("panel"), v_.get("arg"), v_.get("mark"), bool(v_.get("history"))) == (href, panel, arg, mark, bool(history)):', 'if False:'),
    ('_ask_facts', 'if _p.get("late") and _p.get("note"):', 'if _p.get("late") or _p.get("note"):'),
    ('_ask_facts', 'if sc27 and sc27.get("counts"):', 'if sc27 or sc27.get("counts"):'),
    ('_ask_facts', 'if v == CHAIRL_VIEW and _view_not_open(db, u, v):', 'if v == CHAIRL_VIEW or _view_not_open(db, u, v):'),
    ('_ask_facts', 'if pnl and not pnl.get("early_year") and cycle_module_on("review", db):', 'if pnl and cycle_module_on("review", db):'),
    ('_ask_facts', 'if lrn and lrn.get("card"):', 'if lrn:'),
    ('_ask_facts', 'if ctx.get("gradeh") and "lm" in _gh_aud:', 'if "lm" in _gh_aud:'),
    ('_ask_facts', 'x["on"] and', 'True and'),

)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear10(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_case_count(self):
        self.assertEqual(len(CASES), 162)
        self.assertEqual(len(EXPECTED), 162)
        self.assertEqual(sum(1 for r in EXPECTED.values() if "error" in r), 15)

    def test_every_guard_is_falsified(self):
        self.assertEqual(len(MUTANTS), 68)
        for name, old, new in MUTANTS:
            with self.subTest(name=name, old=old[:70]):
                got = mod.derive(self.src, DOC, (name, old, new))
                moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                self.assertTrue(moved, "mutant not caught: %s" % old)


if __name__ == "__main__":
    unittest.main()
