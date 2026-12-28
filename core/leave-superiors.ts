/**
 * The people above an employee on the reporting line, for leave approval (board bf9cab9e, migration 10830).
 *
 * A Direct Superior level asks the first, second, third, fourth or fifth person above the employee. Who that is comes from
 * ONE walk, app.leave_superiors: the current administrative line, at most five steps, never the employee, ending at a loop
 * or where nobody is recorded. The steps of a new request, the CC list, the decision, the inbox, the reminders, Approve on
 * Behalf and the three database functions that answer for an approver outside the reporting line all ask it.
 *
 * Level 1 keeps the wider rule it shares with every other module (core/approvals.ts assertCanDecide): any current
 * administrative manager decides it. Levels 2 to 5 are decided here.
 *
 * A leaf of the leave pack: it imports the shared decision rule and nothing else of leave.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { SUPERIOR_LEVEL_KINDS, superiorDepthOf } from '../lib/leave-approval-kinds';
import { isCallerOwnEmploymentSql, type TaskCallerSql } from './approvals';

/** The superiors of one employee, nearest first: [0] is the person they report to, at most five. */
export async function leaveSuperiorsTx(tx: Tx, employmentId: string): Promise<string[]> {
  const rows = await tx.execute<{ id: string }>(sql`select s.superior_employment_id as id from app.leave_superiors(array[${employmentId}::uuid]) s order by s.depth`);
  return [...rows].map((row) => row.id);
}

const kindArray = (kinds: readonly string[]): SQL => sql.raw(`array[${kinds.map((kind) => {
  if (!/^[a-z_]+$/.test(kind)) throw new Error('Unexpected leave approver kind');
  return `'${kind}'`;
}).join(',')}]::text[]`);
const ALL_LEVELS = kindArray(SUPERIOR_LEVEL_KINDS);
const HIGHER_LEVELS = kindArray(SUPERIOR_LEVEL_KINDS.slice(1));

/** Whether a step's kind asks a superior above the first level. */
export const isHigherSuperiorSql = (kind: SQL): SQL => sql`${kind}=any(${HIGHER_LEVELS})`;
/** The level a superior kind stands for, 1 to 5. */
export const superiorDepthSql = (kind: SQL): SQL => sql`array_position(${ALL_LEVELS},${kind})`;

/**
 * May the caller decide a level that asks a superior above the first? 'allow', 'refuse', or 'none' when nobody holds that
 * level for this employee. The same answer as app.leave_turn_caller and app.leave_stand_in_targets (10830):
 *   - the person who holds exactly this level, while they are employed. A superior at another level, or a former one, does not;
 *   - somebody who stands in for that person, when ONE cover reaches the employee and every superior between them. So the
 *     employee's own superior never clears the second level by standing in for it.
 * `caller`: what a list statement has read about its caller already (core/approvals.ts TaskCallerSql).
 */
export function higherSuperiorDecisionSql(ctx: SessionContext, subject: SQL, kind: SQL, taskType: SQL, caller?: TaskCallerSql): SQL {
  const person = ctx.personId ?? null;
  if (person === null) return sql`'refuse'`;
  const holder = sql`superior.superior_employment_id`;
  const standsIn = caller ? sql`cover.manager_employment_id=any(${caller.own})`
    : sql`exists(select 1 from public.employment stand_in where stand_in.id=cover.manager_employment_id and stand_in.person_id::text=${person}::text)`;
  return sql`coalesce((select case
      when ${isCallerOwnEmploymentSql(ctx, holder, caller)} and exists(select 1 from public.employment held where held.id=${holder} and held.voided_at is null
        and (held.terminated_on is null or held.terminated_on>=(now() at time zone 'Asia/Kuala_Lumpur')::date)) then 'allow'
      when exists(select 1 from public.reporting_line cover
        where cover.subordinate_employment_id=${holder} and cover.line_type='delegate' and cover.superseded_at is null
         and cover.valid_from<=current_date and (cover.valid_to is null or cover.valid_to>current_date) and ${standsIn}
         and app.delegation_line_covers(cover.id,${subject},'leave',${taskType}::text)
         and not exists(select 1 from unnest(superior.between_employment_ids) as middle(id)
          where app.delegation_line_covers(cover.id,middle.id,'leave',${taskType}::text) is not true)) then 'allow'
      else 'refuse' end
     from app.leave_superiors(array[${subject}]) superior where superior.depth=${superiorDepthSql(kind)}),'none')`;
}

const HIGHER_SUPERIOR = ["manager's manager", 'third-level superior', 'fourth-level superior', 'fifth-level superior'] as const;
const nobodyHolds = (who: string) => `No ${who} is recorded for this employee — an admin must decide`;
const onlyHolder = (who: string, label: string) => `Only the ${who} or HR can decide this ${label}`;
/** Every refusal of assertHigherSuperiorTx, in the words of a leave request. */
export const HIGHER_SUPERIOR_REFUSALS: readonly string[] = HIGHER_SUPERIOR.flatMap((who) => [nobodyHolds(who), onlyHolder(who, 'leave request')]);

/** The decision gate of a level above the first, for a caller who is neither the employee nor their HR. */
export async function assertHigherSuperiorTx(tx: Tx, ctx: SessionContext, subjectEmploymentId: string, kind: string, label: string, taskType: string): Promise<void> {
  const who = HIGHER_SUPERIOR[(superiorDepthOf(kind) ?? 0) - 2];
  if (!who) throw new Error('Unexpected leave approver kind');
  const [row] = await tx.execute<{ answer: string }>(sql`select ${higherSuperiorDecisionSql(ctx, sql`${subjectEmploymentId}::uuid`, sql`${kind}::text`, sql`${taskType}::text`)} as answer`);
  if (row?.answer === 'allow') return;
  throw new Error(row?.answer === 'none' ? nobodyHolds(who) : onlyHolder(who, label));
}
