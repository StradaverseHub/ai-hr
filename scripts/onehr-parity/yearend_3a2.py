"""Year-End slice 3a-ii oracle: the Talent Box limits ENFORCEMENT (hard when on; super and chair exempt), OneHR cc994df2, run on
synthetic worlds. The fixture for packs/performance/onehr/yearend-tbox-enforce-model.ts and -service.ts.

Real OneHR definitions run (APP_DEFS): the unit and status maths (_tb_ratio_target ... tb_ratio_status, _tb_ratio_moves,
_tb_ratio_unit, tb_ratio_moves_words, tb_ratio_reason), the check (tb_ratio_check, tb_offline_ratio_words, _tb_ratio_entry,
tb_status_full, tb_status_full_words), the three refusals (tb_limit_lock_refusal, tb_ratio_bg_lock_refusal,
_tb_full_axis_refusal, tb_ratio_move_refusal), tb_unit_fn, _tb_follow_key, tb_unit_label, _tb_unit_curve_key, _tb_unit_key,
_talent_box_bu_label, talent_category, pm_curve_key_for_pct, curve_pass_ratio_words, is_admin / is_super, and the 3a-i settings defs they
read (tb_ratio_settings_for, _tb_ratio_scopes, tb_ratio_allowance, tb_rules_words ...).

Named SHIMS (the data layer, not OneHR rules; each is read from the case's `stubs`):
  calib_join(db,cid,bg,co)   joins "bg|co" -> {lead, members, curve_of}; keeps the real `not (cid and bg and company)` guard; counted
  pm_curve_for(db,pid,bg,co) pct "bg|co" -> {"key": real pm_curve_key_for_pct}
  pm_curve_for_scope(db,ctx) the key of the followed unit (join.curve_of if a member, else the lead), via the pm_curve_for shim
  curve_pass_for(db,tier,bg,unit)  passes "bg|unit" -> [rows]; [] outside CURVE_PASS_TIERS (buceo, bgceo) or without a bg
  _tb_bu_locks(db,pid,bg)    locks "pid|bg" -> [units]
  talent_box_rows(db,ctx)    the case's rows;  tb_counted_rows(db,ctx,rows,"ratio") drops rows flagged `uncounted`
  _talent_box_resolve(...)   stubs.resolve: a ctx, or "abort" (an HTTPException); the call is logged
  COMPANY_SHORT, display_bg, display_company, has_request_context (False), get_db, werkzeug.exceptions.HTTPException
Not run: _tb_follow_units, _gh_follow_units (slice 3b), the page, the Talent Box write route.

Case JSON: stubs {bg_names, co_names, short, joins, pct, passes, locks, resolve, ctx, rows: [{id, co, perf, pot, offline?, uncounted?}],
u}. Call args: {"$db":0} {"$scopes":0} {"$resolve":[bg,unit]} {"$ctx":0} {"$rows":0} {"$u":0} {"$lifted":0}. Pseudo-fn "_unit_of"
runs tb_unit_fn(ctx,tier) over rows. Result: {calls, lifted, log}; log = [calib_join calls, _talent_box_resolve calls].

Run:
  python3 scripts/onehr-parity/yearend_3a2.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import re
import sys
import math
import sqlite3
import types
from decimal import Decimal, InvalidOperation

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import slice_a  # noqa: E402
import yearend_2  # noqa: E402
import yearend_3a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-yearend-3a2.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "yearend-3a2-%s.json" % SHA)
build_db, Form, provenance = yearend_2.build_db, yearend_2.Form, yearend_2.provenance

APP_DEFS = yearend_3a.APP_DEFS + (   # the 3a-i settings defs
    "tb_unit_fn", "_tb_follow_key", "tb_unit_label", "_tb_unit_curve_key", "_tb_ratio_target", "tb_ratio_status", "_tb_ratio_moves",
    "_tb_ratio_unit", "tb_ratio_moves_words", "tb_ratio_reason", "tb_ratio_check", "tb_offline_ratio_words", "tb_status_full",
    "tb_status_full_words", "_tb_ratio_entry", "tb_limit_lock_refusal", "tb_ratio_bg_lock_refusal", "_tb_full_axis_refusal",
    "tb_ratio_move_refusal", "_tb_unit_key", "_talent_box_bu_label", "talent_category", "pm_curve_key_for_pct",
    "curve_pass_ratio_words", "is_admin", "is_super")
APP_CONSTANTS = yearend_3a.APP_CONSTANTS + ("TALENT_CATEGORY_ORDER", "TALENT_PIP", "TALENT_BOX_CATEGORIES", "PM_CURVE_LABELS", "TB_R1_FIT_SMALL")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


class _Abort(Exception):
    """The shim of werkzeug.exceptions.HTTPException."""


def namespace(src, case, db, mutate=None):
    st = case.get("stubs", {})
    log = {"join": [], "resolve": []}
    k = lambda *a: "|".join(str(x) for x in a)  # noqa: E731

    def calib_join(_db, cid, bg, company):
        log["join"].append([cid, bg, company])
        if not (cid and bg and company):
            return None
        j = st.get("joins", {}).get(k(bg, company))
        return dict(j) if j else None

    def pm_curve_for(_db, pid, bg, company):
        pct = st.get("pct", {}).get(k(bg, company)) if company else None
        return {"key": ns["pm_curve_key_for_pct"](pct)}

    def pm_curve_for_scope(_db, ctx):
        j = ctx["join"]
        follow = j.get("curve_of") if j.get("curve_of") in j["members"] else j["lead"]
        return pm_curve_for(_db, ctx["period"]["id"], ctx["business_group"], follow)

    def curve_pass_for(_db, tier, bg, unit, cycle_id=None):
        if tier not in ("buceo", "bgceo") or not bg:
            return []
        return [dict(p) for p in st.get("passes", {}).get(k(bg, unit), [])]

    def _talent_box_resolve(_db, u, tier, admin_view=False, bg=None):
        log["resolve"].append([tier, bool(admin_view), bg])
        r = st.get("resolve")
        if r == "abort":
            raise _Abort()
        return r

    ns = {"sqlite3": sqlite3, "json": json, "math": math, "re": re, "Decimal": Decimal, "InvalidOperation": InvalidOperation,
          "get_db": lambda: db, "has_request_context": lambda: False,
          "display_bg": lambda bg: (st.get("bg_names", {}).get(bg) or bg) if bg else bg,
          "display_company": lambda bg, co: (st.get("co_names", {}).get(k(bg, co)) or co) if co else co,
          "COMPANY_SHORT": dict(st.get("short", {})), "calib_join": calib_join, "pm_curve_for": pm_curve_for,
          "pm_curve_for_scope": pm_curve_for_scope, "curve_pass_for": curve_pass_for, "_talent_box_resolve": _talent_box_resolve,
          "_tb_bu_locks": lambda _db, pid, bg: list(st.get("locks", {}).get(k(pid, bg), []))}
    rows = [_row_of(ns, r) for r in st.get("rows", [])]
    ns["_ROWS"] = rows
    ns["talent_box_rows"] = lambda _db, ctx: rows
    ns["tb_counted_rows"] = lambda _db, ctx, rs, _w: [r for r in rs if not r.get("uncounted")]
    ns["_unit_of"] = lambda ctx, tier, rs: list(map(ns["tb_unit_fn"](ctx, tier), rs))
    for name in src["app_order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise ValueError("mutation %r must match once in %s" % (mutate[1], name))
            seg = seg.replace(mutate[1], mutate[2])
        exec(seg, ns)
    ns["_LOG"] = log
    return ns


def _row_of(ns, r):
    """A synthetic Talent Box row (talent_box_rows' shape): the category is the real talent_category of the two bands."""
    out = {"user": {"id": r["id"], "company": r.get("co")}, "perf_band": r.get("perf"), "pot_band": r.get("pot"), "category": None}
    for f in ("offline", "uncounted"):
        if r.get(f):
            out[f] = True
    return out


def _plain(v):
    if isinstance(v, (set, frozenset)):
        return sorted(_plain(x) if not isinstance(x, str) else x for x in v)
    if isinstance(v, dict):
        return {("|".join(k) if isinstance(k, tuple) else str(k)): _plain(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_plain(x) for x in v]
    return v


def _calls(ns, db, case):
    st = case.get("stubs", {})
    for r, spec in zip(ns["_ROWS"], st.get("rows", [])):   # the category: the real talent_category, set once the defs exist
        r["category"] = ns["talent_category"](spec.get("perf"), spec.get("pot"))
    lifted = []
    out = []
    for c in case["calls"]:
        def arg(a):
            if isinstance(a, dict) and len(a) == 1:
                kk = next(iter(a))
                if kk == "$db":
                    return db
                if kk == "$scopes":
                    return ns["_tb_ratio_scopes"](db)
                if kk == "$resolve":
                    return ns["tb_ratio_settings_for"](db, *a[kk])
                if kk == "$ctx":
                    return dict(st["ctx"])
                if kk == "$rows":
                    return ns["_ROWS"]
                if kk == "$u":
                    return dict(st["u"]) if st.get("u") is not None else None
                if kk == "$lifted":
                    return lifted
            return a
        args = [arg(a) for a in c.get("args", [])]
        kw = {k: arg(v) for k, v in c.get("kw", {}).items()}
        try:
            out.append({"ret": _plain(ns[c["fn"]](*args, **kw))})
        except (KeyError, TypeError, ValueError, ZeroDivisionError, AttributeError) as exc:
            out.append({"raised": type(exc).__name__})
    return {"calls": out, "lifted": _plain(lifted), "log": [ns["_LOG"]["join"], ns["_LOG"]["resolve"]]}


def run_case(src, case, mutate=None):
    db = build_db(case.get("world", {}))
    saved = {n: sys.modules.get(n) for n in ("werkzeug", "werkzeug.exceptions")}
    ex = types.ModuleType("werkzeug.exceptions")
    ex.HTTPException = _Abort
    wz = types.ModuleType("werkzeug")
    wz.exceptions = ex
    sys.modules["werkzeug"], sys.modules["werkzeug.exceptions"] = wz, ex
    try:
        ns = namespace(src, case, db, mutate)
        return _calls(ns, db, case)
    finally:
        for n, m in saved.items():
            if m is None:
                sys.modules.pop(n, None)
            else:
                sys.modules[n] = m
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


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))["cases"]
    res = derive(src, cases)
    doc = {"comment": "Generated by yearend_3a2.py from OneHR's own code; never hand-edited.",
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
