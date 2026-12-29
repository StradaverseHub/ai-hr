/**
 * df384f3d (migration 10930) — THE REASONS AN ADMINISTRATOR TICKED FOR A LEAVE TYPE (leave_type_reason), and the rule they
 * carry: a leave type whose Reason is Required has at least one active reason ticked.
 *
 * The one owner of the ticks: what a leave type's save may store, the write itself, the copy a duplicate gets, and what
 * Settings > Leave Reasons refuses to switch off. What the setting means to a form is lib/leave-reason-choice.ts; what an
 * application may record is core/leave-reason.ts.
 *
 *  · SAVING (D1). updateLeaveType makes a type Required, or changes its ticks, only when an active reason stays ticked. A
 *    type that was Required before any could be ticked keeps saving its other cards (D3): the rule is asked only of a save
 *    that touches it.
 *  · SWITCHING OFF (D4). The last active reason ticked for a Required type, active or not, is not switched off.
 *  · BOTH SIDES take the leave configuration lock FIRST (core/leave-dependency-lock.ts, exclusive) and read under it, so of
 *    two administrators saving at the same moment one is refused and neither can pass the other's check.
 *  · Ticks are kept, unread, while a type is Optional or Not shown.
 *
 * Only reasons of the leave type's own account can be ticked: every read names the tenant and the two foreign keys do too.
 * Applications already submitted are never read or changed here.
 */
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { anyUuid } from '../db/sql-arrays';
import { leaveReason, leaveType, leaveTypeReason } from '../db/schema';
import {
  leaveReasonChoiceRefusal, leaveReasonSettingOf, storedLeaveReasonSetting, type LeaveReasonSetting, type StoredLeaveReasonSetting,
} from '../lib/leave-reason-choice';

// ──────────────────────────── reading ────────────────────────────

/**
 * What a list of leave types reads beside employee_remark_required for lib/leave-reason-choice.ts leaveReasonRuleOf: each
 * type's ticked reasons come with the type, in the list's own statement. Asked only of a type that is Required, by the
 * primary key; null for the others. For a select whose only table is leave_type (the subselect names it).
 */
export const leaveReasonRuleColumns = {
  reasonShown: leaveType.reasonShown,
  tickedReasonIds: sql<string[] | null>`case when leave_type.employee_remark_required and leave_type.reason_shown
    then (select coalesce(jsonb_agg(ticked.leave_reason_id), '[]'::jsonb) from public.leave_type_reason ticked where ticked.leave_type_id = leave_type.id)
    end`,
};

const isTickedFor = (leaveTypeId: string): SQL<boolean> => sql<boolean>`exists(select 1 from public.leave_type_reason ticked
  where ticked.leave_type_id = ${leaveTypeId}::uuid and ticked.leave_reason_id = leave_reason.id)`;

/** One reason of the account as the settings card shows it for one leave type. */
export type LeaveTypeReasonOption = { id: string; name: string; active: boolean; ticked: boolean };

/** Every reason of the account with whether this leave type has it ticked, alphabetically. One statement. */
async function reasonOptionsTx(tx: Tx, tenantId: string, leaveTypeId: string): Promise<LeaveTypeReasonOption[]> {
  return tx
    .select({ id: leaveReason.id, name: leaveReason.name, active: leaveReason.active, ticked: isTickedFor(leaveTypeId) })
    .from(leaveReason)
    .where(eq(leaveReason.tenantId, tenantId))
    .orderBy(asc(sql`lower(${leaveReason.name})`), asc(leaveReason.name), asc(leaveReason.id));
}

/**
 * The same list for the Reason setting on Application Rules, as a column of that tab's own statement over the leave types
 * (core/read.ts listLeaveTypeApplicationRules), so opening the tab costs no statement more. Null for every other leave type,
 * and for all of them when no id is given: the other tabs do not show the setting.
 */
export const leaveTypeReasonOptionsSql = (leaveTypeId: string | null): SQL<LeaveTypeReasonOption[] | null> => leaveTypeId === null
  ? sql<LeaveTypeReasonOption[] | null>`null::jsonb`
  : sql<LeaveTypeReasonOption[] | null>`case when leave_type.id = ${leaveTypeId}::uuid then (
      select coalesce(jsonb_agg(jsonb_build_object('id', reason.id, 'name', reason.name, 'active', reason.active, 'ticked',
          exists(select 1 from public.leave_type_reason ticked where ticked.leave_type_id = leave_type.id and ticked.leave_reason_id = reason.id))
        order by lower(reason.name), reason.name, reason.id), '[]'::jsonb)
        from public.leave_reason reason where reason.tenant_id = leave_type.tenant_id) end`;

// ──────────────────────────── saving ────────────────────────────

/** What a save asks of the Reason field. `reasonIds` is the whole list ticked for a Required type; left out, the ticks stay
 *  as stored, as they do for every other setting. */
export type LeaveTypeReasonChoice =
  | { setting: 'required'; reasonIds?: readonly string[] }
  | { setting: 'optional' | 'hidden' };

/**
 * Why a choice was refused. `chooseOne`: Required with no active reason ticked. `noneToChoose`: the same, and the account has
 * no active reason to tick. `unavailable`: an id that is not an active reason of this account, which is all that a made-up id,
 * another account's id and a reason just switched off can be told. A switched off reason that was ticked already may stay.
 */
export type LeaveTypeReasonRefusal = 'chooseOne' | 'noneToChoose' | 'unavailable';
export class LeaveTypeReasonError extends Error {
  constructor(readonly reason: LeaveTypeReasonRefusal) {
    super(`leave-type-reason-refused:${reason}`);
    this.name = 'LeaveTypeReasonError';
  }
}

/** What the leave type's history says about its Reason field: the setting, and the reasons ticked, by name. */
export type LeaveTypeReasonAudit = { reasonField: LeaveReasonSetting; reasonsToChoose: string | null };
export type LeaveTypeReasonChange = {
  columns: StoredLeaveReasonSetting;
  add: string[];
  remove: string[];
  before: LeaveTypeReasonAudit;
  after: LeaveTypeReasonAudit;
};

/** The choice, checked UNDER the leave configuration lock the caller holds. One statement; nothing is written here. */
export async function checkLeaveTypeReasonChoiceTx(
  tx: Tx,
  p: { tenantId: string; leaveTypeId: string; before: StoredLeaveReasonSetting; choice: LeaveTypeReasonChoice },
): Promise<LeaveTypeReasonChange> {
  const options = await reasonOptionsTx(tx, p.tenantId, p.leaveTypeId);
  const byId = new Map(options.map((option) => [option.id.toLowerCase(), option]));
  const asked = p.choice.setting === 'required' && p.choice.reasonIds !== undefined
    ? new Set(p.choice.reasonIds.map((id) => id.trim().toLowerCase()))
    : null;
  for (const id of asked ?? []) {
    const option = byId.get(id);
    if (!option || (!option.active && !option.ticked)) throw new LeaveTypeReasonError('unavailable');
  }
  const stays = (option: LeaveTypeReasonOption) => (asked ? asked.has(option.id.toLowerCase()) : option.ticked);
  const add = options.filter((option) => stays(option) && !option.ticked).map((option) => option.id);
  const remove = options.filter((option) => option.ticked && !stays(option)).map((option) => option.id);
  const before = leaveReasonSettingOf(p.before);
  const refusal = leaveReasonChoiceRefusal({
    before,
    after: p.choice.setting,
    ticksChange: add.length + remove.length > 0,
    ticked: options.filter(stays),
    anyActive: options.some((option) => option.active),
  });
  if (refusal) throw new LeaveTypeReasonError(refusal);
  const named = (rows: readonly LeaveTypeReasonOption[]) => rows.map((option) => option.name).join(', ') || null;
  return {
    columns: storedLeaveReasonSetting(p.choice.setting),
    add,
    remove,
    before: { reasonField: before, reasonsToChoose: named(options.filter((option) => option.ticked)) },
    after: { reasonField: p.choice.setting, reasonsToChoose: named(options.filter(stays)) },
  };
}

/** Writes the checked change: the rows taken away, then the rows added. At most two statements, none when the ticks stay. */
export async function writeLeaveTypeReasonsTx(tx: Tx, ctx: SessionContext, leaveTypeId: string, change: Pick<LeaveTypeReasonChange, 'add' | 'remove'>): Promise<void> {
  if (change.remove.length > 0) {
    await tx.delete(leaveTypeReason)
      .where(and(eq(leaveTypeReason.leaveTypeId, leaveTypeId), anyUuid(leaveTypeReason.leaveReasonId, change.remove)));
  }
  if (change.add.length > 0) {
    await tx.insert(leaveTypeReason).values(change.add.map((leaveReasonId) => ({
      leaveTypeId, leaveReasonId, tenantId: ctx.tenantId, createdBy: ctx.userId ?? null,
    })));
  }
}

/** Duplicate: the copy starts with the reasons ticked for the leave type it was made from. One statement. */
export async function copyLeaveTypeReasonsTx(tx: Tx, ctx: SessionContext, p: { fromLeaveTypeId: string; toLeaveTypeId: string }): Promise<void> {
  await tx.execute(sql`insert into public.leave_type_reason (leave_type_id, leave_reason_id, tenant_id, created_by)
    select ${p.toLeaveTypeId}::uuid, ticked.leave_reason_id, ticked.tenant_id, ${ctx.userId ?? null}::uuid
      from public.leave_type_reason ticked
     where ticked.leave_type_id = ${p.fromLeaveTypeId}::uuid and ticked.tenant_id = ${ctx.tenantId}::uuid`);
}

// ──────────────────────────── keeping one ────────────────────────────

export type LeaveTypeNeedingReason = { id: string; name: string; inactive: boolean };

/** D4 — the last active reason of a Required leave type is not switched off. Carries the leave types, for the message. */
export class LeaveReasonNeededError extends Error {
  constructor(readonly reasonName: string, readonly leaveTypes: readonly LeaveTypeNeedingReason[]) {
    super(`leave-reason-needed:${leaveTypes.length}`);
    this.name = 'LeaveReasonNeededError';
  }
}

/** Refuses while a Required leave type, active or not, would be left with no active reason ticked. Runs under the leave
 *  configuration lock. One statement. */
export async function assertLeaveReasonNotNeededTx(tx: Tx, p: { tenantId: string; reason: { id: string; name: string } }): Promise<void> {
  const rows = await tx
    .select({ id: leaveType.id, name: leaveType.name, inactive: sql<boolean>`${leaveType.archivedAt} is not null` })
    .from(leaveTypeReason)
    .innerJoin(leaveType, eq(leaveType.id, leaveTypeReason.leaveTypeId))
    .where(and(
      eq(leaveTypeReason.tenantId, p.tenantId),
      eq(leaveTypeReason.leaveReasonId, p.reason.id),
      eq(leaveType.employeeRemarkRequired, true),
      eq(leaveType.reasonShown, true),
      sql`not exists(select 1 from public.leave_type_reason other join public.leave_reason still on still.id = other.leave_reason_id and still.active
        where other.leave_type_id = ${leaveType.id} and other.leave_reason_id <> ${p.reason.id}::uuid)`,
    ))
    .orderBy(asc(leaveType.name), asc(leaveType.id));
  if (rows.length > 0) throw new LeaveReasonNeededError(p.reason.name, rows);
}
