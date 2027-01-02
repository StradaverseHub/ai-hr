/** Board a57a182b — what approved Sick Leave does to approved Annual Leave, as it is drawn: the box before the approval, the label and the
 * sentence after it on the employee's own list, and the tick in Application Rules. The real words of all six languages; a missing
 * sentence or value fails the test. Fictional data. */
import { afterEach, describe, expect, it, vi } from 'vitest';
const address = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
  usePathname: () => '/admin/leave-config/types',
  useSearchParams: () => new URLSearchParams(address.search),
}));
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { AnnualReplacementBox } from '../components/leave/annual-replacement-box';
import { LeaveHistoryCards, type LeaveHistoryEntry } from '../components/leave/leave-history-cards';
import type { AnnualReplacementPreview } from '../lib/leave-annual-replacement';
import { CATALOGUES, LOCALES, field, mountRules, pressSave, ruleType, type Locale } from './helpers/application-rules-acf8325b';
import { KINDS, type Sent } from './helpers/application-rules-posts-acf8325b';

afterEach(() => { cleanup(); address.search = ''; });
const intl = (locale: Locale, children: ReactNode) => (
  <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale]} onError={(error) => { throw error; }}>{children}</NextIntlClientProvider>
);
const two: AnnualReplacementPreview = { overlaps: [{ annualStart: '2027-01-18', annualEnd: '2027-01-21', dates: ['2027-01-18', '2027-01-19'], days: 2, unpaidDays: 0, block: null }], closedYear: null };
const stopped: AnnualReplacementPreview = { overlaps: [{ ...two.overlaps[0]!, days: 0, block: 'halfDay', dates: ['2027-01-18'] }], closedYear: null };
const box = () => screen.getByTestId('annual-replacement');

describe('the box', () => {
  it('is a note with its heading and sentences, and marks the days', () => {
    render(intl('en', <AnnualReplacementBox preview={two} typeName="Medical Leave" audience="own" />));
    expect([box().getAttribute('role'), box().dataset.stop]).toEqual(['note', undefined]);
    expect([...box().querySelectorAll('p')].map((p) => p.textContent)).toEqual(['Replaces approved Annual Leave', '18-Jan-2027 and 19-Jan-2027 are in your approved Annual Leave (18-Jan-2027 to 21-Jan-2027).',
      'When this Medical Leave is approved, 2 days go back to your Annual Leave. Until then nothing changes.']);
    expect(box().querySelector('strong')!.textContent).toBe('2 days');
  });
  it('says what stops the approval', () => {
    render(intl('en', <AnnualReplacementBox preview={stopped} typeName="Medical Leave" audience="own" />));
    expect(box().dataset.stop).toBe('true');
    expect(box().textContent).toBe('Approved Annual Leave on the same datesYou have a full day of approved Annual Leave on 18-Jan-2027. Apply for Medical Leave for the full day.');
  });
  it('is not there without approved Annual Leave on the same dates', () => {
    const { container } = render(intl('en', <><AnnualReplacementBox preview={null} typeName="Medical Leave" audience="own" /><AnnualReplacementBox preview={{ overlaps: [], closedYear: null }} typeName="Medical Leave" audience="approver" last /></>));
    expect(container.textContent).toBe('');
  });
  it.each(LOCALES)('%s: for the employee, for whoever applies for them and for the approver', (locale) => {
    const said = (['own', 'other', 'approver'] as const).flatMap((audience) => [two, stopped].map((preview) => {
      cleanup();
      render(intl(locale, <AnnualReplacementBox preview={preview} typeName="Medical Leave" audience={audience} last />));
      expect(box().textContent).toContain('18-Jan-2027');
      return box().textContent!;
    }));
    for (const text of said) { expect(text).not.toMatch(/[{}]|annualReplacement/); if (locale !== 'en') expect(text).not.toMatch(/approved|employee/i); }
    // Each reader has their own sentence.
    expect(new Set(said).size).toBe(6);
  });
});

describe('the employee’s own list', () => {
  const entry = (over: Partial<LeaveHistoryEntry>): LeaveHistoryEntry => ({
    id: '3f9a1c2b-0000-4000-8000-000000000001', applicationId: '3F9A1C2B', leaveType: 'Annual Leave', typeVisual: { color: null, icon: null, code: 'ANNUAL' }, groupLabel: null,
    startDate: '2027-01-20', endDate: '2027-01-21', days: 2, appliedOn: '2027-01-04', separatedLine: null, reason: 'Family trip', splitRows: null, sessionSuffix: null,
    sessionLabel: 'Full day', statusKey: 'approved', statusLabel: 'Approved', approverLine: null, approvalProgress: null, rejectionReason: null, cancellation: null,
    cancelPendingLabel: null, cancelProgress: null, documentHref: null, documentLabel: null, actions: null, dateOutcome: null, ...over });
  const adjusted = { adjusted: 'Adjusted', text: '2 of 4 days replaced on 18-Jan-2027', links: [] };
  const replaced = { adjusted: null, text: 'Automatically replaced by approved Sick Leave', links: [{ href: '/leave/approval-status?request=s1', text: 'View', label: 'View the leave that replaced it, 18-Jan-2027 to 19-Jan-2027' }] };
  it('has the label beside the status, one sentence, and a link that says where it leads', () => {
    render(intl('en', <LeaveHistoryCards entries={[entry({ replacement: adjusted }), entry({ id: '3f9a1c2b-0000-4000-8000-000000000002', statusKey: 'cancelled', statusLabel: 'Cancelled', replacement: replaced }), entry({ id: '3f9a1c2b-0000-4000-8000-000000000003' })]} locale="en" />));
    expect(screen.getAllByTestId('leave-adjusted').map((label) => label.textContent)).toEqual(['Adjusted']);
    expect(screen.getAllByTestId('leave-replacement').map((line) => line.textContent)).toEqual(['2 of 4 days replaced on 18-Jan-2027', 'Automatically replaced by approved Sick Leave · View']);
    expect(screen.getByRole('link', { name: 'View the leave that replaced it, 18-Jan-2027 to 19-Jan-2027' }).getAttribute('href')).toBe('/leave/approval-status?request=s1');
  });
  it('says the same in the panel', async () => {
    const gone = entry({ statusKey: 'cancelled', statusLabel: 'Cancelled', replacement: replaced });
    address.search = `request=${gone.id}`;
    render(intl('en', <LeaveHistoryCards entries={[]} openEntry={gone} locale="en" />));
    const line = within(await screen.findByRole('dialog')).getByTestId('leave-replacement');
    expect(line.textContent).toBe('Automatically replaced by approved Sick Leave · View');
    expect(within(line).getAllByRole('link')).toHaveLength(1);
  });
});

describe('the tick in Application Rules', () => {
  const tick = (root: ParentNode) => root.querySelector<HTMLInputElement>('input[type="checkbox"][name="replacesAnnualLeave"]');
  const posted = (sent: Sent, name: string) => sent.flatMap((card) => card.entries.filter(([key]) => key === name).map(([, value]) => value));
  it('shows what is stored, has its explanation, and is sent with its own marker', async () => {
    const user = userEvent.setup(), stored = mountRules(ruleType({ replacesAnnualLeave: true }));
    const shown = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Replace approved Annual Leave on the same dates' });
    expect([shown.checked, document.getElementById(shown.getAttribute('aria-describedby')!)!.textContent]).toEqual([true, CATALOGUES.en.admin.leaveConfigTypes.step1Rules.replacesAnnualHelp]);
    await user.click(shown);
    const off = await pressSave(user, stored.save);
    expect([posted(off, 'replacesAnnual'), posted(off, 'replacesAnnualLeave')], 'switched off').toEqual([['1'], []]);
    cleanup();
    const other = mountRules(ruleType({ replacesAnnualLeave: false }));
    await user.click(tick(other.container)!);
    const on = await pressSave(user, other.save);
    expect([posted(on, 'replacesAnnual'), posted(on, 'replacesAnnualLeave')], 'switched on').toEqual([['1'], ['on']]);
    expect([stored.errors, other.errors]).toEqual([[], []]);
  });
  it('is not there on a leave type that cannot have it, and nothing is sent about it', async () => {
    const user = userEvent.setup(), { container, save } = mountRules(ruleType({ ...KINDS.annual, replacesAnnualLeave: null }));
    expect([tick(container), container.querySelector('input[name="replacesAnnual"]')]).toEqual([null, null]);
    await user.type(field(container, 'minDaysPerApplication'), '1');
    expect(posted(await pressSave(user, save), 'replacesAnnual')).toEqual([]);
  });
  it.each(LOCALES)('%s: the name and the explanation', (locale) => {
    const { container, errors } = mountRules(ruleType({ replacesAnnualLeave: false }), { locale });
    const words = CATALOGUES[locale].admin.leaveConfigTypes.step1Rules, drawn = container.querySelector('[data-testid="replaces-annual-leave"]')!.textContent!;
    expect(drawn).toBe(words.replacesAnnualLabel + words.replacesAnnualHelp);
    if (locale !== 'en') expect(drawn).not.toContain(CATALOGUES.en.admin.leaveConfigTypes.step1Rules.replacesAnnualLabel);
    expect(errors).toEqual([]);
  });
});
