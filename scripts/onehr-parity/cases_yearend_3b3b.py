"""Writes cases-yearend-3b3b.json: synthetic worlds for yearend_3b3b.py (Talent Box Round 2's read model: the unit list of a business
group, the pushed units, the Round 1 record, the BG CEO's Round 2 view and steps, the curve block, the agent's words, the Round 1 card
transform), each tagged with the guard it pins. Run once after an edit. Synthetic names only. Today is Thu 10 Dec 2026 12:00 MYT."""
import json
import os

import cases_yearend_3b1 as b1
from cases_yearend_3b1 import C, DB, FUT, LOCK, P, PAST, R, ST, U

HERE = os.path.dirname(os.path.abspath(__file__))
CASES = []
CTX = {"$ctx": 0}
LATE = "2026-12-10 17:00:00"          # UTC: 01:00 MYT on the 11th
USERS = [{"id": 1, "role": "admin", "admin_bg": None, "bgceo_bg": None, "full_name": "Super One"},
         {"id": 2, "role": "admin", "admin_bg": "BGA", "bgceo_bg": None, "full_name": "Admin Two"},
         {"id": 3, "role": "user", "admin_bg": None, "bgceo_bg": "BGA", "full_name": "Ceo Mid", "company": "CoA", "business_group": "BGA"},
         {"id": 4, "role": "user", "admin_bg": None, "bgceo_bg": "BGB", "full_name": "Ceo Other", "company": "CoE", "business_group": "BGB"},
         {"id": 5, "role": "user", "admin_bg": None, "bgceo_bg": None, "full_name": "Plain Five"},
         {"id": 6, "role": "admin", "admin_bg": None, "bgceo_bg": "BGA", "full_name": "Admin Ceo Six"},
         {"id": 7, "role": "user", "admin_bg": None, "bgceo_bg": "", "full_name": "Blank Seven"}]


def pop(*spec):
    """(id, company, bg, extra) rows; an id may repeat the shape"""
    out = []
    for s in spec:
        i, co, bg = s[:3]
        out.append(dict({"id": i, "role": "user", "company": co, "business_group": bg, "full_name": "P%d" % i}, **(s[3] if len(s) > 3 else {})))
    return out


POPU = pop((11, "CoA", "BGA"), (12, "CoA", "BGA"), (13, "CoB", "BGA"), (14, "CoC", "BGA"), (15, "CoD", "BGA"), (16, "CoE", "BGB"),
           (17, None, "BGA"), (18, "CoA", "BGA", {"role": "admin"}), (19, "CoA", "BGA", {"left_at": "2026-01-01"}),
           (20, "CoB", "BGA", {"bgceo_bg": "BGB"}), (21, "", "BGA"))


def rd(i, co, **kw):
    return R(i, co, **dict(dict(actual=5.0, mode="bgceo", due_at=FUT, curve_before="normal", curve_after="positive"), **kw))


CYCLES = [{"id": i, "code": "SYN-%d" % i, "name": "Synthetic cycle %d" % i} for i in (P, C, 98, 99)]   # live FKs: a release, a figure or a session names a cycle


def W(rounds=(), **t):
    return dict({"users": USERS + POPU, "tb_rounds": list(rounds), "cycles": CYCLES}, **t)


STATES = W([rd(1, "CoA"), rd(2, "CoB", due_at=PAST), rd(3, "CoC", locked_at=LOCK), rd(4, "CoD", mode="admin", due_at=None)])
PUSH = W([rd(1, "CoA", r1_taken_at="2026-12-09 20:00:00"), rd(2, "CoB", due_at=PAST), rd(3, "CoC", locked_at="2026-12-09 20:00:00"),
          rd(4, "CoD", mode="admin", due_at=None)],
         tb_round1_marks=[{"round_id": 1, "subject_id": 11, "perf_band": "ME", "pot_band": "Mid", "category": "Solid Core"},
                          {"round_id": 1, "subject_id": 12, "perf_band": "AE", "pot_band": "High", "category": None}])
NOPUSH = W([rd(1, "CoA", mode="admin", due_at=None)])


def case(cid, guards, calls, world=None, stubs=None, ctx=None):
    CASES.append({"id": cid, "guards": guards, "world": world if world is not None else STATES, "stubs": dict(ST, **(stubs or {})),
                  "ctx": ctx or b1.ctx(None, None), "calls": calls})


def call(fn, *args, **kw):
    return dict({"fn": fn, "args": list(args)}, **kw)


def one(cid, guards, fn, *args, world=None, stubs=None, ctx=None, **kw):
    case(cid, guards, [call(fn, *args, **kw)], world, stubs, ctx)


# ---------------- _tb_rounds_for_bg
RB = lambda bg="BGA", p=P: call("_tb_rounds_for_bg", DB, p, bg)   # noqa: E731
one("rb-states", ["rb-states", "rb-hold", "rb-counts", "rb-order", "rb-people", "rb-pop-admin", "rb-pop-left", "rb-pop-bgceo-seat",
                  "rb-pop-nocompany", "rb-label"], "_tb_rounds_for_bg", DB, P, "BGA")
one("rb-waiting", ["rb-hold", "rb-shifted", "rb-curve-null"], "_tb_rounds_for_bg", DB, P, "BGA",
    world=W([rd(1, "CoA", mode=None, due_at=None), rd(2, "CoB", mode=None, due_at=None, curve_after="normal"),
             rd(4, "CoD", actual=None, mode="bgceo", curve_before=None, curve_after="positive")]))
one("rb-shifted-null", ["rb-shifted", "rb-curve-null", "rb-shifted-null"], "_tb_rounds_for_bg", DB, P, "BGA",
    world=W([rd(1, "CoA", curve_before=None, curve_after="normal"), rd(2, "CoB", curve_before="normal", curve_after=None),
             rd(3, "CoC", curve_before=None, curve_after=None), rd(4, "CoD", curve_before="", curve_after="")]))
# The real participant rule (calibration_population_sql): five people left out of the unit list and the counts, each alone in a unit of its
# own (so a rule that lets one in makes the unit appear); CoX0 is an ordinary participant. Cycle 1 is the live seed's active cycle.
XU = pop((31, "CoX0", "BGA"), (32, "CoX1", "BGA", {"job_grade": "H"}), (33, "CoX2", "BGA", {"is_demo": 1}), (34, "CoX3", "BGA"),
         (35, "CoX4", "BGA"), (36, "CoX5", "BGA", {"confirmation_date": None}))
XW = W([rd(1, "CoA")], users=USERS + POPU + XU,
       offline_results=[{"scope": "pmtm", "cycle_id": 1, "subject_id": 34, "perf_band": "ME", "pot_band": "Mid", "status": "current"},
                        {"scope": "pmtm", "cycle_id": 1, "subject_id": 36, "perf_band": "ME", "pot_band": "Mid", "status": "replaced"}],
       cycle_participants=[{"cycle_id": 1, "subject_id": 35, "mode": "remove"}])
one("rb-pop-excluded", ["rb-pop-incl", "rb-pop-grade-h", "rb-pop-demo", "rb-pop-offline", "rb-pop-removed", "rb-pop-role"], "_tb_rounds_for_bg", DB, P, "BGA", world=XW)
# the other side of each rule: an admin's add beats the role, a replaced offline row and a past remove do not count, a leaver is out whatever
XW2 = W([rd(1, "CoA")], users=USERS + POPU + pop((41, "CoY1", "BGA", {"confirmation_date": None}), (42, "CoY2", "BGA", {"confirmation_date": None, "user_role_id": 1}),
                                                 (43, "CoY3", "BGA", {"user_role_id": 2}), (44, "CoY4", "BGA", {"job_grade": "13"}),
                                                 (45, "CoY5", "BGA", {"confirmation_date": "2099-01-01"}), (46, "CoY6", "BGA", {"years_of_service": 3})),
        cycle_participants=[{"cycle_id": 1, "subject_id": 41, "mode": "add"}],
        offline_results=[{"scope": "pmtm", "cycle_id": 1, "subject_id": 44, "perf_band": "ME", "pot_band": "Mid", "status": "taken back"},
                         {"scope": "other", "cycle_id": 1, "subject_id": 46, "perf_band": "ME", "pot_band": "Mid", "status": "current"}])
one("rb-pop-roles", ["rb-pop-add", "rb-pop-role", "rb-pop-role-given", "rb-pop-offline-status"], "_tb_rounds_for_bg", DB, P, "BGA", world=XW2)
# Fix round 4 (Opus review 12 Dec, finding 1): the cycle minimum grade, the unit exclusions, the service switch, the Grade H trim and a blank
# confirmation date, each person alone in a unit of their own (a rule that lets one in makes the unit appear). Cycle 1 is the live seed's active cycle.
PW = lambda rows, **t: W([rd(1, "CoA")], users=USERS + pop(*rows), **t)   # noqa: E731
RBA = call("_tb_rounds_for_bg", DB, P, "BGA")
case("rb-pop-min-grade", ["rb-pop-min-grade"], [{"exec": "UPDATE cycles SET min_job_grade=13 WHERE id=1"}, RBA],
     PW([(51, "CoG12", "BGA", {"job_grade": "12"}), (52, "CoG13", "BGA", {"job_grade": "13"}), (53, "CoG14", "BGA", {"job_grade": 14}),
         (54, "CoGGM", "BGA", {"job_grade": "GM"}), (55, "CoGBlank", "BGA", {"job_grade": ""}), (56, "CoGSpace", "BGA", {"job_grade": " 13"}),
         (57, "CoGNull", "BGA", {"job_grade": None}), (58, "CoG9", "BGA", {"job_grade": 9.0}), (59, "CoG15", "BGA", {"job_grade": 15.0}), (60, "CoG135", "BGA", {"job_grade": 13.5}),
         (49, "CoG14G", "BGA", {"job_grade": "14G"}),
         (47, "CoG135T", "BGA", {"job_grade": "13.5"}), (48, "CoG120T", "BGA", {"job_grade": "12.0"}), (50, "CoG130T", "BGA", {"job_grade": "13.0"})]))
case("rb-pop-no-min-grade", ["rb-pop-min-grade-none"], [RBA],
     PW([(51, "CoG12", "BGA", {"job_grade": "12"}), (54, "CoGGM", "BGA", {"job_grade": "GM"}), (57, "CoGNull", "BGA", {"job_grade": None})]))
case("rb-pop-unit-out", ["rb-pop-unit-out"], [RBA],
     PW([(61, "CoU1", "BGA", {"department": "Eng"}), (62, "CoU2", "BGA", {"department": " Sales "}), (63, "CoU3", "BGA", {"department": "Sales"}), (64, "CoU4", "BGA", {"department": None}),
         (65, "CoU5", "BGA"), (66, "CoU6", "BGA", {"department": "Ops"}), (67, "CoU7", "BGA", {"department": "Sales"}), (68, "CoU1", "BGB")],
        cycle_exclusions=[{"cycle_id": 1, "business_group": "BGA", "company": "CoU1", "department": ""},
                          {"cycle_id": 1, "business_group": "BGA", "company": "CoU2", "department": "Sales"},
                          {"cycle_id": 1, "business_group": "BGA", "company": "CoU3", "department": "Ops"},
                          {"cycle_id": 1, "business_group": "BGA", "company": "CoU4", "department": "Sales"},
                          {"cycle_id": C, "business_group": "BGA", "company": "CoU5", "department": ""},
                          {"cycle_id": 1, "business_group": "BGB", "company": "CoU6", "department": "Ops"},
                          {"cycle_id": 1, "business_group": "BGA", "company": "CoU6", "department": "Sales"},
                          {"cycle_id": 1, "business_group": "BGA", "company": "CoU7", "department": "Ops"}]))
# SQLite's TRIM takes spaces only: a tab is kept, so "Sales\t" is not the excluded "Sales" (stays in) and a confirmation date of "\t" is not blank (Full, in)
case("rb-pop-trim-dept", ["rb-pop-trim-dept"], [RBA],
     PW([(69, "CoT1", "BGA", {"department": "Sales\t"}), (70, "CoT2", "BGA", {"department": " Sales"})],
        cycle_exclusions=[{"cycle_id": 1, "business_group": "BGA", "company": "CoT1", "department": "Sales"},
                          {"cycle_id": 1, "business_group": "BGA", "company": "CoT2", "department": "Sales"}]))
case("rb-pop-trim-confirm", ["rb-pop-trim-confirm"], [RBA],
     PW([(96, "CoT3", "BGA", {"confirmation_date": "\t"}), (97, "CoT4", "BGA", {"confirmation_date": " \t "})]))
SVC = lambda v: [{"key": "urole_service_counts", "value": v}]   # noqa: E731
SVCU = [(71, "CoS3", "BGA", {"confirmation_date": None, "years_of_service": 3}), (72, "CoS1", "BGA", {"confirmation_date": None, "years_of_service": 1}),
        (73, "CoS0", "BGA", {"confirmation_date": None, "years_of_service": None}), (74, "CoS5", "BGA", {"confirmation_date": None, "years_of_service": 5})]
case("rb-pop-service", ["rb-pop-service"], [RBA], PW(SVCU, app_settings=SVC("1")))
case("rb-pop-service-off", ["rb-pop-service"], [RBA], PW(SVCU, app_settings=SVC("0")))
case("rb-pop-service-unset", ["rb-pop-service"], [RBA], PW(SVCU))
case("rb-pop-service-yes", ["rb-pop-service"], [RBA], PW(SVCU, app_settings=SVC("yes")))
case("rb-pop-grade-h-trim", ["rb-pop-grade-h-trim"], [RBA],
     PW([(81, "CoH1", "BGA", {"job_grade": " h"}), (82, "CoH2", "BGA", {"job_grade": "h"}), (83, "CoH3", "BGA", {"job_grade": "H "}), (84, "CoH4", "BGA", {"job_grade": "HH"}),
         (85, "CoH5", "BGA", {"job_grade": None}), (86, "CoH6", "BGA", {"job_grade": ""})]))
case("rb-pop-confirm-blank", ["rb-pop-confirm-blank"], [RBA],
     PW([(91, "CoB1", "BGA", {"confirmation_date": "   "}), (92, "CoB2", "BGA", {"confirmation_date": ""}), (93, "CoB3", "BGA", {"confirmation_date": "2020-01-01 09:30:00"}),
         (94, "CoB4", "BGA", {"confirmation_date": "2099-01-01"}), (95, "CoB5", "BGA", {"confirmation_date": "   ", "years_of_service": 4})], app_settings=SVC("1")))
one("rb-pop-empty", ["rb-pop-none"], "_tb_rounds_for_bg", DB, P, "BGA", world=W([rd(1, "CoA")], users=USERS))
one("rb-unknown-bg", ["rb-bg-none"], "_tb_rounds_for_bg", DB, P, "BGX")
one("rb-other-bg", ["rb-bg-key", "rb-label"], "_tb_rounds_for_bg", DB, P, "BGB",
    world=W([rd(1, "CoA"), rd(5, "CoE", bg="BGB")]))
one("rb-other-period", ["rb-round-period"], "_tb_rounds_for_bg", DB, 55, "BGA")
one("rb-round-other-period", ["rb-round-period"], "_tb_rounds_for_bg", DB, P, "BGA",
    world=W([dict(rd(1, "CoA"), period_id=99, cycle_id=98)]))
FIG = W([rd(1, "CoA", forecast_pct=0.125, actual_pct=2.5, remark="why", actual_remark="act", opened_at="2026-12-08 01:00:00",
            emailed_at="2026-12-08 02:00:00", reminded_at="2026-12-09 02:00:00", cleared_bg_lock=2),
         rd(2, "CoB", forecast_pct=100.0, actual_pct=33.333333), rd(3, "CoC", forecast_pct=None, actual_pct=0.0),
         rd(4, "CoD", forecast_pct=12.345, actual_pct=None)],
        pm_pbt_achievement=[{"cycle_id": P, "business_group": "BGA", "company": "CoA", "achievement_pct": 85.5},
                            {"cycle_id": P, "business_group": "BGA", "company": "CoD", "achievement_pct": 0.125},
                            {"cycle_id": 99, "business_group": "BGA", "company": "CoB", "achievement_pct": 70.0},
                            {"cycle_id": P, "business_group": "BGB", "company": "CoC", "achievement_pct": 71.0}])
one("rb-figures", ["rb-forecast-text", "rb-actual-text", "rb-pat", "rb-pat-scope", "rb-flags", "rb-cleared", "rb-actual-none"], "_tb_rounds_for_bg", DB, P, "BGA", world=FIG)
one("rb-pat-only", ["rb-forecast-text", "rb-pat"], "_tb_rounds_for_bg", DB, P, "BGA",
    world=W([], pm_pbt_achievement=[{"cycle_id": P, "business_group": "BGA", "company": "CoA", "achievement_pct": 0.125},
                                    {"cycle_id": P, "business_group": "BGA", "company": "CoB", "achievement_pct": 12.345},
                                    {"cycle_id": P, "business_group": "BGA", "company": "CoC", "achievement_pct": 100.0}]))   # CoD: no row (live: NOT NULL)
for cid, due, g in (("rb-due-utc", FUT, ["rb-due"]), ("rb-due-cross-day", LATE, ["rb-due", "rb-due-myt"]), ("rb-due-null", None, ["rb-due-empty"]),
                    ("rb-due-blank", "", ["rb-due-empty"])):
    one(cid, g, "_tb_rounds_for_bg", DB, P, "BGA", world=W([rd(1, "CoA", due_at=due)]))
LOCKROWS = [{"period_id": P, "cycle_id": C, "business_group": "BGA", "company": "CoB", "locked_at": LOCK, "locked_by": 3},
            {"period_id": 99, "cycle_id": 99, "business_group": "BGA", "company": "CoC", "locked_at": LOCK, "locked_by": 3},
            {"period_id": P, "cycle_id": C, "business_group": "BGB", "company": "CoD", "locked_at": LOCK, "locked_by": 3}]
ALLRD = [rd(1, "CoA"), rd(2, "CoB"), rd(3, "CoC"), rd(4, "CoD")]
SES = lambda t, cyc, tier="bgceo", key="BGA", at=LOCK: {"cycle_id": cyc, "tier": tier, "scope_key": key, "business_group": "BGA", "scope_label": "Synthetic scope", "locked_at": at}   # noqa: E731,E501
one("rb-bu-locks", ["rb-bu-lock", "rb-bu-lock-scope"], "_tb_rounds_for_bg", DB, P, "BGA", world=W(ALLRD, talent_box_bu_locks=LOCKROWS))
one("rb-whole-lock", ["rb-whole", "rb-whole-both"], "_tb_rounds_for_bg", DB, P, "BGA",
    world=W(ALLRD, pm_calibration_sessions=[SES("pm", P)], calibration_sessions=[SES("c", C)]))
for cid, pm, cs, g in (("rb-whole-pm-only", [SES("pm", P)], [], ["rb-whole-both"]), ("rb-whole-cal-only", [], [SES("c", C)], ["rb-whole-both"]),
                       ("rb-whole-wrong-cycle", [SES("pm", C)], [SES("c", P)], ["rb-whole-cycle"]),
                       ("rb-whole-wrong-tier", [SES("pm", P, tier="buceo")], [SES("c", C, tier="buceo")], ["rb-whole-tier"]),
                       ("rb-whole-wrong-key", [SES("pm", P, key="BGB")], [SES("c", C, key="BGB")], ["rb-whole-key"]),
                       ("rb-whole-unlocked", [SES("pm", P, at=None)], [SES("c", C, at=None)], ["rb-whole-locked"])):
    one(cid, g, "_tb_rounds_for_bg", DB, P, "BGA", world=W(ALLRD, pm_calibration_sessions=pm, calibration_sessions=cs))
RELW = lambda **t: W(ALLRD, **t)   # noqa: E731
one("rb-release-three-tables", ["rb-rel-leader", "rb-rel-result", "rb-rel-talent", "rb-rel-cycles"], "_tb_rounds_for_bg", DB, P, "BGA",
    world=RELW(leader_releases=[{"subject_id": 11, "kind": "pm", "cycle_id": P}], result_releases=[{"subject_id": 13, "kind": "pm", "cycle_id": C}],
               talent_releases=[{"subject_id": 14, "cycle_id": 99}]))
one("rb-release-talent", ["rb-rel-talent", "rb-rel-bg"], "_tb_rounds_for_bg", DB, P, "BGA",
    world=RELW(talent_releases=[{"subject_id": 15, "cycle_id": C}, {"subject_id": 16, "cycle_id": C}]))
one("rb-release-none", ["doc-rb-release-none"], "_tb_rounds_for_bg", DB, P, "BGA", world=RELW())
one("rb-release-nocompany", ["rb-rel-nocompany"], "_tb_rounds_for_bg", DB, P, "BGA", world=RELW(leader_releases=[{"subject_id": 17, "kind": "pm", "cycle_id": P}]))
JB = lambda cyc, lead="CoA", mem=("CoA", "CoB"), cof="CoA": [   # noqa: E731
    {"cycle_id": cyc, "business_group": "BGA", "company": m, "lead": lead, "curve_of": cof if m == mem[0] else None} for m in mem]
one("rb-join-cycle", ["rb-join-seen", "rb-join-people", "rb-join-lock-all", "rb-join-release", "rb-bu-lock"], "_tb_rounds_for_bg", DB, P, "BGA",
    world=W([rd(1, "CoA"), rd(2, "CoB"), rd(3, "CoC")], calib_unit_joins=JB(C),
            talent_box_bu_locks=[LOCKROWS[0]], pm_pbt_achievement=[{"cycle_id": P, "business_group": "BGA", "company": "CoA", "achievement_pct": 60.0}],
            result_releases=[{"subject_id": 13, "kind": "pm", "cycle_id": C}]))
one("rb-join-period-only", ["rb-join-cycle-id"], "_tb_rounds_for_bg", DB, P, "BGA", world=W([rd(1, "CoA"), rd(2, "CoB")], calib_unit_joins=JB(P)))
one("rb-join-no-cycle", ["rb-join-cycle-id", "rb-cycle-fallback"], "_tb_rounds_for_bg", DB, P, "BGA", world=W([rd(1, "CoA"), rd(2, "CoB")], calib_unit_joins=JB(P)),
    stubs={"active_cycle": None})
one("rb-join-partial", ["rb-join-r0", "rb-join-people"], "_tb_rounds_for_bg", DB, P, "BGA", world=W([rd(1, "CoA")], calib_unit_joins=JB(C)))
one("rb-join-both-locked", ["rb-join-lock-all"], "_tb_rounds_for_bg", DB, P, "BGA",
    world=W([rd(1, "CoA"), rd(2, "CoB")], calib_unit_joins=JB(C), talent_box_bu_locks=LOCKROWS[:1] + [dict(LOCKROWS[0], company="CoA")]))
one("rb-join-follow", ["rb-join-follow", "rb-pat"], "_tb_rounds_for_bg", DB, P, "BGA",
    world=W([], calib_unit_joins=JB(C, cof="CoB"), pm_pbt_achievement=[{"cycle_id": P, "business_group": "BGA", "company": "CoA", "achievement_pct": 10.0},
                                                                       {"cycle_id": P, "business_group": "BGA", "company": "CoB", "achievement_pct": 20.0}]))
one("rb-join-lead-second", ["rb-join-seen", "rb-order"], "_tb_rounds_for_bg", DB, P, "BGA",
    world=W([rd(3, "CoC"), rd(4, "CoD")], calib_unit_joins=JB(C, lead="CoD", mem=("CoC", "CoD"), cof="CoD")))

# ---------------- _tb_round_open_pushed
one("op-states", ["op-bgceo-open"], "_tb_round_open_pushed", DB, P, "BGA", world=W([rd(1, "CoA"), rd(2, "CoB", due_at=PAST), rd(3, "CoC", locked_at=LOCK),
                                                                                    rd(4, "CoD", mode="admin", due_at=None)]))
one("op-none", ["op-bgceo-open"], "_tb_round_open_pushed", DB, P, "BGA", world=NOPUSH)
one("op-other-bg", ["op-bg"], "_tb_round_open_pushed", DB, P, "BGB", world=W([rd(1, "CoA")]))

# ---------------- _tb_round1_view
R1W = W([rd(1, "CoA", r1_taken_at="2026-12-09 20:00:00"), rd(2, "CoB")],
        tb_round1_marks=[{"round_id": 1, "subject_id": 11, "perf_band": "ME", "pot_band": "Mid", "category": "Solid Core"},
                         {"round_id": 1, "subject_id": 12, "perf_band": None, "pot_band": "High", "category": None},
                         {"round_id": 2, "subject_id": 13, "perf_band": "AE", "pot_band": "Low", "category": "Star"},
                         {"round_id": 9, "subject_id": 14, "perf_band": "AE", "pot_band": "Low", "category": "Star"}])
for cid, g, ids in (("r1-one", ["r1-ids", "r1-marks"], [1]), ("r1-two", ["r1-ids"], [1, 2]), ("r1-string-ids", ["r1-int"], ["1", "2"]), ("r1-bad-id", ["r1-int"], ["x"]),
                    ("r1-empty", ["r1-empty"], []), ("r1-none", ["r1-empty"], None), ("r1-no-round", ["r1-orphan-marks"], [9]),
                    ("r1-unknown", ["r1-ids"], [77]), ("r1-mixed", ["r1-orphan-marks", "r1-ids"], [1, 9])):
    one(cid, g, "_tb_round1_view", DB, ids, world=R1W)

# ---------------- _tb_round_day
for cid, g, a in (("day-on", ["day-on"], [None, "2026-12-09"]), ("day-on-slice", ["day-on-slice"], [None, "2026-12-09 23:00:00"]),
                  ("day-on-first", ["day-on-first"], ["2026-12-01 01:00:00", "2026-12-09"]), ("day-on-bad", ["day-on-bad"], [None, "2026-02-30"]),
                  ("day-on-garbage", ["day-on-bad"], [None, "garbage"]), ("day-on-space", ["day-on-bad"], [None, " "]),
                  ("day-on-single-digit", ["day-on-nopad"], [None, "2026-12-01"]), ("day-on-year", ["doc-day-on-year"], [None, "2027-01-01"]),
                  ("day-raw", ["day-raw"], ["2026-12-09 01:00:00"]), ("day-raw-cross", ["day-raw-8h"], ["2026-12-09 20:00:00"]), ("day-raw-noon", ["day-raw-8h"], ["2026-12-09 16:30:00"]),
                  ("day-raw-month", ["day-raw-8h", "day-on-nopad"], ["2026-11-30 17:00:00"]), ("day-raw-t", ["day-raw-parse"], ["2026-12-09T20:00"]),
                  ("day-raw-garbage", ["day-raw-parse"], ["not a time"]), ("day-none", ["day-empty"], []), ("day-none-both", ["day-empty"], [None, None]),
                  ("day-on-empty-raw", ["day-on-first", "day-raw"], ["2026-12-09 20:00:00", ""]), ("day-raw-blank", ["day-empty"], [""])):
    one(cid, g, "_tb_round_day", *a)

# ---------------- _tb_round_pushed (+ the request cache)
for cid, g, a in (("pu-no-pid", ["pu-guard"], (None, "BGA")), ("pu-zero-pid", ["pu-guard"], (0, "BGA")), ("pu-no-bg", ["pu-guard"], (P, "")),
                  ("pu-none-bg", ["pu-guard"], (P, None))):
    one(cid, g, "_tb_round_pushed", DB, *a, world=PUSH)
one("pu-states", ["pu-mode", "pu-shown", "pu-units"], "_tb_round_pushed", DB, P, "BGA", world=W([rd(1, "CoA"), rd(2, "CoB", due_at=PAST), rd(3, "CoC", locked_at=LOCK),
                                                                                                    rd(4, "CoD", mode="admin", due_at=None)]))
one("pu-waiting-hidden", ["pu-shown", "pu-units"], "_tb_round_pushed", DB, P, "BGA", world=W([rd(1, "CoA", curve_before="negative", mode="bgceo", actual=None),
                                                                                    rd(2, "CoB", mode=None, due_at=None)]))
one("pu-admin-only", ["pu-mode", "pu-cheap-read"], "_tb_round_pushed", DB, P, "BGA", world=NOPUSH)
one("pu-other-period", ["doc-pu-other-period"], "_tb_round_pushed", DB, 55, "BGA", world=PUSH)
one("pu-unknown-bg", ["doc-pu-unknown-bg"], "_tb_round_pushed", DB, P, "BGX", world=PUSH)
DEL = {"exec": "DELETE FROM tb_rounds", "sameRequest": True}
INS = {"exec": "INSERT INTO tb_rounds(id, period_id, cycle_id, business_group, company, actual_pct, mode, due_at, curve_before, curve_after) "
               "VALUES (9, %d, %d, 'BGA', 'CoA', 5.0, 'bgceo', '%s', 'normal', 'positive')" % (P, C, FUT), "sameRequest": True}
PU = lambda **kw: call("_tb_round_pushed", DB, P, "BGA", **kw)   # noqa: E731
case("pu-cache-hit", ["pu-cache"], [PU(), DEL, PU(sameRequest=True)], PUSH)
case("pu-cache-new-request", ["pu-cache"], [PU(), DEL, PU()], PUSH)
case("pu-cache-empty-kept", ["pu-cache", "pu-cache-empty"], [PU(), INS, PU(sameRequest=True), PU()], W())
case("pu-no-request-no-cache", ["pu-cache-context"], [PU(noRequest=True), DEL, PU(noRequest=True, sameRequest=True)], PUSH)
case("pu-cache-key", ["pu-cache-key"], [PU(), call("_tb_round_pushed", DB, P, "BGB", sameRequest=True), call("_tb_round_pushed", DB, 55, "BGA", sameRequest=True)], PUSH)

# ---------------- _tb_round_unit_view
XV = lambda **kw: dict({"key": "CoA", "label": "Alpha", "members": ["CoA", "CoB"], "state": "open", "forecast_text": "85%", "actual_text": "62%",   # noqa: E731
                        "forecast_pct": 85.0, "curve_before_label": "Normal", "curve_after_label": "Negatively skewed", "curve_before": "normal",
                        "curve_after": "negative", "due_on": "2026-12-09", "locked_at": None, "round_ids": [1, 2], "people": 7}, **kw)
for cid, g, x in (("uv-open", ["uv-fields", "uv-due"], XV()), ("uv-keys-null", ["uv-key-default"], XV(curve_before=None, curve_after=None)),
                  ("uv-keys-blank", ["uv-key-default"], XV(curve_before="", curve_after="")), ("uv-no-due", ["uv-due-empty"], XV(due_on="")),
                  ("uv-locked", ["uv-locked"], XV(state="locked", locked_at="2026-12-09 20:00:00")),
                  ("uv-locked-blank", ["uv-locked-empty"], XV(state="locked", locked_at="")),
                  ("uv-due-bad", ["uv-due"], XV(due_on="2026-13-45")), ("uv-due-with-time", ["uv-due"], XV(due_on="2026-12-09 20:00:00")), ("uv-forecast-null", ["uv-fields"], XV(forecast_pct=None, forecast_text="not entered", actual_text=""))):
    one(cid, g, "_tb_round_unit_view", x)

# ---------------- _tb_round_bg_view / _tb_round_steps
BV = lambda me, co, **kw: call("_tb_round_bg_view", DB, U(me), CTX, co, **kw)   # noqa: E731
case("bv-open", ["bv-view", "bv-r1-day", "bv-can-suggest", "bv-urls", "bv-lock-by"], [BV(3, "CoA"), BV(3, "CoA", sameRequest=True)], PUSH)
case("bv-member-match", ["bv-on-member"], [BV(3, "CoB")], W([rd(1, "CoA"), rd(2, "CoB")], calib_unit_joins=JB(C)))
case("bv-key-match", ["bv-on-key"], [BV(3, "CoA")], W([rd(1, "CoA"), rd(2, "CoB")], calib_unit_joins=JB(C)))
for cid, g, co in (("bv-no-unit-none", ["bv-on-empty"], None), ("bv-no-unit-blank", ["bv-on-empty"], ""), ("bv-not-pushed-unit", ["bv-on-miss"], "CoD"),
                   ("bv-unknown-unit", ["bv-on-miss"], "CoZ")):
    case(cid, g, [BV(3, co)], PUSH)
for cid, g, v, co in (("bv-rtab-1", ["bv-tab1"], {"rtab": "1"}, "CoA"), ("bv-rtab-spaced", ["bv-tab-strip"], {"rtab": " 1 "}, "CoA"),
                      ("bv-rtab-2", ["bv-tab1"], {"rtab": "2"}, "CoA"), ("bv-rtab-blank", ["bv-tab-strip"], {"rtab": ""}, "CoA"),
                      ("bv-rtab-none", ["bv-tab-strip"], {}, "CoA"), ("bv-rtab-no-unit", ["bv-tab-needs-unit"], {"rtab": "1"}, "CoD"),
                      ("bv-rtab-no-marks", ["bv-tab-needs-marks"], {"rtab": "1"}, "CoB")):
    case(cid, g, [BV(3, co, values=v)], PUSH)
case("bv-rtab-no-request", ["bv-tab-needs-request"], [BV(3, "CoA", values={"rtab": "1"}, noRequest=True)], PUSH)
case("bv-states", ["bv-readonly", "bv-can-suggest", "bv-counts", "bv-all-locked"], [BV(3, "CoB"), BV(3, "CoC")], PUSH)
case("bv-fit-off", ["bv-fit-off"], [BV(3, "CoA")], PUSH, {"ability_off": True})
for cid, g, me in (("bv-plain", ["bv-seat"], 5), ("bv-other-seat", ["bv-seat"], 4), ("bv-super", ["bv-seat"], 1), ("bv-admin-ceo", ["bv-seat"], 6),
                   ("bv-blank-seat", ["bv-seat"], 7), ("bv-admin-bg", ["bv-seat"], 2)):
    case(cid, g, [BV(me, "CoA")], PUSH)
case("bv-no-push", ["bv-none"], [BV(3, "CoA")], NOPUSH)
case("bv-other-bg-ctx", ["doc-bv-other-bg-ctx"], [BV(3, "CoA")], PUSH, ctx=b1.ctx(None, None, bg="BGB"))
case("bv-other-period-ctx", ["bv-period"], [BV(3, "CoA")], PUSH, ctx=dict(b1.ctx(None, None), period={"id": P - 1}))
ALLOCK = W([rd(1, "CoA", locked_at=LOCK), rd(2, "CoB", locked_at=LOCK)])
case("bv-all-locked", ["bv-all-locked", "bv-counts"], [BV(3, "CoA")], ALLOCK)
case("bv-lock-by-min", ["bv-lock-by"], [BV(3, "CoA")], W([rd(1, "CoA", due_at="2026-12-12 05:00:00"), rd(2, "CoB", due_at="2026-12-11 05:00:00"),
                                                           rd(3, "CoC", due_at=None), rd(4, "CoD", due_at=PAST)]))
case("bv-lock-by-none", ["bv-lock-by"], [BV(3, "CoA")], W([rd(1, "CoA", due_at=None, locked_at=None)]))
case("bv-due-n", ["bv-counts"], [BV(3, "CoA")], W([rd(1, "CoA", due_at=PAST), rd(2, "CoB", due_at=PAST), rd(3, "CoC")]))
MJ = W([rd(1, "CoA", r1_taken_at=None), rd(2, "CoB", r1_taken_at="2026-12-08 20:00:00"), rd(3, "CoC", r1_taken_at="2026-12-09 20:00:00")], calib_unit_joins=JB(C, mem=("CoA", "CoB", "CoC")),
       tb_round1_marks=[{"round_id": 1, "subject_id": 11, "perf_band": "ME", "pot_band": "Mid", "category": "A"},
                        {"round_id": 1, "subject_id": 12, "perf_band": "BE", "pot_band": "Low", "category": "D"},
                        {"round_id": 2, "subject_id": 11, "perf_band": "AE", "pot_band": "High", "category": "B"},
                        {"round_id": 2, "subject_id": 13, "perf_band": "UA", "pot_band": "Low", "category": "C"}])
case("bv-joined-marks", ["bv-marks-merge", "bv-r1-day-first"], [BV(3, "CoA")], MJ)
case("bv-r1-day-none", ["doc-bv-r1-day-none"], [BV(3, "CoA")], W([rd(1, "CoA", r1_taken_at=None)], tb_round1_marks=[{"round_id": 1, "subject_id": 11, "perf_band": "ME", "pot_band": "Mid", "category": "X"}]))
for cid, g, tier, co, vals, w in (("st-open", ["st-steps", "st-lock-by", "st-has-r1"], "bgceo", "CoA", {}, PUSH),
                                  ("st-tab1", ["st-tab"], "bgceo", "CoA", {"rtab": "1"}, PUSH),
                                  ("st-no-marks", ["st-has-r1", "st-unit-pick"], "bgceo", "CoB", {}, PUSH),
                                  ("st-default-unit", ["st-has-r1", "st-unit-pick"], "bgceo", None, {}, PUSH),      # no company asked: the real pick lands on the first unit still to lock
                                  ("st-unit-unknown", ["st-unit-pick"], "bgceo", "CoZ", {}, PUSH),                  # a company outside the BG CEO's units falls back to the default pick
                                  ("st-wrong-tier", ["st-tier"], "buceo", "CoA", {}, PUSH),
                                  ("st-no-scope", ["st-scope"], None, "CoA", {}, PUSH),
                                  ("st-no-push", ["st-none"], "bgceo", "CoA", {}, NOPUSH),
                                  ("st-all-locked", ["st-r2-done"], "bgceo", "CoA", {}, ALLOCK),
                                  ("st-no-lock-by", ["st-lock-by-empty"], "bgceo", "CoA", {}, W([rd(1, "CoA", due_at=None)]))):
    case(cid, g, [call("_tb_round_steps", DB, U(3), values=dict(vals, company=co) if co else vals)], w, {"scope_tier": tier})
case("st-not-seat", ["st-tier"], [call("_tb_round_steps", DB, U(5))], PUSH, {"scope_tier": "bgceo"})
# The hidden box (the real _tb_hidden_msg over window_state / cycle_windows, cycle 8 = the case's active cycle) and the gates of _jtb_scope_raw.
CW = lambda opens, closes=None: W([rd(1, "CoA")], cycle_windows=[{"cycle_id": C, "cell": "tb_bgceo", "opens_at": opens, "closes_at": closes}], tb_round1_marks=PUSH["tb_round1_marks"])   # noqa: E731
HID = lambda cid, g, w, st=None, me=3: case(cid, g, [call("_tb_round_steps", DB, U(me), values={"company": "CoA"})], w, dict({"scope_tier": "bgceo"}, **(st or {})))   # noqa: E731
HID("hid-not-open", ["hid-not-open", "hid-msg"], CW("2099-01-01 00:00:00"))
HID("hid-open", ["hid-window-state"], CW("2020-01-01 00:00:00"))
HID("hid-closed", ["hid-window-state"], CW("2020-01-01 00:00:00", "2020-02-01 00:00:00"))
HID("hid-quick-start", ["hid-quick-start"], CW("2099-01-01 00:00:00"), {"quick_start": True})
HID("hid-super", ["hid-super"], CW("2099-01-01 00:00:00"), me=1)
HID("hid-window-msg", ["hid-msg"], CW("2099-01-01 00:00:00"), {"window_msg": "Opens on 1 Jan."})
HID("hid-no-window-row", ["hid-window-state"], W([rd(1, "CoA")], tb_round1_marks=PUSH["tb_round1_marks"]))
HID("gate-assist-off", ["gate-assist"], PUSH, {"assist": False})
HID("gate-tm-off", ["gate-tm"], PUSH, {"tm_on": False})
HID("gate-no-period", ["gate-period"], PUSH, {"no_period": True})
HID("gate-all-open", ["gate-assist", "gate-tm", "gate-period"], PUSH)
case("hid-exists-only", ["hid-exists"], [call("_journey_talent_box_scope", DB, U(3), kw={"exists": True})], CW("2099-01-01 00:00:00"), {"scope_tier": "bgceo"})
case("hid-exists-off", ["hid-exists", "hid-msg"], [call("_journey_talent_box_scope", DB, U(3))], CW("2099-01-01 00:00:00"), {"scope_tier": "bgceo"})

# ---------------- _tb_round_perf_curve
# The tolerance is OneHR's real get_calib_rule / calib_tolerance / calib_tol_size, read from app_settings (mode people|size, people, table):
# the figure is min(rule, n), and tol_size is n only in mode size.
SET = lambda **kv: W(app_settings=[{"key": k, "value": v} for k, v in kv.items()])   # noqa: E731
SIZE = SET(calib_tol_mode="size", calib_tol_rules="[[1,29,1],[30,49,2],[50,null,3]]")
PD = lambda *v: dict(zip(["UA", "BE", "ME", "AE", "OU"], v))   # noqa: E731
for cid, g, pd, key, pct, st in (
        ("pc-normal", ["pc-fields", "pc-gaps"], PD(1, 2, 14, 2, 1), "normal", 85.0, {}),
        ("pc-positive", ["pc-curve-key"], PD(0, 1, 12, 5, 2), "positive", 130.0, {}),
        ("pc-negative", ["pc-curve-key"], PD(2, 5, 12, 1, 0), "negative", 40.5, {}),
        ("pc-half-even", ["pc-gaps"], PD(0, 0, 8, 1, 1), "normal", 70.0, {}),
        ("pc-half-even-2", ["pc-gaps"], PD(0, 1, 5, 2, 2), "positive", None, {}),
        ("pc-pct-null", ["pc-entered"], PD(1, 1, 6, 1, 1), "normal", None, {}),
        ("pc-pct-zero", ["pc-entered"], PD(1, 1, 6, 1, 1), "normal", 0, {}),
        ("pc-empty", ["pc-empty", "pc-total"], PD(0, 0, 0, 0, 0), "normal", 50.0, {}),
        ("pc-tol-two", ["pc-breaches", "pc-tol"], PD(5, 0, 5, 0, 0), "normal", 50.0, SET(calib_tol_people="2")),
        ("pc-tol-wide", ["pc-breaches"], PD(5, 0, 5, 0, 0), "normal", 50.0, SET(calib_tol_people="9")),
        ("pc-tol-cap", ["pc-tol-cap"], PD(5, 0, 5, 0, 0), "normal", 50.0, SET(calib_tol_people="15")),
        ("pc-tol-default", ["pc-tol-default"], PD(5, 0, 5, 0, 0), "normal", 50.0, None),
        ("pc-tol-floor", ["pc-tol-floor"], PD(5, 0, 5, 0, 0), "normal", 50.0, SET(calib_tol_people="0")),
        ("pc-tol-people-mode", ["pc-tol-size-mode"], PD(1, 1, 6, 1, 1), "normal", 50.0, SET(calib_tol_mode="people")),
        ("pc-tol-percent", ["pc-tol-percent"], PD(5, 0, 5, 0, 0), "normal", 50.0, SET(calib_tol_mode="percent", calib_dev_pct="30")),   # 30% of 10 people: 3 a band (people would say 1)
        ("pc-tol-bogus-mode", ["pc-tol-mode-fallback"], PD(5, 0, 5, 0, 0), "normal", 50.0, SET(calib_tol_mode="bogus", calib_tol_people="2", calib_dev_pct="30")),   # an unknown mode falls back to people (2), not the percent figure
        ("pc-tol-pct-default", ["pc-tol-pct-default"], PD(5, 5, 10, 5, 5), "normal", 50.0, SET(calib_tol_mode="percent")),   # no calib_dev_pct: the default 10% of 30 people = 3
        ("pc-tol-pct-blank", ["pc-tol-pct-default"], PD(5, 5, 10, 5, 5), "normal", 50.0, SET(calib_tol_mode="percent", calib_dev_pct="")),
        ("pc-tol-pct-junk", ["pc-tol-pct-junk"], PD(5, 5, 10, 5, 5), "normal", 50.0, SET(calib_tol_mode="percent", calib_dev_pct="abc")),   # junk = the default, not an error
        ("pc-tol-people-float", ["pc-tol-people-float"], PD(5, 0, 5, 0, 0), "normal", 50.0, SET(calib_tol_people="2.7")),   # int(float("2.7")) = 2, not 3
        ("pc-tol-people-blank", ["pc-tol-people-blank"], PD(5, 0, 5, 0, 0), "normal", 50.0, SET(calib_tol_people="")),   # blank = the default (1), not 0
        ("pc-tol-mode-strip", ["pc-tol-mode-strip"], PD(5, 0, 5, 0, 0), "normal", 50.0, SET(calib_tol_mode=" percent ", calib_dev_pct="30")),
        ("pc-tol-size-bad-table", ["pc-tol-size-bad-table"], PD(10, 10, 20, 5, 5), "normal", 50.0,
         SET(calib_tol_mode="size", calib_tol_people="2", calib_tol_rules="[[1,29,1],[20,null,3]]")),   # overlapping rules: the table is refused, so the fixed rule (2) applies
        ("pc-tol-size-bad-table-gap", ["pc-tol-size-bad-table"], PD(10, 10, 20, 5, 5), "normal", 50.0,
         SET(calib_tol_mode="size", calib_tol_people="2", calib_tol_rules="[[1,29,1],[40,null,3]]")),
        ("pc-tol-size-no-table", ["pc-tol-size-mode"], PD(1, 1, 6, 1, 1), "normal", 50.0, SET(calib_tol_mode="size")),
        ("pc-tol-size-big", ["pc-tol-size"], PD(10, 10, 20, 5, 5), "normal", 50.0, SIZE),
        ("pc-tol-size", ["pc-tol-size"], PD(1, 1, 6, 1, 1), "normal", 50.0, SIZE),
        ("pc-unknown-key", ["pc-key-label"], PD(1, 1, 6, 1, 1), "weird", 50.0, {}),
        ("pc-missing-band", ["pc-gaps"], {"UA": 1, "BE": 1, "ME": 6}, "normal", 50.0, {})):
    one(cid, g, "_tb_round_perf_curve", pd, key, pct, world=st)

# ---------------- words
V = lambda **kw: dict({"label": "Alpha", "state": "open", "forecast": "85%", "actual": "62%", "before": "Normal", "after": "Negatively skewed",   # noqa: E731
                       "due": "Wed 9 Dec", "locked": "Tue 8 Dec"}, **kw)
for cid, g, v in (("pw-full", ["pw-words"], V()), ("pw-forecast-blank", ["pw-forecast-default"], V(forecast="")), ("pw-forecast-none", ["pw-forecast-default"], V(forecast=None)),
                  ("pw-actual-blank", ["pw-actual-default"], V(actual="")), ("pw-before-blank", ["pw-before-default"], V(before="")),
                  ("pw-after-none", ["pw-after-default"], V(after=None))):
    one(cid, g, "_tb_round_pat_words", v)
R2 = lambda units, unit=None, **kw: {"round2": dict({"units": units, "unit": unit}, **kw)}   # noqa: E731
OPENV, DUEV, LOCKV = V(), V(state="due"), V(state="locked")
BR = [("br-none", ["br-empty"], None), ("br-empty-dict", ["br-empty"], {}), ("br-round2-none", ["br-empty"], {"round2": None}),
      ("br-no-unit", ["br-off-unit"], R2([OPENV])), ("br-open", ["br-open", "br-units-count", "br-tab1"], R2([OPENV, DUEV, LOCKV], OPENV, tab="2")),
      ("br-due", ["br-due"], R2([DUEV], DUEV, tab="2")), ("br-locked", ["br-locked"], R2([LOCKV], LOCKV, tab="2")),
      ("br-locked-blank", ["br-locked-default"], R2([V(state="locked", locked="")], V(state="locked", locked=""), tab="2")),
      ("br-tab1", ["br-tab1", "br-r1-day"], R2([OPENV], OPENV, tab="1", r1_day="Tue 8 Dec")),
      ("br-tab1-noday", ["br-tab1", "br-r1-day"], R2([OPENV], OPENV, tab="1", r1_day="")),
      ("br-tab1-before-blank", ["br-tab1-normal"], R2([V(before="")], V(before=""), tab="1")),
      ("br-no-tab", ["br-tab-default"], R2([OPENV], OPENV))]
for cid, g, ov in BR:
    one(cid, g, "_tb_round_brief", ov)
for cid, g, ov in (("sy-none", ["sy-empty"], None), ("sy-empty", ["sy-empty"], {}), ("sy-one", ["sy-one"], R2([OPENV])),
                   ("sy-many", ["sy-many"], R2([OPENV, DUEV, LOCKV])), ("sy-open", ["sy-open"], R2([OPENV], OPENV)),
                   ("sy-open-blanks", ["sy-open-default"], R2([V(forecast="", actual="", before="", after="")], V(forecast="", actual="", before="", after=""))),
                   ("sy-due", ["sy-due"], R2([DUEV], DUEV)), ("sy-locked", ["sy-locked"], R2([LOCKV], LOCKV))):
    one(cid, g, "_tb_round_say", ov)

# ---------------- _tb_r2_curve_dict / _tb_initials
TG = {"UA": 1, "BE": 0, "ME": -1, "AE": 0, "OU": 0}
for cid, g, a, st in (("cd-n", ["cd-fields", "cd-total"], [PD(1, 2, 14, 2, 1), {"UA": 5}, ["UA", "BE"], {"UA": "U"}, "lab", TG], {}),
                      ("cd-empty", ["cd-breach-empty"], [PD(0, 0, 0, 0, 0), {}, [], {}, "lab", TG], {}),
                      ("cd-tol0", ["cd-breach"], [PD(1, 2, 14, 2, 1), {}, ["UA"], {}, "lab", TG], SET(calib_tol_people="2")),
                      ("cd-tol-size", ["cd-tol-size"], [PD(1, 2, 14, 2, 1), {}, ("UA",), {}, "lab", TG], SIZE)):
    one(cid, g, "_tb_r2_curve_dict", *a, world=st)
for cid, name in (("in-two", "Aa Bb"), ("in-three", "Aa Mid Cc"), ("in-one", "Aa"), ("in-none", None), ("in-blank", "  "), ("in-digit", "1st Aa"),
                  ("in-nonascii", "Élan Bb"), ("in-lower", "aa bb"), ("in-only-nonalpha", "123 456"), ("in-int", 12), ("in-spaces", "  Aa   Bb  ")):
    one(cid, ["in-initials"], "_tb_initials", name)

# ---------------- _tb_r2_as_round1
CELLS = [(g, p) for g in ("low", "mid", "high") for p in ("Low", "Mid", "High")]


def payload(people=None, **kw):
    cells = []
    for g, p in CELLS:
        k = "%s|%s" % (g, p)
        cells.append({"key": k, "pot": p, "col": g, "n": 0, "moved": 9, "faces": ["x"],
                      "people": (people or {}).get(k, [])})
    out = {"cells": cells, "rows": [{"key": p, "n": 0} for p in ("Low", "Mid", "High")], "cols": [{"key": g, "n": 0} for g in ("low", "mid", "high")],
           "moved_n": 5, "perf_curve": {"curve": {"scope": "company", "label": "live"}}}
    out.update(kw)
    return out


def pe(i, perf, pot, cat="Solid Core", name=None, **kw):
    return dict({"id": i, "name": name if name is not None else "Pn%d Xx" % i, "perf": perf, "pot": pot, "category": cat, "moved": True, "up": True,
                 "from_cat": "old", "from_key": "k"}, **kw)


MK = lambda perf, pot, cat: {"perf": perf, "pot": pot, "category": cat}   # noqa: E731
RU = {"curve_before": "positive", "forecast_pct": 84.0}
A1 = lambda payload_, marks, ru=RU: call("_tb_r2_as_round1", payload_, {"$marks": marks}, ru, pin=[0])   # noqa: E731
PEOPLE = {"mid|Mid": [pe(11, "ME", "Mid"), pe(12, "ME", "Mid", cat=None), pe(13, "ME", "Mid")], "high|High": [pe(14, "AE", "High")], "low|Low": [pe(15, "UA", "Low")]}
for cid, g, pl, marks, ru in (
        ("a1-moves-back", ["a1-key-int", "a1-place", "a1-reset-moved", "a1-counts", "a1-faces"], payload(PEOPLE),
         {"11": MK("AE", "High", "Star"), "13": MK("BE", "Low", "Core")}, RU),
        ("a1-category-fallback", ["a1-category-fallback"], payload(PEOPLE), {"11": MK("AE", "High", None)}, RU),
        ("a1-no-mark", ["a1-no-mark"], payload(PEOPLE), {}, RU),
        ("a1-mark-no-perf", ["a1-mark-complete"], payload(PEOPLE), {"11": MK(None, "High", "Star"), "13": MK("AE", None, "Star"), "12": MK("", "High", "S")}, RU),
        ("a1-mark-unknown-cell", ["a1-cell-known"], payload(PEOPLE), {"11": MK("ZZ", "High", "Star"), "13": MK("AE", "Top", "Star")}, RU),
        ("a1-mark-other-person", ["a1-key-int"], payload(PEOPLE), {"99": MK("AE", "High", "Star")}, RU),
        ("a1-faces-four", ["a1-faces"], payload({"mid|Mid": [pe(i, "ME", "Mid", name=n) for i, n in ((21, "Aa Bb"), (22, "Cc"), (23, "1x Dd Ee"), (24, "Ff Gg"), (25, "Hh Ii"), (26, "Jj Kk"))]}), {}, RU),
        ("a1-face-noname", ["a1-faces"], payload({"mid|Mid": [pe(21, "ME", "Mid", name="")]}), {}, RU),
        ("a1-bands-count", ["a1-bands", "a1-perf-curve", "a1-pot-curve", "a1-pat"], payload({"low|Low": [pe(1, "UA", "Low"), pe(2, "BE", "Low")], "mid|Mid": [pe(3, "ME", "Mid")],
                                                                                          "high|High": [pe(4, "AE", "High"), pe(5, "OU", "High"), pe(6, "XX", "Zz")]}), {}, RU),
        ("a1-curve-none", ["a1-key-default", "a1-entered"], payload(PEOPLE), {}, {"curve_before": None, "forecast_pct": None}),
        ("a1-curve-blank", ["a1-key-default", "a1-entered"], payload(PEOPLE), {}, {"curve_before": "", "forecast_pct": 0}),
        ("a1-no-live-curve", ["a1-scope"], payload(PEOPLE, perf_curve=None), {}, RU),
        ("a1-live-no-curve", ["a1-scope"], payload(PEOPLE, perf_curve={}), {}, RU),
        ("a1-empty", ["a1-empty", "a1-counts"], payload(), {}, RU),
        ("a1-rows-cols", ["a1-rows", "a1-cols"], payload(PEOPLE), {"11": MK("AE", "High", "Star")}, RU)):
    one(cid, g, "_tb_r2_as_round1", pl, {"$marks": marks}, ru, pin=[0])

# ---------------- the company pick (_tb_pick_company / _journey_talent_box_company), the empty-population scope, window_state (Opus re-review 12 Dec, finding 2)
COCALL = lambda **kw: call("_journey_talent_box_company", **dict({"me": 3}, **kw))   # noqa: E731
LK = lambda co: dict(LOCKROWS[0], company=co)   # noqa: E731
PKW = lambda *locked: W(ALLRD, talent_box_bu_locks=[LK(c) for c in locked])   # noqa: E731
case("pk-first-unlocked", ["pk-next-unlocked"], [COCALL()], PKW("CoA"), {"scope_tier": "bgceo"})            # no company asked, the first unit is BU-locked: the next one still to lock
case("pk-none-locked", ["pk-next-unlocked"], [COCALL()], PKW(), {"scope_tier": "bgceo"})
case("pk-all-locked", ["pk-all-locked"], [COCALL()], PKW("CoA", "CoB", "CoC", "CoD"), {"scope_tier": "bgceo"})   # every unit locked: back to the first
case("pk-whole-locked", ["pk-whole"], [COCALL()], PKW("CoA"), {"scope_tier": "bgceo"}, b1.LOCKED)            # the whole BG locked: the first unit, whatever the BU locks
case("pk-no-units", ["pk-no-units"], [COCALL()], PKW(), {"scope_tier": "bgceo"}, dict(b1.ctx(None, None), population=[{"id": 16, "company": None, "business_group": "BGA"}]))
case("pk-no-scope", ["pk-no-scope"], [COCALL(values={"company": "CoQ"})], PKW(), {"scope_tier": None})      # no BG CEO scope: what was asked comes back untouched
case("pk-strip", ["jc-strip"], [COCALL(values={"company": " CoC "})], PKW(), {"scope_tier": "bgceo"})
case("pk-cache-company", ["jc-cache-set"], [COCALL(values={"company": "CoA"}, cache={"_tb_company": "CoC"})], PKW(), {"scope_tier": "bgceo"})
case("pk-cache-blank", ["jc-cache-empty"], [COCALL(values={"company": "CoC"}, cache={"_tb_company": ""})], PKW("CoA"), {"scope_tier": "bgceo"})   # a blank switch is still a switch: the default pick, not the form's company
case("pk-no-request", ["jc-no-request"], [COCALL(values={"company": "CoC"}, noRequest=True)], PKW(), {"scope_tier": "bgceo"})
# the scope with a population of no one is no scope; a refused resolve is no scope
case("gate-pop-empty", ["gate-pop-empty"], [call("_journey_talent_box_scope", DB, U(3))], PUSH, {"scope_tier": "bgceo"}, dict(b1.ctx(None, None), population=[]))
case("gate-resolve-abort", ["gate-resolve-abort"], [call("_journey_talent_box_scope", DB, U(3))], PUSH, {"scope_tier": "bgceo", "resolve_abort_at": 1})
# window_state over cycle_windows rows (cycle 8 = the active cycle); an undated part of an open-by-date cycle is not open yet
CYO = [dict(c_, open_by_date=1) if c_["id"] == C else c_ for c_ in CYCLES]
WS = lambda cid, g, rows, obd: case(cid, g, [call("window_state", DB, "tb_bgceo")], W([rd(1, "CoA")], cycles=CYO if obd else CYCLES,   # noqa: E731
                                                                                       cycle_windows=[dict({"cycle_id": C, "cell": "tb_bgceo"}, **r) for r in rows]))
WS("ws-undated-obd", ["ws-undated-obd"], [], True)
WS("ws-undated-obd-row", ["ws-undated-obd"], [{"opens_at": None, "closes_at": None}], True)
WS("ws-dated-obd", ["ws-dated-obd"], [{"opens_at": "2020-01-01 00:00:00"}], True)
WS("ws-undated-plain", ["ws-undated-plain"], [], False)
WS("ws-not-open", ["ws-not-open"], [{"opens_at": "2099-01-01 00:00:00"}], False)
WS("ws-closed", ["ws-closed"], [{"opens_at": "2020-01-01 00:00:00", "closes_at": "2020-02-01 00:00:00"}], False)
WS("ws-open-window", ["ws-closed"], [{"opens_at": "2020-01-01 00:00:00", "closes_at": "2099-01-01 00:00:00"}], False)
# a joined unit whose lead's row and follower's row differ: the lead's row wins
one("rb-join-rows-differ", ["rb-join-lead-row"], "_tb_rounds_for_bg", DB, P, "BGA",
    world=W([rd(1, "CoA", actual=5.0, forecast_pct=4.0, curve_after="positive"), rd(2, "CoB", actual=9.0, forecast_pct=7.5, curve_after="normal", due_at=PAST)],
            calib_unit_joins=JB(C)))

if __name__ == "__main__":
    ids = [c["id"] for c in CASES]
    assert len(ids) == len(set(ids)), "duplicate case ids"
    assert all(c["guards"] for c in CASES), "a case with no guard"
    with open(os.path.join(HERE, "cases-yearend-3b3b.json"), "w") as f:
        json.dump({"comment": "Generated by cases_yearend_3b3b.py; edit that, not this.", "cases": CASES}, f, indent=1)
        f.write("\n")
    print("wrote %d cases" % len(CASES))
