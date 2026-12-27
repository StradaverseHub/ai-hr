"""Mid-Year slice 11a, Ask OneHR's suggestions, quick-start chips, chair intent and 2027 asks: the fixture re-derives exactly from
OneHR's own code, the case count is pinned, and every guard is falsified by a mutation.

Run: python3 -m unittest scripts/onehr-parity/tests/test_midyear_11a.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_11a as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old, new): each negates or weakens one branch (every `if` / `elif` line, plus `and`/`or`, slice-bound and gate changes);
# at least one case result must change.
# Equivalent, so not listed: `"sub": sub or ""` -> `"sub": sub` in `_ask_chair_intent.go`, because every call passes `sub=`.
MUTANTS = (
    ('_ask_quick_start_leader_row', '        if c.get("key") != key or not c.get("url"):', '        if not (c.get("key") != key or not c.get("url")):'),
    ('_ask_quick_start_leader_row', '        if (tier == "bg") == ("stage=talent_box" in c["url"]):', '        if not ((tier == "bg") == ("stage=talent_box" in c["url"])):'),
    ('_ask_quick_start_chip', '    if tier == "lm":', '    if not (tier == "lm"):'),
    ('_ask_quick_start_chip', '        if ctx.get("team"):', '        if not (ctx.get("team")):'),
    ('_ask_quick_start_chip', '        if ((ctx.get("panel") or {}).get("approvals") or {}).get("url") and (ctx.get("panel") or {}).get("early_year"):', '        if not (((ctx.get("panel") or {}).get("approvals") or {}).get("url") and (ctx.get("panel") or {}).get("early_year")):'),
    ('_ask_quick_start_chip', '    if tier in _ASK_QS_LEADER_ROW and _ask_quick_start_leader_row(ctx, tier):', '    if not (tier in _ASK_QS_LEADER_ROW and _ask_quick_start_leader_row(ctx, tier)):'),
    ('_ask_suggestions', "    if ch:   # the Executive Chairman's chips (board 1): ways to his places, never a result", "    if not (ch):   # the Executive Chairman's chips (board 1): ways to his places, never a result"),
    ('_ask_suggestions', '        if first_bg:', '        if not (first_bg):'),
    ('_ask_suggestions', '        if (ch.get("ratings") or {}).get("url"):', '        if not ((ch.get("ratings") or {}).get("url")):'),
    ('_ask_suggestions', '        if ((ch.get("steps") or [{}, {}])[1] or {}).get("url"):', '        if not (((ch.get("steps") or [{}, {}])[1] or {}).get("url")):'),
    ('_ask_suggestions', "    if t27 or p27:   # the 2027 one-way Early Year (canvas v17, piece 4a-ii): the line manager's, or the person's before / after Done", "    if not (t27 or p27):   # the 2027 one-way Early Year (canvas v17, piece 4a-ii): the line manager's, or the person's before / after Done"),
    ('_ask_suggestions', '        if "plan" in tools:', '        if not ("plan" in tools):'),
    ('_ask_suggestions', '        if t27:', '        if not (t27):'),
    ('_ask_suggestions', '        elif pnl.get("complete") and pnl.get("record27"):', '        elif not (pnl.get("complete") and pnl.get("record27")):'),
    ('_ask_suggestions', '    if aw.get("kpis") and aw.get("taking_part"):   # started, nothing open (2026-10-18)', '    if not (aw.get("kpis") and aw.get("taking_part")):   # started, nothing open (2026-10-18)'),
    ('_ask_suggestions', '    if aw.get("comps") and aw.get("taking_part"):', '    if not (aw.get("comps") and aw.get("taking_part")):'),
    ('_ask_suggestions', '    if here.get("acts") or here.get("waits"):', '    if not (here.get("acts") or here.get("waits")):'),
    ('_ask_suggestions', '    if ctx.get("subs"):   # Who has submitted (2026-11-02)', '    if not (ctx.get("subs")):   # Who has submitted (2026-11-02)'),
    ('_ask_suggestions', '    if pnl.get("early_year") and pnl.get("approvals"):', '    if not (pnl.get("early_year") and pnl.get("approvals")):'),
    ('_ask_suggestions', '    if ctx.get("team"):', '    if not (ctx.get("team")):'),
    ('_ask_suggestions', '    if ctx.get("learn"):   # AI+ Learning on the dashboard (2026-10-20; staging only while Learning is)', '    if not (ctx.get("learn")):   # AI+ Learning on the dashboard (2026-10-20; staging only while Learning is)'),
    ('_ask_suggestions', '    if rec.get("led"):', '    if not (rec.get("led")):'),
    ('_ask_suggestions', '    if "report" in tools:', '    if not ("report" in tools):'),
    ('_ask_suggestions', '    if ctx.get("record_all"):', '    if not (ctx.get("record_all")):'),
    ('_ask_suggestions', '        if q not in seen:', '        if not (q not in seen):'),
    ('_ask_suggestions', '    if ctx.get("history_on"):   # the closed-cycle History drawer (2026-12-03): a fifth chip when the four are taken, so it is never cut', '    if not (ctx.get("history_on")):   # the closed-cycle History drawer (2026-12-03): a fifth chip when the four are taken, so it is never cut'),
    ('_ask_chair_intent', '    if not ch:', '    if not (not ch):'),
    ('_ask_chair_intent', '    if _ASK_CHAIR_LEADERS_RE.search(msg):', '    if not (_ASK_CHAIR_LEADERS_RE.search(msg)):'),
    ('_ask_chair_intent', '        if (ch["steps"][1] or {}).get("not_open"):   # greyed until the BG CEO Talent Box opens: the date, no link, no one named', '        if not ((ch["steps"][1] or {}).get("not_open")):   # greyed until the BG CEO Talent Box opens: the date, no link, no one named'),
    ('_ask_chair_intent', '        if not url:', '        if not (not url):'),
    ('_ask_chair_intent', '    if _ASK_CHAIR_360_RE.search(msg):', '    if not (_ASK_CHAIR_360_RE.search(msg)):'),
    ('_ask_chair_intent', '        if rt.get("url"):', '        if not (rt.get("url")):'),
    ('_ask_chair_intent', '    if _ASK_CHAIR_INSIGHT_RE.search(msg):', '    if not (_ASK_CHAIR_INSIGHT_RE.search(msg)):'),
    ('_ask_chair_intent', '        if ch.get("insight"):', '        if not (ch.get("insight")):'),
    ('_ask_chair_intent', '    if _ASK_CHAIR_MOST_RE.search(msg):', '    if not (_ASK_CHAIR_MOST_RE.search(msg)):'),
    ('_ask_chair_intent', '    if _ASK_CHAIR_GROUP_RE.search(msg) and (_ASK_CHAIR_GO_RE.search(msg) or len(msg.split()) <= 5):', '    if not (_ASK_CHAIR_GROUP_RE.search(msg) and (_ASK_CHAIR_GO_RE.search(msg) or len(msg.split()) <= 5)):'),
    ('_ask_chair_intent', '        if hit:', '        if not (hit):'),
    ('_ask_how27', '    if not _ASK_HOW27_RE.search(msg or "") or _ASK_HOW27_NOT_RE.search(msg or ""):', '    if not (not _ASK_HOW27_RE.search(msg or "") or _ASK_HOW27_NOT_RE.search(msg or "")):'),
    ('_ask_how27', '    if not (t27 or p27):', '    if not (not (t27 or p27)):'),
    ('_ask_how27', '    if t27:', '    if not (t27):'),
    ('_ask_how27', '        if p27:', '        if not (p27):'),
    ('_ask_how27', '        if team.get("url"):', '        if not (team.get("url")):'),
    ('_ask_how27', '    if pnl.get("complete"):   # final, whoever made it final (a line manager\'s Done or Group People\'s import): never says who', '    if not (pnl.get("complete")):   # final, whoever made it final (a line manager\'s Done or Group People\'s import): never says who'),
    ('_ask_how27', '        if pnl.get("record27"):', '        if not (pnl.get("record27")):'),
    ('_ask_quick_start_leader_row', 'if c.get("key") != key or not c.get("url"):', 'if c.get("key") != key and not c.get("url"):'),
    ('_ask_quick_start_leader_row', 'if (tier == "bg") == ("stage=talent_box" in c["url"]):', 'if True:'),
    ('_ask_quick_start_chip', 'if ((ctx.get("panel") or {}).get("approvals") or {}).get("url") and (ctx.get("panel") or {}).get("early_year"):', 'if ((ctx.get("panel") or {}).get("approvals") or {}).get("url"):'),
    ('_ask_quick_start_chip', 'if ((ctx.get("panel") or {}).get("approvals") or {}).get("url") and (ctx.get("panel") or {}).get("early_year"):', 'if ((ctx.get("panel") or {}).get("approvals") or {}).get("url") or (ctx.get("panel") or {}).get("early_year"):'),
    ('_ask_quick_start_chip', 'if tier in _ASK_QS_LEADER_ROW and _ask_quick_start_leader_row(ctx, tier):', 'if tier in _ASK_QS_LEADER_ROW or _ask_quick_start_leader_row(ctx, tier):'),
    ('_ask_suggestions', 'if t27 or p27:', 'if t27 and p27:'),
    ('_ask_suggestions', 'if aw.get("kpis") and aw.get("taking_part"):', 'if aw.get("kpis") or aw.get("taking_part"):'),
    ('_ask_suggestions', 'if aw.get("comps") and aw.get("taking_part"):', 'if aw.get("comps") or aw.get("taking_part"):'),
    ('_ask_suggestions', 'if here.get("acts") or here.get("waits"):', 'if here.get("acts") and here.get("waits"):'),
    ('_ask_suggestions', 'if pnl.get("early_year") and pnl.get("approvals"):', 'if pnl.get("early_year") or pnl.get("approvals"):'),
    ('_ask_suggestions', 'elif pnl.get("complete") and pnl.get("record27"):', 'elif pnl.get("complete") or pnl.get("record27"):'),
    ('_ask_suggestions', 'return out[:4]', 'return out[:5]'),
    ('_ask_suggestions', 'seen = seen[:4]', 'seen = seen[:3]'),
    ('_ask_suggestions', 'return [q for q in (out + [q for q in f27 if q]) if q][:4]', 'return [q for q in (out + [q for q in f27 if q]) if q][:5]'),
    ('_ask_suggestions', 'at = seen.index("Open my full record") + 1 if "Open my full record" in seen else len(seen)', 'at = len(seen)'),
    ('_ask_suggestions', 'yr_ = pnl.get("year27") or "2027"', 'yr_ = "2027"'),
    ('_ask_chair_intent', 'if _ASK_CHAIR_GROUP_RE.search(msg) and (_ASK_CHAIR_GO_RE.search(msg) or len(msg.split()) <= 5):', 'if _ASK_CHAIR_GROUP_RE.search(msg) and (_ASK_CHAIR_GO_RE.search(msg) and len(msg.split()) <= 5):'),
    ('_ask_chair_intent', 'if _ASK_CHAIR_GROUP_RE.search(msg) and (_ASK_CHAIR_GO_RE.search(msg) or len(msg.split()) <= 5):', 'if _ASK_CHAIR_GROUP_RE.search(msg) and (_ASK_CHAIR_GO_RE.search(msg) or len(msg.split()) <= 6):'),
    ('_ask_chair_intent', 'if _ASK_CHAIR_GROUP_RE.search(msg) and (_ASK_CHAIR_GO_RE.search(msg) or len(msg.split()) <= 5):', 'if _ASK_CHAIR_GROUP_RE.search(msg) and (_ASK_CHAIR_GO_RE.search(msg) or len(msg.split()) <= 4):'),
    ('_ask_chair_intent', 'released = [c_ for c_ in ch["cards"] if c_["key"] and c_["released"]]', 'released = [c_ for c_ in ch["cards"] if c_["key"] or c_["released"]]'),
    ('_ask_chair_intent', 'low = msg.lower()', 'low = msg'),
    ('_ask_chair_intent', 'narrow = bool(re.search(r"\\bstars?\\b|\\bsuper ?stars?\\b", low))', 'narrow = False'),
    ('_ask_chair_intent', 'sub=what[0].upper() + what[1:])], "mark": None}', 'sub=what)], "mark": None}'),
    ('_ask_chair_intent', '"title": title or label, "sub": sub or ""', '"title": label, "sub": sub or ""'),
    ('_ask_how27', 'if not _ASK_HOW27_RE.search(msg or "") or _ASK_HOW27_NOT_RE.search(msg or ""):', 'if not _ASK_HOW27_RE.search(msg or ""):'),
    ('_ask_how27', 'if not _ASK_HOW27_RE.search(msg or "") or _ASK_HOW27_NOT_RE.search(msg or ""):', 'if not _ASK_HOW27_RE.search(msg or "") and _ASK_HOW27_NOT_RE.search(msg or ""):'),
    ('_ask_how27', 'if not (t27 or p27):', 'if not (t27 and p27):'),
    ('_ask_how27', '"history": False}]', '}]'),
    ('_s27_card_title', 'return ("%d/%s" % (int(y) - 1, y[2:])) if y.isdigit() and len(y) == 4 else "your"', 'return ("%d/%s" % (int(y) - 1, y[2:])) if y.isdigit() else "your"'),
    ('_s27_card_title', 'return ("%d/%s" % (int(y) - 1, y[2:])) if y.isdigit() and len(y) == 4 else "your"', 'return ("%d/%s" % (int(y) - 1, y[2:])) if len(y) == 4 else "your"'),
    ('_ask_suggestions', '\n    if "plan" in tools:', '\n    if not ("plan" in tools):'),
    ('_ask_suggestions', '        if "plan" in tools:\n            plan_q', '        if not ("plan" in tools):\n            plan_q'),
    ('_ask_chair_intent', '        if not released:\n            return {"say": "Nothing is released to leaders yet, so there is no group', '        if released:\n            return {"say": "Nothing is released to leaders yet, so there is no group'),
    ('_ask_chair_intent', '        if not released:\n            return {"say": "Nothing is released to leaders yet, so the Group', '        if released:\n            return {"say": "Nothing is released to leaders yet, so the Group'),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear11a(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_case_count(self):
        self.assertEqual(len(CASES), 136)
        self.assertEqual(len(EXPECTED), 136)
        self.assertEqual(sum(1 for r in EXPECTED.values() if isinstance(r, dict) and "error" in r), 10)

    def test_every_guard_is_falsified(self):
        self.assertEqual(len(MUTANTS), 78)
        for name, old, new in MUTANTS:
            with self.subTest(name=name, old=old[:70]):
                got = mod.derive(self.src, DOC, (name, old, new))
                moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                self.assertTrue(moved, "mutant not caught: %s" % old)


if __name__ == "__main__":
    unittest.main()
