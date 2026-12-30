/** OneHR's data check for the super admin: one batched read per fact, never one per person. "Clear panels" goes through
 * the normal panel writer and only removes places nobody has filled in. */
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { loadSeatAuthority } from './access-store';
import { adminHomeTx } from './admin-agent-service';
import { assessmentAdminReadCycleTx } from './admin-report-service';
import { onehrEmployment } from './employment-projection';
import { assessmentParticipantsTx } from './participation-service';
import { adminPeopleTx } from './people-find-service';
import { audit } from './review-access';
import { changeAssessmentPanelStateTx } from './service';
import { dataCheckRules, emptyPlacesKey, type DataCheckFinding, type DataCheckFix, type DataCheckRule, type EmptyPlace } from './data-check-model';

export type DataCheck = Readonly<{ cycle: { id: string; name: string } | null; findings: DataCheckFinding[]; empty: EmptyPlace[] }>;

async function dataCheckTx(tx: Tx): Promise<DataCheck> {
  const today = todayInKualaLumpur(), e = onehrEmployment;
  const cycle = (await adminHomeTx(tx)).active;
  const current = (alias: string) => sql.raw(
    `${alias}.valid_from <= '${today}'::date and (${alias}.valid_to is null or ${alias}.valid_to > '${today}'::date)`);
  const gone = (employmentId: ReturnType<typeof sql>) => sql`exists(select 1 from app.onehr_employment x
    where x.id = ${employmentId} and x.terminated_on <= ${today}::date)`;
  const found = await adminPeopleTx(tx, today, {
    hod: sql<boolean>`exists(select 1 from performance_hod_assignment h
      where h.subject_employment_id = ${e.id} and ${current('h')} and h.ended_at is null)`,
    hodLeft: sql<string | null>`(select h.hod_employment_id::text from performance_hod_assignment h
      where h.subject_employment_id = ${e.id} and ${current('h')} and h.ended_at is null and ${gone(sql`h.hod_employment_id`)} limit 1)`,
    managerLeft: sql<string | null>`(select l.manager_employment_id::text from reporting_line l
      where l.subordinate_employment_id = ${e.id} and l.line_type = 'administrative' and l.superseded_at is null
        and ${current('l')} and ${gone(sql`l.manager_employment_id`)} limit 1)`,
  }, sql`app.onehr_admin(${e.companyId})`);
  const people = new Map(found.map((p) => [p.id, p]));

  const findings: DataCheckFinding[] = [];
  const add = (rule: DataCheckRule, employmentId: string, fix: DataCheckFix, other: string | null = null, count = 0) => {
    const p = people.get(employmentId);
    if (!p) return;
    findings.push({
      rule, employmentId, fix, count, name: p.name, code: p.code, unit: p.unit, dept: p.dept,
      other: other ? people.get(other)?.name ?? null : null,
    });
  };

  const parts = cycle ? (await assessmentParticipantsTx(tx, cycle.id)).filter((p) => p.takingPart) : [];
  const taking = new Set(parts.map((p) => p.employmentId));
  for (const p of people.values()) {
    if (p.left) continue;
    if (taking.has(p.id) && !p.hod) add('noHod', p.id, 'hod');
    if (p.hodLeft) add('hodLeft', p.id, 'hod', p.hodLeft);
    if (p.managerLeft) add('managerLeft', p.id, 'lines', p.managerLeft);
  }

  const seats = await tx.execute<{ holder: string; type: string }>(sql`
    select distinct s.holder_employment_id::text as holder, case when s.seat_type = 'bu_ceo' then 'bu' else 'bg' end as type
    from performance_leader_seat s
    where ${current('s')} and s.ended_at is null and ${gone(sql`s.holder_employment_id`)}`);
  for (const s of seats) add('seatLeft', s.holder, s.type as DataCheckFix);

  const empty: EmptyPlace[] = [];
  const policy = cycle ? (await assessmentAdminReadCycleTx(tx, cycle.id))?.policy ?? null : null;
  if (cycle && policy?.modules.tm) {
    const places = await tx.execute<{
      review: string; request: string; subject: string; peer: string; relationship: string; clearable: boolean; pending: boolean;
    }>(sql`
      select r.review_id::text as review, p.request_id::text as request, r.employment_id::text as subject,
        p.peer_employment_id::text as peer, p.relationship, p.submitted_at is null as pending,
        (p.submitted_at is null and p.answers is null and p.remark = '' and p.principle_comments = '{}'::jsonb
          and c.status in ('open', 'calibration') and v.closed_at is null
          and not exists(select 1 from performance_onehr_result f where f.review_id = r.review_id and f.tenant_id = r.tenant_id)
          and not exists(select 1 from employment me join app_user u on u.person_id = me.person_id and u.tenant_id = me.tenant_id
            where me.id = r.employment_id and u.id = app.current_user_id())) as clearable
      from performance_onehr_review r
      join performance_review v on v.id = r.review_id and v.tenant_id = r.tenant_id
      join review_cycle c on c.id = r.cycle_id and c.tenant_id = r.tenant_id
      join performance_onehr_panel p on p.review_id = r.review_id and p.tenant_id = r.tenant_id and p.archived_at is null
      where r.cycle_id = ${cycle.id}::uuid and r.tenant_id = app.current_tenant_id() and app.onehr_admin(r.company_id)`);

    const raters = new Map<string, number>(), managers = new Map<string, number>(), leaving = new Map<string, number>();
    const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
    for (const place of places) {
      bump(raters, place.subject);
      if (place.relationship === 'line_manager') bump(managers, place.subject);
      if (place.subject === place.peer) add('selfRater', place.subject, 'panels');
      // As OneHR: a given answer from someone who has since left stays good.
      if (place.pending && people.get(place.peer)?.left) {
        bump(leaving, place.peer);
        if (place.clearable) empty.push({ reviewId: place.review, requestId: place.request });
      }
    }
    for (const id of taking) if (!raters.has(id)) add('noPanel', id, 'panels');
    for (const [id, n] of managers) if (n > 1) add('twoManagers', id, 'panels', null, n);
    for (const [id, n] of leaving) add('raterLeft', id, 'panels', null, n);
  }

  findings.sort((a, b) => dataCheckRules.indexOf(a.rule) - dataCheckRules.indexOf(b.rule) || a.name.localeCompare(b.name));
  return { cycle: cycle ? { id: cycle.id, name: cycle.name } : null, findings, empty };
}

export async function readDataCheck(ctx: SessionContext): Promise<DataCheck | null> {
  return withPerformanceTenant(ctx, async (tx) => (await loadSeatAuthority(tx, ctx)).isSuper ? dataCheckTx(tx) : null);
}

export async function exportDataCheck(ctx: SessionContext): Promise<DataCheck | null> {
  return withPerformanceTenant(ctx, async (tx) => {
    if (!(await loadSeatAuthority(tx, ctx)).isSuper) return null;
    const data = await dataCheckTx(tx);
    await audit(tx, ctx, data.cycle?.id ?? ctx.tenantId, 'data-check-exported', { findings: data.findings.length });
    return data;
  });
}

/** Removes the empty places the confirm box counted, and nothing else. Refused when that list has moved. */
export async function clearEmptyPanelPlaces(ctx: SessionContext, shown: string, reason: string): Promise<number> {
  return withPerformanceTenant(ctx, async (tx) => {
    if (!(await loadSeatAuthority(tx, ctx)).isSuper) throw Error('Clearing panels is not available to you.');
    const data = await dataCheckTx(tx);
    if (!data.cycle || !data.empty.length || emptyPlacesKey(data.empty) !== shown)
      throw Error('The list has changed. Open the page again.');
    for (const place of data.empty) {
      // The same lock the panel writer takes, then a fresh look: an answer saved meanwhile keeps its place.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${place.reviewId},0))`);
      const [row] = await tx.execute<{ revision: number; empty: boolean }>(sql`
        select r.revision, (p.submitted_at is null and p.answers is null and p.remark = ''
          and p.principle_comments = '{}'::jsonb) as empty
        from performance_onehr_review r join performance_onehr_panel p on p.review_id = r.review_id
        where r.review_id = ${place.reviewId}::uuid and p.request_id = ${place.requestId}::uuid`);
      if (!row?.empty) throw Error('The list has changed. Open the page again.');
      await changeAssessmentPanelStateTx(tx, ctx, place.reviewId, Number(row.revision), place.requestId, 'archive', reason);
    }
    await audit(tx, ctx, data.cycle.id, 'data-check-panels-cleared', { places: data.empty.length });
    return data.empty.length;
  });
}
