/**
 * Board 10581fd1 revision 4, part 1 — BACK TO LEAVE SETTINGS in the bar at the top of every step of a leave type. Real components,
 * shipping catalogues, fictional values.
 *
 *  §A it is the first control of the bar on every step, of a leave type with a balance and of a No Balance one, in the six
 *     languages; its full name is there however little of it is drawn; Previous Step and Next Step are gone;
 *  §B with something unsaved it asks first, on every step: Stay keeps the change, and once it is put back nothing is asked;
 *  §C Entitlement Table, whose forms have a Save of their own: which changes are reported, and what is let through;
 *  §D a new table that is not created yet (1472380d) asks with a question of its own: that one alone, and once.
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
vi.mock('../app/admin/leave/entitlements/templates/actions', () => ({ setLeaveTypeDefaultTemplateAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/create-actions', () => ({ checkNewEntitlementTableAction: vi.fn(), createEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', () => ({ searchEntitlementSelectionAction: vi.fn(), saveEntitlementSelectionAction: vi.fn(), listEntitlementSelectionSourcesAction: vi.fn(), listEntitlementTableEmployeesAction: vi.fn() }));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { CoverageCards } from '../app/admin/leave-config/entitlement-tables/coverage-cards';
import { CreateTable } from '../app/admin/leave-config/entitlement-tables/create-table';
import { DefaultTableRow } from '../app/admin/leave-config/entitlement-tables/default-table-row';
import { ReportUnsavedForm } from '../app/admin/leave-config/entitlement-tables/report-unsaved-form';
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import { NoSaveBar } from '../app/admin/leave-config/types/tab-save';
import { LeaveTypeUnsavedGuard } from '../components/leave-type-unsaved-guard';
import { EntitlementBandsEditor } from '../components/leave/entitlement-bands-editor';
import { LEAVE_SETTINGS_HREF } from '../packs/leave';
import { employeeCoverageHref } from '../lib/leave-configuration-tabs';
import { addressNow, openAddress } from './helpers/address-store';
import { ANNUAL, COVERAGE_PATH, TABLES } from './helpers/entitlement-coverage-screens';
import { createProps } from './helpers/entitlement-create-screens';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';
import { payItems } from './helpers/leave-pay-item-screens';

const RAW = { en, ms, zh, ta, th, vi: vi_ } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const LEAVE = en.admin.leave;
const noop = () => {};
/** Off `process.cwd()`: the jsdom project rewrites `import.meta.url` to an http URL. */
const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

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
    sweep={{ leaveTypeName: ANNUAL.name, annualSwitch: 'off', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
    checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
    payItems={payItems()}
    view={view}
    updateTypeAction={noop}
    setTypeRulesAction={noop}
    saveTabAction={async (input) => ({ ok: true, saved: input.cards.length })}
  />
);
const BANDS = [{ fromYears: '0', toYears: '', days: '18.00', carryForwardDays: '', maxBalanceDays: '' }];
/** A table's form as the page draws it: a field that keeps its own text, the ranges, which are held by React, and its own Save. */
const tableForm = (
  <form data-testid="table-form" onSubmit={(e) => e.preventDefault()}>
    <input aria-label="Table name" name="name" defaultValue="Standard Table" />
    <EntitlementBandsEditor initial={BANDS} maxBands={20} />
    <ReportUnsavedForm name="entitlement-table" />
  </form>
);
const entitlementTable = (
  <>
    <NoSaveBar says={en.admin.entitlementCoverage.eachTableSaves} />
    <CoverageCards typeId={ANNUAL.id} figures={{ covered: 4, uncovered: 1, review: 0, tables: 2 }} />
    <DefaultTableRow leaveTypeId={ANNUAL.id} returnFields={null} tables={TABLES} saved={null} />
    {tableForm}
  </>
);
const bar = () => screen.getByTestId('tab-save-bar');
const back = (locale: Locale = 'en') => within(bar()).getByRole('link', { name: RAW[locale].leaveSettingsHub.back });

beforeEach(() => {
  followed.length = 0;
  openAddress(COVERAGE_PATH);
});

describe('§A on every step', () => {
  const steps: [string, () => ReactNode][] = [
    ...VIEWS.map((view): [string, () => ReactNode] => [view, () => tabs(view)]),
    ...VIEWS.map((view): [string, () => ReactNode] => [`${view} of a No Balance leave type`, () => tabs(view, true)]),
    ['entitlement tables', () => <NoSaveBar says="Fictional words" />],
    ['entitlement tables, with nothing to say', () => <NoSaveBar />],
  ];
  it.each(steps)('%s: the first control of the bar, by its full name in the six languages, and no other link', async (_step, screenOf) => {
    for (const locale of LOCALES) {
      const errors: unknown[] = [];
      const drawn = show(screenOf(), locale, (e) => errors.push(e));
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
const NAME = 'input[name="name"]:not([type="hidden"])';
const NEGATIVE = '[data-testid="policy-negative-balance"] input[type="checkbox"]';
const NOTICE = 'input[name="minAdvanceDays"]';
const nameOf = () => screen.getByRole('textbox', { name: 'Table name' }) as HTMLInputElement;
const defaultTable = () => screen.getByTestId('default-table-select') as HTMLSelectElement;
const ranges = () => (JSON.parse(field<HTMLInputElement>('input[name="serviceBands"]').value) as unknown[]).length;
/** Where, what stands there, the change, what is there then, and the change put back by hand. */
const CHANGES: [string, () => ReactNode, () => unknown, (user: User) => Promise<unknown>, unknown, (user: User) => Promise<unknown>][] = [
  ['Basic Information', () => tabs('type'), () => field<HTMLInputElement>(NAME).value, (user) => retype(user, field(NAME), 'Fictional Renamed Leave'), 'Fictional Renamed Leave', (user) => retype(user, field(NAME), ANNUAL.name)],
  ['Leave Policy', () => tabs('policy'), () => field<HTMLInputElement>(NEGATIVE).checked, (user) => user.click(field(NEGATIVE)), true, (user) => user.click(field(NEGATIVE))],
  ['Application Rules', () => tabs('application'), () => field<HTMLInputElement>(NOTICE).value, (user) => retype(user, field(NOTICE), '7'), '7', (user) => retype(user, field(NOTICE), '')],
  ['Entitlement Table: the default table', () => entitlementTable, () => defaultTable().value, (user) => user.selectOptions(defaultTable(), TABLES[0]!.lineageId), TABLES[0]!.lineageId, (user) => user.selectOptions(defaultTable(), '')],
  ['Entitlement Table: the name of a table', () => entitlementTable, () => nameOf().value, (user) => retype(user, nameOf(), 'Fictional Table'), 'Fictional Table', (user) => retype(user, nameOf(), 'Standard Table')],
  ['Entitlement Table: one more range', () => entitlementTable, ranges, (user) => user.click(screen.getByRole('button', { name: en.admin.entitlementTemplates.bandAdd })), 2,
    (user) => user.click(screen.getAllByRole('button', { name: new RegExp(en.admin.entitlementTemplates.bandRemove) }).at(-1)!)],
];
const question = () => screen.findByRole('alertdialog', { name: LEAVE.workspaceLeaveUnsavedTitle });
const warnsOnClose = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
const guarded = (where: string, screenOf: () => ReactNode) =>
  show(<LeaveTypeUnsavedGuard browserBack={!where.startsWith('Entitlement Table')}>{screenOf()}</LeaveTypeUnsavedGuard>);

describe('§B with something unsaved it asks first', () => {
  it.each(CHANGES)('%s', async (where, screenOf, shown, change, now, putBack) => {
    const user = userEvent.setup();
    guarded(where, screenOf);
    const stored = shown();
    expect(stored).not.toBe(now);
    expect(warnsOnClose(), 'nothing is changed yet').toBe(false);

    await change(user);
    await settle();
    expect(shown()).toBe(now);
    await user.click(back());
    const dialog = within(await question());
    expect(dialog.getByText(LEAVE.workspaceLeaveUnsavedDescription)).toBeVisible();
    await user.click(dialog.getByRole('button', { name: LEAVE.workspaceLeaveUnsavedStay }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(shown(), 'Stay keeps the change').toBe(now);
    expect(followed, 'and the page').toEqual([]);
    expect(warnsOnClose(), 'closing the tab is asked about by the browser').toBe(true);

    await putBack(user);
    await settle();
    expect(shown()).toEqual(stored);
    await user.click(back());
    expect(screen.queryByRole('alertdialog'), 'nothing is unsaved any more').toBeNull();
    expect(followed).toEqual([LEAVE_SETTINGS_HREF]);
    expect(warnsOnClose()).toBe(false);
  });
});

describe('§C Entitlement Table', () => {
  it('going through the fields is no change', async () => {
    const user = userEvent.setup();
    guarded('Entitlement Table', () => entitlementTable);
    await user.click(nameOf());
    for (let i = 0; i < 6; i++) await user.tab();
    await user.click(defaultTable());
    await settle();
    await user.click(back());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(followed).toEqual([LEAVE_SETTINGS_HREF]);
  });

  it('a form that is put back as a whole, as after a save, holds no change; one changed again does', async () => {
    const user = userEvent.setup();
    guarded('Entitlement Table', () => entitlementTable);
    await retype(user, nameOf(), 'Fictional Table');
    await settle();
    expect(warnsOnClose()).toBe(true);
    act(() => (screen.getByTestId('table-form') as HTMLFormElement).reset());
    await settle();
    expect(nameOf()).toHaveValue('Standard Table');
    expect(warnsOnClose()).toBe(false);
    await user.type(nameOf(), ' 2');
    await settle();
    await user.click(back());
    await question();
  });

  it('two forms are two changes: one put back leaves the other asked about, and a form that is gone is not', async () => {
    const user = userEvent.setup();
    const screenWith = (form: ReactNode) => (
      <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never}>
        <LeaveTypeUnsavedGuard browserBack={false}>
          <DefaultTableRow leaveTypeId={ANNUAL.id} returnFields={null} tables={TABLES} saved={null} />
          {form}
        </LeaveTypeUnsavedGuard>
      </NextIntlClientProvider>
    );
    const view = render(screenWith(tableForm));
    await user.selectOptions(defaultTable(), TABLES[0]!.lineageId);
    await retype(user, nameOf(), 'Fictional Table');
    await settle();
    await user.selectOptions(defaultTable(), '');
    await settle();
    expect(warnsOnClose(), 'the table is still changed').toBe(true);
    view.rerender(screenWith(null));
    await settle();
    expect(warnsOnClose()).toBe(false);
  });

  it('a figure changes the list below it and loses nothing, so nothing is asked; the address is not touched by the question', async () => {
    const user = userEvent.setup();
    guarded('Entitlement Table', () => entitlementTable);
    const depth = window.history.length;
    await user.selectOptions(defaultTable(), TABLES[0]!.lineageId);
    await settle();
    expect(window.history.length, 'no spare entry: Back works inside the page here').toBe(depth);
    await user.click(screen.getByTestId('coverage-card-uncovered'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(followed).toEqual([employeeCoverageHref(ANNUAL.id, { status: 'uncovered' })]);
    expect(addressNow()).toEqual({ coverage: '1', status: 'uncovered' });
    expect(defaultTable()).toHaveValue(TABLES[0]!.lineageId);
    await user.click(back());
    await question();
  });

  it('the same form where no leave type\'s screen is around it says nothing to anybody', async () => {
    const user = userEvent.setup();
    show(tableForm);
    await retype(user, nameOf(), 'Fictional Table');
    await settle();
    expect(warnsOnClose()).toBe(false);
  });

  it('the page has the question around one leave type\'s step, and the table\'s form reports there', () => {
    const page = read('app/admin/leave-config/entitlement-tables/page.tsx');
    expect(page.match(/<LeaveTypeUnsavedGuard key=\{screenType\.id\} browserBack=\{false\}>/g)).toHaveLength(1);
    expect(page.indexOf('<LeaveTypeUnsavedGuard')).toBeLessThan(page.indexOf('<NoSaveBar'));
    const block = read('app/admin/leave/entitlements/templates/entitlement-tables-block.tsx');
    const form = block.slice(block.indexOf('data-testid="entitlement-table-form"'));
    expect(form.slice(0, form.indexOf('</form>'))).toContain('{drawStep ? <ReportUnsavedForm name="entitlement-table" /> : null}');
  });
});

describe('§D a new table that is not created yet', () => {
  const createStep = () => (
    <>
      <NoSaveBar says={en.admin.entitlementCoverage.eachTableSaves} />
      <DefaultTableRow leaveTypeId={ANNUAL.id} returnFields={null} tables={TABLES} saved={null} />
      <CreateTable {...createProps()} />
    </>
  );
  const newName = () => field<HTMLInputElement>('[data-testid="entitlement-create-basic"] input[name="name"]');
  const itsQuestion = [en.admin.entitlementSelection.create.discard];
  const typeIt = (user: User) => user.type(newName(), 'Fictional New Table');
  const chooseDefault = (user: User) => user.selectOptions(defaultTable(), TABLES[0]!.lineageId);
  afterEach(() => vi.restoreAllMocks());

  it('a blank form asks nothing; with something typed Back to Leave Settings asks once, with the form\'s own question', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    guarded('Entitlement Table', createStep);
    await user.click(newName());
    await user.click(back());
    expect(confirm).not.toHaveBeenCalled();
    expect(followed.splice(0)).toEqual([LEAVE_SETTINGS_HREF]);

    await typeIt(user);
    await settle();
    await user.click(back());
    await settle();
    expect(confirm.mock.calls).toEqual([itsQuestion]);
    expect(screen.queryByRole('alertdialog'), 'and not the other question as well').toBeNull();
    expect([followed, newName().value], 'staying keeps the page and the draft').toEqual([[], 'Fictional New Table']);

    confirm.mockReturnValue(true);
    await user.click(back());
    await settle();
    expect(confirm.mock.calls, 'once more, and no second time for the same press').toEqual([itsQuestion, itsQuestion]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(followed).toEqual([LEAVE_SETTINGS_HREF]);
  });

  // How often it asks then is for part 2, where the step has one Save. Until then no answer that stays may lose either of them.
  it.each([
    ['the default table, then the new one', [chooseDefault, typeIt]],
    ['the new table, then the default one', [typeIt, chooseDefault]],
  ] as const)('with an unsaved default table too, it asks, and staying keeps both: %s', async (_order, changes) => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    guarded('Entitlement Table', createStep);
    for (const change of changes) await change(user);
    await settle();
    await user.click(back());
    await settle();
    const dialog = screen.queryByRole('alertdialog');
    expect(confirm.mock.calls.length + (dialog ? 1 : 0)).toBeGreaterThan(0);
    if (dialog) await user.click(within(dialog).getByRole('button', { name: LEAVE.workspaceLeaveUnsavedStay }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect([followed, newName().value, defaultTable().value]).toEqual([[], 'Fictional New Table', TABLES[0]!.lineageId]);
  });
});
