"""Mid-Year slice 3: the HOD's Department Review, run as OneHR's REAL code.

As slice_midyear_2.py: OneHR's definitions at the baseline (read with `git show <sha>:app.py`, never imported, never run
against a real database) run on synthetic rows in an in-memory SQLite. The cases cover:
  - who has a Department Review: _hod_review_holders / hod_has_role / _hod_ids_with_review / _hod_review_skip_sql (a
    calibrator is no HOD; the seat read itself, _hod_seat_kinds, is slice A's and is the case's world here);
  - the departments still open under a BU CEO (_hod_reviews_open), and each HOD's parts (hod_review_axes,
    hod_review_submitted);
  - when a review is closed (_hod_review_closed: the HOD's own window, with only THEIR late pass; then the higher locks,
    _hod_higher_lock_info / _bg_closed / _bg_lock_at, which a late pass never lifts);
  - the remark (_hod_remark_needed, HOD_REMARK_MSG, _calib_remark_over, _hod_keep_saved_remark);
  - saved once (_hod_saved_already, _hod_pass_reedit, _hod_saved_msg, _HOD_NO_RESET_MSG), the re-edit pass
    (_dept_review_reedit, _hod_reedit_pass);
  - the unassigned block and the order (_dept_review_unassigned, _dept_review_unassigned_msg, _pot_default_words,
    _dept_review_rank);
  - complete and after submit (_dept_review_complete, _dept_review_after_submit);
  - the Remarks box's person guard and its save (_dept_review_person, _dept_review_save_remark).

Shims (named; each reads the case's world or is fixed): _req_cache (a fresh dict per case), _hod_seat_kinds
(world.ceo / world.cal), calibration_population_sql ("in_pop=1"), pm_calibration_population_sql ("in_pm=1 AND ? IS NOT
NULL": binds the cycle as OneHR's does), window_closed (world.windowClosed[cell], lifted when the scope asked holds a
pass in world.passes[cell]; no scope = any pass), _late_pass (world.passes[cell] meets the scope), bu_scope_keys
(world.scopeKeys[id], else the person's unit), bu_group (world.groups), _tb_round_unit_open (world.roundOpen),
_talent_box_bu_label / display_bg (the raw name: display names are the org-display port's), active_pm_period_id /
active_cycle_id (world.pid / world.cid), cycle_module_on (world.modulesOn), _journey_team_overview ({"data":
world.overview[stage]} or None), _journey_team_live_stages (world.liveStages), _journey_view_tier (world.viewTier),
_journey_team_reports (world.reports), _dept_review_row ((scope, world.rows[id])), _pm_calib_apply / _pot_calib_apply
(record the call in the case's log, return world.applyErr), has_request_context / request.values (world.message).

Run:
  python3 scripts/onehr-parity/slice_midyear_3.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import re
import sqlite3
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-3.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-3-%s.json" % SHA)

APP_DEFS = ("_row_get", "_hod_review_holders", "hod_has_role", "_hod_ids_with_review", "_hod_review_skip_sql",
            "_hod_reviews_open", "hod_review_axes", "hod_review_submitted",
            "_hod_review_closed", "_hod_higher_lock_info", "_bg_closed", "_bg_lock_at",
            "_hod_remark_needed", "_calib_remark_over", "_hod_keep_saved_remark",
            "_hod_saved_already", "_hod_pass_reedit", "_hod_saved_msg", "_dept_review_reedit", "_hod_reedit_pass",
            "_dept_review_unassigned", "_dept_review_rank", "_dept_review_unassigned_msg", "_pot_default_words",
            "_dept_review_complete", "_dept_review_after_submit", "_dept_review_person", "_dept_review_save_remark")
APP_CONSTANTS = ("BU_GROUP_PREFIX", "HOD_REMARK_MSG", "CALIB_REMARK_MAX_CHARS", "_REVIEW_REMARK_MAX_WORDS",
                 "_HOD_NO_RESET_MSG", "POT_DEFAULT_BAND", "TALENT_POTENTIAL_ORDER", "HOD_REVIEW_AXES",
                 "_THIS_REMARK_RE", "PM_BAND_ORDER", "_POT_BANDS")

SCHEMA = """
CREATE TABLE users (id INTEGER PRIMARY KEY, full_name TEXT, business_group TEXT, company TEXT, role TEXT,
  hod_id INTEGER, in_pm INTEGER, in_pop INTEGER);
CREATE TABLE pm_calibration_sessions (id INTEGER PRIMARY KEY, cycle_id INTEGER, tier TEXT, scope_key TEXT,
  business_group TEXT, locked_at TEXT);
CREATE TABLE calibration_sessions (id INTEGER PRIMARY KEY, cycle_id INTEGER, tier TEXT, scope_key TEXT,
  business_group TEXT, locked_at TEXT);
CREATE TABLE pm_calibration_adjustments (session_id INTEGER, subject_id INTEGER, gp_set INTEGER);
CREATE TABLE calibration_adjustments (session_id INTEGER, subject_id INTEGER, gp_set INTEGER);
CREATE TABLE talent_box_bu_locks (period_id INTEGER, cycle_id INTEGER, business_group TEXT, company TEXT,
  locked_at TEXT);
"""


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def world_of(defaults, case):
    """The case's world over the cases file's defaults (the vitest file merges the same way): top-level keys replace,
    each user over defaults.user."""
    w = dict(defaults["world"])
    w.update(case.get("world") or {})
    w["users"] = [dict(defaults["user"], **p) for p in w.get("users") or []]
    return w


def _scope_hit(passes, scope):
    """A pass for the cell meets the scope asked: no scope = any pass (the request gate)."""
    return bool(passes) if scope is None else any(str(s) in passes for s in scope)


def namespace(src, world, log, mutate=None):
    cache = {}

    def window_closed(db, cell, cycle_id=None, scope=None, **k):
        msg = world["windowClosed"].get(cell)
        if msg and _scope_hit(world["passes"].get(cell) or [], scope):
            return None
        return msg

    def _late_pass(db, cell, cycle_id=None, subject_id=None, scope=None):
        return _scope_hit(world["passes"].get(cell) or [], scope)

    def bu_scope_keys(db, p):
        return list(world["scopeKeys"].get(str(p["id"])) or [p["company"] or ""])

    def bu_group(db, gid):
        g = world["groups"].get(str(gid))
        return dict(g) if g else None

    def overview(db, u, stage, rid, mode="detail"):
        d = world["overview"].get(stage)
        return None if d is None else {"data": d}

    def apply(kind):
        def f(db, u, *args):
            log.append([kind] + [a for a in args if not isinstance(a, (dict, tuple))])
            return None, world["applyErr"]
        return f

    ns = {
        "re": re, "_req_cache": lambda: cache,
        "_hod_seat_kinds": lambda db: (set(world["ceo"]), set(world["cal"])),
        "calibration_population_sql": lambda prefix="": "in_pop=1",
        "pm_calibration_population_sql": lambda prefix="": "in_pm=1 AND ? IS NOT NULL",
        "window_closed": window_closed, "_late_pass": _late_pass, "get_db": lambda: None,
        "bu_scope_keys": bu_scope_keys, "bu_group": bu_group,
        "_tb_round_unit_open": lambda db, cid, bg, co: [bg, co] in world["roundOpen"],
        "_talent_box_bu_label": lambda bg, co: co, "display_bg": lambda bg: bg,
        "active_pm_period_id": lambda db: world["pid"], "active_cycle_id": lambda db: world["cid"],
        "cycle_module_on": lambda module, db=None: module in world["modulesOn"],
        "_journey_team_overview": overview,
        "_journey_team_live_stages": lambda st: [{"key": k} for k in world["liveStages"]],
        "_journey_view_tier": lambda db, u: world["viewTier"],
        "_journey_team_reports": lambda db, u, stage: [dict(r) for r in world["reports"]],
        "_dept_review_row": lambda db, u, stage, pid: (("BG1", "U1", {}), world["rows"].get(str(pid))),
        "_pm_calib_apply": apply("pm"), "_pot_calib_apply": apply("pot"),
        "has_request_context": lambda: world["message"] is not None,
        "request": types.SimpleNamespace(values={"message": world["message"]}),
    }
    for name in src["app_order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise ValueError("mutation %r must match once in %s" % (mutate[1], name))
            seg = seg.replace(mutate[1], mutate[2])
        exec(seg, ns)
    return ns


def build_db(world):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    for p in world["users"]:
        db.execute("INSERT INTO users VALUES (?,?,?,?,?,?,?,?)",
                   (p["id"], "Person %d" % p["id"], p["business_group"], p["company"], p["role"], p["hod_id"],
                    p["in_pm"], p["in_pop"]))
    for s in world["sessions"]:
        db.execute("INSERT INTO %s(id, cycle_id, tier, scope_key, business_group, locked_at) VALUES (?,?,?,?,?,?)"
                   % ("pm_calibration_sessions" if s["axis"] == "pm" else "calibration_sessions"),
                   (s["id"], s["cycle_id"], s["tier"], s["scope_key"], s.get("business_group"), s.get("locked_at")))
    for a in world["adjustments"]:
        db.execute("INSERT INTO %s VALUES (?,?,?)"
                   % ("pm_calibration_adjustments" if a["axis"] == "pm" else "calibration_adjustments"),
                   (a["session_id"], a["subject_id"], a.get("gp_set", 0)))
    for t in world["tbLocks"]:
        db.execute("INSERT INTO talent_box_bu_locks VALUES (?,?,?,?,?)",
                   (t.get("period_id"), t.get("cycle_id"), t["business_group"], t["company"], t["locked_at"]))
    db.commit()
    return db


def run_case(src, defaults, case, mutate=None):
    world = world_of(defaults, case)
    log = []
    ns = namespace(src, world, log, mutate)
    kind = case["kind"]
    if kind == "remarkNeeded":
        return ns["_hod_remark_needed"](case["tier"], case.get("newBand"), case.get("cameIn"), case.get("justification"))
    if kind == "remarkOver":
        return ns["_calib_remark_over"](case["tier"], case.get("text"))
    if kind == "keepSaved":
        return ns["_hod_keep_saved_remark"](case.get("justification"), case.get("saved"))
    if kind == "rank":
        return ns["_dept_review_rank"](case["adjusted"], case["needsBand"], case["notTheirs"])
    if kind == "unassigned":
        people = ns["_dept_review_unassigned"](case["rows"], case["pot"])
        return {"people": people, "msg": ns["_dept_review_unassigned_msg"](people, case["pot"]) if people else None}
    if kind == "savedMsg":
        return {"msg": ns["_hod_saved_msg"](case.get("name")), "noReset": ns["_HOD_NO_RESET_MSG"],
                "remarkMsg": ns["HOD_REMARK_MSG"]}
    if kind == "submitted":
        return ns["hod_review_submitted"](case.get("axes"))
    db = build_db(world)
    u = {"id": world["actor"], "role": "user"}
    if kind == "holders":
        ids = case["ids"]
        return {"hasRole": [ns["hod_has_role"](db, i) for i in ids], "withReview": ns["_hod_ids_with_review"](db, ids),
                "skip": [list(ns["_hod_review_skip_sql"](db, i)) for i in ids]}
    if kind == "open":
        return [list(r) for r in ns["_hod_reviews_open"](db, case["cycle"], case.get("bg"), case.get("company"),
                                                         case["axis"])]
    if kind == "axes":
        out = ns["hod_review_axes"](db, case["ids"])
        return {str(k): v for k, v in sorted(out.items())}
    if kind == "closed":
        pop = [dict(r) for r in db.execute("SELECT * FROM users WHERE id IN (%s) ORDER BY id"
                                           % ",".join("?" * len(case["population"])), case["population"])]
        return {"closed": ns["_hod_review_closed"](db, case["axis"], case["cycle"], pop, case.get("hod"),
                                                   case.get("skipWindow", False)),
                "info": ns["_hod_higher_lock_info"](db, case["axis"], case["cycle"], pop)}
    if kind == "saved":
        return {"already": ns["_hod_saved_already"](db, case["axis"], case.get("session"), case["subject"]),
                "pass": ns["_hod_pass_reedit"](db, case["axis"], case.get("session"))}
    if kind == "reedit":
        return {"reedit": ns["_dept_review_reedit"](db, u, case["stage"], case.get("data")),
                "pass": ns["_hod_reedit_pass"](db, u, case["stage"])}
    if kind == "complete":
        return ns["_dept_review_complete"](db, u, case["stage"])
    if kind == "afterSubmit":
        other, line, chips = ns["_dept_review_after_submit"](db, u, None, case["stage"])
        return {"other": other, "line": line, "chips": chips}
    if kind == "person":
        return ns["_dept_review_person"](db, u, case["stage"], case.get("want"))
    if kind == "saveRemark":
        row, err = ns["_dept_review_save_remark"](db, u, case["stage"], case["pid"], case.get("text"),
                                                  case.get("band"))
        return {"ok": row is not None, "err": err, "calls": log}
    raise ValueError("unknown kind %r" % kind)


def derive(src, cases, mutate=None):
    out = {}
    for c in cases["cases"]:
        try:
            out[c["id"]] = run_case(src, cases["defaults"], c, mutate)
        except Exception as exc:  # noqa: BLE001 -- under a mutation, a raise is a changed answer
            if mutate is None:
                raise
            out[c["id"]] = "raised %s" % type(exc).__name__
    return out


def provenance(src):
    return {"onehrCommit": SHA, "fileSha256": src["fileSha256"],
            "definitions": {n: {"file": "app.py", "line": ln, "sourceSha256": slice_a.sha256(seg)}
                            for n, (ln, seg) in sorted(src["app"].items())}}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args(argv)
    src = load(args.repo)
    with open(CASES_PATH) as f:
        cases = json.load(f)
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_3.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src),
           "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        with open(FIXTURE_PATH) as f:
            old = json.load(f)
        if old.get("results") != doc["results"] or old.get("provenance") != doc["provenance"]:
            print("slice midyear 3 fixture differs from a fresh derive")
            return 1
        print("slice midyear 3 fixture matches (%d cases)" % len(doc["results"]))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
