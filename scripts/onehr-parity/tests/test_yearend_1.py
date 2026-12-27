"""Year-End slice 1: the BU CEO / BG CEO Talent Box move fixture re-derives exactly, and every guard is falsified.

Run: python3 -m unittest scripts/onehr-parity/tests/test_yearend_1.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import yearend_1  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", yearend_1.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(yearend_1.CASES_PATH))["cases"]
FIXTURE = json.load(open(yearend_1.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

TBA = "_talent_box_apply"
GATE = "_super_band_remark_gate"
PMU = "_pm_calib_upsert_adjustment"
POTU = "_calibration_upsert_adjustment"
# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    ("leader_can", 'if not ability or not u or _row_get(u, "role") == "admin":', "if not ability or not u:",
     "admin-bypass"),
    (TBA, '_admin_round = bool(_rnd and _rnd.get("super_ok"))', "_admin_round = False", "admin-round"),
    (TBA, "({ctx['scope_label']}): \"", ": \"", "audit"),
    ("_with_super_remark", "if not r or (detail and r in detail):", "if not r:", "audit-remark"),
    (TBA, 'if new_perf and new_perf != row["perf_band"]:', "if new_perf or new_pot:", "axis-only"),
    (TBA, "if new_perf and new_perf not in PM_BAND_ORDER:", "if False:", "band-valid-perf"),
    (TBA, "if new_pot and new_pot not in TALENT_POTENTIAL_ORDER:", "if False:", "band-valid-pot"),
    (TBA, 'if tier == "buceo" else None)', "if False else None)", "bg-closed"),
    (TBA, "if _bul:", "if False:", "bu-lock"),
    (TBA, '("%s is locked; %s" % (_bul, _note)) if _note else', '("%s is locked; %s" % (_bul, _note)) if False else',
     "bu-lock-note"),
    ("talent_category", "return TALENT_BOX_CATEGORIES.get((performance_band, potential_band))", "return None",
     "category"),
    (TBA, '_gro = gc_reads_only(db, subject_id) if tier == "bgceo" else None', "_gro = None", "gc-reads"),
    ("_gp_writer_check", "if _gp_remark_is_new(justification, r):", "if False:", "gp-clear"),
    ("_gp_actor_keeps", "return actor_id is None or bool(db.execute(", "return False and bool(db.execute(", "gp-keep"),
    ("_gp_prev_keep", 'if existing["gp_set"] == 1:', "if False:", "gp-prev"),
    ("_gp_row_move_refusal", "return None if _gp_remark_is_new(remark, gp) else GP_ROW_REMARK_MSG", "return None",
     "gp-row"),
    (PMU, "1 if gp else None))", "None))", "gp-set"),
    (TBA, "_w = None if (_admin_round or gp) else window_closed_tier(", "_w = None if _admin_round else window_closed_tier(",
     "gp-skips-window"),
    (TBA, "gp = bool(gp and is_super(u))", "gp = bool(gp)", "gp-super-only"),
    ("_gp_writer_check", 'if not r or r["by_gp"] != 1 or r["actor_gp"]:', "if True:", "gp-writer-skip"),
    (TBA, 'if tier == "group":', "if False:", "group-lock"),
    ("_bu_tier_ability", '"cg" if _scope_is_group(scope) else "bu"', '"bu"', "leader-grp"),
    ("leader_can", "return ability not in _leader_off(db)", "return True", "leader-off"),
    (TBA, '(ctx["pot_session"] and ctx["pot_session"]["locked_at"])):', "False):", "locked"),
    (TBA, "if _mo:", "if False:", "module-off"),
    (TBA, "if not changed:", "if False:", "no-change"),
    (TBA, "if not new_perf and not new_pot:", "if False:", "nothing"),
    (TBA, "if _ofm:", "if False:", "offline"),
    (TBA, "tier not in _CALIB_AXIS_TIERS", "False", "perf-not-final"),
    (TBA, 'if _r1gp == "after":   # before the lock', "if False:", "r1-after"),
    (TBA, 'if _r1gp == "before" else "")', 'if False else "")', "r1-before"),
    (TBA, 'if tier == "bgceo" and not (fit or gp or _rnd) and is_super(u):', "if is_super(u):", "r1-skip"),
    (TBA, "if _why1:", "if False:", "r1-why"),
    (TBA, "if not (fit or is_super(u)):", "if True:", "ratio"),
    ("_calib_remark_over", "if len(t) > CALIB_REMARK_MAX_CHARS:", "if False:", "remark-over-chars"),
    ("_calib_remark_over", "if n > _REVIEW_REMARK_MAX_WORDS:", "if False:", "remark-over-words"),
    (TBA, "if _rerr:", "if False:", "round-gate"),
    (TBA, 'justification = _rnd["remark"] or justification', "justification = justification", "round-remark-fill"),
    (TBA, '("; Round 2 (%s)" % ("Group People re-placed it" if _admin_round else "the BG CEO\'s") if _rnd else "")',
     '""', "round-suffix"),
    (TBA, "if not subject:", "if False:", "scope"),
    (TBA, 'if subject_id == u["id"]:', "if False:", "self-move"),
    ("_pm_calib_get_or_create_session", "if row:\n        return row", "if False:\n        return row",
     "session-reuse"),
    (TBA, "if _serr:", "if False:", "store-text"),
    (PMU, "if not justification and _super_remark_now():", "if False:", "super-remark-just"),
    (TBA, 'if ctx.get("tbx") and not fit:', "if False:", "tbx"),
    ("leader_can", 'if not ability.startswith("ec.") and _leader_unit_out(u, db):', "if False:", "unit-out"),
    (PMU, "pinned=NULL, ", "pinned=pinned, ", "update"),
    (TBA, "if _w:", "if False:", "window"),
    (TBA, 'if new_perf and new_perf != row["perf_band"]:', "if False:", "write-perf"),
    (TBA, 'if new_pot and new_pot != row["pot_band"]:', "if False:", "write-pot"),
    (TBA, "if _over:", "if False:", "remark-over-words"),
    (TBA, "if _lo:", "if False:", "leader-off"),
    ("log_activity", "INSERT", "INSERTX", "session-create"),
    ("_calib_self_msg", 'if tier == "hod":', "if False:", "self-msg"),
    ("leader_tier_ability", 'if role == "bu":', "if False:", "tier-ability"),
    ("_super_band_action", "in acts)", "or True)", "gate-action"),
    ("_super_band_action", 'SUPER_BAND_DEFAULT_ACTION.get(endpoint, "")', '""', "gate-default-action"),
    ("_super_band_remark", "if not remark:", "if False:", "gate-empty"),
    ("_super_band_action", "if endpoint not in SUPER_BAND_ENDPOINTS:", "if False:", "gate-endpoint"),
    (GATE, "and not gradeh_on():", ":", "gate-gradeh"),
    (GATE, 'if request.headers.get("X-Requested-With") in ("XMLHttpRequest", "fetch") or request.is_json:', "if False:",
     "gate-json"),
    ("_super_band_remark", "if len(remark) > SUPER_BAND_REMARK_MAX:", "if False:", "gate-max"),
    (GATE, 'if request.method != "POST" or not session.get("user_id")', 'if not session.get("user_id")', "gate-method"),
    ("_super_band_remark", 'remark = " ".join((raw or "").split())', 'remark = (raw or "")', "gate-normalise"),
    (GATE, 'raw = request.form.get("remark") or request.form.get("override_reason")', 'raw = request.form.get("remark")',
     "gate-override"),
    ("_super_band_remark", 'if ai_draft.stored_text_refusal(remark, "manager"):', "if False:", "gate-reword"),
    (GATE, 'if not (raw or "").strip() and request.endpoint in TB_ROUND_REMARK_ENDPOINTS:', "if False:",
     "gate-round-remark"),
    (GATE, "if not me or not is_super(me):", "if not me:", "gate-super"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class YearEnd1(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = yearend_1.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(yearend_1.derive(self.src, CASES), EXPECTED)
        self.assertEqual(yearend_1.provenance(self.src), FIXTURE["provenance"])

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
                got = yearend_1.derive(self.src, CASES, (name, old, new))
                moved = [c["id"] for c in CASES if guard in c["guards"] and got[c["id"]] != EXPECTED[c["id"]]]
                self.assertTrue(moved, "mutant on %s not caught by a %s case" % (name, guard))
                caught.add(guard)
        self.assertEqual(tagged - caught, set())


if __name__ == "__main__":
    unittest.main()
