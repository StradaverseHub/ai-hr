/**
 * LEAVE REASONS (board f03e1456, migration 10190) — the tenant's ONE flat list of reasons an employee picks from on the
 * leave application form, managed on Leave Settings > Leave Reasons.
 *
 * FLAT, ON PURPOSE. No category, group, section or per-leave-type list: the reporter asked for one list that is simple
 * to scan. Shared by every company of the tenant, as leave types are.
 *
 * NEVER DELETED. A reason is created active, may be renamed, deactivated and activated again. The application role
 * has no DELETE on the table. Deactivating takes it off NEW applications only.
 *
 * HISTORY IS THE APPLICATION'S OWN TEXT. An application stores the reason's wording as it was when the employee
 * submitted (or last edited) it in leave_request.reason, beside leave_request.leave_reason_id. Every screen, approval
 * and export keeps reading `reason`, so renaming or deactivating a reason never changes a recorded application.
 *
 * WHO. Everyone in the tenant reads the list (the form offers its active reasons). Only an administrator writes it:
 * the page and its actions are behind requireAdmin on the leaveConfig screen key, each write below checks isAdmin
 * again, and the table's row security refuses a non-administrator's insert or update (10190).
 *
 * THE APPLICATION SIDE. resolveLeaveReasonForApplicationTx is the one place a submitted reason is decided. A listed
 * reason must exist in the caller's tenant and be active at submit; its name is read on the server, never taken from
 * the form. A caller that offers the list (the web forms, `listedOnly`) may not send typed text once the tenant has an
 * active reason. Callers that do not offer it (the mobile app until its own release, importers, the assistant) keep
 * sending typed text, stored as typed. Whether a reason is required stays as it is today: optional.
 *
 * Every write runs under withTenant and appends a DomainEvent (substrate discipline).
 */
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { appendEvent, actorOf } from '../db/events';
import { leaveReason } from '../db/schema';
import { isAdmin } from '../lib/authz-model';

/** The longest reason name, in characters (10190's leave_reason_name_check). */
export const LEAVE_REASON_NAME_MAX = 100;

export type LeaveReasonRow = { id: string; name: string; active: boolean };
export type LeaveReasonOption = { id: string; name: string };

/** Only an administrator manages the list. */
export class LeaveReasonAdminRequiredError extends Error {
  constructor() {
    super('Only an HR administrator can manage leave reasons.');
    this.name = 'LeaveReasonAdminRequiredError';
  }
}

/** A blank name (spaces only counts as blank). */
export class LeaveReasonNameRequiredError extends Error {
  constructor() {
    super('Enter a reason name.');
    this.name = 'LeaveReasonNameRequiredError';
  }
}

/** Longer than LEAVE_REASON_NAME_MAX characters. */
export class LeaveReasonNameTooLongError extends Error {
  constructor() {
    super(`A reason name can be at most ${LEAVE_REASON_NAME_MAX} characters.`);
    this.name = 'LeaveReasonNameTooLongError';
  }
}

/** Another reason of the tenant already has this name, ignoring case. Carries the name for the message. */
export class LeaveReasonNameTakenError extends Error {
  readonly reasonName: string;
  constructor(reasonName: string) {
    super(`A leave reason named "${reasonName}" already exists.`);
    this.name = 'LeaveReasonNameTakenError';
    this.reasonName = reasonName;
  }
}

/** The reason to edit, activate or deactivate is not one of the tenant's. */
export class LeaveReasonNotFoundError extends Error {
  constructor() {
    super('This leave reason no longer exists.');
    this.name = 'LeaveReasonNotFoundError';
  }
}

/** The chosen reason is not an active reason of the caller's tenant (deactivated since the form was opened, or a
 *  forged id). Nothing is written. */
export class LeaveReasonUnavailableError extends Error {
  constructor() {
    super('The selected reason is no longer available. Choose another reason.');
    this.name = 'LeaveReasonUnavailableError';
  }
}

/** A form that offers the list sent typed text while the tenant has active reasons. */
export class LeaveReasonNotListedError extends Error {
  constructor() {
    super('Choose a reason from the list.');
    this.name = 'LeaveReasonNotListedError';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Trimmed, inner whitespace runs folded to one space, then checked for blank and length (in characters, as the
 *  database's char_length counts them). */
export function cleanLeaveReasonName(raw: unknown): string {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new LeaveReasonNameRequiredError();
  if ([...name].length > LEAVE_REASON_NAME_MAX) throw new LeaveReasonNameTooLongError();
  return name;
}

function assertAdmin(ctx: SessionContext) {
  if (!isAdmin(ctx)) throw new LeaveReasonAdminRequiredError();
}

/** 23505 anywhere in the cause chain (the same walk as core/clocking-location.ts). */
function isUniqueViolation(e: unknown): boolean {
  let cur = e as { code?: string; cause?: unknown } | null | undefined;
  for (let i = 0; cur && i < 4; i++) {
    if (cur.code === '23505') return true;
    cur = cur.cause as { code?: string; cause?: unknown } | null | undefined;
  }
  return false;
}

const byName = [asc(sql`lower(${leaveReason.name})`), asc(leaveReason.name), asc(leaveReason.id)];

/** Every reason of the tenant, active and inactive, alphabetically: the Leave Reasons page. */
export async function listLeaveReasons(ctx: SessionContext): Promise<LeaveReasonRow[]> {
  return withTenant(ctx, (tx) => tx
    .select({ id: leaveReason.id, name: leaveReason.name, active: leaveReason.active })
    .from(leaveReason)
    .orderBy(...byName));
}

/** The active reasons, alphabetically: what the leave application forms offer. Empty until HR adds the first one,
 *  and then the forms keep today's typed box. */
export async function listActiveLeaveReasons(ctx: SessionContext): Promise<LeaveReasonOption[]> {
  return withTenant(ctx, (tx) => tx
    .select({ id: leaveReason.id, name: leaveReason.name })
    .from(leaveReason)
    .where(eq(leaveReason.active, true))
    .orderBy(...byName));
}

async function assertNameFree(tx: Tx, name: string, exceptId: string | null) {
  const [clash] = await tx
    .select({ id: leaveReason.id })
    .from(leaveReason)
    .where(and(
      sql`lower(${leaveReason.name}) = lower(${name})`,
      exceptId ? ne(leaveReason.id, exceptId) : undefined,
    ))
    .limit(1);
  if (clash) throw new LeaveReasonNameTakenError(name);
}

/** Add a reason. Active at once, so new applications can choose it. */
export async function createLeaveReason(ctx: SessionContext, p: { name: string }): Promise<{ id: string }> {
  assertAdmin(ctx);
  const name = cleanLeaveReasonName(p.name);
  return withTenant(ctx, async (tx) => {
    await assertNameFree(tx, name, null);
    const [row] = await tx
      .insert(leaveReason)
      .values({ tenantId: ctx.tenantId, name, active: true, createdBy: ctx.userId ?? null, updatedBy: ctx.userId ?? null })
      .returning({ id: leaveReason.id })
      .catch((e) => {
        if (isUniqueViolation(e)) throw new LeaveReasonNameTakenError(name);
        throw e;
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-reason',
      aggregateId: row.id,
      eventType: 'leave-reason.created',
      actor: actorOf(ctx),
      payload: { name },
    });
    return row;
  });
}

async function lockReason(tx: Tx, id: string) {
  if (!UUID.test(id)) throw new LeaveReasonNotFoundError();
  const [row] = await tx
    .select({ id: leaveReason.id, name: leaveReason.name, active: leaveReason.active })
    .from(leaveReason)
    .where(eq(leaveReason.id, id))
    .limit(1)
    .for('update');
  if (!row) throw new LeaveReasonNotFoundError();
  return row;
}

/** Rename a reason. New applications record the new name; applications already submitted keep the wording they
 *  recorded. Saving the same name is a no-op (no event). */
export async function renameLeaveReason(ctx: SessionContext, p: { id: string; name: string }): Promise<void> {
  assertAdmin(ctx);
  const name = cleanLeaveReasonName(p.name);
  await withTenant(ctx, async (tx) => {
    const before = await lockReason(tx, p.id);
    if (before.name === name) return;
    await assertNameFree(tx, name, before.id);
    await tx
      .update(leaveReason)
      .set({ name, updatedAt: sql`now()`, updatedBy: ctx.userId ?? null })
      .where(eq(leaveReason.id, before.id))
      .catch((e) => {
        if (isUniqueViolation(e)) throw new LeaveReasonNameTakenError(name);
        throw e;
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-reason',
      aggregateId: before.id,
      eventType: 'leave-reason.renamed',
      actor: actorOf(ctx),
      payload: { before: before.name, after: name },
    });
  });
}

/** Activate or deactivate a reason. Deactivated, it is no longer offered or accepted on new applications; nothing
 *  recorded changes. Setting the state it already has is a no-op (no event). */
export async function setLeaveReasonActive(ctx: SessionContext, p: { id: string; active: boolean }): Promise<void> {
  assertAdmin(ctx);
  await withTenant(ctx, async (tx) => {
    const before = await lockReason(tx, p.id);
    if (before.active === p.active) return;
    await tx
      .update(leaveReason)
      .set({ active: p.active, updatedAt: sql`now()`, updatedBy: ctx.userId ?? null })
      .where(eq(leaveReason.id, before.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-reason',
      aggregateId: before.id,
      eventType: p.active ? 'leave-reason.activated' : 'leave-reason.deactivated',
      actor: actorOf(ctx),
      payload: { name: before.name },
    });
  });
}

/**
 * Decide the reason an application records, inside the submitting transaction (tenant row security applies).
 *  - `leaveReasonId` given: it must be an active reason of the tenant; the application records its CURRENT name and
 *    its id. Anything else is LeaveReasonUnavailableError.
 *  - otherwise the typed `reason` is recorded as given, with no id. When `listedOnly` (a form that offers the list)
 *    and the tenant has an active reason, non-blank typed text is LeaveReasonNotListedError.
 */
export async function resolveLeaveReasonForApplicationTx(
  tx: Tx,
  p: { leaveReasonId?: string | null; reason?: string | null; listedOnly?: boolean },
): Promise<{ reason: string | null; leaveReasonId: string | null }> {
  const id = p.leaveReasonId?.trim();
  if (id) {
    if (!UUID.test(id)) throw new LeaveReasonUnavailableError();
    const [row] = await tx
      .select({ id: leaveReason.id, name: leaveReason.name, active: leaveReason.active })
      .from(leaveReason)
      .where(eq(leaveReason.id, id))
      .limit(1);
    if (!row || !row.active) throw new LeaveReasonUnavailableError();
    return { reason: row.name, leaveReasonId: row.id };
  }
  if (p.listedOnly && p.reason?.trim()) {
    const [listed] = await tx
      .select({ id: leaveReason.id })
      .from(leaveReason)
      .where(eq(leaveReason.active, true))
      .limit(1);
    if (listed) throw new LeaveReasonNotListedError();
  }
  return { reason: p.reason ?? null, leaveReasonId: null };
}
