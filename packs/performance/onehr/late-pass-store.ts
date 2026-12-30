// The one place that says whether a late pass or a reopen holds a closed step open. The dashboard, KPI, 360,
// competencies, career plan and calibration all ask here and hand the answer to `partState`.
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import type { PartDates } from './access-rules';
import type { WindowCell } from './model';

export type Opening = Pick<PartDates, 'latePassUntil' | 'reopenUntil'>;
export interface Openings {
  /** `holder` is who does the step. Name `subject` (whose record) where the step is about somebody else. */
  get(holderEmploymentId: string, part: WindowCell, subjectEmploymentId?: string): Opening;
}
/** A leader's performance and potential share one pass, stored under the performance cell. */
export const storedCell = (part: string) => (part === 'pot_buceo' ? 'pm_buceo' : part === 'pot_hod' ? 'pm_hod' : part);

interface Row extends Record<string, unknown> { kind: 'late' | 'reopen'; holder: string; subject: string | null; part: string; until_at: string | Date | null }

const later = (a: string | null | undefined, b: string) => (a && Date.parse(a) >= Date.parse(b) ? a : b);

/** One query for any number of people. Rows the session may not read are simply absent, so nothing opens by mistake. */
export async function loadOpenings(tx: Tx, ctx: SessionContext, cycleId: string, holderEmploymentIds: readonly string[]): Promise<Openings> {
  const ids = [...new Set(holderEmploymentIds)];
  const list = sql.join(ids.map(id => sql`${id}::uuid`), sql`, `);
  const rows = ids.length ? await tx.execute<Row>(sql`
    select o.kind, o.holder_employment_id as holder, o.subject_employment_id as subject, o.part, o.until_at
    from (
      select 'late' as kind, tenant_id, cycle_id, holder_employment_id, subject_employment_id, part, until_at
        from performance_onehr_late_pass where closed_at is null and until_at > now()
      union all
      select 'reopen', tenant_id, cycle_id, holder_employment_id, subject_employment_id, part, until_at
        from performance_onehr_reopen where closed_at is null and (until_at is null or until_at > now())
        and not (follows and days is not null and until_at is null)
    ) o join review_cycle c on c.id = o.cycle_id and c.tenant_id = o.tenant_id
    where o.tenant_id = ${ctx.tenantId}::uuid and o.cycle_id = ${cycleId}::uuid and c.status in ('open', 'calibration')
      and o.holder_employment_id in (${list})
      and not coalesce(app.onehr_subject_released(o.cycle_id, o.subject_employment_id), false)`) : [];
  const all = [...rows].map(r => ({ ...r, until: r.until_at === null ? null : new Date(r.until_at).toISOString() }));
  return {
    get(holder, part, subject) {
      const cell = storedCell(part);
      const out: Opening = {};
      for (const r of all) {
        if (r.holder !== holder || r.part !== cell || (subject && r.subject && r.subject !== subject)) continue;
        if (r.kind === 'late') out.latePassUntil = later(out.latePassUntil, r.until!);
        else if (r.until === null || out.reopenUntil === null) out.reopenUntil = null;
        else out.reopenUntil = later(out.reopenUntil, r.until);
      }
      return out;
    },
  };
}

/** A submit uses up what opened the step. The holder's own session only; call it in the submit's transaction. */
export async function useOpenings(tx: Tx, cycleId: string, holderEmploymentId: string, parts: readonly WindowCell[], subjectEmploymentId: string | null): Promise<void> {
  const list = sql.join(parts.map(p => sql`${storedCell(p)}`), sql`, `);
  await tx.execute(sql`select app.onehr_openings_used(${cycleId}::uuid, ${holderEmploymentId}::uuid, array[${list}]::text[], ${subjectEmploymentId}::uuid)`);
}
