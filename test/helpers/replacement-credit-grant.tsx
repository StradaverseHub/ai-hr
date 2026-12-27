/**
 * 3f49a779 · HR's Add Replacement Credit, mounted for DOM tests: the rows alone (`mountGrantRows`), or the whole page's form
 * (`mountGrantPage`). Every server read is a mock with a fictional answer, so a test changes only the one it is about.
 *
 * `mountGrantPage` needs `vi.mock('next/navigation')` in the test file.
 */
import React, { useState } from 'react';
import { vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../messages/en.json';
import ms from '../../messages/ms.json';
import ta from '../../messages/ta.json';
import th from '../../messages/th.json';
import vietnamese from '../../messages/vi.json';
import zh from '../../messages/zh.json';
import { LeaveCreditGrantForm, type LeaveCreditGrantActions, type LeaveCreditGrantContextView, type LeaveCreditGrantEmployee } from '../../components/leave/leave-credit-grant-form';
import { LeaveCreditRequestTable, type LeaveCreditDayFacts, type LeaveCreditHrMode } from '../../components/leave/leave-credit-request-table';
import type { LeaveCreditClaimReviewAction } from '../../lib/leave-credit-claim-review';
import type { LeaveCreditDayFactsResult } from '../../lib/leave-credit-day-facts-result';
import type { AttendanceRecordsView, LeaveCreditGrantDayView } from '../../lib/leave-credit-grant';

export const CATALOGUES = { en, ms, ta, th, vi: vietnamese, zh };
export type Locale = keyof typeof CATALOGUES;
export const LOCALES = Object.keys(CATALOGUES) as Locale[];
export const TIERS = { extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0 };
export const TODAY = '2026-09-17';
/** A Sunday, a Saturday and a Wednesday before TODAY. */
export const REST_DATE = '2026-08-09';
export const OFF_DATE = '2026-08-08';
export const WORK_DATE = '2026-08-05';

export const EMPLOYEES: LeaveCreditGrantEmployee[] = [
  { id: 'emp-1', name: 'Fictional Worker', code: 'EMP-0001', company: 'Fictional Trading Sdn Bhd' },
  { id: 'emp-2', name: 'Another Worker', code: 'EMP-0002', company: 'Fictional Retail Sdn Bhd' },
];
export const CONTEXT: LeaveCreditGrantContextView = { tiers: TIERS, ordinaryDayAllowed: true, policyEnabled: true, firstSchedule: false, allowFirstSchedule: false, ownRecord: false };

/** One date's attendance, from its two clock times. */
export const dayFacts = (kind: LeaveCreditDayFacts['kind'], clockIn: string | null, clockOut: string | null, over: Partial<LeaveCreditDayFacts> = {}): LeaveCreditDayFacts => ({
  kind,
  actualClockIn: clockIn,
  actualClockOut: clockOut,
  attendanceRecordPresent: clockIn !== null || clockOut !== null,
  shiftStart: kind === 'workday' ? '09:00:00' : null,
  shiftEnd: kind === 'workday' ? '18:00:00' : null,
  measuredExtendedMinutes: 0,
  approvedOtPlan: null,
  overtimeMinutes: 0,
  alreadyCredited: false,
  ...over,
});
/** What the roster alone says about the same date: everything but its attendance. */
export const rosterDay = (facts: LeaveCreditDayFacts, over: Partial<LeaveCreditGrantDayView> = {}): LeaveCreditGrantDayView => ({
  kind: facts.kind,
  scheduleName: facts.scheduleName ?? null,
  shiftCode: facts.shiftCode ?? null,
  shiftName: facts.shiftName ?? null,
  shiftStart: facts.shiftStart,
  shiftEnd: facts.shiftEnd,
  approvedOtPlan: facts.approvedOtPlan,
  alreadyCredited: facts.alreadyCredited ?? false,
  ...over,
});
export const recordsOf = (over: Partial<AttendanceRecordsView> = {}): AttendanceRecordsView => ({
  employee: { name: EMPLOYEES[0].name, code: EMPLOYEES[0].code, companyName: EMPLOYEES[0].company },
  recordPresent: true,
  clockIn: '08:00:00',
  clockOut: '17:00:00',
  records: [
    { at: '08:00:00', direction: 'in', place: 'Fictional Site A', nextDay: false },
    { at: '17:00:00', direction: 'out', place: 'Fictional Site A', nextDay: false },
  ],
  kind: 'rest_day',
  shiftCode: null,
  shiftName: null,
  shiftStart: null,
  shiftEnd: null,
  approvedOtPlan: null,
  ...over,
});

/** Two facts, a working day and a rest day, by the weekday of the date. */
export const byWeekday = (date: string): LeaveCreditDayFacts => {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return weekday === 0 ? dayFacts('rest_day', '08:00:00', '17:00:00') : weekday === 6 ? dayFacts('off_day', '08:00:00', '17:00:00') : dayFacts('workday', '08:52:00', '22:15:00');
};

type Facts = LeaveCreditDayFactsResult<LeaveCreditDayFacts>;
type Reads = {
  facts?: LeaveCreditDayFacts | ((date: string) => Facts | Promise<Facts>);
  day?: (date: string) => LeaveCreditGrantDayView | Promise<LeaveCreditGrantDayView>;
  review?: LeaveCreditClaimReviewAction;
  records?: (date: string) => AttendanceRecordsView | Promise<AttendanceRecordsView>;
};
/** The four reads of a date, each its own mock. The day comes from the same facts unless a test says otherwise. */
export function reads({ facts = byWeekday, day, review, records }: Reads = {}) {
  const factsOf = typeof facts === 'function' ? facts : () => facts;
  return {
    dayFacts: vi.fn(async (date: string, _employmentId?: string) => factsOf(date)),
    day: vi.fn(async (date: string, _employmentId: string) => {
      if (day) return day(date);
      const found = typeof facts === 'function' ? byWeekday(date) : facts;
      return rosterDay(found);
    }),
    claimReview: vi.fn<LeaveCreditClaimReviewAction>(review ?? (async () => ({ basis: 'legacy' }))),
    records: vi.fn(async (date: string, _employmentId: string) => (records ? records(date) : recordsOf())),
  };
}

// ── The rows alone ────────────────────────────────────────────────────────────────────────────────────────────────────

export const HR_EMPLOYMENT_ID = 'emp-1';

function GrantRows({ read, reason: initial, ordinaryDayAllowed, over, onSave }: { read: ReturnType<typeof reads>; reason: string; ordinaryDayAllowed: boolean; over: Partial<LeaveCreditHrMode>; onSave: (form: FormData) => void }) {
  const [reason, setReason] = useState(initial);
  return (
    <LeaveCreditRequestTable
      replacementType={{ id: 'rl', name: 'Replacement Leave' }}
      submitAction={onSave}
      today={TODAY}
      dayFactsAction={read.dayFacts}
      claimReviewAction={read.claimReview}
      tiers={TIERS}
      ordinaryDayAllowed={ordinaryDayAllowed}
      hr={{
        employmentId: HR_EMPLOYMENT_ID,
        dayAction: read.day,
        recordsAction: read.records,
        employee: { name: EMPLOYEES[0].name, code: EMPLOYEES[0].code, companyName: EMPLOYEES[0].company },
        refusal: null,
        reason,
        onReason: setReason,
        saving: false,
        figures: [],
        refusals: 0,
        notice: null,
        onEntered: () => {},
        onCancel: () => {},
        ...over,
      }}
    />
  );
}

export function mountGrantRows(opts: Reads & { locale?: Locale; reason?: string; ordinaryDayAllowed?: boolean; hr?: Partial<LeaveCreditHrMode> } = {}) {
  const locale = opts.locale ?? 'en';
  const read = reads(opts);
  const onSave = vi.fn<(form: FormData) => void>();
  const view = render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]}>
      <GrantRows read={read} reason={opts.reason ?? 'Fictional weekend work'} ordinaryDayAllowed={opts.ordinaryDayAllowed ?? true} over={opts.hr ?? {}} onSave={onSave} />
    </NextIntlClientProvider>,
  );
  return { ...view, ...read, onSave, copy: CATALOGUES[locale].replacementRequest, page: CATALOGUES[locale].admin.leaveCredit.page };
}

// ── The page ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export function mountGrantPage(
  opts: Reads & {
    locale?: Locale;
    context?: LeaveCreditGrantContextView | null | ((employmentId: string) => Promise<LeaveCreditGrantContextView | null>);
    save?: LeaveCreditGrantActions['save'];
    employees?: LeaveCreditGrantEmployee[];
  } = {},
) {
  const locale = opts.locale ?? 'en';
  const read = reads(opts);
  const answer = opts.context === undefined ? CONTEXT : opts.context;
  const context = vi.fn(typeof answer === 'function' ? answer : async (_employmentId: string) => answer);
  const save = vi.fn<LeaveCreditGrantActions['save']>(opts.save ?? (async () => ({ navigate: '/admin/leave-config/leave-credit?granted=1' })));
  const view = render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]}>
      <LeaveCreditGrantForm employees={opts.employees ?? EMPLOYEES} today={TODAY} replacementType={{ id: 'rl', name: 'Replacement Leave' }} actions={{ save, context, ...read }} />
    </NextIntlClientProvider>,
  );
  return { ...view, ...read, context, save, copy: CATALOGUES[locale].replacementRequest, page: CATALOGUES[locale].admin.leaveCredit.page, add: CATALOGUES[locale].admin.leaveCredit.add };
}

// ── What a person does ────────────────────────────────────────────────────────────────────────────────────────────────

export const at = <T extends HTMLElement = HTMLElement>(testId: string, row = 0) => screen.getAllByTestId(testId)[row] as T;
export const dateInput = (row = 0) => at<HTMLInputElement>('leave-credit-date', row);
export const submitButton = () => at<HTMLButtonElement>('leave-credit-submit');
export const attendanceState = (row = 0) => at('leave-credit-attendance', row).getAttribute('data-state');
export const posted = (name: string) => [...document.querySelectorAll<HTMLInputElement>(`form [name="${name}"]`)].map((input) => input.value);

export async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    fireEvent.change(input, { target: { value } });
  });
}
export const enterDate = (date: string, row = 0) => type(dateInput(row), date);
export async function enterTimes(start: string, end: string, row = 0) {
  await type(at<HTMLInputElement>('leave-credit-claim-start', row), start);
  await type(at<HTMLInputElement>('leave-credit-claim-end', row), end);
}
export const enterReason = (text: string) => type(document.querySelector<HTMLTextAreaElement>('textarea[name="reason"]')!, text);

export async function openEmployees() {
  const trigger = at('leave-credit-employee-picker').querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
  await act(async () => {
    fireEvent.click(trigger);
  });
  return trigger;
}
/** Picks an employee and waits until the dates open for them. */
export async function pickEmployee(which = 0, waitForRows = true) {
  await openEmployees();
  const { code, name } = EMPLOYEES[which];
  // The combobox commits on mousedown (so it beats its own outside-click close), not on click.
  await act(async () => {
    fireEvent.mouseDown(screen.getByRole('option', { name: `${code} — ${name}` }));
  });
  if (waitForRows) await waitFor(() => { if (dateInput().disabled) throw new Error('rows still closed'); });
}
