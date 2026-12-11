#!/usr/bin/env python3
"""Writes cases-midyear-13c.json: synthetic worlds only (Person ZZ.., KPI names invented). Inputs, never expectations.

World: cycles 1 and 2; users 1 (admin, the `me`), 2 and 3 (approvers), 11-14 of unit CoA, 21-22 of unit CoB (all BG1); library KPI 1 "Library One"
(unit "RM (mil)") and 2 "Library Two". `direct: true` = a shape `_kti_check` / the real tables never produce (labelled, and run with foreign keys OFF).
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
S = "2000-01-01 00:00:00"
cases = []


def user(i, eid="auto", co="CoA", dept="Sales", jg=15, bg="BG1"):
    e = "ZZ%d" % i if eid == "auto" else eid
    return {"id": i, "username": "u%d" % i, "full_name": "Person %d" % i, "password_hash": "x", "role": "admin" if i == 1 else "user",
            "employee_id": e, "business_group": bg, "company": co, "department": dept, "job_grade": jg}


USERS = [user(1, "ADM"), user(2, co="CoA"), user(3, co="CoA")] + [user(i) for i in (11, 12, 13, 14)] + [user(21, co="CoB"), user(22, co="CoB")]
CYCLES = [{"id": 1, "code": "C1", "name": "Cycle One", "created_at": S}, {"id": 2, "code": "C2", "name": "Cycle Two", "created_at": S}]
LIBS = [{"id": 1, "business_group": "BG1", "company": "*", "department": "D", "tier_n": 1, "kpi_name": "Library One", "category": "Cat L1",
         "unit": "RM (mil)", "method": "more", "created_at": S},
        {"id": 2, "business_group": "BG1", "company": "*", "department": "D", "tier_n": 1, "kpi_name": "Library Two", "category": None,
         "unit": None, "method": "less", "created_at": S}]


def tgt(i, sid, name, w=20.0, **kw):
    r = {"id": i, "cycle_id": 1, "subject_id": sid, "kpi_name": name, "weightage": w, "method": "more", "business_group": "BG1",
         "company": "CoA", "created_at": S, "updated_at": S, "category": "old cat", "description": "old desc", "unit": "old unit",
         "rate1": 1.0, "target": 9.0, "focus": "old focus", "department": "old dept"}
    r.update(kw)
    return r


def bu(i, co, name, carriers="holders", cj=None, **kw):
    r = {"id": i, "cycle_id": 1, "business_group": "BG1", "company": co, "kpi_name": name, "method": "more", "carriers": carriers,
         "carriers_json": json.dumps(cj) if cj is not None else None, "weight_mode": "own", "updated_at": S}
    r.update(kw)
    return r


def row(sid, name, **kw):
    r = {"skip": False, "existing_id": None, "subject_id": sid, "kpi_name": name, "category": "Cat", "description": "Desc", "weightage": 25.0,
         "unit": "%", "method": "more", "rate1": 1.0, "rate2": 2.0, "rate3": 3.0, "rate4": 4.0, "rate5": 5.0, "threshold": 0.5, "target": 10.0,
         "multiple": 2, "excellence": 12.0, "business_group": "BG1", "company": "CoA", "department": "Dept", "focus": "A focus",
         "approver_ids": [2]}
    r.update(kw)
    return r


def opt(value, kind, disabled=False, **kw):
    o = {"value": value, "kind": kind, "disabled": disabled}
    o.update(kw)
    return o


def own():
    return opt("own", "own")


def saved(value, sid, co="CoA", unit="Unit A", own_unit=True, disabled=False):
    return opt(value, "saved", disabled, setup_id=sid, co=co, unit=unit, own_unit=own_unit)


def new(value, gk, co="CoA", unit="Unit A", disabled=False):
    return opt(value, "new", disabled, gkey=gk, co=co, unit=unit)


def item(sid, name, options, status="decide", setup_id=None, unit_co="CoA", key=None, eid=None):
    return {"key": key or "k%d|%s" % (sid, name), "subject_id": sid, "kpi_name": name, "status": status, "options": options,
            "setup_id": setup_id, "unit_co": unit_co, "eid": eid or "ZZ%d" % sid}


SCALE = ("rate1", "rate2", "rate3", "rate4", "rate5", "threshold", "target", "multiple", "excellence")


def _T(d):
    r = dict.fromkeys(SCALE)
    r.update(d)
    return r


def trow(**kw):
    r = dict.fromkeys(SCALE)
    r.update(kw)
    return r


def group(gk="g1", co="CoA", unit="Unit A", lib_id=1, bu_here=False, targets=None, default="t1"):
    t = targets if targets is not None else [{"id": "t1", "row": _T({"rate1": 1.0, "rate2": 2.0, "rate3": 3.0, "rate4": 4.0, "rate5": 5.0, "threshold": 0.5,
                                                                    "target": 100.0, "multiple": 3, "excellence": 7.0, "unit": "RM(Mil)",
                                                                    "method": "less"}), "scale": "100 RM (mil)"}]
    return {"gkey": gk, "bg": "BG1", "co": co, "unit": unit, "kpi": "Library One", "lib_id": lib_id, "bu_here": bu_here, "targets": t,
            "default": default}


def add(cid, why, rows=(), items=(), groups=None, decisions=None, script=None, targets=(), approvers=(), bus=(), libs=None, users=None,
        direct=False, period=None, users_extra=()):
    cases.append({"id": cid, "why": why, "direct": direct,
                  "seed": {"cycles": CYCLES, "users": (USERS if users is None else users) + list(users_extra),
                           "library": LIBS if libs is None else libs, "targets": list(targets),
                           "approvers": [dict({"created": 0}, **a) if False else a for a in approvers], "bu": list(bus)},
                  "period": period or {"id": 1, "name": "Cycle One"}, "chk": {"valid": list(rows)},
                  "m": {"items": list(items), "new_groups": groups if groups is not None else {}},
                  "decisions": decisions, "script": script or {}})


# ---- lines written
add("empty", "nothing to write; the flush still runs with no one")
add("create-one", "one new line: every column from the row, created_by the admin, the chain, the redo, the touch", [row(11, "KPI A")])
add("create-no-approver", "an empty approver list writes no chain row", [row(11, "KPI A", approver_ids=[])])
add("create-two-approvers", "the chain keeps the list's order as seq 1, 2", [row(11, "KPI A", approver_ids=[3, 2])], direct=True)
add("create-null-optionals", "nulls in the optional columns are written as nulls", [row(11, "KPI A", category=None, description=None, unit=None,
    rate1=None, rate5=None, threshold=None, target=None, multiple=None, excellence=None, department=None, focus=None, company=None)])
add("create-other-cycle", "the line goes into the period's cycle, not 1", [row(11, "KPI A")], period={"id": 2, "name": "Cycle Two"})
add("create-two-lines-one-person", "two lines of one person: two redo changes in order, the person touched once", [row(11, "KPI A"), row(11, "KPI B")])
add("create-two-people", "two people, two redo buckets, two touches", [row(11, "KPI A"), row(12, "KPI A")])
add("create-method-less", "method less is kept", [row(11, "KPI A", method="less")])
add("update-existing", "an existing line is updated; name, subject and weight rules aside the columns follow the row; the chain is replaced",
    [row(11, "KPI A", existing_id=5, approver_ids=[3])], targets=[tgt(5, 11, "KPI A")], approvers=[{"id": 1, "kpi_target_id": 5, "seq": 1, "approver_id": 2}])
add("update-clears-chain", "an update with no approver deletes the old chain", [row(11, "KPI A", existing_id=5, approver_ids=[])],
    targets=[tgt(5, 11, "KPI A")], approvers=[{"id": 1, "kpi_target_id": 5, "seq": 1, "approver_id": 2}, {"id": 2, "kpi_target_id": 5, "seq": 2, "approver_id": 3}])
add("update-no-redo", "an update collects no redo change, but touches the person", [row(11, "KPI A", existing_id=5)], targets=[tgt(5, 11, "KPI A")])
add("update-keeps-name", "an update never writes subject or name: the row's own differ from the stored line", [row(12, "KPI Z", existing_id=5)],
    targets=[tgt(5, 11, "KPI A")], direct=True)
add("update-other-chain-untouched", "another line's chain stays", [row(11, "KPI A", existing_id=5, approver_ids=[3])],
    targets=[tgt(5, 11, "KPI A"), tgt(6, 12, "KPI A")],
    approvers=[{"id": 1, "kpi_target_id": 5, "seq": 1, "approver_id": 2}, {"id": 2, "kpi_target_id": 6, "seq": 1, "approver_id": 2}])
add("update-missing-id", "an existing_id with no line: nothing changes, yet it counts as updated", [row(11, "KPI A", existing_id=99)], direct=True)
add("skip-row", "a skipped row writes nothing and touches no one", [row(11, "KPI A", skip="moderated")])
add("skip-existing", "a skipped row with an existing id is not updated", [row(11, "KPI A", existing_id=5, skip="bu", target=77.0)], targets=[tgt(5, 11, "KPI A")])
add("mixed-lines", "create, update, skip together: counts and touch", [row(11, "KPI A"), row(12, "KPI B", existing_id=5), row(13, "KPI C", skip="x"), row(14, "KPI D")],
    targets=[tgt(5, 12, "KPI B")])
add("flush-left", "records_left is the flush's third value", [row(11, "KPI A")], script={"left": 7})
add("flush-raises", "a flush that raises rolls the whole apply back", [row(11, "KPI A")], script={"flush_raise": True})
add("direct-unknown-approver", "an approver that is no user: with foreign keys off (direct) both lines go in",
    [row(11, "KPI A"), row(12, "KPI B", approver_ids=[999])], direct=True)
add("rollback-unique", "a new line for a person and name already held (no existing id) fails and writes nothing", [row(12, "KPI B"), row(11, "KPI A")],
    targets=[tgt(5, 11, "KPI A")], direct=True)
add("rollback-null-weight", "a null weight is refused by the table", [row(11, "KPI A", weightage=None)], direct=True)
add("rollback-bad-method", "a method outside more/less is refused by the table", [row(11, "KPI A", method="x")], direct=True)
add("rollback-null-bg", "a null business group is refused by the table", [row(11, "KPI A", business_group=None)], direct=True)

# ---- decisions: own
D = "k11|KPI A"
add("own-kept", "decided 'their own': bu_keep_own=1, counted kept", [row(11, "KPI A")], [item(11, "KPI A", [own()])], decisions={D: "own"})
add("own-without-option", "'own' needs no offered option", [row(11, "KPI A")], [item(11, "KPI A", [])], decisions={D: "own"})
add("own-disabled-option", "'own' wins over a disabled own option", [row(11, "KPI A")], [item(11, "KPI A", [opt("own", "own", True)])], decisions={D: "own"})
add("own-on-existing", "own on an updated line", [row(11, "KPI A", existing_id=5)], [item(11, "KPI A", [own()])], decisions={D: "own"}, targets=[tgt(5, 11, "KPI A")])
add("own-skipped-row", "a decided item whose line was skipped has no line: nothing", [row(11, "KPI A", skip="x")], [item(11, "KPI A", [own()])],
    decisions={D: "own"}, targets=[tgt(5, 11, "KPI A")])
add("own-no-line-at-all", "a decided item with no row in the file: nothing", [], [item(11, "KPI A", [own()])], decisions={D: "own"})
add("not-decide", "an item whose status is not decide is ignored", [row(11, "KPI A")], [item(11, "KPI A", [own()], status="linked")], decisions={D: "own"})
add("no-decision", "nothing decided: left as it was", [row(11, "KPI A")], [item(11, "KPI A", [own()])], decisions={})
add("decisions-none", "decisions is None", [row(11, "KPI A")], [item(11, "KPI A", [own()])], decisions=None)
add("disabled-option", "a decision naming a closed option is asked again: nothing", [row(11, "KPI A")], [item(11, "KPI A", [saved("s1", 7, disabled=True)])],
    decisions={D: "s1"}, bus=[bu(7, "CoA", "BU One")])
add("unknown-option", "a decision naming no option: nothing", [row(11, "KPI A")], [item(11, "KPI A", [saved("s1", 7)])], decisions={D: "zz"}, bus=[bu(7, "CoA", "BU One")])
add("two-items-order", "items of different people are decided in list order", [row(11, "KPI A"), row(12, "KPI A")],
    [item(12, "KPI A", [own()]), item(11, "KPI A", [own()])], decisions={"k11|KPI A": "own", "k12|KPI A": "own"})

# ---- saved: the unit's own person joins
SV = [item(11, "KPI A", [saved("s1", 7)], setup_id=8)]
SD = {D: "s1"}
add("join-holders-add", "the setup lists who carries it: the person is added to people, the line linked, bu_keep_own cleared, apply and fill_carry called",
    [row(11, "KPI A")], SV, decisions=SD, bus=[bu(7, "CoA", "BU One", "holders", {"people": ["ZZ12"], "added_w": 5})])
add("join-uses-choice-setup", "the option's setup id wins over the item's", [row(11, "KPI A")], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "holders", {"people": []}), bu(8, "CoA", "BU Other", "holders", {"people": []})])
add("join-pick-add", "carriers pick adds the person too", [row(11, "KPI A")], SV, decisions=SD, bus=[bu(7, "CoA", "BU One", "pick", {"people": ["ZZ12"]})])
add("join-already-in", "a person already on the list is covered: no change to carriers_json", [row(11, "KPI A")], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "holders", {"people": ["ZZ11", "ZZ12"]})])
add("join-keeps-guests", "carriers_json's other keys survive the add", [row(11, "KPI A")], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "holders", {"people": ["ZZ12"], "guests": {"ZZ21": 10}, "note": "x"})])
add("join-null-json", "no carriers_json: starts a people list", [row(11, "KPI A")], SV, decisions=SD, bus=[bu(7, "CoA", "BU One", "holders", None)])
add("join-empty-json", "an empty object is the same", [row(11, "KPI A")], SV, decisions=SD, bus=[bu(7, "CoA", "BU One", "holders", {})])
add("join-people-null", "people null reads as empty", [row(11, "KPI A")], SV, decisions=SD, bus=[bu(7, "CoA", "BU One", "holders", {"people": None})])
add("join-eid-normalised", "the stored Employee ID is trimmed and upper-cased, a trailing .0 dropped", [row(11, "KPI A")], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "holders", {"people": []})], users=[user(1, "ADM"), user(2), user(3), user(11, " 011.0 "), user(21, co="CoB")])
add("join-eid-already-lower", "a person listed under the normalised id is covered", [row(11, "KPI A")], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "holders", {"people": ["011"]})], users=[user(1, "ADM"), user(2), user(3), user(11, " 011.0 "), user(21, co="CoB")])
add("join-null-eid", "a person with no Employee ID is listed as an empty id", [row(11, "KPI A")], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "holders", {"people": []})], users=[user(1, "ADM"), user(2), user(3), user(11, None), user(21, co="CoB")], direct=True)
add("join-everyone-covered", "carriers everyone covers a person of the unit: linked without a list change", [row(11, "KPI A")], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "everyone", None)])
add("join-everyone-other-unit", "everyone does not cover a person of another unit, and everyone is not listable: not joined",
    [row(21, "KPI A", company="CoB")], [item(21, "KPI A", [saved("s1", 7)], unit_co="CoA")], decisions={"k21|KPI A": "s1"}, bus=[bu(7, "CoA", "BU One", "everyone", None)])
add("join-departments-covered", "departments: the stripped department is in the list", [row(11, "KPI A")], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "departments", {"departments": ["Sales"]})], users=[user(1, "ADM"), user(2), user(3), user(11, dept=" Sales "), user(21, co="CoB")])
add("join-departments-not", "departments not covering and not listable: not joined, no fell, line stays unlinked",
    [row(11, "KPI A")], SV, decisions=SD, bus=[bu(7, "CoA", "BU One", "departments", {"departments": ["Ops"]})])
add("join-departments-null-dept", "a person with no department is not in a department list", [row(11, "KPI A")], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "departments", {"departments": ["Ops"]})], users=[user(1, "ADM"), user(2), user(3), user(11, dept=None), user(21, co="CoB")])
for gid, g, lo, hi, want in (("in", 15, 14, 16, "joined"), ("below", 13, 14, 16, "not"), ("above", 17, 14, 16, "not"), ("edge-min", 14, 14, 16, "joined"),
                              ("edge-max", 16, 14, 16, "joined"), ("no-min", 3, None, 16, "joined"), ("no-max", 30, 14, None, "joined"), ("none-both", 1, None, None, "joined")):
    add("join-grade-" + gid, "grade carriers: %s (%s)" % (gid, want), [row(11, "KPI A")], SV, decisions=SD,
        bus=[bu(7, "CoA", "BU One", "grade", {"min": lo, "max": hi})], users=[user(1, "ADM"), user(2), user(3), user(11, jg=g), user(21, co="CoB")])
add("join-grade-letter", "a letter grade is in no range", [row(11, "KPI A")], SV, decisions=SD, bus=[bu(7, "CoA", "BU One", "grade", {"min": None, "max": None})],
    users=[user(1, "ADM"), user(2), user(3), user(11, jg="H"), user(21, co="CoB")], direct=True)
add("join-covered-by-guest", "a listed guest is covered whatever the mode", [row(11, "KPI A")], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "departments", {"departments": ["Ops"], "guests": {"ZZ11": 10}})])
add("join-guest-bad-json", "a bad carriers_json on a pick setup has no guests but then fails to parse for the mode: the join raises and nothing stays",
    [row(11, "KPI A")], SV, decisions=SD, bus=[bu(7, "CoA", "BU One", "holders", None, carriers_json="{bad")], direct=True)
add("join-person-of-other-unit-holders", "the setup is another unit's: a holders setup is not covered, so the person is listed anyway",
    [row(21, "KPI A", company="CoB")], [item(21, "KPI A", [saved("s1", 7)], unit_co="CoA")], decisions={"k21|KPI A": "s1"},
    bus=[bu(7, "CoA", "BU One", "holders", {"people": []})], direct=True)
add("join-setup-missing", "the setup no longer exists: not joined, line stays unlinked", [row(11, "KPI A")], SV, decisions=SD, bus=[], direct=True)
add("join-person-missing", "no such person: not joined", [row(77, "KPI A")], [item(77, "KPI A", [saved("s1", 7)])], decisions={"k77|KPI A": "s1"},
    bus=[bu(7, "CoA", "BU One", "everyone", None)], direct=True)
add("join-held", "the apply held the line: the link is dropped again, not joined, fill_carry not called",
    [row(11, "KPI A")], SV, decisions=SD, bus=[bu(7, "CoA", "BU One", "everyone", None)], script={"held": {"11": True}})
add("join-held-prev", "held with bu_prev_json set: the link stays", [row(11, "KPI A", existing_id=5)], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "everyone", None)], script={"held": {"11": True}}, targets=[tgt(5, 11, "KPI A", bu_prev_json="{\"a\": 1}", bu_keep_own=1)])
add("join-resets-keep-own", "joining clears a stored bu_keep_own", [row(11, "KPI A", existing_id=5)], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "everyone", None)], targets=[tgt(5, 11, "KPI A", bu_keep_own=1)])
add("own-sets-keep-own", "own sets bu_keep_own on a line that was 0", [row(11, "KPI A", existing_id=5)], [item(11, "KPI A", [own()])], decisions={D: "own"},
    targets=[tgt(5, 11, "KPI A", bu_kpi_id=3)])
add("join-two-people", "two people join one setup: the list grows, joined 2, touched both",
    [row(11, "KPI A"), row(12, "KPI A")], [item(11, "KPI A", [saved("s1", 7)]), item(12, "KPI A", [saved("s1", 7)])], decisions={"k11|KPI A": "s1", "k12|KPI A": "s1"},
    bus=[bu(7, "CoA", "BU One", "holders", {"people": []})])

# ---- saved: another unit's person is a guest
GV = [item(21, "KPI A", [saved("s1", 7)], unit_co="CoB")]
GD = {"k21|KPI A": "s1"}
GR = [row(21, "KPI A", company="CoB", weightage=30.0)]
add("guest-joins", "another unit's person joins as a guest at the weight the file gave, the line adopted", GR, GV, decisions=GD, bus=[bu(7, "CoA", "BU One")])
add("guest-weight-after-update", "the weight passed is the stored one after the update", [row(21, "KPI A", company="CoB", existing_id=5, weightage=44.0)], GV, decisions=GD,
    bus=[bu(7, "CoA", "BU One")], targets=[tgt(5, 21, "KPI A", 11.0)])
add("guest-refused", "the writer's own refusal words go to fell with the Employee ID and KPI", GR, GV, decisions=GD, bus=[bu(7, "CoA", "BU One")],
    script={"guest_why": {"21": "Their line has a result."}})
add("guest-setup-missing", "the setup is gone: fell with the fixed words", GR, GV, decisions=GD, bus=[], direct=True)
add("guest-empty-why", "an empty refusal string is a refusal, not a join", GR, GV, decisions=GD, bus=[bu(7, "CoA", "BU One")], script={"guest_why": {"21": ""}})
add("guest-and-own-mixed", "a guest, a join, a refusal and an own in one run: every count",
    [row(11, "KPI A"), row(12, "KPI A"), row(21, "KPI A", company="CoB"), row(22, "KPI A", company="CoB"), row(13, "KPI A")],
    [item(11, "KPI A", [saved("s1", 7)]), item(12, "KPI A", [own()]), item(21, "KPI A", [saved("s1", 7)], unit_co="CoB"),
     item(22, "KPI A", [saved("s1", 7)], unit_co="CoB"), item(13, "KPI A", [own()], status="linked")],
    decisions={"k11|KPI A": "s1", "k12|KPI A": "own", "k21|KPI A": "s1", "k22|KPI A": "s1", "k13|KPI A": "own"},
    bus=[bu(7, "CoA", "BU One", "holders", {"people": []})], script={"guest_why": {"22": "refused"}})

# ---- new BU KPI
NI = [item(11, "KPI A", [new("n1", "g1")])]
ND = {"k11|KPI A": "n1"}
add("new-holder", "a new BU KPI: the setup is made once (holders, weight own, the picked target, the library name), the person joins it", [row(11, "KPI A")], NI,
    {"g1": group()}, ND)
add("new-two-lines-one-gkey", "two lines of one group: one setup; the unit's own join, the other unit's is a guest",
    [row(11, "KPI A"), row(21, "KPI A", company="CoB")], [item(11, "KPI A", [new("n1", "g1")]), item(21, "KPI A", [new("n1", "g1")], unit_co="CoB")],
    {"g1": group()}, {"k11|KPI A": "n1", "k21|KPI A": "n1"})
add("new-two-groups", "two groups: two setups, made 2", [row(11, "KPI A"), row(12, "KPI A")],
    [item(11, "KPI A", [new("n1", "g1")]), item(12, "KPI A", [new("n2", "g2", co="CoA")])],
    {"g1": group(), "g2": group("g2", lib_id=2)}, {"k11|KPI A": "n1", "k12|KPI A": "n2"})
add("new-holders-sorted-deduped", "the holders' Employee IDs go in sorted, normalised and deduplicated; the count n includes guests",
    [row(11, "KPI A"), row(12, "KPI A"), row(13, "KPI A"), row(21, "KPI A", company="CoB")],
    [item(11, "KPI A", [new("n1", "g1")]), item(12, "KPI A", [new("n1", "g1")]), item(13, "KPI A", [new("n1", "g1")]),
     item(21, "KPI A", [new("n1", "g1")], unit_co="CoB")],
    {"g1": group()}, {"k11|KPI A": "n1", "k12|KPI A": "n1", "k13|KPI A": "n1", "k21|KPI A": "n1"},
    users=[user(1, "ADM"), user(2), user(3), user(11, " 9.0 "), user(12, "ZZ10"), user(13, " zz10 "), user(14), user(21, co="CoB"), user(22, co="CoB")])
add("new-guests-only", "no holders: an empty people list", [row(21, "KPI A", company="CoB")], [item(21, "KPI A", [new("n1", "g1")], unit_co="CoB")],
    {"g1": group()}, {"k21|KPI A": "n1"})
add("new-bu-here", "the library already marks it BU-level: pick False", [row(11, "KPI A")], NI, {"g1": group(bu_here=True)}, ND)
add("new-unit-from-target", "the target's own unit, normalised", [row(11, "KPI A")], NI, {"g1": group(targets=[{"id": "t1", "row": _T({
    "rate1": 1.0, "target": 5.0, "unit": "  No.  of   days ", "method": "more"}), "scale": "x"}])}, ND)
add("new-unit-from-library", "no target unit: the library's, normalised", [row(11, "KPI A")], NI, {"g1": group(targets=[{"id": "t1", "row": _T({
    "rate1": 1.0, "target": 5.0, "unit": None, "method": "more"}), "scale": "x"}])}, ND)
add("new-unit-none", "no unit anywhere: null", [row(11, "KPI A")], [item(11, "KPI A", [new("n1", "g1")])], {"g1": group(lib_id=2, targets=[{"id": "t1", "row": _T({
    "rate1": 1.0, "target": 5.0, "unit": None, "method": "more"}), "scale": "x"}])}, ND)
add("new-unit-empty-string", "a blank target unit falls to the library's", [row(11, "KPI A")], NI, {"g1": group(targets=[{"id": "t1", "row": _T({
    "target": 5.0, "unit": "   ", "method": "more"}), "scale": "x"}])}, ND)
add("new-unit-long", "an unknown long unit is cut at the maximum", [row(11, "KPI A")], NI, {"g1": group(targets=[{"id": "t1", "row": _T({
    "target": 5.0, "unit": "x" * 60, "method": "more"}), "scale": "x"}])}, ND)
add("new-unit-alias", "an alias spelling gives the standard unit", [row(11, "KPI A")], NI, {"g1": group(targets=[{"id": "t1", "row": _T({
    "target": 5.0, "unit": "m3", "method": "more"}), "scale": "x"}])}, ND)
add("new-unit-rule-percent", "a rule match: '% of budget' is %", [row(11, "KPI A")], NI, {"g1": group(targets=[{"id": "t1", "row": _T({
    "target": 5.0, "unit": "% of Budget VS Actual", "method": "more"}), "scale": "x"}])}, ND)
add("new-unit-rule-score", "the score rule", [row(11, "KPI A")], NI, {"g1": group(targets=[{"id": "t1", "row": _T({
    "target": 5.0, "unit": "Compliance score / covenant", "method": "more"}), "scale": "x"}])}, ND)
add("new-unit-rule-level", "'% ... level' is not the percent rule", [row(11, "KPI A")], NI, {"g1": group(targets=[{"id": "t1", "row": _T({
    "target": 5.0, "unit": "% service level", "method": "more"}), "scale": "x"}])}, ND)
add("new-unit-rule-days", "the day-count rules: 'Nos of working days' and 'Number of months'", [row(11, "KPI A"), row(12, "KPI A")],
    [item(11, "KPI A", [new("n1", "g1")]), item(12, "KPI A", [new("n2", "g2")])],
    {"g1": group(targets=[{"id": "t1", "row": _T({"target": 5.0, "unit": "Nos of working days", "method": "more"}), "scale": "x"}]),
     "g2": group("g2", lib_id=2, targets=[{"id": "t1", "row": _T({"target": 5.0, "unit": "Number of months", "method": "more"}), "scale": "x"}])},
    {"k11|KPI A": "n1", "k12|KPI A": "n2"})
add("new-unit-rule-more", "the other count rules: cases and incidents", [row(11, "KPI A"), row(12, "KPI A")],
    [item(11, "KPI A", [new("n1", "g1")]), item(12, "KPI A", [new("n2", "g2")])],
    {"g1": group(targets=[{"id": "t1", "row": _T({"target": 5.0, "unit": "No. of cases handled", "method": "more"}), "scale": "x"}]),
     "g2": group("g2", lib_id=2, targets=[{"id": "t1", "row": _T({"target": 5.0, "unit": "# of incidents", "method": "more"}), "scale": "x"}])},
    {"k11|KPI A": "n1", "k12|KPI A": "n2"})
add("new-unit-rule-sites", "'Number of sites' is a count", [row(11, "KPI A")], NI, {"g1": group(targets=[{"id": "t1", "row": _T(
    {"target": 5.0, "unit": "Number of sites", "method": "more"}), "scale": "x"}])}, ND)
add("new-unit-curly", "a curly apostrophe and the cube sign normalise to the standard unit", [row(11, "KPI A")], NI, {"g1": group(targets=[{"id": "t1", "row": _T({
    "target": 5.0, "unit": "RM (’000)", "method": "more"}), "scale": "x"}])}, ND)
add("new-target-pick", "a decision 'target|gkey' picks the second target", [row(11, "KPI A")], NI,
    {"g1": group(targets=[{"id": "t1", "row": _T({"target": 1.0, "unit": "%", "method": "more"}), "scale": "a"},
                          {"id": "t2", "row": _T({"target": 2.0, "unit": "%", "method": "less"}), "scale": "b"}])}, dict(ND, **{"target|g1": "t2"}))
add("new-target-pick-unknown", "a pick naming no target falls back to the default", [row(11, "KPI A")], NI,
    {"g1": group(targets=[{"id": "t1", "row": _T({"target": 1.0, "unit": "%", "method": "more"}), "scale": "a"},
                          {"id": "t2", "row": _T({"target": 2.0, "unit": "%", "method": "less"}), "scale": "b"}], default="t2")}, dict(ND, **{"target|g1": "zz"}))
add("new-target-tie", "no pick and no default: the target is None, no setup, the line falls", [row(11, "KPI A")], NI,
    {"g1": group(targets=[{"id": "t1", "row": _T({"target": 1.0, "unit": "%", "method": "more"}), "scale": "a"},
                          {"id": "t2", "row": _T({"target": 2.0, "unit": "%", "method": "less"}), "scale": "b"}], default=None)}, ND)
add("new-target-none-list", "no targets at all", [row(11, "KPI A")], NI, {"g1": group(targets=[], default=None)}, ND)
add("new-fell-twice", "a refused setup: every line of the group falls, the setup is tried once", [row(11, "KPI A"), row(12, "KPI A")],
    [item(11, "KPI A", [new("n1", "g1")]), item(12, "KPI A", [new("n1", "g1")])], {"g1": group()}, {"k11|KPI A": "n1", "k12|KPI A": "n1"},
    script={"save_one": {"CoA|Library One": "refuse"}})
add("new-lib-missing", "the library KPI is gone: no setup", [row(11, "KPI A")], NI, {"g1": group(lib_id=99)}, ND)
add("new-cycle-refusal", "the cycle rules refuse: no setup (the real `_bu_add_cycle_refusal` over the scripted person refusal)", [row(11, "KPI A")], NI,
    {"g1": group()}, ND, script={"cycle_refusal": "closed"})
add("new-setup-exists", "a setup of that unit and name exists: no second one", [row(11, "KPI A")], NI, {"g1": group()}, ND,
    bus=[bu(7, "CoA", "Library One", "everyone", None)])
add("new-setup-exists-other-unit", "an existing setup of another unit does not block", [row(11, "KPI A")], NI, {"g1": group()}, ND,
    bus=[bu(7, "CoB", "Library One", "everyone", None)])
add("new-setup-exists-other-cycle", "an existing setup of another cycle does not block", [row(11, "KPI A")], NI, {"g1": group()}, ND,
    bus=[bu(7, "CoA", "Library One", "everyone", None, cycle_id=2)])
add("new-setup-raises-other", "a setup writer that raises another error propagates: everything rolls back", [row(11, "KPI A")], NI, {"g1": group()}, ND,
    script={"save_one": {"CoA|Library One": "raise"}})
add("new-gkey-missing", "a decided option whose group is not in the plan: the plan lookup fails and nothing stays", [row(11, "KPI A")], NI, {}, ND, direct=True)
add("new-kind-unknown", "an option of an unknown kind takes the new path", [row(11, "KPI A")], [item(11, "KPI A", [opt("o1", "weird", gkey="g1", co="CoA", unit="U")])],
    {"g1": group()}, {"k11|KPI A": "o1"}, direct=True)
add("new-guest-unit-target", "the plan's guests/holders split uses the item's unit_co vs the group's", [row(21, "KPI A", company="CoB"), row(11, "KPI A")],
    [item(21, "KPI A", [new("n1", "g1", co="CoB", unit="Unit B")], unit_co="CoB"), item(11, "KPI A", [new("n1", "g1", co="CoB", unit="Unit B")], unit_co="CoA")],
    {"g1": group(co="CoB", unit="Unit B")}, {"k21|KPI A": "n1", "k11|KPI A": "n1"})
add("new-existing-line", "a new BU KPI for an updated line: the line is linked to the made setup", [row(11, "KPI A", existing_id=5)], NI, {"g1": group()}, ND,
    targets=[tgt(5, 11, "KPI A", bu_keep_own=1)])
add("new-second-decision-after-fail", "after a failed setup a different group still gets made", [row(11, "KPI A"), row(12, "KPI A")],
    [item(11, "KPI A", [new("n1", "g1")]), item(12, "KPI A", [new("n2", "g2")])], {"g1": group(lib_id=99), "g2": group("g2", lib_id=2)},
    {"k11|KPI A": "n1", "k12|KPI A": "n2"})
add("everything", "own, saved, guest, new and a refusal in one run", [row(11, "KPI A"), row(12, "KPI A"), row(13, "KPI A"), row(21, "KPI A", company="CoB"), row(22, "KPI A", company="CoB")],
    [item(11, "KPI A", [own()]), item(12, "KPI A", [saved("s1", 7)]), item(13, "KPI A", [new("n1", "g1")]),
     item(21, "KPI A", [new("n1", "g1")], unit_co="CoB"), item(22, "KPI A", [saved("s1", 7)], unit_co="CoB")],
    {"g1": group()}, {"k11|KPI A": "own", "k12|KPI A": "s1", "k13|KPI A": "n1", "k21|KPI A": "n1", "k22|KPI A": "s1"},
    bus=[bu(7, "CoA", "BU One", "holders", {"people": []})], script={"guest_why": {"22": "no"}, "left": 2})

# ---- review additions: unit scope, listed people, guest keys, order, failed-setup fall-through
add("join-other-unit-eid-listed", "the setup is another unit's and already lists the person's id: not covered (unit), listed once, not twice",
    [row(21, "KPI A", company="CoB")], [item(21, "KPI A", [saved("s1", 7)], unit_co="CoA")], decisions={"k21|KPI A": "s1"},
    bus=[bu(7, "CoA", "BU One", "holders", {"people": ["ZZ21"]})], direct=True)
add("join-other-bg-same-company", "same company name in another business group is another unit: not covered, listed once",
    [row(31, "KPI A", business_group="BG2")], [item(31, "KPI A", [saved("s1", 7)], unit_co="CoA")], decisions={"k31|KPI A": "s1"},
    bus=[bu(7, "CoA", "BU One", "holders", {"people": ["ZZ31"]})], users_extra=[user(31, co="CoA", bg="BG2")], direct=True)
add("join-pick-already-listed", "a pick setup that already lists the person covers them: the people list is not rewritten",
    [row(11, "KPI A")], [item(11, "KPI A", [saved("s1", 7)])], decisions={"k11|KPI A": "s1"},
    bus=[bu(7, "CoA", "BU One", "pick", {"people": ["ZZ11"]})])
add("join-guest-key-normalised", "a guest key written with spaces and lower case still covers the person",
    [row(11, "KPI A")], [item(11, "KPI A", [saved("s1", 7)])], decisions={"k11|KPI A": "s1"},
    bus=[bu(7, "CoA", "BU One", "holders", {"people": [], "guests": {" zz11 ": 5}})], direct=True)
add("join-guest-empty-key", "an empty guest key is dropped: a person with no Employee ID is not covered by it",
    [row(41, "KPI A")], [item(41, "KPI A", [saved("s1", 7)])], decisions={"k41|KPI A": "s1"},
    bus=[bu(7, "CoA", "BU One", "holders", {"people": [], "guests": {"": 5}})], users_extra=[user(41, eid=None)], direct=True)
add("join-guest-weight-list", "a guest whose weight is a list has no weight but still covers the person",
    [row(11, "KPI A")], [item(11, "KPI A", [saved("s1", 7)])], decisions={"k11|KPI A": "s1"},
    bus=[bu(7, "CoA", "BU One", "holders", {"people": [], "guests": {"ZZ11": []}})], direct=True)
add("new-fell-guest-and-setup-id", "a failed new setup: the other unit's line falls once (no guest attempt), the unit's own line stays unjoined even with a saved id",
    [row(11, "KPI A"), row(21, "KPI A", company="CoB")],
    [item(11, "KPI A", [new("n1", "g1")], setup_id=7), item(21, "KPI A", [new("n1", "g1")], unit_co="CoB")],
    {"g1": group(lib_id=99)}, {"k11|KPI A": "n1", "k21|KPI A": "n1"}, bus=[bu(7, "CoA", "BU One", "everyone", None)])
add("new-holders-ids-sorted", "the holders' ids go into the new setup sorted, not in item order",
    [row(12, "KPI A"), row(11, "KPI A")], [item(12, "KPI A", [new("n1", "g1")]), item(11, "KPI A", [new("n1", "g1")])],
    {"g1": group()}, {"k12|KPI A": "n1", "k11|KPI A": "n1"})
add("guest-line-gone", "a line written as an update of a missing id has no row: the guest join falls with the fixed words",
    [row(22, "KPI A", company="CoB", existing_id=99)], [item(22, "KPI A", [saved("s1", 7, co="CoA")], unit_co="CoB")], decisions={"k22|KPI A": "s1"},
    bus=[bu(7, "CoA", "BU One", "holders", {"people": []})], direct=True)
add("create-subject-zero", "a line of subject 0 is written but nobody is touched or collected for the follow-up", [row(0, "KPI A")], direct=True)


def _g(gk, unit, kpi, lib_id):
    g = group(gk, unit=unit, lib_id=lib_id)
    g["kpi"] = kpi
    return g


_r = [row(11, "KPI A"), row(12, "KPI A")]
_i = [item(11, "KPI A", [new("n1", "g1")]), item(12, "KPI A", [new("n2", "g2")])]
add("new-plan-order-lower", "two new BU KPIs: units sort case-insensitively (alpha before Zeta), not by item order or raw text", _r, _i,
    {"g1": _g("g1", "Zeta", "Library One", 1), "g2": _g("g2", "alpha", "Library Two", 2)}, {"k11|KPI A": "n1", "k12|KPI A": "n2"})
add("new-plan-order-unit-first", "the unit is the first sort key, the KPI the second", _r, _i,
    {"g1": _g("g1", "U1", "B kpi", 1), "g2": _g("g2", "U2", "A kpi", 2)}, {"k11|KPI A": "n1", "k12|KPI A": "n2"})
add("new-plan-order-same-unit", "same unit, two KPIs: the KPI name orders them, not the item order", _r, _i,
    {"g1": _g("g1", "U1", "B kpi", 1), "g2": _g("g2", "U1", "A kpi", 2)}, {"k11|KPI A": "n1", "k12|KPI A": "n2"})
add("new-holders-ids-descending", "holders listed high id first still go into the setup in sorted order",
    [row(14, "KPI A"), row(11, "KPI A")], [item(14, "KPI A", [new("n1", "g1")]), item(11, "KPI A", [new("n1", "g1")])],
    {"g1": group()}, {"k14|KPI A": "n1", "k11|KPI A": "n1"})
add("join-setup-json-list", "an everyone setup whose carriers_json is a JSON list still covers the person (guests read as none)",
    [row(11, "KPI A")], [item(11, "KPI A", [saved("s1", 7)])], decisions={"k11|KPI A": "s1"},
    bus=[bu(7, "CoA", "BU One", "everyone", [0])], direct=True)

# ---- Opus review fixes (13c part 1): the carriers_json reads, a trailing .0, None sort keys, a missing options key
_OU = [item(21, "KPI A", [saved("s1", 7)], unit_co="CoA")]
for cid, cj in (("list", "[]"), ("null", "null")):
    add("join-person-of-other-unit-%s-json" % cid, "the setup is another unit's and its carriers_json is %s: the unit check returns before the text is read, OneHR joins and lists the person" % cj,
        [row(21, "KPI A", company="CoB")], _OU, decisions={"k21|KPI A": "s1"}, bus=[bu(7, "CoA", "BU One", "holders", None, carriers_json=cj)], direct=True)
add("join-departments-no-key", "departments carriers whose carriers_json has no departments key: nobody is covered, not listable, not joined",
    [row(11, "KPI A")], SV, decisions=SD, bus=[bu(7, "CoA", "BU One", "departments", {})])
add("join-everyone-empty-text", "an empty-string carriers_json reads as no data: everyone still covers the unit's person",
    [row(11, "KPI A")], SV, decisions=SD, bus=[bu(7, "CoA", "BU One", "everyone", None, carriers_json="")], direct=True)
add("join-eid-nondigit-dot-zero", "an Employee ID ending .0 whose rest is not all digits keeps the .0 (listed as ZZ11.0)", [row(11, "KPI A")], SV, decisions=SD,
    bus=[bu(7, "CoA", "BU One", "holders", {"people": []})], users=[user(1, "ADM"), user(2), user(3), user(11, "zz11.0"), user(21, co="CoB")])
_g1 = _g("g1", None, "Library One", 1)
add("new-plan-unit-none", "a group with no unit name sorts as empty text, before the named unit", _r, _i,
    {"g1": _g1, "g2": _g("g2", "alpha", "Library Two", 2)}, {"k11|KPI A": "n1", "k12|KPI A": "n2"}, direct=True)
add("new-plan-kpi-none", "two groups of one unit, one with no KPI name: it sorts as empty text, first", _r, _i,
    {"g1": _g("g1", "U", None, 1), "g2": _g("g2", "U", "Library Two", 2)}, {"k11|KPI A": "n1", "k12|KPI A": "n2"}, direct=True)
add("new-groups-none", "new_groups null reads as none: the new option's group is missing from the plan and nothing stays", [row(11, "KPI A")], NI, None, ND, direct=True)
add("choice-no-options-key", "an item with no options key has no option for its decision: no change", [row(11, "KPI A")],
    [{k: v for k, v in item(11, "KPI A", [saved("s1", 7)]).items() if k != "options"}], decisions={D: "s1"}, bus=[bu(7, "CoA", "BU One")], direct=True)

# ---- Opus review round 2 (13c part 1): Python's own JSON form (floats, key order, NaN), str membership, Unicode digits and strip, tuple keys
def J(cid, why, carriers, raw, uid=11, users=None, sid=None, **kw):
    """One person joins a saved setup of their unit whose carriers_json is the RAW text `raw` (so Python's own float / order form is in the seed)."""
    sid = uid if sid is None else sid
    add(cid, why, [row(uid, "KPI A")], [item(uid, "KPI A", [saved("s1", 7)])], decisions={"k%d|KPI A" % uid: "s1"},
        bus=[bu(7, "CoA", "BU One", carriers, None, carriers_json=raw)], users=users, direct=True, **kw)


_FW = '{"people": [], "guests": {"ZZ21": 10.0, "12345": 8.0}, "added_w": {"ZZ12": 5.0}}'
J("join-rewrite-float-weights-pick", "a pick setup with float guest and added weights: the join rewrites the text and keeps 10.0 / 8.0 / 5.0 and the key order", "pick", _FW)
J("join-rewrite-float-weights-holders", "the same for a holders setup", "holders", _FW)
J("join-rewrite-numeric-key-not-first", "a plain-digit guest key that is not first keeps its place (JavaScript would move it to the front); people is last in the text and stays there",
  "pick", '{"guests": {"ZZ21": 1, "7": 2.5, "12345": 8.0}, "added_w": {"ZZ12": 5.0, "3": 1.0}, "people": ["ZZ99"]}')
J("join-rewrite-float-forms", "floats keep their Python form: 1e+16, 1.5e-07, -0.0, 2.0, 1e22 and the largest safe int", "holders",
  '{"people": [], "w": [1e16, 1.5e-7, -0.0, 2.0, 1e22, 9007199254740991, 0.1]}')
J("join-rewrite-nan-infinity", "json.loads takes NaN and Infinity and json.dumps writes them back", "pick", '{"people": [], "guests": {"ZZ21": NaN}, "w": [Infinity, -Infinity, NaN]}')
J("join-covers-guest-weight-nan", "a NaN guest weight is no weight, the person is still covered by the guest key", "holders", '{"people": [], "guests": {"ZZ11": NaN}}')
J("join-covers-guest-weight-string", "a guest weight written as text is read as a float, 'nan' and 'inf' are no weight, a plain word is none", "holders",
  '{"people": [], "guests": {"ZZ11": "5.5", "ZZ12": " nan ", "ZZ13": "inf", "ZZ14": "x"}}')
J("join-bad-json-text", "text that is not JSON: the guests read as none, and the covers read raises JSONDecodeError", "pick", '{"people": [,]}')
J("join-people-is-string", "people is a string: the join lists its characters (list of a str) and writes them back", "pick", '{"people": "ZZ11x"}')
J("join-people-is-string-covers", "people is a string: membership is by character, so an Employee ID of one letter is covered", "pick", '{"people": "ZQ"}',
  users=[user(1, "ADM"), user(2), user(3), user(11, "Z"), user(21, co="CoB")])
J("join-people-is-string-not-covers", "a string people list does not cover an ID that is the whole string", "pick", '{"people": "ZZ11"}')
J("join-people-has-list-entry", "a list entry in people is unhashable: set() raises TypeError in the covers read", "pick", '{"people": [["ZZ11"]]}')
J("join-people-is-number", "people is a number: truthy, not iterable, so the covers read raises TypeError", "pick", '{"people": 5}')
J("join-people-is-object", "people is an object: its keys are the members", "pick", '{"people": {"ZZ11": 1}}')
J("join-people-is-false", "people is false: it reads as an empty list and the join writes a list", "pick", '{"people": false, "keep": 1}')
J("join-dept-is-string", "departments is a string: membership is by character, a one-letter department is covered", "departments", '{"departments": "Sales"}',
  users=[user(1, "ADM"), user(2), user(3), user(11, dept="S"), user(21, co="CoB")])
J("join-dept-is-string-whole", "a department that is the whole string is not a member", "departments", '{"departments": "Sales"}')
J("join-dept-strip-python", "a department wrapped in Python-only whitespace (\\x1c \\x1d) is trimmed and covered", "departments", '{"departments": ["Sales"]}',
  users=[user(1, "ADM"), user(2), user(3), user(11, dept="\x1cSales\x1d"), user(21, co="CoB")])
J("join-dept-strip-bom-kept", "a byte-order mark is not Python whitespace: the department is not trimmed and is not covered", "departments", '{"departments": ["Sales"]}',
  users=[user(1, "ADM"), user(2), user(3), user(11, dept="\ufeffSales"), user(21, co="CoB")])
J("join-eid-strip-python", "an Employee ID wrapped in Python-only whitespace is trimmed and upper-cased; the guest key matches it", "holders",
  '{"people": [], "guests": {"ZZ11": 5}}', users=[user(1, "ADM"), user(2), user(3), user(11, "\x1fzz11\x85"), user(21, co="CoB")])
J("join-eid-bom-kept", "a byte-order mark in an Employee ID stays: the guest key does not match, the person is joined with the mark in the list", "holders",
  '{"people": [], "guests": {"ZZ11": 5}}', users=[user(1, "ADM"), user(2), user(3), user(11, "\ufeffzz11"), user(21, co="CoB")])
for cid, eid in (("arabic", "\u0663.0"), ("superscript", "\u00b2.0"), ("fullwidth", "\uff11\uff12.0"), ("devanagari-text", "\u0967x.0")):
    J("join-eid-unicode-dot-zero-%s" % cid, "an Employee ID %r: the .0 is dropped only when the rest is all Unicode digits (isdigit)" % eid, "holders", '{"people": []}',
      users=[user(1, "ADM"), user(2), user(3), user(11, eid), user(21, co="CoB")])
for cid, jg in (("superscript", "\u00b2"), ("fullwidth", "\uff11\uff15"), ("arabic", "\u0661\u0665"), ("circled", "\u2460"), ("spaced", " 15 "),
                ("float-text", "15.5"), ("signed", "+15"), ("int-float", 15.9)):
    J("join-grade-%s" % cid, "a job grade %r read by grade_num: isdigit true but int() refuses a superscript (ValueError); fullwidth and Arabic digits are numbers" % (jg,),
      "grade", '{"min": 10, "max": 20}', users=[user(1, "ADM"), user(2), user(3), user(11, jg=jg), user(21, co="CoB")])
J("join-grade-min-bool", "a grade bound that is a boolean counts as 0 or 1", "grade", '{"min": true, "max": 15.5}')
J("join-grade-min-string", "a grade bound that is text: comparing an int with a str raises TypeError", "grade", '{"min": "10"}')
J("join-grade-json-list", "a grade setup whose JSON is a list: .get raises AttributeError", "grade", '[1]')
J("join-grade-nan-bound", "a NaN bound compares false, so nobody is covered", "grade", '{"min": NaN}')
J("join-departments-json-null", "a JSON null for a departments setup raises AttributeError in the covers read", "departments", 'null')
J("join-everyone-bad-json", "an everyone setup returns before it uses the data, but the text is parsed first: bad JSON raises", "everyone", '{bad')
J("join-guests-not-object", "guests that is a list is read as no guests", "holders", '{"people": [], "guests": [1, 2]}')
# the tuple key: 1 and 1.0 are one key in a Python dict, "1" is another
add("tid-key-int-float", "an item whose subject id is written 11.0 meets the row's 11: one dict key, so the decision applies", [row(11, "KPI A")],
    [dict(item(11, "KPI A", [saved("s1", 7)], setup_id=8), subject_id=11.0)], decisions={D: "s1"}, bus=[bu(7, "CoA", "BU One", "holders", {"people": []})], direct=True)
add("tid-key-int-str", "an item whose subject id is the text '11' is another key than the row's 11: the line is not linked", [row(11, "KPI A")],
    [dict(item(11, "KPI A", [saved("s1", 7)], setup_id=8), subject_id="11")], decisions={D: "s1"}, bus=[bu(7, "CoA", "BU One", "holders", {"people": []})], direct=True)

J("join-grade-int-float-edge", "a float grade 15.9 is cut to 15 (int()), so it is inside a max of 15", "grade", '{"min": 10, "max": 15}',
  users=[user(1, "ADM"), user(2), user(3), user(11, jg=15.9), user(21, co="CoB")])
add("create-duplicate-approver", "the same approver twice is written twice (seq 1 and 2), never de-duplicated", [row(11, "KPI A", approver_ids=[3, 3])], direct=True)
_it = item(11, "KPI A", [saved("s1", 7)])
del _it["unit_co"]
add("item-missing-unit-co", "an item with no unit_co is a KeyError where the unit is compared", [row(11, "KPI A")], [_it], decisions={D: "s1"},
    bus=[bu(7, "CoA", "BU One", "holders", {"people": []})], direct=True)
_o = saved("s1", 7)
del _o["co"]
add("choice-missing-co", "a chosen option with no co is a KeyError where the unit is compared", [row(11, "KPI A")], [item(11, "KPI A", [_o])], decisions={D: "s1"},
    bus=[bu(7, "CoA", "BU One", "holders", {"people": []})], direct=True)

with open(os.path.join(HERE, "cases-midyear-13c.json"), "w") as f:
    json.dump({"comment": "Synthetic inputs for slice_midyear_13c.py; expectations come only from OneHR's own code.", "cases": cases}, f, indent=1)
    f.write("\n")
print("wrote %d cases" % len(cases))
