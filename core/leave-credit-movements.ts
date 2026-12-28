/**
 * 3fb1a611 (r299), 939767d3 — EVERY REPLACEMENT CREDIT MOVEMENT, with the balance before and after: DERIVED, not stored.
 *
 * ONE LEDGER. The rows are the Replacement Leave type's `leave_ledger` rows (the balance authority), and nothing here is
 * written anywhere. Each row is described by what it links to:
 *   · toil_accrual.ledger_entry_id          → the credit itself: earned through a request / the roster / attendance, or added
 *                                             by HR (source);
 *   · toil_accrual.reversal_ledger_entry_id → a reversal line;
 *   · toil_accrual.settled_ledger_entry_id  → the expiry sweep's line: expired, or paid out;
 *   · leave_ledger.source_request_id        → Replacement Leave: used (negative) or returned on cancellation (positive);
 *   · none of the above                     → other (a Leave Adjustment from before r299, an import, or an expiry swept before
 *                                             the settlement link existed).
 * MOVEMENT below is the only place that says which is which: the filter and the rows both read its answer.
 *
 * THE RUNNING TOTAL'S ORDER, stated because a backdated row changes "before" for every later row by design: per (employee,
 * leave type), `effective_on`, then `created_at`, then `id`. The last row's "after" equals `leaveBalance` for that pair. The
 * database adds it up over the employee's WHOLE history first; the filters and the page are applied to the finished rows, so
 * they never change a Before or an After. The list is that order reversed: newest first.
 *
 * WHO. `leave_ledger` has no created-by column, so the actor is the `domain_event` written IN THE SAME TRANSACTION for the same
 * employee: both default to `now()`, which is the transaction's start instant, so `occurred_at = created_at` identifies it
 * exactly. Every writer of these rows appends such an event.
 *
 * COST. One statement, whatever the number of employees, movements or pages. Names, reasons, the actor and the credit's facts
 * are looked up for the rows of the page only.
 */
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import type { ToilWorkedDayKind } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { todayInKualaLumpur } from '../lib/hr-date';
import {
  REPLACEMENT_CREDIT_PAGE_SIZE,
  type LeaveCreditMovement,
  type LeaveCreditMovementRow,
  type LeaveCreditStatus,
  type NumberedPage,
} from '../lib/leave-credit-movements';
import { actorDisplayNameSql } from './actor-display-names';
import { CREDIT_EMPLOYEES, ReplacementCreditAccessError, inCreditScope, type CreditScope } from './replacement-credit-scope';

/** Which of LEAVE_CREDIT_MOVEMENTS a ledger row is, over the row `g` and the credit it links to, `k`. */
const MOVEMENT = sql`case k.link
    when 1 then case k.source
      when 'employee_request' then 'earned_request'
      when 'hr_manual_grant' then 'added_hr'
      when 'roster' then 'earned_roster'
      when 'auto_approval' then 'earned_attendance'
      else 'earned_other' end
    when 2 then 'reversed'
    when 3 then case when k.state = 'converted_to_pay' then 'paid_out' else 'expired' end
    else case when g.source_request_id is null then 'other' when g.days < 0 then 'used' else 'returned' end
  end`;

export type LeaveCreditMovementFilters = { movement?: LeaveCreditMovement; from?: string; to?: string };

type Row = {
  id: string; employment_id: string; name: string; code: string | null; leave_type_id: string; effective_on: string; recorded_at: string;
  movement: LeaveCreditMovement; accrual_id: string | null; worked_on: string | null; worked_kind: ToilWorkedDayKind | null;
  days: string; balance_after: string; expires_on: string | null; reason: string | null; actor_type: string | null; actor: string | null;
  status: LeaveCreditStatus | null; position: string; matched: string;
};
const hundredths = (value: string | number) => Math.round(Number(value) * 100);

export async function listLeaveCreditMovements(
  ctx: SessionContext,
  p: CreditScope & LeaveCreditMovementFilters & { page?: number; today?: string } = {},
): Promise<NumberedPage<LeaveCreditMovementRow>> {
  if (!isAdmin(ctx)) throw new ReplacementCreditAccessError();
  const today = p.today ?? todayInKualaLumpur();
  const size = REPLACEMENT_CREDIT_PAGE_SIZE;
  const asked = Number.isSafeInteger(p.page) ? Math.max(0, p.page! - 1) : 0;
  const rows = await withTenant(
    ctx,
    async (tx) => Array.from(await tx.execute<Row>(sql`
      with ledger as (
        select l.id, l.employment_id, l.leave_type_id, l.days, l.effective_on, l.created_at, l.source_request_id,
            sum(l.days) over (partition by l.employment_id, l.leave_type_id
              order by l.effective_on, l.created_at, l.id rows unbounded preceding) as balance_after
          from ${CREDIT_EMPLOYEES} join leave_ledger l on l.employment_id = e.id
         where ${inCreditScope(p)}
           and l.leave_type_id = any(array(select lt.id from leave_type lt
             where lt.role = 'replacement' or (coalesce(lt.role, '') = '' and upper(lt.code) = 'REPLACEMENT')))
      ), credit_line as (
        -- A ledger row belongs to one credit at most; if two ever named it, the first link decides, never two rows.
        select distinct on (line.entry_id) line.entry_id, line.link, a.id as accrual_id, a.source, a.status::text as state
          from employment e join toil_accrual a on a.employment_id = e.id
            cross join lateral (values (a.ledger_entry_id, 1), (a.reversal_ledger_entry_id, 2), (a.settled_ledger_entry_id, 3)) line(entry_id, link)
         where ${inCreditScope(p)} and line.entry_id is not null
         order by line.entry_id, line.link, a.id
      ), movement as (
        select g.*, k.accrual_id, ${MOVEMENT} as movement from ledger g left join credit_line k on k.entry_id = g.id
      ), matched as (
        select m.*, count(*) over () as matched, row_number() over (order by m.effective_on desc, m.created_at desc, m.id desc) as position
          from movement m
         where true
           ${p.movement ? sql`and m.movement = ${p.movement}` : sql``}
           ${p.from ? sql`and m.effective_on >= ${p.from}::date` : sql``}
           ${p.to ? sql`and m.effective_on <= ${p.to}::date` : sql``}
      ), page as materialized (
        -- A page past the end answers with the last one.
        select m.* from matched m
         where m.position > ${size}::int * least(${asked}::bigint, (m.matched - 1) / ${size}::int)
         order by m.position limit ${size}
      )
      select g.id, g.employment_id, p.full_name as name, e.employee_code as code, g.leave_type_id, g.effective_on::text as effective_on,
          to_char(g.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as recorded_at, g.movement, g.accrual_id,
          a.worked_date::text as worked_on, coalesce(a.worked_day_kind::text, a.day_type::text) as worked_kind,
          g.days::text as days, g.balance_after::text as balance_after,
          case when g.movement not in ('reversed', 'used', 'returned') then a.expires_on::text end as expires_on,
          case g.movement
            when 'added_hr' then a.note
            when 'reversed' then a.reversal_reason
            when 'used' then lr.reason
            when 'returned' then lr.reason
            -- A machine code (sys:) is not a reason a person gave.
            when 'other' then case when l.reason not like 'sys:%' then nullif(l.reason, '') end
            when 'expired' then null
            when 'paid_out' then null
            else (select r.reason from replacement_leave_request_date d join replacement_leave_request r on r.id = d.request_id
                   where d.subject_employment_id = g.employment_id and d.accrual_id = a.id order by d.id limit 1)
          end as reason,
          act.actor_type, ${actorDisplayNameSql(sql`act.actor_id`)} as actor,
          case
            when g.movement in ('used', 'reversed', 'expired', 'paid_out') then g.movement
            when g.movement in ('returned', 'other') then null
            when a.status = 'taken' then 'used'
            when a.status = 'lapsed' then 'expired'
            when a.status = 'converted_to_pay' then 'paid_out'
            when a.status = 'reversed' then 'reversed'
            -- The list's own rule (creditRegisterFigures): what is left of a credit past its date has expired, swept or not.
            when a.expires_on < ${today}::date and a.days_credited > a.days_taken then 'expired'
            else 'available'
          end as status,
          g.position::text as position, g.matched::text as matched
        from page g
          join leave_ledger l on l.id = g.id
          join employment e on e.id = g.employment_id
          join person p on p.id = e.person_id
          left join toil_accrual a on a.id = g.accrual_id
          left join leave_request lr on lr.id = g.source_request_id
          left join lateral (select de.actor_type::text as actor_type, de.actor_id from domain_event de
             where de.tenant_id = l.tenant_id and de.subject_employment_id = g.employment_id and de.occurred_at = g.created_at
             order by de.sequence limit 1) act on true
       order by g.position`)),
    { readOnlySnapshot: true },
  );
  const first = rows[0];
  return {
    matched: Number(first?.matched ?? 0),
    page: first ? Math.floor((Number(first.position) - 1) / size) + 1 : 1,
    rows: rows.map((r) => ({
      ledgerEntryId: r.id,
      employmentId: r.employment_id,
      employeeName: r.name,
      employeeCode: r.code,
      leaveTypeId: r.leave_type_id,
      effectiveOn: r.effective_on,
      recordedAt: r.recorded_at,
      movement: r.movement,
      accrualId: r.accrual_id,
      workedDate: r.worked_on,
      workedDayKind: r.worked_kind,
      balanceBefore: (hundredths(r.balance_after) - hundredths(r.days)) / 100,
      days: hundredths(r.days) / 100,
      balanceAfter: hundredths(r.balance_after) / 100,
      expiresOn: r.expires_on,
      reason: r.reason,
      actorName: r.actor,
      actorIsSystem: r.actor_type === 'system',
      status: r.status,
    })),
  };
}
