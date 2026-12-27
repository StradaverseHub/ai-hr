import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as bands from '../packs/performance/onehr/core-bands';
import * as record from '../packs/performance/onehr/core-kpi-record';
import * as perms from '../packs/performance/onehr/core-permissions';
import * as guards from '../packs/performance/onehr/source-guards';
import * as screen from '../packs/performance/onehr/source-screen';
import casesDoc from '../scripts/onehr-parity/cases-slice-b.json';
import fixture from '../scripts/onehr-parity/fixtures/slice-b-cc994df2.json';

// Performance Core slice B. Expected values come from running OneHR's own
// released_final_band / final_result / pm_effective_band / _rr_tier_bands / talent_chain_pick / pot_default_band /
// _pm_bu_names_map at cc994df2 on these synthetic rows; never hand-edited.
type Row = Record<string, unknown>;
type World = Record<string, Row[] | undefined>;
type Case = { id: string; kind: 'band' | 'chain' | 'pot_default' | 'bu_names'; guards: string[]; [k: string]: unknown };
const cases = casesDoc.cases as unknown as Case[];
const expected = new Map(fixture.results.map((r) => [r.id, r.expected as unknown]));
type Bands = typeof bands;
type Rec = typeof record;

const s = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** The service's one read, from the case's tables (OneHR's table names). */
function snapshot(w: World, uid: number, cycle = 1): bands.BandSnapshot {
  const rows = (t: string) => w[t] ?? [];
  const u = rows('users').find((r) => r.id === uid)!;
  const hod = rows('users').find((r) => r.id === u.hod_id);
  const gid = rows('pm_calibration_group_members').find((r) => r.subject_id === uid)?.group_id ?? null;
  const mode = rows('calib_groups').find((r) => r.id === gid)?.mode;
  const pin = (kind: string) => rows('result_pins').find((r) => r.subject_id === uid && r.kind === kind && r.cycle_id === cycle);
  const late = rows('late_band_pins').find((r) => r.subject_id === uid && r.axis === 'pm');
  const panel = rows('bu_panel').find((r) => r.subject_id === uid);
  const p = (kind: string) => { const r = pin(kind); return r ? { band: s(r.band), stage: s(r.stage), detail: s(r.detail) } : undefined; };
  return {
    cycle: { midYear: Number(rows('cycles').find((r) => r.id === cycle)?.half) === 1 },
    subject: {
      id: uid, businessGroup: s(u.business_group), company: s(u.company), hodId: (u.hod_id as number | null) ?? null,
      buScopeKey: s(u.bu_key), buShared: Boolean(u.bu_shared), groupId: (gid as number | null), groupMode: s(mode) ?? 'own',
      hodHasRole: Boolean(hod?.hod_role),
    },
    released: Object.fromEntries(['pm', 'pot'].map((k) => [k, rows('result_releases').some((r) => r.subject_id === uid && r.kind === k && r.cycle_id === cycle)])),
    pins: { pm: p('pm'), pot: p('pot') },
    sessions: rows('pm_calibration_sessions').filter((r) => r.cycle_id === cycle).map((r) => {
      const a = rows('pm_calibration_adjustments').find((x) => x.session_id === r.id && x.subject_id === uid);
      return { tier: r.tier as bands.CalibrationSession['tier'], scopeKey: String(r.scope_key), lockedAt: s(r.locked_at),
        adjustment: a ? { band: s(a.adjusted_band), justification: s(a.justification) } : null };
    }),
    groupPersonLocked: rows('pm_group_locks').some((r) => r.subject_id === uid && r.group_id === gid && r.cycle_id === cycle),
    buLocks: rows('talent_box_bu_locks').filter((r) => r.period_id === cycle).map((r) => ({ businessGroup: String(r.business_group), company: String(r.company) })),
    latePin: late ? { band: s(late.band), holds: Boolean(late.holds) } : null,
    lmOverall: s(rows('lm_overall').find((r) => r.subject_id === uid)?.label),
    chairBand: s(rows('chair_band').find((r) => r.subject_id === uid && r.axis === 'pm')?.band),
    buPanel: panel ? { band: String(panel.band), note: s(panel.note) } : null,
  };
}

const camel = (f: bands.FinalResult | null) => (f ? { band: f.band, final: f.final, stage: f.stage, score_valid: f.scoreValid } : null);

function run(B: Bands, R: Rec, c: Case): unknown {
  if (c.kind === 'band') {
    const kind = (c.result as 'pm' | 'pot' | undefined) ?? 'pm';
    const snap = snapshot(c.world as World, c.uid as number);
    const out: Row = { released: B.releasedFinalBand(snap, kind), final: camel(B.finalResult(snap, kind)) };
    if (kind === 'pm') out.effective = B.pmEffectiveBand(snap, snap.lmOverall, (c.skip as bands.PmTier[] | undefined) ?? []);
    return out;
  }
  if (c.kind === 'chain') {
    const [band, source] = B.talentChainPick(c.steps as [string, string | null][], c.default as string);
    return { band, source };
  }
  if (c.kind === 'pot_default') {
    return { band: B.potDefaultBand({ ids: new Set(c.confirmed as number[]), pot: (c.pot as Record<string, string>) ?? {} }, c.uid as number) };
  }
  const w = c.world as World;
  const rows = (t: string) => w[t] ?? [];
  const out: Record<string, string[]> = {};
  for (const uid of c.uids as number[]) {
    const u = rows('users').find((r) => r.id === uid)!;
    const lib = rows('pm_kpi_library').filter((r) => r.business_group === u.business_group && (r.active ?? 1) === 1 && (r.bu_level ?? 1) === 1 && (r.applies ?? 1) === 1);
    out[String(uid)] = [...R.buLevelNames({
      businessGroup: String(u.business_group), company: String(u.company), libraryNames: lib.map((r) => String(r.kpi_name)),
      setups: rows('pm_bu_kpis').filter((r) => r.cycle_id === 1).map((r) => ({ id: String(r.id), businessGroup: String(r.business_group), company: String(r.company), kpiName: String(r.kpi_name), hasGuests: Boolean((JSON.parse(String(r.carriers_json ?? '{}')) as { guests?: unknown[] }).guests?.length) })),
      lines: rows('pm_kpi_targets').filter((r) => r.cycle_id === 1 && r.subject_id === uid).map((r) => ({ kpiName: String(r.kpi_name), buKpiRef: s(r.bu_kpi_id) })),
    })].sort();
  }
  return out;
}

function drift(B: Bands, R: Rec): string[] {
  return cases.filter((c) => JSON.stringify(run(B, R, c)) !== JSON.stringify(expected.get(c.id))).map((c) => c.id);
}

describe('slice B parity with OneHR cc994df2', () => {
  it('provenance names the baseline and every definition', () => {
    expect(fixture.provenance.onehrCommit).toBe('cc994df2');
    for (const d of ['released_final_band', 'final_result', 'pm_effective_band', '_rr_tier_bands', 'talent_chain_pick', 'pot_default_band', '_pm_bu_names_map']) {
      expect(fixture.provenance.definitions).toHaveProperty(d);
    }
    expect(cases.length).toBe(fixture.results.length);
    expect(cases.length).toBeGreaterThanOrEqual(50);
  });
  it.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    expect(run(bands, record, c)).toEqual(expected.get(c.id));
  });
});

// Falsification: each mutant is the real source with one rule removed or weakened, transpiled and run; a fixture case
// tagged with that guard must fail.
const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
function mutate<T>(file: string, from: string, to: string, deps: Record<string, unknown>): T {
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
const BAND_MUTANTS: [string, string, string][] = [
  ['release-gate', 'if (!s.released[kind]) return null;', ''],
  ['pin-first', 'if (pin) {', 'if (false) {'],
  ['pin-empty', 'if (!truthy(pin.band)) return null;', ''],
  ['lock-required', 'if (ses.lockedAt) return true;', 'return true;'],
  ['super-no-lock', "if (ses.tier === 'super') return true; // never locked, always wins", ''],
  ['blend', "if (tier === 'group' && s.subject.groupMode === 'blend') continue; // a blend only suggests", ''],
  ['bu-lock', "l.company === (s.subject.company ?? '')", "l.company !== (s.subject.company ?? '')"],
  ['group-person-lock', "if (ses.tier === 'group') return s.groupPersonLocked;", ''],
  ['bu-shared', "if (tier === 'buceo' && s.subject.buShared) {\n      if (s.buPanel) return", "if (false) {\n      if (s.buPanel) return"],
  ['chair', "if (truthy(cb)) return { band: cb, source: CHAIR_SOURCE, note: '' };", ''],
  ['skip-tiers', 'if (!key || skip.has(tier)) continue;', 'if (!key) continue;'],
  ['mid-year', 'new Set<PmTier>(s.cycle.midYear ? [...skipTiers, ...MID_YEAR_SKIP] : skipTiers)', 'new Set<PmTier>(skipTiers)'],
  ['mid-year', ' || (!s.subject.hodHasRole && truthy(raw))', ''],
  ['late-pin', 'return truthy(pin) ? pin : raw;', 'return raw;'],
  ['late-pin', 's.latePin && s.latePin.holds ? s.latePin.band : null', 's.latePin ? s.latePin.band : null'],
  ['super-needs-row', "if (tier === 'super' && !ses.adjustment) continue;", ''],
  ['no-row-fallthrough', 'if (ses.adjustment) cur = ses.adjustment.band;\n    bands[tier] = cur;', 'if (!ses.adjustment) continue;\n    cur = ses.adjustment.band;\n    bands[tier] = cur;'],
  ['final-tier', "done.some((t) => t === 'bgceo' || t === 'group' || t === 'chair' || t === 'super')", "done.some((t) => t === 'super')"],
  ['no-band', 'if (!truthy(band)) return null;\n  const bands', 'const bands'],
  ['kind', 'if (!s.released[kind]) return null;', 'if (!s.released.pm && !s.released.pot) return null;'],
  ['order', "for (const tier of ['super', 'chair', 'group', 'bgceo', 'buceo', 'hod'] as const)", "for (const tier of ['super', 'chair', 'group', 'hod', 'buceo', 'bgceo'] as const)"],
  ['tier-locked', "const ses = sessionOf(s, tier, key);\n    if (ses && ses.adjustment && counts(s, ses))", "const ses = tier === 'hod' ? undefined : sessionOf(s, tier, key);\n    if (ses && ses.adjustment && counts(s, ses))"],
  ['no-key', "hod: u.hodId != null && String(u.hodId) !== '0' ? String(u.hodId) : null,", "hod: u.hodId == null ? 'None' : String(u.hodId),"], // Python's str(None)
  ['lm-raw', "return { band: raw, source: 'raw', note: '' };", "return { band: null, source: 'raw', note: '' };"],
  ['falsy', 'for (const [src, band] of steps) if (truthy(band))', 'for (const [src, band] of steps) if (band != null)'],
  ['default', "return [fallback, 'default'];", "return [fallback, 'none'];"],
  ['pot-default', 'if (!newlyConfirmed.ids.has(subjectId)) return POT_DEFAULT_BAND;', ''],
  ['pot-default-new', '|| POT_DEFAULT_BAND_NEW', '|| POT_DEFAULT_BAND'],
  ['pot-default-set', 'return newlyConfirmed.pot[String(subjectId)] || POT_DEFAULT_BAND_NEW;', 'return POT_DEFAULT_BAND_NEW;'],
];
const REC_MUTANTS: [string, string, string][] = [
  ['link-is-truth', 'if (sid !== undefined && h && h.size > 0 && !h.has(sid)) out.delete(n);', ''],
  ['no-evidence', 'if (sid !== undefined && h && h.size > 0 && !h.has(sid)) out.delete(n);', 'if (sid !== undefined && !(h ?? new Set()).has(sid)) out.delete(n);'],
  ['guest', 'if (l.buKpiRef && guests.has(l.buKpiRef) && unitOf.get(l.buKpiRef) !== own) out.add(kpiNameKey(l.kpiName));', ''],
  ['normalise', ".toLowerCase().split(/\\s+/).filter(Boolean).join(' ')", ".split(/\\s+/).filter(Boolean).join(' ')"],
];

describe('slice B falsification', () => {
  const recDeps = { './core-bands': bands, './core-permissions': perms, './source-guards': guards, './source-screen': screen };
  it.each(BAND_MUTANTS)('band reader without %s fails a tagged case', (guard, from, to) => {
    const B = mutate<Bands>('core-bands.ts', from, to, {});
    const failed = drift(B, record);
    expect(failed.filter((id) => cases.find((c) => c.id === id)!.guards.includes(guard)).length).toBeGreaterThan(0);
  });
  it.each(REC_MUTANTS)('BU-level names without %s fails a tagged case', (guard, from, to) => {
    const R = mutate<Rec>('core-kpi-record.ts', from, to, recDeps);
    expect(drift(bands, R).filter((id) => cases.find((c) => c.id === id)!.guards.includes(guard)).length).toBeGreaterThan(0);
  });
  it('the own-entry step and the default are shown, never a partial figure', () => {
    const eff: bands.EffectiveBand = { band: 'ME', source: 'raw', note: '' };
    expect(bands.performanceChain({ ownMove: null, effective: eff, lm: null, ownEntry: 'BE' })).toEqual(['BE', 'self']);
    expect(bands.performanceChain({ ownMove: null, effective: eff, lm: null, ownEntry: null })).toEqual(['UA', 'default']);
    expect(bands.performanceChain({ ownMove: { source: 'scope', band: 'OU' }, effective: { band: 'EE', source: 'hod', note: '' }, lm: 'ME', ownEntry: 'BE' })).toEqual(['OU', 'scope']);
    const M = mutate<Bands>('core-bands.ts', "['self', input.ownEntry],", '', {});
    expect(M.performanceChain({ ownMove: null, effective: eff, lm: null, ownEntry: 'BE' })).not.toEqual(['BE', 'self']);
  });
  it('every guard tag has a mutant', () => {
    const tagged = new Set(cases.flatMap((c) => c.guards));
    const mutated = new Set([...BAND_MUTANTS, ...REC_MUTANTS].map((m) => m[0]));
    expect([...tagged].filter((g) => !mutated.has(g)).sort()).toEqual(
      // descriptive tags: each case also carries a mutated guard, or the rule is the shim's (by-name, active-bu-only: the
      // library filter, falsified in Python); own-entry is falsified on performanceChain in its own test above
      ['active-bu-only', 'by-name', 'chain-order', 'cycle', 'group', 'own-entry', 'own-move', 'raw-not-a-tier'].sort(),
    );
  });
});

// ---- Access, through slice A's table --------------------------------------------------------------------------------
const snapOf = (id: string) => snapshot(cases.find((c) => c.id === id)!.world as World, 1);

describe('slice B access', () => {
  const emp: perms.CoreRole[] = ['employee'];
  it('staff and LMs read the KPI record; only the super admin corrects', () => {
    expect(record.canReadKpiRecord(emp, 'self')).toBe(true);
    expect(record.canReadKpiRecord(emp, 'reports')).toBe(false);
    expect(record.canReadKpiRecord(['employee', 'line_manager'], 'reports')).toBe(true);
    expect(record.canReadKpiRecord(['employee', 'hod'], 'department')).toBe(true);
    expect(record.canReadKpiRecord(['employee', 'group_chief'], 'calibration_group')).toBe(false);
    expect(record.canReadKpiRecord(['employee', 'calibrator'], 'calibration_group')).toBe(false);
    expect(record.canReadKpiRecord(['bu_admin'], 'unit')).toBe(true);
    expect(record.canReadKpiRecord(['bu_admin'], 'business_group')).toBe(false);
    for (const r of perms.CORE_ROLES) expect(record.canCorrectKpiRecord([r]), r).toBe(r === 'super_admin');
  });
  it('a person reads their 2026 band only once released to them', () => {
    const read = (id: string) => record.historyBandFor({ roles: emp, reach: 'self', leaderRelation: null, snapshot: snapOf(id), kind: 'pm', releasedToLeaders: true });
    expect(read('b-pin-first')).toBe('BE');
    expect(read('b-pin-unreleased')).toBeNull();
    expect(record.historyBandFor({ roles: emp, reach: 'reports', leaderRelation: 'lm', snapshot: snapOf('b-pin-first'), kind: 'pm', releasedToLeaders: true })).toBeNull();
  });
  it('an LM reads their report\'s result once released to leaders; the BG CEO at once; an admin in scope at once', () => {
    const lm = (rel: boolean) => record.historyBandFor({ roles: ['employee', 'line_manager'], reach: 'reports', leaderRelation: 'lm', snapshot: snapOf('b-pin-unreleased'), kind: 'pm', releasedToLeaders: rel });
    expect(lm(true)).toBe('BE');
    expect(lm(false)).toBeNull();
    expect(record.historyBandFor({ roles: ['employee', 'bg_ceo'], reach: 'business_group', leaderRelation: 'bgceo', snapshot: snapOf('b-pin-unreleased'), kind: 'pm', releasedToLeaders: false })).toBe('BE');
    expect(record.historyBandFor({ roles: ['bg_admin'], reach: 'business_group', leaderRelation: 'admin', snapshot: snapOf('b-pin-unreleased'), kind: 'pm', releasedToLeaders: false })).toBe('BE');
    expect(record.historyBandFor({ roles: ['bu_admin'], reach: 'business_group', leaderRelation: 'admin', snapshot: snapOf('b-pin-unreleased'), kind: 'pm', releasedToLeaders: true })).toBeNull();
    // A BU CEO who is also a BU admin elsewhere: the admin role does not lift the release gate on a person of their seat.
    const both = (leaderRelation: 'admin' | 'buceo' | null, rel: boolean) => record.historyBandFor({ roles: ['bu_admin', 'bu_ceo'], reach: 'unit', leaderRelation, snapshot: snapOf('b-pin-unreleased'), kind: 'pm', releasedToLeaders: rel });
    expect(both('buceo', false)).toBeNull();
    expect(both('buceo', true)).toBe('BE');
    expect(both('admin', false)).toBe('BE');
    expect(both(null, true)).toBeNull();
    // falsified: a reader that skipped the leader gate would hand the LM the band before release
    expect(perms.leaderSeesFinal('lm', 'pm', false)).toBe(false);
  });
  it('no history row or reader carries talent', () => {
    const row: record.ResultHistoryRow = { cycleLabel: '2026 Year-End', kind: 'pm', band: 'ME', stage: 'Final', scoreValid: true, kpiTotal: 87.5, releasedToPerson: true, releasedToLeaders: true };
    expect(Object.keys(row).some((k) => /talent/i.test(k))).toBe(false);
    expect(perms.leaderSeesFinal('bgceo', 'talent', true)).toBe(false);
    const schema = readFileSync(join(__dirname, '..', 'db', 'onehr-core-schema.ts'), 'utf8');
    const sql = readFileSync(join(__dirname, '..', 'db', 'migrations', '10710_performance_core_record.sql'), 'utf8');
    expect(/talent\w*\s*:|talent\w* text/i.test(schema + sql)).toBe(false);
  });
});

describe('slice B correction', () => {
  const req = (over: Partial<record.CorrectionRequest> = {}): record.CorrectionRequest => ({ target: 'line', targetId: 'L1', field: 'weight', before: 20, after: 25, reason: 'HR file had 25', ...over });
  it('refuses all but the super admin, a blank reason, a long reason, a bad weight and a no-op', () => {
    expect(record.correctionRefusal(['super_admin'], req())).toBeNull();
    expect(record.correctionRefusal(['bg_admin'], req())).toMatch(/super admin/);
    expect(record.correctionRefusal(['employee', 'line_manager', 'hod', 'bg_ceo'], req())).toMatch(/super admin/);
    expect(record.correctionRefusal(['super_admin'], req({ reason: '   ' }))).toBeNull(); // a weight needs no reason
    expect(record.correctionRefusal(['super_admin'], req({ field: 'method', before: 'more', after: 'less', reason: '   ' }))).toMatch(/reason is required/);
    expect(record.correctionRefusal(['super_admin'], req({ field: 'unit', before: 'RM', after: '%', reason: '' }))).toMatch(/reason is required/);
    expect(record.correctionRefusal(['super_admin'], req({ reason: 'w '.repeat(301) }))).toMatch(/300 words/);
    expect(record.correctionRefusal(['super_admin'], req({ reason: 'w '.repeat(300) }))).toBeNull();
    expect(record.correctionRefusal(['super_admin'], req({ after: 101 }))).toMatch(/0 to 100/);
    expect(record.correctionRefusal(['super_admin'], req({ after: 20 }))).toMatch(/Nothing/);
    expect(record.correctionRefusal(['super_admin'], req({ field: 'experience70' }))).toMatch(/cannot be corrected/);
    expect(record.correctionRefusal(['super_admin'], req({ target: 'plan', field: 'experience70', before: 'a', after: 'b' }))).toBeNull();
  });
  it('the audit row names the actor, the field, before, after and the trimmed reason', () => {
    expect(record.correctionAudit('U9', req({ reason: '  fix  ' }))).toEqual({ target: 'line', targetId: 'L1', field: 'weight', beforeValue: '20', afterValue: '25', reason: 'fix', actorUserId: 'U9' });
  });
});

describe('slice B downloads', () => {
  const line = (o: Partial<record.KpiRecordLine>): record.KpiRecordLine => ({ id: 'x', position: 1, kpiName: 'Sales', description: null, method: 'more', unit: 'RM', weight: 40, midYearTarget: 10, yearEndTarget: 20, buKpiRef: null, buLevel: false, csfLabel: null, ...o });
  const rec: record.KpiRecord = { employmentId: 'E', year: 2027, plan: null, lines: [line({ position: 2, kpiName: '=HYPERLINK("x")' }), line({ position: 1, description: '+SUM(A1)', csfLabel: '@csf', unit: '-5' })] };
  it('no text cell can run as a formula, numbers stay numbers, lines follow their order', () => {
    const rows = record.myKpisRows(rec);
    expect(rows[0]).toEqual([...record.KPI_EXPORT_HEADER]);
    expect(rows[1][0]).toBe(1);
    expect(rows[1][2]).toBe("'+SUM(A1)");
    expect(rows[1][4]).toBe("'-5");
    expect(rows[1][9]).toBe("'@csf");
    expect(rows[2][1]).toBe('\'=HYPERLINK("x")');
    expect(rows[1][5]).toBe(40);
    for (const r of [...rows, ...record.peopleKpisRows([{ employeeNo: '=1+1', name: '-x', record: rec }])]) {
      for (const c of r) if (typeof c === 'string') expect(['=', '+', '-', '@', '\t', '\r']).not.toContain(c.slice(0, 1));
    }
    expect(record.safeCell('3.50')).toBe(3.5);
    expect(record.safeCell('00123')).toBe('00123');
  });
});
