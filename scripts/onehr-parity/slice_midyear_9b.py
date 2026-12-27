"""Mid-Year slice 9b: the three leader agents' system prompts, run as OneHR's REAL code.

OneHR's `_dept_review_system` (app.py 102879), `_pm_calib_assist_system` (103017), `_gh_agent_system` (196292), with
`_late_agent_note` (85076), `_calib_tbox_prompt_note` (103003), `_calib_multi_bu_prompt` (21493), `_dept_review_reedit_note` (102872),
`_calib_over_framework` (21528), `pm_band_distribution` (44901), `pm_calibration_target_gaps` (45194) and the prompt constants at the
baseline are exec'd in a sandbox. Every database-bound hook is a stub that reads the case, so the cases drive every branch.

Run:
  python3 scripts/onehr-parity/slice_midyear_9b.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-9b.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-9b-%s.json" % SHA)

APP_DEFS = ("_dept_review_system", "_pm_calib_assist_system", "_gh_agent_system", "_dept_review_reedit_note", "_late_agent_note",
            "_calib_tbox_prompt_note", "_calib_multi_bu_prompt", "_calib_over_framework", "pm_band_distribution",
            "pm_calibration_target_gaps")
APP_CONSTANTS = ("_DEPT_REVIEW_RULES", "_DEPT_REVIEW_MY", "DEPT_REVIEW_REEDIT_NOTE", "_READ_REMARKS_RULE", "_MOVE_ASK_RULE",
                 "_PAST_TALENT_BRIEF", "_PAST_TALENT_TIERS", "_GH_FIT_AXIS_NAME", "PM_LABEL_NAMES", "PM_BAND_ORDER",
                 "POT_DEFAULT_BAND", "_LIST_REPLY_RULE", "_AGENT_SCOPE_GUARD")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def _pm_row(r):
    row = {"user": {"full_name": r["name"]}, "current_band": r["currentBand"], "incoming_band": r["incomingBand"],
           "adjusted": r["adjusted"], "finalised": r["finalised"], "n_why": r["nWhy"]}
    if "cameIn" in r:
        row["came_in"] = r["cameIn"]
    if "lateNow" in r:
        row["late"] = {"now": r["lateNow"]}
    return row


def _pot_row(r):
    row = {"name": r["name"], "band_default": r["bandDefault"], "current_band": r["currentBand"],
           "incoming_band": r["incomingBand"], "adjusted": r["adjusted"], "score": r["score"], "score_max": r["scoreMax"],
           "valid": r["valid"]}
    if "cameIn" in r:
        row["came_in"] = r["cameIn"]
    if "lateNow" in r:
        row["late"] = {"now": r["lateNow"]}
    for src, dst in (("potFinal", "pot_final"), ("compStatus", "comp_status"), ("basis", "basis"),
                     ("defaultBand", "default_band"), ("newly", "newly")):
        if src in r:
            row[dst] = r[src]
    return row


def _calib_row(r):
    return {"user": {"full_name": r["name"]}, "current_band": r["currentBand"], "incoming_band": r["incomingBand"],
            "adjusted": r["adjusted"], "n_why": r["nWhy"], "why_flag": r["whyFlag"], "finalised": r["finalised"]}


def namespace(src, c, mutate=None):
    """Exec the picked definitions with the case's hooks. `c` = the dept spec (kind dept, or a calib case's `dept`) merged with
    the calibration fields. `mutate` = (name, old, new): one textual change to one definition."""
    d = c.get("dept") or c
    ns = {
        "json": json,
        "welcome_identity": lambda u: {"first_name": c.get("firstName")},
        "_pm_calib_assist_rows": lambda db, ctx, tier: [_calib_row(r) for r in c["rows"]] if tier != "hod"
        else [_pm_row(r) for r in d["rows"]],
        "_pot_calib_overview": lambda db, u, sc: {"rows": [_pot_row(r) for r in d["rows"]], "closed": d.get("closed")},
        "_hod_review_closed": lambda db, kind, pid, pop, hod_id=None: d.get("closed"),
        "cycle_is_mid_year": lambda db, cid: bool(d.get("cycleIsMidYear")),
        "_dept_review_reedit": lambda db, u, stage, st: bool(d.get("reedit")),
        "_late_note_for": lambda db, u, stage, s: ({"until": c["lateUntil"]} if c.get("lateUntil") else None),
        "_bu_group_prompt_note": lambda db, ctx, tier, pm_period=None: c.get("groupNote") or "",
        "calib_tbox_classic": lambda db, u, bg, scopes: bool(c.get("tboxClassic")),
        "curve_pass_for": lambda db, kind, bg, sk: bool(c.get("curvePass")),
        "pm_curve_for_scope": lambda db, ctx: {"label": c["curve"]["label"], "dist": dict(c["curve"]["dist"])},
        "calib_tolerance": lambda n, sk=None, pp=None: c["tol"],
        "calib_scope_units": lambda sk, pp=None: c.get("multiUnits", 1),
        "get_calib_rule": lambda: {"mode": c.get("multiMode", "size"), "cg_cap": c.get("cgCap", 1)},
    }
    for name in src["order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise SystemExit("mutation target not unique in %s: %r" % (name, mutate[1]))
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, "<%s>" % name, "exec"), ns)
    return ns


def _ctx(c):
    d = c.get("dept") or c
    return {"period": {"id": 1}, "population": [], "scope_key": "SCOPE", "scope_label": d.get("scopeLabel") or c["scopeLabel"],
            "cycle_id": 5, "business_group": "BG", "join": None,
            "session": {"locked_at": "2026-01-01"} if c.get("sessionLocked") or d.get("sessionLocked") else None}


def derive(src, cases, mutate=None):
    out = {}
    for c in cases["cases"]:
        k = c["kind"]
        ns = namespace(src, c, mutate)
        if k == "dept":
            out[c["id"]] = ns["_dept_review_system"](None, {}, _ctx(c), journey=bool(c["journey"]), axis=c["axis"], sc=None)
        elif k == "calib":
            out[c["id"]] = ns["_pm_calib_assist_system"](None, {}, _ctx(c), c["tier"], journey=bool(c["journey"]))
        elif k == "gh":
            if c["ghKind"] == "hod":
                v = c["v"]
                pv = {"axis": v["axis"], "unit_name": v["unitName"], "n_sub": v["nSub"],
                      "cur": {"reviewed": v["cur"]["reviewed"], "n": v["cur"]["n"], "signed": v["cur"]["signed"]},
                      "n_need": v["nNeed"], "off_curve": v["offCurve"], "curve_words": v["curveWords"]}
                out[c["id"]] = ns["_gh_agent_system"](None, {}, "hod", pv)
            else:
                v = c["v"]
                pv = {"unit_name": v["unitName"], "total": v["total"], "state": {"signed": v["state"]["signed"]}}
                onp = c.get("onp")
                out[c["id"]] = ns["_gh_agent_system"](None, {}, "buceo", pv, {"name": onp["name"], "id": onp["id"]} if onp else None)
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
    doc = {"comment": "Generated by slice_midyear_9b.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src),
           "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        with open(FIXTURE_PATH) as f:
            old = json.load(f)
        if any(old.get(k) != doc[k] for k in ("results", "provenance")):
            print("slice midyear 9b fixture differs from a fresh derive")
            return 1
        print("slice midyear 9b fixture matches (%d cases)" % len(doc["results"]))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
