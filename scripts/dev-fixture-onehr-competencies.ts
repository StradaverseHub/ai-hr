/**
 * One employee at the start of the competency part, for a local walk of the journey: five competencies, two levels
 * each, all of it invented. Run after db/seed.ts, against a local demo database only. Prints the ids to sign in with.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { createDb, type SessionContext } from '../db/client';
import * as s from '../db/schema';
import { DEMO_TENANT_ID, demoSeedRefusal } from '../db/seed-guard';
import { resolveEntitlementsTx } from '../core/entitlements';
import { createCompany } from '../core/admin';
import { hireEmployee, setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy, type Policy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { todayInKualaLumpur } from '../lib/hr-date';

const refusal = demoSeedRefusal(process.env);
if (refusal) throw Error(refusal);
const owner = createDb(process.env.MIGRATION_DATABASE_URL!);
const tenantId = DEMO_TENANT_ID;

const SKILLS: [title: string, category: string, now: string[], next: string[]][] = [
  ['Data Analysis', 'Technical', ['Collect data from agreed sources', 'Clean data and record the changes made', 'Summarise data in simple tables', 'Spot values that look wrong', 'Explain a chart to a colleague', 'Keep a note of where each figure came from'],
    ['Choose the method that fits the question', 'Check a result against a second source', 'Present findings with a recommendation', 'Coach others on basic analysis', 'Set a routine for data quality checks']],
  ['Process Improvement', 'Technical', ['Map a process as it runs today', 'Note where work waits', 'Suggest one small change'], ['Measure a process before and after a change', 'Lead a short improvement review', 'Write the new standard steps']],
  ['Stakeholder Communication', 'Core', ['Share updates on time', 'Listen and repeat back the request', 'Ask when a request is unclear'], ['Adapt the message to the audience', 'Settle differing expectations', 'Plan updates for a whole project']],
  ['Problem Solving', 'Core', ['Describe the problem in one sentence', 'List likely causes', 'Try the simplest fix first'], ['Test causes with evidence', 'Weigh options with their risks', 'Stop the problem from coming back']],
  ['Coaching Others', 'Leadership', ['Show a colleague how a task is done', 'Give one clear piece of feedback', 'Check that the colleague can do it alone'], ['Agree a development goal with a colleague', 'Review progress at set times', 'Recognise effort and progress']],
];

const competencies = [3, 4].flatMap((level) => SKILLS.map(([title, category, now, next], i): Policy['profiles'][number]['competencies'][number] => ({
  id: `walk-${i + 1}-${level}`, principle: category, future: level === 4, skillTitle: title, skillLevel: level, skillCode: `WALK-${i + 1}`,
  text: `${title} at level ${level} (invented description).`, ability: (level === 3 ? now : next).map((a) => `- ${a}`).join('\n'),
})));

async function admin(): Promise<SessionContext> {
  const [person] = await owner.db.insert(s.person).values({ tenantId, fullName: 'Admin One', primaryEmail: 'walk-admin@demo.test' }).returning();
  const [user] = await owner.db.insert(s.appUser).values({ tenantId, personId: person.id, workosUserId: 'walk:admin', onboardedAt: new Date() }).returning();
  await owner.db.insert(s.roleAssignment).values({ tenantId, appUserId: user.id, role: 'hr_admin' });
  await owner.db.insert(s.tenantModule).values({ tenantId, moduleCode: 'performance', status: 'active' }).onConflictDoNothing();
  await owner.db.update(s.tenantModule).set({ status: 'active' }).where(and(eq(s.tenantModule.tenantId, tenantId), eq(s.tenantModule.moduleCode, 'performance')));
  const entitlements = await owner.db.transaction((tx) => resolveEntitlementsTx(tx, tenantId));
  return { tenantId, userId: user.id, personId: person.id, roles: ['hr_admin'], entitlements };
}

async function main() {
  const a = await admin(), year = Number(todayInKualaLumpur().slice(0, 4));
  const { id: companyId } = await createCompany(a, { legalName: 'Unit A', companyLabel: 'WALK-A' });
  const [bu] = await owner.db.insert(s.businessUnit).values({ tenantId, companyId, code: 'WALK', name: 'Group A' }).returning();
  const [dept] = await owner.db.insert(s.department).values({ tenantId, companyId, businessUnitId: bu.id, name: 'Department A' }).returning();
  const [grade] = await owner.db.insert(s.jobGrade).values({ tenantId, code: '14', name: 'Grade 14' }).onConflictDoNothing().returning();
  const gradeId = grade?.id ?? (await owner.db.select().from(s.jobGrade).where(and(eq(s.jobGrade.tenantId, tenantId), eq(s.jobGrade.code, '14'))))[0].id;
  const hire = async (key: string, fullName: string, role: 'employee' | 'manager') => {
    const h = await hireEmployee(a, { person: { fullName, primaryEmail: `walk-${key}@demo.test` }, companyId, departmentId: dept.id, gradeId, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
    const [u] = await owner.db.insert(s.appUser).values({ tenantId, personId: h.personId, workosUserId: `walk:${key}`, onboardedAt: new Date() }).returning();
    await owner.db.insert(s.roleAssignment).values({ tenantId, appUserId: u.id, role });
    return { ...h, userId: u.id };
  };
  const manager = await hire('manager', 'Manager One', 'manager'), employee = await hire('employee', 'Employee One', 'employee');
  await setReportingLine(a, { subordinateEmploymentId: employee.employmentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: `${year - 2}-01-01` });
  const { cycleId } = await perf.createCycle(a, { name: `Year-End ${year}`, companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` });
  const policy = defaultPolicy(framework);
  policy.profiles = [{ id: randomUUID(), companyId, grade: '14', name: 'Role One', competencies }];
  await perf.configureOnehrCycle(a, cycleId, null, policy);
  await perf.openCycle(a, { cycleId });
  const [review] = await owner.db.select().from(s.performanceReview).where(and(eq(s.performanceReview.cycleId, cycleId), eq(s.performanceReview.employmentId, employee.employmentId)));
  console.log(JSON.stringify({ tenantId, employeeUserId: employee.userId, managerUserId: manager.userId, cycleId, reviewId: review.id }));
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
