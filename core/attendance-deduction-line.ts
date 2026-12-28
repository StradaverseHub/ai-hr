/** Board 9f9e4adb — the ledger rows that payroll writes from attendance, as a condition. lib/attendance-deduction.ts
 * (attendanceLineKind) answers the same for a row already read. Never null, so it can be negated. */
import {sql,type SQL} from 'drizzle-orm';
import type {payrollIndividualTxn} from '../db/schema';
import {ATTENDANCE_LINE_REF} from '../lib/attendance-deduction';

export const attendanceDeductionLineSql=(row:Pick<typeof payrollIndividualTxn,'source'|'sourceRef'>):SQL<boolean>=>
 sql<boolean>`coalesce(${row.source}='attendance' and ${row.sourceRef} in (${ATTENDANCE_LINE_REF.late_early},${ATTENDANCE_LINE_REF.absent}),false)`;
