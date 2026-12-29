import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve as pathResolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, type Case } from './support/yearend-5a-world';
import type { Edits } from './support/yearend-4c-mutant-list';
import { MUTANTS_5A, EQUIVALENT_5A } from './support/yearend-5a-mutant-list';

const REPO = pathResolve(__dirname, '..');
const nodeRequire = createRequire(__filename);
const CASES: Case[] = loadCases('5a');
const WANT = new Map(loadFixture('5a').results.map((r) => [r.id, r.expected]));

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
const CASES_BY_ID = new Map(CASES.map((c) => [c.id, c]));
const MUTANTS = MUTANTS_5A;
const WORLD = 'test/support/yearend-5a-world.ts';
const merge = (a: Edits, b: Edits): Edits => { const o: Edits = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = [...(o[k] ?? []), ...v]; return o; };

type RunFn = (c: Case) => Promise<unknown>;
const runner = (edits: Edits): RunFn => (loadGraph(WORLD, merge({}, edits)) as { run: RunFn }).run;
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

describe('Year-End 5a: TS mutant sweep (the result pin and the release holds)', () => {
  it('the replay is green on the unmutated source graph', async () => { expect(await killers({})).toEqual([]); });
  for (const m of MUTANTS) it(`kills ${label(m)}`, async () => {
    const dead = await killers(m.edits, true);
    expect(dead.length, `SURVIVED: ${label(m)}`).toBeGreaterThan(0);
  });
  for (const m of MUTANTS) it(`lands in a tagged case ${label(m)}`, async () => {
    const dead = await killers(m.edits);
    const tagged = dead.filter((id) => CASES_BY_ID.get(id)!.guards.some((g) => m.tags.includes(g)));
    expect(tagged.length, `kills only outside its tags (${dead.slice(0, 5).join(', ')}): ${label(m)}`).toBeGreaterThan(0);
  });
  for (const m of EQUIVALENT_5A) it(`EQUIVALENT (no case may change) ${label(m)}`, async () => { expect(m.why.length).toBeGreaterThan(40); expect(await killers(m.edits)).toEqual([]); });
});
