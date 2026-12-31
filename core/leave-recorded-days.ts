/**
 * d5444f97 revision 5 — the questions of lib/leave-recorded-days.ts, asked of a `leave_request` row in SQL: what a recorded
 * `unpaid_days` of 0 means (paid, and no balance was used). Every expression is the caller's former one for any other row.
 */
import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';

/** Paid, and asked of no balance. False, never null, for a row that recorded nothing. */
export const paidWithoutBalanceSql = (unpaidDays: SQLWrapper): SQL<boolean> => sql<boolean>`(${unpaidDays} is not null and ${unpaidDays} = 0)`;

/** The days a waiting application holds back from a balance. */
export const daysFromBalanceSql = (days: SQLWrapper, unpaidDays: SQLWrapper): SQL<string> =>
  sql<string>`case when ${unpaidDays} = 0 then 0 else ${days} - coalesce(${unpaidDays}, 0) end`;

/** The approved days of an application: the dates that were approved where it was decided date by date, else its own days. */
export const approvedDaysSql = (requestId: SQLWrapper, days: SQLWrapper): SQL<string> => sql<string>`coalesce(
    (select sum(lrd.days) from leave_request_date lrd
      where lrd.leave_request_id = ${requestId} and lrd.status = 'approved'),
    ${days}
  )`;

/**
 * The unpaid days of an approved application, for payroll (core/payroll.ts). `days` is what the leave type or a withheld allowance
 * makes unpaid as a whole: the approved days. What the application recorded comes first where the leave type keeps no balance
 * (owner decision D1): one that was partly paid from a balance, before HR chose No Balance, keeps the days it was told are unpaid.
 */
export const unpaidLeaveDaysSql = (r: {
  requestId: SQLWrapper; days: SQLWrapper; unpaidDays: SQLWrapper; allowanceEligible: SQLWrapper; typePaid: SQLWrapper; entitlementType: SQLWrapper;
}): SQL<string> => sql<string>`case
    when ${paidWithoutBalanceSql(r.unpaidDays)} then 0
    when ${r.allowanceEligible} = false then ${approvedDaysSql(r.requestId, r.days)}
    when ${r.entitlementType} = 'none' and ${r.unpaidDays} > 0 then least(${r.unpaidDays}, ${approvedDaysSql(r.requestId, r.days)})
    when ${r.typePaid} = false then ${approvedDaysSql(r.requestId, r.days)}
    else coalesce(${r.unpaidDays}, 0)
  end`;

/** The days of an approved application that no balance paid for, so they are in Taken and not in the leave ledger: the unpaid
 *  ones, or every one of a paid No Balance application. */
export const daysOutsideBalanceSql = (requestId: SQLWrapper, days: SQLWrapper, unpaidDays: SQLWrapper): SQL<string> =>
  sql<string>`case when ${unpaidDays} = 0 then ${approvedDaysSql(requestId, days)} else coalesce(${unpaidDays}, 0) end`;
