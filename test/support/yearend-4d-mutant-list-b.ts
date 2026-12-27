// Year-End 4d part 3: TS mutant rows, second half (Python MUTANTS rows from line 237 of test_yearend_4d.py to the end). One row per Python row whose rule the TS holds,
// one exact-text edit each (a SQL clause has no text twin: the equivalent rule in the unit model, a dropped clause is a dropped condition). Test: test/onehr-yearend-4d-mutants.test.ts.
import type { Edits, Mutant, PyOnly } from './yearend-4c-mutant-list';
const P = 'packs/performance/onehr/';
const U = `${P}yearend-calibration-unit-model.ts`; const G = `${P}yearend-calibration-group-service.ts`; const GM = `${P}yearend-calibration-group-model.ts`;
const RS = `${P}yearend-calibration-resolve-service.ts`; const RD = `${P}yearend-tbox-round2-read-service.ts`; const SG = `${P}source-guards.ts`;
const m = (tags: string | string[], file: string, from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [file]: [[from, to]] } });
const mm = (tags: string | string[], edits: Edits): Mutant => ({ tags: ([] as string[]).concat(tags), edits });
const raw = String.raw;

// the lines of inPopulation (the participant_sql clauses), as in the 4c list
const LEFT = 'if (u.left_at !== null && u.left_at !== undefined) return false;';
const NO360 = "if (spaceTrim(String(u.job_grade ?? '')).toUpperCase() === 'H') return false; // no360_sql";
const GRADE = 'if (!gradeAtLeast(u.job_grade, f)) return false; // min_grade_sql';
const UNIT = "if (f.exclusions.some((x) => sqlEq(x.business_group, u.business_group) && sqlEq(x.company, u.company) && (x.department === '' || x.department === dept))) return false; // unit_out_sql";
const OFFLINE = 'if (f.offline.has(u.id)) return false; // offline_part_sql';
// keptSelf: one session table, spelled out so a mutant can change one side only
const sess = (rowsExpr: string, o: { cmp?: string; cycle?: boolean; tier?: string; key?: string } = {}): string =>
  `(${rowsExpr} ?? []).some((s) => s.tier === '${o.tier ?? 'buceo'}' && s.scope_key === ${o.key ?? 'key'} && ${o.cycle === false ? '' : 'active.has(s.cycle_id) && '}s.locked_at != null && s.locked_at ${o.cmp ?? '<'} BU_KEEP_SELF_LOCKED_BEFORE)`;
const RET = 'return ok(w.pm_calibration_sessions) && ok(w.calibration_sessions);';
const PMS = 'w.pm_calibration_sessions'; const CAL = 'w.calibration_sessions';
const MAYHOLD_ONLY_CAL = '(g.calibrator_id != null && g.calibrator_id !== u.id)';

export const MUTANTS_B: Mutant[] = [
  // ---- the BGCFO calibrator leaves the BU CEO box (L237-239)
  m('rv-buceo-bgcfo-out', U, "=== 'BGCFO') && !buGrouped(i, u);", "=== 'BGCFO') && buGrouped(i, u);"),
  m('rv-buceo-bgcfo-out', U, "=== 'BGCFO') && !buGrouped(i, u);", "=== 'BGCFO');"),
  m('rv-buceo-bgcfo-out', U, 'i.tags.get(g.panel_id)', 'i.tags.get(g.id)'),
  // ---- the BG CEO box (L240-245)
  m(['rvg-box', 'rvg-box-text'], U, '!(py(u.bgceo_bg) && eq(u.bgceo_bg, u.business_group))', '!(eq(u.bgceo_bg, u.business_group))'),
  m('rvg-box-text', U, '!(py(u.bgceo_bg) && eq(', '!(py(sqlTrim(u.bgceo_bg)) && eq('),
  m('rvg-box-text', U, 'eq(u.bgceo_bg, u.business_group))', 'eq(sqlTrim(u.bgceo_bg), sqlTrim(u.business_group)))'),
  m('rvg-box-text', U, 'eq(u.bgceo_bg, u.business_group))', 'eq(String(u.bgceo_bg ?? \'\').toUpperCase(), String(u.business_group ?? \'\').toUpperCase()))'),
  m('rvg-box', U, 'eq(u.bgceo_bg, u.business_group))', 'u.bgceo_bg !== null)'),
  m('rvg-box', U, 'py(u.bgceo_bg) && eq(u.bgceo_bg, u.business_group)', 'py(u.bgceo_bg) || eq(u.bgceo_bg, u.business_group)'),
  // ---- bu_grouped_sql, the left tier, the kept groups (L247-281)
  m(['kept-both', 'kept-dept-tier'], U, 'const byDept = i.active.some((g) => mayHold(i, g, u.id)', `const byDept = i.active.some((g) => ${MAYHOLD_ONLY_CAL}`),
  m(['grouped-sql', 'inactive-tier'], U, 'const byDept = i.active.some(', 'const byDept = rows(w.calib_bu_groups).some('),
  m('grouped-sql', U, 'const byDept = i.active.some((g) => mayHold(i, g, u.id)', 'const byDept = i.active.some((g) => i.kept.get(g.id) === true'),
  m(['kept-both', 'kept-named-tier'], U, 'if (i.active.some((g) => mayHold(i, g, u.id)', `if (i.active.some((g) => ${MAYHOLD_ONLY_CAL}`),
  m(['kept-both', 'kept-left-tier'], U, 'return i.active.some((g) => mayHold(i, g, u.id) && rows(w.calib_bu_group_left)', `return i.active.some((g) => ${MAYHOLD_ONLY_CAL} && rows(w.calib_bu_group_left)`),
  m('grouped-sql', U, 'eq(x.company, co) && x.department === dept)\n    && !rows(w.calib_bu_group_out)', 'x.department === dept)\n    && !rows(w.calib_bu_group_out)'),
  m('grouped-sql', U, 'eq(x.business_group, bg) && eq(x.company, co) && x.department === dept)\n    && !rows(w.calib_bu_group_out)', '!eq(x.business_group, bg) && eq(x.company, co) && x.department === dept)\n    && !rows(w.calib_bu_group_out)'),
  m('grouped-text', U, 'const co = calibUnitOf(i.env, u); const dept = sqlTrim(u.department);\n  const w = i.env.w;\n  const byDept', 'const co = calibUnitOf(i.env, u); const dept = u.department;\n  const w = i.env.w;\n  const byDept'),
  m('grouped-text', U, 'const co = calibUnitOf(i.env, u); const dept = sqlTrim(u.department);\n  const w = i.env.w;\n  const byDept', "const co = calibUnitOf(i.env, u); const dept = u.department ?? '';\n  const w = i.env.w;\n  const byDept"),
  m('grouped-sql', U, '\n    && !rows(w.calib_bu_group_out).some((o) => o.group_id === g.id && o.user_id === u.id));\n  if (byDept)', ');\n  if (byDept)'),
  m('grouped-sql', U, '!rows(w.calib_bu_group_out).some((o) => o.group_id === g.id && o.user_id === u.id));\n  if (byDept)', '!rows(w.calib_bu_group_out).some((o) => o.group_id === g.id));\n  if (byDept)'),
  m('grouped-sql', U, 'p.group_id === g.id && p.user_id === u.id && eq(p.business_group, bg)))) return true;', 'p.group_id === g.id && p.user_id === u.id))) return true;'),
  m('left-tier', U, 'eq(l.company, co))) && buLeftTier(i, u);', 'eq(l.company, co)));'),
  m(['grouped-sql', 'left-bg'], U, '(l) => l.group_id === g.id && eq(l.business_group, bg) && eq(l.company, co)', '(l) => l.group_id === g.id && eq(l.company, co)'),
  m('grouped-sql', U, '(l) => l.group_id === g.id && eq(', '(l) => eq('),
  m(['kept-both', 'kept-lt-named'], U, 'const named = i.active.some((g) => mayHold(i, g, u.id)', `const named = i.active.some((g) => ${MAYHOLD_ONLY_CAL}`),
  m(['left-tier', 'inactive-tier'], U, 'const named = i.active.some(', 'const named = rows(w.calib_bu_groups).some('),
  m(['left-tier', 'left-bg'], U, 'p.user_id === u.id && eq(p.business_group, bg)));\n  const held', 'p.user_id === u.id));\n  const held'),
  m(['left-tier', 'left-bg'], U, 'x.group_id === g.id && eq(x.business_group, bg) && eq(x.company, co) && x.department === dept));\n  return !named', 'x.group_id === g.id && eq(x.company, co) && x.department === dept));\n  return !named'),
  m('left-tier', U, 'x.group_id === g.id && eq(x.business_group, bg) && eq(x.company, co) && x.department === dept));\n  return !named', 'x.group_id === g.id && eq(x.business_group, bg) && x.department === dept));\n  return !named'),
  m('grouped-text', U, 'const dept = sqlTrim(u.department);\n  const w = i.env.w;\n  const named', 'const dept = u.department;\n  const w = i.env.w;\n  const named'),
  m('left-tier', U, 'return !named && !held;', 'return !named && held;'),
  m('inactive-tier', U, 'if (i.active.some((g) => mayHold', 'if (rows(w.calib_bu_groups).some((g) => mayHold'),
  m('inactive-tier', U, 'return i.active.some((g) => mayHold(i, g, u.id) && rows(w.calib_bu_group_left)', 'return rows(w.calib_bu_groups).some((g) => mayHold(i, g, u.id) && rows(w.calib_bu_group_left)'),
  m('inactive-tier', U, 'const held = i.active.some(', 'const held = rows(w.calib_bu_groups).some('),
  // kept edge, both tables, in an active cycle, the key and the tier
  m('kept-edge', G, RET, `return (${sess(PMS, { cmp: '<=' })}) && ok(w.calibration_sessions);`),
  m('kept-edge', G, RET, `return ok(w.pm_calibration_sessions) && (${sess(CAL, { cmp: '<=' })});`),
  m('kept-both', G, RET, 'return ok(w.pm_calibration_sessions) || ok(w.calibration_sessions);'),
  m('kept-active-cycle', G, RET, `return (${sess(PMS, { cycle: false })}) && ok(w.calibration_sessions);`),
  m('kept-active-cycle', G, RET, `return ok(w.pm_calibration_sessions) && (${sess(CAL, { cycle: false })});`),
  m('kept-key', G, RET, `return (${sess(PMS, { tier: 'hod' })}) && ok(w.calibration_sessions);`),
  m('kept-key', G, RET, `return ok(w.pm_calibration_sessions) && (${sess(CAL, { tier: 'hod' })});`),
  m('kept-key', G, RET, `return ok(w.pm_calibration_sessions) && (${sess(CAL, { key: 'String(key.length)' })});`),
  m('kept-both', G, RET, 'return ok(w.calibration_sessions) && ok(w.calibration_sessions);'),
  m('kept-both', G, RET, 'return ok(w.pm_calibration_sessions) && ok(w.pm_calibration_sessions);'),
  m('kept-edge', GM, "'2026-11-23 10:00:00'", "'2026-11-23 18:00:00'"),
  // ---- the group member predicate and label (L283-290)
  m('kept-both', U, 'if (!((kg.calibrator_id !== null && kg.calibrator_id !== undefined && kg.calibrator_id !== u.id) || kept)) return false;', 'if (!(kg.calibrator_id !== null && kg.calibrator_id !== undefined && kg.calibrator_id !== u.id)) return false;'),
  m('grp-member-rule', U, 'p.group_id === gid && p.user_id === u.id)) return true;', 'p.group_id === gid)) return true;'),
  m('grp-member-rule', U, 'p.user_id === u.id && eq(p.business_group, bg)));\n  if (deptHeld)', 'p.user_id === u.id));\n  if (deptHeld)'),
  m('grp-member-rule', U, '\n    && !rows(w.calib_bu_group_out).some((o) => o.group_id === gid && o.user_id === u.id)', ''),
  m('grp-member-rule', U, 'const dept = sqlTrim(u.department);\n  const kg =', 'const dept = u.department;\n  const kg ='),
  m('rv-grp-label', U, 'us.length <= 2 ?', 'us.length <= 3 ?'),
  m('rv-grp-label', U, 'const us = g.units && g.units.length ? g.units : [g.company];', 'const us = [g.company];'),
  // ---- is_buceo_of, is_bgceo_of, the column seat, the seat read (L291-319)
  m('isu-direct', U, 'if (!u) return false;\n  if (!hasContext)', 'if (false as boolean) return false;\n  if (!hasContext)'),
  m('isu-columns', U, '  if (!seats.length) seats = py(u.buceo_bg) && py(u.buceo_company) ? [[u.buceo_bg, u.buceo_company]] : [];\n', ''),
  m('isu-cols-vs-seats', U, 'if (!seats.length) seats = py(u.buceo_bg) && py(u.buceo_company) ? [[u.buceo_bg, u.buceo_company]] : [];', 'seats = seats.concat(py(u.buceo_bg) && py(u.buceo_company) ? [[u.buceo_bg, u.buceo_company]] : []);'),
  m('rv-buceo-who', U, 'let seats = buceoSeats(env, u.id);', 'let seats: [string, string][] = [];'),
  m('isu-no-context', U, 'if (!hasContext) return u.buceo_bg === bg && u.buceo_company === company;', 'if (!hasContext) return false;'),
  m('isu-no-context', U, 'if (!hasContext) return u.buceo_bg === bg && u.buceo_company === company;', 'if (!hasContext) return u.buceo_bg === bg || u.buceo_company === company;'),
  m('isu-no-context', U, 'if (!hasContext) return u.buceo_bg === bg && u.buceo_company === company;', 'if (!hasContext) return u.buceo_company === company;'),
  m('isu-no-context', U, 'if (!hasContext) return u.buceo_bg === bg && u.buceo_company === company;', 'if (!hasContext) return u.buceo_bg === bg;'),
  m('isb-direct', U, '!!u && u.bgceo_bg === bg', 'u.bgceo_bg === bg'),
  m('isb-direct', U, '!!u && u.bgceo_bg === bg', '!!u && py(u.bgceo_bg) && u.bgceo_bg === bg'),
  m('isb-direct', U, '!!u && u.bgceo_bg === bg', "!!u && String(u.bgceo_bg ?? '').trim() === String(bg ?? '').trim()"),
  m('isb-direct', U, '!!u && u.bgceo_bg === bg', '!!u && u.bgceo_bg !== bg'),
  m('isu-columns', U, 'seats = py(u.buceo_bg) && py(u.buceo_company) ?', 'seats = py(u.buceo_bg) || py(u.buceo_company) ?'),
  m('isu-columns', U, 'seats = py(u.buceo_bg) && py(u.buceo_company) ? [[u.buceo_bg, u.buceo_company]] : [];', 'seats = [[u.buceo_bg, u.buceo_company]];'),
  m('isu-columns', U, 'seats = py(u.buceo_bg) && py(u.buceo_company) ? [[u.buceo_bg, u.buceo_company]] : [];', 'seats = [];'),
  m('isu-cache', U, 'cached(env.cache, `_bus_${uid}`', 'cached(env.cache, `_bus_x`'),
  m('isu-seats', U, 'byteCompare(a[0], b[0]) || byteCompare(a[1], b[1])', 'byteCompare(b[0], a[0]) || byteCompare(a[1], b[1])'),
  m('isu-seats', U, 'byteCompare(a[0], b[0]) || byteCompare(a[1], b[1])', 'byteCompare(a[1], b[1]) || byteCompare(a[0], b[0])'),
  m('isu-seats', U, '.filter((r) => r.user_id === uid)', '.filter((r) => r.user_id !== uid)'),
  m('isu-cache', U, 'cached(env.cache, `_bus_${uid}`', 'cached(null, `_bus_${uid}`'),
  // ---- the org display names (L320-343)
  m('disp-company', U, 'return !py(company) ? company :', 'return !py(company) ? null :'),
  m('disp-proper', U, '|| properName(company);', '|| company;'),
  m('disp-company', U, 'm.co.get(`${bg}', 'm.co.get(`${null}'),
  m('disp-bg', U, 'return !py(bg) ? bg :', 'return !py(bg) ? null :'),
  m('disp-proper', U, '|| properName(bg);', '|| bg;'),
  m('disp-bg', U, '(w.org_bg_display ?? []).filter(keep)', '(w.org_bg_display ?? []).filter((r) => r.preferred_name !== null && r.preferred_name !== undefined)'),
  m('disp-blank', U, '(w.org_units ?? []).filter(keep)', '(w.org_units ?? []).filter((r) => r.preferred_name !== null && r.preferred_name !== undefined)'),
  m('disp-cache', U, "cached(env.cache, '__disp', () => orgDisplayMap(env.w))", 'orgDisplayMap(env.w)'),
  m('disp-cache', U, "cached(env.cache, '__disp', () =>", "cached(env.cache, `__disp${Math.random()}`, () =>"),
  m('disp-proper', SG, raw` || /\p{Ll}/u.test(s)`, ''),
  m('disp-proper', SG, 'properKeepUpper.has(w) || ', ''),
  m('disp-proper', SG, 'properRoman.has(w) || ', ''),
  m('disp-proper', SG, '!first && properSmall.has(w.toLowerCase())', 'properSmall.has(w.toLowerCase())'),
  m('disp-proper', SG, raw`/[0-9]/.test(w) || `, ''),
  m('disp-proper', SG, `w.split("'").map((p) => p.slice(0, 1) + p.slice(1).toLowerCase()).join("'")`, 'w.slice(0, 1) + w.slice(1).toLowerCase()'),
  // ---- the calibration unit on file (L344-348)
  m(['cu-sql', 'cu-pool', 'cu-grp'], U, 'return env.calibu ? (py(u.calib_company) ? ((u.calib_business_group', 'return false ? (py(u.calib_company) ? ((u.calib_business_group'),
  m(['cu-sql', 'cu-pool', 'cu-grp'], U, "? ((u.calib_business_group as string | null) ?? null)", "? (u.business_group ?? '')"),
  m(['cu-sql', 'cu-pool', 'cu-grp'], U, "(py(u.calib_company) ? u.calib_company : (u.company ?? ''))", "(u.calib_company ?? u.company ?? '')"),
  m(['cu-sql', 'cu-pool', 'cu-grp'], U, 'return env.calibu ? (py(u.calib_company) ? u.calib_company', 'return false ? (py(u.calib_company) ? u.calib_company'),
  // ---- review 2026-12-14: what each rule SELECTS (X1-X39)
  m('cj-one-row', U, 'if (mem.length <= 1) return null;', 'if (rows.length <= 1) return null;'),
  m('rv-others', RS, '(h.pm_kpi_targets ?? []).filter((t) => periodId === t.cycle_id).map((t) => t.subject_id))) };', '(h.pm_kpi_targets ?? []).filter((t) => periodId + 1 === t.cycle_id).map((t) => t.subject_id))) };'),
  m('rv-others', U, 'pool(u) && buGrouped(i, u)), pop)', 'pool(u) && buGrouped(i, u) && buceoBox(i, u)), pop)'),
  m('part-pm-module', RS, "opts.hod.nowMs(), ['pm']);\n    return", 'opts.hod.nowMs());\n    return'),
  mm('part-grade-offline-unit', { [RD]: [[NO360, ''], [GRADE, ''], [UNIT, ''], [OFFLINE, '']] }),
  m('part-role', RD, '    if (!opens) return false;\n', ''),
  m('part-added', RD, 'if (!f.added.has(u.id)) {', 'if (true) {'),
  m('part-removed', RD, '    if (f.removed.has(u.id)) return false;\n', ''),
  m('part-demo', RD, "if (u.is_demo !== 0 && u.is_demo !== undefined && u.is_demo !== null) { if (u.is_demo !== 0) return false; }", ''),
  // ---- the gates' admin-not-super twins (X18 / X19)
  m('rv-buceo-who', RS, 'isBuceoOf(env, me, bg, c, hasCtx)) || isSuper(u)))', "isBuceoOf(env, me, bg, c, hasCtx)) || u.role === 'admin'))"),
  m('rvg-who', RS, 'if (!(isBgceoOf(me, bg) || isSuper(u))) throw new Abort(403);', "if (!(isBgceoOf(me, bg) || u.role === 'admin')) throw new Abort(403);"),
  // ---- fix round: participation precedence
  m('part-precedence', RD, LEFT, ''),
  m('part-precedence', RD, NO360, ''),
  mm('part-precedence', { [RD]: [[GRADE, ''], [UNIT, '']] }),
  m('part-precedence', RD, OFFLINE, ''),
  // ---- review fix round 2026-12-16: twins for what moved into the port, and the unit twins the review found missing
  m('cu-diff-unit', U, 'export function buLeftTier(i: UnitIdx, u: Obj): boolean {\n  const bg = calibBgOf(i.env, u); const co = calibUnitOf(i.env, u);', 'export function buLeftTier(i: UnitIdx, u: Obj): boolean {\n  const bg = calibBgOf(i.env, u); const co = (u.company ?? null);'),
  m('cu-diff-unit', U, 'export function buGrouped(i: UnitIdx, u: Obj): boolean {\n  const bg = calibBgOf(i.env, u); const co = calibUnitOf(i.env, u);', 'export function buGrouped(i: UnitIdx, u: Obj): boolean {\n  const bg = calibBgOf(i.env, u); const co = (u.company ?? null);'),
  m('cu-diff-unit', U, 'export function buGroupMember(i: UnitIdx, gid: number, u: Obj): boolean {\n  const w = i.env.w; const bg = calibBgOf(i.env, u); const co = calibUnitOf(i.env, u);', 'export function buGroupMember(i: UnitIdx, gid: number, u: Obj): boolean {\n  const w = i.env.w; const bg = calibBgOf(i.env, u); const co = (u.company ?? null);'),
  m('cu-diff-unit', U, 'export function buceoBox(i: UnitIdx, u: Obj): boolean {\n  const bg = calibBgOf(i.env, u); const co = calibUnitOf(i.env, u);', 'export function buceoBox(i: UnitIdx, u: Obj): boolean {\n  const bg = calibBgOf(i.env, u); const co = (u.company ?? null);'),
  m('cu-diff-unit', U, 'export function buLeftTier(i: UnitIdx, u: Obj): boolean {\n  const bg = calibBgOf(i.env, u);', 'export function buLeftTier(i: UnitIdx, u: Obj): boolean {\n  const bg = (u.business_group ?? null);'),
  m('cu-diff-unit', U, 'export function buGrouped(i: UnitIdx, u: Obj): boolean {\n  const bg = calibBgOf(i.env, u);', 'export function buGrouped(i: UnitIdx, u: Obj): boolean {\n  const bg = (u.business_group ?? null);'),
  m('cu-diff-unit', U, 'export function buGroupMember(i: UnitIdx, gid: number, u: Obj): boolean {\n  const w = i.env.w; const bg = calibBgOf(i.env, u);', 'export function buGroupMember(i: UnitIdx, gid: number, u: Obj): boolean {\n  const w = i.env.w; const bg = (u.business_group ?? null);'),
  m('cu-diff-unit', U, 'export function bgcfoToBgceo(i: UnitIdx, u: Obj): boolean {\n  const bg = calibBgOf(i.env, u);', 'export function bgcfoToBgceo(i: UnitIdx, u: Obj): boolean {\n  const bg = (u.business_group ?? null);'),
  m('cu-diff-unit', U, 'export function buceoBox(i: UnitIdx, u: Obj): boolean {\n  const bg = calibBgOf(i.env, u);', 'export function buceoBox(i: UnitIdx, u: Obj): boolean {\n  const bg = (u.business_group ?? null);'),
  m('ord-case', U, '.sort(byName);\n}\n/** bu_unit_others', '.sort((a, b) => a.id - b.id);\n}\n/** bu_unit_others'),
  m('ord-case', U, 'pool(u) && buGrouped(i, u)), pop);', 'pool(u) && buGrouped(i, u)), pop).sort((a, b) => a.id - b.id);'),
  m('rv-grp-members', U, 'x.business_group === bg && buGroupMember(i, gid, x)', 'x.business_group !== bg && buGroupMember(i, gid, x)'),
  m('rv-grp-members', U, 'x.business_group === bg && buGroupMember(i, gid, x)', 'x.business_group === bg && !buGroupMember(i, gid, x)'),
  m('rv-grp-members', RS, 'groupPeople(ur.env, scope.bg, scope.gid)', 'groupPeople(ur.env, scope.bg, scope.gid + 1)'),
  m('rv-grp-param', RS, 'scope = { kind: \'grp\', bg, gid: grp.id };', 'scope = { kind: \'grp\', bg, gid: kw.grp as number };'), // X1: the grp param as passed
  mm('rvg-key', { [U]: [["if (tier === 'buceo') return kw.grp", "if (tier === 'group') return kw.grp"], ["if (tier === 'group') return String(need(kw, 'group_id'))", "if (tier === 'buceo') return String(need(kw, 'group_id'))"]] }),
  m('grp-units-order', G, 'g.units = us.size ? [...us].sort() :', 'g.units = us.size ? [...us].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0)) :'),
  // ---- the 4d follow-up gaps (split step 3a, 2026-12-17): each row twins a new Python row and its case (gap-*)
  m('ord-tie-rev', U, 'byteCompare(a.full_name, b.full_name) || a.id - b.id;', 'byteCompare(a.full_name, b.full_name);'),
  m('ord-tie-rev', U, 'byteCompare(a.full_name, b.full_name) || a.id - b.id;', 'byteCompare(a.full_name, b.full_name) || b.id - a.id;'),
  m('cu-null-own-bg', U, '|| (eq(u.calib_business_group, bg) && inUnits(u.calib_company))', '|| (eq(u.calib_business_group, bg) && inUnits(u.calib_company) && u.business_group !== null)'), // X25
  m('cu-calib-bg-null', U, "((u.calib_business_group as string | null) ?? null)", "((u.calib_business_group as string | null) ?? '')"),
  m('cu-null-own-bg', U, ": (u.business_group ?? '')) : (u.business_group ?? null);", ": (u.business_group ?? null)) : (u.business_group ?? null);"),
  m('cj-members-cycle', U, 'x.cycle_id === cid && x.business_group === bg && x.lead === r.lead', 'x.business_group === bg && x.lead === r.lead'),
  m('cj-cycle', U, 'x.cycle_id === cid && x.business_group === bg && x.company === company', 'x.business_group === bg && x.company === company'),
  m('key-direct', U, "return kw.grp ? groupScopeKey(kw.grp as number) : need(kw, 'company');", "return kw.grp !== undefined && kw.grp !== null ? groupScopeKey(kw.grp as number) : need(kw, 'company');"),
  m('key-direct', U, "return kw.grp ? groupScopeKey(kw.grp as number) : need(kw, 'company');", "return 'grp' in kw ? groupScopeKey(kw.grp as number) : need(kw, 'company');"),
  m('key-direct', U, "groupScopeKey(kw.grp as number) : need(kw, 'company');", 'groupScopeKey(kw.grp as number) : kw.company;'),
  m('key-direct', U, "return String(need(kw, 'group_id'));", "return need(kw, 'group_id');"),
  m('key-direct', U, "return String(need(kw, 'group_id'));", 'return String(kw.group_id);'),
  m('key-direct', U, "return need(kw, 'bg');", 'return kw.bg;'),
  m('key-direct', U, "hodScopeKey(need(kw, 'hod_id') as never)", 'hodScopeKey(kw.hod_id as never)'),
  m('rvg-box-null', U, ' && !(py(u.bgceo_bg) && (u.business_group === null || u.business_group === undefined));', ';'),
  m('rvg-box-null', U, '(u.business_group === null || u.business_group === undefined));', 'false);'),
  m('rv-others-cycle', RS, '.filter((t) => periodId === t.cycle_id)', '.filter(() => true)'),
  m('rv-grp-bg', U, 'env.w.users.filter((x) => x.business_group === bg && buGroupMember(i, gid, x))', 'env.w.users.filter((x) => buGroupMember(i, gid, x))'),
  m('disp-cache-resolver', U, "cached(env.cache, '__disp', () => orgDisplayMap(env.w))", 'orgDisplayMap(env.w)'),
  mm('disp-cache-resolver', { [RS]: [['displayMapOf, groupPeople,', 'displayMapOf, orgDisplayMap, groupPeople,'], ['displayCompany(dm, bg, company) as string', 'displayCompany(orgDisplayMap(env.w), bg, company) as string']] }),
  mm('disp-cache-resolver', { [RS]: [['displayMapOf, groupPeople,', 'displayMapOf, orgDisplayMap, groupPeople,'], ['displayBg(dm, bg) as string', 'displayBg(orgDisplayMap(env.w), bg) as string']] }),
  mm('disp-cache-resolver', { [RS]: [['displayMapOf, groupPeople,', 'displayMapOf, orgDisplayMap, groupPeople,'], ['buGroupLabelShown(displayMapOf(opts.unit!.env), bg, grp)', 'buGroupLabelShown(orgDisplayMap(opts.unit!.env.w), bg, grp)']] }),
  m('disp-cache-resolver', U, 'joinLabel(displayMapOf(env), bg as string, mem)', 'joinLabel(orgDisplayMap(env.w), bg as string, mem)'),
];
// CASE GAPS: none open. The six TS-twin survivors of the 4d review (X24 tied names, X25 NULL own business_group, calibBgOf NULL, calib_join cycle filter, rv-others other-cycle targets, groupPeople bg filter) and the display-cache / scope-key / bgceoBox NULL twins are pinned by the gap-* cases and the rows above (2026-12-17).
//  The grp tier's scopeWhere text (`business_group=? AND id IN (SELECT user_id FROM calib_bu_group_people WHERE group_id=?)`) is the 4c text, i.e. named people only; OneHR's 4d rule is `business_group=? AND bu_group_member_sql()`. The port gives no scopeIds for grp (the runner takes them from groupPeople), so a real consumer of scopeWhere (the read-only Offline list) would read the 4c rule: carry both when that consumer is ported.
export const EQUIVALENT_B: Mutant[] = [];
export const PYTHON_ONLY_B: PyOnly[] = [
  { tags: ['rvg-box-null'], why: 'Python EQUIVALENT row `COALESCE(NOT (...), 0)` of bgceo_box_sql: in a WHERE conjunction a NULL predicate and 0 both reject the row, so the SQL text edit changes nothing; the TS rule holds no SQL text, its NULL case is the rvg-box-null rows above.' },
];
