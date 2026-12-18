/**
 * Support Tickets nightly maintenance (board 773bab8f), run once per tenant with the module by the nightly pass
 * (scripts/review-sweep.ts) through the owner connection, so no new cron line or job kind is needed:
 *  - auto-close: a ticket Resolved for SUPPORT_TICKET_AUTO_CLOSE_DAYS (7) days without the writer's answer closes with
 *    reason `auto`. Each closed ticket gets a history row (no actor: the system) and a `support-ticket.closed` domain
 *    event, so the writer is told. Bounded batches; a larger backlog finishes on the next nights.
 *  - staged files: a person's uploads never sent with a ticket or reply are removed after a day.
 * Both counts are returned for the job-run record (job key review.sweep). Plain Node: drizzle and db/ only.
 */
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../db/client';
import { appendEvents } from '../../db/events';

type RunTransaction = <T>(ctx: SessionContext, work: (tx: Tx) => Promise<T>) => Promise<T>;
export type SupportTicketSweep = { autoClosed: number; uploadsCleared: number };

/** Mirrors lib/support-tickets/model.ts SUPPORT_TICKET_AUTO_CLOSE_DAYS (kept here so this file imports no app module). */
const AUTO_CLOSE_DAYS = 7;

export async function sweepSupportTickets(ctx: SessionContext, runTransaction: RunTransaction, limit = 500): Promise<SupportTicketSweep> {
  const total: SupportTicketSweep = { autoClosed: 0, uploadsCleared: 0 };
  for (let round = 0; round < 20; round++) {
    const closed = await runTransaction(ctx, async (tx) => {
      const rows = [...await tx.execute<{ id: string; company_id: string; ticket_no: string; reporter_employment_id: string | null }>(sql`
        with due as (
          select t.id from support_ticket t
          where t.tenant_id = ${ctx.tenantId}::uuid and t.status = 'resolved'
            and t.resolved_at < now() - make_interval(days => ${AUTO_CLOSE_DAYS})
          order by t.resolved_at, t.id limit ${limit} for update skip locked
        ), closed as (
          update support_ticket t set status = 'closed', closed_by = null, close_reason = 'auto'
          from due where t.id = due.id and t.status = 'resolved'
          returning t.id, t.tenant_id, t.company_id, t.reporter_user_id, t.reporter_employment_id, t.ticket_no
        ), history as (
          insert into support_ticket_event (tenant_id, ticket_id, company_id, reporter_user_id, kind, visibility, actor_user_id, from_status, to_status, detail)
          select c.tenant_id, c.id, c.company_id, c.reporter_user_id, 'auto_closed', 'all', null, 'resolved', 'closed',
            jsonb_build_object('days', ${AUTO_CLOSE_DAYS}::int) from closed c
        )
        select id, company_id, ticket_no, reporter_employment_id from closed`)];
      await appendEvents(tx, rows.map((r) => ({
        tenantId: ctx.tenantId, aggregateType: 'support-ticket', aggregateId: r.id, eventType: 'support-ticket.closed',
        actor: { type: 'system' as const }, subjectEmploymentId: r.reporter_employment_id,
        payload: { companyId: r.company_id, ticketNo: r.ticket_no, reason: 'auto' },
      })));
      return rows.length;
    });
    total.autoClosed += closed;
    if (closed < limit) break;
  }
  for (let round = 0; round < 20; round++) {
    const cleared = await runTransaction(ctx, async (tx) => (await tx.execute<{ id: string }>(sql`
      delete from support_ticket_upload u where u.id in (
        select x.id from support_ticket_upload x
        where x.tenant_id = ${ctx.tenantId}::uuid and x.ticket_id is null and x.created_at < now() - interval '1 day'
        order by x.created_at limit ${limit})
      returning u.id`)).length);
    total.uploadsCleared += cleared;
    if (cleared < limit) break;
  }
  return total;
}
