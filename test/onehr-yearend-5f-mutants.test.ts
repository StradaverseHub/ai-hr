import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve as pathResolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { loadCases, loadExpected, type Case } from './support/yearend-5f-world';

// Year-End 5f: TS twins of the Python mutants in scripts/onehr-parity/tests/test_yearend_5f.py. A kill must land in a case tagged with the guard.
const REPO = pathResolve(__dirname, '..');
const nodeRequire = createRequire(__filename);
const CASES = loadCases();
const WANT = loadExpected();
const V = 'packs/performance/onehr/yearend-viewed-cycle.ts';
const R = 'packs/performance/onehr/yearend-release-route.ts';

/** Load the 5f world and everything it imports relatively, with one text edit in one file. */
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
  return (load(pathResolve(REPO, 'test/support/yearend-5f-world.ts')) as { run: (c: Case) => unknown }).run;
}

const MUTANTS: [string, string, string, string][] = [
  ['session', V, 'const chosen = sessionCycleId ?', 'const chosen = false ?'],
  ['zero-session', V, 'const chosen = sessionCycleId ?', 'const chosen = sessionCycleId !== null ?'],
  ['stale', V, 'return chosen ?? activeCycle(cycles)', 'return sessionCycleId ? (chosen ?? null) : activeCycle(cycles)'],
  ['active', V, 'activeCycle(cycles) ?? lastClosedCycle(cycles)', 'lastClosedCycle(cycles) ?? activeCycle(cycles)'],
  ['no-open', V, 'activeCycle(cycles) ?? lastClosedCycle(cycles)', 'activeCycle(cycles)'],
  ['lowest-active', V, '.sort((a, b) => a.id - b.id)', '.sort((a, b) => b.id - a.id)'],
  ['last-closed', V, 'filter((c) => c.is_active === 0)', 'filter(() => true)'],
  ['coalesce', V, "c.closed_at ?? c.archived_at ?? ''", "c.archived_at ?? c.closed_at ?? ''"],
  ['archived', V, "c.closed_at ?? c.archived_at ?? ''", "c.closed_at ?? ''"],
  ['tie-id', V, ': b.id - a.id))', ': a.id - b.id))'],
  ['null-stamps', V, 'key(a) < key(b) ? 1 : key(a) > key(b) ? -1', 'key(a) < key(b) ? -1 : key(a) > key(b) ? 1'],
  ['non-admin', V, "user?.role === 'admin' ?", 'true ?'],
  ['non-admin-no-open', V, "user?.role === 'admin' ?", 'user ?'],
  ['no-user', V, "user?.role === 'admin' ?", "!user || user.role === 'admin' ?"],
  ['admin-viewed', V, "user?.role === 'admin' ?", 'false ?'],
  ['min-zero', V, 'cycle?.min_valid ?', 'cycle && cycle.min_valid !== null ?'],
  ['min-negative', V, '? cycle.min_valid :', '? Math.max(0, cycle.min_valid) :'],
  ['min-null', V, ': defaultMinValid(setting);', ': MIN_VALID_SUBMISSIONS;'],
  ['setting-none', V, 'if (!setting) return MIN_VALID_SUBMISSIONS;', 'if (!setting) return 0;'],
  ['setting-spaces', V, 'return pyInt(setting);', "return pyInt(setting.replace(/ /g, 'x'));"],
  ['setting-underscore', V, 'return pyInt(setting);', "return pyInt(setting.replace('_', 'x'));"],
  ['setting-float', V, 'return pyInt(setting);', 'return Math.trunc(Number(setting));'],
  ['setting-junk', V, 'catch { return MIN_VALID_SUBMISSIONS; }', 'catch { return 0; }'],
  ['setting-zero', V, 'return pyInt(setting);', 'return pyInt(setting) || MIN_VALID_SUBMISSIONS;'],
  ['next-relative', R, "if (raw[0] !== '/' || ", 'if ('],
  ['next-control-inside', R, ".replace(/\\p{C}/gu, '')", ''],
  ['next-padded', R, ".replace(/\\p{C}/gu, '').trim();", ".replace(/\\p{C}/gu, '');"],
  ['next-query-backslash', R, "raw.split('?', 1)[0].split('#', 1)[0]", 'raw'],
  ['next-fragment-backslash', R, "raw.split('?', 1)[0].split('#', 1)[0]", "raw.split('?', 1)[0]"],
  ['next-path-backslash', R, "[0].includes('\\\\')", "[0].includes('\\\\\\\\')"],
];

describe('Year-End 5f: TS mutant sweep', () => {
  for (const [guard, file, from, to] of MUTANTS) {
    it(`kills ${guard}: ${from.slice(0, 40)} -> ${to.slice(0, 40)}`, () => {
      const run = runner(file, from, to);
      const dead = CASES.filter((c) => c.guards.includes(guard)).filter((c) => {
        try { return !isDeepStrictEqual(run(c), WANT.get(c.id)); } catch { return true; }
      });
      expect(dead.length, `SURVIVED: ${guard}`).toBeGreaterThan(0);
    });
  }
});
