/**
 * Board 773bab8f — Support Tickets stage 1, against the real database as the application role (migration 10110).
 *
 * The fixture is one fictional group with two companies and a second, unrelated tenant:
 *  - Writer: an employee of the first company (employee role only);
 *  - Bystander: another employee of the first company;
 *  - Desk One: HR administrator of the first company only; Desk Two: HR administrator of the second company only;
 *  - the other tenant's group administrator.
 * Every visibility claim is checked twice: with plain SQL inside the person's own session (the read rules alone), and
 * through the core commands the pages and actions call. The download route is called with the person's session too.
 * Every expected value is computed independently (from the fixture or the owner connection). All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type Grant, type SessionContext } from '../db/client';
import { adminCtx, closeAll, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';
import { hireEmployee } from '../core/org';
import { ModuleNotEnabledError } from '../core/entitlements';
import { dispatchNotifications } from '../core/notifications';
import { todayInKualaLumpur } from '../lib/hr-date';
import { parseKeysetPageQuery } from '../lib/pagination';
import {
  SupportTicketError, closeOrReopenSupportTicket, confirmSupportTicketResolution, copySupportTicketToFeedback, deleteSupportTicketDraft,
  downloadSupportTicketAttachment, listDeskSupportTickets, listMySupportTickets, postSupportTicketDeskMessage, readSupportTicket,
  replyToSupportTicket, resolveSupportTicket, saveSupportTicketDraft, stageSupportTicketUpload, submitSupportTicket,
  updateSupportTicketAsDesk, type SupportTicketInput,
} from '../packs/support-tickets/service';
import { sweepSupportTickets } from '../packs/support-tickets/sweep';

const session = vi.hoisted(() => ({ current: vi.fn() }));
vi.mock('@/lib/session', () => ({ getSession: session.current }));
import { GET as downloadRoute } from '../app/support/attachments/[id]/route';

const MODULE = 'support_tickets';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const PDF = new TextEncoder().encode('%PDF-1.4\n% fictional support evidence\n');
const SUBJECT = 'Fictional: my leave balance shows the wrong figure';
const DESCRIPTION = 'Fictional: I applied for two days and the balance dropped by three.';

type AssignedGrant = Grant & { role: (typeof schema.roleEnum.enumValues)[number] };
type World = {
  a1: string; a2: string;
  writer: SessionContext; bystander: SessionContext; deskOne: SessionContext; deskTwo: SessionContext; otherTenant: SessionContext;
  otherCompany: string;
  employments: { writer: string; bystander: string; deskOne: string; deskTwo: string; secondStaff: string };
};

let b: Base, w: World;
beforeAll(async () => { await migrateTestDb(); });
afterAll(async () => { await closeAll(); });
beforeEach(async () => { await resetDb(); b = await seedBase(); w = await world(); session.current.mockReset(); });

/** A real login holding exactly `grants`, so the session and the database agree (principal snapshot). */
async function login(tenantId: string, personId: string | null, grants: AssignedGrant[]): Promise<SessionContext> {
  const [user] = await owner.db.insert(schema.appUser).values({ tenantId, workosUserId: `user_${randomUUID()}`, personId }).returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values(grants.map((g) => ({ tenantId, appUserId: user.id, role: g.role, companyId: g.companyId })));
  return { tenantId, userId: user.id, personId: personId ?? undefined, grants, roles: [...new Set(grants.map((g) => g.role))], entitlements: harnessSnapshot(tenantId) };
}

async function world(): Promise<World> {
  await setModule(b.tenantId, MODULE, 'active');
  const root = adminCtx(b);
  const a1 = b.companyId;
  const [c2] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Second Sdn Bhd' }).returning({ id: schema.company.id });
  const [d2] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: c2.id, name: 'Fictional Second Operations' }).returning({ id: schema.department.id });
  const hire = (fullName: string, companyId: string, departmentId: string, employeeCode: string) => hireEmployee(root, {
    person: { fullName, primaryEmail: `${employeeCode.toLowerCase()}@fictional.test` }, companyId, departmentId,
    employmentType: 'full_time', hiredOn: '2025-01-06', employeeCode,
  });
  const writer = await hire('Fictional Writer Aina', a1, b.deptA, 'FW-001');
  const bystander = await hire('Fictional Bystander Ben', a1, b.deptA, 'FB-002');
  const deskOne = await hire('Fictional Desk One', a1, b.deptB, 'FD-003');
  const deskTwo = await hire('Fictional Desk Two', c2.id, d2.id, 'FD-004');
  const secondStaff = await hire('Fictional Second Staff', c2.id, d2.id, 'FS-005');
  const [t2] = await owner.db.insert(schema.tenant).values({ workosOrgId: `org_${randomUUID()}`, name: 'Fictional Other Group' }).returning({ id: schema.tenant.id });
  const [oc] = await owner.db.insert(schema.company).values({ tenantId: t2.id, legalName: 'Fictional Other Sdn Bhd' }).returning({ id: schema.company.id });
  await setModule(t2.id, MODULE, 'active');
  return {
    a1, a2: c2.id, otherCompany: oc.id,
    writer: await login(b.tenantId, writer.personId, [{ role: 'employee', companyId: null }]),
    bystander: await login(b.tenantId, bystander.personId, [{ role: 'employee', companyId: null }]),
    deskOne: await login(b.tenantId, deskOne.personId, [{ role: 'hr_admin', companyId: a1 }]),
    deskTwo: await login(b.tenantId, deskTwo.personId, [{ role: 'hr_admin', companyId: c2.id }]),
    otherTenant: await login(t2.id, null, [{ role: 'hr_admin', companyId: null }]),
    employments: { writer: writer.employmentId, bystander: bystander.employmentId, deskOne: deskOne.employmentId, deskTwo: deskTwo.employmentId, secondStaff: secondStaff.employmentId },
  };
}

const ticketInput = (companyId: string, extra: Partial<SupportTicketInput> = {}): SupportTicketInput => ({
  companyId, category: 'leave', priority: 'normal', moduleCode: 'leave', page: 'Leave › Apply', subject: SUBJECT, description: DESCRIPTION, ...extra,
});
const page = () => parseKeysetPageQuery({});
const year = () => todayInKualaLumpur().slice(0, 4);
const fresh = (ctx: SessionContext): SessionContext => ({ ...ctx, entitlements: harnessSnapshot(ctx.tenantId) });

/** Ids of a table as the person's own session reads them (row security alone decides). */
async function visible(ctx: SessionContext, table: string, where: SQL = sql`true`): Promise<string[]> {
  const rows = await withTenant(ctx, (tx) => tx.execute<{ id: string }>(sql`select id from ${sql.raw(table)} where ${where} order by id`));
  return [...rows].map((r) => r.id);
}
async function refusal(work: Promise<unknown>): Promise<string> {
  try { await work; } catch (error) { return error instanceof SupportTicketError ? error.code : (error as Error).message; }
  throw new Error('expected a refusal');
}
/** The database's own refusal (drizzle wraps it): "<SQLSTATE> <message>". */
async function dbError(work: Promise<unknown>): Promise<string> {
  try { await work; } catch (error) {
    const pg = ((error as { cause?: unknown }).cause ?? error) as { code?: string; message?: string };
    return `${pg.code} ${pg.message}`;
  }
  throw new Error('expected the database to refuse');
}
async function ownerRow(id: string) {
  const [row] = await owner.db.execute<{ status: string; ticket_no: string | null; subject: string; description: string; reopen_count: number; close_reason: string | null }>(
    sql`select status, ticket_no, subject, description, reopen_count, close_reason from support_ticket where id = ${id}::uuid`);
  return row;
}
async function stage(ctx: SessionContext, name: string, bytes: Uint8Array) { return (await stageSupportTicketUpload(ctx, { name, bytes })).id; }
async function submit(extra: Partial<SupportTicketInput> = {}, ctx = w.writer, companyId = w.a1) { return submitSupportTicket(ctx, ticketInput(companyId, extra)); }
const download = (ctx: SessionContext, id: string) => { session.current.mockResolvedValue(ctx); return downloadRoute(new Request(`http://localhost/support/attachments/${id}`), { params: Promise.resolve({ id }) }); };

describe('Support Tickets: who reads what (row security as the application role)', () => {
  it('a writer submits with a file; the Ticket ID is per tenant; only the desk of its company and the writer read it', async () => {
    const upload = await stage(w.writer, 'leave-screen.png', PNG);
    const ticket = await submit({ uploadIds: [upload] });
    expect(ticket.ticketNo).toBe(`TKT-${year()}-000001`);
    const other = await submit({}, w.otherTenant, w.otherCompany);
    expect(other.ticketNo, 'numbering is per tenant').toBe(`TKT-${year()}-000001`);

    expect(await visible(w.writer, 'support_ticket')).toEqual([ticket.id]);
    expect(await visible(w.deskOne, 'support_ticket')).toEqual([ticket.id]);
    expect(await visible(w.deskTwo, 'support_ticket'), 'another company\'s desk').toEqual([]);
    expect(await visible(w.bystander, 'support_ticket'), 'a colleague').toEqual([]);
    expect(await visible(w.otherTenant, 'support_ticket'), 'another tenant').toEqual([other.id]);
    const [file] = await owner.db.execute<{ id: string }>(sql`select id from support_ticket_attachment where ticket_id = ${ticket.id}::uuid`);
    expect(file, 'the staged file moved onto the ticket').toBeTruthy();
    expect(await visible(w.writer, 'support_ticket_attachment')).toEqual([file.id]);
    expect(await visible(w.deskOne, 'support_ticket_attachment')).toEqual([file.id]);
    for (const outsider of [w.deskTwo, w.bystander, w.otherTenant]) expect(await visible(outsider, 'support_ticket_attachment', sql`ticket_id = ${ticket.id}::uuid`)).toEqual([]);
    expect((await owner.db.execute(sql`select 1 from support_ticket_upload`)).length, 'nothing left staged').toBe(0);

    // A desk that claims a company it does not administer still gets only what the read rules give it.
    const spoofed = await listDeskSupportTickets(w.deskTwo, [w.a1, w.a2], { filters: {}, page: page() });
    expect(spoofed.rows).toEqual([]);
    expect(await readSupportTicket(w.deskTwo, ticket.id, { view: 'desk', deskCompanyIds: [w.a1, w.a2] })).toBeNull();
    const desk = await listDeskSupportTickets(w.deskOne, [w.a1], { filters: {}, page: page() });
    expect(desk.rows.map((r) => [r.id, r.ticketNo, r.status])).toEqual([[ticket.id, ticket.ticketNo, 'new']]);
    expect(desk.newCount).toEqual({ count: 1, capped: false });
    expect(desk.waitingCount).toEqual({ count: 1, capped: false });

    // The notice intent is written with the ticket and never carries its content.
    const events = await owner.db.execute<{ event_type: string; payload: unknown }>(sql`select event_type, payload from domain_event
      where tenant_id = ${b.tenantId}::uuid and aggregate_id = ${ticket.id}::uuid order by sequence`);
    expect(events.map((e) => e.event_type)).toEqual(['support-ticket.submitted']);
    expect(JSON.stringify(events[0].payload)).not.toContain('Fictional:');
    expect(events[0].payload).toMatchObject({ companyId: w.a1, ticketNo: ticket.ticketNo, files: 1 });
  });

  it('internal notes, their files and desk-only history are never readable by the writer', async () => {
    const ticket = await submit();
    const noteFile = await stage(w.deskOne, 'internal-findings.pdf', PDF);
    await postSupportTicketDeskMessage(w.deskOne, [w.a1], { ticketId: ticket.id, kind: 'internal_note', body: 'Fictional note: payroll cut-off issue.', uploadIds: [noteFile] });
    const replyFile = await stage(w.deskOne, 'how-to.png', PNG);
    await postSupportTicketDeskMessage(w.deskOne, [w.a1], { ticketId: ticket.id, kind: 'reply', body: 'Fictional reply: please try again.', uploadIds: [replyFile] });

    const messages = await owner.db.execute<{ id: string; kind: string }>(sql`select id, kind from support_ticket_message where ticket_id = ${ticket.id}::uuid`);
    const note = messages.find((m) => m.kind === 'internal_note')!, reply = messages.find((m) => m.kind === 'reply')!;
    expect(note && reply).toBeTruthy();
    const files = await owner.db.execute<{ id: string; message_kind: string }>(sql`select id, message_kind from support_ticket_attachment where ticket_id = ${ticket.id}::uuid`);
    const noteAttachment = files.find((f) => f.message_kind === 'internal_note')!.id, replyAttachment = files.find((f) => f.message_kind === 'reply')!.id;

    // Plain SQL in the writer's session, even naming the note's id.
    expect(await visible(w.writer, 'support_ticket_message')).toEqual([reply.id]);
    expect(await visible(w.writer, 'support_ticket_message', sql`id = ${note.id}::uuid`)).toEqual([]);
    expect(await visible(w.writer, 'support_ticket_attachment')).toEqual([replyAttachment]);
    const writerHistory = await withTenant(w.writer, (tx) => tx.execute<{ kind: string }>(sql`select kind from support_ticket_event order by created_at, id`));
    expect(writerHistory.map((e) => e.kind)).toEqual(['submitted', 'replied']);
    expect([...(await visible(w.deskOne, 'support_ticket_message'))].sort()).toEqual([note.id, reply.id].sort());

    // The commands the pages call.
    const asWriter = await readSupportTicket(w.writer, ticket.id, { view: 'writer' });
    expect(asWriter!.messages.map((m) => m.kind)).toEqual(['reply']);
    expect(asWriter!.attachments.map((a) => a.id)).toEqual([replyAttachment]);
    expect(asWriter!.events.every((e) => e.visibility === 'all')).toBe(true);
    const asDesk = await readSupportTicket(w.deskOne, ticket.id, { view: 'desk', deskCompanyIds: [w.a1] });
    expect(asDesk!.messages.map((m) => m.kind).sort()).toEqual(['internal_note', 'reply']);
    expect(await downloadSupportTicketAttachment(w.writer, noteAttachment)).toBeNull();

    // The download link: the writer gets the reply's file as a download, never the note's; outsiders get 404.
    const ok = await download(w.writer, replyAttachment);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-disposition')).toBe(`attachment; filename="how-to.png"; filename*=UTF-8''how-to.png`);
    expect(ok.headers.get('content-type')).toBe('image/png');
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
    expect(ok.headers.get('cache-control')).toBe('private, no-store');
    expect(ok.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(PNG);
    for (const [label, ctx, id] of [['writer, note file', w.writer, noteAttachment], ['other company desk', w.deskTwo, replyAttachment],
      ['colleague', w.bystander, replyAttachment], ['other tenant', w.otherTenant, replyAttachment]] as const) {
      expect((await download(ctx, id)).status, label).toBe(404);
    }
    expect((await download(w.deskOne, noteAttachment)).status, 'the desk downloads the note file').toBe(200);
    const audits = await owner.db.execute<{ payload: { attachmentId: string; messageKind: string } }>(sql`select payload from domain_event
      where tenant_id = ${b.tenantId}::uuid and event_type = 'support-ticket.attachment-downloaded' order by sequence`);
    expect(audits.map((a) => [a.payload.attachmentId, a.payload.messageKind])).toEqual([[replyAttachment, 'reply'], [noteAttachment, 'internal_note']]);
  });

  it('a draft is private to its writer, has no Ticket ID, and only its writer deletes it', async () => {
    const draft = await saveSupportTicketDraft(w.writer, ticketInput(w.a1));
    expect(await ownerRow(draft.id)).toMatchObject({ status: 'draft', ticket_no: null });
    expect(await visible(w.writer, 'support_ticket')).toEqual([draft.id]);
    for (const other of [w.deskOne, w.bystander, w.deskTwo]) expect(await visible(other, 'support_ticket')).toEqual([]);
    expect(await readSupportTicket(w.deskOne, draft.id, { view: 'desk', deskCompanyIds: [w.a1] })).toBeNull();
    expect((await listDeskSupportTickets(w.deskOne, [w.a1], { filters: {}, page: page() })).rows).toEqual([]);
    expect((await listMySupportTickets(w.writer, { filters: {}, page: page() })).rows.map((r) => [r.id, r.status, r.ticketNo])).toEqual([[draft.id, 'draft', null]]);
    const deleted = await withTenant(w.deskOne, (tx) => tx.execute(sql`delete from support_ticket where id = ${draft.id}::uuid returning id`));
    expect(deleted.length, 'the desk cannot delete a draft').toBe(0);
    expect(await refusal(deleteSupportTicketDraft(w.bystander, draft.id))).toBe('notFound');

    // Submitting the draft gives it the next number; a submitted ticket is never deleted.
    const submitted = await submitSupportTicket(w.writer, { ...ticketInput(w.a1), draftId: draft.id });
    expect(submitted).toEqual({ id: draft.id, ticketNo: `TKT-${year()}-000001` });
    expect(await refusal(deleteSupportTicketDraft(w.writer, draft.id))).toBe('notFound');
    const second = await saveSupportTicketDraft(w.writer, ticketInput(w.a1, { subject: 'Fictional second draft' }));
    await deleteSupportTicketDraft(w.writer, second.id);
    expect(await ownerRow(second.id)).toBeUndefined();
  });

  it('a writer files only under a company they work at, and names only an employee of that company they can see', async () => {
    expect(await refusal(submit({}, w.writer, w.a2)), 'a company the writer has no tie to').toBe('company');
    expect(await refusal(submit({ affectedEmployeeCode: 'FS-005' })), 'an employee of another company').toBe('employee');
    const own = await submit({ affectedEmployeeCode: 'FW-001' });
    const [row] = await owner.db.execute<{ affected_employment_id: string; reporter_employment_id: string }>(sql`select affected_employment_id, reporter_employment_id from support_ticket where id = ${own.id}::uuid`);
    expect(row).toEqual({ affected_employment_id: w.employments.writer, reporter_employment_id: w.employments.writer });
    // The first company's desk cannot point a ticket at an employee of a company it does not administer.
    expect(await dbError(withTenant(w.deskOne, (tx) => tx.execute(sql`insert into support_ticket (tenant_id, company_id, reporter_user_id, affected_employment_id,
      category, module_code, subject, description, status) values (${b.tenantId}::uuid, ${w.a1}::uuid, ${w.deskOne.userId}::uuid,
      ${w.employments.secondStaff}::uuid, 'other', 'other', 'Fictional', 'Fictional', 'new')`)))).toMatch(/^42501 .*row-level security/);
  });
});

describe('Support Tickets: the record', () => {
  it('Ticket IDs are race-free: concurrent submits get distinct, consecutive numbers', async () => {
    const tickets = await Promise.all(Array.from({ length: 8 }, (_, i) => submit({ subject: `Fictional concurrent ${i}` })));
    expect(tickets.map((t) => t.ticketNo).sort()).toEqual(Array.from({ length: 8 }, (_, i) => `TKT-${year()}-${String(i + 1).padStart(6, '0')}`));
    const [counter] = await owner.db.execute<{ last_no: string }>(sql`select last_no from support_ticket_counter where tenant_id = ${b.tenantId}::uuid`);
    expect(Number(counter.last_no)).toBe(8);
  });

  it('walks all nine statuses; the writer confirms (Yes closes, No reopens with the same Ticket ID); the desk closes and reopens', async () => {
    const ticket = await submit();
    const seen = new Set<string>(['new']);
    const step = async (work: Promise<unknown>, expected: string) => {
      await work;
      const row = await ownerRow(ticket.id);
      expect(row.status).toBe(expected);
      expect(row.ticket_no, 'the Ticket ID never changes').toBe(ticket.ticketNo);
      seen.add(expected);
      return row;
    };
    await step(updateSupportTicketAsDesk(w.deskOne, [w.a1], { ticketId: ticket.id, assigneeUserId: w.deskOne.userId! }), 'assigned');
    await step(updateSupportTicketAsDesk(w.deskOne, [w.a1], { ticketId: ticket.id, status: 'in_progress' }), 'in_progress');
    await step(updateSupportTicketAsDesk(w.deskOne, [w.a1], { ticketId: ticket.id, status: 'pending_development', priority: 'high' }), 'pending_development');
    await step(postSupportTicketDeskMessage(w.deskOne, [w.a1], { ticketId: ticket.id, kind: 'reply', body: 'Fictional: which dates?', requestInfo: true }), 'pending_user');
    await step(replyToSupportTicket(w.writer, { ticketId: ticket.id, body: 'Fictional: 2 and 3 March.' }), 'open');
    await step(resolveSupportTicket(w.deskOne, [w.a1], { ticketId: ticket.id, resolutionSummary: 'Fictional: balance recalculated.', rootCause: 'Fictional cause' }), 'resolved');
    expect((await step(confirmSupportTicketResolution(w.writer, { ticketId: ticket.id, resolved: false, comment: 'Fictional: still wrong.' }), 'reopened')).reopen_count).toBe(1);
    await step(resolveSupportTicket(w.deskOne, [w.a1], { ticketId: ticket.id, resolutionSummary: 'Fictional: corrected again.' }), 'resolved');
    expect((await step(confirmSupportTicketResolution(w.writer, { ticketId: ticket.id, resolved: true }), 'closed')).close_reason).toBe('confirmed');
    expect((await step(closeOrReopenSupportTicket(w.deskOne, [w.a1], { ticketId: ticket.id, to: 'reopened' }), 'reopened')).reopen_count).toBe(2);
    await step(resolveSupportTicket(w.deskOne, [w.a1], { ticketId: ticket.id, resolutionSummary: 'Fictional: third fix.' }), 'resolved');
    expect((await step(closeOrReopenSupportTicket(w.deskOne, [w.a1], { ticketId: ticket.id, to: 'closed' }), 'closed')).close_reason).toBe('desk');
    expect([...seen].sort()).toEqual(['assigned', 'closed', 'in_progress', 'new', 'open', 'pending_development', 'pending_user', 'reopened', 'resolved']);

    // Moves outside the machine are refused, by the command and by the database guard (even for the owner).
    expect(await refusal(updateSupportTicketAsDesk(w.deskOne, [w.a1], { ticketId: ticket.id, status: 'open' }))).toBe('status');
    expect(await refusal(confirmSupportTicketResolution(w.writer, { ticketId: ticket.id, resolved: true }))).toBe('status');
    expect(await refusal(replyToSupportTicket(w.writer, { ticketId: ticket.id, body: 'Fictional late reply' }))).toBe('status');
    expect(await dbError(owner.db.execute(sql`update support_ticket set status = 'open' where id = ${ticket.id}::uuid`))).toMatch(/cannot move from closed to open/);
    expect(await dbError(owner.db.execute(sql`update support_ticket set status = 'draft' where id = ${ticket.id}::uuid`))).toMatch(/cannot move from closed to draft/);
    // The writer has no desk move: an update of their own New ticket's status touches no row.
    const second = await submit({ subject: 'Fictional second' });
    const moved = await withTenant(w.writer, (tx) => tx.execute(sql`update support_ticket set status = 'resolved', resolution_summary = 'x' where id = ${second.id}::uuid returning id`));
    expect(moved.length).toBe(0);
    expect((await ownerRow(second.id)).status).toBe('new');

    const history = await owner.db.execute<{ kind: string; visibility: string }>(sql`select kind, visibility from support_ticket_event where ticket_id = ${ticket.id}::uuid order by created_at, id`);
    expect(history.map((e) => e.kind)).toEqual(['submitted', 'assigned', 'status_changed', 'status_changed', 'priority_changed', 'status_changed',
      'replied', 'status_changed', 'replied', 'status_changed', 'resolved', 'reopened', 'resolved', 'confirmed', 'reopened', 'resolved', 'closed']);
    expect(history.every((e) => e.visibility === 'all')).toBe(true);
    const intents = await owner.db.execute<{ event_type: string }>(sql`select event_type from domain_event where aggregate_id = ${ticket.id}::uuid order by sequence`);
    expect(intents.map((e) => e.event_type)).toEqual(['support-ticket.submitted', 'support-ticket.updated', 'support-ticket.updated', 'support-ticket.updated',
      'support-ticket.info-requested', 'support-ticket.writer-replied', 'support-ticket.resolved', 'support-ticket.reopened', 'support-ticket.resolved',
      'support-ticket.confirmed', 'support-ticket.desk-reopened', 'support-ticket.resolved', 'support-ticket.closed']);
  });

  it('the original subject and description never change, whoever asks', async () => {
    const ticket = await submit();
    expect(await dbError(withTenant(w.deskOne, (tx) => tx.execute(sql`update support_ticket set subject = 'Fictional rewrite' where id = ${ticket.id}::uuid`))))
      .toMatch(/^42501 A submitted support ticket keeps its original content/);
    expect(await dbError(owner.db.execute(sql`update support_ticket set description = 'Fictional rewrite' where id = ${ticket.id}::uuid`)))
      .toMatch(/^42501 A submitted support ticket keeps its original content/);
    const writerUpdate = await withTenant(w.writer, (tx) => tx.execute(sql`update support_ticket set subject = 'Fictional rewrite' where id = ${ticket.id}::uuid returning id`));
    expect(writerUpdate.length).toBe(0);
    expect(await ownerRow(ticket.id)).toMatchObject({ subject: SUBJECT, description: DESCRIPTION });
  });

  it('messages, files and history are append-only for the application role', async () => {
    const upload = await stage(w.writer, 'evidence.pdf', PDF);
    const ticket = await submit({ uploadIds: [upload] });
    await postSupportTicketDeskMessage(w.deskOne, [w.a1], { ticketId: ticket.id, kind: 'internal_note', body: 'Fictional note' });
    for (const ctx of [w.deskOne, w.writer]) {
      for (const statement of [
        sql`update support_ticket_message set body = 'Fictional rewrite'`, sql`delete from support_ticket_message`,
        sql`update support_ticket_attachment set file_name = 'renamed.pdf'`, sql`delete from support_ticket_attachment`,
        sql`update support_ticket_event set kind = 'closed'`, sql`delete from support_ticket_event`,
        sql`select 1 from support_ticket_counter`,
      ]) expect(await dbError(withTenant(ctx, (tx) => tx.execute(statement)))).toMatch(/^42501 permission denied for table support_ticket_/);
    }
    const deleted = await withTenant(w.writer, (tx) => tx.execute(sql`delete from support_ticket where id = ${ticket.id}::uuid returning id`));
    expect(deleted.length, 'a submitted ticket is not deleted').toBe(0);
    const [counts] = await owner.db.execute<{ m: number; a: number; e: number }>(sql`select
      (select count(*)::int from support_ticket_message) as m, (select count(*)::int from support_ticket_attachment) as a,
      (select count(*)::int from support_ticket_event) as e`);
    expect(counts).toEqual({ m: 1, a: 1, e: 2 });
  });

  it('auto-close: Resolved for 7 days closes in the nightly sweep and the writer is told; a newer one stays; unsent files clear', async () => {
    const old = await submit({ subject: 'Fictional old' }), recent = await submit({ subject: 'Fictional recent' });
    for (const t of [old, recent]) await resolveSupportTicket(w.deskOne, [w.a1], { ticketId: t.id, resolutionSummary: 'Fictional fix' });
    await owner.db.execute(sql`update support_ticket set resolved_at = now() - interval '8 days' where id = ${old.id}::uuid`);
    await owner.db.execute(sql`update support_ticket set resolved_at = now() - interval '6 days' where id = ${recent.id}::uuid`);
    const stale = await stage(w.writer, 'never-sent.png', PNG), kept = await stage(w.writer, 'today.png', PNG);
    await owner.db.execute(sql`update support_ticket_upload set created_at = now() - interval '2 days' where id = ${stale}::uuid`);

    const maintenance: SessionContext = { tenantId: b.tenantId, roles: ['hr_admin'], entitlements: harnessSnapshot(b.tenantId) };
    expect(await sweepSupportTickets(maintenance, owner.withTenant)).toEqual({ autoClosed: 1, uploadsCleared: 1 });
    expect(await ownerRow(old.id)).toMatchObject({ status: 'closed', close_reason: 'auto', ticket_no: old.ticketNo });
    expect((await ownerRow(recent.id)).status).toBe('resolved');
    const [history] = await owner.db.execute<{ kind: string; visibility: string; actor_user_id: string | null; from_status: string; to_status: string }>(sql`select kind, visibility,
      actor_user_id, from_status, to_status from support_ticket_event where ticket_id = ${old.id}::uuid and kind = 'auto_closed'`);
    expect(history).toEqual({ kind: 'auto_closed', visibility: 'all', actor_user_id: null, from_status: 'resolved', to_status: 'closed' });
    const [intent] = await owner.db.execute<{ payload: unknown; subject_employment_id: string }>(sql`select payload, subject_employment_id from domain_event
      where aggregate_id = ${old.id}::uuid and event_type = 'support-ticket.closed'`);
    expect(intent).toEqual({ payload: { companyId: w.a1, ticketNo: old.ticketNo, reason: 'auto' }, subject_employment_id: w.employments.writer });
    expect((await owner.db.execute<{ id: string }>(sql`select id from support_ticket_upload order by id`)).map((r) => r.id)).toEqual([kept]);
    expect(await sweepSupportTickets(maintenance, owner.withTenant), 'nothing left to do').toEqual({ autoClosed: 0, uploadsCleared: 0 });
  });

  it('files are admitted by content: wrong type, renamed type, oversize, empty, too many and forged rows are refused', async () => {
    const mz = Uint8Array.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    expect(await refusal(stageSupportTicketUpload(w.writer, { name: 'invoice.png', bytes: mz }))).toBe('fileType');
    expect(await refusal(stageSupportTicketUpload(w.writer, { name: 'report.pdf', bytes: PNG })), 'the name must match the content').toBe('fileType');
    expect(await refusal(stageSupportTicketUpload(w.writer, { name: 'big.pdf', bytes: new Uint8Array(10 * 1024 * 1024 + 1).fill(0x25) }))).toBe('fileTooLarge');
    expect(await refusal(stageSupportTicketUpload(w.writer, { name: 'empty.csv', bytes: new Uint8Array(0) }))).toBe('fileEmpty');
    const six = [];
    for (let i = 0; i < 6; i++) six.push(await stage(w.writer, `screen-${i}.png`, PNG));
    expect(await refusal(submit({ uploadIds: six }))).toBe('tooManyFiles');
    expect((await owner.db.execute(sql`select 1 from support_ticket`)).length, 'nothing was submitted').toBe(0);

    const ticket = await submit({ uploadIds: six.slice(0, 5) });
    const bare = await submit();
    // The database checks the signature and the count again, for any writer.
    const forged = (ticketId: string, contentType: string, content: Uint8Array, messageId: string | null = null, kind = 'submission') => owner.db.execute(sql`insert into support_ticket_attachment
      (tenant_id, ticket_id, company_id, reporter_user_id, message_id, message_kind, file_name, content_type, size_bytes, content, sha256, uploaded_by)
      values (${b.tenantId}::uuid, ${ticketId}::uuid, ${w.a1}::uuid, ${w.writer.userId}::uuid, ${messageId}::uuid, ${kind}, 'forged.bin', ${contentType},
        ${content.length}, ${Buffer.from(content)}, ${'0'.repeat(64)}, ${w.writer.userId}::uuid)`);
    expect(await dbError(forged(bare.id, 'image/png', PDF)), 'a PDF that claims to be a PNG').toMatch(/^23514 .*support_ticket_attachment_signature/);
    expect(await dbError(forged(ticket.id, 'application/pdf', PDF)), 'a sixth file on the submission').toMatch(/^23514 A support ticket message carries at most five files/);
    expect((await owner.db.execute(sql`select 1 from support_ticket_attachment where ticket_id = ${ticket.id}::uuid`)).length).toBe(5);
    expect((await owner.db.execute(sql`select 1 from support_ticket_attachment where ticket_id = ${bare.id}::uuid`)).length).toBe(0);
  });
});

describe('Support Tickets: switches and links', () => {
  it('module off: every command, read and download is refused', async () => {
    const upload = await stage(w.writer, 'screen.png', PNG);
    const ticket = await submit({ uploadIds: [upload] });
    const [file] = await owner.db.execute<{ id: string }>(sql`select id from support_ticket_attachment where ticket_id = ${ticket.id}::uuid`);
    await setModule(b.tenantId, MODULE, 'disabled');
    const writer = fresh(w.writer), desk = fresh(w.deskOne);
    const refused = [
      submitSupportTicket(writer, ticketInput(w.a1)), saveSupportTicketDraft(writer, ticketInput(w.a1)),
      listMySupportTickets(writer, { filters: {}, page: page() }), readSupportTicket(writer, ticket.id, { view: 'writer' }),
      replyToSupportTicket(writer, { ticketId: ticket.id, body: 'Fictional' }), stageSupportTicketUpload(writer, { name: 'x.png', bytes: PNG }),
      downloadSupportTicketAttachment(writer, file.id), listDeskSupportTickets(desk, [w.a1], { filters: {}, page: page() }),
      postSupportTicketDeskMessage(desk, [w.a1], { ticketId: ticket.id, kind: 'reply', body: 'Fictional' }),
      resolveSupportTicket(desk, [w.a1], { ticketId: ticket.id, resolutionSummary: 'Fictional' }),
    ];
    for (const work of refused) await expect(work).rejects.toBeInstanceOf(ModuleNotEnabledError);
    expect((await download(writer, file.id)).status).toBe(404);
    expect((await ownerRow(ticket.id)).status, 'nothing changed').toBe('new');
  });

  it('Copy to Feedback: Enhancement Requests only, once, and only while the Feedback menu is on; the writer never sees it', async () => {
    const enhancement = await submit({ category: 'enhancement', subject: 'Fictional: export leave to Excel' });
    const question = await submit({ category: 'how_to' });
    // The Feedback menu ships on (catalogue default); the operator switch turns it off for this customer.
    await setSetting(b.tenantId, 'feedback.menu_enabled', false);
    expect(await refusal(copySupportTicketToFeedback(fresh(w.deskOne), [w.a1], enhancement.id))).toBe('feedbackClosed');
    await setSetting(b.tenantId, 'feedback.menu_enabled', true);
    const desk = fresh(w.deskOne);
    expect(await refusal(copySupportTicketToFeedback(desk, [w.a1], question.id))).toBe('notEnhancement');
    expect(await refusal(copySupportTicketToFeedback(fresh(w.deskTwo), [w.a2], enhancement.id))).toBe('notFound');
    const { feedbackId } = await copySupportTicketToFeedback(desk, [w.a1], enhancement.id);
    const [feedback] = await owner.db.execute<{ category: string; title: string; description: string }>(sql`select category, title, description from feedback_request where id = ${feedbackId}::uuid`);
    expect(feedback).toEqual({ category: 'enhancement', title: `${enhancement.ticketNo}: Fictional: export leave to Excel`, description: DESCRIPTION });
    expect(await refusal(copySupportTicketToFeedback(desk, [w.a1], enhancement.id))).toBe('alreadyCopied');
    const writerHistory = await readSupportTicket(w.writer, enhancement.id, { view: 'writer' });
    expect(writerHistory!.events.map((e) => e.kind)).toEqual(['submitted']);
    expect(writerHistory!.feedbackRequestId, 'the link is on the ticket').toBe(feedbackId);
  });

  it('notices: the desk of the ticket\'s company hears of a new ticket, the writer of the reply; message keys and the Ticket ID only', async () => {
    await setModule(b.tenantId, 'notifications', 'active');
    const projector = adminCtx(b);
    const ticket = await submit();
    await dispatchNotifications(projector);
    const notices = async (kind: string) => owner.db.execute<{ recipient_employment_id: string; title: string; body: string; link_path: string }>(sql`select
      recipient_employment_id, title, body, link_path from notification where tenant_id = ${b.tenantId}::uuid and kind = ${kind} order by recipient_employment_id`);
    expect(await notices('support.desk-new')).toEqual([{ recipient_employment_id: w.employments.deskOne, title: 'supportTickets.notifications.deskNew.title',
      body: ticket.ticketNo, link_path: `/support/desk/${ticket.id}` }]);
    await postSupportTicketDeskMessage(w.deskOne, [w.a1], { ticketId: ticket.id, kind: 'internal_note', body: 'Fictional note' });
    await postSupportTicketDeskMessage(w.deskOne, [w.a1], { ticketId: ticket.id, kind: 'reply', body: 'Fictional reply' });
    await dispatchNotifications(projector);
    expect(await notices('support.ticket-replied')).toEqual([{ recipient_employment_id: w.employments.writer, title: 'supportTickets.notifications.replied.title',
      body: ticket.ticketNo, link_path: `/support/tickets/${ticket.id}` }]);
    const all = await owner.db.execute<{ body: string; title: string }>(sql`select title, body from notification where tenant_id = ${b.tenantId}::uuid and kind like 'support.%'`);
    expect(all.length).toBe(2);
    for (const n of all) expect(`${n.title} ${n.body}`).not.toMatch(/Fictional/);
  });
});
