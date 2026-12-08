"""Year-End slice 2: the BU calibration group, Group Chief and blend fixture re-derives exactly, and every guard is falsified.

Run: python3 -m unittest scripts/onehr-parity/tests/test_yearend_2.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import yearend_2  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", yearend_2.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(yearend_2.CASES_PATH))["cases"]
FIXTURE = json.load(open(yearend_2.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

GP = "_bu_groups_of_person"
LOAD = "_bu_groups_load"
CGM = "_cg_tbox_move"
RST = "_bu_group_reset"
GLP = "group_lock_people"
ADM = "admin_pm_calibration_groups"
SEAT = "_seat_scope_error"
# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    # -- who a calibrator holds
    (GP, '(bg, co, (dept or "").strip())', '(bg, co, "zz")', "bug-dept"),
    ("bu_scope_key", 'return BU_GROUP_PREFIX + str(g["id"]) if g else calib_unit_of(db, subject)[1]',
     "return calib_unit_of(db, subject)[1]", "bug-key"),
    ("bu_scope_key", "if g else calib_unit_of(db, subject)[1]", 'if g else ""', "bug-unit-key"),
    (GP, "if named:", "if False:", "bug-named"),
    (GP, 'and uid not in g["out"]]', 'and uid not in g["out"]][:1]', "bug-multi"),
    ("bu_scope_keys", "for g in gs] if gs else", "for g in gs[:1]] if gs else", "bug-keys"),
    (GP, "if _bu_may_hold(g, uid)] if left else []", "if _bu_may_hold(g, uid)] if False else []", "bug-left"),
    (GP, "if hit:", "if False:", "bug-left-last"),
    (GP, 'and uid not in g["out"]]', "]", "bug-out"),
    (GP, "if hit:", 'if hit and [g for g in hit if uid not in g["out"]]:', "bug-out-no-left"),
    ("_bu_may_hold", 'return g["calibrator_id"] != uid or bool(g.get("self_in"))', "return True", "bug-self"),
    (LOAD, 'gs[r[0]]["self_in"] = True', 'gs[r[0]]["self_in"] = False', "bug-kept"),
    ("_bu_kept_sql", "AND ksp_.locked_at<'%s')", "AND '%s'>'')", "bug-kept-before"),
    (LOAD, '_bu_kept_sql("g")', '_bu_kept_sql("g").split("AND EXISTS (SELECT 1 FROM calibration_sessions")[0] + ")"',
     "bug-kept-both"),
    (LOAD, 'WHERE g.active=1")}', 'WHERE 1")}', "bug-active"),
    (GP, "if dept is _BUG_NO_COL:", "if False:", "bug-bare"),
    ("bu_panel_tag", 'return v if v in BU_PANEL_TAGS and v != "CG" else "CG"', "return v", "bug-tag"),
    (LOAD, '(g["business_group"], c, d)', '("BGB", c, d)', "bug-bg"),
    # -- a calibrator holds no HOD role
    ("_hod_seat_kinds", 'for g_ in bu_groups_all(db).values() if g_["calibrator_id"]}', 'for g_ in () if g_["calibrator_id"]}',
     "hod-bu-cal"),
    ("_hod_seat_kinds", '"SELECT DISTINCT calibrator_id FROM pm_calibration_groups")',
     '"SELECT DISTINCT calibrator_id FROM pm_calibration_groups WHERE 0")', "hod-gc"),
    ("_hod_seat_kinds", "COALESCE(bgceo_bg,'')!='' OR", "0 OR", "hod-bgceo"),
    ("_hod_seat_kinds", "COALESCE(buceo_company,'')!=''", "0", "hod-buceo"),
    ("_hod_seat_kinds", 'FROM buceo_seats")', 'FROM buceo_seats WHERE 0")', "hod-seat"),
    ("hod_has_role", "return bool(hod_id) and hod_id not in _hod_review_holders(db)", "return bool(hod_id)", "hod-none"),
    ("gradeh_hod_has_role", "_hod_seat_kinds(db)[0]", "(_hod_seat_kinds(db)[0] | _hod_seat_kinds(db)[1])", "hod-gradeh"),
    # -- the calibrator's own Talent Box
    ("cg_tbox_state", 'return {"open": True, "locked_at": None, "locked_by": None}',
     'return {"open": False, "locked_at": None, "locked_by": None}', "state-open"),
    ("cg_tbox_state", 'if ctx.get("tier") != "buceo" or not g:', 'if ctx.get("tier") != "buceo":', "state-grp"),
    ("cg_tbox_state", 'if ctx.get("tier") != "buceo" or not g:', "if not g:", "state-tier"),
    ("cg_tbox_state", 'if not (pm and pot and pm["locked_at"] and pot["locked_at"]):', "if not (pm and pot):", "state-locked"),
    ("cg_tbox_state", "if not cal or not calib_tbox_named(db, cal):", "if not cal:", "state-named"),
    ("cg_tbox_state", "if not all(by) or cal in by:", "if not all(by):", "state-own-lock"),
    ("cg_tbox_state", "if not all(by) or cal in by:", "if cal in by:", "state-no-locker"),
    ("cg_tbox_state", "if lk:", "if False:", "state-box-lock"),
    ("cg_tbox_state", 'if _bg_closed(db, "both", ctx["period"]["id"], ctx["business_group"], ctx["scope_key"]):', "if False:",
     "state-bg"),
    (CGM, "if not cg_tbox_open(ctx):", "if False:", "cg-closed"),
    (CGM, "_w = cg_tbox_window_refusal(db, u, ctx)", "_w = None", "cg-window"),
    ("cg_tbox_window_refusal", 'return window_closed_tier(db, "buceo", "pot", scope=sk) and pm_w', "return pm_w",
     "cg-window-either"),
    ("cg_tbox_window_refusal", "if is_super(u):", "if False:", "cg-window-super"),
    (CGM, '_lo = leader_ability_off(db, u, leader_tier_ability("buceo", "move", ctx["scope_key"]))', "_lo = None",
     "cg-leader-off"),
    (CGM, 'leader_tier_ability("buceo", "move", ctx["scope_key"])', 'leader_tier_ability("buceo", "move", None)',
     "cg-leader-key"),
    (CGM, '_over = _calib_remark_over("buceo", justification)', "_over = None", "cg-remark"),
    (CGM, 'if subject_id == u["id"]:', "if False:", "cg-self"),
    (CGM, "if not subject:", "if False:", "cg-scope"),
    (CGM, '_bgc = _bg_closed(db, "both", ctx["period"]["id"], ctx["business_group"], subject["company"])', "_bgc = None",
     "cg-bgclosed"),
    (CGM, "if _serr:", "if False:", "cg-store"),
    (CGM, "if new_perf and new_perf not in PM_BAND_ORDER:", "if False:", "cg-band-perf"),
    (CGM, "if new_pot and new_pot not in TALENT_POTENTIAL_ORDER:", "if False:", "cg-band-pot"),
    (CGM, "if not new_perf and not new_pot:", "if False:", "cg-nothing"),
    (CGM, "if _full:", "if False:", "cg-full"),
    ("cg_tbox_move_refusal", "if is_super(u):", "if False:", "cg-full-super"),
    ("cg_tbox_move_refusal", 'if not cat or (cat == row["category"] and row["perf_band"] and row["pot_band"]):', "if not cat:",
     "cg-full-same"),
    ("cg_tbox_move_refusal", 'if not st or st["n"] < st["max"]:', "if not st:", "cg-room"),
    (CGM, 'if perf == row["perf_band"] and pot == row["pot_band"]:', "if False:", "cg-nochange"),
    (CGM, "if _gp:", "if False:", "cg-gp"),
    (CGM, "if keep_p is None and keep_q is None:", "if False:", "cg-delete"),
    (CGM, "keep_p = perf if perf != base_p else None", "keep_p = perf", "cg-keep-null"),
    (CGM, "justification=COALESCE(excluded.justification, calib_tbox_moves.justification)",
     "justification=excluded.justification", "cg-coalesce"),
    (CGM, "keep_p, keep_q, base_p, base_q", "keep_q, keep_p, base_p, base_q", "hold"),
    (CGM, "; Talent Box placement, held until the Talent Box lock (Performance and Potential stay locked)", "", "hold-log"),
    (CGM, "cat = talent_category(perf, pot)", "cat = None", "hold-category"),
    (CGM, 'base_p, base_q = row["tbx_base_perf"], row["tbx_base_pot"]', 'base_p, base_q = row["perf_band"], row["pot_band"]',
     "hold-from"),
    (CGM, "keep_q = pot if pot != base_q else None", "keep_q = None", "hold-pot"),
    # -- a calibration group's reset
    (RST, '"DELETE FROM pm_calibration_adjustments WHERE session_id=?"', '"DELETE FROM pm_calibration_adjustments WHERE session_id=? AND 0"',
     "reset-delete"),
    ("_gp_keep_sql", 'return "" if (actor is None or is_super(actor)) else " AND COALESCE(gp_set,0)!=1"', 'return ""',
     "reset-gp-keep"),
    ("_gp_prev_forget", "gp_set=1 AND gp_prev IS NOT NULL AND session_id", "0 AND session_id", "reset-prev-forget"),
    (RST, '_gp_prev_forget(db, "pm_calibration_adjustments", [pm_s["id"]])', "None", "reset-forget"),
    (RST, ', ("calibration_reset", "pot")):', ",):", "reset-log-both"),
    (RST, "if n[ax]:", "if True:", "reset-count"),
    (RST, 'if not (sup or me["id"] == grp["calibrator_id"]):', "if False:", "reset-403"),
    (RST, 'if not (is_super(me) or me["id"] == old["calibrator_id"]):', "if False:", "reset-retired-403"),
    (RST, "if not old:", "if False:", "reset-404"),
    (RST, '"%s has been removed from its panel, so there is nothing to reset."', '"gone"', "reset-retired"),
    (RST, 'if (pm_s and pm_s["locked_at"]) or (pot_s and pot_s["locked_at"]):', "if False:", "reset-locked"),
    (RST, '_bgc = _bg_closed_any(db, "pm", pid, bg, key) or _bg_closed_any(db, "pot", cid, bg, key)', "_bgc = None", "reset-bg"),
    (RST, '_late_leader_out(db, "pm_buceo", cid, key, bg) or ', "", "reset-released"),
    (RST, "or _bu_group_moved_released(db, cid, pm_s, pot_s)", "", "reset-moved-released"),
    (RST, '_w = _late_refusal(db, me, "buceo", "pm", pid, scope=[key]) or _late_refusal(db, me, "buceo", "pot", cid, scope=[key])',
     "_w = None", "reset-late"),
    (RST, 'if _w and sup and cal and _late_held_rows(db, cal["id"], "pm_buceo", cid, scope=[key]):', "if False:", "reset-late-pass"),
    (RST, "if _w and sup and cal and", "if _w and cal and", "reset-late-pass-super"),
    (RST, "remark, bad = _super_band_remark(remark)", 'remark, bad = (remark or "x"), None', "reset-remark"),
    (RST, 'if not (n["pm"] or n["pot"]):', "if False:", "reset-nothing"),
    (RST, '_lo = leader_ability_off(db, me, leader_tier_ability("buceo", "move", key))', "_lo = None", "reset-leader"),
    # -- the Group Chief's one-by-one lock
    (GLP, 'seen_band=band)', 'seen_band=band) if False else None', "gl-kept-row"),
    (GLP, '(pid, gid, sid, band, u["id"]))', "(pid, gid, sid, band, None))", "gl-lock"),
    (GLP, "_group_lock_pot(db, u, ctx, gid, p)", "None", "gl-pot"),
    (GLP, '"" if len(done) == 1 else "s"))', '"s"))', "gl-log"),
    (GLP, '_rating_record_refresh(db, pid, done, "pm_group_lock", u["id"], commit=True)', "None", "gl-refresh"),
    (GLP, 'str(gid), ctx["business_group"],', 'str(gid) + "x", ctx["business_group"],', "gl-session"),
    (GLP, 'if sid == u["id"]:', "if False:", "gl-self"),
    (GLP, "if not ov:", "if False:", "gl-rating"),
    (GLP, "if not band:", "if False:", "gl-band"),
    (GLP, "if not p or sid in have or sid in done:", "if not p or sid in done:", "gl-have"),
    (GLP, "if not p or sid in have or sid in done:", "if not p or sid in have:", "gl-dup"),
    (GLP, "if not p or sid in have or sid in done:", "if sid in have or sid in done:", "gl-pop"),
    (GLP, 'if sess["locked_at"]:', "if False:", "gl-whole"),
    (GLP, '_w = window_closed_tier(db, "group", "both", pid, scope=[str(gid)])', "_w = None", "gl-window"),
    (GLP, 'band = adj["adjusted_band"]', 'band = (_pm_calib_incoming_fn(db, "group", pid)(p, ov) or {}).get("band")', "gl-adj-band"),
    ("_group_lock_pot", 'band = adj["adjusted_band"]', 'band = effective_band(db, p, cid, skip_tiers=("super", "group")).get("band")',
     "gl-pot-adj"),
    ("_group_lock_pot", "if not band:", "if False:", "gl-pot-none"),
    ("_group_lock_pot", '(cid, gid, p["id"])).fetchone():', "(cid, gid, -1)).fetchone():", "gl-pot-have"),
    # -- the split and the blend
    ("calib_group_mode", 'mode = m.get("mode") if m.get("mode") in dict(GROUP_MODES) else "after"',
     'mode = m.get("mode") if m.get("mode") in dict(GROUP_MODES) else "replace"', "mode-default"),
    ("calib_group_mode", 'if m.get("mode") in dict(GROUP_MODES) else "after"', 'if True else "after"', "mode-valid"),
    ("gc_chief_share", 'm["mode"] in ("replace", "after")', 'm["mode"] in ("replace",)', "share-after"),
    ("gc_chief_share", 'm["mode"] in ("replace", "after")', 'm["mode"] in ("after",)', "share-replace"),
    ("gc_chief_share", 'else m["chief"]', "else 100", "share-blend"),
    ("gc_reads_only", "< 100:", "> 100:", "reads-only"),
    ("gc_reads_only", "if not subj or gc_chief_share(calib_group_mode_for(db, gid, subj)) < 100:", "if not subj:", "reads-blend"),
    ("calib_group_mode_word", '% (m["bg"], m["chief"])', '% (m["chief"], m["bg"])', "mode-word"),
    ("calib_group_mode_for", "or not calib_group_nobgceo_on(gid) ", "", "nobgceo-tick"),
    ("calib_group_mode_for", "or not calib_has_no_bgceo(db, subject)", "", "nobgceo-seat"),
    ("calib_group_mode_for", 'if not gid or m["mode"] != "blend" or', "if not gid or", "nobgceo-blend-only"),
    ("calib_group_nobgceo_n", "return sum(1 for p in people if calib_has_no_bgceo(db, p))", "return len(people)", "nobgceo-n"),
    ("calib_group_mode_words", 'return w + (" · 100 : 0 for %d with no BG CEO" % n if n else "")', "return w", "nobgceo-words"),
    ("calib_has_no_bgceo", "get(bg, set()) - {sid})", "get(bg, set()))", "nobgceo-self"),
    ("_bgceo_seats_by_bg", "AND left_at IS NULL ", "", "nobgceo-left"),
    ("_bgceo_seats_by_bg", "\"AND role!='admin'\"", '""', "nobgceo-admin"),
    ("calib_group_mode", 'bg_w = max(0, min(100, int(m.get("bg", 50))))', 'bg_w = int(m.get("bg", 50))', "bg-clamp"),
    ("calib_group_mode", "bg_w = 50\n", "bg_w = 0\n", "bg-junk"),
    ("calib_group_mode", "m = {}", 'm = {"mode": "replace"}', "json-junk"),
    ("calibration_group_of", "return _calib_group_map(db).get(subject_id)", "return _calib_group_map(db).get(subject_id, 5)",
     "reads-group"),
    ("gc_reads_only", 'return r["name"] if r else None', 'return r["name"] if r else "?"', "reads-row"),
    # -- the blend of two bands
    ("calib_suggest", "if not chief_band:", "if False:", "sug-none"),
    ("calib_suggest", "\"only the BG CEO's call is in\"", '"x"', "sug-only-bg"),
    ("calib_suggest", 'm["mode"] in ("replace", "after")', 'm["mode"] in ("replace",)', "sug-replace"),
    ("calib_suggest", 'if not bg_band or m["mode"] in', 'if m["mode"] in', "sug-no-bg"),
    ("calib_suggest", "if bg_band == chief_band:", "if False:", "sug-agree"),
    ("calib_suggest", "return order[int(round(x))]", "return order[int(math.floor(x))]", "sug-blend"),
    ("calib_suggest", 'x = (a * m["bg"] + b * m["chief"]) / 100.0', 'x = (a * m["chief"] + b * m["bg"]) / 100.0', "sug-weight"),
    ("calib_suggest", "if abs(x - lo - 0.5) < 1e-9:", "if False:", "sug-tie"),
    ("calib_suggest", "order = list(order or PM_BAND_ORDER)", "order = list(PM_BAND_ORDER)", "sug-order"),
    # -- the admin's set_mode / set_nobgceo, and who may open them
    (ADM, "if _sh == 100 else", "if False else", "set-share-replace"),
    (ADM, '("blend", 100 - _sh)', '("blend", _sh)', "set-share-blend"),
    (ADM, "if not 1 <= _sh <= 100:", "if not 0 <= _sh <= 100:", "set-share-range"),
    (ADM, "_sh = -1", "_sh = 50", "set-share-int"),
    (ADM, 'int(request.form.get("chief_share") or 100)', 'int(request.form.get("chief_share") or 50)', "set-share-default"),
    (ADM, 'if mode == "blend" and not 0 < bg_w < 100:', 'if mode == "blend" and not 0 <= bg_w <= 100:', "set-mode-bg-range"),
    (ADM, '"bg": bg_w if mode == "blend"', '"bg": 50 if mode == "blend"', "set-mode-blend"),
    (ADM, '("calib_group_mode:%s" % gid,', '("calib_group_mode:%s" % (gid + 1),', "set-store"),
    (ADM, '"Group Chief %d : BG CEO %d" % (gc_chief_share(m), 100 - gc_chief_share(m))',
     '"Group Chief %d : BG CEO %d" % (100 - gc_chief_share(m), gc_chief_share(m))', "set-word"),
    (ADM, '"pm_calib_group_mode", "%s: %s" % (group["name"], _w))\n                flash("%s: %s." % (group["name"], _w), "ok")',
     '"pm_calib_group_mode_x", "%s: %s" % (group["name"], _w))\n                flash("%s: %s." % (group["name"], _w), "ok")',
     "set-log"),
    (ADM, "if mode not in dict(GROUP_MODES):", "if False:", "set-mode-valid"),
    (ADM, "else 50})", "else bg_w})", "set-mode-after"),
    (ADM, "bg_w = -1", "bg_w = 50", "set-mode-bg-int"),
    (ADM, "# the scope's combine mode and its people list (canvas G1, 2026-10-10)\n            gid = _form_int(\"group_id\")\n"
          "            group = db.execute(\"SELECT * FROM pm_calibration_groups WHERE id=?\", (gid,)).fetchone()\n            if not group:",
     "# the scope's combine mode and its people list (canvas G1, 2026-10-10)\n            gid = _form_int(\"group_id\")\n"
     "            group = db.execute(\"SELECT * FROM pm_calibration_groups WHERE id=?\", (gid,)).fetchone()\n            if False:",
     "set-404"),
    (ADM, "# Chief's call at 100 : 0 whatever the split; the super admin's tick, double-confirmed with the remark\n"
          "            gid = _form_int(\"group_id\")\n            group = db.execute(\"SELECT * FROM pm_calibration_groups WHERE id=?\", (gid,)).fetchone()\n            if not group:",
     "# Chief's call at 100 : 0 whatever the split; the super admin's tick, double-confirmed with the remark\n"
     "            gid = _form_int(\"group_id\")\n            group = db.execute(\"SELECT * FROM pm_calibration_groups WHERE id=?\", (gid,)).fetchone()\n            if False:",
     "nb-404"),
    ("super_required", "if not is_super(u):", "if False:", "super-only"),
    ("super_required", "if not u:", "if False:", "super-login"),
    (ADM, 'on = request.form.get("nobgceo") == "1"', "on = True", "nb-off"),
    (ADM, '(CALIB_NOBGCEO_KEY % gid, "1" if on else "0")', '(CALIB_NOBGCEO_KEY % gid, "0")', "nb-on"),
    (ADM, "n = calib_group_nobgceo_n(db, gid) if on else 0", "n = 0", "nb-count"),
    (ADM, 'log_activity(db, me["id"], "pm_calib_group_mode", "%s: %s" % (group["name"], _w))\n            db.commit()',
     'log_activity(db, me["id"], "pm_calib_group_mode_x", "%s: %s" % (group["name"], _w))\n            db.commit()', "nb-log"),
    (ADM, '_rating_record_refresh(db, _p["id"], _ids, "pm_calib_group_mode", me["id"], commit=True)', "None", "nb-refresh"),
    (ADM, "if _ids:", "if True:", "nb-no-members"),
    # -- who may set a Group Chief
    (SEAT, "if is_super(me):", "if False:", "seat-super"),
    (SEAT, 'if kind == "gc":', "if False:", "seat-gc"),
    (SEAT, 'if not admin_can_item(me, "leaders.unseat" if clear else "leaders.seat"):', "if False:", "seat-tick"),
    (SEAT, 'if kind == "buceo" and is_sub_admin(me):', "if False:", "seat-sub-buceo"),
    (SEAT, "if is_sub_admin(me):", "if False:", "seat-sub-bgceo"),
    (SEAT, "None if can_access_bg(me, bg) else", "None if True else", "seat-bgceo-access"),
    (SEAT, 'if kind == "bgceo":', "if False:", "seat-bgceo-ok"),
    (SEAT, "if company and can_access(me, bg, company):", "if company:", "seat-unit-access"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class YearEnd2(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = yearend_2.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(yearend_2.derive(self.src, CASES), EXPECTED)
        self.assertEqual(yearend_2.provenance(self.src), FIXTURE["provenance"])

    def test_every_case_is_tagged(self):
        for c in CASES:
            self.assertTrue(c.get("guards"), c["id"])

    def test_every_guard_is_falsified(self):
        tagged = {g for c in CASES for g in c["guards"]}
        caught = set()
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard, old=old):
                self.assertIn(guard, tagged)
                # A mutation that doesn't match would raise in every case and look "caught": insist it matches once.
                self.assertEqual(self.src["app"][name][1].count(old), 1)
                got = yearend_2.derive(self.src, CASES, (name, old, new))
                moved = [c["id"] for c in CASES if guard in c["guards"] and got[c["id"]] != EXPECTED[c["id"]]]
                self.assertTrue(moved, "mutant on %s not caught by a %s case" % (name, guard))
                caught.add(guard)
        self.assertEqual(tagged - caught, set())


if __name__ == "__main__":
    unittest.main()
