#!/usr/bin/env python3
"""Mid-Year slice 13d TS mutant sweep. Each mutant swaps ONE exact text in the port (or in slice 8's model, whose helpers the 13d cases also
replay), runs test/onehr-midyear-13d.test.ts, restores the file in `finally`, and must see its NAMED case fail. EQUIVALENT entries carry the
exact before/after text and a proof, and must leave the whole file green. The names match tests/test_midyear_13d.py's guard labels.
Run: python3 scripts/onehr-parity/sweep_midyear_13d.py [--only name,name]   (from the repo root; ~2 s a mutant)"""
import json
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
VIEW = "packs/performance/onehr/midyear-kpi-import-view.ts"
MODEL = "packs/performance/onehr/midyear-kpi-import-model.ts"
TEST = "test/onehr-midyear-13d.test.ts"
MUT = []


def M(f, old, new, name, case):
    MUT.append((f, old, new, name, case))


V, X = VIEW, MODEL
# ---- ktiLoad
M(V, "if (st === null || !pyTruthy(period)) return null;", "if (st === null) return null;", "load-no-period", "load-no-period")
M(V, "if (st === null || !pyTruthy(period)) return null;", "if (!pyTruthy(period)) return null;", "load-no-staged", "load-no-file")
M(V, "if (nz(meta.cycle_id) !== (period as Rec).id) return null;", "if (false) return null;", "load-cycle", "load-other-cycle")
M(V, "if (nz(meta.cycle_id) !== (period as Rec).id) return null;",
  "if (!Object.hasOwn(meta, 'cycle_id')) throw new KeyError('c');\n  if (meta.cycle_id !== (period as Rec).id) return null;", "load-cycle-get", "load-cycle-missing")
M(V, "    if (!Object.hasOwn(meta, 'filename')) throw new KeyError('filename'); // meta[\"filename\"]\n", "", "load-filename-key", "load-no-filename")
M(V, "catch {\n    return null; // it was read once at step 1\n  }", "catch (e) {\n    if (e instanceof KeyError) throw e;\n    return null;\n  }", "load-except-narrow", "load-no-filename")
M(V, "h.check(me, period as Rec, records)", "h.check(me, period as Rec, [])", "load-check-records", "load-ok")
M(V, "h.classify(period as Rec, chk)", "h.classify(period as Rec, {})", "load-classify-chk", "load-ok")
M(V, "h.quality(period as Rec, chk, cls)", "h.quality(period as Rec, chk, {} as Classification)", "load-quality-cls", "load-ok")
M(V, "h.buMatches(period as Rec, chk, cls, me)", "h.buMatches(period as Rec, chk, cls, undefined as never)", "load-matches-me", "load-ok")
M(V, "return [meta, chk, cls, q, m];", "return [meta, chk, cls, m, q];", "load-return-order", "load-ok")
# ---- slice 8: fingerprint
FR = "[r.eid, r.kpi_name, r.existing_id, r.skip, r.changes]"
for nm, new in (("changes", "[r.eid, r.kpi_name, r.existing_id, r.skip]"), ("existing", "[r.eid, r.kpi_name, r.skip, r.changes]"),
                ("name", "[r.eid, r.existing_id, r.skip, r.changes]"), ("eid", "[r.kpi_name, r.existing_id, r.skip, r.changes]"),
                ("skip", "[r.eid, r.kpi_name, r.existing_id, r.changes]")):
    M(X, FR, new, "fp-" + nm, "fp-basic")
IH = "[i.key, i.setup_id, i.status, i.why,"
M(X, IH, "[i.key, i.status, i.why,", "fp-setup-id", "fp-basic")
M(X, IH, "[i.setup_id, i.status, i.why,", "fp-key", "fp-basic")
M(X, IH, "[i.key, i.setup_id, i.why,", "fp-status", "fp-basic")
M(X, IH, "[i.key, i.setup_id, i.status,", "fp-why", "fp-basic")
OP = "[o.value, o.setup_id, o.co, o.disabled]"
M(X, OP, "[o.value, o.setup_id, o.co]", "fp-disabled", "fp-basic")
M(X, OP, "[o.value, o.co, o.disabled]", "fp-option-setup", "fp-basic")
M(X, OP, "[o.value, o.setup_id, o.disabled]", "fp-option-co", "fp-basic")
M(X, OP, "[o.setup_id, o.co, o.disabled]", "fp-option-value", "fp-basic")
M(X, "((i.options ?? []) as Rec[]).map((o) => [o.value", "(i.options as Rec[]).map((o) => [o.value", "fp-options-default", "fp-item-no-options")
M(X, "Object.values((pyTruthy(m.new_groups) ? m.new_groups : {}) as Rec)", "Object.values(m.new_groups as Rec)", "fp-groups-default", "fp-no-new-groups-key")
GH = "[g.gkey, g.why, (g.targets as Rec[]).map((t) => [t.id, t.n])]"
M(X, GH, "[g.why, (g.targets as Rec[]).map((t) => [t.id, t.n])]", "fp-gkey", "fp-basic")
M(X, GH, "[g.gkey, (g.targets as Rec[]).map((t) => [t.id, t.n])]", "fp-group-why", "fp-basic")
M(X, GH, "[g.gkey, g.why, (g.targets as Rec[]).map((t) => [t.id])]", "fp-target-n", "fp-basic")
M(X, GH, "[g.gkey, g.why, (g.targets as Rec[]).map((t) => [t.n])]", "fp-target-id", "fp-basic")
# ---- slice 8: choice
M(X, "if (v === 'own') return { kind: 'own', value: 'own' };", "if (v === 'Own') return { kind: 'own', value: 'own' };", "choice-own-text", "choice-all")
M(X, "if (v === 'own') return { kind: 'own', value: 'own' };", "if (v === 'own') return { kind: 'own', value: 'x' };", "choice-own-value", "choice-all")
M(X, "o.value === v && !pyTruthy(o.disabled)", "o.value === v", "choice-disabled", "choice-all")
M(X, "o.value === v && !pyTruthy(o.disabled)", "!pyTruthy(o.disabled)", "choice-value", "choice-all")
M(X, "((it.options ?? []) as Rec[]).find", "(it.options as Rec[]).find", "choice-options-default", "choice-all")
# ---- slice 8: choice label
M(X, "ch === undefined) return '';", "ch === undefined) return '-';", "label-none", "label-all")
M(X, "return 'Their own';", "return 'Own';", "label-own", "label-all")
M(X, "if (ch.kind === 'own') return 'Their own';", "if (ch.kind !== 'own') return 'Their own';", "label-own-branch", "label-all")
M(X, "A new BU KPI for ${pyStr(ch.unit)}", "A new BU KPI for ${pyStr(ch.co)}", "label-new-unit", "label-all")
M(X, "if (ch.kind === 'new') return `A new", "if (ch.kind !== 'new') return `A new", "label-new-branch", "label-all")
M(X, "return pyTruthy(ch.own_unit) ? 'The unit\\'s BU KPI'", "return !pyTruthy(ch.own_unit) ? 'The unit\\'s BU KPI'", "label-own-unit", "label-all")
# ---- slice 8: new plan
M(X, "if (ch === null || ch.kind !== 'new') continue;", "if (ch.kind !== 'new') continue;", "plan-none", "plan-undecided-line")
M(X, "const dec = decisions ?? {};\n  const plan = new Map", "const dec = decisions as Rec;\n  const plan = new Map", "plan-decisions-none", "plan-none-decisions")
M(X, "const groups: Rec = pyTruthy(m.new_groups) ? m.new_groups : {};", "const groups: Rec = m.new_groups;", "plan-new-groups-none", "plan-new-groups-none")
M(X, "if (g === null || g === undefined) continue;", "", "plan-group-gone", "plan-group-missing")
M(X, "it.unit_co === g.co ? 'holders' : 'guests'", "it.unit_co !== g.co ? 'holders' : 'guests'", "plan-holders", "plan-holder-guest")
M(X, "it.unit_co === g.co ? 'holders' : 'guests'", "'holders'", "plan-guests", "plan-holder-guest")
M(X, "dget(dec, `target|${pg.gkey}`)", "dget(dec, `target|${pg.co}`)", "plan-pick-key", "plan-picked-target")
M(X, "const t = pyTruthy(a) ? a : byId.get(pg.default);", "const t = byId.get(pg.default);", "plan-pick", "plan-picked-target")
M(X, "const t = pyTruthy(a) ? a : byId.get(pg.default);", "const t = a;", "plan-default", "plan-holder-guest")
M(X, "pg.target_id = t ? t.id : null;", "pg.target_id = t ? t.id : 0;", "plan-target-id-none", "plan-tie-unpicked")
M(X, "pg.target_text = t ? t.scale : '';", "pg.target_text = t ? t.text : '';", "plan-target-text", "plan-holder-guest")
M(X, "pg.target_text = t ? t.scale : '';", "pg.target_text = t ? t.scale : null;", "plan-target-text-empty", "plan-tie-unpicked")
M(X, "cmp((a.unit || '').toLowerCase(), (b.unit || '').toLowerCase())", "cmp((a.unit || ''), (b.unit || ''))", "plan-sort-lower-unit", "plan-sorted")
M(X, "cmp((a.kpi || '').toLowerCase(), (b.kpi || '').toLowerCase()))", "cmp((a.kpi || ''), (b.kpi || '')))", "plan-sort-lower-kpi", "plan-sorted-kpi")
M(X, "return [...plan.values()].sort((a, b) => cmp((a.unit || '').toLowerCase(), (b.unit || '').toLowerCase()) || cmp((a.kpi || '').toLowerCase(), (b.kpi || '').toLowerCase()));",
  "return [...plan.values()].sort((a, b) => cmp((a.kpi || '').toLowerCase(), (b.kpi || '').toLowerCase()) || cmp((a.unit || '').toLowerCase(), (b.unit || '').toLowerCase()));",
  "plan-sort-order", "plan-sort-unit-before-kpi")
# ---- slice 8: undecided
M(X, "i.status === 'decide' && ktiChoice(i, dget(dec, i.key)) === null", "ktiChoice(i, dget(dec, i.key)) === null", "undecided-status", "undecided-all")
M(X, "i.status === 'decide' && ktiChoice(i, dget(dec, i.key)) === null", "i.status === 'decide' && dget(dec, i.key) === null", "undecided-open-option", "undecided-all")
M(X, "filter((g) => g.target === null)", "filter((g) => g.target !== null)", "undecided-target", "undecided-all")
M(X, "key: `target|${g.gkey}`, kind: 'target'", "key: `target|${g.co}`, kind: 'target'", "undecided-target-key", "undecided-all")
M(X, "return [...left, ...ktiNewPlan(m, dec)", "return [...ktiNewPlan(m, dec)", "undecided-left", "undecided-all")
M(X, "const dec = decisions ?? {};\n  const left", "const dec = {};\n  const left", "undecided-decisions", "undecided-all")
# ---- slice 8: routing
RS = "for (const r of chk.valid as Rec[]) {\n    if (pyTruthy(r.skip)) continue;\n    if (!people.has(r.subject_id))"
M(X, "if (pyTruthy(r.skip)) continue;\n    if (!people.has(r.subject_id))", "if (false) continue;\n    if (!people.has(r.subject_id))", "routing-skip", "routing-mix")
M(X, RS, "for (const r0 of chk.valid as Rec[]) {\n    const r = { ...r0, subject_id: 0 };\n    if (pyTruthy(r.skip)) continue;\n    if (!people.has(r.subject_id))", "routing-subject-key", "routing-mix")
M(X, "name: r.subject_name, n: 0, lm: 0", "name: r.subject_name, n: 1, lm: 0", "routing-n-start", "routing-mix")
M(X, "p.n += 1;", "p.n += 2;", "routing-n", "routing-mix")
M(X, "p[r.route] += 1;", "p.lm += 1;", "routing-route", "routing-mix")
M(X, "if (r.route === 'matrix' && !p.mm.includes(r.moderator_name))", "if (r.route === 'matrix')", "routing-mm-dedupe", "routing-mix")
M(X, "if (r.route === 'matrix' && !p.mm.includes(r.moderator_name))", "if (!p.mm.includes(r.moderator_name))", "routing-mm-matrix", "routing-mix")
M(X, "all.filter((p) => p.matrix).sort((a, b) => cmp(a.eid, b.eid))", "all.filter((p) => p.matrix).sort((a, b) => cmp(a.name, b.name))", "routing-sort", "routing-sort-by-eid-not-name")
M(X, "all.filter((p) => p.matrix).sort((a, b) => cmp(a.eid, b.eid))", "all.filter((p) => p.matrix)", "routing-sort-none", "routing-mix")
M(X, "all.filter((p) => p.matrix).sort", "all.filter((p) => p.lm).sort", "routing-split-filter", "routing-mix")
M(X, "plain_n: all.filter((p) => !p.matrix).length", "plain_n: all.length", "routing-plain", "routing-mix")
M(X, "split: split.slice(0, 30), split_n: split.length", "split: split.slice(0, 29), split_n: split.length", "routing-cap", "routing-split-capped")
M(X, "split: split.slice(0, 30), split_n: split.length", "split: split, split_n: split.length", "routing-cap-none", "routing-split-capped")
M(X, "split: split.slice(0, 30), split_n: split.length", "split: split.slice(0, 30), split_n: split.slice(0, 30).length", "routing-split-n", "routing-split-capped")
M(X, "lm_lines: sum('lm')", "lm_lines: split.reduce((s, p) => s + p.lm, 0)", "routing-lm", "routing-mix")
M(X, "matrix_lines: sum('matrix')", "matrix_lines: split.slice(0, 30).reduce((s, p) => s + p.matrix, 0)", "routing-matrix", "routing-split-capped")
M(X, "none_lines: sum('none')", "none_lines: split.reduce((s, p) => s + p.none, 0)", "routing-none", "routing-mix")
M(X, "chair_lines: sum('chair')", "chair_lines: split.reduce((s, p) => s + p.chair, 0)", "routing-chair", "routing-mix")
# ---- slice 8: after
M(X, "cls.current.get(sid) ?? {}", "cls.current.get(String(sid) as never) ?? {}", "after-sid-int", "after-basic")
M(X, "names: new Set(Object.keys(cur))", "names: new Set()", "after-names", "after-basic")
M(X, "let p = out.get(sid);", "let p: Rec | undefined = undefined;", "after-person-once", "after-basic")
M(X, "if (r.skip === 'approved')", "if (r.skip === 'bu')", "after-approved", "after-skip-notes")
M(X, "left as it is (moderated)`", "left as it is`", "after-approved-text", "after-skip-notes")
M(X, "if (r.skip === 'bu') {", "if (r.skip === 'nr') {", "after-bu", "after-skip-notes")
M(X, "if (r.skip === 'nr') {", "if (r.skip === 'bu') {", "after-nr", "after-skip-notes")
M(X, "by their line manager)`); continue; }", "by their line manager)`); }", "after-nr-continues", "after-skip-notes")
M(X, "(the unit's BU KPI)`); continue; }", "(the unit's BU KPI)`); }", "after-bu-continues", "after-skip-notes")
M(X, "    p.names.add(r.kpi_name);\n", "", "after-names-add", "after-basic")
M(X, "p.weights.set(r.kpi_name, r.weightage);", "p.weights.set(r.kpi_name, (p.weights.get(r.kpi_name) ?? 0) + r.weightage);", "after-weight-replace", "after-basic")
M(X, "p[pyTruthy(r.existing_id) ? 'updated' : 'added'] += 1;", "p[pyTruthy(r.existing_id) ? 'added' : 'updated'] += 1;", "after-added-branch", "after-skip-notes")
M(X, "p[pyTruthy(r.existing_id) ? 'updated' : 'added'] += 1;", "p[pyTruthy(r.existing_id) ? 'updated' : 'added'] += 2;", "after-added-count", "after-basic")
M(X, "if (r.route === 'matrix') p.notes.push(", "if (r.route !== 'lm') p.notes.push(", "after-matrix", "after-routes-no-note")
M(X, "goes to ${pyStr(r.moderator_name)}", "goes to ${pyStr(r.subject_name)}", "after-matrix-name", "after-matrix-note")
M(X, "byItem.get(`${pyStr(r.eid)}|${pyStr(r.kpi_name)}`)", "byItem.get(`${pyStr(r.kpi_name)}|${pyStr(r.eid)}`)", "after-item-key", "after-join-own-unit")
M(X, "if (it && it.status === 'decide') {", "if (it) {", "after-item-status", "after-info-item")
M(X, "if (it && it.status === 'decide') {", "if (it!.status === 'decide') {", "after-item-missing", "after-basic")
M(X, "ch.kind === 'saved' && pyTruthy(ch.own_unit)) {", "ch.kind === 'saved') {", "after-own-unit", "after-guest-unit-from-option")
M(X, "joins ${pyStr(it.unit)}'s BU KPI`);", "joins ${pyStr(ch.unit)}'s BU KPI`);", "after-join-unit", "after-join-unit-spelled")
M(X, "if (ch.weight !== null && ch.weight !== undefined) p.weights", "if (pyTruthy(ch.weight)) p.weights", "after-join-weight-zero", "after-join-own-unit-no-weight")
M(X, "if (ch.weight !== null && ch.weight !== undefined) p.weights", "if (true) p.weights", "after-join-weight-none", "after-join-own-unit-no-weight")
M(X, "p.weights.set(r.kpi_name, ch.weight);", "p.weights.set(r.kpi_name, r.weightage);", "after-join-weight", "after-join-own-unit")
M(X, "} else if (ch !== null && ch.kind === 'saved') p.notes.push(", "} else if (ch !== null && ch.kind !== 'new') p.notes.push(", "after-guest-branch", "after-own")
M(X, "joins ${pyStr(ch.unit)}'s BU KPI as a guest", "joins ${pyStr(it.unit)}'s BU KPI as a guest", "after-guest-unit", "after-guest-unit-from-option")
M(X, "else if (ch !== null && ch.kind === 'new')", "else if (ch !== null && ch.kind !== 'own')", "after-new-branch", "after-unknown-option-kind")
M(X, "joins a new BU KPI for ${pyStr(ch.unit)}", "joins a new BU KPI for ${pyStr(it.unit)}", "after-new-unit", "after-new-unit-from-option")
M(X, "else if (ch !== null && ch.kind === 'own')", "else if (ch !== null)", "after-own-branch", "after-unknown-option-kind")
M(X, "stays their own line", "stays", "after-own-text", "after-own")
M(X, "bits.push(`${p.added} added`)", "bits.push(`${p.updated} added`)", "after-added-text", "after-skip-notes")
M(X, "if (p.updated) bits.push", "if (p.added) bits.push", "after-updated-if", "after-skip-notes")
M(X, "bits.push(`${p.updated} updated`)", "bits.push(`${p.added} updated`)", "after-updated-text", "after-name-replaces-weight")
M(X, "const total = raw < 0 ? -pyRound2(-raw) : pyRound2(raw);", "const total = Math.round(raw * 10) / 10;", "after-round", "after-weight-off")
M(X, "const total = raw < 0 ? -pyRound2(-raw) : pyRound2(raw);", "const total = raw;", "after-round-none", "after-weight-off")
M(X, "Math.abs(total - 100) > 0.005", "Math.abs(total - 100) > 0.05", "after-tolerance", "after-weight-off")
M(X, "says: (bits.length ? [bits.join(', '), ...p.notes] : p.notes).join(' · ')", "says: p.notes.join(' · ')", "after-says-bits", "after-basic")
M(X, "says: (bits.length ? [bits.join(', '), ...p.notes] : p.notes).join(' · ')", "says: [bits.join(', '), ...p.notes].join(' · ')", "after-says-empty-bits", "after-no-counts-notes-only")
M(X, "return res.sort((a, b) => cmp(a.eid, b.eid));", "return res;", "after-sort", "after-sorted-eid")
M(X, "return res.sort((a, b) => cmp(a.eid, b.eid));", "return res.sort((a, b) => cmp(b.name, a.name));", "after-sort-key", "after-weight-off")
# ---- ktiView
M(V, "valid.map((r) => [JSON.stringify([r.eid, r.kpi_name]), r])", "appl.map((r) => [JSON.stringify([r.eid, r.kpi_name]), r])", "view-row-of", "view-new-head-line-skipped-row")
M(V, "  if (got === null) return null;\n", "", "view-no-file", "view-no-file")
M(V, "const decisions: Rec = pyTruthy(meta.decisions) ? meta.decisions : {};", "const decisions: Rec = meta.decisions;", "view-decisions-none", "view-meta-decisions-none")
SQ = "const seenQ = !pyTruthy(chk.errors) && nz(meta.quality) === q.fingerprint;"
M(V, SQ, "const seenQ = nz(meta.quality) === q.fingerprint;", "view-errors", "view-errors-block-seen")
M(V, SQ, "const seenQ = !pyTruthy(chk.errors);", "view-quality-fp", "view-quality-step")
SC = "const seenC = seenQ && nz(meta.changes) === fp && ktiUndecided(m, decisions).length === 0;"
M(V, SC, "const seenC = nz(meta.changes) === fp && ktiUndecided(m, decisions).length === 0;", "view-seen-c-needs-q", "view-errors-block-seen")
M(V, SC, "const seenC = seenQ && ktiUndecided(m, decisions).length === 0;", "view-changes-fp", "view-changes-fp-moved")
M(V, SC, "const seenC = seenQ && nz(meta.changes) === fp;", "view-undecided", "view-undecided-blocks-apply")
M(V, "if (st === 'apply' && !seenC) st = 'changes';", "if (st === 'apply') st = 'changes';", "view-apply-gate", "view-apply-all")
M(V, "if (st === 'changes' && !seenQ) st = 'quality';", "if (st === 'changes') st = 'quality';", "view-changes-gate", "view-changes-step")
M(V, "const appl = valid.filter((r) => !pyTruthy(r.skip));", "const appl = valid;", "view-appl", "view-apply-all")
M(V, "byField.set(field, (byField.get(field) ?? 0) + 1);", "byField.set(field, 1);", "view-by-field", "view-apply-all")
M(V, "from: a, to: b }", "from: b, to: a }", "view-from-to", "view-apply-all")
M(V, ".sort((x, y) => y[1] - x[1])", ".sort((x, y) => x[1] - y[1])", "view-by-field-sort", "view-apply-all")
M(V, "changes: changes.slice(0, 12),", "changes: changes.slice(0, 11),", "view-changes-cap", "view-changes-capped")
M(V, "changes: changes.slice(0, 12),", "changes: changes,", "view-changes-cap-none", "view-changes-capped")
M(V, "n_changes: changes.length,", "n_changes: changes.slice(0, 12).length,", "view-n-changes", "view-changes-capped")
LF = "left: left.slice(0, 30), n_left: left.length,"
M(V, LF, "left: left.slice(0, 29), n_left: left.length,", "view-left-cap", "view-left-capped")
M(V, LF, "left: left, n_left: left.length,", "view-left-cap-none", "view-left-capped")
M(V, LF, "left: left.slice(0, 30), n_left: left.slice(0, 30).length,", "view-n-left", "view-left-capped")
M(V, "add: appl.filter((r) => !pyTruthy(r.existing_id)).length,", "add: valid.filter((r) => !pyTruthy(r.existing_id)).length,", "view-add", "view-apply-all")
M(V, "pyTruthy(r.existing_id) && pyTruthy(r.changes)).length,", "pyTruthy(r.existing_id)).length,", "view-update", "view-apply-all")
M(V, "pyTruthy(r.existing_id) && !pyTruthy(r.changes)).length,", "!pyTruthy(r.changes)).length,", "view-same", "view-apply-all")
M(V, "left: left.length, skipped:", "left: appl.filter((r) => pyTruthy(r.skip)).length, skipped:", "view-left-count", "view-apply-all")
M(V, "skipped: (chk.not_part as unknown[]).length", "skipped: (chk.errors as unknown[]).length", "view-skipped", "view-apply-all")
M(V, "people: new Set(appl.map((r) => r.subject_id)).size", "people: appl.length", "view-people", "view-counts")
M(V, "fid: `d_${sha1(item.key).slice(0, 10)}`", "fid: `d_${sha1(item.key).slice(0, 9)}`", "view-fid-len", "view-apply-all")
M(V, "sel: ch ? ch.value : (pyTruthy(item.rec) ? item.rec : '')", "sel: ch ? ch.value : item.rec", "view-sel-empty", "view-groups-all-kinds")
M(V, "sel: ch ? ch.value : (pyTruthy(item.rec) ? item.rec : '')", "sel: (pyTruthy(item.rec) ? item.rec : '')", "view-sel-choice", "view-groups-all-kinds")
M(V, "choice: ch ? ch.value : null,", "choice: null,", "view-choice", "view-apply-all")
M(V, "ch_label: ktiChoiceLabel(item, ch),", "ch_label: '',", "view-label", "view-apply-all")
M(V, "let g = byG.get(it.gkey);", "let g: Rec | undefined = undefined;", "view-group-reuse", "view-new-group-same-target")
M(V, "unit: it.target_unit, kpi: it.setup_name", "unit: it.unit, kpi: it.setup_name", "view-group-unit", "view-groups-all-kinds")
M(V, "target: it.unit_target, weight_rule: it.weight_rule,", "target: it.unit_target, weight_rule: '',", "view-group-weight-rule", "view-apply-all")
M(V, "target: it.unit_target,", "target: '',", "view-group-target", "view-apply-all")
M(V, "    g.lines.push(it);\n", "", "view-group-lines", "view-apply-all")
M(V, "Object.entries(pyTruthy(m.new_groups) ? (m.new_groups as Rec) : {})", "Object.entries({})", "view-new-groups", "view-groups-all-kinds")
M(V, "kind: 'new', unit: ng.unit, kpi: ng.kpi, target: ''", "kind: 'new', unit: ng.co, kpi: ng.kpi, target: ''", "view-new-head-unit", "view-new-group-no-line")
M(V, "{ gkey: gk, kind: 'new', unit", "{ gkey: gk, kind: 'own', unit", "view-new-head-kind", "view-new-group-no-line")
M(V, "unit: ng.unit, kpi: ng.kpi, target: ''", "unit: ng.unit, kpi: ng.unit, target: ''", "view-new-head-kpi", "view-new-group-no-line")
PK = "const picked = pyTruthy(dv as never) ? dv : ng.default;"
M(V, PK, "const picked = ng.default;", "view-picked", "view-new-target-picked")
M(V, "const dv = ids.includes(dk) ? dk : null;", "const dv = dk;", "view-picked-valid", "view-new-target-bad-pick")
M(V, PK, "const picked = dv;", "view-picked-default", "view-groups-undecided-sel")
M(V, "tid: `t_${sha1(gk).slice(0, 10)}`", "tid: `t_${sha1(gk).slice(0, 8)}`", "view-tid", "view-groups-all-kinds")
M(V, "used: planBy.has(gk)", "used: true", "view-used", "view-groups-undecided-sel")
M(V, "      if (picked === null || picked === undefined) { it.same_target = false; continue; } // a tie never reads the line's file row\n", "", "view-same-target-none", "view-tie-line-without-row")
M(V, "{ it.same_target = false; continue; }", "{ it.same_target = true; continue; }", "view-same-target-or", "view-new-target-tie")
KY = "[kindOrder(g.kind), lower(g.unit), lower(g.kpi)]"
M(V, KY, "[kindOrder(g.kind), (pyTruthy(g.unit) ? String(g.unit) : ''), lower(g.kpi)]", "view-sort-unit-lower", "view-groups-sort-case-unit")
M(V, KY, "[kindOrder(g.kind), lower(g.unit), (pyTruthy(g.kpi) ? String(g.kpi) : '')]", "view-sort-kpi-lower", "view-groups-sort-case-kpi")
M(V, "{ own: 0, other: 1, new: 2, info: 3 }", "{ own: 0, other: 2, new: 1, info: 3 }", "view-sort-kind", "view-groups-all-kinds")
M(V, "x[0] - y[0] || cpCmp(x[1], y[1]) || cpCmp(x[2], y[2])", "x[0] - y[0] || cpCmp(x[2], y[2]) || cpCmp(x[1], y[1])", "view-sort-order", "view-groups-sort-case")
M(V, "g.gid = `g${i + 1}`;", "g.gid = `g${i}`;", "view-gid-start", "view-apply-all")
M(V, "  groups.forEach((g, i) => { g.gid = `g${i + 1}`; });\n", "", "view-gid-renumber", "view-groups-all-kinds")
M(V, "const nDecide = items.filter((i) => i.status === 'decide').length;", "const nDecide = items.length;", "view-n-decide", "view-groups-all-kinds")
M(V, "ktiUndecided(m, decisions).filter((i) => i.kind !== 'target')", "ktiUndecided(m, decisions)", "view-n-open", "view-undecided-target-not-line")
M(V, "const nDone = nDecide - nOpen.length;", "const nDone = nDecide;", "view-n-done", "view-quality-step")
M(V, "items.filter((i) => i.status === 'decide').map((i) => ktiChoice", "items.map((i) => ktiChoice", "view-chs-status", "view-info-item-decision-not-counted")
M(V, "c.kind === 'saved' && pyTruthy(c.own_unit)).length", "c.kind === 'saved').length", "view-to-bu", "view-groups-all-kinds")
M(V, "c.kind === 'saved' && !pyTruthy(c.own_unit)).length", "c.kind === 'saved').length", "view-to-x", "view-apply-all")
M(V, "const toNew = chs.filter((c) => c.kind === 'new').length;", "const toNew = chs.filter((c) => c.kind !== 'own').length;", "view-to-new", "view-apply-all")
M(V, "const nOwn = chs.filter((c) => c.kind === 'own').length;", "const nOwn = chs.filter((c) => c.kind !== 'new').length;", "view-n-own", "view-apply-all")
M(V, "const after = st === 'apply' ? ktiAfter(chk, cls, m, decisions) : [];", "const after = ktiAfter(chk, cls, m, decisions);", "view-after-step", "view-quality-step")
AF = "after: after.slice(0, 30), n_after: after.length,"
M(V, AF, "after: after.slice(0, 29), n_after: after.length,", "view-after-cap", "view-left-capped")
M(V, AF, "after: after, n_after: after.length,", "view-after-cap-none", "view-left-capped")
M(V, AF, "after: after.slice(0, 30), n_after: after.slice(0, 30).length,", "view-n-after", "view-left-capped")
M(V, "weights_off: after.filter((p) => p.weight_off).length", "weights_off: after.slice(0, 30).filter((p) => p.weight_off).length", "view-weights-off", "view-left-capped")
M(V, "routing: ktiRouting(chk),", "routing: {},", "view-routing", "view-apply-all")
M(V, "bu: m, groups,", "bu: {}, groups,", "view-bu", "view-apply-all")
M(V, "blank_rows: chk.blank_rows", "blank_rows: 0", "view-blank", "view-counts")
M(V, "filename: meta.filename, step", "filename: '', step", "view-filename", "view-apply-all")
M(V, "to_new: toNew, plan,", "to_new: toNew, plan: [],", "view-plan", "view-groups-all-kinds")
M(V, "const plan = ktiNewPlan(m, decisions);", "const plan = ktiNewPlan(m, {});", "view-plan-decisions", "view-groups-all-kinds")
M(V, "const ch = ktiChoice(item, dget(decisions, item.key));", "const ch = ktiChoice(item, dget(decisions, item.eid));", "view-decision-key", "view-apply-all")
M(V, "why: ng.why };", "why: null };", "view-new-why", "view-new-why-xcycle")

# EQUIVALENT: exact before/after, with the proof (each runs green over the whole file)
EQUIV = [
    (X, "if (ch === null || ch.kind !== 'new') continue;", "if (ch === null) continue;", "plan-kind",
     "Python's mutant dies on `ch[\"gkey\"]` (KeyError) for an own or saved choice, which have no gkey. In TS `groups[undefined]` is a miss, `g` is null and the loop `continue`s: the same result as the guard. A saved option carries no gkey either, and only a new option's gkey is a new_groups key."),
    (X, "pyTruthy((t as Rec).weightage) ? (t as Rec).weightage : 0", "(t as Rec).weightage", "after-weight-none",
     "pm_kpi_lines.weightage is REAL NOT NULL, so a current line's weight is a number: `x || 0` is x for every real value and 0 only for 0, where raw 0 sums the same. Python's mutant dies on None + float (TypeError); JS null + n is n, so no TS input tells them apart."),
    (X, "lines: p.names.size", "lines: p.weights.size", "after-lines-weights",
     "`names` and `weights` get the same keys at the same two places (the seed from `cur`, and each counted row), and neither loses one; so their sizes are equal."),
    (X, "Math.abs(total - 100) > 0.005", "Math.abs(total - 100) >= 0.005", "after-tolerance-ge",
     "`total` is a 2-place rounded double, so it is 100 or at least 0.01 away; file weights are finite and >= 0 (`_pm_kpi_values` refuses others), so no value sits exactly 0.005 away."),
    (X, "Math.abs(total - 100) > 0.005", "total !== 100", "after-tolerance-exact",
     "same proof: abs(total-100) is exactly 0 or >= 0.01, so `> 0.005` and `!== 100` agree, and no NaN reaches it."),
    (V, "if (st !== 'quality' && st !== 'changes' && st !== 'apply') st = 'quality';", "if (st !== 'changes' && st !== 'apply') st = 'quality';", "view-step-list",
     "dropping 'quality' from the list only sets st = 'quality' when st is already 'quality': no change."),
]


def run_test():
    r = subprocess.run(
        ["pnpm", "exec", "vitest", "run", "-c", "vitest.nodb.config.ts", TEST, "--reporter=json"], cwd=ROOT, capture_output=True, text=True,
        env=dict(os.environ, TEST_DATABASE_URL="postgres://x@127.0.0.1:1/none", TEST_MIGRATION_DATABASE_URL="postgres://x@127.0.0.1:1/none"))
    out = r.stdout
    try:
        doc = json.loads(out[out.index("{"):])
    except ValueError:
        return None
    return [t["title"] for f in doc["testResults"] for t in f["assertionResults"] if t["status"] == "failed"]


def apply_one(f, old, new, name):
    p = os.path.join(ROOT, f)
    src = open(p).read()
    if src.count(old) != 1:
        raise SystemExit("mutant %s: target found %d times" % (name, src.count(old)))
    return p, src, src.replace(old, new)


def main():
    only = None
    if "--only" in sys.argv:
        only = set(sys.argv[sys.argv.index("--only") + 1].split(","))
    bad = []
    killed = 0
    for f, old, new, name, case in MUT:
        if only and name not in only:
            continue
        p, src, mut = apply_one(f, old, new, name)
        try:
            open(p, "w").write(mut)
            failed = run_test()
        finally:
            open(p, "w").write(src)
        ok = failed is not None and ("13d case %s" % case) in failed
        killed += ok
        if not ok:
            bad.append((name, case, failed if failed is None else failed[:4]))
        print("%-4s %s (by %s)" % ("KILL" if ok else "LIVE", name, case), flush=True)
    for f, old, new, name, proof in EQUIV:
        if only and name not in only:
            continue
        p, src, mut = apply_one(f, old, new, name)
        try:
            open(p, "w").write(mut)
            failed = run_test()
        finally:
            open(p, "w").write(src)
        ok = failed == []
        print("%-4s %s (EQUIVALENT: %s)" % ("OK" if ok else "BAD", name, proof), flush=True)
        if not ok:
            bad.append((name, "equivalent", failed))
    print("mutants %d killed %d equivalent %d bad %d" % (len(MUT), killed, len(EQUIV), len(bad)))
    for b in bad:
        print("BAD", b)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
