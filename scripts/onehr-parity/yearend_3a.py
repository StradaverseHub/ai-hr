"""Year-End slice 3a oracle: the Talent Box limits. OneHR's own settings (the ratio scopes, the allowance table, the parse and the
audit words of the card's POST) and its enforcement (the ratio check, the full-status rule and the three refusals), cc994df2,
run on synthetic worlds. The fixture for packs/performance/onehr/yearend-tbox-limits-model.ts and -service.ts.

Real OneHR definitions run: every def named in APP_DEFS below (the settings: from _tb_allow_of to _tb_limits_changes and
talent_move_allowance). Only display_bg / display_company are shimmed (stubs.bg_names, stubs.co_names "bg|company"; identity otherwise).

One case kind, "calls": a list of calls run in order against one world (app_settings rows), each {fn, args, kw}; the result is the
list of returns (tuples as lists) and the final app_settings. An argument may be {"$db": 0} (the connection), {"$scopes": 0}
(_tb_ratio_scopes(db)), {"$form": {...}} (a Form). An exception of a listed type is recorded as {"raised": Type}.
Not ported (not run): the enforcement (slice 3a-ii), _tb_follow_units, _gh_follow_units, tb_card_context.

Run:
  python3 scripts/onehr-parity/yearend_3a.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import re
import sys
import math
import sqlite3
from decimal import Decimal, InvalidOperation

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import slice_a  # noqa: E402
import yearend_2  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-yearend-3a.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "yearend-3a-%s.json" % SHA)
PERIOD_ID, CYCLE_ID = yearend_2.PERIOD_ID, yearend_2.CYCLE_ID
Form, build_db = yearend_2.Form, yearend_2.build_db

APP_DEFS = (
    "_tb_pct_ok", "_tb_allow_of", "_tb_rules_from_pct", "_tb_rules_problem", "_tb_rule_span", "_tb_rules_norm",
    "tb_rules_allow", "tb_rules_words", "_tb_scope_norm", "_tb_ratio_scopes", "tb_ratio_settings_for", "get_tb_limits",
    "tb_ratio_allowance", "_tb_scope_key", "set_tb_limits", "set_tb_master", "set_tb_ratio_scope", "clear_tb_ratio_scope",
    "get_talent_move_cap", "_tb_allow_pct_ok", "_tb_ratio_pct_ok", "_tb_limit_figure", "_tb_limits_parse", "_tb_scope_words",
    "_tb_scope_diff", "_tb_limits_changes", "talent_move_allowance")
APP_CONSTANTS = (
    "TB_LIMIT_CURVES", "TB_LIMIT_CURVE_ROWS", "TB_LIMIT_EXEMPT_TIERS", "TB_RATIO_KEYS", "TB_RATIO_STATUSES", "TB_RATIO_STATUS_KEYS",
    "TB_RATIO_DEFAULT_PCT", "TB_RATIO_DEFAULT_ALLOW_PCT", "TB_RATIO_ALLOW_MAX", "TB_RATIO_ALLOW_CAP", "TB_RATIO_DEFAULT_RULES",
    "TB_RULES_MAX_ROWS", "TB_RULES_MAX_SIZE", "TB_RULES_MAX_ALLOW", "TB_RATIO_DEFAULT_ON", "TB_RATIO_LOCK_TIERS",
    "TB_RATIO_SCOPE_PREFIX", "TB_RATIO_KINDS", "DEFAULT_TALENT_MOVE_CAP_PCT")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def namespace(src, case, db, mutate=None):
    st = case.get("stubs", {})
    ns = {"sqlite3": sqlite3, "json": json, "math": math, "re": re, "Decimal": Decimal, "InvalidOperation": InvalidOperation,
          "get_db": lambda: db,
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
    if isinstance(v, (set, frozenset)):
        return sorted(_plain(x) if not isinstance(x, str) else x for x in v)
    if isinstance(v, dict):
        return {("|".join(k) if isinstance(k, tuple) else str(k)): _plain(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_plain(x) for x in v]
    return v


def _row(r):
    """A stored row; a JSON object value is shown parsed (the key order and spacing of json.dumps are not a contract)."""
    v = r["value"]
    if isinstance(v, str) and v.startswith("{"):
        try:
            v = json.loads(v)
        except ValueError:
            pass
    return {"key": r["key"], "value": v}


def _calls(ns, db, case):
    out = []
    for c in case["calls"]:
        def arg(a):
            if isinstance(a, dict) and len(a) == 1:
                k = next(iter(a))
                if k == "$db":
                    return db
                if k == "$scopes":
                    return ns["_tb_ratio_scopes"](db)
                if k == "$gscopes":
                    return ns["_tb_ratio_scopes"](db, "gradeh")
                if k == "$resolve":
                    return ns["tb_ratio_settings_for"](db, *a[k])
                if k == "$form":
                    return Form(a[k])
            return a
        args = [arg(a) for a in c.get("args", [])]
        kw = {k: arg(v) for k, v in c.get("kw", {}).items()}
        try:
            ret = ns[c["fn"]](*args, **kw)
            res = {"ret": _plain(ret)}
        except (KeyError, TypeError, ValueError, ZeroDivisionError, AttributeError) as exc:
            res = {"raised": type(exc).__name__}
        out.append(res)
    return {"calls": out, "settings": [_row(r) for r in db.execute("SELECT key, value FROM app_settings ORDER BY key")]}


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


provenance = yearend_2.provenance


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))["cases"]
    res = derive(src, cases)
    doc = {"comment": "Generated by yearend_3a.py from OneHR's own code; never hand-edited.",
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
