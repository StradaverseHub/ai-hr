/**
 * 7fbcc1e0 (plan revision 2) — a DAILY-PAID employee's Days on an ordinary pay item, PROVED BY RENDERING.
 *
 * The pay item has no calculation of its own (TxnPayItem.profileDailyRate). When the picked employee is paid by the
 * day (the server's answer, stubbed here as fetchEmployeeDailyRateBasisAction would give it), Days are priced on the
 * server at their profile daily rate: the Amount box is read-only and shows the server's figure, the strip says
 * "Daily rate MYR 100.00 × 30 days", and Day by day shows each line's own rate. Anyone else keeps the typed Amount.
 * "One total for the month" is now called "Lump Sum", in English and in Malay, on the screen and on the import dialog.
 *
 * Fictional data. The stubs answer 100.00 × the quantity asked (120.00 from 16 August on the grid), so 30 days show
 * 3000.00, five lines of 1 day total 500.00, and lines either side of the change show their own rate.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import { TxnWorkspace, type TxnBatch, type TxnCompany, type TxnEmployee, type TxnPayItem } from '../app/payroll/transactions/individual/txn-workspace';
import type { TxnPanel } from '../app/payroll/transactions/individual/existing-context';
import type { TxnDailyRateBasis } from '../app/payroll/transactions/individual/actions';

const m = vi.hoisted(() => ({
  panel: vi.fn(),
  basis: vi.fn(),
  previewOne: vi.fn(),
  previewMany: vi.fn(),
  create: vi.fn(),
  build: vi.fn(async () => new Uint8Array([1])),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../app/payroll/transactions/individual/actions', () => ({
  fetchEmployeeTxnPanelAction: (...a: unknown[]) => m.panel(...a),
  fetchEmployeeDailyRateBasisAction: (...a: unknown[]) => m.basis(...a),
  fetchBatchImpactAction: () => Promise.resolve(null),
  fetchTxnDetailAction: () => Promise.resolve(null),
  previewTxnAmountAction: (...a: unknown[]) => m.previewOne(...a),
  previewTxnAmountsAction: (...a: unknown[]) => m.previewMany(...a),
  createIndividualTxnAction: (...a: unknown[]) => m.create(...a),
  createIndividualTxnDayGridAction: () => Promise.resolve({ ok: true, id: 'n1', count: 5 }),
  updateIndividualTxnAction: () => Promise.resolve({ ok: true }),
  deleteIndividualTxnAction: () => Promise.resolve({ ok: true }),
}));
vi.mock('@/lib/individual-txn-import-workbook', () => ({ buildIndividualTxnWorkbook: m.build }));
vi.mock('../app/payroll/transactions/import-excel/individual-actions', () => ({ submitIndividualImportAction: vi.fn() }));

import { IndividualImportButtons } from '../app/payroll/transactions/import-excel/individual-import';

const t = en.payroll.transactions.individual;
const EMPLOYEE: TxnEmployee = {
  employmentId: 'e1', name: 'Fictional Daily Worker', employeeCode: 'E0123', department: 'Operations', departmentId: 'd1',
  businessUnit: null, businessUnitId: null, position: 'Site Hand', company: 'Fictional Builders Sdn Bhd', companyId: 'c1', status: 'active',
};
const BATCH: TxnBatch = {
  id: 'b1', companyId: 'c1', payPeriod: '2026-08', runType: 'regular', runSeq: 1, scope: null, status: 'draft',
  needsRecalcAt: null, recalcEmploymentIds: null, payrollCycleId: null,
};
const COMPANY: TxnCompany = { id: 'c1', name: 'Fictional Builders Sdn Bhd', currency: 'MYR' };
// An ordinary pay item with no calculation of its own, as 41 of the Demo Group's items are.
const SITE_ALLOWANCE: TxnPayItem = {
  id: 'sa', code: 'SITE_ALLOW', name: 'Site Allowance', kind: 'allowance', derives: false, inputUnit: null, variesByDay: true, profileDailyRate: true,
};
const EMPTY_PANEL: TxnPanel = {
  rows: [],
  totals: { count: 0, total: '0.00', pendingCount: 0, pendingTotal: '0.00', processedCount: 0, processedTotal: '0.00', reprocessCount: 0, reprocessTotal: '0.00' },
  stranded: [],
};
const BASIS: TxnDailyRateBasis = { rate: '100.00', automaticWorkingDays: 21 };
/** The server's per-line rate: RM100.00 until 15 August, RM120.00 from 16 August. */
const rateOn = (date: string) => (date >= '2026-08-16' ? 120 : 100);

function renderWorkspace(messages: typeof en = en, basis: TxnDailyRateBasis | null = BASIS) {
  m.panel.mockResolvedValue(EMPTY_PANEL);
  m.basis.mockResolvedValue(basis);
  m.create.mockResolvedValue({ ok: true, id: 'n1' });
  m.previewOne.mockImplementation((input: { quantity: number | null }) => Promise.resolve({
    ok: true, derived: true, amount: (100 * Number(input.quantity)).toFixed(2), code: 'SITE_ALLOW', inputUnit: 'days', zeroDivisor: null,
    dailyRate: BASIS, profileDailyRate: true,
  }));
  m.previewMany.mockImplementation((input: { entries: { txnDate: string; quantity: string }[] }) => Promise.resolve({
    ok: true, derived: true,
    amounts: input.entries.map((e) => ({ ...e, amount: (rateOn(e.txnDate) * Number(e.quantity)).toFixed(2), rate: rateOn(e.txnDate).toFixed(2) })),
    code: 'SITE_ALLOW', inputUnit: 'days', zeroDivisor: null, dailyRate: BASIS, profileDailyRate: true,
  }));
  return render(
    <NextIntlClientProvider locale={messages === en ? 'en' : 'ms'} messages={messages}>
      <TxnWorkspace
        employees={[EMPLOYEE]} batches={[BATCH]} companies={[COMPANY]} payItems={[SITE_ALLOWANCE]} payrollCycles={[]}
        processHref="/payroll" requireComponent={false} currentPeriod="2026-08" panelDefaultOpen panelCookieKey="k"
      />
    </NextIntlClientProvider>,
  );
}

async function pickSiteAllowance(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: /Fictional Daily Worker/ }));
  await user.click(await screen.findByRole('button', { name: t.addTxn }));
  await user.click(screen.getByRole('button', { name: t.colItem, expanded: false }));
  await user.click(screen.getByRole('option', { name: /^SITE_ALLOW —/ }));
}
const inputType = () => screen.getByRole('combobox', { name: t.inputType }) as HTMLSelectElement;

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); });

describe('7fbcc1e0 r2 — Lump Sum for a daily-paid employee on an ordinary pay item', () => {
  it('asks the server whether the employee is paid by the day, then shows the server\'s 3000.00 read-only with "Daily rate × days"', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await pickSiteAllowance(user);
    expect(screen.getByRole('radio', { name: 'Lump Sum' })).toBeChecked();
    await waitFor(() => expect(m.basis).toHaveBeenCalledWith({ employmentId: 'e1', companyId: 'c1', payPeriod: '2026-08' }));
    // The profile's rate is shown as soon as the item is picked; the Input type stays the operator's to choose.
    const strip = await screen.findByTestId('txn-daily-rate-basis');
    expect(strip).toHaveTextContent(`${t.dailyRateFromProfile}MYR 100.00`);
    expect(inputType()).not.toBeDisabled();

    await user.selectOptions(inputType(), 'days');
    await user.type(screen.getByLabelText('Effective date'), '2026-08-14');
    await user.type(screen.getByLabelText('Days'), '30');
    const amount = screen.getByLabelText(t.derivedAmountLabel);
    await waitFor(() => expect(amount).toHaveValue('3000.00'));
    expect(amount).toHaveAttribute('readonly');
    expect(m.previewOne).toHaveBeenLastCalledWith(expect.objectContaining({ componentId: 'sa', employmentId: 'e1', quantity: 30, unit: 'days', txnDate: '2026-08-14' }));
    // A Lump Sum: the server reads the month-end rate; the browser sends no entry style of its own.
    expect(m.previewOne.mock.lastCall?.[0]).not.toHaveProperty('entry');
    expect(screen.getByTestId('txn-daily-rate-basis')).toHaveTextContent('Daily rate MYR 100.00 × 30 days');
    expect(screen.getByText(
      "Fictional Daily Worker is paid by the day, so the amount is their daily rate × the days entered and can't be typed over. To pay a different sum, choose Amount as the Input type.",
    )).toBeVisible();

    await user.click(screen.getByRole('button', { name: t.save }));
    await waitFor(() => expect(m.create).toHaveBeenCalledTimes(1));
    expect(m.create.mock.calls[0][0]).toMatchObject({ componentId: 'sa', quantity: 30, unit: 'days', amount: 3000 });
  });

  it('keeps the typed Amount when the Input type is Amount', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await pickSiteAllowance(user);
    await screen.findByTestId('txn-daily-rate-basis');
    await user.selectOptions(inputType(), 'amount');
    const amount = screen.getByLabelText(t.colAmount);
    expect(amount).not.toHaveAttribute('readonly');
    await user.type(amount, '250');
    expect(amount).toHaveValue(250);
    expect(m.previewOne).not.toHaveBeenCalled();
    expect(screen.getByTestId('txn-daily-rate-basis')).not.toHaveTextContent('×');
  });

  it('leaves a monthly- or hourly-paid employee\'s entry exactly as today: no strip, a typed Amount and no pricing call', async () => {
    const user = userEvent.setup();
    renderWorkspace(en, null);
    await pickSiteAllowance(user);
    await waitFor(() => expect(m.basis).toHaveBeenCalledTimes(1));
    await user.selectOptions(inputType(), 'days');
    await user.type(screen.getByLabelText(t.quantity), '30');
    const amount = screen.getByLabelText(t.colAmount);
    expect(amount).not.toHaveAttribute('readonly');
    await user.type(amount, '456.78');
    expect(amount).toHaveValue(456.78);
    expect(screen.queryByTestId('txn-daily-rate-basis')).toBeNull();
    expect(m.previewOne).not.toHaveBeenCalled();
    expect(screen.getByText(t.amountIsFinalHint)).toBeVisible();
  });

  it('names the employee when the server refuses because no daily rate is saved', async () => {
    const user = userEvent.setup();
    renderWorkspace(en, { rate: null, automaticWorkingDays: 21 });
    await pickSiteAllowance(user);
    m.previewOne.mockImplementation(() => Promise.resolve({
      ok: false, error: 'dailyRateMissing', errorValues: { employee: 'Fictional Daily Worker', date: '2026-08-31' },
    }));
    await screen.findByTestId('txn-daily-rate-basis');
    await user.selectOptions(inputType(), 'days');
    await user.type(screen.getByLabelText('Days'), '30');
    expect(await screen.findByText(
      'Fictional Daily Worker has no daily rate saved for 31 Aug 2026. Save the daily rate in their pay details, then try again.',
    )).toBeVisible();
  });
});

describe('7fbcc1e0 r2 — Day by day for a daily-paid employee on an ordinary pay item', () => {
  it('prices each line on the server at its own date\'s rate and shows that rate beside it', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await pickSiteAllowance(user);
    await screen.findByTestId('txn-daily-rate-basis');
    await user.click(screen.getByRole('radio', { name: 'Day by day' }));
    for (let i = 0; i < 4; i += 1) await user.click(screen.getByRole('button', { name: 'Add date' }));
    const dates = screen.getAllByLabelText('Effective date');
    const days = screen.getAllByLabelText('Days');
    expect(dates).toHaveLength(5);
    for (const [i, day] of ['03', '10', '15', '16', '24'].entries()) {
      await user.type(dates[i], `2026-08-${day}`);
      await user.type(days[i], '1');
    }
    await waitFor(() => expect(screen.getAllByLabelText(t.derivedAmountLabel).map((a) => (a as HTMLInputElement).value))
      .toEqual(['100.00', '100.00', '100.00', '120.00', '120.00']));
    expect(screen.getAllByLabelText(t.derivedAmountLabel).every((a) => a.hasAttribute('readonly'))).toBe(true);
    expect(screen.getByRole('columnheader', { name: t.dayGridDailyRate })).toBeInTheDocument();
    expect(screen.getAllByTestId('txn-day-line-rate').map((c) => c.textContent)).toEqual(['100.00', '100.00', '100.00', '120.00', '120.00']);
    // 3 × 100.00 + 2 × 120.00 = 540.00.
    expect(screen.getByText('Total — 5 dates').closest('tr')).toHaveTextContent('MYR 540.00');
    expect(m.previewMany).toHaveBeenLastCalledWith(expect.objectContaining({ componentId: 'sa', unit: 'days' }));
    expect(screen.getByText(
      "Fictional Daily Worker is paid by the day, so each line's amount is their daily rate × its days and can't be typed over.",
    )).toBeVisible();
    expect(screen.getByTestId('txn-daily-rate-basis')).toHaveTextContent(t.dailyRatePerLineHint);
  });

  it('shows no rate column and keeps typed amounts for an employee not paid by the day', async () => {
    const user = userEvent.setup();
    renderWorkspace(en, null);
    await pickSiteAllowance(user);
    await waitFor(() => expect(m.basis).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('radio', { name: 'Day by day' }));
    expect(screen.queryByRole('columnheader', { name: t.dayGridDailyRate })).toBeNull();
    expect(screen.queryAllByTestId('txn-day-line-rate')).toHaveLength(0);
    expect(m.previewMany).not.toHaveBeenCalled();
  });
});

describe('7fbcc1e0 r2 — "One total for the month" is now "Lump Sum"', () => {
  it('names the entry style Lump Sum in English and Jumlah sekali gus in Malay', async () => {
    expect(en.payroll.transactions.individual.inputMethodLump).toBe('Lump Sum');
    expect(ms.payroll.transactions.individual.inputMethodLump).toBe('Jumlah sekali gus');
    const user = userEvent.setup();
    renderWorkspace(ms as unknown as typeof en);
    await user.click(await screen.findByRole('button', { name: /Fictional Daily Worker/ }));
    await user.click(await screen.findByRole('button', { name: ms.payroll.transactions.individual.addTxn }));
    expect(screen.getByRole('radio', { name: 'Jumlah sekali gus' })).toBeChecked();
    expect(screen.getByRole('radio', { name: ms.payroll.transactions.individual.inputMethodDaily })).not.toBeChecked();
    expect(screen.queryByText(/One total for the month/i)).toBeNull();
  });

  it('names the import template Lump Sum, says a typed Amount is replaced, in English and in Malay', async () => {
    const reference = { headings: { employeeId: 'Employee ID', employeeName: 'Employee Name', company: 'Company', payItemCode: 'Pay Item', payItemName: 'Name', payItemInput: 'Input' }, employees: [], payItems: [] };
    global.URL.createObjectURL = vi.fn(() => 'blob:x');
    global.URL.revokeObjectURL = vi.fn();
    for (const [locale, messages, layout] of [['en', en, 'Lump Sum: one row with the total for the month.'], ['ms', ms, 'Jumlah Sekali Gus: satu baris dengan jumlah untuk bulan itu.']] as const) {
      const ti = messages.payroll.individualImport;
      render(<NextIntlClientProvider locale={locale} messages={messages}><IndividualImportButtons reference={reference as never} cycles={[]} /></NextIntlClientProvider>);
      fireEvent.click(screen.getByRole('button', { name: ti.open }));
      expect(screen.getByText(layout)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: ti.template }));
      await waitFor(() => expect(m.build).toHaveBeenCalledTimes(1));
      const instructions = (m.build.mock.calls[0] as unknown as [string, unknown, unknown, string])[3];
      expect(instructions).not.toMatch(/One Total for the Month/i);
      cleanup();
      m.build.mockClear();
      if (locale === 'en') {
        expect(instructions).toContain('For a Lump Sum, enter one row for the month.');
        expect(instructions).toMatch(/daily rate.*replaced|replaced.*daily rate/i);
      } else {
        expect(instructions).toContain('Jumlah Sekali Gus');
      }
    }
  });
});
