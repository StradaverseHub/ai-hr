/**
 * 9e2b2778 (revision 2) — the rules the per-employee results are read by (lib/leave-generation-results.ts),
 * their words in every locale, and the wiring that keeps them the service's rules rather than the screen's.
 * No database: the same rules against a real database are in test/9e2b2778-generate-results.test.ts.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import type { LeaveYearGrantOutcome } from '../core/leave';
import type { LeaveGenerationLine, LeaveGenerationResult } from '../core/leave-generation';
import { GENERATION_WHY_SENTENCES, leftOutWhy, olderRunRows, rehearsalRows, whySentence } from '../lib/leave-generation-people';
import { GENERATION_FIX_LINKS, NOT_INCLUDED_REASONS, generationLinePasses, generationLineReason, notIncludedReason } from '../lib/leave-generation-results';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');
const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
const leaveMessages = (loc: string) => JSON.parse(read(`messages/${loc}.json`)).admin.leave as Record<string, string>;
/** fed8129b: an employee's own row says why in the sentences of `admin.leaveGenerate.why`. */
const whyMessages = (loc: string) => JSON.parse(read(`messages/${loc}.json`)).admin.leaveGenerate.why as Record<string, string>;

const OUTCOMES: LeaveYearGrantOutcome[] = [
  'granted',
  'unconfigured_method',
  'already_open',
  'frozen',
  'earned_method',
  'no_entitlement',
  'pack_blocked',
  'not_eligible',
  // b3a88b4c — Replacement Leave that follows Replacement Credit.
  'follows_replacement_credit',
  // ea12f4c1 — a No Balance leave type.
  'no_balance',
];

const line = (over: Partial<LeaveGenerationLine>): LeaveGenerationLine => ({
  employmentId: 'e1',
  employeeName: 'Employee 1',
  leaveTypeId: 'lt-a',
  leaveTypeName: 'Annual Leave',
  outcome: 'granted',
  days: 12,
  carry: 0,
  forfeit: 0,
  belowStatutoryFloor: false,
  earnedMethodNotAnnualLeave: false,
  earnedAccrual: null,
  ...over,
});

describe('9e2b2778 r2 · which lines pass, and what a line that does not pass says', () => {
  it('passes exactly: granted, already granted, or reached by the earned accrual', () => {
    const passing = OUTCOMES.filter((outcome) => generationLinePasses(line({ outcome })));
    expect(passing).toEqual(['granted', 'already_open']);
    expect(generationLinePasses(line({ outcome: 'earned_method', earnedAccrual: 'topped_up' }))).toBe(true);
    expect(generationLinePasses(line({ outcome: 'earned_method', earnedAccrual: 'up_to_date' }))).toBe(true);
    expect(generationLinePasses(line({ outcome: 'earned_method' }))).toBe(false);
  });

  it('the service counts Passed with the SAME predicate the screen explains lines by', () => {
    const core = read('core/leave-generation.ts');
    expect(core).toMatch(/import \{[^}]*\bgenerationLinePasses\b[^}]*\} from '\.\.\/lib\/leave-generation-results'/);
    expect(core).toContain('const passed = new Set(lines.filter(generationLinePasses).map((l) => l.employmentId));');
  });

  it('every engine verdict has a reason, and every reason key and fix link exists', () => {
    const reasons = [
      ...OUTCOMES.map((outcome) => generationLineReason(line({ outcome }))),
      generationLineReason(line({ outcome: 'no_entitlement', noEntitlementDetail: 'no_band' })),
      generationLineReason(line({ outcome: 'no_entitlement', noEntitlementDetail: 'prorated_to_zero' })),
      generationLineReason(line({ outcome: 'earned_method', earnedMethodNotAnnualLeave: true })),
      generationLineReason(line({ outcome: 'earned_method', joinedAfterMonth: '2026-10-05' })),
    ];
    // granted and already_open explain nothing; every other line says something.
    expect(reasons.slice(0, OUTCOMES.length).map((r) => r === null)).toEqual(OUTCOMES.map((o) => o === 'granted' || o === 'already_open'));
    const keys = reasons.filter((r) => r !== null).map((r) => r!.key);
    expect(keys).toEqual([
      'generateOutcome_unconfigured_method',
      'generateOutcome_frozen',
      'generateOutcome_earned_method',
      'generateOutcome_no_entitlement',
      'generateOutcome_pack_blocked',
      'generateOutcome_not_eligible',
      'generateOutcome_follows_replacement_credit',
      'generateOutcome_no_balance',
      'generateReason_no_band',
      'generateReason_prorated_to_zero',
      'generateOutcomeEarnedMethodNotAnnualLeave',
      'generateReason_joined_after_month',
    ]);
    for (const loc of LOCALES) {
      const m = leaveMessages(loc);
      for (const k of keys) expect(typeof m[k] === 'string' && m[k].length > 0, `${loc} admin.leave.${k}`).toBe(true);
    }
    // The fix links point at real admin pages.
    for (const href of Object.values(GENERATION_FIX_LINKS)) {
      expect(() => read(`app${href}/page.tsx`), href).not.toThrow();
    }
  });

  it('a no-entitlement line says WHICH no-entitlement: no band (fix the table) or prorated to zero', () => {
    expect(generationLineReason(line({ outcome: 'no_entitlement', noEntitlementDetail: 'no_band' }))).toEqual({
      key: 'generateReason_no_band',
      fix: 'entitlementTables',
    });
    expect(generationLineReason(line({ outcome: 'no_entitlement', noEntitlementDetail: 'prorated_to_zero' }))).toEqual({
      key: 'generateReason_prorated_to_zero',
      fix: null,
    });
    // A logged line (history) has no detail and keeps the general sentence.
    expect(generationLineReason(line({ outcome: 'no_entitlement' }))!.key).toBe('generateOutcome_no_entitlement');
  });

  it('the engine sets the detail on the no_entitlement branch from its own two figures, and a run keeps the reason as the outcome of the line', () => {
    const leave = read('core/leave.ts');
    expect(leave).toContain("noEntitlementDetail: fullYearDays <= 0 ? 'no_band' : 'prorated_to_zero',");
    // The run item insert names its columns; the detail is not one of them (fed8129b: `storedOutcome` says what is kept of it).
    const core = read('core/leave-generation.ts');
    const insert = core.slice(core.indexOf('tx.insert(leaveGenerationRunItem)'), core.indexOf('// ⚠️ THE CRITERIA GO IN THE TABLE'));
    expect(insert.length).toBeGreaterThan(100);
    expect(insert).not.toContain('noEntitlementDetail');
    expect(insert).toContain('outcome: storedOutcome(r),');
  });
});

describe('9e2b2778 r2 · why a chosen employee was not included', () => {
  const p = (selected: boolean, engineVisitedAnyType = true, asOfLate = '2025-12-31') => ({ year: 2025, asOfLate, selected, engineVisitedAnyType });
  it('follows the selection’s own two dates for someone picked but not selected', () => {
    expect(notIncludedReason({ hiredOn: '2026-03-01', terminatedOn: null }, p(false))).toBe('joined_after_year');
    expect(notIncludedReason({ hiredOn: '2020-01-01', terminatedOn: '2024-06-30' }, p(false))).toBe('left_before_year');
    // Current year: the late edge is today, so a joiner later this year is "not started yet".
    expect(notIncludedReason({ hiredOn: '2025-12-20', terminatedOn: null }, p(false, true, '2025-12-18'))).toBe('not_started_yet');
    // Joined after 1 January and left before the late edge: the gap planLeaveGeneration documents.
    expect(notIncludedReason({ hiredOn: '2025-03-01', terminatedOn: '2025-06-30' }, p(false))).toBe('joined_and_left_in_year');
    expect(notIncludedReason({ hiredOn: '2020-01-01', terminatedOn: null }, p(false))).toBe('not_reached');
  });
  it('someone selected with no engine line: no leave type when the engine visited none', () => {
    expect(notIncludedReason({ hiredOn: '2020-01-01', terminatedOn: null }, p(true, false))).toBe('no_leave_type');
    expect(notIncludedReason({ hiredOn: '2020-01-01', terminatedOn: null }, p(true, true))).toBe('not_reached');
  });
  it('every not-included reason has words in every locale, with its placeholders', () => {
    // fed8129b — UPDATED ON PURPOSE: the sentences moved to admin.leaveGenerate.why, which every reason of an employee's row uses.
    const placeholders = {
      joined_after_year: ['date', 'year'],
      left_before_year: ['date', 'year'],
      not_started_yet: ['date'],
      joined_and_left_in_year: ['from', 'to', 'year'],
      no_leave_type: ['year'],
      not_reached: [],
      correctedUnknown: [],
    };
    const said = NOT_INCLUDED_REASONS.map((reason) => whySentence(leftOutWhy(reason, { employmentId: 'e1', hiredOn: '2020-01-01', terminatedOn: null }), false).key);
    expect(said.sort()).toEqual(Object.keys(placeholders).sort());
    for (const loc of LOCALES) {
      const m = whyMessages(loc);
      expect(Object.keys(m).sort(), loc).toEqual(Object.keys(GENERATION_WHY_SENTENCES).sort());
      for (const [reason, phs] of Object.entries(placeholders)) {
        const v = m[reason];
        expect(typeof v === 'string' && v.length > 0, `${loc} why.${reason}`).toBe(true);
        for (const ph of phs) expect(v.includes(`{${ph}}`), `${loc} why.${reason} {${ph}}`).toBe(true);
      }
    }
  });
});

describe('9e2b2778 r2 · the per-employee rows', () => {
  const res: Pick<LeaveGenerationResult, 'employees' | 'lines' | 'decidedBy'> = {
    decidedBy: [],
    lines: [
      line({ employmentId: 'e1', employeeName: 'Aina', leaveTypeId: 'lt-m', leaveTypeName: 'Maternity Leave', outcome: 'not_eligible', days: 0 }),
      line({ employmentId: 'e1', employeeName: 'Aina', leaveTypeId: 'lt-a', leaveTypeName: 'Annual Leave', outcome: 'granted', days: 12 }),
      line({ employmentId: 'e2', employeeName: 'Bala', leaveTypeId: 'lt-a', leaveTypeName: 'Annual Leave', outcome: 'no_entitlement', days: 0, noEntitlementDetail: 'prorated_to_zero' }),
      line({ employmentId: 'e2', employeeName: 'Bala', leaveTypeId: 'lt-s', leaveTypeName: 'Study Leave', outcome: 'no_entitlement', days: 0, noEntitlementDetail: 'no_band' }),
    ],
    employees: [
      { employmentId: 'e1', name: 'Aina', employeeCode: 'EMP-1', position: 'Technician', status: 'granted', person: 'ready', days: 12, notIncluded: null },
      { employmentId: 'e2', name: 'Bala', employeeCode: null, position: null, status: 'not_granted', person: 'not_eligible', days: 0, notIncluded: null },
      { employmentId: 'e3', name: 'Chen', employeeCode: null, position: null, status: 'not_included', person: 'not_eligible', days: 0, notIncluded: { reason: 'joined_after_year', hiredOn: '2026-02-01', terminatedOn: null } },
    ],
  };

  it('an employee passing on one type and not eligible on another is ONE row, with the reason that decided it first', () => {
    const rows = rehearsalRows(res);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ employmentId: 'e1', position: 'Technician', status: 'ready', days: 12 });
    expect(rows[0].why.map((w) => [w.leaveTypeName, w.code, w.days])).toEqual([['Annual Leave', 'added', 12], ['Maternity Leave', 'not_eligible', undefined]]);
    // What HR can act on first: a missing table before a joiner who came too late.
    expect(rows[1].why.map((w) => [w.leaveTypeName, w.code])).toEqual([['Study Leave', 'no_band'], ['Annual Leave', 'prorated_to_zero']]);
    expect(rows[1]).toMatchObject({ status: 'not_eligible', days: null });
    expect(rows[2]).toMatchObject({ status: 'not_eligible', days: null, why: [{ leaveTypeId: null, code: 'joined_after_year', hiredOn: '2026-02-01' }] });
  });

  it('a run that kept only its lines reads the stored outcomes, as logged', () => {
    const rows = olderRunRows([
      {
        employmentId: 'e2',
        name: 'Bala',
        employeeCode: null,
        lines: [
          { leaveTypeId: 'lt-s', leaveTypeName: 'Study Leave', outcome: 'no_entitlement', earnedMethodNotAnnualLeave: false },
          { leaveTypeId: 'lt-m', leaveTypeName: 'Maternity Leave', outcome: 'not_eligible', earnedMethodNotAnnualLeave: false },
          // r299: the server's flag on a stored earned_method line must not read "accrues through the year".
          { leaveTypeId: 'lt-c', leaveTypeName: 'Compassionate Leave', outcome: 'earned_method', earnedMethodNotAnnualLeave: true },
          { leaveTypeId: 'lt-a', leaveTypeName: 'Annual Leave', outcome: 'earned_method', earnedMethodNotAnnualLeave: false },
        ],
      },
    ]);
    expect(rows).toEqual([
      {
        employmentId: 'e2',
        name: 'Bala',
        employeeCode: null,
        // The log holds no position (ae9af453).
        position: null,
        // A leave type with no earning method is HR's to put right.
        status: 'needs_review',
        days: null,
        why: [
          { leaveTypeId: 'lt-c', leaveTypeName: 'Compassionate Leave', code: 'unconfigured_method' },
          { leaveTypeId: 'lt-s', leaveTypeName: 'Study Leave', code: 'no_entitlement' },
          { leaveTypeId: 'lt-a', leaveTypeName: 'Annual Leave', code: 'earned_method' },
          { leaveTypeId: 'lt-m', leaveTypeName: 'Maternity Leave', code: 'not_eligible' },
        ],
      },
    ]);
    expect(rows[0].why.map((w) => whySentence(w, true)).map((x) => [x.key, x.fix])).toEqual([
      ['unconfigured_method', 'leaveTypes'], ['no_band', 'entitlementTables'], ['earned_method', null], ['not_eligible', 'leaveTypes'],
    ]);
  });
});

describe('9e2b2778 r2 · the copy and the wiring', () => {
  it('every new key exists in every locale with its placeholders, and is translated', () => {
    // ae9af453 (owner-approved plan) — UPDATED ON PURPOSE: the picker's words are the shared picker's, the filter chips became
    // cards and the run line a table; their words are in admin.leaveGenerate (test/ae9af453-generate-screen.test.ts).
    // fed8129b — the filter, the statuses and the reasons of an employee's row are admin.leaveGenerate's too.
    const contracts: Record<string, string[]> = {
      generateClearPicked: [],
      generateValidationNotIncluded: [],
      generateResultsTitle: [],
      generateResultFix: [],
      generateRunsViewResults: [],
      generateRunsResultsTitle: [],
      generateRunsResultsLogged: [],
      generateRunsResultsNone: [],
      generateRunsResultsNotIncluded: ['count'],
      generateRunsResultsTruncated: [],
      generateRunsResultsNotFound: [],
    };
    const en = leaveMessages('en');
    for (const loc of LOCALES) {
      const m = leaveMessages(loc);
      for (const [key, phs] of Object.entries(contracts)) {
        const v = m[key];
        expect(typeof v === 'string' && v.length > 0, `${loc} admin.leave.${key}`).toBe(true);
        for (const ph of phs) expect(v.includes(`{${ph}`), `${loc} admin.leave.${key} {${ph}}`).toBe(true);
        if (loc !== 'en') {
          expect(v === en[key] && /[a-z]{4}/i.test(v), `${loc} admin.leave.${key} is still English`).toBe(false);
        }
      }
    }
  });

  it('the page reads a run’s results only behind its own admin guard, through the pack service', () => {
    // ae9af453 — UPDATED ON PURPOSE: the page reads a page of runs, and a run's results are read by an action when they are
    // opened. Both guard first; the service refuses anybody else itself (test/ae9af453-generate-records.test.ts).
    // fed8129b revision 2 — UPDATED ON PURPOSE: the list is a page of its own, and Generate Entitlement reads the run that has just
    // ended by its id, with the same reader as a run that is still going.
    for (const [rel, imported, call] of [
      ['app/admin/leave-config/generate/page.tsx', "import { readLeaveGenerationRuns, usesMonthlyAccrual } from '@/packs/leave/service';", 'readLeaveGenerationRuns(s, endedId ? [endedId] : [])'],
      ['app/admin/leave-config/generate/history/page.tsx', "import { GENERATION_RUNS_PAGE, listLeaveGenerationRunsPage } from '@/packs/leave/service';", 'listLeaveGenerationRunsPage(s, at, narrowed)'],
    ]) {
      const page = read(rel);
      expect(page, rel).toContain(imported);
      const guard = page.indexOf('const s = await requireAdmin();');
      expect(guard, rel).toBeGreaterThan(0);
      expect(page.indexOf(call), rel).toBeGreaterThan(guard);
      expect(page, rel).not.toContain("'use client'");
    }
    const actions = read('app/admin/leave/generate/actions.ts');
    for (const [name, call] of [
      ['readGenerationRunAction', 'leaveGenerationRunResults(s,'],
      ['readGenerationRunEmployeesAction', 'leaveGenerationRunEmployees(s,'],
      ['previewLeaveGenerationPageAction', 'leaveGenerationPreviewPage(s,'],
    ]) {
      const action = actions.slice(actions.indexOf(`export async function ${name}`));
      expect(action.indexOf('const s = await requireAdmin();'), name).toBeGreaterThan(0);
      expect(action.indexOf(call), name).toBeGreaterThan(action.indexOf('const s = await requireAdmin();'));
    }
  });

  it('the history read is one bounded statement per run view, tenant-filtered, with no loop of queries', () => {
    const core = read('core/leave-generation.ts');
    const fn = core.slice(core.indexOf('export async function leaveGenerationRunResults'), core.indexOf('function notGrantedInOrder('));
    expect(fn.length).toBeGreaterThan(200);
    expect(fn.match(/await tx/g)).toHaveLength(2); // the run row, then the items
    expect(fn).toContain('eq(leaveGenerationRunItem.tenantId, ctx.tenantId)');
    expect(fn).toContain('.limit(limit + 1)');
    expect(fn).not.toMatch(/for \([^)]*\)\s*\{[^}]*await/);
  });
});
