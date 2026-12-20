/**
 * 0f4f9b77 — MINUTES IN THE INPUT TYPE LIST, PROVED BY RENDERING the Individual Transaction entry screen.
 *
 * - A Formula Builder Pay Item offers Minutes after the existing five; picking it labels the quantity box "Minutes",
 *   asks the server to price 90 minutes as keyed, and saves unit 'minutes' with quantity 90 (never 1.5 hours).
 * - A Pay Item with no rate offers Minutes too; the amount stays typed and the minutes are sent as the record.
 * - A Pay Item paid per hour does not offer Minutes: its Input Type stays fixed to Hours, as before.
 * - Moving from a Minutes entry to the per-hour item lands on Hours; nothing carries Minutes onto it.
 * - The list is in the operator's language (Malay: Minit).
 *
 * Fictional data. The stubbed server prices 90 minutes at 15.00 (a formula of Input / 60 × 10), the figure the server
 * test (minutes-input-type-db-0f4f9b77) proves against the real formula.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import { TxnWorkspace, type TxnBatch, type TxnCompany, type TxnEmployee, type TxnPayItem } from '../app/payroll/transactions/individual/txn-workspace';
import type { TxnPanel } from '../app/payroll/transactions/individual/existing-context';

const m = vi.hoisted(() => ({ panel: vi.fn(), previewOne: vi.fn(), create: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../app/payroll/transactions/individual/actions', () => ({
  fetchEmployeeTxnPanelAction: (...a: unknown[]) => m.panel(...a),
  fetchEmployeeDailyRateBasisAction: () => Promise.resolve(null),
  fetchBatchImpactAction: () => Promise.resolve(null),
  fetchTxnDetailAction: () => Promise.resolve(null),
  previewTxnAmountAction: (...a: unknown[]) => m.previewOne(...a),
  previewTxnAmountsAction: () => Promise.resolve({ ok: true, derived: false }),
  createIndividualTxnAction: (...a: unknown[]) => m.create(...a),
  createIndividualTxnDayGridAction: () => Promise.resolve({ ok: true, id: 'n1', count: 1 }),
  updateIndividualTxnAction: () => Promise.resolve({ ok: true }),
  deleteIndividualTxnAction: () => Promise.resolve({ ok: true }),
}));

const t = en.payroll.transactions.individual;
const EMPLOYEE: TxnEmployee = {
  employmentId: 'e1', name: 'Fictional Minutes Worker', employeeCode: 'E0901', department: 'Operations', departmentId: 'd1',
  businessUnit: null, businessUnitId: null, position: 'Site Hand', company: 'Fictional Builders Sdn Bhd', companyId: 'c1', status: 'active',
};
const BATCH: TxnBatch = {
  id: 'b1', companyId: 'c1', payPeriod: '2026-08', runType: 'regular', runSeq: 1, scope: null, status: 'draft',
  needsRecalcAt: null, recalcEmploymentIds: null, payrollCycleId: null,
};
const COMPANY: TxnCompany = { id: 'c1', name: 'Fictional Builders Sdn Bhd', currency: 'MYR' };
// What page.tsx resolves on the server (payRuleAcceptsMinutes) for each kind of item.
const FB_OT: TxnPayItem = {
  id: 'fb', code: 'MIN_OT', name: 'Overtime in minutes', kind: 'allowance', formulaBuilder: true, derives: true, inputUnit: null,
  variesByDay: true, readsCalendarDays: false, minutesAllowed: true,
};
const TYPED: TxnPayItem = {
  id: 'ty', code: 'STANDBY', name: 'Standby allowance', kind: 'allowance', derives: false, inputUnit: null, variesByDay: true, minutesAllowed: true,
};
const HOURLY: TxnPayItem = {
  id: 'hr', code: 'OT_HOURLY', name: 'Overtime per hour', kind: 'allowance', derives: true, inputUnit: 'hours', variesByDay: true, minutesAllowed: false,
};
const EMPTY_PANEL: TxnPanel = {
  rows: [],
  totals: { count: 0, total: '0.00', pendingCount: 0, pendingTotal: '0.00', processedCount: 0, processedTotal: '0.00', reprocessCount: 0, reprocessTotal: '0.00' },
  stranded: [],
};

function renderWorkspace(messages: typeof en = en) {
  m.panel.mockResolvedValue(EMPTY_PANEL);
  m.create.mockResolvedValue({ ok: true, id: 'n1' });
  m.previewOne.mockImplementation((input: { componentId: string; quantity: number | null; unit: string | null }) => Promise.resolve(
    input.componentId === 'fb'
      ? { ok: true, derived: true, amount: (Number(input.quantity) / 60 * 10).toFixed(2), code: 'MIN_OT', inputUnit: null, zeroDivisor: null }
      : input.componentId === 'hr'
        ? { ok: true, derived: true, amount: (12 * Number(input.quantity)).toFixed(2), code: 'OT_HOURLY', inputUnit: 'hours', zeroDivisor: null }
        : { ok: true, derived: false },
  ));
  return render(
    <NextIntlClientProvider locale={messages === en ? 'en' : 'ms'} messages={messages}>
      <TxnWorkspace
        employees={[EMPLOYEE]} batches={[BATCH]} companies={[COMPANY]} payItems={[FB_OT, TYPED, HOURLY]} payrollCycles={[]}
        processHref="/payroll" requireComponent={false} currentPeriod="2026-08" panelDefaultOpen panelCookieKey="k"
      />
    </NextIntlClientProvider>,
  );
}

async function pick(user: ReturnType<typeof userEvent.setup>, code: RegExp, labels = t) {
  await user.click(screen.getByRole('button', { name: labels.colItem, expanded: false }));
  await user.click(screen.getByRole('option', { name: code }));
}
async function openNew(user: ReturnType<typeof userEvent.setup>, labels = t) {
  await user.click(await screen.findByRole('button', { name: /Fictional Minutes Worker/ }));
  await user.click(await screen.findByRole('button', { name: labels.addTxn }));
}
const inputType = (labels = t) => screen.getByRole('combobox', { name: labels.inputType }) as HTMLSelectElement;
const offered = (labels = t) => within(inputType(labels)).getAllByRole('option').map((o) => (o as HTMLOptionElement).value);

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); });

describe('0f4f9b77 — Minutes in the Input Type list', () => {
  it('a Formula Builder item offers Minutes after the existing five, and saves 90 minutes as 90 minutes', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openNew(user);
    await pick(user, /^MIN_OT —/);
    expect(offered()).toEqual(['amount', 'qty', 'hours', 'days', 'units', 'minutes']);
    expect(within(inputType()).getByRole('option', { name: 'Minutes' })).toHaveValue('minutes');

    await user.selectOptions(inputType(), 'minutes');
    await user.type(screen.getByLabelText('Effective date'), '2026-08-14');
    // The quantity box is named Minutes, so the operator keys minutes rather than hours.
    await user.type(screen.getByLabelText(t.quantityLabel.minutes), '90');
    await waitFor(() => expect(m.previewOne).toHaveBeenLastCalledWith(expect.objectContaining({
      componentId: 'fb', quantity: 90, unit: 'minutes', calculationMethod: 'formula',
    })));
    await waitFor(() => expect(screen.getByDisplayValue('15.00')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: t.save }));
    await waitFor(() => expect(m.create).toHaveBeenCalledTimes(1));
    expect(m.create.mock.calls[0][0]).toMatchObject({ componentId: 'fb', quantity: 90, unit: 'minutes', calculationMethod: 'formula' });
    expect(m.create.mock.calls[0][0]).not.toMatchObject({ unit: 'hours' });
  });

  it('a Pay Item with no rate offers Minutes; the amount stays typed and the minutes are the record', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openNew(user);
    await pick(user, /^STANDBY —/);
    expect(offered()).toEqual(['', 'amount', 'qty', 'hours', 'days', 'units', 'minutes']);
    await user.selectOptions(inputType(), 'minutes');
    await user.type(screen.getByLabelText('Effective date'), '2026-08-14');
    await user.type(screen.getByLabelText(t.quantityLabel.minutes), '30');
    await user.type(screen.getByLabelText(t.colAmount), '40');
    await user.click(screen.getByRole('button', { name: t.save }));
    await waitFor(() => expect(m.create).toHaveBeenCalledTimes(1));
    expect(m.create.mock.calls[0][0]).toMatchObject({ componentId: 'ty', quantity: 30, unit: 'minutes', amount: 40 });
  });

  it('a per-hour Pay Item does not offer Minutes: its Input Type stays fixed to Hours', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openNew(user);
    await pick(user, /^OT_HOURLY —/);
    expect(offered()).not.toContain('minutes');
    expect(inputType()).toHaveValue('hours');
    expect(inputType()).toBeDisabled();
  });

  it('moving from a Minutes entry to the per-hour item lands on Hours, with no Minutes carried over', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openNew(user);
    await pick(user, /^STANDBY —/);
    await user.selectOptions(inputType(), 'minutes');
    await pick(user, /^OT_HOURLY —/);
    expect(inputType()).toHaveValue('hours');
    expect(offered()).not.toContain('minutes');
    expect(screen.queryByLabelText(t.quantityLabel.minutes)).toBeNull();
  });

  it('names Minutes in the operator\'s language (Malay: Minit)', async () => {
    const user = userEvent.setup();
    const mt = ms.payroll.transactions.individual;
    renderWorkspace(ms as unknown as typeof en);
    await openNew(user, mt as unknown as typeof t);
    await pick(user, /^MIN_OT —/, mt as unknown as typeof t);
    expect(within(inputType(mt as unknown as typeof t)).getByRole('option', { name: 'Minit' })).toHaveValue('minutes');
  });
});
