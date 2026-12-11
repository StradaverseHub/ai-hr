"""Year-End slice 3b-3 (part 2a) oracle: Talent Box Round 2's READ MODEL. OneHR's own defs at cc994df2, run on synthetic worlds:
_tb_rounds_for_bg (L110035), _tb_round_open_pushed (L110097), _tb_round1_view (L110103), _tb_round_day (L110127), _tb_round_pushed
(L110138), _tb_round_unit_view (L110155), _tb_round_bg_view (L110166), _tb_round_steps (L110197), _tb_round_perf_curve (L110210),
_tb_round_pat_words (L110304), _tb_round_brief (L110310), _tb_round_say (L110362), _tb_r2_curve_dict (L105699), _tb_r2_as_round1
(L105711), and the helpers they read run as the real code: _tb_initials, bgceo_box_sql, pm_calibration_target_gaps,
calibration_target_gaps, _calib_over_framework (over the 3b-1 defs: _tb_round_state / _group / _label / _pct, _tb_bu_locks, ...).
NOT in this part (2b): _tb_round_decorate (L110220) and _tb_admin_round (~L105756).

Shims (the only invented behaviour; each outside this slice; "not the real rule"; every call is RECORDED in the call's hooks):
  calibration_population_sql(prefix)  NOT the real rule (participant_sql AND is_demo=0; the test users table has no is_demo): here
                   "left_at IS NULL". The port takes the population predicate as an injected seam.
  calib_tolerance(n, scope_key, pm_period)  NOT the real rule (talent_move_allowance): stubs.tol (default 1) for a positive n, else 0.
  calib_tol_size(n)  NOT the real rule: stubs.tol_size (default None).
  _journey_talent_box_scope(db, u) / _journey_talent_box_company()  NOT the real rules: stubs.scope_tier (None = no scope) gives
                   [tier, {}, case ctx]; stubs.journey_company.
  leader_ability_off / leader_tier_ability / url_for  as 3b-3 part 1 (stubs.ability_off; "bg.fit"; "/name?k=v").
  request / has_request_context / _req_cache  per call: {"values": {...}} fills request.values, {"noRequest": true} is no request
                   context, a fresh cache each call unless {"sameRequest": true} keeps the previous call's (the cache proof).
Each call is one request: txOpen is read, then rolled back, then the COMMITTED tables are shown (all read only here: nothing writes).
Call kinds: {fn, args[, values, noRequest, sameRequest, pin]} or {exec: sql} (a committed world change between calls). Arg kinds:
$db, $user, $ctx, $marks (keys to ids, a person's id), $date; `pin` [i] shows arg i after the call (the in-place writers).
Run:
  python3.11 scripts/onehr-parity/yearend_3b3b.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import sqlite3
import sys
import types
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import live_ddl  # noqa: E402
import slice_a  # noqa: E402
import yearend_2  # noqa: E402
import yearend_3b1  # noqa: E402
import yearend_3b2  # noqa: E402
import yearend_3b3  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-yearend-3b3b.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "yearend-3b3b-%s.json" % SHA)
PERIOD_ID, CYCLE_ID = yearend_2.PERIOD_ID, yearend_2.CYCLE_ID

NEW_DEFS = ("_tb_rounds_for_bg", "_tb_round_open_pushed", "_tb_round1_view", "_tb_round_day", "_tb_round_pushed",
            "_tb_round_unit_view", "_tb_round_bg_view", "_tb_round_steps", "_tb_round_perf_curve", "_tb_round_pat_words",
            "_tb_round_brief", "_tb_round_say", "_tb_r2_curve_dict", "_tb_r2_as_round1", "_tb_initials", "bgceo_box_sql",
            "pm_calibration_target_gaps", "calibration_target_gaps", "_calib_over_framework", "_tb_r2_cell_key")
NEW_CONSTANTS = ("TB_ROUND_STATES_SHOWN", "PM_DIST_CURVES", "PM_CURVE_LABELS", "CALIBRATION_TARGET", "_POT_BANDS")
SKIP = {"super_required", "login_required"}   # part 1's route gates: not read here
APP_DEFS = tuple(dict.fromkeys(tuple(d for d in yearend_3b3.APP_DEFS if d not in yearend_3b3.ROUTES) + NEW_DEFS))
APP_CONSTANTS = tuple(dict.fromkeys(tuple(yearend_3b3.APP_CONSTANTS) + NEW_CONSTANTS))
SHOWN = (("tb_rounds", "id"), ("tb_round1_marks", "round_id, subject_id"), ("talent_box_bu_locks", "id"))


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    live_ddl.set_source(app)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


WORLD_TABLES = (yearend_2.TABLES + yearend_3b1.EXTRA_TABLES + yearend_3b2.EXTRA_TABLES + yearend_3b3.EXTRA_TABLES)


def build_db(world):
    """OneHR's own live schema (SCHEMA + _ensure_runtime_schema, foreign keys ON), not the hand-written subset: a row the live
    database would refuse fails the case here. Rows go in the order of WORLD_TABLES; a table outside it is an error."""
    unknown = set(world) - set(WORLD_TABLES)
    if unknown:
        raise KeyError("world table(s) not loaded: %s" % sorted(unknown))
    db = live_ddl.connect()
    for t in WORLD_TABLES:
        for row in world.get(t, []):
            if t == "users":   # the live account row's identity columns, which no function here reads; a placeholder, never a credential
                row = dict({"username": "syn%s" % row["id"], "password_hash": "x"}, **row)
            cols = sorted(row)
            db.execute("INSERT INTO %s(%s) VALUES (%s)" % (t, ",".join(cols), ",".join("?" * len(cols))), [row[c] for c in cols])
    db.commit()
    return db


def namespace(src, case, db, hooks, mutate=None):
    st = case.get("stubs", {})
    ns = yearend_3b3.namespace(src, case, db, hooks, mutate)
    req = {"on": True, "cache": {}}

    def rec(name, *a):
        hooks.append([name] + list(a))

    def tol(n, scope_key=None, pm_period=None):
        rec("calibTolerance", n, scope_key, pm_period)
        return st.get("tol", 1) if n and n > 0 else 0

    def tol_size(n):
        rec("calibTolSize", n)
        return st.get("tol_size")

    def scope(_db, u):
        rec("journeyScope", u["id"])
        return [st["scope_tier"], {}, case["ctx"]] if st.get("scope_tier") else None

    ns.update({"calibration_population_sql": lambda prefix="": "left_at IS NULL", "calib_tolerance": tol, "calib_tol_size": tol_size,
               "_journey_talent_box_scope": scope,
               "_journey_talent_box_company": lambda: (rec("journeyCompany"), st.get("journey_company"))[1],
               "has_request_context": lambda: req["on"], "_req_cache": lambda: req["cache"], "_req": req})
    return ns


def _dump(db):
    out = {}
    for t, order in SHOWN:
        rows = [dict(r) for r in db.execute("SELECT * FROM %s ORDER BY %s" % (t, order))]
        if rows:
            out[t] = rows
    return out


def _calls(ns, db, hooks, case):
    out = []
    plain = yearend_3b1._plain
    req = ns["_req"]
    for c in case["calls"]:
        del hooks[:]
        if not c.get("sameRequest"):
            req["cache"] = {}
        req["on"] = not c.get("noRequest")
        ns["request"] = types.SimpleNamespace(values=yearend_2.Form(dict(c.get("values", {}))))

        def arg(a):
            if isinstance(a, dict) and len(a) == 1:
                k = next(iter(a))
                if k == "$db":
                    return db
                if k == "$ctx":
                    return json.loads(json.dumps(case["ctx"]))
                if k == "$user":
                    return yearend_2.user(db, a[k])
                if k == "$marks":
                    return {int(i): v for i, v in a[k].items()}
                if k == "$date":
                    return date.fromisoformat(a[k])
            return json.loads(json.dumps(a))
        try:
            if "exec" in c:
                db.execute(c["exec"])
                db.commit()
                res = {"ret": "exec"}
            else:
                args = [arg(a) for a in c.get("args", [])]
                res = {"ret": plain(ns[c["fn"]](*args))}
                for i in c.get("pin", []):
                    res.setdefault("after", []).append(plain(args[i]))
        except (KeyError, TypeError, ValueError, ZeroDivisionError, AttributeError) as exc:
            res = {"raised": type(exc).__name__}
        res["hooks"] = plain(hooks)
        res["txOpen"] = db.in_transaction
        db.rollback()
        res["tables"] = _dump(db)
        out.append(res)
    return {"calls": out}


def run_case(src, case, mutate=None):
    db = build_db(case.get("world", {}))
    hooks = []
    try:
        ns = namespace(src, case, db, hooks, mutate)
        return _calls(ns, db, hooks, case)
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
    slice_a.require_python_pin("yearend 3b-3 part 2")
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))["cases"]
    res = derive(src, cases)
    doc = {"comment": "Generated by yearend_3b3b.py from OneHR's own code; never hand-edited.",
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
