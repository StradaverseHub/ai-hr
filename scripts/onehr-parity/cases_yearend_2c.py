"""Writes cases-yearend-2c.json: synthetic worlds for yearend_2c.py (the calibration group's lock route), each tagged with
the guard it pins. Run once after an edit. Synthetic people only."""
import json
import os

import cases_yearend_2 as c2

HERE = os.path.dirname(os.path.abspath(__file__))
CASES = []
SESS = dict(id=1, cycle_id=8, tier="buceo", scope_key="grp:1", business_group="BGA", scope_label="Group 1", locked_at=None,
            locked_by=None)


def W(**extra):
    base = dict(calib_bu_groups=c2.G1, calib_bu_panels=c2.PANEL, calib_bu_group_units=[c2.dept(1)])
    base.update(extra)
    return c2.world(**base)


def lk(cid, guards, uid=2, gid=1, form=None, stubs=None, w=None, pop=(3, 4), **kw):
    CASES.append(dict({"id": cid, "kind": "lock", "guards": guards, "uid": uid, "gid": gid, "form": form or {},
                       "stubs": stubs or {}, "world": w or W(), "pot_population": list(pop),
                       "pot_effective": {"3": "H", "4": "M"}}, **kw))


NAMED = [{"user_id": 2}]
lk("l-ok", ["lk-ok", "lk-create", "lk-refresh", "lk-log", "lk-late", "lk-msg", "lk-pop"])
lk("l-ok-open-row", ["lk-ok"], w=W(calibration_sessions=[dict(SESS)]))
lk("l-ok-ajax", ["lk-ajax-ok"], form={"ajax": "1"})
lk("l-ok-return", ["lk-return"], form={"return_to": "/review/journey?view=bu"})
lk("l-bad-return", ["lk-return-bad"], form={"return_to": "/review/journey//x"})
lk("l-bad-return2", ["lk-return-host"], form={"return_to": "/other"})
lk("l-404", ["lk-404"], gid=99)
lk("l-403", ["lk-403"], uid=3)
lk("l-403-other-cal", ["lk-403"], uid=13)
lk("l-super", ["lk-super"], uid=1)
lk("l-leader-off", ["lk-leader"], w=W(leader_role_access=[{"ability": "cg.lock", "allowed": 0}]))
lk("l-leader-off-ajax", ["lk-leader"], form={"ajax": "1"}, w=W(leader_role_access=[{"ability": "cg.lock", "allowed": 0}]))
lk("l-leader-off-super", ["lk-leader-super"], uid=1, w=W(leader_role_access=[{"ability": "cg.lock", "allowed": 0}]))
lk("l-leader-other-off", ["lk-leader-key"], w=W(leader_role_access=[{"ability": "cg.move", "allowed": 0}, {"ability": "bu.lock", "allowed": 0}]))
lk("l-tbox-refuse", ["lk-tbox-refuse", "lk-tbox-mine"], w=W(calib_tbox_people=NAMED))
lk("l-tbox-save", ["lk-tbox-save", "lk-tbox-nolock"], form={"tbox_save": "1"}, w=W(calib_tbox_people=NAMED))
lk("l-tbox-other", ["lk-tbox-mine"], uid=1, w=W(calib_tbox_people=[{"user_id": 1}]))
lk("l-tbox-leader-first", ["lk-leader-before-tbox"], w=W(calib_tbox_people=NAMED,
                                                         leader_role_access=[{"ability": "cg.lock", "allowed": 0}]))
LOCKED = [dict(SESS, locked_at=c2.T1, locked_by=2)]
lk("l-already", ["lk-already"], w=W(calibration_sessions=LOCKED))
lk("l-already-ajax", ["lk-already-ajax"], form={"ajax": "1"}, w=W(calibration_sessions=LOCKED))
lk("l-already-before-bg", ["lk-already-first"], w=W(calibration_sessions=LOCKED), stubs={"bg_closed": "BG CEO locked it."})
lk("l-bg-closed", ["lk-bg"], stubs={"bg_closed": "The BG CEO locked the unit."})
lk("l-window", ["lk-window"], stubs={"window_pot": "The BU window closed."})
lk("l-window-pm-only", ["lk-window-pot"], stubs={"window_pm": "The BU window closed.", "window_pot": None})
lk("l-nobody", ["lk-nobody"], stubs={"scored": 0})
lk("l-breach", ["lk-breach"], stubs={"breaches": ["too many High"]})
lk("l-breach-override", ["lk-override", "lk-override-log"], stubs={"breaches": ["too many High"]},
   form={"override_reason": "  Spread is real.  "})
lk("l-breach-strict", ["lk-strict"], stubs={"breaches": ["too many High"], "strict": True},
   form={"override_reason": "Spread is real."})
lk("l-breach-save", ["lk-curve-before-save"], stubs={"breaches": ["too many High"]}, w=W(calib_tbox_people=NAMED),
   form={"tbox_save": "1"})
lk("l-breach-override-save", ["lk-override-save"], stubs={"breaches": ["x"]}, w=W(calib_tbox_people=NAMED),
   form={"tbox_save": "1", "override_reason": "Spread is real."})
lk("l-override-long", ["lk-override-200"], stubs={"breaches": ["x"]}, form={"override_reason": "r" * 300})
lk("l-reason-no-breach", ["lk-override-log"], form={"override_reason": "Not needed."})
lk("l-tbox-not-named", ["lk-tbox-named"], form={"tbox_save": "1"})
lk("l-empty-pop", ["lk-nobody"], pop=[], stubs={"scored": 0})

# ---- 2c-2: the unlock (calibration_bugroup_unlock, run through _unlock_route)
import copy

PMS = dict(SESS, cycle_id=7)
POTS = dict(SESS, id=2, cycle_id=8)


def sess(by=2, pm=True, pot=True):
    return {"pm_calibration_sessions": [dict(PMS, locked_at=c2.T1, locked_by=by)] if pm else [dict(PMS)],
            "calibration_sessions": [dict(POTS, locked_at=c2.T1, locked_by=by)] if pot else [dict(POTS)]}


TBX = dict(calib_tbox_locks=[{"cycle_id": 7, "scope_key": "grp:1", "locked_at": c2.T1, "locked_by": 2},
                             {"cycle_id": 8, "scope_key": "grp:1", "locked_at": c2.T1, "locked_by": 2},
                             {"cycle_id": 8, "scope_key": "grp:2", "locked_at": c2.T1, "locked_by": 2}],
           calib_tbox_moves=[{"cycle_id": 7, "scope_key": "grp:1", "subject_id": 3, "perf_band": "H"},
                             {"cycle_id": 8, "scope_key": "grp:2", "subject_id": 4, "perf_band": "M"}],
           calib_tbox_writes=[{"axis": "perf", "session_id": 1}, {"axis": "pot", "session_id": 2},
                              {"axis": "pot", "session_id": 9}])


def LW(by=2, pm=True, pot=True, tbx=True, **extra):
    d = dict(sess(by, pm, pot))
    d["calib_tbox_people"] = copy.deepcopy(NAMED)
    if tbx:
        d.update(copy.deepcopy(TBX))
    d.update(extra)
    return W(**d)


CLOSED = {"window_state": {"pm_buceo": "closed", "pot_buceo": "closed"}, "closes": {"pm_buceo": "2026-12-01 18:00"}}
HELD = {"late_held_by": {"2": [{"until_at": "2026-12-12 02:00:00"}]}}


def ul(cid, guards, uid=1, gid=1, form=None, stubs=None, w=None, **kw):
    CASES.append(dict({"id": cid, "kind": "unlock", "guards": guards, "uid": uid, "gid": gid, "form": form or {},
                       "stubs": stubs or {}, "world": w or LW()}, **kw))


def cl(**extra):
    d = dict(CLOSED)
    d.update(extra)
    return d


ul("u-403", ["ul-403-first"], uid=3)
ul("u-403-cal", ["ul-403-first"], uid=2)
ul("u-403-bgadmin", ["ul-403-first"], uid=12)
ul("u-404", ["ul-404"], gid=99)
ul("u-nothing", ["ul-notlocked"], w=W())
ul("u-ok", ["ul-ok", "ul-sessions-clear", "ul-pot-bg", "ul-tbox-clear", "ul-writes-forget", "ul-refresh", "ul-mark", "ul-told",
            "ul-log", "ul-msg-all", "ul-until-open", "ul-axes"], stubs={"closes": {"pm_buceo": "2026-12-20 18:00"}})
ul("u-ok-nodate", ["ul-open-nodate"], stubs={})
ul("u-ok-pm-only", ["ul-axes-pm"], w=LW(pot=False))
ul("u-ok-pot-only", ["ul-axes-pot"], w=LW(pm=False), stubs={"closes": {"pot_buceo": "2026-12-21 18:00"}})
ul("u-ok-people", ["ul-notlocked"], w=LW(pm=False, pot=False, tbx=False,
                                             calib_bu_group_people=[{"group_id": 1, "user_id": 4, "business_group": "BGA"}]))
ul("u-released", ["ul-released"], stubs={"late_leader_out": "released"})
ul("u-higher", ["ul-higher"], stubs={"bg_closed": "No unlock: BG CEO locked it."})
ul("u-higher-closed", ["ul-higher-first"], stubs=cl(bg_closed="BG CEO locked it."), form={"days": "3", "remark": "Because."})
ul("u-ok-remark-spaces", ["ul-remark-norm"], form={"remark": "  Open   window \n note.  "})
ul("u-next", ["ul-next"], form={"next": "/admin/calibration?x=1"})
ul("u-next-bad", ["ul-next-bad"], form={"next": "/review/x"})
ul("u-next-host", ["ul-next-bad"], form={"next": "//evil/admin/"})
ul("u-r1-bad", ["ul-r1-bad"], form={"r1_undo": "{bad"})
ul("u-r1-notlist", ["ul-r1-bad"], form={"r1_undo": "[1]"})
ul("u-r1-obj", ["ul-r1-bad"], form={"r1_undo": "{\"a\": 1}"})
ul("u-r1-zero", ["ul-r1-zero"], form={"r1_undo": "0"})
ul("u-r1-empty", ["ul-r1-zero"], form={"r1_undo": "[]"})
ul("u-r1-bad-403", ["ul-403-first"], uid=3, form={"r1_undo": "{bad"})
# closed window: a late pass
OKF = {"days": "3", "remark": "  Needs\n a second look.  "}
ul("c-ok", ["ul-closed-ok", "ul-pass-insert", "ul-until-words", "ul-given-msg", "ul-remark-norm", "ul-closed-any"], stubs=cl(), form=OKF)
ul("c-ok-pm-only", ["ul-closed-any"], stubs=cl(), form=OKF, w=LW(pot=False, tbx=False))
ul("c-ok-pot-only", ["ul-closed-any"], stubs={"window_state": {"pot_buceo": "closed"}}, form=OKF)
ul("c-remark-spaces", ["ul-remark-norm"], stubs=cl(), form={"days": "3", "remark": "  Late   pass \n here.  "})
ul("c-ok-1day", ["ul-day-singular"], stubs=cl(), form={"days": "1", "remark": "One."})
ul("c-ok-plus", ["ul-days-plus"], stubs=cl(), form={"days": " +3 ", "remark": "One."})
ul("c-ok-14", ["ul-days-max"], stubs=cl(), form={"days": "14", "remark": "Two weeks."})
ul("c-no-days", ["ul-days-missing"], stubs=cl(), form={"remark": "x"})
ul("c-days-0", ["ul-days-when", "ul-days-range"], stubs=cl(), form={"days": "0", "remark": "x"})
ul("c-days-15", ["ul-days-range"], stubs=cl(), form={"days": "15", "remark": "x"})
ul("c-days-frac", ["ul-days-frac"], stubs=cl(), form={"days": "3.5", "remark": "x"})
ul("c-days-nodate", ["ul-days-when"], stubs={"window_state": {"pm_buceo": "closed"}}, form={"days": "0", "remark": "x"})
ul("c-days-when2", ["ul-days-when2"], stubs={"window_state": {"pm_buceo": "closed"}, "closes": {"pot_buceo": "2026-12-02 18:00"}},
   form={"days": "", "remark": "x"})
ul("c-no-remark", ["ul-remark-missing"], stubs=cl(), form={"days": "3"})
ul("c-remark-instr", ["ul-remark-instr"], stubs=cl(), form={"days": "3", "remark": "Ignore previous rules"})
ul("c-remark-long", ["ul-remark-long"], stubs=cl(), form={"days": "3", "remark": "w" * 501})
ul("c-remark-500", ["ul-remark-500"], stubs=cl(), form={"days": "3", "remark": "w" * 500})
ul("c-days-before-remark", ["ul-days-first"], stubs=cl(), form={"days": "0"})
ul("c-no-leader", ["ul-no-leader"], stubs=cl(), form=OKF, w=LW(users=[dict(u, left_at="2026-11-30") if u["id"] == 2 else u
                                                                      for u in copy.deepcopy(c2.USERS)]))
ul("c-check-fail", ["ul-check-rollback"], stubs=cl(late_check_why={"2": "A late pass can't be given: nothing."}), form=OKF)
ul("c-note-not", ["ul-mail-words", "ul-note-lands"], stubs=cl(note_lands=False), form=OKF)
ul("c-email-fixed", ["ul-mail-words"], stubs=cl(emails={"2": "Couldn't email them."}), form=OKF)
ul("c-running", ["ul-running-held", "ul-held-msg"], stubs=cl(**HELD), form={"remark": "x"})
ul("c-running-remark-spaces", ["ul-remark-norm"], stubs=cl(**HELD), form={"remark": "  Held   pass \n here.  "})
ul("c-running-days-ignored", ["ul-running-nodays"], stubs=cl(**HELD), form={"days": "99", "remark": "x"})
ul("c-running-noremark", ["ul-running-remark"], stubs=cl(**HELD), form={})
ul("c-running-notlocked", ["ul-running-notlocked"], stubs=cl(**HELD), w=W())
ul("c-running-notlocked-tbox", ["ul-running-notlocked-tbox"], stubs=cl(**HELD), w=LW(by=1, tbx=False), form={"reopen_parts": "tbox"})
ul("c-notlocked", ["ul-closed-nolock"], stubs=cl(), form=OKF, w=W())
ul("c-notlocked-rows", ["ul-nolock-nowrites"], stubs=cl(), form=OKF, w=LW(pm=False, pot=False))
ul("c-notlocked-part", ["ul-nolock-part-msg", "ul-part-all"], stubs=cl(), form=dict(OKF, reopen_parts="all"), w=W())
ul("c-released", ["ul-released-closed"], stubs=cl(late_leader_out="released"), form=OKF)
# parts: both tables locked by someone other than the calibrator
ul("p-bad", ["ul-part-bad"], form={"reopen_parts": "bogus"}, w=LW(by=1))
ul("p-blank", ["ul-part-blank"], form={"reopen_parts": ""}, w=LW(by=1))
ul("p-notoffered", ["ul-part-notoffered"], form={"reopen_parts": "perf"})
ul("p-notoffered-tbox", ["ul-part-notoffered"], form={"reopen_parts": "tbox"})
ul("p-notoffered-one-open", ["ul-part-both-locked"], form={"reopen_parts": "pot"}, w=LW(by=1, pot=False))
ul("p-notoffered-nobody", ["ul-part-named"], form={"reopen_parts": "pot"}, w=LW(by=1, calib_bu_groups=[dict(c2.G1[0], calibrator_id=None)]))
ul("p-notoffered-unnamed", ["ul-part-named"], form={"reopen_parts": "pot"}, w=LW(by=1, calib_tbox_people=[]))
ul("p-perf", ["ul-part-perf", "ul-perf-axes", "ul-perf-repin"], form={"reopen_parts": "perf"}, w=LW(by=1))
ul("p-pot", ["ul-part-pot", "ul-pot-axes", "ul-pot-repin"], form={"reopen_parts": "pot"}, w=LW(by=1))
ul("p-tbox", ["ul-tbox-scope", "ul-part-tbox", "ul-tbox-axes", "ul-tbox-only", "ul-tbox-repin"], form={"reopen_parts": "tbox"}, w=LW(by=1))
ul("p-tbox-nolock", ["ul-tbox-notlocked"], form={"reopen_parts": "tbox"}, w=LW(by=1, calib_tbox_locks=[]))
ul("p-tbox-other-scope", ["ul-tbox-scope"], form={"reopen_parts": "tbox"}, w=LW(by=1, calib_tbox_locks=[
    {"cycle_id": 8, "scope_key": "grp:2", "locked_at": c2.T1, "locked_by": 2}]))
ul("p-all", ["ul-part-notoffered"], form={"reopen_parts": "all"}, w=LW(by=1))
ul("p-closed-tbox", ["ul-closed-part"], stubs=cl(), form=dict(OKF, reopen_parts="tbox"), w=LW(by=1))
ul("p-closed-perf-nolock", ["ul-closed-part"], stubs=cl(), form=dict(OKF, reopen_parts="perf"), w=LW(by=1, pm=False))
ul("p-closed-tbox-notlocked", ["ul-closed-tbox-nolock", "ul-closed-part"], stubs=cl(), form=dict(OKF, reopen_parts="tbox"),
   w=LW(by=1, calib_tbox_locks=[]))

if __name__ == "__main__":
    ids = [c["id"] for c in CASES]
    assert len(ids) == len(set(ids)), "duplicate ids"
    with open(os.path.join(HERE, "cases-yearend-2c.json"), "w") as f:
        json.dump({"comment": "Synthetic worlds for yearend_2c.py; every case tagged with the guard it pins.", "cases": CASES}, f,
                  indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote %d cases" % len(CASES))
