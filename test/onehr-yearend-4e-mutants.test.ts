import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve as pathResolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, type Case } from './support/yearend-4e-world';
import type { Edits } from './support/yearend-4c-mutant-list';
import { MUTANTS_A, EQUIVALENT_A, PYTHON_ONLY_A } from './support/yearend-4e-mutant-list-a';
import { MUTANTS_B, EQUIVALENT_B, PYTHON_ONLY_B } from './support/yearend-4e-mutant-list-b';
import { MUTANTS_C, EQUIVALENT_C } from './support/yearend-4e-mutant-list-c';
import { MUTANTS_D, EQUIVALENT_D, PYTHON_ONLY_D } from './support/yearend-4e-mutant-list-d';

// Year-End slice 4e part 3: the TS MUTANT SWEEP of the 4e rules (the Round 1 undo of Unlock's bugrp tier: the unlock service, the undo service, the reads module and the unit model). The TS is loaded from SOURCE with ONE text edit per
// mutant and all 142 oracle cases replay: a mutant must change at least one answer. Each row twins a row of scripts/onehr-parity/tests/test_yearend_4e.py and carries its guard tags.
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
const MUTANTS = [...MUTANTS_A, ...MUTANTS_B, ...MUTANTS_D]; // Python twins: a kill must land in a case tagged with one of the row's guards
const CASES_BY_ID = new Map(CASES.map((c) => [c.id, c])); const EQUIVALENT = [...EQUIVALENT_A, ...EQUIVALENT_B, ...EQUIVALENT_D]; const PYTHON_ONLY = [...PYTHON_ONLY_A, ...PYTHON_ONLY_B, ...PYTHON_ONLY_D];
const WORLD = 'test/support/yearend-4e-world.ts';
// the world reads the 188 KB fixture on every run(): share the seed (buildTables copies it)
const SEED_EDIT: Edits = { [WORLD]: [['const seed = loadFixture().seed;', 'const seed = (globalThis as unknown as { __SEED4E: Record<string, Record<string, unknown>[]> }).__SEED4E;']] };
(globalThis as unknown as { __SEED4E: unknown }).__SEED4E = SEED;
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

describe('Year-End 4e: TS mutant sweep', () => {
  it('the replay is green on the unmutated source graph', async () => { expect(await killers({})).toEqual([]); });
  it('row counts: row counts pinned', () => {
    expect(MUTANTS.length).toBe(136); expect(EQUIVALENT.length).toBe(17); expect(PYTHON_ONLY.length).toBe(8);
    expect(MUTANTS_C.length).toBe(22); expect(EQUIVALENT_C.length).toBe(7);
  });
  it('every row has tags and every PYTHON_ONLY row a reason', () => {
    // The Python sweep has 183 mutant rows and 24 EQUIVALENT rows (test_yearend_4e.py), twinned in lists A, B and D, deduped by guard tag: 136 killed twins, 17 EQUIVALENT (proofs), 8 PYTHON_ONLY (reasons). A kill is any changed answer; every Python twin must land at least one kill in a case tagged with one of its guards (checked below). List C holds 22 twins of the reads module (killed; 18 of their tags name the 3b case that lands the kill; Python has no row for them, so no tagged-landing check) and EQUIVALENT_C holds the 7 reads rows no reachable input kills, each with its proof (the 25 KNOWN_CASE_GAPS of the 4e review are closed: 18 killed by the 3b cases incl. the forged-key case, 7 proved equivalent).
    for (const m of [...MUTANTS, ...EQUIVALENT, ...PYTHON_ONLY]) expect(m.tags.length).toBeGreaterThan(0);
    expect(MUTANTS.length + PYTHON_ONLY.length).toBeGreaterThan(0);
  });
  for (const m of MUTANTS) it(`kills ${label(m)}`, async () => {
    const crashes: string[] = []; const dead = await killers(m.edits, !process.env.MUT4E_STATS, crashes);
    if (process.env.MUT4E_STATS) console.log(`STAT ${m.tags.join(',')} kills=${dead.length} crashes=${crashes.length} ${crashes[0] ?? ''} | ${label(m).slice(0, 110)}`);
    expect(dead.length, `SURVIVED: ${label(m)}`).toBeGreaterThan(0);
  });
  for (const m of MUTANTS) it(`lands in a tagged case ${label(m)}`, async () => {
    const dead = await killers(m.edits);
    const tagged = dead.filter((id) => CASES_BY_ID.get(id)!.guards.some((g) => m.tags.includes(g)));
    expect(tagged.length, `kills only outside its tags (${dead.slice(0, 5).join(', ')}): ${label(m)}`).toBeGreaterThan(0);
  });
  for (const m of MUTANTS_C) it(`kills (reads module twin) ${label(m)}`, async () => { expect((await killers(m.edits, true)).length, `SURVIVED: ${label(m)}`).toBeGreaterThan(0); });
  for (const m of EQUIVALENT_C) it(`EQUIVALENT (reads module, no case may change) ${label(m)}`, async () => { expect(m.why.length).toBeGreaterThan(40); expect(await killers(m.edits)).toEqual([]); });
  for (const m of EQUIVALENT) it(`EQUIVALENT (no case may change) ${label(m)}`, async () => { expect(await killers(m.edits)).toEqual([]); });
  for (const m of PYTHON_ONLY) it(`Python-only SQL text, no TS rule: ${m.tags.join(',')}`, () => { expect(m.why.length).toBeGreaterThan(20); });
});
