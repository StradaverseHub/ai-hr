#!/usr/bin/env python3
"""Write OneHR's leader-agent prompt words (app.py at cc994df2) as JSON for midyear-leader-prompt.ts (Mid-Year slice 9b).

Covers `_dept_review_system` (102879), `_pm_calib_assist_system` (103017), `_gh_agent_system` (196292) and the small notes
they call (`_late_agent_note`, `_calib_tbox_prompt_note`, `_calib_multi_bu_prompt`). Each fixed paragraph is the ONE string
constant of its function that starts with the prefix in SPEC (a leading = means equal; an optional 4th item picks the n-th
match in source order when a word repeats); a prefix that matches none or the wrong count fails the run. Words are never
typed by hand. The module constants in WHOLE are read with ast.literal_eval. `--check` fails when the committed JSON is
not what this script writes.

Usage: gen_midyear_leader_prompt.py [--check]
"""
import ast
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "packs", "performance", "onehr", "midyear-leader-prompt-source.json")
SHA = "cc994df2"
ONEHR = os.environ.get("ONEHR_CHECKOUT", os.path.join(HERE, "..", "..", "..", "..", "leadership-360-staging"))

D = "_dept_review_system"
C = "_pm_calib_assist_system"
H = "_gh_agent_system"
L = "_late_agent_note"
T = "_calib_tbox_prompt_note"
M = "_calib_multi_bu_prompt"
SPEC = (
    ("deptIntro", D, "You are OneHR's department-review assistant"),
    ("deptVoice", D, "VOICE: never repeat"),
    ("deptStage", D, "STAGE -- the %s DEPARTMENT REVIEW"),
    ("deptRosterHead", D, "The people in the department"),
    ("deptPotClause", D, "; potential_score"),
    ("deptRosterEnd", D, "=):\n"),
    ("deptTools", D, 'TOOLS for "action": explain_person'),
    ("deptToolsRecord", D, " (record a band"),
    ("deptFinish", D, "THE FINISH: when they're done"),
    ("deptAnon", D, "360 ANONYMITY"),
    ("deptNotePre", D, "=NOTE: "),
    ("deptNotePost", D, " Do not move anyone"),
    ("deptSubmitted", D, "NOTE: this department review is already SUBMITTED"),
    ("deptKindPm", D, "=performance"),
    ("deptKindPot", D, "=potential", 0),
    ("deptBandsPm", D, "Unacceptable / Below"),
    ("deptBandsPot", D, "=Low / Mid / High"),
    ("deptMovePm", D, "=move_band{subject, band, justification}"),
    ("deptMovePot", D, "move_band{subject, band, justification} (band"),
    ("calIntro", C, "You are OneHR's performance-calibration assistant"),
    ("calVoice", C, "VOICE: never repeat"),
    ("calFramework", C, "THE FRAMEWORK:"),
    ("calBreach", C, "Bands OUTSIDE tolerance"),
    ("calSpecial", C, " SPECIAL PASS:"),
    ("calWithin", C, "=The spread is currently WITHIN the framework."),
    ("calRoster", C, "The people in this scope"),
    ("calHelp", C, "HOW TO HELP:"),
    ("calTools", C, 'TOOLS for "action": show_distribution'),
    ("calPinned", C, "The distribution + roster are ALWAYS PINNED"),
    ("calCurveFirst", C, "THE CURVE FIRST"),
    ("calFinish", C, "THE FINISH: when the spread"),
    ("calLocked", C, "NOTE: this scope is already LOCKED"),
    ("calPastTalent", C, "ALSO A TOOL: past_talent"),
    ("calTierWord", C, "=business unit"),
    ("calPerson", C, "=person"),
    ("calPeople", C, "=people"),
    ("tboxStep", T, "THEIR THIRD STEP"),
    ("tboxNextPotential", T, "=Potential"),
    ("tboxNextBox", T, "=the Talent Box"),
    ("multiPerSize", M, "one person per unit"),
    ("multiPerOther", M, "=the allowance once per unit"),
    ("multiNote", M, " THIS GROUP'S PEOPLE SIT"),
    ("lateNote", L, "MORE TIME:"),
    ("ghHodWho", H, "You are AI+, helping a Head of Department"),
    ("ghHodTools", H, "gh_curve{} (the department's curve"),
    ("ghHodState", H, "%d of %d changed or agreed"),
    ("ghSubmitted", H, "=Submitted."),
    ("ghNotSubmitted", H, "Not submitted yet."),
    ("ghOff", H, "=Off the curve: "),
    ("ghFits", H, "=The spread fits the curve."),
    ("ghBuWho", H, "You are AI+, helping a BU CEO"),
    ("ghBuTools", H, "gh_box_summary{} (each box"),
    ("ghSigned", H, "=Signed off."),
    ("ghNotSigned", H, "=Not signed off."),
    ("ghOnp", H, " On screen now:"),
    ("ghRules", H, "RULES. Every number"),
    ("ghNow", H, "=NOW: "),
    ("ghTools", H, "=TOOLS: "),
)
WHOLE = (("deptRules", "_DEPT_REVIEW_RULES"), ("deptMy", "_DEPT_REVIEW_MY"),
         ("deptReeditNote", "DEPT_REVIEW_REEDIT_NOTE"), ("readRemarksRule", "_READ_REMARKS_RULE"),
         ("moveAskRule", "_MOVE_ASK_RULE"), ("pastTalentBrief", "_PAST_TALENT_BRIEF"),
         ("ghFitAxisName", "_GH_FIT_AXIS_NAME"), ("pmLabelNames", "PM_LABEL_NAMES"))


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
    return {"sha": SHA, "note": "GENERATED by scripts/onehr-parity/gen_midyear_leader_prompt.py. Do not edit by hand.",
            "text": text, "lines": lines, **whole, "wholeLines": wl}


def render(src):
    return json.dumps(build(src), ensure_ascii=False, indent=1) + "\n"


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    text = render(source())
    if "--check" in argv:
        with open(OUT, encoding="utf-8") as fh:
            same = fh.read() == text
        print("midyear-leader-prompt-source.json is %s" % ("current" if same else "STALE: re-run gen_midyear_leader_prompt.py"))
        return 0 if same else 1
    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write(text)
    print("wrote %s" % os.path.relpath(OUT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
