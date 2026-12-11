"""Mid-Year slice 13c part 1, the KPI targets import's apply step (`_kti_apply` and the writers it calls): the fixture re-derives
exactly from OneHR's own code, and every guard is falsified by a mutation of that code. The hooks (`_bu_kpi_save_one`, `_bu_kpi_apply`,
`_bu_kpi_add_guest`, `_bu_fill_carry`, `_bu_follow_flush`, `_bu_person_cycle_refusal`, `_redo_bucket`) are shims (13c part 2 ports them).

Run: python3.11 -m unittest scripts/onehr-parity/tests/test_midyear_13c.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_13c as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def setUpModule():
    mod.slice_a.require_python_pin("test_midyear_13c")

A = "_kti_apply"
C = "_kti_choice"
M = "_kti_make_setup"
J = "_kti_bu_join"
G = "_kti_bu_guest"
P = "_kti_new_plan"
V = "_bu_kpi_covers"
U = "_bu_kpi_guests"
# (definition, old, new, guard): each removes or weakens one rule; at least one case result must change.
MUTANTS = (
    # write loop
    (A, 'if r["skip"]:\n            continue', 'if False:\n            continue', "apply-skip"),
    (A, 'if r["existing_id"]:\n            tid', 'if not r["existing_id"]:\n            tid', "apply-existing-branch"),
    (A, 'updated += 1', 'updated += 2', "apply-updated-count"),
    (A, 'created += 1', 'created += 2', "apply-created-count"),
    (A, '"UPDATE pm_kpi_targets SET category=?, description=?, weightage=?, unit=?, "', '"UPDATE pm_kpi_targets SET category=?, description=description, weightage=?, unit=?, "', "apply-update-description"),
    (A, 'threshold=?, target=?, multiple=?, excellence=?, "\n                "business_group=?', 'threshold=?, target=?, multiple=?, excellence=?, "\n                "business_group=business_group', "apply-update-bg"),
    (A, 'r["business_group"], r["company"], r["department"], r["focus"], me["id"], tid))', 'r["business_group"], r["company"], r["department"], r["focus"], 0, tid))', "apply-update-by"),
    (A, '"updated_at=datetime(\'now\'), updated_by=? WHERE id=?"', '"updated_at=updated_at, updated_by=? WHERE id=?"', "apply-update-at"),
    (A, '(period["id"], r["subject_id"], r["kpi_name"]', '(period["id"] + 1, r["subject_id"], r["kpi_name"]', "apply-insert-cycle"),
    (A, 'r["excellence"], r["business_group"], r["company"], r["department"], me["id"], r["focus"])).lastrowid', 'r["excellence"], r["business_group"], r["company"], r["department"], 0, r["focus"])).lastrowid', "apply-insert-created-by"),
    (A, '_redo_collect(db, period, {"id": r["subject_id"]}, {"kind": "kpi", "tid": tid, "name": r["kpi_name"]})', 'pass', "apply-redo-collect"),
    (A, '{"kind": "kpi", "tid": tid, "name": r["kpi_name"]}', '{"kind": "kpi", "tid": tid, "name": r["description"]}', "apply-redo-name"),
    (A, '_pm_set_moderator(db, tid, r["approver_ids"])', 'pass', "apply-moderator"),
    (A, '_pm_set_moderator(db, tid, r["approver_ids"])', '_pm_set_moderator(db, tid, r["approver_ids"]) if not r["existing_id"] else None', "apply-moderator-update"),
    (A, 'tid_of[(r["subject_id"], r["kpi_name"])] = tid', 'tid_of[(1, r["kpi_name"])] = tid', "apply-tid-of-subject"),
    (A, 'tid_of[(r["subject_id"], r["kpi_name"])] = tid', 'tid_of[(r["subject_id"], r["description"])] = tid', "apply-tid-of-name"),
    (A, '_bu_touch(touched, r["subject_id"])', 'pass', "apply-touch"),
    # decisions
    (A, 'if it["status"] != "decide":', 'if it["status"] == "decide":', "apply-status-decide"),
    (A, 'if it["status"] != "decide":\n            continue', 'if False:\n            continue', "apply-status-ignored"),
    (A, 'tid = tid_of.get((it["subject_id"], it["kpi_name"]))\n        ch', 'tid = tid_of.get((it["subject_id"], it["kpi_name"]), 1)\n        ch', "apply-tid-default"),
    (A, 'if not tid or ch is None:\n            continue', 'if ch is None:\n            continue', "apply-no-tid"),
    (A, 'if not tid or ch is None:\n            continue', 'if not tid:\n            continue', "apply-no-choice"),
    (A, '(decisions or {}).get(it["key"])', '(decisions or {}).get(it["eid"])', "apply-decision-key"),
    (A, 'SET bu_keep_own=1 WHERE id=?', 'SET bu_keep_own=0 WHERE id=?', "apply-own-flag"),
    (A, 'kept += 1', 'kept += 2', "apply-kept-count"),
    (A, 'kept += 1\n            continue', 'kept += 1', "apply-own-continues"),
    (A, 'sid = ch["setup_id"]', 'sid = it["setup_id"]', "apply-saved-setup"),
    (A, 'if ch["kind"] == "saved":', 'if ch["kind"] != "saved":', "apply-saved-branch"),
    (A, 'if gk not in new_id:', 'if True:', "apply-new-once"),
    (A, 'if gk not in new_id:', 'if not new_id.get(gk):', "apply-new-retry-none"),
    (A, 'made += 1 if new_id[gk] else 0', 'made += 1', "apply-made-count"),
    (A, 'made += 1 if new_id[gk] else 0', 'made += 2 if new_id[gk] else 0', "apply-made-twice"),
    (A, '_kti_make_setup(db, me, period, plan[gk], touched)', '_kti_make_setup(db, me, period, plan[gk], None)', "apply-make-touched"),
    (A, 'if not sid:\n                fell.append', 'if False:\n                fell.append', "apply-fell-no-setup"),
    (A, 'fell.append((it["eid"], it["kpi_name"], "the new BU KPI for %s could not be set up" % ch["unit"]))', 'fell.append((it["eid"], it["kpi_name"], "the new BU KPI for %s could not be set up" % it["unit_co"]))', "apply-fell-unit"),
    (A, 'fell.append((it["eid"], it["kpi_name"], "the new BU KPI for %s could not be set up" % ch["unit"]))', 'fell.append((it["subject_id"], it["kpi_name"], "the new BU KPI for %s could not be set up" % ch["unit"]))', "apply-fell-eid"),
    (A, 'could not be set up" % ch["unit"]))\n                continue', 'could not be set up" % ch["unit"]))', "apply-fell-continues"),
    (A, 'if it["unit_co"] == ch["co"]:', 'if it["unit_co"] != ch["co"]:', "apply-own-unit"),
    (A, 'if it["unit_co"] == ch["co"]:', 'if True:', "apply-unit-always-join"),
    (A, 'if it["unit_co"] == ch["co"]:', 'if False:', "apply-unit-always-guest"),
    (A, 'if _kti_bu_join(db, me, period, it, tid, sid, touched=touched):', 'if not _kti_bu_join(db, me, period, it, tid, sid, touched=touched):', "apply-join-result"),
    (A, 'if _kti_bu_join(db, me, period, it, tid, sid, touched=touched):\n                joined += 1', '_kti_bu_join(db, me, period, it, tid, sid, touched=touched)\n            joined += 1', "apply-joined-count"),
    (A, 'joined += 1', 'joined += 2', "apply-joined-two"),
    (A, 'if why is None:\n                guests += 1', 'if why is None:\n                guests += 2', "apply-guests-two"),
    (A, 'if why is None:\n                guests += 1\n            else:\n                fell.append', 'guests += 1\n            if why is not None:\n                fell.append', "apply-guest-and-fell"),
    (A, 'fell.append((it["eid"], it["kpi_name"], why))', 'fell.append((it["eid"], it["kpi_name"], "x"))', "apply-fell-why"),
    (A, '_done, _ask, left = _bu_follow_flush(db, me, period["id"], touched, "kpi_import")', '_done, _ask, left = _bu_follow_flush(db, me, period["id"], touched, "x")', "apply-flush-event"),
    (A, '_done, _ask, left = _bu_follow_flush(db, me, period["id"], touched, "kpi_import")', '_done, _ask, left = _bu_follow_flush(db, me, period["id"], {}, "kpi_import")', "apply-flush-touched"),
    (A, '_done, _ask, left = _bu_follow_flush(', '_done, left, _ask = _bu_follow_flush(', "apply-left-position"),
    (A, '_bu_follow_flush(db, me, period["id"], touched, "kpi_import")', '_bu_follow_flush(db, me, 0, touched, "kpi_import")', "apply-flush-cycle"),
    (A, '"records_left": left}', '"records_left": 0}', "apply-records-left"),
    # choice
    (C, 'if v == "own":', 'if v == "x":', "choice-own"),
    (C, 'o["value"] == v and not o["disabled"]', 'o["value"] == v', "choice-disabled"),
    (C, 'o["value"] == v and not o["disabled"]', 'not o["disabled"]', "choice-value"),
    (C, 'it.get("options", [])', '[]', "choice-options"),
    # new plan
    (P, 'dec = decisions or {}', 'dec = {}', "plan-decisions"),
    (P, 'if ch is None or ch["kind"] != "new":', 'if ch is None:', "plan-kind-new"),
    (P, 'if ch is None or ch["kind"] != "new":', 'if ch["kind"] != "new":', "plan-none"),
    (P, 'if g is None:\n            continue', 'if False:\n            continue', "plan-group-missing"),
    (P, '(m.get("new_groups") or {})', '(m.get("new_groups") or {}) or {}', "plan-groups-noop"),
    (P, 'pg["holders" if it["unit_co"] == g["co"] else "guests"].append(it)', 'pg["holders"].append(it)', "plan-all-holders"),
    (P, 'pg["holders" if it["unit_co"] == g["co"] else "guests"].append(it)', 'pg["guests"].append(it)', "plan-all-guests"),
    (P, 'pg["holders" if it["unit_co"] == g["co"] else "guests"].append(it)', 'pg["holders" if it["unit_co"] != g["co"] else "guests"].append(it)', "plan-holders-swapped"),
    (P, 'pick = dec.get("target|" + pg["gkey"])', 'pick = None', "plan-target-pick"),
    (P, 'by_id.get(pick) or by_id.get(pg["default"])', 'by_id.get(pg["default"])', "plan-pick-ignored"),
    (P, 'by_id.get(pick) or by_id.get(pg["default"])', 'by_id.get(pick)', "plan-default-ignored"),
    (P, 'by_id.get(pick) or by_id.get(pg["default"])', 'by_id.get(pg["default"]) or by_id.get(pick)', "plan-default-first"),
    (P, 'pg["target"], pg["target_id"] = (t["row"], t["id"]) if t else (None, None)', 'pg["target"], pg["target_id"] = (t["row"], t["id"]) if t else ({}, None)', "plan-no-target"),
    (P, '((g["unit"] or "").lower(), (g["kpi"] or "").lower())', '((g["unit"] or ""), (g["kpi"] or ""))', "plan-sort-lower"),
    (P, '((g["unit"] or "").lower(), (g["kpi"] or "").lower())', '((g["kpi"] or "").lower(), (g["unit"] or "").lower())', "plan-sort-order"),
    (P, '((g["unit"] or "").lower(), (g["kpi"] or "").lower())', '((g["unit"] or "").lower(),)', "plan-sort-tiebreak"),
    # make setup
    (M, 'if not lib or tr is None or', 'if tr is None or', "make-lib-missing"),
    (M, 'if not lib or tr is None or', 'if not lib or', "make-target-missing"),
    (M, '_bu_add_cycle_refusal(db, me, act, {"cycle_id": act["id"], "carriers": "holders", "weight_mode": "own"})', 'None', "make-cycle-refusal"),
    (M, '"carriers": "holders", "weight_mode": "own"})', '"carriers": "pick", "weight_mode": "own"})', "make-refusal-carriers"),
    (M, '"carriers": "holders", "weight_mode": "own"})', '"carriers": "holders", "weight_mode": "one"})', "make-refusal-weight"),
    (M, 'if db.execute("SELECT 1 FROM pm_bu_kpis WHERE cycle_id=? AND business_group=? AND company=? AND kpi_name=?",', 'if False and db.execute("SELECT 1 FROM pm_bu_kpis WHERE cycle_id=? AND business_group=? AND company=? AND kpi_name=?",', "make-exists"),
    (M, '(act["id"], g["bg"], g["co"], lib["kpi_name"])', '(act["id"] + 1, g["bg"], g["co"], lib["kpi_name"])', "make-exists-cycle"),
    (M, '(act["id"], g["bg"], g["co"], lib["kpi_name"])', '(act["id"], g["bg"], g["bg"], lib["kpi_name"])', "make-exists-co"),
    (M, '(act["id"], g["bg"], g["co"], lib["kpi_name"])', '(act["id"], g["co"], g["co"], lib["kpi_name"])', "make-exists-bg"),
    (M, '(act["id"], g["bg"], g["co"], lib["kpi_name"])', '(act["id"], g["bg"], g["co"], g["kpi"] + "x")', "make-exists-name"),
    (M, 'for i in g["holders"]})', 'for i in g["holders"]}, reverse=True)', "make-eids-sorted"),
    (M, 'ja_eid(db.execute("SELECT employee_id FROM users WHERE id=?", (i["subject_id"],)).fetchone()[0])', 'db.execute("SELECT employee_id FROM users WHERE id=?", (i["subject_id"],)).fetchone()[0]', "make-eids-normalised"),
    (M, 'for i in g["holders"]})', 'for i in g["holders"] + g["guests"]})', "make-eids-guests"),
    (M, '"weight_mode": "own", "weight": None', '"weight_mode": "own", "weight": 0', "make-weight"),
    (M, '"carriers": "holders", "carriers_json": json.dumps({"people": eids})', '"carriers": "holders", "carriers_json": json.dumps({"people": []})', "make-carriers-json"),
    (M, 'kpi_unit_normalise(tr["unit"] or lib["unit"])', 'tr["unit"] or lib["unit"]', "make-unit-normalise"),
    (M, 'kpi_unit_normalise(tr["unit"] or lib["unit"])', 'kpi_unit_normalise(lib["unit"] or tr["unit"])', "make-unit-order"),
    (M, 'kpi_unit_normalise(tr["unit"] or lib["unit"])', 'kpi_unit_normalise(tr["unit"])', "make-unit-fallback"),
    (M, '"category": lib["category"]', '"category": tr["category"]', "make-category"),
    (M, '"method": tr["method"]', '"method": lib["method"]', "make-method"),
    (M, '"kpi_name": lib["kpi_name"]', '"kpi_name": g["kpi"] + "x"', "make-name"),
    (M, '"n": len(g["holders"]) + len(g["guests"])', '"n": len(g["holders"])', "make-n-guests"),
    (M, '"n": len(g["holders"]) + len(g["guests"])', '"n": len(g["guests"])', "make-n-holders"),
    (M, '"pick": not g["bu_here"]', '"pick": g["bu_here"]', "make-pick"),
    (M, '"pick": not g["bu_here"]', '"pick": True', "make-pick-true"),
    (M, 'st = {c: tr[c] for c in _BU_SCALE_COLS}', 'st = {c: tr[c] for c in _BU_SCALE_COLS if c != "excellence"}', "make-scale-cols"),
    (M, 'g["bg"], g["co"], lib, st, [], touched=touched)', 'g["bg"], g["co"], lib, st, [], touched=None)', "make-touched"),
    (M, 'g["bg"], g["co"], lib, st, [], touched=touched)', 'g["bg"], g["bg"], lib, st, [], touched=touched)', "make-save-co"),
    (M, 'except GradehRefusal:\n        return None', 'except GradehRefusal:\n        raise', "make-gradeh"),
    (M, 'return row["id"]', 'return row["id"] + 0 if False else 1', "make-returns-id"),
    (M, 'lib = dict(lib)', 'lib = dict(lib, kpi_name=lib["kpi_name"].upper())', "make-lib-name"),
    # join
    (J, 'setup_id or it["setup_id"]', 'it["setup_id"] or setup_id', "join-setup-priority"),
    (J, 'if not s or not person:\n        return False', 'if not s:\n        return False', "join-person-missing"),
    (J, 'if not s or not person:\n        return False', 'if not person:\n        return False', "join-setup-missing"),
    (J, 'if not _bu_kpi_covers(s, person):', 'if True:', "join-covers-ignored"),
    (J, 'if not _bu_kpi_covers(s, person):', 'if _bu_kpi_covers(s, person):', "join-covers-inverted"),
    (J, 'if s["carriers"] not in ("pick", "holders"):', 'if s["carriers"] not in ("pick",):', "join-carriers-holders"),
    (J, 'if s["carriers"] not in ("pick", "holders"):', 'if s["carriers"] not in ("holders",):', "join-carriers-pick"),
    (J, 'if s["carriers"] not in ("pick", "holders"):\n            return False', 'if False:\n            return False', "join-carriers-any"),
    (J, 'list(data.get("people") or [])', 'list(data.get("people") or [])[:0]', "join-people-kept"),
    (J, 'if e not in ppl:\n            ppl.append(e)', 'ppl.append(e)', "join-people-dedupe"),
    (J, 'e = ja_eid(person["employee_id"])', 'e = person["employee_id"]', "join-eid-normalised"),
    (J, 'data["people"] = ppl', 'data["people"] = [e]', "join-people-set"),
    (J, 'SET carriers_json=?, updated_by=?, updated_at=datetime(\'now\') WHERE id=?', 'SET carriers_json=?, updated_by=updated_by, updated_at=datetime(\'now\') WHERE id=?', "join-updated-by"),
    (J, '(json.dumps(data), me["id"], s["id"])', '(json.dumps(data), 0, s["id"])', "join-updated-by-id"),
    (J, 'SET carriers_json=?, updated_by=?, updated_at=datetime(\'now\') WHERE id=?', 'SET carriers_json=?, updated_by=?, updated_at=updated_at WHERE id=?', "join-updated-at"),
    (J, 's = db.execute("SELECT * FROM pm_bu_kpis WHERE id=?", (s["id"],)).fetchone()\n    db.execute', 'db.execute', "join-reread"),
    (J, 'SET bu_kpi_id=?, bu_keep_own=0 WHERE id=?', 'SET bu_kpi_id=? WHERE id=?', "join-keep-own-reset"),
    (J, '(s["id"], tid))', '(s["id"], 1))', "join-link-tid"),
    (J, '_bu_kpi_apply(db, me, act, s, [person], only=person["id"], touched=touched)', '_bu_kpi_apply(db, me, act, s, [person], only=person["id"], touched=None)', "join-apply-touched"),
    (J, '_bu_kpi_apply(db, me, act, s, [person], only=person["id"], touched=touched)', '_bu_kpi_apply(db, me, act, s, [person], only=0, touched=touched)', "join-apply-only"),
    (J, 'if res.get("held"):', 'if not res.get("held"):', "join-held-inverted"),
    (J, 'if res.get("held"):', 'if False:', "join-held-ignored"),
    (J, 'SET bu_kpi_id=NULL WHERE id=? AND bu_prev_json IS NULL', 'SET bu_kpi_id=NULL WHERE id=?', "join-held-prev"),
    (J, 'SET bu_kpi_id=NULL WHERE id=? AND bu_prev_json IS NULL', 'SET bu_kpi_id=NULL WHERE 0 AND id=?', "join-held-unlink"),
    (J, 'AND bu_prev_json IS NULL", (tid,))\n        return False', 'AND bu_prev_json IS NULL", (tid,))\n        return True', "join-held-result"),
    (J, '_bu_fill_carry(db, me, act, s, [tid])', 'pass', "join-fill-carry"),
    (J, '_bu_fill_carry(db, me, act, s, [tid])\n    return True', '_bu_fill_carry(db, me, act, s, [tid])\n    return False', "join-result-true"),
    # guest
    (G, '"SELECT * FROM pm_bu_kpis WHERE id=?", (setup_id,)', '"SELECT * FROM pm_bu_kpis WHERE id=?", (it["setup_id"],)', "guest-setup-arg"),
    (G, 'if not s or not w:', 'if not w:', "guest-setup-missing"),
    (G, 'if not s or not w:', 'if not s:', "guest-weight-missing"),
    (G, '"its BU KPI is not there any more"', '"its BU KPI is gone"', "guest-words"),
    (G, '{"id": it["subject_id"]}', '{"id": 0}', "guest-person"),
    (G, 'w[0], adopt=tid', '0, adopt=tid', "guest-weight"),
    (G, 'adopt=tid, touched=touched', 'adopt=None, touched=touched', "guest-adopt"),
    (G, 'adopt=tid, touched=touched', 'adopt=tid, touched=None', "guest-touched"),
    (G, 'return why', 'return None', "guest-why"),
    # helpers
    ("_pm_set_moderator", 'db.execute("DELETE FROM pm_kpi_target_approvers WHERE kpi_target_id=?", (kpi_target_id,))', 'pass', "moderator-delete"),
    ("_pm_set_moderator", 'enumerate(approver_ids, start=1)', 'enumerate(approver_ids, start=0)', "moderator-seq-start"),
    ("_pm_set_moderator", 'enumerate(approver_ids, start=1)', 'enumerate(reversed(approver_ids), start=1)', "moderator-order"),
    ("_bu_touch", 'if touched is not None and uid:', 'if touched is not None:', "touch-uid"),
    ("_bu_touch", 'touched[uid] = bool(retarget or touched.get(uid))', 'touched[uid] = True', "touch-true"),
    ("_redo_collect", '_redo_bucket().setdefault(act["id"], {}).setdefault(p["id"], []).append(change)', '_redo_bucket().setdefault(act["id"], {}).setdefault(p["id"], [change])', "redo-append"),
    ("_redo_collect", '.setdefault(p["id"], []).append(change)', '.setdefault(0, []).append(change)', "redo-person"),
    ("_redo_collect", '_redo_bucket().setdefault(act["id"], {})', '_redo_bucket().setdefault(0, {})', "redo-cycle"),
    # covers and guests
    (V, 'if ja_eid(person["employee_id"]) in _bu_kpi_guests(s):\n        return True', 'pass', "covers-guest"),
    (V, 'if (person["business_group"], person["company"]) != (s["business_group"], s["company"]):\n            return False', 'pass', "covers-unit"),
    (V, 'if (person["business_group"], person["company"]) != (s["business_group"], s["company"]):', 'if person["company"] != s["company"]:', "covers-unit-bg"),
    (V, 'if (person["business_group"], person["company"]) != (s["business_group"], s["company"]):', 'if person["business_group"] != s["business_group"]:', "covers-unit-co"),
    (V, 'if mode == "everyone":\n        return True', 'if mode == "everyone":\n        return False', "covers-everyone"),
    (V, '(person["department"] or "").strip() in set(data.get("departments") or [])', '(person["department"] or "") in set(data.get("departments") or [])', "covers-dept-strip"),
    (V, '(person["department"] or "").strip() in set(data.get("departments") or [])', '(person["department"] or "").strip().lower() in set(data.get("departments") or [])', "covers-dept-case"),
    (V, 'g = grade_num(person["job_grade"])\n        return g is not None and', 'g = grade_num(person["job_grade"])\n        return', "covers-grade-none"),
    (V, 'data.get("min") is None or g >= data["min"]', 'data.get("min") is None or g > data["min"]', "covers-grade-min-edge"),
    (V, 'data.get("max") is None or g <= data["max"]', 'data.get("max") is None or g < data["max"]', "covers-grade-max-edge"),
    (V, 'data.get("min") is None or g >= data["min"]', 'False or g >= data["min"]', "covers-grade-min-open"),
    (V, 'data.get("max") is None or g <= data["max"]', 'False or g <= data["max"]', "covers-grade-max-open"),
    (V, 'if mode in ("pick", "holders"):', 'if mode in ("pick",):', "covers-holders"),
    (V, 'if mode in ("pick", "holders"):', 'if mode in ("holders",):', "covers-pick"),
    (V, 'return ja_eid(person["employee_id"]) in set(data.get("people") or [])', 'return person["employee_id"] in set(data.get("people") or [])', "covers-eid-normalised"),
    (V, 'if mode == "departments":', 'if mode in ("departments", "grade"):', "covers-mode-exact"),
    (U, 'e = ja_eid(e)\n        if not e:\n            continue', 'if not e:\n            continue', "guests-eid-normalised"),
    (U, 'if not e:\n            continue', 'pass', "guests-empty-eid"),
    (U, 'except (TypeError, ValueError):\n            w = None', 'except ValueError:\n            w = None', "guests-weight-type"),
    (U, 'if not isinstance(g, dict):\n        return {}', 'pass', "guests-not-map"),
    (U, 'data.get("guests") if isinstance(data, dict) else None', 'data.get("guests")', "guests-data-dict"),
    # Opus review fixes
    (J, 'json.loads(s["carriers_json"] or "{}") or {}', 'json.loads(s["carriers_json"] or "{}")', "join-json-none"),   # a setup of another unit never reaches the unit check's covers read: "[]" / "null" must still yield {} (JS: [] || {} stays [])
    (V, 'set(data.get("departments") or [])', 'set(data.get("departments"))', "covers-departments-none"),
    (V, 'json.loads(s["carriers_json"]) if s["carriers_json"] else {}', 'json.loads(s["carriers_json"]) if s["carriers_json"] is not None else {}', "covers-empty-text"),
    ("ja_eid", 't[:-2] if t.endswith(".0") and t[:-2].isdigit() else t', 't[:-2] if t.endswith(".0") else t', "eid-dot-zero-digits"),
    (P, '(g["unit"] or "").lower(), (g["kpi"] or "").lower()', 'g["unit"].lower(), (g["kpi"] or "").lower()', "plan-sort-unit-none"),
    (P, '(g["unit"] or "").lower(), (g["kpi"] or "").lower()', '(g["unit"] or "").lower(), g["kpi"].lower()', "plan-sort-kpi-none"),
    (C, 'it.get("options", [])', 'it["options"]', "choice-options-key"),
    (P, 'pg["target_text"] = t["scale"] if t else ""', 'pg["target_text"] = ""', "plan-target-text"),
)

# (definition, old, new, why it moves nothing): each must leave every result unchanged.
EQUIVALENT = (
    (A, 'tid_of[(r["subject_id"], r["kpi_name"])] = tid', 'tid_of[(r["subject_id"], r["kpi_name"])] = r["existing_id"] or tid', "apply-tid-of-same"),   # tid IS existing_id on that branch and the new id otherwise
    ("_bu_touch", 'if touched is not None and uid:', 'if uid:', "touch-none"),   # apply, make_setup and the hooks always hand it a dict in this closure; None is the other callers' (13c-ii)
    ("_bu_touch", 'touched[uid] = bool(retarget or touched.get(uid))', 'touched[uid] = bool(retarget)', "touch-keeps-retarget"),   # nothing in this closure passes retarget=True; the shimmed _bu_kpi_apply does (13c-ii)
    (V, 'except (KeyError, IndexError, TypeError):\n        pass', 'except (KeyError, IndexError):\n        pass', "covers-unit-type"),   # both sides are sqlite Rows here: a tuple compare of values never raises TypeError
    (U, 'w = w if w == w and w not in (float("inf"), float("-inf")) else None', 'w = w', "guests-weight-finite"),   # only the keys are read in this closure (covers); the weights are read by _bu_kpi_weight / _bu_kpi_add_guest (13c-ii)
    (U, 'except (ValueError, TypeError):\n        return {}', 'except ValueError:\n        return {}', "guests-json-type"),   # carriers_json is a TEXT column: sqlite hands back str or bytes, json.loads never raises TypeError on those
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear13c(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_case_count(self):
        self.assertEqual(len(CASES), 184)

    def test_direct_cases_are_labelled(self):
        direct = sorted(c["id"] for c in CASES if c.get("direct"))
        self.assertEqual(direct, sorted([
            "choice-missing-co", "choice-no-options-key", "create-duplicate-approver", "create-subject-zero",
            "create-two-approvers", "direct-unknown-approver", "guest-line-gone", "guest-setup-missing",
            "item-missing-unit-co", "join-bad-json-text", "join-covers-guest-weight-nan", "join-covers-guest-weight-string",
            "join-departments-json-null", "join-dept-is-string", "join-dept-is-string-whole", "join-dept-strip-bom-kept",
            "join-dept-strip-python", "join-eid-bom-kept", "join-eid-strip-python", "join-eid-unicode-dot-zero-arabic",
            "join-eid-unicode-dot-zero-devanagari-text", "join-eid-unicode-dot-zero-fullwidth",
            "join-eid-unicode-dot-zero-superscript", "join-everyone-bad-json", "join-everyone-empty-text", "join-grade-arabic",
            "join-grade-circled", "join-grade-float-text", "join-grade-fullwidth", "join-grade-int-float",
            "join-grade-int-float-edge", "join-grade-json-list", "join-grade-letter", "join-grade-min-bool",
            "join-grade-min-string", "join-grade-nan-bound", "join-grade-signed", "join-grade-spaced",
            "join-grade-superscript", "join-guest-bad-json", "join-guest-empty-key", "join-guest-key-normalised",
            "join-guest-weight-list", "join-guests-not-object", "join-null-eid", "join-other-bg-same-company",
            "join-other-unit-eid-listed", "join-people-has-list-entry", "join-people-is-false", "join-people-is-number",
            "join-people-is-object", "join-people-is-string", "join-people-is-string-covers",
            "join-people-is-string-not-covers", "join-person-missing", "join-person-of-other-unit-holders",
            "join-person-of-other-unit-list-json", "join-person-of-other-unit-null-json", "join-rewrite-float-forms",
            "join-rewrite-float-weights-holders", "join-rewrite-float-weights-pick", "join-rewrite-nan-infinity",
            "join-rewrite-numeric-key-not-first", "join-setup-json-list", "join-setup-missing", "new-gkey-missing",
            "new-groups-none", "new-kind-unknown", "new-plan-kpi-none", "new-plan-unit-none", "rollback-bad-method",
            "rollback-null-bg", "rollback-null-weight", "rollback-unique", "tid-key-int-float", "tid-key-int-str",
            "update-keeps-name", "update-missing-id"]))

    def test_only_the_intended_cases_raise(self):
        got = {i: e["error"] for i, e in EXPECTED.items() if "error" in e}
        self.assertEqual(sorted(got), sorted([
            "choice-missing-co", "flush-raises", "item-missing-unit-co", "join-bad-json-text", "join-departments-json-null",
            "join-everyone-bad-json", "join-grade-circled", "join-grade-json-list", "join-grade-min-string",
            "join-grade-superscript", "join-guest-bad-json", "join-people-has-list-entry", "join-people-is-number",
            "new-gkey-missing", "new-groups-none", "new-kind-unknown", "new-setup-raises-other", "rollback-bad-method",
            "rollback-null-bg", "rollback-null-weight", "rollback-unique"]))
        for i in ("rollback-unique", "rollback-null-weight", "rollback-bad-method", "rollback-null-bg"):
            self.assertEqual(got[i], "IntegrityError")

    def test_equivalent_mutants_move_nothing(self):
        for name, old, new, guard in EQUIVALENT:
            with self.subTest(guard=guard):
                self.assertEqual(mod.derive(self.src, DOC, (name, old, new)), EXPECTED)

    def test_every_guard_is_falsified(self):
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard):
                got = mod.derive(self.src, DOC, (name, old, new))
                moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                self.assertTrue(moved, "mutant %s not caught" % guard)


if __name__ == "__main__":
    unittest.main()
