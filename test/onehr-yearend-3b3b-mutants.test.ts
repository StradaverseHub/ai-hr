import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as emodel from '../packs/performance/onehr/yearend-tbox-enforce-model';
import * as tmove from '../packs/performance/onehr/yearend-talent-move-model';
import * as rmodel from '../packs/performance/onehr/yearend-tbox-round2-model';
import * as fsvc from '../packs/performance/onehr/yearend-tbox-round2-fit-service';
import * as wsvc from '../packs/performance/onehr/yearend-tbox-round2-write-service';
import * as limits from '../packs/performance/onehr/yearend-tbox-limits-model';
import * as srules from '../packs/performance/onehr/source-rules';
import * as read from '../packs/performance/onehr/yearend-tbox-round2-read-service';
import type { Case } from './support/yearend-3b3b-world';

// Year-End slice 3b-3 part 2a: the NAMED TS MUTANT SWEEP of the Round 2 read model (packs/performance/onehr/yearend-tbox-round2-read-service.ts),
// mirroring scripts/onehr-parity/tests/test_yearend_3b3b.py's MUTANTS / EQUIVALENT / CLOSURE_ONLY (OneHR's guard tags, one cases file).
// Each mutant swaps ONE exact text (it must match once) in the port ('S') or in the world -> store adapter that carries the SQL rules
// ('W': test/support/yearend-3b3b-world.ts: the population rule's tests, the round / lock / release / pat reads), transpiles it, replays ALL
// 260 cases and must change a case that carries its NAMED guard tag, and must not crash a case outside that tag.
// EQUIVALENT rows must change no case (the reason says why); CLOSURE_ONLY rows change no case either but differ on a direct call.
// A guard tag with no killed mutant, no EQUIVALENT and no CLOSURE_ONLY row (and not DOCUMENTARY) fails the last test.
// Run: pnpm exec vitest run -c vitest.nodb.config.ts test/onehr-yearend-3b3b-mutants.test.ts   (~1 s a mutant)
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-3b3b.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-3b3b-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, JSON.parse(JSON.stringify(r.expected))]));
const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
const SERVICE_FILE = join(ROOT, 'yearend-tbox-round2-read-service.ts');
const MEM_FILE = join(ROOT, 'yearend-tbox-round2-read-memory.ts');
const WORLD_FILE = join(__dirname, 'support', 'yearend-3b3b-world.ts');
const MEM_SRC = readFileSync(MEM_FILE, 'utf8');
const SERVICE_SRC = readFileSync(SERVICE_FILE, 'utf8');
const WORLD_SRC = readFileSync(WORLD_FILE, 'utf8');

const SERVICE_MODS: Record<string, unknown> = {
  './yearend-tbox-enforce-model': emodel, './yearend-talent-move-model': tmove, './yearend-tbox-round2-model': rmodel, './yearend-tbox-round2-fit-service': fsvc,
  './yearend-tbox-round2-write-service': wsvc, './yearend-tbox-limits-model': limits, './source-rules': srules,
};
type Mod = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Edit = ['S' | 'W', string, string];
/** The file's text with every edit applied (each must match exactly once), transpiled and evaluated; `over` answers its requires. */
function loadSrc(src: string, edits: [string, string][], over: Record<string, unknown>): Mod {
  for (const [from, to] of edits) {
    expect(src.split(from).length - 1, `edit must match exactly once: ${from}`).toBe(1);
    src = src.replace(from, () => to);
  }
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Mod };
  const req = (q: string): unknown => { if (q in over) return over[q]; throw new Error(`unexpected import ${q}`); };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, req);
  return mod.exports;
}
const WORLD_PATH = '../../packs/performance/onehr/yearend-tbox-round2-read-service';
const MEM_PATH = '../../packs/performance/onehr/yearend-tbox-round2-read-memory';
/** 'S' edits the shipped service; 'W' edits the in-memory store (packs/.../yearend-tbox-round2-read-memory.ts: the SQL twins of the reads). */
function build(eds: Edit[]): { svc: Mod; world: Mod } {
  const svc = loadSrc(SERVICE_SRC, eds.filter((e) => e[0] === 'S').map((e) => [e[1], e[2]]), SERVICE_MODS);
  const mem = loadSrc(MEM_SRC, eds.filter((e) => e[0] === 'W').map((e) => [e[1], e[2]]), { './yearend-tbox-round2-read-service': svc });
  const world = loadSrc(WORLD_SRC, [], { [WORLD_PATH]: svc, [MEM_PATH]: mem });
  return { svc, world };
}

interface Outcome { changed: Set<string>; crashed: Set<string> }
async function replayAll(eds: Edit[]): Promise<Outcome> {
  const { world } = build(eds);
  const changed = new Set<string>(), crashed = new Set<string>();
  for (const c of CASES) {
    try {
      const got = JSON.parse(JSON.stringify(await world.run(c, FIX.seed)));
      if (!isDeepStrictEqual(got, EXPECTED.get(c.id))) changed.add(c.id);
    } catch { changed.add(c.id); crashed.add(c.id); }
  }
  return { changed, crashed };
}
const tagged = new Map<string, Set<string>>();
for (const c of CASES) for (const g of c.guards) { if (!tagged.has(g)) tagged.set(g, new Set()); tagged.get(g)!.add(c.id); }

// ------------------------------------------------------------------------------------------------------------------------ the mutants
interface Mut { guard: string; eds: Edit[] }
const MUTANTS: Mut[] = [];
const S = (guard: string, from: string, to: string): void => { MUTANTS.push({ guard, eds: [['S', from, to]] }); };
const W = (guard: string, from: string, to: string): void => { MUTANTS.push({ guard, eds: [['W', from, to]] }); };
const X = (guard: string, ...eds: Edit[]): void => { MUTANTS.push({ guard, eds }); };

// _tb_round1_view
S('r1-int', '.map(pyInt);', '.map((i) => i as number);');
S('r1-orphan-marks', 'if (out[m.round_id]) out', 'if (true) out');
S('r1-marks', 'category: m.category }', 'category: m.pot_band }');
S('r1-marks', '{ perf: m.perf_band, pot: m.pot_band, category', '{ perf: m.pot_band, pot: m.perf_band, category');
S('r1-ids', 'out[r.id] = { round: { ...r }, marks: {} }', 'out[r.id] = { round: {}, marks: {} }');
// _tb_round_day
S('day-on', 'if (on) {', 'if (false) {');
S('day-on-first', 'if (on) {', 'if (on && !rawUtc) {');
S('day-on-slice', 'String(on).slice(0, 10)', 'String(on)');
S('day-on-bad', "return d ? dayWords(Date.UTC(d[0], d[1] - 1, d[2])) : '';", "if (!d) throw new ValueError('x'); return dayWords(Date.UTC(d[0], d[1] - 1, d[2]));");
S('day-on-nopad', "${u.getUTCDate()} ${MONTHS", "${String(u.getUTCDate()).padStart(2, '0')} ${MONTHS");
S('day-raw-8h', 'dayWords(t + 8 * 3600_000) : \'\'', 'dayWords(t + 7 * 3600_000) : \'\'');
S('day-raw', 'dayWords(t + 8 * 3600_000) : \'\'', "dayWords(t) : ''");
S('day-raw-parse', "dayWords(t + 8 * 3600_000) : '';", "dayWords(t + 8 * 3600_000) : '-';");
// _tb_round_unit_view
S('uv-due', 'x.due_on ? tbRoundDay(null, x.due_on) : \'\'', "x.due_on ? tbRoundDay(x.due_on) : ''");
S('uv-fields', 'members: [...x.members]', 'members: x.members.slice(0, 1)');
S('uv-fields', 'forecast: x.forecast_text, actual: x.actual_text', 'forecast: x.actual_text, actual: x.forecast_text');
S('uv-key-default', "before_key: x.curve_before || 'normal'", "before_key: x.curve_before || ''");
S('uv-key-default', "after_key: x.curve_after || 'normal'", "after_key: x.curve_after || ''");
S('uv-locked', "x.locked_at ? tbRoundDay(x.locked_at) : ''", "x.locked_at ? tbRoundDay(null, x.locked_at) : ''");
S('uv-fields', 'round_ids: [...x.round_ids]', 'round_ids: []');
// _tb_rounds_for_bg: the population (the adapter's SQL tests and inPopulation)
S('rb-bg-none', "u.business_group !== bg || u.role === 'admin'", "u.business_group === bg || u.role === 'admin'");
S('rb-bg-key', "u.business_group !== bg || u.role === 'admin'", "(u.business_group ?? bg) === bg || u.role === 'admin'");
S('rb-pop-admin', "u.role === 'admin' || !(u.company", "u.role === 'zzz' || !(u.company");
S('rb-pop-nocompany', '!(u.company ?? \'\') ||', 'false ||');
S('rb-pop-bgceo-seat', "return !(u.bgceo_bg !== null && u.bgceo_bg !== undefined && u.bgceo_bg !== '' && u.bgceo_bg === u.business_group);", 'return true;');
S('rb-pop-left', 'if (u.left_at !== null && u.left_at !== undefined) return false;', 'if (false) return false;');
X('rb-pop-demo', ['S', 'if (u.is_demo !== 0 && u.is_demo !== undefined && u.is_demo !== null) { if (u.is_demo !== 0) return false; }', 'if (false) { return false; }'],
  ['S', "if (u.is_demo === null) return false; // NULL = 0 is NULL, not true", 'if (false) return false;']);
S('rb-pop-grade-h', ".toUpperCase() === 'H') return false;", ".toUpperCase() === 'ZZ') return false;");
S('rb-pop-offline', 'if (f.offline.has(u.id)) return false;', 'if (false) return false;');
S('rb-pop-offline-status', "r.scope === 'pmtm' && r.status === 'current'", "r.status === 'current'");
S('rb-pop-offline-status', "r.scope === 'pmtm' && r.status === 'current'", "r.scope === 'pmtm'");
S('rb-pop-removed', 'if (f.removed.has(u.id)) return false;', 'if (false) return false;');
S('rb-pop-add', 'if (!f.added.has(u.id)) {', 'if (true) {');
S('rb-pop-role-given', 'if (u.user_role_id !== null && u.user_role_id !== undefined) opens', 'if (false) opens');
S('rb-pop-role', 'const role = confirmed ? f.fullRole : f.basicRole;', 'const role = f.fullRole;');
S('rb-pop-role', 'opens = role !== null && f.roleOpens.has(role);', 'opens = true;');
S('rb-pop-role', 'String(cd).slice(0, 10) <= f.todayMyt', "String(cd).slice(0, 10) <= '9999'");
// _tb_rounds_for_bg: rounds, pat, whole-BG lock, BU locks, releases
// fix round 4 (Opus review 12 Dec): the cycle minimum grade, the unit exclusions, the service switch, Grade H trim, blank confirmation date
S('rb-pop-min-grade', 'if (f.hasCycle && f.minJobGrade !== null) {', 'if (false) {');
S('rb-pop-min-grade', 'if (!(g !== null && g >= f.minJobGrade)) return false;', 'if (!(g === null || g >= f.minJobGrade)) return false;');
S('rb-pop-min-grade', 'if (!(g !== null && g >= f.minJobGrade)) return false;', 'if (!(g !== null && g > f.minJobGrade)) return false;');
S('rb-pop-min-grade', "typeof g === 'string' && g !== '' && /^[0-9]+$/.test(g)", "typeof g === 'string' && g !== '' && /^[0-9]/.test(g)");
S('rb-pop-min-grade', "(typeof g === 'number' ? g :", "(typeof g === 'number' && Number.isInteger(g) ? g :");
S('rb-pop-min-grade-none', 'if (f.hasCycle && f.minJobGrade !== null) {', 'if (f.hasCycle) {');
S('rb-pop-unit-out', 'f.exclusions.some((x) => sqlEq(x.business_group, u.business_group) && sqlEq(x.company, u.company) && (x.department === \'\' || x.department === dept))) return false;', 'false) return false;');
S('rb-pop-unit-out', 'sqlEq(x.business_group, u.business_group) && sqlEq(x.company, u.company)', 'sqlEq(x.company, u.company)');
S('rb-pop-unit-out', 'sqlEq(x.business_group, u.business_group) && sqlEq(x.company, u.company)', 'sqlEq(x.business_group, u.business_group)');
S('rb-pop-unit-out', "(x.department === '' || x.department === dept)", "(x.department === dept)");
S('rb-pop-unit-out', "(x.department === '' || x.department === dept)", "(x.department === '' || x.department === String(u.department ?? ''))");
S('rb-pop-unit-out', "const dept = spaceTrim(String(u.department ?? ''));", "const dept = String(u.department ?? '');");
S('rb-pop-unit-out', 'act ? t.cycle_exclusions.filter((x) => x.cycle_id === act.id)', 'act ? t.cycle_exclusions.filter((x) => true)');
S('rb-pop-service', "(u.years_of_service ?? 0) > 1 && f.serviceSwitchOn", "(u.years_of_service ?? 0) > 3 && f.serviceSwitchOn");
S('rb-pop-service', "(u.years_of_service ?? 0) > 1 && f.serviceSwitchOn", "(u.years_of_service ?? 0) > 0 && f.serviceSwitchOn");
S('rb-pop-service', "(u.years_of_service ?? 0) > 1 && f.serviceSwitchOn", "(u.years_of_service ?? 0) > 1");
S('rb-pop-service', "(u.years_of_service ?? 0) > 1 && f.serviceSwitchOn", "(u.years_of_service ?? 0) > 1 && !f.serviceSwitchOn");
S('rb-pop-service', "s.key === UROLE_SERVICE_KEY && s.value === '1'", "s.key === UROLE_SERVICE_KEY && s.value !== '0'");
S('rb-pop-service', "s.key === UROLE_SERVICE_KEY && s.value === '1'", "s.key === UROLE_SERVICE_KEY");
S('rb-pop-service', "serviceSwitchOn: t.app_settings.some(", "serviceSwitchOn: false && t.app_settings.some(");
S('rb-pop-confirm-blank', "cd !== null && cd !== undefined && spaceTrim(String(cd)) !== '' && ", "cd !== null && cd !== undefined && ");
S('rb-pop-confirm-blank', "cd !== null && cd !== undefined && spaceTrim(String(cd)) !== '' && ", "cd !== null && cd !== undefined && String(cd) !== '' && ");
S('rb-pop-trim-dept', "const dept = spaceTrim(String(u.department ?? ''));", "const dept = String(u.department ?? '').trim();");
S('rb-pop-trim-confirm', "spaceTrim(String(cd)) !== '' && ", "String(cd).trim() !== '' && ");
W('rb-pop-min-grade', '/^[+-]?(\\d+\\.?\\d*|\\.\\d+)([eE][+-]?\\d+)?$/.test(t)', '/^[+-]?\\d+$/.test(t)');
S('rb-pop-grade-h-trim', "if (spaceTrim(String(u.job_grade ?? '')).toUpperCase() === 'H') return false;", "if (String(u.job_grade ?? '').toUpperCase() === 'H') return false;");
S('rb-pop-grade-h-trim', "if (spaceTrim(String(u.job_grade ?? '')).toUpperCase() === 'H') return false;", "if (spaceTrim(String(u.job_grade ?? '')) === 'H') return false;");
// the tolerance settings' parsing
S('pc-tol-pct-default', 'DEFAULT_CALIB_DEV_PCT = 10.0', 'DEFAULT_CALIB_DEV_PCT = 20.0');
S('pc-tol-pct-junk', "} catch { return DEFAULT_CALIB_DEV_PCT; }", "} catch { return 20; }");
S('pc-tol-people-float', 'return Math.trunc(f); }', 'return Math.round(f); }');
S('pc-tol-mode-strip', "let mode = strip(setting('calib_tol_mode') || 'people');", "let mode = String(setting('calib_tol_mode') || 'people');");
S('pc-tol-size-bad-table', 'const rules = stored !== null && !tbRulesProblem(stored) ? stored : null;', 'const rules = stored;');
S('pc-tol-size-bad-table', 'const rules = stored !== null && !tbRulesProblem(stored) ? stored : null;', 'const rules = stored !== null ? stored : null;');
W('rb-round-period', '.filter((r) => r.period_id === pid && r.business_group === bg).sort(byCompany)', '.filter((r) => r.business_group === bg).sort(byCompany)');
W('rb-pat-scope', 'r.cycle_id === pid && r.business_group === bg && (r.company ?? \'\') !== \'\'', "r.business_group === bg && (r.company ?? '') !== ''");
S('rb-pat', 'store.patByCompany(periodId, bg)', 'store.patByCompany(cid, bg)');
S('rb-pat', 'pat_pct: patPct,', "pat_pct: fig('forecast_pct'),");
W('rb-whole-both', "return lk('pm_calibration_sessions', pid) && lk('calibration_sessions', cid);", "return lk('pm_calibration_sessions', pid) || lk('calibration_sessions', cid);");
W('rb-whole-cycle', "return lk('pm_calibration_sessions', pid) && lk('calibration_sessions', cid);", "return lk('pm_calibration_sessions', cid) && lk('calibration_sessions', pid);");
W('rb-whole-tier', "r.tier === 'bgceo' && ", '');
W('rb-whole-key', 'r.scope_key === bg && ', 'bg !== null && ');
W('rb-whole-locked', 'r.locked_at !== null && r.locked_at !== undefined', 'true');
S('rb-whole', 'bg_locked: whole || ms.every', 'bg_locked: ms.every');
S('rb-bu-lock', 'bg_locked: whole || ms.every((m) => locks.has(m))', 'bg_locked: whole || ms.some((m) => locks.has(m))');
S('rb-join-lock-all', 'bg_locked: whole || ms.every((m) => locks.has(m))', 'bg_locked: whole || ms.some((m) => locks.has(m))');
S('rb-bu-lock-scope', 'const locks = new Set(await store.buLockCompanies(periodId, bg));', 'const locks = new Set<string>();');
W('rb-rel-leader', "['leader_releases', 'result_releases', 'talent_releases']", "['result_releases', 'talent_releases']");
W('rb-rel-result', "['leader_releases', 'result_releases', 'talent_releases']", "['leader_releases', 'talent_releases']");
W('rb-rel-talent', "['leader_releases', 'result_releases', 'talent_releases']", "['leader_releases', 'result_releases']");
W('rb-rel-cycles', '(r.cycle_id === pid || (cid !== null && r.cycle_id === cid))', 'r.cycle_id === pid');
W('rb-rel-bg', 'u.id === r.subject_id && u.business_group === bg', 'u.id === r.subject_id && u.business_group !== bg');
S('rb-join-release', 'released: ms.some((m) => relCos.has(m))', 'released: ms.every((m) => relCos.has(m))');
S('rb-people', 'ms.reduce((s, m) => s + (countsOf.get(m) ?? 0), 0)', 'ms.length');
S('rb-join-people', 'ms.reduce((s, m) => s + (countsOf.get(m) ?? 0), 0)', '(countsOf.get(co) ?? 0)');
// joins
S('rb-join-cycle-id', 'roundGroup(p, cid || periodId, bg, co)', 'roundGroup(p, periodId, bg, co)');
S('rb-cycle-fallback', 'roundGroup(p, cid || periodId, bg, co)', 'roundGroup(p, cid, bg, co)');
S('rb-join-seen', 'if (seen.has(grp.lead)) continue;', 'if (false) continue;');
S('rb-join-r0', 'rs.length && rs.length === ms.length ? rs[0] : null', 'rs.length ? rs[0] : null');
S('rb-join-lead-row', 'rs.length === ms.length ? rs[0] : null', 'rs.length === ms.length ? rs[rs.length - 1] : null');
S('rb-join-follow', 'company: grp.follow,', 'company: grp.lead,');
S('rb-join-follow', 'pat.has(grp.follow) ? pat.get(grp.follow)! : null', 'pat.has(grp.lead) ? pat.get(grp.lead)! : null');
// figures
S('rb-forecast-text', 'roundPctWords(r0 ? r0.forecast_pct : patPct)', 'roundPctWords(patPct)');
S('rb-actual-none', "actual_text: r0 && r0.actual_pct !== null ? roundPctWords(r0.actual_pct) : ''", "actual_text: r0 ? roundPctWords(r0.actual_pct) : ''");
S('rb-actual-text', "actual_text: r0 && r0.actual_pct !== null ? roundPctWords(r0.actual_pct) : ''", "actual_text: r0 && r0.actual_pct ? roundPctWords(r0.actual_pct) : ''");
S('rb-actual-none', 'shifted: !!(r0 && r0.actual_pct !== null && (', 'shifted: !!(r0 && (');
S('rb-shifted-null', "(r0.curve_before || 'normal') !== (r0.curve_after || 'normal')", 'r0.curve_before !== r0.curve_after');
S('rb-shifted', "(r0.curve_before || 'normal') !== (r0.curve_after || 'normal')", "(r0.curve_before || 'normal') === (r0.curve_after || 'normal')");
S('rb-curve-null', "PAT_CURVE_SHORT[fig('curve_before') || '']", "PAT_CURVE_SHORT[fig('curve_before') || 'normal']");
S('rb-curve-null', "PAT_CURVE_SHORT[fig('curve_after') || '']", "PAT_CURVE_SHORT[fig('curve_after') || 'normal']");
S('rb-cleared', "cleared_bg_lock: !!fig('cleared_bg_lock')", "cleared_bg_lock: fig('cleared_bg_lock')");
S('rb-flags', "emailed_at: fig('emailed_at'), reminded_at: fig('reminded_at')", "emailed_at: fig('reminded_at'), reminded_at: fig('emailed_at')");
S('rb-due-myt', "String(myt(due) || '').slice(0, 10)", "String(due || '').slice(0, 10)");
S('rb-due', "lateDisp(due).split(',')[0]", 'lateDisp(due)');
S('rb-hold', "['waiting', 'open', 'due'].includes(x.state)", "['open', 'due'].includes(x.state)");
S('rb-hold', "['waiting', 'open', 'due'].includes(x.state)", "['waiting', 'open', 'due', 'locked'].includes(x.state)");
S('rb-counts', 'counts[x.state] = (counts[x.state] ?? 0) + 1', 'counts[x.state] = 1');
S('rb-states', "locked_at: fig('locked_at'),", "locked_at: fig('opened_at'),");
S('rb-label', 'label: roundLabel(p, bg, grp.lead)', 'label: grp.lead');
// _tb_round_open_pushed
S('op-bgceo-open', "r.mode === 'bgceo' && r.state === 'open'", "r.state === 'open'");
S('op-bgceo-open', "r.mode === 'bgceo' && r.state === 'open'", "r.mode === 'bgceo'");
X('op-bg', ['S', 'const rows = await store.roundsOfBg(periodId, bg);', "const rows = await store.roundsOfBg(periodId, 'BGA');"], ['S', 'roundOpenUnits(p, periodId, bg)', "roundOpenUnits(p, periodId, 'BGA')"]); // the port reads the rounds of the group once, then filters by it: both must name the group
// _tb_round_pushed
S('pu-cache-context', 'const cache = req && req.on ? req.cache : new Map<string, unknown>();', 'const cache = req!.cache;');
S('pu-cache-key', '`_tb_pushed|${pid}|${bg}`', '`_tb_pushed|${pid}`');
S('pu-cache-key', '`_tb_pushed|${pid}|${bg}`', '`_tb_pushed|${bg}`');
S('pu-cache', 'if (cache.has(ck)) return cache.get(ck) as Obj[];', 'if (false) return cache.get(ck) as Obj[];');
S('pu-mode', "x.mode === 'bgceo' && TB_ROUND_STATES_SHOWN.includes(x.state)", 'TB_ROUND_STATES_SHOWN.includes(x.state)');
S('pu-shown', "x.mode === 'bgceo' && TB_ROUND_STATES_SHOWN.includes(x.state)", "x.mode === 'bgceo'");
S('pu-units', "x.mode === 'bgceo' && TB_ROUND_STATES_SHOWN.includes(x.state)", "x.mode === 'bgceo'");
S('pu-cache-empty', 'cache.set(ck, out);\n  return out;\n}\n/** _tb_round_bg_view', 'if (out.length) cache.set(ck, out);\n  return out;\n}\n/** _tb_round_bg_view');
// _tb_round_bg_view
S('bv-on-miss', 'views.find((v) => unitCo && (unitCo === v.key || v.members.includes(unitCo)))', 'views.find((v) => true)');
S('bv-seat', 'if (!isBgceoOf(u, bg)) return null;', 'if (false) return null;');
S('bv-none', 'if (!pushed.length) return null;', 'if (false) return null;');
S('bv-period', 'const bg = ctx.business_group, pid = ctx.period!.id;', 'const bg = ctx.business_group, pid = ctx.period!.id + 1;');
S('bv-on-member', '(unitCo === v.key || v.members.includes(unitCo))', '(unitCo === v.key)');
X('bv-marks-merge', ['S', 'const marks: Record<number, Obj> = {};', 'let marks: Record<number, Obj> = {};'], ['S', 'Object.assign(marks, rec.marks);', 'marks = rec.marks;']);
S('bv-r1-day-first', 'r1Day = r1Day || tbRoundDay(rec.round.r1_taken_at);', 'r1Day = tbRoundDay(rec.round.r1_taken_at);');
S('bv-r1-day', 'r1Day = r1Day || tbRoundDay(rec.round.r1_taken_at);', "r1Day = '';");
S('bv-tab-needs-request', "!!req && req.on && strip(req.values.rtab) === '1'", "!!req && strip(req.values.rtab) === '1'");
S('bv-tab-strip', "strip(req.values.rtab) === '1'", "(req.values.rtab || '') === '1'");
S('bv-tab-needs-marks', "want1 && on && Object.keys(marks).length ? '1' : '2'", "want1 && on ? '1' : '2'");
S('bv-tab1', "want1 && on && Object.keys(marks).length ? '1' : '2'", "want1 && on && Object.keys(marks).length ? '2' : '1'");
S('bv-counts', 'open_n: opens.length', 'open_n: views.length');
S('bv-counts', "due_n: views.filter((v) => v.state === 'due').length", "due_n: views.filter((v) => v.state === 'open').length");
S('bv-counts', "locked_n: views.filter((v) => v.state === 'locked').length", "locked_n: views.filter((v) => v.state !== 'open').length");
S('bv-all-locked', "all_locked: views.every((v) => v.state === 'locked')", "all_locked: views.some((v) => v.state === 'locked')");
S('bv-lock-by', 'dues.reduce((a, b) => (a < b ? a : b))', 'dues.reduce((a, b) => (a > b ? a : b))');
S('bv-lock-by', 'const dues = opens.map((v) => v.due_on)', 'const dues = views.map((v) => v.due_on)');
S('bv-fit-off', "can_suggest: !!(on && on.state === 'open' && !fitOff)", "can_suggest: !!(on && on.state === 'open')");
S('bv-can-suggest', "can_suggest: !!(on && on.state === 'open' && !fitOff)", 'can_suggest: !!(on && !fitOff)');
S('bv-readonly', "readonly: !!(on && ['due', 'locked'].includes(on.state))", "readonly: !!(on && on.state === 'locked')");
S('bv-urls', "suggest_url: env.urlFor('tb_round_suggest'), apply_url: env.urlFor('tb_round_apply')", "suggest_url: env.urlFor('tb_round_apply'), apply_url: env.urlFor('tb_round_suggest')");
S('bv-view', 'r1_day: r1Day, bg, suggest_url', "r1_day: r1Day, bg: '', suggest_url");
// _tb_round_steps
S('st-scope', "if (!sc || sc[0] !== 'bgceo') return null;", "if (sc![0] !== 'bgceo') return null;");
S('st-none', 'if (!r2) return null;', 'if (false) return null;');
S('st-tab', 'return { tab: r2.tab,', "return { tab: '2',");
S('st-r2-done', 'r2_done: r2.all_locked', 'r2_done: false');
S('st-has-r1', '!!(r2.unit && Object.keys(r2._marks).length)', '!!(r2.unit)');
S('st-lock-by', "lock_by: r2.lock_by ? tbRoundDay(null, r2.lock_by) : ''", 'lock_by: r2.lock_by');
S('st-steps', 'open_n: r2.open_n, lock_by', 'open_n: 0, lock_by');
S('st-has-r1', 'await journeyTalentBoxCompany(store, env, req));\n  if (!r2) return null;', 'null as never);\n  if (!r2) return null;');
// _tb_round_perf_curve
S('pc-curve-key', 'has(PM_DIST_CURVES, key) ? PM_DIST_CURVES[key] : PM_DIST_CURVES.normal', 'PM_DIST_CURVES.normal');
S('pc-total', 'const n = sumVals(pd);', 'const n = sumVals(pd) + 1;');
S('pc-tol', 'target: dist, gaps, total: n, tolerance: calibTolerance(r, n),', 'target: dist, gaps, total: n, tolerance: 1,');
S('pc-tol-size', 'target: dist, gaps, total: n, tolerance: calibTolerance(r, n), tol_size: calibTolSize(r, n),', 'target: dist, gaps, total: n, tolerance: calibTolerance(r, n), tol_size: null,');
S('pc-breaches', "breaches: n ? calibOverFramework(r, gaps, n) : {}, curve: { label: 'x'", "breaches: {}, curve: { label: 'x'");
X('pc-key-label', ['S', "if (!has(PM_CURVE_LABELS, key)) throw new KeyError(key);\n  out.curve.label = PM_CURVE_LABELS[key];", 'out.curve.label = PM_CURVE_LABELS.normal;']); // an unknown key is the oracle's KeyError, never the Normal label
S('pc-entered', 'entered: pct !== null,', 'entered: !!pct,');
S('pc-fields', "{ label: 'x', pct, entered", "{ label: 'x', pct: 0, entered");
S('pc-fields', "scope: 'company' } as Obj", "scope: 'bg' } as Obj");
S('pc-gaps', 'target: dist, gaps, total: n, tolerance: calibTolerance(r, n), tol_size: calibTolSize(r, n),', 'target: dist, gaps: {}, total: n, tolerance: calibTolerance(r, n), tol_size: calibTolSize(r, n),');
S('pc-fields', 'band_order: [...PM_BAND_ORDER], label_names: PM_LABEL_NAMES, distribution: pd', 'band_order: [...PM_BAND_ORDER].reverse(), label_names: PM_LABEL_NAMES, distribution: pd');
// _tb_round_pat_words
S('pw-forecast-default', "${v.forecast || 'not entered'}", '${v.forecast}');
S('pw-before-default', "${v.before || 'Normal'}", '${v.before}');
S('pw-actual-default', "${v.actual || 'not entered'}", '${v.actual}');
S('pw-after-default', "${v.after || 'Normal'}", '${v.after}');
S('pw-words', "actual (${v.after || 'Normal'} curve)", "actual (${v.after || 'Normal'})");
// _tb_round_brief
S('br-empty', "if (!pyTruthy(r2)) return '';\n  const lines", "if (false) return '';\n  const lines");
S('br-empty', "if (!pyTruthy(r2)) return '';\n  const lines", "if (!pyTruthy(r2)) return 'x';\n  const lines");
S('br-open', '`open, lock by ${v.due}`', '`open, lock by ${v.locked}`');
S('br-units-count', "${st === 'open' ?", "${st !== 'open' ?");
S('br-units-count', '${r2.units.length} of your business units and each moved', '${r2.units.length + 1} of your business units and each moved');
S('br-due', 'closed on ${v.due}: Group People finish it, you can read', 'closed on ${v.locked}: Group People finish it, you can read');
S('br-locked-default', "locked by you on ${v.locked || 'the day'}", 'locked by you on ${v.locked}');
S('br-locked', '(round 2 is final)', '(round 1 is final)');
S('br-tab-default', "if (r2.tab === '1') {", "if (r2.tab !== '2') {");
S('br-tab1', "if (r2.tab === '1') {", 'if (true) {');
S('br-tab1-normal', "(${on.before || 'Normal'} curve${r2.r1_day", '(${on.before} curve${r2.r1_day');
S('br-r1-day', '${r2.r1_day ? `, locked ${r2.r1_day}` : \'\'}', "${true ? `, locked ${r2.r1_day}` : ''}");
S('br-open', 'Calibration round 2, OPEN: ${tbRoundPatWords(on)}', 'Calibration round 2, CLOSED: ${tbRoundPatWords(on)}');
S('br-locked-default', "LOCKED on ${on.locked || 'the day'}", 'LOCKED on ${on.locked}');
S('br-off-unit', 'if (pyTruthy(on)) {\n    if (r2.tab', 'if (true) {\n    if (r2.tab');
// _tb_round_say
S('sy-empty', "if (!pyTruthy(r2)) return '';\n  const on = r2.unit;", "if (false) return '';\n  const on = r2.unit;");
S('sy-one', "n === 1 ? 'one of your business units'", "n === 1 ? `${n} of your business units`");
S('sy-many', "n === 1 ? 'it' : 'them'", "n === 1 ? 'them' : 'it'");
S('sy-locked', "if (on.state === 'locked') return", "if (on.state !== 'locked') return");
S('sy-due', "if (on.state === 'due') return", "if (on.state !== 'due') return");
S('sy-open-default', "${on.actual || 'not entered'}, against the ${on.forecast || 'not entered'} forecast", '${on.actual}, against the ${on.forecast} forecast');
S('sy-open-default', "from the ${on.before || 'Normal'} to the ${on.after || 'Normal'} curve", 'from the ${on.before} to the ${on.after} curve');
S('sy-open', "${on.label}: ${on.actual || 'not entered'}, against", "${on.label}: ${on.forecast || 'not entered'}, against");
S('sy-due', 'closed on ${on.due}: Group People finish it, so the box is read only.', 'closed on ${on.locked}: Group People finish it, so the box is read only.');
S('sy-locked', 'it replaces round 1 (${tbRoundPatWords(on)}).', 'it replaces round 1 (${on.label}).');
// _tb_r2_curve_dict
S('cd-total', 'const n = sumVals(dist);', 'const n = Object.keys(dist).length;');
S('cd-breach-empty', 'breaches: n ? calibOverFramework(r, gaps, n) : {}, curve: { label },', 'breaches: calibOverFramework(r, gaps, n), curve: { label },');
S('cd-breach', 'distribution: dist, target, gaps, total: n, tolerance: calibTolerance(r, n),', 'distribution: dist, target, gaps, total: n, tolerance: 1,');
S('cd-tol-size', 'distribution: dist, target, gaps, total: n, tolerance: calibTolerance(r, n), tol_size: calibTolSize(r, n),', 'distribution: dist, target, gaps, total: n, tolerance: calibTolerance(r, n), tol_size: null,');
S('cd-fields', 'curve: { label },', "curve: { label: '' },");
// _tb_initials
S('in-initials', "String(name || '')", 'String(name)');
S('in-initials', '/^[A-Za-z]/.test(x)', '/^\\p{L}/u.test(x)');
S('in-initials', '/^[A-Za-z]/.test(x)', '/^./.test(x)');
S('in-initials', "(w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase()", "(w.length > 1 ? w[0][0] : '')).toUpperCase()");
S('in-initials', "(w[0][0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase()", "(w[0][0] + (w.length > 1 ? w[w.length - 1][0] : ''))");
S('in-initials', "if (!w.length) return '?';", "if (!w.length) return '';");
// _tb_r2_as_round1
S('a1-cell-known', 'mk.perf && mk.pot && cells.has(tbR2CellKey(mk.perf, mk.pot))', 'mk.perf && mk.pot');
S('a1-category-fallback', 'category: mk.category || p.category', 'category: mk.category');
S('a1-place', 'perf: mk.perf, pot: mk.pot,', 'perf: p.perf, pot: p.pot,');
S('a1-reset-moved', "{ ...p, moved: false, up: false, from_cat: '', from_key: '' }", "{ ...p, moved: p.moved, up: false, from_cat: '', from_key: '' }");
S('a1-reset-moved', "{ ...p, moved: false, up: false, from_cat: '', from_key: '' }", "{ ...p, moved: false, up: p.up, from_cat: '', from_key: '' }");
S('a1-reset-moved', "{ ...p, moved: false, up: false, from_cat: '', from_key: '' }", "{ ...p, moved: false, up: false, from_cat: p.from_cat, from_key: '' }");
S('a1-reset-moved', "{ ...p, moved: false, up: false, from_cat: '', from_key: '' }", "{ ...p, moved: false, up: false, from_cat: '', from_key: p.from_key }");
S('a1-counts', 'c.n = c.people.length; c.moved = 0;', 'c.n = c.people.length;');
S('a1-counts', 'c.n = c.people.length; c.moved = 0;', 'c.n = c.people.length; c.moved = 1;');
S('a1-faces', 'c.people.slice(0, 4)', 'c.people.slice(0, 3)');
S('a1-faces', 'c.people.slice(0, 4)', 'c.people.slice(0, 5)');
S('a1-rows', 'filter((c: Obj) => c.pot === rw.key)', 'filter((c: Obj) => c.col === rw.key)');
S('a1-cols', 'filter((c: Obj) => c.col === cl.key)', 'filter((c: Obj) => c.pot === cl.key)');
S('a1-counts', 'payload.moved_n = 0;', 'payload.moved_n = payload.moved_n;');
S('a1-bands', 'pd[p.perf] += 1', 'pd[p.perf] += 2');
S('a1-bands', 'qd[p.pot] += 1', 'qd[p.pot] += 2');
S('a1-key-default', "const key = ru.curve_before || 'normal';", "const key = ru.curve_before || 'positive';");
S('a1-scope', 'scope: live.scope ?? null', "scope: 'company'");
S('a1-entered', 'entered: ru.forecast_pct !== null && ru.forecast_pct !== undefined', 'entered: !!ru.forecast_pct');
S('a1-pat', 'payload.pat = ru.forecast_pct;', 'payload.pat = null;');
S('a1-pot-curve', "'15-70-15'", "'15-70'");
S('a1-perf-curve', 'tbR2CurveDict(r, pd, PM_DIST_CURVES[key], PM_BAND_ORDER', 'tbR2CurveDict(r, pd, PM_DIST_CURVES.normal, PM_BAND_ORDER');
// the tolerance rule
S('pc-tol-cap', 'return Math.min(tol, n);', 'return tol;');
S('pc-tol-size', "r.mode === 'size' ? tbRulesAllow(r.rules, n)", "r.mode === 'zzz' ? tbRulesAllow(r.rules, n)");
S('pc-tol-floor', 'people: Math.max(1, people)', 'people: people');
S('pc-tol-default', "intOfFloat(setting('calib_tol_people'), DEFAULT_CALIB_TOL_PEOPLE)", "intOfFloat(setting('calib_tol_people'), 5)");
S('pc-tol-percent', ": r.mode === 'people' ? r.people : talentMoveAllowance(n, r.pct);", ': r.people;'); // percent mode always the people figure
S('pc-tol-percent', ': talentMoveAllowance(n, r.pct);', ': talentMoveAllowance(n, 0);'); // percent mode with no percent
S('pc-tol-percent', ": r.mode === 'people' ? r.people : talentMoveAllowance(n, r.pct);", ": r.mode === 'people' ? r.people : talentMoveAllowance(n, r.people);");
S('pc-tol-mode-fallback', "mode: CALIB_TOL_MODES.includes(mode) ? mode : 'people'", 'mode: mode'); // unknown mode must fall back to people
S('pc-tol-size-mode', "if (mode === 'size' && rules === null) mode = 'people';", 'if (false) mode = \'people\';');
S('pc-tol-size-mode', "(n && r.mode === 'size' ? n : null)", '(n ? n : null)');
// the scope: hidden until the box opens, the gates, the unit pick
S('hid-exists', 'if (sc && !exists && (await tbHiddenMsg(store, env, u))) return null;', 'if (sc && (await tbHiddenMsg(store, env, u))) return null;');
S('hid-not-open', 'if (sc && !exists && (await tbHiddenMsg(store, env, u))) return null;', "if (sc && !exists && sc[0] !== 'bgceo' && (await tbHiddenMsg(store, env, u))) return null;");
S('hid-super', "if (!u || (u.role === 'admin' && !u.admin_bg)) return null;", 'if (!u) return null;');
S('hid-window-state', "(await windowState(store, env, 'tb_bgceo')) !== 'not_open'", "(await windowState(store, env, 'tb_bgceo')) === 'open'");
S('hid-quick-start', "if (env.quickStartPass('tb_bgceo')) return null;", 'if (false) return null;');
S('hid-msg', "env.windowClosed('tb_bgceo') || \"The Talent Box isn't open yet.\"", "\"The Talent Box isn't open yet.\"");
S('hid-msg', "env.windowClosed('tb_bgceo') || \"The Talent Box isn't open yet.\"", "env.windowClosed('tb_bgceo') as string");
S('gate-assist', "if (env.assistOn(u) && env.moduleOn('tm') && pyTruthy(env.activePmPeriod())) {", "if (env.moduleOn('tm') && pyTruthy(env.activePmPeriod())) {");
S('gate-tm', "if (env.assistOn(u) && env.moduleOn('tm') && pyTruthy(env.activePmPeriod())) {", 'if (env.assistOn(u) && pyTruthy(env.activePmPeriod())) {');
S('gate-period', "if (env.assistOn(u) && env.moduleOn('tm') && pyTruthy(env.activePmPeriod())) {", "if (env.assistOn(u) && env.moduleOn('tm')) {");
S('gate-pop-empty', 'if (ctx && pyTruthy(ctx.population)) {', 'if (ctx) {');
S('gate-resolve-abort', 'const ctx = env.resolve(u, key);', "const ctx = env.resolve(u, key); if (ctx === null) throw new ValueError('abort');");
S('st-unit-pick', 'return tbPickCompany(store, env, req, ov !== undefined && ov !== null ? (ov as string) : strip(req.values.company));', 'return ov !== undefined && ov !== null ? (ov as string) : strip(req.values.company);');
S('st-unit-pick', 'if (cos.includes(want)) return want;', 'if (false) return want;');
S('pk-no-scope', 'if (!sc) return want;', 'if (false) return want;');
S('pk-whole', '(whole ? null : cos.find((c) => !bul.has(c)) ?? null)', '(cos.find((c) => !bul.has(c)) ?? null)');
S('pk-next-unlocked', 'cos.find((c) => !bul.has(c))', 'cos.find((c) => true)');
S('pk-all-locked', "|| (cos.length ? cos[0] : ''))", "|| '')");
S('pk-no-units', "(cos.length ? cos[0] : '')", 'cos[0]');
S('jc-no-request', "if (!req || !req.on) return '';", "if (false) return '';");
S('jc-cache-empty', 'ov !== undefined && ov !== null ? (ov as string) : strip(req.values.company)', 'ov ? (ov as string) : strip(req.values.company)');
S('jc-cache-set', "req.cache.get('_tb_company')", 'undefined');
S('jc-strip', 'strip(req.values.company)', "(req.values.company ?? '')");
// window_state
S('ws-not-open', "if (o !== null && n < o) return 'not_open';", "if (false) return 'not_open';");
S('ws-closed', "if (c !== null && n > c) return 'closed';", "if (false) return 'closed';");
S('ws-undated-obd', "if (o === null && (await cycleOpensByDate(store, env, cycleId))) return 'not_open';", "if (false) return 'not_open';");
S('ws-dated-obd', "if (o === null && (await cycleOpensByDate(store, env, cycleId))) return 'not_open';", "if (await cycleOpensByDate(store, env, cycleId)) return 'not_open';");
S('ws-undated-plain', "if (o === null && (await cycleOpensByDate(store, env, cycleId))) return 'not_open';", "if (o === null) return 'not_open';");
S('ws-undated-obd', 'return cid ? store.cycleOpenByDate(cid) : false;', 'return false;');

// ------------------------------------------------------------------------------------------------------------------------ equivalents
interface Equiv { guards: string[]; eds: Edit[]; why: string }
const EQUIVALENT: Equiv[] = [
  { guards: ['rb-order'], eds: [['W', 'return read.populationCountsFrom(this.t.users, read.populationFacts(this.t as unknown as read.PopulationTables), bg);', 'return new Map([...read.populationCountsFrom(this.t.users, read.populationFacts(this.t as unknown as read.PopulationTables), bg)].reverse());']], why: 'rows come back per company into a map and the loop runs over the SORTED keys: the read order never reaches the result (the TS twin of the SQL ORDER BY)' },
  { guards: ['pc-tol-people-blank'], eds: [['S', 'pyFloat(raw || String(dflt))', 'pyFloat(raw ?? String(dflt))']], why: "a blank value: float('') raises and the catch returns the default, as the default string does" },
  { guards: ['pc-tol-people-blank'], eds: [['S', 'pyFloat(raw || String(dflt))', "pyFloat(raw || '0')"]], why: 'a blank value read as 0 gives max(1, 0) = 1, and the default is 1' },
  { guards: ['pc-tol-pct-default'], eds: [['S', "return v !== null && v !== '' ? pyFloat(v)", 'return v !== null ? pyFloat(v)']], why: "a blank string fails pyFloat and the catch returns the same default" },
  { guards: ['rb-rel-nocompany'], eds: [['W', "u.company || ''", 'u.company']], why: "a released person's blank company (null vs ''): members are non-empty companies, so neither value ever matches one" },
  { guards: ['rb-due-empty'], eds: [['S', "due_on: due ? String(myt(due) || '').slice(0, 10) : ''", "due_on: String(myt(due) || '').slice(0, 10)"]], why: "myt of a falsy lock-by time is falsy, so String('').slice is '' either way" },
  { guards: ['r1-empty'], eds: [['S', 'if (!ids.length) return {};', 'if (false) return {};']], why: 'an empty id list matches no round and no mark (filter over []), so the result is {} either way' },
  { guards: ['day-empty'], eds: [['S', 'const t = rawUtc ? parseWhen(rawUtc) : null;', 'const t = rawUtc !== undefined && rawUtc !== null ? parseWhen(rawUtc) : null;']], why: "parseWhen of '' is null, so the day is '' either way; no caller passes another falsy value" },
  { guards: ['pu-guard'], eds: [['S', 'if (!(pid && bg)) return [];', 'if (!bg) return [];']], why: 'a missing period matches no round, so the read is [] either way' },
  { guards: ['pu-guard'], eds: [['S', 'if (!(pid && bg)) return [];', 'if (!pid) return [];']], why: 'a missing group matches no round, so the read is [] either way' },
  { guards: ['pu-cheap-read'], eds: [['W', "r.business_group === bg && r.mode === 'bgceo')", "r.business_group === bg && r.mode !== 'zzz')"]], why: "the cheap read only decides whether to build the list, which is filtered to mode 'bgceo' again" },
  { guards: ['uv-due-empty'], eds: [['S', "due: x.due_on ? tbRoundDay(null, x.due_on) : ''", 'due: tbRoundDay(null, x.due_on)']], why: "tbRoundDay with on='' is falsy: falls to the raw branch with no time and gives ''" },
  { guards: ['uv-locked-empty'], eds: [['S', "locked: x.locked_at ? tbRoundDay(x.locked_at) : ''", 'locked: tbRoundDay(x.locked_at)']], why: "a blank locked time parses to nothing and the day is ''" },
  { guards: ['bv-on-key'], eds: [['S', '(unitCo === v.key || v.members.includes(unitCo))', '(v.members.includes(unitCo))']], why: "a unit's key (its lead) is always one of its members, so the member test alone finds the same unit" },
  { guards: ['bv-on-empty'], eds: [['S', 'views.find((v) => unitCo && (', 'views.find((v) => (']], why: "a blank unit never equals a key and is never in a member list (members are non-empty companies); find's callback is read as a boolean" },
  { guards: ['bv-tab-needs-unit'], eds: [['S', "want1 && on && Object.keys(marks).length ? '1' : '2'", "want1 && Object.keys(marks).length ? '1' : '2'"]], why: 'marks are read only from the unit on screen: with no unit, marks is empty and the tab is 2 either way' },
  { guards: ['st-lock-by-empty'], eds: [['S', "lock_by: r2.lock_by ? tbRoundDay(null, r2.lock_by) : ''", 'lock_by: tbRoundDay(null, r2.lock_by)']], why: "on='' is falsy so tbRoundDay falls through to no time and gives ''" },
  { guards: ['cd-fields'], eds: [['S', 'band_order: [...order]', 'band_order: order']], why: 'a copy of an array that is only read: equal in the serialised result (the case compares JSON)' },
  { guards: ['a1-mark-complete'], eds: [['S', 'mk && mk.perf && mk.pot && cells.has', 'mk && mk.perf && cells.has']], why: 'a mark with no potential builds a cell key that is no cell of the box, so cells.has stops it' },
  { guards: ['a1-mark-complete'], eds: [['S', 'mk && mk.perf && mk.pot && cells.has', 'mk && mk.pot && cells.has']], why: 'a mark with no performance builds a cell key that is no cell of the box, so cells.has stops it' },
  { guards: ['pc-empty'], eds: [['S', "breaches: n ? calibOverFramework(r, gaps, n) : {}, curve: { label: 'x'", "breaches: calibOverFramework(r, gaps, n), curve: { label: 'x'"]], why: 'with no people every gap is 0 and |0| never exceeds a tolerance of 0 or more (calibTolerance(0) is 0), so the breach map is {} either way' },
  { guards: ['a1-key-int'], eds: [['S', 'const mk = marks[p.id];', 'const mk = marks[String(p.id)];']], why: "a JS object key is a string either way: marks[7] and marks['7'] are one property (the Python mutant's int vs str key only exists in a dict)" },
  { guards: ['st-tier'], eds: [['S', "if (!sc || sc[0] !== 'bgceo') return null;", 'if (!sc) return null;']], why: "the Scope type is the single tuple ['bgceo', ...]: the BU, Group and Chair tiers are not ported (OneHR's oracle pins them off), so no scope of another tier can be built, even by a direct call" },
];
// Not ported at all, so there is no TS text to mutate: pk-group (the Group Chief's branch of _tb_pick_company, pinned off in the oracle).
const NOT_PORTED = ['pk-group'];

// ------------------------------------------------------------------------------------------------------------------------ closure only
interface Closure { guards: string[]; eds: Edit[]; proof: (svc: Mod) => Promise<unknown> }
const noReq = (): { on: boolean; values: Record<string, string>; cache: Map<string, unknown> } => ({ on: true, values: {}, cache: new Map() });
const TWO_SEATS = (abortFirst: boolean) => async (svc: Mod): Promise<unknown> => {
  const seen: string[] = [];
  const env = {
    assistOn: () => true, moduleOn: () => true, activePmPeriod: () => ({ id: 7 }), tierOf: () => [['bgceo', 'BGA'], ['bgceo', 'BGB']],
    resolve: (_u: unknown, bg: string) => { seen.push(bg); return abortFirst && seen.length === 1 ? null : { population: [{ id: 1, company: 'CoA' }], period: { id: 7 }, business_group: bg }; },
  };
  const sc = await svc.journeyTalentBoxScope({}, env, noReq(), { id: 3 }, false, true);
  return JSON.parse(JSON.stringify({ bg: sc?.[1]?.bg ?? null, seen }));
};
const CLOSURE: Closure[] = [
  {
    guards: ['br-due'], eds: [['S', "else if (on.state === 'due') {", "else if (on.state !== 'locked') {"]],
    proof: async (svc) => { // a unit in 'waiting' never reaches the brief (the pushed list shows open / due / locked only): handed one directly, the mutant calls it closed
      const v = { label: 'Alpha', state: 'waiting', forecast: '85%', actual: '62%', before: 'Normal', after: 'Positive', due: 'Wed 9 Dec', locked: 'Tue 8 Dec' };
      return svc.tbRoundBrief({ round2: { units: [v], unit: v, tab: '2' } });
    },
  },
  { guards: ['jr-break'], eds: [['S', "out = ['bgceo', { bg: key }, ctx]; break;", "out = ['bgceo', { bg: key }, ctx];"]], proof: TWO_SEATS(false) }, // one BG CEO seat a person here (tierOf is a seam): with two, the first resolvable seat wins
  { guards: ['jr-continue'], eds: [['S', 'const ctx = env.resolve(u, key);', 'const ctx = env.resolve(u, key); if (ctx === null) break;']], proof: TWO_SEATS(true) }, // a refused first seat moves on to the next
];

// Tags that falsify no text of their own (the positive "it works" tags and the gates that live in a seam or an earlier slice), as in Python.
const DOCUMENTARY = new Set([
  'doc-rb-release-none', 'doc-day-on-year', 'doc-pu-other-period', 'doc-pu-unknown-bg', 'doc-bv-other-bg-ctx', 'doc-bv-r1-day-none',
  'a1-no-mark', 'a1-empty', 'rb-pop-incl', 'rb-pop-none', 'hid-open', 'gate-all-open',
]);

// ------------------------------------------------------------------------------------------------------------------------ the sweep
const caught = new Set<string>();
const bad: string[] = [];
let killed = 0;
describe('Year-End 3b-3 2a: TS mutant sweep of the Round 2 read model', () => {
  it('replays every case green on the unmutated port (the baseline of the sweep)', async () => {
    const o = await replayAll([]);
    expect([...o.changed]).toEqual([]);
  });
  it.each(MUTANTS.map((m, i) => [`${m.guard} #${i + 1}`, m] as const))('killed: %s', async (_n, m) => {
    expect(tagged.has(m.guard), `unknown guard ${m.guard}`).toBe(true);
    const o = await replayAll(m.eds);
    const mine = tagged.get(m.guard)!;
    const crashedOutside = [...o.crashed].filter((id) => !mine.has(id));
    const killedHere = [...o.changed].some((id) => mine.has(id));
    if (crashedOutside.length) bad.push(`${m.guard}: crashes ${crashedOutside.slice(0, 3)} outside the guard`);
    if (!killedHere) bad.push(`${m.guard}: ${m.eds[0][1].slice(0, 60)} survives (changed ${[...o.changed].slice(0, 4)})`);
    else { caught.add(m.guard); killed += 1; }
    expect(crashedOutside, `${m.guard} crashes outside its guard`).toEqual([]);
    expect(killedHere, `${m.guard} must change a case that carries it (changed ${[...o.changed].slice(0, 4)})`).toBe(true);
  });
  it.each(EQUIVALENT.map((e) => [`${e.guards.join(',')}: ${e.why.slice(0, 50)}`, e] as const))('equivalent: %s', async (_n, e) => {
    for (const g of e.guards) expect(tagged.has(g), `unknown guard ${g}`).toBe(true);
    const o = await replayAll(e.eds);
    expect([...o.changed], 'an equivalent mutant must change no case').toEqual([]);
    for (const g of e.guards) caught.add(g);
  });
  it.each(CLOSURE.map((c) => [c.guards[0], c] as const))('closure only: %s', async (_n, c) => {
    const o = await replayAll(c.eds);
    expect([...o.changed], 'a closure-only mutant must change no case').toEqual([]);
    const base = await c.proof(build([]).svc);
    const mutated = await c.proof(build(c.eds).svc);
    expect(mutated, `closure-only mutant equal on a direct call: ${c.guards[0]}`).not.toEqual(base);
    for (const g of c.guards) caught.add(g);
  });
  it('every guard tag has a killed mutant, an equivalent or a closure-only proof; none is bad', () => {
    const missing = [...tagged.keys()].filter((g) => !caught.has(g) && !DOCUMENTARY.has(g) && !NOT_PORTED.includes(g));
    // eslint-disable-next-line no-console
    console.log(`SWEEP mutants killed=${killed} EQUIVALENT=${EQUIVALENT.length} CLOSURE_ONLY=${CLOSURE.length} NOT_PORTED=${NOT_PORTED.length} bad=${bad.length} unguarded=${missing.length}`);
    expect(bad).toEqual([]);
    expect(missing).toEqual([]);
  });
});
