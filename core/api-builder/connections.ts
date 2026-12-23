import 'server-only';

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../../db/client';
import { actorOf, appendEvent } from '../../db/events';
import { checkDestinationShape, PRODUCTION_EGRESS_POLICY } from '../../lib/outbound/egress';
import { assertSignInSettings, secretSlots, SIGN_IN_KINDS, type SignInSettings } from '../../lib/outbound/sign-in';
import { ApiBuilderError, lockedRowRefusalTx, apiBuilderAbilitiesTx, assertApiPermissionTx, canonicalJson, sha256Hex, type ApiBuilderAbilities } from './access';
import { connectionSecretSlotsTx, putConnectionSecretTx } from './secrets';

/**
 * Board 4972accf (API Builder, stage 1) — connections: where to send and how to sign in.
 *
 * A connection has companies (who may see or change it), and immutable versions holding the receiver's address, its
 * name and country, the purpose, and the sign-in method with its non-secret settings. Every change to those makes a
 * new version; an approved action keeps sending with the connection version it was approved with, so a change to a
 * connection only takes effect once an action is approved again with it. Sign-in secrets are not part of a version
 * and do not need approval: they never change where data goes, and a replaced secret is used from the next send.
 */
export type ConnectionSettings = {
  baseUrl: string; receiverName: string; receiverCountry: string; purpose: string; signIn: SignInSettings;
};
export type ConnectionInput = ConnectionSettings & { name: string; companyIds: string[]; secrets: Record<string, string> };

export type ConnectionVersion = ConnectionSettings & { id: string; versionNo: number; digest: string; createdBy: string; createdAt: Date };
export type ConnectionSummary = {
  id: string; name: string; companyIds: string[]; archived: boolean; currentVersion: ConnectionVersion; updatedAt: Date;
};
export type ConnectionDetail = ConnectionSummary & {
  versions: ConnectionVersion[]; secretSlots: { slot: string; setAt: Date }[]; requiredSlots: string[]; abilities: ApiBuilderAbilities;
};

const COUNTRY = /^[A-Z]{2}$/;
const text = (value: unknown, max: number) => typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= max;

/** The settings as saved: trimmed, checked, the address in its normal form. Throws ApiBuilderError('invalid', field). */
export function normaliseConnectionSettings(input: ConnectionSettings): ConnectionSettings {
  if (!text(input.receiverName, 200)) throw new ApiBuilderError('invalid', 'receiverName');
  if (!COUNTRY.test(input.receiverCountry ?? '')) throw new ApiBuilderError('invalid', 'receiverCountry');
  if (!text(input.purpose, 2000)) throw new ApiBuilderError('invalid', 'purpose');
  let baseUrl: string;
  try {
    const { url } = checkDestinationShape(input.baseUrl.trim(), PRODUCTION_EGRESS_POLICY);
    if (url.search) throw new Error('query');
    baseUrl = url.toString().replace(/\/+$/, '');
  } catch { throw new ApiBuilderError('invalid', 'baseUrl'); }
  if (baseUrl.length > 2000) throw new ApiBuilderError('invalid', 'baseUrl');
  const signIn = input.signIn;
  if (!signIn || !SIGN_IN_KINDS.includes(signIn.kind)) throw new ApiBuilderError('invalid', 'signIn');
  try { assertSignInSettings(signIn); } catch (error) { throw new ApiBuilderError('invalid', error instanceof Error ? error.message : 'signIn'); }
  if (signIn.kind === 'oauth2' || signIn.kind === 'custom') {
    try { checkDestinationShape(signIn.tokenUrl, PRODUCTION_EGRESS_POLICY); } catch { throw new ApiBuilderError('invalid', 'signIn.tokenUrl'); }
  }
  return { baseUrl, receiverName: input.receiverName.trim(), receiverCountry: input.receiverCountry, purpose: input.purpose.trim(), signIn };
}

export function connectionDigest(settings: ConnectionSettings): string {
  return sha256Hex(`api-connection:v1:${canonicalJson(settings)}`);
}

type VersionRow = {
  id: string; version_no: number; base_url: string; receiver_name: string; receiver_country: string; purpose: string;
  sign_in_kind: string; sign_in_settings: SignInSettings; digest: string; created_by: string; created_at: Date | string;
};
const versionOf = (row: VersionRow): ConnectionVersion => ({
  id: row.id, versionNo: row.version_no, baseUrl: row.base_url, receiverName: row.receiver_name, receiverCountry: row.receiver_country,
  purpose: row.purpose, signIn: row.sign_in_settings, digest: row.digest, createdBy: row.created_by, createdAt: new Date(row.created_at),
});

function assertCompanies(companyIds: readonly string[]) {
  const unique = [...new Set(companyIds)];
  if (!unique.length || unique.length > 500 || unique.length !== companyIds.length) throw new ApiBuilderError('invalid', 'companies');
  return unique;
}

async function insertVersionTx(tx: Tx, ctx: SessionContext, connectionId: string, versionNo: number, settings: ConnectionSettings) {
  const id = randomUUID(), digest = connectionDigest(settings);
  await tx.execute(sql`insert into api_connection_version(id, tenant_id, connection_id, version_no, base_url, receiver_name, receiver_country,
      purpose, sign_in_kind, sign_in_settings, digest, created_by)
    values (${id}::uuid, ${ctx.tenantId}::uuid, ${connectionId}::uuid, ${versionNo}, ${settings.baseUrl}, ${settings.receiverName},
      ${settings.receiverCountry}, ${settings.purpose}, ${settings.signIn.kind}, ${JSON.stringify(settings.signIn)}::jsonb, ${digest}, ${ctx.userId}::uuid)`);
  return { id, digest };
}

async function putSecretsTx(tx: Tx, ctx: SessionContext, connectionId: string, signIn: SignInSettings, secrets: Record<string, string>) {
  const allowed = new Set(secretSlots(signIn)), replaced: string[] = [];
  for (const [slot, value] of Object.entries(secrets)) {
    if (!value) continue;
    if (!allowed.has(slot)) throw new ApiBuilderError('invalid', 'secret');
    await putConnectionSecretTx(tx, ctx.tenantId, connectionId, slot, value);
    replaced.push(slot);
  }
  return replaced.sort();
}

const isUniqueViolation = (error: unknown) => (error as { code?: string; cause?: { code?: string } })?.code === '23505' || (error as { cause?: { code?: string } })?.cause?.code === '23505';

export async function createConnection(ctx: SessionContext, input: ConnectionInput): Promise<{ id: string }> {
  if (!text(input.name, 120)) throw new ApiBuilderError('invalid', 'name');
  const companyIds = assertCompanies(input.companyIds), settings = normaliseConnectionSettings(input);
  try {
    return await withTenant(ctx, async tx => {
      await assertApiPermissionTx(tx, ctx, 'integration.api_manage', companyIds);
      const id = randomUUID();
      await tx.execute(sql`insert into api_connection(id, tenant_id, name, company_ids, created_by)
        values (${id}::uuid, ${ctx.tenantId}::uuid, ${input.name.trim()}, ${`{${companyIds.join(',')}}`}::uuid[], ${ctx.userId}::uuid)`);
      const created = await insertVersionTx(tx, ctx, id, 1, settings);
      await tx.execute(sql`update api_connection set current_version_id = ${created.id}::uuid where id = ${id}::uuid`);
      const secrets = await putSecretsTx(tx, ctx, id, settings.signIn, input.secrets);
      await appendEvent(tx, {
        tenantId: ctx.tenantId, aggregateType: 'api-connection', aggregateId: id, eventType: 'api-connection.created', actor: actorOf(ctx),
        payload: { name: input.name.trim(), companyIds, version: 1, digest: created.digest, ...auditSettings(settings), secretsSet: secrets },
      });
      return { id };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiBuilderError('name_taken');
    throw error;
  }
}

/** What Activity shows of a connection change: never a secret, only which slots were replaced. */
function auditSettings(settings: ConnectionSettings) {
  return { baseUrl: settings.baseUrl, receiverName: settings.receiverName, receiverCountry: settings.receiverCountry, purpose: settings.purpose, signInKind: settings.signIn.kind };
}

/** Change a connection. `expectedVersionId` is the version the form was opened on (refused as stale if it moved). */
export async function updateConnection(ctx: SessionContext, id: string, expectedVersionId: string, input: ConnectionInput): Promise<{ newVersion: boolean }> {
  if (!text(input.name, 120)) throw new ApiBuilderError('invalid', 'name');
  const companyIds = assertCompanies(input.companyIds), settings = normaliseConnectionSettings(input);
  try {
    return await withTenant(ctx, async tx => {
      const [row] = await tx.execute<{ name: string; company_ids: string[]; current_version_id: string; archived_at: Date | null; version_no: number; digest: string } & VersionRow>(sql`
        select c.name, c.company_ids, c.current_version_id, c.archived_at, v.*
        from api_connection c join api_connection_version v on v.id = c.current_version_id
        where c.id = ${id}::uuid for update of c`);
      if (!row) throw await lockedRowRefusalTx(tx, ctx, 'connection', id, 'integration.api_manage');
      if (row.archived_at) throw new ApiBuilderError('connection_archived');
      if (row.current_version_id !== expectedVersionId) throw new ApiBuilderError('stale');
      await assertApiPermissionTx(tx, ctx, 'integration.api_manage', [...new Set([...row.company_ids, ...companyIds])]);
      const digest = connectionDigest(settings), newVersion = digest !== row.digest;
      let versionId = row.current_version_id, versionNo = row.version_no;
      if (newVersion) {
        versionNo += 1;
        versionId = (await insertVersionTx(tx, ctx, id, versionNo, settings)).id;
      }
      await tx.execute(sql`update api_connection set name = ${input.name.trim()}, company_ids = ${`{${companyIds.join(',')}}`}::uuid[],
        current_version_id = ${versionId}::uuid, updated_at = now() where id = ${id}::uuid`);
      const secrets = await putSecretsTx(tx, ctx, id, settings.signIn, input.secrets);
      const before = { name: row.name, companyIds: row.company_ids, ...auditSettings(versionOf(row)) };
      const after = { name: input.name.trim(), companyIds, ...auditSettings(settings) };
      if (canonicalJson(before) !== canonicalJson(after) || secrets.length) {
        await appendEvent(tx, {
          tenantId: ctx.tenantId, aggregateType: 'api-connection', aggregateId: id, eventType: 'api-connection.changed', actor: actorOf(ctx),
          payload: { before, after, version: versionNo, digest, secretsReplaced: secrets },
        });
      }
      return { newVersion };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiBuilderError('name_taken');
    throw error;
  }
}

/** Archive a connection no live action uses. Archived connections cannot be chosen or changed. */
export async function archiveConnection(ctx: SessionContext, id: string): Promise<void> {
  await withTenant(ctx, async tx => {
    const [row] = await tx.execute<{ company_ids: string[]; archived_at: Date | null; in_use: boolean }>(sql`
      select c.company_ids, c.archived_at, exists (
        select from api_action a where a.tenant_id = c.tenant_id and a.deleted_at is null and (
          exists (select from api_action_version v where v.id in (a.current_version_id, a.approved_version_id) and v.connection_id = c.id))
      ) as in_use
      from api_connection c where c.id = ${id}::uuid for update of c`);
    if (!row) throw await lockedRowRefusalTx(tx, ctx, 'connection', id, 'integration.api_manage');
    if (row.archived_at) return;
    await assertApiPermissionTx(tx, ctx, 'integration.api_manage', row.company_ids);
    if (row.in_use) throw new ApiBuilderError('invalid', 'connectionInUse');
    await tx.execute(sql`update api_connection set archived_at = now(), updated_at = now() where id = ${id}::uuid`);
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'api-connection', aggregateId: id, eventType: 'api-connection.archived', actor: actorOf(ctx), payload: {} });
  });
}

const LIST_LIMIT = 200;

/** Connections the person may see, newest change first (at most 200; one statement). */
export async function listConnections(ctx: SessionContext, options: { includeArchived?: boolean } = {}): Promise<ConnectionSummary[]> {
  return withTenant(ctx, async tx => {
    const rows = await tx.execute<{ id: string; name: string; company_ids: string[]; archived_at: Date | null; updated_at: Date | string } & { v: VersionRow }>(sql`
      select c.id, c.name, c.company_ids, c.archived_at, c.updated_at, to_jsonb(v) as v
      from api_connection c join api_connection_version v on v.id = c.current_version_id
      where ${options.includeArchived ? sql`true` : sql`c.archived_at is null`}
      order by c.updated_at desc, c.id desc limit ${LIST_LIMIT}`);
    return Array.from(rows).map(row => ({
      id: row.id, name: row.name, companyIds: row.company_ids, archived: row.archived_at !== null, updatedAt: new Date(row.updated_at), currentVersion: versionOf(row.v),
    }));
  }, { readOnlySnapshot: true });
}

export async function readConnection(ctx: SessionContext, id: string): Promise<ConnectionDetail> {
  return withTenant(ctx, async tx => readConnectionTx(tx, id), { readOnlySnapshot: true });
}

export async function readConnectionTx(tx: Tx, id: string): Promise<ConnectionDetail> {
  const [row] = await tx.execute<{ id: string; name: string; company_ids: string[]; archived_at: Date | null; updated_at: Date | string; current_version_id: string }>(sql`
    select id, name, company_ids, archived_at, updated_at, current_version_id from api_connection where id = ${id}::uuid`);
  if (!row) throw new ApiBuilderError('not_found');
  const versions = Array.from(await tx.execute<VersionRow>(sql`
    select * from api_connection_version where connection_id = ${id}::uuid order by version_no desc limit 50`)).map(versionOf);
  const current = versions.find(version => version.id === row.current_version_id);
  if (!current) throw new ApiBuilderError('not_found');
  return {
    id: row.id, name: row.name, companyIds: row.company_ids, archived: row.archived_at !== null, updatedAt: new Date(row.updated_at),
    currentVersion: current, versions, secretSlots: await connectionSecretSlotsTx(tx, id), requiredSlots: secretSlots(current.signIn),
    abilities: await apiBuilderAbilitiesTx(tx, row.company_ids),
  };
}

/** One version, for sending or for the approval screen (under the reader's row security). */
export async function connectionVersionTx(tx: Tx, versionId: string): Promise<ConnectionVersion & { connectionId: string; companyIds: string[]; archived: boolean }> {
  const [row] = await tx.execute<VersionRow & { connection_id: string; company_ids: string[]; archived_at: Date | null }>(sql`
    select v.*, c.company_ids, c.archived_at from api_connection_version v join api_connection c on c.id = v.connection_id where v.id = ${versionId}::uuid`);
  if (!row) throw new ApiBuilderError('not_found');
  return { ...versionOf(row), connectionId: row.connection_id, companyIds: row.company_ids, archived: row.archived_at !== null };
}
