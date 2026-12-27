"""Mid-Year slice 10: Ask OneHR's facts, run as OneHR's REAL code.

OneHR's `_ask_facts` (app.py 38228) and `_ask_facts_csf` (38817) at the baseline are exec'd in a sandbox with `_when_disp` /
`_parse_when` and the word constants. Every database-bound or flag hook (CSF lines, the one-way lines, the Talent Box reads, the
Grade H audiences, the AI+ views, the cycle calendar) is a stub that reads the case's `w` block, so the cases drive every branch.

Run:
  python3 scripts/onehr-parity/slice_midyear_10.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import re
import sys
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-10.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-10-%s.json" % SHA)

APP_DEFS = ("_ask_facts", "_ask_facts_csf", "_when_disp", "_parse_when")
APP_CONSTANTS = ("_KPI_RATING_SENTENCE", "_ASK_KPI_NR_FACT", "ASK_TBOX_STEP_LINE", "_DASH_LEAD_NAME", "GH_OFFLINE_WHAT",
                 "GH_OFFLINE_Q", "TB_R1_FIT_SMALL", "TB_RATIO_STATUSES", "TB_RATIO_STATUS_KEYS", "TB_RATIO_LOCK_TIERS",
                 "CHAIRL_VIEW", "ASK_MARKS", "GH_OFFLINE_WHAT_Q", "GH_OFFLINE_Q_Q")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


class _Sqlite:
    class Error(Exception):
        pass


class _Throw(Exception):
    pass


def _url_for(endpoint, **kw):
    q = "&".join("%s=%s" % (k, kw[k]) for k in sorted(kw))
    return "/" + endpoint + ("?" + q if q else "")


def namespace(src, c, mutate=None):
    """Exec the picked definitions with the case's hooks. `mutate` = (name, old, new): one textual change to one definition."""
    w = c.get("w") or {}

    def career27_ye(db):
        v = w.get("career27")
        if v == "throw":
            raise _Sqlite.Error("no such table")
        return bool(v)

    class CSFK:
        @staticmethod
        def facts_line(db, u):
            return w.get("csfLine")

        @staticmethod
        def commit_facts(db, u):
            return w.get("csfCommit")

    def settings_for(db, bg, unit, scopes):
        return w["ratio"]["%s|%s" % (bg, unit)]

    ns = {
        "re": re, "json": json, "datetime": datetime, "sqlite3": _Sqlite, "CSFK": CSFK,
        "url_for": _url_for,
        "display_company": lambda bg, co: w.get("dispCompany"),
        "display_bg": lambda bg: w.get("dispBg"),
        "csf_on": lambda: bool(w.get("csfOn")),
        "chat_history_on": lambda: bool(w.get("chatHistory")),
        "lms_on": lambda: bool(w.get("lms")),
        "career27_ye": career27_ye,
        "ready_rules": lambda: {"enabled": bool(w.get("ready"))},
        "calib_tbox_named": lambda db, uid: bool(w.get("tboxNamed")),
        "calib_tbox_scopes": lambda db, uid: list(w.get("tboxScopes") or []),
        "active_pm_period": lambda db: w.get("pmPeriod"),
        "_tb_round_pushed": lambda db, pid, bg: [dict(x) for x in w.get("pushed") or []],
        "_tb_ratio_scopes": lambda db: {"units": [tuple(x) for x in w.get("ratioUnits") or []]},
        "tb_ratio_settings_for": settings_for,
        "plan_checkins_ended": lambda db: bool(w.get("planEnded")),
        "gradeh_audiences": lambda db, u: list(w.get("gh") or []),
        "_journey_leader_views": lambda db, u: list(w.get("leaderViews") or []),
        "_journey_views": lambda db, u: list(w.get("views") or []),
        "_view_title": lambda db, u, v: w["viewTitles"][v],
        "_view_not_open": lambda db, u, v: v in (w.get("viewNotOpen") or []),
        "cycle_module_on": lambda name, db: bool(w.get("reviewOn")),
        "active_cycle_id": lambda db: w.get("cid"),
        "_ask_oneway_lines": lambda db, u, ctx: list(w.get("oneway") or []),
        "_ask_cells": lambda db, u: [tuple(x) for x in w.get("cells") or []],
        "_cycle_unused_why": lambda cycle, cell: cell in (w.get("unused") or []),
        "window_dates": lambda db, cell, cid: tuple((w.get("dates") or {}).get(cell) or (None, None)),
        "window_state": lambda db, cell, cid: (w.get("states") or {})[cell],
        "quick_start_held": lambda db, uid, cell, cid: cell in (w.get("held") or []),
    }
    for name in src["order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise SystemExit("mutation target not unique in %s: %r" % (name, mutate[1]))
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, "<%s>" % name, "exec"), ns)
    return ns


def derive(src, cases, mutate=None):
    out = {}
    for c in cases["cases"]:
        k = c["kind"]
        ns = namespace(src, c, mutate)
        try:
            if k == "facts":
                lines, links = ns["_ask_facts"](None, c["u"], c["ctx"])
                out[c["id"]] = {"lines": lines, "links": links}
            elif k == "csf":
                lines, links = ns["_ask_facts_csf"](None, c["u"], list(c["lines"]), json.loads(json.dumps(c["links"])))
                out[c["id"]] = {"lines": lines, "links": links}
            else:
                raise SystemExit("unknown kind " + k)
        except SystemExit:
            raise
        except Exception as e:  # the TS port throws a named Error for the same raise
            out[c["id"]] = {"error": type(e).__name__}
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
    cases = json.load(open(CASES_PATH))
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_10.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        have = json.load(open(FIXTURE_PATH))
        if have.get("results") != doc["results"] or have.get("provenance") != doc["provenance"]:
            print("slice midyear 10 fixture differs from a fresh derive")
            return 1
        print("slice midyear 10 fixture matches (%d cases)" % len(doc["results"]))
        return 0
    os.makedirs(os.path.dirname(FIXTURE_PATH), exist_ok=True)
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
