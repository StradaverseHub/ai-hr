"""Year-End slice 3b-3 (part 1): Round 2 Suggest with AI (fit and its fixed words), Apply all, the Round 2 routes and the Round 1 note
re-derive exactly from OneHR's own code, and every guard is falsified by a mutant. (The read model is part 2.)

Run: python3 -m unittest scripts/onehr-parity/tests/test_yearend_3b3.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import yearend_3b3  # noqa: E402

yearend_3b3.slice_a.require_python_pin("test yearend 3b3")
REPO = os.environ.get("ONEHR_REPO", yearend_3b3.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(yearend_3b3.CASES_PATH))["cases"]
FIXTURE = json.load(open(yearend_3b3.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def many(name, old, new, *guards):
    return tuple((name, old, new, g) for g in guards)


FIT, WORDS, APPLY, CORE, FP = ("_tb_round_fit", "_tb_round_fit_words", "_tb_round_fit_apply", "_tb_fit_apply_core", "_pat_fit_fingerprint")
REPLY, FORM, NOTE = "_tb_round_reply", "_tb_round_form", "_tb_r1_note"
ACT, OPN, REM, LCK, LFB = ("admin_tb_round_actual", "admin_tb_round_open", "admin_tb_round_remind", "admin_tb_round_lock",
                           "admin_tb_lock_for_bgceo")
SUG, APR, DIS = "tb_round_suggest", "tb_round_apply", "tb_r1_note_dismiss"
AJAXQ = 'request.headers.get("X-Requested-With") == "XMLHttpRequest" or request.form.get("ajax") == "1"'

# Equivalent mutants: the edit must change NOTHING (proved in the test over every case), each for its own reason.
EQUIVALENT = (
    # `or ""`: NOT equivalent on a direct call. A joined group holding a blank member plus a person whose company is None would make
    # (None or "") in members True. It holds over every case here only because the one calib_unit_joins writer strips blanks, so no
    # member is ever blank. The TS port must KEEP the `or ""` (same behaviour on any data the oracle cannot reach).
    (FIT, 'if (p["company"] or "") in members]', 'if p["company"] in members]', ()),
    # `[:3]` on a list the case never lets reach a 4th distinct reason is covered by ap-why-capped-at-three; slicing at 4 differs, so not
    # equivalent. Equivalent: the `or 9` tail of the sort is reached only by an unknown band, and `9` vs `99` order the same there
    (WORDS, "if x[0][0] in PM_BAND_ORDER else 9)", "if x[0][0] in PM_BAND_ORDER else 99)", ()),
    # str(...) of a string `from` is the same string
    (CORE, 'str(m.get("from") or ""), str(m.get("to") or "")', 'str(m.get("from") or ""), str(m.get("to") or "") + ""', ()),
)

# Tags that falsify no 3b-3 text: the positive "it works" tags, and the unit gates that live in 3b-2's _tb_round_actor (falsified in 3b-2's test).
# fit-unknown-bg and fit-scope are killed by 3b-1's _tb_round_actor mutants (ac-bg, ac-bgceo-of, ac-bgceo); only rt-unknown-bg is killed in 3b-2.
DOCUMENTARY = {"ap-ok", "n-ok", "fit-unknown-bg", "fit-scope", "rt-unknown-bg"}

MUTANTS = (
    # _tb_round_fit
    *many(FIT, "if why:\n        return", "if False:\n        return", "fit-actor"),
    *many(FIT, "if _lo:", "if False:", "fit-ability"),
    *many(FIT, 'leader_tier_ability("bgceo", "fit")', 'leader_tier_ability("bgceo", "lock")', "fit-ability"),
    *many(FIT, "except HTTPException:\n        return", "except ZeroDivisionError:\n        return", "fit-resolve"),
    *many(FIT, "if not pop:", "if False:", "fit-pop"),
    *many(FIT, 'in members]', 'in [lead]]', "fit-join"),
    *many(FIT, 'in members]', 'in members or True]', "fit-pop"),
    *many(FIT, "calib_join(db, ctx[\"period\"][\"id\"], bg, lead)", "None", "fit-join"),
    *many(FIT, '**({"join": j} if j else {}))', ")", "fit-join"),
    *many(FIT, '"company": lead,', '"company": company,', "fit-join"),
    *many(FIT, '"unit": _tb_round_label(bg, lead)', '"unit": _tb_round_label(bg, company)', "fit-join"),
    *many(FIT, '"fp": _pat_fit_fingerprint(fit["moves"])', '"fp": ""', "fit-ok"),
    *many(FIT, '"count": len(fit["moves"])', '"count": 0', "fit-ok"),
    *many(FIT, '"round_ids": [r["id"] for r in rows]', '"round_ids": []', "fit-ok"),
    *many(FIT, '"curve_pct": curve["pct"]', '"curve_pct": 0', "fit-ok"),
    *many(FIT, '"unscored": fit["unscored"]', '"unscored": 0', "fit-ok"),
    *many(FIT, "pm_band_distribution(_pm_calib_assist_rows(db, c2, \"bgceo\"))", "pm_band_distribution(_pm_calib_assist_rows(db, ctx, \"bgceo\"))", "fit-pop"),
    # fingerprint: order and every field
    *many(FP, 'for m in moves', 'for m in sorted(moves, key=lambda m: m["id"])', "fp"),
    *many(FP, '"to"', '"from"', "fp"),
    # words
    *many(WORDS, "n = sum(counts.values())", "n = 10", "w-head"),
    *many(WORDS, '("Low", ("UA", "BE"))', '("Low", ("UA",))', "w-head"),
    *many(WORDS, "/ 100.0", "/ 10.0", "w-head"),
    *many(WORDS, "int(round(", "int((", "w-head"),
    *many(WORDS, 'if not moves:', 'if moves:', "w-none"),
    *many(WORDS, 'if fit.get("within_after")\n', 'if not fit.get("within_after")\n', "w-none"),
    *many(WORDS, '"person" if k == 1 else "people"', '"people"', "w-sing"),
    *many(WORDS, "(-x[1], ", "(x[1], ", "w-sort"),
    *many(WORDS, "PM_BAND_ORDER.index(x[0][0]) if", "-PM_BAND_ORDER.index(x[0][0]) if", "w-sort"),
    *many(WORDS, "if x[0][0] in PM_BAND_ORDER else 9)", "if x[0][0] in PM_BAND_ORDER else -1)", "w-sort"),
    *many(WORDS, "PM_LABEL_NAMES.get(f, f)", "f", "w-head"),
    *many(WORDS, '" and ".join([", ".join(bits[:-1]), bits[-1]] if len(bits) > 1 else bits)', '", ".join(bits)', "w-join"),
    *many(WORDS, '"" if fit.get("within_after") else " These bring', '" These bring', "w-tail"),
    *many(WORDS, "grp.get((m[\"from\"], m[\"to\"]), 0) + 1", "1", "w-sort"),
    # apply
    *many(APPLY, "if why:\n        return", "if False:\n        return", "ap-actor"),
    *many(APPLY, "applying=True", "applying=False", "ap-actor"),
    *many(APPLY, 'if not fit["ok"]:', "if False:", "ap-fit"),
    *many(APPLY, 'return dict(fit, applied=0, skipped=0)', 'return {"ok": False, "error": fit["error"]}', "ap-fit"),
    *many(APPLY, 'm["id"], "perf", m["from"], m["to"]', 'm["id"], "perf", m["to"], m["from"]', "ap-core-stale"),
    *many(APPLY, "admin_view=is_super(u)", "admin_view=False", "ap-admin-view"),
    *many(APPLY, "if applied:\n        _leader_log", "if True:\n        _leader_log", "ap-audit"),
    *many(APPLY, '"" if applied == 1 else "s"', '"s"', "ap-audit"),
    *many(APPLY, "fit[\"unit\"], applied, ", "fit[\"unit\"], skipped, ", "ap-audit"),
    *many(APPLY, "        db.commit()\n    return", "        pass\n    return", "ap-audit"),
    *many(APPLY, "whys[:3]", "whys", "ap-core-why"),
    *many(APPLY, "whys[:3]", "whys[:2]", "ap-core-why"),
    # core
    *many(CORE, "isinstance(wanted, list)", "True", "ap-core-list"),
    *many(CORE, "[:300]", "[:299]", "ap-core-cap"),
    *many(CORE, "[:300]", "[:301]", "ap-core-cap"),
    *many(CORE, "(TypeError, ValueError, AttributeError)", "(TypeError, AttributeError)", "ap-core-malformed"),
    *many(CORE, "(TypeError, ValueError, AttributeError)", "(ValueError, AttributeError)", "ap-core-malformed"),
    *many(CORE, "(TypeError, ValueError, AttributeError)", "(TypeError, ValueError)", "ap-core-malformed"),
    *many(CORE, "(TypeError, ValueError, AttributeError)", "(TypeError, ValueError, AttributeError, OverflowError)", "ap-json-nan"),
    *many(CORE, 'str(m.get("axis") or "perf")', 'str(m.get("axis") or "pot")', "ap-core-axis"),
    *many(CORE, 'int(m.get("id"))', 'str(m.get("id"))', "ap-core-int"),
    *many(CORE, 'int(m.get("id"))', 'int(str(m.get("id")))', "ap-core-int"),          # int(11.7) is 11 and int(True) is 1, but int("11.7") raises
    *many(CORE, 'int(m.get("id"))', 'int(m.get("id") or 0)', "ap-core-int"),          # a missing id (None) is skipped, not person 0
    *many(CORE, 'ok, msg = _talent_box_apply(db, u, "bgceo", ctx, sid, mv.get("perf") or "", mv.get("pot") or "", "", fit=True)',
          'try:\n            ok, msg = _talent_box_apply(db, u, "bgceo", ctx, sid, mv.get("perf") or "", mv.get("pot") or "", "", fit=True)\n'
          '        except RuntimeError:\n            ok, msg = False, "x"', "ap-core-commit"),
    *many(CORE, 'if key not in now or ax in per.get(key[0], {}):', 'if key not in now:', "ap-core-dup"),
    *many(CORE, 'if key not in now or ax in per.get(key[0], {}):', 'if ax in per.get(key[0], {}):', "ap-core-stale"),
    *many(CORE, "if key[0] not in per:\n            order.append(key[0])", "order.append(key[0])", "ap-core-pot"),
    *many(CORE, "for sid in order:", "for sid in sorted(order):", "ap-core-order"),
    *many(CORE, "skipped += len(mv)\n            continue", "skipped += 1\n            continue", "ap-core-group"),
    *many(CORE, "skipped += len(mv)\n            if msg", "skipped += 1\n            if msg", "ap-core-group"),
    *many(CORE, "applied += len(mv)", "applied += 1", "ap-core-pot"),
    *many(CORE, "except HTTPException:\n            skipped", "except ZeroDivisionError:\n            skipped", "ap-core-resolve"),
    *many(CORE, "skipped += len(mv)\n            continue", "continue", "ap-core-resolve"),
    *many(CORE, 'mv.get("perf") or "", mv.get("pot") or ""', 'mv.get("pot") or "", mv.get("perf") or ""', "ap-core-pot"),
    *many(CORE, "fit=True", "fit=False", "ap-core-pot"),
    *many(CORE, "admin_view=admin_view", "admin_view=False", "ap-admin-view"),
    *many(CORE, "if msg not in whys:", "if True:", "ap-core-why"),
    *many(CORE, "if ok:\n            applied", "if not ok:\n            applied", "ap-core-refuse"),
    *many(CORE, 'str(m.get("from") or ""), str(m.get("to") or "")', 'str(m.get("from")), str(m.get("to"))', "ap-core-strip"),
    # reply / form
    *many(REPLY, 'request.headers.get("X-Requested-With") == "XMLHttpRequest" or', "request.headers.get(\"X-Requested-With\") or", "rt-reply-header"),
    *many(REPLY, 'request.form.get("ajax") == "1"', 'request.form.get("ajax")', "rt-reply"),
    *many(REPLY, '(status or (200 if ok else 400))', '(status or 200)', "rt-reply"),
    *many(REPLY, '"error": None if ok else msg', '"error": msg', "rt-reply"),
    *many(REPLY, '"message": msg if ok else None', '"message": msg', "rt-reply"),
    *many(REPLY, '"ok" if ok else "error"', '"ok"', "rt-reply"),
    *many(REPLY, '("company", company), ("round", "2")) if v', '("company", company)) if v', "rt-redirect"),
    *many(REPLY, '("bg", bg), ("company", company)', '("company", company)', "rt-redirect"),
    *many(REPLY, "if v}", "}", "rt-redirect"),
    *many(FORM, 'f.get("bg") or f.get("business_group") or ""', 'f.get("bg") or ""', "rt-form"),
    *many(FORM, '(f.get("bg") or f.get("business_group") or "").strip()',
          '(f.get("bg") or "").strip() or (f.get("business_group") or "").strip()', "rt-form"),   # strip BEFORE the or: "  " then falls through
    *many(FORM, '(f.get("company") or "").strip()', '(f.get("company") or "")', "rt-form"),
    *many(FORM, '(f.get("bg") or f.get("business_group") or "").strip()', '(f.get("bg") or f.get("business_group") or "")', "rt-form"),
    # the four admin routes
    *many(ACT, 'request.form.get("actual_pct")', '"84"', "rt-actual"),
    *many("super_required", "if not u:", "if False:", "rt-gate", "lf-gate"),
    *many("super_required", "if not is_super(u):", "if False:", "rt-gate", "lf-gate"),
    *many("login_required", "if not current_user():", "if False:", "rt-login", "nd-login"),
    *many(ACT, "_super_remark_now() or", "", "rt-remark"),
    *many(ACT, 'request.form.get("remark")', '""', "rt-remark"),
    *many(OPN, "_outbox_kick()", "None", "rt-kick"),
    *many(REM, "_outbox_kick()", "None", "rt-kick"),
    *many(OPN, "if ok:", "if True:", "rt-kick"),
    *many(REM, "if ok:", "if True:", "rt-kick"),
    *many(OPN, '(request.form.get("mode") or "").strip()', '(request.form.get("mode") or "")', "rt-open"),
    # lock for the BG CEO
    *many(LFB, 'ack=request.form.get("offratio_ack")', "ack=None", "lf-ack"),
    *many(LFB, AJAXQ, 'request.headers.get("X-Requested-With") == "XMLHttpRequest"', "lf-reply"),
    *many(LFB, '(200 if ok else 400)', '(200)', "lf-reply"),
    *many(LFB, '("bg", bg), ("company", company)) if v', '("bg", bg), ("company", company), ("round", "2")) if v', "lf-redirect"),
    # suggest / apply
    *many(SUG, '(u["bgceo_bg"] if not is_super(u) else "")', '""', "sg-bg"),
    *many(SUG, "if not is_super(u)", "if True", "sg-super"),
    *many(SUG, 'request.values.get("business_group")', '""', "sg-bg"),
    *many(SUG, 'request.values.get("bg") or', 'request.form.get("bg") or', "sg-bg"),
    *many(SUG, '(request.values.get("company") or "").strip()', '(request.form.get("company") or "").strip()', "sg-bg"),
    *many(SUG, 'or "").strip()\n    out', 'or "")\n    out', "sg-strip"),
    *many(SUG, '(request.values.get("company") or "").strip()', '(request.values.get("company") or "")', "sg-strip"),
    *many(SUG, '(200 if out["ok"] else 400)', '200', "sg-status"),
    *many(APR, '(u["bgceo_bg"] if not is_super(u) else "")', '""', "ap-bg"),
    *many(APR, "if not is_super(u)", "if True", "ap-bg"),
    *many(APR, 'request.form.get("business_group")', '""', "ap-bg"),
    *many(APR, 'except ValueError:\n        return jsonify(ok=False, error="Which moves?", applied=0, skipped=0), 400', 'except ValueError:\n        wanted = []', "ap-bad-json"),
    *many(APR, '"Which moves?"', '"Which?"', "ap-bad-json"),
    *many(APR, ', applied=0, skipped=0), 400', ', applied=0, skipped=0), 200', "ap-bad-json"),
    *many(APR, 'request.form.get("moves") or "[]"', 'request.form.get("moves")', "ap-blank"),
    *many(APR, '(200 if out["ok"] else 400)', '200', "ap-status"),
    *many(APR, 'request.form.get("company") or "").strip()', 'request.form.get("company") or "")', "ap-route"),
    # dismiss
    *many(DIS, 'if not bg or not is_bgceo_of(u, bg):', 'if not is_bgceo_of(u, bg):', "nd-403"),
    *many(DIS, 'if not bg or not is_bgceo_of(u, bg):', 'if not bg:', "nd-403"),
    *many(DIS, "), 403", "), 400", "nd-403"),
    *many(DIS, "if not pid or not company:", "if not company:", "nd-400"),
    *many(DIS, "if not pid or not company:", "if not pid:", "nd-400"),
    *many(DIS, 'AND auto=1 AND reverted_at IS NULL"', 'AND reverted_at IS NULL"', "nd-where"),
    *many(DIS, 'AND auto=1 AND reverted_at IS NULL"', 'AND auto=1"', "nd-where"),
    *many(DIS, "WHERE period_id=? AND business_group=? AND company=? \"", "WHERE period_id=? AND business_group=? AND ?<>'' \"", "nd-where"),
    *many(DIS, "    db.commit()\n    return jsonify(ok=True)", "    return jsonify(ok=True)", "nd-ok"),
    *many(DIS, 'request.form.get("business_group")', '""', "nd-form"),
    *many(DIS, '(request.form.get("company") or "").strip()', '(request.form.get("company") or "")', "nd-form"),
    # the note
    *many(NOTE, "if not unit:", "if False:", "n-unit"),
    *many(NOTE, "key = _tb_unit_key(ctx, unit)", "key = unit", "n-key"),
    *many(NOTE, "if not r or r[\"note_dismissed_at\"] or not (r[\"applied\"] or 0) > 0:", "if not r or not (r[\"applied\"] or 0) > 0:", "n-dismissed"),
    *many(NOTE, "if not r or r[\"note_dismissed_at\"] or not (r[\"applied\"] or 0) > 0:", "if r[\"note_dismissed_at\"] or not (r[\"applied\"] or 0) > 0:", "n-row"),
    *many(NOTE, "or not (r[\"applied\"] or 0) > 0:", "or not (r[\"applied\"] or 0) >= 0:", "n-applied"),
    *many(NOTE, "or not (r[\"applied\"] or 0) > 0:", "or not r[\"applied\"] > 0:", "n-applied"),
    *many(NOTE, "AND auto=1 AND", "AND", "n-auto"),
    *many(NOTE, "AND reverted_at IS NULL\"", "\"", "n-reverted"),
    *many(NOTE, "(ctx[\"period\"][\"id\"], bg, key)", "(ctx[\"period\"][\"id\"], bg, unit)", "n-key"),
    *many(NOTE, "WHERE period_id=? AND business_group=? AND company=? \"", "WHERE period_id=? AND ?<>'' AND company=? \"", "n-bg"),
    *many(NOTE, '"" if n == 1 else "s"', '"s"', "n-sing"),
    *many(NOTE, '_talent_box_bu_label(bg, key)', '_talent_box_bu_label(bg, unit)', "n-key"),
)


@unittest.skipUnless(HAVE, "OneHR checkout not found (set ONEHR_REPO)")
class Slice3b3(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.src = yearend_3b3.load(REPO)

    def test_fixture_rederives_exactly(self):
        got = yearend_3b3.derive(self.src, CASES)
        self.assertEqual(got, EXPECTED)
        self.assertEqual(yearend_3b3.provenance(self.src), FIXTURE["provenance"])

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
            got = yearend_3b3.derive(self.src, CASES, (name, old, new))
            # a mutant must CHANGE a result, never crash it: a "raised" outcome is only accepted where the guard's case is its own refusal
            changed = {i for i in got if got[i] != EXPECTED[i]}
            crashed = {i for i in changed if isinstance(got[i], str)}
            if crashed - tagged[guard]:
                bad.append("%s %r crashes %s outside %s" % (name, old[:50], sorted(crashed - tagged[guard])[:3], guard))
            if changed & tagged[guard]:
                caught.add(guard)
            else:
                bad.append("%s %r !~ %s (changed %s)" % (name, old[:50], guard, sorted(changed)))
        for name, old, new, guards in EQUIVALENT:
            self.assertEqual(self.src["app"][name][1].count(old), 1, "%s: %r must match once" % (name, old))
            self.assertEqual(yearend_3b3.derive(self.src, CASES, (name, old, new)), EXPECTED, "equivalent mutant changed a case")
            caught.update(guards)
        self.assertEqual(bad, [])
        self.assertEqual(set(tagged) - caught - DOCUMENTARY, set(), "guards with no mutant")


if __name__ == "__main__":
    unittest.main()
