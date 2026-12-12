"""Mid-Year slice 13c-ii part 2 (oracle): OneHR's `_bu_kpi_apply` and the helpers it calls (`_bu_fill_carry`, `_bu_line_locked`, `_bu_line_unit_fill`,
`_bu_line_release`, `_bu_kpi_back_to_moderation`, `_admin_kpi_insert`, `_pm_kpi_moderator`, `_bu_meaning`, `_bu_num`, `setup_released_many`,
`_confirmation_set_aside_ids`) run for real; the fixture re-derives exactly from OneHR's own code and every guard is falsified by a mutation of that
code, and so do `_eid_resolve` / `_eid_resolve_many`, `_bu_kpi_covers`, `_pm_nr_unlock`, `grade_num` and `ja_eid`. The typed hooks (chair state, redo bucket
(`_redo_withhold`: NOT THE REAL RULE), rating refresh, pre-run, ...) are shims, each marked "not the real rule".

Run: python3.11 -m unittest scripts/onehr-parity/tests/test_midyear_13c2b.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_13c2b as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def mod_seed():
    return next(c["seed"] for c in CASES if c["kind"] == "moderator")


def setUpModule():
    mod.slice_a.require_python_pin("test_midyear_13c2b")


AP = "_bu_kpi_apply"
FC = "_bu_fill_carry"
LK = "_bu_line_locked"
UF = "_bu_line_unit_fill"
RL = "_bu_line_release"
BM = "_bu_kpi_back_to_moderation"
AI = "_admin_kpi_insert"
MO = "_pm_kpi_moderator"
ME = "_bu_meaning"
NU = "_bu_num"
RM = "setup_released_many"
SA = "_confirmation_set_aside_ids"
ER = "_eid_resolve"
ERM = "_eid_resolve_many"
BC = "_bu_kpi_covers"
GN = "grade_num"
JE = "ja_eid"
NRU = "_pm_nr_unlock"
# (definition, old, new, guard): each removes or weakens one rule; at least one case result must change.
MUTANTS = (
    # _bu_kpi_apply
    (AP, 'pool = [p for p in people if only is None or p["id"] == only]', 'pool = [p for p in people]', "apply-only-ignored"),
    (AP, 'pool = [p for p in people if only is None or p["id"] == only]', 'pool = [p for p in people if not only or p["id"] == only]', "apply-only-truthy"),
    (AP, 'if locked_ok else {}', 'if True else {}', "apply-released-without-locked-ok"),
    (AP, 'if p["id"] in aside:', 'if False:', "apply-aside-off"),
    (AP, 'if not remove and _bu_kpi_covers(s, p):\n                out["set_aside"] += 1', 'if _bu_kpi_covers(s, p):\n                out["set_aside"] += 1', "apply-aside-counts-removal"),
    (AP, 'if not remove and _bu_kpi_covers(s, p):\n                out["set_aside"] += 1', 'if not remove:\n                out["set_aside"] += 1', "apply-aside-counts-uncovered"),
    (AP, 'if rel_.get(p["id"]):', 'if False:', "apply-released-off"),
    (AP, 'if t or _bu_kpi_covers(s, p):   #', 'if _bu_kpi_covers(s, p):   #', "apply-released-needs-cover"),
    (AP, 'if t or _bu_kpi_covers(s, p):   #', 'if t:   #', "apply-released-needs-line"),
    (AP, 'if t and t.get("bu_keep_own") and t.get("bu_kpi_id") != s["id"]:', 'if t and t.get("bu_keep_own"):', "apply-keep-own-even-linked"),
    (AP, 'if t and t.get("bu_keep_own") and t.get("bu_kpi_id") != s["id"]:', 'if t and t.get("bu_kpi_id") != s["id"]:', "apply-keep-own-unflagged"),
    (AP, 'if late and (not t or t.get("bu_kpi_id") != s["id"] or t.get("weightage") is None):', 'if late and (not t or t.get("weightage") is None):', "apply-late-linked-only"),
    (AP, 'w = (t["weightage"] if late else', 'w = (_bu_kpi_weight(s, p, t) if late else', "apply-late-keeps-weight"),
    (AP, 'None if remove or not _bu_kpi_covers(s, p) else', 'None if not _bu_kpi_covers(s, p) else', "apply-remove-flag"),
    (AP, 'None if remove or not _bu_kpi_covers(s, p) else', 'None if remove else', "apply-covers-gate"),
    (AP, 'if t and t.get("bu_kpi_id") == s["id"]:\n                if _bu_line_locked(db, t["id"]):', 'if t:\n                if _bu_line_locked(db, t["id"]):', "apply-release-only-linked"),
    (AP, 'if _bu_line_locked(db, t["id"]):\n                    out["held"] += 1', 'if False:\n                    out["held"] += 1', "apply-release-locked-off"),
    (AP, 'if locked and not locked_ok:', 'if locked:', "apply-locked-ok-ignored"),
    (AP, 'if locked and not locked_ok:', 'if False:', "apply-locked-held-off"),
    (AP, '!= _bu_meaning(s["method"], s["unit"]))\n                    and not _bu_line_unit_fill(db, t["id"])):', '!= _bu_meaning(s["method"], s["unit"]))):', "apply-unit-fill-exempt-off"),
    (AP, '!= _bu_meaning(s["method"], s["unit"]))\n                    and not _bu_line_unit_fill(db, t["id"])):', '!= _bu_meaning(s["method"], s["unit"]))\n                    or not _bu_line_unit_fill(db, t["id"])):', "apply-unit-fill-or"),
    (AP, 'out["held"] += 1   # the person\'s typed result would no longer mean the same thing: left as it is\n                out["differs"] += 1', 'out["held"] += 1\n                out["differs"] += 0', "apply-differs-count"),
    (AP, 'out["held"] += 1   # the person\'s typed', 'out["held"] += 0   # the person\'s typed', "apply-differs-held"),
    (AP, 't.get("unit"), t.get("focus") or None, t.get("description") or None)', 't.get("unit"), t.get("focus"), t.get("description") or None)', "apply-cur-focus-empty"),
    (AP, 't.get("unit"), t.get("focus") or None, t.get("description") or None)', 't.get("unit"), t.get("focus") or None, t.get("description"))', "apply-cur-description-empty"),
    (AP, 'new = (s["kpi_name"], w, s["method"], s["id"], s["library_id"], s["unit"], None, None)', 'new = (s["kpi_name"], w, s["method"], s["id"], s["library_id"], s["unit"], "", None)', "apply-new-focus"),
    (AP, '(float(v) if isinstance(v, (int, float)) else v) for v in cur)', '(v) for v in cur)', "apply-compare-float-cur"),
    (AP, 'prev = t.get("bu_prev_json") if t.get("bu_kpi_id") is not None else None', 'prev = t.get("bu_prev_json")', "apply-prev-unlinked-keeps"),
    (AP, 'if not prev:\n                    prev = json.dumps({c: t.get(c) for c in _BU_PREV_COLS + (_BU_MID_COLS if mid_on else ())})', 'if not prev:\n                    prev = json.dumps({c: t.get(c) for c in _BU_PREV_COLS})', "apply-prev-mid-cols"),
    (AP, 'if not pd_.get("added") and any(c not in pd_ for c in ("focus", "description")):', 'if any(c not in pd_ for c in ("focus", "description")):', "apply-prev-added-guard"),
    (AP, 'if not pd_.get("added") and any(c not in pd_ for c in ("focus", "description")):', 'if not pd_.get("added") and all(c not in pd_ for c in ("focus", "description")):', "apply-prev-any-all"),
    (AP, 'pd_.setdefault(c, t.get(c))', 'pd_[c] = t.get(c)', "apply-prev-setdefault"),
    (AP, 'prev = json.dumps(pd_)', 'prev = json.dumps(pd_, sort_keys=True)', "apply-prev-key-order"),
    (AP, '"focus=NULL, description=NULL, "', '"focus=focus, description=description, "', "apply-update-keeps-focus"),
    (AP, 'if t.get("bu_kpi_id") != s["id"]:\n                    joined.append(t["id"])', 'joined.append(t["id"])', "apply-joined-already-linked"),
    (AP, 'if t.get("bu_kpi_id") != s["id"]:\n                    joined.append(t["id"])', 'if False:\n                    joined.append(t["id"])', "apply-joined-adopted"),
    (AP, 'if locked:\n                    out["with_results"] += 1', 'if True:\n                    out["with_results"] += 1', "apply-with-results-always"),
    (AP, 'any(\n                        _bu_num(t[c]) != _bu_num(vals[c]) for c in _BU_SCALE_COLS)))', 'any(\n                        t[c] != vals[c] for c in _BU_SCALE_COLS)))', "apply-moved-raw-compare"),
    (AP, 'any(\n                        _bu_num(t[c]) != _bu_num(vals[c]) for c in _BU_SCALE_COLS)))', 'any(\n                        _bu_num(t[c]) != _bu_num(vals[c]) for c in scale)))', "apply-moved-mid-counts"),
    (AP, 'vals["description"] = None\n        mod, _err', 'vals["description"] = s["category"]\n        mod, _err', "apply-new-description"),
    (AP, 'json.dumps({"added": 1})', 'json.dumps({"added": True})', "apply-added-marker-form"),
    (AP, 'if mid_on:   # the Mid-Year half', 'if False:   # the Mid-Year half', "apply-mid-insert-off"),
    (AP, '[s[c] for c in _BU_MID_COLS] + [tid])', '[s[c] for c in _BU_SCALE_COLS] + [tid])', "apply-mid-insert-values"),
    (AP, 'mid_on = scale != _BU_SCALE_COLS', 'mid_on = False', "apply-mid-on"),
    (AP, 'if retarget:\n        _bu_kpi_back_to_moderation(db, me, act, [(p, t) for p, t, moved in retarget if moved]', 'if retarget:\n        _bu_kpi_back_to_moderation(db, me, act, [(p, t) for p, t, moved in retarget]', "apply-retarget-moved-only"),
    (AP, 'out, touched=touched,\n                                   keep=late)', 'out, touched=touched,\n                                   keep=False)', "apply-keep-late"),
    (AP, 'if joined:   #', 'if False:   #', "apply-carry-off"),
    (AP, '_bu_touch(touched, p["id"])   # the line is gone', 'pass   # the line is gone', "apply-touch-release"),
    (AP, '_bu_touch(touched, p["id"])   # a weight alone', 'pass   # a weight alone', "apply-touch-update"),
    (AP, 'out["added"] += 1\n        _bu_touch(touched, p["id"])', 'out["added"] += 1', "apply-touch-add"),
    (AP, 'have.setdefault(r["subject_id"], dict(r))', 'have[r["subject_id"]] = dict(r)', "apply-have-first-wins"),
    (AP, 'ORDER BY (bu_kpi_id IS NULL), id', 'ORDER BY id', "apply-have-linked-first"),
    (AP, 'lower(kpi_name)=lower(?)', 'kpi_name=?', "apply-have-name-case"),
    (AP, '"SELECT * FROM pm_kpi_targets WHERE cycle_id=? AND subject_id IN (%s) AND (bu_kpi_id=? OR "', '"SELECT * FROM pm_kpi_targets WHERE cycle_id=? AND subject_id IN (%s) AND (bu_kpi_id=? AND "', "apply-have-or"),
    (AP, 'lib = {"id": s["library_id"]} if s["library_id"] else None', 'lib = None', "apply-lib"),
    # _bu_fill_carry
    (FC, 'AND COALESCE(r.draft,0)=0 AND t.id NOT IN', 'AND t.id NOT IN', "carry-src-draft"),
    (FC, 'AND r.admin_filled=1 "', '"', "carry-src-admin-filled"),
    (FC, 'ORDER BY r.submitted_at DESC, r.id DESC LIMIT 1', 'ORDER BY r.submitted_at, r.id LIMIT 1', "carry-src-latest"),
    (FC, 'ORDER BY r.submitted_at DESC, r.id DESC LIMIT 1', 'ORDER BY r.submitted_at DESC, r.id LIMIT 1', "carry-src-tie-id"),
    (FC, 't.id NOT IN (%s) ORDER', 't.id IN (%s) ORDER', "carry-src-excludes-joined"),
    (FC, 'if not t or _bu_line_locked(db, tid):', 'if not t:', "carry-locked-off"),
    (FC, 'if not t or _bu_line_locked(db, tid):', 'if _bu_line_locked(db, tid):', "carry-missing-line"),
    (FC, '"SELECT id, subject_id FROM pm_kpi_targets WHERE id=? AND cycle_id=? AND bu_kpi_id=?"', '"SELECT id, subject_id FROM pm_kpi_targets WHERE id=? AND cycle_id=?"', "carry-line-linked"),
    (FC, '"VALUES (?,?,?,?,?,1,0)",', '"VALUES (?,?,?,?,?,0,0)",', "carry-insert-admin-filled"),
    (FC, '(tid, src["actual_value"], src["note"], src["submitted_by"], src["submitted_at"]))', '(tid, src["actual_value"], src["note"], me["id"], src["submitted_at"]))', "carry-insert-by"),
    (FC, 'target_user_id=t["subject_id"], commit=False)', 'target_user_id=me["id"], commit=False)', "carry-log-target"),
    (FC, 'if sids:\n        _prerun_on_event', 'if False:\n        _prerun_on_event', "carry-prerun"),
    (FC, 'if not src:\n        return 0', 'if not src:\n        return n if False else 1', "carry-no-src"),
    (FC, 'tids = [int(x) for x in tids if x]', 'tids = [int(x) for x in tids]', "carry-falsy-tid"),
    # small helpers
    (LK, 'UNION SELECT 1 FROM pm_kpi_results', 'UNION SELECT 1 FROM pm_kpi_results WHERE 0 AND kpi_target_id=?', "locked-results"),
    (UF, 'and bool(r[0]["admin_filled"])', 'and True', "unitfill-admin"),
    (UF, 'and not r[0]["draft"]', 'and True', "unitfill-draft"),
    (UF, 'and not db.execute("SELECT 1 FROM pm_kpi_approvals', 'and db.execute("SELECT 1 FROM pm_kpi_approvals', "unitfill-moderation"),
    (ME, '(method or "").strip().lower()', '(method or "").strip()', "meaning-lower"),
    (ME, '(method or "").strip().lower()', '(method or "").lower()', "meaning-strip"),
    (ME, 'kpi_unit_normalise(unit) or ""', 'unit or ""', "meaning-normalise"),
    (NU, 'return None if v is None else float(v)', 'return v', "num-float"),
    (NU, 'except (TypeError, ValueError):\n        return v', 'except (TypeError, ValueError):\n        return None', "num-fallback"),
    (RL, 'if prev.get("added"):', 'if False:', "release-added"),
    (RL, 'prev = json.loads(t.get("bu_prev_json") or "{}") or {}', 'prev = json.loads(t.get("bu_prev_json") or "{}")', "release-null-prev"),
    (RL, 'back = [c for c in _BU_PREV_COLS + _BU_MID_COLS if c in prev]', 'back = [c for c in _BU_PREV_COLS if c in prev]', "release-mid-cols"),
    (RL, 'back = [c for c in _BU_PREV_COLS + _BU_MID_COLS if c in prev]', 'back = [c for c in _BU_PREV_COLS + _BU_MID_COLS]', "release-all-cols"),
    (RL, 'bu_kpi_id=NULL, bu_prev_json=NULL,', 'bu_kpi_id=NULL,', "release-prev-cleared"),
    (RL, 'DELETE FROM pm_kpi_targets WHERE id=?', 'DELETE FROM pm_kpi_targets WHERE id=? AND 0', "release-delete"),
    (RM, 'if not cycle_id:\n        return out', 'if False:\n        return out', "released-falsy-cycle"),
    (RM, 'for k in range(0, len(ids), 400):', 'for k in range(0, len(ids), 800):', "released-batch"),
    (RM, 'kind IN (?, \'talent\')', 'kind IN (?)', "released-talent"),
    (RM, 'SELECT sid, MIN(t)', 'SELECT sid, MAX(t)', "released-min"),
    (RM, 'if r[1]:\n                out[r[0]] = r[1]', 'out[r[0]] = r[1]', "released-empty-time"),
    (RM, 'ids = list(dict.fromkeys(int(x) for x in subject_ids if x))', 'ids = list(dict.fromkeys(int(x) for x in subject_ids))', "released-falsy-id"),
    (SA, 'for i in range(0, len(ids), 900):', 'for i in range(0, len(ids), 3000):', "aside-batch"),
    (SA, "a.source='confirmations'", "1", "aside-source"),
    (SA, 'AND EXISTS (SELECT 1 FROM pm_kpi_targets t WHERE t.cycle_id=a.cycle_id AND t.subject_id=a.subject_id AND t.rating_line=1)', '', "aside-rating-line"),
    (SA, 'WHERE a.cycle_id=?', 'WHERE 1', "aside-cycle"),
    # _bu_kpi_back_to_moderation
    (BM, 'if not sids:\n        return', 'if False:\n        return', "bm-empty"),
    (BM, 'if keep:\n            moved = {}\n            out["kept_moderated"] += len(mine)\n            mine = []', 'if False:\n            moved = {}\n            out["kept_moderated"] += len(mine)\n            mine = []', "bm-keep"),
    (BM, 'out["kept_moderated"] += len(mine)', 'out["kept_moderated"] += len(lines)', "bm-keep-count"),
    (BM, 'out["remoderated"] += len(mine)', 'out["remoderated"] += len(lines)', "bm-remod-count"),
    (BM, 'moved = _reopen_pm_seed(db, [t["id"] for t in mine]) if mine else {}', 'moved = {}', "bm-no-reopen"),
    (BM, 'mine = [t for t in lines if t["id"] in had]', 'mine = lines', "bm-mine-all"),
    (BM, 'sorted(moved))', 'sorted(moved, reverse=True))', "bm-moved-order"),
    (BM, 'if touched is not None:\n        for sid in sids:\n            _bu_touch(touched, sid, True)', 'if False:\n        pass', "bm-touch"),
    (BM, '_bu_touch(touched, sid, True)', '_bu_touch(touched, sid, False)', "bm-touch-retarget"),
    (BM, '[t["kpi_name"] for t in lines], [t["kpi_name"] for t in mine]', '[t["kpi_name"] for t in mine], [t["kpi_name"] for t in lines]', "bm-notice-args"),
    (BM, 'sids = sorted({p["id"] for p, _t in changed})', 'sids = sorted({p["id"] for p, _t in changed}, reverse=True)', "bm-person-order"),
    # _admin_kpi_insert
    (AI, '[act["id"], p["id"], name] + [vals[c] for c in cols]', '[act["id"], p["id"], name] + [vals[c] for c in cols[::-1]]', "ai-col-order"),
    (AI, 'lib["id"] if lib else None, me["id"], bu_kpi_id,', 'None, me["id"], bu_kpi_id,', "ai-library"),
    (AI, 'vals.get("focus")])', 'None])', "ai-focus"),
    (AI, '_pm_set_moderator(db, tid, mod["approver_ids"])', 'pass', "ai-moderator"),
    (AI, 'if redo:\n        _redo_collect', 'if False:\n        _redo_collect', "ai-redo"),
    (AI, 'if not notify and _redo_withhold(db, act, p, me["id"]):', 'if _redo_withhold(db, act, p, me["id"]):', "ai-withhold-needs-notify-off"),
    (AI, 'how += REDO_NOT_EMAILED', 'pass', "ai-how"),
    (AI, 'if log:\n        _leader_log', 'if False:\n        _leader_log', "ai-log"),
    (AI, '" from the library" if lib else ""', '""', "ai-log-library"),
    (AI, '"%s: \'%s\' added (%g%%)%s', '"%s: \'%s\' added (%s%%)%s', "ai-weight-format"),
    (AI, '_person_route_word(db, p, mod), how)', '_person_route_word(db, p, mod), "")', "ai-log-how"),
    # _pm_kpi_moderator
    (MO, 'if mm is not None and mm["role"] == "admin":\n            mm = None', 'if False:\n            mm = None', "mod-admin"),
    (MO, 'if not mm or mm["left_at"]:', 'if not mm:', "mod-left"),
    (MO, 'if mm["id"] == subject["id"]:', 'if False:', "mod-self"),
    (MO, 'lm_ = mm["id"] == subject["manager_id"]', 'lm_ = False', "mod-lm-flag"),
    (MO, 'if (lm_ and _pm_chair_unmoderated(db, subject["id"], mm["id"])) or (\n                not lm_ and _pm_chair_delegate_barred(db, subject["manager_id"], mm["id"])):', 'if (lm_ and _pm_chair_unmoderated(db, subject["id"], mm["id"])):', "mod-delegate-barred"),
    (MO, 'if (lm_ and _pm_chair_unmoderated(db, subject["id"], mm["id"])) or (', 'if (_pm_chair_unmoderated(db, subject["id"], mm["id"])) or (', "mod-chair-lm-only"),
    (MO, '"moderator_name": mm["full_name"]}, None', '"moderator_name": None}, None', "mod-name"),
    (MO, 'if subject["manager_id"]:\n        if _pm_chair_unmoderated', 'if True:\n        if _pm_chair_unmoderated', "mod-no-manager"),
    (MO, 'if mm_eid:\n', 'if mm_eid and False:\n', "mod-matrix-off"),
    # real _eid_resolve / _eid_resolve_many
    (ER, 'eid = (eid or "").strip()', 'eid = (eid or "")', "eid-resolve-trim"),
    (ERM, 'WHERE l.removed_at IS NULL AND l.employee_id', 'WHERE l.employee_id', "eid-link-removed"),
    # _bu_kpi_covers
    (BC, 'if ja_eid(person["employee_id"]) in _bu_kpi_guests(s):\n        return True', 'if False:\n        return True', "covers-guest"),
    (BC, 'if (person["business_group"], person["company"]) != (s["business_group"], s["company"]):', 'if person["company"] != s["company"]:', "covers-unit-bg"),
    (BC, 'if (person["business_group"], person["company"]) != (s["business_group"], s["company"]):', 'if False:', "covers-unit"),
    (BC, '(person["department"] or "").strip() in set(data.get("departments") or [])', '(person["department"] or "") in set(data.get("departments") or [])', "covers-dept-strip"),
    (BC, '(person["department"] or "").strip() in set(data.get("departments") or [])', '(person["department"] or "").strip().lower() in set(d.lower() for d in (data.get("departments") or []))', "covers-dept-case"),
    (BC, 'return g is not None and (data.get("min")', 'return (data.get("min")', "covers-grade-none"),
    (BC, 'data.get("min") is None or g >= data["min"]', 'data.get("min") is None or g > data["min"]', "covers-grade-min"),
    (BC, 'data.get("max") is None or g <= data["max"]', 'data.get("max") is None or g < data["max"]', "covers-grade-max"),
    (BC, 'data.get("min") is None or g >= data["min"]', 'g >= data["min"]', "covers-grade-open-min"),
    (BC, 'data.get("max") is None or g <= data["max"]', 'g <= data["max"]', "covers-grade-open-max"),
    (BC, 'return ja_eid(person["employee_id"]) in set(data.get("people") or [])', 'return person["employee_id"] in set(data.get("people") or [])', "covers-pick-raw"),
    (BC, 'return ja_eid(person["employee_id"]) in set(data.get("people") or [])', 'return ja_eid(person["employee_id"]) in set(ja_eid(x) for x in (data.get("people") or []))', "covers-pick-list-normalised"),
    (BC, 'if mode in ("pick", "holders"):', 'if mode == "pick":', "covers-holders"),
    (JE, 'return t[:-2] if t.endswith(".0") and t[:-2].isdigit() else t', 'return t', "ja-eid-dot-zero"),
    (JE, 'return t[:-2] if t.endswith(".0") and t[:-2].isdigit() else t', 'return t[:-2] if t.endswith(".0") else t', "ja-eid-dot-zero-digits"),
    (JE, '.strip().upper()', '.strip()', "ja-eid-upper"),
    (JE, '.strip().upper()', '.upper()', "ja-eid-strip"),
    # _pm_nr_unlock
    (NRU, 'AND undone_at IS NULL "', '"', "nr-undone"),
    (NRU, '"AND locked_at IS NOT NULL"', '""', "nr-locked-only"),
    (NRU, 'AND subject_id=? AND undone_at', 'AND undone_at', "nr-subject"),
    # adopt by name
    (AP, '"lower(kpi_name)=lower(?)) ORDER BY', '"kpi_name=?) ORDER BY', "apply-adopt-lower"),
)

# (definition, old, new, why it moves nothing): each must leave every result unchanged AND hold on a direct call.
EQUIVALENT = (
    (AP, 'if not pool:\n        return out', 'if False:\n        return out', "apply-empty-pool"),
    (AP, 'if late and (not t or t.get("bu_kpi_id") != s["id"] or t.get("weightage") is None):', 'if late and (not t or t.get("bu_kpi_id") != s["id"]):', "apply-late-null-weight"),
    (AP, 'mod or {"approver_ids": []}', 'mod', "apply-no-moderator-default"),
    (UF, 'len(r) == 1 and', 'len(r) >= 1 and', "unitfill-one-row"),
)

# (definition, old, new, why it moves nothing in this closure, a direct call where it does): see test_closure_only_claims_differ_on_a_direct_call.
CLOSURE_ONLY = ()


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear13c2b(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_no_bare_non_finite_numbers_in_the_files(self):
        """Node's JSON.parse rejects NaN / Infinity: both files are strict JSON and carry the tagged {"$float": ...} form."""
        def boom(c):
            raise AssertionError("bare " + c)
        for path in (mod.CASES_PATH, mod.FIXTURE_PATH):
            text = open(path).read()
            json.loads(text, parse_constant=boom)
        text = open(mod.FIXTURE_PATH).read()
        for tag in ("NaN", "Infinity", "-Infinity", "-0"):
            self.assertIn('"$float": "%s"' % tag, text)

    def test_case_count(self):
        self.assertEqual(len(CASES), 253)

    def test_must_have_cases_exist(self):
        ids = {c["id"] for c in CASES}
        for want in ("ap-rollback-null-business-group-guest", "ai-bad-approver-fk-rolls-back", "ap-plain-digit-and-case-eids", "ap-update-float-tie",
                     "ai-weight-round-half-even-tie", "ap-departments-strip-and-case-exact", "ap-same-name-case-sensitive-order", "rm-801-ids-three-batches"):
            self.assertIn(want, ids)

    def test_direct_cases_are_labelled(self):
        direct = sorted(c["id"] for c in CASES if c.get("direct"))
        self.assertEqual(direct, ["ai-missing-val-key-rolls-back", "ap-int-beyond-float-library-id-direct", "ap-int-beyond-float-multiple-direct", "ap-only-zero-direct", "ap-rollback-bad-carriers-json-midway", "bm-drafts-already-there", "fc-line-id-zero-direct", "fc-missing-line-direct", "fc-tid-of-another-cycle-direct", "fc-tid-of-another-setup-direct", "mo-lm-chair-manages-themself", "mo-lm-chair-raises", "mo-lm-chair-raises-other-error-propagates", "rm-cycle-zero-direct"])

    def test_only_the_intended_cases_raise(self):
        got = {i: e["error"] for i, e in EXPECTED.items() if "error" in e}
        self.assertEqual(got, {"ap-rollback-null-business-group-guest": "IntegrityError", "ap-rollback-null-business-group-guest-first": "IntegrityError",
                               "ai-bad-approver-fk-rolls-back": "IntegrityError", "ai-missing-val-key-rolls-back": "KeyError",
                               "ap-rollback-bad-carriers-json-midway": "JSONDecodeError", "mo-lm-chair-raises-other-error-propagates": "ValueError"})

    def test_rollbacks_leave_nothing_behind(self):
        for i in ("ap-rollback-null-business-group-guest", "ap-rollback-null-business-group-guest-first", "ai-bad-approver-fk-rolls-back"):
            e = EXPECTED[i]
            self.assertEqual((e["db"]["targets"], e["db"]["approvers"]), ([], []), i)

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

    def test_equivalent_claims_hold_on_direct_calls(self):
        """Each EQUIVALENT claim, proven on a direct call (foreign keys off) as well as through the cases."""
        applies = [c for c in CASES if c["kind"] == "apply"]
        for name, old, new, guard in EQUIVALENT:
            with self.subTest(guard=guard):
                mut = (name, old, new)
                if guard == "apply-empty-pool":   # `IN ()` is valid SQL and every later step loops over nothing
                    for c in applies:
                        for extra in ({"people": []}, {"only": 999}, {"people": [], "only": 11}):
                            d = dict(c, direct=True, **extra)
                            self.assertEqual(mod.run(self.src, d, None), mod.run(self.src, d, mut), (c["id"], extra))
                if guard == "apply-late-null-weight":   # weightage is NOT NULL, so the state the guard names cannot exist
                    seed = next(c["seed"] for c in applies if c["seed"]["targets"])
                    bad = json.loads(json.dumps(seed))
                    bad["targets"][0]["weightage"] = None
                    for direct in (False, True):
                        self.assertEqual(self._try(mod.build, bad, direct), ("raised", "IntegrityError"))
                    for c in applies:
                        if c.get("late"):
                            d = dict(c, direct=True)
                            self.assertEqual(mod.run(self.src, d, None), mod.run(self.src, d, mut), c["id"])
                if guard == "unitfill-one-row":   # pm_kpi_results.kpi_target_id is UNIQUE: a line has at most one result row
                    seed = next(c["seed"] for c in CASES if c["seed"].get("results"))
                    bad = json.loads(json.dumps(seed))
                    bad["results"].append(dict(bad["results"][0], id=99))
                    for direct in (False, True):
                        self.assertEqual(self._try(mod.build, bad, direct), ("raised", "IntegrityError"))
                    for c in CASES:
                        if c["kind"] in ("unit_fill", "apply"):
                            d = dict(c, direct=True)
                            self.assertEqual(mod.run(self.src, d, None), mod.run(self.src, d, mut), c["id"])
                if guard == "apply-no-moderator-default":   # _pm_kpi_moderator returns (None, why) only when mm_eid is truthy; apply passes ""
                    for subject in (3, 11, 12):
                        for ch in (None, {"on": True, "chair": 2, "moderate": False, "delegate": 3, "raises": False},
                                   {"on": True, "chair": 2, "moderate": True, "delegate": 3, "raises": False}):
                            for mm in ("", None):
                                c = {"id": "x", "kind": "moderator", "seed": mod_seed(), "subject": subject, "mm_eid": mm, "name": "K",
                                     "direct": True}
                                if ch:
                                    c["world"] = {"chair": ch}
                                r = mod.run(self.src, c, None)
                                self.assertIsInstance(r["result"][0], dict, (subject, ch, mm))
                    for c in applies:
                        d = dict(c, direct=True)
                        self.assertEqual(mod.run(self.src, d, None), mod.run(self.src, d, mut), c["id"])

    @staticmethod
    def _try(fn, *args):
        try:
            return ("ok", fn(*args))
        except Exception as e:   # noqa: BLE001 -- the error kind is part of the answer
            return ("raised", type(e).__name__)


if __name__ == "__main__":
    unittest.main()
