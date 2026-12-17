/**
 * 7fbcc1e0 — Individual Transaction for a daily-rate employee, PROVED BY RENDERING.
 *
 * What the operator sees beside a Pay Item priced at the employee's own daily rate, every figure from the server
 * preview (stubbed here as the server would answer): the pay basis, the daily rate from the profile, the working days
 * the monthly payroll already pays automatically, "rate × days" and the note that the keyed days are paid IN ADDITION.
 * Day by day says each line uses the rate in force on its own date. A refusal names the employee and the date.
 *
 * Fictional data. The stub answers 100.00 × the quantity asked, so 30 days show 3000.00 and five lines of 1 day total
 * 500.00. The Combobox is opened by its trigger and an option is picked by role; the search box is never queried, so
 * these tests do not depend on the search input's role.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { TxnWorkspace, type TxnBatch, type TxnCompany, type TxnEmployee, type TxnPayItem } from '../app/payroll/transactions/individual/txn-workspace';
import type { TxnPanel } from '../app/payroll/transactions/individual/existing-context';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const panelMock = vi.fn();
const previewOneMock = vi.fn();
const previewManyMock = vi.fn();
vi.mock('../app/payroll/transactions/individual/actions', () => ({
  fetchEmployeeTxnPanelAction: (...a: unknown[]) => panelMock(...a),
  fetchBatchImpactAction: () => Promise.resolve(null),
  fetchTxnDetailAction: () => Promise.resolve(null),
  previewTxnAmountAction: (...a: unknown[]) => previewOneMock(...a),
  previewTxnAmountsAction: (...a: unknown[]) => previewManyMock(...a),
  createIndividualTxnAction: () => Promise.resolve({ ok: true, id: 'n1' }),
  createIndividualTxnDayGridAction: () => Promise.resolve({ ok: true, id: 'n1', count: 5 }),
  updateIndividualTxnAction: () => Promise.resolve({ ok: true }),
  deleteIndividualTxnAction: () => Promise.resolve({ ok: true }),
}));

const t = messages.payroll.transactions.individual;
const EMPLOYEE: TxnEmployee = {
  employmentId: 'e1', name: 'Fictional Daily Worker', employeeCode: 'E0123', department: 'Operations', departmentId: 'd1',
  businessUnit: null, businessUnitId: null, position: 'Site Hand', company: 'Fictional Builders Sdn Bhd', companyId: 'c1', status: 'active',
};
const BATCH: TxnBatch = {
  id: 'b1', companyId: 'c1', payPeriod: '2026-08', runType: 'regular', runSeq: 1, scope: null, status: 'draft',
  needsRecalcAt: null, recalcEmploymentIds: null, payrollCycleId: null,
};
const COMPANY: TxnCompany = { id: 'c1', name: 'Fictional Builders Sdn Bhd', currency: 'MYR' };
// The server's answers for this item: per_day priced at the employee's own daily rate.
const DAILY_WAGES: TxnPayItem = {
  id: 'dw', code: 'DAILY_WAGES', name: 'Daily Wages', kind: 'allowance', derives: true, inputUnit: 'days', variesByDay: true, employeeDailyRate: true,
};
const EMPTY_PANEL: TxnPanel = {
  rows: [],
  totals: { count: 0, total: '0.00', pendingCount: 0, pendingTotal: '0.00', processedCount: 0, processedTotal: '0.00', reprocessCount: 0, reprocessTotal: '0.00' },
  stranded: [],
};
const BASIS = { rate: '100.00', automaticWorkingDays: 21 };

function renderWorkspace() {
  panelMock.mockResolvedValue(EMPTY_PANEL);
  previewOneMock.mockImplementation((input: { quantity: number | null }) => Promise.resolve({
    ok: true, derived: true, amount: (100 * Number(input.quantity)).toFixed(2), code: 'DAILY_WAGES', inputUnit: 'days', zeroDivisor: null, dailyRate: BASIS,
  }));
  previewManyMock.mockImplementation((input: { entries: { txnDate: string; quantity: string }[] }) => Promise.resolve({
    ok: true, derived: true, amounts: input.entries.map((e) => ({ ...e, amount: (100 * Number(e.quantity)).toFixed(2) })),
    code: 'DAILY_WAGES', inputUnit: 'days', zeroDivisor: null, dailyRate: BASIS,
  }));
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <TxnWorkspace
        employees={[EMPLOYEE]} batches={[BATCH]} companies={[COMPANY]} payItems={[DAILY_WAGES]} payrollCycles={[]}
        processHref="/payroll" requireComponent={false} currentPeriod="2026-08" panelDefaultOpen panelCookieKey="k"
      />
    </NextIntlClientProvider>,
  );
}

async function pickDailyWages(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: /Fictional Daily Worker/ }));
  await user.click(await screen.findByRole('button', { name: '+ Add new transaction' }));
  await user.click(screen.getByRole('button', { name: 'Payroll item', expanded: false }));
  const option = screen.getByRole('option', { name: /^DAILY_WAGES —/ });
  expect(option).toHaveTextContent(t.employeeDailyRateItemOption);
  await user.click(option);
}

beforeEach(() => { vi.clearAllMocks(); });

describe('7fbcc1e0 — Lump Sum', () => {
  it("shows the server's daily rate, the automatic working days, rate × days and the in-addition note", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await pickDailyWages(user);
    await user.type(screen.getByLabelText('Effective date'), '2026-08-14');
    await user.type(screen.getByLabelText('Days'), '30');

    await waitFor(() => expect(screen.getByLabelText('Calculated amount')).toHaveValue('3000.00'));
    expect(previewOneMock).toHaveBeenLastCalledWith(expect.objectContaining({ componentId: 'dw', employmentId: 'e1', quantity: 30, unit: 'days', txnDate: '2026-08-14' }));
    const basis = await screen.findByTestId('txn-daily-rate-basis');
    expect(basis).toHaveTextContent(`${t.dailyRatePayBasis}${t.dailyRatePayBasisDaily}`);
    expect(basis).toHaveTextContent(`${t.dailyRateFromProfile}MYR 100.00`);
    expect(basis).toHaveTextContent(`${t.dailyRateAutomaticDays}21 working days`);
    // Plan revision 2 wording, as the mockup: "Daily rate RM x × n days".
    expect(basis).toHaveTextContent('Daily rate MYR 100.00 × 30 days');
    expect(basis).toHaveTextContent(
      'These 30 days are paid in addition to the 21 working days the payroll already pays Fictional Daily Worker automatically at their daily rate.',
    );
    expect(screen.queryByText(t.dailyRatePerLineHint)).toBeNull();
  });

  it('names the employee and the date when the server refuses the item', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await pickDailyWages(user);
    previewOneMock.mockImplementation(() => Promise.resolve({
      ok: false, error: 'dailyRateNotDaily', errorValues: { employee: 'Fictional Daily Worker', date: '2026-08-14' },
    }));
    await user.type(screen.getByLabelText('Effective date'), '2026-08-14');
    await user.type(screen.getByLabelText('Days'), '30');
    expect(await screen.findByText(
      'Fictional Daily Worker is not paid by the day on 14 Aug 2026. This pay item uses the employee\'s own daily rate, so it can only be used for daily-rate employees.',
    )).toBeVisible();
    expect(screen.queryByTestId('txn-daily-rate-basis')).toBeNull();
  });
});

describe('7fbcc1e0 — Day by day', () => {
  it('prices each dated line on the server and says each line uses the rate in force on its date', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await pickDailyWages(user);
    await user.click(screen.getByRole('radio', { name: 'Day by day' }));
    for (let i = 0; i < 4; i += 1) await user.click(screen.getByRole('button', { name: 'Add date' }));
    const dates = screen.getAllByLabelText('Effective date');
    const days = screen.getAllByLabelText('Days');
    expect(dates).toHaveLength(5);
    for (const [i, day] of ['02', '09', '15', '16', '23'].entries()) {
      await user.type(dates[i], `2026-08-${day}`);
      await user.type(days[i], '1');
    }
    await waitFor(() => expect(screen.getAllByLabelText('Calculated amount').map((a) => (a as HTMLInputElement).value))
      .toEqual(['100.00', '100.00', '100.00', '100.00', '100.00']));
    // The grid's total row: the sum of the server's per-line figures.
    expect(screen.getByText('Total — 5 dates').closest('tr')).toHaveTextContent('MYR 500.00');
    const basis = await screen.findByTestId('txn-daily-rate-basis');
    expect(basis).toHaveTextContent(t.dailyRatePerLineHint);
    expect(basis).toHaveTextContent(
      'These 5 days are paid in addition to the 21 working days the payroll already pays Fictional Daily Worker automatically at their daily rate.',
    );
    // Each line carries its own rate, so the single "rate × days" line is not shown here.
    expect(basis).not.toHaveTextContent('× 5 days');
  });
});
