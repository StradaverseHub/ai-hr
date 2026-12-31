/**
 * c507f512 Stage 2 — Edit & Resubmit, RENDERED under the shipping catalogues with next-intl's onError collected: the form
 * opens complete and asks for nothing more, says why something could not be carried over, keeps every field in its place,
 * sends once however often the button is pressed, and keeps what was typed when it is refused. Also the panel's own two
 * states and the approver's line. Where things stand on the page is measured in test/leave-resubmit-rendered-c507f512.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
const address = vi.hoisted(() => ({ search: 'hStatus=rejected&request=3f9a1c2b-1111-4111-8111-111111111111' }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(address.search), usePathname: () => '/leave' }));
vi.mock('sonner', () => ({ toast: toasts }));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { LeavePreview } from '../components/leave-duration-fields';
import { LeaveHistoryCards, type LeaveHistoryEntry } from '../components/leave/leave-history-cards';
import { type LeaveResubmissionOpening, ResubmitLeaveDialog } from '../components/leave/resubmit-leave-dialog';
import { LeaveResubmissionLine } from '../components/leave/resubmission-line';

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const ORIGINAL = '3f9a1c2b-1111-4111-8111-111111111111';
const [ANNUAL, STUDY, WHOLE] = ['a', 'b', 'c'].map((c) => `${c.repeat(8)}-1111-4111-8111-111111111111`) as [string, string, string];
const PREVIEW: LeavePreview = { days: 4, balanceAvailable: 8, balanceAfter: 4, hasHalfScheduleDate: false, isEmergencySplit: false,
  dayRows: ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'].map((date) => ({ date, status: 'working_day', days: 1 })) };
const SUMMARY = { pending: 0, taken: 6, balance: 8, available: 8 };
const opening = (over: Partial<LeaveResubmissionOpening> = {}, values: Partial<LeaveResubmissionOpening['values']> = {}): LeaveResubmissionOpening => ({
  originalId: ORIGINAL, reference: '3F9A1C2B', employmentId: 'dddddddd-1111-4111-8111-111111111111',
  types: [
    { id: ANNUAL, label: 'Annual Leave', code: 'ANNUAL', durations: ['full_day', 'half_day_am', 'half_day_pm', 'hourly'] },
    { id: STUDY, label: 'Study Leave', code: 'STUDY', durations: ['full_day', 'half_day_am'], applyNotice: 'Attach your exam slip.' },
    { id: WHOLE, label: 'Whole Days Leave', code: 'WHOLE', durations: null },
  ],
  replacementCredits: null, was: { start: 'Was 28-Dec-2026', end: 'Was 31-Dec-2026' }, reasons: [], reason: 'Family trip', remark: 'Flights are booked', document: { fileName: 'travel-booking.pdf' },
  notes: { type: null, splitTypes: null, duration: null, dates: null, reason: null, document: null },
  ...over,
  values: { typeId: ANNUAL, durationType: 'full_day', startDate: '2026-12-28', endDate: '2026-12-31', halfDayEdge: null, fromTime: '', toTime: '', eventDate: '', confinementDate: '',
    survivingChildren: '', preview: PREVIEW, summary: SUMMARY, ...values },
});

type Answer = { error: string; listIsOld?: true } | { navigate: string };
const errors: string[] = [];
const within_ = (locale: Locale, node: React.ReactNode) => (
  <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]} onError={(e) => errors.push(String(e.message ?? e))}>{node}</NextIntlClientProvider>
);
function mount(over: { locale?: Locale; opening?: LeaveResubmissionOpening; load?: { error: string }; answer?: () => Promise<Answer>; preview?: () => Promise<LeavePreview | null>; ended?: React.ComponentProps<typeof ResubmitLeaveDialog>['ended'] } = {}) {
  const actions = {
    form: vi.fn(async () => over.load ?? { opening: over.opening ?? opening() }),
    submit: vi.fn(over.answer ? () => over.answer!() : async (_data: FormData): Promise<Answer> => ({ navigate: `/leave?hStatus=rejected&toast=Sent&request=${ORIGINAL}` })),
    preview: vi.fn(over.preview ?? (async () => PREVIEW)),
    summary: vi.fn(async () => SUMMARY),
  };
  render(within_(over.locale ?? 'en', <ResubmitLeaveDialog originalId={ORIGINAL} reference="3F9A1C2B" returnContext="hStatus=rejected"
    ended={over.ended ?? { status: 'rejected', on: '16-Dec-2026', reason: 'Year-end stock count. Please choose other dates.' }}
    formAction={actions.form} submitAction={actions.submit as never} previewAction={actions.preview} summaryAction={actions.summary} />));
  return actions;
}
const openButton = () => screen.getByTestId('resubmit-leave');
const openForm = async () => { await userEvent.click(openButton()); return screen.findByTestId('resubmit-form'); };
const field = <T extends HTMLElement = HTMLInputElement>(name: string) => screen.getByTestId('resubmit-form').querySelector<T>(`[name="${name}"]`)!;
const wait = (ms_: number) => act(() => new Promise((yes) => setTimeout(yes, ms_)));
const sentData = (mock: { mock: { calls: unknown[][] } }) => Object.fromEntries((mock.mock.calls[0]![0] as FormData).entries());

beforeEach(() => { errors.length = 0; vi.clearAllMocks(); });
afterEach(() => { cleanup(); expect(errors, 'every message has its words').toEqual([]); });

describe('the form opens complete', () => {
  it('with the earlier values, its figures and where it comes from, and asks the server nothing more', async () => {
    const { form, preview, summary } = mount();
    const dialog = await openForm();
    expect(form.mock.calls).toEqual([[ORIGINAL]]);
    expect(within(dialog).getByRole('heading').textContent).toBe('Edit and resubmit leave');
    const banner = screen.getByTestId('resubmit-from');
    expect(banner.textContent).toBe('From application 3F9A1C2B, rejected 16-Dec-2026: “Year-end stock count. Please choose other dates.”This sends a new application for approval. The old one stays in your history.');
    expect(banner.querySelector('strong')!.textContent).toBe('3F9A1C2B');
    expect(['leaveTypeId', 'durationType', 'startDate', 'endDate', 'startHalf', 'endHalf', 'reason', 'employeeRemark', 'attachment', 'originalId'].map((n) => field(n).value))
      .toEqual([ANNUAL, 'full_day', '2026-12-28', '2026-12-31', '', '', 'Family trip', 'Flights are booked', 'keep', ORIGINAL]);
    expect(within(dialog).getByText('Was 28-Dec-2026')).toBeTruthy();
    expect([...screen.getByTestId('resubmit-figures').querySelectorAll('dd')].map((d) => d.textContent)).toEqual(['8.00 Days', '4.00 Days', '4.00 Days']);
    expect(screen.getByTestId('resubmit-document').textContent).toContain('travel-booking.pdf from 3F9A1C2B');
    // Nothing is agreed to in advance, and no employment is posted.
    expect(dialog.querySelectorAll('[name="overrideConsent"],[name="unpaidConsent"],[name="employmentId"]')).toHaveLength(0);
    const before = dialog.innerHTML;
    await wait(700);
    expect([preview.mock.calls.length, summary.mock.calls.length]).toEqual([0, 0]);
    expect(dialog.innerHTML, 'nothing changes after it opened').toBe(before);
  });

  it('in every language, for a rejected and for a cancelled application', async () => {
    for (const locale of LOCALES) {
      for (const ended of [{ status: 'rejected', on: '16-Dec-2026', reason: 'Audit' }, { status: 'rejected', on: '16-Dec-2026', reason: null }, { status: 'cancelled', line: '«Hana»' }] as const) {
        mount({ locale, ended });
        await openForm();
        const said = screen.getByTestId('resubmit-from').textContent!;
        expect(said).toContain('3F9A1C2B');
        expect(said).toContain(ended.status === 'cancelled' ? '«Hana»' : '16-Dec-2026');
        expect(said).not.toMatch(/leave\.|resubmit\./);
        cleanup();
      }
    }
  });

  it('says beside each field why it could not be carried over, with no leave type chosen for the person', async () => {
    const notes = { type: 'TYPE-NOTE', splitTypes: 'SPLIT-NOTE', duration: 'DURATION-NOTE', dates: 'DATES-NOTE', reason: 'REASON-NOTE', document: 'DOCUMENT-NOTE' };
    const { preview, submit } = mount({ opening: opening({ notes, reason: null, reasons: [{ id: ANNUAL, name: 'Family matters' }], document: null }, { typeId: '', preview: null, summary: null }) });
    const dialog = await openForm();
    for (const text of Object.values(notes)) expect(within(dialog).getByText(text)).toBeTruthy();
    const type = field<HTMLSelectElement>('leaveTypeId');
    expect([type.value, type.selectedOptions[0]!.textContent, type.required]).toEqual(['', 'Choose a leave type', true]);
    expect(field<HTMLSelectElement>('leaveReasonId').value).toBe('');
    expect([field('startDate').value, field('endDate').value]).toEqual(['2026-12-28', '2026-12-31']);
    expect(field('attachment').value).toBe('none');
    await wait(400);
    expect(preview).not.toHaveBeenCalled();
    expect(type.value, 'and none is chosen for them afterwards').toBe('');
    await userEvent.click(screen.getByRole('button', { name: 'Resubmit for approval' }));
    expect(submit, 'the browser asks for a leave type first').not.toHaveBeenCalled();
    await userEvent.selectOptions(type, STUDY);
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(1));
    for (const text of Object.values(notes)) expect(within(dialog).getByText(text), 'the notes stay, so nothing moves').toBeTruthy();
  });

  it('cannot be opened: says why, and reads the list again', async () => {
    mount({ load: { error: 'This application was already resubmitted as E58B07D4. Continue from that one.' } });
    await userEvent.click(openButton());
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('This application was already resubmitted as E58B07D4. Continue from that one.'));
    expect(screen.queryByTestId('resubmit-form')).toBeNull();
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe('changing it', () => {
  it('every field stays where it is for every leave type and duration; what one has not is greyed out', async () => {
    mount();
    const dialog = await openForm();
    const order = () => [...dialog.querySelectorAll('label, dt, [role="group"] > span')].map((l) => l.firstChild!.textContent);
    const full = order();
    await userEvent.selectOptions(field('durationType'), 'half_day_am');
    expect(order()).toEqual(full);
    expect(field('endDate').value).toBe('2026-12-28');
    await userEvent.selectOptions(field('leaveTypeId'), WHOLE);
    expect(order().filter((l) => full.includes(l))).toEqual(full);
    expect(field<HTMLSelectElement>('durationType').value).toBe('full_day');
    // Back to the first type: the person's own duration is still there.
    await userEvent.selectOptions(field('leaveTypeId'), ANNUAL);
    expect(field<HTMLSelectElement>('durationType').value).toBe('half_day_am');
  });

  it('559b2b0e: with too little notice it says what it will be submitted as and asks nothing; one that would be divided cannot be sent here', async () => {
    const overrides = [{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', consentToken: 'x', needsConsent: false, fromTypeName: 'Annual Leave', toTypeName: 'Emergency Leave', daysInAdvance: 1, minAdvanceDays: 7, minAdvanceDayType: 'working_days' as const }];
    const converting = (splits: boolean) => {
      const base = opening({}, { preview: { ...PREVIEW, isEmergencySplit: splits, overrides } });
      const to = { id: 'emergency', label: 'Emergency Leave', splits, takesFrom: { id: ANNUAL, label: 'Annual Leave' }, reasonRule: { setting: 'optional' as const, reasonIds: [] } };
      return { ...base, types: base.types.map((type) => type.id === ANNUAL ? { ...type, shortNotice: { days: 7, workingDays: true, to } } : type) };
    };
    const DIVIDED = 'This leave would be divided into paid and unpaid parts. Use Apply for Leave for it.';
    mount({ opening: converting(true) });
    await openForm();
    expect(screen.getByTestId('resubmit-notices').textContent).toContain(DIVIDED);
    expect(field('overrideConsent')).toBeNull();
    // The button does not promise what this form cannot send.
    expect(screen.getByRole('button', { name: 'Resubmit for approval' })).toBeTruthy();
    cleanup();
    mount({ opening: converting(false) });
    await openForm();
    const said = screen.getByTestId('submitted-as');
    expect(said.dataset.state).toBe('converted');
    expect([...said.querySelectorAll('[data-part="message"] p')].map((line) => line.textContent)).toEqual([
      'Will be submitted as', 'Emergency Leave',
      'The minimum advance notice requirement is not met. Your application will be submitted as Emergency Leave.',
      'Annual Leave needs 7 working days of notice. You have given 1.', 'Emergency Leave takes its days from Annual Leave',
    ]);
    expect(field('overrideConsent'), 'nobody is asked').toBeNull();
    expect(screen.getByTestId('resubmit-notices').textContent).not.toContain(DIVIDED);
    expect(screen.getByRole('button', { name: 'Submit as Emergency Leave' })).toBeTruthy();
  });

  it('the document: kept, removed, put back, replaced', async () => {
    const { submit } = mount();
    await openForm();
    const row = within(screen.getByTestId('resubmit-document'));
    await userEvent.click(row.getByRole('button', { name: 'Remove' }));
    expect([field('attachment').value, row.queryByText(/travel-booking/)]).toEqual(['none', null]);
    await userEvent.click(row.getByRole('button', { name: 'Put back' }));
    expect(field('attachment').value).toBe('keep');
    fireEvent.change(field('document'), { target: { files: [new File(['x'], 'new booking.png', { type: 'image/png' })] } });
    expect([field('attachment').value, row.getByText('new booking.png')]).toEqual(['new', expect.anything()]);
    await userEvent.click(row.getByRole('button', { name: 'Remove' }));
    await userEvent.click(row.getByRole('button', { name: 'Put back' }));
    await userEvent.click(screen.getByRole('button', { name: 'Resubmit for approval' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(sentData(submit as never)).toMatchObject({ attachment: 'keep' });
  });
});

describe('sending it', () => {
  it('two presses send one application; then it closes, says so and returns to the list with the panel open', async () => {
    let answer!: (a: Answer) => void;
    const { submit } = mount({ answer: () => new Promise<Answer>((yes) => { answer = yes; }) });
    await openForm();
    const send = screen.getByRole('button', { name: 'Resubmit for approval' });
    fireEvent.click(send);
    fireEvent.click(send);
    fireEvent.submit(screen.getByTestId('resubmit-form').querySelector('form')!);
    expect(submit).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Submitting…' })).toHaveProperty('disabled', true));
    await act(async () => answer({ navigate: `/leave?hStatus=rejected&toast=Resubmitted+as+E58B07D4&request=${ORIGINAL}` }));
    await waitFor(() => expect(screen.queryByTestId('resubmit-form')).toBeNull());
    expect(toasts.success).toHaveBeenCalledWith('Resubmitted as E58B07D4');
    expect(router.replace.mock.calls).toEqual([[`/leave?hStatus=rejected&request=${ORIGINAL}`, { scroll: false }]]);
    expect(sentData(submit as never)).toMatchObject({ originalId: ORIGINAL, leaveOrigin: 'history', leaveContext: 'hStatus=rejected', leaveTypeId: ANNUAL, startDate: '2026-12-28', endDate: '2026-12-31', reason: 'Family trip', attachment: 'keep' });
  });

  it('a refusal shows in the form, takes the focus, and everything typed stays', async () => {
    const { submit } = mount({ answer: async () => ({ error: 'You already have an application on these dates.' }) });
    await openForm();
    fireEvent.change(field('reason'), { target: { value: 'A family wedding' } });
    fireEvent.change(field('endDate'), { target: { value: '2026-12-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Resubmit for approval' }));
    const message = await screen.findByRole('alert');
    expect(message.textContent).toBe('You already have an application on these dates.');
    await waitFor(() => expect(document.activeElement).toBe(message));
    expect([field('leaveTypeId').value, field('reason').value, field('endDate').value]).toEqual([ANNUAL, 'A family wedding', '2026-12-30']);
    expect([toasts.error.mock.calls.length, router.replace.mock.calls.length]).toEqual([0, 0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Resubmit for approval' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
  });

  it('sent from another window meanwhile, or an answer that got lost: the message says so, and the list is read again on closing', async () => {
    for (const answer of [async () => ({ error: 'This application was already resubmitted as E58B07D4. Continue from that one.', listIsOld: true as const }), async () => { throw new Error('network'); }]) {
      mount({ answer });
      await openForm();
      fireEvent.click(screen.getByRole('button', { name: 'Resubmit for approval' }));
      await screen.findByRole('alert');
      expect(router.replace).not.toHaveBeenCalled();
      await screen.findByRole('button', { name: 'Resubmit for approval' }); // it can be pressed again
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(router.replace).toHaveBeenCalledTimes(1);
      cleanup();
      vi.clearAllMocks();
    }
  });

  it('closing gives the focus back to the button, and opens on the earlier values again', async () => {
    mount();
    await openForm();
    fireEvent.change(field('reason'), { target: { value: 'Something else' } });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('resubmit-form')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(openButton()));
    expect(router.replace).not.toHaveBeenCalled();
    await openForm();
    expect(field('reason').value).toBe('Family trip');
  });
});

describe('the panel and the approver’s line', () => {
  const entry = (over: Partial<LeaveHistoryEntry>): LeaveHistoryEntry => ({
    id: ORIGINAL, applicationId: '3F9A1C2B', leaveType: 'Annual Leave', typeVisual: { color: null, icon: null, code: 'ANNUAL' }, groupLabel: null,
    startDate: '2026-12-28', endDate: '2026-12-31', days: 4, appliedOn: '2026-12-10', separatedLine: null, reason: 'Family trip', splitRows: null, sessionSuffix: null,
    sessionLabel: 'Full day', statusKey: 'rejected', statusLabel: 'Rejected', approverLine: null, approvalProgress: null, rejectionReason: 'Audit', cancellation: null,
    cancelPendingLabel: null, cancelProgress: null, documentHref: null, documentLabel: null, actions: null, dateOutcome: null, ...over,
  });
  const panel = async (locale: Locale, over: Partial<LeaveHistoryEntry>) => {
    render(within_(locale, <LeaveHistoryCards entries={[]} openEntry={entry(over)} locale={locale} />));
    return screen.findByRole('dialog');
  };

  it('Close and the button, at the foot; afterwards what it was resubmitted as, in every language', async () => {
    const dialog = await panel('en', { resubmit: <button type="button">Edit &amp; Resubmit</button> });
    expect(within(dialog).getAllByRole('button').slice(-2).map((x) => x.textContent)).toEqual(['Close', 'Edit & Resubmit']);
    expect(screen.queryByTestId('resubmitted-as')).toBeNull();
    cleanup();
    for (const locale of LOCALES) {
      const after = await panel(locale, { resubmittedAs: { applicationId: 'E58B07D4', href: '/leave?hStatus=rejected&request=x', statusLabel: 'S-T' }, resubmissionOf: { applicationId: 'AAAA1111', href: '/leave?request=y' } });
      const box = screen.getByTestId('resubmitted-as');
      expect(box.textContent).toMatch(/E58B07D4.*S-T/);
      expect([within(after).queryByText('Edit & Resubmit'), within(after).getAllByRole('button').at(-1)!.textContent], 'only the button is replaced').toEqual([null, CATALOGUES[locale].components.drawer.close]);
      expect(within(after).getByRole('link', { name: 'E58B07D4' }).getAttribute('href')).toBe('/leave?hStatus=rejected&request=x');
      expect(within(after).getByRole('link', { name: 'AAAA1111' }).getAttribute('href')).toBe('/leave?request=y');
      cleanup();
    }
    await panel('en', { resubmittedAs: { applicationId: 'E58B07D4', href: '/leave', statusLabel: 'Pending' } });
    expect(screen.getByTestId('resubmitted-as').textContent).toBe('Resubmitted as E58B07D4 · Pending. This application stays here, unchanged.');
  });

  it('the approver reads the reference, and how it ended only when that was read for them', () => {
    const line = (locale: Locale, outcome?: React.ComponentProps<typeof LeaveResubmissionLine>['outcome']) => {
      const { container, unmount } = render(within_(locale, <LeaveResubmissionLine reference="3F9A1C2B" outcome={outcome} />));
      const text = [...container.querySelectorAll('[data-resubmission-of] > *')].map((x) => x.textContent);
      unmount();
      return text;
    };
    const cancelled = { status: 'cancelled', on: '2026-12-16', byName: null, automatic: false } as const;
    expect(line('en')).toEqual(['Resubmission of 3F9A1C2B']);
    expect(line('en', { status: 'rejected', on: '2026-12-16', reason: 'Stock count', dates: [] })).toEqual(['Resubmission of 3F9A1C2B', 'Rejected 16-Dec-2026', 'Stock count']);
    expect(line('en', { status: 'rejected', on: '2026-12-16', reason: null, dates: [{ date: '2026-12-28', reason: 'Audit' }, { date: '2026-12-29', reason: null }] })).toEqual(['Resubmission of 3F9A1C2B', 'Rejected 16-Dec-2026', '28-Dec-2026: Audit']);
    expect(line('en', { ...cancelled, byName: 'Hana Resources' })).toEqual(['Resubmission of 3F9A1C2B', 'Cancelled 16-Dec-2026 by Hana Resources']);
    expect(line('en', { ...cancelled, on: null })).toEqual(['Resubmission of 3F9A1C2B', 'Cancelled']);
    for (const locale of LOCALES) for (const outcome of [undefined, { status: 'rejected', on: null, reason: null, dates: [] }, cancelled, { ...cancelled, automatic: true }, { ...cancelled, byName: 'X' }, { ...cancelled, on: null }] as const) {
      expect(line(locale, outcome as never).join(' ')).toContain('3F9A1C2B');
    }
  });
});
