import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve as pathResolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, type Case } from './support/yearend-4c-world';
import { MUTANTS, EQUIVALENT, PYTHON_ONLY, type Edits } from './support/yearend-4c-mutant-list';

// Year-End slice 4c part 3: the TS MUTANT SWEEP. The 4c TS is loaded from SOURCE (the world, the resolver, the HOD model, core-seats, the permissions, the move service and the read
// service's population rule), with ONE text edit per mutant, and all 88 oracle cases replay against it: a mutant must change at least one answer. Each row twins one row of the
// Python sweep (scripts/onehr-parity/tests/test_yearend_4c.py, 162 rows) and carries its guard tag. SQL-text mutants have no text twin: their twin edits the RULE the TS holds
// (a byte compare, a lookup, a clause). EQUIVALENT rows run every case unchanged with the proof as a comment; CLOSURE_ONLY has a direct call.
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
const WORLD = 'test/support/yearend-4c-world.ts';
// the world reads the 188 KB fixture on every run(): share the seed (buildTables copies it)
const SEED_EDIT: Edits = { [WORLD]: [['const seed = loadFixture().seed;', 'const seed = (globalThis as unknown as { __SEED4C: Record<string, Record<string, unknown>[]> }).__SEED4C;']] };
(globalThis as unknown as { __SEED4C: unknown }).__SEED4C = SEED;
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
const label = (m: { tag: string; edits: Edits }): string => `${m.tag}: ${Object.entries(m.edits).map(([f, es]) => `${f.split('/').pop()} ${es.map(([a, b]) => `${a.slice(0, 50)} -> ${b.slice(0, 50)}`).join(' + ')}`).join(' | ')}`;

describe('Year-End 4c: TS mutant sweep', () => {
  it('the replay is green on the unmutated source graph', async () => { expect(await killers({})).toEqual([]); });
  it('the sweep twins every Python row: 159 mutant rows (167 guard tags on the mutant rows, plus 1 on the closure-only row, killed) + 15 EQUIVALENT + 2 PYTHON_ONLY moved from EQUIVALENT + 2 SQL-text PYTHON_ONLY + 1 CLOSURE_ONLY (killed here)', () => {
    expect(MUTANTS.length + PYTHON_ONLY.length).toBe(163); // 160 + the CLOSURE_ONLY row (a killed twin in the TS) + 2 moved from EQUIVALENT (no TS rule)
    expect([...MUTANTS, ...PYTHON_ONLY].reduce((n, x) => n + x.tags.length, 0)).toBe(167 + 1 + 1 + 2);
    expect(EQUIVALENT.length).toBe(15);
  });
  for (const m of MUTANTS) it(`kills ${label(m)}`, async () => {
    const crashes: string[] = []; const dead = await killers(m.edits, !process.env.MUT4C_STATS, crashes);
    if (process.env.MUT4C_STATS) console.log(`STAT ${m.tags.join(',')} kills=${dead.length} crashes=${crashes.length} ${crashes[0] ?? ''} | ${label(m).slice(0, 110)}`);
    expect(dead.length, `SURVIVED: ${label(m)}`).toBeGreaterThan(0);
  });
  for (const m of EQUIVALENT) it(`EQUIVALENT (no case may change) ${label(m)}`, async () => { expect(await killers(m.edits)).toEqual([]); });
  for (const m of PYTHON_ONLY) it(`Python-only SQL text, no TS rule: ${m.tags.join(',')}`, () => { expect(m.why.length).toBeGreaterThan(20); });
});
