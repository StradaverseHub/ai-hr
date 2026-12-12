"""Year-End slice 2c oracle: OneHR's own `calibration_bugroup_lock` (L111820) run on synthetic worlds, the fixture
for packs/performance/onehr/yearend-calibration-lock-service.ts.

Reuses yearend_2's namespace, schema and dumps (it already shims the windows, `_bg_closed`, `_rating_record_refresh`);
this file only adds the definitions below, the shims named here, and the case kinds.

Real OneHR definitions run (app.py at cc994df2): calibration_bugroup_lock, calib_tbox_step, calib_tbox_scopes,
_calib_curve_gate, _lock_reply, _pot_calib_back, CALIB_TBOX_LOCK_MSG (plus slice 1 and 2's).
Shims (the only invented behaviour; every one is a stub of a function outside the slice):
  _calib_scope_scored (st.scored, default 1), _pot_calib_lock_breaches (st.breaches, default []), _calib_breach_message
  (fixed text joining the breaches), calib_lock_strict (st.strict), _late_after_lock (recorded), _pot_scope_population
  (the users in case["pot_population"]), buceo_seats (-> []), calib_join (-> None), calib_tbox_save_reply (recorded, returns
  _lock_reply(True, "Saved. ...", back, saved=True)), jsonify (-> dict), request (method, endpoint, form, headers).

Run:
  python3 scripts/onehr-parity/yearend_2c.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import datetime
import json
import os
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402
import yearend_2  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-yearend-2c.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "yearend-2c-%s.json" % SHA)
PERIOD_ID, CYCLE_ID = yearend_2.PERIOD_ID, yearend_2.CYCLE_ID
Abort, Form, user, dump = yearend_2.Abort, yearend_2.Form, yearend_2.user, yearend_2.dump

APP_DEFS = tuple(dict.fromkeys(tuple(yearend_2.APP_DEFS) + (
    "calib_tbox_scopes", "calib_tbox_step", "_calib_curve_gate", "_lock_reply", "_pot_calib_back",
    "calibration_bugroup_lock",
    # 2c-2: the unlock
    "calibration_bugroup_unlock", "_unlock_route", "_unlock_scope", "_unlock_facts", "_unlock_closed", "_unlock_higher",
    "_unlock_sessions", "_unlock_parts_offer", "_unlock_tbox_locked", "_unlock_running", "_days_refusal", "_days_clean",
    "_late_reason_error", "_tbox_writes_forget", "_fresh_ids", "_leader_log", "_admin_next", "_unlock_mail_words",
    "_parse_when", "_when_disp", "_late_utc", "_late_when", "_late_disp", "_myt")))
APP_CONSTANTS = tuple(dict.fromkeys(tuple(yearend_2.APP_CONSTANTS) + (
    "CALIB_TBOX_LOCK_MSG", "UNLOCK_CELLS", "UNLOCK_TIERS", "UNLOCK_PARTS", "UNLOCK_PART_ACTIONS", "_UNLOCK_PART_AXES",
    "LATE_REASON_MAX", "R1_UNTICK_UNLOCK")))
SCHEMA = yearend_2.SCHEMA + "CREATE TABLE calib_tbox_writes (axis TEXT, session_id INTEGER);\n"
TABLES = tuple(yearend_2.TABLES) + ("calib_tbox_writes",)


def build_db(world):
    import sqlite3
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    for t in TABLES:
        for row in world.get(t, []):
            cols = sorted(row)
            db.execute("INSERT INTO %s(%s) VALUES (%s)" % (t, ",".join(cols), ",".join("?" * len(cols))),
                       [row[c] for c in cols])
    db.commit()
    return db


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def namespace(src, case, db, mutate=None):
    ns = yearend_2.namespace(src, case, db, mutate)
    st = case.get("stubs", {})
    rec = ns["_rec"]
    rec.update({"late_after": [], "saved": [], "calls": []})
    form = Form(case.get("form", {}))
    ns["request"] = types.SimpleNamespace(method="POST", endpoint=case.get("endpoint", "calibration_bugroup_lock"),
                                          form=form, headers=case.get("headers", {}))
    ns["jsonify"] = lambda **kw: kw
    ns["current_user"] = lambda: user(db, case["uid"])
    ns["get_db"] = lambda: db
    ns["buceo_seats"] = lambda d, uid: []
    ns["calib_join"] = lambda *a: None
    ns["calib_lock_strict"] = lambda: bool(st.get("strict"))
    ns["_calib_scope_scored"] = lambda d, pop, cid, row: st.get("scored", 1)
    ns["_pot_calib_lock_breaches"] = lambda d, pop, cid, eb, row, scope_key=None: list(st.get("breaches", []))
    ns["_calib_breach_message"] = lambda br, names=None: "Off the curve: " + "; ".join(br)

    def population(d, tier, scope):
        rec["calls"].append(["population", tier, list(scope)])
        ids = case.get("pot_population", [])
        return [dict(r) for r in d.execute("SELECT id, full_name, company FROM users WHERE id IN (%s) ORDER BY id" % (
            ",".join("?" * len(ids))), ids)] if ids else []
    ns["_pot_scope_population"] = population

    def late_after(d, me, tier, bg, key, scope):
        rec["late_after"].append([me["id"], tier, bg, key, scope])
    ns["_late_after_lock"] = late_after

    def save_reply(d, u, cid, key, part, label, back):
        rec["saved"].append([u["id"], cid, key, part, label])
        return ns["_lock_reply"](True, "Saved. Go on to the next step.", back, saved=True)
    ns["calib_tbox_save_reply"] = save_reply
    if case["kind"] == "unlock":
        _unlock_shims(ns, case, db, rec, st)
    return ns


NOW = datetime.datetime(2026, 12, 8, 18, 0)   # the fixed "now" behind _days_until_myt


def _unlock_shims(ns, case, db, rec, st):
    """The unlock's own stubs (each a function outside the slice). REOPEN_DAYS_MIN / MAX are injected: their source is a
    tuple assignment `slice_a.pick` cannot take (REOPEN_DAYS_MIN, REOPEN_DAYS_MAX, REOPEN_DAYS_DEFAULT = 1, 14, 2)."""
    rec.update({"unlock": {"late_insert": [], "marks": [], "posts": [], "emails": [], "notes": [], "checks": []}})
    ur = rec["unlock"]
    ns.update({"datetime": datetime.datetime, "timedelta": datetime.timedelta, "REOPEN_DAYS_MIN": 1, "REOPEN_DAYS_MAX": 14})
    ns["window_state"] = lambda d, cell, cid: st.get("window_state", {}).get(cell, "open")
    ns["window_dates"] = lambda d, cell, cid: (None, st.get("closes", {}).get(cell))
    ns["_days_until_myt"] = lambda n: NOW + datetime.timedelta(days=n)
    ns["_bg_lock_at"] = lambda *a, **k: None
    ns["_local_path"] = lambda v, default="": v if isinstance(v, str) and v.startswith("/") and not v.startswith("//") else default

    def held_rows(d, uid, cell, cid, scope=None):
        rows = st.get("late_held_by", {}).get(str(uid))
        ur["checks"].append(["held", uid, cell, cid, list(scope or [])])
        return [dict(r) for r in rows] if rows else []
    ns["_late_held_rows"] = held_rows

    def late_check(d, cyc, leader, cell, scope, unlocking=False):
        ur["checks"].append(["check", leader["id"], cell, scope, bool(unlocking)])
        return {"cell": cell}, st.get("late_check_why", {}).get(str(leader["id"]))
    ns["_late_check"] = late_check

    def late_insert(d, me, cyc, leader, c, until, reason):
        row = {"id": 500 + leader["id"], "user_id": leader["id"], "cell": c["cell"], "reason": reason,
               "until_at": ns["_late_utc"](until) if until else None}
        ur["late_insert"].append([leader["id"], c["cell"], until.strftime("%Y-%m-%d %H:%M") if until else None, reason])
        return row, 500 + leader["id"]
    ns["_late_insert"] = late_insert
    ns["_late_note_lands"] = lambda d, row: st.get("note_lands", True)

    def post_note(d, row, name):
        ur["posts"].append([row["user_id"], row["until_at"], row["reason"], row["fresh"], row["part"]])
        return st.get("note_lands", True)
    ns["_late_post_note"] = post_note

    def late_email(d, row, leader):
        ur["emails"].append([leader["id"], row.get("part")])
        return st.get("emails", {}).get(str(leader["id"]), "Emailed them.")
    ns["_late_email"] = late_email
    ns["_chat_section_mark"] = lambda d, uid, cid, tier, scope: ur["marks"].append([uid, cid, tier, scope])

    def refresh(d, pid, ids, why, uid, commit=False, repin_axes=None):
        rec["refresh"].append([pid, sorted(ids), why, list(repin_axes) if repin_axes is not None else None])
    ns["_rating_record_refresh"] = refresh


def _out(ns, db, ret):
    if isinstance(ret, tuple):
        ret = list(ret)
    rec = ns["_rec"]
    return {"ret": ret, "flash": rec["flash"], "refresh": rec["refresh"], "lateAfter": rec["late_after"],
            "saved": rec["saved"], "calls": rec["calls"],
            "pot": [dict(r) for r in db.execute("SELECT * FROM calibration_sessions ORDER BY id")],
            "pm": [dict(r) for r in db.execute("SELECT * FROM pm_calibration_sessions ORDER BY id")],
            "log": [dict(r) for r in db.execute("SELECT user_id, action, detail FROM activity_log ORDER BY id")]}


def _mask(res):
    for k in ("pot", "pm"):
        for r in res[k]:
            if r.get("locked_at") not in (None, "") and r["locked_at"] not in yearend_2.SEEDED:
                r["locked_at"] = "NOW"
    return res


def _lock(ns, db, case):
    try:
        ret = ns["calibration_bugroup_lock"](case["gid"])
    except Abort as exc:
        ret = {"aborted": exc.args[0]}
    return _mask(_out(ns, db, ret))


def _uout(ns, db, ret):
    out = _out(ns, db, ret)
    out.update({"ul": ns["_rec"]["unlock"],
                "tboxLocks": [dict(r) for r in db.execute("SELECT * FROM calib_tbox_locks ORDER BY cycle_id, scope_key")],
                "tboxMoves": [dict(r) for r in db.execute("SELECT cycle_id, scope_key, subject_id FROM calib_tbox_moves ORDER BY subject_id")],
                "tboxWrites": [dict(r) for r in db.execute("SELECT * FROM calib_tbox_writes ORDER BY axis, session_id")]})
    for r in out["tboxLocks"]:
        if r.get("locked_at") not in (None, "") and r["locked_at"] not in yearend_2.SEEDED:
            r["locked_at"] = "NOW"
    return out


def _unlock(ns, db, case):
    try:
        ret = ns["calibration_bugroup_unlock"](case["gid"])
    except Abort as exc:
        ret = {"aborted": exc.args[0]}
    return _mask(_uout(ns, db, ret))


KINDS = {"lock": _lock, "unlock": _unlock}


def run_case(src, case, mutate=None):
    db = build_db(case.get("world", {}))
    yearend_2.SEEDED = {r.get(k) for t in case.get("world", {}).values() for r in t for k in ("adjusted_at", "moved_at", "locked_at")}
    try:
        ns = namespace(src, case, db, mutate)
        return KINDS[case["kind"]](ns, db, case)
    finally:
        db.close()


def derive(src, cases, mutate=None):
    out = {}
    for c in cases:
        try:
            out[c["id"]] = run_case(src, c, mutate)
        except Exception as exc:
            if mutate is None:
                raise
            out[c["id"]] = "raised %s" % type(exc).__name__
    return out


provenance = yearend_2.provenance


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))["cases"]
    res = derive(src, cases)
    doc = {"comment": "Generated by yearend_2c.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if old.get("results") != doc["results"] or old.get("provenance") != doc["provenance"]:
            print("FIXTURE DRIFT: re-run without --check and review the diff")
            return 1
        print("%s: fixture matches (%d cases)" % (os.path.basename(FIXTURE_PATH), len(cases)))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(cases)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
