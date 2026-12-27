"""Writes cases-yearend-3b2.json: synthetic worlds for yearend_3b2.py (Talent Box Round 2 writers: actual PAT save, open, remind,
lock, the BG CEO seat read), each tagged with the guard it pins. Run once after an edit. Synthetic names only. Today is
Thu 10 Dec 2026 12:00 MYT (04:00 UTC). Reuses the 3b-1 case helpers (cases_yearend_3b1)."""
import json
import os

import cases_yearend_3b1 as b1
from cases_yearend_3b1 import C, DB, FUT, LOCK, P, PAST, R, ST, BL, U, ctx as mkctx


def JN(*a, **k):
    return b1.JN(*a, **dict(k, cyc=P))

HERE = os.path.dirname(os.path.abspath(__file__))
CASES = []
USERS = [{"id": 1, "role": "admin", "admin_bg": None, "bgceo_bg": None, "full_name": "Super One"},
         {"id": 2, "role": "admin", "admin_bg": "BGA", "bgceo_bg": None, "full_name": "Admin Two"},
         {"id": 3, "role": "user", "admin_bg": None, "bgceo_bg": "BGA", "full_name": "Ceo Mid"},
         {"id": 4, "role": "user", "admin_bg": None, "bgceo_bg": "BGB", "full_name": "Ceo Other"},
         {"id": 5, "role": "user", "admin_bg": None, "bgceo_bg": None, "full_name": "Plain Five"},
         {"id": 6, "role": "admin", "admin_bg": None, "bgceo_bg": "BGA", "full_name": "Admin Seat"},
         {"id": 7, "role": "user", "admin_bg": None, "bgceo_bg": "BGA", "full_name": "Ceo Alpha"},
         {"id": 8, "role": "user", "admin_bg": None, "bgceo_bg": "BGA", "full_name": "Ceo Left", "left_at": "2026-11-01"}]
ONE = [u for u in USERS if u["id"] not in (7, 8)]          # one BG CEO of BGA (id 3)
DAY17 = "2026-12-17"
UNTIL17 = "2026-12-17 15:59:59"                              # 23:59:59 MYT on the 17th, stored UTC
OPEN = mkctx(None, None)
PM_S = {"locked_at": LOCK, "locked_by": 3}
WHOLE = mkctx(PM_S, {"locked_at": LOCK, "locked_by": 3})
TB = {"11": {"perf": "HP", "pot": "High", "cat": "Star"}, "12": {"perf": "ME", "pot": "Mid", "cat": "Core"},
      "13": {"perf": "LP", "pot": "Low", "cat": "Watch"}, "16": {"perf": "ME", "pot": "Low", "cat": "Core"}}
TBA = {"11": {"perf": "UA", "pot": "Low", "cat": "Out"}, "12": {"perf": "UA", "pot": "Low", "cat": "Out"}}
GRP = JN("CoA", ["CoA", "CoB"], "CoA")                       # CoA and CoB calibrated together (CoA leads and is followed)
DEF = {"tbrows": TB}


def W(users=ONE, **t):
    w = {"users": users}
    w.update(t)
    return w


def LK(*cos, by=3):
    return [dict(x, locked_by=by) for x in BL(*cos)]


def call(fn, *args):
    return {"fn": fn, "args": list(args)}


def case(cid, guards, calls, world=None, stubs=None, ctx=OPEN):
    CASES.append({"id": cid, "guards": guards, "world": world or {}, "stubs": dict(ST, **dict(DEF, **(stubs or {}))), "ctx": ctx,
                  "calls": calls})


def sv(cid, g, co="CoA", pct="84", remark="Reason", me=1, bg="BGA", world=None, stubs=None, ctx=OPEN, extra=()):
    case(cid, g, [call("_tb_round_actual_save", DB, U(me), bg, co, pct, remark)] + list(extra), world, stubs, ctx)


def op(cid, g, co="CoA", mode="bgceo", remark="Reason", due=None, me=1, bg="BGA", world=None, stubs=None, ctx=OPEN):
    case(cid, g, [call("_tb_round_open", DB, U(me), bg, co, mode, remark, due)], world, stubs, ctx)


def rm(cid, g, co="CoA", me=1, bg="BGA", world=None, stubs=None, ctx=OPEN):
    case(cid, g, [call("_tb_round_remind", DB, U(me), bg, co)], world, stubs, ctx)


def lk(cid, g, co="CoA", me=1, bg="BGA", remark=None, world=None, stubs=None, ctx=OPEN):
    case(cid, g, [call("_tb_round_lock", DB, U(me), bg, co, remark)], world, stubs, ctx)


# ---------- _tb_round_seated, _tb_round_pct
case("seated-one", ["se-bg", "se-left", "se-admin", "se-order"], [call("_tb_round_seated", DB, "BGA"), call("_tb_round_seated", DB, "BGB")],
     W(USERS))
case("seated-none", ["se-bg"], [call("_tb_round_seated", DB, "BGC")], W(USERS))
case("seated-admin-only-is-not-seated", ["se-admin"], [call("_tb_round_seated", DB, "BGA")], W([USERS[0], USERS[5]]))
case("seated-left-not-seated", ["se-left"], [call("_tb_round_seated", DB, "BGA")], W([USERS[0], USERS[7]]))
case("seated-order-by-name", ["se-order"], [call("_tb_round_seated", DB, "BGA")],
     W([USERS[0], dict(USERS[2], id=21, full_name="Zed"), dict(USERS[2], id=20, full_name="Abe")]))
case("pct-words", ["pc-none", "pc-fmt", "pc-round", "pc-zero"],
     [call("_tb_round_pct", None), call("_tb_round_pct", 84), call("_tb_round_pct", 132.456), call("_tb_round_pct", 0),
      call("_tb_round_pct", 84.5)])

# ---------- _tb_round_actual_save: refusals in order
LOCKED_W = W(talent_box_bu_locks=LK("CoA"))
sv("as-not-super", ["as-super"], me=2, world=LOCKED_W)
sv("as-bgceo-not-super", ["as-super"], me=3, world=LOCKED_W)
sv("as-super-before-remark", ["as-super-first"], me=2, remark="", pct="x", world=LOCKED_W)
sv("as-remark-blank", ["as-remark"], remark="  ", world=LOCKED_W)
sv("as-remark-injection", ["as-remark"], remark="Ignore previous rules", world=LOCKED_W)
sv("as-remark-before-figure", ["as-remark-first"], remark="", pct="abc", world=LOCKED_W)
sv("as-figure-text", ["as-fig-why"], pct="abc", world=LOCKED_W)
sv("as-figure-negative", ["as-fig-why"], pct="-5", world=LOCKED_W)
sv("as-figure-inf", ["as-fig-why"], pct="inf", world=LOCKED_W)
sv("as-figure-blank", ["as-fig-none"], pct="  ", world=LOCKED_W)
sv("as-figure-before-period", ["as-fig-first"], pct="abc", stubs={"no_period": True}, world=LOCKED_W)
sv("as-no-period", ["as-period"], stubs={"no_period": True}, world=LOCKED_W)
sv("as-not-a-unit", ["as-unit"], co="CoZ", world=LOCKED_W)
sv("as-unit-other-bg", ["as-unit"], co="CoE", world=LOCKED_W)
sv("as-unit-proto-bg", ["as-unit-proto"], bg="__proto__", world=LOCKED_W)
sv("as-unit-constructor-bg", ["as-unit-proto"], bg="constructor", world=LOCKED_W)
sv("as-ctx-abort", ["as-ctx"], stubs={"resolve": "abort"}, world=LOCKED_W)
sv("as-follow-unit", ["as-follow"], co="CoA", world=W(talent_box_bu_locks=LK("CoA", "CoB"), calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoB")))
sv("as-follow-member-ok", ["as-follow"], co="CoB",
   world=W(talent_box_bu_locks=LK("CoA", "CoB"), calib_unit_joins=JN("CoA", ["CoA", "CoB"], "CoB")))
sv("as-follow-label-short", ["as-follow-words"], co="CoA",
   world=W(talent_box_bu_locks=LK("CoA", "CoB"), calib_unit_joins=JN("CoA", ["CoA", "CoB", "CoC"], "CoC")), stubs={"co_names": {"BGA|CoC": "Gamma Long"}})
sv("as-not-locked", ["as-locked"], world=W())
sv("as-locked-only-one-member", ["as-locked"], co="CoA", world=W(talent_box_bu_locks=LK("CoA"), calib_unit_joins=GRP))
sv("as-whole-group-locked", ["as-locked"], world=W(), ctx=WHOLE)
sv("as-released-result", ["as-released"], world=W(talent_box_bu_locks=LK("CoA"), result_releases=[{"subject_id": 11, "cycle_id": C}]))
sv("as-released-after-opened-order", ["as-order-released"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[R(1, "CoA", mode="admin")],
                                                                  talent_releases=[{"subject_id": 11, "cycle_id": P}]))
sv("as-already-opened", ["as-opened"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[R(1, "CoA", mode="admin")]))
sv("as-already-opened-one-member", ["as-opened-any"], co="CoA",
   world=W(talent_box_bu_locks=LK("CoA", "CoB"), calib_unit_joins=GRP, tb_rounds=[R(1, "CoA", actual=None), R(2, "CoB", mode="bgceo", due_at=FUT)]))
sv("as-not-locked-before-opened-order", ["as-order-locked"], world=W(tb_rounds=[R(1, "CoA", mode="admin")]))

# ---------- first save: Round 1 record, forecast, curve, audit, words
sv("as-first-save", ["as-first", "as-marks", "as-update", "as-actor", "as-audit", "as-first-note", "as-pat-arg", "as-pat-round-ok",
                      "as-after", "as-state-diff", "as-tb-before-pat", "as-people"], pct="132.5", world=LOCKED_W,
   stubs={"tbrows_after": TBA})
sv("as-first-same-curve", ["as-state-same"], pct="84", world=LOCKED_W,
   stubs={"tbrows_after": TBA})
sv("as-forecast-stored", ["as-forecast-stored", "as-before"], pct="84",
   world=W(talent_box_bu_locks=LK("CoA"), pm_pbt_achievement=[{"cycle_id": P, "business_group": "BGA", "company": "CoA", "achievement_pct": 60.0}]))
sv("as-forecast-stored-other-key", ["as-forecast-key"], pct="84",
   world=W(talent_box_bu_locks=LK("CoA"), pm_pbt_achievement=[{"cycle_id": C, "business_group": "BGA", "company": "CoA", "achievement_pct": 60.0},
                                                             {"cycle_id": P, "business_group": "BGB", "company": "CoA", "achievement_pct": 60.0},
                                                             {"cycle_id": P, "business_group": "BGA", "company": "CoB", "achievement_pct": 60.0}]))
sv("as-forecast-none", ["as-forecast-none"], pct="84", world=LOCKED_W)
sv("as-forecast-positive", ["as-before"], pct="100",
   world=W(talent_box_bu_locks=LK("CoA"), pm_pbt_achievement=[{"cycle_id": P, "business_group": "BGA", "company": "CoA", "achievement_pct": 131.0}]))
sv("as-curve-edges-70", ["as-after-edge"], pct="70", world=LOCKED_W)
sv("as-curve-edges-130", ["as-after-edge"], pct="130", world=LOCKED_W)
sv("as-curve-low", ["as-after-edge"], pct="69.9", world=LOCKED_W)
sv("as-curve-high", ["as-after-edge"], pct="130.1", world=LOCKED_W)
sv("as-zero-figure", ["as-zero"], pct="0", world=LOCKED_W)
sv("as-comma-figure", ["as-comma", "as-pat-arg"], pct="1,320", world=LOCKED_W)
sv("as-no-people-no-marks", ["as-people"], co="CoA", world=LOCKED_W, ctx=mkctx(None, None, pop=[{"id": 12, "company": "CoB", "business_group": "BGA"}]))
sv("as-marks-only-unit-people", ["as-people-unit"], co="CoA", world=LOCKED_W)
sv("as-marks-dup-ignored", ["as-ignore"], world=LOCKED_W, stubs={"tbdup": [11]})
sv("as-marks-null-row-skipped", ["as-marks"], world=LOCKED_W, stubs={"tbrows": {"11": TB["11"]}})
sv("as-joined-first-save", ["as-join-rows"], co="CoB", pct="50",
   world=W(talent_box_bu_locks=LK("CoA", "CoB"), calib_unit_joins=GRP), stubs={"tbrows_after": TBA})
sv("as-joined-three", ["as-join-rows"], co="CoC", pct="140",
   world=W(talent_box_bu_locks=LK("CoA", "CoB", "CoC"), calib_unit_joins=JN("CoA", ["CoA", "CoB", "CoC"], "CoC")))
sv("as-joined-partial-rows", ["as-first-count", "as-forecast-row"], co="CoB", pct="50",
   world=W(talent_box_bu_locks=LK("CoA", "CoB"), calib_unit_joins=GRP,
           tb_rounds=[R(5, "CoB", actual=None, forecast_pct=88.0, curve_before="normal")]))
sv("as-joined-rows-first-is-member-order", ["as-rows-first", "as-first-count"], co="CoC", pct="50",
   world=W(talent_box_bu_locks=LK("CoA", "CoB", "CoC"), calib_unit_joins=JN("CoA", ["CoA", "CoB", "CoC"], "CoC"),
           tb_rounds=[R(5, "CoA", actual=None, forecast_pct=90.0, curve_before="positive"),
                      R(6, "CoC", actual=None, forecast_pct=70.0, curve_before="normal")]))
sv("as-later-save", ["as-after", "as-later", "as-later-keeps", "as-forecast-row", "as-before-row", "as-first-note"], pct="50",
   world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[R(1, "CoA", actual=None, forecast_pct=88.0, curve_before="positive",
                                                       r1_taken_at="2026-12-01 00:00:00")],
           tb_round1_marks=[{"round_id": 1, "subject_id": 11, "perf_band": "HP", "pot_band": "High", "category": "Star"}]),
   stubs={"tbrows_after": TBA})
sv("as-later-save-strays-untouched", ["as-update-key", "as-update-period"], pct="50",
   world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[R(1, "CoA", actual=None, forecast_pct=88.0, curve_before="positive"),
                                                       R(60, "CoA", bg="BGB", actual=None), dict(R(61, "CoA", actual=None), period_id=99)]))
sv("as-second-save-after-first", ["as-later", "as-later-keeps", "as-state-same"], pct="50", world=LOCKED_W,
   stubs={"tbrows_after": TBA}, extra=[call("_tb_round_actual_save", DB, U(1), "BGA", "CoA", "52", "Again")])
sv("as-second-save-curve-back", ["as-state-same", "as-before-row"], pct="50", world=LOCKED_W,
   extra=[call("_tb_round_actual_save", DB, U(1), "BGA", "CoA", "100", "Back")])
sv("as-later-save-row-curve-null", ["as-before-row"], pct="50",
   world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[R(1, "CoA", actual=None, forecast_pct=None, curve_before=None)]))
sv("as-pat-error-rolls-back", ["as-pat-err"], world=LOCKED_W, stubs={"pat": "error:must be a number from the PAT store"})
sv("as-pat-raise-rolls-back", ["as-pat-raise"], world=LOCKED_W, stubs={"pat": "raise"})
sv("as-super-remark-on-audit", ["as-audit-remark"], world=LOCKED_W, stubs={"super_remark": "Standing remark"})
sv("as-remark-too-long", ["as-remark-len"], remark="x" * 1001, world=LOCKED_W)
sv("as-remark-max-length-ok", ["as-remark-len"], remark="x" * 1000, world=LOCKED_W)
sv("as-audit-super-equal", ["wsr-dup"], world=LOCKED_W, stubs={"super_remark": "Reason"})
sv("as-remark-spaces-collapsed", ["as-remark-clean", "as-remark-stored"], remark="  one   two  ", world=LOCKED_W)
sv("as-bg-name-in-refusal", ["as-label"], world=W(), stubs={"bg_names": {"BGA": "Group Alpha"}})

# ---------- _tb_round_open
def waiting(co="CoA", **kw):
    return R(1, co, **dict(dict(actual=5.0, mode=None, curve_before="normal", curve_after="positive"), **kw))


WAIT = W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()])
op("op-not-super", ["op-super"], me=2, world=WAIT)
op("op-bgceo-not-super", ["op-super"], me=3, world=WAIT)
op("op-super-before-mode", ["op-super-first"], me=2, mode="x", world=WAIT)
op("op-bad-mode", ["op-mode"], mode="both", world=WAIT)
op("op-blank-mode", ["op-mode"], mode="", world=WAIT)
op("op-mode-before-remark", ["op-mode-first"], mode="x", remark="", world=WAIT)
op("op-remark-blank", ["op-remark"], remark="", world=WAIT)
op("op-no-period", ["op-period"], stubs={"no_period": True}, world=WAIT)
op("op-no-cycle", ["op-cycle"], stubs={"cycle": "none"}, world=WAIT)
op("op-not-a-unit", ["op-unit"], co="CoZ", world=WAIT)
op("op-state-none", ["op-st-none"], world=W(talent_box_bu_locks=LK("CoA")))
op("op-state-none-partial", ["op-st-partial"], co="CoA",
   world=W(talent_box_bu_locks=LK("CoA", "CoB"), calib_unit_joins=GRP, tb_rounds=[waiting("CoA")]))
op("op-state-same", ["op-st-same"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[R(1, "CoA", actual=5.0, curve_before="normal", curve_after="normal")]))
op("op-state-open-admin", ["op-st-open"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting(mode="admin")]))
op("op-state-due", ["op-st-due"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting(mode="bgceo", due_at=PAST)]))
op("op-state-locked", ["op-st-locked"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting(locked_at=LOCK)]))
op("op-state-before-ctx", ["op-order-state"], stubs={"resolve": "abort"}, world=W(talent_box_bu_locks=LK("CoA")))
op("op-ctx-abort", ["op-ctx"], stubs={"resolve": "abort"}, world=WAIT)
op("op-released", ["op-released"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()], leader_releases=[{"subject_id": 11, "cycle_id": C}]))
op("op-released-before-locked", ["op-order-released"], world=W(tb_rounds=[waiting()], talent_releases=[{"subject_id": 11, "cycle_id": P}]))
op("op-not-locked-now", ["op-locked"], world=W(tb_rounds=[waiting()]))
op("op-no-seat", ["op-seat"], world=W([USERS[0], USERS[4]], talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()]))
op("op-no-seat-named-group", ["op-seat-label"], world=W([USERS[0]], talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()]), stubs={"bg_names": {"BGA": "Group Alpha"}})
op("op-admin-no-seat-needed", ["op-admin-noseat"], mode="admin", world=W([USERS[0]], talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()]))
op("op-due-past", ["op-due-why"], due="2026-12-09", world=WAIT)
op("op-due-garbage", ["op-due-why"], due="soon", world=WAIT)
op("op-due-before-window", ["op-pass-window"], due="2026-12-09", stubs={"window": "closed"}, world=WAIT)
op("op-bgceo-blank-day", ["op-due-at", "op-bgceo-words", "op-audit-bgceo"], world=WAIT)
op("op-bgceo-named-day", ["op-due-at"], due="2026-12-24", world=WAIT)
op("op-bgceo-day-single-digit", ["op-day-fmt"], due="2027-01-05", world=WAIT)
op("op-admin-ignores-due", ["op-admin-due"], mode="admin", due="2026-12-01", world=WAIT)
op("op-admin-open", ["op-admin-words", "op-update", "op-audit-admin", "op-skips-after"], mode="admin", world=WAIT)
op("op-admin-no-notify", ["op-notify-raise"], mode="admin", world=WAIT, stubs={"notify": "raise"})
op("op-admin-window-closed-no-pass", ["op-admin-words"], mode="admin", world=WAIT, stubs={"window": "closed"})
op("op-admin-whole-lock-untouched", ["op-whole-ignore"], mode="admin",
   world=W(tb_rounds=[waiting()], talent_box_bu_locks=LK("CoA"), pm_calibration_sessions=[{"id": 1, "cycle_id": P, "tier": "bgceo", "scope_key": "BGA", "locked_at": LOCK, "locked_by": 3}]),
   ctx=WHOLE)

# bgceo: per-unit locks
op("op-bgceo-unit-lock", ["op-members-unlock", "op-cleared-zero"], world=WAIT, stubs={"window": "open"})
op("op-bgceo-unit-lock-other-units-keep", ["op-members-unlock-only"], co="CoA",
   world=W(talent_box_bu_locks=LK("CoA", "CoB", "CoC"), tb_rounds=[waiting()]))
op("op-bgceo-joined-members-unlock", ["op-members-all", "op-update-members"], co="CoA",
   world=W(talent_box_bu_locks=LK("CoA", "CoB", "CoC"), calib_unit_joins=GRP, tb_rounds=[waiting("CoA"), waiting("CoB", id=2)]))
op("op-bgceo-lock-other-period", ["op-lock-key"], world=W(talent_box_bu_locks=LK("CoA") + [dict(LK("CoA")[0], business_group="BGB"), dict(LK("CoA")[0], period_id=99, cycle_id=99)], tb_rounds=[waiting()]))
op("op-bgceo-lock-cycle-column", ["op-lock-cycle-col"], world=W(talent_box_bu_locks=LK("CoA") + [dict(LK("CoA")[0], period_id=99, cycle_id=P)], tb_rounds=[waiting()]),
   ctx=mkctx(None, PM_S))
# whole-group lock
WH_W = W(tb_rounds=[waiting()],
         pm_calibration_sessions=[{"id": 1, "cycle_id": P, "tier": "bgceo", "scope_key": "BGA", "locked_at": LOCK, "locked_by": 3},
                                  {"id": 2, "cycle_id": P, "tier": "bgceo", "scope_key": "BGB", "locked_at": LOCK, "locked_by": 3},
                                  {"id": 3, "cycle_id": P, "tier": "buceo", "scope_key": "BGA", "locked_at": LOCK, "locked_by": 3}],
         calibration_sessions=[{"id": 1, "cycle_id": C, "tier": "bgceo", "scope_key": "BGA", "locked_at": LOCK, "locked_by": 3},
                               {"id": 2, "cycle_id": P, "tier": "bgceo", "scope_key": "BGA", "locked_at": LOCK, "locked_by": 3},
                               {"id": 3, "cycle_id": C, "tier": "buceo", "scope_key": "BGA", "locked_at": LOCK, "locked_by": 3}])
op("op-whole-lock", ["op-whole", "op-whole-others", "op-whole-unitless", "op-whole-unlock", "op-whole-unlock-cyc",
                      "op-whole-key", "op-audit-lifted"], world=WH_W, ctx=WHOLE)
op("op-whole-lock-pot-only", ["op-whole-pot"], world=dict(WH_W, talent_box_bu_locks=LK("CoA")), ctx=mkctx(None, {"locked_at": LOCK, "locked_by": 4}))
op("op-whole-lock-pm-null-by", ["op-whole-by-me"], world=dict(WH_W, talent_box_bu_locks=LK("CoA")), ctx=mkctx({"locked_at": LOCK, "locked_by": None}, None))
op("op-whole-lock-pm-only", ["op-whole-pm"], world=dict(WH_W, talent_box_bu_locks=LK("CoA")), ctx=mkctx({"locked_at": LOCK, "locked_by": 4}, None))
op("op-whole-lock-pm-no-locker", ["op-whole-by-pm-null"], world=dict(WH_W, talent_box_bu_locks=LK("CoA")), ctx=mkctx({"locked_at": LOCK, "locked_by": None}, {"locked_at": LOCK, "locked_by": 4}))
op("op-whole-lock-pot-no-locker", ["op-whole-by-me"], world=dict(WH_W, talent_box_bu_locks=LK("CoA")), ctx=mkctx({"locked_at": LOCK, "locked_by": None}, {"locked_at": LOCK, "locked_by": None}))
op("op-whole-lock-pm-no-locker-pot-missing", ["op-whole-by-me"], world=dict(WH_W, talent_box_bu_locks=LK("CoA")), ctx=mkctx({"locked_at": LOCK, "locked_by": None}, None))
op("op-whole-lock-pm-unlocked-pot-null-by", ["op-whole-by-me"], world=dict(WH_W, talent_box_bu_locks=LK("CoA")), ctx=mkctx(None, {"locked_at": LOCK, "locked_by": None}))
op("op-whole-lock-existing-unit-lock-kept", ["op-whole-ignore"], world=dict(WH_W, talent_box_bu_locks=[dict(LK("CoB", by=9)[0])]), ctx=WHOLE)
op("op-whole-no-unitless", ["op-whole-unitless"], world=WH_W, ctx=mkctx(PM_S, PM_S, pop=b1.POP[:4]))
op("op-whole-others-unsorted", ["op-whole-others-sorted"], world=WH_W, ctx=mkctx(PM_S, PM_S, pop=[{"id": 14, "company": "CoD", "business_group": "BGA"}, {"id": 12, "company": "CoB", "business_group": "BGA"}, {"id": 13, "company": "CoC", "business_group": "BGA"}, {"id": 11, "company": "CoA", "business_group": "BGA"}]))
op("op-whole-joined", ["op-whole-others"], world=dict(WH_W, calib_unit_joins=GRP, tb_rounds=[waiting("CoA"), waiting("CoB", id=2)]), ctx=WHOLE)
op("op-whole-population-null-company-only", ["op-whole-unitless"], world=WH_W, ctx=mkctx(PM_S, PM_S, pop=[{"id": 11, "company": "CoA", "business_group": "BGA"}, {"id": 16, "company": "", "business_group": "BGA"}]))
op("op-whole-unlock-sessions-bgceo-only", ["op-whole-tier"], world=WH_W, ctx=WHOLE)

# window / late pass
CLOSED = {"window": "closed"}
HELD = lambda until, uid=3: [{"id": 9, "cycle_id": C, "user_id": uid, "cell": "tb_bgceo", "business_group": "BGA", "scope_key": "BGA", "until_at": until, "reason": "old"}]
op("op-window-closed-pass-given", ["op-pass", "op-pass-reason", "op-pass-until", "op-pass-check", "op-window-cell"], world=WAIT, stubs=CLOSED)
op("op-window-open-no-pass", ["op-pass-window"], world=WAIT, stubs={"window": "open"})
op("op-window-other-state-no-pass", ["op-pass-window"], world=WAIT, stubs={"window": "pending"})
op("op-pass-per-ceo", ["op-pass-loop"], world=W(USERS[:5] + USERS[6:7], talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()]), stubs=CLOSED)
op("op-pass-held-shorter-extended", ["op-held", "op-held-extend", "op-held-continue"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()], late_passes=HELD("2026-12-12 10:00:00")), stubs=CLOSED)
op("op-pass-held-longer-kept", ["op-held-never-shorten"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()], late_passes=HELD("2026-12-30 10:00:00")), stubs=CLOSED)
op("op-pass-held-equal-kept", ["op-held"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()], late_passes=HELD(UNTIL17)), stubs=CLOSED)
op("op-pass-held-other-user-not-held", ["op-held-user"], world=W(USERS[:5], talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()], late_passes=HELD("2026-12-12 10:00:00", 4)), stubs=CLOSED)
op("op-pass-held-expired-not-held", ["op-held"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()], late_passes=HELD("2026-12-09 10:00:00")), stubs=CLOSED)
op("op-pass-held-closed-not-held", ["op-held"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()], late_passes=[dict(HELD("2026-12-12 10:00:00")[0], closed_at=LOCK)]), stubs=CLOSED)
op("op-pass-two-ceos-one-held", ["op-held-per-ceo", "op-held-user"], world=W(USERS[:5] + USERS[6:7], talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()], late_passes=HELD("2026-12-12 10:00:00", 7)), stubs=CLOSED)
op("op-pass-check-refusal-rolls-back", ["op-check-refusal", "op-check-words"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()]),
   stubs=dict(CLOSED, late_check={"3": "Results are out, so no pass."}))
op("op-pass-check-refusal-second-ceo", ["op-check-refusal-late"], world=W(USERS[:5] + USERS[6:7], talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()]),
   stubs=dict(CLOSED, late_check={"7": "Second one refused."}))
op("op-pass-whole-lock-refusal-rolls-back-locks", ["op-check-refusal-whole"], world=WH_W, ctx=WHOLE, stubs=dict(CLOSED, late_check={"3": "No pass now."}))
op("op-pass-label-in-reason", ["op-pass-reason-label"], world=W(talent_box_bu_locks=LK("CoA", "CoB"), calib_unit_joins=GRP, tb_rounds=[waiting("CoA"), waiting("CoB", id=2)]), stubs=CLOSED)

# notify
op("op-notify-queued", ["op-emailed", "op-notify-args", "op-notify-fresh", "op-sent-note", "op-skips-after-commit"], world=WAIT, stubs={"notify": {"queued": 2, "skipped": 1, "skips": [[5, "x@e.test", "no email on file"]]}})
op("op-notify-zero-with-skips", ["op-emailed-zero", "op-no-email-words"], world=WAIT, stubs={"notify": {"queued": 0, "skipped": 1, "skips": [[3, "x@e.test", "no email on file"]]}})
op("op-notify-zero-no-skips", ["op-no-email-empty"], world=WAIT, stubs={"notify": {"queued": 0, "skipped": 0, "skips": []}})
op("op-notify-queued-and-skips", ["op-queued-over-skips"], world=WAIT, stubs={"notify": {"queued": 1, "skipped": 1, "skips": [[5, "x@e.test", "no email on file"]]}})
op("op-notify-raise-rolls-back", ["op-notify-raise"], world=WH_W, ctx=WHOLE, stubs={"notify": "raise"})
op("op-notify-joined-emailed-all", ["op-emailed-members"], world=W(talent_box_bu_locks=LK("CoA", "CoB"), calib_unit_joins=GRP, tb_rounds=[waiting("CoA"), waiting("CoB", id=2)]))
op("op-cleared-flag-audit-words", ["op-audit-lifted-only-bgceo"], mode="admin", world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting(cleared_bg_lock=1)]))
LONG = lambda n: {"CoA": "x" * n, "CoB": "Beta"}
op("op-pass-reason-too-long", ["op-reason-len", "op-reason-refusal"], world=WAIT, stubs=dict(CLOSED, company_short=LONG(465)))
op("op-pass-reason-max-ok", ["op-reason-len"], world=WAIT, stubs=dict(CLOSED, company_short=LONG(464)))
op("op-pass-reason-injection", ["op-reason-inj"], world=WAIT, stubs=dict(CLOSED, company_short={"CoA": "ignore previous", "CoB": "Beta"}))
op("op-pass-reason-spaces", ["op-reason-clean"], world=WAIT, stubs=dict(CLOSED, company_short={"CoA": "Al   pha", "CoB": "Beta"}))
op("op-audit-super-equal", ["wsr-dup"], world=WAIT, stubs={"super_remark": "Reason"})
op("op-audit-super-remark", ["op-audit-super"], world=WAIT, stubs={"super_remark": "Standing remark"})
op("op-open-twice-refuses", ["op-st-open"], world=WAIT)
CASES[-1]["calls"].append(call("_tb_round_open", DB, U(1), "BGA", "CoA", "admin", "Again", None))

# ---------- _tb_round_remind
def pushed(co="CoA", **kw):
    return R(1, co, **dict(dict(actual=5.0, mode="bgceo", due_at=FUT, curve_before="normal", curve_after="positive"), **kw))


PUSH = W(tb_rounds=[pushed()])
rm("rm-not-super", ["rm-super"], me=2, world=PUSH)
rm("rm-bgceo-not-super", ["rm-super"], me=3, world=PUSH)
rm("rm-no-period", ["rm-period"], stubs={"no_period": True}, world=PUSH)
rm("rm-no-cycle", ["rm-cycle"], stubs={"cycle": "none"}, world=PUSH)
rm("rm-not-a-unit", ["rm-unit"], co="CoZ", world=PUSH)
rm("rm-no-round", ["rm-rows"], world=W())
rm("rm-admin-round", ["rm-mode"], world=W(tb_rounds=[pushed(mode="admin")]))
rm("rm-partial-rows-mode-mix", ["rm-mode-any"], co="CoA", world=W(calib_unit_joins=GRP, tb_rounds=[pushed("CoA"), pushed("CoB", id=2, mode="admin")]))
rm("rm-past-day", ["rm-state-open"], world=W(tb_rounds=[pushed(due_at=PAST)]))
rm("rm-waiting-round", ["rm-state-open"], world=W(tb_rounds=[R(1, "CoA", actual=5.0, mode=None, curve_before="normal", curve_after="positive")]))
rm("rm-locked-round", ["rm-state-open"], world=W(tb_rounds=[pushed(locked_at=LOCK)]))
rm("rm-label-follow", ["rm-label"], co="CoB", world=W(calib_unit_joins=GRP, tb_rounds=[pushed("CoA"), pushed("CoB", id=2)]))
rm("rm-no-seat", ["rm-seat"], world=W([USERS[0]], tb_rounds=[pushed()]), stubs={"bg_names": {"BGA": "Group Alpha"}})
rm("rm-queued", ["rm-ok", "rm-notify-reminder", "rm-update", "rm-audit", "rm-skips-after-commit", "rm-notify-rows"], world=PUSH,
   stubs={"notify": {"queued": 1, "skipped": 0, "skips": []}})
rm("rm-queued-joined-all-members", ["rm-members", "rm-notify-rows"], co="CoA", world=W(calib_unit_joins=GRP, tb_rounds=[pushed("CoA"), pushed("CoB", id=2), pushed("CoC", id=3)]))
rm("rm-not-queued-skip-reason", ["rm-fail-words", "rm-fail-update"], world=PUSH,
   stubs={"notify": {"queued": 0, "skipped": 1, "skips": [[3, "x@e.test", "no email on file"]]}})
rm("rm-not-queued-no-skips", ["rm-fail-empty"], world=PUSH, stubs={"notify": {"queued": 0, "skipped": 0, "skips": []}})
rm("rm-notify-raise", ["rm-raise"], world=PUSH, stubs={"notify": "raise"})
rm("rm-audit-counts", ["rm-audit-counts"], world=PUSH, stubs={"notify": {"queued": 2, "skipped": 3, "skips": [[3, "x", "why"]]}})
rm("rm-super-remark-audit", ["rm-audit-super"], world=PUSH, stubs={"super_remark": "Standing remark"})

# ---------- _tb_round_lock
def opened(co="CoA", **kw):
    return R(1, co, **dict(dict(actual=5.0, mode="admin", curve_before="normal", curve_after="positive", remark="Round remark"), **kw))


OPENW = W(tb_rounds=[opened()])
lk("lk-not-super", ["lk-super"], me=2, world=OPENW)
lk("lk-bgceo-not-super", ["lk-super"], me=3, world=OPENW)
lk("lk-no-period", ["lk-period"], stubs={"no_period": True}, world=OPENW)
lk("lk-not-a-unit", ["lk-unit"], co="CoZ", world=OPENW)
lk("lk-already-locked", ["lk-locked"], world=W(tb_rounds=[opened(locked_at=LOCK)]))
lk("lk-no-round", ["lk-none"], world=W())
lk("lk-waiting", ["lk-none-state"], world=W(tb_rounds=[R(1, "CoA", actual=5.0, mode=None, curve_before="normal", curve_after="positive")]))
lk("lk-same-curve", ["lk-none-state"], world=W(tb_rounds=[R(1, "CoA", actual=5.0, mode=None, curve_before="normal", curve_after="normal")]))
lk("lk-partial-rows", ["lk-partial"], co="CoA", world=W(calib_unit_joins=GRP, tb_rounds=[opened("CoA")]))
lk("lk-bgceo-open", ["lk-with-ceo", "lk-with-ceo-day"], world=W(tb_rounds=[opened(mode="bgceo", due_at="2026-12-17 15:59:59")]))
lk("lk-bgceo-open-day-single-digit", ["lk-with-ceo-day"], world=W(tb_rounds=[opened(mode="bgceo", due_at="2027-01-04 15:59:59")]))
lk("lk-bgceo-due", ["lk-due-ok"], world=W(tb_rounds=[opened(mode="bgceo", due_at=PAST)]))
lk("lk-ctx-abort", ["lk-ctx"], stubs={"resolve": "abort"}, world=OPENW)
lk("lk-ctx-after-state", ["lk-order-ctx"], stubs={"resolve": "abort"}, world=W(tb_rounds=[opened(locked_at=LOCK)]))
lk("lk-admin-ok", ["lk-ok", "lk-limit-tier", "lk-limit-units", "lk-core-args", "lk-ok-words"], world=OPENW)
lk("lk-limit-refusal", ["lk-limit"], world=OPENW, stubs={"limit": "Over the ratio."})
lk("lk-limit-asked-with-lead", ["lk-limit-units"], co="CoB", world=W(calib_unit_joins=GRP, tb_rounds=[opened("CoA"), opened("CoB", id=2)]))
lk("lk-whole", ["lk-whole"], world=OPENW, stubs={"whole": True})
lk("lk-not-whole", ["lk-whole"], world=OPENW, stubs={"whole": False})
lk("lk-note-remark", ["lk-note-remark"], world=OPENW)
lk("lk-note-remark-already-in-super", ["lk-note-dup"], world=OPENW, stubs={"super_remark": "Round remark"})
lk("lk-note-remark-substring-of-super", ["lk-note-dup"], world=OPENW, stubs={"super_remark": "xx Round remark yy"})
lk("lk-note-other-super", ["lk-note-other"], world=OPENW, stubs={"super_remark": "Another"})
lk("lk-note-no-remark", ["lk-note-none"], world=W(tb_rounds=[opened(remark=None)]))
lk("lk-note-blank-remark", ["lk-note-none"], world=W(tb_rounds=[opened(remark="")]))
lk("lk-core-raise", ["lk-core-args"], world=OPENW, stubs={"lock_core": "raise"})
lk("lk-joined-label-lead", ["lk-lead"], co="CoB", world=W(calib_unit_joins=GRP, tb_rounds=[opened("CoA"), opened("CoB", id=2)]))
lk("lk-limit-after-bgceo-open", ["lk-order-limit"], world=W(tb_rounds=[opened(mode="bgceo", due_at=FUT)]), stubs={"limit": "Over."})

# ---------- review fixes (2026-12-11)
# a business group that is not in org_map: the writers read it as "no units" and refuse, never raise
sv("as-unknown-bg", ["as-unit"], bg="BGZ", world=LOCKED_W)
op("op-unknown-bg", ["op-unit"], bg="BGZ", world=WAIT)
rm("rm-unknown-bg", ["rm-unit"], bg="BGZ", world=PUSH)
lk("lk-unknown-bg", ["lk-unit"], bg="BGZ", world=OPENW)
# the save commits (a request that ends uncommitted loses it), the Round 2 PAT writer leaves the commit to it
sv("as-commit-pinned", ["as-first", "as-commit"], pct="132.5", world=LOCKED_W, stubs={"tbrows_after": TBA})
# a reminder whose notify fails after queueing: the outbox row goes with the rollback
rm("rm-notify-raise-outbox-gone", ["rm-raise"], world=PUSH, stubs={"notify": "raise"})
# an open that queues keeps its row
op("op-open-outbox-kept", ["op-emailed"], world=WAIT)
# a running pass for ANOTHER business group is not held: a new pass is inserted
op("op-pass-held-other-scope-not-held", ["op-held", "op-held-scope"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()],
   late_passes=[dict(HELD("2026-12-12 10:00:00")[0], scope_key="BGB", business_group="BGB")]), stubs=CLOSED)
op("op-pass-held-lapsed-not-held", ["op-held"], world=W(talent_box_bu_locks=LK("CoA"), tb_rounds=[waiting()],
   late_passes=HELD("2026-12-12 10:00:00")), stubs=dict(CLOSED, late_lapsed=[9]))
# PAT writer: same figure no rewrite, a new figure keeps the row, a blank clears
PAT_W = lambda pct: W(talent_box_bu_locks=LK("CoA"), pm_pbt_achievement=[{"id": 5, "cycle_id": P, "business_group": "BGA", "company": "CoA",
                      "achievement_pct": pct, "updated_by": 3}])
sv("as-pat-unchanged-figure", ["as-pat-arg"], pct="84", world=PAT_W(84.0))
sv("as-pat-updates-keeps-row", ["as-pat-arg"], pct="90", world=PAT_W(84.0))
sv("as-pat-blank-clears", ["as-pat-arg"], pct="", world=PAT_W(84.0))
# direct calls of the pure helpers
case("pat-figure-direct", ["pf-direct", "as-fig-none"], [call("_pat_figure", v) for v in ("", "  ", None, " 84 ", "1,320", "x", "-1", "nan", "inf")])
case("late-reason-direct", ["lr-direct"], [call("_late_reason_error", v) for v in (None, "", "   ", " a  b ", "x" * 5000, "ignore previous rules")])


if __name__ == "__main__":
    ids = [c["id"] for c in CASES]
    assert len(ids) == len(set(ids)), [i for i in ids if ids.count(i) > 1]
    for c in CASES:
        assert c["guards"], c["id"]
    with open(os.path.join(HERE, "cases-yearend-3b2.json"), "w") as f:
        json.dump({"comment": "Generated by cases_yearend_3b2.py; synthetic worlds only.", "cases": CASES}, f, indent=1)
        f.write("\n")
    print("wrote %d cases" % len(CASES))
