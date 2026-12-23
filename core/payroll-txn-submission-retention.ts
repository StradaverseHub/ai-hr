/**
 * Board 6e7d2d2f (owner, 19 Dec 2026, Q7) — Transaction Submission retention: seven years. Run once per tenant by the
 * existing nightly pass (scripts/review-sweep.ts) through the owner connection, like the Support Tickets sweep, so no new
 * cron line, scheduled service or worker job is needed.
 *
 * A submission is due when both its last change and its payroll month are more than seven years before today (the HR
 * date, lib/hr-date.ts). Its rows, row versions, attachments and check before transfer are deleted, and its header keeps only what identifies
 * it (reference, company, month, status, dates) with the description, decision reason and submitter name blanked and
 * purged_at set. The header stays because its history rows (payroll_txn_submission_action) follow the audit retention
 * rule, not this one, and refer to it. Individual Transaction rows written by a transfer are payroll records and are
 * untouched. The 10210 guards let only this owner-connection removal (no login on the session) through.
 * Bounded batches; a larger backlog finishes on the next nights. Plain Node: drizzle, db/ and dependency-free lib/ only.
 */
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { addCalendarMonths } from '../lib/hr-date';
import { SUBMISSION_RETENTION_YEARS } from '../lib/payroll-txn-submission-model';

type RunTransaction = <T>(ctx: SessionContext, work: (tx: Tx) => Promise<T>) => Promise<T>;
export type PayrollTxnSubmissionRetention = { purged: number; lines: number; attachments: number };

/** The first day still kept: a submission last changed, and of a payroll month, before it is removed. */
export function submissionRetentionCutoff(today: string): { day: string; period: string } {
  const day = addCalendarMonths(today, -12 * SUBMISSION_RETENTION_YEARS);
  return { day, period: day.slice(0, 7) };
}

export async function sweepPayrollTxnSubmissionRetention(ctx: SessionContext, runTransaction: RunTransaction, p: { today: string }, limit = 20):
  Promise<PayrollTxnSubmissionRetention> {
  const cutoff = submissionRetentionCutoff(p.today);
  const total: PayrollTxnSubmissionRetention = { purged: 0, lines: 0, attachments: 0 };
  for (let round = 0; round < 20; round++) {
    const done = await runTransaction(ctx, async (tx) => {
      const [r] = await tx.execute<{ purged: number; lines: number; attachments: number }>(sql`
        with due as (
          select x.id from payroll_txn_submission x
          where x.tenant_id = ${ctx.tenantId}::uuid and x.purged_at is null
            and x.updated_at < ${cutoff.day}::date and x.pay_period < ${cutoff.period}
          order by x.updated_at, x.id limit ${limit} for update skip locked
        ), lines as (
          delete from payroll_txn_submission_line l where l.submission_id in (select id from due) returning 1
        ), versions as (
          delete from payroll_txn_submission_line_version v where v.submission_id in (select id from due) returning 1
        ), files as (
          delete from payroll_txn_submission_attachment a where a.submission_id in (select id from due) returning 1
        ), checks as (
          -- The check before transfer: its rows go with the submission's own (foreign key), its header with the rest here.
          delete from payroll_txn_submission_check k where k.submission_id in (select id from due) returning 1
        ), masters as (
          -- The configurations it was sent under stay on record; the people named on them at the time do not.
          update payroll_txn_submission_config_use u set masters = coalesce((select jsonb_agg(m - 'name') from jsonb_array_elements(u.masters) m), '[]'::jsonb)
          where u.submission_id in (select id from due)
        ), headers as (
          update payroll_txn_submission x set purged_at = now(), description = null, decision_reason = null, submitter_name = null
          from due where x.id = due.id returning x.id
        )
        select (select count(*)::int from headers) as purged, (select count(*)::int from lines) as lines,
          (select count(*)::int from files) as attachments, (select count(*)::int from versions) as versions`);
      return { purged: Number(r?.purged ?? 0), lines: Number(r?.lines ?? 0), attachments: Number(r?.attachments ?? 0) };
    });
    total.purged += done.purged;
    total.lines += done.lines;
    total.attachments += done.attachments;
    if (done.purged < limit) break;
  }
  return total;
}
