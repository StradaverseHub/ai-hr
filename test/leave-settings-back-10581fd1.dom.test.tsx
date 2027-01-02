/**
 * Board 10581fd1 revision 4, part 1 — BACK TO LEAVE SETTINGS in the bar at the top of every step of a leave type. Real components,
 * shipping catalogues, fictional values.
 *
 *  §A it is the first control of the bar on every step, of a leave type with a balance and of a No Balance one, in the six
 *     languages; its full name is there however little of it is drawn; Previous Step and Next Step are gone;
 *  §B with something unsaved it asks first, on every step: Stay keeps the change, and once it is put back nothing is asked. 45febbb2: a
 *     table is open in a drawer over the page, so for its fields the way out is the drawer's own;
 *  §C Entitlement Table (part 2: its default table and an open table are cards of the one Save): what is a change and what is not;
 *  §D the draft of a new table, which no Save writes: its drawer asks in words of its own, and it is never unsaved beside other changes.
 *
 * What the question says and what its Save does: test/leave-one-save-10581fd1.dom.test.tsx.
 *
 * What it looks like: test/leave-config-workspace-10581fd1.browser.test.tsx. The real pages: …-rendered.test.ts.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
vi.mock('../app/admin/leave/entitlements/templates/actions', () => ({ setLeaveTypeDefaultTemplateAction: vi.fn(), updateEntitlementTemplateAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/create-actions', () => ({ checkNewEntitlementTableAction: vi.fn(), createEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', () => ({ searchEntitlementSelectionAction: vi.fn(), saveEntitlementSelectionAction: vi.fn(), listEntitlementSelectionSourcesAction: vi.fn(), listEntitlementTableEmployeesAction: vi.fn() }));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import { LeaveTypeUnsavedGuard } from '../components/leave-type-unsaved-guard';
import { LEAVE_SETTINGS_HREF } from '../packs/leave';
import { employeeCoverageHref, type LeaveTypeScreenView } from '../lib/leave-configuration-tabs';
import { addressNow, openAddress } from './helpers/address-store';
import { ANNUAL } from './helpers/entitlement-coverage-screens';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';
import { payItems } from './helpers/leave-pay-item-screens';
import { LEAVE_ID, NAME as LEAVE_NAME, OneLeaveType, OneSaveServer, STANDARD_TABLE, at, leaveLeaveType, openLeaveType, stepBox } from './helpers/leave-one-save-screen';

const RAW = { en, ms, zh, ta, th, vi: vi_ } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const LEAVE = en.admin.leave;
const noop = () => {};
/** Off `process.cwd()`: the jsdom project rewrites `import.meta.url` to an http URL. */
const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
/** The whole screen of a leave type, opened at an address. */
function screenAt(href: string, locale: Locale = 'en') {
  const server = new OneSaveServer(RAW[locale]);
  return <OneLeaveType server={server} {...openLeaveType(server, href)} />;
}

/** The links whose click the question let through. They go nowhere here. */
const followed: (string | null)[] = [];
const show = (node: ReactNode, locale: Locale = 'en', onError: (e: unknown) => void = noop) =>
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={RAW[locale] as never} onError={onError}>
      <div
        onClickCapture={(e) => {
          const link = (e.target as Element).closest('a');
          if (!link) return;
          followed.push(link.getAttribute('href'));
          e.preventDefault();
        }}
      >
        {node}
      </div>
    </NextIntlClientProvider>,
  );

const VIEWS = ['type', 'policy', 'application'] as const;
const tabs = (view: (typeof VIEWS)[number], noBalance = false) => (
  <LeaveTypeTabs
    type={replacementLeaveType({ id: ANNUAL.id, name: ANNUAL.name, role: null, entitlementType: noBalance ? 'none' : 'balance', paid: !noBalance })}
    sweep={{ leaveTypeName: ANNUAL.name, annualLeave: false, earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
    checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
    payItems={payItems()}
    view={view}
    updateTypeAction={noop}
    setTypeRulesAction={noop}
    saveTabAction={async (input) => ({ ok: true, saved: input.cards.length })}
  />
);
const bar = () => screen.getByTestId('tab-save-bar');
const back = (locale: Locale = 'en') => within(bar()).getByRole('link', { name: RAW[locale].leaveSettingsHub.back });

beforeEach(() => {
  followed.length = 0;
  openAddress(at('type'));
});
afterEach(() => leaveLeaveType());

describe('§A on every step', () => {
  const steps: [string, (locale: Locale) => ReactNode][] = [
    ...VIEWS.map((view): [string, () => ReactNode] => [view, () => tabs(view)]),
    ...VIEWS.map((view): [string, () => ReactNode] => [`${view} of a No Balance leave type`, () => tabs(view, true)]),
    ['entitlement tables', (locale) => screenAt(at('tables'), locale)],
  ];
  it.each(steps)('%s: the first control of the bar, by its full name in the six languages, and no other link', async (_step, screenOf) => {
    for (const locale of LOCALES) {
      const errors: unknown[] = [];
      const drawn = show(screenOf(locale), locale, (e) => errors.push(e));
      const link = back(locale);
      expect(link).toHaveAttribute('href', LEAVE_SETTINGS_HREF);
      expect(link.querySelector('[aria-hidden="true"]'), 'the arrow is not read out').toHaveTextContent(/^←$/);
      expect(within(bar()).getAllByRole('link')).toEqual([link]);
      expect(within(bar()).getAllByRole('button').map((b) => b.textContent)).toEqual([RAW[locale].admin.leave.discardChanges, RAW[locale].admin.leave.save]);
      // Left to right: the way back, what there is to say, the two that save.
      const says = screen.getByTestId('tab-save-says');
      expect(link.compareDocumentPosition(says) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      await userEvent.setup().tab();
      expect(link, `${locale}: the first stop of the Tab key`).toHaveFocus();
      expect(errors, locale).toEqual([]);
      drawn.unmount();
    }
  });

  it('opens Leave Settings with the keyboard, and asks nothing while nothing is changed', async () => {
    const user = userEvent.setup();
    show(<LeaveTypeUnsavedGuard>{tabs('application')}</LeaveTypeUnsavedGuard>);
    act(() => back().focus());
    await user.keyboard('{Enter}');
    expect(followed).toEqual([LEAVE_SETTINGS_HREF]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

const field = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
/** After React and the forms have answered what was done. */
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 30)); });
type User = ReturnType<typeof userEvent.setup>;
const retype = async (user: User, el: HTMLInputElement, value: string) => {
  await user.clear(el);
  if (value) await user.type(el, value);
};
const inStep = <T extends HTMLElement>(view: LeaveTypeScreenView, selector: string) => stepBox(view)!.querySelector<T>(selector)!;
const leaveName = () => inStep<HTMLInputElement>('type', 'input[name="name"]:not([type="hidden"])');
const negative = () => inStep<HTMLInputElement>('policy', '[data-testid="policy-negative-balance"] input[type="checkbox"]');
const notice = () => inStep<HTMLInputElement>('application', 'input[name="minAdvanceDays"]');
const nameOf = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Table Name *' });
/** The drawer's own way out, and the drawer once it has slid out. */
const cancel = () => screen.getByTestId('entitlement-drawer-cancel');
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const defaultTable = () => screen.getByTestId<HTMLSelectElement>('default-table-select');
const ranges = () => (JSON.parse(field<HTMLInputElement>('input[name="serviceBands"]').value) as unknown[]).length;
const TABLES = at('tables'), OPEN = at('tables', { editTemplate: STANDARD_TABLE });
/** Where, its address, what stands there, the change, what is there then, and the change put back by hand. */
const CHANGES: [string, string, () => unknown, (user: User) => Promise<unknown>, unknown, (user: User) => Promise<unknown>][] = [
  ['Basic Information', at('type'), () => leaveName().value, (user) => retype(user, leaveName(), 'Fictional Renamed Leave'), 'Fictional Renamed Leave', (user) => retype(user, leaveName(), LEAVE_NAME)],
  ['Leave Policy', at('policy'), () => negative().checked, (user) => user.click(negative()), true, (user) => user.click(negative())],
  ['Application Rules', at('application'), () => notice().value, (user) => retype(user, notice(), '7'), '7', (user) => retype(user, notice(), '3')],
  ['Entitlement Table: the default table', TABLES, () => defaultTable().value, (user) => user.selectOptions(defaultTable(), STANDARD_TABLE), STANDARD_TABLE, (user) => user.selectOptions(defaultTable(), '')],
  ['Entitlement Table: the name of a table', OPEN, () => nameOf().value, (user) => retype(user, nameOf(), 'Fictional Table'), 'Fictional Table', (user) => retype(user, nameOf(), 'Standard Table')],
  ['Entitlement Table: one more range', OPEN, ranges, (user) => user.click(screen.getByRole('button', { name: en.admin.entitlementTemplates.bandAdd })), 2,
    (user) => user.click(screen.getAllByRole('button', { name: new RegExp(en.admin.entitlementTemplates.bandRemove) }).at(-1)!)],
];
const question = () => screen.findByRole('alertdialog', { name: `Save your changes to ${LEAVE_NAME}?` });
const warnsOnClose = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe('§B with something unsaved it asks first', () => {
  it.each(CHANGES)('%s', async (where, address, shown, change, now, putBack) => {
    const user = userEvent.setup();
    show(screenAt(address));
    await settle();
    const inDrawer = address === OPEN;
    const leave = () => user.click(inDrawer ? cancel() : back());
    const stored = shown();
    expect(stored).not.toBe(now);
    expect(warnsOnClose(), 'nothing is changed yet').toBe(false);

    await change(user);
    await settle();
    expect(shown()).toBe(now);
    await leave();
    const dialog = within(inDrawer ? await screen.findByRole('alertdialog', { name: LEAVE.workspaceCloseTableTitle }) : await question());
    expect(dialog.getByText(inDrawer ? LEAVE.workspaceCloseTableDescription : `Not saved yet: ${where.split(':')[0]}.`)).toBeVisible();
    await user.click(dialog.getByRole('button', { name: LEAVE.workspaceLeaveUnsavedStay }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(shown(), 'Stay keeps the change').toBe(now);
    expect(followed, 'and the page').toEqual([]);
    expect(warnsOnClose(), 'closing the tab is asked about by the browser').toBe(true);

    await putBack(user);
    await settle();
    expect(shown()).toEqual(stored);
    await leave();
    expect(screen.queryByRole('alertdialog'), 'nothing is unsaved any more').toBeNull();
    if (inDrawer) {
      await closed();
      expect(addressNow()).toEqual({ view: 'tables' });
      await user.click(back());
    }
    expect(followed).toEqual([LEAVE_SETTINGS_HREF]);
    expect(warnsOnClose()).toBe(false);
  });
});

describe('§C Entitlement Table', () => {
  it('going through the fields is no change', async () => {
    const user = userEvent.setup();
    show(screenAt(OPEN));
    await settle();
    await user.click(nameOf());
    for (let i = 0; i < 6; i++) await user.tab();
    await user.click(cancel());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await closed();
    await user.click(defaultTable());
    await settle();
    await user.click(back());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(followed).toEqual([LEAVE_SETTINGS_HREF]);
  });

  it('two changes: one put back leaves the other asked about', async () => {
    const user = userEvent.setup();
    show(screenAt(OPEN));
    await settle();
    await user.click(screen.getByRole('button', { name: en.admin.entitlementTemplates.bandAdd }));
    await retype(user, nameOf(), 'Fictional Table');
    await settle();
    await user.click(screen.getAllByRole('button', { name: new RegExp(en.admin.entitlementTemplates.bandRemove) }).at(-1)!);
    await settle();
    expect([ranges(), warnsOnClose()], 'the table is still changed').toEqual([1, true]);
    await retype(user, nameOf(), 'Standard Table');
    await settle();
    expect(warnsOnClose()).toBe(false);
  });

  it('a figure changes the list below it and loses nothing, so nothing is asked', async () => {
    const user = userEvent.setup();
    show(screenAt(TABLES));
    await user.selectOptions(defaultTable(), STANDARD_TABLE);
    await settle();
    await user.click(screen.getByTestId('coverage-card-uncovered'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(followed).toEqual([employeeCoverageHref(LEAVE_ID, { status: 'uncovered' })]);
    expect(addressNow()).toEqual({ view: 'tables', coverage: '1', status: 'uncovered' });
    expect(defaultTable()).toHaveValue(STANDARD_TABLE);
    await user.click(back());
    await question();
  });

  it('one page has the question around the leave type, and the form of a table is only there: nowhere else can one be changed unasked', () => {
    const page = read('app/admin/leave-config/types/page.tsx');
    expect(page.match(/<LeaveTypeUnsavedGuard key=\{type\.id\} name=\{type\.name\}>/g)).toHaveLength(1);
    expect(page.indexOf('<LeaveTypeUnsavedGuard')).toBeLessThan(page.indexOf('<LeaveTypeScreen\n'));
    expect(read('app/admin/leave-config/entitlement-tables/page.tsx')).not.toContain('LeaveTypeUnsavedGuard');
    const block = read('app/admin/leave/entitlements/templates/entitlement-tables-block.tsx');
    expect(block).not.toMatch(/updateEntitlementTemplateAction|EntitlementSaveModeSubmit/);
    expect(block.match(/<TableDrawer\b/g)).toHaveLength(1);
    expect(block).toContain('drawStep && step && scopedType && stepList ? (\n      <TableDrawer');
    expect(read('app/admin/leave-config/entitlement-tables/table-drawer.tsx')).toContain('<TabCardForm kind="table"');
  });
});

describe('§D a new table that is not created yet', () => {
  const NEW = at('tables', { newTable: '1' });
  const newName = () => field<HTMLInputElement>('[data-testid="entitlement-create-basic"] input[name="name"]');
  const cancelNew = () => screen.getByTestId('entitlement-create-cancel');

  it('a blank form asks nothing; with something typed closing it asks once, in words of its own', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const drawn = show(screenAt(NEW));
    await settle();
    await user.click(newName());
    await user.click(cancelNew());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await closed();
    expect(addressNow()).toEqual({ view: 'tables' });
    await user.click(back());
    expect(followed).toEqual([LEAVE_SETTINGS_HREF]);
    drawn.unmount();

    show(screenAt(NEW));
    await settle();
    await user.type(newName(), 'Fictional New Table');
    await settle();
    await user.click(cancelNew());
    const asked = await screen.findByRole('alertdialog', { name: LEAVE.workspaceDropDraftTitle });
    expect(asked).toHaveTextContent(LEAVE.workspaceDropDraftDescription);
    await user.click(within(asked).getByRole('button', { name: LEAVE.workspaceLeaveUnsavedStay }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect([newName().value, addressNow()], 'staying keeps the page and the draft').toEqual(['Fictional New Table', { view: 'tables', newTable: '1' }]);
    expect(confirm, 'and not in a second question of the browser').not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('it is never unsaved beside another change: with one, its drawer does not open, and while it is open nothing behind it can be changed', async () => {
    const user = userEvent.setup();
    const drawn = show(screenAt(NEW));
    await settle();
    await user.type(newName(), 'Fictional New Table');
    expect([defaultTable().closest('[aria-hidden="true"]') !== null, document.body.style.pointerEvents]).toEqual([true, 'none']);
    drawn.unmount();

    show(screenAt(TABLES));
    await user.selectOptions(defaultTable(), STANDARD_TABLE);
    await settle();
    // By the address too, as the browser's Forward does.
    act(() => window.history.pushState(null, '', NEW));
    await settle();
    const asked = await screen.findByRole('alertdialog', { name: en.admin.leaveConfigTypes.saveBar.saveFirst.title });
    expect([screen.queryByRole('dialog'), addressNow()]).toEqual([null, { view: 'tables' }]);
    await user.click(within(asked).getByRole('button', { name: en.common.cancel }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(defaultTable()).toHaveValue(STANDARD_TABLE);
    await user.click(back());
    expect(await question()).toHaveTextContent('Not saved yet: Entitlement Table.');
  });
});
