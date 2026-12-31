/**
 * Board 60c7dca0 — Leave › HR › Request on Behalf and Approve on Behalf.
 *
 * A LEAF of the leave pack: it imports no leave owner, so core/leave.ts can ask it inside its own decision
 * transaction (the same shape as core/attendance-on-behalf-permission.ts for board 96a54ed2).
 *
 * WHO MAY ACT FOR WHOM (one answer for every screen and action):
 *   - Request on Behalf: the caller holds `leave.apply_on_behalf` for the employee's company; the employee is
 *     someone else, active and visible to the caller under row security. The application itself is filed by the
 *     unchanged requestLeave (same checks, balance and approval chain; never auto-approved).
 *   - Approve on Behalf: the caller holds `leave.approve_on_behalf` (new; default HR Admin and Super Admin) for the
 *     application's company; the chosen approver is a named approver of one of the application's OPEN steps. The decision
 *     itself goes through decideLeaveOnBehalf in core/leave.ts, which writes through the one decision path.
 * Company-scoped override rows win over tenant rows, which win over the defaults in lib/payroll-permissions.ts.
 *
 * READ COST. Every read is one set-based statement over a bounded page: the caller's permitted companies are read
 * once per transaction (one statement for override rows, one for companies); lists page forward by keyset (no OFFSET);
 * nothing loops per company or per row. No shared per-row access function is called: visibility is row security on
 * the tables read, and the company scope comes from the caller's own role grants.
 */
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { leaveRequest, payrollPermissionGrant } from '../db/schema';
import { actorDisplayNameSql } from './actor-display-names';
import { administersEveryCompany, adminStandingTx } from './approvals';
import { decidePayrollPermission } from '../lib/payroll-permissions';
import { inStandInTurn } from './leave-outside-approver';
import { isHigherSuperiorSql, superiorDepthSql } from './leave-superiors';

export type LeaveOnBehalfPurpose = 'request' | 'approve';
export const LEAVE_ON_BEHALF_KEYS = { request: 'leave.apply_on_behalf', approve: 'leave.approve_on_behalf' } as const;
export const LEAVE_ON_BEHALF_PAGE_SIZE = 25;
/** The longest acting note an on-behalf decision keeps. */
export const LEAVE_ON_BEHALF_NOTE_MAX = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const today = sql`(now() at time zone 'Asia/Kuala_Lumpur')::date`;

/** How a leave decision was taken (stored on the step, and on the request for a decision without steps). */
export type LeaveActingMode = 'assigned' | 'delegate' | 'administrator' | 'on_behalf';
export type LeaveActing = {
  mode: LeaveActingMode;
  /** The assigned approver the decision was taken for (null: the assigned approver decided, or a role step). */
  onBehalfOfEmploymentId: string | null;
  /** The acting user. */
  userId: string | null;
  /** Approve on Behalf only: the acting note (required there). */
  note?: string | null;
};

/** The event payload part that records how a decision was taken (approval history reads `actingMode`). */
export function leaveActingPayload(acting: LeaveActing | undefined): Record<string, unknown> {
  if (!acting) return {};
  return {
    actingMode: acting.mode,
    onBehalfOfEmploymentId: acting.onBehalfOfEmploymentId,
    ...(acting.note ? { actingNote: acting.note } : {}),
  };
}

/** Typed refusals so the screens can translate each one; `notFound` is deliberately the answer for an application
 *  or employee in a company the caller may not act for, so the two are indistinguishable. */
export type LeaveOnBehalfRefusal =
  | 'notAllowed' | 'notFound' | 'invalid' | 'self' | 'isApprover' | 'notApprover' | 'notPending' | 'submitter' | 'noteRequired';
export class LeaveOnBehalfError extends Error {
  constructor(readonly code: LeaveOnBehalfRefusal) {
    super(`leave.on_behalf:${code}`);
    this.name = 'LeaveOnBehalfError';
  }
}

export type PermittedCompany = { id: string; name: string };

/**
 * Companies of the tenant where the caller holds the key. A role counts for the company its grant names and that
 * company's descendants (a group-wide grant counts everywhere), read once with the companies themselves.
 * `forEmployment` asks about that employee's company alone, so the cost does not grow with the companies and grants of the
 * caller; an employee the caller cannot see has no company here.
 */
export async function leaveOnBehalfCompaniesTx(tx: Tx, ctx: SessionContext, purpose: LeaveOnBehalfPurpose, forEmployment?: string): Promise<PermittedCompany[]> {
  const key = LEAVE_ON_BEHALF_KEYS[purpose];
  const overrides = await tx.select({ role: payrollPermissionGrant.role, allowed: payrollPermissionGrant.allowed, companyId: payrollPermissionGrant.companyId })
    .from(payrollPermissionGrant).where(and(eq(payrollPermissionGrant.tenantId, ctx.tenantId), eq(payrollPermissionGrant.permissionKey, key)));
  const candidates = ctx.grants?.length
    ? ctx.grants.map((g) => ({ role: g.role, companyId: g.companyId ?? null }))
    : (ctx.roles ?? []).map((role) => ({ role, companyId: null }));
  if (!candidates.length) return [];
  const held = await tx.execute<{ id: string; name: string; roles: string[] }>(sql`select c.id,c.legal_name as name,
      coalesce(array_agg(distinct candidate.role) filter (where candidate.role is not null),'{}') as roles
    from company c left join jsonb_to_recordset(${JSON.stringify(candidates)}::jsonb) as candidate(role text,"companyId" uuid)
      on candidate."companyId" is null or candidate."companyId"=c.id or app.is_company_descendant(c.id,candidate."companyId")
    where c.tenant_id=${ctx.tenantId}::uuid ${forEmployment ? sql`and c.id in (select e.company_id from employment e where e.id=${forEmployment}::uuid)` : sql``}
    group by c.id,c.legal_name order by c.legal_name,c.id`);
  return held.filter((row) => decidePayrollPermission({
    key,
    callerRoles: row.roles,
    overrides: overrides.filter((o) => o.companyId == null || o.companyId === row.id)
      .map((o) => ({ role: o.role, allowed: o.allowed, companyScoped: o.companyId != null })),
  })).map(({ id, name }) => ({ id, name }));
}

/** Which on-behalf keys the caller holds anywhere, both in one read-only transaction (menus and first screens only;
 *  every read and action re-checks its own employee or application). */
export function leaveOnBehalfPurposesHeld(ctx: SessionContext): Promise<ReadonlySet<LeaveOnBehalfPurpose>> {
  if (!ctx.userId) return Promise.resolve(new Set());
  return withTenant(ctx, async (tx) => {
    const held = new Set<LeaveOnBehalfPurpose>();
    for (const purpose of ['request', 'approve'] as const) if ((await leaveOnBehalfCompaniesTx(tx, ctx, purpose)).length) held.add(purpose);
    return held;
  }, { readOnlySnapshot: true });
}

const uuidArray = (ids: readonly string[]) => sql`ARRAY[${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}]::uuid[]`;

export type LeaveOnBehalfPerson = { employmentId: string; name: string; employeeCode: string | null; companyId: string; company: string };

/** Active employment, as the attendance precedent reads it: hired, not blacklisted, not yet ended. */
const activeEmployment = sql`e.hired_on<=${today} and e.blacklisted_at is null and (e.terminated_on is null or e.terminated_on>${today})`;

/**
 * One page of employees in the caller's permitted companies (never the caller), searched by Employee ID or name.
 * Request on Behalf lists active employees only; Approve on Behalf also lists a departed approver, who is exactly
 * the one that strands a chain.
 * Ordered by name then id. `after` is the last employment shown; its sort key is resolved in SQL under the same row
 * security as the list, so no name travels in the address.
 */
export async function searchLeaveOnBehalfPeople(ctx: SessionContext, input: { purpose: LeaveOnBehalfPurpose; query: string; after?: string | null }) {
  const none = { rows: [] as LeaveOnBehalfPerson[], more: false };
  if (!ctx.userId) return none;
  if (typeof input.query !== 'string' || input.query.length > 100 || (input.after != null && !UUID.test(input.after))) throw new LeaveOnBehalfError('invalid');
  return withTenant(ctx, async (tx) => {
    const companies = await leaveOnBehalfCompaniesTx(tx, ctx, input.purpose);
    if (!companies.length) return none;
    const pattern = '%' + input.query.trim().replace(/[\\%_]/g, '\\$&') + '%';
    const after = input.after ?? null;
    const rows = await tx.execute<LeaveOnBehalfPerson>(sql`with anchor as (
        select p.full_name as name,e.id from employment e join person p on p.id=e.person_id and p.tenant_id=e.tenant_id
        where ${after}::uuid is not null and e.id=${after}::uuid
      )
      select e.id as "employmentId",p.full_name as name,e.employee_code as "employeeCode",e.company_id as "companyId",c.legal_name as company
      from employment e join person p on p.id=e.person_id and p.tenant_id=e.tenant_id join company c on c.id=e.company_id and c.tenant_id=e.tenant_id
      where e.tenant_id=app.current_tenant_id() and e.company_id=any(${uuidArray(companies.map((c) => c.id))})
        and ${ctx.personId ? sql`e.person_id<>${ctx.personId}::uuid` : sql`true`}
        and ${input.purpose === 'request' ? activeEmployment : sql`e.blacklisted_at is null`}
        and (p.full_name ilike ${pattern} or e.employee_code ilike ${pattern})
        and (${after}::uuid is null or (p.full_name,e.id)>(select a.name,a.id from anchor a))
      order by p.full_name,e.id limit ${LEAVE_ON_BEHALF_PAGE_SIZE + 1}`);
    return { rows: rows.slice(0, LEAVE_ON_BEHALF_PAGE_SIZE), more: rows.length > LEAVE_ON_BEHALF_PAGE_SIZE };
  }, { readOnlySnapshot: true });
}

/** The one authorization question for a chosen employee, inside the caller's transaction: someone else, active,
 *  visible and in a company where the caller holds the key. Null otherwise (one answer for all four). */
export async function leaveOnBehalfPersonTx(tx: Tx, ctx: SessionContext, purpose: LeaveOnBehalfPurpose, employmentId: string): Promise<LeaveOnBehalfPerson | null> {
  if (!ctx.userId || typeof employmentId !== 'string' || !UUID.test(employmentId)) return null;
  const companies = await leaveOnBehalfCompaniesTx(tx, ctx, purpose, employmentId);
  if (!companies.length) return null;
  const [row] = await tx.execute<LeaveOnBehalfPerson>(sql`select e.id as "employmentId",p.full_name as name,e.employee_code as "employeeCode",e.company_id as "companyId",c.legal_name as company
    from employment e join person p on p.id=e.person_id and p.tenant_id=e.tenant_id join company c on c.id=e.company_id and c.tenant_id=e.tenant_id
    where e.id=${employmentId}::uuid and e.tenant_id=app.current_tenant_id() and e.company_id=any(${uuidArray(companies.map((c) => c.id))})
      and ${ctx.personId ? sql`e.person_id<>${ctx.personId}::uuid` : sql`true`} and ${activeEmployment}`);
  return row ?? null;
}
export function leaveOnBehalfPerson(ctx: SessionContext, purpose: LeaveOnBehalfPurpose, employmentId: string) {
  return withTenant(ctx, (tx) => leaveOnBehalfPersonTx(tx, ctx, purpose, employmentId), { readOnlySnapshot: true });
}
/**
 * 8c6b510b — the employee whose Leave Request screen Request on Behalf draws: the same question, and whether the caller may read
 * that employee's leave (`leaveVisible`). Payroll or performance rights show the employee without their leave, and row security
 * would then answer every balance with 0. Who may read leave: HR of the employee's company (7760), or somebody related to the
 * employee (7240), as packs/attendance/deduction-days.ts asks it; row security stays the control.
 */
export function leaveOnBehalfApplicant(ctx: SessionContext, employmentId: string): Promise<(LeaveOnBehalfPerson & { leaveVisible: boolean }) | null> {
  return withTenant(ctx, async (tx) => {
    const person = await leaveOnBehalfPersonTx(tx, ctx, 'request', employmentId);
    if (!person) return null;
    const [leave] = await tx.execute<{ visible: boolean }>(sql`with administered as materialized (select app.employment_admin_maps(true)->'a' as companies)
      select (administered.companies->'all' is not null or administered.companies->'ids'->${person.companyId}::text is not null
        or ${person.employmentId}::uuid=any((select app.access_visible_employment_ids())::uuid[])) as visible from administered`);
    return { ...person, leaveVisible: leave?.visible === true };
  }, { readOnlySnapshot: true });
}

/** Whose steps: a leave application's, or a request to cancel approved leave (its own copy of the steps, 0471). */
const STEP_TABLES = {
  application: { request: sql.raw('leave_request'), step: sql.raw('leave_approval_step'), key: sql.raw('leave_request_id'), open: sql.raw('app.leave_open_steps') },
  cancellation: { request: sql.raw('leave_cancellation_request'), step: sql.raw('leave_cancellation_step'), key: sql.raw('cancellation_request_id'), open: sql.raw('app.leave_cancellation_open_steps') },
} as const;

/**
 * THE NAMED APPROVERS OF EACH PENDING REQUEST'S OPEN STEPS, as rows (leave_request_id, step_index, ord, kind,
 * approver_employment_id). The open steps are app.leave_open_steps' answer (migration 10920): one step, or every step of a
 * level whose people are all asked at once; a request without one routes to its direct manager (the single-level path). Each
 * approver of the step (the primary, ord 0, and every any-one alternate) is resolved the way the decision gate resolves it:
 * the snapshot employment for a named employee, the subject's current administrative manager(s), the second to the fifth
 * person above them through app.leave_superiors (walked once for every request in the statement), and the department /
 * business unit head through app.subject_head. Role steps (HR, payroll, custom role) name nobody and yield no row. One
 * statement; dates are the decision gate's own `current_date`, so this always agrees with who may decide.
 *
 * 40efe4ea — for either kind of request, so HR's Application History and the decision screens cannot disagree on who an
 * approver is. `requests` narrows `lr` (leave_request or leave_cancellation_request); `leave_request_id` is that row's own id.
 *   levels 'current' (default): the steps that are open now. 'waiting': every step still to come, for a progress view.
 *   roles: also one row per approver that names nobody (HR, Payroll, or a superior who is not set), with a null employment.
 */
export function leaveStepApproversSql(p: { of: keyof typeof STEP_TABLES; requests: SQL; levels?: 'current' | 'waiting'; roles?: boolean }): SQL {
  const { request, step, key, open } = STEP_TABLES[p.of];
  return sql`with req as (
      select lr.id,lr.employment_id as subject from ${request} lr where lr.status='pending' and ${p.requests}
    ), cur as (
      select r.id,r.subject,s.step_index,coalesce(s.approver_kind,'direct_manager') as kind,s.approver_employment_id as emp_id,
        case when jsonb_typeof(s.approver_alternates)='array' then s.approver_alternates else '[]'::jsonb end as alts
      from req r left join lateral (select st.step_index,st.approver_kind,st.approver_employment_id,st.approver_alternates
        from ${p.levels === 'waiting' ? sql`${step} st where st.${key}=r.id and st.status='pending'` : sql`${open}(r.id) st`}) s on true
    ), ap as (
      select c.id,c.step_index,0::bigint as ord,c.kind,c.emp_id,c.subject from cur c
      union all
      select c.id,c.step_index,a.ord,
        case when jsonb_typeof(a.el)='string' then a.el#>>'{}' else a.el->>'kind' end,
        case when jsonb_typeof(a.el)='object' and (a.el->>'employmentId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then (a.el->>'employmentId')::uuid end,
        c.subject
      from cur c cross join lateral jsonb_array_elements(c.alts) with ordinality as a(el,ord)
    ), line as (
      select rl.subordinate_employment_id as sub,rl.manager_employment_id as mgr from reporting_line rl
      where rl.line_type='administrative' and rl.superseded_at is null and rl.valid_from<=current_date and (rl.valid_to is null or rl.valid_to>current_date)
        and rl.subordinate_employment_id in (select subject from req)
    ), higher as materialized (
      select s.employment_id as sub,s.depth,s.superior_employment_id as mgr
      from app.leave_superiors(array(select distinct ap.subject from ap where ${isHigherSuperiorSql(sql`ap.kind`)})) s
    )
    select ap.id as leave_request_id,ap.step_index,ap.ord,ap.kind,x.approver as approver_employment_id
    from ap ${p.roles ? sql`left join` : sql`join`} lateral (
      select ap.emp_id as approver where ap.kind='specific_employee' and ap.emp_id is not null
      union select l.mgr from line l where ap.kind='direct_manager' and l.sub=ap.subject
      union select h.mgr from higher h where ${isHigherSuperiorSql(sql`ap.kind`)} and h.sub=ap.subject and h.depth=${superiorDepthSql(sql`ap.kind`)}
      union select h.head from (select app.subject_head(ap.subject,ap.kind) as head where ap.kind in ('department_head','business_unit_head')) h where h.head is not null
    ) x on true`;
}

export type CurrentLeaveApprover = { approverEmploymentId: string; personId: string; kind: string; ord: number; stepIndex: number | null };

/** The open steps' named approvers of ONE request (a leave application, or a request to cancel approved leave), with each
 *  approver's person (one statement), in the order of the steps. */
export async function currentLeaveApproversTx(tx: Tx, requestId: string, of: 'application' | 'cancellation' = 'application'): Promise<CurrentLeaveApprover[]> {
  const rows = await tx.execute<CurrentLeaveApprover>(sql`select a.approver_employment_id as "approverEmploymentId",e.person_id as "personId",a.kind,a.ord::int as ord,a.step_index as "stepIndex"
    from (${leaveStepApproversSql({ of, requests: sql`lr.id=${requestId}::uuid` })}) a join employment e on e.id=a.approver_employment_id
    order by a.step_index,a.ord,a.approver_employment_id`);
  return [...rows];
}

/** The open steps' approver kinds of ONE request (role kinds included), for the acting-mode label. `steps`: only these. */
export async function currentLeaveStepKindsTx(tx: Tx, leaveRequestId: string, steps?: readonly number[]): Promise<string[]> {
  const rows = await tx.execute<{ kind: string; stepIndex: number | null }>(sql`select coalesce(s.approver_kind,'direct_manager') as kind,s.approver_alternates as alts,s.step_index as "stepIndex"
    from leave_request lr left join lateral app.leave_open_steps(lr.id) s on true
    where lr.id=${leaveRequestId}::uuid order by s.step_index`);
  const kinds = new Set<string>();
  for (const row of rows as unknown as { kind: string; alts: unknown; stepIndex: number | null }[]) {
    if (steps && row.stepIndex !== null && !steps.includes(row.stepIndex)) continue;
    kinds.add(row.kind);
    if (Array.isArray(row.alts)) for (const el of row.alts) {
      const kind = typeof el === 'string' ? el : (el && typeof el === 'object' ? (el as { kind?: unknown }).kind : null);
      if (typeof kind === 'string') kinds.add(kind);
    }
  }
  return [...kinds];
}

/** Roles whose holders clear HR-kind steps (assertIsHrAdmin) — the same two the decision gate names. */
const isAdminRole = (ctx: SessionContext) => (ctx.roles ?? []).some((role) => role === 'super_admin' || role === 'hr_admin');

/** An HR role held for another company is not why the caller may decide, so it does not label the decision either. */
async function administersLeaveSubjectTx(tx: Tx, ctx: SessionContext, leaveRequestId: string): Promise<boolean> {
  if (administersEveryCompany(ctx)) return true;
  const [request] = await tx.select({ employmentId: leaveRequest.employmentId }).from(leaveRequest).where(eq(leaveRequest.id, leaveRequestId)).limit(1);
  return request !== undefined && (await adminStandingTx(tx, ctx, request.employmentId)).admin;
}

/**
 * How an ORDINARY decision (Approvals, mobile, the AI Centre's reviewed decision) is labelled, once its authority
 * has already passed. A label only: nobody's access changes.
 *   - assigned: the caller is a named approver of the step, or the step is a role step the caller holds;
 *   - administrator: otherwise, an HR Admin / Super Admin deciding for the named approver (today's HR-from-Approvals);
 *   - delegate: otherwise (the only remaining authority is an approval delegation), and always in a stand-in's turn
 *     (10430), where a role held for another company or a Payroll alternate on the level is not why they may decide.
 * Approvers and kinds are read in one statement each. `steps` are the steps this decision closes: in a level that asks
 * everybody at once, the other open steps belong to other people and say nothing about it.
 */
export async function ordinaryLeaveActingTx(tx: Tx, ctx: SessionContext, leaveRequestId: string, steps?: readonly number[]): Promise<LeaveActing> {
  const approvers = (await currentLeaveApproversTx(tx, leaveRequestId)).filter((a) => !steps || a.stepIndex === null || steps.includes(a.stepIndex));
  const userId = ctx.userId ?? null;
  if (ctx.personId && approvers.some((a) => a.personId === ctx.personId)) return { mode: 'assigned', onBehalfOfEmploymentId: null, userId };
  if (inStandInTurn(tx)) return { mode: 'delegate', onBehalfOfEmploymentId: approvers[0]?.approverEmploymentId ?? null, userId };
  const admin = isAdminRole(ctx) && await administersLeaveSubjectTx(tx, ctx, leaveRequestId);
  const kinds = await currentLeaveStepKindsTx(tx, leaveRequestId, steps);
  const roleStep = kinds.some((k) => k === 'hr_admin' || k === 'hr_manager' || k === 'custom_role');
  if ((admin && roleStep) || (!admin && kinds.includes('payroll'))) return { mode: 'assigned', onBehalfOfEmploymentId: null, userId };
  const first = approvers[0]?.approverEmploymentId ?? null;
  if (admin) return { mode: 'administrator', onBehalfOfEmploymentId: first, userId };
  return { mode: 'delegate', onBehalfOfEmploymentId: first, userId };
}

/** The most requests of one kind Approve on Behalf shows: as many as Approvals. */
export const LEAVE_ON_BEHALF_QUEUE_LIMIT = 200;
export type LeaveOnBehalfWaitingRow = {
  id: string;
  /** The first open step that names the chosen approver; null for a request without steps. */
  stepIndex: number | null;
  /** The caller applied for this leave on the employee's behalf, so somebody else decides it. */
  submittedByCaller: boolean;
  /** An application's: who applied on the employee's behalf, when row security hides that person from the caller. */
  submittedByHiddenName: string | null;
};

/**
 * Approve on Behalf: the pending requests of one kind, in the caller's permitted `companies`, one of whose OPEN steps names
 * the chosen approver, each once, the newest first as in Approvals, with how many there are. One statement (the approver
 * resolution above, narrowed to those companies). Never the caller's own requests. `approverEmploymentId` is the answer of
 * leaveOnBehalfApproverTx in the same transaction.
 */
export async function leaveOnBehalfWaitingTx(
  tx: Tx, ctx: SessionContext, of: 'application' | 'cancellation', approverEmploymentId: string, companies: readonly PermittedCompany[],
): Promise<{ rows: LeaveOnBehalfWaitingRow[]; total: number }> {
  if (!companies.length) return { rows: [], total: 0 };
  const { request } = STEP_TABLES[of], leaveId = of === 'application' ? sql`r.id` : sql`r.leave_request_id`;
  // 0bf0b3f9 D3 option A: the row's reader names the person who applied through the caller's own view of people. Where row
  // security hides that person (HR of one company), the login that applied is named inside this statement.
  const hiddenName = of === 'cancellation' ? sql`null::text` : sql`case when applied.submitted_by_employment_id is not null
      and not exists(select 1 from employment fe join person fp on fp.id=fe.person_id where fe.id=applied.submitted_by_employment_id) then ${actorDisplayNameSql(sql`applied.submitted_by_user_id`)} end`;
  const rows = await tx.execute<LeaveOnBehalfWaitingRow & { total: number }>(sql`select r.id,a.step_index as "stepIndex",
      coalesce(applied.submitted_by_user_id=${ctx.userId ?? null}::uuid,false) as "submittedByCaller",${hiddenName} as "submittedByHiddenName",(count(*) over ())::int as total
    from (select q.leave_request_id as id,min(q.step_index) as step_index from (${leaveStepApproversSql({ of,
      requests: sql`exists(select 1 from employment se where se.id=lr.employment_id and se.company_id=any(${uuidArray(companies.map((x) => x.id))}))` })}) q
      where q.approver_employment_id=${approverEmploymentId}::uuid group by q.leave_request_id) a
    join ${request} r on r.id=a.id
    join leave_request applied on applied.id=${leaveId}
    join employment e on e.id=r.employment_id and e.tenant_id=r.tenant_id
    where ${ctx.personId ? sql`e.person_id<>${ctx.personId}::uuid` : sql`true`}
    order by r.created_at desc,r.id desc limit ${LEAVE_ON_BEHALF_QUEUE_LIMIT}`);
  return { rows: rows.map(({ total: _, ...row }) => row), total: rows[0]?.total ?? 0 };
}

/** The chosen (unavailable) approver: someone else, visible, in a company where the caller holds the approve key.
 *  Not required to be active: a departed approver is exactly who strands a chain. `companies`: those of
 *  leaveOnBehalfCompaniesTx(tx, ctx, 'approve') in the same transaction. */
export async function leaveOnBehalfApproverTx(tx: Tx, ctx: SessionContext, employmentId: string, companies: readonly PermittedCompany[]): Promise<LeaveOnBehalfPerson | null> {
  if (!ctx.userId || !companies.length || typeof employmentId !== 'string' || !UUID.test(employmentId)) return null;
  const [row] = await tx.execute<LeaveOnBehalfPerson>(sql`select e.id as "employmentId",p.full_name as name,e.employee_code as "employeeCode",e.company_id as "companyId",c.legal_name as company
    from employment e join person p on p.id=e.person_id and p.tenant_id=e.tenant_id join company c on c.id=e.company_id and c.tenant_id=e.tenant_id
    where e.id=${employmentId}::uuid and e.tenant_id=app.current_tenant_id() and e.company_id=any(${uuidArray(companies.map((c) => c.id))})
      and ${ctx.personId ? sql`e.person_id<>${ctx.personId}::uuid` : sql`true`}`);
  return row ?? null;
}
