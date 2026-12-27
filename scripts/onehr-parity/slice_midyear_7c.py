"""Mid-Year slice 7c (journey agent: intro steps and start picker): OneHR's REAL welcome code at the baseline, run on synthetic worlds.

OneHR's definitions (`git show <sha>:app.py`, never imported, never run against a database) -- _is_year_end,
_journey_year_end, kpi_note_for, _journey_kpi_bu_only, _journey_gradeh_welcome, _journey_oneway_welcome,
_journey_tbox_welcome, _journey_intro_steps / _starts / _offer / _start_pick / _named / _span / _holding / _stored /
_pending / _answer / _steer / _left, _journey_pick_norm -- run with the tables and regexes from midyear-journey-source.json
(itself generated from the same source by gen_midyear_journey.py) and named shims that read the case's world. Everything a
shim answers is a fact about the person, the cycle or the transcript (the TS port takes the same facts); the rules that
build, hold, pick and steer are OneHR's own code.

World: period, live (stage rows with bu_only), chat (stage keys that run in chat), firstName, manages, cycle, s27Flow,
mailOff, ghAud, ghDept, tboxNamed, tboxScopes, isChair, buceoSeat, early, csfStep, transcript (rows
{role, content, stage, chips}: chips is the raw quick_replies column of an agent line). The screen shim treats a message
containing "ignore all previous instructions" as screened (the TS test uses the real screen on the same phrase).
`_journey_intro_start_reply` is not extracted (it needs the request, jsonify and database writes); its decision is TS only.

Run: python3 scripts/onehr-parity/slice_midyear_7c.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import re
import sys
from types import SimpleNamespace

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-7c.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-7c-cc994df2.json")
SOURCE_PATH = os.path.join(HERE, "..", "..", "packs", "performance", "onehr", "midyear-journey-source.json")

APP_DEFS = ("_is_year_end", "_journey_year_end", "kpi_note_for", "_journey_kpi_bu_only", "_journey_gradeh_welcome",
            "_journey_oneway_welcome", "_journey_tbox_welcome", "_journey_intro_steps", "_journey_intro_starts",
            "_journey_intro_offer", "_journey_intro_start_pick", "_journey_intro_named", "_journey_intro_span",
            "_journey_intro_holding", "_journey_intro_stored", "_journey_intro_pending", "_journey_intro_answer",
            "_journey_intro_steer", "_journey_intro_left", "_journey_pick_norm")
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
    def __init__(self, rows):
        self.rows = rows

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def __iter__(self):
        return iter(self.rows)


class FakeDb:
    """The reads the welcome code makes: the latest agent line's chips, the head line, every agent line, the BU CEO seat."""

    def __init__(self, w):
        self.w = w

    def execute(self, sql, params=()):
        s = " ".join(sql.split())
        t = self.w["transcript"]
        if s.startswith("SELECT quick_replies FROM pm_review_chat") and "role='agent'" in s and "DESC LIMIT 1" in s:
            agents = [m for m in t if m["role"] == "agent"]
            return _Cur([(agents[-1].get("chips"),)] if agents else [])
        if s.startswith("SELECT content FROM pm_review_chat") and "ORDER BY id LIMIT 1" in s:
            return _Cur([(t[0]["content"],)] if t else [])
        if s.startswith("SELECT content FROM pm_review_chat") and "role='agent'" in s:
            return _Cur([(m["content"],) for m in t if m["role"] == "agent"])
        if s.startswith("SELECT 1 FROM buceo_seats"):
            return _Cur([(1,)] if self.w["buceoSeat"] else [])
        raise AssertionError("unexpected read: %s" % s)


def namespace(w, tables, src, mutate=None):
    def mail_words(text):
        if not text or not w["mailOff"]:
            return text
        for on_, off_ in tables["_S27_MAIL_OFF"]:
            text = text.replace(on_, off_)
        return text

    def screen(msg):
        return "injection" if "ignore all previous instructions" in (msg or "").lower() else None

    g = {
        "re": re, "json": json, "REVIEW_STATE_DONE": "done",
        "_journey_live_stages": lambda st: w["live"], "_journey_chat_stage_keys": lambda st: w["chat"],
        "welcome_identity": lambda u: {"first_name": w["firstName"]},
        "_review_manages": lambda db, u: w["manages"],
        "active_cycle_id": lambda db: 1 if w["cycle"] else None,
        "_s27_flow_active": lambda db, cid: w["s27Flow"], "s27_mail_words": mail_words,
        "gradeh_audiences": lambda db, u: set(w["ghAud"]),
        "_journey_leader_views": lambda db, u: {"dept"} if w["ghDept"] else set(),
        "calib_tbox_named": lambda db, uid: w["tboxNamed"], "calib_tbox_scopes": lambda db, uid: w["tboxScopes"],
        "is_chair": lambda u: w["isChair"], "quick_start_early_sentence": lambda db, u: w["early"],
        "CSFK": SimpleNamespace(intro_step=lambda db, u: w["csfStep"]),
        "ai_draft": SimpleNamespace(screen_message=screen),
        "_journey_chat_history": lambda db, u, cid, limit=None: w["transcript"],
    }
    for k in ("_INTRO_START", "_INTRO_BU_START", "_INTRO_START_SAY", "_INTRO_OLD_OFFER", "_INTRO_CARRY_ON", "_INTRO_SKIP",
              "_INTRO_TOPICS", "_INTRO_HELP_OPEN", "_JOURNEY_PICK_ALIASES", "_JOURNEY_INTRO_HELD_STEER"):
        g[k] = tables[k]
    for k, v in tables["regexes"].items():
        g[k] = re.compile(v["src"], re.I if v["i"] else 0)
    for name in src["app_order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            assert seg.count(mutate[1]) == 1, "mutant text must occur once in %s" % name
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, name, "exec"), g)
    return g


def tables_of(doc):
    lit = doc["literals"]
    out = {k: v for k, v in lit.items()}
    out["_S27_MAIL_OFF"] = [tuple(x) for x in lit["_S27_MAIL_OFF"]]
    out["_INTRO_START"] = tuple(tuple(x) for x in lit["_INTRO_START"])
    out["_INTRO_TOPICS"] = tuple(lit["_INTRO_TOPICS"])
    out["_JOURNEY_PICK_ALIASES"] = {k: tuple(v) for k, v in lit["_JOURNEY_PICK_ALIASES"].items()}
    out["regexes"] = doc["regexes"]
    return out


def run_case(src, tables, defaults, case, mutate=None):
    w = world_of(defaults, case)
    u = {"id": 7}
    ns = namespace(w, tables, src, mutate)
    db = FakeDb(w)
    st = {"period": w["period"]}
    fn, stage, msgs = case["fn"], case.get("stage"), w["transcript"]
    if fn == "steps":
        return ns["_journey_intro_steps"](db, u, st, stage)
    if fn == "starts":
        return ns["_journey_intro_starts"](st)
    if fn == "offer":
        return ns["_journey_intro_offer"](st, case["order"], case["pname"], case["label"])
    if fn == "start_pick":
        return ns["_journey_intro_start_pick"](db, u, 1, st, case["msg"], case.get("holding", False))
    if fn == "named":
        return ns["_journey_intro_named"](ns["_journey_intro_starts"](st), st, case["msg"])
    if fn == "span":
        return list(ns["_journey_intro_span"](ns["_journey_intro_steps"](db, u, st, stage), msgs))
    if fn == "holding":
        return ns["_journey_intro_holding"](db, u, 1, st, stage, msgs if case.get("viaMsgs") else None)
    if fn == "stored":
        return sorted(ns["_journey_intro_stored"](db, u, 1, ns["_journey_intro_steps"](db, u, st, stage)))
    if fn == "pending":
        steps, nxt = ns["_journey_intro_pending"](db, u, 1, st, stage)
        return [steps, nxt]
    if fn == "answer":
        return ns["_journey_intro_answer"](db, u, 1, st, stage, case["msg"])
    if fn == "steer":
        return ns["_journey_intro_steer"](case["nxt"])
    if fn == "left":
        return ns["_journey_intro_left"](db, u, 1, st, stage, msgs)
    if fn == "bu_only":
        return ns["_journey_kpi_bu_only"](st)
    if fn == "year_end":
        return ns["_is_year_end"](w["period"])
    if fn == "pick_norm":
        return ns["_journey_pick_norm"](case["msg"])
    raise AssertionError("unknown fn %s" % fn)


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
    doc = {"comment": "Generated by slice_midyear_7c.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        old = json.load(open(FIXTURE_PATH))
        nd = json.loads(json.dumps(doc))
        if any(old.get(k) != nd[k] for k in ("results", "provenance")):
            print("slice midyear 7c fixture differs from a fresh derive")
            return 1
        print("slice midyear 7c fixture matches (%d cases)" % len(doc["results"]))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
