import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as emodel from '../packs/performance/onehr/yearend-tbox-enforce-model';
import * as tmove from '../packs/performance/onehr/yearend-talent-move-model';
import * as rmodel from '../packs/performance/onehr/yearend-tbox-round2-model';
import * as read from '../packs/performance/onehr/yearend-tbox-round2-read-service';
import * as r2svc from '../packs/performance/onehr/yearend-tbox-round2-service';
import * as srules from '../packs/performance/onehr/source-rules';
import type * as admin from '../packs/performance/onehr/yearend-tbox-round2-admin-service';
import { run, type Case } from './support/yearend-3b3c-world';

// Year-End slice 3b-3 part 2b: the NAMED TS MUTANT SWEEP of the decorate and the admin toggle (packs/performance/onehr/yearend-tbox-round2-admin-service.ts),
// mirroring scripts/onehr-parity/tests/test_yearend_3b3c.py's MUTANTS / EQUIVALENT (OneHR's guard tags, one cases file). Each mutant swaps ONE exact text (it
// must match once), transpiles the service, replays ALL 93 cases and must change a case that carries its NAMED guard tag, and must not crash a case outside that
// tag. EQUIVALENT rows must change no case (the reason says why). A guard tag with no killed mutant and no EQUIVALENT row fails the last test.
// Run: pnpm exec vitest run -c vitest.nodb.config.ts test/onehr-yearend-3b3c-mutants.test.ts
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-3b3c.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-3b3c-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, JSON.parse(JSON.stringify(r.expected))]));
const SRC = readFileSync(join(__dirname, '..', 'packs', 'performance', 'onehr', 'yearend-tbox-round2-admin-service.ts'), 'utf8');
const MODS: Record<string, unknown> = {
  './yearend-tbox-enforce-model': emodel, './yearend-talent-move-model': tmove, './yearend-tbox-round2-model': rmodel, './yearend-tbox-round2-read-service': read,
  './yearend-tbox-round2-service': r2svc, './source-rules': srules,
};
function load(edit: [string, string] | null): typeof admin {
  let src = SRC;
  if (edit) {
    expect(src.split(edit[0]).length - 1, `edit must match exactly once: ${edit[0]}`).toBe(1);
    src = src.replace(edit[0], () => edit[1]);
  }
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  const req = (q: string): unknown => { if (q in MODS) return MODS[q]; throw new Error(`unexpected import ${q}`); };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, req);
  return mod.exports as unknown as typeof admin;
}
async function replayAll(edit: [string, string] | null): Promise<{ changed: Set<string>; crashed: Set<string> }> {
  const svc = load(edit);
  const changed = new Set<string>(), crashed = new Set<string>();
  for (const c of CASES) {
    try {
      const got = JSON.parse(JSON.stringify(await run(c, FIX.seed, svc)));
      if (!isDeepStrictEqual(got, EXPECTED.get(c.id))) changed.add(c.id);
    } catch { changed.add(c.id); crashed.add(c.id); }
  }
  return { changed, crashed };
}
const tagged = new Map<string, Set<string>>();
for (const c of CASES) for (const g of c.guards) { if (!tagged.has(g)) tagged.set(g, new Set()); tagged.get(g)!.add(c.id); }

type M = [guard: string, from: string, to: string];
const many = (from: string, tos: string[], ...guards: string[]): M[] => guards.flatMap((g) => tos.map((t): M => [g, from, t]));
const ONE = (g: string, from: string, to: string): M => [g, from, to];
const KEY = '`${colof(mk.perf)}|${mk.pot}`';
const MUTANTS: M[] = [
  // ---------------- tbRoundDecorate: the pill and the early returns
  ONE('dc-pop-marks', '  delete r2._marks;\n', ''),
  ONE('dc-round2', 'out.round2 = r2;', 'out.round2 = {};'),
  ONE('dc-pill-members', 'for (const v of r2.units) for (const m of v.members) byCo.set(m, v);', 'for (const v of r2.units) byCo.set(v.key, v);'),
  ONE('dc-pill', 'forecast: v.forecast, actual: v.actual }', 'forecast: v.actual, actual: v.forecast }'),
  ONE('dc-pill', '{ state: v.state, forecast', "{ state: 'open', forecast"),
  ONE('dc-pill-miss', 'if (v) c.round', 'if (true) c.round'),
  ONE('dc-companies-none', 'for (const c of out.companies || []) {', 'for (const c of out.companies) {'),
  ONE('dc-no-marks', 'if (!on || !Object.keys(marks).length) return out;', 'if (!on) return out;'),
  ONE('dc-no-on', 'if (!on || !Object.keys(marks).length) return out;', 'if (!Object.keys(marks).length) return out;'),
  ONE('dc-tab-else', "if (r2.tab === '1') {", "if (r2.tab !== '2') {"),
  ONE('dc-tab-else', "if (r2.tab === '1') {", "if (String(r2.tab) !== '2') {"),
  // tab 1: the Round 1 record
  ONE('dc1-place', `const key = mk && pyTruthy(mk.perf) && pyTruthy(mk.pot) ? ${KEY} : '';`, "const key = mk && pyTruthy(mk.perf) && pyTruthy(mk.pot) ? `${mk.perf}|${mk.pot}` : '';"),
  ONE('dc1-mark-none', 'const key = mk && pyTruthy(mk.perf) && pyTruthy(mk.pot)', 'const key = pyTruthy(mk!.perf) && pyTruthy(mk!.pot)'),
  ONE('dc1-offline', 'if (p.offline && !mk) mk =', 'if (p.offline) mk ='),
  ONE('dc1-offline', 'if (p.offline && !mk) mk =', 'if (!mk) mk ='),
  ONE('dc1-offline', '{ perf: p.perf ?? null, pot: p.pot ?? null }', '{ perf: p.pot ?? null, pot: p.perf ?? null }'),
  ONE('dc1-unplaced', "if (!members.has(p.company || '') || !fresh.has(key)) {", "if (!members.has(p.company || '')) {"),
  ONE('dc1-members', "if (!members.has(p.company || '') || !fresh.has(key)) {", 'if (!fresh.has(key)) {'),
  ONE('dc1-members', "if (!members.has(p.company || '') || !fresh.has(key)) {", "if (members.has(p.company || '') || !fresh.has(key)) {"),
  ONE('dc1-unplaced', "missing: ['not in the Round 1 record']", 'missing: []'),
  ONE('dc1-unplaced-keep', 'const unplaced: Obj[] = [...(out.unplaced || [])];', 'const unplaced: Obj[] = [];'),
  ONE('dc1-unplaced-keep', 'const unplaced: Obj[] = [...(out.unplaced || [])];', 'const unplaced: Obj[] = [...out.unplaced];'),
  ONE('dc1-person', 'category: labelOf.get(key), moved: false,', 'category: p.category, moved: false,'),
  ONE('dc1-person', 'moved: false, up: false, from_cat: null, from_key: null, locked: true }', 'moved: true, up: false, from_cat: null, from_key: null, locked: true }'),
  ONE('dc1-person', 'moved: false, up: false, from_cat: null, from_key: null, locked: true }', 'moved: false, up: true, from_cat: null, from_key: null, locked: true }'),
  ONE('dc1-person', 'moved: false, up: false, from_cat: null, from_key: null, locked: true }', 'moved: false, up: false, from_cat: null, from_key: null, locked: false }'),
  ONE('dc1-person', 'moved: false, up: false, from_cat: null, from_key: null, locked: true }', "moved: false, up: false, from_cat: '', from_key: null, locked: true }"),
  ONE('dc1-counts', 'f.n += 1;', 'f.n += 2;'),
  ONE('dc1-counts', 'bump(rowsN, mk!.pot);', 'bump(rowsN, mk!.pot, 2);'),
  ONE('dc1-counts', 'bump(colsN, colof(mk!.perf));', 'bump(colsN, colof(mk!.perf), 2);'),
  ONE('dc1-counts', 'r.n = has(rowsN, r.key) ? rowsN[r.key] : 0;', 'r.n = has(rowsN, r.key) ? rowsN[r.key] : 1;'),
  ONE('dc1-counts', 'out.placed = Object.values(colsN).reduce((s, n) => s + n, 0);', 'out.placed = Object.values(colsN).reduce((s, n) => s + n, 0) + 1;'),
  ONE('dc1-place', 'out.cells = out.cells.map((c: Obj) => fresh.get(c.key));', 'out.cells = [...out.cells].reverse().map((c: Obj) => fresh.get(c.key));'),
  ONE('dc1-pd', 'if (has(pd, mk!.perf)) pd[mk!.perf] += 1;', 'if (true) pd[mk!.perf] += 1;'),
  ONE('dc1-pd', 'if (has(pd, mk!.perf)) pd[mk!.perf] += 1;', 'if (has(pd, mk!.perf)) pd[mk!.perf] += 2;'),
  ONE('dc1-curve', 'pd, on.before_key, on.forecast_pct);', "pd, 'normal', on.forecast_pct);"),
  ONE('dc1-curve', 'pd, on.before_key, on.forecast_pct);', 'pd, on.before_key, null);'),
  ONE('dc1-curve-label', 'out.curve = { label: PM_CURVE_LABELS[on.before_key] };', "out.curve = { label: PM_CURVE_LABELS['normal'] };"),
  ONE('dc1-pat', 'out.pat = on.forecast_pct;', 'out.pat = null;'),
  ONE('dc1-companies', 'c.pat = on.forecast_pct; c.tb_locked = true; }', 'c.pat = on.forecast_pct; c.tb_locked = false; }'),
  ONE('dc1-companies', 'c.pat = on.forecast_pct; c.tb_locked = true; }', 'c.pat = null; c.tb_locked = true; }'),
  ONE('dc1-companies', 'for (const c of out.companies) if (members.has(c.key)) {', 'for (const c of out.companies) if (true) {'),
  ONE('dc1-flags', 'out.locked = out.both_locked = out.bu_locked = true;', 'out.locked = out.both_locked = true;'),
  ONE('dc1-flags', 'out.locked = out.both_locked = out.bu_locked = true;', 'out.locked = out.bu_locked = true;'),
  ONE('dc1-flags', 'out.locked = out.both_locked = out.bu_locked = true;', 'out.both_locked = out.bu_locked = true;'),
  ONE('dc1-flags', 'out.cap_on = false;\n    delete out.limits;', 'out.cap_on = true;\n    delete out.limits;'),
  ONE('dc1-flags', '    delete out.limits;', '    void out.limits;'),
  ONE('dc1-limits-absent', '    delete out.limits;', "    if (!has(out, 'limits')) throw new KeyError('limits');\n    delete out.limits;"),
  // tab 2: the live box
  ONE('dc2-no-mark', "if (!mk || !members.has(p.company || '')) continue;", "if (!members.has(p.company || '')) continue;"),
  ONE('dc2-member', "if (!mk || !members.has(p.company || '')) continue;", 'if (!mk) continue;'),
  ONE('dc2-group', "const was = pyTruthy(mk.perf) && pyTruthy(mk.pot) ? `${colof(mk.perf)}|${mk.pot}` : '';", "const was = pyTruthy(mk.perf) && pyTruthy(mk.pot) ? `${mk.perf}|${mk.pot}` : '';"),
  ONE('dc2-group', "const now = pyTruthy(p.perf) && pyTruthy(p.pot) ? `${colof(p.perf)}|${p.pot}` : '';", "const now = pyTruthy(p.perf) && pyTruthy(p.pot) ? `${p.perf}|${p.pot}` : '';"),
  ONE('dc2-now-complete', "const now = pyTruthy(p.perf) && pyTruthy(p.pot) ? `${colof(p.perf)}|${p.pot}` : '';", 'const now = `${colof(p.perf)}|${p.pot}`;'),
  ONE('dc2-moved', 'const mv = !!(was && now && was !== now && labelOf.has(was));', 'const mv = !!(was && now && labelOf.has(was));'),
  ONE('dc2-was-known', 'const mv = !!(was && now && was !== now && labelOf.has(was));', 'const mv = !!(was && now && was !== now);'),
  ONE('dc2-now-complete', 'const mv = !!(was && now && was !== now && labelOf.has(was));', 'const mv = !!(was && was !== now && labelOf.has(was));'),
  ONE('dc2-delta', 'delta = indexOf(cols, nc) - indexOf(cols, wc) + indexOf(pots, wp) - indexOf(pots, np);', 'delta = indexOf(cols, wc) - indexOf(cols, nc) + indexOf(pots, wp) - indexOf(pots, np);'),
  ONE('dc2-delta', 'delta = indexOf(cols, nc) - indexOf(cols, wc) + indexOf(pots, wp) - indexOf(pots, np);', 'delta = indexOf(cols, nc) - indexOf(cols, wc) + indexOf(pots, np) - indexOf(pots, wp);'),
  ONE('dc2-delta', 'delta = indexOf(cols, nc) - indexOf(cols, wc) + indexOf(pots, wp) - indexOf(pots, np);', 'delta = indexOf(cols, nc) - indexOf(cols, wc);'),
  ONE('dc2-delta', 'delta = indexOf(cols, nc) - indexOf(cols, wc) + indexOf(pots, wp) - indexOf(pots, np);', 'delta = indexOf(pots, wp) - indexOf(pots, np);'),
  ONE('dc2-delta', 'p.up = !!(mv && delta > 0);', 'p.up = !!(mv && delta >= 0);'),
  ONE('dc2-delta', 'p.up = !!(mv && delta > 0);', 'p.up = !!(mv && delta < 0);'),
  ONE('dc2-moved', 'p.up = !!(mv && delta > 0);', "p.up = !!(mv && delta > 0) || (!mv && now !== '');"),
  ONE('dc2-from', 'p.from_cat = mv ? labelOf.get(was) ?? null : null;', 'p.from_cat = labelOf.get(was) ?? null;'),
  ONE('dc2-from', 'p.from_key = mv ? was : null;', 'p.from_key = was;'),
  ONE('dc2-from', 'p.from_cat = mv ? labelOf.get(was) ?? null : null;', 'p.from_cat = mv ? labelOf.get(now) ?? null : null;'),
  ONE('dc2-due-locked', "if (on.state === 'due') p.locked = true;", "if (on.state === 'due' || on.state === 'locked') p.locked = true;"),
  ONE('dc2-due-locked', "if (on.state === 'due') p.locked = true;", "if (on.state !== 'open') p.locked = true;"),
  ONE('dc2-due-locked', "if (on.state === 'due') p.locked = true;", "if (on.state === 'due') p.locked = false;"),
  ONE('dc2-due-cap', "if (on.state === 'open') {\n    out.cap_on = false;", "if (on.state === 'open' || on.state === 'due') {\n    out.cap_on = false;"),
  ONE('dc2-due-cap', "if (on.state === 'open') {\n    out.cap_on = false;", "if (on.state !== 'locked') {\n    out.cap_on = false;"),
  ONE('dc2-open-cap', 'out.cap_on = false;\n    out.cap_usage = {};', 'out.cap_on = true;\n    out.cap_usage = {};'),
  ONE('dc2-open-cap', 'out.cap_usage = {};', 'out.cap_usage = null;'),
  // ---------------- tbAdminRound
  ONE('ar-sup', 'const sup = isSuper(me as never);', 'const sup = true;'),
  ONE('ar-ru-member', 'x.members.includes(company))', 'x.key === company)'),
  ONE('ar-none', "const state: string = ru ? ru.state : 'none';", "const state: string = ru ? ru.state : 'open';"),
  ONE('ar-label-fallback', 'unit: ru ? ru.label : await round2BuLabel(r2s, env, bg, company),', 'unit: ru ? ru.label : company,'),
  ONE('ar-base', 'bg_label: env.displayBg(bg)', 'bg_label: bg'),
  ONE('ar-base', 'ceo: ceoNames,', 'ceo: [],'),
  ONE('ar-picked', 'picked: pyTruthy(picked as never),', 'picked: picked,'),
  ONE('ar-base', 'remark_max: SUPER_BAND_REMARK_MAX,', 'remark_max: 500,'),
  ONE('ar-hold', 'hold: rs.hold,', 'hold: [],'),
  ONE('ar-base', 'n: roundN, sup, state,', 'n: 2, sup, state,'),
  ONE('ar-base', 'mode: ru ? ru.mode : null,', 'mode: null,'),
  ONE('ar-bg-locked', 'bg_locked: !!(ru && ru.bg_locked),', 'bg_locked: false,'),
  ONE('ar-released', 'released: !!(ru && ru.released),', 'released: false,'),
  ONE('ar-company-key', 'company: ru ? ru.company : company, key: ru ? ru.key : company,', 'company, key: ru ? ru.key : company,'),
  ONE('ar-company-key', 'company: ru ? ru.company : company, key: ru ? ru.key : company,', 'company: ru ? ru.company : company, key: company,'),
  ONE('ar-base', 'round_id: ru && pyTruthy(ru.round_ids) ? ru.round_ids[0] : null,', 'round_id: ru && pyTruthy(ru.round_ids) ? ru.round_ids.at(-1) : null,'),
  ONE('ar-empty-ids', 'round_id: ru && pyTruthy(ru.round_ids) ? ru.round_ids[0] : null,', 'round_id: ru ? ru.round_ids[0] : null,'),
  ONE('ar-base', 'shifted: !!(ru && ru.shifted),', 'shifted: false,'),
  ONE('ar-base', "forecast: ru ? ru.forecast_text : '', actual: ru ? ru.actual_text : '',", "forecast: ru ? ru.actual_text : '', actual: ru ? ru.forecast_text : '',"),
  ONE('ar-base', "before: ru ? ru.curve_before_label : '', after: ru ? ru.curve_after_label : '',", "before: ru ? ru.curve_after_label : '', after: ru ? ru.curve_before_label : '',"),
  ONE('ar-can-write', 'can_write: !!(sup && roundN === 2),', 'can_write: !!sup,'),
  ONE('ar-can-write', 'can_write: !!(sup && roundN === 2),', 'can_write: roundN === 2,'),
  ONE('ar-before-live', 'if (ru && !r.before) {', 'if (ru && r.before) {'),
  ONE('ar-before-own', 'if (ru && !r.before) {', 'if (!r.before) {'),
  ONE('ar-before-live-none', '(pyTruthy(payload.perf_curve) ? payload.perf_curve : {}).curve;', 'payload.perf_curve.curve;'),
  ONE('ar-before-live-none', "r.before = (pyTruthy(live) ? live : {}).label || '';", "r.before = live.label || '';"),
  ONE('ar-before-live-none', "r.before = (pyTruthy(live) ? live : {}).label || '';", 'r.before = (pyTruthy(live) ? live : {}).label;'),
  ONE('ar-empty-ids', "if (ru && pyTruthy(ru.round_ids) && state !== 'none') {", "if (ru && state !== 'none') {"),
  ONE('ar-state-none-skip', "if (ru && pyTruthy(ru.round_ids) && state !== 'none') {", 'if (ru && pyTruthy(ru.round_ids)) {'),
  ONE('ar-marks-merge', 'Object.assign(marks, v.marks);', '{ for (const k of Object.keys(marks)) delete marks[k]; Object.assign(marks, v.marks); }'),
  ONE('ar-r1-record', 'if (roundN === 1) tbR2AsRound1(', 'if (roundN === 2) tbR2AsRound1('),
  ONE('ar-moves', 'else tbR2MovesSinceRound1(', 'else void ('),
  ONE('ar-row', 'round2Row(r2s, env, pid, bg, ru.key)', 'round2Row(r2s, env, pid, bg, company)'),
  ONE('ar-row-missing', '    if (row) {', '    if (true) {'),
  ONE('ar-row', 'r.opened = tbR2When(row.opened_at, true);', 'r.opened = tbR2When(row.opened_at);'),
  ONE('ar-row', 'r.opened_by = await nm(row.opened_by);', 'r.opened_by = await nm(row.locked_by);'),
  ONE('ar-locked-by', 'r.locked = tbR2When(row.locked_at, true);', 'r.locked = tbR2When(row.locked_at);'),
  ONE('ar-locked-by', 'r.locked_by = await nm(row.locked_by);', 'r.locked_by = await nm(row.opened_by);'),
  ONE('ar-locked-gp', "r.locked_gp = !!(lr && lr.role === 'admin');", "r.locked_gp = !!(lr && lr.role === 'user');"),
  ONE('ar-locked-gp', "r.locked_gp = !!(lr && lr.role === 'admin');", 'r.locked_gp = !!lr;'),
  ONE('ar-locked-gp', "r.locked_gp = !!(lr && lr.role === 'admin');", "r.locked_gp = lr!.role === 'admin';"),
  ONE('ar-row', 'r.emailed = !!row.emailed_at;', 'r.emailed = !!row.opened_at;'),
  ONE('ar-row', 'r.reminded = tbR2When(row.reminded_at, true);', 'r.reminded = tbR2When(row.reminded_at);'),
  ONE('ar-row-blank', "r.remark = row.remark || '';", 'r.remark = row.remark;'),
  ONE('ar-moved-n', "r.moved_n = roundN === 2 ? ('moved_n' in payload ? payload.moved_n : 0) : 0;", "r.moved_n = ('moved_n' in payload ? payload.moved_n : 0);"),
  ONE('ar-moved-n', "r.moved_n = roundN === 2 ? ('moved_n' in payload ? payload.moved_n : 0) : 0;", "r.moved_n = roundN === 2 ? ('moved_n' in payload ? payload.moved_n : 1) : 0;"),
  ONE('ar-due-none', 'if (ru && ru.due_on) {', 'if (ru) {'),
  ONE('ar-due', 'r.due_on = ru.due_on; r.due_text', 'r.due_on = ru.due_text; r.due_text'),
  ONE('ar-due-default', 'if (sup && roundN === 2) {', 'if (roundN === 2) {'),
  ONE('ar-due-default', 'if (sup && roundN === 2) {', 'if (sup) {'),
  ONE('ar-due-default', 'r.due_default = d;\n    r.due_min = todayMyt(env);', 'r.due_default = todayMyt(env);\n    r.due_min = d;'),
  ONE('ar-edit', "(state === 'open' && ru.mode === 'admin') || state === 'due') && !ru.released);", "(state === 'open') || state === 'due') && !ru.released);"),
  ONE('ar-edit-state', "(state === 'open' && ru.mode === 'admin') || state === 'due') && !ru.released);", "(state === 'open' && ru.mode === 'admin') || state === 'due' || state === 'locked') && !ru.released);"),
  ONE('ar-edit', "(state === 'open' && ru.mode === 'admin') || state === 'due') && !ru.released);", "(state === 'open' && ru.mode === 'admin')) && !ru.released);"),
  ONE('ar-edit-released', "(state === 'open' && ru.mode === 'admin') || state === 'due') && !ru.released);", "(state === 'open' && ru.mode === 'admin') || state === 'due'));"),
  ONE('ar-r1-move-round', "!!(sup && roundN === 1 && ru && state === 'none'", "!!(sup && ru && state === 'none'"),
  ONE('ar-r1-move-state', "!!(sup && roundN === 1 && ru && state === 'none'", '!!(sup && roundN === 1 && ru'),
  ONE('ar-r1-move-unit', "!!(sup && roundN === 1 && ru && state === 'none'", "!!(sup && roundN === 1 && state === 'none'"),
  ONE('ar-r1-move-refusal', 'ru.key)) === null);', 'ru.key)) !== null);'),
  ONE('ar-r1-move-refusal', "(await round2R1SuperMoveRefusal(r2s, env, me, ctx, ru.key)) === null);", 'true);'),
  ONE('ar-r1-move', "(await round2R1SuperMoveRefusal(r2s, env, me, ctx, ru.key)) === null);", 'false);'),
  // the foot
  ONE('ar-foot-r2-only', 'if (roundN === 2 && ru) {', 'if (ru) {'),
  ONE('ar-foot-none-locked', "if (state === 'none' && !ru.bg_locked) ft", "if (state === 'none') ft"),
  ONE('ar-foot-none-open', "ft = ['', 'Round 2 starts", "ft = ['ok', 'Round 2 starts"),
  ONE('ar-foot-none-locked', "ft = ['ok', 'Round 1 locked by the BG CEO", "ft = ['warn', 'Round 1 locked by the BG CEO"),
  ONE('ar-foot-same', "ft = ['ok', 'Round 1 stands", "ft = ['warn', 'Round 1 stands"),
  ONE('ar-foot-same', "else if (state === 'same') ft", "else if (state === 'waiting') ft"),
  ONE('ar-foot-waiting', "ft = ['warn', 'Round 1 locked · Round 2", "ft = ['ok', 'Round 1 locked · Round 2"),
  ONE('ar-foot-waiting', "else if (state === 'waiting') ft", "else if (state === 'same') ft"),
  ONE('ar-foot-placing', "else if (state === 'open' && ru.mode === 'bgceo') ft", "else if (state === 'open') ft"),
  ONE('ar-foot-bgceo', "ft = ['warn', 'With the BG CEO", "ft = ['ok', 'With the BG CEO"),
  ONE('ar-foot-placing', "&& !r.editable) {", ') {'),
  ONE('ar-foot-due', "else if ((state === 'open' || state === 'due') && !r.editable) {", "else if ((state === 'open') && !r.editable) {"),
  ONE('ar-foot-due', "state === 'open' ? 'Round 2 is open", "state === 'due' ? 'Round 2 is open"),
  ONE('ar-foot-placing', "ft = ['warn', state === 'open'", "ft = ['ok', state === 'open'"),
  ONE('ar-foot-due', "else if (state === 'locked') {", "else if (state === 'locked' || state === 'due') {"),
  ONE('ar-foot-locked', 'ft = [\'ok\', `Round 2 locked by', 'ft = [\'warn\', `Round 2 locked by'),
  ONE('ar-foot-locked-who', "ru.mode === 'admin' || r.locked_gp ? 'Group People' : 'the BG CEO'", "r.locked_gp ? 'Group People' : 'the BG CEO'"),
  ONE('ar-foot-locked-who', "ru.mode === 'admin' || r.locked_gp ? 'Group People' : 'the BG CEO'", "ru.mode === 'admin' ? 'Group People' : 'the BG CEO'"),
  ONE('ar-foot-locked-who', "ru.mode === 'admin' || r.locked_gp ? 'Group People' : 'the BG CEO'", "ru.mode === 'admin' || r.locked_gp ? 'the BG CEO' : 'Group People'"),
  ONE('ar-foot-locked-when', "${ru.locked_at ? ', ' + tbR2When(ru.locked_at) : ''}", "${', ' + tbR2When(ru.locked_at)}"),
  ONE('ar-foot-locked-time', "${ru.locked_at ? ', ' + tbR2When(ru.locked_at) : ''}", "${''}"),
  ONE('ar-foot-none-open', '  r.foot = ft;', '  r.foot = null;'),
  ONE('ar-foot-none', 'let ft: [string, string] | null = null;', "let ft: [string, string] | null = ['', ''];"),
];
void many;
const EQUIVALENT: [string, string, string, string[]][] = [
  ['nm', "if (!pyTruthy(uid as never)) return ''; ", '', ['ar-name-none']], // a null id matches no user, so the name is '' either way
  ['lr', 'pyTruthy(row.locked_by) ? await store.userRow(row.locked_by as number) : null;', 'await store.userRow(row.locked_by as number);', ['ar-name-none']], // likewise: a null locked_by finds no user
  ['was', "const was = pyTruthy(mk.perf) && pyTruthy(mk.pot) ? `${colof(mk.perf)}|${mk.pot}` : '';", 'const was = `${colof(mk.perf)}|${mk.pot}`;', ['dc2-mark-complete']], // a half-empty key ("undefined|Mid", "|Mid") is never a cell key, so `labelOf.has(was)` is false and the move is not counted either way
  ['mv', 'const mv = !!(was && now && was !== now && labelOf.has(was));', 'const mv = !!(now && was !== now && labelOf.has(was));', ['dc2-was-known']], // an empty `was` is never in labelOf
  ['placed', 'out.placed = Object.values(colsN).reduce((s, n) => s + n, 0);', 'out.placed = Object.values(rowsN).reduce((s, n) => s + n, 0);', ['dc1-counts']], // every placed person adds one to a column and one to a row
  ['key', `const key = mk && pyTruthy(mk.perf) && pyTruthy(mk.pot) ? ${KEY} : '';`, `const key = mk ? ${KEY} : '';`, ['dc1-mark-complete']], // a key from a missing perf or pot is never one of the 9 cells, so the person is unplaced either way
  ['cols', 'c.n = has(colsN, c.key) ? colsN[c.key] : 0;', 'c.n = has(colsN, c.key) ? colsN[c.key] : 1;', ['dc1-counts']], // colsN is built from these same column keys, so the default is never read
  ['due', "dueOn(env, '')", 'dueOn(env, null)', ['ar-due-default']], // the writer reads String(raw || ''): null and '' are the same blank
  ['sup', "!!(sup && roundN === 1 && ru && state === 'none'", "!!(roundN === 1 && ru && state === 'none'", ['ar-r1-move-sup']], // the refusal check that follows refuses a non-super admin itself ("Only the super admin"), so `sup` adds nothing
];

describe('Year-End 3b-3 2b: named mutant sweep', () => {
  it('the unmutated service passes every case', async () => {
    const { changed } = await replayAll(null);
    expect([...changed]).toEqual([]);
    expect(CASES.length).toBe(93);
  });
  it('every mutant is killed by a case carrying its guard, and crashes none outside it', async () => {
    const bad: string[] = [];
    const caught = new Set<string>();
    for (const [guard, from, to] of MUTANTS) {
      expect(tagged.has(guard), guard).toBe(true);
      const { changed, crashed } = await replayAll([from, to]);
      const own = tagged.get(guard)!;
      const outside = [...crashed].filter((i) => !own.has(i));
      if (outside.length) bad.push(`${guard} ${from.slice(0, 50)} crashes ${outside.slice(0, 3)} outside`);
      if ([...changed].some((i) => own.has(i))) caught.add(guard); else bad.push(`${guard} ${JSON.stringify(from.slice(0, 60))} !~ changed ${[...changed].slice(0, 4)}`);
    }
    for (const [, from, to, guards] of EQUIVALENT) {
      const { changed } = await replayAll([from, to]);
      if (changed.size) bad.push(`EQUIVALENT changed ${[...changed].slice(0, 3)}: ${from.slice(0, 50)}`);
      for (const g of guards) caught.add(g);
    }
    expect(bad).toEqual([]);
    expect([...tagged.keys()].filter((g) => !caught.has(g))).toEqual([]);
    console.log(`3b3c sweep: ${MUTANTS.length} killed, ${EQUIVALENT.length} EQUIVALENT, 0 CLOSURE_ONLY, 0 bad`);
  }, 600_000);
});
