#!/usr/bin/env python3
"""Write OneHR's journey-agent prompt words (app.py at cc994df2) as JSON for midyear-journey-prompt.ts (Mid-Year slice 7d).

Each fixed paragraph of `_journey_agent_system` (app.py 78704), `_journey_gradeh_prompt` (78230), `_journey_oneway_prompt`
(78673) and `_fb_remark_why` (77333) is the ONE string constant of that function that starts with the prefix given in SPEC;
a prefix that matches none or more than one fails the run. Words are never typed by hand. `_CHAIR_MINE_BRIEF`,
`_WIDGET_HERE_LINE`, `_JOURNEY_STATE_WORD` and `_S27_MAIL_OFF` are read whole with ast.literal_eval.
`--check` fails when the committed JSON is not what this script writes.

Usage: gen_midyear_journey_prompt.py [--check]
"""
import ast
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "packs", "performance", "onehr", "midyear-journey-prompt-source.json")
SHA = "cc994df2"
ONEHR = os.environ.get("ONEHR_CHECKOUT", os.path.join(HERE, "..", "..", "..", "..", "leadership-360-staging"))

J = "_journey_agent_system"
G = "_journey_gradeh_prompt"
O = "_journey_oneway_prompt"
F = "_fb_remark_why"
SPEC = (
    ("intro", J, "You are OneHR's review assistant"),
    ("voice", J, "VOICE, this matters"),
    ("about", J, "ABOUT THEM (use these"),
    ("aboutAsk", J, "\nIf they ask a simple factual question"),
    ("journey", J, "THE JOURNEY, and where"),
    ("current", J, "You are currently helping with"),
    ("switch", J, "SWITCH LINES ARE THE SYSTEM'S"),
    ("locked", J, "LOCKED PARTS:"),
    ("notWorking", J, "SOMETHING NOT WORKING"),
    ("whatsNew", J, "WHAT'S NEW"),
    ("signinMfa", J, "SIGN-IN AND TWO-STEP SIGN-IN"),
    ("signinPlain", J, "SIGN-IN: a question about signing in"),
    ("history", J, "HISTORY: a cycle that has closed"),
    ("early", J, "A LEADER'S PART OPENED EARLY"),
    ("searchKb", J, "You can also call search_kb"),
    ("stageHead", J, "--- THE CURRENT STAGE: %s ---"),
    ("doneRemaining", J, "DONE HERE: the current part (%s) is complete. Briefly"),
    ("doneNone", J, "DONE HERE: the current part (%s) is complete and nothing"),
    ("doneManager", J, " They also MANAGE a team"),
    ("moreTime", J, "MORE TIME:"),
    ("order", J, "ORDER: their Career Plan"),
    ("modsYe", J, "Performance Management (PM), Talent"),
    ("modsMy", J, "Performance Management (PM) and Talent"),
    ("orderYe", J, "their KPI check-in and the TM parts"),
    ("orderMy", J, "this Mid-Year round is"),
    ("team", J, " If they manage a team or calibrate"),
    ("teamCalib", J, ", and %s for calibration"),
    ("opening", J, "OPENING -- this is the very START"),
    ("openYe", J, "their development plan"),
    ("openMy", J, "their talent review"),
    ("flowYe", J, "=PM -> TM -> IDP"),
    ("flowMy", J, "=PM -> TM"),
    ("crossStage", J, "CROSS-STAGE TOOLS for"),
    ("signingOff", J, "SIGNING OFF (one card per part"),
    ("signCp27", J, " ('Save' for the Career Plan, which has"),
    ("signCpOld", J, " ('Save & share' for the Career Plan)"),
    ("signOrCp", J, " or the Career Plan"),
    ("signCpNever", J, " The Career Plan is never submitted"),
    ("savedReflection", J, "JUST SAVED: the person has just saved their reflection"),
    ("savedFeedback", J, "JUST SAVED: the person has just saved their 360 answers"),
    ("nextEvaluate", J, "some behaviours are still unanswered"),
    ("nextRemark", J, "every behaviour is answered and %s, so STEP 2"),
    ("nextSubmit", J, "every behaviour is answered and no remark"),
    ("allDeveloping", J, "every one is marked Developing"),
    ("ratingHigh", J, "the rating is high"),
    ("ackFallback", J, "acknowledge in one line"),
    ("submittedHead", J, "JUST SUBMITTED:"),
    ("subNone", J, ": every colleague is now submitted"),
    ("subEvaluate", J, ": the CURRENT colleague is now %s, the next one still to do, and"),
    ("subOther", J, ": the CURRENT colleague is now %s, the next one still to do -- say"),
    ("subDefault", J, " in their review"),
    ("onewayTail", O, "Never say who is in which talent status"),
    ("onewayNoCycle", O, "YOUR HISTORY shows each year's talent status"),
    ("onewayCycle", O, "THE 2027 EARLY YEAR IS ONE-WAY%s"),
    ("onewayOpen", O, " and is open now"),
    ("ghLm", G, "They appraise Grade H staff"),
    ("ghHodDept", G, "They calibrate their Grade H people, potential first and then performance, under"),
    ("ghHodNoDept", G, "They calibrate their Grade H people, potential first and then performance, from"),
    ("ghHodTail", G, " Their Grade H people are the ones"),
    ("ghBuceo", G, "They calibrate their unit's Grade H"),
    ("ghStaff", G, "They are themselves on the Grade H list"),
    ("ghOffline", G, "They are on the Grade H list and were appraised offline"),
    ("ghRoom", G, "The Grade H calibration page opens"),
    ("ghHead", G, "GRADE H APPRAISAL (a separate"),
    ("ghTail", G, " Never say or guess any Grade H person's rating"),
    ("whyAllDeveloping", F, "marking every behaviour for %s as Developing"),
    ("whyHigh", F, "a high score needs sufficient evidence"),
)
WHOLE = (("chairMineBrief", "_CHAIR_MINE_BRIEF"), ("widgetHereLine", "_WIDGET_HERE_LINE"),
         ("stateWord", "_JOURNEY_STATE_WORD"), ("mailOff", "_S27_MAIL_OFF"))


def source():
    return subprocess.run(["git", "-C", ONEHR, "show", "%s:app.py" % SHA], check=True, capture_output=True,
                          text=True).stdout


def build(src):
    tree = ast.parse(src)
    funcs = {n.name: n for n in tree.body if isinstance(n, ast.FunctionDef)}
    text, lines = {}, {}
    for key, fn, prefix in SPEC:
        hits = [n for n in ast.walk(funcs[fn]) if isinstance(n, ast.Constant) and isinstance(n.value, str)
                and ((n.value == prefix[1:]) if prefix.startswith("=") else n.value.startswith(prefix))]
        if len(hits) != 1:
            raise SystemExit("spec %r: %d constants in %s start with %r (need exactly 1; a leading = means equal)" % (key, len(hits), fn, prefix))
        text[key] = hits[0].value
        lines[key] = hits[0].lineno
    names = {n.targets[0].id: ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign)
             and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name) and n.targets[0].id.startswith("REVIEW_STATE_")}
    whole, wl = {}, {}
    for key, py in WHOLE:
        for n in tree.body:
            if isinstance(n, ast.Assign) and len(n.targets) == 1 and getattr(n.targets[0], "id", None) == py:
                whole[key] = eval(compile(ast.Expression(n.value), py, "eval"), {"__builtins__": {}}, names)  # literals + REVIEW_STATE_* only
                wl[key] = n.lineno
        if key not in whole:
            raise SystemExit("missing %s" % py)
    return {"sha": SHA, "note": "GENERATED by scripts/onehr-parity/gen_midyear_journey_prompt.py. Do not edit by hand.",
            "text": text, "lines": lines, **whole, "wholeLines": wl}


def render(src):
    return json.dumps(build(src), ensure_ascii=False, indent=1) + "\n"


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    text = render(source())
    if "--check" in argv:
        with open(OUT, encoding="utf-8") as fh:
            same = fh.read() == text
        print("midyear-journey-prompt-source.json is %s" % ("current" if same else "STALE: re-run gen_midyear_journey_prompt.py"))
        return 0 if same else 1
    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write(text)
    print("wrote %s" % os.path.relpath(OUT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
