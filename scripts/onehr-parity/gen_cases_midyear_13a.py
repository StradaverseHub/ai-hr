#!/usr/bin/env python3
"""Writes cases-midyear-13a.json: synthetic worlds only (Person A.., Unit One.., KPI names invented). Inputs, never expectations."""
import copy
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
SC = dict(rate1=None, rate2=None, rate3=None, rate4=None, rate5=None, threshold=None, target=100, multiple=None, excellence=None)
cases = []


def frow(n=1, sid=1, kpi="Sales", **kw):
    r = dict(row=n, eid="P%04d" % sid, subject_id=sid, subject_name="Person %s" % chr(64 + sid), job="Job", kpi_name=kpi, base_name=kpi,
             focus=None, description="", business_group="BG1", company="Unit One", weightage=20, method="more", unit="%", category="",
             approver_ids=[9], **SC)
    r.update(kw)
    return r


def trow(tid=1, sid=1, kpi="Sales", **kw):
    t = dict(id=tid, cycle_id=5, subject_id=sid, kpi_name=kpi, bu_kpi_id=None, weightage=20, method="more", unit="%", category="",
             description="", focus=None, **SC)
    t.update(kw)
    return t


def user(i, name=None, mgr=9, bg="BG1", co="Unit One", **kw):
    u = dict(id=i, full_name=name or "Person %s" % chr(64 + i), manager_id=mgr, business_group=bg, company=co, left_at=None, role="user")
    u.update(kw)
    return u


def setup(i, kpi, co="Unit One", bg="BG1", **kw):
    s = dict(id=i, cycle_id=5, business_group=bg, company=co, kpi_name=kpi, carriers="holders", weight_mode="own", weight=10.0,
             method="more", unit="%", **SC)
    s.update(kw)
    return s


def lib(i, kpi, bu=1, co="*", bg="BG1", active=1):
    return dict(id=i, business_group=bg, company=co, kpi_name=kpi, bu_level=bu, active=active)


def add(id_, kind, w, **kw):
    cases.append(dict(id=id_, kind=kind, w=w, **kw))


BASEU = [user(1), user(2), user(3), user(9, "Manager X", None), user(8, "Matrix Y", None)]

# ---------------- classify ----------------
add("cl_empty", "classify", dict(valid=[], users=BASEU))
add("cl_new", "classify", dict(valid=[frow()], users=BASEU))
add("cl_same", "classify", dict(valid=[frow()], targets=[trow()], chain=[dict(kpi_target_id=1, approver_id=9, seq=1)], users=BASEU))
add("cl_same_no_chain", "classify", dict(valid=[frow(approver_ids=[])], targets=[trow()], users=BASEU))
add("cl_target", "classify", dict(valid=[frow(target=120)], targets=[trow()], chain=[dict(kpi_target_id=1, approver_id=9, seq=1)], users=BASEU))
add("cl_target_rates", "classify", dict(valid=[frow(target=None, rate1=1, rate2=2, rate3=3, rate4=4, rate5=5.5)],
                                        targets=[trow(target=None, rate1=1, rate2=2, rate3=3, rate4=4, rate5=5)], users=BASEU))
add("cl_target_threshold_excellence", "classify", dict(valid=[frow(threshold=50, target=100, excellence=150)],
                                                       targets=[trow(threshold=50, target=100, excellence=140)], users=BASEU))
add("cl_target_multiple", "classify", dict(valid=[frow(threshold=50, target=100, multiple=2)], targets=[trow(threshold=50, target=100, multiple=0)], users=BASEU))
add("cl_target_blank_both", "classify", dict(valid=[frow(target=None)], targets=[trow(target=None)], users=BASEU))
add("cl_scale_float_noise", "classify", dict(valid=[frow(target=100.0000001)], targets=[trow(target=100)], users=BASEU))
add("cl_scale_unit_in_text", "classify", dict(valid=[frow(target=120, unit="RM (mil)")], targets=[trow(unit="RM (mil)")], users=BASEU))
add("cl_weight", "classify", dict(valid=[frow(weightage=25.5)], targets=[trow()], users=BASEU))
add("cl_weight_old_zero", "classify", dict(valid=[frow(weightage=25)], targets=[trow(weightage=0)], users=BASEU))
add("cl_weight_int_float", "classify", dict(valid=[frow(weightage=20.0)], targets=[trow()], users=BASEU))
for fld, new, old in (("method", "less", "more"), ("unit", "RM", "%"), ("category", "Sales", ""), ("description", "New words", "Old words"),
                      ("focus", "Retail", None)):
    add("cl_field_" + fld, "classify", dict(valid=[frow(**{fld: new})], targets=[trow(**{fld: old})], users=BASEU))
add("cl_field_none_vs_empty", "classify", dict(valid=[frow(category=None, description="")], targets=[trow(category="", description=None)], users=BASEU))
add("cl_field_to_none", "classify", dict(valid=[frow(category="")], targets=[trow(category="Old")], users=BASEU))
add("cl_all_changes", "classify", dict(valid=[frow(target=1, weightage=30, method="less", unit="RM", category="A", description="B", focus="C", approver_ids=[8])],
                                       targets=[trow()], chain=[dict(kpi_target_id=1, approver_id=9, seq=1)], users=BASEU))
add("cl_mod_lm_to_matrix", "classify", dict(valid=[frow(approver_ids=[8])], targets=[trow()], chain=[dict(kpi_target_id=1, approver_id=9, seq=1)], users=BASEU))
add("cl_mod_matrix_to_lm", "classify", dict(valid=[frow(approver_ids=[9])], targets=[trow()], chain=[dict(kpi_target_id=1, approver_id=8, seq=1)], users=BASEU))
add("cl_mod_none_to_lm", "classify", dict(valid=[frow(approver_ids=[9])], targets=[trow()], users=BASEU))
add("cl_mod_lm_to_none", "classify", dict(valid=[frow(approver_ids=[])], targets=[trow()], chain=[dict(kpi_target_id=1, approver_id=9, seq=1)], users=BASEU))
add("cl_mod_unknown_name", "classify", dict(valid=[frow(approver_ids=[77])], targets=[trow()], chain=[dict(kpi_target_id=1, approver_id=9, seq=1)], users=BASEU))
add("cl_mod_two_step", "classify", dict(valid=[frow(approver_ids=[9, 8])], targets=[trow()], chain=[dict(kpi_target_id=1, approver_id=9, seq=1)], users=BASEU))
add("cl_mod_order", "classify", dict(valid=[frow(approver_ids=[9, 8])], targets=[trow()],
                                     chain=[dict(kpi_target_id=1, approver_id=8, seq=2), dict(kpi_target_id=1, approver_id=9, seq=1)], users=BASEU))
add("cl_mod_no_manager", "classify", dict(valid=[frow(approver_ids=[9])], targets=[trow()], chain=[dict(kpi_target_id=1, approver_id=8, seq=1)],
                                          users=[user(1, mgr=None), user(9, "Manager X", None), user(8, "Matrix Y", None)]))
add("cl_acted", "classify", dict(valid=[frow(target=1)], targets=[trow()], approvals=[dict(kpi_target_id=1)], users=BASEU))
add("cl_acted_twice", "classify", dict(valid=[frow(target=1)], targets=[trow()], approvals=[dict(kpi_target_id=1), dict(kpi_target_id=1)], users=BASEU))
add("cl_acted_other_line", "classify", dict(valid=[frow(target=1)], targets=[trow(), trow(2, kpi="Other")], approvals=[dict(kpi_target_id=2)], users=BASEU))
add("cl_bu", "classify", dict(valid=[frow(target=1)], targets=[trow(bu_kpi_id=4)], users=BASEU))
add("cl_bu_zero", "classify", dict(valid=[frow(target=1)], targets=[trow(bu_kpi_id=0)], users=BASEU))
add("cl_acted_and_bu", "classify", dict(valid=[frow(target=1)], targets=[trow(bu_kpi_id=4)], approvals=[dict(kpi_target_id=1)], users=BASEU))
add("cl_nr", "classify", dict(valid=[frow(), frow(2, kpi="Cost")], targets=[trow()], nr=[dict(cycle_id=5, subject_id=1, undone_at=None)], users=BASEU))
add("cl_nr_beats_acted", "classify", dict(valid=[frow(target=1)], targets=[trow(bu_kpi_id=4)], approvals=[dict(kpi_target_id=1)],
                                          nr=[dict(cycle_id=5, subject_id=1, undone_at=None)], users=BASEU))
add("cl_nr_undone", "classify", dict(valid=[frow(target=1)], targets=[trow()], nr=[dict(cycle_id=5, subject_id=1, undone_at="2026-11-20")], users=BASEU))
add("cl_nr_other_cycle", "classify", dict(valid=[frow(target=1)], targets=[trow()], nr=[dict(cycle_id=4, subject_id=1, undone_at=None)], users=BASEU))
add("cl_nr_other_person", "classify", dict(valid=[frow(), frow(2, 2)], nr=[dict(cycle_id=5, subject_id=2, undone_at=None)], users=BASEU))
add("cl_other_cycle_target", "classify", dict(valid=[frow(target=1)], targets=[trow(cycle_id=4)], users=BASEU))
add("cl_other_person_target", "classify", dict(valid=[frow(target=1)], targets=[trow(sid=2)], users=BASEU))
add("cl_name_case", "classify", dict(valid=[frow(kpi="sales", target=1)], targets=[trow()], users=BASEU))
add("cl_two_people", "classify", dict(valid=[frow(), frow(2, 2, target=5)], targets=[trow(), trow(2, 2)], users=BASEU))
add("cl_two_lines_same_person", "classify", dict(valid=[frow(), frow(2, kpi="Cost", weightage=10)], targets=[trow(), trow(2, kpi="Cost")], users=BASEU))
add("cl_other_cycle_arg", "classify", dict(valid=[frow(target=1)], targets=[trow(cycle_id=7)], users=BASEU), cycle=7)
add("cl_current_keeps_all_lines", "classify", dict(valid=[frow()], targets=[trow(), trow(2, kpi="Cost"), trow(3, kpi="Ops", bu_kpi_id=2)], users=BASEU))
for n in (0, 1, 500, 501, 1000, 1001):
    cases.append(dict(id="in_%d" % n, kind="in", n=n))

# ---------------- matches ----------------
U1 = [user(1), user(2), user(3, co="Unit Two"), user(4, co="Unit Three"), user(9, "Manager X", None)]
ORG = [dict(business_group="BG1", company="Unit One"), dict(business_group="BG1", company="Unit Two"),
       dict(business_group="BG1", company="Unit Three"), dict(business_group="BG2", company="Other Unit")]
PAT1 = setup(1, "PAT", co="Unit One")
PAT2 = setup(2, "PAT", co="Unit Two")


def mw(**kw):
    w = dict(users=U1, orgUnits=ORG, valid=[frow()])
    w.update(kw)
    return w


def m(id_, w, me=True, **kw):
    add(id_, "matches", w, me=me, **kw)


m("m_nothing_to_match", mw(valid=[frow(kpi="Sales")], state=[False, "closed note"]))
m("m_all_skipped", mw(valid=[frow()], targets=[trow(bu_kpi_id=3)], bu=[PAT1]))
m("m_note_open", mw(valid=[frow(kpi="PAT")], bu=[PAT1], state=[True, "Open until the Department Review starts."]))
m("m_own_name", mw(valid=[frow(kpi="PAT")], bu=[PAT1]))
m("m_own_name_no_me", mw(valid=[frow(kpi="PAT")], bu=[PAT1]), me=False)
m("m_own_focus", mw(valid=[frow(kpi="PAT · Retail", base_name="PAT", focus="Retail")], bu=[PAT1]))
m("m_own_case_fold", mw(valid=[frow(kpi="pat ", base_name="  Pat")], bu=[PAT1]))
m("m_own_alias", mw(valid=[frow(kpi="Planned Attain", base_name="Planned Attain")], bu=[PAT1],
                    aliases=[dict(business_group="BG1", alias_key="planned attain", into_name="PAT")]))
m("m_alias_not_in_unit", mw(valid=[frow(kpi="Planned Attain", base_name="Planned Attain")], bu=[PAT2],
                            aliases=[dict(business_group="BG1", alias_key="planned attain", into_name="PAT")]))
m("m_same_scale", mw(valid=[frow(kpi="PAT")], bu=[setup(1, "PAT", target=100)]))
m("m_diff_scale", mw(valid=[frow(kpi="PAT")], bu=[setup(1, "PAT", target=90)]))
m("m_diff_unit", mw(valid=[frow(kpi="PAT")], bu=[setup(1, "PAT", target=100, unit="RM")]))
m("m_same_scale_unit_none", mw(valid=[frow(kpi="PAT", unit="")], bu=[setup(1, "PAT", target=100, unit=None)]))
m("m_weight_own", mw(valid=[frow(kpi="PAT")], bu=[setup(1, "PAT", weight_mode="own")]))
m("m_weight_grade", mw(valid=[frow(kpi="PAT")], bu=[setup(1, "PAT", weight_mode="grade")], weights={"1": 15}))
m("m_weight_fixed", mw(valid=[frow(kpi="PAT")], bu=[setup(1, "PAT", weight_mode="one", weight=12.5)]))
m("m_weight_fixed_none", mw(valid=[frow(kpi="PAT")], bu=[PAT1], weights={"1": None}))
m("m_why_closed", mw(valid=[frow(kpi="PAT")], bu=[PAT1], state=[False, "BU KPIs read only."]))
m("m_why_closed_beats_locked", mw(valid=[frow(kpi="PAT")], bu=[PAT1], targets=[trow(kpi="PAT")], locked=[1], state=[False, "x"]))
m("m_why_locked", mw(valid=[frow(kpi="PAT")], bu=[PAT1], targets=[trow(kpi="PAT")], locked=[1]))
m("m_not_locked_other_line", mw(valid=[frow(kpi="PAT")], bu=[PAT1], targets=[trow(kpi="PAT")], locked=[2]))
m("m_why_rule", mw(valid=[frow(kpi="PAT")], bu=[setup(1, "PAT", carriers="everyone")], notCovers=[1]))
m("m_rule_covers_ok", mw(valid=[frow(kpi="PAT")], bu=[setup(1, "PAT", carriers="everyone")]))
m("m_rule_pick_ok", mw(valid=[frow(kpi="PAT")], bu=[setup(1, "PAT", carriers="pick")], notCovers=[1]))
m("m_rule_holders_ok", mw(valid=[frow(kpi="PAT")], bu=[setup(1, "PAT", carriers="holders")], notCovers=[1]))
m("m_why_band", mw(valid=[frow(kpi="PAT")], bu=[PAT1], weights={"1": None}))
m("m_why_clash", mw(valid=[frow(kpi="Planned Attain", base_name="Planned Attain")], bu=[PAT1], targets=[trow(kpi="PAT")],
                    aliases=[dict(business_group="BG1", alias_key="planned attain", into_name="PAT")]))
m("m_clash_not_renamed", mw(valid=[frow(kpi="PAT")], bu=[PAT1], targets=[trow(kpi="PAT")]))
m("m_clash_holds_by_valid", mw(valid=[frow(kpi="Planned Attain", base_name="Planned Attain"), frow(2, kpi="PAT")], bu=[PAT1],
                               aliases=[dict(business_group="BG1", alias_key="planned attain", into_name="PAT")]))
m("m_clash_other_person", mw(valid=[frow(kpi="Planned Attain", base_name="Planned Attain")], bu=[PAT1], targets=[trow(sid=2, kpi="PAT")],
                             aliases=[dict(business_group="BG1", alias_key="planned attain", into_name="PAT")]))
# cross-unit
XU = dict(bu=[PAT1, PAT2])
m("m_cross_name", mw(valid=[frow(kpi="PAT: Unit Two", base_name="PAT: Unit Two")], **XU))
m("m_cross_name_exact_root", mw(valid=[frow(kpi="PAT", base_name="PAT", description="follow Unit Two")], **XU))
m("m_cross_focus", mw(valid=[frow(kpi="PAT", base_name="PAT", focus="Unit Two")], **XU))
m("m_cross_description_case", mw(valid=[frow(kpi="PAT", base_name="PAT", description="follows   unit  TWO closely")], **XU))
m("m_cross_no_me", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")], **XU), me=False)
m("m_cross_word_boundary", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Twox")], **XU))
m("m_cross_digit_boundary", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two2")], **XU))
m("m_cross_display_name", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Alpha Two")], display={"BG1|Unit Two": "Alpha Two"}, **XU))
m("m_cross_hris_name", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")], display={"BG1|Unit Two": "Alpha Two"}, **XU))
m("m_cross_qualifier", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Starken 2")], bu=[PAT1, setup(2, "PAT: Starken 2", co="Unit Two")]))
m("m_cross_variant_exact", mw(valid=[frow(kpi="PAT: Starken 2", base_name="PAT: Starken 2", description="Unit Two")],
                              bu=[PAT1, PAT2, setup(3, "PAT: Starken 2", co="Unit Two")]))
m("m_cross_pick_named_variants", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two and Starken 2 and Starken 3")],
                                    bu=[PAT1, PAT2, setup(3, "PAT: Starken 2", co="Unit Two"), setup(4, "PAT: Starken 3", co="Unit Two")]))
m("m_cross_root_when_variants_unnamed", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")],
                                           bu=[PAT1, PAT2, setup(3, "PAT: Starken 2", co="Unit Two")]))
m("m_cross_only_variants", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")], bu=[PAT1, setup(3, "PAT: Starken 2", co="Unit Two"),
                                                                                                  setup(4, "PAT: Starken 3", co="Unit Two")]))
m("m_cross_in_root_alias", mw(valid=[frow(kpi="Planned Attain", base_name="Planned Attain", description="Unit Two")], **XU,
                              aliases=[dict(business_group="BG1", alias_key="planned attain", into_name="PAT")]))
m("m_cross_guest_clash", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")], **XU, guest={"2": "They already carry PAT."}))
m("m_cross_guest_refused", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")], **XU, guest={"2": "Their grade is outside it."}))
m("m_cross_locked", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")], **XU, targets=[trow(kpi="PAT")], locked=[1], guest={"2": "x"}))
m("m_cross_guest_args", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two", weightage=15.5), frow(2, kpi="Cost", weightage=10, base_name="Cost"),
                                  frow(3, kpi="Ops", weightage=30, base_name="Ops")], **XU,
                           targets=[trow(kpi="Old", weightage=12.5, tid=1), trow(2, kpi="Gone", weightage=7.25)]))
m("m_cross_held_excludes_self", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")], **XU, targets=[trow(kpi="PAT", weightage=40), trow(2, kpi="Cost", weightage=25)]))
m("m_cross_two_units_variant_for_both", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two and Unit Three")],
                                           bu=[PAT1, PAT2, setup(5, "PAT", co="Unit Three"), setup(6, "PAT: Unit Two & Unit Three", co="Unit Two")]))
m("m_cross_two_units_two_variants", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two and Unit Three")],
                                       bu=[PAT1, PAT2, setup(5, "PAT", co="Unit Three"), setup(6, "PAT: Unit Two & Unit Three", co="Unit Two"),
                                           setup(7, "PAT: Unit Three & Unit Two", co="Unit Three")]))
m("m_cross_two_units_no_variant", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two and Unit Three")],
                                     bu=[PAT1, PAT2, setup(5, "PAT", co="Unit Three")]))
m("m_cross_own_and_other_named", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit One and Unit Two")], **XU))
m("m_cross_own_named_no_own_setup", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit One and Unit Two")], bu=[PAT2]))
m("m_cross_own_only_named", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit One")], **XU))
m("m_cross_first_field_wins", mw(valid=[frow(kpi="PAT", base_name="PAT", focus="Unit Three", description="Unit Two")],
                                 bu=[PAT1, PAT2, setup(5, "PAT", co="Unit Three")]))
m("m_cross_name_field_first", mw(valid=[frow(kpi="PAT: Unit Two", base_name="PAT: Unit Two", focus="Unit Three", description="Unit Three")],
                                 bu=[PAT1, PAT2, setup(5, "PAT", co="Unit Three")]))
m("m_cross_named_not_for_this_root", mw(valid=[frow(kpi="Cost", base_name="Cost", description="Unit Two")], **XU))
m("m_cross_new_from_library", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Three")], bu=[PAT1, PAT2], library=[lib(1, "PAT")]))
m("m_cross_new_bu_here", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Three")], bu=[PAT1], library=[lib(1, "PAT", co="Unit Three")]))
m("m_cross_new_other_unit_template", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Three")], bu=[PAT1], library=[lib(1, "PAT", co="Unit Two")]))
m("m_cross_new_cycle_refused", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Three")], bu=[PAT1], library=[lib(1, "PAT")],
                                  cycleWhy="Setup is closed."))
m("m_cross_xnone", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Three")], bu=[PAT1]))
m("m_cross_xnone_two_units", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two and Unit Three")], bu=[PAT1]))
m("m_cross_library_inactive", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Three")], bu=[PAT1], library=[lib(1, "PAT", active=0)]))
m("m_cross_library_not_bu", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Three")], bu=[PAT1], library=[lib(1, "PAT", bu=0)]))
m("m_cross_library_other_group", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Three")], bu=[PAT1], library=[lib(1, "PAT", bg="BG2")]))
m("m_cross_unit_from_people", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Five")], bu=[PAT1],
                                 users=U1 + [user(5, co="Unit Five")], orgUnits=ORG))
m("m_cross_unit_from_people_left", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Five")], bu=[PAT1],
                                      users=U1 + [user(5, co="Unit Five", left_at="2026-01-01")], orgUnits=ORG))
m("m_cross_unit_from_people_admin", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Five")], bu=[PAT1],
                                       users=U1 + [user(5, co="Unit Five", role="admin")], orgUnits=ORG))
m("m_cross_unit_from_setup", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Six")], bu=[PAT1, setup(8, "PAT", co="Unit Six")]))
m("m_cross_unit_blank_company", mw(valid=[frow(kpi="PAT", base_name="PAT", description="anything")], bu=[PAT1], orgUnits=ORG + [dict(business_group="BG1", company=" ")]))
m("m_cross_other_cycle_setup", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")], bu=[PAT1, setup(2, "PAT", co="Unit Two", cycle_id=4)],
                                  library=[lib(1, "PAT")]))
m("m_cross_prefers_over_own", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")], **XU))
# another group named
m("m_xgroup", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Other Unit")], bu=[PAT1]))
m("m_xgroup_focus", mw(valid=[frow(kpi="PAT", base_name="PAT", focus="Other Unit")], bu=[PAT1]))
m("m_xgroup_display", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Beta Unit")], bu=[PAT1], display={"BG2|Other Unit": "Beta Unit"}))
m("m_xgroup_not_a_root", mw(valid=[frow(kpi="Cost", base_name="Cost", description="Other Unit")], bu=[PAT1]))
m("m_xgroup_root_of_variant_name", mw(valid=[frow(kpi="PAT: Variant", base_name="PAT: Variant", description="Other Unit")], bu=[PAT1]))
m("m_xgroup_base_key_in_roots", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Other Unit")], bu=[PAT1]))
m("m_xgroup_no_me", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Other Unit")], bu=[PAT1]), me=False)
m("m_xgroup_own_group_unit_not_xgroup", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit One")], bu=[PAT1], orgUnits=ORG + [dict(business_group="BG2", company="Unit One")]))
m("m_xgroup_library_root", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Other Unit")], bu=[], library=[lib(1, "PAT")]))
# own unit, library
BUN = {"1": ["pat"]}
m("m_lib_new_own", mw(valid=[frow(kpi="PAT", base_name="PAT")], library=[lib(1, "PAT")], buNames=BUN))
m("m_lib_new_own_no_me", mw(valid=[frow(kpi="PAT", base_name="PAT")], library=[lib(1, "PAT")], buNames=BUN), me=False)
m("m_lib_new_own_bu_here", mw(valid=[frow(kpi="PAT", base_name="PAT")], library=[lib(1, "PAT", co="Unit One")], buNames=BUN))
m("m_lib_new_own_other_template", mw(valid=[frow(kpi="PAT", base_name="PAT")], library=[lib(1, "PAT", co="Unit Two")], buNames=BUN))
m("m_lib_new_own_cycle_refused", mw(valid=[frow(kpi="PAT", base_name="PAT")], library=[lib(1, "PAT")], buNames=BUN, cycleWhy="Setup is closed."))
m("m_lib_not_bu_name", mw(valid=[frow(kpi="PAT", base_name="PAT")], library=[lib(1, "PAT")], buNames={"1": ["cost"]}))
m("m_lib_no_bu_names", mw(valid=[frow(kpi="PAT", base_name="PAT")], library=[lib(1, "PAT")]))
m("m_lib_only_variant_exists", mw(valid=[frow(kpi="PAT", base_name="PAT")], library=[lib(1, "PAT")], buNames=BUN, bu=[setup(3, "PAT: Starken 2", co="Unit One")]))
m("m_lib_only_not_in_library", mw(valid=[frow(kpi="PAT", base_name="PAT")], buNames=BUN))
m("m_lib_only_no_me_lib", mw(valid=[frow(kpi="PAT", base_name="PAT")], library=[lib(1, "PAT")], buNames=BUN, bu=[setup(3, "PAT: Starken 2", co="Unit One")]), me=False)
m("m_lib_bu_names_per_person", mw(valid=[frow(kpi="PAT", base_name="PAT"), frow(2, 2, kpi="PAT", base_name="PAT")], library=[lib(1, "PAT")],
                                  buNames={"1": ["pat"], "2": ["cost"]}))
m("m_lib_two_groups", mw(valid=[frow(kpi="PAT", base_name="PAT"), frow(2, 4, kpi="PAT", base_name="PAT", business_group="BG2", company="Other Unit")],
                         users=U1[:2] + [user(4, bg="BG2", co="Other Unit")] + [U1[-1]], library=[lib(1, "PAT"), lib(2, "PAT", bg="BG2")], buNames={"1": ["pat"], "4": ["pat"]}))
# new groups: targets
nw = [frow(i, i, kpi="PAT", base_name="PAT", target=t) for i, t in ((1, 100), (2, 100), (3, 90))]
m("m_group_default", mw(valid=nw, users=[user(1), user(2), user(3), user(9, "Manager X", None)], library=[lib(1, "PAT")], buNames={"1": ["pat"], "2": ["pat"], "3": ["pat"]}))
nw2 = [frow(i, i, kpi="PAT", base_name="PAT", target=t) for i, t in ((1, 100), (2, 90))]
m("m_group_tie", mw(valid=nw2, library=[lib(1, "PAT")], buNames={"1": ["pat"], "2": ["pat"]}))
nw3 = [frow(i, i, kpi="PAT", base_name="PAT", target=t, unit=u) for i, (t, u) in ((1, (100, "%")), (2, (100, "RM")), (3, (100, "%")), (4, (80, "%")))]
m("m_group_sigs_units", mw(valid=nw3, users=[user(i) for i in (1, 2, 3, 4)] + [user(9, "Manager X", None)], library=[lib(1, "PAT")], buNames={str(i): ["pat"] for i in (1, 2, 3, 4)}))
nw4 = [frow(i, i, kpi="PAT", base_name="PAT", method=mt, threshold=th, target=None) for i, (mt, th) in ((1, ("more", 10)), (2, ("less", 10)), (3, ("more", 10)))]
m("m_group_sig_method", mw(valid=nw4, users=[user(i) for i in (1, 2, 3)] + [user(9, "Manager X", None)], library=[lib(1, "PAT")], buNames={str(i): ["pat"] for i in (1, 2, 3)}))
m("m_group_two_kpis", mw(valid=[frow(1, 1, kpi="PAT", base_name="PAT"), frow(2, 1, kpi="Margin", base_name="Margin")], library=[lib(1, "PAT"), lib(2, "Margin")],
                         buNames={"1": ["pat", "margin"]}))
m("m_group_cross_new_two_units", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two and Unit Three")], bu=[PAT1], library=[lib(1, "PAT")]))
# sorting
m("m_sort_kinds", mw(valid=[frow(1, 1, kpi="PAT", base_name="PAT", description="Unit Three"), frow(2, 2, kpi="PAT", base_name="PAT"),
                            frow(3, 1, kpi="Zed", base_name="Zed", description="Unit Two"), frow(4, 2, kpi="Cost", base_name="Cost", description="Other Unit")],
                     bu=[PAT1, PAT2, setup(3, "Zed", co="Unit Two"), setup(4, "Cost", co="Unit One")], library=[lib(1, "PAT")]))
m("m_sort_within_kind", mw(valid=[frow(1, 2, kpi="PAT", base_name="PAT", eid="P0002"), frow(2, 1, kpi="PAT", base_name="PAT", eid="P0001"),
                                  frow(3, 1, kpi="Alpha", base_name="Alpha", eid="P0001")], bu=[PAT1, setup(2, "Alpha", co="Unit One")]))
m("m_sort_by_unit", mw(valid=[frow(1, 1, kpi="PAT", base_name="PAT", description="Unit Two"), frow(2, 2, kpi="PAT", base_name="PAT", description="Unit Three")],
                       bu=[PAT1, PAT2, setup(5, "PAT", co="Unit Three")]))
m("m_skip_rows_ignored", mw(valid=[frow(1, 1, kpi="PAT", base_name="PAT"), frow(2, 2, kpi="PAT", base_name="PAT")], bu=[PAT1],
                            targets=[trow(1, 2, kpi="PAT", bu_kpi_id=9)]))
m("m_snippet_description", mw(valid=[frow(kpi="PAT", base_name="PAT", description="  follows   Unit Two\nplease ")], **XU))
m("m_snippet_focus", mw(valid=[frow(kpi="PAT", base_name="PAT", focus="Unit Two")], **XU))
m("m_snippet_name", mw(valid=[frow(kpi="PAT: Unit Two", base_name="PAT: Unit Two")], **XU))
m("m_people_missing_unit_names", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")], bu=[PAT1, PAT2], display={"BG1|Unit One": "Alpha One"}))
m("m_info_item_shape", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Three")], bu=[PAT1]))
m("m_weight_in_after_uses_file", mw(valid=[frow(1, 1, kpi="PAT", base_name="PAT", description="Unit Two", weightage=10), frow(2, 1, kpi="Cost", base_name="Cost", weightage=33.5)],
                                    **XU, targets=[trow(3, 1, kpi="Legacy", weightage=0)]))
m("m_after_acted_row_keeps_current", mw(valid=[frow(1, 1, kpi="PAT", base_name="PAT", description="Unit Two"), frow(2, 1, kpi="Cost", base_name="Cost", weightage=44)], **XU,
                                         targets=[trow(3, 1, kpi="Cost", weightage=5)], approvals=[dict(kpi_target_id=3)]))
m("m_after_focus_base", mw(valid=[frow(1, 1, kpi="PAT", base_name="PAT", description="Unit Two")], **XU,
                           targets=[trow(3, 1, kpi="PAT · Retail", focus="Retail", weightage=5), trow(4, 1, kpi="Cost", weightage=6)]))
m("m_ids_chunk_people", mw(valid=[frow(i, i, kpi="Cost", base_name="Cost") for i in range(1, 6)], users=[user(i) for i in range(1, 6)] + [user(9, "Manager X", None)]))

# ---- added after the first mutant sweep ----
m("m_cross_org_only_unit", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Seven")], bu=[PAT1], library=[lib(1, "PAT")],
                              orgUnits=ORG + [dict(business_group="BG1", company="Unit Seven")]))
m("m_dup_setup_keys", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")], bu=[PAT1, setup(7, "pat", co="Unit Two"), setup(3, "PAT", co="Unit Two")]))
m("m_xgroup_root_only_other_group", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Other Unit")], bu=[setup(1, "PAT", co="Other Unit", bg="BG2")]))
m("m_xgroup_variant_root_other_group", mw(valid=[frow(kpi="PAT: Variant", base_name="PAT: Variant", description="Other Unit")],
                                          bu=[setup(1, "PAT", co="Other Unit", bg="BG2")]))
DSP = {"BG1|Unit Two": "apple Two", "BG1|Unit Three": "Banana Three"}
m("m_xnone_units_order", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Banana Three and apple Two")], bu=[PAT1], display=DSP))
m("m_targets_order", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Banana Three and apple Two")], bu=[PAT1, PAT2, setup(5, "PAT", co="Unit Three")], display=DSP))
m("m_own_named_stale_across_roots", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Starken 1 Zed")],
                                       bu=[setup(1, "PAT: Starken 1", co="Unit One"), setup(2, "Plan", co="Unit One"), setup(3, "Plan: Zed", co="Unit Two")],
                                       aliases=[dict(business_group="BG1", alias_key="pat", into_name="Plan")]))
m("m_xnone_alias_gkey", mw(valid=[frow(kpi="Planned Attain", base_name="Planned Attain", description="Unit Three")], bu=[PAT1], library=[],
                           aliases=[dict(business_group="BG1", alias_key="planned attain", into_name="PAT")]))
m("m_variant_single_target", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two")], bu=[PAT1, PAT2, setup(3, "PAT: Unit Two & Plus", co="Unit Two")]))
m("m_variant_other_company", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two and Unit Three")],
                                bu=[PAT1, PAT2, setup(5, "PAT", co="Unit Three"), setup(6, "PAT: Unit Two & Unit Three", co="Unit One")]))
m("m_xgroup_hris_name", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Other Unit")], bu=[PAT1], display={"BG2|Other Unit": "Beta Unit"}))
m("m_lib_variant_row_rk0", mw(valid=[frow(kpi="PAT: Starken 2", base_name="PAT: Starken 2")], bu=[PAT1], library=[lib(1, "PAT: Starken 2")], buNames={"1": ["pat: starken 2"]}))
m("m_weight_fixed_blank_weight", mw(valid=[frow(kpi="PAT")], bu=[setup(1, "PAT", weight_mode="one", weight=None)]))
m("m_info_unit_display", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Three")], bu=[PAT1], display={"BG1|Unit Three": "Banana Three"}))
m("m_two_people_bu_names_once", mw(valid=[frow(1, 1, kpi="PAT", base_name="PAT"), frow(2, 1, kpi="Margin", base_name="Margin"), frow(3, 2, kpi="PAT", base_name="PAT")],
                                   library=[lib(1, "PAT"), lib(2, "Margin")], buNames={"1": ["pat", "margin"], "2": ["pat"]}))
m("m_lib_template_lowest_id", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Three")], bu=[PAT1],
                                 library=[lib(9, "PAT", co="Unit Four"), lib(2, "pat", co="Unit Two")], orgUnits=ORG + [dict(business_group="BG1", company="Unit Four")]))

# ---- Opus review fixes (11 Dec): the guards the first sweep left without a case ----
BLANK = dict(business_group="BG1", company=" ")
m("m_blank_org_unit_named", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Nine")], bu=[PAT1], library=[lib(1, "PAT")],
                               orgUnits=ORG + [BLANK], display={"BG1| ": "Unit Nine"}))
m("m_blank_setup_company_named", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Starken 9")],
                                    bu=[PAT1, setup(3, "PAT: Starken 9", co=" ")]))
m("m_blank_other_group_unit", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Gamma")], bu=[setup(1, "PAT", co="Other Unit", bg="BG2")],
                                 orgUnits=ORG + [dict(business_group="BG2", company=" ")], display={"BG2| ": "Gamma"}))
m("m_xgroup_units_sorted_by_display", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Other Unit and Zeta")], bu=[setup(1, "PAT", co="Other Unit", bg="BG2")],
                                         orgUnits=ORG + [dict(business_group="BG2", company="Alpha Unit")], display={"BG2|Alpha Unit": "Zeta"}))
m("m_pick_setup_sorted_by_key", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two alpha Beta")],
                                   bu=[PAT1, setup(3, "PAT: alpha", co="Unit Two"), setup(4, "PAT: Beta", co="Unit Two")]))
m("m_variant_names_display", mw(valid=[frow(kpi="PAT", base_name="PAT", description="Unit Two and Unit Three")],
                                bu=[PAT1, PAT2, setup(5, "PAT", co="Unit Three"), setup(6, "PAT: Alpha Two & Unit Three", co="Unit Two")], display={"BG1|Unit Two": "Alpha Two"}))
m("m_lib_row_uses_root_key", mw(valid=[frow(kpi="PAT: Retail", base_name="PAT: Retail", description="Unit Two")], bu=[PAT1], library=[lib(1, "PAT")]))

# ---- Python 3.11 pin (float sum): the other lines' weights total 99.995 on 3.11, 99.99499999999999 on 3.12+ (guest's `total`)
m("m_float_sum_py311_other_weights", mw(valid=[frow(1, 1, kpi="PAT: Unit Two", base_name="PAT: Unit Two"), frow(2, 1, kpi="X1", base_name="X1", weightage=6.35),
                                             frow(3, 1, kpi="X2", base_name="X2", weightage=4.488), frow(4, 1, kpi="X3", base_name="X3", weightage=89.157)], **XU))

json.dump({"comment": "Mid-Year slice 13a cases: synthetic worlds only. The fixture is derived by slice_midyear_13a.py.", "cases": cases},
          open(os.path.join(HERE, "cases-midyear-13a.json"), "w"), indent=1)
print(len(cases), "cases")
