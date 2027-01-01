/**
 * WHOM A GENERATE ENTITLEMENT RUN FAILED FOR (board 470dbc9d), for the tests that draw the list: one fictional employee for each reason a
 * run can keep, and a server that answers as core/leave-generation-failed.ts does.
 */
import type { ReadFailed } from '../../components/leave/generate-result';
import type { GenerationFailedRow } from '../../lib/leave-generation-people';
import { GENERATION_FAILED_REASONS, NOT_CLEARED_BY_GENERATING, type GenerationFailedReason, type GenerationReasonDetail } from '../../lib/leave-generation-status';
import type { LeaveGenerationFailedPage } from '../../packs/leave/service';

export const RUN = '7f4a1c2e-0000-4000-8000-000000000001';
export const TYPE = '99999999-9999-4999-8999-999999999999';
export const TABLE = '88888888-8888-4888-8888-888888888888';
export const who = (n: number) => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`;

/** What the run keeps with the reasons about a table. */
export const DETAIL: Partial<Record<GenerationFailedReason, GenerationReasonDetail>> = {
  no_table: { kind: 'no_table', on: '2027-01-01' },
  no_tables: { kind: 'no_tables', on: '2027-01-01' },
  no_tier: { kind: 'no_tier', on: '2027-01-01', tableId: TABLE, tableName: 'Annual Leave: Office', years: 0, fromYears: 1 },
  zero_days: { kind: 'zero_days', on: '2027-01-01', tableId: TABLE, tableName: 'Annual Leave: Office', years: 3 },
  table_later: { kind: 'table_later', on: '2027-01-01', tableId: TABLE, tableName: 'Annual Leave: Office', years: 3 },
};
export const failed = (n: number, reason: GenerationFailedReason, over: Partial<GenerationFailedRow> = {}): GenerationFailedRow => ({
  employmentId: who(n), name: `Fictional Person ${String(n).padStart(2, '0')}`, employeeCode: `FP-${n}`, leaveTypeId: TYPE, leaveTypeName: 'Annual Leave', reason,
  detail: DETAIL[reason] ?? null, ...over,
});
/** One employee for each reason there is, in the order of the list. */
export const everyReason = GENERATION_FAILED_REASONS.map((reason, i) => failed(i + 1, reason));

/** The server's own answer (core/leave-generation-failed.ts), over these rows. */
export const failedServer = (all: GenerationFailedRow[], size = 25): ReadFailed => async ({ reason, search, after }) => {
  const found = all.filter((r) => (!reason || r.reason === reason) && `${r.name} ${r.employeeCode}`.toLowerCase().includes(search.trim().toLowerCase()));
  const from = after ? found.findIndex((r) => `${r.employmentId}|${r.leaveTypeId ?? ''}` === after) + 1 : 0;
  const rows = found.slice(from, from + size);
  const last = rows.at(-1);
  const employees = (of: GenerationFailedRow[]) => new Set(of.map((r) => r.employmentId)).size;
  const value: LeaveGenerationFailedPage = {
    rows,
    next: from + rows.length < found.length && last ? `${last.employmentId}|${last.leaveTypeId ?? ''}` : null,
    total: { count: found.length, capped: false },
    employees: employees(all),
    reasons: GENERATION_FAILED_REASONS.filter((r) => all.some((x) => x.reason === r)).map((r) => ({ reason: r, employees: employees(all.filter((x) => x.reason === r)) })),
    again: employees(all.filter((r) => !NOT_CLEARED_BY_GENERATING.includes(r.reason))),
  };
  return { ok: true, value };
};
