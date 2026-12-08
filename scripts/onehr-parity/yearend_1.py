"""Year-End slice 1: the BU CEO and BG CEO Talent Box move, the self-move refusal and the super admin's band remark gate.

As slice_c.py: OneHR's definitions at the baseline (read with `git show <sha>:app.py`, never imported, never run against a
real database) run on synthetic rows in an in-memory SQLite. Three kinds of case:
  - "apply": _talent_box_apply (L108375) with its real refusal order, the real calibration session / adjustment writers
    (_pm_calib_get_or_create_session, _pm_calib_upsert_adjustment, _get_or_create_calibration_session,
    _calibration_upsert_adjustment, the Group People row rules _gp_*), the real leader ability check (leader_can,
    leader_ability_off, leader_tier_ability, _leader_off over leader_role_access), _calib_self_msg, _calib_remark_over,
    _store_text and log_activity with _with_super_remark;
  - "gate": _super_band_remark_gate (L46267) with _super_band_remark, _super_band_action, SUPER_BAND_ENDPOINTS and the
    round remark fallback (_tb_round_remark_of over tb_rounds), on a fake Flask request;
  - "pure": the small rules alone (_calib_self_msg, _calib_remark_over, leader_tier_ability, talent_category,
    _super_band_action).

Shims (named; each returns what the case's "stubs" say, or is fixed). The Talent Box rounds and limits are slice 3:
  tb_offline_move_refusal (offline), _module_off_msg (module_off), _cg_tbox_move (a marker: the calibration group's own
  Talent Box path, not ported here), _tb_round_move_gate (round: [rnd, err]), _tb_r1_gp_take (r1: [why, gp, just]),
  _tb_r1_gp_records (recorded), window_closed_tier (window), _late_ctx_scopes (None), unit_out (unit_out label),
  _tb_bu_lock_of (bu_lock), _tb_round_open_note (round_note), gc_reads_only (gc_reads), _bg_closed (bg_closed),
  talent_box_rows (the case's rows), tb_counted_rows (the rows), tb_ratio_move_refusal (ratio), _prerun_on_event (no-op),
  active_cycle ({"name": "2026 Year-End"}), dl_picks (False), ai_draft.stored_text_refusal (true when the text holds
  "ignore previous": the screen itself is ai-hr's source-screen.ts, ported elsewhere), chair_on (False, as production),
  LEADER_DEFAULT_OFF (empty), CHAIR_TICK_ABILITIES (empty: it has no move key), LEADER_ABILITY_LABEL (the five move
  labels from LEADER_ABILITIES, L13654: OneHR builds the dict with a comprehension, so it can't be picked).
A case's "super_remark" puts the gate's g.super_band_remark in place (a request context), as the gate leaves it for a
super admin's move.

Run:
  python3 scripts/onehr-parity/yearend_1.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import sqlite3
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-yearend-1.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "yearend-1-%s.json" % SHA)

APP_DEFS = ("_row_get", "is_admin", "is_super", "_scope_is_group", "_bu_tier_ability", "leader_tier_ability",
            "_chair_off_ability", "_leader_off", "_leader_unit_out", "leader_can", "leader_ability_off",
            "_calib_self_msg", "_calib_remark_over", "_store_text", "talent_category", "_gp_adj_table",
            "_gp_actor_keeps", "_gp_row_of", "_gp_remark_is_new", "_gp_row_move_refusal", "_gp_writer_check",
            "_gp_prev_keep", "_get_or_create_calibration_session", "_calibration_upsert_adjustment",
            "_pm_calib_get_or_create_session", "_pm_calib_upsert_adjustment", "_super_remark_now", "_with_super_remark",
            "log_activity", "_super_band_remark", "_super_band_action", "_tb_round_remark_of",
            "_super_band_remark_gate", "_talent_box_apply")
APP_CONSTANTS = ("GP_ROW_REMARK_MSG", "_GP_SUPER_SQL", "_CALIB_AXIS_TIERS", "CALIB_REMARK_MAX_CHARS",
                 "_REVIEW_REMARK_MAX_WORDS", "STORE_TEXT_REFUSAL", "SUPER_BAND_REMARK_MAX", "LEADER_TIER_ROLE",
                 "CHAIR_TIER_ROLE", "GC_READS_ONLY_MSG", "TALENT_PIP", "TALENT_BOX_CATEGORIES", "PM_BAND_ORDER",
                 "TALENT_POTENTIAL_ORDER", "SUPER_BAND_ENDPOINTS", "SUPER_BAND_DEFAULT_ACTION",
                 "TB_ROUND_REMARK_ENDPOINTS", "GRADEH_PATHS", "BU_GROUP_PREFIX")
LEADER_ABILITY_LABEL = {"hod.move": "Move a band with a remark, and submit", "bu.move": "Move a band within the curve rule",
                        "cg.move": "Move a band within the curve rule", "bg.move": "Move someone in the Talent Box",
                        "gc.move": "Move someone in it", "cg.lock": "Lock the group"}
PERIOD_ID, CYCLE_ID = 7, 8

SCHEMA = """
CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT, admin_bg TEXT, full_name TEXT, company TEXT);
CREATE TABLE pm_calibration_sessions (id INTEGER PRIMARY KEY, cycle_id INTEGER, tier TEXT, scope_key TEXT,
  business_group TEXT, scope_label TEXT, locked_at TEXT);
CREATE TABLE calibration_sessions (id INTEGER PRIMARY KEY, cycle_id INTEGER, tier TEXT, scope_key TEXT,
  business_group TEXT, scope_label TEXT, locked_at TEXT);
CREATE TABLE pm_calibration_adjustments (id INTEGER PRIMARY KEY, session_id INTEGER, subject_id INTEGER,
  original_band TEXT, adjusted_band TEXT, justification TEXT, adjusted_by INTEGER, adjusted_at TEXT, seen_band TEXT,
  pinned TEXT, gp_set INTEGER, gp_prev TEXT);
CREATE TABLE calibration_adjustments (id INTEGER PRIMARY KEY, session_id INTEGER, subject_id INTEGER,
  original_band TEXT, adjusted_band TEXT, justification TEXT, adjusted_by INTEGER, adjusted_at TEXT, seen_band TEXT,
  pinned TEXT, gp_set INTEGER, gp_prev TEXT);
CREATE TABLE activity_log (id INTEGER PRIMARY KEY, user_id INTEGER, action TEXT, detail TEXT, target_user_id INTEGER);
CREATE TABLE pm_group_locks (cycle_id INTEGER, group_id INTEGER, subject_id INTEGER);
CREATE TABLE pot_group_locks (cycle_id INTEGER, group_id INTEGER, subject_id INTEGER);
CREATE TABLE leader_role_access (ability TEXT PRIMARY KEY, allowed INTEGER);
CREATE TABLE tb_rounds (id INTEGER PRIMARY KEY, remark TEXT, mode TEXT, locked_at TEXT);
"""
TABLES = ("users", "pm_calibration_sessions", "calibration_sessions", "pm_calibration_adjustments",
          "calibration_adjustments", "activity_log", "pm_group_locks", "pot_group_locks", "leader_role_access",
          "tb_rounds")


class GPRowRemarkRequired(ValueError):
    pass


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "app_order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def namespace(src, case, mutate=None):
    st = case.get("stubs", {})
    rec = {"r1_records": 0, "flash": None}
    rows = [{"user": {"id": int(k)}, "perf_band": v.get("perf_band"), "pot_band": v.get("pot_band"),
             "overall": v.get("overall")} for k, v in sorted(case.get("rows", {}).items(), key=lambda kv: int(kv[0]))]
    req_ctx = "super_remark" in case or case.get("kind") == "gate"
    g = types.SimpleNamespace()
    if case.get("super_remark") is not None:
        g.super_band_remark = case["super_remark"]
    ns = {"sqlite3": sqlite3, "json": json, "os": os, "g": g, "has_request_context": lambda: req_ctx,
          "GPRowRemarkRequired": GPRowRemarkRequired, "LEADER_ABILITY_LABEL": LEADER_ABILITY_LABEL,
          "LEADER_DEFAULT_OFF": frozenset(), "CHAIR_TICK_ABILITIES": {}, "chair_on": lambda: False,
          "ai_draft": types.SimpleNamespace(
              stored_text_refusal=lambda t, who="self": True if "ignore previous" in (t or "").lower() else None),
          "dl_picks": lambda: False, "dl_label": lambda: "",
          "active_cycle": lambda db: {"name": "2026 Year-End"},
          "unit_out": lambda db, u: {"label": st["unit_out"]} if st.get("unit_out") else None,
          "tb_offline_move_refusal": lambda db, ctx, sid: st.get("offline"),
          "_module_off_msg": lambda *a, **k: st.get("module_off"),
          "_cg_tbox_move": lambda *a, **k: (True, "CG_TBOX_MOVE"),
          "_tb_round_move_gate": lambda db, u, tier, ctx, sid: tuple(st.get("round") or (None, None)),
          "_tb_r1_gp_take": lambda db, u, ctx, sid, just, behalf=False: (
              (st["r1"][0], st["r1"][1], st["r1"][2] if len(st["r1"]) > 2 else just) if st.get("r1") else (None, False, just)),
          "window_closed_tier": lambda db, tier, which, scope=None: st.get("window"),
          "_late_ctx_scopes": lambda ctx: None,
          "_tb_bu_lock_of": lambda db, sid, period_id=None: st.get("bu_lock"),
          "_tb_round_open_note": lambda db, u, ctx: st.get("round_note") or "",
          "gc_reads_only": lambda db, sid: st.get("gc_reads"),
          "_bg_closed": lambda *a: st.get("bg_closed"),
          "talent_box_rows": lambda db, ctx: rows,
          "tb_counted_rows": lambda db, ctx, all_rows, kind: all_rows,
          "tb_ratio_move_refusal": lambda *a: st.get("ratio"),
          "_prerun_on_event": lambda *a, **k: None}

    def r1_records(*a, **k):
        rec["r1_records"] += 1
    ns["_tb_r1_gp_records"] = r1_records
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


def dump(db, table, seeded_at):
    out = []
    for r in db.execute("SELECT * FROM %s ORDER BY id" % table):
        d = dict(r)
        if "adjusted_at" in d and d["adjusted_at"] not in seeded_at:
            d["adjusted_at"] = "NOW"
        out.append(d)
    return out


def _apply(ns, db, case):
    call = case["call"]
    u = dict(db.execute("SELECT * FROM users WHERE id=?", (call["uid"],)).fetchone())
    pop = [dict(r) for r in db.execute("SELECT id, full_name, company FROM users WHERE id IN (%s) ORDER BY id" % ",".join(
        "?" * len(case["population"])), case["population"])]
    c = dict({"scope_key": "BGA|CoA", "business_group": "BGA", "scope_label": "CoA"}, **case.get("ctx", {}))
    tier = call["tier"]

    def sess(table, cid):
        r = db.execute("SELECT * FROM %s WHERE cycle_id=? AND tier=? AND scope_key=?" % table,
                       (cid, tier, c["scope_key"])).fetchone()
        return dict(r) if r else None
    ctx = dict(c, period={"id": PERIOD_ID}, cycle_id=CYCLE_ID, population=pop,
               pm_session=sess("pm_calibration_sessions", PERIOD_ID), pot_session=sess("calibration_sessions", CYCLE_ID))
    seeded = {r.get("adjusted_at") for t in ("pm_calibration_adjustments", "calibration_adjustments")
              for r in case.get("world", {}).get(t, [])}
    try:
        ok, msg = ns["_talent_box_apply"](db, u, tier, ctx, call["subject"], call.get("perf"), call.get("pot"),
                                          call.get("just"), fit=call.get("fit", False), gp=call.get("gp", False),
                                          behalf=call.get("behalf", False))
        ret = [ok, msg]
    except GPRowRemarkRequired as exc:
        ret = {"raised": "GPRowRemarkRequired", "msg": str(exc)}
    return {"ret": ret,
            "pm": dump(db, "pm_calibration_adjustments", seeded), "pot": dump(db, "calibration_adjustments", seeded),
            "pmSessions": [dict(r) for r in db.execute("SELECT * FROM pm_calibration_sessions ORDER BY id")],
            "potSessions": [dict(r) for r in db.execute("SELECT * FROM calibration_sessions ORDER BY id")],
            "log": [dict(r) for r in db.execute("SELECT user_id, action, detail, target_user_id FROM activity_log ORDER BY id")],
            "r1Records": ns["_rec"]["r1_records"]}


def _gate(ns, db, case):
    rq = case["request"]
    flashed = []
    ns["request"] = types.SimpleNamespace(
        method=rq.get("method", "POST"), endpoint=rq["endpoint"], path=rq.get("path", "/x"), form=rq.get("form", {}),
        is_json=bool(rq.get("json") is not None), get_json=lambda silent=True: rq.get("json"),
        headers=rq.get("headers", {}))
    ns["session"] = {"user_id": rq.get("uid")} if rq.get("uid") else {}
    ns["current_user"] = lambda: (dict(db.execute("SELECT * FROM users WHERE id=?", (rq["uid"],)).fetchone())
                                  if rq.get("uid") else None)
    ns["get_db"] = lambda: db
    ns["gradeh_on"] = lambda: bool(rq.get("gradeh_on"))
    ns["jsonify"] = lambda d: {"json": d}
    ns["flash"] = lambda msg, cat=None: flashed.append(msg)
    ns["redirect"] = lambda to: "REDIRECT"
    ns["url_for"] = lambda name: "/" + name
    ns["_referer_path"] = lambda fallback: fallback
    r = ns["_super_band_remark_gate"]()
    if isinstance(r, tuple):
        r = {"json": r[0]["json"], "status": r[1]}
    return {"ret": r, "flash": flashed, "remark": getattr(ns["g"], "super_band_remark", None)}


def _pure(ns, db, case):
    r = ns[case["fn"]](*case["args"])
    return list(r) if isinstance(r, tuple) else r


def run_case(src, case, mutate=None):
    ns = namespace(src, case, mutate)
    db = build_db(case.get("world", {}))
    try:
        return {"apply": _apply, "gate": _gate, "pure": _pure}[case["kind"]](ns, db, case)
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
    doc = {"comment": "Generated by yearend_1.py from OneHR's own code; never hand-edited.",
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
