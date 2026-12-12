"""Year-End slice 3b-2 oracle: the Talent Box Round 2 WRITERS. OneHR's own super-admin writers at cc994df2, run on synthetic worlds:
_tb_round_actual_save (L109486), _tb_round_open (L109567), _tb_round_remind (L109685), _tb_round_lock (L109717) and the seat read
_tb_round_seated (L109379), over the 3b-1 state and gate defs (yearend_3b1.APP_DEFS, run as the real code too). The fixture for
packs/performance/onehr/yearend-tbox-round2-write-service.ts.

Real OneHR definitions run: every def named in NEW_DEFS below plus yearend_3b1's. The 3b-1 namespace supplies the same shims
(see yearend_3b1.py). Added here, from the case's stubs and each RECORDED in the call's "hooks" list (name, then its arguments):
  patSave          _pat_save(db, me, period, bg, rows, _round_ok): stubs.pat "ok" (writes pm_pbt_achievement, sets the "after PAT" flag),
                   "error:<why>" (returns (None, why)) or "raise" (RuntimeError)
  tbRows           talent_box_rows(db, ctx): placements from stubs.tbrows (before the PAT) or stubs.tbrows_after (after patSave ok)
  notify           _tb_round_notify(db, actor, bg, rows, cyc, reminder): stubs.notify {queued, skipped, skips: [[uid, email, why]]} or "raise"
  writeSkips       _tb_round_write_skips(db, cyc, skips): records whether the transaction was already committed (in_tx)
  windowState      window_state(db, cell, cycle_id): stubs.window ("closed" / "open")
  lateHeldRows     _late_held_rows: reads late_passes (open, unexpired, this person / cell / cycle)
  lateCheck        _late_check: stubs.late_check {user id: why}; else a candidate {cell, scope, user}
  lateInsert       _late_insert: inserts a late_passes row (until stored UTC)
  limitRefusal     tb_limit_lock_refusal(db, tier, ctx, units): stubs.limit (a refusal sentence or None)
  lockUnitCore     _tb_lock_unit_core(db, u, ctx, co, note): stubs.whole -> {whole}; stubs.lock_core "raise" raises
  leaderLog        the REAL _leader_log (activity_log row, detail with the standing super remark): shown in the activity_log table
  active_cycle     stubs.cycle ("none" -> None); everything else as 3b-1 (resolve, org_map, bg_names, super_remark, now ...)
Each call is one request: after it the harness reads txOpen (was a transaction left pending?), then rolls back (the request's
teardown), then shows the tables, so only COMMITTED writes show (a refusal or a thrown hook shows nothing written). A stored time
set by datetime('now') is masked to "set" (a lock time the world supplied stays visible). outbox: the notify stub queues its rows
before it returns or raises, as the real one does.

One case kind, "writers": calls [{fn, args}] run in order against one world; each result {ret: [ok, message] or {raised}, hooks, tables}.
Arguments: {"$db": 0}, {"$user": id}, plain values.

Run:
  python3 scripts/onehr-parity/yearend_3b2.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import math
import os
import sqlite3
import sys
import types
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import slice_a  # noqa: E402
import yearend_2  # noqa: E402
import yearend_3b1  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-yearend-3b2.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "yearend-3b2-%s.json" % SHA)
PERIOD_ID, CYCLE_ID = yearend_2.PERIOD_ID, yearend_2.CYCLE_ID

NEW_DEFS = ("_tb_round_seated", "_tb_round_pct", "_tb_round_actual_save", "_tb_round_open", "_tb_round_remind", "_tb_round_lock",
            "_super_band_remark", "_pat_figure", "pm_curve_key_for_pct", "_late_utc", "_late_reason_error", "_leader_log",
            "_with_super_remark", "_late_scopes")
NEW_CONSTANTS = ("PAT_CURVE_SHORT", "SUPER_BAND_REMARK_MAX", "LATE_REASON_MAX")
APP_DEFS = tuple(dict.fromkeys(tuple(yearend_3b1.APP_DEFS) + NEW_DEFS))
APP_CONSTANTS = tuple(dict.fromkeys(tuple(yearend_3b1.APP_CONSTANTS) + NEW_CONSTANTS))

EXTRA_SCHEMA = """
CREATE TABLE pm_pbt_achievement (id INTEGER PRIMARY KEY, cycle_id INTEGER, business_group TEXT, company TEXT, achievement_pct REAL,
  updated_at TEXT, updated_by INTEGER, UNIQUE (cycle_id, business_group, company));
CREATE TABLE late_passes (id INTEGER PRIMARY KEY AUTOINCREMENT, cycle_id INTEGER, user_id INTEGER, cell TEXT, subject_id INTEGER,
  scope_key TEXT, tier TEXT, business_group TEXT, until_at TEXT, reason TEXT, given_by INTEGER, closed_at TEXT);
CREATE TABLE outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, business_group TEXT, reminder INTEGER);
CREATE UNIQUE INDEX tb_locks_unique ON talent_box_bu_locks(period_id, business_group, company);
"""
EXTRA_TABLES = ("pm_pbt_achievement", "late_passes", "outbox")
SHOWN = (("tb_rounds", "id"), ("tb_round1_marks", "round_id, subject_id"), ("talent_box_bu_locks", "company"),
         ("pm_calibration_sessions", "id"), ("calibration_sessions", "id"), ("pm_pbt_achievement", "id"),
         ("late_passes", "id"), ("outbox", "id"), ("activity_log", "id"))
MASK = ("r1_taken_at", "actual_set_at", "opened_at", "emailed_at", "reminded_at", "updated_at")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def build_db(world):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(yearend_2.SCHEMA)
    db.executescript(yearend_3b1.EXTRA_SCHEMA)
    db.executescript(EXTRA_SCHEMA)
    for t in tuple(yearend_2.TABLES) + yearend_3b1.EXTRA_TABLES + EXTRA_TABLES:
        for row in world.get(t, []):
            cols = sorted(row)
            db.execute("INSERT INTO %s(%s) VALUES (%s)" % (t, ",".join(cols), ",".join("?" * len(cols))),
                       [row[c] for c in cols])
    db.commit()
    return db


def _plain(v):
    return yearend_3b1._plain(v)


def namespace(src, case, db, hooks, mutate=None):
    st = case.get("stubs", {})
    ns = yearend_3b1.namespace(src, case, db, mutate)
    flag = {"pat": False}
    ns["math"] = math
    ns["ai_draft"] = types.SimpleNamespace(
        stored_text_refusal=lambda t, who="self": True if "ignore previous" in (t or "").lower() else None)
    ns["active_cycle"] = lambda _db=None: None if st.get("cycle") == "none" else {"id": CYCLE_ID, "name": "2026 Year-End"}

    def pat_save(_db, me, period, bg, rows, _round_ok=False):
        hooks.append(["patSave", me["id"], period["id"], bg, [list(r) for r in rows], _round_ok])
        how = st.get("pat", "ok")
        if how == "raise":
            raise RuntimeError("pat store down")
        if how.startswith("error:"):
            return None, how[6:]
        # OneHR's own writer: only a figure that differs from the stored one is written (UPDATE keeps the row id, INSERT when new,
        # DELETE for a blank), one pm_pbt_set audit row each, no commit when the Round 2 writer owns the transaction
        stored = {r["company"]: r["achievement_pct"] for r in db.execute(
            "SELECT company, achievement_pct FROM pm_pbt_achievement WHERE cycle_id=? AND business_group=?", (period["id"], bg))}
        def audit(detail):   # OneHR's log_activity(commit=False): the row joins the caller's transaction
            db.execute("INSERT INTO activity_log(user_id, action, detail, target_user_id) VALUES (?,?,?,?)",
                       (me["id"], "pm_pbt_set", ns["_with_super_remark"](detail), None))
        changes = []
        for co, raw in rows:
            pct, _why = ns["_pat_figure"](raw)
            if (stored.get(co) is None) != (pct is None) or (pct is not None and abs(stored[co] - pct) > 1e-9):
                changes.append((co, stored.get(co), pct))
        for co, _old, pct in changes:
            if pct is None:
                db.execute("DELETE FROM pm_pbt_achievement WHERE cycle_id=? AND business_group=? AND company=?", (period["id"], bg, co))
                audit(f"{bg} / {co}: cleared")
            else:
                if co in stored:
                    db.execute("UPDATE pm_pbt_achievement SET achievement_pct=?, updated_at=datetime('now'), updated_by=? "
                               "WHERE cycle_id=? AND business_group=? AND company=?", (pct, me["id"], period["id"], bg, co))
                else:
                    db.execute("INSERT INTO pm_pbt_achievement(cycle_id, business_group, company, achievement_pct, updated_by) "
                               "VALUES (?,?,?,?,?)", (period["id"], bg, co, pct, me["id"]))
                audit(f"{bg} / {co}: {pct:g}% ({ns['pm_curve_key_for_pct'](pct)} curve)")
        flag["pat"] = True
        if not _round_ok:
            db.commit()
        return changes, None

    def tb_rows(_db, ctx):
        ids = [p["id"] for p in ctx["population"]]
        hooks.append(["tbRows", ids])
        src_rows = st.get("tbrows_after") if flag["pat"] and "tbrows_after" in st else st.get("tbrows", {})
        out = []
        for p in ctx["population"]:
            r = src_rows.get(str(p["id"]))
            if r:
                row = {"user": {"id": p["id"]}, "perf_band": r["perf"], "pot_band": r["pot"], "category": r["cat"]}
                out.append(row)
                if p["id"] in st.get("tbdup", []):
                    out.append(dict(row, perf_band="DUP"))
        return out

    def notify(_db, actor, bg, rows, cyc, reminder=False):
        hooks.append(["notify", actor["id"], bg, [[r["company"], r["mode"], r["due_at"]] for r in rows], cyc["id"], reminder])
        n = st.get("notify", {"queued": 1, "skipped": 0, "skips": []})
        # the real notify queues its outbox rows (in the caller's transaction) BEFORE it can fail
        for _i in range(1 if n == "raise" else n["queued"]):
            db.execute("INSERT INTO outbox(kind, business_group, reminder) VALUES ('tb_round', ?, ?)", (bg, 1 if reminder else 0))
        if n == "raise":
            raise RuntimeError("mail store down")
        return {"queued": n["queued"], "skipped": n["skipped"]}, [tuple(s) for s in n.get("skips", [])]

    def write_skips(_db, cyc, skips):
        hooks.append(["writeSkips", cyc["id"], [list(s) for s in skips], db.in_transaction])

    def late_held(_db, user_id, cell, cycle_id=None, subject_id=None, scope=None):
        hooks.append(["lateHeldRows", user_id, cell, cycle_id, subject_id, scope])
        now = ns["_utc_now"]().strftime("%Y-%m-%d %H:%M:%S")
        sql = ("SELECT * FROM late_passes WHERE cycle_id=? AND cell=? AND user_id=? AND closed_at IS NULL AND until_at>?")
        args = [cycle_id, cell, user_id, now]
        scopes = ns["_late_scopes"](scope)   # the real scope reading: None = any, [] = none, else the scope keys
        if scopes is not None:
            if not scopes:
                return []
            sql += " AND scope_key IN (%s)" % ",".join("?" * len(scopes))
            args += scopes
        rows = [dict(r) for r in db.execute(sql + " ORDER BY id DESC", args)]
        return [r for r in rows if r["id"] not in st.get("late_lapsed", [])]   # _late_lapsed: results out, the pass no longer counts

    def late_check(_db, cyc, p, cell, scope, unlocking=False):
        hooks.append(["lateCheck", cyc["id"], p["id"], cell, scope, unlocking])
        why = st.get("late_check", {}).get(str(p["id"]))
        if why:
            return None, why
        return {"cell": cell, "scope": scope, "user": p["id"], "bg": scope, "tier": "bg"}, None

    def late_insert(_db, me, cyc, p, c, until, reason, lm=None, lm_until=None, note=True):
        hooks.append(["lateInsert", me["id"], cyc["id"], p["id"], c["cell"], until.strftime("%Y-%m-%d %H:%M:%S"), reason, note])
        db.execute("INSERT INTO late_passes(cycle_id, user_id, cell, subject_id, scope_key, tier, business_group, until_at, reason, given_by) "
                   "VALUES (?,?,?,?,?,?,?,?,?,?)",
                   (cyc["id"], p["id"], c["cell"], p["id"], c["scope"] or None, c["tier"], c["bg"], ns["_late_utc"](until), reason, me["id"]))

    def window_state(_db, cell, cycle_id=None, now=None):
        hooks.append(["windowState", cell, cycle_id])
        return st.get("window", "open")

    def limit(_db, tier, ctx, units=None, lifted=None):
        hooks.append(["limitRefusal", tier, units])
        return st.get("limit")

    def lock_core(_db, u, ctx, co, note=""):
        hooks.append(["lockUnitCore", u["id"], co, note])
        if st.get("lock_core") == "raise":
            raise RuntimeError("lock store down")
        return {"whole": bool(st.get("whole"))}

    ns.update({"_pat_save": pat_save, "talent_box_rows": tb_rows, "_tb_round_notify": notify, "_tb_round_write_skips": write_skips,
               "_late_held_rows": late_held, "_late_check": late_check, "_late_insert": late_insert, "window_state": window_state,
               "tb_limit_lock_refusal": limit, "_tb_lock_unit_core": lock_core})
    return ns


def dump(db, known=()):
    out = {}
    for t, order in SHOWN:
        rows = []
        for r in db.execute("SELECT * FROM %s ORDER BY %s" % (t, order)):
            d = dict(r)
            for k in MASK:
                if k in d and d[k] is not None:
                    d[k] = "set"
            if t == "talent_box_bu_locks" and d.get("locked_at") not in known:
                d["locked_at"] = "set"   # the column's datetime('now') default; a world-supplied time stays visible
            rows.append(d)
        if rows:
            out[t] = rows
    return out


def _writers(ns, db, hooks, case):
    out = []
    known = {r["locked_at"] for r in case.get("world", {}).get("talent_box_bu_locks", []) if r.get("locked_at")}
    for c in case["calls"]:
        del hooks[:]

        def arg(a):
            if isinstance(a, dict) and len(a) == 1:
                k = next(iter(a))
                if k == "$db":
                    return db
                if k == "$user":
                    return yearend_2.user(db, a[k])
            return json.loads(json.dumps(a))
        args = [arg(a) for a in c.get("args", [])]
        try:
            res = {"ret": _plain(ns[c["fn"]](*args))}
        except (RuntimeError, KeyError, TypeError, ValueError, AttributeError) as exc:
            res = {"ret": {"raised": type(exc).__name__}}
        res["hooks"] = _plain(hooks)
        res["txOpen"] = db.in_transaction   # a writer that returns or raises must leave nothing pending
        db.rollback()   # the request's teardown: whatever was not committed is gone
        res["tables"] = dump(db, known)
        out.append(res)
    return {"calls": out}


def run_case(src, case, mutate=None):
    db = build_db(case.get("world", {}))
    hooks = []
    try:
        ns = namespace(src, case, db, hooks, mutate)
        return _writers(ns, db, hooks, case)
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


def provenance(src):
    p = yearend_2.provenance(src)
    p["python"] = "%d.%d" % slice_a.PIN_PYTHON
    return p


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    slice_a.require_python_pin("yearend 3b-2")
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))["cases"]
    res = derive(src, cases)
    doc = {"comment": "Generated by yearend_3b2.py from OneHR's own code; never hand-edited.",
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
