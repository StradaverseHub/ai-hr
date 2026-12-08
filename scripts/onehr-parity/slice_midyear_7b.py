"""Mid-Year slice 7b (Help quick answers): OneHR's REAL help_answers family at the baseline, run on synthetic worlds.

OneHR's definitions (`git show <sha>:app.py`, never imported, never run against a database) -- help_answers,
_help_answers_base, _help_items, _help_oneway_first, _help_view_label, _help_day, _help_mine_kpi_keys,
_help_mine_idp_keys -- run with the tables from midyear-help-source.json (itself generated from the same source by
gen_midyear_help.py) and named shims that read the case's world. Everything a shim answers is a fact about the person or
the cycle (the TS port takes the same facts); the rules that pick, order, cap and reword the list are OneHR's own code.

Shims: is_admin / is_super / is_chair (the user), the cycle and its releases (world.cyc, released, awaiting,
firstOpens), the views (world.views, viewNotOpen, viewIsCg, viewCgLabel), windows (world.window[cell] = [state, closed]),
calibration facts, Grade H audiences and people, CSF (help_shown / help_keys / visible), Learning, two-step,
the notice (world.notice), the flags, s27_mail_words (world.mailOff: each "email" becomes "mail"), ready_rules.
world.err names a read that raises sqlite3.Error (oneway, notice, round2, quick, added): the code swallows it.

Run: python3 scripts/onehr-parity/slice_midyear_7b.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import sqlite3
import sys
from datetime import date
from types import SimpleNamespace

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-7b.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-7b-cc994df2.json")
SOURCE_PATH = os.path.join(HERE, "..", "..", "packs", "performance", "onehr", "midyear-help-source.json")

APP_DEFS = ("help_answers", "_help_answers_base", "_help_items", "_help_oneway_first", "_help_view_label", "_help_day",
            "_help_mine_kpi_keys", "_help_mine_idp_keys")
APP_CONSTANTS = ()


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def world_of(defaults, case):
    w = json.loads(json.dumps(defaults["world"]))
    w.update(case.get("world") or {})
    return w


class _Cur:
    def __init__(self, row):
        self.row = row

    def fetchone(self):
        return self.row


class FakeDb:
    """Only the two reads the Help code makes directly: the released-to-them check and the cycle row."""
    def __init__(self, w):
        self.w = w

    def execute(self, sql, params=()):
        if "result_releases" in sql:
            return _Cur((1,) if self.w["released"] else None)
        if "FROM cycles" in sql:
            return _Cur({"id": params[0]} if self.w["cyc"] else None)
        raise AssertionError("unexpected read: " + sql)


def namespace(w, tables, src, mutate=None):
    err = set(w.get("err") or [])

    def boom(name):
        if name in err:
            raise sqlite3.Error(name)

    def hit(key, default=None):
        return lambda *a, **k: w.get(key, default)

    def keyed(key, pos, default=None):
        return lambda *a, **k: (w.get(key) or {}).get(a[pos], default)

    kind = w["notice"] and {w["notice"]["kind"]: {"what": w["notice"]["what"]}} or {}

    def flow_active(db, cid):
        boom("oneway")
        return w["s27Flow"]

    def notice_current(db):
        boom("notice")
        return w["notice"]

    def round_pushed(db, pid, bg):
        boom("round2")
        return w["roundPushed"]

    def quick_held(db, uid, cell, cid):
        boom("quick")
        return w["quickHeld"]

    def added_kpi(db, uid, cid):
        boom("added")
        return w["addedKpi"]

    def added_tc(db, uid, cid):
        boom("added")
        return w["addedTc"]

    def first_opens(db, cyc):
        f = w["firstOpens"]
        return date.fromisoformat(f) if f else None

    def mail_words(t):
        return t.replace("email", "mail") if w["mailOff"] else t

    csfk = SimpleNamespace(help_shown=hit("csfShown", False), help_keys=lambda db, u: list(w["csfKeys"]),
                           visible=hit("csfVisible", False), DASH_HELP=list(tables["HELP_CSF_DASH"]))
    g = {
        "sqlite3": sqlite3, "CSFK": csfk, "CHAIR_VIEW": "chairgrp", "CHAIRL_VIEW": "chairlead",
        "NOTICE_KIND": kind, "LMS_LEADER_ABILITIES": [("g", "k", "l", "n")],
        "S27_STAR_TOOLS": [lambda db, u: w["starTool"]],
        "is_admin": lambda u: u["admin"], "is_super": lambda u: u["super"], "is_chair": lambda u: u["chair"],
        "coa_on": hit("coaOn", False), "gradeh_on": hit("ghOn", False), "lms_on": hit("lmsOn", False),
        "chat_history_on": hit("chatHistoryOn", False), "ec_pa_on": lambda u: w["paOn"],
        "active_cycle": lambda db: {"id": w["cyc"]} if w["cyc"] else None, "active_cycle_id": lambda db: w["cyc"],
        "cycle_awaiting_open": hit("awaiting", False), "cycle_first_opens": first_opens,
        "gradeh_audiences": lambda db, u: set(w["ghAud"]),
        "gradeh_staff_person": hit("ghStaffPerson"), "gradeh_offline_staff_person": hit("ghOfflinePerson"),
        "gradeh_deemed_on": lambda cid: w["ghDeemedOn"],
        "_journey_views": lambda db, u: list(w["views"]),
        "_view_not_open": keyed("viewNotOpen", 2, False), "_view_is_cg": keyed("viewIsCg", 2, False),
        "_view_cg_label": keyed("viewCgLabel", 2),
        "window_state": lambda db, cell, cid: (w["window"].get(cell) or ["open", False])[0],
        "window_closed": lambda db, cell, cid, subject_id=None: (w["window"].get(cell) or ["open", False])[1],
        "bu_groups_all": hit("buGroupsAll", False), "bu_groups_of_unit": hit("unitHasGroups", False),
        "calibration_tier_of": lambda db, u: [(t, tuple(k)) for t, k in w["tiers"]],
        "calib_tbox_named": hit("tboxNamed", False), "calib_tbox_scopes": hit("tboxScopes", False),
        "_pm_split_rows": lambda db, cid: set(w["splitIds"]), "kpis_bu_only": hit("kpisBuOnly", False),
        "_pm_nr_cycle_ok": hit("nrOk", False), "career27_ye": hit("career27ye", False),
        "urole_allows": hit("uroleAllowsPm", True), "lp_subs_scope_defs": hit("subsScope", False),
        "participation": lambda db, u, cyc: (w["participates"],), "leader_can": lambda u, ab, db: w["leaderCan"].get(ab, False),
        "leader_learn_off": lambda u, k, db: w["learnLeaderOff"], "_mfa_security_shown": hit("mfaShown", False),
        "history_cycles": hit("history", False), "notice_current": notice_current,
        "notice_times": lambda n: {"start": n["start"], "end": n["end"]},
        "notice_when_word": lambda start, now: w["notice"]["when"], "_notice_hm": lambda t: t,
        "_now_myt": lambda: None, "active_pm_period": hit("pmPeriod"), "_tb_round_pushed": round_pushed,
        "quick_start_held": quick_held, "pm_added_open_lines": added_kpi, "tc_added_open": added_tc,
        "ready_rules": lambda: {"enabled": w["readyOn"]}, "s27_mail_words": mail_words,
        "_s27_flow_active": flow_active, "_s27_is_done": hit("s27Done", False), "_review_manages": hit("manages", False),
        "plan_checkins_ended": hit("planEnded", False),
        "_plan_years": lambda db, u: [{"status": s} for s in w["planYears"]],
        "HELP_LIST_MAX": tables["HELP_LIST_MAX"], "HELP_QA": tables["HELP_QA"], "HELP_LISTS": tables["HELP_LISTS"],
        "HELP_RECORD_FIRST": tables["HELP_RECORD_FIRST"], "_HELP_STAGE_PART": tables["_HELP_STAGE_PART"],
        "_HELP_CELL": tables["_HELP_CELL"], "_HELP_VIEW_LABEL": tables["_HELP_VIEW_LABEL"],
        "_HELP_SEATS": tables["_HELP_SEATS"], "GRADEH_HELP_STAFF": tables["GRADEH_HELP_STAFF"],
        "GRADEH_HELP_DEEMED_Q": tables["GRADEH_HELP_DEEMED_Q"], "GH_OFFLINE_WHAT_Q": tables["GH_OFFLINE_WHAT_Q"],
        "GH_OFFLINE_WHAT": tables["GH_OFFLINE_WHAT"], "GH_OFFLINE_Q_Q": tables["GH_OFFLINE_Q_Q"],
        "GH_OFFLINE_Q": tables["GH_OFFLINE_Q"],
    }
    for name in src["app_order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            assert seg.count(mutate[1]) == 1, "mutant text must occur once in %s" % name
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, name, "exec"), g)
    return g


def tables_of(doc):
    gh = doc["gradeHOffline"]
    return {
        "HELP_LIST_MAX": doc["listMax"], "HELP_QA": {q["key"]: (q["q"], q["a"]) for q in doc["qa"]},
        "HELP_LISTS": {k: (v["label"], list(v["keys"])) for k, v in doc["lists"].items()},
        "HELP_RECORD_FIRST": list(doc["recordFirst"]), "_HELP_STAGE_PART": dict(doc["stagePart"]),
        "_HELP_CELL": {(v, p): k for v, p, k in doc["cell"]}, "_HELP_VIEW_LABEL": dict(doc["viewLabel"]),
        "_HELP_SEATS": tuple(tuple(x) for x in doc["seats"]),
        "GRADEH_HELP_STAFF": [tuple(tuple(x) for x in p) for p in doc["gradeHStaff"]],
        "GRADEH_HELP_DEEMED_Q": doc["gradeHDeemedQ"], "GH_OFFLINE_WHAT_Q": tuple(gh["whatQ"]),
        "GH_OFFLINE_WHAT": tuple(gh["what"]), "GH_OFFLINE_Q_Q": tuple(gh["qQ"]), "GH_OFFLINE_Q": tuple(gh["q"]),
        "HELP_CSF_DASH": list(doc["csfDashHelp"]),
    }


def run_case(src, tables, defaults, case, mutate=None):
    w = world_of(defaults, case)
    u = dict(defaults["user"], **(case.get("user") or {}))
    ns = namespace(w, tables, src, mutate)
    db = FakeDb(w)
    if case.get("kind") == "oneway":
        return ns["_help_oneway_first"](db, u, {"id": w["cyc"]} if w["cyc"] else None)
    return ns["help_answers"](db, u, case["ep"], case.get("view", ""), case.get("stage", ""))


def derive(src, tables, cases, mutate=None):
    out = {}
    for c in cases["cases"]:
        try:
            out[c["id"]] = run_case(src, tables, cases["defaults"], c, mutate)
        except Exception as exc:  # noqa: BLE001 -- under a mutation a raise is a changed answer
            if mutate is None:
                raise
            out[c["id"]] = "raised %s" % type(exc).__name__
    return out


def provenance(src):
    return {"onehrCommit": SHA, "fileSha256": src["fileSha256"],
            "definitions": {n: {"file": "app.py", "line": ln, "sourceSha256": slice_a.sha256(seg)}
                            for n, (ln, seg) in sorted(src["app"].items())}}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args(argv)
    src = load(args.repo)
    tables = tables_of(json.load(open(SOURCE_PATH)))
    cases = json.load(open(CASES_PATH))
    res = derive(src, tables, cases)
    doc = {"comment": "Generated by slice_midyear_7b.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        old = json.load(open(FIXTURE_PATH))
        if any(old.get(k) != doc[k] for k in ("results", "provenance")):
            print("slice midyear 7b fixture differs from a fresh derive")
            return 1
        print("slice midyear 7b fixture matches (%d cases)" % len(doc["results"]))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
