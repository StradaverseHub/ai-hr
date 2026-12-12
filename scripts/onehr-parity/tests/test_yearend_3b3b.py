"""Year-End slice 3b-3 (part 2a): Talent Box Round 2's read model (the unit list of a business group, the pushed units, the Round 1 record,
the BG CEO's Round 2 view and steps, the curve block, the agent's words, the Round 1 card transform) re-derives exactly from OneHR's own
code, and every guard is falsified by a mutant. (_tb_round_decorate and _tb_admin_round are part 2b.)

Run: python3 -m unittest scripts/onehr-parity/tests/test_yearend_3b3b.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import yearend_3b3b as Y  # noqa: E402
import yearend_2  # noqa: E402

Y.slice_a.require_python_pin("test yearend 3b3b")
REPO = os.environ.get("ONEHR_REPO", Y.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(Y.CASES_PATH))["cases"]
FIXTURE = json.load(open(Y.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def many(name, old, new, *guards):
    return tuple((name, old, new, g) for g in guards)


RB, OP, R1, DAY, PU, UV = ("_tb_rounds_for_bg", "_tb_round_open_pushed", "_tb_round1_view", "_tb_round_day", "_tb_round_pushed", "_tb_round_unit_view")
BV, ST, PC, PW, BR, SY = ("_tb_round_bg_view", "_tb_round_steps", "_tb_round_perf_curve", "_tb_round_pat_words", "_tb_round_brief", "_tb_round_say")
CD, A1, INI = "_tb_r2_curve_dict", "_tb_r2_as_round1", "_tb_initials"
WS, OB = "window_state", "cycle_opens_by_date"
MG, GN, UO, CY = "min_grade_sql", "_grade_num_sql", "unit_out_sql", "cycle_scope_sql"
DP, RS = "get_calib_dev_pct", "_calib_tol_rules_stored"
CP, PS, NO, OF, UA, UC = "calibration_population_sql", "participant_sql", "no360_sql", "offline_part_sql", "urole_allows_sql", "urole_confirmed_sql"
GR, CT, CS, JS, JR, HM, JC, PK = ("get_calib_rule", "calib_tolerance", "calib_tol_size", "_journey_talent_box_scope", "_jtb_scope_raw",
                                  "_tb_hidden_msg", "_journey_talent_box_company", "_tb_pick_company")

EQUIVALENT = (
    ('_tb_rounds_for_bg', 'GROUP BY company ORDER BY company', 'GROUP BY company ORDER BY company DESC', ('rb-order',)),   # rows come back per company into a dict (counts_of) and the loop runs over sorted(counts_of): the SQL order never reaches the result
    ('_tb_rounds_for_bg', 'rel_cos.add(r[0] or "")', 'rel_cos.add(r[0])', ('rb-rel-nocompany',)),   # a released person's blank company (None vs ''): members are non-empty companies, so neither value ever matches one (holds while no calib_unit_joins.company is '': the DDL allows it, but the join writers take a company from the unit list, which holds non-empty companies only)
    ('_tb_rounds_for_bg', '(_myt(due) or "")[:10] if due else ""', '(_myt(due) or "")[:10]', ('rb-due-empty',)),   # _myt of a falsy lock-by time is falsy, so (x or '')[:10] is '' either way
    ('_tb_round1_view', 'if not ids:\n        return {}', 'if False:\n        return {}', ('r1-empty',)),   # an empty IN () list matches no row in SQLite, so the result is {} either way
    ('_tb_round_day', 'if raw_utc else None', 'if raw_utc is not None else None', ('day-empty',)),   # '' and None both give a falsy parse and the day is ''; no caller passes a non-empty value that is falsy
    ('_tb_round_pushed', 'if not (pid and bg):', 'if not bg:', ('pu-guard',)),   # a missing period or group matches no tb_rounds row, so the read is [] either way
    ('_tb_round_pushed', 'if not (pid and bg):', 'if not pid:', ('pu-guard',)),   # a missing period or group matches no tb_rounds row, so the read is [] either way
    ('_tb_round_pushed', "mode='bgceo' LIMIT 1", "mode<>'zzz' LIMIT 1", ('pu-cheap-read',)),   # the cheap read only decides whether to build the list, which is then filtered to mode 'bgceo' again
    ('_tb_round_unit_view', '_tb_round_day(on=x["due_on"]) if x["due_on"] else ""', '_tb_round_day(on=x["due_on"])', ('uv-due-empty',)),   # on='' is falsy so _tb_round_day falls through to a None time and gives ''
    ('_tb_round_unit_view', '_tb_round_day(x["locked_at"]) if x["locked_at"] else ""', '_tb_round_day(x["locked_at"])', ('uv-locked-empty',)),   # a blank locked time parses to nothing and the day is ''
    ('_tb_round_bg_view', 'unit_co == v["key"] or unit_co in v["members"]', 'unit_co in v["members"]', ('bv-on-key',)),   # a unit's key (its lead) is always one of its members, so the member test alone finds the same unit
    ('_tb_round_bg_view', 'if unit_co and (', 'if (', ('bv-on-empty',)),   # a blank or None unit never equals a key and is never in a member list (members are non-empty companies)
    ('_tb_round_bg_view', '(want1 and on and marks)', '(want1 and marks)', ('bv-tab-needs-unit',)),   # marks are read only from the unit on screen: with no unit, marks is empty and the tab is 2 either way
    ('_tb_round_steps', '_tb_round_day(on=r2["lock_by"]) if r2["lock_by"] else ""', '_tb_round_day(on=r2["lock_by"])', ('st-lock-by-empty',)),   # on='' is falsy so _tb_round_day falls through to a None time and gives ''
    ('_tb_r2_curve_dict', '"band_order": list(order)', '"band_order": order', ('cd-fields',)),   # list(order) is a copy of a list that is only read: equal in the result
    ('_tb_r2_as_round1', 'if mk and mk["perf"] and mk["pot"] and', 'if mk and mk["perf"] and', ('a1-mark-complete',)),   # a mark with no performance or no potential builds a cell key that is no cell of the box (cells hold real band pairs only), so the next test stops it
    ('_tb_r2_as_round1', 'if mk and mk["perf"] and mk["pot"] and', 'if mk and mk["pot"] and', ('a1-mark-complete',)),
    ('get_calib_dev_pct', 'if v not in (None, "") else', 'if v is not None else', ('pc-tol-pct-default',)),   # a blank string fails float() and the except returns the same default
    ('unit_out_sql', "ux.department=TRIM(COALESCE({p}department,''))", "ux.department=TRIM({p}department)", ('rb-pop-unit-out',)),   # a NULL department: TRIM(NULL) is NULL and = NULL is not true, as ux.department='' (the whole-unit arm) is separate
    ('get_calib_rule', '_setting("calib_tol_people", None) or DEFAULT_CALIB_TOL_PEOPLE', '_setting("calib_tol_people", None) or 0', ('pc-tol-people-blank',)),   # a blank value read as 0 gives max(1, 0) = 1, and the default is 1
    ('get_calib_rule', '_setting("calib_tol_people", None) or DEFAULT_CALIB_TOL_PEOPLE', '_setting("calib_tol_people", None)', ('pc-tol-people-blank',)),   # a blank value: float('') raises ValueError and the except returns the same default
    ('_tb_round_perf_curve', '_calib_over_framework(gaps, n) if n else {}', '_calib_over_framework(gaps, n)', ('pc-empty',)),   # with no people every gap is 0 (direct call: the target of 0 people is 0 in every band), and |0| never exceeds a tolerance of 0 or more, so the breach map is {} either way
)


# CLOSURE_ONLY: equal on every case (the BU, Group and Chair modes are seams here, all False, so a non-bgceo scope cannot reach the line) but
# different on a direct call that hands the function such a scope. (name, old, new, guards, proof(ns) -> the result to compare)
def _proof_st_tier(ns):
    ns["_journey_talent_box_scope"] = lambda db, u, **kw: ("buceo", {"bg": "BGA"}, {"business_group": "BGA", "period": {"id": 7}})
    ns["_journey_talent_box_company"] = lambda: "CoA"
    ns["_tb_round_bg_view"] = lambda db, u, ctx, co: {"tab": "2", "all_locked": False, "unit": None, "_marks": {}, "open_n": 1, "lock_by": ""}
    return ns["_tb_round_steps"](None, {"id": 3})


def _proof_br_due(ns):   # a unit in 'waiting' never reaches the brief (_tb_round_pushed shows open / due / locked only): handed one directly, the mutant calls it closed
    v = {"label": "Alpha", "state": "waiting", "forecast": "85%", "actual": "62%", "before": "Normal", "after": "Positive", "due": "Wed 9 Dec", "locked": "Tue 8 Dec"}
    return ns["_tb_round_brief"]({"round2": {"units": [v], "unit": v, "tab": "2"}})


def _proof_pk_group(ns):   # the Group Chief's scope ('group') is unreachable while _tb_group_mode is pinned False
    ns["_journey_talent_box_scope"] = lambda db, u, **kw: ("group", {"group_id": 1}, {"population": [], "period": {"id": 7}, "business_group": "BGA",
                                                                                      "pm_session": None, "pot_session": None})
    ns["_tb_companies"] = lambda ctx: ["CoA"]
    ns["_tb_bu_locks"] = lambda db, pid, bg: set()
    return ns["_tb_pick_company"]("CoZ")


def _two_tiers(ns, abort_first):
    from yearend_3b1 import FakeHTTPException
    ns["calibration_tier_of"] = lambda db, u: [("bgceo", "BGA"), ("bgceo", "BGB")]
    seen = []

    def resolve(db, u, tier, admin_view=False, **kw):
        seen.append(kw.get("bg"))
        if abort_first and len(seen) == 1:
            raise FakeHTTPException()
        return {"population": [{"id": 1, "company": "CoA"}], "period": {"id": 7}, "business_group": kw.get("bg")}
    ns["_talent_box_resolve"] = resolve
    ns["_req"]["cache"] = {}
    db = ns["get_db"]()
    return ns["_jtb_scope_raw"](db, yearend_2.user(db, 3)), seen


def _proof_jr_break(ns):   # one BG CEO seat per person here (calibration_tier_of is a seam): with two, the first resolvable seat wins and the loop stops
    return _two_tiers(ns, False)


def _proof_jr_continue(ns):   # a refused first seat moves on to the next
    return _two_tiers(ns, True)


CLOSURE_ONLY = (
    ('_tb_round_steps', 'if not sc or sc[0] != "bgceo":', 'if not sc:', ('st-tier',), _proof_st_tier),
    ('_tb_round_brief', 'elif on["state"] == "due":', 'elif on["state"] != "locked":', ('br-due',), _proof_br_due),
    ('_tb_pick_company', 'if sc[0] == "group":', 'if False:', ('pk-group',), _proof_pk_group),
    ('_jtb_scope_raw', 'out = ("bgceo", {"bg": key}, ctx)\n                break', 'out = ("bgceo", {"bg": key}, ctx)', ('jr-break',), _proof_jr_break),
    ('_jtb_scope_raw', 'except HTTPException:\n                continue', 'except HTTPException:\n                break', ('jr-continue',), _proof_jr_continue),
)

# Tags that falsify no text of their own: the positive "it works" tags and the gates that live in a shim or an earlier slice.
DOCUMENTARY = {
    # Cases kept for the fixture only: the line they exercise has no mutant that changes a result (each is proven equivalent or
    # lives in a def or in Python itself that this oracle does not load: a missing period or group matches no row and the
    # list is filtered after; an empty release list, a blank day and the rounding of the half cents are Python's own).
    "doc-rb-release-none", "doc-day-on-year", "doc-pu-other-period", "doc-pu-unknown-bg", "doc-bv-other-bg-ctx", "doc-bv-r1-day-none",
    # the no-mark and empty-card paths of the Round 1 record: the loops are vacuous there, and every mutant of the branches around them is tagged a1-mark-complete, a1-cell-known, a1-key-int, a1-counts
    "a1-no-mark", "a1-empty",
    # positive cases of the real population and scope rules: the ordinary participant stays in, a population with no one has no unit, an open box shows
    "rb-pop-incl", "rb-pop-none", "hid-open", "gate-all-open"}

MUTANTS = (
    *many(R1, "int(i) for i in (round_ids or [])", "i for i in (round_ids or [])", "r1-int"),
    *many(UV, '_tb_round_day(on=x["due_on"]) if x["due_on"] else ""', '_tb_round_day(x["due_on"]) if x["due_on"] else ""', "uv-due"),
    *many(RB, "WHERE business_group=? AND role!='admin'", "WHERE business_group!=? AND role!='admin'", "rb-bg-none"),
    *many(RB, "all(m in locks for m in ms)", "any(m in locks for m in ms)", "rb-join-lock-all"),
    *many(RB, "\"bg_locked\": whole or all(m in locks for m in ms)", "\"bg_locked\": all(m in locks for m in ms)", "rb-whole"),
    *many(RB, "sum(counts_of.get(m, 0) for m in ms)", "len(ms)", "rb-people"),
    *many(DAY, "if on:\n            return", "if on and not raw_utc:\n            return", "day-on-first"),
    *many(BV, "r1_day = r1_day or _tb_round_day(rec[\"round\"].get(\"r1_taken_at\"))", "r1_day = \"\"", "bv-r1-day"),
    *many(PU, "x[\"mode\"] == \"bgceo\" and x[\"state\"] in TB_ROUND_STATES_SHOWN]", "x[\"mode\"] == \"bgceo\"]", "pu-units"),
    # _tb_rounds_for_bg: the population
    *many(RB, "role!='admin'", "role!='zzz'", "rb-pop-admin"),
    *many(RB, "AND COALESCE(company,'')!='' AND \"", "AND 1=1 AND \"", "rb-pop-nocompany"),
    *many(RB, '" AND " + bgceo_box_sql()', '" AND 1=1"', "rb-pop-bgceo-seat"),
    *many(RB, '+ calibration_population_sql() +', '+ "1=1" +', "rb-pop-left"),
    *many(RB, "WHERE business_group=? AND role", "WHERE business_group IS NOT ? AND role", "rb-bg-key"),
    *many(RB, "WHERE period_id=? AND business_group=?\", (period_id, bg))}", "WHERE business_group=?\", (bg,))}", "rb-round-period"),
    *many(RB, "WHERE cycle_id=? AND business_group=? AND COALESCE(company,'')!=''\",\n        (period_id, bg))", "WHERE business_group=? AND COALESCE(company,'')!=''\",\n        (bg,))", "rb-pat-scope"),
    *many(RB, "(period_id, bg))}\n    rounds", "(cid, bg))}\n    rounds", "rb-pat"),
    # whole-BG lock
    *many(RB, "all(db.execute", "any(db.execute", "rb-whole-both"),
    *many(RB, "(period_id if t == \"pm_calibration_sessions\" else cid, bg)", "(cid if t == \"pm_calibration_sessions\" else period_id, bg)", "rb-whole-cycle"),
    *many(RB, "tier='bgceo' AND scope_key=?", "scope_key=?", "rb-whole-tier"),
    *many(RB, "AND scope_key=? AND", "AND ? IS NOT NULL AND", "rb-whole-key"),
    *many(RB, "locked_at IS NOT NULL\" % t", "1=1\" % t", "rb-whole-locked"),
    *many(RB, 'or all(m in locks for m in ms)', 'or any(m in locks for m in ms)', "rb-bu-lock"),
    *many(RB, 'locks = _tb_bu_locks(db, period_id, bg)', 'locks = _tb_bu_locks(db, period_id, bg) if False else set()', "rb-bu-lock-scope"),
    # releases
    *many(RB, "for tbl in (\"leader_releases\", \"result_releases\", \"talent_releases\"):", "for tbl in (\"result_releases\", \"talent_releases\"):", "rb-rel-leader"),
    *many(RB, "for tbl in (\"leader_releases\", \"result_releases\", \"talent_releases\"):", "for tbl in (\"leader_releases\", \"talent_releases\"):", "rb-rel-result"),
    *many(RB, "for tbl in (\"leader_releases\", \"result_releases\", \"talent_releases\"):", "for tbl in (\"leader_releases\", \"result_releases\"):", "rb-rel-talent"),
    *many(RB, "(period_id, cid, bg))}", "(period_id, period_id, bg))}", "rb-rel-cycles"),
    *many(RB, "u.business_group=?\" % tbl", "u.business_group IS NOT ?\" % tbl", "rb-rel-bg"),
    *many(RB, "released\": any(m in rel_cos for m in ms)", "released\": all(m in rel_cos for m in ms)", "rb-join-release"),
    # joins
    *many(RB, "_tb_round_group(db, cid or period_id, bg, co)", "_tb_round_group(db, period_id, bg, co)", "rb-join-cycle-id"),
    *many(RB, "_tb_round_group(db, cid or period_id, bg, co)", "_tb_round_group(db, cid, bg, co)", "rb-cycle-fallback"),
    *many(RB, "if grp[\"lead\"] in seen:\n            continue", "if False:\n            continue", "rb-join-seen"),
    *many(RB, "r0 = rs[0] if rs and len(rs) == len(ms) else None", "r0 = rs[0] if rs else None", "rb-join-r0"),
    *many(RB, "\"company\": grp[\"follow\"]", "\"company\": grp[\"lead\"]", "rb-join-follow"),
    *many(RB, "sum(counts_of.get(m, 0) for m in ms)", "counts_of.get(co, 0)", "rb-join-people"),
    *many(RB, "forecast_text\": _tb_round_pct(figs(\"forecast_pct\") if r0 else pat.get(grp[\"follow\"]))", "forecast_text\": _tb_round_pct(figs(\"forecast_pct\") if r0 else pat.get(grp[\"lead\"]))", "rb-join-follow"),
    # figures
    *many(RB, "figs(\"forecast_pct\") if r0 else pat.get(grp[\"follow\"])", "pat.get(grp[\"follow\"])", "rb-forecast-text"),
    *many(RB, "if r0 and figs(\"actual_pct\") is not None else \"\"", "if r0 else \"\"", "rb-actual-none"),
    *many(RB, "if r0 and figs(\"actual_pct\") is not None else \"\"", "if r0 and figs(\"actual_pct\") else \"\"", "rb-actual-text"),
    *many(RB, "\"pat_pct\": pat.get(grp[\"follow\"])", "\"pat_pct\": figs(\"forecast_pct\")", "rb-pat"),
    *many(RB, "PAT_CURVE_SHORT.get(figs(\"curve_before\") or \"\", \"\")", "PAT_CURVE_SHORT.get(figs(\"curve_before\") or \"normal\", \"\")", "rb-curve-null"),
    *many(RB, "PAT_CURVE_SHORT.get(figs(\"curve_after\") or \"\", \"\")", "PAT_CURVE_SHORT.get(figs(\"curve_after\") or \"normal\", \"\")", "rb-curve-null"),
    *many(RB, "bool(r0 and r0[\"actual_pct\"] is not None and", "bool(r0 and", "rb-actual-none"),
    *many(RB, "(r0[\"curve_before\"] or \"normal\") != (r0[\"curve_after\"] or \"normal\")", "r0[\"curve_before\"] != r0[\"curve_after\"]", "rb-shifted-null"),
    *many(RB, "(r0[\"curve_before\"] or \"normal\") != (r0[\"curve_after\"] or \"normal\")", "(r0[\"curve_before\"] or \"normal\") == (r0[\"curve_after\"] or \"normal\")", "rb-shifted"),
    *many(RB, "\"cleared_bg_lock\": bool(figs(\"cleared_bg_lock\"))", "\"cleared_bg_lock\": figs(\"cleared_bg_lock\")", "rb-cleared"),
    *many(RB, "\"emailed_at\": figs(\"emailed_at\"), \"reminded_at\": figs(\"reminded_at\")", "\"emailed_at\": figs(\"reminded_at\"), \"reminded_at\": figs(\"emailed_at\")", "rb-flags"),
    *many(RB, "(_myt(due) or \"\")[:10] if due else \"\"", "(due or \"\")[:10] if due else \"\"", "rb-due-myt"),
    *many(RB, "_late_disp(due).split(\",\")[0] if due else \"\"", "_late_disp(due) if due else \"\"", "rb-due"),
    *many(RB, "for x in units if x[\"state\"] in (\"waiting\", \"open\", \"due\")", "for x in units if x[\"state\"] in (\"open\", \"due\")", "rb-hold"),
    *many(RB, "for x in units if x[\"state\"] in (\"waiting\", \"open\", \"due\")", "for x in units if x[\"state\"] in (\"waiting\", \"open\", \"due\", \"locked\")", "rb-hold"),
    *many(RB, "cnt[x[\"state\"]] = cnt.get(x[\"state\"], 0) + 1", "cnt[x[\"state\"]] = 1", "rb-counts"),
    *many(RB, "\"locked_at\": figs(\"locked_at\")", "\"locked_at\": figs(\"opened_at\")", "rb-states"),
    *many(RB, "\"label\": _tb_round_label(bg, grp[\"lead\"])", "\"label\": grp[\"lead\"]", "rb-label"),
    # open pushed
    *many(OP, 'r["mode"] == "bgceo" and r["state"] == "open"', 'r["state"] == "open"', "op-bgceo-open"),
    *many(OP, 'r["mode"] == "bgceo" and r["state"] == "open"', 'r["mode"] == "bgceo"', "op-bgceo-open"),
    # round 1 view
    *many(R1, "if m[\"round_id\"] in out:", "if True:", "r1-orphan-marks"),
    *many(R1, "\"category\": m[\"category\"]}", "\"category\": m[\"pot_band\"]}", "r1-marks"),
    *many(R1, "{\"perf\": m[\"perf_band\"], \"pot\": m[\"pot_band\"],", "{\"perf\": m[\"pot_band\"], \"pot\": m[\"perf_band\"],", "r1-marks"),
    *many(R1, "{r[\"id\"]: {\"round\": dict(r), \"marks\": {}}", "{r[\"id\"]: {\"round\": {}, \"marks\": {}}", "r1-ids"),
    # day
    *many(DAY, "if on:\n            return", "if False:\n            return", "day-on"),
    *many(DAY, "str(on)[:10]", "str(on)", "day-on-slice"),
    *many(DAY, "except ValueError:", "except KeyError:", "day-on-bad"),
    *many(DAY, "%a %-d %b\")\n        t =", "%a %d %b\")\n        t =", "day-on-nopad"),
    *many(DAY, "(t + timedelta(hours=8))", "(t + timedelta(hours=7))", "day-raw-8h"),
    *many(DAY, "(t + timedelta(hours=8))", "t", "day-raw"),
    *many(DAY, "if t else \"\"", "if t else \"-\"", "day-raw-parse"),
    # pushed
    *many(PU, "cache = _req_cache() if has_request_context() else {}", "cache = _req_cache()", "pu-cache-context"),
    *many(PU, "ck = (\"_tb_pushed\", pid, bg)", "ck = (\"_tb_pushed\", pid)", "pu-cache-key"),
    *many(PU, "ck = (\"_tb_pushed\", pid, bg)", "ck = (\"_tb_pushed\", bg)", "pu-cache-key"),
    *many(PU, "if ck in cache:\n        return cache[ck]", "if False:\n        return cache[ck]", "pu-cache"),
    *many(PU, 'x["mode"] == "bgceo" and x["state"] in TB_ROUND_STATES_SHOWN', 'x["state"] in TB_ROUND_STATES_SHOWN', "pu-mode"),
    *many(PU, 'x["mode"] == "bgceo" and x["state"] in TB_ROUND_STATES_SHOWN', 'x["mode"] == "bgceo"', "pu-shown"),
    # unit view
    *many(UV, "\"members\": list(x[\"members\"])", "\"members\": x[\"members\"][:1]", "uv-fields"),
    *many(UV, "\"forecast\": x[\"forecast_text\"], \"actual\": x[\"actual_text\"]", "\"forecast\": x[\"actual_text\"], \"actual\": x[\"forecast_text\"]", "uv-fields"),
    *many(UV, "x[\"curve_before\"] or \"normal\"", "x[\"curve_before\"] or \"\"", "uv-key-default"),
    *many(UV, "x[\"curve_after\"] or \"normal\"", "x[\"curve_after\"] or \"\"", "uv-key-default"),
    *many(UV, "_tb_round_day(x[\"locked_at\"]) if x[\"locked_at\"] else \"\"", "_tb_round_day(on=x[\"locked_at\"]) if x[\"locked_at\"] else \"\"", "uv-locked"),
    *many(UV, "\"round_ids\": list(x[\"round_ids\"])", "\"round_ids\": []", "uv-fields"),
    # bg view
    *many(BV, 'unit_co and (unit_co == v["key"] or unit_co in v["members"])', "True", "bv-on-miss"),
    *many(PU, "cache[ck] = out\n    return out", "if out:\n        cache[ck] = out\n    return out", "pu-cache-empty"),
    *many(OP, "_tb_round_open_units(db, period_id, bg)", '_tb_round_open_units(db, period_id, "BGA")', "op-bg"),
    *many(BV, "if not is_bgceo_of(u, bg):\n        return None", "if False:\n        return None", "bv-seat"),
    *many(BV, "if not pushed:\n        return None", "if False:\n        return None", "bv-none"),
    *many(BV, "bg, pid = ctx[\"business_group\"], ctx[\"period\"][\"id\"]", "bg, pid = ctx[\"business_group\"], ctx[\"period\"][\"id\"] + 1", "bv-period"),
    *many(BV, "unit_co == v[\"key\"] or unit_co in v[\"members\"]", "unit_co == v[\"key\"]", "bv-on-member"),
    *many(BV, "marks.update(rec[\"marks\"])", "marks = rec[\"marks\"]", "bv-marks-merge"),
    *many(BV, "r1_day = r1_day or _tb_round_day(rec[\"round\"].get(\"r1_taken_at\"))", "r1_day = _tb_round_day(rec[\"round\"].get(\"r1_taken_at\"))", "bv-r1-day-first"),
    *many(BV, "has_request_context() and (", "(", "bv-tab-needs-request"),
    *many(BV, "(request.values.get(\"rtab\") or \"\").strip() == \"1\"", "(request.values.get(\"rtab\") or \"\") == \"1\"", "bv-tab-strip"),
    *many(BV, "(want1 and on and marks)", "(want1 and on)", "bv-tab-needs-marks"),
    *many(BV, "\"1\" if (want1 and on and marks) else \"2\"", "\"2\" if (want1 and on and marks) else \"1\"", "bv-tab1"),
    *many(BV, "\"open_n\": len(opens)", "\"open_n\": len(views)", "bv-counts"),
    *many(BV, "if v[\"state\"] == \"due\")", "if v[\"state\"] == \"open\")", "bv-counts"),
    *many(BV, "if v[\"state\"] == \"locked\")", "if v[\"state\"] != \"open\")", "bv-counts"),
    *many(BV, "all(v[\"state\"] == \"locked\" for v in views)", "any(v[\"state\"] == \"locked\" for v in views)", "bv-all-locked"),
    *many(BV, "min((v[\"due_on\"] for v in opens if v[\"due_on\"]), default=\"\")", "max((v[\"due_on\"] for v in opens if v[\"due_on\"]), default=\"\")", "bv-lock-by"),
    *many(BV, "for v in opens if v[\"due_on\"]", "for v in views if v[\"due_on\"]", "bv-lock-by"),
    *many(BV, "bool(on and on[\"state\"] == \"open\" and not fit_off)", "bool(on and on[\"state\"] == \"open\")", "bv-fit-off"),
    *many(BV, "bool(on and on[\"state\"] == \"open\" and not fit_off)", "bool(on and not fit_off)", "bv-can-suggest"),
    *many(BV, "on[\"state\"] in (\"due\", \"locked\")", "on[\"state\"] == \"locked\"", "bv-readonly"),
    *many(BV, "\"suggest_url\": url_for(\"tb_round_suggest\"), \"apply_url\": url_for(\"tb_round_apply\")", "\"suggest_url\": url_for(\"tb_round_apply\"), \"apply_url\": url_for(\"tb_round_suggest\")", "bv-urls"),
    *many(BV, "\"r1_day\": r1_day, \"bg\": bg", "\"r1_day\": r1_day, \"bg\": \"\"", "bv-view"),
    # steps
    *many(ST, "if not sc or sc[0] != \"bgceo\":", "if sc[0] != \"bgceo\":", "st-scope"),
    *many(ST, "if not r2:\n        return None", "if False:\n        return None", "st-none"),
    *many(ST, "\"tab\": r2[\"tab\"]", "\"tab\": \"2\"", "st-tab"),
    *many(ST, "\"r2_done\": r2[\"all_locked\"]", "\"r2_done\": False", "st-r2-done"),
    *many(ST, "bool(r2[\"unit\"] and r2[\"_marks\"])", "bool(r2[\"unit\"])", "st-has-r1"),
    *many(ST, "_tb_round_day(on=r2[\"lock_by\"]) if r2[\"lock_by\"] else \"\"", "r2[\"lock_by\"]", "st-lock-by"),
    *many(ST, "\"open_n\": r2[\"open_n\"]", "\"open_n\": 0", "st-steps"),
    *many(ST, "_tb_round_bg_view(db, u, sc[2], _journey_talent_box_company())", "_tb_round_bg_view(db, u, sc[2], None)", "st-has-r1"),
    # perf curve
    *many(PC, "PM_DIST_CURVES.get(key) or PM_DIST_CURVES[\"normal\"]", "PM_DIST_CURVES[\"normal\"]", "pc-curve-key"),
    *many(PC, "n = sum(pd.values())", "n = sum(pd.values()) + 1", "pc-total"),
    *many(PC, "\"tolerance\": calib_tolerance(n)", "\"tolerance\": 1", "pc-tol"),
    *many(PC, "\"tol_size\": calib_tol_size(n)", "\"tol_size\": None", "pc-tol-size"),
    *many(PC, "_calib_over_framework(gaps, n) if n else {}", "{}", "pc-breaches"),
    *many(PC, "PM_CURVE_LABELS[key][0]", "PM_CURVE_LABELS[\"normal\"][0]", "pc-key-label"),
    *many(PC, "\"entered\": pct is not None", "\"entered\": bool(pct)", "pc-entered"),
    *many(PC, "\"pct\": pct", "\"pct\": 0", "pc-fields"),
    *many(PC, "\"scope\": \"company\"", "\"scope\": \"bg\"", "pc-fields"),
    *many(PC, "\"gaps\": gaps", "\"gaps\": {}", "pc-gaps"),
    *many(PC, "list(PM_BAND_ORDER)", "list(reversed(PM_BAND_ORDER))", "pc-fields"),
    # words
    *many(PW, "v[\"forecast\"] or \"not entered\"", "v[\"forecast\"]", "pw-forecast-default"),
    *many(PW, "(v[\"before\"] or \"Normal\")", "(v[\"before\"])", "pw-before-default"),
    *many(PW, "v[\"actual\"] or \"not entered\"", "v[\"actual\"]", "pw-actual-default"),
    *many(PW, "(v[\"after\"] or \"Normal\")", "(v[\"after\"])", "pw-after-default"),
    *many(PW, "PAT %s forecast (%s curve) to %s actual (%s curve)", "PAT %s forecast (%s curve) to %s actual (%s)", "pw-words"),
    *many(BR, "if not r2:\n        return \"\"", "if False:\n        return \"\"", "br-empty"),
    *many(BR, "(\"open, lock by %s\" % v[\"due\"]) if st == \"open\"", "(\"open, lock by %s\" % v[\"locked\"]) if st == \"open\"", "br-open"),
    *many(BR, "if st == \"open\" else\n", "if st != \"open\" else\n", "br-units-count"),
    *many(BR, "% (len(r2[\"units\"]), \"; \".join(lines))", "% (len(r2[\"units\"]) + 1, \"; \".join(lines))", "br-units-count"),
    *many(BR, "\"closed on %s: Group People finish it, you can read it but not move anyone\" % v[\"due\"]", "\"closed on %s: Group People finish it, you can read it but not move anyone\" % v[\"locked\"]", "br-due"),
    *many(BR, "(v[\"locked\"] or \"the day\")", "(v[\"locked\"])", "br-locked-default"),
    *many(BR, "\"locked by you on %s (round 2 is final)\"", "\"locked by you on %s (round 1 is final)\"", "br-locked"),
    *many(BR, "if r2.get(\"tab\") == \"1\":", "if r2.get(\"tab\") != \"2\":", "br-tab-default"),
    *many(BR, "if r2.get(\"tab\") == \"1\":", "if True:", "br-tab1"),
    *many(BR, "on[\"before\"] or \"Normal\"", "on[\"before\"]", "br-tab1-normal"),
    *many(BR, "if r2.get(\"r1_day\") else \"\"", "if True else \"\"", "br-r1-day"),
    *many(BR, "\"ON SCREEN NOW: %s, Calibration round 2, OPEN: %s.", "\"ON SCREEN NOW: %s, Calibration round 2, CLOSED: %s.", "br-open"),
    *many(BR, "on[\"locked\"] or \"the day\"", "on[\"locked\"]", "br-locked-default"),
    *many(BR, "    if on:\n        if r2.get", "    if True:\n        if r2.get", "br-off-unit"),
    *many(BR, "r2 = (ov or {}).get(\"round2\")\n    if not r2:\n        return \"\"\n    lines", "r2 = (ov or {}).get(\"round2\")\n    if not r2:\n        return \"x\"\n    lines", "br-empty"),
    # say
    *many(SY, "if not r2:\n        return \"\"\n    on", "if False:\n        return \"\"\n    on", "sy-empty"),
    *many(SY, "\"one of your business units\" if n == 1 else", "\"%d of your business units\" % n if n == 1 else", "sy-one"),
    *many(SY, "\"it\" if n == 1 else \"them\"", "\"them\" if n == 1 else \"it\"", "sy-many"),
    *many(SY, "if on[\"state\"] == \"locked\":", "if on[\"state\"] != \"locked\":", "sy-locked"),
    *many(SY, "if on[\"state\"] == \"due\":", "if on[\"state\"] != \"due\":", "sy-due"),
    *many(SY, "on[\"actual\"] or \"not entered\", on[\"forecast\"] or \"not entered\"", "on[\"actual\"], on[\"forecast\"]", "sy-open-default"),
    *many(SY, "on[\"before\"] or \"Normal\", on[\"after\"] or \"Normal\"", "on[\"before\"], on[\"after\"]", "sy-open-default"),
    *many(SY, "% (on[\"label\"], on[\"actual\"] or", "% (on[\"label\"], on[\"forecast\"] or", "sy-open"),
    *many(SY, "closed on %s: Group People finish it, so the box is read only.\" % (on[\"label\"], on[\"due\"])", "closed on %s: Group People finish it, so the box is read only.\" % (on[\"label\"], on[\"locked\"])", "sy-due"),
    *many(SY, "it replaces round 1 (%s).\" % (on[\"label\"], _tb_round_pat_words(on))", "it replaces round 1 (%s).\" % (on[\"label\"], on[\"label\"])", "sy-locked"),
    # curve dict
    *many(CD, "n = sum(dist.values())", "n = len(dist)", "cd-total"),
    *many(CD, "_calib_over_framework(gaps, n) if n else {}", "_calib_over_framework(gaps, n)", "cd-breach-empty"),
    *many(CD, "\"tolerance\": calib_tolerance(n)", "\"tolerance\": 1", "cd-breach"),
    *many(CD, "\"tol_size\": calib_tol_size(n)", "\"tol_size\": None", "cd-tol-size"),
    *many(CD, "\"curve\": {\"label\": label}", "\"curve\": {\"label\": \"\"}", "cd-fields"),
    # initials
    *many(INI, "str(name or \"\")", "str(name)", "in-initials"),
    *many(INI, "x[:1].isalpha() and x[:1].isascii()", "x[:1].isalpha()", "in-initials"),
    *many(INI, "x[:1].isalpha() and", "x[:1] and", "in-initials"),
    *many(INI, "(w[-1][0] if len(w) > 1 else \"\")", "(w[0][0] if len(w) > 1 else \"\")", "in-initials"),
    *many(INI, "(w[0][0] + (w[-1][0] if len(w) > 1 else \"\")).upper()", "(w[0][0] + (w[-1][0] if len(w) > 1 else \"\"))", "in-initials"),
    *many(INI, "if not w:\n        return \"?\"", "if not w:\n        return \"\"", "in-initials"),
    # as round1
    *many(A1, "in cells:\n            key =", "in cells or True:\n            key =", "a1-cell-known"),
    *many(A1, "marks.get(p[\"id\"])", "marks.get(str(p[\"id\"]))", "a1-key-int"),
    *many(A1, "category=mk[\"category\"] or p[\"category\"]", "category=mk[\"category\"]", "a1-category-fallback"),
    *many(A1, "perf=mk[\"perf\"], pot=mk[\"pot\"]", "perf=p[\"perf\"], pot=p[\"pot\"]", "a1-place"),
    *many(A1, "dict(p, moved=False, up=False, from_cat=\"\", from_key=\"\")", "dict(p, moved=p[\"moved\"], up=False, from_cat=\"\", from_key=\"\")", "a1-reset-moved"),
    *many(A1, "dict(p, moved=False, up=False, from_cat=\"\", from_key=\"\")", "dict(p, moved=False, up=p[\"up\"], from_cat=\"\", from_key=\"\")", "a1-reset-moved"),
    *many(A1, "dict(p, moved=False, up=False, from_cat=\"\", from_key=\"\")", "dict(p, moved=False, up=False, from_cat=p[\"from_cat\"], from_key=\"\")", "a1-reset-moved"),
    *many(A1, "dict(p, moved=False, up=False, from_cat=\"\", from_key=\"\")", "dict(p, moved=False, up=False, from_cat=\"\", from_key=p[\"from_key\"])", "a1-reset-moved"),
    *many(A1, "c[\"n\"], c[\"moved\"] = len(c[\"people\"]), 0", "c[\"n\"], c[\"moved\"] = len(c[\"people\"]), c[\"moved\"]", "a1-counts"),
    *many(A1, "c[\"n\"], c[\"moved\"] = len(c[\"people\"]), 0", "c[\"n\"], c[\"moved\"] = len(c[\"people\"]) + 0 * 1, 1", "a1-counts"),
    *many(A1, "c[\"people\"][:4]", "c[\"people\"][:3]", "a1-faces"),
    *many(A1, "c[\"people\"][:4]", "c[\"people\"][:5]", "a1-faces"),
    *many(A1, "if c[\"pot\"] == rw[\"key\"])", "if c[\"col\"] == rw[\"key\"])", "a1-rows"),
    *many(A1, "if c[\"col\"] == cl[\"key\"])", "if c[\"pot\"] == cl[\"key\"])", "a1-cols"),
    *many(A1, "payload[\"moved_n\"] = 0", "payload[\"moved_n\"] = payload[\"moved_n\"]", "a1-counts"),
    *many(A1, "pd[p[\"perf\"]] += 1", "pd[p[\"perf\"]] += 2", "a1-bands"),
    *many(A1, "qd[p[\"pot\"]] += 1", "qd[p[\"pot\"]] += 2", "a1-bands"),
    *many(A1, "key = ru[\"curve_before\"] or \"normal\"", "key = ru[\"curve_before\"] or \"positive\"", "a1-key-default"),
    *many(A1, "\"scope\": live.get(\"scope\")", "\"scope\": \"company\"", "a1-scope"),
    *many(A1, "\"entered\": ru[\"forecast_pct\"] is not None", "\"entered\": bool(ru[\"forecast_pct\"])", "a1-entered"),
    *many(A1, "payload[\"pat\"] = ru[\"forecast_pct\"]", "payload[\"pat\"] = None", "a1-pat"),
    *many(A1, "\"15-70-15\"", "\"15-70\"", "a1-pot-curve"),
    *many(A1, "PM_DIST_CURVES[key], PM_BAND_ORDER, PM_LABEL_NAMES", "PM_DIST_CURVES[\"normal\"], PM_BAND_ORDER, PM_LABEL_NAMES", "a1-perf-curve"),
    # the real participant rule (calibration_population_sql / participant_sql and what they read)
    *many(CP, "AND {p}is_demo=0", "AND 1=1", "rb-pop-demo"),
    *many(NO, "!='H'", "!='ZZ'", "rb-pop-grade-h"),
    *many(PS, "AND NOT {offline_part_sql(prefix)}", "AND 1=1", "rb-pop-offline"),
    *many(OF, "AND ofp.scope='pmtm' ", "AND 1=1 ", "rb-pop-offline-status"),
    *many(OF, "AND ofp.status='current'", "AND 1=1", "rb-pop-offline-status"),
    *many(PS, "AND cp.mode='remove'", "AND cp.mode='zzz'", "rb-pop-removed"),
    *many(PS, "AND cp.mode='add') OR", "AND cp.mode='zzz') OR", "rb-pop-add"),
    *many(UA, "WHEN {p}user_role_id IS NOT NULL THEN {p}user_role_id IN {m} ", "WHEN 0 THEN 0 ", "rb-pop-role-given"),
    *many(UA, "WHEN {urole_confirmed_sql(prefix)} THEN", "WHEN 1 THEN", "rb-pop-role"),
    *many(UA, "ELSE (SELECT id FROM user_roles WHERE builtin='basic') IN {m} END", "ELSE 1 END", "rb-pop-role"),
    *many(UC, "<= date('now', '+8 hours')", "<= '9999'", "rb-pop-role"),
    # the real tolerance rule
    *many(CT, "return min(tol, n)", "return tol", "pc-tol-cap"),
    *many(CT, 'if r["mode"] == "size":', 'if r["mode"] == "zzz":', "pc-tol-size"),
    *many(GR, '"people": max(1, people)', '"people": people', "pc-tol-floor"),
    *many(GR, "or DEFAULT_CALIB_TOL_PEOPLE))", "or 5))", "pc-tol-default"),
    *many(CT, 'tol = r["people"] if r["mode"] == "people" else talent_move_allowance(n, r["pct"])', 'tol = r["people"]', "pc-tol-percent"),
    *many(GR, '"mode": mode if mode in CALIB_TOL_MODES else "people"', '"mode": mode', "pc-tol-mode-fallback"),
    *many(GR, 'if mode == "size" and rules is None:', "if False:", "pc-tol-size-mode"),
    *many(CS, 'if n and get_calib_rule()["mode"] == "size" else None', "if n else None", "pc-tol-size-mode"),
    # fix round 4 (Opus review 12 Dec): the cycle's minimum grade, its unit exclusions, the service switch, Grade H and a blank confirmation date
    *many(MG, "{mg} IS NULL OR COALESCE(", "1=1 OR COALESCE(", "rb-pop-min-grade"),
    *many(MG, ">= {mg}, 0))", "> {mg}, 0))", "rb-pop-min-grade"),
    *many(MG, ">= {mg}, 0))", ">= {mg}, 1))", "rb-pop-min-grade"),
    *many(MG, "{mg} IS NULL OR COALESCE(", "{mg} IS NULL AND COALESCE(", "rb-pop-min-grade-none"),
    *many(CY, "{min_grade_sql(prefix)} AND NOT", "1 AND NOT", "rb-pop-min-grade"),
    *many(GN, "IN ('integer','real')", "IN ('integer')", "rb-pop-min-grade"),
    *many(GN, "NOT GLOB '*[^0-9]*'", "NOT GLOB 'zz'", "rb-pop-min-grade"),
    *many(CY, "AND NOT {unit_out_sql(prefix)}", "AND 1", "rb-pop-unit-out"),
    *many(UO, "ux.cycle_id=(SELECT id FROM cycles WHERE is_active=1)", "1=1", "rb-pop-unit-out"),
    *many(UO, "ux.business_group={p}business_group", "1=1", "rb-pop-unit-out"),
    *many(UO, "ux.company={p}company", "1=1", "rb-pop-unit-out"),
    *many(UO, "(ux.department=''", "(0", "rb-pop-unit-out"),
    *many(UO, "ux.department=TRIM(COALESCE({p}department,''))", "ux.department={p}department", "rb-pop-unit-out"),
    *many(UO, "ux.department=TRIM(COALESCE({p}department,''))", "ux.department=COALESCE({p}department,'')", "rb-pop-unit-out"),
    *many(UC, "years_of_service, 0) > 1 AND", "years_of_service, 0) > 3 AND", "rb-pop-service"),
    *many(UC, "years_of_service, 0) > 1 AND", "years_of_service, 0) > 0 AND", "rb-pop-service"),
    *many(UC, "AND EXISTS (SELECT 1 FROM app_settings", "AND NOT EXISTS (SELECT 1 FROM app_settings", "rb-pop-service"),
    *many(UC, "AND EXISTS (SELECT 1 FROM app_settings", "AND 1 OR EXISTS (SELECT 1 FROM app_settings", "rb-pop-service"),
    *many(UC, "AND value='1')))", "AND value!='0')))", "rb-pop-service"),
    *many(UC, "AND trim({p}confirmation_date)!='' ", "", "rb-pop-confirm-blank"),
    *many(UO, "ux.department=TRIM(COALESCE({p}department,''))", "ux.department=TRIM(COALESCE({p}department,''), ' '||char(9))", "rb-pop-trim-dept"),
    *many(UC, "AND trim({p}confirmation_date)!='' ", "AND trim({p}confirmation_date, ' '||char(9))!='' ", "rb-pop-trim-confirm"),
    *many(NO, "UPPER(TRIM(COALESCE(CAST({p}job_grade AS TEXT), '')))", "UPPER(COALESCE(CAST({p}job_grade AS TEXT), ''))", "rb-pop-grade-h-trim"),
    *many(NO, "UPPER(TRIM(COALESCE(CAST({p}job_grade AS TEXT), '')))", "TRIM(COALESCE(CAST({p}job_grade AS TEXT), ''))", "rb-pop-grade-h-trim"),
    # the tolerance settings' parsing
    *many(DP, 'else DEFAULT_CALIB_DEV_PCT\n    except', 'else 20.0\n    except', "pc-tol-pct-default"),
    *many(DP, 'except (TypeError, ValueError):\n        return DEFAULT_CALIB_DEV_PCT', 'except (TypeError, ValueError):\n        return 20.0', "pc-tol-pct-junk"),
    *many(GR, 'people = int(float(_setting("calib_tol_people", None) or DEFAULT_CALIB_TOL_PEOPLE))', 'people = round(float(_setting("calib_tol_people", None) or DEFAULT_CALIB_TOL_PEOPLE))', "pc-tol-people-float"),
    *many(GR, '(_setting("calib_tol_mode", None) or "people").strip()', '(_setting("calib_tol_mode", None) or "people")', "pc-tol-mode-strip"),
    *many(RS, "rules if rules is not None and not _tb_rules_problem(rules) else None", "rules", "pc-tol-size-bad-table"),
    *many(RS, "rules if rules is not None and not _tb_rules_problem(rules) else None", "rules if rules is not None else None", "pc-tol-size-bad-table"),
    # the real scope: hidden until the box opens, the gates, the unit pick
    *many(JS, "and not exists and", "and", "hid-exists"),
    *many(JS, 'sc[0] in ("bgceo", "group")', 'sc[0] in ("zzz",)', "hid-not-open"),
    *many(HM, "if not u or is_super(u):", "if not u:", "hid-super"),
    *many(HM, '!= "not_open":', '== "open":', "hid-window-state"),
    *many(HM, 'if quick_start_pass(db, "tb_bgceo"):', "if False:", "hid-quick-start"),
    *many(HM, 'window_closed(db, "tb_bgceo") or "The Talent Box isn\'t open yet."', '"The Talent Box isn\'t open yet."', "hid-msg"),
    *many(HM, 'window_closed(db, "tb_bgceo") or "The Talent Box isn\'t open yet."', 'window_closed(db, "tb_bgceo")', "hid-msg"),
    *many(JR, 'if _calib_assist_on(u) and cycle_module_on("tm", db) and active_pm_period(db):\n        for tier', 'if cycle_module_on("tm", db) and active_pm_period(db):\n        for tier', "gate-assist"),
    *many(JR, 'if _calib_assist_on(u) and cycle_module_on("tm", db) and active_pm_period(db):\n        for tier', 'if _calib_assist_on(u) and active_pm_period(db):\n        for tier', "gate-tm"),
    *many(JR, 'if _calib_assist_on(u) and cycle_module_on("tm", db) and active_pm_period(db):\n        for tier', 'if _calib_assist_on(u) and cycle_module_on("tm", db):\n        for tier', "gate-period"),
    *many(JC, "return _tb_pick_company(ov if", "return (ov if", "st-unit-pick"),
    *many(PK, "if want in cos:\n        return want", "if False:\n        return want", "st-unit-pick"),
    # the company pick, the scope gates, window_state (Opus re-review 12 Dec)
    *many(PK, "if not sc:\n        return want", "if False:\n        return want", "pk-no-scope"),
    *many(PK, "(None if whole else next((c for c in cos if c not in bul), None))", "next((c for c in cos if c not in bul), None)", "pk-whole"),
    *many(PK, "else next((c for c in cos if c not in bul), None)", "else next((c for c in cos), None)", "pk-next-unlocked"),
    *many(PK, 'or (cos[0] if cos else ""))', 'or "")', "pk-all-locked"),
    *many(PK, '(cos[0] if cos else "")', "cos[0]", "pk-no-units"),
    *many(JC, 'if not has_request_context():\n        return ""', 'if False:\n        return ""', "jc-no-request"),
    *many(JC, "ov if ov is not None else", "ov if ov else", "jc-cache-empty"),
    *many(JC, '_req_cache().get("_tb_company")', "None", "jc-cache-set"),
    *many(JC, '(request.values.get("company") or "").strip()', '(request.values.get("company") or "")', "jc-strip"),
    *many(JR, 'if ctx and ctx.get("population"):\n                out = ("bgceo"', 'if ctx:\n                out = ("bgceo"', "gate-pop-empty"),
    *many(JR, 'except HTTPException:\n                continue', 'except ValueError:\n                continue', "gate-resolve-abort"),
    *many(WS, "if not o and cycle_opens_by_date(db, cycle_id):", "if False:", "ws-undated-obd"),
    *many(WS, "if not o and cycle_opens_by_date(db, cycle_id):", "if cycle_opens_by_date(db, cycle_id):", "ws-dated-obd"),
    *many(WS, "if not o and cycle_opens_by_date(db, cycle_id):", "if not o:", "ws-undated-plain"),
    *many(WS, "if o and now < o:", "if False:", "ws-not-open"),
    *many(WS, 'if c and now > c:\n        return "closed"', 'if False:\n        return "closed"', "ws-closed"),
    *many(OB, 'v = bool(r and _row_get(r, "open_by_date"))', "v = False", "ws-undated-obd"),
    *many(RB, "r0 = rs[0] if rs and len(rs) == len(ms) else None", "r0 = rs[-1] if rs and len(rs) == len(ms) else None", "rb-join-lead-row"),
)


@unittest.skipUnless(HAVE, "OneHR checkout not found (set ONEHR_REPO)")
class Slice3b3b(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.src = Y.load(REPO)

    def test_fixture_rederives_exactly(self):
        got = Y.derive(self.src, CASES)
        self.assertEqual(got, EXPECTED)
        self.assertEqual(Y.provenance(self.src), FIXTURE["provenance"])

    def test_every_case_is_tagged(self):
        self.assertTrue(all(c.get("guards") for c in CASES))
        self.assertEqual(len({c["id"] for c in CASES}), len(CASES))

    def test_every_guard_is_falsified(self):
        tagged = {}
        for c in CASES:
            for g in c["guards"]:
                tagged.setdefault(g, set()).add(c["id"])
        caught, bad = set(), []
        for name, old, new, guard in MUTANTS:
            self.assertIn(guard, tagged, guard)
            self.assertEqual(self.src["app"][name][1].count(old), 1, "%s: %r must match once" % (name, old))
            got = Y.derive(self.src, CASES, (name, old, new))
            changed = {i for i in got if got[i] != EXPECTED[i]}
            crashed = {i for i in changed if isinstance(got[i], str)}
            if crashed - tagged[guard]:
                bad.append("%s %r crashes %s outside %s" % (name, old[:50], sorted(crashed - tagged[guard])[:3], guard))
            if changed & tagged[guard]:
                caught.add(guard)
            else:
                bad.append("%s %r !~ %s (changed %s)" % (name, old[:50], guard, sorted(changed)[:4]))
        for name, old, new, guards in EQUIVALENT:
            self.assertEqual(self.src["app"][name][1].count(old), 1, "%s: %r must match once" % (name, old))
            self.assertEqual(Y.derive(self.src, CASES, (name, old, new)), EXPECTED, "equivalent mutant changed a case")
            caught.update(guards)
        case0 = next(c for c in CASES if c["id"] == "st-open")
        for name, old, new, guards, proof in CLOSURE_ONLY:
            self.assertEqual(self.src["app"][name][1].count(old), 1, "%s: %r must match once" % (name, old))
            self.assertEqual(Y.derive(self.src, CASES, (name, old, new)), EXPECTED, "closure-only mutant changed a case")
            direct = []
            for mut in (None, (name, old, new)):
                db = Y.build_db(case0["world"])
                try:
                    direct.append(proof(Y.namespace(self.src, case0, db, [], mut)))
                finally:
                    db.close()
            self.assertNotEqual(direct[0], direct[1], "closure-only mutant equal on a direct call: %s" % guards[0])
            caught.update(guards)
        self.assertEqual(bad, [])
        self.assertEqual(set(tagged) - caught - DOCUMENTARY, set(), "guards with no mutant")


if __name__ == "__main__":
    unittest.main()
