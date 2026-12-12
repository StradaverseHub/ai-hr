"""Mid-Year slice 4: 360 panels (rater cap, panel size, rater privacy), run as OneHR's REAL code.

As slice_midyear_3.py: OneHR's definitions at the baseline (read with `git show <sha>:app.py`, never imported, never run
against a real database) run on synthetic rows in an in-memory SQLite. The cases cover:
  - the two settings, each with No maximum (None): default_panel_size / effective_panel_size, default_assessor_cap /
    effective_assessor_cap, panel_target, _target_panel_size / _is_letter_grade (a letter grade's panel is 1),
    cap_words and the rules form's _parse_cap_form;
  - the rater cap: _assessor_load (active rows, any role) and _rater_cap_refusal, for every admin;
  - two of the five add paths as OneHR runs them: _rated_360_sync (rows back within each rater's cap, the load read
    again after each one) and _apply_line_manager_change (still their line manager, but "capped" off the panel), with
    _line_manager_conflict. The other three are inside the admin_panel route (flash, request, template) and are
    hand-cased in the vitest file with their line numbers;
  - rater privacy: _rater_order (the one numbering), _results_rater_remarks (Results' "Rater n remark") and
    _rf_360_remarks (named for the super admin alone, else "Rater N" with no name, relationship or date).

Shims (named; each reads the case's world or is fixed): _setting (world.settings), _config_cycle (the cycles row
world.configCycle, or None), _ba (ASSESSOR_CAP from build_assignments.py at the same commit), participation
((world.rated[subject], None)), gradeh_no360_refusal (world.gradeh pairs -> a fixed message), _system_admin_refuse (no-op),
_pm_move_lm_lines (0), _line_changed ([]), _myt (identity), _st_day ("day " + the stored text), has_request_context (False).

Run:
  python3 scripts/onehr-parity/slice_midyear_4.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import sqlite3
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-4.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-4-%s.json" % SHA)

APP_DEFS = ("_is_letter_grade", "_target_panel_size", "default_panel_size", "effective_panel_size",
            "default_assessor_cap", "effective_assessor_cap", "cap_words", "_parse_cap_form", "panel_target",
            "_assessor_load", "_rater_cap_refusal", "_rated_360_sync", "_line_manager_conflict",
            "_apply_line_manager_change", "_rater_order", "_results_rater_remarks", "_rf_360_remarks")
APP_CONSTANTS = ("PANEL_TARGET", "ASSESSOR_CAP_CHOICES", "PARTICIPANT_OUT_REASON", "ROLE_OUT_REASON",
                 "PROFILE_OUT_REASON", "_RATED_OUT_REASONS", "RF_SHOWN", "_RF_REL_WORD", "_RF_REL_ORDER")
BA_CONSTANTS = ("ASSESSOR_CAP",)
GRADEH_MSG = "Grade H takes no part in the 360."

SCHEMA = """
CREATE TABLE users (id INTEGER PRIMARY KEY, full_name TEXT, employee_id TEXT, manager_id INTEGER);
CREATE TABLE cycles (id INTEGER PRIMARY KEY, panel_size INTEGER, assessor_cap INTEGER);
CREATE TABLE assignments (id INTEGER PRIMARY KEY, cycle_id INTEGER, subject_id INTEGER, assessor_id INTEGER,
  relationship TEXT, archived INTEGER DEFAULT 0, archived_at TEXT, archived_by INTEGER, archive_reason TEXT,
  status TEXT DEFAULT 'pending', submitted_at TEXT);
CREATE TABLE feedback_remarks (assignment_id INTEGER, remark TEXT);
"""


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    ba = slice_a.git_show(repo, SHA, "build_assignments.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    b, _ = slice_a.pick(ba, (), BA_CONSTANTS)
    return {"app": a, "app_order": order, "ba": b,
            "fileSha256": {"app.py": slice_a.sha256(app), "build_assignments.py": slice_a.sha256(ba)}}


def world_of(defaults, case):
    """The case's world over the cases file's defaults (the vitest file merges the same way): top-level keys replace,
    each user over defaults.user, each assignment over defaults.assignment."""
    w = dict(defaults["world"])
    w.update(case.get("world") or {})
    w["users"] = [dict(defaults["user"], **p) for p in w.get("users") or []]
    w["assignments"] = [dict(defaults["assignment"], **a) for a in w.get("assignments") or []]
    return w


def build_db(world):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    for p in world["users"]:
        db.execute("INSERT INTO users VALUES (?,?,?,?)",
                   (p["id"], "Person %d" % p["id"], "P%04d" % p["id"], p.get("manager_id")))
    for c in world["cycles"]:
        db.execute("INSERT INTO cycles VALUES (?,?,?)", (c["id"], c.get("panel_size"), c.get("assessor_cap")))
    for a in world["assignments"]:
        db.execute("INSERT INTO assignments(id, cycle_id, subject_id, assessor_id, relationship, archived, "
                   "archive_reason, status, submitted_at) VALUES (?,?,?,?,?,?,?,?,?)",
                   (a["id"], a["cycle_id"], a["subject_id"], a["assessor_id"], a["relationship"], a["archived"],
                    a.get("archive_reason"), a["status"], a.get("submitted_at")))
    for r in world["remarks"]:
        db.execute("INSERT INTO feedback_remarks VALUES (?,?)", (r["assignment_id"], r["remark"]))
    db.commit()
    return db


def namespace(src, world, db, mutate=None):
    def _config_cycle():
        cid = world.get("configCycle")
        return None if cid is None else db.execute("SELECT * FROM cycles WHERE id=?", (cid,)).fetchone()

    def gradeh_no360_refusal(db_, subject_id, assessor_id):
        return GRADEH_MSG if [subject_id, assessor_id] in world["gradeh"] else None

    ns = {
        "_setting": lambda key, default=None: world["settings"].get(key, default),
        "_config_cycle": _config_cycle,
        "_ba": types.SimpleNamespace(),
        "participation": lambda db_, u, cyc, module=None: (bool(world["rated"].get(str(u["id"]))), None),
        "gradeh_no360_refusal": gradeh_no360_refusal,
        "_system_admin_refuse": lambda *a, **k: None,
        "_pm_move_lm_lines": lambda *a, **k: 0,
        "_line_changed": lambda *a, **k: [],
        "_myt": lambda raw: raw, "_st_day": lambda raw: "day %s" % raw,
        "has_request_context": lambda: False, "sqlite3": sqlite3,
    }
    exec(src["ba"]["ASSESSOR_CAP"][1], ns["_ba"].__dict__)
    for name in src["app_order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise ValueError("mutation %r must match once in %s" % (mutate[1], name))
            seg = seg.replace(mutate[1], mutate[2])
        exec(seg, ns)
    return ns


def rows_after(db):
    return [[r["id"], r["subject_id"], r["assessor_id"], r["relationship"], r["archived"], r["archive_reason"]]
            for r in db.execute("SELECT * FROM assignments ORDER BY id")]


def keyed(d):
    return {str(k): v for k, v in sorted(d.items())}


def run_case(src, defaults, case, mutate=None):
    world = world_of(defaults, case)
    db = build_db(world)
    try:
        return _run(namespace(src, world, db, mutate), world, db, case)
    finally:
        db.close()


def _run(ns, world, db, case):
    kind = case["kind"]
    cyc = None if case.get("cycle") is None else db.execute("SELECT * FROM cycles WHERE id=?",
                                                              (case["cycle"],)).fetchone()
    if kind == "config":
        return {"defaultPanel": ns["default_panel_size"](), "panel": ns["effective_panel_size"](cyc),
                "defaultCap": ns["default_assessor_cap"](), "cap": ns["effective_assessor_cap"](cyc),
                "capWords": ns["cap_words"](ns["effective_assessor_cap"](cyc)), "panelTarget": ns["panel_target"](),
                "targets": [ns["_target_panel_size"](jg) for jg in case.get("grades") or []]}
    if kind == "parseCap":
        return list(ns["_parse_cap_form"](case["form"]))
    if kind == "load":
        return keyed(ns["_assessor_load"](db, case["cycle"], case["ids"]))
    if kind == "refusal":
        return ns["_rater_cap_refusal"](db, case["cycle"], case["assessor"], case.get("load"))
    if kind == "sync":
        me = {"id": world["actor"]}
        out = ns["_rated_360_sync"](db, me, cyc, case["subject"], case["reason"])
        return {"out": list(out), "rows": rows_after(db)}
    if kind == "lmChange":
        r = ns["_apply_line_manager_change"](db, case["subject"], case["assessor"], case["cycle"],
                                             disposition=case.get("disposition", "reassign"), actor_id=world["actor"],
                                             panel=case.get("panel", True))
        mgr = db.execute("SELECT manager_id FROM users WHERE id=?", (case["subject"],)).fetchone()["manager_id"]
        return {"result": r, "rows": rows_after(db), "manager": mgr}
    if kind == "order":
        return keyed(ns["_rater_order"](db, case["subjects"], case["cycle"]))
    if kind == "resultsRemarks":
        return keyed(ns["_results_rater_remarks"](db, case["subjects"], case["cycle"]))
    if kind == "rfRemarks":
        return ns["_rf_360_remarks"](db, {"id": case["subject"]}, {"id": case["cycle"]}, named=case["named"])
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
    defs = {n: {"file": "app.py", "line": ln, "sourceSha256": slice_a.sha256(seg)}
            for n, (ln, seg) in sorted(src["app"].items())}
    for n, (ln, seg) in src["ba"].items():
        defs["_ba." + n] = {"file": "build_assignments.py", "line": ln, "sourceSha256": slice_a.sha256(seg)}
    return {"onehrCommit": SHA, "fileSha256": src["fileSha256"], "definitions": defs}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args(argv)
    src = load(args.repo)
    with open(CASES_PATH) as f:
        cases = json.load(f)
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_4.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src),
           "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        with open(FIXTURE_PATH) as f:
            old = json.load(f)
        if old.get("results") != doc["results"] or old.get("provenance") != doc["provenance"]:
            print("slice midyear 4 fixture differs from a fresh derive")
            return 1
        print("slice midyear 4 fixture matches (%d cases)" % len(doc["results"]))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
