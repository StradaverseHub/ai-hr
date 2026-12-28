/**
 * Board 790f6fbc: Generate Entitlement Until Month, drawn by a real engine (jsdom computes no layout), at 1440 and 375 wide in
 * six languages:
 *   · choosing leave types, a year and a month moves nothing on step 1, also in the longest language;
 *   · the table at the top of an employee's details stays in its frame, keeps the leave type in view, and is whole on a desktop;
 *   · the pictures the plan was approved with, as they are drawn now.
 * What the field posts is test/790f6fbc-until-month.dom.test.tsx; the real page, a tablet too, is
 * test/790f6fbc-until-month-rendered.test.ts. One mount for each case: Firefox runs this suite one file at a time.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/leave-config/generate',
  useSearchParams: () => new URLSearchParams(),
}));

import '../app/globals.css';
import '../app/atelier.css';
import '../app/action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { ActionFeedbackProvider } from '../components/action-feedback';
import { GenerateForm } from '../components/leave/generate-form';
import { GenerateRecords } from '../components/leave/generate-records';
import type { LeaveGenerationLine } from '../core/leave-generation';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import type { LeaveGenerationRunRecord } from '../packs/leave/service';
import { TODAY, answerOf, criteriaSections, line, person, stubServer } from './helpers/generate-form-data';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [375, 1440] as const;
type Width = (typeof WIDTHS)[number];
const CASES = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));

/** The approved picture: Aina has 10.67 of 12.00 days, Nur joined on 5 October. */
const summaryOf = (over: Partial<NonNullable<LeaveGenerationLine['summary']>>): NonNullable<LeaveGenerationLine['summary']> =>
  ({ earningMethod: 'earned_monthly', untilMonth: 9, earnedToDate: null, existing: null, additional: 0, working: null, ...over });
const lines = [
  line({ outcome: 'earned_method', days: 0, earnedAccrual: 'topped_up', summary: summaryOf({ earnedToDate: 12, existing: 10.67, additional: 1.33,
    working: { method: 'earned_monthly', firstYearAtOnce: false, annualDays: 16, totalPeriods: 12, periods: 9, beforeLimits: 12 } }) }),
  line({ leaveTypeId: 'lt-medical', leaveTypeName: 'Medical Leave', outcome: 'already_open', days: 0, summary: summaryOf({ earningMethod: 'grant_on_hire_prorated', untilMonth: null, earnedToDate: 14, existing: 14 }) }),
  line({ employmentId: 'e-2', outcome: 'earned_method', earnedAccrual: 'up_to_date', days: 0, summary: summaryOf({ earnedToDate: 12, existing: 12 }) }),
  line({ employmentId: 'e-3', outcome: 'earned_method', days: 0, joinedAfterMonth: '2026-10-05', summary: summaryOf({}) }),
];
const rehearsal = answerOf([
  person(1, 'granted', { name: 'Aina Rahman', employeeCode: 'CHCE0067', days: 1.33 }), person(2, 'already_granted', { name: 'Daniel Wong', employeeCode: 'CHCE0071' }), person(3, 'not_granted', { name: 'Nur Ainaa', employeeCode: 'CHCE0080' }),
], {
  lines, untilMonth: 9,
  accrual: { annualLeaveLines: 3, notAnnualLeaveLines: 0, skippedFutureYear: false, heldBackNextYearStarted: 0, forfeits: 0, asOf: '2026-09-30', posted: 1, upToDate: 1, days: 1.33,
    byLeaveType: [{ leaveTypeId: 'lt-annual', leaveTypeName: 'Annual Leave', posted: 1, upToDate: 1, days: 1.33 }], error: null, month: { untilMonth: 9, asOf: '2026-09-30', leaveTypeIds: ['lt-annual'] } },
});
const record = (id: string, over: Partial<LeaveGenerationRunRecord>): LeaveGenerationRunRecord => ({
  id, createdAt: '2026-10-20T02:32:00.000Z', runBy: 'Farid Osman', leaveYear: 2026, untilMonth: 9, leaveTypes: ['Annual Leave', 'Medical Leave'], targetMode: 'criteria',
  employeesSelected: 3, employeesPassed: 2, employeesFailed: 1, employeesNotIncluded: 0, granted: 0, forfeits: 0, ...over,
});

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

async function mount(locale: Locale, width: Width) {
  await page.viewport(width, 1000);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  const server = stubServer(rehearsal);
  await act(async () => {
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
        <ActionFeedbackProvider><main style={{ boxSizing: 'border-box', width, padding: width === 375 ? '0 16px' : '0 32px' }}>
          <GenerateForm action={server.action} previewAction={server.preview} searchEmployees={server.search} readPasted={server.readPasted}
            years={[2025, 2026, 2027]} defaultYear={2026} today={TODAY} criteriaSections={criteriaSections}
            leaveTypes={[{ value: 'lt-annual', label: 'Annual Leave', usesMonthlyAccrual: true }, { value: 'lt-medical', label: 'Medical Leave', usesMonthlyAccrual: false }]} />
          <GenerateRecords rows={[record('7f4a1c2e-0000-4000-8000-000000000001', {}), record('3b9d22e1-0000-4000-8000-000000000002', { createdAt: '2026-01-02T01:10:00.000Z', untilMonth: null, leaveTypes: null, employeesSelected: 41, employeesPassed: 41, employeesFailed: 0 })]}
            size={10} from={1} total={{ count: 2, capped: false }} previousHref={null} nextHref={null} readRun={async () => ({ ok: true, value: null })} />
        </main></ActionFeedbackProvider>
      </NextIntlClientProvider>,
    );
  });
  await answered();
}
const form = () => screen.getByTestId('generate-form');
const answered = () => waitFor(() => expect(form().getAttribute('aria-busy')).toBe('false'), { timeout: 8000 });
const select = (name: string) => form().querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
const choose = async (name: string, value: string) => { await act(async () => { fireEvent.change(select(name), { target: { value } }); }); };
const open = async (step: string) => { await answered(); await act(async () => { form().querySelector<HTMLButtonElement>(`[data-step="${step}"] button`)!.click(); }); await answered(); };
const toggleType = async (locale: Locale, name: string) => {
  const trigger = within(form()).getByRole('button', { name: RAW[locale].admin.leaveGenerate.types.label });
  await act(async () => { trigger.click(); });
  await act(async () => { screen.getByRole('checkbox', { name }).click(); });
  await act(async () => { trigger.click(); });
};
const details = async (employmentId: string) => {
  const row = form().querySelector<HTMLElement>(`tr[data-employee="${employmentId}"]`)!;
  await act(async () => { within(row).getAllByRole('button').at(-1)!.click(); });
  return within(form().querySelector<HTMLElement>(`tr[data-details="${employmentId}"]`)!).getByTestId('generate-summary-table');
};
/** Everything on step 1 that is not a tag of a chosen leave type, from the form's own corner. The count of leave types is by its
 * row: its own words change with the number, and take one line or two. */
const places = () => {
  const from = form().getBoundingClientRect();
  return [...form().querySelectorAll<HTMLElement>('select, button, h2, h3, dt, dd, [role="status"], [data-testid="generate-until-month"]')]
    .map((el) => (el.matches('span[role="status"]') ? el.parentElement! : el))
    .filter((el) => el.getClientRects().length > 0 && !el.closest('li'))
    .map((el) => { const r = el.getBoundingClientRect(); return { el, at: [r.left - from.left, r.top - from.top, r.height] }; });
};

describe('the month field and the six columns', () => {
  it.each(CASES)('%s at %i px: step 1 holds still, and the table is in its frame with the leave type in view', async (locale, width) => {
    await mount(locale, width);
    // Step 1: a year, a month, and leave types with and without Monthly Accrual.
    const before = places();
    expect(before.length).toBeGreaterThan(10);
    const check = (what: string) => {
      for (const { el, at } of before.filter((b) => b.el.isConnected)) {
        const from = form().getBoundingClientRect(), r = el.getBoundingClientRect();
        [r.left - from.left, r.top - from.top, r.height].forEach((v, i) => expect(Math.abs(v - at[i]), `${what}: ${el.tagName} ${(el.textContent ?? '').slice(0, 30)}`).toBeLessThanOrEqual(0.5));
      }
    };
    await choose('untilMonth', '9'); check('September');
    await choose('year', '2025'); check('last year');
    await choose('year', '2027'); check('next year');
    await choose('year', '2026'); check('this year');
    await toggleType(locale, 'Medical Leave'); check('a leave type that does not use the month');
    expect(getComputedStyle(screen.getByTestId('generate-until-month')).visibility).toBe('hidden');
    await toggleType(locale, 'Annual Leave'); check('and one that does');
    expect(getComputedStyle(screen.getByTestId('generate-until-month')).visibility).toBe('visible');
    const field = screen.getByTestId('generate-until-month').getBoundingClientRect();
    expect([field.left >= 0, field.right <= width]).toEqual([true, true]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);

    // Step 3: the table at the top of an employee's details, whole on a desktop.
    await open('validate');
    const table = await details('e-1');
    const frame = table.parentElement!;
    const type = table.querySelector<HTMLElement>('tbody th')!;
    const left = type.getBoundingClientRect().left;
    if (width === 1440) expect(frame.scrollWidth - frame.clientWidth).toBeLessThanOrEqual(1);
    frame.scrollLeft = frame.scrollWidth;
    const last = table.querySelector<HTMLElement>('tbody td:last-child')!.getBoundingClientRect(), box = frame.getBoundingClientRect();
    expect(Math.abs(type.getBoundingClientRect().left - left)).toBeLessThanOrEqual(1);
    expect(last.right).toBeLessThanOrEqual(box.right + 1);
    // The figure is beside the leave type, not under it.
    expect(last.left).toBeGreaterThanOrEqual(type.getBoundingClientRect().right - 1);
    expect([box.left >= 0, box.right <= width]).toEqual([true, true]);
    for (const el of table.querySelectorAll<HTMLElement>('th, td')) expect(el.scrollWidth - el.clientWidth, el.textContent ?? '').toBeLessThanOrEqual(1);
  });
});

/** Printed once, for whoever reviews the run. */
describe('the pictures', () => {
  const shot = async (name: string, element: HTMLElement) => {
    await page.viewport(window.innerWidth, Math.ceil(element.getBoundingClientRect().height) + 40);
    window.scrollTo(0, 0);
    const image = await page.screenshot({ element, path: `../.vitest-attachments/790f6fbc-${name}.png`, animations: 'disabled', scale: 'css', base64: true });
    console.info('UNTIL_MONTH_PREVIEW ' + JSON.stringify({ name: `790f6fbc-${name}`, png: image.base64 }));
  };
  it.each([[1440, 'en'], [375, 'en'], [1440, 'ta']] as const)('at %i px, %s', async (width, locale) => {
    await mount(locale, width);
    await choose('untilMonth', '9');
    await toggleType(locale, 'Annual Leave');
    await toggleType(locale, 'Medical Leave');
    await answered();
    await shot(`step1-${width}-${locale}`, form());
    await open('validate');
    await details('e-1');
    await shot(`step3-${width}-${locale}`, form());
    await shot(`records-${width}-${locale}`, screen.getByTestId('generate-records'));
  });
});
