#!/usr/bin/env python3
"""Mid-Year slice 13c-ii-b oracle: OneHR's real `_bu_kpi_apply` and its helpers (OneHR app.py at cc994df2), run from OneHR's own code.

Real definitions exec'd (the slice targets): `_bu_kpi_apply`, `_bu_fill_carry`, `_bu_line_locked`, `_bu_line_unit_fill`, `_bu_line_release`,
`_bu_kpi_back_to_moderation`, `_admin_kpi_insert`, `_pm_kpi_moderator`, `_bu_meaning`, `_bu_num`, `setup_released_many`, `_confirmation_set_aside_ids`.
Real dependencies run too, not ported twice (13c-i / 13c-ii-a reuse): `_bu_kpi_notice`, `_kpi_note_person`, `_mchat_scope`, `_reopen_pm_seed`,
`_pm_nr_unlock`, `log_activity`, `_with_super_remark`, `_pm_chair_unmod_id` / `_pm_chair_unmoderated` / `_pm_chair_delegate_barred`, `_person_route_word`,
`_bu_touch`, `_bu_kpi_covers`, `_bu_kpi_weight`, `_bu_cols`, `kpi_unit_normalise` and its tables, `_pm_set_moderator`, `_redo_collect`,
`_leader_log`, `_row_get`, `ja_eid`, `grade_num`, `cycle_flow27`, `_flow27_year`, and the constants (`REOPEN_PARTS`, `_BU_PREV_COLS`, `_ADMIN_KPI_COLS`, ...).

SHIMS, "not the real rule", typed hooks that record their calls: `chair_on` / `_chair_state` (the case's `chair` world, as slice 2), `_redo_bucket` (a plain dict,
cleared per call, so the REAL `_redo_collect` runs), `_redo_withhold` (NOT THE REAL RULE: it pops the bucket as the real one does and returns the scripted `withhold_true` when changes were there; the real one also
returns False when the email switch is off, the person is an admin or a leaver or no change applies (`_redo_applies`), and writes a "skipped" notifications row: the
TS port must model those, this oracle does not pin them), `_rating_record_refresh`, `_prerun_on_event` (record only), `_req_cache`, `display_company`, `_super_remark_now`.
`_eid_resolve` / `_eid_resolve_many` are the REAL functions (they strip the ID, read users.employee_id then active linked IDs in `user_employee_ids`).
NON-FINITE FLOATS: the fixture is strict JSON (`allow_nan=False`); a float that is NaN, +-Infinity or -0.0 is written as {"$float": "NaN" | "Infinity" | "-Infinity" |
"-0"} (see `_tag`), which the TS reader must decode before comparing; no bare NaN / Infinity token is ever written.
`dl_picks` is left undefined: `log_activity` reads it only for the action "export", which no target reaches (a direct call with "export" would raise NameError).
`_mchat_scope`'s free names (`_journey_view_tier`, ...) are undefined: the BU stages "pm_review" / "account" return None before reaching them.

Committed state only: `db.in_transaction` is recorded after the call; success commits, a raise rolls back. Dump: pm_bu_kpis, pm_kpi_targets, pm_kpi_library,
activity_log, the approvals / results / checkins / drafts / chat / set-aside / nr tables, hook call logs and the redo bucket. Case kinds: apply, fill_carry,
locked, unit_fill, release, back_to_mod, admin_insert, moderator, meaning, num, released_many, set_aside, notice, mchat_scope, reopen_seed, eid_many.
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
CASES_PATH = os.path.join(HERE, "cases-midyear-13c2b.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-13c2b-%s.json" % SHA)

APP_DEFS = ("_bu_kpi_apply", "_bu_fill_carry", "_bu_line_locked", "_bu_line_unit_fill", "_bu_line_release", "_bu_kpi_back_to_moderation", "_bu_kpi_notice",
            "_admin_kpi_insert", "_pm_kpi_moderator", "_bu_meaning", "_bu_num", "setup_released_many", "_confirmation_set_aside_ids", "_kpi_note_person",
            "_mchat_scope", "_reopen_pm_seed", "_pm_nr_unlock", "log_activity", "_with_super_remark", "_pm_chair_unmod_id", "_pm_chair_unmoderated",
            "_pm_chair_delegate_barred", "_person_route_word", "_bu_touch", "_bu_kpi_covers", "_bu_kpi_weight", "_bu_band_of", "_bu_kpi_guests", "_bu_cols",
            "kpi_unit_normalise", "_kpi_unit_key", "_pm_set_moderator", "_redo_collect", "_leader_log", "_row_get", "ja_eid", "grade_num", "cycle_flow27",
            "_flow27_year", "_eid_resolve_many", "_eid_resolve")
APP_CONSTANTS = ("_BU_SCALE_COLS", "_FLOW27_MID_COLS", "_BU_MID_COLS", "_BU_PREV_COLS", "FLOW27_FROM_YEAR", "KPI_UNIT_MAX", "KPI_UNIT_SCALES",
                 "KPI_UNIT_GROUPS", "KPI_UNITS", "KPI_UNIT_ALIASES", "_KPI_UNIT_RULES", "BU_TBOX_STAGE", "_MCHAT_SCOPED_STAGES", "REOPEN_PARTS",
                 "_ADMIN_KPI_COLS", "REDO_NOT_EMAILED")
SENTINEL = "2000-01-01 00:00:00"

# slice 13c's tables (OneHR DDL) plus cycles.year (ALTER at 3230), users.manager_id / is_demo, user_employee_ids and activity_log (9893).
SCHEMA = """
CREATE TABLE cycles (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, ends_on TEXT,
  is_active INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT, archived_at TEXT, year INTEGER);
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, full_name TEXT NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('user','admin')), employee_id TEXT UNIQUE, business_group TEXT, company TEXT, department TEXT, job_grade INTEGER,
  manager_id INTEGER REFERENCES users(id), is_demo INTEGER NOT NULL DEFAULT 0, left_at TEXT);
CREATE TABLE user_employee_ids (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), employee_id TEXT NOT NULL,
  linked_at TEXT NOT NULL, linked_by INTEGER REFERENCES users(id), removed_at TEXT, removed_by INTEGER REFERENCES users(id));
CREATE UNIQUE INDEX idx_user_eids_active ON user_employee_ids(employee_id) WHERE removed_at IS NULL;
CREATE INDEX idx_user_eids_user ON user_employee_ids(user_id);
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
CREATE TABLE pm_kpi_approvals (id INTEGER PRIMARY KEY AUTOINCREMENT, kpi_target_id INTEGER NOT NULL REFERENCES pm_kpi_targets(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, action TEXT NOT NULL CHECK(action IN ('confirm','adjust')), original_value REAL, adjusted_value REAL, justification TEXT,
  acted_by INTEGER REFERENCES users(id), acted_at TEXT NOT NULL DEFAULT (datetime('now')), on_behalf INTEGER NOT NULL DEFAULT 0, UNIQUE(kpi_target_id, seq));
CREATE TABLE pm_kpi_results (id INTEGER PRIMARY KEY AUTOINCREMENT, kpi_target_id INTEGER NOT NULL UNIQUE REFERENCES pm_kpi_targets(id) ON DELETE CASCADE,
  actual_value REAL NOT NULL, note TEXT, submitted_at TEXT NOT NULL DEFAULT (datetime('now')), submitted_by INTEGER REFERENCES users(id),
  admin_filled INTEGER NOT NULL DEFAULT 0, draft INTEGER NOT NULL DEFAULT 0);
CREATE TABLE pm_checkins (id INTEGER PRIMARY KEY AUTOINCREMENT, kpi_target_id INTEGER NOT NULL UNIQUE REFERENCES pm_kpi_targets(id) ON DELETE CASCADE,
  answer TEXT NOT NULL CHECK(answer IN ('on_track','at_risk','off_track','nothing_yet')), note TEXT, answered_by INTEGER NOT NULL REFERENCES users(id),
  asked_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT);
CREATE TABLE pm_kpi_set_aside (id INTEGER PRIMARY KEY AUTOINCREMENT, cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, lines_json TEXT NOT NULL, n_lines INTEGER NOT NULL DEFAULT 0, source TEXT,
  set_by INTEGER REFERENCES users(id), set_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX idx_kpi_set_aside_subject ON pm_kpi_set_aside(cycle_id, subject_id);
CREATE TABLE result_releases (cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE, subject_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('pm','pot')), released_at TEXT NOT NULL DEFAULT (datetime('now')), released_by INTEGER REFERENCES users(id),
  PRIMARY KEY(cycle_id, subject_id, kind));
CREATE TABLE leader_releases (cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE, subject_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('pm','pot','talent')), released_at TEXT NOT NULL DEFAULT (datetime('now')), released_by INTEGER REFERENCES users(id),
  PRIMARY KEY(cycle_id, subject_id, kind));
CREATE TABLE pm_manager_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, reviewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE, report_id INTEGER REFERENCES users(id) ON DELETE CASCADE, stage TEXT,
  role TEXT NOT NULL CHECK(role IN ('user','agent')), content TEXT NOT NULL, quick_replies TEXT, card TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
  scope TEXT, quoted TEXT);
CREATE TABLE pm_kpi_moderation_drafts (id INTEGER PRIMARY KEY AUTOINCREMENT, kpi_target_id INTEGER NOT NULL REFERENCES pm_kpi_targets(id) ON DELETE CASCADE,
  approver_id INTEGER NOT NULL REFERENCES users(id), adjusted_value REAL, justification TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(kpi_target_id, approver_id));
CREATE TABLE pm_review_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK(role IN ('user','agent')), content TEXT NOT NULL,
  quick_replies TEXT, card TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), stage TEXT);
CREATE TABLE pm_kpi_nr (id INTEGER PRIMARY KEY AUTOINCREMENT, cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kpi_target_id INTEGER NOT NULL REFERENCES pm_kpi_targets(id) ON DELETE CASCADE,
  set_by INTEGER REFERENCES users(id) ON DELETE SET NULL, set_at TEXT NOT NULL DEFAULT (datetime('now')), reason TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL CHECK(mode IN ('equal','own')), before_json TEXT NOT NULL, after_json TEXT NOT NULL, locked_at TEXT,
  locked_by INTEGER REFERENCES users(id) ON DELETE SET NULL, noted_at TEXT, undone_at TEXT, undone_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  undone_why TEXT);
"""


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


class Ctx:
    def __init__(self, script):
        self.script = script or {}
        self.calls = []
        self.bucket = {}
        self.cache = {}

    def log(self, name, **kw):
        self.calls.append(dict(kw, hook=name))


def _hooks(ns, ctx, world):
    ch = world.get("chair") or {"on": False, "chair": None, "moderate": True, "delegate": None, "raises": False}

    def chair_on():   # shim: the case's chair world (as slice 2), not the real rule
        return ch["on"]

    def _chair_state(db=None):   # shim: the case's chair world; `raises` plays "no app context"
        if ch.get("raises") == "value":   # any other error is NOT swallowed by `_pm_chair_unmod_id` (only RuntimeError is)
            raise ValueError("not an app-context error")
        if ch.get("raises"):
            raise RuntimeError("no app context")
        return {"chair": ch["chair"], "ticks": {"moderate": ch["moderate"]}, "delegate": ch["delegate"]}

    def _redo_bucket():   # shim: a plain dict (the real one is request- or thread-local); `_redo_collect` is the real one
        return ctx.bucket

    def _redo_withhold(db, act, p, actor_id):   # shim, NOT THE REAL RULE (see the header): pops the person's changes; the answer is scripted
        mine = ctx.bucket.get(act["id"], {})
        changes = mine.pop(p["id"], [])
        if not mine:
            ctx.bucket.pop(act["id"], None)
        ctx.log("_redo_withhold", person=p["id"], actor=actor_id, n=len(changes))
        return bool(ctx.script.get("withhold_true")) and bool(changes)

    def _rating_record_refresh(db, cycle_id, subject_ids, event, actor_id=None, commit=False, repin_axes=None):   # shim: records only
        ctx.log("_rating_record_refresh", cycle=cycle_id, sids=list(subject_ids), event=event, actor=actor_id, commit=commit)

    def _prerun_on_event(db, cycle_id, subject_ids, event):   # shim: records only
        ctx.log("_prerun_on_event", cycle=cycle_id, sids=list(subject_ids), event=event)

    def _req_cache():
        return ctx.cache

    def display_company(bg, company):   # shim
        return "D:%s" % company

    def _super_remark_now():   # shim: scripted
        return ctx.script.get("remark")

    for f in (chair_on, _chair_state, _redo_bucket, _redo_withhold, _rating_record_refresh, _prerun_on_event, _req_cache,
              display_company, _super_remark_now):
        ns[f.__name__] = f


def namespace(src, ctx, world, mutate=None):
    ns = {"json": json, "re": re, "math": math}
    for name in src["order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise SystemExit("mutation target not unique in %s: %r" % (name, mutate[1]))
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, "<%s>" % name, "exec"), ns)  # noqa: S102 -- OneHR's own definition, synthetic inputs
    _hooks(ns, ctx, world)
    return ns


def _insert(m, table, row):
    ks = list(row)
    m.execute("INSERT INTO %s (%s) VALUES (%s)" % (table, ",".join(ks), ",".join("?" * len(ks))), [row[k] for k in ks])


SEED_TABLES = (("cycles", "cycles"), ("users", "users"), ("user_employee_ids", "linked_ids"), ("pm_kpi_library", "library"), ("pm_bu_kpis", "bu"), ("pm_kpi_targets", "targets"),
               ("pm_kpi_target_approvers", "approvers"), ("pm_kpi_approvals", "approvals"), ("pm_kpi_results", "results"), ("pm_checkins", "checkins"),
               ("pm_kpi_set_aside", "set_aside"), ("result_releases", "result_releases"), ("leader_releases", "leader_releases"),
               ("pm_kpi_moderation_drafts", "drafts"), ("pm_kpi_nr", "nr"), ("pm_review_chat", "review_chat"), ("pm_manager_chat", "manager_chat"))
DUMP_TABLES = (("bu", "pm_bu_kpis"), ("targets", "pm_kpi_targets"), ("library", "pm_kpi_library"), ("activity", "activity_log"),
               ("approvers", "pm_kpi_target_approvers"), ("approvals", "pm_kpi_approvals"), ("results", "pm_kpi_results"), ("checkins", "pm_checkins"),
               ("drafts", "pm_kpi_moderation_drafts"), ("review_chat", "pm_review_chat"), ("manager_chat", "pm_manager_chat"),
               ("set_aside", "pm_kpi_set_aside"), ("nr", "pm_kpi_nr"))


def build(seed, direct):
    m = sqlite3.connect(":memory:")
    m.row_factory = sqlite3.Row
    m.executescript(SCHEMA)
    m.execute("PRAGMA foreign_keys=%s" % ("OFF" if direct else "ON"))
    for b in seed.get("bulk_users", []):   # n synthetic people: id from, employee_id "<pre>0000".., the unit / group given
        for j in range(b["n"]):
            _insert(m, "users", {"id": b["from"] + j, "username": "b%d" % (b["from"] + j), "full_name": b.get("names", {}).get(str(j), "N%04d" % j),
                                 "password_hash": "x", "role": "user", "employee_id": "%s%04d" % (b["pre"], j), "business_group": b["bg"],
                                 "company": b["co"], "department": "Dept", "job_grade": 15})
    for table, key in SEED_TABLES:
        for row in seed.get(key, []):
            _insert(m, table, dict(row))
    for b in seed.get("bulk_set_aside", []):   # n people each with a set-aside row (source given), ids from `from`
        for j in range(b["n"]):
            _insert(m, "pm_kpi_set_aside", {"cycle_id": b["cycle"], "subject_id": b["from"] + j, "lines_json": "[]", "n_lines": 0, "source": b["source"]})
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
    return {k: _fix_times(m.execute("SELECT * FROM %s ORDER BY id" % t).fetchall()) for k, t in DUMP_TABLES}


def _norm(x):
    return json.loads(json.dumps(x))


def _tag(x):
    """Strict-JSON form of a result: NaN / +-Infinity / -0.0 become {"$float": "NaN" | "Infinity" | "-Infinity" | "-0"} (a real dict never has that key)."""
    if isinstance(x, float):
        if x != x:
            return {"$float": "NaN"}
        if x in (math.inf, -math.inf):
            return {"$float": "Infinity" if x > 0 else "-Infinity"}
        if x == 0 and math.copysign(1.0, x) < 0:
            return {"$float": "-0"}
        return x
    if isinstance(x, dict):
        return {k: _tag(v) for k, v in x.items()}
    if isinstance(x, list):
        return [_tag(v) for v in x]
    return x


def _row(m, table, i):
    return m.execute("SELECT * FROM %s WHERE id=?" % table, (i,)).fetchone()


def _touched(spec):
    return None if spec is None else {int(k): v for k, v in spec.items()}


def _tj(t):
    return None if t is None else {str(a): b for a, b in sorted(t.items())}


def _call(ns, m, c, ctx):
    me = {"id": 1}
    k = c["kind"]
    if k == "apply":
        act = _row(m, "cycles", c["act"])
        s = _row(m, "pm_bu_kpis", c["setup"])
        people = [dict(_row(m, "users", u)) for u in c["people"]]
        t = _touched(c.get("touched"))
        try:
            n = ns["_bu_kpi_apply"](m, me, act, s, people, only=c.get("only"), remove=c.get("remove", False), locked_ok=c.get("locked_ok", False),
                                    touched=t, late=c.get("late", False))
        finally:
            ctx.final_touched = _tj(t)
        return n
    if k == "fill_carry":
        act = _row(m, "cycles", c["act"])
        s = _row(m, "pm_bu_kpis", c["setup"])
        return ns["_bu_fill_carry"](m, me, act, s, c["tids"])
    if k == "locked":
        return [ns["_bu_line_locked"](m, v) for v in c["tids"]]
    if k == "unit_fill":
        return [ns["_bu_line_unit_fill"](m, v) for v in c["tids"]]
    if k == "release":
        t = dict(_row(m, "pm_kpi_targets", c["tid"]))
        return ns["_bu_line_release"](m, me, t)
    if k == "back_to_mod":
        act = _row(m, "cycles", c["act"])
        changed = [(dict(_row(m, "users", u)), _row(m, "pm_kpi_targets", t)) for u, t in c["changed"]]
        out = dict(c.get("out") or {"remoderated": 0, "kept_moderated": 0})
        t = _touched(c.get("touched"))
        try:
            ns["_bu_kpi_back_to_moderation"](m, me, act, changed, out, touched=t, keep=c.get("keep", False))
        finally:
            ctx.final_touched = _tj(t)
        return out
    if k == "admin_insert":
        act = _row(m, "cycles", c["act"])
        p = dict(_row(m, "users", c["person"]))
        lib = c.get("lib")
        lib = {"id": lib} if lib is not None else None
        return ns["_admin_kpi_insert"](m, me, p, act, c["name"], dict(c["vals"]), c["mod"], lib, how=c.get("how", ""), bu_kpi_id=c.get("bu_kpi_id"),
                                       log=c.get("log", True), redo=c.get("redo", True), notify=c.get("notify", True))
    if k == "moderator":
        return ns["_pm_kpi_moderator"](m, dict(_row(m, "users", c["subject"])), c["mm_eid"], c["name"])
    if k == "meaning":
        return [list(ns["_bu_meaning"](a, b)) for a, b in c["pairs"]]
    if k == "num":
        return [ns["_bu_num"](v) for v in c["vals"]]
    if k == "released_many":
        return ns["setup_released_many"](m, c["ids"], c["cycle"], c["rel_kind"])
    if k == "set_aside":
        return sorted(ns["_confirmation_set_aside_ids"](m, c["cycle"], c["ids"]))
    if k == "notice":
        act = _row(m, "cycles", c["act"])
        ns["_bu_kpi_notice"](m, act, dict(_row(m, "users", c["person"])), c["names"], c["lifted"], c["approvers"])
        return None
    if k == "mchat_scope":
        return ns["_mchat_scope"](c["stage"])
    if k == "reopen_seed":   # a direct call with the approver / lines_only arguments the BU stages never pass (others of OneHR's callers do)
        r = ns["_reopen_pm_seed"](m, c["tids"], c.get("approver"), lines_only=c.get("lines_only", False))
        return {str(a): b for a, b in sorted(r.items())}
    if k == "eid_many":   # {ID as written (stripped): [user id, via a linked ID, the linked ID or None]}
        r = ns["_eid_resolve_many"](m, c["eids"])
        return {e: [row["id"], via, row["linked_eid"] if via else None] for e, (row, via) in r.items()}
    raise SystemExit("unknown kind %s" % k)


def run(src, c, mutate=None):
    ctx = Ctx(c.get("script"))
    world = c.get("world") or {}
    ns = namespace(src, ctx, world, mutate)
    m = build(c["seed"], bool(c.get("direct")))
    out = {}
    try:
        out["result"] = _norm(_call(ns, m, c, ctx))
        out["in_transaction"] = m.in_transaction
        m.commit()
    except Exception as e:  # a crash is a result too; the caller's transaction rolls back
        out["error"] = type(e).__name__
        out["in_transaction"] = m.in_transaction
        m.rollback()
    if hasattr(ctx, "final_touched"):
        out["final_touched"] = _norm(ctx.final_touched)
    out["db"] = dump(m)
    out["calls"] = _norm(ctx.calls)
    out["redo"] = _norm({str(a): {str(b): v for b, v in d.items()} for a, d in ctx.bucket.items()})
    return _tag(out)   # strict-JSON form: also makes NaN comparable (nan != nan)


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
    slice_a.require_python_pin("slice midyear 13c2b")
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_13c2b.py from OneHR's own code; never hand-edited. Strict JSON: non-finite floats are {\"$float\": ...} (see the oracle header).",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": _tag(res[c["id"]])} for c in cases["cases"]]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if old["results"] == doc["results"] and old["provenance"] == doc["provenance"]:
            print("slice midyear 13c2b fixture matches (%d cases)" % len(cases["cases"]))
            return 0
        print("slice midyear 13c2b fixture differs from a fresh derive")
        return 1
    os.makedirs(os.path.dirname(FIXTURE_PATH), exist_ok=True)
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1, allow_nan=False)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(cases["cases"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
