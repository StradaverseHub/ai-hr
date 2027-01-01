import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve as pathResolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, type Case } from './support/yearend-4f-world';
import type { Edits } from './support/yearend-4c-mutant-list';
import { MUTANTS_A } from './support/yearend-4f-mutant-list-a';
import { MUTANTS_B } from './support/yearend-4f-mutant-list-b';
import { MUTANTS_C, EQUIVALENT, PYTHON_ONLY, KNOWN_CASE_GAPS } from './support/yearend-4f-mutant-list-c';

// Year-End slice 4f part 2: the TS MUTANT SWEEP of the Start fresh rules (the unlock service's fresh paths, the fresh service, the world's store port). The TS is loaded from SOURCE with ONE text
// edit per mutant (a few rows hold two edits of one Python edit that spans two TS sites, said in the list) and all 156 oracle cases replay. Each row twins a row of
// scripts/onehr-parity/tests/test_yearend_4f.py and carries its guard tags: for EVERY tag the row must change an answer in a case carrying THAT tag, and a crash outside the tagged cases is bad.
// SQL-text mutants have no text twin: the twin edits the RULE the TS holds, or the store the world runs where the Python clause is in the store's SQL. EQUIVALENT rows run every case unchanged,
// the proof is a comment in the list.
const REPO = pathResolve(__dirname, '..');
const nodeRequire = createRequire(__filename);
const CASES: Case[] = loadCases();
const FIXTURE = loadFixture();
const WANT = new Map(FIXTURE.results.map((r) => [r.id, r.expected]));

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
const MUTANTS = [...MUTANTS_A, ...MUTANTS_B];
const WORLD = 'test/support/yearend-4f-world.ts';
// the world reads the fixture's seed on every run(): share it (buildTables copies it)
const SEED_EDIT: Edits = { [WORLD]: [['const seed = loadFixture().seed;', 'const seed = (globalThis as unknown as { __SEED4F: Record<string, Record<string, unknown>[]> }).__SEED4F;']] };
(globalThis as unknown as { __SEED4F: unknown }).__SEED4F = FIXTURE.seed;
const merge = (a: Edits, b: Edits): Edits => { const o: Edits = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = [...(o[k] ?? []), ...v]; return o; };

type RunFn = (c: Case) => Promise<unknown>;
const runner = (edits: Edits): RunFn => (loadGraph(WORLD, merge(SEED_EDIT, edits)) as { run: RunFn }).run;
/** The ids of the cases whose answer differs from OneHR's (a crash is a kill, and is listed in `crashes`). `stopAtFirst` returns at the first. */
async function killers(edits: Edits, stopAtFirst = false, crashes?: string[]): Promise<string[]> {
  const run = runner(edits); const out: string[] = [];
  for (const c of CASES) {
    let got: unknown;
    try { got = norm(await run(c)); } catch { crashes?.push(c.id); out.push(c.id); if (stopAtFirst) return out; continue; }
    if (!isDeepStrictEqual(got, norm(WANT.get(c.id)))) { out.push(c.id); if (stopAtFirst) return out; }
  }
  return out;
}
const label = (m: { tags: string[]; edits: Edits }): string => `${m.tags.join(',')}: ${Object.entries(m.edits).map(([f, es]) => `${f.split('/').pop()} ${es.map(([a, b]) => `${a.slice(0, 50).replace(/\n/g, ' ')} -> ${b.slice(0, 50).replace(/\n/g, ' ')}`).join(' + ')}`).join(' | ')}`;
const tagged = (tag: string): Set<string> => new Set(CASES.filter((c) => c.guards.includes(tag)).map((c) => c.id));

const COUNTS = { mutants: 224, c: 16, equivalent: 15, pythonOnly: 12, gaps: 2 };
describe('Year-End 4f: TS mutant sweep', () => {
  it('the replay is green on the unmutated source graph', async () => { expect(await killers({})).toEqual([]); });
  it('row counts: row counts pinned', () => {
    expect(MUTANTS.length).toBe(COUNTS.mutants); expect(MUTANTS_C.length).toBe(COUNTS.c); expect(EQUIVALENT.length).toBe(COUNTS.equivalent);
    expect(PYTHON_ONLY.length).toBe(COUNTS.pythonOnly); expect(KNOWN_CASE_GAPS.length).toBe(COUNTS.gaps);
  });
  it('every row has tags, every tag of a Python twin is a guard of some case, and every PYTHON_ONLY row a reason', () => {
    const all = new Set(CASES.flatMap((c) => c.guards));
    for (const m of [...MUTANTS, ...EQUIVALENT, ...PYTHON_ONLY]) { expect(m.tags.length).toBeGreaterThan(0); for (const t of m.tags) expect(all.has(t), `no case carries the tag ${t}`).toBe(true); }
    for (const m of PYTHON_ONLY) expect(m.why.length).toBeGreaterThan(40);
  });
  for (const m of MUTANTS) it(`kills in every tagged case ${label(m)}`, async () => {
    const crashes: string[] = []; const dead = await killers(m.edits, false, crashes);
    for (const t of m.tags) { const tc = tagged(t); expect(dead.filter((id) => tc.has(id)).length, `SURVIVED in the cases tagged ${t} (dead: ${dead.slice(0, 5).join(', ')}): ${label(m)}`).toBeGreaterThan(0); }
    const allTagged = new Set(m.tags.flatMap((t) => [...tagged(t)]));
    expect(crashes.filter((id) => !allTagged.has(id)), `crashes outside its tags: ${label(m)}`).toEqual([]);
  });
  // a TS-only row whose tag is a guard of some case must be killed in a case carrying THAT tag; a tag no case carries (the TS-only rules) needs any kill
  for (const m of MUTANTS_C) it(`kills (TS-only rule) ${label(m)}`, async () => {
    const own = m.tags.filter((t) => tagged(t).size > 0);
    if (!own.length) { expect((await killers(m.edits, true)).length, `SURVIVED: ${label(m)}`).toBeGreaterThan(0); return; }
    const dead = await killers(m.edits);
    for (const t of own) { const tc = tagged(t); expect(dead.filter((id) => tc.has(id)).length, `SURVIVED in the cases tagged ${t}: ${label(m)}`).toBeGreaterThan(0); }
  });
  for (const m of KNOWN_CASE_GAPS) it(`KNOWN_CASE_GAP (no case kills it yet; oracle follow-up) ${label(m)}`, async () => { expect(await killers(m.edits, true), `now killed: move it to MUTANTS_C: ${label(m)}`).toEqual([]); });
  for (const m of EQUIVALENT) it(`EQUIVALENT (no case may change) ${label(m)}`, async () => { expect(await killers(m.edits)).toEqual([]); });
  for (const m of PYTHON_ONLY) it(`Python-only, no TS line: ${m.tags.join(',')}`, () => { expect(m.why.length).toBeGreaterThan(40); });
});
