"""Writes cases-yearend-3b1.json: synthetic worlds for yearend_3b1.py (Talent Box Round 2: state, unit group, release hold, the
move gate, the lock refusals, the lock-by day, the actor, the Round 1 Group People rules, the pure card helpers), each tagged with
the guard it pins. Run once after an edit. Synthetic names only. Dates: today is Thu 10 Dec 2026 12:00 MYT (04:00 UTC)."""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
CASES = []
P, C = 7, 8                       # period id, cycle id (they differ on purpose)
PAST, FUT = "2026-12-10 03:00:00", "2026-12-10 05:00:00"    # UTC, against 04:00 UTC now
LOCK = "2026-12-01 01:00:00"
SHORT = {"CoA": "Alpha", "CoB": "Beta", "CoC": "Gamma", "CoD": "Delta"}
ST = {"company_short": SHORT, "bg_names": {"BGA": "Group Alpha"}, "org_map": {"BGA": ["CoA", "CoB", "CoC", "CoD"], "BGB": ["CoE"]}}


def call(fn, *args, **kw):
    return {"fn": fn, "args": list(args), "kw": kw}


def case(cid, guards, calls, world=None, stubs=None, ctx=None):
    c = {"id": cid, "guards": guards, "world": world or {}, "stubs": dict(ST, **(stubs or {})), "calls": calls}
    if ctx is not None:
        c["ctx"] = ctx
    CASES.append(c)


def one(cid, guards, fn, *args, world=None, stubs=None, ctx=None, **kw):
    case(cid, guards, [call(fn, *args, **kw)], world, stubs, ctx)


DB, CTX = {"$db": 0}, {"$ctx": 0}


def U(i):
    return {"$user": i}


USERS = [{"id": 1, "role": "admin", "admin_bg": None, "bgceo_bg": None}, {"id": 2, "role": "admin", "admin_bg": "BGA", "bgceo_bg": None},
         {"id": 3, "role": "user", "admin_bg": None, "bgceo_bg": "BGA"}, {"id": 4, "role": "user", "admin_bg": None, "bgceo_bg": "BGB"},
         {"id": 5, "role": "user", "admin_bg": None, "bgceo_bg": None}, {"id": 6, "role": "admin", "admin_bg": None, "bgceo_bg": "BGA"}]
POP = [{"id": 11, "company": "CoA", "business_group": "BGA"}, {"id": 12, "company": "CoB", "business_group": "BGA"},
       {"id": 13, "company": "CoC", "business_group": "BGA"}, {"id": 14, "company": "CoD", "business_group": "BGA"},
       {"id": 16, "company": None, "business_group": "BGA"}]
SESS = {"locked_at": LOCK}


def ctx(pm=None, pot=None, pop=None, bg="BGA", cycle=C):
    return {"business_group": bg, "cycle_id": cycle, "period": {"id": P}, "scope_key": "bg", "population": pop or POP,
            "pm_session": pm, "pot_session": pot}


LOCKED = ctx(SESS, SESS)
OPEN = ctx(None, None)


def R(i, co, bg="BGA", actual=5.0, **kw):
    r = {"id": i, "period_id": P, "cycle_id": C, "business_group": bg, "company": co, "forecast_pct": 4.0, "actual_pct": actual}
    r.update(kw)
    return r


def JN(lead, members, curve_of=None, bg="BGA", cyc=C):
    return [{"cycle_id": cyc, "business_group": bg, "company": m, "lead": lead, "curve_of": curve_of if m == members[0] else None}
            for m in members]


def W(users=USERS, **tables):
    w = {"users": users}
    w.update(tables)
    return w


def BL(*cos, co_extra=None):
    out = [{"period_id": P, "business_group": "BGA", "company": c, "locked_at": LOCK, "locked_by": 3} for c in cos]
    return out


# ---- _tb_round_state
for cid, g, row in (
        ("state-no-actual", ["st-none-actual", "st-locked-first"], R(1, "CoA", actual=None, locked_at=LOCK, mode="admin")),
        ("state-locked-beats-mode", ["st-locked", "st-locked-first"], R(1, "CoA", locked_at=LOCK, mode="bgceo", due_at=PAST)),
        ("state-actual-zero", ["st-none-actual"], R(1, "CoA", actual=0.0, curve_before="positive")),
        ("state-open-admin", ["st-mode", "st-due-mode"], R(1, "CoA", mode="admin", due_at=PAST)),
        ("state-due", ["st-due", "st-due-time", "st-due-mode"], R(1, "CoA", mode="bgceo", due_at=PAST)),
        ("state-due-iso-t", ["st-due", "st-due-parse"], R(1, "CoA", mode="bgceo", due_at="2026-12-10T03:00")),
        ("state-bgceo-future", ["st-due-time"], R(1, "CoA", mode="bgceo", due_at=FUT)),
        ("state-due-equal-now", ["st-due-time"], R(1, "CoA", mode="bgceo", due_at="2026-12-10 04:00:00")),
        ("state-due-null", ["st-due-null"], R(1, "CoA", mode="bgceo", due_at=None)),
        ("state-due-blank", ["st-due-null"], R(1, "CoA", mode="bgceo", due_at="")),
        ("state-due-garbage", ["st-due-parse"], R(1, "CoA", mode="bgceo", due_at="soon")),
        ("state-mode-other", ["st-due-mode"], R(1, "CoA", mode="staff", due_at=PAST)),
        ("state-mode-blank", ["st-mode"], R(1, "CoA", mode="", curve_before="positive", curve_after="normal")),
        ("state-same-null", ["st-curve-null", "st-curve-same"], R(1, "CoA")),
        ("state-same-before-null", ["st-curve-null"], R(1, "CoA", curve_after="normal")),
        ("state-same-after-null", ["st-curve-null"], R(1, "CoA", curve_before="normal")),
        ("state-same-equal", ["st-curve-same"], R(1, "CoA", curve_before="positive", curve_after="positive")),
        ("state-waiting", ["st-curve-diff"], R(1, "CoA", curve_before="negative", curve_after="normal")),
        ("state-waiting-before-null", ["st-curve-diff", "st-curve-null"], R(1, "CoA", curve_after="positive")),
        ("state-waiting-after-null", ["st-curve-diff", "st-curve-null"], R(1, "CoA", curve_before="negative"))):
    case(cid, g, [call("_tb_round_state", {"$round": 1})], W(tb_rounds=[row]))
one("state-null-row", ["st-none-row"], "_tb_round_state", None)

# ---- _tb_round_row / _unit_open / _open_units / _remark_of
RW = W(tb_rounds=[R(1, "CoA", mode="admin", remark="r-a"), R(2, "CoB", locked_at=LOCK, mode="admin", remark="r-b"),
                  R(3, "CoC", remark="r-c"), R(4, "CoD", mode="bgceo", due_at=PAST, remark="r-d"),
                  dict(R(5, "CoE", bg="BGB", mode="admin", remark="r-e")), dict(R(6, "CoA", mode="admin", remark="old"), period_id=99, cycle_id=98)])
for cid, g, args in (("row-hit", ["row-key"], (DB, P, "BGA", "CoA")), ("row-other-bg", ["row-key"], (DB, P, "BGB", "CoA")),
                     ("row-other-period", ["row-key"], (DB, 55, "BGA", "CoA")), ("row-no-company", ["row-company"], (DB, P, "BGA", "")),
                     ("row-none-company", ["row-company"], (DB, P, "BGA", None)), ("row-absent", ["row-key"], (DB, P, "BGA", "CoZ"))):
    one(cid, g, "_tb_round_row", *args, world=RW)
for cid, g, args in (
        ("uopen-by-period", ["uo-period"], (DB, P, "BGA", "CoA")), ("uopen-by-cycle", ["uo-cycle"], (DB, C, "BGA", "CoA")),
        ("uopen-locked", ["uo-locked"], (DB, P, "BGA", "CoB")), ("uopen-no-mode", ["uo-mode"], (DB, P, "BGA", "CoC")),
        ("uopen-due-still-open", ["uo-mode"], (DB, P, "BGA", "CoD")), ("uopen-other-bg", ["uo-bg"], (DB, P, "BGB", "CoA")),
        ("uopen-other-co", ["uo-company"], (DB, P, "BGA", "CoZ")), ("uopen-no-cycle", ["uo-args"], (DB, 0, "BGA", "CoA")),
        ("uopen-none-cycle", ["uo-args"], (DB, None, "BGA", "CoA")), ("uopen-no-bg", ["uo-args"], (DB, P, "", "CoA")),
        ("uopen-no-co", ["uo-args"], (DB, P, "BGA", "")), ("uopen-old-period", ["uo-period"], (DB, 98, "BGA", "CoA"))):
    one(cid, g, "_tb_round_unit_open", *args, world=RW)
one("openunits-a", ["ou-filter", "ou-state", "ou-key"], "_tb_round_open_units", DB, P, "BGA", world=RW)
one("openunits-b", ["ou-bg"], "_tb_round_open_units", DB, P, "BGB", world=RW)
one("openunits-none", ["ou-filter"], "_tb_round_open_units", DB, 55, "BGA", world=RW)
for cid, g, raw in (("remark-hit", ["rm-open"], 1), ("remark-str-id", ["rm-int"], "1"), ("remark-locked", ["rm-open"], 2),
                    ("remark-no-mode", ["rm-open"], 3), ("remark-bad", ["rm-int"], "abc"), ("remark-none", ["rm-int"], None),
                    ("remark-missing", ["rm-open"], 77), ("remark-float", ["rm-int"], 1.0), ("remark-blank", ["rm-int"], "")):
    one(cid, g, "_tb_round_remark_of", DB, raw, world=RW)

# ---- _tb_round_group / rows_of / label / ctx
J2 = W(calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoB"))
J3 = W(calib_unit_joins=JN("CoB", ["CoB", "CoA", "CoC"], "CoC"))
J3L = W(calib_unit_joins=JN("CoB", ["CoB", "CoA", "CoC"], None))
JBAD = W(calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoZ"))
JSOLO = W(calib_unit_joins=JN("CoA", ["CoA"]))
JOTH = W(calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoB", bg="BGB"))
for cid, g, world, co in (
        ("group-single", ["gr-none"], W(), "CoA"), ("group-join-lead", ["gr-join", "gr-follow"], J2, "CoA"),
        ("group-join-member", ["gr-join", "gr-follow"], J2, "CoB"), ("group-join-3-lead-order", ["gr-join", "gr-order"], J3, "CoC"),
        ("group-join-3-follow-last", ["gr-follow"], J3, "CoB"), ("group-join-3-no-curve", ["gr-follow", "gr-lead-default"], J3L, "CoA"),
        ("group-curve-not-member", ["gr-follow", "gr-lead-default"], JBAD, "CoB"), ("group-solo-join", ["gr-none"], JSOLO, "CoA"),
        ("group-other-bg", ["gr-none", "gr-key"], JOTH, "CoA"), ("group-no-company", ["gr-args"], J2, "")):
    one(cid, g, "_tb_round_group", DB, C, "BGA", co, world=world)
one("group-no-cycle", ["gr-args"], "_tb_round_group", DB, 0, "BGA", "CoA", world=J2)
one("group-period-id-misses", ["gr-key"], "_tb_round_group", DB, P, "BGA", "CoA", world=J2)
RR = W(tb_rounds=[R(1, "CoA"), R(2, "CoB"), R(3, "CoC")])
for cid, g, world, mem in (("rows-order", ["rows-order"], RR, ["CoC", "CoA", "CoB"]), ("rows-partial", ["rows-partial"], RR, ["CoB", "CoZ", "CoA"]),
                           ("rows-none", ["rows-partial"], RR, ["CoZ"]), ("rows-single", ["rows-order"], RR, ["CoB"]),
                           ("rows-other-bg", ["rows-key"], W(tb_rounds=[R(1, "CoA", bg="BGB")]), ["CoA"])):
    one(cid, g, "_tb_round_rows_of", DB, P, "BGA", mem, world=world)
one("label-single", ["lb-short"], "_tb_round_label", "BGA", "CoA")
one("label-no-short", ["lb-fallback"], "_tb_round_label", "BGA", "CoQ", stubs={"co_names": {"BGA|CoQ": "Quebec Unit"}})
one("label-raw", ["lb-fallback"], "_tb_round_label", "BGA", "CoQ")
one("label-join", ["lb-join"], "_tb_round_label", "BGA", "CoA", world=J2)
one("label-join-3", ["lb-join"], "_tb_round_label", "BGA", "CoB", world=J3)
one("label-join-member-not-lead", ["lb-join"], "_tb_round_label", "BGA", "CoB", world=J2)
one("label-empty", ["lb-fallback"], "_tb_round_label", "BGA", "")
one("rctx-ok", ["rc-ok"], "_tb_round_ctx", DB, U(1), "BGA", world=W(), ctx=LOCKED)
one("rctx-abort", ["rc-abort"], "_tb_round_ctx", DB, U(1), "BGA", world=W(), stubs={"resolve": "abort"})
one("rctx-abort-named", ["rc-abort"], "_tb_round_ctx", DB, U(1), "BGA", world=W(), stubs={"resolve": "abort", "bg_names": {"BGA": "Group Alpha"}})
one("rctx-abort-raw", ["rc-abort"], "_tb_round_ctx", DB, U(1), "BGQ", world=W(), stubs={"resolve": "abort"})

# ---- _tb_round_locked
for cid, g, world, c_, mem in (
        ("locked-all-bu", ["lk-all", "lk-key"], W(talent_box_bu_locks=BL("CoA", "CoB")), OPEN, ["CoA", "CoB"]),
        ("locked-some-bu", ["lk-all"], W(talent_box_bu_locks=BL("CoA")), OPEN, ["CoA", "CoB"]),
        ("locked-single-bu", ["lk-all", "lk-key"], W(talent_box_bu_locks=BL("CoA")), OPEN, ["CoA"]),
        ("locked-whole", ["lk-sessions"], W(), LOCKED, ["CoA"]),
        ("locked-pm-only", ["lk-sessions"], W(), ctx(SESS, None), ["CoA"]),
        ("locked-pot-only", ["lk-sessions"], W(), ctx(None, SESS), ["CoA"]),
        ("locked-pm-blank", ["lk-sessions"], W(), ctx({"locked_at": None}, SESS), ["CoA"]),
        ("locked-pot-blank", ["lk-sessions"], W(), ctx(SESS, {"locked_at": None}), ["CoA"]),
        ("locked-neither", ["lk-sessions"], W(), OPEN, ["CoA"]),
        ("locked-other-bg-lock", ["lk-key"], W(talent_box_bu_locks=[{"period_id": P, "business_group": "BGB", "company": "CoA", "locked_at": LOCK}]), OPEN, ["CoA"]),
        ("locked-other-period-lock", ["lk-key"], W(talent_box_bu_locks=[{"period_id": 55, "business_group": "BGA", "company": "CoA", "locked_at": LOCK}]), OPEN, ["CoA"]),
        ("locked-nounit-row-ignored", ["lk-nounit"], W(talent_box_bu_locks=[{"period_id": P, "business_group": "BGA", "company": "", "locked_at": LOCK}]), OPEN, [""]),
        ("locked-empty-members", ["lk-empty"], W(), OPEN, [])):
    case(cid, g, [call("_tb_round_locked", DB, CTX, mem)], world, None, c_)

# ---- _tb_round_released
REL = (("leader_releases", "rel-leader"), ("result_releases", "rel-result"), ("talent_releases", "rel-talent"))
for tbl, g in REL:
    for sid, idn, gg in ((11, "period", "rel-period-id"), (11, "cycle", "rel-cycle-id")):
        cyc = P if idn == "period" else C
        one("released-%s-%s" % (tbl, idn), [g, gg], "_tb_round_released", DB, CTX, ["CoA"], world=W(**{tbl: [{"subject_id": sid, "cycle_id": cyc}]}), ctx=LOCKED)
    one("released-%s-other-person" % tbl, [g, "rel-members"], "_tb_round_released", DB, CTX, ["CoA"], world=W(**{tbl: [{"subject_id": 12, "cycle_id": C}]}), ctx=LOCKED)
    one("released-%s-other-cycle" % tbl, [g, "rel-cycle-key"], "_tb_round_released", DB, CTX, ["CoA"], world=W(**{tbl: [{"subject_id": 11, "cycle_id": 99}]}), ctx=LOCKED)
    one("released-%s-second-member" % tbl, [g, "rel-members"], "_tb_round_released", DB, CTX, ["CoA", "CoB"], world=W(**{tbl: [{"subject_id": 12, "cycle_id": C}]}), ctx=LOCKED)
one("released-none", ["rel-none"], "_tb_round_released", DB, CTX, ["CoA"], world=W(), ctx=LOCKED)
one("released-no-members", ["rel-empty"], "_tb_round_released", DB, CTX, ["CoZ"], world=W(leader_releases=[{"subject_id": 11, "cycle_id": C}]), ctx=LOCKED)
one("released-unitless-person", ["rel-empty", "rel-members"], "_tb_round_released", DB, CTX, [""], world=W(leader_releases=[{"subject_id": 16, "cycle_id": C}]), ctx=LOCKED)

# ---- _tb_round_release_hold
HOLD = W(tb_rounds=[R(1, "CoA", curve_before="positive", curve_after="normal"), R(2, "CoB", mode="admin"), R(3, "CoC", mode="bgceo", due_at=PAST),
                    R(4, "CoD", locked_at=LOCK, mode="admin"), R(5, "CoE", actual=None), R(6, "CoF", curve_before="normal"), R(7, "CoG", bg="BGB", mode="admin")])
SUBS = lambda *cos: [{"business_group": "BGA", "company": c} for c in cos]
one("hold-waiting", ["hd-waiting", "hd-key"], "_tb_round_release_hold", DB, P, SUBS("CoA"), world=HOLD)
one("hold-open", ["hd-open", "hd-key"], "_tb_round_release_hold", DB, P, SUBS("CoB"), world=HOLD)
one("hold-due", ["hd-due", "hd-key"], "_tb_round_release_hold", DB, P, SUBS("CoC"), world=HOLD)
one("hold-locked-not-held", ["hd-states", "hd-key"], "_tb_round_release_hold", DB, P, SUBS("CoD"), world=HOLD)
one("hold-none-not-held", ["hd-states", "hd-key"], "_tb_round_release_hold", DB, P, SUBS("CoE"), world=HOLD)
one("hold-same-not-held", ["hd-states", "hd-key"], "_tb_round_release_hold", DB, P, SUBS("CoF"), world=HOLD)
one("hold-sorted", ["hd-sorted", "hd-key"], "_tb_round_release_hold", DB, P, SUBS("CoC", "CoB", "CoA"), world=HOLD)
one("hold-deduped", ["hd-dedupe", "hd-key"], "_tb_round_release_hold", DB, P, SUBS("CoB", "CoB", "CoB"), world=HOLD)
one("hold-nothing-held", ["hd-empty", "hd-key"], "_tb_round_release_hold", DB, P, SUBS("CoA"), world=W(tb_rounds=[R(1, "CoA", locked_at=LOCK, mode="admin")]))
one("hold-no-subs", ["hd-empty", "hd-key"], "_tb_round_release_hold", DB, P, [], world=HOLD)
one("hold-other-bg-person", ["hd-key"], "_tb_round_release_hold", DB, P, [{"business_group": "BGB", "company": "CoB"}], world=HOLD)
one("hold-unitless-person", ["hd-key"], "_tb_round_release_hold", DB, P, [{"business_group": "BGA", "company": None}], world=HOLD)
one("hold-other-period", ["hd-period", "hd-key"], "_tb_round_release_hold", DB, 99, SUBS("CoB"), world=HOLD)
HOLDJ = W(tb_rounds=[R(2, "CoB", mode="admin"), R(1, "CoA", mode="admin")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA"))
# OneHR quirk: _tb_round_release_hold passes the PERIOD id where _tb_round_group wants the cycle id, so a join stored under the cycle (C)
# is not found (each member is its own label) and one stored under the period id (P) is.
one("hold-joined-at-cycle-not-found", ["hd-pid-key", "hd-key"], "_tb_round_release_hold", DB, P, SUBS("CoA", "CoB"), world=HOLDJ)
HOLDJP = W(tb_rounds=[R(2, "CoB", mode="admin"), R(1, "CoA", mode="admin")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA", cyc=P))
one("hold-joined-one-label", ["hd-dedupe", "hd-lead", "hd-key", "hd-pid-key"], "_tb_round_release_hold", DB, P, SUBS("CoA", "CoB"), world=HOLDJP)
one("hold-joined-member-only", ["hd-lead", "hd-key", "hd-pid-key"], "_tb_round_release_hold", DB, P, SUBS("CoB"), world=HOLDJP)

# ---- _tb_round_open_note
ON = W(tb_rounds=[R(1, "CoB", mode="admin"), R(2, "CoA", mode="bgceo", due_at=FUT), R(3, "CoC", locked_at=LOCK, mode="admin")])
one("note-super", ["nt-super", "nt-sorted"], "_tb_round_open_note", DB, U(1), CTX, world=ON, ctx=LOCKED)
one("note-bgceo", ["nt-bgceo-mode"], "_tb_round_open_note", DB, U(3), CTX, world=ON, ctx=LOCKED)
one("note-bgadmin", ["nt-super"], "_tb_round_open_note", DB, U(2), CTX, world=ON, ctx=LOCKED)
one("note-bgceo-admin-only", ["nt-bgceo-mode"], "_tb_round_open_note", DB, U(3), CTX, world=W(tb_rounds=[R(1, "CoB", mode="admin")]), ctx=LOCKED)
one("note-none-open", ["nt-empty"], "_tb_round_open_note", DB, U(1), CTX, world=W(), ctx=LOCKED)
one("note-joined-once", ["nt-dedupe", "nt-key"], "_tb_round_open_note", DB, U(1), CTX,
    world=W(tb_rounds=[R(1, "CoA", mode="admin"), R(2, "CoB", mode="admin")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")), ctx=LOCKED)
one("note-user-none", ["nt-super"], "_tb_round_open_note", DB, None, CTX, world=ON, ctx=LOCKED)

# ---- _tb_r1_super_move_refusal
def r1(cid, g, uid, co, behalf=False, world=None, c_=None):
    one(cid, g, "_tb_r1_super_move_refusal", DB, U(uid) if uid else None, CTX, co, behalf=behalf, world=world or W(), ctx=c_ or LOCKED)


r1("r1ref-not-super", ["r1-super"], 5, "CoA")
r1("r1ref-bg-admin", ["r1-super"], 2, "CoA")
r1("r1ref-bgceo", ["r1-super"], 3, "CoA")
r1("r1ref-no-user", ["r1-super"], None, "CoA")
r1("r1ref-not-super-beats-company", ["r1-super-first"], 5, "")
r1("r1ref-no-company", ["r1-company"], 1, "")
r1("r1ref-none-company", ["r1-company"], 1, None)
r1("r1ref-not-locked", ["r1-locked"], 1, "CoA", c_=OPEN)
r1("r1ref-not-locked-behalf", ["r1-behalf"], 1, "CoA", behalf=True, c_=OPEN)
r1("r1ref-locked-behalf-is-fine", ["r1-behalf"], 1, "CoA", behalf=True)
r1("r1ref-clear", ["r1-clear"], 1, "CoA")
r1("r1ref-r2-locked", ["r1-r2-locked", "r1-order"], 1, "CoA", world=W(tb_rounds=[R(1, "CoA", locked_at=LOCK, mode="admin")]))
r1("r1ref-r2-locked-beats-actual", ["r1-order"], 1, "CoA", world=W(tb_rounds=[R(1, "CoA", locked_at=LOCK, actual=7.0)]))
r1("r1ref-actual-in", ["r1-actual"], 1, "CoA", world=W(tb_rounds=[R(1, "CoA")]))
r1("r1ref-actual-zero", ["r1-actual"], 1, "CoA", world=W(tb_rounds=[R(1, "CoA", actual=0.0)]))
r1("r1ref-actual-null", ["r1-actual"], 1, "CoA", world=W(tb_rounds=[R(1, "CoA", actual=None)]))
r1("r1ref-actual-beats-released", ["r1-order"], 1, "CoA", world=W(tb_rounds=[R(1, "CoA")], leader_releases=[{"subject_id": 11, "cycle_id": C}]))
r1("r1ref-released", ["r1-released"], 1, "CoA", world=W(leader_releases=[{"subject_id": 11, "cycle_id": C}]))
r1("r1ref-released-talent", ["r1-released"], 1, "CoA", world=W(talent_releases=[{"subject_id": 11, "cycle_id": P}]))
r1("r1ref-released-other-unit", ["r1-released"], 1, "CoA", world=W(leader_releases=[{"subject_id": 13, "cycle_id": C}]))
r1("r1ref-joined-member-row-locked", ["r1-group"], 1, "CoA",
   world=W(tb_rounds=[R(2, "CoB", locked_at=LOCK, mode="admin")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
r1("r1ref-joined-member-actual", ["r1-group"], 1, "CoA",
   world=W(tb_rounds=[R(2, "CoB")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
r1("r1ref-joined-member-released", ["r1-group"], 1, "CoA",
   world=W(leader_releases=[{"subject_id": 12, "cycle_id": C}], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
r1("r1ref-joined-locked-by-bu", ["r1-group", "r1-locked", "lk-key"], 1, "CoA", c_=OPEN,
   world=W(talent_box_bu_locks=BL("CoA", "CoB"), calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
r1("r1ref-joined-half-bu-locked", ["r1-group", "r1-locked"], 1, "CoA", c_=OPEN,
   world=W(talent_box_bu_locks=BL("CoA"), calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
r1("r1ref-ctx-no-cycle-uses-period", ["r1-cycle"], 1, "CoA", c_=dict(LOCKED, cycle_id=None),
   world=W(calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA", cyc=P), tb_rounds=[R(2, "CoB")]))

# ---- _tb_r1_gp_take
def gp(cid, g, uid, sid, just, behalf=False, world=None, c_=None, stubs=None):
    one(cid, g, "_tb_r1_gp_take", DB, U(uid), CTX, sid, just, behalf=behalf, world=world or W(), ctx=c_ or LOCKED, stubs=stubs)


gp("gp-no-subject", ["gp-subject"], 1, 999, "why")
gp("gp-unitless", ["gp-subject"], 1, 16, "why")
gp("gp-open-no-behalf", ["gp-neither"], 1, 11, "why", c_=OPEN)
gp("gp-locked-behalf", ["gp-meanwhile"], 1, 11, "why", behalf=True)
gp("gp-locked-ok", ["gp-after"], 1, 11, "my reason")
gp("gp-behalf-ok", ["gp-before"], 1, 11, "my reason", behalf=True, c_=OPEN)
gp("gp-refused-not-super", ["gp-why"], 5, 11, "x")
gp("gp-refused-actual-in", ["gp-why"], 1, 11, "x", world=W(tb_rounds=[R(1, "CoA")]))
gp("gp-behalf-refusal-keeps-flag", ["gp-why", "gp-behalf-arg"], 1, 11, "x", behalf=True, c_=OPEN, world=W(tb_rounds=[R(1, "CoA")]))
gp("gp-locked-blank-remark", ["gp-need-after", "gp-blank"], 1, 11, "")
gp("gp-locked-space-remark", ["gp-blank"], 1, 11, "   ")
gp("gp-locked-none-remark", ["gp-blank"], 1, 11, None)
gp("gp-behalf-blank-remark", ["gp-need-before"], 1, 11, "", behalf=True, c_=OPEN)
gp("gp-locked-fallback-remark", ["gp-fallback"], 1, 11, "", stubs={"super_remark": "Standing remark"})
gp("gp-behalf-fallback-remark", ["gp-fallback"], 1, 11, "  ", behalf=True, c_=OPEN, stubs={"super_remark": "Standing remark"})
gp("gp-own-remark-kept", ["gp-fallback"], 1, 11, "Own words", stubs={"super_remark": "Standing remark"})
gp("gp-fallback-blank-too", ["gp-blank"], 1, 11, "", stubs={"super_remark": "   "})
gp("gp-joined-member-locked", ["gp-group", "lk-key"], 1, 12, "ok", c_=OPEN,
   world=W(talent_box_bu_locks=BL("CoA", "CoB"), calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
gp("gp-joined-half-locked-behalf", ["gp-group", "gp-before"], 1, 12, "ok", behalf=True, c_=OPEN,
   world=W(talent_box_bu_locks=BL("CoA"), calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))

# ---- _tb_round_move_gate
def mg(cid, g, uid, tier, sid, world=None, c_=None):
    one(cid, g, "_tb_round_move_gate", DB, U(uid) if uid else None, tier, CTX, sid, world=world, ctx=c_ or LOCKED)


A_OPEN = W(tb_rounds=[R(1, "CoA", mode="admin", due_at=FUT)])
B_OPEN = W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at="2026-12-14 08:00:00")])
B_DUE = W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at="2026-12-08 15:59:00")])
mg("mg-tier-group", ["mg-tier"], 1, "group", 11, A_OPEN)
mg("mg-tier-buceo", ["mg-tier"], 1, "buceo", 11, A_OPEN)
mg("mg-no-rounds", ["mg-no-open"], 1, "bgceo", 11, W())
mg("mg-only-locked-round", ["mg-no-open"], 1, "bgceo", 11, W(tb_rounds=[R(1, "CoA", locked_at=LOCK, mode="admin")]))
mg("mg-subject-missing", ["mg-subject"], 1, "bgceo", 999, A_OPEN)
mg("mg-super-admin-mode", ["mg-super-ok", "mg-admin-clear"], 1, "bgceo", 11, A_OPEN)
mg("mg-bgceo-admin-mode", ["mg-super-ok", "mg-admin-clear"], 3, "bgceo", 11, A_OPEN)
mg("mg-super-bgceo-mode-open", ["mg-super-wait", "mg-day"], 1, "bgceo", 11, B_OPEN)
mg("mg-bgceo-bgceo-mode-open", ["mg-bgceo-clear"], 3, "bgceo", 11, B_OPEN)
mg("mg-super-bgceo-mode-due", ["mg-super-ok", "mg-due-super"], 1, "bgceo", 11, B_DUE)
mg("mg-bgceo-bgceo-mode-due", ["mg-due-closed", "mg-day"], 3, "bgceo", 11, B_DUE)
mg("mg-bgadmin-bgceo-mode-due", ["mg-due-closed"], 2, "bgceo", 11, B_DUE)
mg("mg-bgadmin-bgceo-mode-open", ["mg-bgceo-clear"], 2, "bgceo", 11, B_OPEN)
mg("mg-other-unit-of-open-round", ["mg-unit-key"], 1, "bgceo", 12, B_OPEN)
mg("mg-joined-member-not-covered", ["mg-unit-key"], 1, "bgceo", 12,
   W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at="2026-12-14 08:00:00")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
mg("mg-super-label-joined", ["mg-label-key"], 1, "bgceo", 11,
   W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at="2026-12-14 08:00:00")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
mg("mg-null-due-super-open", ["mg-day"], 1, "bgceo", 11, W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at=None)]))
mg("mg-day-late-evening", ["mg-day"], 1, "bgceo", 11, W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at="2026-12-14 16:30:00")]))
NOUNIT = BL() + [{"period_id": P, "business_group": "BGA", "company": "", "locked_at": LOCK, "locked_by": 1}]
mg("mg-nounit-locked-row", ["mg-nounit", "mg-nounit-text"], 1, "bgceo", 16, W(talent_box_bu_locks=NOUNIT, tb_rounds=[R(1, "CoA", mode="admin")]))
mg("mg-nounit-locked-row-no-note", ["mg-nounit"], 1, "bgceo", 16, W(talent_box_bu_locks=NOUNIT, tb_rounds=[R(1, "CoA", mode="admin")]))
mg("mg-nounit-no-lock-row", ["mg-nounit"], 1, "bgceo", 16, W(tb_rounds=[R(1, "CoA", mode="admin")]))
mg("mg-nounit-other-bg-lock", ["mg-nounit-key"], 1, "bgceo", 16, W(tb_rounds=[R(1, "CoA", mode="admin")],
   talent_box_bu_locks=[{"period_id": P, "business_group": "BGB", "company": "", "locked_at": LOCK}]))
mg("mg-nounit-other-period-lock", ["mg-nounit-key"], 1, "bgceo", 16, W(tb_rounds=[R(1, "CoA", mode="admin")],
   talent_box_bu_locks=[{"period_id": 55, "business_group": "BGA", "company": "", "locked_at": LOCK}]))
mg("mg-nounit-bgceo-user-note", ["mg-nounit-text"], 3, "bgceo", 16, W(talent_box_bu_locks=NOUNIT, tb_rounds=[R(1, "CoA", mode="bgceo", due_at=FUT)]))
mg("mg-nounit-with-unit-has-round", ["mg-nounit-co"], 1, "bgceo", 11, W(talent_box_bu_locks=NOUNIT, tb_rounds=[R(1, "CoA", mode="admin")]))
mg("mg-unit-without-round-no-lock-row", ["mg-nounit-co"], 1, "bgceo", 12, W(talent_box_bu_locks=NOUNIT, tb_rounds=[R(1, "CoA", mode="admin")]))

# ---- _tb_round_bgceo_lock_refusal / whole_lock_refusal
def bl(cid, g, uid, co, world, c_=None):
    one(cid, g, "_tb_round_bgceo_lock_refusal", DB, U(uid), c_ or LOCKED, co, world=world)


bl("blr-super", ["blr-super"], 1, "CoA", B_DUE)
bl("blr-bgceo-due", ["blr-due", "blr-day"], 3, "CoA", B_DUE)
bl("blr-bgadmin-due", ["blr-due", "blr-super"], 2, "CoA", B_DUE)
bl("blr-bgceo-open", ["blr-state"], 3, "CoA", B_OPEN)
bl("blr-bgceo-admin-mode-past", ["blr-mode"], 3, "CoA", W(tb_rounds=[R(1, "CoA", mode="admin", due_at=PAST)]))
bl("blr-other-unit", ["blr-member"], 3, "CoB", B_DUE)
bl("blr-joined-member", ["blr-member", "blr-day"], 3, "CoB", W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at=PAST)], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
bl("blr-joined-lead-asks-member-row", ["blr-member"], 3, "CoA", W(tb_rounds=[R(2, "CoB", mode="bgceo", due_at=PAST)], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
bl("blr-locked-round", ["blr-locked"], 3, "CoA", W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at=PAST, locked_at=LOCK)]))
bl("blr-none", ["blr-none"], 3, "CoA", W())
bl("blr-due-null-day", ["blr-day"], 3, "CoA", W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at=None)]))
bl("blr-due-unparsed-state-open", ["blr-state"], 3, "CoA", W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at="soon")]))
bl("blr-two-rounds-second-due", ["blr-loop"], 3, "CoB", W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at=FUT), R(2, "CoB", mode="bgceo", due_at=PAST)]))
for cid, g, world in (("whole-none", ["wl-empty"], W()), ("whole-one", ["wl-text"], W(tb_rounds=[R(1, "CoA", mode="admin")])),
                      ("whole-sorted", ["wl-sorted"], W(tb_rounds=[R(1, "CoC", mode="admin"), R(2, "CoA", mode="bgceo", due_at=FUT), R(3, "CoB", mode="admin")])),
                      ("whole-locked-ignored", ["wl-empty"], W(tb_rounds=[R(1, "CoA", mode="admin", locked_at=LOCK)])),
                      ("whole-other-bg", ["wl-bg"], W(tb_rounds=[R(1, "CoE", bg="BGB", mode="admin")])),
                      ("whole-joined-once", ["wl-dedupe", "wl-key"], W(tb_rounds=[R(1, "CoA", mode="admin"), R(2, "CoB", mode="admin")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))):
    one(cid, g, "_tb_round_whole_lock_refusal", DB, CTX, world=world, ctx=LOCKED)

# ---- _tb_round_due_on
THU, FRI, SAT, SUN = "2026-12-10 12:00:00", "2026-12-11 12:00:00", "2026-12-12 12:00:00", "2026-12-13 12:00:00"
for cid, g, raw, now in (
        ("dueon-blank-thu", ["do-default"], "", THU), ("dueon-blank-fri", ["do-default", "do-weekend"], "", FRI),
        ("dueon-blank-sat", ["do-weekend"], "", SAT), ("dueon-blank-sun", ["do-weekend"], "", SUN),
        ("dueon-none", ["do-default"], None, THU), ("dueon-spaces", ["do-default"], "   ", THU),
        ("dueon-today", ["do-past"], "2026-12-10", THU), ("dueon-yesterday", ["do-past"], "2026-12-09", THU),
        ("dueon-future", ["do-future"], "2026-12-20", THU), ("dueon-weekend-day-ok", ["do-future"], "2026-12-12", THU),
        ("dueon-garbage", ["do-parse"], "next friday", THU), ("dueon-bad-day", ["do-parse"], "2026-02-30", THU),
        ("dueon-with-time", ["do-slice"], "2026-12-15 23:59", THU), ("dueon-long", ["do-slice"], "2026-12-15T10:00:00Z", THU),
        ("dueon-padded", ["do-strip"], "  2026-12-15  ", THU), ("dueon-number", ["do-default"], 20261215, THU)):
    case(cid, g, [call("_tb_round_due_on", raw)], stubs={"now": now})
case("dueon-explicit-today", ["do-today-arg"], [call("_tb_round_due_on", "", {"$date": "2026-12-12"})], stubs={"now": THU})
case("dueon-explicit-today-past", ["do-today-arg"], [call("_tb_round_due_on", "2026-12-11", {"$date": "2026-12-12"})], stubs={"now": THU})
case("dueon-midnight-myt", ["do-myt"], [call("_tb_round_due_on", "2026-12-10")], stubs={"now": "2026-12-10 00:30:00"})

# ---- _tb_round_actor
def ac(cid, g, uid, bg, co, applying=False, world=None, stubs=None):
    one(cid, g, "_tb_round_actor", DB, U(uid), bg, co, applying=applying, world=world, stubs=stubs)


ACT_A = W(tb_rounds=[R(1, "CoA", mode="admin", due_at=FUT)])
ACT_B = W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at="2026-12-14 08:00:00")])
ACT_D = W(tb_rounds=[R(1, "CoA", mode="bgceo", due_at="2026-12-08 15:59:00")])
ac("act-no-period", ["ac-period"], 1, "BGA", "CoA", world=ACT_A, stubs={"no_period": True})
ac("act-no-company", ["ac-company"], 1, "BGA", "", world=ACT_A)
ac("act-none-company", ["ac-company"], 1, "BGA", None, world=ACT_A)
ac("act-no-bg", ["ac-bg"], 1, "", "CoA", world=ACT_A)
ac("act-company-not-in-bg", ["ac-bg"], 1, "BGB", "CoA", world=ACT_A)
ac("act-company-unlisted", ["ac-bg"], 1, "BGA", "CoZ", world=ACT_A)
ac("act-bg-unlisted", ["ac-bg"], 1, "BGQ", "CoA", world=ACT_A)
ac("act-super-admin-mode", ["ac-ok", "ac-super"], 1, "BGA", "CoA", world=ACT_A)
ac("act-super-applying-admin-mode", ["ac-ok", "ac-applying"], 1, "BGA", "CoA", applying=True, world=ACT_A)
ac("act-super-bgceo-mode-looking", ["ac-ok", "ac-applying"], 1, "BGA", "CoA", world=ACT_B)
ac("act-super-bgceo-mode-applying-wait", ["ac-applying", "ac-wait", "ac-day"], 1, "BGA", "CoA", applying=True, world=ACT_B)
ac("act-super-bgceo-mode-applying-due", ["ac-applying", "ac-due-super", "ac-wait"], 1, "BGA", "CoA", applying=True, world=ACT_D)
ac("act-super-also-bgceo-wait", ["ac-super-first"], 6, "BGA", "CoA", applying=True, world=ACT_B)
ac("act-bgceo-bgceo-mode", ["ac-bgceo"], 3, "BGA", "CoA", world=ACT_B)
ac("act-bgceo-applying-bgceo-mode", ["ac-bgceo", "ac-applying"], 3, "BGA", "CoA", applying=True, world=ACT_B)
ac("act-bgceo-admin-mode", ["ac-mode"], 3, "BGA", "CoA", world=ACT_A)
ac("act-bgceo-due", ["ac-due-closed", "ac-day"], 3, "BGA", "CoA", world=ACT_D)
ac("act-other-bgceo", ["ac-bgceo-of"], 4, "BGA", "CoA", world=ACT_B)
ac("act-plain-user", ["ac-bgceo-of"], 5, "BGA", "CoA", world=ACT_B)
ac("act-bg-admin", ["ac-bgceo-of"], 2, "BGA", "CoA", world=ACT_B)
ac("act-no-round", ["ac-state"], 1, "BGA", "CoA", world=W())
ac("act-round-no-actual", ["ac-state"], 1, "BGA", "CoA", world=W(tb_rounds=[R(1, "CoA", actual=None, mode="admin")]))
ac("act-round-locked", ["ac-state"], 1, "BGA", "CoA", world=W(tb_rounds=[R(1, "CoA", mode="admin", locked_at=LOCK)]))
ac("act-round-waiting", ["ac-state"], 1, "BGA", "CoA", world=W(tb_rounds=[R(1, "CoA", curve_before="positive")]))
ac("act-no-round-bgceo", ["ac-state"], 3, "BGA", "CoA", world=W())
JA = JN("CoA", ["CoA", "CoB"], "CoA")
# OneHR quirk: _tb_round_actor passes the PERIOD id where _tb_round_group wants the cycle id (like _tb_round_release_hold). A join
# stored under the cycle (C) is not found, so the unit stands alone; one stored under the period id (P) is found.
TWO = [R(1, "CoA", mode="admin"), R(2, "CoB", mode="admin")]
ac("act-joined-at-cycle-not-found", ["ac-pid-key"], 1, "BGA", "CoB", world=W(tb_rounds=TWO, calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
ac("act-joined-both-rows", ["ac-group", "ac-ok", "ac-pid-key"], 1, "BGA", "CoB", world=W(tb_rounds=TWO, calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA", cyc=P)))
ac("act-joined-one-row", ["ac-group", "ac-pid-key"], 1, "BGA", "CoB", world=W(tb_rounds=[R(1, "CoA", mode="admin")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA", cyc=P)))
ac("act-joined-second-row-only", ["ac-group", "ac-pid-key"], 1, "BGA", "CoA", world=W(tb_rounds=[R(2, "CoB", mode="admin")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA", cyc=P)))
ac("act-joined-first-row-bgceo-ok", ["ac-first-row", "ac-pid-key"], 3, "BGA", "CoB", world=W(
    tb_rounds=[R(1, "CoA", mode="bgceo", due_at="2026-12-14 08:00:00"), R(2, "CoB", mode="admin")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA", cyc=P)))
ac("act-joined-first-row-admin-refused", ["ac-first-row", "ac-pid-key"], 3, "BGA", "CoB", world=W(
    tb_rounds=[R(1, "CoA", mode="admin"), R(2, "CoB", mode="bgceo", due_at="2026-12-14 08:00:00")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA", cyc=P)))
ac("act-joined-first-row-state-decides", ["ac-first-row", "ac-pid-key"], 1, "BGA", "CoB", world=W(
    tb_rounds=[R(1, "CoA", mode="admin"), R(2, "CoB", locked_at=LOCK, mode="admin")], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA", cyc=P)))
ac("act-joined-label-in-wait", ["ac-label", "ac-pid-key"], 1, "BGA", "CoB", applying=True, world=W(
    tb_rounds=[R(1, "CoA", mode="bgceo", due_at="2026-12-14 08:00:00"), R(2, "CoB", mode="bgceo", due_at="2026-12-14 08:00:00")],
    calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA", cyc=P) + JN("CoA", ["CoA", "CoB"], "CoA", cyc=C)))     # the label reads the cycle's join
ac("act-single-label-in-wait", ["ac-label"], 1, "BGA", "CoA", applying=True, world=ACT_B)

# ---- the pure helpers
for cid, g, raw, clock in (
        ("when-day", ["wh-plain"], "2026-12-03 02:12:00", False), ("when-clock", ["wh-clock"], "2026-12-03 02:12:00", True),
        ("when-crosses-midnight", ["wh-myt"], "2026-12-03 20:00:00", True), ("when-year-end", ["wh-myt"], "2026-12-31 18:00:00", False),
        ("when-none", ["wh-blank"], None, False), ("when-blank", ["wh-blank"], "", True), ("when-garbage", ["wh-blank"], "yesterday", False),
        ("when-date-only", ["wh-plain"], "2026-12-03", True), ("when-day-no-zero", ["wh-plain"], "2026-12-01 01:00:00", False)):
    one(cid, g, "_tb_r2_when", raw, clock=clock)
for cid, g, raw in (("on-ok", ["on-ok"], "2026-12-09"), ("on-long", ["on-slice"], "2026-12-09 17:00:00"), ("on-none", ["on-blank"], None),
                    ("on-blank", ["on-blank"], ""), ("on-garbage", ["on-blank"], "nope"), ("on-single-digit", ["on-ok"], "2027-01-04"),
                    ("on-int", ["on-blank"], 5), ("on-bad-day", ["on-blank"], "2026-13-01")):
    one(cid, g, "_tb_r2_on", raw)
for cid, g, perf, pot in (("cell-ua", ["ck-group"], "UA", "Low"), ("cell-be", ["ck-group"], "BE", "Mid"), ("cell-me", ["ck-group"], "ME", "Mid"),
                          ("cell-ae", ["ck-group"], "AE", "High"), ("cell-ou", ["ck-group"], "OU", "High"), ("cell-unknown", ["ck-unknown"], "XX", "High"),
                          ("cell-none", ["ck-unknown"], None, None)):
    one(cid, g, "_tb_r2_cell_key", perf, pot)


def cell(col, pot, *people):
    return {"key": "%s|%s" % (col, pot), "col": col, "pot": pot, "people": [{"id": i, "category": cat} for i, cat in people]}


def mk(perf, pot, cat):
    return {"perf": perf, "pot": pot, "category": cat}


def mv(cid, g, cells, marks):
    # the oracle turns these keys into ints (a person id), as OneHR's marks are keyed
    one(cid, g, "_tb_r2_moves_since_round1", {"cells": cells}, {str(k): v for k, v in marks.items()})


# marks are keyed by person id; JSON keys are strings, so the oracle gets int keys below (see MARKS_INT)
mv("moves-none", ["mv-nomark"], [cell("mid", "Mid", (1, "Solid Core"))], {})
mv("moves-same-cell", ["mv-same"], [cell("mid", "Mid", (1, "Solid Core"))], {1: mk("ME", "Mid", "Solid Core")})
mv("moves-up-by-category", ["mv-up", "mv-cat"], [cell("high", "High", (1, "Super Star"))], {1: mk("ME", "Mid", "Solid Core")})
mv("moves-down-by-category", ["mv-up", "mv-cat", "mv-reset"], [cell("low", "Low", (1, "PIP/Improvement"))], {1: mk("ME", "Mid", "Solid Core")})
mv("moves-same-category-up-column", ["mv-up", "mv-tie"], [cell("high", "Mid", (1, "Solid Core"))], {1: mk("ME", "Mid", "Solid Core")})
mv("moves-same-category-down-column", ["mv-up", "mv-tie"], [cell("low", "Mid", (1, "Solid Core"))], {1: mk("ME", "Mid", "Solid Core")})
mv("moves-same-category-up-pot", ["mv-tie", "mv-pot"], [cell("mid", "High", (1, "Star"))], {1: mk("ME", "Mid", "Star")})
mv("moves-same-category-down-pot", ["mv-tie", "mv-pot"], [cell("mid", "Low", (1, "Star"))], {1: mk("ME", "Mid", "Star")})
mv("moves-tie-score-equal", ["mv-tie", "mv-pot"], [cell("high", "Low", (1, "Star"))], {1: mk("ME", "Mid", "Star")})
mv("moves-no-mark-category", ["mv-category-blank"], [cell("high", "High", (1, "Star"))], {1: mk("ME", "Mid", "")})
mv("moves-no-mark-perf", ["mv-mark-blank"], [cell("high", "High", (1, "Star"))], {1: mk("", "Mid", "Solid Core")})
mv("moves-no-mark-pot", ["mv-mark-blank"], [cell("high", "High", (1, "Star"))], {1: mk("ME", None, "Solid Core")})
mv("moves-unknown-category", ["mv-rank-default"], [cell("high", "High", (1, "Mystery"))], {1: mk("ME", "Mid", "Solid Core")})
mv("moves-unknown-mark-category", ["mv-rank-default"], [cell("high", "High", (1, "Solid Core"))], {1: mk("ME", "Mid", "Mystery")})
mv("moves-unknown-perf-tie", ["mv-unknown"], [cell("high", "High", (1, "Solid Core"))], {1: mk("XX", "Mid", "Solid Core")})
mv("moves-unknown-perf-cat", ["mv-unknown"], [cell("high", "High", (1, "Star"))], {1: mk("XX", "Mid", "Solid Core")})
mv("moves-count-and-foot", ["mv-count", "mv-foot", "mv-reset"], [cell("high", "High", (1, "Star"), (2, "Star"), (3, "Star")), cell("mid", "Mid", (4, "Solid Core"))],
   {1: mk("ME", "Mid", "Solid Core"), 2: mk("AE", "High", "Star"), 4: mk("ME", "Mid", "Solid Core")})
mv("moves-stale-flags-reset", ["mv-reset"], [{"key": "mid|Mid", "col": "mid", "pot": "Mid", "moved": 9, "people": [{"id": 1, "category": "Star", "moved": True, "up": True, "from_cat": "x", "from_key": "y"}]}], {})
mv("moves-no-cells", ["mv-foot"], [], {})
mv("moves-group-ua-be-same-column", ["mv-column-group"], [cell("low", "Low", (1, "Solid Core"))], {1: mk("BE", "Low", "Solid Core")})
mv("moves-ou-to-ae-same-column", ["mv-column-group"], [cell("high", "High", (1, "Star"))], {1: mk("OU", "High", "Star")})

# ---- repair block: cases that pin each argument, key and fallback on its own
RW2 = W(tb_rounds=RW["tb_rounds"] + [R(9, "", mode="admin"), dict(R(10, "CoA", mode="admin"), period_id=0, cycle_id=0),
                                     dict(R(11, "CoA", mode="admin"), business_group="")])
one("row-empty-company-with-empty-row", ["row-company"], "_tb_round_row", DB, P, "BGA", "", world=RW2)
one("uo-zero-cycle-with-zero-row", ["uo-args"], "_tb_round_unit_open", DB, 0, "BGA", "CoA", world=RW2)
one("uo-empty-bg-with-empty-row", ["uo-args"], "_tb_round_unit_open", DB, P, "", "CoA", world=RW2)
one("uo-empty-company-with-empty-row", ["uo-args"], "_tb_round_unit_open", DB, P, "BGA", "", world=RW2)
one("group-zero-cycle-join-stored-at-zero", ["gr-args"], "_tb_round_group", DB, 0, "BGA", "CoA", world=W(calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA", cyc=0)))
one("group-empty-bg-join-stored-empty", ["gr-args"], "_tb_round_group", DB, C, "", "CoA", world=W(calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA", bg="")))
one("group-empty-company-join-stored-empty", ["gr-args"], "_tb_round_group", DB, C, "BGA", "", world=W(calib_unit_joins=JN("", ["", "CoB"], "")))
STRAY = [{"cycle_id": C, "business_group": "BGB", "company": "CoB", "lead": "CoA", "curve_of": None},
         {"cycle_id": 99, "business_group": "BGA", "company": "CoB", "lead": "CoA", "curve_of": None}]
one("group-stray-rows-other-bg-and-cycle", ["gr-key"], "_tb_round_group", DB, C, "BGA", "CoB", world=W(calib_unit_joins=STRAY + JN("CoA", ["CoA", "CoC"], "CoA")))
one("hold-unitless-person-with-empty-round", ["hd-key"], "_tb_round_release_hold", DB, P, [{"business_group": "BGA", "company": None}], world=W(tb_rounds=[R(9, "", mode="admin")]))
gp("gp-locked-space-fallback", ["gp-blank", "gp-fallback"], 1, 11, "   ", stubs={"super_remark": "Standing remark"})
gp("gp-joined-subject-lock-only-member", ["gp-group"], 1, 12, "ok", c_=OPEN,
   world=W(talent_box_bu_locks=BL("CoB"), calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
mg("mg-no-rounds-unitless-locked", ["mg-no-open"], 1, "bgceo", 16, W(talent_box_bu_locks=NOUNIT))
mg("mg-joined-member-label-is-lead", ["mg-label-key"], 1, "bgceo", 12,
   W(tb_rounds=[R(1, "CoB", mode="bgceo", due_at=FUT)], calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoA")))
case("dueon-blank-midnight-myt", ["do-myt"], [call("_tb_round_due_on", "")], stubs={"now": "2026-12-10 00:30:00"})
mv("moves-stale-flags-same-cell-mark", ["mv-reset"],
   [{"key": "mid|Mid", "col": "mid", "pot": "Mid", "moved": 9,
     "people": [{"id": 1, "category": "Star", "moved": True, "up": True, "from_cat": "x", "from_key": "y"}]}],
   {1: mk("ME", "Mid", "Star")})


if __name__ == "__main__":
    ids = [c["id"] for c in CASES]
    assert len(ids) == len(set(ids)), [i for i in ids if ids.count(i) > 1]
    for c in CASES:
        assert c["guards"], c["id"]
    with open(os.path.join(HERE, "cases-yearend-3b1.json"), "w") as f:
        json.dump({"comment": "Generated by cases_yearend_3b1.py; synthetic worlds only.", "cases": CASES}, f, indent=1)
        f.write("\n")
    print("wrote %d cases" % len(CASES))
