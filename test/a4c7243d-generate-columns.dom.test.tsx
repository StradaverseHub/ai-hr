/**
 * a4c7243d stage 3 — the Generate Entitlement results list, rendered with the engine's per-line figures.
 *
 * Pinned: the reporter's 14 columns in one table per employee, opened from that employee's line (ae9af453: "Show
 * details"); each value printed as the engine gave it; the reason and the warnings in the table's last column; a leave
 * type with no figures keeps its reason line; the run history (no figures) shows no table of figures.
 * fed8129b: the list is the one of the four statuses, and the details name every leave type with its reason first.
 */
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { GeneratePeople, OlderRunPeople } from '../components/leave/generate-people';
import type { GenerationPersonRow } from '../lib/leave-generation-people';
import { countPeople } from '../lib/leave-generation-status';
import type { LeaveYearGrantFigures } from '../core/leave-generation';

const L = messages.admin.leave as unknown as Record<string, string>;
const WHY = messages.admin.leaveGenerate.why;
const said = (type: string, sentence: string) => sentence.replaceAll('{type}', type).replaceAll('{year}', '2026');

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

const rows: GenerationPersonRow[] = [
  {
    employmentId: 'e1',
    name: 'Aina',
    employeeCode: 'EMP-1',
    position: 'Technician',
    status: 'ready',
    days: 14,
    why: [
      { leaveTypeId: 'lt-a', leaveTypeName: 'Annual Leave', code: 'added', days: 14 },
      { leaveTypeId: 'lt-s', leaveTypeName: 'Study Leave', code: 'no_band' },
      { leaveTypeId: 'lt-m', leaveTypeName: 'Maternity Leave', code: 'not_eligible' },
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
  { employmentId: 'e2', name: 'Bala', employeeCode: null, position: null, status: 'not_eligible', days: null, why: [
    { leaveTypeId: 'lt-s', leaveTypeName: 'Study Leave', code: 'no_entitlement' },
  ] },
];

const mount = (r: GenerationPersonRow[], older = false) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      {older ? (
        <OlderRunPeople rows={r} year={2026} title="Results" />
      ) : (
        <GeneratePeople
          people={countPeople(r.map((x) => x.status))}
          year={2026}
          title="Results"
          filter={null}
          onFilter={() => {}}
          first={{ rows: r, next: null, total: { count: r.length, capped: false } }}
          load={async () => ({ ok: false, error: 'not asked for' })}
        />
      )}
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
    // One reason fits on the line, with its link; the others are counted, and are in the details.
    expect(line('e1').textContent).toContain(said('Annual Leave', WHY.ready));
    expect(line('e1').textContent).toContain('+2 more');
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
    // Every leave type is named with its reason above the figures; Maternity has no figures and only that line.
    expect([...details('e1')!.querySelectorAll('li')].map((li) => li.textContent!.trim())).toEqual([
      `Annual Leave: ${said('Annual Leave', WHY.ready)}`,
      `Study Leave: ${said('Study Leave', WHY.no_band)} ${L.generateResultFix}`,
      `Maternity Leave: ${said('Maternity Leave', WHY.not_eligible)} ${L.generateResultFix}`,
    ]);
    // Wide table: it scrolls sideways like the sibling tables, by keyboard too, and the leave type stays in view.
    expect(table.parentElement!.className).toContain('overflow-x-auto');
    expect(table.parentElement!.tabIndex).toBe(0);
    for (const th of table.querySelectorAll('tr > th:first-child')) expect(th.className).toMatch(/\bsticky left-0\b/);
  });

  it('a row without figures (the run history) shows its reasons and no table of figures', async () => {
    const user = userEvent.setup();
    mount([rows[1]], true);
    expect(line('e2').textContent).toContain(said('Study Leave', WHY.no_band));
    // An earlier run kept no days, so there is no column for them.
    expect(within(screen.getByRole('table', { name: 'Results' })).queryByRole('columnheader', { name: messages.admin.leaveGenerate.results.newDays })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show details: Bala' }));
    expect(details('e2')!.textContent).toContain(`Study Leave: ${said('Study Leave', WHY.no_band)}`);
    expect(details('e2')!.querySelector('table')).toBeNull();
  });
});
