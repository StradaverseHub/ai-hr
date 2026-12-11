"""Mid-Year slice 12a, the team chat's fact readers: the fixture re-derives exactly from OneHR's own code, and every guard is
falsified by a mutation of that code.

Run: python3 -m unittest scripts/onehr-parity/tests/test_midyear_12a.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_12a as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old, new, guard): each removes or weakens one rule; at least one case result must change.
MUTANTS = (
    # _journey_team_pm_data
    ("_journey_team_pm_data", 'if not period or not _report_takes_part(db, report_id, "pm"):', "if not period:", "pm-takes-part"),
    ("_journey_team_pm_data", 'if not period or not _report_takes_part', 'if False or not _report_takes_part', "pm-no-period"),
    ("_journey_team_pm_data", "keyed = rv is not None", "keyed = True", "pm-keyed"),
    ("_journey_team_pm_data", '"report_band": ss.get("label") if keyed else None', '"report_band": ss.get("label")', "pm-report-band-keyed"),
    ("_journey_team_pm_data", '"mod_band": ms.get("label") if (keyed or ob) else None', '"mod_band": ms.get("label") if keyed else None', "pm-mod-band-behalf"),
    ("_journey_team_pm_data", '"unit": t.get("unit") or ""', '"unit": t.get("unit")', "pm-unit-blank"),
    ("_journey_team_pm_data", '>= 2) if keyed else False', '>= 3) if keyed else False', "pm-big-move-2"),
    ("_journey_team_pm_data", "and ms.get(\"label\") != ss.get(\"label\"))", "and True)", "pm-band-change-differs"),
    ("_journey_team_pm_data", '"band_change": bool(keyed and', '"band_change": bool(True and', "pm-band-change-keyed"),
    ("_journey_team_pm_data", "and self_prev[\"label\"] != mine_prev[\"label\"]", "", "pm-remark-band-moves"),
    ("_journey_team_pm_data", "and _pm_remark_applies(db, u, report_id)),", "),", "pm-remark-applies"),
    ("_journey_team_pm_data", '"remark_required": bool(self_prev and mine_prev and self_prev.get("label") in PM_BAND_ORDER',
     '"remark_required": bool(self_prev and mine_prev', "pm-remark-self-known"),
    ("_journey_team_pm_data", '"manager_remark": (mr["remark"] if mr else None)', '"manager_remark": ""', "pm-manager-remark"),
    # _pm_submitted_remark
    ("_pm_submitted_remark", "AND draft=0 ", "", "remark-draft-private"),
    ("_pm_submitted_remark", "AND TRIM(COALESCE(remark,''))<>''", "", "remark-blank-skip"),
    ("_pm_submitted_remark", 'return (rm["remark"] if rm else "").strip()', 'return (rm["remark"] if rm else "")', "remark-strip"),
    ("_pm_submitted_remark", "    if not period:\n        return \"\"", "    if False:\n        return \"\"", "remark-no-period"),
    # helpers
    ("pm_band_distance", "if from_band not in PM_BAND_ORDER or to_band not in PM_BAND_ORDER:", "if from_band not in PM_BAND_ORDER:", "dist-unknown-to"),
    ("pm_band_distance", "return abs(", "return (", "dist-abs"),
    ("_pm_line_actionable_by", 'or bool(t.get("on_behalf"))', "", "act-behalf"),
    ("_pm_line_actionable_by", "and not t[\"locked\"]", "", "act-locked"),
    ("_pm_line_actionable_by", '== me_id', '!= -1', "act-turn"),
    # _pm_approver_done: "bool(mine) and" is redundant (acted is False on no lines): an equivalent mutant, not listed; the TS keeps it as OneHR.
    ("_pm_approver_done", "and not any(_pm_line_actionable_by", "and not False and any(_pm_line_actionable_by", "done-none-left"),
    ("_pm_approver_done", "== u[\"id\"]\n", "!= -1\n", "done-acted-by-me"),
    ("_idp_visible_to_manager", 'st == "shared" or', "", "vis-shared"),
    ("_idp_visible_to_manager", 'and bool((idp or {}).get("shared_at"))', "", "vis-closed-shared-at"),
    # _journey_team_tm_data
    ("_journey_team_tm_data", "shared = status in (\"submitted\", \"reviewed\") and not ob", "shared = True", "tm-shared"),
    ("_journey_team_tm_data", "shared = status in (\"submitted\", \"reviewed\") and not ob", "shared = status in (\"submitted\", \"reviewed\")", "tm-shared-not-behalf"),
    ("_journey_team_tm_data", "saved = behalf_open or ob", "saved = behalf_open", "tm-saved-behalf"),
    ("_journey_team_tm_data", "behalf_open = unsub and behalf_why is None", "behalf_open = unsub", "tm-behalf-why"),
    ("_journey_team_tm_data", 'actionable = status == "submitted" or behalf_open', 'actionable = status == "submitted"', "tm-actionable-behalf"),
    ("_journey_team_tm_data", 'actionable = status == "submitted" or behalf_open', 'actionable = status != "draft" or behalf_open', "tm-actionable-reviewed"),
    ("_journey_team_tm_data", '(TC_ANSWER_LABELS.get(ans) if ans else None)', '(TC_ANSWER_LABELS.get(ans, ans) if ans else None)', "tm-label-known"),
    ("_journey_team_tm_data", "if pot is None and shared:", "if pot is None:", "tm-band-path-shared"),
    ("_journey_team_tm_data", "_req = bool(_frm and _to and _frm != _to)", "_req = bool(_frm and _to)", "tm-band-moves"),
    ("_journey_team_tm_data", "_req = bool(pot and pot[\"remark_required\"])", "_req = bool(pot)", "tm-pot-req"),
    ("_journey_team_tm_data", '"remark_required": _req or behalf_open', '"remark_required": _req', "tm-req-behalf"),
    ("_journey_team_tm_data", "(status == \"submitted\" and bool(rows) and all(r.get(\"effective\") for r in rows))",
     "(status == \"submitted\" and all(r.get(\"effective\") for r in rows))", "tm-approve-rows"),
    ("_journey_team_tm_data", "all(r.get(\"effective\") for r in rows)", "True", "tm-approve-effective"),
    ("_journey_team_tm_data", 'r.get("manager_answer") in ("yes", "no")', 'True', "tm-approve-behalf-answers"),
    ("_journey_team_tm_data", '"report_remark": ((rem["overall_remark"] or "") if (rem and shared) else "")',
     '"report_remark": ((rem["overall_remark"] or "") if rem else "")', "tm-report-remark-shared"),
    ("_journey_team_tm_data", 'pot = _lm_potential_view(db, u, cid, rep, a) if rep else None', 'pot = _lm_potential_view(db, u, cid, rep, a)', "tm-pot-rep"),
    # _journey_team_plan_data and _idp_remark_owner
    ("_journey_team_plan_data", "if _idp_visible_to_manager(idp) else []", "", "plan-goals-visible"),
    ("_journey_team_plan_data", "mine = owner is None or owner == u[\"id\"]", "mine = owner == u[\"id\"]", "plan-owner-none"),
    ("_journey_team_plan_data", "mine = owner is None or owner == u[\"id\"]", "mine = True", "plan-owner-other"),
    ("_journey_team_plan_data", 'missed = (status not in ("shared", "closed") and bool(period)', 'missed = (bool(period)', "plan-missed-status"),
    ("_journey_team_plan_data", "if m[\"key\"] == mob), mob) if mob else \"\"", "if m[\"key\"] == mob), None) if mob else \"\"", "plan-mob-raw"),
    ("_journey_team_plan_data", "idp = pm_idp_for(db, yr, report_id) if yr else None", "idp = pm_idp_for(db, yr, report_id)", "plan-year"),
    ("_idp_remark_owner", "    if not r:\n        return None", "    if False:\n        return None", "owner-no-manager"),
    ("_idp_remark_owner", 'if not period or not _idp_is_reviewer_of(db, {"id": r["id"]}, report_id, period["id"]):',
     "if not period:", "owner-reviewer"),
    # _journey_team_profiles
    ("_journey_team_profiles", "    if with_direct:", "    if True:", "pf-with-direct"),
    ("_journey_team_profiles", "    if not ids:\n        return []", "    if False:\n        return []", "pf-empty"),
    ("_journey_team_profiles", "sorted(ids)", "list(ids)[::-1]", "pf-sorted"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear12a(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_case_count(self):
        self.assertEqual(len(CASES), 115)

    def test_every_guard_is_falsified(self):
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard):
                try:
                    got = mod.derive(self.src, DOC, (name, old, new))
                    moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                except (KeyError, TypeError, AttributeError, ValueError):
                    moved = ["raised"]   # a crash on a case is a catch too
                self.assertTrue(moved, "mutant %s not caught" % guard)
