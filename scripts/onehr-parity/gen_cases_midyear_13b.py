#!/usr/bin/env python3
"""Writes cases-midyear-13b.json: synthetic worlds only (Person A.., KPI names invented). Inputs, never expectations."""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
cases = []


def v(n, sid=1, kpi="Sales", w=20, **kw):
    r = dict(row=n, eid="P%04d" % sid, subject_id=sid, kpi_name=kpi, base_name=kpi, business_group="BG1", weightage=w,
             unit="%", unit_typed="%", skip=None)
    r.update(kw)
    return r


def err(n, kind):
    return {"row": n, "kind": kind}


def chk(valid=(), errors=(), linked=None, not_part=(), rows=None):
    c = {"errors": list(errors), "valid": list(valid), "not_part": list(not_part),
         "rows": len(valid) + len(errors) if rows is None else rows}
    if linked is not None:
        c["linked"] = list(linked)
    return c


def lib(kpi, bg="BG1", active=1, co="*"):
    return {"business_group": bg, "company": co, "kpi_name": kpi, "bu_level": 0, "active": active}


def add(cid, why, c, current=(), library=(), aliases=(), direct=False):
    cases.append({"id": cid, "why": why, "direct": direct, "chk": c, "current": [list(x) for x in current],
                  "w": {"library": list(library), "aliases": [{"business_group": b, "alias_key": a, "into_name": "X"} for b, a in aliases]}})


def full(sid=1, kpis=("A", "B", "C", "D", "E"), w=20, start=1, **kw):
    return [v(start + i, sid, k, w, **kw) for i, k in enumerate(kpis)]


LIBALL = [lib(k) for k in ("A", "B", "C", "D", "E", "Sales", "Sales Growth")]

# ---- shape
add("empty", "nothing in, nothing out", chk(), library=LIBALL)
add("clean-person", "five lines of 20 are clean", chk(full()), library=LIBALL)
add("no-linked-key", "chk without a linked key reads as none", chk(full()), library=LIBALL)
add("rows-passthrough", "rows is chk's count, not len(valid)", chk(full(), rows=41), library=LIBALL)

# ---- fix grouping
add("fix-one", "one refused row", chk(errors=[err(3, "unit")]))
add("fix-group-sort", "count desc, ties by kind, rows sorted and deduped, n counts duplicates",
    chk(errors=[err(9, "zeta"), err(4, "beta"), err(2, "alpha"), err(7, "zeta"), err(5, "zeta"), err(5, "zeta"), err(8, "beta"),
                err(6, "alpha"), err(1, "gamma")]))
add("fix-tie-kinds", "equal counts order by kind name", chk(errors=[err(1, "b"), err(2, "a"), err(3, "c")]))
add("fix-n-fix-unique", "n_fix counts distinct rows across kinds",
    chk(errors=[err(1, "a"), err(1, "b"), err(2, "a"), err(1, "a")]))
add("fix-with-valid", "fix and look together", chk(full(sid=1, w=10), errors=[err(30, "weight")]), library=LIBALL)

# ---- weights
add("w-100-tol-low", "99.996 is inside the tolerance", chk([v(1, 1, "A", 99.996)]), library=LIBALL)
add("w-100-tol-high", "100.004 is inside the tolerance", chk([v(1, 1, "A", 100.004)]), library=LIBALL)
add("w-over-tol-high", "100.006 is outside", chk([v(1, 1, "A", 100.006)]), library=LIBALL)
add("w-over-tol-low", "99.994 is outside", chk([v(1, 1, "A", 99.994)]), library=LIBALL)
add("w-over-tol-mid", "100.0055 is outside (between 0.005 and 0.006)", chk([v(1, 1, "A", 100.0055)]), library=LIBALL)
add("w-under", "99 is flagged (the abs matters)", chk([v(1, 1, "A", 99)]), library=LIBALL)
add("w-over", "101 is flagged", chk([v(1, 1, "A", 101)]), library=LIBALL)
add("w-float-sum-py311", "6.35 + 4.488 + 89.157 sums to 99.995 on Python 3.11 (flagged, rounds to 100) and to 99.99499999999999 on 3.12+ (compensated sum): the oracle is pinned to 3.11, OneHR production's",
    chk([v(1, 1, "A", 6.35), v(2, 1, "B", 4.488), v(3, 1, "C", 89.157)]), library=LIBALL)
add("w-zero", "no weight at all totals 0", chk([v(1, 1, "A", 0)]), library=LIBALL)
add("w-round-detail", "33.333333 prints as 33.33 (round before %g)", chk([v(1, 1, "A", 33.333333)]), library=LIBALL)
add("w-g-format", "%g: 100.5, a large total in exponent form", chk([v(1, 1, "A", 100.5), v(2, 2, "A", 1000000)]), library=LIBALL)
add("w-current-only-kept", "current lines not in the file still count",
    chk([v(1, 1, "A", 60)]), current=[(1, "A", 50), (1, "B", 50)], library=LIBALL)
add("w-current-ok", "the file overriding one current line keeps 100",
    chk([v(1, 1, "A", 70)]), current=[(1, "A", 50), (1, "B", 30)], library=LIBALL)
add("w-skip-no-override", "a skipped row never overrides a current line",
    chk([v(1, 1, "A", 30, skip="approved")]), current=[(1, "A", 100)], library=LIBALL)
add("w-skip-no-add", "a skipped row never adds its own weight",
    chk([v(1, 1, "A", 100), v(2, 1, "B", 30, skip="nr")]), library=LIBALL)
add("w-all-skipped-no-current", "all rows skipped and no current lines totals 0, listing every row",
    chk([v(1, 1, "A", 50, skip="nr"), v(2, 1, "B", 50, skip="nr")]), library=LIBALL)
add("w-null-current", "a current line with no weight counts as 0",
    chk([v(1, 1, "C", 0)]), current=[(1, "A", None), (1, "B", 100)], library=LIBALL)
add("w-null-current-flag", "a current None line beside a short total",
    chk([v(1, 1, "C", 40)]), current=[(1, "A", None), (1, "B", 50)], library=LIBALL)
add("w-later-wins", "the same KPI twice in the file: the later row's weight stands",
    chk([v(1, 1, "A", 60), v(2, 1, "A", 100)]), library=LIBALL)
add("w-later-wins-skip", "a later skipped duplicate leaves the earlier file weight",
    chk([v(1, 1, "A", 100), v(2, 1, "A", 60, skip="approved")]), library=LIBALL)
add("w-order-people", "people in order of first row; rows interleaved; row/eid from the first row",
    chk([v(5, 2, "A", 10), v(3, 1, "A", 10), v(9, 2, "B", 10), v(4, 1, "B", 10, skip="nr"), v(7, 3, "A", 100)]), library=LIBALL)
add("w-current-other-person", "current lines of a person with no rows are not evaluated",
    chk([v(1, 1, "A", 100)]), current=[(99, "A", 50)], library=LIBALL)
add("w-current-sid-isolated", "another person's current lines never leak in",
    chk([v(1, 1, "A", 100), v(2, 2, "A", 100)]), current=[(2, "B", 40)], library=LIBALL)
add("w-three-people", "one balanced, one over, one under",
    chk(full(1) + full(2, w=22, start=6) + full(3, kpis=("A", "B"), start=11)), library=LIBALL)

add("w-key-is-kpi-name", "weights are keyed by the full KPI name, not the base name",
    chk([v(1, 1, "Sales: East", 50, base_name="Sales"), v(2, 1, "Sales: West", 50, base_name="Sales")]), library=[lib("Sales")])
add("w-eid-first-row", "eid comes from the person's first row (a linked ID may differ later)",
    chk([v(1, 1, "A", 20, eid="P0001"), v(2, 1, "B", 20, eid="L0001")]), library=LIBALL)
add("lib-detail-base-name", "the finding quotes the base name", chk([v(1, 1, "Zed: East", 100, base_name="Zed")]))
add("lib-eid-first-row", "a repeated missing KPI keeps the first row's eid",
    chk([v(1, 1, "Zed", 50, eid="P0001"), v(2, 1, "Zed", 50, eid="L0001")]))


# ---- linked
LK = lambda n, eid, name, main: {"row": n, "eid": eid, "name": name, "main": main}  # noqa: E731
add("linked-one", "a linked ID's detail", chk(full(), linked=[LK(2, "P0001", "Person A", "M0001")]), library=LIBALL)
add("linked-many", "several linked, plural wording, order kept",
    chk(full(), linked=[LK(5, "L2", "Person B", "M2"), LK(2, "L1", "Person A", "M1")]), library=LIBALL)
add("linked-not-flagged", "a linked row stays clean", chk(full(), linked=[LK(1, "P0001", "Person A", "M0001")]), library=LIBALL)
add("linked-empty-list", "linked present but empty", chk(full(), linked=[]), library=LIBALL)

# ---- not participating
NP = lambda n, eid: {"row": n, "eid": eid}  # noqa: E731
add("np-one-row", "one row skipped: singular", chk(full(), not_part=[NP(7, "Z1")]), library=LIBALL)
add("np-many-rows", "several rows of one person: plural, rows in file order",
    chk(full(), not_part=[NP(9, "Z1"), NP(7, "Z1"), NP(8, "Z1")]), library=LIBALL)
add("np-groups", "grouped by ID in first-seen order, interleaved",
    chk(full(), not_part=[NP(9, "Z2"), NP(7, "Z1"), NP(8, "Z2"), NP(10, "Z1"), NP(11, "Z3")]), library=LIBALL)
add("np-not-flagged", "a not-taking-part row number overlapping a valid row does not flag it",
    chk(full(), not_part=[NP(1, "Z1")]), library=LIBALL)

# ---- units
add("unit-differs", "typed unit stored another way", chk([v(1, 1, "A", 100, unit_typed="rm", unit="RM (mil)")]), library=LIBALL)
add("unit-none", "stored with no unit", chk([v(1, 1, "A", 100, unit_typed="rm", unit=None)]), library=LIBALL)
add("unit-empty", "stored with an empty unit", chk([v(1, 1, "A", 100, unit_typed="rm", unit="")]), library=LIBALL)
add("unit-same", "typed equals stored: nothing", chk([v(1, 1, "A", 100, unit_typed="%", unit="%")]), library=LIBALL)
add("unit-typed-empty", "nothing typed: nothing", chk([v(1, 1, "A", 100, unit_typed="", unit="%")]), library=LIBALL)
add("unit-typed-none", "typed None: nothing", chk([v(1, 1, "A", 100, unit_typed=None, unit="%")]), library=LIBALL)
add("unit-both-empty", "typed and stored both empty", chk([v(1, 1, "A", 100, unit_typed="", unit="")]), library=LIBALL)
add("unit-skipped-row-counts", "a skipped valid row still gets its unit finding",
    chk([v(1, 1, "A", 100, unit_typed="rm", unit="RM (mil)", skip="approved")]), library=LIBALL)
add("unit-many", "several, plural wording", chk([v(1, 1, "A", 50, unit_typed="a", unit="b"), v(2, 1, "B", 50, unit_typed="c", unit="d")]),
    library=LIBALL)

# ---- library
add("lib-absent", "a KPI not in the library", chk([v(1, 1, "Zed", 100)]), library=LIBALL)
add("lib-inactive", "an inactive library row does not count", chk([v(1, 1, "Zed", 100)]), library=[lib("Zed", active=0)])
add("lib-active-null", "active NULL does not count", chk([v(1, 1, "Zed", 100)]), library=[lib("Zed", active=None)])
add("lib-active-2", "active 2 is not 1", chk([v(1, 1, "Zed", 100)]), library=[lib("Zed", active=2)])
add("lib-other-bg", "another group's library row does not count", chk([v(1, 1, "Zed", 100)]), library=[lib("Zed", bg="BG2")])
add("lib-unit-company", "a unit-specific library row counts (no company filter)", chk([v(1, 1, "Zed", 100)]),
    library=[lib("Zed", co="Unit One")])
add("lib-fold-lib-name", "the library name is folded: case and spacing", chk([v(1, 1, "sales growth", 100)]),
    library=[lib("  Sales   GROWTH ")])
add("lib-fold-base-name", "the row's base name is folded too", chk([v(1, 1, "  SALES   growth", 100, base_name="  SALES   growth")]),
    library=[lib("sales growth")])
add("lib-uses-base-name", "the lookup uses base_name, not kpi_name",
    chk([v(1, 1, "Sales: East", 100, base_name="Sales")]), library=[lib("Sales")])
add("lib-kpi-name-not-base", "kpi_name in the library is irrelevant when base_name is absent",
    chk([v(1, 1, "Sales", 100, base_name="Zed")]), library=[lib("Sales")])
add("lib-alias", "an alias key counts as present", chk([v(1, 1, "old name", 100)]), aliases=[("BG1", "old name")])
add("lib-alias-not-folded", "an alias key is used as stored, not folded",
    chk([v(1, 1, "Old Name", 100)]), aliases=[("BG1", "Old Name")])
add("lib-alias-other-bg", "another group's alias does not count", chk([v(1, 1, "old name", 100)]), aliases=[("BG2", "old name")])
add("lib-twice-appends", "the same missing KPI on several rows: one finding, rows appended in order",
    chk([v(1, 1, "Zed", 50), v(2, 2, "Zed", 100), v(3, 1, "Zed", 50)]))
add("lib-twice-fold", "same folded key under another spelling joins the first finding",
    chk([v(1, 1, "Zed", 50), v(2, 1, "ZED ", 50, base_name=" ZED ")]))
add("lib-per-bg", "the same missing KPI in two groups is two findings",
    chk([v(1, 1, "Zed", 100), v(2, 2, "Zed", 100, business_group="BG2")]))
add("lib-two-kpis-order", "findings in first-seen order", chk([v(1, 1, "Yak", 50), v(2, 1, "Zed", 50), v(3, 2, "Yak", 100)]))
add("lib-null-name-row", "a library row with no name folds to empty", chk([v(1, 1, "", 100, base_name="")]), library=[lib(None)])
add("lib-skipped-row-counts", "a skipped valid row is still looked up", chk([v(1, 1, "Zed", 100, skip="nr")]))
add("lib-non-ascii", "non-ASCII names print as they are and reach the fingerprint",
    chk([v(1, 1, "Café 销售", 100, base_name="Café 销售")]))

# ---- flagged / clean / counts
add("clean-count-mixed", "clean = valid rows not flagged by weights, units or library",
    chk([v(1, 1, "A", 50), v(2, 1, "B", 50), v(3, 2, "A", 90), v(4, 2, "Zed", 10, unit_typed="q", unit="r"), v(5, 3, "A", 100)],
        linked=[LK(1, "P0001", "Person A", "M1")], not_part=[NP(5, "Z1"), NP(6, "Z2")]), library=LIBALL)
add("clean-weights-flags-all-rows", "a weights finding flags every row of the person, skipped ones too",
    chk([v(1, 1, "A", 10), v(2, 1, "B", 10, skip="nr"), v(3, 2, "A", 100)]), library=LIBALL)
add("clean-library-flags-appended", "a library finding flags each appended row",
    chk([v(1, 1, "Zed", 50), v(2, 2, "Zed", 100), v(3, 3, "A", 100)]), library=LIBALL)
add("look-order", "groups come out in the fixed order whatever was found first",
    chk([v(1, 1, "Zed", 10, unit_typed="a", unit="b")], linked=[LK(1, "P0001", "Person A", "M1")], not_part=[NP(2, "Z1")]), library=LIBALL)
add("n-look-sum", "n_look sums every finding", chk(full(1, w=10) + full(2, w=30, start=6), not_part=[NP(20, "Z1"), NP(21, "Z2")],
    linked=[LK(1, "P0001", "A", "M")]), library=LIBALL)
add("fp-differs-fix", "same look as fix-with-valid, a different fix: another fingerprint",
    chk(full(sid=1, w=10), errors=[err(30, "unit")]), library=LIBALL)
add("fp-detail-text", "the fingerprint reads the eid and the detail, not the rows",
    chk(full(sid=1, w=10, start=50)), library=LIBALL)

# ---- review round (Opus, 13b part 1)
add("w-total-half-even", "100.125 rounds half-even to 100.12 (a half-up port prints 100.13)", chk([v(1, 1, "A", 100.125)]), library=LIBALL)
add("w-g-5-digits", "12345.67 prints as 12345.7 (%g keeps 6 significant digits)", chk([v(1, 1, "A", 12345.67)]), library=LIBALL)
add("w-g-exponent", "1234567.5 prints in exponent form (%g)", chk([v(1, 1, "A", 1234567.5)]), library=LIBALL)
add("key-fold-fs-nel", "x1c and x85 are whitespace to Python's split(): they fold to a space",
    chk([v(1, 1, "Zed\x1cTwo", 50, base_name="Zed\x1cTwo"), v(2, 1, "Zed\x85Two", 50, base_name="Zed\x85Two")]), library=[lib("zed two")])
add("key-no-fold-feff", "U+FEFF is not whitespace to split(): the key does not fold and the KPI is missing",
    chk([v(1, 1, "Zed\ufeffTwo", 100, base_name="Zed\ufeffTwo")]), library=[lib("zed two")])
add("fix-case-order", "kinds sort by code point: B before a before b",
    chk(errors=[err(1, "b"), err(2, "a"), err(3, "B")]))
add("fix-case-order-counts", "equal-count kinds by code point under a bigger group",
    chk(errors=[err(1, "b"), err(2, "a"), err(3, "B"), err(4, "z"), err(5, "z")]))

DIRECT = ['w-eid-first-row', 'lib-eid-first-row', 'fix-group-sort', 'fix-n-fix-unique', 'np-not-flagged', 'clean-count-mixed', 'w-zero', 'unit-typed-none', 'lib-active-null', 'lib-null-name-row', 'w-null-current', 'w-null-current-flag']
for c in cases:
    if c["id"] in DIRECT:
        c["direct"] = True

if __name__ == "__main__":
    with open(os.path.join(HERE, "cases-midyear-13b.json"), "w") as f:
        json.dump({"comment": "Generated by gen_cases_midyear_13b.py: synthetic inputs only. Expectations come from OneHR's own code "
                              "(slice_midyear_13b.py).", "cases": cases}, f, indent=1)
        f.write("\n")
    print("wrote %d cases" % len(cases))
