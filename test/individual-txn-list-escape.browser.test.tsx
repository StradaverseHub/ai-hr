/**
 * Payroll > Individual Transaction, New transaction: Escape while the Payroll item list is open, in a real engine.
 *
 * One Escape used to do two things: it closed the list, and it asked the form behind the list to close as well. A form
 * with nothing in it vanished; one with entries asked about unsaved changes. Escape belongs to the list while the list is
 * open (components/ui/combobox.tsx marks the key as handled, item 9d152a92), and to the form only after that.
 *
 * Lump Sum and Day by day are two forms on this screen, so each is run. The server is a stand-in and nothing may be saved.
 * Every company, person and Pay Item is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import '../app/globals.css';

const server = vi.hoisted(() => ({ panel: vi.fn(), save: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/payroll/transactions/individual',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../app/payroll/transactions/individual/actions', () => ({
  fetchEmployeeTxnPanelAction: server.panel,
  fetchBatchImpactAction: async () => null,
  fetchEmployeeDailyRateBasisAction: async () => null,
  fetchTxnDetailAction: async () => null,
  previewTxnAmountAction: async () => ({ ok: true, derived: false }),
  previewTxnAmountsAction: async () => ({ ok: true, derived: false }),
  createIndividualTxnAction: server.save,
  createIndividualTxnDayGridAction: server.save,
  updateIndividualTxnAction: server.save,
  deleteIndividualTxnAction: server.save,
}));

const { TxnWorkspace } = await import('../app/payroll/transactions/individual/txn-workspace');

const T = en.payroll.transactions.individual;
const NOTHING = { count: 0, total: '0.00', pendingCount: 0, pendingTotal: '0.00', processedCount: 0, processedTotal: '0.00', reprocessCount: 0, reprocessTotal: '0.00' };
/** Items whose amount is typed, so that no figure has to come from the server, and that both forms accept. */
const ITEMS = Array.from({ length: 12 }, (_, i) => {
  const no = String(i + 1).padStart(2, '0');
  return { id: `item-${no}`, code: `ITEM${no}`, name: `Pay item ${no}`, kind: 'allowance', derives: false, inputUnit: null, variesByDay: true };
});
const THIRD = 'ITEM03 — Pay item 03';

const FORMS = [
  ['Lump Sum', T.addTxnTitle],
  ['Day by day', T.dayGridTitle],
] as const;

const form = (title: string) => screen.queryByRole('dialog', { name: title });
const inForm = (title: string) => within(screen.getByRole('dialog', { name: title }));
const field = (title: string) => inForm(title).getByRole<HTMLButtonElement>('button', { name: T.colItem });
const list = () => screen.queryByRole('listbox');
const question = () => screen.queryByText(T.unsavedTitle);
const entered = (title: string) => ({
  item: field(title).textContent,
  date: inForm(title).getByLabelText<HTMLInputElement>(T.colEffectiveDate).value,
  amount: inForm(title).getByLabelText<HTMLInputElement>(T.colAmount).value,
  remarks: inForm(title).getByLabelText<HTMLInputElement>(T.colRemarks).value,
});

async function openForm(title: string) {
  await page.viewport(1280, 800);
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <TxnWorkspace
        employees={[{ employmentId: 'e1', name: 'Fictional Worker One', employeeCode: 'FX-0001', department: 'Operations', departmentId: 'd1', businessUnit: null,
          businessUnitId: null, position: 'Engineer', company: 'Fictional Alpha Sdn Bhd', companyId: 'c1', status: 'active' }]}
        batches={[]} companies={[{ id: 'c1', name: 'Fictional Alpha Sdn Bhd', currency: 'MYR' }]} payItems={ITEMS} payrollCycles={[]} processHref="/payroll"
        requireComponent={false} currentPeriod="2026-08" panelDefaultOpen panelCookieKey="k"
      />
    </NextIntlClientProvider>,
  );
  await userEvent.click(await screen.findByRole('button', { name: /Fictional Worker One/ }));
  await userEvent.click(await screen.findByRole('button', { name: T.addTxn }));
  if (title === T.dayGridTitle) await userEvent.click(screen.getByRole('radio', { name: T.inputMethodDaily }));
  await screen.findByRole('dialog', { name: title });
}
/** The list is open once its search box has the focus: a key pressed from here on is a key pressed in the list. */
const opened = () => waitFor(() => {
  expect(list()).not.toBeNull();
  expect(document.activeElement?.getAttribute('role')).toBe('combobox');
});
async function openListByMouse(title: string) {
  await userEvent.click(field(title));
  await opened();
}
async function openListByKeyboard(title: string) {
  field(title).focus();
  await userEvent.keyboard('{ArrowDown}');
  await opened();
}

beforeEach(() => {
  server.panel.mockResolvedValue({ rows: [], totals: NOTHING, stranded: [] });
});
afterEach(async () => {
  cleanup();
  expect(server.save).not.toHaveBeenCalled();
  vi.clearAllMocks();
  await page.viewport(1280, 720);
});

describe.each(FORMS)('%s', (_name, title) => {
  it.each([
    ['the mouse', openListByMouse],
    ['the keyboard', openListByKeyboard],
  ] as const)('nothing entered, list opened with %s: the first Escape closes the list, the next one the form', async (_how, openList) => {
    await openForm(title);
    await openList(title);

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(list()).toBeNull());
    expect(form(title)).not.toBeNull();
    expect(question()).toBeNull();
    expect(document.activeElement).toBe(field(title));

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(form(title)).toBeNull());
    expect(question()).toBeNull();
  });

  it('with entries: the first Escape closes the list and keeps every entry, the next one asks before closing', async () => {
    await openForm(title);
    await openListByKeyboard(title);
    // The first row is the empty choice, so the third item is three rows down.
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{Enter}');
    await waitFor(() => expect(list()).toBeNull());
    await userEvent.fill(inForm(title).getByLabelText(T.colEffectiveDate), '2026-08-15');
    await userEvent.fill(inForm(title).getByLabelText(T.colAmount), '125');
    await userEvent.fill(inForm(title).getByLabelText(T.colRemarks), 'Fictional remark');
    const kept = { item: THIRD, date: '2026-08-15', amount: '125', remarks: 'Fictional remark' };
    expect(entered(title)).toEqual(kept);

    await openListByMouse(title);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(list()).toBeNull());
    expect(question()).toBeNull();
    expect(entered(title)).toEqual(kept);

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(question()).not.toBeNull());
    expect(entered(title)).toEqual(kept);
  });

  it('with no list open, Escape in another field closes the form as before', async () => {
    await openForm(title);
    inForm(title).getByLabelText(T.colRemarks).focus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(form(title)).toBeNull());
  });
});
