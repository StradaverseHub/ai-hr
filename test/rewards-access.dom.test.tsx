/** Reward Desk › Access › Users (boards 5785648f, b47378d2, df0567ea and 6b85f06a): the one user table with its inline Add /
 * Edit form (Group Rewards, HR Admin and CTRO granted here since df0567ea), and the waiting-requests panel. 6b85f06a: every
 * row's actions are in one Actions menu (Edit, Set end date, View as, Revoke), Company CEO / BU CEO rows edit Organisation &
 * route's seat, HR Admin (Rewards) may be given for named companies, Security Center administrators appear only as Pending
 * confirmation rows that Group Rewards keeps or revokes, and the list carries its quarterly review. Real components and
 * English messages; the server actions are mocked at the module edge. */
import {RewardAccessRequests} from '../app/admin/rewards/access/requests';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import { todayInKualaLumpur } from '../lib/hr-date';
import { RewardAccessUsersTable } from '../app/admin/rewards/access/users-table';
import { buildAccessUserRows, type CarryoverRow, type RewardAccessScopeRows } from '../packs/rewards/access-users-model';
import type { AccessReviewState } from '../app/admin/rewards/access/users-table';
import type { RewardAccessAdministration } from '../packs/rewards/service';
const ports = vi.hoisted(() => ({ save: vi.fn(), replace: vi.fn(), refresh: vi.fn(), batchPreview: vi.fn(), batchSave: vi.fn(), copyPreview: vi.fn(), decide: vi.fn(), viewAs: vi.fn(), mark: vi.fn(), search: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: ports.refresh, replace: ports.replace }) }));
vi.mock('../app/admin/rewards/access/users-actions', () => ({ saveRewardAccessUserAction: ports.save, markRewardAccessReviewedAction: ports.mark }));
vi.mock('../app/admin/rewards/organisation/actions', () => ({ searchOrgEmployeesAction: ports.search }));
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
// df0567ea: an old company-scoped set-up grant (6b85f06a: no Security Center row any more).
const grantStore = [
  { userId: 'farah', name: 'Farah Example', email: 'farah@example.test', role: 'gr' as const, active: true, eligible: true, revision: 2, changedOn: '2026-06-01', validFrom: '2026-06-01',
    validTo: null, reason: 'Fictional company set-up grant', source: 'setup' as const, setupId: 's1', companyId: 'c1', companyName: 'Company 01', current: true },
];
// 6b85f06a: two Security Center administrators carried over, waiting for Group Rewards.
const carried: CarryoverRow[] = [
  { id: 'k1', userId: 'mei', name: 'Mei Example', email: 'mei@example.test', sourceRole: 'hr_admin_group', sourceCompanies: [], proposedWholeGroup: true, proposedCompanies: [], revision: 1, eligible: true },
  { id: 'k2', userId: 'siti', name: 'Siti Example', email: 'siti@example.test', sourceRole: 'hr_admin_company', sourceCompanies: [{ id: 'c2', name: 'Company 02' }], proposedWholeGroup: false,
    proposedCompanies: [{ id: 'c2', name: 'Company 02' }], revision: 1, eligible: true },
];
const rows = (extra: readonly unknown[] = [], carryover: readonly CarryoverRow[] = []) => buildAccessUserRows({ reviews: value.reviews, members: value.members, wholeGroup: [...value.wholeGroup, ...extra] as typeof value.wholeGroup, scope, pages: [], cycleId: 'cycle', today, pageLabel: (c, co) => `${c} · ${co}`, carryover });
type ShowOptions = { canEditEc?: boolean; extra?: readonly unknown[]; self?: string; bootstrap?: boolean; canEditOrg?: boolean; carryover?: readonly CarryoverRow[]; canDecide?: boolean; review?: AccessReviewState };
const show = (canEditGroup = true, options: ShowOptions = {}) => render(<NextIntlClientProvider locale="en" messages={en}><RewardAccessUsersTable rows={rows(options.extra, options.carryover)} people={value.users.map(x => ({ id: x.id, name: x.name!, description: x.email! }))}
  companies={[{ id: 'c1', name: 'Company 01' }, { id: 'c2', name: 'Company 02' }]} units={[{ id: 'alpha', name: 'BU Alpha', buCeoUserId: 'diana', buCeoName: 'Diana Example' }]}
  cycleId="cycle" canEditGroup={canEditGroup} canEditEc={options.canEditEc ?? canEditGroup} canEditExtras selfUserId={options.self ?? 'me'} extrasByUser={{}} unitRevisions={{ review: 4, second: 2 }}
  bootstrap={options.bootstrap} canEditOrg={options.canEditOrg} canDecide={options.canDecide} review={options.review ?? null}/></NextIntlClientProvider>);
const row = (name: string) => within(screen.getAllByRole('table')[0]).getByText(name).closest('tr')!;
const fill = (template: string, name: string) => template.replace('{name}', name);
/** Open the row's Actions menu and return the menu. */
const actions = (name: string) => { fireEvent.click(within(row(name)).getByRole('button', { name: fill(u.actionsFor, name) })); return within(screen.getByRole('menu', { name: fill(u.actionsFor, name) })); };
const choose = (name: string, item: string) => fireEvent.click(actions(name).getByRole('menuitem', { name: fill(item, name) }));
beforeEach(() => { vi.clearAllMocks(); ports.save.mockResolvedValue({ ok: true }); });
afterEach(cleanup);

describe('b47378d2 one user table', () => {
  it('lists users in route order with role, scope, validity and status, revoked people greyed at the bottom', () => {
    show();
    const names = within(screen.getAllByRole('table')[0]).getAllByRole('rowheader').map(h => h.firstChild?.textContent);
    expect(names).toEqual(['Ahmad Example', 'Diana Example', 'Wai Example', 'Irwin Example', 'Pat Example', 'Old Example']);
    expect(within(row('Ahmad Example')).getByText(u.fromOrganisation)).toBeTruthy();
    // Without Organisation & route rights a Company CEO row offers View as only.
    expect(actions('Ahmad Example').queryByRole('menuitem', { name: fill(u.editFor, 'Ahmad Example') })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(within(row('Irwin Example')).getByText(u.wholeGroup)).toBeTruthy();
    expect(within(row('Irwin Example')).getByText(u.active)).toBeTruthy();
    expect(within(row('Wai Example')).getByText(u.oldSetup)).toBeTruthy();
    expect(actions('Wai Example').getByRole('menuitem', { name: fill(u.removeOldFor, 'Wai Example') })).toBeTruthy();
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
  it('fixes a whole-group role to the whole group and greys the three roles out for anyone who may not grant them', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: u.addUser }));
    const form = screen.getByRole('group', { name: u.form.addTitle });
    fireEvent.change(within(form).getByLabelText(u.form.role), { target: { value: 'ctro' } });
    expect(within(form).getByText(u.form.wholeGroupFixedRole)).toBeTruthy();
    cleanup();
    show(false);
    fireEvent.click(screen.getByRole('button', { name: u.addUser }));
    const options = Array.from((within(screen.getByRole('group', { name: u.form.addTitle })).getByLabelText(u.form.role) as HTMLSelectElement).options);
    // 5932fc04: the Group ER contact is a whole-group role granted like Group Rewards, CTRO and HR Admin.
    // 6b85f06a: Company CEO and BU CEO are listed too, for holders of Organisation & route rights only.
    expect(options.map(o => [o.value, o.disabled])).toEqual([['', false], ['gr', true], ['ctro', true], ['hr_admin', true], ['ec', true], ['er_contact', true], ['bu', true], ['bg', true], ['pbp', false], ['payroll', false], ['proxy', false]]);
    expect(options.find(o => o.value === 'hr_admin')?.title).toBe(u.form.groupOnly);
    expect(options.find(o => o.value === 'er_contact')?.title).toBe(u.form.groupOnly);
    expect(options.find(o => o.value === 'ec')?.title).toBe(u.form.ecOnly);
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
    choose('Pat Example', u.editFor);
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
    choose('Wai Example', u.removeOldFor);
    const changes = [{ unitId: 'review', revision: 4, before: { userId: 'wai', role: 'gr' }, after: null }];
    await waitFor(() => expect(ports.batchSave).toHaveBeenCalledWith({ changes, reason: u.removeOldReason }, 'a'.repeat(64)));
    expect(ports.batchPreview).toHaveBeenCalledWith({ changes, reason: u.removeOldReason });
  });
});

describe('df0567ea Group Rewards, HR Admin and CTRO granted from the Users tab', () => {
  it('grants HR Admin for the whole group with a start date, an optional end date and a required reason', async () => {
    show(true, { canEditEc: false });
    fireEvent.click(screen.getByRole('button', { name: u.addUser }));
    const form = screen.getByRole('group', { name: u.form.addTitle });
    const roleSelect = within(form).getByLabelText(u.form.role) as HTMLSelectElement;
    expect(Array.from(roleSelect.options).filter(o => o.disabled).map(o => o.value)).toEqual(['ec', 'bu', 'bg']);
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!);
    fireEvent.mouseDown(screen.getByRole('option', { name: /Pat Example/ }));
    fireEvent.change(roleSelect, { target: { value: 'hr_admin' } });
    // 6b85f06a: HR Admin (Rewards) is given for the whole group or for named companies.
    expect(within(form).getByText(u.form.problems.companies)).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: u.wholeGroup }));
    expect((within(form).getByLabelText(u.form.validFrom) as HTMLInputElement).value).toBe(today);
    fireEvent.change(within(form).getByLabelText(u.form.validTo), { target: { value: '2099-03-31' } });
    const save = within(form).getByRole('button', { name: u.form.save });
    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(form).getByLabelText(u.form.reason), { target: { value: 'Covering year-end set-up while Wai is on leave' } });
    expect(save.hasAttribute('disabled')).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(ports.save).toHaveBeenCalledWith({ kind: 'group', userId: 'pat', role: 'hr_admin', status: 'active', revision: 0, validFrom: today,
      validTo: '2099-03-31', legacySetupId: null, reason: 'Covering year-end set-up while Wai is on leave' }));
  });
  it('gives HR Admin (Rewards) for named companies', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: u.addUser }));
    const form = screen.getByRole('group', { name: u.form.addTitle });
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!);
    fireEvent.mouseDown(screen.getByRole('option', { name: /Pat Example/ }));
    fireEvent.change(within(form).getByLabelText(u.form.role), { target: { value: 'hr_admin' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Company 02' }));
    fireEvent.change(within(form).getByLabelText(u.form.reason), { target: { value: 'Fictional HR Admin (Rewards) for Company 02' } });
    fireEvent.click(within(form).getByRole('button', { name: u.form.save }));
    await waitFor(() => expect(ports.save).toHaveBeenCalledWith({ kind: 'hr_admin', id: null, revision: 0, userId: 'pat', companyIds: ['c2'], validFrom: today, validTo: null,
      status: 'active', reason: 'Fictional HR Admin (Rewards) for Company 02' }));
  });
  it('shows an old company-scoped grant as "(old set-up)" with Edit and Revoke in its Actions menu', async () => {
    show(true, { extra: grantStore });
    expect(screen.queryByText('Mei Example')).toBeNull();
    const farah = row('Farah Example');
    expect(farah.textContent).toContain('Company 01');
    expect(within(farah).getByText(u.oldSetupGrant)).toBeTruthy();
    const menu = actions('Farah Example');
    expect(menu.getAllByRole('menuitem').map(i => i.getAttribute('aria-label'))).toEqual([fill(u.editFor, 'Farah Example'), fill(u.viewAsFor, 'Farah Example'), fill(u.revokeFor, 'Farah Example')]);
    fireEvent.click(menu.getByRole('menuitem', { name: fill(u.revokeFor, 'Farah Example') }));
    const form = screen.getByRole('group', { name: u.form.revokeTitle });
    expect(within(form).getByText(u.form.revokeOld)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText(u.form.reason), { target: { value: 'Fictional old set-up grant ended' } });
    fireEvent.click(within(form).getByRole('button', { name: u.form.save }));
    await waitFor(() => expect(ports.save).toHaveBeenCalledWith({ kind: 'setup', id: 's1', revision: 2, reason: 'Fictional old set-up grant ended' }));
  });
  it('edits an old company-scoped grant to the whole group, ending the old grant', async () => {
    show(true, { extra: grantStore });
    choose('Farah Example', u.editFor);
    const form = screen.getByRole('group', { name: u.form.editTitle });
    expect(within(form).getByText(u.form.wholeGroupFixedRole)).toBeTruthy();
    expect(within(form).getByText(u.form.convertOld)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText(u.form.reason), { target: { value: 'Fictional move to the whole group' } });
    fireEvent.click(within(form).getByRole('button', { name: u.form.save }));
    await waitFor(() => expect(ports.save).toHaveBeenCalledWith({ kind: 'group', userId: 'farah', role: 'gr', status: 'active', revision: 0, validFrom: '2026-06-01',
      validTo: null, legacySetupId: 's1', reason: 'Fictional move to the whole group' }));
  });
  it('refuses the last active holder with the approved words and never offers to edit one\'s own role', async () => {
    ports.save.mockResolvedValueOnce({ ok: false, error: 'lastHolderGroup', role: 'ctro' });
    show(true, { self: 'old' });
    choose('Irwin Example', u.editFor);
    const form = screen.getByRole('group', { name: u.form.editTitle });
    fireEvent.click(within(form).getByRole('button', { name: u.revoked }));
    fireEvent.change(within(form).getByLabelText(u.form.reason), { target: { value: 'Fictional CTRO handover' } });
    fireEvent.click(within(form).getByRole('button', { name: u.form.save }));
    expect(await within(form).findByRole('alert')).toHaveProperty('textContent', 'You are the last active CTRO holder. Add another holder first.');
    expect(ports.save).toHaveBeenCalledWith(expect.objectContaining({ kind: 'group', userId: 'irwin', role: 'ctro', status: 'revoked', revision: 1 }));
    cleanup();
    show(true, { self: 'irwin' });
    expect(within(row('Irwin Example')).queryByRole('button', { name: fill(u.actionsFor, 'Irwin Example') })).toBeNull();
  });
});

describe('6b85f06a Rewards access has one owner', () => {
  it('gives an end date from Set end date (end date required, role and scope unchanged)', async () => {
    show();
    choose('Irwin Example', u.setEndFor);
    const form = screen.getByRole('group', { name: u.form.endTitle });
    expect(within(form).queryByRole('button', { name: u.revoked })).toBeNull();
    fireEvent.change(within(form).getByLabelText(u.form.reason), { target: { value: 'Fictional CTRO term ends at year-end' } });
    expect(within(form).getByText(u.form.problems.endDate)).toBeTruthy();
    const save = within(form).getByRole('button', { name: u.form.save });
    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(form).getByLabelText(u.form.validToEnd), { target: { value: '2099-12-31' } });
    expect(save.hasAttribute('disabled')).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(ports.save).toHaveBeenCalledWith(expect.objectContaining({ kind: 'group', userId: 'irwin', role: 'ctro', status: 'active', revision: 1, validTo: '2099-12-31' })));
  });
  it('changes a Company CEO seat through Organisation & route\'s record', async () => {
    ports.search.mockResolvedValue([{ employmentId: 'e9', name: 'Rina Example', code: 'E009', grade: '12', company: 'Company 01' }]);
    show(true, { canEditOrg: true });
    choose('Ahmad Example', u.editFor);
    const form = screen.getByRole('group', { name: u.form.editTitle });
    expect(within(form).getByRole('button', { name: 'Company 01' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(form).getByText(u.form.problems.employee)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText(u.form.searchEmployee), { target: { value: 'Rina' } });
    fireEvent.click(await within(form).findByRole('button', { name: /Rina Example/ }));
    expect(ports.search).toHaveBeenCalledWith('Rina');
    fireEvent.change(within(form).getByLabelText(u.form.reason), { target: { value: 'Fictional new Company CEO of Company 01' } });
    fireEvent.click(within(form).getByRole('button', { name: u.form.save }));
    await waitFor(() => expect(ports.save).toHaveBeenCalledWith({ kind: 'org', cycleId: 'cycle', seat: 'bu', scopeId: 'c1', employmentId: 'e9', reason: 'Fictional new Company CEO of Company 01' }));
  });
  it('lists carried-over Security Center administrators first as Pending confirmation, and only Group Rewards decides', async () => {
    show(true, { carryover: carried, canDecide: true });
    const names = within(screen.getAllByRole('table')[0]).getAllByRole('rowheader').map(h => h.firstChild?.textContent);
    expect(names.slice(0, 2)).toEqual(['Mei Example', 'Siti Example']);
    expect(within(row('Mei Example')).getByText(u.pending)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('2 people are waiting for confirmation');
    fireEvent.click(screen.getByRole('button', { name: u.showPending }));
    expect(within(screen.getAllByRole('table')[0]).getAllByRole('rowheader')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: u.showAll }));
    choose('Siti Example', u.keepFor);
    const dialog = screen.getByRole('dialog', { name: fill(u.confirm.title, 'Siti Example') });
    expect(within(dialog).getByRole('button', { name: 'Company 02' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Company 01' }));
    fireEvent.change(within(dialog).getByLabelText(u.form.reason), { target: { value: 'Fictional confirmed HR Admin (Rewards) for two companies' } });
    fireEvent.click(within(dialog).getByRole('button', { name: u.confirm.save }));
    await waitFor(() => expect(ports.save).toHaveBeenCalledWith({ kind: 'carryover', id: 'k2', revision: 1, keep: true, wholeGroup: false, companyIds: ['c2', 'c1'],
      validFrom: today, validTo: null, reason: 'Fictional confirmed HR Admin (Rewards) for two companies' }));
    cleanup();
    show(true, { carryover: carried, canDecide: true });
    choose('Mei Example', u.revokeFor);
    const revoke = screen.getByRole('dialog', { name: fill(u.confirm.title, 'Mei Example') });
    fireEvent.change(within(revoke).getByLabelText(u.form.reason), { target: { value: 'Fictional: no longer works on Rewards' } });
    fireEvent.click(within(revoke).getByRole('button', { name: u.confirm.save }));
    await waitFor(() => expect(ports.save).toHaveBeenLastCalledWith({ kind: 'carryover', id: 'k1', revision: 1, keep: false, wholeGroup: false, companyIds: [],
      validFrom: null, validTo: null, reason: 'Fictional: no longer works on Rewards' }));
    cleanup();
    // Anyone else sees the row waiting, with no actions.
    show(true, { carryover: carried, canDecide: false });
    expect(within(row('Mei Example')).queryByRole('button', { name: fill(u.actionsFor, 'Mei Example') })).toBeNull();
    expect(within(row('Mei Example')).getByText(u.waitingForGroupRewards)).toBeTruthy();
  });
  it('lets a system administrator with no Group Rewards person name only the first Group Rewards person', () => {
    show(false, { bootstrap: true });
    expect(screen.getByText(u.bootstrap)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: u.addUser }));
    const options = Array.from((within(screen.getByRole('group', { name: u.form.addTitle })).getByLabelText(u.form.role) as HTMLSelectElement).options);
    expect(options.filter(o => !o.disabled).map(o => o.value)).toEqual(['', 'gr']);
  });
  it('shows the last review, the 90-day reminder and Mark list as reviewed for Group Rewards only', async () => {
    ports.mark.mockResolvedValue({ ok: true });
    show(true, { review: { last: { on: '2026-08-01', by: 'Wai Example' }, due: true, canReview: true } });
    expect(screen.getByText(u.review.last.replace('{date}', '2026-08-01').replace('{name}', 'Wai Example'), { exact: false })).toBeTruthy();
    expect(screen.getByText(u.review.due)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: u.review.mark }));
    await waitFor(() => expect(ports.mark).toHaveBeenCalledWith(''));
    await waitFor(() => expect(ports.replace).toHaveBeenCalled());
    cleanup();
    show(true, { review: { last: null, due: true, canReview: false } });
    expect(screen.getByText(u.review.never, { exact: false })).toBeTruthy();
    expect(screen.queryByRole('button', { name: u.review.mark })).toBeNull();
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
