/** Reward Desk › Access › Users (boards 5785648f and b47378d2): the one user table with its inline Add / Edit form, and
 * the waiting-requests panel. Real components and English messages; the server actions are mocked at the module edge. */
import {RewardAccessRequests} from '../app/admin/rewards/access/requests';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import { todayInKualaLumpur } from '../lib/hr-date';
import { RewardAccessUsersTable } from '../app/admin/rewards/access/users-table';
import { buildAccessUserRows, type RewardAccessScopeRows } from '../packs/rewards/access-users-model';
import type { RewardAccessAdministration } from '../packs/rewards/service';
const ports = vi.hoisted(() => ({ save: vi.fn(), replace: vi.fn(), refresh: vi.fn(), batchPreview: vi.fn(), batchSave: vi.fn(), copyPreview: vi.fn(), decide: vi.fn(), viewAs: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: ports.refresh, replace: ports.replace }) }));
vi.mock('../app/admin/rewards/access/users-actions', () => ({ saveRewardAccessUserAction: ports.save }));
vi.mock('../app/admin/rewards/access/policy-actions', () => ({ beginRewardViewAsAction: ports.viewAs }));
vi.mock('../app/admin/rewards/access/actions', () => ({ previewRewardAccessBatchAction: ports.batchPreview, saveRewardAccessBatchAction: ports.batchSave, previewRewardAccessCopyAction: ports.copyPreview, decideRewardAccessRequestAction: ports.decide }));
const u = en.rewardDeskAccess.users, today = todayInKualaLumpur();
const roles = ['bu', 'bg', 'gr', 'ctro', 'ec', 'pbp', 'payroll'] as const;
const coverage = (unitId: string, missing: (typeof roles)[number][]) => ({ unitId, roles: roles.map(role => ({ role, required: role !== 'pbp', wholeGroup: false, activeHolders: [] })), missing });
const none = { validFrom: today, validTo: null, coversUserId: null, suspension: null, lastChangedAt: '2026-10-29', employeeCode: null, jobTitle: null, companyName: null, businessUnitName: null, personId: null };
const review = { id: 'review', companyId: 'c1', company: 'Company 01', businessUnitId: 'alpha', unit: 'BU Alpha', cycleId: 'cycle', cycle: '2025 Annual Compensation Review', year: 2026, kind: 'annual' as const, status: 'draft' as const, revision: 4, accessMode: 'manage', exemption: 'gr', coverage: coverage('review', []) };
const value = {
  reviews: [review, { ...review, id: 'second', companyId: 'c2', company: 'Company 02', businessUnitId: 'beta', unit: 'BU Beta', revision: 2, coverage: coverage('second', ['bu']) }],
  users: [{ id: 'irwin', name: 'Irwin Example', email: 'irwin@example.test', ...none }, { id: 'pat', name: 'Pat Example', email: 'pat@example.test', ...none }, { id: 'wai', name: 'Wai Example', email: 'wai@example.test', ...none }],
  members: [
    { id: 'm1', unitId: 'review', userId: 'ahmad', role: 'bu' as const, name: 'Ahmad Example', email: 'ahmad@example.test', disabled: false, source: 'org_route' as const, ...none },
    { id: 'm2', unitId: 'review', userId: 'wai', role: 'gr' as const, name: 'Wai Example', email: 'wai@example.test', disabled: false, source: 'access' as const, ...none },
  ],
  candidates: [], suggestions: [],
  wholeGroup: [{ userId: 'irwin', name: 'Irwin Example', email: 'irwin@example.test', role: 'ctro' as const, active: true, eligible: true, revision: 1, changedOn: '2026-11-01' },
    { userId: 'old', name: 'Old Example', email: null, role: 'gr' as const, active: false, eligible: true, revision: 2, changedOn: '2026-01-01' }],
} as unknown as RewardAccessAdministration;
const scope: RewardAccessScopeRows = {
  org: [{ seat: 'bu', scopeId: 'c1', scopeName: 'Company 01', name: 'Ahmad Example', email: 'ahmad@example.test', employed: true, since: '2026-10-01', userId: 'ahmad', logins: 1 },
    { seat: 'bg', scopeId: 'alpha', scopeName: 'BU Alpha', name: 'Diana Example', email: null, employed: true, since: '2026-10-01', userId: 'diana', logins: 1 }],
  grants: [{ id: 'g1', userId: 'pat', name: 'Pat Example', email: 'pat@example.test', role: 'payroll', coversUserId: null, coversName: null, wholeGroup: true, companies: [], units: [],
    validFrom: '2026-10-01', validTo: null, status: 'active', revision: 3, reason: 'Fictional payroll grant', eligible: true }],
  conflicts: [],
};
const rows = () => buildAccessUserRows({ reviews: value.reviews, members: value.members, wholeGroup: value.wholeGroup, scope, pages: [], cycleId: 'cycle', today, pageLabel: (c, co) => `${c} · ${co}` });
const show = (canEditGroup = true) => render(<NextIntlClientProvider locale="en" messages={en}><RewardAccessUsersTable rows={rows()} people={value.users.map(x => ({ id: x.id, name: x.name!, description: x.email! }))}
  companies={[{ id: 'c1', name: 'Company 01' }, { id: 'c2', name: 'Company 02' }]} units={[{ id: 'alpha', name: 'BU Alpha', buCeoUserId: 'diana', buCeoName: 'Diana Example' }]}
  cycleId="cycle" canEditGroup={canEditGroup} canEditExtras selfUserId="me" extrasByUser={{}} unitRevisions={{ review: 4, second: 2 }}/></NextIntlClientProvider>);
const row = (name: string) => within(screen.getAllByRole('table')[0]).getByText(name).closest('tr')!;
beforeEach(() => { vi.clearAllMocks(); ports.save.mockResolvedValue({ ok: true }); });
afterEach(cleanup);

describe('b47378d2 one user table', () => {
  it('lists users in route order with role, scope, validity and status, revoked people greyed at the bottom', () => {
    show();
    const names = within(screen.getAllByRole('table')[0]).getAllByRole('rowheader').map(h => h.firstChild?.textContent);
    expect(names).toEqual(['Ahmad Example', 'Diana Example', 'Wai Example', 'Irwin Example', 'Pat Example', 'Old Example']);
    expect(within(row('Ahmad Example')).getByText(u.fromOrganisation)).toBeTruthy();
    expect(within(row('Ahmad Example')).queryByRole('button', { name: /Edit/ })).toBeNull();
    expect(within(row('Irwin Example')).getByText(u.wholeGroup)).toBeTruthy();
    expect(within(row('Irwin Example')).getByText(u.active)).toBeTruthy();
    expect(within(row('Wai Example')).getByText(u.oldSetup)).toBeTruthy();
    expect(within(row('Wai Example')).getByRole('button', { name: /Remove Wai Example/ })).toBeTruthy();
    expect(within(row('Pat Example')).getByText('2026-10-01 –')).toBeTruthy();
    expect(row('Old Example').className).toContain('opacity-60');
    expect(within(row('Old Example')).getByText(u.revoked)).toBeTruthy();
    expect(within(row('Old Example')).queryByRole('button')).toBeNull();
  });
  it('keeps Save disabled until every error is fixed and saves a PBP grant for chosen companies', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: u.addUser }));
    const form = screen.getByRole('group', { name: u.form.addTitle });
    const save = within(form).getByRole('button', { name: u.form.save });
    expect(save.hasAttribute('disabled')).toBe(true);
    expect(within(form).getByText(u.form.problems.person)).toBeTruthy();
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!);
    fireEvent.mouseDown(screen.getByRole('option', { name: /Pat Example/ }));
    fireEvent.change(within(form).getByLabelText(u.form.role), { target: { value: 'pbp' } });
    expect(within(form).getByText(u.form.problems.companies)).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: 'Company 02' }));
    expect(within(form).getByText(u.form.problems.reason)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText(u.form.reason), { target: { value: 'Fictional PBP partner for Company 02' } });
    expect(save.hasAttribute('disabled')).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(ports.save).toHaveBeenCalledWith({ kind: 'scope', id: null, revision: 0, cycleId: 'cycle', userId: 'pat', role: 'pbp', coversUserId: null, wholeGroup: false,
      companyIds: ['c2'], unitIds: [], validFrom: today, validTo: null, status: 'active', reason: 'Fictional PBP partner for Company 02', extraPages: [] }));
    await waitFor(() => expect(ports.replace).toHaveBeenCalled());
    expect(ports.refresh).not.toHaveBeenCalled();
  });
  it('shows a whole-group role as "Sees the whole group" and needs a group administrator', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: u.addUser }));
    const form = screen.getByRole('group', { name: u.form.addTitle });
    fireEvent.change(within(form).getByLabelText(u.form.role), { target: { value: 'ctro' } });
    expect(within(form).getByText(u.form.wholeGroupFixed)).toBeTruthy();
    cleanup();
    show(false);
    fireEvent.click(screen.getByRole('button', { name: u.addUser }));
    const options = Array.from((within(screen.getByRole('group', { name: u.form.addTitle })).getByLabelText(u.form.role) as HTMLSelectElement).options).map(o => o.value);
    expect(options).toEqual(['', 'pbp', 'payroll', 'proxy']);
  });
  it('requires a covered BU CEO and an end date for a proxy', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: u.addUser }));
    const form = screen.getByRole('group', { name: u.form.addTitle });
    fireEvent.change(within(form).getByLabelText(u.form.role), { target: { value: 'proxy' } });
    expect(within(form).getByText(u.form.problems.units)).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: 'BU Alpha' }));
    expect((within(form).getByLabelText(u.form.covers) as HTMLSelectElement).value).toBe('diana');
    expect(within(form).getByText(u.form.problems.validTo)).toBeTruthy();
  });
  it('edits a grant inline, revokes it with a reason and shows "Add a replacement first" when it is the last holder', async () => {
    ports.save.mockResolvedValueOnce({ ok: false, error: 'lastHolder', role: 'payroll' });
    show();
    fireEvent.click(within(row('Pat Example')).getByRole('button', { name: /Edit Pat Example/ }));
    const form = screen.getByRole('group', { name: u.form.editTitle });
    expect((within(form).getByLabelText(u.form.role) as HTMLSelectElement).disabled).toBe(true);
    fireEvent.click(within(form).getByRole('button', { name: u.revoked }));
    fireEvent.change(within(form).getByLabelText(u.form.reason), { target: { value: 'Fictional payroll handover' } });
    fireEvent.click(within(form).getByRole('button', { name: u.form.save }));
    expect(await within(form).findByRole('alert')).toHaveProperty('textContent', u.errors.lastHolder);
    expect(ports.save).toHaveBeenCalledWith(expect.objectContaining({ kind: 'scope', id: 'g1', revision: 3, role: 'payroll', wholeGroup: true, status: 'revoked' }));
  });
  it('removes old review-by-review access through the reviewed access batch', async () => {
    ports.batchPreview.mockResolvedValue({ ok: true, preview: { changes: [], alreadyPresent: [], digest: 'a'.repeat(64) } });
    ports.batchSave.mockResolvedValue({ ok: true, result: { reviews: 1 } });
    show();
    fireEvent.click(within(row('Wai Example')).getByRole('button', { name: /Remove Wai Example/ }));
    const changes = [{ unitId: 'review', revision: 4, before: { userId: 'wai', role: 'gr' }, after: null }];
    await waitFor(() => expect(ports.batchSave).toHaveBeenCalledWith({ changes, reason: u.removeOldReason }, 'a'.repeat(64)));
    expect(ports.batchPreview).toHaveBeenCalledWith({ changes, reason: u.removeOldReason });
  });
});

it('shows an exact pending request and gives only an independent checker the decision controls', async () => {
  const c = en.rewardsAccessControl;
  const request = { id: 'pending', changes: [{ unitId: 'review', revision: 4, before: null, after: { userId: 'pat', role: 'ctro' as const } }], requestedBy: 'requester', requestedName: 'Fictional requester', requestedAt: '2026-10-29', status: 'pending' as const, canDecide: true, decidedAt: null, reason: null };
  ports.decide.mockResolvedValue({ ok: true, result: { status: 'approved' } });
  const view = render(<NextIntlClientProvider locale="en" messages={en}><RewardAccessRequests value={value} requests={[request]}/></NextIntlClientProvider>);
  expect(screen.getByRole('heading', { name: c.waiting.replace('{count}', '1') })).toBeTruthy();
  fireEvent.click(screen.getByText(/Fictional requester requested/));
  expect(screen.getByRole('button', { name: c.reject }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: c.approve }));
  await waitFor(() => expect(ports.decide).toHaveBeenCalledWith('pending', true, ''));
  view.rerender(<NextIntlClientProvider locale="en" messages={en}><RewardAccessRequests value={value} requests={[{ ...request, canDecide: false }]}/></NextIntlClientProvider>);
  const pending = within(screen.getByText(/Fictional requester requested/).closest('details')!);
  expect(pending.queryByRole('button', { name: c.approve })).toBeNull();
  expect(pending.getByText(c.needsChecker)).toBeTruthy();
});
