#!/usr/bin/env python3
"""Mid-Year slice 13a oracle: the KPI targets import's classify step, run from OneHR's own code (cc994df2), never hand-written.

Real definitions exec'd: `_kti_in`, `_kti_classify`, `_kti_ctx`, `_kti_units`, `_kti_info`, `_kti_row_options`, `_kti_bu_matches` and the
pure helpers they call (slice 8's `_kti_num` .. `_kti_sig_id`, `_kpi_key`, `_bu_root`, `kpi_line_base`). Their SQL runs on an in-memory
SQLite built from each case's rows (pm_kpi_targets, pm_kpi_approvals, pm_kpi_target_approvers, users, pm_kpi_nr, pm_bu_kpis,
pm_kpi_aliases, pm_kpi_library, org_units), so every WHERE / ORDER BY the port's hooks must honour is OneHR's own.

Named shims (each fed from the case's world `w`): display_company (w.display "bg|co" -> name, else the company), pm_bu_level_names
(w.buNames[<person id>]), _bu_kpi_state (w.state), _bu_add_cycle_refusal (w.cycleWhy), _bu_kpi_weight (w.weights[<setup id>], else the
setup's weight), _bu_kpi_covers (setup id not in w.notCovers), _bu_line_locked (w.locked), _bu_guest_refusal (w.guest[<setup id>]),
kpi_unit_normalise (a SHIM, tidy, "RM(Mil)" -> "RM (mil)": NOT OneHR's real rule, which part 2 must port itself), KPI_FOCUS_SEP.
Schema CHECKs and defaults are OneHR's own (users.role user/admin, method more/less, carriers, weight_mode, NOT NULLs). display_company falls back to
OneHR's real proper_name, as the app does. The writers' own rules (`_bu_*`) are slices 13c; their arguments are
RECORDED (`calls`) so the port is held to passing the same ones. Case kinds: classify, matches, in.
"""
import argparse
import json
import os
import re
import sqlite3
import sys
import hashlib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-13a.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-13a-%s.json" % SHA)

APP_DEFS = ("_kti_in", "_kti_classify", "_kti_ctx", "_kti_units", "_kti_info", "_kti_row_options", "_kti_bu_matches",
            "_kti_num", "_kti_scale_text", "_kti_same_scale", "_kti_names", "_kti_qualifier", "_kti_unit_terms", "_kti_named_in",
            "_kti_pick_setup", "_kti_lib_row", "_kti_target_sig", "_kti_sig_id", "_kpi_key", "_bu_root", "kpi_line_base", "proper_name")
APP_CONSTANTS = ("_BU_SCALE_COLS", "_KTI_BU_WHY", "_KTI_WORD", "_KTI_FIELDS",
                 "PROPER_KEEP_UPPER", "PROPER_SMALL", "PROPER_ROMAN", "_PROPER_SPLIT")

SCALE = ("rate1", "rate2", "rate3", "rate4", "rate5", "threshold", "target", "multiple", "excellence")
SCHEMA = """
CREATE TABLE pm_kpi_targets (id INTEGER PRIMARY KEY, cycle_id INTEGER, subject_id INTEGER, kpi_name TEXT, bu_kpi_id INTEGER,
  weightage REAL NOT NULL, method TEXT CHECK (method IN ('more','less')), unit TEXT, category TEXT, description TEXT, focus TEXT, rate1, rate2, rate3, rate4, rate5,
  threshold, target, multiple, excellence);
CREATE TABLE pm_kpi_approvals (id INTEGER PRIMARY KEY, kpi_target_id INTEGER);
CREATE TABLE pm_kpi_target_approvers (id INTEGER PRIMARY KEY, kpi_target_id INTEGER, approver_id INTEGER, seq INTEGER);
CREATE TABLE users (id INTEGER PRIMARY KEY, full_name TEXT, manager_id INTEGER, business_group TEXT, company TEXT, left_at TEXT,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')));
CREATE TABLE pm_kpi_nr (id INTEGER PRIMARY KEY, cycle_id INTEGER, subject_id INTEGER, undone_at TEXT);
CREATE TABLE pm_bu_kpis (id INTEGER PRIMARY KEY, cycle_id INTEGER, business_group TEXT, company TEXT NOT NULL, kpi_name TEXT,
  carriers TEXT NOT NULL DEFAULT 'everyone' CHECK (carriers IN ('everyone','departments','grade','pick','holders')),
  weight_mode TEXT NOT NULL DEFAULT 'one' CHECK (weight_mode IN ('one','grade','own')), weight REAL,
  method TEXT CHECK (method IN ('more','less')), unit TEXT, rate1, rate2, rate3, rate4, rate5, threshold, target, multiple, excellence);
CREATE TABLE pm_kpi_aliases (id INTEGER PRIMARY KEY, business_group TEXT, alias_key TEXT, into_name TEXT);
CREATE TABLE pm_kpi_library (id INTEGER PRIMARY KEY, business_group TEXT, company TEXT NOT NULL DEFAULT '*', kpi_name TEXT, bu_level INTEGER, active INTEGER);
CREATE TABLE org_units (id INTEGER PRIMARY KEY, business_group TEXT, company TEXT NOT NULL DEFAULT '');
"""
COLS = {
    "pm_kpi_targets": ("id", "cycle_id", "subject_id", "kpi_name", "bu_kpi_id", "weightage", "method", "unit", "category", "description",
                       "focus") + SCALE,
    "pm_kpi_approvals": ("id", "kpi_target_id"), "pm_kpi_target_approvers": ("id", "kpi_target_id", "approver_id", "seq"),
    "users": ("id", "full_name", "manager_id", "business_group", "company", "left_at", "role"),
    "pm_kpi_nr": ("id", "cycle_id", "subject_id", "undone_at"),
    "pm_bu_kpis": ("id", "cycle_id", "business_group", "company", "kpi_name", "carriers", "weight_mode", "weight", "method", "unit") + SCALE[:5]
    + SCALE[5:],
    "pm_kpi_aliases": ("id", "business_group", "alias_key", "into_name"),
    "pm_kpi_library": ("id", "business_group", "company", "kpi_name", "bu_level", "active"),
    "org_units": ("id", "business_group", "company"),
}
# world key -> table
TABLES = (("targets", "pm_kpi_targets"), ("approvals", "pm_kpi_approvals"), ("chain", "pm_kpi_target_approvers"), ("users", "users"),
          ("nr", "pm_kpi_nr"), ("bu", "pm_bu_kpis"), ("aliases", "pm_kpi_aliases"), ("library", "pm_kpi_library"), ("orgUnits", "org_units"))


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


class Db:
    """sqlite3 with every statement recorded (sql shape only), so a chunking case can see the batches."""

    def __init__(self, w):
        self.m = sqlite3.connect(":memory:")
        self.m.row_factory = sqlite3.Row
        self.m.executescript(SCHEMA)
        for key, table in TABLES:
            cols = COLS[table]
            for i, r in enumerate(w.get(key, [])):
                row = dict(r)
                if "id" in cols and "id" not in row:
                    row["id"] = i + 1
                ks = [k for k in cols if k in row]
                self.m.execute("INSERT INTO %s (%s) VALUES (%s)" % (table, ",".join(ks), ",".join("?" * len(ks))), [row[k] for k in ks])
        self.sizes = []

    def execute(self, sql, params=()):
        if "IN (" in sql:
            self.sizes.append(len(params))
        return self.m.execute(sql, params)


def unit_norm(raw):
    s = " ".join(str(raw or "").split())
    if not s:
        return None
    return "RM (mil)" if s.lower().replace(" ", "") == "rm(mil)" else s[:40]


def namespace(src, c, calls, mutate=None):
    w = c.get("w") or {}
    me = {"id": c.get("meId", 1)} if c.get("me") else None

    def display(bg, co):
        if not co:
            return co
        return (w.get("display") or {}).get("%s|%s" % (bg, co)) or ns["proper_name"](co)

    def bu_state(db, act):
        st = w.get("state", [True, None])
        return st[0], st[1]

    def cycle_refusal(db, me_, act, srow):
        calls.append(["cycleRefusal", me_["id"], srow, act["id"]])
        return w.get("cycleWhy") or ""

    def weight(s, person, line=None):
        calls.append(["weight", s["id"], person["id"], line])
        ws = w.get("weights") or {}
        return ws[str(s["id"])] if str(s["id"]) in ws else s["weight"]

    def covers(s, person):
        calls.append(["covers", s["id"], person["id"]])
        return s["id"] not in (w.get("notCovers") or [])

    def locked(db, tid):
        calls.append(["locked", tid])
        return tid in (w.get("locked") or [])

    def guest(db, me_, act, x, person, weight_=None, held=None, total=None, adopt=None):
        calls.append(["guest", me_["id"], x["id"], person["id"], weight_, sorted(held), total])
        return (w.get("guest") or {}).get(str(x["id"]), "")

    def bu_names(db, person):
        calls.append(["buNames", person["id"]])
        return set((w.get("buNames") or {}).get(str(person["id"]), []))

    ns = {"re": re, "json": json, "hashlib": hashlib, "display_company": display, "_bu_kpi_state": bu_state,
          "_bu_add_cycle_refusal": cycle_refusal, "_bu_kpi_weight": weight, "_bu_kpi_covers": covers, "_bu_line_locked": locked,
          "_bu_guest_refusal": guest, "pm_bu_level_names": bu_names, "kpi_unit_normalise": unit_norm, "KPI_FOCUS_SEP": " · "}
    for name in src["order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise SystemExit("mutation target not unique in %s: %r" % (name, mutate[1]))
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, "<%s>" % name, "exec"), ns)  # noqa: S102 -- OneHR's own definition, synthetic inputs
    return ns, me


def _jsonable(v):
    if isinstance(v, sqlite3.Row):
        return {k: v[k] for k in v.keys()}
    if isinstance(v, (set, frozenset)):
        return sorted(v, key=str)
    if isinstance(v, tuple):
        return list(v)
    raise TypeError(repr(v))


def _norm(x):
    return json.loads(json.dumps(x, default=_jsonable))


def _valid(rows):
    return [{k: r.get(k) for k in ("row", "eid", "kpi_name", "existing_id", "skip", "changes")} for r in rows]


def run(ns, me, c, calls, db):
    period = {"id": c.get("cycle", 5)}
    rows = [dict(r) for r in (c.get("w") or {}).get("valid", [])]
    chk = {"valid": rows}
    cls = ns["_kti_classify"](db, period, chk)
    out = {"valid": _valid(rows), "current": cls["current"], "queries": list(db.sizes)}
    if c["kind"] == "matches":
        out["m"] = ns["_kti_bu_matches"](db, period, chk, cls, me)
        out["valid"] = _valid(rows)
        out["calls"] = calls
    return _norm(out)


def derive(src, cases, mutate=None):
    out = {}
    for c in cases["cases"]:
        calls = []
        ns, me = namespace(src, c, calls, mutate)
        if c["kind"] == "in":
            n = c["n"]
            recorded = []

            class _D:
                def execute(self, sql, params):
                    recorded.append([sql.count("?"), len(params), list(params)[:1], list(params)[-1:]])

                    class _R:
                        def fetchall(_s):
                            return [(p,) for p in params]
                    return _R()
            got = ns["_kti_in"](_D(), "SELECT x WHERE id IN (%s)", range(n))
            out[c["id"]] = {"batches": recorded, "rows": len(got)}
            continue
        db = Db(c.get("w") or {})
        out[c["id"]] = run(ns, me, c, calls, db)
    return out


def provenance(src):
    return {"onehrCommit": SHA, "python": "%d.%d" % slice_a.PIN_PYTHON, "fileSha256": src["fileSha256"],
            "definitions": {"%s@%s" % (n, SHA): {"file": "app.py", "line": src["app"][n][0],
                                                 "sourceSha256": slice_a.sha256(src["app"][n][1])} for n in src["order"]}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    slice_a.require_python_pin("slice midyear 13a")
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_13a.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if old["results"] == doc["results"] and old["provenance"] == doc["provenance"]:
            print("slice midyear 13a fixture matches (%d cases)" % len(cases["cases"]))
            return 0
        print("slice midyear 13a fixture differs from a fresh derive")
        return 1
    os.makedirs(os.path.dirname(FIXTURE_PATH), exist_ok=True)
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(cases["cases"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
