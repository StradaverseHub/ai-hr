/**
 * Who has what to submit for the leader progress and BG admin status emails (OneHR `lp_person_parts`): one batched
 * read of the people and their Year-End work, so no query is ever made per person. The 360 counts come from the
 * dashboard's own rule and answer only the tenant-wide super admin the email job runs as. Counts only; no result is read.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { automaticUserRole, USER_ROLE_DEFAULTS, userRoleAllows } from './access-user-role';
import { chairState } from './chair-state';
import type { WindowCell } from './model';
import { assessmentParticipantsTx } from './participation-service';
import { serviceCounts } from './person-user-role-service';
import { CONFIRMATION_DATE } from './person-user-role-sql';
import { readRoles } from './user-role-admin-service';

export const LP_PARTS = ['pm_results', 'tc_self', 'idp_self', 'f360', 'pm_approve', 'tc_approve'] as const satisfies readonly WindowCell[];
export type LpPart = typeof LP_PARTS[number];
export type Tally = [n: number, done: number];

export type LpPerson = {
  id: number; employmentId: string | null; appUserId: string | null; companyId: string | null;
  name: string; email: string; bg: string; company: string; department: string;
  managerId: number | null; hodId: number | null; admin: boolean; demo: boolean; left: boolean;
  /** Takes part in the cycle and is someone the counts are about. */
  taking: boolean;
  parts: Partial<Record<LpPart, Tally>>;
};
export type LpCounts = { people: Map<number, LpPerson>; chairEmploymentId: string | null };

type Row = {
  id: number; employment_id: string | null; app_user_id: string | null; company_id: string | null; role: string | null;
  is_demo: number | null; left_at: string | null; full_name: string | null; email: string | null; business_group: string | null;
  company: string | null; department: string | null; manager_id: number | null; hod_id: number | null;
  confirmation_date: string | null; years_of_service: number | null; user_role_id: number | null;
  has_lines: boolean; all_hr: boolean; results_done: boolean; moderated: boolean; assigned: boolean;
  competency_status: string | null; shared: boolean;
};

export async function loadLpCounts(tx: Tx, tenantId: string, cycleId: string, today: string): Promise<LpCounts> {
  // Whom the counts are about, and the 360 ratings each of them owes: the dashboard's own rule (20037), counts only.
  const rated = new Map([...await tx.execute<{ employment_id: string; n: number; done: number }>(sql`
    SELECT employment_id, n, done FROM app.onehr_progress_ratings(${cycleId}::uuid)`)].map((r) => [r.employment_id, [r.n, r.done] as Tally]));
  const counted = sql`(SELECT x::uuid FROM jsonb_array_elements_text(${JSON.stringify([...rated.keys()])}::jsonb) x)`;
  // Someone added since the Year-End records came over has none. They are counted from their employment record, under the names
  // their unit's other people carry, with an id below 0 that no seat, group or email list can hold.
  const rows = [...await tx.execute<Row>(sql`WITH p AS (
      SELECT y.id, y.tenant_id, y.employment_id, y.role, y.is_demo, y.left_at::text AS left_at, y.full_name, y.email, y.business_group, y.company,
        y.department, y.manager_id, y.hod_id, y.years_of_service, y.user_role_id FROM public.onehr_ye_person y WHERE y.tenant_id = ${tenantId}
      UNION ALL
      SELECT -(row_number() OVER (ORDER BY n.id))::int, n.tenant_id, n.id, 'user', 0, NULL, h.full_name, h.primary_email,
        coalesce(u.business_group, g.legal_name), coalesce(u.company, c.legal_name),
        (SELECT d.name FROM public.assignment s JOIN public.department d ON d.id = s.department_id AND d.tenant_id = s.tenant_id
          WHERE s.tenant_id = n.tenant_id AND s.employment_id = n.id AND s.superseded_at IS NULL AND s.valid_from <= ${today}::date
            AND (s.valid_to IS NULL OR s.valid_to > ${today}::date) ORDER BY s.valid_from DESC, s.id LIMIT 1),
        NULL, NULL, NULL, NULL
      FROM public.employment n JOIN public.person h ON h.id = n.person_id AND h.tenant_id = n.tenant_id
      JOIN public.company c ON c.id = n.company_id AND c.tenant_id = n.tenant_id
      LEFT JOIN public.company g ON g.id = app.onehr_business_group_node(c.id) AND g.tenant_id = c.tenant_id
      LEFT JOIN LATERAL (SELECT q.business_group, q.company FROM public.onehr_ye_person q JOIN public.employment w ON w.id = q.employment_id AND w.tenant_id = q.tenant_id
        WHERE q.tenant_id = n.tenant_id AND w.company_id = n.company_id AND q.left_at IS NULL AND q.company IS NOT NULL
        GROUP BY 1, 2 ORDER BY count(*) DESC, 1, 2 LIMIT 1) u ON true
      WHERE n.tenant_id = ${tenantId} AND n.id IN ${counted}
        AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_person y WHERE y.tenant_id = n.tenant_id AND y.employment_id = n.id)
    )
    SELECT DISTINCT ON (p.id) p.id, p.employment_id, a.id AS app_user_id, e.company_id,
      p.role, p.is_demo, p.left_at, p.full_name, p.email, p.business_group, p.company, p.department,
      CASE WHEN p.id > 0 THEN p.manager_id ELSE (SELECT min(q.id) FROM p q JOIN public.performance_review v ON v.reviewer_employment_id = q.employment_id
        WHERE v.tenant_id = p.tenant_id AND v.cycle_id = ${cycleId}::uuid AND v.employment_id = p.employment_id) END AS manager_id,
      CASE WHEN p.id > 0 THEN p.hod_id ELSE (SELECT min(q.id) FROM p q JOIN public.performance_hod_assignment v ON v.hod_employment_id = q.employment_id
        WHERE v.tenant_id = p.tenant_id AND v.subject_employment_id = p.employment_id AND v.valid_from <= ${today}::date
          AND (v.valid_to IS NULL OR v.valid_to > ${today}::date)) END AS hod_id,
      ${CONFIRMATION_DATE} AS confirmation_date, p.years_of_service, p.user_role_id,
      coalesce(jsonb_array_length(r.kpis) > 0, false) AS has_lines,
      coalesce((SELECT bool_and(coalesce((k->>'hrOwned')::boolean, false)) FROM jsonb_array_elements(r.kpis) k), false) AS all_hr,
      r.results_submitted_at IS NOT NULL AS results_done, r.manager_performance IS NOT NULL AS moderated,
      coalesce(jsonb_array_length(r.competencies) > 0, false) AS assigned, r.competency_status::text AS competency_status,
      coalesce(pl.status::text <> 'draft', false) AS shared
    FROM p
    LEFT JOIN public.employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
    LEFT JOIN public.app_user a ON a.tenant_id = p.tenant_id AND a.person_id = e.person_id AND a.archived_at IS NULL
    LEFT JOIN public.performance_onehr_review r ON r.tenant_id = p.tenant_id AND r.cycle_id = ${cycleId}::uuid AND r.employment_id = p.employment_id
    -- The plan for the year this cycle plans (a Year-End plans the next), whichever review wrote it.
    LEFT JOIN public.performance_onehr_plan pl ON pl.tenant_id = p.tenant_id AND pl.employment_id = p.employment_id
      AND pl.plan_year = (SELECT extract(year FROM c.period_end)::int + CASE WHEN o.policy->>'kind' = 'year_end' THEN 1 ELSE 0 END
        FROM public.review_cycle c LEFT JOIN public.performance_onehr_cycle o ON o.cycle_id = c.id WHERE c.id = ${cycleId}::uuid)
    ORDER BY p.id, a.id`)];

  const taking = new Set((await assessmentParticipantsTx(tx, cycleId)).filter((x) => x.takingPart).map((x) => x.employmentId));
  const builtin = new Map<string, readonly string[]>(), given = new Map<number, readonly string[]>();
  for (const role of await readRoles(tx)) {
    if (role.builtin) builtin.set(role.builtin, role.modules);
    given.set(role.id, role.modules);
  }
  const byService = await serviceCounts(tx);
  const seat = await chairState(tx);
  const allows = new Map<string, (module: string) => boolean>();

  for (const r of rows) {
    if (!r.employment_id) continue;
    const automatic = automaticUserRole({ confirmationDate: r.confirmation_date, yearsOfService: r.years_of_service }, today, byService);
    const modules = (r.user_role_id === null ? undefined : given.get(r.user_role_id)) ?? builtin.get(automatic);
    const set = modules ? new Set(modules) : USER_ROLE_DEFAULTS[automatic];
    allows.set(r.employment_id, (m) => userRoleAllows(set as Parameters<typeof userRoleAllows>[0], m as Parameters<typeof userRoleAllows>[1]));
  }
  const chairId = seat.chair;
  const managers = new Map(rows.map((r) => [r.id, r.employment_id]));
  const people = new Map<number, LpPerson>();
  for (const r of rows) {
    const admin = r.role === 'admin', demo = r.is_demo === 1;
    const emp = r.employment_id;
    // An ended employment is a leaver here too, as on the dashboard.
    const left = !!r.left_at || (!admin && !demo && !!emp && rated.size > 0 && !rated.has(emp));
    const counts = !admin && !demo && !left && !!emp;
    const takes = counts && taking.has(emp!);
    const may = (m: string) => takes && !!allows.get(emp!)?.(m);
    const chairs = !!chairId && r.manager_id !== null && managers.get(r.manager_id) === chairId;
    const parts: LpPerson['parts'] = {};
    if (may('pm') && r.has_lines) {
      if (!r.all_hr) parts.pm_results = [1, r.results_done ? 1 : 0];
      // Nobody moderates a Chairman's direct reports while his switch is off.
      if (r.results_done && !(chairs && !seat.moderate && emp !== chairId)) parts.pm_approve = [1, r.moderated ? 1 : 0];
    }
    if (may('competency') && r.assigned) {
      const sent = r.competency_status !== null && r.competency_status !== 'pending';
      parts.tc_self = [1, sent ? 1 : 0];
      if (sent && !(chairs && !seat.competency && emp !== chairId)) parts.tc_approve = [1, r.competency_status === 'reviewed' ? 1 : 0];
    }
    if (may('idp')) parts.idp_self = [1, r.shared ? 1 : 0];
    const rates = counts ? rated.get(emp!) : undefined;
    if (rates?.[0]) parts.f360 = rates;
    people.set(r.id, {
      id: r.id, employmentId: emp, appUserId: r.app_user_id, companyId: r.company_id, name: r.full_name ?? '',
      email: (r.email ?? '').trim(), bg: r.business_group ?? '', company: r.company ?? '', department: (r.department ?? '').trim(),
      managerId: r.manager_id, hodId: r.hod_id, admin, demo, left, taking: takes, parts,
    });
  }
  return { people, chairEmploymentId: chairId };
}
