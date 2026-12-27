"""Year-End slice 3b-1 oracle: Talent Box Round 2 state and gates. OneHR's own Round 2 (the actual PAT's second look at a BG
CEO's locked unit) state, unit group, release hold, the move gate, the BG CEO lock refusals, the lock-by day, the actor and the
Round 1 Group People move rules, cc994df2, run on synthetic worlds. The fixture for
packs/performance/onehr/yearend-tbox-round2-model.ts and -service.ts.

Real OneHR definitions run: every def named in APP_DEFS below. Shimmed (from the case's stubs): get_db, _req_cache (a fresh dict
a call), has_request_context (True: _talent_box_bu_label takes its real join path), active_cycle_id (stubs.active_cycle),
active_pm_period (stubs.no_period), org_map (stubs.org_map), _talent_box_resolve (stubs.resolve: "ok" returns the case's ctx,
"abort" raises HTTPException), _super_remark_now (stubs.super_remark), _now_myt (stubs.now, a MYT wall-clock; _utc_now and
_today_myt are the real defs over it), display_bg / display_company (stubs.bg_names, stubs.co_names "bg|company"; identity
otherwise), COMPANY_SHORT (stubs.company_short). werkzeug is not installed here: a fake werkzeug.exceptions.HTTPException stands in.

One case kind, "calls": a list of calls run in order against one world (tables, see SCHEMA), each {fn, args, kw}; the result is the
list of returns (tuples as lists, rows as objects). An argument may be {"$db": 0} (the connection), {"$ctx": 0} (the case's ctx),
{"$user": id} (a users row), {"$round": id} (a tb_rounds row). An exception of a listed type is recorded as {"raised": Type}.
Not ported (not run): _tb_r2_curve_dict and _tb_r2_as_round1 (the card builders: slice 3b-3), _tb_round_seated, the writers (3b-2).

Run:
  python3 scripts/onehr-parity/yearend_3b1.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import sys
import sqlite3
import types
from datetime import date, datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import slice_a  # noqa: E402
import yearend_2  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-yearend-3b1.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "yearend-3b1-%s.json" % SHA)
PERIOD_ID, CYCLE_ID = yearend_2.PERIOD_ID, yearend_2.CYCLE_ID

APP_DEFS = (
    "_parse_when", "_myt", "_late_when", "_late_disp", "_utc_now", "_today_myt", "is_admin", "is_super", "is_bgceo_of",
    "calib_join", "_join_label", "_tb_unit_key", "_tb_unit_members", "_tb_bu_locks", "_talent_box_bu_label",
    "_tb_round_row", "_tb_round_state", "_tb_round_unit_open", "_tb_round_open_units", "_tb_round_remark_of",
    "_tb_round_group", "_tb_round_rows_of", "_tb_round_label", "_tb_round_ctx", "_tb_round_locked", "_tb_round_released",
    "_tb_round_release_hold", "_tb_round_open_note", "_tb_r1_super_move_refusal", "_tb_r1_gp_take", "_tb_round_move_gate",
    "_tb_round_bgceo_lock_refusal", "_tb_round_whole_lock_refusal", "_tb_round_due_on", "_tb_round_actor",
    "_tb_r2_when", "_tb_r2_on", "_tb_r2_cell_key", "_tb_r2_moves_since_round1")
APP_CONSTANTS = (
    "TB_ROUND_KIND", "TB_ROUND_MODES", "TB_ROUND_WORKING_DAYS", "TB_R2_RANK", "TB_R2_POT_RANK", "TALENT_PERF_GROUPS",
    "TALENT_PERF_GROUP_ORDER", "TALENT_PERF_GROUP_OF")

EXTRA_SCHEMA = """
CREATE TABLE tb_rounds (id INTEGER PRIMARY KEY, period_id INTEGER, cycle_id INTEGER, business_group TEXT, company TEXT,
  forecast_pct REAL, actual_pct REAL, curve_before TEXT, curve_after TEXT, r1_taken_at TEXT, actual_set_at TEXT,
  actual_set_by INTEGER, actual_remark TEXT, mode TEXT, opened_at TEXT, opened_by INTEGER, remark TEXT, due_at TEXT,
  cleared_bg_lock INTEGER DEFAULT 0, emailed_at TEXT, reminded_at TEXT, locked_at TEXT, locked_by INTEGER,
  UNIQUE (period_id, business_group, company));
CREATE TABLE tb_round1_marks (round_id INTEGER, subject_id INTEGER, perf_band TEXT, pot_band TEXT, category TEXT,
  PRIMARY KEY (round_id, subject_id));
CREATE TABLE calib_unit_joins (cycle_id INTEGER, business_group TEXT, company TEXT, lead TEXT, curve_of TEXT);
CREATE TABLE talent_box_bu_locks (id INTEGER PRIMARY KEY AUTOINCREMENT, period_id INTEGER NOT NULL, cycle_id INTEGER,
  business_group TEXT NOT NULL, company TEXT NOT NULL, locked_at TEXT NOT NULL DEFAULT (datetime('now')), locked_by INTEGER);
CREATE TABLE result_releases (subject_id INTEGER, cycle_id INTEGER);
CREATE TABLE talent_releases (subject_id INTEGER, cycle_id INTEGER);
"""
EXTRA_TABLES = ("tb_rounds", "tb_round1_marks", "calib_unit_joins", "talent_box_bu_locks", "result_releases",
                "talent_releases")
DEFAULT_NOW = "2026-12-10 12:00:00"   # MYT wall-clock; the stored times are UTC (8 hours behind)


class FakeHTTPException(Exception):
    pass


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def build_db(world):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(yearend_2.SCHEMA)
    db.executescript(EXTRA_SCHEMA)
    for t in tuple(yearend_2.TABLES) + EXTRA_TABLES:
        for row in world.get(t, []):
            cols = sorted(row)
            db.execute("INSERT INTO %s(%s) VALUES (%s)" % (t, ",".join(cols), ",".join("?" * len(cols))),
                       [row[c] for c in cols])
    db.commit()
    return db


def namespace(src, case, db, mutate=None):
    st = case.get("stubs", {})
    now = datetime.strptime(st.get("now", DEFAULT_NOW), "%Y-%m-%d %H:%M:%S")
    fake = types.ModuleType("werkzeug")
    fake_exc = types.ModuleType("werkzeug.exceptions")
    fake_exc.HTTPException = FakeHTTPException
    fake.exceptions = fake_exc
    sys.modules["werkzeug"], sys.modules["werkzeug.exceptions"] = fake, fake_exc

    def resolve(_db, _u, tier, admin_view=False, **kw):
        if st.get("resolve", "ok") == "abort":
            raise FakeHTTPException()
        return case["ctx"]

    def period(_db=None):
        return None if st.get("no_period") else {"id": PERIOD_ID}

    ns = {"sqlite3": sqlite3, "json": json, "date": date, "datetime": datetime, "timedelta": timedelta,
          "get_db": lambda: db, "_req_cache": lambda: {}, "has_request_context": lambda: True,
          "active_cycle_id": lambda _db=None: st.get("active_cycle", CYCLE_ID), "active_pm_period": period,
          "org_map": lambda _db, active_only=True: st.get("org_map", {}), "_talent_box_resolve": resolve,
          "_super_remark_now": lambda: st.get("super_remark"), "_now_myt": lambda: now,
          "COMPANY_SHORT": dict(st.get("company_short", {})),
          "display_bg": lambda bg: (st.get("bg_names", {}).get(bg) or bg) if bg else bg,
          "display_company": lambda bg, co: (st.get("co_names", {}).get("%s|%s" % (bg, co)) or co) if co else co}
    for name in src["app_order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise ValueError("mutation %r must match once in %s" % (mutate[1], name))
            seg = seg.replace(mutate[1], mutate[2])
        exec(seg, ns)
    return ns


def _plain(v):
    if isinstance(v, sqlite3.Row):
        return {k: _plain(v[k]) for k in v.keys()}
    if isinstance(v, (set, frozenset)):
        return sorted(_plain(x) if not isinstance(x, str) else x for x in v)
    if isinstance(v, dict):
        return {("|".join(k) if isinstance(k, tuple) else str(k)): _plain(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_plain(x) for x in v]
    if isinstance(v, date):
        return v.isoformat()
    return v


def _calls(ns, db, case):
    out = []
    for c in case["calls"]:
        def arg(a):
            if isinstance(a, dict) and len(a) == 1:
                k = next(iter(a))
                if k == "$db":
                    return db
                if k == "$ctx":
                    return json.loads(json.dumps(case["ctx"]))
                if k == "$user":
                    return yearend_2.user(db, a[k])
                if k == "$round":
                    return db.execute("SELECT * FROM tb_rounds WHERE id=?", (a[k],)).fetchone()
                if k == "$date":
                    return date.fromisoformat(a[k])
            # a private copy: _tb_r2_moves_since_round1 rewrites its payload in place, and the mutant runs reuse the same case
            return json.loads(json.dumps(a))
        args = [arg(a) for a in c.get("args", [])]
        if c["fn"] == "_tb_r2_moves_since_round1":
            args[1] = {int(k): v for k, v in args[1].items()}   # marks are keyed by person id
        kw = {k: arg(v) for k, v in c.get("kw", {}).items()}
        try:
            res = {"ret": _plain(ns[c["fn"]](*args, **kw))}
            if c["fn"] == "_tb_r2_moves_since_round1":
                # OneHR's helper returns None and rewrites the payload in place:
                # the payload after the call is the result worth pinning.
                res["after"] = _plain(args[0])
        except (KeyError, TypeError, ValueError, ZeroDivisionError, AttributeError) as exc:
            res = {"raised": type(exc).__name__}
        out.append(res)
    return {"calls": out}


KINDS = {"calls": _calls}


def run_case(src, case, mutate=None):
    db = build_db(case.get("world", {}))
    try:
        ns = namespace(src, case, db, mutate)
        return KINDS[case.get("kind", "calls")](ns, db, case)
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
    slice_a.require_python_pin("yearend 3b-1")
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))["cases"]
    res = derive(src, cases)
    doc = {"comment": "Generated by yearend_3b1.py from OneHR's own code; never hand-edited.",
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
