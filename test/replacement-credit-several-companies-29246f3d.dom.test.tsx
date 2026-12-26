/**
 * Board 29246f3d stage 2, plan point 5, in the browser: Replacement Credit Configuration opened for several companies. The
 * server actions are stand-ins; what is checked is what the page shows and what it SENDS.
 *
 *  - every setting shows the value the companies share, or "Different" with what each of them has;
 *  - only what HR changed is sent, after a box that names each company with its old value and the new one;
 *  - nothing is sent before the confirmation, by a cancelled one, or while a value does not suit one of the companies;
 *  - the companies that do not use it are named apart and start together, saying where employees may ask again at once;
 *  - who may ask is left to one company at a time, with a link to each.
 * The service is proven in test/replacement-credit-several-companies-29246f3d.test.ts, and that nothing moves in
 * test/replacement-credit-several-companies-29246f3d.browser.test.tsx. Names are examples only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const PATH = '/admin/leave-config/leave-credit/rules';
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/leave-config/leave-credit/rules', useSearchParams: () => new URLSearchParams() }));
const actions = vi.hoisted(() => ({ saveReplacementCreditCompaniesAction: vi.fn(), setReplacementCreditInUseAction: vi.fn(), listReplacementCreditHistoryAction: vi.fn() }));
vi.mock('../app/admin/leave-config/leave-credit/rules/actions', () => actions);

import { ReplacementCreditSeveralCompanies, type ReplacementCreditSeveralCompaniesProps } from '../app/admin/leave-config/leave-credit/rules/several-companies';
import type { ReplacementCreditSettings } from '../lib/replacement-credit-settings';

const messages = fillOrganisationCatalog(en, ORGANISATION_NAME_DEFAULTS.en) as unknown as typeof en;
const words = messages.admin.replacementCreditConfig;
const SETTINGS: ReplacementCreditSettings = {
  accrualBasis: 'hours_worked', extendedHoursEnabled: true, extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0,
  allowFirstScheduleEligible: false, expiryBasis: 'approval_date', expiryUnit: 'months', expiryDays: 90, expiryMonths: 3, expiryFixedDay: null, expiryFixedMonth: null, onExpiry: 'lapse',
  employeeRequestEnabled: true,
};
const NAMES = ['Cendana Holdings', 'Meranti Retail', 'Seraya Engineering', 'Jati Foods', 'Keruing Trading'];
const group = (...over: Partial<ReplacementCreditSettings>[]) => over.map((o, i) => ({ id: `c${i + 1}`, name: NAMES[i], version: 'v1', settings: { ...SETTINGS, ...o } }));
/** The picture HR approved: 8, 7.5 and 8 hours for a full day, a break of 0, 1 and 0. */
const THREE = group({ extendedBreakMinutes: 0 }, { extendedFullDayMinutes: 450, extendedBreakMinutes: 60 }, { extendedBreakMinutes: 0 });
const tree = (over: Partial<ReplacementCreditSeveralCompaniesProps> = {}) => {
  const inUse = over.inUse ?? THREE;
  const notInUse = over.notInUse ?? [];
  return (
    <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={messages as never}>
      <ReplacementCreditSeveralCompanies
        title="Replacement Credit Configuration" description="What a credit is worth." map={null}
        companies={[...inUse.map((c) => ({ id: c.id, name: c.name, inUse: true })), ...notInUse.map((c) => ({ id: c.id, name: c.name, inUse: false })), { id: 'other', name: 'Resak Services', inUse: true }]}
        {...over} inUse={inUse} notInUse={notInUse}
      />
    </NextIntlClientProvider>
  );
};
const box = <T extends HTMLElement = HTMLInputElement>(name: string) => document.querySelector<T>(`form [name="${name}"]`)!;
const type = (name: string, value: string) => fireEvent.change(box(name), { target: { value } });
const described = (name: string) => box(name).getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)!.textContent);
const under = (name: string) => described(name).at(-1);
const labelOf = (name: string) => document.querySelector(`label[for="${box(name).id}"]`)!.textContent;
const choices = (name: string) => [...box<HTMLSelectElement>(name).options].map((o) => o.textContent);
const press = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const bar = () => within(screen.getByTestId('replacement-credit-bar'));
const saveButton = () => bar().getByRole<HTMLButtonElement>('button', { name: /^Save in/ });
const status = () => screen.getByTestId('replacement-credit-status').textContent;
const summary = (section: string) => screen.getByTestId(`replacement-credit-summary-${section}`).textContent;
const dialog = () => screen.findByRole('alertdialog');
const plan = () => [...screen.getByTestId('replacement-credit-plan').children].map((line) => [line.querySelector('p')!.textContent, ...[...line.querySelectorAll('li')].map((li) => li.textContent)]);
const sent = () => actions.saveReplacementCreditCompaniesAction.mock.calls.at(-1)![0] as { versions: unknown[]; changes: Partial<ReplacementCreditSettings> };
/** Save, and confirm the box that names the companies. */
const saveAll = async () => {
  await press(saveButton());
  await press(within(await dialog()).getByRole('button', { name: words.save }));
};

beforeEach(() => {
  for (const f of [...Object.values(actions), ...Object.values(router)]) f.mockReset();
  let n = 1;
  actions.saveReplacementCreditCompaniesAction.mockImplementation(async (input: { versions: { companyId: string }[] }) => ({ ok: true, versions: input.versions.map(({ companyId }) => ({ companyId, version: `v${n + 1}` })), warning: (n++, null) }));
  actions.setReplacementCreditInUseAction.mockResolvedValue({ ok: true });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('what the page shows', () => {
  it('one value where the companies agree, "Different" with each company\'s value where they do not', () => {
    render(tree());
    expect(screen.getByText('Changes are saved in all 3 companies you chose.')).toBeTruthy();
    expect(within(screen.getByTestId('replacement-credit-company')).getByRole('button').textContent).toBe('3 companies');
    expect([box('extendedHalfDayMinutes').value, under('extendedHalfDayMinutes')]).toEqual(['4', 'The same in all 3 companies']);
    expect([box('extendedFullDayMinutes').value, ...described('extendedFullDayMinutes')]).toEqual(['', 'Different', 'hours', 'Cendana Holdings 8, Meranti Retail 7.5, Seraya Engineering 8']);
    expect(['conversion', 'expiry', 'requests'].map(summary)).toEqual(['Different in these companies', '3 months from Approval Date, then forfeited', 'On in all 3 companies']);
    expect([status(), saveButton().disabled, saveButton().textContent]).toEqual([words.noChanges, true, 'Save in 3 companies']);
  });

  it('a switch is a list with On and Off, and "Different" only while they differ', () => {
    render(tree({ inUse: group({ extendedHoursEnabled: true }, { extendedHoursEnabled: false }) }));
    expect(choices('extendedHoursEnabled')).toEqual(['Different', 'On', 'Off']);
    expect([box('extendedHoursEnabled').value, under('extendedHoursEnabled')]).toEqual(['', 'Cendana Holdings: On, Meranti Retail: Off']);
    expect(choices('employeeRequestEnabled')).toEqual(['On', 'Off']);
    expect(choices('onExpiry')).toEqual([en.admin.replacementLeave.expiryConvertToPay, 'Forfeited']);
  });

  it('more than three companies: the lowest and the highest, or how many have which', () => {
    render(tree({ inUse: group({ extendedBreakMinutes: 30 }, { extendedBreakMinutes: 120 }, { extendedBreakMinutes: 60 }, { onExpiry: 'convert_to_pay' }, {}) }));
    expect(under('extendedBreakMinutes')).toBe('From 0 to 2');
    expect(under('onExpiry')).toMatch(/^Forfeited: 4 companies, .+: 1 company$/);
  });

  it('companies that count in different units: what each has, and the unit first', async () => {
    render(tree({ inUse: group({}, { expiryUnit: 'days', expiryDays: 60 }, { expiryUnit: 'fixed_date', expiryFixedDay: 31, expiryFixedMonth: 12 }) }));
    const place = screen.getByLabelText(words.unitFirstLabel) as HTMLInputElement;
    expect([place.disabled, place.value]).toEqual([true, 'Different']);
    expect(document.getElementById(place.getAttribute('aria-describedby')!)!.textContent).toMatch(/^Cendana Holdings: 3 months, Meranti Retail: 60 days, Seraya Engineering: 31 Dec\w*\. Choose one unit/);
    expect(summary('expiry')).toBe('Different in these companies');
    // Days: the companies store different numbers of days, so HR types one.
    type('expiryUnit', 'days');
    expect([box('expiryDays').value, ...described('expiryDays')]).toEqual(['', 'Different', 'From 1 to 730']);
    await press(saveButton());
    expect([screen.getByTestId('replacement-credit-note').textContent, box('expiryDays').getAttribute('aria-invalid')]).toEqual([words.errorCheckBoxes, 'true']);
    type('expiryDays', '60');
    await press(saveButton());
    await dialog();
    expect(plan().map((l) => l.slice(1))).toEqual([
      ['Cendana Holdings: was Months', 'Meranti Retail: already Days', 'Seraya Engineering: was Fixed calendar date'],
      ['Cendana Holdings: was —', 'Meranti Retail: already 60', 'Seraya Engineering: was —'],
    ]);
  });

  it('who may ask is chosen one company at a time, with a link to each', () => {
    render(tree());
    const section = screen.getByTestId('replacement-credit-section-requests');
    fireEvent.click(within(section).getAllByRole('button')[0]);
    const links = within(within(section).getByTestId('replacement-credit-one-at-a-time')).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual(THREE.map((c) => [c.name, `${PATH}?company=${c.id}`]));
    expect(screen.queryByTestId('replacement-credit-stop'), 'Stop is one company at a time').toBeNull();
    expect(screen.queryByTestId('replacement-credit-history-open')).toBeNull();
  });
});

describe('one save for all of them', () => {
  it('sends only what HR changed, after a box that names each company with its old value', async () => {
    render(tree());
    type('extendedBreakMinutes', '0.5');
    expect([box('extendedBreakMinutes').value, under('extendedBreakMinutes'), labelOf('extendedBreakMinutes')]).toEqual(['0.5', 'Changed. Was different. 0.5 hours is 30 minutes', `${en.admin.replacementLeave.extendedBreak}Changed`]);
    expect(status()).toBe('1 unsaved change for 3 companies.');
    await press(saveButton());
    const asked = await dialog();
    expect(actions.saveReplacementCreditCompaniesAction, 'nothing is sent before the confirmation').not.toHaveBeenCalled();
    expect(asked.textContent).toContain('Save in 3 companies?');
    expect(plan()).toEqual([['Break after shift end becomes 0.5 hours.', 'Cendana Holdings: was 0 hours', 'Meranti Retail: was 1 hour', 'Seraya Engineering: was 0 hours']]);
    expect(asked.textContent).toContain(words.saveNote);
    await press(within(asked).getByRole('button', { name: words.cancel }));
    expect([actions.saveReplacementCreditCompaniesAction.mock.calls.length, status()]).toEqual([0, '1 unsaved change for 3 companies.']);
    await saveAll();
    expect(sent()).toEqual({ versions: THREE.map((c) => ({ companyId: c.id, version: 'v1' })), changes: { extendedBreakMinutes: 30 } });
    expect([status(), under('extendedBreakMinutes'), saveButton().disabled]).toEqual([words.saved, 'The same in all 3 companies', true]);
    // The page below the frame is drawn again; the frame is not. The next save names the new versions.
    expect([router.replace.mock.calls.length, router.refresh.mock.calls.length]).toEqual([1, 0]);
    type('onExpiry', 'convert_to_pay');
    await saveAll();
    expect(sent()).toEqual({ versions: THREE.map((c) => ({ companyId: c.id, version: 'v2' })), changes: { onExpiry: 'convert_to_pay' } });
  });

  it('a value put back, or emptied where they differ, is no change', () => {
    render(tree());
    type('extendedHalfDayMinutes', '5');
    type('extendedHalfDayMinutes', '4.0');
    type('extendedFullDayMinutes', '9');
    expect(status()).toBe('1 unsaved change for 3 companies.');
    type('extendedFullDayMinutes', '');
    expect([described('extendedFullDayMinutes')[0], status()]).toEqual(['Different', words.noChanges]);
    type('employeeRequestEnabled', 'off');
    expect([status(), summary('requests'), under('employeeRequestEnabled')]).toEqual(['1 unsaved change for 3 companies.', 'Off in all 3 companies', 'Changed. Was On.']);
    fireEvent.click(bar().getByRole('button', { name: words.cancel }));
    expect([status(), box('employeeRequestEnabled').value]).toEqual([words.noChanges, 'on']);
  });

  it('a value that does not suit one of the companies is refused by name before anything is sent', async () => {
    render(tree({ inUse: group({}, { extendedHalfDayMinutes: 420 }, {}) }));
    type('extendedFullDayMinutes', '6');
    await press(saveButton());
    expect(screen.getByTestId('replacement-credit-note').textContent).toBe('Nothing was saved, because these settings do not suit Meranti Retail. Correct the boxes marked in red.');
    expect([box('extendedFullDayMinutes').getAttribute('aria-invalid'), under('extendedFullDayMinutes')]).toEqual(['true', words.limitsOrder]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(actions.saveReplacementCreditCompaniesAction).not.toHaveBeenCalled();
  });

  it('a refusal by the service keeps what HR typed; newer settings of a company never overwrite it', async () => {
    const view = render(tree());
    actions.saveReplacementCreditCompaniesAction.mockResolvedValueOnce({ ok: false, error: 'Someone else changed the settings of Meranti Retail' });
    type('extendedGraceMinutes', '0.25');
    await saveAll();
    expect([screen.getByTestId('replacement-credit-note').textContent, box('extendedGraceMinutes').value]).toEqual(['Someone else changed the settings of Meranti Retail', '0.25']);
    // The page is drawn again with what that person saved: the break is the same everywhere now, HR's own change stays.
    view.rerender(tree({ inUse: THREE.map((c) => (c.id === 'c2' ? { ...c, version: 'v9', settings: { ...c.settings, extendedBreakMinutes: 0 } } : c)) }));
    expect([box('extendedGraceMinutes').value, box('extendedBreakMinutes').value, status()]).toEqual(['0.25', '0', '1 unsaved change for 3 companies.']);
    await saveAll();
    expect(sent()).toEqual({ versions: [{ companyId: 'c1', version: 'v1' }, { companyId: 'c2', version: 'v9' }, { companyId: 'c3', version: 'v1' }], changes: { extendedGraceMinutes: 15 } });
  });

  it('what HR changes while a save runs stays, as a new unsaved change', async () => {
    let finish = (_: unknown) => {};
    actions.saveReplacementCreditCompaniesAction.mockImplementation(() => new Promise((r) => { finish = r; }));
    render(tree());
    type('extendedBreakMinutes', '1');
    await saveAll();
    expect([status(), saveButton().disabled]).toEqual([words.saving, true]);
    type('extendedGraceMinutes', '0.25');
    await act(async () => { finish({ ok: true, versions: THREE.map((c) => ({ companyId: c.id, version: 'v2' })), warning: null }); });
    expect([box('extendedBreakMinutes').value, under('extendedBreakMinutes'), box('extendedGraceMinutes').value, status()]).toEqual(['1', 'The same in all 3 companies', '0.25', '1 unsaved change for 3 companies.']);
  });

  it('a fixed calendar date: both halves or none, and one line in the confirmation', async () => {
    render(tree({ inUse: group({ expiryUnit: 'fixed_date', expiryFixedDay: 30, expiryFixedMonth: 6 }, { expiryUnit: 'fixed_date', expiryFixedDay: 15, expiryFixedMonth: 9 }) }));
    expect([box('expiryFixedDay').value, box('expiryFixedMonth').value]).toEqual(['', '']);
    type('expiryFixedDay', '31');
    await press(saveButton());
    expect(under('expiryFixedDay')).toBe(words.fixedDateBoth);
    type('expiryFixedMonth', '2');
    expect(under('expiryFixedDay')).toBe(words.fixedDateBad);
    type('expiryFixedMonth', '12');
    expect(status()).toBe('1 unsaved change for 2 companies.');
    await saveAll();
    expect(sent().changes).toEqual({ expiryFixedDay: 31, expiryFixedMonth: 12 });
  });
});

describe('the companies that do not use it', () => {
  const OFF = [{ id: 'n1', name: 'Jati Foods', requestsOn: false }, { id: 'n2', name: 'Keruing Trading', requestsOn: true }];

  it('are named apart and start together, after a box that names them and where employees may ask at once', async () => {
    render(tree({ notInUse: OFF }));
    expect(screen.getByText('Changes are saved only in the 3 companies you chose that already use Replacement Credit.')).toBeTruthy();
    const card = screen.getByTestId('replacement-credit-not-in-use');
    expect(card.textContent).toContain('Not in use: Jati Foods, Keruing Trading');
    await press(within(card).getByRole('button', { name: words.start }));
    const asked = await dialog();
    expect(asked.textContent).toContain('Start using Replacement Credit in 2 companies?');
    expect([...within(asked).getByTestId('replacement-credit-starting').children].map((li) => li.textContent)).toEqual(['Jati Foods', 'Keruing Trading']);
    expect(asked.textContent).toContain('Employee requests were on before in Keruing Trading, so employees there may ask again straight away.');
    expect(actions.setReplacementCreditInUseAction).not.toHaveBeenCalled();
    await press(within(asked).getByRole('button', { name: words.start }));
    expect(actions.setReplacementCreditInUseAction.mock.calls).toEqual([[{ companyIds: ['n1', 'n2'], inUse: true }]]);
    expect(router.replace).toHaveBeenCalledTimes(1);
  });

  it('only they were ticked: no settings and no Save, and a refusal is said on the card', async () => {
    actions.setReplacementCreditInUseAction.mockResolvedValue({ ok: false, error: 'Choose a company you manage.' });
    render(tree({ inUse: [], notInUse: OFF.slice(0, 2).map((c) => ({ ...c, requestsOn: false })) }));
    expect([screen.queryByTestId('replacement-credit-bar'), document.querySelector('form')]).toEqual([null, null]);
    await press(screen.getByTestId('replacement-credit-start'));
    const asked = await dialog();
    expect(asked.textContent).not.toContain('Employee requests were on');
    await press(within(asked).getByRole('button', { name: words.start }));
    expect(within(screen.getByTestId('replacement-credit-not-in-use')).getByRole('alert').textContent).toBe('Choose a company you manage.');
  });
});

describe('the company list', () => {
  const list = () => within(screen.getByTestId('replacement-credit-company'));
  const trigger = () => list().getAllByRole('button')[0];
  const ticked = () => list().getAllByRole<HTMLInputElement>('checkbox').filter((c) => c.checked).length;
  const show = () => list().getByRole<HTMLButtonElement>('button', { name: words.companyShow });

  it('ticks open nothing until Show; Select all, Clear, search and the mark are there; closing puts the ticks back', () => {
    render(tree({ notInUse: [{ id: 'n1', name: 'Jati Foods', requestsOn: false }] }));
    fireEvent.click(trigger());
    expect(ticked()).toBe(4);
    expect(list().getByRole('checkbox', { name: /Jati Foods/ }).closest('label')!.textContent).toBe('Jati FoodsNot in use');
    fireEvent.click(list().getByRole('button', { name: words.companyClear }));
    expect([ticked(), show().disabled]).toEqual([0, true]);
    fireEvent.click(list().getByRole('checkbox', { name: /Resak/ }));
    expect(router.push).not.toHaveBeenCalled();
    fireEvent.mouseDown(document.body);
    fireEvent.click(trigger());
    expect(ticked(), 'closed without Show').toBe(4);
    fireEvent.click(list().getByRole('checkbox', { name: /Jati/ }));
    fireEvent.click(show());
    expect(router.push).toHaveBeenLastCalledWith(`${PATH}?company=c1&company=c2&company=c3`, { scroll: false });
    fireEvent.click(trigger());
    fireEvent.click(list().getByRole('button', { name: words.companySelectAll }));
    fireEvent.click(show());
    expect(router.push).toHaveBeenLastCalledWith(`${PATH}?company=all`, { scroll: false });
  });
});
