/**
 * c507f512 — the Leave Application History on Leave Request, against the database: whose rows it shows, that every
 * application can be reached 20 at a time, what the filters and the counts mean, and which status an application
 * stands under. The rows come from core/own-leave-screens.ts; the words beside them are read off what
 * components/leave/own-leave-history.tsx hands the list. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = JSON.parse((await import('node:fs')).readFileSync('messages/en.json', 'utf8'));
  return { getLocale: async () => 'en', getTranslations: async (namespace?: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never }) };
});
vi.mock('../app/leave/actions', () => ({ requestLeaveCancellationAction: vi.fn(), editLeaveAction: vi.fn(), cancelOwnLeaveAction: vi.fn(), previewLeaveDeductionAction: vi.fn(), leaveApplySummaryAction: vi.fn() }));
vi.mock('../app/leave/resubmit-actions', () => ({ leaveResubmissionFormAction: vi.fn(), resubmitLeaveAction: vi.fn() }));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee, setReportingLine } from '../core/org';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { adminCancelLeave, cancelOwnLeave, decideLeave, decideLeaveCancellation, decideLeaveDates, requestLeave, requestLeaveCancellation } from '../core/leave';
import { listLeaveRequestsPage, listLeaveTypes } from '../core/read';
import { resubmitLeave } from '../packs/leave/service';
import { OWN_LEAVE_PAGE_ROWS, ownLeaveRequestList, type OwnLeaveListQuery } from '../core/own-leave-screens';
import { loadOwnLeaveHistory, OwnLeaveHistory } from '../components/leave/own-leave-history';
import { LeaveHistoryCards, type LeaveHistoryEntry } from '../components/leave/leave-history-cards';
import { OwnListFilter } from '../components/leave/own-list-filter';
import { formatDmy } from '../lib/date-display';
import { requestRefOf } from '../lib/leave-credit-history';
import type { OwnLeaveSearch } from '../lib/own-leave-list';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addDays, leaveBookingFrame } from './helpers/leave-booking-frame';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

type Person = { personId: string; employmentId: string; ctx: SessionContext };
type Status = 'pending' | 'approved' | 'rejected' | 'cancelled';
let b: Base;

async function person(name: string, role: 'employee' | 'manager' | 'hr_admin', base: Base = b): Promise<Person> {
  const e = await hireEmployee(adminCtx(base), {
    person: { fullName: name, primaryEmail: `ola_${randomUUID().slice(0, 8)}@t.local` },
    companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2019-01-01',
  });
  return { ...e, ctx: { tenantId: base.tenantId, userId: await createAppUser(base.tenantId, e.personId, role), personId: e.personId, roles: [role] } };
}
/** A stored application, made at `minute` minutes after a fixed moment, so the order never depends on the clock. */
const AT = Date.parse('2026-01-05T01:00:00Z');
const application = (employmentId: string, minute: number, over: Partial<typeof schema.leaveRequest.$inferInsert> = {}): typeof schema.leaveRequest.$inferInsert => ({
  tenantId: b.tenantId, employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: '2026-03-02', endDate: '2026-03-02', days: '1.00', status: 'approved',
  createdAt: new Date(AT + minute * 60_000), ...over,
});
const store = async (rows: (typeof schema.leaveRequest.$inferInsert)[]) =>
  (await owner.db.insert(schema.leaveRequest).values(rows).returning({ id: schema.leaveRequest.id })).map((r) => r.id);
const list = (ctx: SessionContext, over: Partial<OwnLeaveListQuery> = {}) =>
  ownLeaveRequestList(ctx, { status: null, leaveTypeIds: [], oldestFirst: false, locale: 'en', ...over });
const idsOf = (l: { rows: { id: string }[] }) => l.rows.map((r) => r.id);

/** The props of the first element of `type` in what the server component returned. */
function propsOf<P>(node: ReactNode, type: unknown): P | null {
  if (Array.isArray(node)) { for (const child of node) { const hit = propsOf<P>(child, type); if (hit) return hit; } return null; }
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<{ children?: ReactNode }>;
  return el.type === type ? (el.props as P) : propsOf<P>(el.props.children, type);
}
async function screen(ctx: SessionContext, sp: OwnLeaveSearch) {
  const leaveTypes = await listLeaveTypes(ctx, { locale: 'en', includeArchived: false });
  const data = loadOwnLeaveHistory({ session: ctx, sp, locale: 'en' });
  const tree = await OwnLeaveHistory({ data, session: ctx, locale: 'en', leaveTypes, eligibleTypeIds: new Set(leaveTypes.map((t) => t.id)), offerFacts: new Map(), offerEmploymentId: '', leaveReasons: null, keep: [] });
  const cards = propsOf<{ entries: LeaveHistoryEntry[]; openEntry: LeaveHistoryEntry | null }>(tree, LeaveHistoryCards)!;
  const filter = propsOf<{ fields: { name: string; options?: { value: string; label: string }[] }[] }>(tree, OwnListFilter)!;
  return { entries: cards.entries, openEntry: cards.openEntry, statuses: filter.fields.find((f) => f.name === 'hStatus')!.options!.map((o) => o.label) };
}

beforeAll(async () => { await migrateTestDb(); await resetDb(); b = await seedBase(); }, 240_000);
afterAll(async () => { await closeAll(); });

describe('whose applications', () => {
  let manager: Person, report: Person, stranger: Person;
  let ownId: string, reportId: string, strangerId: string;
  beforeAll(async () => {
    manager = await person('Mira Manager', 'manager'); report = await person('Rafi Report', 'employee');
    await setReportingLine(adminCtx(b), { subordinateEmploymentId: report.employmentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: '2019-01-01' });
    [ownId, reportId] = await store([application(manager.employmentId, 1), application(report.employmentId, 2, { status: 'pending' })]);
    const other = await seedBase();
    stranger = await person('Tara Tenant', 'employee', other);
    [strangerId] = await store([{ ...application(stranger.employmentId, 3), tenantId: other.tenantId, leaveTypeId: other.annualLeaveTypeId }]);
  });

  it('a manager sees only their own, although row security lets them read a report’s', async () => {
    const readable = await listLeaveRequestsPage(manager.ctx, { limit: 50, offset: 0 });
    expect(readable.rows.map((r) => r.id), 'the manager can read it').toContain(reportId);
    const mine = await list(manager.ctx);
    expect(idsOf(mine)).toEqual([ownId]);
    expect(mine.counts).toEqual({ pending: 0, approved: 1, rejected: 0, cancelled: 0 });
    expect(idsOf(await list(manager.ctx, { status: 'pending' }))).toEqual([]);
  });

  it('a report’s id typed into the address opens nothing, and names nobody', async () => {
    for (const openId of [reportId, strangerId, randomUUID()]) expect((await list(manager.ctx, { openId })).opened, openId).toBeNull();
    const typed = await screen(manager.ctx, { request: reportId, hStatus: 'all' });
    expect(typed.openEntry).toBeNull();
    expect(typed.entries.map((e) => e.id)).toEqual([ownId]);
    // Their own opens whether or not the filter shows it.
    const own = await screen(manager.ctx, { request: ownId, hStatus: 'pending' });
    expect(own.entries).toEqual([]);
    expect(own.openEntry?.id).toBe(ownId);
  });

  it('nor does an id as the place to continue from, and another tenant’s person sees only theirs', async () => {
    for (const after of [reportId, strangerId]) for (const id of idsOf(await list(manager.ctx, { after }))) expect(id).toBe(ownId);
    expect(idsOf(await list(stranger.ctx))).toEqual([strangerId]);
  });

  it('a rehired person sees both employments; an account with none gets an empty list, not everyone’s', async () => {
    const back = await person('Rita Rehired', 'employee');
    const [earlier] = await owner.db.insert(schema.employment)
      .values({ tenantId: b.tenantId, personId: back.personId, companyId: b.companyId, hiredOn: '2015-01-01', terminatedOn: '2017-12-31' }).returning({ id: schema.employment.id });
    const [now, before] = await store([application(back.employmentId, 5), application(earlier.id, 4, { startDate: '2016-05-03', endDate: '2016-05-04' })]);
    expect(idsOf(await list(back.ctx))).toEqual([now, before]);
    const [lone] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Nora Nobody', primaryEmail: `n_${randomUUID()}@t.local` }).returning({ id: schema.person.id });
    const nobody: SessionContext = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, lone.id, 'hr_admin'), personId: lone.id, roles: ['hr_admin'] };
    expect((await listLeaveRequestsPage(nobody, { limit: 50, offset: 0 })).rows.length, 'an administrator can read rows').toBeGreaterThan(0);
    expect(await list(nobody, { openId: ownId })).toMatchObject({ rows: [], opened: null, leaveTypes: [], counts: { pending: 0, approved: 0, rejected: 0, cancelled: 0 } });
  });
});

describe('every application can be reached, 20 at a time', () => {
  const COUNT = 245;
  let who: Person; const order: Record<'latest' | 'oldest', string[]> = { latest: [], oldest: [] };
  beforeAll(async () => {
    who = await person('Wira Walker', 'employee');
    // Every seven share one submission time, so a page boundary falls inside a tie.
    const ids = await store(Array.from({ length: COUNT }, (_, i) => application(who.employmentId, Math.floor(i / 7))));
    // Both orders settle a tie the same way (the shared list read: the higher id first), so neither skips or repeats.
    const made = ids.map((id, i) => ({ id, minute: Math.floor(i / 7) }));
    const tie = (x: { id: string }, y: { id: string }) => (x.id < y.id ? 1 : -1);
    order.latest = [...made].sort((x, y) => y.minute - x.minute || tie(x, y)).map((r) => r.id);
    order.oldest = [...made].sort((x, y) => x.minute - y.minute || tie(x, y)).map((r) => r.id);
  });

  it.each([['latest first', false], ['oldest first', true]] as const)('%s: forward and back, each once and in order', async (_name, oldestFirst) => {
    const expected = oldestFirst ? order.oldest : order.latest;
    const pages: string[][] = [];
    let page = await list(who.ctx, { oldestFirst });
    expect(page.hasPrev).toBe(false);
    for (;;) {
      pages.push(idsOf(page));
      if (!page.hasNext) break;
      page = await list(who.ctx, { oldestFirst, after: idsOf(page).at(-1) });
      expect(page.hasPrev).toBe(true);
    }
    expect(pages.flat()).toEqual(expected);
    expect(pages.map((p) => p.length)).toEqual([...Array(Math.floor(COUNT / OWN_LEAVE_PAGE_ROWS)).fill(OWN_LEAVE_PAGE_ROWS), COUNT % OWN_LEAVE_PAGE_ROWS]);
    expect(page.counts.approved, 'the count is not capped').toBe(COUNT);
    for (let i = pages.length - 2; i >= 0; i--) {
      page = await list(who.ctx, { oldestFirst, before: idsOf(page)[0] });
      expect(idsOf(page), `back to page ${i + 1}`).toEqual(pages[i]);
    }
    expect(page.hasPrev).toBe(false);
  });
});

describe('the filters and the counts', () => {
  let who: Person; let other: string;
  const id: Record<string, string> = {};
  beforeAll(async () => {
    who = await person('Fina Filter', 'employee');
    [{ id: other }] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: `OLD_${randomUUID().slice(0, 6).toUpperCase()}`, name: 'Retired Leave', i18n: { ms: { name: 'Cuti Lama' } }, paid: true, archivedAt: new Date(AT) } as never).returning({ id: schema.leaveType.id });
    const rows: [string, string, string, Status, string?][] = [
      ['yearEnd', '2025-12-30', '2026-01-02', 'approved'], ['monthEnd', '2026-01-30', '2026-02-03', 'pending'], ['oneDay', '2026-02-28', '2026-02-28', 'rejected'],
      ['march', '2026-03-01', '2026-03-31', 'cancelled'], ['old', '2024-02-29', '2024-02-29', 'approved', other],
    ];
    const ids = await store(rows.map(([, startDate, endDate, status, type], i) => application(who.employmentId, 10 + i, { startDate, endDate, status, leaveTypeId: type ?? b.annualLeaveTypeId })));
    rows.forEach(([name], i) => { id[name] = ids[i]; });
  });
  const named = async (over: Partial<OwnLeaveListQuery>) => { const found = idsOf(await list(who.ctx, over)); return Object.keys(id).filter((n) => found.includes(id[n])).sort(); };

  it('dates find leave that touches the period, with the first and the last day included', async () => {
    expect(await named({ from: '2026-01-02', to: '2026-01-30' })).toEqual(['monthEnd', 'yearEnd']);
    expect(await named({ from: '2026-01-03', to: '2026-01-29' })).toEqual([]);
    expect(await named({ from: '2026-01-31', to: '2026-01-31' })).toEqual(['monthEnd']);
    expect(await named({ from: '2026-02-28', to: '2026-02-28' })).toEqual(['oneDay']);
    expect(await named({ from: '2026-02-04' })).toEqual(['march', 'oneDay']);
    expect(await named({ to: '2025-12-30' })).toEqual(['old', 'yearEnd']);
    expect(await named({ from: '2026-03-31', to: '2026-12-31' })).toEqual(['march']);
  });

  it('a From after To lists and counts nothing', async () => {
    const none = await list(who.ctx, { from: '2026-02-01', to: '2026-01-31' });
    expect(none).toMatchObject({ rows: [], hasNext: false, hasPrev: false, counts: { pending: 0, approved: 0, rejected: 0, cancelled: 0 } });
  });

  it('counts follow the dates and the leave type and ignore the status; each is what choosing that status lists', async () => {
    const filters: Partial<OwnLeaveListQuery>[] = [{}, { from: '2026-01-01' }, { from: '2026-01-01', to: '2026-02-28' }, { leaveTypeIds: [other] }, { leaveTypeIds: [b.annualLeaveTypeId], to: '2026-01-31' }];
    for (const f of filters) {
      const { counts } = await list(who.ctx, f);
      expect(Object.values(counts).reduce((n, c) => n + c, 0)).toBe((await list(who.ctx, f)).rows.length);
      for (const status of ['pending', 'approved', 'rejected', 'cancelled'] as const) {
        const one = await list(who.ctx, { ...f, status });
        expect(one.counts, JSON.stringify(f)).toEqual(counts);
        expect(one.rows, `${status} ${JSON.stringify(f)}`).toHaveLength(counts[status]);
        for (const r of one.rows) expect(r.status).toBe(status);
      }
    }
    expect((await list(who.ctx)).counts).toEqual({ pending: 1, approved: 2, rejected: 1, cancelled: 1 });
  });

  it('offers every leave type ever applied for, an archived one included, whatever the filter, in the reader’s language', async () => {
    const all = (await list(who.ctx)).leaveTypes.map((t) => t.id).sort();
    expect(all).toEqual([b.annualLeaveTypeId, other].sort());
    expect((await list(who.ctx, { status: 'rejected', from: '2030-01-01' })).leaveTypes.map((t) => t.id).sort()).toEqual(all);
    expect((await list(who.ctx, { locale: 'ms' })).leaveTypes.find((t) => t.id === other)?.name).toBe('Cuti Lama');
  });

  // c7655244 (D1) — the list opens on every status, latest submitted first (it opened on Pending before).
  it('opens on every status, latest first, with the count of every status', async () => {
    const opening = await screen(who.ctx, {});
    expect(opening.entries.map((e) => e.id)).toEqual([id.old, id.march, id.oneDay, id.monthEnd, id.yearEnd]);
    expect((await screen(who.ctx, { hStatus: 'pending' })).entries.map((e) => e.id), 'Pending is one choice away').toEqual([id.monthEnd]);
    expect(opening.statuses).toEqual(['All (5)', 'Pending (1)', 'Approved (2)', 'Rejected (1)', 'Cancelled (1)']);
    // A date with only a rejected application: every status lists it (with Pending chosen, none would be listed).
    const oneDay = await screen(who.ctx, { hFrom: '2026-02-28', hTo: '2026-02-28' });
    expect(oneDay.entries.map((e) => e.id)).toEqual([id.oneDay]);
    expect(oneDay.statuses).toEqual(['All (1)', 'Pending (0)', 'Approved (0)', 'Rejected (1)', 'Cancelled (0)']);
    expect((await screen(who.ctx, { hFrom: '2026-02-28', hTo: '2026-02-28', hStatus: 'pending' })).entries).toEqual([]);
  });
});

describe('which status an application stands under, and what is said beside it', () => {
  const { today, applyOn, monday } = leaveBookingFrame({ leadDays: 21, lastOffset: 60 });
  let emp: Person, mgr: Person, hr: Person;
  const id: Record<string, string> = {};
  const day = (n: number) => addDays(monday, n);
  const apply = async (from: number, to = from) =>
    (await requestLeave(emp.ctx, { employmentId: emp.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: day(from), endDate: day(to), today: applyOn })).leaveRequestId;
  const approve = async (leaveRequestId: string) => {
    await decideLeave(mgr.ctx, { leaveRequestId, decision: 'approved', deciderEmploymentId: mgr.employmentId });
    await decideLeave(hr.ctx, { leaveRequestId, decision: 'approved', deciderEmploymentId: hr.employmentId });
  };
  beforeAll(async () => {
    [emp, mgr, hr] = [await person('Nadia Employee', 'employee'), await person('Marcus Manager', 'manager'), await person('Hana HR', 'hr_admin')];
    await setReportingLine(adminCtx(b), { subordinateEmploymentId: emp.employmentId, managerEmploymentId: mgr.employmentId, lineType: 'administrative', validFrom: '2019-01-01' });
    await owner.db.update(schema.leaveType).set({ counting: 'calendar_days', employeeCancelApproved: true } as never).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: emp.employmentId, leaveTypeId: b.annualLeaveTypeId, entryType: 'accrual', days: '60.00', effectiveOn: `${applyOn.slice(0, 4)}-01-01` });
    await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager', 'hr_admin'] });

    id.first = await apply(0);
    id.second = await apply(1);
    await decideLeave(mgr.ctx, { leaveRequestId: id.second, decision: 'approved', deciderEmploymentId: mgr.employmentId });
    id.approved = await apply(2);
    await approve(id.approved);
    id.rejected = await apply(3);
    await decideLeave(mgr.ctx, { leaveRequestId: id.rejected, decision: 'rejected', rejectReason: 'Stock count that week', deciderEmploymentId: mgr.employmentId });
    id.withdrawn = await apply(4);
    await cancelOwnLeave(emp.ctx, { leaveRequestId: id.withdrawn });
    id.byHr = await apply(5);
    await approve(id.byHr);
    await adminCancelLeave(hr.ctx, { leaveRequestId: id.byHr, reason: 'Duplicate', cancelledByEmploymentId: hr.employmentId });
    id.waiting = await apply(7, 8);
    await approve(id.waiting);
    await requestLeaveCancellation(emp.ctx, { leaveRequestId: id.waiting, cancelDates: [day(7), day(8)], today: applyOn });

    await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager'] });
    id.givenBack = await apply(14, 16);
    await decideLeave(mgr.ctx, { leaveRequestId: id.givenBack, decision: 'approved', deciderEmploymentId: mgr.employmentId });
    // Submitted earlier than the split below, so the two dates cannot be mistaken for each other.
    await owner.db.update(schema.leaveRequest).set({ createdAt: new Date(AT) }).where(eq(schema.leaveRequest.id, id.givenBack));
    const back = await requestLeaveCancellation(emp.ctx, { leaveRequestId: id.givenBack, cancelDates: [day(14)], today: applyOn });
    await decideLeaveCancellation(mgr.ctx, { cancellationRequestId: back.cancellationRequestId, decision: 'approved', deciderEmploymentId: mgr.employmentId });

    await owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: true } as never).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    id.partial = await apply(21, 22);
    await decideLeaveDates(mgr.ctx, { leaveRequestId: id.partial, deciderEmploymentId: mgr.employmentId, decisions: [{ leaveDate: day(21), decision: 'approved' }, { leaveDate: day(22), decision: 'rejected', rejectReason: 'Audit' }] });
  }, 240_000);

  const under = async (hStatus: string) => new Map((await screen(emp.ctx, { hStatus })).entries.map((e) => [e.id, e]));

  it('Pending: each says who it waits for, and at which level', async () => {
    const pending = await under('pending');
    expect([...pending.keys()].sort()).toEqual([id.first, id.second].sort());
    expect(pending.get(id.first)).toMatchObject({ statusKey: 'pending', statusLabel: 'Pending', approverLine: 'Waiting for Marcus Manager · Level 1 of 2' });
    expect(pending.get(id.second)!.approverLine).toMatch(/^Waiting for .+ · Level 2 of 2$/);
  });

  it('Approved also holds a partial approval and one whose cancellation is waiting, each under its own badge', async () => {
    const approved = await under('approved');
    expect(approved.get(id.approved)).toMatchObject({ statusKey: 'approved', statusLabel: 'Approved', approverLine: 'Approved by Hana HR', separatedLine: null });
    expect(approved.get(id.partial)).toMatchObject({ statusKey: 'partial', statusLabel: 'Partially approved' });
    expect(approved.get(id.waiting)).toMatchObject({ statusKey: 'pendingCancellation', statusLabel: 'Pending Cancellation' });
  });

  it('Rejected gives the reason, and who', async () => {
    const rejected = await under('rejected');
    expect([...rejected.keys()]).toEqual([id.rejected]);
    expect(rejected.get(id.rejected)).toMatchObject({ statusLabel: 'Rejected', approverLine: 'Rejected by Marcus Manager', rejectionReason: 'Stock count that week' });
  });

  it('Cancelled holds what was withdrawn, what HR cancelled and the days given back, each with when', async () => {
    const cancelled = await under('cancelled');
    expect(cancelled.has(id.withdrawn)).toBe(true);
    expect(cancelled.get(id.withdrawn)!.approverLine).toContain(formatDmy(today));
    expect(cancelled.get(id.byHr)!.approverLine).toMatch(/^Cancelled by Hana HR · /);
    expect(cancelled.get(id.byHr)!.approverLine).toContain(formatDmy(today));
    const given = [...cancelled.values()].filter((e) => e.startDate === day(14) && e.endDate === day(14));
    expect(given).toHaveLength(1);
    expect(cancelled.size).toBe(3);
  });

  it('a day given back leaves two rows that share one Submitted date and stand together', async () => {
    const pair = async () => [...(await under('all')).values()].filter((e) => e.startDate >= day(14) && e.endDate <= day(16));
    const applied = todayInKualaLumpur(new Date(AT));
    const all = await pair();
    expect(all.map((e) => [e.startDate, e.endDate, e.statusKey]).sort()).toEqual([[day(14), day(14), 'cancelled'], [day(15), day(16), 'approved']]);
    expect(all.map((e) => [e.appliedOn, e.separatedLine])).toEqual([[applied, null], [applied, null]]);

    // Before October 2026 the row a split made carried the day of the split. It stands by that day, and says so.
    const made = all.find((e) => e.id !== id.givenBack)!;
    await owner.db.update(schema.leaveRequest).set({ createdAt: new Date('2026-01-09T01:00:00Z') }).where(eq(schema.leaveRequest.id, made.id));
    const older = new Map((await pair()).map((e) => [e.id, e]));
    expect(older.get(made.id)).toMatchObject({ appliedOn: applied, separatedLine: 'Separated on 09-Jan-2026, when some days were given back' });
    expect(older.get(id.givenBack)).toMatchObject({ appliedOn: applied, separatedLine: null });
  });

  it('quotes the first eight characters of its id, and an imported application its own reference', async () => {
    const [imported] = await store([application(emp.employmentId, 0, { startDate: '2023-04-03', endDate: '2023-04-03', externalReference: 'LV/2023/00418', importedHistory: true })]);
    const all = await under('all');
    expect(all.get(id.first)!.applicationId).toBe(requestRefOf(id.first));
    expect(all.get(id.first)!.applicationId).toMatch(/^[0-9A-F]{8}$/);
    expect(all.get(imported)!.applicationId).toBe('LV/2023/00418');
  });

  it('Edit & Resubmit stands on a rejected and a cancelled one only, and gives way to a link once it was used', async () => {
    const [imported] = await store([application(emp.employmentId, 1, { status: 'cancelled', startDate: '2023-05-02', endDate: '2023-05-02', externalReference: 'LV/2023/00419', importedHistory: true })]);
    const before = await under('all');
    const offered = [...before.values()].filter((e) => e.resubmit != null);
    expect(offered.map((e) => e.statusKey).sort()).toEqual(['cancelled', 'cancelled', 'cancelled', 'rejected']);
    expect(offered.map((e) => e.id)).toEqual(expect.arrayContaining([id.rejected, id.withdrawn, id.byHr]));
    const told = (e: LeaveHistoryEntry) => (e.resubmit as ReactElement<{ originalId: string; reference: string; returnContext: string; ended: unknown }>).props;
    expect(told(before.get(id.rejected)!)).toMatchObject({ originalId: id.rejected, reference: requestRefOf(id.rejected), returnContext: '',
      ended: { status: 'rejected', on: formatDmy(today), reason: 'Stock count that week' } });
    expect(told(before.get(id.byHr)!).ended).toEqual({ status: 'cancelled', line: expect.stringMatching(/^Cancelled by Hana HR · /) });
    // Where it is not offered the panel says what to do instead; a pending or an approved one needs no such line.
    expect(before.get(imported)!.resubmitNote).toBe('This record came from an earlier system. To apply again, use Apply for Leave.');
    expect(before.get(id.partial)!.resubmitNote).toBe('Some dates were approved. To apply again for the rejected dates, use Apply for Leave.');
    for (const plain of [id.first, id.approved, id.waiting]) expect(before.get(plain)).toMatchObject({ resubmit: null, resubmitNote: null, resubmittedAs: null, resubmissionOf: null });

    const made = (await resubmitLeave(emp.ctx, { originalId: id.rejected, leaveTypeId: b.annualLeaveTypeId, startDate: day(28), endDate: day(28), attachment: 'none', today: applyOn })).leaveRequestId;
    const after = await under('all');
    expect(after.get(id.rejected)).toMatchObject({ resubmit: null, resubmitNote: null,
      resubmittedAs: { applicationId: requestRefOf(made), statusLabel: 'Pending', href: `/leave/approval-status?request=${made}` } });
    expect(after.get(made)).toMatchObject({ statusKey: 'pending', resubmissionOf: { applicationId: requestRefOf(id.rejected), href: `/leave/approval-status?request=${id.rejected}` } });
    // The other one opens although the list is filtered to a status it does not have.
    expect((await screen(emp.ctx, { hStatus: 'rejected', request: made })).openEntry).toMatchObject({ id: made, resubmissionOf: { applicationId: requestRefOf(id.rejected) } });
  });
});

it('the screen reads through the one narrowed list', () => {
  const source = readFileSync('components/leave/own-leave-history.tsx', 'utf8');
  expect(source).toContain('const list = await ownLeaveRequestList(session, {');
  expect(source).not.toMatch(/\blistLeaveRequests(?:Page|KeysetPage)?\(/);
});
