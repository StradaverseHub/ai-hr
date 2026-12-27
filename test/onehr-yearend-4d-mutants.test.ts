import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve as pathResolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, type Case } from './support/yearend-4d-world';
import type { Edits } from './support/yearend-4c-mutant-list';
import { MUTANTS_A, EQUIVALENT_A, PYTHON_ONLY_A } from './support/yearend-4d-mutant-list-a';
import { MUTANTS_B, EQUIVALENT_B, PYTHON_ONLY_B } from './support/yearend-4d-mutant-list-b';

// Year-End slice 4d part 3: the TS MUTANT SWEEP of the 4d rules (the resolver's plain buceo and bgceo tiers and the unit model). The TS is loaded from SOURCE with ONE text edit per
// mutant and all 103 oracle cases replay: a mutant must change at least one answer. Each row twins a row of scripts/onehr-parity/tests/test_yearend_4d.py and carries its guard tags.
// SQL-text mutants have no text twin: the twin edits the RULE the TS holds. EQUIVALENT rows run every case unchanged, the proof is a comment in the list files.
const REPO = pathResolve(__dirname, '..');
const nodeRequire = createRequire(__filename);
const CASES: Case[] = loadCases();
const WANT = new Map(loadFixture().results.map((r) => [r.id, r.expected]));
const SEED = loadFixture().seed;

const jsCache = new Map<string, string>();
/** Load `entry` and everything it imports relatively from source; `edits` maps a repo-relative path to its text edits. */
function loadGraph(entry: string, edits: Edits): Record<string, unknown> {
  const mods = new Map<string, { exports: Record<string, unknown> }>();
  const load = (file: string): Record<string, unknown> => {
    const hit = mods.get(file); if (hit) return hit.exports;
    const rel = file.slice(REPO.length + 1);
    let src = readFileSync(file, 'utf8');
    for (const [from, to] of edits[rel] ?? []) {
      expect(src.split(from).length - 1, `${rel}: edit must match exactly once: ${from}`).toBe(1);
      src = src.replace(from, () => to);
    }
    const key = `${rel}\u0000${src.length}\u0000${(edits[rel] ?? []).length}`;
    let js = (edits[rel] ?? []).length ? undefined : jsCache.get(key);
    js ??= ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    if (!(edits[rel] ?? []).length) jsCache.set(key, js);
    const mod = { exports: {} as Record<string, unknown> }; mods.set(file, mod);
    const req = (q: string): unknown => {
      if (!q.startsWith('.')) return nodeRequire(q);
      const p = pathResolve(dirname(file), q);
      return load(p.endsWith('.ts') ? p : `${p}.ts`);
    };
    new Function('module', 'exports', 'require', '__dirname', js)(mod, mod.exports, req, dirname(file));
    return mod.exports;
  };
  return load(pathResolve(REPO, entry));
}
const MUTANTS = [...MUTANTS_A, ...MUTANTS_B]; const EQUIVALENT = [...EQUIVALENT_A, ...EQUIVALENT_B]; const PYTHON_ONLY = [...PYTHON_ONLY_A, ...PYTHON_ONLY_B];
const WORLD = 'test/support/yearend-4d-world.ts';
// the world reads the 188 KB fixture on every run(): share the seed (buildTables copies it)
const SEED_EDIT: Edits = { [WORLD]: [['const seed = loadFixture().seed;', 'const seed = (globalThis as unknown as { __SEED4D: Record<string, Record<string, unknown>[]> }).__SEED4D;']] };
(globalThis as unknown as { __SEED4D: unknown }).__SEED4D = SEED;
const merge = (a: Edits, b: Edits): Edits => { const o: Edits = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = [...(o[k] ?? []), ...v]; return o; };

type RunFn = (c: Case) => Promise<unknown>;
const runner = (edits: Edits): RunFn => (loadGraph(WORLD, merge(SEED_EDIT, edits)) as { run: RunFn }).run;
/** The ids of the cases whose answer differs from OneHR's (a crash is a kill). */
async function killers(edits: Edits, stopAtFirst = false, crashes?: string[]): Promise<string[]> {
  const run = runner(edits); const out: string[] = [];
  for (const c of CASES) {
    let got: unknown;
    try { got = norm(await run(c)); } catch (e) { crashes?.push(`${c.id}: ${(e as Error).message.slice(0, 80)}`); out.push(c.id); if (stopAtFirst) return out; continue; }
    if (!isDeepStrictEqual(got, WANT.get(c.id))) { out.push(c.id); if (stopAtFirst) return out; }
  }
  return out;
}
const label = (m: { tags: string[]; edits: Edits }): string => `${m.tags.join(',')}: ${Object.entries(m.edits).map(([f, es]) => `${f.split('/').pop()} ${es.map(([a, b]) => `${a.slice(0, 50)} -> ${b.slice(0, 50)}`).join(' + ')}`).join(' | ')}`;

describe('Year-End 4d: TS mutant sweep', () => {
  it('the replay is green on the unmutated source graph', async () => { expect(await killers({})).toEqual([]); });
  it('row counts: 283 TS mutant rows killed, 21 EQUIVALENT with proofs, 11 Python-only; the 4d oracle case gaps of 2026-12-16 are pinned by the gap-* cases', () => {
    expect(MUTANTS.length).toBe(283); expect(EQUIVALENT.length).toBe(21); expect(PYTHON_ONLY.length).toBe(11);
  });
  it('every row has tags and every PYTHON_ONLY row a reason', () => {
    // The Python sweep has 352 mutant rows and 26 EQUIVALENT rows (test_yearend_4d.py); the rows are twinned in lists A (lines 43-236) and B (237-398). The test file pins the totals when both are final.
    for (const m of [...MUTANTS, ...EQUIVALENT, ...PYTHON_ONLY]) expect(m.tags.length).toBeGreaterThan(0);
    expect(MUTANTS.length + PYTHON_ONLY.length).toBeGreaterThan(0);
  });
  for (const m of MUTANTS) it(`kills ${label(m)}`, async () => {
    const crashes: string[] = []; const dead = await killers(m.edits, !process.env.MUT4D_STATS, crashes);
    if (process.env.MUT4D_STATS) console.log(`STAT ${m.tags.join(',')} kills=${dead.length} crashes=${crashes.length} ${crashes[0] ?? ''} | ${label(m).slice(0, 110)}`);
    expect(dead.length, `SURVIVED: ${label(m)}`).toBeGreaterThan(0);
  });
  for (const m of EQUIVALENT) it(`EQUIVALENT (no case may change) ${label(m)}`, async () => { expect(await killers(m.edits)).toEqual([]); });
  for (const m of PYTHON_ONLY) it(`Python-only SQL text, no TS rule: ${m.tags.join(',')}`, () => { expect(m.why.length).toBeGreaterThan(20); });
});
