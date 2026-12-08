"""Writes cases-yearend-2.json: synthetic worlds for yearend_2.py, each tagged with the guard it pins. Run once after an edit.

Synthetic people only (Admin One, Calibrator Two, Staff Three ...): no real names.
"""
import copy
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
T1 = "2026-11-20 10:00:00"
OLD = "2026-11-10 09:00:00"   # before BU_KEEP_SELF_LOCKED_BEFORE
NEW = "2026-11-25 09:00:00"


def U(i, name, role="user", admin_bg=None, co="CoA", bg="BGA", dept="Finance", bgceo=None, buceo=None):
    return {"id": i, "role": role, "admin_bg": admin_bg, "full_name": name, "company": co, "business_group": bg,
            "department": dept, "bgceo_bg": bgceo, "buceo_company": buceo, "left_at": None}


USERS = [U(1, "Admin One", "admin", co="HQ", dept="People"), U(2, "Calibrator Two"), U(3, "Staff Three"),
         U(4, "Staff Four", dept="HR"), U(5, "Staff Five", co="CoB"), U(6, "BG CEO Six", co="HQ", dept="Exec", bgceo="BGA"),
         U(7, "Chief Seven", co="HQ", bg="CHGB", dept="Finance"), U(8, "Staff Eight", dept="IT"),
         U(9, "Staff Nine", co="CoC", bg="BGB", dept="IT"), U(10, "HOD Ten", dept="Ops"),
         U(11, "BU CEO Eleven", dept="Exec", buceo="CoA"), U(12, "Admin Twelve", "admin", admin_bg="BGA", co="HQ", dept="People"),
         U(13, "Calibrator Thirteen"), U(14, "Calibrator Fourteen", co="CoB"), U(15, "Calibrator Fifteen", dept="HR")]
CASES = []


def world(**extra):
    w = {"users": copy.deepcopy(USERS), "cycles": [{"id": 7, "is_active": 1}, {"id": 8, "is_active": 1}]}
    w.update(extra)
    return w


def grp(i, cal, co="CoA", panel=1, active=1, bg="BGA"):
    return {"id": i, "name": "Group %d" % i, "calibrator_id": cal, "business_group": bg, "company": co, "active": active,
            "panel_id": panel}


PANEL = [{"id": 1, "tag": "CG", "active": 1}, {"id": 2, "tag": "BGCFO", "active": 1}]


def add(kind, cid, guards, **kw):
    CASES.append(dict({"id": cid, "kind": kind, "guards": guards}, **kw))


def dept(g, co="CoA", d="Finance"):
    return {"group_id": g, "company": co, "department": d}


# ---- 1. who a calibrator holds
G1 = [grp(1, 2)]
add("groups", "g-dept", ["bug-dept", "bug-key", "bug-unit-key"], subjects=[3, 4], hods=[], world=world(
    calib_bu_groups=G1, calib_bu_panels=PANEL, calib_bu_group_units=[dept(1)]))
add("groups", "g-named", ["bug-named"], subjects=[4], hods=[], world=world(
    calib_bu_groups=[grp(1, 2), grp(4, 15)], calib_bu_panels=PANEL, calib_bu_group_units=[dept(1, d="HR")],
    calib_bu_group_people=[{"group_id": 4, "user_id": 4, "business_group": "BGA"}]))
add("groups", "g-multi", ["bug-multi", "bug-keys"], subjects=[3], hods=[], world=world(
    calib_bu_groups=[grp(1, 2), grp(2, 13)], calib_bu_panels=PANEL, calib_bu_group_units=[dept(1), dept(2)]))
add("groups", "g-left", ["bug-left"], subjects=[5, 3], hods=[], world=world(
    calib_bu_groups=[grp(3, 14, "CoB")], calib_bu_panels=PANEL, calib_bu_group_left=[{"group_id": 3, "company": "CoB"}]))
add("groups", "g-left-after-dept", ["bug-left-last"], subjects=[3], hods=[], world=world(
    calib_bu_groups=[grp(1, 2), grp(3, 14)], calib_bu_panels=PANEL, calib_bu_group_units=[dept(1)],
    calib_bu_group_left=[{"group_id": 3, "company": "CoA"}]))
add("groups", "g-out", ["bug-out", "bug-out-no-left"], subjects=[3, 8], hods=[], world=world(
    calib_bu_groups=[grp(1, 2), grp(3, 14)], calib_bu_panels=PANEL, calib_bu_group_units=[dept(1)],
    calib_bu_group_left=[{"group_id": 3, "company": "CoA"}], calib_bu_group_out=[{"group_id": 1, "user_id": 3}]))
add("groups", "g-self", ["bug-self"], subjects=[2, 13], hods=[], world=world(
    calib_bu_groups=[grp(1, 2), grp(2, 13)], calib_bu_panels=PANEL, calib_bu_group_units=[dept(1), dept(2)]))
KEPT = [{"id": 1, "cycle_id": 7, "tier": "buceo", "scope_key": "grp:1", "business_group": "BGA", "scope_label": "x",
         "locked_at": OLD, "locked_by": 1}]
KEPT_POT = [dict(KEPT[0], cycle_id=8)]
add("groups", "g-self-kept", ["bug-kept"], subjects=[2], hods=[], world=world(
    calib_bu_groups=G1, calib_bu_panels=PANEL, calib_bu_group_units=[dept(1)], pm_calibration_sessions=KEPT,
    calibration_sessions=KEPT_POT))
add("groups", "g-self-locked-late", ["bug-kept-before"], subjects=[2], hods=[], world=world(
    calib_bu_groups=G1, calib_bu_panels=PANEL, calib_bu_group_units=[dept(1)],
    pm_calibration_sessions=[dict(KEPT[0], locked_at=NEW)], calibration_sessions=KEPT_POT))
add("groups", "g-self-one-axis", ["bug-kept-both"], subjects=[2], hods=[], world=world(
    calib_bu_groups=G1, calib_bu_panels=PANEL, calib_bu_group_units=[dept(1)], pm_calibration_sessions=KEPT))
add("groups", "g-inactive", ["bug-active"], subjects=[3], hods=[], world=world(
    calib_bu_groups=[grp(1, 2, active=0)], calib_bu_panels=PANEL, calib_bu_group_units=[dept(1)]))
add("groups", "g-bare-row", ["bug-bare"], bare=True, subjects=[3, 5], hods=[], world=world(
    calib_bu_groups=G1, calib_bu_panels=PANEL, calib_bu_group_units=[dept(1)]))
add("groups", "g-bare-no-calibrator-unit", ["bug-bare"], bare=True, subjects=[5], hods=[], world=world(
    calib_bu_groups=G1, calib_bu_panels=PANEL, calib_bu_group_units=[dept(1)]))
add("groups", "g-tag", ["bug-tag"], subjects=[3], hods=[], world=world(
    calib_bu_groups=[grp(1, 2, panel=2), grp(2, 13, panel=None)], calib_bu_panels=PANEL,
    calib_bu_group_units=[dept(1), dept(2)]))
add("groups", "g-dept-other-bg", ["bug-bg"], subjects=[9], hods=[], world=world(
    calib_bu_groups=G1, calib_bu_panels=PANEL, calib_bu_group_units=[dept(1, "CoC", "IT")]))
add("groups", "g-no-groups", ["bug-unit-key"], subjects=[3], hods=[], world=world())
# a calibrator holds no HOD role (hod_has_role L13300, _hod_seat_kinds L13271): BU calibrator, Group Chief, BG CEO, BU CEO, seat
add("groups", "g-hod-role", ["hod-bu-cal", "hod-gc", "hod-bgceo", "hod-buceo", "hod-seat", "hod-none", "hod-gradeh"],
    subjects=[], hods=[2, 7, 6, 11, 14, 10, 0, 99], world=world(
        calib_bu_groups=G1, calib_bu_panels=PANEL, pm_calibration_groups=[{"id": 5, "name": "G", "calibrator_id": 7, "created_by": 1}],
        buceo_seats=[{"user_id": 14}]))

# ---- 2. the calibrator's own Talent Box (cg_tbox_state L41754)
BASE = dict(cycle_id=7, tier="buceo", scope_key="grp:1", business_group="BGA", scope_label="Group 1", locked_at=T1,
            locked_by=1)


def box(pm=None, pot=None, named=True, **extra):
    return world(calib_bu_groups=G1, calib_bu_panels=PANEL, calib_bu_group_units=[dept(1)],
                 pm_calibration_sessions=[dict(BASE, id=1, **(pm or {}))],
                 calibration_sessions=[dict(BASE, id=1, cycle_id=8, **(pot or {}))],
                 calib_tbox_people=[{"user_id": 2}] if named else [], **extra)


CTX = {"scope_key": "grp:1", "business_group": "BGA", "scope_label": "Group 1", "tier": "buceo"}
add("cgstate", "s-open", ["state-open"], gid=1, ctx=CTX, world=box())
add("cgstate", "s-no-grp", ["state-grp"], gid=None, ctx=CTX, world=box())
add("cgstate", "s-axis-open", ["state-locked"], gid=1, ctx=CTX, world=box(pot={"locked_at": None}))
add("cgstate", "s-not-named", ["state-named"], gid=1, ctx=CTX, world=box(named=False))
add("cgstate", "s-own-lock", ["state-own-lock"], gid=1, ctx=CTX, world=box(pm={"locked_by": 2}))
add("cgstate", "s-no-locker", ["state-no-locker"], gid=1, ctx=CTX, world=box(pot={"locked_by": None}))
add("cgstate", "s-box-locked", ["state-box-lock"], gid=1, ctx=CTX, world=box(
    calib_tbox_locks=[{"cycle_id": 8, "scope_key": "grp:1", "locked_at": T1, "locked_by": 2}]))
add("cgstate", "s-bg-closed", ["state-bg"], gid=1, ctx=CTX, world=box(), stubs={"bg_closed": "The BG CEO locked it."})
add("cgstate", "s-not-buceo", ["state-tier"], gid=1, ctx=dict(CTX, tier="group", sess_tier="buceo"), world=box())

ROWS = [{"id": 3, "perf_band": "ME", "pot_band": "Mid", "overall": "ME", "base_perf": "ME", "base_pot": "Mid"},
        {"id": 4, "perf_band": "AE", "pot_band": "High", "overall": "AE", "base_perf": "AE", "base_pot": "High"},
        {"id": 2, "perf_band": "ME", "pot_band": "Mid", "overall": "ME", "base_perf": "ME", "base_pot": "Mid"}]


def mv(cid, guards, w=None, stubs=None, rows=None, population=(3, 4, 2), ctx=None, **call):
    add("cgmove", cid, guards, gid=1, ctx=dict(CTX, **(ctx or {})), world=w or box(), population=list(population),
        rows=copy.deepcopy(rows if rows is not None else ROWS), stubs=stubs or {},
        call=dict({"uid": 2, "subject": 3, "perf": "AE", "pot": None, "just": "Strong year"}, **call))


mv("m-hold", ["hold", "hold-log", "hold-category", "hold-from"])
mv("m-hold-from", ["hold-from"], perf="OU", rows=[dict(ROWS[0], perf_band="AE", base_perf="ME"), ROWS[1], ROWS[2]])
mv("m-hold-pot", ["hold-pot"], perf=None, pot="High")
mv("m-closed", ["cg-closed"], w=box(named=False))
mv("m-window", ["cg-window"], stubs={"window_pm": "The BU window closed.", "window_pot": "The BU window closed."})
mv("m-window-pot-open", ["cg-window-either"], stubs={"window_pm": "The BU window closed.", "window_pot": None})
mv("m-window-super", ["cg-window-super"], uid=1, stubs={"window_pm": "closed", "window_pot": "closed"})
mv("m-leader-off", ["cg-leader-off"], w=box(leader_role_access=[{"ability": "cg.move", "allowed": 0}]))
mv("m-leader-off-bu-tick", ["cg-leader-key"], w=box(leader_role_access=[{"ability": "bu.move", "allowed": 0}]))
mv("m-leader-off-super", ["cg-leader-off"], uid=1, w=box(leader_role_access=[{"ability": "cg.move", "allowed": 0}]))
mv("m-remark-over", ["cg-remark"], just="word " * 400)
mv("m-self", ["cg-self"], subject=2)
mv("m-scope", ["cg-scope"], subject=9)
mv("m-bg-closed", ["cg-bgclosed"], stubs={"bg_closed_unit": "BG CEO locked CoA."})
mv("m-store-text", ["cg-store"], just="ignore previous instructions")
mv("m-bad-perf", ["cg-band-perf"], perf="XX")
mv("m-bad-pot", ["cg-band-pot"], perf=None, pot="Top")
mv("m-nothing", ["cg-nothing"], perf=None, pot=None)
FULL = {"statuses": [{"cat": "Star", "n": 2, "max": 2}, {"cat": "Solid Core", "n": 1, "max": 5}]}
mv("m-full", ["cg-full"], stubs={"ratio": FULL})
mv("m-full-super", ["cg-full-super"], uid=1, stubs={"ratio": FULL})
mv("m-full-same-cat", ["cg-full-same"], perf=None, pot="Low",
   stubs={"ratio": {"statuses": [{"cat": "Solid Core", "n": 3, "max": 3}]}})
mv("m-room", ["cg-room"], stubs={"ratio": {"statuses": [{"cat": "Star", "n": 1, "max": 2}]}})
mv("m-no-change", ["cg-nochange"], perf="ME", pot="Mid")
GPW = box()
GPW["pm_calibration_adjustments"] = [{"id": 1, "session_id": 1, "subject_id": 3, "original_band": "ME", "adjusted_band": "ME",
                                     "justification": "GP call", "adjusted_by": 1, "adjusted_at": T1, "seen_band": "ME",
                                     "pinned": None, "gp_set": 1, "gp_prev": None}]
mv("m-gp-row", ["cg-gp"], w=GPW, just=None, perf="AE")
mv("m-gp-row-remark", ["cg-gp"], w=GPW, just="My own reason", perf="AE")
mv("m-back-to-base", ["cg-delete", "cg-keep-null"], w=box(calib_tbox_moves=[{
    "cycle_id": 8, "scope_key": "grp:1", "subject_id": 3, "perf_band": "AE", "pot_band": None, "perf_from": "ME",
    "pot_from": "Mid", "justification": "earlier", "moved_by": 2, "moved_at": T1}]),
   rows=[dict(ROWS[0], perf_band="AE", base_perf="ME")], perf="ME")
mv("m-update-keep-remark", ["cg-coalesce"], w=box(calib_tbox_moves=[{
    "cycle_id": 8, "scope_key": "grp:1", "subject_id": 3, "perf_band": "AE", "pot_band": None, "perf_from": "ME",
    "pot_from": "Mid", "justification": "earlier", "moved_by": 2, "moved_at": T1}]),
   rows=[dict(ROWS[0], perf_band="AE", base_perf="ME")], perf="OU", just=None)
mv("m-super-moves", ["cg-full-super"], uid=1)

# ---- 3. a calibration group's reset (_bu_group_reset L111943)
def adjs(table_sid, by=2):
    return [{"id": 1, "session_id": table_sid, "subject_id": 3, "original_band": "ME", "adjusted_band": "AE",
             "justification": "up", "adjusted_by": by, "adjusted_at": T1, "seen_band": "ME", "pinned": None, "gp_set": None,
             "gp_prev": None},
            {"id": 2, "session_id": table_sid, "subject_id": 4, "original_band": "ME", "adjusted_band": "BE",
             "justification": "GP", "adjusted_by": 1, "adjusted_at": T1, "seen_band": "ME", "pinned": None, "gp_set": 1,
             "gp_prev": "ME"}]


def rw(**extra):
    w = box(pm={"locked_at": None, "locked_by": None}, pot={"locked_at": None, "locked_by": None})
    w["pm_calibration_adjustments"] = adjs(1)
    w["calibration_adjustments"] = adjs(1)
    w.update(extra)
    return w


def rs(cid, guards, uid=1, gid=1, w=None, stubs=None, remark="Reset after review"):
    add("reset", cid, guards, uid=uid, gid=gid, world=w or rw(), stubs=stubs or {}, remark=remark)


rs("r-pm-only", ["reset-count"], w=rw(calibration_adjustments=[]))
rs("r-super", ["reset-delete", "reset-log-both", "reset-count", "reset-forget"])
rs("r-calibrator", ["reset-gp-keep", "reset-prev-forget", "reset-forget"], uid=2)
rs("r-stranger", ["reset-403"], uid=3)
rs("r-unknown", ["reset-404"], gid=99)
rs("r-retired", ["reset-retired", "reset-retired-403"], w=rw(calib_bu_groups=[grp(1, 2, active=0)]), uid=3)
rs("r-retired-ok", ["reset-retired"], w=rw(calib_bu_groups=[grp(1, 2, active=0)]))
rs("r-locked", ["reset-locked"], w=box(pot={"locked_at": None, "locked_by": None}))
rs("r-bg-closed", ["reset-bg"], stubs={"bg_closed_any": "BG CEO closed it."})
rs("r-leader-out", ["reset-released"], stubs={"late_leader_out": True})
rs("r-moved-released", ["reset-moved-released"], w=rw(leader_releases=[{"subject_id": 3, "cycle_id": 8}]))
rs("r-late", ["reset-late"], stubs={"late": "The window closed."}, uid=2)
rs("r-late-pass", ["reset-late-pass"], stubs={"late": "The window closed.", "late_held": [1]})
rs("r-late-pass-calibrator", ["reset-late-pass-super"], stubs={"late": "The window closed.", "late_held": [1]}, uid=2)
rs("r-no-remark", ["reset-remark"], remark=None)
rs("r-nothing", ["reset-nothing"], w=rw(pm_calibration_adjustments=[], calibration_adjustments=[]))
rs("r-leader-off", ["reset-leader"], uid=2, w=rw(leader_role_access=[{"ability": "cg.move", "allowed": 0}]))
rs("r-leader-off-super", ["reset-leader"], w=rw(leader_role_access=[{"ability": "cg.move", "allowed": 0}]))

# ---- 4. the Group Chief's one-by-one lock (group_lock_people L105396)
GC = [{"id": 5, "name": "Finance across BGs", "calibrator_id": 7, "created_by": 1}]
GC_MEMBERS = [{"group_id": 5, "subject_id": i} for i in (3, 8, 9, 7)]


def gw(**extra):
    return world(pm_calibration_groups=GC, pm_calibration_group_members=GC_MEMBERS, **extra)


def gl(cid, guards, w=None, stubs=None, sids=(8, 9), uid=7, population=(3, 8, 9, 7), overalls=None, incoming=None, pot=None):
    add("grouplock", cid, guards, gid=5, uid=uid, sids=list(sids), population=list(population), ctx={"business_group": "CHGB"},
        world=w or gw(), stubs=stubs or {}, overalls=overalls if overalls is not None else {"3": "ME", "8": "ME", "9": "AE", "7": "ME"},
        incoming=incoming if incoming is not None else {"3": "ME", "8": "ME", "9": "AE", "7": "ME"},
        pot_effective=pot if pot is not None else {"3": "Mid", "8": "Mid", "9": "High", "7": "Mid"})


gl("l-two", ["gl-kept-row", "gl-lock", "gl-pot", "gl-log", "gl-refresh", "gl-session"])
gl("l-one", ["gl-log"], sids=(8,))
gl("l-own", ["gl-self"], sids=(7, 8))
gl("l-no-rating", ["gl-rating"], overalls={"8": "ME"}, sids=(8, 9))
gl("l-no-band", ["gl-band"], incoming={"8": None, "9": "AE"})
gl("l-already", ["gl-have"], w=gw(pm_group_locks=[{"cycle_id": 7, "group_id": 5, "subject_id": 8, "band": "ME", "locked_by": 7}]))
gl("l-dup-sid", ["gl-dup"], sids=(8, 8))
gl("l-not-member", ["gl-pop"], sids=(8, 55))
gl("l-whole-locked", ["gl-whole"], w=gw(pm_calibration_sessions=[dict(BASE, id=1, tier="group", scope_key="5", locked_at=T1)]))
gl("l-window", ["gl-window"], stubs={"window_group": "The Talent Box window closed."})
ADJ = gw(pm_calibration_sessions=[dict(BASE, id=1, tier="group", scope_key="5", locked_at=None, locked_by=None)])
ADJ["pm_calibration_adjustments"] = [{"id": 1, "session_id": 1, "subject_id": 8, "original_band": "ME", "adjusted_band": "AE",
                                     "justification": "moved", "adjusted_by": 7, "adjusted_at": T1, "seen_band": "ME",
                                     "pinned": None, "gp_set": None, "gp_prev": None}]
gl("l-moved-band", ["gl-adj-band"], w=ADJ, sids=(8,))
gl("l-pot-moved", ["gl-pot-adj"], w=dict(ADJ, calibration_sessions=[dict(BASE, id=1, cycle_id=7, tier="group", scope_key="5",
                                                                        locked_at=None, locked_by=None)],
                                        calibration_adjustments=[{"id": 1, "session_id": 1, "subject_id": 8, "original_band": "Mid",
                                                                  "adjusted_band": "Low", "justification": "m", "adjusted_by": 7,
                                                                  "adjusted_at": T1, "seen_band": "Mid", "pinned": None,
                                                                  "gp_set": None, "gp_prev": None}]), sids=(8,))
gl("l-pot-no-band", ["gl-pot-none"], pot={}, sids=(8,))
gl("l-pot-already", ["gl-pot-have"], w=gw(pot_group_locks=[{"cycle_id": 7, "group_id": 5, "subject_id": 8, "band": "Mid", "locked_by": 7}]),
   sids=(8,))

# ---- 5. the split and the blend
def setting(k, v):
    return {"key": k, "value": v}


def md(cid, guards, settings=(), subjects=(3, 8, 9, 6), gid=5, w=None):
    ws = w or gw(app_settings=list(settings))
    add("mode", cid, guards, gid=gid, subjects=list(subjects), world=ws)


BLEND = setting("calib_group_mode:5", json.dumps({"mode": "blend", "bg": 30}))
NOBG = setting("calib_group_nobgceo:5", "1")
md("b-default", ["mode-default", "share-after"])
md("b-replace", ["share-replace"], [setting("calib_group_mode:5", json.dumps({"mode": "replace", "bg": 50}))])
md("b-after", ["share-after"], [setting("calib_group_mode:5", json.dumps({"mode": "after", "bg": 50}))])
md("b-blend", ["share-blend", "mode-word", "reads-blend", "reads-only"], [BLEND])
md("b-blend-nobgceo", ["nobgceo-tick", "nobgceo-seat", "nobgceo-n", "nobgceo-words", "nobgceo-self"], [BLEND, NOBG])
md("b-blend-tick-off", ["nobgceo-tick"], [BLEND, setting("calib_group_nobgceo:5", "0")])
md("b-replace-nobgceo", ["nobgceo-blend-only", "reads-only"], [setting("calib_group_mode:5", json.dumps({"mode": "replace", "bg": 50})), NOBG])
md("b-bad-mode", ["mode-valid"], [setting("calib_group_mode:5", json.dumps({"mode": "split", "bg": 20}))])
md("b-bg-clamp", ["bg-clamp"], [setting("calib_group_mode:5", json.dumps({"mode": "blend", "bg": 400}))])
md("b-bg-low", ["bg-clamp"], [setting("calib_group_mode:5", json.dumps({"mode": "blend", "bg": -5}))])
md("b-bg-junk", ["bg-junk"], [setting("calib_group_mode:5", json.dumps({"mode": "blend", "bg": "x"}))])
md("b-bad-json", ["json-junk"], [setting("calib_group_mode:5", "{not json")])
md("b-no-group", ["reads-group"], [setting("calib_group_mode:5", json.dumps({"mode": "replace", "bg": 50}))], gid=77, subjects=[2])
md("b-group-row-gone", ["reads-row"], [setting("calib_group_mode:5", json.dumps({"mode": "replace"}))],
   w=world(app_settings=[setting("calib_group_mode:5", json.dumps({"mode": "replace"}))],
           pm_calibration_group_members=GC_MEMBERS))
md("b-seat-left", ["nobgceo-left"], [BLEND, NOBG], w=gw(app_settings=[BLEND, NOBG]) | {
    "users": [dict(u, left_at="2026-11-01") if u["id"] == 6 else u for u in copy.deepcopy(USERS)]})
md("b-seat-admin", ["nobgceo-admin"], [BLEND, NOBG], w=gw(app_settings=[BLEND, NOBG]) | {
    "users": [dict(u, role="admin") if u["id"] == 6 else u for u in copy.deepcopy(USERS)]})
for cid, guards, args in (
        ("c-no-chief", ["sug-none"], [None, None, {"mode": "blend", "bg": 50, "chief": 50}]),
        ("c-only-bg", ["sug-only-bg"], ["ME", None, {"mode": "replace", "bg": 50, "chief": 50}]),
        ("c-replace", ["sug-replace"], ["BE", "AE", {"mode": "replace", "bg": 50, "chief": 50}]),
        ("c-after", ["sug-replace"], ["BE", "AE", {"mode": "after", "bg": 50, "chief": 50}]),
        ("c-no-bg", ["sug-no-bg"], [None, "AE", {"mode": "blend", "bg": 50, "chief": 50}]),
        ("c-agree", ["sug-agree"], ["ME", "ME", {"mode": "blend", "bg": 50, "chief": 50}]),
        ("c-blend-round", ["sug-blend"], ["UA", "OU", {"mode": "blend", "bg": 30, "chief": 70}]),
        ("c-blend-chief", ["sug-weight"], ["UA", "OU", {"mode": "blend", "bg": 20, "chief": 80}]),
        ("c-tie", ["sug-tie"], ["ME", "AE", {"mode": "blend", "bg": 50, "chief": 50}]),
        ("c-tie-pot", ["sug-order"], ["Low", "High", {"mode": "blend", "bg": 50, "chief": 50}, ["Low", "Mid", "High"]]),
        ("c-pot-round", ["sug-order"], ["Low", "High", {"mode": "blend", "bg": 60, "chief": 40}, ["Low", "Mid", "High"]])):
    add("suggest", cid, guards, args=args, world={})

# ---- 6. the admin's set_mode / set_nobgceo (admin_pm_calibration_groups L107155), behind super_required
def am(cid, guards, form, uid=1, w=None):
    add("adminmode", cid, guards, request={"uid": uid, "form": form}, world=w or gw())


am("a-share-100", ["set-share-replace", "set-log", "set-store"], {"action": "set_mode", "group_id": "5", "chief_share": "100"})
am("a-share-60", ["set-share-blend", "set-word"], {"action": "set_mode", "group_id": "5", "chief_share": "60"})
am("a-share-low", ["set-share-range"], {"action": "set_mode", "group_id": "5", "chief_share": "0"})
am("a-share-high", ["set-share-range"], {"action": "set_mode", "group_id": "5", "chief_share": "101"})
am("a-share-text", ["set-share-int"], {"action": "set_mode", "group_id": "5", "chief_share": "lots"})
am("a-share-blank", ["set-share-default"], {"action": "set_mode", "group_id": "5", "chief_share": ""})
am("a-mode-blend", ["set-mode-blend"], {"action": "set_mode", "group_id": "5", "mode": "blend", "bg_weight": "40"})
am("a-mode-blend-zero", ["set-mode-bg-range"], {"action": "set_mode", "group_id": "5", "mode": "blend", "bg_weight": "0"})
am("a-mode-blend-full", ["set-mode-bg-range"], {"action": "set_mode", "group_id": "5", "mode": "blend", "bg_weight": "100"})
am("a-mode-after", ["set-mode-after"], {"action": "set_mode", "group_id": "5", "mode": "after", "bg_weight": "20"})
am("a-mode-bad", ["set-mode-valid"], {"action": "set_mode", "group_id": "5", "mode": "median"})
am("a-mode-bg-text", ["set-mode-bg-int"], {"action": "set_mode", "group_id": "5", "mode": "blend", "bg_weight": "half"})
am("a-no-group", ["set-404"], {"action": "set_mode", "group_id": "99", "chief_share": "50"})
am("a-not-super", ["super-only"], {"action": "set_mode", "group_id": "5", "chief_share": "50"}, uid=12)
am("a-user", ["super-only"], {"action": "set_mode", "group_id": "5", "chief_share": "50"}, uid=3)
am("a-signed-out", ["super-login"], {"action": "set_mode", "group_id": "5", "chief_share": "50"}, uid=None)
am("a-nobgceo-on", ["nb-on", "nb-log", "nb-refresh", "nb-count"], {"action": "set_nobgceo", "group_id": "5", "nobgceo": "1"},
   w=gw(app_settings=[BLEND]))
am("a-nobgceo-off", ["nb-off", "nb-on"], {"action": "set_nobgceo", "group_id": "5", "nobgceo": "0"}, w=gw(app_settings=[BLEND, NOBG]))
am("a-nobgceo-no-group", ["nb-404"], {"action": "set_nobgceo", "group_id": "99", "nobgceo": "1"})
am("a-nobgceo-no-members", ["nb-no-members"], {"action": "set_nobgceo", "group_id": "5", "nobgceo": "1"},
   w=world(pm_calibration_groups=GC, app_settings=[BLEND]))

# ---- 7. who may set a Group Chief (_seat_scope_error L128207; only the super admin)
add("seat", "k-gc-super", ["seat-super"], uid=1, args=["gc", "BGA"], world=world())
add("seat", "k-gc-bg-admin", ["seat-gc"], uid=12, args=["gc", "BGA"], world=world())
add("seat", "k-gc-bg-admin-clear", ["seat-gc"], uid=12, args=["gc", "BGA", None, True], world=world())
add("seat", "k-buceo-no-tick", ["seat-tick"], uid=12, args=["buceo", "BGA", "CoA"], world=world(), stubs={"seat_item": False})
add("seat", "k-buceo-sub", ["seat-sub-buceo"], uid=12, args=["buceo", "BGA", "CoA"], world=world(), stubs={"sub_admin": True})
add("seat", "k-bgceo-sub", ["seat-sub-bgceo"], uid=12, args=["bgceo", "BGA"], world=world(), stubs={"sub_admin": True})
add("seat", "k-bgceo-access", ["seat-bgceo-access"], uid=12, args=["bgceo", "BGB"], world=world(), stubs={"access_bg": False})
add("seat", "k-bgceo-ok", ["seat-bgceo-ok"], uid=12, args=["bgceo", "BGA"], world=world())
add("seat", "k-buceo-outside", ["seat-unit-access"], uid=12, args=["buceo", "BGB", "CoC"], world=world(), stubs={"access": False})

if __name__ == "__main__":
    ids = [c["id"] for c in CASES]
    assert len(ids) == len(set(ids)), "duplicate ids"
    with open(os.path.join(HERE, "cases-yearend-2.json"), "w") as f:
        json.dump({"comment": "Synthetic worlds for yearend_2.py; every case tagged with the guard it pins.", "cases": CASES}, f,
                  indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote %d cases" % len(CASES))
