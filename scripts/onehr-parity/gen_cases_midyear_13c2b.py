#!/usr/bin/env python3
"""Writes cases-midyear-13c2b.json: synthetic worlds only (Person ZZ.., KPI names invented). Inputs, never expectations.

World: cycles 1 (year NULL), 2 (2026), 3 (2027: the Mid-Year flow); users 1 (admin, the `me`), 2-3 and 11-14 of unit CoA (11 and 12 report to 2), 21 of CoB,
31-33 of CoC (33 an admin), 34 left, 35 plain, 36 of CoC with NO business group (the live schema allows it); setups of unit CoA. `direct: true` = a shape the real callers never produce
(labelled, and run with foreign keys OFF). Hooks follow OneHR (chair, redo bucket): see the oracle's shims. Employee IDs resolve through OneHR's REAL `_eid_resolve` over the seeded
`users.employee_id` and `user_employee_ids` (a case seed may carry `linked_ids`).
"""
import copy
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
S = "2000-01-01 00:00:00"
cases = []


def user(i, eid="auto", co="CoA", dept="Sales", jg=15, bg="BG1", **kw):
    e = "ZZ%d" % i if eid == "auto" else eid
    r = {"id": i, "username": "u%d" % i, "full_name": "Person %d" % i, "password_hash": "x", "role": "admin" if i in (1, 33) else "user",
         "employee_id": e, "business_group": bg, "company": co, "department": dept, "job_grade": jg}
    r.update(kw)
    return r


USERS = ([user(1, "ADM"), user(2), user(3)] + [user(i, manager_id=2) if i in (11, 12) else user(i) for i in (11, 12, 13, 14)] + [user(21, co="CoB")]
         + [user(31, co="CoC"), user(32, co="CoC"), user(33, co="CoC"), user(34, co="CoC", left_at="2026-01-01"), user(35, co="CoC"), user(36, co="CoC", bg=None)])
CYCLES = [{"id": 1, "code": "C1", "name": "Cycle One", "created_at": S, "year": None}, {"id": 2, "code": "C2", "name": "Cycle Two", "created_at": S, "year": 2026},
          {"id": 3, "code": "C3", "name": "Cycle Three", "created_at": S, "year": 2027}]
FIG = {"rate1": 1.0, "rate2": 2.0, "rate3": 3.0, "rate4": 4.0, "rate5": 5.0, "threshold": 0.5, "target": 10.0, "multiple": 2, "excellence": 12.0}
MIDF = {"mid_rate1": 11.0, "mid_rate2": 12.0, "mid_rate3": 13.0, "mid_rate4": 14.0, "mid_rate5": 15.0, "mid_threshold": 1.5, "mid_target": 20.0, "mid_multiple": 3,
        "mid_excellence": 22.0}


def bs(i, name, people=("ZZ11", "ZZ12"), cyc=1, co="CoA", **kw):
    r = {"id": i, "cycle_id": cyc, "business_group": "BG1", "company": co, "kpi_name": name, "category": "Cat", "unit": "%", "method": "more",
         "carriers": "holders", "carriers_json": json.dumps({"people": list(people)}), "weight_mode": "one", "weight": 25.0, "updated_at": S}
    r.update(FIG)
    r.update(kw)
    return r


def tg(i, sid, name, w=20.0, cyc=1, **kw):
    r = {"id": i, "cycle_id": cyc, "subject_id": sid, "kpi_name": name, "weightage": w, "method": "more", "unit": "%", "category": "Cat",
         "business_group": "BG1", "company": "CoA", "created_at": S, "updated_at": S}
    r.update(FIG)
    r.update(kw)
    return r


def world(**ov):
    w = {"cycles": copy.deepcopy(CYCLES), "users": copy.deepcopy(USERS), "library": [], "targets": [], "approvers": [], "bu": [], "approvals": [],
         "results": [], "checkins": [], "set_aside": [], "result_releases": [], "leader_releases": [], "drafts": [], "nr": [], "review_chat": [],
         "manager_chat": []}
    for k, v in ov.items():
        w[k] = v
    return w


def add(cid, kind, seed=None, **kw):
    assert all(c["id"] != cid for c in cases), cid
    c = {"id": cid, "kind": kind, "seed": seed if seed is not None else world()}
    c.update(kw)
    cases.append(c)


def ap(cid, seed, people=(11, 12), setup=1, act=1, **kw):
    add(cid, "apply", seed, act=act, setup=setup, people=list(people), **kw)


def apr(i, tid, **kw):
    r = {"kpi_target_id": tid, "seq": 1, "action": "adjust", "original_value": 1.0, "adjusted_value": 2.0, "justification": "j", "acted_by": 2, "acted_at": S}
    r.update(kw)
    r["id"] = i
    return r


def res(i, tid, **kw):
    r = {"id": i, "kpi_target_id": tid, "actual_value": 7.5, "note": "n", "submitted_at": S, "submitted_by": 11, "admin_filled": 0, "draft": 0}
    r.update(kw)
    return r


def appr(i, tid, aid, seq=1):
    return {"id": i, "kpi_target_id": tid, "seq": seq, "approver_id": aid}


SET = bs(1, "KPI A", weight_mode="own", carriers_json=json.dumps({"people": ["ZZ11", "ZZ12"], "added_w": {"ZZ11": 20, "ZZ12": 30}}))
# ---- apply: add, adopt, same, differ, remove ------------------------------------------------------------------------------------------------
ap("ap-add-added-w", world(bu=[SET]), script={})
ap("ap-add-weight-one", world(bu=[bs(1, "KPI A")]))
ap("ap-add-weight-grade", world(bu=[bs(1, "KPI A", weight_mode="grade", weight=None, bands_json=json.dumps([{"min": 12, "max": 14, "w": 10}, {"min": 15, "max": None, "w": 30}]))]))
ap("ap-add-own-no-added-w-is-skipped", world(bu=[bs(1, "KPI A", weight_mode="own", weight=None)]))
ap("ap-add-lm-moderator", world(bu=[bs(1, "KPI A")]), people=(11, 13))
ap("ap-add-everyone-mode", world(bu=[bs(1, "KPI A", carriers="everyone", carriers_json=None)]), people=(11, 21))
ap("ap-add-library-linked", world(bu=[bs(1, "KPI A", library_id=1)], library=[{"id": 1, "business_group": "BG1", "company": "CoA", "department": "D", "tier_n": 1, "kpi_name": "L", "category": "C", "unit": "%", "method": "more", "created_at": S}]))
ap("ap-only-one-person", world(bu=[bs(1, "KPI A")]), only=12)
ap("ap-only-nobody", world(bu=[bs(1, "KPI A")]), only=99)
ap("ap-no-people", world(bu=[bs(1, "KPI A")]), people=())
ap("ap-touched-add", world(bu=[bs(1, "KPI A")]), touched={})
ap("ap-touched-keeps-existing", world(bu=[bs(1, "KPI A")]), touched={"11": True, "12": False})
ap("ap-adopt-by-name-ci", world(bu=[bs(1, "kpi a")], targets=[tg(1, 11, "KPI A", 15.0, target=3.0, focus="f", description="d")]), people=(11,))
ap("ap-adopt-prev-json-key-order-float-form", world(bu=[bs(1, "KPI A")], targets=[tg(1, 11, "KPI A", 15, target=3, rate1=0.1, rate2=1e22, rate3=1e-7, rate4=2.5e-5, rate5=100000000000000000000.0)]), people=(11,))
ap("ap-adopt-then-same-no-update", world(bu=[bs(1, "KPI A")], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')]), people=(11,))
ap("ap-same-int-float-equal", world(bu=[bs(1, "KPI A", target=10)], targets=[tg(1, 11, "KPI A", 25, bu_kpi_id=1, bu_prev_json='{"added": 1}', target=10.0)]), people=(11,))
ap("ap-update-float-tie", world(bu=[bs(1, "KPI A", target=0.3)], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}', target=0.1 + 0.2)]), people=(11,))
ap("ap-update-linked-target-changed-prev-kept", world(bu=[bs(1, "KPI A", target=11.0)], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"weightage": 9, "target": 1}')]), people=(11,))
ap("ap-update-old-prev-missing-focus", world(bu=[bs(1, "KPI A", target=11.0)], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, focus="F", description="D", bu_prev_json='{"weightage": 9}')]), people=(11,))
ap("ap-update-old-prev-has-focus-untouched", world(bu=[bs(1, "KPI A", target=11.0)], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"weightage": 9, "focus": null, "description": null}')]), people=(11,))
ap("ap-update-prev-added-untouched", world(bu=[bs(1, "KPI A", target=11.0)], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')]), people=(11,))
ap("ap-update-prev-bad-json", world(bu=[bs(1, "KPI A", target=11.0)], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{bad')]), people=(11,))
ap("ap-update-prev-null-json", world(bu=[bs(1, "KPI A", target=11.0)], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='null')]), people=(11,))
ap("ap-update-focus-cleared-weight-change", world(bu=[bs(1, "KPI A", weight=30.0)], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}', focus="F", description="D")]), people=(11,))
ap("ap-update-other-link-joins", world(bu=[bs(1, "KPI A"), bs(2, "KPI Z")], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=2, bu_prev_json='{"added": 1}', target=1.0)]), people=(11,))
ap("ap-update-with-library-change", world(bu=[bs(1, "KPI A", library_id=1)], library=[{"id": 1, "business_group": "BG1", "company": "CoA", "department": "D", "tier_n": 1, "kpi_name": "L", "category": "C", "unit": "%", "method": "more", "created_at": S}],
   targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')]), people=(11,))
ap("ap-linked-not-covered-added-removed", world(bu=[bs(1, "KPI A", people=("ZZ12",))], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')]), people=(11,), touched={})
ap("ap-linked-not-covered-adopted-returned", world(bu=[bs(1, "KPI A", people=("ZZ12",))], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json=json.dumps({"weightage": 9, "target": 1.5, "unit": "RM", "category": "Z", "library_id": None, "focus": "F", "description": "D"}))]), people=(11,))
ap("ap-linked-not-covered-no-prev-unlinked", world(bu=[bs(1, "KPI A", people=("ZZ12",))], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1)]), people=(11,))
ap("ap-remove-all", world(bu=[bs(1, "KPI A")], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}'), tg(2, 12, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"weightage": 5}'), tg(3, 13, "KPI A", 5.0)]), people=(11, 12, 13), remove=True)
ap("ap-remove-skips-unlinked-and-set-aside-not-counted", world(bu=[bs(1, "KPI A")], targets=[tg(1, 11, "KPI A", 5.0)], set_aside=[{"id": 1, "cycle_id": 1, "subject_id": 11, "lines_json": "[]", "source": "confirmations"}]), people=(11,), remove=True)
ap("ap-not-covered-not-linked-noop", world(bu=[bs(1, "KPI A", people=("ZZ12",))]), people=(11,))
ap("ap-other-unit-person-not-covered", world(bu=[bs(1, "KPI A", carriers="everyone", carriers_json=None)]), people=(21,))
ap("ap-guest-covered-other-unit", world(bu=[bs(1, "KPI A", carriers_json=json.dumps({"people": ["ZZ11"], "guests": {"ZZ21": 7}}))]), people=(21,))
# ---- own, held, locked, differs --------------------------------------------------------------------------------------------------------------
ap("ap-keep-own-unlinked", world(bu=[bs(1, "KPI A")], targets=[tg(1, 11, "KPI A", 25.0, bu_keep_own=1)]), people=(11,))
ap("ap-keep-own-linked-still-applies", world(bu=[bs(1, "KPI A", target=11.0)], targets=[tg(1, 11, "KPI A", 25.0, bu_keep_own=1, bu_kpi_id=1, bu_prev_json='{"added": 1}')]), people=(11,))
ap("ap-keep-own-removal-does-not-count-own-when-linked", world(bu=[bs(1, "KPI A")], targets=[tg(1, 11, "KPI A", 25.0, bu_keep_own=1, bu_kpi_id=1, bu_prev_json='{"added": 1}')]), people=(11,), remove=True)
_L = dict(bu=[bs(1, "KPI A", target=11.0)])
ap("ap-locked-held-no-locked-ok", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], approvals=[apr(1, 1)], **_L), people=(11,))
ap("ap-locked-by-result-held", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], results=[res(1, 1)], **_L), people=(11,))
ap("ap-locked-by-checkin-held", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], checkins=[{"id": 1, "kpi_target_id": 1, "answer": "on_track", "answered_by": 11, "asked_at": S}], **_L), people=(11,))
ap("ap-locked-removal-held", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], results=[res(1, 1)], bu=[bs(1, "KPI A")]), people=(11,), remove=True)
ap("ap-locked-not-covered-held", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1)], results=[res(1, 1)], bu=[bs(1, "KPI A", people=("ZZ12",))]), people=(11,))
ap("ap-locked-ok-result-updates-with-results", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], results=[res(1, 1)], **_L), people=(11,), locked_ok=True, touched={})
ap("ap-locked-ok-moderated-remoderates", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], results=[res(1, 1)], approvals=[apr(1, 1)], approvers=[appr(1, 1, 2)], **_L), people=(11,), locked_ok=True, touched={})
ap("ap-locked-ok-moderated-no-touched-refreshes", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], results=[res(1, 1)], approvals=[apr(1, 1)], approvers=[appr(1, 1, 2)], **_L), people=(11,), locked_ok=True)
ap("ap-locked-ok-weight-only-no-retarget-flag", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}', target=11.0)], results=[res(1, 1)], bu=[bs(1, "KPI A", target=11.0, weight=30.0)]), people=(11,), locked_ok=True, touched={})
ap("ap-locked-ok-differs-unit-held", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}', unit="RM")], results=[res(1, 1)], **_L), people=(11,), locked_ok=True)
ap("ap-locked-ok-differs-method-held", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}', method="less")], results=[res(1, 1)], **_L), people=(11,), locked_ok=True)
ap("ap-locked-ok-same-meaning-unit-alias-updates", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}', unit=" % ")], results=[res(1, 1)], **_L), people=(11,), locked_ok=True)
ap("ap-locked-ok-unit-fill-differs-updates", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}', unit="RM")], results=[res(1, 1, admin_filled=1)], **_L), people=(11,), locked_ok=True, touched={})
ap("ap-locked-ok-unit-fill-draft-held", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}', unit="RM")], results=[res(1, 1, admin_filled=1, draft=1)], **_L), people=(11,), locked_ok=True)
ap("ap-locked-ok-unit-fill-moderated-held", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}', unit="RM")], results=[res(1, 1, admin_filled=1)], approvals=[apr(1, 1)], **_L), people=(11,), locked_ok=True)
ap("ap-locked-ok-removal-still-held", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], results=[res(1, 1)], bu=[bs(1, "KPI A")]), people=(11,), locked_ok=True, remove=True)
# ---- released, set aside ----------------------------------------------------------------------------------------------------------------------
_R = dict(bu=[bs(1, "KPI A")])
ap("ap-released-result-skipped-with-line", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1)], result_releases=[{"cycle_id": 1, "subject_id": 11, "kind": "pm", "released_at": S}], **_R), people=(11,), locked_ok=True)
ap("ap-released-covered-no-line-counted", world(result_releases=[{"cycle_id": 1, "subject_id": 11, "kind": "pm", "released_at": S}], **_R), people=(11,), locked_ok=True)
ap("ap-released-not-covered-no-line-not-counted", world(result_releases=[{"cycle_id": 1, "subject_id": 13, "kind": "pm", "released_at": S}], **_R), people=(13,), locked_ok=True)
ap("ap-released-leader-pm", world(leader_releases=[{"cycle_id": 1, "subject_id": 11, "kind": "pm", "released_at": S}], **_R), people=(11,), locked_ok=True)
ap("ap-released-leader-talent", world(leader_releases=[{"cycle_id": 1, "subject_id": 11, "kind": "talent", "released_at": S}], **_R), people=(11,), locked_ok=True)
ap("ap-released-leader-pot-not-pm", world(leader_releases=[{"cycle_id": 1, "subject_id": 11, "kind": "pot", "released_at": S}], **_R), people=(11,), locked_ok=True)
ap("ap-released-other-cycle-not-counted", world(result_releases=[{"cycle_id": 2, "subject_id": 11, "kind": "pm", "released_at": S}], **_R), people=(11,), locked_ok=True)
ap("ap-released-ignored-without-locked-ok", world(result_releases=[{"cycle_id": 1, "subject_id": 11, "kind": "pm", "released_at": S}], **_R), people=(11,))
ap("ap-released-empty-time-not-released", world(result_releases=[{"cycle_id": 1, "subject_id": 11, "kind": "pm", "released_at": ""}], **_R), people=(11,), locked_ok=True)
_SA = {"id": 1, "cycle_id": 1, "subject_id": 11, "lines_json": "[]", "n_lines": 0, "source": "confirmations"}
ap("ap-aside-skipped-counted", world(targets=[tg(2, 11, "Rating", 100.0, rating_line=1)], set_aside=[_SA], **_R), people=(11, 12))
ap("ap-aside-needs-rating-line", world(set_aside=[_SA], **_R), people=(11,))
ap("ap-aside-other-source-ignored", world(targets=[tg(2, 11, "Rating", 100.0, rating_line=1)], set_aside=[dict(_SA, source="import")], **_R), people=(11,))
ap("ap-aside-not-covered-not-counted", world(targets=[tg(2, 13, "Rating", 100.0, rating_line=1)], set_aside=[dict(_SA, subject_id=13)], **_R), people=(13,))
ap("ap-aside-removal-not-counted", world(targets=[tg(2, 11, "Rating", 100.0, rating_line=1)], set_aside=[_SA], **_R), people=(11,), remove=True)
ap("ap-aside-beats-released", world(targets=[tg(2, 11, "Rating", 100.0, rating_line=1)], set_aside=[_SA], result_releases=[{"cycle_id": 1, "subject_id": 11, "kind": "pm", "released_at": S}], **_R), people=(11,), locked_ok=True)
# ---- late ------------------------------------------------------------------------------------------------------------------------------------------
ap("ap-late-nobody-added", world(**_R), people=(11,), late=True)
ap("ap-late-linked-retargets-at-held-weight", world(targets=[tg(1, 11, "KPI A", 33.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], bu=[bs(1, "KPI A", target=11.0, weight=25.0)]), people=(11,), late=True, locked_ok=True)
ap("ap-late-not-linked-skipped", world(targets=[tg(1, 11, "KPI A", 33.0, bu_kpi_id=2)], bu=[bs(1, "KPI A"), bs(2, "KPI Z")]), people=(11,), late=True, locked_ok=True)
ap("ap-late-moderated-keeps-moderation", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], results=[res(1, 1)], approvals=[apr(1, 1)], approvers=[appr(1, 1, 2)], bu=[bs(1, "KPI A", target=11.0)]), people=(11,), late=True, locked_ok=True, touched={})
ap("ap-late-not-covered-still-retargets", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], bu=[bs(1, "KPI A", people=("ZZ12",), target=11.0)]), people=(11,), late=True)
ap("ap-late-remove-ignored", world(targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], bu=[bs(1, "KPI A", target=11.0)]), people=(11,), late=True, remove=True)
# ---- the Mid-Year flow cycle (3) ---------------------------------------------------------------------------------------------------------------
M = dict(cyc=3, **MIDF)
ap("ap-mid-add-writes-mid-columns", world(bu=[bs(1, "KPI A", **M)]), act=3, people=(11,))
ap("ap-mid-adopt-prev-holds-mid", world(bu=[bs(1, "KPI A", **M)], targets=[tg(1, 11, "KPI A", 15.0, cyc=3, mid_rate1=7.0, mid_target=8.0, mid_multiple=4)]), act=3, people=(11,))
ap("ap-mid-only-mid-differs-updates", world(bu=[bs(1, "KPI A", **M)], targets=[tg(1, 11, "KPI A", 25.0, cyc=3, bu_kpi_id=1, bu_prev_json='{"added": 1}', **dict(FIG, **dict(MIDF, mid_target=21.0)))]), act=3, people=(11,))
ap("ap-mid-same-no-update", world(bu=[bs(1, "KPI A", **M)], targets=[tg(1, 11, "KPI A", 25.0, cyc=3, bu_kpi_id=1, bu_prev_json='{"added": 1}', **MIDF)]), act=3, people=(11,))
ap("ap-mid-release-returns-mid", world(bu=[bs(1, "KPI A", people=("ZZ12",), **M)], targets=[tg(1, 11, "KPI A", 25.0, cyc=3, bu_kpi_id=1, bu_prev_json=json.dumps({"weightage": 9, "target": 1.5, "mid_target": 6.0, "mid_rate1": 5.0}))]), act=3, people=(11,))
ap("ap-mid-retarget-only-mid-moved-is-not-moved", world(bu=[bs(1, "KPI A", **M)], targets=[tg(1, 11, "KPI A", 25.0, cyc=3, bu_kpi_id=1, bu_prev_json='{"added": 1}', **dict(FIG, **dict(MIDF, mid_target=21.0)))], results=[res(1, 1)], approvals=[apr(1, 1)], approvers=[appr(1, 1, 2)]), act=3, people=(11,), locked_ok=True, touched={})
ap("ap-year-2026-no-mid", world(bu=[bs(1, "KPI A", cyc=2, **MIDF)]), act=2, people=(11,))
# ---- carry on joining ----------------------------------------------------------------------------------------------------------------------------
_F = [tg(1, 12, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')]
ap("ap-carry-added-takes-fill", world(bu=[bs(1, "KPI A")], targets=_F, results=[res(1, 1, admin_filled=1, actual_value=42.5, note="unit", submitted_at="2026-05-01 00:00:00", submitted_by=1)]), people=(11,))
ap("ap-carry-adopted-takes-fill", world(bu=[bs(1, "KPI A")], targets=_F + [tg(2, 11, "KPI A", 15.0)], results=[res(1, 1, admin_filled=1, actual_value=42.5)]), people=(11,))
ap("ap-carry-already-linked-not-touched", world(bu=[bs(1, "KPI A", target=11.0)], targets=_F + [tg(2, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], results=[res(1, 1, admin_filled=1)]), people=(11,))
ap("ap-carry-no-fill-nothing", world(bu=[bs(1, "KPI A")], targets=_F), people=(11,))
ap("ap-carry-draft-fill-ignored", world(bu=[bs(1, "KPI A")], targets=_F, results=[res(1, 1, admin_filled=1, draft=1)]), people=(11,))
ap("ap-carry-person-result-ignored", world(bu=[bs(1, "KPI A")], targets=_F, results=[res(1, 1, admin_filled=0)]), people=(11,))
ap("ap-carry-latest-fill-wins", world(bu=[bs(1, "KPI A")], targets=_F + [tg(3, 13, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')], results=[res(1, 1, admin_filled=1, actual_value=1.5, submitted_at="2026-05-01 00:00:00"), res(2, 3, admin_filled=1, actual_value=2.5, submitted_at="2026-06-01 00:00:00")]), people=(11,))
# ---- rollback: a raise leaves the caller's transaction to roll back ------------------------------------------------------------------------
# a guest with no business group reaches the NOT NULL business_group of the new line: users.business_group is nullable in the schema, but no OneHR writer sets it NULL, so this is a constructed state
_GUEST36 = json.dumps({"people": ["ZZ11"], "guests": {"ZZ36": 10}})
ap("ap-rollback-null-business-group-guest", world(bu=[bs(1, "KPI A", carriers_json=_GUEST36)]), people=(11, 36))
ap("ap-rollback-bad-carriers-json-midway", world(bu=[bs(1, "KPI A", carriers_json="{bad")]), people=(11, 12), direct=True)
ap("ap-rollback-null-business-group-guest-first", world(bu=[bs(1, "KPI A", carriers_json=_GUEST36)]), people=(36, 11))
ap("ap-plain-digit-and-case-eids", world(bu=[bs(1, "KPI A", carriers_json=json.dumps({"people": ["12345", "zz12", "ZZ13"]}))], users=[u for u in USERS if u["id"] not in (11, 12, 13)] + [user(11, "12345"), user(12, "ZZ12"), user(13, "ZZ13")]), people=(11, 12, 13))
_UD = lambda i, **k: [u for u in USERS if u["id"] not in i]
_DEPT = bs(1, "KPI A", carriers="departments", carriers_json=json.dumps({"departments": ["\u00e9cole", "Sales"]}))
ap("ap-departments-strip-and-case-exact", world(bu=[_DEPT], users=_UD((11, 12, 13, 14)) + [user(11, dept="\u00e9cole"), user(12, dept=" Sales "), user(13, dept="\u00c9COLE"), user(14, dept="Sales\x1c")]), people=(11, 12, 13, 14))
ap("ap-departments-null-department", world(bu=[_DEPT], users=_UD((11, 12)) + [user(11, dept=None), user(12, dept="")]), people=(11, 12))
_GR = lambda **k: bs(1, "KPI A", carriers="grade", carriers_json=json.dumps(k))
_GU = _UD((2, 3, 11, 12, 13, 14)) + [user(2, jg=" 16 "), user(3, jg=19), user(11, jg=15), user(12, jg="H"), user(13, jg="GM"), user(14, jg=None)]
ap("ap-grade-range-letter-null-and-padded-number", world(bu=[_GR(min=12, max=18)], users=_GU), people=(2, 3, 11, 12, 13, 14))
ap("ap-grade-open-min", world(bu=[_GR(max=15)], users=_GU), people=(2, 3, 11, 12, 13, 14))
ap("ap-grade-open-max", world(bu=[_GR(min=16)], users=_GU), people=(2, 3, 11, 12, 13, 14))
ap("ap-grade-no-bounds-needs-a-number", world(bu=[_GR()], users=_GU), people=(2, 3, 11, 12, 13, 14))
ap("ap-grade-weight-bands-letter-grade-no-weight", world(bu=[bs(1, "KPI A", carriers="grade", carriers_json=json.dumps({"min": 12}), weight_mode="grade", weight=None,
                                                              bands_json=json.dumps([{"min": 12, "max": 16, "w": 10}, {"min": 17, "max": None, "w": 30}]))], users=_GU), people=(2, 3, 11, 12, 13, 14))
_PK = bs(1, "KPI A", carriers="pick", carriers_json=json.dumps({"people": ["12345", "zz12", "ZZ13", "ZZ14 "]}))
ap("ap-pick-eid-normalised-on-the-person-only", world(bu=[_PK], users=_UD((11, 12, 13, 14)) + [user(11, "12345.0"), user(12, "ZZ12"), user(13, "\x1czz13\x1c"), user(14, "ZZ14")]), people=(11, 12, 13, 14))
ap("ap-everyone-skips-same-company-other-business-group", world(bu=[bs(1, "KPI A", carriers="everyone")], users=_UD((15,)) + [user(15, bg="BG2")]), people=(11, 15))
ap("ap-pick-dot-zero-only-after-digits", world(bu=[bs(1, "KPI A", carriers="pick", carriers_json=json.dumps({"people": ["AB", "12"]}))],
                                               users=_UD((11, 12)) + [user(11, "AB.0"), user(12, "12.0")]), people=(11, 12))
ap("ap-pick-no-people-key", world(bu=[bs(1, "KPI A", carriers="pick", carriers_json="{}")]), people=(11, 12))
ap("ap-pick-null-carriers-json", world(bu=[bs(1, "KPI A", carriers="pick", carriers_json=None)]), people=(11, 12))
ap("ap-adopt-name-non-ascii-case-not-adopted", world(bu=[bs(1, "\u00c9COLE")], targets=[tg(1, 11, "\u00e9cole", 5.0)]), people=(11,))
ap("ap-adopt-name-ascii-part-of-case-adopted", world(bu=[bs(1, "\u00c9COLE")], targets=[tg(1, 11, "\u00c9cole", 5.0)]), people=(11,))
ap("ap-adopt-name-ascii-case-adopted", world(bu=[bs(1, "KPI A")], targets=[tg(1, 11, "kpi a", 5.0)]), people=(11,))
ap("ap-same-name-case-sensitive-order", world(bu=[bs(1, "kpi a"), bs(2, "KPI A", cyc=1)], targets=[tg(1, 11, "Kpi A", 5.0)]), people=(11,), setup=2)

# ---- fill_carry -----------------------------------------------------------------------------------------------------------------------------
_FC = [tg(1, 12, "KPI A", 25.0, bu_kpi_id=1), tg(2, 11, "KPI A", 25.0, bu_kpi_id=1), tg(3, 13, "KPI A", 25.0, bu_kpi_id=1)]
add("fc-carry-latest-id-tie", "fill_carry", world(bu=[bs(1, "KPI A")], targets=_FC, results=[res(1, 1, admin_filled=1, actual_value=1.0, submitted_at="2026-05-01 00:00:00"), res(2, 3, admin_filled=1, actual_value=2.0, submitted_at="2026-05-01 00:00:00")]), act=1, setup=1, tids=[2])
add("fc-carry-skips-locked-target", "fill_carry", world(bu=[bs(1, "KPI A")], targets=_FC, results=[res(1, 1, admin_filled=1)], approvals=[apr(1, 2)]), act=1, setup=1, tids=[2, 3])
add("fc-carry-source-is-joined-target-excluded", "fill_carry", world(bu=[bs(1, "KPI A")], targets=_FC, results=[res(1, 1, admin_filled=1)]), act=1, setup=1, tids=[1])
add("fc-carry-other-setup-lines-ignored", "fill_carry", world(bu=[bs(1, "KPI A"), bs(2, "KPI Z")], targets=[tg(1, 12, "KPI A", 25.0, bu_kpi_id=2), tg(2, 11, "KPI A", 25.0, bu_kpi_id=1)], results=[res(1, 1, admin_filled=1)]), act=1, setup=1, tids=[2])
add("fc-carry-no-tids", "fill_carry", world(bu=[bs(1, "KPI A")], targets=_FC), act=1, setup=1, tids=[])
add("fc-carry-target-already-has-result", "fill_carry", world(bu=[bs(1, "KPI A")], targets=_FC, results=[res(1, 1, admin_filled=1), res(2, 2, admin_filled=1, actual_value=9.0)]), act=1, setup=1, tids=[2])
# ---- locked / unit_fill / release ---------------------------------------------------------------------------------------------------------
_LK = world(targets=[tg(i, 11, "K%d" % i) for i in range(1, 6)], approvals=[apr(1, 2)], results=[res(1, 3), res(2, 5, admin_filled=1), res(3, 4, draft=1, admin_filled=1)],
            checkins=[{"id": 1, "kpi_target_id": 4, "answer": "on_track", "answered_by": 11, "asked_at": S}])
add("lk-locked-each-way", "locked", _LK, tids=[1, 2, 3, 4, 5, 99])
add("lk-unit-fill-each-way", "unit_fill", _LK, tids=[1, 2, 3, 4, 5, 99])
add("lk-unit-fill-moderated-fill", "unit_fill", world(targets=[tg(1, 11, "K1")], results=[res(1, 1, admin_filled=1)], approvals=[apr(1, 1)]), tids=[1])
_P = {"weightage": 9, "target": 1.5, "unit": "RM", "category": "Z", "library_id": None, "focus": "F", "description": "D", "rate1": 0.5, "mid_target": 3.0}
add("rel-returned-restores-columns", "release", world(targets=[tg(1, 11, "K1", bu_kpi_id=1, bu_prev_json=json.dumps(_P))]), tid=1)
add("rel-returned-mid-columns-on-year-flow", "release", world(cycles=copy.deepcopy(CYCLES), targets=[tg(1, 11, "K1", cyc=3, bu_kpi_id=1, bu_prev_json=json.dumps({"mid_target": 3.0, "mid_rate1": 1.0, "weightage": 7}), **MIDF)]), tid=1)
add("rel-removed-added", "release", world(targets=[tg(1, 11, "K1", bu_kpi_id=1, bu_prev_json='{"added": 1}')]), tid=1)
add("rel-removed-also-clears-approvers", "release", world(targets=[tg(1, 11, "K1", bu_kpi_id=1, bu_prev_json='{"added": 1}')], approvers=[appr(1, 1, 2)]), tid=1)
add("rel-no-prev-returned-empty", "release", world(targets=[tg(1, 11, "K1", bu_kpi_id=1)]), tid=1)
add("rel-bad-prev-json", "release", world(targets=[tg(1, 11, "K1", bu_kpi_id=1, bu_prev_json="{x")]), tid=1)
add("rel-null-prev", "release", world(targets=[tg(1, 11, "K1", bu_kpi_id=1, bu_prev_json="null")]), tid=1)
add("rel-prev-added-with-more-keys-is-added", "release", world(targets=[tg(1, 11, "K1", bu_kpi_id=1, bu_prev_json='{"added": 1, "weightage": 3}')]), tid=1)
add("rel-keep-own-cleared", "release", world(targets=[tg(1, 11, "K1", bu_kpi_id=1, bu_keep_own=1, bu_prev_json='{"weightage": 3}')]), tid=1)
# ---- back_to_moderation ----------------------------------------------------------------------------------------------------------------------
_B = dict(targets=[tg(1, 11, "K1"), tg(2, 11, "K2"), tg(3, 12, "K3")], results=[res(1, 1), res(2, 2), res(3, 3)], approvals=[apr(1, 1), apr(2, 2)],
          approvers=[appr(1, 1, 2), appr(2, 2, 2), appr(3, 3, 3)])
add("bm-lifts-moderation-notes-approvers", "back_to_mod", world(**_B), act=1, changed=[[11, 1], [11, 2], [12, 3]], touched={})
add("bm-no-touched-refreshes", "back_to_mod", world(**_B), act=1, changed=[[11, 1], [12, 3]])
add("bm-keep-late", "back_to_mod", world(**_B), act=1, changed=[[11, 1], [11, 2]], keep=True, touched={})
add("bm-keep-no-touched", "back_to_mod", world(**_B), act=1, changed=[[11, 1]], keep=True)
add("bm-nothing-changed", "back_to_mod", world(**_B), act=1, changed=[])
add("bm-unmoderated-line-note-only", "back_to_mod", world(**_B), act=1, changed=[[12, 3]], touched={})
add("bm-one-lifted-singular-text", "back_to_mod", world(**_B), act=1, changed=[[11, 1], [12, 3]], touched={})
add("bm-out-counts-accumulate", "back_to_mod", world(**_B), act=1, changed=[[11, 1]], out={"remoderated": 5, "kept_moderated": 6}, touched={})
add("bm-drafts-already-there", "back_to_mod", world(drafts=[{"kpi_target_id": 1, "approver_id": 2, "adjusted_value": 1.5, "justification": "mine"}], **_B), act=1, changed=[[11, 1]], touched={}, direct=True)
# ---- admin_insert ---------------------------------------------------------------------------------------------------------------------------
VALS = {"category": "Cat", "description": "d", "weightage": 12.5, "unit": "%", "method": "more", "rate1": 1.0, "rate2": 2.0, "rate3": 3.0, "rate4": 4.0, "rate5": 5.0,
        "threshold": None, "target": 10.0, "multiple": None, "excellence": 12.0, "focus": "Fo"}
LMOD = {"approver_ids": [2], "route": "lm", "moderator_name": None}
for nm, kw in (("lm-with-log-redo", {}), ("no-log", {"log": False}), ("no-redo", {"redo": False}), ("not-notified", {"notify": False}),
               ("not-notified-withhold-true", {"notify": False}), ("with-library-and-link", {"lib": 1, "bu_kpi_id": 1, "how": " (BU)"}),
               ("matrix-route", {"mod": {"approver_ids": [3], "route": "matrix", "moderator_name": "Pat"}}),
               ("chair-route-no-approvers", {"mod": {"approver_ids": [], "route": "chair", "moderator_name": None}}),
               ("none-route", {"mod": {"approver_ids": [], "route": "none", "moderator_name": None}}),
               ("two-approvers", {"mod": {"approver_ids": [2, 3], "route": "lm", "moderator_name": None}}),
               ("weight-g-format", {"vals": dict(VALS, weightage=0.1 + 0.2)}), ("weight-big-g", {"vals": dict(VALS, weightage=1e-05)}),
               ("weight-round-half-even-tie", {"vals": dict(VALS, weightage=1234565)}), ("weight-1e16", {"vals": dict(VALS, weightage=1e16)}),
               ("not-notified-keeps-other-changes", {"notify": False, "pre_redo": True})):
    sc = {"withhold_true": True} if "withhold-true" in nm else {}
    pre = nm.startswith("not-notified-keeps")
    add("ai-" + nm, "admin_insert", world(library=[{"id": 1, "business_group": "BG1", "company": "CoA", "department": "D", "tier_n": 1, "kpi_name": "L", "category": "C", "unit": "%", "method": "more", "created_at": S}],
                                         bu=[bs(1, "KPI A")]), act=1, person=11, name="New KPI", vals=kw.get("vals", VALS), mod=kw.get("mod", LMOD), lib=kw.get("lib"),
        how=kw.get("how", ""), bu_kpi_id=kw.get("bu_kpi_id"), log=kw.get("log", True), redo=kw.get("redo", True), notify=kw.get("notify", True), script=sc)
add("ai-bad-approver-fk-rolls-back", "admin_insert", world(), act=1, person=11, name="New KPI", vals=VALS, mod={"approver_ids": [999], "route": "lm", "moderator_name": None})
add("ai-missing-val-key-rolls-back", "admin_insert", world(), act=1, person=11, name="New KPI", vals={k: v for k, v in VALS.items() if k != "target"}, mod=LMOD, direct=True)
add("ai-no-focus-key", "admin_insert", world(), act=1, person=11, name="New KPI", vals={k: v for k, v in VALS.items() if k != "focus"}, mod=LMOD)
# ---- moderator ------------------------------------------------------------------------------------------------------------------------------
CH = lambda **k: dict({"on": True, "chair": 2, "moderate": False, "delegate": 3, "raises": False}, **k)
def mo(cid, subject, mm, ch=None, w=None, **kw):
    add("mo-" + cid, "moderator", w or world(), subject=subject, mm_eid=mm, name="KPI A", **({"world": {"chair": ch}} if ch else {}), **kw)
mo("no-manager", 3, "")
mo("lm-route", 11, "")
mo("lm-route-none-mm", 11, None)
mo("lm-chair-unmoderated", 11, "", CH())
mo("lm-chair-on-but-moderates", 11, "", CH(moderate=True))
mo("lm-chair-off", 11, "", CH(on=False))
mo("lm-chair-raises", 11, "", CH(raises=True), direct=True)
mo("lm-chair-other-manager", 11, "", CH(chair=3))
mo("matrix-is-lm", 11, "ZZ2")
mo("matrix-is-lm-chair", 11, "ZZ2", CH())
mo("matrix-other", 11, "ZZ3")
mo("matrix-other-delegate-barred", 11, "ZZ3", CH())
mo("matrix-other-delegate-not-barred-chair-on", 11, "ZZ3", CH(moderate=True))
mo("matrix-unknown-eid", 11, "NOPE")
mo("matrix-admin", 11, "ADM")
mo("matrix-left", 11, "ZZ34")
mo("matrix-self", 11, "ZZ11")
mo("matrix-subject-no-manager", 3, "ZZ2")
mo("matrix-lm-id-with-spaces-is-trimmed", 11, " ZZ2")   # the real _eid_resolve strips: it IS the line manager
mo("matrix-other-id-with-spaces-is-trimmed", 11, "\tZZ3 ")
mo("matrix-id-case-sensitive", 11, "zz3")
_LNK = lambda: world(linked_ids=[{"user_id": 3, "employee_id": "LNK3", "linked_at": S}, {"user_id": 3, "employee_id": "OLD3", "linked_at": S, "removed_at": S},
                                 {"user_id": 2, "employee_id": "LNK2", "linked_at": S}])
mo("matrix-linked-id-is-the-person", 11, "LNK3", w=_LNK())
mo("matrix-linked-id-of-the-line-manager", 11, "LNK2", w=_LNK())
mo("matrix-removed-link-not-resolved", 11, "OLD3", w=_LNK())
mo("matrix-linked-id-whitespace", 11, " LNK3 ", w=_LNK())
mo("matrix-main-id-wins-over-link", 11, "ZZ3", w=world(linked_ids=[{"user_id": 2, "employee_id": "ZZ3", "linked_at": S}]))
# ---- meaning / num / released_many / set_aside / notice / mchat -----------------------------------------------------------------------------
add("me-pairs", "meaning", world(), pairs=[["More", "%"], [" LESS ", " % "], [None, None], ["", ""], ["m\x1cx", "%\x1d"], ["É", "Éuro"], ["MORE ", "RM (mil)"],
                                        ["more", "RM"], ["more", "rm"], ["more", "Rm"], ["\x1fmore\x1e", "mil"], ["more", "  "]])
add("nu-values", "num", world(), vals=[None, 5, "5", " 5 ", "x", "", True, False, [1], "1e400", "1_0", "5\x1c", 0.1 + 0.2, "nan", "inf", {},
                                      "\u0661\u0665", "1e3", "-inf", -0.0, "1_000", "\x1c5", "-0", "+7", " \n9.5\t", "1e-400", 2 ** 70, 5.0, "0x10", "\u00bd"])
add("rm-basic", "released_many", world(result_releases=[{"cycle_id": 1, "subject_id": 11, "kind": "pm", "released_at": S}, {"cycle_id": 1, "subject_id": 12, "kind": "pm", "released_at": ""},
                                         {"cycle_id": 1, "subject_id": 13, "kind": "pot", "released_at": S}],
                       leader_releases=[{"cycle_id": 1, "subject_id": 14, "kind": "pm", "released_at": S}, {"cycle_id": 1, "subject_id": 2, "kind": "talent", "released_at": S}, {"cycle_id": 2, "subject_id": 3, "kind": "pm", "released_at": S}]),
    ids=[11, 12, 13, 14, 2, 3, 11, 99], cycle=1, rel_kind="pm")
add("rm-kind-talent", "released_many", world(leader_releases=[{"cycle_id": 1, "subject_id": 14, "kind": "talent", "released_at": S}]), ids=[14, 11], cycle=1, rel_kind="talent")
add("rm-falsy-cycle-0", "released_many", world(), ids=[11, 12], cycle=0, rel_kind="pm")
add("rm-falsy-cycle-none", "released_many", world(), ids=[11, 12, 11], cycle=None, rel_kind="pm")
add("rm-no-ids", "released_many", world(), ids=[], cycle=1, rel_kind="pm")
add("rm-401-ids-batches", "released_many", world(bulk_users=[{"n": 401, "from": 1000, "pre": "BU", "bg": "BG1", "co": "CoA"}],
                                                  result_releases=[{"cycle_id": 1, "subject_id": 1000, "kind": "pm", "released_at": S}, {"cycle_id": 1, "subject_id": 1400, "kind": "pm", "released_at": S},
                                                                   {"cycle_id": 1, "subject_id": 1399, "kind": "pm", "released_at": S}, {"cycle_id": 1, "subject_id": 1200, "kind": "pm", "released_at": S}]),
    ids=list(range(1000, 1401)), cycle=1, rel_kind="pm")
add("rm-801-ids-three-batches", "released_many", world(bulk_users=[{"n": 801, "from": 2000, "pre": "BV", "bg": "BG1", "co": "CoA"}],
                                                       result_releases=[{"cycle_id": 1, "subject_id": 2800, "kind": "pm", "released_at": S}, {"cycle_id": 1, "subject_id": 2400, "kind": "pm", "released_at": S}]),
    ids=list(range(2000, 2801)), cycle=1, rel_kind="pm")
_SAX = lambda i, **k: dict({"id": i, "cycle_id": 1, "subject_id": 11, "lines_json": "[]", "n_lines": 0, "source": "confirmations"}, **k)
add("sa-basic", "set_aside", world(targets=[tg(1, 11, "Rating", 100.0, rating_line=1), tg(2, 12, "Plain", 10.0), tg(3, 13, "Rating", 100.0, rating_line=1)],
                                   set_aside=[_SAX(1), _SAX(2, subject_id=12), _SAX(3, subject_id=13, source="import"), _SAX(4, subject_id=14, cycle_id=2)]), cycle=1, ids=[11, 12, 13, 14, 11, 99])
add("sa-no-ids", "set_aside", world(), cycle=1, ids=[])
add("sa-falsy-cycle", "set_aside", world(targets=[tg(1, 11, "Rating", 100.0, rating_line=1)], set_aside=[_SAX(1)]), cycle=0, ids=[11])
add("sa-901-ids-batches", "set_aside", world(bulk_users=[{"n": 901, "from": 3000, "pre": "BW", "bg": "BG1", "co": "CoA"}], bulk_set_aside=[{"n": 901, "cycle": 1, "from": 3000, "source": "confirmations"}],
                                              targets=[tg(5000 + j, 3000 + j, "Rating", 100.0, rating_line=1) for j in (0, 899, 900, 450)]), cycle=1, ids=list(range(3000, 3901)))
_NR = lambda i, tid, sid=11, **k: dict({"id": i, "cycle_id": 1, "subject_id": sid, "kpi_target_id": tid, "set_by": 2, "set_at": S, "reason": "r", "mode": "equal",
                                        "before_json": "{}", "after_json": "{}", "locked_at": S, "locked_by": 2}, **k)
_NRS = [_NR(1, 1), _NR(2, 2), _NR(3, 2, undone_at=S, undone_by=2, undone_why="w"), _NR(4, 3, sid=12), _NR(5, 1, locked_at=None, locked_by=None), _NR(6, 1, cycle_id=2)]
add("bm-nr-events-unlocked-for-the-lifted-person", "back_to_mod", world(nr=_NRS, **_B), act=1, changed=[[11, 1], [11, 2], [12, 3]], touched={})
add("bm-nr-events-already-unlocked-row-untouched", "back_to_mod", world(nr=_NRS + [_NR(7, 1, locked_at=None, locked_by=2)], **_B), act=1, changed=[[11, 1]], touched={})
add("bm-nr-events-keep-late-lifts-nothing", "back_to_mod", world(nr=_NRS, **_B), act=1, changed=[[11, 1]], keep=True, touched={})
add("bm-nr-events-one-person-only", "back_to_mod", world(nr=_NRS, **_B), act=1, changed=[[12, 3]], touched={})
_SAO = dict(targets=[tg(1, 11, "Rating", 100.0, cyc=2, rating_line=1), tg(2, 12, "Rating", 100.0, rating_line=1)], set_aside=[_SAX(1), _SAX(2, subject_id=12)])
add("sa-rating-line-only-in-another-cycle", "set_aside", world(**_SAO), cycle=1, ids=[11, 12])
ap("ap-aside-rating-line-only-in-another-cycle", world(bu=[SET], **dict(_SAO, set_aside=[_SAX(1)])), people=(11, 12))
add("no-singular-and-plural", "notice", world(manager_chat=[]), act=1, person=11, names=["A"], lifted=["A"], approvers=[2, 3])
add("no-plural", "notice", world(), act=1, person=11, names=["A", "B"], lifted=["A", "B"], approvers=[2])
add("no-none-lifted", "notice", world(), act=1, person=11, names=["A", "B"], lifted=[], approvers=[2])
add("no-one-of-two-lifted-quotes", "notice", world(), act=1, person=11, names=["A “q”", "B"], lifted=["B"], approvers=[])
add("mc-pm-review", "mchat_scope", world(), stage="pm_review")
add("mc-account", "mchat_scope", world(), stage="account")

# ---- guard cases added after the first mutation run ----
_ADD = '{"added": 1}'
add("rm-ids-with-zero", "released_many", world(result_releases=[{"cycle_id": 1, "subject_id": 11, "kind": "pm", "released_at": S}]), ids=[0, 11], cycle=1, rel_kind="pm")
add("rm-cycle-zero-direct", "released_many", world(cycles=CYCLES + [{"id": 0, "code": "C0", "name": "Cycle Zero", "created_at": S, "year": None}],
                                                   result_releases=[{"cycle_id": 0, "subject_id": 11, "kind": "pm", "released_at": S}]), ids=[11], cycle=0, rel_kind="pm", direct=True)
add("rm-earliest-of-two-releases", "released_many", world(result_releases=[{"cycle_id": 1, "subject_id": 11, "kind": "pm", "released_at": "2026-03-01 00:00:00"}],
                                                          leader_releases=[{"cycle_id": 1, "subject_id": 11, "kind": "talent", "released_at": "2026-02-01 00:00:00"}]), ids=[11], cycle=1, rel_kind="pm")
add("fc-line-id-zero-direct", "fill_carry", world(bu=[bs(1, "KPI A")], targets=[tg(1, 12, "KPI A", 25.0, bu_kpi_id=1), tg(0, 11, "KPI A", 25.0, bu_kpi_id=1)],
                                                  results=[res(1, 1, admin_filled=1)]), act=1, setup=1, tids=[0], direct=True)
add("fc-missing-line-direct", "fill_carry", world(bu=[bs(1, "KPI A")], targets=[tg(1, 12, "KPI A", 25.0, bu_kpi_id=1)], results=[res(1, 1, admin_filled=1)]),
    act=1, setup=1, tids=[999], direct=True)
ap("ap-have-prefers-the-linked-line", world(bu=[bs(1, "KPI A", target=11.0)], targets=[tg(1, 11, "kpi a", 25.0), tg(2, 11, "Other", 25.0, bu_kpi_id=1, bu_prev_json=_ADD)]), people=(11,))
ap("ap-same-empty-focus-is-none", world(bu=[bs(1, "KPI A")], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json=_ADD, focus="")]), people=(11,))
ap("ap-same-empty-description-is-none", world(bu=[bs(1, "KPI A")], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json=_ADD, description="")]), people=(11,))
ap("ap-old-prev-has-only-focus", world(bu=[bs(1, "KPI A", target=11.0)], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, focus="NowF", description="NowD", bu_prev_json='{"focus": "OldF"}')]), people=(11,))
ap("ap-unlinked-line-stale-prev-ignored", world(bu=[bs(1, "KPI A", target=11.0)], targets=[tg(1, 11, "KPI A", 25.0, bu_prev_json='{"focus": "stale"}')]), people=(11,))
ap("ap-released-holder-not-covered-counted", world(bu=[bs(1, "KPI A", people=("ZZ11",))], targets=[tg(1, 12, "KPI A", 25.0)], result_releases=[{"cycle_id": 1, "subject_id": 12, "kind": "pm", "released_at": S}]),
   people=(12,), locked_ok=True)
ap("ap-only-zero-direct", world(bu=[bs(1, "KPI A")]), people=(11, 12), only=0, direct=True)
ap("ap-int-beyond-float-library-id-direct", world(bu=[bs(1, "KPI A", library_id=9007199254740992)], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json=_ADD, library_id=9007199254740993)]),
   people=(11,), direct=True)
ap("ap-int-beyond-float-multiple-direct", world(bu=[bs(1, "KPI A", weight=30.0, multiple=9007199254740992)], targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json=_ADD, multiple=9007199254740993)],
                                                results=[res(1, 1)]), people=(11,), locked_ok=True, touched={}, direct=True)

add("bm-keep-counts-only-moderated-lines", "back_to_mod", world(targets=[tg(1, 11, "K1"), tg(4, 11, "K4")], results=[res(1, 1), res(2, 4)], approvals=[apr(1, 1)], approvers=[appr(1, 1, 2), appr(2, 4, 2)]),
    act=1, changed=[[11, 1], [11, 4]], keep=True, touched={})
add("bm-two-moderators-lifted-in-order", "back_to_mod", world(targets=[tg(1, 11, "K1")], results=[res(1, 1)], approvals=[apr(1, 1), apr(2, 1, seq=2, acted_by=3)],
                                                              approvers=[appr(1, 1, 2), appr(2, 1, 3, seq=2)]), act=1, changed=[[11, 1]], touched={})
mo("matrix-is-chair-not-lm", 11, "ZZ3", CH(chair=3))

# ---- guard cases added after the first TS mutant run (13c-ii-b) ----
_ONLY = dict(bu=[bs(1, "KPI A")])
_SAME = lambda **k: tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json=_ADD, **k)   # a linked line equal to the setup in every compared field, but the ones given
ap("ap-only-name-case-differs", world(bu=[bs(1, "kpi a")], targets=[_SAME(kpi_name="KPI A")]), people=(11,))
ap("ap-only-link-differs", world(targets=[tg(1, 11, "KPI A", 25.0)], **_ONLY), people=(11,))
ap("ap-only-unit-differs", world(targets=[_SAME(unit="RM")], **_ONLY), people=(11,))
ap("ap-only-library-differs", world(bu=[bs(1, "KPI A", library_id=1)], library=[{"id": 1, "business_group": "BG1", "company": "CoA", "department": "D", "tier_n": 1, "kpi_name": "L", "category": "C", "unit": "%", "method": "more", "created_at": S}],
                                    targets=[_SAME()]), people=(11,))
ap("ap-only-focus-differs", world(targets=[_SAME(focus="F")], **_ONLY), people=(11,))
ap("ap-only-description-differs", world(targets=[_SAME(description="D")], **_ONLY), people=(11,))
add("fc-tid-of-another-cycle-direct", "fill_carry", world(bu=[bs(1, "KPI A")], targets=[tg(1, 12, "KPI A", 25.0, bu_kpi_id=1), tg(2, 11, "KPI A", 25.0, bu_kpi_id=1, cyc=2)], results=[res(1, 1, admin_filled=1)]),
    act=1, setup=1, tids=[2], direct=True)
add("fc-tid-of-another-setup-direct", "fill_carry", world(bu=[bs(1, "KPI A"), bs(2, "KPI Z")], targets=[tg(1, 12, "KPI A", 25.0, bu_kpi_id=1), tg(2, 11, "KPI Z", 25.0, bu_kpi_id=2)], results=[res(1, 1, admin_filled=1)]),
    act=1, setup=1, tids=[2], direct=True)
# the moderators of one person's lines are told in id order, not in the order their lines come
add("bm-moderators-descending-told-in-id-order", "back_to_mod", world(targets=[tg(1, 11, "K1"), tg(2, 11, "K2")], results=[res(1, 1), res(2, 2)], approvals=[apr(1, 1, acted_by=3), apr(2, 2, acted_by=2)],
                                                                      approvers=[appr(1, 1, 3), appr(2, 2, 2)]), act=1, changed=[[11, 1], [11, 2]], touched={})
add("bm-confirm-keeps-no-figure", "back_to_mod", world(targets=[tg(1, 11, "K1")], results=[res(1, 1)], approvals=[apr(1, 1, action="confirm", adjusted_value=7.0)], approvers=[appr(1, 1, 2)]),
    act=1, changed=[[11, 1]], touched={})
# _reopen_pm_seed with the approver / lines_only arguments (other callers of OneHR pass them; the BU stages do not)
_RS = dict(targets=[tg(1, 11, "K1"), tg(2, 11, "K2")], approvals=[apr(1, 1, acted_by=2), apr(2, 1, seq=2, acted_by=3), apr(3, 2, acted_by=3, action="confirm", adjusted_value=7.0)],
           approvers=[appr(1, 1, 2), appr(2, 1, 3, seq=2), appr(3, 2, 3)], nr=[_NR(1, 1), _NR(2, 2)])
add("rs-no-approver-lifts-everything", "reopen_seed", world(**_RS), tids=[1, 2])
add("rs-approver-2-only-their-step", "reopen_seed", world(**_RS), tids=[1, 2], approver=2)
add("rs-approver-3-step-and-after-earlier-kept-nr-of-other-lm-kept", "reopen_seed", world(**_RS), tids=[1, 2], approver=3)
add("rs-approver-2-lines-only-nr", "reopen_seed", world(**_RS), tids=[1, 2], approver=2, lines_only=True)
add("rs-approver-none-lines-only-nr", "reopen_seed", world(**_RS), tids=[1], lines_only=True)
add("rs-no-tids", "reopen_seed", world(**_RS), tids=[])
# _eid_resolve_many on its own
add("em-padded-and-repeated-ids-key-by-the-stripped-id", "eid_many", world(), eids=[" ZZ11 ", "\tZZ12", "ZZ11", "", None, "NOPE"])
add("em-linked-ids-flag-and-removed-link", "eid_many", _LNK(), eids=["LNK3", "OLD3", "ZZ2", "LNK2"])
add("em-main-id-wins-over-a-link", "eid_many", world(linked_ids=[{"user_id": 2, "employee_id": "ZZ3", "linked_at": S}]), eids=["ZZ3"])
mo("lm-chair-raises-other-error-propagates", 11, "", CH(raises="value"), direct=True)
mo("lm-chair-manages-themself", 2, "", CH(), w=world(users=[dict(u, manager_id=2) if u["id"] == 2 else u for u in USERS]), direct=True)

# ---- 13c-ii-b Opus review fixes (12 Dec): cases for guards real data reaches --------------------------------------------------------------------
# (2) a grade-mode band weight written "20.0" is a float in the stored JSON: an unchanged line stays unchanged (nothing updated, nothing touched, prev kept)
ap("ap-grade-weight-band-float-same-line-unchanged", world(bu=[bs(1, "KPI A", weight_mode="grade", weight=None, bands_json=json.dumps([{"min": 10, "max": 20, "w": 20.0}]))],
                                                          targets=[tg(1, 11, "KPI A", 20.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')]), people=(11,), touched={})
ap("ap-grade-weight-band-float-different-line-updates", world(bu=[bs(1, "KPI A", weight_mode="grade", weight=None, bands_json=json.dumps([{"min": 10, "max": 20, "w": 20.0}]))],
                                                             targets=[tg(1, 11, "KPI A", 25.0, bu_kpi_id=1, bu_prev_json='{"added": 1}')]), people=(11,), touched={})
# (3) a lifted approval with no pm_kpi_target_approvers row for its seq falls back to acted_by (a draft with approver NULL would be refused)
add("bm-approval-without-approver-row-uses-acted-by", "back_to_mod", world(targets=[tg(1, 11, "K1")], results=[res(1, 1)], approvals=[apr(1, 1, acted_by=3)]), act=1, changed=[[11, 1]], touched={})
add("rs-no-approver-row-no-argument-uses-acted-by", "reopen_seed", world(targets=[tg(1, 11, "K1")], approvals=[apr(1, 1, acted_by=3)]), tids=[1])
add("rs-no-approver-row-argument-matches-acted-by", "reopen_seed", world(targets=[tg(1, 11, "K1")], approvals=[apr(1, 1, acted_by=3)], nr=[_NR(1, 1)]), tids=[1], approver=3)
add("rs-no-approver-row-argument-other-person", "reopen_seed", world(targets=[tg(1, 11, "K1")], approvals=[apr(1, 1, acted_by=3)], nr=[_NR(1, 1)]), tids=[1], approver=2)
# (4) the people of one save come ORDER BY full_name, so their ids need not ascend: the refresh gets them sorted, the notes follow
add("bm-people-descending-ids-refresh-sorted", "back_to_mod", world(**_B), act=1, changed=[[12, 3], [11, 1], [11, 2]], touched={})
add("bm-people-descending-ids-no-touched", "back_to_mod", world(**_B), act=1, changed=[[12, 3], [11, 1]])
# (5) _eid_resolve_many reads 500 IDs a time: 501 main IDs, and 501 linked IDs
add("em-501-main-ids-two-batches", "eid_many", world(bulk_users=[{"n": 501, "from": 5000, "pre": "BX", "bg": "BG1", "co": "CoA"}]), eids=["BX%04d" % j for j in range(501)])
add("em-501-linked-ids-two-batches", "eid_many", world(bulk_users=[{"n": 501, "from": 6000, "pre": "BY", "bg": "BG1", "co": "CoA"}],
                                                      linked_ids=[{"user_id": 6000 + j, "employee_id": "LK%04d" % j, "linked_at": S} for j in range(501)]),
    eids=["LK%04d" % j for j in range(501)])
add("em-main-ids-over-500-and-linked-rest", "eid_many", world(bulk_users=[{"n": 502, "from": 7000, "pre": "BZ", "bg": "BG1", "co": "CoA"}],
                                                             linked_ids=[{"user_id": 7001, "employee_id": "LKX", "linked_at": S}]),
    eids=["BZ%04d" % j for j in range(502)] + ["LKX", "NOPE"])

json.dump({"comment": "Synthetic worlds for the 13c-ii-b oracle; inputs only. `direct: true` = a shape the real callers never produce.", "cases": cases},
          open(os.path.join(HERE, "cases-midyear-13c2b.json"), "w"), indent=1, allow_nan=False)
print(len(cases), "cases")
