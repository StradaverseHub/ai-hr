"""Mid-Year slice 6: the email outbox, run as OneHR's REAL code.

As slice_midyear_5.py: OneHR's definitions at the baseline (read with `git show <sha>:app.py`, never imported, never run
against a real database, never sending an email) run on synthetic rows in an in-memory SQLite whose datetime('now') is a
fixed clock (NOW_UTC). The cases cover:
  - waves: email_wave_rules (a stored value outside its range reads as the default), _email_wave_at, email_wave_times,
    email_wave_plan, email_wave_line, _email_dur, _wave_form_int;
  - the queue: _outbox_add (the row written), _outbox_next_wait (seconds to the next wave; None when nothing waits);
  - the re-check just before a row goes: _outbox_optout_drop (fails CLOSED), _outbox_reminder_recheck (the dispatcher:
    which kind goes to which check; Everyone's reminder worked out again from what waits now, with the template of the
    day it was queued; the CSF signed copy retired by a reopen; the opt-out-only kinds), _outbox_redo_recheck;
  - _outbox_drain (inline): due rows only, oldest first, claimed one at a time, a failed re-check sends the row as it was
    queued, a failed send is tried once more on a fresh token before the row is marked failed;
  - the "something changed" email: _redo_collect / _redo_bucket, _redo_applies, _redo_change_waiting, _redo_withhold,
    _redo_notice (one email a person, waves when more than one), _redo_flush (+ _redo_facts), redo_tick_shown,
    _redo_change_text / _redo_names;
  - templates: email_tpl_words (the template whose dates cover the day, else the usual one, else the older settings),
    email_tpl_pick, email_tpl_saved, _email_tpl_legacy, email_tpl_changes, _tpl_words_from, own_id_of, and the
    EMAIL_TPL_KINDS registry (key, title, first, page, role, shared; read from the source's literals by AST);
  - a closed admin gets no task emails: admin_notify_addresses / _admin_task_email, run at the baseline AND at
    LIVE_SHA (the admin email fix, production since 8 Dec 2026 11:12 MYT), which added the rule. The TS port follows LIVE_SHA.

Shims (named; each reads the case's world or is fixed): _setting (world.settings), _utc_now / _today_myt (NOW_UTC),
active_cycle / active_cycle_id (world.activeCycle), reminder_items_with_staff (world.items[uid], [] when honour_skips and
uid in world.skipped), reminder_mail (heading + count, items joined), reminder_lm_cc (world.cc[uid]; raises when
world.ccBroken), _reminder_hod_lazy (None), the other kinds' own checks (_outbox_own_recheck, the Grade H check,
_csf_rv.pending_recheck, _outbox_s27_recheck, _outbox_late_remind_recheck: recorded by name; None when the kind is in
world.dropKinds, raises when world.raiseRecheck), mailer (is_configured world.mail; send_mail / send_meeting fail
world.fail[address] times then succeed; get_token counts), secrets.token_hex (a counter), time (no sleep), OUTBOX_PACE False (as OneHR's tests set it),
pm_review_locked (world.locked), _report_takes_part / participant_sql (world.out[module]), pm_bu_level_names /
_pm_bu_names_map (world.bu[uid]), _results_out (world.released), _redo_mail (subject from the cycle, body = the change
texts), onehr_email / _em_greet / _em_p / email_names (plain text), _outbox_kick and log calls (recorded).
email_optouts missing from the schema (world.optoutBroken) makes the opt-out unreadable, as a locked database would.

Run:
  python3 scripts/onehr-parity/slice_midyear_6.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import ast
import json
import os
import re
import sqlite3
import sys
import threading
import types
from datetime import date, datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
LIVE_SHA = "8f104590"   # production since 8 Dec 2026 11:12 MYT: the admin email fix, a closed admin's task emails stop
CASES_PATH = os.path.join(HERE, "cases-midyear-6.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-6-%s.json" % SHA)
NOW_UTC = datetime(2026, 12, 8, 2, 0, 0)   # 10:00 MYT

APP_DEFS = (
    "_row_get", "_parse_when", "log_notification", "email_optout_ids", "pm_result_entry_open",
    # waves
    "_wave_setting", "email_wave_rules", "email_wave_minutes", "_wave_form_int", "_email_wave_at", "email_wave_times",
    "_email_dur", "email_wave_plan", "email_wave_line",
    # the queue
    "_outbox_add", "_outbox_send_row", "_outbox_beat", "_outbox_next_wait", "_outbox_optout_drop", "_outbox_reminder_recheck",
    "_outbox_drain",
    # redo
    "redo_email_on", "_redo_names", "_redo_change_text", "_redo_bucket", "_redo_collect", "_redo_started_kpi",
    "_redo_started_tc", "redo_tick_shown", "_redo_withhold", "_redo_applies", "_redo_change_waiting", "_redo_notice",
    "_redo_chunks", "_redo_facts", "_redo_flush", "_outbox_redo_recheck",
    # templates
    "own_id_of", "_email_tpl_default", "_email_tpl_clean", "_email_tpl_legacy", "email_tpl_rows", "email_tpl_pick",
    "email_tpl_saved", "email_tpl_words", "email_tpl_changes", "_tpl_words_from",
)
APP_CONSTANTS = (
    "OUTBOX_PER_MIN", "OUTBOX_TOKEN_MAX_S", "OUTBOX_RETRY_WAIT_S", "_OUTBOX_DUE", "EMAIL_WAVE_DEFAULT",
    "EMAIL_WAVE_SIZE_RANGE", "EMAIL_WAVE_GAP_RANGE", "_OPTOUT_ACTIVE",
    "REMINDER_KIND", "REMINDER_NOTHING_LEFT", "REMINDER_OPTOUT_UNREAD", "REMINDER_OPTED_OUT", "OWN_KIND",
    "GRADEH_REMINDER_KIND", "LP_KIND", "READY_KIND", "QUICK_START_KIND", "LATE_REMIND_KIND", "GH_PROG_KIND",
    "GH_READY_KIND", "REDO_KIND", "REDO_SWITCH_KEY", "REDO_NOTHING_LEFT", "REDO_SWITCHED_OFF", "REDO_TICK_WORDS",
    "_REDO_LOCAL", "REDO_TPL_DEFAULT", "REMINDER_TPL_DEFAULT", "OWN_TPL_DEFAULT", "_REMINDER_SUBJECT_COUNTDOWN",
    "DEFAULT_REMINDER_ALL_SUBJECT", "_REMINDER_OPENING_COUNTDOWN", "REMINDER_TPL_FIELDS", "REMINDER_PLACEHOLDERS",
    "REDO_TPL_FIELDS", "REDO_PLACEHOLDERS", "REDO_TPL_MULTILINE",
)
ADMIN_DEFS = ("admin_notify_addresses", "_admin_task_email")
ADMIN_CONSTANTS = ("ADMIN_TASK_KIND", "ADMIN_TASK_ERR_SEP")
# _outbox_reminder_recheck's other kinds, handed to their own checks (shimmed here, ported in their own slices)
CSF_KINDS = {"PENDING_KIND": "csf_pending", "COMMIT_COPY_KIND": "csf_commit_copy", "COMMIT_READY_KIND": "csf_commit_ready"}
S27_KINDS = ("kpi27_review", "kpi27_done", "kpi27_imported")

SCHEMA = """
CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE cycles (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT, left_at TEXT, email TEXT, full_name TEXT);
CREATE TABLE email_outbox (id INTEGER PRIMARY KEY, kind TEXT, cycle_id INTEGER, user_id INTEGER, to_email TEXT,
  subject TEXT, body TEXT, detail TEXT, created_by INTEGER, send_after TEXT, batch TEXT, attach_json TEXT, cc_email TEXT,
  status TEXT DEFAULT 'queued', error TEXT, claim TEXT, claimed_at TEXT, sent_at TEXT,
  created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE notifications (id INTEGER PRIMARY KEY, cycle_id INTEGER, user_id INTEGER, to_email TEXT, kind TEXT,
  pending_count INTEGER, status TEXT, detail TEXT);
CREATE TABLE email_templates (id INTEGER PRIMARY KEY, email TEXT, name TEXT, words TEXT, usual INTEGER DEFAULT 0,
  date_from TEXT, date_to TEXT, retired_at TEXT, created_by INTEGER, updated_at TEXT, updated_by INTEGER);
CREATE TABLE csf_commit_copies (id INTEGER PRIMARY KEY, active INTEGER);
CREATE TABLE pm_kpi_targets (id INTEGER PRIMARY KEY, cycle_id INTEGER, subject_id INTEGER, kpi_name TEXT, status TEXT);
CREATE TABLE pm_kpi_results (id INTEGER PRIMARY KEY, kpi_target_id INTEGER, admin_filled INTEGER DEFAULT 0, draft INTEGER);
CREATE TABLE pm_review_session (cycle_id INTEGER, subject_id INTEGER, locked_at TEXT);
CREATE TABLE tc_assignments (id INTEGER PRIMARY KEY, cycle_id INTEGER, subject_id INTEGER, added_open INTEGER DEFAULT 0);
CREATE TABLE tc_assessments (id INTEGER PRIMARY KEY, cycle_id INTEGER, subject_id INTEGER, status TEXT);
CREATE TABLE tc_scores (id INTEGER PRIMARY KEY, assessment_id INTEGER, assignment_id INTEGER, answer TEXT);
CREATE TABLE admin_notify_emails (id INTEGER PRIMARY KEY, user_id INTEGER, email TEXT);
"""
OPTOUT_SCHEMA = "CREATE TABLE email_optouts (user_id INTEGER, kind TEXT, ended_at TEXT, until TEXT);"


def tpl_kinds(source):
    """EMAIL_TPL_KINDS as written (the tuple and its `+=`): each dict's key, title, first, page, role and shared, where the
    source gives them as plain literals or as a module-level string constant (QUICK_START_KIND, say). Read by AST, never
    evaluated; a row whose key can't be read fails loudly."""
    out = []
    tree = ast.parse(source)
    names = {}
    for node in tree.body:   # NAME = "text" and A, B = "x", "y"
        if isinstance(node, ast.Assign) and len(node.targets) == 1:
            t, v = node.targets[0], node.value
            if isinstance(t, ast.Name) and isinstance(v, ast.Constant) and isinstance(v.value, str):
                names[t.id] = v.value
            elif isinstance(t, ast.Tuple) and isinstance(v, ast.Tuple) and len(t.elts) == len(v.elts):
                for a, b in zip(t.elts, v.elts):
                    if isinstance(a, ast.Name) and isinstance(b, ast.Constant) and isinstance(b.value, str):
                        names[a.id] = b.value
    for node in tree.body:
        tgt = None
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            tgt = node.targets[0].id
        elif isinstance(node, ast.AugAssign) and isinstance(node.target, ast.Name):
            tgt = node.target.id
        if tgt != "EMAIL_TPL_KINDS" or not isinstance(node.value, ast.Tuple):
            continue
        for d in node.value.elts:
            row = {}
            for k, v in zip(d.keys, d.values):
                if isinstance(k, ast.Constant) and k.value in ("key", "title", "first", "page", "role", "shared") \
                        and isinstance(v, ast.Constant):
                    row[k.value] = v.value
                elif isinstance(k, ast.Constant) and k.value == "key" and isinstance(v, ast.Name) and v.id in names:
                    row["key"] = names[v.id]
            if "key" not in row:
                raise ValueError("EMAIL_TPL_KINDS row without a readable key: %r" % row)
            out.append(row)
    return out


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    live = slice_a.git_show(repo, LIVE_SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    b, border = slice_a.pick(app, ADMIN_DEFS, ADMIN_CONSTANTS)
    c, corder = slice_a.pick(live, ADMIN_DEFS, ADMIN_CONSTANTS)
    return {"app": a, "app_order": order, "admin": {"base": (b, border), "live": (c, corder)}, "kinds": tpl_kinds(app),
            "fileSha256": {"app.py": slice_a.sha256(app), "app.py@" + LIVE_SHA: slice_a.sha256(live)}}


def world_of(defaults, case):
    w = json.loads(json.dumps(defaults["world"]))
    w.update(case.get("world") or {})
    return w


def _dt(*args):
    """SQLite's datetime() on the fixed clock: 'now' is NOW_UTC; '-N day' / '+N minutes' modifiers move it."""
    base = args[0]
    t = NOW_UTC if base == "now" else slice_a_parse(base)
    if t is None:
        return None
    for mod in args[1:]:
        m = re.fullmatch(r"([+-]\d+) (day|days|minute|minutes|hour|hours)", mod)
        n, unit = int(m.group(1)), m.group(2).rstrip("s")
        t += timedelta(**{unit + "s": n})
    return t.strftime("%Y-%m-%d %H:%M:%S")


def slice_a_parse(raw):
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(str(raw), fmt)
        except (TypeError, ValueError):
            continue
    return None


def build_db(world):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.create_function("datetime", 1, _dt)
    db.create_function("datetime", 2, _dt)
    db.executescript(SCHEMA)
    if not world.get("optoutBroken"):
        db.executescript(OPTOUT_SCHEMA)
        for o in world["optouts"]:
            db.execute("INSERT INTO email_optouts VALUES (?,?,?,?)", (o["user"], o["kind"], o.get("ended"), o.get("until")))
    for k, v in world["settings"].items():
        db.execute("INSERT INTO app_settings VALUES (?,?)", (k, v))
    for c in world["cycles"]:
        db.execute("INSERT INTO cycles VALUES (?,?)", (c["id"], c["name"]))
    for u in world["users"]:
        db.execute("INSERT INTO users VALUES (?,?,?,?,?)", (u["id"], u.get("role", "user"), u.get("left_at"),
                                                            u.get("email"), u.get("name", "Person %d" % u["id"])))
    for r in world["outbox"]:
        db.execute("INSERT INTO email_outbox(id, kind, cycle_id, user_id, to_email, subject, body, detail, send_after, "
                   "batch, attach_json, cc_email, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                   (r["id"], r["kind"], r.get("cycle_id", world["activeCycle"]), r.get("user_id"), r.get("to", "x@example.test"),
                    r.get("subject", "S"), r.get("body", "B"), r.get("detail"), r.get("send_after"), r.get("batch"),
                    json.dumps(r["attach"]) if r.get("attach") else None, r.get("cc"), r.get("status", "queued"),
                    r.get("created_at", "2026-12-08 01:00:00")))
    for t in world["templates"]:
        db.execute("INSERT INTO email_templates(id, email, name, words, usual, date_from, date_to, retired_at) "
                   "VALUES (?,?,?,?,?,?,?,?)", (t["id"], t["email"], t.get("name", "T"), json.dumps(t["words"])
                                                if isinstance(t.get("words"), dict) else t.get("words"),
                                                t.get("usual", 0), t.get("from"), t.get("to"), t.get("retired")))
    for c in world["copies"]:
        db.execute("INSERT INTO csf_commit_copies VALUES (?,?)", (c["id"], c["active"]))
    for t in world["targets"]:
        db.execute("INSERT INTO pm_kpi_targets VALUES (?,?,?,?,?)", (t["id"], t.get("cycle_id", world["activeCycle"]),
                                                                    t["subject"], t.get("name", "Sales"), t.get("status", "approved")))
    for r in world["results"]:
        db.execute("INSERT INTO pm_kpi_results(kpi_target_id, admin_filled, draft) VALUES (?,?,?)",
                   (r["target"], r.get("admin_filled", 0), r.get("draft")))
    for s in world["sessions"]:
        db.execute("INSERT INTO pm_review_session VALUES (?,?,?)", (s.get("cycle_id", world["activeCycle"]), s["subject"],
                                                                    s.get("locked_at")))
    for a in world["tcAssignments"]:
        db.execute("INSERT INTO tc_assignments VALUES (?,?,?,?)", (a["id"], a.get("cycle_id", world["activeCycle"]),
                                                                  a["subject"], a.get("added_open", 0)))
    for a in world["tcAssessments"]:
        db.execute("INSERT INTO tc_assessments VALUES (?,?,?,?)", (a["id"], a.get("cycle_id", world["activeCycle"]),
                                                                  a["subject"], a.get("status", "pending")))
    for s in world["tcScores"]:
        db.execute("INSERT INTO tc_scores(assessment_id, assignment_id, answer) VALUES (?,?,?)",
                   (s["assessment"], s["assignment"], s.get("answer")))
    for e in world["notifyEmails"]:
        db.execute("INSERT INTO admin_notify_emails(user_id, email) VALUES (?,?)", (e["user"], e["email"]))
    db.commit()
    return db


class _Counter:
    def __init__(self):
        self.n = 0

    def token_hex(self, k=8):
        self.n += 1
        return "%0*x" % (k * 2, self.n)


def namespace(world, db, calls, segs, mutate=None):
    tok = _Counter()
    fails = dict(world["fail"])
    tokens = []

    def rec(name, ret=None):
        def f(*a, **k):
            calls.append(name)
            return ret
        return f

    def send(kind):
        def f(to, subject, body, *a, **k):
            if fails.get(to, 0) > 0:
                fails[to] -= 1
                calls.append("fail:%s" % to)
                raise RuntimeError("Graph refused %s" % to)
            calls.append("%s:%s:%s%s" % (kind, to, k.get("token") or "-", (":cc=" + ",".join(k["cc"])) if k.get("cc") else ""))
        return f

    def get_token():
        tokens.append(1)
        return "tok%d" % len(tokens)

    def other_check(name):
        def f(db_, row):
            calls.append(name)
            if world.get("raiseRecheck"):
                raise RuntimeError("check failed")
            return None if row["kind"] in world["dropKinds"] else row
        return f

    def active_cycle(db_):
        return db_.execute("SELECT * FROM cycles WHERE id=?", (world["activeCycle"],)).fetchone()

    def items_for(db_, u, cyc, honour_skips=True):
        if honour_skips and u["id"] in world["skipped"]:
            return []
        return list(world["items"].get(str(u["id"]), []))

    def lm_cc(db_, u, items):
        if world.get("ccBroken"):
            raise sqlite3.OperationalError("database is locked")
        return world["cc"].get(str(u["id"]))

    def part_sql(alias, module):
        out = world["out"].get(module) or []
        return "%s.id NOT IN (%s)" % (alias, ",".join(str(i) for i in out) or "0")

    ns = {
        "re": re, "json": json, "sqlite3": sqlite3, "threading": threading, "date": date, "datetime": datetime,
        "timedelta": timedelta, "secrets": tok,
        "time": types.SimpleNamespace(sleep=lambda s: None, monotonic=lambda: 0.0),
        "_setting": lambda key, default=None: world["settings"].get(key, default),
        "_utc_now": lambda: NOW_UTC, "_now_myt": lambda: NOW_UTC + timedelta(hours=8), "_today_myt": lambda: (NOW_UTC + timedelta(hours=8)).date(),
        "active_cycle": active_cycle, "active_cycle_id": lambda db_: world["activeCycle"],
        "reminder_items_with_staff": items_for,
        "reminder_mail": lambda u, items, cyc, tpl=None, db=None, hod_ctx=None: (
            "%s (%d)" % (tpl["heading"], len(items)), "|".join(items)),
        "reminder_lm_cc": lm_cc, "_reminder_hod_lazy": lambda db_, cyc, wave=False: None,
        "_outbox_own_recheck": other_check("own"), "_outbox_gradeh_reminder_recheck": other_check("gradeh"),
        "_outbox_s27_recheck": other_check("s27"), "_outbox_late_remind_recheck": other_check("late"),
        "_csf_rv": types.SimpleNamespace(pending_recheck=other_check("csf_pending"), TPL_DEFAULT={}, **CSF_KINDS),
        "S27_MAIL_KINDS": S27_KINDS,
        "mailer": types.SimpleNamespace(is_configured=lambda: bool(world["mail"]), send_mail=send("mail"),
                                        send_meeting=send("meeting"), get_token=get_token),
        "pm_review_locked": lambda db_, sid, cid: sid in world["locked"],
        "_report_takes_part": lambda db_, sid, module, cycle=None: sid not in (world["out"].get(module) or []),
        "participant_sql": part_sql,
        "pm_bu_level_names": lambda db_, u, cid: set(world["bu"].get(str(u["id"]), [])),
        "_pm_bu_names_map": lambda db_, users, cid: {u["id"]: set(world["bu"].get(str(u["id"]), [])) for u in users},
        "_results_out": lambda db_, sid, cid: "2026-12-01" if sid in world["released"] else None,
        "_outbox_kick": rec("kick"), "has_request_context": lambda: False,
        "app": types.SimpleNamespace(logger=types.SimpleNamespace(exception=rec("logged"), warning=rec("logged"))),
        "onehr_email": lambda heading, body, **k: "%s|%s" % (heading, body),
        "_em_greet": lambda s: s, "_em_p": lambda s, **k: s,
        "email_names": lambda db_, u: {"display_name": u["full_name"], "full_name": u["full_name"]},
        "get_db": lambda: db,
        "OUTBOX_PACE": False,   # as OneHR's own tests set it: no sleeping between sends
    }
    ns["_redo_mail"] = lambda db_, p, changes, cyc, tpl=None: (
        "Redo: %s" % cyc["name"], "; ".join(ns["_redo_change_text"](c) for c in changes))
    defs, order = segs
    for name in order:
        seg = defs[name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise ValueError("mutation %r must match once in %s" % (mutate[1], name))
            seg = seg.replace(mutate[1], mutate[2])
        exec(seg, ns)
    return ns


def outbox_state(db):
    return [[r["id"], r["kind"], r["user_id"], r["to_email"], r["subject"], r["body"], r["detail"], r["send_after"],
             r["batch"], r["cc_email"], r["status"], r["error"]] for r in db.execute("SELECT * FROM email_outbox ORDER BY id")]


def notes_state(db):
    return [[r["cycle_id"], r["user_id"], r["to_email"], r["kind"], r["status"], r["pending_count"], r["detail"]]
            for r in db.execute("SELECT * FROM notifications ORDER BY id")]


def _row(db, rid):
    return db.execute("SELECT * FROM email_outbox WHERE id=?", (rid,)).fetchone()


def _run(ns, world, db, case, calls):
    kind = case["kind"]
    if kind == "waveRules":
        return ns["email_wave_rules"]()
    if kind == "waveTimes":
        start = datetime.strptime(case["start"], "%Y-%m-%d %H:%M:%S") if case.get("start") else None
        return ns["email_wave_times"](case["n"], case.get("rules"), start)
    if kind == "wavePlan":
        return ns["email_wave_plan"](case["n"], case.get("rules"))
    if kind == "waveLine":
        return ns["email_wave_line"](case["n"], case.get("rules"))
    if kind == "dur":
        return ns["_email_dur"](case["minutes"])
    if kind == "formInt":
        return ns["_wave_form_int"](case["raw"])
    if kind == "add":
        rid = ns["_outbox_add"](db, *case["args"], **case.get("kw", {}))
        return {"id": rid, "outbox": outbox_state(db)}
    if kind == "nextWait":
        return ns["_outbox_next_wait"](db)
    if kind == "optout":
        hit = ns["_outbox_optout_drop"](db, _row(db, case["row"]), case["key"], case.get("logKind"))
        return {"hit": hit, "outbox": outbox_state(db), "notes": notes_state(db)}
    if kind == "recheck":
        out = ns["_outbox_reminder_recheck"](db, _row(db, case["row"]))
        return {"out": None if out is None else [out["subject"], out["body"], out["cc_email"]],
                "outbox": outbox_state(db), "notes": notes_state(db), "calls": calls}
    if kind == "drain":
        ns["_outbox_drain"](ns["app"], inline=True)
        return {"outbox": outbox_state(db), "notes": notes_state(db), "calls": calls}
    if kind == "redoText":
        return [ns["_redo_change_text"](c) for c in case["changes"]]
    if kind == "redoApplies":
        cyc = {"id": world["activeCycle"]}
        u = db.execute("SELECT * FROM users WHERE id=?", (case["user"],)).fetchone()
        return [ns["_redo_applies"](db, cyc, u, c) for c in case["changes"]]
    if kind == "redoWaiting":
        return [ns["_redo_change_waiting"](db, case["user"], world["activeCycle"], c) for c in case["changes"]]
    if kind == "redoTick":
        cyc = None if case.get("noCycle") else {"id": world["activeCycle"]}
        p = db.execute("SELECT * FROM users WHERE id=?", (case["user"],)).fetchone()
        return [ns["redo_tick_shown"](db, p, cyc, k) for k in case["kinds"]]
    if kind == "redoFlush":
        act = {"id": world["activeCycle"]}
        for uid, ch in case["collect"]:
            ns["_redo_collect"](db, act, {"id": uid}, ch)
        withheld = [ns["_redo_withhold"](db, act, {"id": uid}, 9) for uid in case.get("withhold", [])]
        q = ns["_redo_flush"](db, actor_id=9)
        again = ns["_redo_flush"](db, actor_id=9)
        return {"queued": q, "again": again, "withheld": withheld, "outbox": outbox_state(db), "notes": notes_state(db),
                "calls": calls}
    if kind == "redoNotice":
        cyc = db.execute("SELECT * FROM cycles WHERE id=?", (world["activeCycle"],)).fetchone()
        items = [(db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone(), ch) for uid, ch in case["items"]]
        t = ns["_redo_notice"](db, cyc, items, 9, bulk=case.get("bulk"))
        return {"tally": t, "outbox": outbox_state(db), "notes": notes_state(db)}
    if kind == "tplWords":
        day = date.fromisoformat(case["day"]) if case.get("day") else None
        return ns["email_tpl_words"](case["key"], day=day, db=db)
    if kind == "tplChanges":
        rows = ns["email_tpl_rows"](db, case["key"])
        return [[d.isoformat(), r["id"]] for d, r in ns["email_tpl_changes"](rows, date.fromisoformat(case["day"]),
                                                                              case.get("horizon", 120))]
    if kind == "tplForm":
        spec = {"reminder": ("REMINDER_TPL_FIELDS", "REMINDER_PLACEHOLDERS", ("opening", "closing", "footer")),
                "redo_notice": ("REDO_TPL_FIELDS", "REDO_PLACEHOLDERS", None)}[case["key"]]
        multiline = spec[2] or ns["REDO_TPL_MULTILINE"]
        t, errs = ns["_tpl_words_from"](case["form"], ns[spec[0]], ns[spec[1]], ns["_email_tpl_default"](case["key"]),
                                        multiline)
        return {"words": t, "errs": errs}
    if kind == "ownId":
        return [ns["own_id_of"](k) for k in case["keys"]]
    raise ValueError("unknown kind %r" % kind)


def _run_admin(ns, db, case):
    n = ns["_admin_task_email"](db, case["user"], case.get("subject", "A task waits"), "Heading", ["Para"])
    return {"addrs": ns["admin_notify_addresses"](db, case["user"]), "n": n, "notes": notes_state(db)}


def run_case(src, defaults, case, mutate=None):
    world = world_of(defaults, case)
    db = build_db(world)
    calls = []
    try:
        if case["kind"] == "adminTask":
            out = {}
            for which in ("base", "live"):
                db.close()
                db = build_db(world)
                m = mutate if (mutate and mutate[0] == "admin:" + which) else None
                m = (m[1], m[2], m[3]) if m else None
                defs, order = src["admin"][which]
                shared = {n: src["app"][n] for n in ("REMINDER_KIND", "log_notification")}   # the baseline's log writer
                ns = namespace(world, db, [], (dict(shared, **defs), list(shared) + order), m)
                out[which] = _run_admin(ns, db, case)
            return out
        ns = namespace(world, db, calls, (src["app"], src["app_order"]), mutate)
        return _run(ns, world, db, case, calls)
    finally:
        db.close()


def derive(src, cases, mutate=None):
    out = {}
    for c in cases["cases"]:
        try:
            out[c["id"]] = run_case(src, cases["defaults"], c, mutate)
        except Exception as exc:  # noqa: BLE001 -- under a mutation, a raise is a changed answer
            if mutate is None:
                raise
            out[c["id"]] = "raised %s" % type(exc).__name__
    out["__kinds__"] = src["kinds"]
    return out


def provenance(src):
    defs = {n: {"file": "app.py", "line": ln, "sourceSha256": slice_a.sha256(seg)}
            for n, (ln, seg) in sorted(src["app"].items())}
    for which, sha in (("base", SHA), ("live", LIVE_SHA)):
        for n, (ln, seg) in sorted(src["admin"][which][0].items()):
            defs["%s@%s" % (n, sha)] = {"file": "app.py", "line": ln, "sourceSha256": slice_a.sha256(seg)}
    return {"onehrCommit": SHA, "liveCommit": LIVE_SHA, "fileSha256": src["fileSha256"], "definitions": defs}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args(argv)
    src = load(args.repo)
    with open(CASES_PATH) as f:
        cases = json.load(f)
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_6.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "emailTplKinds": res.pop("__kinds__"),
           "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        with open(FIXTURE_PATH) as f:
            old = json.load(f)
        if any(old.get(k) != doc[k] for k in ("results", "provenance", "emailTplKinds")):
            print("slice midyear 6 fixture differs from a fresh derive")
            return 1
        print("slice midyear 6 fixture matches (%d cases)" % len(doc["results"]))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
