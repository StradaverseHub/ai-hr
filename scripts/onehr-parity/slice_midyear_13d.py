#!/usr/bin/env python3
"""Mid-Year slice 13d oracle: the KPI targets import's VIEWS (`_kti_view` and the helpers only it reads), run from OneHR's own code at cc994df2.

Real definitions exec'd: `_kti_view` (48269), `_kti_load` (48114), `_kti_changes_fp` (48134), `_kti_choice` (48143), `_kti_choice_label` (48151),
`_kti_new_plan` (48162), `_kti_undecided` (48187), `_kti_routing` (48195), `_kti_after` (48215), `_imp_fp` (47084), `_kti_target_sig` (47790),
`_kti_sig_id` (47795), `_kti_num` (47612), `kpi_unit_normalise` (141266), `_kpi_unit_key` (141218), the unit constants (141188-141254),
`_BU_SCALE_COLS` (54153) and `KTI_KIND` (47476). Nothing in the closure touches SQL: the view is pure over (meta, check, classification, quality,
matches).

SHIMS, "not the real rule": the staged-file store and the three owners of other slices, all typed hooks that RECORD their arguments and return what
the case scripts (so the oracle pins `_kti_load`'s and `_kti_view`'s own decisions, never theirs):
  `_imp_staged` (the kept upload: `{meta, data}` or None), `_read_records` (scripted, may raise), `_kti_check` (13b's check; returns `chk`),
  `_kti_classify` (13a), `_kti_quality` (13b), `_kti_bu_matches` (13a). Each records whether it received the objects the previous step returned
  (`is` identity, as booleans), and `me` / `period` ids.
Case kinds: `view` (the whole `_kti_view`), `load` (`_kti_load` alone), `fp` (`_kti_changes_fp`), `label`, `choice`, `plan`, `undecided`, `routing`,
`after`. A `direct: true` case feeds a shape the upstream slices never produce (a missing key, a wrong type): it checks the function's own guard.
`view` output is the page's data dict exactly as `_kti_view` returns it, round-tripped through JSON (tuples become lists); `after` is truncated to 30
by the view itself.
"""
import argparse
import ast
import hashlib
import json
import math
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-13d.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-13d-%s.json" % SHA)

APP_DEFS = ("_kti_view", "_kti_load", "_kti_changes_fp", "_kti_choice", "_kti_choice_label", "_kti_new_plan", "_kti_undecided", "_kti_routing",
            "_kti_after", "_imp_fp", "_kti_target_sig", "_kti_sig_id", "_kti_num", "kpi_unit_normalise", "_kpi_unit_key")
APP_CONSTANTS = ("KTI_KIND", "KPI_UNIT_MAX", "KPI_UNIT_SCALES", "KPI_UNIT_GROUPS", "KPI_UNITS", "KPI_UNIT_ALIASES", "_KPI_UNIT_RULES", "_BU_SCALE_COLS")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


class Ctx:
    def __init__(self, script):
        self.script = script or {}
        self.calls = []

    def log(self, name, **kw):
        self.calls.append(dict(kw, hook=name))


def _hooks(ns, ctx):
    s = ctx.script
    seen = {}

    def _imp_staged(kind, me, token):   # shim: the kept upload (meta, data) or None
        ctx.log("_imp_staged", kind=kind, me=me["id"] if isinstance(me, dict) else me, token=token)
        st = s.get("staged")
        return None if st is None else (json.loads(json.dumps(st["meta"])), st.get("data", "bytes"))

    def _read_records(filename, data):   # shim: scripted, may raise
        ctx.log("_read_records", filename=filename, data=data)
        if s.get("read_raises"):
            raise ValueError("unreadable")
        seen["records"] = ["record"]
        return seen["records"]

    def _kti_check(db, me, period, records):   # shim: 13b's check, scripted
        ctx.log("_kti_check", me=me["id"], period=period["id"], records_is_read=records is seen.get("records"))
        seen["chk"] = json.loads(json.dumps(s["chk"]))
        return seen["chk"]

    def _kti_classify(db, period, chk):   # shim: 13a, scripted
        ctx.log("_kti_classify", period=period["id"], chk_is_checked=chk is seen.get("chk"))
        seen["cls"] = _cls(s["cls"])
        return seen["cls"]

    def _kti_quality(db, period, chk, cls):   # shim: 13b, scripted
        ctx.log("_kti_quality", period=period["id"], chk_is_checked=chk is seen.get("chk"), cls_is_classified=cls is seen.get("cls"))
        return json.loads(json.dumps(s["q"]))

    def _kti_bu_matches(db, period, chk, cls, me=None):   # shim: 13a, scripted
        ctx.log("_kti_bu_matches", period=period["id"], chk_is_checked=chk is seen.get("chk"), cls_is_classified=cls is seen.get("cls"),
                me=me["id"] if isinstance(me, dict) else me)
        return json.loads(json.dumps(s["m"]))

    for f in (_imp_staged, _read_records, _kti_check, _kti_classify, _kti_quality, _kti_bu_matches):
        ns[f.__name__] = f


def namespace(src, ctx, mutate=None):
    ns = {"json": json, "re": re, "math": math, "hashlib": hashlib}
    for name in src["order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise SystemExit("mutation target not unique in %s: %r" % (name, mutate[1]))
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, "<%s>" % name, "exec"), ns)  # noqa: S102 -- OneHR's own definition, synthetic inputs
    _hooks(ns, ctx)
    return ns


def _norm(x):
    return json.loads(json.dumps(x))


def _j(x):
    return json.loads(json.dumps(x))


def _cls(x):   # `current` is keyed by the subject's INTEGER id in OneHR (JSON stores the key as text): turn it back
    x = _j(x)
    x["current"] = {int(k): v for k, v in x["current"].items()}
    return x


def run(src, c, mutate=None):
    ctx = Ctx(c.get("script"))
    ns = namespace(src, ctx, mutate)
    kind = c["kind"]
    out = {}
    try:
        if kind == "view":
            res = ns["_kti_view"](None, {"id": 1}, c.get("period"), c.get("token", "tok"), c.get("step"))
        elif kind == "load":
            res = ns["_kti_load"](None, {"id": 1}, c.get("period"), c.get("token", "tok"))
            res = None if res is None else list(res)
        elif kind == "fp":
            res = ns["_kti_changes_fp"](_j(c["chk"]), _j(c["m"]))
        elif kind == "label":
            res = [ns["_kti_choice_label"](_j(i), _j(ch)) for i, ch in c["pairs"]]
        elif kind == "choice":
            res = [ns["_kti_choice"](_j(i), v) for i, v in c["pairs"]]
        elif kind == "plan":
            res = ns["_kti_new_plan"](_j(c["m"]), c.get("decisions"))
        elif kind == "undecided":
            res = ns["_kti_undecided"](_j(c["m"]), c.get("decisions"))
        elif kind == "routing":
            res = ns["_kti_routing"](_j(c["chk"]))
        elif kind == "after":
            res = ns["_kti_after"](_j(c["chk"]), _cls(c["cls"]), _j(c["m"]), c.get("decisions"))
        else:
            raise SystemExit("unknown kind %r" % kind)
        out["result"] = _norm(res)
    except Exception as e:  # a crash is a result too: the port must refuse the same inputs
        out["error"] = type(e).__name__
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
    slice_a.require_python_pin("slice midyear 13d")
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_13d.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if old["results"] == doc["results"] and old["provenance"] == doc["provenance"]:
            print("slice midyear 13d fixture matches (%d cases)" % len(cases["cases"]))
            return 0
        print("slice midyear 13d fixture differs from a fresh derive")
        return 1
    os.makedirs(os.path.dirname(FIXTURE_PATH), exist_ok=True)
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(cases["cases"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
