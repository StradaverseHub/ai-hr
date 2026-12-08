"""Year-End slice 2c: the calibration group's lock route fixture re-derives exactly, and every guard is falsified.

Run: python3 -m unittest scripts/onehr-parity/tests/test_yearend_2c.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import yearend_2c  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", yearend_2c.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(yearend_2c.CASES_PATH))["cases"]
FIXTURE = json.load(open(yearend_2c.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

L = "calibration_bugroup_lock"
STEP = "calib_tbox_step"
GATE = "_calib_curve_gate"
REPLY = "_lock_reply"
BACK = "_pot_calib_back"
# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    (L, "if not grp:\n        abort(404)", "if False:\n        abort(404)", "lk-404"),
    (L, "if not (u[\"id\"] == grp[\"calibrator_id\"] or is_super(u)):", "if False:", "lk-403"),
    (L, "u[\"id\"] == grp[\"calibrator_id\"] or is_super(u)", "u[\"id\"] == grp[\"calibrator_id\"]", "lk-super"),
    (L, "if _lo:", "if False:", "lk-leader"),
    (L, "leader_ability_off(db, u, leader_tier_ability(\"buceo\", \"lock\", key))",
     "leader_ability_off(db, u, leader_tier_ability(\"buceo\", \"lock\", \"x\"))", "lk-leader-key"),
    (L, "leader_tier_ability(\"buceo\", \"lock\", key)", "leader_tier_ability(\"buceo\", \"move\", key)", "lk-leader-key"),
    (L, "if _tb == \"refuse\":", "if False:", "lk-tbox-refuse"),
    (L, "_tb = calib_tbox_step(db, u, bg, [key])", "_tb = None", "lk-tbox-save"),
    (L, "_tb = calib_tbox_step(db, u, bg, [key])", "_tb = calib_tbox_step(db, u, bg, [])", "lk-tbox-mine"),
    (L, "if session_row and session_row[\"locked_at\"]:", "if False:", "lk-already"),
    (L, "return jsonify(ok=True, already=True)", "return jsonify(ok=True)", "lk-already-ajax"),
    (L, "if request.form.get(\"ajax\") == \"1\":", "if False:", "lk-already-ajax"),
    (L, "if _bgc:", "if False:", "lk-bg"),
    (L, "if _w:", "if False:", "lk-window"),
    (L, "window_closed_tier(db, \"buceo\", \"pot\", cid, scope=[key])", "window_closed_tier(db, \"buceo\", \"pm\", cid, scope=[key])",
     "lk-window-pot"),
    (L, "if not _calib_scope_scored(db, population, cid, session_row):", "if False:", "lk-nobody"),
    (L, "(bg, grp[\"company\"], grp[\"id\"])", "(bg, grp[\"company\"], 0)", "lk-pop"),
    (L, "if _why:", "if False:", "lk-breach"),
    (L, "if _blk and _ovr:", "if _ovr:", "lk-override-log"),
    (L, "{_ovr[:200]}", "{_ovr}", "lk-override-200"),
    (L, "log_activity(db, u[\"id\"], \"calibration_override\"", "log_activity(db, u[\"id\"], \"calibration_x\"", "lk-override-log"),
    (L, "if _tb == \"save\":", "if False:", "lk-tbox-nolock"),
    (L, "[p[\"id\"] for p in population], \"pot_calib_lock_buceo\"", "[], \"pot_calib_lock_buceo\"", "lk-refresh"),
    (L, "\"pot_calib_lock_buceo\", u[\"id\"])", "\"pot_calib_lock\", u[\"id\"])", "lk-refresh"),
    (L, "SET locked_at=datetime('now'), locked_by=? WHERE id=?\",\n               (u[\"id\"],",
     "SET locked_at=datetime('now'), locked_by=? WHERE id=?\",\n               (0,", "lk-ok"),
    (L, "_get_or_create_calibration_session(db, cid, \"buceo\", key, bg,", "_get_or_create_calibration_session(db, cid, \"buceo\", key, \"x\",",
     "lk-create"),
    (L, "log_activity(db, u[\"id\"], \"calibration_lock\"", "log_activity(db, u[\"id\"], \"calibration_x\"", "lk-log"),
    (L, "_late_after_lock(db, u, \"buceo\", bg, key, {\"scope_key\": key})", "pass", "lk-late"),
    (L, "\"Calibration locked and submitted upward.\"", "\"Locked.\"", "lk-msg"),
    (L, "return _lock_reply(False, \"Already locked.\", _back)", "return _lock_reply(True, \"Already locked.\", _back)", "lk-already"),
    (L, "_pot_calib_back(url_for(", "(lambda d: d)(url_for(", "lk-return"),
    (BACK, "if rt.startswith(\"/review/journey\") and \"//\" not in rt and \"\\\\\" not in rt:", "if rt.startswith(\"/review/journey\") and \"\\\\\" not in rt:",
     "lk-return-bad"),
    (BACK, "if rt.startswith(\"/review/journey\") and", "if rt and", "lk-return-host"),
    (STEP, "if not u or not calib_tbox_named(db, u[\"id\"]):", "if not u:", "lk-tbox-named"),
    (STEP, "if not any((bg, k) in mine for k in keys):", "if False:", "lk-tbox-mine"),
    ("leader_can", "or _row_get(u, \"role\") == \"admin\":", "or False:", "lk-leader-super"),
    (L, "if session_row and session_row[\"locked_at\"]:",
     "if session_row and session_row[\"locked_at\"] and not _bg_closed(db, \"pot\", cid, bg, key):", "lk-already-first"),
    (L, "if _lo:", "if _lo and calib_tbox_step(db, u, bg, [key]) != \"refuse\":", "lk-leader-before-tbox"),
    (L, "_why, _ovr = _calib_curve_gate(_blk)", "_why, _ovr = (None, \"\") if _tb == \"save\" else _calib_curve_gate(_blk)",
     "lk-curve-before-save"),
    (L, "if _blk and _ovr:", "if _blk and _ovr and _tb != \"save\":", "lk-override-save"),
    (GATE, "(request.form.get(\"override_reason\") or \"\").strip()", "(request.form.get(\"override_reason\") or \"\")", "lk-override"),
    (REPLY, "(200 if ok else 400)", "(400 if ok else 400)", "lk-ajax-ok"),
    (STEP, "return \"save\" if request.form.get(\"tbox_save\") == \"1\" else \"refuse\"", "return \"save\"", "lk-tbox-refuse"),
    (GATE, "ovr = \"\" if calib_lock_strict() else", "ovr = \"\" if False else", "lk-strict"),
)

U = "calibration_bugroup_unlock"
UR = "_unlock_route"
US = "_unlock_scope"
UPO = "_unlock_parts_offer"
DC = "_days_clean"
DR = "_days_refusal"
LRE = "_late_reason_error"
AN = "_admin_next"
MW = "_unlock_mail_words"
_TBX_NL = "if not locked_any and not closed:\n            return False, \"%s's Talent Box isn't locked"
_NL = "if not locked_any and not closed:\n        return False, \"%s isn't locked.\""
_DAYS = "days_n, bad = (None, None) if running else _days_refusal(days, when)\n        if bad:\n            return False, bad\n        reason, bad = _late_reason_error(remark)"
_RA = "\"calib_unlock_%s\" % tier, me[\"id\"],   # the record falls back"
_REPIN = "(never cascades)\n                               repin_axes=_UNLOCK_PART_AXES.get(part, (\"pm\", \"pot\")))"
_RP = "_UNLOCK_PART_AXES.get(part, (\"pm\", \"pot\")))"
_PART_RET = "return [p_ for p_ in UNLOCK_PARTS if p_ != \"tbox\" or tbox_ok]"
UNLOCK_MUTANTS = (
    (UR, "if not is_super(u):\n        abort(403)", "if False:\n        abort(403)", "ul-403-first"),
    (U, "if not grp:\n        abort(404)", "if False:\n        abort(404)", "ul-404"),
    (US, "if part not in UNLOCK_PARTS:", "if False:", "ul-part-bad"),
    (US, "(parts or \"all\").strip() if isinstance(parts, str)", "(parts).strip() if isinstance(parts, str)", "ul-part-blank"),
    (US, "if part != \"all\" and part not in _unlock_parts_offer(db, f):", "if part not in _unlock_parts_offer(db, f):", "ul-part-all"),
    (US, "if part != \"all\" and part not in _unlock_parts_offer(db, f):", "if False:", "ul-part-notoffered"),
    (UPO, "not (f.get(\"locked_pm\") and f.get(\"locked_pot\"))", "not (f.get(\"locked_pm\") or f.get(\"locked_pot\"))", "ul-part-both-locked"),
    (UPO, "if not cal or not calib_tbox_named(db, cal):", "if not cal:", "ul-part-named"),
    (UPO, "tbox_ok = len(by) == 2 and all(by) and cal not in by", "tbox_ok = False", "ul-part-tbox"),
    (UPO, _PART_RET, "return [p_ for p_ in UNLOCK_PARTS if p_ != \"perf\" and (p_ != \"tbox\" or tbox_ok)]", "ul-part-perf"),
    (UPO, _PART_RET, "return [p_ for p_ in UNLOCK_PARTS if p_ != \"pot\" and (p_ != \"tbox\" or tbox_ok)]", "ul-part-pot"),
    (US, _NL, "if False:\n        return False, \"%s isn't locked.\"", "ul-notlocked"),
    (US, "if not locked_any and not closed:\n        return False, \"%s isn't locked.\"", "if not locked_any:\n        return False, \"%s isn't locked.\"", "ul-closed-nolock"),
    (US, _TBX_NL, "if not locked_any:\n            return False, \"%s's Talent Box isn't locked", "ul-closed-tbox-nolock"),
    (US, "locked_any = bool(tbox_lk)", "locked_any = True", "ul-tbox-notlocked"),
    (US, "bool(f[\"locked_pm\"] or f[\"locked_pot\"] or f.get(\"people\"))", "bool(f[\"locked_pm\"] and f[\"locked_pot\"] or f.get(\"people\"))", "ul-closed-any"),
    (US, "if closed:\n        when = _when_disp(", "if False:\n        when = _when_disp(", "ul-closed-ok"),
    (US, "if _late_leader_out(db, f[\"cell\"], cid, f[\"scope\"], f[\"bg\"]):", "if False:", "ul-released"),
    (US, "if _late_leader_out(db, f[\"cell\"], cid, f[\"scope\"], f[\"bg\"]):", "if _late_leader_out(db, f[\"cell\"], cid, f[\"scope\"], f[\"bg\"]) and not closed:", "ul-released-closed"),
    (US, "hi = _unlock_higher(db, f)\n    if hi:", "hi = _unlock_higher(db, f)\n    if False:", "ul-higher"),
    (US, "hi = _unlock_higher(db, f)\n    if hi:", "hi = _unlock_higher(db, f)\n    if hi and not closed:", "ul-higher-first"),
    (US, "running = _unlock_running(db, f) if closed else None", "running = None", "ul-running-held"),
    (US, "if not locked_any and running and not fresh:", "if False:", "ul-running-notlocked"),
    (US, "\"%s's Talent Box isn't locked, and their late pass still runs.\" if part == \"tbox\" else", "\"%s's Talent Box isn't locked, and their late pass still runs.\" if False else", "ul-running-notlocked-tbox"),
    (US, "days_n, bad = (None, None) if running else _days_refusal(days, when)", "days_n, bad = _days_refusal(days, when)", "ul-running-nodays"),
    (US, "reason, bad = _late_reason_error(remark)", "reason, bad = (None, None) if running else _late_reason_error(remark)", "ul-running-remark"),
    (US, "remark = \" \".join((remark or \"\").split()) or None", "remark = (remark or \"\") or None", "ul-remark-norm"),
    (US, _DAYS, "_r0, _b0 = _late_reason_error(remark)\n        if _b0:\n            return False, _b0\n        " + _DAYS, "ul-days-first"),
    (US, "or _when_disp(window_dates(db, UNLOCK_CELLS[tier][-1], cid)[1])\n        days_n, bad", "or None\n        days_n, bad", "ul-days-when2"),
    (DR, "if closes else \"\"", "if False else \"\"", "ul-days-when"),
    (DR, "if n is None:", "if False:", "ul-days-missing"),
    (DC, "REOPEN_DAYS_MIN <= n <= REOPEN_DAYS_MAX", "REOPEN_DAYS_MIN <= n", "ul-days-range"),
    (DC, "REOPEN_DAYS_MIN <= n <= REOPEN_DAYS_MAX", "REOPEN_DAYS_MIN <= n < REOPEN_DAYS_MAX", "ul-days-max"),
    (DC, "str(raw).strip().lstrip(\"+\").isdigit()", "str(raw).strip().isdigit()", "ul-days-plus"),
    (DC, "except (TypeError, ValueError):", "except TypeError:", "ul-days-frac"),
    (US, "days_n, \"\" if days_n == 1 else \"s\",", "days_n, \"s\",", "ul-day-singular"),
    (LRE, "if not reason:", "if False:", "ul-remark-missing"),
    (LRE, "if len(reason) > LATE_REASON_MAX:", "if False:", "ul-remark-long"),
    (LRE, "if len(reason) > LATE_REASON_MAX:", "if len(reason) >= LATE_REASON_MAX:", "ul-remark-500"),
    (LRE, "if ai_draft.stored_text_refusal(reason, \"manager\"):", "if False:", "ul-remark-instr"),
    (US, "until = _days_until_myt(days_n) if days_n else None", "until = None", "ul-until-words"),
    (US, "leaders = f[\"leaders\"]\n        if not leaders:", "leaders = f[\"leaders\"]\n        if False:", "ul-no-leader"),
    (US, "_uw = db.execute if locked_any else (lambda *a_, **k_: None)", "_uw = db.execute", "ul-nolock-nowrites"),
    (US, "(\"reopened with a late pass (%s)\" % axes) if part != \"all\" else", "(\"reopened with a late pass (%s)\" % axes) if True else", "ul-nolock-part-msg"),
    (US, "elif tier == \"bugrp\" and part == \"tbox\":", "elif tier == \"bugrp\" and False:", "ul-tbox-only"),
    (US, "for _t in (\"calib_tbox_locks\", \"calib_tbox_moves\"):", "for _t in (\"calib_tbox_locks\",):", "ul-tbox-clear"),
    (US, "_uw(\"DELETE FROM calib_tbox_locks WHERE cycle_id IN (?,?) AND scope_key=?\", (pid, cid, f[\"scope\"]))", "_uw(\"DELETE FROM calib_tbox_locks WHERE cycle_id IN (?,?)\", (pid, cid))", "ul-tbox-scope"),
    (US, _REPIN, "(never cascades)\n                               repin_axes=(_UNLOCK_PART_AXES.get(part, (\"pm\", \"pot\")) if part != \"tbox\" else (\"pm\",)))", "ul-tbox-repin"),
    (US, _REPIN, "(never cascades)\n                               repin_axes=(_UNLOCK_PART_AXES.get(part, (\"pm\", \"pot\")) if part != \"perf\" else (\"pm\", \"pot\")))", "ul-perf-repin"),
    (US, _REPIN, "(never cascades)\n                               repin_axes=(_UNLOCK_PART_AXES.get(part, (\"pm\", \"pot\")) if part != \"pot\" else (\"pm\", \"pot\")))", "ul-pot-repin"),
    (US, "if locked_any or fresh:", "if False:", "ul-refresh"),
    (US, _RA, "\"calib_unlock\", me[\"id\"],   # the record falls back", "ul-ok"),
    (US, "if part in (\"all\", \"perf\"):\n            _uw(", "if False:\n            _uw(", "ul-sessions-clear"),
    (US, "(cid, f[\"bg\"], f[\"scope\"]))\n        for _t", "(cid, \"x\", f[\"scope\"]))\n        for _t", "ul-pot-bg"),
    (US, "\"perf\": _pm_o if part in (\"all\", \"perf\") else [],", "\"perf\": [],", "ul-writes-forget"),
    (US, "_chat_section_mark(db, L[\"id\"], cid, tier, f[\"scope\"])", "None", "ul-mark"),
    (US, " told.append((row, L, _late_post_note(db, row, L[\"full_name\"])))", " None", "ul-told"),
    (US, "\"until_at\": _late_utc(_close) if _close else None", "\"until_at\": None", "ul-until-open"),
    (US, "\"until_at\": _late_utc(_close) if _close else None", "\"until_at\": _late_utc(_close)", "ul-open-nodate"),
    (US, "_leader_log(db, me[\"id\"], UNLOCK_PART_ACTIONS[part], \"%s %s: %s%s%s\" % (", "_leader_log(db, me[\"id\"], \"x\", \"%s %s: %s%s%s\" % (", "ul-log"),
    (US, "\"%s is unlocked, performance and potential together.\"", "\"%s is unlocked.\"", "ul-msg-all"),
    (US, "msg += \" %s has until %s MYT to finish it.\"", "msg += \" %s has %s.\"", "ul-given-msg"),
    (US, "\" Their late pass is still open.\"", "\" Their pass.\"", "ul-held-msg"),
    (US, "given.append((row, L, _late_note_lands(db, row)))", "given.append((row, L, True))", "ul-note-lands"),
    (US, "db.rollback()   # the pass is refused", "pass   # the pass is refused", "ul-check-rollback"),
    (US, "row, _kid = _late_insert(db, me, cyc, L, c, until, reason)", "row, _kid = _late_insert(db, me, cyc, L, c, until, \"x\")", "ul-pass-insert"),
    (US, "\" and \".join(w for w, at in ((\"performance\", f[\"locked_pm\"])", "\", \".join(w for w, at in ((\"performance\", f[\"locked_pm\"])", "ul-axes"),
    (US, "(\"performance\", f[\"locked_pm\"]), (\"potential\", f[\"locked_pot\"])) if at)", "(\"performance\", f[\"locked_pm\"] and f[\"locked_pot\"]), (\"potential\", f[\"locked_pot\"])) if at)", "ul-axes-pm"),
    (US, "(\"performance\", f[\"locked_pm\"]), (\"potential\", f[\"locked_pot\"])) if at)", "(\"performance\", f[\"locked_pm\"]), (\"potential\", f[\"locked_pot\"] and f[\"locked_pm\"])) if at)", "ul-axes-pot"),
    (US, "\"perf\": \"performance and the Talent Box; potential stays locked\"", "\"perf\": \"performance\"", "ul-perf-axes"),
    (US, "\"pot\": \"potential and the Talent Box; performance stays locked\"", "\"pot\": \"potential\"", "ul-pot-axes"),
    (US, "\"tbox\": \"Talent Box only; performance and potential stay locked\"", "\"tbox\": \"Talent Box\"", "ul-tbox-axes"),
    (MW, "k = (out, bool(t[2]) if len(t) > 2 else True)", "k = (out, True)", "ul-mail-words"),
    (AN, "if nxt.startswith(\"/admin/\"):", "if True:", "ul-next-bad"),
    (AN, "return redirect(nxt)", "return redirect(default)", "ul-next"),
    (UR, "if not isinstance(r1, list) or not all(isinstance(x, str) for x in r1):", "if False:", "ul-r1-bad"),
    (US, "        locked_any = bool(tbox_lk)\n        if not locked_any and not closed:", "        locked_any = bool(tbox_lk) or closed\n        if not locked_any and not closed:", "ul-closed-part"),
    (UR, "if raw and raw != \"0\":", "if raw:", "ul-r1-zero"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class YearEnd2c(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = yearend_2c.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(yearend_2c.derive(self.src, CASES), EXPECTED)
        self.assertEqual(yearend_2c.provenance(self.src), FIXTURE["provenance"])

    def test_every_case_is_tagged(self):
        for c in CASES:
            self.assertTrue(c.get("guards"), c["id"])

    def test_every_guard_is_falsified(self):
        tagged = {g for c in CASES for g in c["guards"]}
        caught = set()
        for name, old, new, guard in MUTANTS + UNLOCK_MUTANTS:
            with self.subTest(name=name, guard=guard, old=old):
                self.assertIn(guard, tagged)
                self.assertEqual(self.src["app"][name][1].count(old), 1)
                got = yearend_2c.derive(self.src, CASES, (name, old, new))
                moved = [c["id"] for c in CASES if guard in c["guards"] and got[c["id"]] != EXPECTED[c["id"]]]
                self.assertTrue(moved, "mutant on %s not caught by a %s case" % (name, guard))
                caught.add(guard)
        self.assertEqual(tagged - caught, set())


if __name__ == "__main__":
    unittest.main()
