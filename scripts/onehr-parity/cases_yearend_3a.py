"""Writes cases-yearend-3a.json: synthetic worlds for yearend_3a.py (the Talent Box limits SETTINGS: parse, rules, scopes, the
allowance), each tagged with the guard it pins. Run once after an edit. Synthetic names only."""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
CASES = []

DEF = [[1, 29, 1], [30, 49, 2], [50, None, 3]]
DEFJ = json.dumps(DEF)
TICKS = {"pip": True, "core": True, "star": True, "super": True}
CURVES = ("negative", "normal", "positive")
FOLLOW = [{"bg": "BGA", "units": [{"key": "CoA"}, {"key": "CoB"}]}, {"bg": "BGB", "units": []}]
SH = {"pip": "25", "core": "50", "star": "20", "super": "5"}


def call(fn, *args, **kw):
    return {"fn": fn, "args": list(args), "kw": kw}


def case(cid, guards, calls, world=None, stubs=None):
    CASES.append({"id": cid, "guards": guards, "world": world or {}, "stubs": stubs or {}, "calls": calls})


def one(cid, guards, fn, *args, world=None, stubs=None, **kw):
    case(cid, guards, [call(fn, *args, **kw)], world, stubs)


def S(**kv):
    return {"app_settings": [{"key": k, "value": v if isinstance(v, str) else json.dumps(v)} for k, v in kv.items()]}


def curve_form(**over):
    f = {"tb_%s_%s" % (c, k): v for c in CURVES for k, v in SH.items()}
    f.update(over)
    return f


def okform(**over):
    f = curve_form()
    f.update({"tb_ratio_on": "1", "tb_tick_pip": "1", "tb_tick_core": "1", "tb_rules": DEFJ})
    f.update(over)
    return {k: v for k, v in f.items() if v is not None}


def parse(cid, guards, form, kind="bg", follow=FOLLOW):
    one(cid, guards, "_tb_limits_parse", {"$form": form}, follow, kind=kind)


# ---- _tb_limit_figure
for cid, g, raw, kw in (
        ("fig-ok", ["fig-ok"], "12.5", {}), ("fig-int", ["fig-ok"], "100", {}), ("fig-over", ["fig-upper"], "100.01", {}),
        ("fig-over-int", ["fig-upper"], "101", {}), ("fig-blank", ["fig-blank"], "", {}), ("fig-none", ["fig-blank"], None, {}),
        ("fig-text", ["fig-number"], "abc", {}), ("fig-nan", ["fig-finite"], "NaN", {}), ("fig-inf", ["fig-finite"], "Infinity", {}),
        ("fig-zero", ["fig-zero"], "0", {}), ("fig-zero-ok", ["fig-zero-ok"], "0", {"zero_ok": True}),
        ("fig-neg", ["fig-neg"], "-1", {}), ("fig-neg-zero-ok", ["fig-neg"], "-0.5", {"zero_ok": True}),
        ("fig-3dec", ["fig-decimals"], "1.234", {}), ("fig-2dec", ["fig-decimals"], "1.25", {}),
        ("fig-space", ["fig-ok"], "  7  ", {}), ("fig-comma", ["fig-comma"], "1,0.5", {}),
        ("fig-tiny", ["fig-decimals", "fig-zero"], "0.001", {}), ("fig-small-ok", ["fig-zero"], "0.01", {})):
    one(cid, g, "_tb_limit_figure", raw, "Normal: the Star share", **kw)

# ---- the three small pct readers
for cid, g, fn, v in (
        ("pa-ok", ["pa-range"], "_tb_allow_pct_ok", "5"), ("pa-max", ["pa-range"], "_tb_allow_pct_ok", 50),
        ("pa-over", ["pa-range"], "_tb_allow_pct_ok", 50.1), ("pa-zero", ["pa-range"], "_tb_allow_pct_ok", 0),
        ("pa-neg", ["pa-range"], "_tb_allow_pct_ok", -1), ("pa-bool", ["pa-bool"], "_tb_allow_pct_ok", True),
        ("pa-2dec", ["pa-decimals"], "_tb_allow_pct_ok", 5.55), ("pa-1dec", ["pa-decimals"], "_tb_allow_pct_ok", 5.5),
        ("pa-text", ["pa-number"], "_tb_allow_pct_ok", "x"), ("pa-none", ["pa-number"], "_tb_allow_pct_ok", None),
        ("pr-zero", ["pr-range"], "_tb_ratio_pct_ok", 0), ("pr-max", ["pr-range"], "_tb_ratio_pct_ok", 100),
        ("pr-over", ["pr-range"], "_tb_ratio_pct_ok", 100.5), ("pr-3dec", ["pr-decimals"], "_tb_ratio_pct_ok", 12.345),
        ("pr-2dec", ["pr-decimals"], "_tb_ratio_pct_ok", "12.35"), ("pr-text", ["pr-number"], "_tb_ratio_pct_ok", "x"), ("pr-none", ["pr-number"], "_tb_ratio_pct_ok", None),
        ("pr-bool", ["pr-bool-quirk"], "_tb_ratio_pct_ok", True),
        ("pp-ok", ["pp-range"], "_tb_pct_ok", 12.5), ("pp-zero", ["pp-range"], "_tb_pct_ok", 0), ("pp-over", ["pp-range"], "_tb_pct_ok", 101)):
    one(cid, g, fn, v)

# ---- _tb_allow_of
one("ao-number", ["ao-number"], "_tb_allow_of", 7.5)
one("ao-none", ["ao-default"], "_tb_allow_of", None)
one("ao-bad", ["ao-default"], "_tb_allow_of", 77)
one("ao-dict", ["ao-dict"], "_tb_allow_of", {"pip": 1, "core": 2.5, "star": "x", "super": 60})
one("ao-dict-empty", ["ao-dict"], "_tb_allow_of", {})

# ---- _tb_rules_norm
for cid, g, raw in (
        ("rn-json", ["rn-json"], DEFJ), ("rn-bad-json", ["rn-json-bad"], "[[1,"), ("rn-not-list", ["rn-shape"], {"a": 1}),
        ("rn-empty", ["rn-empty"], []), ("rn-empty-str", ["rn-empty"], ""), ("rn-short-row", ["rn-row-len"], [[1, 2]]),
        ("rn-row-str", ["rn-row-type"], ["abc"]), ("rn-row-int", ["rn-row-type"], [5]), ("rn-null-first", ["rn-null-pos"], [[None, 5, 1]]),
        ("rn-null-last", ["rn-null-pos"], [[1, 5, None]]), ("rn-null-open", ["rn-null-open"], [[1, None, 1]]),
        ("rn-bool", ["rn-bool"], [[True, 5, 1]]), ("rn-str-num", ["rn-str"], [[" 1 ", "29", "2"]]),
        ("rn-str-bad", ["rn-str-digits"], [["a", 5, 1]]), ("rn-str-neg", ["rn-str-digits"], [["-1", 5, 1]]),
        ("rn-str-6", ["rn-str-width"], [["123456", None, 1]]), ("rn-str-7", ["rn-str-width"], [["1234567", None, 1]]),
        ("rn-float-int", ["rn-float"], [[1.0, 5.0, 2.0]]), ("rn-float-frac", ["rn-float"], [[1.5, 5, 1]]),
        ("rn-dict-cell", ["rn-cell-type"], [[{}, 5, 1]]), ("rn-neg-int", ["rn-int"], [[-3, 5, 1]]),
        ("rn-none-raw", ["rn-shape"], None), ("rn-number-raw", ["rn-shape"], 5)):
    one(cid, g, "_tb_rules_norm", raw)

# ---- _tb_rules_problem (every message and the exact boundaries)
chain = lambda n: [[i, i, 1] for i in range(1, n)] + [[n, None, 1]]
for cid, g, rules in (
        ("rp-default", ["rp-ok"], DEF), ("rp-open-one", ["rp-ok"], [[1, None, 1]]), ("rp-empty", ["rp-empty"], []),
        ("rp-rows-20", ["rp-rows"], chain(20)), ("rp-rows-21", ["rp-rows"], chain(21)),
        ("rp-allow-0", ["rp-allow-min"], [[1, None, 0]]), ("rp-allow-999", ["rp-allow-max"], [[1, None, 999]]),
        ("rp-allow-1000", ["rp-allow-max"], [[1, None, 1000]]),
        ("rp-open-mid", ["rp-open-mid"], [[1, None, 1], [2, None, 1]]),
        ("rp-end-before", ["rp-end-before"], [[1, 5, 1], [7, 6, 1], [7, None, 1]]),
        ("rp-size-over", ["rp-size"], [[1, 100000, 1], [100001, None, 1]]),
        ("rp-size-edge", ["rp-size"], [[1, 99998, 1], [99999, None, 1]]),
        ("rp-size-edge-hi", ["rp-size"], [[1, 99999, 1], [100000, None, 1]]),
        ("rp-size-open-lo", ["rp-size"], [[100000, None, 1]]),
        ("rp-first-2", ["rp-first"], [[2, None, 1]]), ("rp-first-0", ["rp-first-zero"], [[0, None, 1]]),
        ("rp-gap-range", ["rp-gap"], [[1, 5, 1], [8, None, 1]]), ("rp-gap-one", ["rp-gap"], [[1, 5, 1], [7, None, 1]]),
        ("rp-overlap-one", ["rp-overlap"], [[1, 5, 1], [5, None, 1]]),
        ("rp-overlap-range", ["rp-overlap"], [[1, 5, 1], [3, None, 1]]),
        ("rp-last-bounded", ["rp-last"], [[1, 5, 1]]), ("rp-last-bounded-2", ["rp-last"], [[1, 5, 1], [6, 9, 2]]),
        ("rp-adjacent", ["rp-ok"], [[1, 5, 1], [6, 9, 2], [10, None, 3]])):
    one(cid, g, "_tb_rules_problem", rules)

# ---- tb_rules_allow / tb_rules_words / talent_move_allowance / get_talent_move_cap / _tb_rules_from_pct
for h in (-1, 0, 1, 29, 30, 49, 50, 1000):
    one("ra-%d" % h, ["ra-bounds"] if h in (1, 29, 30, 49, 50) else ["ra-nobody"] if h <= 0 else ["ra-bounds"], "tb_rules_allow", DEF, h)
one("ra-empty-rules", ["ra-fallback"], "tb_rules_allow", [], 5)
one("ra-beyond", ["ra-fallback"], "tb_rules_allow", [[1, 5, 2]], 9)
one("ra-gap-fallback", ["ra-fallback"], "tb_rules_allow", [[1, 5, 2], [8, None, 3]], 6)
one("rw-default", ["rw-words"], "tb_rules_words", DEF)
one("rw-bounded", ["rw-words"], "tb_rules_words", [[1, 5, 2]])
for cid, g, h, p in (
        ("tma-0", ["tma-nobody"], 0, 10), ("tma-neg", ["tma-nobody"], -3, 10), ("tma-1", ["tma-floor"], 1, 10),
        ("tma-half", ["tma-half-up"], 5, 10), ("tma-15", ["tma-half-up"], 15, 10), ("tma-25", ["tma-half-up"], 25, 10),
        ("tma-14", ["tma-half-up"], 14, 10), ("tma-100", ["tma-plain"], 100, 5.0), ("tma-pct-none", ["tma-pct-none"], 10, None),
        ("tma-pct-0", ["tma-floor"], 10, 0), ("tma-30", ["tma-half-up"], 30, 5), ("tma-50", ["tma-half-up"], 50, 5),
        ("tma-float", ["tma-round9"], 3, 33.3), ("tma-float-edge", ["tma-round9"], 375, 9.2), ("tma-198", ["tma-plain"], 198, 50), ("tma-ten-pct-35", ["tma-half-up"], 35, 10)):
    one(cid, g, "talent_move_allowance", h, p)
one("tmc-cap", ["tmc-retired"], "get_talent_move_cap")
for cid, p in (("rfp-1000", 1000), ("rfp-tiny", 0.00150002), ("rfp-5", 5.0), ("rfp-10", 10), ("rfp-0", 0), ("rfp-50", 50), ("rfp-100", 100), ("rfp-1", 1)):
    one(cid, (["rfp-cap", "rfp-steps"] if p not in (0,) else ["rfp-max-size"]) + (["rfp-max-size"] if p == 0.00150002 else []) + (["rfp-cap"] if p == 1000 else []), "_tb_rules_from_pct", p)

# ---- _tb_scope_norm
SC = {"on": True, "ticks": {"pip": True, "core": False, "star": True}, "allow_pct": 5.0}
for cid, g, raw in (
        ("sn-pct", ["sn-pct-rules"], SC), ("sn-pct-10", ["sn-pct-rules"], dict(SC, allow_pct=10)),
        ("sn-rules", ["sn-rules"], dict(SC, allow_rules=[[1, 9, 1], [10, None, 2]])),
        ("sn-rules-bad", ["sn-rules-bad"], dict(SC, allow_rules=[[1, 9, 1]])),
        ("sn-rules-unreadable", ["sn-rules-bad"], dict(SC, allow_rules="x")),
        ("sn-json", ["sn-json"], json.dumps(SC)), ("sn-bad-json", ["sn-json-bad"], "{nope"),
        ("sn-not-dict", ["sn-shape"], [1]), ("sn-no-ticks", ["sn-ticks-dict"], {"on": True}),
        ("sn-ticks-list", ["sn-ticks-dict"], {"on": True, "ticks": []}),
        ("sn-on-int", ["sn-on-bool"], {"on": 1, "ticks": {}}), ("sn-on-off", ["sn-on-bool"], {"on": False, "ticks": {"pip": True}}),
        ("sn-tick-str", ["sn-tick-true"], {"on": True, "ticks": {"pip": "1", "core": True}}),
        ("sn-allow-dict", ["sn-allow"], {"on": True, "ticks": {}, "allow_pct": {"pip": 1, "core": 2, "star": 3, "super": 4}}),
        ("sn-allow-none", ["sn-allow"], {"on": True, "ticks": {}})):
    one(cid, g, "_tb_scope_norm", raw)

# ---- _tb_ratio_scopes (the one batched read) and tb_ratio_settings_for / get_tb_limits
GRP = {"ticks": {"pip": True, "core": False, "star": True, "super": True}, "allow_rules": [[1, 19, 1], [20, None, 2]],
       "pct": {"normal": {"pip": 10, "core": 60, "star": 20, "super": 10}, "negative": {"pip": 101, "core": 1.234}}}
OWN = {"on": True, "ticks": {"pip": True, "core": True, "star": False, "super": False}, "allow_rules": [[1, None, 5]]}
OFFOWN = {"on": False, "ticks": {"pip": True}, "allow_rules": [[1, None, 1]]}
OLDPCT = {"on": True, "ticks": {"core": True}, "allow_pct": 10}
for cid, g, w, kind in (
        ("sc-empty", ["sc-default"], {}, "bg"), ("sc-master-off", ["sc-master"], S(tb_ratio_on="0"), "bg"),
        ("sc-master-odd", ["sc-master"], S(tb_ratio_on="yes"), "bg"),
        ("sc-master-on-only", ["sc-stored"], S(tb_ratio_on="1"), "bg"),
        ("sc-group-only", ["sc-stored"], S(tb_ratio=GRP), "bg"),
        ("sc-group-bad-json", ["sc-group-json"], S(tb_ratio="{x"), "bg"),
        ("sc-group-list", ["sc-group-json"], S(tb_ratio="[1]"), "bg"),
        ("sc-group-rules-bad", ["sc-group-rules"], S(tb_ratio=dict(GRP, allow_rules=[[2, None, 1]])), "bg"),
        ("sc-group-allow-pct", ["sc-group-allow"], S(tb_ratio=dict(GRP, allow_rules=None, allow_pct=10)), "bg"),
        ("sc-group-ticks-bad", ["sc-group-ticks"], S(tb_ratio={"ticks": "x"}), "bg"),
        ("sc-scopes", ["sc-scopes"], S(**{"tb_ratio_scope:BGA": OWN, "tb_ratio_scope:BGA|CoA": OFFOWN, "tb_ratio_scope:BGB": OLDPCT}), "bg"),
        ("sc-scope-unreadable", ["sc-scope-skip"], S(**{"tb_ratio_scope:BGA": "{x", "tb_ratio_scope:BGB": {"on": 1}}), "bg"),
        ("sc-scope-empty-bg", ["sc-scope-bg"], S(**{"tb_ratio_scope:": OWN, "tb_ratio_scope:|CoA": OWN}), "bg"),
        ("sc-gradeh", ["sc-kind"], S(tbh_ratio_on="0", tbh_ratio=GRP, **{"tbh_ratio_scope:BGA": OWN, "tbh_ratio_scope:BGA|CoA": OFFOWN}), "gradeh"),
        ("sc-gradeh-ignores-bg", ["sc-kind"], S(tb_ratio_on="0", tb_ratio=GRP, **{"tb_ratio_scope:BGA": OWN}), "gradeh"),
        ("sc-bg-ignores-gradeh", ["sc-kind"], S(tbh_ratio_on="0", tbh_ratio=GRP, **{"tbh_ratio_scope:BGA": OWN}), "bg"),
        ("sc-gradeh-and-bg", ["sc-kind"], S(tb_ratio=GRP, tbh_ratio={"ticks": {"pip": True}}, **{"tb_ratio_scope:BGA": OWN}), "gradeh")):
    one(cid, g, "_tb_ratio_scopes", {"$db": 0}, world=w, kind=kind)

W = S(tb_ratio_on="1", tb_ratio=GRP, **{"tb_ratio_scope:BGA": OWN, "tb_ratio_scope:BGA|CoA": OFFOWN, "tb_ratio_scope:BGB": OLDPCT})
NAMES = {"bg_names": {"BGA": "Group A"}, "co_names": {"BGA|CoB": "Company B"}}
for cid, g, args, w, st in (
        ("rs-default", ["rs-default"], ("", ""), {}, {}), ("rs-default-bg", ["rs-default"], ("BGA", "CoA"), {}, {}),
        ("rs-default-none", ["rs-default"], (None, None), {}, {}),
        ("rs-group", ["rs-group"], ("", ""), W, {}), ("rs-group-bg-unknown", ["rs-group"], ("BGZ", ""), W, {}),
        ("rs-group-unit-no-bg", ["rs-group"], ("", "CoA"), W, {}),
        ("rs-bg-own", ["rs-bg-own"], ("BGA", ""), W, {}), ("rs-unit-own", ["rs-unit-own"], ("BGA", "CoA"), W, {}),
        ("rs-unit-follows-bg", ["rs-unit-bg"], ("BGA", "CoB"), W, NAMES), ("rs-unit-follows-bg-plain", ["rs-unit-bg"], ("BGA", "CoB"), W, {}),
        ("rs-bg-old-pct", ["rs-old-pct"], ("BGB", ""), W, {}), ("rs-unit-unlisted-bg", ["rs-unit-bg"], ("BGB", "CoX"), W, {}),
        ("rs-unit-own-off", ["rs-own-off"], ("BGA", "CoA"), W, {}),
        ("rs-master-off", ["rs-master"], ("BGA", ""), dict(W, app_settings=W["app_settings"] + [{"key": "tb_ratio_on", "value": "0"}][:0] + []), {}),
        ("rs-no-ticks", ["rs-ticks"], ("BGA", "CoZ"), S(tb_ratio={"ticks": {}}, tb_ratio_on="1"), {})):
    one(cid, g, "tb_ratio_settings_for", {"$db": 0}, *args, scopes={"$scopes": 0}, world=w, stubs=st)
case("rs-master-really-off", ["rs-master"], [call("tb_ratio_settings_for", {"$db": 0}, "BGA", "", scopes={"$scopes": 0})],
     S(tb_ratio_on="0", tb_ratio=GRP, **{"tb_ratio_scope:BGA": OWN}))
case("rs-no-scopes-arg", ["rs-scopes-read"], [call("tb_ratio_settings_for", {"$db": 0}, "BGA", "CoA")], W)
case("rs-other-scopes-arg", ["rs-scopes-read"], [call("tb_ratio_settings_for", {"$db": 0}, "BGA", "CoA", scopes={"$gscopes": 0})], W)
case("rs-label-stored-bg", ["rs-label"], [call("tb_ratio_settings_for", {"$db": 0}, "BGZ", "")], W)
case("rs-label-default-group", ["rs-label"], [call("tb_ratio_settings_for", {"$db": 0}, "", "")], W)
case("gl-default", ["gl-default"], [call("get_tb_limits")])
case("gl-stored", ["gl-stored"], [call("get_tb_limits")], W)
case("gl-master-off", ["gl-switch"], [call("get_tb_limits")], S(tb_ratio_on="0", tb_ratio=GRP))
case("gl-master-on-no-ticks", ["gl-switch"], [call("get_tb_limits")], S(tb_ratio_on="1", tb_ratio={"ticks": {}}))
case("gl-ignores-old-rows", ["gl-old-rows"], [call("get_tb_limits")], S(tb_limit_moves_on="1", tb_limit_stars_on="1"))

# ---- tb_ratio_allowance
LIM = {"rules": [[1, 9, 1], [10, None, 2]], "allow": {"core": 5.0, "star": 5.0}}
one("al-rules", ["al-rules"], "tb_ratio_allowance", 12, "core", LIM)
one("al-rules-small", ["al-rules"], "tb_ratio_allowance", 3, "core", LIM)
one("al-rules-set-false", ["al-pct"], "tb_ratio_allowance", 12, "core", dict(LIM, rules_set=False, allow={"core": 10.0}))
one("al-no-rules", ["al-pct"], "tb_ratio_allowance", 40, "core", {"rules": [], "allow": {"core": 5.0}})
one("al-none-rules", ["al-pct"], "tb_ratio_allowance", 40, "core", {"rules": None, "allow": {"core": 5.0}})
one("al-rules-set-true", ["al-rules"], "tb_ratio_allowance", 12, "core", dict(LIM, rules_set=True))
one("al-nobody", ["al-nobody"], "tb_ratio_allowance", 0, "core", LIM)
case("al-resolved-rules", ["al-rules"], [call("tb_ratio_allowance", 60, "star", {"$resolve": ["BGA", ""]})], W)
case("al-resolved-old-pct", ["al-pct"], [call("tb_ratio_allowance", 60, "core", {"$resolve": ["BGB", ""]}),
                                          call("tb_ratio_allowance", 5, "core", {"$resolve": ["BGB", ""]})], W)

# ---- the writers
RULES2 = [[1, 9, 1], [10, None, 2]]
PCT = {c: {"pip": 25, "core": 50, "star": 20, "super": 5} for c in CURVES}
case("w-limits-bg", ["w-limits-rows", "w-limits-quirk"], [call("set_tb_limits", True, TICKS, PCT, RULES2), call("get_tb_limits")])
case("w-limits-off", ["w-limits-on"], [call("set_tb_limits", False, dict(TICKS, pip=False), PCT, RULES2), call("get_tb_limits")])
case("w-limits-gradeh", ["w-limits-gradeh"], [call("set_tb_limits", True, TICKS, None, RULES2, kind="gradeh"), call("_tb_ratio_scopes", {"$db": 0}, "gradeh"),
                                              call("_tb_ratio_scopes", {"$db": 0})])
case("w-limits-gradeh-pct-ignored", ["w-limits-gradeh"], [call("set_tb_limits", True, TICKS, PCT, RULES2, kind="gradeh")])
case("w-limits-pct-none-default", ["w-limits-pct-none"], [call("set_tb_limits", True, TICKS, None, RULES2)])
case("w-limits-pct-none-keeps", ["w-limits-pct-none"], [call("set_tb_limits", True, TICKS, None, RULES2)], S(tb_ratio=GRP))
case("w-limits-missing-tick", ["w-limits-ticks"], [call("set_tb_limits", True, {"pip": True}, PCT, RULES2)])
case("w-limits-truthy-ticks", ["w-limits-bool"], [call("set_tb_limits", 1, {"pip": 1, "core": 0, "star": "x", "super": ""}, PCT, RULES2)])
case("w-limits-replaces", ["w-limits-replace"], [call("set_tb_limits", True, TICKS, PCT, RULES2)],
     S(tb_ratio="{}", tb_limit_moves_on="1", tb_limit_stars_on="1", tb_ratio_on="0"))
case("w-master-off", ["w-master"], [call("set_tb_master", False), call("_tb_ratio_scopes", {"$db": 0})], W)
case("w-master-on", ["w-master"], [call("set_tb_master", True)], S(tb_ratio_on="0"))
case("w-master-gradeh", ["w-master-kind"], [call("set_tb_master", False, kind="gradeh"), call("_tb_ratio_scopes", {"$db": 0}, "gradeh"),
                                            call("_tb_ratio_scopes", {"$db": 0})])
case("w-scope-bg", ["w-scope-key"], [call("set_tb_ratio_scope", "BGA", "", True, TICKS, RULES2), call("_tb_ratio_scopes", {"$db": 0})])
case("w-scope-unit", ["w-scope-key"], [call("set_tb_ratio_scope", "BGA", "CoA", False, {"pip": 1, "core": 0, "star": 0, "super": 0}, RULES2)])
case("w-scope-gradeh", ["w-scope-kind"], [call("set_tb_ratio_scope", "BGA", "CoA", True, TICKS, RULES2, kind="gradeh")])
case("w-scope-missing-tick", ["w-scope-ticks"], [call("set_tb_ratio_scope", "BGA", "", True, {"pip": True}, RULES2)])
case("w-scope-then-resolve", ["w-scope-key"], [call("set_tb_ratio_scope", "BGA", "CoA", True, TICKS, RULES2),
                                               call("tb_ratio_settings_for", {"$db": 0}, "BGA", "CoA")])
case("w-clear-unit", ["w-clear"], [call("clear_tb_ratio_scope", "BGA", "CoA"), call("tb_ratio_settings_for", {"$db": 0}, "BGA", "CoA")], W)
case("w-clear-bg-keeps-unit", ["w-clear"], [call("clear_tb_ratio_scope", "BGA")], W)
case("w-clear-missing", ["w-clear"], [call("clear_tb_ratio_scope", "BGQ", "CoQ")], W)
case("w-clear-gradeh-only", ["w-clear-kind"], [call("clear_tb_ratio_scope", "BGA", "", kind="gradeh")],
     S(**{"tb_ratio_scope:BGA": OWN, "tbh_ratio_scope:BGA": OWN}))

# ---- _tb_limits_parse, branch by branch (the order of the checks)
parse("lp-ok", ["lp-ok", "lp-curve-ok"], okform())
parse("lp-ok-bg", ["lp-ok", "lp-bg-ok"], okform(scope_bg="BGA", **{k: None for k in curve_form()}))
parse("lp-ok-unit", ["lp-unit-ok"], okform(scope_bg="BGA", scope_unit="CoB", **{k: None for k in curve_form()}))
parse("lp-ok-gradeh", ["lp-gradeh-ok"], okform(**{k: None for k in curve_form()}), kind="gradeh")
parse("lp-unknown-op", ["lp-op"], okform(tb_op="drop"))
parse("lp-op-blank", ["lp-op-default"], okform(tb_op=""))
parse("lp-unit-no-bg", ["lp-unit-bg"], okform(scope_unit="CoA"))
parse("lp-unit-no-bg-use-parent", ["lp-unit-bg"], {"tb_op": "use_parent", "scope_unit": "CoA"})
parse("lp-bg-unlisted", ["lp-bg-list"], okform(scope_bg="BGZ"))
parse("lp-unit-unlisted", ["lp-unit-list"], okform(scope_bg="BGA", scope_unit="CoZ"))
parse("lp-unit-in-other-bg", ["lp-unit-list"], okform(scope_bg="BGB", scope_unit="CoA"))
parse("lp-follow-none", ["lp-follow-none"], okform(scope_bg="BGA"), follow=None)
parse("lp-use-parent", ["lp-use-parent-stored"], {"tb_op": "use_parent", "scope_bg": "BGA", "scope_unit": "CoA"})
parse("lp-use-parent-unlisted", ["lp-use-parent-stored"], {"tb_op": "use_parent", "scope_bg": "BGZ", "scope_unit": "CoZ"})
parse("lp-use-parent-long", ["lp-use-parent-trim"], {"tb_op": "use_parent", "scope_bg": "B" * 250, "scope_unit": "U" * 250})
parse("lp-use-parent-all", ["lp-use-parent-all"], {"tb_op": "use_parent"})
parse("lp-master-on", ["lp-master"], {"tb_op": "master", "tb_ratio_on": "1"})
parse("lp-master-off", ["lp-master"], {"tb_op": "master", "tb_ratio_on": "0"})
parse("lp-master-ignores-scope", ["lp-master-scope"], {"tb_op": "master", "tb_ratio_on": "1", "scope_bg": "BGA"})
parse("lp-master-bad-scope", ["lp-bg-list"], {"tb_op": "master", "scope_bg": "BGZ"})
parse("lp-gradeh-curve", ["lp-gradeh-curve"], okform(tb_normal_star="20"), kind="gradeh")
parse("lp-gradeh-curve-bg", ["lp-gradeh-curve"], okform(scope_bg="BGA", tb_negative_pip="25"), kind="gradeh")
parse("lp-bg-curve", ["lp-bg-curve"], okform(scope_bg="BGA", tb_normal_core="50"))
parse("lp-unit-curve", ["lp-bg-curve"], okform(scope_bg="BGA", scope_unit="CoA", tb_positive_super="5"))
parse("lp-curve-blank", ["lp-curve-figure"], okform(tb_normal_pip=""))
parse("lp-curve-text", ["lp-curve-figure"], okform(tb_negative_core="x"))
parse("lp-curve-over", ["lp-curve-figure"], okform(tb_positive_star="101"))
parse("lp-curve-neg", ["lp-curve-figure"], okform(tb_normal_super="-1"))
parse("lp-curve-3dec", ["lp-curve-figure"], okform(tb_normal_super="1.234"))
parse("lp-curve-zero-ok", ["lp-curve-zero"], okform(tb_normal_pip="30", tb_normal_core="45", tb_normal_star="25", tb_normal_super="0"))
parse("lp-curve-sum-short", ["lp-curve-sum"], okform(tb_normal_pip="24"))
parse("lp-curve-sum-over", ["lp-curve-sum"], okform(tb_positive_super="5.5"))
parse("lp-curve-sum-frac", ["lp-curve-sum-exact"], okform(tb_normal_pip="0.22", tb_normal_core="8.13", tb_normal_star="0.22", tb_normal_super="91.43"))
parse("lp-curve-sum-frac-bad", ["lp-curve-sum-exact"], okform(tb_normal_pip="33.33", tb_normal_core="33.33", tb_normal_star="33.33", tb_normal_super="0.02"))
parse("lp-curve-first-error", ["lp-curve-order"], okform(tb_negative_pip="x", tb_normal_pip="24"))
parse("lp-curve-before-rules", ["lp-curve-order"], okform(tb_normal_pip="24", tb_rules="junk"))
parse("lp-rules-blank", ["lp-rules-unreadable"], okform(tb_rules=""))
parse("lp-rules-missing", ["lp-rules-unreadable"], okform(tb_rules=None))
parse("lp-rules-junk", ["lp-rules-unreadable"], okform(tb_rules="[[1,"))
parse("lp-rules-problem", ["lp-rules-problem"], okform(tb_rules="[[1,5,1]]"))
parse("lp-rules-overlap", ["lp-rules-problem"], okform(tb_rules="[[1,5,1],[3,null,1]]"))
parse("lp-rules-long", ["lp-rules-trim"], okform(tb_rules=json.dumps([[1, None, 1]]) + " " * 4000 + "x"))
parse("lp-rules-4000", ["lp-rules-trim"], okform(tb_rules=json.dumps([[1, None, 1]]) + " " * 3970))
parse("lp-rules-before-ticks", ["lp-rules-order"], okform(tb_rules="[[1,5,1]]", tb_ratio_on="1", tb_tick_pip=None, tb_tick_core=None))
parse("lp-no-ticks", ["lp-no-ticks"], okform(tb_tick_pip=None, tb_tick_core=None))
parse("lp-no-ticks-off", ["lp-no-ticks-off"], okform(tb_tick_pip=None, tb_tick_core=None, tb_ratio_on="0"))
parse("lp-off", ["lp-off"], okform(tb_ratio_on=None))
parse("lp-tick-values", ["lp-tick-one"], okform(tb_tick_pip="1", tb_tick_core="on", tb_tick_star="0", tb_tick_super="1"))
parse("lp-on-values", ["lp-on-one"], okform(tb_ratio_on="true"))
parse("lp-space-scope", ["lp-strip"], okform(scope_bg=" BGA ", scope_unit=" CoA "))
parse("lp-space-op", ["lp-strip"], okform(tb_op=" master "))
parse("lp-bg-follow-unit-list", ["lp-unit-ok"], okform(scope_bg="BGA", scope_unit="CoA", **{k: None for k in curve_form()}))

# ---- _tb_scope_words / _tb_scope_diff / _tb_limits_changes
for cid, g, a, st in (
        ("sw-all", ["sw-all"], ("", ""), {}), ("sw-all-none", ["sw-all"], (None, None), {}), ("sw-bg", ["sw-bg"], ("BGA", ""), {}),
        ("sw-bg-named", ["sw-bg"], ("BGA", ""), NAMES), ("sw-unit", ["sw-unit"], ("BGA", "CoB"), {}),
        ("sw-unit-named", ["sw-unit"], ("BGA", "CoB"), NAMES)):
    one(cid, g, "_tb_scope_words", *a, stubs=st)
T = dict(TICKS)
P = {"on": True, "ticks": T, "rules": DEF}
for cid, g, own in (
        ("sd-same", ["sd-same"], {"on": True, "ticks": T, "rules": DEF}),
        ("sd-no-limit", ["sd-no-limit"], {"on": False, "ticks": dict(T, pip=False), "rules": [[1, None, 9]]}),
        ("sd-checks", ["sd-checks"], {"on": True, "ticks": T, "rules": DEF}),
        ("sd-ticks", ["sd-ticks"], {"on": True, "ticks": dict(T, pip=False, super=False), "rules": DEF}),
        ("sd-ticks-none", ["sd-ticks-none"], {"on": True, "ticks": {k: False for k in T}, "rules": DEF}),
        ("sd-rules", ["sd-rules"], {"on": True, "ticks": T, "rules": [[1, None, 2]]}),
        ("sd-all", ["sd-all"], {"on": True, "ticks": dict(T, core=False), "rules": [[1, None, 2]]})):
    one(cid, g, "_tb_scope_diff", own, dict(P, on=False) if cid == "sd-checks" else P)
one("sd-off-off", ["sd-no-limit-both"], "_tb_scope_diff", {"on": False, "ticks": T, "rules": DEF}, dict(P, on=False))
WAS = {"on": True, "ticks": T, "rules": DEF, "pct": PCT}
for cid, g, new in (
        ("ch-same", ["ch-same"], dict(WAS)),
        ("ch-on", ["ch-on"], dict(WAS, on=False)),
        ("ch-tick", ["ch-tick"], dict(WAS, ticks=dict(T, star=False))),
        ("ch-tick-on", ["ch-tick"], dict(WAS, ticks=dict(T, pip=False, super=False))),
        ("ch-pct", ["ch-pct"], dict(WAS, pct=dict(PCT, normal={"pip": 20, "core": 55, "star": 20, "super": 5}))),
        ("ch-pct-two", ["ch-pct"], dict(WAS, pct=dict(PCT, positive={"pip": 20, "core": 50, "star": 25, "super": 5}))),
        ("ch-pct-new-none", ["ch-pct-both"], dict(WAS, pct=None)),
        ("ch-rules", ["ch-rules"], dict(WAS, rules=[[1, None, 2]])),
        ("ch-all", ["ch-all"], {"on": False, "ticks": dict(T, core=False), "rules": [[1, None, 2]], "pct": dict(PCT, negative={"pip": 30, "core": 45, "star": 20, "super": 5})})):
    one(cid, g, "_tb_limits_changes", WAS, new)
one("ch-all-on", ["ch-all"], "_tb_limits_changes", dict(WAS, on=False), dict(WAS, on=True, ticks=dict(T, core=False)))
one("ch-was-no-pct", ["ch-pct-both"], "_tb_limits_changes", dict(WAS, pct=None), dict(WAS, pct=dict(PCT, normal={"pip": 20, "core": 55, "star": 20, "super": 5})))

if __name__ == "__main__":
    ids = [c["id"] for c in CASES]
    assert len(ids) == len(set(ids)), "duplicate case ids: %s" % sorted({i for i in ids if ids.count(i) > 1})
    with open(os.path.join(HERE, "cases-yearend-3a.json"), "w") as f:
        json.dump({"comment": "Generated by cases_yearend_3a.py; synthetic names only.", "cases": CASES}, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote %d cases" % len(CASES))
