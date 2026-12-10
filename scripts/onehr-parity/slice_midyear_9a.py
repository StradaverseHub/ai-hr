"""Mid-Year slice 9a: the line manager's and the leader's TEAM chat system prompt, run as OneHR's REAL code.

OneHR's `_journey_team_agent_system` (app.py 86747), `_journey_team_stage_task` (86352), `_journey_team_next_stage` (85664) and
`_team_all_done` (80315) at the baseline are exec'd in a sandbox. Every database-bound hook (the part rail, the people list, their
profiles, the focused name, the request's view and tier, the Talent Box scope, the calibration systems, the PM / TM / plan reads,
the submitted remark and the fit fallback) is a stub that reads the case, so the cases drive every branch.

Case facts use the TS port's shapes; the stubs below turn them into the raw rows OneHR's database readers return.

Run:
  python3 scripts/onehr-parity/slice_midyear_9a.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-9a.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-9a-%s.json" % SHA)

APP_DEFS = ("_journey_team_agent_system", "_journey_team_stage_task", "_journey_team_next_stage", "_team_all_done",
            "_journey_team_profiles")
APP_CONSTANTS = ("_TEAM_PROFILE_FIELDS", "_MCHAT_SCOPED_STAGES", "_TEAM_DIRECT_STAGES", "_PROFILE_TOOL_TIERS", "BU_TBOX_STAGE", "_NR_MGR_RULE",
                 "_RATING_LINE_MGR_RULE", "_PERF_VERDICT_LABEL", "_IDP_FIT_LABEL", "_LEADER_VIEWS", "_VIEW_TIER",
                 "_MGR_BEHALF_RULE", "_CALIB_OPEN_PERSON_LINE", "_STAR_COACH", "_LIST_REPLY_RULE", "_WIDGET_HERE_LINE",
                 "_AGENT_SCOPE_GUARD")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def _pm_raw(p):
    return {"lines": [dict(l) for l in p["lines"]], "manager_remark": p.get("managerRemark"), "my_locked": p.get("myLocked"),
            "remark_required": p.get("remarkRequired"), "overall_self": {"band": p.get("overallSelfBand")},
            "overall_mod": {"band": p.get("overallModBand")}, "ai_summary": p.get("aiSummary")}


def _tm_raw(t):
    sd = {"verdict": t["verdict"], "verdict_why": t.get("verdictWhy")} if t.get("verdict") else None
    return {"groups": [{"items": [dict(i) for i in g["items"]]} for g in t["groups"]], "can_approve": t.get("canApprove"),
            "reviewed": t.get("reviewed"), "status": t.get("status"), "band": t.get("band"), "self_band": t.get("selfBand"),
            "summary_data": sd, "ai_summary": t.get("aiSummary"), "report_remark": t.get("reportRemark"),
            "manager_remark": t.get("managerRemark"), "remark_required": t.get("remarkRequired")}


def _plan_raw(p):
    sd = p.get("summaryData")
    if sd:
        sd = {"verdict_label": sd.get("verdictLabel"), "verdict_why": sd.get("verdictWhy"), "scores": sd.get("scores"),
              "discuss": sd.get("discuss")}
    return {"goals": [dict(g) for g in p["goals"]], "ai_summary": p.get("aiSummary"), "summary_data": sd,
            "remark_mine": p.get("remarkMine"), "missed": p.get("missed"), "status": p.get("status"),
            "manager_comment": p.get("managerComment"), "career": p.get("career")}


def namespace(src, c, mutate=None):
    """Exec the picked definitions with the case's hooks. `mutate` = (name, old, new): one textual change to one definition."""
    stage = c.get("stage") or {}
    fit = stage.get("fit")

    def calib_scope(db, u):
        return ("a", "b", "c") if stage.get("calibration") else None

    def pot_scope(db, u):
        return ("a", "b", "c") if stage.get("calibrationPot") else None

    def fit_source(db, u, rid, with_drafts=False, kpi_u=None):
        return (None, None, None, bool(fit), None, fit)

    ns = {
        "re": re, "json": json,
        "welcome_identity": lambda u: {"first_name": c["user"]["firstName"]},
        "_journey_team_live_stages": lambda st: c["live"],
        "_journey_team_reports": lambda db, u, a: c["reports"],
        "_mgr_report_name": lambda db, rid: c.get("reportName"),
        "_journey_req_view": lambda db, u: c.get("reqView"),
        "_journey_view_tier": lambda db, u: c.get("viewTier"),
        "_journey_talent_box_scope": lambda db, u: tuple(c["tbScope"]) if c.get("tbScope") else None,
        "_talent_box_system": lambda db, u: stage.get("talentBoxSystem"),
        "_tb_use_group": lambda: None,
        "_tb_use_bu": lambda: None,
        "_journey_calib_scope": calib_scope,
        "_pm_calib_assist_system": lambda db, u, a, b, journey=False: stage["calibration"]["system"],
        "_pot_calib_scope": pot_scope,
        "_pot_calib_system": lambda db, u, sc: stage["calibrationPot"]["system"],
        "_journey_team_pm_data": lambda db, u, rid, rname: _pm_raw(stage["pm"]),
        "_journey_team_tm_data": lambda db, u, rid, rname: _tm_raw(stage["tm"]),
        "_journey_team_plan_data": lambda db, u, rid, rname: _plan_raw(stage["plan"]),
        "_pm_submitted_remark": lambda db, rid: (stage.get("pm") or {}).get("submittedRemark"),
        "_idp_fit_source": fit_source,
        "_idp_kpi_reader": lambda db, uid, rid, period: None,
        "active_pm_period": lambda db: None,
        "_idp_fit_floor": lambda first, facts, mine=False: (facts["verdict"], facts["why"], facts["discuss"]),
        "_idp_fit_scores": lambda facts, mine=False: facts["scores"],
        "_idp_fit_plain": lambda first, facts, v, w: facts["plain"],
    }
    for name in src["order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise SystemExit("mutation target not unique in %s: %r" % (name, mutate[1]))
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, "<%s>" % name, "exec"), ns)
    return ns


def _user():
    return {"id": 1}


class _ProfileDb:
    """The two reads `_journey_team_profiles` makes: its direct reports' ids, then the people's rows. The rows are the case's
    `profileRows` (already in the SQL's ORDER BY full_name), so OneHR's own projection (`_TEAM_PROFILE_FIELDS`) runs on them."""

    def __init__(self, c):
        self.c = c

    def execute(self, sql, params=()):
        if "manager_id=?" in sql:
            return _Rows([{"id": i} for i in self.c.get("directIds", [])])
        return _Rows(self.c.get("profileRows", []))


class _Rows(list):
    def fetchall(self):
        return list(self)


def derive(src, cases, mutate=None):
    out = {}
    for c in cases["cases"]:
        k = c["kind"]
        ns = namespace(src, c, mutate)
        if k == "prompt":
            out[c["id"]] = ns["_journey_team_agent_system"](_ProfileDb(c), _user(), {}, c["active"], c.get("reportId"),
                                                            bool(c.get("opener")), c.get("mode"))
        elif k == "task":
            out[c["id"]] = ns["_journey_team_stage_task"](None, _user(), c["active"], c.get("reportId"))
        elif k == "next":
            out[c["id"]] = ns["_journey_team_next_stage"]({}, c.get("active"))
        elif k == "alldone":
            out[c["id"]] = ns["_team_all_done"](c["reports"])
        else:
            raise SystemExit("unknown kind " + k)
    return out


def provenance(src):
    return {"onehrCommit": SHA, "fileSha256": src["fileSha256"],
            "definitions": {"%s@%s" % (n, SHA): {"file": "app.py", "line": src["app"][n][0],
                                                  "sourceSha256": slice_a.sha256(src["app"][n][1])} for n in src["order"]}}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args(argv)
    src = load(args.repo)
    with open(CASES_PATH) as f:
        cases = json.load(f)
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_9a.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src),
           "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        with open(FIXTURE_PATH) as f:
            old = json.load(f)
        if any(old.get(k) != doc[k] for k in ("results", "provenance")):
            print("slice midyear 9a fixture differs from a fresh derive")
            return 1
        print("slice midyear 9a fixture matches (%d cases)" % len(doc["results"]))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
