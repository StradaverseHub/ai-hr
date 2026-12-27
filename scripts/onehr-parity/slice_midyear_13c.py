#!/usr/bin/env python3
"""Mid-Year slice 13c part 1 oracle: the KPI targets import's apply step (`_kti_apply`, OneHR app.py L48348 at cc994df2), run from OneHR's own code.

Real definitions exec'd: `_kti_apply` (48348), `_kti_new_plan` (48162), `_kti_choice` (48143), `_kti_make_setup` (48434), `_kti_bu_join` (48460),
`_kti_bu_guest` (48493), `_pm_set_moderator` (46992), `_bu_touch` (141647), `_redo_collect` (167162), `ja_eid` (59597), `_bu_kpi_covers` (54243),
`_bu_kpi_guests` (54181), `grade_num` (14869), `_bu_add_cycle_refusal` (54660), `kpi_unit_normalise` (141266), `_kpi_unit_key` (141218), the
unit constants (KPI_UNIT_MAX .. _KPI_UNIT_RULES, 141188-141254), `_BU_SCALE_COLS` (54153) and the class `GradehRefusal` (172737).

The SQL runs on an in-memory SQLite with OneHR's own DDL for pm_kpi_targets (3819 plus the flow-2027 and later ALTER columns), pm_kpi_target_approvers (4209),
pm_bu_kpis (`_PM_BU_KPIS_DDL`, 2519) and pm_kpi_library (4258); `users` and `cycles` are the SUBSET of columns the slice touches (NOT NULL / UNIQUE / CHECK as
OneHR has them). PRAGMA foreign_keys=ON as `get_db` sets it (8562); a `direct: true` case turns it OFF as well as feeding shapes `_kti_check` never produces.

SHIMS, "not the real rule": the five heavy writers and two side effects are typed hooks that record what they were called with and return what the case
scripts, so this oracle pins `_kti_apply`'s own decisions, never theirs (their oracle is slice 13c part 2):
  `_redo_bucket` (167150, a plain dict so the REAL `_redo_collect` runs), `_bu_person_cycle_refusal` (54644, scripted text or None),
  `_bu_kpi_save_one` (55144, inserts a minimal pm_bu_kpis row from `st`; scripted ok / refuse = raises GradehRefusal / raise = RuntimeError),
  `_bu_kpi_apply` (54819, scripted held per person), `_bu_fill_carry` (54964, records), `_bu_kpi_add_guest` (55496, scripted why per person),
  `_bu_follow_flush` (141655, records `touched` and the event, scripted left or raise).

Committed state only: after the call the oracle records `db.in_transaction` (the caller commits, so it is True when a write ran), COMMITS on success, and ROLLS
BACK on a raise (the dump then equals the seed: a refusal mid-apply writes nothing). The dump is pm_kpi_targets, pm_kpi_target_approvers, pm_bu_kpis, the hook
call logs and the redo bucket; a datetime other than the seed sentinel is written as "<now>". `_kti_apply` writes no audit row (that is `_kti_log_and_flash`,
slice 13d). Case kind: apply.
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
CASES_PATH = os.path.join(HERE, "cases-midyear-13c.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-13c-%s.json" % SHA)

APP_DEFS = ("_kti_apply", "_kti_new_plan", "_kti_choice", "_kti_make_setup", "_kti_bu_join", "_kti_bu_guest", "_pm_set_moderator", "_bu_touch",
            "_redo_collect", "ja_eid", "_bu_kpi_covers", "_bu_kpi_guests", "grade_num", "_bu_add_cycle_refusal", "kpi_unit_normalise", "_kpi_unit_key")
APP_CONSTANTS = ("KPI_UNIT_MAX", "KPI_UNIT_SCALES", "KPI_UNIT_GROUPS", "KPI_UNITS", "KPI_UNIT_ALIASES", "_KPI_UNIT_RULES", "_BU_SCALE_COLS")
SENTINEL = "2000-01-01 00:00:00"

# OneHR 3819 + _FLOW27_TARGET_COLS_DDL + the ALTERs (number_source .. chart_node_id); the flow columns are kept so SELECT order matches.
SCHEMA = """
CREATE TABLE cycles (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, ends_on TEXT,
  is_active INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT, archived_at TEXT);
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, full_name TEXT NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('user','admin')), employee_id TEXT UNIQUE, business_group TEXT, company TEXT, department TEXT, job_grade INTEGER);
CREATE TABLE pm_kpi_library (id INTEGER PRIMARY KEY AUTOINCREMENT, business_group TEXT NOT NULL, company TEXT NOT NULL DEFAULT '*',
  department TEXT NOT NULL, tier_n INTEGER NOT NULL, job_grade TEXT NOT NULL DEFAULT '*', kpi_name TEXT NOT NULL, category TEXT, description TEXT,
  unit TEXT, method TEXT NOT NULL CHECK(method IN ('more','less')), rate1 REAL, rate2 REAL, rate3 REAL, rate4 REAL, rate5 REAL, threshold REAL,
  target REAL, multiple INTEGER, excellence REAL, weightage_default REAL, spread_json TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), created_by INTEGER, updated_at TEXT, updated_by INTEGER,
  bu_level INTEGER NOT NULL DEFAULT 0, job_grades TEXT, departments TEXT, department_mode TEXT NOT NULL DEFAULT 'include');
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
TABLE_COLS = {}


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
        self.bucket = {}
        self.calls = []

    def log(self, name, **kw):
        self.calls.append(dict(kw, hook=name))


def _hooks(ns, ctx):
    def _redo_bucket():   # shim: a plain dict (the real one is request- or thread-local); `_redo_collect` is the real one
        return ctx.bucket

    def _bu_person_cycle_refusal(db, me, act, srow):   # shim: scripted
        ctx.log("_bu_person_cycle_refusal", cycle=act["id"], carriers=srow["carriers"], weight_mode=srow["weight_mode"])
        return ctx.script.get("cycle_refusal")

    def _bu_kpi_save_one(db, me, act, bg, co, lib, st, extra, touched=None):   # shim: a minimal insert
        how = (ctx.script.get("save_one") or {}).get("%s|%s" % (co, lib["kpi_name"]), "ok")
        ctx.log("_bu_kpi_save_one", bg=bg, co=co, lib=lib["id"], extra=extra, touched=touched is not None, how=how,
                st={k: v for k, v in sorted(st.items())})
        if how == "raise":
            raise RuntimeError("setup writer failed")
        cols = ("cycle_id", "business_group", "company", "library_id", "kpi_name", "category", "unit", "method", "rate1", "rate2", "rate3",
                "rate4", "rate5", "threshold", "target", "multiple", "excellence", "carriers", "carriers_json", "weight_mode", "weight",
                "bands_json", "updated_by")
        vals = [act["id"], bg, co] + [st[c] for c in ("library_id", "kpi_name", "category", "unit", "method", "rate1", "rate2", "rate3", "rate4",
                                                       "rate5", "threshold", "target", "multiple", "excellence", "carriers", "carriers_json",
                                                       "weight_mode", "weight", "bands_json")] + [me["id"]]
        i = db.execute("INSERT INTO pm_bu_kpis(%s) VALUES (%s)" % (",".join(cols), ",".join("?" * len(cols))), vals).lastrowid
        if how == "refuse":   # OneHR raises AFTER the INSERT, `_bu_kpi_unit_row` and the apply (L55190, gradeh_bu_refresh): the setup row stays
            raise ns["GradehRefusal"]("refused")
        return db.execute("SELECT * FROM pm_bu_kpis WHERE id=?", (i,)).fetchone(), st["n"]

    def _bu_kpi_apply(db, me, act, s, people, only=None, touched=None):   # shim: scripted held per person
        ctx.log("_bu_kpi_apply", setup=s["id"], people=[p["id"] for p in people], only=only, touched=touched is not None)
        return {"held": bool((ctx.script.get("held") or {}).get(str(only)))}

    def _bu_fill_carry(db, me, act, s, tids):   # shim: records
        ctx.log("_bu_fill_carry", setup=s["id"], tids=list(tids))

    def _bu_kpi_add_guest(db, me, act, s, person, weight, adopt=None, touched=None):   # shim: scripted why per person
        why = (ctx.script.get("guest_why") or {}).get(str(person["id"]))
        ctx.log("_bu_kpi_add_guest", setup=s["id"], person=person["id"], weight=weight, adopt=adopt, touched=touched is not None)
        return 1, why

    def _bu_follow_flush(db, me, cid, touched, event):   # shim: scripted left or raise
        ctx.log("_bu_follow_flush", cycle=cid, touched={str(k): v for k, v in sorted(touched.items())}, event=event)
        if ctx.script.get("flush_raise"):
            raise RuntimeError("flush failed")
        return (0, 0, ctx.script.get("left", 0))

    for f in (_redo_bucket, _bu_person_cycle_refusal, _bu_kpi_save_one, _bu_kpi_apply, _bu_fill_carry, _bu_kpi_add_guest, _bu_follow_flush):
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
    return {"targets": _fix_times(m.execute("SELECT * FROM pm_kpi_targets ORDER BY id").fetchall()),
            "approvers": _fix_times(m.execute("SELECT * FROM pm_kpi_target_approvers ORDER BY id").fetchall()),
            "bu": _fix_times(m.execute("SELECT * FROM pm_bu_kpis ORDER BY id").fetchall())}


def _norm(x):
    return json.loads(json.dumps(x))


def run(src, c, mutate=None):
    ctx = Ctx(c.get("script"))
    ns = namespace(src, ctx, mutate)
    m = build(c["seed"], bool(c.get("direct")))
    chk = {"valid": [dict(r) for r in c["chk"]["valid"]]}
    mm = json.loads(json.dumps(c["m"]))
    out = {}
    try:   # the plan's own return is pinned too: apply keys it by gkey, so its sort order is invisible in the writes
        out["plan"] = _norm([{"gkey": g["gkey"], "target_id": g["target_id"], "target_text": g["target_text"], "holders": len(g["holders"]), "guests": len(g["guests"])}
                             for g in ns["_kti_new_plan"](json.loads(json.dumps(c["m"])), c.get("decisions"))])
    except Exception as e:
        out["plan"] = "raises " + type(e).__name__
    try:
        res = ns["_kti_apply"](m, {"id": 1}, c["period"], chk, mm, c.get("decisions"))
        out["result"] = _norm(res)
        out["in_transaction"] = m.in_transaction
        m.commit()
    except Exception as e:  # a crash is a result too: the port must refuse the same inputs, and nothing may stay written
        m.rollback()
        ctx.bucket.clear()   # OneHR never reaches `_redo_flush`, and `_redo_after_request` clears the bucket on a status of 400 or more
        out["error"] = type(e).__name__
    out["db"] = dump(m)
    out["calls"] = _norm(ctx.calls)
    out["redo"] = _norm({str(k): {str(u): v for u, v in d.items()} for k, d in ctx.bucket.items()})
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
    slice_a.require_python_pin("slice midyear 13c")
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_13c.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if old["results"] == doc["results"] and old["provenance"] == doc["provenance"]:
            print("slice midyear 13c fixture matches (%d cases)" % len(cases["cases"]))
            return 0
        print("slice midyear 13c fixture differs from a fresh derive")
        return 1
    os.makedirs(os.path.dirname(FIXTURE_PATH), exist_ok=True)
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(cases["cases"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
