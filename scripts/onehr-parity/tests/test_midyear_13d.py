"""Mid-Year slice 13d, the KPI targets import's views (`_kti_view`, `_kti_load`, `_kti_changes_fp`, `_kti_choice_label`, `_kti_new_plan`,
`_kti_undecided`, `_kti_routing`, `_kti_after`): the fixture re-derives exactly from OneHR's own code, and every guard is falsified by a mutation of
that code. The staged-file store and the three upstream owners (`_imp_staged`, `_read_records`, `_kti_check`, `_kti_classify`, `_kti_quality`,
`_kti_bu_matches`) are shims (13a, 13b own them).

Run: python3.11 -m unittest scripts/onehr-parity/tests/test_midyear_13d.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_13d as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def setUpModule():
    mod.slice_a.require_python_pin("test_midyear_13d")

V = "_kti_view"
L = "_kti_load"
F = "_kti_changes_fp"
C = "_kti_choice"
B = "_kti_choice_label"
P = "_kti_new_plan"
U = "_kti_undecided"
R = "_kti_routing"
A = "_kti_after"
# (definition, old, new, guard, case): each removes or weakens one rule; the NAMED case's result must change. A case marked direct feeds a shape
# the upstream slices never produce: a mutant caught only by such a case is listed in DIRECT_ONLY with its reason.
MUTANTS = (
    # load
    (L, 'if not st or not period:', 'if not st:', "load-no-period", "load-no-period"),
    (L, 'if not st or not period:', 'if not period:', "load-no-staged", "load-no-file"),
    (L, 'if meta.get("cycle_id") != period["id"]:', 'if False:', "load-cycle", "load-other-cycle"),
    (L, 'if meta.get("cycle_id") != period["id"]:', 'if meta["cycle_id"] != period["id"]:', "load-cycle-get", "load-cycle-missing"),
    (L, 'records = _read_records(meta["filename"], data)', 'records = _read_records(meta.get("filename"), data)', "load-filename-key", "load-no-filename"),
    (L, 'except Exception:  # noqa: BLE001 - it was read once at step 1\n        return None', 'except ValueError:  # noqa\n        return None', "load-except-narrow", "load-no-filename"),
    (L, 'chk = _kti_check(db, me, period, records)', 'chk = _kti_check(db, me, period, None)', "load-check-records", "load-ok"),
    (L, 'cls = _kti_classify(db, period, chk)', 'cls = _kti_classify(db, period, {})', "load-classify-chk", "load-ok"),
    (L, 'q = _kti_quality(db, period, chk, cls)', 'q = _kti_quality(db, period, chk, {})', "load-quality-cls", "load-ok"),
    (L, 'm = _kti_bu_matches(db, period, chk, cls, me)', 'm = _kti_bu_matches(db, period, chk, cls)', "load-matches-me", "load-ok"),
    (L, 'return meta, chk, cls, q, m', 'return meta, chk, cls, m, q', "load-return-order", "load-ok"),
    # fingerprint
    (F, '(r["eid"], r["kpi_name"], r["existing_id"], r["skip"], r["changes"])', '(r["eid"], r["kpi_name"], r["existing_id"], r["skip"])', "fp-changes", "fp-basic"),
    (F, '(r["eid"], r["kpi_name"], r["existing_id"], r["skip"], r["changes"])', '(r["eid"], r["kpi_name"], r["skip"], r["changes"])', "fp-existing", "fp-basic"),
    (F, '(r["eid"], r["kpi_name"], r["existing_id"], r["skip"], r["changes"])', '(r["eid"], r["existing_id"], r["skip"], r["changes"])', "fp-name", "fp-basic"),
    (F, '(r["eid"], r["kpi_name"], r["existing_id"], r["skip"], r["changes"])', '(r["kpi_name"], r["existing_id"], r["skip"], r["changes"])', "fp-eid", "fp-basic"),
    (F, '(r["eid"], r["kpi_name"], r["existing_id"], r["skip"], r["changes"])', '(r["eid"], r["kpi_name"], r["existing_id"], r["changes"])', "fp-skip", "fp-basic"),
    (F, '[(i["key"], i["setup_id"], i["status"], i["why"],', '[(i["key"], i["status"], i["why"],', "fp-setup-id", "fp-basic"),
    (F, '[(i["key"], i["setup_id"], i["status"], i["why"],', '[(i["setup_id"], i["status"], i["why"],', "fp-key", "fp-basic"),
    (F, '[(i["key"], i["setup_id"], i["status"], i["why"],', '[(i["key"], i["setup_id"], i["why"],', "fp-status", "fp-basic"),
    (F, '[(i["key"], i["setup_id"], i["status"], i["why"],', '[(i["key"], i["setup_id"], i["status"],', "fp-why", "fp-basic"),
    (F, '[(o["value"], o["setup_id"], o["co"], o["disabled"]) for o in i.get("options", [])]', '[(o["value"], o["setup_id"], o["co"]) for o in i.get("options", [])]', "fp-disabled", "fp-basic"),
    (F, '[(o["value"], o["setup_id"], o["co"], o["disabled"]) for o in i.get("options", [])]', '[(o["value"], o["co"], o["disabled"]) for o in i.get("options", [])]', "fp-option-setup", "fp-basic"),
    (F, '[(o["value"], o["setup_id"], o["co"], o["disabled"]) for o in i.get("options", [])]', '[(o["value"], o["setup_id"], o["disabled"]) for o in i.get("options", [])]', "fp-option-co", "fp-basic"),
    (F, '[(o["value"], o["setup_id"], o["co"], o["disabled"]) for o in i.get("options", [])]', '[(o["setup_id"], o["co"], o["disabled"]) for o in i.get("options", [])]', "fp-option-value", "fp-basic"),
    (F, 'i.get("options", [])', 'i["options"]', "fp-options-default", "fp-item-no-options"),
    (F, '(m.get("new_groups") or {}).values()', 'm["new_groups"].values()', "fp-groups-default", "fp-no-new-groups-key"),
    (F, '(g["gkey"], g["why"], [(t["id"], t["n"]) for t in g["targets"]])', '(g["why"], [(t["id"], t["n"]) for t in g["targets"]])', "fp-gkey", "fp-basic"),
    (F, '(g["gkey"], g["why"], [(t["id"], t["n"]) for t in g["targets"]])', '(g["gkey"], [(t["id"], t["n"]) for t in g["targets"]])', "fp-group-why", "fp-basic"),
    (F, '(g["gkey"], g["why"], [(t["id"], t["n"]) for t in g["targets"]])', '(g["gkey"], g["why"], [(t["id"],) for t in g["targets"]])', "fp-target-n", "fp-basic"),
    (F, '(g["gkey"], g["why"], [(t["id"], t["n"]) for t in g["targets"]])', '(g["gkey"], g["why"], [(t["n"],) for t in g["targets"]])', "fp-target-id", "fp-basic"),
    # choice and label
    (C, 'if v == "own":', 'if v == "Own":', "choice-own-text", "choice-all"),
    (C, 'return {"kind": "own", "value": "own"}', 'return {"kind": "own", "value": "x"}', "choice-own-value", "choice-all"),
    (C, 'if o["value"] == v and not o["disabled"]', 'if o["value"] == v', "choice-disabled", "choice-all"),
    (C, 'if o["value"] == v and not o["disabled"]', 'if not o["disabled"]', "choice-value", "choice-all"),
    (C, 'it.get("options", [])', 'it["options"]', "choice-options-default", "choice-all"),
    (B, 'if ch is None:\n        return ""', 'if ch is None:\n        return "-"', "label-none", "label-all"),
    (B, 'return "Their own"', 'return "Own"', "label-own", "label-all"),
    (B, 'if ch["kind"] == "own":', 'if ch["kind"] != "own":', "label-own-branch", "label-all"),
    (B, 'return "A new BU KPI for %s" % ch["unit"]', 'return "A new BU KPI for %s" % ch.get("co")', "label-new-unit", "label-all"),
    (B, 'if ch["kind"] == "new":', 'if ch["kind"] != "new":', "label-new-branch", "label-all"),
    (B, 'return "The unit\'s BU KPI" if ch["own_unit"] else "%s\'s BU KPI" % ch["unit"]', 'return "The unit\'s BU KPI" if not ch["own_unit"] else "%s\'s BU KPI" % ch["unit"]', "label-own-unit", "label-all"),
    # plan
    (P, 'if ch is None or ch["kind"] != "new":', 'if ch is None:', "plan-kind", "undecided-own"),
    (P, 'if ch is None or ch["kind"] != "new":', 'if ch["kind"] != "new":', "plan-none", "plan-undecided-line"),
    (P, 'dec = decisions or {}\n    plan = {}', 'dec = decisions\n    plan = {}', "plan-decisions-none", "plan-none-decisions"),
    (P, 'g = (m.get("new_groups") or {}).get(ch["gkey"])', 'g = m["new_groups"].get(ch["gkey"])', "plan-new-groups-none", "plan-new-groups-none"),
    (P, 'if g is None:\n            continue', 'if False:\n            continue', "plan-group-gone", "plan-group-missing"),
    (P, 'pg["holders" if it["unit_co"] == g["co"] else "guests"].append(it)', 'pg["holders" if it["unit_co"] != g["co"] else "guests"].append(it)', "plan-holders", "plan-holder-guest"),
    (P, 'pg["holders" if it["unit_co"] == g["co"] else "guests"].append(it)', 'pg["holders"].append(it)', "plan-guests", "plan-holder-guest"),
    (P, 'pick = dec.get("target|" + pg["gkey"])', 'pick = dec.get("target|" + pg["co"])', "plan-pick-key", "plan-picked-target"),
    (P, 't = by_id.get(pick) or by_id.get(pg["default"])', 't = by_id.get(pg["default"])', "plan-pick", "plan-picked-target"),
    (P, 't = by_id.get(pick) or by_id.get(pg["default"])', 't = by_id.get(pick)', "plan-default", "plan-holder-guest"),
    (P, 'pg["target"], pg["target_id"] = (t["row"], t["id"]) if t else (None, None)', 'pg["target"], pg["target_id"] = (t["row"], t["id"]) if t else (None, 0)', "plan-target-id-none", "plan-tie-unpicked"),
    (P, 'pg["target_text"] = t["scale"] if t else ""', 'pg["target_text"] = t["text"] if t else ""', "plan-target-text", "plan-holder-guest"),
    (P, 'pg["target_text"] = t["scale"] if t else ""', 'pg["target_text"] = t["scale"] if t else None', "plan-target-text-empty", "plan-tie-unpicked"),
    (P, 'key=lambda g: ((g["unit"] or "").lower(), (g["kpi"] or "").lower())', 'key=lambda g: ((g["unit"] or ""), (g["kpi"] or "").lower())', "plan-sort-lower-unit", "plan-sorted"),
    (P, 'key=lambda g: ((g["unit"] or "").lower(), (g["kpi"] or "").lower())', 'key=lambda g: ((g["unit"] or "").lower(), (g["kpi"] or ""))', "plan-sort-lower-kpi", "plan-sorted-kpi"),
    (P, 'key=lambda g: ((g["unit"] or "").lower(), (g["kpi"] or "").lower())', 'key=lambda g: ((g["kpi"] or "").lower(), (g["unit"] or "").lower())', "plan-sort-order", "plan-sort-unit-before-kpi"),
    # undecided
    (U, 'if i["status"] == "decide" and _kti_choice(i, dec.get(i["key"])) is None]', 'if _kti_choice(i, dec.get(i["key"])) is None]', "undecided-status", "undecided-all"),
    (U, 'if i["status"] == "decide" and _kti_choice(i, dec.get(i["key"])) is None]', 'if i["status"] == "decide" and dec.get(i["key"]) is None]', "undecided-open-option", "undecided-all"),
    (U, 'if g["target"] is None]', 'if g["target"] is not None]', "undecided-target", "undecided-all"),
    (U, '"target|" + g["gkey"], "kind": "target"}', '"target|" + g["co"], "kind": "target"}', "undecided-target-key", "undecided-all"),
    (U, 'return left + [', 'return [', "undecided-left", "undecided-all"),
    (U, 'dec = decisions or {}', 'dec = {}', "undecided-decisions", "undecided-all"),
    # routing
    (R, 'if r["skip"]:\n            continue', 'if False:\n            continue', "routing-skip", "routing-mix"),
    (R, 'people = {}\n    for r in chk["valid"]:', 'people = {}\n    for r in chk["valid"]:\n        r = dict(r, subject_id=0)', "routing-subject-key", "routing-mix"),
    (R, '"n": 0, "lm": 0,', '"n": 1, "lm": 0,', "routing-n-start", "routing-mix"),
    (R, 'p["n"] += 1', 'p["n"] += 2', "routing-n", "routing-mix"),
    (R, 'p[r["route"]] += 1', 'p["lm"] += 1', "routing-route", "routing-mix"),
    (R, 'if r["route"] == "matrix" and r["moderator_name"] not in p["mm"]:', 'if r["route"] == "matrix":', "routing-mm-dedupe", "routing-mix"),
    (R, 'if r["route"] == "matrix" and r["moderator_name"] not in p["mm"]:', 'if r["moderator_name"] not in p["mm"]:', "routing-mm-matrix", "routing-mix"),
    (R, 'split = sorted((p for p in people.values() if p["matrix"]), key=lambda p: p["eid"])', 'split = sorted((p for p in people.values() if p["matrix"]), key=lambda p: p["name"])', "routing-sort", "routing-sort-by-eid-not-name"),
    (R, 'split = sorted((p for p in people.values() if p["matrix"]), key=lambda p: p["eid"])', 'split = [p for p in people.values() if p["matrix"]]', "routing-sort-none", "routing-mix"),
    (R, 'split = sorted((p for p in people.values() if p["matrix"])', 'split = sorted((p for p in people.values() if p["lm"])', "routing-split-filter", "routing-mix"),
    (R, 'plain = [p for p in people.values() if not p["matrix"]]', 'plain = [p for p in people.values()]', "routing-plain", "routing-mix"),
    (R, '"split": split[:30]', '"split": split[:29]', "routing-cap", "routing-split-capped"),
    (R, '"split": split[:30]', '"split": split', "routing-cap-none", "routing-split-capped"),
    (R, '"split_n": len(split)', '"split_n": len(split[:30])', "routing-split-n", "routing-split-capped"),
    (R, '"lm_lines": sum(p["lm"] for p in people.values())', '"lm_lines": sum(p["lm"] for p in split)', "routing-lm", "routing-mix"),
    (R, '"matrix_lines": sum(p["matrix"] for p in people.values())', '"matrix_lines": sum(p["matrix"] for p in split[:30])', "routing-matrix", "routing-split-capped"),
    (R, '"none_lines": sum(p["none"] for p in people.values())', '"none_lines": sum(p["none"] for p in split)', "routing-none", "routing-mix"),
    (R, '"chair_lines": sum(p["chair"] for p in people.values())', '"chair_lines": sum(p["chair"] for p in split)', "routing-chair", "routing-mix"),
    # after
    (A, 'cur = cls["current"].get(sid, {})', 'cur = cls["current"].get(str(sid), {})', "after-sid-int", "after-basic"),
    (A, '"weights": {n: (t["weightage"] or 0) for n, t in cur.items()}', '"weights": {n: t["weightage"] for n, t in cur.items()}', "after-weight-none", "after-basic"),
    (A, '"names": set(cur),', '"names": set(),', "after-names", "after-basic"),
    (A, 'p = out.get(sid)\n        if p is None:', 'p = None\n        if p is None:', "after-person-once", "after-basic"),
    (A, 'if r["skip"] == "approved":', 'if r["skip"] == "bu":', "after-approved", "after-skip-notes"),
    (A, 'p["notes"].append("%s left as it is (moderated)" % r["kpi_name"])', 'p["notes"].append("%s left as it is" % r["kpi_name"])', "after-approved-text", "after-skip-notes"),
    (A, 'if r["skip"] == "bu":', 'if r["skip"] == "nr":', "after-bu", "after-skip-notes"),
    (A, 'if r["skip"] == "nr":', 'if r["skip"] == "bu":', "after-nr", "after-skip-notes"),
    (A, 'p["notes"].append("%s left as it is (set as not relevant by their line manager)" % r["kpi_name"])\n            continue', 'p["notes"].append("%s left as it is (set as not relevant by their line manager)" % r["kpi_name"])', "after-nr-continues", "after-skip-notes"),
    (A, 'p["notes"].append("%s left as it is (the unit\'s BU KPI)" % r["kpi_name"])\n            continue', 'p["notes"].append("%s left as it is (the unit\'s BU KPI)" % r["kpi_name"])', "after-bu-continues", "after-skip-notes"),
    (A, 'p["names"].add(r["kpi_name"])', 'pass', "after-names-add", "after-basic"),
    (A, 'p["weights"][r["kpi_name"]] = r["weightage"]\n        p["added"', 'p["weights"][r["kpi_name"]] = p["weights"].get(r["kpi_name"], 0) + r["weightage"]\n        p["added"', "after-weight-replace", "after-basic"),
    (A, 'p["added" if not r["existing_id"] else "updated"] += 1', 'p["added" if r["existing_id"] else "updated"] += 1', "after-added-branch", "after-skip-notes"),
    (A, 'p["added" if not r["existing_id"] else "updated"] += 1', 'p["added" if not r["existing_id"] else "updated"] += 2', "after-added-count", "after-basic"),
    (A, 'if r["route"] == "matrix":\n            p["notes"]', 'if r["route"] != "lm":\n            p["notes"]', "after-matrix", "after-routes-no-note"),
    (A, 'p["notes"].append("%s goes to %s" % (r["kpi_name"], r["moderator_name"]))', 'p["notes"].append("%s goes to %s" % (r["kpi_name"], r["subject_name"]))', "after-matrix-name", "after-matrix-note"),
    (A, 'it = by_item.get("%s|%s" % (r["eid"], r["kpi_name"]))', 'it = by_item.get("%s|%s" % (r["kpi_name"], r["eid"]))', "after-item-key", "after-join-own-unit"),
    (A, 'if it and it["status"] == "decide":', 'if it:', "after-item-status", "after-info-item"),
    (A, 'if it and it["status"] == "decide":', 'if it["status"] == "decide":', "after-item-missing", "after-basic"),
    (A, 'if ch is not None and ch["kind"] == "saved" and ch["own_unit"]:', 'if ch is not None and ch["kind"] == "saved":', "after-own-unit", "after-guest-unit-from-option"),
    (A, 'p["notes"].append("%s joins %s\'s BU KPI" % (r["kpi_name"], it["unit"]))', 'p["notes"].append("%s joins %s\'s BU KPI" % (r["kpi_name"], ch["unit"]))', "after-join-unit", "after-join-unit-spelled"),
    (A, 'if ch["weight"] is not None:', 'if ch["weight"]:', "after-join-weight-zero", "after-join-own-unit-no-weight"),
    (A, 'if ch["weight"] is not None:', 'if True:', "after-join-weight-none", "after-join-own-unit-no-weight"),
    (A, 'p["weights"][r["kpi_name"]] = ch["weight"]', 'p["weights"][r["kpi_name"]] = r["weightage"]', "after-join-weight", "after-join-own-unit"),
    (A, 'elif ch is not None and ch["kind"] == "saved":   # another unit\'s: a guest at the weight the file gave', 'elif ch is not None and ch["kind"] != "new":   # x', "after-guest-branch", "after-own"),
    (A, 'p["notes"].append("%s joins %s\'s BU KPI as a guest" % (r["kpi_name"], ch["unit"]))', 'p["notes"].append("%s joins %s\'s BU KPI as a guest" % (r["kpi_name"], it["unit"]))', "after-guest-unit", "after-guest-unit-from-option"),
    (A, 'elif ch is not None and ch["kind"] == "new":', 'elif ch is not None and ch["kind"] != "own":', "after-new-branch", "after-unknown-option-kind"),
    (A, 'p["notes"].append("%s joins a new BU KPI for %s" % (r["kpi_name"], ch["unit"]))', 'p["notes"].append("%s joins a new BU KPI for %s" % (r["kpi_name"], it["unit"]))', "after-new-unit", "after-new-unit-from-option"),
    (A, 'elif ch is not None and ch["kind"] == "own":', 'elif ch is not None:', "after-own-branch", "after-unknown-option-kind"),
    (A, 'p["notes"].append("%s stays their own line" % r["kpi_name"])', 'p["notes"].append("%s stays" % r["kpi_name"])', "after-own-text", "after-own"),
    (A, 'bits.append("%d added" % p["added"])', 'bits.append("%d added" % p["updated"])', "after-added-text", "after-skip-notes"),
    (A, 'if p["updated"]:', 'if p["added"]:', "after-updated-if", "after-skip-notes"),
    (A, 'bits.append("%d updated" % p["updated"])', 'bits.append("%d updated" % p["added"])', "after-updated-text", "after-name-replaces-weight"),
    (A, 'total = round(sum(p["weights"].values()), 2)', 'total = round(sum(p["weights"].values()), 1)', "after-round", "after-weight-off"),
    (A, 'total = round(sum(p["weights"].values()), 2)', 'total = sum(p["weights"].values())', "after-round-none", "after-weight-off"),
    (A, '"weight_off": abs(total - 100) > 0.005', '"weight_off": abs(total - 100) > 0.05', "after-tolerance", "after-weight-off"),
    (A, '" · ".join([", ".join(bits)] + p["notes"]\n                                                                              if bits else p["notes"])', '" · ".join(p["notes"])', "after-says-bits", "after-basic"),
    (A, '" · ".join([", ".join(bits)] + p["notes"]\n                                                                              if bits else p["notes"])', '" · ".join([", ".join(bits)] + p["notes"])', "after-says-empty-bits", "after-no-counts-notes-only"),
    (A, 'return sorted(res, key=lambda x: x["eid"])', 'return res', "after-sort", "after-sorted-eid"),
    (A, 'return sorted(res, key=lambda x: x["eid"])', 'return sorted(res, key=lambda x: x["name"], reverse=True)', "after-sort-key", "after-weight-off"),
    # view
    (V, 'row_of = {(r["eid"], r["kpi_name"]): r for r in valid}', 'row_of = {(r["eid"], r["kpi_name"]): r for r in appl}', "view-row-of", "view-new-head-line-skipped-row"),
    (V, 'if not got:\n        return None', 'if False:\n        return None', "view-no-file", "view-no-file"),
    (V, 'decisions = meta.get("decisions") or {}', 'decisions = meta.get("decisions")', "view-decisions-none", "view-meta-decisions-none"),
    (V, 'seen_q = not chk["errors"] and meta.get("quality") == q["fingerprint"]', 'seen_q = meta.get("quality") == q["fingerprint"]', "view-errors", "view-errors-block-seen"),
    (V, 'seen_q = not chk["errors"] and meta.get("quality") == q["fingerprint"]', 'seen_q = not chk["errors"]', "view-quality-fp", "view-quality-step"),
    (V, 'seen_c = seen_q and meta.get("changes") == fp and not _kti_undecided(m, decisions)', 'seen_c = meta.get("changes") == fp and not _kti_undecided(m, decisions)', "view-seen-c-needs-q", "view-errors-block-seen"),
    (V, 'seen_c = seen_q and meta.get("changes") == fp and not _kti_undecided(m, decisions)', 'seen_c = seen_q and not _kti_undecided(m, decisions)', "view-changes-fp", "view-changes-fp-moved"),
    (V, 'seen_c = seen_q and meta.get("changes") == fp and not _kti_undecided(m, decisions)', 'seen_c = seen_q and meta.get("changes") == fp', "view-undecided", "view-undecided-blocks-apply"),
    (V, 'if step == "apply" and not seen_c:', 'if step == "apply":', "view-apply-gate", "view-apply-all"),
    (V, 'if step == "changes" and not seen_q:', 'if step == "changes":', "view-changes-gate", "view-changes-step"),
    (V, 'appl = [r for r in valid if not r["skip"]]', 'appl = valid', "view-appl", "view-apply-all"),
    (V, 'by_field[field] = by_field.get(field, 0) + 1', 'by_field[field] = 1', "view-by-field", "view-apply-all"),
    (V, '"from": a, "to": b})', '"from": b, "to": a})', "view-from-to", "view-apply-all"),
    (V, 'key=lambda x: -x[1])', 'key=lambda x: x[1])', "view-by-field-sort", "view-apply-all"),
    (V, '"changes": changes[:12]', '"changes": changes[:11]', "view-changes-cap", "view-changes-capped"),
    (V, '"changes": changes[:12]', '"changes": changes', "view-changes-cap-none", "view-changes-capped"),
    (V, '"n_changes": len(changes)', '"n_changes": len(changes[:12])', "view-n-changes", "view-changes-capped"),
    (V, '"left": [r for r in valid if r["skip"]][:30]', '"left": [r for r in valid if r["skip"]][:29]', "view-left-cap", "view-left-capped"),
    (V, '"left": [r for r in valid if r["skip"]][:30]', '"left": [r for r in valid if r["skip"]]', "view-left-cap-none", "view-left-capped"),
    (V, '"n_left": sum(1 for r in valid if r["skip"])', '"n_left": len([r for r in valid if r["skip"]][:30])', "view-n-left", "view-left-capped"),
    (V, '"add": sum(1 for r in appl if not r["existing_id"])', '"add": sum(1 for r in valid if not r["existing_id"])', "view-add", "view-apply-all"),
    (V, '"update": sum(1 for r in appl if r["existing_id"] and r["changes"])', '"update": sum(1 for r in appl if r["existing_id"])', "view-update", "view-apply-all"),
    (V, '"same": sum(1 for r in appl if r["existing_id"] and not r["changes"])', '"same": sum(1 for r in appl if not r["changes"])', "view-same", "view-apply-all"),
    (V, '"left": sum(1 for r in valid if r["skip"])', '"left": sum(1 for r in appl if r["skip"])', "view-left-count", "view-apply-all"),
    (V, '"skipped": len(chk["not_part"])', '"skipped": len(chk["errors"])', "view-skipped", "view-apply-all"),
    (V, '"people": len({r["subject_id"] for r in appl})', '"people": len(appl)', "view-people", "view-counts"),
    (V, 'sel=(ch["value"] if ch else (it["rec"] or "")), fid="d_" + hashlib.sha1(it["key"].encode()).hexdigest()[:10])', 'sel=(ch["value"] if ch else (it["rec"] or "")), fid="d_" + hashlib.sha1(it["key"].encode()).hexdigest()[:9])', "view-fid-len", "view-apply-all"),
    (V, 'sel=(ch["value"] if ch else (it["rec"] or "")), fid="d_"', 'sel=(ch["value"] if ch else it["rec"]), fid="d_"', "view-sel-empty", "view-groups-all-kinds"),
    (V, 'sel=(ch["value"] if ch else (it["rec"] or ""))', 'sel=(it["rec"] or "")', "view-sel-choice", "view-groups-all-kinds"),
    (V, 'it = dict(it, choice=(ch["value"] if ch else None)', 'it = dict(it, choice=None', "view-choice", "view-apply-all"),
    (V, 'ch_label=_kti_choice_label(it, ch)', 'ch_label=""', "view-label", "view-apply-all"),
    (V, 'g = by_g.get(it["gkey"])\n        if g is None:', 'g = None\n        if g is None:', "view-group-reuse", "view-new-group-same-target"),
    (V, '"kind": it["kind"], "unit": it["target_unit"], "kpi": it["setup_name"],', '"kind": it["kind"], "unit": it["unit"], "kpi": it["setup_name"],', "view-group-unit", "view-groups-all-kinds"),
    (V, '"target": it["unit_target"], "weight_rule": it["weight_rule"], "lines": [],', '"target": it["unit_target"], "weight_rule": "", "lines": [],', "view-group-weight-rule", "view-apply-all"),
    (V, '"target": it["unit_target"],', '"target": "",', "view-group-target", "view-apply-all"),
    (V, '"gid": "g%d" % (len(groups) + 1), "new": None}\n            groups.append(g)\n        g["lines"].append(it)', '"gid": "g%d" % (len(groups) + 1), "new": None}\n            groups.append(g)\n        g["lines"].append(it) if False else None', "view-group-lines", "view-apply-all"),
    (V, 'for gk, ng in (m.get("new_groups") or {}).items():', 'for gk, ng in []:', "view-new-groups", "view-groups-all-kinds"),
    (V, 'g = by_g[gk] = {"gkey": gk, "kind": "new", "unit": ng["unit"], "kpi": ng["kpi"], "target": "", "weight_rule": "", "lines": [],', 'g = by_g[gk] = {"gkey": gk, "kind": "new", "unit": ng["co"], "kpi": ng["kpi"], "target": "", "weight_rule": "", "lines": [],', "view-new-head-unit", "view-new-group-no-line"),
    (V, 'g = by_g[gk] = {"gkey": gk, "kind": "new", "unit": ng["unit"], "kpi": ng["kpi"],', 'g = by_g[gk] = {"gkey": gk, "kind": "own", "unit": ng["unit"], "kpi": ng["kpi"],', "view-new-head-kind", "view-new-group-no-line"),
    (V, 'g = by_g[gk] = {"gkey": gk, "kind": "new", "unit": ng["unit"], "kpi": ng["kpi"],', 'g = by_g[gk] = {"gkey": gk, "kind": "new", "unit": ng["unit"], "kpi": ng["unit"],', "view-new-head-kpi", "view-new-group-no-line"),
    (V, 'picked = (decisions.get("target|" + gk) if (decisions.get("target|" + gk) in {t["id"] for t in ng["targets"]}) else None) or ng["default"]', 'picked = ng["default"]', "view-picked", "view-new-target-picked"),
    (V, 'picked = (decisions.get("target|" + gk) if (decisions.get("target|" + gk) in {t["id"] for t in ng["targets"]}) else None) or ng["default"]', 'picked = decisions.get("target|" + gk) or ng["default"]', "view-picked-valid", "view-new-target-bad-pick"),
    (V, 'picked = (decisions.get("target|" + gk) if (decisions.get("target|" + gk) in {t["id"] for t in ng["targets"]}) else None) or ng["default"]', 'picked = (decisions.get("target|" + gk) if (decisions.get("target|" + gk) in {t["id"] for t in ng["targets"]}) else None)', "view-picked-default", "view-groups-undecided-sel"),
    (V, 'tid="t_" + hashlib.sha1(gk.encode()).hexdigest()[:10]', 'tid="t_" + hashlib.sha1(gk.encode()).hexdigest()[:8]', "view-tid", "view-groups-all-kinds"),
    (V, 'used=gk in plan_by', 'used=True', "view-used", "view-groups-undecided-sel"),
    (V, 'it["same_target"] = picked is not None and _kti_sig_id(_kti_target_sig(row_of[(it["eid"], it["kpi_name"])])) == picked', 'it["same_target"] = _kti_sig_id(_kti_target_sig(row_of[(it["eid"], it["kpi_name"])])) == picked', "view-same-target-none", "view-tie-line-without-row"),
    (V, 'it["same_target"] = picked is not None and _kti_sig_id', 'it["same_target"] = picked is None or _kti_sig_id', "view-same-target-or", "view-new-target-tie"),
    (V, 'groups.sort(key=lambda g: ({"own": 0, "other": 1, "new": 2, "info": 3}[g["kind"]], (g["unit"] or "").lower(), (g["kpi"] or "").lower()))', 'groups.sort(key=lambda g: ({"own": 0, "other": 1, "new": 2, "info": 3}[g["kind"]], (g["unit"] or ""), (g["kpi"] or "").lower()))', "view-sort-unit-lower", "view-groups-sort-case-unit"),
    (V, 'groups.sort(key=lambda g: ({"own": 0, "other": 1, "new": 2, "info": 3}[g["kind"]], (g["unit"] or "").lower(), (g["kpi"] or "").lower()))', 'groups.sort(key=lambda g: ({"own": 0, "other": 1, "new": 2, "info": 3}[g["kind"]], (g["unit"] or "").lower(), (g["kpi"] or "")))', "view-sort-kpi-lower", "view-groups-sort-case-kpi"),
    (V, 'groups.sort(key=lambda g: ({"own": 0, "other": 1, "new": 2, "info": 3}[g["kind"]], (g["unit"] or "").lower(), (g["kpi"] or "").lower()))', 'groups.sort(key=lambda g: ({"own": 0, "other": 2, "new": 1, "info": 3}[g["kind"]], (g["unit"] or "").lower(), (g["kpi"] or "").lower()))', "view-sort-kind", "view-groups-all-kinds"),
    (V, 'groups.sort(key=lambda g: ({"own": 0, "other": 1, "new": 2, "info": 3}[g["kind"]], (g["unit"] or "").lower(), (g["kpi"] or "").lower()))', 'groups.sort(key=lambda g: ({"own": 0, "other": 1, "new": 2, "info": 3}[g["kind"]], (g["kpi"] or "").lower(), (g["unit"] or "").lower()))', "view-sort-order", "view-groups-sort-case"),
    (V, 'for i, g in enumerate(groups, 1):\n        g["gid"] = "g%d" % i', 'for i, g in enumerate(groups, 0):\n        g["gid"] = "g%d" % i', "view-gid-start", "view-apply-all"),
    (V, 'for i, g in enumerate(groups, 1):\n        g["gid"] = "g%d" % i', 'pass', "view-gid-renumber", "view-groups-all-kinds"),
    (V, 'n_decide = sum(1 for i in m["items"] if i["status"] == "decide")', 'n_decide = len(m["items"])', "view-n-decide", "view-groups-all-kinds"),
    (V, 'n_open = [i for i in _kti_undecided(m, decisions) if i.get("kind") != "target"]', 'n_open = _kti_undecided(m, decisions)', "view-n-open", "view-undecided-target-not-line"),
    (V, 'n_done = n_decide - len(n_open)', 'n_done = n_decide', "view-n-done", "view-quality-step"),
    (V, 'for i in m["items"] if i["status"] == "decide") if c_ is not None]', 'for i in m["items"]) if c_ is not None]', "view-chs-status", "view-info-item-decision-not-counted"),
    (V, 'to_bu = sum(1 for c_ in chs if c_["kind"] == "saved" and c_["own_unit"])', 'to_bu = sum(1 for c_ in chs if c_["kind"] == "saved")', "view-to-bu", "view-groups-all-kinds"),
    (V, 'to_x = sum(1 for c_ in chs if c_["kind"] == "saved" and not c_["own_unit"])', 'to_x = sum(1 for c_ in chs if c_["kind"] == "saved")', "view-to-x", "view-apply-all"),
    (V, 'to_new = sum(1 for c_ in chs if c_["kind"] == "new")', 'to_new = sum(1 for c_ in chs if c_["kind"] != "own")', "view-to-new", "view-apply-all"),
    (V, 'n_own = sum(1 for c_ in chs if c_["kind"] == "own")', 'n_own = sum(1 for c_ in chs if c_["kind"] != "new")', "view-n-own", "view-apply-all"),
    (V, 'after = _kti_after(chk, cls, m, decisions) if step == "apply" else []', 'after = _kti_after(chk, cls, m, decisions)', "view-after-step", "view-quality-step"),
    (V, '"after": after[:30]', '"after": after[:29]', "view-after-cap", "view-left-capped"),
    (V, '"after": after[:30]', '"after": after', "view-after-cap-none", "view-left-capped"),
    (V, '"n_after": len(after)', '"n_after": len(after[:30])', "view-n-after", "view-left-capped"),
    (V, '"weights_off": sum(1 for p in after if p["weight_off"])', '"weights_off": sum(1 for p in after[:30] if p["weight_off"])', "view-weights-off", "view-left-capped"),
    (V, '"routing": _kti_routing(chk)', '"routing": {}', "view-routing", "view-apply-all"),
    (V, '"bu": m, "groups": groups,', '"bu": {}, "groups": groups,', "view-bu", "view-apply-all"),
    (V, '"blank_rows": chk["blank_rows"]}', '"blank_rows": 0}', "view-blank", "view-counts"),
    (V, '"token": token, "filename": meta["filename"],', '"token": token, "filename": "",', "view-filename", "view-apply-all"),
    (V, '"plan": plan,', '"plan": [],', "view-plan", "view-groups-all-kinds"),
    (V, 'plan = _kti_new_plan(m, decisions)\n    plan_by = {g["gkey"]: g for g in plan}', 'plan = _kti_new_plan(m, {})\n    plan_by = {g["gkey"]: g for g in plan}', "view-plan-decisions", "view-groups-all-kinds"),
    (V, 'ch = _kti_choice(it, decisions.get(it["key"]))\n        it = dict(', 'ch = _kti_choice(it, decisions.get(it["eid"]))\n        it = dict(', "view-decision-key", "view-apply-all"),
    (V, 'why=ng["why"])', 'why=None)', "view-new-why", "view-new-why-xcycle"),
)
# Mutants only a `direct: true` case kills: on every input the upstream slices can produce they change nothing (so they are pinned only because direct results are replayed exactly).
DIRECT_ONLY = {
    "after-new-branch": "option kinds are saved / new / own and saved is handled first, so `!= own` equals `== new` on every real kind",
    "after-own-branch": "the only kind left after saved and new is own, so `elif ch is not None` equals `== own` on every real kind",
    "view-row-of": "a line is only built from a counted row, which is in `valid`; a line whose file row is a left-as-is row cannot occur",
    "view-same-target-none": "a real line always has its file row; the tie short-circuit only matters for a line with no row, which cannot occur",
}
# (definition, old, new, why it moves nothing): each must leave every result unchanged. Each is proved on a direct call in `test_equivalent_proofs`.
EQUIVALENT = (
    (A, '"lines": len(p["names"])', '"lines": len(p["weights"])', "after-lines-weights"),   # `weights` and `names` start from the same current names and take each file line's name in two adjacent statements: the key sets are always equal
    (A, '"weight_off": abs(total - 100) > 0.005', '"weight_off": abs(total - 100) >= 0.005', "after-tolerance-ge"),   # total is round(x, 2): |total - 100| is 0 or about 0.01 or more, never within float noise of 0.005
    (A, '"weight_off": abs(total - 100) > 0.005', '"weight_off": total != 100', "after-tolerance-exact"),   # same: a 2-place total is exactly 100.0 or about 0.01 away; differs only for NaN, which the check never lets in (finite weights)
    (V, 'if step not in ("quality", "changes", "apply"):', 'if step not in ("changes", "apply"):', "view-step-list"),   # an unknown step becomes "quality", and "quality" stays "quality"
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear13d(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_case_count(self):
        self.assertEqual(len(CASES), 158)

    def test_only_the_intended_cases_raise(self):
        got = {i: e["error"] for i, e in EXPECTED.items() if "error" in e}
        self.assertEqual(got, {
            "label-unknown-kind": "KeyError", "label-own-unit-missing": "KeyError", "choice-option-no-disabled": "KeyError",
            "routing-bad-route": "KeyError", "after-weight-none-file": "TypeError", "view-groups-line-missing-row": "KeyError",
            "view-groups-bad-kind": "KeyError"})

    def test_direct_cases_are_labelled(self):
        for c in CASES:
            if "error" in EXPECTED[c["id"]]:
                self.assertTrue(c.get("direct"), c["id"])

    def test_every_guard_is_falsified(self):
        by_id = {c["id"]: c for c in CASES}
        for name, old, new, guard, case in MUTANTS:
            with self.subTest(name=name, guard=guard):
                self.assertIn(case, by_id, guard)
                got = mod.derive(self.src, DOC, (name, old, new))
                self.assertNotEqual(got[case], EXPECTED[case], "mutant %s not caught by its named case %s" % (guard, case))
                if guard in DIRECT_ONLY:
                    self.assertTrue(by_id[case].get("direct"), guard)
                else:
                    self.assertFalse(by_id[case].get("direct"), "%s: name a non-direct case, or list it in DIRECT_ONLY" % guard)

    def test_direct_only_set_is_exact(self):
        # nothing outside DIRECT_ONLY is caught only by a direct case
        by_id = {c["id"]: c for c in CASES}
        for name, old, new, guard, case in MUTANTS:
            if guard in DIRECT_ONLY:
                got = mod.derive(self.src, DOC, (name, old, new))
                moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                self.assertTrue(moved and all(by_id[i].get("direct") for i in moved), guard)

    def test_equivalent_mutants_move_nothing(self):
        for name, old, new, guard in EQUIVALENT:
            with self.subTest(guard=guard):
                self.assertEqual(mod.derive(self.src, DOC, (name, old, new)), EXPECTED)


if __name__ == "__main__":
    unittest.main()
