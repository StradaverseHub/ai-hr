"""Performance Core slice F: who leads whom (`leader_role_of`), the pinned final result and the Early Year predicate,
derived from OneHR's own code at the baseline.

As slice_a.py / slice_e.py: OneHR's REAL definitions (read with `git show <sha>:app.py`, never imported, never run against
a real database) executed against a synthetic in-memory SQLite built here.

REAL (run as OneHR wrote them): leader_role_of, is_bgceo_of, is_buceo_of, _buceo_col_seat, buceo_seats,
calibration_group_of, _calib_group_map, _calib_group_map_read, hod_has_role, _hod_review_holders, _hod_seat_kinds,
calib_unit_live, calib_unit_of, _row_get, final_result (pin branch only), result_pin_of, _pin_map, _pin_map_read,
cycle_row_is_early_year, early_year_sql (its SQL is executed in SQLite).

SHIMMED (named, minimal):
  g / has_request_context / _req_cache: no request, so every read is uncached (a fresh namespace and DB per case);
  get_db: returns the case's DB (is_buceo_of reads buceo_seats through it);
  bu_groups_all: the active calib_bu_groups rows (none here);
  bu_groups_of_person: always [] (BU-level calibration groups are out of slice F; leader_role_of's second 'buceo' test
    is therefore never true here);
  _PIN_LOCAL / _CALIB_GROUP_LOCAL: OneHR's bare threading.local() globals, fresh per case (no stale cache);
  CALIB_UNIT_LIVE stays False (the Calibration BU is dark at the baseline: the unit on file decides).
Not exercised: final_result's non-pin branch (needs the scoring tables; the pin branch returns before it).

Fixture shape (fixtures/slice-f-<sha>.json), results[] ordered, each {id, ...inputs, expected}:
  relation: {id, group:"relation", viewer, subject (user ids), viewerIsAdmin,
             people:[{id, companyId, businessGroup, managerId, hodId}],
             buCeoSeats:[{holderId, companyId, businessGroup}], bgCeoSeats:[{holderId, businessGroup}],
             groupChiefGroups:[{groupId, calibratorId, members:[ids]}],
             expected: "admin"|"bgceo"|"group"|"buceo"|"hod"|"lm"|null}
  pin:      {id, group:"pin", pin:{band, stage, detail} (all strings or null), expected: null | {band, final, stage, score_valid}}
  early_year: {id, group:"early_year", kind, half (string|int|null), expected: bool (early_year_sql run in SQLite),
             expectedPy: bool (cycle_row_is_early_year; always equal to expected here)}

Run:
  python3.11 scripts/onehr-parity/slice_f.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import sqlite3
import sys
import threading
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402  (git_show, pick, sha256, DEFAULT_REPO: one oracle pattern)

SHA = slice_a.SHA
FIXTURE_PATH = os.path.join(HERE, "fixtures", "slice-f-%s.json" % SHA)

APP_DEFS = ("_row_get", "is_bgceo_of", "is_buceo_of", "_buceo_col_seat", "buceo_seats", "calibration_group_of",
            "_calib_group_map", "_calib_group_map_read", "_hod_seat_kinds", "_hod_review_holders", "hod_has_role",
            "calib_unit_live", "calib_unit_of", "leader_role_of", "result_pin_of", "_pin_map", "_pin_map_read",
            "final_result", "cycle_row_is_early_year", "early_year_sql")
APP_CONSTANTS = ("CALIB_UNIT_LIVE",)

SCHEMA = """
CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT NOT NULL DEFAULT 'employee', business_group TEXT, company TEXT,
  manager_id INTEGER, hod_id INTEGER, bgceo_bg TEXT, buceo_bg TEXT, buceo_company TEXT);
CREATE TABLE buceo_seats (business_group TEXT, company TEXT, user_id INTEGER);
CREATE TABLE calib_bu_groups (id INTEGER PRIMARY KEY, calibrator_id INTEGER, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE pm_calibration_groups (id INTEGER PRIMARY KEY, calibrator_id INTEGER);
CREATE TABLE pm_calibration_group_members (subject_id INTEGER, group_id INTEGER);
CREATE TABLE result_pins (cycle_id INTEGER, subject_id INTEGER, kind TEXT, band TEXT, stage TEXT, detail TEXT,
  business_group TEXT, company TEXT, hod_id INTEGER, group_id INTEGER);
CREATE TABLE cycles (id INTEGER PRIMARY KEY, kind TEXT, half);
"""


def P(i, co, bg, mgr=None, hod=None):
    return {"id": i, "companyId": co, "businessGroup": bg, "managerId": mgr, "hodId": hod}


# Subject 100 is in BG "BG1", company "C1"; manager 1, HOD 2. Viewers are other ids.
def _world(viewer, extra=(), admin=False, bu=(), bg=(), groups=(), subject_mgr=None, subject_hod=None, subject=100):
    people = [P(subject, "C1", "BG1", subject_mgr, subject_hod)] + [P(*e) if isinstance(e, tuple) else e for e in extra]
    return {"viewer": viewer, "subject": subject, "viewerIsAdmin": admin, "people": people,
            "buCeoSeats": [{"holderId": h, "companyId": c, "businessGroup": b} for h, c, b in bu],
            "bgCeoSeats": [{"holderId": h, "businessGroup": b} for h, b in bg],
            "groupChiefGroups": [{"groupId": gid, "calibratorId": cal, "members": list(m)} for gid, cal, m in groups]}


def _rel(cid, viewer, **kw):
    # the viewer is a person of the same unit unless the case adds them with other columns
    extra = kw.pop("extra", None)
    if extra is None:
        extra = [(viewer, "C1", "BG1")]
    return dict(_world(viewer, extra=extra, **kw), id=cid, group="relation")


RELATION = [
    _rel("admin", 7, admin=True),
    _rel("admin_beats_bgceo_lm", 7, admin=True, bg=[(7, "BG1")], subject_mgr=7),
    _rel("bgceo_of_subject_group", 7, bg=[(7, "BG1")]),
    _rel("bgceo_other_group_nobody", 7, bg=[(7, "BG2")]),
    _rel("bgceo_beats_group_chief", 7, bg=[(7, "BG1")], groups=[(1, 7, [100])]),
    _rel("bgceo_beats_hod_lm", 7, bg=[(7, "BG1")], subject_mgr=7, subject_hod=7),
    _rel("group_chief_of_calibration_group", 8, groups=[(1, 8, [100])]),
    _rel("group_chief_of_other_group_nobody", 8, groups=[(1, 8, [101]), (2, 9, [100])],
         extra=[(8, "C1", "BG1"), (101, "C1", "BG1")]),
    _rel("group_beats_buceo", 8, groups=[(1, 8, [100])], bu=[(8, "C1", "BG1")]),
    _rel("group_beats_hod_lm", 8, groups=[(1, 8, [100])], subject_mgr=8, subject_hod=8),
    _rel("buceo_of_subject_unit", 9, bu=[(9, "C1", "BG1")]),
    _rel("buceo_other_company_nobody", 9, bu=[(9, "C2", "BG1")]),
    _rel("buceo_beats_lm", 9, bu=[(9, "C1", "BG1")], subject_mgr=9),
    _rel("buceo_beats_hod", 9, bu=[(9, "C1", "BG1")], subject_hod=9),
    _rel("hod_of_subject", 2, subject_hod=2),
    _rel("hod_beats_lm", 2, subject_hod=2, subject_mgr=2),
    _rel("hod_who_is_group_chief_elsewhere_loses_role_so_lm", 2, subject_hod=2, subject_mgr=2,
         groups=[(5, 2, [101])], extra=[(2, "C1", "BG1"), (101, "C1", "BG1")]),
    _rel("hod_who_is_group_chief_elsewhere_loses_role_so_nobody", 2, subject_hod=2,
         groups=[(5, 2, [101])], extra=[(2, "C1", "BG1"), (101, "C1", "BG1")]),
    _rel("hod_who_is_buceo_elsewhere_loses_role", 2, subject_hod=2, bu=[(2, "C2", "BG1")], subject_mgr=2),
    _rel("hod_who_is_bgceo_elsewhere_loses_role", 2, subject_hod=2, bg=[(2, "BG2")]),
    _rel("hod_keeps_role_with_no_seat", 2, subject_hod=2, bu=[(9, "C2", "BG1")], groups=[(5, 8, [101])],
         extra=[(2, "C1", "BG1"), (101, "C1", "BG1")]),
    _rel("line_manager", 1, subject_mgr=1),
    _rel("line_manager_not_hod", 1, subject_mgr=1, subject_hod=2),
    _rel("nobody", 6),
    _rel("nobody_hod_is_someone_else", 6, subject_mgr=1, subject_hod=2),
    _rel("self_admin", 100, admin=True, extra=[]),
    _rel("self_bgceo", 100, bg=[(100, "BG1")], extra=[]),
    _rel("self_line_manager_of_own_id", 100, subject_mgr=100, subject_hod=100, extra=[]),
    _rel("admin_without_seat_other_group", 7, admin=True, extra=[(7, "C9", "BG9")]),
]


def _pin(cid, band, stage, detail):
    return {"id": cid, "group": "pin", "pin": {"band": band, "stage": stage, "detail": detail}}


PIN = [
    _pin("band_null", None, "Final", None),
    _pin("band_empty", "", "Final", "{}"),
    _pin("band_null_stage_partial", None, "BU CEO locked -- BG CEO still to lock", "{}"),
    _pin("stage_null_final", "Exceeds", None, "{}"),
    _pin("stage_empty_final", "Exceeds", "", "{}"),
    _pin("stage_final", "Meets", "Final", "{}"),
    _pin("stage_partial", "Meets", "BU CEO locked -- BG CEO still to lock", "{}"),
    _pin("detail_null", "Meets", "Final", None),
    _pin("detail_empty_string", "Meets", "Final", ""),
    _pin("score_valid_true", "Meets", "Final", '{"score_valid": true}'),
    _pin("score_valid_false", "Meets", "Final", '{"score_valid": false}'),
    _pin("score_valid_zero", "Meets", "Final", '{"score_valid": 0}'),
    _pin("score_valid_null", "Meets", "Final", '{"score_valid": null}'),
    _pin("score_valid_missing", "Meets", "Final", '{"other": 1}'),
    _pin("detail_broken_json", "Meets", "Final", "{not json"),
    _pin("detail_broken_with_false_text", "Meets", "Final", '{"score_valid": false'),
    _pin("false_and_partial_stage", "Low", "BU CEO locked", '{"score_valid": false}'),
]

EARLY_YEAR = [{"id": i, "group": "early_year", "kind": k, "half": h} for i, k, h in (
    ("kind_early_year_half_null", "early_year", None),
    ("kind_early_year_half_1", "early_year", 1),
    ("kind_early_year_half_0", "early_year", 0),
    ("kind_null_half_0", None, 0),
    ("kind_null_half_1", None, 1),
    ("kind_null_half_2", None, 2),
    ("kind_null_half_null", None, None),
    ("kind_empty_half_0", "", 0),
    ("kind_year_end_half_0", "year_end", 0),
    ("kind_year_end_half_1", "year_end", 1),
    ("kind_year_end_half_2", "year_end", 2),
    ("kind_year_end_half_null", "year_end", None),
    ("kind_early_year_half_2", "early_year", 2),
)]

CASES = RELATION + PIN + EARLY_YEAR


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def namespace(src, db):
    ns = {"sqlite3": sqlite3, "os": os, "json": json, "threading": threading, "g": types.SimpleNamespace(),
          "has_request_context": lambda: False, "_req_cache": lambda: {}, "get_db": lambda: db,
          "bu_groups_all": lambda _db: {r["id"]: dict(r) for r in _db.execute(
              "SELECT * FROM calib_bu_groups WHERE active=1")},
          "bu_groups_of_person": lambda _db, _subject: [],
          "_PIN_LOCAL": threading.local(), "_CALIB_GROUP_LOCAL": threading.local(), "_PIN_ORG_KEYS": ()}
    for name in src["order"]:
        exec(src["app"][name][1], ns)
    return ns


def _db():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    return db


def run_relation(src, c):
    db = _db()
    try:
        bgceo = {s["holderId"]: s["businessGroup"] for s in c["bgCeoSeats"]}
        buceo = {}
        for s in c["buCeoSeats"]:
            buceo.setdefault(s["holderId"], (s["businessGroup"], s["companyId"]))
            db.execute("INSERT INTO buceo_seats VALUES (?,?,?)", (s["businessGroup"], s["companyId"], s["holderId"]))
        for p in c["people"]:
            role = "admin" if (c["viewerIsAdmin"] and p["id"] == c["viewer"]) else "employee"
            bu = buceo.get(p["id"], (None, None))
            db.execute("INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?)",
                       (p["id"], role, p["businessGroup"], p["companyId"], p["managerId"], p["hodId"],
                        bgceo.get(p["id"]), bu[0], bu[1]))
        for gr in c["groupChiefGroups"]:
            db.execute("INSERT INTO pm_calibration_groups VALUES (?,?)", (gr["groupId"], gr["calibratorId"]))
            db.executemany("INSERT INTO pm_calibration_group_members VALUES (?,?)",
                           [(m, gr["groupId"]) for m in gr["members"]])
        ns = namespace(src, db)
        get = lambda i: db.execute("SELECT * FROM users WHERE id=?", (i,)).fetchone()  # noqa: E731
        return ns["leader_role_of"](db, get(c["viewer"]), get(c["subject"]))
    finally:
        db.close()


def run_pin(src, c):
    db = _db()
    try:
        p = c["pin"]
        db.execute("INSERT INTO result_pins (cycle_id, subject_id, kind, band, stage, detail) VALUES (1,100,'pm',?,?,?)",
                   (p["band"], p["stage"], p["detail"]))
        ns = namespace(src, db)
        return ns["final_result"](db, {"id": 100}, 1, "pm")
    finally:
        db.close()


def run_early_year(src, c):
    db = _db()
    try:
        db.execute("INSERT INTO cycles (id, kind, half) VALUES (1,?,?)", (c["kind"], c["half"]))
        ns = namespace(src, db)
        sql = bool(db.execute("SELECT 1 FROM cycles c WHERE " + ns["early_year_sql"]("c")).fetchone())
        py = bool(ns["cycle_row_is_early_year"](db.execute("SELECT * FROM cycles WHERE id=1").fetchone()))
        if sql != py:
            raise AssertionError("%s: early_year_sql=%s but cycle_row_is_early_year=%s" % (c["id"], sql, py))
        return {"expected": sql, "expectedPy": py}
    finally:
        db.close()


def run_case(src, c):
    if c["group"] == "relation":
        return run_relation(src, c)
    if c["group"] == "pin":
        return run_pin(src, c)
    return run_early_year(src, c)


def derive(src):
    return {c["id"]: run_case(src, c) for c in CASES}


def provenance(src):
    defs = {n: {"file": "app.py", "line": ln, "sourceSha256": slice_a.sha256(seg)}
            for n, (ln, seg) in sorted(src["app"].items())}
    return {"onehrCommit": SHA, "fileSha256": src["fileSha256"], "definitions": defs}


def results(src):
    res = derive(src)
    out = []
    for c in CASES:
        r = dict(c)
        e = res[c["id"]]
        if c["group"] == "early_year":
            r.update(e)
            r["expected"] = e["expected"]
            r["expectedPy"] = e["expectedPy"]
        else:
            r["expected"] = e
        out.append(r)
    return out


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    src = load(a.repo)
    doc = {"comment": "Generated by slice_f.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": results(src)}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if any(old.get(k) != doc[k] for k in ("results", "provenance")):
            print("slice F fixture differs from a fresh derive")
            return 1
        print("slice F fixture matches (%d cases)" % len(CASES))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote %s (%d cases)" % (os.path.relpath(FIXTURE_PATH), len(CASES)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
