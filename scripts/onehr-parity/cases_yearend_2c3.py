"""Writes cases-yearend-2c3.json: synthetic worlds for yearend_2c3.py (the calibration resolver for the Group Chief group and
the BU calibration group, and the Group Chief lock-people route), each tagged with the guard it pins. Run once after an edit.
Synthetic people only."""
import json
import os

import cases_yearend_2 as c2
import cases_yearend_2c as c2c

HERE = os.path.dirname(os.path.abspath(__file__))
CASES = []
GV, GL, GM = "gc.view", "gc.lock", "gc.move"


def off(*abilities):
    return [{"ability": a, "allowed": 0} for a in abilities]


def gw(**extra):
    """The Group Chief group 5 (calibrator 7): members 3, 8, 9, 7 plus 2, 4, 5, 10; group 6 has nobody."""
    members = [{"group_id": 5, "subject_id": i} for i in (3, 8, 9, 7, 2, 4, 5, 10)]
    groups = c2.GC + [{"id": 6, "name": "Empty group", "calibrator_id": 7, "created_by": 1}]
    base = dict(pm_calibration_groups=groups, pm_calibration_group_members=members)
    base.update(extra)
    return c2.world(**base)


def bw(people=(3, 4), rows=None, **extra):
    """The BU calibration group 1 (calibrator 2, CoA / BGA) with its named people."""
    rows = rows or [{"group_id": 1, "user_id": i, "business_group": "BGA"} for i in people]
    return c2c.W(calib_bu_group_people=rows, **extra)


def rs(cid, guards, kw, tier="group", uid=7, method="GET", endpoint="pm_calibration_group_view", w=None, stubs=None,
       overalls=None):
    CASES.append({"id": cid, "kind": "resolve", "guards": guards, "uid": uid, "tier": tier, "kw": kw, "method": method,
                  "endpoint": endpoint, "world": w or gw(), "stubs": stubs or {}, "overalls": overalls or {}})


G5 = {"group_id": 5}
G6 = {"group_id": 6}
B1 = {"bg": "BGA", "company": "CoA", "grp": 1}
SESS = dict(id=1, cycle_id=7, tier="group", scope_key="5", business_group="CHGB", scope_label="Finance across BGs",
            locked_at=None, locked_by=None)
OV = {"3": "ME", "8": "AE", "9": "ME", "7": "ME"}
LOCK = "pm_calibration_group_lock"
LP = "pm_calibration_group_lock_people"

# the Group Chief group
rs("g-ok", ["rs-pop", "rs-label", "rs-key", "rs-bg", "rs-where", "rs-actor", "rs-overalls", "rs-view-ok"], G5, overalls=OV)
rs("g-session", ["rs-session"], G5, w=gw(pm_calibration_sessions=[dict(SESS)]))
rs("g-session-other-scope", ["rs-session-key"], G5, w=gw(pm_calibration_sessions=[dict(SESS, scope_key="6")]))
rs("g-session-other-tier", ["rs-session-tier"], G5, w=gw(pm_calibration_sessions=[dict(SESS, tier="buceo")]))
rs("g-session-other-cycle", ["rs-session-cycle"], G5, w=gw(pm_calibration_sessions=[dict(SESS, cycle_id=8)]))
rs("g-other-403", ["rs-group-403"], G5, uid=3)
rs("g-other-calibrator-403", ["rs-group-403"], G5, uid=2)
rs("g-super", ["rs-group-super"], G5, uid=1)
rs("g-404", ["rs-group-404"], {"group_id": 99})
rs("g-no-period", ["rs-period"], G5, stubs={"no_period": True})
rs("g-view-off", ["rs-view"], G5, w=gw(leader_role_access=off(GV)))
rs("g-view-off-admin", ["rs-leader-admin"], G5, uid=1, w=gw(leader_role_access=off(GV, GL, GM)))
rs("g-view-off-other-on", ["rs-view-key"], G5, w=gw(leader_role_access=off(GL, GM, "bu.view", "cg.view")))
rs("g-post-lock-off", ["rs-post-kind", "rs-kind-lock-people"], G5, method="POST", endpoint=LP, w=gw(leader_role_access=off(GL)))
rs("g-post-lock-off-lock", ["rs-kind-lock"], G5, method="POST", endpoint=LOCK, w=gw(leader_role_access=off(GL)))
rs("g-get-lock-off", ["rs-post-only"], G5, endpoint=LP, w=gw(leader_role_access=off(GL, GM)))
rs("g-post-chat-lock-off", ["rs-chat-skip"], G5, method="POST", endpoint="pm_calibration_chat_lock",
   w=gw(leader_role_access=off(GL, GM)))
rs("g-post-other-endpoint", ["rs-classic-prefix"], G5, method="POST", endpoint="some_other_route",
   w=gw(leader_role_access=off(GL, GM)))
rs("g-post-tbox-endpoint", ["rs-classic-prefix"], G5, method="POST", endpoint="talent_box_x",
   w=gw(leader_role_access=off(GM)))
rs("g-post-calibration-endpoint", ["rs-classic-prefix"], G5, method="POST", endpoint="calibration_x",
   w=gw(leader_role_access=off(GM)))
rs("g-post-move-off", ["rs-kind-move"], G5, method="POST", endpoint="pm_calibration_group_move", w=gw(leader_role_access=off(GM)))
rs("g-post-move-lock-off", ["rs-kind-move-key", "rs-kind-lock-key"], G5, method="POST", endpoint="pm_calibration_group_move",
   w=gw(leader_role_access=off(GL)))
rs("g-post-lock-move-off", ["rs-kind-lock-key", "rs-kind-move-key"], G5, method="POST", endpoint=LP, w=gw(leader_role_access=off(GM)))
rs("g-post-view-only-off", ["rs-post-view"], G5, method="POST", endpoint=LP, w=gw(leader_role_access=off(GV)))
rs("g-empty", ["rs-empty"], G6)
rs("g-admin-out", ["rs-admin-out"], G5, w=gw(pm_calibration_group_members=[
    {"group_id": 5, "subject_id": 1}, {"group_id": 5, "subject_id": 8}]))
rs("g-bg-first", ["rs-bg"], G5, w=gw(pm_calibration_group_members=[
    {"group_id": 5, "subject_id": 9}, {"group_id": 5, "subject_id": 3}]))
rs("g-other-group-members", ["rs-where"], G5, w=gw(pm_calibration_group_members=[
    {"group_id": 5, "subject_id": 8}, {"group_id": 6, "subject_id": 3}]))
rs("g-overalls-partial", ["rs-overalls"], G5, overalls={"8": "AE"})

# the BU calibration group
rs("b-ok", ["rb-pop", "rb-label", "rb-key", "rb-grp", "rb-others", "rb-bg", "rb-where", "rb-actor", "rb-overalls"],
   B1, tier="buceo", uid=2, w=bw(), overalls={"3": "ME", "4": "AE"})
rs("b-session", ["rb-session"], B1, tier="buceo", uid=2, w=bw(pm_calibration_sessions=[
    dict(SESS, tier="buceo", scope_key="grp:1", business_group="BGA", scope_label="Group 1")]))
rs("b-session-other-key", ["rb-session-key"], B1, tier="buceo", uid=2, w=bw(pm_calibration_sessions=[
    dict(SESS, tier="buceo", scope_key="CoA", business_group="BGA", scope_label="CoA")]))
rs("b-wrong-unit", ["rb-unit"], dict(B1, company="CoB"), tier="buceo", uid=2, w=bw())
rs("b-wrong-bg", ["rb-bg-match"], dict(B1, bg="BGB"), tier="buceo", uid=2, w=bw())
rs("b-404", ["rb-404"], dict(B1, grp=99), tier="buceo", uid=2, w=bw())
rs("b-not-calibrator", ["rb-403"], B1, tier="buceo", uid=3, w=bw())
rs("b-other-calibrator", ["rb-403"], B1, tier="buceo", uid=13, w=bw())
rs("b-super", ["rb-super"], B1, tier="buceo", uid=1, w=bw())
rs("b-no-period", ["rb-period"], B1, tier="buceo", uid=2, w=bw(), stubs={"no_period": True})
rs("b-view-off", ["rb-view"], B1, tier="buceo", uid=2, w=bw(leader_role_access=off("cg.view")))
rs("b-view-off-bu-only", ["rb-view-scope"], B1, tier="buceo", uid=2, w=bw(leader_role_access=off("bu.view", "bu.lock", "bu.move")))
rs("b-view-off-admin", ["rb-leader-admin"], B1, tier="buceo", uid=1, w=bw(leader_role_access=off("cg.view", "cg.lock")))
rs("b-post-lock-off", ["rb-post-kind"], B1, tier="buceo", uid=2, method="POST", endpoint="calibration_bugroup_lock",
   w=bw(leader_role_access=off("cg.lock")))
rs("b-get-lock-off", ["rb-post-only"], B1, tier="buceo", uid=2, endpoint="calibration_bugroup_lock",
   w=bw(leader_role_access=off("cg.lock")))
rs("b-post-chat-lock-off", ["rb-chat-skip"], B1, tier="buceo", uid=2, method="POST", endpoint="pm_calibration_chat_x",
   w=bw(leader_role_access=off("cg.lock", "cg.move")))
rs("b-empty", ["rb-empty"], B1, tier="buceo", uid=2, w=bw(people=()))
rs("b-people-other-bg", ["rb-where-bg"], B1, tier="buceo", uid=2, w=bw(people=(3, 9)))
rs("b-people-other-group", ["rb-where-group"], B1, tier="buceo", uid=2, w=bw(rows=[
    {"group_id": 1, "user_id": 3, "business_group": "BGA"}, {"group_id": 2, "user_id": 4, "business_group": "BGA"}]))
rs("b-admin-out", ["rb-admin-out"], B1, tier="buceo", uid=2, w=bw(people=(1, 3)))


# the Group Chief lock-people route
def lp(cid, guards, uid=7, gid=5, form=None, headers=None, stubs=None, w=None, overalls=None, incoming=None, pot=None):
    ids = {"3": "ME", "8": "ME", "9": "AE", "7": "ME"}
    CASES.append({"id": cid, "kind": "lockpeople", "guards": guards, "uid": uid, "gid": gid, "form": form or {},
                  "headers": headers or {}, "stubs": stubs or {}, "world": w or gw(),
                  "overalls": overalls if overalls is not None else ids,
                  "incoming": incoming if incoming is not None else ids,
                  "pot_effective": pot if pot is not None else {"3": "Mid", "8": "Mid", "9": "High", "7": "Mid"}})


XHR = {"X-Requested-With": "XMLHttpRequest"}
W = {"window_group": "The Group Chief window is closed."}
lp("p-ok", ["rt-ok", "rt-msg", "rt-back", "rt-window-args", "rt-sid-list"], form={"sid": ["8", "9"]})
lp("p-ok-one", ["rt-sid-list"], form={"sid": "8"})
lp("p-ok-xhr", ["rt-xhr-header", "rt-xhr-ok"], form={"sid": ["8", "9"]}, headers=XHR)
lp("p-ok-ajax1", ["rt-xhr-form"], form={"sid": ["8", "9"], "ajax": "1"})
lp("p-ajax0", ["rt-xhr-form"], form={"sid": ["8", "9"], "ajax": "0"})
lp("p-header-other", ["rt-xhr-header"], form={"sid": ["8"]}, headers={"X-Requested-With": "fetch"})
lp("p-window-form", ["rt-window-form"], form={"sid": ["8", "9"]}, stubs=W)
lp("p-window-xhr", ["rt-window-xhr"], form={"sid": ["8", "9"]}, headers=XHR, stubs=W)
lp("p-window-ajax1", ["rt-xhr-form"], form={"sid": ["8", "9"], "ajax": "1"}, stubs=W)
lp("p-window-first", ["rt-window-first"], form={}, stubs=W)
lp("p-no-sids", ["rt-nosids"])
lp("p-no-sids-xhr", ["rt-nosids-xhr"], headers=XHR)
lp("p-bad-sids", ["rt-sid-digit"], form={"sid": ["x", "-1", "", "8.5"]})
lp("p-mixed-sids", ["rt-sid-digit"], form={"sid": ["x", "8", "-1", "9"]})
lp("p-skipped", ["rt-skipped", "rt-skipped-self"], form={"sid": ["7", "8"]})
lp("p-skipped-xhr", ["rt-skipped-xhr"], form={"sid": ["7", "8"]}, headers=XHR)
lp("p-nobody", ["rt-nobody", "rt-ok"], form={"sid": ["8", "9"]}, overalls={})
lp("p-nobody-xhr", ["rt-nobody-xhr", "rt-xhr-ok"], form={"sid": ["8", "9"]}, headers=XHR, overalls={})
lp("p-skip-five", ["rt-skip5"], form={"sid": ["7", "2", "3", "4", "5", "8", "9", "10"]}, overalls={})
lp("p-dept-bg", ["rt-dept", "rt-dept-bg", "rt-dept-bu-none"], form={"dept": "IT", "dept_bg": "BGB"})
lp("p-dept-bg-a", ["rt-dept-bg", "rt-dept"], form={"dept": "IT", "dept_bg": "BGA"})
lp("p-dept-no-bg", ["rt-dept-bg-default"], form={"dept": "IT"},
   w=gw(users=[dict(u, business_group=None) if u["id"] == 8 else u for u in c2.USERS]))
lp("p-dept-bu", ["rt-dept-bu"], form={"dept": "IT", "dept_bg": "BGB", "dept_bu": "CoC"})
lp("p-dept-bu-other", ["rt-dept-bu"], form={"dept": "IT", "dept_bg": "BGB", "dept_bu": "CoA"})
lp("p-dept-bu-empty", ["rt-dept-bu-empty"], form={"dept": "IT", "dept_bg": "BGB", "dept_bu": ""})
lp("p-dept-strip", ["rt-dept-strip"], form={"dept": " IT ", "dept_bg": "BGB"})
lp("p-dept-person-strip", ["rt-dept-strip"], form={"dept": "IT", "dept_bg": "BGB"},
   w=gw(users=[dict(u, department=" IT ") if u["id"] == 9 else u for u in c2.USERS]))
lp("p-dept-case", ["rt-dept-case"], form={"dept": "it", "dept_bg": "BGB"})
lp("p-dept-over-sid", ["rt-dept-first"], form={"dept": "IT", "dept_bg": "BGB", "sid": ["8"]})
lp("p-dept-empty", ["rt-dept-empty"], form={"dept": "", "sid": ["8"]})
lp("p-dept-only-members", ["rt-dept-pop"], form={"dept": "HR", "dept_bg": "BGA"},
   overalls={"4": "ME", "15": "ME"}, incoming={"4": "ME", "15": "ME"}, pot={"4": "Mid", "15": "Mid"})
lp("p-dept-outsiders-only", ["rt-dept-pop"], form={"dept": "Exec", "dept_bg": "BGA"})
lp("p-dept-own", ["rt-skipped-self"], uid=7, form={"dept": "Finance", "dept_bg": "CHGB"})
lp("p-403", ["rt-403"], uid=3, form={"sid": ["8"]})
lp("p-404", ["rt-404"], gid=99, form={"sid": ["8"]})
lp("p-super", ["rt-super"], uid=1, form={"sid": ["8", "9"]})
lp("p-lock-off", ["rt-lock-gate"], form={"sid": ["8"]}, w=gw(leader_role_access=off(GL)))
lp("p-move-off", ["rt-lock-kind"], form={"sid": ["8"]}, w=gw(leader_role_access=off(GM)))
lp("p-view-off", ["rt-view-gate"], form={"sid": ["8"]}, w=gw(leader_role_access=off(GV)))
lp("p-lock-off-xhr", ["rt-lock-gate"], form={"sid": ["8"]}, headers=XHR, w=gw(leader_role_access=off(GL)))
lp("p-no-period", ["rt-period"], form={"sid": ["8"]}, stubs={"no_period": True})
lp("p-empty-group", ["rt-empty"], gid=6, form={"sid": ["8"]})

if __name__ == "__main__":
    ids = [c["id"] for c in CASES]
    assert len(ids) == len(set(ids)), "duplicate case ids"
    with open(os.path.join(HERE, "cases-yearend-2c3.json"), "w") as f:
        json.dump({"comment": "Generated by cases_yearend_2c3.py; synthetic people only.", "cases": CASES}, f, indent=1,
                  ensure_ascii=False)
        f.write("\n")
    print("wrote %d cases" % len(CASES))
