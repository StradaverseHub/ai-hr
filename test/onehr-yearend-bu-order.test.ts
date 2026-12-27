import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as bands from '../packs/performance/onehr/core-bands';
import * as live from '../packs/performance/onehr/core-live-result';
import * as panel from '../packs/performance/onehr/yearend-bu-panel';
import * as guards from '../packs/performance/onehr/source-guards';
import * as rules from '../packs/performance/onehr/source-rules';
import * as groupModel from '../packs/performance/onehr/yearend-calibration-group-model';
import * as moveModel from '../packs/performance/onehr/yearend-talent-move-model';
import fixture from '../scripts/onehr-parity/fixtures/yearend-6a-8665da59.json';

// The shared BU panel against the late pin and the running band. Expected values come from
// scripts/onehr-parity/yearend_6a.py running OneHR's own code at 8665da59 on these synthetic rows.
type Row = Record<string, unknown>;
type Case = { id: string; guards: string[]; world: Record<string, Row[] | undefined>; expected: unknown };
const cases = fixture.cases as unknown as Case[];
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
const n = (v: unknown) => v as number;

function rowsOf(w: Case['world']): live.LiveRows {
  const t = (name: string) => w[name] ?? [];
  const axes = [['pm', 'pm_'], ['pot', '']] as const;
  const parts = (axis: 'pm' | 'pot') => {
    const mine = t('bu_parts').filter((r) => r.axis === axis).map((r, i) => ({ gid: i + 1, key: `bu:${i + 1}`, who: String(r.who), title: '', tag: '', weight: n(r.weight), band: s(r.band), locked: Boolean(r.locked), note: String(r.note ?? ''), locked_at: s(r.locked_at), locked_by: (r.locked_by as number | null) ?? null, gp: false }));
    // a given buParts needs an entry on both axes for every shared person, empty when nobody sits for it
    return [{ subjectId: 1, axis, parts: mine }];
  };
  return {
    cycle: { id: 1, midYear: false, hasPotential: true },
    people: t('users').map((u) => ({ id: n(u.id), businessGroup: s(u.business_group), company: s(u.company), hodId: (u.hod_id as number | undefined) ?? null, buScopeKey: s(u.bu_key), buShared: Boolean(u.bu_shared), hodHasRole: Boolean(t('users').find((h) => h.id === u.hod_id)?.hod_role) })),
    groups: [], releases: [],
    pins: t('result_pins').map((r) => ({ subjectId: n(r.subject_id), kind: r.kind as 'pm', band: s(r.band), stage: s(r.stage), detail: s(r.detail) })),
    sessions: axes.flatMap(([axis, p]) => t(`${p}calibration_sessions`).map((r) => ({ axis, id: n(r.id), tier: r.tier as 'hod', scopeKey: String(r.scope_key), lockedAt: s(r.locked_at) }))),
    adjustments: axes.flatMap(([axis, p]) => t(`${p}calibration_adjustments`).map((r) => ({ axis, sessionId: n(r.session_id), subjectId: n(r.subject_id), band: s(r.adjusted_band), justification: s(r.justification) }))),
    groupLocks: [], buLocks: [],
    latePins: t('late_band_pins').map((r) => ({ subjectId: n(r.subject_id), axis: r.axis as 'pm', band: s(r.band), locks: s(r.locks) })),
    lmOverall: t('lm_overall').map((r) => ({ subjectId: n(r.subject_id), label: s(r.label) })),
    chairLocks: [], buPanels: [],
    buParts: [...parts('pm'), ...parts('pot')],
    pot360: t('pot360').map((r) => ({ subjectId: n(r.subject_id), band: s(r.band), scoreValid: Boolean(r.score_valid) })),
  };
}

const camel = (f: bands.FinalResult | null) => (f ? { band: f.band, final: f.final, stage: f.stage, score_valid: f.scoreValid } : null);
function run(B: typeof bands, L: typeof live, c: Case): unknown {
  const rows = rowsOf(c.world);
  const p = L.liveSnapshots(rows, false).get('1')!;
  const pe = B.pmEffectiveBand(p.pm, p.pm.lmOverall, []);
  const qe = L.potEffectiveBand(p.pot, p.potInput, []);
  // holds: what the snapshot read while it built, which the result uses; holdsAfter: asked again of the finished snapshot
  const holds: Record<string, boolean> = {};
  const holdsAfter: Record<string, boolean> = {};
  for (const lp of rows.latePins) {
    const x = lp.axis === 'pm' ? p.pm : p.pot;
    holds[lp.axis] = x.latePin!.holds;
    holdsAfter[lp.axis] = L.latePinHolds(x, lp.locks);
  }
  return { pm: camel(B.finalResult(p.pm, 'pm')), pot: camel(B.finalResult(p.pm, 'pot')), pmEffective: { band: pe.band, source: pe.source }, potEffective: { band: qe.band, source: qe.source }, holds, holdsAfter };
}

describe('the shared BU panel, the late pin and the running band', () => {
  it.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const expected = c.expected as { holds: Record<string, boolean> };
    expect(run(bands, live, c)).toEqual({ ...expected, holdsAfter: expected.holds });
  });
});

const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
function load<T>(file: string, from: string, to: string, deps: Record<string, unknown>): T {
  const src = readFileSync(join(ROOT, file), 'utf8');
  expect(src.split(from).length - 1, `${file}: ${from}`).toBe(1);
  const js = ts.transpileModule(src.replace(from, to), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, (p: string) => {
    if (!(p in deps)) throw new Error(`unexpected import ${p}`);
    return deps[p];
  });
  return mod.exports as T;
}
const drift = (B: typeof bands, L: typeof live) => cases.filter((c) => JSON.stringify(run(B, L, c)) !== JSON.stringify(run(bands, live, c))).map((c) => c.id);

describe('each order guard, falsified', () => {
  const liveDeps = (B: typeof bands, P: typeof panel = panel) => ({ './core-bands': B, './yearend-bu-panel': P });
  const liveWith = (from: string, to: string) => load<typeof live>('core-live-result.ts', from, to, liveDeps(bands));
  const bandsWith = (from: string, to: string) => {
    const B = load<typeof bands>('core-bands.ts', from, to, {});
    return [B, load<typeof live>('core-live-result.ts', 'export function liveSnapshots(', 'export function liveSnapshots(', liveDeps(B))] as const;
  };

  it('every case tagged late-order fails when the came-in is taken from the raw band under a late pin', () => {
    const tagged = cases.filter((c) => c.guards.includes('late-order')).map((c) => c.id);
    expect(tagged.length).toBeGreaterThan(0);
    const caught = drift(bands, liveWith('() => cameIn)', '() => (lp ? raw : cameIn))'));
    expect(tagged.filter((id) => !caught.includes(id))).toEqual([]);
    // no other guard is named, so none goes unchecked
    expect([...new Set(cases.flatMap((c) => c.guards))]).toEqual(['late-order']);
  });

  it.each([
    ['came_in in the running band is not the BU came-in', 's.bu.call(cur ?? pmEffectiveBand(', 's.bu.call(pmEffectiveBand(', []],
    ['came_in in the effective band skips the panel tiers', 's.bu.call(pmEffectiveBand(s, rawBand, BU_CAME_IN_SKIP).band)', 's.bu.call(rawBand)', []],
    ['an empty running band falls back', 's.bu.call(cur ?? pmEffectiveBand(s, s.bu.fallbackRaw, BU_CAME_IN_SKIP).band)', 's.bu.call(cur)', ['pot-all-kept-raw']],
    ["came_in skips the super admin's band", "BU_CAME_IN_SKIP: readonly PmTier[] = ['super', ", 'BU_CAME_IN_SKIP: readonly PmTier[] = [', ['super-not-came-in']],
  ])('%s', (_name, from, to, must) => {
    const caught = drift(...bandsWith(from, to));
    expect(caught.length).toBeGreaterThan(0);
    expect(caught).toEqual(expect.arrayContaining(must));
  });

  it.each([
    ["the potential side's fallback is the 360's band", "fallbackRaw: ax === 'pm' ? null : raw360", 'fallbackRaw: null', ['pot-all-kept-raw']],
    ['the panel the pin is checked against carries the HOD band in', 'const held = rrTierBands(s, raw).buceo; s.buPanel = held ? s.bu.call(held) : null;', 's.buPanel = s.bu.call(raw);', ['hod-only-came-in']],
  ])('%s', (_name, from, to, must) => {
    expect(drift(bands, liveWith(from, to))).toEqual(expect.arrayContaining(must));
  });

  it("the panel's lock time is the latest calibrator's", () => {
    const P = load<typeof panel>('yearend-bu-panel.ts', "(b.locked_at ?? '') > (a.locked_at ?? '') ? b : a", "(b.locked_at ?? '') < (a.locked_at ?? '') ? b : a", {
      './core-bands': bands,
      './core-live-result': live,
      './yearend-calibration-group-model': groupModel,
      './source-guards': guards,
      './source-rules': rules,
      './yearend-talent-move-model': moveModel,
    });
    const L = load<typeof live>('core-live-result.ts', 'export function liveSnapshots(', 'export function liveSnapshots(', liveDeps(bands, P));
    expect(drift(bands, L)).toEqual(expect.arrayContaining(['pin-under-first-lock', 'pin-under-last-lock']));
  });
});
