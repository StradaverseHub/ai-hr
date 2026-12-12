#!/usr/bin/env python3
"""Writes cases-midyear-13c2.json: synthetic worlds only (Person ZZ.., KPI names invented). Inputs, never expectations.

World: cycles 1 (year NULL), 2 (2026), 3 (2027: the Mid-Year flow), 4 (year 'x'); users 1 (admin, the `me`), 2-3 and 11-14 of unit CoA, 21-22 of unit CoB, guests
31-32 of CoC, 33 an admin, 34 a demo, 35 not taking part, 36 of BG2, 37 / 38 with the same Employee ID once padded, 41 "Aaron" of CoC (all BG1 but 36);
library KPIs 1-4. `direct: true` = a shape the real callers never produce (labelled, and run with foreign keys OFF).
`rollback_on_why`: the caller rolls back a (None, why) result as OneHR's callers do; `catch`: a caller catching GradehRefusal ("commit" = the import's
`_kti_make_setup`, "rollback" = the BU KPI page).
"""
import copy
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
S = "2000-01-01 00:00:00"
cases = []


def user(i, eid="auto", co="CoA", dept="Sales", jg=15, bg="BG1", **kw):
    e = "ZZ%d" % i if eid == "auto" else eid
    r = {"id": i, "username": "u%d" % i, "full_name": "Person %d" % i, "password_hash": "x", "role": "admin" if i == 1 else "user",
         "employee_id": e, "business_group": bg, "company": co, "department": dept, "job_grade": jg}
    r.update(kw)
    return r


USERS = ([user(1, "ADM"), user(2), user(3)] + [user(i) for i in (11, 12, 13, 14)] + [user(21, co="CoB"), user(22, co="CoB")]
         + [user(31, co="CoC"), user(32, " zz32 ", co="CoC"), user(33, co="CoC", role="admin"), user(34, co="CoC", is_demo=1),
            user(35, co="CoC", taking_part=0), user(36, co="CoC", bg="BG2"), user(37, co="CoC"), user(38, " ZZ37", co="CoC"),
            user(41, co="CoC", full_name="Aaron")])
CYCLES = [{"id": 1, "code": "C1", "name": "Cycle One", "created_at": S, "year": None}, {"id": 2, "code": "C2", "name": "Cycle Two", "created_at": S, "year": 2026},
          {"id": 3, "code": "C3", "name": "Cycle Three", "created_at": S, "year": 2027}, {"id": 4, "code": "C4", "name": "Cycle Four", "created_at": S, "year": "x"}]


def lib(i, co, name, **kw):
    r = {"id": i, "business_group": "BG1", "company": co, "department": "D", "tier_n": 1, "kpi_name": name, "category": "Cat L%d" % i,
         "unit": "RM (mil)", "method": "more", "created_at": S, "rate1": 1.0, "target": 5.0, "weightage_default": 10.0, "spread_json": "[1]"}
    r.update(kw)
    return r


LIBS = [lib(1, "*", "Library One"), lib(2, "*", "Library Two", unit=None, method="less"), lib(3, "CoA", "Library Three", bu_level=0),
        lib(4, "CoB", "Library Four", bu_level=0)]


def bu(i, co, name, cj=None, cyc=1, carriers="holders", **kw):
    r = {"id": i, "cycle_id": cyc, "business_group": "BG1", "company": co, "kpi_name": name, "method": "more", "carriers": carriers,
         "carriers_json": json.dumps(cj) if isinstance(cj, (dict, list)) else cj, "weight_mode": "own", "updated_at": S}
    r.update(kw)
    return r


def tgt(i, sid, name, w=20.0, cyc=1, **kw):
    r = {"id": i, "cycle_id": cyc, "subject_id": sid, "kpi_name": name, "weightage": w, "method": "more", "business_group": "BG1",
         "company": "CoA", "created_at": S, "updated_at": S}
    r.update(kw)
    return r


def world(**ov):
    w = {"cycles": copy.deepcopy(CYCLES), "users": copy.deepcopy(USERS), "library": copy.deepcopy(LIBS), "targets": [], "approvers": [], "bu": []}
    for k, v in ov.items():
        if k.endswith("_extra"):
            w[k[:-6]] = w[k[:-6]] + v
        else:
            w[k] = v
    return w


def add(cid, kind, seed=None, **kw):
    assert all(c["id"] != cid for c in cases), cid
    c = {"id": cid, "kind": kind, "seed": seed if seed is not None else world()}
    c.update(kw)
    cases.append(c)


def st(name="KPI A", n=2, **kw):
    r = {"kpi_name": name, "pick": False, "library_id": None, "category": "Cat", "unit": "%", "method": "more", "rate1": 1.0, "rate2": 2.0, "rate3": 3.0,
         "rate4": 4.0, "rate5": 5.0, "threshold": 0.5, "target": 10.0, "multiple": 2, "excellence": 12.0, "carriers": "holders",
         "carriers_json": json.dumps({"people": ["ZZ11", "ZZ12"]}), "weight_mode": "own", "weight": None, "bands_json": None, "n": n}
    r.update(kw)
    return r


def cj(d):
    return json.dumps(d)


MID = {"mid_rate1": 11.0, "mid_rate2": 12.0, "mid_rate3": 13.0, "mid_rate4": 14.0, "mid_rate5": 15.0, "mid_threshold": 1.5, "mid_target": 20.0,
       "mid_multiple": 3, "mid_excellence": 22.0}
MIDROW = {"mid_rate1": 7.0, "mid_target": 8.0, "mid_multiple": 4}
GOOD = {"counts": {"added": 2}}


def so(cid, st_, act=1, co="CoA", people=(11, 12), seed=None, **kw):
    add(cid, "save_one", seed, act=act, bg="BG1", co=co, lib=kw.pop("lib", None), st=st_, people=list(people), **kw)


# ---- save_one: the figure sets, flow27 or not ---------------------------------------------------------------------------------------------------
so("so-insert-plain", st(), script=GOOD)
so("so-insert-n1-singular", st(n=1), people=(11,), script={"counts": {"added": 1}})
so("so-insert-n0-people", st(n=0, carriers_json=None), people=(), script={"counts": {}})
so("so-insert-flow27-mid-given", st(**MID), act=3, script=GOOD)
so("so-insert-flow27-mid-absent", st(), act=3, script=GOOD)
so("so-insert-nonflow-mid-given", st(**MID), act=1, script=GOOD)
so("so-insert-year-2026-nonflow", st(**MID), act=2, script=GOOD)
so("so-insert-year-text-nonflow", st(**MID), act=4, script=GOOD)
so("so-insert-grade-weights", st(weight_mode="grade", bands_json=json.dumps([{"min": 12, "max": 14, "w": 30}, {"min": 15, "max": None, "w": 20}])),
   script=GOOD)
so("so-update-nonflow-mid-from-row", st(), seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"]}, **MIDROW)]), script=GOOD)
so("so-update-nonflow-mid-given-not-written", st(**MID), seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"]}, **MIDROW)]), script=GOOD)
so("so-update-flow27-mid-from-row", st(), act=3, seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"]}, cyc=3, **MIDROW)]), script=GOOD)
so("so-update-flow27-mid-given", st(**MID), act=3, seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"]}, cyc=3, **MIDROW)]), script=GOOD)
so("so-update-flow27-mid-partial-given", st(mid_target=99.0), act=3, seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"]}, cyc=3, **MIDROW)]),
   script=GOOD)
so("so-update-other-unit-is-insert", st(), seed=world(bu=[bu(1, "CoB", "KPI A", {"people": ["ZZ21"]})]), script=GOOD)
so("so-update-other-cycle-is-insert", st(), seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"]}, cyc=2)]), script=GOOD)
so("so-update-other-name-is-insert", st(), seed=world(bu=[bu(1, "CoA", "KPI B", {"people": ["ZZ11"]})]), script=GOOD)

# ---- save_one: made and guests carried -----------------------------------------------------------------------------------------------------------
so("so-made-carried", st(carriers_json=cj({"people": ["ZZ11"]})), seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "made": "copy"})]), script=GOOD)
so("so-made-flag-and-own-guests", st(carriers_json=cj({"people": ["ZZ11"], "guests": {"ZZ32": 5}})),
   seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "made": "flag", "guests": {"ZZ31": 10}})]), script=GOOD)
so("so-made-with-no-st-json", st(carriers_json=None), seed=world(bu=[bu(1, "CoA", "KPI A", {"made": "copy"})]), script=GOOD)
so("so-guests-carried", st(), seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {"ZZ31": 10, "ZZ32": 20}})]), script=GOOD)
so("so-guests-own-kept-no-made", st(carriers_json=cj({"people": ["ZZ11"], "guests": {"ZZ32": 5}})),
   seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {"ZZ31": 10}})]), script=GOOD)
so("so-guests-own-empty-map-kept", st(carriers_json=cj({"people": ["ZZ11"], "guests": {}})),
   seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {"ZZ31": 10}})]), script=GOOD)
so("so-guests-saved-empty-map", st(), seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {}})]), script=GOOD)
so("so-guests-carried-st-json-none", st(carriers_json=None), seed=world(bu=[bu(1, "CoA", "KPI A", {"guests": {"ZZ31": 10}})]), script=GOOD)
so("so-guests-carried-st-json-empty", st(carriers_json=""), seed=world(bu=[bu(1, "CoA", "KPI A", {"guests": {"ZZ31": 10}})]), script=GOOD)
so("so-no-row-no-json", st(carriers_json=None, carriers="everyone"), script=GOOD)
so("so-saved-json-none-no-guests", st(), seed=world(bu=[bu(1, "CoA", "KPI A", None)]), script=GOOD)
so("so-saved-json-null-direct", st(), seed=world(bu=[bu(1, "CoA", "KPI A", "null")]), script=GOOD, direct=True)

# ---- save_one: pick from the library -------------------------------------------------------------------------------------------------------------
so("so-pick-flag", st(pick=True, carriers_json=cj({"people": ["ZZ11"]})), lib=3, script=GOOD)
so("so-pick-copy-new", st(pick=True), lib=1, script=GOOD)
so("so-pick-copy-from-other-unit-row", st(pick=True), lib=4, script=GOOD)
so("so-pick-copy-existing", st(pick=True), lib=1, script=GOOD,
   seed=world(library_extra=[lib(5, "CoA", "Library One", bu_level=0, active=0, category="stale", unit="stale", rate1=None)]))
so("so-pick-replaces-made-and-keeps-guests", st(pick=True, carriers_json=cj({"people": ["ZZ11"]})), lib=3,
   seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "made": "copy", "guests": {"ZZ31": 10}})]), script=GOOD)
so("so-pick-flag-lib-two-letters-company-star", st(pick=True, carriers_json=None), lib=2, script=GOOD)
so("so-pick-none-lib-direct", st(pick=True), lib=None, script=GOOD, direct=True)

# ---- save_one: the added people's weights (added_w) -----------------------------------------------------------------------------------------------
AW = {"ZZ12": 0.1 + 0.2, "ZZ11": 1e-07, "ZZ13": 100, "ZZ14": 12.5, "ZZ10": 1234567, "ZZ9": 0.000123456789}
so("so-added-w-g-formats", st(carriers_json=cj({"people": ["ZZ11"], "added_w": AW})), script=GOOD)
so("so-added-w-single", st(carriers_json=cj({"people": ["ZZ11"], "added_w": {"ZZ12": 25}})), script=GOOD)
so("so-added-w-cleaned-keeps-guests-and-made", st(carriers_json=cj({"people": ["ZZ11"], "added_w": {"ZZ12": 25}})),
   seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "made": "copy", "guests": {"ZZ31": 10}})]), script=GOOD)
so("so-added-w-pick-made", st(pick=True, carriers_json=cj({"people": ["ZZ11"], "added_w": {"ZZ12": 25}})), lib=3, script=GOOD)
so("so-added-w-empty-stays", st(carriers_json=cj({"people": ["ZZ11"], "added_w": {}})), script=GOOD)
so("so-added-w-null-stays", st(carriers_json=cj({"people": ["ZZ11"], "added_w": None})), script=GOOD)
so("so-added-w-apply-reads-it", st(carriers_json=cj({"people": ["ZZ11"], "added_w": {"ZZ12": 25}})), script={"counts": {"added": 1}})

# ---- save_one: the Grade H refresh and GradehRefusal (the insert-then-refusal path) -------------------------------------------------------------
GH_BAD = {"gradeh": [False, "A Grade H line cannot follow this target.", {}]}
WR = {"writes": [tgt(101, 11, "KPI A", 20.0, bu_kpi_id=1), tgt(102, 12, "KPI A", 25.0, bu_kpi_id=1)]}
for how in ("commit", "rollback", None):
    tag = "none" if how is None else how
    kw = {} if how is None else {"catch": how}
    if how == "commit":   # direct: the import's _kti_make_setup passes people=[] and _bu_kpi_apply returns at once on an empty pool, so people and scripted target writes never reach a commit catch there
        kw["direct"] = True
    so("so-gh-refusal-insert-catch-%s" % tag, st(), script=dict(GH_BAD, apply={"counts": {"added": 2}, "writes": WR["writes"]}), **kw)
    so("so-gh-refusal-insert-added-w-catch-%s" % tag, st(carriers_json=cj({"people": ["ZZ11"], "added_w": {"ZZ12": 25}})),
       script=dict(GH_BAD, apply={"counts": {"added": 1}, "writes": WR["writes"]}), **kw)
    so("so-gh-refusal-update-catch-%s" % tag, st(target=77.0), seed=world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"]}, target=1.0)]),
       script=dict(GH_BAD, apply={"counts": {"updated": 1}, "writes": []}), **kw)
so("so-gh-refusal-why-none", st(), script={"gradeh": [False, None, {}], "apply": {"counts": {}}}, catch="rollback")
so("so-gh-refusal-with-remark-still-no-audit", st(), script=dict(GH_BAD, remark="R", apply={"counts": {"added": 2}}), catch="commit", direct=True)   # direct: people (11, 12) never reach the import's commit catch (people=[])
so("so-gh-refusal-import-path-catch-commit", st(), people=(), script=dict(GH_BAD, apply={"counts": {}}), catch="commit")   # the real import shape: no people, no target writes
so("so-gh-off-no-refresh-call", st(), script=dict(GH_BAD, apply=GOOD["counts"] and GOOD), gh_refresh=False)
so("so-gh-on-ok", st(), script={"gradeh": [True, None, {}], "apply": GOOD["counts"] and GOOD}, gh_refresh=True)
so("so-gh-on-zero-ok-value", st(), script={"gradeh": [0, "x", {}], "apply": GOOD["counts"] and GOOD})

# ---- save_one: audit words ---------------------------------------------------------------------------------------------------------------------
so("so-audit-remark-appended", st(), script={"remark": "Because R1", "apply": GOOD})
so("so-audit-remark-already-in-detail", st(), script={"remark": "KPI A", "apply": GOOD})
so("so-audit-remark-empty", st(), script={"remark": "", "apply": GOOD})
so("so-audit-display-scripted", st(), script={"display": {"BG1|CoA": "Unit A"}, "apply": GOOD})
so("so-audit-display-none-falls-to-company", st(), script={"display": {"BG1|CoA": None}, "apply": GOOD})
so("so-audit-display-empty-falls-to-company", st(), script={"display": {"BG1|CoA": ""}, "apply": GOOD})
so("so-audit-quote-in-name", st(name="KPI 'Q' A"), script={"apply": GOOD})
TRAIL_ALL = {"added": 1, "updated": 2, "removed": 3, "with_results": 4, "remoderated": 5, "held": 9, "differs": 3, "own": 6, "kept_moderated": 7,
             "released": 8, "set_aside": 2}
so("so-audit-trail-all", st(), script={"apply": {"counts": TRAIL_ALL}})
so("so-audit-trail-none", st(), script={"apply": {"counts": {}}})
so("so-audit-pick-suffix-and-added-w", st(pick=True, carriers_json=cj({"people": ["ZZ11"], "added_w": {"ZZ12": 25, "ZZ13": 5}})), lib=3,
   script={"apply": {"counts": {"added": 2}}})
so("so-audit-actor-and-action", st(), script={"apply": GOOD})

# ---- save_one: the pool and the hooks it feeds ---------------------------------------------------------------------------------------------------
so("so-pool-guests-on-apply", st(carriers_json=cj({"people": ["ZZ11"], "guests": {"ZZ31": 10, "ZZ32": 20}})), script={"apply": GOOD})
so("so-pool-guest-already-a-person", st(carriers_json=cj({"people": ["ZZ11"], "guests": {"ZZ11": 10}})), script={"apply": GOOD})
so("so-apply-locked-ok-and-no-only", st(), script={"apply": GOOD})

# ---- save_one: touched (what the apply notes for the follow) ----------------------------------------------------------------------------------------
so("so-touched-none-given", st(), script={"apply": {"counts": GOOD["counts"], "touch": [[11, True], [12, False]]}})
so("so-touched-empty-collects", st(), touched={}, script={"apply": {"counts": GOOD["counts"], "touch": [[11, False], [12, True]]}})
so("so-touched-retarget-kept-over-plain", st(), touched={"11": True}, script={"apply": {"counts": GOOD["counts"], "touch": [[11, False]]}})
so("so-touched-plain-then-retarget", st(), touched={"11": False}, script={"apply": {"counts": GOOD["counts"], "touch": [[11, True]]}})
so("so-touched-passed-through-to-apply", st(), touched={"11": True, "12": False}, script={"apply": GOOD})

# ---- add_guest ---------------------------------------------------------------------------------------------------------------------------------
SETUP = [bu(1, "CoA", "KPI A", {"people": ["ZZ11"]})]
TG = [tgt(50, 31, "File name", 15.0, company="CoC"), tgt(51, 32, "Other", 15.0, company="CoC"), tgt(52, 31, "Cycle two", 15.0, cyc=2, company="CoC")]
LINK = {"counts": {"added": 1}}


def ag(cid, person=31, weight="12.5", setup_row=None, targets=None, **kw):
    sd = world(bu=setup_row if setup_row is not None else copy.deepcopy(SETUP), targets=targets if targets is not None else [])
    add(cid, "add_guest", sd, act=1, setup=1, person=person, weight=weight, **kw)


ag("ag-ok-basic", script={"apply": LINK})
ag("ag-ok-n-carry-singular", setup_row=[bu(1, "CoA", "KPI A", {})], script={"apply": LINK})
ag("ag-ok-no-json", setup_row=[bu(1, "CoA", "KPI A", None)], script={"apply": LINK})
ag("ag-ok-people-none", setup_row=[bu(1, "CoA", "KPI A", {"people": None})], script={"apply": LINK})
ag("ag-ok-guests-null", setup_row=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": None})], script={"apply": LINK})
for tag, w in (("pct", "30%"), ("words", "abc"), ("none", None), ("blank", ""), ("spaces", " 0.1 "), ("int", 5), ("big", 1234567), ("float-sum", 0.1 + 0.2),
               ("nan", "nan"), ("inf", "inf"), ("neg-inf", "-inf"), ("huge", "1e400"), ("tiny", "1e-07")):
    ag("ag-weight-%s" % tag, weight=w, script={"apply": LINK})
ag("ag-existing-guest-replaced", setup_row=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {"ZZ31": 5, "ZZ99": 7}})], weight="9", script={"apply": LINK})
ag("ag-existing-guest-lowercase-key", setup_row=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {"zz31": 5}})], weight="9", script={"apply": LINK})
ag("ag-lowercase-padded-eid", person=32, script={"apply": LINK})
ag("ag-refused", script={"refusal": {"31": "Not allowed here."}, "apply": LINK})
ag("ag-refused-weight-none-passes-empty", weight=None, script={"refusal": {"31": "Not allowed here."}})
ag("ag-person-none-refused", person=None, script={"refusal": {"None": "Pick a person."}})
ag("ag-person-missing-direct", person=999, script={"refusal": {"999": None}}, direct=True)
ag("ag-person-none-unrefused-direct", person=None, direct=True)
ag("ag-adopt-ok", targets=TG, adopt=50, script={"apply": {"counts": {"updated": 1}}})
ag("ag-adopt-ok-unchanged", targets=TG, adopt=50, script={"apply": {"counts": {}}})
ag("ag-adopt-wrong-subject", targets=TG, adopt=51, script={"apply": {"counts": {"updated": 1}}})
ag("ag-adopt-wrong-cycle", targets=TG, adopt=52, script={"apply": {"counts": {"updated": 1}}})
ag("ag-adopt-missing-line", targets=TG, adopt=77, script={"apply": {"counts": {"updated": 1}}})
ag("ag-adopt-zero-is-not-adopt", targets=TG, adopt=0, script={"apply": LINK})
ag("ag-adopt-held-rollback", targets=TG, adopt=50, script={"apply": {"counts": {"held": 1}}}, rollback_on_why=True)
ag("ag-adopt-held-no-rollback", targets=TG, adopt=50, script={"apply": {"counts": {"held": 1}}})
ag("ag-adopt-added-rollback", targets=TG, adopt=50, script={"apply": {"counts": {"added": 1}}}, rollback_on_why=True)
ag("ag-adopt-added-no-rollback", targets=TG, adopt=50, script={"apply": {"counts": {"added": 1}}})
ag("ag-adopt-line-unlinked-by-apply", targets=TG, adopt=50, script={"apply": {"counts": {"updated": 1}, "writes": []}}, rollback_on_why=True)
ag("ag-notadopt-added-zero-rollback", script={"apply": {"counts": {"updated": 1}}}, rollback_on_why=True)
ag("ag-notadopt-added-zero-no-rollback", script={"apply": {"counts": {"updated": 1}}})
ag("ag-notadopt-added-two-rollback", script={"apply": {"counts": {"added": 2}}}, rollback_on_why=True)
ag("ag-notadopt-held-added-one-ok", script={"apply": {"counts": {"added": 1, "held": 1}}})
ag("ag-touched-collects", touched={}, script={"apply": {"counts": {"added": 1}, "touch": [[31, False]]}})
ag("ag-touched-retarget", touched={"31": False}, script={"apply": {"counts": {"added": 1}, "touch": [[31, True]]}})
ag("ag-touched-none", script={"apply": {"counts": {"added": 1}, "touch": [[31, True]]}})
ag("ag-display-person-none", script={"display": {"BG1|CoC": None}, "apply": LINK})
ag("ag-display-setup-none", script={"display": {"BG1|CoA": None}, "apply": LINK})
ag("ag-display-scripted", script={"display": {"BG1|CoA": "Unit A", "BG1|CoC": "Unit C"}, "apply": LINK})
ag("ag-remark", script={"remark": "R2", "apply": LINK})
ag("ag-person-other-bg-ok-by-script", person=36, script={"apply": LINK})
ag("ag-guest-write-with-lines", targets=TG, script={"apply": {"counts": {"added": 1}, "writes": [tgt(103, 31, "KPI A", 12.5, company="CoC", bu_kpi_id=1)]}})

# ---- pool ----------------------------------------------------------------------------------------------------------------------------------------
def pl(cid, guests, people=(11, 12), setup_json="auto", seed=None, **kw):
    sj = cj({"people": ["ZZ11"], "guests": guests}) if setup_json == "auto" else setup_json
    sd = seed if seed is not None else world(bu=[bu(1, "CoA", "KPI A", sj)])
    add(cid, "pool", sd, act=1, setup=1, people=list(people), **kw)


pl("pool-no-guests", None)
pl("pool-empty-guests", {})
pl("pool-guests-not-a-map", ["ZZ31"])
pl("pool-bad-json", None, setup_json="not json")
pl("pool-json-none", None, setup_json=None)
pl("pool-json-list", None, setup_json="[1]")
pl("pool-basic", {"ZZ31": 10, "zz32": 20})
pl("pool-order-by-name-not-id", {"ZZ31": 10, "ZZ41": 5, "ZZ37": 7})
pl("pool-filters", {"ZZ31": 1, "ZZ33": 1, "ZZ34": 1, "ZZ35": 1, "ZZ36": 1, "ZZ77": 1, "ZZ41": 1})
pl("pool-padded-and-plain-eid-both-in", {"ZZ37": 1})
pl("pool-padded-eid-matches", {"ZZ32": 1})
pl("pool-dedup-person-first", {"ZZ11": 1, "ZZ31": 1})
pl("pool-guest-eid-blank-skipped", {"": 1, "  ": 1, "ZZ31": 1})
pl("pool-guest-bad-weight-still-in", {"ZZ31": "abc", "ZZ41": None})
pl("pool-people-order-kept", {"ZZ31": 1}, people=(14, 11, 13))
pl("pool-full-rows", {"ZZ31": 1, "ZZ41": 1})
pl("pool-ids-only-no-guests-copy", None, ids=True)
# 900 / 901 guests: chunks of 900 Employee IDs; the names run against the Employee IDs so a chunk edge shows in the order
for n in (899, 900, 901, 1800, 1801):
    names = {str(j): "N%04d" % (n - j) for j in range(n)}
    gmap = {"GG%04d" % j: 1 for j in range(n)}
    pl("pool-chunks-%d" % n, gmap, people=(11,), ids=True,
       seed=dict(world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": gmap})]),
                 bulk_users=[{"from": 1000, "n": n, "pre": "GG", "bg": "BG1", "co": "CoC", "names": names}]))
pl("pool-chunk-edge-other-group-excluded", dict({"GG%04d" % j: 1 for j in range(900)}, GH0000=1), people=(11,), ids=True,
   seed=dict(world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": dict({"GG%04d" % j: 1 for j in range(900)}, GH0000=1)})]),
             bulk_users=[{"from": 1000, "n": 900, "pre": "GG", "bg": "BG1", "co": "CoC"}, {"from": 3000, "n": 1, "pre": "GH", "bg": "BG2", "co": "CoC"}]))

# ---- weight ----------------------------------------------------------------------------------------------------------------------------------------
P = {"employee_id": "ZZ11", "job_grade": 15}


def wt(cid, s, person=None, line=None, **kw):
    base = {"carriers_json": None, "weight_mode": "one", "weight": 10.0, "bands_json": None}
    base.update(s)
    add(cid, "weight", world(), s=base, person=person or P, line=line, **kw)


wt("wt-one", {})
wt("wt-one-weight-none", {"weight": None})
wt("wt-guest-line-weight", {"carriers_json": cj({"guests": {"ZZ11": 7}})}, line={"weightage": 30.0})
wt("wt-guest-line-weight-none-uses-guest", {"carriers_json": cj({"guests": {"ZZ11": 7}})}, line={"weightage": None})
wt("wt-guest-no-line", {"carriers_json": cj({"guests": {"ZZ11": 7}})})
wt("wt-guest-empty-line-falsy", {"carriers_json": cj({"guests": {"ZZ11": 7}})}, line={})
wt("wt-guest-weight-none", {"carriers_json": cj({"guests": {"ZZ11": "abc"}})})
wt("wt-guest-lowercase-eid", {"carriers_json": cj({"guests": {"zz11": 7}})}, person={"employee_id": " zz11 ", "job_grade": 15})
wt("wt-guest-own-mode-beats-rule", {"carriers_json": cj({"guests": {"ZZ11": 7}}), "weight_mode": "own"})
wt("wt-guest-grade-mode-beats-rule", {"carriers_json": cj({"guests": {"ZZ11": 7}}), "weight_mode": "grade", "bands_json": json.dumps([{"min": 1, "max": 99, "w": 50}])})
wt("wt-not-a-guest-mode-one", {"carriers_json": cj({"guests": {"ZZ99": 7}})})
wt("wt-own-line", {"weight_mode": "own"}, line={"weightage": 33.0})
wt("wt-own-line-weight-none", {"weight_mode": "own"}, line={"weightage": None})
wt("wt-own-line-zero", {"weight_mode": "own"}, line={"weightage": 0})
wt("wt-own-no-line-added", {"weight_mode": "own", "carriers_json": cj({"added_w": {"ZZ11": 14.5}})})
wt("wt-own-no-line-added-lowercase-key", {"weight_mode": "own", "carriers_json": cj({"added_w": {"zz11": 14.5}})})
wt("wt-own-no-line-added-padded-person", {"weight_mode": "own", "carriers_json": cj({"added_w": {"ZZ11": 14.5}})}, person={"employee_id": " zz11 ", "job_grade": 15})
wt("wt-own-no-line-added-null", {"weight_mode": "own", "carriers_json": cj({"added_w": None})})
wt("wt-own-no-line-no-json", {"weight_mode": "own"})
wt("wt-own-no-line-empty-json", {"weight_mode": "own", "carriers_json": ""})
wt("wt-own-no-line-bad-json", {"weight_mode": "own", "carriers_json": "{bad"})
wt("wt-own-no-line-json-null", {"weight_mode": "own", "carriers_json": "null"})
wt("wt-own-empty-line-falsy", {"weight_mode": "own", "carriers_json": cj({"added_w": {"ZZ11": 14.5}})}, line={})
BANDS = json.dumps([{"min": 12, "max": 14, "w": 30}, {"min": 15, "max": 17, "w": 20}, {"min": 18, "max": None, "w": 10}])
wt("wt-grade-band", {"weight_mode": "grade", "bands_json": BANDS})
wt("wt-grade-band-edge-low", {"weight_mode": "grade", "bands_json": BANDS}, person={"employee_id": "ZZ11", "job_grade": 12})
wt("wt-grade-band-edge-high", {"weight_mode": "grade", "bands_json": BANDS}, person={"employee_id": "ZZ11", "job_grade": 17})
wt("wt-grade-band-open-high", {"weight_mode": "grade", "bands_json": BANDS}, person={"employee_id": "ZZ11", "job_grade": 30})
wt("wt-grade-below-all-bands", {"weight_mode": "grade", "bands_json": BANDS}, person={"employee_id": "ZZ11", "job_grade": 5})
wt("wt-grade-letter", {"weight_mode": "grade", "bands_json": BANDS}, person={"employee_id": "ZZ11", "job_grade": "H"})
wt("wt-grade-text-number", {"weight_mode": "grade", "bands_json": BANDS}, person={"employee_id": "ZZ11", "job_grade": " 13 "})
wt("wt-grade-no-bands-none", {"weight_mode": "grade", "bands_json": None})
wt("wt-grade-empty-bands", {"weight_mode": "grade", "bands_json": "[]"})
wt("wt-grade-band-weight-zero", {"weight_mode": "grade", "bands_json": json.dumps([{"min": None, "max": None, "w": 0}])})
wt("wt-grade-not-ignoring-line", {"weight_mode": "grade", "bands_json": BANDS}, line={"weightage": 99.0})
wt("wt-one-not-ignoring-line", {}, line={"weightage": 99.0})

# ---- add_weight / guests / band / eid / cols / flow27 / unit_row / trail / touch / flush ---------------------------------------------------------
for i, raw in enumerate([None, "", "  ", "12.5", "30%", " 7 % ", "%", "abc", "nan", "NaN", "inf", "-inf", "Infinity", "1e400", "-1e400", "1e-07", 5, 5.5, 0,
                         "-3", "1,5", "1_0", "0x10", "٣", True, " 0.1 ", "12.5%%", "+4", float("1e300")]):
    add("aw-%02d" % i, "add_weight", world(), raw=("nan-float" if False else raw))
add("aw-float-nan-direct", "add_weight", world(), raw="nan")
gs = [("empty", None), ("none-json", None), ("bad-json", "{bad"), ("list-json", "[1]"), ("json-null", "null"), ("no-guests", cj({"people": []})),
      ("guests-null", cj({"guests": None})), ("guests-list", cj({"guests": ["ZZ1"]})), ("guests-str", cj({"guests": "ZZ1"})), ("guests-empty", cj({"guests": {}})),
      ("plain", cj({"guests": {"ZZ1": 10, "zz2": "20", " zz3 ": 30.5}})), ("blank-eid", cj({"guests": {"": 1, "  ": 2, "ZZ4": 3}})),
      ("bad-weights", cj({"guests": {"A": "abc", "B": None, "C": [1], "D": {"x": 1}, "E": True, "F": "1e400", "G": "nan", "H": "-inf", "I": "inf", "J": " 4 "}})),
      ("dot-zero", cj({"guests": {"123.0": 1, "12.5": 2, "ab.0": 3}})), ("dup-after-norm", cj({"guests": {"zz1": 1, "ZZ1": 2}})),
      ("weight-zero", cj({"guests": {"ZZ1": 0}})), ("weight-negative", cj({"guests": {"ZZ1": -5}})), ("inf-float", '{"guests": {"ZZ1": Infinity, "ZZ2": -Infinity, "ZZ3": NaN}}')]
for tag, j in gs:
    add("guests-%s" % tag, "guests", world(), s={"carriers_json": j})
add("guests-row-key-missing-direct", "guests", world(), s={}, direct=True)
add("guests-weight-finite", "guests", world(), s={"carriers_json": '{"guests": {"ZZ1": 1e999, "ZZ2": -1e999, "ZZ3": NaN, "ZZ4": 12.5, "ZZ5": "inf", "ZZ6": "-Infinity"}}'})
BA = [{"min": 12, "max": 14, "w": 30}, {"min": 15, "max": None, "w": 20}]
for tag, bands, g in (("in-first", BA, 13), ("low-edge", BA, 12), ("high-edge", BA, 14), ("open-high", BA, 99), ("below", BA, 11), ("none-grade", BA, None),
                      ("zero-grade", [{"min": None, "max": 5, "w": 1}], 0), ("open-low", [{"min": None, "max": 14, "w": 5}], 3), ("fully-open", [{"min": None, "max": None, "w": 9}], 7),
                      ("none-bands", None, 5), ("empty-bands", [], 5), ("first-wins", [{"min": 1, "max": 20, "w": 1}, {"min": 5, "max": 9, "w": 2}], 7),
                      ("min-zero-not-open", [{"min": 0, "max": 5, "w": 1}], 0), ("max-zero-not-open", [{"min": None, "max": 0, "w": 1}], 0),
                      ("max-zero-above", [{"min": None, "max": 0, "w": 1}], 1)):
    add("band-%s" % tag, "band", world(), bands=bands, g=g)
for tag, vals, grades in [("eid", [None, "", "  zz1 ", "ZZ2", "123.0", "123.00", "12.5", "ab.0", ".0", "1.0", 12, 12.0, "x.0 ", 0, False, True, "a\tb"],
                           [None, True, False, 0, 12, 12.9, -1.5, "", " 15 ", "15", "H", "G12", "1 2", "-3", "٣", "15.0", 0.0, float("1e3")])]:
    add("eid-%s" % tag, "eid", world(), vals=vals, grades=grades)
for tag, a in (("id-null-year", 1), ("id-2026", 2), ("id-2027", 3), ("id-text-year", 4), ("id-missing", 99), ("id-str", "3"), ("id-str-padded", " 3 "),
               ("id-str-words", "abc"), ("id-zero", 0), ("none", None), ("false", False), ("true", True), ("row-2027", {"row": 3}), ("row-2026", {"row": 2}),
               ("row-null", {"row": 1}), ("row-text", {"row": 4}), ("dict-2027", {"dict": {"year": 2027}}), ("dict-2026", {"dict": {"year": 2026}}),
               ("dict-text-2027", {"dict": {"year": "2027"}}), ("dict-float-2030", {"dict": {"year": 2030.0}}), ("dict-bool", {"dict": {"year": True}}),
               ("dict-no-year", {"dict": {"id": 3}}), ("dict-year-none", {"dict": {"year": None}}), ("dict-empty", {"dict": {}}), ("float-raw", {"raw": 3.0}),
               ("str-float", "3.0"), ("big-year", {"dict": {"year": 9999}}), ("edge-2026-9", {"dict": {"year": 2026}}), ("negative-id", -1)):
    add("flow27-%s" % tag, "flow27", world(), steps=[a], **({"direct": True} if tag == "float-raw" else {}))
add("flow27-cache-stale-within-one-request", "flow27", world(), steps=[3, {"set_year": [3, 2026]}, 3, {"set_year": [2, 2027]}, 2, 2])
add("flow27-cache-miss-reads-fresh", "flow27", world(), steps=[{"set_year": [1, 2027]}, 1, "1", " 1 ", 2, {"set_year": [2, 2030]}, 2, 3])
add("flow27-missing-then-created", "flow27", world(), steps=[99, 99])
for tag, a in (("id-flow", 3), ("id-plain", 1), ("row-flow", {"row": 3}), ("row-plain", {"row": 2}), ("dict-flow", {"dict": {"year": 2027}}), ("none", None),
               ("id-text-year", 4)):
    add("cols-%s" % tag, "cols", world(), act=a)
for tag, lb, co in (("flag-star", 1, "CoA"), ("flag-own", 3, "CoA"), ("flag-sets-updated-by", 3, "CoA"), ("copy-new", 1, "CoB"), ("copy-new-from-unit-row", 3, "CoB"),
                    ("copy-new-from-other-unit", 4, "CoA"), ("copy-star-to-star", 2, "CoZ")):
    add("unit_row-%s" % tag, "unit_row", world(), lib=lb, co=co)
add("unit_row-copy-existing-inactive", "unit_row", world(library_extra=[lib(5, "CoB", "Library One", bu_level=0, active=0, category="stale", unit="stale", rate1=9.0, method="less")]),
    lib=1, co="CoB")
add("unit_row-copy-existing-different-tier-is-new", "unit_row", world(library_extra=[lib(5, "CoB", "Library One", tier_n=2, bu_level=0)]), lib=1, co="CoB")
add("unit_row-copy-existing-different-grade-is-new", "unit_row", world(library_extra=[lib(5, "CoB", "Library One", job_grade="12", bu_level=0)]), lib=1, co="CoB")
add("unit_row-copy-existing-different-dept-is-new", "unit_row", world(library_extra=[lib(5, "CoB", "Library One", department="Z", bu_level=0)]), lib=1, co="CoB")
add("unit_row-copy-existing-different-bg-is-new", "unit_row", world(library_extra=[lib(5, "CoB", "Library One", business_group="BG2", bu_level=0)]), lib=1, co="CoB")
add("unit_row-copy-drops-numbers", "unit_row", world(library=[lib(1, "*", "Library One", rate1=1.0, rate2=2.0, rate3=3.0, rate4=4.0, rate5=5.0, threshold=1.0,
                                                                multiple=3, excellence=9.0, target=7.0, weightage_default=12.0, spread_json="[1,2]")]), lib=1, co="CoB")
add("unit_row-lib-company-star-equals-co-star", "unit_row", world(), lib=2, co="*")
for i, a in enumerate([0, 1, 2, 3, 9, 299, 300, 301]):
    pass
for n in ({}, {"with_results": 1}, {"remoderated": 2}, {"held": 5, "differs": 2}, {"held": 2, "differs": 2}, {"held": 3, "differs": 0}, {"own": 4},
          {"kept_moderated": 6}, {"kept_moderated": 0}, {"released": 3}, {"released": 0}, {"set_aside": 8}, {"set_aside": 0},
          {"with_results": 1, "remoderated": 2, "held": 5, "differs": 2, "own": 4, "kept_moderated": 6, "released": 3, "set_aside": 8}):
    pass
trails = [("empty", {}), ("with-results", {"with_results": 1}), ("remoderated", {"remoderated": 2}), ("held-differs", {"held": 5, "differs": 2}),
          ("held-all-differs", {"held": 2, "differs": 2}), ("held-acted", {"held": 3, "differs": 0}), ("own", {"own": 4}), ("kept-moderated", {"kept_moderated": 6}),
          ("kept-moderated-zero", {"kept_moderated": 0}), ("released", {"released": 3}), ("released-zero", {"released": 0}), ("set-aside", {"set_aside": 8}),
          ("set-aside-zero", {"set_aside": 0}), ("all", {"with_results": 1, "remoderated": 2, "held": 5, "differs": 2, "own": 4, "kept_moderated": 6,
                                                         "released": 3, "set_aside": 8}),
          ("held-less-than-differs", {"held": 1, "differs": 3})]
for tag, n in trails:
    full = {"with_results": 0, "remoderated": 0, "held": 0, "differs": 0, "own": 0}
    full.update(n)
    add("trail-%s" % tag, "trail", world(), n=full)
# touch: the writers' note of who to follow (touch-none, touch-keeps-retarget)
add("touch-none", "touch", world(), touched=None, calls=[[11, None], [12, True]])
add("touch-none-retarget-only", "touch", world(), touched=None, calls=[[11, True]])
add("touch-empty-plain", "touch", world(), touched={}, calls=[[11, None]])
add("touch-empty-retarget", "touch", world(), touched={}, calls=[[11, True]])
add("touch-keeps-retarget", "touch", world(), touched={}, calls=[[11, True], [11, False]])
add("touch-keeps-retarget-default-arg", "touch", world(), touched={}, calls=[[11, True], [11, None]])
add("touch-keeps-retarget-preexisting", "touch", world(), touched={"11": True}, calls=[[11, False]])
add("touch-plain-then-retarget", "touch", world(), touched={}, calls=[[11, False], [11, True]])
add("touch-plain-stays-plain", "touch", world(), touched={"11": False}, calls=[[11, False], [11, None]])
add("touch-falsy-uid-zero", "touch", world(), touched={}, calls=[[0, True], [None, True], [12, False]])
add("touch-truthy-non-bool-retarget", "touch", world(), touched={}, calls=[[11, "yes"], [12, 1], [13, []], [14, [0]], [15, 0]])
add("touch-truthy-non-bool-prior", "touch", world(), touched={"11": 2}, calls=[[11, False]])
add("touch-keeps-other-people", "touch", world(), touched={"11": True, "12": False}, calls=[[13, False], [12, True]])
add("touch-guests-weight-finite-note", "touch", world(), touched={}, calls=[[11, False]])


def fl(cid, touched, cycle=1, event="bu_kpi", script=None):
    add(cid, "flush", world(), touched=touched, cycle=cycle, event=event, script=script or {})


fl("flush-empty-touched", {})
fl("flush-none-touched", None)
fl("flush-no-cycle-none", {"11": True}, cycle=None)
fl("flush-no-cycle-zero", {"11": True}, cycle=0)
fl("flush-only-plain", {"11": False, "12": False})
fl("flush-only-retarget", {"11": True, "12": True})
fl("flush-mixed", {"11": False, "12": True, "13": False, "14": True})
fl("flush-event-name-given", {"11": False}, event="bu_kpi_import")
fl("flush-event-default", {"11": False}, event="bu_kpi")
fl("flush-cap-300-retarget-250-plain-100", {str(i): (i <= 250) for i in range(1, 351)})
fl("flush-cap-exactly-300-retarget", {str(i): True for i in range(1, 301)})
fl("flush-cap-301-retarget", {str(i): True for i in range(1, 302)})
fl("flush-cap-299-retarget-plain-2", dict({str(i): True for i in range(1, 300)}, **{"1001": False, "1002": False}))
fl("flush-cap-only-plain-350", {str(i): False for i in range(1, 351)})
fl("flush-scripted-retarget-partial", {"11": True, "12": True, "13": False}, script={"follow": {"bu_kpi_retarget": [1, 1, 1]}})
fl("flush-scripted-plain-override", {"11": False, "12": True}, script={"follow": {"bu_kpi": [4, 5, 6]}})
fl("flush-room-shrinks-by-done-only", {"11": True, "12": False}, script={"follow": {"bu_kpi_retarget": [0, 1, 0]}})
fl("flush-sums-both-groups", {"11": True, "12": False}, script={"follow": {"bu_kpi_retarget": [3, 5, 7], "bu_kpi": [10, 20, 30]}})

# ---- added for the unit-row, save_one and flush mutants -------------------------------------------------------------------------------------
add("unit_row-copy-from-inactive-lib", "unit_row", world(library=[lib(1, "*", "Library One", active=0)]), lib=1, co="CoB")
add("unit_row-copy-carries-no-updated-by", "unit_row", world(library=[lib(1, "*", "Library One", updated_by=2, updated_at=S)]), lib=1, co="CoB")
add("unit_row-copy-existing-lib-updated-by", "unit_row", world(library=[lib(1, "*", "Library One", updated_by=2, updated_at=S)],
                                                              library_extra=[lib(5, "CoB", "Library One", bu_level=0)]), lib=1, co="CoB")
add("unit_row-lib-company-empty-direct", "unit_row", world(library=[lib(1, "", "Library One")]), lib=1, co="*", direct=True)
so("so-update-row-id-not-one", st(), seed=world(bu=[bu(7, "CoA", "KPI A", {"people": ["ZZ11"]})]), script=GOOD)
so("so-update-row-id-not-one-added-w", st(carriers_json=cj({"people": ["ZZ11"], "added_w": {"ZZ12": 5}})), seed=world(bu=[bu(7, "CoA", "KPI A", {"people": ["ZZ11"]})]), script=GOOD)
so("so-log-n-differs-from-people", st(n=5), people=(11, 12), script=GOOD)
so("so-gh-refusal-message", st(), script=GH_BAD, catch="rollback")

# ---- added for the last mutants ----
pl("pool-no-guests-result-is-a-copy", None, alias=True)
pl("pool-guests-result-is-a-copy", {"ZZ31": 1}, alias=True)
add("guests-nonstr-json-direct", "guests", world(), s={"carriers_json": 5}, direct=True)
wt("wt-own-no-line-nonstr-json-direct", {"weight_mode": "own", "carriers_json": 5})
cases[-1]["direct"] = True
_gm = {"GG%04d" % j: 1 for j in range(900, -1, -1)}
pl("pool-chunks-901-keys-reversed", _gm, people=(11,), ids=True,
   seed=dict(world(bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": _gm})]),
             bulk_users=[{"from": 1000, "n": 901, "pre": "GG", "bg": "BG1", "co": "CoC", "names": {str(j): "N%04d" % (901 - j) for j in range(901)}}]))
for _tag, _d, _r in (("empty-detail", "", "R"), ("none-detail", None, "R"), ("detail-with-remark", "a R b", "R"), ("detail-plain", "a", "R"), ("no-remark", "a", None)):
    add("remark-%s-direct" % _tag, "remark", world(), detail=_d, script={"remark": _r}, direct=True)
add("flow27-empty-list-direct", "flow27", world(), steps=[[]], direct=True)
add("flow27-row-of-other-table-direct", "flow27", world(), steps=[{"row_of": ["users", 11]}], direct=True)

# ---- review fixes (Opus, 13c-ii-a): control-character whitespace, %g ties, odd guest ids, pool rows SQLite matches differently ------------------------
for _i, _raw in enumerate(["\x1c2\x1f", "\ufeff1", "\u0661.\u0665", "\x1f7", "\x1c", " \x1c3 ", "\u00a05", "\u20281"]):
    add("aw-review-%02d" % _i, "add_weight", world(), raw=_raw)
add("aw-review-g-tie", "save_one", world(), act=1, bg="BG1", co="CoA", lib=None, people=[11], script=GOOD,
    st=st(carriers_json=cj({"people": ["ZZ11"], "added_w": {"ZZ12": 1234565, "ZZ13": 0.5, "ZZ14": 2.5, "ZZ15": 1234575}})))
for _i, _g in enumerate(["\x1c2\x1f", "\ufeff1", "\u0661.\u0665", " 4 ", "\x1f"]):
    wt("wt-review-guest-weight-%02d" % _i, {"carriers_json": cj({"guests": {"ZZ11": _g}})})
    add("guests-review-weight-%02d" % _i, "guests", world(), s={"carriers_json": cj({"guests": {"ZZ31": _g}})})
for _tag, _a in (("fs-prefix", "\x1c3"), ("fs-suffix", "3\x1f"), ("fs-both", "\x1c3\x1f"), ("us-prefix", "\x1f3"), ("bom", "\ufeff3"), ("nbsp", "\u00a03"), ("arabic-digit", "\u0663")):
    add("flow27-review-%s" % _tag, "flow27", world(), steps=[_a])
# a plain-digit Employee ID that is not first: ja_eid keeps the float form ("12345.0" for 12345 stored as a float, text otherwise)
_dg = world(users_extra=[user(51, "12345", co="CoC"), user(52, "123.0", co="CoC"), user(53, "\tZZ53", co="CoC"), user(54, "\u00e9a54", co="CoC"), user(55, "zz55", co="CoC")])
pl("pool-review-plain-digit-eid-not-first", {"ZZ31": 5, "12345": 3}, people=(11,), ids=True, seed=dict(_dg, bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {"ZZ31": 5, "12345": 3}})]))
pl("pool-review-plain-digit-eid-float-form", {"ZZ31": 5, "12345.0": 3}, people=(11,), ids=True, seed=dict(_dg, bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {"ZZ31": 5, "12345.0": 3}})]))
pl("pool-review-dotzero-eid", {"ZZ31": 1, "123.0": 2}, people=(11,), ids=True, seed=dict(_dg, bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {"ZZ31": 1, "123.0": 2}})]))
pl("pool-review-tab-eid", {"ZZ31": 1, "ZZ53": 2}, people=(11,), ids=True, seed=dict(_dg, bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {"ZZ31": 1, "ZZ53": 2}})]))
pl("pool-review-non-ascii-lower-eid", {"ZZ31": 1, "\u00c9A54": 2, "\u00e9a54": 3}, people=(11,), ids=True, seed=dict(_dg, bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {"ZZ31": 1, "\u00c9A54": 2, "\u00e9a54": 3}})]))
pl("pool-review-lowercase-eid-row", {"ZZ31": 1, "ZZ55": 2}, people=(11,), ids=True, seed=dict(_dg, bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {"ZZ31": 1, "ZZ55": 2}})]))
_ln = world(users_extra=[user(61, co="CoC", full_name="beta lower"), user(62, co="CoC", full_name="Alpha"), user(63, co="CoC", full_name="alpha lower"), user(64, co="CoC", full_name="Zed")])
pl("pool-review-order-by-lowercase-name", {"ZZ61": 1, "ZZ62": 1, "ZZ63": 1, "ZZ64": 1}, people=(11,), ids=True, seed=dict(_ln, bu=[bu(1, "CoA", "KPI A", {"people": ["ZZ11"], "guests": {"ZZ61": 1, "ZZ62": 1, "ZZ63": 1, "ZZ64": 1}})]))
for _tag, _b in (("bad-json", "{bad"), ("not-list", '{"a": 1}'), ("band-no-keys", '[{}]'), ("band-text-min", '[{"min": "x", "max": 20, "w": 5}]'), ("band-text-weight", '[{"min": 1, "max": 20, "w": "n"}]'), ("band-non-dict", "[5]")):
    wt("wt-review-grade-bands-%s" % _tag, {"weight_mode": "grade", "bands_json": _b}, **({"direct": True} if _tag in ("bad-json", "not-list", "band-text-min", "band-non-dict") else {}))   # bad bands raise: OneHR's caller never reaches it with a saved setup

# ---- review fixes (Opus, 13c-ii-a, second pass): falsy-looking inputs the claims called unreachable --------------------------------------------------
wt("wt-grade-band-no-w-key", {"weight_mode": "grade", "bands_json": json.dumps([{"min": 12, "max": 20}])}, direct=True)          # the band matches and has no "w": Python's b["w"] raises KeyError
add("band-min-empty-text", "band", world(), bands=[{"min": "", "max": None, "w": 1}], g=13, direct=True)                          # g >= "" raises TypeError; an open-min shortcut on a falsy min would hide it
add("band-min-zero-negative-grade", "band", world(), bands=[{"min": 0, "max": 5, "w": 1}], g=-1)                     # min 0 is a bound, not open: -1 is below it
add("flow27-id-year-2027-5", "flow27", world(), steps=[{"set_year": [3, 2027.5]}, 3])                                # a non-integer year is no year: not the 2027 flow
add("flow27-row-year-2027-5", "flow27", world(), steps=[{"set_year": [3, 2027.5]}, {"row": 3}])
add("flow27-dict-year-2027-5", "flow27", world(), steps=[{"dict": {"year": 2027.5}}])
add("ag-person-empty-record-direct", "add_guest", world(bu=copy.deepcopy(SETUP), targets=[]), act=1, setup=1, person=None, person_obj={}, weight="12.5",
    script={"refusal": {"None": "Pick a person."}}, direct=True)                                                       # {} is falsy in Python: no id read, the refusal sees None
add("remark-nonstr-remark-direct", "remark", world(), detail="a", script={"remark": 5}, direct=True)                  # `5 in "a"` is a TypeError
add("remark-nonstr-detail-direct", "remark", world(), detail=7, script={"remark": "R"}, direct=True)                  # `"R" in 7` is a TypeError
add("trail-minus-fraction", "trail", world(), n={"with_results": -0.5, "remoderated": 0, "held": 0, "differs": 0, "own": 0})   # "%d" % -0.5 is "0", never "-0"
so("so-log-n-float-one", st(n=1.0), people=(11,), script={"counts": {"added": 1}})                                       # the test turns n into the float 1.0: `n == 1` holds, so "person"

with open(os.path.join(HERE, "cases-midyear-13c2.json"), "w") as f:
    json.dump({"comment": "Generated by gen_cases_midyear_13c2.py: inputs only, never expectations.", "cases": cases}, f, indent=1)
    f.write("\n")
print("wrote %d cases" % len(cases))
