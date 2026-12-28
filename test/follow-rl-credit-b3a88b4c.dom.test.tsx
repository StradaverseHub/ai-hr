/**
 * Board b3a88b4c — "Follow RL Credit" on the screens, in all six languages where words are drawn.
 *
 *  - Leave Policy tab of Replacement Leave: the box is the first card; ticking asks first, with the four counts, and is only
 *    sent by the tab's one Save; Cancel leaves it as it was; unticking asks nothing.
 *  - A table that still gives days greys the box out, names the table and links to it.
 *  - The settings that have nothing to say are not drawn and post nothing; the leave cycle and the application rules stay.
 *  - Any other leave type, and an account without Replacement Credit, has the tab it always had.
 *  - Employee Assignment is a list for reading: company by company, with a link to where the choice is made.
 *  - My Leave says where the days come from, and that a waiting credit is not counted yet.
 * The rules behind them are proven against Postgres in test/follow-rl-credit-b3a88b4c.test.ts. Names are fictional.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => router,
  usePathname: () => '/admin/leave-config/policy',
  useSearchParams: () => new URLSearchParams(),
}));
const list = vi.hoisted(() => vi.fn());
vi.mock('../app/admin/leave-config/leave-credit/rules/actions', () => ({
  saveReplacementCreditSettingsAction: vi.fn(), setReplacementCreditInUseAction: vi.fn(), searchReplacementRequestSelectionAction: vi.fn(),
  saveReplacementRequestSelectionAction: vi.fn(), listReplacementRequestEmployeesAction: list, listReplacementCreditHistoryAction: vi.fn(),
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { ReplacementCreditAssignment, type ReplacementCreditAssignmentRow } from '../app/admin/leave-config/entitlement-tables/replacement-credit-assignment';
import type { CheckFollowReplacementCredit, ReplacementLeaveCardData } from '../app/admin/leave-config/types/follow-replacement-credit';
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { MyLeaveDashboard, type MyLeaveDashboardCard } from '../components/leave/my-leave-dashboard';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { RL, replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const CATALOGUES = Object.fromEntries(LOCALES.map((l) => [l, fillOrganisationCatalog(RAW[l], ORGANISATION_NAME_DEFAULTS[l])])) as unknown as Record<Locale, typeof en>;
const W = CATALOGUES.en.admin.followReplacementCredit;
const COUNTS = { eligible: 42, eligibleCompanies: 2, keeping: 3, leaving: 19, otherDays: 1 };

afterEach(() => { cleanup(); window.localStorage.clear(); });
beforeEach(() => { for (const f of Object.values(router)) f.mockReset(); list.mockReset(); });

/** Draws `node` with the application's words, and returns every message that was missing or could not be formatted. */
function draw(node: ReactNode, locale: Locale = 'en') {
  const errors: string[] = [];
  const view = render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never} onError={(e) => { errors.push(String(e.message ?? e)); }}>
      {node}
    </NextIntlClientProvider>,
  );
  return { ...view, errors };
}
const NOTHING_STORED = { tables: false, earning: false, negativeBalance: false, balanceSource: false };
const EVERYTHING = { tables: true, earning: true, negativeBalance: true, balanceSource: true };
const setup = (over: Partial<ReplacementLeaveCardData> = {}): ReplacementLeaveCardData => ({
  follows: false, inUse: 2, companies: 3, tables: [], configurationHref: '/admin/leave-config/leave-credit/rules', shows: NOTHING_STORED, ...over,
});
type Tab = { replacement?: ReplacementLeaveCardData | null; check?: CheckFollowReplacementCredit; save?: SaveLeaveTypeTab; view?: 'type' | 'policy' | 'application' };
const tab = ({ replacement = setup(), check, save, view = 'policy' }: Tab = {}) => (
  <LeaveTypeTabs
    type={replacementLeaveType()}
    sweep={{ leaveTypeName: 'Replacement Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [] }}
    orgAssignmentOptions={{}}
    balanceSourceOptions={[]}
    approvalReadoutSection={null}
    view={view}
    updateTypeAction={() => {}}
    setTypeRulesAction={() => {}}
    saveTabAction={save ?? vi.fn(async (input) => ({ ok: true as const, saved: input.cards.length }))}
    replacement={replacement}
    checkFollowAction={check ?? vi.fn(async () => ({ ok: true as const, counts: COUNTS }))}
  />
);
const theBox = () => screen.getByTestId<HTMLInputElement>('follow-rl-credit-box');
const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const markers = (root: HTMLElement) => [...root.querySelectorAll<HTMLInputElement>('form[data-tab-card] input[type="hidden"][value="1"]')].map((i) => i.name).filter((name) => name !== 'followRlCreditValue');

describe('the box on Leave Policy', () => {
  it.each(LOCALES)('%s — first card, with what it means, how many companies use it and the way there', async (locale) => {
    const { container, errors } = draw(tab(), locale);
    const card = screen.getByTestId('follow-replacement-credit');
    expect(container.querySelector('[data-step-section="entitlement"] section, [data-step-section="entitlement"] [data-testid="follow-replacement-credit"]')).toBe(card);
    expect(card.compareDocumentPosition(container.querySelector('[data-testid="step1-leave-cycle"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(theBox().checked).toBe(false);
    expect(within(card).getByTestId('follow-rl-credit-use').querySelector('a')!.getAttribute('href')).toBe('/admin/leave-config/leave-credit/rules');
    expect(card.textContent).not.toMatch(/\[\[|\{/);
    // The confirmation's own words, which only a tick draws.
    await click(theBox());
    const counts = await screen.findByTestId('follow-rl-credit-counts');
    expect([...counts.querySelectorAll('strong')].map((b) => b.textContent)).toEqual(['42', '3', '19', '1']);
    expect(counts.textContent).not.toMatch(/\[\[|\{/);
    expect(errors).toEqual([]);
  });

  it('ticking asks first; Cancel leaves it; the confirmed box is sent by the tab\'s own Save, and nothing before it', async () => {
    const save = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
    const check = vi.fn<CheckFollowReplacementCredit>(async () => ({ ok: true, counts: COUNTS }));
    draw(tab({ save, check }));
    expect(screen.getByTestId('follow-rl-credit-use').textContent).toContain('Used by 2 of 3 companies.');
    await click(theBox());
    expect(check).toHaveBeenCalledWith(RL);
    let dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(W.confirmTitle);
    expect(dialog.textContent).toContain('42 employees are eligible, in 2 companies.');
    expect(dialog.textContent).toContain('19 employees will no longer see Replacement Leave. They hold no days.');
    expect(dialog.textContent).toContain('1 employee holds days that did not come from a credit. Any such days stay.');
    expect(dialog.textContent).toContain(W.confirmConditions);
    await click(within(dialog).getByRole('button', { name: en.components.confirmSubmit.cancel }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(theBox().checked).toBe(false);
    const barSave = () => within(screen.getByTestId('tab-save-bar')).getByRole<HTMLButtonElement>('button', { name: en.admin.leave.save });
    expect(barSave().disabled, 'a cancelled tick changed nothing').toBe(true);

    await click(theBox());
    dialog = await screen.findByRole('alertdialog');
    await click(within(dialog).getByRole('button', { name: W.label }));
    expect(theBox().checked).toBe(true);
    expect(save).not.toHaveBeenCalled();
    await waitFor(() => expect(barSave().disabled).toBe(false));
    await click(barSave());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const [input] = save.mock.calls[0];
    expect(input.tab).toBe('policy');
    expect(input.cards.map((c) => c.kind)).toEqual(['type']);
    expect(Object.fromEntries((input.cards[0] as { entries: [string, string][] }).entries)).toEqual({ id: RL, name: 'Replacement Leave', followRlCredit: '1', followRlCreditValue: '1' });
  });

  it('a refusal of the question is said in a dialog and the box stays unticked, as when the answer never came', async () => {
    const check = vi.fn<CheckFollowReplacementCredit>().mockResolvedValueOnce({ ok: false, error: 'Fictional reason' }).mockRejectedValueOnce(new Error('offline'));
    draw(tab({ check }));
    for (const reason of ['Fictional reason', W.checkFailed]) {
      await click(theBox());
      const dialog = await screen.findByRole('alertdialog');
      expect(dialog.textContent).toContain(reason);
      await click(within(dialog).getByRole('button', { name: W.close }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(theBox().checked).toBe(false);
    }
  });

  it('a stored tick is taken off, and put back, without a question', async () => {
    const check = vi.fn<CheckFollowReplacementCredit>();
    draw(tab({ replacement: setup({ follows: true }), check }));
    expect(theBox().checked).toBe(true);
    await click(theBox());
    expect(theBox().checked).toBe(false);
    await click(theBox());
    expect(theBox().checked).toBe(true);
    expect(check).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it.each(LOCALES)('%s — a table that still gives days: the box is greyed out, the table is named and linked', (locale) => {
    const href = '/admin/leave-config/entitlement-tables?leaveType=x#table-1';
    const { errors } = draw(tab({ replacement: setup({ tables: [{ lineageId: 't1', name: 'Fictional RL Table', href }], shows: EVERYTHING }) }), locale);
    expect(theBox().disabled).toBe(true);
    const blocked = screen.getByTestId('follow-rl-credit-blocked');
    expect(blocked.textContent).toContain('Fictional RL Table');
    expect(blocked.querySelector('a')!.getAttribute('href')).toBe(href);
    expect(screen.getByTestId('follow-replacement-credit').textContent).toContain(CATALOGUES[locale].admin.followReplacementCredit.blockedNote);
    expect(screen.queryByTestId('follow-rl-credit-use')).toBeNull();
    expect(errors).toEqual([]);
  });
});

describe('what the tab draws of Replacement Leave\'s own settings', () => {
  // 4a310717 — the tables and carry forward are on the Entitlement Table step for every leave type.
  const HIDDEN = ['policy-earning', 'policy-negative-balance', 'policy-balance-source'];
  const GONE = ['step1-carry-forward', 'policy-tables'];
  const KEPT = ['step1-leave-cycle', 'policy-unpaid-leave'];
  /** 565e61c4 — how employees apply is on Application Rules, the same whether or not the box is ticked. */
  const APPLY = ['step1-application-limits', 'step1-duration-calculation', 'step1-application-timing', 'step1-application-fields'];
  const drawn = (ids: string[]) => ids.filter((id) => screen.queryByTestId(id) !== null);

  it('nothing stored, ticked or not: the settings of days are gone and post nothing; the cycle and unpaid leave stay', () => {
    const before = draw(tab({ replacement: null }));
    const full = markers(before.container);
    before.unmount();
    for (const follows of [true, false]) {
      const { container, unmount } = draw(tab({ replacement: setup({ follows }) }));
      expect(drawn(HIDDEN)).toEqual([]);
      expect(drawn(KEPT)).toEqual(KEPT);
      const posted = markers(container);
      expect(posted).toContain('followRlCredit');
      // Every marker of the full tab is either still posted, or belongs to a card that is gone; none is new but the box's.
      expect(posted.filter((name) => !full.includes(name))).toEqual(['followRlCredit']);
      expect(posted.length).toBeLessThan(full.length);
      for (const name of ['earningRendered', 'negativeBalance', 'balanceSource']) expect([name, full.includes(name), posted.includes(name)]).toEqual([name, true, false]);
      expect(container.querySelector('select[name="defaultTemplateLineageId"]')).toBeNull();
      expect(container.querySelectorAll('form[data-tab-card]')).toHaveLength(3);
      unmount();
    }
  });

  it('a table is still there: every card is drawn as before, with the box on top', () => {
    draw(tab({ replacement: setup({ shows: EVERYTHING, tables: [{ lineageId: 't1', name: 'Fictional RL Table', href: '#' }] }) }));
    expect(drawn(HIDDEN)).toEqual(HIDDEN);
    expect(drawn(KEPT)).toEqual(KEPT);
  });

  it('any other leave type, and an account without Replacement Credit: no box, and every card', () => {
    const { container } = draw(tab({ replacement: null }));
    expect(screen.queryByTestId('follow-replacement-credit')).toBeNull();
    expect(drawn(HIDDEN)).toEqual(HIDDEN);
    expect(drawn(GONE)).toEqual([]);
    expect(container.querySelectorAll('form[data-tab-card]')).toHaveLength(5);
  });

  it('Application Rules draws and posts the same for a leave type that follows Replacement Credit, one that does not, and any other', () => {
    const seen = [setup({ follows: true }), setup({ follows: false }), null].map((replacement) => {
      const { container, unmount } = draw(tab({ view: 'application', replacement }));
      expect(drawn(APPLY)).toEqual(APPLY);
      expect(screen.queryByTestId('follow-replacement-credit'), 'the box is on Leave Policy').toBeNull();
      const posted = markers(container);
      unmount();
      return posted;
    });
    expect(seen[0]!.length, 'non-vacuous').toBeGreaterThanOrEqual(14);
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[2]).toEqual(seen[0]);
  });

  it('"Who is eligible" says its conditions rest while the box is ticked, and says nothing otherwise', () => {
    const { unmount } = draw(tab({ view: 'type', replacement: setup({ follows: true }) }));
    expect(screen.getByTestId('eligibility-not-used').textContent).toContain(W.conditionsNotUsed);
    unmount();
    draw(tab({ view: 'type' }));
    expect(screen.queryByTestId('eligibility-not-used')).toBeNull();
  });
});

describe('Employee Assignment', () => {
  const saved = { source: 'saved', mode: 'named', criteria: {}, namedCount: 18, filtersAndNamed: false, otherCompanyOnly: false } as unknown as ReplacementCreditAssignmentRow['selection'];
  const ROWS: ReplacementCreditAssignmentRow[] = [
    { id: 'c1', name: 'Fictional Trading', inUse: true, requestsOn: true, selection: saved, eligible: 18, active: 64, href: '/rules?company=c1' },
    { id: 'c2', name: 'Fictional Services', inUse: true, requestsOn: false, selection: saved, eligible: 0, active: 20, href: '/rules?company=c2' },
    { id: 'c3', name: 'Fictional Holdings', inUse: false, requestsOn: false, selection: null, eligible: 0, active: 7, href: '/rules?company=c3' },
  ];

  it.each(LOCALES)('%s — one row a company, for reading: whom it selects, how many, and where to change it', (locale) => {
    const { errors, container } = draw(<ReplacementCreditAssignment rows={ROWS} filterFields={[]} />, locale);
    const words = CATALOGUES[locale].admin.followReplacementCredit.assignment;
    const row = (id: string) => screen.getByTestId(`replacement-credit-company-${id}`);
    expect(row('c1').textContent).toContain(words.inUse);
    expect(row('c2').textContent).toContain(words.requestsOff);
    expect(row('c3').textContent).toContain(words.nothing);
    expect(['c1', 'c2', 'c3'].map((id) => [row(id).querySelectorAll('button').length, row(id).querySelector('a')!.getAttribute('href')]))
      .toEqual([[1, '/rules?company=c1'], [0, '/rules?company=c2'], [0, '/rules?company=c3']]);
    expect([row('c1').querySelector('a')!.textContent, row('c3').querySelector('a')!.textContent]).toEqual([words.change, words.setUp]);
    // For reading only: nothing on this tab can be typed, ticked or sent.
    expect(container.querySelectorAll('form, input, select, textarea')).toHaveLength(0);
    expect(container.textContent).not.toMatch(/\[\[|\{/);
    expect(errors).toEqual([]);
  });

  it('"View list" asks for that company\'s employees', async () => {
    list.mockResolvedValue({ ok: true, value: { rows: [], more: false } });
    draw(<ReplacementCreditAssignment rows={ROWS} filterFields={[]} />);
    expect(screen.getByTestId('replacement-credit-company-c1').textContent).toContain('18 of 64');
    await click(within(screen.getByTestId('replacement-credit-company-c1')).getByRole('button'));
    await waitFor(() => expect(list).toHaveBeenCalledWith({ companyId: 'c1', after: null }));
    expect((await screen.findByRole('dialog')).textContent).toContain('Eligible employees: Fictional Trading');
  });
});

describe('My Leave', () => {
  const card = (over: Partial<MyLeaveDashboardCard>): MyLeaveDashboardCard => ({
    leaveTypeId: RL, leaveType: 'Replacement Leave', code: 'REPLACEMENT', color: null, icon: null, role: 'replacement', placement: 'primary', annualLeave: false,
    cycleStart: '2026-01-01', cycleEnd: '2026-12-31', asOf: '2026-12-31', isCurrentCycle: true, entitlement: 0, earnedSoFar: 0, taken: 0, pending: 0, balance: 0, canApplyFor: 0, remaining: 0,
    balanceIncludesLater: null, expiringSoon: null, hasEntitlement: false, takenOnly: false, entitlementStatus: 'no_entitlement_table', sharedBalance: null, essView: { available: true, taken: true },
    breakdown: null, ...over,
  } as MyLeaveDashboardCard);

  it.each(LOCALES)('%s — the card says the days come from approved credits, and that a waiting one is not counted yet', (locale) => {
    const words = CATALOGUES[locale].leave.myLeave;
    const { errors, unmount } = draw(<MyLeaveDashboard locale={locale} cards={[card({ fromCredits: true, pendingInLieu: 1 })]} />, locale);
    expect(screen.getByTestId('days-from-credits').textContent).toBe(words.fromCredits);
    expect(document.body.textContent).toContain('1.00');
    expect(document.body.textContent).toContain('0.00');
    expect(errors).toEqual([]);
    unmount();
    draw(<MyLeaveDashboard locale={locale} cards={[card({})]} />, locale);
    expect(screen.queryByTestId('days-from-credits'), 'not following: the card it always was').toBeNull();
  });
});
