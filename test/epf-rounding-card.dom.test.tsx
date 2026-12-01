/** Board e742b5d2 — Payroll Settings ▸ Statutory Configuration ▸ EPF: the EPF Contribution Rounding Method card.
 * Rendered with the real English catalogue. It shows both methods with the saved one selected (Round by Table for a
 * company that never chose), the scope lines, the company picker only for several companies, and Save posts the
 * company and the chosen method through the frame-keeping form. All names are invented. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { EpfRoundingCard, type EpfRoundingCompany } from '../app/payroll/configuration/epf/rounding-card';
import type { ActionNavigation } from '../lib/action-navigation';

const config = en.payroll.config as unknown as Record<string, string>;
const t = (key: string) => {
  expect(config[key], `payroll.config.${key} exists`).toBeTypeOf('string');
  return config[key];
};
const ALPHA: EpfRoundingCompany = { companyId: '11111111-1111-4111-8111-111111111111', name: 'Fictional Alpha Sdn Bhd', rounding: 'table' };
const BETA: EpfRoundingCompany = { companyId: '22222222-2222-4222-8222-222222222222', name: 'Fictional Beta Sdn Bhd', rounding: 'next_ringgit' };

function renderCard(companies: EpfRoundingCompany[], selected: EpfRoundingCompany | undefined, action = vi.fn(async (_f: FormData): Promise<ActionNavigation> => ({ navigate: '/payroll/configuration/epf?company=x' }))) {
  render(<NextIntlClientProvider locale="en" messages={en}>
    <EpfRoundingCard t={t} companies={companies} selected={selected} href={(id) => `/payroll/configuration/epf?company=${id}`} action={action} />
  </NextIntlClientProvider>);
  return action;
}
beforeEach(() => { router.push.mockReset(); });
afterEach(cleanup);

describe('e742b5d2 EPF Contribution Rounding Method card', () => {
  it('shows both methods with their descriptions, Round by Table selected for a company that never chose, and what it applies to', () => {
    renderCard([ALPHA], ALPHA);
    expect(screen.getByRole('heading', { name: 'EPF Contribution Rounding Method' })).toBeTruthy();
    const table = screen.getByRole('radio', { name: /Round by Table/ }) as HTMLInputElement;
    const next = screen.getByRole('radio', { name: /Round to Next Ringgit/ }) as HTMLInputElement;
    expect(table.checked).toBe(true);
    expect(next.checked).toBe(false);
    expect(screen.getByText('Round the calculated EPF contribution up to the next whole RM1.')).toBeTruthy();
    expect(screen.getByText(/including the relevant RM20 and RM100 wage-band rules/)).toBeTruthy();
    expect(screen.getByText(/Applies to: Manual \(by percentage\), Top-up \(existing percentage election\) and Semi-Auto \(employee rate only\)/)).toBeTruthy();
    expect(screen.getByText(/Auto \(statutory\) is not affected\. Closed and released payroll is never recalculated/)).toBeTruthy();
    // One company: named, no picker.
    expect(screen.getByText('Fictional Alpha Sdn Bhd')).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('offers a company picker for several companies and shows the selected company saved choice', () => {
    renderCard([ALPHA, BETA], BETA);
    const picker = screen.getByRole('combobox', { name: 'Company' }) as HTMLSelectElement;
    expect(picker.value).toBe(BETA.companyId);
    expect([...picker.options].map((o) => o.textContent)).toEqual(['Fictional Alpha Sdn Bhd', 'Fictional Beta Sdn Bhd']);
    expect((screen.getByRole('radio', { name: /Round to Next Ringgit/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(picker, { target: { value: ALPHA.companyId } });
    expect(router.push).toHaveBeenCalledWith(`/payroll/configuration/epf?company=${ALPHA.companyId}`, { scroll: false });
  });

  it('Save posts the company and the chosen method, marked for in-app navigation', async () => {
    const action = renderCard([ALPHA], ALPHA);
    fireEvent.click(screen.getByRole('radio', { name: /Round to Next Ringgit/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save rounding method' })); });
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const posted = action.mock.calls[0][0];
    expect(posted.get('companyId')).toBe(ALPHA.companyId);
    expect(posted.get('epfRateRounding')).toBe('next_ringgit');
    expect(posted.get('__aihrNavigation')).toBe('client');
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/payroll/configuration/epf?company=x'));
  });

  it('says so when there is no Malaysian company to set', () => {
    renderCard([], undefined);
    expect(screen.getByText('There is no Malaysian company you administer in the current company selection.')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
  });
});
