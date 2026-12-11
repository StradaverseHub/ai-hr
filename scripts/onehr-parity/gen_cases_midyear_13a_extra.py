#!/usr/bin/env python3
"""Mid-Year slice 13a part 2, mutation round: extra cases made by perturbing the 192 base cases, then run through the SAME oracle
(slice_midyear_13a.derive, OneHR's own code), so a port mutant the base cases miss is held by OneHR's answer, never a hand-written one.
Usage: gen_cases_midyear_13a_extra.py [--all] : writes cases-midyear-13a-extra.json (the KEEP ids, or every perturbation with --all)
and fixtures/midyear-13a-extra-<sha>.json."""
import copy
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_midyear_13a as S  # noqa: E402

BASE = json.load(open(S.CASES_PATH))["cases"]
EXTRA_CASES = os.path.join(HERE, "cases-midyear-13a-extra.json")
EXTRA_FIXTURE = os.path.join(HERE, "fixtures", "midyear-13a-extra-%s.json" % S.SHA)
KEEP = ["x_qset_m_xgroup_root_only_other_group", "x_qali_m_cross_in_root_alias", "x_focus_m_clash_holds_by_valid",
        "x_obg2_m_alias_not_in_unit", "x_rev_m_group_tie", "x_tfw_m_after_focus_base"]


def p_other_bg_setup(w):
    if not w.get("bu"):
        return False
    s = copy.deepcopy(w["bu"][0])
    s.update(id=900, business_group="BG2", company="Zed Co", kpi_name="Zzz Other")
    w["bu"].append(s)
    return True


def p_dup_library(w):
    if not w.get("library"):
        return False
    d = copy.deepcopy(w["library"][0])
    d.update(id=901, bu_level=0 if d.get("bu_level") else 1)
    w["library"].append(d)
    return True


def p_qualified_setups(w):
    if not w.get("bu"):
        return False
    for s in w["bu"]:
        s["kpi_name"] = "%s: Qx" % s["kpi_name"]
    return True


def p_qualified_alias(w):
    if not w.get("aliases"):
        return False
    for a in w["aliases"]:
        a["into_name"] = "%s: Qx" % a["into_name"]
    return True


def p_focus(w):
    if not w.get("valid"):
        return False
    for r in w["valid"]:
        r["focus"] = "Fx"
    return True


def p_blank_desc(w):
    if not w.get("valid"):
        return False
    for r in w["valid"]:
        r["description"] = "Same things  "
    return True


def p_other_bg_named(w):
    if not w.get("bu") or not w.get("valid"):
        return False
    s = copy.deepcopy(w["bu"][0])
    s.update(id=902, business_group="BG2", company="Zed Co")
    w["bu"].append(s)
    for r in w["valid"]:
        r["description"] = "%s for Zed Co" % (r.get("description") or "")
    return True


def p_reverse(w):
    if len(w.get("valid") or []) < 2:
        return False
    w["valid"].reverse()
    return True


def p_target_focus_ws(w):
    ts = w.get("targets") or []
    if not ts:
        return False
    for t in ts:
        t["focus"] = " Fx "
        t["kpi_name"] = "%s \u00b7 Fx" % t["kpi_name"]
    return True


PERT = {"obg2": p_other_bg_named, "rev": p_reverse, "tfw": p_target_focus_ws, "obg": p_other_bg_setup, "dupl": p_dup_library, "qset": p_qualified_setups,
        "qali": p_qualified_alias, "focus": p_focus, "desc": p_blank_desc}

def review_cases():
    """Opus review of 13a TS: hand-built WORLDS (never hand-written expectations: the oracle answers them). Each kills one port guard."""
    t0 = next(c for c in BASE if c["id"] == "m_own_focus")

    def row(**k):
        r = copy.deepcopy(t0["w"]["valid"][0])
        r.update(k)
        return r

    def tgt(id_, sid, name, wt, **k):
        d = {"id": id_, "cycle_id": 5, "subject_id": sid, "kpi_name": name, "bu_kpi_id": None, "weightage": wt, "method": "more", "unit": "%",
             "category": "", "description": "", "focus": None, "target": 100}
        d.update(k)
        return d

    def setup(id_, co, name, bg="BG1", **k):
        s = copy.deepcopy(t0["w"]["bu"][0])
        s.update(id=id_, company=co, kpi_name=name, business_group=bg)
        s.update(k)
        return s

    out = []
    # A: integer-like line names ("7") must keep insertion order in the guest total (Python dict), not JS's integer-first order.
    w = copy.deepcopy(t0["w"])
    w["targets"] = [tgt(1, 1, "Zed", 0.2), tgt(2, 1, "Yak", 0.3), tgt(3, 1, "7", 0.1)]
    w["valid"] = [row(kpi_name="PAT", base_name="PAT", focus="", description="for Unit Two")]
    w["bu"] = [setup(1, "Unit Two", "PAT")]
    out.append({"id": "A_intkey_total", "kind": "matches", "w": w, "me": True})
    out.append({"id": "A2_intkey_classify", "kind": "classify", "w": copy.deepcopy(w)})
    # A3: the same order flips the 100% check: 44.7 + 25.2 + 30.1 is 100.0 in insertion order, 100.00000000000001 integer-first.
    w3 = copy.deepcopy(w)
    w3["targets"] = [tgt(1, 1, "Zed", 44.7), tgt(2, 1, "Yak", 25.2), tgt(3, 1, "7", 30.1)]
    out.append({"id": "A3_intkey_total_flips_100", "kind": "matches", "w": w3, "me": True})
    # B: a matrix moderator with a NULL full_name: the '?' fallback.
    b = copy.deepcopy(next(c for c in BASE if c["id"] == "cl_mod_lm_to_matrix"))
    b["id"] = "B_null_fullname"
    for u in b["w"]["users"]:
        if u["id"] == 8:
            u["full_name"] = None
    if not any(u["id"] == 8 for u in b["w"]["users"]):
        b["w"]["users"].append({"id": 8, "full_name": None, "manager_id": None, "business_group": "BG1", "company": "Unit One", "left_at": None, "role": "user"})
    out.append(b)
    # C: a setup whose root holds ':\t' folds to "pat: x"; a row naming another group's unit reaches the xgroup branch only through c.roots.
    w = copy.deepcopy(t0["w"])
    w["bu"] = [setup(1, "Unit One", "PAT:\tX"), setup(2, "Other Unit", "Other", bg="BG2")]
    w["valid"] = [row(kpi_name="PAT: X", base_name="PAT: X", focus="", description="for Other Unit")]
    out.append({"id": "C_tab_root_xgroup", "kind": "matches", "w": w, "me": True})
    # D: an alias into '' and a saved setup with a NULL name: `aliasOf || s.kpi_name`.
    w = copy.deepcopy(t0["w"])
    w["bu"] = [setup(1, "Unit One", None)]
    w["aliases"] = [{"business_group": "BG1", "alias_key": "pat", "into_name": ""}]
    w["valid"] = [row(kpi_name="PAT", base_name="PAT", focus="", description="")]
    out.append({"id": "D_alias_empty_null_setup", "kind": "matches", "w": w, "me": True})
    # E: two library rows of one key: the first wins (`??=`), in either order.
    for cid, libs in (("E_lib_two_rows", [("PAT", 1), ("pat", 0)]), ("E2_lib_two_rows_rev", [("pat", 0), ("PAT", 1)])):
        w = copy.deepcopy(t0["w"])
        w.pop("bu", None)
        w["valid"] = [row(kpi_name="PAT", base_name="PAT", focus=None, description="")]
        w["library"] = [{"id": i + 1, "business_group": "BG1", "company": "*", "kpi_name": n, "bu_level": bl, "active": 1} for i, (n, bl) in enumerate(libs)]
        w["buNames"] = {"1": ["pat"]}
        out.append({"id": cid, "kind": "matches", "w": w, "me": True})
    return out


def build(all_):
    out = []
    for c in BASE:
        if c["kind"] == "in":
            continue
        for k, f in PERT.items():
            c2 = copy.deepcopy(c)
            c2["id"] = "x_%s_%s" % (k, c["id"])
            c2["w"] = c2.get("w") or {}
            if f(c2["w"]) and (all_ or c2["id"] in KEEP):
                out.append(c2)
    return out + review_cases()


def main():
    S.slice_a.require_python_pin("gen_cases_midyear_13a_extra")
    all_ = "--all" in sys.argv
    src = S.load(S.slice_a.DEFAULT_REPO)
    cases = {"cases": build(all_)}
    res = S.derive(src, cases)
    json.dump(cases, open(EXTRA_CASES, "w"), indent=1)
    doc = {"comment": "Generated by gen_cases_midyear_13a_extra.py via slice_midyear_13a.derive from OneHR's own code; never hand-edited.",
           "provenance": S.provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    os.makedirs(os.path.dirname(EXTRA_FIXTURE), exist_ok=True)
    json.dump(doc, open(EXTRA_FIXTURE, "w"), indent=1)
    print("wrote %d extra cases" % len(cases["cases"]))


if __name__ == "__main__":
    main()
