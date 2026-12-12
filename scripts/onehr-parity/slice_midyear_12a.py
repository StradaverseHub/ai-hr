#!/usr/bin/env python3
"""Mid-Year slice 12a oracle: the team chat's fact READERS, run from OneHR's own code (cc994df2), never hand-written.

The real definitions are exec'd (`_journey_team_pm_data`, `_pm_submitted_remark`, `_journey_team_tm_data`,
`_journey_team_plan_data`, `_journey_team_profiles` and the small helpers they call) with every database read and every
OneHR helper that reads one replaced by a stub fed from the case's `w` (world). The raw dicts are projected to the TS
shapes (9a's PmData / TmData / PlanData). Case kinds: pm, remark, tm, plan, profiles, constants.
"""
import argparse
import json
import os
import re
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-12a.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-12a-%s.json" % SHA)

APP_DEFS = ("_journey_team_pm_data", "_pm_submitted_remark", "_journey_team_tm_data", "_journey_team_plan_data",
            "_journey_team_profiles", "_pm_line_actionable_by", "_pm_approver_done", "pm_band_distance",
            "_idp_visible_to_manager", "_idp_remark_owner")
APP_CONSTANTS = ("PM_BAND_ORDER", "PM_CAREER_MOBILITY", "TC_ANSWER_LABELS", "_TEAM_PROFILE_FIELDS", "_TEAM_DIRECT_STAGES")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


class _Rows(list):
    def fetchall(self):
        return list(self)

    def fetchone(self):
        return self[0] if self else None


class _Db:
    def __init__(self, c):
        self.c = c
        self.params = None

    def execute(self, sql, params=()):
        w = self.c.get("w") or {}
        k = self.c["kind"]
        if "pm_kpi_moderation_drafts" in sql:
            return _Rows()
        if "FROM pm_manager_remarks" in sql:
            mr = w.get("managerRemark")
            return _Rows([{"remark": mr}] if mr is not None else [])
        if "FROM pm_overall_remarks" in sql:
            # OneHR's own SQL, run on an in-memory SQLite of the case's rows (its TRIM removes spaces only)
            m = sqlite3.connect(":memory:")
            m.row_factory = sqlite3.Row
            m.execute("CREATE TABLE pm_overall_remarks (cycle_id INTEGER, subject_id INTEGER, draft INTEGER, remark TEXT)")
            for r in w.get("remarkRows", []):
                m.execute("INSERT INTO pm_overall_remarks VALUES (?,?,?,?)", (params[0], params[1], r.get("draft"), r.get("remark")))
            return _Rows([dict(x) for x in m.execute(sql, params).fetchall()])
        if "FROM tc_assessments WHERE subject_id" in sql:
            a = w.get("assessment")
            return _Rows([dict({"on_behalf": 0}, **a)] if a else [])
        if "FROM tc_assessments WHERE id" in sql:
            r = w.get("remarks")
            return _Rows([r] if r else [])
        if "SELECT * FROM users" in sql:
            return _Rows([{"id": self.c.get("rid", 5)}] if (w.get("reportUser", True)) else [])
        if "JOIN users m ON m.id = s.manager_id" in sql:
            lm = w.get("lineManagerId")
            return _Rows([{"id": lm}] if lm is not None else [])
        if "manager_id=?" in sql:
            return _Rows([{"id": i} for i in w.get("direct", [])])
        self.params = list(params)
        return _Rows(w.get("rows", []))


def namespace(src, c, mutate=None):
    w = c.get("w") or {}
    uid, rid = c.get("uid", 1), c.get("rid", 5)
    period = w.get("period")
    rating_ids = w.get("ratingIds", [])

    def mine_of():
        out = []
        for t in w.get("mine", []):
            d = dict(t)
            d.setdefault("weightage", 1)
            out.append(d)
        return out

    def previews(db, report_id, pid, u, overrides=None):
        return mine_of(), w.get("minePrev"), w.get("selfPrev"), False

    def tc_rows(db, cid, report_id, aid):
        groups = [{"name": "g", "rows": [dict(r) for r in g["rows"]]} for g in w.get("groups", [])]
        return [r for g in groups for r in g["rows"]], groups

    ns = {
        "re": re, "json": json,
        "active_pm_period": lambda db: period,
        "_report_takes_part": lambda db, r, m: w.get("takesPart", True),
        "_pm_nr_draft_overrides": lambda *a: {},
        "_pm_member_previews": previews,
        "_pm_nr_payload": lambda *a: {"lines": {}, "nr_on": False, "nr_count": 0, "nr_moved": False, "nr_last_id": None},
        "_pm_kpi_files": lambda *a: {},
        "pm_bu_level_names": lambda *a: set(),
        "kpi_line_parts": lambda t: {},
        "_pm_line_scale": lambda t: (None, None),
        "_kpi_direction_plain": lambda t: "",
        "_rating_line_payload": lambda t: {"rating_line": t["id"] in rating_ids},
        "_pm_file_chips": lambda x: [],
        "_tr_kw": lambda *a: {},
        "pm_split_tags": lambda *a: {},
        "_split_mid_payload": lambda *a: None,
        "_pm_behalf_card": lambda *a: None,
        "kpis_bu_only_ids": lambda *a: set(),
        "_pm_perf_summary_for": lambda db, u, r, generate=False: {"summary": w.get("aiSummary"), "data": None, "source": None, "pending": False},
        "_pm_remark_applies": lambda db, u, r: w.get("remarkApplies", False),
        # TM
        "active_cycle_id": lambda db: w.get("cid", 3),
        "_tc_behalf_state": lambda db, u, cid, r, status: w.get("behalfWhy"),
        "_behalf_part_closed": lambda db, part, pid, r: bool(w.get("behalfClosed", False)),
        "window_dates": lambda db, k, cid: (None, None),
        "_when_short": lambda d: None,
        "_tc_rows": tc_rows,
        "_tc_ability_list": lambda x: [],
        "lms_review_attach": lambda *a: None,
        "_lms_user": lambda db, r: None,
        "_tc_summary_for": lambda db, r, generate=False: {"summary": (w.get("summary") or {}).get("summary"),
                                                            "data": (w.get("summary") or {}).get("data"), "source": None, "pending": False},
        "_lm_potential_view": lambda db, u, cid, rep, a: w.get("potential"),
        "_tc_competency_band": lambda db, r, cid, which: (w.get("bands") or {}).get(which),
        "_REVIEW_REMARK_MAX_WORDS": 300,
        # plan
        "pm_idp_plan_year": lambda p: w.get("planYear"),
        "pm_idp_for": lambda db, yr, r: w.get("idp"),
        "plan_checkins_ended": lambda db: False,
        "pm_career_profile_for": lambda db, r: w.get("career"),
        "pm_career_conversation_for": lambda db, yr, r: None,
        "_idp_summary_for": lambda db, r, generate=False, viewer=None: {"summary": (w.get("summary") or {}).get("summary"),
                                                                        "data": (w.get("summary") or {}).get("data"), "source": None, "pending": False},
        "_idp_plan_aiming": lambda db, r, prof: None,
        "_idp_is_reviewer_of": lambda db, u, r, pid: bool(w.get("isReviewer", False)),
    }
    for name in src["order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise SystemExit("mutation target not unique in %s: %r" % (name, mutate[1]))
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, "<%s>" % name, "exec"), ns)
    return ns


def _line(l):
    return {k: l.get(k) for k in ("id", "kpi", "nr", "unit", "rating_line", "report_value", "report_band", "mod_band",
                                  "locked", "actionable", "big_move", "band_change")}


def _pm(ns, c):
    db, u, rid = _Db(c), {"id": c.get("uid", 1)}, c.get("rid", 5)
    p = ns["_journey_team_pm_data"](db, u, rid, "R")
    sub = ns["_pm_submitted_remark"](db, rid)
    if "manager_remark" not in p:   # out of Performance: only the empty table
        return {"lines": [], "managerRemark": None, "myLocked": False, "remarkRequired": False, "overallSelfBand": None,
                "overallModBand": None, "aiSummary": None, "submittedRemark": sub}
    return {"lines": [_line(l) for l in p["lines"]], "managerRemark": p["manager_remark"], "myLocked": p["my_locked"],
            "remarkRequired": p["remark_required"],
            "overallSelfBand": p["overall_self"]["band"] if p["overall_self"] else None,
            "overallModBand": p["overall_mod"]["band"] if p["overall_mod"] else None,
            "aiSummary": p["ai_summary"], "submittedRemark": p["report_remark"]}


def _tm(ns, c):
    db, u, rid = _Db(c), {"id": c.get("uid", 1)}, c.get("rid", 5)
    t = ns["_journey_team_tm_data"](db, u, rid, "R")
    sd = t["summary_data"]
    return {"groups": [{"items": [{k: i[k] for k in ("id", "title", "report_answer_label", "mod_answer_label", "actionable")}
                                  for i in g["items"]]} for g in t["groups"]],
            "canApprove": t["can_approve"], "reviewed": t["reviewed"], "status": t["status"], "band": t["band"],
            "selfBand": t["self_band"], "verdict": sd.get("verdict") if sd else None,
            "verdictWhy": sd.get("verdict_why") if sd else None, "aiSummary": t["ai_summary"],
            "reportRemark": t["report_remark"], "managerRemark": t["manager_remark"], "remarkRequired": t["remark_required"]}


def _plan(ns, c):
    db, u, rid = _Db(c), {"id": c.get("uid", 1)}, c.get("rid", 5)
    p = ns["_journey_team_plan_data"](db, u, rid, "R")
    sd = p["summary_data"]
    return {"goals": [{k: g[k] for k in ("area", "target_date", "experience", "exposure", "education")} for g in p["goals"]],
            "aiSummary": p["ai_summary"],
            "summaryData": ({"verdictLabel": sd.get("verdict_label"), "verdictWhy": sd.get("verdict_why"),
                             "scores": sd.get("scores"), "discuss": sd.get("discuss")} if sd else None),
            "remarkMine": p["remark_mine"], "missed": p["missed"], "status": p["status"],
            "managerComment": p["manager_comment"], "career": p["career"]}


def _profiles(ns, c):
    db, u = _Db(c), {"id": c.get("uid", 1)}
    try:
        out = ns["_journey_team_profiles"](db, u, c.get("reportIds"), c.get("withDirect", True))
    except Exception as e:   # int(i) refusing an id: the TS port throws an Error named the same (ValueError, TypeError)
        return {"error": type(e).__name__}
    return {"params": db.params, "out": out}


def derive(src, cases, mutate=None):
    out = {}
    for c in cases["cases"]:
        ns = namespace(src, c, mutate)
        k = c["kind"]
        if k == "pm":
            out[c["id"]] = _pm(ns, c)
        elif k == "remark":
            out[c["id"]] = ns["_pm_submitted_remark"](_Db(c), c.get("rid", 5))
        elif k == "tm":
            out[c["id"]] = _tm(ns, c)
        elif k == "plan":
            out[c["id"]] = _plan(ns, c)
        elif k == "profiles":
            out[c["id"]] = _profiles(ns, c)
        elif k == "constants":
            out[c["id"]] = {"PM_BAND_ORDER": ns["PM_BAND_ORDER"], "PM_CAREER_MOBILITY": list(ns["PM_CAREER_MOBILITY"]),
                            "TC_ANSWER_LABELS": ns["TC_ANSWER_LABELS"], "TEAM_DIRECT_STAGES": list(ns["_TEAM_DIRECT_STAGES"])}
        elif k == "helper":   # the small pure helpers, called with the case's own arguments
            a = c["args"]
            if c["fn"] == "band_distance":
                out[c["id"]] = ns["pm_band_distance"](*a)
            elif c["fn"] == "actionable":
                out[c["id"]] = ns["_pm_line_actionable_by"](a[0], a[1])
            elif c["fn"] == "approver_done":
                out[c["id"]] = ns["_pm_approver_done"]({"id": a[0]}, a[1])
            elif c["fn"] == "idp_visible":
                out[c["id"]] = ns["_idp_visible_to_manager"](a[0])
            else:
                raise SystemExit("unknown helper " + c["fn"])
        else:
            raise SystemExit("unknown kind " + k)
    return out


def provenance(src):
    return {"onehrCommit": SHA, "fileSha256": src["fileSha256"],
            "definitions": {"%s@%s" % (n, SHA): {"file": "app.py", "line": src["app"][n][0],
                                                 "sourceSha256": slice_a.sha256(src["app"][n][1])} for n in src["order"]}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_12a.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if old["results"] == doc["results"] and old["provenance"] == doc["provenance"]:
            print("slice midyear 12a fixture matches (%d cases)" % len(cases["cases"]))
            return 0
        print("slice midyear 12a fixture differs from a fresh derive")
        return 1
    os.makedirs(os.path.dirname(FIXTURE_PATH), exist_ok=True)
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(cases["cases"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
