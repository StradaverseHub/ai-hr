"""Mid-Year slice 11b, Ask OneHR's direct answers, part 1: the fixture re-derives exactly from OneHR's own code, the case count is
pinned, and every guard is falsified by a mutation.

Run: python3 -m unittest scripts/onehr-parity/tests/test_midyear_11b.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_11b as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old, new): each negates or weakens one branch of a PORTED key or of the gate (every `if` / `elif` line, plus
# `and`/`or`, bound and tuple changes); at least one case result must change.
# Equivalent or out of scope, so not listed (93 of 183 candidates): every mutant inside a key 11c ports (kpis27, setting, report,
# targets/comps, gradeh, learning, card, plan, history, records, team, dept/calib, led: the case for each is an `unported` one);
# `and`/`or` flips in comments and in 11c strings; the CSF `csf_on()` comment.
MUTANTS = (
    ('_ask_intent', '    if csf_on():   # a question about signing the Budget / CSF plan (22 Nov 2026): fixed words for a signer, one plain line for anyone else; before every other intent', '    if not (csf_on()):   # a question about signing the Budget / CSF plan (22 Nov 2026): fixed words for a signer, one plain line for anyone else; before every other intent'),
    ('_ask_intent', '        if _sg:', '        if not (_sg):'),
    ('_ask_intent', '    if ctx.get("chair"):   # the Executive Chairman\'s own places first (P5, 2026-10-29)', '    if not (ctx.get("chair")):   # the Executive Chairman\'s own places first (P5, 2026-10-29)'),
    ('_ask_intent', '        if _hit:', '        if not (_hit):'),
    ('_ask_intent', '    if csf_on():   # a jump between CSF and My review, or a chip on the CSF side: answered in code (onehr_csf_switch.py); None for anyone else', '    if not (csf_on()):   # a jump between CSF and My review, or a chip on the CSF side: answered in code (onehr_csf_switch.py); None for anyone else'),
    ('_ask_intent', '        if _sw:', '        if not (_sw):'),
    ('_ask_intent', '    if hit27:', '    if not (hit27):'),
    ('_ask_intent', '    if not key:', '    if not (not key):'),
    ('_ask_intent', '    if key == "subs":   # a leader\'s own people, part by part (2026-11-02): the panel, never a name or a result from here', '    if not (key == "subs"):   # a leader\'s own people, part by part (2026-11-02): the panel, never a name or a result from here'),
    ('_ask_intent', '        if not sb_:', '        if not (not sb_):'),
    ('_ask_intent', '    if key == "own":', '    if not (key == "own"):'),
    ('_ask_intent', '        if ctx.get("mode") == "running" and ctx.get("standing"):', '        if not (ctx.get("mode") == "running" and ctx.get("standing")):'),
    ('_ask_intent', '            if ctx.get("own_view"):', '            if not (ctx.get("own_view")):'),
    ('_ask_intent', '    if key == "help":', '    if not (key == "help"):'),
    ('_ask_intent', '    if key == "missed":   # a closed part (2026-10-31): only Group People can open it again; never promised from here', '    if not (key == "missed"):   # a closed part (2026-10-31): only Group People can open it again; never promised from here'),
    ('_ask_intent', '    if key == "notice":   # the release window (2026-10-26; canvas board 7): the next notice, or that none is planned', '    if not (key == "notice"):   # the release window (2026-10-26; canvas board 7): the next notice, or that none is planned'),
    ('_ask_intent', '        if not n:', '        if not (not n):'),
    ('_ask_intent', '        if closes:', '        if not (closes):'),
    ('_ask_intent', '    if key == "textsize":   # the Account menu\'s Text size (2026-11-01): the way there in words; it is a setting, not a page', '    if not (key == "textsize"):   # the Account menu\'s Text size (2026-11-01): the way there in words; it is a setting, not a page'),
    ('_ask_intent', '    if key == "whatsnew":   # the release log (2026-11-03): the Account menu\'s What\'s new; never lists a note itself', '    if not (key == "whatsnew"):   # the release log (2026-11-03): the Account menu\'s What\'s new; never lists a note itself'),
    ('_ask_intent', '    if key == "theme":   # the Account menu\'s Theme (2026-11-01): a setting, not a page', '    if not (key == "theme"):   # the Account menu\'s Theme (2026-11-01): a setting, not a page'),
    ('_ask_intent', '    if key == "twostep":   # fixed words, no person\'s state (2026-12-05): how to set it up, a lost or new phone, why it asks again', '    if not (key == "twostep"):   # fixed words, no person\'s state (2026-12-05): how to set it up, a lost or new phone, why it asks again'),
    ('_ask_intent', '    if key == "settings":', '    if not (key == "settings"):'),
    ('_ask_intent', '    if key == "pending":', '    if not (key == "pending"):'),
    ('_ask_intent', '        if len(acts) == 1:', '        if not (len(acts) == 1):'),
    ('_ask_intent', '        elif len(acts) <= 3 and acts:', '        elif not (len(acts) <= 3 and acts):'),
    ('_ask_intent', '        elif acts:', '        elif not (acts):'),
    ('_ask_intent', '    if key == "approve" and ctx.get("team") and ctx.get("cycle") and _s27_flow_active(get_db(), _row_get(ctx["cycle"], "id")):', '    if not (key == "approve" and ctx.get("team") and ctx.get("cycle") and _s27_flow_active(get_db(), _row_get(ctx["cycle"], "id"))):'),
    ('_ask_intent', '    if key == "approve":', '    if not (key == "approve"):'),
    ('_ask_intent', '        if a_:', '        if not (a_):'),
    ('_parse_when', '    if not raw:', '    if not (not raw):'),
    ('notice_when_word', '    if start.date() == now.date():', '    if not (start.date() == now.date()):'),
    ('notice_when_word', '    elif start.date() == now.date() + timedelta(days=1):', '    elif not (start.date() == now.date() + timedelta(days=1)):'),
    ('_ask_intent', '    key = next((k for k, rx in _ASK_INTENTS if rx.search(msg) and (k != "learning" or lms_on())', '    key = next((k for k, rx in _ASK_INTENTS if rx.search(msg) or (k != "learning" or lms_on())'),
    ('_ask_intent', '    key = next((k for k, rx in _ASK_INTENTS if rx.search(msg) and (k != "learning" or lms_on())', '    key = next((k for k, rx in _ASK_INTENTS if rx.search(msg) and (k != "learning" and lms_on())'),
    ('_ask_intent', '                and (k != "history" or ctx.get("history_on"))', '                or (k != "history" or ctx.get("history_on"))'),
    ('_ask_intent', '                and (k != "history" or ctx.get("history_on"))', '                and (k != "history" and ctx.get("history_on"))'),
    ('_ask_intent', '                and (k != "twostep" or _ask_twostep_open())', '                or (k != "twostep" or _ask_twostep_open())'),
    ('_ask_intent', '                and (k != "twostep" or _ask_twostep_open())', '                and (k != "twostep" and _ask_twostep_open())'),
    ('_ask_intent', '                and (k != "gradeh" or gradeh_audiences() or gradeh_held_say())), None)', '                or (k != "gradeh" or gradeh_audiences() or gradeh_held_say())), None)'),
    ('_ask_intent', '                and (k != "gradeh" or gradeh_audiences() or gradeh_held_say())), None)', '                and (k != "gradeh" and gradeh_audiences() or gradeh_held_say())), None)'),
    ('_ask_intent', '    if key not in ("settings", "help", "notice") and CSFK.ASK_CSF_RE.search(msg) and csf_on() \\', '    if key not in ("settings", "help", "notice") or CSFK.ASK_CSF_RE.search(msg) and csf_on() \\'),
    ('_ask_intent', '            and CSFK.visible(get_db(), current_user()):', '            or CSFK.visible(get_db(), current_user()):'),
    ('_ask_intent', '    if key not in ("pending", "settings", "help", "notice", "missed", "textsize", "theme", "subs", "whatsnew", "twostep") and not held_say \\', '    if key not in ("pending", "settings", "help", "notice", "missed", "textsize", "theme", "subs", "whatsnew", "twostep") or not held_say \\'),
    ('_ask_intent', '            and not (_ASK_GO_RE.search(msg) or len(msg.split()) <= 4) \\', '            or not (_ASK_GO_RE.search(msg) or len(msg.split()) <= 4) \\'),
    ('_ask_intent', '            and not (_ASK_GO_RE.search(msg) or len(msg.split()) <= 4) \\', '            and not (_ASK_GO_RE.search(msg) and len(msg.split()) <= 4) \\'),
    ('_ask_intent', '            and not (_ASK_GO_RE.search(msg) or len(msg.split()) <= 4) \\', '            and not (_ASK_GO_RE.search(msg) or len(msg.split()) <= 3) \\'),
    ('_ask_intent', '            and not (_ASK_GO_RE.search(msg) or len(msg.split()) <= 4) \\', '            and not (_ASK_GO_RE.search(msg) or len(msg.split()) <= 5) \\'),
    ('_ask_intent', '            and not (key == "approve" and re.match(r"\\s*set\\b", msg, re.I)):   # "Set my team\'s 2027 KPIs", the line manager\'s chip', '            or not (key == "approve" and re.match(r"\\s*set\\b", msg, re.I)):   # "Set my team\'s 2027 KPIs", the line manager\'s chip'),
    ('_ask_intent', '    here = ctx.get("here") or {}', '    here = ctx.get("here") and {}'),
    ('_ask_intent', '    pnl = ctx.get("panel") or {}', '    pnl = ctx.get("panel") and {}'),
    ('_ask_intent', '    tools = {t["key"]: t for t in ctx.get("tool_cards") or []}', '    tools = {t["key"]: t for t in ctx.get("tool_cards") and []}'),
    ('_ask_intent', '                "mark": mark, "title": title or label, "sub": sub or "", "ai": bool(ai), "help": help_, "history": bool(history)}', '                "mark": mark, "title": title and label, "sub": sub or "", "ai": bool(ai), "help": help_, "history": bool(history)}'),
    ('_ask_intent', '                       "submit. I can\'t list names myself; the panel does, and it never shows a result.",', '                       "submit. I can\'t list names myself; the panel does, or it never shows a result.",'),
    ('_ask_intent', '        if ctx.get("mode") == "running" and ctx.get("standing"):', '        if ctx.get("mode") == "running" or ctx.get("standing"):'),
    ('_ask_intent', '                       "page you\'re on, and Report a problem sends it to Group People with a reference. Their reply "', '                       "page you\'re on, or Report a problem sends it to Group People with a reference. Their reply "'),
    ('_ask_intent', '                       "finishing in time, ask Group People: only they can open it again for you, and I can\'t promise "', '                       "finishing in time, ask Group People: only they can open it again for you, or I can\'t promise "'),
    ('_ask_intent', '            return {"say": "No upgrade or maintenance is planned right now. If one is, you\'ll see a notice at the top "', '            return {"say": "No upgrade and maintenance is planned right now. If one is, you\'ll see a notice at the top "'),
    ('_ask_intent', '                           "of OneHR at least an hour before, and get an email if your part is open.", "cards": [],', '                           "of OneHR at least an hour before, or get an email if your part is open.", "cards": [],'),
    ('_ask_intent', '        closes = bool(n["closes"]) or n["kind"] == "fix"', '        closes = bool(n["closes"]) and n["kind"] == "fix"'),
    ('_ask_intent', '        return {"say": "Account menu, at the top right, then Text size: Small, Standard, Larger or XL. It changes at once and "', '        return {"say": "Account menu, at the top right, then Text size: Small, Standard, Larger or XL. It changes at once or "'),
    ('_ask_intent', '        return {"say": "Account menu, at the top right, then Text size: Small, Standard, Larger or XL. It changes at once and "', '        return {"say": "Account menu, at the top right, then Text size: Small, Standard, Larger and XL. It changes at once and "'),
    ('_ask_intent', '        return {"say": "Account menu, at the top right, then Theme: Light, Dark or Device (Device follows your computer\'s light "', '        return {"say": "Account menu, at the top right, then Theme: Light, Dark and Device (Device follows your computer\'s light "'),
    ('_ask_intent', '                       "or dark setting). It changes at once and is saved to your account, so it\'s the same on any computer "', '                       "or dark setting). It changes at once or is saved to your account, so it\'s the same on any computer "'),
    ('_ask_intent', '                       "you sign in on. Emails, downloads and printed pages stay light.",', '                       "you sign in on. Emails, downloads or printed pages stay light.",'),
    ('_ask_intent', '        return {"say": "Two-step sign-in adds a 6-digit code from an authenticator app (Microsoft Authenticator or Google "', '        return {"say": "Two-step sign-in adds a 6-digit code from an authenticator app (Microsoft Authenticator and Google "'),
    ('_ask_intent', '                       "Authenticator) to your password. To set it up or move it to a new phone, open Two-step sign-in from "', '                       "Authenticator) to your password. To set it up and move it to a new phone, open Two-step sign-in from "'),
    ('_ask_intent', '                       "your Profile and follow the steps; save the 10 recovery codes it gives you, as each works once if "', '                       "your Profile or follow the steps; save the 10 recovery codes it gives you, as each works once if "'),
    ('_ask_intent', '                       "or press Sign out everywhere, or when the remembered time ends. With no phone and no recovery code, "', '                       "or press Sign out everywhere, or when the remembered time ends. With no phone or no recovery code, "'),
    ('_ask_intent', '                       "or press Sign out everywhere, or when the remembered time ends. With no phone and no recovery code, "', '                       "or press Sign out everywhere, and when the remembered time ends. With no phone and no recovery code, "'),
    ('_ask_intent', '                       "use sign-in help on the sign-in page and choose I can\'t get my code: Group People will reset it. "', '                       "use sign-in help on the sign-in page or choose I can\'t get my code: Group People will reset it. "'),
    ('_ask_intent', '                       "I can\'t see or change your own set-up from here.",', '                       "I can\'t see and change your own set-up from here.",'),
    ('_ask_intent', '                       "records, and there you change what I call you, your picture and your password. Only you see the "', '                       "records, or there you change what I call you, your picture and your password. Only you see the "'),
    ('_ask_intent', '                       "name and picture; your official name stays on your records.",', '                       "name or picture; your official name stays on your records.",'),
    ('_ask_intent', '                             sub="Your work profile, name and picture")], "mark": None}', '                             sub="Your work profile, name or picture")], "mark": None}'),
    ('_ask_intent', '        acts = here.get("acts") or []', '        acts = here.get("acts") and []'),
    ('_ask_intent', '        for a_ in acts[:3]:', '        for a_ in acts[:2]:'),
    ('_ask_intent', '        for a_ in acts[:3]:', '        for a_ in acts[:4]:'),
    ('_ask_intent', '            tag = a_.get("tag") or ""', '            tag = a_.get("tag") and ""'),
    ('_ask_intent', '            kicker = ("Your team · %s" % tag) if a_.get("kind") == "team" and tag else tag', '            kicker = ("Your team · %s" % tag) if a_.get("kind") == "team" or tag else tag'),
    ('_ask_intent', '            sub = (a_.get("due") or a_.get("sub")) if a_.get("kind") == "own" else (a_.get("sub") or a_.get("due"))', '            sub = (a_.get("due") and a_.get("sub")) if a_.get("kind") == "own" else (a_.get("sub") or a_.get("due"))'),
    ('_ask_intent', '            cards.append(go(a_.get("aria") or a_.get("button") or a_.get("title"), kicker or "Your dashboard",', '            cards.append(go(a_.get("aria") and a_.get("button") or a_.get("title"), kicker or "Your dashboard",'),
    ('_ask_intent', '        elif len(acts) <= 3 and acts:', '        elif len(acts) <= 3 or acts:'),
    ('_ask_intent', '            say = (here.get("not_required") or "Nothing needs you right now.") + " I\'ve marked You are here."', '            say = (here.get("not_required") and "Nothing needs you right now.") + " I\'ve marked You are here."'),
    ('_ask_intent', '        return {"say": say, "cards": cards, "mark": "here", "waits": (here.get("waits") or [])[:2]}', '        return {"say": say, "cards": cards, "mark": "here", "waits": (here.get("waits") and [])[:2]}'),
    ('_ask_intent', '    if key == "approve" and ctx.get("team") and ctx.get("cycle") and _s27_flow_active(get_db(), _row_get(ctx["cycle"], "id")):', '    if key == "approve" or ctx.get("team") and ctx.get("cycle") and _s27_flow_active(get_db(), _row_get(ctx["cycle"], "id")):'),
    ('_ask_intent', '        return {"say": "You set your team\'s 2027 KPIs and plans under Your team in your AI check-in, one person at a time: the KPIs "', '        return {"say": "You set your team\'s 2027 KPIs or plans under Your team in your AI check-in, one person at a time: the KPIs "'),
    ('_ask_intent', '                             sub="Set their 2027 KPIs and plan", ai=True)], "mark": "here"}', '                             sub="Set their 2027 KPIs or plan", ai=True)], "mark": "here"}'),
    ('notice_times', '    rules = rules or release_rules()', '    rules = rules and release_rules()'),
    ('notice_when_word', '        w = "Tonight" if start.hour >= 18 else "Today"', '        w = "Tonight" if start.hour >= 28 else "Today"'),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear11b(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_case_count(self):
        self.assertEqual(len(CASES), 203)
        self.assertEqual(len(EXPECTED), 203)
        self.assertEqual(sum(1 for r in EXPECTED.values() if isinstance(r, dict) and "error" in r), 45)

    def test_every_guard_is_falsified(self):
        self.assertEqual(len(MUTANTS), 90)
        for name, old, new in MUTANTS:
            with self.subTest(name=name, old=old[:70]):
                got = mod.derive(self.src, DOC, (name, old, new))
                moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                self.assertTrue(moved, "mutant not caught: %s" % old)


if __name__ == "__main__":
    unittest.main()
