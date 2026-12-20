/**
 * d8da094f — Transaction View → History: a month paid at more than one Basic Salary rate lists each
 * date range under Basic salary, with its rate, days, divisor and amount — PROVED BY RENDERING.
 *
 * The ranges come from the payslip's own `statutory.basicSegments` stamp. A slip without the stamp
 * (single-rate month, or calculated before this release) shows the bare Basic salary as before. The HR
 * payslip screen (app/payroll/individual-payslip) renders the same derivation; it is a server page, so its
 * rows are covered by the shared `deriveHistoryBreakdown` field asserted here, not rendered in jsdom.
 * jsdom applies no CSS and computes no layout: this catches rendering logic, not a visual regression.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { HistoryTable } from '../app/payroll/transaction-view/history-table';
import type { ProcessedPayslipViewRow } from '../core/payroll-view';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}));

const SLIP = messages.me.payslip;

const base = {
  employmentId: '00000000-0000-0000-0000-0000000000e1',
  employeeName: 'Fictional Split Employee',
  employeeCode: 'E0101',
  companyId: '00000000-0000-0000-0000-0000000000c1',
  company: 'Fictional Sdn Bhd',
  payPeriod: '2026-11',
  runType: 'regular',
  runSeq: 1,
  batchStatus: 'processed',
  releasedAt: null,
  version: 1,
  basic: '23935.00',
  allowance: '0.00',
  overtime: '0.00',
  bonus: '0.00',
  gross: '23935.00',
  otherDeductions: '0.00',
  totalDeductions: '0.00',
  net: '23935.00',
};

const split = {
  ...base,
  id: '00000000-0000-0000-0000-000000000101',
  statutory: {
    basicSegments: [
      { from: '2026-11-01', to: '2026-11-03', rate: 22000, days: 3, divisor: 30, amount: 2200 },
      { from: '2026-11-04', to: '2026-11-30', rate: 24150, days: 27, divisor: 30, amount: 21735 },
    ],
  },
} as ProcessedPayslipViewRow;

const single = { ...base, id: '00000000-0000-0000-0000-000000000102', basic: '24150.00', statutory: {} } as ProcessedPayslipViewRow;

const money = (s: string | null | undefined) => Number((s ?? '').replace(/[^0-9.-]/g, ''));

async function renderRows(rows: ProcessedPayslipViewRow[]) {
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <HistoryTable rows={rows} hrdfRegisteredCompanyIds={[]} />
    </NextIntlClientProvider>,
  );
  for (const button of screen.getAllByRole('button', { name: /show/i })) await userEvent.click(button);
  return view;
}

describe('d8da094f — Basic salary date ranges, rendered', () => {
  it("lists the reporter's two November ranges under Basic salary, and they add up to it", async () => {
    await renderRows([split]);
    const list = screen.getByTestId('basic-segments');
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.firstElementChild?.textContent)).toEqual(['2026-11-01 to 2026-11-03', '2026-11-04 to 2026-11-30']);
    expect(within(items[0]).getByText('RM 22,000.00 × 3 days ÷ 30')).toBeInTheDocument();
    expect(within(items[1]).getByText('RM 24,150.00 × 27 days ÷ 30')).toBeInTheDocument();
    const amounts = items.map((li) => money(li.lastElementChild?.lastElementChild?.textContent));
    expect(amounts).toEqual([2200, 21735]);
    // The figure directly above the list is Basic salary, and the parts sum to it.
    const figureRow = list.previousElementSibling as HTMLElement;
    expect(figureRow.firstElementChild?.textContent).toBe(SLIP.basicSalary);
    expect(money(figureRow.lastElementChild?.textContent)).toBe(23935);
    expect(amounts.reduce((t, n) => t + n, 0)).toBe(23935);
  });

  it('shows no ranges for a slip without the stamp', async () => {
    await renderRows([single]);
    expect(screen.queryByTestId('basic-segments')).toBeNull();
  });
});
