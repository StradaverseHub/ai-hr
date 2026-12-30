/**
 * Support Tickets (board 773bab8f, stage 1: the ticket loop). Implementation behind the pack facade
 * packs/support-tickets/service; see docs/adr/2026-12-17-support-tickets.md.
 *
 * Who is who (owner decision, 17 December 2026): a WRITER is any signed-in user raising a ticket; the DESK is each
 * customer's own people holding "Answer support tickets" (support.ticket.answer, board 132ddc4b, migration 10150) for
 * the ticket's company, by default its HR administrators and System administrators. There is no operator desk.
 *
 * Every command:
 *  - refuses unless the tenant has the Support Tickets module (assertModuleEnabled, fails closed);
 *  - runs in ONE transaction under the application role, so migration 10130's read rules decide every row: a writer
 *    sees their own tickets and drafts, replies, non-note files and the history marked 'all'; the desk sees the
 *    submitted tickets of the companies it administers, notes included;
 *  - writes its history row (support_ticket_event) and its domain event (the notification intent) in that same
 *    transaction.
 * The database guard (app.support_ticket_guard) allocates the Ticket ID, keeps the original content and enforces the
 * status machine for every writer; the checks here give the person a clear reason first.
 *
 * The desk's companies are the database's answer, app.support_desk_company_ids() (10150): the page reads them once
 * (supportDeskCompanyIds) and may narrow them to its company context; a command given no list (null) works over all of
 * them, and every desk command re-checks the ticket's company against that function in its own transaction. The read
 * rules decide again on every statement. Lists are keyset pages with capped counts and one company-array parameter
 * (ADR 0181).
 */
import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { uuidArrayParam } from '../db/sql-arrays';
import { actorDisplayNamesTx } from './actor-display-names';
import { chooseEmployeeCodePeriod, employmentPeriodEndSql, employmentPeriodOrderSql, periodFactsOf } from './employee-code-subject';
import { assertModuleEnabled, settingEnabled } from './entitlements';
import { submitFeedback } from './feedback';
import {
  ACTIVE_STATUSES, SUPPORT_TICKET_MAX_FILE_BYTES, SUPPORT_TICKET_MAX_FILES_PER_MESSAGE, SUPPORT_TICKET_MAX_STAGED_UPLOADS,
  SUPPORT_TICKET_PAGE_MAX, SUPPORT_TICKET_RESOLUTION_MAX, SUPPORT_TICKET_SUBJECT_MAX, SUPPORT_TICKET_TEAM_MAX,
  SUPPORT_TICKET_TEXT_MAX, WAITING_FOR_DESK_STATUSES, canMoveSupportTicket, isSupportTicketCategory, isSupportTicketModule,
  isSupportTicketPriority, isSupportTicketSort, isSupportTicketStatus, normaliseTicketNoSearch,
  type SupportTicketCategory, type SupportTicketEventKind, type SupportTicketMessageKind, type SupportTicketPriority,
  type SupportTicketSort, type SupportTicketStatus,
} from '../lib/support-tickets/model';
import { admitSupportTicketFile } from '../lib/support-tickets/files';
import { cappedTotal, keysetReadLimit, keysetSlice, listCountCap, type KeysetPageQuery, type ListTotal } from '../lib/pagination';

export const SUPPORT_TICKETS_MODULE = 'support_tickets';

export type SupportTicketErrorCode =
  | 'module' | 'signedIn' | 'notFound' | 'invalid' | 'subject' | 'description' | 'company' | 'employee' | 'status'
  | 'permission' | 'files' | 'fileType' | 'fileTooLarge' | 'fileEmpty' | 'fileName' | 'tooManyFiles' | 'tooManyStaged'
  | 'body' | 'resolution' | 'assignee' | 'feedbackClosed' | 'notEnhancement' | 'alreadyCopied' | 'done' | 'reply' | 'stale';

/** A refusal the person can act on. `code` is a stable message key (supportTickets.errors.<code>). */
export class SupportTicketError extends Error {
  constructor(readonly code: SupportTicketErrorCode) {
    super(`Support ticket refused: ${code}`);
    this.name = 'SupportTicketError';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const textArray = (values: readonly string[]) => sql`${'{' + values.join(',') + '}'}::text[]`;

function gate(ctx: SessionContext): string {
  assertModuleEnabled(ctx, SUPPORT_TICKETS_MODULE);
  if (!ctx.userId) throw new SupportTicketError('signedIn');
  return ctx.userId;
}

/** The desk's company scope a caller passes: a list (the page's company context, already within the person's desk
 *  companies) or null, every company the person answers for. Never a grant by itself: the database decides. */
export type SupportDeskScope = readonly string[] | null;

/** Session and input checks only. Whether this person answers tickets is the database's answer (10150); a role name in
 *  the session confers nothing. */
function deskGate(ctx: SessionContext, deskCompanyIds: SupportDeskScope): string {
  const me = gate(ctx);
  if (deskCompanyIds === null) return me;
  if (deskCompanyIds.length === 0) throw new SupportTicketError('permission');
  for (const id of deskCompanyIds) if (!isUuid(id)) throw new SupportTicketError('invalid');
  return me;
}

/** The companies this person answers support tickets for (board 132ddc4b): app.support_desk_company_ids(), under the
 *  same current-principal check as the read rules. One statement; [] for anyone without the permission. */
export async function supportDeskCompanyIds(ctx: SessionContext): Promise<string[]> {
  gate(ctx);
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.execute<{ ids: string[] | null }>(sql`select case when app.principal_snapshot_current()
      then app.support_desk_company_ids()::text[] else '{}'::text[] end as ids`);
    return (row?.ids ?? []).map((id) => String(id).toLowerCase());
  }, { readOnlySnapshot: true });
}

/** Whether OneHR's tickets are on this person's Support Desk (app.onehr_ticket_door, 19408): the admin role's ticket desk, or
 *  a ticket assigned to them. */
export async function onehrTicketDeskOpen(ctx: SessionContext): Promise<boolean> {
  gate(ctx);
  return withTenant(ctx, async (tx) => (await tx.execute<{ ok: boolean }>(sql`select app.onehr_ticket_door() as ok`))[0]?.ok === true,
    { readOnlySnapshot: true });
}

/** The admin role's own ticket desk (app.onehr_ticket_desk, 19400): the overview and its file, which an assignment never opens. */
export async function onehrTicketRoleDesk(ctx: SessionContext): Promise<boolean> {
  gate(ctx);
  return withTenant(ctx, async (tx) => (await tx.execute<{ ok: boolean }>(sql`select app.onehr_ticket_desk(false) as ok`))[0]?.ok === true,
    { readOnlySnapshot: true });
}

/** Postgres refusals from the read rules or the guard become the person's reason, never a raw database message. */
function translateDbError(error: unknown, fallback: SupportTicketErrorCode): never {
  if (error instanceof SupportTicketError) throw error;
  const code = (error as { code?: unknown; cause?: { code?: unknown } })?.code ?? (error as { cause?: { code?: unknown } })?.cause?.code;
  if (code === '42501' || code === '23514' || code === '23503') throw new SupportTicketError(fallback);
  throw error;
}

const trimText = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\r\n/g, '\n').trim();
  return t.length >= 1 && t.length <= max ? t : null;
};

// ── Input ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type SupportTicketInput = {
  companyId: string;
  category: string;
  priority: string;
  moduleCode: string;
  page?: string | null;
  subject: string;
  description: string;
  /** The affected employee's Employee ID in the ticket's company (optional). */
  affectedEmployeeCode?: string | null;
  /** Files staged through the upload route, at most five. */
  uploadIds?: readonly string[];
};

type CleanInput = {
  companyId: string; category: SupportTicketCategory; priority: SupportTicketPriority; moduleCode: string; page: string | null;
  subject: string; description: string; affectedEmployeeCode: string | null; uploadIds: string[];
};

function cleanInput(input: SupportTicketInput): CleanInput {
  if (!isUuid(input.companyId)) throw new SupportTicketError('company');
  if (!isSupportTicketCategory(input.category) || !isSupportTicketPriority(input.priority) || !isSupportTicketModule(input.moduleCode)) {
    throw new SupportTicketError('invalid');
  }
  const subject = trimText(input.subject, SUPPORT_TICKET_SUBJECT_MAX);
  if (!subject) throw new SupportTicketError('subject');
  const description = trimText(input.description, SUPPORT_TICKET_TEXT_MAX);
  if (!description) throw new SupportTicketError('description');
  const page = input.page == null || input.page.trim() === '' ? null : trimText(input.page, SUPPORT_TICKET_PAGE_MAX);
  if (input.page && input.page.trim() !== '' && !page) throw new SupportTicketError('invalid');
  const code = typeof input.affectedEmployeeCode === 'string' ? input.affectedEmployeeCode.trim() : '';
  if (code.length > 60) throw new SupportTicketError('employee');
  return {
    companyId: input.companyId.toLowerCase(), category: input.category, priority: input.priority, moduleCode: input.moduleCode, page,
    subject, description, affectedEmployeeCode: code || null, uploadIds: cleanUploadIds(input.uploadIds),
  };
}

function cleanUploadIds(ids: readonly string[] | undefined): string[] {
  const out = [...new Set((ids ?? []).map((id) => String(id).toLowerCase()))];
  if (out.some((id) => !isUuid(id))) throw new SupportTicketError('files');
  if (out.length > SUPPORT_TICKET_MAX_FILES_PER_MESSAGE) throw new SupportTicketError('tooManyFiles');
  return out;
}

/** The employment columns the shared Employee ID resolver needs, for the alias `e` below. */
const AFFECTED_PERIOD_SOURCE = {
  resignationDate: sql`e.resignation_date`, lastWorkingDate: sql`e.last_working_date`,
  terminatedOn: sql`e.terminated_on`, createdAt: sql`e.created_at`,
};

/** The affected employee, by Employee ID in the ticket's company, as far as the writer can already see (read rules).
 *  An Employee ID kept on Rehired names several periods of one person (board a1412a3d): the shared resolver picks the
 *  newest (the ticket carries no date); anything it cannot settle is refused, never guessed. */
async function affectedEmploymentTx(tx: Tx, companyId: string, code: string | null): Promise<string | null> {
  if (!code) return null;
  const rows = await tx.execute<{ id: string; personId: string | null; periodEnd: string | null; periodOrder: string | null }>(sql`select
      e.id, e.person_id as "personId", ${employmentPeriodEndSql(AFFECTED_PERIOD_SOURCE)} as "periodEnd",
      ${employmentPeriodOrderSql(AFFECTED_PERIOD_SOURCE)} as "periodOrder"
    from employment e
    where e.company_id = ${companyId}::uuid and e.employee_code = ${code} order by e.id limit 50`);
  const meant = chooseEmployeeCodePeriod(rows, null, periodFactsOf);
  if (meant === undefined || meant === 'ambiguous') throw new SupportTicketError('employee');
  return meant.id;
}

/** The writer's employment for notices: one in the ticket's company, else any current one, else none. */
function reporterEmploymentSql(ctx: SessionContext, companyId: string): SQL {
  if (!ctx.personId || !isUuid(ctx.personId)) return sql`null::uuid`;
  return sql`(select e.id from employment e where e.person_id = ${ctx.personId}::uuid and e.terminated_on is null
    order by (e.company_id = ${companyId}::uuid) desc, e.hired_on, e.id limit 1)`;
}

type TicketHead = {
  id: string; ticket_no: string | null; status: SupportTicketStatus; company_id: string; reporter_user_id: string;
  reporter_employment_id: string | null; category: SupportTicketCategory; feedback_request_id: string | null;
  /** Read only for a desk command: whether this person answers tickets of the ticket's company (10150), or for an OneHR ticket
   *  may act on it (19400). */
  desk?: boolean;
  onehr?: boolean;
  updated_at?: string;
};

/** The ticket's identity and status, read after taking the ticket's transaction lock, so two saves on one ticket queue
 *  instead of racing. (Not SELECT ... FOR UPDATE: that also asks the UPDATE read rules, which a writer's New ticket does
 *  not pass.) */
async function ticketHeadTx(tx: Tx, ticketId: string, withDesk = false): Promise<TicketHead | null> {
  if (!isUuid(ticketId)) return null;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'support-ticket:' + ticketId.toLowerCase()}, 0))`);
  const desk = withDesk
    ? sql`, t.onehr, ${iso(sql`t.updated_at`)} as updated_at, case when t.onehr then t.id = any(app.onehr_ticket_ids(true))
        else app.principal_snapshot_current() and t.company_id = any(app.support_desk_company_ids()) end as desk`
    : sql``;
  const [row] = await tx.execute<TicketHead>(sql`select t.id, t.ticket_no, t.status, t.company_id, t.reporter_user_id,
    t.reporter_employment_id, t.category, t.feedback_request_id${desk} from support_ticket t where t.id = ${ticketId}::uuid`);
  return row ?? null;
}

/** An UPDATE the read rules must let through: no row back means the database refused this person. */
async function guardedWriteTx(tx: Tx, statement: SQL): Promise<void> {
  const rows = await tx.execute<{ id: string }>(sql`${statement} returning id`);
  if (rows.length !== 1) throw new SupportTicketError('permission');
}

/** A timestamp as an ISO-8601 UTC string (the driver hands timestamps back as text in the session's format). */
const iso = (column: SQL) => sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

async function historyTx(tx: Tx, ctx: SessionContext, head: TicketHead, kind: SupportTicketEventKind, visibility: 'all' | 'desk',
  change: { from?: SupportTicketStatus; to?: SupportTicketStatus; detail?: Record<string, string | number | boolean | null> } = {}) {
  await tx.execute(sql`insert into support_ticket_event (tenant_id, ticket_id, company_id, reporter_user_id, kind, visibility,
    actor_user_id, from_status, to_status, detail)
    values (${ctx.tenantId}::uuid, ${head.id}::uuid, ${head.company_id}::uuid, ${head.reporter_user_id}::uuid, ${kind}, ${visibility},
    ${ctx.userId ?? null}::uuid, ${change.from ?? null}, ${change.to ?? null}, ${JSON.stringify(change.detail ?? {})}::jsonb)`);
}

/** The domain event: the notification intent and the audit row. Never carries the subject, description or a message. */
async function domainEventTx(tx: Tx, ctx: SessionContext, head: TicketHead, eventType: string, extra: Record<string, unknown> = {}) {
  await appendEvent(tx, {
    tenantId: ctx.tenantId, aggregateType: 'support-ticket', aggregateId: head.id, eventType, actor: actorOf(ctx),
    subjectEmploymentId: head.reporter_employment_id,
    payload: { companyId: head.company_id, ticketNo: head.ticket_no, ...extra },
  });
}

/** Move staged files onto a ticket message in one statement (bytes stay in the database), then drop the staging rows. */
async function attachUploadsTx(tx: Tx, me: string, head: TicketHead, uploadIds: readonly string[],
  message: { id: string | null; kind: 'submission' | SupportTicketMessageKind }) {
  if (uploadIds.length === 0) return 0;
  const ids = uuidArrayParam(uploadIds);
  const moved = await tx.execute<{ id: string }>(sql`insert into support_ticket_attachment (tenant_id, ticket_id, company_id,
      reporter_user_id, message_id, message_kind, file_name, content_type, size_bytes, content, sha256, uploaded_by)
    select u.tenant_id, ${head.id}::uuid, ${head.company_id}::uuid, ${head.reporter_user_id}::uuid, ${message.id}::uuid,
      ${message.kind}, u.file_name, u.content_type, u.size_bytes, u.content, u.sha256, ${me}::uuid
    from support_ticket_upload u
    where u.id = any(${ids}) and u.uploader_user_id = ${me}::uuid and (u.ticket_id is null or u.ticket_id = ${head.id}::uuid)
    order by u.created_at, u.id
    returning id`);
  if (moved.length !== uploadIds.length) throw new SupportTicketError('files');
  await tx.execute(sql`delete from support_ticket_upload u where u.id = any(${ids}) and u.uploader_user_id = ${me}::uuid`);
  return moved.length;
}

// ── Writer: drafts and submission ──────────────────────────────────────────────────────────────────────────────────

/** Save (or update) the writer's private draft. A draft has no Ticket ID and is seen by its writer only. */
export async function saveSupportTicketDraft(ctx: SessionContext, input: SupportTicketInput & { draftId?: string | null }): Promise<{ id: string }> {
  const me = gate(ctx);
  const clean = cleanInput(input);
  const draftId = input.draftId ? (isUuid(input.draftId) ? input.draftId.toLowerCase() : null) : undefined;
  if (draftId === null) throw new SupportTicketError('notFound');
  return withTenant(ctx, async (tx) => {
    try {
      const affected = await affectedEmploymentTx(tx, clean.companyId, clean.affectedEmployeeCode);
      const values = sql`company_id = ${clean.companyId}::uuid, category = ${clean.category}, priority = ${clean.priority},
        module_code = ${clean.moduleCode}, page = ${clean.page}, subject = ${clean.subject}, description = ${clean.description},
        affected_employment_id = ${affected}::uuid, reporter_employment_id = ${reporterEmploymentSql(ctx, clean.companyId)}`;
      const [row] = draftId
        ? await tx.execute<{ id: string }>(sql`update support_ticket set ${values}
            where id = ${draftId}::uuid and reporter_user_id = ${me}::uuid and status = 'draft' returning id`)
        : await tx.execute<{ id: string }>(sql`insert into support_ticket (tenant_id, company_id, reporter_user_id, reporter_employment_id,
              affected_employment_id, category, priority, module_code, page, subject, description, status)
            values (${ctx.tenantId}::uuid, ${clean.companyId}::uuid, ${me}::uuid, ${reporterEmploymentSql(ctx, clean.companyId)},
              ${affected}::uuid, ${clean.category}, ${clean.priority}, ${clean.moduleCode}, ${clean.page}, ${clean.subject},
              ${clean.description}, 'draft') returning id`);
      if (!row) throw new SupportTicketError('notFound');
      if (clean.uploadIds.length) {
        const linked = await tx.execute<{ id: string }>(sql`update support_ticket_upload set ticket_id = ${row.id}::uuid
          where id = any(${uuidArrayParam(clean.uploadIds)}) and uploader_user_id = ${me}::uuid
            and (ticket_id is null or ticket_id = ${row.id}::uuid) returning id`);
        if (linked.length !== clean.uploadIds.length) throw new SupportTicketError('files');
      }
      const [{ n }] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from support_ticket_upload where ticket_id = ${row.id}::uuid`);
      if (n > SUPPORT_TICKET_MAX_FILES_PER_MESSAGE) throw new SupportTicketError('tooManyFiles');
      return { id: row.id };
    } catch (error) { translateDbError(error, 'company'); }
  });
}

/** Submit a new ticket (or a saved draft): the Ticket ID is allocated in this transaction; the files move with it. */
export async function submitSupportTicket(ctx: SessionContext, input: SupportTicketInput & { draftId?: string | null; /** Sent from OneHR's Help (19400); never a draft. */ onehr?: boolean }): Promise<{ id: string; ticketNo: string }> {
  const me = gate(ctx);
  const clean = cleanInput(input);
  const draftId = input.draftId ? (isUuid(input.draftId) ? input.draftId.toLowerCase() : null) : undefined;
  if (draftId === null) throw new SupportTicketError('notFound');
  if (draftId && input.onehr) throw new SupportTicketError('invalid');
  return withTenant(ctx, async (tx) => {
    try {
      const affected = await affectedEmploymentTx(tx, clean.companyId, clean.affectedEmployeeCode);
      const reporterEmployment = reporterEmploymentSql(ctx, clean.companyId);
      const [row] = draftId
        ? await tx.execute<TicketHead>(sql`update support_ticket set company_id = ${clean.companyId}::uuid, category = ${clean.category},
              priority = ${clean.priority}, module_code = ${clean.moduleCode}, page = ${clean.page}, subject = ${clean.subject},
              description = ${clean.description}, affected_employment_id = ${affected}::uuid, reporter_employment_id = ${reporterEmployment},
              status = 'new'
            where id = ${draftId}::uuid and reporter_user_id = ${me}::uuid and status = 'draft'
            returning id, ticket_no, status, company_id, reporter_user_id, reporter_employment_id, category, feedback_request_id`)
        : await tx.execute<TicketHead>(sql`insert into support_ticket (tenant_id, company_id, reporter_user_id, reporter_employment_id,
              affected_employment_id, category, priority, module_code, page, subject, description, status, onehr)
            values (${ctx.tenantId}::uuid, ${clean.companyId}::uuid, ${me}::uuid, ${reporterEmployment}, ${affected}::uuid,
              ${clean.category}, ${clean.priority}, ${clean.moduleCode}, ${clean.page}, ${clean.subject}, ${clean.description}, 'new', ${input.onehr === true})
            returning id, ticket_no, status, company_id, reporter_user_id, reporter_employment_id, category, feedback_request_id`);
      if (!row || !row.ticket_no) throw new SupportTicketError('notFound');
      // A draft's linked files are part of what the writer is sending only when still listed on the form.
      const files = await attachUploadsTx(tx, me, row, clean.uploadIds, { id: null, kind: 'submission' });
      if (draftId) await tx.execute(sql`delete from support_ticket_upload where ticket_id = ${row.id}::uuid and uploader_user_id = ${me}::uuid`);
      await historyTx(tx, ctx, row, 'submitted', 'all', { from: draftId ? 'draft' : undefined, to: 'new', detail: { files } });
      await domainEventTx(tx, ctx, row, 'support-ticket.submitted', { files });
      return { id: row.id, ticketNo: row.ticket_no };
    } catch (error) { translateDbError(error, 'company'); }
  });
}

/** Delete the writer's own draft (and its staged files). A submitted ticket is never deleted. */
export async function deleteSupportTicketDraft(ctx: SessionContext, draftId: string): Promise<void> {
  const me = gate(ctx);
  if (!isUuid(draftId)) throw new SupportTicketError('notFound');
  await withTenant(ctx, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`delete from support_ticket
      where id = ${draftId}::uuid and reporter_user_id = ${me}::uuid and status = 'draft' returning id`);
    if (rows.length !== 1) throw new SupportTicketError('notFound');
  });
}

// ── Writer: the conversation ───────────────────────────────────────────────────────────────────────────────────────

/** The writer answers. A ticket waiting on the writer (Pending User Response) goes back to Open. */
export async function replyToSupportTicket(ctx: SessionContext, input: { ticketId: string; body: string; uploadIds?: readonly string[] }): Promise<void> {
  const me = gate(ctx);
  const body = trimText(input.body, SUPPORT_TICKET_TEXT_MAX);
  if (!body) throw new SupportTicketError('body');
  const uploadIds = cleanUploadIds(input.uploadIds);
  await withTenant(ctx, async (tx) => {
    try {
      const head = await ticketHeadTx(tx, input.ticketId);
      if (!head || head.reporter_user_id !== me || head.status === 'draft') throw new SupportTicketError('notFound');
      if (!(ACTIVE_STATUSES as readonly string[]).includes(head.status)) throw new SupportTicketError('status');
      const [message] = await tx.execute<{ id: string }>(sql`insert into support_ticket_message (tenant_id, ticket_id, company_id,
        reporter_user_id, kind, author_user_id, body) values (${ctx.tenantId}::uuid, ${head.id}::uuid, ${head.company_id}::uuid,
        ${head.reporter_user_id}::uuid, 'reply', ${me}::uuid, ${body}) returning id`);
      const files = await attachUploadsTx(tx, me, head, uploadIds, { id: message.id, kind: 'reply' });
      await historyTx(tx, ctx, head, 'replied', 'all', { detail: { files } });
      if (head.status === 'pending_user') {
        await guardedWriteTx(tx, sql`update support_ticket set status = 'open' where id = ${head.id}::uuid and status = 'pending_user'`);
        await historyTx(tx, ctx, head, 'status_changed', 'all', { from: 'pending_user', to: 'open' });
      }
      await domainEventTx(tx, ctx, head, 'support-ticket.writer-replied', { files });
    } catch (error) { translateDbError(error, 'status'); }
  });
}

/** The writer answers "Has your issue been resolved?": Yes closes the ticket; No reopens it under the same Ticket ID. */
export async function confirmSupportTicketResolution(ctx: SessionContext, input: { ticketId: string; resolved: boolean; comment?: string | null }): Promise<void> {
  const me = gate(ctx);
  const comment = input.comment == null || input.comment.trim() === '' ? null : trimText(input.comment, SUPPORT_TICKET_TEXT_MAX);
  if (input.comment && input.comment.trim() !== '' && !comment) throw new SupportTicketError('body');
  await withTenant(ctx, async (tx) => {
    try {
      const head = await ticketHeadTx(tx, input.ticketId);
      if (!head || head.reporter_user_id !== me || head.status === 'draft') throw new SupportTicketError('notFound');
      if (head.status !== 'resolved') throw new SupportTicketError('status');
      if (comment) {
        await tx.execute(sql`insert into support_ticket_message (tenant_id, ticket_id, company_id, reporter_user_id, kind, author_user_id, body)
          values (${ctx.tenantId}::uuid, ${head.id}::uuid, ${head.company_id}::uuid, ${head.reporter_user_id}::uuid, 'reply', ${me}::uuid, ${comment})`);
      }
      if (input.resolved) {
        await guardedWriteTx(tx, sql`update support_ticket set status = 'closed', closed_by = ${me}::uuid, close_reason = 'confirmed'
          where id = ${head.id}::uuid and status = 'resolved'`);
        await historyTx(tx, ctx, head, 'confirmed', 'all', { from: 'resolved', to: 'closed' });
        await domainEventTx(tx, ctx, head, 'support-ticket.confirmed');
      } else {
        await guardedWriteTx(tx, sql`update support_ticket set status = 'reopened' where id = ${head.id}::uuid and status = 'resolved'`);
        await historyTx(tx, ctx, head, 'reopened', 'all', { from: 'resolved', to: 'reopened', detail: { comment: comment !== null } });
        await domainEventTx(tx, ctx, head, 'support-ticket.reopened');
      }
    } catch (error) { translateDbError(error, 'status'); }
  });
}

// ── Desk ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The ticket for a desk command: submitted, of a company this person answers for (the database's answer, in this
 *  transaction) and, when the page passed its company context, inside it. Anything else is "not found". */
async function deskHeadTx(tx: Tx, ticketId: string, deskCompanyIds: SupportDeskScope): Promise<TicketHead> {
  const head = await ticketHeadTx(tx, ticketId, true);
  if (!head || head.status === 'draft' || head.desk !== true || (!head.onehr && deskCompanyIds !== null && !deskCompanyIds.includes(head.company_id))) {
    throw new SupportTicketError('notFound');
  }
  return head;
}

/** The people a ticket may be assigned to: those who answer tickets of its company (app.support_ticket_answerer_ids,
 *  10150: the "Answer support tickets" permission for that company). Bounded. */
export async function supportTicketAssigneeChoicesTx(tx: Tx, ticketId: string): Promise<{ userId: string; name: string }[]> {
  // 0bf0b3f9 D3 option A: the answerers are named through app.actor_display_names, once for the statement over the answerer
  // set (bounded to the function's 2,000-id page), so a company-scoped administrator still sees an answerer whose person row
  // lies outside their companies. Same rows and order (name, then id) as before.
  return [...await tx.execute<{ userId: string; name: string }>(sql`with a as (select a.user_id from app.support_ticket_answerer_ids(${ticketId}::uuid) a(user_id))
    select u.id as "userId", coalesce(n.full_name, '') as name
    from a join app_user u on u.id = a.user_id
    left join app.actor_display_names((select array_agg(distinct x.user_id) from (select a2.user_id from a a2 limit 2000) x)) n on n.id = u.id
    order by 2, 1 limit 200`)];
}

export type DeskUpdateInput = {
  ticketId: string;
  priority?: string | null;
  /** '' keeps the assignee; 'none' clears it; otherwise a user id. */
  assigneeUserId?: string | null;
  assignedTeam?: string | null;
  status?: string | null;
};

/** Assign, set priority, team and status in one save. Each change writes its own history row. */
export async function updateSupportTicketAsDesk(ctx: SessionContext, deskCompanyIds: SupportDeskScope, input: DeskUpdateInput): Promise<void> {
  deskGate(ctx, deskCompanyIds);
  const priority = input.priority ? (isSupportTicketPriority(input.priority) ? input.priority : null) : undefined;
  if (priority === null) throw new SupportTicketError('invalid');
  const status = input.status ? (isSupportTicketStatus(input.status) ? input.status : null) : undefined;
  if (status === null) throw new SupportTicketError('invalid');
  const assignee = input.assigneeUserId === 'none' ? 'none' : input.assigneeUserId ? (isUuid(input.assigneeUserId) ? input.assigneeUserId.toLowerCase() : null) : undefined;
  if (assignee === null) throw new SupportTicketError('assignee');
  const team = input.assignedTeam == null ? undefined : input.assignedTeam.trim() === '' ? 'none' : trimText(input.assignedTeam, SUPPORT_TICKET_TEAM_MAX);
  if (team === null) throw new SupportTicketError('invalid');
  await withTenant(ctx, async (tx) => {
    try {
      const head = await deskHeadTx(tx, input.ticketId, deskCompanyIds);
      const [current] = await tx.execute<{ priority: SupportTicketPriority; assignee_user_id: string | null; assigned_team: string | null }>(
        sql`select priority, assignee_user_id, assigned_team from support_ticket where id = ${head.id}::uuid`);
      if (assignee && assignee !== 'none') {
        const choices = await supportTicketAssigneeChoicesTx(tx, head.id);
        if (!choices.some((c) => c.userId === assignee)) throw new SupportTicketError('assignee');
      }
      const nextAssignee = assignee === undefined ? current.assignee_user_id : assignee === 'none' ? null : assignee;
      const nextTeam = team === undefined ? current.assigned_team : team === 'none' ? null : team;
      const nextPriority = priority ?? current.priority;
      // Assigning a New, Open or Reopened ticket marks it Assigned unless another status was chosen.
      let nextStatus: SupportTicketStatus = status ?? head.status;
      if (!status && nextAssignee && nextAssignee !== current.assignee_user_id && ['new', 'open', 'reopened'].includes(head.status)) nextStatus = 'assigned';
      // Resolve, close and reopen have their own steps (a resolution summary; the writer's confirmation).
      if (nextStatus !== head.status && (['resolved', 'closed', 'reopened', 'new', 'draft'].includes(nextStatus) || !canMoveSupportTicket('desk', head.status, nextStatus))) {
        throw new SupportTicketError('status');
      }
      if (nextStatus === 'assigned' && !nextAssignee) throw new SupportTicketError('assignee');
      const changed = nextAssignee !== current.assignee_user_id || nextTeam !== current.assigned_team || nextPriority !== current.priority || nextStatus !== head.status;
      if (!changed) return;
      await guardedWriteTx(tx, sql`update support_ticket set priority = ${nextPriority}, assignee_user_id = ${nextAssignee}::uuid,
        assigned_team = ${nextTeam}, status = ${nextStatus} where id = ${head.id}::uuid`);
      if (nextAssignee !== current.assignee_user_id || nextTeam !== current.assigned_team) {
        await historyTx(tx, ctx, head, 'assigned', 'all', { detail: { assignee: nextAssignee, team: nextTeam } });
      }
      if (nextPriority !== current.priority) await historyTx(tx, ctx, head, 'priority_changed', 'all', { detail: { from: current.priority, to: nextPriority } });
      if (nextStatus !== head.status) await historyTx(tx, ctx, head, 'status_changed', 'all', { from: head.status, to: nextStatus });
      await domainEventTx(tx, ctx, head, 'support-ticket.updated', { status: nextStatus, priority: nextPriority });
      if (nextStatus === 'pending_user' && head.status !== 'pending_user') await domainEventTx(tx, ctx, head, 'support-ticket.info-requested');
    } catch (error) { translateDbError(error, 'status'); }
  });
}

/** The desk answers the writer (optionally asking for more information) or writes an internal note. */
export async function postSupportTicketDeskMessage(ctx: SessionContext, deskCompanyIds: SupportDeskScope,
  input: { ticketId: string; kind: SupportTicketMessageKind; body: string; requestInfo?: boolean; uploadIds?: readonly string[] }): Promise<void> {
  const me = deskGate(ctx, deskCompanyIds);
  if (input.kind !== 'reply' && input.kind !== 'internal_note') throw new SupportTicketError('invalid');
  const body = trimText(input.body, SUPPORT_TICKET_TEXT_MAX);
  if (!body) throw new SupportTicketError('body');
  const uploadIds = cleanUploadIds(input.uploadIds);
  await withTenant(ctx, async (tx) => {
    try {
      const head = await deskHeadTx(tx, input.ticketId, deskCompanyIds);
      if (input.kind === 'reply' && head.status === 'closed') throw new SupportTicketError('status');
      const [message] = await tx.execute<{ id: string }>(sql`insert into support_ticket_message (tenant_id, ticket_id, company_id,
        reporter_user_id, kind, author_user_id, body) values (${ctx.tenantId}::uuid, ${head.id}::uuid, ${head.company_id}::uuid,
        ${head.reporter_user_id}::uuid, ${input.kind}, ${me}::uuid, ${body}) returning id`);
      const files = await attachUploadsTx(tx, me, head, uploadIds, { id: message.id, kind: input.kind });
      if (input.kind === 'internal_note') {
        await historyTx(tx, ctx, head, 'note_added', 'desk', { detail: { files } });
        return;
      }
      await historyTx(tx, ctx, head, 'replied', 'all', { detail: { files } });
      const ask = input.requestInfo === true && (ACTIVE_STATUSES as readonly string[]).includes(head.status) && head.status !== 'pending_user';
      if (ask) {
        await guardedWriteTx(tx, sql`update support_ticket set status = 'pending_user' where id = ${head.id}::uuid`);
        await historyTx(tx, ctx, head, 'status_changed', 'all', { from: head.status, to: 'pending_user' });
        await domainEventTx(tx, ctx, head, 'support-ticket.info-requested', { files });
      } else {
        await domainEventTx(tx, ctx, head, 'support-ticket.replied', { files });
      }
    } catch (error) { translateDbError(error, 'status'); }
  });
}

/** Resolve: a resolution summary is required; root cause and corrective action are optional. The writer then confirms. */
export async function resolveSupportTicket(ctx: SessionContext, deskCompanyIds: SupportDeskScope,
  input: { ticketId: string; resolutionSummary: string; rootCause?: string | null; correctiveAction?: string | null }): Promise<void> {
  const me = deskGate(ctx, deskCompanyIds);
  const summary = trimText(input.resolutionSummary, SUPPORT_TICKET_RESOLUTION_MAX);
  if (!summary) throw new SupportTicketError('resolution');
  const optional = (v: string | null | undefined) => {
    if (v == null || v.trim() === '') return null;
    const t = trimText(v, SUPPORT_TICKET_RESOLUTION_MAX);
    if (!t) throw new SupportTicketError('resolution');
    return t;
  };
  const rootCause = optional(input.rootCause), corrective = optional(input.correctiveAction);
  await withTenant(ctx, async (tx) => {
    try {
      const head = await deskHeadTx(tx, input.ticketId, deskCompanyIds);
      if (head.onehr || !canMoveSupportTicket('desk', head.status, 'resolved')) throw new SupportTicketError('status');
      await guardedWriteTx(tx, sql`update support_ticket set status = 'resolved', resolution_summary = ${summary}, root_cause = ${rootCause},
        corrective_action = ${corrective}, resolved_at = now(), resolved_by = ${me}::uuid where id = ${head.id}::uuid`);
      await historyTx(tx, ctx, head, 'resolved', 'all', { from: head.status, to: 'resolved' });
      await domainEventTx(tx, ctx, head, 'support-ticket.resolved');
    } catch (error) { translateDbError(error, 'status'); }
  });
}

/** Close a Resolved ticket without waiting for the writer, or reopen a Resolved or Closed ticket (same Ticket ID). */
export async function closeOrReopenSupportTicket(ctx: SessionContext, deskCompanyIds: SupportDeskScope,
  input: { ticketId: string; to: 'closed' | 'reopened' }): Promise<void> {
  const me = deskGate(ctx, deskCompanyIds);
  if (input.to !== 'closed' && input.to !== 'reopened') throw new SupportTicketError('invalid');
  await withTenant(ctx, async (tx) => {
    try {
      const head = await deskHeadTx(tx, input.ticketId, deskCompanyIds);
      if (head.onehr || !canMoveSupportTicket('desk', head.status, input.to)) throw new SupportTicketError('status');
      if (input.to === 'closed') {
        await guardedWriteTx(tx, sql`update support_ticket set status = 'closed', closed_by = ${me}::uuid, close_reason = 'desk' where id = ${head.id}::uuid`);
        await historyTx(tx, ctx, head, 'closed', 'all', { from: head.status, to: 'closed' });
        await domainEventTx(tx, ctx, head, 'support-ticket.closed', { reason: 'desk' });
      } else {
        await guardedWriteTx(tx, sql`update support_ticket set status = 'reopened' where id = ${head.id}::uuid`);
        await historyTx(tx, ctx, head, 'reopened', 'all', { from: head.status, to: 'reopened' });
        await domainEventTx(tx, ctx, head, 'support-ticket.desk-reopened');
      }
    } catch (error) { translateDbError(error, 'status'); }
  });
}

/** OneHR's limit on the reply and on what was done. */
export const ONEHR_TICKET_TEXT_MAX = 1000;

/** An OneHR ticket for a command on the version the person was reading. */
async function onehrHeadTx(tx: Tx, input: { ticketId: string; updatedAt: string }): Promise<TicketHead> {
  const head = await deskHeadTx(tx, input.ticketId, null);
  if (!head.onehr) throw new SupportTicketError('notFound');
  if (head.updated_at !== input.updatedAt) throw new SupportTicketError('stale');
  return head;
}

/** Close an OneHR ticket: what was done (optional, the desk's own), the reply to the writer, and the person signed in as who closed it.
 *  The database holds the reply and the closer (19401). It passes through Resolved inside this transaction and never rests there. */
export async function closeOnehrTicket(ctx: SessionContext, input: { ticketId: string; updatedAt: string; done: string; reply: string }): Promise<{ stillReadable: boolean }> {
  const me = gate(ctx);
  const done = trimText(input.done, ONEHR_TICKET_TEXT_MAX);
  if (!done && input.done.trim()) throw new SupportTicketError('done'); // over the limit is refused, never cut
  const reply = trimText(input.reply, ONEHR_TICKET_TEXT_MAX);
  if (!reply) throw new SupportTicketError('reply');
  return withTenant(ctx, async (tx) => {
    try {
      const head = await onehrHeadTx(tx, input);
      if (!canMoveSupportTicket('desk', head.status, 'resolved')) throw new SupportTicketError('status');
      await guardedWriteTx(tx, sql`update support_ticket set status = 'resolved', resolution_summary = ${reply}, onehr_done = ${done},
        resolved_at = now(), resolved_by = ${me}::uuid where id = ${head.id}::uuid`);
      await guardedWriteTx(tx, sql`update support_ticket set status = 'closed', closed_by = ${me}::uuid, close_reason = 'desk' where id = ${head.id}::uuid`);
      await historyTx(tx, ctx, head, 'closed', 'all', { from: head.status, to: 'closed' });
      await domainEventTx(tx, ctx, head, 'support-ticket.closed', { reason: 'desk' });
      // Someone who held it by assignment alone loses it on closing.
      const [kept] = await tx.execute<{ ok: boolean }>(sql`select ${head.id}::uuid = any(app.onehr_ticket_role_ids(false)) as ok`);
      return { stillReadable: kept?.ok === true };
    } catch (error) { translateDbError(error, 'status'); }
  });
}

export type OnehrTicketAssignee = { userId: string; name: string; refused: 'own' | 'manager' | 'hod' | null; current: boolean;
  admin: 'bg' | 'bu'; units: string | null };

/** Who an OneHR ticket may be given to (19408): the super administrator's list, empty for anyone else. */
async function onehrAssigneesTx(tx: Tx, ticketId: string): Promise<OnehrTicketAssignee[]> {
  return [...await tx.execute<OnehrTicketAssignee>(sql`select user_id as "userId", name, refused, current, admin, units
    from app.onehr_ticket_assignees(${ticketId}::uuid)`)];
}

/** Give an open OneHR ticket to a BG or BU admin of the writer's business group, or take it back: being assigned is the
 *  permission to work on that one ticket. The database holds who and to whom. */
export async function assignOnehrTicket(ctx: SessionContext, input: { ticketId: string; updatedAt: string; assigneeUserId: string }): Promise<void> {
  gate(ctx);
  await withTenant(ctx, async (tx) => {
    try {
      const head = await onehrHeadTx(tx, input);
      if (head.status === 'closed') throw new SupportTicketError('status');
      const choices = await onehrAssigneesTx(tx, head.id);
      const next = input.assigneeUserId === 'none' ? null : input.assigneeUserId;
      if (next !== null && !choices.some((c) => c.userId === next && !c.refused && !c.current)) throw new SupportTicketError('assignee');
      const [{ was }] = await tx.execute<{ was: string | null }>(sql`select assignee_user_id as was from support_ticket where id = ${head.id}::uuid`);
      const status = next && (head.status === 'new' || head.status === 'open') ? 'in_progress' : head.status;
      await guardedWriteTx(tx, sql`update support_ticket set assignee_user_id = ${next}::uuid, status = ${status} where id = ${head.id}::uuid`);
      await historyTx(tx, ctx, head, 'assigned', 'desk', { detail: { assignee: next } });
      if (status !== head.status) await historyTx(tx, ctx, head, 'status_changed', 'all', { from: head.status, to: status });
      await domainEventTx(tx, ctx, head, 'support-ticket.updated', { status, assigneeUserId: next });
      // As in OneHR: the admin given the ticket and the one it left are each told. The mail function words it (CSF: nobody).
      if (next !== was) {
        if (next) await domainEventTx(tx, ctx, head, 'support-ticket.onehr-assigned', { userId: next });
        if (was) await domainEventTx(tx, ctx, head, 'support-ticket.onehr-unassigned', { userId: was });
      }
    } catch (error) { translateDbError(error, 'status'); }
  });
}

/** Reopen a closed OneHR ticket. As in OneHR, the reply and who closed it are cleared, what was done stays, and nobody is told. */
export async function reopenOnehrTicket(ctx: SessionContext, input: { ticketId: string; updatedAt: string }): Promise<void> {
  gate(ctx);
  await withTenant(ctx, async (tx) => {
    try {
      const head = await onehrHeadTx(tx, input);
      if (head.status !== 'closed') throw new SupportTicketError('status');
      await guardedWriteTx(tx, sql`update support_ticket set status = 'reopened', resolution_summary = null, resolved_at = null, resolved_by = null
        where id = ${head.id}::uuid`);
      await historyTx(tx, ctx, head, 'reopened', 'all', { from: 'closed', to: 'reopened' });
      await domainEventTx(tx, ctx, head, 'support-ticket.updated', { status: 'reopened' });
    } catch (error) { translateDbError(error, 'status'); }
  });
}

/** Whether this customer's Feedback board is open (operator switch 0696, the same key app/feedback/board.ts reads).
 *  A service decision, so the loud form: an unreadable entitlement snapshot throws rather than answering "closed". */
export function supportTicketFeedbackOpen(ctx: SessionContext): boolean {
  return settingEnabled(ctx, 'feedback.menu_enabled');
}

/** Copy an Enhancement Request to the Feedback board (only while the Feedback menu is on). Once per ticket. */
export async function copySupportTicketToFeedback(ctx: SessionContext, deskCompanyIds: SupportDeskScope, ticketId: string): Promise<{ feedbackId: string }> {
  deskGate(ctx, deskCompanyIds);
  if (!supportTicketFeedbackOpen(ctx)) throw new SupportTicketError('feedbackClosed');
  return withTenant(ctx, async (tx) => {
    const head = await deskHeadTx(tx, ticketId, deskCompanyIds);
    if (head.onehr) throw new SupportTicketError('status');
    if (head.category !== 'enhancement') throw new SupportTicketError('notEnhancement');
    if (head.feedback_request_id) throw new SupportTicketError('alreadyCopied');
    const [ticket] = await tx.execute<{ subject: string; description: string }>(sql`select subject, description from support_ticket where id = ${head.id}::uuid`);
    const { id } = await submitFeedback(ctx, {
      reporterEmploymentId: null, category: 'enhancement',
      title: `${head.ticket_no}: ${ticket.subject}`.slice(0, 200),
      description: ticket.description,
    }, tx);
    await guardedWriteTx(tx, sql`update support_ticket set feedback_request_id = ${id}::uuid where id = ${head.id}::uuid and feedback_request_id is null`);
    await historyTx(tx, ctx, head, 'copied_to_feedback', 'desk', { detail: { feedbackId: id } });
    await domainEventTx(tx, ctx, head, 'support-ticket.copied-to-feedback', { feedbackId: id });
    return { feedbackId: id };
  });
}

// ── Files ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type StagedSupportTicketFile = { id: string; fileName: string; contentType: string; sizeBytes: number };

/** Stage one file (the upload route sends one file a request). Its content decides its type; see lib/support-tickets/files.ts. */
export async function stageSupportTicketUpload(ctx: SessionContext, file: { name: string; bytes: Uint8Array }): Promise<StagedSupportTicketFile> {
  const me = gate(ctx);
  const verdict = admitSupportTicketFile({ name: file.name, bytes: file.bytes, maxBytes: SUPPORT_TICKET_MAX_FILE_BYTES });
  if (!verdict.ok) {
    throw new SupportTicketError(verdict.reason === 'too_large' ? 'fileTooLarge' : verdict.reason === 'empty' ? 'fileEmpty' : verdict.reason === 'name' ? 'fileName' : 'fileType');
  }
  const content = Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength);
  const sha256 = createHash('sha256').update(content).digest('hex');
  return withTenant(ctx, async (tx) => {
    // One person's staging stays small: an advisory lock keeps two parallel uploads from both passing the count.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'support-ticket-upload:' + me}, 0))`);
    const [{ n }] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from support_ticket_upload
      where uploader_user_id = ${me}::uuid and ticket_id is null`);
    if (n >= SUPPORT_TICKET_MAX_STAGED_UPLOADS) throw new SupportTicketError('tooManyStaged');
    const [row] = await tx.execute<{ id: string }>(sql`insert into support_ticket_upload (tenant_id, uploader_user_id, file_name,
      content_type, size_bytes, content, sha256) values (${ctx.tenantId}::uuid, ${me}::uuid, ${verdict.fileName}, ${verdict.contentType},
      ${content.length}, ${content}, ${sha256}) returning id`);
    return { id: row.id, fileName: verdict.fileName, contentType: verdict.contentType, sizeBytes: content.length };
  });
}

/** Remove one of the person's own staged files (before it is sent). */
export async function removeSupportTicketUpload(ctx: SessionContext, uploadId: string): Promise<void> {
  const me = gate(ctx);
  if (!isUuid(uploadId)) throw new SupportTicketError('notFound');
  await withTenant(ctx, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`delete from support_ticket_upload where id = ${uploadId}::uuid and uploader_user_id = ${me}::uuid returning id`);
    if (rows.length !== 1) throw new SupportTicketError('notFound');
  });
}

export type SupportTicketDownload = { fileName: string; contentType: string; content: Buffer; sha256: string };

/** A file of a ticket, if the read rules let this person see it (internal-note files: desk only). Audited. */
export async function downloadSupportTicketAttachment(ctx: SessionContext, attachmentId: string): Promise<SupportTicketDownload | null> {
  gate(ctx);
  if (!isUuid(attachmentId)) return null;
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.execute<{ ticket_id: string; company_id: string; file_name: string; content_type: string; content: Buffer; sha256: string; message_kind: string }>(
      sql`select a.ticket_id, a.company_id, a.file_name, a.content_type, a.content, a.sha256, a.message_kind
        from support_ticket_attachment a where a.id = ${attachmentId}::uuid`);
    if (!row) return null;
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'support-ticket', aggregateId: row.ticket_id, eventType: 'support-ticket.attachment-downloaded',
      actor: actorOf(ctx), payload: { companyId: row.company_id, attachmentId, messageKind: row.message_kind, sha256: row.sha256 },
    });
    return { fileName: row.file_name, contentType: row.content_type, content: Buffer.from(row.content), sha256: row.sha256 };
  });
}

// ── Reads ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type SupportTicketListFilters = {
  ticketNo?: string; companyId?: string; category?: string; moduleCode?: string; priority?: string; status?: string;
  /** Desk only: 'me', 'none' or a user id. */
  assignee?: string;
  /** Desk only: OneHR's tickets ('onehr') or the others ('other'). */
  source?: string;
  /** Writer only: the Malaysian calendar date of submission (YYYY-MM-DD). */
  submittedOn?: string;
  sort?: string;
};

export type SupportTicketListRow = {
  id: string; ticketNo: string | null; subject: string; companyId: string; companyName: string; category: SupportTicketCategory;
  moduleCode: string; priority: SupportTicketPriority; status: SupportTicketStatus; assigneeName: string | null;
  submittedAt: string | null; updatedAt: string; createdAt: string;
};

export type SupportTicketListPage = {
  rows: SupportTicketListRow[]; total: ListTotal; hasPrev: boolean; hasNext: boolean; anchorFound: boolean; sort: SupportTicketSort;
};

type ListPage = Pick<KeysetPageQuery, 'limit' | 'after' | 'before' | 'last' | 'exactCount' | 'size'>;

const SORTS: Record<SupportTicketSort, { key: SQL; anchor: (id: string) => SQL; desc: SQL; asc: SQL }> = {
  updated: {
    key: sql`(t.updated_at, t.id)`,
    anchor: (id) => sql`(select a.updated_at, a.id from support_ticket a where a.id = ${id}::uuid)`,
    desc: sql`t.updated_at desc, t.id desc`, asc: sql`t.updated_at asc, t.id asc`,
  },
  submitted: {
    key: sql`(coalesce(t.submitted_at, t.created_at), t.id)`,
    anchor: (id) => sql`(select coalesce(a.submitted_at, a.created_at), a.id from support_ticket a where a.id = ${id}::uuid)`,
    desc: sql`coalesce(t.submitted_at, t.created_at) desc, t.id desc`, asc: sql`coalesce(t.submitted_at, t.created_at) asc, t.id asc`,
  },
  priority: {
    key: sql`(t.priority_rank, t.updated_at, t.id)`,
    anchor: (id) => sql`(select a.priority_rank, a.updated_at, a.id from support_ticket a where a.id = ${id}::uuid)`,
    desc: sql`t.priority_rank desc, t.updated_at desc, t.id desc`, asc: sql`t.priority_rank asc, t.updated_at asc, t.id asc`,
  },
};

function filterSql(f: SupportTicketListFilters, me: string, desk: boolean): SQL[] {
  const out: SQL[] = [];
  const no = normaliseTicketNoSearch(f.ticketNo);
  if (no) out.push(sql`t.ticket_no like ${'%' + no + '%'}`);
  if (f.category && isSupportTicketCategory(f.category)) out.push(sql`t.category = ${f.category}`);
  if (f.moduleCode && isSupportTicketModule(f.moduleCode)) out.push(sql`t.module_code = ${f.moduleCode}`);
  if (f.priority && isSupportTicketPriority(f.priority)) out.push(sql`t.priority = ${f.priority}`);
  if (f.status && isSupportTicketStatus(f.status) && !(desk && f.status === 'draft')) out.push(sql`t.status = ${f.status}`);
  if (f.status === 'waiting' && desk) out.push(sql`t.status = any(${textArray(WAITING_FOR_DESK_STATUSES)})`);
  if (desk && f.assignee === 'me') out.push(sql`t.assignee_user_id = ${me}::uuid`);
  else if (desk && f.assignee === 'none') out.push(sql`t.assignee_user_id is null`);
  else if (desk && isUuid(f.assignee)) out.push(sql`t.assignee_user_id = ${f.assignee}::uuid`);
  if (desk && (f.source === 'onehr' || f.source === 'other')) out.push(sql`t.onehr = ${f.source === 'onehr'}`);
  if (!desk && f.submittedOn && /^\d{4}-\d{2}-\d{2}$/.test(f.submittedOn)) {
    out.push(sql`t.submitted_at >= (${f.submittedOn}::date)::timestamp at time zone 'Asia/Kuala_Lumpur'
      and t.submitted_at < ((${f.submittedOn}::date + 1)::timestamp at time zone 'Asia/Kuala_Lumpur')`);
  }
  return out;
}

async function listTx(tx: Tx, where: SQL, sortKey: SupportTicketSort, page: ListPage, extraCounts?: SQL, desk = false): Promise<{ page: SupportTicketListPage; extra: Record<string, number> }> {
  const sort = SORTS[sortKey];
  const read = async (cursor: Pick<KeysetPageQuery, 'after' | 'before' | 'last'>) => {
    const backwards = cursor.before !== undefined || cursor.last;
    const seek = cursor.after ? sql`and ${sort.key} < ${sort.anchor(cursor.after)}` : cursor.before ? sql`and ${sort.key} > ${sort.anchor(cursor.before)}` : sql``;
    return [...await tx.execute<{ id: string; ticket_no: string | null; subject: string; company_id: string; company_name: string;
      category: SupportTicketCategory; module_code: string; priority: SupportTicketPriority; status: SupportTicketStatus;
      assignee_user_id: string | null; assignee_name: string | null; submitted_at: string | null; updated_at: string; created_at: string }>(sql`
      select t.id, t.ticket_no, t.subject, t.company_id, c.legal_name as company_name, t.category, t.module_code, t.priority, t.status, t.assignee_user_id,
        -- 0bf0b3f9 D3 option A: the assignee named through app.actor_display_names inside this page statement (an output
        -- expression, evaluated for the returned rows only, one id per call), so a company-scoped administrator on the desk
        -- and a writer on My Tickets still see an assignee whose person row lies outside their companies, and the page
        -- costs the same statements whether or not its rows have assignees. The person join stays the fallback.
        coalesce(case when t.assignee_user_id is not null then (select actor_names.full_name from app.actor_display_names(array[t.assignee_user_id]) actor_names) end,
          (select ap.full_name from app_user au join person ap on ap.id = au.person_id where au.id = t.assignee_user_id)) as assignee_name,
        ${iso(sql`t.submitted_at`)} as submitted_at, ${iso(sql`t.updated_at`)} as updated_at, ${iso(sql`t.created_at`)} as created_at
      from support_ticket t join company c on c.id = t.company_id
      where ${where} ${seek}
      order by ${backwards ? sort.asc : sort.desc} limit ${keysetReadLimit(page)}`)];
  };
  const cursor = { after: page.after, before: page.before, last: page.last };
  let fetched = await read(cursor), anchorFound = true;
  if (fetched.length === 0 && (cursor.after || cursor.before)) { anchorFound = false; fetched = await read({ last: false }); }
  const sliced = keysetSlice(fetched, { ...(anchorFound ? cursor : { last: false }), limit: page.limit }, anchorFound);
  const cap = listCountCap(page.size);
  const [counted] = await tx.execute<Record<string, number>>(sql`select
    (select count(*)::int from (select 1 from support_ticket t where ${where} ${page.exactCount ? sql`` : sql`limit ${cap + 1}`}) x) as total
    ${extraCounts ?? sql``}`);
  const { total, ...extra } = counted ?? { total: 0 };
  return { page: {
    rows: sliced.rows.map((r) => ({
      id: r.id, ticketNo: r.ticket_no, subject: r.subject, companyId: r.company_id, companyName: r.company_name, category: r.category,
      moduleCode: r.module_code, priority: r.priority, status: r.status,
      assigneeName: r.assignee_name, submittedAt: r.submitted_at,
      updatedAt: r.updated_at, createdAt: r.created_at,
    })),
    total: cappedTotal(Number(total ?? 0), cap, page.exactCount), hasPrev: sliced.hasPrev, hasNext: sliced.hasNext, anchorFound, sort: sortKey,
  }, extra: Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, Number(v ?? 0)])) };
}

/** My Tickets: the writer's own tickets, drafts included. */
export async function listMySupportTickets(ctx: SessionContext, input: { filters: SupportTicketListFilters; page: ListPage }): Promise<SupportTicketListPage> {
  const me = gate(ctx);
  const sortKey: SupportTicketSort = isSupportTicketSort(input.filters.sort) ? input.filters.sort : 'updated';
  return withTenant(ctx, async (tx) => {
    const where = sql.join([sql`t.tenant_id = ${ctx.tenantId}::uuid and t.reporter_user_id = ${me}::uuid`, ...filterSql(input.filters, me, false)], sql` and `);
    return (await listTx(tx, where, sortKey, input.page)).page;
  }, { readOnlySnapshot: true });
}

/** A capped counter shown on the desk: exact below the cap, "1,000+" at it. */
export type DeskCounters = { newCount: ListTotal; waitingCount: ListTotal };

/** The desk's queue: submitted tickets of the companies in scope (one array parameter: the page's company context within
 *  supportDeskCompanyIds), with New / Waiting for us. The read rules keep every other company's tickets out. */
export async function listDeskSupportTickets(ctx: SessionContext, deskCompanyIds: readonly string[],
  input: { filters: SupportTicketListFilters; page: ListPage; /** The person has OneHR's ticket desk: its tickets join the queue. */ onehr?: boolean }): Promise<SupportTicketListPage & DeskCounters> {
  const me = input.onehr && deskCompanyIds.length === 0 ? gate(ctx) : deskGate(ctx, deskCompanyIds);
  const sortKey: SupportTicketSort = isSupportTicketSort(input.filters.sort) ? input.filters.sort : 'updated';
  const chosen = input.filters.companyId && deskCompanyIds.includes(input.filters.companyId) ? input.filters.companyId : null;
  const companies = chosen ? [chosen] : [...deskCompanyIds];
  const cap = listCountCap(input.page.size);
  return withTenant(ctx, async (tx) => {
    // The page's companies, and only those this person answers for (10150): a ticket the person merely wrote is not
    // queued here even though its writer's read rule shows it to them.
    // OneHR's tickets go by where the writer works now (19400), so only a chosen company narrows them.
    const desk = sql`not t.onehr and t.company_id = any(${uuidArrayParam(companies)}) and t.company_id = any((select app.support_desk_company_ids())::uuid[])`;
    const onehr = sql`t.onehr and t.id = any((select app.onehr_ticket_ids(false))::uuid[])${chosen ? sql` and t.company_id = ${chosen}::uuid` : sql``}`;
    const scope = sql`t.tenant_id = ${ctx.tenantId}::uuid and t.status <> 'draft' and ${input.onehr ? sql`((${desk}) or (${onehr}))` : desk}`;
    const where = sql.join([scope, ...filterSql(input.filters, me, true)], sql` and `);
    const extra = sql`,
      (select count(*)::int from (select 1 from support_ticket t where ${scope} and t.status = 'new' limit ${cap + 1}) n) as "newCount",
      (select count(*)::int from (select 1 from support_ticket t where ${scope} and t.status = any(${textArray(WAITING_FOR_DESK_STATUSES)}) limit ${cap + 1}) w) as "waitingCount"`;
    const { page, extra: counts } = await listTx(tx, where, sortKey, input.page, extra, true);
    return { ...page, newCount: cappedTotal(counts.newCount ?? 0, cap), waitingCount: cappedTotal(counts.waitingCount ?? 0, cap) };
  }, { readOnlySnapshot: true });
}

export type SupportTicketDetail = {
  id: string; ticketNo: string | null; status: SupportTicketStatus; companyId: string; companyName: string;
  category: SupportTicketCategory; priority: SupportTicketPriority; moduleCode: string; page: string | null; subject: string; description: string;
  reporterUserId: string; reporterName: string | null; affectedEmployeeCode: string | null; affectedEmployeeName: string | null;
  assigneeUserId: string | null; assigneeName: string | null; assignedTeam: string | null;
  rootCause: string | null; correctiveAction: string | null; resolutionSummary: string | null;
  resolvedAt: string | null; closedAt: string | null; closeReason: 'confirmed' | 'desk' | 'auto' | null; reopenCount: number;
  feedbackRequestId: string | null; submittedAt: string | null; createdAt: string; updatedAt: string;
  messages: { id: string; kind: SupportTicketMessageKind; authorUserId: string; authorName: string | null; body: string; createdAt: string }[];
  attachments: { id: string; messageId: string | null; messageKind: 'submission' | SupportTicketMessageKind; fileName: string; contentType: string; sizeBytes: number; createdAt: string }[];
  events: { id: string; kind: SupportTicketEventKind; visibility: 'all' | 'desk'; actorName: string | null; system: boolean; fromStatus: SupportTicketStatus | null; toStatus: SupportTicketStatus | null; detail: Record<string, unknown>; createdAt: string }[];
  onehr: boolean;
  /** An OneHR ticket on the desk only: what was done and who closed it. */
  onehrDone: string | null; closedByName: string | null;
  /** Files staged on a draft (writer, draft only). */
  draftUploads: StagedSupportTicketFile[];
};

/** One ticket as this person may see it: `writer` (own tickets, drafts included) or `desk` (companies in scope). */
export async function readSupportTicket(ctx: SessionContext, ticketId: string, as: { view: 'writer' } | { view: 'desk'; deskCompanyIds: SupportDeskScope }): Promise<SupportTicketDetail | null> {
  const me = as.view === 'desk' ? deskGate(ctx, as.deskCompanyIds) : gate(ctx);
  if (!isUuid(ticketId)) return null;
  // The writer's page never shows desk-only rows, even to a writer who also administers the company.
  const writerOnly = (condition: SQL) => (as.view === 'writer' ? sql`and ${condition}` : sql``);
  return withTenant(ctx, async (tx) => {
    const scope = as.view === 'desk'
      ? sql`t.status <> 'draft' and case when t.onehr then t.id = any((select app.onehr_ticket_ids(false))::uuid[])
          else t.company_id = any((select app.support_desk_company_ids())::uuid[])${as.deskCompanyIds === null ? sql`` : sql` and t.company_id = any(${uuidArrayParam(as.deskCompanyIds)})`} end`
      : sql`t.reporter_user_id = ${me}::uuid`;
    const [t] = await tx.execute<Record<string, unknown>>(sql`select t.id, t.ticket_no, t.status, t.company_id, c.legal_name as company_name,
        t.category, t.priority, t.module_code, t.page, t.subject, t.description, t.reporter_user_id,
        (select p.full_name from app_user u join person p on p.id = u.person_id where u.id = t.reporter_user_id) as reporter_name,
        ae.employee_code as affected_code, (select p.full_name from person p where p.id = ae.person_id) as affected_name,
        t.assignee_user_id, (select p.full_name from app_user u join person p on p.id = u.person_id where u.id = t.assignee_user_id) as assignee_name,
        t.assigned_team, t.root_cause, t.corrective_action, t.resolution_summary, ${iso(sql`t.resolved_at`)} as resolved_at,
        ${iso(sql`t.closed_at`)} as closed_at, t.close_reason, t.reopen_count, t.feedback_request_id, ${iso(sql`t.submitted_at`)} as submitted_at,
        ${iso(sql`t.created_at`)} as created_at, ${iso(sql`t.updated_at`)} as updated_at, t.onehr
        ${as.view === 'desk' ? sql`, t.onehr_done, t.closed_by` : sql``}
      from support_ticket t join company c on c.id = t.company_id left join employment ae on ae.id = t.affected_employment_id
      where t.id = ${ticketId}::uuid and ${scope}`);
    if (!t) return null;
    const messages = await tx.execute<{ id: string; kind: SupportTicketMessageKind; author_user_id: string; author_name: string | null; body: string; created_at: string }>(sql`
      select m.id, m.kind, m.author_user_id, (select p.full_name from app_user u join person p on p.id = u.person_id where u.id = m.author_user_id) as author_name,
        m.body, ${iso(sql`m.created_at`)} as created_at from support_ticket_message m where m.ticket_id = ${ticketId}::uuid ${writerOnly(sql`m.kind = 'reply'`)}
      order by m.created_at, m.id limit 500`);
    const attachments = await tx.execute<{ id: string; message_id: string | null; message_kind: 'submission' | SupportTicketMessageKind; file_name: string; content_type: string; size_bytes: number; created_at: string }>(sql`
      select a.id, a.message_id, a.message_kind, a.file_name, a.content_type, a.size_bytes, ${iso(sql`a.created_at`)} as created_at
      from support_ticket_attachment a where a.ticket_id = ${ticketId}::uuid ${writerOnly(sql`a.message_kind <> 'internal_note'`)}
      order by a.created_at, a.id limit 2500`);
    const events = await tx.execute<{ id: string; kind: SupportTicketEventKind; visibility: 'all' | 'desk'; actor_user_id: string | null; actor_name: string | null; from_status: SupportTicketStatus | null; to_status: SupportTicketStatus | null; detail: Record<string, unknown>; created_at: string }>(sql`
      select e.id, e.kind, e.visibility, e.actor_user_id, (select p.full_name from app_user u join person p on p.id = u.person_id where u.id = e.actor_user_id) as actor_name,
        e.from_status, e.to_status, e.detail, ${iso(sql`e.created_at`)} as created_at from support_ticket_event e
      where e.ticket_id = ${ticketId}::uuid ${writerOnly(sql`e.visibility = 'all'`)} order by e.created_at, e.id limit 500`);
    const draftUploads = t.status === 'draft'
      ? (await tx.execute<{ id: string; file_name: string; content_type: string; size_bytes: number }>(sql`select id, file_name, content_type, size_bytes
          from support_ticket_upload where ticket_id = ${ticketId}::uuid and uploader_user_id = ${me}::uuid order by created_at, id limit 5`))
          .map((u) => ({ id: u.id, fileName: u.file_name, contentType: u.content_type, sizeBytes: Number(u.size_bytes) }))
      : [];
    const s = (k: string) => (t[k] == null ? null : String(t[k]));
    // 0bf0b3f9 D3 option A: reporter, assignee, message authors and event actors are named through app.actor_display_names
    // (one statement for the ticket), so a company-scoped administrator on the desk, and the writer answered by a desk outside
    // their companies, still see who acted. Only ids of the rows this view already returned are named: the writer's view
    // never loads desk-only messages or events, so their authors are never named to it.
    const actors = await actorDisplayNamesTx(tx, [s('reporter_user_id'), s('assignee_user_id'), s('closed_by'), ...messages.map((m) => m.author_user_id), ...events.map((e) => e.actor_user_id)]);
    const named = (userId: string | null, fallback: string | null) => (userId ? actors.get(userId.toLowerCase()) : undefined) ?? fallback;
    return {
      id: String(t.id), ticketNo: s('ticket_no'), status: t.status as SupportTicketStatus, companyId: String(t.company_id), companyName: String(t.company_name),
      category: t.category as SupportTicketCategory, priority: t.priority as SupportTicketPriority, moduleCode: String(t.module_code), page: s('page'),
      subject: String(t.subject), description: String(t.description), reporterUserId: String(t.reporter_user_id), reporterName: named(s('reporter_user_id'), s('reporter_name')),
      affectedEmployeeCode: s('affected_code'), affectedEmployeeName: s('affected_name'), assigneeUserId: s('assignee_user_id'), assigneeName: named(s('assignee_user_id'), s('assignee_name')),
      assignedTeam: s('assigned_team'), rootCause: s('root_cause'), correctiveAction: s('corrective_action'), resolutionSummary: s('resolution_summary'),
      resolvedAt: s('resolved_at'), closedAt: s('closed_at'), closeReason: (t.close_reason ?? null) as SupportTicketDetail['closeReason'],
      reopenCount: Number(t.reopen_count ?? 0), feedbackRequestId: s('feedback_request_id'), submittedAt: s('submitted_at'), createdAt: String(t.created_at), updatedAt: String(t.updated_at),
      messages: messages.map((m) => ({ id: m.id, kind: m.kind, authorUserId: m.author_user_id, authorName: named(m.author_user_id, m.author_name), body: m.body, createdAt: m.created_at })),
      attachments: attachments.map((a) => ({ id: a.id, messageId: a.message_id, messageKind: a.message_kind, fileName: a.file_name, contentType: a.content_type, sizeBytes: Number(a.size_bytes), createdAt: a.created_at })),
      events: events.map((e) => ({ id: e.id, kind: e.kind, visibility: e.visibility, actorName: named(e.actor_user_id, e.actor_name), system: e.actor_user_id === null, fromStatus: e.from_status, toStatus: e.to_status, detail: e.detail ?? {}, createdAt: e.created_at })),
      onehr: t.onehr === true, onehrDone: s('onehr_done'), closedByName: named(s('closed_by'), null),
      draftUploads,
    };
  }, { readOnlySnapshot: true });
}

/** Names of the companies a page offers (the writer's company choices, the desk's company filter): the ids the page's
 *  company context already holds, one array parameter, as far as the read rules show them. Bounded. */
export async function supportTicketCompanyChoices(ctx: SessionContext, companyIds: readonly string[]): Promise<{ id: string; name: string }[]> {
  gate(ctx);
  const ids = companyIds.filter(isUuid).slice(0, 500);
  if (ids.length === 0) return [];
  return withTenant(ctx, async (tx) => [...await tx.execute<{ id: string; name: string }>(sql`select c.id, c.legal_name as name
    from company c where c.id = any(${uuidArrayParam(ids)}) order by c.legal_name, c.id limit 500`)], { readOnlySnapshot: true });
}

/** The desk detail page: the ticket plus the people it may be assigned to, in one transaction's worth of reads. */
export async function readSupportTicketForDesk(ctx: SessionContext, deskCompanyIds: SupportDeskScope, ticketId: string) {
  const ticket = await readSupportTicket(ctx, ticketId, { view: 'desk', deskCompanyIds });
  if (!ticket) return null;
  const { assignees, onehrAssignees, canAct, canClose } = await withTenant(ctx, async (tx) => ticket.onehr
    ? { assignees: [], onehrAssignees: await onehrAssigneesTx(tx, ticket.id), ...(await tx.execute<{ canAct: boolean; canClose: boolean }>(sql`select ${ticket.id}::uuid = any(app.onehr_ticket_role_ids(true)) as "canAct",
        ${ticket.id}::uuid = any(app.onehr_ticket_ids(true)) as "canClose"`))[0]! }
    : { assignees: await supportTicketAssigneeChoicesTx(tx, ticket.id), onehrAssignees: [], canAct: true, canClose: false }, { readOnlySnapshot: true });
  return { ticket, assignees, onehrAssignees, canAct, canClose, feedbackOpen: !ticket.onehr && supportTicketFeedbackOpen(ctx) };
}
