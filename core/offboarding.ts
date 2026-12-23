import type {AssignedApprovalMetadata} from '../lib/assigned-work';
/**
 * Offboarding — employee-initiated resignation (ADR-0042, #29). The employee submits a resignation; HR
 * accepts it, which (atomically, in the same transaction) triggers the termination via
 * terminateEmploymentTx — a 'voluntary' termination, the single source of truth for ending employment.
 * Same request → approve rails as the profile-change / claims / leave flows.
 */
import { and, desc, eq, inArray } from 'drizzle-orm';
import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { employment, person, resignationRequest, resignationRequestAttachment } from '../db/schema';
import { administersCompanySql, administersCompanyWhere, adminStandingTx, adminStandingsTx, assertCanDecide, assertAssignedWorkPrincipalTx, canDecideSql, isApprovalDecisionRefusal, type AdminStanding, type TaskCallerSql } from './approvals';
import { freezeOnResignationApprovalTx } from './leave-encashment';
import { validateLeaveDocument } from './leave';
import { terminateEmploymentTx } from './org';
import { lockAccessAdministratorSetTx, lockAccessConfigurationTx } from './access-configuration-lock';
import { lockEmploymentLeaveDependenciesTx } from './workforce-lock-mode';

import { todayInKualaLumpur } from '../lib/hr-date';
import {isOwnPersonTx,ownPersonPredicate} from './own-person';

// #42cff598: the file types the resignation ticket specifies (PDF / JPG / PNG) and a fixed 10 MB ceiling.
// Resignation has no per-type config table like leave, so the allowed set + ceiling are constants here.
// The gate itself (validateLeaveDocument + its LeaveDocumentTypeError/LeaveDocumentSizeError) is reused,
// not re-implemented, so the wording matches leave and stays localized in all 6 locales.
const RESIGNATION_DOC_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
const RESIGNATION_DOC_MAX_BYTES = 10 * 1024 * 1024;

export class ResignationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResignationError';
  }
}

/** The employee raises a resignation. One open request at a time; the last day must be today or later. */
export async function submitResignation(
  ctx: SessionContext,
  p: { employmentId: string; lastWorkingDay: string; reason?: string | null; today?: string },
) {
  if (!ctx.personId) throw new ResignationError('This account is not linked to an employee profile.');
  const lastWorkingDay = String(p.lastWorkingDay ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastWorkingDay)) throw new ResignationError('A valid last working day is required.');
  const today = p.today ?? todayInKualaLumpur();
  if (lastWorkingDay < today) throw new ResignationError('The last working day cannot be in the past.');
  const personId = ctx.personId;
  return withTenant(ctx, async (tx) => {
    if(!await isOwnPersonTx(tx,ctx))throw new ResignationError('This account is not linked to an employee profile.');
    const [cutover]=await tx.execute<{enabled:boolean}>(sql`select app.resignation_managed_submission_enabled(${p.employmentId}::uuid) as enabled`);
    if(cutover?.enabled)throw new ResignationError('Use the current resignation form in My Profile to submit this request.');
    const [subject]=await tx.select({id:employment.id}).from(employment).where(and(ownPersonPredicate(ctx),eq(employment.id,p.employmentId),eq(employment.personId,personId))).limit(1).for('update');
    if(!subject)throw new ResignationError('This account is not linked to the selected employee profile.');
    const [open] = await tx
      .select({ id: resignationRequest.id })
      .from(resignationRequest)
      .where(and(eq(resignationRequest.employmentId, p.employmentId), eq(resignationRequest.status, 'pending')))
      .limit(1);
    if (open) {
      throw new ResignationError('You already have a pending resignation — withdraw it first to change the details.');
    }
    const [row] = await tx
      .insert(resignationRequest)
      .values({
        tenantId: ctx.tenantId,
        employmentId: p.employmentId,
        personId,
        lastWorkingDay,
        reason: p.reason?.trim() || null,
      })
      .returning({ id: resignationRequest.id });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'resignation',
      aggregateId: row.id,
      eventType: 'resignation.submitted',
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      payload: { employmentId: p.employmentId, lastWorkingDay },
    });
    return { requestId: row.id };
  });
}

/** The employee withdraws their own pending resignation. */
export async function withdrawResignation(ctx: SessionContext, p: { requestId: string }) {
  return withTenant(ctx, async (tx) => {
    if(!await isOwnPersonTx(tx,ctx))throw new ResignationError('Only the employee can withdraw their own resignation.');
    const [req] = await tx.select().from(resignationRequest).where(and(ownPersonPredicate(ctx),eq(resignationRequest.id, p.requestId))).limit(1);
    if (!req) throw new ResignationError('Resignation not found (or not visible).');
    if (req.status !== 'pending') throw new ResignationError(`This resignation is already ${req.status}.`);
    if (!ctx.personId || req.personId !== ctx.personId) {
      throw new ResignationError('Only the employee can withdraw their own resignation.');
    }
    const changed=await tx.update(resignationRequest).set({status:'withdrawn'})
      .where(and(ownPersonPredicate(ctx),eq(resignationRequest.id,req.id),eq(resignationRequest.personId,ctx.personId),eq(resignationRequest.status,'pending')))
      .returning({id:resignationRequest.id});
    if(changed.length!==1)throw new ResignationError('Only a pending resignation can be withdrawn.');
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'resignation',
      aggregateId: req.id,
      eventType: 'resignation.withdrawn',
      actor: actorOf(ctx),
      subjectEmploymentId: req.employmentId,
      payload: {},
    });
    return { status: 'withdrawn' as const };
  });
}

/** HR decides a resignation. Admin-only, never self. Accepting terminates the employment (voluntary,
 *  last working day, reason) in the same transaction — so it can't be half-applied. */
export async function decideResignation(
  ctx: SessionContext,
  p: { requestId: string; decision: 'accepted' | 'rejected'; deciderEmploymentId?: string; expectedLastWorkingDay?:string },
  outerTx?:Tx,
) {
  p = { ...p };
  const run = async (tx:Tx) => {
    let nominatedEmployment: string | undefined;
    if (p.decision === 'accepted') {
      // Acceptance changes employment/assignment/reporting dependencies as well as leave state.
      // Preserve Access-before-dependency order: the existing consequence guard repeats this lock.
      // Reader/writer lock (S+A): shared Access unless the caller holds the exclusive lock, then the administrator
      // guard before any other lock, because accepting ends the employment and the person may hold a login. Two
      // decisions of one request queue on the guard; the second then sees the first's decision and is refused.
      await lockAccessConfigurationTx(tx, ctx.tenantId);
      await lockAccessAdministratorSetTx(tx, ctx.tenantId);
      const [nominated] = await tx.select({ employmentId: resignationRequest.employmentId })
        .from(resignationRequest).where(eq(resignationRequest.id, p.requestId)).limit(1);
      if (!nominated) throw new ResignationError('Resignation not found (or not visible).');
      nominatedEmployment = nominated.employmentId;
      await lockEmploymentLeaveDependenciesTx(tx, ctx.tenantId, [nominatedEmployment], { configuration: true });
    }
    const req = await (async () => {
      try {
        const [row] = await tx.select().from(resignationRequest).where(eq(resignationRequest.id, p.requestId))
          .limit(1).for('update', { noWait: true });
        return row;
      } catch {
        throw new ResignationError('That resignation is busy; review it again.');
      }
    })();
    if (req && nominatedEmployment && req.employmentId !== nominatedEmployment) {
      throw new ResignationError('That resignation changed; review it again.');
    }
    if (!req) throw new ResignationError('Resignation not found (or not visible).');
    if (req.status !== 'pending') throw new ResignationError(`This resignation is already ${req.status}.`);
    if(p.expectedLastWorkingDay!==undefined&&p.expectedLastWorkingDay!==req.lastWorkingDay)throw new ResignationError('That resignation changed; review it again.');
    const [managed]=await tx.execute<{managed:boolean;allowed:boolean}>(sql`select app.resignation_request_is_managed(${req.id}::uuid) as managed,app.resignation_managed_clearance_ready(${req.id}::uuid) as allowed`);
    if(managed.managed&&(!managed.allowed||p.decision!=='accepted'))throw new ResignationError('Managed resignations record termination only after completed clearance and posting approval.');
    await assertResignationDecisionAuthorityTx(tx,ctx,req.employmentId);

    if (p.decision === 'accepted') {
      // Prepare only the actual pending request's fixed consequence under fresh decision authority.
      // SQL requires acceptance and both immutable events in this same transaction before commit.
      await tx.execute(sql`select app.access_prepare_resignation_termination(${req.id}::uuid)`);
      // A resignation is a voluntary termination — reuse the single termination path, same tx.
      await terminateEmploymentTx(tx, ctx, {
        employmentId: req.employmentId,
        terminationDate: req.lastWorkingDay,
        terminationType: 'voluntary',
        terminationReason: req.reason ?? 'Resignation',
      });

      // ADR-0069: freeze + calculate Annual Leave encashment in the SAME tx. "As of resignation approval
      // date" (the request's own wording) — i.e. today, when this decision is being recorded. Silent
      // no-op when the company's policy is off/absent, autoFreeze is off, or the tenant has no ANNUAL
      // leave type — a resignation approval must never fail because of this feature (ADR-0069 §7).
      const [emp] = await tx.select({ companyId: employment.companyId }).from(employment).where(eq(employment.id, req.employmentId)).limit(1);
      if (emp) {
        await freezeOnResignationApprovalTx(tx, ctx, {
          employmentId: req.employmentId,
          companyId: emp.companyId,
          resignationRequestId: req.id,
          asOf: todayInKualaLumpur(),
        });
      }
    }

    await tx
      .update(resignationRequest)
      .set({ status: p.decision, decidedByEmploymentId: p.deciderEmploymentId ?? null, decidedAt: sql`now()` })
      .where(eq(resignationRequest.id, req.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'resignation',
      aggregateId: req.id,
      eventType: `resignation.${p.decision}`,
      actor: actorOf(ctx),
      subjectEmploymentId: req.employmentId,
      payload: { decision: p.decision, lastWorkingDay: req.lastWorkingDay, deciderEmploymentId: p.deciderEmploymentId ?? null },
    });
    return { status: p.decision };
  };
  return outerTx?run(outerTx):withTenant(ctx,run);
}

/** Admin inbox — pending resignations, RLS-scoped. Recent first. `asHr`: only the employees whose HR the caller is, for a
 *  list with decide buttons (a manager who is HR of another company also sees their own team's). */
export function listResignationRequests(
  ctx: SessionContext,
  opts: { status?: 'pending' | 'accepted' | 'rejected' | 'withdrawn';requestId?:string;asHr?:boolean } = {},
) {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({
        id: resignationRequest.id,
        employmentId: resignationRequest.employmentId,
        personId: resignationRequest.personId,
        employee: person.fullName,
        employeeCode: employment.employeeCode,
        lastWorkingDay: resignationRequest.lastWorkingDay,
        reason: resignationRequest.reason,
        status: resignationRequest.status,
        createdAt: resignationRequest.createdAt,
      })
      .from(resignationRequest)
      .innerJoin(employment, eq(employment.id, resignationRequest.employmentId))
      .innerJoin(person, eq(person.id, resignationRequest.personId))
      .where(and(sql`not app.resignation_request_is_managed(${resignationRequest.id})`,opts.status ? eq(resignationRequest.status, opts.status) : undefined,opts.requestId?eq(resignationRequest.id,opts.requestId):undefined,
        opts.asHr?administersCompanyWhere(ctx,sql`${employment.companyId}`):undefined))
      .orderBy(desc(resignationRequest.createdAt))
      .limit(100);
    // #42cff598: batch-fetch each request's attachments (metadata only) in one query so the inbox can
    // render a "View document" link per file. Same RLS transaction, so only visible files come back.
    const ids = rows.map((r) => r.id);
    const atts =
      ids.length === 0
        ? []
        : await tx
            .select({
              id: resignationRequestAttachment.id,
              resignationRequestId: resignationRequestAttachment.resignationRequestId,
              fileName: resignationRequestAttachment.fileName,
              mimeType: resignationRequestAttachment.mimeType,
            })
            .from(resignationRequestAttachment)
            .where(inArray(resignationRequestAttachment.resignationRequestId, ids))
            .orderBy(desc(resignationRequestAttachment.createdAt));
    const byRequest = new Map<string, { id: string; fileName: string; mimeType: string }[]>();
    for (const a of atts) {
      const list = byRequest.get(a.resignationRequestId) ?? [];
      list.push({ id: a.id, fileName: a.fileName, mimeType: a.mimeType });
      byRequest.set(a.resignationRequestId, list);
    }
    return rows.map((r) => ({ ...r, documents: byRequest.get(r.id) ?? [] }));
  });
}

/** The caller's own most-recent resignation (the /me status + withdraw control). */
export function myResignation(ctx: SessionContext, employmentId: string) {
  return withTenant(ctx, async (tx) => {
    if(!ctx.personId)return null;
    const [row] = await tx
      .select({
        id: resignationRequest.id,
        lastWorkingDay: resignationRequest.lastWorkingDay,
        reason: resignationRequest.reason,
        status: resignationRequest.status,
        createdAt: resignationRequest.createdAt,
      })
      .from(resignationRequest)
      .where(and(sql`not app.resignation_request_is_managed(${resignationRequest.id})`,ownPersonPredicate(ctx),eq(resignationRequest.personId,ctx.personId),eq(resignationRequest.employmentId, employmentId)))
      .orderBy(desc(resignationRequest.createdAt))
      .limit(1);
    return row ?? null;
  });
}

// ── Resignation supporting documents (#42cff598, ADR-0042) ──
// Verbatim reuse of the leave-attachment stack retargeted to resignation_request: the same bytea side-table,
// the same validateLeaveDocument gate, and the same can_see_employment RLS (subject + manager + admin).

/** Attach a supporting document to a PENDING resignation. employment_id is denormalized from the request so
 *  the attachment's RLS matches the request (subject + manager + admin). Documents may only be added while
 *  the resignation is pending, mirroring the leave guard. */
export async function addResignationAttachment(
  ctx: SessionContext,
  p: { resignationRequestId: string; fileName: string; mimeType: string; content: Buffer },
): Promise<{ id: string }> {
  if (p.content.byteLength === 0) throw new ResignationError('Empty file');
  return withTenant(ctx, async (tx) => {
    const [req] = await tx
      .select({ employmentId: resignationRequest.employmentId, status: resignationRequest.status })
      .from(resignationRequest)
      .where(eq(resignationRequest.id, p.resignationRequestId))
      .limit(1);
    if (!req) throw new ResignationError('Resignation not found (or not visible).');
    if (req.status !== 'pending') throw new ResignationError('Documents can only be added while the resignation is pending.');
    // Defence-in-depth: the /me action already validates before submitResignation commits (so a bad file
    // never leaves an orphan pending resignation); this re-checks for any other caller. Reuses the leave
    // gate + its typed errors — no new MIME/size list here.
    validateLeaveDocument(
      { allowedMimeTypes: RESIGNATION_DOC_MIME_TYPES, maxDocBytes: RESIGNATION_DOC_MAX_BYTES },
      { mimeType: p.mimeType, sizeBytes: p.content.byteLength },
    );
    const [row] = await tx
      .insert(resignationRequestAttachment)
      .values({
        tenantId: ctx.tenantId,
        resignationRequestId: p.resignationRequestId,
        employmentId: req.employmentId,
        content: p.content,
        fileName: p.fileName,
        mimeType: p.mimeType,
        sizeBytes: p.content.byteLength,
        uploadedByUserId: ctx.userId ?? null,
      })
      .returning({ id: resignationRequestAttachment.id });
    // SUBSTRATE: a new state-changing write — the DomainEvent is mandatory.
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'resignation',
      aggregateId: p.resignationRequestId,
      eventType: 'resignation.document.attached',
      actor: actorOf(ctx),
      subjectEmploymentId: req.employmentId,
      payload: { fileName: p.fileName, sizeBytes: p.content.byteLength },
    });
    return { id: row.id };
  });
}

/** List a resignation's attachments (metadata only, no content) so the approvals inbox can render one
 *  link per file. Read-only, RLS-scoped (subject + manager + admin) — no event. */
export function listResignationAttachments(
  ctx: SessionContext,
  resignationRequestId: string,
): Promise<{ id: string; fileName: string; mimeType: string; sizeBytes: number }[]> {
  return withTenant(ctx, (tx) =>
    tx
      .select({
        id: resignationRequestAttachment.id,
        fileName: resignationRequestAttachment.fileName,
        mimeType: resignationRequestAttachment.mimeType,
        sizeBytes: resignationRequestAttachment.sizeBytes,
      })
      .from(resignationRequestAttachment)
      .where(eq(resignationRequestAttachment.resignationRequestId, resignationRequestId))
      .orderBy(desc(resignationRequestAttachment.createdAt)),
  );
}

/** Stream one resignation attachment by its own id. Runs under RLS (subject + manager + admin via
 *  can_see_employment). Read-only — no event. */
export async function getResignationAttachmentById(
  ctx: SessionContext,
  attachmentId: string,
): Promise<{ content: Buffer; fileName: string; mimeType: string } | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        content: resignationRequestAttachment.content,
        fileName: resignationRequestAttachment.fileName,
        mimeType: resignationRequestAttachment.mimeType,
      })
      .from(resignationRequestAttachment)
      .where(eq(resignationRequestAttachment.id, attachmentId))
      .limit(1);
    return row ? { content: row.content as Buffer, fileName: row.fileName, mimeType: row.mimeType } : null;
  });
}


function pendingResignationHeadersQuery(tx:Tx,ctx:SessionContext,companyIds?:string[]){
  return tx.select({id:resignationRequest.id,employmentId:resignationRequest.employmentId,
      personId:resignationRequest.personId,employee:person.fullName,createdAt:resignationRequest.createdAt,companyId:employment.companyId})
      .from(resignationRequest)
      .innerJoin(employment,and(eq(employment.id,resignationRequest.employmentId),eq(employment.tenantId,resignationRequest.tenantId)))
      .leftJoin(person,and(eq(person.id,resignationRequest.personId),eq(person.tenantId,resignationRequest.tenantId)))
      .where(and(sql`not app.resignation_request_is_managed(${resignationRequest.id})`,eq(resignationRequest.tenantId,ctx.tenantId),eq(resignationRequest.status,'pending'),
        sql`NOT app.is_self_person(${resignationRequest.personId})`,companyIds===undefined?undefined:inArray(employment.companyId,companyIds)))
      .orderBy(desc(resignationRequest.createdAt),resignationRequest.id);
}

export function pendingResignationCandidatesExistSql(tx:Tx,ctx:SessionContext,companyIds?:string[]){
  return sql<boolean>`exists (${pendingResignationHeadersQuery(tx,ctx,companyIds).getSQL()})`;
}
/** pendingResignationTaskMetadata(ctx, companyIds) in one statement for the account task read (core/account-task-bundle.ts):
 * the owner's header query unchanged, kept where assertResignationDecisionAuthorityTx returns: assertCanDecide (canDecideSql,
 * no task scope, as the owner calls it), then an admin role that covers the employee. Both of its throws are refusals the owner skips, so every
 * header is decided exactly here; without an admin role every header is refused whatever assertCanDecide answers (its
 * statements read rows and a definer function, none of which can fail). jsonb array of the owner's rows in its order. */
export function pendingResignationTaskBundleSql(tx:Tx,ctx:SessionContext,companyIds?:string[],caller?:TaskCallerSql):SQL{
  const administers=administersCompanySql(ctx,sql`resignation_header.company_id`,caller);
  return sql`(select coalesce(jsonb_agg(jsonb_build_object('id',resignation_header.id,'employmentId',resignation_header.employment_id,
     'personId',resignation_header.person_id,'employee',resignation_header.employee,'createdAt',resignation_header.created_at)
     order by resignation_header.created_at desc,resignation_header.id) filter(where decided.allowed),'[]'::jsonb)
   from (${pendingResignationHeadersQuery(tx,ctx,companyIds).getSQL()}) as resignation_header(id,employment_id,person_id,employee,created_at,company_id)
   cross join lateral (select ${administers===false?sql`false`:sql`${administers===true?sql``:sql`${administers} and `}${canDecideSql(ctx,sql`resignation_header.employment_id`,administers,undefined,undefined,caller)}`} as allowed) decided)`;
}
type BundleResignationRow={id:string;employmentId:string;personId:string;employee:string|null;createdAt:string};
/** The resignation section's owner result. */
export function pendingResignationTasksFromBundle(value:unknown):AssignedApprovalMetadata[]{
  return (value as BundleResignationRow[]).map(row=>({id:row.id,employmentId:row.employmentId,personId:row.personId,employee:row.employee,createdAt:new Date(row.createdAt)}));
}

export function pendingResignationTaskMetadata(ctx:SessionContext,companyIds?:string[]):Promise<AssignedApprovalMetadata[]>{
  return withTenant(ctx,async tx=>{
    await assertAssignedWorkPrincipalTx(tx,ctx);
    const rows=await pendingResignationHeadersQuery(tx,ctx,companyIds);
    const standing=await adminStandingsTx(tx,ctx,rows.map(row=>row.employmentId)),result:AssignedApprovalMetadata[]=[];
    for(const {companyId:_,...row} of rows){
      try{await assertResignationDecisionAuthorityTx(tx,ctx,row.employmentId,standing(row.employmentId));result.push(row);}
      catch(error){
        if(isApprovalDecisionRefusal(error,'resignation'))continue;
        if(error instanceof ResignationError&&error.message==='Only an admin can decide a resignation.')continue;
        throw error;
      }
    }
    return result;
  });
}


/** HR of the employee's company decides: an HR role counts only in the companies it was given for. */
async function assertResignationDecisionAuthorityTx(tx:Tx,ctx:SessionContext,employmentId:string,known?:AdminStanding){
  const standing=known??await adminStandingTx(tx,ctx,employmentId);
  await assertCanDecide(tx,ctx,employmentId,'resignation',undefined,standing);
  if(!standing.admin){
    throw new ResignationError('Only an admin can decide a resignation.');
  }
}
