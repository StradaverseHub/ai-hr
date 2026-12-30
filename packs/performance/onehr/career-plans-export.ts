// The Career Plans file: every plan of the cycle's plan year in full, drafts included (live: _idp_export_sheets).
// A person is in the file when the reader holds idp.export over them. It holds line managers' remarks and is never
// for the employee. What live adds and this build does not store (the sharing and closing dates and names, the gap a
// goal closes, suggested roles) has no column.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '@/db/client';
import { appUser, assessmentCareerProfile, company, jobGrade, onehrCycle, onehrPlan, onehrReview, person, reviewCycle } from '@/db/schema';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { loadAccess } from './access-store';
import { businessGroupOf } from './business-group';
import { chairLeavesPlanUnreviewed } from './chair-model';
import { chairState } from './chair-state';
import { onehrEmployment } from './employment-projection';
import { mobilityLabels } from './idp-fit-context';
import type { Sheet } from './lock-status-export';
import { careerSchema, goalSchema, policySchema } from './model';
import { onehrLabel } from './person-labels';

export const IDENT = ['Business group', 'Business unit', 'Employee name', 'Employee ID', 'Job grade', 'Job title', 'Department', 'Line manager', 'Line manager employee ID'];
const PROGRESS = { not_started: 'Not started', in_progress: 'In progress', done: 'Done', dropped: 'Dropped' };
const STATUS: Record<string, string> = { draft: 'Draft', shared: 'Shared', closed: 'Approved' };
const day = (at: string | Date | null | undefined) => (at ? todayInKualaLumpur(new Date(at)) : '');

export async function careerPlanSheets(tx: Tx, ctx: SessionContext, cycleId: string): Promise<Sheet[]> {
  const access = await loadAccess(tx, ctx);
  const [cycle] = await tx.select({ periodEnd: reviewCycle.periodEnd, policy: onehrCycle.policy }).from(onehrCycle)
    .innerJoin(reviewCycle, eq(reviewCycle.id, onehrCycle.cycleId)).where(eq(onehrCycle.cycleId, cycleId));
  const policy = policySchema.parse(cycle!.policy);
  const year = Number(cycle!.periodEnd.slice(0, 4)) + (policy.kind === 'year_end' ? 1 : 0), today = todayInKualaLumpur();
  const companies = await tx.select({ id: company.id, name: company.legalName, parentId: company.parentCompanyId }).from(company);
  const byId = new Map(companies.map((c) => [c.id, c]));
  const found = await tx.select({
    plan: onehrPlan, companyId: onehrReview.companyId, employeeNo: sql<string>`coalesce(${onehrEmployment.employeeCode},'')`,
    name: onehrLabel.labelOrPerson(person.fullName, onehrEmployment.id), grade: jobGrade.code,
    jobTitle: sql<string>`coalesce((select p.title from app.onehr_assignment a join position p on p.id=a.position_id and p.tenant_id=a.tenant_id where a.employment_id=${onehrPlan.employmentId} and a.tenant_id=${onehrPlan.tenantId} and a.superseded_at is null and a.valid_from<=${today}::date and (a.valid_to is null or a.valid_to>${today}::date) order by a.valid_from desc,a.id limit 1),'')`,
    department: sql<string>`coalesce((select d.name from app.onehr_assignment a join department d on d.id=a.department_id and d.tenant_id=a.tenant_id where a.employment_id=${onehrPlan.employmentId} and a.tenant_id=${onehrPlan.tenantId} and a.superseded_at is null and a.valid_from<=${today}::date and (a.valid_to is null or a.valid_to>${today}::date) order by a.valid_from desc,a.id limit 1),'')`,
    managerId: sql<string | null>`(select pr.reviewer_employment_id from performance_review pr where pr.id=${onehrPlan.reviewId} and pr.tenant_id=${onehrPlan.tenantId})`,
    manager: sql<string>`coalesce((select mp.full_name from performance_review pr join app.onehr_employment m on m.id=pr.reviewer_employment_id and m.tenant_id=pr.tenant_id join person mp on mp.id=m.person_id where pr.id=${onehrPlan.reviewId} and pr.tenant_id=${onehrPlan.tenantId}),'')`,
    managerNo: sql<string>`coalesce((select m.employee_code from performance_review pr join app.onehr_employment m on m.id=pr.reviewer_employment_id and m.tenant_id=pr.tenant_id where pr.id=${onehrPlan.reviewId} and pr.tenant_id=${onehrPlan.tenantId}),'')`,
  }).from(onehrPlan)
    .innerJoin(onehrReview, and(eq(onehrReview.reviewId, onehrPlan.reviewId), eq(onehrReview.tenantId, onehrPlan.tenantId)))
    .innerJoin(onehrEmployment, eq(onehrEmployment.id, onehrPlan.employmentId))
    .leftJoin(person, eq(person.id, onehrEmployment.personId))
    .leftJoin(jobGrade, eq(jobGrade.id, onehrEmployment.gradeId))
    .where(eq(onehrPlan.planYear, year));

  const people = found.filter((r) => access.isSuper || access.adminFor(r.plan.employmentId, 'idp.export')).map((r) => {
    const unit = byId.get(r.companyId)?.name ?? '', group = byId.get(businessGroupOf(byId, r.companyId))?.name ?? '';
    return { ...r, unit, group, ident: [group, unit, r.name, r.employeeNo, r.grade ?? '', r.jobTitle, r.department, r.manager, r.managerNo] };
  }).sort((a, b) => a.group.localeCompare(b.group) || a.unit.localeCompare(b.unit) || a.name.localeCompare(b.name) || a.employeeNo.localeCompare(b.employeeNo));

  const profiles = people.length ? await tx.select().from(assessmentCareerProfile)
    .where(inArray(assessmentCareerProfile.employmentId, people.map((r) => r.plan.employmentId))) : [];
  const profileOf = new Map(profiles.map((p) => [p.employmentId, p]));
  const authors = new Map((await tx.select({ id: appUser.id, name: person.fullName }).from(appUser).innerJoin(person, eq(person.id, appUser.personId))
    .where(inArray(appUser.id, [...new Set(profiles.flatMap((p) => p.managerUserId ?? []))]))).map((u) => [u.id, u.name]));
  const seat = await chairState(tx);

  const plans: string[][] = [], goalRows: string[][] = [], checkIns: string[][] = [], careers: string[][] = [];
  for (const r of people) {
    const plan = r.plan, status = STATUS[plan.status] ?? plan.status;
    const visible = plan.status === 'closed' ? 'Yes' : 'Not yet';
    const goals = z.array(goalSchema).parse(plan.goals).filter((g) => g.area.trim());
    plans.push([...r.ident, String(year), status,
      chairLeavesPlanUnreviewed(seat, plan.employmentId, r.managerId) ? 'Nobody reviews it' : 'Line manager',
      String(goals.length), plan.managerComment, visible]);
    goals.forEach((g, i) => {
      const at = [...r.ident, String(year), status, String(i + 1), g.area.trim()];
      goalRows.push([...at, g.dueOn, g.onJob.trim(), g.fromOthers.trim(), g.formalLearning.trim(), PROGRESS[g.status],
        g.progressNote?.trim() ?? '', day(g.progressAt), g.managerComment.trim(), visible, g.editedByName ?? '', day(g.editedAt)]);
      for (const c of [...(g.checkins ?? [])].sort((a, b) => b.at.localeCompare(a.at))) checkIns.push([...at, day(c.at), PROGRESS[c.status], c.note.trim()]);
    });
    const profile = profileOf.get(plan.employmentId), c = profile ? careerSchema.parse(profile.career) : null;
    careers.push([...r.ident, c?.aspirationNow ?? '', c?.aspiration ?? '', c?.aspirationLong ?? '', c?.strengths ?? '',
      c?.mobility ? mobilityLabels[c.mobility] : '', c?.mobilityNote ?? '', c?.preferences ?? '', c?.mentor ?? '',
      policy.profiles.find((p) => p.id === c?.targetProfileId)?.name ?? '', profile?.managerComment ?? '',
      (profile?.managerUserId && authors.get(profile.managerUserId)) || '', day(profile?.managerCommentAt)]);
  }
  return [
    { name: 'Plans', head: [...IDENT, 'Plan year', 'Plan status', 'Reviewer', 'Goals', "Line manager's remark", 'Remark visible to them'], rows: plans },
    { name: 'Goals', head: [...IDENT, 'Plan year', 'Plan status', 'Goal no.', 'Area', 'Target date', 'On the job (70)', 'From others (20)', 'Formal learning (10)', 'Progress', 'Progress note', 'Progress date', "Line manager's comment", 'Remark visible to them', 'Edited by the line manager', 'Edited on'], rows: goalRows },
    { name: 'Check-ins', head: [...IDENT, 'Plan year', 'Plan status', 'Goal no.', 'Area', 'Date', 'Status', 'Note'], rows: checkIns },
    { name: 'Career direction', head: [...IDENT, 'Right now', 'In 1-3 years', 'In 5+ years', 'Strengths', 'Mobility', 'Mobility note', 'Preferences', 'Mentor', 'Role chosen', "Line manager's comment", 'Comment by', 'Comment on'], rows: careers },
  ];
}
