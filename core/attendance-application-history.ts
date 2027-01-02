import type { AttendanceResolvedStage } from '../lib/attendance-workflow';
import { attendanceApplicationReviewTx, attendanceProgressTx } from './attendance-application-review';
import type { AttendanceProgress } from '../lib/attendance-progress';
/** One scoped read model over attendance_correction; no copied application records. */
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { type SessionContext, type Tx } from '../db/client';
import { withAttendanceTenant as withTenant } from './module-gate';
import { attendanceCorrection as correction, employment, person, company, domainEvent } from '../db/schema';
import { attendanceWorkflowsForTx, attendanceWorkflowForTx, attendanceApproverCodesForRequestsTx, attendanceWorkflowCatalogueTx, selectedAttendanceApproverLabelsTx } from './attendance-workflow';

import { attendanceApplicationType, type AttendanceApplicationType } from '../lib/attendance-workflow';
import { todayInKualaLumpur } from '../lib/hr-date';
import { checkedAttendanceHistoryFilter, attendanceHistoryId, type AttendanceHistoryFilter } from '../lib/attendance-history-filter';
import { hasGrantFor, withEffectiveGrants } from '../lib/authz-model';
import { actorDisplayNamesTx } from './actor-display-names';
import { planWithdrawalEffectTx } from './attendance';
import { formulaOvertimeForRowsTx } from '../packs/attendance/service';
export type { AttendanceHistoryFilter } from '../lib/attendance-history-filter';
export type AttendanceHistoryCounts = { pending:number; approved:number; rejected:number; cancelled:number; withdrawn:number; cancelledWithdrawn:number; all:number };
export const EMPTY_ATTENDANCE_HISTORY_COUNTS: AttendanceHistoryCounts = { pending:0, approved:0, rejected:0, cancelled:0, withdrawn:0, cancelledWithdrawn:0, all:0 };

export type AttendanceHistoryRow = {
    requestKind: string|null;
    selectable: boolean;
    id: string;
    employmentId: string;
    employeeCode: string | null;
    employee: string;
    companyId: string;
    company: string;
    attendanceDate: string;
    submittedAt: Date | string;
    progress?: AttendanceProgress;
    currentParticipantSlot?: string | null;
    status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'withdrawn';
    applicationType: AttendanceApplicationType;
    currentStage: number | null;
    stages: AttendanceResolvedStage[] | null;

    templateName: string | null;
};
function admin(ctx: SessionContext) {
    const effective = withEffectiveGrants(ctx);
    if (!hasGrantFor(effective, 'hr_admin') && !hasGrantFor(effective, 'super_admin'))
        throw new Error('Attendance Application History requires an HR administrator.');
}
const typeSql = sql `CASE WHEN c.request_kind IS NOT NULL THEN CASE WHEN c.request_kind='self_overtime' THEN 'self_overtime' ELSE 'irregularity' END WHEN c.requested_ot_minutes IS NOT NULL AND c.proposed_check_in IS NULL AND c.proposed_check_out IS NULL AND c.clock_changes IS NULL THEN 'self_overtime' ELSE 'irregularity' END`;
const statusSql = sql `CASE WHEN c.status='cancelled' THEN coalesce(c.cancellation_kind,'withdrawn') ELSE c.status::text END`;
export async function listAttendanceApplicationHistory(ctx: SessionContext, companyIds: string[], raw: AttendanceHistoryFilter = {}) {
    admin(ctx);
    const f = checkedAttendanceHistoryFilter(raw);
    return withTenant(ctx, async (tx) => {
        if (!companyIds.length || (f.companyId && !companyIds.includes(f.companyId)))
            return { rows: [] as AttendanceHistoryRow[], total: 0, counts: {...EMPTY_ATTENDANCE_HISTORY_COUNTS}, page: f.page, pageSize: f.pageSize };
        const companies = f.companyId ? [f.companyId] : companyIds;
        const conditions: SQL[] = [sql `e.company_id IN (${sql.join(companies.map(id => sql `${id}::uuid`), sql `,`)})`, sql `app.is_admin_for(e.company_id)`];
        if(f.employmentId)conditions.push(sql`e.id=${f.employmentId}::uuid`);
        if(f.requestKind)conditions.push(f.requestKind==='unknown'?sql`c.request_kind IS NULL`:sql`c.request_kind=${f.requestKind}`);
        if(f.attendanceFrom)conditions.push(sql`c.attendance_date>=${f.attendanceFrom}::date`);
        if(f.attendanceTo)conditions.push(sql`c.attendance_date<=${f.attendanceTo}::date`);
        if (f.applicationType)
            conditions.push(sql `${typeSql}=${f.applicationType}`);
        if (f.submittedFrom)
            conditions.push(sql `(c.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date>=${f.submittedFrom}::date`);
        if (f.submittedTo)
            conditions.push(sql `(c.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date<=${f.submittedTo}::date`);
        if (f.gradeId)
            conditions.push(sql `e.grade_id=${f.gradeId}::uuid`);
        if (f.division)
            conditions.push(sql `e.org_division=${f.division}`);
        if (f.departmentId || f.businessUnitId)
            conditions.push(sql `EXISTS(SELECT 1 FROM assignment a LEFT JOIN department d ON d.id=a.department_id WHERE a.employment_id=e.id AND a.superseded_at IS NULL AND a.valid_from<=${todayInKualaLumpur()}::date AND (a.valid_to IS NULL OR a.valid_to>${todayInKualaLumpur()}::date) ${f.departmentId ? sql `AND a.department_id=${f.departmentId}::uuid` : sql ``} ${f.businessUnitId ? sql `AND coalesce(a.business_unit_id,d.business_unit_id)=${f.businessUnitId}::uuid` : sql ``})`);
        if (f.query?.trim()) {
            const q = '%' + f.query.trim().replace(/[\\%_]/g, c => '\\' + c) + '%';
            conditions.push(sql `(p.full_name ILIKE ${q} OR e.employee_code ILIKE ${q} OR c.id::text ILIKE ${q})`);
        }
        const from = sql `FROM attendance_correction c JOIN employment e ON e.id=c.employment_id JOIN person p ON p.id=e.person_id JOIN company co ON co.id=e.company_id LEFT JOIN attendance_workflow_request w ON w.correction_id=c.id WHERE ${sql.join(conditions, sql ` AND `)}`;
        // Counts and page rows are selected from ONE authorized/filter-bound snapshot. Status alone
        // is excluded from the tab counts; employee/company/search/date predicates are identical.
        const statusCondition = !f.status || f.status === 'all' ? sql`true`
            : f.status === 'cancelled_withdrawn' ? sql`status in ('cancelled','withdrawn')` : sql`status=${f.status}`;
        const [result] = await tx.execute(sql`WITH filtered AS MATERIALIZED (
          SELECT c.request_kind AS "requestKind",(c.status='pending' AND p.id IS DISTINCT FROM ${ctx.personId??null}::uuid) AS selectable,
            c.id,c.employment_id AS "employmentId",e.employee_code AS "employeeCode",p.full_name AS employee,
            e.company_id AS "companyId",co.legal_name AS company,c.attendance_date AS "attendanceDate",c.created_at AS "submittedAt",
            ${statusSql} AS status,${typeSql} AS "applicationType",w.current_stage AS "currentStage",w.stages,w.template_name AS "templateName" ${from}
        ), counted AS (
          SELECT count(*) FILTER(WHERE ${statusCondition})::int AS total,
            jsonb_build_object('pending',count(*) FILTER(WHERE status='pending'),'approved',count(*) FILTER(WHERE status='approved'),
              'rejected',count(*) FILTER(WHERE status='rejected'),'cancelled',count(*) FILTER(WHERE status='cancelled'),
              'withdrawn',count(*) FILTER(WHERE status='withdrawn'),'cancelledWithdrawn',count(*) FILTER(WHERE status IN ('cancelled','withdrawn')),'all',count(*)) AS counts
          FROM filtered
        ), selected AS (
          SELECT * FROM filtered WHERE ${statusCondition} ORDER BY "submittedAt" DESC,id DESC LIMIT ${f.pageSize} OFFSET ${(f.page-1)*f.pageSize}
        ) SELECT counted.*,coalesce((SELECT jsonb_agg(to_jsonb(selected) ORDER BY "submittedAt" DESC,id DESC) FROM selected),'[]'::jsonb) AS rows FROM counted`) as unknown as {total:number;counts:AttendanceHistoryCounts;rows:AttendanceHistoryRow[]}[];
        const rows=result?.rows??[];
        const workflows=await attendanceWorkflowsForTx(tx,rows.map(row=>row.id));
        for(const row of rows){
          const flow=workflows.get(row.id)??null;
          row.stages=flow?.effectiveStages??flow?.stages??null;
          row.progress=await attendanceProgressTx(tx,flow,row.status);
          row.currentParticipantSlot=flow?.currentParticipantSlot??null;
          if(row.selectable&&flow?.routingVersion===2){
            const [authority]=await tx.execute(sql`select app.attendance_workflow_v2_decide(${row.id}::uuid) as ok`) as unknown as {ok:boolean}[];
            row.selectable=authority?.ok===true;
          }else if(row.selectable&&(flow?.routingVersion === 3 || flow?.routingVersion === 4))row.selectable=row.currentParticipantSlot!=null;
        }
        return {rows,total:result?.total??0,counts:result?.counts??{...EMPTY_ATTENDANCE_HISTORY_COUNTS},page:f.page,pageSize:f.pageSize};

    });
}
async function attendanceApplicationInScopeTx(tx: Tx, companyIds: string[], id: string) {
    if (!companyIds.length)
        return null;
    const [row] = await tx.select({ application: correction, employee: person.fullName, personId: employment.personId, employeeCode: employment.employeeCode, company: company.legalName, companyId: employment.companyId, hasAttachment: sql<boolean> `coalesce((select true from attendance_correction_attachment f where f.attendance_correction_id=${correction.id} limit 1),(select true from attendance_correction_attachment f where f.overtime_application_id=${correction.overtimeApplicationId} limit 1),false)`, allowed: sql<boolean> `app.is_admin_for(${employment.companyId})` }).from(correction).innerJoin(employment, eq(employment.id, correction.employmentId)).innerJoin(person, eq(person.id, employment.personId)).innerJoin(company, eq(company.id, employment.companyId)).where(and(eq(correction.id, id), inArray(employment.companyId, companyIds))).limit(1);
    return row?.allowed ? row : null;
}

async function attendanceApplicationCanDecideTx(
    tx: Tx,
    id: string,
    status: typeof correction.$inferSelect.status,
    self: boolean,
    workflow: Awaited<ReturnType<typeof attendanceWorkflowForTx>>,
) {
    if (self || status !== 'pending')
        return false;
    if (workflow?.routingVersion === 3 || workflow?.routingVersion === 4)
        return workflow.currentParticipantSlot != null;
    if (workflow?.routingVersion === 2) {
        const [authority] = await tx.execute<{ ok: boolean }>(sql`select app.attendance_workflow_v2_decide(${id}::uuid) as ok`);
        return authority?.ok === true;
    }
    return true;
}

/** Scope and live decision checks for the History command. Display evidence is read by the page. */
export async function attendanceApplicationDecision(ctx: SessionContext, companyIds: string[], id: string) {
    admin(ctx);
    if (!attendanceHistoryId(id))
        return null;
    return withTenant(ctx, async tx => {
        const row = await attendanceApplicationInScopeTx(tx, companyIds, id);
        if (!row)
            return null;
        const self = !!ctx.personId && ctx.personId === row.personId;
        const workflow = await attendanceWorkflowForTx(tx, id);
        return { canDecide: await attendanceApplicationCanDecideTx(tx, id, row.application.status, self, workflow) };
    });
}

export async function attendanceApplicationDetail(ctx: SessionContext, companyIds: string[], id: string) {
    admin(ctx);
    if (!attendanceHistoryId(id))
        return null;
    return withTenant(ctx, async (tx) => {
        const row = await attendanceApplicationInScopeTx(tx, companyIds, id);
        if (!row)
            return null;
        const workflow = await attendanceWorkflowForTx(tx, id);
        const eventRows = await tx.select({ id: domainEvent.id, eventType: domainEvent.eventType, actorId: domainEvent.actorId, actorType: domainEvent.actorType, occurredAt: domainEvent.occurredAt, payload: domainEvent.payload }).from(domainEvent).where(and(eq(domainEvent.subjectEmploymentId, row.application.employmentId), sql `(${domainEvent.aggregateId}=${id} OR (${domainEvent.payload}->>'correctionId')=${id})`)).orderBy(asc(domainEvent.occurredAt), asc(domainEvent.sequence), asc(domainEvent.id));
        // 0bf0b3f9 D3 option A: the acting login's name through app.actor_display_names, once for the application.
        const eventNames = await actorDisplayNamesTx(tx, eventRows.map((e) => e.actorId));
        const events = eventRows.map(({ id, eventType, actorId, actorType, occurredAt, payload }) => ({ id, eventType, actorId, actorType, actorName: actorId ? eventNames.get(actorId) ?? null : null, occurredAt, payload }));
        const self = !!ctx.personId && ctx.personId === row.personId;
        const canDecide = await attendanceApplicationCanDecideTx(tx, id, row.application.status, self, workflow);
        const {overtimeDeduction:deducted,...review}=await attendanceApplicationReviewTx(tx,{employmentId:row.application.employmentId,date:row.application.attendanceDate});
        // 67038202: once an overtime request is approved, the three figures of its day (actual, deduction, payable), read from its own record.
        const day={employmentId:row.application.employmentId,date:row.application.attendanceDate};
        const recorded=deducted&&row.application.status==='approved'&&row.application.requestedOtMinutes!=null
            ?(await formulaOvertimeForRowsTx(tx,ctx,[{...day,calcTrace:deducted.calcTrace}])).get(day.employmentId+'|'+day.date)??null:null;
        const overtimeResult=deducted&&recorded?.minuteDeduction?{actualMinutes:deducted.actualMinutes,record:recorded}:null;
        const progress=await attendanceProgressTx(tx,workflow,row.application.status);
        const planWithdrawal=await planWithdrawalEffectTx(tx,ctx,row.application);
        // 237c31e6: the same request-bound code reader as every employee surface (one code path, 5697).
        const approverCodes=workflow?(await attendanceApproverCodesForRequestsTx(tx,[id])).get(id)??{}:{};
        return { ...row, applicationType: attendanceApplicationType(row.application), workflow, events, review, overtimeResult, progress, approverCodes, planWithdrawal, canReassign: !self && row.application.status === 'pending' && (workflow?.routingVersion === 2 || (workflow?.routingVersion === 3 || workflow?.routingVersion === 4)) && workflow.currentStage < workflow.stages.length, canDecide, canCancel: !self && (row.application.status === 'pending' || row.application.status === 'approved') };
    });
}
/** Application History's filter options. The option lists come from the workflow catalogue (one owner); the employee
 * filter keeps its full list of employments in scope (a separate follow-up). Board 03cb9b74 removed the all-company
 * approver pre-list and availability check, which no History control used and which cost ~12 s on a large group. */
export function attendanceApplicationFilterOptions(ctx: SessionContext, companyIds: string[],selectedApproverIds:readonly string[]=[]) {
    if(selectedApproverIds.length>100||selectedApproverIds.some(id=>!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)))throw new Error('Invalid selected employee identities.');
    admin(ctx);
    return withTenant(ctx, async (tx) => {
        const catalogue = await attendanceWorkflowCatalogueTx(tx, companyIds);
        const { companies } = catalogue;
        if (!companies.length)
            return { ...catalogue, employees: [] };
        // Extend the existing authorised options, rather than introducing a wider employee reader.
        // One dated assignment supplies the choice-only narrowers; application filters remain separate.
        const employees = await tx.execute(sql`SELECT e.id,p.full_name AS name,e.employee_code AS "employeeCode",
          e.company_id AS "companyId",co.legal_name AS company,e.terminated_on AS "terminatedOn",
          a.department_id AS "departmentId",d.name AS department,
          coalesce(a.business_unit_id,d.business_unit_id) AS "businessUnitId",bu.name AS "businessUnit"
          FROM employment e JOIN person p ON p.id=e.person_id JOIN company co ON co.id=e.company_id
          LEFT JOIN LATERAL (SELECT department_id,business_unit_id FROM assignment
            WHERE employment_id=e.id AND superseded_at IS NULL AND valid_from<=${todayInKualaLumpur()}::date
              AND (valid_to IS NULL OR valid_to>${todayInKualaLumpur()}::date)
            ORDER BY valid_from DESC,id DESC LIMIT 1) a ON true
          LEFT JOIN department d ON d.id=a.department_id
          LEFT JOIN business_unit bu ON bu.id=coalesce(a.business_unit_id,d.business_unit_id)
          WHERE e.company_id IN (${sql.join(companies.map(c=>sql`${c.id}::uuid`),sql`, `)})
            AND app.is_admin_for(e.company_id)
          ORDER BY p.full_name,e.id`) as unknown as {
            id:string; name:string; employeeCode:string|null; companyId:string; company:string;
            terminatedOn:string|null; departmentId:string|null; department:string|null;
            businessUnitId:string|null; businessUnit:string|null;
          }[];
        const approverEmployees = await selectedAttendanceApproverLabelsTx(tx, ctx.tenantId, selectedApproverIds);
        const [allCompany]=await tx.execute<{ok:boolean}>(sql`select app.principal_snapshot_current() and app.is_admin_for(NULL::uuid) as ok`);
        return { ...catalogue, canManageAllCompanies:allCompany?.ok===true, employees, approverEmployees };
    });
}
