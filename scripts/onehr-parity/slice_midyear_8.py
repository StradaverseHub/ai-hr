"""Mid-Year slice 8: the KPI targets import (four steps: File, Quality, Changes, Apply), run as OneHR's REAL code.

OneHR's definitions at the baseline (read with `git show <sha>:app.py`, never imported) run in a sandbox namespace with
named shims. Ported here (line cites in the fixture's provenance):
  - the shared engine: _imp_fp, _imp_quality, _imp_err_kind, _imp_items, _imp_reason_hits, _imp_reason_text_issue,
    _imp_reason_issue, _imp_undecided, IMP_STEPS_ONLY_MSG / _imp_steps_only, and the _imp_post state machine (steps 2-4);
  - the KPI targets rules: KTI_KIND, _KTI_LOOK, _KTI_BU_WHY, _kti_err_kind, _kti_check, _kti_num, _kti_scale_text,
    _kti_same_scale, _KTI_WORD, _kti_names, _kti_qualifier, _kti_unit_terms, _KTI_FIELDS, _kti_named_in, _kti_pick_setup,
    _kti_lib_row, _kti_target_sig, _kti_sig_id, _kti_changes_fp, _kti_choice, _kti_choice_label, _kti_new_plan,
    _kti_undecided, _kti_routing, _kti_after, _kti_old_approver_cols, and the _kti_post_step state machine.
Not ported (database-heavy, listed in the report): _kti_classify, _kti_bu_matches, _kti_quality, _kti_load, _kti_ctx,
_kti_row_options, _kti_apply, _kti_make_setup, _kti_bu_join, _kti_bu_guest, _kti_log_and_flash, the route and the views.

Shims (named): request.form / flash / redirect / url_for (recorded; url_for = "endpoint?k=v&..." sorted), _imp_load / _kti_load
(the case's kept file, or None), _imp_meta_set (recorded and merged into the case's meta), _imp_unstage, _import_backup
(case.backup: a path, or null with a reason), is_super (case.super), _kti_apply / spec apply (case.applyResult, or raises
ValueError / records), _redo_flush, _kti_log_and_flash (recorded), time.strftime (fixed clock), ai_draft.stored_text_refusal
(True for text holding "ignore previous"), _eid_resolve_many / can_access / is_participant / setup_released_at /
_pm_kpi_values / _pm_kpi_moderator (the case's world, keyed by Employee ID / KPI), kpi_unit_normalise (tidy + "RM(Mil)" ->
"RM (mil)": the real one is slice 7d's), display_company (the company as is), pm_bg_config (an in-memory sqlite table).

Run:
  python3 scripts/onehr-parity/slice_midyear_8.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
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

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-8.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-8-%s.json" % SHA)
CLOCK = "2026-12-08 02:00:00"

APP_DEFS = (
    "_imp_fp", "_imp_quality", "_imp_err_kind", "_imp_items", "_imp_reason_hits", "_imp_reason_text_issue",
    "_imp_reason_issue", "_imp_undecided", "_imp_steps_only", "_imp_post", "_imp_answers",
    "_kti_err_kind", "_kti_check", "_kti_num", "_kti_scale_text", "_kti_same_scale", "_kti_names", "_kti_qualifier",
    "_kti_unit_terms", "_kti_named_in", "_kti_pick_setup", "_kti_lib_row", "_kti_target_sig", "_kti_sig_id",
    "_kti_changes_fp", "_kti_choice", "_kti_choice_label", "_kti_new_plan", "_kti_undecided", "_kti_routing",
    "_kti_after", "_kti_old_approver_cols", "_kti_post_step", "_records_left_note", "_pick", "_norm_header",
    "kpi_line_name", "_kpi_key", "_eid_same_person",
)
APP_CONSTANTS = ("IMP_STEPS_ONLY_MSG", "KTI_KIND", "_KTI_LOOK", "_KTI_BU_WHY", "_KTI_WORD", "_KTI_FIELDS",
                 "KPI_TARGETS_IMPORT_COLUMNS", "_BU_SCALE_COLS")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


class Form(dict):
    pass


def namespace(case, calls, segs, mutate=None):
    defs, order = segs
    meta = dict(case.get("meta") or {})
    form = dict(case.get("form") or {})
    spec_case = case.get("spec") or {}

    def url_for(endpoint, **kw):
        return endpoint + ("?" + "&".join("%s=%s" % (k, kw[k]) for k in sorted(kw)) if kw else "")

    def meta_set(kind, token, **kw):
        calls.append(["metaSet", kind, token, kw])
        meta.update(kw)

    def backup(kind):
        calls.append(["backup", kind])
        b = case.get("backup", "/backups/x.db")
        return (b, "") if b else (None, case.get("backupWhy", "the backup failed"))

    def spec_apply(db, me, ctx, decisions):
        calls.append(["apply", dict(decisions)])
        if case.get("applyRaises"):
            raise ValueError(case["applyRaises"])
        return dict(case.get("applyResult") or {"added": 1})

    spec = {"page": "admin_import_x", "changes": lambda db, me, ctx, dec: json.loads(json.dumps(case.get("ch") or {"decide": [], "fp": []})),
            "apply": spec_apply}
    if spec_case.get("answers"):
        spec["answers"] = lambda me: me["id"] in spec_case["answers"]
    me = {"id": case.get("me", 1)}
    db = types.SimpleNamespace(rollback=lambda: calls.append(["rollback"]), commit=lambda: calls.append(["commit"]))
    req = types.SimpleNamespace(files={}, args={})

    class _Form:
        def get(self, k, d=None):
            return form.get(k, d)

        def __contains__(self, k):
            return k in form
    req.form = _Form()
    # the kept file the loaders hand back (None: expired / not yours)
    kept = case.get("kept")
    ctx = case.get("ctx") or {"errors": []}
    shims = {
        "request": req, "url_for": url_for, "flash": lambda msg, cat="message": calls.append(["flash", msg, cat]),
        "redirect": lambda u: calls.append(["redirect", u]) or u,
        "_imp_load": lambda kind, db_, me_, token: (spec, meta, ctx, case["quality"]) if kept is not False else None,
        "_kti_load": lambda db_, me_, period, token: ((meta, ctx, case.get("cls") or {"current": {}}, case["quality"], case.get("m"))
                                                      if kept is not False else None),
        "_imp_meta_set": meta_set, "_imp_unstage": lambda kind, token: calls.append(["unstage", kind]),
        "_import_backup": backup, "is_super": lambda me_: bool(case.get("super")),
        "_kti_apply": lambda db_, me_, period, chk, m, dec: (calls.append(["ktiApply", dict(dec)]) or dict(case.get("applyResult") or {"added": 1})),
        "_redo_flush": lambda db_, uid: calls.append(["redoFlush", uid]),
        "_kti_log_and_flash": lambda *a: calls.append(["logAndFlash"]),
        "time": types.SimpleNamespace(strftime=lambda f, t=None: CLOCK, gmtime=lambda: None),
        "ai_draft": types.SimpleNamespace(stored_text_refusal=lambda t, who: "ignore previous" in t.lower()),
        "_IMP": {"x": spec}, "hashlib": hashlib, "json": json, "re": re,
        "display_company": lambda bg, co: co,
        "kpi_unit_normalise": _unit_norm,
        "KPI_FOCUS_SEP": " · ",
    }
    world = case.get("world") or {}
    cfg = sqlite3.connect(":memory:")
    cfg.row_factory = sqlite3.Row
    cfg.execute("CREATE TABLE pm_bg_config (business_group TEXT, mechanism TEXT)")
    for bg in world.get("bgConfig", []):
        cfg.execute("INSERT INTO pm_bg_config VALUES (?, 'A')", (bg,))
    shims["_check_db"] = cfg
    shims["_eid_resolve_many"] = lambda db_, eids: {e: (v[0], bool(v[1])) for e, v in (world.get("resolved") or {}).items() if e in eids}
    shims["can_access"] = lambda me_, bg, co: bg not in (world.get("outside") or [])
    shims["is_participant"] = lambda db_, subject, period: subject["employee_id"] not in (world.get("notPart") or [])
    shims["setup_released_at"] = lambda db_, uid, pid, mod: uid in (world.get("released") or [])
    shims["_pm_kpi_values"] = lambda rec, cfg_, name: _kpi_values(world, rec, name)
    shims["_pm_kpi_moderator"] = lambda db_, subject, raw, name: _moderator(world, subject, raw, name)
    ns = dict(shims)
    ns["__builtins__"] = __builtins__
    ns["hashlib"], ns["json"], ns["re"] = hashlib, json, re
    for name in order:
        if name.startswith("_BU_SCALE_COLS") or name in defs:
            seg = defs[name][1]
            if mutate and mutate[0] == name:
                if seg.count(mutate[1]) != 1:
                    raise SystemExit("mutant text must occur once in %s: %r" % (name, mutate[1]))
                seg = seg.replace(mutate[1], mutate[2])
            exec(compile(seg, "<%s>" % name, "exec"), ns)  # noqa: S102 -- OneHR's own definition, synthetic inputs
    if meta.get("changes") == "__FP__":
        meta["changes"] = ns["_imp_fp"]((case.get("ch") or {}).get("fp"))
    elif meta.get("changes") == "__KFP__":
        meta["changes"] = ns["_kti_changes_fp"](case.get("ctx") or {}, case.get("m") or {})
    return ns, db, me, period_of(case)


def period_of(case):
    return {"id": 5, "name": case.get("periodName", "Mid-Year")}


def _unit_norm(raw):
    s = " ".join(str(raw or "").split())
    if not s:
        return None
    return "RM (mil)" if s.lower().replace(" ", "") == "rm(mil)" else s[:40]


def _kpi_values(world, rec, name):
    got = (world.get("values") or {}).get(name)
    if got is None:
        return dict(method="More", unit="%", weightage=10, rate1=1, rate2=2, rate3=3, rate4=4, rate5=5, threshold=None, target=None,
                    multiple=None, excellence=None, approver_ids=[], category="", description=""), None
    return (got["vals"], got.get("err")) if not got.get("err") else (None, got["err"])


def _moderator(world, subject, raw, name):
    got = (world.get("moderators") or {}).get(raw or "")
    if got and got.get("err"):
        return None, got["err"]
    return (got or {"route": "lm", "moderator_name": "LM", "approver_ids": [9]}), None


def _jsonable(v):
    if isinstance(v, (set, tuple)):
        return sorted(v, key=str) if isinstance(v, set) else list(v)
    raise TypeError(repr(v))


def _norm(x):
    return json.loads(json.dumps(x, default=_jsonable))


def run_case(src, case, mutate=None):
    calls = []
    ns, db, me, period = namespace(case, calls, (src["app"], src["app_order"]), mutate)
    k, a = case["kind"], case.get("args") or {}
    f = ns
    if k == "fp":
        out = f["_imp_fp"](a["obj"])
    elif k == "quality":
        spec = dict(a["spec"])
        if spec.pop("ktiErr", False):
            spec["err_kind"] = f["_kti_err_kind"]
        spec["look"] = [tuple(x) for x in spec.get("look", [])]
        spec["fix_kinds"] = [tuple(x) for x in spec.get("fix_kinds", [])]
        out = f["_imp_quality"](spec, a["ctx"])
    elif k == "errKind":
        out = f["_imp_err_kind"]({"fix_kinds": [tuple(x) for x in a.get("fix_kinds", [])]}, a["why"]) if not a.get("kti") else f["_kti_err_kind"](a["why"])
    elif k == "items":
        out = {"items": f["_imp_items"](a["ch"]), "ch": a["ch"]}
    elif k == "reason":
        ch = a["ch"]
        out = {"issue": f["_imp_reason_issue"](ch, a.get("decisions") or {}), "undecided": [i["key"] for i in f["_imp_undecided"](ch, a.get("decisions") or {})],
               "hits": [f["_imp_reason_hits"](g["reason"], g, a.get("decisions") or {}) for g in ch.get("decide", []) if g.get("reason")]}
    elif k == "reasonText":
        out = f["_imp_reason_text_issue"](a["txt"], a["mx"], a["missing"])
    elif k == "stepsOnly":
        out = f["_imp_steps_only"]("admin_import_x")
    elif k == "impPost":
        out = f["_imp_post"]("x", db, me)
    elif k == "ktiPost":
        out = f["_kti_post_step"](db, me, period, case["form"].get("token", ""))
    elif k == "ktiCheck":
        db2 = ns["_check_db"]
        out = f["_kti_check"](db2, me, period, a["records"])
    elif k == "libRow":
        out = f["_kti_lib_row"]({("BG", "k"): a["rows"]}, "BG", "k", a["co"])
    elif k == "sigId":
        out = f["_kti_sig_id"](f["_kti_target_sig"](a["target"]) if a.get("target") else a["sig"])
    elif k == "newPlan":
        out = f["_kti_new_plan"](a["m"], a["decisions"])
    elif k == "ktiUndecided":
        out = [i["key"] for i in f["_kti_undecided"](a["m"], a["decisions"])]
    elif k == "routing":
        out = f["_kti_routing"](a["chk"])
    elif k == "after":
        out = f["_kti_after"](a["chk"], a["cls"], a["m"], a["decisions"])
    elif k == "changesFp":
        out = f["_kti_changes_fp"](a["chk"], a["m"])
    elif k == "oldApprover":
        out = f["_kti_old_approver_cols"](a["records"])
    elif k == "pure":
        fn = f[a["fn"]]
        out = fn(*a["params"])
        if a["fn"] == "_kti_names":
            out = bool(out)
    else:
        raise SystemExit("unknown kind %s" % k)
    return _norm({"out": out, "calls": calls} if k in ("impPost", "ktiPost", "stepsOnly") else out)


def derive(src, cases, mutate=None):
    res = {}
    for c in cases["cases"]:
        try:
            res[c["id"]] = run_case(src, c, mutate)
        except SystemExit:
            raise
        except Exception as exc:  # noqa: BLE001 -- under a mutation, a raise is a changed answer
            if mutate is None:
                raise
            res[c["id"]] = "raised %s" % type(exc).__name__
    return res


def provenance(src):
    defs = {n: {"file": "app.py", "line": ln, "sourceSha256": slice_a.sha256(seg)} for n, (ln, seg) in sorted(src["app"].items())}
    return {"onehrCommit": SHA, "python": "%d.%d" % slice_a.PIN_PYTHON, "fileSha256": src["fileSha256"], "definitions": defs}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args(argv)
    slice_a.require_python_pin("slice midyear 8")
    src = load(args.repo)
    with open(CASES_PATH) as f:
        cases = json.load(f)
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_8.py from OneHR's own code; never hand-edited.", "provenance": provenance(src),
           "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        with open(FIXTURE_PATH) as f:
            old = json.load(f)
        if any(old.get(k) != doc[k] for k in ("results", "provenance")):
            print("slice midyear 8 fixture differs from a fresh derive")
            return 1
        print("slice midyear 8 fixture matches (%d cases)" % len(doc["results"]))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
