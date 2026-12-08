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

if __name__ == "__main__":
    ids = [c["id"] for c in CASES]
    assert len(ids) == len(set(ids)), "duplicate ids"
    with open(os.path.join(HERE, "cases-yearend-2c.json"), "w") as f:
        json.dump({"comment": "Synthetic worlds for yearend_2c.py; every case tagged with the guard it pins.", "cases": CASES}, f,
                  indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote %d cases" % len(CASES))
