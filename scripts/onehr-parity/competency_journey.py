"""Record what OneHR's own functions say around the competency card: the agent's lines, the left panel's queue, the
step bar and the check before submitting. The functions are read out of app.py and run on invented people; everything
they would read from a database is a stand-in below. Nothing else of OneHR runs.
Usage: python3 scripts/onehr-parity/competency_journey.py <OneHR checkout> [commit]"""
import json
import pathlib
import re
import subprocess
import sys

root = sys.argv[1]
commit = sys.argv[2] if len(sys.argv) > 2 else "30b0b8e3"
lines = subprocess.run(["git", "-C", root, "show", commit + ":app.py"], check=True, capture_output=True,
                       text=True).stdout.split("\n")


def source(name):
    start = next(i for i, l in enumerate(lines) if re.match(r"(def %s\(|%s\s*=)" % (name, name), l))
    end = start + 1
    while end < len(lines) and (not lines[end] or lines[end][0] in " )}]"):
        end += 1
    return "\n".join(lines[start:end])


case = {}


class Db:   # the one query of the opening: how many different competencies they have
    def execute(self, sql, _args):
        assert "COUNT(DISTINCT s.title) FROM tc_assignments" in sql, sql
        return self

    def fetchone(self):
        return [len({i["title"] for g in case["groups"] for i in g["items"]})]


def overview(_db, _u):
    items = [i for g in case["groups"] for i in g["items"]]
    if not items:
        return None
    return {"data": {"groups": case["groups"], "total": len(items), "status": case["status"],
                     "answered": sum(1 for i in items if i["answer"]),
                     "focus_assignment_id": next((i["assignment_id"] for i in items if not i["answer"]), None)}}


def context(_db, _u, create=False):
    if not any(g["items"] for g in case["groups"]):
        return None
    return {"editable": case["status"] == "pending", "groups": [
        {"name": g["category"], "rows": [dict(i, proficiency_description=i["detail"]) for i in g["items"]]}
        for g in case["groups"]],
        "rows": [dict(i, skill_category=g["category"]) for g in case["groups"] for i in g["items"]]}


space = {
    "_competency_overview": overview, "_tc_context": context, "active_cycle_id": lambda _db: 1,
    "_competency_overall_note": lambda _db, _u: case["remark"],
    "_tc_remark_gate": lambda _db, _u, _c: {"required": True, "written": bool(case["remark"].strip())},
    "_journey_idp_locked": lambda _st: False, "_journey_year_end": lambda _st: True,
    "_journey_note_subject": lambda *_a: 1, "_journey_window_note": lambda *_a: case["window"] and case["window"]["note"],
    "window_state": lambda *_a: case["window"]["state"], "window_dates": lambda *_a: (None, None),
    "_journey_parts_left": lambda _st, _x: [(p, p) for p in case["left"]], "_widget_focus_render": lambda s: s,
    "welcome_identity": lambda _u: {"first_name": "Employee"}, "_review_manages": lambda *_a: False,
    "_signoff_nobody": lambda *_a: case["nobody"], "_journey_signed_stage": lambda *_a: "competency",
    "_row_get": lambda r, k: r.get(k), "_JOURNEY_STAGE_CELL": {"competency": "tc_self"},
    "_tc_unanswered": lambda _db, _u: [i["title"] for g in case["groups"] for i in g["items"] if not i["answer"]],
    "_name_initials": lambda _n: "", "_journey_kpi_bu_only": lambda _st: False,
}
for name in ("_SWITCH_PART_WORD", "_SWITCH_KPI_CHIPS", "_SWITCH_STEP_ITEMS", "_TEAM_UP_NEXT", "_SIGNOFF_CARD",
             "_SIGNOFF_STAGES", "_SIGNOFF_ALREADY", "_SIGNOFF_NOBODY", "_tc_comp_pages", "_journey_nav_items_base",
             "_switch_open_chips", "_switch_facts", "_journey_switch_line", "_journey_short_opening", "_nq_key",
             "_nq_build", "_mine_queue", "_journey_tm_steps", "_signoff_meta", "_signoff_already", "_signoff_preview",
             "_journey_after_signoff_reply", "_tc_incomplete_line", "_tc_justify_gate", "_tc_developing",
             "_REMARK_QUESTION_MARK", "_tc_remark_question", "_signoff_ready_line"):
    exec(source(name), space)

TITLES = [("Core", "Skill A"), ("Core", "Skill B"), ("Leadership", "Skill C"), ("Technical", "Skill D"),
          ("Technical", "Skill E"), ("Technical", "Skill F"), ("Technical", "Skill G")]


def groups(count, answers, levels=2):
    out, n = [], 0
    for category, title in TITLES[:count]:
        if not out or out[-1]["category"] != category:
            out.append({"category": category, "items": []})
        for level in range(levels):
            answer = answers[n] if n < len(answers) else None
            n += 1
            out[-1]["items"].append({"assignment_id": n, "title": title, "is_future": bool(level), "answer": answer,
                                     "detail": "Shows the work of kind %d in most weeks, without help." % n})
    return out


CLOSED = {"state": "closed", "note": "The competency self-assessment closed on 20 Oct 2026, 18:00."}
SOON = {"state": "not_open", "note": "The competency self-assessment opens on 15 Oct 2026, 09:00."}
PLAN, BOTH = ["Career Plan"], ["360 Feedback", "Career Plan"]


def setup(name, count, answers, remark="", status="pending", window=None, left=PLAN, nobody=False, levels=2):
    return {"name": name, "groups": groups(count, answers, levels), "remark": remark, "status": status,
            "window": window, "left": left, "nobody": nobody}


yes, no = "yes", "no"
cases = [
    setup("nothing assigned", 0, []), setup("one, untouched", 1, []), setup("one level only", 1, [], levels=1),
    setup("two, untouched", 2, [], left=BOTH), setup("seven, untouched", 7, []),
    setup("half of one page", 5, [yes]), setup("one page done", 5, [yes, no]),
    setup("a later page done first", 5, [None, None, yes, yes]), setup("all but the last", 5, [yes] * 9, "My words"),
    setup("all answered, no remark", 5, [yes, no] * 5), setup("all answered, blank remark", 2, [no] * 4, "  \n"),
    setup("both levels shown", 3, [yes, yes, yes, no, yes, yes]), setup("today's level only, all shown", 2, [yes, yes], levels=1),
    setup("all in", 5, [yes, no] * 5, "My words", left=["KPI check-in"] + BOTH),
    setup("submitted", 5, [yes, no] * 5, "My words", "submitted", left=BOTH),
    setup("submitted, nothing left", 2, [yes] * 4, "My words", "submitted", left=[]),
    setup("nobody reviews it", 2, [yes] * 4, "My words", nobody=True),
    setup("nobody reviews it, submitted", 2, [yes] * 4, "My words", "submitted", left=["KPI check-in"] + BOTH, nobody=True),
    setup("closed, half done", 5, [yes, no, yes], window=CLOSED), setup("not open yet", 5, [], window=SOON),
]

def saved(db, user):
    """The reply to the card's Save, in the order the journey turn picks it."""
    titles = space["_tc_unanswered"](db, user)
    if not case["groups"] or case["status"] != "pending" or case["window"]:
        return None
    if titles:
        return space["_tc_incomplete_line"](titles, remark_in=bool(case["remark"].strip()))
    if not case["remark"].strip():
        return space["_tc_remark_question"](db, user, 1)
    return space["_signoff_ready_line"]("competency", lead="Your remark is in and every competency is answered")


row = lambda i: i and {"id": i["id"], "name": i["name"], "line": i["line"], "state": i["state"]}
for want in cases:
    case = want
    db, user, st = Db(), {"id": 1}, {}
    line = lambda r: {"say": r[0], "chips": r[1]}
    queue = space["_mine_queue"](space["_journey_nav_items_base"](db, user, "competency"))
    nav = space["_journey_nav_items_base"](db, user, "competency")
    done = case["status"] == "submitted"
    steps = space["_journey_tm_steps"](db, user, [{"key": "competency", "module": "tm", "state": "done" if done else "open"}],
                                       "competency")
    pre = space["_signoff_preview"](db, user, 1, "competency")
    after = {"type": "competency_confirm", "done": space["_signoff_meta"]("competency_confirm", nobody=case["nobody"])[1]}
    want["want"] = {
        "opening": line(space["_journey_short_opening"](db, user, 1, st, "competency")),
        "switch": line(space["_journey_switch_line"](db, user, 1, st, "competency")),
        "here": line(space["_journey_switch_line"](db, user, 1, st, "competency", here=True)),
        "queue": queue and {
            "progress": nav["prog_text"], "on": row(queue["on"]), "prev": row(queue["prev"]), "next": row(queue["next"]),
            "start": row(queue["start"]), "up": [row(i) for i in queue["up"]], "more": [row(i) for i in queue["more"]],
            "segs": queue["segs"], "keys": [{"state": k["state"], "n": k["n"], "label": k["label"]} for k in queue["keys"]],
            "done": [row(i) for l in queue["lists"] for i in l["items"]]},
        "steps": [{"key": s["key"], "label": s["label"], "done": s["done"], "current": bool(s.get("current")),
                   "tip": s["tip"]} for s in steps[0]["steps"]] if steps else [],
        "signOff": {k: pre[k] for k in ("ready", "already", "blockers", "todo", "title", "detail", "confirm", "done")},
        "saved": saved(db, user),
        "after": line(space["_journey_after_signoff_reply"](db, user, st, "competency", after)),
    }

out = pathlib.Path(__file__).parents[2] / "test/fixtures/onehr/competency-journey-golden.json"
out.write_text(json.dumps({"commit": commit, "cases": cases}, indent=1, ensure_ascii=False) + "\n")
print(len(cases), "cases", out.stat().st_size, "bytes")
