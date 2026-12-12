"""Mid-Year slice 13a, the KPI targets import's classify step: the fixture re-derives exactly from OneHR's own code, and every guard
is falsified by a mutation of that code.

Run: python3 -m unittest scripts/onehr-parity/tests/test_midyear_13a.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import slice_midyear_13a as mod  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", mod.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
DOC = json.load(open(mod.CASES_PATH))
CASES = DOC["cases"]
FIXTURE = json.load(open(mod.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def setUpModule():
    mod.slice_a.require_python_pin("test_midyear_13a")

# (definition, old, new, guard): each removes or weakens one rule; at least one case result must change.
MUTANTS = (
    # _kti_in
    ("_kti_in", "range(0, len(ids), 500)", "range(0, len(ids), 501)", "in-chunk-size-up"),
    ("_kti_in", "range(0, len(ids), 500)", "range(0, len(ids), 499)", "in-chunk-size-down"),
    ("_kti_in", "ids[i:i + 500]", "ids[i:i + 499]", "in-slice"),
    ("_kti_in", "out += db.execute", "out = db.execute", "in-accumulate"),
    # _kti_classify
    ("_kti_classify", "cid = period[\"id\"]", "cid = 5", "cl-cycle"),
    ("_kti_classify", "WHERE cycle_id=%d AND subject_id IN (%%s)\" % int(cid)", "WHERE subject_id IN (%%s)\" % ()", "cl-targets-cycle"),
    ("_kti_classify", "sids = sorted({r[\"subject_id\"] for r in valid})", "sids = sorted({r[\"subject_id\"] for r in valid[:1]})", "cl-sids-all"),
    ("_kti_classify", "pm_kpi_approvals WHERE kpi_target_id IN (%s)", "pm_kpi_approvals WHERE 0 AND kpi_target_id IN (%s)", "cl-acted-read"),
    ("_kti_classify", "ORDER BY kpi_target_id, seq", "ORDER BY kpi_target_id, seq DESC", "cl-chain-order"),
    ("_kti_classify", "{a for v in chain.values() for a in v} | {a for r in valid for a in r[\"approver_ids\"]}",
     "{a for v in chain.values() for a in v}", "cl-names-file-approvers"),
    ("_kti_classify", "{a for v in chain.values() for a in v} | {a for r in valid for a in r[\"approver_ids\"]}",
     "{a for r in valid for a in r[\"approver_ids\"]}", "cl-names-chain-approvers"),
    ("_kti_classify", "pm_kpi_nr WHERE undone_at IS NULL AND cycle_id=%d", "pm_kpi_nr WHERE cycle_id=%d", "cl-nr-undone"),
    ("_kti_classify", "pm_kpi_nr WHERE undone_at IS NULL AND cycle_id=%d \"\n                                           \"AND subject_id IN (%%s)\" % int(cid), sids)",
     "pm_kpi_nr WHERE undone_at IS NULL AND cycle_id=%d \"\n                                           \"AND subject_id IN (%%s)\" % 99, sids)", "cl-nr-cycle"),
    ("_kti_classify", "return \"Line manager\" if ap[0] == mgr.get(sid)", "return \"Line manager\" if ap[0] != mgr.get(sid)", "cl-who-lm"),
    ("_kti_classify", "if not ap:\n            return \"No moderator\"", "if False:\n            return \"No moderator\"", "cl-who-none"),
    ("_kti_classify", "names.get(ap[0], \"?\")", "names.get(ap[0], \"\")", "cl-who-unknown"),
    ("_kti_classify", "r[\"existing_id\"] = t[\"id\"] if t else None", "r[\"existing_id\"] = t[\"id\"] if t else 0", "cl-existing-none"),
    ("_kti_classify", "if r[\"subject_id\"] in nr_people:", "if False:", "cl-nr-skip"),
    ("_kti_classify", "r[\"skip\"] = \"nr\"\n            continue", "r[\"skip\"] = \"nr\"", "cl-nr-continue"),
    ("_kti_classify", "        if not t:\n            continue", "        if False:\n            continue", "cl-no-target"),
    ("_kti_classify", "if t[\"id\"] in acted:", "if False:", "cl-acted-skip"),
    ("_kti_classify", "if t[\"bu_kpi_id\"]:", "if False:", "cl-bu-skip"),
    ("_kti_classify", "if t[\"bu_kpi_id\"]:", "if t[\"bu_kpi_id\"] is not None:", "cl-bu-zero"),
    ("_kti_classify", "r[\"skip\"] = \"approved\"\n            continue", "r[\"skip\"] = \"approved\"", "cl-acted-continue"),
    ("_kti_classify", "r[\"skip\"] = \"bu\"\n            continue", "r[\"skip\"] = \"bu\"", "cl-bu-continue"),
    ("_kti_classify", "if not _kti_same_scale(t, r):", "if False:", "cl-scale-change"),
    ("_kti_classify", "if _kti_num(t[\"weightage\"]) != _kti_num(r[\"weightage\"]):", "if False:", "cl-weight-change"),
    ("_kti_classify", "(\"Method\", \"method\"), ", "", "cl-field-method"),
    ("_kti_classify", "(\"Unit\", \"unit\"), ", "", "cl-field-unit"),
    ("_kti_classify", "(\"Category\", \"category\"),", "", "cl-field-category"),
    ("_kti_classify", "(\"Description\", \"description\"), ", "", "cl-field-description"),
    ("_kti_classify", ", (\"Focus\", \"focus\")):", "):", "cl-field-focus"),
    ("_kti_classify", "if (t[col] or \"\") != (r[col] or \"\"):", "if t[col] != r[col]:", "cl-field-none-vs-empty"),
    ("_kti_classify", "t[col] or \"(none)\", r[col] or \"(none)\"", "t[col], r[col]", "cl-field-none-words"),
    ("_kti_classify", "if list(chain.get(t[\"id\"], [])) != list(r[\"approver_ids\"]):", "if False:", "cl-mod-change"),
    ("_kti_classify", "who(r[\"subject_id\"], chain.get(t[\"id\"], [])), who(r[\"subject_id\"], r[\"approver_ids\"])",
     "who(r[\"subject_id\"], r[\"approver_ids\"]), who(r[\"subject_id\"], chain.get(t[\"id\"], []))", "cl-mod-direction"),
    ("_kti_classify", "r[\"skip\"] = None\n        r[\"changes\"] = []", "r[\"skip\"] = None", "cl-changes-reset"),
    ("_kti_classify", "ch.append((\"Target\", _kti_scale_text(t, t[\"unit\"]), _kti_scale_text(r, r[\"unit\"])))",
     "ch.append((\"Target\", _kti_scale_text(r, r[\"unit\"]), _kti_scale_text(t, t[\"unit\"])))", "cl-target-direction"),
    ("_kti_classify", "current.setdefault(t[\"subject_id\"], {})[t[\"kpi_name\"]] = t", "current.setdefault(t[\"subject_id\"], {})[t[\"kpi_name\"].lower()] = t", "cl-current-key"),
    ("_kti_classify", "return {\"current\": current}", "return {\"current\": {}}", "cl-returns-current"),
    # _kti_units
    ("_kti_units", "AND left_at IS NULL AND role!='admin'", "AND role!='admin'", "units-left"),
    ("_kti_units", "AND left_at IS NULL AND role!='admin'", "AND left_at IS NULL", "units-admin"),
    ("_kti_units", "cos |= {co for (b, co) in c[\"by_unit\"] if b == bg}", "", "units-setups"),
    ("_kti_units", "cos = {x[0] for x in db.execute(\"SELECT company FROM org_units WHERE business_group=?\", (bg,))}", "cos = set()", "units-org"),
    ("_kti_units", "display_company(bg, co) or co", "co", "units-display"),
    # _kti_info
    ("_kti_info", "item.update(kind=\"info\", status=\"info\"", "item.update(kind=\"info\", status=\"decide\"", "info-status"),
    ("_kti_info", "setup_id=None, setup_name=item[\"kpi_name\"]", "setup_id=0, setup_name=item[\"kpi_name\"]", "info-setup-id"),
    ("_kti_info", "why=kind_why, gkey=gkey", "why=None, gkey=gkey", "info-why"),
    # _kti_ctx
    ("_kti_ctx", "ORDER BY company, kpi_name", "ORDER BY company, kpi_name DESC", "ctx-order-name"),
    ("_kti_ctx", "FROM pm_bu_kpis WHERE cycle_id=?", "FROM pm_bu_kpis WHERE cycle_id!=?", "ctx-bu-cycle"),
    ("_kti_ctx", "c[\"roots\"].add(rk)", "pass", "ctx-roots"),
    ("_kti_ctx", "rk = _kpi_key(_bu_root(s_[\"kpi_name\"]))", "rk = _kpi_key(s_[\"kpi_name\"])", "ctx-root-key"),
    ("_kti_ctx", "{(sid, _kpi_key(n)) for sid, lines in cls[\"current\"].items() for n in lines}", "set()", "ctx-holds-current"),
    ("_kti_ctx", "c[\"holds\"] |= {(r[\"subject_id\"], _kpi_key(r[\"kpi_name\"])) for r in chk[\"valid\"]}", "pass", "ctx-holds-valid"),
    ("_kti_ctx", "FROM pm_kpi_library WHERE active=1", "FROM pm_kpi_library WHERE 1=1", "ctx-lib-active"),
    ("_kti_ctx", "groups = sorted({r[\"business_group\"] for r in rows})", "groups = sorted({r[\"business_group\"] for r in rows[:1]})", "ctx-lib-groups"),
    ("_kti_ctx", "after.setdefault(sid, {})[n] = (t[\"weightage\"] or 0, _kpi_key(kpi_line_base(n, t[\"focus\"])))",
     "after.setdefault(sid, {})[n] = (t[\"weightage\"] or 0, _kpi_key(n))", "ctx-after-focus-base"),
    ("_kti_ctx", "        if not r[\"skip\"]:\n            after.setdefault", "        if True:\n            after.setdefault", "ctx-after-skip"),
    ("_kti_ctx", "after.setdefault(r[\"subject_id\"], {})[r[\"kpi_name\"]] = (r[\"weightage\"] or 0, _kpi_key(r[\"base_name\"]))",
     "after.setdefault(r[\"subject_id\"], {})[r[\"kpi_name\"]] = (0, _kpi_key(r[\"base_name\"]))", "ctx-after-file-weight"),
    ("_kti_ctx", "if me is not None else \"No one is signed in.\"", "if True else \"No one is signed in.\"", "ctx-new-why-me"),
    ("_kti_ctx", "\"carriers\": \"holders\", \"weight_mode\": \"own\"", "\"carriers\": \"pick\", \"weight_mode\": \"own\"", "ctx-new-why-args"),
    ("_kti_ctx", "c[\"aliases\"] = {(a[\"business_group\"], a[\"alias_key\"]): a", "c[\"aliases\"] = {(a[\"business_group\"], a[\"into_name\"]): a", "ctx-alias-key"),
    # _kti_row_options
    ("_kti_row_options", "if by_root.get((bg, rk)) or any(x[\"bu_level\"] for x in c[\"libs\"].get((bg, rk), []))]",
     "if by_root.get((bg, rk))]", "ro-roots-library"),
    ("_kti_row_options", "[_kpi_key(_bu_root(r[\"base_name\"]))] + ([_kpi_key(_bu_root(al[\"into_name\"]))] if al else [])",
     "[_kpi_key(_bu_root(r[\"base_name\"]))]", "ro-roots-alias"),
    ("_kti_row_options", "if me is not None:\n        for rk in roots:", "if True:\n        for rk in roots:", "ro-named-me"),
    ("_kti_row_options", "sorted(_kti_units(c, bg).items(), key=lambda kv: kv[1].lower())", "sorted(_kti_units(c, bg).items(), key=lambda kv: kv[1])", "ro-units-sort-case"),
    ("_kti_row_options", "if co == own_co:\n                    own_named = True\n                else:\n                    named.append(co)",
     "if co == own_co:\n                    own_named = True\n                    named.append(co)\n                else:\n                    named.append(co)", "ro-own-in-named"),
    ("_kti_row_options", "if named:\n                rk_used = rk\n                break\n            own_named = False", "if named:\n                rk_used = rk\n                break", "ro-own-named-reset"),
    ("_kti_row_options", "if own_named and any(x[\"company\"] == own_co for x in by_root.get((bg, rk_used), [])):", "if own_named:", "ro-own-needs-setup"),
    ("_kti_row_options", "targets.sort(key=lambda co: (_kti_units(c, bg).get(co) or co).lower())", "targets.sort()", "ro-targets-sort"),
    ("_kti_row_options", "if len(targets) >= 2:", "if len(targets) >= 1:", "ro-variants-two"),
    ("_kti_row_options", "if x[\"company\"] in targets and", "if", "ro-variants-company"),
    ("_kti_row_options", "if len(variants) == 1:", "if len(variants) >= 1:", "ro-variants-exactly-one"),
    ("_kti_row_options", "options = [(\"saved\", variants[0], variants[0][\"company\"], False)]", "options = [(\"saved\", variants[0], co, False) for co in targets[:1]]", "ro-variant-company"),
    ("_kti_row_options", "options += [(\"saved\", x, co, False) for x in ss]", "options += [(\"saved\", x, co, False) for x in ss[:1]]", "ro-ss-all"),
    ("_kti_row_options", "options.append((\"new\", lr, co, bu_here))", "options.append((\"new\", lr, co, False))", "ro-new-bu-here"),
    ("_kti_row_options", "if lr is not None:\n                        options.append", "if True:\n                        options.append", "ro-new-lib-none"),
    ("_kti_row_options", "first_unit = _kti_units(c, bg).get(named[0]) or named[0]", "first_unit = named[0]", "ro-first-unit-display"),
    ("_kti_row_options", "label = field_of[named[0]]", "label = field_of[named[-1]]", "ro-label-first"),
    ("_kti_row_options", "if len(targets) == 1 else \"%s names %d units\" % (label, len(targets))", "if len(named) == 1 else \"%s names %d units\" % (label, len(targets))", "ro-how-count"),
    ("_kti_row_options", "if not options:   # it names", "if False:   # it names", "ro-xnone"),
    ("_kti_row_options", "\"xnone\", how, first_unit", "\"xnone\", how, named[0]", "ro-xnone-unit"),
    ("_kti_row_options", "\"info|%s\" % rk_used)", "\"info|%s\" % base_key)", "ro-xnone-gkey"),
    ("_kti_row_options", "if me is not None and (roots or base_key in c[\"roots\"] or _kpi_key(_bu_root(r[\"base_name\"])) in c[\"roots\"]):",
     "if me is not None and (roots or base_key in c[\"roots\"]):", "ro-xgroup-root"),
    ("_kti_row_options", "if me is not None and (roots or", "if (roots or", "ro-xgroup-me"),
    ("_kti_row_options", "f = b2 != bg and _kti_named_in(r, [d2, co2])", "f = _kti_named_in(r, [d2, co2])", "ro-xgroup-other-group"),
    ("_kti_row_options", "_kti_named_in(r, [d2, co2])", "_kti_named_in(r, [d2])", "ro-xgroup-hris"),
    ("_kti_row_options", "\"info|%s\" % (roots[0] if roots else base_key))", "\"info|%s\" % base_key)", "ro-xgroup-gkey"),
    ("_kti_row_options", "s, how0, alias_of = cand.get(base_key), None, None", "s, how0, alias_of = None, None, None", "ro-own-name"),
    ("_kti_row_options", "how0 = \"focus\" if r[\"focus\"] else \"name\"", "how0 = \"name\"", "ro-own-focus-how"),
    ("_kti_row_options", "elif al is not None and _kpi_key(al[\"into_name\"]) in cand:", "elif False:", "ro-own-alias"),
    ("_kti_row_options", "item[\"alias_of\"] = alias_of", "pass", "ro-alias-of"),
    ("_kti_row_options", "if base_key not in c[\"bu_names\"][r[\"subject_id\"]]:\n                return None", "if False:\n                return None", "ro-bu-names"),
    ("_kti_row_options", "if r[\"subject_id\"] not in c[\"bu_names\"]:", "if True:", "ro-bu-names-cache"),
    ("_kti_row_options", "if me is not None and lr is not None and not any(", "if lr is not None and not any(", "ro-lib-me"),
    ("_kti_row_options", "and not any(x[\"company\"] == own_co for x in by_root.get((bg, rk0), [])):", ":", "ro-lib-variant-exists"),
    ("_kti_row_options", "rk0 = _kpi_key(_bu_root(r[\"base_name\"]))", "rk0 = base_key", "ro-lib-rk0"),
    ("_kti_row_options", "held = {b for n, (_w, b) in c[\"after\"].get(r[\"subject_id\"], {}).items() if n != r[\"kpi_name\"]}",
     "held = {b for n, (_w, b) in c[\"after\"].get(r[\"subject_id\"], {}).items()}", "ro-held-self"),
    ("_kti_row_options", "total = float(sum(w for n, (w, _b) in c[\"after\"].get(r[\"subject_id\"], {}).items() if n != r[\"kpi_name\"]))",
     "total = float(sum(w for n, (w, _b) in c[\"after\"].get(r[\"subject_id\"], {}).items()))", "ro-total-self"),
    ("_kti_row_options", "w = _bu_kpi_weight(x, person, {\"weightage\": r[\"weightage\"]})", "w = _bu_kpi_weight(x, person, None)", "ro-weight-line"),
    ("_kti_row_options", "renamed = _kpi_key(r[\"kpi_name\"]) != _kpi_key(x[\"kpi_name\"])", "renamed = True", "ro-renamed"),
    ("_kti_row_options", "why = (\"closed\" if not c.get(\"open\") else", "why = (\"closed\" if False else", "ro-why-closed"),
    ("_kti_row_options", "else \"locked\" if r[\"existing_id\"] and _bu_line_locked(db, r[\"existing_id\"])", "else \"locked\" if _bu_line_locked(db, r[\"existing_id\"])", "ro-why-locked-id"),
    ("_kti_row_options", "else \"locked\" if r[\"existing_id\"] and _bu_line_locked(db, r[\"existing_id\"])", "else \"locked\" if False", "ro-why-locked"),
    ("_kti_row_options", "else \"rule\" if not (_bu_kpi_covers(x, person) or x[\"carriers\"] in (\"pick\", \"holders\"))", "else \"rule\" if not _bu_kpi_covers(x, person)", "ro-why-rule-carriers"),
    ("_kti_row_options", "else \"rule\" if not (_bu_kpi_covers(x, person) or", "else \"rule\" if not (", "ro-why-rule-covers"),
    ("_kti_row_options", "else \"band\" if w is None", "else \"band\" if False", "ro-why-band"),
    ("_kti_row_options", "else \"clash\" if renamed and (r[\"subject_id\"], _kpi_key(x[\"kpi_name\"])) in c[\"holds\"] else None)", "else \"clash\" if renamed else None)", "ro-why-clash-holds"),
    ("_kti_row_options", "text = _KTI_BU_WHY.get(why, \"\")", "text = \"\"", "ro-why-text"),
    ("_kti_row_options", "else:\n                w = r[\"weightage\"]\n                if r[\"existing_id\"] and _bu_line_locked(db, r[\"existing_id\"]):",
     "else:\n                w = r[\"weightage\"]\n                if False:", "ro-guest-locked"),
    ("_kti_row_options", "gw = _bu_guest_refusal(db, me, period, x, person, r[\"weightage\"], held, total)", "gw = _bu_guest_refusal(db, me, period, x, person, r[\"weightage\"], held, 0.0)", "ro-guest-total"),
    ("_kti_row_options", "gw = _bu_guest_refusal(db, me, period, x, person, r[\"weightage\"], held, total)", "gw = _bu_guest_refusal(db, me, period, x, person, r[\"weightage\"], set(), total)", "ro-guest-held"),
    ("_kti_row_options", "why = (\"xclash\" if \"already carry\" in gw else \"xrefused\") if gw else None", "why = \"xrefused\" if gw else None", "ro-guest-clash"),
    ("_kti_row_options", "text = (gw + \" It goes in as their own line.\") if gw else \"\"", "text = gw", "ro-guest-text"),
    ("_kti_row_options", "\"disabled\": bool(why), \"why\": why", "\"disabled\": False, \"why\": why", "ro-opt-disabled"),
    ("_kti_row_options", "\"disabled\": bool(c[\"new_why\"]), \"why\": \"xcycle\" if c[\"new_why\"] else None", "\"disabled\": False, \"why\": \"xcycle\" if c[\"new_why\"] else None", "ro-new-disabled"),
    ("_kti_row_options", "(c[\"new_why\"] + \" It goes in as their own line.\") if c[\"new_why\"] else \"\"", "c[\"new_why\"]", "ro-new-text"),
    ("_kti_row_options", "\"own_unit\": co == own_co, \"disabled\": bool(c[\"new_why\"])", "\"own_unit\": True, \"disabled\": bool(c[\"new_why\"])", "ro-new-own-unit"),
    ("_kti_row_options", "\"gkey\": \"new|%s|%s|%s\" % (bg, co, _kpi_key(x[\"kpi_name\"]))", "\"gkey\": \"new|%s|%s|%s\" % (bg, co, x[\"kpi_name\"])", "ro-new-gkey"),
    ("_kti_row_options", "\"weight\": r[\"weightage\"],\n                   \"gkey\"", "\"weight\": None,\n                   \"gkey\"", "ro-new-weight"),
    ("_kti_row_options", "one = len(item[\"options\"]) == 1", "one = True", "ro-one"),
    ("_kti_row_options", "(\"bu\" if opt[\"kind\"] == \"saved\" else \"new\") if one else (", "(\"bu\" if opt[\"kind\"] == \"saved\" else \"new\") if one or True else (", "ro-values"),
    ("_kti_row_options", "\"bu:%d\" % opt[\"setup_id\"] if opt[\"kind\"] == \"saved\" else \"new:%s\" % opt[\"co\"]", "\"bu:%d\" % opt[\"setup_id\"] if opt[\"kind\"] == \"saved\" else \"new\"", "ro-value-new"),
    ("_kti_row_options", "free = [o for o in item[\"options\"] if not o[\"disabled\"]]", "free = item[\"options\"]", "ro-free"),
    ("_kti_row_options", "kind=\"new\" if first[\"kind\"] == \"new\" else (\"own\" if first[\"own_unit\"] else \"other\")", "kind=\"new\" if first[\"kind\"] == \"new\" else \"other\"", "ro-kind-own"),
    ("_kti_row_options", "gkey=first[\"gkey\"] if first[\"kind\"] == \"new\" else \"s|%d\" % first[\"setup_id\"]", "gkey=\"s|%d\" % (first[\"setup_id\"] or 0)", "ro-gkey"),
    ("_kti_row_options", "same=_kti_same_scale(r, s0) and (r[\"unit\"] or \"\") == (s0[\"unit\"] or \"\")", "same=_kti_same_scale(r, s0)", "ro-same-unit"),
    ("_kti_row_options", "same=_kti_same_scale(r, s0) and", "same=True and", "ro-same-scale"),
    ("_kti_row_options", "\"theirs, from the file\" if not first[\"own_unit\"] else", "\"theirs, from the file\" if first[\"own_unit\"] else", "ro-weight-rule-theirs"),
    ("_kti_row_options", "\"each person's own\" if s0[\"weight_mode\"] == \"own\" else \"by grade band\" if s0[\"weight_mode\"] == \"grade\"", "\"each person's own\" if s0[\"weight_mode\"] == \"own\" else \"by grade band\" if False", "ro-weight-rule-grade"),
    ("_kti_row_options", "else \"%g%% for all\" % (s0[\"weight\"] or 0)", "else \"%g%% for all\" % (s0[\"weight\"])", "ro-weight-rule-none"),
    ("_kti_row_options", "unit_weight=first[\"weight\"]", "unit_weight=None", "ro-unit-weight"),
    ("_kti_row_options", "unit_target=_kti_scale_text(s0, s0[\"unit\"])", "unit_target=_kti_scale_text(r, r[\"unit\"])", "ro-unit-target"),
    ("_kti_row_options", "weight_rule=\"each person's own, from the file\", unit_weight=None", "weight_rule=\"\", unit_weight=None", "ro-new-weight-rule"),
    ("_kti_row_options", "item[\"rec\"] = free[0][\"value\"] if one and free else None", "item[\"rec\"] = free[0][\"value\"] if free else None", "ro-rec-one"),
    ("_kti_row_options", "item[\"status\"] = \"decide\" if free else \"info\"", "item[\"status\"] = \"decide\"", "ro-status"),
    ("_kti_row_options", "item[\"why\"], item[\"why_text\"] = (None, \"\") if free else (first[\"why\"], first[\"why_text\"])", "item[\"why\"], item[\"why_text\"] = (None, \"\")", "ro-why"),
    ("_kti_row_options", "if \"Description\" in how or \"Focus\" in how:", "if \"Description\" in how:", "ro-snippet-focus"),
    ("_kti_row_options", "if \"Description\" in how or \"Focus\" in how:", "if \"Focus\" in how:", "ro-snippet-description"),
    ("_kti_row_options", "(r.get(\"description\") if \"Description\" in how else r.get(\"focus\")) or \"\"", "(r.get(\"description\") if \"Focus\" in how else r.get(\"focus\")) or \"\"", "ro-snippet-field"),
    ("_kti_row_options", "\" \".join(str((r.get(\"description\")", "\"\".join(str((r.get(\"description\")", "ro-snippet-fold"),
    ("_kti_row_options", "\"existing_id\": r[\"existing_id\"]}", "\"existing_id\": None}", "ro-existing-id"),
    ("_kti_row_options", "\"unit\": display_company(bg, own_co), \"unit_co\": own_co,", "\"unit\": own_co, \"unit_co\": own_co,", "ro-item-unit-display"),
    ("_kti_row_options", "\"file_target\": _kti_scale_text(r, r[\"unit\"]), \"weight\": r[\"weightage\"]", "\"file_target\": \"\", \"weight\": r[\"weightage\"]", "ro-file-target"),
    ("_kti_row_options", "\"key\": \"%s|%s\" % (r[\"eid\"], r[\"kpi_name\"])", "\"key\": r[\"eid\"]", "ro-item-key"),
    # _kti_bu_matches
    ("_kti_bu_matches", "rows = [r for r in chk[\"valid\"] if not r[\"skip\"]]", "rows = list(chk[\"valid\"])", "bm-skip"),
    ("_kti_bu_matches", "    if not rows:\n        return out", "    if False:\n        return out", "bm-empty"),
    ("_kti_bu_matches", "c[\"open\"] = is_open", "c[\"open\"] = True", "bm-open"),
    ("_kti_bu_matches", "if got is None:\n            continue", "if False:\n            continue", "bm-none"),
    ("_kti_bu_matches", "(out[\"items\"] if got[0] == \"item\" else out[\"library_only\"])", "(out[\"items\"] if got[0] != \"item\" else out[\"library_only\"])", "bm-library-only"),
    ("_kti_bu_matches", "if o[\"kind\"] == \"new\":\n                g = ", "if True:\n                g = ", "bm-new-only"),
    ("_kti_bu_matches", "\"bg\": by_key[(it[\"eid\"], it[\"kpi_name\"])][\"business_group\"]", "\"bg\": \"\"", "bm-group-bg"),
    ("_kti_bu_matches", "sg[\"n\"] += 1", "sg[\"n\"] = 1", "bm-sig-count"),
    ("_kti_bu_matches", "ts = sorted(sigs[gk].items(), key=lambda kv: (-kv[1][\"n\"], kv[0]))", "ts = sorted(sigs[gk].items(), key=lambda kv: (kv[1][\"n\"], kv[0]))", "bm-sig-sort-n"),
    ("_kti_bu_matches", "ts = sorted(sigs[gk].items(), key=lambda kv: (-kv[1][\"n\"], kv[0]))", "ts = sorted(sigs[gk].items(), key=lambda kv: (-kv[1][\"n\"], kv[0]), reverse=True)", "bm-sig-sort-id"),
    ("_kti_bu_matches", "\"%s · %d line%s\" % (_kti_scale_text(t[\"row\"], t[\"row\"][\"unit\"]), t[\"n\"], \"\" if t[\"n\"] == 1 else \"s\")", "\"%s · %d lines\" % (_kti_scale_text(t[\"row\"], t[\"row\"][\"unit\"]), t[\"n\"])", "bm-line-plural"),
    ("_kti_bu_matches", "\"scale\": _kti_scale_text(t[\"row\"], t[\"row\"][\"unit\"])", "\"scale\": \"\"", "bm-target-scale"),
    ("_kti_bu_matches", "g[\"default\"] = ts[0][0] if ts and (len(ts) == 1 or ts[0][1][\"n\"] > ts[1][1][\"n\"]) else None", "g[\"default\"] = ts[0][0] if ts else None", "bm-default-tie"),
    ("_kti_bu_matches", "(len(ts) == 1 or ts[0][1][\"n\"] > ts[1][1][\"n\"])", "(len(ts) == 1 or ts[0][1][\"n\"] >= ts[1][1][\"n\"])", "bm-default-strict"),
    ("_kti_bu_matches", "{\"own\": 0, \"other\": 1, \"new\": 2, \"info\": 3}[x[\"kind\"]]", "{\"own\": 0, \"other\": 1, \"new\": 3, \"info\": 2}[x[\"kind\"]]", "bm-sort-kind"),
    ("_kti_bu_matches", "x[\"target_unit\"] or x[\"unit\"] or \"\"", "x[\"unit\"] or \"\"", "bm-sort-unit"),
    ("_kti_bu_matches", "_kpi_key(x[\"setup_name\"]), x[\"eid\"]))", "x[\"eid\"]))", "bm-sort-name"),
    ("_kti_bu_matches", "_kpi_key(x[\"setup_name\"]), x[\"eid\"]))", "_kpi_key(x[\"setup_name\"])))", "bm-sort-eid"),
    ("_kti_bu_matches", "is_open, note = _bu_kpi_state(db, period)", "is_open, note = True, None", "bm-state"),
    ("_kti_bu_matches", "\"new_groups\": {}, \"open\": is_open, \"note\": note}", "\"new_groups\": {}, \"open\": is_open, \"note\": None}", "bm-note"),
    # pure helpers run by the step (slice 8 rules, hit again through this path)
    ("_kti_pick_setup", "return exact[:1]\n    root =", "return exact\n    root =", "ps-exact-one"),
    ("_kti_lib_row", "here.sort(key=lambda x: x[\"id\"])", "here.sort(key=lambda x: -x[\"id\"])", "lib-template-first"),
    # Opus review fixes (11 Dec): blank-company units, and guards the first sweep had no case for
    ("_kti_units", "if (co or \"\").strip()}", "if co}", "units-blank"),
    ("_kti_row_options", "if (x[1] or \"\").strip()}", "if x[1]}", "ro-xgroup-blank"),
    ("_kti_row_options", "key=lambda x: (display_company(x[0], x[1]) or \"\").lower())", "key=lambda x: (x[1] or \"\").lower())", "xg-sort"),
    ("_kti_row_options", "sorted(by_root.get((bg, rk_used), []), key=lambda x: _kpi_key(x[\"kpi_name\"]))", "by_root.get((bg, rk_used), [])", "ps-sorted"),
    ("_kti_row_options", "for t in (display_company(bg, co), co)) for co in targets)]", "for t in (co,)) for co in targets)]", "var-display"),
    ("_kti_row_options", "_kti_lib_row(c[\"libs\"], bg, rk_used, co)", "_kti_lib_row(c[\"libs\"], bg, base_key, co)", "lib-rk-used"),
)

# Equivalent mutants: no output of any case can move, each with the reason (the derive result is asserted unchanged below).
EQUIVALENT = (
    # ctx-order-company: by_unit is keyed per company and every reader filters by company, so the cross-company row order is never seen
    # _kti_qualifier("") is "" and _kti_names(<anything>, "") is False, so the root's empty qualifier already fails `all(any(...))`
    # alias into_name is never empty (the library refuses it), so `alias_of or <setup name>` always takes alias_of
    # first["kind"] == "saved" means options[0] is the first saved option: the `next(...)` finds that same row
    # terms only feed `any(...)`, so a duplicate term changes nothing
    # pm_kpi_targets.weightage is REAL NOT NULL in OneHR, so `weightage or 0` only ever sees a number: the `or 0` changes nothing (the two weight-none mutants)
    ("_kti_ctx", "ORDER BY company, kpi_name", "ORDER BY company DESC, kpi_name", "ctx-order-company"),
    ("_kti_row_options", "and _kti_qualifier(x[\"kpi_name\"]) and all(", "and all(", "ro-variants-qualifier"),
    ("_kti_row_options", "\"alias\": \"Library alias of %s\" % (alias_of or s[\"kpi_name\"])", "\"alias\": \"Library alias of %s\" % s[\"kpi_name\"]", "ro-alias-words"),
    ("_kti_row_options", "s0 = next(x for k, x, co, _b in options if k == \"saved\")", "s0 = options[0][1]", "ro-s0"),
    ("_kti_unit_terms", "t.lower() not in seen", "True", "terms-dedup"),
    ("_kti_classify", "\"%g%%\" % (t[\"weightage\"] or 0)", "\"%g%%\" % (t[\"weightage\"])", "cl-weight-old-none"),
    ("_kti_ctx", "after.setdefault(sid, {})[n] = (t[\"weightage\"] or 0,", "after.setdefault(sid, {})[n] = (t[\"weightage\"],", "ctx-after-weight-none"),
)


@unittest.skipUnless(HAVE, "OneHR checkout absent")
class MidYear13a(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = mod.load(REPO)

    def test_fixture_rederives_exactly(self):
        self.assertEqual(mod.derive(self.src, DOC), EXPECTED)
        self.assertEqual(mod.provenance(self.src), FIXTURE["provenance"])

    def test_case_count(self):
        self.assertEqual(len(CASES), 193)

    def test_equivalent_mutants_move_nothing(self):
        for name, old, new, guard in EQUIVALENT:
            with self.subTest(guard=guard):
                self.assertEqual(mod.derive(self.src, DOC, (name, old, new)), EXPECTED)

    def test_every_guard_is_falsified(self):
        for name, old, new, guard in MUTANTS:
            with self.subTest(name=name, guard=guard):
                try:
                    got = mod.derive(self.src, DOC, (name, old, new))
                    moved = [i for i in EXPECTED if got[i] != EXPECTED[i]]
                except (KeyError, TypeError, AttributeError, ValueError, IndexError, sqlite3_error()):
                    moved = ["raised"]   # a crash on a case is a catch too
                self.assertTrue(moved, "mutant %s not caught" % guard)


def sqlite3_error():
    import sqlite3
    return sqlite3.Error
