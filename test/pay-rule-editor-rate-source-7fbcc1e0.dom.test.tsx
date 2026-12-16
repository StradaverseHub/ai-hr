vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
/**
 * 7fbcc1e0 — Pay Items › How the amount is worked out: "Per day" with its rate source, rendered.
 *
 * A new item is offered "Per day" priced at the employee's own daily rate (it saves no rate of its own). An item already
 * set to a fixed per-day rate shows both choices, keeps its rate and saves exactly what it saved before until the
 * administrator switches it. The rule the form submits is the hidden `rule` field the server validates.
 */
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const actions = vi.hoisted(() => ({ search: vi.fn(async () => []), preview: vi.fn(async () => ({ ok: false, error: 'x' })), draft: vi.fn() }));
vi.mock('../app/admin/pay-components/actions', () => ({
  searchPreviewEmployeesAction: actions.search, previewPayRuleAction: actions.preview, draftPayRuleAction: actions.draft,
}));
vi.mock('next-intl', () => ({ useTranslations: () => ((key: string) => key) }));
import { PayRuleEditor } from '../app/admin/pay-components/pay-rule-editor';
import type { PayRule } from '../core/pay-rule';

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); });

const props = { code: 'DAILY_WAGES', kind: 'allowance', prorates: false, rule: null as PayRule | null, aiEnabled: false, payItems: [], previewEmployees: [] };
const submitted = () => JSON.parse((document.querySelector('input[name="rule"]') as HTMLInputElement).value);
const kindSelect = () => screen.getByRole('option', { name: 'kind_per_day' }).closest('select') as HTMLSelectElement;
const employeeCard = () => screen.getByRole('radio', { name: /rateSource_employee_daily_rate/ });

describe('7fbcc1e0 — the per-day rate source on the Pay Items screen', () => {
  it('offers Per day on a new item, priced at the employee daily rate, with no rate box and no fixed choice', () => {
    render(<PayRuleEditor {...props} />);
    // Offered as a current choice, not marked as an existing (legacy) calculation.
    expect(screen.getByRole('option', { name: 'kind_per_day' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'kind_per_day · legacyInputType' })).toBeNull();
    fireEvent.change(kindSelect(), { target: { value: 'per_day' } });
    expect(employeeCard()).toBeChecked();
    expect(screen.queryByRole('radio', { name: /rateSource_fixed/ })).toBeNull();
    expect(screen.queryByText('rateDayLabel')).toBeNull();
    expect(screen.getByText('rateSourceEmployeeNote')).toBeVisible();
    expect(submitted()).toEqual({ kind: 'per_day', rateSource: 'employee_daily_rate' });
  });

  it('keeps an existing fixed per-day item exactly as saved until the administrator switches it', () => {
    render(<PayRuleEditor {...props} rule={{ kind: 'per_day', rate: 50 }} />);
    const fixed = screen.getByRole('radio', { name: /rateSource_fixed/ });
    expect(fixed).toBeChecked();
    expect(employeeCard()).not.toBeChecked();
    expect(screen.getByText('rateDayLabel')).toBeVisible();
    expect(submitted()).toEqual({ kind: 'per_day', rate: 50 });

    fireEvent.click(employeeCard());
    expect(screen.queryByText('rateDayLabel')).toBeNull();
    expect(submitted()).toEqual({ kind: 'per_day', rateSource: 'employee_daily_rate' });

    fireEvent.click(fixed);
    expect(submitted()).toEqual({ kind: 'per_day', rate: 50 });
  });

  it('reopens an employee-daily-rate item on its own choice', () => {
    render(<PayRuleEditor {...props} rule={{ kind: 'per_day', rateSource: 'employee_daily_rate' }} />);
    expect(employeeCard()).toBeChecked();
    expect(screen.queryByRole('radio', { name: /rateSource_fixed/ })).toBeNull();
    expect(submitted()).toEqual({ kind: 'per_day', rateSource: 'employee_daily_rate' });
  });

  it('keeps the assistant catalogue panel to its three input types', () => {
    render(<PayRuleEditor {...props} catalogueOnly />);
    const select = document.querySelector('select') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['fixed', 'formula', 'formula_builder']);
  });
});
