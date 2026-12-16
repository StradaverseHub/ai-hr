/**
 * AI-native rebuild S6b (docs/adr/2026-12-14-ai-native-rebuild.md, "Data sent to a model", gaps 2 and 3).
 *
 * Two facts decide what a type's name may tell the AI model, and this module is their only reader and writer outside
 * the type screens:
 *
 * - The sensitive mark (`ai_sensitive`, migration 9500) on each leave type, claim type, claim item and pay item. True
 *   keeps that type's name from the model: the record stays usable, but the turn sends a text placeholder in place of
 *   the name, the same one for that name throughout the turn, and the person sees the name again in the reply (part B,
 *   the harness disclosure step). A new type starts sensitive until an administrator clears the mark on the type's own
 *   settings screen, under that screen's existing permission.
 * - Each company's strict disclosure setting: when on, a turn about that company sends no name of any kind and the chat
 *   says what does leave. Off unless a group administrator turns it on in the AI Centre controls (no row means off). An
 *   AI turn counts as strict when its chat's company is strict, or when a strict company is one the caller administers
 *   by app.is_admin_for's predicate, read set-based: the same predicate that decides whose names an administrator's turn
 *   may send (review M15), so
 *   an administrator of a parent company is strict for a strict subsidiary, and a grant that releases no name (an
 *   employee's or a manager's) widens nothing. The same statement also says whether any company of the tenant is
 *   strict: a turn reads records of other companies than its chat's (who is away, a delegated decision, the person's own
 *   other employments), so while any company is strict no turn of the tenant sends a type's name (S6b follow-up,
 *   15 December 2026). A chat company id that is not well formed is refused, and the turn counts that as a failed read.
 *
 * Read budget, per AI turn (ADR 0181): `readAiTypeNameMarksTx` is ONE statement for the tenant's whole type catalogue,
 * by name, because a tool result names a type without its id (bounded by AI_TYPE_NAMES_MAX). It reads each of the four
 * type tables once through its plain tenant index (9500 adds the ones leave_type and claim_item lacked).
 * `readTurnStrictnessTx` is ONE statement (the tenant's strict companies through a definer, each tested against the
 * chat's company and the caller's grants, and counted), and none when the chat company id is malformed. `readTypeSensitivityTx`
 * is ONE statement for any set of type ids (one primary-key probe per id in its own table, at most 4 index scans), for
 * a page that shows the marks. None loops per row or per company in the application, and none takes the Access lock.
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

/** Distinct type names one turn reads. A tenant's catalogue is far smaller; past it the turn sends no type or person name. */
export const AI_TYPE_NAMES_MAX = 20_000;

/** One name a type shows, and whether any type of the tenant that shows exactly this name is marked sensitive. */
export type AiTypeNameMark = Readonly<{ name: string; sensitive: boolean }>;

/**
 * Part B, for the AI turn: every name the caller's tenant's types show, each with its mark, as ONE statement. A tool
 * result names a type by what the person sees, mostly without its id, so the turn needs the marks by name: a leave
 * type's name, code and each localized name (`i18n.<locale>.name`, string values only, as 9500 reads them); a claim
 * type's and a claim item's name; a pay item's code, name and payslip label. Archived types are included, because past
 * records still name them. A name shown by a sensitive type and by one that is not counts as sensitive. Each table is
 * read once, filtered by the tenant id as a bound value so the planner uses its tenant index (test: the plan at a
 * realistic row count); row security applies on top, so a type the caller cannot read is never released.
 */
export function aiTypeNameMarksQuery(tenantId: string) {
  return sql`
    select n.name, bool_or(n.sensitive) as sensitive from (
      select v.name, t.ai_sensitive as sensitive from public.leave_type t
       cross join lateral (
         select t.name union all select t.code
         union all
         select e.value->>'name' from jsonb_each(case when jsonb_typeof(t.i18n) = 'object' then t.i18n else '{}'::jsonb end) as e(locale, value)
          where jsonb_typeof(e.value) = 'object' and jsonb_typeof(e.value->'name') = 'string') as v(name)
       where t.tenant_id = ${tenantId}::uuid
      union all
      select t.name, t.ai_sensitive from public.claim_type t where t.tenant_id = ${tenantId}::uuid
      union all
      select t.name, t.ai_sensitive from public.claim_item t where t.tenant_id = ${tenantId}::uuid
      union all
      select v.name, t.ai_sensitive from public.pay_component t
       cross join lateral (values (t.code), (t.name), (t.label)) as v(name)
       where t.tenant_id = ${tenantId}::uuid
    ) n
    where n.name is not null and btrim(n.name) <> ''
    group by n.name
    limit ${AI_TYPE_NAMES_MAX + 1}`;
}

/**
 * `aiTypeNameMarksQuery` for `tenantId` (the caller's, as the transaction is bound to it) in the caller's transaction.
 * Null when the tenant shows more than AI_TYPE_NAMES_MAX names: the harness then closes the turn (its turn-disclosure
 * read). A tenant id that is not well formed throws, which the harness also treats as closed.
 */
export async function readAiTypeNameMarksTx(tx: Tx, tenantId: string): Promise<readonly AiTypeNameMark[] | null> {
  if (typeof tenantId !== 'string' || !UUID.test(tenantId)) throw new RangeError('A tenant id is required to read the type marks.');
  const rows = await tx.execute<{ name: string; sensitive: boolean }>(aiTypeNameMarksQuery(tenantId.toLowerCase()));
  const marks = [...rows].map((row) => Object.freeze({ name: String(row.name), sensitive: row.sensitive !== false }));
  return marks.length > AI_TYPE_NAMES_MAX ? null : Object.freeze(marks);
}

/** The one statement readTurnStrictnessTx runs, for the caller's tenant session, exported so a test can plan it.
 * Set-based (the read-cost ratchet, docs/adr/2026-12-14-access-primitive-sweep.md): the tenant's strict companies come
 * from the 9500 definer once and the session's administrator grants from app.current_grants() once, and the two sets
 * are joined. The join condition is app.is_admin_for's own body (migration 2303) word for word: a group-wide grant, a
 * grant on the company, or a grant on an ancestor of it (app.is_company_descendant, the tree owner app.is_admin_for
 * itself calls), so the answer is the per-company function's without calling it per company. The chat's own company
 * is checked first, and each EXISTS stops at its first match. test/harness-turn-disclosure-db.test.ts compares it with
 * app.is_admin_for over every grant shape. Throws RangeError for a chat company id that is not well formed. */
export function turnStrictnessQuery(companyId: string) {
  if (typeof companyId !== 'string' || !UUID.test(companyId)) throw new RangeError('A chat company id is required to read the strict setting.');
  return sql`
    select exists(select 1 from unnest(c.ids) as s(id) where s.id = ${companyId.toLowerCase()}::uuid)
           or exists(
             select 1 from unnest(c.ids) as s(id)
              join (select g.company_id from app.current_grants() as g where g.role in ('hr_admin', 'super_admin')) as a
                on a.company_id is null or a.company_id = s.id or app.is_company_descendant(s.id, a.company_id)) as strict,
           cardinality(c.ids) > 0 as any_strict
      from (select app.ai_strict_disclosure_companies(null::uuid[]) as ids) as c`;
}

/** What one AI turn reads of the strict settings (readTurnStrictnessTx). */
export type TurnStrictness = Readonly<{
  /** The turn sends no names: its chat's company is strict, or a strict company is one the caller administers. */
  strict: boolean;
  /** Some company of the caller's tenant is strict, whichever: the turn then sends no type's name (S6b follow-up). */
  anyStrict: boolean;
}>;

/**
 * Part B review (blocker 2) and its follow-up (15 December 2026), for the AI turn, in ONE statement in the caller's
 * transaction:
 * - `strict`: a turn in `companyId`'s chat must send no names. True when the chat's company is strict, or when a strict
 *   company is one the caller administers by app.is_admin_for's predicate (read set-based, turnStrictnessQuery): an
 *   hr_admin or super_admin grant on that company, on an ancestor of it, or group-wide. That is the predicate that decides whose names an administrator's turn may send (the
 *   harness tools' administeredEmployments, review M15), so the turn is strict wherever it could name someone of a
 *   strict company, and an employee's or a manager's grant widens nothing;
 * - `anyStrict`: any company of the tenant is strict. Reads that are not an administrator's also cross companies (who
 *   is away has no company filter, a delegated approver sees requests from any company, a person's own reads cover all
 *   their employments), so a type's name is withheld from every turn while any company is strict. People's names keep
 *   the rule above.
 * A chat company id that is not well formed (an empty one included) is refused with a RangeError before any statement,
 * and a failed or malformed answer throws: the harness counts both as a failed read (no name, the 'unavailable' notice),
 * never as the setting being on.
 */
export async function readTurnStrictnessTx(tx: Tx, companyId: string): Promise<TurnStrictness> {
  const [row] = await tx.execute<{ strict: unknown; any_strict: unknown }>(turnStrictnessQuery(companyId));
  if (typeof row?.strict !== 'boolean' || typeof row?.any_strict !== 'boolean') throw new TypeError('The strict read returned no answer.');
  // Strict for this chat implies a strict company exists; an answer saying otherwise is not trusted.
  if (row.strict && !row.any_strict) throw new TypeError('The strict read contradicted itself.');
  return Object.freeze({ strict: row.strict, anyStrict: row.any_strict });
}

/** Company ids one strict read may ask about. A turn's scope is far smaller; a tenant has far fewer companies. */
export const AI_STRICT_MAX_COMPANIES = 5000;

/**
 * The strict companies among `companyIds` under the caller's tenant (null: every strict company of the tenant), in one
 * statement in the caller's transaction. Malformed ids are not sent; a row whose company no longer exists is ignored.
 */
export async function readStrictDisclosureCompaniesTx(tx: Tx, companyIds: readonly string[] | null): Promise<ReadonlySet<string>> {
  if (companyIds !== null && companyIds.length > AI_STRICT_MAX_COMPANIES) throw new RangeError(`At most ${AI_STRICT_MAX_COMPANIES} companies per strict read.`);
  const ids = companyIds === null ? null : [...new Set(companyIds.filter((id) => typeof id === 'string' && UUID.test(id)).map((id) => id.toLowerCase()))];
  if (ids !== null && ids.length === 0) return new Set();
  const array = ids === null ? sql`null::uuid[]` : sql`${`{${ids.join(',')}}`}::uuid[]`;
  const [row] = await tx.execute<{ companies: string[] | string | null }>(sql`select app.ai_strict_disclosure_companies(${array})::text[] as companies`);
  return new Set(parseUuidList(row?.companies));
}

/** A text[] as the driver returns it: an array, or the array literal when it is not parsed. */
function parseUuidList(value: string[] | string | null | undefined): string[] {
  if (Array.isArray(value)) return value.map((id) => id.toLowerCase());
  if (typeof value !== 'string' || value === '{}') return [];
  return value.replace(/^\{|\}$/g, '').split(',').map((id) => id.trim().toLowerCase()).filter(Boolean);
}

/** `readTurnStrictnessTx`'s `strict` in its own tenant transaction; a failed or refused read answers strict. */
export function strictDisclosureForChat(ctx: SessionContext, companyId: string): Promise<boolean> {
  return withTenant(ctx, (tx) => readTurnStrictnessTx(tx, companyId)).then((answer) => answer.strict, () => true);
}

export type CompanyStrictDisclosure = Readonly<{ companyId: string; name: string; strict: boolean }>;

/**
 * The AI Centre switch's rows: every active company of the caller's tenant the caller can see, by name, with its strict
 * setting. One transaction, one statement (the definer is read once for the tenant, not per company).
 */
export function readCompanyStrictDisclosure(ctx: SessionContext): Promise<CompanyStrictDisclosure[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx.execute<{ companyId: string; name: string; strict: boolean }>(sql`
      select c.id::text as "companyId", c.legal_name as name, c.id = any(strict.ids) as strict
        from public.company c
        cross join (select app.ai_strict_disclosure_companies(null::uuid[]) as ids) strict
       where c.tenant_id = (select app.current_tenant_id()) and c.archived_at is null
       order by c.legal_name, c.id`);
    return [...rows].map((row) => Object.freeze({ companyId: row.companyId, name: row.name, strict: row.strict === true }));
  });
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
 * Turns one company's strict disclosure on or off. The database decides who may (a current group administrator, as a
 * person, never an agent) and that the company is the tenant's; this service refuses an agent, a session without a
 * person or a malformed request early, and records the change on the audit trail when the value moved. Returns the
 * value it replaced, as the database found it under the row's lock, so concurrent first-time sets record one change.
 */
export async function setAiStrictDisclosure(ctx: SessionContext, companyId: string, strict: boolean): Promise<{ previous: boolean; strict: boolean }> {
  if (typeof strict !== 'boolean' || typeof companyId !== 'string' || !UUID.test(companyId) || !ctx.userId || ctx.agent) throw new AiDisclosureSettingRefused();
  const company = companyId.toLowerCase();
  return withTenant(ctx, async (tx) => {
    let previous: boolean;
    try {
      const [row] = await tx.execute<{ previous: boolean }>(sql`select app.ai_strict_disclosure_set(${company}::uuid, ${strict}) as previous`);
      previous = row?.previous === true;
    } catch (error) {
      if (pgSqlState(error) === '42501') throw new AiDisclosureSettingRefused();
      throw error;
    }
    if (previous !== strict) {
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'ai-disclosure',
        aggregateId: company,
        eventType: 'ai-disclosure.strict-changed',
        actor: actorOf(ctx),
        payload: { companyId: company, before: { strict: previous }, after: { strict } },
      });
    }
    return { previous, strict };
  });
}
