/**
 * a4c7243d stage 3 — the Generate Entitlement results list's per-line figures, without a database.
 *
 *   · the per-employee rows carry every line the engine worked figures out for (passed or not), the reasons are
 *     unchanged, and the run history (which stores no figures) gets none;
 *   · the tier sentence, the copy in every locale, and the wiring that keeps the figures display-only (dry run
 *     only; nothing stored, staged or logged changes).
 * The engine's figures themselves (values, the balance they leave, the warnings) are proven against a real database in
 * test/a4c7243d-generate-columns-db.test.ts.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import type { LeaveGenerationLine, LeaveGenerationResult, LeaveYearGrantFigures } from '../core/leave-generation';
import { olderRunRows, rehearsalRows } from '../lib/leave-generation-people';
import { tierLabelParts } from '../lib/leave-generation-results';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');
const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
const leaveMessages = (loc: string) => JSON.parse(read(`messages/${loc}.json`)).admin.leave as Record<string, string>;

const fig = (over: Partial<LeaveYearGrantFigures> = {}): LeaveYearGrantFigures => ({
  entitlementTable: 'AL Executive',
  serviceYears: 3,
  tier: { fromYears: 2, toYears: 5 },
  annualEntitlement: 14,
  eligibleServiceDays: 365,
  earnedToDate: null,
  carryForwardDays: 5,
  carryForwardPercent: null,
  actualCarryForward: 0,
  maximumBalance: null,
  existingBalance: 0,
  calculatedEntitlement: 14,
  finalBalance: 14,
  warnings: [],
  ...over,
});
const line = (over: Partial<LeaveGenerationLine>): LeaveGenerationLine => ({
  employmentId: 'e1',
  employeeName: 'Aina',
  leaveTypeId: 'lt-a',
  leaveTypeName: 'Annual Leave',
  outcome: 'granted',
  days: 14,
  carry: 0,
  forfeit: 0,
  belowStatutoryFloor: false,
  earnedMethodNotAnnualLeave: false,
  earnedAccrual: null,
  ...over,
});

describe('a4c7243d stage 3 · the rows carry the figures, the reasons stay as they were', () => {
  const res: Pick<LeaveGenerationResult, 'employees' | 'lines' | 'decidedBy'> = {
    decidedBy: [],
    lines: [
      line({ leaveTypeId: 'lt-s', leaveTypeName: 'Study Leave', outcome: 'no_entitlement', days: 0, noEntitlementDetail: 'no_band', figures: fig({ tier: null, annualEntitlement: 0 }) }),
      line({ figures: fig() }),
      line({ leaveTypeId: 'lt-m', leaveTypeName: 'Maternity Leave', outcome: 'not_eligible', days: 0 }),
    ],
    employees: [{ employmentId: 'e1', name: 'Aina', employeeCode: null, position: null, status: 'granted', person: 'ready', days: 14, notIncluded: null }],
  };

  it('one row; every line with figures (passed or not) in leave-type order; reasons unchanged', () => {
    const [row] = rehearsalRows(res);
    expect(row.lines!.map((l) => [l.leaveTypeName, l.reason?.key ?? null])).toEqual([
      ['Annual Leave', null],
      ['Study Leave', 'generateReason_no_band'],
    ]);
    expect(row.lines![0].figures).toBe(res.lines[1].figures);
    // fed8129b: every leave type is a reason of the row, the one that decided it first.
    expect(row.why.map((w) => w.code)).toEqual(['added', 'no_band', 'not_eligible']);
  });

  it('the run history stores no figures, so its rows have none', () => {
    const rows = olderRunRows([{ employmentId: 'e1', name: 'Aina', employeeCode: null, lines: [{ leaveTypeId: 'lt-s', leaveTypeName: 'Study Leave', outcome: 'no_entitlement', earnedMethodNotAnnualLeave: false }] }]);
    expect(rows[0].lines).toBeUndefined();
  });

  it('the tier reads as HR says it: from included, to excluded, the last open-ended', () => {
    expect(tierLabelParts({ fromYears: 2, toYears: 5 })).toEqual({ key: 'generateFigureTierRange', values: { from: 2, to: 5 } });
    expect(tierLabelParts({ fromYears: 10, toYears: null })).toEqual({ key: 'generateFigureTierOpen', values: { from: 10 } });
  });
});

describe('a4c7243d stage 3 · the copy and the wiring', () => {
  const contracts: Record<string, string[]> = {
    generateFiguresAria: ['name'],
    generateFigureCol_table: [],
    generateFigureCol_service: [],
    generateFigureCol_tier: [],
    generateFigureCol_annual: [],
    generateFigureCol_serviceDays: [],
    generateFigureCol_earned: [],
    generateFigureCol_carryDays: [],
    generateFigureCol_actualCarry: [],
    generateFigureCol_maxBalance: [],
    generateFigureCol_existing: [],
    generateFigureCol_calculated: [],
    generateFigureCol_final: [],
    generateFigureCol_warning: [],
    generateFigureYears: ['count'],
    generateFigureTierRange: ['from', 'to'],
    generateFigureTierOpen: ['from'],
    generateFigureCarryPercent: ['percent', 'days'],
    generateFigureCarryPercentOnly: ['percent'],
    generateFigureNoLimit: [],
    generateFigureWarn_below_statutory_floor: [],
    generateFigureWarn_carry_forfeited: [],
    generateFigureWarn_max_balance_capped_carry: [],
    generateFigureWarn_max_balance_capped_grant: [],
    generateFigureWarn_prorated_first_year: [],
    generateFigureWarn_leave_benefit_date: [],
  };

  it('every key exists in every locale with its placeholders, and is translated', () => {
    const en = leaveMessages('en');
    for (const loc of LOCALES) {
      const m = leaveMessages(loc);
      for (const [key, params] of Object.entries(contracts)) {
        expect(m[key], `${loc}.${key}`).toBeTruthy();
        for (const p of params) expect(m[key], `${loc}.${key} {${p}}`).toContain(`{${p}`);
        if (loc !== 'en' && params.length === 0) expect(m[key], `${loc}.${key} translated`).not.toBe(en[key]);
      }
    }
  });

  it('the figures exist on a dry run only, and nothing stored reads them', () => {
    const leave = read('core/leave.ts');
    expect(leave).toContain('const figuresBase = dryRun');
    expect(leave).toContain('if (dryRun) pair.earnedToDate = earnedToDate;');
    const gen = read('core/leave-generation.ts');
    // The run item insert names its columns; `figures` is not one of them, nor in the event payload.
    const insert = gen.slice(gen.indexOf('tx.insert(leaveGenerationRunItem)'), gen.indexOf('await appendEvent(tx, {', gen.indexOf('tx.insert(leaveGenerationRunItem)')));
    expect(insert.length).toBeGreaterThan(100);
    expect(insert).not.toContain('figures');
    const payload = gen.slice(gen.indexOf("eventType: 'leave-generation.run'"), gen.indexOf('await logTx?.('));
    expect(payload.length).toBeGreaterThan(50);
    expect(payload).not.toContain('figures');
  });

  it('the list prints the engine values and recomputes none', () => {
    const ui = read('components/leave/generate-people.tsx');
    const table = ui.slice(ui.indexOf('function FigureTable'));
    expect(table.length).toBeGreaterThan(500);
    // No arithmetic on a figure in the screen: no sum, difference, product or division of `f.` values.
    expect(table).not.toMatch(/f\.\w+\s*[-+*/]\s*[\w(]/);
    expect(table).toContain('overflow-x-auto');
  });
});
