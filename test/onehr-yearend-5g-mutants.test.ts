import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve as pathResolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { loadCases, loadExpected, type Case } from './support/yearend-5g-world';

// Year-End 5g: each guard in the final-result calculations is broken in turn; at least one parity case must notice.
const REPO = pathResolve(__dirname, '..');
const nodeRequire = createRequire(__filename);
const CASES = loadCases();
const WANT = loadExpected();
const F = 'packs/performance/onehr/yearend-overalls.ts';

/** Load the 5g world and everything it imports relatively, with one text edit in one file. */
function runner(file: string, from: string, to: string): (c: Case) => unknown {
  const mods = new Map<string, { exports: Record<string, unknown> }>();
  const load = (path: string): Record<string, unknown> => {
    const hit = mods.get(path); if (hit) return hit.exports;
    let src = readFileSync(path, 'utf8');
    if (path === pathResolve(REPO, file)) {
      expect(src.split(from).length - 1, `${file}: edit must match exactly once: ${from}`).toBe(1);
      src = src.replace(from, () => to);
    }
    const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const mod = { exports: {} as Record<string, unknown> }; mods.set(path, mod);
    const req = (q: string): unknown => (q.startsWith('.') ? load(`${pathResolve(dirname(path), q)}.ts`) : nodeRequire(q));
    new Function('module', 'exports', 'require', '__dirname', js)(mod, mod.exports, req, dirname(path));
    return mod.exports;
  };
  return (load(pathResolve(REPO, 'test/support/yearend-5g-world.ts')) as { run: (c: Case) => unknown }).run;
}


const MUTANTS: [string, string, string][] = [
  ['band-order', '.sort((a, b) => a.sortOrder - b.sortOrder)', '.sort((a, b) => b.sortOrder - a.sortOrder)'],
  ['cycle-bands-own', 'const src = has ? cycleId :', 'const src = false ? cycleId :'],
  ['cycle-bands-template', 'if (src === null) return', 'if (false) return'],
  ['rules-none', 'rules: rulesOf(mine, rows.cycleBandRuleDepts),', 'rules: [],'],
  ['people-none', 'if (named && named.businessGroup === bg && named.company === company) return named.starts;', ''],
  ['department-rule', '(department ? rule(department) : undefined) ?? ', ''],
  ['unit-rule', "?? rule('');", ';'],
  ['template-fallback', 'own(b.templateTables, bg) ?? []', '[]'],
  ['band-floor', 'if (lo <= value) label = lab;', 'if (lo < value) label = lab;'],
  ['draft', 'pyTruthy(r.draft) || ', ''],
  ['removed', ' || pyTruthy(r.removed_at)', ''],
  ['chain-length', 't.chainLength > 0 && t.approvals.length >= t.chainLength', 't.approvals.length >= t.chainLength'],
  ['chain-partial', 't.approvals.length >= t.chainLength', 't.approvals.length > 0'],
  ['admin-filled', ' || pyTruthy(visible?.admin_filled)', ''],
  ['not-relevant', ' || Boolean(t.nrLocked)', ''],
  ['nr-undone', '!pyTruthy(e.undoneAt) && ', ''],
  ['approval-order', '.sort((a, b) => a.seq - b.seq)', '.sort((a, b) => b.seq - a.seq)'],
  ['rating-line', "const mechanism = rating ? 'A' :", "const mechanism = false ? 'A' :"],
  ['mixed-mechanism', 'new Set(real.map((s) => s.mechanism)).size > 1 || ', ''],
  ['bg-pending', ' || real.some((s) => pyTruthy(s.line.bgPending))', ''],
  ['unlocked', 'if (scored.some((s) => !s.locked) || ', 'if ('],
  ['a-over-b', "const mechanism: Mechanism = a.length ? 'A' : 'B';", "const mechanism: Mechanism = 'B';"],
  ['weighting', 'sum += (s.value as number) * s.line.weightage;', 'sum += s.value as number;'],
  ['zero-weight', 'return total <= 0 ? null', 'return total < 0 ? null'],
  ['a-bands', "const rows = mechanism === 'A' ? bandTable(cycle.bands, '')\n    : bandsFor(cycle.bands, scored", "const rows = false ? bandTable(cycle.bands, '')\n    : bandsFor(cycle.bands, scored"],
  ['split-same', 'if (mid.mechanism === mechanism &&', 'if (false &&'],
  ['split-weights', 'mid.value * wm + ye.value * wy', 'mid.value * wy + ye.value * wm'],
  ['split-half-up', '+ 50) / 100)', '+ 0) / 100)'],
  ['split-no-band', 'if (pm === undefined || py === undefined) return null;', ''],
  ['split-removed', 'if (s.removedAt !== null && s.removedAt !== undefined) continue;', ''],
  ['split-off', 'const rows = split ? data.splits.get(cycleId) : undefined;', 'const rows = data.splits.get(cycleId);'],
  ['split-mid-missing', "why.set(sid, 'Their Mid-Year KPI score is not available');", ''],
  ['split-role-empty', "if (!raw) return 'Not recorded';", "if (!raw) return '';"],
  ['pin-off', 'let snapshot = usePin ? base : { ...base, pins: {} };', 'let snapshot = base;'],
  ['given-map', 'const map = ovMap ?? ', 'const map = '],
  ['talent-release', '(releasedOnly && !input.released)', 'false'],
  ['talent-pin', 'if (usePin && input.pinDetail) {', 'if (false) {'],
  ['imported-half', 'if (!year || hf !== 2) return null;', 'if (!year) return null;'],
  ['imported-category', '!Object.hasOwn(SLUG, r.category)', 'false'],
  ['imported-bands', 'perf: known ? r.performanceBand : null', 'perf: r.performanceBand'],
  ['year-from-name', 'year = m ? Number(m[1]) : null;', 'year = null;'],
  ['half-from-name', 'if (hf === null) hf =', 'if (hf !== null) hf ='],
];

describe('Year-End 5g: TS mutant sweep', () => {
  for (const [guard, from, to] of MUTANTS) {
    it(`kills ${guard}`, () => {
      const run = runner(F, from, to);
      const dead = CASES.filter((c) => {
        try { return !isDeepStrictEqual(run(c), WANT.get(c.id)); } catch { return true; }
      });
      expect(dead.length, `SURVIVED: ${guard}`).toBeGreaterThan(0);
    });
  }
});
