/**
 * 2b4ef17c — Payroll Policies Create/Edit on their own pages, PROVED BY RENDERING the wizard as those pages mount it.
 *
 *  1. A refused save stays on the page: the message is shown above the steps and every value HR typed — on the
 *     visible step and on steps already left — is still in place (React 19 would reset a form submitted through its
 *     `action` prop; the wizard dispatches from onSubmit instead). The pressed button's intent travels with the form.
 *  2. Unsaved changes: before any change, leaving by a link asks nothing; after a change, Cancel (or any link)
 *     asks for confirmation first, and answering "stay" keeps HR on the page.
 *  3. Cancel is a link to the list: it never posts the form, so it can never create a policy.
 *  4. Edit posts to the update action with the policy's id (never the create action), prefilled from the policy.
 *
 * Labels come from the real en.json. The server actions are stubbed; their database behaviour (refusal returns,
 * success navigates, one row updated, nothing inserted on edit) is test/payroll-policy-pages-2b4ef17c.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';

const { create, update } = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
vi.mock('next/link', () => ({
  __esModule: true,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  default: ({ href, children, prefetch: _prefetch, ...rest }: any) => (
    <a href={typeof href === 'string' ? href : String(href)} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('../app/admin/payroll-policy/actions', () => ({ createPolicyAction: create, updatePolicyAction: update }));

import { PolicyWizard, type WizardPolicy } from '../app/admin/payroll-policy/policy-wizard';

const w = messages.payrollPolicy.wizard;
const COMPANY = { id: '00000000-0000-4000-8000-000000000001', name: 'Fictional Sdn Bhd' };
const base = {
  companies: [COMPANY],
  payComponents: [],
  policyTypes: ['monthly', 'daily', 'hourly', 'custom_period'] as const,
  enabledTypes: ['monthly', 'daily', 'hourly', 'custom_period'],
  cutOffPerTypes: ['claim', 'overtime', 'leave', 'attendance'] as const,
  payrollFrequencies: ['monthly', 'weekly', 'biweekly'] as const,
  editingFrequency: 'monthly',
  editingCutOff: null,
  cutOffPreview: [{ type: 'salary', start: '2026-12-01', end: '2026-12-31' }],
  schedulePreview: { frequency: 'monthly', periods: [{ seq: 1, start: '2026-12-01', end: '2026-12-31' }] },
  previewPeriod: '2026-12',
  anchorMin: 1,
  anchorMax: 28,
  cancelHref: '/admin/payroll-policy',
};
const show = (props: Partial<Parameters<typeof PolicyWizard>[0]> = {}) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PolicyWizard mode="create" editing={null} {...base} {...props} />
    </NextIntlClientProvider>,
  );
const field = (name: string) => document.querySelector(`[name="${name}"]`) as HTMLInputElement;

let confirmSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  create.mockReset();
  update.mockReset();
  confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
});
afterEach(() => {
  cleanup();
  confirmSpy.mockRestore();
});

describe('2b4ef17c — Create page: a refused save keeps every typed value', () => {
  it('shows the refusal above the steps and leaves the typed name, code, description and a later step as typed', async () => {
    create.mockResolvedValue({ ok: false, error: 'A policy with this name already exists.' });
    const user = userEvent.setup();
    show();
    await user.type(field('name'), 'Fictional Standard Monthly');
    await user.type(field('code'), 'FIC-MTH');
    await user.type(field('description'), 'Fictional note');
    await user.click(screen.getByRole('button', { name: w.next }));
    await user.selectOptions(field('cutOffMode'), 'custom');
    await user.type(field('anchorDay'), '21');

    await user.click(screen.getByRole('button', { name: w.saveDraft }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('A policy with this name already exists.'));
    expect(create).toHaveBeenCalledTimes(1);
    const posted = create.mock.calls[0][1] as FormData;
    expect(posted.get('intent')).toBe('draft');
    expect(posted.get('name')).toBe('Fictional Standard Monthly');
    expect(posted.get('anchorDay')).toBe('21');
    expect(posted.get('companyId')).toBe(COMPANY.id);
    // Still here, still typed — the visible step and the ones already left.
    expect(field('anchorDay')).toHaveValue(21);
    expect(field('cutOffMode')).toHaveValue('custom');
    expect(field('name')).toHaveValue('Fictional Standard Monthly');
    expect(field('code')).toHaveValue('FIC-MTH');
    expect(field('description')).toHaveValue('Fictional note');
    expect(update).not.toHaveBeenCalled();
  });
});

describe('2b4ef17c — unsaved changes and Cancel', () => {
  it('Cancel goes to the list without posting; it asks nothing before a change', async () => {
    const user = userEvent.setup();
    show();
    const cancel = screen.getByRole('link', { name: w.cancel });
    expect(cancel).toHaveAttribute('href', '/admin/payroll-policy');
    await user.click(cancel);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('after a change, leaving by Cancel asks for confirmation first and never posts the form', async () => {
    const user = userEvent.setup();
    show();
    await user.type(field('name'), 'Fictional draft');
    await user.click(screen.getByRole('link', { name: w.cancel }));
    expect(confirmSpy).toHaveBeenCalledWith(w.unsavedChanges);
    expect(create).not.toHaveBeenCalled();
    // Answering "stay" keeps the page and what was typed.
    expect(field('name')).toHaveValue('Fictional draft');
  });
});

describe('2b4ef17c — Edit page', () => {
  it('is prefilled from the chosen policy and posts to the update action with its id', async () => {
    update.mockResolvedValue({ ok: false, error: 'Refused' });
    const editing: WizardPolicy = {
      id: '00000000-0000-4000-8000-0000000000aa',
      name: 'Fictional Daily',
      code: 'FIC-DAY',
      description: 'Fictional daily note',
      policyType: 'daily',
      status: 'active',
      payRule: { kind: 'per_day', rate: 120 },
      config: { negativeNet: 'set_zero' },
    };
    const user = userEvent.setup();
    show({ mode: 'edit', editing });
    expect(field('name')).toHaveValue('Fictional Daily');
    expect(field('code')).toHaveValue('FIC-DAY');
    expect(field('description')).toHaveValue('Fictional daily note');
    expect(field('dailyRate')).toHaveValue(120);
    expect(field('negativeNet')).toHaveValue('set_zero');
    expect(document.querySelector('[name="companyId"]')).toBeNull();

    await user.click(screen.getByRole('button', { name: w.saveDraft }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const posted = update.mock.calls[0][1] as FormData;
    expect(posted.get('id')).toBe(editing.id);
    expect(posted.get('policyType')).toBe('daily');
    expect(create).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Refused'));
    expect(field('name')).toHaveValue('Fictional Daily');
  });
});
