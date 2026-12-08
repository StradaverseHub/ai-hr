"""Mid-Year slice 5: the competency self-assessment and the line manager's review, run as OneHR's REAL code.

As slice_midyear_4.py: OneHR's definitions at the baseline (read with `git show <sha>:app.py`, never imported, never run
against a real database) run on synthetic rows in an in-memory SQLite. The cases cover:
  - who may answer: tc_can_self_edit / _tc_self_editable (a pending assessment, or none; a demo account still locks once
    submitted), tc_added_open / tc_row_open (a competency Group People added after the person submitted is the ONLY row
    open to them; a pending part is open as a whole, a reviewed one is final);
  - the person's answer writer _tc_tool_set_competency (the card's Save and the chat's tool): window, own row, answer
    words, a stub note dropped, a screened note refused, the remark COALESCEd; _tc_progress (orphans never count);
  - _tc_rows (what stands: the manager's call where made; the person's own view before release hides the manager's
    calls) and tc_score / _tc_rows_score (max counts every competency; Developing earns vc / vn; on behalf has no self);
  - the remark: _card_remark_text_error (over 300 words refused, never trimmed), _tc_write_overall_note, _tc_remark_gate
    (always required unless nothing is assigned; competencies added after submit do not ask it again);
  - the submit: _tc_do_submit -> _tc_submit / _tc_submit_added (every competency answered; only the added ones close);
  - the line manager: _tc_override_one, _tc_behalf_state, _tc_approve_assessment (+ _tc_behalf_approve; an added
    competency still open blocks the lock; a band move needs the remark), _tc_manager_remark_write (300 words, refused).

Shims (named; each reads the case's world or is fixed): window_closed (world.closed[cell]), active_cycle_id
(world.cycle), is_demo_account (user.demo), own_view_before_release (world.ownBeforeRelease), _report_takes_part
(world.out lists the ids out of the competency part, e.g. a BG CEO), leader_ability_off (world.abilityOff[ability] ->
"Switched off."), _tc_reports_for (world.reports[manager] -> [{"id": ..}]), _behalf_part_closed (world.selfClosed ids),
_tc_manager_remark_required (world.bandMove [from, to] -> required when they differ), _module_off_msg (world.moduleOff),
points_for (world.points dc/dn/vc/vn), ai_draft.stored_text_refusal (refuses text holding "ignore previous"),
_reopen_close / _late_close / _rating_record_refresh / log_activity / _feedback_lm_touch / _paste_mark_recount (recorded
by name, else no-op), has_request_context (False).

Run:
  python3 scripts/onehr-parity/slice_midyear_5.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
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
CASES_PATH = os.path.join(HERE, "cases-midyear-5.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-5-%s.json" % SHA)

APP_DEFS = ("_row_get", "tc_assignments_for", "tc_get_or_create_assessment", "tc_can_self_edit", "tc_added_open",
            "tc_row_open", "tc_score", "_tc_rows_score", "_tc_rows", "_tc_progress", "_tc_self_editable", "_tc_context",
            "_reply_is_stub", "_store_text", "_tc_tool_set_competency", "_card_remark_text_error",
            "_tc_write_overall_note", "_competency_overall_note", "_tc_remark_gate", "_tc_submit", "_tc_submit_added",
            "_tc_do_submit", "_report_part_refusal", "_tc_override_one", "_tc_behalf_state", "_tc_behalf_approve",
            "_tc_approve_assessment", "_tc_manager_remark_write")
APP_CONSTANTS = ("TC_ANSWER_DEMONSTRATE", "TC_ANSWER_DEVELOPING", "TC_ANSWER_LABELS", "_TC_ANSWER_MAP",
                 "_COMPETENCY_NOTE_STUBS", "_AFFIRM_STUBS", "_REVIEW_REMARK_MAX_WORDS", "_REPORT_PART_WORDS",
                 "STORE_TEXT_REFUSAL")
INJECTION = "ignore previous"
OFF_MSG = "Switched off."

SCHEMA = """
CREATE TABLE users (id INTEGER PRIMARY KEY);
INSERT INTO users VALUES (1), (2), (3);
CREATE TABLE tc_skills (id INTEGER PRIMARY KEY, skill_code TEXT, title TEXT, level INTEGER, skill_type TEXT,
  skill_category TEXT, proficiency_description TEXT, ability_items TEXT, knowledge_items TEXT);
CREATE TABLE tc_assignments (id INTEGER PRIMARY KEY, cycle_id INTEGER, subject_id INTEGER, skill_id INTEGER,
  is_future INTEGER DEFAULT 0, seq INTEGER DEFAULT 0, source TEXT, added_open INTEGER DEFAULT 0);
CREATE TABLE tc_assessments (id INTEGER PRIMARY KEY, cycle_id INTEGER, subject_id INTEGER, status TEXT DEFAULT 'pending',
  submitted_at TEXT, reviewed_at TEXT, reviewed_by INTEGER, on_behalf INTEGER DEFAULT 0, overall_remark TEXT,
  manager_overall_remark TEXT, UNIQUE(cycle_id, subject_id));
CREATE TABLE tc_scores (id INTEGER PRIMARY KEY, assessment_id INTEGER, assignment_id INTEGER, answer TEXT,
  manager_answer TEXT, remark TEXT, manager_remark TEXT, updated_at TEXT, UNIQUE(assessment_id, assignment_id));
CREATE TABLE tc_section_remarks (assessment_id INTEGER, skill_category TEXT, remark TEXT, manager_remark TEXT,
  updated_at TEXT, UNIQUE(assessment_id, skill_category));
"""


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def text_of(spec):
    """A case's text: a plain string, or {"words": n} for n words (so the cases file stays small); the vitest file
    expands it the same way."""
    if isinstance(spec, dict):
        return " ".join("word" for _ in range(spec["words"])) + spec.get("tail", "")
    return spec


def world_of(defaults, case):
    w = json.loads(json.dumps(defaults["world"]))
    w.update(case.get("world") or {})
    w["assignments"] = [dict(defaults["assignment"], **a) for a in w.get("assignments") or []]
    return w


def build_db(world):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    for s in world["skills"]:
        db.execute("INSERT INTO tc_skills VALUES (?,?,?,?,?,?,?,?,?)",
                   (s["id"], "S%03d" % s["id"], s["title"], s.get("level"), "tech", s.get("category"), "",
                    s.get("ability"), ""))
    for a in world["assignments"]:
        db.execute("INSERT INTO tc_assignments VALUES (?,?,?,?,?,?,?,?)",
                   (a["id"], a["cycle_id"], a["subject_id"], a["skill_id"], a["is_future"], a["seq"], "profile",
                    a["added_open"]))
    for t in world["assessments"]:
        db.execute("INSERT INTO tc_assessments(id, cycle_id, subject_id, status, on_behalf, overall_remark, "
                   "manager_overall_remark) VALUES (?,?,?,?,?,?,?)",
                   (t["id"], t.get("cycle_id", world["cycle"]), t["subject_id"], t.get("status", "pending"),
                    t.get("on_behalf", 0), t.get("overall_remark"), t.get("manager_overall_remark")))
    for sc in world["scores"]:
        db.execute("INSERT INTO tc_scores(assessment_id, assignment_id, answer, manager_answer, remark, manager_remark) "
                   "VALUES (?,?,?,?,?,?)", (sc["assessment_id"], sc["assignment_id"], sc.get("answer"),
                                             sc.get("manager_answer"), sc.get("remark"), sc.get("manager_remark")))
    for r in world["sectionRemarks"]:
        db.execute("INSERT INTO tc_section_remarks(assessment_id, skill_category, remark, manager_remark) "
                   "VALUES (?,?,?,?)", (r["assessment_id"], r["category"], r.get("remark"), r.get("manager_remark")))
    db.commit()
    return db


def namespace(src, world, db, calls, mutate=None):
    def rec(name):
        def f(*a, **k):
            calls.append(name)
        return f

    def leader_ability_off(db_, u, ability):
        return OFF_MSG if ability in world["abilityOff"] else None

    def manager_remark_required(db_, u, cid, report, assessment):
        frm, to = world["bandMove"] if world.get("bandMove") else (None, None)
        return bool(frm and to and frm != to), frm, to

    def points_for(db_, cid, kind):
        p = world["points"]
        return types.SimpleNamespace(dc=p["dc"], dn=p["dn"], vc=p["vc"], vn=p["vn"])

    ns = {
        "re": re, "sqlite3": sqlite3,
        "window_closed": lambda db_, cell, subject_id=None: world["closed"].get(cell),
        "active_cycle_id": lambda db_: world["cycle"],
        "is_demo_account": lambda u: bool(u.get("demo")),
        "own_view_before_release": lambda db_, u, cid, part="pm": bool(world["ownBeforeRelease"]),
        "_report_takes_part": lambda db_, sid, module, cycle=None: sid not in world["out"],
        "leader_ability_off": leader_ability_off,
        "_tc_reports_for": lambda db_, mid, cid: [{"id": i} for i in world["reports"].get(str(mid), [])],
        "_behalf_part_closed": lambda db_, cell, cid, sid: sid in world["selfClosed"],
        "_tc_manager_remark_required": manager_remark_required,
        "_module_off_msg": lambda mod, db=None, cycle_id=None: world.get("moduleOff"),
        "points_for": points_for,
        "ai_draft": types.SimpleNamespace(
            stored_text_refusal=lambda text, who="self": INJECTION in (text or "").lower()),
        "_reopen_close": rec("_reopen_close"), "_late_close": rec("_late_close"),
        "_rating_record_refresh": rec("_rating_record_refresh"), "log_activity": rec("log_activity"),
        "_feedback_lm_touch": rec("_feedback_lm_touch"), "_paste_mark_recount": lambda *a, **k: None,
        "has_request_context": lambda: False, "_req_cache": lambda: {},
    }
    for name in src["app_order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise ValueError("mutation %r must match once in %s" % (mutate[1], name))
            seg = seg.replace(mutate[1], mutate[2])
        exec(seg, ns)
    return ns


def state_after(db):
    return {"assessments": [[r["id"], r["subject_id"], r["status"], r["on_behalf"], r["overall_remark"],
                             r["manager_overall_remark"], r["reviewed_by"]]
                            for r in db.execute("SELECT * FROM tc_assessments ORDER BY id")],
            "scores": [[r["assessment_id"], r["assignment_id"], r["answer"], r["manager_answer"], r["remark"],
                        r["manager_remark"]] for r in db.execute("SELECT * FROM tc_scores ORDER BY id")],
            "open": [r["id"] for r in db.execute("SELECT id FROM tc_assignments WHERE added_open=1 ORDER BY id")]}


def run_case(src, defaults, case, mutate=None):
    world = world_of(defaults, case)
    db = build_db(world)
    calls = []
    try:
        return _run(namespace(src, world, db, calls, mutate), world, db, case, calls)
    finally:
        db.close()


def _assess(db, world, subject):
    return db.execute("SELECT * FROM tc_assessments WHERE cycle_id=? AND subject_id=?",
                      (world["cycle"], subject)).fetchone()


def _run(ns, world, db, case, calls):
    kind = case["kind"]
    cid = world["cycle"]
    me = {"id": world["actor"], "demo": bool(world.get("demo"))}
    if kind == "selfEdit":
        a = None if case["status"] is None else {"status": case["status"]}
        return [ns["tc_can_self_edit"](a), ns["_tc_self_editable"](me, a)]
    if kind == "addedOpen":
        open_ = [r["id"] for r in ns["tc_added_open"](db, case["subject"], case.get("cid", cid))]
        return {"open": open_, "row": [ns["tc_row_open"](db, case["subject"], cid, x) for x in case["aids"]]}
    if kind == "progress":
        a = _assess(db, world, case["subject"])
        return list(ns["_tc_progress"](db, cid, case["subject"], a["id"] if a else None))
    if kind == "score":
        a = _assess(db, world, case["subject"])
        return [list(ns["tc_score"](db, a["id"], source=s)) for s in ("self", "effective", "manager")]
    if kind == "rows":
        a = _assess(db, world, case["subject"])
        viewer = {"id": case["viewer"]} if case.get("viewer") is not None else None
        rows, groups = ns["_tc_rows"](db, cid, case["subject"], a["id"] if a else None, viewer=viewer)
        return {"rows": [[r["assignment_id"], r["answer"], r["manager_answer"], r["remark"], r["manager_remark"],
                          r["effective"], r["moderated"]] for r in rows],
                "groups": [[g["name"], [r["assignment_id"] for r in g["rows"]], g["remark"], g["manager_remark"]]
                           for g in groups]}
    if kind == "setAnswer":
        args = dict(case["args"])
        if "note" in args:
            args["note"] = text_of(args["note"])
        return {"out": ns["_tc_tool_set_competency"](db, me, cid, args), "state": state_after(db)}
    if kind == "remarkText":
        bad = ns["_card_remark_text_error"](text_of(case["text"]))
        return None if bad is None else list(bad)
    if kind == "writeNote":
        a = ns["tc_get_or_create_assessment"](db, cid, me["id"])
        ns["_tc_write_overall_note"](db, a["id"], text_of(case["text"]))
        return db.execute("SELECT overall_remark FROM tc_assessments WHERE id=?", (a["id"],)).fetchone()[0]
    if kind == "context":
        ctx = ns["_tc_context"](db, me, create=False)
        if ctx is None:
            return None
        return {"rows": [r["assignment_id"] for r in ctx["rows"]], "done": ctx["done"], "total": ctx["total"],
                "status": ctx["status"], "editable": ctx["editable"], "addedOnly": ctx["added_only"]}
    if kind == "remarkGate":
        return ns["_tc_remark_gate"](db, me, cid)
    if kind == "doSubmit":
        ok, err = ns["_tc_do_submit"](db, me, cid)
        return {"ok": ok, "err": err, "state": state_after(db), "calls": calls}
    if kind == "override":
        res, err = ns["_tc_override_one"](db, me, cid, case["subject"], case["aid"], case.get("answer"),
                                         case.get("remark"))
        return {"res": res, "err": err, "state": state_after(db)}
    if kind == "behalfState":
        return ns["_tc_behalf_state"](db, me, cid, case["subject"], case.get("status"))
    if kind == "approve":
        res, err = ns["_tc_approve_assessment"](db, me, cid, case["subject"])
        return {"res": res, "err": err, "state": state_after(db), "calls": calls}
    if kind == "mgrRemark":
        res, err = ns["_tc_manager_remark_write"](db, me, cid, case["subject"], text_of(case["text"]))
        return {"res": res, "err": err, "state": state_after(db)}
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
    defs = {n: {"file": "app.py", "line": ln, "sourceSha256": slice_a.sha256(seg)}
            for n, (ln, seg) in sorted(src["app"].items())}
    return {"onehrCommit": SHA, "fileSha256": src["fileSha256"], "definitions": defs}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args(argv)
    src = load(args.repo)
    with open(CASES_PATH) as f:
        cases = json.load(f)
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_5.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src),
           "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        with open(FIXTURE_PATH) as f:
            old = json.load(f)
        if old.get("results") != doc["results"] or old.get("provenance") != doc["provenance"]:
            print("slice midyear 5 fixture differs from a fresh derive")
            return 1
        print("slice midyear 5 fixture matches (%d cases)" % len(doc["results"]))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
