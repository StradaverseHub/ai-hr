"""Year-End slice 2c-3 oracle: OneHR's own `_pm_calib_resolve` (L100105, cc994df2) for tier "group" and for tier "buceo" with a
`grp` scope, plus the gates of `pm_calibration_group_lock_people` (L105231), run on synthetic worlds. The fixture for
packs/performance/onehr/yearend-calibration-resolve-service.ts.

Reuses yearend_2c's namespace (and so yearend_2's), schema, build_db and dumps; this file adds the definitions below, the
shims named here, and two case kinds: "resolve" (the resolver alone) and "lockpeople" (the route, which calls the resolver
and then slice 2's group_lock_people).

Real OneHR definitions run: _pm_calib_resolve, _pm_calib_scope_key, _leader_classic_post, _leader_req_kind,
pm_calibration_group_lock_people (plus slice 1, 2 and 2c's: leader_can, leader_tier_ability, bu_group, bu_group_label,
group_lock_people, window gates ...). The hod, plain buceo and bgceo branches of the resolver are not reached (slice 4).
Shims (the only invented behaviour; each a stub of a function outside the slice):
  pm_calibration_population_sql (-> "(? IS NOT NULL)": the one trailing parameter is the period id, so every user is in the
  population), bu_group_member_sql (-> the named people of the group in calib_bu_group_people, one `?` for the group id),
  window_closed_tier (yearend_2's, wrapped to record its arguments), pm_final_overalls (the case's "overalls", for the asked ids), active_pm_period (-> None when st.no_period), jsonify (a dict
  positionally or by keyword), request (method, endpoint, form, headers).

Run:
  python3 scripts/onehr-parity/yearend_2c3.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import slice_a  # noqa: E402
import yearend_2  # noqa: E402
import yearend_2c  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-yearend-2c3.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "yearend-2c3-%s.json" % SHA)
PERIOD_ID, CYCLE_ID = yearend_2.PERIOD_ID, yearend_2.CYCLE_ID
Abort, Form, user, dump = yearend_2.Abort, yearend_2.Form, yearend_2.user, yearend_2.dump

APP_DEFS = tuple(dict.fromkeys(tuple(yearend_2c.APP_DEFS) + (
    "_pm_calib_scope_key", "_pm_calib_resolve", "_leader_classic_post", "_leader_req_kind", "pm_calibration_group_lock_people")))
APP_CONSTANTS = yearend_2c.APP_CONSTANTS
SCHEMA, TABLES, build_db = yearend_2c.SCHEMA, yearend_2c.TABLES, yearend_2c.build_db


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def namespace(src, case, db, mutate=None):
    ns = yearend_2c.namespace(src, case, db, mutate)
    st = case.get("stubs", {})
    ns["request"] = types.SimpleNamespace(
        method=case.get("method", "POST"),
        endpoint=case.get("endpoint", "pm_calibration_group_lock_people"),
        form=Form(case.get("form", {})), headers=case.get("headers", {}))
    ns["jsonify"] = lambda d=None, **kw: d if d is not None else kw
    ns["active_pm_period"] = lambda d: None if st.get("no_period") else {"id": PERIOD_ID}
    ns["pm_calibration_population_sql"] = lambda: "(? IS NOT NULL)"
    ns["bu_group_member_sql"] = lambda: "id IN (SELECT user_id FROM calib_bu_group_people WHERE group_id=?)"
    wt = ns["window_closed_tier"]

    def window(d, tier, which, cid=None, scope=None):
        ns["_rec"]["calls"].append(["window", tier, which, list(scope or [])])
        return wt(d, tier, which, cid, scope=scope)
    ns["window_closed_tier"] = window
    ns["pm_final_overalls"] = lambda d, pid, ids: {i: case.get("overalls", {}).get(str(i)) for i in ids
                                                    if case.get("overalls", {}).get(str(i)) is not None}
    return ns


def _plain(v):
    """JSON-safe copy: sets sorted into lists, int-keyed maps into string keys."""
    if isinstance(v, (set, frozenset)):
        return sorted(_plain(x) if not isinstance(x, str) else x for x in v)
    if isinstance(v, dict):
        return {str(k): _plain(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_plain(x) for x in v]
    return v


def _row(r):
    return _plain(dict(r)) if r is not None else None


def _resolve(ns, db, case):
    u = user(db, case["uid"])
    try:
        out = ns["_pm_calib_resolve"](db, u, case["tier"], **case["kw"])
    except Abort as exc:
        return {"aborted": exc.args[0]}
    res = {"period": out["period"], "population": [dict(r) for r in out["population"]], "session": _row(out["session"]),
           "overalls": {str(k): v for k, v in out["overalls"].items()}, "scopeKey": out["scope_key"],
           "scopeLabel": out["scope_label"], "businessGroup": out["business_group"], "actorId": out["actor_id"],
           "scopeWhere": [out["scope_where"][0], list(out["scope_where"][1])]}
    if "grp" in out:
        res["grp"] = _row(out["grp"])
        res["others"] = out["others"]
    for k in ("join", "member_sessions", "read_only"):
        assert k not in out, k
    return res


def _lockpeople(ns, db, case):
    try:
        ret = ns["pm_calibration_group_lock_people"](case["gid"])
    except Abort as exc:
        ret = {"aborted": exc.args[0]}
    if isinstance(ret, tuple):
        ret = list(ret)
    rec = ns["_rec"]
    out = {"ret": ret, "flash": rec["flash"], "refresh": rec["refresh"], "calls": rec["calls"],
           "locks": dump(db, "pm_group_locks", "rowid"), "potLocks": dump(db, "pot_group_locks", "rowid"),
           "log": [dict(r) for r in db.execute("SELECT user_id, action, detail FROM activity_log ORDER BY id")],
           "pm": dump(db, "pm_calibration_adjustments"), "pot": dump(db, "calibration_adjustments"),
           "pmSessions": [dict(r) for r in db.execute("SELECT * FROM pm_calibration_sessions ORDER BY id")],
           "potSessions": [dict(r) for r in db.execute("SELECT * FROM calibration_sessions ORDER BY id")]}
    return out


KINDS = {"resolve": _resolve, "lockpeople": _lockpeople}


def run_case(src, case, mutate=None):
    db = build_db(case.get("world", {}))
    yearend_2.SEEDED = {r.get(k) for t in case.get("world", {}).values() for r in t for k in ("adjusted_at", "moved_at", "locked_at")}
    try:
        ns = namespace(src, case, db, mutate)
        return KINDS[case["kind"]](ns, db, case)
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
    doc = {"comment": "Generated by yearend_2c3.py from OneHR's own code; never hand-edited.",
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
