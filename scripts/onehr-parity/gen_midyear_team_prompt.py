#!/usr/bin/env python3
"""Write OneHR's TEAM-chat prompt words (app.py at cc994df2) as JSON for midyear-team-prompt.ts (Mid-Year slice 9a).

Each fixed paragraph of `_journey_team_agent_system` (app.py 86747) and `_journey_team_stage_task` (86352) is the string
constant of that function that starts with the prefix given in SPEC (a leading = means equal). A prefix that matches
nothing fails the run; one that matches several constants is accepted only when they are all the SAME text ("n/a",
"(none)"). Words are never typed by hand. The constants the prompt reads (`_MCHAT_SCOPED_STAGES`, `_TEAM_DIRECT_STAGES`,
`_PROFILE_TOOL_TIERS`, `BU_TBOX_STAGE`, the two manager rules, the two label maps) are read whole, and `_VIEW_TIER` is
derived from `_LEADER_VIEWS` the way app.py does (62643).
`--check` fails when the committed JSON is not what this script writes.

Usage: gen_midyear_team_prompt.py [--check]
"""
import ast
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "packs", "performance", "onehr", "midyear-team-prompt-source.json")
SHA = "cc994df2"
ONEHR = os.environ.get("ONEHR_CHECKOUT", os.path.join(HERE, "..", "..", "..", "..", "leadership-360-staging"))

A = "_journey_team_agent_system"
S = "_journey_team_stage_task"
SPEC = (
    # ---- the framing, people and parts (A)
    ("introDept", A, "You are OneHR's department-review assistant"),
    ("introLead", A, "You are OneHR's calibration assistant"),
    ("introMgr", A, "You are OneHR's review assistant"),
    ("introMgrCalib", A, ", and calibrate their scope's performance bands"),
    ("tierHod", A, "=a Head of Department"),
    ("tierBuceo", A, "=a BU CEO"),
    ("tierBgceo", A, "=a BG CEO"),
    ("tierGroup", A, "=a Group Chief"),
    ("tierOther", A, "=a leader"),
    ("scopeDefault", A, "=their scope"),
    ("deptDefault", A, "=their department"),
    ("voice", A, "VOICE: never repeat"),
    ("peopleDept", A, "THE PEOPLE in this department review"),
    ("peopleLead", A, "THE PEOPLE in this calibration"),
    ("peopleMgr", A, "THEIR TEAM for this part"),
    ("partsHead", A, "=THE REVIEW HAS %d PARTS: "),
    ("partsTail", A, ". You are on %s, reviewing %s."),
    ("nobodyPicked", A, "=-- nobody picked yet --"),
    ("reviewWord", A, "=the review"),
    ("summaryScreen", A, "ON SCREEN NOW: the TEAM SUMMARY"),
    ("ownTable", A, "ON SCREEN NOW: %s's own table."),
    ("focusedPerson", A, "=the focused person"),
    ("lockPermanent", A, "LOCKING IS PERMANENT"),
    ("overview", A, "TEAM OVERVIEW"),
    ("profilesTool", A, "THEIR PEOPLE'S PROFILES -- questions about someone in the box's role"),
    ("profilesList", A, "THEIR PEOPLE'S PROFILES -- questions about these people's role"),
    ("partHead", A, "--- THE CURRENT PART: %s ---"),
    ("allDoneNext", A, "ALL REVIEWED: every one of their direct reports' %s is done. Say so"),
    ("allDoneLast", A, "ALL REVIEWED: every one of their direct reports' %s is done, and it is the last"),
    ("opening", A, "OPENING -- the very start"),
    ("yourTeam", A, "=your team"),
    ("afterLocks", A, "AFTER THE LOCKS"),
    ("cross", A, "CROSS-CUTTING TOOLS"),
    ("scopeTail", A, "For this MANAGER, their direct reports' profile facts"),
    # ---- the current part's task (S)
    ("noCalibScope", S, "There is no calibration scope"),
    ("calibHead", S, "STAGE -- CALIBRATION (talk"),
    ("noPotScope", S, "There is no potential calibration scope"),
    ("noReport", S, "No team member is picked yet"),
    ("notCounted", S, "set as not relevant by you: "),
    ("pmLocked", S, "STAGE -- PM KPI REVIEW for %s: YOUR REVIEW OF %s IS LOCKED"),
    ("pmModerate", S, "STAGE -- PM KPI REVIEW for %s. Moderate"),
    ("pmLockedNote", S, "YOUR REVIEW OF %s IS LOCKED"),
    ("none", S, "=(none)"),
    ("noneWritten", S, "=(none written)"),
    ("notGenerated", S, "=(not generated yet)"),
    ("na", S, "=n/a"),
    ("required", S, "=REQUIRED"),
    ("optional", S, "=optional"),
    ("stateReady", S, "=ready to approve"),
    ("stateApproved", S, "=already approved"),
    ("stateNotRated", S, "=not all rated yet"),
    ("notSubmitted", S, "=not submitted"),
    ("tmNotSubmitted", S, "STAGE -- TM COMPETENCY REVIEW for %s: they have NOT SUBMITTED"),
    ("tmBands", S, "Their potential band from the competency assessment alone"),
    ("verdict", S, "Verdict: %s -- %s. "),
    ("tmApproved", S, "STAGE -- TM COMPETENCY REVIEW for %s: YOU APPROVED IT"),
    ("tmApprovedTail", S, "Nothing can change; never offer to override"),
    ("tmActive", S, "STAGE -- TM COMPETENCY REVIEW for %s (their self-assessment is"),
    ("tmOverride", S, "Override any competency with set_competency"),
    ("tmRemarkMoves", S, "their calls move this person's potential band"),
    ("tmRemarkStays", S, "their calls leave the potential band"),
    ("them", S, "=them"),
    ("planInsight", S, "THE INSIGHT ON THEIR PLAN"),
    ("planMissed", S, "STAGE -- IDP REVIEW for %s: their Career Plan deadline"),
    ("planNotShared", S, "STAGE -- IDP REVIEW for %s: their development plan is NOT SHARED"),
    ("planClosed", S, "STAGE -- IDP REVIEW for %s: their plan is CLOSED"),
    ("planLmWrites", S, "STAGE -- IDP REVIEW for %s: their LINE MANAGER writes"),
    ("planSaved", S, "STAGE -- IDP REVIEW for %s: YOUR overall remark on their plan is SAVED"),
    ("planMain", S, "STAGE -- IDP REVIEW for %s (their plan is %s)"),
)
WHOLE = (("teamProfileFields", "_TEAM_PROFILE_FIELDS"), ("mchatScopedStages", "_MCHAT_SCOPED_STAGES"), ("teamDirectStages", "_TEAM_DIRECT_STAGES"),
         ("profileToolTiers", "_PROFILE_TOOL_TIERS"), ("buTboxStage", "BU_TBOX_STAGE"),
         ("nrMgrRule", "_NR_MGR_RULE"), ("ratingLineMgrRule", "_RATING_LINE_MGR_RULE"),
         ("perfVerdictLabel", "_PERF_VERDICT_LABEL"), ("idpFitLabel", "_IDP_FIT_LABEL"))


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
        if not hits or len({n.value for n in hits}) != 1:
            raise SystemExit("spec %r: %d constants (%d different) in %s start with %r (need one text; a leading = means equal)"
                             % (key, len(hits), len({n.value for n in hits}), fn, prefix))
        hits.sort(key=lambda n: n.lineno)
        text[key] = hits[0].value
        lines[key] = hits[0].lineno
    assigns = {n.targets[0].id: n for n in tree.body if isinstance(n, ast.Assign) and len(n.targets) == 1
               and isinstance(n.targets[0], ast.Name)}

    def ev(py, names):
        if py not in assigns:
            raise SystemExit("missing %s" % py)
        return eval(compile(ast.Expression(assigns[py].value), py, "eval"), {"__builtins__": {}}, names)  # literals only

    names = {"BU_TBOX_STAGE": ev("BU_TBOX_STAGE", {})}
    whole, wl = {}, {}
    for key, py in WHOLE:
        whole[key] = ev(py, names)
        wl[key] = assigns[py].lineno
    views = ev("_LEADER_VIEWS", names)   # _VIEW_TIER = {v: t for v, t, _s, _l in _LEADER_VIEWS} (app.py 62643)
    whole["viewTier"] = {v: t for v, t, _s, _l in views}
    wl["viewTier"] = assigns["_VIEW_TIER"].lineno
    whole = {k: (list(v) if isinstance(v, tuple) else v) for k, v in whole.items()}
    return {"sha": SHA, "note": "GENERATED by scripts/onehr-parity/gen_midyear_team_prompt.py. Do not edit by hand.",
            "text": text, "lines": lines, **whole, "wholeLines": wl}


def render(src):
    return json.dumps(build(src), ensure_ascii=False, indent=1) + "\n"


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    text = render(source())
    if "--check" in argv:
        with open(OUT, encoding="utf-8") as fh:
            same = fh.read() == text
        print("midyear-team-prompt-source.json is %s" % ("current" if same else "STALE: re-run gen_midyear_team_prompt.py"))
        return 0 if same else 1
    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write(text)
    print("wrote %s" % os.path.relpath(OUT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
