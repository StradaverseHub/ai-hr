/**
 * c507f512 revision 5 — the days beside each leave type and the credits behind Replacement Leave, RENDERED on the three
 * forms that share them (Apply for Leave, Edit, Edit & Resubmit) under the shipping catalogues, with next-intl's onError
 * collected so a missing key fails here. Where things stand is measured in test/leave-type-offers-c507f512.browser.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(''), usePathname: () => '/leave' }));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { LeavePreview, LeaveTypeOption } from '../components/leave-duration-fields';
import { EditLeaveDialog } from '../components/leave/edit-leave-dialog';
import { RequestLeaveDialog } from '../components/leave/request-leave-dialog';
import { ResubmitLeaveDialog, type LeaveResubmissionOpening } from '../components/leave/resubmit-leave-dialog';
import type { ReplacementCreditLines } from '../lib/leave-type-offer';

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];

const OWN = 'dddddddd-1111-4111-8111-111111111111';
const TYPES: LeaveTypeOption[] = [
  { id: 'annual', label: 'Annual Leave', code: 'ANNUAL', durations: ['full_day', 'half_day_am'], offer: { kind: 'days', days: 8.5 } },
  { id: 'rl', label: 'Replacement Leave', code: 'REPLACEMENT', durations: null, offer: { kind: 'days', days: 2 } },
  { id: 'secret', label: 'Sabbatical Leave', code: 'SAB', durations: null, offer: { kind: 'hidden' } },
  { id: 'compassionate', label: 'Compassionate Leave', code: 'CPL', durations: null, groupName: 'Special Leave', offer: { kind: 'days', days: 1 } },
  { id: 'marriage', label: 'Marriage Leave', code: 'MRL', durations: null, groupName: 'Special Leave', offer: { kind: 'none', days: 0 } },
  { id: 'travel', label: 'Travel Leave', code: 'TRV', durations: null, offer: { kind: 'advance', days: 2.5 } },
  { id: 'garden', label: 'Garden Leave', code: 'GDN', durations: null, offer: { kind: 'unpaid', paid: true } },
  { id: 'unpaid', label: 'Unpaid Leave', code: 'UNPAID', durations: null, offer: { kind: 'unpaid', paid: false } },
  { id: 'volunteer', label: 'Volunteer Leave', code: 'VOL', durations: null, offer: { kind: 'paid' } },
  { id: 'emergency', label: 'Emergency Leave', code: 'EMERGENCY', durations: null, offer: { kind: 'other_leave' } },
  { id: 'study', label: 'Study Leave', code: 'STD', durations: null, offer: { kind: 'none', days: 0 } },
];
const CREDITS: ReplacementCreditLines = {
  leaveTypeId: 'rl', otherDays: 0, waitingDays: 1,
  credits: [{ workedDate: '2026-10-17', remaining: 1, expiresOn: '2027-01-16' }, { workedDate: '2026-11-28', remaining: 1, expiresOn: '2027-03-02' }],
};
const PREVIEW: LeavePreview = { days: 1, balanceAvailable: 8, balanceAfter: 7, hasHalfScheduleDate: false, isEmergencySplit: false };
const SUMMARY = { pending: 0, taken: 0, balance: 2, available: 2 };

const errors: string[] = [];
const said = (locale: Locale, node: React.ReactNode) => (
  <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]} onError={(e) => errors.push(String(e.message ?? e))}>{node}</NextIntlClientProvider>
);
beforeEach(() => { errors.length = 0; vi.clearAllMocks(); });
afterEach(() => { cleanup(); expect(errors, 'every message has its words').toEqual([]); });

const user = () => userEvent.setup();
const words = (locale: Locale) => CATALOGUES[locale].leave as unknown as Record<string, string>;
async function openApply(over: Partial<React.ComponentProps<typeof RequestLeaveDialog>> = {}, locale: Locale = 'en') {
  const submit = vi.fn(async (_data: FormData) => ({ error: 'stop here' }));
  render(said(locale, <RequestLeaveDialog types={TYPES} startDefault="2026-12-28" ownEmploymentId={OWN} submitAction={submit as never}
    previewAction={async () => PREVIEW} summaryAction={async () => SUMMARY} replacementCredits={CREDITS} {...over} />));
  await userEvent.click(screen.getByRole('button', { name: words(locale).requestLeave }));
  return { submit, dialog: await screen.findByRole('dialog') };
}
const list = () => screen.getByRole('listbox');
const openList = (locale: Locale = 'en') => userEvent.click(screen.getByRole('combobox', { name: words(locale).fieldLeaveType }));
const options = () => within(list()).getAllByRole('option').map((o) => [o.getAttribute('data-value'), o.querySelector('[data-option-label]')!.textContent, o.querySelector('[data-option-description]')?.textContent ?? null]);
const choose = async (id: string) => { await openList(); await userEvent.click(list().querySelector(`[data-value="${id}"]`)!); };
const posted = () => document.querySelector<HTMLInputElement>('input[name="leaveTypeId"]')!.value;

describe('Apply for Leave · the list', () => {
  it('says beside each type what the system will check, in the order it was given, grouped as before', async () => {
    await openApply();
    await openList();
    expect(options()).toEqual([
      ['annual', 'Annual Leave', '8.50 days available'],
      ['rl', 'Replacement Leave', '2.00 days available'],
      ['secret', 'Sabbatical Leave', null],
      ['compassionate', 'Compassionate Leave', '1.00 days available'],
      ['marriage', 'Marriage Leave', '0.00 days available'],
      ['travel', 'Travel Leave', '2.50 days can be taken in advance'],
      ['garden', 'Garden Leave', 'Taken as unpaid leave'],
      ['unpaid', 'Unpaid Leave', 'Unpaid, no balance needed'],
      ['volunteer', 'Volunteer Leave', 'Paid, no balance needed'],
      ['emergency', 'Emergency Leave', 'Taken from your other leave'],
      ['study', 'Study Leave', '0.00 days available'],
    ]);
    const group = within(list()).getByRole('group', { name: 'Special Leave' });
    expect(within(group).getAllByRole('option').map((o) => o.getAttribute('data-value'))).toEqual(['compassionate', 'marriage']);
    // Nothing is greyed out: a type with no days can be chosen.
    expect(list().querySelectorAll('[aria-disabled="true"]')).toHaveLength(0);
  });

  it('has its words in all six languages, figures included', async () => {
    for (const locale of LOCALES) {
      await openApply({}, locale);
      await openList(locale);
      const texts = Object.fromEntries(options().map(([id, , text]) => [id, text]));
      expect(texts.annual, locale).toContain('8.50');
      expect(texts.travel, locale).toContain('2.50');
      expect(new Set([texts.garden, texts.unpaid, texts.volunteer, texts.emergency, texts.annual, texts.travel]).size, `${locale}: six different sentences`).toBe(6);
      expect(texts.secret, locale).toBeNull();
      cleanup();
    }
  });

  it('works by keyboard, and Escape closes the list without closing the form', async () => {
    const keys = user();
    await openApply();
    screen.getByRole('combobox', { name: 'Leave type' }).focus();
    await keys.keyboard('{ArrowDown}');
    expect(list()).toBeTruthy();
    await keys.keyboard('{End}{Enter}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(posted()).toBe('study');
    await keys.keyboard('{Enter}');
    expect(list()).toBeTruthy();
    await keys.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(posted()).toBe('study');
    await keys.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('names only for another employee, whose days are not in the page, and the figures again for one’s own', async () => {
    const people = [{ id: OWN, name: 'Me Myself' }, { id: 'eeeeeeee-1111-4111-8111-111111111111', name: 'Other Person' }];
    const all = TYPES.map((type) => type.id);
    await openApply({ employeeOptions: people, eligibleTypeIdsByEmployment: { [OWN]: all, [people[1]!.id]: all } });
    await choose('rl');
    expect(screen.getByTestId('leave-credits')).toBeTruthy();
    await userEvent.selectOptions(document.querySelector<HTMLSelectElement>('select[name="employmentId"]')!, people[1]!.id);
    expect(screen.queryByTestId('leave-credits')).toBeNull();
    await openList();
    expect(options().every(([, , text]) => text === null)).toBe(true);
    // The order would say as much as the figures, so it is by name: a group in the place of its own name.
    expect(options().map(([, label]) => label)).toEqual(['Annual Leave', 'Emergency Leave', 'Garden Leave', 'Replacement Leave', 'Sabbatical Leave', 'Compassionate Leave', 'Marriage Leave', 'Study Leave', 'Travel Leave', 'Unpaid Leave', 'Volunteer Leave']);
  });

  it('is the plain list of names when no figure could be read, and still sends', async () => {
    const { submit } = await openApply({ types: TYPES.map((type) => ({ ...type, offer: null })), replacementCredits: null });
    const select = document.querySelector<HTMLSelectElement>('select[name="leaveTypeId"]')!;
    expect([...select.options].map((option) => option.textContent)).toContain('Study Leave');
    expect(document.body.textContent).not.toContain('0.00 days available');
    await userEvent.selectOptions(select, 'study');
    expect(screen.queryByTestId('leave-no-days')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: en.leave.submitRequest }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect((submit.mock.calls[0]![0] as FormData).get('leaveTypeId')).toBe('study');
  });
});

describe('Apply for Leave · below the dates', () => {
  it('a type with no days left asks to speak to HR first, and stops nothing', async () => {
    const { submit } = await openApply();
    expect(screen.queryByTestId('leave-no-days')).toBeNull();
    await choose('study');
    expect(screen.getByTestId('leave-no-days').textContent).toBe('You have no days of this leave type. Ask HR about your days before you apply.');
    await userEvent.click(screen.getByRole('button', { name: en.leave.submitRequest }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    for (const id of ['unpaid', 'volunteer', 'travel', 'garden', 'emergency', 'secret', 'annual']) {
      await choose(id);
      expect(screen.queryByTestId('leave-no-days'), id).toBeNull();
      expect(screen.queryByTestId('leave-credits'), id).toBeNull();
    }
  });

  it('Replacement Leave lists its approved credits, what is not counted yet, and when a credit has to be valid', async () => {
    await openApply();
    await choose('rl');
    const block = screen.getByTestId('leave-credits');
    expect(within(block).getByText('2.00 days from approved credits')).toBeTruthy();
    expect(within(block).getByText('The credit that expires first is used first.')).toBeTruthy();
    expect([...block.querySelectorAll('tr')].map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
      ['Date worked', 'Days left', 'Expires'], ['17-Oct-2026', '1.00', '16-Jan-2027'], ['28-Nov-2026', '1.00', '02-Mar-2027'],
    ]);
    expect(within(block).getByTestId('leave-credits-waiting').textContent).toBe('1.00 days are waiting for approval and not counted yet.');
    expect(block.textContent).toContain('A credit must still be valid on the day your leave is approved.');
    expect(within(block).queryByTestId('leave-credits-other')).toBeNull();
  });

  it('says where days without a credit come from, and where to ask when there is no credit at all', async () => {
    await openApply({ replacementCredits: { leaveTypeId: 'rl', credits: [], otherDays: 2, waitingDays: 0 } });
    await choose('rl');
    const block = screen.getByTestId('leave-credits');
    expect(within(block).getByTestId('leave-credits-other').textContent).toBe('Other Replacement Leave days: 2.00');
    expect(within(block).getByRole('link', { name: 'Replacement Credit Request' }).getAttribute('href')).toBe('/leave/credit');
    expect(block.querySelector('table')).toBeNull();
    expect(within(block).queryByTestId('leave-credits-waiting')).toBeNull();
  });

  it('the credits have their words in all six languages', async () => {
    for (const locale of LOCALES) {
      await openApply({ defaultTypeId: 'rl', replacementCredits: { ...CREDITS, otherDays: -0.5 } }, locale);
      expect(screen.getByTestId('leave-credits').textContent, locale).toContain('16-Jan-2027');
      cleanup();
      await openApply({ defaultTypeId: 'rl', replacementCredits: { ...CREDITS, credits: [] } }, locale);
      expect(within(screen.getByTestId('leave-credits')).getByRole('link').textContent, locale).toBe(CATALOGUES[locale].nav.leaveCreditHistory);
      cleanup();
    }
  });
});

describe('Edit and Edit & Resubmit say the same', () => {
  it('Edit: the figures it was handed, the line for none left, and what is posted', async () => {
    const action = vi.fn();
    render(said('en', <EditLeaveDialog leaveRequestId="req" types={TYPES} submitAction={action}
      current={{ leaveTypeId: 'annual', startDate: '2026-12-28', endDate: '2026-12-28', durationType: 'full_day', reason: null, employeeRemark: null }} />));
    await userEvent.click(screen.getByRole('button'));
    await openList();
    expect(options()[0]).toEqual(['annual', 'Annual Leave', '8.50 days available']);
    await userEvent.click(list().querySelector('[data-value="study"]')!);
    expect(screen.getByTestId('leave-no-days')).toBeTruthy();
    expect(posted()).toBe('study');
  });

  it('Edit & Resubmit: nothing is chosen for a type that is gone, the credits follow the type, and nothing is asked again', async () => {
    const opening = (typeId: string): LeaveResubmissionOpening => ({
      originalId: 'orig', reference: '3F9A1C2B', employmentId: OWN, types: TYPES, replacementCredits: CREDITS,
      was: { start: 'Was 28-Dec-2026', end: 'Was 28-Dec-2026' }, reasons: [], reason: 'Trip', remark: '', document: null,
      notes: { type: null, splitTypes: null, duration: null, dates: null, reason: null, document: null },
      values: { typeId, durationType: 'full_day', startDate: '2026-12-28', endDate: '2026-12-28', halfDayEdge: null, fromTime: '', toTime: '', eventDate: '', confinementDate: '', survivingChildren: '', preview: typeId ? PREVIEW : null, summary: typeId ? SUMMARY : null },
    });
    for (const typeId of ['', 'rl']) {
      render(said('en', <ResubmitLeaveDialog originalId="orig" reference="3F9A1C2B" returnContext="" ended={{ status: 'cancelled', line: null }}
        formAction={async () => ({ opening: opening(typeId) })} submitAction={vi.fn() as never} previewAction={async () => PREVIEW} summaryAction={async () => SUMMARY} />));
      await userEvent.click(screen.getByTestId('resubmit-leave'));
      await screen.findByTestId('resubmit-form');
      const field = screen.getByRole('combobox', { name: 'Leave type' });
      expect(field.textContent).toBe(typeId ? 'Replacement Leave' : 'Choose a leave type');
      expect(screen.queryAllByTestId('leave-credits')).toHaveLength(typeId ? 1 : 0);
      await openList();
      expect(options()[1]).toEqual(['rl', 'Replacement Leave', '2.00 days available']);
      cleanup();
    }
  });
});
