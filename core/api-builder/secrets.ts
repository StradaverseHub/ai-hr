import 'server-only';

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../db/client';
import { open as openSealed, seal, secretBoxReady } from '../../lib/outbound/secret-box';
import type { SignInSecrets } from '../../lib/outbound/sign-in';
import { ApiBuilderError } from './access';

/**
 * Board 4972accf — sign-in secrets at rest. Sealed in the application with AES-256-GCM under API Builder's own key
 * (lib/outbound/secret-box.ts, separated by purpose from the AI provider keys) and bound, through the additional authenticated data, to this purpose, the tenant, the
 * connection, the slot and the row: a sealed value copied to another tenant, connection, slot or row does not open.
 * The table has no application grant; app.api_connection_secret_put and app.api_connection_secrets (migration 10660)
 * are the only way in or out, and both require integration.api_manage in every company of the connection.
 * A stored row never changes: a connection version names the exact rows it signs in with, so a replaced secret is a new
 * version (approved again before a run uses it), and an approved version never sends a later secret to its address. The
 * worker's housekeeping wipes a value no version in use names (app.api_builder_housekeeping).
 * A secret is never shown again once saved: the screens read only which slots are set and when.
 */
const aad = (tenantId: string, connectionId: string, slot: string, id: string) => `aihr:api-builder:secret:v1|${tenantId}|${connectionId}|${slot}|${id}`;

export const SECRET_MAX_LENGTH = 8192;

export async function putConnectionSecretTx(tx: Tx, tenantId: string, connectionId: string, slot: string, value: string): Promise<string> {
  if (!value || value.length > SECRET_MAX_LENGTH) throw new ApiBuilderError('invalid', 'secret');
  if (!secretBoxReady()) throw new ApiBuilderError('secret_store');
  const id = randomUUID();
  const sealed = seal(value, aad(tenantId, connectionId, slot, id));
  await tx.execute(sql`select app.api_connection_secret_put(${connectionId}::uuid, ${id}::uuid, ${slot}, ${sealed})`);
  return id;
}

/** The secrets one connection version signs in with, opened (for sending only; never returned to a screen). */
export async function readConnectionSecretsTx(tx: Tx, tenantId: string, version: { id: string; connectionId: string }): Promise<SignInSecrets> {
  const rows = await tx.execute<{ id: string; slot: string; sealed: string }>(sql`select id, slot, sealed from app.api_connection_secrets(${version.id}::uuid)`);
  const secrets: Record<string, string> = {};
  for (const row of rows) secrets[row.slot] = openSealed(row.sealed, aad(tenantId, version.connectionId, row.slot, row.id));
  return secrets;
}

/** Which slots the connection's current version has set, and when (for the screens). */
export async function connectionSecretSlotsTx(tx: Tx, connectionId: string): Promise<{ slot: string; setAt: Date }[]> {
  const rows = await tx.execute<{ slot: string; set_at: Date | string }>(sql`select slot, set_at from app.api_connection_secret_slots(${connectionId}::uuid)`);
  return Array.from(rows).map(row => ({ slot: row.slot, setAt: new Date(row.set_at) }));
}

/** Sealed run bodies (a batch is kept only until its run ends, for a retry under the same delivery id). */
const bodyAad = (tenantId: string, runId: string, batch: number) => `aihr:api-builder:batch:v1|${tenantId}|${runId}|${batch}`;
export function sealBatchBody(tenantId: string, runId: string, batch: number, body: string): string {
  if (!secretBoxReady()) throw new ApiBuilderError('secret_store');
  return seal(body, bodyAad(tenantId, runId, batch));
}
export function openBatchBody(tenantId: string, runId: string, batch: number, sealed: string): string {
  return openSealed(sealed, bodyAad(tenantId, runId, batch));
}
