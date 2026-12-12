"""Year-End slice 3b-3 (part 2b): Talent Box Round 2's _tb_round_decorate and _tb_admin_round re-derive exactly from OneHR's own code (over the
real helpers they read), and every guard is falsified by a named mutant (or proven EQUIVALENT / CLOSURE_ONLY).

Run: python3.11 -m unittest scripts/onehr-parity/tests/test_yearend_3b3c.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import yearend_3b3c as Y  # noqa: E402

Y.slice_a.require_python_pin("test yearend 3b3c")
REPO = os.environ.get("ONEHR_REPO", Y.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(Y.CASES_PATH))["cases"]
FIXTURE = json.load(open(Y.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}
DOCUMENTARY = set()   # guards the cases show but no mutant can falsify (none)


def many(name, old, new, *guards):
    return tuple((name, old, new, g) for g in guards)


D, A = "_tb_round_decorate", "_tb_admin_round"
MUTANTS = (
    # ---------------- _tb_round_decorate: the pill and the early returns
    *many(D, 'marks = r2.pop("_marks", {})', 'marks = r2.get("_marks", {})', "dc-pop-marks"),
    *many(D, 'out["round2"] = r2', 'out["round2"] = {}', "dc-round2"),
    *many(D, 'by_co = {m: v for v in r2["units"] for m in v["members"]}', 'by_co = {v["key"]: v for v in r2["units"]}', "dc-pill-members"),
    *many(D, 'c["round"] = {"state": v["state"], "forecast": v["forecast"], "actual": v["actual"]}', 'c["round"] = {"state": v["state"], "forecast": v["actual"], "actual": v["forecast"]}', "dc-pill"),
    *many(D, 'c["round"] = {"state": v["state"], "forecast": v["forecast"], "actual": v["actual"]}', 'c["round"] = {"state": "open", "forecast": v["forecast"], "actual": v["actual"]}', "dc-pill"),
    *many(D, "        if v:\n", "        if True:\n", "dc-pill-miss"),
    *many(D, 'for c in out.get("companies") or []:', 'for c in out["companies"]:', "dc-companies-none"),
    *many(D, "if not on or not marks:", "if not on:", "dc-no-marks"),
    *many(D, "if not on or not marks:", "if not marks:", "dc-no-on"),
    *many(D, 'if r2["tab"] == "1":', 'if r2["tab"] != "2":', "dc-tab-else"),
    *many(D, 'if r2["tab"] == "1":', 'if str(r2["tab"]) != "2":', "dc-tab-else"),
    # tab 1: the Round 1 record
    *many(D, 'key = ("%s|%s" % (colof(mk["perf"]), mk["pot"])) if mk and mk["perf"] and mk["pot"] else ""',
          'key = ("%s|%s" % (mk["perf"], mk["pot"])) if mk and mk["perf"] and mk["pot"] else ""', "dc1-place"),
    *many(D, 'if mk and mk["perf"] and mk["pot"] else ""\n                if (p.get', 'if mk["perf"] and mk["pot"] else ""\n                if (p.get', "dc1-mark-none"),
    *many(D, 'if p.get("offline") and not mk:', 'if p.get("offline"):', "dc1-offline"),
    *many(D, 'if p.get("offline") and not mk:', 'if not mk:', "dc1-offline"),
    *many(D, 'mk = {"perf": p.get("perf"), "pot": p.get("pot")}', 'mk = {"perf": p.get("pot"), "pot": p.get("perf")}', "dc1-offline"),
    *many(D, 'if (p.get("company") or "") not in members or key not in fresh:', 'if (p.get("company") or "") not in members:', "dc1-unplaced"),
    *many(D, 'if (p.get("company") or "") not in members or key not in fresh:', 'if key not in fresh:', "dc1-members"),
    *many(D, 'if (p.get("company") or "") not in members or key not in fresh:', 'if (p.get("company") or "") in members or key not in fresh:', "dc1-members"),
    *many(D, '"missing": ["not in the Round 1 record"]', '"missing": []', "dc1-unplaced"),
    *many(D, 'unplaced = list(out.get("unplaced") or [])', "unplaced = []", "dc1-unplaced-keep"),
    *many(D, 'unplaced = list(out.get("unplaced") or [])', 'unplaced = list(out["unplaced"])', "dc1-unplaced-keep"),
    *many(D, "q = dict(p, perf=mk[\"perf\"], pot=mk[\"pot\"], category=label_of[key], moved=False,", "q = dict(p, perf=mk[\"perf\"], pot=mk[\"pot\"], category=p[\"category\"], moved=False,", "dc1-person"),
    *many(D, "category=label_of[key], moved=False, up=False,", "category=label_of[key], moved=True, up=False,", "dc1-person"),
    *many(D, "moved=False, up=False, from_cat=None,", "moved=False, up=True, from_cat=None,", "dc1-person"),
    *many(D, "from_key=None, locked=True)", "from_key=None, locked=False)", "dc1-person"),
    *many(D, "from_cat=None,\n", "from_cat='',\n", "dc1-person"),
    *many(D, 'fresh[key]["n"] += 1', 'fresh[key]["n"] += 2', "dc1-counts"),
    *many(D, 'rows_n[mk["pot"]] += 1', 'rows_n[mk["pot"]] += 2', "dc1-counts"),
    *many(D, 'cols_n[colof(mk["perf"])] += 1', 'cols_n[colof(mk["perf"])] += 2', "dc1-counts"),
    *many(D, 'r["n"] = rows_n.get(r["key"], 0)', 'r["n"] = rows_n.get(r["key"], 1)', "dc1-counts"),
    *many(D, 'out["placed"] = sum(cols_n.values())', 'out["placed"] = sum(cols_n.values()) + 1', "dc1-counts"),
    *many(D, 'out["cells"] = [fresh[c["key"]] for c in out["cells"]]', 'out["cells"] = [fresh[c["key"]] for c in reversed(out["cells"])]', "dc1-place"),
    *many(D, 'if mk["perf"] in pd:', "if True:", "dc1-pd"),
    *many(D, 'pd[mk["perf"]] += 1', 'pd[mk["perf"]] += 2', "dc1-pd"),
    *many(D, 'out["perf_curve"] = _tb_round_perf_curve(pd, on["before_key"], on["forecast_pct"])', 'out["perf_curve"] = _tb_round_perf_curve(pd, "normal", on["forecast_pct"])', "dc1-curve"),
    *many(D, 'out["perf_curve"] = _tb_round_perf_curve(pd, on["before_key"], on["forecast_pct"])', 'out["perf_curve"] = _tb_round_perf_curve(pd, on["before_key"], None)', "dc1-curve"),
    *many(D, 'out["curve"] = {"label": PM_CURVE_LABELS[on["before_key"]][0]}', 'out["curve"] = {"label": PM_CURVE_LABELS["normal"][0]}', "dc1-curve-label"),
    *many(D, 'out["pat"] = on["forecast_pct"]', 'out["pat"] = None', "dc1-pat"),
    *many(D, 'c["pat"], c["tb_locked"] = on["forecast_pct"], True', 'c["pat"], c["tb_locked"] = on["forecast_pct"], False', "dc1-companies"),
    *many(D, 'c["pat"], c["tb_locked"] = on["forecast_pct"], True', 'c["pat"], c["tb_locked"] = None, True', "dc1-companies"),
    *many(D, "for c in out[\"companies\"]:\n            if c[\"key\"] in members:", "for c in out[\"companies\"]:\n            if True:", "dc1-companies"),
    *many(D, 'out["locked"] = out["both_locked"] = out["bu_locked"] = True', 'out["locked"] = out["both_locked"] = True', "dc1-flags"),
    *many(D, 'out["locked"] = out["both_locked"] = out["bu_locked"] = True', 'out["locked"] = out["bu_locked"] = True', "dc1-flags"),
    *many(D, 'out["locked"] = out["both_locked"] = out["bu_locked"] = True', 'out["both_locked"] = out["bu_locked"] = True', "dc1-flags"),
    *many(D, 'out["cap_on"] = False\n        out.pop("limits", None)', 'out["cap_on"] = True\n        out.pop("limits", None)', "dc1-flags"),
    *many(D, 'out.pop("limits", None)', 'out.get("limits")', "dc1-flags"),
    *many(D, 'out.pop("limits", None)', 'out.pop("limits")', "dc1-limits-absent"),
    # tab 2: the live box
    *many(D, 'if not mk or (p.get("company") or "") not in members:', 'if (p.get("company") or "") not in members:', "dc2-no-mark"),
    *many(D, 'if not mk or (p.get("company") or "") not in members:', "if not mk:", "dc2-member"),
    *many(D, 'was = ("%s|%s" % (colof(mk["perf"]), mk["pot"])) if mk["perf"] and mk["pot"] else ""', 'was = ("%s|%s" % (mk["perf"], mk["pot"])) if mk["perf"] and mk["pot"] else ""', "dc2-group"),
    *many(D, 'now = "%s|%s" % (colof(p["perf"]), p["pot"]) if p.get("perf") and p.get("pot") else ""', 'now = "%s|%s" % (p["perf"], p["pot"]) if p.get("perf") and p.get("pot") else ""', "dc2-group"),
    *many(D, 'now = "%s|%s" % (colof(p["perf"]), p["pot"]) if p.get("perf") and p.get("pot") else ""', 'now = "%s|%s" % (colof(p["perf"]), p["pot"])', "dc2-now-complete"),
    *many(D, "mv = bool(was and now and was != now and was in label_of)", "mv = bool(was and now and was in label_of)", "dc2-moved"),
    *many(D, "mv = bool(was and now and was != now and was in label_of)", "mv = bool(was and now and was != now)", "dc2-was-known"),
    *many(D, "mv = bool(was and now and was != now and was in label_of)", "mv = bool(was and was != now and was in label_of)", "dc2-now-complete"),
    *many(D, "delta = (cols.index(now.split(\"|\")[0]) - cols.index(was.split(\"|\")[0])", "delta = (cols.index(was.split(\"|\")[0]) - cols.index(now.split(\"|\")[0])", "dc2-delta"),
    *many(D, "+ pots.index(was.split(\"|\")[1]) - pots.index(now.split(\"|\")[1]))", "+ pots.index(now.split(\"|\")[1]) - pots.index(was.split(\"|\")[1]))", "dc2-delta"),
    *many(D, "delta = (cols.index(now.split(\"|\")[0]) - cols.index(was.split(\"|\")[0])\n                         + pots.index(was.split(\"|\")[1]) - pots.index(now.split(\"|\")[1]))",
          "delta = (cols.index(now.split(\"|\")[0]) - cols.index(was.split(\"|\")[0]))", "dc2-delta"),
    *many(D, "delta = (cols.index(now.split(\"|\")[0]) - cols.index(was.split(\"|\")[0])\n                         + pots.index(was.split(\"|\")[1]) - pots.index(now.split(\"|\")[1]))",
          "delta = (pots.index(was.split(\"|\")[1]) - pots.index(now.split(\"|\")[1]))", "dc2-delta"),
    *many(D, 'p["moved"], p["up"] = mv, bool(mv and delta > 0)', 'p["moved"], p["up"] = mv, bool(mv and delta >= 0)', "dc2-delta"),
    *many(D, 'p["moved"], p["up"] = mv, bool(mv and delta > 0)', 'p["moved"], p["up"] = mv, bool(mv and delta < 0)', "dc2-delta"),
    *many(D, 'p["moved"], p["up"] = mv, bool(mv and delta > 0)', 'p["moved"], p["up"] = mv, bool(mv and delta > 0) or (not mv and now != "")', "dc2-moved"),
    *many(D, 'p["from_cat"] = label_of.get(was) if mv else None', "p[\"from_cat\"] = label_of.get(was)", "dc2-from"),
    *many(D, 'p["from_key"] = was if mv else None', 'p["from_key"] = was', "dc2-from"),
    *many(D, 'p["from_cat"] = label_of.get(was) if mv else None', 'p["from_cat"] = label_of.get(now) if mv else None', "dc2-from"),
    *many(D, 'if on["state"] == "due":', 'if on["state"] in ("due", "locked"):', "dc2-due-locked"),
    *many(D, 'if on["state"] == "due":', 'if on["state"] != "open":', "dc2-due-locked"),
    *many(D, 'p["locked"] = True   # past', 'p["locked"] = False   # past', "dc2-due-locked"),
    *many(D, 'if on["state"] == "open":\n        out["cap_on"] = False', 'if on["state"] in ("open", "due"):\n        out["cap_on"] = False', "dc2-due-cap"),
    *many(D, 'if on["state"] == "open":\n        out["cap_on"] = False', 'if on["state"] != "locked":\n        out["cap_on"] = False', "dc2-due-cap"),
    *many(D, 'out["cap_on"] = False\n        out["cap_usage"] = {}', 'out["cap_on"] = True\n        out["cap_usage"] = {}', "dc2-open-cap"),
    *many(D, 'out["cap_usage"] = {}', 'out["cap_usage"] = None', "dc2-open-cap"),
    # ---------------- _tb_admin_round
    *many(A, 'sup = is_super(me)', 'sup = True', "ar-sup"),
    *many(A, 'ru = next((x for x in rs["units"] if company in x["members"]), None)', 'ru = next((x for x in rs["units"] if company == x["key"]), None)', "ar-ru-member"),
    *many(A, 'state = ru["state"] if ru else "none"', 'state = ru["state"] if ru else "open"', "ar-none"),
    *many(A, '(ru["label"] if ru else _talent_box_bu_label(bg, company))', '(ru["label"] if ru else company)', "ar-label-fallback"),
    *many(A, '"bg": bg, "bg_label": display_bg(bg)', '"bg": bg, "bg_label": bg', "ar-base"),
    *many(A, '"ceo": ceo_names, "picked": bool(picked)', '"ceo": [], "picked": bool(picked)', "ar-base"),
    *many(A, '"picked": bool(picked)', '"picked": picked', "ar-picked"),
    *many(A, '"remark_max": SUPER_BAND_REMARK_MAX, "hold": rs["hold"]', '"remark_max": 500, "hold": rs["hold"]', "ar-base"),
    *many(A, '"hold": rs["hold"], "moved_n": 0', '"hold": [], "moved_n": 0', "ar-hold"),
    *many(A, '"n": round_n, "sup": sup, "state": state', '"n": 2, "sup": sup, "state": state', "ar-base"),
    *many(A, '"mode": ru["mode"] if ru else None', '"mode": None', "ar-base"),
    *many(A, '"bg_locked": bool(ru and ru["bg_locked"])', '"bg_locked": False', "ar-bg-locked"),
    *many(A, '"released": bool(ru and ru["released"])', '"released": False', "ar-released"),
    *many(A, '"company": (ru["company"] if ru else company), "key": (ru["key"] if ru else company)', '"company": company, "key": (ru["key"] if ru else company)', "ar-company-key"),
    *many(A, '"company": (ru["company"] if ru else company), "key": (ru["key"] if ru else company)', '"company": (ru["company"] if ru else company), "key": company', "ar-company-key"),
    *many(A, '(ru["round_ids"][0] if ru and ru["round_ids"] else None)', '(ru["round_ids"][-1] if ru and ru["round_ids"] else None)', "ar-base"),
    *many(A, '(ru["round_ids"][0] if ru and ru["round_ids"] else None)', '(ru["round_ids"][0] if ru else None)', "ar-empty-ids"),
    *many(A, '"shifted": bool(ru and ru["shifted"])', '"shifted": False', "ar-base"),
    *many(A, '"forecast": (ru["forecast_text"] if ru else ""), "actual": (ru["actual_text"] if ru else "")', '"forecast": (ru["actual_text"] if ru else ""), "actual": (ru["forecast_text"] if ru else "")', "ar-base"),
    *many(A, '"before": (ru["curve_before_label"] if ru else ""), "after": (ru["curve_after_label"] if ru else "")', '"before": (ru["curve_after_label"] if ru else ""), "after": (ru["curve_before_label"] if ru else "")', "ar-base"),
    *many(A, '"can_write": bool(sup and round_n == 2)', '"can_write": bool(sup)', "ar-can-write"),
    *many(A, '"can_write": bool(sup and round_n == 2)', '"can_write": bool(round_n == 2)', "ar-can-write"),
    *many(A, 'if ru and not r["before"]:', 'if ru and r["before"]:', "ar-before-live"),
    *many(A, 'if ru and not r["before"]:', 'if not r["before"]:', "ar-before-own"),
    *many(A, 'live = (payload.get("perf_curve") or {}).get("curve") or {}\n        r["before"] = live.get("label") or ""', 'live = payload["perf_curve"].get("curve") or {}\n        r["before"] = live.get("label") or ""', "ar-before-live-none"),
    *many(A, 'live = (payload.get("perf_curve") or {}).get("curve") or {}\n        r["before"] = live.get("label") or ""', 'live = (payload.get("perf_curve") or {}).get("curve")\n        r["before"] = live.get("label") or ""', "ar-before-live-none"),
    *many(A, 'r["before"] = live.get("label") or ""', 'r["before"] = live.get("label")', "ar-before-live-none"),
    *many(A, 'if ru and ru["round_ids"] and state != "none":', 'if ru and state != "none":', "ar-empty-ids"),
    *many(A, 'if ru and ru["round_ids"] and state != "none":', 'if ru and ru["round_ids"]:', "ar-state-none-skip"),
    *many(A, 'marks.update(v["marks"])', 'marks = v["marks"]', "ar-marks-merge"),
    *many(A, "        if round_n == 1:\n            _tb_r2_as_round1", "        if round_n == 2:\n            _tb_r2_as_round1", "ar-r1-record"),
    *many(A, "row = _tb_round_row(db, pid, bg, ru[\"key\"])", "row = _tb_round_row(db, pid, bg, company)", "ar-row"),
    *many(A, "        if row:\n", "        if True:\n", "ar-row-missing"),
    *many(A, 'r["opened"] = _tb_r2_when(row["opened_at"], True)', 'r["opened"] = _tb_r2_when(row["opened_at"])', "ar-row"),
    *many(A, 'r["opened_by"] = nm(row["opened_by"])', 'r["opened_by"] = nm(row["locked_by"])', "ar-row"),
    *many(A, 'r["locked"] = _tb_r2_when(row["locked_at"], True)', 'r["locked"] = _tb_r2_when(row["locked_at"])', "ar-locked-by"),
    *many(A, 'r["locked_by"] = nm(row["locked_by"])', 'r["locked_by"] = nm(row["opened_by"])', "ar-locked-by"),
    *many(A, '_lr["role"] == "admin")', '_lr["role"] == "user")', "ar-locked-gp"),
    *many(A, 'r["locked_gp"] = bool(_lr and _lr["role"] == "admin")', 'r["locked_gp"] = bool(_lr)', "ar-locked-gp"),
    *many(A, 'r["locked_gp"] = bool(_lr and _lr["role"] == "admin")', 'r["locked_gp"] = _lr["role"] == "admin"', "ar-locked-gp"),
    *many(A, 'r["emailed"] = bool(row["emailed_at"])', 'r["emailed"] = bool(row["opened_at"])', "ar-row"),
    *many(A, 'r["reminded"] = _tb_r2_when(row["reminded_at"], True)', 'r["reminded"] = _tb_r2_when(row["reminded_at"])', "ar-row"),
    *many(A, 'r["remark"] = row["remark"] or ""', 'r["remark"] = row["remark"]', "ar-row-blank"),
    *many(A, 'r["moved_n"] = payload.get("moved_n", 0) if round_n == 2 else 0', 'r["moved_n"] = payload.get("moved_n", 0)', "ar-moved-n"),
    *many(A, 'payload.get("moved_n", 0) if round_n == 2 else 0', 'payload.get("moved_n", 1) if round_n == 2 else 0', "ar-moved-n"),
    *many(A, 'if ru and ru["due_on"]:', 'if ru:', "ar-due-none"),
    *many(A, 'r["due_on"], r["due_text"] = ru["due_on"], _tb_r2_on(ru["due_on"])', 'r["due_on"], r["due_text"] = ru["due_text"], _tb_r2_on(ru["due_on"])', "ar-due"),
    *many(A, '    if sup and round_n == 2:\n        d_, _w', '    if round_n == 2:\n        d_, _w', "ar-due-default"),
    *many(A, '    if sup and round_n == 2:\n        d_, _w', '    if sup:\n        d_, _w', "ar-due-default"),
    *many(A, 'r["due_default"], r["due_min"] = d_.isoformat(), _today_myt().isoformat()', 'r["due_default"], r["due_min"] = _today_myt().isoformat(), d_.isoformat()', "ar-due-default"),
    *many(A, 'r["editable"] = bool(ru and ((state == "open" and ru["mode"] == "admin") or state == "due") and not ru["released"])',
          'r["editable"] = bool(ru and ((state == "open") or state == "due") and not ru["released"])', "ar-edit"),
    *many(A, 'r["editable"] = bool(ru and ((state == "open" and ru["mode"] == "admin") or state == "due") and not ru["released"])',
          'r["editable"] = bool(ru and ((state == "open" and ru["mode"] == "admin") or state in ("due", "locked")) and not ru["released"])', "ar-edit-state"),
    *many(A, 'r["editable"] = bool(ru and ((state == "open" and ru["mode"] == "admin") or state == "due") and not ru["released"])',
          'r["editable"] = bool(ru and ((state == "open" and ru["mode"] == "admin")) and not ru["released"])', "ar-edit"),
    *many(A, 'r["editable"] = bool(ru and ((state == "open" and ru["mode"] == "admin") or state == "due") and not ru["released"])',
          'r["editable"] = bool(ru and ((state == "open" and ru["mode"] == "admin") or state == "due"))', "ar-edit-released"),
    *many(A, 'r["r1_move"] = bool(sup and round_n == 1 and ru and state == "none"', 'r["r1_move"] = bool(sup and ru and state == "none"', "ar-r1-move-round"),
    *many(A, 'r["r1_move"] = bool(sup and round_n == 1 and ru and state == "none"', 'r["r1_move"] = bool(sup and round_n == 1 and ru', "ar-r1-move-state"),
    *many(A, 'r["r1_move"] = bool(sup and round_n == 1 and ru and state == "none"', 'r["r1_move"] = bool(sup and round_n == 1 and state == "none"', "ar-r1-move-unit"),
    *many(A, "_tb_r1_super_move_refusal(db, me, ctx, ru[\"key\"]) is None)", "_tb_r1_super_move_refusal(db, me, ctx, ru[\"key\"]) is not None)", "ar-r1-move-refusal"),
    *many(A, "_tb_r1_super_move_refusal(db, me, ctx, ru[\"key\"]) is None)", "True)", "ar-r1-move-refusal"),
    # the foot
    *many(A, 'if round_n == 2 and ru:\n        if state == "none"', 'if ru:\n        if state == "none"', "ar-foot-r2-only"),
    *many(A, 'if state == "none" and not ru["bg_locked"]:', 'if state == "none":', "ar-foot-none-locked"),
    *many(A, 'ft = ("", "Round 2 starts after the BG CEO locks this unit")', 'ft = ("ok", "Round 2 starts after the BG CEO locks this unit")', "ar-foot-none-open"),
    *many(A, 'ft = ("ok", "Round 1 locked by the BG CEO · Round 2 not started")', 'ft = ("warn", "Round 1 locked by the BG CEO · Round 2 not started")', "ar-foot-none-locked"),
    *many(A, 'ft = ("ok", "Round 1 stands: the curve did not change")', 'ft = ("warn", "Round 1 stands: the curve did not change")', "ar-foot-same"),
    *many(A, 'elif state == "same":', 'elif state == "waiting":', "ar-foot-same"),
    *many(A, 'ft = ("warn", "Round 1 locked · Round 2 not started")', 'ft = ("ok", "Round 1 locked · Round 2 not started")', "ar-foot-waiting"),
    *many(A, 'elif state == "waiting":', 'elif state == "same":', "ar-foot-waiting"),
    *many(A, 'elif state == "open" and ru["mode"] == "bgceo":', 'elif state == "open":', "ar-foot-placing"),
    *many(A, 'ft = ("warn", "With the BG CEO: not locked yet")', 'ft = ("ok", "With the BG CEO: not locked yet")', "ar-foot-bgceo"),
    *many(A, 'elif state in ("open", "due") and not r["editable"]:', 'elif state in ("open", "due"):', "ar-foot-placing"),
    *many(A, 'elif state in ("open", "due") and not r["editable"]:', 'elif state in ("open",) and not r["editable"]:', "ar-foot-due"),
    *many(A, 'if state == "open"\n                  else "Past its lock-by day: Group People finish it")', 'if state == "due"\n                  else "Past its lock-by day: Group People finish it")', "ar-foot-due"),
    *many(A, 'ft = ("warn", "Round 2 is open: Group People are placing this unit"', 'ft = ("ok", "Round 2 is open: Group People are placing this unit"', "ar-foot-placing"),
    *many(A, 'elif state == "locked":', 'elif state in ("locked", "due"):', "ar-foot-due"),
    *many(A, 'ft = ("ok", "Round 2 locked by %s%s"', 'ft = ("warn", "Round 2 locked by %s%s"', "ar-foot-locked"),
    *many(A, '"Group People" if (ru["mode"] == "admin" or r.get("locked_gp")) else "the BG CEO"', '"Group People" if r.get("locked_gp") else "the BG CEO"', "ar-foot-locked-who"),
    *many(A, '"Group People" if (ru["mode"] == "admin" or r.get("locked_gp")) else "the BG CEO"', '"Group People" if ru["mode"] == "admin" else "the BG CEO"', "ar-foot-locked-who"),
    *many(A, '"Group People" if (ru["mode"] == "admin" or r.get("locked_gp")) else "the BG CEO"', '"the BG CEO" if (ru["mode"] == "admin" or r.get("locked_gp")) else "Group People"', "ar-foot-locked-who"),
    *many(A, '(", " + _tb_r2_when(ru["locked_at"])) if ru["locked_at"] else ""', '(", " + _tb_r2_when(ru["locked_at"]))', "ar-foot-locked-when"),
    *many(A, '(", " + _tb_r2_when(ru["locked_at"])) if ru["locked_at"] else ""', '""', "ar-foot-locked-time"),
    *many(A, "    r[\"foot\"] = ft\n", "    r[\"foot\"] = None\n", "ar-foot-none-open"),
    *many(A, "            _tb_r2_moves_since_round1(payload, marks)", "            pass", "ar-moves"),
    *many(A, "_tb_r1_super_move_refusal(db, me, ctx, ru[\"key\"]) is None)", "False)", "ar-r1-move"),
    *many(A, "    ft = None\n", "    ft = (\"\", \"\")\n", "ar-foot-none"),
)

# EQUIVALENT: change no case (the reason says why). (name, old, new, guards)
EQUIVALENT = (
    (A, 'nm = lambda uid: (db.execute("SELECT full_name FROM users WHERE id=?", (uid,)).fetchone() or [""])[0] if uid else ""', 'nm = lambda uid: (db.execute("SELECT full_name FROM users WHERE id=?", (uid,)).fetchone() or [""])[0]', ("ar-name-none",)),   # id = NULL matches no row, so the name is "" either way
    (A, '_lr = db.execute("SELECT role FROM users WHERE id=?", (row["locked_by"],)).fetchone() if row["locked_by"] else None', '_lr = db.execute("SELECT role FROM users WHERE id=?", (row["locked_by"],)).fetchone()', ("ar-name-none",)),   # likewise: a NULL locked_by finds no user
    (D, 'was = ("%s|%s" % (colof(mk["perf"]), mk["pot"])) if mk["perf"] and mk["pot"] else ""', 'was = "%s|%s" % (colof(mk["perf"]), mk["pot"])', ("dc2-mark-complete",)),   # a half-empty key ("None|Mid", "|Mid") is never a cell key, so `was in label_of` is false and the move is not counted either way
    (D, "mv = bool(was and now and was != now and was in label_of)", "mv = bool(now and was != now and was in label_of)", ("dc2-was-known",)),   # an empty `was` is never in label_of
    (D, 'out["placed"] = sum(cols_n.values())', 'out["placed"] = sum(rows_n.values())', ("dc1-counts",)),   # every placed person adds one to a column and one to a row
    (D, 'key = ("%s|%s" % (colof(mk["perf"]), mk["pot"])) if mk and mk["perf"] and mk["pot"] else ""', 'key = ("%s|%s" % (colof(mk["perf"]), mk["pot"])) if mk else ""', ("dc1-mark-complete",)),   # a key built from a missing perf or pot ("None|Mid") is never one of the 9 cells, so the person is unplaced either way
    (D, 'c["n"] = cols_n.get(c["key"], 0)', 'c["n"] = cols_n.get(c["key"], 1)', ("dc1-counts",)),   # cols_n is built from these same column keys, so the default is never read
    (A, 'd_, _w = _tb_round_due_on("")', 'd_, _w = _tb_round_due_on(None)', ("ar-due-default",)),   # the writer reads str(raw or ""): None and "" are the same blank
    (A, 'r["r1_move"] = bool(sup and round_n == 1 and ru and state == "none"', 'r["r1_move"] = bool(round_n == 1 and ru and state == "none"', ("ar-r1-move-sup",)),   # the refusal check that follows refuses a non-super admin itself ("Only the super admin"), so `sup` adds nothing
)


@unittest.skipUnless(HAVE, "OneHR checkout not found (set ONEHR_REPO)")
class Slice3b3c(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.src = Y.load(REPO)

    def test_fixture_rederives_exactly(self):
        got = Y.derive(self.src, CASES)
        self.assertEqual(got, EXPECTED)
        self.assertEqual(Y.provenance(self.src), FIXTURE["provenance"])
        self.assertEqual(Y.B.seed_rows(), FIXTURE["seed"])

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
        self.assertEqual(bad, [])
        self.assertEqual(set(tagged) - caught - DOCUMENTARY, set(), "guards with no mutant")


if __name__ == "__main__":
    unittest.main()
