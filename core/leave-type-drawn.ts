/**
 * 10581fd1 (owner-approved plan, D4) — WHAT IS STORED OF A LEAVE TYPE'S SETTINGS, AS SHORT TEXTS TO COMPARE.
 *
 * The leave type screen is drawn with these texts and each changed card sends back its own (lib/leave-type-card-fields.ts says
 * which). The save reads them again under the leave configuration lock, before its first write, and refuses a card that differs:
 * another administrator changed that section meanwhile.
 *
 * ONE EXPRESSION FOR BOTH SIDES. The page reads it as a column of the statement that reads the application rules, the save as a
 * column of the statement that reads the leave type, so neither costs a statement, and the same stored value gives the same text.
 * A leave year change that a background job still has to release counts as made: the job writes what this administrator chose.
 *
 * Read-only. Rows are read under the session's tenant and row security. Substrate: read-only, no event.
 */
import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { DRAWN_COLUMNS, DRAWN_MESSAGE_KEYS, tableField, type LeaveTypeDrawn } from '../lib/leave-type-card-fields';
import { A2C_OVERRIDE } from './leave';

/** What the database answers, before it is made into texts. */
export type StoredLeaveTypeDrawn = {
  type: Record<string, unknown>;
  reasons: unknown;
  schedule: unknown;
  /** The ticks of Allow proration in force, not the Leave Cycle beside them, which has a card of its own. */
  proration: unknown;
  /** Each table of the leave type that has not ended, by its lineage. */
  tables: Record<string, unknown>;
};

/** What a table's edit form shows of one version of it, on a row of `entitlement_template` under the name the statement gives it. */
const storedTableSql = (row: 'one' | 'entitlement_template'): SQL<unknown> => sql.raw(`jsonb_build_array(${[
  'id', 'name', 'valid_from', 'service_bands', 'carry_method', 'carry_days', 'carry_percent', 'carry_expiry_mode', 'carry_expiry_months', 'carry_expiry_month', 'carry_expiry_day',
].map((column) => `${row}.${column}`).join(', ')})`);
/** The same column for a reader that lists the tables themselves (core/entitlement-template.ts), so what the Entitlement Table step
 *  is drawn with is of the very rows it shows. */
export const listedTableDrawnSql = (): SQL<unknown> => storedTableSql('entitlement_template');

/** A column of a statement over `leave_type`, not aliased. Null for every other leave type, and for all of them without an id. */
export function leaveTypeDrawnSql(leaveTypeId: string | null): SQL<StoredLeaveTypeDrawn | null> {
  if (leaveTypeId === null) return sql<StoredLeaveTypeDrawn | null>`null::jsonb`;
  return sql<StoredLeaveTypeDrawn | null>`case when leave_type.id = ${leaveTypeId}::uuid then jsonb_build_object(
    'type', to_jsonb(leave_type),
    'reasons', (select coalesce(jsonb_agg(ticked.leave_reason_id order by ticked.leave_reason_id), '[]'::jsonb)
      from public.leave_type_reason ticked where ticked.leave_type_id = leave_type.id),
    'schedule', (select jsonb_build_array(own.enabled, own.run_hour, own.include_existing, own.include_new_joiners, own.stopped_reason)
      from public.leave_type_schedule own where own.leave_type_id = leave_type.id),
    'proration', (select jsonb_build_array(own.prorate_joiners, own.prorate_leavers)
      from public.leave_type_proration_rule own where own.leave_type_id = leave_type.id and own.tenant_id = leave_type.tenant_id
      order by own.effective_from desc, own.saved_at desc limit 1),
    'tables', (select coalesce(jsonb_object_agg(one.lineage_id, ${storedTableSql('one')}), '{}'::jsonb)
      from public.entitlement_template one where one.leave_type_id = leave_type.id and one.valid_to is null)) end`;
}

/** A value of more than a few characters is only ever compared, so its mark is enough and the page stays small. */
const LONGEST_KEPT = 24;
function textOf(value: unknown): string {
  const text = JSON.stringify(value ?? null);
  return text.length <= LONGEST_KEPT ? text : `#${createHash('sha256').update(text).digest('base64url').slice(0, 20)}`;
}

/** What the Entitlement Table step is drawn with: the default table and each table that has not ended, as the texts above. */
export function tablesStepDrawnOf(step: { defaultLineageId: string | null; tables: readonly { lineageId: string; drawn: unknown }[] }): LeaveTypeDrawn {
  return {
    default_entitlement_template_lineage_id: textOf(step.defaultLineageId),
    ...Object.fromEntries(step.tables.map((table) => [tableField(table.lineageId), textOf(table.drawn)])),
  };
}

/** The settings by name, each as its text. Null when the leave type was not found. */
export function leaveTypeDrawnOf(stored: StoredLeaveTypeDrawn | null | undefined): LeaveTypeDrawn | null {
  if (!stored) return null;
  const { type } = stored;
  const messages = (type.custom_messages ?? {}) as Record<string, unknown>;
  return {
    ...Object.fromEntries(DRAWN_COLUMNS.map((column) => [column, textOf(type[column])])),
    year_cycle: textOf(type.pending_year_cycle_job_id != null ? A2C_OVERRIDE : type.year_cycle_override),
    ...Object.fromEntries(DRAWN_MESSAGE_KEYS.map((key) => [`message:${key}`, textOf(messages[key])])),
    reasons: textOf(stored.reasons),
    schedule: textOf(stored.schedule),
    proration: textOf(stored.proration),
    ...Object.fromEntries(Object.entries(stored.tables ?? {}).map(([lineageId, table]) => [tableField(lineageId), textOf(table)])),
  };
}
