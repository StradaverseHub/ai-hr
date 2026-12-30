vi.mock('../components/derived-organisation-fields',()=>({useDerivedOrganisation:()=>({data:{status:'legacy'},loading:false,failed:false}),DerivedOrganisationFields:()=>null}));
/**
 * Board ba3d0460 — the New Event form offers "No employment details change. Save this event as a record only." only
 * when the After column still matches the employee, and Save waits for the tick. Rendered with the REAL en.json and
 * the real form; the service's own refusal and record-only write are proved in test/movement-record-only.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { PERSONNEL_FIELDS } from '../lib/personnel-field-registry';
import { todayInKualaLumpur } from '../lib/hr-date';
import { choiceControl } from './helpers/choice-select';
import { effectiveMovementFieldRules } from '../lib/movement-field-rules';

const { push, refresh, createAction, editAction } = vi.hoisted(() => ({
  push: vi.fn(), refresh: vi.fn(), createAction: vi.fn(), editAction: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh, replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('next/link', () => ({
  __esModule: true,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  default: ({ href, children, prefetch: _prefetch, ...rest }: any) => <a href={typeof href === 'string' ? href : String(href)} {...rest}>{children}</a>,
}));
vi.mock('../app/admin/personnel/[employmentId]/actions', () => ({
  createMovementEventAction: createAction,
  editMovementEventAction: editAction,
}));

import { MovementNewEvent, type MovementCurrentValues } from '../app/admin/personnel/[employmentId]/movement-new-event';

const tf = messages.people.detail.movement.form;
beforeEach(() => {
  cleanup();
  for (const f of [push, refresh, createAction, editAction]) f.mockReset();
  createAction.mockResolvedValue({ ok: false, error: 'Fictional refusal' });
});

const current: MovementCurrentValues = {
  companyId: 'company-a', companyName: 'Fictional A', departmentId: 'department-a', positionId: 'position-a',
  businessUnitId: null, locationId: null, employmentType: 'full_time', gradeId: null, managerEmploymentId: null,
  basicSalary: null, currency: null, payMode: null, paymentTerm: null, orgDivision: null,
  employmentCategory: null, orgRegion: null, orgBranch: null, orgTeam: null, orgSection: null, orgLine: null, orgBase: null,
};
const profileOptions: Record<string, { value: string; label: string }[]> = {};
for (const field of PERSONNEL_FIELDS) if (field.allowedValuesOwner?.startsWith('profile_option:')) profileOptions[field.allowedValuesOwner.slice(15)] = [];
const newEvent = (types: Parameters<typeof MovementNewEvent>[0]['types'], over: Partial<MovementCurrentValues> = {}) => render(
  <NextIntlClientProvider locale="en" messages={messages}>
    <MovementNewEvent employmentId="fictional-employee" today={todayInKualaLumpur()} isBlacklisted={false} current={{ ...current, ...over }}
      departments={[{ id: 'department-a', name: 'Fictional A dept' }, { id: 'department-b', name: 'Fictional B dept' }]}
      positions={[{ id: 'position-a', name: 'Fictional Analyst' }]} businessUnits={[]} grades={[]} locations={[]} managers={[]}
      employmentTypes={[{ value: 'full_time', label: 'Full time' }]} profileOptions={profileOptions} terminationReasons={[]}
      types={types} cancelHref="/fictional-cancel" />
  </NextIntlClientProvider>,
);
const saveButton = () => screen.getByRole('button', { name: tf.save });

describe('ba3d0460 — saving a movement event as a record only', () => {
  it('offers the tick when nothing differs, waits for it, and posts recordOnly=1', async () => {
    const user = userEvent.setup();
    const { container } = newEvent([{ code: 'annualReview', label: 'Annual Review', behaviourKind: 'transfer' }]);
    const tick = await screen.findByRole('checkbox', { name: new RegExp(tf.recordOnly.replace(/[.]/g, '\\.')) });
    expect(screen.getByTestId('movement-record-only').textContent).toContain(tf.recordOnlyHint);
    expect(tick).not.toBeChecked();
    expect(saveButton()).toBeDisabled();

    await user.click(tick);
    expect(saveButton()).toBeEnabled();
    fireEvent.submit(container.querySelector('form')!);
    await waitFor(() => expect(createAction).toHaveBeenCalled());
    const posted = createAction.mock.calls[0]![0] as FormData;
    expect(posted.get('recordOnly')).toBe('1');
    expect(posted.get('departmentId')).toBe('department-a');
  });

  it('takes the tick away as soon as a value changes, and the event saves as an ordinary change', async () => {
    const user = userEvent.setup();
    const { container } = newEvent([{ code: 'transfer', label: null, behaviourKind: 'transfer' }]);
    const tick = await screen.findByRole('checkbox', { name: new RegExp(tf.recordOnly.replace(/[.]/g, '\\.')) });
    await user.click(tick);
    expect(tick).toBeChecked();
    await user.selectOptions(choiceControl('departmentId', container), 'department-b');
    // The choice keeps its place, so nothing under it moves; it cannot be ticked and is not posted.
    await waitFor(() => expect(tick).toBeDisabled());
    expect(tick).not.toBeChecked();
    expect(screen.getByTestId('movement-record-only')).toContainElement(tick);
    expect(saveButton()).toBeEnabled();
    fireEvent.submit(container.querySelector('form')!);
    await waitFor(() => expect(createAction).toHaveBeenCalled());
    const posted = createAction.mock.calls[0]![0] as FormData;
    expect(posted.has('recordOnly')).toBe(false);
    expect(posted.get('departmentId')).toBe('department-b');
  });

  it('counts another Rate as a change, and the same Rate as none', async () => {
    const user = userEvent.setup();
    const { container } = newEvent([{ code: 'transfer', label: null, behaviourKind: 'transfer' }],
      { basicSalary: '3000.00', currency: 'MYR', payMode: 'daily', paymentTerm: 'monthly', rateAmount: '150.00' });
    const tick = await screen.findByRole('checkbox', { name: new RegExp(tf.recordOnly.replace(/[.]/g, '\\.')) });
    const rate = container.querySelector<HTMLInputElement>('input[name="rateAmount"]')!;
    await waitFor(() => expect(tick).toBeEnabled());
    await user.clear(rate);
    await user.type(rate, '150');
    await waitFor(() => expect(tick).toBeEnabled());
    expect(saveButton()).toBeDisabled();

    await user.clear(rate);
    await user.type(rate, '160');
    await waitFor(() => expect(tick).toBeDisabled());
    expect(saveButton()).toBeEnabled();
    fireEvent.submit(container.querySelector('form')!);
    await waitFor(() => expect(createAction).toHaveBeenCalled());
    const posted = createAction.mock.calls[0]![0] as FormData;
    expect(posted.get('rateAmount')).toBe('160');
    expect(posted.has('recordOnly')).toBe(false);
  });

  it('never offers it for a type whose Field Controls require a change', async () => {
    const rules = effectiveMovementFieldRules('transfer', [{ field: 'departmentId', included: true, editable: true, mustChange: true, document: 'none' }]).rules;
    newEvent([{ code: 'redeployment', label: 'Redeployment', behaviourKind: 'transfer', rules }]);
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(screen.queryByTestId('movement-record-only')).toBeNull();
  });

  it('never offers it for Entity Transfer, which always needs a change', async () => {
    newEvent([{ code: 'entityTransfer', label: null, behaviourKind: 'entityTransfer' }]);
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(screen.queryByTestId('movement-record-only')).toBeNull();
  });
});
