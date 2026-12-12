"""Writes cases-yearend-3b3c.json: synthetic worlds for yearend_3b3c.py (Talent Box Round 2's _tb_round_decorate and _tb_admin_round), each
tagged with the guard it pins. Reuses 2a's worlds (cases_yearend_3b3b: W, rd, pop, JB, LOCKROWS, payload, pe, MK). Run once after an edit.
Synthetic names only. Today is Thu 10 Dec 2026 12:00 MYT."""
import json
import os

import cases_yearend_3b1 as b1
import cases_yearend_3b3b as b
from cases_yearend_3b1 import C, DB, FUT, LOCK, P, PAST, ST, U

HERE = os.path.dirname(os.path.abspath(__file__))
CASES = []
CTX = {"$ctx": 0}
W, rd, JB, payload, pe, MK = b.W, b.rd, b.JB, b.payload, b.pe, b.MK


def case(cid, guards, calls, world=None, stubs=None, ctx=None):
    CASES.append({"id": cid, "guards": guards, "world": world if world is not None else b.PUSH, "stubs": dict(ST, **(stubs or {})),
                  "ctx": ctx or b1.ctx(None, None), "calls": calls})


def call(fn, *args, **kw):
    return dict({"fn": fn, "args": list(args)}, **kw)


# ---------------- _tb_round_decorate
GR = ("low", "mid", "high")
PT = ("Low", "Mid", "High")


def ov(people=None, **kw):
    """the BG CEO's overview as _tb_round_decorate gets it (a slim copy): 9 cells with labels, cols, rows, the unit pills, the old curve block"""
    cells = [{"key": "%s|%s" % (g, p), "col": g, "pot": p, "label": "L-%s-%s" % (g, p), "n": len((people or {}).get("%s|%s" % (g, p), [])),
              "people": (people or {}).get("%s|%s" % (g, p), [])} for g in GR for p in PT]
    out = {"cells": cells, "cols": [{"key": g, "n": 7, "label": g.title()} for g in GR], "rows": [{"key": p, "n": 7} for p in PT],
           "companies": [{"key": "CoA", "pat": 1.5, "tb_locked": False}, {"key": "CoB", "pat": 2.5, "tb_locked": False}, {"key": "CoC", "pat": 3.5, "tb_locked": False}],
           "unplaced": [{"id": 90, "name": "Un Placed", "dept": "X", "missing": ["old"]}], "placed": 99, "perf_curve": {"old": 1}, "curve": {"label": "old"},
           "pat": 1.0, "locked": False, "both_locked": False, "bu_locked": False, "cap_on": True, "cap_usage": {"a": 1}, "limits": {"x": 1}}
    out.update(kw)
    return out


def pp(i, perf, pot, cat="Core", name=None, **kw):
    return dict({"id": i, "name": name if name is not None else "Pn%d Xx" % i, "dept": "Dd", "company": "CoA", "perf": perf, "pot": pot, "category": cat,
                 "moved": True, "up": True, "from_cat": "old", "from_key": "old", "locked": False}, **kw)


def unit(**kw):
    return dict({"key": "CoA", "members": ["CoA", "CoB"], "state": "open", "forecast": "85%", "actual": "62%", "before_key": "normal", "forecast_pct": 85.0}, **kw)


def r2(on=None, tab="2", marks=None, units=None, **kw):
    return dict({"tab": tab, "unit": on, "units": units if units is not None else ([on] if on else []), "marks": marks or {}}, **kw)


DEC = lambda out, r, pin=(2, 3): call("_tb_round_decorate", DB, U(3), out, {"$r2": r}, pin=list(pin))   # noqa: E731
DEC_NOPIN = lambda out, r: call("_tb_round_decorate", DB, U(3), out, {"$r2": r}, pin=[2])   # noqa: E731
M = {"11": MK("ME", "Mid", "Solid Core"), "12": MK("AE", "High", "Star"), "13": MK("UA", "Low", "PIP/Improvement"), "14": MK("BE", "Low", "Core")}
PEOPLE = {"mid|Mid": [pp(11, "AE", "High"), pp(12, "ME", "Mid")], "high|High": [pp(13, "AE", "High")], "low|Low": [pp(14, "BE", "Low")]}
# the pill and the early returns
dc = lambda cid, g, out, r, pin=(2, 3): case(cid, g, [DEC(out, r, pin)], W())   # noqa: E731
dc("dc-pill", ["dc-round2", "dc-pop-marks", "dc-pill"], ov(), r2(unit(), marks={}, units=[unit(), unit(key="CoC", members=["CoC"], state="locked", forecast="1%", actual="2%")]))
dc("dc-pill-no-unit", ["dc-pill-miss"], ov(), r2(None, marks=M, units=[unit(key="CoZ", members=["CoZ"])]))
dc("dc-pill-no-companies", ["dc-companies-none"], {"cells": [], "cols": [], "rows": []}, r2(None, marks={}, units=[unit()]))
dc("dc-pill-companies-null", ["dc-companies-none"], {"cells": [], "cols": [], "rows": [], "companies": None}, r2(None, marks={}, units=[unit()]))
dc("dc-no-marks", ["dc-no-marks"], ov(PEOPLE), r2(unit(), marks={}))
dc("dc-no-on", ["dc-no-on"], ov(PEOPLE), r2(None, marks=M, units=[unit()]))
dc("dc-pill-member-of-joined", ["dc-pill-members"], ov(), r2(unit(), marks={}, units=[unit(members=["CoA", "CoC"])]))
# tab 1: the Round 1 record
dc("dc1-record", ["dc1-place", "dc1-person", "dc1-counts", "dc1-pd", "dc1-curve", "dc1-curve-label", "dc1-pat", "dc1-companies", "dc1-flags"],
   ov(PEOPLE), r2(unit(), tab="1", marks=M))
dc("dc1-row-extra", ["dc1-counts"], dict(ov(PEOPLE), rows=[{"key": p, "n": 7} for p in PT] + [{"key": "Zz", "n": 7}]), r2(unit(), tab="1", marks=M))
dc("dc1-before-key", ["dc1-curve", "dc1-curve-label"], ov(PEOPLE), r2(unit(before_key="positive", forecast_pct=70.0), tab="1", marks=M))
dc("dc1-offline", ["dc1-offline"], ov({"mid|Mid": [pp(21, "ME", "Mid", offline=True), pp(22, "AE", "High", offline=True)]}),
   r2(unit(), tab="1", marks={"22": MK("BE", "Low", "Core")}))
dc("dc1-offline-no-perf", ["dc1-offline", "dc1-unplaced"], ov({"mid|Mid": [pp(21, None, "Mid", offline=True)]}), r2(unit(), tab="1", marks=M))
dc("dc1-not-offline-no-mark", ["dc1-offline", "dc1-unplaced", "dc1-mark-none"], ov({"mid|Mid": [pp(31, "ME", "Mid")]}), r2(unit(), tab="1", marks=M))
dc("dc1-other-unit-person", ["dc1-members"], ov({"mid|Mid": [pp(11, "AE", "High", company="CoQ"), pp(12, "AE", "High", company=None)]}), r2(unit(), tab="1", marks=M))
dc("dc1-mark-incomplete", ["dc1-mark-complete", "dc1-unplaced"], ov({"mid|Mid": [pp(11, "AE", "High"), pp(12, "AE", "High"), pp(13, "AE", "High")]}),
   r2(unit(), tab="1", marks={"11": MK("ME", None, "X"), "12": MK("", "Mid", "X"), "13": MK("ZZ", "Mid", "X")}))
dc("dc1-mark-unknown-pot", ["dc1-unplaced"], ov({"mid|Mid": [pp(11, "AE", "High")]}), r2(unit(), tab="1", marks={"11": MK("ME", "Top", "X")}))
dc("dc1-unplaced-keeps", ["dc1-unplaced-keep"], ov({"mid|Mid": [pp(11, "AE", "High", company="CoQ")]}), r2(unit(), tab="1", marks=M))
dc("dc1-unplaced-missing-key", ["dc1-unplaced-keep"], {"cells": ov(PEOPLE)["cells"], "cols": ov()["cols"], "rows": ov()["rows"], "companies": []},
   r2(unit(), tab="1", marks={"11": MK("ME", "Mid", "X")}))
dc("dc1-perf-group-key", ["dc1-pd"], ov({"mid|Mid": [pp(11, "AE", "High"), pp(12, "AE", "High")]}), r2(unit(), tab="1", marks={"11": MK("mid", "Mid", "X"), "12": MK("ME", "Mid", "X")}))   # a mark that already names a group is placed but is no band
dc("dc1-members-pills", ["dc1-companies"], ov(PEOPLE), r2(unit(members=["CoB"]), tab="1", marks=M))
dc("dc1-limits-gone", ["dc1-flags"], ov(PEOPLE, limits=None), r2(unit(), tab="1", marks=M))
dc("dc1-limits-absent", ["dc1-limits-absent"], {k: v for k, v in ov(PEOPLE).items() if k != "limits"}, r2(unit(), tab="1", marks=M))
dc("dc1-empty-cell-order", ["dc1-place"], ov({"high|High": [pp(13, "AE", "High")], "low|Low": [pp(14, "BE", "Low")]}), r2(unit(), tab="1", marks={"13": MK("UA", "Low", "X"), "14": MK("AE", "High", "Y")}))
# tab 2: the live box
dc("dc2-moves", ["dc2-moved", "dc2-delta", "dc2-from", "dc2-member", "dc2-open-cap", "dc2-group"], ov(PEOPLE), r2(unit(), tab="2", marks=M))
dc("dc2-up-down", ["dc2-delta"], ov({"high|High": [pp(11, "AE", "High")], "low|Low": [pp(12, "UA", "Low")], "mid|Mid": [pp(13, "ME", "Mid"), pp(14, "ME", "Mid")]}),
   r2(unit(), tab="2", marks={"11": MK("UA", "Low", "X"), "12": MK("AE", "High", "X"), "13": MK("ME", "Mid", "X"), "14": MK("AE", "Low", "X")}))
dc("dc2-delta-zero", ["dc2-delta"], ov({"high|Low": [pp(11, "AE", "Low")], "low|High": [pp(12, "UA", "High")]}),
   r2(unit(), tab="2", marks={"11": MK("ME", "Mid", "X"), "12": MK("ME", "Mid", "X")}))
dc("dc2-delta-pot-only", ["dc2-delta"], ov({"mid|High": [pp(11, "ME", "High")], "mid|Low": [pp(12, "ME", "Low")]}),
   r2(unit(), tab="2", marks={"11": MK("ME", "Mid", "X"), "12": MK("ME", "Mid", "X")}))
dc("dc2-delta-col-only", ["dc2-delta"], ov({"high|Mid": [pp(11, "AE", "Mid")], "low|Mid": [pp(12, "UA", "Mid")]}),
   r2(unit(), tab="2", marks={"11": MK("ME", "Mid", "X"), "12": MK("ME", "Mid", "X")}))
dc("dc2-no-mark", ["dc2-no-mark"], ov(PEOPLE), r2(unit(), tab="2", marks={"11": M["11"]}))
dc("dc2-other-unit", ["dc2-member"], ov({"mid|Mid": [pp(11, "AE", "High", company="CoQ"), pp(12, "AE", "High", company=None)]}), r2(unit(), tab="2", marks=M))
dc("dc2-mark-incomplete", ["dc2-mark-complete"], ov({"high|High": [pp(11, "AE", "High"), pp(12, "AE", "High")]}),
   r2(unit(), tab="2", marks={"11": MK("ME", None, "X"), "12": MK("", "Mid", "X")}))
dc("dc2-mark-unknown", ["dc2-was-known"], ov({"mid|Mid": [pp(11, "ME", "Mid")]}), r2(unit(), tab="2", marks={"11": MK("ZZ", "Mid", "X")}))
dc("dc2-now-incomplete", ["dc2-now-complete"], ov({"mid|Mid": [pp(11, None, "Mid"), pp(12, "ME", None), pp(13, "", "Mid")]}),
   r2(unit(), tab="2", marks={"11": MK("AE", "High", "X"), "12": MK("AE", "High", "X"), "13": MK("AE", "High", "X")}))
dc("dc2-same-place", ["dc2-moved"], ov({"mid|Mid": [pp(11, "ME", "Mid")]}), r2(unit(), tab="2", marks={"11": MK("ME", "Mid", "X")}))
dc("dc2-same-group-other-band", ["dc2-group"], ov({"high|High": [pp(11, "OU", "High")]}), r2(unit(), tab="2", marks={"11": MK("AE", "High", "X")}))
dc("dc2-due", ["dc2-due-locked", "dc2-due-cap"], ov(PEOPLE), r2(unit(state="due"), tab="2", marks=M))
dc("dc2-locked-state", ["dc2-due-locked", "dc2-due-cap"], ov(PEOPLE), r2(unit(state="locked"), tab="2", marks=M))
dc("dc2-waiting-state", ["dc2-due-cap", "dc2-open-cap"], ov(PEOPLE), r2(unit(state="waiting"), tab="2", marks=M))
dc("dc2-tab-other", ["dc-tab-else"], ov(PEOPLE), r2(unit(), tab="3", marks=M))
dc("dc2-tab-1-int", ["dc-tab-else"], ov(PEOPLE), r2(unit(), tab=1, marks=M))
dc("dc-no-pin-r2", ["dc-pop-marks"], ov(), r2(unit(), tab="2", marks=M), pin=(2,))

# ---------------- _tb_admin_round
PEO = {"mid|Mid": [b.pe(11, "ME", "Mid", cat="Solid Core"), b.pe(12, "AE", "High", cat="Star")], "high|High": [b.pe(13, "AE", "High", cat="Star")]}
AR = lambda me, co, n, bg="BGA", picked=False, pl=None, ceo=("Ceo Mid",), patch=None, **kw: call(   # noqa: E731
    "_tb_admin_round", DB, U(me), CTX, bg, co, n, {"$rs": {"bg": bg, "patch": patch}}, pl if pl is not None else payload(PEO), list(ceo), picked, pin=[7], **kw)
MARKS = [{"round_id": 1, "subject_id": 11, "perf_band": "ME", "pot_band": "Mid", "category": "Solid Core"},
         {"round_id": 1, "subject_id": 12, "perf_band": "ME", "pot_band": "Mid", "category": "Solid Core"},
         {"round_id": 1, "subject_id": 13, "perf_band": "ME", "pot_band": "Mid", "category": "Solid Core"},
         {"round_id": 2, "subject_id": 21, "perf_band": "UA", "pot_band": "Low", "category": "Core"}]
FULL = dict(opened_at="2026-12-08 01:00:00", opened_by=3, emailed_at="2026-12-08 02:00:00", reminded_at="2026-12-09 02:00:00", remark="the note",
            r1_taken_at="2026-12-07 20:00:00", forecast_pct=85.5, actual_pct=62.25)
AW = lambda rounds, **t: W(rounds, tb_round1_marks=MARKS, **t)   # noqa: E731
OPEN1 = AW([rd(1, "CoA", **FULL), rd(2, "CoB", due_at=PAST, **{k: v for k, v in FULL.items() if k in ("r1_taken_at",)}), rd(3, "CoC", locked_at=LOCK, locked_by=1),
            rd(4, "CoD", mode="admin", due_at=None)])
for cid, g, me, co, n in (("ar-r2-super", ["ar-base", "ar-row", "ar-moves", "ar-moved-n", "ar-can-write", "ar-due", "ar-edit", "ar-due-default"], 1, "CoA", 2),
                          ("ar-r1-super", ["ar-r1-record", "ar-moved-n", "ar-base", "ar-can-write"], 1, "CoA", 1),
                          ("ar-r2-admin", ["ar-sup", "ar-can-write", "ar-edit"], 2, "CoA", 2),
                          ("ar-r1-admin", ["ar-sup", "ar-can-write"], 2, "CoA", 1)):
    case(cid, g, [AR(me, co, n)], OPEN1)
case("ar-picked", ["ar-picked"], [AR(1, "CoA", 2, picked=True), AR(1, "CoA", 2, picked="x"), AR(1, "CoA", 2, picked=None)], OPEN1)
# a unit that is not pushed: state none, its own label (a joined unit reads as one), no foot
case("ar-no-unit", ["ar-none", "ar-label-fallback", "ar-foot-none", "ar-before-own"], [AR(1, "CoZ", 2), AR(1, "CoZ", 1), AR(1, "", 2)], OPEN1, stubs={"co_names": {"BGA|CoZ": "Zed Unit"}})
case("ar-no-unit-joined-label", ["ar-label-fallback", "ar-empty-ids"], [AR(1, "CoC", 2)], W([rd(1, "CoA")], calib_unit_joins=JB(C, lead="CoC", mem=("CoC", "CoD"), cof="CoC")))
# a unit found by a member of a joined unit
JW = AW([rd(1, "CoA", **FULL), rd(2, "CoB")], calib_unit_joins=JB(C))
case("ar-member-match", ["ar-ru-member", "ar-marks-merge", "ar-base"], [AR(1, "CoB", 2), AR(1, "CoA", 2)], JW)
# the live curve when the round row has none
BLW = AW([rd(1, "CoA", curve_before=None, **FULL)])
case("ar-before-live", ["ar-before-live"], [AR(1, "CoA", 2)], BLW)
case("ar-before-live-nocurve", ["ar-before-live-none"], [AR(1, "CoA", 2, pl=payload(PEO, perf_curve=None)), AR(1, "CoA", 2, pl=payload(PEO, perf_curve={})),
                                                       AR(1, "CoA", 2, pl=payload(PEO, perf_curve={"curve": {}}))], BLW)
case("ar-before-own", ["ar-before-own"], [AR(1, "CoA", 2)], AW([rd(1, "CoA", curve_before="positive", curve_after="normal", **FULL)]))
# the round row: who opened / locked, the lock by Group People, the note
RW = lambda **kw: AW([rd(1, "CoA", **dict(FULL, **kw))])   # noqa: E731
case("ar-row-people", ["ar-row", "ar-locked-by"], [AR(1, "CoA", 2)], AW([rd(1, "CoA", locked_at=LOCK, locked_by=2, **FULL)]))
case("ar-row-emailed-only", ["ar-row"], [AR(1, "CoA", 2)], AW([rd(1, "CoA", **dict(FULL, opened_at=None))]))
case("ar-row-locked-gp", ["ar-locked-gp"], [AR(1, "CoA", 2)], AW([rd(1, "CoA", locked_at=LOCK, locked_by=1, **FULL)]))
case("ar-row-locked-gp-nonadmin", ["ar-locked-gp"], [AR(1, "CoA", 2)], AW([rd(1, "CoA", locked_at=LOCK, locked_by=5, **FULL)]))
case("ar-row-no-people", ["ar-name-none", "ar-locked-gp"], [AR(1, "CoA", 2)], AW([rd(1, "CoA", locked_at=LOCK, **dict(FULL, opened_by=None))]))
case("ar-row-blank", ["ar-row-blank"], [AR(1, "CoA", 2)], AW([rd(1, "CoA", **dict(FULL, remark=None, opened_at=None, emailed_at=None, reminded_at=None))]))
# state patched by hand: no real unit has rounds, a state and no row (a joined unit whose lead has no round row is 'none'), so `if row` is shown only this way
case("ar-row-missing", ["ar-row-missing", "ar-state-none-skip"], [AR(1, "CoA", 2), AR(1, "CoA", 2, patch={"CoA": {"state": "open"}})],
     AW([rd(2, "CoB")], calib_unit_joins=JB(C, lead="CoA", mem=("CoA", "CoB"))))
case("ar-empty-ids", ["ar-empty-ids"], [AR(1, "CoA", 1, patch={"CoA": {"round_ids": []}}), AR(1, "CoA", 2, patch={"CoA": {"round_ids": []}})], OPEN1)
case("ar-foot-locked-no-at", ["ar-foot-locked-when"], [AR(1, "CoA", 2, patch={"CoA": {"locked_at": None}})], AW([rd(1, "CoA", locked_at=LOCK, locked_by=3)]))
case("ar-company-follow", ["ar-company-key", "ar-row"], [AR(1, "CoA", 2), AR(1, "CoB", 2)], AW([rd(1, "CoA", **FULL), rd(2, "CoB")], calib_unit_joins=JB(C, cof="CoB")))
# the BG CEO's lock and the release, then the foot in each state
LK0 = b.LOCKROWS[0]
for cid, g, rows, extra, n, me in (
        ("ar-foot-none", ["ar-foot-none-open", "ar-bg-locked"], [rd(1, "CoB", actual=None, mode=None)], {}, 2, 1),
        ("ar-foot-none-bglocked", ["ar-foot-none-locked", "ar-bg-locked"], [rd(1, "CoB", actual=None, mode=None)], {"talent_box_bu_locks": [LK0]}, 2, 1),
        ("ar-foot-same", ["ar-foot-same"], [rd(1, "CoA", curve_after="normal", mode=None)], {}, 2, 1),
        ("ar-foot-waiting", ["ar-foot-waiting"], [rd(1, "CoA", mode=None)], {}, 2, 1),
        ("ar-foot-open-bgceo", ["ar-foot-bgceo"], [rd(1, "CoA")], {}, 2, 1),
        ("ar-foot-open-admin-super", ["ar-foot-placing", "ar-edit"], [rd(1, "CoA", mode="admin", due_at=None)], {}, 2, 1),
        ("ar-foot-open-admin-nonsuper", ["ar-foot-placing"], [rd(1, "CoA", mode="admin", due_at=None)], {}, 2, 2),
        ("ar-foot-due-super", ["ar-foot-due", "ar-edit"], [rd(1, "CoA", due_at=PAST)], {}, 2, 1),
        ("ar-foot-due-nonsuper", ["ar-foot-due"], [rd(1, "CoA", due_at=PAST)], {}, 2, 2),
        ("ar-foot-open-bgceo-nonsuper", ["ar-foot-bgceo"], [rd(1, "CoA")], {}, 2, 2),
        ("ar-foot-locked-bgceo", ["ar-foot-locked", "ar-foot-locked-who", "ar-foot-locked-time"], [rd(1, "CoA", locked_at=LOCK, locked_by=3)], {}, 2, 1),
        ("ar-foot-locked-admin-mode", ["ar-foot-locked", "ar-foot-locked-who"], [rd(1, "CoA", mode="admin", due_at=None, locked_at=LOCK, locked_by=3)], {}, 2, 1),
        ("ar-foot-locked-gp", ["ar-foot-locked-who"], [rd(1, "CoA", locked_at=LOCK, locked_by=1)], {}, 2, 1),
        ("ar-foot-round1", ["ar-foot-r2-only"], [rd(1, "CoA")], {}, 1, 1)):
    case(cid, g, [AR(me, "CoA" if "none" not in cid else "CoB", n)], AW(rows, **extra))
# editable: not once released; an open admin unit is editable, a due one too, a locked one never
REL = {"result_releases": [{"subject_id": 11, "kind": "pm", "cycle_id": C}]}
case("ar-edit-released", ["ar-edit-released", "ar-released"], [AR(1, "CoA", 2)], AW([rd(1, "CoA", mode="admin", due_at=None)], **REL))
case("ar-edit-released-due", ["ar-edit-released"], [AR(1, "CoA", 2)], AW([rd(1, "CoA", due_at=PAST)], **REL))
case("ar-edit-locked", ["ar-edit-state"], [AR(1, "CoA", 2)], AW([rd(1, "CoA", mode="admin", due_at=None, locked_at=LOCK, locked_by=1)]))
case("ar-edit-open-bgceo", ["ar-edit-state"], [AR(1, "CoA", 2)], AW([rd(1, "CoA")]))
case("ar-edit-no-unit", ["ar-edit-state"], [AR(1, "CoZ", 2)], AW([rd(1, "CoA", mode="admin", due_at=None)]))
case("ar-bg-lock", ["ar-bg-locked"], [AR(1, "CoB", 2)], AW([rd(1, "CoB")], talent_box_bu_locks=[LK0]))
# due: shown whatever the round; no due day, none shown; the default is the writer's own
case("ar-due-none", ["ar-due-none"], [AR(1, "CoA", 2), AR(1, "CoA", 2, patch={"CoA": {"due_on": None}})], AW([rd(1, "CoA", due_at=None, mode="admin")]))
case("ar-due-r1", ["ar-due", "ar-due-default"], [AR(1, "CoA", 1)], AW([rd(1, "CoA", **FULL)]))
case("ar-due-default-nonsuper", ["ar-due-default"], [AR(2, "CoA", 2)], AW([rd(1, "CoA", **FULL)]))
# round 1: the super admin's Move (locked unit, until release, no actual PAT)
RMW = lambda rounds, **t: AW(rounds, **t)   # noqa: E731
case("ar-r1-move", ["ar-r1-move", "ar-r1-move-sup", "ar-r1-move-round", "ar-r1-move-state"],
     [AR(1, "CoB", 1), AR(2, "CoB", 1), AR(1, "CoB", 2)], AW([rd(1, "CoB", actual=None, mode=None)], talent_box_bu_locks=[LK0]))
case("ar-r1-move-open-unit", ["ar-r1-move-state"], [AR(1, "CoA", 1)], AW([rd(1, "CoA")], talent_box_bu_locks=[dict(LK0, company="CoA")]))
case("ar-r1-move-refused", ["ar-r1-move-refusal"], [AR(1, "CoB", 1)], AW([rd(1, "CoB", actual=None, mode=None, locked_at=LOCK, locked_by=1)], talent_box_bu_locks=[LK0]))
case("ar-r1-move-state-patch", ["ar-r1-move-state"], [AR(1, "CoB", 1, patch={"CoB": {"state": "waiting"}})], AW([rd(1, "CoB", actual=None, mode=None)], talent_box_bu_locks=[LK0]))
case("ar-r1-move-no-unit", ["ar-r1-move-unit"], [AR(1, "CoZ", 1)], AW([rd(1, "CoB", actual=None, mode=None)], talent_box_bu_locks=[LK0]))
# the card's payload: no marks (no round row ids) leave it alone
case("ar-no-round-ids", ["ar-state-none-skip"], [AR(1, "CoB", 1), AR(1, "CoB", 2)], AW([rd(1, "CoB", actual=None, mode=None)]))
case("ar-moved-n-missing", ["ar-moved-n"], [AR(1, "CoZ", 2, pl={k: v for k, v in payload(PEO).items() if k != "moved_n"}), AR(1, "CoZ", 1)], OPEN1)
case("ar-hold", ["ar-hold"], [AR(1, "CoA", 2)], AW([rd(1, "CoA", mode=None, curve_after="positive"), rd(2, "CoB", mode=None, curve_after="positive")]))

if __name__ == "__main__":
    assert len({c["id"] for c in CASES}) == len(CASES), "duplicate case id"
    assert all(c["guards"] for c in CASES), "a case with no guard"
    with open(os.path.join(HERE, "cases-yearend-3b3c.json"), "w") as f:
        json.dump({"comment": "Generated by cases_yearend_3b3c.py; edit that, not this.", "cases": CASES}, f, indent=1)
        f.write("\n")
    print("wrote %d cases" % len(CASES))
