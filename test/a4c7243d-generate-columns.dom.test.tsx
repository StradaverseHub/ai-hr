/**
 * a4c7243d stage 3 — the Generate Entitlement results list, rendered with the engine's per-line figures.
 *
 * Pinned: the reporter's 14 columns in one table per employee, opened from that employee's line (ae9af453: "Show
 * details"); each value printed as the engine gave it; the reason sits in the table's last column (said once, not
 * again beneath it); warnings show; a leave type with no figures keeps its reason line; the run history (no
 * figures) shows no table of figures.
 */
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { GenerateResultsList } from '../components/leave/generate-results-list';
import type { GenerationResultRow } from '../lib/leave-generation-results';
import type { LeaveYearGrantFigures } from '../core/leave-generation';

const L = messages.admin.leave as unknown as Record<string, string>;

const figures = (over: Partial<LeaveYearGrantFigures> = {}): LeaveYearGrantFigures => ({
  entitlementTable: 'AL Executive',
  serviceYears: 3,
  tier: { fromYears: 2, toYears: 5 },
  annualEntitlement: 14,
  eligibleServiceDays: 365,
  earnedToDate: null,
  carryForwardDays: 10,
  carryForwardPercent: null,
  actualCarryForward: 10,
  maximumBalance: null,
  existingBalance: 12,
  calculatedEntitlement: 14,
  finalBalance: 24,
  warnings: ['carry_forfeited'],
  ...over,
});

const rows: GenerationResultRow[] = [
  {
    employmentId: 'e1',
    name: 'Aina',
    employeeCode: 'EMP-1',
    position: 'Technician',
    status: 'granted',
    days: 14,
    notIncluded: null,
    reasons: [
      { leaveTypeId: 'lt-m', leaveTypeName: 'Maternity Leave', reason: { key: 'generateOutcome_not_eligible', fix: 'leaveTypes' } },
      { leaveTypeId: 'lt-s', leaveTypeName: 'Study Leave', reason: { key: 'generateReason_no_band', fix: 'entitlementTables' } },
    ],
    lines: [
      { leaveTypeId: 'lt-a', leaveTypeName: 'Annual Leave', reason: null, figures: figures() },
      {
        leaveTypeId: 'lt-s',
        leaveTypeName: 'Study Leave',
        reason: { key: 'generateReason_no_band', fix: 'entitlementTables' },
        figures: figures({
          entitlementTable: null,
          tier: null,
          annualEntitlement: 0,
          carryForwardDays: 0,
          actualCarryForward: null,
          existingBalance: null,
          calculatedEntitlement: null,
          finalBalance: null,
          warnings: [],
        }),
      },
      {
        leaveTypeId: 'lt-e',
        leaveTypeName: 'Earned Leave',
        reason: null,
        figures: figures({ tier: { fromYears: 10, toYears: null }, earnedToDate: 4.99, carryForwardPercent: 50, carryForwardDays: 4, maximumBalance: 30, warnings: [] }),
      },
    ],
  },
  { employmentId: 'e2', name: 'Bala', employeeCode: null, position: null, status: 'not_granted', days: null, notIncluded: null, reasons: [
    { leaveTypeId: 'lt-s', leaveTypeName: 'Study Leave', reason: { key: 'generateOutcome_no_entitlement', fix: 'entitlementTables' } },
  ] },
];

const mount = (r: GenerationResultRow[]) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <GenerateResultsList rows={r} year={2026} title="Results" size={25} newDays />
    </NextIntlClientProvider>,
  );
const line = (id: string) => screen.getByRole('table', { name: 'Results' }).querySelector<HTMLElement>(`tr[data-employee="${id}"]`)!;
const details = (id: string) => screen.getByRole('table', { name: 'Results' }).querySelector<HTMLElement>(`tr[data-details="${id}"]`);
const figureTable = () => screen.queryByRole('table', { name: L.generateFiguresAria.replace('{name}', 'Aina') });

describe('a4c7243d stage 3 · the results list shows the engine figures', () => {
  it('one line for each employee; the figures are one click away and go with another', async () => {
    const user = userEvent.setup();
    mount(rows);
    expect(screen.getByRole('table', { name: 'Results' }).querySelectorAll('tr[data-employee]')).toHaveLength(2);
    expect(line('e1').textContent).toContain('EMP-1 · Technician');
    // One reason fits on the line, with its link; the other is counted, and is in the details.
    expect(line('e1').textContent).toContain(`Maternity Leave: ${L.generateOutcome_not_eligible}`);
    expect(line('e1').textContent).toContain('+1 more');
    expect(line('e1').textContent).toContain('1 warning');
    expect(figureTable()).toBeNull();

    const show = screen.getByRole('button', { name: 'Show details: Aina' });
    expect(show.getAttribute('aria-expanded')).toBe('false');
    await user.click(show);
    expect(figureTable()).toBeTruthy();
    const hide = screen.getByRole('button', { name: 'Hide details: Aina' });
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(hide.getAttribute('aria-controls')!)).toBe(details('e1'));
    await user.click(hide);
    expect(figureTable()).toBeNull();
  });

  it('prints every column, the values as given, the reason once and the warnings', async () => {
    const user = userEvent.setup();
    mount(rows);
    await user.click(screen.getByRole('button', { name: 'Show details: Aina' }));
    const table = figureTable()!;
    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual([
      L.generateIssuesType,
      L.generateFigureCol_table,
      L.generateFigureCol_service,
      L.generateFigureCol_tier,
      L.generateFigureCol_annual,
      L.generateFigureCol_serviceDays,
      L.generateFigureCol_earned,
      L.generateFigureCol_carryDays,
      L.generateFigureCol_actualCarry,
      L.generateFigureCol_maxBalance,
      L.generateFigureCol_existing,
      L.generateFigureCol_calculated,
      L.generateFigureCol_final,
      L.generateFigureCol_warning,
    ]);
    const cells = (name: string) => {
      const tr = within(table).getByRole('rowheader', { name }).closest('tr')!;
      return [...tr.querySelectorAll('td')].map((td) => td.textContent);
    };
    expect(cells('Annual Leave')).toEqual([
      'AL Executive', '3 years', '2 to less than 5 years', '14.00', '365', '—', '10.00', '10.00', L.generateFigureNoLimit, '12.00', '14.00', '24.00',
      L.generateFigureWarn_carry_forfeited,
    ]);
    expect(cells('Study Leave')).toEqual([
      '—', '3 years', '—', '0.00', '365', '—', '0.00', '—', L.generateFigureNoLimit, '—', '—', '—',
      `${L.generateReason_no_band} ${L.generateResultFix}`,
    ]);
    expect(cells('Earned Leave').slice(2, 9)).toEqual(['10 years onwards', '14.00', '365', '4.99', '50%, up to 4.00', '10.00', '30.00']);
    // The Study reason is in the table, so it is not repeated as a line; Maternity (no figures) keeps its line.
    expect(details('e1')!.textContent!.split(L.generateReason_no_band)).toHaveLength(2);
    expect(details('e1')!.textContent).toContain(`Maternity Leave: ${L.generateOutcome_not_eligible}`);
    // Wide table: it scrolls sideways like the sibling tables, by keyboard too, and the leave type stays in view.
    expect(table.parentElement!.className).toContain('overflow-x-auto');
    expect(table.parentElement!.tabIndex).toBe(0);
    for (const th of table.querySelectorAll('tr > th:first-child')) expect(th.className).toMatch(/\bsticky left-0\b/);
  });

  it('a row without figures (the run history) shows its reasons and no table of figures', async () => {
    const user = userEvent.setup();
    mount([rows[1]]);
    expect(line('e2').textContent).toContain(`Study Leave: ${L.generateOutcome_no_entitlement}`);
    await user.click(screen.getByRole('button', { name: 'Show details: Bala' }));
    expect(details('e2')!.textContent).toContain(`Study Leave: ${L.generateOutcome_no_entitlement}`);
    expect(details('e2')!.querySelector('table')).toBeNull();
  });
});
