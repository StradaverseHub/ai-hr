import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from '../scripts/onehr-parity/parity-manifest.json';
import targets from '../scripts/onehr-parity/targets.json';

// ai-hr rewrite P1 slice 3: the drift guard. scripts/onehr-parity/drift.py writes one source-drift-<head>.json per
// re-derivation; every target that changed, went missing or was added carries a port / defer / reject decision with
// a reason before the record is committed. Same rule as drift.undecided() and tests/test_drift.py.
type Fn = { name: string; status: 'unchanged' | 'changed' | 'missing' | 'added' | 'absent'; headAstSha256: string | null };
type Decision = { decision: string | null; reason: string | null };
type DriftRecord = {
  provenance: { base: { onehrCommit: string }; head: { onehrCommit: string; fileSha256: string } };
  functions: Fn[];
  decisions: Record<string, Decision>;
};

const dir = join(__dirname, '..', 'scripts', 'onehr-parity', 'fixtures');
const records = readdirSync(dir)
  .filter((f) => /^source-drift-.+\.json$/.test(f))
  .map((f) => ({ file: f, rec: JSON.parse(readFileSync(join(dir, f), 'utf8')) as DriftRecord }));
const allTargets = [...targets.scorers, ...targets.helpers, ...targets.constants].sort();

/** Everything wrong with a record; empty means it may be committed. */
function problems(rec: DriftRecord): string[] {
  const out: string[] = [];
  const moved = new Set(rec.functions.filter((f) => f.status !== 'unchanged').map((f) => f.name));
  for (const name of moved) {
    const d = rec.decisions[name];
    if (!d || !['port', 'defer', 'reject'].includes(d.decision ?? '') || !(d.reason ?? '').trim()) out.push(`undecided ${name}`);
  }
  for (const name of Object.keys(rec.decisions)) if (!moved.has(name)) out.push(`decision for unchanged ${name}`);
  if (JSON.stringify(rec.functions.map((f) => f.name).sort()) !== JSON.stringify(allTargets)) out.push('targets not covered');
  return out;
}

describe('OneHR parity drift records', () => {
  it('exist', () => expect(records.length).toBeGreaterThanOrEqual(2));

  for (const { file, rec } of records) it(`${file} is fully decided`, () => expect(problems(rec)).toEqual([]));

  it('record the re-baseline onto the manifest commit, ending on its exact functions', () => {
    const sha = manifest.provenance.onehrCommit;
    const rebase = records.filter((r) => r.rec.provenance.head.onehrCommit === sha);
    expect(rebase).toHaveLength(1);
    const rec = rebase[0].rec;
    expect(rec.provenance.head.fileSha256).toBe(manifest.provenance.fileSha256);
    const ast = Object.fromEntries(manifest.entries.map((e) => [e.name, e.astSha256]));
    for (const f of rec.functions) expect(f.headAstSha256, f.name).toBe(ast[f.name]);
  });

  it('catch a blanked decision and a decision on an unchanged target (falsification)', () => {
    const decided = records.find((r) => Object.keys(r.rec.decisions).length);
    expect(decided).toBeDefined();
    const blank = structuredClone(decided!.rec);
    const name = Object.keys(blank.decisions)[0];
    blank.decisions[name] = { decision: null, reason: null };
    expect(problems(blank)).toContain(`undecided ${name}`);
    const vague = structuredClone(decided!.rec);
    vague.decisions[name] = { decision: 'port', reason: '  ' };
    expect(problems(vague)).toContain(`undecided ${name}`);
    const stray = structuredClone(decided!.rec);
    const unchanged = stray.functions.find((f) => f.status === 'unchanged')!.name;
    stray.decisions[unchanged] = { decision: 'port', reason: 'r' };
    expect(problems(stray)).toContain(`decision for unchanged ${unchanged}`);
  });
});
