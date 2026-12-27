import 'server-only';

import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../../db/client';
import { actorOf, appendEvent } from '../../db/events';
import { todayInKualaLumpur } from '../../lib/hr-date';
import { assertApiFieldSelection, sensitiveFieldIds, type ApiFieldSelection } from '../../lib/outbound/api-fields';
import { assertHeader } from '../../lib/outbound/egress';
import { DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE, type ApiBodyShape } from '../../lib/outbound/payload';
import { ApiBuilderError, lockedRowRefusalTx, apiBuilderAbilitiesTx, assertApiPermissionTx, canonicalJson, sha256Hex, type ApiBuilderAbilities } from './access';
import { unreadableApiFields, type ApiPopulation } from './data';

/**
 * Board 4972accf (API Builder, stage 1) — actions: what to send, from which companies, to which connection.
 *
 * An action has immutable versions. Saving a change makes a new version and leaves the approved version running until
 * a second person approves the change (plan: "an approved version keeps running while a change waits"). While a
 * request for approval waits, the action cannot be changed: the requester withdraws it first, so an approver always
 * approves exactly what they saw. Each action has its own random salt for the record ids it sends (lib/outbound/payload).
 */
export type ActionSettings = {
  companyIds: string[]; connectionId: string; population: ApiPopulation; fields: ApiFieldSelection[];
  method: 'POST' | 'PUT'; path: string; headers: { name: string; value: string }[]; shape: ApiBodyShape; batchSize: number;
};
export type ActionInput = ActionSettings & { name: string };
export type ActionVersion = ActionSettings & { id: string; versionNo: number; digest: string; createdBy: string; createdAt: Date; sensitiveFields: string[] };
export type ActionApproval = {
  id: string; actionVersionId: string; connectionVersionId: string; requestedBy: string; requestedAt: Date; requestNote: string | null;
  versionAuthor: string; connectionAuthor: string; outcome: 'pending' | 'approved' | 'rejected' | 'withdrawn'; decidedBy: string | null; decidedAt: Date | null; decisionNote: string | null;
};
export type ActionSummary = {
  id: string; name: string; companyIds: string[]; currentVersion: ActionVersion; approvedVersionId: string | null;
  approvedConnectionVersionId: string | null; pending: boolean; updatedAt: Date; connectionName: string; pausedAt: Date | null;
  /** The connection's version now: an approval given for an older one no longer covers the action as it is. */
  connectionVersionId: string;
};
export type ActionDetail = ActionSummary & {
  versions: ActionVersion[]; approvals: ActionApproval[]; abilities: ApiBuilderAbilities;
  /** Chosen fields the viewer may not read in every company (for the editor's warning). */
  unreadableFields: string[];
};

const PATH = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/?-]{0,999}$/;
const text = (value: unknown, max: number) => typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= max;

/** The settings as saved, checked. Throws ApiBuilderError('invalid', field). */
export function normaliseActionSettings(input: ActionSettings): ActionSettings {
  const companyIds = [...new Set(input.companyIds)];
  if (!companyIds.length || companyIds.length > 500 || companyIds.length !== input.companyIds.length) throw new ApiBuilderError('invalid', 'companies');
  if (!['current', 'current_and_leavers'].includes(input.population)) throw new ApiBuilderError('invalid', 'population');
  try { assertApiFieldSelection(input.fields); } catch (error) { throw new ApiBuilderError('invalid', error instanceof Error ? error.message : 'fields'); }
  if (input.method !== 'POST' && input.method !== 'PUT') throw new ApiBuilderError('invalid', 'method');
  if (!PATH.test(input.path ?? '') || input.path.includes('//') || /%(?![0-9A-Fa-f]{2})/.test(input.path)) throw new ApiBuilderError('invalid', 'path');
  if (input.headers.length > 20) throw new ApiBuilderError('invalid', 'headers');
  const names = new Set<string>();
  for (const header of input.headers) {
    try { assertHeader(header.name, header.value); } catch { throw new ApiBuilderError('invalid', 'headers'); }
    // The body and the delivery id carry their own headers.
    if (['content-type', 'accept', 'user-agent', 'authorization', 'x-delivery-id'].includes(header.name.toLowerCase()) || names.has(header.name.toLowerCase())) throw new ApiBuilderError('invalid', 'headers');
    names.add(header.name.toLowerCase());
  }
  if (input.shape !== 'envelope' && input.shape !== 'list') throw new ApiBuilderError('invalid', 'shape');
  if (!Number.isInteger(input.batchSize) || input.batchSize < 1 || input.batchSize > MAX_BATCH_SIZE) throw new ApiBuilderError('invalid', 'batchSize');
  return {
    companyIds, connectionId: input.connectionId, population: input.population, fields: input.fields.map(({ id, key }) => ({ id, key })),
    method: input.method, path: input.path, headers: input.headers.map(({ name, value }) => ({ name, value })), shape: input.shape, batchSize: input.batchSize,
  };
}

export const defaultActionSettings = (connectionId: string, companyIds: string[]): ActionSettings => ({
  companyIds, connectionId, population: 'current', fields: [], method: 'POST', path: '/', headers: [], shape: 'envelope', batchSize: DEFAULT_BATCH_SIZE,
});

export function actionDigest(settings: ActionSettings): string {
  return sha256Hex(`api-action:v1:${canonicalJson({ ...settings, companyIds: [...settings.companyIds].sort(), dataset: 'employees' })}`);
}

type VersionRow = {
  id: string; version_no: number; connection_id: string; company_ids: string[]; population: ApiPopulation; fields: ApiFieldSelection[];
  method: 'POST' | 'PUT'; path: string; headers: { name: string; value: string }[]; shape: ApiBodyShape; batch_size: number; digest: string;
  created_by: string; created_at: Date | string;
};
export const actionVersionOf = (row: VersionRow): ActionVersion => ({
  id: row.id, versionNo: row.version_no, connectionId: row.connection_id, companyIds: row.company_ids, population: row.population, fields: row.fields,
  method: row.method, path: row.path, headers: row.headers, shape: row.shape, batchSize: row.batch_size, digest: row.digest,
  createdBy: row.created_by, createdAt: new Date(row.created_at), sensitiveFields: sensitiveFieldIds(row.fields),
});

const isUniqueViolation = (error: unknown) => (error as { code?: string })?.code === '23505' || (error as { cause?: { code?: string } })?.cause?.code === '23505';

async function assertConnectionUsableTx(tx: Tx, connectionId: string, companyIds: readonly string[]) {
  const [row] = await tx.execute<{ company_ids: string[]; archived_at: Date | null }>(sql`select company_ids, archived_at from api_connection where id = ${connectionId}::uuid`);
  if (!row) throw new ApiBuilderError('invalid', 'connection');
  if (row.archived_at) throw new ApiBuilderError('connection_archived');
  // A connection serves the companies it lists: an action sends only from companies its connection lists.
  if (!companyIds.every(id => row.company_ids.includes(id))) throw new ApiBuilderError('invalid', 'connectionCompanies');
}

async function insertVersionTx(tx: Tx, ctx: SessionContext, actionId: string, versionNo: number, settings: ActionSettings) {
  const id = randomUUID(), digest = actionDigest(settings);
  await tx.execute(sql`insert into api_action_version(id, tenant_id, action_id, version_no, connection_id, company_ids, dataset, population, fields,
      method, path, headers, shape, batch_size, digest, created_by)
    values (${id}::uuid, ${ctx.tenantId}::uuid, ${actionId}::uuid, ${versionNo}, ${settings.connectionId}::uuid, ${`{${settings.companyIds.join(',')}}`}::uuid[],
      'employees', ${settings.population}, ${JSON.stringify(settings.fields)}::jsonb, ${settings.method}, ${settings.path},
      ${JSON.stringify(settings.headers)}::jsonb, ${settings.shape}, ${settings.batchSize}, ${digest}, ${ctx.userId}::uuid)`);
  return { id, digest };
}

/** The fields must be ones the saver may read in every company of the action (checked again at approval and every run). */
async function assertFieldsReadable(ctx: SessionContext, settings: ActionSettings) {
  const unreadable = await unreadableApiFields(ctx, settings.companyIds, settings.fields, todayInKualaLumpur());
  if (unreadable.length) throw new ApiBuilderError('field_access', unreadable.join(','));
}

const auditOf = (settings: ActionSettings) => ({
  companyIds: settings.companyIds, connectionId: settings.connectionId, population: settings.population,
  fields: settings.fields.map(field => `${field.id} → ${field.key}`), sensitiveFields: sensitiveFieldIds(settings.fields),
  method: settings.method, path: settings.path, headers: settings.headers.map(header => header.name), shape: settings.shape, batchSize: settings.batchSize,
});

export async function createAction(ctx: SessionContext, input: ActionInput): Promise<{ id: string }> {
  if (!text(input.name, 120)) throw new ApiBuilderError('invalid', 'name');
  const settings = normaliseActionSettings(input);
  await assertFieldsReadable(ctx, settings);
  try {
    return await withTenant(ctx, async tx => {
      await assertApiPermissionTx(tx, ctx, 'integration.api_manage', settings.companyIds);
      await assertConnectionUsableTx(tx, settings.connectionId, settings.companyIds);
      const id = randomUUID();
      await tx.execute(sql`insert into api_action(id, tenant_id, name, company_ids, record_salt, created_by)
        values (${id}::uuid, ${ctx.tenantId}::uuid, ${input.name.trim()}, ${`{${settings.companyIds.join(',')}}`}::uuid[], ${randomBytes(32).toString('hex')}, ${ctx.userId}::uuid)`);
      const version = await insertVersionTx(tx, ctx, id, 1, settings);
      await tx.execute(sql`update api_action set current_version_id = ${version.id}::uuid where id = ${id}::uuid`);
      await appendEvent(tx, {
        tenantId: ctx.tenantId, aggregateType: 'api-action', aggregateId: id, eventType: 'api-action.created', actor: actorOf(ctx),
        payload: { name: input.name.trim(), version: 1, digest: version.digest, ...auditOf(settings) },
      });
      return { id };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiBuilderError('name_taken');
    throw error;
  }
}

/** Save a change: a new version when the settings differ. Refused while a request for approval waits. */
export async function updateAction(ctx: SessionContext, id: string, expectedVersionId: string, input: ActionInput): Promise<{ newVersion: boolean }> {
  if (!text(input.name, 120)) throw new ApiBuilderError('invalid', 'name');
  const settings = normaliseActionSettings(input);
  await assertFieldsReadable(ctx, settings);
  try {
    return await withTenant(ctx, async tx => {
      const [row] = await tx.execute<{ name: string; company_ids: string[]; current_version_id: string; approved_version_id: string | null; deleted_at: Date | null; pending: boolean } & VersionRow>(sql`
        select a.name, a.company_ids, a.current_version_id, a.approved_version_id, a.deleted_at,
          exists (select from api_approval p where p.action_id = a.id and p.outcome = 'pending') as pending, v.*
        from api_action a join api_action_version v on v.id = a.current_version_id where a.id = ${id}::uuid for update of a`);
      if (!row) throw await lockedRowRefusalTx(tx, ctx, 'action', id, 'integration.api_manage');
      if (row.deleted_at) throw new ApiBuilderError('not_found');
      if (row.current_version_id !== expectedVersionId) throw new ApiBuilderError('stale');
      if (row.pending) throw new ApiBuilderError('approval_pending');
      await assertApiPermissionTx(tx, ctx, 'integration.api_manage', [...new Set([...row.company_ids, ...settings.companyIds])]);
      await assertConnectionUsableTx(tx, settings.connectionId, settings.companyIds);
      const digest = actionDigest(settings), newVersion = digest !== row.digest;
      let versionId = row.current_version_id, versionNo = row.version_no;
      if (newVersion) { versionNo += 1; versionId = (await insertVersionTx(tx, ctx, id, versionNo, settings)).id; }
      // Who may see the action: every company of the new version and of the version still approved.
      const approvedCompanies = row.approved_version_id
        ? (await tx.execute<{ company_ids: string[] }>(sql`select company_ids from api_action_version where id = ${row.approved_version_id}::uuid`))[0]?.company_ids ?? []
        : [];
      const scope = [...new Set([...settings.companyIds, ...approvedCompanies])];
      await tx.execute(sql`update api_action set name = ${input.name.trim()}, current_version_id = ${versionId}::uuid,
        company_ids = ${`{${scope.join(',')}}`}::uuid[], updated_at = now() where id = ${id}::uuid`);
      if (newVersion || row.name !== input.name.trim()) {
        await appendEvent(tx, {
          tenantId: ctx.tenantId, aggregateType: 'api-action', aggregateId: id, eventType: 'api-action.changed', actor: actorOf(ctx),
          payload: { before: { name: row.name, ...auditOf(actionVersionOf(row)) }, after: { name: input.name.trim(), ...auditOf(settings) }, version: versionNo, digest },
        });
      }
      return { newVersion };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiBuilderError('name_taken');
    throw error;
  }
}

/** Delete an action (kept as history; its runs stay readable). Refused while it runs or a request waits. */
export async function deleteAction(ctx: SessionContext, id: string): Promise<void> {
  await withTenant(ctx, async tx => {
    const [row] = await tx.execute<{ company_ids: string[]; deleted_at: Date | null; busy: boolean }>(sql`
      select a.company_ids, a.deleted_at,
        exists (select from api_approval p where p.action_id = a.id and p.outcome = 'pending')
        or exists (select from api_run r where r.action_id = a.id and r.kind = 'run_now' and r.state in ('queued', 'running')) as busy
      from api_action a where a.id = ${id}::uuid for update of a`);
    if (!row) throw await lockedRowRefusalTx(tx, ctx, 'action', id, 'integration.api_manage');
    if (row.deleted_at) throw new ApiBuilderError('not_found');
    await assertApiPermissionTx(tx, ctx, 'integration.api_manage', row.company_ids);
    if (row.busy) throw new ApiBuilderError('run_active');
    await tx.execute(sql`update api_action set deleted_at = now(), updated_at = now() where id = ${id}::uuid`);
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'api-action', aggregateId: id, eventType: 'api-action.deleted', actor: actorOf(ctx), payload: {} });
  });
}

/** Pause stops Run now (and, from stage 2, the schedule) without touching the approval; Resume lifts it. A run already
 * started finishes. Both are recorded. */
export async function setActionPaused(ctx: SessionContext, id: string, paused: boolean): Promise<void> {
  await withTenant(ctx, async tx => {
    const [row] = await tx.execute<{ company_ids: string[]; deleted_at: Date | null; paused_at: Date | null }>(sql`
      select company_ids, deleted_at, paused_at from api_action where id = ${id}::uuid for update`);
    if (!row) throw await lockedRowRefusalTx(tx, ctx, 'action', id, 'integration.api_manage');
    if (row.deleted_at) throw new ApiBuilderError('not_found');
    await assertApiPermissionTx(tx, ctx, 'integration.api_manage', row.company_ids);
    if (Boolean(row.paused_at) === paused) return;
    await tx.execute(sql`update api_action set paused_at = ${paused ? sql`now()` : sql`null`}, updated_at = now() where id = ${id}::uuid`);
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'api-action', aggregateId: id, eventType: paused ? 'api-action.paused' : 'api-action.resumed', actor: actorOf(ctx), payload: {} });
  });
}

const LIST_LIMIT = 200;

export async function listActions(ctx: SessionContext): Promise<ActionSummary[]> {
  return withTenant(ctx, async tx => {
    const rows = await tx.execute<{ id: string; name: string; company_ids: string[]; approved_version_id: string | null; approved_connection_version_id: string | null;
      updated_at: Date | string; paused_at: Date | string | null; pending: boolean; connection_name: string; connection_version_id: string; v: VersionRow }>(sql`
      select a.id, a.name, a.company_ids, a.approved_version_id, a.approved_connection_version_id, a.updated_at, a.paused_at, c.name as connection_name,
        c.current_version_id as connection_version_id,
        exists (select from api_approval p where p.action_id = a.id and p.outcome = 'pending') as pending, to_jsonb(v) as v
      from api_action a join api_action_version v on v.id = a.current_version_id join api_connection c on c.id = v.connection_id
      where a.deleted_at is null order by a.updated_at desc, a.id desc limit ${LIST_LIMIT}`);
    return Array.from(rows).map(row => ({
      id: row.id, name: row.name, companyIds: row.company_ids, currentVersion: actionVersionOf(row.v), approvedVersionId: row.approved_version_id,
      approvedConnectionVersionId: row.approved_connection_version_id, pending: row.pending, updatedAt: new Date(row.updated_at), connectionName: row.connection_name,
      connectionVersionId: row.connection_version_id, pausedAt: row.paused_at === null ? null : new Date(row.paused_at),
    }));
  }, { readOnlySnapshot: true });
}

type ApprovalRow = {
  id: string; action_version_id: string; connection_version_id: string; requested_by: string; requested_at: Date | string; request_note: string | null;
  version_author: string; connection_author: string; outcome: ActionApproval['outcome']; decided_by: string | null; decided_at: Date | string | null; decision_note: string | null;
};
export const approvalOf = (row: ApprovalRow): ActionApproval => ({
  id: row.id, actionVersionId: row.action_version_id, connectionVersionId: row.connection_version_id, requestedBy: row.requested_by,
  requestedAt: new Date(row.requested_at), requestNote: row.request_note, versionAuthor: row.version_author, connectionAuthor: row.connection_author, outcome: row.outcome,
  decidedBy: row.decided_by, decidedAt: row.decided_at === null ? null : new Date(row.decided_at), decisionNote: row.decision_note,
});

export async function readAction(ctx: SessionContext, id: string): Promise<ActionDetail> {
  const detail = await withTenant(ctx, async tx => {
    const [row] = await tx.execute<{ id: string; name: string; company_ids: string[]; current_version_id: string; approved_version_id: string | null;
      approved_connection_version_id: string | null; updated_at: Date | string; paused_at: Date | string | null; deleted_at: Date | null; connection_name: string; connection_version_id: string }>(sql`
      select a.id, a.name, a.company_ids, a.current_version_id, a.approved_version_id, a.approved_connection_version_id, a.updated_at, a.paused_at, a.deleted_at, c.name as connection_name,
        c.current_version_id as connection_version_id
      from api_action a join api_action_version v on v.id = a.current_version_id join api_connection c on c.id = v.connection_id where a.id = ${id}::uuid`);
    if (!row || row.deleted_at) throw new ApiBuilderError('not_found');
    const versions = Array.from(await tx.execute<VersionRow>(sql`
      select * from api_action_version where action_id = ${id}::uuid
        and (version_no > (select max(version_no) - 50 from api_action_version where action_id = ${id}::uuid) or id = ${row.approved_version_id}::uuid)
      order by version_no desc`)).map(actionVersionOf);
    const approvals = Array.from(await tx.execute<ApprovalRow>(sql`select * from api_approval where action_id = ${id}::uuid order by requested_at desc, id desc limit 50`)).map(approvalOf);
    const current = versions.find(version => version.id === row.current_version_id);
    if (!current) throw new ApiBuilderError('not_found');
    return {
      id: row.id, name: row.name, companyIds: row.company_ids, currentVersion: current, approvedVersionId: row.approved_version_id,
      approvedConnectionVersionId: row.approved_connection_version_id, pending: approvals.some(approval => approval.outcome === 'pending'),
      updatedAt: new Date(row.updated_at), connectionName: row.connection_name, connectionVersionId: row.connection_version_id, pausedAt: row.paused_at === null ? null : new Date(row.paused_at),
      versions, approvals, abilities: await apiBuilderAbilitiesTx(tx, row.company_ids),
    };
  }, { readOnlySnapshot: true });
  const unreadableFields = await unreadableApiFields(ctx, detail.currentVersion.companyIds, detail.currentVersion.fields, todayInKualaLumpur());
  return { ...detail, unreadableFields };
}

export async function actionVersionTx(tx: Tx, versionId: string): Promise<ActionVersion & { actionId: string }> {
  const [row] = await tx.execute<VersionRow & { action_id: string }>(sql`select * from api_action_version where id = ${versionId}::uuid`);
  if (!row) throw new ApiBuilderError('not_found');
  return { ...actionVersionOf(row), actionId: row.action_id };
}
