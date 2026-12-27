// Performance Core slice F: the OneHR extract (pure rules, and the script on a SYNTHETIC SQLite file). No real data.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { OnehrRows } from '../packs/performance/onehr/core-intake-import';
import { buildCoreImport, isEarlyYear, onehrInstant, pinResult, reportCounts } from '../packs/performance/onehr/core-intake-import';
import { parseArgs, runExtract } from '../scripts/onehr-core-extract';

const cyc = (id: number, year: number, half: number | null, kind: string | null = null) => ({ id, code: `C${id}`, name: `Cycle ${id}`, year, half, kind });
function rows(o: Partial<OnehrRows> = {}): OnehrRows {
  return {
    users: [{ id: 1, employee_id: 'ZZ001' }, { id: 2, employee_id: 'zz001' }, { id: 3, employee_id: 'ZZ00' }, { id: 4, employee_id: 'DUP' }, { id: 5, employee_id: 'ZZ005' }],
    cycles: [cyc(10, 2026, 2, 'year_end'), cyc(11, 2026, 1), cyc(12, 2026, 0), cyc(20, 2027, 0, 'early_year'), cyc(21, 2025, 2)],
    resultReleases: [
      { cycle_id: 10, subject_id: 1, kind: 'pm', released_at: '2026-12-01' },
      { cycle_id: 10, subject_id: 1, kind: 'pot', released_at: '2026-12-01' },
      { cycle_id: 11, subject_id: 1, kind: 'pm', released_at: '2026-07-01' },
      { cycle_id: 12, subject_id: 1, kind: 'pm', released_at: '2026-02-01' },    // Early Year: not history
      { cycle_id: 21, subject_id: 1, kind: 'pm', released_at: '2025-12-01' },    // other year
      { cycle_id: 10, subject_id: 2, kind: 'pm', released_at: '2026-12-01' },    // no pin: held
      { cycle_id: 10, subject_id: 3, kind: 'pm', released_at: '2026-12-01' },    // empty band
      { cycle_id: 10, subject_id: 4, kind: 'pm', released_at: '2026-12-01' },    // ambiguous ID
      { cycle_id: 10, subject_id: 5, kind: 'talent', released_at: '2026-12-01' }, // never read
    ],
    leaderReleases: [{ cycle_id: 10, subject_id: 1, kind: 'pm', released_at: '2026-12-05' }],
    pins: [
      { cycle_id: 10, subject_id: 1, kind: 'pm', band: 'ME', stage: null, detail: '{"score_valid": false}' },
      { cycle_id: 10, subject_id: 1, kind: 'pot', band: 'High', stage: 'Final', detail: 'not json' },
      { cycle_id: 11, subject_id: 1, kind: 'pm', band: 'AE', stage: 'BU CEO', detail: null },
      { cycle_id: 12, subject_id: 1, kind: 'pm', band: 'AE', stage: null, detail: null },
      { cycle_id: 10, subject_id: 3, kind: 'pm', band: '', stage: null, detail: null },
      { cycle_id: 10, subject_id: 4, kind: 'pm', band: 'ME', stage: null, detail: null },
      { cycle_id: 10, subject_id: 5, kind: 'talent', band: 'Star', stage: null, detail: null },
    ],
    setting27: [
      { cycle_id: 20, subject_id: 1, status: 'approved', approved_at: '2027-01-10', plan_saved_at: null },
      { cycle_id: 20, subject_id: 5, status: 'draft', approved_at: null, plan_saved_at: null },
    ],
    kpiTargets: [
      { id: 7, cycle_id: 20, subject_id: 1, seq: null, kpi_name: 'Last', description: null, weightage: 10, unit: null, method: 'more', target: 5, mid_target: null, bu_kpi_id: null, fixed_kind: null, fixed_label: null, removed_at: null },
      { id: 9, cycle_id: 20, subject_id: 1, seq: 1, kpi_name: 'First', description: 'd', weightage: 60, unit: 'RM', method: 'more', target: 100, mid_target: 50, bu_kpi_id: 3, fixed_kind: 'csf', fixed_label: 'CSF A', removed_at: null },
      { id: 8, cycle_id: 20, subject_id: 1, seq: 2, kpi_name: 'Second', description: null, weightage: 30, unit: '%', method: 'less', target: 2, mid_target: 1, bu_kpi_id: null, fixed_kind: null, fixed_label: 'ignored', removed_at: null },
      { id: 6, cycle_id: 20, subject_id: 1, seq: 0, kpi_name: 'Removed', description: null, weightage: 10, unit: null, method: 'more', target: 1, mid_target: null, bu_kpi_id: null, fixed_kind: null, fixed_label: null, removed_at: '2027-01-02' },
      { id: 5, cycle_id: 20, subject_id: 5, seq: 1, kpi_name: 'Not done', description: null, weightage: 100, unit: null, method: 'more', target: 1, mid_target: null, bu_kpi_id: null, fixed_kind: null, fixed_label: null, removed_at: null },
    ],
    ...o,
  };
}
const idMap = [
  { employmentId: 'emp-1', employeeCode: 'ZZ001' }, { employmentId: 'emp-3', employeeCode: 'ZZ00' },
  { employmentId: 'emp-4a', employeeCode: 'DUP' }, { employmentId: 'emp-4b', employeeCode: 'DUP' }, { employmentId: 'emp-5', employeeCode: 'ZZ005' },
];

describe('slice F: pin and cycle rules (final_result, early_year_sql)', () => {
  it('half 0 is an Early Year (0 is falsy: compared, not tested)', () => {
    expect(isEarlyYear(cyc(1, 2027, 0))).toBe(true);
    expect(isEarlyYear(cyc(1, 2027, 1, 'early_year'))).toBe(true);
    expect(isEarlyYear(cyc(1, 2027, 2))).toBe(false);
    expect(isEarlyYear(cyc(1, 2027, null))).toBe(false);
  });
  it('an empty band is no result; stage defaults to Final; score_valid defaults to true', () => {
    expect(pinResult({ cycle_id: 1, subject_id: 1, kind: 'pm', band: '', stage: null, detail: null })).toBeNull();
    expect(pinResult({ cycle_id: 1, subject_id: 1, kind: 'pm', band: 'ME', stage: null, detail: '{}' })).toEqual({ band: 'ME', stage: 'Final', scoreValid: true });
    expect(pinResult({ cycle_id: 1, subject_id: 1, kind: 'pm', band: 'ME', stage: 'X', detail: '{"score_valid":0}' })).toEqual({ band: 'ME', stage: 'X', scoreValid: false });
    expect(pinResult({ cycle_id: 1, subject_id: 1, kind: 'pm', band: 'ME', stage: null, detail: '{bad' })!.scoreValid).toBe(true);
  });
});

describe('slice F: buildCoreImport', () => {
  const f = buildCoreImport(rows(), idMap);
  it('history: released + pinned, 2026 Mid-Year and Year-End only, never talent, no KPI total', () => {
    expect(f.history.map((h) => `${h.employmentId}|${h.cycleLabel}|${h.kind}|${h.band}|${h.stage}|${h.scoreValid}`)).toEqual([
      'emp-1|2026 Year-End|pm|ME|Final|false', 'emp-1|2026 Year-End|pot|High|Final|true', 'emp-1|2026 Mid-Year|pm|AE|BU CEO|true',
    ]);
    expect(JSON.stringify(f)).not.toContain('Star');
    expect(JSON.stringify(f)).not.toContain('kpiTotal');
  });
  it('the leader release date comes only from a leader release; none = null (never the person\'s date)', () => {
    expect(f.history[0].releasedToLeadersAt).toBe('2026-12-05');
    expect(f.history[1].releasedToLeadersAt).toBeNull();
    expect(f.history[1].releasedToPersonAt).toBe('2026-12-01');
  });
  it('exact Employee ID: a case variant and a prefix are not matched; a duplicate is ambiguous; all held and counted', () => {
    expect(f.report.unmatched).toEqual([]);            // zz001 (subject 2) has no pin, so it never reaches matching
    expect(f.report.ambiguous).toEqual(['DUP']);
    expect(f.report.releasedNoPin).toBe(1);
    expect(f.report.emptyBand).toBe(1);
    const g = buildCoreImport(rows({ pins: [...rows().pins, { cycle_id: 10, subject_id: 2, kind: 'pm', band: 'ME', stage: null, detail: null }] }), idMap);
    expect(g.report.unmatched).toEqual(['zz001']);
    expect(g.history.some((h) => h.employmentId === 'emp-1' && h.band === 'ME' && h.cycleLabel === '2026 Year-End' && h.kind === 'pm')).toBe(true);
    expect(g.history).toHaveLength(3);
  });
  it('refuses two cycles under one history label; a cycle with no half keeps its name', () => {
    expect(() => buildCoreImport(rows({ cycles: [...rows().cycles, cyc(13, 2026, 2)] }), idMap)).toThrow('share one history label');
    const g = buildCoreImport(rows({ cycles: [...rows().cycles.filter((c) => c.id !== 11), cyc(11, 2026, null)] }), idMap);
    expect(g.history.map((h) => h.cycleLabel)).toContain('Cycle 11');
  });
  it('2027 KPI lines: done settings only, live lines in PM_LINE_ORDER, CSF label only on a CSF line', () => {
    expect(f.kpiLines.map((l) => `${l.position}:${l.kpiName}`)).toEqual(['1:First', '2:Second', '3:Last']);
    expect(f.kpiLines[0]).toMatchObject({ employmentId: 'emp-1', weight: '60', midYearTarget: '50', yearEndTarget: '100', buKpiRef: 'onehr:pm_bu_kpis:3', csfLabel: 'CSF A', approvedAt: '2027-01-10' });
    expect(f.kpiLines[1].csfLabel).toBeNull();
    expect(f.report.kpiPeople).toBe(1);
  });
  it('the counts text carries no ID, name or band', () => {
    const t = reportCounts(f);
    for (const w of ['ZZ', 'DUP', 'emp-', 'ME', 'High']) expect(t).not.toContain(w);
  });
});

describe('slice F: the extract script on a synthetic SQLite copy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'onehr-core-extract-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  type Db = { exec(sql: string): void; close(): void };
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (p: string) => Db };

  it('refuses the live file name and needs an output or a dry run', () => {
    expect(() => parseArgs(['--onehr', '/x/leadership360.db', '--id-map', 'm.json', '--dry-run'])).toThrow(/copy/);
    expect(() => parseArgs(['--onehr', 'a.backup', '--id-map', 'm.json'])).toThrow(/--out/);
    expect(() => parseArgs(['--onehr', 'a.backup', '--id-map', 'm.json', '--bogus'])).toThrow(/Unknown/);
  });
  it('reads one query a table, read only, and builds the same file as the pure rules', () => {
    const dbPath = join(dir, 'synthetic.backup');
    const db = new DatabaseSync(dbPath);
    db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, employee_id TEXT, full_name TEXT);
      INSERT INTO users VALUES (1,'ZZ001','Synthetic One'),(2,'ZZ00','Synthetic Two');
      CREATE TABLE cycles (id INTEGER PRIMARY KEY, code TEXT, name TEXT, year INTEGER, half INTEGER);
      INSERT INTO cycles VALUES (10,'YE26','2026 Year-End',2026,2),(20,'EY27','2027 Early Year',2027,0);
      CREATE TABLE result_releases (cycle_id INTEGER, subject_id INTEGER, kind TEXT, released_at TEXT);
      INSERT INTO result_releases VALUES (10,1,'pm','2026-12-01'),(10,2,'pm','2026-12-01');
      CREATE TABLE result_pins (cycle_id INTEGER, subject_id INTEGER, kind TEXT, band TEXT, stage TEXT, detail TEXT);
      INSERT INTO result_pins VALUES (10,1,'pm','ME',NULL,NULL),(10,1,'talent','Star',NULL,NULL);
      CREATE TABLE pm_setting27 (cycle_id INTEGER, subject_id INTEGER, status TEXT, approved_at TEXT, plan_saved_at TEXT);
      INSERT INTO pm_setting27 VALUES (20,1,'plan_saved',NULL,'2027-01-09');
      CREATE TABLE pm_kpi_targets (id INTEGER PRIMARY KEY, cycle_id INTEGER, subject_id INTEGER, seq INTEGER, kpi_name TEXT, weightage REAL, method TEXT, target REAL);
      INSERT INTO pm_kpi_targets VALUES (1,20,1,1,'Synthetic KPI',100,'more',10);`);
    db.close();
    const mapPath = join(dir, 'map.json');
    writeFileSync(mapPath, JSON.stringify([{ employmentId: 'emp-1', employeeCode: 'ZZ001' }]));
    const out = join(dir, 'import.json');
    const { file, text } = runExtract(parseArgs(['--onehr', dbPath, '--id-map', mapPath, '--out', out]));
    expect(file.history).toEqual([expect.objectContaining({ employmentId: 'emp-1', band: 'ME', cycleLabel: '2026 Year-End', releasedToLeadersAt: null })]);
    expect(file.kpiLines).toEqual([expect.objectContaining({ kpiName: 'Synthetic KPI', unit: null, approvedAt: '2027-01-09', position: 1 })]);
    expect(file.report.releasedNoPin).toBe(1);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(file);
    expect(readFileSync(out, 'utf8')).not.toContain('Synthetic One');
    expect(text).not.toContain('ZZ');
  });
  it('a dry run writes nothing', () => {
    const dbPath = join(dir, 'empty.backup');
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE users (id INTEGER, employee_id TEXT); CREATE TABLE cycles (id INTEGER, code TEXT, name TEXT);');
    db.close();
    const mapPath = join(dir, 'map2.json');
    writeFileSync(mapPath, '[]');
    const r = runExtract(parseArgs(['--onehr', dbPath, '--id-map', mapPath, '--dry-run']));
    expect(r.file.history).toEqual([]);
    expect(r.text).toContain('history 2026: 0 rows');
  });
});

describe('slice F: OneHR times', () => {
  it('reads text with no zone as UTC on any machine, keeps a named zone, and refuses what it cannot read', () => {
    const zone = process.env.TZ;
    try {
      for (const tz of ['Asia/Kuala_Lumpur', 'UTC', 'America/New_York']) {
        process.env.TZ = tz;
        expect(onehrInstant('2026-12-20 01:00:00')!.toISOString(), tz).toBe('2026-12-20T01:00:00.000Z');
        expect(onehrInstant('2026-12-20T01:00:00.5')!.toISOString(), tz).toBe('2026-12-20T01:00:00.500Z');
        expect(onehrInstant('2026-12-20')!.toISOString(), tz).toBe('2026-12-20T00:00:00.000Z');
        expect(onehrInstant('2026-12-20T09:00:00+08:00')!.toISOString(), tz).toBe('2026-12-20T01:00:00.000Z');
        expect(onehrInstant('2026-12-20T01:00:00Z')!.toISOString(), tz).toBe('2026-12-20T01:00:00.000Z');
      }
    } finally {
      if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    }
    expect(onehrInstant(null)).toBeNull();
    expect(onehrInstant('')).toBeNull();
    expect(() => onehrInstant('soon')).toThrow();
  });
});
