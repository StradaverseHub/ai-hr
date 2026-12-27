"""Performance Core slice A: participation and seat parity, derived from OneHR's own code at the baseline.

The P1 extractor runs pure functions in a sandbox with no database. Participation and the seat rules are not pure in
OneHR: they read the users, cycles, roles and seat tables. So this oracle runs OneHR's REAL definitions (read with
`git show <sha>:app.py`, never imported, never run against a real database) on synthetic rows in an in-memory SQLite,
with request-cache shims (no Flask). It runs BOTH OneHR answers for participation -- the SQL predicate the lists use
(`participant_sql`) and its Python mirror (`participation`) -- and refuses a case where they disagree.

Shims (named, so a reviewer can check each): g, has_request_context, has_app_context, _req_cache (no request, no
cache), _today_myt (the derive day in MYT, the same day SQLite's date('now', '+8 hours') gives), bu_groups_all (the
active calib_bu_groups rows; OneHR's own loader also builds unit and people indexes this rule never reads),
_bu_unit_pick (first scope: it orders the tiers only, and the test compares kinds as a set), _ba.is_grade_h
(build_assignments.is_grade_h, read from the same commit).

Run:
  python3.11 scripts/onehr-parity/slice_a.py --repo <leadership-360-staging>            # writes the fixture
  python3.11 scripts/onehr-parity/slice_a.py --repo <leadership-360-staging> --check    # exit 1 on any difference
"""
import argparse
import ast
import datetime as _dt
import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
SHA = "cc994df2"
CASES_PATH = os.path.join(HERE, "cases-slice-a.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "slice-a-%s.json" % SHA)
# Oracles whose cases sum floats with sum() are pinned to OneHR production's interpreter: since Python 3.12 float sum() is
# compensated, so the same weights can total differently (6.35 + 4.488 + 89.157 is 99.995 on 3.11, 99.99499999999999 on 3.12+).
PIN_PYTHON = (3, 11)


def require_python_pin(what):
    """Refuse (SystemExit with a clear message) on any interpreter but OneHR production's Python 3.11."""
    if sys.version_info[:2] != PIN_PYTHON:
        raise SystemExit("%s: its cases sum float weights with sum(), which differs from Python 3.12 on; OneHR production runs "
                         "Python %d.%d. Run it on Python %d.%d (found %d.%d), e.g. /opt/homebrew/bin/python3.11."
                         % ((what,) + PIN_PYTHON * 2 + tuple(sys.version_info[:2])))


DEFAULT_REPO = os.path.abspath(os.path.join(HERE, "..", "..", "..", "..", "leadership-360-staging"))

# OneHR definitions this oracle runs, by file. Every one is recorded with its line and source SHA256.
APP_DEFS = (
    "_row_get", "grade_num", "below_min_grade", "is_grade_h", "active_cycle", "cycle_exclusions", "unit_out",
    "_offline_pm_ids", "_urole_map", "urole_auto_full", "urole_of", "urole_modules_of", "urole_allows",
    "participation", "idp_participation", "_excl_idp_out",
    "_grade_num_sql", "min_grade_sql", "no360_sql", "unit_out_sql", "cycle_scope_sql", "offline_part_sql",
    "urole_confirmed_sql", "urole_allows_sql", "participant_sql",
    "_hod_seat_kinds", "_hod_review_holders", "hod_has_role", "gradeh_hod_has_role", "buceo_seats", "_buceo_col_seat",
    "bu_groups_of_calibrator", "calibration_tier_of", "_review_bg_leader",
)
APP_CONSTANTS = ("UROLE_MODULES", "UROLE_MODULE_KEYS", "UROLE_PARENT", "UROLE_SELF_KEYS", "UROLE_LMS_SUBS",
                 "UROLE_DEFAULTS", "UROLE_REVIEW_MODULES", "UROLE_SERVICE_KEY")
BA_DEFS = ("is_grade_h",)

SCHEMA = """
CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT NOT NULL DEFAULT 'employee', left_at TEXT, job_grade,
  business_group TEXT, company TEXT, department TEXT, confirmation_date TEXT, years_of_service REAL,
  user_role_id INTEGER, is_demo INTEGER NOT NULL DEFAULT 0, hod_id INTEGER, bgceo_bg TEXT, buceo_bg TEXT,
  buceo_company TEXT);
CREATE TABLE cycles (id INTEGER PRIMARY KEY, is_active INTEGER, min_job_grade INTEGER);
CREATE TABLE cycle_exclusions (cycle_id INTEGER, business_group TEXT, company TEXT, department TEXT NOT NULL DEFAULT '');
CREATE TABLE cycle_participants (cycle_id INTEGER, subject_id INTEGER, mode TEXT, idp_out INTEGER NOT NULL DEFAULT 0);
CREATE TABLE offline_results (subject_id INTEGER, cycle_id INTEGER, scope TEXT, status TEXT);
CREATE TABLE user_roles (id INTEGER PRIMARY KEY, name TEXT, builtin TEXT, retired_at TEXT);
CREATE TABLE user_role_modules (role_id INTEGER, module TEXT);
CREATE TABLE app_settings (key TEXT, value TEXT);
CREATE TABLE buceo_seats (business_group TEXT, company TEXT, user_id INTEGER);
CREATE TABLE calib_bu_groups (id INTEGER PRIMARY KEY, name TEXT, business_group TEXT, company TEXT,
  calibrator_id INTEGER, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE pm_calibration_groups (id INTEGER PRIMARY KEY, calibrator_id INTEGER);
"""
ROLE_IDS = {"full": 1, "basic": 2, "bgceo": 3, "none": 4}


def git_show(repo, sha, path):
    return subprocess.run(["git", "-C", repo, "show", "%s:%s" % (sha, path)], check=True,
                          capture_output=True, text=True).stdout


def sha256(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def pick(source, defs, consts=()):
    """{name: (line, segment)} for each top-level def / assignment named (the LAST def wins, as in Python), plus the
    top-level `NAME.update(...)` statements of a picked constant, in source order."""
    tree = ast.parse(source)
    found, order = {}, []
    for node in tree.body:
        name = None
        if isinstance(node, ast.FunctionDef) and node.name in defs:
            name = node.name
        elif isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name) \
                and node.targets[0].id in consts:
            name = node.targets[0].id
        elif isinstance(node, ast.Expr) and isinstance(node.value, ast.Call) \
                and isinstance(node.value.func, ast.Attribute) and isinstance(node.value.func.value, ast.Name) \
                and node.value.func.value.id in consts and node.value.func.attr == "update":
            name = "%s.update@%d" % (node.value.func.value.id, node.lineno)
        if name:
            found[name] = (node.lineno, ast.get_source_segment(source, node))
            if name not in order:
                order.append(name)
    missing = [n for n in tuple(defs) + tuple(consts) if n not in found]
    if missing:
        raise SystemExit("not found at %s: %s" % (SHA, ", ".join(missing)))
    return found, order


def load(repo):
    app, ba = git_show(repo, SHA, "app.py"), git_show(repo, SHA, "build_assignments.py")
    a, a_order = pick(app, APP_DEFS, APP_CONSTANTS)
    b, _ = pick(ba, BA_DEFS)
    return {"app": a, "app_order": a_order, "ba": b, "fileSha256": {"app.py": sha256(app),
                                                                     "build_assignments.py": sha256(ba)}}


def namespace(src, today, mutate=None):
    """Exec the picked definitions with the named shims. `mutate` = (name, old, new): one textual change to one
    definition (falsification); refused unless `old` occurs exactly once in it."""
    ba_ns = {}
    exec(src["ba"]["is_grade_h"][1], ba_ns)
    ns = {"sqlite3": sqlite3, "g": types.SimpleNamespace(), "has_request_context": lambda: False,
          "has_app_context": lambda: False, "_req_cache": lambda: {}, "_today_myt": lambda: today,
          "_ba": types.SimpleNamespace(is_grade_h=ba_ns["is_grade_h"]),
          "_bu_unit_pick": lambda db, u, scopes: scopes[0],
          "lms_on": lambda: False, "gradeh_on": lambda: True,
          "get_db": lambda: (_ for _ in ()).throw(RuntimeError("no database outside the case"))}

    def bu_groups_all(db):
        return {r["id"]: dict(r) for r in db.execute("SELECT * FROM calib_bu_groups WHERE active=1")}
    ns["bu_groups_all"] = bu_groups_all
    for name in src["app_order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise ValueError("mutation %r must match once in %s" % (mutate[1], name))
            seg = seg.replace(mutate[1], mutate[2])
        exec(seg, ns)
    return ns


def resolve_date(v, today):
    """Symbolic dates: 'T' (today MYT), 'T-400', 'T+1'; a literal ISO date or None passes through."""
    if not isinstance(v, str) or not v.startswith("T"):
        return v
    days = int(v[1:]) if len(v) > 1 else 0
    return (today + _dt.timedelta(days=days)).isoformat()


def role_modules(ns):
    full = set(ns["UROLE_DEFAULTS"]["full"])
    return {"full": full, "basic": set(ns["UROLE_DEFAULTS"]["basic"]),
            # OneHR's hand-given "BG CEO" user role (Chris 2026-11-01): Full minus competency and the Career Plan
            "bgceo": full - {"competency", "idp"}, "none": set()}


def build_db(ns, world, today):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    mods = role_modules(ns)
    for key, rid in ROLE_IDS.items():
        db.execute("INSERT INTO user_roles(id, name, builtin) VALUES (?,?,?)",
                   (rid, key, key if key in ("full", "basic") else None))
        db.executemany("INSERT INTO user_role_modules VALUES (?,?)", [(rid, m) for m in sorted(mods[key])])
    if world.get("service_counts"):
        db.execute("INSERT INTO app_settings VALUES (?, '1')", (ns["UROLE_SERVICE_KEY"],))
    if world.get("cycle", True) is not None:
        db.execute("INSERT INTO cycles VALUES (1, 1, ?)", ((world.get("cycle") or {}).get("min_job_grade"),))
    for u in world.get("users", []):
        row = dict(u)
        row["confirmation_date"] = resolve_date(row.get("confirmation_date"), today)
        role = row.pop("hand_role", None)
        row["user_role_id"] = ROLE_IDS[role] if role else None
        cols = sorted(row)
        db.execute("INSERT INTO users(%s) VALUES (%s)" % (",".join(cols), ",".join("?" * len(cols))),
                   [row[c] for c in cols])
    for x in world.get("exclusions", []):
        db.execute("INSERT INTO cycle_exclusions VALUES (1,?,?,?)", (x["business_group"], x["company"], x["department"]))
    for p in world.get("overrides", []):
        db.execute("INSERT INTO cycle_participants VALUES (1,?,?,?)", (p["subject_id"], p.get("mode"), p.get("idp_out", 0)))
    for s in world.get("offline", []):
        db.execute("INSERT INTO offline_results VALUES (?, 1, 'pmtm', ?)", (s, "current"))
    for s in world.get("buceo_seats", []):
        db.execute("INSERT INTO buceo_seats VALUES (?,?,?)", (s["business_group"], s["company"], s["user_id"]))
    for gr in world.get("bu_groups", []):
        db.execute("INSERT INTO calib_bu_groups VALUES (?,?,?,?,?,?)", (gr["id"], gr["name"], gr["business_group"],
                                                                        gr["company"], gr["calibrator_id"], gr.get("active", 1)))
    for gr in world.get("gc_groups", []):
        db.execute("INSERT INTO pm_calibration_groups VALUES (?,?)", (gr["id"], gr["calibrator_id"]))
    return db


def run_case(src, case, today, mutate=None):
    ns = namespace(src, today, mutate)
    db = build_db(ns, case["world"], today)
    try:
        return _run(ns, db, case)
    finally:
        db.close()


def _run(ns, db, case):
    uid = case["uid"]
    u = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
    if case["kind"] == "participation":
        module = case.get("module")
        sql = bool(db.execute("SELECT 1 FROM users WHERE id=? AND " + ns["participant_sql"](module=module),
                              (uid,)).fetchone())
        takes, why = ns["participation"](db, u, None, module)
        if sql != takes:
            raise AssertionError("%s: participant_sql=%s but participation()=%s" % (case["id"], sql, takes))
        has_plan, plan_why = ns["idp_participation"](db, u)
        return {"takingPart": takes, "why": why, "careerPlan": has_plan, "careerWhy": plan_why}
    if case["kind"] == "seats":
        tiers = sorted({t for t, _k in ns["calibration_tier_of"](db, u)})
        return {"hodHasRole": ns["hod_has_role"](db, uid), "gradeHHodHasRole": ns["gradeh_hod_has_role"](db, uid),
                "tiers": tiers, "bgLeader": ns["_review_bg_leader"](db, u)}
    raise ValueError(case["kind"])


def today_myt():
    return (_dt.datetime.now(_dt.timezone.utc) + _dt.timedelta(hours=8)).date()


def derive(src, cases, today, mutate=None):
    out = {}
    for c in cases:
        try:
            out[c["id"]] = run_case(src, c, today, mutate)
        except Exception as exc:  # a mutation that crashes counts as a change
            if mutate is None:
                raise
            out[c["id"]] = "raised %s" % type(exc).__name__
    return out


def provenance(src):
    defs = {n: {"file": "app.py", "line": ln, "sourceSha256": sha256(seg)} for n, (ln, seg) in sorted(src["app"].items())}
    defs["build_assignments.is_grade_h"] = {"file": "build_assignments.py", "line": src["ba"]["is_grade_h"][0],
                                            "sourceSha256": sha256(src["ba"]["is_grade_h"][1])}
    return {"onehrCommit": SHA, "fileSha256": src["fileSha256"], "definitions": defs}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))["cases"]
    results = derive(src, cases, today_myt())
    doc = {"comment": "Generated by slice_a.py from OneHR's own code; never hand-edited. Dates in cases are relative "
                      "to the derive day (T = today MYT), so the results hold for any day.",
           "provenance": provenance(src),
           "userRoles": {k: sorted(v) for k, v in role_modules(namespace(src, today_myt())).items()},
           "results": [{"id": c["id"], "expected": results[c["id"]]} for c in cases]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if any(old.get(k) != doc[k] for k in ("results", "provenance", "userRoles")):
            print("slice A fixture differs from a fresh derive")
            return 1
        print("slice A fixture matches (%d cases)" % len(cases))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1, sort_keys=False)
        f.write("\n")
    print("wrote %s (%d cases)" % (os.path.relpath(FIXTURE_PATH), len(cases)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
