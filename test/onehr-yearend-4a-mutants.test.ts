import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as baseModel from '../packs/performance/onehr/yearend-late-pass-model';
import * as r2model from '../packs/performance/onehr/yearend-tbox-round2-model';
import { copy, norm, normExpectedSp, run, type Case, type RunOpts } from './support/yearend-4a-world';
import type { LateEnv, LateStore } from '../packs/performance/onehr/yearend-late-pass-model';

// Year-End slice 4a part 3: the TS MUTANT SWEEP. Each mutant edits ONE line of the model source (or the clock / store / acting user it reads), replays
// all 159 oracle cases and must change at least one answer. Tags are the oracle's guard tags (scripts/onehr-parity/tests/test_yearend_4a.py).
// The store's SQL tiers (the `lr-*` / `lo-*` / hr-open / hr-order / hr-cycle-in-SQL mutants) live in the Postgres store, not the model: the world's twins of
// them are test support, and the Postgres store gets its own slice. EQUIVALENT mutants are listed with their proof at the end.
const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
const SRC = readFileSync(join(ROOT, 'yearend-late-pass-model.ts'), 'utf8');
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-4a.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-4a-cc994df2.json'), 'utf8'));
const WANT = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => {
  const e = copy(r.expected) as { calls: Record<string, unknown>[] };
  for (const cl of e.calls) cl.ret = normExpectedSp(cl.ret);
  return [r.id, e];
}));

function loadModel(edits: [string, string][]): typeof baseModel {
  let src = SRC;
  for (const [from, to] of edits) {
    expect(src.split(from).length - 1, `edit must match exactly once: ${from}`).toBe(1);
    src = src.replace(from, () => to);
  }
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  const req = (q: string): unknown => { if (q === './yearend-tbox-round2-model') return r2model; throw new Error(`unexpected import ${q}`); };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, req);
  return mod.exports as unknown as typeof baseModel;
}
/** The ids of the cases whose answer differs from OneHR's. */
async function killers(opts: RunOpts): Promise<string[]> {
  const out: string[] = [];
  for (const c of CASES) {
    let got: unknown;
    try { got = norm(await run(c, opts)); } catch { out.push(c.id); continue; } // a crash is a kill
    if (JSON.stringify(got) !== JSON.stringify(WANT.get(c.id))) out.push(c.id);
  }
  return out;
}
type M = { tag: string; edits?: [string, string][]; env?: (e: LateEnv) => LateEnv; store?: (s: LateStore) => LateStore };
const e = (from: string, to: string): [string, string][] => [[from, to]];
const MUTANTS: M[] = [
  // ---- _late_scopes
  { tag: 'ls-none', edits: e('if (scope === null || scope === undefined) return null;', 'if (scope === null || scope === undefined) return [];') },
  { tag: 'ls-str', edits: e("if (typeof scope === 'string') return [scope];", "if (typeof scope === 'string') return [...scope];") },
  { tag: 'ls-list', edits: e('return (scope as unknown[]).filter(truthy).map(pyStr);', 'return (scope as unknown[]).map(pyStr);') },
  { tag: 'ls-cast', edits: e('return (scope as unknown[]).filter(truthy).map(pyStr);', 'return (scope as unknown[]).filter(truthy) as string[];') },
  { tag: 'ls-empty', edits: e('return (scope as unknown[]).filter(truthy).map(pyStr);', 'return (scope as unknown[]).filter(truthy).map(pyStr).length ? (scope as unknown[]).filter(truthy).map(pyStr) : null;') },
  // ---- _late_scope_people and the scope keys' Python int()
  { tag: 'sp-branches', edits: e('.slice(GC_SCOPE_PREFIX.length)', '.slice(GC_SCOPE_PREFIX.length + 1)') },
  { tag: 'sp-branches', edits: e("cell === 'pm_hod' || cell === 'pot_hod') return", "cell === 'pm_hod') return") },
  { tag: 'sp-branches', edits: e('hid: pyIntOr0(pyStr(scope)) }', 'hid: pyIntOr0(pyStr(scope)) + 1 }') },
  { tag: 'sp-branches', edits: e("if (cell === 'tb_bgceo') return { kind: 'bg', bg: scope }", "if (cell !== 'tb_bgceo') return { kind: 'bg', bg: scope }") },
  { tag: 'sp-branches', edits: e("{ kind: 'bg', bg: scope }", "{ kind: 'bg', bg }") },
  { tag: 'sp-branches', edits: e('.slice(BU_GROUP_PREFIX.length)', '.slice(BU_GROUP_PREFIX.length + 1)') },
  { tag: 'sp-branches', edits: e("{ kind: 'grp', bg, gid:", "{ kind: 'grp', bg: null, gid:") },
  { tag: 'sp-branches', edits: e("return { kind: 'unit', bg, scope };", "return { kind: 'unit', bg, scope: bg };") },
  { tag: 'lo-gc', edits: e("GC_SCOPE_PREFIX = 'gc:'", "GC_SCOPE_PREFIX = 'gx:'") },
  { tag: 'lo-grp', edits: e("BU_GROUP_PREFIX = 'grp:'", "BU_GROUP_PREFIX = 'gr:'") },
  { tag: 'sp-int-parse', edits: e('return 0;\n  return Number(', 'return 1;\n  return Number(') },
  { tag: 'sp-int-parse', edits: e('[+-]?\\d+(?:_\\d+)*\\s*$/.test(s)', '\\d+(?:_\\d+)*\\s*$/.test(s)') }, // +5 refused
  { tag: 'sp-int-parse', edits: e('^\\s*[+-]?\\d+', '^[+-]?\\d+') }, // ' 5' refused
  { tag: 'sp-int-parse', edits: e('(?:_\\d+)*\\s*$/', '\\s*$/') }, // 5_0 refused
  { tag: 'sp-int-parse', edits: e('if (!/^\\s*[+-]?\\d+(?:_\\d+)*\\s*$/.test(s)) return 0;', 'if (!Number.isFinite(Number(s))) return 0;') }, // 5.0 and 0x5 accepted
  { tag: 'sp-int-parse', edits: [['if (!/^\\s*[+-]?\\d+(?:_\\d+)*\\s*$/.test(s)) return 0;', 'if (false) return 0;'], ['return Number(s.trim().replace(/_/g, \'\'));', 'return Number.parseInt(s, 10) || 0;']] }, // '5x' -> 5, '5_0' -> 5
  { tag: 'sp-int-parse', edits: e("return Number(s.trim().replace(/_/g, ''));", 'return Number(s.trim());') }, // 5_0 -> NaN
  // ---- _late_lapsed
  { tag: 'la-own-cells', edits: e("r.subject_id as number, 'leader')", "r.subject_id as number, 'employee')") },
  { tag: 'la-leader-cells', edits: e('if ((LATE_LEADER_CELLS as readonly string[]).includes(cell))', 'if (([] as string[]).includes(cell))') },
  { tag: 'la-leader-cells', edits: e("'tb_bgceo', 'pm_hod', 'pot_hod'] as const;", "'tb_bgceo', 'pm_hod'] as const;") },
  { tag: 'la-leader-bg', edits: e('r.scope_key, r.business_group);', "r.scope_key, 'BGA');") },
  { tag: 'la-gh-person', edits: e('r.subject_id !== r.user_id) return', 'r.subject_id === r.user_id) return') },
  { tag: 'la-gh-team', edits: e("cell === 'gradeh_lm' && truthy(r.subject_id)", "cell === 'gradeh_lm' && r.subject_id !== undefined") },
  { tag: 'la-gh-any', edits: e('if ((GH_LATE_CELLS as readonly string[]).includes(cell))', "if (['gradeh_lm'].includes(cell))") },
  { tag: 'la-gh-any', edits: e("'gradeh_hod_pot', 'gradeh_hod_perf', 'gradeh_buceo'] as const;", "'gradeh_hod_pot', 'gradeh_buceo'] as const;") },
  { tag: 'la-other-cell', edits: e('r.scope_key || \'\');\n  return false;', "r.scope_key || '');\n  return true;") },
  { tag: 'la-gh-buceo', edits: e("if (cell === 'gradeh_buceo') return scope ? [scope] : [];", "if (cell === 'gradeh_buceo') return [scope];") },
  { tag: 'la-gh-team', edits: e("const rows = cell === 'gradeh_lm' ? await env.ghLmPeople", "const rows = cell !== 'gradeh_lm' ? await env.ghLmPeople") },
  { tag: 'la-gh-null-company', edits: e('.filter((c): c is string => !!c)', '') },
  { tag: 'la-gh-units', edits: e("if ((await s.userCompany(userId)) === undefined) return [];", 'if (false) return [];') },
  { tag: 'la-gh-units', edits: e('if (!units.length) return false;', 'if (false) return false;') },
  { tag: 'la-gh-team', edits: e("return cell === 'gradeh_lm' ? units.every((u) => out.has(u)) : units.some((u) => out.has(u));", "return cell === 'gradeh_lm' ? units.some((u) => out.has(u)) : units.every((u) => out.has(u));") },
  { tag: 'la-gh-cycle', edits: e('await s.ghReleasedUnits(cid, units);', 'await s.ghReleasedUnits(cid + 1, units);') },
  { tag: 'la-gh-person', edits: e('(await s.ghReleasedUnits(cid, [comp])).has(comp)', '(await s.ghReleasedUnits(cid + 1, [comp])).has(comp)') },
  { tag: 'la-gh-person', edits: e('return !!comp && (await', 'return (await') },
  // ---- _late_held_rows
  { tag: 'hr-cycle', edits: e('const cid = cycleId || (await env.activeCycleId());', 'const cid = await env.activeCycleId();') },
  { tag: 'hr-alias-buceo', edits: e('const cells = own(LATE_CELL_ALIAS, cell) ?? [cell];', 'const cells = [cell];') },
  { tag: 'hr-subject-none-test', edits: e('if (subjectId !== null && subjectId !== undefined && (LATE_SUBJECT_CELLS', 'if (truthy(subjectId) && (LATE_SUBJECT_CELLS') },
  { tag: 'hr-360-no-subject', edits: e('(LATE_SUBJECT_CELLS as readonly string[]).includes(cell)) subj', 'true) subj') },
  { tag: 'hr-subject', edits: e("'idp_self', 'pm_approve', 'tc_approve', 'idp_review'] as const;", "'idp_self', 'pm_approve', 'tc_approve'] as const;") },
  { tag: 'hr-gh-subject', edits: e("else if (cell === 'gradeh_lm') subj", 'else if (false) subj') },
  { tag: 'hr-gh-subject', edits: e("{ kind: 'gradeh', id: subjectId ?? null }", "{ kind: 'gradeh', id: null }") },
  { tag: 'hr-scope-empty', edits: e('if (scopes !== null && !scopes.length) return [];', 'if (false) return [];') }, // the world's passRows throws on IN () as Postgres does
  { tag: 'hr-scope-empty', edits: e('if (scopes !== null && !scopes.length) return [];', 'if (!scopes || !scopes.length) return [];') },
  { tag: 'hr-user', edits: e('userId, subjectId: subj', 'userId: 3, subjectId: subj') },
  { tag: 'hr-expiry-edge', edits: e('nowUtc: env.nowUtc() });', 'nowUtc: env.nowMyt() });') },
  { tag: 'hr-lapsed-out', edits: e('if (!(await lateLapsed(s, env, r))) out.push(r);', 'out.push(r);') },
  { tag: 'hr-lapsed-out', edits: e('if (!(await lateLapsed(s, env, r))) out.push(r);', 'if (await lateLapsed(s, env, r)) out.push(r);') },
  { tag: 'hr-order', store: (s) => ({ ...s, passRows: async (q) => (await s.passRows(q)).reverse() }) },
  // ---- the six employee cells of _late_lapsed, one dropped at a time (the oracle's per-cell la-own-cells)
  ...['pm_results', 'tc_self', 'idp_self', 'pm_approve', 'tc_approve', 'idp_review'].map((drop): M => ({
    tag: 'la-own-cells',
    edits: e("const EMPLOYEE_CELLS = ['pm_results', 'tc_self', 'idp_self', 'pm_approve', 'tc_approve', 'idp_review'];",
      `const EMPLOYEE_CELLS = [${['pm_results', 'tc_self', 'idp_self', 'pm_approve', 'tc_approve', 'idp_review'].filter((x) => x !== drop).map((x) => `'${x}'`).join(', ')}];`),
  })),
  // ---- the pass expiry clock (UTC, strict) and the acting user
  { tag: 'wc-late-expiry', env: (x) => ({ ...x, nowUtc: () => x.nowMyt() }) }, // compared with MYT: lives 8 h late
  { tag: 'wc-late-expiry', env: (x) => ({ ...x, nowUtc: () => r2fmt(r2model.parseWhen(x.nowMyt()) as number + 8 * 3600_000) }) }, // +8h
  { tag: 'wc-late-expiry', env: (x) => ({ ...x, nowUtc: () => r2fmt(r2model.parseWhen(x.nowMyt()) as number - 16 * 3600_000) }) }, // 8 h behind UTC
  { tag: 'hr-expiry-edge', env: (x) => ({ ...x, nowUtc: () => r2fmt(r2model.parseWhen(x.nowUtc()) as number - 1000) }) }, // `>` -> `>=`: a pass ends AT until_at
  { tag: 'rf-acting-user', edits: e('return windowClosedTier(s, env, tier, axis, cycleId,', "return windowClosedTier(s, { ...env, sessionUserId: () => (_u as { id: number } | null)?.id ?? null, currentUser: async () => { const u = _u as { id: number; role: string; admin_bg: string | null } | null; return u ? { id: u.id, isSuper: u.role === 'admin' && !u.admin_bg } : null; } }, tier, axis, cycleId,") },
  // ---- _late_pass
  { tag: 'pass-no-request', edits: e('if (!env.hasRequestContext() || !truthy(env.sessionUserId())) return false;', 'if (!truthy(env.sessionUserId())) return false;') },
  { tag: 'pass-no-session', edits: e('if (!env.hasRequestContext() || !truthy(env.sessionUserId())) return false;', 'if (!env.hasRequestContext()) return false;') },
  { tag: 'pass-no-current-user', edits: e('if (!me) return false;', '') },
  { tag: 'pass-held', edits: e('.length > 0;\n}', '.length === 0;\n}') },
  { tag: 'pass-user', edits: e('lateHeldRows(s, env, me.id, cell', 'lateHeldRows(s, env, 3, cell') },
  { tag: 'pass-scope', edits: e('cycleId, subjectId, scope)).length > 0', 'cycleId, subjectId)).length > 0') },
  { tag: 'pass-subject', edits: e('cell, cycleId, subjectId, scope)).length > 0', 'cell, cycleId, null, scope)).length > 0') },
  { tag: 'pass-cycle', edits: e('cell, cycleId, subjectId, scope)).length > 0', 'cell, null, subjectId, scope)).length > 0') },
  // ---- _late_ctx_scopes / _late_unit_scopes / _late_refusal
  { tag: 'cs-ctx', edits: e('if (!ctx) return [];', '') },
  { tag: 'cs-ctx', edits: e('[ctx.scope_key, ...(ctx.join?.members ?? [])]', '[...(ctx.join?.members ?? []), ctx.scope_key]') },
  { tag: 'cs-ctx', edits: e('ctx.join?.members', 'ctx.join!.members') },
  { tag: 'cs-ctx', edits: e('return keys.filter(truthy).map(pyStr);', 'return keys.filter((k) => k !== null && k !== undefined).map(pyStr);') },
  { tag: 'cs-ctx', edits: e('return keys.filter(truthy).map(pyStr);', 'return keys.filter(truthy) as string[];') },
  { tag: 'us-join', edits: e('return [company, ...members.filter((m) => m !== company)];', 'return [...members];') },
  { tag: 'us-join', edits: e('...members.filter((m) => m !== company)]', '...members]') },
  { tag: 'rf-explicit-scope', edits: e('scope !== null && scope !== undefined ? scope : lateCtxScopes(ctx)', 'truthy(scope) ? scope : lateCtxScopes(ctx)') },
  { tag: 'rf-explicit-scope', edits: e('scope !== null && scope !== undefined ? scope : lateCtxScopes(ctx)', 'lateCtxScopes(ctx)') },
  { tag: 'rf-no-scope', edits: e('scope !== null && scope !== undefined ? scope : lateCtxScopes(ctx)', 'scope !== null && scope !== undefined ? scope : null') },
  { tag: 'rf-ctx-scope', edits: e('return windowClosedTier(s, env, tier, axis, cycleId,', "return windowClosedTier(s, env, tier, 'pm', cycleId,") },
  // ---- window_state (MYT, strict both ways)
  { tag: 'wc-edge-open', edits: e('if (o !== null && n < o) return', 'if (o !== null && n <= o) return') },
  { tag: 'wc-edge-close', edits: e('if (c !== null && n > c) return', 'if (c !== null && n >= c) return') },
  { tag: 'wc-myt-vs-utc', edits: e('nowMytWallMs ?? (parseWhen(env.nowMyt()) as number)', 'nowMytWallMs ?? (parseWhen(env.nowUtc()) as number)') },
  { tag: 'wc-myt-vs-utc', edits: e('nowMytWallMs ?? (parseWhen(env.nowMyt()) as number)', 'nowMytWallMs ?? ((parseWhen(env.nowMyt()) as number) + 8 * 3600_000)') },
  { tag: 'wc-now-arg', edits: e('nowMytWallMs ?? (parseWhen(env.nowMyt()) as number)', '(parseWhen(env.nowMyt()) as number)') },
  { tag: 'wc-now-arg', edits: e('windowState(s, env, cell, cycleId, nowMytWallMs);', 'windowState(s, env, cell, cycleId);') },
  { tag: 'wc-undated', edits: e('if (o === null && (await s.cycleOpensByDate(cycleId))) return', 'if (false) return') },
  // review MEDIUM-1: the START date decides, never the close date (an open-by-date window with ONE date)
  { tag: 'wc-undated-one-date', edits: e('if (o === null && (await s.cycleOpensByDate(cycleId))) return', 'if (c === null && (await s.cycleOpensByDate(cycleId))) return') },
  { tag: 'wc-undated-one-date', edits: e('if (o === null && (await s.cycleOpensByDate(cycleId))) return', 'if (await s.cycleOpensByDate(cycleId)) return') },
  // ---- window_closed
  { tag: 'wc-unknown-cell', edits: e('if (own(WINDOW_SUBJECT, cell) === undefined) return null;', '') },
  { tag: 'wc-kpi-setting', edits: e("if (cell === 'pm_setting' || cell === 'pm_setting_approve') {", "if (cell === 'pm_setting') {") },
  { tag: 'wc-kpi-setting', edits: e('const cyc = cycleId ? await s.cycleById(cycleId) : await env.activeCycle();', 'const cyc = await env.activeCycle();') },
  { tag: 'wc-kpi-setting', edits: e('if (cyc && !env.kpiSettingRuns(cyc))', 'if (!env.kpiSettingRuns(cyc))') },
  { tag: 'wc-kpi-setting-on', edits: e('if (cyc && !env.kpiSettingRuns(cyc))', 'if (cyc && env.kpiSettingRuns(cyc))') },
  { tag: 'wc-open', edits: e("if (st === 'open') return null;", '') },
  { tag: 'wc-undated-open', edits: e("if (st === 'open') return null;", "if (st === 'open') return '';") },
  { tag: 'wc-quick-start-state', edits: e("st === 'not_open' && (await env.quickStartPass", "st !== 'open' && (await env.quickStartPass") },
  { tag: 'wc-quick-start', edits: e('env.quickStartPass(cell, cycleId, subjectId, sc)', 'env.quickStartPass(cell, cycleId, subjectId, null)') },
  { tag: 'wc-quick-start', edits: e('env.quickStartPass(cell, cycleId, subjectId, sc)', 'env.quickStartPass(cell, cycleId, null, sc)') },
  // review LOW-1: an EMPTY scope list reaches the quick-start check as [], never null
  { tag: 'rf-empty-scope-quick-start', edits: e('const sc = (scope === null || scope === undefined ? null : scope) as string | string[] | null;', 'const sc = (truthy(scope) ? scope : null) as string | string[] | null;') },
  { tag: 'wc-reopen-state', edits: e("st === 'closed' && (await env.reopenPass", "st !== 'open' && (await env.reopenPass") },
  { tag: 'wc-reopen', edits: e('env.reopenPass(cell, cycleId, subjectId)', 'env.reopenPass(cell, cycleId, null)') },
  { tag: 'wc-reopen-before-late', edits: e("if (st === 'closed' && (await env.reopenPass(cell, cycleId, subjectId))) return null;", '') },
  { tag: 'wc-late-state', edits: e("st === 'closed' && (await latePass(", "st !== 'open' && (await latePass(") },
  { tag: 'wc-late-pass', edits: e("st === 'closed' && (await latePass(s, env, cell, cycleId, subjectId, scope))", "st === 'closed' && false") },
  { tag: 'wc-late-subject', edits: e('latePass(s, env, cell, cycleId, subjectId, scope)', 'latePass(s, env, cell, cycleId, null, scope)') },
  { tag: 'wc-late-scope', edits: e('latePass(s, env, cell, cycleId, subjectId, scope)', 'latePass(s, env, cell, cycleId, subjectId, null)') },
  { tag: 'wc-late-cycle', edits: e('latePass(s, env, cell, cycleId, subjectId, scope)', 'latePass(s, env, cell, null, subjectId, scope)') },
  { tag: 'pin-subject', edits: e("if (truthy(subjectId) && own(PIN_AXIS, cell) !== undefined && env.requestMethod() === 'POST')", "if (own(PIN_AXIS, cell) !== undefined && env.requestMethod() === 'POST')") },
  { tag: 'pin-cell', edits: e("if (truthy(subjectId) && own(PIN_AXIS, cell) !== undefined && env.requestMethod() === 'POST')", "if (truthy(subjectId) && env.requestMethod() === 'POST')") },
  { tag: 'pin-method', edits: e("env.requestMethod() === 'POST') await", "env.requestMethod() !== 'GET') await") },
  { tag: 'pin-method', edits: e("env.requestMethod() === 'POST') await", "['POST', 'GET'].includes(env.requestMethod())) await") },
  { tag: 'pin-ensure', edits: e('subjectId as number, env.sessionUserId())', 'subjectId as number, null)') },
  { tag: 'pin-ensure', edits: e('subjectId as number, env.sessionUserId())', 'subjectId as number, 3)') }, // the pin's `by` is the session user (review NIT-1)
  { tag: 'pin-ensure', edits: e('env.pinEnsure(cell, cycleId, subjectId as number,', 'env.pinEnsure(cell, cycleId, null as never,') },
  { tag: 'pin-ensure', edits: e("{ pm_approve: 'pm', tc_approve: 'pot' }", "{ pm_approve: 'pm' }") },
  { tag: 'wc-added', edits: e("if (allowAdded && st === 'closed' && (await env.addedPass", "if (st === 'closed' && (await env.addedPass") },
  { tag: 'wc-added-state', edits: e("if (allowAdded && st === 'closed' && (await env.addedPass", "if (allowAdded && st !== 'open' && (await env.addedPass") },
  { tag: 'wc-added', edits: e('env.addedPass(cell, cycleId, subjectId)', 'env.addedPass(cell, cycleId, null)') },
  { tag: 'wc-undated-msg-only-notopen', edits: e("if (st === 'not_open' && parseWhen(opens) === null)", 'if (parseWhen(opens) === null)') },
  { tag: 'wc-undated-msg', edits: e("if (st === 'not_open' && parseWhen(opens) === null)", "if (st === 'not_open' && parseWhen(opens) !== null)") },
  { tag: 'wc-notopen-msg', edits: e("st === 'not_open' ? 'opens' : 'closed'", "st === 'not_open' ? 'closed' : 'opens'") },
  { tag: 'wc-closed-msg', edits: e("env.whenDisp(st === 'not_open' ? opens : closes)", "env.whenDisp(st === 'not_open' ? closes : opens)") },
  { tag: 'wc-cycle-arg', edits: e('const [opens, closes] = await s.windowDates(cycleId, cell);\n  const subj', 'const [opens, closes] = await s.windowDates(null, cell);\n  const subj') },
  { tag: 'wc-subject-words', edits: e("pm_approve: 'Results approval'", "pm_approve: 'Result approval'") },
  { tag: 'wc-subject-words', edits: e("tc_self: 'The competency self-assessment'", "tc_self: 'The competency assessment'") },
  // review LOW-3: the two KPI-setting subjects reach a sentence
  { tag: 'wc-kpi-subject-words', edits: e("pm_setting: 'KPI setting',", "pm_setting: 'XKPI setting',") },
  { tag: 'wc-kpi-subject-words', edits: e("pm_setting_approve: 'KPI setting approval'", "pm_setting_approve: 'XKPI setting approval'") },
  // review LOW-2: a name a plain object also has (constructor, toString, __proto__) is no cell, tier or alias
  { tag: 'wc-builtin-names', edits: e('if (own(WINDOW_SUBJECT, cell) === undefined) return null;', 'if (!(cell in WINDOW_SUBJECT)) return null;') },
  { tag: 'wc-builtin-names', edits: e('const cells = own(LATE_CELL_ALIAS, cell) ?? [cell];', 'const cells = LATE_CELL_ALIAS[cell] ?? [cell];') },
  // ---- window_closed_tier
  { tag: 'wt-group-super', edits: e("if (tier === 'group') {", "if (tier === 'grp') {") },
  { tag: 'wt-group-super', edits: e('if (env.hasRequestContext() && truthy(env.sessionUserId()) && (await env.currentUser())?.isSuper) return null;', 'if (truthy(env.sessionUserId()) && (await env.currentUser())?.isSuper) return null;') },
  { tag: 'wt-group-super', edits: e('if (env.hasRequestContext() && truthy(env.sessionUserId()) && (await env.currentUser())?.isSuper) return null;', 'if (env.hasRequestContext() && (await env.currentUser())?.isSuper) return null;') },
  { tag: 'wt-group-super', edits: e('if (env.hasRequestContext() && truthy(env.sessionUserId()) && (await env.currentUser())?.isSuper) return null;', 'if (env.hasRequestContext() && truthy(env.sessionUserId())) return null;') },
  { tag: 'wt-group-scope-key', edits: e('sc = scope === null || scope === undefined ? null', 'sc = !truthy(scope) ? null') },
  { tag: 'wt-group-scope-key', edits: e("(String(x).startsWith(GC_SCOPE_PREFIX) ? pyStr(x) : GC_SCOPE_PREFIX + pyStr(x))", '(GC_SCOPE_PREFIX + pyStr(x))') },
  { tag: 'wt-group-scope-key', edits: e("(String(x).startsWith(GC_SCOPE_PREFIX) ? pyStr(x) : GC_SCOPE_PREFIX + pyStr(x))", '(pyStr(x))') },
  { tag: 'wt-group-scope-key', edits: e("(typeof scope === 'string' ? [scope] : (scope as unknown[])).filter(truthy)", '(scope as unknown[]).filter(truthy)') },
  { tag: 'wt-group-scope-key', edits: e("(typeof scope === 'string' ? [scope] : (scope as unknown[])).filter(truthy)", "(typeof scope === 'string' ? [scope] : (scope as unknown[]))") },
  { tag: 'wt-axis-both', edits: e("(axis === 'pm' || axis === 'both' ? [own(TIER_PM, tier)] : [])", "(axis === 'pm' ? [own(TIER_PM, tier)] : [])") },
  { tag: 'wt-axis-both', edits: e("(axis === 'pot' || axis === 'both' ? [own(TIER_POT, tier)] : [])", "(axis === 'pot' ? [own(TIER_POT, tier)] : [])") },
  { tag: 'wt-axis-unknown', edits: e("axis === 'pm' || axis === 'both' ? [own(TIER_PM, tier)]", "axis !== 'pot' ? [own(TIER_PM, tier)]") },
  { tag: 'wt-axis-unknown', edits: e("axis === 'pot' || axis === 'both' ? [own(TIER_POT, tier)]", "axis !== 'pm' ? [own(TIER_POT, tier)]") },
  { tag: 'wt-both-pm-first', edits: e("const cells = [...(axis === 'pm' || axis === 'both' ? [own(TIER_PM, tier)] : []), ...(axis === 'pot' || axis === 'both' ? [own(TIER_POT, tier)] : [])];", "const cells = [...(axis === 'pot' || axis === 'both' ? [own(TIER_POT, tier)] : []), ...(axis === 'pm' || axis === 'both' ? [own(TIER_PM, tier)] : [])];") },
  { tag: 'wt-scope-pass', edits: e('windowClosed(s, env, c, cycleId, null, null, sc)', 'windowClosed(s, env, c, cycleId, null, null, null)') },
  { tag: 'wt-cycle-arg', edits: e('windowClosed(s, env, c, cycleId, null, null, sc)', 'windowClosed(s, env, c, null, null, null, sc)') },
  { tag: 'wt-quick-start-no-subject', edits: e('windowClosed(s, env, c, cycleId, null, null, sc)', 'windowClosed(s, env, c, cycleId, null, 7, sc)') },
  { tag: 'wt-axis-pm', edits: e('if (msg) return msg;', 'if (msg) continue;') },
  { tag: 'wt-both-clear', edits: e('if (msg) return msg;\n  }\n  return null;', "if (msg) return msg;\n  }\n  return '';") },
  { tag: 'wt-axis-pm', edits: e("hod: 'pm_hod', buceo: 'pm_buceo', bgceo: 'tb_bgceo', group: 'tb_bgceo' };\nconst TIER_POT", "hod: 'pot_hod', buceo: 'pm_buceo', bgceo: 'tb_bgceo', group: 'tb_bgceo' };\nconst TIER_POT") },
  { tag: 'wt-group-cell', edits: e("buceo: 'pm_buceo', bgceo: 'tb_bgceo', group: 'tb_bgceo' };\nconst TIER_POT", "buceo: 'pm_buceo', bgceo: 'tb_bgceo', group: 'pm_hod' };\nconst TIER_POT") },
  { tag: 'wt-axis-pot', edits: e("buceo: 'pot_buceo', bgceo: 'tb_bgceo', group: 'tb_bgceo' };\nconst PIN_AXIS", "buceo: 'pm_buceo', bgceo: 'tb_bgceo', group: 'tb_bgceo' };\nconst PIN_AXIS") },
  { tag: 'wt-group-cell', edits: e("buceo: 'pot_buceo', bgceo: 'tb_bgceo', group: 'tb_bgceo' };\nconst PIN_AXIS", "buceo: 'pot_buceo', bgceo: 'tb_bgceo', group: 'pot_hod' };\nconst PIN_AXIS") },
];
// `_late_ctx_scopes`-style helper the mutants above need: epoch ms -> 'YYYY-MM-DD HH:MM:SS'.
function r2fmt(t: number): string { return new Date(t).toISOString().slice(0, 19).replace('T', ' '); }

/**
 * EQUIVALENT mutants (no observable change; the proof is the comment):
 *  - `r.scope_key || ''` -> `r.scope_key` in `_late_lapsed`'s Grade H call: ghUnits reads the scope only as `scope ? [scope] : []` for gradeh_buceo,
 *    where '' and null are both falsy; the other Grade H cells never read it.
 *  - `userCompany` missing -> null vs '' in ghPersonReleased: `!!comp` is false for both (run below: `?? ''`).
 *  - dropping `c ?` in windowClosedTier's `c ? windowClosed(...) : null`: windowClosed of an undefined cell is null (an own-key lookup of undefined finds nothing) (run below).
 *  - `own(PIN_AXIS, cell)` -> `cell in PIN_AXIS` (NOT swept as a kill target): the pin line is reached only after `own(WINDOW_SUBJECT, cell)`, so `cell` is a real cell, never a prototype key.
 *  - `hr-guard` `!cid` or `!userId` removed: a null cycle or user matches no stored row (`p.cycle_id = NULL` is never true), which the memory store
 *    reproduces; the guard only saves a query.
 *  - `us-guard`: `cid && bg && company ? ... : null` -> always read: a falsy cycle, group or unit finds no calib_unit_joins row, so the join is null either way.
 *  - `pin-subject` `truthy(subjectId)` -> `!== null` is NOT swept: subject 0 holds no pass (ids start at 1), so the pin line is never reached with it.
 *  - The Python-only store SQL mutants (`lr-*`, `lo-*` tiers, hr-open, hr-cycle in SQL) and `_when_disp` date words (`wc-date-words`) belong to the Postgres
 *    store and the midyear date formatter, which have their own sweeps.
 */
const EQUIV: M[] = [
  { tag: 'la-gh-buceo', edits: e("r.scope_key || '');", 'r.scope_key as string);') },
  { tag: 'hr-guard', edits: e('if (!cid || !userId) return [];', 'if (!cid) return [];') },
  { tag: 'hr-guard', edits: e('if (!cid || !userId) return [];', 'if (!userId) return [];') },
  { tag: 'us-guard', edits: e('cid && bg && company ? await', 'true ? await') },
  { tag: 'la-gh-person', edits: e('const comp = await s.userCompany(userId);', "const comp = (await s.userCompany(userId)) ?? '';") },
  { tag: 'wt-tier-unknown', edits: e('const msg = c ? await windowClosed(', 'const msg = await windowClosed(') },
  // defence in depth: TIER_PM['constructor'] is a function, which windowClosed's own-key check on the cell then refuses (null)
  { tag: 'wt-tier-builtin', edits: e('[own(TIER_PM, tier)]', '[TIER_PM[tier]]') },
  { tag: 'wt-tier-builtin', edits: e('[own(TIER_POT, tier)]', '[TIER_POT[tier]]') },
  { tag: 'pin-cell-own', edits: e('own(PIN_AXIS, cell) !== undefined', 'cell in PIN_AXIS') },
];

// A case the oracle lacks, with the expectation read off OneHR's window_state (`if not o and cycle_opens_by_date`): an open-by-date cycle whose window IS dated
// and already open reads open, so window_closed is None. It kills the mutant that asks open-by-date without the undated test.
const DATED_OPEN: Case = {
  id: 'extra-obd-dated-open', guards: ['wc-undated'], stubs: {},
  world: { cycles: [{ id: 8, code: 'SYN-8', name: 'Synthetic cycle 8', open_by_date: 1 }], cycle_windows: [{ cycle_id: 8, cell: 'pm_approve', opens_at: '2000-01-01 00:00:00', closes_at: '2099-02-01 18:00:00' }] },
  calls: [{ fn: 'window_closed', args: [{ $db: 0 }, 'pm_approve', 8] as unknown[] }],
};
describe('Year-End 4a: TS mutant sweep', () => {
  it('extra: a dated, open window of an open-by-date cycle reads open (and the undated-test mutant fails it)', async () => {
    const ret = async (o: RunOpts) => ((await run(DATED_OPEN, o)) as { calls: { ret: unknown }[] }).calls[0].ret;
    expect(await ret({})).toBeNull();
    expect(await ret({ model: loadModel(e('if (o === null && (await s.cycleOpensByDate(cycleId))) return', 'if (await s.cycleOpensByDate(cycleId)) return')) })).not.toBeNull();
  });
  it('a built-in object key is no cell, tier or alias (Python dicts have none): windowClosed(\'constructor\') is null', async () => {
    const w = (cell: string) => run({ id: 'x', guards: [], stubs: {}, world: { cycles: [{ id: 8, code: 'S', name: 'S', open_by_date: 1 }] }, calls: [{ fn: 'window_closed', args: [{ $db: 0 }, cell, 8] as unknown[] }] }, {});
    for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) expect(((await w(k)) as { calls: { ret: unknown }[] }).calls[0].ret, k).toBeNull();
  });
  it('the replay is green on the unmutated model', async () => { expect(await killers({})).toEqual([]); });
  for (const m of MUTANTS) {
    const name = `${m.tag}: ${m.edits ? m.edits.map(([f, t]) => `${f.slice(0, 60)} -> ${t.slice(0, 60)}`).join(' + ') : 'clock/store'}`;
    it(`kills ${name}`, async () => {
      const model = m.edits ? loadModel(m.edits) : undefined;
      const dead = await killers({ model, env: m.env, store: m.store });
      expect(dead.length, `SURVIVED: ${name}`).toBeGreaterThan(0);
    });
  }
  for (const m of EQUIV) {
    const name = `${m.tag}: ${m.edits?.[0]?.[0]}`;
    it(`EQUIVALENT (no case may change) ${name}`, async () => {
      expect(await killers({ model: loadModel(m.edits as [string, string][]) })).toEqual([]);
    });
  }
});
