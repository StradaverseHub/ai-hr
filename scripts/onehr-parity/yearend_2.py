"""Year-End slice 2: BU calibration groups, the Group Chief's group and the blend (the split).

As yearend_1.py: OneHR's definitions at the baseline (read with `git show <sha>:app.py`, never imported, never run against
a real database) run on synthetic rows in an in-memory SQLite. Slice 1's definitions (the Group People rows, the leader
ability check, the writers, the band remark) come in unchanged from yearend_1.APP_DEFS. Case kinds:
  - "groups": who a calibrator holds (_bu_groups_of_person L11590 over bu_groups_all / _bu_groups_load L11499), the scope
    keys (bu_scope_key / bu_scope_keys L11641/L11646) and the HOD role a calibrator loses (hod_has_role L13300);
  - "cgstate" / "cgmove": the calibrator's own Talent Box (cg_tbox_state L41754, _cg_tbox_move L41910 with cg_tbox_open,
    cg_tbox_window_refusal, cg_tbox_move_refusal);
  - "reset": _bu_group_reset (L111943) with bu_group_moves, _bu_group_sessions, _gp_keep_sql, _gp_prev_forget;
  - "grouplock": group_lock_people (L105396) with _group_lock_pot and group_locks (the Group Chief's one-by-one lock);
  - "mode": the split (calib_group_mode L105290, gc_chief_share L107094, calib_group_mode_for L105363, the No BG CEO tick,
    gc_reads_only L107104) and "suggest" (calib_suggest, the blend of two bands);
  - "adminmode": admin_pm_calibration_groups' set_mode / set_nobgceo actions (L107155) behind super_required (L16594);
  - "seat": _seat_scope_error (L128207), who may set a Group Chief.

Shims (named; each returns what the case's "stubs" say, or is fixed). The Talent Box rounds, limits and ratio are slice 3:
  cg_tbox_ratio (st.ratio, the ratio entry or None), _bg_closed (bg_closed for a box key "grp:N", else bg_closed_unit), window_closed_tier (window_pm / window_pot /
  window_group), _late_ctx_scopes (None), talent_box_rows / tb_counted_rows (the case's rows, with category from the real
  talent_category), _prerun_on_event (no-op), _rating_record_refresh (recorded), _pm_calib_incoming_fn (incoming),
  effective_band (pot_effective), _bg_closed_any (bg_closed_any), _late_leader_out (late_leader_out), _late_refusal
  (late), _late_held_rows (late_held), calib_unit_live (False: the Calibration BU is dark, ships 2-4 of 26 Nov),
  calib_unit_sql / calib_bg_sql (its off form), active_cycle_id / active_pm_period_id (8 / 7), display_company (identity),
  _req_cache (one dict per case), _setting (app_settings), admin_can_item / is_sub_admin / can_access / can_access_bg
  (st.seat), abort (raises Abort(code)).

Run:
  python3 scripts/onehr-parity/yearend_2.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import functools
import json
import math
import os
import sqlite3
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402
import yearend_1  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-yearend-2.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "yearend-2-%s.json" % SHA)
PERIOD_ID, CYCLE_ID = yearend_1.PERIOD_ID, yearend_1.CYCLE_ID

APP_DEFS = tuple(yearend_1.APP_DEFS) + (
    "_gp_keep_sql", "_gp_prev_forget", "bu_panel_tag", "_bu_kept_sql", "_bu_may_hold", "bu_groups_all", "_bu_groups_load",
    "_bu_groups_of_person", "bu_groups_of_person", "bu_group_of", "bu_scope_key", "bu_scope_keys", "calib_unit_of",
    "bu_group", "bu_group_label", "_hod_seat_kinds", "_hod_review_holders", "hod_has_role", "gradeh_hod_has_role",
    "calib_tbox_named", "cg_tbox_state", "cg_tbox_open", "cg_tbox_window_refusal", "cg_tbox_move_refusal", "_cg_tbox_move",
    "tb_status_full_words", "_bu_group_sessions", "bu_group_moves", "_bu_group_moved_released", "_bu_group_reset",
    "group_locks", "group_lock_people", "_group_lock_pot", "calib_group_mode", "calib_group_mode_word",
    "_calib_group_mode_of", "calib_group_nobgceo_on", "_bgceo_seats_by_bg", "calib_has_no_bgceo", "calib_group_mode_for",
    "calib_group_nobgceo_n", "calib_group_mode_words", "calib_suggest", "gc_chief_share", "gc_reads_only",
    "calibration_group_of", "_calib_group_map", "_calib_group_map_read", "super_required", "_form_int",
    "admin_pm_calibration_groups", "_seat_scope_error")
APP_CONSTANTS = tuple(yearend_1.APP_CONSTANTS) + (
    "BU_KEEP_SELF_LOCKED_BEFORE", "BU_PANEL_TAGS", "_BUG_NO_COL", "GROUP_MODES", "CALIB_NOBGCEO_KEY", "CALIB_NOBGCEO_WORD",
    "CG_TBOX_UNIT")
APP_CONSTANTS = tuple(dict.fromkeys(APP_CONSTANTS))
APP_DEFS = tuple(dict.fromkeys(APP_DEFS))

SCHEMA = """
CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT, admin_bg TEXT, full_name TEXT, company TEXT, business_group TEXT,
  department TEXT, bgceo_bg TEXT, buceo_company TEXT, left_at TEXT);
CREATE TABLE cycles (id INTEGER PRIMARY KEY, is_active INTEGER);
CREATE TABLE pm_calibration_sessions (id INTEGER PRIMARY KEY, cycle_id INTEGER, tier TEXT, scope_key TEXT,
  business_group TEXT, scope_label TEXT, locked_at TEXT, locked_by INTEGER);
CREATE TABLE calibration_sessions (id INTEGER PRIMARY KEY, cycle_id INTEGER, tier TEXT, scope_key TEXT,
  business_group TEXT, scope_label TEXT, locked_at TEXT, locked_by INTEGER);
CREATE TABLE pm_calibration_adjustments (id INTEGER PRIMARY KEY, session_id INTEGER, subject_id INTEGER,
  original_band TEXT, adjusted_band TEXT, justification TEXT, adjusted_by INTEGER, adjusted_at TEXT DEFAULT CURRENT_TIMESTAMP, seen_band TEXT,
  pinned TEXT, gp_set INTEGER, gp_prev TEXT);
CREATE TABLE calibration_adjustments (id INTEGER PRIMARY KEY, session_id INTEGER, subject_id INTEGER,
  original_band TEXT, adjusted_band TEXT, justification TEXT, adjusted_by INTEGER, adjusted_at TEXT DEFAULT CURRENT_TIMESTAMP, seen_band TEXT,
  pinned TEXT, gp_set INTEGER, gp_prev TEXT);
CREATE TABLE activity_log (id INTEGER PRIMARY KEY, user_id INTEGER, action TEXT, detail TEXT, target_user_id INTEGER);
CREATE TABLE pm_group_locks (cycle_id INTEGER, group_id INTEGER, subject_id INTEGER, band TEXT, locked_by INTEGER);
CREATE TABLE pot_group_locks (cycle_id INTEGER, group_id INTEGER, subject_id INTEGER, band TEXT, locked_by INTEGER);
CREATE TABLE leader_role_access (ability TEXT PRIMARY KEY, allowed INTEGER);
CREATE TABLE calib_bu_panels (id INTEGER PRIMARY KEY, tag TEXT, active INTEGER);
CREATE TABLE calib_bu_groups (id INTEGER PRIMARY KEY, name TEXT, calibrator_id INTEGER, business_group TEXT, company TEXT,
  active INTEGER, panel_id INTEGER);
CREATE TABLE calib_bu_group_units (group_id INTEGER, company TEXT, department TEXT);
CREATE TABLE calib_bu_group_people (group_id INTEGER, user_id INTEGER, business_group TEXT);
CREATE TABLE calib_bu_group_left (group_id INTEGER, company TEXT);
CREATE TABLE calib_bu_group_out (group_id INTEGER, user_id INTEGER);
CREATE TABLE buceo_seats (user_id INTEGER);
CREATE TABLE pm_calibration_groups (id INTEGER PRIMARY KEY, name TEXT, calibrator_id INTEGER, created_by INTEGER);
CREATE TABLE pm_calibration_group_members (group_id INTEGER, subject_id INTEGER);
CREATE TABLE calib_tbox_people (user_id INTEGER);
CREATE TABLE calib_tbox_moves (cycle_id INTEGER, scope_key TEXT, subject_id INTEGER, perf_band TEXT, pot_band TEXT,
  perf_from TEXT, pot_from TEXT, justification TEXT, moved_by INTEGER, moved_at TEXT,
  PRIMARY KEY (cycle_id, scope_key, subject_id));
CREATE TABLE calib_tbox_locks (cycle_id INTEGER, scope_key TEXT, locked_at TEXT, locked_by INTEGER);
CREATE TABLE leader_releases (subject_id INTEGER, cycle_id INTEGER);
CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);
"""
TABLES = ("users", "cycles", "pm_calibration_sessions", "calibration_sessions", "pm_calibration_adjustments",
          "calibration_adjustments", "activity_log", "pm_group_locks", "pot_group_locks", "leader_role_access",
          "calib_bu_panels", "calib_bu_groups", "calib_bu_group_units", "calib_bu_group_people", "calib_bu_group_left",
          "calib_bu_group_out", "buceo_seats", "pm_calibration_groups", "pm_calibration_group_members",
          "calib_tbox_people", "calib_tbox_moves", "calib_tbox_locks", "leader_releases", "app_settings")


class Abort(Exception):
    pass


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


class Form(dict):
    def getlist(self, k):
        v = self.get(k, [])
        return list(v) if isinstance(v, (list, tuple)) else [v]


def namespace(src, case, db, mutate=None):
    st = case.get("stubs", {})
    rec = {"refresh": [], "flash": []}
    cache = {}
    rows = case.get("rows", [])
    g = types.SimpleNamespace()
    if case.get("super_remark") is not None:
        g.super_band_remark = case["super_remark"]
    ns = {"sqlite3": sqlite3, "json": json, "os": os, "math": math, "wraps": functools.wraps, "g": g,
          "has_request_context": lambda: True, "_req_cache": lambda: cache, "Abort": Abort,
          "GPRowRemarkRequired": yearend_1.GPRowRemarkRequired, "LEADER_ABILITY_LABEL": yearend_1.LEADER_ABILITY_LABEL,
          "LEADER_DEFAULT_OFF": frozenset(), "CHAIR_TICK_ABILITIES": {}, "chair_on": lambda: False,
          "ai_draft": types.SimpleNamespace(
              stored_text_refusal=lambda t, who="self": True if "ignore previous" in (t or "").lower() else None),
          "dl_picks": lambda: False, "dl_label": lambda: "", "active_cycle": lambda d: {"name": "2026 Year-End"},
          "unit_out": lambda d, u: None,
          "calib_unit_live": lambda: False, "calib_unit_sql": lambda a: "%s.company" % a,
          "calib_bg_sql": lambda a: "%s.business_group" % a, "display_company": lambda bg, c: c,
          "active_cycle_id": lambda d=None: CYCLE_ID, "active_pm_period_id": lambda d=None: PERIOD_ID,
          "active_pm_period": lambda d=None: {"id": PERIOD_ID},
          "_setting": lambda k, d=None: (lambda r: r[0] if r else d)(db.execute(
              "SELECT value FROM app_settings WHERE key=?", (k,)).fetchone()),
          "cg_tbox_ratio": lambda d, ctx, r: st.get("ratio"),
          "_bg_closed": lambda *a: st.get("bg_closed") if str(a[-1]).startswith("grp:") else st.get("bg_closed_unit"), "_bg_closed_any": lambda *a, **k: st.get("bg_closed_any"),
          "_late_ctx_scopes": lambda ctx: None, "_late_leader_out": lambda *a: st.get("late_leader_out"),
          "_late_refusal": lambda d, me, tier, ax, pid, scope=None: st.get("late"),
          "_late_held_rows": lambda *a, **k: st.get("late_held"),
          "window_closed_tier": lambda d, tier, which, cid=None, scope=None: (
              st.get("window_group") if tier == "group" else st.get("window_pm") if which == "pm" else st.get("window_pot")),
          "_prerun_on_event": lambda *a, **k: None,
          "_rating_record_refresh": lambda d, pid, ids, why, uid, commit=False: rec["refresh"].append(
              [pid, sorted(ids), why]),
          "_pm_calib_incoming_fn": lambda d, tier, pid: (lambda p, ov: {"band": case.get("incoming", {}).get(str(p["id"]))}),
          "effective_band": lambda d, p, cid, skip_tiers=(): {"band": case.get("pot_effective", {}).get(str(p["id"]))},
          "admin_can_item": lambda me, item: st.get("seat_item", True), "is_sub_admin": lambda me: st.get("sub_admin", False),
          "can_access_bg": lambda me, bg: st.get("access_bg", True), "can_access": lambda me, bg, c: st.get("access", True),
          "display_bg": lambda bg: bg}

    def abort(code):
        raise Abort(code)
    ns["abort"] = abort
    ns["url_for"] = lambda name, **kw: "/" + name + "".join("/%s=%s" % kv for kv in sorted(kw.items()))
    ns["redirect"] = lambda to: {"redirect": to}
    ns["flash"] = lambda msg, cat=None: rec["flash"].append([msg, cat])
    ns["log_extra"] = None

    def talent_box_rows(d, ctx):
        out = []
        for r in rows:
            cat = ns["talent_category"](r.get("perf_band"), r.get("pot_band")) if r.get("perf_band") and r.get("pot_band") else None
            out.append({"user": {"id": r["id"]}, "perf_band": r.get("perf_band"), "pot_band": r.get("pot_band"),
                        "overall": r.get("overall"), "category": cat, "tbx_base_perf": r.get("base_perf"),
                        "tbx_base_pot": r.get("base_pot")})
        return out
    ns["talent_box_rows"] = talent_box_rows
    ns["tb_counted_rows"] = lambda d, ctx, all_rows, kind: all_rows
    ns["_rec"] = rec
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
    for t in TABLES:
        for row in world.get(t, []):
            cols = sorted(row)
            db.execute("INSERT INTO %s(%s) VALUES (%s)" % (t, ",".join(cols), ",".join("?" * len(cols))),
                       [row[c] for c in cols])
    db.commit()
    return db


def user(db, uid):
    r = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
    return dict(r) if r else None


def dump(db, table, order="id", mask=("adjusted_at", "moved_at", "locked_at")):
    out = []
    for r in db.execute("SELECT * FROM %s ORDER BY %s" % (table, order)):
        d = dict(r)
        for k in mask:
            if k in d and d[k] is not None and table != "calib_tbox_locks":
                d[k] = "NOW" if d[k] not in SEEDED else d[k]
        out.append(d)
    return out


SEEDED = set()


def _tables(db, names):
    return {n: dump(db, n, "id" if n not in ("calib_tbox_moves", "pm_group_locks", "pot_group_locks") else "rowid")
            for n in names}


def _groups(ns, db, case):
    out = {}
    for sid in case["subjects"]:
        s = user(db, sid)
        if case.get("bare"):
            s = {"id": s["id"], "business_group": s["business_group"], "company": s["company"]}
        gs = ns["bu_groups_of_person"](db, s)
        out[str(sid)] = {"groups": [x["id"] for x in gs], "key": ns["bu_scope_key"](db, s),
                         "keys": ns["bu_scope_keys"](db, s),
                         "may_hold": [ns["_bu_may_hold"](x, sid) for x in gs], "tags": [x["role_tag"] for x in gs]}
    out["hod"] = {str(h): [ns["hod_has_role"](db, h), ns["gradeh_hod_has_role"](db, h)] for h in case.get("hods", [])}
    out["kinds"] = [sorted(x) for x in ns["_hod_seat_kinds"](db)]
    return out


def _ctx_of(db, case):
    c = case["ctx"]
    grp = ns_group = None
    key = c["scope_key"]

    def sess(table, cid):
        r = db.execute("SELECT * FROM %s WHERE cycle_id=? AND tier=? AND scope_key=?" % table,
                       (cid, c.get("sess_tier", "buceo"), key)).fetchone()
        return dict(r) if r else None
    ctx = dict(c, period={"id": PERIOD_ID}, cycle_id=CYCLE_ID, pm_session=sess("pm_calibration_sessions", PERIOD_ID),
               pot_session=sess("calibration_sessions", CYCLE_ID))
    ctx["population"] = [dict(r) for r in db.execute("SELECT id, full_name, company FROM users WHERE id IN (%s) ORDER BY id" % (
        ",".join("?" * len(case["population"]))), case["population"])] if case.get("population") else []
    return ctx


def _cgstate(ns, db, case):
    ctx = _ctx_of(db, case)
    ctx["grp"] = ns["bu_group"](db, case["gid"])
    return {"state": ns["cg_tbox_state"](db, ctx)}


def _cgmove(ns, db, case):
    ctx = _ctx_of(db, case)
    ctx["grp"] = ns["bu_group"](db, case["gid"])
    ctx["tbx"] = ns["cg_tbox_state"](db, ctx)   # as _talent_box_resolve carries it on the ctx
    call = case["call"]
    u = user(db, call["uid"])
    try:
        ret = list(ns["_cg_tbox_move"](db, u, ctx, call["subject"], call.get("perf"), call.get("pot"), call.get("just")))
    except yearend_1.GPRowRemarkRequired as exc:
        ret = {"raised": "GPRowRemarkRequired", "msg": str(exc)}
    return {"ret": ret, "tbx": ctx["tbx"], "moves": dump(db, "calib_tbox_moves", "rowid"),
            "log": [dict(r) for r in db.execute("SELECT user_id, action, detail, target_user_id FROM activity_log ORDER BY id")]}


def _reset(ns, db, case):
    me = user(db, case["uid"])
    try:
        ret = list(ns["_bu_group_reset"](db, me, case["gid"], case.get("remark")))
    except Abort as exc:
        ret = {"aborted": exc.args[0]}
    return {"ret": ret, "pm": dump(db, "pm_calibration_adjustments"), "pot": dump(db, "calibration_adjustments"),
            "log": [dict(r) for r in db.execute("SELECT user_id, action, detail FROM activity_log ORDER BY id")]}


def _grouplock(ns, db, case):
    c = case["ctx"]
    gid = case["gid"]
    pm = db.execute("SELECT * FROM pm_calibration_sessions WHERE cycle_id=? AND tier='group' AND scope_key=?",
                    (PERIOD_ID, str(gid))).fetchone()
    ctx = {"period": {"id": PERIOD_ID}, "business_group": c.get("business_group"), "scope_label": c.get("scope_label", "Finance"),
           "session": dict(pm) if pm else None, "overalls": {int(k): v for k, v in case.get("overalls", {}).items()},
           "population": [dict(r) for r in db.execute(
               "SELECT id, full_name, company FROM users WHERE id IN (%s) ORDER BY id" % ",".join("?" * len(case["population"])),
               case["population"])]}
    u = user(db, case["uid"])
    done, skipped = ns["group_lock_people"](db, u, ctx, gid, case["sids"])
    out = {"ret": [done, skipped], "refresh": ns["_rec"]["refresh"],
           "locks": dump(db, "pm_group_locks", "rowid"), "potLocks": dump(db, "pot_group_locks", "rowid"),
           "log": [dict(r) for r in db.execute("SELECT user_id, action, detail FROM activity_log ORDER BY id")]}
    out.update({"pm": dump(db, "pm_calibration_adjustments"), "pot": dump(db, "calibration_adjustments"),
                "pmSessions": [dict(r) for r in db.execute("SELECT * FROM pm_calibration_sessions ORDER BY id")],
                "potSessions": [dict(r) for r in db.execute("SELECT * FROM calibration_sessions ORDER BY id")]})
    for s in out["pmSessions"] + out["potSessions"]:
        s["locked_by"] = s["locked_by"]
    return out


def _mode(ns, db, case):
    gid = case["gid"]
    m = ns["calib_group_mode"](gid)
    out = {"mode": m, "share": ns["gc_chief_share"](m), "word": ns["calib_group_mode_word"](m),
           "nobgceoOn": ns["calib_group_nobgceo_on"](gid), "n": ns["calib_group_nobgceo_n"](db, gid),
           "words": ns["calib_group_mode_words"](db, gid), "people": {}}
    for sid in case["subjects"]:
        s = user(db, sid)
        mf = ns["calib_group_mode_for"](db, gid, s)
        out["people"][str(sid)] = {"modeFor": mf, "share": ns["gc_chief_share"](mf), "group": ns["calibration_group_of"](db, sid),
                                   "reads": ns["gc_reads_only"](db, sid), "noBg": ns["calib_has_no_bgceo"](db, s)}
    return out


def _suggest(ns, db, case):
    r = ns["calib_suggest"](*case["args"])
    return list(r)


def _adminmode(ns, db, case):
    rq = case["request"]
    ns["request"] = types.SimpleNamespace(method="POST", form=Form(rq["form"]))
    ns["current_user"] = lambda: user(db, rq["uid"])
    ns["get_db"] = lambda: db
    ns["log_activity"] = ns["log_activity"]
    fn = ns["super_required"](ns["admin_pm_calibration_groups"])
    try:
        ret = fn()
    except Abort as exc:
        ret = {"aborted": exc.args[0]}
    return {"ret": ret, "flash": ns["_rec"]["flash"], "settings": dump(db, "app_settings", "key"),
            "log": [dict(r) for r in db.execute("SELECT user_id, action, detail FROM activity_log ORDER BY id")],
            "refresh": ns["_rec"]["refresh"]}


def _seat(ns, db, case):
    a = case["args"]
    return ns["_seat_scope_error"](user(db, case["uid"]), a[0], a[1], a[2] if len(a) > 2 else None,
                                   a[3] if len(a) > 3 else False)


KINDS = {"groups": _groups, "cgstate": _cgstate, "cgmove": _cgmove, "reset": _reset, "grouplock": _grouplock, "mode": _mode,
         "suggest": _suggest, "adminmode": _adminmode, "seat": _seat}


def run_case(src, case, mutate=None):
    db = build_db(case.get("world", {}))
    global SEEDED
    SEEDED = {r.get(k) for t in case.get("world", {}).values() for r in t for k in ("adjusted_at", "moved_at", "locked_at")}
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
        except Exception as exc:  # a mutation that crashes counts as a change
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
    a = ap.parse_args(argv)
    src = load(a.repo)
    cases = json.load(open(CASES_PATH))["cases"]
    res = derive(src, cases)
    doc = {"comment": "Generated by yearend_2.py from OneHR's own code; never hand-edited.",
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
