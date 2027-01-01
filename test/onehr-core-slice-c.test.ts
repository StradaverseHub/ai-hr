import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as bands from '../packs/performance/onehr/core-bands';
import * as live from '../packs/performance/onehr/core-live-result';
import * as panel from '../packs/performance/onehr/yearend-bu-panel';
import casesDoc from '../scripts/onehr-parity/cases-slice-c.json';
import fixture from '../scripts/onehr-parity/fixtures/slice-c-cc994df2.json';

// Performance Core slice C. Expected values come from running OneHR's own
// _late_pin_holds / effective_band / pot_band_places / final_result / _chair_locked_band at cc994df2 on these synthetic
// rows; never hand-edited.
type Row = Record<string, unknown>;
type World = Record<string, Row[] | undefined>;
type Case = { id: string; guards: string[]; world: World; chair?: boolean; skip?: bands.PmTier[] };
const cases = casesDoc.cases as unknown as Case[];
const expected = new Map(fixture.results.map((r) => [r.id, r.expected as unknown]));
type Bands = typeof bands;
type Live = typeof live;
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** The service's one batched read, from the case's tables (OneHR's table names). */
function rowsOf(w: World): live.LiveRows {
  const t = (n: string) => w[n] ?? [];
  const cyc = t('cycles').find((r) => r.id === 1)!;
  const users = t('users');
  const sess = (n: string, axis: 'pm' | 'pot') => t(n).filter((r) => r.cycle_id === 1).map((r) => ({ axis, id: r.id as number, tier: r.tier as 'hod', scopeKey: String(r.scope_key), lockedAt: s(r.locked_at) }));
  const adjs = (n: string, axis: 'pm' | 'pot') => t(n).map((r) => ({ axis, sessionId: r.session_id as number, subjectId: r.subject_id as number, band: s(r.adjusted_band), justification: s(r.justification) }));
  const gl = (n: string, axis: 'pm' | 'pot') => t(n).filter((r) => r.cycle_id === 1).map((r) => ({ axis, groupId: r.group_id as number, subjectId: r.subject_id as number, lockedAt: s(r.locked_at) }));
  return {
    cycle: { id: 1, midYear: Number(cyc.half) === 1, hasPotential: !cyc.no_potential },
    people: users.map((u) => ({ id: u.id as number, businessGroup: s(u.business_group), company: s(u.company), hodId: (u.hod_id as number | null) ?? null, buScopeKey: s(u.bu_key), buShared: Boolean(u.bu_shared), hodHasRole: Boolean(users.find((h) => h.id === u.hod_id)?.hod_role) })),
    groups: t('pm_calibration_group_members').map((r) => ({ subjectId: r.subject_id as number, groupId: r.group_id as number, mode: s(t('calib_groups').find((g) => g.id === r.group_id)?.mode) })),
    releases: [],
    pins: t('result_pins').filter((r) => r.cycle_id === 1).map((r) => ({ subjectId: r.subject_id as number, kind: r.kind as 'pm', band: s(r.band), stage: s(r.stage), detail: s(r.detail) })),
    sessions: [...sess('pm_calibration_sessions', 'pm'), ...sess('calibration_sessions', 'pot')],
    adjustments: [...adjs('pm_calibration_adjustments', 'pm'), ...adjs('calibration_adjustments', 'pot')],
    groupLocks: [...gl('pm_group_locks', 'pm'), ...gl('pot_group_locks', 'pot')],
    buLocks: [
      ...t('talent_box_bu_locks').filter((r) => r.period_id === 1).map((r) => ({ axis: 'pm' as const, businessGroup: String(r.business_group), company: String(r.company), lockedAt: s(r.locked_at) })),
      ...t('talent_box_bu_locks').filter((r) => r.cycle_id === 1).map((r) => ({ axis: 'pot' as const, businessGroup: String(r.business_group), company: String(r.company), lockedAt: s(r.locked_at) })),
    ],
    latePins: t('late_band_pins').filter((r) => r.cycle_id === 1).map((r) => ({ subjectId: r.subject_id as number, axis: r.axis as 'pm', band: s(r.band), locks: s(r.locks) })),
    lmOverall: t('lm_overall').map((r) => ({ subjectId: r.subject_id as number, label: s(r.label) })),
    chairLocks: t('chair_locks').map((r) => ({ cycleId: r.cycle_id as number, subjectId: r.subject_id as number, axis: r.axis as 'pm', band: String(r.band), lockedAt: s(r.locked_at) })),
    buPanels: t('bu_panel').map((r) => ({ subjectId: r.subject_id as number, axis: r.axis as 'pm', band: String(r.band), note: s(r.note), lockedAt: s(r.locked_at) })),
    pot360: t('pot360').map((r) => ({ subjectId: r.subject_id as number, band: s(r.band), scoreValid: Boolean(r.score_valid) })),
  };
}

const camel = (f: bands.FinalResult | null) => (f ? { band: f.band, final: f.final, stage: f.stage, score_valid: f.scoreValid } : null);

function run(B: Bands, L: Live, c: Case): unknown {
  const rows = rowsOf(c.world);
  const p = L.liveSnapshots(rows, Boolean(c.chair)).get('1')!;
  const skip = c.skip ?? [];
  const pe = B.pmEffectiveBand(p.pm, p.pm.lmOverall, skip);
  const qe = L.potEffectiveBand(p.pot, p.potInput, skip);
  const holds: Record<string, boolean> = {};
  for (const lp of rows.latePins.filter((r) => String(r.subjectId) === '1')) holds[lp.axis] = L.latePinHolds(lp.axis === 'pm' ? p.pm : p.pot, lp.locks);
  return { pm: camel(B.finalResult(p.pm, 'pm')), pot: camel(B.finalResult(p.pm, 'pot')), pmEffective: { band: pe.band, source: pe.source }, potEffective: { band: qe.band, source: qe.source }, holds };
}
const drift = (B: Bands, L: Live) => cases.filter((c) => JSON.stringify(run(B, L, c)) !== JSON.stringify(expected.get(c.id))).map((c) => c.id);

describe('slice C parity with OneHR cc994df2', () => {
  it('provenance names the baseline and every definition', () => {
    expect(fixture.provenance.onehrCommit).toBe('cc994df2');
    for (const d of ['_late_pin_holds', '_late_band_decided', 'effective_band', 'pot_band_places', 'final_result', '_chair_locked_band', '_chair_tier_counts', 'chair_on']) {
      expect(fixture.provenance.definitions).toHaveProperty(d);
    }
    expect(cases.length).toBe(fixture.results.length);
  });
  it.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    expect(run(bands, live, c)).toEqual(expected.get(c.id));
  });
  it('the Chairman tier is off unless ONEHR_CHAIR=1', () => {
    expect(live.chairOn()).toBe(false);
    expect(live.chairOn({ ONEHR_CHAIR: '0' })).toBe(false);
    expect(live.chairOn({ ONEHR_CHAIR: '1' })).toBe(true);
  });
});

// Falsification: the real source with one rule removed or weakened, transpiled and run; a case tagged with that guard fails.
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
const LIVE_MUTANTS: [string, string, string][] = [
  ['late-holds', 's.latePin = { band: lp.band, holds: latePinHolds(s, lp.locks) };', 's.latePin = { band: lp.band, holds: true };'],
  ['same-lock', 't in now && now[t] === at', 't in now'],
  ['same-tier', 't in now && now[t] === at', 'Object.values(now).includes(at as string)'],
  ['any-lock', 'Object.entries(taken as Record<string, unknown>).some(', 'Object.entries(taken as Record<string, unknown>).every('],
  ['no-record', 'if (!taken || typeof taken !== \'object\' || Array.isArray(taken) || Object.keys(taken).length === 0) return true;', 'if (!taken || typeof taken !== \'object\' || Array.isArray(taken) || Object.keys(taken).length === 0) return false;'],
  ['bu-lock-at', 'if (bl) lockedAt = bl.lockedAt ?? null;', ''],
  ['bu-lock-at', 'l.businessGroup === key && l.company === (s.subject.company ?? \'\')', 'l.businessGroup === key'],
  ['group-lock-at', 'if (!lockedAt && tier === \'group\' && s.groupPersonLocked) lockedAt = s.groupPersonLockedAt ?? null;', ''],
  ['panel-at', 'if (s.buPanel) out.buceo = s.buPanel.lockedAt ?? \'\';', ''],
  ['super-at', 'if (tier !== \'super\' && !lockedAt) continue;', 'if (!lockedAt) continue;'],
  ['chair-at', "if (!s.cycle.midYear && truthy(s.chairBand)) out.chair = s.chairLockedAt ?? '';", ''],
  ['chair-mid', "if (!s.cycle.midYear && truthy(s.chairBand)) out.chair", "if (truthy(s.chairBand)) out.chair"],
  ['chair-flag', 'if (!on || cycleId === null', 'if (cycleId === null'],
  ['chair-cycle', 'String(l.cycleId) === String(cycleId) && ', ''],
  ['pot-places', 'return scoreValid || eff.source !== \'raw\' ? eff.band : null;', 'return eff.band;'],
  ['pot-valid', 'scoreValid: valid };\n  }\n  const final', 'scoreValid: true };\n  }\n  const final'],
  ['pot-valid', 'const stage = final ? \'Final\' : last ? `${RESULT_TIER_LABEL[last]} locked — BG CEO still to lock` : \'Not calibrated yet\';\n  return { band: eff.band, final, stage, scoreValid: valid };', 'const stage = final ? \'Final\' : last ? `${RESULT_TIER_LABEL[last]} locked — BG CEO still to lock` : \'Not calibrated yet\';\n  return { band: eff.band, final, stage, scoreValid: true };'],
  ['pot-raw', "const raw = eff.source === 'raw' && valid ? eff.band : null;", 'const raw = null;'],
  ['pot-final', "done.some((t) => t === 'bgceo' || t === 'group' || t === 'chair' || t === 'super')", "done.some((t) => t === 'super')"],
  ['no-potential', 'if (!p.hasPotential) return { band: latePinRaw(ps, raw), source: \'raw\', note: \'\' };', ''],
  ['pot-mid-year', "const final = done.some((t) => t === 'hod' || t === 'super') || (!ps.subject.hodHasRole && truthy(raw));", "const final = done.some((t) => t === 'hod' || t === 'super');"],
  ['pot-mid-year', 'if (ps.cycle.midYear) {', 'if (false) {'],
  ['pot-axis', "const lp = late.get(`${ax}|${id}`)?.[0];", "const lp = late.get(`pm|${id}`)?.[0];"],
  ['pot-group-lock', 'const gl = g ? glock.get(`${ax}|${k(g.groupId)}|${id}`)?.[0] : undefined;', 'const gl = g ? glock.get(`pm|${k(g.groupId)}|${id}`)?.[0] : undefined;'],
  ['pot-bu-lock', 'buLocks: rows.buLocks.filter((l) => l.axis === ax)', 'buLocks: rows.buLocks.filter((l) => l.axis === \'pm\')'],
  ['pot-panel', "const pa = panel.get(`${ax}|${id}`)?.[0];", "const pa = panel.get(`pm|${id}`)?.[0];"],
  ['pot-lock', 'sessions: rows.sessions.filter((x) => x.axis === ax)', 'sessions: rows.sessions'],
  ['pot-pin', 'pm.potLive = potLiveResult(pot, potInput);', 'pm.potLive = potLiveResult(pot, potInput); pm.pins = {};'],
];
const BAND_MUTANTS: [string, string, string][] = [
  ['chair-skip', 'return ![...skip].some((t) => t !== \'super\');', 'return !skip.has(\'chair\');'],
  ['chair-skip', 'return ![...skip].some((t) => t !== \'super\');', 'return skip.size === 0;'],
  ['chair-order', "for (const tier of ['super', 'chair', 'group', 'bgceo', 'buceo', 'hod'] as const)", "for (const tier of ['chair', 'super', 'group', 'bgceo', 'buceo', 'hod'] as const)"],
  ['chair-final', "done.some((t) => t === 'bgceo' || t === 'group' || t === 'chair' || t === 'super')", "done.some((t) => t === 'bgceo' || t === 'group' || t === 'super')"],
  ['pot-super', "if (ses.tier === 'super') return true; // never locked, always wins", ''],
  ['pot-blend', "if (tier === 'group' && s.subject.groupMode === 'blend') continue; // a blend only suggests", ''],
  ['pot-group', "group: u.groupId != null && String(u.groupId) !== '0' ? String(u.groupId) : null,", 'group: null,'],
  ['pot-order', "for (const tier of ['super', 'chair', 'group', 'bgceo', 'buceo', 'hod'] as const)", "for (const tier of ['super', 'chair', 'group', 'bgceo', 'hod', 'buceo'] as const)"],
  ['empty-pin', 'return truthy(pin) ? pin : raw;', 'return pin ?? raw;'],
];

describe('slice C falsification', () => {
  it.each(LIVE_MUTANTS)('the live result without %s fails a tagged case', (guard, from, to) => {
    const L = load<Live>('core-live-result.ts', from, to, { './core-bands': bands, './yearend-bu-panel': panel });
    expect(drift(bands, L).filter((id) => cases.find((c) => c.id === id)!.guards.includes(guard)).length).toBeGreaterThan(0);
  });
  it.each(BAND_MUTANTS)('the band reader without %s fails a tagged slice C case', (guard, from, to) => {
    const B = load<Bands>('core-bands.ts', from, to, {});
    const L = load<Live>('core-live-result.ts', 'export function chairOn', 'export function chairOn', { './core-bands': B, './yearend-bu-panel': panel });
    expect(drift(B, L).filter((id) => cases.find((c) => c.id === id)!.guards.includes(guard)).length).toBeGreaterThan(0);
  });
  it('every guard tag has a mutant', () => {
    const tagged = new Set(cases.flatMap((c) => c.guards));
    const mutated = new Set([...LIVE_MUTANTS, ...BAND_MUTANTS].map((m) => m[0]));
    expect([...tagged].filter((g) => !mutated.has(g)).sort()).toEqual([]);
  });
});
