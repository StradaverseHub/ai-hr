/**
 * 9e2b2778 (revision 2) — the rules the per-employee results are read by (lib/leave-generation-results.ts),
 * their words in every locale, and the wiring that keeps them the service's rules rather than the screen's.
 * No database: the same rules against a real database are in test/9e2b2778-generate-results.test.ts.
 *
 * UPDATED FOR 470dbc9d revision 2, on purpose: the preview step is withdrawn at the reporter's request, and with it went the rows
 * built from a rehearsal and its own sentences (admin.leave.generateOutcome_*, generateReason_*). A run's stored lines are what is left
 * to explain, in the sentences of admin.leaveGenerate.why; the verdicts, the predicate and the wiring are pinned as before.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import type { LeaveYearGrantOutcome } from '../core/leave';
import type { LeaveGenerationLine } from '../core/leave-generation';
import { GENERATION_WHY_SENTENCES, leftOutWhy, olderRunRows, orderWhy, whySentence } from '../lib/leave-generation-people';
import { GENERATION_FIX_LINKS, NOT_INCLUDED_REASONS, generationLinePasses, generationLineVerdict, generationResultVerdict, notIncludedReason } from '../lib/leave-generation-results';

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

  it('every engine verdict has a sentence in every locale, and every fix link opens a page', () => {
    const verdicts = [
      ...OUTCOMES.map((outcome) => line({ outcome })),
      line({ outcome: 'no_entitlement', noEntitlementDetail: 'no_band' }),
      line({ outcome: 'no_entitlement', noEntitlementDetail: 'prorated_to_zero' }),
      line({ outcome: 'earned_method', earnedMethodNotAnnualLeave: true }),
    ].map(generationLineVerdict);
    const keys = verdicts.map((code) => whySentence({ leaveTypeId: 'lt-a', leaveTypeName: 'Annual Leave', code }).key);
    expect(keys).toEqual([
      'added', 'unconfigured_method', 'upToDate', 'frozen', 'earned_method', 'no_band', 'pack_blocked', 'not_eligible',
      'follows_replacement_credit', 'no_balance', 'no_band', 'prorated_to_zero', 'unconfigured_method',
    ]);
    for (const loc of LOCALES) {
      const m = whyMessages(loc);
      for (const k of keys) expect(typeof m[k] === 'string' && m[k].length > 0, `${loc} admin.leaveGenerate.why.${k}`).toBe(true);
    }
    // The fix links point at real admin pages.
    for (const href of Object.values(GENERATION_FIX_LINKS)) {
      expect(() => read(`app${href}/page.tsx`), href).not.toThrow();
    }
  });

  it('a no-entitlement line says WHICH no-entitlement: the table (HR can correct it) or prorated to zero (a rule)', () => {
    const why = (code: string) => whySentence({ leaveTypeId: 'lt-a', leaveTypeName: 'Annual Leave', code });
    expect(why('no_band')).toMatchObject({ key: 'no_band', fix: 'entitlementTables' });
    expect(why('prorated_to_zero')).toMatchObject({ key: 'prorated_to_zero', fix: null });
    // A line logged before the detail was kept says the general sentence.
    expect(why('no_entitlement')).toEqual(why('no_band'));
    // 470dbc9d: the engine says which part of the table it was, and the counts read that; the four statuses do not.
    const none = line({ outcome: 'no_entitlement', noEntitlementDetail: 'no_band', noEntitlementReason: { kind: 'no_table', on: '2026-01-01' } });
    expect([generationLineVerdict(none), generationResultVerdict(none)]).toEqual(['no_band', 'no_table']);
    expect(generationResultVerdict(line({ outcome: 'no_entitlement', noEntitlementDetail: 'prorated_to_zero' }))).toBe('prorated_to_zero');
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
    // 470dbc9d: what stands behind a table that gave nothing is kept beside it, in a column of its own.
    expect(leave).toContain('noEntitlementReason: noEntitlementReason(');
    expect(insert).toContain('reasonDetail');
  });
});

describe('9e2b2778 r2 · why a chosen employee was not included', () => {
  const p = (selected: boolean, engineVisitedAnyType = true, asOfLate = '2025-12-31') => ({ year: 2025, asOfLate, selected, engineVisitedAnyType });
  it('follows the selection’s own two dates for someone picked but not selected', () => {
    expect(notIncludedReason({ hiredOn: '2026-03-01', terminatedOn: null }, p(false))).toBe('joined_after_year');
    expect(notIncludedReason({ hiredOn: '2020-01-01', terminatedOn: '2024-06-30' }, p(false))).toBe('left_before_year');
    // Current year: the late edge is today, so a joiner later this year is "not started yet".
    expect(notIncludedReason({ hiredOn: '2025-12-20', terminatedOn: null }, p(false, true, '2025-12-18'))).toBe('not_started_yet');
    // Joined after 1 January and left before the late edge. Since ea0042b0 a run by name selects them, so a run made before has this.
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
    const said = NOT_INCLUDED_REASONS.map((reason) => whySentence(leftOutWhy(reason, { employmentId: 'e1', hiredOn: '2020-01-01', terminatedOn: null })).key);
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
  it('the reason that decided the status comes first, then what HR can act on, then by name', () => {
    const why = (leaveTypeName: string, code: string) => ({ leaveTypeId: leaveTypeName, leaveTypeName, code });
    // Given on one leave type and not eligible on another: one row, with what they were given first.
    expect(orderWhy('ready', [why('Maternity Leave', 'not_eligible'), why('Annual Leave', 'added')]).map((w) => w.code)).toEqual(['added', 'not_eligible']);
    // A missing table before a joiner who came too late.
    expect(orderWhy('not_eligible', [why('Annual Leave', 'prorated_to_zero'), why('Study Leave', 'no_table')]).map((w) => w.code)).toEqual(['no_table', 'prorated_to_zero']);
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
    expect(rows[0].why.map((w) => whySentence(w)).map((x) => [x.key, x.fix])).toEqual([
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
      ['app/admin/leave-config/generate/page.tsx', "import { leaveGenerationRunAgain, readLeaveGenerationRuns, usesMonthlyAccrual } from '@/packs/leave/service';", 'readLeaveGenerationRuns(s, endedId ? [endedId] : [])'],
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
      // 470dbc9d — UPDATED ON PURPOSE: the two reads of the preview step became one of who is selected and one of whom a run failed for.
      ['readGenerationRunFailedAction', 'leaveGenerationRunFailed(s,'],
      ['readGenerationSelectionAction', 'leaveGenerationSelectionPage(s,'],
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
