/**
 * An HR Admin role given for ONE company must add nothing for an employee of ANOTHER company of the same tenant.
 *
 * A session's roles are the union over every company (lib/session.ts toSession), so a gate that asks only "is hr_admin among
 * the roles?" and leaves the company to row security accepts the role wherever the row happens to be readable. Two people
 * can read a row of a company they do not administer:
 *  - the stand-in of a manager there (an active `delegate` line, 0109, 0818 and 7280);
 *  - a manager there, who sees their own team.
 *
 * Every case runs the real service twice in the SAME position: once for a colleague without the extra role, once for the
 * person who is HR Admin of the second company only. Both must get the same answer, and nothing may change. The same cases then
 * run for the people the role IS for, who must succeed: HR of the employee's own company, of its parent company, and of the
 * whole group. And a manager or a stand-in keeps what they may decide without the role.
 *
 * Owner's decision of 22 December 2026: docs/adr/2026-12-22-hr-role-counts-in-its-own-companies.md.
 *
 * The contexts carry explicit `grants`: db/client.ts reads roles without grants as grants for the whole tenant.
 */
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { adminCancelLeave, decideLeave, decideLeaveCancellation, decideLeaveDates } from '../core/leave';
import { decideReplacementLeaveRequest, setToilPolicy, submitReplacementLeaveRequest } from '../packs/leave/service';
import { cancelClaim, createClaimType, decideClaim, setClaimPolicy, submitClaim } from '../packs/claims/service';
import { decideAttendanceCorrection } from '../packs/attendance/service';
import { decideResignation, listResignationRequests } from '../core/offboarding';
import { decideReview, listReviews, startReview, submitManagerEvaluation, uploadReviewDocument } from '../core/employment-review';
import { administeredEmploymentIds } from '../core/approvals';
import { decideProfileChange, setPersonComplianceFields } from '../core/profile';
import * as workforce from '../core/workforce-commands';
import { setEmploymentBlacklist, setEmploymentInfo, setEmploymentPaymentMethod } from '../core/org';
import { createMovementEvent, movementAttachments } from '../core/movement';
import { setCompensation } from '../core/comp';
import { setRestDay } from '../core/roster';
import { readAccountTaskBundle, withOwnerTaskReads } from '../core/account-task-bundle';
import { listPendingTasks } from '../core/approvals-inbox';
import { todayInKualaLumpur } from '../lib/hr-date';
import { requestCurrentProfileChange } from './helpers/profile-requests';
import { observeStatements } from './helpers/statement-observer';
import { closeAll, harnessSnapshot, ledgerBalance, migrateTestDb, owner, resetDb, setModule } from './harness';
import { addDays, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { recordWorkedHours } from './helpers/replacement-credit-claims';

const NOW = todayInKualaLumpur();
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
let f: OutsideApproverFixture;
let claimTypeId: string;
beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  f = await outsideApproverFixture();
  for (const code of ['claims', 'attendance', 'toil']) await setModule(f.b.tenantId, code, 'active');
  const root = { ...f.hr, entitlements: harnessSnapshot(f.b.tenantId) };
  claimTypeId = (await createClaimType(root, { code: 'FICTION', name: 'Fictional taxi', defaultTaxable: true, requiresReceipt: false })).id;
  await setClaimPolicy(root, { claimTypeId, annualBudget: 10000, perClaimCap: 1000, effectiveFrom: '2024-01-01' });
  await setToilPolicy(root, { companyId: f.b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay',
    allowFirstScheduleEligible: false, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true });
});
afterAll(closeAll);

/** The session this login really gets: every stored grant with its company, and their roles without it. */
const signIn = async (who: Person): Promise<Person> => {
  const grants = await owner.db.select({ role: schema.roleAssignment.role, companyId: schema.roleAssignment.companyId })
    .from(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId, who.ctx.userId!));
  return { ...who, ctx: { ...who.ctx, entitlements: harnessSnapshot(f.b.tenantId), grants, roles: [...new Set(grants.map((g) => g.role))] } };
};
const hrAdminOf = async (who: Person, companyId: string | null) => {
  await owner.db.insert(schema.roleAssignment).values({ tenantId: f.b.tenantId, appUserId: who.ctx.userId!, companyId, role: 'hr_admin' });
};

/** One employee of the first company, their Direct Superior, and the person who tries to act on them. */
type Scene = { who: Person; superior: Person; subject: Person };
const team = async () => {
  const superior = await f.hire('Fictional Superior', 'manager'), subject = await f.hire('Fictional Employee');
  await f.line(subject, superior);
  return { superior, subject };
};
const standIn = (module?: 'leave' | 'claims') => async (): Promise<Scene> => {
  const { superior, subject } = await team(), who = await f.hire('Fictional Stand-in', 'employee', 'second');
  const [cover] = await owner.db.insert(schema.reportingLine).values({ tenantId: f.b.tenantId, subordinateEmploymentId: superior.employmentId, managerEmploymentId: who.employmentId,
    lineType: 'delegate', validFrom: '2024-01-01', reason: 'Fictional cover', scopeCompanyId: f.b.companyId }).returning({ id: schema.reportingLine.id });
  if (module) await owner.db.insert(schema.reportingLineScope).values({ tenantId: f.b.tenantId, reportingLineId: cover!.id, module });
  return { who, superior, subject };
};
const directSuperior = async (): Promise<Scene> => { const { superior, subject } = await team(); return { who: superior, superior, subject }; };
const superiorsSuperior = async (): Promise<Scene> => {
  const { superior, subject } = await team(), who = await f.hire('Fictional Head', 'manager');
  await f.line(superior, who);
  return { who, superior, subject };
};
const stranger = async (): Promise<Scene> => ({ ...await team(), who: await f.hire('Fictional HR') });

/** What each case prepares, the call under test, and what must not have moved. `task` is the row a to-do list would offer. */
type Prepared = { act: (who: Person) => Promise<unknown>; facts: () => Promise<unknown>; task?: string };
const leaveFacts = (scene: Scene, id: string) => async () => ({ status: await f.status(id), balance: await ledgerBalance(scene.subject.employmentId, f.b.annualLeaveTypeId) });
const leave = async (scene: Scene, chain: string[], byDate = false) => {
  await f.dateByDate(byDate);
  await f.levels(chain);
  const id = await f.apply(scene.subject);
  return { id, facts: leaveFacts(scene, id) };
};
const reject = (id: string) => (who: Person) => decideLeave(who.ctx, { leaveRequestId: id, decision: 'rejected', rejectReason: 'Fictional refusal' });
const approve = (id: string) => (who: Person) => decideLeave(who.ctx, { leaveRequestId: id, decision: 'approved' });
const rejectDates = (id: string) => (who: Person) => decideLeaveDates(who.ctx, { leaveRequestId: id,
  decisions: [0, 1, 2].map((n) => ({ leaveDate: addDays(MON, n), decision: 'rejected' as const, rejectReason: 'Fictional refusal' })) });
const cancellation = async (scene: Scene, id: string) => {
  const asked = await f.cancel(scene.subject, id, [addDays(MON, 1)]);
  return { asked, facts: async () => ({ balance: await ledgerBalance(scene.subject.employmentId, f.b.annualLeaveTypeId),
    status: (await owner.db.select({ s: schema.leaveCancellationRequest.status }).from(schema.leaveCancellationRequest).where(eq(schema.leaveCancellationRequest.id, asked)))[0]?.s }) };
};
const cancelDecision = (id: string) => (who: Person) => decideLeaveCancellation(who.ctx, { cancellationRequestId: id, decision: 'approved' });
const review = async (scene: Scene, stage: 'manager' | 'hr' | 'completed') => {
  await owner.db.update(schema.employment).set({ probationEndDate: addDays(NOW, 20) }).where(eq(schema.employment.id, scene.subject.employmentId));
  const { reviewId } = await startReview(f.hr, { employmentId: scene.subject.employmentId });
  if (stage !== 'manager') await submitManagerEvaluation(f.hr, { reviewId, recommendation: 'recommend_confirm' });
  if (stage === 'completed') await decideReview(f.hr, { reviewId, decision: 'confirm' });
  return { reviewId, facts: async () => ({
    status: (await owner.db.select({ s: schema.employmentReview.status }).from(schema.employmentReview).where(eq(schema.employmentReview.id, reviewId)))[0]?.s,
    documents: (await owner.db.select({ id: schema.reviewDocument.id }).from(schema.reviewDocument).where(eq(schema.reviewDocument.reviewId, reviewId))).length }) };
};
const resignation = (decision: 'accepted' | 'rejected') => async (scene: Scene): Promise<Prepared> => {
  const [row] = await owner.db.insert(schema.resignationRequest).values({ tenantId: f.b.tenantId, employmentId: scene.subject.employmentId, personId: scene.subject.personId,
    lastWorkingDay: addDays(NOW, 30), reason: 'Fictional reason' }).returning({ id: schema.resignationRequest.id });
  return { task: row!.id, act: (who) => decideResignation(who.ctx, { requestId: row!.id, decision }), facts: async () => (await owner.db
    .select({ status: schema.resignationRequest.status, ends: schema.employment.terminatedOn }).from(schema.resignationRequest)
    .innerJoin(schema.employment, eq(schema.employment.id, schema.resignationRequest.employmentId)).where(eq(schema.resignationRequest.id, row!.id)))[0] };
};
const claim = async (scene: Scene) => {
  const { id } = await submitClaim((await signIn(scene.subject)).ctx, { employmentId: scene.subject.employmentId, claimTypeId, amount: 42, incurredOn: NOW, description: 'Fictional taxi' });
  return { id, facts: async () => (await owner.db.select({ s: schema.claimRequest.status }).from(schema.claimRequest).where(eq(schema.claimRequest.id, id)))[0]?.s };
};
const employmentFacts = (scene: Scene) => async () => (await owner.db.select({ blacklisted: schema.employment.blacklistedAt, payment: schema.employment.paymentMethod,
  notice: schema.employment.resignationNoticeDays, gender: schema.person.gender }).from(schema.employment).innerJoin(schema.person, eq(schema.person.id, schema.employment.personId))
  .where(eq(schema.employment.id, scene.subject.employmentId)))[0];

const CASES = {
  'cancels approved leave as HR': async (scene) => {
    const { id, facts } = await leave(scene, ['direct_manager']);
    await approve(id)(scene.superior);
    return { act: (who) => adminCancelLeave(who.ctx, { leaveRequestId: id, reason: 'Fictional reason' }), facts };
  },
  'cancels waiting leave as HR': async (scene) => {
    const { id, facts } = await leave(scene, ['direct_manager']);
    return { act: (who) => adminCancelLeave(who.ctx, { leaveRequestId: id, reason: 'Fictional reason' }), facts };
  },
  'rejects leave that needs only the Direct Superior': async (scene) => {
    const { id, facts } = await leave(scene, ['direct_manager']);
    return { task: id, act: reject(id), facts };
  },
  'approves leave that needs only the Direct Superior': async (scene) => {
    const { id, facts } = await leave(scene, ['direct_manager']);
    return { task: id, act: approve(id), facts };
  },
  'rejects leave at the Direct Superior level of two': async (scene) => {
    const { id, facts } = await leave(scene, ['direct_manager', 'hr_admin']);
    return { task: id, act: reject(id), facts };
  },
  'approves leave at the HR level': async (scene) => {
    const { id, facts } = await leave(scene, ['direct_manager', 'hr_admin']);
    await approve(id)(scene.superior);
    return { task: id, act: approve(id), facts };
  },
  'approves leave at the Payroll level': async (scene) => {
    const { id, facts } = await leave(scene, ['direct_manager', 'payroll']);
    await approve(id)(scene.superior);
    return { task: id, act: approve(id), facts };
  },
  'rejects leave dates that need only the Direct Superior': async (scene) => {
    const { id, facts } = await leave(scene, ['direct_manager'], true);
    return { task: id, act: rejectDates(id), facts };
  },
  'rejects leave dates that need only HR': async (scene) => {
    const { id, facts } = await leave(scene, ['hr_admin'], true);
    return { task: id, act: rejectDates(id), facts };
  },
  'approves a leave cancellation that needs only the Direct Superior': async (scene) => {
    const { id } = await leave(scene, ['direct_manager']);
    await approve(id)(scene.superior);
    const { asked, facts } = await cancellation(scene, id);
    return { task: asked, act: cancelDecision(asked), facts };
  },
  'approves a leave cancellation at the HR level': async (scene) => {
    const { id } = await leave(scene, ['direct_manager', 'hr_admin']);
    await approve(id)(scene.superior);
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
    const { asked, facts } = await cancellation(scene, id);
    await cancelDecision(asked)(scene.superior);
    return { task: asked, act: cancelDecision(asked), facts };
  },
  'rejects a Leave Credit request': async (scene) => {
    const worked = addDays(NOW, -3), subject = await signIn(scene.subject);
    await setCompensation(f.hr, { employmentId: subject.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
    await setRestDay(f.hr, { employmentId: subject.employmentId, shiftDate: worked });
    // A request takes its times from attendance (ADR-0033 section 10), so the day needs a clock-in and a clock-out.
    await recordWorkedHours(f.hr, subject.employmentId, [{ workedDate: worked, days: 1 }]);
    const { requestId } = await submitReplacementLeaveRequest(subject.ctx, { employmentId: subject.employmentId, unit: 'day', lines: [{ workedDate: worked, days: 1 }], reason: 'Fictional support', today: NOW });
    return { task: requestId, act: (who) => decideReplacementLeaveRequest(who.ctx, { requestId, decision: 'rejected', note: 'Fictional refusal' }),
      facts: async () => (await owner.db.select({ s: schema.replacementLeaveRequest.status }).from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.id, requestId)))[0]?.s };
  },
  'rejects an attendance correction without a workflow': async (scene) => {
    const [row] = await owner.db.insert(schema.attendanceCorrection).values({ tenantId: f.b.tenantId, employmentId: scene.subject.employmentId, attendanceDate: addDays(NOW, -2),
      proposedCheckIn: '09:00', reason: 'Fictional reason' }).returning({ id: schema.attendanceCorrection.id });
    return { task: row!.id, act: (who) => decideAttendanceCorrection(who.ctx, { correctionId: row!.id, decision: 'rejected', rejectReason: 'Fictional refusal' }),
      facts: async () => (await owner.db.select({ s: schema.attendanceCorrection.status }).from(schema.attendanceCorrection).where(eq(schema.attendanceCorrection.id, row!.id)))[0]?.s };
  },
  'rejects a claim': async (scene) => {
    const { id, facts } = await claim(scene);
    return { task: id, act: (who) => decideClaim(who.ctx, { claimRequestId: id, decision: 'reject', rejectReason: 'Fictional refusal' }), facts };
  },
  'cancels a claim for the employee': async (scene) => {
    const { id, facts } = await claim(scene);
    return { act: (who) => cancelClaim(who.ctx, id), facts };
  },
  'rejects a resignation': resignation('rejected'),
  'accepts a resignation': resignation('accepted'),
  'gives the manager evaluation of a probation review': async (scene) => {
    const { reviewId, facts } = await review(scene, 'manager');
    // Its to-do list names the assigned manager only (pendingReviewHeadersQuery), so no list offers it to HR either.
    return { act: (who) => submitManagerEvaluation(who.ctx, { reviewId, recommendation: 'recommend_confirm' }), facts };
  },
  'gives the HR decision of a probation review': async (scene) => {
    const { reviewId, facts } = await review(scene, 'hr');
    return { task: reviewId, act: (who) => decideReview(who.ctx, { reviewId, decision: 'terminate' }), facts };
  },
  'files a letter on a completed probation review': async (scene) => {
    const { reviewId, facts } = await review(scene, 'completed');
    return { act: (who) => uploadReviewDocument(who.ctx, { reviewId, kind: 'signed_letter', fileName: 'letter.pdf', mimeType: 'application/pdf', content: PDF }), facts };
  },
  'writes gender through the profile service': async (scene) => ({ facts: employmentFacts(scene),
    act: (who) => setPersonComplianceFields(who.ctx, { employmentId: scene.subject.employmentId, gender: 'female' }) }),
  'writes gender through the employee record': async (scene) => ({ facts: employmentFacts(scene),
    act: (who) => workforce.setPersonComplianceFields(who.ctx, { employmentId: scene.subject.employmentId, gender: 'female' }) }),
  'rejects a profile change': async (scene) => {
    const { requestId } = await requestCurrentProfileChange((await signIn(scene.subject)).ctx, { employmentId: scene.subject.employmentId, proposed: { gender: 'female' } });
    return { task: requestId, act: (who) => decideProfileChange(who.ctx, { requestId, decision: 'rejected', reason: 'Fictional refusal' }),
      facts: async () => (await owner.db.select({ s: schema.profileChangeRequest.status }).from(schema.profileChangeRequest).where(eq(schema.profileChangeRequest.id, requestId)))[0]?.s };
  },
  'blacklists the employee': async (scene) => ({ facts: employmentFacts(scene),
    act: (who) => setEmploymentBlacklist(who.ctx, { employmentId: scene.subject.employmentId, blacklisted: true, reason: 'Fictional reason' }) }),
  'changes the payment method': async (scene) => ({ facts: employmentFacts(scene),
    act: (who) => setEmploymentPaymentMethod(who.ctx, { employmentId: scene.subject.employmentId, paymentMethod: 'cash' }) }),
  'changes the employment details': async (scene) => ({ facts: employmentFacts(scene),
    act: (who) => setEmploymentInfo(who.ctx, { employmentId: scene.subject.employmentId, resignationNoticeDays: 45 }) }),
  'records a movement': async (scene) => ({
    act: (who) => createMovementEvent(who.ctx, { employmentId: scene.subject.employmentId, kind: 'transfer', effectiveDate: NOW, departmentId: f.b.deptB, remarks: 'Fictional' }),
    facts: async () => (await owner.db.select({ department: schema.assignment.departmentId }).from(schema.assignment).where(eq(schema.assignment.employmentId, scene.subject.employmentId))).map((r) => r.department).sort() }),
  'opens the documents of a movement': async (scene) => ({ facts: async () => null, act: (who) => movementAttachments(who.ctx, scene.subject.employmentId, randomUUID()) }),
} satisfies Record<string, (scene: Scene) => Promise<Prepared>>;
type Case = keyof typeof CASES;

/** The driver's own reason for a statement the database refused; its wrapper quotes only the statement. */
const reasonOf = (error: Error): string => error.message.startsWith('Failed query:') && error.cause instanceof Error ? reasonOf(error.cause) : error.message;
const attempt = async (act: () => Promise<unknown>) => {
  try { await act(); return 'accepted'; } catch (error) { return `refused: ${reasonOf(error as Error)}`; }
};
/** Whether the person's to-do lists offer the row: each owner's own reading, and Home's one statement (its SQL copies). */
const offered = async (who: Person, id: string) => {
  const owners = await withOwnerTaskReads(() => listPendingTasks(who.ctx, undefined, { attendance: true, claims: true, performance: false, rewards: false, probation: false }));
  const read = await readAccountTaskBundle(who.ctx, { attendance: true, claims: true, performance: false, rewards: false, lifecycle: false }, { personal: false, notices: false });
  const rows = read && [read.leave, read.cancellations, read.resignations, read.managerReviews, read.hrReviews, read.replacement, read.attendance, read.claims?.items ?? null, read.profile ?? read.profileCandidates];
  return { owners: owners.some((task) => task.id === id), statement: rows === null ? 'not read' : rows.some((section) => section?.some((task) => task.id === id) ?? false) };
};
const run = async (scene: Scene, name: Case) => {
  const prepared: Prepared = await CASES[name](scene), who = await signIn(scene.who), before = await prepared.facts();
  const list = prepared.task ? await offered(who, prepared.task) : undefined;
  const result = await attempt(() => prepared.act(who)), after = await prepared.facts();
  return { list, result, before, after };
};
/** How the services refuse a PERSON. Any other error (a balance, a failed statement) means the gate let them through. The one
 * row rule named here is person_rls (10380): it refuses the inner gender writer, which the employee record's gate precedes. */
const REFUSAL = /^refused: (?:Only |.* not found|Leave date\(s\) cannot be cancelled: only an HR administrator|Employee record or permission is unavailable|The profile change could not be applied|Profile value write unavailable|new row violates row-level security policy for table "person"$)/;
const LABELS = [['without an HR role', false], ['who is HR Admin of another company', true]] as const;

const refuses = (position: string, scene: () => Promise<Scene>, names: readonly Case[]) => describe(position, () => {
  describe.each(LABELS)('%s', (_label, hr) => {
    it.each(names)('is refused: %s', async (name) => {
      const at = await scene();
      if (hr) await hrAdminOf(at.who, f.secondCompanyId);
      const { list, result, before, after } = await run(at, name);
      expect({ list, result, after }).toEqual({ list: list && { owners: false, statement: false }, result: expect.stringMatching(REFUSAL), after: before });
    });
  });
});

const NOT_A_MANAGER_POWER: readonly Case[] = ['cancels approved leave as HR', 'cancels waiting leave as HR', 'approves leave at the HR level', 'approves leave at the Payroll level',
  'rejects leave dates that need only HR', 'approves a leave cancellation at the HR level', 'cancels a claim for the employee', 'rejects a resignation', 'accepts a resignation', 'gives the HR decision of a probation review',
  'files a letter on a completed probation review', 'writes gender through the profile service', 'writes gender through the employee record', 'rejects a profile change', 'blacklists the employee',
  'changes the payment method', 'changes the employment details', 'records a movement', 'opens the documents of a movement'];
const DIRECT_SUPERIOR_POWER: readonly Case[] = ['rejects leave that needs only the Direct Superior', 'approves leave that needs only the Direct Superior', 'rejects leave at the Direct Superior level of two',
  'rejects leave dates that need only the Direct Superior', 'approves a leave cancellation that needs only the Direct Superior', 'rejects a Leave Credit request', 'rejects an attendance correction without a workflow'];

refuses('a stand-in for every approval', standIn(), [...NOT_A_MANAGER_POWER, 'gives the manager evaluation of a probation review']);
refuses('a stand-in for claims only', standIn('claims'), [...DIRECT_SUPERIOR_POWER, 'cancels approved leave as HR', 'approves leave at the HR level', 'rejects leave dates that need only HR',
  'approves a leave cancellation at the HR level', 'cancels a claim for the employee']);
refuses('a stand-in for leave only', standIn('leave'), ['rejects a claim', 'cancels a claim for the employee', 'cancels approved leave as HR', 'rejects an attendance correction without a workflow']);
refuses('the Direct Superior', directSuperior, NOT_A_MANAGER_POWER);
refuses('the superior of the Direct Superior', superiorsSuperior, [...NOT_A_MANAGER_POWER, ...DIRECT_SUPERIOR_POWER, 'rejects a claim', 'gives the manager evaluation of a probation review']);

const accepts = (position: string, scene: () => Promise<Scene>, names: readonly Case[]) => describe(`${position} keeps their own powers`, () => {
  describe.each(LABELS)('%s', (_label, hr) => {
    it.each(names)('still %s', async (name) => {
      const at = await scene();
      if (hr) await hrAdminOf(at.who, f.secondCompanyId);
      const { list, result } = await run(at, name);
      expect({ list, result }).toEqual({ list: list && { owners: true, statement: true }, result: 'accepted' });
    });
  });
});
accepts('the Direct Superior', directSuperior, [...DIRECT_SUPERIOR_POWER, 'rejects a claim', 'gives the manager evaluation of a probation review']);
accepts('a stand-in for every approval', standIn(), [...DIRECT_SUPERIOR_POWER, 'rejects a claim']);

describe('the people the HR Admin role is for', () => {
  const asHrOf = (companyId: () => Promise<string | null>) => async (name: Case) => {
    const at = await stranger();
    await hrAdminOf(at.who, await companyId());
    const { list, result } = await run(at, name);
    expect({ list, result }).toEqual({ list: list && { owners: true, statement: true }, result: 'accepted' });
  };
  const every = Object.keys(CASES) as Case[];
  it.each(every)('HR of the employee\'s own company still %s', asHrOf(async () => f.b.companyId));
  it.each(every)('HR of the whole group still %s', asHrOf(async () => null));
  describe('when the company belongs to a parent company', () => {
    let parent = '';
    beforeAll(async () => {
      [{ id: parent }] = await owner.db.insert(schema.company).values({ tenantId: f.b.tenantId, legalName: 'Contoh Holdings Bhd' }).returning({ id: schema.company.id }) as [{ id: string }];
      await owner.db.update(schema.company).set({ parentCompanyId: parent }).where(eq(schema.company.id, f.b.companyId));
    });
    afterAll(() => owner.db.update(schema.company).set({ parentCompanyId: null }).where(eq(schema.company.id, f.b.companyId)));
    it.each(every)('HR of the parent company still %s', asHrOf(async () => parent));
  });
});

describe('the to-do lists of an HR Admin of named companies', () => {
  const KINDS: readonly Case[] = ['rejects leave that needs only the Direct Superior', 'approves a leave cancellation that needs only the Direct Superior', 'rejects a Leave Credit request',
    'rejects an attendance correction without a workflow', 'rejects a claim', 'rejects a resignation', 'gives the HR decision of a probation review', 'rejects a profile change'];
  // Sixteen requests, each prepared through its own services: about 8 seconds on a normal Actions runner, and past the
  // 30-second default on a slow one (run 51375832592). The time allowed is not what this test asserts.
  it('offer two waiting requests of every kind without a question about any one of them', async () => {
    const hr = await f.hire('Fictional HR'), waiting: (string | undefined)[] = [];
    await hrAdminOf(hr, f.b.companyId);
    for (const name of [...KINDS, ...KINDS]) {
      const prepared: Prepared = await CASES[name](await stranger());
      waiting.push(prepared.task);
    }
    expect(waiting).toHaveLength(16);
    expect(waiting).not.toContain(undefined);
    const { ctx } = await signIn(hr);
    const { result, statements } = await observeStatements(() => withOwnerTaskReads(() =>
      listPendingTasks(ctx, undefined, { attendance: true, claims: true, performance: false, rewards: false, probation: false })));
    expect(result.map((task) => task.id)).toEqual(expect.arrayContaining(waiting));
    expect(statements.filter((row) => row.sql.includes('employment_admin_maps')).length, 'the lists do ask about the role').toBeGreaterThan(0);
    expect(statements.filter((row) => row.sql.includes('can_admin_employment')).length, 'questions about one request').toBe(0);
  }, 180_000);
});

describe('the lists with HR buttons on the Approvals page and the calendar', () => {
  it('offer a manager who is HR Admin of another company nothing for their own team, and that company\'s HR everything', async () => {
    const at = await directSuperior(), hr = await f.hire('Fictional HR');
    await hrAdminOf(at.who, f.secondCompanyId);
    await hrAdminOf(hr, f.b.companyId);
    const resigned = (await resignation('rejected')(at)).task!, reviewed = (await review(at, 'hr')).reviewId;
    const seen = async (who: Person) => {
      const { ctx } = await signIn(who), ids = [at.subject.employmentId, f.daniel.employmentId];
      return { resignation: (await listResignationRequests(ctx, { status: 'pending', asHr: true })).some((row) => row.id === resigned),
        review: (await listReviews(ctx, { status: 'pending_hr', asHr: true })).some((row) => row.id === reviewed),
        readable: (await listResignationRequests(ctx, { status: 'pending' })).some((row) => row.id === resigned),
        administers: [...await administeredEmploymentIds(ctx, ids)] };
    };
    expect(await seen(at.who)).toEqual({ resignation: false, review: false, readable: true, administers: [f.daniel.employmentId] });
    expect(await seen(hr)).toEqual({ resignation: true, review: true, readable: true, administers: [at.subject.employmentId] });
  });
});
