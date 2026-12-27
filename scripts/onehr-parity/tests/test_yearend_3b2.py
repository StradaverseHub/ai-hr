"""Year-End slice 3b-2: the Talent Box Round 2 WRITERS (actual PAT save, open, remind, lock, the BG CEO seat read) re-derive exactly
from OneHR's own code, and every guard is falsified by a mutant.

Run: python3 -m unittest scripts/onehr-parity/tests/test_yearend_3b2.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import yearend_3b2  # noqa: E402

yearend_3b2.slice_a.require_python_pin("test yearend 3b2")
REPO = os.environ.get("ONEHR_REPO", yearend_3b2.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(yearend_3b2.CASES_PATH))["cases"]
FIXTURE = json.load(open(yearend_3b2.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def many(name, old, new, *guards):
    return tuple((name, old, new, g) for g in guards)


SEAT, PCT, SAVE, OPEN, REM, LCK = ("_tb_round_seated", "_tb_round_pct", "_tb_round_actual_save", "_tb_round_open",
                                   "_tb_round_remind", "_tb_round_lock")
SBR, PF, CK, LU, LRE, LL, WSR = ("_super_band_remark", "_pat_figure", "pm_curve_key_for_pct", "_late_utc", "_late_reason_error",
                                 "_leader_log", "_with_super_remark")
S_EXEC = 'db.execute("UPDATE tb_rounds SET actual_pct=?'
UPD = 'actual_remark=? WHERE period_id=? AND business_group=? AND company IN (%s)" % ",".join("?" * len(members)),\n                   [pct, after, me["id"], remark, pid, bg] + list(members))'
OPEN_UPD = ('"business_group=? AND company IN (%s)" % ",".join("?" * len(members)),\n                   [mode, me["id"], remark, due_at, pid, bg] + list(members))')
NOTIFY_SQL_END = '"UPDATE tb_rounds SET emailed_at=datetime(\'now\') WHERE period_id=? AND business_group=? AND company IN (%s)"\n                           % ",".join("?" * len(members)), [pid, bg] + list(members))'
REM_UPD = '% ",".join("?" * len(grp["members"])), [pid, bg] + list(grp["members"]))'

# Equivalent mutants: the edit must change NOTHING (proved in the test, over every case), each for its own reason.
EQUIVALENT = (
    # _pat_figure returns a reason only with pct None, so `why or pct is None` and `pct is None` refuse the same figures
    (SAVE, "if why or pct is None:", "if pct is None:", ()),
    # (p["company"] or "") == m: m is a member company, never blank, so the `or ""` of an unset company decides nothing
    (SAVE, 'if (p["company"] or "") == m]', 'if p["company"] == m]', ()),
    # a curve that stays the same has before == after, so naming either in the "stays" words is the same text
    (SAVE, '"The curve stays %s: Round 1 stands." % PAT_CURVE_SHORT.get(after, after)',
     '"The curve stays %s: Round 1 stands." % PAT_CURVE_SHORT.get(before, before)', ("as-state-same",)),
    # `.get(st, default)`: st is one of none / same / open / due / locked here (waiting passes the guard), all listed
    (OPEN, '''.get(st, "Round 2 can't be opened for %s now." % label)''', '''.get(st, "x")''', ()),
    # an equal pass day is rewritten to the same value
    (OPEN, 'AND until_at < ?",', 'AND until_at <= ?",', ("op-held",)),
)

MUTANTS = (
    # not equivalent once the lock table is OneHR's own AUTOINCREMENT shape: a member unit's lock row inserted and then deleted burns row ids
    *many(OPEN, "if c not in members]", "]", "op-whole-others"),
    *many(OPEN, 'for p in ctx["population"] if p["company"]}) if c not in members]', 'for p in ctx["population"]}) if c not in members]',
          "op-whole-others"),
    # review fixes 2026-12-11: the helpers are called directly (a blank, a spaces-only and an empty reason decide different results there)
    *many(PF, 'if raw == "":', "if False:", "as-fig-none", "pf-direct"),
    *many(PF, 'raw = (raw or "").strip()', 'raw = (raw or "")', "pf-direct"),
    *many(LRE, "if not reason:", "if False:", "lr-direct"),
    # a business group that is not in org_map is "no units" (a refusal), never a KeyError
    *many(SAVE, "company not in org_map(db).get(bg, []):", "company not in org_map(db)[bg]:", "as-unit"),
    # review fixes 2026-12-11: a bg that is no key of the map ("__proto__", "constructor") is no unit of it; and the lock rows of the other units go in sorted order
    *many(SAVE, "company not in org_map(db).get(bg, []):", "company not in org_map(db)[bg]:", "as-unit-proto"),
    *many(OPEN, 'for c in sorted({(p["company"] or "") for p in ctx["population"] if p["company"]}) if c not in members]',
          'for c in sorted({(p["company"] or "") for p in ctx["population"] if p["company"]}, reverse=True) if c not in members]', "op-whole-others-sorted"),
    *many(OPEN, "company not in org_map(db).get(bg, []):", "company not in org_map(db)[bg]:", "op-unit"),
    *many(REM, "company not in org_map(db).get(bg, []):", "company not in org_map(db)[bg]:", "rm-unit"),
    *many(LCK, "company not in org_map(db).get(bg, []):", "company not in org_map(db)[bg]:", "lk-unit"),
    # the save commits; the world is dumped after the request-teardown rollback, so an uncommitted write is lost
    *many(SAVE, "        db.commit()\n    except Exception:\n        db.rollback()\n        raise\n    state =",
          "        pass\n    except Exception:\n        db.rollback()\n        raise\n    state =", "as-commit"),
    # the reminder's rollback takes the outbox rows the failed notify queued with it (the case pins the row gone and no open transaction)
    *many(REM, "except Exception:\n        db.rollback()\n        raise", "except Exception:\n        raise", "rm-raise"),
    # a running pass of another business group is not this group's held pass
    *many(OPEN, 'cyc["id"], scope=[bg])', 'cyc["id"], scope=None)', "op-held-scope"),
    # _tb_round_seated
    *many(SEAT, "WHERE bgceo_bg=? AND", "WHERE (bgceo_bg=? OR 1=1) AND", "se-bg"),
    *many(SEAT, "AND left_at IS NULL", "", "se-left"),
    *many(SEAT, "AND role!='admin'", "", "se-admin"),
    *many(SEAT, "ORDER BY full_name", "ORDER BY id DESC", "se-order"),
    # _tb_round_pct
    *many(PCT, '"not entered" if p is None', '"not entered" if False', "pc-none"),
    *many(PCT, "if p is None", "if not p", "pc-zero"),
    *many(PCT, '"%g%%"', '"%.1f%%"', "pc-fmt"),
    *many(PCT, "round(p, 2)", "round(p, 1)", "pc-round"),
    # _super_band_remark
    *many(SBR, "if not remark:", "if False:", "as-remark"),
    *many(SBR, 'if ai_draft.stored_text_refusal(remark, "manager"):', "if False:", "as-remark"),
    *many(SBR, 'remark = " ".join((raw or "").split())', 'remark = (raw or "")', "as-remark-clean", "as-remark"),
    *many(SBR, "len(remark) > SUPER_BAND_REMARK_MAX", "False", "as-remark-len"),
    *many(SBR, "len(remark) > SUPER_BAND_REMARK_MAX", "len(remark) >= SUPER_BAND_REMARK_MAX", "as-remark-len"),
    # _pat_figure
    *many(PF, "except ValueError:", "except KeyError:", "as-fig-why"),
    *many(PF, "not math.isfinite(pct) or pct < 0", "pct < 0", "as-fig-why"),
    *many(PF, "not math.isfinite(pct) or pct < 0", "not math.isfinite(pct)", "as-fig-why"),
    *many(PF, "pct < 0", "pct <= 0", "as-zero"),
    *many(PF, 'raw.replace(",", "")', "raw", "as-comma"),
    # pm_curve_key_for_pct
    *many(CK, 'if pct is None:\n        return "normal"', 'if pct is None:\n        return "negative"', "as-forecast-none"),
    *many(CK, "if pct < 70:", "if pct <= 70:", "as-after-edge"),
    *many(CK, "if pct > 130:", "if pct >= 130:", "as-after-edge"),
    *many(CK, 'return "negative"', 'return "positive"', "as-after"),
    *many(CK, 'return "positive"', 'return "negative"', "as-after"),
    # _late_utc
    *many(LU, "hours=8", "hours=7", "op-due-at"),
    # _late_reason_error
    *many(LRE, "if len(reason) > LATE_REASON_MAX:", "if False:", "op-reason-len"),
    *many(LRE, "if len(reason) > LATE_REASON_MAX:", "if len(reason) >= LATE_REASON_MAX:", "op-reason-len"),
    *many(LRE, 'if ai_draft.stored_text_refusal(reason, "manager"):', "if False:", "op-reason-inj"),
    *many(LRE, 'reason = " ".join((reason or "").split())', 'reason = (reason or "")', "op-reason-clean"),
    # _leader_log, _with_super_remark
    *many(LL, "_with_super_remark(detail)", "detail", "as-audit-remark", "op-audit-super", "rm-audit-super"),
    *many(WSR, "if not r or (detail and r in detail):", "if not r:", "wsr-dup"),
    # _tb_round_actual_save
    *many(SAVE, "if not is_super(me):", "if False:", "as-super"),
    *many(SAVE, "if not is_super(me):", "if not is_super(me) and remark:", "as-super-first"),
    *many(SAVE, "    if err:\n        return False, err", "    if err and _pat_figure(raw_pct)[1] is None:\n        return False, err", "as-remark-first"),
    *many(SAVE, "if why or pct is None:", "if (why or pct is None) and active_pm_period(db):", "as-fig-first"),
    *many(SAVE, "if why or pct is None:", "if why:", "as-fig-none"),
    *many(SAVE, "if why or pct is None:", "if why or not pct:", "as-zero"),
    *many(SAVE, "if not period or company not in org_map(db).get(bg, []):", "if company not in org_map(db).get(bg, []):", "as-period"),
    *many(SAVE, "if not period or company not in org_map(db).get(bg, []):", "if not period:", "as-unit"),
    *many(SAVE, "if not ctx:\n        return False, why", "if False:\n        return False, why", "as-ctx"),
    *many(SAVE, 'if grp["follow"] != company:', "if False:", "as-follow"),
    *many(SAVE, 'fl = display_company(bg, grp["follow"]) or grp["follow"]', 'fl = grp["follow"]', "as-follow-words"),
    *many(SAVE, 'label = _tb_round_label(bg, grp["lead"])', 'label = grp["lead"]', "as-label"),
    *many(SAVE, "if not _tb_round_locked(db, ctx, members):", "if False:", "as-locked"),
    *many(SAVE, "if not _tb_round_locked(db, ctx, members):",
          "if not _tb_round_locked(db, ctx, members) and not _tb_round_rows_of(db, pid, bg, members):", "as-order-locked"),
    *many(SAVE, "if _tb_round_released(db, ctx, members):", "if False:", "as-released"),
    *many(SAVE, "if _tb_round_released(db, ctx, members):",
          "if _tb_round_released(db, ctx, members) and not any(r['mode'] for r in _tb_round_rows_of(db, pid, bg, members)):", "as-order-released"),
    *many(SAVE, 'if any(r["mode"] for r in rows):', "if False:", "as-opened"),
    *many(SAVE, 'if any(r["mode"] for r in rows):', 'if rows and rows[0]["mode"]:', "as-opened-any"),
    *many(SAVE, 'forecast = rows[0]["forecast_pct"] if rows else (stored["achievement_pct"] if stored else None)',
          'forecast = rows[0]["forecast_pct"] if rows else None', "as-forecast-stored"),
    *many(SAVE, 'forecast = rows[0]["forecast_pct"] if rows else (stored["achievement_pct"] if stored else None)',
          'forecast = (stored["achievement_pct"] if stored else None)', "as-forecast-row"),
    *many(SAVE, 'forecast = rows[0]["forecast_pct"] if rows else', 'forecast = rows[-1]["forecast_pct"] if rows else', "as-rows-first"),
    *many(SAVE, 'before = rows[0]["curve_before"] if rows else', 'before = rows[-1]["curve_before"] if rows else', "as-rows-first"),
    *many(SAVE, 'WHERE cycle_id=? AND business_group=? AND company=?",', 'WHERE (cycle_id=? OR 1=1) AND business_group=? AND company=?",', "as-forecast-key"),
    *many(SAVE, 'WHERE cycle_id=? AND business_group=? AND company=?",', 'WHERE cycle_id=? AND (business_group=? OR 1=1) AND company=?",', "as-forecast-key"),
    *many(SAVE, 'forecast = rows[0]["forecast_pct"] if rows else (stored["achievement_pct"] if stored else None)',
          'forecast = rows[0]["forecast_pct"] if rows else (stored["achievement_pct"] if stored else 0.0)', "as-forecast-none"),
    *many(SAVE, 'before = rows[0]["curve_before"] if rows else pm_curve_key_for_pct(forecast)', 'before = rows[0]["curve_before"] if rows else "normal"', "as-before"),
    *many(SAVE, 'before = rows[0]["curve_before"] if rows else pm_curve_key_for_pct(forecast)', "before = pm_curve_key_for_pct(forecast)", "as-before-row"),
    *many(SAVE, "after = pm_curve_key_for_pct(pct)", "after = before", "as-after"),
    *many(SAVE, "first = len(rows) < len(members)", "first = False", "as-first"),
    *many(SAVE, "first = len(rows) < len(members)", "first = not rows", "as-first-count"),
    *many(SAVE, '"; the Round 1 record was taken" if first else ""', '"; the Round 1 record was taken" if True else ""', "as-first-note"),
    *many(SAVE, 'people = [p for p in ctx["population"] if (p["company"] or "") == m]', 'people = list(ctx["population"])', "as-people-unit"),
    *many(SAVE, "                if people:", "                if True:", "as-people"),
    *many(SAVE, "if r is None:", "if False:", "as-first"),
    *many(SAVE, "INSERT OR IGNORE INTO tb_round1_marks", "INSERT INTO tb_round1_marks", "as-ignore"),
    *many(SAVE, '(rid, row["user"]["id"], row["perf_band"], row["pot_band"],', '(rid, row["user"]["id"], row["pot_band"], row["perf_band"],', "as-marks"),
    *many(SAVE, "        for m in members:\n            people =",
          "        _pat_save(db, me, period, bg, [(company, raw_pct)], _round_ok=True)\n        for m in members:\n            people =", "as-tb-before-pat"),
    *many(SAVE, "[(company, raw_pct)]", "[(company, str(pct))]", "as-pat-arg"),
    *many(SAVE, "_round_ok=True", "_round_ok=False", "as-pat-round-ok"),
    *many(SAVE, "if perr:\n            db.rollback()\n            return False, perr", "if False:\n            db.rollback()\n            return False, perr", "as-pat-err"),
    *many(SAVE, "            db.rollback()\n            return False, perr", "            return False, perr", "as-pat-err"),
    *many(SAVE, "except Exception:\n        db.rollback()\n        raise", "except Exception:\n        raise", "as-pat-raise"),
    *many(SAVE, UPD, UPD.replace('% ",".join("?" * len(members))', '% "?"').replace("+ list(members))", ", company])").replace(
        'pid, bg] ,', "pid, bg,"), "as-join-rows"),
    *many(SAVE, '[pct, after, me["id"], remark, pid, bg]', '[pct, before, me["id"], remark, pid, bg]', "as-update"),
    *many(SAVE, '[pct, after, me["id"], remark, pid, bg]', '[pct, after, 0, remark, pid, bg]', "as-actor"),
    *many(SAVE, '[pct, after, me["id"], remark, pid, bg]', '[pct, after, me["id"], "", pid, bg]', "as-remark-stored"),
    *many(SAVE, 'actual_remark=? WHERE period_id=? AND business_group=? AND company IN (%s)"', 'actual_remark=? WHERE (period_id=? OR 1=1) AND business_group=? AND company IN (%s)"', "as-update-period"),
    *many(SAVE, 'actual_remark=? WHERE period_id=? AND business_group=? AND company IN (%s)"', 'actual_remark=? WHERE period_id=? AND (business_group=? OR 1=1) AND company IN (%s)"', "as-update-key"),
    *many(SAVE, '"tb_round_actual"', '"tb_round_x"', "as-audit"),
    *many(SAVE, "(forecast %s); curve %s -> %s%s. Remark: %s", "(forecast %s); curve %s -> %s%s. Remark %s", "as-audit"),
    *many(SAVE, 'state = "same" if before == after else "waiting"', 'state = "waiting"', "as-state-same"),
    *many(SAVE, 'state = "same" if before == after else "waiting"', 'state = "same"', "as-state-diff"),
    *many(SAVE, "choose Round 2 for it.", "choose round 2.", "as-state-diff"),
    # _tb_round_open
    *many(OPEN, "if not is_super(me):", "if False:", "op-super"),
    *many(OPEN, "if not is_super(me):", "if not is_super(me) and mode in TB_ROUND_MODES:", "op-super-first"),
    *many(OPEN, "if mode not in TB_ROUND_MODES:", "if False:", "op-mode"),
    *many(OPEN, "if mode not in TB_ROUND_MODES:", "if mode not in TB_ROUND_MODES and remark:", "op-mode-first"),
    *many(OPEN, "    if err:\n        return False, err", "    if False:\n        return False, err", "op-remark"),
    *many(OPEN, "if not period or not cyc or company not in org_map(db).get(bg, []):", "if not cyc or company not in org_map(db).get(bg, []):", "op-period"),
    *many(OPEN, "if not period or not cyc or company not in org_map(db).get(bg, []):", "if not period or company not in org_map(db).get(bg, []):", "op-cycle"),
    *many(OPEN, "if not period or not cyc or company not in org_map(db).get(bg, []):", "if not period or not cyc:", "op-unit"),
    *many(OPEN, 'if len(rows) == len(members) else "none"', 'if rows else "none"', "op-st-partial"),
    *many(OPEN, 'st = _tb_round_state(rows[0]) if len(rows) == len(members) else "none"', "st = _tb_round_state(rows[0])", "op-st-none"),
    *many(OPEN, 'if st != "waiting":', "if False:", "op-st-none", "op-st-same", "op-st-open", "op-st-due", "op-st-locked", "op-st-partial"),
    *many(OPEN, '"none": "Enter the actual PAT for %s first." % label', '"none": "x"', "op-st-none"),
    *many(OPEN, '"same": "%s\'s curve didn\'t change, so there is no Round 2 to open." % label', '"same": "x"', "op-st-same"),
    *many(OPEN, '"open": "Round 2 is already open for %s." % label', '"open": "x"', "op-st-open"),
    *many(OPEN, '"due": "Round 2 is already open for %s." % label', '"due": "x"', "op-st-due"),
    *many(OPEN, '"locked": "Round 2 is done for %s." % label', '"locked": "x"', "op-st-locked"),
    *many(OPEN, 'if st != "waiting":', 'if st != "waiting" and _tb_round_ctx(db, me, bg)[0]:', "op-order-state"),
    *many(OPEN, "if not ctx:\n        return False, why", "if False:\n        return False, why", "op-ctx"),
    *many(OPEN, "if _tb_round_released(db, ctx, members):", "if False:", "op-released"),
    *many(OPEN, "if _tb_round_released(db, ctx, members):", "if _tb_round_released(db, ctx, members) and _tb_round_locked(db, ctx, members):", "op-order-released"),
    *many(OPEN, "if not _tb_round_locked(db, ctx, members):", "if False:", "op-locked"),
    *many(OPEN, 'if mode == "bgceo":\n        ceos', 'if True:\n        ceos', "op-admin-noseat", "op-admin-due"),
    *many(OPEN, "if not ceos:", "if False:", "op-seat"),
    *many(OPEN, "% (display_bg(bg) or bg)", "% bg", "op-seat-label"),
    *many(OPEN, "due_day, why = _tb_round_due_on(due_on)\n        if why:", "due_day, why = _tb_round_due_on(due_on)\n        if False:", "op-due-why"),
    *many(OPEN, "due_at = _late_utc(datetime(due_day.year, due_day.month, due_day.day, 23, 59, 59))", "due_at = due_day.isoformat()", "op-due-at"),
    *many(OPEN, 'due_day.strftime("%d %b %Y").lstrip("0")', 'due_day.strftime("%d %b %Y")', "op-day-fmt"),
    *many(OPEN, "sent to the BG CEO to lock by %s.", "sent to the BG CEO by %s.", "op-bgceo-words"),
    *many(OPEN, "re-place it on the admin card, then Lock Round 2.", "re-place it on the admin card.", "op-admin-words"),
    *many(OPEN, "DELETE FROM talent_box_bu_locks WHERE (period_id=? OR cycle_id=?)", "DELETE FROM talent_box_bu_locks WHERE 0 AND (period_id=? OR cycle_id=?)", "op-members-unlock"),
    *many(OPEN, "AND business_group=? AND company IN (%s)\"\n                       % \",\".join(\"?\" * len(members)), [pid, pid, bg]",
          "AND business_group=? AND company NOT IN (%s)\"\n                       % \",\".join(\"?\" * len(members)), [pid, pid, bg]", "op-members-unlock-only"),
    *many(OPEN, "% \",\".join(\"?\" * len(members)), [pid, pid, bg] + list(members))", "% \"?\", [pid, pid, bg, company])", "op-members-all"),
    *many(OPEN, "(period_id=? OR cycle_id=?) AND business_group=?", "(period_id=? OR cycle_id=?) AND (business_group=? OR 1=1)", "op-lock-key"),
    *many(OPEN, "(period_id=? OR cycle_id=?) AND business_group=?", "(cycle_id=? OR cycle_id=?) AND business_group=?", "op-lock-key"),
    *many(OPEN, "(period_id=? OR cycle_id=?) AND business_group=?", "(period_id=? OR period_id=?) AND business_group=?", "op-lock-cycle-col"),
    *many(OPEN, "cleared = 0\n            pm_s", "cleared = 1\n            pm_s", "op-cleared-zero"),
    *many(OPEN, "if (pm_s and pm_s[\"locked_at\"]) or (pot_s and pot_s[\"locked_at\"]):", "if False:", "op-whole"),
    *many(OPEN, "if (pm_s and pm_s[\"locked_at\"]) or (pot_s and pot_s[\"locked_at\"]):",
          "if (pm_s and pm_s[\"locked_at\"]) and (pot_s and pot_s[\"locked_at\"]):", "op-whole-pm", "op-whole-pot"),
    *many(OPEN, 'if pm_s and pm_s["locked_by"] else', "if pm_s else", "op-whole-by-pm-null"),
    *many(OPEN, 'else None) or me["id"]', "else None) or None", "op-whole-by-me"),
    *many(OPEN, 'else pot_s["locked_by"] if pot_s else None', 'else pot_s["locked_by"] if True else None', "op-whole-by-me"),
    *many(OPEN, "if c not in members]", "if c in members]", "op-whole-others"),
    *many(OPEN, '([""] if any(not p["company"] for p in ctx["population"]) else [])', "([])", "op-whole-unitless"),
    *many(OPEN, '([""] if any(not p["company"] for p in ctx["population"]) else [])', '([""])', "op-whole-unitless"),
    *many(OPEN, "INSERT OR IGNORE INTO talent_box_bu_locks", "INSERT INTO talent_box_bu_locks", "op-whole-ignore"),
    *many(OPEN, '(pid, ctx["cycle_id"], bg, c_, by)', '(pid, ctx["cycle_id"], bg, c_, me["id"])', "op-whole"),
    *many(OPEN, '(pid, ctx["cycle_id"], bg, c_, by)', '(pid, pid, bg, c_, by)', "op-whole-key"),
    *many(OPEN, "UPDATE pm_calibration_sessions SET locked_at=NULL, locked_by=NULL WHERE cycle_id=? AND tier='bgceo' ",
          "UPDATE pm_calibration_sessions SET locked_at=NULL, locked_by=NULL WHERE cycle_id=? AND tier='buceo' ", "op-whole-tier"),
    *many(OPEN, "UPDATE calibration_sessions SET locked_at=NULL, locked_by=NULL WHERE cycle_id=? AND tier='bgceo' ",
          "UPDATE calibration_sessions SET locked_at=NULL, locked_by=NULL WHERE cycle_id=? AND tier='buceo' ", "op-whole-tier"),
    *many(OPEN, "UPDATE pm_calibration_sessions SET locked_at=NULL, locked_by=NULL WHERE cycle_id=?",
          "UPDATE pm_calibration_sessions SET locked_at=NULL, locked_by=NULL WHERE 0 AND cycle_id=?", "op-whole-unlock"),
    *many(OPEN, "UPDATE calibration_sessions SET locked_at=NULL, locked_by=NULL WHERE cycle_id=?",
          "UPDATE calibration_sessions SET locked_at=NULL, locked_by=NULL WHERE 0 AND cycle_id=?", "op-whole-unlock"),
    *many(OPEN, '(ctx["cycle_id"], bg))', "(pid, bg))", "op-whole-unlock-cyc"),
    *many(OPEN, '"AND scope_key=?", (pid, bg))', '"AND scope_key=?", (pid, "BGB"))', "op-whole-key"),
    *many(OPEN, '(ctx["cycle_id"], bg))', '(ctx["cycle_id"], "BGB"))', "op-whole-key"),
    *many(OPEN, 'if window_state(db, "tb_bgceo", cyc["id"]) == "closed":', 'if window_state(db, "tb_bgceo", cyc["id"]) != "closed":', "op-pass-window"),
    *many(OPEN, 'if window_state(db, "tb_bgceo", cyc["id"]) == "closed":', 'if True:', "op-pass-window"),
    *many(OPEN, 'window_state(db, "tb_bgceo", cyc["id"])', 'window_state(db, "tb_x", cyc["id"])', "op-window-cell"),
    *many(OPEN, "until = datetime(due_day.year, due_day.month, due_day.day, 23, 59, 59)", "until = datetime(due_day.year, due_day.month, due_day.day, 23, 59, 0)", "op-pass-until"),
    *many(OPEN, '"Talent Box Round 2: PAT updated for %s" % label', '"Talent Box Round 2: PAT updated for %s" % company', "op-pass-reason-label"),
    *many(OPEN, "PAT updated for", "PAT changed for", "op-pass-reason"),
    *many(OPEN, "if rerr:\n                    raise ValueError(rerr)", "if False:\n                    raise ValueError(rerr)", "op-reason-refusal"),
    *many(OPEN, "for L in ceos:", "for L in ceos[:1]:", "op-pass-loop"),
    *many(OPEN, 'held = _late_held_rows(db, L["id"], "tb_bgceo", cyc["id"], scope=[bg])', 'held = _late_held_rows(db, ceos[0]["id"], "tb_bgceo", cyc["id"], scope=[bg])', "op-held-user", "op-held-per-ceo"),
    *many(OPEN, 'cyc["id"], scope=[bg])', 'cyc["id"], scope=None)', "op-held"),
    *many(OPEN, "if held:", "if False:", "op-held"),
    *many(OPEN, "                        continue", "                        pass", "op-held-continue"),
    *many(OPEN, 'AND until_at < ?",', '",', "op-held-never-shorten"),
    *many(OPEN, "SET until_at=? WHERE id=?", "SET until_at=until_at WHERE id=?", "op-held-extend"),
    *many(OPEN, 'L, "tb_bgceo", bg, unlocking=True)', 'L, "tb_bgceo", bg, unlocking=False)', "op-pass-check"),
    *many(OPEN, "                    if w:\n                        raise ValueError(w)", "                    if False:\n                        raise ValueError(w)", "op-check-refusal", "op-check-refusal-late", "op-check-refusal-whole"),
    *many(OPEN, "        db.rollback()\n        return False, str(e)", "        return False, str(e)", "op-check-refusal-whole", "op-check-refusal-late", "op-check-refusal"),
    *many(OPEN, "        db.rollback()\n        return False, str(e)", '        db.rollback()\n        return False, "x"', "op-check-words"),
    *many(OPEN, "reason, note=False)", "reason, note=True)", "op-pass"),
    *many(OPEN, "fresh = _tb_round_rows_of(db, pid, bg, members)", "fresh = rows", "op-notify-fresh"),
    *many(OPEN, "_tb_round_notify(db, me, bg, fresh, cyc)", "_tb_round_notify(db, me, bg, fresh, cyc, reminder=True)", "op-notify-args"),
    *many(OPEN, 'if sent["queued"]:\n                db.execute', "if False:\n                db.execute", "op-emailed"),
    *many(OPEN, 'if sent["queued"]:\n                db.execute', "if True:\n                db.execute", "op-emailed-zero"),
    *many(OPEN, NOTIFY_SQL_END, NOTIFY_SQL_END.replace('% ",".join("?" * len(members)), [pid, bg] + list(members))', '% "?", [pid, bg, company])'), "op-emailed-members"),
    *many(OPEN, 'sent["queued"], sent["skipped"])\n', 'sent["skipped"], sent["queued"])\n', "op-sent-note"),
    *many(OPEN, '"Group People re-place it on the admin card" if mode == "admin"', '"x" if mode == "admin"', "op-audit-admin"),
    *many(OPEN, '"tb_round_open"', '"tb_round_x"', "op-audit-admin"),
    *many(OPEN, "pushed to the BG CEO to lock by %s", "pushed to the BG CEO by %s", "op-audit-bgceo"),
    *many(OPEN, "; the whole group's lock was lifted for it", "", "op-audit-lifted"),
    *many(OPEN, '(mode == "bgceo" and fresh and fresh[0]["cleared_bg_lock"])', "(fresh and fresh[0][\"cleared_bg_lock\"])", "op-audit-lifted-only-bgceo"),
    *many(OPEN, OPEN_UPD, OPEN_UPD.replace('% ",".join("?" * len(members))', '% "?"').replace("+ list(members))", ", company])"), "op-update-members", "op-update"),
    *many(OPEN, '[mode, me["id"], remark, due_at,', '[mode, me["id"], "", due_at,', "op-update"),
    *many(OPEN, "_tb_round_write_skips(db, cyc, skips)\n    if mode ==", "pass\n    if mode ==", "op-skips-after"),
    *many(OPEN, "        db.commit()\n    except ValueError as e:", "        _tb_round_write_skips(db, cyc, skips)\n        db.commit()\n    except ValueError as e:", "op-skips-after-commit"),
    *many(OPEN, "    except Exception:\n        db.rollback()\n        raise", "    except Exception:\n        raise", "op-notify-raise"),
    *many(OPEN, 'elif skips:\n        msg += " No email went: %s." % skips[0][2]', 'elif True:\n        msg += " No email went: %s." % skips[0][2]', "op-no-email-empty"),
    *many(OPEN, "skips[0][2]", "skips[0][1]", "op-no-email-words"),
    *many(OPEN, "elif skips:", "if skips:", "op-queued-over-skips"),
    *many(OPEN, '" Emailed the BG CEO."', '" Emailed."', "op-queued-over-skips"),
    *many(SAVE, "if r is None:   # the first save", "if True:   # the first save", "as-later", "as-later-keeps"),
    # _tb_round_remind
    *many(REM, "if not is_super(me):", "if False:", "rm-super"),
    *many(REM, "if not period or not cyc or company not in org_map(db).get(bg, []):", "if not cyc or company not in org_map(db).get(bg, []):", "rm-period"),
    *many(REM, "if not period or not cyc or company not in org_map(db).get(bg, []):", "if not period or company not in org_map(db).get(bg, []):", "rm-cycle"),
    *many(REM, "if not period or not cyc or company not in org_map(db).get(bg, []):", "if not period or not cyc:", "rm-unit"),
    *many(REM, "if not rows or any(", "if any(", "rm-rows"),
    *many(REM, 'any(r["mode"] != "bgceo" for r in rows)', "False", "rm-mode"),
    *many(REM, 'any(r["mode"] != "bgceo" for r in rows)', 'rows[0]["mode"] != "bgceo"', "rm-mode-any"),
    *many(REM, '_tb_round_state(rows[0]) != "open"', "False", "rm-state-open"),
    *many(REM, 'label = _tb_round_label(bg, grp["lead"])', "label = _tb_round_label(bg, company)", "rm-label"),
    *many(REM, "if not _tb_round_seated(db, bg):", "if False:", "rm-seat"),
    *many(REM, "(display_bg(bg) or bg)", "bg", "rm-seat"),
    *many(REM, "rows, cyc, reminder=True)", "rows, cyc, reminder=False)", "rm-notify-reminder"),
    *many(REM, "rows, cyc, reminder=True)", "rows[:1], cyc, reminder=True)", "rm-notify-rows"),
    *many(REM, "SET reminded_at=datetime('now')", "SET emailed_at=datetime('now')", "rm-update"),
    *many(REM, REM_UPD, REM_UPD.replace('% ",".join("?" * len(grp["members"])), [pid, bg] + list(grp["members"]))', '% "?", [pid, bg, company])'), "rm-members"),
    *many(REM, '"tb_round_remind"', '"tb_round_x"', "rm-audit"),
    *many(REM, 'label, sent["queued"], sent["skipped"]))', 'label, sent["skipped"], sent["queued"]))', "rm-audit-counts"),
    *many(REM, 'if sent["queued"]:\n        return True', 'if not sent["queued"]:\n        return True', "rm-ok"),
    *many(REM, "(skips[0][2] if skips", "(skips[0][1] if skips", "rm-fail-words"),
    *many(REM, '"nobody to send to"', '"x"', "rm-fail-empty"),
    *many(REM, '        db.execute("UPDATE tb_rounds SET reminded_at', '        sent["queued"] and db.execute("UPDATE tb_rounds SET reminded_at', "rm-fail-update"),
    *many(REM, "sent, skips = _tb_round_notify(db, me, bg, rows, cyc, reminder=True)",
          "sent, skips = _tb_round_notify(db, me, bg, rows, cyc, reminder=True)\n        _tb_round_write_skips(db, cyc, skips)", "rm-skips-after-commit"),
    # _tb_round_lock
    *many(LCK, "if not is_super(me):", "if False:", "lk-super"),
    *many(LCK, "if not period or company not in org_map(db).get(bg, []):", "if company not in org_map(db).get(bg, []):", "lk-period"),
    *many(LCK, "if not period or company not in org_map(db).get(bg, []):", "if not period:", "lk-unit"),
    *many(LCK, 'if st == "locked":', "if False:", "lk-locked"),
    *many(LCK, 'if st not in ("open", "due"):', "if False:", "lk-none"),
    *many(LCK, '("open", "due")', '("open", "due", "waiting", "same")', "lk-none-state"),
    *many(LCK, "if rows and len(rows) == len(members) else", "if rows else", "lk-partial"),
    *many(LCK, 'if rows[0]["mode"] == "bgceo" and st == "open":', "if False:", "lk-with-ceo"),
    *many(LCK, 'if rows[0]["mode"] == "bgceo" and st == "open":', 'if st == "open":', "lk-ok"),
    *many(LCK, 'if rows[0]["mode"] == "bgceo" and st == "open":', 'if rows[0]["mode"] == "bgceo":', "lk-due-ok"),
    *many(LCK, '.split(",")[0])', '.split(",")[1])', "lk-with-ceo-day"),
    *many(LCK, "if not ctx:\n        return False, why", "if False:\n        return False, why", "lk-ctx"),
    *many(LCK, 'if st == "locked":', 'if st == "locked" and _tb_round_ctx(db, me, bg)[0]:', "lk-order-ctx"),
    *many(LCK, 'if rows[0]["mode"] == "bgceo" and st == "open":', 'if rows[0]["mode"] == "bgceo" and st == "open" and not tb_limit_lock_refusal(db, "super", {}, [lead]):', "lk-order-limit"),
    *many(LCK, "if lim:\n        return False, lim", "if False:\n        return False, lim", "lk-limit"),
    *many(LCK, '"super" if is_super(me) else "bgceo"', '"bgceo"', "lk-limit-tier"),
    *many(LCK, "ctx, [lead])", "ctx, [company])", "lk-limit-units"),
    *many(LCK, "ctx, lead, note=", "ctx, company, note=", "lk-lead"),
    *many(LCK, 'label = _tb_round_label(bg, lead)', "label = _tb_round_label(bg, company)", "lk-lead"),
    *many(LCK, "; Round 2 locked by Group People", "; Round 2 locked", "lk-core-args"),
    *many(LCK, 'rr = rows[0]["remark"] or ""', 'rr = ""', "lk-note-remark"),
    *many(LCK, 'if rr and rr not in (_super_remark_now() or "")', "if True", "lk-note-none"),
    *many(LCK, 'rr and rr not in (_super_remark_now() or "")', "rr", "lk-note-dup"),
    *many(LCK, 'rr and rr not in (_super_remark_now() or "")', "rr and False", "lk-note-other"),
    *many(LCK, 'if res["whole"]', "if True", "lk-whole"),
    *many(LCK, 'if res["whole"]', "if False", "lk-whole"),
    *many(LCK, '"Round 2 is locked for %s.%s"', '"Round 2 is locked for %s%s"', "lk-ok-words"),
)


@unittest.skipUnless(HAVE, "the OneHR checkout is not available (set ONEHR_REPO)")
class Yearend3b2(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.src = yearend_3b2.load(REPO)

    def test_fixture_rederives_exactly(self):
        got = yearend_3b2.derive(self.src, CASES)
        self.assertEqual(got, EXPECTED)
        self.assertEqual(yearend_3b2.provenance(self.src), FIXTURE["provenance"])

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
            got = yearend_3b2.derive(self.src, CASES, (name, old, new))
            changed = {i for i in got if got[i] != EXPECTED[i]}
            if changed & tagged[guard]:
                caught.add(guard)
            else:
                bad.append("%s %r !~ %s (changed %s)" % (name, old[:50], guard, sorted(changed)))
        for name, old, new, guards in EQUIVALENT:
            self.assertEqual(self.src["app"][name][1].count(old), 1, "%s: %r must match once" % (name, old))
            self.assertEqual(yearend_3b2.derive(self.src, CASES, (name, old, new)), EXPECTED, "equivalent mutant changed a case")
            caught.update(guards)
        self.assertEqual(bad, [])
        self.assertEqual(set(tagged) - caught, set(), "guards with no mutant")


if __name__ == "__main__":
    unittest.main()
