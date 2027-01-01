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
import { heldLine, weightFor, type CarrySetup, type HolderRow } from './bu-kpi-carry-model';
import { resolveTechnicalProfile, technicalProfilePlan } from './career-model';
import { minimumRaters, type KPI } from './model';
import { panelRulesTx, raterLoadsTx } from './panel-rules';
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
  const add = (rule: DataCheckRule, employmentId: string, fix: DataCheckFix, other: string | null = null, count = 0, need = 0, note: string | null = null) => {
    const p = people.get(employmentId);
    if (!p) return;
    findings.push({
      rule, employmentId, fix, count, need, note, name: p.name, code: p.code, unit: p.unit, dept: p.dept,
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
        (p.request_id in (select b.request_id from app.onehr_blank_panel_places(${cycle.id}::uuid) b)
          and c.status in ('open', 'calibration') and v.closed_at is null
          and not exists(select 1 from performance_onehr_result f where f.review_id = r.review_id and f.tenant_id = r.tenant_id)
          and not exists(select 1 from employment me join app_user u on u.person_id = me.person_id and u.tenant_id = me.tenant_id
            where me.id = r.employment_id and u.id = app.current_user_id())) as clearable
      from performance_onehr_review r
      join performance_review v on v.id = r.review_id and v.tenant_id = r.tenant_id
      join review_cycle c on c.id = r.cycle_id and c.tenant_id = r.tenant_id
      join app.onehr_panel_members(null, ${cycle.id}::uuid) p on p.review_id = r.review_id and p.archived_at is null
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
    // Nobody reads their own panel, so the viewer is never told theirs is empty.
    const own = new Set((await tx.execute<{ id: string }>(sql`select unnest(app.onehr_own_employment_ids())::text as id`)).map((r) => r.id));
    for (const id of taking) if (!raters.has(id) && !own.has(id)) add('noPanel', id, 'panels');
    for (const [id, n] of managers) if (n > 1) add('twoManagers', id, 'panels', null, n);
    for (const [id, n] of leaving) add('raterLeft', id, 'panels', null, n);
    await ratingChecksTx(tx, cycle.id, policy, places, managers, taking, add);
  }
  if (cycle && policy) await setupChecksTx(tx, cycle.id, policy, taking, add);

  findings.sort((a, b) => dataCheckRules.indexOf(a.rule) - dataCheckRules.indexOf(b.rule) || a.name.localeCompare(b.name));
  return { cycle: cycle ? { id: cycle.id, name: cycle.name } : null, findings, empty };
}

type Add = (rule: DataCheckRule, employmentId: string, fix: DataCheckFix, other?: string | null, count?: number, need?: number, note?: string | null) => void;
type Policy = NonNullable<Awaited<ReturnType<typeof assessmentAdminReadCycleTx>>>['policy'];

/** Panel size, the rater cap, admins outside the cycle rating, and reports released too early. Null size or cap is No maximum. */
async function ratingChecksTx(tx: Tx, cycleId: string, policy: Policy,
  places: readonly { review: string; subject: string; peer: string; pending: boolean }[], managers: Map<string, number>,
  taking: ReadonlySet<string>, add: Add) {
  const size = new Map<string, number>(), rates = new Map<string, number>(), submitted = new Map<string, number>();
  for (const p of places) {
    size.set(p.subject, (size.get(p.subject) ?? 0) + 1);
    rates.set(p.peer, (rates.get(p.peer) ?? 0) + 1);
    if (!p.pending) submitted.set(p.review, (submitted.get(p.review) ?? 0) + 1);
  }
  const rules = await panelRulesTx(tx, cycleId);
  // Two line managers is that person's own finding.
  if (rules.size !== null) for (const [id, n] of size) if (n > rules.size && (managers.get(id) ?? 0) < 2) add('overSize', id, 'panels', null, n, rules.size);
  if (rules.cap !== null) {
    const loads = await raterLoadsTx(tx, { cycleId, employmentIds: [...rates.keys()], hold: false });
    for (const [id, load] of loads) if (load.rates > rules.cap) add('overCap', id, 'panels', null, load.rates, rules.cap);
  }
  // OneHR flags admin-only logins. ai-hr's admins are employees, so only a role holder not taking part is flagged.
  const admins = await tx.execute<{ id: string }>(sql`
    select distinct e.id::text as id from app.onehr_employment e
    join app_user u on u.person_id = e.person_id and u.tenant_id = e.tenant_id and u.archived_at is null
    where exists(select 1 from role_assignment g where g.app_user_id = u.id and g.tenant_id = u.tenant_id
        and g.role::text in ('hr_admin', 'super_admin', 'performance_comp_partner', 'performance_partner'))
      or exists(select 1 from onehr_admin_role_holder h where h.app_user_id = u.id and h.tenant_id = u.tenant_id)`);
  for (const a of admins) { const n = rates.get(a.id); if (n && !taking.has(a.id)) add('adminRater', a.id, 'panels', null, n); }

  const released = await tx.execute<{ review: string; subject: string; grade: string }>(sql`
    select r.review_id::text as review, r.employment_id::text as subject, r.grade from performance_onehr_review r
    where r.cycle_id = ${cycleId}::uuid and app.onehr_admin(r.company_id) and (
      exists(select 1 from performance_assessment_release a where a.review_id = r.review_id and a.tenant_id = r.tenant_id and a.feedback_released_at is not null)
      or exists(select 1 from performance_onehr_result f where f.review_id = r.review_id and f.tenant_id = r.tenant_id and f.feedback_released_at is not null))`);
  for (const r of released) {
    const n = submitted.get(r.review) ?? 0, need = minimumRaters(r.grade, policy);
    if (n < need) add('releasedLow', r.subject, 'release', null, n, need);
  }
}

/** A person's BU KPI lines against their unit's setup, and their competencies against their job's profile. */
async function setupChecksTx(tx: Tx, cycleId: string, policy: Policy, taking: ReadonlySet<string>, add: Add) {
  const today = todayInKualaLumpur();
  const reviews = await tx.execute<{
    employment: string; company: string; grade: string; kpis: unknown; competencies: unknown; profile: string | null; match: string | null;
    department: string | null; title: string | null;
  }>(sql`
    select r.employment_id::text as employment, r.company_id::text as company, r.grade, r.kpis, r.competencies,
      r.profile_id::text as profile, r.profile_match as match, j.department, j.title
    from performance_onehr_review r
    left join lateral (select d.name as department, p.title from app.onehr_assignment a
      join department d on d.id = a.department_id left join position p on p.id = a.position_id
      where a.employment_id = r.employment_id and a.superseded_at is null and a.valid_from <= ${today}::date
        and (a.valid_to is null or a.valid_to > ${today}::date)
      order by a.valid_from desc, a.id limit 1) j on true
    where r.cycle_id = ${cycleId}::uuid and app.onehr_admin(r.company_id)`);
  const setups = policy.modules.pm ? await tx.execute<{
    id: string; company: string; name: string; carriers: string; config: { min?: number | null; max?: number | null } | null;
    mode: 'one' | 'grade' | 'own'; weight: number | null; bands: CarrySetup['weightBands'] | null;
  }>(sql`
    select id::text as id, company_id::text as company, name, carriers, carriers_config as config, weight_mode as mode,
      weight_bp as weight, weight_bands as bands
    from performance_onehr_bu_kpi where cycle_id = ${cycleId}::uuid and taken_off_at is null`) : [];
  const plans = new Map<string, string[]>();
  const key = (s: { id: string; skillTitle?: string; skillLevel?: number | null; future?: boolean }) =>
    `${s.skillTitle?.trim().toLowerCase() || s.id}|${s.skillLevel ?? ''}|${s.future ? 1 : 0}`;
  for (const r of reviews) {
    if (!taking.has(r.employment)) continue;
    const kpis = (r.kpis ?? []) as KPI[], grade = r.grade.trim() === '' ? NaN : Math.trunc(Number(r.grade));
    const g = Number.isFinite(grade) ? grade : null;
    for (const s of setups) {
      if (s.company !== r.company) continue;
      const line = heldLine(kpis, s.id, s.name);
      if (!line) continue;
      const min = s.config?.min ?? null, max = s.config?.max ?? null;
      if (s.carriers === 'grade' && (g === null || (min !== null && g < min) || (max !== null && g > max))) {
        add('buKpiRange', r.employment, 'buKpis', null, 0, 0, s.name);
      } else if (s.mode === 'grade') {
        const want = weightFor({ weightMode: s.mode, weightBp: s.weight, weightBands: s.bands ?? [] } as CarrySetup, { grade: g } as HolderRow, line);
        if (want !== line.weightBp) add('buKpiWeight', r.employment, 'buKpis', null, line.weightBp / 100, want === null ? 0 : want / 100, s.name);
      }
    }
    if (!policy.modules.tm) continue;
    const held = (r.competencies ?? []) as Parameters<typeof key>[0][];
    if (held.length && r.match === 'assigned') continue;
    let picked: ReturnType<typeof resolveTechnicalProfile>;
    try {
      picked = resolveTechnicalProfile(policy.profiles, { companyId: r.company, employmentId: r.employment, department: r.department ?? '',
        title: r.title ?? '', grade: r.grade }, r.match === 'self' ? r.profile : null);
    } catch { continue; } // Two profiles claim this job: generating names it.
    if (!picked) continue;
    const cacheKey = picked.profile.id;
    let want = plans.get(cacheKey);
    if (!want) plans.set(cacheKey, want = technicalProfilePlan(picked.profile, policy.skills ?? []).map(key));
    if (!want.length) continue;
    if (!held.length) { add('noCompetencies', r.employment, 'competencies', null, want.length, 0, picked.profile.name); continue; }
    const got = new Set(held.map(key)), wanted = new Set(want);
    const differ = new Set([...want.filter((k) => !got.has(k)), ...[...got].filter((k) => !wanted.has(k))].map((k) => k.split('|')[0]));
    if (differ.size) add('competencyOffJob', r.employment, 'competencies', null, differ.size, 0, picked.profile.name);
  }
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
        select r.revision, ${place.requestId}::uuid in (select b.request_id from app.onehr_blank_panel_places(r.cycle_id) b) as empty
        from performance_onehr_review r where r.review_id = ${place.reviewId}::uuid`);
      if (!row?.empty) throw Error('The list has changed. Open the page again.');
      await changeAssessmentPanelStateTx(tx, ctx, place.reviewId, Number(row.revision), place.requestId, 'archive', reason);
    }
    await audit(tx, ctx, data.cycle.id, 'data-check-panels-cleared', { places: data.empty.length });
    return data.empty.length;
  });
}
