import 'server-only';

import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { withTenant, type SessionContext, type Tx } from '../../db/client';
import { actorOf, appendEvent } from '../../db/events';
import { todayInKualaLumpur } from '../../lib/hr-date';
import { EgressError, outboundEgress, type EgressClient } from '../../lib/outbound/egress';
import { apiBatches, apiRecord, apiRecordId, type ApiRecord } from '../../lib/outbound/payload';
import { SignInError, sendSignedIn, testTokenStep, type CachedToken, type SignInSecrets, type TokenCache } from '../../lib/outbound/sign-in';
import { PERSONNEL_FIELDS } from '../../lib/personnel-field-registry';
import { enqueueBulkJobTx } from '../bulk-job';
import type { BulkJobHandler } from '../bulk-job-worker';
import { ApiBuilderError, lockedRowRefusalTx, assertApiPermissionTx, canonicalJson, sha256Hex } from './access';
import { actionVersionTx, type ActionVersion } from './actions';
import { connectionVersionTx, type ConnectionVersion } from './connections';
import { apiReadOnly, DATA_SLICE, listApiEmploymentIdsTx, planApiDataTx, readApiSliceTx, unreadableApiFields } from './data';
import { openBatchBody, readConnectionSecretsTx, sealBatchBody } from './secrets';

/**
 * Board 4972accf (API Builder, stage 1) — Test token, Send test and Run now.
 *
 * Nothing is sent from inside a database transaction: each step reads what it needs in a short transaction, sends
 * with no transaction open, then records the outcome in another short transaction.
 *  - Test token: the token step alone (OAuth 2.0 or custom token API). Shows only that it worked and when the token
 *    expires, never the token.
 *  - Send test: one batch of three made-up employees to the action's CURRENT version (approved or not), marked
 *    "test": true. No employee data is read or sent.
 *  - Run now: the APPROVED version with the APPROVED connection version, read and sent by the worker (bulk job kind
 *    api_delivery_run, lane "integration") as the person who pressed it. The run reads the employees once, seals the
 *    batches (kept only until the run ends), then sends them one by one. A batch the receiver accepts (2xx) is done; a
 *    batch it refuses ends the run (stage 1 has no automatic retry), and the run says which step failed: access, read,
 *    token or data. A batch interrupted mid-send is sent again with the same bytes and the same delivery id.
 * Run history is kept for 12 months (plan decision); a run's sealed bodies are removed when it ends.
 */
export const API_DELIVERY_RUN_KIND = 'api_delivery_run';
/** A run still queued or running after this long is treated as abandoned (its job ended without recording it). */
export const STALE_RUN_MS = 6 * 60 * 60 * 1000;
const BODY_HOLD_MS = 24 * 60 * 60 * 1000;

export type RunFailureStep = 'access' | 'read' | 'token' | 'data';
export type DeliveryOutcome = { accepted: boolean; status: number | null; reason: string; step: RunFailureStep | null };

/** Tokens are kept in this process only, per connection version and secret set (a replaced secret starts afresh). */
const tokens = new Map<string, CachedToken>();
function memoryTokenCache(key: string): TokenCache {
  return {
    get: async () => tokens.get(key) ?? null,
    put: async token => { tokens.set(key, token); if (tokens.size > 500) tokens.delete(tokens.keys().next().value!); },
    discard: async () => { tokens.delete(key); },
  };
}
const tokenKey = (tenantId: string, connection: ConnectionVersion, secrets: SignInSecrets) =>
  `${tenantId}:${connection.id}:${sha256Hex(canonicalJson(secrets))}`;

/** Send one body to the action's address with the connection's sign-in; never throws for a receiver's answer. */
export async function deliverBody(options: {
  client?: EgressClient; tenantId: string; connection: ConnectionVersion; secrets: SignInSecrets; action: Pick<ActionVersion, 'method' | 'path' | 'headers'>;
  body: string; deliveryId: string;
}): Promise<DeliveryOutcome> {
  const key = tokenKey(options.tenantId, options.connection, options.secrets);
  try {
    const { reply } = await sendSignedIn({
      client: options.client ?? outboundEgress, connectionKey: key, settings: options.connection.signIn, secrets: options.secrets,
      cache: memoryTokenCache(key),
      request: {
        url: options.connection.baseUrl + options.action.path, method: options.action.method,
        headers: [...options.action.headers.map(header => [header.name, header.value] as const), ['X-Delivery-Id', options.deliveryId] as const],
        body: options.body, contentType: 'application/json',
      },
    });
    const accepted = reply.status >= 200 && reply.status < 300;
    return { accepted, status: reply.status, reason: accepted ? 'accepted' : `http_${reply.status}`, step: accepted ? null : 'data' };
  } catch (error) {
    if (error instanceof SignInError) {
      const reason = error.code === 'egress' ? `${error.step === 'token' ? 'token' : 'send'}_${error.egress}` : error.code;
      return { accepted: false, status: error.status, reason, step: error.step === 'token' ? 'token' : 'data' };
    }
    if (error instanceof EgressError) return { accepted: false, status: null, reason: `send_${error.code}`, step: 'data' };
    throw error;
  }
}

async function managedConnectionTx(tx: Tx, ctx: SessionContext, connectionId: string) {
  const [row] = await tx.execute<{ company_ids: string[]; current_version_id: string; archived_at: Date | null }>(sql`
    select company_ids, current_version_id, archived_at from api_connection where id = ${connectionId}::uuid`);
  if (!row) throw new ApiBuilderError('not_found');
  if (row.archived_at) throw new ApiBuilderError('connection_archived');
  await assertApiPermissionTx(tx, ctx, 'integration.api_manage', row.company_ids);
  return { version: await connectionVersionTx(tx, row.current_version_id), secrets: await readConnectionSecretsTx(tx, ctx.tenantId, connectionId) };
}

export type TokenTestResult = { ok: true; expiresAt: Date } | { ok: false; reason: string; status: number | null } | { ok: 'not_needed' };

/** "Test token" on a connection's current version and secrets. */
export async function testConnectionToken(ctx: SessionContext, connectionId: string, client: EgressClient = outboundEgress): Promise<TokenTestResult> {
  const { version, secrets } = await withTenant(ctx, tx => managedConnectionTx(tx, ctx, connectionId));
  let result: TokenTestResult;
  if (version.signIn.kind !== 'oauth2' && version.signIn.kind !== 'custom') result = { ok: 'not_needed' };
  else {
    try { result = { ok: true, ...(await testTokenStep(client, version.signIn, secrets)) }; } catch (error) {
      if (!(error instanceof SignInError)) throw error;
      result = { ok: false, reason: error.code === 'egress' ? `token_${error.egress}` : error.code, status: error.status };
    }
  }
  await withTenant(ctx, tx => appendEvent(tx, {
    tenantId: ctx.tenantId, aggregateType: 'api-connection', aggregateId: connectionId, eventType: 'api-connection.token-tested', actor: actorOf(ctx),
    payload: { version: version.versionNo, ok: result.ok, reason: result.ok === false ? result.reason : null, status: result.ok === false ? result.status : null },
  }));
  return result;
}

const fieldType = new Map(PERSONNEL_FIELDS.map(field => [field.id, field.type]));
/** Three made-up employees with the action's own field names (no employee is read). */
export function sampleRecords(salt: string, fields: readonly { id: string; key: string }[]): ApiRecord[] {
  return [1, 2, 3].map(n => {
    const cells = new Map(fields.map(field => {
      const type = fieldType.get(field.id);
      const value = type === 'date' ? `2026-0${n}-15` : type === 'number' || type === 'currency' ? n : `Sample ${field.key} ${n}`;
      return [field.id, { value }];
    }));
    return apiRecord(apiRecordId(salt, `sample-${n}`), fields, cells);
  });
}

export type RunSummary = {
  id: string; actionId: string; actionName: string; kind: 'run_now' | 'test'; state: 'queued' | 'running' | 'succeeded' | 'partial' | 'failed';
  startedBy: string; records: number; batches: number; acceptedBatches: number; failedStep: RunFailureStep | null; reason: string | null;
  statusCode: number | null; createdAt: Date; finishedAt: Date | null; actionVersionId: string; connectionVersionId: string;
};

/** "Send test": three made-up employees to the current version, one batch, recorded as a test run. */
export async function sendTest(ctx: SessionContext, actionId: string, client: EgressClient = outboundEgress): Promise<RunSummary> {
  const prepared = await withTenant(ctx, async tx => {
    const [row] = await tx.execute<{ name: string; company_ids: string[]; current_version_id: string; record_salt: string; deleted_at: Date | null }>(sql`
      select name, company_ids, current_version_id, record_salt, deleted_at from api_action where id = ${actionId}::uuid`);
    if (!row || row.deleted_at) throw new ApiBuilderError('not_found');
    const version = await actionVersionTx(tx, row.current_version_id);
    await assertApiPermissionTx(tx, ctx, 'integration.api_manage', [...new Set([...row.company_ids, ...version.companyIds])]);
    const { version: connection, secrets } = await managedConnectionTx(tx, ctx, version.connectionId);
    const [run] = await tx.execute<{ id: string }>(sql`
      insert into api_run(tenant_id, action_id, action_version_id, connection_version_id, company_ids, kind, started_by, state, records, batches, started_at)
      values (${ctx.tenantId}::uuid, ${actionId}::uuid, ${version.id}::uuid, ${connection.id}::uuid, ${`{${version.companyIds.join(',')}}`}::uuid[], 'test',
        ${ctx.userId}::uuid, 'running', 3, 1, now()) returning id`);
    return { run: run.id, name: row.name, salt: row.record_salt, version, connection, secrets };
  });
  const [batch] = apiBatches({ runId: prepared.run, dataset: 'employees', test: true, mode: 'all', sentAt: new Date(), shape: prepared.version.shape,
    records: sampleRecords(prepared.salt, prepared.version.fields) });
  const outcome = await deliverBody({ client, tenantId: ctx.tenantId, connection: prepared.connection, secrets: prepared.secrets, action: prepared.version, body: batch.body, deliveryId: batch.deliveryId });
  return withTenant(ctx, async tx => {
    await tx.execute(sql`insert into api_run_batch(run_id, batch_no, tenant_id, delivery_id, records, state, attempts, status_code, reason_code, sent_at)
      values (${prepared.run}::uuid, 1, ${ctx.tenantId}::uuid, ${batch.deliveryId}::uuid, ${batch.records}, ${outcome.accepted ? 'accepted' : 'failed'}, 1, ${outcome.status}, ${outcome.reason}, now())`);
    await tx.execute(sql`update api_run set state = ${outcome.accepted ? 'succeeded' : 'failed'}, accepted_batches = ${outcome.accepted ? 1 : 0},
      failed_step = ${outcome.step}, reason_code = ${outcome.accepted ? null : outcome.reason}, status_code = ${outcome.status}, finished_at = now() where id = ${prepared.run}::uuid`);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'api-action', aggregateId: actionId, eventType: 'api-action.test-sent', actor: actorOf(ctx),
      payload: { runId: prepared.run, version: prepared.version.versionNo, connectionVersion: prepared.connection.versionNo, accepted: outcome.accepted, status: outcome.status, reason: outcome.reason },
    });
    return readRunTx(tx, prepared.run);
  });
}

/** Runs still marked active long after their job must have ended are closed as abandoned (by any manager). */
async function closeAbandonedRunsTx(tx: Tx, actionId: string) {
  const closed = await tx.execute<{ id: string }>(sql`update api_run set state = 'failed', failed_step = coalesce(failed_step, 'data'), reason_code = 'abandoned', finished_at = now()
    where action_id = ${actionId}::uuid and kind = 'run_now' and state in ('queued', 'running') and created_at < now() - make_interval(secs => ${STALE_RUN_MS / 1000})
    returning id`);
  // Its held bodies go with it, as when a run ends normally.
  if (closed.length) await tx.execute(sql`update api_run_batch set sealed_body = null, sealed_until = null
    where run_id = any(${`{${Array.from(closed).map(row => row.id).join(',')}}`}::uuid[]) and sealed_body is not null`);
}

const isUniqueViolation = (error: unknown) => (error as { code?: string })?.code === '23505' || (error as { cause?: { code?: string } })?.cause?.code === '23505';

/** "Run now": queue the approved version for the worker, as the person who pressed it. */
export async function runNow(ctx: SessionContext, actionId: string): Promise<{ runId: string }> {
  const approved = await apiReadOnly(ctx, async tx => {
    const [row] = await tx.execute<{ approved_version_id: string | null; deleted_at: Date | null; paused_at: Date | null }>(sql`
      select approved_version_id, deleted_at, paused_at from api_action where id = ${actionId}::uuid`);
    if (!row || row.deleted_at) throw new ApiBuilderError('not_found');
    if (!row.approved_version_id) throw new ApiBuilderError('no_approved_version');
    if (row.paused_at) throw new ApiBuilderError('paused');
    return actionVersionTx(tx, row.approved_version_id);
  });
  // The presser must be able to read every chosen field in every company, exactly as the saver had to.
  const unreadable = await unreadableApiFields(ctx, approved.companyIds, approved.fields, todayInKualaLumpur());
  if (unreadable.length) throw new ApiBuilderError('field_access', unreadable.join(','));
  try {
    return await withTenant(ctx, async tx => {
      const [row] = await tx.execute<{ approved_version_id: string | null; approved_connection_version_id: string | null; deleted_at: Date | null }>(sql`
        select approved_version_id, approved_connection_version_id, deleted_at from api_action where id = ${actionId}::uuid for update`);
      if (!row) throw await lockedRowRefusalTx(tx, ctx, 'action', actionId, 'integration.api_manage');
      if (row.deleted_at) throw new ApiBuilderError('not_found');
      if (row.approved_version_id !== approved.id || !row.approved_connection_version_id) throw new ApiBuilderError('stale');
      await assertApiPermissionTx(tx, ctx, 'integration.api_manage', approved.companyIds);
      await closeAbandonedRunsTx(tx, actionId);
      const [run] = await tx.execute<{ id: string }>(sql`
        insert into api_run(tenant_id, action_id, action_version_id, connection_version_id, company_ids, kind, started_by)
        values (${ctx.tenantId}::uuid, ${actionId}::uuid, ${approved.id}::uuid, ${row.approved_connection_version_id}::uuid,
          ${`{${approved.companyIds.join(',')}}`}::uuid[], 'run_now', ${ctx.userId}::uuid) returning id`);
      const { row: job } = await enqueueBulkJobTx(tx, ctx, { kind: API_DELIVERY_RUN_KIND, companyIds: approved.companyIds, input: { runId: run.id } });
      await tx.execute(sql`update api_run set bulk_job_id = ${job.id}::uuid where id = ${run.id}::uuid`);
      await appendEvent(tx, {
        tenantId: ctx.tenantId, aggregateType: 'api-action', aggregateId: actionId, eventType: 'api-action.run-started', actor: actorOf(ctx),
        payload: { runId: run.id, version: approved.versionNo },
      });
      return { runId: run.id };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiBuilderError('run_active');
    throw error;
  }
}

type RunRow = {
  id: string; action_id: string; action_name: string; kind: RunSummary['kind']; state: RunSummary['state']; started_by: string; records: number; batches: number;
  accepted_batches: number; failed_step: RunFailureStep | null; reason_code: string | null; status_code: number | null; created_at: Date | string;
  finished_at: Date | string | null; action_version_id: string; connection_version_id: string;
};
const runOf = (row: RunRow): RunSummary => ({
  id: row.id, actionId: row.action_id, actionName: row.action_name, kind: row.kind, state: row.state, startedBy: row.started_by, records: row.records,
  batches: row.batches, acceptedBatches: row.accepted_batches, failedStep: row.failed_step, reason: row.reason_code, statusCode: row.status_code,
  createdAt: new Date(row.created_at), finishedAt: row.finished_at === null ? null : new Date(row.finished_at),
  actionVersionId: row.action_version_id, connectionVersionId: row.connection_version_id,
});

export async function readRunTx(tx: Tx, runId: string): Promise<RunSummary> {
  const [row] = await tx.execute<RunRow>(sql`select r.*, a.name as action_name from api_run r join api_action a on a.id = r.action_id where r.id = ${runId}::uuid`);
  if (!row) throw new ApiBuilderError('not_found');
  return runOf(row);
}

export type RunBatch = { batch: number; deliveryId: string; records: number; state: 'pending' | 'accepted' | 'failed'; attempts: number; statusCode: number | null; reason: string | null; sentAt: Date | null };

export async function readRun(ctx: SessionContext, runId: string): Promise<RunSummary & { batchList: RunBatch[] }> {
  return withTenant(ctx, async tx => {
    const run = await readRunTx(tx, runId);
    const batches = await tx.execute<{ batch_no: number; delivery_id: string; records: number; state: RunBatch['state']; attempts: number; status_code: number | null; reason_code: string | null; sent_at: Date | string | null }>(sql`
      select batch_no, delivery_id, records, state, attempts, status_code, reason_code, sent_at from api_run_batch where run_id = ${runId}::uuid order by batch_no limit 2000`);
    return { ...run, batchList: Array.from(batches).map(row => ({ batch: row.batch_no, deliveryId: row.delivery_id, records: row.records, state: row.state, attempts: row.attempts,
      statusCode: row.status_code, reason: row.reason_code, sentAt: row.sent_at === null ? null : new Date(row.sent_at) })) };
  }, { readOnlySnapshot: true });
}

/** Run history the viewer may see, newest first; keyset paging by (created_at, id). */
export async function listRuns(ctx: SessionContext, options: { actionId?: string; before?: { createdAt: Date; id: string }; limit?: number } = {}): Promise<RunSummary[]> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  return withTenant(ctx, async tx => Array.from(await tx.execute<RunRow>(sql`
    select r.*, a.name as action_name from api_run r join api_action a on a.id = r.action_id
    where ${options.actionId ? sql`r.action_id = ${options.actionId}::uuid` : sql`true`}
      and ${options.before ? sql`(r.created_at, r.id) < (${options.before.createdAt.toISOString()}::timestamptz, ${options.before.id}::uuid)` : sql`true`}
    order by r.created_at desc, r.id desc limit ${limit}`)).map(runOf), { readOnlySnapshot: true });
}

// ---------------------------------------------------------------------------------------------------------------
// The worker.

const runInput = z.object({ runId: z.string().uuid() }).strict();

type RunState = { run: RunSummary; companyIds: string[]; salt: string; tenantId: string };
async function runStateTx(tx: Tx, runId: string): Promise<RunState> {
  const [row] = await tx.execute<RunRow & { company_ids: string[]; record_salt: string; tenant_id: string }>(sql`
    select r.*, a.name as action_name, a.record_salt from api_run r join api_action a on a.id = r.action_id where r.id = ${runId}::uuid`);
  if (!row) throw new ApiBuilderError('not_found');
  return { run: runOf(row), companyIds: row.company_ids, salt: row.record_salt, tenantId: row.tenant_id };
}

/** End the run: record why, and drop every sealed body it still holds. */
async function finishRunTx(tx: Tx, runId: string, failure: { step: RunFailureStep; reason: string; status?: number | null } | null) {
  await tx.execute(sql`update api_run_batch set sealed_body = null, sealed_until = null where run_id = ${runId}::uuid and sealed_body is not null`);
  await tx.execute(sql`update api_run set
      state = case when ${failure === null} then 'succeeded' when accepted_batches > 0 then 'partial' else 'failed' end,
      failed_step = ${failure?.step ?? null}, reason_code = ${failure?.reason ?? null}, status_code = coalesce(${failure?.status ?? null}::int, status_code),
      started_at = coalesce(started_at, now()), finished_at = now()
    where id = ${runId}::uuid and finished_at is null`);
}

class RunStop extends Error { constructor(readonly step: RunFailureStep, readonly reason: string) { super(reason); } }

/** Read every employee once and seal the batches (the run's first unit). */
async function readAndSeal(ctx: SessionContext, state: RunState, unit: Parameters<NonNullable<BulkJobHandler['finalize']>>[2]) {
  const today = todayInKualaLumpur();
  const action = await apiReadOnly(ctx, async tx => {
    const [current] = await tx.execute<{ approved_version_id: string | null; approved_connection_version_id: string | null; deleted_at: Date | null }>(sql`
      select approved_version_id, approved_connection_version_id, deleted_at from api_action where id = ${state.run.actionId}::uuid`);
    if (!current || current.deleted_at || current.approved_version_id !== state.run.actionVersionId || current.approved_connection_version_id !== state.run.connectionVersionId)
      throw new RunStop('access', 'approval_changed');
    return actionVersionTx(tx, state.run.actionVersionId);
  });
  let plan, ids: string[];
  try {
    ({ plan, ids } = await apiReadOnly(ctx, async tx => ({
      plan: await planApiDataTx(ctx, action.companyIds, action.fields, today, tx),
      ids: await listApiEmploymentIdsTx(tx, action.companyIds, action.population, today),
    })));
  } catch (error) {
    if (error instanceof ApiBuilderError && (error.code === 'field_access' || error.code === 'forbidden')) throw new RunStop('access', 'field_access');
    throw error;
  }
  const records: ApiRecord[] = [];
  for (let offset = 0; offset < ids.length; offset += DATA_SLICE) {
    const slice = ids.slice(offset, offset + DATA_SLICE);
    const cells = await apiReadOnly(ctx, tx => readApiSliceTx(ctx, plan, slice, tx));
    for (const id of slice) {
      const row = cells.get(id);
      if (row) records.push(apiRecord(apiRecordId(state.salt, id), action.fields, row));
    }
  }
  // The fields are still the reader's when the data is kept (a change of access while it was read ends the run).
  try { await apiReadOnly(ctx, tx => planApiDataTx(ctx, action.companyIds, action.fields, today, tx)); } catch { throw new RunStop('access', 'field_access'); }
  const batches = apiBatches({ runId: state.run.id, dataset: 'employees', test: false, mode: 'all', sentAt: new Date(), shape: action.shape, batchSize: action.batchSize, records });
  await withTenant(ctx, async tx => {
    await unit.fenceTx(tx);
    await assertApiPermissionTx(tx, ctx, 'integration.api_manage', state.companyIds);
    for (const batch of batches) {
      await tx.execute(sql`insert into api_run_batch(run_id, batch_no, tenant_id, delivery_id, records, sealed_body, sealed_until)
        values (${state.run.id}::uuid, ${batch.batch}, ${state.tenantId}::uuid, ${batch.deliveryId}::uuid, ${batch.records},
          ${sealBatchBody(state.tenantId, state.run.id, batch.batch, batch.body)}, now() + make_interval(secs => ${BODY_HOLD_MS / 1000}))`);
    }
    await tx.execute(sql`update api_run set state = 'running', records = ${records.length}, batches = ${batches.length}, started_at = now() where id = ${state.run.id}::uuid`);
    if (!batches.length) await finishRunTx(tx, state.run.id, null);
  });
}

/** Send the next batch (one per unit). Returns true when the run has ended. */
async function sendNext(ctx: SessionContext, state: RunState, unit: Parameters<NonNullable<BulkJobHandler['finalize']>>[2], client: EgressClient): Promise<boolean> {
  const next = await withTenant(ctx, async tx => {
    await assertApiPermissionTx(tx, ctx, 'integration.api_manage', state.companyIds);
    const [batch] = await tx.execute<{ batch_no: number; delivery_id: string; sealed_body: string | null }>(sql`
      select batch_no, delivery_id, case when sealed_until > now() then sealed_body end as sealed_body
      from api_run_batch where run_id = ${state.run.id}::uuid and state = 'pending' order by batch_no limit 1`);
    if (!batch) return null;
    const action = await actionVersionTx(tx, state.run.actionVersionId), connection = await connectionVersionTx(tx, state.run.connectionVersionId);
    if (connection.archived) throw new RunStop('access', 'connection_archived');
    return { batch, action, connection, secrets: await readConnectionSecretsTx(tx, state.tenantId, connection.connectionId) };
  });
  if (!next) {
    await withTenant(ctx, async tx => { await unit.fenceTx(tx); await finishRunTx(tx, state.run.id, null); });
    return true;
  }
  if (!next.batch.sealed_body) throw new RunStop('data', 'body_expired');
  const body = openBatchBody(state.tenantId, state.run.id, next.batch.batch_no, next.batch.sealed_body);
  const outcome = await deliverBody({ client, tenantId: state.tenantId, connection: next.connection, secrets: next.secrets, action: next.action, body, deliveryId: next.batch.delivery_id });
  await withTenant(ctx, async tx => {
    await unit.fenceTx(tx);
    await tx.execute(sql`update api_run_batch set state = ${outcome.accepted ? 'accepted' : 'failed'}, attempts = attempts + 1, status_code = ${outcome.status},
        reason_code = ${outcome.reason}, sent_at = now(), sealed_body = ${outcome.accepted ? null : sql`sealed_body`}, sealed_until = ${outcome.accepted ? null : sql`sealed_until`}
      where run_id = ${state.run.id}::uuid and batch_no = ${next.batch.batch_no}`);
    await tx.execute(sql`update api_run set accepted_batches = accepted_batches + ${outcome.accepted ? 1 : 0}, status_code = ${outcome.status} where id = ${state.run.id}::uuid`);
    if (!outcome.accepted) await finishRunTx(tx, state.run.id, { step: outcome.step ?? 'data', reason: outcome.reason, status: outcome.status });
  });
  return !outcome.accepted;
}

/** The worker's sender (replaced in tests by a client that reaches the local test receiver). */
let deliveryClient: EgressClient = outboundEgress;
export function setApiDeliveryClientForTests(client: EgressClient | null) { deliveryClient = client ?? outboundEgress; }

export const apiDeliveryRunJobHandler: BulkJobHandler = {
  kind: API_DELIVERY_RUN_KIND,
  mode: 'per-step',
  async prepare(ctx, job) {
    const { runId } = runInput.parse(job.input);
    await withTenant(ctx, async tx => {
      const state = await runStateTx(tx, runId);
      if (state.run.startedBy !== ctx.userId || state.run.kind !== 'run_now') throw new ApiBuilderError('forbidden');
      await assertApiPermissionTx(tx, ctx, 'integration.api_manage', state.companyIds);
    });
    return { steps: [], phase: 'sending' };
  },
  async applyStepTx() {
    throw new Error('An API Builder run has no import steps.');
  },
  async finalize(ctx, job, unit) {
    const { runId } = runInput.parse(job.input);
    const state = await withTenant(ctx, tx => runStateTx(tx, runId));
    const result = () => withTenant(ctx, tx => readRunTx(tx, runId)).then(run => ({
      result: { runId, state: run.state, records: run.records, batches: run.batches, acceptedBatches: run.acceptedBatches },
      counters: { records: run.records, batches: run.batches, accepted: run.acceptedBatches },
    }));
    if (state.run.finishedAt) return result();
    try {
      if (state.run.state === 'queued') { await readAndSeal(ctx, state, unit); return 'more'; }
      return (await sendNext(ctx, state, unit, deliveryClient)) ? result() : 'more';
    } catch (error) {
      const stop = error instanceof RunStop ? error
        : error instanceof ApiBuilderError && error.code === 'forbidden' ? new RunStop('access', 'forbidden') : null;
      if (!stop) throw error;
      await withTenant(ctx, async tx => { await unit.fenceTx(tx); await finishRunTx(tx, runId, { step: stop.step, reason: stop.reason }); });
      return result();
    }
  },
  async afterTerminal(ctx, job) {
    // A job that ended without recording its run (a failure the run could not record) closes it here.
    if (!ctx) return;
    const parsed = runInput.safeParse(job.input);
    if (!parsed.success) return;
    await withTenant(ctx, tx => finishRunTx(tx, parsed.data.runId, { step: 'data', reason: 'job_ended' })).catch(() => undefined);
  },
};
