// The one place that says whether a late pass or a reopen holds a closed step open. The dashboard, KPI, 360,
// competencies, career plan and calibration all ask here and hand the answer to `partState`.
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { partState, type PartDates } from './access-rules';
import { partDates, type Policy, type WindowCell } from './model';

export type Opening = Pick<PartDates, 'latePassUntil' | 'reopenUntil'>;
export interface Openings {
  /** `holder` is who does the step. Name `subject` (whose record) where the step is about somebody else. */
  get(holderEmploymentId: string, part: WindowCell, subjectEmploymentId?: string): Opening;
  /** When each opening that has an end stops. */
  readonly ends?: readonly string[];
}
/** A leader's performance and potential share one pass, stored under the performance cell. */
export const storedCell = (part: string) => (part === 'pot_buceo' ? 'pm_buceo' : part === 'pot_hod' ? 'pm_hod' : part);

interface Row extends Record<string, unknown> { kind: 'late' | 'reopen'; holder: string; subject: string | null; part: string; until_at: string | Date | null }

const later = (a: string | null | undefined, b: string) => (a && Date.parse(a) >= Date.parse(b) ? a : b);

/** One query for any number of people. `unitId`: a pass given for another unit doesn't count. Rows the session may not read are simply absent, so nothing opens by mistake. */
export async function loadOpenings(tx: Tx, ctx: Pick<SessionContext, 'tenantId'>, cycleId: string, holderEmploymentIds: readonly string[], unitId?: string): Promise<Openings> {
  const ids = [...new Set(holderEmploymentIds)];
  const list = sql.join(ids.map(id => sql`${id}::uuid`), sql`, `);
  const rows = ids.length ? await tx.execute<Row>(sql`
    select o.kind, o.holder_employment_id as holder, o.subject_employment_id as subject, o.part, o.until_at
    from (
      select 'late' as kind, tenant_id, cycle_id, holder_employment_id, subject_employment_id, part, until_at
        from performance_onehr_late_pass where closed_at is null and until_at > now()
          and (${unitId ?? null}::text is null or scope_key is null or scope_key = ${unitId ?? null}::text)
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
    ends: all.flatMap(r => (r.until ? [r.until] : [])),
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

type Dated = Pick<Policy, 'windows' | 'opensByDate'>;

/** The cycle's dates as these holders have them: a closed step held open by a late pass or a reopen closes when that ends.
 * Every window check on a policy then answers for them. */
export function withOpenings<P extends Dated>(policy: P, openings: Openings, parts: readonly WindowCell[], holderEmploymentIds: readonly string[], subjectEmploymentId?: string, now = new Date()): P {
  const windows: Policy['windows'] = { ...policy.windows };
  let changed = false;
  for (const part of parts) {
    const own = partDates(policy, part);
    if (partState(own, now).state !== 'closed') continue;
    for (const holder of holderEmploymentIds) {
      const opening = openings.get(holder, part, subjectEmploymentId);
      if (!partState({ ...own, ...opening }, now).canAct) continue;
      // An opening with no end leaves the step with no closing date.
      const ends = [opening.reopenUntil, opening.latePassUntil].filter((u): u is string => !!u).sort((a, b) => Date.parse(b) - Date.parse(a));
      windows[part] = { opensAt: own.opensAt ?? own.closesAt, closesAt: opening.reopenUntil === null ? null : ends[0] ?? null };
      changed = true;
      break;
    }
  }
  return changed ? { ...policy, windows } : policy;
}

/** `withOpenings`, reading the openings first. No read when none of the steps has closed. */
export async function openedPolicy<P extends Dated>(tx: Tx, ctx: Pick<SessionContext, 'tenantId'>, cycleId: string, policy: P,
  parts: readonly WindowCell[], holderEmploymentIds: readonly string[], subjectEmploymentId?: string, now = new Date(), unitId?: string): Promise<P> {
  if (!holderEmploymentIds.length || !parts.some(part => partState(partDates(policy, part), now).state === 'closed')) return policy;
  return withOpenings(policy, await loadOpenings(tx, ctx, cycleId, holderEmploymentIds, unitId), parts, holderEmploymentIds, subjectEmploymentId, now);
}

/** The same for a step taken one unit at a time: only a pass given for that unit is used up. */
export async function useUnitPass(tx: Tx, cycleId: string, holderEmploymentId: string, part: WindowCell, unitId: string): Promise<void> {
  await tx.execute(sql`select app.onehr_unit_pass_used(${cycleId}::uuid, ${holderEmploymentId}::uuid, ${storedCell(part)}, ${unitId}::uuid)`);
}

/** After a line manager submits a Grade H appraisal: their pass for that person ends, and one for the whole team once everyone is in. */
export async function useManagerPass(tx: Tx, cycleId: string, holderEmploymentId: string) {
  await tx.execute(sql`select app.onehr_gradeh_lm_pass_used(${cycleId}::uuid, ${holderEmploymentId}::uuid)`);
}
