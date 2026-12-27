import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve as pathResolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { KNOWN_TS_DIVERGENCE, copy, loadCases, loadFixture, norm, wantFor, type Case } from './support/yearend-4b-world';
import { MUTANTS, EQUIVALENT, EQUIVALENT_KILLED_IN_TS, EQUIVALENT_TS, PYTHON_ONLY, REVIEW_MUTANTS, C3_MUTANTS, C3_EQUIVALENT, W, type Edits } from './support/yearend-4b-mutant-list';

// Year-End slice 4b part 2: the TS MUTANT SWEEP of the late-pass close. The TS is loaded from SOURCE with the edits of ONE mutant row and the oracle cases replay (110 cases).
// Each row twins a `many(...)` of scripts/onehr-parity/tests/test_yearend_4b.py and carries its guard tags: for EVERY tag the mutant must change an answer of a case carrying that tag,
// and a crash outside the tagged cases is a bad mutant. EQUIVALENT rows run every case unchanged (the proofs sit in the list file). REVIEW_MUTANTS twin the review's unpinned guards
// (M2, L1, L2); the ones no case can kill are KNOWN_CASE_GAPS (the oracle fixture is not edited).
const REPO = pathResolve(__dirname, '..');
const nodeRequire = createRequire(__filename);
const CASES: Case[] = loadCases();
const FIX = loadFixture();
const WANT = new Map(FIX.results.map((r) => [r.id, copy(wantFor(r.id, r.expected))]));
const TAGGED = new Map<string, Set<string>>();
for (const c of CASES) for (const g of c.guards) { if (!TAGGED.has(g)) TAGGED.set(g, new Set()); TAGGED.get(g)!.add(c.id); }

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
    const edited = (edits[rel] ?? []).length > 0;
    const key = `${rel}\u0000${src.length}`;
    let js = edited ? undefined : jsCache.get(key);
    js ??= ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    if (!edited) jsCache.set(key, js);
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
// the world reads the fixture on every run(): share the seed (buildTables copies it)
(globalThis as unknown as { __SEED4B: unknown }).__SEED4B = FIX.seed;
const SEED_EDIT: [string, string] = ['const seed = loadFixture().seed;', 'const seed = (globalThis as unknown as { __SEED4B: Record<string, Record<string, unknown>[]> }).__SEED4B;'];
const withSeed = (edits: Edits): Edits => ({ ...edits, [W]: [SEED_EDIT, ...(edits[W] ?? [])] });
type RunFn = (c: Case) => Promise<unknown>;
const runner = (edits: Edits): RunFn => (loadGraph(W, withSeed(edits)) as { run: RunFn }).run;

/** Replay every case on the mutated graph: the ids whose answer differs from OneHR's, and the ids that crashed (a crash is a kill). */
async function sweep(edits: Edits): Promise<{ changed: Set<string>; crashed: Set<string> }> {
  const run = runner(edits); const changed = new Set<string>(); const crashed = new Set<string>();
  for (const c of CASES) {
    let got: unknown;
    try { got = norm(await run(c)); } catch { crashed.add(c.id); changed.add(c.id); continue; }
    if (!isDeepStrictEqual(got, WANT.get(c.id))) changed.add(c.id);
  }
  return { changed, crashed };
}
const label = (m: { tags: string[]; edits: Edits }): string => `${m.tags.join(',')}: ${Object.entries(m.edits).map(([f, es]) => `${f.split('/').pop()} ${es.map(([a, b]) => `${a.slice(0, 60)} -> ${b.slice(0, 60)}`).join(' + ')}`).join(' | ')}`;
const T = 120_000;
const KNOWN_CASE_GAPS = REVIEW_MUTANTS.filter((m) => m.gap).map((m) => ({ edits: m.edits, why: m.gap as string }));

async function expectKilled(m: { tags: string[]; edits: Edits }): Promise<void> {
  const { changed, crashed } = await sweep(m.edits);
  const bad: string[] = [];
  for (const tag of m.tags) {
    const tagged = TAGGED.get(tag);
    if (!tagged) { bad.push(`no case carries tag ${tag}`); continue; }
    if (![...changed].some((id) => tagged.has(id))) bad.push(`tag ${tag} not killed (changed ${[...changed].slice(0, 4).join(',') || 'none'})`);
  }
  const union = new Set(m.tags.flatMap((t) => [...(TAGGED.get(t) ?? [])]));
  const stray = [...crashed].filter((id) => !union.has(id));
  if (stray.length) bad.push(`crashes outside its tags: ${stray.slice(0, 3).join(',')}`);
  expect(bad, `SURVIVED: ${label(m)}`).toEqual([]);
}

describe('Year-End 4b: TS mutant sweep', () => {
  it('the replay is green on the unmutated source graph', async () => { const { changed } = await sweep({}); expect([...changed]).toEqual([]); }, T);
  it('row counts: every Python per-guard row (209) has a TS twin row (killed, EQUIVALENT in TS or PYTHON_ONLY); the 9 EQUIVALENT rows are 6 EQUIVALENT + 3 killed in TS', () => {
    expect(MUTANTS.reduce((n, m) => n + m.tags.length, 0) + EQUIVALENT_TS.reduce((n, m) => n + m.tags.length, 0) + PYTHON_ONLY.reduce((n, m) => n + m.tags.length, 0)).toBe(209);
    expect(EQUIVALENT.length + EQUIVALENT_KILLED_IN_TS.length).toBe(9);
    for (const e of EQUIVALENT_TS) expect(e.why.length).toBeGreaterThan(20);
    for (const e of EQUIVALENT) expect(e.why.length).toBeGreaterThan(20);
    for (const p of PYTHON_ONLY) expect(p.why.length).toBeGreaterThan(20);
    for (const g of KNOWN_CASE_GAPS) expect(g.why.length).toBeGreaterThan(20);
  });
  it('3c/3d: 18 TS rows (cl-cells-empty has two; the world-only no-table row is gone, see KNOWN_TS_DIVERGENCE; 3d adds the bg / company filter rows and the empty-grp row) + 1 EQUIVALENT cover the 16 tags; every row names a tag a case carries', () => {
    expect(C3_MUTANTS.length).toBe(18);
    expect(new Set([...C3_MUTANTS, ...C3_EQUIVALENT].flatMap((x) => x.tags)).size).toBe(15); // the 16th tag, cl-cells-empty-no-table, is the one KNOWN_TS_DIVERGENCE (no mutant: the world-only row it had mutated the test, not the product)
    for (const x of [...C3_MUTANTS, ...C3_EQUIVALENT]) for (const tag of x.tags) expect(TAGGED.has(tag), tag).toBe(true);
  });
  it('every guard tag of the cases has a mutant row', () => {
    const covered = new Set([...MUTANTS, ...C3_MUTANTS, ...C3_EQUIVALENT, ...EQUIVALENT, ...EQUIVALENT_KILLED_IN_TS, ...EQUIVALENT_TS, ...PYTHON_ONLY].flatMap((m) => m.tags));
    expect([...TAGGED.keys()].filter((g) => !covered.has(g) && !(g in KNOWN_TS_DIVERGENCE))).toEqual([]); // a known TS divergence is a case with no mutant (see yearend-4b-world.ts)
  });
  for (const m of MUTANTS) it(`kills ${label(m)}`, () => expectKilled(m), T);
  for (const m of C3_MUTANTS) it(`kills (3c) ${label(m)}`, () => expectKilled(m), T);
  for (const m of C3_EQUIVALENT) it(`EQUIVALENT (3c; no case may change) ${label(m)}`, async () => { expect([...(await sweep(m.edits)).changed]).toEqual([]); }, T);
  for (const m of EQUIVALENT_KILLED_IN_TS) it(`kills (oracle EQUIVALENT, SQLite affinity only) ${label(m)}`, () => expectKilled(m), T);
  for (const m of EQUIVALENT_TS) it(`EQUIVALENT in TS (no case may change) ${label(m)}`, async () => { expect([...(await sweep(m.edits)).changed]).toEqual([]); }, T);
  for (const m of REVIEW_MUTANTS) {
    if (m.gap) continue;
    it(`kills (review) ${label(m)}`, async () => { const { changed } = await sweep(m.edits); expect(changed.size, `SURVIVED: ${label(m)}`).toBeGreaterThan(0); }, T);
  }
  for (const g of KNOWN_CASE_GAPS) it(`KNOWN CASE GAP (no case may change; the oracle fixture lacks a case): ${g.why.slice(0, 80)}`, async () => { expect((await sweep(g.edits)).changed.size).toBe(0); }, T);
  for (const m of EQUIVALENT) it(`EQUIVALENT (no case may change) ${label(m)}`, async () => { expect([...(await sweep(m.edits)).changed]).toEqual([]); }, T);
  for (const m of PYTHON_ONLY) it(`Python-only SQL text, no TS rule: ${m.tags.join(',')}`, () => { expect(m.why.length).toBeGreaterThan(20); });
});
