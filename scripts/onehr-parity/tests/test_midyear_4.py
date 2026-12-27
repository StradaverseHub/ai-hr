"""Mid-Year slice 4, 360 panels (rater cap, panel size, rater privacy): the fixture re-derives exactly from OneHR's own
code, and every guard is falsified.

Run: python3 -m unittest discover -s scripts/onehr-parity/tests -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_4 as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    # the panel size: setting, cycle, No maximum
    ("default_panel_size", 'if v == "none":', 'if v == "None":', "panel.none"),
    ("default_panel_size", "return int(v) if v else PANEL_TARGET", "return int(v) if v else 6", "panel.default"),
    ("default_panel_size", "int(v) if v else PANEL_TARGET", "PANEL_TARGET if v else PANEL_TARGET", "panel.setting"),
    ("default_panel_size", "except (TypeError, ValueError):\n        return PANEL_TARGET", "except (TypeError, ValueError):\n        return 6", "panel.invalid"),
    ("effective_panel_size", "except (KeyError, IndexError, TypeError, ValueError):\n        pass", "except (KeyError, IndexError, TypeError, ValueError):\n        return 6", "panel.invalid"),
    ("effective_panel_size", 'if cycle is not None and cycle["panel_size"] is not None:', "if False:", "panel.cycle"),
    ("effective_panel_size", 'return int(cycle["panel_size"]) or None', 'return int(cycle["panel_size"])', "panel.cycle0"),
    ("effective_panel_size", "cycle = _config_cycle()", "cycle = None", "panel.config"),
    # the rater cap's value
    ("default_assessor_cap", 'if v == "none":', 'if v == "None":', "cap.none"),
    ("default_assessor_cap", "return int(v) if v else _ba.ASSESSOR_CAP", "return int(v) if v else 5", "cap.default"),
    ("default_assessor_cap", "int(v) if v else _ba.ASSESSOR_CAP", "_ba.ASSESSOR_CAP if v else _ba.ASSESSOR_CAP", "cap.setting"),
    ("default_assessor_cap", "except (TypeError, ValueError):\n        return _ba.ASSESSOR_CAP", "except (TypeError, ValueError):\n        return 5", "cap.invalid"),
    ("effective_assessor_cap", "except (KeyError, IndexError, TypeError, ValueError):\n        pass", "except (KeyError, IndexError, TypeError, ValueError):\n        return 5", "cap.invalid"),
    ("effective_assessor_cap", 'if cycle is not None and cycle["assessor_cap"] is not None:', "if False:", "cap.cycle"),
    ("effective_assessor_cap", 'return int(cycle["assessor_cap"]) or None', 'return int(cycle["assessor_cap"])', "cap.cycle0"),
    ("effective_assessor_cap", "cycle = _config_cycle()", "cycle = None", "cap.config"),
    # a letter grade's panel is 1
    ("_target_panel_size", "return 1 if _is_letter_grade(jg) else panel_target()", "return panel_target()", "letter"),
    ("_is_letter_grade", "if jg is None:\n        return False", "if jg is None:\n        return True", "letter"),
    # the rules form
    ("_parse_cap_form", 'if "assessor_cap" not in form:', "if False:", "parse.absent"),
    ("_parse_cap_form", "return 0, None", "return None, None", "parse.none"),
    ("_parse_cap_form", "return cap, None", "return None, None", "parse.ok"),
    ("_parse_cap_form", "if cap not in ASSESSOR_CAP_CHOICES:", "if False:", "parse.range"),
    ("_parse_cap_form", "except ValueError:", "except TypeError:", "parse.int"),
    # the load: active rows in the cycle, any role or status
    ("_assessor_load", 'AND archived=0 "', '"', "load.archived"),
    ("_assessor_load", "WHERE cycle_id=? AND archived=0", "WHERE ? IS NOT NULL AND archived=0", "load.cycle"),
    ("_assessor_load", 'AND archived=0 "', "AND archived=0 AND relationship='peer' \"", "load.anyrole"),
    ("_assessor_load", 'AND archived=0 "', "AND archived=0 AND status='pending' \"", "load.status"),
    ("_assessor_load", "ids = [i for i in dict.fromkeys(ids) if i]", "ids = [i for i in dict.fromkeys(ids)]", "load.falsy"),
    # the refusal
    ("_rater_cap_refusal", "if n < cap:", "if n <= cap:", "refusal.lt"),
    ("_rater_cap_refusal", "already rates %d", "already rated %d", "refusal.msg"),
    ("_rater_cap_refusal", '"person" if n == 1 else "people"', '"people"', "refusal.plural"),
    ("_rater_cap_refusal", "if cap is None:", "if False:", "refusal.none"),
    ("_rater_cap_refusal", "n = load if load is not None else", "n = load if False else", "refusal.load"),
    ("_rater_cap_refusal", 'who["full_name"] if who else "This person"', 'who["full_name"] if who else "Someone"', "refusal.who"),
    ("_rater_cap_refusal", "cap = effective_assessor_cap(cyc) if cyc else default_assessor_cap()", "cap = effective_assessor_cap(cyc)", "refusal.nocycle"),
    # rows back when rated again (_rated_360_sync)
    ("_rated_360_sync", '"WHERE cycle_id=? AND subject_id=? AND archived=0",', '"WHERE cycle_id=? AND subject_id>=? AND archived=0",', "sync.out"),
    ("_rated_360_sync", "back += 1", "back += 0", "sync.back"),
    ("_rated_360_sync", "archive_reason IN (%s) ORDER BY id", "archive_reason IS NOT NULL OR archive_reason IN (%s) ORDER BY id", "sync.reasons"),
    ("_rated_360_sync", 'if _rater_cap_refusal(db, cyc["id"], r["assessor_id"]):', "if False:", "sync.cap"),
    ("_rated_360_sync", "WHERE cycle_id=? AND subject_id=? AND archived=1", "WHERE ? IS NOT NULL AND subject_id=? AND archived=1", "sync.cycle"),
    ("_rated_360_sync", "if not cyc:\n        return 0, 0, 0", "if False:\n        return 0, 0, 0", "sync.guard"),
    ("_rated_360_sync", "if not u:\n        return 0, 0, 0", "if False:\n        return 0, 0, 0", "sync.guard"),
    # the line manager change
    ("_apply_line_manager_change", 'result["assignment_action"] = "created"', 'result["assignment_action"] = "made"', "lm.created"),
    ("_apply_line_manager_change", "if adds_one and _rater_cap_refusal(db, cycle_id, new_assessor_id):", "if adds_one and False:", "lm.cap"),
    ("_apply_line_manager_change", 'adds_one = not existing or existing["archived"]', "adds_one = True", "lm.addsone"),
    ("_apply_line_manager_change", 'adds_one = not existing or existing["archived"]', "adds_one = not existing", "lm.addsone"),
    ("_apply_line_manager_change", "SET relationship='line_manager', archived=0, ", "SET relationship='line_manager', archived=1, ", "lm.updated"),
    ("_apply_line_manager_change", "conflict = None if no360 else", "conflict = None if True else", "lm.conflict"),
    ("_apply_line_manager_change", "SET relationship='matrix_manager' WHERE id=?", "SET relationship='peer' WHERE id=?", "lm.conflict"),
    ("_line_manager_conflict", "AND a.archived=0", "AND 1", "lm.conflict"),
    ("_apply_line_manager_change", 'if conflict["status"] == "submitted":', "if True:", "lm.remove"),
    ("_apply_line_manager_change", "no360 = gradeh_no360_refusal(db, subject_id, new_assessor_id)", "no360 = None", "lm.gradeh"),
    ("_apply_line_manager_change", "if not panel:", "if False:", "lm.panel"),
    # the one numbering
    ("_rater_order", "AND archived=0 AND status='submitted' \"", "AND archived=0 \"", "order.submitted"),
    ("_rater_order", "WHERE cycle_id=? AND archived=0 AND status", "WHERE cycle_id=? AND status", "order.archived"),
    ("_rater_order", "WHERE cycle_id=? AND archived=0 AND status", "WHERE ? IS NOT NULL AND archived=0 AND status", "order.cycle"),
    ("_rater_order", "ORDER BY subject_id, submitted_at, id", "ORDER BY subject_id, id", "order.sort"),
    ("_rater_order", "ORDER BY subject_id, submitted_at, id", "ORDER BY subject_id, submitted_at, id DESC", "order.tie"),
    # Results' "Rater n remark"
    ("_results_rater_remarks", 'slots = [text.get(aid, "") for aid in aids]', "slots = [text[aid] for aid in aids if aid in text]", "remarks.slots"),
    ("_results_rater_remarks", "while slots and not slots[-1]:", "while False:", "remarks.trail"),
    ("_results_rater_remarks", 'text[r["aid"]] = (r["remark"] or "").strip()', 'text[r["aid"]] = (r["remark"] or "")', "remarks.strip"),
    ("_results_rater_remarks", "if slots:", "if True:", "remarks.drop"),
    # the record's 360 block: named for the super admin alone, else Rater N
    ("_rf_360_remarks", 'items = [{"who": r["full_name"],', 'items = [{"who": "X",', "rf.named"),
    ("_rf_360_remarks", '(_RF_REL_ORDER.get(r["relationship"], 9), (r["full_name"] or "").lower())', '((r["full_name"] or "").lower(),)', "rf.order"),
    ("_rf_360_remarks", '"rows": items[:RF_SHOWN], "more": items[RF_SHOWN:]', '"rows": items, "more": []', "rf.more"),
    ("_rf_360_remarks", 'sub % (c["done"] or 0, c["n"])', 'sub % (c["done"] or 0, c["done"] or 0)', "rf.count"),
    ("_rf_360_remarks", 'key=lambda r: rank[r["id"]])', 'key=lambda r: -rank[r["id"]])', "rf.numbered"),
    ("_rf_360_remarks", '"who": "Rater %d" % rank[r["id"]]', '"who": "Rater %d" % r["id"]', "rf.numbered"),
    ("_rf_360_remarks", "\"AND a.archived=0 AND TRIM(fr.remark)<>''\" if named else", "\"AND a.archived=0\" if named else", "rf.blank"),
    ("_rf_360_remarks", "\"AND a.archived=0 AND TRIM(fr.remark)<>''\", (cyc", "\"AND a.archived=0\", (cyc", "rf.blank"),
    ("_rf_360_remarks", 'if not c["n"]:', "if False:", "rf.none"),
    ("_rf_360_remarks", "JOIN users u ON u.id=a.assessor_id \"\n        \"JOIN feedback_remarks", "LEFT JOIN users u ON u.id=a.assessor_id \"\n        \"JOIN feedback_remarks", "rf.orphan"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear4(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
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
                got = mod.derive(self.src, DOC, (name, old, new))
                moved = [c["id"] for c in CASES if guard in c["guards"] and got[c["id"]] != EXPECTED[c["id"]]]
                self.assertTrue(moved, "mutant on %s not caught by a %s case" % (name, guard))
                caught.add(guard)
        self.assertEqual(tagged - caught, set())

    def test_numbered_blocks_never_name_a_rater(self):
        # every block given to an admin who is not the super admin carries "Rater N", never a person's name
        for c in CASES:
            if c["kind"] in ("rfRemarks", "resultsRemarks", "order") and not c.get("named"):
                self.assertNotIn("Person ", json.dumps(EXPECTED[c["id"]]), c["id"])


if __name__ == "__main__":
    unittest.main()
