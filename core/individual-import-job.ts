import {createHash} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import {withTenant, type SessionContext} from '../db/client';
import {appendEvent, actorOf} from '../db/events';
import {isAdmin} from '../lib/authz-model';
import {INDIVIDUAL_IMPORT_MAX_BYTES, type IndividualImportJob} from '../lib/individual-import-job';
import type {IndividualImportMethod} from '../lib/payroll-txn-import-schema';
import {IndividualImportError} from './individual-txn-import';
import {creatorOf, resolveImportActors} from './import-actor-label';

const uuid = z.uuid();
// 0ec0ee00 — counts come from the attempt's summary columns; a preview or inline outcome array is read only for an
// attempt confirmed before stage 2 (at most 2,000 rows). A batch reverted before stage 2 kept its queue state.
const metadata = sql`job.id, job.source_name, job.created_by, job.created_at, job.started_at, job.finished_at,
  job.attempt_id, case when job.state = 'completed' and attempt.state = 'reverted' then 'reverted' else job.state end as state,
  job.processed, job.error, job.method,
  job.confirmed_at, job.import_started_at, job.cancel_requested_at, job.cancel_requested_by, job.cancelled_at, job.metrics,
  coalesce(attempt.total_rows, (attempt.preview->>'total')::int, 0) as total,
  case when attempt.state = 'importing' then (select count(*)::int from payroll_txn_import_outcome o where o.attempt_id = attempt.id and o.state = 'imported')
    else coalesce(attempt.written, 0) end as written,
  coalesce(attempt.reverted_count, 0) as reverted_rows,
  case when attempt.state is null or attempt.state = 'validated' then coalesce(attempt.invalid_rows, (attempt.preview->>'invalid')::int, 0)
    when attempt.state = 'importing' then (select count(*)::int from payroll_txn_import_outcome o where o.attempt_id = attempt.id and o.state <> 'imported')
    when attempt.processed > 0 then attempt.processed - attempt.written
    else jsonb_array_length(attempt.outcomes) - attempt.written end as failed_rows`;
const jobWithAttempt = sql`payroll_individual_import_job job
  left join payroll_txn_import_attempt attempt on attempt.id = job.attempt_id`;
const selection = (ids: string[]) => sql`job.company_ids <@ ${JSON.stringify(ids)}::jsonb`;

export async function submitIndividualImportJob(ctx: SessionContext, input: {
  id: string; name: string; content: Buffer; scopeIds: string[];
}) {
  // 6e53dd5f — one template: the layout is read from the file by the worker, which records it on the job. Until then the
  // job is recorded as One Total for the Month, the template offered.
  const method: IndividualImportMethod = 'monthly';
  if (!uuid.safeParse(input.id).success) throw new IndividualImportError('operationChanged');
  if (!ctx.userId || ctx.agent || !isAdmin(ctx) || !input.scopeIds.length) throw new IndividualImportError('importAccessDenied');
  if (!input.name.toLowerCase().endsWith('.xlsx') || input.name.length > 255) throw new IndividualImportError('invalidFormat');
  if (input.content.length > INDIVIDUAL_IMPORT_MAX_BYTES) throw new IndividualImportError('fileTooLarge');
  if (!input.content.length) throw new IndividualImportError('emptyFile');
  const hash = createHash('sha256').update(input.content).digest('hex');
  const companyIds = [...new Set(input.scopeIds)].sort();
  return withTenant(ctx, async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'individual-import:' + ctx.tenantId + ':' + ctx.userId}, 0))`);
    const [existing] = await tx.execute<{same: boolean}>(sql`
      select created_by = ${ctx.userId}::uuid and source_hash = ${hash}
        and company_ids = ${JSON.stringify(companyIds)}::jsonb as same
      from payroll_individual_import_job where id = ${input.id}::uuid`);
    if (existing) {
      if (!existing.same) throw new IndividualImportError('operationChanged');
      return input.id;
    }
    const [limit] = await tx.execute<{count: number}>(sql`
      select count(*)::int as count from payroll_individual_import_job
      where created_by = ${ctx.userId}::uuid and state in ('pending', 'validating', 'confirmed', 'importing')`);
    if (limit.count >= 3) throw new IndividualImportError('queueFull');
    await tx.execute(sql`
      insert into payroll_individual_import_job
        (id, tenant_id, created_by, company_ids, context, source_name, source_hash, source, method, template_version)
      values (${input.id}::uuid, ${ctx.tenantId}::uuid, ${ctx.userId}::uuid, ${JSON.stringify(companyIds)}::jsonb,
        ${JSON.stringify({tenantId: ctx.tenantId, userId: ctx.userId, personId: ctx.personId, grants: ctx.grants, roles: ctx.roles})}::jsonb,
        ${input.name}, ${hash}, ${input.content}, ${method}, 2)`);
    return input.id;
  });
}

export async function readIndividualImportJob(ctx: SessionContext, id: string, scopeIds: string[]) {
  uuid.parse(id);
  return withTenant(ctx, async tx => {
    const [job] = await tx.execute<IndividualImportJob>(sql`
      select ${metadata} from ${jobWithAttempt} where job.id = ${id}::uuid and ${selection(scopeIds)}`);
    if (!job) return job;
    const actors = await resolveImportActors(tx, 'payroll_individual_job', [job.id]);
    return {...job, created_by_actor: creatorOf(actors, job.id)};
  });
}

export async function listIndividualImportJobs(ctx: SessionContext, scopeIds: string[], before?: {at: string; id: string}) {
  if (before) { z.iso.datetime().parse(before.at); uuid.parse(before.id); }
  return withTenant(ctx, async tx => {
    const jobs = [...await tx.execute<IndividualImportJob>(sql`
    select ${metadata} from ${jobWithAttempt} where ${selection(scopeIds)}
    ${before ? sql`and (job.created_at, job.id) < (${before.at}::timestamptz, ${before.id}::uuid)` : sql``}
    order by job.created_at desc, job.id desc limit 101`)];
    const actors = await resolveImportActors(tx, 'payroll_individual_job', jobs.map(job => job.id));
    return jobs.map(job => ({...job, created_by_actor: creatorOf(actors, job.id)}));
  });
}

export async function readIndividualImportWorkbook(ctx: SessionContext, id: string, scopeIds: string[]) {
  uuid.parse(id);
  return withTenant(ctx, async tx => {
    const [workbook] = await tx.execute<{source: Buffer; source_name: string}>(sql`
      select source, source_name from payroll_individual_import_job job where id = ${id}::uuid and ${selection(scopeIds)}`);
    return workbook;
  });
}

export async function queueIndividualImportConfirmation(ctx: SessionContext, id: string, scopeIds: string[]) {
  uuid.parse(id);
  return withTenant(ctx, async tx => {
    const [job] = await tx.execute<{id: string}>(sql`
      update payroll_individual_import_job job set state = 'confirmed'
      where id = ${id}::uuid and ${selection(scopeIds)} and state = 'ready' and cancel_requested_at is null
        and exists (select 1 from payroll_txn_import_attempt where id = attempt_id and (preview->>'valid')::int > 0)
      returning id`);
    return Boolean(job);
  });
}

/**
 * Board 3da1419c — Stop Import. Whoever can confirm a batch (its creator, in the batch's company scope) may ask a
 * queued or running batch to stop. The batch is read through its row security first (every company of the batch must
 * be administered, as for any read of it), then the bounded definer records the request once; the worker honours it
 * before its next write step (core/individual-import-worker.ts). Rows already imported stay; nothing else is written.
 * Returns 'requested', or 'already' when the request was made before; a finished batch refuses with cancelUnavailable.
 */
export async function requestIndividualImportCancel(ctx: SessionContext, id: string, scopeIds: string[]): Promise<'requested' | 'already'> {
  uuid.parse(id);
  if (!ctx.userId || ctx.agent || !isAdmin(ctx) || !scopeIds.length) throw new IndividualImportError('importAccessDenied');
  return withTenant(ctx, async tx => {
    const [job] = await tx.execute<{id: string; created_by: string; attempt_id: string | null; state: string}>(sql`
      select job.id, job.created_by, job.attempt_id, job.state from payroll_individual_import_job job
      where job.id = ${id}::uuid and ${selection(scopeIds)}`);
    if (!job || job.created_by !== ctx.userId) throw new IndividualImportError('importAccessDenied');
    const [r] = await tx.execute<{outcome: string}>(sql`select app.payroll_individual_import_request_cancel(${id}::uuid) as outcome`);
    const outcome = r?.outcome;
    if (outcome === 'final') throw new IndividualImportError('cancelUnavailable');
    if (outcome !== 'requested' && outcome !== 'already') throw new IndividualImportError('importAccessDenied');
    // The audit trail names who asked and when: on the batch's import attempt once there is one, else on the batch.
    if (outcome === 'requested') await appendEvent(tx, {tenantId: ctx.tenantId, aggregateType: 'payroll-txn-import', aggregateId: job.attempt_id ?? job.id,
      eventType: 'payroll.txn-import.cancelled', actor: actorOf(ctx), payload: {jobId: job.id, state: job.state}});
    return outcome;
  });
}
