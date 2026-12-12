#!/usr/bin/env python3
"""Mid-Year slice 13b oracle: the KPI targets import's quality step, run from OneHR's own code (cc994df2), never hand-written.

Real definitions exec'd: `_kti_quality`, `_imp_fp`, `_kpi_key` and the constant `_KTI_LOOK`. The two SQL reads (pm_kpi_library
WHERE active=1, pm_kpi_aliases) run on an in-memory SQLite built from each case's rows. The tables carry OneHR's NOT NULLs on the columns the case rows set
(pm_kpi_library business_group / company / kpi_name / active; pm_kpi_aliases every column, the unset ones filled with fixed values), so a case
that stores a row the real table refuses cannot be built. A case marked `direct: true` is a direct-call case: an input shape the real tables or
`_kti_check` never produce (NULL active / name / weight, a first row whose eid differs, a zero weight...), run on a loose copy of the schema
that skips those constraints; it proves the function's own guard, not real data.

A case gives `chk` (errors, valid, linked, not_part, rows: the shapes `_kti_check` returns, synthetic) and `current`
(the classification's per-person current lines, a list of [subject id, KPI name, weightage]); the output is the whole
`_kti_quality` result, fingerprint included. Case kind: quality.
"""
import argparse
import hashlib
import json
import os
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-13b.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-13b-%s.json" % SHA)

APP_DEFS = ("_kti_quality", "_imp_fp", "_kpi_key")
APP_CONSTANTS = ("_KTI_LOOK",)

SCHEMA = """
CREATE TABLE pm_kpi_aliases (id INTEGER PRIMARY KEY, business_group TEXT NOT NULL, alias_key TEXT NOT NULL, alias_name TEXT NOT NULL,
  into_key TEXT NOT NULL, into_name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('scope','variant','dupe')), qualifier TEXT);
CREATE TABLE pm_kpi_library (id INTEGER PRIMARY KEY, business_group TEXT NOT NULL, company TEXT NOT NULL DEFAULT '*', kpi_name TEXT NOT NULL,
  bu_level INTEGER, active INTEGER NOT NULL DEFAULT 1);
"""
LOOSE_SCHEMA = """
CREATE TABLE pm_kpi_aliases (id INTEGER PRIMARY KEY, business_group TEXT, alias_key TEXT, alias_name TEXT, into_key TEXT, into_name TEXT, kind TEXT);
CREATE TABLE pm_kpi_library (id INTEGER PRIMARY KEY, business_group TEXT, company TEXT, kpi_name TEXT, bu_level INTEGER, active INTEGER);
"""
ALIAS_FILL = {"alias_name": "x", "into_key": "x", "kind": "scope"}
COLS = {"pm_kpi_aliases": ("id", "business_group", "alias_key", "alias_name", "into_key", "into_name", "kind"),
        "pm_kpi_library": ("id", "business_group", "company", "kpi_name", "bu_level", "active")}
TABLES = (("aliases", "pm_kpi_aliases"), ("library", "pm_kpi_library"))


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


class Db:
    def __init__(self, w, direct=False):
        self.m = sqlite3.connect(":memory:")
        self.m.row_factory = sqlite3.Row
        self.m.executescript(LOOSE_SCHEMA if direct else SCHEMA)
        for key, table in TABLES:
            cols = COLS[table]
            for i, r in enumerate(w.get(key, [])):
                row = dict(r)
                row.setdefault("id", i + 1)
                if table == "pm_kpi_aliases":
                    for k2, v2 in ALIAS_FILL.items():
                        row.setdefault(k2, v2)
                ks = [k for k in cols if k in row]
                self.m.execute("INSERT INTO %s (%s) VALUES (%s)" % (table, ",".join(ks), ",".join("?" * len(ks))), [row[k] for k in ks])

    def execute(self, sql, params=()):
        return self.m.execute(sql, params)


def namespace(src, mutate=None):
    ns = {"hashlib": hashlib, "json": json}
    for name in src["order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise SystemExit("mutation target not unique in %s: %r" % (name, mutate[1]))
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, "<%s>" % name, "exec"), ns)  # noqa: S102 -- OneHR's own definition, synthetic inputs
    return ns


def _norm(x):
    return json.loads(json.dumps(x, default=lambda v: sorted(v, key=str) if isinstance(v, (set, frozenset)) else list(v)))


def run(ns, c):
    chk = {k: [dict(x) for x in v] if isinstance(v, list) else v for k, v in c["chk"].items()}
    cls = {"current": {}}
    for sid, name, wt in c.get("current", []):
        cls["current"].setdefault(sid, {})[name] = {"weightage": wt}
    try:
        out = ns["_kti_quality"](Db(c.get("w") or {}, bool(c.get("direct"))), {"id": 5}, chk, cls)
    except Exception as e:  # a crash is a result too: the port must refuse the same inputs
        return {"error": type(e).__name__}
    return _norm(out)


def derive(src, cases, mutate=None):
    ns = namespace(src, mutate)
    return {c["id"]: run(ns, c) for c in cases["cases"]}


def provenance(src):
    return {"onehrCommit": SHA, "python": "%d.%d" % slice_a.PIN_PYTHON, "fileSha256": src["fileSha256"],
            "definitions": {"%s@%s" % (n, SHA): {"file": "app.py", "line": src["app"][n][0],
                                                 "sourceSha256": slice_a.sha256(src["app"][n][1])} for n in src["order"]}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    slice_a.require_python_pin("slice midyear 13b")
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_13b.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if old["results"] == doc["results"] and old["provenance"] == doc["provenance"]:
            print("slice midyear 13b fixture matches (%d cases)" % len(cases["cases"]))
            return 0
        print("slice midyear 13b fixture differs from a fresh derive")
        return 1
    os.makedirs(os.path.dirname(FIXTURE_PATH), exist_ok=True)
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(cases["cases"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
