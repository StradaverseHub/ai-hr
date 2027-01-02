import type { SessionContext, Tx } from '@/db/client';
import { leaveInquirySnapshotForContext, leaveInquiryBalancePairsTx, type LeaveInquiryContext } from '@/packs/leave/service';
import type { InquiryQuery } from '@/lib/leave-inquiry-query';
import { employeeBalanceRowsOfManyTx, type EmployeeBalanceRow } from './rows';

/** One row of the file of leave balances: the canonical row, and whose it is. */
export type InquiryBalanceRow = EmployeeBalanceRow & { employee: LeaveInquiryContext['employees'][number] };
/** The whole file, one row for each employee and leave type, in its order. */
export async function inquiryBalanceFile(ctx: SessionContext, scope: LeaveInquiryContext, query: InquiryQuery, locale: string, tx?: Tx): Promise<InquiryBalanceRow[]> {
  query=structuredClone(query);
  const hydrationContext=structuredClone(ctx);
  if(!tx)return leaveInquirySnapshotForContext(ctx,scope,query,(owned,current)=>inquiryBalanceFile(ctx,current,query,locale,owned));
  const pairs = await leaveInquiryBalancePairsTx(tx, ctx, scope, query, locale);
  const typesOf = new Map<string, string[]>();
  for (const pair of pairs) typesOf.set(pair.employee.employmentId, [...typesOf.get(pair.employee.employmentId) ?? [], pair.leaveTypeId]);
  const rows = await employeeBalanceRowsOfManyTx(tx, hydrationContext, typesOf, query.asOf, locale);
  return pairs.map(({ employee, leaveTypeId }) => {
    const row = rows.get(employee.employmentId)?.find((r) => r.leaveTypeId === leaveTypeId);
    if (!row) throw new Error('Leave inquiry membership changed. Retry the request.');
    return { ...row, employee };
  });
}
