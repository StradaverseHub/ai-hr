import 'server-only';

import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../db/client';

/**
 * Board 4972accf (API Builder, stage 1) — who may do what, and the digests an approval binds.
 *
 * Three company-scoped permissions (migration 10600), held by nobody until an administrator grants them in Roles:
 *  - integration.api_view     see connections, actions, approvals and run history;
 *  - integration.api_manage   create and change them, set sign-in secrets, Test token, Send test, ask for approval and
 *                             Run now;
 *  - integration.api_approve  approve or reject another person's change.
 * A connection, action or run lists its companies; a person acts on it only with the permission in EVERY one of them.
 * The database applies the same rule in its row security (app.api_builder_company_ids, once per statement); these
 * checks give a plain refusal before any write, and the rules stay the last word.
 */
export type ApiPermission = 'integration.api_view' | 'integration.api_manage' | 'integration.api_approve';

export type ApiBuilderErrorCode =
  | 'forbidden' | 'not_found' | 'stale' | 'invalid' | 'name_taken' | 'connection_archived' | 'no_approved_version'
  | 'approval_pending' | 'approval_self' | 'approval_changed' | 'run_active' | 'paused' | 'field_access' | 'secret_store';

/** A refusal shown to the person as a translated sentence (apiBuilder.errors.<code>); `detail` is for a field error. */
export class ApiBuilderError extends Error {
  constructor(readonly code: ApiBuilderErrorCode, readonly detail?: string) {
    super(`api_builder:${code}${detail ? `:${detail}` : ''}`);
    this.name = 'ApiBuilderError';
  }
}

/** The companies where the signed-in person holds the permission (one statement). */
export async function apiBuilderCompaniesTx(tx: Tx, permission: ApiPermission): Promise<string[]> {
  const [row] = await tx.execute<{ ids: string[] | null }>(sql`select app.api_builder_company_ids(${permission}) as ids`);
  return row?.ids ?? [];
}

/** Every company of the list is one where the person holds the permission, and the list is not empty. */
export function coversAll(held: readonly string[], companyIds: readonly string[]): boolean {
  const reach = new Set(held);
  return companyIds.length > 0 && companyIds.every(id => reach.has(id));
}

/** Manage and approve each need view as well (Roles ticks it with them): the database reaches an object's versions,
 * approvals and runs through the object's own read rule. */
export async function assertApiPermissionTx(tx: Tx, ctx: SessionContext, permission: ApiPermission, companyIds: readonly string[]): Promise<void> {
  if (!ctx.userId) throw new ApiBuilderError('forbidden');
  const abilities = await apiBuilderAbilitiesTx(tx, companyIds);
  const allowed = permission === 'integration.api_view' ? abilities.view
    : abilities.view && (permission === 'integration.api_manage' ? abilities.manage : abilities.approve);
  if (!allowed) throw new ApiBuilderError('forbidden');
}

/** What the person may do on the screens, for the companies of one object (or anywhere, with no object). */
export type ApiBuilderAbilities = { view: boolean; manage: boolean; approve: boolean; companies: { view: string[]; manage: string[]; approve: string[] } };

export async function apiBuilderAbilitiesTx(tx: Tx, companyIds?: readonly string[]): Promise<ApiBuilderAbilities> {
  const [row] = await tx.execute<{ view: string[] | null; manage: string[] | null; approve: string[] | null }>(sql`
    select app.api_builder_company_ids('integration.api_view') as view, app.api_builder_company_ids('integration.api_manage') as manage,
      app.api_builder_company_ids('integration.api_approve') as approve`);
  const companies = { view: row?.view ?? [], manage: row?.manage ?? [], approve: row?.approve ?? [] };
  const has = (held: string[]) => companyIds ? coversAll(held, companyIds) : held.length > 0;
  return { view: has(companies.view), manage: has(companies.manage), approve: has(companies.approve), companies };
}

/** JSON with object keys sorted at every level, so a digest does not depend on key order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** What an approver approves: the exact action version and connection version, never their secret values. */
export function approvalDigest(actionVersionDigest: string, connectionVersionDigest: string): string {
  return sha256Hex(`api-approval:v1:${actionVersionDigest}:${connectionVersionDigest}`);
}

/** Same members, any order. */
export function sameCompanies(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');
}
