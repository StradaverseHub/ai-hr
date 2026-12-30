/**
 * c507f512 Stage 2 — EDIT & RESUBMIT: a rejected or cancelled leave application sent again as a NEW application.
 *
 * What this module decides, and nothing else: whose earlier application it is, whether it may be resubmitted
 * (`leaveResubmissionRefusal`, the one rule the list's button and the submission share), and what the form opens with.
 * Everything about the leave itself (eligibility, balance, notice, backdating, overlap, limits, half days, documents,
 * the approval set-up from its first level) is requestLeave's, which is called here inside the same transaction: no
 * rule is repeated, and none is skipped because the earlier application had passed it.
 *
 * ONE RESUBMISSION PER APPLICATION is the database's rule (migration 10580, leave_request_resubmitted_from_uq). The
 * check below only words the refusal: two presses at the same moment wait for each other on the employment's lock, and
 * a writer that does not take the lock meets the index.
 *
 * THE EARLIER APPLICATION IS ONLY READ. Its row, its events and its attachment stay byte for byte what they were; the
 * link is written on the new row, and the attachment is copied (core/leave.ts copyLeaveAttachmentTx).
 *
 * WHOSE. The signed-in person's own applications, over all their employments, narrowed here in SQL: row security also
 * lets a manager read a report's applications. Anything else (another person's, another tenant's, a malformed id)
 * answers `not_available`, the same as an id that does not exist.
 */
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { employment, leaveRequest, leaveRequestAttachment, leaveType } from '../db/schema';
import { uuidArrayParam } from '../db/sql-arrays';
import { todayInKualaLumpur } from '../lib/hr-date';
import { leaveTypeHasNoBalance } from '../lib/leave-entitlement-type';
import { lockAccessConfigurationTx } from './access-configuration-lock';
import { actorDisplayNameSql } from './actor-display-names';
import { isEmploymentEnded } from './employment-status';
import {
  EMERGENCY_LEAVE_CODE,
  LeaveResubmissionRefusedError,
  leaveStartDateRefusalTx,
  leaveTypeIs,
  requestLeave,
  validateLeaveDocument,
  type LeaveResubmissionRefusal,
  type RequestLeaveResult,
} from './leave';
import { lockLeaveDependenciesWaitTx } from './leave-dependency-lock';
import { emergencyLeaveGroupOriginSql } from './leave-group-origin-sql';
import { listEligibleLeaveTypesFor, myEmploymentIdsAll, pickName } from './read';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A split chain is one hop per cancellation; the bound only stops a loop that trusts data to terminate. */
const MAX_SPLIT_HOPS = 64;

/** What one of the person's own applications says about being resubmitted. */
export type LeaveResubmissionFacts = {
  id: string;
  employmentId: string;
  status: string;
  /** Brought in from another system by an import. */
  importedHistory: boolean;
  /** One part of an Emergency Leave application that was split into paid and unpaid parts. */
  emergencyPart: boolean;
  /** Some dates of the application it belongs to were rejected while others were approved. */
  partlyApproved: boolean;
  /** The employment it was made under has ended. */
  previousEmployment: boolean;
  /** The application this one is a resubmission of. */
  resubmittedFromId: string | null;
  /** The application this one was resubmitted as, with that one's status today. */
  resubmittedAs: { id: string; status: string } | null;
};

/**
 * Why this application is not resubmitted, or null when it may be. The list hides or shows its button by this, and
 * resubmitLeave refuses by it, so the two cannot disagree.
 */
export function leaveResubmissionRefusal(facts: LeaveResubmissionFacts): LeaveResubmissionRefusal | null {
  if (facts.status !== 'rejected' && facts.status !== 'cancelled') return 'not_finished';
  if (facts.resubmittedAs) return 'already_resubmitted';
  if (facts.emergencyPart || facts.importedHistory || facts.previousEmployment) return 'apply_for_leave';
  if (facts.partlyApproved) return 'partly_approved';
  return null;
}

/**
 * The facts for a set of applications, in one statement. Only rows of `ownEmploymentIds` are answered; every other id
 * is simply absent. "Partly approved" is the APPLICATION's outcome: a row that a given-back day split off is followed
 * back to the application that was approved, whose approval event says whether a date was rejected.
 */
export async function leaveResubmissionFactsTx(
  tx: Tx,
  ids: readonly string[],
  ownEmploymentIds: readonly string[],
): Promise<Map<string, LeaveResubmissionFacts>> {
  const wanted = [...new Set(ids)].filter((id) => UUID.test(id));
  if (wanted.length === 0 || ownEmploymentIds.length === 0) return new Map();
  const today = todayInKualaLumpur();
  const rows = await tx.execute<{
    id: string; employment_id: string; status: string; imported_history: boolean; emergency_part: boolean; partly_approved: boolean;
    resubmitted_from_id: string | null; child_id: string | null; child_status: string | null;
    resignation_date: string | null; last_working_date: string | null; terminated_on: string | null; blacklisted_at: string | null;
  }>(sql`
    with recursive asked as (
      select leave_request.id, leave_request.tenant_id, leave_request.employment_id, leave_request.status, leave_request.imported_history,
             leave_request.resubmitted_from_id, ${emergencyLeaveGroupOriginSql} as emergency_part
        from leave_request
       where leave_request.id = any(${uuidArrayParam(wanted)}) and leave_request.employment_id = any(${uuidArrayParam(ownEmploymentIds)})
    ), lineage as (
      select asked.id, asked.tenant_id, asked.id as ancestor, 0 as hop from asked where asked.status = 'cancelled'
      union
      select l.id, l.tenant_id, (split.payload ->> 'splitFromRequestId')::uuid, l.hop + 1
        from lineage l
        join domain_event split on split.tenant_id = l.tenant_id and split.aggregate_type = 'leave-request'
         and split.aggregate_id = l.ancestor and split.event_type = 'leave-request.split'
       where l.hop < ${MAX_SPLIT_HOPS}
         and (split.payload ->> 'splitFromRequestId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    )
    select asked.id, asked.employment_id, asked.status::text as status, asked.imported_history, asked.emergency_part, asked.resubmitted_from_id,
           exists (select 1 from lineage l
                     join domain_event ok on ok.tenant_id = l.tenant_id and ok.aggregate_type = 'leave-request'
                      and ok.aggregate_id = l.ancestor and ok.event_type = 'leave-request.approved'
                    where l.id = asked.id
                      and jsonb_typeof(ok.payload #> '{perDateOutcome,rejected}') = 'array'
                      and ok.payload #> '{perDateOutcome,rejected}' <> '[]'::jsonb) as partly_approved,
           child.id as child_id, child.status::text as child_status,
           emp.resignation_date, emp.last_working_date, emp.terminated_on, emp.blacklisted_at
      from asked
      join employment emp on emp.id = asked.employment_id
      left join leave_request child on child.resubmitted_from_id = asked.id`);
  return new Map(Array.from(rows, (row) => [row.id, {
    id: row.id,
    employmentId: row.employment_id,
    status: row.status,
    importedHistory: row.imported_history === true,
    emergencyPart: row.emergency_part === true,
    partlyApproved: row.partly_approved === true,
    previousEmployment: isEmploymentEnded({
      resignationDate: row.resignation_date, lastWorkingDate: row.last_working_date,
      terminatedOn: row.terminated_on, blacklistedAt: row.blacklisted_at,
    }, today),
    resubmittedFromId: row.resubmitted_from_id,
    resubmittedAs: row.child_id && row.child_status ? { id: row.child_id, status: row.child_status } : null,
  } satisfies LeaveResubmissionFacts]));
}

/** One of the signed-in person's own applications that may be resubmitted now; every other case is refused, typed. */
async function resubmittableTx(tx: Tx, ctx: SessionContext, originalId: string, own: readonly string[]): Promise<LeaveResubmissionFacts> {
  const facts = UUID.test(originalId) ? (await leaveResubmissionFactsTx(tx, [originalId], own)).get(originalId.toLowerCase()) : undefined;
  if (!facts) throw new LeaveResubmissionRefusedError('not_available');
  const refusal = leaveResubmissionRefusal(facts);
  if (refusal) throw new LeaveResubmissionRefusedError(refusal, facts.resubmittedAs?.id);
  return facts;
}

const ownEmploymentIdsTx = async (tx: Tx, ctx: SessionContext) => (await myEmploymentIdsAll(ctx, tx)).map((e) => e.employmentId);

const newestAttachmentTx = async (tx: Tx, leaveRequestId: string) => (await tx
  .select({
    id: leaveRequestAttachment.id,
    fileName: leaveRequestAttachment.fileName,
    mimeType: leaveRequestAttachment.mimeType,
    sizeBytes: sql<number>`octet_length(${leaveRequestAttachment.content})`.mapWith(Number),
  })
  .from(leaveRequestAttachment)
  .where(eq(leaveRequestAttachment.leaveRequestId, leaveRequestId))
  .orderBy(desc(leaveRequestAttachment.createdAt), asc(leaveRequestAttachment.id))
  .limit(1))[0];

/** Whether a chosen leave type is inactive or no longer exists; false for one in use, and for a post that names none. */
const noLongerOfferedTx = async (tx: Tx, leaveTypeId: string) => UUID.test(leaveTypeId) && (await tx
  .select({ id: leaveType.id })
  .from(leaveType)
  .where(and(eq(leaveType.id, leaveTypeId), isNull(leaveType.archivedAt)))
  .limit(1)).length === 0;

/** The application form's own fields. The employment is not one of them: it is the earlier application's. */
export type ResubmitLeaveInput = Omit<Parameters<typeof requestLeave>[1], 'employmentId' | 'document' | 'hasDocument'> & {
  originalId: string;
  /** Keep the earlier application's attachment (the caller says only that; which file it is is read here), send another
   *  one, or none. */
  attachment: 'keep' | 'none' | { fileName: string; mimeType: string; content: Buffer };
};

/** The unique index of migration 10580, anywhere in a driver error's cause chain. */
function isSecondResubmission(error: unknown): boolean {
  let cur = error as { code?: string; constraint_name?: string; constraint?: string; cause?: unknown } | null | undefined;
  for (let i = 0; cur && i < 5; i++) {
    if (cur.code === '23505') return (cur.constraint_name ?? cur.constraint) === 'leave_request_resubmitted_from_uq';
    cur = cur.cause as typeof cur;
  }
  return false;
}

/**
 * Send an earlier application again as a new one. Creating it, linking it and copying the attachment are one
 * transaction: any refusal leaves no row, no event and no file.
 */
export async function resubmitLeave(ctx: SessionContext, p: ResubmitLeaveInput): Promise<RequestLeaveResult> {
  const { originalId, attachment, ...form } = p;
  try {
    return await withTenant(ctx, async (tx) => {
      const own = await ownEmploymentIdsTx(tx, ctx);
      // Whose application this is comes first, so nothing is locked or worded for somebody else's.
      const { employmentId } = await resubmittableTx(tx, ctx, originalId, own);
      // requestLeave's own locks in its own order (it takes them again, already held). From here on the earlier
      // application cannot be resubmitted by anybody else, so what is read next is what the new row is linked to.
      await lockAccessConfigurationTx(tx, ctx.tenantId);
      await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, [employmentId]);
      const original = await resubmittableTx(tx, ctx, originalId, own);
      // The offer Apply for Leave makes this person today. A type HR has made inactive, or deleted, is requestLeave's own
      // refusal (LeaveTypeNotOfferedError); one still in use that is not in this person's offer is refused here.
      if (!(await listEligibleLeaveTypesFor(ctx, employmentId, undefined, tx)).some((t) => t.id === form.leaveTypeId)
        && !(await noLongerOfferedTx(tx, form.leaveTypeId))) throw new LeaveResubmissionRefusedError('type_unavailable');
      const kept = attachment === 'keep' ? await newestAttachmentTx(tx, original.id) : undefined;
      if (attachment === 'keep' && !kept) throw new LeaveResubmissionRefusedError('document_changed');
      return requestLeave(
        ctx,
        { ...form, employmentId, ...(typeof attachment === 'object' ? { document: attachment } : {}) },
        tx,
        undefined,
        {
          resubmittedFromId: original.id,
          ...(kept ? { keptAttachment: { id: kept.id, mimeType: kept.mimeType, sizeBytes: kept.sizeBytes } } : {}),
        },
      );
    });
  } catch (error) {
    if (!isSecondResubmission(error)) throw error;
    const as = await withTenant(ctx, async (tx) =>
      (await leaveResubmissionFactsTx(tx, [originalId], await ownEmploymentIdsTx(tx, ctx))).get(originalId.toLowerCase())?.resubmittedAs);
    throw new LeaveResubmissionRefusedError('already_resubmitted', as?.id);
  }
}

/** Why the earlier application's leave type is not chosen when the form opens. */
export type LeaveResubmissionTypeState = 'offered' | 'archived' | 'not_offered' | 'split';

export type LeaveResubmissionTypeSettings = Pick<typeof leaveType.$inferSelect,
  'id' | 'code' | 'role' | 'paid' | 'allowNegativeBalance' | 'maxNegativeBalance' | 'allowUnpaidLeave' | 'overrideRules' | 'balanceSourceTypeId' | 'entitlementType'>;

/** What the form opens with. No consent, no approver and no decision of the earlier application is in it. */
export type LeaveResubmissionForm = {
  originalId: string;
  employmentId: string;
  original: {
    leaveTypeId: string; leaveTypeName: string;
    durationType: string; startDate: string; endDate: string; halfDayEdge: string | null; fromTime: string | null; toTime: string | null;
    reason: string | null; leaveReasonId: string | null; employeeRemark: string | null;
    eventDate: string | null; survivingChildren: number | null; confinementDate: string | null;
  };
  typeState: LeaveResubmissionTypeState;
  /** The types Apply for Leave offers this person today, in its order; `splits` ones are applied for there only. */
  types: (Awaited<ReturnType<typeof listEligibleLeaveTypesFor>>[number] & {
    splits: boolean;
    /** The type's own settings the days beside it are worded from (c507f512 revision 5, lib/leave-type-offer.ts). They stay
     *  on the server. */
    settings: LeaveResubmissionTypeSettings;
    eventQuota: { daysPerEvent: number; maxEvents: number | null; maxTotalDays: number | null } | null;
  })[];
  /** Emergency Leave is split into paid and unpaid parts here, so a rule that would turn this application into it cannot
   *  be agreed to on this form (requestLeave refuses it as `type_is_split`). */
  emergencySplits: boolean;
  /** The attachment to keep; `refused` is today's file rule for the earlier leave type saying no. */
  attachment: { fileName: string; refused: Error | null } | null;
  /** Why the earlier dates would be refused today for when they start; null when they would not. */
  dateRefusal: Error | null;
};

/** Everything the form needs from the earlier application, in one read-only transaction. */
export function leaveResubmissionForm(ctx: SessionContext, originalId: string, p: { locale?: string; today?: string } = {}): Promise<LeaveResubmissionForm> {
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(ctx, async (tx) => {
    const facts = await resubmittableTx(tx, ctx, originalId, await ownEmploymentIdsTx(tx, ctx));
    const [row] = await tx
      .select({
        leaveTypeId: leaveRequest.leaveTypeId, durationType: leaveRequest.durationType, startDate: leaveRequest.startDate, endDate: leaveRequest.endDate,
        halfDayEdge: leaveRequest.halfDayEdge, fromTime: leaveRequest.fromTime, toTime: leaveRequest.toTime,
        reason: leaveRequest.reason, leaveReasonId: leaveRequest.leaveReasonId, employeeRemark: leaveRequest.employeeRemark,
        eventDate: leaveRequest.eventDate, survivingChildren: leaveRequest.survivingChildren, confinementDate: leaveRequest.confinementDate,
      })
      .from(leaveRequest)
      .where(and(eq(leaveRequest.id, facts.id), eq(leaveRequest.employmentId, facts.employmentId)))
      .limit(1);
    if (!row) throw new LeaveResubmissionRefusedError('not_available');
    const offered = await listEligibleLeaveTypesFor(ctx, facts.employmentId, p.locale, tx);
    // The apply menu's projection leaves out the role and the event quota; the earlier type may not be in it at all.
    const catalogue = new Map((await tx
      .select({
        id: leaveType.id, name: leaveType.name, i18n: leaveType.i18n, code: leaveType.code, role: leaveType.role, archivedAt: leaveType.archivedAt,
        balanceSourceTypeId: leaveType.balanceSourceTypeId, allowedMimeTypes: leaveType.allowedMimeTypes, maxDocBytes: leaveType.maxDocBytes,
        paid: leaveType.paid, allowNegativeBalance: leaveType.allowNegativeBalance, maxNegativeBalance: leaveType.maxNegativeBalance,
        allowUnpaidLeave: leaveType.allowUnpaidLeave, overrideRules: leaveType.overrideRules, entitlementType: leaveType.entitlementType,
        yearCycleOverride: leaveType.yearCycleOverride, eventDaysPerEvent: leaveType.eventDaysPerEvent,
        eventMaxEvents: leaveType.eventMaxEvents, eventMaxTotalDays: leaveType.eventMaxTotalDays,
      })
      .from(leaveType)
      .where(or(inArray(leaveType.id, [...new Set([row.leaveTypeId, ...offered.map((t) => t.id)])]), eq(leaveType.role, 'emergency'), eq(leaveType.code, EMERGENCY_LEAVE_CODE)))).map((t) => [t.id, t] as const));
    const splits = (id: string) => {
      const t = catalogue.get(id);
      return leaveTypeIs(t, 'emergency') && t?.balanceSourceTypeId == null;
    };
    // Both reads are of one transaction, so every offered type is in the catalogue.
    const types = offered.flatMap((t) => {
      const c = catalogue.get(t.id);
      if (!c) return [];
      // ea12f4c1 — a No Balance type asks for no event date: no quota is measured for it.
      const event = c.yearCycleOverride === 'event' && c.eventDaysPerEvent != null && !leaveTypeHasNoBalance(c);
      return [{
        ...t,
        splits: splits(t.id),
        settings: {
          id: c.id, code: c.code, role: c.role, paid: c.paid, allowNegativeBalance: c.allowNegativeBalance, maxNegativeBalance: c.maxNegativeBalance,
          allowUnpaidLeave: c.allowUnpaidLeave, overrideRules: c.overrideRules, balanceSourceTypeId: c.balanceSourceTypeId,
          entitlementType: c.entitlementType,
        },
        eventQuota: event
          ? { daysPerEvent: Number(c.eventDaysPerEvent), maxEvents: c.eventMaxEvents ?? null, maxTotalDays: c.eventMaxTotalDays == null ? null : Number(c.eventMaxTotalDays) }
          : null,
      }];
    });
    const earlier = catalogue.get(row.leaveTypeId);
    const typeState: LeaveResubmissionTypeState = earlier?.archivedAt != null ? 'archived'
      : !types.some((t) => t.id === row.leaveTypeId) ? 'not_offered'
      : splits(row.leaveTypeId) ? 'split' : 'offered';
    const file = await newestAttachmentTx(tx, facts.id);
    let refused: Error | null = null;
    if (file && earlier && typeState === 'offered') {
      try { validateLeaveDocument(earlier, file); } catch (error) { refused = error as Error; }
    }
    return {
      originalId: facts.id,
      employmentId: facts.employmentId,
      original: { ...row, durationType: row.durationType ?? 'full_day', leaveTypeName: earlier ? pickName(earlier.name, earlier.i18n, p.locale) : '' },
      typeState,
      types,
      emergencySplits: [...catalogue.values()].some((t) => t.archivedAt == null && splits(t.id)),
      attachment: file ? { fileName: file.fileName, refused } : null,
      dateRefusal: typeState === 'offered'
        ? await leaveStartDateRefusalTx(tx, ctx, { employmentId: facts.employmentId, leaveTypeId: row.leaveTypeId, startDate: row.startDate, today })
        : null,
    };
  });
}

/** What stands beside a resubmission for the person who decides it. */
export type LeaveResubmissionNote = {
  /** The earlier application, as a reference: it opens nothing by itself. */
  resubmittedFromId: string;
  /** How the earlier application ended; null unless the reader may already open it. */
  outcome:
    | { status: 'rejected'; on: string | null; reason: string | null; dates: { date: string; reason: string | null }[] }
    | { status: 'cancelled'; on: string | null; byName: string | null; automatic: boolean }
    | null;
};

/**
 * The link of each resubmission among these applications, with how the earlier one ended, in one statement UNDER THE
 * READER'S OWN ACCESS: the row policy decides whether the earlier application is there, and the event policy whether its
 * decision is. Nothing is looked up around them, so
 *   · a manager, or HR of the company, who can open the earlier application reads its rejection reason, or who cancelled it;
 *   · a stand-in, whose access covers the application but not its events, reads that it was rejected or cancelled, no more;
 *   · an approver from outside the reporting line reads no row here at all: their turn's own read carries the reference.
 * HR's reason for a cancellation is an internal note (migration 0472) and is never returned.
 */
export async function leaveResubmissionNotes(ctx: SessionContext, leaveRequestIds: readonly string[]): Promise<Map<string, LeaveResubmissionNote>> {
  const ids = [...new Set(leaveRequestIds)].filter((id) => UUID.test(id));
  return ids.length === 0 ? new Map() : withTenant(ctx, (tx) => leaveResubmissionNotesTx(tx, ids));
}
/** The same inside the caller's transaction. */
export async function leaveResubmissionNotesTx(tx: Tx, leaveRequestIds: readonly string[]): Promise<Map<string, LeaveResubmissionNote>> {
  const ids = [...new Set(leaveRequestIds)].filter((id) => UUID.test(id));
  if (ids.length === 0) return new Map();
  const rows = await tx.execute<{
    id: string; resubmitted_from_id: string; earlier_status: string | null; decided_on: string | null;
    event_type: string | null; event_on: string | null; actor_type: string | null; by_name: string | null; reject_reason: string | null; per_date: unknown;
  }>(sql`
    select r.id, r.resubmitted_from_id, earlier.status::text as earlier_status,
           (earlier.decided_at at time zone 'Asia/Kuala_Lumpur')::date::text as decided_on,
           ended.event_type, (ended.occurred_at at time zone 'Asia/Kuala_Lumpur')::date::text as event_on, ended.actor_type::text as actor_type,
           case when earlier.status = 'cancelled' and ended.actor_type = 'user' then ${actorDisplayNameSql(sql`ended.actor_id`)} end as by_name,
           case when earlier.status = 'rejected' then ended.payload ->> 'rejectReason' end as reject_reason,
           case when earlier.status = 'rejected' then ended.payload -> 'perDate' end as per_date
      from leave_request r
      left join leave_request earlier on earlier.id = r.resubmitted_from_id
      left join lateral (
        select e.event_type, e.occurred_at, e.actor_type, e.actor_id, e.payload
          from domain_event e
         where e.tenant_id = earlier.tenant_id and e.aggregate_type = 'leave-request' and e.aggregate_id = earlier.id
           and case earlier.status when 'rejected' then e.event_type = 'leave-request.rejected'
                 when 'cancelled' then e.event_type in ('leave-request.self-cancelled', 'leave-request.admin-cancelled', 'leave-request.cancelled') else false end
         order by e.sequence desc limit 1) ended on true
     where r.id = any(${uuidArrayParam(ids)}) and r.resubmitted_from_id is not null`);
  return new Map(Array.from(rows, (row) => {
    const dates = rejectedDates(row.per_date);
    const outcome: LeaveResubmissionNote['outcome'] = row.earlier_status === 'rejected'
      ? { status: 'rejected', on: row.decided_on ?? row.event_on, reason: dates.length > 0 ? null : row.reject_reason?.trim() || null, dates }
      : row.earlier_status === 'cancelled'
        ? { status: 'cancelled', on: row.event_on, byName: row.by_name, automatic: row.actor_type === 'system' }
        : null;
    return [row.id, { resubmittedFromId: row.resubmitted_from_id, outcome }] as const;
  }));
}

/** A per-date rejection's dates with their reasons (core/my-leave.ts ownLeaveRejections reads the same event so). */
function rejectedDates(value: unknown): { date: string; reason: string | null }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: { date?: unknown; rejectReason?: unknown } | null) =>
    entry && typeof entry.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.date)
      ? [{ date: entry.date, reason: typeof entry.rejectReason === 'string' && entry.rejectReason.trim() ? entry.rejectReason.trim() : null }]
      : []).sort((a, b) => a.date.localeCompare(b.date));
}
