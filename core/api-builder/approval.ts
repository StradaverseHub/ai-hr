import 'server-only';

import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../../db/client';
import { actorOf, appendEvent } from '../../db/events';
import { sensitiveFieldIds } from '../../lib/outbound/api-fields';
import { ApiBuilderError, lockedRowRefusalTx, approvalDigest, assertApiPermissionTx } from './access';
import { actionVersionTx } from './actions';
import { connectionCovers, connectionVersionTx } from './connections';

/**
 * Board 4972accf (API Builder, stage 1) — approval by a second person.
 *
 * A request binds the action's current version AND its connection's current version through one digest. The decider
 * is never the requester and never the author of either version (the service, the row security and a CHECK all say so). An
 * approval is refused when either version moved since the request: the requester withdraws and asks again. Approving
 * makes the pair the one Run now sends with; the earlier approved pair keeps running until then.
 */
const NOTE_MAX = 2000;
const note = (value: string | null | undefined) => {
  const trimmed = value?.trim() ?? '';
  if (trimmed.length > NOTE_MAX) throw new ApiBuilderError('invalid', 'note');
  return trimmed || null;
};

export async function requestApproval(ctx: SessionContext, actionId: string, expectedVersionId: string, requestNote?: string | null): Promise<{ id: string }> {
  const text = note(requestNote);
  return withTenant(ctx, async tx => {
    const [row] = await tx.execute<{ company_ids: string[]; current_version_id: string; approved_version_id: string | null; approved_connection_version_id: string | null; deleted_at: Date | null; pending: boolean }>(sql`
      select a.company_ids, a.current_version_id, a.approved_version_id, a.approved_connection_version_id, a.deleted_at,
        exists (select from api_approval p where p.action_id = a.id and p.outcome = 'pending') as pending
      from api_action a where a.id = ${actionId}::uuid for update of a`);
    if (!row) throw await lockedRowRefusalTx(tx, ctx, 'action', actionId, 'integration.api_manage');
    if (row.deleted_at) throw new ApiBuilderError('not_found');
    if (row.current_version_id !== expectedVersionId) throw new ApiBuilderError('stale');
    if (row.pending) throw new ApiBuilderError('approval_pending');
    await assertApiPermissionTx(tx, ctx, 'integration.api_manage', row.company_ids);
    const version = await actionVersionTx(tx, row.current_version_id);
    const connection = await connectionVersionTx(tx, (await tx.execute<{ current_version_id: string }>(sql`
      select current_version_id from api_connection where id = ${version.connectionId}::uuid`))[0]!.current_version_id);
    if (connection.archived) throw new ApiBuilderError('connection_archived');
    if (!connectionCovers(connection, version.companyIds)) throw new ApiBuilderError('invalid', 'connectionCompanies');
    if (row.approved_version_id === version.id && row.approved_connection_version_id === connection.id) throw new ApiBuilderError('invalid', 'alreadyApproved');
    const digest = approvalDigest(version.digest, connection.digest);
    const [created] = await tx.execute<{ id: string }>(sql`
      insert into api_approval(tenant_id, action_id, action_version_id, connection_version_id, digest, version_author, connection_author, requested_by, request_note)
      values (${ctx.tenantId}::uuid, ${actionId}::uuid, ${version.id}::uuid, ${connection.id}::uuid, ${digest}, ${version.createdBy}::uuid, ${connection.createdBy}::uuid, ${ctx.userId}::uuid, ${text})
      returning id`);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'api-action', aggregateId: actionId, eventType: 'api-action.approval-requested', actor: actorOf(ctx),
      payload: { approvalId: created.id, version: version.versionNo, connectionVersion: connection.versionNo, digest, sensitiveFields: sensitiveFieldIds(version.fields), receiver: connection.receiverName, receiverCountry: connection.receiverCountry },
    });
    return { id: created.id };
  });
}

export type ApprovalOutcome = 'approved' | 'rejected';

export async function decideApproval(ctx: SessionContext, approvalId: string, outcome: ApprovalOutcome, decisionNote?: string | null): Promise<void> {
  const text = note(decisionNote);
  if (outcome === 'rejected' && !text) throw new ApiBuilderError('invalid', 'note');
  await withTenant(ctx, async tx => {
    const [row] = await tx.execute<{ action_id: string; action_version_id: string; connection_version_id: string; digest: string; requested_by: string;
      version_author: string; connection_author: string; outcome: string; company_ids: string[]; current_version_id: string; deleted_at: Date | null }>(sql`
      select p.action_id, p.action_version_id, p.connection_version_id, p.digest, p.requested_by, p.version_author, p.connection_author, p.outcome,
        a.company_ids, a.current_version_id, a.deleted_at
      from api_approval p join api_action a on a.id = p.action_id where p.id = ${approvalId}::uuid for update of p, a`);
    if (!row) throw await lockedRowRefusalTx(tx, ctx, 'approval', approvalId, 'integration.api_approve');
    if (row.deleted_at || row.outcome !== 'pending') throw new ApiBuilderError('not_found');
    await assertApiPermissionTx(tx, ctx, 'integration.api_approve', row.company_ids);
    if ([row.requested_by, row.version_author, row.connection_author].includes(ctx.userId!)) throw new ApiBuilderError('approval_self');
    const version = await actionVersionTx(tx, row.action_version_id), connection = await connectionVersionTx(tx, row.connection_version_id);
    const [current] = await tx.execute<{ current_version_id: string }>(sql`select current_version_id from api_connection where id = ${connection.connectionId}::uuid`);
    if (outcome === 'approved' && (row.current_version_id !== version.id || current?.current_version_id !== connection.id || connection.archived
      || !connectionCovers(connection, version.companyIds) || approvalDigest(version.digest, connection.digest) !== row.digest)) throw new ApiBuilderError('approval_changed');
    await tx.execute(sql`update api_approval set outcome = ${outcome}, decided_by = ${ctx.userId}::uuid, decided_at = now(), decision_note = ${text}
      where id = ${approvalId}::uuid and outcome = 'pending'`);
    if (outcome === 'approved') {
      await tx.execute(sql`update api_action set approved_version_id = ${version.id}::uuid, approved_connection_version_id = ${connection.id}::uuid,
        company_ids = ${`{${version.companyIds.join(',')}}`}::uuid[], updated_at = now() where id = ${row.action_id}::uuid`);
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'api-action', aggregateId: row.action_id, eventType: `api-action.${outcome}`, actor: actorOf(ctx),
      payload: { approvalId, version: version.versionNo, connectionVersion: connection.versionNo, digest: row.digest, note: text },
    });
  });
}

/** The requester takes the request back (to change the action, or because it is no longer wanted). */
export async function withdrawApproval(ctx: SessionContext, approvalId: string): Promise<void> {
  await withTenant(ctx, async tx => {
    const [row] = await tx.execute<{ action_id: string; requested_by: string; outcome: string; company_ids: string[] }>(sql`
      select p.action_id, p.requested_by, p.outcome, a.company_ids from api_approval p join api_action a on a.id = p.action_id
      where p.id = ${approvalId}::uuid for update of p`);
    if (!row) throw await lockedRowRefusalTx(tx, ctx, 'approval', approvalId, 'integration.api_manage');
    if (row.outcome !== 'pending') throw new ApiBuilderError('not_found');
    if (row.requested_by !== ctx.userId) throw new ApiBuilderError('forbidden');
    await assertApiPermissionTx(tx, ctx, 'integration.api_manage', row.company_ids);
    await tx.execute(sql`update api_approval set outcome = 'withdrawn', decided_by = ${ctx.userId}::uuid, decided_at = now() where id = ${approvalId}::uuid and outcome = 'pending'`);
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'api-action', aggregateId: row.action_id, eventType: 'api-action.approval-withdrawn', actor: actorOf(ctx), payload: { approvalId } });
  });
}

/** Requests waiting for a decision that the viewer may decide (not their own), newest first (at most 100). */
export async function listPendingApprovals(ctx: SessionContext): Promise<{ id: string; actionId: string; actionName: string; requestedBy: string; requestedAt: Date }[]> {
  return withTenant(ctx, async tx => {
    const rows = await tx.execute<{ id: string; action_id: string; action_name: string; requested_by: string; requested_at: Date | string }>(sql`
      select p.id, p.action_id, a.name as action_name, p.requested_by, p.requested_at
      from api_approval p join api_action a on a.id = p.action_id
      where p.outcome = 'pending' and a.deleted_at is null
        and (select app.current_user_id()) not in (p.requested_by, p.version_author, p.connection_author)
        and a.company_ids <@ (select app.api_builder_company_ids('integration.api_approve'))
      order by p.requested_at desc, p.id desc limit 100`);
    return Array.from(rows).map(row => ({ id: row.id, actionId: row.action_id, actionName: row.action_name, requestedBy: row.requested_by, requestedAt: new Date(row.requested_at) }));
  }, { readOnlySnapshot: true });
}
