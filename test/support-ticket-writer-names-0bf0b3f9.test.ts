/**
 * Board 0bf0b3f9 follow-up (commit 025c62fc0a): the support-ticket WRITER view names the people who acted on the writer's
 * ticket through the names-only app.actor_display_names (10360), like the desk view does.
 *
 * Since 10360 a company-scoped reader no longer reads the person row of someone employed only in another company of the
 * group, so the writer's own reads (app_user join person under row security) left a desk answerer from the other company
 * unnamed. Fixture, all fictional, one tenant with companies C1 (the base company) and C2:
 *  - Writer (employee) and Writer Admin (HR administrator scoped to C1), both employed in C1, each writing a C1 ticket;
 *  - Answerer: employed only in C2, holding the HR administrator role for C1 (so they answer C1 tickets, 10150);
 *  - Note Author: also employed only in C2, HR administrator for C1, who writes only a desk-only internal note.
 * Everything is read as the restricted application role through withTenant / the core commands; row security is not
 * mocked. Expected names come from an independent owner read of person.full_name.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type Grant, type SessionContext } from '../db/client';
import { adminCtx, closeAll, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { hireEmployee } from '../core/org';
import { parseKeysetPageQuery } from '../lib/pagination';
import {
  listMySupportTickets, postSupportTicketDeskMessage, readSupportTicket, submitSupportTicket, supportDeskCompanyIds,
  updateSupportTicketAsDesk, type SupportTicketInput,
} from '../packs/support-tickets/service';

const MODULE = 'support_tickets';
type AssignedGrant = Grant & { role: (typeof schema.roleEnum.enumValues)[number] };

let b: Base, c2: string;
let writer: SessionContext, writerAdmin: SessionContext, answerer: SessionContext, noteAuthor: SessionContext;
const persons: Record<'writer' | 'writerAdmin' | 'answerer' | 'noteAuthor', string> = {} as never;
const tickets: Record<'writer' | 'writerAdmin', string> = {} as never;

async function login(personId: string, grants: AssignedGrant[]): Promise<SessionContext> {
  const [user] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId }).returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values(grants.map((g) => ({ tenantId: b.tenantId, appUserId: user.id, role: g.role, companyId: g.companyId })));
  return { tenantId: b.tenantId, userId: user.id, personId, grants, roles: [...new Set(grants.map((g) => g.role))], entitlements: harnessSnapshot(b.tenantId) };
}

const ticketInput = (companyId: string): SupportTicketInput => ({
  companyId, category: 'leave', priority: 'normal', moduleCode: 'leave', page: 'Leave › Apply',
  subject: 'Fictional: my leave balance looks wrong', description: 'Fictional: two days applied, three days taken.',
});
const page = () => parseKeysetPageQuery({});
const NOTE = 'Fictional desk-only note: checking with payroll.';
const REPLY = 'Fictional reply: your balance is corrected.';

/** Independent owner read: the person's current full name. */
async function fullName(personId: string): Promise<string> {
  const [row] = await owner.client<{ name: string }[]>`select full_name as name from person where id = ${personId}::uuid`;
  expect(row?.name, 'fixture person exists').toBeTruthy();
  return row.name;
}
/** Rows of the person table this session reads for the given person (row security, not the definer). */
const personRows = (ctx: SessionContext, personId: string) =>
  withTenant(ctx, async (tx) => (await tx.execute(sql`select 1 from person where id = ${personId}::uuid`)).length);

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  await setModule(b.tenantId, MODULE, 'active');
  const root = adminCtx(b);
  const [company] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Names Second Sdn Bhd' }).returning({ id: schema.company.id });
  c2 = company.id;
  const [d2] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: c2, name: 'Fictional Names Operations' }).returning({ id: schema.department.id });
  const hire = (fullName: string, companyId: string, departmentId: string, employeeCode: string) => hireEmployee(root, {
    person: { fullName, primaryEmail: `${employeeCode.toLowerCase()}.${randomUUID().slice(0, 6)}@fictional.test` }, companyId, departmentId,
    employmentType: 'full_time', hiredOn: '2025-01-06', employeeCode,
  });
  persons.writer = (await hire('Fictional Names Writer', b.companyId, b.deptA, 'NW-001')).personId;
  persons.writerAdmin = (await hire('Fictional Names Writer Admin', b.companyId, b.deptB, 'NW-002')).personId;
  persons.answerer = (await hire('Fictional Names Answerer', c2, d2.id, 'NA-003')).personId;
  persons.noteAuthor = (await hire('Fictional Names Note Author', c2, d2.id, 'NA-004')).personId;
  writer = await login(persons.writer, [{ role: 'employee', companyId: null }]);
  writerAdmin = await login(persons.writerAdmin, [{ role: 'hr_admin', companyId: b.companyId }]);
  answerer = await login(persons.answerer, [{ role: 'hr_admin', companyId: b.companyId }]);
  noteAuthor = await login(persons.noteAuthor, [{ role: 'hr_admin', companyId: b.companyId }]);
  // Make sure the tenant's Access configuration is installed (the role trigger normally did it already).
  await withTenant({ ...root, grants: [{ role: 'hr_admin', companyId: null }] }, (tx) => tx.execute(sql`select app.access_configuration_initialize()`));

  for (const who of ['writer', 'writerAdmin'] as const) {
    const ctx = who === 'writer' ? writer : writerAdmin;
    const { id } = await submitSupportTicket(ctx, ticketInput(b.companyId));
    tickets[who] = id;
    // The out-of-company answerer takes the ticket, writes a desk-only note through a colleague, then replies.
    await updateSupportTicketAsDesk(answerer, null, { ticketId: id, assigneeUserId: answerer.userId! });
    await postSupportTicketDeskMessage(noteAuthor, null, { ticketId: id, kind: 'internal_note', body: NOTE });
    await postSupportTicketDeskMessage(answerer, null, { ticketId: id, kind: 'reply', body: REPLY });
  }
}, 300_000);
afterAll(closeAll);

describe('0bf0b3f9 follow-up: the writer view names a desk answerer outside the writer\'s companies', () => {
  it('fixture: the answerers answer C1 tickets while employed only in C2, and the stored rows reference them', async () => {
    expect(await supportDeskCompanyIds(answerer)).toEqual([b.companyId.toLowerCase()]);
    expect(await supportDeskCompanyIds(noteAuthor)).toEqual([b.companyId.toLowerCase()]);
    const [employed] = await owner.client<{ c1: number; c2: number }[]>`select
      count(*) filter (where company_id = ${b.companyId}::uuid)::int as c1, count(*) filter (where company_id = ${c2}::uuid)::int as c2
      from employment where person_id = any(${[persons.answerer, persons.noteAuthor]}::uuid[])`;
    expect(employed).toEqual({ c1: 0, c2: 2 });
    for (const id of Object.values(tickets)) {
      const [row] = await owner.client<{ assignee: string; reply: number; note: number }[]>`select t.assignee_user_id::text as assignee,
        (select count(*)::int from support_ticket_message m where m.ticket_id = t.id and m.kind = 'reply' and m.author_user_id = ${answerer.userId!}::uuid) as reply,
        (select count(*)::int from support_ticket_message m where m.ticket_id = t.id and m.kind = 'internal_note' and m.author_user_id = ${noteAuthor.userId!}::uuid) as note
        from support_ticket t where t.id = ${id}::uuid`;
      expect(row).toEqual({ assignee: answerer.userId!.toLowerCase(), reply: 1, note: 1 });
    }
  });

  for (const who of ['writer', 'writerAdmin'] as const) {
    describe(who === 'writer' ? 'an employee writer of C1' : 'a C1-scoped HR administrator as writer', () => {
      const ctx = () => (who === 'writer' ? writer : writerAdmin);

      it('cannot read the answerer\'s or the note author\'s person row (10360 row security)', async () => {
        expect(await personRows(ctx(), persons.answerer)).toBe(0);
        expect(await personRows(ctx(), persons.noteAuthor)).toBe(0);
        // Non-vacuous: the writer still reads their own person row.
        expect(await personRows(ctx(), persons[who])).toBe(1);
      });

      it('My Tickets names the assignee', async () => {
        const expected = await fullName(persons.answerer);
        const list = await listMySupportTickets(ctx(), { filters: {}, page: page() });
        expect(list.rows.map((r) => r.id)).toEqual([tickets[who]]);
        expect(list.rows[0].assigneeName).toBe(expected);
      });

      it('the ticket detail names the assignee, the reply author and the visible event actors; the internal note and its author stay out', async () => {
        const answererName = await fullName(persons.answerer);
        const noteAuthorName = await fullName(persons.noteAuthor);
        const writerName = await fullName(persons[who]);
        const detail = await readSupportTicket(ctx(), tickets[who], { view: 'writer' });
        expect(detail?.id).toBe(tickets[who]);
        expect(detail!.reporterName).toBe(writerName);
        expect(detail!.assigneeUserId?.toLowerCase()).toBe(answerer.userId!.toLowerCase());
        expect(detail!.assigneeName).toBe(answererName);
        // Only the reply reaches the writer, named.
        expect(detail!.messages.map((m) => ({ kind: m.kind, author: m.authorName, body: m.body }))).toEqual([{ kind: 'reply', author: answererName, body: REPLY }]);
        // Visible events: the answerer's assignment and reply are named; every event the writer sees is visibility 'all'.
        expect(detail!.events.length).toBeGreaterThan(0);
        expect(detail!.events.every((e) => e.visibility === 'all')).toBe(true);
        const byKind = (kind: string) => detail!.events.filter((e) => e.kind === kind).map((e) => e.actorName);
        expect(byKind('assigned')).toEqual([answererName]);
        expect(byKind('replied')).toEqual([answererName]);
        expect(byKind('note_added')).toEqual([]);
        // No raw login id shows as a name.
        for (const e of detail!.events) if (!e.system) expect(e.actorName).not.toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/i);
        // The desk-only note author is neither loaded nor named anywhere in the writer's view.
        const text = JSON.stringify(detail);
        expect(text).not.toContain(NOTE);
        expect(text).not.toContain(noteAuthorName);
        expect(text.toLowerCase()).not.toContain(noteAuthor.userId!.toLowerCase());
      });

      it('naming the answerer opened no person row', async () => {
        await readSupportTicket(ctx(), tickets[who], { view: 'writer' });
        expect(await personRows(ctx(), persons.answerer)).toBe(0);
      });
    });
  }

  it('the desk view still shows the internal note with its author named (the omission above is the writer view\'s, not missing data)', async () => {
    const detail = await readSupportTicket(answerer, tickets.writer, { view: 'desk', deskCompanyIds: null });
    const note = detail?.messages.find((m) => m.kind === 'internal_note');
    expect(note?.body).toBe(NOTE);
    expect(note?.authorName).toBe(await fullName(persons.noteAuthor));
  });
});
