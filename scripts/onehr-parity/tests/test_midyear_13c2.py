"""Mid-Year slice 13c-ii part 1, the BU KPI writers the KPI targets import's apply step calls (`_bu_kpi_save_one`, `_bu_kpi_add_guest`,
`_bu_kpi_pool`, `_bu_kpi_weight`, `_bu_add_weight`, `_bu_kpi_guests`, `_bu_kpi_unit_row`, `_bu_apply_trail`, `_bu_follow_flush`, `_bu_touch`,
`cycle_flow27` and the small helpers): the fixture re-derives exactly from OneHR's own code, and every guard is falsified by a mutation of
that code. The hooks (`_bu_kpi_apply`, `gradeh_bu_refresh`, `_bu_guest_refusal`, `_kpe_records_follow`, `_super_remark_now`,
`display_company`, `participant_sql`, `_req_cache`) are shims (13c-ii part 2 ports `_bu_kpi_apply`).

Run: python3.11 -m unittest scripts/onehr-parity/tests/test_midyear_13c2.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_13c2 as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def setUpModule():
    mod.slice_a.require_python_pin("test_midyear_13c2")


S1 = "_bu_kpi_save_one"
AG = "_bu_kpi_add_guest"
PL = "_bu_kpi_pool"
W = "_bu_kpi_weight"
AW = "_bu_add_weight"
GU = "_bu_kpi_guests"
UR = "_bu_kpi_unit_row"
TR = "_bu_apply_trail"
FL = "_bu_follow_flush"
TC = "_bu_touch"
F27 = "cycle_flow27"
BD = "_bu_band_of"
LL = "_leader_log"
SR = "_with_super_remark"
GN = "grade_num"
EI = "ja_eid"
# (definition, old, new, guard): each removes or weakens one rule; at least one case result must change.
MUTANTS = (
    (F27, 'if not cycle:\n        return False', 'if cycle is None:\n        return False', "flow27-falsy"),
    (PL, 'if not guests:\n        return out', 'if not guests:\n        return people', "pool-no-guests-copy"),
    # the three 13c part 1 EQUIVALENT claims, now reachable
    (TC, 'if touched is not None and uid:', 'if uid:', "touch-none"),
    (TC, 'touched[uid] = bool(retarget or touched.get(uid))', 'touched[uid] = bool(retarget)', "touch-keeps-retarget"),
    (GU, 'w = w if w == w and w not in (float("inf"), float("-inf")) else None', 'w = w', "guests-weight-finite"),
    # _bu_touch
    (TC, 'if touched is not None and uid:', 'if touched is not None:', "touch-uid-falsy"),
    (TC, 'touched[uid] = bool(retarget or touched.get(uid))', 'touched[uid] = bool(retarget or touched.get(uid)) and False', "touch-never-true"),
    (TC, 'touched[uid] = bool(retarget or touched.get(uid))', 'touched[uid] = True', "touch-always-true"),
    # _bu_kpi_guests
    (GU, 'w = w if w == w and w not in (float("inf"), float("-inf")) else None', 'w = w if w not in (float("inf"), float("-inf")) else None', "guests-nan"),
    (GU, 'w = w if w == w and w not in (float("inf"), float("-inf")) else None', 'w = w if w == w and w != float("inf") else None', "guests-neg-inf"),
    (GU, 'w = w if w == w and w not in (float("inf"), float("-inf")) else None', 'w = w if w == w and w != float("-inf") else None', "guests-pos-inf"),
    (GU, 'e = ja_eid(e)', 'e = str(e)', "guests-key-normalised"),
    (GU, 'if not e:\n            continue', 'if False:\n            continue', "guests-blank-key"),
    (GU, 'except (TypeError, ValueError):\n            w = None', 'except ValueError:\n            w = None', "guests-weight-type"),
    (GU, 'w = None\n        out[e] = w', 'w = 0.0\n        out[e] = w', "guests-bad-weight-none"),
    (GU, 'if not isinstance(g, dict):\n        return {}', 'if not g:\n        return {}', "guests-not-a-map"),
    (GU, 'g = data.get("guests") if isinstance(data, dict) else None', 'g = data.get("guests")', "guests-data-not-dict"),
    (GU, 'except (ValueError, TypeError):\n        return {}', 'except ValueError:\n        return {}', "guests-json-type"),
    # _bu_kpi_pool
    (PL, 'range(0, len(ids), 900)', 'range(0, len(ids), 901)', "pool-chunk-901"),
    (PL, 'range(0, len(ids), 900)', 'range(0, len(ids), 899)', "pool-chunk-899"),
    (PL, 'part = ids[i:i + 900]', 'part = ids[i:i + 899]', "pool-part-899"),
    (PL, 'part = ids[i:i + 900]', 'part = ids[i:i + 901]', "pool-part-901"),
    (PL, 'ids = sorted(guests)', 'ids = list(guests)', "pool-ids-sorted"),
    (PL, 'ids = sorted(guests)', 'ids = sorted(guests, reverse=True)', "pool-ids-reverse"),
    (PL, ' ORDER BY full_name', ' ORDER BY id', "pool-order-name"),
    (PL, ' ORDER BY full_name', '', "pool-order-none"),
    (PL, ' ORDER BY full_name', ' ORDER BY full_name DESC', "pool-order-desc"),
    (PL, 'if r["id"] not in have and ja_eid(r["employee_id"]) in guests:', 'if ja_eid(r["employee_id"]) in guests:', "pool-dedup-unit-first"),
    (PL, 'WHERE business_group=? AND role!=\'admin\'', 'WHERE 1=1 AND role!=\'admin\'', "pool-same-group"),
    (PL, "AND role!='admin' AND", "AND", "pool-not-admin"),
    (PL, 'COALESCE(is_demo,0)=0 AND', '', "pool-not-demo"),
    (PL, 'UPPER(TRIM(employee_id)) IN', 'UPPER(employee_id) IN', "pool-trim"),
    (PL, 'UPPER(TRIM(employee_id)) IN', 'TRIM(employee_id) IN', "pool-upper"),
    (PL, "+ participant_sql(module='pm') +", '+ "1=1" +', "pool-takes-part"),
    # _bu_kpi_weight
    (W, 'if line and line["weightage"] is not None:\n            return line["weightage"]', 'if line:\n            return line["weightage"]', "wt-guest-line-none"),
    (W, 'return guests[ja_eid(person["employee_id"])]', 'return None', "wt-guest-given-weight"),
    (W, 'if guests and ja_eid(person["employee_id"]) in guests:', 'if guests and person["employee_id"] in guests:', "wt-guest-eid-normalised"),
    (W, 'if s["weight_mode"] == "own":\n        if line:\n            return line["weightage"]', 'if s["weight_mode"] == "own":\n        if False:\n            return line["weightage"]', "wt-own-line"),
    (W, 'return added.get(ja_eid(person["employee_id"]))', 'return added.get(person["employee_id"])', "wt-added-eid-normalised"),
    (W, 'return added.get(ja_eid(person["employee_id"]))', 'return None', "wt-added-weight"),
    (W, '(json.loads(s["carriers_json"] or "{}") or {}).get("added_w") or {}', '(json.loads(s["carriers_json"] or "{}") or {}).get("added_w")', "wt-added-none"),
    (W, 'except ValueError:\n            added = {}', 'except (ValueError, TypeError):\n            added = {}', "wt-added-bad-json"),
    (W, 'if s["weight_mode"] == "grade":', 'if s["weight_mode"] != "own":', "wt-grade-mode"),
    (W, 'return b["w"] if b else None', 'return b["w"] if b else s["weight"]', "wt-grade-no-band"),
    (W, 'grade_num(person["job_grade"])', 'person["job_grade"]', "wt-grade-num"),
    (W, 'json.loads(s["bands_json"] or "[]")', 'json.loads(s["bands_json"])', "wt-bands-null"),
    (W, 'return b["w"] if b else None\n    return s["weight"]', 'return b["w"] if b else None\n    return s["weight"] or 0', "wt-one-weight"),
    # _bu_add_weight
    (AW, '.replace("%", "")', '', "aw-percent"),
    (AW, 'w == w and w not in (float("inf"), float("-inf")) else 0.0', 'w not in (float("inf"), float("-inf")) else 0.0', "aw-nan"),
    (AW, 'w == w and w not in (float("inf"), float("-inf")) else 0.0', 'w == w and w != float("inf") else 0.0', "aw-neg-inf"),
    (AW, 'w == w and w not in (float("inf"), float("-inf")) else 0.0', 'w == w and w != float("-inf") else 0.0', "aw-pos-inf"),
    (AW, 'w not in (float("inf"), float("-inf")) else 0.0', 'w not in (float("inf"), float("-inf")) else w', "aw-nonfinite-zero"),
    (AW, 'except ValueError:\n        return 0.0', 'except ValueError:\n        return 1.0', "aw-words-zero"),
    (AW, 'return w if w == w', 'return abs(w) if w == w', "aw-negative-kept"),
    # _bu_band_of
    (BD, 'if g is None:\n        return None', 'if g is None:\n        return {"w": None}', "band-none-grade"),
    (BD, 'g >= b["min"]', 'g > b["min"]', "band-min-inclusive"),
    (BD, 'g <= b["max"]', 'g < b["max"]', "band-max-inclusive"),
    (BD, 'b.get("min") is None or', 'b.get("min") is not None and', "band-open-min"),
    (BD, 'b.get("max") is None or', 'b.get("max") is not None and', "band-open-max"),
    (BD, 'for b in bands or []:', 'for b in reversed(bands or []):', "band-first-match"),
    # grade_num / ja_eid
    (GN, 'if isinstance(jg, bool) or jg is None:', 'if jg is None:', "grade-bool"),
    (GN, 'return int(jg)', 'return jg', "grade-float-int"),
    (GN, 'int(t) if t.isdigit() else None', 'int(t) if t.lstrip("-").isdigit() else None', "grade-negative-text"),
    (GN, 't = str(jg).strip()', 't = str(jg)', "grade-strip"),
    (EI, 'str(raw if raw is not None else "").strip().upper()', 'str(raw if raw is not None else "").strip()', "eid-upper"),
    (EI, 'str(raw if raw is not None else "").strip().upper()', 'str(raw if raw is not None else "").upper()', "eid-strip"),
    (EI, 'str(raw if raw is not None else "")', 'str(raw)', "eid-none-blank"),
    (EI, 't.endswith(".0") and t[:-2].isdigit()', 't.endswith(".0")', "eid-dot-zero-digits"),
    (EI, 'return t[:-2] if', 'return t[:-1] if', "eid-dot-zero-cut"),
    # _row_get / _flow27_year / cycle_flow27 / FLOW27_FROM_YEAR / _bu_cols
    ("_row_get", 'except (IndexError, KeyError):', 'except IndexError:', "rowget-keyerror"),
    ("_row_get", 'except (IndexError, KeyError):', 'except KeyError:', "rowget-indexerror"),
    ("FLOW27_FROM_YEAR", '2027', '2028', "flow27-from-year"),
    ("FLOW27_FROM_YEAR", '2027', '2026', "flow27-from-year-early"),
    (F27, 'cache[k] = y is not None and y >= FLOW27_FROM_YEAR', 'cache[k] = y is not None and y > FLOW27_FROM_YEAR', "flow27-id-boundary"),
    (F27, '    return y is not None and y >= FLOW27_FROM_YEAR', '    return y is not None and y > FLOW27_FROM_YEAR', "flow27-row-boundary"),
    (F27, 'cache[k] = y is not None and y >= FLOW27_FROM_YEAR', 'cache[k] = y is not None', "flow27-id-year-gate"),
    (F27, '    return y is not None and y >= FLOW27_FROM_YEAR', '    return y is not None', "flow27-row-year-gate"),
    (F27, 'k = "_f27_%s" % key', 'k = "_f27_x"', "flow27-cache-key"),
    (F27, 'if k not in cache:', 'if k not in cache and False:\n            pass\n        if True:', "flow27-cache-skip"),
    (F27, 'y = _flow27_year(_row_get(cycle, "year"))', 'y = _row_get(cycle, "year")', "flow27-row-year-whole"),
    (F27, 'y = _flow27_year(r["year"] if r is not None else None)', 'y = r["year"] if r is not None else None', "flow27-id-year-whole"),
    ("_bu_cols", '_BU_SCALE_COLS + (_BU_MID_COLS if cycle_flow27(db, act) else ())', '_BU_SCALE_COLS', "cols-mid"),
    ("_bu_cols", '_BU_SCALE_COLS + (_BU_MID_COLS if cycle_flow27(db, act) else ())', '_BU_SCALE_COLS + _BU_MID_COLS', "cols-flow-gate"),
    ("_BU_SCALE_COLS", '"threshold", "target", "multiple", "excellence")', '"threshold", "target", "multiple")', "cols-scale-excellence"),
    ("_BU_SAVE_COLS", '"weight", "bands_json")', '"weight")', "cols-save-bands"),
    ("_BU_SAVE_COLS", '"library_id", "category", "unit", "method")', '"category", "unit", "method")', "cols-save-library"),
    ("_FLOW27_MID_COLS", '("mid_threshold", "REAL"), ', '', "cols-mid-threshold"),
    ("_LIB_NUMBER_COLS", '"weightage_default", "spread_json")', '"weightage_default")', "cols-lib-spread"),
    ("_LIB_NUMBER_COLS", '"weightage_default", ', '', "cols-lib-weightage"),
    # _with_super_remark / _leader_log
    (SR, 'if not r or (detail and r in detail):', 'if not r:', "remark-already-there"),
    (SR, 'if not r or (detail and r in detail):', 'if not r or (detail and r == detail):', "remark-contained"),
    (SR, '("%s · remark: %s" % (detail, r)) if detail else "remark: " + r', '"%s · remark: %s" % (detail, r)', "remark-no-detail"),
    (SR, '"remark: " + r', '"remark: "', "remark-text"),
    (LL, '_with_super_remark(detail)', 'detail', "log-remark"),
    (LL, '(actor_id, action,', '(target, action,', "log-actor"),
    (LL, 'action, _with_super_remark(detail), target))', 'action, _with_super_remark(detail), actor_id))', "log-target"),
    # _bu_kpi_unit_row
    (UR, '(lib["company"] or "*") == co', 'lib["company"] == co', "unit-row-star"),
    (UR, '(lib["company"] or "*") == co', 'False', "unit-row-flag-gate"),
    (UR, 'return lib["id"], "flag"', 'return lib["id"], "copy"', "unit-row-flag-word"),
    (UR, "SET bu_level=1, updated_at=datetime('now'), updated_by=? WHERE id=?\",\n                   (me[\"id\"], lib[\"id\"]))",
     "SET bu_level=0, updated_at=datetime('now'), updated_by=? WHERE id=?\",\n                   (me[\"id\"], lib[\"id\"]))", "unit-row-flag-bu-level"),
    (UR, '(me["id"], lib["id"]))', '(0, lib["id"]))', "unit-row-flag-by"),
    (UR, 'and r[1] not in _LIB_NUMBER_COLS]', ']', "unit-row-no-numbers"),
    (UR, '"updated_at", "updated_by")', '"updated_at")', "unit-row-cols-updated-by"),
    (UR, '"id", "created_at", "created_by"', '"id", "created_at"', "unit-row-cols-created-by"),
    (UR, 'vals.update({"company": co, "bu_level": 1, "active": 1})', 'vals.update({"company": co, "bu_level": 1})', "unit-row-active"),
    (UR, 'vals.update({"company": co, "bu_level": 1, "active": 1})', 'vals.update({"company": co, "active": 1})', "unit-row-bu-level"),
    (UR, 'vals.update({"company": co, "bu_level": 1, "active": 1})', 'vals.update({"bu_level": 1, "active": 1})', "unit-row-company"),
    (UR, 'vals = {c: lib.get(c) for c in cols}', 'vals = {c: None for c in cols}', "unit-row-copy-values"),
    (UR, 'WHERE business_group=? AND company=? AND department=?', 'WHERE business_group=? AND company!=? AND department=?', "unit-row-same-company"),
    (UR, 'return same[0], "copy"', 'return same[0], "flag"', "unit-row-same-word"),
    (UR, '"UPDATE pm_kpi_library SET %s, updated_at=datetime(\'now\'), updated_by=? WHERE id=?"', '"UPDATE pm_kpi_library SET %s, updated_at=datetime(\'now\'), updated_by=0 WHERE id=?"', "unit-row-same-by") if False else
    (UR, '[vals[c] for c in cols] + [me["id"], same[0]])', '[vals[c] for c in cols] + [0, same[0]])', "unit-row-same-by"),
    (UR, '[vals[c] for c in cols] + [me["id"]]).lastrowid, "copy"', '[vals[c] for c in cols] + [0]).lastrowid, "copy"', "unit-row-new-by"),
    # _bu_apply_trail
    (TR, '(", %d with results took the target" % n["with_results"]) if n["with_results"] else ""', '""', "trail-with-results"),
    (TR, '(", %d went back to their moderators" % n["remoderated"]) if n["remoderated"] else ""', '""', "trail-remoderated"),
    (TR, '(", %d held: the method or unit differs" % n["differs"]) if n["differs"] else ""', '""', "trail-differs"),
    (TR, '", %d held: someone acted on them" % (n["held"] - n["differs"])', '", %d held: someone acted on them" % n["held"]', "trail-held-minus-differs"),
    (TR, 'if n["held"] - n["differs"] else ""', 'if n["held"] else ""', "trail-held-gate"),
    (TR, '", %d kept their own in a KPI import" % n["own"]) if n["own"] else ""', '"") if False else ""', "trail-own"),
    (TR, 'if n.get("kept_moderated") else ""', 'if n["kept_moderated"] else ""', "trail-kept-moderated-get"),
    (TR, 'if n.get("kept_moderated") else ""', 'if False else ""', "trail-kept-moderated"),
    (TR, 'if n.get("released") else ""', 'if False else ""', "trail-released"),
    (TR, 'if n.get("set_aside") else ""', 'if False else ""', "trail-set-aside"),
    (TR, 'if n.get("released") else ""', 'if n["released"] else ""', "trail-released-get"),
    (TR, 'if n.get("set_aside") else ""', 'if n["set_aside"] else ""', "trail-set-aside-get"),
    (TR, ', %d with results took the target"', ', %d with results took a target"', "trail-word-results"),
    (TR, ', %d went back to their moderators"', ', %d went back to moderators"', "trail-word-remoderated"),
    (TR, ', %d held: the method or unit differs"', ', %d held: method or unit differs"', "trail-word-differs"),
    (TR, 'held: someone acted on them', 'held: someone acted', "trail-word-acted"),
    (TR, 'kept their own in a KPI import', 'kept own in a KPI import', "trail-word-own"),
    (TR, 'kept their moderation (the Department Review has started: the line is scored against the new target)', 'kept their moderation', "trail-word-kept"),
    (TR, 'left as they are: their result is released', 'left as they are', "trail-word-released"),
    (TR, 'skipped: the Confirmations import set their KPI lines aside', 'skipped', "trail-word-set-aside"),
    (TR, '", %d with results took the target"', '", %d with result took the target"', "trail-count-word"),
    # _bu_follow_flush
    (FL, 'if not touched or not cycle_id:', 'if not touched:', "flush-cycle-gate"),
    (FL, 'if not touched or not cycle_id:', 'if not cycle_id:', "flush-touched-gate"),
    (FL, 'return 0, 0, 0', 'return 0, 0, 1', "flush-empty-result"),
    (FL, 'again = [u for u, r in touched.items() if r]', 'again = [u for u, r in touched.items() if not r]', "flush-again-set"),
    (FL, 'plain = [u for u, r in touched.items() if not r]', 'plain = [u for u, r in touched.items()]', "flush-plain-set"),
    (FL, 'room = _RR_CAPTURE_BATCH', 'room = _RR_CAPTURE_BATCH + 1', "flush-room"),
    (FL, 'plain, event, cap=room)', 'plain, event, cap=_RR_CAPTURE_BATCH)', "flush-plain-cap"),
    (FL, 'again, "bu_kpi_retarget"', 'again, event', "flush-again-event"),
    (FL, 'plain, event', 'plain, "bu_kpi_retarget"', "flush-plain-event"),
    (FL, 'done, ask, left, room = done + a_, ask + b_, left + c_, room - a_', 'done, ask, left, room = done + a_, ask + b_, left + c_, room', "flush-room-spent"),
    (FL, '        done, ask, left = done + a_, ask + b_, left + c_', '        done, ask, left = a_, ask + b_, left + c_', "flush-plain-sums-done"),
    (FL, '        done, ask, left = done + a_, ask + b_, left + c_', '        done, ask, left = done + a_, b_, left + c_', "flush-plain-sums-ask"),
    (FL, '        done, ask, left = done + a_, ask + b_, left + c_', '        done, ask, left = done + a_, ask + b_, c_', "flush-plain-sums-left"),
    ("_RR_CAPTURE_BATCH", '300', '299', "flush-batch-size"),
    ("_RR_CAPTURE_BATCH", '300', '301', "flush-batch-size-up"),
    # _bu_kpi_save_one
    (S1, '.get("made") if row and row["carriers_json"] else None)', '.get("made") if row else None)', "so-made-null-json"),
    (S1, '.get("guests") if row and row["carriers_json"] else None) or None', '.get("guests") if row else None) or None', "so-guests-null-json"),
    (S1, 'if st["pick"]:   #', 'if False:   #', "so-pick"),
    (S1, 'st["library_id"], made = _bu_kpi_unit_row(db, me, lib, co)', '_x, made = _bu_kpi_unit_row(db, me, lib, co)', "so-pick-library-id"),
    (S1, 'st["library_id"], made = _bu_kpi_unit_row(db, me, lib, co)', 'st["library_id"], made = _bu_kpi_unit_row(db, me, lib, co)\n        made = None', "so-pick-made"),
    (S1, 'if made or (guests_saved and "guests" not in data):', 'if made:', "so-guests-carried"),
    (S1, 'if made or (guests_saved and "guests" not in data):', 'if guests_saved and "guests" not in data:', "so-made-carried"),
    (S1, 'if guests_saved and "guests" not in data:\n            data["guests"] = guests_saved', 'if guests_saved:\n            data["guests"] = guests_saved', "so-guests-named-wins"),
    (S1, 'if made:\n            data["made"] = made\n', 'if False:\n            data["made"] = made\n', "so-made-set"),
    (S1, 'st["carriers_json"] = json.dumps(data)', 'pass', "so-carriers-written"),
    (S1, 'cols = _BU_SAVE_COLS + (_BU_MID_COLS if cycle_flow27(db, act) else ())', 'cols = _BU_SAVE_COLS', "so-mid-cols"),
    (S1, 'cols = _BU_SAVE_COLS + (_BU_MID_COLS if cycle_flow27(db, act) else ())', 'cols = _BU_SAVE_COLS + _BU_MID_COLS', "so-mid-flow-gate"),
    (S1, 'if c not in st:\n            st[c] = row[c] if row else None', 'if c not in st:\n            st[c] = None', "so-mid-keeps-unit-figures"),
    (S1, 'if c not in st:\n            st[c] = row[c] if row else None', 'if True:\n            st[c] = row[c] if row else None', "so-mid-keeps-callers"),
    (S1, 'if row:\n        db.execute("UPDATE', 'if False:\n        db.execute("UPDATE', "so-update-branch"),
    (S1, 'sid = row["id"]', 'sid = 1', "so-update-sid"),
    (S1, '[st[c] for c in cols] + [me["id"], row["id"]])', '[st[c] for c in cols] + [0, row["id"]])', "so-update-by"),
    (S1, '[act["id"], bg, co, st["kpi_name"]] + [st[c] for c in cols] + [me["id"]]).lastrowid', '[act["id"], bg, co, st["kpi_name"]] + [st[c] for c in cols] + [0]).lastrowid', "so-insert-by"),
    (S1, '[act["id"], bg, co, st["kpi_name"]] + [st[c] for c in cols]', '[act["id"], co, bg, st["kpi_name"]] + [st[c] for c in cols]', "so-insert-bg-co"),
    (S1, 'locked_ok=True, touched=touched)', 'locked_ok=False, touched=touched)', "so-locked-ok"),
    (S1, 'locked_ok=True, touched=touched)', 'locked_ok=True, touched=None)', "so-touched-passed"),
    (S1, '_bu_kpi_pool(db, act, srow, people)', 'people', "so-pool"),
    (S1, 'added_w = data.get("added_w") or {}', 'added_w = {}', "so-added-w"),
    (S1, 'if added_w:   #', 'if added_w and False:   #', "so-added-w-clean"),
    (S1, 'clean = {a: b for a, b in data.items() if a != "added_w"}', 'clean = dict(data)', "so-added-w-dropped"),
    (S1, 'json.dumps(clean), sid))\n        srow = db.execute("SELECT * FROM pm_bu_kpis WHERE id=?", (sid,)).fetchone()', 'json.dumps(clean), sid))', "so-srow-reread"),
    (S1, 'json.dumps(clean), sid))', 'json.dumps(clean), sid + 1))', "so-clean-sid"),
    (S1, 'gh_refresh=True, touched=None):', 'gh_refresh=False, touched=None):', "so-gh-default"),
    (S1, 'if gh_refresh:   #', 'if True:   #', "so-gh-flag"),
    (S1, 'if not ok_:\n            raise GradehRefusal(why_)', 'if False:\n            raise GradehRefusal(why_)', "so-gh-refusal"),
    (S1, 'raise GradehRefusal(why_)', 'raise GradehRefusal("refused")', "so-gh-why"),
    (S1, 'ok_, why_, _c = gradeh_bu_refresh(db, me, srow)\n        if not ok_:', 'ok_, why_, _c = gradeh_bu_refresh(db, me, srow)\n        if why_:', "so-gh-ok-flag"),
    (S1, 'act["name"], display_company(bg, co) or co, st["kpi_name"], st["n"],', 'act["name"], display_company(bg, co) or co, st["kpi_name"], len(people),', "so-log-count"),
    (S1, 'display_company(bg, co) or co, st["kpi_name"]', 'co, st["kpi_name"]', "so-log-company"),
    (S1, '"person" if st["n"] == 1 else "people"', '"people"', "so-log-person"),
    (S1, 'n["added"], n["updated"], n["removed"], _bu_apply_trail(n),', 'n["updated"], n["added"], n["removed"], _bu_apply_trail(n),', "so-log-counts-order"),
    (S1, '_bu_apply_trail(n),\n', '"",\n', "so-log-trail"),
    (S1, '(", made a BU KPI for this unit only, from the KPI library" if st["pick"] else "")', '(", made a BU KPI for this unit only, from the KPI library" if made else "")', "so-log-pick"),
    (S1, 'if added_w else "")), None)', 'if added_w else "")), 1)', "so-log-target"),
    (S1, 'for e, w in sorted(added_w.items())', 'for e, w in added_w.items()', "so-log-added-sorted"),
    (S1, '"%s at %g%%" % (e, w)', '"%s at %s%%" % (e, w)', "so-log-added-g"),
    (S1, '(" · %d added who did not carry it (%s)" % (len(added_w), ", ".join(', '(" · %d added who did not carry it (%s)" % (len(data), ", ".join(', "so-log-added-count"),
    (S1, '", ".join(\n            "%s at', '",".join(\n            "%s at', "so-log-added-sep"),
    (S1, 'return srow, n', 'return srow, None', "so-returns-n"),
    # _bu_kpi_add_guest
    (AG, 'if pid else None', 'if True else None', "ag-pid-gate") if False else
    (AG, 'p = dict(p) if p else None', 'p = dict(p) if p else {}', "ag-person-empty"),
    (AG, 'weight if weight is not None else ""', 'weight', "ag-weight-none-blank"),
    (AG, 'if why:\n        return None, why', 'if False:\n        return None, why', "ag-refusal"),
    (AG, 'adopt=adopt)\n    if why', 'adopt=None)\n    if why', "ag-refusal-adopt"),
    (AG, 'if adopt and not db.execute("SELECT 1 FROM pm_kpi_targets WHERE id=? AND subject_id=? AND cycle_id=?", (adopt, p["id"], act["id"])).fetchone():', 'if False:', "ag-adopt-check"),
    (AG, '(adopt, p["id"], act["id"])', '(adopt, p["id"], p["id"])', "ag-adopt-cycle"),
    (AG, '(adopt, p["id"], act["id"])', '(adopt, act["id"], act["id"])', "ag-adopt-subject"),
    (AG, 'eid = ja_eid(p["employee_id"])', 'eid = p["employee_id"]', "ag-eid-normalised"),
    (AG, 'w = _bu_add_weight(weight)', 'w = weight', "ag-weight-number"),
    (AG, 'data = json.loads(srow["carriers_json"]) if srow["carriers_json"] else {}', 'data = {}', "ag-data-kept"),
    (AG, 'guests = dict(data.get("guests") or {})', 'guests = {}', "ag-guests-kept"),
    (AG, 'guests[eid] = w', 'guests[eid] = 0.0', "ag-guest-weight"),
    (AG, 'data["guests"] = guests', 'pass', "ag-guests-stored"),
    (AG, '(json.dumps(data), me["id"], srow["id"]))', '(json.dumps(data), 0, srow["id"]))', "ag-update-by"),
    (AG, 'if adopt:   # linked first', 'if False:   # linked first', "ag-adopt-link"),
    (AG, 'bu_kpi_id=?, bu_keep_own=0 WHERE id=?', 'bu_kpi_id=?, bu_keep_own=1 WHERE id=?', "ag-adopt-keep-own"),
    (AG, '(srow["id"], adopt))', '(srow["id"], 0))', "ag-adopt-link-id"),
    (AG, 'n = _bu_kpi_apply(db, me, act, row, [p], only=p["id"], touched=touched)', 'n = _bu_kpi_apply(db, me, act, srow, [p], only=p["id"], touched=touched)', "ag-apply-row"),
    (AG, 'n = _bu_kpi_apply(db, me, act, row, [p], only=p["id"], touched=touched)', 'n = _bu_kpi_apply(db, me, act, row, [p], only=None, touched=touched)', "ag-apply-only"),
    (AG, 'n = _bu_kpi_apply(db, me, act, row, [p], only=p["id"], touched=touched)', 'n = _bu_kpi_apply(db, me, act, row, [p], only=p["id"], touched=None)', "ag-apply-touched"),
    (AG, 'n = _bu_kpi_apply(db, me, act, row, [p], only=p["id"], touched=touched)', 'n = _bu_kpi_apply(db, me, act, row, [p], only=p["id"], locked_ok=True, touched=touched)', "ag-apply-locked-ok"),
    (AG, 'ok_ = n["held"] == 0 and n["added"] == 0 and', 'ok_ = n["added"] == 0 and', "ag-adopt-held"),
    (AG, 'ok_ = n["held"] == 0 and n["added"] == 0 and', 'ok_ = n["held"] == 0 and', "ag-adopt-added"),
    (AG, 'AND bu_kpi_id=?", (adopt, srow["id"])).fetchone()', 'AND bu_kpi_id=?", (adopt, 0)).fetchone()', "ag-adopt-linked"),
    (AG, 'ok_ = n["added"] == 1', 'ok_ = n["added"] >= 1', "ag-added-exactly-one"),
    (AG, 'if not ok_:   #', 'if False:   #', "ag-not-ok"),
    (AG, 'n_carry = len(data.get("people") or []) + len(guests)', 'n_carry = len(guests)', "ag-carry-people"),
    (AG, '"person" if n_carry == 1 else "people"', '"people"', "ag-log-person"),
    (AG, 'n["added"], n["updated"], n["removed"], eid,', 'n["updated"], n["added"], n["removed"], eid,', "ag-log-counts-order"),
    (AG, 'display_company(p["business_group"], p["company"]) or p["company"], w,', 'p["company"], w,', "ag-log-person-company"),
    (AG, '(%s, %s at %g%%)', '(%s, %s at %s%%)', "ag-log-weight-g"),
    (AG, 'display_company(bg, co) or co, srow["kpi_name"], n_carry,', 'co, srow["kpi_name"], n_carry,', "ag-log-company"),
    (AG, 'if adopt else ""), p["id"])', 'if False else ""), p["id"])', "ag-log-adopt"),
    (AG, 'if adopt else ""), p["id"])', 'if adopt else ""), None)', "ag-log-target"),
    (AG, 'return n, None', 'return None, None', "ag-returns-n"),
    # review fixes: str.strip() removes \x1c-\x1f but int() and float() do not, so these were never equivalent
    (AW, '.replace("%", "").strip()', '.replace("%", "")', "aw-strip"),
    (F27, 'key = int(str(cycle).strip())', 'key = int(str(cycle))', "flow27-int-strip"),
    (F27, 'key = int(str(cycle).strip())', 'key = int(cycle)', "flow27-text-id"),
)

# (definition, old, new, why it moves nothing): each must leave every result unchanged. Each claim also holds on a direct call
# (test_equivalent_claims_hold_on_direct_calls), not only on the cases.
EQUIVALENT = (
    (FL, '"bu_kpi_retarget", cap=room)', '"bu_kpi_retarget", cap=_RR_CAPTURE_BATCH)', "flush-again-cap"),   # room is still _RR_CAPTURE_BATCH when the retargeted pass runs (nothing has been taken off it yet)
    (FL, 'done, ask, left, room = done + a_, ask + b_, left + c_, room - a_', 'done, ask, left, room = a_, ask + b_, left + c_, room - a_', "flush-again-sums-done"),   # done, ask, left are all 0 before the first pass, so done + a_ is a_
    (FL, 'done, ask, left, room = done + a_, ask + b_, left + c_, room - a_', 'done, ask, left, room = done + a_, b_, left + c_, room - a_', "flush-again-sums-ask"),   # ask is 0 before the first pass, so ask + b_ is b_
    (FL, 'done, ask, left, room = done + a_, ask + b_, left + c_, room - a_', 'done, ask, left, room = done + a_, ask + b_, c_, room - a_', "flush-again-sums-left"),   # left is 0 before the first pass, so left + c_ is c_
    (AG, 'pid = person["id"] if person else None', 'pid = person["id"] if person else 0', "ag-pid-default"),   # pid is read only as a truth test (None and 0 are both falsy), so p is None either way (ag-person-none-unrefused-direct runs both)
    (GU, 'data = json.loads(s["carriers_json"]) if s["carriers_json"] else {}', 'data = json.loads(s["carriers_json"])', "guests-empty-text"),   # None raises TypeError and "" ValueError, both caught and answered {}: the same as the guard
    (AW, 'str(raw if raw is not None else "")', 'str(raw)', "aw-none-text"),   # "None" is words: float() raises ValueError, 0.0, as the blank does
    (S1, '.get("guests") if row and row["carriers_json"] else None) or None', '.get("guests") if row and row["carriers_json"] else None)', "so-guests-saved-empty"),   # {} and None are both falsy, and guests_saved is only read as a truth value
    (S1, 'if made:\n            clean["made"] = made', 'if False:\n            clean["made"] = made', "so-clean-made"),   # made was already put in data["made"] whenever it is truthy, and clean is data without added_w
    (PL, 'and ja_eid(r["employee_id"]) in guests:', ':', "pool-ja-eid-recheck"),   # the SQL has matched UPPER(TRIM(employee_id)) against the normalised keys already
    (PL, 'have.add(r["id"])', 'pass', "pool-dedup-guests"),   # the SQL returns each user row once and a person already in `have` is skipped by the id test: a repeat could only come from a duplicate row, which users.id (a primary key) rules out
    (PL, 'out = list(people)\n    guests', 'out = list(people)\n    people = out\n    guests', "pool-copy-noop"),   # people is not read again after the copy
    ("_flow27_year", 'isinstance(y, int) and not isinstance(y, bool)', 'isinstance(y, int)', "year-bool"),   # True is 1 and False is 0, both below FLOW27_FROM_YEAR: the year gate answers False either way
    ("_flow27_year", 'return y if', 'return y or None if', "year-zero"),   # 0 is below FLOW27_FROM_YEAR as well as None, which the gate also reads as False
    (F27, 'if isinstance(cycle, bool):\n        return False', 'if False:\n        return False', "flow27-bool"),   # True: int("True") raises ValueError, answered False; False: stopped by `not cycle`
)


# (definition, old, new, why it moves nothing in this closure, a direct call where it does): equal on every case, but NOT proved equal for every
# caller, so they are not EQUIVALENT claims. test_closure_only_claims_differ_on_a_direct_call shows the difference, so the label is true.
CLOSURE_ONLY = (
    (PL, 'if not guests:\n        return out', 'if False:\n        return out', "pool-no-guests-fast-path"),   # people always carry `id` here; without it the mutant raises KeyError
    (W, 'if guests and ja_eid(person["employee_id"]) in guests:', 'if ja_eid(person["employee_id"]) in guests:', "wt-guest-empty-guard"),   # people always carry employee_id here; without it the mutant raises KeyError
    ("_row_get", 'return default', 'return None', "rowget-default"),   # the closure's callers pass no default; OneHR's other callers (app.py 11604, 11686) do: the TS port keeps `default`
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear13c2(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_case_count(self):
        self.assertEqual(len(CASES), 421)

    def test_must_have_cases_exist(self):
        ids = {c["id"] for c in CASES}
        for want in ("touch-none", "touch-keeps-retarget", "guests-weight-finite"):
            self.assertIn(want, ids)
        self.assertTrue([i for i in ids if i.startswith("so-gh-refusal-insert")])

    def test_direct_cases_are_labelled(self):
        direct = sorted(c["id"] for c in CASES if c.get("direct"))
        self.assertEqual(direct, ['ag-person-empty-record-direct', 'ag-person-missing-direct', 'ag-person-none-unrefused-direct', 'band-min-empty-text', 'flow27-empty-list-direct', 'flow27-float-raw', 'flow27-row-of-other-table-direct',
                                  'guests-nonstr-json-direct', 'guests-row-key-missing-direct', 'remark-detail-plain-direct',
                                  'remark-detail-with-remark-direct', 'remark-empty-detail-direct', 'remark-no-remark-direct',
                                  'remark-none-detail-direct', 'remark-nonstr-detail-direct', 'remark-nonstr-remark-direct', 'so-gh-refusal-insert-added-w-catch-commit', 'so-gh-refusal-insert-catch-commit',
                                  'so-gh-refusal-update-catch-commit', 'so-gh-refusal-with-remark-still-no-audit', 'so-pick-none-lib-direct', 'so-saved-json-null-direct', 'unit_row-lib-company-empty-direct', 'wt-grade-band-no-w-key', 'wt-own-no-line-nonstr-json-direct', 'wt-review-grade-bands-bad-json', 'wt-review-grade-bands-band-non-dict', 'wt-review-grade-bands-band-text-min', 'wt-review-grade-bands-not-list'])

    def test_only_the_intended_cases_raise(self):
        got = {i: e["error"] for i, e in EXPECTED.items() if "error" in e}
        direct = {c["id"] for c in CASES if c.get("direct")}
        for i, name in got.items():
            if name == "GradehRefusal":
                self.assertIn("-gh-", i)
            else:
                self.assertIn(i, direct)
        self.assertTrue([i for i, n in got.items() if n == "GradehRefusal"])

    def test_gradeh_refusal_leaves_a_half_made_setup_when_caught_without_rollback(self):
        a = EXPECTED["so-gh-refusal-insert-catch-commit"]
        b = EXPECTED["so-gh-refusal-insert-catch-rollback"]
        self.assertTrue(a["db"]["bu"] and a["db"]["targets"])
        self.assertEqual(a["db"]["activity"], [])
        self.assertEqual((b["db"]["bu"], b["db"]["targets"], b["db"]["activity"]), ([], [], []))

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
        import sqlite3
        db = sqlite3.connect(":memory:")
        db.row_factory = sqlite3.Row
        db.executescript("CREATE TABLE cycles (id INTEGER PRIMARY KEY, year INTEGER);"
                         "INSERT INTO cycles VALUES (1, NULL), (2, 2026), (3, 2027), (4, 0), (5, 1), (6, 2030);")
        years = [None, True, False, 0, 1, 2026, 2027, 2030, 2027.0, "2027", "", [], {}]
        cycles = [None, True, False, 0, 1, 2, 3, 4, 5, 6, 99, "", "3", " 3 ", "abc", "3.0", [], {}, {"year": 2027}, {"year": True},
                  {"year": 0}, {"year": None}, {"year": "2027"}, {"id": 3}, db.execute("SELECT * FROM cycles WHERE id=3").fetchone(),
                  db.execute("SELECT * FROM cycles WHERE id=4").fetchone(), db.execute("SELECT * FROM cycles WHERE id=1").fetchone()]
        for name, old, new, guard in EQUIVALENT:
            with self.subTest(guard=guard):
                ca, cb = mod.Ctx({}), mod.Ctx({})
                ca.cache, cb.cache = {}, {}
                a = mod.namespace(self.src, ca)
                b = mod.namespace(self.src, cb, (name, old, new))
                if name == GU:
                    for v in [None, "", "  ", "{bad", "null", "[]", '{"guests": {"A": 1}}', 5, 0]:
                        self.assertEqual(self._try(a[GU], {"carriers_json": v}), self._try(b[GU], {"carriers_json": v}))
                if name == AW:
                    for v in [None, "", " 5 ", "\t7%\n", "x", "%", " ", 5, "1e2", "nan", "inf"]:
                        x, y = a[AW](v), b[AW](v)
                        self.assertTrue(x == y or (x != x and y != y), (v, x, y))
                if name == "_flow27_year":
                    for v in years:
                        r1, r2 = a["_flow27_year"](v), b["_flow27_year"](v)
                        # the gate is what is read, not the year itself
                        self.assertEqual(r1 is not None and r1 >= a["FLOW27_FROM_YEAR"], r2 is not None and r2 >= b["FLOW27_FROM_YEAR"], v)
                if name == F27:
                    for v in cycles:
                        self.assertEqual(self._try(a[F27], db, v), self._try(b[F27], db, v), v)
                if name == "_row_get":
                    for row in ({"year": 3}, {}, db.execute("SELECT * FROM cycles WHERE id=3").fetchone()):
                        self.assertEqual(self._try(a["_row_get"], row, "year"), self._try(b["_row_get"], row, "year"))
                if name in (FL, AG, S1, PL, W):   # the closures that need a database: a battery of direct calls, run on both
                    self.assertEqual(self._battery(name), self._battery(name, (name, old, new)), guard)

    def test_closure_only_claims_differ_on_a_direct_call(self):
        for name, old, new, guard in CLOSURE_ONLY:
            with self.subTest(guard=guard):
                self.assertEqual(mod.derive(self.src, DOC, (name, old, new)), EXPECTED)   # nothing in the cases moves
                if name == PL:   # people without an id: a raw call, which the pool kind cannot make
                    ca, cb = mod.Ctx({}), mod.Ctx({})
                    ca.cache, cb.cache = {}, {}
                    a, b = mod.namespace(self.src, ca), mod.namespace(self.src, cb, (name, old, new))
                    self.assertEqual(self._try(a[PL], None, None, {"carriers_json": None, "business_group": "BG1"}, [{"x": 1}]), ("ok", [{"x": 1}]))
                    self.assertEqual(self._try(b[PL], None, None, {"carriers_json": None, "business_group": "BG1"}, [{"x": 1}]), ("raised", "KeyError"))
                elif name != "_row_get":   # _row_get is the direct assertion below
                    self.assertNotEqual(self._battery(name), self._battery(name, (name, old, new)), "%s is equivalent after all" % guard)
        a = mod.namespace(self.src, mod.Ctx({}))
        b = mod.namespace(self.src, mod.Ctx({}), ("_row_get", "return default", "return None"))
        self.assertEqual((a["_row_get"]({}, "x", 5), b["_row_get"]({}, "x", 5)), (5, None))

    def _battery(self, name, mutate=None):
        """Direct calls (foreign keys off) the cases cannot make: people without an id, with no employee_id, odd carriers, bad touched keys."""
        def u(i, eid):
            r = {"id": i, "username": "u%d" % i, "full_name": "P%d" % i, "password_hash": "x", "role": "user", "business_group": "BG1", "company": "CoA",
                 "department": "D", "job_grade": 15}
            if eid is not None:
                r["employee_id"] = eid
            return r
        users = [dict(u(1, "ADM"), role="admin"), u(11, "ZZ11"), u(12, "ZZ12"), u(31, "12345"), u(32, " zz32 ")]
        cyc = [{"id": 1, "code": "C1", "name": "One", "created_at": "2026-01-01 00:00:00", "year": 2027}]

        def bu(cj):
            return {"id": 1, "cycle_id": 1, "business_group": "BG1", "company": "CoA", "kpi_name": "K", "method": "more", "carriers": "holders",
                    "carriers_json": cj, "weight_mode": "own", "updated_at": "2026-01-01 00:00:00"}
        seed = lambda cj: {"cycles": cyc, "users": users, "bu": [bu(cj)], "library": [], "targets": [], "approvers": []}   # noqa: E731
        out = []
        for cj in (None, "", "{}", '{"guests": {}}', '{"guests": {"12345": 5}}', '{"people": ["ZZ11"], "guests": {"ZZ12": 7.5}}', "{bad", '{"made": 3}'):
            sd = seed(cj)
            if name == FL:
                for touched in (None, {}, {"11": False}, {"11": True, "12": False}, {"0": True}, {"11": True, "12": True, "31": False}):
                    out.append(mod.run(self.src, {"id": "x", "kind": "flush", "direct": True, "seed": sd, "touched": touched, "cycle": 1, "event": "e"}, mutate))
                    out.append(mod.run(self.src, {"id": "x", "kind": "flush", "direct": True, "seed": sd, "touched": touched, "cycle": 0, "event": "e"}, mutate))
            if name == AG:
                for person, adopt in ((None, None), (999, None), (31, None), (11, None), (32, None)):
                    for weight in (None, "", "12.5", "x", "nan", "\x1c2\x1f"):
                        c = {"id": "x", "kind": "add_guest", "direct": True, "seed": sd, "act": 1, "setup": 1, "person": person, "weight": weight, "adopt": adopt,
                             "touched": {}, "script": {"apply": {"counts": {"added": 1}}}}
                        out.append(mod.run(self.src, c, mutate))
            if name == S1:
                for stcj in (None, "", "{}", '{"people": ["ZZ11"]}', '{"guests": {"12345": 5}}'):
                    for people in ([], [11], [11, 31]):
                        st = {"kpi_name": "K", "pick": False, "library_id": None, "category": "c", "unit": "%", "method": "more", "rate1": 1.0, "rate2": 2.0,
                              "rate3": 3.0, "rate4": 4.0, "rate5": 5.0, "threshold": 0.5, "target": 10.0, "multiple": 2, "excellence": 12.0,
                              "carriers": "holders", "carriers_json": stcj, "weight_mode": "own", "weight": None, "bands_json": None, "n": len(people)}
                        c = {"id": "x", "kind": "save_one", "direct": True, "seed": sd, "act": 1, "bg": "BG1", "co": "CoA", "lib": None, "st": st,
                             "people": people, "touched": {}, "script": {"apply": {"counts": {"added": 1}}}}
                        out.append(mod.run(self.src, c, mutate))
            if name == PL:
                for people in ([], [11], [11, 12], [31]):
                    out.append(mod.run(self.src, {"id": "x", "kind": "pool", "direct": True, "seed": sd, "act": 1, "setup": 1, "people": people}, mutate))
            if name == W:
                for person in ({"employee_id": "12345"}, {"employee_id": " zz12 "}, {"employee_id": None}, {}):
                    for s_ in ({"carriers_json": cj, "weight_mode": "own", "weight": 10.0, "bands_json": None},
                               {"carriers_json": cj, "weight_mode": "one", "weight": 10.0, "bands_json": None}):
                        for line in (None, {"weightage": 4.0}, {"weightage": None}):
                            out.append(mod.run(self.src, {"id": "x", "kind": "weight", "direct": True, "seed": sd, "s": s_, "person": person, "line": line}, mutate))
        return out

    @staticmethod
    def _try(fn, *args):
        try:
            return ("ok", fn(*args))
        except Exception as e:   # noqa: BLE001 -- the error kind is part of the answer
            return ("raised", type(e).__name__)


if __name__ == "__main__":
    unittest.main()
