"""Mid-Year slice 7d: the journey agent's system prompt, run as OneHR's REAL code.

OneHR's `_journey_agent_system` (app.py 78704), `_journey_oneway_prompt` (78673), `s27_mail_words` (72871) with `_S27_MAIL_OFF`,
`_journey_gradeh_prompt` (78230), `_fb_remark_why` (77333), `_journey_idp_locked` (77702), `_CHAIR_MINE_BRIEF`, `_WIDGET_HERE_LINE`,
`_JOURNEY_STATE_WORD` and `_AGENT_SCOPE_GUARD` at the baseline are exec'd in a sandbox. Every database-bound hook is a stub that
reads the case (the stage rail, the stage task, the memory, the CSF line, the leader views, ...), so the cases drive every branch.

Run:
  python3 scripts/onehr-parity/slice_midyear_7d.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-7d.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-7d-%s.json" % SHA)

APP_DEFS = ("_journey_agent_system", "_journey_oneway_prompt", "s27_mail_words", "_journey_gradeh_prompt", "_fb_remark_why",
            "_journey_idp_locked", "_journey_year_end")
APP_CONSTANTS = ("_S27_MAIL_OFF", "_CHAIR_MINE_BRIEF", "_WIDGET_HERE_LINE", "_JOURNEY_STATE_WORD", "_AGENT_SCOPE_GUARD",
                 "REVIEW_STATE_OFF", "REVIEW_STATE_LATER", "REVIEW_STATE_OPEN", "REVIEW_STATE_WAITING", "REVIEW_STATE_DONE")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


class _Row(dict):
    pass


def namespace(src, ctx, mutate=None):
    """Exec the picked definitions with the case's hooks. `mutate` = (name, old, new): one textual change to one definition."""
    c = ctx

    def hist(db, uid):
        return bool(c.get("history"))

    ns = {
        "re": re, "json": json, "sqlite3": __import__("sqlite3"),
        "_is_year_end": lambda period: bool(c.get("yearEnd")),
        "welcome_identity": lambda u: {"first_name": c["user"]["firstName"]},
        "_journey_live_stages": lambda st: c["liveStages"],
        "_journey_chat_stage_keys": lambda st: c["chatKeys"],
        "career27_ye": lambda db: bool(c.get("career27Ye")),
        "_mfa_security_shown": lambda db, u: bool(c.get("mfaShown")),
        "history_cycles": hist,
        "s27_cycle_exists": lambda db: bool(c.get("s27CycleExists")),
        "active_cycle_id": lambda db: 5 if c.get("hasCid", True) else None,
        "_s27_flow_active": lambda db, cid: bool(c.get("flowActive")),
        "has_app_context": lambda: True,
        "s27_email_on": lambda: bool(c.get("mailOn")),
        "_journey_stage_task": lambda db, u, st, a, f: c["stageTask"],
        "gradeh_audiences": lambda db, u: list(c.get("gradehAud") or []),
        "_journey_leader_views": lambda db, u: list(c.get("leaderViews") or []),
        "_late_note_for": lambda db, u, a, s: ({"until": c["lateUntil"]} if c.get("lateUntil") else None),
        "_journey_note_subject": lambda db, u, a: None,
        "_VIEW_SHORT": dict(c.get("viewShort") or {}),
        "_view_short": lambda db, u, v: (c.get("viewShort") or {})[v],
        "_review_manages": lambda db, u: bool(c.get("manages")),
        "_review_manages_team": lambda db, u: bool(c.get("managesTeam")),
        "_journey_memory": lambda db, u: c.get("memory"),
        "is_chair": lambda u: bool(c.get("isChair")),
        "_fb_step": lambda db, u, cid, aid: dict(c["fb"][str(aid)]),
        "_feedback_assignments": lambda db, u, cid: [{"assignment_id": r["assignmentId"], "name": r["name"], "status": r["status"]}
                                                      for r in c.get("feedbackAssignments") or []],
    }

    class _CSFK:
        @staticmethod
        def agent_line(db, u):
            return c.get("csfLine")
    ns["CSFK"] = _CSFK
    for name in src["order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise SystemExit("mutation target not unique in %s: %r" % (name, mutate[1]))
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, "<%s>" % name, "exec"), ns)
    return ns


def _user(c):
    u = c["user"]
    return {"id": 1, "full_name": u["fullName"], "job_title": u["jobTitle"], "job_grade": u["jobGrade"],
            "department": u["department"], "business_group": u["businessGroup"]}


def derive(src, cases, mutate=None):
    out = {}
    for c in cases["cases"]:
        k = c["kind"]
        ns = namespace(src, c, mutate)
        if k == "prompt":
            st = {"period": c.get("period"), "stages": c["stages"], "participant": c.get("participant", True)}
            jus = c.get("justSubmitted")
            js = c.get("justSaved")
            out[c["id"]] = ns["_journey_agent_system"](
                None, _user(c), st, c["activeStage"], c.get("focusSubject"), bool(c.get("isOpener")),
                {"kind": js["kind"], "name": js["name"], "id": js["id"]} if js else None,
                {"type": jus.get("type"), "label": jus["label"]} if jus else None)
        elif k == "gradeh":
            out[c["id"]] = ns["_journey_gradeh_prompt"](c["aud"], dept=c["dept"])
        elif k == "oneway":
            out[c["id"]] = ns["_journey_oneway_prompt"](None, None)
        elif k == "mail":
            out[c["id"]] = ns["s27_mail_words"](c["text"])
        elif k == "idp":
            out[c["id"]] = ns["_journey_idp_locked"]({"participant": c.get("participant", True), "stages": c["stages"]})
        elif k == "fbwhy":
            out[c["id"]] = ns["_fb_remark_why"](c["reason"], c["name"])
        else:
            raise SystemExit("unknown kind " + k)
    return out


def provenance(src):
    return {"onehrCommit": SHA, "fileSha256": src["fileSha256"],
            "definitions": {"%s@%s" % (n, SHA): {"file": "app.py", "line": src["app"][n][0],
                                                  "sourceSha256": slice_a.sha256(src["app"][n][1])} for n in src["order"]}}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args(argv)
    src = load(args.repo)
    with open(CASES_PATH) as f:
        cases = json.load(f)
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_7d.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src),
           "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        with open(FIXTURE_PATH) as f:
            old = json.load(f)
        if any(old.get(k) != doc[k] for k in ("results", "provenance")):
            print("slice midyear 7d fixture differs from a fresh derive")
            return 1
        print("slice midyear 7d fixture matches (%d cases)" % len(doc["results"]))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
