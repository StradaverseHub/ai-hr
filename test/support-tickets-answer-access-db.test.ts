/**
 * Board 132ddc4b — "Answer support tickets" (support.ticket.answer, migration 10150), against the real database as the
 * application role.
 *
 * The fixture is one fictional group with two companies and a second, unrelated tenant:
 *  - Writer: an employee of the first company (employee role only);
 *  - Helper: another employee of the first company, given the permission through a custom role for the SECOND company only;
 *  - Desk One / Desk Two: HR administrators of the first / second company (the default holders since 10150);
 *  - the other tenant's group administrator.
 * Each claim is checked in the person's own session: the desk companies (app.support_desk_company_ids), the same answer
 * company by company from the canonical decision (app.access_capability_allowed), the read rules alone (plain SQL), and
 * the core commands the pages and actions call. Expected values come from the fixture, never from the code under test.
 * All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type Grant, type SessionContext } from '../db/client';
import { adminCtx, closeAll, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { hireEmployee } from '../core/org';
import { dispatchNotifications } from '../core/notifications';
import { parseKeysetPageQuery } from '../lib/pagination';
import {
  SupportTicketError, listDeskSupportTickets, listMySupportTickets, postSupportTicketDeskMessage, readSupportTicket,
  readSupportTicketForDesk, submitSupportTicket, supportDeskCompanyIds, updateSupportTicketAsDesk, type SupportTicketInput,
} from '../packs/support-tickets/service';

const MODULE = 'support_tickets';
const CAPABILITY = 'support.ticket.answer';
type AssignedGrant = Grant & { role: (typeof schema.roleEnum.enumValues)[number] };
type World = {
  a1: string; a2: string; otherCompany: string; helperGroup: string;
  writer: SessionContext; writerTwo: SessionContext; helper: SessionContext; deskOne: SessionContext; deskTwo: SessionContext; otherTenant: SessionContext;
  employments: { writer: string; writerTwo: string; helper: string; deskOne: string; deskTwo: string };
};

let b: Base, w: World;
beforeAll(async () => { await migrateTestDb(); });
afterAll(async () => { await closeAll(); });
beforeEach(async () => { await resetDb(); b = await seedBase(); w = await world(); });

async function login(tenantId: string, personId: string | null, grants: AssignedGrant[]): Promise<SessionContext> {
  const [user] = await owner.db.insert(schema.appUser).values({ tenantId, workosUserId: `user_${randomUUID()}`, personId }).returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values(grants.map((g) => ({ tenantId, appUserId: user.id, role: g.role, companyId: g.companyId })));
  return { tenantId, userId: user.id, personId: personId ?? undefined, grants, roles: [...new Set(grants.map((g) => g.role))], entitlements: harnessSnapshot(tenantId) };
}

/** Make sure the tenant's Access configuration is installed (the role trigger normally did it already). */
async function configured(ctx: SessionContext) {
  await withTenant(ctx, (tx) => tx.execute(sql`select app.access_configuration_initialize()`));
  const [row] = await owner.db.execute<{ initialized: boolean }>(sql`select initialized from access_configuration where tenant_id = ${ctx.tenantId}::uuid`);
  expect(row?.initialized).toBe(true);
}

async function world(): Promise<World> {
  await setModule(b.tenantId, MODULE, 'active');
  const root = adminCtx(b);
  const a1 = b.companyId;
  const [c2] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Answer Second Sdn Bhd' }).returning({ id: schema.company.id });
  const [d2] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: c2.id, name: 'Fictional Answer Operations' }).returning({ id: schema.department.id });
  const hire = (fullName: string, companyId: string, departmentId: string, employeeCode: string) => hireEmployee(root, {
    person: { fullName, primaryEmail: `${employeeCode.toLowerCase()}@fictional.test` }, companyId, departmentId,
    employmentType: 'full_time', hiredOn: '2025-01-06', employeeCode,
  });
  const writer = await hire('Fictional Answer Writer', a1, b.deptA, 'AW-001');
  const helper = await hire('Fictional Answer Helper', a1, b.deptA, 'AH-002');
  const deskOne = await hire('Fictional Answer Desk One', a1, b.deptB, 'AD-003');
  const deskTwo = await hire('Fictional Answer Desk Two', c2.id, d2.id, 'AD-004');
  const writerTwo = await hire('Fictional Answer Writer Two', c2.id, d2.id, 'AW-005');
  const [t2] = await owner.db.insert(schema.tenant).values({ workosOrgId: `org_${randomUUID()}`, name: 'Fictional Answer Other Group' }).returning({ id: schema.tenant.id });
  const [oc] = await owner.db.insert(schema.company).values({ tenantId: t2.id, legalName: 'Fictional Answer Other Sdn Bhd' }).returning({ id: schema.company.id });
  await setModule(t2.id, MODULE, 'active');
  const out = {
    a1, a2: c2.id, otherCompany: oc.id,
    writer: await login(b.tenantId, writer.personId, [{ role: 'employee', companyId: null }]),
    writerTwo: await login(b.tenantId, writerTwo.personId, [{ role: 'employee', companyId: null }]),
    helper: await login(b.tenantId, helper.personId, [{ role: 'employee', companyId: null }]),
    deskOne: await login(b.tenantId, deskOne.personId, [{ role: 'hr_admin', companyId: a1 }]),
    deskTwo: await login(b.tenantId, deskTwo.personId, [{ role: 'hr_admin', companyId: c2.id }]),
    otherTenant: await login(t2.id, null, [{ role: 'hr_admin', companyId: null }]),
    employments: { writer: writer.employmentId, writerTwo: writerTwo.employmentId, helper: helper.employmentId, deskOne: deskOne.employmentId, deskTwo: deskTwo.employmentId },
  };
  await configured({ ...root, grants: [{ role: 'hr_admin', companyId: null }] });
  // A custom role holding only "Answer support tickets", the helper a member of it for the second company.
  const helperGroup = randomUUID();
  await owner.db.execute(sql`insert into access_group(id, tenant_id, name) values (${helperGroup}::uuid, ${b.tenantId}::uuid, 'Fictional Ticket Helpers')`);
  await owner.db.execute(sql`insert into access_group_grant(tenant_id, group_id, capability_id) values (${b.tenantId}::uuid, ${helperGroup}::uuid, ${CAPABILITY})`);
  await owner.db.execute(sql`insert into access_membership(tenant_id, group_id, user_id, company_id) values (${b.tenantId}::uuid, ${helperGroup}::uuid, ${out.helper.userId}::uuid, ${c2.id}::uuid)`);
  return { ...out, helperGroup };
}

const ticketInput = (companyId: string): SupportTicketInput => ({
  companyId, category: 'leave', priority: 'normal', moduleCode: 'leave', page: 'Leave › Apply',
  subject: 'Fictional: my leave balance looks wrong', description: 'Fictional: two days applied, three days taken.',
});
const page = () => parseKeysetPageQuery({});
/** The desk companies, as the page reads them. */
const desk = (ctx: SessionContext) => supportDeskCompanyIds(ctx).then((ids) => [...ids].sort());
/** The canonical decision, company by company (independent of the set-based reader). */
async function canonical(ctx: SessionContext): Promise<string[]> {
  const rows = await withTenant(ctx, (tx) => tx.execute<{ id: string }>(sql`select c.id from company c
    where c.tenant_id = app.current_tenant_id() and app.access_capability_allowed(${CAPABILITY}, c.id) order by c.id`));
  return [...rows].map((r) => r.id);
}
async function visibleTickets(ctx: SessionContext): Promise<string[]> {
  const rows = await withTenant(ctx, (tx) => tx.execute<{ id: string }>(sql`select id from support_ticket order by id`));
  return [...rows].map((r) => r.id);
}
async function refusal(work: Promise<unknown>): Promise<string> {
  try { await work; } catch (error) { return error instanceof SupportTicketError ? error.code : (error as Error).message; }
  throw new Error('expected a refusal');
}
const sorted = (ids: readonly string[]) => [...ids].sort();
/** The seeded group administrator as a real principal (its role row is group-wide HR administrator). */
const root = (): SessionContext => ({ ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: null }] });
/** Independent: the tenant's active group-wide administrators (System administrators by role), who answer every company. */
async function groupAdmins(): Promise<string[]> {
  const rows = await owner.db.execute<{ id: string }>(sql`select distinct r.app_user_id as id from role_assignment r join app_user u on u.id = r.app_user_id
    where r.tenant_id = ${b.tenantId}::uuid and u.archived_at is null and (r.role = 'super_admin' or (r.role = 'hr_admin' and r.company_id is null))`);
  return [...rows].map((r) => r.id);
}
const retireHrGrant = () => owner.db.execute(sql`update access_group_grant a set retired_at = now() from access_group g
  where g.id = a.group_id and g.tenant_id = ${b.tenantId}::uuid and g.legacy_key = 'hr_admin' and a.capability_id = ${CAPABILITY} and a.retired_at is null`);

describe('Answer support tickets: who answers (10150)', () => {
  it('day one: HR administrators answer for their companies, and the set reader equals the canonical decision', async () => {
    const [hrGrants] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from access_group_grant a join access_group g on g.id = a.group_id
      where g.tenant_id = ${b.tenantId}::uuid and g.legacy_key in ('hr_admin', 'system_administrator') and a.capability_id = ${CAPABILITY} and a.retired_at is null`);
    expect(hrGrants.n).toBe(2);
    expect(await desk(w.deskOne)).toEqual([w.a1]);
    expect(await desk(w.deskTwo)).toEqual([w.a2]);
    expect(await desk(w.helper)).toEqual([w.a2]);
    expect(await desk(w.writer)).toEqual([]);
    for (const ctx of [w.deskOne, w.deskTwo, w.helper, w.writer, root()]) expect(await desk(ctx)).toEqual(await canonical(ctx));
    // The group administrator answers for both companies.
    expect(await groupAdmins()).toContain(b.adminUserId);
    expect(await desk(root())).toEqual(sorted([w.a1, w.a2]));
  });

  it('a custom role for one company reads, answers and is assigned only that company\'s tickets', async () => {
    const one = await submitSupportTicket(w.writer, ticketInput(w.a1));
    const two = await submitSupportTicket(w.writerTwo, ticketInput(w.a2));
    expect(await visibleTickets(w.helper)).toEqual([two.id]);
    const list = await listDeskSupportTickets(w.helper, [w.a2], { filters: {}, page: page() });
    expect(list.rows.map((r) => r.id)).toEqual([two.id]);
    // Asking for the other company through the command changes nothing: the database decides.
    expect((await listDeskSupportTickets(w.helper, [w.a1], { filters: {}, page: page() })).rows).toEqual([]);
    expect(await readSupportTicketForDesk(w.helper, null, one.id)).toBeNull();
    const found = await readSupportTicketForDesk(w.helper, null, two.id);
    expect(found?.ticket.id).toBe(two.id);
    expect(found?.assignees.map((a) => a.userId).sort()).toEqual(sorted([w.helper.userId!, w.deskTwo.userId!, ...await groupAdmins()]));
    await postSupportTicketDeskMessage(w.helper, null, { ticketId: two.id, kind: 'reply', body: 'Fictional answer' });
    await updateSupportTicketAsDesk(w.helper, null, { ticketId: two.id, assigneeUserId: w.helper.userId! });
    expect(await refusal(postSupportTicketDeskMessage(w.helper, null, { ticketId: one.id, kind: 'reply', body: 'Fictional' }))).toBe('notFound');
    // An assignee must answer the ticket's company: Desk One does not.
    expect(await refusal(updateSupportTicketAsDesk(w.helper, null, { ticketId: two.id, assigneeUserId: w.deskOne.userId! }))).toBe('assignee');
    // Writers are unaffected: the helper still files and reads their own ticket.
    const own = await submitSupportTicket(w.helper, ticketInput(w.a1));
    expect((await listMySupportTickets(w.helper, { filters: {}, page: page() })).rows.map((r) => r.id)).toEqual([own.id]);
    expect((await readSupportTicket(w.helper, own.id, { view: 'writer' }))?.id).toBe(own.id);
  });

  it('taken away from HR administrators: no desk companies, no rows, no commands, no assignment; the writer still reads', async () => {
    const one = await submitSupportTicket(w.writer, ticketInput(w.a1));
    const mine = await submitSupportTicket(w.deskOne, ticketInput(w.a1));
    await retireHrGrant();
    expect(await desk(w.deskOne)).toEqual([]);
    expect(await canonical(w.deskOne)).toEqual([]);
    expect(await visibleTickets(w.deskOne)).toEqual([mine.id]);
    expect((await listDeskSupportTickets(w.deskOne, [w.a1], { filters: {}, page: page() })).rows).toEqual([]);
    expect(await readSupportTicketForDesk(w.deskOne, null, one.id)).toBeNull();
    expect(await refusal(postSupportTicketDeskMessage(w.deskOne, null, { ticketId: one.id, kind: 'reply', body: 'Fictional' }))).toBe('notFound');
    expect(await refusal(updateSupportTicketAsDesk(w.deskOne, null, { ticketId: one.id, status: 'open' }))).toBe('notFound');
    // The database refuses the desk's own insert too, whatever the command layer would have done.
    const pg = await withTenant(w.deskOne, (tx) => tx.execute(sql`insert into support_ticket_message (tenant_id, ticket_id, company_id, reporter_user_id, kind, author_user_id, body)
      values (${b.tenantId}::uuid, ${one.id}::uuid, ${w.a1}::uuid, ${w.writer.userId}::uuid, 'internal_note', ${w.deskOne.userId}::uuid, 'Fictional')`)).then(() => 'inserted', (error: unknown) => {
      const cause = ((error as { cause?: unknown }).cause ?? error) as { code?: string };
      return cause.code;
    });
    expect(pg).toBe('42501');
    // The group administrator (System administrator role) still answers and is the only one left to assign on company one.
    const found = await readSupportTicketForDesk(root(), null, one.id);
    expect(found?.assignees.map((a) => a.userId).sort()).toEqual(sorted(await groupAdmins()));
    // Writers are unaffected.
    expect((await readSupportTicket(w.writer, one.id, { view: 'writer' }))?.id).toBe(one.id);
    expect((await readSupportTicket(w.deskOne, mine.id, { view: 'writer' }))?.id).toBe(mine.id);
  });

  it('desk notices go to the people who answer the ticket\'s company, never across companies or to the writer', async () => {
    await setModule(b.tenantId, 'notifications', 'active');
    const two = await submitSupportTicket(w.writerTwo, ticketInput(w.a2));
    await dispatchNotifications(adminCtx(b));
    const notices = await owner.db.execute<{ recipient_employment_id: string; link_path: string }>(sql`select recipient_employment_id, link_path
      from notification where tenant_id = ${b.tenantId}::uuid and kind = 'support.desk-new' order by recipient_employment_id`);
    expect(notices.map((n) => n.recipient_employment_id)).toEqual(sorted([w.employments.deskTwo, w.employments.helper]));
    expect(new Set(notices.map((n) => n.link_path))).toEqual(new Set([`/support/desk/${two.id}`]));
  });

  it('nothing crosses tenants, and nobody but the ticket\'s parties lists its answerers or desk notice recipients', async () => {
    const two = await submitSupportTicket(w.writerTwo, ticketInput(w.a2));
    expect(await desk(w.otherTenant)).not.toContain(w.a1);
    expect(await desk(w.otherTenant)).not.toContain(w.a2);
    const answerers = (ctx: SessionContext, ticketId: string) => withTenant(ctx, (tx) => tx.execute<{ id: string }>(sql`select a as id from app.support_ticket_answerer_ids(${ticketId}::uuid) a`)).then((rows) => [...rows].map((r) => r.id));
    expect(await answerers(w.otherTenant, two.id)).toEqual([]);
    expect(await answerers(w.writerTwo, two.id)).toEqual([]);
    expect(await answerers(w.deskOne, two.id)).toEqual([]);
    expect(sorted(await answerers(w.deskTwo, two.id))).toEqual(sorted([w.helper.userId!, w.deskTwo.userId!, ...await groupAdmins()]));
    const [event] = await owner.db.execute<{ id: string }>(sql`select id from domain_event where aggregate_id = ${two.id}::uuid and event_type = 'support-ticket.submitted'`);
    const recipients = (ctx: SessionContext) => withTenant(ctx, (tx) => tx.execute<{ id: string }>(sql`select a as id from app.support_ticket_desk_recipients(${event.id}::uuid) a`)).then((rows) => [...rows].map((r) => r.id));
    expect(await recipients(w.otherTenant)).toEqual([]);
    const expected = sorted([w.helper.userId!, w.deskTwo.userId!, ...await groupAdmins()]);
    expect(sorted(await recipients(w.writerTwo))).toEqual(expected);
    // Only a party to the ticket reads its desk notice recipients: its writer, someone who answers for its company, or
    // the complete-tenant projector (the group administrator's catch-up; the sweep). Unrelated users of the same tenant
    // (another company's writer, another company's desk) get no rows.
    expect(await recipients(w.writer)).toEqual([]);
    expect(await recipients(w.deskOne)).toEqual([]);
    expect(sorted(await recipients(w.deskTwo))).toEqual(expected);
    expect(sorted(await recipients(w.helper))).toEqual(expected);
    expect(sorted(await recipients(root()))).toEqual(expected);
    // The shared per-company list is the owner's only.
    const direct = await withTenant(w.deskTwo, (tx) => tx.execute(sql`select app.support_ticket_answerers(${b.tenantId}::uuid, ${w.a2}::uuid)`)).then(() => 'ran', (error: unknown) => (((error as { cause?: unknown }).cause ?? error) as { code?: string }).code);
    expect(direct).toBe('42501');
  });

  it('before a customer\'s Access is configured the desk keeps the stage 1 rule: HR administrators of the company', async () => {
    await owner.db.execute(sql`update access_configuration set initialized = false where tenant_id = ${b.tenantId}::uuid`);
    try {
      expect(await desk(w.deskOne)).toEqual([w.a1]);
      expect(await desk(w.deskTwo)).toEqual([w.a2]);
      expect(await desk(w.helper)).toEqual([]);
      expect(await desk(w.writer)).toEqual([]);
      const one = await submitSupportTicket(w.writer, ticketInput(w.a1));
      const found = await readSupportTicketForDesk(w.deskOne, null, one.id);
      expect(found?.assignees.map((a) => a.userId).sort()).toEqual(sorted([w.deskOne.userId!, ...await groupAdmins()]));
    } finally {
      await owner.db.execute(sql`update access_configuration set initialized = true where tenant_id = ${b.tenantId}::uuid`);
    }
  });
});
