"""Year-End slice 3b-1: the Talent Box Round 2 STATE and GATES (the round row's state, the unit group, the labels, the open-round
reads, the release and move gates, the lock refusals, the lock-by day, the actor) re-derive exactly from OneHR's own code, and every
guard is falsified by a mutant.

Run: python3 -m unittest scripts/onehr-parity/tests/test_yearend_3b1.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import yearend_3b1  # noqa: E402

yearend_3b1.slice_a.require_python_pin("test yearend 3b1")
REPO = os.environ.get("ONEHR_REPO", yearend_3b1.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(yearend_3b1.CASES_PATH))["cases"]
FIXTURE = json.load(open(yearend_3b1.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def many(name, old, new, *guards):
    return tuple((name, old, new, g) for g in guards)


ROW, ST, UO, OU, RM, GRP, ROWS, LAB, CTX = ("_tb_round_row", "_tb_round_state", "_tb_round_unit_open", "_tb_round_open_units",
                                           "_tb_round_remark_of", "_tb_round_group", "_tb_round_rows_of", "_tb_round_label",
                                           "_tb_round_ctx")
LKD, REL, HOLD, NOTE = "_tb_round_locked", "_tb_round_released", "_tb_round_release_hold", "_tb_round_open_note"
R1S, GPT, MG, BLR, WLR = ("_tb_r1_super_move_refusal", "_tb_r1_gp_take", "_tb_round_move_gate", "_tb_round_bgceo_lock_refusal",
                         "_tb_round_whole_lock_refusal")
DUE, ACT, CJ, BUL, BUN = "_tb_round_due_on", "_tb_round_actor", "calib_join", "_tb_bu_locks", "_talent_box_bu_label"
WH, ON, CK, MV = "_tb_r2_when", "_tb_r2_on", "_tb_r2_cell_key", "_tb_r2_moves_since_round1"

# Equivalent mutants: the edit must change NOTHING (proved in the test, over every case), each for its own reason.
EQUIVALENT = (
    # _late_disp of an unset due day is '' (_myt(None) passes None through, _late_when(None) is ''), so the `if rnd["due_at"] else ""` guard
    # in the move gate decides nothing
    (MG, 'if rnd["due_at"] else ""', 'if True else ""', ("mg-day",)),
    # _tb_round_open_units only ever yields rows with locked_at NULL, so no row reaching the loop can be in state 'locked':
    # accepting that state beside 'due' changes nothing (the real guard against a locked round is the open-units filter, ou-filter)
    (BLR, 'and r["state"] == "due"', 'and r["state"] in ("due", "locked")', ("blr-locked",)),
    # org_map(db).get(None, []) is [] (no business group is keyed None), so a blank group already falls to the same refusal
    (ACT, "if not bg or company not in org_map(db).get(bg, []):", "if company not in org_map(db).get(bg, []):", ("ac-bg",)),
    # calib_join sets curve_of = cof if cof in mem else lead, so j["curve_of"] is always one of j["members"]: the `else j["lead"]` arm of
    # _tb_round_group's follow never runs (the calib_join mutant of the same default is killed, gr-lead-default)
    (GRP, 'in j["members"] else j["lead"]', 'in j["members"] else company', ("gr-lead-default",)),
    # _talent_box_bu_label already ends `or display_company(bg, company) or company`, so `or lead` only matters for a blank lead,
    # which calib_join never returns (it needs a nonblank lead to join anything)
    (LAB, "or lead", "", ("lb-fallback",)),
    # SQLite accepts `IN ()` and matches nothing, so the early `if not ids: return False` only saves a query (the L142 mutant is killed)
    (REL, "if not ids:\n        return False", "if False:\n        return False", ("rel-empty",)),
    # _tb_round_state gives 'due' only for mode 'bgceo' (an 'admin' round is 'open' however late), so `r["state"] == "due"` implies the mode
    (BLR, 'r["mode"] == "bgceo" and r["state"] == "due"', 'r["state"] == "due"', ("blr-mode",)),
    # a locked unit with behalf already left through the `_locked and behalf` branch, so `not _locked` is True whenever behalf is truthy:
    # passing behalf=True there changes nothing (the behalf=False mutant is killed)
    (GPT, "behalf=not _locked)", "behalf=True)", ("gp-behalf-arg",)),
)

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    # _tb_round_row
    *many(ROW, "if not company:", "if False:", "row-company"),
    *many(ROW, "WHERE period_id=? AND business_group=? AND company=?", "WHERE (period_id=? OR 1=1) AND business_group=? AND company=?", "row-key"),
    *many(ROW, "AND business_group=? AND company=?", "AND (business_group=? OR 1=1) AND company=?", "row-key"),
    *many(ROW, "AND company=?", "AND (company=? OR 1=1)", "row-key"),
    # _tb_round_state
    *many(ST, 'if not row or row["actual_pct"] is None:', 'if row["actual_pct"] is None:', "st-none-row"),
    *many(ST, 'row["actual_pct"] is None', 'not row["actual_pct"]', "st-none-actual"),
    *many(ST, 'if not row or row["actual_pct"] is None:', "if not row:", "st-locked-first"),
    *many(ST, 'if row["locked_at"]:', "if False:", "st-locked"),
    *many(ST, 'if row["mode"]:', "if False:", "st-mode"),
    *many(ST, 'if row["mode"]:', 'if row["mode"] is not None:', "st-mode"),
    *many(ST, 'and due and due < _utc_now()', "and due < _utc_now()", "st-due-null"),
    *many(ST, 'row["mode"] == "bgceo" and due', "due", "st-due-mode"),
    *many(ST, "_parse_when(row[\"due_at\"]) if", "datetime.strptime(row[\"due_at\"], \"%Y-%m-%d %H:%M:%S\") if", "st-due-parse"),
    *many(ST, "due < _utc_now()", "due > _utc_now()", "st-due"),
    *many(ST, "due < _utc_now()", "due <= _utc_now()", "st-due-time"),
    *many(ST, 'return "same" if (', 'return "waiting" if (', "st-curve-same"),
    *many(ST, 'else "waiting"', 'else "same"', "st-curve-diff"),
    *many(ST, '(row["curve_before"] or "normal")', 'row["curve_before"]', "st-curve-null"),
    *many(ST, '(row["curve_after"] or "normal")', 'row["curve_after"]', "st-curve-null"),
    # _tb_round_unit_open
    *many(UO, "if not (cycle_id and bg and company):", "if not (bg and company):", "uo-args"),
    *many(UO, "if not (cycle_id and bg and company):", "if not (cycle_id and company):", "uo-args"),
    *many(UO, "if not (cycle_id and bg and company):", "if not (cycle_id and bg):", "uo-args"),
    *many(UO, "(period_id=? OR cycle_id=?)", "(cycle_id=? OR cycle_id=?)", "uo-period"),
    *many(UO, "(period_id=? OR cycle_id=?)", "(period_id=? OR period_id=?)", "uo-cycle"),
    *many(UO, "AND business_group=? AND company=? AND", "AND (business_group=? OR 1=1) AND company=? AND", "uo-bg"),
    *many(UO, "AND company=? AND", "AND (company=? OR 1=1) AND", "uo-company"),
    *many(UO, '"mode IS NOT NULL AND locked_at IS NULL"', '"locked_at IS NULL"', "uo-mode"),
    *many(UO, '"mode IS NOT NULL AND locked_at IS NULL"', '"mode IS NOT NULL"', "uo-locked"),
    # _tb_round_open_units
    *many(OU, "AND business_group=? AND mode", "AND (business_group=? OR 1=1) AND mode", "ou-bg", "wl-bg"),
    *many(OU, "AND mode IS NOT NULL AND locked_at IS NULL", "AND mode IS NOT NULL", "ou-filter"),
    *many(OU, "AND mode IS NOT NULL AND locked_at IS NULL", "AND locked_at IS NULL", "ou-filter"),
    *many(OU, 'out[r["company"]] = d', 'out[r["business_group"]] = d', "ou-key"),
    *many(OU, 'd["state"] = _tb_round_state(r)', 'd["state"] = "open"', "ou-state"),
    # _tb_round_remark_of
    *many(RM, "except (TypeError, ValueError):", "except ValueError:", "rm-int"),
    *many(RM, "except (TypeError, ValueError):", "except TypeError:", "rm-int"),
    *many(RM, "AND mode IS NOT NULL AND locked_at IS NULL", "AND locked_at IS NULL", "rm-open"),
    *many(RM, "AND mode IS NOT NULL AND locked_at IS NULL", "AND mode IS NOT NULL", "rm-open"),
    # calib_join (the unit group's source) and _tb_round_group
    *many(CJ, "if not (cid and bg and company):", "if False:", "gr-args"),
    *many(CJ, "WHERE cycle_id=? AND business_group=? AND company=?\"", "WHERE cycle_id=? AND (business_group=? OR 1=1) AND company=?\"", "gr-key"),
    *many(CJ, "WHERE cycle_id=? AND business_group=? AND company=?\"", "WHERE (cycle_id=? OR 1=1) AND business_group=? AND company=?\"", "gr-key"),
    *many(CJ, "if len(mem) > 1:", "if len(mem) > 0:", "gr-none"),
    *many(CJ, 'cof if cof in mem else r["lead"]', 'cof if cof in mem else mem[-1]', "gr-lead-default"),
    *many(GRP, "if not j:", "if False:", "gr-none"),
    *many(GRP, '"lead": j["lead"], "members"', '"lead": company, "members"', "gr-join"),
    *many(GRP, 'follow = j.get("curve_of") if j.get("curve_of") in j["members"] else j["lead"]', 'follow = j["lead"]', "gr-follow"),
    *many(GRP, '"members": list(j["members"])', '"members": sorted(j["members"])', "gr-order"),
    # _tb_round_rows_of
    *many(ROWS, "WHERE period_id=? AND business_group=? AND company IN", "WHERE period_id=? AND (business_group=? OR 1=1) AND company IN", "rows-key"),
    *many(ROWS, "[have[m] for m in members if m in have]", "[have[m] for m in sorted(have)]", "rows-order"),
    *many(ROWS, "[have[m] for m in members if m in have]", "[have[m] for m in members]", "rows-partial"),
    # _tb_round_label and the Talent Box's unit label
    *many(BUN, 'if j and j["lead"] == company:', "if j:", "lb-join"),
    *many(BUN, 'if j and j["lead"] == company:', "if False:", "lb-join"),
    *many(BUN, "return COMPANY_SHORT.get(company) or display_company(bg, company) or company", "return display_company(bg, company) or company", "lb-short"),
    # _tb_round_ctx
    *many(CTX, "except HTTPException:", "except KeyError:", "rc-abort"),
    *many(CTX, "(display_bg(bg) or bg)", "bg", "rc-abort"),
    *many(CTX, "bg=bg), None", 'bg=bg), "x"', "rc-ok"),
    # _tb_round_locked and _tb_bu_locks
    *many(LKD, "if all(m in locks for m in members):", "if members and all(m in locks for m in members):", "lk-empty"),
    *many(LKD, "if all(m in locks for m in members):", "if any(m in locks for m in members):", "lk-all"),
    *many(LKD, 'return bool(ctx["pm_session"] and ctx["pm_session"]["locked_at"] and ctx["pot_session"] and ctx["pot_session"]["locked_at"])',
          'return bool(ctx["pm_session"] and ctx["pm_session"]["locked_at"])', "lk-sessions"),
    *many(LKD, 'return bool(ctx["pm_session"] and ctx["pm_session"]["locked_at"] and ctx["pot_session"] and ctx["pot_session"]["locked_at"])',
          'return bool(ctx["pot_session"] and ctx["pot_session"]["locked_at"])', "lk-sessions"),
    *many(LKD, 'return bool(ctx["pm_session"] and ctx["pm_session"]["locked_at"] and ctx["pot_session"] and ctx["pot_session"]["locked_at"])',
          'return bool(ctx["pm_session"] or ctx["pot_session"])', "lk-sessions"),
    *many(LKD, 'return bool(ctx["pm_session"] and ctx["pm_session"]["locked_at"] and ctx["pot_session"] and ctx["pot_session"]["locked_at"])',
          'return bool((ctx["pm_session"] and ctx["pm_session"]["locked_at"]) or (ctx["pot_session"] and ctx["pot_session"]["locked_at"]))',
          "lk-sessions"),
    *many(LKD, "locks = _tb_bu_locks(db, pid, bg)", 'locks = _tb_bu_locks(db, pid, "")', "lk-key"),
    *many(BUL, "WHERE period_id=? AND business_group=?", "WHERE (period_id=? OR 1=1) AND business_group=?", "lk-key"),
    *many(BUL, "AND business_group=? AND company!=''", "AND (business_group=? OR 1=1) AND company!=''", "lk-key"),
    *many(BUL, "AND company!=''", "", "lk-nounit"),
    # _tb_round_released
    *many(REL, 'for tbl in ("leader_releases", "result_releases", "talent_releases"):', 'for tbl in ("result_releases", "talent_releases"):', "rel-leader"),
    *many(REL, 'for tbl in ("leader_releases", "result_releases", "talent_releases"):', 'for tbl in ("leader_releases", "talent_releases"):', "rel-result"),
    *many(REL, 'for tbl in ("leader_releases", "result_releases", "talent_releases"):', 'for tbl in ("leader_releases", "result_releases"):', "rel-talent"),
    *many(REL, '[ctx["period"]["id"], ctx["cycle_id"]] + ids', '[ctx["cycle_id"], ctx["cycle_id"]] + ids', "rel-period-id"),
    *many(REL, '[ctx["period"]["id"], ctx["cycle_id"]] + ids', '[ctx["period"]["id"], ctx["period"]["id"]] + ids', "rel-cycle-id"),
    *many(REL, "cycle_id IN (?,?) AND subject_id", "(cycle_id IN (?,?) OR 1=1) AND subject_id", "rel-cycle-key"),
    *many(REL, "AND subject_id IN (%s)", "AND (subject_id IN (%s) OR 1=1)", "rel-members"),
    *many(REL, 'if (p["company"] or "") in members]', 'if p["company"] in members]', "rel-empty"),
    *many(REL, 'if (p["company"] or "") in members]', "if True]", "rel-members"),
    *many(REL, "            return True\n    return False", "            return True\n    return True", "rel-none"),
    # _tb_round_release_hold
    *many(HOLD, 'WHERE period_id=?"', 'WHERE (period_id=? OR 1=1)"', "hd-period"),
    *many(HOLD, 'in ("waiting", "open", "due"):', 'in ("open", "due"):', "hd-waiting"),
    *many(HOLD, 'in ("waiting", "open", "due"):', 'in ("waiting", "due"):', "hd-open"),
    *many(HOLD, 'in ("waiting", "open", "due"):', 'in ("waiting", "open"):', "hd-due"),
    *many(HOLD, 'in ("waiting", "open", "due"):', 'in ("waiting", "open", "due", "locked", "none", "same"):', "hd-states"),
    *many(HOLD, "        return []", '        return ["x"]', "hd-empty"),
    *many(HOLD, 'k = (p["business_group"], p["company"] or "")', 'k = (p["business_group"], p["company"])', "hd-key"),
    *many(HOLD, "if k in held:", 'if ("", k[1]) in held:', "hd-key"),
    *many(HOLD, '["lead"]))', '["lead"]) + str(p["id"]))', "hd-dedupe"),
    *many(HOLD, '["lead"]))', '["members"][-1]))', "hd-lead"),
    *many(HOLD, "return sorted(out)", "return sorted(out, reverse=True)", "hd-sorted"),
    *many(HOLD, "_tb_round_group(db, period_id, k[0], k[1])", "_tb_round_group(db, 1, k[0], k[1])", "hd-pid-key"),
    # _tb_round_open_note
    *many(NOTE, 'if sup or r["mode"] == "bgceo"', 'if r["mode"] == "bgceo"', "nt-super"),
    *many(NOTE, 'if sup or r["mode"] == "bgceo"', "if True", "nt-bgceo-mode"),
    *many(NOTE, 'if names else ""', 'if True else ""', "nt-empty"),
    *many(NOTE, '_tb_unit_key(ctx, r["company"])', 'r["company"]', "nt-key"),
    *many(NOTE, '_tb_unit_key(ctx, r["company"]))', '_tb_unit_key(ctx, r["company"])) + r["company"]', "nt-dedupe"),
    *many(NOTE, '", ".join(names)', '", ".join(reversed(names))', "nt-sorted"),
    # _tb_r1_super_move_refusal
    *many(R1S, "if not is_super(u):", "if False:", "r1-super"),
    *many(R1S, "if not is_super(u):", "if not is_super(u) and company:", "r1-super-first"),
    *many(R1S, "if not company:", "if False:", "r1-company"),
    *many(R1S, 'ctx.get("cycle_id") or pid', 'ctx.get("cycle_id")', "r1-cycle"),
    *many(R1S, 'members = _tb_round_group(db, ctx.get("cycle_id") or pid, bg, company)["members"]', "members = [company]", "r1-group"),
    *many(R1S, "if not behalf and not _tb_round_locked(db, ctx, members):", "if not _tb_round_locked(db, ctx, members):", "r1-behalf"),
    *many(R1S, "if not behalf and not _tb_round_locked(db, ctx, members):", "if False:", "r1-locked"),
    *many(R1S, 'if any(r["locked_at"] for r in _rr):', "if False:", "r1-r2-locked"),
    *many(R1S, 'if any(r["actual_pct"] is not None for r in _rr):', 'if any(r["actual_pct"] for r in _rr):', "r1-actual"),
    *many(R1S, 'if any(r["actual_pct"] is not None for r in _rr):', "if False:", "r1-actual"),
    *many(R1S, "if _tb_round_released(db, ctx, members):", "if False:", "r1-released"),
    *many(R1S, 'if any(r["locked_at"] for r in _rr):', 'if any(r["locked_at"] for r in _rr) and not any(r["actual_pct"] is not None for r in _rr):',
          "r1-order"),
    *many(R1S, 'if any(r["actual_pct"] is not None for r in _rr):',
          'if any(r["actual_pct"] is not None for r in _rr) and not _tb_round_released(db, ctx, members):', "r1-order"),
    *many(R1S, "    return None", '    return "x"', "r1-clear"),
    # _tb_r1_gp_take
    *many(GPT, 'if not (subj and subj["company"]):', "if not subj:", "gp-subject"),
    *many(GPT, 'if not (subj and subj["company"]):', "if False:", "gp-subject"),
    *many(GPT, "if not (_locked or behalf):", "if False:", "gp-neither"),
    *many(GPT, "if _locked and behalf:", "if False:", "gp-meanwhile"),
    *many(GPT, "if why:", "if False:", "gp-why"),
    *many(GPT, "behalf=not _locked)", "behalf=False)", "gp-behalf-arg"),
    *many(GPT, "justification = _super_remark_now() or justification", "justification = justification", "gp-fallback"),
    *many(GPT, 'if not (justification or "").strip():   # their band', 'if not (justification or ""):   # their band', "gp-blank"),
    *many(GPT, "Round 1 needs one.\" if _locked else", "Round 1 needs one.\" if False else", "gp-need-after"),
    *many(GPT, '"Write your remark: a move for the BG CEO needs one."', '"x"', "gp-need-before"),
    *many(GPT, '("after" if _locked else "before")', '("before" if _locked else "after")', "gp-after", "gp-before"),
    *many(GPT, "_tb_unit_members(ctx, _tb_unit_key(ctx, subj[\"company\"]))", '[subj["company"]]', "gp-group"),
    # _tb_round_move_gate
    *many(MG, 'if tier != "bgceo":', "if False:", "mg-tier"),
    *many(MG, "if not opens:", "if False:", "mg-no-open"),
    *many(MG, "if not subj:", "if False:", "mg-subject"),
    *many(MG, 'bool(sup and (rnd["mode"] == "admin" or rnd["state"] == "due"))', 'bool(sup and (rnd["state"] == "due"))', "mg-super-ok"),
    *many(MG, 'bool(sup and (rnd["mode"] == "admin" or rnd["state"] == "due"))', 'bool(sup and (rnd["mode"] == "admin"))', "mg-super-ok"),
    *many(MG, 'bool(sup and (rnd["mode"] == "admin" or rnd["state"] == "due"))', 'bool(rnd["mode"] == "admin" or rnd["state"] == "due")', "mg-super-ok"),
    *many(MG, '.split(",")[0] if', '.split(",")[1] if', "mg-day"),
    *many(MG, 'if rnd["mode"] == "bgceo" and rnd["state"] == "due" and not sup:', "if False:", "mg-due-closed"),
    *many(MG, 'rnd["state"] == "due" and not sup:', 'rnd["state"] == "due":', "mg-due-super"),
    *many(MG, 'if rnd["mode"] == "bgceo" and rnd["state"] == "open" and sup:', "if False:", "mg-super-wait"),
    *many(MG, 'rnd["state"] == "open" and sup:', 'rnd["state"] == "open":', "mg-bgceo-clear"),
    *many(MG, 'if rnd["mode"] == "bgceo" and rnd["state"] == "open" and sup:', 'if rnd["state"] == "open" and sup:', "mg-admin-clear"),
    *many(MG, "_tb_round_label(bg, _tb_unit_key(ctx, co))", "_tb_round_label(bg, co)", "mg-label-key"),
    *many(MG, "rnd = opens.get(co)", "rnd = next(iter(opens.values()))", "mg-unit-key"),
    *many(MG, "rnd = opens.get(co)", "rnd = opens.get(_tb_unit_key(ctx, co))", "mg-unit-key"),
    *many(MG, "if not co and db.execute(", "if False and db.execute(", "mg-nounit"),
    *many(MG, "if not co and db.execute(", "if not co and not db.execute(", "mg-nounit"),
    *many(MG, "if not co and db.execute(", "if db.execute(", "mg-nounit-co"),
    *many(MG, "WHERE period_id=? AND business_group=? AND company=''", "WHERE period_id=? AND (business_group=? OR 1=1) AND company=''", "mg-nounit-key"),
    *many(MG, "WHERE period_id=? AND business_group=? AND company=''", "WHERE (period_id=? OR 1=1) AND business_group=? AND company=''", "mg-nounit-key"),
    *many(MG, '% _tb_round_open_note(db, u, ctx)', '% ""', "mg-nounit-text"),
    # _tb_round_bgceo_lock_refusal
    *many(BLR, "if is_super(u):", "if False:", "blr-super"),
    *many(BLR, 'for r in _tb_round_open_units(db, ctx["period"]["id"], ctx["business_group"]).values():',
          'for r in list(_tb_round_open_units(db, ctx["period"]["id"], ctx["business_group"]).values())[:1]:', "blr-loop"),
    *many(BLR, 'if r["company"] in _tb_unit_members(ctx, co) and', "if", "blr-member"),
    *many(BLR, "_tb_unit_members(ctx, co)", "[co]", "blr-member"),
    *many(BLR, 'and r["state"] == "due"', "", "blr-state"),
    *many(BLR, '.split(",")[0])', '.split(",")[1])', "blr-due", "blr-day"),
    *many(BLR, "\n    return None", '\n    return "x"', "blr-none"),
    # _tb_round_whole_lock_refusal
    *many(WLR, "if not opens:", "if False:", "wl-empty"),
    *many(WLR, "_tb_unit_key(ctx, c)", "c", "wl-key"),
    *many(WLR, "_tb_unit_key(ctx, c))", "_tb_unit_key(ctx, c)) + c", "wl-dedupe"),
    *many(WLR, '", ".join(names)', '", ".join(reversed(names))', "wl-sorted"),
    *many(WLR, ": lock that unit first.", ": lock first.", "wl-text"),
    # _tb_round_due_on
    *many(DUE, "today = today or _today_myt()", "today = today or _today_myt() + timedelta(days=1)", "do-default"),
    *many(DUE, "today = today or _today_myt()", "today = _today_myt()", "do-today-arg"),
    *many(DUE, "today or _today_myt()", "today or _utc_now().date()", "do-myt"),
    *many(DUE, 'raw = str(raw or "").strip()', 'raw = str(raw or "")', "do-strip"),
    *many(DUE, "if not raw:", "if False:", "do-default"),
    *many(DUE, "while n < TB_ROUND_WORKING_DAYS:", "while n < TB_ROUND_WORKING_DAYS - 1:", "do-default"),
    *many(DUE, "if d.weekday() < 5:", "if True:", "do-weekend"),
    *many(DUE, "raw[:10]", "raw", "do-slice"),
    *many(DUE, "except ValueError:", "except KeyError:", "do-parse"),
    *many(DUE, "if d < today:", "if d <= today:", "do-past"),
    *many(DUE, "if d < today:", "if False:", "do-past"),
    *many(DUE, "if d < today:", "if True:", "do-future"),
    # _tb_round_actor
    *many(ACT, "if not period or not company:", "if not company:", "ac-period"),
    *many(ACT, "if not period or not company:", "if not period:", "ac-company"),
    *many(ACT, "if not bg or company not in org_map(db).get(bg, []):", "if not bg:", "ac-bg"),
    *many(ACT, "if not bg or company not in org_map(db).get(bg, []):", "if False:", "ac-bg"),
    *many(ACT, "grp = _tb_round_group(db, pid, bg, company)", "grp = _tb_round_group(db, 1, bg, company)", "ac-pid-key"),
    *many(ACT, "if rows and len(rows) == len(grp[\"members\"]) else", "if rows else", "ac-group"),
    *many(ACT, "_tb_round_state(rows[0])", "_tb_round_state(rows[-1])", "ac-first-row"),
    *many(ACT, 'rows[0]["mode"] != "bgceo"', 'rows[-1]["mode"] != "bgceo"', "ac-first-row"),
    *many(ACT, 'if st not in ("open", "due"):', "if False:", "ac-state"),
    *many(ACT, 'if st not in ("open", "due"):', 'if st not in ("open", "due", "locked"):', "ac-state"),
    *many(ACT, "sup = is_super(u)", "sup = False", "ac-super"),
    *many(ACT, "if not sup:", "if not sup or is_bgceo_of(u, bg):", "ac-super-first"),
    *many(ACT, "if not sup:", "if False:", "ac-bgceo"),
    *many(ACT, "if not is_bgceo_of(u, bg) or", "if", "ac-bgceo-of"),
    *many(ACT, 'or rows[0]["mode"] != "bgceo":', ":", "ac-mode"),
    *many(ACT, 'if st == "due":', "if False:", "ac-due-closed"),
    *many(ACT, '% _late_disp(rows[0]["due_at"]).split(",")[0]\n', '% _late_disp(rows[0]["due_at"]).split(",")[1]\n', "ac-day"),
    *many(ACT, '.split(",")[0])', '.split(",")[1])', "ac-day"),
    *many(ACT, 'elif applying and not (rows[0]["mode"] == "admin" or st == "due"):', "elif False:", "ac-applying"),
    *many(ACT, 'elif applying and not (rows[0]["mode"] == "admin" or st == "due"):', 'elif not (rows[0]["mode"] == "admin" or st == "due"):', "ac-applying"),
    *many(ACT, 'elif applying and not (rows[0]["mode"] == "admin" or st == "due"):', 'elif applying and not (rows[0]["mode"] == "admin"):', "ac-due-super"),
    *many(ACT, 'elif applying and not (rows[0]["mode"] == "admin" or st == "due"):', 'elif applying and not (st == "due"):', "ac-ok"),
    *many(ACT, 'elif applying and not (rows[0]["mode"] == "admin" or st == "due"):', 'elif applying and rows[0]["mode"] != "admin":', "ac-wait"),
    *many(ACT, '_tb_round_label(bg, grp["lead"])', 'grp["lead"]', "ac-label"),
    *many(ACT, 'return rows, grp["members"], grp["lead"], None', 'return rows[:1], grp["members"], grp["lead"], None', "ac-ok"),
    # _tb_r2_when, _tb_r2_on, _tb_r2_cell_key
    *many(WH, 'return ""', 'return "?"', "wh-blank"),
    *many(WH, "s_ = _myt(raw)", "s_ = raw", "wh-myt"),
    *many(WH, "if clock else", "if False else", "wh-clock"),
    *many(WH, '"%s %d %s%s"', '"%s %02d %s%s"', "wh-plain"),
    *many(ON, 'return ""', 'return "?"', "on-blank"),
    *many(ON, '"%s %d %s %d"', '"%s %02d %s %d"', "on-ok"),
    *many(ON, "str(iso)[:10]", "str(iso)", "on-slice"),
    *many(CK, "TALENT_PERF_GROUP_OF.get(perf)", "perf", "ck-group"),
    *many(CK, "TALENT_PERF_GROUP_OF.get(perf)", 'TALENT_PERF_GROUP_OF.get(perf, "low")', "ck-unknown"),
    # _tb_r2_moves_since_round1
    *many(MV, "if mk and mk[\"perf\"] and mk[\"pot\"] else None", 'if mk["perf"] and mk["pot"] else None', "mv-nomark"),
    *many(MV, 'mk["perf"] and mk["pot"] else None', 'mk["perf"] else None', "mv-mark-blank"),
    *many(MV, 'mk and mk["perf"] and', 'mk and mk["pot"] and', "mv-mark-blank"),
    *many(MV, ' and k1 != c["key"] and', " and", "mv-same"),
    *many(MV, 'and mk["category"]:', ":", "mv-category-blank"),
    *many(MV, "up = a_ > b_ if a_ != b_ else (", "up = a_ < b_ if a_ != b_ else (", "mv-cat"),
    *many(MV, "p.update(moved=True, up=up,", "p.update(moved=True, up=not up,", "mv-up"),
    *many(MV, "if a_ != b_ else (", "if True else (", "mv-tie"),
    *many(MV, 'k1 = _tb_r2_cell_key(mk["perf"], mk["pot"])', 'k1 = "%s|%s" % (mk["perf"], mk["pot"])', "mv-column-group"),
    *many(MV, 'TB_R2_POT_RANK.get(c["pot"], 0)', "0", "mv-pot"),
    *many(MV, 'TB_R2_POT_RANK.get(k1.split("|")[1], 0)', "0", "mv-pot"),
    *many(MV, 'TALENT_PERF_GROUP_ORDER.index(k1.split("|")[0])',
          'TALENT_PERF_GROUP_ORDER.index(k1.split("|")[0]) if k1.split("|")[0] in TALENT_PERF_GROUP_ORDER else 0', "mv-unknown"),
    *many(MV, 'TB_R2_RANK.get(p["category"], 0)', 'TB_R2_RANK.get(p["category"], 9)', "mv-rank-default"),
    *many(MV, 'TB_R2_RANK.get(mk["category"], 0)', 'TB_R2_RANK.get(mk["category"], 9)', "mv-rank-default"),
    *many(MV, 'c["moved"] = 0', 'c["moved"] = c.get("moved", 0)', "mv-reset"),
    *many(MV, 'p.update(moved=False, up=False, from_cat="", from_key="")', "pass", "mv-reset"),
    *many(MV, 'c["moved"] += 1', 'c["moved"] += 2', "mv-count"),
    *many(MV, 'sum(c["moved"] for c in payload["cells"])', 'len(payload["cells"])', "mv-foot"),
)


@unittest.skipUnless(HAVE, "the OneHR checkout is not available (set ONEHR_REPO)")
class Yearend3b1(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.src = yearend_3b1.load(REPO)

    def test_fixture_rederives_exactly(self):
        got = yearend_3b1.derive(self.src, CASES)
        self.assertEqual(got, EXPECTED)
        self.assertEqual(yearend_3b1.provenance(self.src), FIXTURE["provenance"])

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
            got = yearend_3b1.derive(self.src, CASES, (name, old, new))
            changed = {i for i in got if got[i] != EXPECTED[i]}
            if changed & tagged[guard]:
                caught.add(guard)
            else:
                bad.append("%s %r !~ %s (changed %s)" % (name, old[:50], guard, sorted(changed)))
        for name, old, new, guards in EQUIVALENT:
            self.assertEqual(self.src["app"][name][1].count(old), 1)
            self.assertEqual(yearend_3b1.derive(self.src, CASES, (name, old, new)), EXPECTED, "equivalent mutant changed a case")
            caught.update(guards)
        self.assertEqual(bad, [])
        self.assertEqual(set(tagged) - caught, set(), "guards with no mutant")


if __name__ == "__main__":
    unittest.main()
