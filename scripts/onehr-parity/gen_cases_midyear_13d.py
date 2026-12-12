#!/usr/bin/env python3
"""Writes cases-midyear-13d.json: synthetic worlds only (people ZZ.., KPI and unit names invented). Inputs, never expectations.

The one derived input is a "seen" fingerprint (a stored `meta.changes`): the generator runs OneHR's own `_kti_changes_fp` to write it as a literal,
so a replay can only match it by re-deriving the same hash. `direct: true` = a shape the upstream slices (13a matches, 13b check) never produce.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_midyear_13d as mod  # noqa: E402

SRC = mod.load(os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO))
NS = mod.namespace(SRC, mod.Ctx({}))
cases = []


def add(cid, why, kind, direct=False, **kw):
    cases.append(dict({"id": cid, "why": why, "kind": kind}, **({"direct": True} if direct else {}), **kw))


def sig_id(r):
    return NS["_kti_sig_id"](NS["_kti_target_sig"](r))


def fp_of(chk, m):
    return NS["_kti_changes_fp"](json.loads(json.dumps(chk)), json.loads(json.dumps(m)))


def row(eid, name, sid=None, **kw):
    sid = sid if sid is not None else int(eid[2:])
    r = {"row": 1, "eid": eid, "kpi_name": name, "existing_id": None, "skip": None, "changes": [], "subject_id": sid,
         "subject_name": "Person " + eid, "route": "lm", "moderator_name": "Mod One", "weightage": 20.0, "method": "more", "unit": "%",
         "rate1": 1.0, "rate2": 2.0, "rate3": 3.0, "rate4": 4.0, "rate5": 5.0, "threshold": None, "target": None, "multiple": None,
         "excellence": None, "business_group": "BG1", "company": "CoA"}
    r.update(kw)
    return r


def opt(value, kind="saved", own=True, unit="Unit A", weight=10.0, disabled=False, setup_id=1, co="CoA", gkey=None):
    o = {"kind": kind, "setup_id": setup_id, "co": co, "unit": unit, "own_unit": own, "disabled": disabled, "why": None, "why_text": "",
         "weight": weight, "value": value}
    if kind == "new":
        o.update({"gkey": gkey or "n|1", "setup_name": "Library One", "lib_id": 1, "bu_here": False})
    return o


def item(eid, name, options, status="decide", rec=None, kind="own", gkey="s|1", unit="Unit A", unit_co="CoA", **kw):
    it = {"key": "%s|%s" % (eid, name), "row": 1, "eid": eid, "name": "Person " + eid, "subject_id": int(eid[2:]), "kpi_name": name, "unit": unit,
          "unit_co": unit_co, "file_target": "t", "weight": 20, "options": options, "rec": rec, "existing_id": None, "kind": kind, "setup_id": 1,
          "setup_name": "BU One", "target_unit": unit, "gkey": gkey, "unit_target": "Threshold – · Target 100 %", "same": True,
          "weight_rule": "each person's own", "unit_weight": 10.0, "status": status, "why": None, "why_text": ""}
    it.update(kw)
    return it


def target(r, n=1):
    return {"id": sig_id(r), "n": n, "row": r, "scale": "scale %d" % n, "text": "scale %d · %d line" % (n, n)}


def ngroup(gkey, targets, default="auto", unit="Unit A", kpi="Library One", co="CoA"):
    d = (targets[0]["id"] if targets else None) if default == "auto" else default
    return {"gkey": gkey, "bg": "BG1", "co": co, "unit": unit, "kpi": kpi, "lib_id": 1, "bu_here": False, "why": None, "why_text": "",
            "targets": targets, "default": d}


def M(items=(), new_groups=None, **kw):
    m = {"items": list(items), "library_only": [], "new_groups": {} if new_groups is None else new_groups, "open": True, "note": ""}
    m.update(kw)
    return m


def CHK(valid=(), errors=(), not_part=(), blank=0):
    return {"valid": list(valid), "errors": list(errors), "not_part": list(not_part), "blank_rows": blank, "rows": len(valid), "linked": []}


def CLS(**cur):
    return {"current": {k.lstrip("s"): v for k, v in cur.items()}}


def Q(fp="fpq", **kw):
    q = {"fix": [], "look": [], "rows": 1, "clean": True, "n_fix": 0, "n_look": 0, "fingerprint": fp}
    q.update(kw)
    return q


PERIOD = {"id": 5}


def view(cid, why, chk, m, cls=None, q=None, meta_extra=None, step="apply", seen="all", direct=False, period=PERIOD, **kw):
    """seen: 'all' = quality and changes fingerprints stored as they are now; 'q' = only quality; 'none' = neither."""
    q = q or Q()
    meta = {"filename": "f.xlsx", "cycle_id": 5, "decisions": kw.pop("decisions", {})}
    if seen in ("all", "q"):
        meta["quality"] = q["fingerprint"]
    if seen == "all":
        meta["changes"] = fp_of(chk, m)
    meta.update(meta_extra or {})
    add(cid, why, "view", direct, period=period, token="tok", step=step, staged={"meta": meta}, script={
        "staged": {"meta": meta}, "chk": chk, "cls": cls or CLS(), "q": q, "m": m}, **kw)


# ---- load ---------------------------------------------------------------------------------------------------------------------------------
def load(cid, why, staged="ok", period=PERIOD, direct=False, meta=None, read_raises=False):
    m = {"filename": "f.xlsx", "cycle_id": 5, "decisions": {}} if meta is None else meta
    add(cid, why, "load", direct, period=period, token="tok", script={
        "staged": None if staged is None else {"meta": m}, "read_raises": read_raises, "chk": CHK([row("ZZ11", "KPI A")]), "cls": CLS(), "q": Q(), "m": M()})


load("load-ok", "a kept file of this cycle is re-checked: check, classify, quality, matches run in that order on each other's results")
load("load-no-file", "an expired or someone else's token is None", staged=None)
load("load-no-period", "no active cycle is None, and the store is still asked first", period=None)
load("load-other-cycle", "a file checked in another cycle is None", meta={"filename": "f.xlsx", "cycle_id": 4})
load("load-cycle-missing", "a meta with no cycle_id is None (None != the cycle id)", meta={"filename": "f.xlsx"})
load("load-unreadable", "the file no longer reads: None, nothing after it runs", read_raises=True)
load("load-no-filename", "a meta with no filename is None (the KeyError is caught with the read)", meta={"cycle_id": 5})
load("load-empty-staged-meta", "an empty meta dict is falsy only inside the tuple, so it is read as cycle None: None (direct: the real `_imp_staged` returns None for an empty meta, so this never reaches `_kti_load`)", meta={}, direct=True)
load("load-period-id-zero", "period {id:0} is truthy and meta cycle_id 0 matches", period={"id": 0}, meta={"filename": "f.xlsx", "cycle_id": 0})
load("load-period-empty", "an empty period dict is falsy: None", period={})

# ---- fp -----------------------------------------------------------------------------------------------------------------------------------
R1 = row("ZZ11", "KPI A", target=10.0)
R2 = row("ZZ12", "KPI B", existing_id=7, changes=[["weightage", 10.0, 20.0]])
base_m = M([item("ZZ11", "KPI A", [opt("bu")], rec="bu")], {"n|1": ngroup("n|1", [target(R1, 2)])})
add("fp-basic", "the changes fingerprint: every line's fate, each item with its options, each new group's targets", "fp", chk=CHK([R1, R2]), m=base_m)
add("fp-no-new-groups-key", "a matches dict with new_groups None or missing reads as no groups", "fp", chk=CHK([R1]), m={"items": []})
add("fp-new-groups-none", "new_groups None is read as no groups", "fp", chk=CHK([R1]), m={"items": [], "new_groups": None})
add("fp-item-no-options", "an item with no options key hashes an empty option list", "fp", chk=CHK([R1]),
    m={"items": [{"key": "k", "setup_id": None, "status": "info", "why": "w"}], "new_groups": {}})
add("fp-option-disabled", "an option closing changes the hash", "fp", chk=CHK([R1]), m=M([item("ZZ11", "KPI A", [opt("bu", disabled=True)])]))
add("fp-option-open", "the same option open hashes differently", "fp", chk=CHK([R1]), m=M([item("ZZ11", "KPI A", [opt("bu", disabled=False)])]))
add("fp-skip-differs", "a line's skip is part of the hash", "fp", chk=CHK([dict(R1, skip="bu")]), m=M())
add("fp-skip-none", "a line with no skip", "fp", chk=CHK([R1]), m=M())
add("fp-change-differs", "a line's changes are part of the hash", "fp", chk=CHK([dict(R1, changes=[["weightage", 1.0, 2.0]])]), m=M())
add("fp-existing-differs", "a line's existing id is part of the hash", "fp", chk=CHK([dict(R1, existing_id=3)]), m=M())
add("fp-non-ascii-name", "ensure_ascii is False: a non-ASCII name hashes as UTF-8 text", "fp", chk=CHK([dict(R1, kpi_name="Sales Ünit – 売上")]), m=M())
add("fp-setup-id-differs", "an option's setup id is part of the hash", "fp", chk=CHK([R1]), m=M([item("ZZ11", "KPI A", [opt("bu", setup_id=9)])]))
add("fp-option-co-differs", "an option's company is part of the hash", "fp", chk=CHK([R1]), m=M([item("ZZ11", "KPI A", [opt("bu", co="CoB")])]))
add("fp-item-status-differs", "an item's status and why are part of the hash", "fp", chk=CHK([R1]), m=M([item("ZZ11", "KPI A", [], status="info", why="x")]))
add("fp-group-why-differs", "a group's why is part of the hash (the hash holds gkey, why, target ids and counts only)", "fp", chk=CHK([R1]),
    m=M([], {"n|1": dict(ngroup("n|1", [target(R1, 2)]), why="different")}))
add("fp-group-target-count", "a group's target count is part of the hash", "fp", chk=CHK([R1]), m=M([], {"n|1": ngroup("n|1", [target(R1, 5)])}))
add("fp-group-ignores-scale", "a group's scale words, bg and default are not part of the hash", "fp", chk=CHK([R1]),
    m=M([], {"n|1": dict(ngroup("n|1", [dict(target(R1, 2), scale="other words")]), bg="BGX", default=None)}))

# ---- label / choice -----------------------------------------------------------------------------------------------------------------------
add("label-all", "a decision in words: nothing, own, new, the unit's own saved, another unit's", "label",
    pairs=[[{}, None], [{}, {"kind": "own"}], [{}, {"kind": "new", "unit": "Unit Z"}], [{}, {"kind": "saved", "own_unit": True, "unit": "Unit A"}],
           [{}, {"kind": "saved", "own_unit": False, "unit": "Unit B"}]])
add("label-unit-none", "a new BU KPI for a unit of None prints the word None", "label", pairs=[[{}, {"kind": "new", "unit": None}],
                                                                                                [{}, {"kind": "saved", "own_unit": False, "unit": None}]])
add("label-unknown-kind", "a kind that is none of the four reads own_unit: a KeyError", "label", direct=True, pairs=[[{}, {"kind": "weird"}]])
add("label-own-unit-missing", "a saved choice without own_unit is a KeyError", "label", direct=True, pairs=[[{}, {"kind": "saved", "unit": "U"}]])
add("label-own-ignores-unit", "an own choice never reads the unit", "label", pairs=[[{}, {"kind": "own", "unit": "Whatever"}]])
oo = [opt("a"), opt("b", disabled=True), opt("c", kind="new", own=False)]
add("choice-all", "own is always allowed; a value names an OPEN option; a closed one, an unknown one and None are None", "choice",
    pairs=[[{"options": oo}, "own"], [{"options": oo}, "a"], [{"options": oo}, "b"], [{"options": oo}, "zz"], [{"options": oo}, None],
           [{"options": oo}, "c"], [{}, "a"], [{}, "own"], [{"options": []}, ""]])
add("choice-own-text-only", "only the text 'own' is the own choice (not a list, not a number)", "choice", pairs=[[{"options": oo}, "Own"], [{"options": oo}, 0]])
add("choice-first-match", "two options with one value: the first open one wins; a closed first is skipped", "choice",
    pairs=[[{"options": [opt("a", disabled=True, setup_id=1), opt("a", setup_id=2)]}, "a"], [{"options": [opt("a", setup_id=1), opt("a", setup_id=2)]}, "a"]])
add("choice-option-no-disabled", "an option with no disabled key is a KeyError when the value matches", "choice", direct=True,
    pairs=[[{"options": [{"value": "a"}]}, "a"]])

# ---- plan / undecided ---------------------------------------------------------------------------------------------------------------------
Ra = row("ZZ11", "KPI A", target=10.0)
Rb = row("ZZ12", "KPI A", target=20.0)
Tt, Tu = target(Ra, 2), target(Rb, 1)
G1 = ngroup("n|1", [Tt, Tu])
GT = ngroup("n|2", [target(Ra, 1), target(Rb, 1)], default=None, unit="Unit B", co="CoB")
iA = item("ZZ11", "KPI A", [opt("n1", "new", gkey="n|1")], rec="n1", kind="new")
iB = item("ZZ12", "KPI A", [opt("n1", "new", gkey="n|1")], kind="new", unit_co="CoB")
iT = item("ZZ13", "KPI A", [opt("n1", "new", gkey="n|2", unit="Unit B", co="CoB")], kind="new", unit_co="CoB")
add("plan-holder-guest", "the lines of the unit's own people are holders, the others guests; the target is the group default", "plan",
    m=M([iA, iB], {"n|1": G1}), decisions={iA["key"]: "n1", iB["key"]: "n1"})
add("plan-picked-target", "a posted target pick wins over the default", "plan", m=M([iA], {"n|1": G1}), decisions={iA["key"]: "n1", "target|n|1": Tu["id"]})
add("plan-unknown-pick", "a pick that is not one of the targets falls back to the default", "plan", m=M([iA], {"n|1": G1}),
    decisions={iA["key"]: "n1", "target|n|1": "zzzz"})
add("plan-tie-unpicked", "a tie has no default: the target is None and the text is empty", "plan", m=M([iT], {"n|2": GT}), decisions={iT["key"]: "n1"})
add("plan-tie-picked", "a tie once picked has the picked row and its text", "plan", m=M([iT], {"n|2": GT}),
    decisions={iT["key"]: "n1", "target|n|2": GT["targets"][0]["id"]})
add("plan-undecided-line", "a line with no decision opens no group", "plan", m=M([iA], {"n|1": G1}), decisions={})
add("plan-none-decisions", "decisions None is read as none", "plan", m=M([iA], {"n|1": G1}), decisions=None)
add("plan-info-item", "an info item's decision is read as any other: only the choice kind matters", "plan", m=M([dict(iA, status="info")], {"n|1": G1}),
    decisions={iA["key"]: "n1"})
add("plan-group-missing", "a chosen new option whose group is gone adds nothing", "plan", m=M([iA], {}), decisions={iA["key"]: "n1"})
add("plan-sorted", "groups sort by unit then KPI, lower-cased", "plan",
    m=M([iA, iT, item("ZZ14", "KPI A", [opt("n3", "new", gkey="n|3", unit="apple", co="CoC")], kind="new", unit_co="CoC")],
        {"n|1": G1, "n|2": GT, "n|3": ngroup("n|3", [target(Ra, 1)], unit="apple", co="CoC")}),
    decisions={iA["key"]: "n1", iT["key"]: "n1", "ZZ14|KPI A": "n3", "target|n|2": GT["targets"][0]["id"]})
add("plan-sorted-kpi", "same unit: sorted by KPI name lower-cased", "plan",
    m=M([item("ZZ11", "X", [opt("a", "new", gkey="n|1")], kind="new"), item("ZZ12", "Y", [opt("b", "new", gkey="n|4")], kind="new")],
        {"n|1": ngroup("n|1", [target(Ra)], kpi="Beta"), "n|4": ngroup("n|4", [target(Ra)], kpi="alpha")}),
    decisions={"ZZ11|X": "a", "ZZ12|Y": "b"})
add("plan-sort-unit-before-kpi", "the unit is the first sort key, the KPI the second", "plan",
    m=M([item("ZZ11", "X", [opt("a", "new", gkey="n|1")], kind="new"), item("ZZ12", "Y", [opt("b", "new", gkey="n|4")], kind="new")],
        {"n|1": ngroup("n|1", [target(Ra)], kpi="zed", unit="alpha"), "n|4": ngroup("n|4", [target(Ra)], kpi="abe", unit="beta")}),
    decisions={"ZZ11|X": "a", "ZZ12|Y": "b"})
add("plan-new-groups-none", "a matches dict whose new_groups is None adds nothing", "plan", m={"items": [iA], "new_groups": None}, decisions={iA["key"]: "n1"})
add("plan-new-groups-missing", "a matches dict with no new_groups key adds nothing", "plan", m={"items": [iA]}, decisions={iA["key"]: "n1"})
add("plan-kpi-none", "a group with kpi None sorts as empty", "plan", direct=True, m=M([iA], {"n|1": dict(G1, kpi=None)}), decisions={iA["key"]: "n1"})
add("plan-group-no-targets", "a group with no targets and default None: target None", "plan", m=M([iA], {"n|1": ngroup("n|1", [])}), decisions={iA["key"]: "n1"})
add("plan-two-lines-one-group", "two lines of one unit are two holders of one group", "plan",
    m=M([iA, item("ZZ14", "KPI A", [opt("n1", "new", gkey="n|1")], kind="new")], {"n|1": G1}), decisions={iA["key"]: "n1", "ZZ14|KPI A": "n1"})
add("undecided-all", "an open decide line, a closed decision, a decided one, a tie waiting for its pick, an info line", "undecided",
    m=M([iA, iB, iT, item("ZZ15", "KPI C", [opt("a")], rec="a"), dict(item("ZZ16", "KPI D", []), status="info")], {"n|1": G1, "n|2": GT}),
    decisions={iA["key"]: "n1", iB["key"]: "gone", iT["key"]: "n1"})
add("undecided-picked", "a tie that has its pick is no longer waiting", "undecided", m=M([iT], {"n|2": GT}),
    decisions={iT["key"]: "n1", "target|n|2": GT["targets"][1]["id"]})
add("undecided-none-decisions", "decisions None: every decide line is open", "undecided", m=M([iA, iB], {"n|1": G1}), decisions=None)
add("undecided-own", "own is a decision for any decide line", "undecided", m=M([iA]), decisions={iA["key"]: "own"})
add("undecided-closed-option", "a stored value whose option closed is asked again", "undecided", m=M([item("ZZ11", "KPI A", [opt("a", disabled=True)])]),
    decisions={"ZZ11|KPI A": "a"})

# ---- routing ------------------------------------------------------------------------------------------------------------------------------
add("routing-mix", "split names people with a matrix line (sorted by Employee ID); the rest are one count; skipped lines are left out; moderator names listed once", "routing",
    chk=CHK([row("ZZ12", "A", route="matrix", moderator_name="Mod X"), row("ZZ12", "B", route="matrix", moderator_name="Mod Y"),
             row("ZZ12", "C", route="matrix", moderator_name="Mod X"), row("ZZ11", "A", route="lm"), row("ZZ11", "B", route="matrix", moderator_name="Mod Z"),
             row("ZZ13", "A", route="none"), row("ZZ14", "A", route="chair"), row("ZZ14", "B", route="lm"),
             row("ZZ15", "A", route="matrix", skip="approved"), row("ZZ16", "A", route="lm")]))
add("routing-empty", "no lines", "routing", chk=CHK([]))
add("routing-only-skipped", "only skipped lines count nobody", "routing", chk=CHK([row("ZZ11", "A", skip="bu"), row("ZZ12", "B", skip="nr")]))
many = [row("ZZ%03d" % i, "A", route="matrix", moderator_name="Mod %d" % i, sid=i) for i in range(1, 33)]
add("routing-split-capped", "the named split stops at 30; its true size is kept", "routing", chk=CHK(many))
add("routing-eid-text-order", "split sorts by Employee ID as text (ZZ9 after ZZ10, uppercase before lowercase)", "routing",
    chk=CHK([row("ZZ9", "A", route="matrix", sid=9), row("ZZ10", "A", route="matrix", sid=10), row("zz1", "A", route="matrix", sid=1), row("ZZ2", "A", route="matrix", sid=2)]))
add("routing-same-sid-two-eids", "people are keyed by subject id: the first row's Employee ID and name stand", "routing",
    chk=CHK([row("ZZ11", "A", route="matrix", sid=11, subject_name="First"), row("ZZ99", "B", route="matrix", sid=11, subject_name="Second")]))
add("routing-moderator-none", "a matrix line with no moderator name still lists None once", "routing", chk=CHK([row("ZZ11", "A", route="matrix", moderator_name=None), row("ZZ11", "B", route="matrix", moderator_name=None)]))
add("routing-sort-by-eid-not-name", "split sorts by Employee ID, whatever the names are", "routing",
    chk=CHK([row("ZZ1", "A", route="matrix", sid=1, subject_name="Zed"), row("ZZ2", "A", route="matrix", sid=2, subject_name="Amy")]))
add("routing-bad-route", "a route that is none of the five is a KeyError", "routing", direct=True, chk=CHK([row("ZZ11", "A", route="weird")]))
add("routing-matrix-plain-split", "a person with matrix AND lm lines is split, never plain", "routing",
    chk=CHK([row("ZZ11", "A", route="matrix"), row("ZZ11", "B", route="lm"), row("ZZ12", "A", route="lm")]))

# ---- after --------------------------------------------------------------------------------------------------------------------------------
curw = {"KPI A": {"weightage": 30.0}, "KPI Z": {"weightage": 70.0}, "KPI N": {"weightage": None}}
add("after-basic", "a person's lines after the import: added and updated counts, the weight total, the note line", "after",
    chk=CHK([row("ZZ11", "KPI A", existing_id=3, weightage=40.0), row("ZZ11", "KPI B", weightage=10.0)]), cls=CLS(s11=curw), m=M())
add("after-skip-notes", "left-as-is lines add a note and no weight or count", "after",
    chk=CHK([row("ZZ11", "A", skip="approved"), row("ZZ11", "B", skip="bu"), row("ZZ11", "C", skip="nr"), row("ZZ11", "D")]), cls=CLS(), m=M())
add("after-skip-other-text", "a skip that is none of the three is treated as a real line", "after", direct=True,
    chk=CHK([row("ZZ11", "A", skip="weird", weightage=100.0)]), cls=CLS(), m=M())
add("after-routes-no-note", "only a matrix line adds a moderator note: none, chair and lm do not", "after",
    chk=CHK([row("ZZ11", "A", route="none", weightage=30.0), row("ZZ11", "B", route="chair", weightage=30.0), row("ZZ11", "C", route="lm", weightage=40.0)]), cls=CLS(), m=M())
add("after-matrix-note", "a matrix line says who moderates it", "after", chk=CHK([row("ZZ11", "A", route="matrix", moderator_name="Mod X", weightage=100.0)]), cls=CLS(), m=M())
add("after-weight-none-current", "a current weight of None counts as 0", "after", chk=CHK([row("ZZ11", "KPI B", weightage=100.0)]), cls=CLS(s11=curw), m=M())
add("after-weight-off", "a total off by more than 0.005 is flagged; exactly 0.005 off is not", "after",
    chk=CHK([row("ZZ11", "A", weightage=100.006), row("ZZ12", "A", weightage=100.004), row("ZZ13", "A", weightage=100.0), row("ZZ14", "A", weightage=99.99),
             row("ZZ15", "A", weightage=100.005)]), cls=CLS(), m=M())
add("after-weight-half-even", "the total is rounded half-even to 2 places (Python round)", "after",
    chk=CHK([row("ZZ11", "A", weightage=33.125), row("ZZ11", "B", weightage=66.875), row("ZZ12", "A", weightage=0.125), row("ZZ13", "A", weightage=0.135)]), cls=CLS(), m=M())
add("after-weight-sum-order", "float sums run in after-map order (current lines first, then the file's)", "after",
    chk=CHK([row("ZZ11", "N1", weightage=0.1), row("ZZ11", "N2", weightage=0.2), row("ZZ11", "N3", weightage=0.3)]),
    cls=CLS(s11={"K1": {"weightage": 0.7}, "K2": {"weightage": 0.1}}), m=M())
add("after-name-replaces-weight", "a file line of an existing name replaces that line's weight, never adds a second", "after",
    chk=CHK([row("ZZ11", "KPI A", existing_id=3, weightage=10.0)]), cls=CLS(s11=curw), m=M())
add("after-lines-count", "lines counts distinct names: a current name plus a new one", "after",
    chk=CHK([row("ZZ11", "KPI A", existing_id=3), row("ZZ11", "KPI NEW")]), cls=CLS(s11=curw), m=M())
D1 = "ZZ11|KPI A"
saved_own = item("ZZ11", "KPI A", [opt("bu", own=True, weight=15.0)], rec="bu")
add("after-join-own-unit", "a line joining the unit's own BU KPI takes the unit's weight when it has one", "after",
    chk=CHK([row("ZZ11", "KPI A", weightage=40.0)]), cls=CLS(), m=M([saved_own]), decisions={D1: "bu"})
add("after-join-own-unit-no-weight", "a unit weight of None keeps the file's weight; 0 is a weight", "after",
    chk=CHK([row("ZZ11", "KPI A", weightage=40.0), row("ZZ12", "KPI A", weightage=40.0)]), cls=CLS(),
    m=M([item("ZZ11", "KPI A", [opt("bu", own=True, weight=None)]), item("ZZ12", "KPI A", [opt("bu", own=True, weight=0)])]),
    decisions={D1: "bu", "ZZ12|KPI A": "bu"})
add("after-join-unit-from-item", "the join note names the ITEM's unit (an option's own unit may be spelled differently)", "after", direct=True,
    chk=CHK([row("ZZ11", "KPI A", weightage=40.0)]), cls=CLS(), m=M([item("ZZ11", "KPI A", [opt("bu", own=True, unit="Unit Spelled Else")], unit="Unit A")]), decisions={D1: "bu"})
add("after-join-unit-spelled", "a line joining the unit's own BU KPI: the note names the ITEM's unit even when the option spells it differently but matches it (own_unit True)", "after",
    chk=CHK([row("ZZ11", "KPI A", weightage=40.0)]), cls=CLS(), m=M([item("ZZ11", "KPI A", [opt("bu", own=True, unit="unit a")], unit="Unit A")]), decisions={D1: "bu"})
add("after-guest-unit-from-option", "the guest note names the OPTION's unit, not the item's", "after",
    chk=CHK([row("ZZ11", "KPI A", weightage=40.0)]), cls=CLS(), m=M([item("ZZ11", "KPI A", [opt("x", own=False, unit="Unit B")], unit="Unit A")]), decisions={D1: "x"})
add("after-new-unit-from-option", "the new-BU-KPI note names the OPTION's unit, not the item's", "after",
    chk=CHK([row("ZZ11", "KPI A")]), cls=CLS(), m=M([item("ZZ11", "KPI A", [opt("n1", "new", gkey="n|1", unit="Unit Z")], kind="new", unit="Unit A")]), decisions={D1: "n1"})
add("after-unknown-option-kind", "an option kind that is saved, new nor own adds no note (and a stored own is the only own)", "after", direct=True,
    chk=CHK([row("ZZ11", "KPI A", weightage=40.0)]), cls=CLS(), m=M([item("ZZ11", "KPI A", [dict(opt("w"), kind="weird")])]), decisions={D1: "w"})
add("after-guest", "another unit's BU KPI: a guest at the file's weight", "after", chk=CHK([row("ZZ11", "KPI A", weightage=40.0)]), cls=CLS(),
    m=M([item("ZZ11", "KPI A", [opt("x", own=False, unit="Unit B", weight=5.0)])]), decisions={D1: "x"})
add("after-new", "a new BU KPI: the note names the unit", "after", chk=CHK([row("ZZ11", "KPI A")]), cls=CLS(),
    m=M([item("ZZ11", "KPI A", [opt("n1", "new", gkey="n|1", unit="Unit Z")], kind="new")]), decisions={D1: "n1"})
add("after-own", "their own line: stays", "after", chk=CHK([row("ZZ11", "KPI A")]), cls=CLS(), m=M([saved_own]), decisions={D1: "own"})
add("after-undecided", "no decision: no note", "after", chk=CHK([row("ZZ11", "KPI A")]), cls=CLS(), m=M([saved_own]), decisions={})
add("after-info-item", "an info item adds no note even when a stored value names it", "after", chk=CHK([row("ZZ11", "KPI A")]), cls=CLS(),
    m=M([dict(saved_own, status="info")]), decisions={D1: "bu"})
add("after-item-no-line", "an item with no matching file line is ignored", "after", chk=CHK([row("ZZ12", "KPI A")]), cls=CLS(), m=M([saved_own]), decisions={D1: "bu"})
add("after-item-key-eid-kpi", "the item key is the Employee ID and KPI name joined by a bar; a name holding a bar can never match", "after",
    chk=CHK([row("ZZ11", "A|B")]), cls=CLS(), m=M([item("ZZ11", "A|B", [opt("bu")])]), decisions={"ZZ11|A|B": "bu"})
add("after-notes-order", "notes come in line order after the counts; counts are 'N added', 'N updated' joined by a comma", "after",
    chk=CHK([row("ZZ11", "A", existing_id=1, route="matrix", moderator_name="Mod X"), row("ZZ11", "B"), row("ZZ11", "C", existing_id=2), row("ZZ11", "D", skip="bu")]),
    cls=CLS(), m=M())
add("after-no-counts-notes-only", "no adds or updates: the says text is the notes alone", "after", chk=CHK([row("ZZ11", "A", skip="bu")]), cls=CLS(), m=M())
add("after-nothing-to-say", "an empty file (no lines at all): no people, an empty list", "after", chk=CHK([]), cls=CLS(), m=M())
add("after-sorted-eid", "people sorted by Employee ID as text", "after", chk=CHK([row("ZZ9", "A", sid=9), row("ZZ10", "A", sid=10), row("ZZ2", "A", sid=2)]), cls=CLS(), m=M())
add("after-sid-first-row-wins", "a person is made by their first row: name and Employee ID", "after",
    chk=CHK([row("ZZ11", "A", sid=11, subject_name="First"), row("ZZ98", "B", sid=11, subject_name="Second")]), cls=CLS(), m=M())
add("after-cls-int-key", "current lines are found by integer subject id", "after", chk=CHK([row("ZZ11", "KPI B", weightage=0.0)]), cls=CLS(s11={"KPI A": {"weightage": 55.5}}), m=M())
add("after-weight-none-file", "a file weight of None is a TypeError in the sum", "after", direct=True, chk=CHK([row("ZZ11", "A", weightage=None)]), cls=CLS(), m=M())
add("after-weight-zero-current", "a current weight of 0 stays 0", "after", chk=CHK([row("ZZ11", "B", weightage=100.0)]), cls=CLS(s11={"A": {"weightage": 0}}), m=M())
add("after-guest-keeps-file-weight", "a guest line keeps the file's weight, not the setup's", "after",
    chk=CHK([row("ZZ11", "KPI A", weightage=33.0)]), cls=CLS(), m=M([item("ZZ11", "KPI A", [opt("x", own=False, unit="Unit B", weight=99.0)])]), decisions={D1: "x"})
add("after-skipped-then-included-key", "a skipped line still makes the person with its note", "after", chk=CHK([row("ZZ11", "A", skip="approved")]), cls=CLS(s11=curw), m=M())

# ---- view ---------------------------------------------------------------------------------------------------------------------------------
v_chk = CHK([row("ZZ11", "KPI A", target=10.0), row("ZZ12", "KPI B", existing_id=7, changes=[["weightage", 10.0, 20.0], ["unit", "%", "RM"]]),
             row("ZZ13", "KPI C", existing_id=8, changes=[["weightage", 5.0, 6.0]]), row("ZZ14", "KPI D", existing_id=9),
             row("ZZ15", "KPI E", skip="bu"), row("ZZ16", "KPI F", skip="approved")], not_part=[{"eid": "ZZ77"}])
v_m = M([item("ZZ11", "KPI A", [opt("bu", own=True)], rec="bu")])
view("view-apply-all", "everything seen and decided: the apply step shows counts, changes, groups and the people after", v_chk, v_m, cls=CLS(s13={"KPI C": {"weightage": 5.0}}),
     decisions={"ZZ11|KPI A": "bu"})
view("view-quality-step", "the first step shows the quality findings; no after list", v_chk, v_m, step="quality", seen="none")
view("view-changes-step", "the changes step once the quality was seen", v_chk, v_m, step="changes", seen="q")
view("view-apply-not-seen-changes", "apply asked but the changes step not seen: shows changes", v_chk, v_m, step="apply", seen="q")
view("view-apply-not-seen-q", "apply asked, nothing seen: shows quality", v_chk, v_m, step="apply", seen="none")
view("view-changes-not-seen-q", "changes asked before quality was seen: quality", v_chk, v_m, step="changes", seen="none")
view("view-bogus-step", "an unknown step is quality", v_chk, v_m, step="nonsense", seen="all", decisions={"ZZ11|KPI A": "bu"})
view("view-step-none", "no step is quality", v_chk, v_m, step=None, seen="all", decisions={"ZZ11|KPI A": "bu"})
view("view-undecided-blocks-apply", "an undecided line keeps apply on changes", v_chk, v_m, step="apply", seen="all")
view("view-errors-block-seen", "a file with errors never counts as quality-seen, even with the right fingerprint", CHK(v_chk["valid"], errors=[{"row": 3}]), v_m, step="apply", seen="all",
     decisions={"ZZ11|KPI A": "bu"})
view("view-quality-fp-moved", "the stored quality fingerprint differs from now: not seen", v_chk, v_m, step="changes", seen="all", meta_extra={"quality": "old"})
view("view-changes-fp-moved", "the stored changes fingerprint differs from now: not seen", v_chk, v_m, step="apply", seen="all", meta_extra={"changes": "old"},
     decisions={"ZZ11|KPI A": "bu"})
view("view-meta-no-fps", "a meta with neither fingerprint is read as unseen (None never equals a hash)", v_chk, v_m, step="apply", seen="none")
view("view-no-file", "a file that is gone: None", v_chk, v_m)
cases[-1]["script"]["staged"] = None
view("view-no-period", "no active cycle: None", v_chk, v_m, period=None)
view("view-meta-decisions-none", "a meta whose decisions is None reads as none", v_chk, v_m, step="quality", seen="none", meta_extra={"decisions": None})
by12 = [row("ZZ%d" % (20 + i), "K%d" % i, sid=20 + i, existing_id=i + 1, changes=[["weightage", 1.0, 2.0]] * 2) for i in range(7)]
view("view-changes-capped", "the change list shows 12 and counts all; by_field counts every change", CHK(by12), M(), step="apply", seen="all")
view("view-by-field-order", "by_field sorts by count desc; ties keep first-seen order", CHK([
    row("ZZ11", "A", existing_id=1, changes=[["unit", "a", "b"], ["target", 1, 2], ["weightage", 1, 2]]),
    row("ZZ12", "A", existing_id=2, changes=[["target", 1, 2], ["weightage", 1, 2]]), row("ZZ13", "A", existing_id=3, changes=[["weightage", 1, 2]])]), M(), seen="all")
left31 = [row("ZZ%03d" % i, "L", sid=i, skip="bu") for i in range(1, 32)]
view("view-left-capped", "left shows 30 and counts all", CHK(left31), M(), step="apply", seen="all")
people31 = [row("ZZ%03d" % i, "P", sid=i) for i in range(1, 32)]
view("view-after-capped", "after shows 30 and counts all; weights_off counts every person, not the 30", CHK(people31), M(), step="apply", seen="all")
view("view-after-quality-empty", "no after before the apply step (n_after is 0, weights_off 0)", CHK(people31), M(), step="quality", seen="none")
view("view-counts", "add / update / same / left / skipped / people", CHK([
    row("ZZ11", "A"), row("ZZ11", "B"), row("ZZ12", "A", existing_id=1, changes=[["weightage", 1, 2]]), row("ZZ13", "A", existing_id=2),
    row("ZZ14", "A", skip="bu"), row("ZZ15", "A", skip="nr")], not_part=[1, 2, 3], blank=4), M(), seen="none", step="quality")
# groups
iX = item("ZZ11", "KPI A", [opt("bu", own=True, unit="Unit A", weight=12.0)], rec="bu", kind="own", gkey="s|1", target_unit="Unit A", setup_name="BU One")
iY = item("ZZ12", "KPI A", [opt("x", own=False, unit="Unit B", co="CoB", setup_id=2)], rec=None, kind="other", gkey="s|2", unit_target="t2", target_unit="Unit B", setup_name="Bu Two")
iZ = item("ZZ13", "KPI A", [opt("n1", "new", gkey="n|1")], rec="n1", kind="new", gkey="n|1", target_unit="Unit A", setup_name="Library One")
iI = item("ZZ14", "KPI A", [], status="info", kind="info", gkey="i|1", target_unit=None, setup_name=None, rec=None, why="no", why_text="no match")
rows_g = [row("ZZ11", "KPI A", target=10.0), row("ZZ12", "KPI A", target=10.0), row("ZZ13", "KPI A", target=10.0), row("ZZ14", "KPI A", target=99.0)]
Tn = target(rows_g[2], 2)
Tm = target(rows_g[3], 1)
gm = M([iI, iZ, iY, iX], {"n|1": ngroup("n|1", [Tn, Tm])})
view("view-groups-all-kinds", "one group per BU KPI, ordered own, other, new, info; gids renumbered after the sort; each line carries its choice, its label, the select and a field id", CHK(rows_g), gm,
     step="apply", seen="all", decisions={iX["key"]: "bu", iY["key"]: "x", iZ["key"]: "n1", "target|n|1": Tn["id"]})
view("view-groups-undecided-sel", "an undecided line selects the recommended option, else the empty text", CHK(rows_g), gm, step="changes", seen="q")
view("view-groups-own-choice", "own as a decision: label 'Their own', sel own", CHK(rows_g), gm, step="changes", seen="q", decisions={iX["key"]: "own"})
view("view-groups-closed-choice", "a stored choice whose option is closed: not chosen, the recommendation shows", CHK(rows_g),
     M([dict(iX, options=[opt("bu", own=True, disabled=True)])]), step="changes", seen="q", decisions={iX["key"]: "bu"})
view("view-new-target-picked", "a new group's pick is the stored one when it is one of the targets; used is True once a line chose it", CHK(rows_g), gm,
     step="changes", seen="q", decisions={iZ["key"]: "n1", "target|n|1": Tm["id"]})
view("view-new-target-bad-pick", "a stored pick that is not a target falls back to the default", CHK(rows_g), gm, step="changes", seen="q",
     decisions={iZ["key"]: "n1", "target|n|1": "zzzz"})
view("view-new-target-tie", "a tie with no pick: picked None, no line has the same target", CHK(rows_g[:3]),
     M([iZ], {"n|1": ngroup("n|1", [Tn, target(rows_g[3], 2)], default=None)}), step="changes", seen="q")
view("view-new-group-no-line", "a new group with no line still gets a head (the line naming two units offers it): kind new, empty lines, sorted among the new", CHK(rows_g[:1]),
     M([iX], {"n|9": ngroup("n|9", [Tn], unit="Unit Q", kpi="Library Q")}), step="changes", seen="q")
view("view-new-group-same-target", "same_target is set on the lines of a new group: True when the line's own target is the picked one", CHK(rows_g),
     M([iZ, dict(iX, gkey="n|1", kind="new")], {"n|1": ngroup("n|1", [Tn, Tm])}), step="changes", seen="q", decisions={iZ["key"]: "n1"})
view("view-groups-sort-case", "groups sort by kind, then unit and KPI lower-cased", CHK(rows_g[:2]),
     M([dict(iX, gkey="s|1", target_unit="beta", setup_name="x"), dict(iY, kind="own", gkey="s|2", target_unit="Alpha", setup_name="y")]), step="changes", seen="q")
view("view-groups-sort-case-unit", "groups sort by unit lower-cased: alpha before Beta", CHK(rows_g[:2]),
     M([dict(iX, gkey="s|1", target_unit="Beta"), dict(iY, kind="own", gkey="s|2", target_unit="alpha")]), step="changes", seen="q")
view("view-groups-sort-case-kpi", "within a unit, groups sort by KPI lower-cased: alpha before Beta", CHK(rows_g[:2]),
     M([dict(iX, gkey="s|1", setup_name="Beta"), dict(iY, kind="own", gkey="s|2", target_unit="Unit A", setup_name="alpha")]), step="changes", seen="q")
view("view-groups-unit-none", "a group of unit None sorts as empty text, first", CHK(rows_g[:2]),
     M([dict(iX, gkey="s|1", target_unit="Zed"), dict(iY, kind="own", gkey="s|2", target_unit=None)]), step="changes", seen="q")
view("view-groups-two-lines", "two lines of one BU KPI share a group, in item order", CHK(rows_g[:2]),
     M([iX, dict(item("ZZ12", "KPI A", [opt("bu", own=True)], rec="bu"), gkey="s|1")]), step="changes", seen="q")
view("view-groups-fid", "the line's field id is d_ and the first 10 hex of the SHA-1 of its key (UTF-8)", CHK([row("ZZ11", "KPI Ü", target=1.0)]),
     M([item("ZZ11", "KPI Ü", [opt("bu")], rec="bu")]), step="changes", seen="q")
view("view-new-why-xcycle", "a new group whose option is closed (why xcycle) keeps its why in the view's group head", CHK(rows_g[:3]),
     M([iZ], {"n|1": dict(ngroup("n|1", [Tn]), why="xcycle", why_text="closed for this cycle")}), step="changes", seen="q", decisions={iZ["key"]: "n1"})
view("view-groups-sort-non-ascii", "groups sort by Unicode-lower-cased unit, compared by code point: 'éa' (from 'Éb' vs 'éa') before 'éb'; an astral unit sorts after a full-width one", CHK(rows_g),
     M([dict(iX, gkey="s|1", target_unit="Éb"), dict(iY, kind="own", gkey="s|2", target_unit="éa"),
        dict(iZ, kind="own", gkey="s|3", target_unit="\U0001F600 Unit"), dict(iI, kind="own", gkey="s|4", target_unit="\uff21 Unit", status="decide")]), step="changes", seen="q")
view("view-groups-line-missing-row", "a new-group head reads each line's file row: a line with no row is a KeyError", CHK(rows_g[:1]),
     M([iZ], {"n|1": ngroup("n|1", [Tn])}), step="changes", seen="q", direct=True)
view("view-groups-bad-kind", "an item kind outside own/other/new/info is a KeyError in the sort", CHK(rows_g[:1]), M([dict(iX, kind="weird")]), step="changes", seen="q", direct=True)
view("view-decide-counts", "n_decide counts decide lines; n_done those with an open decision; to_bu / to_x / to_new / n_own count by choice kind", CHK(rows_g), gm,
     step="changes", seen="q", decisions={iX["key"]: "bu", iY["key"]: "x", iZ["key"]: "n1", "ZZ15|KPI A": "own"})
view("view-info-item-decision-not-counted", "a stored own decision on an info line is not counted in n_own", CHK(rows_g[3:]), M([iI]), step="changes", seen="q", decisions={iI["key"]: "own"})
view("view-new-head-line-skipped-row", "a line whose file row is a left-as-is row: the row is still found for same_target", CHK([dict(rows_g[2], skip="bu")]),
     M([iZ], {"n|1": ngroup("n|1", [Tn])}), step="changes", seen="q", direct=True)
view("view-tie-line-without-row", "a tie (nothing picked) never reads the line's row, so a line with no row is fine", CHK(rows_g[:1]),
     M([iZ], {"n|1": ngroup("n|1", [Tn, target(rows_g[3], 2)], default=None)}), step="changes", seen="q", direct=True)
view("view-decide-counts-own", "own decisions are counted in n_own", CHK(rows_g[:2]), M([iX, iY]), step="changes", seen="q", decisions={iX["key"]: "own", iY["key"]: "own"})
view("view-undecided-target-not-line", "a tie waiting for its pick is not an open LINE: n_done counts it done", CHK(rows_g),
     M([iZ], {"n|1": ngroup("n|1", [Tn, target(rows_g[3], 2)], default=None)}), step="changes", seen="q", decisions={iZ["key"]: "n1"})
view("view-apply-needs-target", "apply is refused while a new group's target is unpicked (changes shows)", CHK(rows_g),
     M([iZ], {"n|1": ngroup("n|1", [Tn, target(rows_g[3], 2)], default=None)}), step="apply", seen="all", decisions={iZ["key"]: "n1"})
view("view-apply-plan", "the plan carries each new BU KPI with its target text, holders and guests", CHK(rows_g), gm, step="apply", seen="all",
     decisions={iX["key"]: "bu", iY["key"]: "x", iZ["key"]: "n1"})
view("view-weights-off", "weights_off counts the people whose total is not 100", CHK([row("ZZ11", "A", weightage=60.0), row("ZZ12", "A", weightage=100.0)]), M(), step="apply", seen="all")
view("view-blank-rows", "blank_rows passes through", CHK([row("ZZ11", "A")], blank=7), M(), step="quality", seen="none")
view("view-bu-passthrough", "the matches dict is passed through whole as bu", CHK([row("ZZ11", "A")]), dict(M(), note="Open until the Department Review starts.", library_only=[{"x": 1}]), step="quality", seen="none")
view("view-routing-in-page", "routing is part of the page", CHK([row("ZZ11", "A", route="matrix"), row("ZZ12", "A", route="none")]), M(), step="quality", seen="none")
view("view-filename-token", "the page carries the token and the stored file name", CHK([row("ZZ11", "A")]), M(), step="quality", seen="none", meta_extra={"filename": "kpi targets 売上.xlsx"})
view("view-skip-count-vs-after", "left lines are listed in the first 30 left, counted, and put in the person's notes at apply", CHK([row("ZZ11", "A", skip="approved"), row("ZZ11", "B")]), M(), step="apply", seen="all")

with open(os.path.join(HERE, "cases-midyear-13d.json"), "w") as f:
    json.dump({"comment": "Synthetic inputs for slice_midyear_13d.py; expectations come only from OneHR's own code.", "cases": cases}, f, indent=1)
    f.write("\n")
print("wrote %d cases" % len(cases))
