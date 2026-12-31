vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));
/**
 * Board db45b286 — what Pay Items and Pay Formula Builder show about the two ORP totals, in the shipping words:
 *  - both totals can be chosen in a formula, in every language;
 *  - the pay items the total counts are listed, and follow the ticks on the form at once;
 *  - an item worked out from a total and ticked for it is named as not counted, on its own form and in the list;
 *  - "Check against an employee" shows how the total was reached, amount by amount, and says so plainly when it cannot.
 * Fictional data only. The server actions are stubbed; the item list is worked out by the real screen code.
 */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vietnamese from '../messages/vi.json';
import zh from '../messages/zh.json';

const actions = vi.hoisted(() => ({ search: vi.fn(async () => []), preview: vi.fn(), draft: vi.fn() }));
vi.mock('../app/admin/pay-components/actions', () => ({ searchPreviewEmployeesAction: actions.search, previewPayRuleAction: actions.preview, draftPayRuleAction: actions.draft }));
const builder = vi.hoisted(() => ({ idle: vi.fn() }));
vi.mock('../app/payroll/formula-builder/actions', () => ({
  saveFormulaAction: builder.idle, testFormulaAction: builder.idle, sampleFormulaAction: builder.idle, formulaStateAction: builder.idle, deleteFormulaAction: builder.idle,
  saveAccumulationAction: builder.idle, searchFormulaEmployeesAction: builder.idle, listFormulaBatchesAction: builder.idle,
}));
import { OrpConfig } from '../app/admin/pay-components/orp-config';
import { OrpDraftProvider, type OrpCatalogueItem } from '../app/admin/pay-components/orp-draft';
import { PayRuleEditor } from '../app/admin/pay-components/pay-rule-editor';
import { FormulaEditor } from '../app/payroll/formula-builder/editor';
import type { FormulaBuilderOptions } from '../app/payroll/formula-builder/ui-types';
import type { PayRule } from '../core/pay-rule';

const catalogues = { en, ms, zh, ta, th, vi: vietnamese };
const words = en.payRule, formWords = en.payComponents;
const saved = (code: string, name: string, extra: Partial<OrpCatalogueItem> = {}): OrpCatalogueItem => ({ code, name, kind: 'allowance', rule: null, nonPayable: false, orpUnpaidLeave: false, orpOvertime: false, ...extra });
const ITEMS = [
  saved('TRAVEL', 'Travel Allowance', { orpUnpaidLeave: true, orpOvertime: true }),
  saved('COMM', 'Commission', { orpUnpaidLeave: true }),
  saved('PHONE', 'Telephone Allowance', { orpOvertime: true }),
  saved('OT20', 'Overtime 2.0', { orpOvertime: true, rule: { kind: 'formula', start: { ref: 'overtime_orp' }, terms: [] } }),
  saved('EPF_ADV', 'Advance', { kind: 'deduction', orpUnpaidLeave: true, orpOvertime: true }),
];
const employee = { employmentId: '10000000-0000-4000-8000-000000000001', name: 'Fictional Employee', employeeCode: 'FIXTURE' };
const uses = (ref: 'overtime_orp' | 'unpaid_leave_orp'): PayRule => ({ kind: 'formula', start: { ref }, terms: [] });

function payItem(rule: PayRule | null, ticks: { orpUnpaidLeave?: boolean; orpOvertime?: boolean } = {}, code = 'OT15', locale: keyof typeof catalogues = 'en') {
  const initial = { code, kind: 'allowance', rule, orpUnpaidLeave: ticks.orpUnpaidLeave ?? false, orpOvertime: ticks.orpOvertime ?? false };
  return render(
    <NextIntlClientProvider locale={locale} messages={catalogues[locale]}>
      <form>
        <OrpDraftProvider items={ITEMS} initial={initial}>
          <OrpConfig orpUnpaidLeave={initial.orpUnpaidLeave} orpOvertime={initial.orpOvertime} kind="allowance" />
          <PayRuleEditor code={code} kind="allowance" prorates={false} rule={rule} aiEnabled={false} payItems={ITEMS.map(({ code: c, name }) => ({ code: c, name }))} previewEmployees={[employee]} />
        </OrpDraftProvider>
      </form>
    </NextIntlClientProvider>,
  );
}
const list = (ref: string) => within(screen.getByTestId(`orp-items-${ref}`)).getAllByRole('listitem').map((li) => li.textContent);
const tick = (label: string) => fireEvent.click(screen.getByRole('checkbox', { name: new RegExp('^' + label.replace(/[()]/g, '\\$&')) }));

beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

describe('db45b286 — Pay Items', () => {
  it.each(Object.keys(catalogues) as (keyof typeof catalogues)[])('%s: both totals can be chosen in a formula, under their own names', (locale) => {
    payItem({ kind: 'formula', start: { ref: 'basic' }, terms: [] }, {}, 'OT15', locale);
    const t = catalogues[locale].payRule;
    expect(t.operand_unpaid_leave_orp).not.toBe(t.operand_overtime_orp);
    expect(screen.getAllByRole('option', { name: t.operand_unpaid_leave_orp }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('option', { name: t.operand_overtime_orp }).length).toBeGreaterThan(0);
  });

  it('lists what each total counts, and never a deduction', () => {
    payItem(uses('overtime_orp'));
    expect(list('overtime_orp')).toEqual([words.operand_basic, 'Telephone Allowance (PHONE)', 'Travel Allowance (TRAVEL)']);
    expect(screen.queryByTestId('orp-items-unpaid_leave_orp')).toBeNull();
    // Overtime 2.0 is ticked, but is itself worked out from this total.
    expect(screen.getByTestId('orp-items-overtime_orp')).toHaveTextContent('Ticked but not counted, because they are worked out from this total: Overtime 2.0 (OT20).');
    cleanup();
    payItem(uses('unpaid_leave_orp'));
    expect(list('unpaid_leave_orp')).toEqual([words.operand_basic, 'Commission (COMM)', 'Travel Allowance (TRAVEL)']);
  });

  it('shows no list while the formula uses neither total', () => {
    payItem({ kind: 'formula', start: { ref: 'basic' }, terms: [] });
    expect(screen.queryByTestId('orp-items-overtime_orp')).toBeNull();
    expect(screen.queryByTestId('orp-items-unpaid_leave_orp')).toBeNull();
  });

  it('warns at once when the item is ticked for the total it is worked out from, and only then', () => {
    payItem(uses('overtime_orp'));
    expect(screen.queryByTestId('orp-own-total-overtime_orp')).toBeNull();
    tick(formWords.orpOvertimeLabel);
    expect(screen.getByTestId('orp-own-total-overtime_orp')).toHaveTextContent(formWords.orpOwnTotalOvertime);
    expect(list('overtime_orp')).toEqual([words.operand_basic, 'Telephone Allowance (PHONE)', 'Travel Allowance (TRAVEL)']);
    expect(document.querySelector<HTMLInputElement>('input[name="orpOvertime"]')!.checked, 'the choice is kept').toBe(true);
    // Ticked for the other total, it is counted there: no warning.
    tick(formWords.orpOvertimeLabel);
    tick(formWords.orpUnpaidLeaveLabel);
    expect(screen.queryByTestId('orp-own-total-overtime_orp')).toBeNull();
    expect(screen.queryByTestId('orp-own-total-unpaid_leave_orp')).toBeNull();
  });

  it('shows how the total was reached for an employee, and no smaller figure when it is not available', async () => {
    actions.preview.mockResolvedValueOnce({
      ok: true, amount: 3600, scope: { basic: 3000, days: 31, hours: 0 }, inputs: [], zeroDivisor: null, steps: [],
      orpTotals: { overtime_orp: { basic: 3000, parts: [{ code: 'PHONE', amount: 100 }, { code: 'TRAVEL', amount: 500 }], total: 3600 } },
    });
    payItem(uses('overtime_orp'));
    fireEvent.click(screen.getByRole('button', { name: words.previewRun }));
    const parts = await screen.findByTestId('orp-parts-overtime_orp');
    expect(within(parts).getAllByRole('term').map((dt, i) => [dt.textContent, within(parts).getAllByRole('definition')[i].textContent])).toEqual([
      [words.operand_basic, '3,000.00'], ['Telephone Allowance (PHONE)', '100.00'], ['Travel Allowance (TRAVEL)', '500.00'], [words.operand_overtime_orp, '3,600.00'],
    ]);
    expect(actions.preview).toHaveBeenCalledWith(expect.objectContaining({ rule: uses('overtime_orp'), employmentId: employee.employmentId }));

    cleanup();
    actions.preview.mockResolvedValueOnce({ ok: false, message: words.orpTotalUnavailable });
    payItem(uses('overtime_orp'));
    fireEvent.click(screen.getByRole('button', { name: words.previewRun }));
    await waitFor(() => expect(document.body).toHaveTextContent(words.orpTotalUnavailable));
    expect(screen.queryByTestId('orp-parts-overtime_orp')).toBeNull();
  });
});

describe('db45b286 — Pay Formula Builder', () => {
  const options: FormulaBuilderOptions = {
    companies: [{ id: 'company', name: 'Fictional Company' }], employees: [], cycles: [], payItems: [{ code: 'OT15', name: 'Overtime 1.5' }], activeFormulas: [], accumulations: [],
    capabilities: { view: true, edit: true, test: true, activate: true, deactivate: false, delete: true },
    orpItems: { overtime_orp: { counted: [{ code: 'TRAVEL', name: 'Travel Allowance' }], leftOut: [] }, unpaid_leave_orp: { counted: [], leftOut: [] } },
  };
  it('lists the items of a total as soon as the formula uses it', () => {
    render(<NextIntlClientProvider locale="en" messages={en}><FormulaEditor initial={null} options={options} /></NextIntlClientProvider>);
    const source = screen.getByRole('textbox', { name: en.payFormula.source });
    fireEvent.change(source, { target: { value: 'Return {#Basic}' } });
    expect(screen.queryByTestId('orp-items-overtime_orp')).toBeNull();
    fireEvent.change(source, { target: { value: 'Return {#OvertimeORP} / 26' } });
    expect(list('overtime_orp')).toEqual([words.operand_basic, 'Travel Allowance (TRAVEL)']);
    expect(screen.queryByTestId('orp-items-unpaid_leave_orp')).toBeNull();
    fireEvent.change(source, { target: { value: 'Return {#UnpaidLeaveORP}' } });
    expect(list('unpaid_leave_orp')).toEqual([words.operand_basic]);
    expect(screen.getByTestId('orp-items-unpaid_leave_orp')).toHaveTextContent(words.orpItemsNone);
  });
});
