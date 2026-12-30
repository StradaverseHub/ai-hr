/**
 * The admin's page for one person (OneHR `admin_person`): who they are, the roles they hold, where each part stands and
 * what they still need. Read only. A person outside the reader's admin scope, or a reader without the People read right,
 * gets null, which the page shows as "not found": the page never says that somebody exists and is out of reach.
 * No result, band, rating or remark is read out of here.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { careerWordsVisible, ownRecordHeld, type PlanState } from './access-rules';
import { loadSeatAuthority } from './access-store';
import { adminHomeTx } from './admin-agent-service';
import { assessmentAdminReadCycleTx } from './admin-report-service';
import { chairLeavesUnmoderated } from './chair-model';
import { chairState, ownsAny } from './chair-state';
import { onehrEmployment } from './employment-projection';
import { kpiApprovers, type Career, type KPI } from './model';
import { assessmentParticipantsTx } from './participation-service';
import { adminPeopleTx } from './people-find-service';
import {
  competencyState, isGradeH, known, kpiFacts, NOT_AVAILABLE, outReason, panelMinimum, PERSON_CHANGES, PERSON_LOG_LIMIT,
  personNeeds, personParts, personRoles, uncheckedNeeds, type CompetencyState, type HeldKpis, type Known, type KpiFacts,
  type LeaderFact, type Need, type OutReason, type PanelFacts, type PersonChange, type PersonLogRow, type PersonPart,
  type Reopened, type RoleChip,
} from './person-admin-model';

/** What this page needs and has no store for here. Until a branch fills one, the page says "not available". */
export type PersonAdminPorts = Readonly<{
  /** The calibration groups this person calibrates, by name. */ calibrates?: (tx: Tx, employmentId: string) => Promise<readonly string[]>;
  /** KPI names left with no supporting file since one was removed. */ kpiFilesGone?: (tx: Tx, employmentId: string, cycleId: string) => Promise<readonly string[]>;
  /** KPI lines waiting to be set on a group's own framework. */ heldKpis?: (tx: Tx, employmentId: string, cycleId: string) => Promise<HeldKpis | null>;
  /** Submissions reopened and not sent again. */ reopened?: (tx: Tx, employmentId: string, cycleId: string) => Promise<readonly Reopened[]>;
  /** Rated by Group People outside the app. */ ratedOffline?: (tx: Tx, employmentId: string, cycleId: string) => Promise<boolean>;
}>;

export type PersonAdmin = {
  person: {
    id: string; name: string; code: string | null; title: string | null; grade: string | null; unit: string | null;
    group: string | null; dept: string | null; joinedOn: string; leftOn: string | null; left: boolean; email: Known<string | null>;
  };
  own: boolean;
  isSuper: boolean;
  mayOpenReports: boolean;
  cycle: { id: string; name: string; active: boolean } | null;
  cycles: { id: string; name: string }[];
  takingPart: boolean;
  why: OutReason | null;
  offline: Known<boolean>;
  roles: RoleChip[];
  calibrates: Known<readonly string[]>;
  leaders: { lm: LeaderFact; hod: LeaderFact; buCeo: LeaderFact; bgCeo: LeaderFact; matrix: { kpi: string; name: string | null; left: boolean }[] };
  parts: PersonPart[];
  modules: { performance: boolean; competency: boolean; feedback: boolean; plan: boolean };
  /** `moderated`, `submitted` are null on the reader's own record until its result is released. */
  kpis: (Omit<KpiFacts, 'moderated'> & { moderated: number | null }) | null;
  /** The record whose KPI lines this reader may change; null = they cannot, or it is final. */ kpiEdit: string | null;
  competency: {
    n: number; state: CompetencyState; nobodyReviews: boolean;
    /** The record to add a competency to; null = this reader cannot, or it is final. */ addTo: string | null;
  };
  panel: Omit<PanelFacts, 'submitted'> & { submitted: number | null };
  plan: { year: number; status: PlanState; actions: number; /** null = not to be shown yet. */ roleChosen: boolean | null } | null;
  needs: Need[];
  unchecked: ReturnType<typeof uncheckedNeeds>;
  log: Known<PersonLogRow[]>;
};

const live = (alias: string, today: string) =>
  sql`${sql.raw(alias)}.valid_from <= ${today}::date and (${sql.raw(alias)}.valid_to is null or ${sql.raw(alias)}.valid_to > ${today}::date)`;
const port = async <T>(read: Promise<T> | undefined): Promise<Known<T>> => (read ? known(await read) : NOT_AVAILABLE);
const uuids = (ids: readonly string[]) => sql`array[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::uuid[]`;

type Place = { unit: string | null; unitId: string | null; group: string | null; groupId: string | null };
/** Their unit and business group. Someone who sits in the business group's own company has no unit under it. */
async function placeTx(tx: Tx, employmentId: string): Promise<Place> {
  const [p] = await tx.execute<{ company_id: string; company: string; node_id: string | null; node: string | null; is_node: boolean }>(sql`
    select c.id as company_id, c.legal_name as company, g.id as node_id, g.legal_name as node,
      exists(select 1 from company u where u.parent_company_id = c.id and u.tenant_id = c.tenant_id) as is_node
    from app.onehr_employment e join company c on c.id = e.company_id
      left join company g on g.id = app.onehr_business_group_node(c.id)
    where e.id = ${employmentId}::uuid and e.tenant_id = app.current_tenant_id()`);
  if (!p) return { unit: null, unitId: null, group: null, groupId: null };
  // A company with neither a parent nor a unit below it stands alone: a unit, with no business group on record.
  const own = p.node_id === p.company_id;
  if (own && !p.is_node) return { unit: p.company, unitId: p.company_id, group: null, groupId: null };
  return { unit: own ? null : p.company, unitId: own ? null : p.company_id, group: p.node, groupId: p.node_id };
}

type LeaderRow = { kind: 'lm' | 'hod' | 'buCeo' | 'bgCeo'; id: string };
async function leadersTx(tx: Tx, id: string, place: Place, today: string): Promise<LeaderRow[]> {
  return [...await tx.execute<LeaderRow>(sql`
    select 'lm' as kind, l.manager_employment_id as id from reporting_line l
      where l.subordinate_employment_id = ${id}::uuid and l.line_type = 'administrative' and l.superseded_at is null
        and l.tenant_id = app.current_tenant_id() and ${live('l', today)}
    union all select 'hod', h.hod_employment_id from performance_hod_assignment h
      where h.subject_employment_id = ${id}::uuid and h.tenant_id = app.current_tenant_id() and ${live('h', today)}
    union all select case s.seat_type when 'bu_ceo' then 'buCeo' else 'bgCeo' end, s.holder_employment_id from performance_leader_seat s
      where s.tenant_id = app.current_tenant_id() and ${live('s', today)}
        and ((s.seat_type = 'bu_ceo' and s.company_id = ${place.unitId}::uuid) or (s.seat_type = 'bg_ceo' and s.company_id = ${place.groupId}::uuid))`)];
}

/** Names, and who has left, for everyone the page mentions: one read. A name outside the reader's scope stays null. */
async function peopleTx(tx: Tx, ids: readonly string[], today: string): Promise<Map<string, { name: string | null; left: boolean }>> {
  if (!ids.length) return new Map();
  const rows = await tx.execute<{ id: string; name: string | null; left: boolean }>(sql`
    select e.id, (select l.full_name from app.onehr_person_labels(array[e.id]::uuid[]) l) as name,
      (e.terminated_on is not null and e.terminated_on <= ${today}::date) as left
    from app.onehr_employment e where e.id = any(${uuids([...new Set(ids)])}) and e.tenant_id = app.current_tenant_id()`);
  return new Map([...rows].map((r) => [r.id, { name: r.name, left: r.left }]));
}

/** What they lead, counted once each. A scoped admin's counts cover the people in their own scope. */
async function leadsTx(tx: Tx, id: string, cycleId: string | null, today: string) {
  const [n] = await tx.execute<{ reports: number; heads: number; matrix: number }>(sql`select
    (select count(distinct l.subordinate_employment_id)::int from reporting_line l join app.onehr_employment s on s.id = l.subordinate_employment_id
      where l.manager_employment_id = ${id}::uuid and l.line_type = 'administrative' and l.superseded_at is null and ${live('l', today)}
        and (s.terminated_on is null or s.terminated_on > ${today}::date) and app.onehr_admin(s.company_id)) as reports,
    (select count(distinct h.subject_employment_id)::int from performance_hod_assignment h join app.onehr_employment s on s.id = h.subject_employment_id
      where h.hod_employment_id = ${id}::uuid and ${live('h', today)}
        and (s.terminated_on is null or s.terminated_on > ${today}::date) and app.onehr_admin(s.company_id)) as heads,
    (select count(*)::int from performance_onehr_review r cross join lateral jsonb_array_elements(r.kpis) k
      where r.cycle_id = ${cycleId}::uuid and r.tenant_id = app.current_tenant_id() and app.onehr_admin(r.company_id)
        and k->'approvalChain' @> ${JSON.stringify([{ employmentId: id }])}::jsonb and coalesce((k->>'hrOwned')::boolean, false) = false
        and not exists(select 1 from reporting_line l where l.subordinate_employment_id = r.employment_id and l.manager_employment_id = ${id}::uuid
          and l.line_type = 'administrative' and l.superseded_at is null and ${live('l', today)})) as matrix`);
  const seats = [...await tx.execute<{ type: 'bu_ceo' | 'bg_ceo' | 'group_chief'; name: string | null }>(sql`
    select s.seat_type as type, coalesce(g.name, c.legal_name) as name from performance_leader_seat s
      left join company c on c.id = s.company_id left join performance_calibration_group g on g.id = s.calibration_group_id
    where s.holder_employment_id = ${id}::uuid and s.tenant_id = app.current_tenant_id() and ${live('s', today)} order by 2`)];
  const of = (type: string) => seats.filter((s) => s.type === type).flatMap((s) => (s.name ? [s.name] : []));
  return { reports: n?.reports ?? 0, heads: n?.heads ?? 0, matrixKpis: n?.matrix ?? 0, buUnits: of('bu_ceo'), bgCeo: of('bg_ceo'), groups: of('group_chief') };
}

type ReviewRow = {
  review_id: string; grade: string; kpis: KPI[]; competencies: number; competency_status: string | null; panel: number; submitted: number;
  performance_released: boolean; potential_released: boolean; feedback_released: boolean; can_add: boolean; kpi_open: boolean;
};
async function reviewTx(tx: Tx, id: string, cycleId: string): Promise<ReviewRow | null> {
  const [r] = await tx.execute<ReviewRow>(sql`select r.review_id, r.grade, r.kpis, jsonb_array_length(r.competencies) as competencies, r.competency_status,
      (select count(*)::int from performance_onehr_panel p where p.review_id = r.review_id and p.archived_at is null) as panel,
      (select count(*)::int from performance_onehr_panel p where p.review_id = r.review_id and p.archived_at is null and p.submitted_at is not null) as submitted,
      x.performance_released_at is not null as performance_released, x.potential_released_at is not null as potential_released,
      x.feedback_released_at is not null as feedback_released,
      app.onehr_cycle_admin(r.cycle_id) and app.onehr_competency_add_open(r.review_id) as can_add,
      app.onehr_cycle_admin(r.cycle_id) and r.manager_performance is null and app.onehr_added_item_open(r.review_id) as kpi_open
    from performance_onehr_review r left join performance_assessment_release x on x.review_id = r.review_id
    where r.cycle_id = ${cycleId}::uuid and r.employment_id = ${id}::uuid and r.tenant_id = app.current_tenant_id() and app.onehr_admin(r.company_id)`);
  return r ?? null;
}

/** Who changed what and when, newest first: never the words, the reason or the figures. Only the changes named in
 * PERSON_CHANGES, and never what the person did themself. Row security keeps these events from a scoped admin, so for
 * them it is "not available", not empty. */
async function logTx(tx: Tx, p: { id: string; isSuper: boolean; own: boolean }): Promise<Known<PersonLogRow[]>> {
  if (!p.isSuper) return NOT_AVAILABLE;
  // On the reader's own record, what went to their leaders is not theirs to learn here.
  const types = Object.keys(PERSON_CHANGES).filter((t) => !p.own || !t.startsWith('onehr.result-'));
  const rows = [...await tx.execute<{ id: string; type: keyof typeof PERSON_CHANGES; at: string; who: string | null }>(sql`
    with d as (
      select d.id, d.event_type, d.actor_id, d.occurred_at, d.sequence from domain_event d
      where d.tenant_id = app.current_tenant_id() and d.event_type in (${sql.join(types.map((t) => sql`${t}`), sql`, `)})
        and (d.subject_employment_id = ${p.id}::uuid
          or (d.aggregate_type = 'onehr' and d.aggregate_id in (select ${p.id}::uuid union all select r.review_id from performance_onehr_review r where r.employment_id = ${p.id}::uuid))
          or (d.aggregate_type = 'performance-leader' and d.aggregate_id in (select ${p.id}::uuid union all select s.id from performance_leader_seat s where s.holder_employment_id = ${p.id}::uuid))
          or (d.aggregate_type = 'review-cycle' and d.aggregate_id in (select c.cycle_id from performance_onehr_cycle c) and d.payload->>'employmentId' = ${p.id}))
        and not exists(select 1 from app_user u join app.onehr_employment e on e.person_id = u.person_id where u.id = d.actor_id and e.id = ${p.id}::uuid)
      order by d.occurred_at desc, d.sequence desc limit ${PERSON_LOG_LIMIT})
    select d.id, d.event_type as type, to_char(d.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, n.full_name as who
    from d left join app.actor_display_names(array(select distinct actor_id from d where actor_id is not null)) n on n.id = d.actor_id
    order by d.occurred_at desc, d.sequence desc`)];
  return known(rows.map((r) => ({ id: r.id, at: r.at, who: r.who, change: PERSON_CHANGES[r.type] as PersonChange })));
}

export async function readPersonAdmin(
  ctx: SessionContext, employmentId: string, cycleId?: string, ports: PersonAdminPorts = {},
): Promise<PersonAdmin | null> {
  if (!z.uuid().safeParse(employmentId).success) return null;
  return withPerformanceTenant(ctx, async (tx): Promise<PersonAdmin | null> => {
    const authority = await loadSeatAuthority(tx, ctx);
    const may = (item: Parameters<typeof authority.items.has>[0]) => authority.isSuper || authority.items.has(item);
    if (!may('people.read')) return null;
    const today = todayInKualaLumpur(), e = onehrEmployment;
    const [p] = await adminPeopleTx(tx, today, {
      joinedOn: sql<string>`${e.hiredOn}::text`, leftOn: sql<string | null>`${e.terminatedOn}::text`,
    }, sql`${e.id} = ${employmentId}::uuid and app.onehr_admin(${e.companyId})`);
    if (!p) return null;

    const home = await adminHomeTx(tx);
    // An address naming a cycle this admin cannot read falls back to the active one, as an unknown one does.
    const chosen = home.cycles.find((c) => c.id === cycleId) ?? home.active;
    const active = !!chosen && chosen.id === home.active?.id;
    const settings = chosen ? await assessmentAdminReadCycleTx(tx, chosen.id) : null;
    const policy = settings?.policy ?? null;

    const place = await placeTx(tx, p.id);
    const leaderRows = await leadersTx(tx, p.id, place, today);
    const leads = await leadsTx(tx, p.id, chosen?.id ?? null, today);
    const review = chosen ? await reviewTx(tx, p.id, chosen.id) : null;
    const part = chosen ? (await assessmentParticipantsTx(tx, chosen.id)).find((x) => x.employmentId === p.id) : undefined;
    const seat = await chairState(tx);
    const own = await ownsAny(tx, [p.id]);

    const kpis = review?.kpis ?? [];
    const lmId = leaderRows.find((r) => r.kind === 'lm')?.id ?? null;
    const matrix = kpis.filter((k) => !k.hrOwned).flatMap((k) => kpiApprovers(k).filter((id) => id !== lmId).map((id) => ({ kpi: k.title, id })));
    const names = await peopleTx(tx, [...leaderRows.map((r) => r.id), ...kpis.flatMap((k) => kpiApprovers(k))], today);
    const leader = (kind: LeaderRow['kind']): LeaderFact => {
      const id = leaderRows.find((r) => r.kind === kind)?.id;
      return id ? { id, name: names.get(id)?.name ?? null, left: names.get(id)?.left ?? false } : null;
    };
    const leaders = { lm: leader('lm'), hod: leader('hod'), buCeo: leader('buCeo'), bgCeo: leader('bgCeo') };

    const grade = p.grade ?? review?.grade ?? null, gradeH = isGradeH(grade);
    const parts = personParts({ grade, readsGradeH: may('gradeh.read') });
    const modules = { performance: !!policy?.modules.pm, competency: !!policy?.modules.tm, feedback: !!policy?.modules.tm, plan: !!policy?.modules.idp };
    const facts = review ? kpiFacts(kpis, {
      unmoderated: chairLeavesUnmoderated(seat, p.id, lmId), left: new Set([...names].flatMap(([id, n]) => (n.left ? [id] : []))),
    }) : null;
    // The reader's own record: what others did on it stays back until that result is released to them.
    const held = (released: boolean) => own && ownRecordHeld({ hasCycle: !!chosen, released, cycleActive: active, imported: false });
    const panel: PanelFacts = { n: review?.panel ?? 0, submitted: review?.submitted ?? 0, target: policy?.panelTarget ?? null, minimum: panelMinimum(grade, policy?.minValid ?? 1) };
    const nobodyReviews = !!seat.chair && lmId === seat.chair && !seat.competency;

    const takingPart = !!part?.takingPart && !p.left;
    const why = takingPart || !chosen ? null : p.left ? 'left' as const : outReason(part?.reason ?? '') ?? 'native_rule';
    const cyc = chosen?.id;
    const calibrates = await port(ports.calibrates?.(tx, p.id));
    const offline = await port(cyc ? ports.ratedOffline?.(tx, p.id, cyc) : undefined);
    const filesGone = await port(cyc ? ports.kpiFilesGone?.(tx, p.id, cyc) : undefined);
    const heldKpis = await port(cyc ? ports.heldKpis?.(tx, p.id, cyc) : undefined);
    const reopened = await port(cyc ? ports.reopened?.(tx, p.id, cyc) : undefined);

    const facts4needs = {
      editable: active, gradeH, cycle: chosen?.name ?? null, takingPart, why, offline: offline.status === 'ok' && offline.value,
      unit: place.unit, group: place.group, ...leaders, modules, mayAddKpi: may('pm.kpi_add'), maySeeFiles: may('pm.files'),
      isSuper: authority.isSuper, kpis: facts, panel, filesGone, held: heldKpis, reopened,
    };

    const planYear = settings ? Number(String(settings.cycle.periodEnd).slice(0, 4)) + (policy?.kind === 'year_end' ? 1 : 0) : null;
    const [plan] = planYear ? await tx.execute<{ status: PlanState; actions: number; target: Career['targetProfileId'] }>(sql`
      select l.status, jsonb_array_length(l.goals) as actions, l.career->>'targetProfileId' as target from performance_onehr_plan l
      where l.employment_id = ${p.id}::uuid and l.plan_year = ${planYear} and l.tenant_id = app.current_tenant_id()`) : [];

    return {
      person: {
        id: p.id, name: p.name, code: p.code, title: p.title, grade, unit: place.unit, group: place.group, dept: p.dept,
        joinedOn: p.joinedOn, leftOn: p.leftOn, left: p.left, email: p.personRead ? known(p.email) : NOT_AVAILABLE,
      },
      own, isSuper: authority.isSuper, mayOpenReports: may('cycle.team_reopen'),
      cycle: chosen ? { id: chosen.id, name: chosen.name, active } : null,
      cycles: home.cycles.map((c) => ({ id: c.id, name: c.name })),
      takingPart, why, offline, calibrates, roles: personRoles({ ...leads, calibrates }),
      leaders: { ...leaders, matrix: matrix.map((m) => ({ kpi: m.kpi, name: names.get(m.id)?.name ?? null, left: names.get(m.id)?.left ?? false })) },
      parts, modules,
      kpis: facts && { ...facts, moderated: held(!!review?.performance_released) ? null : facts.moderated },
      kpiEdit: active && !own && modules.performance && authority.isSuper && review?.kpi_open ? review.review_id : null,
      competency: {
        n: review?.competencies ?? 0, nobodyReviews,
        state: competencyState({ n: review?.competencies ?? 0, status: review?.competency_status ?? null, nobodyReviews, held: held(!!review?.potential_released) }),
        addTo: active && !own && modules.competency && may('competency.add') && review?.can_add ? review.review_id : null,
      },
      panel: { ...panel, submitted: held(!!review?.feedback_released) ? null : panel.submitted },
      plan: planYear ? {
        year: planYear, status: plan?.status ?? null, actions: plan?.actions ?? 0,
        roleChosen: plan ? (careerWordsVisible({ isSelf: own, plan: plan.status }) ? !!plan.target : null) : false,
      } : null,
      needs: personNeeds(facts4needs), unchecked: uncheckedNeeds(facts4needs),
      log: await logTx(tx, { id: p.id, isSuper: authority.isSuper, own }),
    };
  });
}
