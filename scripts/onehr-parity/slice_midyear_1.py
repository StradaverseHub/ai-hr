"""Mid-Year slice 1: the KPI check-in's gates, run as OneHR's REAL code.

As slice_c.py: OneHR's definitions at the baseline (read with `git show <sha>:app.py`, never imported, never run against
a real database) run on synthetic rows in an in-memory SQLite. The cases cover:
  - the cycle half (cycle_row_is_mid_year / cycle_row_is_early_year; half 0 is falsy);
  - the window (window_state / window_closed for the check-in cells, with each personal pass);
  - a figure (_agent_figure) and a 1-5 rating line (_rating_line_error);
  - recording one draft figure (_review_record_one: window, finite, own line, BU-level, the lock and a line added since,
    editable, rating line);
  - the person's Confirm (_review_do_confirm, _review_added_check, _review_do_confirm_added: window, BU-only, unkeyed,
    the AE / OU supporting-FILE gate, the overall remark, the legacy justification, what is promoted, the lock).

Shims (named; each reads the case's world or is fixed):
  window_dates / _now_myt / cycle_opens_by_date / quick_start_pass / _reopen_pass / _late_pass / _added_pass (the case's
  window), attach_pm_chains (the pm_kpi_results row as `result`), pm_bu_level_names (world.buLevelNames),
  cycle_module_on (world.evidenceOn), _review_unified_on (world.unified), kpis_bu_only (world.buOnly), review_state
  (its line preparation only: bu_level, can_edit, has_value, score = the case's score_label; the scorer is ported
  elsewhere and the Total KPI score is never worked out), own_view_targets (the same score), active_cycle_id (1),
  is_demo_account (False: the demo bypass is not ported). No-ops: _reopen_close, _late_close, _rating_record_refresh,
  log_activity, pm_score_targets, _late_band_pin_ensure.

Run:
  python3 scripts/onehr-parity/slice_midyear_1.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import datetime as _dt
import json
import math
import os
import re
import sqlite3
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-1.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-1-%s.json" % SHA)

APP_DEFS = ("_row_get", "window_state", "window_closed", "_parse_when", "_when_disp",
            "pm_review_locked", "pm_lock_time", "_pm_line_added_open", "pm_added_open_lines", "pm_added_open_ids",
            "pm_locked_line_refusal", "pm_result_entry_open", "pm_can_self_edit",
            "cycle_row_is_mid_year", "cycle_row_is_early_year",
            "_review_kpi_attachment_ids", "_review_hr_owned", "_review_kpis_needing_file", "_review_line_editable",
            "_review_record_one", "_agent_figure", "_review_overall_remark", "_review_unkeyed",
            "_review_submit_blockers", "_review_do_confirm", "_review_added_check", "_review_do_confirm_added",
            "kpi_is_rating_line", "_rating_line_error", "_kpi_unit_key", "kpi_unit_normalise")
APP_CONSTANTS = ("WINDOW_CELLS", "_WINDOW_SUBJECT", "PM_LOCKED_SAYS", "RATING_LINE_PICK_MSG", "_KPI_BU_ONLY_NOTHING",
                 "KPI_UNIT_MAX", "KPI_UNIT_SCALES", "KPI_UNIT_GROUPS", "KPI_UNITS", "KPI_UNIT_ALIASES",
                 "_KPI_UNIT_RULES", "PM_LINE_ORDER_W")

SCHEMA = """
CREATE TABLE users (id INTEGER PRIMARY KEY, employee_id TEXT, name TEXT);
CREATE TABLE pm_kpi_targets (id INTEGER PRIMARY KEY, subject_id INTEGER, cycle_id INTEGER, kpi_name TEXT, unit TEXT,
  rate1, rate2, rate3, rate4, rate5, status TEXT, created_at TEXT, seq INTEGER, weightage REAL, score_label TEXT);
CREATE TABLE pm_kpi_results (kpi_target_id INTEGER UNIQUE, actual_value REAL, draft INTEGER, admin_filled INTEGER,
  submitted_at TEXT, submitted_by INTEGER, note TEXT);
CREATE TABLE pm_review_session (subject_id INTEGER, cycle_id INTEGER, locked_at TEXT, locked_by INTEGER,
  UNIQUE(subject_id, cycle_id));
CREATE TABLE pm_overall_remarks (cycle_id INTEGER, subject_id INTEGER, remark TEXT, draft INTEGER, submitted_at TEXT,
  submitted_by INTEGER);
CREATE TABLE pm_evidence (id INTEGER PRIMARY KEY, author_id INTEGER, kind TEXT);
CREATE TABLE pm_evidence_links (evidence_id INTEGER, target_kind TEXT, target_ref TEXT);
CREATE TABLE pm_evidence_attachments (evidence_id INTEGER, removed_at TEXT);
"""


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def world_of(defaults, case):
    """The case's world over the cases file's defaults (the vitest file merges the same way)."""
    w = dict(defaults["world"])
    w.update(case.get("world") or {})
    win = dict(defaults["window"])
    win.update((case.get("world") or {}).get("window") or {})
    w["window"] = win
    w["lines"] = [dict(defaults["line"], **ln) for ln in w.get("lines") or []]
    return w


def namespace(src, world, mutate=None):
    """Exec the picked definitions with the named shims. `mutate` = (name, old, new): one textual change to one
    definition (falsification); refused unless `old` occurs exactly once in it."""
    win = world["window"]

    def attach_pm_chains(db, ts, include_drafts=True):
        for t in ts:
            r = db.execute("SELECT * FROM pm_kpi_results WHERE kpi_target_id=?", (t["id"],)).fetchone()
            t["result"] = dict(r) if r else None

    def review_state(db, u):
        ts = [dict(t) for t in db.execute("SELECT * FROM pm_kpi_targets WHERE subject_id=1 AND cycle_id=1 ORDER BY "
                                          + ns["PM_LINE_ORDER_W"])]
        attach_pm_chains(db, ts)
        names = set(world["buLevelNames"])
        for t in ts:
            t["bu_level"] = " ".join((t["kpi_name"] or "").lower().split()) in names
            t["can_edit"] = bool(ns["pm_can_self_edit"](t) and not t["bu_level"] and ns["pm_result_entry_open"](t))
            t["has_value"] = bool(t["result"] and t["result"]["actual_value"] is not None)
            t["score"] = {"label": t["score_label"]}
        return {"targets": ts}

    def own_view_targets(db, u, ts, cid=None):
        for t in ts:
            t["score"] = {"label": t["score_label"]}
        return True

    noop = lambda *a, **k: None  # noqa: E731
    ns = {
        "re": re, "math": math, "datetime": _dt.datetime, "sqlite3": sqlite3, "json": json,
        "window_dates": lambda db, cell, cycle_id=None: (win["opens"], win["closes"]),
        "_now_myt": lambda: _dt.datetime.strptime(win["now"], "%Y-%m-%d %H:%M"),
        "cycle_opens_by_date": lambda db, cycle_id=None: win["opensByDate"],
        "quick_start_pass": lambda *a, **k: win["quickStartPass"],
        "_reopen_pass": lambda *a, **k: win["reopenPass"],
        "_late_pass": lambda *a, **k: win["latePass"],
        "_added_pass": lambda *a, **k: win["addedPass"],
        "_LATE_PIN_AXIS": set(), "request": types.SimpleNamespace(method="GET"), "session": {},
        "_late_band_pin_ensure": noop, "active_cycle": lambda db: None, "kpi_setting_runs": lambda c: True,
        "_KPI_SETTING_ELSEWHERE": "",
        "attach_pm_chains": attach_pm_chains,
        "pm_bu_level_names": lambda db, u, cid=None: set(world["buLevelNames"]),
        "cycle_module_on": lambda key, db=None, cycle_id=None: world["evidenceOn"],
        "_review_unified_on": lambda u: world["unified"],
        "kpis_bu_only": lambda db, u, cid=None: world["buOnly"],
        "review_state": review_state, "own_view_targets": own_view_targets,
        "active_cycle_id": lambda db: 1, "is_demo_account": lambda u: False,
        "_reopen_close": noop, "_late_close": noop, "_rating_record_refresh": noop, "log_activity": noop,
        "pm_score_targets": noop, "PM_LABEL_NAMES": {}, "_commas": str, "_review_kpi_cited": lambda *a: True,
        "welcome_identity": lambda u: {},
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
    db.execute("INSERT INTO users(id, employee_id, name) VALUES (1, 'P0001', 'Person A')")
    for i, t in enumerate(world["lines"]):
        db.execute("INSERT INTO pm_kpi_targets(id, subject_id, cycle_id, kpi_name, unit, rate1, rate2, rate3, rate4, "
                   "rate5, status, created_at, seq, weightage, score_label) VALUES (?,1,1,?,?,?,?,?,?,?,?,?,?,10,?)",
                   (t["id"], t["kpi_name"], t["unit"], t["rate1"], t["rate2"], t["rate3"], t["rate4"], t["rate5"],
                    t["status"], t["created_at"], i, t["score_label"]))
        r = t.get("result")
        if r is not None:
            db.execute("INSERT INTO pm_kpi_results(kpi_target_id, actual_value, draft, admin_filled, submitted_at, "
                       "submitted_by, note) VALUES (?,?,?,?,?,1,?)",
                       (t["id"], r.get("actual_value"), r.get("draft"), r.get("admin_filled"), r.get("submitted_at"),
                        r.get("note")))
    if world["sessionLockedAt"] is not None:
        db.execute("INSERT INTO pm_review_session(subject_id, cycle_id, locked_at, locked_by) VALUES (1,1,?,1)",
                   (world["sessionLockedAt"],))
    if world["overallRemark"] is not None:
        db.execute("INSERT INTO pm_overall_remarks(cycle_id, subject_id, remark, draft) VALUES (1,1,?,1)",
                   (world["overallRemark"],))
    for i, e in enumerate(world["evidence"], start=1):
        db.execute("INSERT INTO pm_evidence(id, author_id, kind) VALUES (?,1,?)", (i, e["kind"]))
        for ln in e["links"]:
            db.execute("INSERT INTO pm_evidence_links VALUES (?,?,?)", (i, ln["target_kind"], ln["target_ref"]))
        for a in e["attachments"]:
            db.execute("INSERT INTO pm_evidence_attachments VALUES (?,?)", (i, a["removed_at"]))
    db.commit()
    return db


VAL_MARKERS = {"nan": float("nan"), "inf": float("inf"), "-inf": float("-inf")}


def run_case(src, defaults, case, mutate=None):
    world = world_of(defaults, case)
    ns = namespace(src, world, mutate)
    kind = case["kind"]
    if kind == "half":
        return {"midYear": ns["cycle_row_is_mid_year"](case["cycle"]),
                "earlyYear": ns["cycle_row_is_early_year"](case["cycle"])}
    if kind == "figure":
        return list(ns["_agent_figure"](case["raw"], case.get("unit"), case.get("arg", "actual_value"),
                                        case.get("pctOk", False)))
    if kind == "rating":
        return ns["_rating_line_error"](case["line"], case["val"])
    db = build_db(world)
    if kind == "window":
        return ns["window_closed"](db, world["window"]["cell"])
    u = db.execute("SELECT * FROM users WHERE id=1").fetchone()
    if kind == "record":
        val = VAL_MARKERS.get(case["val"], case["val"]) if isinstance(case["val"], str) else float(case["val"])
        res = ns["_review_record_one"](db, u, 1, case["kpiId"], val)
        return {"ok": bool(res.get("ok")), "error": res.get("error")}
    if kind == "confirm":
        before = {r["kpi_target_id"]: r["draft"] for r in db.execute("SELECT kpi_target_id, draft FROM pm_kpi_results")}
        ok, err = ns["_review_do_confirm"](db, u, 1)
        after = {r["kpi_target_id"]: r["draft"] for r in db.execute("SELECT kpi_target_id, draft FROM pm_kpi_results")}
        row = db.execute("SELECT locked_at FROM pm_review_session WHERE subject_id=1 AND cycle_id=1").fetchone()
        return {"ok": bool(ok), "error": err,
                "promoted": sorted(k for k, d in before.items() if d == 1 and after.get(k) == 0),
                "lockedAfter": bool(row and row["locked_at"])}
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
    doc = {"comment": "Generated by slice_midyear_1.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src),
           "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        with open(FIXTURE_PATH) as f:
            old = json.load(f)
        if old.get("results") != doc["results"] or old.get("provenance") != doc["provenance"]:
            print("slice midyear 1 fixture differs from a fresh derive")
            return 1
        print("slice midyear 1 fixture matches (%d cases)" % len(doc["results"]))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
