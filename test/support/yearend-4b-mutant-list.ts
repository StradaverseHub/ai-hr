// Year-End 4b part 2: the TS mutant rows. One row per `many(...)` call of scripts/onehr-parity/tests/test_yearend_4b.py MUTANTS (a call with several guards is one row carrying all
// its tags; 209 per-guard rows in all), one text edit set per row. No vitest import. Test: test/onehr-yearend-4b-mutants.test.ts.
// SQL-text mutants twin the world's store adapter (test/support/yearend-4b-world.ts holds the Python SQL as TS predicates; the Postgres store gets its own slice).
export type Edits = Record<string, [string, string][]>;
export interface Mutant { tags: string[]; edits: Edits }
export interface PyOnly { tags: string[]; why: string }
const P = 'packs/performance/onehr/';
export const MODEL = `${P}yearend-late-close-model.ts`; export const W = 'test/support/yearend-4b-world.ts';
const LP = `${P}yearend-late-pass-model.ts`; const R2 = `${P}yearend-tbox-round2-model.ts`; const GS = `${P}yearend-calibration-group-service.ts`; const BGM = `${P}midyear-hod-review-model.ts`;
const m = (tags: string, file: string, from: string, to: string): Mutant => ({ tags: tags.split(' '), edits: { [file]: [[from, to]] } });
const mm = (tags: string, edits: Edits): Mutant => ({ tags: tags.split(' '), edits });

// the world's store lines
const CR_HEAD = 'if (p.cycle_id !== q.cycleId || p.user_id !== q.userId || !q.cells.includes(p.cell) || p.closed_at !== null) continue;';
const CR_EXP = 'if (q.running && !(p.until_at !== null && p.until_at > q.nowUtc)) continue;';
const CR_SCOPE = 'if (q.scopes !== null && !(p.scope_key !== null && q.scopes.includes(String(p.scope_key)))) continue;';
const CS_HEAD = 'if (p.cycle_id !== q.cycleId || !q.cells.includes(p.cell) || p.closed_at !== null) continue;';
const CS_EXP = 'if (!(p.until_at !== null && p.until_at > q.nowUtc)) continue;';
const CS_SCOPE = 'if (!(p.scope_key !== null && q.scopes.includes(String(p.scope_key)))) continue;';
const CR_SET = 'p.closed_at = q.nowUtc; p.closed_by = q.by; p.close_kind = q.kind; n++;';
const CS_SET = "p.closed_at = q.nowUtc; p.closed_by = q.by; p.close_kind = 'used'; n++;";
const COMMIT = (set: string): string => `${set} { const o = t.late_passes.find((x: Row) => x.id === p.id); if (o) Object.assign(o, p); }`;
const SL = 'return sessTable(tbl).some((r) => r.cycle_id === cid && r.tier === tier && String(r.scope_key) === key && bg !== null && r.business_group === bg && (r.locked_at ?? null) !== null);';
const GLK = "return sessTable(tbl).some((r) => r.cycle_id === cid && r.tier === 'group' && String(r.scope_key) === key && (r.locked_at ?? null) !== null);";
const BU_SKIP = 'if (bg === null || u.business_group !== bg || u.role === \'admin\' || !(u.company ?? \'\') || !inPopulation(u, f)) continue;';
const BU_ADD = 'n.set(u.company, (n.get(u.company) ?? 0) + 1);';
const BU_LOCKS = 'return t.talent_box_bu_locks.filter((r) => (r.period_id === cid || r.cycle_id === cid) && bg !== null && r.business_group === bg).sort((a, b) => a.id - b.id)';
const HP = 'ids.includes(u.hod_id) && u.role !== \'admin\' && inPopulation(u, f, { bgceoBox: false }))';
const ADM = ' && u.role !== \'admin\'';
const PM_SESS = "lateSessLocked(s, cid, 'pm_calibration_sessions', tier, key, bg)";
const SCL_PM = `if (!(await ${PM_SESS})) return false;`;
const GL_PM = "if (!(await s.groupSessLocked('pm_calibration_sessions', cid, key))) return false;";
const AL_GRP = "return lateCloseScopes(s, env, 'tb_bgceo', [GC_SCOPE_PREFIX + pyStr(scope)], cid, by);";
const AL_HOD = "return lateCloseScopes(s, env, 'pm_hod', [String(hid)], cid, by);";
const AL_BU_LOOP = "for (const k of scopes) if (!(await lateScopeLocked(s, env, cid, 'buceo', k, bg))) return 0;";
const AL_BU_CLOSE = "return lateCloseScopes(s, env, 'pm_buceo', scopes, cid, by);";
const AL_BG = "if (whole || (units.length && units.every((x) => x.locked))) return lateCloseScopes(s, env, 'tb_bgceo', [bg], cid, by);";
const AX = 'if (hodReviewSubmitted((await hodReviewAxes(s, env, [hid])).get(hid))) return lateCloseScopes';
const LS_FILTER = 'return (scope as unknown[]).filter(truthy).map(pyStr);';
const MODULE_GATE = 'if (!(cyc && (await env.cycleModuleOn(module)))) continue;';

export const MUTANTS: Mutant[] = [
  // ---- _late_close
  m('cl-cycle', MODEL, 'const cid = opt.cycleId || (await env.activeCycleId());', 'const cid = await env.activeCycleId();'),
  m('cl-cycle', MODEL, 'const cid = opt.cycleId || (await env.activeCycleId());', 'const cid = opt.cycleId !== null && opt.cycleId !== undefined ? opt.cycleId : await env.activeCycleId();'),
  m('cl-no-user', MODEL, 'if (!cid || !userId) return 0;', 'if (!cid) return 0;'),
  m('cl-no-cycle', MODEL, 'if (!cid || !userId) return 0;', 'if (!userId) return 0;'),
  m('cl-alias', MODEL, 'expanded.push(...(Object.prototype.hasOwnProperty.call(LATE_CELL_ALIAS, cc) ? LATE_CELL_ALIAS[cc] : [cc]));', 'expanded.push(cc);'),
  m('cl-cells-list', MODEL, "const list = typeof cells === 'string' ? [cells] : cells;", 'const list = [cells as string];'),
  mm('cl-closed', { [W]: [[CR_HEAD, CR_HEAD.replace(' || p.closed_at !== null', '')]] }),
  mm('cl-cells-list cl-alias', { [W]: [[CR_HEAD, CR_HEAD.replace('!q.cells', 'q.cells')]] }),
  m('cl-kind-used cl-kind-ended', MODEL, "running: kind === 'used',", "running: kind !== 'used',"),
  mm('cl-expiry-edge', { [W]: [[CR_EXP, CR_EXP.replace('p.until_at > q.nowUtc', 'p.until_at >= q.nowUtc')]] }),
  mm('cl-expiry-edge', { [W]: [[CR_EXP, CR_EXP.replace('p.until_at > q.nowUtc', 'p.until_at > fmtSec((parseWhen(q.nowUtc) as number) + 8 * HOUR)')]] }),
  mm('cl-expiry-edge', { [W]: [[CR_EXP, CR_EXP.replace('p.until_at > q.nowUtc', 'p.until_at > fmtSec((parseWhen(q.nowUtc) as number) - 8 * HOUR)')]] }),
  mm('cl-kind-used cl-expiry-edge', { [W]: [[CR_EXP, 'void 0;']] }),
  mm('cl-closed-at', { [W]: [[CR_SET, CR_SET.replace('p.closed_at = q.nowUtc', 'p.closed_at = fmtSec((parseWhen(q.nowUtc) as number) + 8 * HOUR)')]] }),
  m('cl-by', MODEL, 'by: opt.by ?? null, nowUtc', 'by: null, nowUtc'),
  m('cl-kind-ended', MODEL, 'cells: expanded, kind, running:', "cells: expanded, kind: 'used', running:"),
  m('cl-user', MODEL, 'userId, cells: expanded', 'userId: userId + 1, cells: expanded'),
  m('cl-cycle', MODEL, 'cycleId: cid, userId', 'cycleId: cid + 1, userId'),
  m('cl-subject-empty', MODEL, 'if (Array.isArray(sid)) { if (!sid.length) return 0;', 'if (Array.isArray(sid)) { if (false) return 0;'),
  mm('cl-subject-list', { [W]: [['if (q.subjectIn !== null && !q.subjectIn.includes(p.subject_id)) continue;', 'if (q.subjectIn !== null && q.subjectIn.includes(p.subject_id)) continue;']] }),
  m('cl-subject', MODEL, 'else if (sid !== null && sid !== undefined) subjectEq = sid as number;', 'else if (truthy(sid)) subjectEq = sid as number;'),
  mm('cl-subject', { [W]: [['if (q.subjectEq !== null && p.subject_id !== q.subjectEq) continue;', 'if (q.subjectEq !== null && p.subject_id === q.subjectEq) continue;']] }),
  m('cl-scope-empty', MODEL, 'if (sc !== null && !sc.length) return 0;', 'if (sc !== null && false) return 0;'),
  m('cl-scope-empty', MODEL, 'if (sc !== null && !sc.length) return 0;', 'if (false) return 0;'),
  mm('cl-scope cl-scope-list', { [W]: [[CR_SCOPE, 'if (q.scopes !== null && !(p.scope_key !== null && !q.scopes.includes(String(p.scope_key)))) continue;']] }),
  m('cl-no-table', MODEL, "if ((e as Error).name === 'OperationalError') return 0;", "if ((e as Error).name === 'OperationalError') return -1;"),
  mm('cl-caller-commits', { [W]: [[CR_SET, COMMIT(CR_SET)]] }),
  // ---- _late_scopes
  m('cl-scope-none', LP, 'if (scope === null || scope === undefined) return null;', 'if (scope === null || scope === undefined) return [];'),
  m('cl-scope cl-scope-list', LP, "if (typeof scope === 'string') return [scope];", "if (typeof scope === 'string') return [...scope];"),
  m('cl-scope-list', LP, LS_FILTER, 'return (scope as unknown[]).filter((x) => x !== null && x !== undefined).map(pyStr);'),
  // ---- _late_close_scopes
  m('cs-alias', MODEL, 'const cells = Object.prototype.hasOwnProperty.call(LATE_CELL_ALIAS, cell) ? LATE_CELL_ALIAS[cell] : [cell];', 'const cells = [cell];'),
  mm('cs-kind', { [W]: [[CS_SET, CS_SET.replace("'used'", "'ended'")]] }),
  mm('cs-running', { [W]: [[CS_HEAD, CS_HEAD.replace(' || p.closed_at !== null', '')]] }),
  mm('cs-running al-hod-expired', { [W]: [[CS_EXP, 'void 0;']] }),
  mm('cs-expiry-edge al-expiry-edge', { [W]: [[CS_EXP, CS_EXP.replace('p.until_at > q.nowUtc', 'p.until_at >= q.nowUtc')]] }),
  mm('cs-expiry-edge al-expiry-edge', { [W]: [[CS_EXP, CS_EXP.replace('p.until_at > q.nowUtc', 'p.until_at > fmtSec((parseWhen(q.nowUtc) as number) + 8 * HOUR)')]] }),
  mm('cs-scope', { [W]: [[CS_SCOPE, 'if (!(p.scope_key !== null && !q.scopes.includes(String(p.scope_key)))) continue;']] }),
  mm('cs-cells', { [W]: [[CS_HEAD, CS_HEAD.replace('!q.cells', 'q.cells')]] }),
  m('cs-cycle', MODEL, 'return s.closeScopes({ cycleId: cid, cells', 'return s.closeScopes({ cycleId: cid + 1, cells'),
  m('cs-by', MODEL, 'scopes: scopes.map(textOf), by, nowUtc', 'scopes: scopes.map(textOf), by: null, nowUtc'),
  mm('al-caller-commits', { [W]: [[CS_SET, COMMIT(CS_SET)]] }),
  // ---- _late_sess_locked / _late_scope_locked / _late_group_locked / cycle_has_potential
  mm('sl-sess-cycle', { [W]: [[SL, SL.replace('r.cycle_id === cid', 'r.cycle_id !== cid')]] }),
  mm('sl-sess-tier', { [W]: [[SL, SL.replace('r.tier === tier', 'r.tier !== tier')]] }),
  mm('sl-sess-key', { [W]: [[SL, SL.replace('String(r.scope_key) === key', 'String(r.scope_key) !== key')]] }),
  mm('sl-sess-bg', { [W]: [[SL, SL.replace('r.business_group === bg', 'r.business_group !== bg')]] }),
  mm('sl-sess-locked', { [W]: [[SL, SL.replace('(r.locked_at ?? null) !== null', '(r.locked_at ?? null) === null')]] }),
  m('sl-cg-cycle', MODEL, "if (tier === 'buceo' && cid === (await env.activeCycleId())) {", "if (tier === 'buceo') {"),
  m('sl-cg-tier', MODEL, "if (tier === 'buceo' && cid === (await env.activeCycleId())) {", 'if (cid === (await env.activeCycleId())) {'),
  m('sl-cg-bg', MODEL, '.some((b) => b.businessGroup === bg && b.key === key)', '.some((b) => b.key === key)'),
  m('sl-cg-open', MODEL, 'b.key === key)) return false;', 'b.key === key)) return true;'),
  m('sl-cg-open', MODEL, "if (tier === 'buceo' && cid === (await env.activeCycleId())) {", 'if (false) {'),
  m('sl-both-axes sl-pm-only', MODEL, SCL_PM, `if (await ${PM_SESS}) return true;`),
  m('sl-pot-only', MODEL, SCL_PM, `if (!(await lateSessLocked(s, cid, 'calibration_sessions', tier, key, bg))) return false;`),
  m('sl-pm-only', MODEL, "|| lateSessLocked(s, cid, 'calibration_sessions', tier, key, bg);", "|| lateSessLocked(s, cid, 'pm_calibration_sessions', tier, key, bg);"),
  m('sl-no-potential al-buceo-no-potential al-bgceo-no-potential', MODEL, "return !(await cycleHasPotential(s, env, cid)) || lateSessLocked(s, cid, 'calibration_sessions'", "return false || lateSessLocked(s, cid, 'calibration_sessions'"),
  m('sl-both-axes sl-none', MODEL, "return !(await cycleHasPotential(s, env, cid)) || lateSessLocked(s, cid, 'calibration_sessions'", "return true || lateSessLocked(s, cid, 'calibration_sessions'"),
  m('sl-none', MODEL, SCL_PM, `if (await ${PM_SESS}) return false;`),
  m('sl-tier sl-bg', MODEL, SCL_PM, SCL_PM.replace('tier, key, bg', 'tier, bg, key')),
  m('sl-cycle-arg', MODEL, SCL_PM, SCL_PM.replace('(s, cid,', '(s, 0,')),
  m('sl-no-potential', MODEL, 'if (!cycleId) return true;', 'if (!cycleId) return false;'),
  m('sl-no-potential', MODEL, 'c.set(k, !(await s.cycleNoPotential(cycleId)));', 'c.set(k, await s.cycleNoPotential(cycleId));'),
  m('sl-no-potential', MODEL, 'const k = `_hp_${cycleId}`;', "const k = '_hp';"),
  m('sl-potential-cache', MODEL, 'if (!c.has(k)) c.set(k, !(await s.cycleNoPotential(cycleId)));', 'if (true) c.set(k, !(await s.cycleNoPotential(cycleId)));'),
  mm('gl-tier', { [W]: [[GLK, GLK.replace("'group'", "'buceo'")]] }),
  mm('gl-cycle', { [W]: [[GLK, GLK.replace('r.cycle_id === cid', 'r.cycle_id !== cid')]] }),
  mm('gl-key', { [W]: [[GLK, GLK.replace('String(r.scope_key) === key', 'String(r.scope_key) !== key')]] }),
  m('gl-both gl-pm-only', MODEL, GL_PM, "if (await s.groupSessLocked('pm_calibration_sessions', cid, key)) return true;"),
  m('gl-pot-only', MODEL, GL_PM, "if (!(await s.groupSessLocked('calibration_sessions', cid, key))) return false;"),
  m('gl-pm-only', MODEL, "|| s.groupSessLocked('calibration_sessions', cid, key);", "|| s.groupSessLocked('pm_calibration_sessions', cid, key);"),
  m('gl-no-potential al-group-no-potential', MODEL, 'return !(await cycleHasPotential(s, env, cid)) || s.groupSessLocked(', 'return false || s.groupSessLocked('),
  // ---- _late_bg_units
  mm('bu-admin', { [W]: [[BU_SKIP, BU_SKIP.replace(" || u.role === 'admin'", '')]] }),
  mm('bu-no-unit', { [W]: [[BU_SKIP, BU_SKIP.replace("!(u.company ?? '')", '(u.company ?? null) === null')]] }),
  mm('bu-bgceo-box', { [W]: [[BU_SKIP, BU_SKIP.replace('!inPopulation(u, f)', '!inPopulation(u, f, { bgceoBox: false })')]] }),
  mm('bu-participant', { [W]: [[BU_SKIP, BU_SKIP.replace('!inPopulation(u, f)', "(u.bgceo_bg !== null && u.bgceo_bg !== undefined && u.bgceo_bg !== '' && u.bgceo_bg === u.business_group)")]] }),
  mm('bu-order', { [W]: [['.sort((a, b) => sCmp(a[0], b[0]))', '.sort((a, b) => sCmp(a[0].toLowerCase(), b[0].toLowerCase()))']] }),
  mm('bu-order', { [W]: [['.sort((a, b) => sCmp(a[0], b[0]))', '.sort((a, b) => sCmp(b[0], a[0]))']] }),
  mm('bu-count', { [W]: [['const f = facts(); const n = new Map<string, number>();', 'const f = facts(); const n = new Map<string, number>(); const dd = new Set<string>();'],
    [BU_ADD, "{ const k = `${u.company}|${u.department}`; if (!dd.has(k)) { dd.add(k); n.set(u.company, (n.get(u.company) ?? 0) + 1); } else if (!n.has(u.company)) n.set(u.company, 0); }"]] }),
  mm('bu-lock-keys al-bgceo-lock-cycle', { [W]: [[BU_LOCKS, BU_LOCKS.replace('r.period_id === cid || r.cycle_id === cid', 'r.period_id === cid && r.cycle_id === cid')]] }),
  mm('bu-lock-keys', { [W]: [[BU_LOCKS, BU_LOCKS.replace('r.period_id === cid || r.cycle_id === cid', 'r.cycle_id === cid || r.cycle_id === cid')]] }),
  mm('bu-lock-bg', { [W]: [[BU_LOCKS, BU_LOCKS.replace('r.business_group === bg', 'r.business_group !== bg')]] }),
  mm('bu-lock-dup', { [W]: [[BU_LOCKS, BU_LOCKS.replace('a.id - b.id', 'b.id - a.id')]] }),
  m('bu-whole bu-whole-sessions', MODEL, "const whole = await lateScopeLocked(s, env, cid, 'bgceo', bg, bg);", 'const whole = false;'),
  m('bu-whole', MODEL, 'locked: whole || locks.has(company),', 'locked: locks.has(company),'),
  m('bu-locks', MODEL, 'locked: whole || locks.has(company),', 'locked: whole && locks.has(company),'),
  m('bu-locks', MODEL, 'locked: whole || locks.has(company),', 'locked: whole || !locks.has(company),'),
  m('bu-at-myt', MODEL, 'stDay(myt(locks.get(company) as string))', 'stDay(locks.get(company) as string)'),
  m('bu-whole-sessions', MODEL, "const whole = await lateScopeLocked(s, env, cid, 'bgceo', bg, bg);", "const whole = await lateScopeLocked(s, env, cid, 'buceo', bg, bg);"),
  m('bu-st-day', R2, '    if (t !== null) return fmtMin(t + 8 * HOUR);\n  }\n  return ts;', '    if (t !== null) return fmtMin(t + 8 * HOUR);\n  }\n  return null as never;'),
  m('bu-at-myt', R2, 'return fmtMin(t + 8 * HOUR);\n  }\n  return ts;', 'return fmtMin(t + 0 * HOUR);\n  }\n  return ts;'),
  m('bu-at-format', R2, "const norm = (raw: unknown): string => String(raw).trim().replace(/T/g, ' ');", 'const norm = (raw: unknown): string => String(raw).trim();'),
  m('bu-at-format', R2, "for (const k of ['sec', 'min'] as const) {\n    const t = strptime(s, k);\n    if (t !== null) return fmtMin", "for (const k of ['sec'] as const) {\n    const t = strptime(s, k);\n    if (t !== null) return fmtMin"),
  m('bu-at-garbage bu-st-day', MODEL, "if (!m) return '';", 'if (!m) return pyStr(raw);'),
  m('bu-st-day', MODEL, 'return `${d} ${MON[mo - 1]} ${y}`;', "return `${String(d).padStart(2, '0')} ${MON[mo - 1]} ${y}`;"),
  m('bu-st-day', MODEL, 'const s = pyStr(raw).slice(0, 10);', 'const s = pyStr(raw).slice(0, 7);'),
  // ---- hod_review_axes / hod_review_submitted
  m('ha-none ha-calibrator', MODEL, 'if (!ids.length) return out;', 'if (false) return out;'),
  m('ha-none', MODEL, '(hodIds ?? []).filter(truthy).map(pyInt)', '(hodIds ?? []).map(pyInt)'),
  m('ha-calibrator', MODEL, 'asInts.filter((i) => i && !held.has(i))', 'asInts.filter((i) => i && held.has(i))'),
  m('ha-calibrator', MODEL, 'asInts.filter((i) => i && !held.has(i))', 'asInts.filter((i) => i)'),
  m('ha-batch', MODEL, 'for (let i = 0; i < ids.length; i += 800) chunks', 'for (let i = 0; i < ids.length; i += 801) chunks'),
  m('ha-batch', MODEL, 'chunks.push(ids.slice(i, i + 800))', 'chunks.push(ids.slice(i + 1, i + 801))'),
  mm('ha-population', { [W]: [[HP, HP.replace(ADM, '')]] }),
  m('ha-module-pm ha-module-pot', MODEL, 'for (const h of has) out.set(h, { pm: null, pot: null });', 'for (const h of has) out.set(h, { pm: false, pot: false });'),
  m('ha-pm-reads-period ha-pot-reads-cycle', MODEL, "const cyc = axis === 'pm' ? pid : cid;", "const cyc = axis === 'pm' ? cid : pid;"),
  m('ha-module-pm ha-module-pot al-hod-module', MODEL, MODULE_GATE, 'if (!cyc) continue;'),
  m('ha-no-cycle ha-period al-hod-module', MODEL, MODULE_GATE, 'if (!(await env.cycleModuleOn(module))) continue;'),
  m('ha-modules-recorded', MODEL, MODULE_GATE, 'if (!((await env.cycleModuleOn(module)) && cyc)) continue;'),
  m('ha-no-review', MODEL, 'for (const h of has) out.set(h, { pm: null, pot: null });', 'for (const h of ids) out.set(h, { pm: null, pot: null });'),
  m('ha-bad-id', MODEL, '.filter(truthy).map(pyInt)', '.filter(truthy).map((x) => x as number)'),
  m('ha-scored', MODEL, 'if (scored === null || scored.has(h))', 'if (true)'),
  m('ha-scored', MODEL, "if (axis === 'pm') { scored = new Set();", "if (false) { scored = new Set();"),
  m('ha-scored-cycle', MODEL, 'await s.hodsScored(ch, cyc)', 'await s.hodsScored(ch, cyc + 1)'),
  mm('ha-tier', { [W]: [["r.tier === 'hod' && (r.locked_at ?? null) !== null", "r.tier === 'buceo' && (r.locked_at ?? null) !== null"]] }),
  mm('ha-locked', { [W]: [["r.tier === 'hod' && (r.locked_at ?? null) !== null", "r.tier === 'hod' && (r.locked_at ?? null) === null"]] }),
  m('ha-locked ha-pm ha-pot', MODEL, '(out.get(h) as Axes)[axis] = locked.has(String(h));', '(out.get(h) as Axes)[axis] = locked.has(h as never);'),
  m('ha-pm-reads-period ha-pot-reads-cycle', MODEL, 'await s.hodsLocked(axis, cyc, ch.map(String))', 'await s.hodsLocked(axis, cyc + 1, ch.map(String))'),
  m('hs-submitted', MODEL, '.filter((v) => v !== null && v !== undefined).every(Boolean)', '.filter((v) => v !== null && v !== undefined).some(Boolean)'),
  m('hs-submitted', MODEL, '.filter((v) => v !== null && v !== undefined).every(Boolean)', '.every(Boolean)'),
  m('hs-submitted', MODEL, 'Object.values(axes ?? {})', 'Object.values(axes as never)'),
  // ---- cg_tbox_open_scopes / cg_tbox_state
  m('cg-cache', MODEL, "if (c.has('_cgtb_open')) return", 'if (false) return'),
  m('cg-cache', MODEL, "c.set('_cgtb_open', out);", 'void 0;'),
  mm('cg-open cg-named al-cg-open', { [W]: [['new Set<number>(t.calib_tbox_people.map((r) => r.user_id))', 'new Set<number>([])']] }),
  mm('cg-no-table', { [W]: [["async namedPeople() { return dropped.has('calib_tbox_people') ? new Set<number>() : ", "async namedPeople() { if (dropped.has('calib_tbox_people')) throw opErr('no such table'); return "]] }),
  m('cg-box-lock cg-bg-closed', MODEL, 'if (st && st.open) out.push', 'if (st) out.push'),
  m('cg-key', MODEL, 'const key = BU_GROUP_PREFIX + String(g.id);', 'const key = String(g.id);'),
  m('cg-pm-period', MODEL, "s.session('pm_calibration_sessions', pid, 'buceo', key)", "s.session('pm_calibration_sessions', cid, 'buceo', key)"),
  m('cg-pot-cycle', MODEL, "s.session('calibration_sessions', cid, 'buceo', key)", "s.session('calibration_sessions', pid, 'buceo', key)"),
  m('cg-shape', MODEL, "name: (await s.userName(g.calibrator_id)) ?? '',", "name: '',"),
  m('cg-units', MODEL, 'units: [...g.units] });', 'units: [] });'),
  mm('cg-shape', { [W]: [['`${b.businessGroup}|${b.key}`', '`${b.key}`']] }),
  m('cg-shape', MODEL, 'calibratorId: g.calibrator_id,', 'calibratorId: 0,'),
  m('cg-active', GS, 'for (const g of (w.calib_bu_groups ?? []).filter((x) => x.active === 1)) {', 'for (const g of (w.calib_bu_groups ?? [])) {'),
  m('cg-axis-open', GS, 'if (!(pm && pot && pm.locked_at && pot.locked_at)) return null;', 'if (!(pm && pot)) return null;'),
  m('cg-box-lock al-cg-done', GS, 'if (lk) return { open: false', 'if (false) return { open: false'),
  mm('cg-box-lock', { [W]: [['x.cycle_id === cid && x.scope_key === key', 'x.cycle_id !== cid && x.scope_key === key']] }),
  m('cg-locker', GS, 'if (!by.every(Boolean) || by.includes(cal)) return null;', 'if (by.includes(cal)) return null;'),
  m('cg-self-lock', GS, 'if (!by.every(Boolean) || by.includes(cal)) return null;', 'if (!by.every(Boolean)) return null;'),
  m('cg-bg-closed', GS, 'if (await h.bgClosed(ctx, null)) return', 'if (false) return'),
  m('cg-bg-closed', MODEL, 'env.bgClosedBoth(ctx.period.id, ctx.business_group as string, ctx.scope_key)', "env.bgClosedBoth(ctx.period.id, 'BGB', ctx.scope_key)"),
  m('cg-no-lock-table', MODEL, 'if (e !== lockMissing) throw e; }', 'if (e !== lockMissing) throw e; st = { open: true, locked_at: null, locked_by: null }; }'),
  // ---- _late_after_lock
  m('al-tier', MODEL, "if (!cid || !['hod', 'buceo', 'bgceo', 'group'].includes(tier)) return 0;", 'if (!cid) return 0;'),
  m('al-no-cycle', MODEL, "if (!cid || !['hod', 'buceo', 'bgceo', 'group'].includes(tier)) return 0;", "if (!['hod', 'buceo', 'bgceo', 'group'].includes(tier)) return 0;"),
  m('al-cg-pop', MODEL, "env.cache().delete('_cgtb_open');", 'void 0;'),
  m('al-hod-int', MODEL, 'hid = pyInt(pyStr(scope));', 'hid = pyInt(scope as never);'),
  m('al-hod-int', MODEL, "if ((e as Error).name === 'ValueError') return 0; throw e; }\n    if (hodReviewSubmitted", "if ((e as Error).name === 'ValueError') hid = 0; else throw e; }\n    if (hodReviewSubmitted"),
  m('al-hod-open', MODEL, AX.split(' return lateCloseScopes')[0], 'if (true)'),
  m('al-hod-vacuous', MODEL, 'if (hodReviewSubmitted((await hodReviewAxes(s, env, [hid])).get(hid)))', 'if ((await hodReviewAxes(s, env, [hid])).get(hid) && hodReviewSubmitted((await hodReviewAxes(s, env, [hid])).get(hid)))'),
  m('al-hod-submitted al-hod-closes-alias', MODEL, AL_HOD, AL_HOD.replace("'pm_hod'", "'pm_results'")),
  m('al-hod-submitted', MODEL, AL_HOD, AL_HOD.replace('[String(hid)]', '[scope]')),
  m('al-hod-by', MODEL, AL_HOD, AL_HOD.replace('cid, by', 'cid, null')),
  m('al-hod-cycle', MODEL, AL_HOD, AL_HOD.replace('cid, by', 'cid + 1, by')),
  m('al-hod-by', MODEL, AL_HOD, AL_HOD.replace('cid, by', 'cid, (by as number) + 1')),
  m('al-group-open', MODEL, 'if (await lateGroupLocked(s, env, cid, scope)) return', 'if (true) return'),
  m('al-group-locked', MODEL, 'if (await lateGroupLocked(s, env, cid, scope)) return', 'if (await lateGroupLocked(s, env, cid, bg)) return'),
  m('al-group-prefix', MODEL, AL_GRP, AL_GRP.replace('GC_SCOPE_PREFIX + pyStr(scope)', 'pyStr(scope)')),
  m('al-group-cell', MODEL, AL_GRP, AL_GRP.replace("'tb_bgceo'", "'pm_buceo'")),
  m('al-group-by', MODEL, AL_GRP, AL_GRP.replace('cid, by', 'cid, null')),
  m('al-buceo-ctx-members', MODEL, 'const scopes: ScopeVal[] = ctxScopes.length ? ctxScopes : [scope];', 'const scopes: ScopeVal[] = [scope];'),
  m('al-buceo-ctx-fallback', MODEL, 'const scopes: ScopeVal[] = ctxScopes.length ? ctxScopes : [scope];', 'const scopes: ScopeVal[] = ctxScopes;'),
  m('al-buceo-ctx-all', MODEL, AL_BU_LOOP, "{ let any = false; for (const k of scopes) if (await lateScopeLocked(s, env, cid, 'buceo', k, bg)) any = true; if (!any) return 0; }"),
  m('al-buceo-locked', MODEL, AL_BU_LOOP, AL_BU_LOOP.replace("'buceo'", "'bgceo'")),
  m('al-buceo-open', MODEL, AL_BU_LOOP, 'void 0;'),
  m('al-buceo-ctx-members', MODEL, AL_BU_LOOP, AL_BU_LOOP.replace("'buceo', k, bg", "'buceo', scope, bg")),
  m('al-cg-bg', MODEL, AL_BU_LOOP, AL_BU_LOOP.replace("'buceo', k, bg", "'buceo', k, scope")),
  m('al-buceo-cells', MODEL, AL_BU_CLOSE, AL_BU_CLOSE.replace("'pm_buceo'", "'tb_bgceo'")),
  m('al-buceo-ctx-own al-buceo-scope', MODEL, AL_BU_CLOSE, AL_BU_CLOSE.replace('scopes, cid', '[scope], cid')),
  m('al-buceo-by', MODEL, AL_BU_CLOSE, AL_BU_CLOSE.replace('cid, by', 'cid, null')),
  m('al-bgceo-bg-arg', MODEL, 'const [units, whole] = await lateBgUnits(s, env, cid, bg);', 'const [units, whole] = await lateBgUnits(s, env, cid, scope as string);'),
  m('al-bgceo-no-units', MODEL, AL_BG, AL_BG.replace('(units.length && units.every((x) => x.locked))', 'units.every((x) => x.locked)')),
  m('al-bgceo-some', MODEL, AL_BG, AL_BG.replace('units.every((x) => x.locked)', 'units.some((x) => x.locked)')),
  m('al-bgceo-all-units', MODEL, AL_BG, AL_BG.replace('units.every((x) => x.locked)', 'units.every((x) => !x.locked)')),
  m('al-bgceo-whole', MODEL, AL_BG, AL_BG.replace('whole || ', '')),
  m('al-bgceo-bg-arg', MODEL, AL_BG, AL_BG.replace('[bg], cid', '[scope], cid')),
  m('al-bgceo-cell', MODEL, AL_BG, AL_BG.replace("'tb_bgceo'", "'pm_buceo'")),
  m('al-bgceo-by', MODEL, AL_BG, AL_BG.replace('cid, by', 'cid, null')),
];

/** Python mutants with no TS counterpart (SQL text the model does not hold). None needed: every one has a world or model twin above. */
export const PYTHON_ONLY: PyOnly[] = [];

/** Python EQUIVALENT rows that stay EQUIVALENT in TS (6 of the oracle's 9): no case may change; the proofs are the oracle's, carried over. */
export const EQUIVALENT: (Mutant & { why: string })[] = [
  { ...m('equiv', MODEL, 'asInts.filter((i) => i && !held.has(i))', 'asInts.filter((i) => !held.has(i))'), why: 'int("0") reaches the filter only as 0 and no user has hod_id 0 (review N1: the proof rests on that, not on the caller dropping every falsy id).' },
  { ...m('cg-named al-cg-unnamed', MODEL, 'if (g.calibrator_id === null || !named.has(g.calibrator_id)) continue;', 'if (g.calibrator_id === null) continue;'), why: 'cgTboxState re-checks calibTboxNamed for the same calibrator: an unnamed calibrator is never open either way.' },
  { ...m('cg-named al-cg-unnamed', GS, 'if (!cal || !(await s.calibTboxNamed(cal))) return null;', 'if (!cal) return null;'), why: 'the converse: cgTboxOpenScopes already skips every unnamed calibrator and is the only caller here.' },
  { ...m('cg-cycle', MODEL, 'if (named.size && pid && cid) {', 'if (named.size && pid) {'), why: 'with no active cycle no session is found (cycle_id null matches nothing) and cgTboxState needs both sessions.' },
  { ...m('equiv', MODEL, 'if (named.size && pid && cid) {', 'if (pid && cid) {'), why: 'with no named calibrator the loop skips every group.' },
  { ...m('equiv', MODEL, 'at: locks.has(company) && truthy(locks.get(company)) ? stDay(', 'at: locks.has(company) ? stDay('), why: 'locked_at is never null in the table; an empty or null stamp reads "" through stDay(myt()) either way.' },
];

/** The other 3 of the oracle's 9 EQUIVALENT rows: equivalent in SQLite only (TEXT affinity makes 5 match "5"). The TS store is typed text (a Postgres driver sends parameters as text, so the kill comes from the memory store's strict comparison; the model's `textOf` makes the real store safe), so the twin is KILLED. */
export const EQUIVALENT_KILLED_IN_TS: Mutant[] = [
  m('cl-scope-int', LP, LS_FILTER, 'return (scope as unknown[]).filter(truthy) as string[];'),
  m('cs-scope-int', MODEL, 'scopes: scopes.map(textOf), by, nowUtc', 'scopes: scopes as never, by, nowUtc'),
  m('gl-key', MODEL, 'const key = pyStr(gid);', 'const key = gid as string;'),
];

/** A Python mutant the oracle kills by a Python crash that the typed TS cannot have: equivalent in TS, with the reason. */
export const EQUIVALENT_TS: (Mutant & { why: string })[] = [
  { ...m('cg-period', MODEL, 'if (named.size && pid && cid) {', 'if (named.size && cid) {'), why: 'the oracle case cg-no-period kills it by a Python TypeError (per["id"] on None); in TS the period id only keys session lookups, and a null id matches no session, so the box is simply not open.' },
];

/** Extra TS mutants for the review's unpinned guards (M2, L1, L2); a tag names the review finding. */
export const REVIEW_MUTANTS: (Mutant & { gap?: string })[] = [
  // review 17 Dec: M-1 the expiry rule moved from the store into the model (`running`), L-1 empty cells, L-3 markWrite guard, M-2 count coercion
  m('review-m1-running', MODEL, "running: kind === 'used',", 'running: true,'),
  m('review-m1-running', MODEL, "running: kind === 'used',", 'running: false,'),
  m('review-l3-mark-write', MODEL, 'if (!scopes.length) { s.markWrite(); return 0; }', 'if (!scopes.length) return 0;'),
  m('review-m2-count', MODEL, 'n: Number(n), locked', 'n: n as number, locked'),
];

// 3c (17 Dec review gaps closed by oracle cases bgc-*, cgs-direct, ha-admin-scored, bu-units-case, cl-cells-empty*): tagged rows, each must change a case carrying its tag
export const C3_MUTANTS: Mutant[] = [
  m('bgc-round2', BGM, 'hit = hit || (Boolean(company) && w.roundOpen.some(([b, c]) => b === bg && c === company));', 'hit = hit || false;'),
  mm('bgc-round-keys', { [W]: [['r.period_id === id || r.cycle_id === id', 'r.period_id === id && r.cycle_id === id']] }),
  m('cl-cells-empty', MODEL, 'if (!expanded.length) { s.markWrite(); return 0; }', 'void 0;'),
  m('cl-cells-empty', MODEL, 'if (!expanded.length) { s.markWrite(); return 0; }', 'if (!expanded.length) return 0;'),
  m('bgc-cycle-guard', BGM, 'if (!cycleId || !bg) return null;\n  if (company && company.startsWith(BU_GROUP_PREFIX)) {\n    const g = w.groups[company.slice(BU_GROUP_PREFIX.length)];\n    if (!g) return null;\n    const msgs', 'if (!bg) return null;\n  if (company && company.startsWith(BU_GROUP_PREFIX)) {\n    const g = w.groups[company.slice(BU_GROUP_PREFIX.length)];\n    if (!g) return null;\n    const msgs'),
  m('bgc-bg-guard', BGM, 'if (!cycleId || !bg) return null;\n  if (company && company.startsWith(BU_GROUP_PREFIX)) {\n    const g = w.groups[company.slice(BU_GROUP_PREFIX.length)];\n    if (!g) return null;\n    const msgs', 'if (!cycleId) return null;\n  if (company && company.startsWith(BU_GROUP_PREFIX)) {\n    const g = w.groups[company.slice(BU_GROUP_PREFIX.length)];\n    if (!g) return null;\n    const msgs'),
  m('bgc-group-missing', BGM, 'if (!g) return null;\n    const msgs = g.units.map((c) => bgClosed(', 'if (!g) return "closed";\n    const msgs = g.units.map((c) => bgClosed('),
  m('cgs-tier', GS, "if (ctx.tier !== 'buceo' || !g || !Object.keys(g).length) return null;", 'if (!g || !Object.keys(g).length) return null;'),
  m('cgs-grp', GS, "if (ctx.tier !== 'buceo' || !g || !Object.keys(g).length) return null;", "if (ctx.tier !== 'buceo') return null;"),
  m('cgs-grp', GS, "|| !g || !Object.keys(g).length) return null;", "|| !g) return null;"), // 3d: the empty-grp truthiness, killed by cgs-direct-lock on a value
  m('bgc-round2', BGM, 'w.roundOpen.some(([b, c]) => b === bg && c === company)', 'w.roundOpen.some(([b, c]) => c === company)'), // 3d (3c L-1): the real bg filter
  m('bgc-round2', BGM, 'w.roundOpen.some(([b, c]) => b === bg && c === company)', 'w.roundOpen.some(([b, c]) => b === bg)'),
  mm('ha-admin-scored', { [W]: [["ids.includes(u.hod_id) && u.role !== 'admin' && inPopulation(u, f, { bgceoBox: false }) && tg.has(u.id)", "ids.includes(u.hod_id) && inPopulation(u, f, { bgceoBox: false }) && tg.has(u.id)"]] }),
  mm('bu-case-group', { [W]: [[BU_ADD, '{ const lk = [...n.keys()].find((x) => x.toLowerCase() === u.company.toLowerCase()) ?? u.company; n.set(lk, (n.get(lk) ?? 0) + 1); }']] }),
  m('bgc-round-mode', R2, 'r.company === company && r.mode !== null && r.locked_at === null', 'r.company === company && r.locked_at === null'),
  m('bgc-round-locked', R2, 'r.company === company && r.mode !== null && r.locked_at === null', 'r.company === company && r.mode !== null'),
  m('bgc-round-bg', R2, 'p.cycleRounds(cycleId).some((r) => r.business_group === bg &&', 'p.cycleRounds(cycleId).some((r) => r.business_group !== bg &&'),
  m('bgc-group-all', BGM, 'return msgs.length && msgs.every(Boolean) ? msgs[0] : null;', 'return msgs.length && msgs.some(Boolean) ? msgs[0] : null;'),
];
/** 3c EQUIVALENT: `units` of a calibration group is never empty (`sorted(depts | people | left or {company})`), so dropping `msgs.length &&` changes no answer (Python twin: the EQUIVALENT row on bgc-group-empty). */
export const C3_EQUIVALENT: Mutant[] = [
  m('bgc-group-empty', BGM, 'return msgs.length && msgs.every(Boolean) ? msgs[0] : null;', 'return msgs.every(Boolean) ? msgs[0] : null;'),
];
