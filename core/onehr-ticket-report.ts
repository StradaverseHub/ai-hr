import 'server-only';
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { toOpenXmlReport } from '../lib/report-xlsx';
import { onehrTicketState, onehrTicketsOfGroup, type OnehrTicketData } from '../lib/support-tickets/onehr-overview';

/** The one read behind OneHR's ticket overview and its Excel file (app.onehr_ticket_report, 20005). The database refuses
 *  anyone without the ticket desk and hands back only the tickets that person may see. */
async function reportTx(tx: Tx): Promise<OnehrTicketData> {
  const [row] = await tx.execute<{ value: OnehrTicketData }>(sql`select app.onehr_ticket_report() as value`);
  return row.value;
}

export async function readOnehrTicketReport(ctx: SessionContext): Promise<OnehrTicketData> {
  return withTenant(ctx, reportTx, { readOnlySnapshot: true });
}

const myt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' });
const STATUS = { open: 'Open', progress: 'In progress', closed: 'Closed' } as const;
const COLUMNS = ['Ref', 'Type', 'Status', 'Raised (MYT)', 'From', 'Employee ID', 'Business group', "What it's about", 'Where',
  'What you did', 'The reply', 'Closed by', 'Closed (MYT)', 'Hours to close'];

/** Every ticket the person may see, newest first, with a picked business group keeping its own. Each download is audited. */
export async function exportOnehrTickets(ctx: SessionContext, group: string) {
  const rows = await withTenant(ctx, async (tx) => {
    const picked = onehrTicketsOfGroup(await reportTx(tx), group);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'support-ticket', aggregateId: ctx.tenantId, eventType: 'support-ticket.onehr-exported',
      actor: actorOf(ctx), payload: { rows: picked.rows.length, businessGroup: picked.group || null },
    });
    return picked.rows;
  });
  return toOpenXmlReport({
    filename: 'onehr-tickets', title: 'Tickets', columns: COLUMNS,
    rows: rows.map((t) => [
      t.ticket_no ?? '', 'Get Help', STATUS[onehrTicketState(t.status)], myt.format(new Date(t.raised_at)), t.writer ?? '',
      t.employee_code ?? '', t.group_name ?? '', t.subject, '', t.onehr_done ?? '', t.resolution_summary ?? '',
      t.status === 'closed' ? t.closer ?? '' : '', t.closed_at ? myt.format(new Date(t.closed_at)) : '',
      t.closed_at ? Math.round((new Date(t.closed_at).getTime() - new Date(t.raised_at).getTime()) / 360_000) / 10 : '',
    ]),
  });
}
