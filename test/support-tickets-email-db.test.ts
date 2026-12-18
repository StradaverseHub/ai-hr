/**
 * Board f092b402 — Support ticket notices by email (migration 10160), against the real database.
 *
 * Owner 18 Dec 2026: opt-in like every other email type. The customer's "Support tickets" switch is off until a group
 * administrator turns it on, and each person opts in through the existing verified-identity consent flow.
 * The email goes only to the person who raised the ticket, for the Support Desk's reply, request for information,
 * resolution, closure and reopening; internal notes and the desk's own notices never email. The email text carries
 * only the Ticket ID (app.private_workflow_mail), never the subject, description, messages or files.
 * Expected values come from the fixture, never from the code under test. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { hireEmployee } from '../core/org';
import { todayInKualaLumpur } from '../lib/hr-date';
import { dispatchNotifications } from '../core/notifications';
import { saveNotificationEmailPolicy, saveNotificationEmailPreferences } from '../core/notification-email';
import {
  closeOrReopenSupportTicket, postSupportTicketDeskMessage, replyToSupportTicket, resolveSupportTicket, submitSupportTicket,
  type SupportTicketInput,
} from '../packs/support-tickets/service';

const raw = postgres(process.env.TEST_MIGRATION_DATABASE_URL!, { max: 2 });
const issuer = 'https://hr.test/identity/realms/ai-hr';
const SUBJECT = 'Fictional: my leave balance looks wrong';
const DESCRIPTION = 'Fictional: two days applied, three days taken.';
const REPLY = 'Fictional reply: please try again tomorrow.';
const NOTE = 'Fictional internal note: payroll cut-off issue.';
const WRITER_KINDS = ['support.ticket-replied', 'support.ticket-info-requested', 'support.ticket-resolved', 'support.ticket-closed', 'support.ticket-reopened'];

let b: Base;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb(); b = await seedBase();
  await setModule(b.tenantId, 'notifications', 'active');
  await setModule(b.tenantId, 'support_tickets', 'active');
});
afterAll(async () => { await raw.end(); await closeAll(); });

async function employee(name: string, email: string) {
  const e = await hireEmployee(adminCtx(b), { person: { fullName: name, primaryEmail: email }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: todayInKualaLumpur() });
  const userId = await createAppUser(b.tenantId, e.personId, 'employee'), subject = randomUUID();
  await owner.db.insert(schema.appExternalIdentity).values({ issuer, subject, appUserId: userId });
  const ctx: SessionContext = { tenantId: b.tenantId, userId, personId: e.personId, roles: ['employee'], grants: [{ role: 'employee', companyId: null }], entitlements: harnessSnapshot(b.tenantId) };
  return { ...e, ctx, identity: { issuer, subject, email, emailVerified: true } };
}
/** The seeded group administrator as a real principal: it answers every company's tickets and runs the projection. */
const desk = (): SessionContext => ({ ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: null }] });
const input = (): SupportTicketInput => ({ companyId: b.companyId, category: 'leave', priority: 'normal', moduleCode: 'leave', page: 'Leave › Apply', subject: SUBJECT, description: DESCRIPTION });

/** Every writer notice the desk can cause, plus an internal note and the writer's own reply. */
async function fullTicketLife(writer: SessionContext) {
  const ticket = await submitSupportTicket(writer, input());
  await postSupportTicketDeskMessage(desk(), null, { ticketId: ticket.id, kind: 'reply', body: REPLY });
  await postSupportTicketDeskMessage(desk(), null, { ticketId: ticket.id, kind: 'internal_note', body: NOTE });
  await postSupportTicketDeskMessage(desk(), null, { ticketId: ticket.id, kind: 'reply', body: REPLY, requestInfo: true });
  await replyToSupportTicket(writer, { ticketId: ticket.id, body: 'Fictional writer answer.' });
  await resolveSupportTicket(desk(), null, { ticketId: ticket.id, resolutionSummary: 'Fictional: balance corrected.' });
  await closeOrReopenSupportTicket(desk(), null, { ticketId: ticket.id, to: 'closed' });
  await closeOrReopenSupportTicket(desk(), null, { ticketId: ticket.id, to: 'reopened' });
  await dispatchNotifications(adminCtx(b));
  return ticket;
}
const deliveries = () => owner.db.select().from(schema.notificationDelivery)
  .where(and(eq(schema.notificationDelivery.tenantId, b.tenantId), eq(schema.notificationDelivery.channel, 'email'))).orderBy(schema.notificationDelivery.kind);
async function lease(id: string) {
  const token = randomUUID();
  await owner.db.update(schema.notificationDelivery).set({ leaseToken: token, leaseUntil: new Date(Date.now() + 30_000) }).where(eq(schema.notificationDelivery.id, id));
  return token;
}
async function privateMail(id: string): Promise<{ required: boolean; message: { subject: string; body: string } | null }> {
  const token = await lease(id);
  const [row] = await raw`select app.private_workflow_mail(${id}::uuid,${token}::uuid,${issuer},true) as content`;
  return row.content as { required: boolean; message: { subject: string; body: string } | null };
}

describe('Support ticket emails (f092b402, 10160): opt-in, Ticket ID only, the writer only', () => {
  it('sends nothing while the customer has not switched Support tickets on, even with the writer\'s consent recorded elsewhere; the bell is unchanged', async () => {
    const writer = await employee('Fictional Mail Writer', 'mail.writer@example.test');
    await saveNotificationEmailPolicy(adminCtx(b), ['leave']);
    await saveNotificationEmailPreferences(writer.ctx, writer.employmentId, ['leave'], 'en', writer.identity);
    const ticket = await fullTicketLife(writer.ctx);
    expect(await deliveries()).toEqual([]);
    const bell = await owner.db.select({ kind: schema.notification.kind, body: schema.notification.body, employmentId: schema.notification.recipientEmploymentId })
      .from(schema.notification).where(eq(schema.notification.tenantId, b.tenantId));
    const writerBell = bell.filter((n) => n.employmentId === writer.employmentId);
    expect(writerBell.map((n) => n.kind).sort()).toEqual([...WRITER_KINDS].sort());
    expect(new Set(writerBell.map((n) => n.body))).toEqual(new Set([ticket.ticketNo]));
  });

  it('sends nothing when the customer switched it on but the writer has not opted in', async () => {
    const writer = await employee('Fictional Mail Writer', 'mail.writer@example.test');
    await saveNotificationEmailPolicy(adminCtx(b), ['support_tickets']);
    await fullTicketLife(writer.ctx);
    expect(await deliveries()).toEqual([]);
  });

  it('with the switch on and the writer opted in: one email per desk notice, to the writer only, carrying only the Ticket ID', async () => {
    const writer = await employee('Fictional Mail Writer', 'mail.writer@example.test');
    const bystander = await employee('Fictional Mail Bystander', 'mail.bystander@example.test');
    await saveNotificationEmailPolicy(adminCtx(b), ['support_tickets']);
    await saveNotificationEmailPreferences(writer.ctx, writer.employmentId, ['support_tickets'], 'ms', writer.identity);
    await saveNotificationEmailPreferences(bystander.ctx, bystander.employmentId, ['support_tickets'], 'en', bystander.identity);
    const ticket = await fullTicketLife(writer.ctx);
    const jobs = await deliveries();
    // Five desk notices: reply, request for information, resolution, closure, reopening. No internal note, no desk notice.
    expect(jobs.map((d) => d.kind).sort()).toEqual([...WRITER_KINDS].sort());
    expect(new Set(jobs.map((d) => d.recipientUserId))).toEqual(new Set([writer.ctx.userId]));
    expect(new Set(jobs.map((d) => d.category))).toEqual(new Set(['support_tickets']));
    for (const job of jobs) {
      const mail = await privateMail(job.id);
      expect(mail.required).toBe(true);
      expect(mail.message).toEqual({
        subject: `Tiket sokongan ${ticket.ticketNo}`,
        body: `Terdapat kemas kini pada tiket sokongan anda ${ticket.ticketNo}. Buka tiket dalam AIHR untuk melihatnya.`,
      });
      const text = JSON.stringify(mail.message);
      for (const secret of [SUBJECT, DESCRIPTION, REPLY, NOTE, 'Fictional']) expect(text).not.toContain(secret);
    }
  });

  it('the Ticket ID message is the writer\'s only: a delivery re-pointed at another person gets no message', async () => {
    const writer = await employee('Fictional Mail Writer', 'mail.writer@example.test');
    const other = await employee('Fictional Mail Other', 'mail.other@example.test');
    await saveNotificationEmailPolicy(adminCtx(b), ['support_tickets']);
    await saveNotificationEmailPreferences(writer.ctx, writer.employmentId, ['support_tickets'], 'en', writer.identity);
    await saveNotificationEmailPreferences(other.ctx, other.employmentId, ['support_tickets'], 'en', other.identity);
    const ticket = await submitSupportTicket(writer.ctx, input());
    await postSupportTicketDeskMessage(desk(), null, { ticketId: ticket.id, kind: 'reply', body: REPLY });
    await dispatchNotifications(adminCtx(b));
    const [job] = await deliveries();
    expect(job?.recipientUserId).toBe(writer.ctx.userId);
    expect(await privateMail(job.id)).toEqual({ required: true, message: {
      subject: `Support ticket ${ticket.ticketNo}`,
      body: `There is an update on your support ticket ${ticket.ticketNo}. Open the ticket in AIHR to see it.`,
    } });
    // The same event's notice delivered to someone else (forged here as the owner) is never given the Ticket ID text.
    const [note] = await owner.db.execute<{ id: string }>(sql`insert into notification(tenant_id, recipient_employment_id, kind, severity, title, body, link_path, source_event_id)
      select tenant_id, ${other.employmentId}::uuid, kind, severity, title, body, link_path, source_event_id from notification where id = ${job.notificationId}::uuid returning id`);
    const [forged] = await owner.db.execute<{ id: string }>(sql`insert into notification_delivery(tenant_id, notification_id, channel, recipient_user_id, source_event_id, kind, category)
      values (${b.tenantId}::uuid, ${note.id}::uuid, 'email', ${other.ctx.userId}::uuid, ${job.sourceEventId}::uuid, ${job.kind}, 'support_tickets') returning id`);
    expect(await privateMail(forged.id)).toEqual({ required: true, message: null });
  });

  it('a customer can store the new category, and the database still refuses unknown categories', async () => {
    await saveNotificationEmailPolicy(adminCtx(b), ['support_tickets', 'leave']);
    const rows = await withTenant(adminCtx(b), (tx) => tx.select().from(schema.notificationEmailPolicy).where(eq(schema.notificationEmailPolicy.tenantId, b.tenantId)));
    expect(rows.filter((r) => r.enabled).map((r) => r.category).sort()).toEqual(['leave', 'support_tickets']);
    const refused = await owner.db.execute(sql`insert into notification_email_policy(tenant_id, category, enabled) values (${b.tenantId}::uuid, 'support_ticket', false)`).then(() => 'ran', (e: unknown) => (((e as { cause?: unknown }).cause ?? e) as { code?: string }).code);
    expect(refused).toBe('23514');
  });
});
