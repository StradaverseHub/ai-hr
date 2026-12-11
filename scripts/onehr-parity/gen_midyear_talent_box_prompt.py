#!/usr/bin/env python3
"""Write OneHR's Talent Box assistant prompt words (app.py at cc994df2) as JSON for midyear-talent-box-prompt.ts (Mid-Year slice 12b-ii).

Covers `_talent_box_system` (64376), `_tb_bu_system` (64486), `_tb_group_system` (64543) and the helpers they call
(`_tb_limits_bits` 63981, `_tb_limits_brief` 63992, `_tb_round_pat_words` 110304, `_tb_round_brief` 110310, `_tb_r1_brief` 64344).
Each fixed paragraph is the ONE string constant of its function that starts with the prefix in SPEC (a leading = means
equal; an optional 4th item picks the n-th match in source order when a word repeats); a prefix that matches none or the
wrong count fails the run. Words are never typed by hand (the joins, "-" and the plural "s" are glue, typed in the .ts).
The module constants in WHOLE are read with ast.literal_eval. `_late_agent_note` and the three shared rules
(`_READ_REMARKS_RULE`, `_MOVE_ASK_RULE`, `_PAST_TALENT_BRIEF`) are NOT here: midyear-leader-prompt-source.json holds them.
`--check` fails when the committed JSON is not what this script writes.

Usage: gen_midyear_talent_box_prompt.py [--check]
"""
import ast
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "packs", "performance", "onehr", "midyear-talent-box-prompt-source.json")
SHA = "cc994df2"
ONEHR = os.environ.get("ONEHR_CHECKOUT", os.path.join(HERE, "..", "..", "..", "..", "leadership-360-staging"))

S = "_talent_box_system"
B = "_tb_bu_system"
G = "_tb_group_system"
LB = "_tb_limits_bits"
LF = "_tb_limits_brief"
RP = "_tb_round_pat_words"
RB = "_tb_round_brief"
R1 = "_tb_r1_brief"
SPEC = (
    # ---- the ratio on screen
    ("bitFmt", LB, "%s %d (target"),
    ("bitNeed", LB, "=, needs %d more"),
    ("bitOver", LB, "=, %d over, FULL"),
    ("bitFull", LB, "=, FULL"),
    ("bitFits", LB, "=, fits"),
    ("limFree", LF, "=%s %d"),
    ("limHead", LF, "TALENT STATUS RATIO Group People set"),
    ("limThisUnit", LF, "=this unit"),
    ("limNoLimit", LF, "No limit (not checked"),
    ("limToLock", LF, "TO LOCK: %s"),
    ("limFits", LF, "=It fits: it can be locked. "),
    ("limSpecial", LF, " SPECIAL PASS:"),
    # ---- Round 2
    ("patWords", RP, "PAT %s forecast"),
    ("patNotEntered", RP, "=not entered", 0),
    ("patNormal", RP, "=Normal", 0),
    ("r2Line", RB, "=%s: %s; %s"),
    ("r2Open", RB, "open, lock by %s"),
    ("r2Due", RB, "closed on %s: Group People finish it"),
    ("r2Locked", RB, "locked by you on %s"),
    ("r2Day", RB, "=the day", 0),
    ("r2Intro", RB, "TALENT BOX ROUND 2:"),
    ("r2Bar", RB, "THE CALIBRATION BAR"),
    ("r2Suggest", RB, "SUGGEST WITH AI"),
    ("r2OnTab1", RB, "ON SCREEN NOW: %s, Calibration round 1"),
    ("r2OnLocked1", RB, "=, locked "),
    ("r2OnOpen", RB, "ON SCREEN NOW: %s, Calibration round 2, OPEN"),
    ("r2OnDue", RB, "ON SCREEN NOW: %s, Calibration round 2, CLOSED"),
    ("r2OnLocked", RB, "ON SCREEN NOW: %s, Calibration round 2, LOCKED"),
    ("r2NoUnit", RB, "The unit on screen is not one of those"),
    # ---- round 1 pre-calibration
    ("r1Brief", R1, "PRE-CALIBRATED BY AI (round 1)"),
    # ---- the BG CEO's prompt
    ("none", S, "=There is no Talent Box scope here."),
    ("boxKey", S, "=%s performance / %s potential", 0),
    ("bgStage", S, "STAGE -- TALENT BOX CALIBRATION: help them, the BG CEO of"),
    ("bgScopeDefault", S, "=their business group"),
    ("bgOnScreen", S, "ON SCREEN: %s. THE BOXES NOW"),
    ("bgWholeBg", S, "=the whole business group"),
    ("people", S, "=THE PEOPLE (by box):\n"),
    ("bgDefault", S, "ON A DEFAULT BAND"),
    ("bgUnits", S, "BUSINESS UNITS (the box shows ONE"),
    ("bgUnitFmt", S, "=%s -- %s"),
    ("bgUnitGp", S, "=locked by Group People for you"),
    ("bgUnitYou", S, "=locked by you"),
    ("bgUnitOpen", S, "=not locked yet"),
    ("bgUnitTbx", S, " (%s's Talent Box is still open"),
    ("bgUnitBu", S, " (its BU CEO hasn't locked yet"),
    ("bgLock", S, "THE LOCK is per business unit"),
    ("bgTools", S, 'TOOLS for "action": show_box{} (brings'),
    ("bgMoving", S, "MOVING SOMEONE:"),
    ("bgLocking", S, "LOCKING:"),
    ("bgSwitching", S, "SWITCHING BUSINESS UNIT:"),
    ("bgAbout", S, "ABOUT A PERSON:"),
    ("bgAnon", S, "360 ANONYMITY"),
    ("bgOffline", S, "RATED OFFLINE:"),
    ("bgLockedNote", S, "=NOTE: this Talent Box is LOCKED. Do not move anyone -- explain warmly and answer questions."),
    ("bgBuLocked", S, "NOTE: %s is LOCKED%s"),
    ("bgBuLockedGp", S, " (Group People locked it for them"),
    # ---- a named calibrator's / BU CEO's third step
    ("buStage", B, "STAGE -- TALENT BOX: help them, a calibrator named"),
    ("buScopeDefault", B, "=their group"),
    ("buOnScreen", B, "ON SCREEN: %s. THE BOXES NOW"),
    ("buWholeGroup", B, "=their whole group"),
    ("buPeople", B, "=THE PEOPLE (by box):\n"),
    ("buDefault", B, "ON A DEFAULT BAND"),
    ("buLockTbx", B, "THE LOCK: Group People has already locked"),
    ("buLockPlain", B, "THE LOCK covers their whole group at once, both axes, and the Lock opens only"),
    ("buTools", B, 'TOOLS for "action": show_box{}'),
    ("buMoving", B, "MOVING SOMEONE:"),
    ("buLocking", B, "LOCKING:"),
    ("buFitsTbx", B, "=the talent status ratio fits"),
    ("buFitsBoth", B, "=both curves fit"),
    ("buLockTail", B, ". NEVER claim you locked anything"),
    ("buAbout", B, "ABOUT A PERSON:"),
    ("buAnon", B, "360 ANONYMITY"),
    ("buOffline", B, "RATED OFFLINE:"),
    ("buBothLocked", B, "NOTE: this Talent Box is LOCKED and with their BG CEO"),
    # ---- a Group Chief's
    ("gStage", G, "STAGE -- TALENT BOX CALIBRATION FOR A GROUP CHIEF"),
    ("gGroups", G, "THEIR GROUPS: they call"),
    ("gGroupFmt", G, "=%s (%s, %s)"),
    ("gGroupLocked", G, "=locked"),
    ("gGroupOpen", G, "=not locked"),
    ("gBoxes", G, "=THE BOXES NOW:\n"),
    ("gPeople", G, "=THE PEOPLE (by box):\n"),
    ("gDiffers", G, "WHERE THEIR BOX DIFFERS"),
    ("gDefault", G, "ON A DEFAULT BAND"),
    ("gLock", G, "THE LOCK covers the whole group at once"),
    ("gTools", G, 'TOOLS for "action": show_box{}'),
    ("gMoving", G, "MOVING SOMEONE:"),
    ("gLocking", G, "LOCKING:"),
    ("gAbout", G, "ABOUT A PERSON:"),
    ("gAnon", G, "360 ANONYMITY"),
    ("gOffline", G, "RATED OFFLINE:"),
    ("gLockedNote", G, "NOTE: this Talent Box is LOCKED. Do not move anyone"),
)
WHOLE = (("profileToolBrief", "_PROFILE_TOOL_BRIEF"), ("inboxBrief", "_TB_INBOX_BRIEF"),
         ("viewAllBrief", "_TB_VIEWALL_BRIEF"), ("sourceLabel", "TALENT_SOURCE_LABEL"))


def source():
    return subprocess.run(["git", "-C", ONEHR, "show", "%s:app.py" % SHA], check=True, capture_output=True,
                          text=True).stdout


def build(src):
    tree = ast.parse(src)
    funcs = {n.name: n for n in tree.body if isinstance(n, ast.FunctionDef)}
    text, lines = {}, {}
    for item in SPEC:
        key, fn, prefix = item[:3]
        nth = item[3] if len(item) > 3 else None
        hits = sorted((n for n in ast.walk(funcs[fn]) if isinstance(n, ast.Constant) and isinstance(n.value, str)
                       and ((n.value == prefix[1:]) if prefix.startswith("=") else n.value.startswith(prefix))),
                      key=lambda n: (n.lineno, n.col_offset))
        if nth is None and len(hits) != 1:
            raise SystemExit("spec %r: %d constants in %s match %r (need exactly 1; a leading = means equal)" % (key, len(hits), fn, prefix))
        if nth is not None and len(hits) <= nth:
            raise SystemExit("spec %r: only %d constants in %s match %r" % (key, len(hits), fn, prefix))
        pick = hits[nth or 0]
        text[key] = pick.value
        lines[key] = pick.lineno
    whole, wl = {}, {}
    for key, py in WHOLE:
        for n in tree.body:
            if isinstance(n, ast.Assign) and len(n.targets) == 1 and getattr(n.targets[0], "id", None) == py:
                whole[key] = ast.literal_eval(n.value)
                wl[key] = n.lineno
        if key not in whole:
            raise SystemExit("missing %s" % py)
    return {"sha": SHA, "note": "GENERATED by scripts/onehr-parity/gen_midyear_talent_box_prompt.py. Do not edit by hand.",
            "text": text, "lines": lines, **whole, "wholeLines": wl}


def render(src):
    return json.dumps(build(src), ensure_ascii=False, indent=1) + "\n"


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    text = render(source())
    if "--check" in argv:
        with open(OUT, encoding="utf-8") as fh:
            same = fh.read() == text
        print("midyear-talent-box-prompt-source.json is %s" % ("current" if same else "STALE: re-run gen_midyear_talent_box_prompt.py"))
        return 0 if same else 1
    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write(text)
    print("wrote %s" % os.path.relpath(OUT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
