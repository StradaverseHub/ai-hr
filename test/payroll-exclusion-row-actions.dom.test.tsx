/**
 * Board 6c833a14 — Payroll > Payroll Exclusion row actions, PROVED BY RENDERING (app/payroll/exclusion/exclusion-dialog.tsx).
 *
 * Edit and Remove show only for a reader holding payroll.exclusion.edit / payroll.exclusion.remove for the row's company
 * (the page reads both with payrollExclusionActionsAllowed; the services still refuse without them, proved against a
 * database in test/payroll-exclusion-db.test.ts). View is always there. A removed row offers View only. The two server
 * actions are stubbed (they reach Postgres on import). Labels are their own key names: this test is about which
 * controls render, not their wording. All names are invented.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/payroll/exclusion',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../app/payroll/exclusion/actions', () => ({
  savePayrollExclusionAction: vi.fn(), removePayrollExclusionAction: vi.fn(), payrollExclusionFactsAction: vi.fn(),
}));

import { ExclusionRowActions, type ExclusionDialogLabels, type ExclusionDialogRecord } from '../app/payroll/exclusion/exclusion-dialog';

const LABELS = new Proxy({} as Record<string, unknown>, {
  get: (_t, key) => key === 'discard' ? { title: 'discardTitle', keep: 'keepEditing', discard: 'discard' }
    : key === 'warnings' ? { loan: 'loan', claim: 'claim', cp38: 'cp38', zakat: 'zakat', fixedItem: 'fixedItem' }
      : String(key),
}) as unknown as ExclusionDialogLabels;

const RECORD: ExclusionDialogRecord = {
  id: '11111111-1111-4111-8111-111111111111', employmentId: '22222222-2222-4222-8222-222222222222',
  companyId: '33333333-3333-4333-8333-333333333333', employeeName: 'Fictional Seconded Abroad', employeeCode: 'FX-001',
  company: 'Fictional Holdings', department: null, position: null, basicSalary: '3000.00',
  effectiveFrom: '2026-11-01', effectiveTo: null, reason: 'Paid by the fictional overseas entity', removed: false,
};

function renderRow(record: ExclusionDialogRecord, canEdit: boolean, canRemove: boolean) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ExclusionRowActions record={record} returnTo="/payroll/exclusion" labels={LABELS} history={[]} removeDescription="removeConfirm"
        canEdit={canEdit} canRemove={canRemove} />
    </NextIntlClientProvider>,
  );
}
const button = (name: string) => screen.queryByRole('button', { name });

describe('6c833a14 Payroll Exclusion row actions follow the reader\'s permission keys', () => {
  it('shows View, Edit and Remove to a reader holding both keys', () => {
    renderRow(RECORD, true, true);
    expect(button('view')).not.toBeNull();
    expect(button('edit')).not.toBeNull();
    expect(button('remove')).not.toBeNull();
  });

  it('hides Edit without payroll.exclusion.edit and Remove without payroll.exclusion.remove', () => {
    const { unmount } = renderRow(RECORD, false, true);
    expect(button('view')).not.toBeNull();
    expect(button('edit')).toBeNull();
    expect(button('remove')).not.toBeNull();
    unmount();
    renderRow(RECORD, true, false);
    expect(button('edit')).not.toBeNull();
    expect(button('remove')).toBeNull();
  });

  it('a reader with neither key, or a removed row, gets View only', () => {
    const { unmount } = renderRow(RECORD, false, false);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['view']);
    unmount();
    renderRow({ ...RECORD, removed: true }, true, true);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['view']);
  });
});
