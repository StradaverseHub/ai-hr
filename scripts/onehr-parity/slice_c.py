"""Performance Core slice C: the three stand-ins slice B's oracle shimmed, now run as OneHR's REAL code.

As slice_b.py: OneHR's definitions at the baseline (read with `git show <sha>:app.py`, never imported, never run against a
real database) run on synthetic rows in an in-memory SQLite. The cases cover:
  - the late-pin "still holds" check: _late_pin_holds, _late_band_decided, _late_band_pin, _late_pin_raw (slice B's
    `holds` case flag is gone: the pin holds while one lock it was taken under stands, same tier, same locked_at);
  - the 360 side of the potential result: effective_band, pot_band_places and final_result's potential branch
    (calibration_sessions, pot_group_locks, the BU lock by cycle, cycles.no_potential);
  - the Executive Chairman tier: chair_on, _chair_tier_counts, _chair_locks, _chair_locked_band (ONEHR_CHAIR, set per
    case; off unless a case sets it, as on production).

Shims (named; each reads a table the case fills, or is fixed):
  g, has_request_context (False), _req_cache (a fresh dict each call), result_pin_of (the result_pins row),
  pm_final_overalls (lm_overall: the LM's approved overall, P1's scorers), subject_band (the `pot360` row's band and
  score_valid: the 360 scoring engine itself is a later port; its last line, the late pin on the potential axis when
  pinned, is OneHR's own `_late_pin_raw`), bu_scope_key / bu_shared (users), bu_panel_call (bu_panel by axis),
  calib_group_mode_for (calib_groups.mode), hod_has_role (users.hod_role; slice A ports the real rule).

Run:
  python3.11 scripts/onehr-parity/slice_c.py [--repo <leadership-360-staging>] [--check]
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
CASES_PATH = os.path.join(HERE, "cases-slice-c.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "slice-c-%s.json" % SHA)

APP_DEFS = ("_row_get", "final_result", "pm_effective_band", "effective_band", "pot_band_places", "_rr_tier_keys",
            "_rr_tier_bands", "_late_pin_raw", "_late_band_pin_row", "_late_band_pin", "_late_pin_holds",
            "_late_band_decided", "_late_pin_guards", "cycle_is_mid_year", "cycle_has_potential",
            "calibration_group_of", "_calib_group_map_read", "chair_on", "_chair_tier_counts", "_chair_locks",
            "_chair_locked_band")
APP_CONSTANTS = ("_RR_PM_TIERS", "_RR_POT_TIERS", "_MY_SKIP_TIERS", "_RESULT_TIER_LABEL", "PM_SUPER_SCOPE_KEY",
                 "POT_SUPER_SCOPE_KEY", "CHAIR_TIER", "CHAIR_SOURCE")

SCHEMA = """
CREATE TABLE users (id INTEGER PRIMARY KEY, business_group TEXT, company TEXT, hod_id INTEGER, bu_key TEXT,
  hod_role INTEGER NOT NULL DEFAULT 0, bu_shared INTEGER NOT NULL DEFAULT 0);
CREATE TABLE cycles (id INTEGER PRIMARY KEY, half INTEGER, no_potential INTEGER NOT NULL DEFAULT 0);
CREATE TABLE result_pins (cycle_id INTEGER, subject_id INTEGER, kind TEXT, band TEXT, stage TEXT, detail TEXT);
CREATE TABLE pm_calibration_sessions (id INTEGER PRIMARY KEY, cycle_id INTEGER, tier TEXT, scope_key TEXT, locked_at TEXT,
  locked_by INTEGER);
CREATE TABLE pm_calibration_adjustments (session_id INTEGER, subject_id INTEGER, adjusted_band TEXT, justification TEXT,
  adjusted_by INTEGER, adjusted_at TEXT, pinned TEXT);
CREATE TABLE calibration_sessions (id INTEGER PRIMARY KEY, cycle_id INTEGER, tier TEXT, scope_key TEXT, locked_at TEXT,
  locked_by INTEGER);
CREATE TABLE calibration_adjustments (session_id INTEGER, subject_id INTEGER, adjusted_band TEXT, justification TEXT,
  adjusted_by INTEGER, adjusted_at TEXT, pinned TEXT);
CREATE TABLE pm_group_locks (cycle_id INTEGER, group_id INTEGER, subject_id INTEGER, locked_at TEXT, locked_by INTEGER);
CREATE TABLE pot_group_locks (cycle_id INTEGER, group_id INTEGER, subject_id INTEGER, locked_at TEXT, locked_by INTEGER);
CREATE TABLE talent_box_bu_locks (period_id INTEGER, cycle_id INTEGER, business_group TEXT, company TEXT, locked_at TEXT,
  locked_by INTEGER);
CREATE TABLE pm_calibration_group_members (subject_id INTEGER, group_id INTEGER);
CREATE TABLE calib_groups (id INTEGER PRIMARY KEY, mode TEXT);
CREATE TABLE late_band_pins (cycle_id INTEGER, subject_id INTEGER, axis TEXT, band TEXT, locks TEXT);
CREATE TABLE lm_overall (subject_id INTEGER, label TEXT);
CREATE TABLE chair_locks (cycle_id INTEGER, subject_id INTEGER, axis TEXT, band TEXT, locked_at TEXT);
CREATE TABLE bu_panel (subject_id INTEGER, axis TEXT, band TEXT, note TEXT, locked_at TEXT, locked_by INTEGER);
CREATE TABLE pot360 (subject_id INTEGER, band TEXT, score_valid INTEGER);
"""
TABLES = ("users", "cycles", "result_pins", "pm_calibration_sessions", "pm_calibration_adjustments",
          "calibration_sessions", "calibration_adjustments", "pm_group_locks", "pot_group_locks", "talent_box_bu_locks",
          "pm_calibration_group_members", "calib_groups", "late_band_pins", "lm_overall", "chair_locks", "bu_panel",
          "pot360")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def namespace(src, mutate=None):
    def one(db, sql, args=()):
        return db.execute(sql, args).fetchone()

    def result_pin_of(db, cycle_id, subject_id, kind):
        return one(db, "SELECT band, stage, detail FROM result_pins WHERE cycle_id=? AND subject_id=? AND kind=?",
                   (cycle_id, subject_id, kind))

    def pm_final_overalls(db, cycle_id, ids, split=True):
        return {r["subject_id"]: {"label": r["label"]} for r in db.execute(
            "SELECT subject_id, label FROM lm_overall WHERE subject_id IN (%s)" % ",".join("?" * len(ids)), ids)}

    def subject_band(db, subject, cycle_id, pinned=True):
        r = one(db, "SELECT band, score_valid FROM pot360 WHERE subject_id=?", (subject["id"],))
        band = r["band"] if r else None
        out = {"band": band, "score_valid": bool(r and r["score_valid"])}
        if pinned:
            out["band"] = ns["_late_pin_raw"](db, cycle_id, subject["id"], "pot", band)
        return out

    def bu_panel_call(db, axis, cycle_id, subject, raw_band=None, came_in=None):
        r = one(db, "SELECT * FROM bu_panel WHERE subject_id=? AND axis=?", (subject["id"], axis))
        return (r["band"], r["note"], {"locked_at": r["locked_at"], "locked_by": r["locked_by"]}) if r else None

    ns = {"sqlite3": sqlite3, "json": json, "os": os, "g": types.SimpleNamespace(), "has_request_context": lambda: False,
          "_req_cache": lambda: {}, "_LATE_GUARD_LOCAL": types.SimpleNamespace(),
          "result_pin_of": result_pin_of, "pm_final_overalls": pm_final_overalls, "subject_band": subject_band,
          "bu_scope_key": lambda db, s: s["bu_key"], "bu_shared": lambda db, s: bool(s["bu_shared"]),
          "bu_panel_call": bu_panel_call,
          "calib_group_mode_for": lambda db, gid, s: {"mode": (one(db, "SELECT mode FROM calib_groups WHERE id=?",
                                                                   (gid,)) or {"mode": "own"})["mode"]},
          "hod_has_role": lambda db, hod_id: bool(hod_id) and bool(one(
              db, "SELECT hod_role FROM users WHERE id=?", (hod_id,))["hod_role"])}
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
    old = os.environ.pop("ONEHR_CHAIR", None)
    if case.get("chair"):
        os.environ["ONEHR_CHAIR"] = "1"
    try:
        ns = namespace(src, mutate)
        db = build_db(case.get("world", {}))
        try:
            return _run(ns, db, case)
        finally:
            db.close()
    finally:
        os.environ.pop("ONEHR_CHAIR", None)
        if old is not None:
            os.environ["ONEHR_CHAIR"] = old


def _run(ns, db, case):
    cid, uid = case.get("cycle", 1), case.get("uid", 1)
    u = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
    skip = tuple(case.get("skip", ()))
    ov = db.execute("SELECT label FROM lm_overall WHERE subject_id=?", (uid,)).fetchone()
    out = {"pm": ns["final_result"](db, u, cid, "pm"),
           "pot": ns["final_result"](db, u, cid, "pot"),
           "pmEffective": {k: v for k, v in ns["pm_effective_band"](db, u, cid, ov["label"] if ov else None, skip).items()
                           if k in ("band", "source")},
           "potEffective": {k: v for k, v in ns["effective_band"](db, u, cid, skip).items() if k in ("band", "source")}}
    holds = {}
    for r in db.execute("SELECT * FROM late_band_pins WHERE cycle_id=? AND subject_id=?", (cid, uid)):
        holds[r["axis"]] = bool(ns["_late_pin_holds"](db, cid, uid, r["axis"], {"band": r["band"], "locks": r["locks"]}))
    out["holds"] = holds
    return out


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
    doc = {"comment": "Generated by slice_c.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if any(old.get(k) != doc[k] for k in ("results", "provenance")):
            print("slice C fixture differs from a fresh derive")
            return 1
        print("slice C fixture matches (%d cases)" % len(cases))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (os.path.relpath(FIXTURE_PATH), len(cases)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
