"""Year-End slice 3b-3 (part 1) oracle: Talent Box Round 2 Suggest with AI and Apply all, and the Round 2 ROUTES. OneHR's own defs at
cc994df2, run on synthetic worlds: _tb_round_fit (L109782), _tb_round_fit_words (L109816), _tb_round_fit_apply (L109840),
_tb_fit_apply_core (L109862), _pat_fit_fingerprint (L46650), _tb_round_reply (L110384), _tb_round_form (L110393), the nine route
functions L110398-L110520 (admin_tb_round_actual / _open / _remind / _lock, admin_tb_lock_for_bgceo, tb_round_suggest,
tb_round_apply, tb_r1_note_dismiss) and _tb_r1_note (L110489), over the 3b-1 and 3b-2 defs (run as the real code too, with the real
super_required / login_required gates). The fixture for the Round 2 fit / apply / route service. NOT in this part: the read model
(_tb_rounds_for_bg ... _tb_round_form's neighbours L110035-L110384: left for part 2).

Shims (the only invented behaviour; each outside this slice; "not the real rule"; every call is RECORDED in the call's hooks):
  resolveBgceo     _pm_calib_resolve(db, u, "bgceo", bg=): stubs.fitctx "abort" (raises HTTPException) or None -> the ctx
                   {population: stubs.fitpop, period, business_group}
  fitMoves         _pm_calib_fit_moves(db, u, c2, "bgceo") (NOT ported to ai-hr): stubs.fit {moves, within_after, unscored: [names], message};
                   the hook shows the population ids, overalls and join lead it was handed
  curveFor         pm_curve_for_scope(db, c2): stubs.curve {label, key, pct, dist}
  bandDistribution / assistRows / finalOveralls   the fit's counts (stubs.counts), its rows marker and the asked ids
  abilityOff       leader_ability_off(db, u, ability) -> stubs.ability_off (a refusal sentence or None); leader_tier_ability is a
                   formatter ("bg.fit"), not the real map
  talentBoxResolve _talent_box_resolve, recorded; stubs.resolve_abort_at = the nth call (1-based) that raises HTTPException
  talentBoxApply   _talent_box_apply(db, u, "bgceo", ctx, sid, perf, pot, note, fit=): stubs.apply {str(sid): [ok, msg]}; an ok move
                   writes apply_log AND COMMITS (the real writer's own commit per person), a refusal writes nothing;
                   stubs.apply_raise [sid] raises after the record. apply_log is ORACLE-ONLY (it stands in for the real writer's
                   rows): the port builds no such table, it asserts the per-person commits and the hook calls
  lockForBgceo     _tb_lock_for_bgceo (L108901, not ported): stubs.lock_for [ok, msg]
  outboxKick       _outbox_kick
  request/jsonify/flash/redirect/url_for/abort/current_user   Flask objects as 2c-3 does: jsonify -> {"json": ...}; redirect ->
                   {"redirect": url}; url_for("n", **kw) -> "/n?k=v" in keyword order (the real quoting and ordering not modelled);
                   abort(n) -> {"aborted": n}; headers are case-insensitive by NAME like werkzeug's. A route's decorators are read
                   from app.py itself, never hand-listed.
Each call is one request: txOpen is read, then rolled back, then the COMMITTED tables are shown.
Case kinds: calls [{fn, args}] (a def) or [{route, me, method, form, args(query), headers}] (a route), run in order on one world.
Run:
  python3 scripts/onehr-parity/yearend_3b3.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import functools
import hashlib
import json
import os
import re
import sqlite3
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import slice_a  # noqa: E402
import yearend_2  # noqa: E402
import yearend_3b1  # noqa: E402
import yearend_3b2  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-yearend-3b3.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "yearend-3b3-%s.json" % SHA)
PERIOD_ID, CYCLE_ID = yearend_2.PERIOD_ID, yearend_2.CYCLE_ID

ROUTES = ("admin_tb_round_actual", "admin_tb_round_open", "admin_tb_round_remind", "admin_tb_round_lock", "admin_tb_lock_for_bgceo",
          "tb_round_suggest", "tb_round_apply", "tb_r1_note_dismiss")
NEW_DEFS = ("_tb_round_fit", "_tb_round_fit_words", "_tb_round_fit_apply", "_tb_fit_apply_core", "_pat_fit_fingerprint",
            "_tb_round_reply", "_tb_round_form", "_tb_r1_note", "_talent_box_bu_label", "_tb_unit_key", "super_required", "login_required",
            "is_admin") + ROUTES
NEW_CONSTANTS = ("PM_BAND_ORDER", "PM_LABEL_NAMES")
APP_DEFS = tuple(dict.fromkeys(tuple(yearend_3b2.APP_DEFS) + NEW_DEFS))
APP_CONSTANTS = tuple(dict.fromkeys(tuple(yearend_3b2.APP_CONSTANTS) + NEW_CONSTANTS))

EXTRA_SCHEMA = """
CREATE TABLE tb_r1_fit_done (period_id INTEGER NOT NULL, business_group TEXT NOT NULL, company TEXT NOT NULL, done_by INTEGER,
  done_at TEXT NOT NULL DEFAULT (datetime('now')), applied INTEGER DEFAULT 0, skipped INTEGER DEFAULT 0, auto INTEGER DEFAULT 0,
  reverted_at TEXT, reverted_by INTEGER, revert_reason TEXT, note_dismissed_at TEXT, PRIMARY KEY(period_id, business_group, company));
CREATE TABLE apply_log (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER, perf TEXT, pot TEXT, fit INTEGER);
"""
EXTRA_TABLES = ("tb_r1_fit_done",)
SHOWN = tuple(yearend_3b2.SHOWN) + (("tb_r1_fit_done", "business_group, company"), ("apply_log", "id"))
MASK = tuple(yearend_3b2.MASK) + ("done_at", "note_dismissed_at")


class Headers(dict):
    """werkzeug's EnvironHeaders: the NAME is case-insensitive, the value is as sent."""
    def get(self, k, default=None):
        for kk, v in self.items():
            if kk.lower() == k.lower():
                return v
        return default


def source_gates(app_text):
    """{route def: decorator names directly above it (except app.route)} read from app.py itself."""
    out = {}
    for name in ROUTES:
        m = re.search(r"((?:^@[^\n]*\n)+)def %s\(" % name, app_text, re.M)
        out[name] = [d[1:].split("(")[0] for d in m.group(1).split("\n") if d and not d.startswith("@app.route")]
    return out


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}, "gates": source_gates(app)}


def build_db(world):
    db = yearend_3b2.build_db({k: v for k, v in world.items() if k not in EXTRA_TABLES})
    db.executescript(EXTRA_SCHEMA)
    for t in EXTRA_TABLES:
        for row in world.get(t, []):
            cols = sorted(row)
            db.execute("INSERT INTO %s(%s) VALUES (%s)" % (t, ",".join(cols), ",".join("?" * len(cols))), [row[c] for c in cols])
    db.commit()
    return db


def namespace(src, case, db, hooks, mutate=None):
    st = case.get("stubs", {})
    ns = yearend_3b2.namespace(src, case, db, hooks, mutate)
    ns.update({"hashlib": hashlib, "wraps": functools.wraps})
    count = {"resolve": 0}
    me = {"u": None}

    def rec(name, *a):
        hooks.append([name] + list(a))

    def resolve(_db, _u, tier, admin_view=False, **kw):
        count["resolve"] += 1
        rec("talentBoxResolve", tier, admin_view, kw.get("bg"))
        if st.get("resolve_abort_at") == count["resolve"]:
            raise yearend_3b1.FakeHTTPException()
        return case["ctx"]

    def pm_resolve(_db, u, tier, **kw):
        rec("resolveBgceo", u["id"], tier, kw.get("bg"))
        if st.get("fitctx") == "abort":
            raise yearend_3b1.FakeHTTPException()
        return {"population": st.get("fitpop", []), "period": {"id": PERIOD_ID}, "business_group": kw.get("bg")}

    def fit_moves(_db, u, c2, tier):
        rec("fitMoves", u["id"], tier, [p["id"] for p in c2["population"]], c2["overalls"], (c2.get("join") or {}).get("lead"))
        return json.loads(json.dumps(st["fit"]))

    def final_overalls(_db, pid, ids):
        rec("finalOveralls", pid, ids)
        return {i: st.get("overalls", {}).get(str(i)) for i in ids if st.get("overalls", {}).get(str(i)) is not None}

    def curve(_db, c2):
        rec("curveFor", [p["id"] for p in c2["population"]])
        return json.loads(json.dumps(st["curve"]))

    def assist_rows(_db, c2, tier):
        rec("assistRows", tier, [p["id"] for p in c2["population"]])
        return ["rows"]

    def ability_off(_db, u, ability):
        rec("abilityOff", u["id"], ability)
        return st.get("ability_off")

    def apply(_db, u, tier, ctx, sid, perf, pot, note, fit=False, **kw):
        rec("talentBoxApply", u["id"], tier, sid, perf, pot, note, fit)
        if sid in st.get("apply_raise", []):
            raise RuntimeError("boom")   # an uncaught error in the writer: earlier people's commits survive, nothing after runs
        ok, msg = st.get("apply", {}).get(str(sid), [True, ""])
        if ok:
            db.execute("INSERT INTO apply_log(subject_id, perf, pot, fit) VALUES (?,?,?,?)", (sid, perf, pot, 1 if fit else 0))
            db.commit()   # the real writer commits each person itself
        return ok, msg

    # the Flask objects
    ns.update({"_pm_calib_resolve": pm_resolve, "_pm_calib_fit_moves": fit_moves, "pm_final_overalls": final_overalls,
               "pm_curve_for_scope": curve, "pm_band_distribution": lambda rows: (rec("bandDistribution", rows), dict(st.get("counts", {})))[1],
               "_pm_calib_assist_rows": assist_rows, "leader_ability_off": ability_off,
               "leader_tier_ability": lambda tier, ability: "%s.%s" % ("bg" if tier == "bgceo" else tier, ability),
               "_talent_box_resolve": resolve, "_talent_box_apply": apply,
               "_tb_lock_for_bgceo": lambda _db, u, bg, co, ack=None: (rec("lockForBgceo", u["id"], bg, co, ack),
                                                                       tuple(st.get("lock_for", [True, "Locked."])))[1],
               "_outbox_kick": lambda: rec("outboxKick"),
               "jsonify": lambda d=None, **kw: {"json": d if d is not None else kw},
               "flash": lambda msg, cat="message": rec("flash", msg, cat),
               "redirect": lambda url: {"redirect": url},
               "url_for": lambda name, **kw: "/" + name + ("?" + "&".join("%s=%s" % kv for kv in kw.items()) if kw else ""),
               "abort": lambda code: (_ for _ in ()).throw(yearend_2.Abort(code)),
               "current_user": lambda: me["u"], "_me": me})
    return ns


def _dump3(db, case):
    known = {r["locked_at"] for r in case.get("world", {}).get("talent_box_bu_locks", []) if r.get("locked_at")}
    out = {}
    for t, order in SHOWN:
        rows = []
        for r in db.execute("SELECT * FROM %s ORDER BY %s" % (t, order)):
            d = dict(r)
            for k in MASK:
                if k in d and d[k] is not None:
                    d[k] = "set"
            if t == "talent_box_bu_locks" and d.get("locked_at") not in known:
                d["locked_at"] = "set"
            rows.append(d)
        if rows:
            out[t] = rows
    return out


def _calls(ns, db, hooks, case, src):
    out = []
    plain = yearend_3b1._plain
    for c in case["calls"]:
        del hooks[:]

        def arg(a):
            if isinstance(a, dict) and len(a) == 1:
                k = next(iter(a))
                if k == "$db":
                    return db
                if k == "$ctx":
                    return case["ctx"]
                if k == "$user":
                    return yearend_2.user(db, a[k])
                if k == "$set":
                    return {tuple(x) for x in a[k]}     # the fit's `now` set of (id, axis, from, to) tuples
            return json.loads(json.dumps(a))
        try:
            if "route" in c:
                ns["_me"]["u"] = yearend_2.user(db, c["me"]) if c.get("me") else None
                form = dict(c.get("form", {}))
                q = dict(c.get("args", {}))
                ns["request"] = types.SimpleNamespace(method=c.get("method", "POST"), form=yearend_2.Form(form),
                                                      values=yearend_2.Form(dict(form, **q) if c.get("method", "POST") != "GET" else q), headers=Headers(c.get("headers", {})))
                fn = ns[c["route"]]
                for gate in reversed(src["gates"][c["route"]]):   # the decorators, innermost last
                    fn = ns[gate](fn)
                res = {"ret": plain(fn())}
            else:
                res = {"ret": plain(ns[c["fn"]](*[arg(a) for a in c.get("args", [])]))}
        except yearend_2.Abort as exc:
            res = {"ret": {"aborted": exc.args[0]}}
        except (RuntimeError, KeyError, TypeError, ValueError, AttributeError, OverflowError) as exc:
            res = {"ret": {"raised": type(exc).__name__}}
        res["hooks"] = plain(hooks)
        res["txOpen"] = db.in_transaction
        db.rollback()
        res["tables"] = _dump3(db, case)
        out.append(res)
    return {"calls": out}


def run_case(src, case, mutate=None):
    db = build_db(case.get("world", {}))
    hooks = []
    try:
        ns = namespace(src, case, db, hooks, mutate)
        return _calls(ns, db, hooks, case, src)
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
    slice_a.require_python_pin("yearend 3b-3")
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))["cases"]
    res = derive(src, cases)
    doc = {"comment": "Generated by yearend_3b3.py from OneHR's own code; never hand-edited.",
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
