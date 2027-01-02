/** Board 2bea4d8e, changes 2 and 3 — the Leave Cycle card of Leave Policy, in the six languages, on the real components.
 *  - Maternity and Paternity Leave may choose Event / Lifetime Quota; under the figures HR enters stands what the law gives, from the
 *    country pack, and nothing is filled in or refused for it;
 *  - a leave type that may not choose it says why in the open list: Annual Leave, and Replacement Leave by the Follow RL Credit box as
 *    it is on the page, or as it is stored where an inactive leave type shows no box;
 *  - the two fields that cannot be empty, Leave cycle and Days per event, have an asterisk; the two that can have none;
 *  - "Days given earlier…" is said until the change is saved, and its place stays when it is.
 * The rules are test/leave-event-maternity-2bea4d8e-db.test.ts; how it looks is test/leave-type-setup-2bea4d8e-rendered.test.ts. */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { ReplacementLeaveCardData } from '../app/admin/leave-config/types/follow-replacement-credit';
import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { countryPacks } from '../localization/registry';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, ta, th, vi: viMessages, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const CATALOGUES = Object.fromEntries(LOCALES.map((l) => [l, fillOrganisationCatalog(RAW[l], ORGANISATION_NAME_DEFAULTS[l])])) as unknown as Record<Locale, typeof en>;
const sub = (locale: Locale) => CATALOGUES[locale].admin.leave.subStep;
afterEach(() => { cleanup(); window.localStorage.clear(); });

const MATERNITY: Partial<LeaveTypeTabsData> = { id: 'lt-maternity', name: 'Maternity Leave', code: 'ML', role: 'maternity', counting: 'calendar_days', eventLegal: { use: 'maternity', days: 98 } };
const PATERNITY: Partial<LeaveTypeTabsData> = { id: 'lt-paternity', name: 'Paternity Leave', code: 'PL', role: 'paternity', counting: 'calendar_days', eventLegal: { use: 'paternity', days: 7, times: 5 } };

const page = (locale: Locale, type: LeaveTypeTabsData, errors: string[], replacement: ReplacementLeaveCardData | null = null) => (
  <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never} onError={(e) => { errors.push(String(e.message ?? e)); }}>
    <LeaveTypeTabs
      type={type}
      sweep={{ leaveTypeName: type.name, annualLeave: false, earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
      checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
      view="policy"
      updateTypeAction={() => {}}
      setTypeRulesAction={() => {}}
      saveTabAction={async () => ({ ok: true as const, saved: 0 })}
      replacement={replacement}
      checkFollowAction={async () => ({ ok: true as const, counts: { eligible: 4, eligibleCompanies: 1, keeping: 1, leaving: 3, otherDays: 0 } })}
    />
  </NextIntlClientProvider>
);
/** A leave type of the Leave Policy page, open. */
function open(locale: Locale, over: Partial<LeaveTypeTabsData>, replacement: ReplacementLeaveCardData | null = null) {
  const errors: string[] = [], user = userEvent.setup();
  const type = (more: Partial<LeaveTypeTabsData> = {}) => replacementLeaveType({ ...over, ...more });
  const view = render(page(locale, type(), errors, replacement));
  const field = () => screen.getByRole('combobox', { name: sub(locale).yearTypeLabel });
  const list = async () => { if (field().getAttribute('aria-expanded') !== 'true') await user.click(field()); return screen.getByRole('listbox'); };
  return {
    user, errors, field, list,
    row: async (value: string) => (await list()).querySelector<HTMLElement>(`[data-value="${value}"]`)!,
    choose: async (value: string) => { await user.click((await list()).querySelector(`[data-value="${value}"]`)!); },
    /** The page drawn again with what is stored now, as after a Save. */
    stored: (more: Partial<LeaveTypeTabsData>) => view.rerender(page(locale, type(more), errors, replacement)),
  };
}
const described = (row: HTMLElement) => row.querySelector('[data-option-description]')?.textContent;
const closed = (row: HTMLElement) => row.getAttribute('aria-disabled') === 'true';

it('the figures of the law are the country pack\'s: 98 days for each maternity, 7 for each paternity and up to five times', () => {
  const given = (code: string) => countryPacks().map((pack) => pack.leave.entitlementPerEvent(code)).filter((figure) => figure !== null);
  expect(given('MATERNITY')).toEqual([{ days: 98, maxEvents: null }]);
  expect(given('PATERNITY')).toEqual([{ days: 7, maxEvents: 5 }]);
  for (const code of ['ANNUAL', 'SICK', 'HOSPITALIZATION', 'EMERGENCY', 'UNPAID', 'MARRIAGE']) expect(given(code), code).toEqual([]);
});

describe.each(LOCALES)('%s', (locale) => {
  it.each([['Maternity', MATERNITY, ['98']], ['Paternity', PATERNITY, ['7', '5']]] as const)('%s Leave: it can be chosen, the fields are HR\'s to fill, and the legal figure stands under them', async (_name, type, figures) => {
    const w = open(locale, type);
    const row = await w.row('event');
    expect(closed(row)).toBe(false);
    expect(described(row)).toBe(sub(locale).yearTypeEventOptionHelp);
    await w.choose('event');
    const legal = screen.getByTestId('event-quota-legal').textContent!;
    for (const figure of figures) expect(legal).toContain(figure);
    expect(legal.match(/\d+/g)).toEqual([...figures]);
    expect(screen.getByTestId('event-quota-earlier-days')).toHaveTextContent(sub(locale).eventEarlierDays);
    const S = sub(locale);
    expect([S.eventDaysPerEvent, S.eventMaxEvents, S.eventMaxTotalDays].map((name) => screen.getByRole<HTMLInputElement>('spinbutton', { name }).value), 'nothing is filled in').toEqual(['', '', '']);
    expect(screen.getByTestId('event-quota-fields').textContent).not.toMatch(/MISSING_MESSAGE|admin\.leave|\[\[|\{/);
    expect(w.errors).toEqual([]);
  });

  it('where it cannot be chosen, the list says why', async () => {
    const annual = open(locale, { id: 'lt-annual', name: 'Annual Leave', code: 'AL', role: 'annual', eventCycleRefused: true });
    expect([closed(await annual.row('event')), described(await annual.row('event'))]).toEqual([true, sub(locale).yearTypeEventNotAnnual]);
    cleanup();
    const following = open(locale, {}, { follows: true, inUse: 1, companies: 1, tables: [], configurationHref: '/fictional', shows: { tables: false, earning: false, negativeBalance: false } });
    expect([closed(await following.row('event')), described(await following.row('event'))]).toEqual([true, sub(locale).yearTypeEventNotCredit]);
    // The other cycles say what they always said.
    expect(described(await following.row('c2c'))).toBe(sub(locale).yearTypeC2cHelp);
    cleanup();
    const inactive = open(locale, { followsCredit: true });
    expect([closed(await inactive.row('event')), described(await inactive.row('event'))]).toEqual([true, sub(locale).yearTypeEventNotCredit]);
    expect([...annual.errors, ...following.errors, ...inactive.errors]).toEqual([]);
  });
});

it('the asterisk stands on Leave cycle and Days per event alone: the two that cannot be left empty', async () => {
  const w = open('en', PATERNITY);
  await w.choose('event');
  const cycle = screen.getByTestId('leave-cycle-field'), mark = cycle.querySelector('[aria-hidden="true"]')!;
  expect(mark).toHaveTextContent(/^\*$/);
  expect(w.field(), 'the star is not part of the name that is read').toHaveAccessibleName('Leave cycle');
  expect(w.field()).toHaveAttribute('aria-required', 'true');
  const starred = ['Days per event', 'Maximum events', 'Maximum days over service'].map((name) => {
    const field = screen.getByRole<HTMLInputElement>('spinbutton', { name });
    return [name, field.required, field.labels![0]!.textContent!.endsWith('*')];
  });
  expect(starred).toEqual([['Days per event', true, true], ['Maximum events', false, false], ['Maximum days over service', false, false]]);
});

it('the English lines, word for word', async () => {
  const w = open('en', MATERNITY);
  await w.choose('event');
  expect(screen.getByTestId('event-quota-legal')).toHaveTextContent(/^The Employment Act gives 98 days for each maternity\.$/);
  expect(screen.getByTestId('event-quota-earlier-days')).toHaveTextContent(/^Days given earlier stay in the record and are not used for new applications\.$/);
  cleanup();
  await open('en', PATERNITY).choose('event');
  expect(screen.getByTestId('event-quota-legal')).toHaveTextContent(/^The Employment Act gives 7 days for each paternity, up to 5 times\.$/);
});

it('any other leave type has no line about the law', async () => {
  const w = open('en', { id: 'lt-marriage', name: 'Marriage Leave', code: 'MARRIAGE', role: 'marriage' });
  await w.choose('event');
  expect(screen.queryByTestId('event-quota-legal')).toBeNull();
  expect(screen.getByTestId('event-quota-earlier-days')).toBeInTheDocument();
});

it('a lower figure than the law gives is accepted by the field, and is what the card posts', async () => {
  const w = open('en', PATERNITY);
  await w.choose('event');
  const days = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Days per event' });
  await w.user.type(days, '3');
  const form = days.closest('form')!;
  expect(form.checkValidity()).toBe(true);
  expect([...new FormData(form).entries()].map(([name, value]) => `${name}=${String(value)}`)).toEqual(expect.arrayContaining(['yearCycle=1', 'yearCycleValue=event', 'eventDaysPerEvent=3', 'eventMaxEvents=', 'eventMaxTotalDays=']));
});

it('"Days given earlier" goes when the change is saved and leaves its place; a page opened later never draws it', async () => {
  const w = open('en', { ...MATERNITY, yearCycleOverride: 'c2c' });
  await w.choose('event');
  expect(screen.getByTestId('event-quota-earlier-days')).not.toHaveAttribute('aria-hidden');
  w.stored({ yearCycleOverride: 'event', eventDaysPerEvent: 98 });
  const line = screen.getByTestId('event-quota-earlier-days');
  expect(line).toHaveAttribute('aria-hidden', 'true');
  expect(line).toHaveClass('invisible');
  expect(screen.getByTestId('event-quota-legal')).toBeInTheDocument();
  cleanup();
  open('en', { ...MATERNITY, yearCycleOverride: 'event', eventDaysPerEvent: 98 });
  expect(screen.queryByTestId('event-quota-earlier-days')).toBeNull();
  expect(screen.getByTestId('event-quota-legal')).toBeInTheDocument();
});

it('Replacement Leave: the reason follows the Follow RL Credit box as it is on the page, before anything is saved', async () => {
  const words = CATALOGUES.en.admin.followReplacementCredit;
  const w = open('en', {}, { follows: false, inUse: 1, companies: 1, tables: [], configurationHref: '/fictional', shows: { tables: true, earning: true, negativeBalance: true } });
  const box = () => screen.getByTestId<HTMLInputElement>('follow-rl-credit-box');
  expect(closed(await w.row('event'))).toBe(false);
  await w.user.keyboard('{Escape}');
  await w.user.click(box());
  const dialog = await screen.findByRole('alertdialog');
  await w.user.click(within(dialog).getByRole('button', { name: words.label }));
  expect(box().checked).toBe(true);
  expect([closed(await w.row('event')), described(await w.row('event'))]).toEqual([true, sub('en').yearTypeEventNotCredit]);
  // Pressing it does nothing; unticked again, it can be chosen.
  await w.choose('event');
  expect(screen.queryByTestId('event-quota-fields')).toBeNull();
  await w.user.keyboard('{Escape}');
  await act(async () => { box().click(); });
  expect(box().checked).toBe(false);
  await w.choose('event');
  expect(screen.getByTestId('event-quota-fields')).toBeInTheDocument();
});
