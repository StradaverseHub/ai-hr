"""Mid-Year slice 6, the email outbox (waves, the re-check before sending, the drain, the "something changed" email,
templates, a closed admin's task emails): the fixture re-derives exactly from OneHR's own code, and every guard is falsified.

Run: python3 -m unittest discover -s scripts/onehr-parity/tests -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_6 as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
# A definition named "admin:live@<def>" mutates the LIVE_SHA copy of the closed-admin rule.
MUTANTS = (
    # waves
    ("EMAIL_WAVE_DEFAULT", '"size": 200', '"size": 100', "wave.default"),
    ("email_wave_rules", '_setting("email_wave_on", "1") != "0"', 'True', "wave.on"),
    ("email_wave_rules", '"gap": _wave_setting("email_wave_gap"', '"gap": 0 * _wave_setting("email_wave_gap"', "wave.saved"),
    ("_wave_setting", "return v if lo <= v <= hi else default", "return v", "wave.range"),
    ("_wave_setting", "return v if lo <= v <= hi else default", "return v if lo < v < hi else default", "wave.range"),
    ("_wave_setting", "except (TypeError, ValueError):\n        return default", "except (TypeError, ValueError):\n        return 0", "wave.range"),
    ("_email_wave_at", "(i // rules[\"size\"]) * rules[\"gap\"]", "i * rules[\"gap\"]", "wave.at"),
    ("_email_wave_at", 'if not rules["on"]:\n        return None', "if False:\n        return None", "wave.at"),
    ("email_wave_times", "start = start or _utc_now()", "start = start or datetime(2026, 1, 1)", "wave.at"),
    ("email_wave_plan", '"last_min": max(waves - 1, 0) * rules["gap"]', '"last_min": waves * rules["gap"]', "wave.plan"),
    ("email_wave_plan", 'waves = -(-n // rules["size"]) if n else 0', 'waves = n // rules["size"] if n else 0', "wave.plan"),
    ("email_wave_plan", '"waves": 1 if n else 0', '"waves": 1', "wave.plan"),
    ("email_wave_line", 'if plan["waves"] <= 1:', 'if plan["waves"] < 1:', "wave.line"),
    ("email_wave_line", "_email_dur(max(email_wave_minutes(n), 1))", "_email_dur(email_wave_minutes(n))", "wave.line"),
    ("_email_dur", '("%d min" % m) if m or not h else ""', '("%d min" % m) if m else ""', "wave.dur"),
    ("_wave_form_int", r're.fullmatch(r"\d{1,5}", raw)', r're.fullmatch(r"\d{1,6}", raw)', "wave.form"),
    ("_wave_form_int", 'raw = (raw or "").strip()', 'raw = raw or ""', "wave.form"),
    # the queue
    ("_outbox_add", "batch, json.dumps(attach) if attach else None", "None, json.dumps(attach) if attach else None", "add.row"),
    ("_outbox_add", '(cc_email or "").strip() or None', 'cc_email or None', "add.cc"),
    ("_outbox_next_wait", "if not r[0]:\n        return None", "if not r[0]:\n        return 0.0", "wait.none"),
    ("_outbox_next_wait", "if r[1]:\n        return 0.0", "if False:\n        return 0.0", "wait.due"),
    ("_outbox_next_wait", "max((nxt - _utc_now()).total_seconds(), 0.0)", "60.0", "wait.later"),
    ("_outbox_next_wait", "FROM email_outbox WHERE status='queued'", "FROM email_outbox", "wait.none"),
    # opt-out
    ("_outbox_optout_drop", "if not hit:\n        return False", "if True:\n        return False", "optout.hit"),
    ("email_optout_ids", "WHERE kind=? AND", "WHERE ? IS NOT NULL AND", "optout.kind"),
    ("_OPTOUT_ACTIVE", "ended_at IS NULL AND (until IS NULL OR until >= ?)", "(? IS NOT NULL)", "optout.active"),
    ("_OPTOUT_ACTIVE", "until >= ?", "until > ?", "optout.active"),
    ("_outbox_optout_drop", "hit, err = True, REMINDER_OPTOUT_UNREAD", "hit, err = False, REMINDER_OPTOUT_UNREAD", "optout.closed"),
    ("_outbox_optout_drop", "if not uid:\n        return False", "if False:\n        return False", "optout.nouser"),
    # the re-check's routes
    ("_outbox_reminder_recheck", 'if row["kind"] == OWN_KIND:', "if False:", "rc.route"),
    ("_outbox_reminder_recheck", 'if row["kind"] == GRADEH_REMINDER_KIND:', "if False:", "rc.route"),
    ("_outbox_reminder_recheck", 'if row["kind"] == _csf_rv.PENDING_KIND:', "if False:", "rc.route"),
    ("_outbox_reminder_recheck", 'if row["kind"] in S27_MAIL_KINDS:', "if False:", "rc.route"),
    ("_outbox_reminder_recheck", 'if row["kind"] == LATE_REMIND_KIND:', "if False:", "rc.route"),
    ("_outbox_reminder_recheck", 'if row["kind"] != REMINDER_KIND:\n        return row', "if False:\n        return row", "rc.route"),
    ("_outbox_reminder_recheck", "WHERE id=? AND active=0", "WHERE id=? AND active=1", "rc.copy"),
    ("_outbox_reminder_recheck", 'if retired:', "if False:", "rc.copy"),
    ("_outbox_reminder_recheck", 'if _outbox_optout_drop(db, row, "leader_progress", row["kind"]):\n            return None\n        return row\n    if row["kind"] in (GH_PROG_KIND',
     'if False:\n            return None\n        return row\n    if row["kind"] in (GH_PROG_KIND', "rc.lp"),
    ("_outbox_reminder_recheck", 'if _outbox_optout_drop(db, row, "leader_progress", row["kind"]) or _outbox_optout_drop(db, row, "reminder", row["kind"]):',
     'if _outbox_optout_drop(db, row, "leader_progress", row["kind"]):', "rc.gh"),
    ("_outbox_reminder_recheck", 'if _outbox_optout_drop(db, row, "reminder", row["kind"]) or _outbox_optout_drop(db, row, "leader_progress", row["kind"]):',
     'if _outbox_optout_drop(db, row, "reminder", row["kind"]):', "rc.qs"),
    # Everyone's reminder
    ("_outbox_reminder_recheck", 'if _outbox_optout_drop(db, row, "reminder", None):', "if False:", "rc.rem.optout"),
    ("_outbox_reminder_recheck", "if not items:\n", "if False:\n", "rc.rem.nothing"),
    ("_outbox_reminder_recheck", 'and cyc["id"] == row["cycle_id"])', ")", "rc.rem.cycle"),
    ("_outbox_reminder_recheck", "honour_skips=not send_now)", "honour_skips=True)", "rc.rem.skip"),
    ("_outbox_reminder_recheck", "honour_skips=not send_now)", "honour_skips=False)", "rc.rem.skip"),
    ("_outbox_reminder_recheck", 'if (subject, body, cc) != (row["subject"], row["body"], _row_get(row, "cc_email")):', "if False:", "rc.rem.rewrite"),
    ("_outbox_reminder_recheck", "        db.rollback()\n        cc = None", '        db.rollback()\n        cc = _row_get(row, "cc_email")', "rc.rem.cc"),
    ("_outbox_reminder_recheck", "day=(queued + timedelta(hours=8)).date() if queued else None", "day=None", "rc.rem.tplday"),
    ("_outbox_reminder_recheck", "day=(queued + timedelta(hours=8)).date() if queued else None", "day=queued.date() if queued else None", "rc.rem.tplday"),
    # the drain
    ("_outbox_drain", '"(SELECT id FROM email_outbox WHERE " + _OUTBOX_DUE + " ORDER BY id LIMIT 1)"',
     '"(SELECT id FROM email_outbox WHERE status=\'queued\' ORDER BY id LIMIT 1)"', "drain.due"),
    ("_OUTBOX_DUE", "send_after <= datetime('now')", "send_after < datetime('now')", "drain.due"),
    ("_outbox_drain", '" ORDER BY id LIMIT 1)"', '" ORDER BY id DESC LIMIT 1)"', "drain.order"),
    ("_outbox_drain", "            if OUTBOX_PACE:\n                            time.sleep(OUTBOX_RETRY_WAIT_S)\n                        token, token_at = mailer.get_token(), time.monotonic()\n                        _outbox_send_row(row, token)",
     "            raise", "drain.retry"),
    ("_outbox_drain", "db.execute(\"UPDATE email_outbox SET status='failed', error=? WHERE id=?\", (str(e)[:300], row[\"id\"]))",
     "db.execute(\"UPDATE email_outbox SET status='queued', error=? WHERE id=?\", (str(e)[:300], row[\"id\"]))", "drain.failed"),
    ("_outbox_drain", "if row is None:   # nothing left waiting on them: not sent", "if False:", "drain.recheck"),
    ("_outbox_drain", "                    db.rollback()\n                    flask_app.logger.exception(\"reminder re-check failed for outbox row %s\", row[\"id\"])",
     "                    db.rollback()\n                    row = None", "drain.raise"),
    ("_outbox_send_row", "elif cc:", "elif False:", "drain.send"),
    ("_outbox_send_row", "if meeting:", "if False:", "drain.send"),
    # redo
    ("_redo_change_text", 'return "KPI added: “%s”" % ch.get("name", "")', 'return "KPI added"', "redo.text"),
    ("_redo_names", 'q[0] if len(q) == 1 else', "", "redo.text"),
    ("_redo_change_text", '", ".join(bits) or "nothing new to answer"', '", ".join(bits)', "redo.text"),
    ("_redo_started_kpi", "COALESCE(r.admin_filled,0)=0", "1", "redo.applies.started"),
    ("_redo_started_kpi", "return bool(pm_review_locked(db, uid, cid))", "return False", "redo.applies.started"),
    ("_redo_started_tc", "AND sc.answer IS NOT NULL", "AND 0", "redo.applies.started"),
    ("_redo_started_tc", "status!='pending'", "status='x'", "redo.applies.started"),
    ("_redo_applies", 'if " ".join((t["kpi_name"] or "").lower().split()) in bu:', "if False:", "redo.applies.kpi"),
    ("_redo_applies", "if not t or not pm_result_entry_open(t):", "if not t:", "redo.applies.kpi"),
    ("_redo_applies", 'if db.execute("SELECT 1 FROM pm_kpi_results WHERE kpi_target_id=?", (t["id"],)).fetchone():', "if False:", "redo.applies.kpi"),
    ("_redo_applies", "(ch[\"tid\"], uid, cid)).fetchone()", "(ch[\"tid\"], uid, cid)).fetchone() or db.execute(\"SELECT * FROM pm_kpi_targets WHERE id=?\", (ch[\"tid\"],)).fetchone()", "redo.applies.kpi"),
    ("_redo_applies", 'return bool(part("competency"))', "return True", "redo.applies.part"),
    ("_redo_applies", 'return bool(part("pm") and', "return bool(", "redo.applies.part"),
    ("_redo_change_waiting", "if _results_out(db, uid, cid):\n        return False", "if False:\n        return False", "redo.waiting.released"),
    ("_redo_change_waiting", 'return bool(r) and (r["draft"] is None or bool(r["draft"]))', 'return bool(r) and r["draft"] is None', "redo.waiting"),
    ("_redo_change_waiting", 'if r and (bool(r["added_open"]) or (asm is not None and asm["status"] == "pending")):', 'if r and bool(r["added_open"]):', "redo.waiting"),
    ("_redo_change_waiting", 'return bool(asm and asm["status"] == "pending")', "return True", "redo.waiting"),
    ("redo_tick_shown", 'if _row_get(p, "role") == "admin" or _row_get(p, "left_at"):', 'if _row_get(p, "left_at"):', "redo.tick.who"),
    ("redo_tick_shown", 'if _row_get(p, "role") == "admin" or _row_get(p, "left_at"):', 'if _row_get(p, "role") == "admin":', "redo.tick.who"),
    ("redo_tick_shown", "if not _report_takes_part(", "if False and not _report_takes_part(", "redo.tick.part"),
    ("redo_tick_shown", 'return bool(_redo_started_tc(db, p["id"], cyc["id"]))', "return True", "redo.tick"),
    ("redo_tick_shown", "kind not in REDO_TICK_WORDS or", "", "redo.tick"),
    ("redo_email_on", '(_setting(REDO_SWITCH_KEY, "1") or "1") != "0"', "True", "redo.switch"),
    ("_redo_flush", 'if not u or u["role"] == "admin" or _row_get(u, "left_at") or uid not in facts["need"]:', "if not u:", "redo.flush"),
    ("_redo_notice", 'if keep and not _row_get(p, "left_at") and _row_get(p, "role") != "admin":', "if keep:", "redo.notice"),
    ("_redo_notice", "keep = [c for c in changes if _redo_change_waiting(db, p[\"id\"], act[\"id\"], c)]", "keep = list(changes)", "redo.notice"),
    ("_redo_notice", "if not to:\n", "if False:\n", "redo.notice"),
    ("_redo_notice", "bulk = len(rows) > 1 if bulk is None else bulk", "bulk = False", "redo.wave"),
    ("_redo_notice", "_email_wave_at(waiting + tally[\"queued\"], rules, start)", "_email_wave_at(tally[\"queued\"], rules, start)", "redo.wave"),
    ("_redo_notice", "if not mailer.is_configured():", "if False:", "redo.nomail"),
    ("_redo_notice", '"s": int(any(c["kind"] == "tc_swap" for c in changes))', '"s": 0', "redo.notice"),
    ("_redo_withhold", "if not any(_redo_applies(db, act, u, c) for c in changes):\n        return False", "", "redo.withhold"),
    ("_redo_withhold", "if not changes or not redo_email_on():", "if not changes:", "redo.withhold"),
    ("_redo_withhold", "changes = mine.pop(p[\"id\"], [])", "changes = list(mine.get(p[\"id\"], []))", "redo.withhold"),
    ("_redo_flush", "bucket.clear()", "pass", "redo.flush"),
    ("_redo_facts", "c[\"kind\"] == \"tc_swap\" or (c[\"kind\"] == \"kpi\" and uid in k_st)", "(c[\"kind\"] == \"kpi\" and uid in k_st)", "redo.flush"),
    ("_outbox_redo_recheck", "if not redo_email_on():\n        why = REDO_SWITCHED_OFF", "if False:\n        why = REDO_SWITCHED_OFF", "rr.switch"),
    ("_outbox_redo_recheck", "if not any(_redo_change_waiting(db, uid, cid, c) for c in ch):", "if not all(_redo_change_waiting(db, uid, cid, c) for c in ch):", "rr.waiting"),
    ("_outbox_redo_recheck", 'if ids.get("s") and not ids.get("c"):', 'if ids.get("s"):', "rr.swap"),
    ("_outbox_redo_recheck", 'rsplit(" | ", 1)[-1]', 'split(" | ", 1)[-1]', "rr.json"),
    ("_outbox_redo_recheck", "if ids is not None:", "if True:\n            ids = ids or {}", "rr.json"),
    # templates
    ("email_tpl_pick", 'if r["date_from"] and r["date_to"] and r["date_from"] <= d <= r["date_to"]:', 'if r["date_from"] and r["date_to"] and r["date_from"] <= d < r["date_to"]:', "tpl.pick"),
    ("email_tpl_pick", 'return next((r for r in rows if r["usual"]), None)', "return None", "tpl.pick"),
    ("email_tpl_rows", "AND retired_at IS NULL", "", "tpl.pick"),
    ("_email_tpl_clean", 'if k in t and isinstance(v, str)', "if k in t", "tpl.pick"),
    ("email_tpl_saved", "except (TypeError, ValueError):\n        saved = {}", "except (TypeError, ValueError):\n        saved = {\"subject\": \"broken\"}", "tpl.pick"),
    ("email_tpl_words", "day or _today_myt()", "day or date(2026, 12, 11)", "tpl.pick"),
    ("_email_tpl_legacy", '("opening", "reminder_all_opening")', '("opening", "reminder_all_opening_x")', "tpl.legacy"),
    ("_email_tpl_legacy", "except (TypeError, ValueError, AttributeError):\n        saved = {}", "except (TypeError, ValueError, AttributeError):\n        saved = {\"heading\": \"x\"}", "tpl.legacy"),
    ("_email_tpl_default", 'if key == "own" or own_id_of(key):', 'if key == "own":', "tpl.legacy"),
    ("email_tpl_changes", "if e <= day or (e - day).days > horizon:", "if e <= day:", "tpl.changes"),
    ("email_tpl_changes", 'if nxt is not None and (cur is None or nxt["id"] != cur["id"]):', "if nxt is not None:", "tpl.changes"),
    ("email_tpl_changes", 'edges.add(date.fromisoformat(r["date_to"]) + timedelta(days=1))', 'edges.add(date.fromisoformat(r["date_to"]))', "tpl.changes"),
    ("_tpl_words_from", "if req and not v:", "if False:", "tpl.form"),
    ("_tpl_words_from", "if len(v) > cap:", "if len(v) >= cap:", "tpl.form"),
    ("_tpl_words_from", r'bad = sorted(set(re.findall(r"\{(\w+)\}", v)) - known)', "bad = []", "tpl.form"),
    ("_tpl_words_from", 'if key not in form:\n            continue', "if key not in form:\n            form = dict(form, **{key: ''})", "tpl.form"),
    ("_tpl_words_from", 'str(form.get(key) or "").strip() if key in multiline else', "", "tpl.form"),
    ("own_id_of", r'r"own:(\d{1,9})"', r'r"own:(\d+)"', "tpl.own"),
    # a closed admin
    # _admin_task_email's own `who["left_at"]` and `not who` checks are equivalent mutants here: admin_notify_addresses already
    # returns nothing for a closed or missing account (its JOIN). Both are kept in the TS port as defence in depth.
    ("admin:live@admin_notify_addresses", " AND u.left_at IS NULL", "", "admin.closed"),
    ("admin:live@_admin_task_email", "if not mailer.is_configured():\n        return 0", "if False:\n        return 0", "admin.mail"),
    ("admin:live@_admin_task_email", "            n += 1\n", "", "admin.fail"),
    ("admin:live@_admin_task_email", '(subj[:120] + ADMIN_TASK_ERR_SEP + str(e))[:200]', "subj", "admin.fail"),
    ("admin:live@admin_notify_addresses", "WHERE e.user_id=? AND", "WHERE ? IS NOT NULL AND", "admin.addr"),
)


def mutation(name, old, new):
    if name.startswith("admin:live@"):
        return ("admin:live", name.split("@", 1)[1], old, new)
    return (name, old, new)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear6(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        got = mod.derive(self.src, DOC)
        self.assertEqual(got.pop("__kinds__"), FIXTURE["emailTplKinds"])
        self.assertEqual(got, EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_every_case_is_tagged(self):
        for c in CASES:
            self.assertTrue(c.get("guards"), c["id"])

    def test_every_guard_is_falsified(self):
        tagged = {g for c in CASES for g in c["guards"]}
        caught = set()
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard, old=old):
                self.assertIn(guard, tagged)
                got = mod.derive(self.src, DOC, mutation(name, old, new))
                moved = [c["id"] for c in CASES if guard in c["guards"] and got[c["id"]] != EXPECTED[c["id"]]]
                self.assertTrue(moved, "mutant on %s not caught by a %s case" % (name, guard))
                caught.add(guard)
        self.assertEqual(tagged - caught, set())

    def test_live_rule_is_new_since_baseline(self):
        # the closed admin is emailed at the baseline and not at LIVE_SHA: the port follows production
        self.assertEqual(EXPECTED["admin-closed"]["base"]["n"], 1)
        self.assertEqual(EXPECTED["admin-closed"]["live"]["n"], 0)
        self.assertEqual(EXPECTED["admin-open"]["base"], EXPECTED["admin-open"]["live"])

    def test_waves_default_200_every_30(self):
        self.assertEqual(EXPECTED["rules-default"], {"on": True, "size": 200, "gap": 30})


if __name__ == "__main__":
    unittest.main()
