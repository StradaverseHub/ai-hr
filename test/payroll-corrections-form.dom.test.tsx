import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
const mocks = vi.hoisted(() => ({ save: vi.fn(), revalidate: vi.fn(), session: { tenantId: 'actual-tenant' } }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/authz', () => ({ requireAdmin: async () => mocks.session }));
vi.mock('@/core/tenant-settings', () => ({
  setPayrollCorrectionControls: mocks.save,
  TenantSettingError: class extends Error { constructor(public readonly reason: string) { super(reason); } },
}));
import { PayrollCorrectionsForm } from '../app/payroll/setup/corrections-form';
import { savePayrollCorrections } from '../app/payroll/setup/corrections-actions';
import { TenantSettingError } from '@/core/tenant-settings';
const labels = {
  title: 'Payroll correction controls',
  label: 'Allow payroll reset and employee removal',
  description: 'Show both buttons on unpublished runs.',
  unlockLabel: 'Allow unlocking closed payroll',
  unlockDescription: 'Show Unlock on Closed payroll periods.',
  scope: 'Applies to all companies.',
  readOnly: 'Only group admins can change this setting.',
  save: 'Save correction setting',
  saving: 'Saving…',
  saved: 'Setting saved.',
};
const resetSwitch = () => screen.getByRole('switch', { name: labels.label });
const unlockSwitch = () => screen.getByRole('switch', { name: labels.unlockLabel });
const post = (fields: [string, string][]) => { const data = new FormData(); fields.forEach(([k, v]) => data.append(k, v)); return data; };
beforeEach(() => { vi.clearAllMocks(); mocks.save.mockResolvedValue({ changed: [] }); });
afterEach(cleanup);

describe('payroll correction settings form', () => {
  it('renders both saved switches, saves a change to one and reports success', async () => {
    render(<PayrollCorrectionsForm resetEnabled unlockEnabled={false} canEdit labels={labels} />);
    expect(resetSwitch()).toBeChecked();
    expect(unlockSwitch()).not.toBeChecked();
    expect(unlockSwitch()).toHaveAccessibleDescription(`${labels.unlockDescription} ${labels.scope}`);
    fireEvent.click(unlockSwitch());
    expect(unlockSwitch()).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: labels.save }));
    await screen.findByText(labels.saved);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.save).toHaveBeenCalledWith(mocks.session, { resetEnabled: true, unlockEnabled: true });
    expect(resetSwitch()).toBeChecked();
    expect(unlockSwitch()).toBeChecked();
    expect(mocks.revalidate).toHaveBeenCalledWith('/payroll', 'layout');
  });
  it('saves both switches off', async () => {
    render(<PayrollCorrectionsForm resetEnabled unlockEnabled canEdit labels={labels} />);
    fireEvent.click(resetSwitch());
    fireEvent.click(unlockSwitch());
    fireEvent.click(screen.getByRole('button', { name: labels.save }));
    await screen.findByText(labels.saved);
    expect(mocks.save).toHaveBeenCalledWith(mocks.session, { resetEnabled: false, unlockEnabled: false });
  });
  it('saves without trusting a posted tenant, setting key or value field', async () => {
    const data = post([['unlockEnabled', 'on'], ['tenantId', 'other'], ['key', 'audit.hash_chain_enabled'], ['enabled', 'on'], ['value', 'true']]);
    expect(await savePayrollCorrections({}, data)).toEqual({ saved: true });
    expect(mocks.save).toHaveBeenCalledWith(mocks.session, { resetEnabled: false, unlockEnabled: true });
  });
  it('refuses a direct POST from someone who is not a group admin, saying so, without revalidating', async () => {
    // The service re-proves group authority on every save (test/payroll-unlock-switch-0cb383b6.test.ts proves the refusal
    // writes nothing); the action turns it into the read-only message rather than a generic failure.
    mocks.save.mockRejectedValue(new TenantSettingError('not_group_admin'));
    expect(await savePayrollCorrections({}, post([['unlockEnabled', 'on']]))).toEqual({ error: 'readOnly' });
    expect(mocks.save).toHaveBeenCalledWith(mocks.session, { resetEnabled: false, unlockEnabled: true });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it('shows everyone else both current values without an editable switch or save button', () => {
    render(<PayrollCorrectionsForm resetEnabled={false} unlockEnabled canEdit={false} labels={labels} />);
    expect(resetSwitch()).toBeDisabled();
    expect(unlockSwitch()).toBeDisabled();
    expect(resetSwitch()).not.toBeChecked();
    expect(unlockSwitch()).toBeChecked();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(labels.readOnly)).toBeVisible();
  });
  it('shows a recoverable error and retains the selection when saving fails', async () => {
    mocks.save.mockRejectedValue(new Error('private backend failure'));
    render(<PayrollCorrectionsForm resetEnabled={false} unlockEnabled={false} canEdit labels={labels} />);
    fireEvent.click(unlockSwitch());
    expect(unlockSwitch()).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: labels.save }));
    expect(await screen.findByRole('alert')).toHaveTextContent('failed');
    expect(screen.getByRole('alert')).not.toHaveTextContent('private backend failure');
    expect(unlockSwitch()).toBeChecked();
    expect(resetSwitch()).not.toBeChecked();
    expect(screen.queryByText(labels.saved)).toBeNull();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it('disables controls while saving', async () => {
    let finish!: () => void;
    mocks.save.mockImplementation(() => new Promise(resolve => { finish = () => resolve({ changed: [] }); }));
    render(<PayrollCorrectionsForm resetEnabled={false} unlockEnabled={false} canEdit labels={labels} />);
    fireEvent.click(screen.getByRole('button', { name: labels.save }));
    await waitFor(() => expect(screen.getByRole('button', { name: labels.saving })).toBeDisabled());
    expect(resetSwitch()).toBeDisabled();
    expect(unlockSwitch()).toBeDisabled();
    finish();
    await screen.findByText(labels.saved);
  });
  it('rejects malformed or duplicate switch values without writing', async () => {
    for (const field of ['resetEnabled', 'unlockEnabled']) {
      for (const values of [['true'], ['on', 'on'], ['off']]) {
        expect(await savePayrollCorrections({}, post(values.map((value): [string, string] => [field, value])))).toEqual({ error: 'invalid' });
      }
    }
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
