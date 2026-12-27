"""Mid-Year slice 2: the line manager's assessment, on behalf, and the moderation chain, run as OneHR's REAL code.

As slice_midyear_1.py: OneHR's definitions at the baseline (read with `git show <sha>:app.py`, never imported, never run
against a real database) run on synthetic rows in an in-memory SQLite. The cases cover:
  - the Executive Chairman rule (_pm_chair_unmod_id / _unmoderated / _unmod_subject / _unmod_sql / _unmod_ids /
    _delegate_barred, _pm_default_moderator_id, _pm_mod_refusal, _pm_mod_ability, _pm_mod_off, _pm_behalf_ability);
  - the chain (attach_pm_chains: locked, on behalf, effective value, next approver, the display; pm_period_locked_for,
    _pm_team_mine, _pm_line_actionable_by, _pm_approver_done);
  - one moderation step (_pm_moderate_commit: window, ability, part, actionable, the figure, rating line, the screen,
    the remark needed on an overall band move, the race);
  - the line manager's overall remark (_pm_manager_remark_write: 300 words refused never trimmed, the screen, the lock);
  - on behalf (_pm_behalf_state / _pm_behalf_draft / _pm_behalf_commit, _behalf_part_closed);
  - _calib_self_msg (nobody sets their own band) and _report_part_refusal.

Shims (named; each reads the case's world or is fixed): chair_on / _chair_state (world.chair; `raises` makes it raise
RuntimeError), window_closed (world.windowClosed[cell]), window_state (world.windowState[cell]), _report_takes_part
(world.takesPart), leader_ability_off (world.abilityOff[ability]), kpis_bu_only_ids (world.buOnlyIds),
pm_bu_level_names (world.buLevelNames), _late_held_rows (world.lateHeld), pm_review_locked (world.reviewLocked),
_pm_overall_move (world.overallMove: the band pair; the scorer is ported elsewhere and the Total KPI score is never
worked out here), active_pm_period ({"id": 1} or None by world.period), ai_draft.stored_text_refusal (the text is in
world.screened; ai-hr's port of the screen is tested on its own), idp_participation ((True,)), pm_score_targets (sets
score None), _pm_behalf_preview ({"preview": True}). No-ops / fixed: _pm_nr_attach, log_activity,
_pm_nr_after_moderation, _rating_record_refresh, _reopen_close, _late_close, _paste_mark_recount, _feedback_lm_touch,
_reopen_rows ([]), _reopen_mod_done (False), pm_score_kpi_line / pm_label_for_value / pm_band_distance (None),
_pm_member_previews ((None, None, None, False)), _pm_round_preview (identity).

Run:
  python3 scripts/onehr-parity/slice_midyear_2.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import datetime as _dt
import json
import math
import os
import re
import sqlite3
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-2.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-2-%s.json" % SHA)

APP_DEFS = ("_row_get", "_pm_chair_unmod_id", "_pm_chair_unmoderated", "_pm_chair_unmod_subject",
            "_pm_chair_unmod_sql", "_pm_chair_unmod_ids", "_pm_chair_delegate_barred", "_pm_default_moderator_id",
            "_pm_default_moderators", "_pm_mod_refusal", "_pm_mod_ability", "_pm_mod_off", "_pm_behalf_ability",
            "_report_part_refusal", "_calib_self_msg",
            "attach_pm_chains", "pm_period_locked_for", "pm_effective_value", "pm_next_approver", "_pm_team_mine",
            "_pm_line_actionable_by", "_pm_approver_done",
            "_store_text", "_pm_manager_has_remark", "_pm_remark_applies", "_pm_remark_missing",
            "_pm_remark_missing_msg", "_pm_moderate_commit", "_pm_manager_remark_write",
            "_behalf_part_closed", "_pm_subject_bu_names", "_pm_behalf_lines", "_pm_behalf_state",
            "_pm_behalf_drafts", "_pm_behalf_draft", "_pm_behalf_commit",
            "_agent_figure", "kpi_is_rating_line", "_rating_line_error", "_kpi_unit_key", "kpi_unit_normalise")
APP_CONSTANTS = ("_PM_CHAIR_UNMOD_WHY", "_REPORT_PART_WORDS", "PM_LINE_ORDER", "PM_BAND_ORDER", "PM_LABEL_NAMES",
                 "STORE_TEXT_REFUSAL", "_REVIEW_REMARK_MAX_WORDS", "RATING_LINE_PICK_MSG",
                 "KPI_UNIT_MAX", "KPI_UNIT_SCALES", "KPI_UNIT_GROUPS", "KPI_UNITS", "KPI_UNIT_ALIASES",
                 "_KPI_UNIT_RULES")

SCHEMA = """
CREATE TABLE users (id INTEGER PRIMARY KEY, employee_id TEXT, full_name TEXT, manager_id INTEGER);
CREATE TABLE pm_kpi_targets (id INTEGER PRIMARY KEY, subject_id INTEGER, cycle_id INTEGER, kpi_name TEXT, unit TEXT,
  rate1, rate2, rate3, rate4, rate5, status TEXT, seq INTEGER, business_group TEXT);
CREATE TABLE pm_kpi_results (kpi_target_id INTEGER UNIQUE, actual_value REAL, draft INTEGER, admin_filled INTEGER,
  removed_at TEXT);
CREATE TABLE pm_attachments (kpi_target_id INTEGER UNIQUE, draft INTEGER, removed_at TEXT);
CREATE TABLE pm_kpi_target_approvers (kpi_target_id INTEGER, seq INTEGER, approver_id INTEGER);
CREATE TABLE pm_kpi_approvals (id INTEGER PRIMARY KEY, kpi_target_id INTEGER, seq INTEGER, action TEXT,
  original_value REAL, adjusted_value REAL, justification TEXT, acted_by INTEGER, on_behalf INTEGER DEFAULT 0,
  UNIQUE(kpi_target_id, seq));
CREATE TABLE pm_kpi_moderation_drafts (kpi_target_id INTEGER, approver_id INTEGER, adjusted_value REAL,
  justification TEXT, updated_at TEXT, UNIQUE(kpi_target_id, approver_id));
CREATE TABLE pm_manager_remarks (id INTEGER PRIMARY KEY, cycle_id INTEGER, subject_id INTEGER, remark TEXT,
  submitted_at TEXT, submitted_by INTEGER, UNIQUE(cycle_id, subject_id, submitted_by));
CREATE TABLE pm_bg_config (business_group TEXT);
CREATE TABLE submission_reopens (cycle_id INTEGER, cell TEXT, actor_id INTEGER, subject_id INTEGER, closed_at TEXT,
  until_at TEXT);
"""


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def world_of(defaults, case):
    """The case's world over the cases file's defaults (the vitest file merges the same way): top-level keys replace,
    `chair` merges key by key, each line over defaults.line."""
    w = dict(defaults["world"])
    cw = case.get("world") or {}
    w.update(cw)
    w["chair"] = dict(defaults["world"]["chair"], **(cw.get("chair") or {}))
    w["lines"] = [dict(defaults["line"], **ln) for ln in w.get("lines") or []]
    return w


class _Raises(Exception):
    pass


def namespace(src, world, mutate=None):
    """Exec the picked definitions with the named shims. `mutate` = (name, old, new): one textual change to one
    definition (falsification); refused unless `old` occurs exactly once in it."""
    ch = world["chair"]

    def _chair_state(db=None):
        if ch["raises"]:
            raise RuntimeError("no app context")
        return {"chair": ch["chair"], "ticks": {"moderate": ch["moderate"]}, "delegate": ch["delegate"]}

    def pm_score_targets(db, ts, *a, **k):
        for t in ts:
            t["score"] = None

    noop = lambda *a, **k: None  # noqa: E731
    ns = {
        "re": re, "math": math, "datetime": _dt.datetime, "sqlite3": sqlite3, "json": json,
        "chair_on": lambda: ch["on"], "_chair_state": _chair_state,
        "window_closed": lambda db, cell, subject_id=None, **k: world["windowClosed"].get(cell),
        "window_state": lambda db, cell, cycle_id=None: world["windowState"].get(cell, "open"),
        "_report_takes_part": lambda db, sid, module, cycle=None: world["takesPart"],
        "leader_ability_off": lambda db, u, ability: world["abilityOff"].get(ability or "none"),
        "kpis_bu_only_ids": lambda db, cid, ids: [i for i in ids if i in world["buOnlyIds"]],
        "pm_bu_level_names": lambda db, u, cid=None: set(world["buLevelNames"]),
        "_late_held_rows": lambda *a, **k: [1] if world["lateHeld"] else [],
        "pm_review_locked": lambda db, sid, cid=None: world["reviewLocked"],
        "_pm_overall_move": lambda db, u, sid, cid, line=None: tuple(world["overallMove"]),
        "active_pm_period": lambda db: {"id": 1} if world["period"] else None,
        "ai_draft": types.SimpleNamespace(stored_text_refusal=lambda t, who="self": t in world["screened"]),
        "idp_participation": lambda db, u: (True,),
        "pm_score_targets": pm_score_targets,
        "_pm_behalf_preview": lambda db, u, sid, period=None: {"preview": True},
        "_pm_nr_attach": noop, "log_activity": noop, "_pm_nr_after_moderation": noop, "_rating_record_refresh": noop,
        "_reopen_close": noop, "_late_close": noop, "_paste_mark_recount": noop, "_feedback_lm_touch": noop,
        "_reopen_rows": lambda *a, **k: [], "_reopen_mod_done": lambda *a, **k: False,
        "pm_score_kpi_line": lambda *a, **k: None, "pm_label_for_value": lambda *a, **k: None,
        "pm_band_distance": lambda *a, **k: None, "_pm_member_previews": lambda *a, **k: (None, None, None, False),
        "_pm_round_preview": lambda v: v,
    }
    for name in src["app_order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise ValueError("mutation %r must match once in %s" % (mutate[1], name))
            seg = seg.replace(mutate[1], mutate[2])
        exec(seg, ns)
    return ns


def build_db(world):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    for p in world["users"]:
        db.execute("INSERT INTO users(id, employee_id, full_name, manager_id) VALUES (?,?,?,?)",
                   (p["id"], "P%04d" % p["id"], "Person %d" % p["id"], p["manager_id"]))
    for i, t in enumerate(world["lines"]):
        db.execute("INSERT INTO pm_kpi_targets(id, subject_id, cycle_id, kpi_name, unit, rate1, rate2, rate3, rate4, "
                   "rate5, status, seq, business_group) VALUES (?,?,1,?,?,?,?,?,?,?,?,?,'BG1')",
                   (t["id"], t["subject_id"], t["kpi_name"], t["unit"], t["rate1"], t["rate2"], t["rate3"],
                    t["rate4"], t["rate5"], t["status"], i))
        r = t.get("result")
        if r is not None:
            db.execute("INSERT INTO pm_kpi_results(kpi_target_id, actual_value, draft, admin_filled, removed_at) "
                       "VALUES (?,?,?,?,?)", (t["id"], r.get("actual_value"), r.get("draft", 0),
                                              r.get("admin_filled", 0), r.get("removed_at")))
        for s, aid in enumerate(t["chain"], start=1):
            db.execute("INSERT INTO pm_kpi_target_approvers VALUES (?,?,?)", (t["id"], s, aid))
        for s, a in enumerate(t["approvals"], start=1):
            db.execute("INSERT INTO pm_kpi_approvals(kpi_target_id, seq, action, original_value, adjusted_value, "
                       "justification, acted_by, on_behalf) VALUES (?,?,?,?,?,?,?,?)",
                       (t["id"], s, a["action"], a.get("original_value"), a.get("adjusted_value"),
                        a.get("justification"), a["acted_by"], a.get("on_behalf", 0)))
    for d in world["drafts"]:
        db.execute("INSERT INTO pm_kpi_moderation_drafts(kpi_target_id, approver_id, adjusted_value, justification) "
                   "VALUES (?,?,?,?)", (d["kpi_target_id"], d["approver_id"], d.get("adjusted_value"),
                                        d.get("justification")))
    for m in world["remarks"]:
        db.execute("INSERT INTO pm_manager_remarks(cycle_id, subject_id, remark, submitted_by) VALUES (1,?,?,?)",
                   (m["subject_id"], m["remark"], m["submitted_by"]))
    for ro in world["reopens"]:
        db.execute("INSERT INTO submission_reopens VALUES (1,?,?,?,?,?)",
                   (ro["cell"], ro["actor_id"], ro["subject_id"], ro.get("closed_at"), ro.get("until_at")))
    db.commit()
    return db


def _err(e):
    return None if e is None else {"reason": e.get("reason"), "code": e.get("code"), "msg": e.get("msg")}


def _approvals(db):
    return [[r["kpi_target_id"], r["seq"], r["action"], r["original_value"], r["adjusted_value"], r["justification"],
             r["acted_by"], r["on_behalf"]]
            for r in db.execute("SELECT * FROM pm_kpi_approvals ORDER BY kpi_target_id, seq")]


def _drafts(db):
    return [[r["kpi_target_id"], r["approver_id"], r["adjusted_value"], r["justification"]]
            for r in db.execute("SELECT * FROM pm_kpi_moderation_drafts ORDER BY kpi_target_id, approver_id")]


def _remarks(db):
    return [[r["subject_id"], r["submitted_by"], r["remark"]]
            for r in db.execute("SELECT * FROM pm_manager_remarks ORDER BY subject_id, submitted_by")]


def run_case(src, defaults, case, mutate=None):
    world = world_of(defaults, case)
    ns = namespace(src, world, mutate)
    kind = case["kind"]
    if kind == "calibSelf":
        return ns["_calib_self_msg"](case["tier"])
    if kind == "partRefusal":
        return ns["_report_part_refusal"](case["module"])
    db = build_db(world)
    u = db.execute("SELECT * FROM users WHERE id=?", (world["actor"],)).fetchone()
    sid = world["subject"]
    if kind == "chair":
        mgr = db.execute("SELECT manager_id FROM users WHERE id=?", (sid,)).fetchone()["manager_id"]
        return {"unmodId": ns["_pm_chair_unmod_id"](db),
                "unmoderated": ns["_pm_chair_unmoderated"](db, sid, mgr),
                "subject": ns["_pm_chair_unmod_subject"](db, sid),
                "sql": ns["_pm_chair_unmod_sql"](db),
                "ids": sorted(ns["_pm_chair_unmod_ids"](db)),
                "delegateBarred": ns["_pm_chair_delegate_barred"](db, mgr, world["actor"]),
                "defaultModerators": ns["_pm_default_moderators"](db, sid, mgr),
                "modRefusal": ns["_pm_mod_refusal"](db, u, sid),
                "modAbility": ns["_pm_mod_ability"](db, u, sid),
                "behalfAbility": ns["_pm_behalf_ability"](db, u, sid),
                "modOff": ns["_pm_mod_off"](db, u, sid)}
    if kind == "chain":
        ts = [dict(t) for t in db.execute("SELECT * FROM pm_kpi_targets WHERE subject_id=? ORDER BY id", (sid,))]
        ns["attach_pm_chains"](db, ts, include_drafts=case.get("includeDrafts", False))
        mine = ns["_pm_team_mine"](u, ts)
        return {"lines": [{"id": t["id"], "locked": t["locked"], "onBehalf": t["on_behalf"],
                           "hasResult": t["result"] is not None, "effectiveValue": t["effective_value"],
                           "next": t["next_approver"]["approver_id"] if t["next_approver"] else None,
                           "actionable": ns["_pm_line_actionable_by"](t, world["actor"]),
                           "display": [[d["status"], d["value"]] for d in t["chain_display"]]} for t in ts],
                "mine": [t["id"] for t in mine],
                "approverDone": ns["_pm_approver_done"](u, mine),
                "periodLocked": ns["pm_period_locked_for"](db, 1, sid)}
    if kind == "moderate":
        res, err = ns["_pm_moderate_commit"](db, u, case["kid"], case.get("raw"), case.get("justification"),
                                             case.get("requireRemark", False))
        out = {"ok": bool(res and res.get("ok")), "err": _err(err), "approvals": _approvals(db), "drafts": _drafts(db)}
        if res:
            out["result"] = {"locked": res["locked"], "effectiveValue": res["effective_value"],
                             "justification": res["justification"]}
        return out
    if kind == "remark":
        res, err = ns["_pm_manager_remark_write"](db, u, {"id": 1}, sid, case["remark"])
        return {"ok": bool(res and res.get("ok")), "err": _err(err), "remarks": _remarks(db)}
    if kind == "behalfState":
        lines, why = ns["_pm_behalf_state"](db, u, sid)
        return {"lineIds": [t["id"] for t in lines], "why": why}
    if kind == "behalfDraft":
        res, err = ns["_pm_behalf_draft"](db, u, sid, case["kid"], case.get("raw"))
        return {"ok": res is not None, "err": _err(err), "drafts": _drafts(db)}
    if kind == "behalfCommit":
        res, err = ns["_pm_behalf_commit"](db, u, sid)
        return {"result": res, "err": _err(err), "approvals": _approvals(db), "drafts": _drafts(db)}
    raise ValueError("unknown kind %r" % kind)


def derive(src, cases, mutate=None):
    out = {}
    for c in cases["cases"]:
        try:
            out[c["id"]] = run_case(src, cases["defaults"], c, mutate)
        except Exception as exc:  # noqa: BLE001 -- under a mutation, a raise is a changed answer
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
    with open(CASES_PATH) as f:
        cases = json.load(f)
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_2.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src),
           "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        with open(FIXTURE_PATH) as f:
            old = json.load(f)
        if old.get("results") != doc["results"] or old.get("provenance") != doc["provenance"]:
            print("slice midyear 2 fixture differs from a fresh derive")
            return 1
        print("slice midyear 2 fixture matches (%d cases)" % len(doc["results"]))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
