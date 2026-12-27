"""Performance Core slice B: the release-aware band reader and the BU-level KPI names, derived from OneHR's own code.

As slice_a.py: OneHR's REAL definitions at the baseline (read with `git show <sha>:app.py`, never imported, never run
against a real database) run on synthetic rows in an in-memory SQLite. The cases cover:
  - released_final_band / final_result / pm_effective_band / _rr_tier_bands (the band resolution order and the release gate);
  - talent_chain_pick and pot_default_band (the chain under it: own move, locked tiers, LM, own entry, a default never stored);
  - _pm_bu_names_map (BU-level KPI names matched by KPI NAME, the line link deciding a covered name).

Shims (named, so a reviewer can check each; every one reads a table the case fills, or is fixed):
  g, has_request_context (False), _req_cache (a fresh dict each call: no request cache), _LATE_GUARD_LOCAL (a namespace),
  result_pin_of (the result_pins row; OneHR's _pin_map is a per-cycle cache of the same table),
  pm_final_overalls (the line manager's approved overall label from `lm_overall`: KPI scoring is P1's, ported already),
  _late_pin_holds (the case's `holds` flag: whether a lock the pin was taken under still stands),
  bu_scope_key (users.bu_key), bu_shared (users.bu_shared), bu_panel_call (the `bu_panel` row: several calibrators' weighted
  call), calib_group_mode_for (calib_groups.mode), _chair_locked_band (the `chair_band` row unless 'chair' is skipped; the
  Chairman tier is dark on production), hod_has_role (users.hod_role; slice A ports the real rule),
  _pm_bu_names_for (the library rows flagged `applies`: the unit/department/grade filter is the library's, out of scope),
  effective_tiers (None), _bu_kpi_guests (carriers_json has a non-empty "guests"),
  NewlyConfirmed (a set with `.pot`, as OneHR's class).

Run:
  python3.11 scripts/onehr-parity/slice_b.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import sqlite3
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402  (git_show, pick, sha256, DEFAULT_REPO: one oracle pattern)

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-slice-b.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "slice-b-%s.json" % SHA)

APP_DEFS = ("_row_get", "result_released", "released_final_band", "final_result", "pm_effective_band", "_rr_tier_keys",
            "_rr_tier_bands", "_late_pin_raw", "_late_band_pin_row", "_late_band_pin", "_late_pin_guards",
            "cycle_is_mid_year", "calibration_group_of", "_calib_group_map_read", "talent_chain_pick",
            "pot_default_band", "_pm_bu_names_map", "_pm_bu_library_rows")
APP_CONSTANTS = ("_RR_PM_TIERS", "_RR_POT_TIERS", "_MY_SKIP_TIERS", "_RESULT_TIER_LABEL", "PM_SUPER_SCOPE_KEY",
                 "CHAIR_TIER", "CHAIR_SOURCE", "POT_DEFAULT_BAND", "POT_DEFAULT_BAND_NEW")

SCHEMA = """
CREATE TABLE users (id INTEGER PRIMARY KEY, business_group TEXT, company TEXT, hod_id INTEGER, bu_key TEXT,
  hod_role INTEGER NOT NULL DEFAULT 0, bu_shared INTEGER NOT NULL DEFAULT 0);
CREATE TABLE cycles (id INTEGER PRIMARY KEY, half INTEGER);
CREATE TABLE result_releases (cycle_id INTEGER, subject_id INTEGER, kind TEXT);
CREATE TABLE result_pins (cycle_id INTEGER, subject_id INTEGER, kind TEXT, band TEXT, stage TEXT, detail TEXT);
CREATE TABLE pm_calibration_sessions (id INTEGER PRIMARY KEY, cycle_id INTEGER, tier TEXT, scope_key TEXT, locked_at TEXT,
  locked_by INTEGER);
CREATE TABLE pm_calibration_adjustments (session_id INTEGER, subject_id INTEGER, adjusted_band TEXT, justification TEXT,
  adjusted_by INTEGER, adjusted_at TEXT, pinned TEXT);
CREATE TABLE pm_group_locks (cycle_id INTEGER, group_id INTEGER, subject_id INTEGER, locked_at TEXT, locked_by INTEGER);
CREATE TABLE talent_box_bu_locks (period_id INTEGER, business_group TEXT, company TEXT, locked_at TEXT, locked_by INTEGER);
CREATE TABLE pm_calibration_group_members (subject_id INTEGER, group_id INTEGER);
CREATE TABLE calib_groups (id INTEGER PRIMARY KEY, mode TEXT);
CREATE TABLE late_band_pins (cycle_id INTEGER, subject_id INTEGER, axis TEXT, band TEXT, locks TEXT, holds INTEGER);
CREATE TABLE lm_overall (subject_id INTEGER, label TEXT);
CREATE TABLE chair_band (subject_id INTEGER, axis TEXT, band TEXT);
CREATE TABLE bu_panel (subject_id INTEGER, band TEXT, note TEXT, locked_at TEXT, locked_by INTEGER);
CREATE TABLE pm_kpi_library (id INTEGER PRIMARY KEY, business_group TEXT, kpi_name TEXT, active INTEGER NOT NULL DEFAULT 1,
  bu_level INTEGER NOT NULL DEFAULT 1, applies INTEGER NOT NULL DEFAULT 1);
CREATE TABLE pm_bu_kpis (id INTEGER PRIMARY KEY, cycle_id INTEGER, business_group TEXT, company TEXT, kpi_name TEXT,
  carriers_json TEXT);
CREATE TABLE pm_kpi_targets (cycle_id INTEGER, subject_id INTEGER, kpi_name TEXT, bu_kpi_id INTEGER);
"""
TABLES = ("users", "cycles", "result_releases", "result_pins", "pm_calibration_sessions", "pm_calibration_adjustments",
          "pm_group_locks", "talent_box_bu_locks", "pm_calibration_group_members", "calib_groups", "late_band_pins",
          "lm_overall", "chair_band", "bu_panel", "pm_kpi_library", "pm_bu_kpis", "pm_kpi_targets")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


class NewlyConfirmed(set):
    def __init__(self, *a):
        super().__init__(*a)
        self.pot = {}


def namespace(src, mutate=None):
    def one(db, sql, args=()):
        return db.execute(sql, args).fetchone()

    def result_pin_of(db, cycle_id, subject_id, kind):
        if not cycle_id or not subject_id:
            return None
        return one(db, "SELECT band, stage, detail FROM result_pins WHERE cycle_id=? AND subject_id=? AND kind=?",
                   (cycle_id, subject_id, kind))

    def pm_final_overalls(db, cycle_id, ids, split=True):
        return {r["subject_id"]: {"label": r["label"]} for r in db.execute(
            "SELECT subject_id, label FROM lm_overall WHERE subject_id IN (%s)" % ",".join("?" * len(ids)), ids)}

    def bu_panel_call(db, axis, cycle_id, subject, raw_band=None, came_in=None):
        r = one(db, "SELECT * FROM bu_panel WHERE subject_id=?", (subject["id"],))
        return (r["band"], r["note"], {"locked_at": r["locked_at"], "locked_by": r["locked_by"]}) if r else None

    def chair(db, cycle_id, axis, subject_id, skip_tiers=()):
        if "chair" in tuple(skip_tiers):
            return None
        r = one(db, "SELECT band FROM chair_band WHERE subject_id=? AND axis=?", (subject_id, axis))
        return r["band"] if r else None

    ns = {"sqlite3": sqlite3, "json": json, "g": types.SimpleNamespace(), "has_request_context": lambda: False,
          "_req_cache": lambda: {}, "_LATE_GUARD_LOCAL": types.SimpleNamespace(),
          "result_pin_of": result_pin_of, "pm_final_overalls": pm_final_overalls,
          "_late_pin_holds": lambda db, cid, sid, axis, row: bool(one(
              db, "SELECT holds FROM late_band_pins WHERE cycle_id=? AND subject_id=? AND axis=?", (cid, sid, axis))["holds"]),
          "bu_scope_key": lambda db, s: s["bu_key"], "bu_shared": lambda db, s: bool(s["bu_shared"]),
          "bu_panel_call": bu_panel_call,
          "calib_group_mode_for": lambda db, gid, s: {"mode": (one(db, "SELECT mode FROM calib_groups WHERE id=?",
                                                                   (gid,)) or {"mode": "own"})["mode"]},
          "_chair_locked_band": chair,
          "hod_has_role": lambda db, hod_id: bool(hod_id) and bool(one(
              db, "SELECT hod_role FROM users WHERE id=?", (hod_id,))["hod_role"]),
          "_pm_bu_names_for": lambda u, rows, tiers: {" ".join((r["kpi_name"] or "").lower().split())
                                                      for r in rows if r["applies"]},
          "effective_tiers": lambda: None,
          "_bu_kpi_guests": lambda r: bool(json.loads(r["carriers_json"] or "{}").get("guests")),
          "active_cycle_id": lambda db: None,
          "NewlyConfirmed": NewlyConfirmed}
    ns["_calib_group_map"] = lambda db: ns["_calib_group_map_read"](db)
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
    for t in TABLES:
        for row in world.get(t, []):
            cols = sorted(row)
            db.execute("INSERT INTO %s(%s) VALUES (%s)" % (t, ",".join(cols), ",".join("?" * len(cols))),
                       [row[c] for c in cols])
    return db


def run_case(src, case, mutate=None):
    ns = namespace(src, mutate)
    db = build_db(case.get("world", {}))
    try:
        return _run(ns, db, case)
    finally:
        db.close()


def _run(ns, db, case):
    k = case["kind"]
    if k == "band":
        cid, uid, kind = case.get("cycle", 1), case["uid"], case.get("result", "pm")
        u = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
        out = {"released": ns["released_final_band"](db, u, cid, kind),
               "final": ns["final_result"](db, u, cid, kind)}
        if kind == "pm":
            ov = db.execute("SELECT label FROM lm_overall WHERE subject_id=?", (uid,)).fetchone()
            out["effective"] = ns["pm_effective_band"](db, u, cid, ov["label"] if ov else None,
                                                       tuple(case.get("skip", ())))
        return out
    if k == "chain":
        band, src_ = ns["talent_chain_pick"]([tuple(s) for s in case["steps"]], case["default"])
        return {"band": band, "source": src_}
    if k == "pot_default":
        d = ns["NewlyConfirmed"](case.get("confirmed", []))
        d.pot = {int(a): b for a, b in case.get("pot", {}).items()}
        return {"band": ns["pot_default_band"](d, case["uid"])}
    if k == "bu_names":
        users = [db.execute("SELECT * FROM users WHERE id=?", (i,)).fetchone() for i in case["uids"]]
        got = ns["_pm_bu_names_map"](db, users, case.get("cycle", 1))
        return {str(i): sorted(v) for i, v in got.items()}
    raise ValueError(k)


def derive(src, cases, mutate=None):
    out = {}
    for c in cases:
        try:
            out[c["id"]] = run_case(src, c, mutate)
        except Exception as exc:  # a mutation that crashes counts as a change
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
    a = ap.parse_args(argv)
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))["cases"]
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_b.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if any(old.get(k) != doc[k] for k in ("results", "provenance")):
            print("slice B fixture differs from a fresh derive")
            return 1
        print("slice B fixture matches (%d cases)" % len(cases))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (os.path.relpath(FIXTURE_PATH), len(cases)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
