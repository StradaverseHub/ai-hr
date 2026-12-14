/**
 * AI-native rebuild S6b (docs/adr/2026-12-14-ai-native-rebuild.md, "Data sent to a model", gaps 2 and 3).
 *
 * Two facts decide what a type's name may tell the AI model, and this module is their only reader and writer outside
 * the type screens:
 *
 * - The sensitive mark (`ai_sensitive`, migration 9500) on each leave type, claim type, claim item and pay item. True
 *   keeps that type's name from the model: the record stays usable, but the turn names it "a withheld leave type"
 *   with a stable placeholder per type (the harness's job, part B). A new type starts sensitive until an
 *   administrator clears the mark on the type's own settings screen, under that screen's existing permission.
 * - The tenant's strict disclosure setting: when on, no name of any kind is sent and the chat says what does leave.
 *   Off unless a group administrator turns it on in the AI Centre controls (no row means off).
 *
 * Read budget, per AI turn (ADR 0181): `readTypeSensitivityTx` is ONE statement for every type the turn touches,
 * whatever their number and kind (one primary-key probe per id in its own table, at most 4 index scans), inside the
 * caller's transaction; `readAiStrictDisclosureTx` is ONE statement (a primary-key read through a definer). Neither
 * loops per row or per company, and neither takes the Access lock. Pages that show the marks use the same reader once.
 *
 * Fail closed: an id the reader cannot see under the caller's tenant (another tenant's, deleted, malformed) is
 * reported sensitive, so a missing answer can never release a name.
 */
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { pgSqlState } from '../lib/db-error';

export const AI_SENSITIVE_TYPE_KINDS = ['leave_type', 'claim_type', 'claim_item', 'pay_component'] as const;
export type AiSensitiveTypeKind = (typeof AI_SENSITIVE_TYPE_KINDS)[number];
export type AiSensitiveTypeRef = Readonly<{ kind: AiSensitiveTypeKind; id: string }>;

/** Types one read may ask about. A turn touches far fewer; a page shows one tenant's catalogue. */
export const AI_SENSITIVITY_MAX_REFS = 5000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The marks one read returned. `sensitive` is true for anything the read did not find (fail closed). */
export type TypeSensitivity = Readonly<{
  sensitive(kind: AiSensitiveTypeKind, id: string): boolean;
  /** Whether the read found the type under the caller's tenant. */
  known(kind: AiSensitiveTypeKind, id: string): boolean;
}>;

const keyOf = (kind: AiSensitiveTypeKind, id: string) => `${kind}:${id.toLowerCase()}`;

function sensitivityOf(found: ReadonlyMap<string, boolean>): TypeSensitivity {
  return Object.freeze({
    sensitive: (kind: AiSensitiveTypeKind, id: string) => found.get(keyOf(kind, id)) !== false,
    known: (kind: AiSensitiveTypeKind, id: string) => found.has(keyOf(kind, id)),
  });
}

/**
 * Which of `refs` are sensitive under the caller's tenant: one statement, in the caller's transaction (a
 * `withTenant` transaction, whose tenant it reads). Duplicates and malformed ids are dropped before the read; a
 * malformed or unseen id is sensitive.
 */
export async function readTypeSensitivityTx(tx: Tx, refs: readonly AiSensitiveTypeRef[]): Promise<TypeSensitivity> {
  if (refs.length > AI_SENSITIVITY_MAX_REFS) throw new RangeError(`At most ${AI_SENSITIVITY_MAX_REFS} types per sensitivity read.`);
  const ids: Record<AiSensitiveTypeKind, Set<string>> = {
    leave_type: new Set(), claim_type: new Set(), claim_item: new Set(), pay_component: new Set(),
  };
  for (const ref of refs) {
    if (!AI_SENSITIVE_TYPE_KINDS.includes(ref.kind)) throw new TypeError('Unknown sensitive type kind.');
    if (typeof ref.id === 'string' && UUID.test(ref.id)) ids[ref.kind].add(ref.id.toLowerCase());
  }
  const found = new Map<string, boolean>();
  if (AI_SENSITIVE_TYPE_KINDS.every((kind) => ids[kind].size === 0)) return sensitivityOf(found);
  const array = (kind: AiSensitiveTypeKind) => sql`${`{${[...ids[kind]].join(',')}}`}::uuid[]`;
  // The caller's tenant once per statement; row security applies on top.
  const tenant = sql`(select app.current_tenant_id())`;
  const rows = await tx.execute<{ kind: AiSensitiveTypeKind; id: string; sensitive: boolean }>(sql`
    select 'leave_type'::text as kind, t.id::text as id, t.ai_sensitive as sensitive from public.leave_type t
     where t.id = any(${array('leave_type')}) and t.tenant_id = ${tenant}
    union all
    select 'claim_type', t.id::text, t.ai_sensitive from public.claim_type t
     where t.id = any(${array('claim_type')}) and t.tenant_id = ${tenant}
    union all
    select 'claim_item', t.id::text, t.ai_sensitive from public.claim_item t
     where t.id = any(${array('claim_item')}) and t.tenant_id = ${tenant}
    union all
    select 'pay_component', t.id::text, t.ai_sensitive from public.pay_component t
     where t.id = any(${array('pay_component')}) and t.tenant_id = ${tenant}`);
  for (const row of rows) found.set(keyOf(row.kind, row.id), row.sensitive === true);
  return sensitivityOf(found);
}

/** `readTypeSensitivityTx` in its own tenant transaction, for a page that shows the marks. */
export function readTypeSensitivity(ctx: SessionContext, refs: readonly AiSensitiveTypeRef[]): Promise<TypeSensitivity> {
  return withTenant(ctx, (tx) => readTypeSensitivityTx(tx, refs));
}

/** The caller's tenant's strict disclosure setting (false when never set): one statement, in the caller's transaction. */
export async function readAiStrictDisclosureTx(tx: Tx): Promise<boolean> {
  const [row] = await tx.execute<{ strict: boolean }>(sql`select app.ai_strict_disclosure() as strict`);
  return row?.strict === true;
}

/** `readAiStrictDisclosureTx` in its own tenant transaction, for the AI Centre controls. */
export function readAiStrictDisclosure(ctx: SessionContext): Promise<boolean> {
  return withTenant(ctx, (tx) => readAiStrictDisclosureTx(tx));
}

/**
 * A type's mark is changed by a person on the type's settings screen, never by an AI principal: the model must not
 * lower its own disclosure guard. The type services call this before writing a supplied mark.
 */
export function assertAiMarkChangedByPerson(ctx: SessionContext): void {
  if (ctx.agent) throw new Error('Only a person can change whether a type\'s name is kept from the AI.');
}

export class AiDisclosureSettingRefused extends Error {
  constructor() { super('Only a group administrator can change what the AI is sent.'); this.name = 'AiDisclosureSettingRefused'; }
}

/**
 * Turns the tenant's strict disclosure on or off. The database decides who may (a current group administrator, as a
 * person, never an agent); this service refuses an agent or a session without a person early and records the change
 * on the audit trail when the value moved. Returns the value it replaced.
 */
export async function setAiStrictDisclosure(ctx: SessionContext, strict: boolean): Promise<{ previous: boolean; strict: boolean }> {
  if (typeof strict !== 'boolean' || !ctx.userId || ctx.agent) throw new AiDisclosureSettingRefused();
  return withTenant(ctx, async (tx) => {
    let previous: boolean;
    try {
      const [row] = await tx.execute<{ previous: boolean }>(sql`select app.ai_strict_disclosure_set(${strict}) as previous`);
      previous = row?.previous === true;
    } catch (error) {
      if (pgSqlState(error) === '42501') throw new AiDisclosureSettingRefused();
      throw error;
    }
    if (previous !== strict) {
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'ai-disclosure',
        aggregateId: ctx.tenantId,
        eventType: 'ai-disclosure.strict-changed',
        actor: actorOf(ctx),
        payload: { before: { strict: previous }, after: { strict } },
      });
    }
    return { previous, strict };
  });
}
