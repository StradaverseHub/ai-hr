"""Writes cases-yearend-3b3.json: synthetic worlds for yearend_3b3.py (Round 2 Suggest with AI, Apply all, the Round 2 routes and the
Round 1 note), each tagged with the guard it pins. Run once after an edit. Synthetic names only. Today is Thu 10 Dec 2026 12:00 MYT."""
import json
import os

import cases_yearend_3b1 as b1
from cases_yearend_3b1 import C, DB, FUT, P, PAST, R, ST, U

HERE = os.path.dirname(os.path.abspath(__file__))
CASES = []
USERS = [{"id": 1, "role": "admin", "admin_bg": None, "bgceo_bg": None, "full_name": "Super One"},
         {"id": 2, "role": "admin", "admin_bg": "BGA", "bgceo_bg": None, "full_name": "Admin Two"},
         {"id": 3, "role": "user", "admin_bg": None, "bgceo_bg": "BGA", "full_name": "Ceo Mid"},
         {"id": 4, "role": "user", "admin_bg": None, "bgceo_bg": "BGB", "full_name": "Ceo Other"},
         {"id": 5, "role": "user", "admin_bg": None, "bgceo_bg": None, "full_name": "Plain Five"},
         {"id": 6, "role": "admin", "admin_bg": None, "bgceo_bg": "BGA", "full_name": "Admin Ceo Six"},
         {"id": 7, "role": "user", "admin_bg": None, "bgceo_bg": "", "full_name": "Blank Seven"}]


def rd(i, co, **kw):
    return R(i, co, **dict(dict(actual=5.0, mode="bgceo", due_at=FUT, curve_before="normal", curve_after="positive"), **kw))


def W(rounds, **t):
    return dict({"users": USERS, "tb_rounds": rounds}, **t)


OPENW = W([rd(1, "CoA")])
DUEW = W([rd(1, "CoA", due_at=PAST)])
ADMINW = W([rd(1, "CoA", mode="admin", due_at=None)])
WAITW = W([rd(1, "CoA", mode=None, due_at=None)])
JOINW = W([rd(1, "CoA"), rd(2, "CoB")], calib_unit_joins=b1.JN("CoA", ["CoA", "CoB"], "CoA", cyc=C) + b1.JN("CoA", ["CoA", "CoB"], "CoA", cyc=P))  # OneHR passes the PERIOD id to calib_join
POPA = [{"id": 11, "company": "CoA"}, {"id": 12, "company": "CoA"}, {"id": 13, "company": "CoB"}, {"id": 14, "company": None},
        {"id": 15, "company": "CoE"}]
CURVE = {"label": "Positive", "key": "positive", "pct": 84.0, "dist": {"UA": 5, "BE": 15, "ME": 40, "AE": 30, "OU": 10}}
COUNTS = {"UA": 1, "BE": 2, "ME": 3, "AE": 4, "OU": 0}
MV = [{"id": 11, "name": "Aa", "from": "ME", "to": "AE", "reasons": []}, {"id": 12, "name": "Bb", "from": "BE", "to": "ME", "reasons": []},
      {"id": 13, "name": "Cc", "from": "ME", "to": "AE", "reasons": []}]
# the real _pm_calib_fit_moves returns unscored as a LIST OF NAMES; its moves cover only the asked population (CoA: 11, 12)
FIT = {"moves": MV[:2], "within_after": True, "unscored": ["Dd"], "message": "msg"}
BASE = dict(ST, fitpop=POPA, fit=FIT, curve=CURVE, counts=COUNTS, overalls={"11": 3.1, "12": 2.0, "13": None})


def case(cid, guards, calls, world=None, stubs=None):
    CASES.append({"id": cid, "guards": guards, "world": world or OPENW, "stubs": dict(BASE, **(stubs or {})), "ctx": b1.ctx(None, None),
                  "calls": calls})


def call(fn, *args):
    return {"fn": fn, "args": list(args)}


def fit(cid, g, me=1, bg="BGA", co="CoA", world=None, stubs=None):
    case(cid, g, [call("_tb_round_fit", DB, U(me), bg, co)], world, stubs)


def ap(cid, g, wanted, me=3, bg="BGA", co="CoA", world=None, stubs=None):
    case(cid, g, [call("_tb_round_fit_apply", DB, U(me), bg, co, wanted)], world, stubs)


def w(i, f, t, **kw):
    return dict({"id": i, "from": f, "to": t}, **kw)


# ---- _tb_round_fit
fit("fit-ok-super", ["fit-ok"])
fit("fit-ok-bgceo", ["fit-ok", "fit-scope"], me=3)
fit("fit-no-company", ["fit-actor"], co="")
fit("fit-unknown-bg", ["fit-actor", "fit-unknown-bg"], bg="BGZ")
fit("fit-bg-empty", ["fit-actor"], bg="")
fit("fit-bg-wrong-company", ["fit-actor"], bg="BGB", co="CoA")
fit("fit-waiting-round", ["fit-actor"], world=WAITW)
fit("fit-bgceo-other-bg", ["fit-actor", "fit-scope"], me=4)
fit("fit-plain-user", ["fit-actor", "fit-scope"], me=5)
fit("fit-bg-admin-not-super", ["fit-actor", "fit-scope"], me=2)
fit("fit-bgceo-due-closed", ["fit-actor"], me=3, world=DUEW)
fit("fit-super-due-ok", ["fit-ok"], world=DUEW)
fit("fit-super-admin-mode-ok", ["fit-ok"], world=ADMINW)
fit("fit-bgceo-admin-mode", ["fit-actor"], me=3, world=ADMINW)
fit("fit-ability-off", ["fit-ability"], me=3, stubs={"ability_off": "Fit is off for your role."})
fit("fit-resolve-abort", ["fit-resolve"], stubs={"fitctx": "abort"})
fit("fit-empty-population", ["fit-pop"], stubs={"fitpop": []})
fit("fit-population-other-company-only", ["fit-pop"], stubs={"fitpop": [{"id": 15, "company": "CoE"}, {"id": 14, "company": None}]})
fit("fit-population-filtered-by-members", ["fit-pop"])
fit("fit-joined-lead-and-members", ["fit-join", "fit-pop"], world=JOINW, stubs={"fit": dict(FIT, moves=MV)})
fit("fit-joined-from-member", ["fit-join"], world=JOINW, co="CoB", stubs={"fit": dict(FIT, moves=MV)})
fit("fit-no-moves-within", ["fit-ok"], stubs={"fit": dict(FIT, moves=[])})
fit("fit-no-moves-not-within", ["fit-ok"], stubs={"fit": dict(FIT, moves=[], within_after=False)})
fit("fit-moves-not-within", ["fit-ok"], stubs={"fit": dict(FIT, within_after=False)})

# ---- _pat_fit_fingerprint (order and every field matter)
case("fp-direct", ["fp"], [call("_pat_fit_fingerprint", m) for m in
     ([], [{"id": 1, "from": "ME", "to": "AE"}], [{"id": 1, "from": "ME", "to": "AE"}, {"id": 2, "from": "BE", "to": "ME"}],
      [{"id": 2, "from": "BE", "to": "ME"}, {"id": 1, "from": "ME", "to": "AE"}], [{"id": 1, "from": "AE", "to": "ME"}],
      [{"id": 1, "from": "ME", "to": "OU"}], [{"id": 2, "from": "ME", "to": "AE"}])])


# ---- _tb_round_fit_words (pure)
def words(cid, g, counts, moves, within=True, dist=None):
    cv = dict(CURVE, dist=dist or CURVE["dist"])
    case(cid, g, [call("_tb_round_fit_words", "Alpha unit", cv, counts, {"moves": moves, "within_after": within})])


words("words-moves-within", ["w-head", "w-tail"], COUNTS, MV)
words("words-moves-not-within", ["w-tail"], COUNTS, MV, within=False)
words("words-no-moves-within", ["w-none"], COUNTS, [])
words("words-no-moves-not-within", ["w-none"], COUNTS, [], within=False)
words("words-one-person-singular", ["w-sing"], COUNTS, MV[:1])
words("words-group-sort-count-then-band", ["w-sort"], COUNTS, [w(1, "ME", "AE"), w(2, "BE", "ME"), w(3, "BE", "ME"), w(4, "UA", "BE"),
      w(5, "AE", "OU"), w(6, "ME", "AE")])
words("words-group-sort-band-tiebreak", ["w-sort"], COUNTS, [w(1, "AE", "OU"), w(2, "UA", "BE"), w(3, "ME", "AE")])
words("words-unknown-band-sorts-last", ["w-sort"], COUNTS, [w(1, "XX", "ME"), w(2, "UA", "BE")])
words("words-empty-counts", ["w-head"], {}, [])
words("words-expected-rounds", ["w-head"], {"UA": 1, "ME": 1, "AE": 1}, [], dist={"UA": 10, "BE": 15, "ME": 30, "AE": 20, "OU": 25})
HALF = {"UA": 3, "BE": 3, "ME": 2, "AE": 2}          # n = 10
words("words-expected-half-even-low-and-mid", ["w-head"], HALF, [], dist={"UA": 10, "BE": 15, "ME": 15, "AE": 30, "OU": 30})   # 2.5 -> 2, 1.5 -> 2 (JS Math.round: 3, 2)
words("words-expected-half-even-zero", ["w-head"], HALF, [], dist={"UA": 2, "BE": 3, "ME": 35, "AE": 30, "OU": 30})            # 0.5 -> 0, 3.5 -> 4 (JS: 1, 4)
words("words-missing-dist-bands", ["w-head"], COUNTS, [], dist={"ME": 100})
words("words-three-groups-and", ["w-join"], COUNTS, [w(1, "ME", "AE"), w(2, "BE", "ME"), w(3, "UA", "BE")])

# ---- _tb_round_fit_apply
GOOD = [w(11, "ME", "AE"), w(12, "BE", "ME")]
ap("ap-ok-bgceo", ["ap-ok", "ap-audit"], GOOD)
ap("ap-ok-super", ["ap-ok", "ap-admin-view"], GOOD, me=1, world=ADMINW)
ap("ap-actor-refusal", ["ap-actor"], GOOD, me=4)
ap("ap-actor-no-company", ["ap-actor"], GOOD, co="")
ap("ap-super-bgceo-mode-refused", ["ap-actor"], GOOD, me=1, world=OPENW)
ap("ap-super-due-ok", ["ap-ok"], GOOD, me=1, world=DUEW)
ap("ap-bgceo-due-refused", ["ap-actor"], GOOD, world=DUEW)
ap("ap-fit-not-ok-ability", ["ap-fit"], GOOD, stubs={"ability_off": "Fit is off for your role."})
ap("ap-fit-not-ok-pop", ["ap-fit"], GOOD, stubs={"fitpop": []})
ap("ap-stale-move-skipped", ["ap-core-stale"], [w(11, "ME", "OU"), w(12, "BE", "ME")])
ap("ap-wrong-from-skipped", ["ap-core-stale"], [w(11, "BE", "AE")])
ap("ap-id-not-in-fit-skipped", ["ap-core-stale"], [w(99, "ME", "AE")])
ap("ap-string-id-matches", ["ap-core-int"], [{"id": "11", "from": "ME", "to": "AE"}])
for cid_, mid_ in (("float-truncates", 11.7), ("spaces-trimmed", " 11 "), ("plus-sign", "+11"), ("underscore", "1_1"), ("float-string-refused", "11.0"),
                   ("true-is-one", True), ("false-is-zero", False), ("list-refused", [11]), ("none-refused", None),
                   ("c1-separator-refused", "\x1c11"), ("c1-separator-trailing-refused", "11\x1f"), ("nel-ws-accepted", "\x85 11 \x85"), ("bom-leading-refused", "\ufeff11"),
                   ("bom-trailing-refused", "11\ufeff"), ("arabic-indic-digits", "\u0661\u0661"), ("fullwidth-and-arabic-digits", "\uff11\u0661"),
                   ("unicode-digits-underscore", "\u0661_\u0661"), ("unicode-digit-sign", "-\u0661\u0661")):
    ap("ap-move-id-%s" % cid_, ["ap-core-int"], [{"id": mid_, "from": "ME", "to": "AE"}],
       stubs={"fit": dict(FIT, moves=FIT["moves"] + [w(1, "ME", "AE"), w(0, "ME", "AE")])})
# Review items 13 Dec: an id the Unicode 15 table adds is not a digit to Python 3.11 (Unicode 14); id 12 spelled in Arabic-Indic digits matches.
ap("ap-move-id-arabic-indic-12-matches", ["ap-core-int"], [{"id": "\u0661\u0662", "from": "BE", "to": "ME"}])
ap("ap-move-id-unicode15-digit-refused", ["ap-core-int"], [{"id": "\U0001e4f1\U0001e4f1", "from": "ME", "to": "AE"}, w(12, "BE", "ME")])
ap("ap-bad-id-skipped", ["ap-core-malformed"], [{"id": "x", "from": "ME", "to": "AE"}, {"from": "ME", "to": "AE"}, w(12, "BE", "ME")])
ap("ap-non-dict-move-skipped", ["ap-core-malformed"], ["junk", 5, None, w(12, "BE", "ME")])
ap("ap-axis-none-is-perf", ["ap-core-axis"], [{"id": 11, "axis": None, "from": "ME", "to": "AE"}])
ap("ap-axis-empty-is-perf", ["ap-core-axis"], [{"id": 11, "axis": "", "from": "ME", "to": "AE"}])
ap("ap-axis-pot-not-in-fit-skipped", ["ap-core-axis"], [{"id": 11, "axis": "pot", "from": "ME", "to": "AE"}])
ap("ap-duplicate-move-skipped", ["ap-core-dup"], [w(11, "ME", "AE"), w(11, "ME", "AE"), w(12, "BE", "ME")])
ap("ap-from-to-none-skip", ["ap-core-strip"], [{"id": 11, "from": None, "to": None}, {"id": 11, "from": "ME"}])
ap("ap-order-first-appearance", ["ap-core-order"], [w(12, "BE", "ME"), w(11, "ME", "AE")])
ap("ap-refused-person-others-go-on", ["ap-core-refuse"], GOOD, stubs={"apply": {"11": [False, "Locked."]}})
ap("ap-refused-reasons-dedupe", ["ap-core-why"], [w(11, "ME", "AE"), w(12, "BE", "ME"), w(13, "ME", "AE")], world=JOINW,
   stubs={"fit": dict(FIT, moves=MV), "apply": {"11": [False, "Why A"], "12": [False, "Why A"], "13": [False, "Why B"]}})
ap("ap-why-capped-at-three", ["ap-core-why"], [w(i, "ME", "AE") for i in (11, 12, 13, 16, 17)], world=JOINW,
   stubs={"fit": dict(FIT, moves=[dict(w(i, "ME", "AE")) for i in (11, 12, 13, 16, 17)]),
          "apply": {"11": [False, "A"], "12": [False, "B"], "13": [False, "C"], "16": [False, "D"], "17": [False, "E"]}})
ap("ap-resolve-abort-first-person", ["ap-core-resolve"], GOOD, stubs={"resolve_abort_at": 1})
ap("ap-resolve-abort-second-person", ["ap-core-resolve"], GOOD, stubs={"resolve_abort_at": 2})
ap("ap-uncaught-error-keeps-earlier-commits", ["ap-core-commit"], GOOD + [w(13, "ME", "AE")], world=JOINW,
   stubs={"fit": dict(FIT, moves=MV), "apply_raise": [12]})
ap("ap-uncaught-error-first-person", ["ap-core-commit"], GOOD, stubs={"apply_raise": [11]})
ap("ap-all-refused-no-audit", ["ap-audit"], GOOD, stubs={"apply": {"11": [False, "X"], "12": [False, "Y"]}})
ap("ap-single-applied-audit-singular", ["ap-audit"], [w(11, "ME", "AE")])
ap("ap-wanted-not-a-list", ["ap-core-list"], {"id": 11})
ap("ap-wanted-none", ["ap-core-list"], None)
ap("ap-wanted-empty", ["ap-core-list"], [])
ap("ap-300-cap", ["ap-core-cap"], [w(999, "ME", "AE")] * 300 + [w(11, "ME", "AE")])
ap("ap-299-before-cap-ok", ["ap-core-cap"], [w(999, "ME", "AE")] * 299 + [w(11, "ME", "AE")])
ap("ap-joined-unit", ["ap-ok"], GOOD + [w(13, "ME", "AE")], world=JOINW, stubs={"fit": dict(FIT, moves=MV)})
# core directly: the 'now' set, both axes of one person, admin_view
NOW = {"$set": [(11, "perf", "ME", "AE"), (11, "pot", "Low", "Mid"), (12, "perf", "BE", "ME")]}
case("core-both-axes-one-person", ["ap-core-axis", "ap-core-pot"], [call("_tb_fit_apply_core", DB, U(3), "BGA", NOW,
     [{"id": 11, "axis": "perf", "from": "ME", "to": "AE"}, {"id": 11, "axis": "pot", "from": "Low", "to": "Mid"}])])
case("core-empty-from-to-matches-empty", ["ap-core-strip"], [call("_tb_fit_apply_core", DB, U(3), "BGA", {"$set": [(11, "perf", "", "")]},
                                                         [{"id": 11, "from": None, "to": None}])])
case("core-pot-only", ["ap-core-pot"], [call("_tb_fit_apply_core", DB, U(3), "BGA", NOW, [{"id": 11, "axis": "pot", "from": "Low", "to": "Mid"}])])
case("core-admin-view", ["ap-admin-view"], [call("_tb_fit_apply_core", DB, U(1), "BGA", NOW, [w(11, "ME", "AE")]),
     call("_tb_fit_apply_core", DB, U(1), "BGA", NOW, [w(11, "ME", "AE")], True)])
case("core-both-axes-refused-counts-two", ["ap-core-group"], [call("_tb_fit_apply_core", DB, U(3), "BGA", NOW,
     [{"id": 11, "axis": "perf", "from": "ME", "to": "AE"}, {"id": 11, "axis": "pot", "from": "Low", "to": "Mid"}])],
     stubs={"apply": {"11": [False, "No."]}})
case("core-both-axes-resolve-abort-counts-two", ["ap-core-group", "ap-core-resolve"], [call("_tb_fit_apply_core", DB, U(3), "BGA", NOW,
     [{"id": 11, "axis": "perf", "from": "ME", "to": "AE"}, {"id": 11, "axis": "pot", "from": "Low", "to": "Mid"}])],
     stubs={"resolve_abort_at": 1})
case("core-duplicate-axis-different-target", ["ap-core-dup"], [call("_tb_fit_apply_core", DB, U(3), "BGA",
     {"$set": NOW["$set"] + [(11, "perf", "ME", "OU")]}, [w(11, "ME", "AE"), w(11, "ME", "OU")])])


# ---- routes
def rt(cid, g, route, me=1, form=None, args=None, headers=None, method="POST", world=None, stubs=None):
    case(cid, g, [{"route": route, "me": me, "method": method, "form": form or {}, "args": args or {}, "headers": headers or {}}], world, stubs)


AJ = {"X-Requested-With": "XMLHttpRequest"}
for r_, form in (("admin_tb_round_actual", {"bg": "BGA", "company": "CoA", "actual_pct": "84", "remark": "Why"}),
                 ("admin_tb_round_open", {"bg": "BGA", "company": "CoA", "mode": "bgceo", "due_on": "2026-12-17", "remark": "Why"}),
                 ("admin_tb_round_remind", {"bg": "BGA", "company": "CoA", "remark": "Why"}),
                 ("admin_tb_round_lock", {"bg": "BGA", "company": "CoA", "remark": "Why"})):
    short = r_.replace("admin_tb_round_", "")
    rt("rt-%s-nobody-redirects-login" % short, ["rt-gate"], r_, me=None, form=form)
    rt("rt-%s-not-super-403" % short, ["rt-gate"], r_, me=2, form=form)
    rt("rt-%s-bgceo-403" % short, ["rt-gate"], r_, me=3, form=form)
    rt("rt-%s-super-form-redirect" % short, ["rt-reply", "rt-form"], r_, form=form, world=WAITW)
    rt("rt-%s-super-ajax-header" % short, ["rt-reply"], r_, form=form, headers=AJ, world=WAITW)
    rt("rt-%s-header-name-lowercase" % short, ["rt-reply-header"], r_, form=form, headers={"x-requested-with": "XMLHttpRequest"}, world=WAITW)
    rt("rt-%s-header-wrong-value-is-form" % short, ["rt-reply-header"], r_, form=form, headers={"X-Requested-With": "xmlhttprequest"},
       world=WAITW)
    rt("rt-%s-ajax-field" % short, ["rt-reply"], r_, form=dict(form, ajax="1"), world=WAITW)
    rt("rt-%s-ajax-field-not-1" % short, ["rt-reply"], r_, form=dict(form, ajax="0"), world=WAITW)
    rt("rt-%s-business_group-alias" % short, ["rt-form"], r_, form={k: v for k, v in dict(form, business_group="BGA").items() if k != "bg"},
       headers=AJ, world=WAITW)
    rt("rt-%s-blank-bg-beats-alias" % short, ["rt-form"], r_, form=dict(form, bg="  ", business_group="BGA"), headers=AJ, world=WAITW)
    rt("rt-%s-fields-stripped" % short, ["rt-form"], r_, form=dict(form, bg=" BGA ", company=" CoA "), headers=AJ, world=WAITW)
    rt("rt-%s-fields-py-strip-c1-nel" % short, ["rt-form"], r_, form=dict(form, bg="\x1c BGA\x85", company="\x85CoA\x1f"), headers=AJ, world=WAITW)
    rt("rt-%s-bom-not-stripped" % short, ["rt-form"], r_, form=dict(form, bg="\ufeffBGA", company="CoA"), headers=AJ, world=WAITW)
    rt("rt-%s-refusal-400-json" % short, ["rt-reply"], r_, form=dict(form, company=""), headers=AJ, world=WAITW)
    rt("rt-%s-refusal-flash-redirect-keeps-bg" % short, ["rt-reply", "rt-redirect"], r_, form=dict(form, company=""), world=WAITW)
    rt("rt-%s-unknown-bg" % short, ["rt-unknown-bg"], r_, form=dict(form, bg="BGZ"), headers=AJ, world=WAITW)
    rt("rt-%s-empty-bg-redirect" % short, ["rt-redirect"], r_, form=dict(form, bg="", company=""), world=WAITW)
rt("rt-actual-form-remark", ["rt-remark"], "admin_tb_round_actual", form={"bg": "BGA", "company": "CoA", "actual_pct": "84", "remark": "formed"},
   headers=AJ, world=WAITW)
rt("rt-actual-pct-missing", ["rt-actual"], "admin_tb_round_actual", form={"bg": "BGA", "company": "CoA", "remark": "Why"}, headers=AJ, world=WAITW)
rt("rt-open-mode-stripped", ["rt-open"], "admin_tb_round_open", form={"bg": "BGA", "company": "CoA", "mode": " admin ", "remark": "Why"},
   headers=AJ, world=WAITW)
rt("rt-open-no-due-date", ["rt-open"], "admin_tb_round_open", form={"bg": "BGA", "company": "CoA", "mode": "bgceo", "remark": "Why"},
   headers=AJ, world=WAITW)
rt("rt-open-ok-kicks-outbox", ["rt-kick"], "admin_tb_round_open",
   form={"bg": "BGA", "company": "CoA", "mode": "bgceo", "due_on": "2026-12-17", "remark": "Why"}, headers=AJ, world=WAITW)
rt("rt-open-failed-no-kick", ["rt-kick"], "admin_tb_round_open", form={"bg": "BGA", "company": "CoA", "mode": "bgceo", "due_on": "2026-12-17"},
   headers=AJ, world=WAITW)
rt("rt-remind-ok-kicks-outbox", ["rt-kick"], "admin_tb_round_remind", form={"bg": "BGA", "company": "CoA", "remark": "Why"}, headers=AJ)
rt("rt-remind-failed-no-kick", ["rt-kick"], "admin_tb_round_remind", form={"bg": "BGA", "company": "CoA", "remark": "Why"}, headers=AJ,
   world=WAITW)

LOCKW = W([R(1, "CoA", actual=None, forecast_pct=None, curve_before=None, mode=None, due_at=None)], talent_box_bu_locks=b1.BL("CoA"))
LOCKW2 = W([rd(1, "CoA", mode=None, due_at=None)], talent_box_bu_locks=b1.BL("CoA"))
rt("rt-actual-ok-form-remark", ["rt-remark", "rt-reply"], "admin_tb_round_actual",
   form={"bg": "BGA", "company": "CoA", "actual_pct": "84", "remark": "formed"}, headers=AJ, world=LOCKW)
rt("rt-actual-ok-box-remark", ["rt-remark"], "admin_tb_round_actual",
   form={"bg": "BGA", "company": "CoA", "actual_pct": "84", "remark": "formed"}, headers=AJ, world=LOCKW, stubs={"super_remark": "From box"})
rt("rt-open-ok-new-round", ["rt-kick", "rt-reply", "rt-remark"], "admin_tb_round_open",
   form={"bg": "BGA", "company": "CoA", "mode": "bgceo", "due_on": "2026-12-17", "remark": "formed"}, headers=AJ, world=LOCKW2)
rt("rt-open-ok-box-remark", ["rt-remark"], "admin_tb_round_open",
   form={"bg": "BGA", "company": "CoA", "mode": "bgceo", "due_on": "2026-12-17", "remark": "formed"}, headers=AJ, world=LOCKW2, stubs={"super_remark": "From box"})
LF = {"bg": "BGA", "company": "CoA", "offratio_ack": "yes"}
rt("lock-for-nobody", ["lf-gate"], "admin_tb_lock_for_bgceo", me=None, form=LF)
rt("lock-for-not-super", ["lf-gate"], "admin_tb_lock_for_bgceo", me=3, form=LF)
rt("lock-for-ok-form", ["lf-reply", "lf-redirect", "lf-ack"], "admin_tb_lock_for_bgceo", form=LF)
rt("lock-for-ok-ajax", ["lf-reply", "lf-ack"], "admin_tb_lock_for_bgceo", form=LF, headers=AJ)
rt("lock-for-ajax-field", ["lf-reply"], "admin_tb_lock_for_bgceo", form=dict(LF, ajax="1"))
rt("lock-for-refused-form", ["lf-reply", "lf-redirect"], "admin_tb_lock_for_bgceo", form=LF, stubs={"lock_for": [False, "Not yet."]})
rt("lock-for-refused-ajax", ["lf-reply"], "admin_tb_lock_for_bgceo", form=LF, headers=AJ, stubs={"lock_for": [False, "Not yet."]})
rt("lock-for-ack-absent-and-stripped", ["lf-ack"], "admin_tb_lock_for_bgceo", form={"bg": " BGA ", "company": " CoA "})
rt("lock-for-blank-bg-beats-alias", ["rt-form"], "admin_tb_lock_for_bgceo", form={"bg": "  ", "business_group": "BGA", "company": "CoA"})
rt("lock-for-business_group-alias", ["rt-form"], "admin_tb_lock_for_bgceo", form={"business_group": "BGA", "company": "CoA"})

SG = {"bg": "BGA", "company": "CoA"}
MJ = json.dumps([w(11, "ME", "AE"), w(12, "BE", "ME")])
rt("suggest-nobody", ["rt-login"], "tb_round_suggest", me=None, form=SG)
rt("apply-nobody", ["rt-login"], "tb_round_apply", me=None, form=SG)
rt("suggest-get-bgceo-own-bg", ["sg-bg"], "tb_round_suggest", me=3, method="GET", args={"company": "CoA"})
rt("suggest-post-bgceo-form-bg", ["sg-bg"], "tb_round_suggest", me=3, form=SG)
rt("suggest-get-args-bg", ["sg-bg"], "tb_round_suggest", me=3, method="GET", args={"bg": "BGA", "company": "CoA"})
rt("suggest-business_group-alias", ["sg-bg"], "tb_round_suggest", me=3, form={"business_group": "BGA", "company": "CoA"})
rt("suggest-strips-c1-nel", ["sg-strip"], "tb_round_suggest", me=3, form={"bg": "\x1c BGA\x85", "company": "\x85CoA\x1f"})
rt("suggest-bom-not-stripped", ["sg-strip"], "tb_round_suggest", me=3, form={"bg": "BGA", "company": "\ufeffCoA"})
rt("suggest-super-no-bg", ["sg-super"], "tb_round_suggest", me=1, form={"company": "CoA"})
rt("suggest-super-bg", ["sg-super"], "tb_round_suggest", me=1, form=SG)
rt("suggest-admin-bgceo-no-bg", ["sg-super"], "tb_round_suggest", me=6, form={"company": "CoA"})
rt("suggest-bgceo-business_group-alias", ["sg-bg"], "tb_round_suggest", me=4, form={"business_group": "BGA", "company": "CoA"})
rt("suggest-no-company-stripped", ["sg-strip"], "tb_round_suggest", me=3, form={"bg": "BGA", "company": "  "})
rt("apply-admin-bgceo-no-bg", ["ap-bg"], "tb_round_apply", me=6, form={"company": "CoA", "moves": MJ})
rt("apply-bgceo-business_group-alias", ["ap-bg"], "tb_round_apply", me=4, form={"business_group": "BGA", "company": "CoA", "moves": MJ})
rt("apply-bg-company-stripped", ["ap-route"], "tb_round_apply", me=3, form={"bg": " BGA ", "company": " CoA ", "moves": MJ})
rt("suggest-plain-user-no-bg", ["sg-bg"], "tb_round_suggest", me=5, form={"company": "CoA"})
rt("suggest-bg-stripped", ["sg-strip"], "tb_round_suggest", me=3, form={"bg": " BGA ", "company": " CoA "})
rt("suggest-refused-400", ["sg-status"], "tb_round_suggest", me=3, form=SG, stubs={"ability_off": "Off."})
rt("suggest-get-ignores-form", ["sg-bg"], "tb_round_suggest", me=3, method="GET", form={"bg": "BGB", "company": "CoB"}, args={"company": "CoA"})
rt("suggest-post-form-and-args-merge", ["sg-bg"], "tb_round_suggest", me=3, form={"company": "CoA"}, args={"bg": "BGA"})
rt("suggest-args-win-over-form", ["sg-bg"], "tb_round_suggest", me=3, form={"bg": "BGB", "company": "CoA"}, args={"bg": "BGA"})
rt("apply-ok", ["ap-route"], "tb_round_apply", me=3, form=dict(SG, moves=MJ))
rt("apply-bg-company-py-strip-c1-nel", ["ap-route"], "tb_round_apply", me=3, form={"bg": "\x1c BGA\x85", "company": "\x85CoA\x1f", "moves": MJ})
rt("apply-bg-bom-not-stripped", ["ap-route"], "tb_round_apply", me=3, form={"bg": "\ufeffBGA", "company": "CoA", "moves": MJ})
rt("apply-company-bom-not-stripped", ["ap-route"], "tb_round_apply", me=3, form={"bg": "BGA", "company": "CoA\ufeff", "moves": MJ})
rt("apply-moves-nan-id-skipped", ["ap-json-nan"], "tb_round_apply", me=3, form=dict(SG, moves='[{"id": NaN, "from": "ME", "to": "AE"}]'))
rt("apply-moves-infinity-id-overflow", ["ap-json-nan"], "tb_round_apply", me=3, form=dict(SG, moves='[{"id": Infinity, "from": "ME", "to": "AE"}]'))
rt("apply-moves-neg-infinity-id-overflow", ["ap-json-nan"], "tb_round_apply", me=3, form=dict(SG, moves='[{"id": -Infinity, "from": "ME", "to": "AE"}]'))
rt("apply-moves-1e400-id-overflow", ["ap-json-nan"], "tb_round_apply", me=3, form=dict(SG, moves='[{"id": 1e400, "from": "ME", "to": "AE"}]'))
rt("apply-moves-nan-key-refused", ["ap-bad-json"], "tb_round_apply", me=3, form=dict(SG, moves='{NaN: 1}'))
rt("apply-moves-nan-in-string-untouched", ["ap-json-nan"], "tb_round_apply", me=3, form=dict(SG, moves='[{"id": 11, "from": "NaN", "to": "AE"}]'))
rt("apply-moves-bare-nan-top-level", ["ap-json-nan"], "tb_round_apply", me=3, form=dict(SG, moves='NaN'))
rt("apply-moves-quote-then-nan-in-string", ["ap-json-nan"], "tb_round_apply", me=3, form=dict(SG, moves='[{"id": 11, "from": "a\\"NaN", "to": "AE"}]'))
rt("apply-moves-400-digit-int-skipped", ["ap-json-nan"], "tb_round_apply", me=3, form=dict(SG, moves='[{"id": 1' + "0" * 400 + ', "from": "ME", "to": "AE"}]'))
rt("apply-moves-4301-digit-int-refused", ["ap-bad-json"], "tb_round_apply", me=3, form=dict(SG, moves='[{"id": 1' + "0" * 4300 + ', "from": "ME", "to": "AE"}]'))
rt("apply-bad-json", ["ap-bad-json"], "tb_round_apply", me=3, form=dict(SG, moves="{not json"))
rt("apply-blank-moves", ["ap-blank"], "tb_round_apply", me=3, form=dict(SG, moves=""))
rt("apply-no-moves-field", ["ap-blank"], "tb_round_apply", me=3, form=SG)
rt("apply-moves-whitespace", ["ap-blank"], "tb_round_apply", me=3, form=dict(SG, moves="   "))
rt("apply-refused-400", ["ap-status"], "tb_round_apply", me=4, form=dict(SG, moves=MJ))
rt("apply-bg-default-bgceo", ["ap-bg"], "tb_round_apply", me=3, form={"company": "CoA", "moves": MJ})
rt("apply-super-no-bg", ["ap-bg"], "tb_round_apply", me=1, form={"company": "CoA", "moves": MJ})
rt("apply-super-admin-mode", ["ap-bg"], "tb_round_apply", me=1, form=dict(SG, moves=MJ), world=ADMINW)
rt("apply-business_group-alias", ["ap-bg"], "tb_round_apply", me=3, form={"business_group": "BGA", "company": "CoA", "moves": MJ})
rt("apply-bad-json-before-actor", ["ap-bad-json"], "tb_round_apply", me=4, form=dict(SG, moves="{"))
rt("apply-json-object-not-list", ["ap-core-list"], "tb_round_apply", me=3, form=dict(SG, moves='{"id": 11}'))

# ---- note dismiss + _tb_r1_note
def FD(**kw):
    return dict({"period_id": P, "business_group": "BGA", "company": "CoA", "done_by": 3, "applied": 3, "skipped": 0, "auto": 1}, **kw)


DM = {"bg": "BGA", "company": "CoA"}
FW = lambda *rows: W([], tb_r1_fit_done=list(rows))  # noqa: E731
rt("dismiss-nobody", ["nd-login"], "tb_r1_note_dismiss", me=None, form=DM)
rt("dismiss-blank-bgceo-seat-403", ["nd-403"], "tb_r1_note_dismiss", me=7, form={"company": "CoA"}, world=FW(FD()))
rt("dismiss-not-bgceo-403", ["nd-403"], "tb_r1_note_dismiss", me=4, form=DM, world=FW(FD()))
rt("dismiss-super-not-bgceo-403", ["nd-403"], "tb_r1_note_dismiss", me=1, form=DM, world=FW(FD()))
rt("dismiss-no-bg-403", ["nd-403"], "tb_r1_note_dismiss", me=3, form={"company": "CoA"}, world=FW(FD()))
rt("dismiss-no-company-400", ["nd-400"], "tb_r1_note_dismiss", me=3, form={"bg": "BGA"}, world=FW(FD()))
rt("dismiss-no-period-400", ["nd-400"], "tb_r1_note_dismiss", me=3, form=DM, world=FW(FD()), stubs={"no_period": True})
rt("dismiss-ok", ["nd-ok"], "tb_r1_note_dismiss", me=3, form=DM, world=FW(FD()))
rt("dismiss-strips-c1-nel", ["nd-form"], "tb_r1_note_dismiss", me=3, form={"bg": "\x1c BGA\x85", "company": "\x85CoA\x1f"}, world=FW(FD()))
rt("dismiss-bom-not-stripped", ["nd-form"], "tb_r1_note_dismiss", me=3, form={"bg": "BGA", "company": "\ufeffCoA"}, world=FW(FD()))
rt("dismiss-business_group-alias-stripped", ["nd-form"], "tb_r1_note_dismiss", me=3, form={"business_group": " BGA ", "company": " CoA "},
   world=FW(FD()))
rt("dismiss-skips-manual-row", ["nd-where"], "tb_r1_note_dismiss", me=3, form=DM, world=FW(FD(auto=0)))
rt("dismiss-skips-reverted-row", ["nd-where"], "tb_r1_note_dismiss", me=3, form=DM, world=FW(FD(reverted_at="2026-12-01 00:00:00")))
rt("dismiss-only-that-unit", ["nd-where"], "tb_r1_note_dismiss", me=3, form=DM, world=FW(FD(), FD(company="CoB"), FD(business_group="BGB")))
rt("dismiss-other-period-untouched", ["nd-where"], "tb_r1_note_dismiss", me=3, form=DM, world=FW(FD(), FD(period_id=P + 1)))


def note(cid, g, rows, unit="CoA", bg="BGA", world=None):
    case(cid, g, [call("_tb_r1_note", DB, {"$ctx": 0}, bg, unit)], dict(world or W([]), tb_r1_fit_done=rows))


note("note-live", ["n-ok"], [FD()])
note("note-singular", ["n-sing"], [FD(applied=1)])
note("note-no-unit", ["n-unit"], [FD(company="")], unit="")
note("note-none-unit", ["n-unit"], [FD()], unit=None)
note("note-no-row", ["n-row"], [])
note("note-dismissed", ["n-dismissed"], [FD(note_dismissed_at="2026-12-02 01:00:00")])
note("note-zero-applied", ["n-applied"], [FD(applied=0)])
note("note-null-applied", ["n-applied"], [FD(applied=None)])
note("note-not-auto", ["n-auto"], [FD(auto=0)])
note("note-reverted", ["n-reverted"], [FD(reverted_at="2026-12-01 00:00:00")])
note("note-other-bg", ["n-bg"], [FD(business_group="BGB")], bg="BGA")
note("note-joined-member-uses-lead", ["n-key"], [FD(applied=2, company="CoA")], unit="CoB", world=JOINW)
note("note-joined-lead-label", ["n-key"], [FD(applied=2)], unit="CoA", world=JOINW)
note("note-unknown-bg", ["n-bg"], [FD(business_group="BGZ")], bg="BGZ")


if __name__ == "__main__":
    ids = [c["id"] for c in CASES]
    assert len(ids) == len(set(ids)), [i for i in ids if ids.count(i) > 1]
    for c in CASES:
        assert c["guards"], c["id"]
    with open(os.path.join(HERE, "cases-yearend-3b3.json"), "w") as f:
        json.dump({"comment": "Generated by cases_yearend_3b3.py; synthetic worlds only.", "cases": CASES}, f, indent=1)
        f.write("\n")
    print("wrote %d cases" % len(CASES))
