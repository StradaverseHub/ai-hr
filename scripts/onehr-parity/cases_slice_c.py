"""Writes cases-slice-c.json: synthetic worlds for slice_c.py, each tagged with the guard it pins. Run once after an edit."""
import copy
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
T1, T2, T3, T4, T5, T6 = ("2026-11-20 10:00:00", "2026-11-21 09:00:00", "2026-11-22 08:00:00", "2026-11-23 07:00:00",
                          "2026-11-24 06:00:00", "2026-11-25 05:00:00")
BASE = {"users": [{"id": 1, "business_group": "BGA", "company": "CoA", "hod_id": 2, "bu_key": "BGA|CoA"},
                  {"id": 2, "business_group": "BGA", "company": "CoA", "hod_id": None, "bu_key": "BGA|CoA", "hod_role": 1}],
        "cycles": [{"id": 1, "half": 2}], "lm_overall": [{"subject_id": 1, "label": "EE"}],
        "pot360": [{"subject_id": 1, "band": "High", "score_valid": 1}]}
CASES = []


def case(cid, guards, chair=False, skip=None, **tables):
    w = copy.deepcopy(BASE)
    for t, rows in tables.items():
        if t.startswith("set_"):
            w[t[4:]] = rows
        else:
            w.setdefault(t, []).extend(rows)
    c = {"id": cid, "guards": guards, "world": w}
    if chair:
        c["chair"] = True
    if skip:
        c["skip"] = skip
    CASES.append(c)


def ses(i, tier, key, at, pot=False):
    return {("calibration_sessions" if pot else "pm_calibration_sessions"): [
        {"id": i, "cycle_id": 1, "tier": tier, "scope_key": key, "locked_at": at, "locked_by": 9}]}


def adj(i, band, pot=False):
    return {("calibration_adjustments" if pot else "pm_calibration_adjustments"): [
        {"session_id": i, "subject_id": 1, "adjusted_band": band, "justification": "j", "adjusted_by": 9,
         "adjusted_at": "2026-11-20", "pinned": None}]}


def pin(band, locks, axis="pm"):
    return {"late_band_pins": [{"cycle_id": 1, "subject_id": 1, "axis": axis, "band": band, "locks": locks}]}


def m(*parts):
    out = {}
    for p in parts:
        for k, v in p.items():
            out.setdefault(k, []).extend(v)
    return out


# ---- the late-pin "still holds" check -----------------------------------------------------------------------------
case("c-late-holds", ["late-holds", "same-lock"], **m(ses(1, "hod", "2", T1), pin("ME", json.dumps({"hod": T1}))))
case("c-late-relocked", ["late-holds", "same-lock"], **m(ses(1, "hod", "2", T2), pin("ME", json.dumps({"hod": T1}))))
case("c-late-reset", ["late-holds"], **m(ses(1, "hod", "2", None), pin("ME", json.dumps({"hod": T1}))))
case("c-late-no-record", ["no-record"], **m(ses(1, "hod", "2", T2), pin("ME", None)))
case("c-late-bad-json", ["no-record"], **m(ses(1, "hod", "2", T2), pin("ME", "x{")))
case("c-late-empty", ["empty-pin"], **m(ses(1, "hod", "2", T1), pin("", json.dumps({"hod": T1}))))
case("c-late-any", ["any-lock"], **m(ses(1, "hod", "2", T1), ses(2, "buceo", "BGA|CoA", T2),
                                     pin("ME", json.dumps({"hod": T1, "buceo": T3}))))
case("c-late-other-tier", ["same-tier"], **m(ses(1, "hod", "2", T1), pin("ME", json.dumps({"buceo": T1}))))
case("c-late-bu-lock", ["bu-lock-at"], **m(ses(1, "bgceo", "BGA", None),
                                           {"talent_box_bu_locks": [{"period_id": 1, "business_group": "BGA", "company": "CoA", "locked_at": T3, "locked_by": 9}]},
                                           pin("ME", json.dumps({"bgceo": T3}))))
case("c-late-bu-lock-other", ["bu-lock-at"], **m(ses(1, "bgceo", "BGA", None),
                                                 {"talent_box_bu_locks": [{"period_id": 1, "business_group": "BGA", "company": "CoB", "locked_at": T3, "locked_by": 9}]},
                                                 pin("ME", json.dumps({"bgceo": T3}))))
case("c-late-group-lock", ["group-lock-at"], **m(ses(1, "group", "7", None),
                                                 {"pm_calibration_group_members": [{"subject_id": 1, "group_id": 7}],
                                                  "pm_group_locks": [{"cycle_id": 1, "group_id": 7, "subject_id": 1, "locked_at": T4, "locked_by": 9}]},
                                                 pin("ME", json.dumps({"group": T4}))))
case("c-late-panel", ["panel-at"], set_users=[dict(BASE["users"][0], bu_shared=1), BASE["users"][1]],
     **m({"bu_panel": [{"subject_id": 1, "axis": "pm", "band": "BE", "note": "w", "locked_at": T5, "locked_by": 9}]},
         pin("ME", json.dumps({"buceo": T5}))))
case("c-late-super", ["super-at"], **m(ses(1, "super", "*", None), adj(1, "OU"), pin("ME", json.dumps({"super": ""}))))
case("c-late-chair-on", ["chair-at", "chair-flag"], chair=True,
     **m({"chair_locks": [{"cycle_id": 1, "subject_id": 1, "axis": "pm", "band": "OU", "locked_at": T6}]},
         pin("ME", json.dumps({"chair": T6}))))
case("c-late-chair-off", ["chair-flag"],
     **m({"chair_locks": [{"cycle_id": 1, "subject_id": 1, "axis": "pm", "band": "OU", "locked_at": T6}]},
         pin("ME", json.dumps({"chair": T6}))))
case("c-late-pot", ["late-holds", "pot-axis"], **m(ses(1, "hod", "2", T1, pot=True), pin("Mid", json.dumps({"hod": T1}), "pot")))
case("c-late-pot-gone", ["late-holds", "pot-axis"], **m(ses(1, "hod", "2", T2, pot=True), pin("Mid", json.dumps({"hod": T1}), "pot")))

# ---- the 360 side of the potential result ---------------------------------------------------------------------------
case("c-pot-raw", ["pot-raw"])
case("c-pot-invalid", ["pot-places"], set_pot360=[{"subject_id": 1, "band": "High", "score_valid": 0}])
case("c-pot-none", ["pot-places"], set_pot360=[])
case("c-pot-invalid-hod", ["pot-places", "pot-valid"], set_pot360=[{"subject_id": 1, "band": "High", "score_valid": 0}],
     **m(ses(1, "hod", "2", T1, pot=True), adj(1, "Mid", pot=True)))
case("c-pot-bgceo", ["pot-final"], **m(ses(1, "bgceo", "BGA", T1, pot=True), adj(1, "Low", pot=True)))
case("c-pot-unlocked", ["pot-lock"], **m(ses(1, "hod", "2", None, pot=True), adj(1, "Low", pot=True)))
case("c-pot-no-row", ["pot-lock", "pot-raw"], **m(ses(1, "hod", "2", T1, pot=True)))
case("c-pot-super", ["pot-super"], **m(ses(1, "super", "*", None, pot=True), adj(1, "Low", pot=True),
                                       ses(2, "bgceo", "BGA", T1, pot=True), adj(2, "Mid", pot=True)))
case("c-pot-super-empty", ["pot-super"], **m(ses(1, "super", "*", None, pot=True), ses(2, "hod", "2", T1, pot=True), adj(2, "Mid", pot=True)))
case("c-pot-no-potential", ["no-potential"], set_cycles=[{"id": 1, "half": 2, "no_potential": 1}],
     **m(ses(1, "bgceo", "BGA", T1, pot=True), adj(1, "Low", pot=True)))
case("c-pot-mid-hod", ["pot-mid-year"], set_cycles=[{"id": 1, "half": 1}], **m(ses(1, "hod", "2", T1, pot=True), adj(1, "Low", pot=True)))
case("c-pot-mid-norole", ["pot-mid-year", "pot-raw"], set_cycles=[{"id": 1, "half": 1}],
     set_users=[BASE["users"][0], dict(BASE["users"][1], hod_role=0)])
case("c-pot-mid-invalid-hod", ["pot-valid"], set_cycles=[{"id": 1, "half": 1}],
     set_pot360=[{"subject_id": 1, "band": "High", "score_valid": 0}], **m(ses(1, "hod", "2", T1, pot=True), adj(1, "Mid", pot=True)))
case("c-pot-mid-role", ["pot-mid-year"], set_cycles=[{"id": 1, "half": 1}])
case("c-pot-mid-bgceo", ["pot-mid-year"], set_cycles=[{"id": 1, "half": 1}], **m(ses(1, "bgceo", "BGA", T1, pot=True), adj(1, "Low", pot=True)))
case("c-pot-blend", ["pot-blend"], **m(ses(1, "group", "7", T1, pot=True), adj(1, "Low", pot=True),
                                       {"pm_calibration_group_members": [{"subject_id": 1, "group_id": 7}], "calib_groups": [{"id": 7, "mode": "blend"}]}))
case("c-pot-group", ["pot-group"], **m(ses(1, "group", "7", T1, pot=True), adj(1, "Low", pot=True),
                                       {"pm_calibration_group_members": [{"subject_id": 1, "group_id": 7}]}))
case("c-pot-group-person", ["pot-group-lock"], **m(ses(1, "group", "7", None, pot=True), adj(1, "Low", pot=True),
                                                   {"pm_calibration_group_members": [{"subject_id": 1, "group_id": 7}],
                                                    "pot_group_locks": [{"cycle_id": 1, "group_id": 7, "subject_id": 1, "locked_at": T4, "locked_by": 9}],
                                                    "pm_group_locks": [{"cycle_id": 1, "group_id": 7, "subject_id": 1, "locked_at": T4, "locked_by": 9}]}))
case("c-pot-group-pm-lock-only", ["pot-group-lock"], **m(ses(1, "group", "7", None, pot=True), adj(1, "Low", pot=True),
                                                         {"pm_calibration_group_members": [{"subject_id": 1, "group_id": 7}],
                                                          "pm_group_locks": [{"cycle_id": 1, "group_id": 7, "subject_id": 1, "locked_at": T4, "locked_by": 9}]}))
case("c-pot-bu-lock", ["pot-bu-lock"], **m(ses(1, "bgceo", "BGA", None, pot=True), adj(1, "Low", pot=True),
                                           {"talent_box_bu_locks": [{"cycle_id": 1, "period_id": 9, "business_group": "BGA", "company": "CoA", "locked_at": T3, "locked_by": 9}]}))
case("c-pot-bu-lock-period", ["pot-bu-lock"], **m(ses(1, "bgceo", "BGA", None, pot=True), adj(1, "Low", pot=True),
                                                  {"talent_box_bu_locks": [{"cycle_id": 9, "period_id": 1, "business_group": "BGA", "company": "CoA", "locked_at": T3, "locked_by": 9}]}))
case("c-pot-panel", ["pot-panel"], set_users=[dict(BASE["users"][0], bu_shared=1), BASE["users"][1]],
     **m({"bu_panel": [{"subject_id": 1, "axis": "pot", "band": "Low", "note": "w", "locked_at": T5, "locked_by": 9}]}))
case("c-pot-pin", ["pot-pin"], result_pins=[{"cycle_id": 1, "subject_id": 1, "kind": "pot", "band": "Mid", "stage": "Final", "detail": "{\"score_valid\": false}"}],
     **m(ses(1, "bgceo", "BGA", T1, pot=True), adj(1, "Low", pot=True)))
case("c-pot-order", ["pot-order"], **m(ses(1, "hod", "2", T1, pot=True), adj(1, "Low", pot=True),
                                       ses(2, "buceo", "BGA|CoA", T1, pot=True), adj(2, "Mid", pot=True)))

# ---- the Executive Chairman tier (dark on production) ---------------------------------------------------------------
CH = {"chair_locks": [{"cycle_id": 1, "subject_id": 1, "axis": "pm", "band": "OU", "locked_at": T6},
                      {"cycle_id": 1, "subject_id": 1, "axis": "pot", "band": "Low", "locked_at": T6}]}
case("c-chair-on", ["chair-flag", "chair-final"], chair=True, **CH)
case("c-chair-off", ["chair-flag"], **CH)
case("c-chair-skip-hod", ["chair-skip"], chair=True, skip=["hod"], **CH)
case("c-chair-skip-super", ["chair-skip"], chair=True, skip=["super"], **CH)
case("c-chair-mid", ["chair-mid"], chair=True, set_cycles=[{"id": 1, "half": 1}], **CH)
case("c-late-chair-mid", ["chair-mid"], chair=True, set_cycles=[{"id": 1, "half": 1}],
     **m({"chair_locks": [{"cycle_id": 1, "subject_id": 1, "axis": "pm", "band": "OU", "locked_at": T6}]},
         pin("ME", json.dumps({"chair": T6}))))
case("c-chair-super", ["chair-order"], chair=True, **m(CH, ses(1, "super", "*", None), adj(1, "BE"),
                                                      ses(2, "super", "*", None, pot=True), adj(2, "Mid", pot=True)))
case("c-chair-over-group", ["chair-order"], chair=True, **m(CH, ses(1, "bgceo", "BGA", T1), adj(1, "ME")))
case("c-chair-other-cycle", ["chair-cycle"], chair=True,
     chair_locks=[{"cycle_id": 2, "subject_id": 1, "axis": "pm", "band": "OU", "locked_at": T6}])

json.dump({"comment": "Synthetic worlds for slice_c.py (written by cases_slice_c.py). No real names or IDs.",
           "cases": CASES}, open(os.path.join(HERE, "cases-slice-c.json"), "w"), indent=1)
print(len(CASES), "cases")
