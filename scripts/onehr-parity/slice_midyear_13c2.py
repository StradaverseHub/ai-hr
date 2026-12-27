#!/usr/bin/env python3
"""Mid-Year slice 13c-ii part a oracle: the BU KPI writers the KPI targets import's apply step calls (OneHR app.py at cc994df2), run from OneHR's own code.

Real definitions exec'd: `_bu_kpi_save_one` (55144), `_bu_kpi_add_guest` (55496), `_bu_kpi_pool` (54207), `_bu_kpi_weight` (54269), `_bu_add_weight` (54609),
`_bu_touch` (141647), `_bu_follow_flush` (141655), `_bu_apply_trail`, `_bu_kpi_unit_row` (54397), `_bu_cols` (54157), `_bu_band_of` (54171), `_bu_kpi_guests` (54181),
`_leader_log`, `_with_super_remark`, `cycle_flow27`, `_flow27_year`, `_row_get`, `ja_eid`, `grade_num`, the class `GradehRefusal` and their constants.

Slice 13c-ii-b (not here) is the real `_bu_kpi_apply` and its helpers (`_bu_fill_carry`, `_bu_line_locked`, `_bu_line_unit_fill`, `_bu_line_release`,
`_bu_kpi_back_to_moderation`, `_admin_kpi_insert`, `_pm_kpi_moderator`, `_bu_meaning`, `_bu_num`, `setup_released_many`, `_confirmation_set_aside_ids`).

SHIMS, "not the real rule", typed hooks that record their calls and return what the case scripts: `_bu_kpi_apply` (scripted counts; scripted `_bu_touch` calls so the
real `_bu_touch` runs), `gradeh_bu_refresh`, `_bu_guest_refusal`, `_kpe_records_follow` (honours `cap`), `_super_remark_now`, `display_company`, `participant_sql`
(a `taking_part` column stands in), `_req_cache` (a fresh dict per run).

Committed state only: `db.in_transaction` is recorded after the call; success commits, a raise rolls back, EXCEPT a `catch` option (`"commit"` or `"rollback"`)
that plays a caller catching GradehRefusal (the import's `_kti_make_setup` commits, the BU KPI page rolls back). Dump: pm_bu_kpis, pm_kpi_targets,
pm_kpi_library, activity_log (the audit rows), hook call logs. Case kinds: save_one, add_guest, pool, weight, add_weight, guests, band, flush, touch, trail,
cols, flow27, unit_row, eid.
"""
import argparse
import ast
import hashlib
import json
import math
import os
import re
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-13c2.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-13c2-%s.json" % SHA)

APP_DEFS = ("_bu_kpi_save_one", "_bu_kpi_add_guest", "_bu_kpi_pool", "_bu_kpi_weight", "_bu_add_weight", "_bu_touch", "_bu_follow_flush",
            "_bu_apply_trail", "_bu_kpi_unit_row", "_bu_cols", "_bu_band_of", "_bu_kpi_guests", "_leader_log", "_with_super_remark", "cycle_flow27",
            "_flow27_year", "_row_get", "ja_eid", "grade_num")
APP_CONSTANTS = ("_BU_SCALE_COLS", "_FLOW27_MID_COLS", "_BU_MID_COLS", "FLOW27_FROM_YEAR", "_LIB_NUMBER_COLS", "_BU_SAVE_COLS", "_RR_CAPTURE_BATCH")
SENTINEL = "2000-01-01 00:00:00"

# slice 13c's tables (OneHR DDL) plus cycles.year (ALTER at 3230), users.manager_id / is_demo, a taking_part stand-in and activity_log (9893).
SCHEMA = """
CREATE TABLE cycles (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, ends_on TEXT,
  is_active INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT, archived_at TEXT, year INTEGER);
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, full_name TEXT NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('user','admin')), employee_id TEXT UNIQUE, business_group TEXT, company TEXT, department TEXT, job_grade INTEGER,
  manager_id INTEGER, is_demo INTEGER NOT NULL DEFAULT 0, taking_part INTEGER NOT NULL DEFAULT 1);
CREATE TABLE activity_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, action TEXT NOT NULL,
  detail TEXT, target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE pm_kpi_library (id INTEGER PRIMARY KEY AUTOINCREMENT, business_group TEXT NOT NULL, company TEXT NOT NULL DEFAULT '*',
  department TEXT NOT NULL, tier_n INTEGER NOT NULL, job_grade TEXT NOT NULL DEFAULT '*', kpi_name TEXT NOT NULL, category TEXT, description TEXT,
  unit TEXT, method TEXT NOT NULL CHECK(method IN ('more','less')), rate1 REAL, rate2 REAL, rate3 REAL, rate4 REAL, rate5 REAL, threshold REAL,
  target REAL, multiple INTEGER, excellence REAL, weightage_default REAL, spread_json TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), created_by INTEGER REFERENCES users(id), updated_at TEXT, updated_by INTEGER REFERENCES users(id),
  bu_level INTEGER NOT NULL DEFAULT 0, job_grades TEXT, departments TEXT, department_mode TEXT NOT NULL DEFAULT 'include', perspective TEXT,
  UNIQUE(business_group, company, department, departments, department_mode, tier_n, job_grade, job_grades, kpi_name));
CREATE TABLE pm_kpi_targets (id INTEGER PRIMARY KEY AUTOINCREMENT, cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kpi_name TEXT NOT NULL, category TEXT, description TEXT,
  weightage REAL NOT NULL, unit TEXT, method TEXT NOT NULL CHECK(method IN ('more','less')), rate1 REAL, rate2 REAL, rate3 REAL, rate4 REAL, rate5 REAL,
  threshold REAL, target REAL, multiple INTEGER, excellence REAL, business_group TEXT NOT NULL, company TEXT, department TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), created_by INTEGER REFERENCES users(id), updated_at TEXT, updated_by INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'approved', library_id INTEGER REFERENCES pm_kpi_library(id) ON DELETE SET NULL,
  mid_rate1 REAL, mid_rate2 REAL, mid_rate3 REAL, mid_rate4 REAL, mid_rate5 REAL, mid_threshold REAL, mid_target REAL, mid_multiple INTEGER,
  mid_excellence REAL, from_target_id INTEGER, origin TEXT, removed_at TEXT, remove_reason TEXT, fixed_kind TEXT, fixed_label TEXT,
  number_source TEXT, bu_kpi_id INTEGER, focus TEXT, rating_line INTEGER NOT NULL DEFAULT 0, bg_pending INTEGER NOT NULL DEFAULT 0,
  bu_prev_json TEXT, bu_keep_own INTEGER NOT NULL DEFAULT 0, seq INTEGER, conf_score REAL, chart_node_id INTEGER,
  UNIQUE(cycle_id, subject_id, kpi_name));
CREATE TABLE pm_kpi_target_approvers (id INTEGER PRIMARY KEY AUTOINCREMENT,
  kpi_target_id INTEGER NOT NULL REFERENCES pm_kpi_targets(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
  approver_id INTEGER NOT NULL REFERENCES users(id), UNIQUE(kpi_target_id, seq));
CREATE TABLE pm_bu_kpis (id INTEGER PRIMARY KEY AUTOINCREMENT, cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  business_group TEXT NOT NULL, company TEXT NOT NULL, library_id INTEGER REFERENCES pm_kpi_library(id) ON DELETE SET NULL, kpi_name TEXT NOT NULL,
  category TEXT, unit TEXT, method TEXT NOT NULL CHECK(method IN ('more','less')), rate1 REAL, rate2 REAL, rate3 REAL, rate4 REAL, rate5 REAL,
  threshold REAL, target REAL, multiple INTEGER, excellence REAL, mid_rate1 REAL, mid_rate2 REAL, mid_rate3 REAL, mid_rate4 REAL, mid_rate5 REAL,
  mid_threshold REAL, mid_target REAL, mid_multiple INTEGER, mid_excellence REAL,
  carriers TEXT NOT NULL DEFAULT 'everyone' CHECK(carriers IN ('everyone','departments','grade','pick','holders')), carriers_json TEXT,
  weight_mode TEXT NOT NULL DEFAULT 'one' CHECK(weight_mode IN ('one','grade','own')), weight REAL, bands_json TEXT,
  updated_by INTEGER REFERENCES users(id), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(cycle_id, business_group, company, kpi_name));
"""


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    cls = None
    for node in ast.parse(app).body:
        if isinstance(node, ast.ClassDef) and node.name == "GradehRefusal":
            cls = (node.lineno, ast.get_source_segment(app, node))
    if cls is None:
        raise SystemExit("not found at %s: GradehRefusal" % SHA)
    a["GradehRefusal"] = cls
    order = ["GradehRefusal"] + order
    return {"app": a, "order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


class Ctx:
    def __init__(self, script):
        self.script = script or {}
        self.calls = []

    def log(self, name, **kw):
        self.calls.append(dict(kw, hook=name))


APPLY_DEFAULT = {"added": 0, "updated": 0, "removed": 0, "held": 0, "differs": 0, "with_results": 0, "remoderated": 0, "own": 0}


def _hooks(ns, ctx):
    def _req_cache():   # shim: a fresh per-request dict (OneHR's is request-local)
        return ctx.cache

    def participant_sql(prefix="", module=None):   # shim: the stand-in column; the real one reads the cycle's modules and confirmations
        ctx.log("participant_sql", prefix=prefix, module=module)
        return "taking_part=1"

    def display_company(bg, company):   # shim: scripted label per "bg|company"; a scripted null covers the `or co` fallback
        d = ctx.script.get("display") or {}
        k = "%s|%s" % (bg, company)
        return d[k] if k in d else "D:%s" % company

    def _super_remark_now():   # shim: scripted
        return ctx.script.get("remark")

    def _bu_kpi_apply(db, me, act, s, people, only=None, remove=False, locked_ok=False, touched=None, late=False):   # shim: scripted counts
        ctx.log("_bu_kpi_apply", setup=s["id"], carriers_json=s["carriers_json"], people=[p["id"] for p in people], only=only, remove=remove,
                locked_ok=locked_ok, touched=(None if touched is None else {str(k): v for k, v in sorted(touched.items())}), late=late)
        sc = ctx.script.get("apply") or {}
        n = dict(APPLY_DEFAULT)
        n.update(sc.get("by_only", {}).get(str(only), sc.get("counts", {})))
        for w in sc.get("writes", []):   # what the real apply writes to the lines: committed or rolled back with the caller's transaction
            _insert(db, "pm_kpi_targets", dict(w))
        for uid, retarget in sc.get("touch", []):
            ns["_bu_touch"](touched, uid, retarget)
        return n

    def gradeh_bu_refresh(db, me, srow):   # shim: scripted (ok, why, counts)
        ctx.log("gradeh_bu_refresh", setup=srow["id"], carriers_json=srow["carriers_json"])
        g = ctx.script.get("gradeh") or [True, None, {}]
        return g[0], g[1], g[2]

    def _bu_guest_refusal(db, me, act, srow, person, weight=None, held=None, total=None, adopt=None):   # shim: scripted text or None
        ctx.log("_bu_guest_refusal", setup=srow["id"], person=(person["id"] if person else None), weight=weight, adopt=adopt, held=held, total=total)
        return (ctx.script.get("refusal") or {}).get(str(person["id"] if person else None))

    def _kpe_records_follow(db, me, cycle_id, uids, event, cap=None):   # shim: honours the cap; scripted override per event
        ctx.log("_kpe_records_follow", cycle=cycle_id, uids=list(uids), event=event, cap=cap)
        sc = (ctx.script.get("follow") or {}).get(event)
        if sc is not None:
            return tuple(sc)
        done = len(uids) if cap is None else min(len(uids), cap)
        return done, 0, len(uids) - done

    for f in (_req_cache, participant_sql, display_company, _super_remark_now, _bu_kpi_apply, gradeh_bu_refresh, _bu_guest_refusal, _kpe_records_follow):
        ns[f.__name__] = f


def namespace(src, ctx, mutate=None):
    ns = {"json": json, "re": re, "math": math}
    for name in src["order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise SystemExit("mutation target not unique in %s: %r" % (name, mutate[1]))
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, "<%s>" % name, "exec"), ns)  # noqa: S102 -- OneHR's own definition, synthetic inputs
    _hooks(ns, ctx)
    return ns


def _insert(m, table, row):
    ks = list(row)
    m.execute("INSERT INTO %s (%s) VALUES (%s)" % (table, ",".join(ks), ",".join("?" * len(ks))), [row[k] for k in ks])


def build(seed, direct):
    m = sqlite3.connect(":memory:")
    m.row_factory = sqlite3.Row
    m.executescript(SCHEMA)
    m.execute("PRAGMA foreign_keys=%s" % ("OFF" if direct else "ON"))
    for b in seed.get("bulk_users", []):   # n synthetic guests: id from, employee_id "<pre>0000".., name "N<i>", the unit / group given
        for j in range(b["n"]):
            _insert(m, "users", {"id": b["from"] + j, "username": "b%d" % (b["from"] + j), "full_name": b.get("names", {}).get(str(j), "N%04d" % j),
                                 "password_hash": "x", "role": "user", "employee_id": "%s%04d" % (b["pre"], j), "business_group": b["bg"],
                                 "company": b["co"], "department": "Dept", "job_grade": 15})
    for table, key in (("cycles", "cycles"), ("users", "users"), ("pm_kpi_library", "library"), ("pm_kpi_targets", "targets"),
                       ("pm_kpi_target_approvers", "approvers"), ("pm_bu_kpis", "bu")):
        for row in seed.get(key, []):
            _insert(m, table, dict(row))
    m.commit()
    return m


def _fix_times(rows):
    out = []
    for r in rows:
        d = {}
        for k in r.keys():
            v = r[k]
            if k.endswith("_at") and v not in (None, SENTINEL):
                v = "<now>"
            d[k] = v
        out.append(d)
    return out


def dump(m):
    assert not m.in_transaction
    return {"bu": _fix_times(m.execute("SELECT * FROM pm_bu_kpis ORDER BY id").fetchall()),
            "targets": _fix_times(m.execute("SELECT * FROM pm_kpi_targets ORDER BY id").fetchall()),
            "library": _fix_times(m.execute("SELECT * FROM pm_kpi_library ORDER BY id").fetchall()),
            "activity": _fix_times(m.execute("SELECT * FROM activity_log ORDER BY id").fetchall())}


def _norm(x):
    return json.loads(json.dumps(x))


def _row(m, table, i):
    r = m.execute("SELECT * FROM %s WHERE id=?" % table, (i,)).fetchone()
    return r


def _cyc(m, spec):
    """A cycle argument as OneHR's callers give it: an id (int or text), a Row, a dict, or a raw value."""
    if isinstance(spec, dict) and "row" in spec:
        return _row(m, "cycles", spec["row"])
    if isinstance(spec, dict) and "row_of" in spec:   # a Row of another table: it has no year column
        return _row(m, spec["row_of"][0], spec["row_of"][1])
    if isinstance(spec, dict) and "dict" in spec:
        return dict(spec["dict"])
    if isinstance(spec, dict) and "raw" in spec:
        return spec["raw"]
    return spec


def _touched(spec):
    return None if spec is None else {int(k): v for k, v in spec.items()}


def _call(ns, m, c, ctx):
    me = {"id": 1}
    k = c["kind"]
    if k in ("save_one", "add_guest", "pool", "unit_row"):
        pass
    if k == "save_one":
        act = _row(m, "cycles", c["act"])
        st = json.loads(json.dumps(c["st"]))
        people = [dict(_row(m, "users", u)) for u in c.get("people", [])]
        t = _touched(c.get("touched"))
        kw = {"touched": t}
        if "gh_refresh" in c:
            kw["gh_refresh"] = c["gh_refresh"]
        lib = c.get("lib")
        lib = dict(_row(m, "pm_kpi_library", lib)) if isinstance(lib, int) else lib
        try:
            srow, n = ns["_bu_kpi_save_one"](m, me, act, c["bg"], c["co"], lib, st, people, **kw)
        finally:
            ctx.final_st = {a: b for a, b in sorted(st.items())}
            ctx.final_touched = None if t is None else {str(a): b for a, b in sorted(t.items())}
        return {"srow": _fix_times([srow])[0], "n": n}
    if k == "add_guest":
        act = _row(m, "cycles", c["act"])
        srow = _row(m, "pm_bu_kpis", c["setup"])
        person = None if c.get("person") is None else {"id": c["person"]}
        if "person_obj" in c:
            person = c["person_obj"]   # a record that is falsy as a dict ({}) but is not None
        t = _touched(c.get("touched"))
        try:
            n, why = ns["_bu_kpi_add_guest"](m, me, act, srow, person, c.get("weight"), adopt=c.get("adopt"), touched=t)
        finally:
            ctx.final_touched = None if t is None else {str(a): b for a, b in sorted(t.items())}
        return {"n": n, "why": why}
    if k == "pool":
        act = _row(m, "cycles", c["act"])
        s = _row(m, "pm_bu_kpis", c["setup"])
        people = [dict(_row(m, "users", u)) for u in c.get("people", [])]
        got = ns["_bu_kpi_pool"](m, act, s, people)
        if c.get("alias"):   # the pool is a copy: the caller's list is never the answer
            return {"is_input": got is people, "same_value": got == people}
        return [p["id"] for p in got] if c.get("ids") else got
    if k == "unit_row":
        lib = dict(_row(m, "pm_kpi_library", c["lib"]))
        return list(ns["_bu_kpi_unit_row"](m, me, lib, c["co"]))
    if k == "weight":
        return ns["_bu_kpi_weight"](c["s"], c["person"], c.get("line"))
    if k == "add_weight":
        return ns["_bu_add_weight"](c["raw"])
    if k == "guests":
        return ns["_bu_kpi_guests"](c["s"])
    if k == "band":
        return ns["_bu_band_of"](c["bands"], c["g"])
    if k == "flush":
        t = {int(a): b for a, b in c["touched"].items()} if c.get("touched") is not None else None
        return list(ns["_bu_follow_flush"](m, me, c.get("cycle"), t, c.get("event", "bu_kpi")))
    if k == "touch":
        t = _touched(c["touched"])
        for uid, retarget in c["calls"]:
            ns["_bu_touch"](t, uid, retarget) if retarget is not None else ns["_bu_touch"](t, uid)
        return {str(a): b for a, b in sorted(t.items())} if t is not None else None
    if k == "remark":
        return ns["_with_super_remark"](c["detail"])
    if k == "trail":
        return ns["_bu_apply_trail"](c["n"])
    if k == "cols":
        return list(ns["_bu_cols"](m, _cyc(m, c["act"])))
    if k == "flow27":
        out = []
        for step in c["steps"]:
            if isinstance(step, dict) and "set_year" in step:
                m.execute("UPDATE cycles SET year=? WHERE id=?", (step["set_year"][1], step["set_year"][0]))
                m.commit()
                out.append(None)
            else:
                out.append(ns["cycle_flow27"](m, _cyc(m, step)))
        return out
    if k == "eid":
        return [ns["ja_eid"](v) for v in c["vals"]] + [ns["grade_num"](v) for v in c.get("grades", [])]
    raise SystemExit("unknown kind %s" % k)


def run(src, c, mutate=None):
    ctx = Ctx(c.get("script"))
    ctx.cache = {}
    ns = namespace(src, ctx, mutate)
    m = build(c["seed"], bool(c.get("direct")))
    out = {}
    try:
        out["result"] = _norm(_call(ns, m, c, ctx))
        out["in_transaction"] = m.in_transaction
        if c.get("rollback_on_why") and isinstance(out["result"], dict) and out["result"].get("why"):   # the caller rolls back a refusal
            out["caught"] = "rollback"
            m.rollback()
        else:
            m.commit()
    except Exception as e:  # a crash is a result too; a caller that catches GradehRefusal is the `catch` option
        out["error"] = type(e).__name__
        if type(e).__name__ == "GradehRefusal":   # the refusal's words are what the caller shows
            out["error_message"] = str(e)
        out["in_transaction"] = m.in_transaction
        if type(e).__name__ == "GradehRefusal" and c.get("catch") == "commit":
            out["caught"] = "commit"
            m.commit()
        else:
            if type(e).__name__ == "GradehRefusal" and c.get("catch") == "rollback":
                out["caught"] = "rollback"
            m.rollback()
    for a in ("final_st", "final_touched"):
        if hasattr(ctx, a):
            out[a] = _norm(getattr(ctx, a))
    out["db"] = dump(m)
    out["calls"] = _norm(ctx.calls)
    return out


def derive(src, cases, mutate=None):
    return {c["id"]: run(src, c, mutate) for c in cases["cases"]}


def provenance(src):
    return {"onehrCommit": SHA, "python": "%d.%d" % slice_a.PIN_PYTHON, "fileSha256": src["fileSha256"],
            "definitions": {"%s@%s" % (n, SHA): {"file": "app.py", "line": src["app"][n][0],
                                                 "sourceSha256": slice_a.sha256(src["app"][n][1])} for n in src["order"]}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    slice_a.require_python_pin("slice midyear 13c2")
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_13c2.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if old["results"] == doc["results"] and old["provenance"] == doc["provenance"]:
            print("slice midyear 13c2 fixture matches (%d cases)" % len(cases["cases"]))
            return 0
        print("slice midyear 13c2 fixture differs from a fresh derive")
        return 1
    os.makedirs(os.path.dirname(FIXTURE_PATH), exist_ok=True)
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(cases["cases"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
