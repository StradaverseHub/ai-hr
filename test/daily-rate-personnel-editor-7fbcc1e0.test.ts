/**
 * 7fbcc1e0 — THE PERSONNEL PAY-COMPONENT EDITOR WORDS THE EMPLOYEE-DAILY-RATE REFUSAL IN THE READER'S LANGUAGE.
 *
 * The core write guard (writeEmploymentPayComponent) refuses an employee-daily-rate pay item as a recurring row from
 * every caller; test/daily-rate-recurring-guard-7fbcc1e0.test.ts proves the refusal itself. This editor resolves its
 * own messages rather than reusing the Fixed Transaction screen's, so the refusal must be mapped here too, or the
 * operator sees the service's raw English sentence in the URL and on the page. Fictional values only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EmployeeDailyRateRecurringError } from '../core/pay-rule';

const { redirect, setEmploymentPayComponent } = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { url });
  }),
  setEmploymentPayComponent: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect, notFound: vi.fn(), unstable_rethrow: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (ns: string) => (key: string, args?: Record<string, unknown>) =>
    `${ns}.${key}${args ? JSON.stringify(args) : ''}`,
}));
vi.mock('../lib/authz', () => ({ requireAdmin: vi.fn(async () => ({ tenantId: 't', userId: 'u', roles: ['hr_admin'] })) }));
vi.mock('../core/pay-components', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/pay-components')>()),
  setEmploymentPayComponent,
}));

import { setEmploymentComponentAction } from '../app/admin/personnel/[employmentId]/actions';

function form(): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    employmentId: '00000000-0000-4000-8000-00000000e001',
    componentId: '00000000-0000-4000-8000-00000000c001',
    amount: '0',
    effectiveFrom: '2026-10-01',
    currency: 'MYR',
    prorate: 'inherit',
  }))
    data.set(key, value);
  return data;
}

describe('Personnel pay-component editor: employee-daily-rate refusal', () => {
  beforeEach(() => {
    redirect.mockClear();
    setEmploymentPayComponent.mockReset();
  });

  it('redirects with payRule.errors.EMPLOYEE_DAILY_RATE_RECURRING naming the pay item, not the raw English', async () => {
    setEmploymentPayComponent.mockRejectedValueOnce(new EmployeeDailyRateRecurringError('DR01'));
    await expect(setEmploymentComponentAction(form())).rejects.toThrow('NEXT_REDIRECT');
    expect(setEmploymentPayComponent).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledTimes(1);
    const url = redirect.mock.calls[0][0];
    expect(url.startsWith('/admin/personnel/00000000-0000-4000-8000-00000000e001?')).toBe(true);
    const error = new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('error');
    expect(error).toBe('payRule.errors.EMPLOYEE_DAILY_RATE_RECURRING{"code":"DR01"}');
    expect(url).not.toContain('toast=Saved');
  });

  it('still saves normally when the writer accepts the row', async () => {
    setEmploymentPayComponent.mockResolvedValueOnce(undefined);
    await expect(setEmploymentComponentAction(form())).rejects.toThrow('NEXT_REDIRECT');
    expect(redirect.mock.calls[0][0]).toContain('toast=Saved');
  });
});
