/**
 * 0cb383b6 (plan rev 1, Change 3) — the Unlock confirmation states the status change.
 *
 * The summary card of /payroll/[batchId]/unlock gains two rows after Company, Period, Cycle and Payslips:
 * "Current status: Closed" and "New status: Processed", in the Payroll Process list's own status words.
 * Copy only: the refusals, their order and the form are unchanged, and a refusal screen shows no summary at all.
 *
 * The page is rendered for real (its async server component, called and mounted) with every data and session
 * read mocked at the module boundary; the strings come from the real message catalogues, so a missing key would
 * render as `undefined` and fail here as well as in test/i18n-coverage.test.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import en from '../messages/en.json';
import type { UnlockPreview } from '../core/payroll';

type Dict = Record<string, unknown>;
const lookup = (root: unknown, key: string) => key.split('.').reduce<unknown>((value, part) => (value as Dict | undefined)?.[part], root);

const closedRun = (): UnlockPreview => ({
  status: 'closed',
  companyId: '22222222-2222-4222-8222-222222222222',
  companyName: 'Cendana Holdings Sdn Bhd (fictional)',
  payPeriod: '2026-11',
  runType: 'regular',
  payrollCycleName: 'Monthly',
  payslipCount: 100,
  historyImport: false,
  permitted: true,
  adoptedByImport: false,
  warnings: { paymentDisbursed: false, statutoryFiled: false, statutoryFiledCount: 0, statutoryReportCount: 0 },
  reprocessRequired: 0,
});

const state = vi.hoisted(() => ({ enabled: true, preview: null as unknown }));
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  // The real English catalogue; `{name}` arguments substituted, anything else (plural) left as written.
  getTranslations: async (namespace: string) => (key: string, args?: Record<string, unknown>) => {
    const value = lookup(lookup(en, namespace), key);
    if (typeof value !== 'string') return undefined;
    return value.replace(/\{(\w+)\}/g, (whole, name: string) => (args && name in args ? String(args[name]) : whole));
  },
}));
vi.mock('../lib/authz', () => ({ requireAdmin: async () => ({ tenantId: 'fixture-tenant' }) }));
vi.mock('../core/entitlements', () => ({ settingEnabledOrDefault: (_s: unknown, key: string) => key === 'payroll.unlock_enabled' && state.enabled }));
vi.mock('../core/payroll', () => ({ unlockClosedBatchPreview: async () => state.preview }));
vi.mock('../app/payroll/actions', () => ({ unlockAction: vi.fn() }));

import UnlockPayrollPage from '../app/payroll/[batchId]/unlock/page';

const BATCH_ID = '11111111-1111-4111-8111-111111111111';
const LABEL = { current: 'Current status', next: 'New status' };
const VALUE = { closed: 'Closed', processed: 'Processed' };

async function show(preview: UnlockPreview, enabled = true) {
  Object.assign(state, { enabled, preview });
  render(await UnlockPayrollPage({ params: Promise.resolve({ batchId: BATCH_ID }), searchParams: Promise.resolve({}) }));
}
/** The summary card's rows, label → value, in rendered order. */
function summaryRows(): [string, string][] {
  const grid = screen.getByText(LABEL.current).parentElement!.parentElement!;
  return [...grid.children].map((row) => [row.children[0].textContent ?? '', row.children[1].textContent ?? '']);
}

afterEach(() => {
  cleanup();
  Object.assign(state, { enabled: true, preview: null });
});

describe('0cb383b6 · Unlock confirmation shows the status change', () => {
  it('adds Current status: Closed and New status: Processed after the existing summary rows', async () => {
    await show(closedRun());
    // Independent expected values: the English words written out here, not read from the page's own lookups.
    expect(summaryRows()).toEqual([
      [en.payroll.list.colCompany, 'Cendana Holdings Sdn Bhd (fictional)'],
      ['Period', 'November 2026'],
      ['Cycle', 'Monthly'],
      ['Payslips', '100'],
      [LABEL.current, VALUE.closed],
      [LABEL.next, VALUE.processed],
    ]);
    // The rest of the confirmation is unchanged: the question, the reason and Yes / No.
    expect(screen.getByRole('textbox')).toHaveAttribute('name', 'reason');
    expect(screen.getByRole('button', { name: en.payroll.batch.unlockConfirmYes })).toBeVisible();
    expect(screen.getByRole('link', { name: en.payroll.batch.closeConfirmNo })).toHaveAttribute('href', '/payroll');
  });

  it('keeps Closed → Processed when the change log will mark employees, and still states who is marked', async () => {
    await show({ ...closedRun(), reprocessRequired: 3, warnings: { paymentDisbursed: true, statutoryFiled: true, statutoryFiledCount: 2, statutoryReportCount: 2 } });
    expect(summaryRows().slice(-2)).toEqual([[LABEL.current, VALUE.closed], [LABEL.next, VALUE.processed]]);
    expect(screen.getByText(/will be marked Reprocess Required/)).toBeVisible();
    expect(screen.getByText(en.payroll.batch.unlockWarnPayment)).toBeVisible();
    expect(screen.getByText(en.payroll.batch.unlockWarnStatutory)).toBeVisible();
  });

  it.each([
    ['the switch is off', { enabled: false, preview: {} }, en.payroll.batch.unlockDisabled],
    ['the operator lacks payroll.unlock', { enabled: true, preview: { permitted: false } }, en.payroll.batch.unlockPermissionDenied],
    ['the run is not closed', { enabled: true, preview: { status: 'processed' } }, en.payroll.batch.unlockNotClosed],
    ['the row is imported history', { enabled: true, preview: { historyImport: true } }, en.payroll.batch.unlockNotClosed],
    ['the run was overwritten by import', { enabled: true, preview: { adoptedByImport: true } }, en.payroll.batch.unlockOverwrittenByImport],
  ] as const)('shows no status rows and no form when %s (refusals unchanged)', async (_case, given, reason) => {
    await show({ ...closedRun(), ...given.preview } as UnlockPreview, given.enabled);
    expect(screen.getByText(reason)).toBeVisible();
    expect(screen.queryByText(LABEL.current)).toBeNull();
    expect(screen.queryByText(LABEL.next)).toBeNull();
    expect(screen.queryByRole('button', { name: en.payroll.batch.unlockConfirmYes })).toBeNull();
  });

  it('has both labels and both status words, translated, in all six catalogues', () => {
    const read = (locale: string) => JSON.parse(fs.readFileSync(path.resolve(__dirname, `../messages/${locale}.json`), 'utf8')) as Dict;
    const english = read('en');
    for (const locale of ['en', 'ms', 'zh', 'ta', 'th', 'vi']) {
      const messages = read(locale);
      for (const key of ['payroll.batch.unlockSummaryCurrentStatus', 'payroll.batch.unlockSummaryNewStatus', 'payroll.list.status.closed', 'payroll.list.status.processed']) {
        const value = lookup(messages, key);
        expect(typeof value === 'string' && value.trim().length > 0, `${locale} ${key}`).toBe(true);
        if (locale !== 'en' && key.startsWith('payroll.batch.')) expect(value, `${locale} ${key} is translated`).not.toBe(lookup(english, key));
      }
    }
  });
});
