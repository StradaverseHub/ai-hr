"""Year-End slice 3a-i: the Talent Box limits SETTINGS (figures, allowance rules, the card's POST parse, the scopes, the resolver, the
allowance and the writers) re-derive exactly from OneHR's own code, and every guard is falsified by a mutant.

Run: python3 -m unittest scripts/onehr-parity/tests/test_yearend_3a.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import yearend_3a  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", yearend_3a.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(yearend_3a.CASES_PATH))["cases"]
FIXTURE = json.load(open(yearend_3a.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def many(name, old, new, *guards):
    return tuple((name, old, new, g) for g in guards)


F, PP, PA, PR, AO, RFP = "_tb_limit_figure", "_tb_pct_ok", "_tb_allow_pct_ok", "_tb_ratio_pct_ok", "_tb_allow_of", "_tb_rules_from_pct"
RP, RN, SN, SC, RS = "_tb_rules_problem", "_tb_rules_norm", "_tb_scope_norm", "_tb_ratio_scopes", "tb_ratio_settings_for"
GL, AL, RA, RW, TMA = "get_tb_limits", "tb_ratio_allowance", "tb_rules_allow", "tb_rules_words", "talent_move_allowance"
STL, STM, STS, CLR, SK = "set_tb_limits", "set_tb_master", "set_tb_ratio_scope", "clear_tb_ratio_scope", "_tb_scope_key"
LP, SW, SD, CH = "_tb_limits_parse", "_tb_scope_words", "_tb_scope_diff", "_tb_limits_changes"
_RULES = '    rules = _tb_rules_norm((form_get("tb_rules") or "")[:4000])'
_TICKMSG = '    if form_get("tb_ratio_on") == "1" and not any(form_get("tb_tick_%s" % k) == "1" for k in TB_RATIO_STATUS_KEYS):\n' \
           '        return None, "Tick at least one talent status to check, or choose No limit."\n'
_RULESMSG = '    _early = _tb_rules_norm((form_get("tb_rules") or "")[:4000])\n    if _early is None:\n' \
            '        return None, "The allowance rules must be whole numbers: people from, to (blank on the last), and the allowance."\n'

# Equivalent mutants: the edit must change NOTHING (proved in the test). Decimal() ignores surrounding blanks itself, so .strip() never decides.
EQUIVALENT = ((RFP, "if cur >= TB_RATIO_ALLOW_CAP", "if cur > TB_RATIO_ALLOW_CAP", ("rfp-steps",)),
              
    (F, '(raw or "").strip().replace(",", "")', '(raw or "").replace(",", "")', ("fig-strip",)),
)

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    # _tb_limit_figure
    *many(F, "return float(d), None", "return None, None", "fig-ok"),
    *many(F, "and d <= 100)", "and d <= 101)", "fig-upper"),
    *many(F, '(raw or "")', '(raw or "0")', "fig-blank"),
    *many(F, "except (InvalidOperation, ValueError):", "except ValueError:", "fig-number"),
    *many(F, "not d.is_finite() or ", "", "fig-finite"),
    *many(F, "(0 <= d if zero_ok else 0 < d)", "(0 <= d)", "fig-zero"),
    *many(F, "(0 <= d if zero_ok else 0 < d)", "(0 < d)", "fig-zero-ok"),
    *many(F, "(0 <= d if zero_ok else 0 < d)", "(True)", "fig-neg"),
    *many(F, 'if d != d.quantize(Decimal("0.01")):', "if False:", "fig-decimals"),
    *many(F, '.replace(",", "")', "", "fig-comma"),
    # the share checks
    *many(PP, "0 < f <= 100", "0 <= f <= 100", "pp-range"),
    *many(PP, "0 < f <= 100", "0 < f <= 101", "pp-range"),
    *many(PA, "if isinstance(v, bool):", "if False:", "pa-bool"),
    *many(PA, "except (TypeError, ValueError):", "except ValueError:", "pa-number"),
    *many(PA, "abs(round(f, 1) - f) < 1e-9", "True", "pa-decimals"),
    *many(PA, "0 <= f <= TB_RATIO_ALLOW_MAX", "0 <= f <= TB_RATIO_ALLOW_MAX + 1", "pa-range"),
    *many(PA, "0 <= f <= TB_RATIO_ALLOW_MAX", "-1 <= f <= TB_RATIO_ALLOW_MAX", "pa-range"),
    *many(PR, "    try:\n        f = float(v)", "    if isinstance(v, bool):\n        return None\n    try:\n        f = float(v)", "pr-bool-quirk"),
    *many(PR, "except (TypeError, ValueError):", "except ValueError:", "pr-number"),
    *many(PR, "abs(round(f, 2) - f) < 1e-9", "True", "pr-decimals"),
    *many(PR, "0 <= f <= 100", "0 < f <= 100", "pr-range"),
    *many(PR, "0 <= f <= 100", "0 <= f <= 101", "pr-range"),
    *many(AO, "a = TB_RATIO_DEFAULT_ALLOW_PCT if a is None else a\n    return", "a = 0 if a is None else a\n    return", "ao-default"),
    *many(AO, "allow[k] = TB_RATIO_DEFAULT_ALLOW_PCT if a is None else a", "allow[k] = 0 if a is None else a", "ao-dict"),
    *many(AO, 'return allow, allow["core"]', 'return allow, allow["star"]', "ao-dict"),
    *many(AO, "return {k: a for k in TB_RATIO_STATUS_KEYS}, a", "return {k: a + 1 for k in TB_RATIO_STATUS_KEYS}, a", "ao-number"),
    # the rules from a %
    *many(RFP, "a = min(TB_RATIO_ALLOW_CAP, talent_move_allowance(n, pct))", "a = talent_move_allowance(n, pct)", "rfp-cap"),
    *many(RFP, "or n >= TB_RULES_MAX_SIZE:", "or n >= TB_RULES_MAX_SIZE - 1:", "rfp-max-size"),
    *many(RFP, "out.append((start, n - 1, cur))", "out.append((start, n, cur))", "rfp-steps"),
    # _tb_rules_norm
    *many(RN, "not isinstance(raw, (list, tuple)) or not raw", "not raw", "rn-shape"),
    *many(RN, " or not raw:", ":", "rn-empty"),
    *many(RN, "raw = json.loads(raw)", "raw = raw", "rn-json"),
    *many(RN, "except (TypeError, ValueError):", "except TypeError:", "rn-json-bad"),
    *many(RN, "if not isinstance(r, (list, tuple)) or len(r) != 3:", "if len(r) != 3:", "rn-row-type"),
    *many(RN, "len(r) != 3", "len(r) > 3", "rn-row-len"),
    *many(RN, "if v is None and j == 1:", "if v is None:", "rn-null-pos"),
    *many(RN, "vals.append(None)", "vals.append(0)", "rn-null-open"),
    *many(RN, "if isinstance(v, bool):", "if False:", "rn-bool"),
    *many(RN, "if isinstance(v, str):", "if False:", "rn-str"),
    *many(RN, 'r"\\d{1,6}"', 'r"-?\\d{1,6}"', "rn-str-digits"),
    *many(RN, 'r"\\d{1,6}"', 'r"\\d{1,7}"', "rn-str-width"),
    *many(RN, "if not isinstance(v, int) and not (isinstance(v, float) and v.is_integer()):", "if False:", "rn-cell-type"),
    *many(RN, "(isinstance(v, float) and v.is_integer())", "(isinstance(v, float))", "rn-float"),
    *many(RN, "(isinstance(v, float) and v.is_integer())", "False", "rn-float"),
    *many(RN, "vals.append(int(v))", "vals.append(abs(int(v)))", "rn-int"),
    # _tb_rules_problem
    *many(RP, "if not rules:", "if False:", "rp-empty"),
    *many(RP, "len(rules) > TB_RULES_MAX_ROWS", "len(rules) >= TB_RULES_MAX_ROWS", "rp-rows"),
    *many(RP, "len(rules) > TB_RULES_MAX_ROWS", "len(rules) > TB_RULES_MAX_ROWS + 1", "rp-rows"),
    *many(RP, "if a < 1:", "if a < 0:", "rp-allow-min"),
    *many(RP, "if a > TB_RULES_MAX_ALLOW:", "if a >= TB_RULES_MAX_ALLOW:", "rp-allow-max"),
    *many(RP, "if a > TB_RULES_MAX_ALLOW:", "if a > TB_RULES_MAX_ALLOW + 1:", "rp-allow-max"),
    *many(RP, "if hi is None and not last:", "if False:", "rp-open-mid"),
    *many(RP, "if hi is not None and hi < lo:", "if False:", "rp-end-before"),
    *many(RP, "(hi or lo) > TB_RULES_MAX_SIZE", "(hi or lo) >= TB_RULES_MAX_SIZE", "rp-size"),
    *many(RP, "(hi or lo) > TB_RULES_MAX_SIZE", "(hi or lo) > TB_RULES_MAX_SIZE + 1", "rp-size"),
    *many(RP, "if i == 0 and lo != 1:", "if i == 0 and lo < 1:", "rp-first"),
    *many(RP, "if lo > 1 else", "if lo < 1 else", "rp-first-zero"),
    *many(RP, "lo > p_hi + 1", "lo > p_hi + 2", "rp-gap"),
    *many(RP, "if lo == p_hi + 2 else", "if lo == p_hi + 3 else", "rp-gap"),
    *many(RP, "lo <= p_hi", "lo < p_hi", "rp-overlap"),
    *many(RP, "if lo == p_hi else", "if lo > p_hi else", "rp-overlap"),
    *many(RP, "if last and hi is not None:", "if False:", "rp-last"),
    *many(RP, "    return None", "    return \"x\"", "rp-ok"),
    # allowance readers and words
    *many(RA, "if headcount <= 0:", "if headcount < 0:", "ra-nobody"),
    *many(RA, "return 0", "return 1", "ra-nobody"),
    *many(RA, "lo <= headcount and", "lo < headcount and", "ra-bounds"),
    *many(RA, "headcount <= hi", "headcount < hi", "ra-bounds"),
    *many(RA, "return rules[-1][2] if rules else 1", "return rules[0][2] if rules else 1", "ra-fallback"),
    *many(RA, "if rules else 1", "if rules else 2", "ra-fallback"),
    *many(RW, '" · ".join(', '" ".join(', "rw-words"),
    *many(RW, '"%d and above" % lo', '"%d+" % lo', "rw-words"),
    *many(RW, '"%d-%d" % (lo, hi)', '"%d to %d" % (lo, hi)', "rw-words"),
    *many(RW, '" ±%d"', '" +%d"', "rw-words"),
    *many(TMA, "if headcount <= 0:", "if headcount < 0:", "tma-nobody"),
    *many(TMA, "max(1, ", "max(0, ", "tma-floor"),
    *many(TMA, "+ 0.5", "+ 0.4", "tma-half-up"),
    *many(TMA, "(pct or 0)", "pct", "tma-pct-none"),
    *many(TMA, "/ 100.0", "/ 99.0", "tma-plain"),
    *many(TMA, "round(headcount * (pct or 0) / 100.0, 9)", "(headcount * (pct or 0) / 100.0)", "tma-round9"),
    *many("get_talent_move_cap", "return False, DEFAULT_TALENT_MOVE_CAP_PCT", "return True, DEFAULT_TALENT_MOVE_CAP_PCT", "tmc-retired"),
    *many(AL, "return tb_rules_allow(rules, headcount)", "return tb_rules_allow(rules, max(headcount, 1))", "al-nobody"),
    *many(AL, 'lim["rules"] if lim.get("rules") and lim.get("rules_set", True) else _tb_rules_from_pct(lim["allow"][k])',
          '_tb_rules_from_pct(lim["allow"][k])', "al-rules"),
    *many(AL, 'and lim.get("rules_set", True)', "", "al-pct"),
    # _tb_scope_norm
    *many(SN, "raw = json.loads(raw)", "pass", "sn-json"),
    *many(SN, "except (TypeError, ValueError):", "except TypeError:", "sn-json-bad"),
    *many(SN, "not isinstance(raw, dict) or ", "", "sn-shape"),
    *many(SN, 'not isinstance(raw.get("ticks"), dict) or ', "", "sn-ticks-dict"),
    *many(SN, ' or not isinstance(raw.get("on"), bool)', "", "sn-on-bool"),
    *many(SN, 'raw["ticks"].get(k) is True', 'bool(raw["ticks"].get(k))', "sn-tick-true"),
    *many(SN, 'allow, one = _tb_allow_of(raw.get("allow_pct"))', "allow, one = _tb_allow_of(None)", "sn-allow"),
    *many(SN, 'rules = _tb_rules_norm(raw.get("allow_rules"))', "rules = None", "sn-rules"),
    *many(SN, "rules_set = rules is not None and not _tb_rules_problem(rules)", "rules_set = rules is not None", "sn-rules-bad"),
    *many(SN, "rules = _tb_rules_from_pct(one)", "rules = _tb_rules_from_pct(5.0)", "sn-pct-rules"),
    # _tb_ratio_scopes
    *many(SC, 'else "0") == "1"', 'else "0") != "0"', "sc-master"),
    *many(SC, '"1" if TB_RATIO_DEFAULT_ON else "0"', '"0"', "sc-default"),
    *many(SC, 'stored = "tb_ratio_on" in d or "tb_ratio" in d', 'stored = "tb_ratio" in d', "sc-stored"),
    *many(SC, 'stored = "tb_ratio_on" in d or "tb_ratio" in d', 'stored = "tb_ratio_on" in d', "sc-stored"),
    *many(SC, "k_on, k_grp, prefix = TB_RATIO_KINDS[kind]", 'k_on, k_grp, prefix = TB_RATIO_KINDS["bg"]', "sc-kind"),
    *many(SC, "except (TypeError, ValueError):", "except TypeError:", "sc-group-json"),
    *many(SC, "raw = raw if isinstance(raw, dict) else {}", "raw = raw", "sc-group-json"),
    *many(SC, 'if isinstance(raw.get("ticks"), dict):', "if True:", "sc-group-ticks"),
    *many(SC, 'if "allow_pct" in raw:', "if False:", "sc-group-allow"),
    *many(SC, "if rules is not None and _tb_rules_problem(rules):", "if False:", "sc-group-rules"),
    *many(SC, "if sc is None:", "if False:", "sc-scope-skip"),
    *many(SC, "if not bg:", "if False:", "sc-scope-bg"),
    *many(SC, "if sep:", "if False:", "sc-scopes"),
    # the resolver
    *many(RS, '("group" if sc["stored"] else "default")', '("grp" if sc["stored"] else "default")', "rs-group"),
    *many(RS, '("default")', '("default")', "rs-default") [:0],
    *many(RS, 'else "default")', 'else "group")', "rs-default"),
    *many(RS, '("own" if not unit else "bg")', '("bg" if not unit else "bg")', "rs-bg-own"),
    *many(RS, '"own", "its own setting"', '"bg", "its own setting"', "rs-unit-own"),
    *many(RS, '"follows %s"', '"follow %s"', "rs-unit-bg"),
    *many(RS, '"follows All BG"', '"follows All"', "rs-label"),
    *many(RS, '"the group setting"', '"the group settings"', "rs-label"),
    *many(RS, 'sc["master"] and chosen["on"]', 'chosen["on"]', "rs-master"),
    *many(RS, 'chosen["on"] and any', "any", "rs-own-off"),
    *many(RS, ' and any(chosen["ticks"].values())', "", "rs-ticks"),
    *many(RS, "sc = scopes if scopes is not None else _tb_ratio_scopes(db)", "sc = _tb_ratio_scopes(db)", "rs-scopes-read"),
    *many(RS, '"allow": dict(chosen["allow"])', '"allow": {}', "rs-old-pct"),
    *many(RS, '"allow_pct": chosen["allow_pct"]', '"allow_pct": 5.0', "rs-old-pct"),
    *many(GL, '"stored": sc["stored"]', '"stored": True', "gl-default"),
    *many(GL, '"rules": r["rules"]', '"rules": ()', "gl-stored"),
    *many(GL, '"switch": sc["master"]', '"switch": r["on"]', "gl-switch"),
    *many(GL, '"on": r["on"]', '"on": r["on"] and not get_db().execute("SELECT value FROM app_settings WHERE key=\'tb_limit_stars_on\' AND value=\'1\'").fetchone()', "gl-old-rows"),
    # the writers
    *many(SK, '(("|" + unit) if unit else "")', '""', "w-scope-key"),
    *many(SK, "TB_RATIO_KINDS[kind][2]", 'TB_RATIO_KINDS["bg"][2]', "w-scope-kind"),
    *many(STL, 'vals.update({"tb_limit_moves_on": "0", "tb_limit_stars_on": "0"})', "pass", "w-limits-quirk"),
    *many(STL, '"allow_rules": [list(r) for r in rules]}', '"allow_rules": [list(r) for r in rules[:1]]}', "w-limits-rows"),
    *many(STL, '{k_on: "1" if on else "0"', '{k_on: "1"', "w-limits-on"),
    *many(STL, "bool(ticks[k])", "ticks[k]", "w-limits-bool"),
    *many(STL, "bool(ticks[k])", "bool(ticks.get(k))", "w-limits-ticks"),
    *many(STL, "k_on, k_grp, _p = TB_RATIO_KINDS[kind]", 'k_on, k_grp, _p = TB_RATIO_KINDS["bg"]', "w-limits-gradeh"),
    *many(STL, 'if kind == "bg":   #', "if True:   #", "w-limits-gradeh"),
    *many(STL, 'pct = _tb_ratio_scopes(db, kind)["pct"]', "pct = {c: dict(TB_RATIO_DEFAULT_PCT[c]) for c in TB_LIMIT_CURVES}", "w-limits-pct-none"),
    *many(STL, "INSERT OR REPLACE", "INSERT OR IGNORE", "w-limits-replace"),
    *many(STM, '"1" if on else "0"', '"0" if on else "1"', "w-master"),
    *many(STM, "TB_RATIO_KINDS[kind][0]", 'TB_RATIO_KINDS["bg"][0]', "w-master-kind"),
    *many(STS, "bool(ticks[k])", "bool(ticks.get(k))", "w-scope-ticks"),
    *many(CLR, '"DELETE FROM app_settings WHERE key=?", (_tb_scope_key(bg, unit, kind),)',
          '"DELETE FROM app_settings WHERE key LIKE ?", (_tb_scope_key(bg, unit, kind) + "%",)', "w-clear"),
    *many(CLR, "_tb_scope_key(bg, unit, kind)", "_tb_scope_key(bg, unit)", "w-clear-kind"),
    # _tb_limits_parse
    *many(LP, 'if op not in ("save", "use_parent", "master"):', "if False:", "lp-op"),
    *many(LP, '(form_get("tb_op") or "save")', '(form_get("tb_op") or "master")', "lp-op-default"),
    *many(LP, 'bg = (form_get("scope_bg") or "").strip()', 'bg = (form_get("scope_bg") or "")', "lp-strip"),
    *many(LP, 'op = (form_get("tb_op") or "save").strip()', 'op = (form_get("tb_op") or "save")', "lp-strip"),
    *many(LP, "if unit and not bg:", "if False:", "lp-unit-bg"),
    *many(LP, 'if op == "use_parent" and bg:', "if False:", "lp-use-parent-stored"),
    *many(LP, '"bg": bg[:200]', '"bg": bg', "lp-use-parent-trim"),
    *many(LP, '"unit": unit[:200]', '"unit": unit', "lp-use-parent-trim"),
    *many(LP, "if not bg:", "if False:", "lp-use-parent-all"),
    *many(LP, "if g is None:", "if False:", "lp-bg-list"),
    *many(LP, 'x["bg"] == bg', 'x["bg"] != bg', "lp-bg-list"),
    *many(LP, "if bg:\n        g = next(", "if False:\n        g = next(", "lp-bg-list"),
    *many(LP, 'if unit and unit not in {x["key"] for x in g["units"]}:', "if False:", "lp-unit-list"),
    *many(LP, '"on": form_get("tb_ratio_on") == "1", "ticks": None', '"on": form_get("tb_ratio_on") != "1", "ticks": None', "lp-master"),
    *many(LP, '{"op": "master", "bg": "", "unit": ""', '{"op": "master", "bg": bg, "unit": unit', "lp-master-scope"),
    *many(LP, "follow = follow or []", "follow = follow", "lp-follow-none"),
    *many(LP, 'if kind == "gradeh":\n        if posted_curve:', 'if kind == "gradeh":\n        pct = {}\n        if posted_curve:', "lp-gradeh-ok"),
    *many(LP, 'if kind == "gradeh":', "if False:", "lp-gradeh-curve"),
    *many(LP, "elif bg:", "elif False:", "lp-bg-curve"),
    *many(LP, "if err:", "if False:", "lp-curve-figure"),
    *many(LP, "zero_ok=True", "zero_ok=False", "lp-curve-zero"),
    *many(LP, "if tot != 100:", "if tot > 100:", "lp-curve-sum"),
    *many(LP, "tot = sum(Decimal(str(v)) for v in row.values())", "tot = sum(row.values())", "lp-curve-sum-exact"),
    *many(LP, "for c, name, _rng in TB_LIMIT_CURVE_ROWS:\n            row = {}", "for c, name, _rng in reversed(TB_LIMIT_CURVE_ROWS):\n            row = {}", "lp-curve-order"),
    *many(LP, "    pct = None\n    posted_curve", _RULESMSG + "    pct = None\n    posted_curve", "lp-curve-order"),
    *many(LP, _RULES, _TICKMSG + _RULES, "lp-rules-order"),
    *many(LP, '(form_get("tb_rules") or "")[:4000]', '(form_get("tb_rules") or "")', "lp-rules-trim"),
    *many(LP, "if rules is None:", "if False:", "lp-rules-unreadable"),
    *many(LP, "if why:", "if False:", "lp-rules-problem"),
    *many(LP, "if on and not any(ticks.values()):", "if False:", "lp-no-ticks"),
    *many(LP, "if on and not any(ticks.values()):", "if not any(ticks.values()):", "lp-no-ticks-off"),
    *many(LP, 'on = form_get("tb_ratio_on") == "1"', "on = True", "lp-off"),
    *many(LP, 'on = form_get("tb_ratio_on") == "1"', 'on = form_get("tb_ratio_on") in ("1", "on", "true", "yes")', "lp-on-one"),
    *many(LP, 'form_get("tb_tick_%s" % k) == "1"', 'bool(form_get("tb_tick_%s" % k))', "lp-tick-one"),
    *many(LP, '"pct": pct, "rules": rules}, None', '"pct": None, "rules": rules}, None', "lp-curve-ok"),
    *many(LP, '"on": on, "ticks": ticks', '"on": on, "ticks": dict(ticks, core=False)', "lp-ok"),
    *many(LP, '"bg": bg, "unit": unit, "on": on', '"bg": "", "unit": unit, "on": on', "lp-bg-ok"),
    *many(LP, '"unit": unit, "on": on', '"unit": "", "on": on', "lp-unit-ok"),
    # words
    *many(SW, 'return "All BG"', 'return "All BGs"', "sw-all"),
    *many(SW, "return display_bg(bg) or bg", "return bg", "sw-bg"),
    *many(SW, "if not unit:", "if False:", "sw-bg"),
    *many(SW, "display_company(bg, unit) or unit", "unit", "sw-unit"),
    *many(SD, 'if not own["on"] and parent["on"]:', "if False:", "sd-no-limit"),
    *many(SD, 'if not own["on"] and parent["on"]:', 'if not own["on"]:', "sd-no-limit-both"),
    *many(SD, 'if own["on"] and not parent["on"]:', "if False:", "sd-checks"),
    *many(SD, 'if own["ticks"] != parent["ticks"]:', "if False:", "sd-ticks"),
    *many(SD, 'else "no status"', 'else "none"', "sd-ticks-none"),
    *many(SD, 'if tuple(own["rules"]) != tuple(parent["rules"]):', "if False:", "sd-rules"),
    *many(SD, "return out", 'return out + ["x"]', "sd-same"),
    *many(SD, '"checks " + ', '"check " + ', "sd-all"),
    *many(CH, 'if was["on"] != new["on"]:', "if False:", "ch-on"),
    *many(CH, '("checked" if new["on"] else "no limit", ', '("on" if new["on"] else "no limit", ', "ch-all"),
    *many(CH, 'if was["ticks"][k] != new["ticks"][k]:', "if False:", "ch-tick"),
    *many(CH, '"ticked" if new["ticks"][k] else "unticked"', '"ticked" if new["ticks"][k] else "off"', "ch-tick"),
    *many(CH, 'if new.get("pct") and was.get("pct"):', "if False:", "ch-pct"),
    *many(CH, 'if new.get("pct") and was.get("pct"):', 'if new.get("pct") or was.get("pct"):', "ch-pct-both"),
    *many(CH, "if a[k] != b[k])))", "if True)))", "ch-pct"),
    *many(CH, 'if tuple(was["rules"]) != tuple(new["rules"]):', "if False:", "ch-rules"),
    *many(CH, "return out", 'return out + ["x"]', "ch-same"),
)


@unittest.skipUnless(HAVE, "the OneHR checkout is not available (set ONEHR_REPO)")
class Yearend3a(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.src = yearend_3a.load(REPO)

    def test_fixture_rederives_exactly(self):
        got = yearend_3a.derive(self.src, CASES)
        self.assertEqual(got, EXPECTED)
        self.assertEqual(yearend_3a.provenance(self.src), FIXTURE["provenance"])

    def test_every_case_is_tagged(self):
        self.assertTrue(all(c.get("guards") for c in CASES))
        self.assertEqual(len({c["id"] for c in CASES}), len(CASES))

    def test_every_guard_is_falsified(self):
        tagged = {}
        for c in CASES:
            for g in c["guards"]:
                tagged.setdefault(g, set()).add(c["id"])
        caught = set()
        bad = []
        for name, old, new, guard in MUTANTS:
            self.assertIn(guard, tagged, guard)
            self.assertEqual(self.src["app"][name][1].count(old), 1, "%s: %r must match once" % (name, old))
            got = yearend_3a.derive(self.src, CASES, (name, old, new))
            changed = {i for i in got if got[i] != EXPECTED[i]}
            if changed & tagged[guard]:
                caught.add(guard)
            else:
                bad.append("%s %r !~ %s (changed %s)" % (name, old[:50], guard, sorted(changed)))
        for name, old, new, guards in EQUIVALENT:
            self.assertEqual(self.src["app"][name][1].count(old), 1)
            self.assertEqual(yearend_3a.derive(self.src, CASES, (name, old, new)), EXPECTED, "equivalent mutant changed a case")
            caught.update(guards)
        self.assertEqual(bad, [])
        self.assertEqual(set(tagged) - caught, set(), "guards with no mutant")


if __name__ == "__main__":
    unittest.main()
