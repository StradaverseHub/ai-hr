"""Year-End slice 3b-3 (part 2a) oracle: Talent Box Round 2's READ MODEL. OneHR's own defs at cc994df2, run on synthetic worlds:
_tb_rounds_for_bg (L110035), _tb_round_open_pushed (L110097), _tb_round1_view (L110103), _tb_round_day (L110127), _tb_round_pushed
(L110138), _tb_round_unit_view (L110155), _tb_round_bg_view (L110166), _tb_round_steps (L110197), _tb_round_perf_curve (L110210),
_tb_round_pat_words (L110304), _tb_round_brief (L110310), _tb_round_say (L110362), _tb_r2_curve_dict (L105699), _tb_r2_as_round1
(L105711), and the helpers they read run as the real code: _tb_initials, bgceo_box_sql, pm_calibration_target_gaps,
calibration_target_gaps, _calib_over_framework (over the 3b-1 defs: _tb_round_state / _group / _label / _pct, _tb_bu_locks, ...).
NOT in this part (2b): _tb_round_decorate (L110220) and _tb_admin_round (~L105756).

Real since 2a (pulled by AST from app.py, never re-written): the participant rule (calibration_population_sql, participant_sql, cycle_scope_sql,
min_grade_sql, unit_out_sql, no360_sql, offline_part_sql, urole_allows_sql, urole_confirmed_sql), over the live DDL's cycle 1 rows;
the tolerance rule (get_calib_rule, calib_tolerance, calib_tol_size, over app_settings rows); the scope (_journey_talent_box_scope,
_jtb_scope_raw, _tb_hidden_msg, _journey_talent_box_company, _tb_pick_company, window_state and its helpers over cycle_windows rows).
Shims (the only invented behaviour; each outside this slice; "seam: not the real rule"; stub-driven):
  _calib_assist_on (stubs.assist, default on), cycle_module_on (stubs.tm_on, default on), quick_start_pass (stubs.quick_start),
                   window_closed (stubs.window_msg), calib_scope_units (stubs.units), calibration_tier_of (stubs.scope_tier),
                   _chairlead_req / is_chair / _tb_group_mode / _tb_bu_mode (all False: the BG CEO's view only), _talent_box_resolve and
                   active_pm_period (earlier layers: the case ctx; stubs.no_period), active_cycle_id (the 3b-1 stub: cycle 8, stubs.active_cycle).
  _setting is the real def without its per-request memo and its sqlite3.Error fallback (neither reachable here); the only hand-written def.
TWO ACTIVE CYCLES in one world, on purpose: the real participant rule reads `cycles WHERE is_active=1` (the live seed's cycle 1: cycle_exclusions,
offline_results, cycle_participants rows use cycle_id 1), while active_cycle_id() is the stub (cycle 8) and window_dates / window_state, the joins,
the releases, the sessions and cycle_opens_by_date all read that one. OneHR has one active cycle; the split is a harness artefact (a TS port
feeds the population rule cycle 1's facts and every other reader the "active cycle" port).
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
            "pm_calibration_target_gaps", "calibration_target_gaps", "_calib_over_framework", "_tb_r2_cell_key",
            # the real population rule (2a-B): calibration_population_sql = participant_sql AND is_demo=0
            "calibration_population_sql", "participant_sql", "cycle_scope_sql", "min_grade_sql", "_grade_num_sql", "unit_out_sql",
            "no360_sql", "offline_part_sql", "urole_allows_sql", "urole_confirmed_sql",
            # the real tolerance (2a-B)
            "get_calib_rule", "get_calib_dev_pct", "_calib_tol_rules_stored", "_tb_rules_norm", "_tb_rules_problem", "_tb_rule_span",
            "tb_rules_allow", "talent_move_allowance", "calib_tolerance", "calib_tol_size",
            # the real scope and its window gate (2a-B)
            "_journey_talent_box_scope", "_jtb_scope_raw", "_tb_hidden_msg", "_journey_talent_box_company", "window_state",
            "window_dates", "_window_rows", "cycle_opens_by_date", "_row_get", "_tb_pick_company", "_tb_companies",
            "_tb_unit_key")
NEW_CONSTANTS = ("TB_ROUND_STATES_SHOWN", "PM_DIST_CURVES", "PM_CURVE_LABELS", "CALIBRATION_TARGET", "_POT_BANDS",
                 "UROLE_MODULES", "UROLE_MODULE_KEYS", "UROLE_REVIEW_MODULES", "UROLE_SERVICE_KEY", "CALIB_CG_CAP_MAX",
                 "CALIB_TOL_MODES", "DEFAULT_CALIB_CG_CAP", "DEFAULT_CALIB_DEV_PCT", "DEFAULT_CALIB_TOL_PEOPLE",
                 "TB_RATIO_DEFAULT_RULES", "TB_RULES_MAX_ALLOW", "TB_RULES_MAX_ROWS", "TB_RULES_MAX_SIZE")
SKIP = {"super_required", "login_required"}   # part 1's route gates: not read here
APP_DEFS = tuple(dict.fromkeys(tuple(d for d in yearend_3b3.APP_DEFS if d not in yearend_3b3.ROUTES) + NEW_DEFS))
APP_CONSTANTS = tuple(dict.fromkeys(tuple(yearend_3b3.APP_CONSTANTS) + NEW_CONSTANTS))
SHOWN = (("tb_rounds", "id"), ("tb_round1_marks", "round_id, subject_id"), ("talent_box_bu_locks", "id"))


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    live_ddl.set_source(app)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


WORLD_TABLES = (yearend_2.TABLES + yearend_3b1.EXTRA_TABLES + yearend_3b2.EXTRA_TABLES + yearend_3b3.EXTRA_TABLES +
                ("user_roles", "user_role_modules", "cycle_exclusions", "offline_results", "cycle_participants", "cycle_windows"))
# the live seed has no user roles; the real urole_allows_sql reads them, so build_db seeds the two built-ins the platform makes at
# first run (Full: the three review modules; Basic: none) unless the world gives its own. A user with neither a confirmation date nor
# a role gets a past date, so the existing cases keep reading as Full; a case sets confirmation_date NULL (or a future date) for Basic.
DEFAULT_CONFIRMED = "2020-01-01"


def build_db(world):
    """OneHR's own live schema (SCHEMA + _ensure_runtime_schema, foreign keys ON), not the hand-written subset: a row the live
    database would refuse fails the case here. Rows go in the order of WORLD_TABLES; a table outside it is an error. The real
    participant rule reads the LIVE SEED's active cycle (id 1, `is_active=1`), not active_cycle_id(): a row for cycle_exclusions /
    offline_results / cycle_participants uses cycle_id 1 (the world's own cycles are inactive: set one is_active only with seed 1 off)."""
    unknown = set(world) - set(WORLD_TABLES)
    if unknown:
        raise KeyError("world table(s) not loaded: %s" % sorted(unknown))
    db = live_ddl.connect()
    if not world.get("user_roles"):
        db.execute("INSERT INTO user_roles(id, name, builtin) VALUES (1, 'Full', 'full'), (2, 'Basic', 'basic')")
        db.executemany("INSERT INTO user_role_modules(role_id, module) VALUES (1, ?)", [("pm",), ("tm_rated",), ("competency",)])
    for t in WORLD_TABLES:
        for row in world.get(t, []):
            if t == "users":   # the live account row's identity columns, which no function here reads; a placeholder, never a credential
                row = dict({"username": "syn%s" % row["id"], "password_hash": "x"}, **row)
                if "confirmation_date" not in row and "user_role_id" not in row:
                    row["confirmation_date"] = DEFAULT_CONFIRMED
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

    # SEAMS: "seam: not the real rule" (each outside this slice; driven by the case's stubs; every call recorded)
    def calib_scope_units(scope_key, pm_period=None):   # seam: not the real rule (units a calibrator's group spans)
        rec("calibScopeUnits", scope_key, pm_period)
        return st.get("units", 1)

    def calibration_tier_of(_db, u):   # seam: not the real rule (the seats a person calibrates at); derived from stubs.scope_tier
        rec("tierOf", u["id"])
        return {"bgceo": [("bgceo", "BGA")], "buceo": [("buceo", "CoA")]}.get(st.get("scope_tier"), [])

    def _setting(key, default=None):   # the real one without its per-request memo (a read-only page's opt-in, outside this slice)
        row = db.execute("SELECT value FROM app_settings WHERE key=?", (key,)).fetchone()
        return row[0] if row else default

    ns.update({"_setting": _setting, "calib_scope_units": calib_scope_units, "calibration_tier_of": calibration_tier_of,
               "_calib_assist_on": lambda u: (rec("assistOn", u["id"]), st.get("assist", True))[1],          # seam: not the real rule
               "cycle_module_on": lambda key, db=None: (rec("moduleOn", key), st.get("tm_on", True))[1],     # seam: not the real rule
               "quick_start_pass": lambda _db, cell: (rec("quickStart", cell), st.get("quick_start", False))[1],   # seam: not the real rule
               "window_closed": lambda _db, cell, *a, **k: (rec("windowClosed", cell), st.get("window_msg"))[1],   # seam: not the real rule
               "_chairlead_req": lambda: False, "is_chair": lambda u: False,                                  # seam: not the real rule
               "_tb_group_mode": lambda: False, "_tb_bu_mode": lambda: False,                                 # seam: not the real rule
               "has_request_context": lambda: req["on"], "_req_cache": lambda: req["cache"], "_req": req})
    # part 3b-2 stubbed window_state with a seam; the real one (over cycle_windows rows) goes back in, mutated if the mutant names it
    seg = src["app"]["window_state"][1]
    if mutate and mutate[0] == "window_state":
        if seg.count(mutate[1]) != 1:
            raise ValueError("mutation %r must match once in window_state" % (mutate[1],))
        seg = seg.replace(mutate[1], mutate[2])
    exec(seg, ns)
    return ns


def _dump(db):
    out = {}
    for t, order in SHOWN:
        rows = [dict(r) for r in db.execute("SELECT * FROM %s ORDER BY %s" % (t, order))]
        if rows:
            out[t] = rows
    return out


ARG_KINDS = {}   # {"$kind": fn(spec, ns, db, case) -> the argument}: arg kinds a later part (2b) adds; none here


def _calls(ns, db, hooks, case):
    out = []
    plain = yearend_3b1._plain
    req = ns["_req"]
    for c in case["calls"]:
        del hooks[:]
        if not c.get("sameRequest"):
            req["cache"] = {}
        req["on"] = not c.get("noRequest")
        req["cache"].update(json.loads(json.dumps(c.get("cache", {}))))   # a value the page's own code put in the request cache earlier (the company the agent switched to)
        if not c.get("sameRequest"):
            ns["g"] = types.SimpleNamespace()   # flask.g: the window / open-by-date caches live for one request
        who = c.get("me") or next((a["$user"] for a in c.get("args", []) if isinstance(a, dict) and len(a) == 1 and "$user" in a), None)
        ns["_me"]["u"] = yearend_2.user(db, who) if who else None   # flask_login's current_user: the call's own user (the real _tb_pick_company reads it)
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
                if k in ARG_KINDS:
                    return ARG_KINDS[k](a[k], ns, db, case)
            return json.loads(json.dumps(a))
        try:
            if "exec" in c:
                db.execute(c["exec"])
                db.commit()
                res = {"ret": "exec"}
            else:
                args = [arg(a) for a in c.get("args", [])]
                res = {"ret": plain(ns[c["fn"]](*args, **c.get("kw", {})))}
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


CALL_OPTIONS = {
    "values": "{name: value}: request.values for the call (e.g. the form's company); absent = empty",
    "noRequest": "true: no request context for the call (has_request_context() false)",
    "sameRequest": "true: keep the previous call's request cache and flask.g; absent = a fresh request",
    "cache": "{key: value}: pre-set the request cache before the call (e.g. _tb_company, which show_business_unit sets earlier in the request)",
}


def seed_rows():
    """The rows the live seed and build_db put in every world (a case's world adds to them): the population rule reads cycle 1
    (is_active=1) and the two built-in user roles. created_at / updated_at (insert times, which no rule reads) is left out so the fixture is stable. Written into the fixture so a harness needs nothing outside it."""
    db = build_db({})
    try:
        out = {}
        for t in ("cycles", "user_roles", "user_role_modules"):
            out[t] = [{k: v for k, v in dict(r).items() if k not in ("created_at", "updated_at")} for r in db.execute("SELECT * FROM %s ORDER BY 1, 2" % t if t == "user_role_modules" else "SELECT * FROM %s ORDER BY id" % t)]
        return out
    finally:
        db.close()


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
           "provenance": provenance(src), "seed": seed_rows(), "callOptions": CALL_OPTIONS, "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if old.get("results") != doc["results"] or old.get("provenance") != doc["provenance"] \
                or old.get("seed") != doc["seed"] or old.get("callOptions") != doc["callOptions"]:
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
