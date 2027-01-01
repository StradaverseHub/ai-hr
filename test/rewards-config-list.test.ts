import { jsonWithoutIds } from './helpers/leaf-values';
import {createApprovedRewardUnit,setupCompanyStructureFixture} from './rewards-setup-fixture';
import {establishRewardMembership,migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {configureRewardFixture,refreshRewardFixtureBudget,changeRewardFixtureInputs,completeRewardFixturePolicy} from './rewards-governance-fixture';
import {setRewardMember} from './rewards-access-fixture';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { cancelRewardReviewTx, cancelRewardReview, createRewardUnit, decideRewardUnit, emptyRewardCalendar, getRewardUnit, listRewardReviewStatus, listRewardUnits, pendingRewardTasks, rewardApprovalsBoard, saveRewardCalendar, saveRewardEntry, saveRewardPolicy } from '../packs/rewards/service';
import { defaultPolicy, emptyFacts, type RewardRole } from '../packs/rewards/model';
import { closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { keepCarriedRewardsAdmin } from './helpers/rewards-owner';
import { createDatabaseHrDay, eventHrDay } from './helpers/database-hr-day';

beforeAll(migrateRewardMembershipFixture);
// One HR day per case: the service reads todayInKualaLumpur() when called, so a day captured at module load is a day
// behind it after Kuala Lumpur midnight. The day is the database's and no case runs over its midnight
// (test/helpers/database-hr-day.ts): SQL dates the cancellation (domain_event.occurred_at) and checks seats by its own day.
const hrDay = createDatabaseHrDay({ longestCaseMs: 120_000 });
let today: string, year: number;
beforeEach(async context => { today = await hrDay.pin(context); year = Number(today.slice(0, 4)); }, hrDay.hookTimeoutMs);
afterEach(() => hrDay.release());
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
describe('Rewards configuration list (7a8102a7) and review cancellation (62e743ed)', () => {
  let b: Base, admin: SessionContext, unitId: string;
  const actors: Partial<Record<RewardRole, SessionContext>> = {};
  const view = () => getRewardUnit(admin, unitId);
  const row = async (who = admin) => (await listRewardUnits(who, [b.companyId])).find(r => r.id === unitId)!;
  beforeEach(async () => {
    await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'rewards', 'active'); admin = await entitledCtx(b);
    const [adminPerson] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional Rewards administrator', primaryEmail: 'administrator@rewards-config.test' }).returning();
    await owner.db.update(schema.appUser).set({ personId: adminPerson.id }).where(eq(schema.appUser.id, admin.userId!));
    admin = { ...admin, personId: adminPerson.id };
    const [bu] = await owner.db.insert(schema.businessUnit).values({ tenantId: b.tenantId, companyId: b.companyId, code: 'HQ', name: 'Headquarters' }).returning();
    const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
    for (const n of [1, 2]) {
      const hire = await hireEmployee(admin, { person: { fullName: `Fictional Reward Employee ${n}`, primaryEmail: `employee${n}@rewards-config.test` }, companyId: b.companyId, departmentId: b.deptA, businessUnitId:bu.id, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
      await owner.db.update(schema.employment).set({ gradeId: grade.id, confirmationDate: `${year - 2}-04-01` }).where(eq(schema.employment.id, hire.employmentId));
      await setCompensation(admin, { employmentId: hire.employmentId, basicSalary: 5000, effectiveFrom: `${year - 2}-01-01` });
    }
    unitId = await createApprovedRewardUnit(admin, { name: 'Fictional Annual Compensation Review', year, companyId: b.companyId, businessUnitId: bu.id, snapshotDate: today });
    for (const role of ['bu', 'bg', 'ctro', 'ec'] as const) {
      const [p] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: `Fictional ${role} reviewer`, primaryEmail: `${role}@rewards-config.test` }).returning();
      const userId = await createAppUser(b.tenantId, p.id, 'employee');
      actors[role] = { ...admin, userId, personId: p.id, roles: ['employee'], grants: undefined };
      await setRewardMember(admin, unitId, (await view()).unit.revision, userId, role);
    }
    actors.gr = admin;
    await setRewardMember(admin, unitId, (await view()).unit.revision, admin.userId!, 'payroll');
  });
  /** Verify every employee and submit to the BG CEO; returns the revision the review is at. */
  async function submit() {
    let v = await view();
    await configureRewardFixture(admin, unitId, v.unit.revision, { ...v.unit.policy, effectiveFrom: today, patActual: 100, patTarget: 100, ranges: { '12': [300000, 500000, 700000] } });
    for (const i of [0, 1]) { v = await view(); await saveRewardEntry(admin, unitId, v.unit.revision, v.rows[i].id, v.rows[i].recommendation, { ...emptyFacts(), reviewed: true, talent: 'SCORE', performance: 'ME' }); }
    await refreshRewardFixtureBudget(admin,unitId);
    const rev = (await view()).unit.revision;
    expect(await decideRewardUnit(actors.bu!, unitId, rev, 'submit', 'Reviewed recommendations')).toBe('bg');
    return rev;
  }
  const events = (type: string) => owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId, unitId), eq(schema.domainEvent.eventType, type)));
  afterAll(closeAll);

  it('lists counts, the current seat with its holders, the due date and the salary effective date', async () => {
    const v = await view();
    await saveRewardEntry(admin, unitId, v.unit.revision, v.rows[0].id, v.rows[0].recommendation, { ...emptyFacts(), reviewed: true, talent: 'SCORE', performance: 'ME' });
    const due = addDays(today, 3);
    await saveRewardCalendar(admin, unitId, 0, { ...emptyRewardCalendar(), due: { ...emptyRewardCalendar().due, bu: due } });
    const r = await row();
    expect(r).toMatchObject({ status: 'draft', people: 2, verified: 1, seat: 'bu', holders: ['Fictional bu reviewer'], due, daysUntilDue: 3, effectiveFrom: `${year + 1}-01-01`, year });
    // Counts only: no salary or employee field leaves the list.
    expect(jsonWithoutIds(r)).not.toMatch(/5000|Fictional Reward Employee/);
  });

  it('withholds counts from a viewer without a seat rather than showing a partial total', async () => {
    const [p] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional seatless administrator', primaryEmail: 'seatless@rewards-config.test' }).returning();
    const userId = await createAppUser(b.tenantId, p.id, 'hr_admin');
    // A company HR Admin (Rewards) without a seat: a whole-group grant would itself be a Rewards role (9010).
    const viewer = { ...admin, userId, personId: p.id, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: b.companyId }] };
    await keepCarriedRewardsAdmin(viewer);
    const r = await row(viewer);
    expect(r.people).toBeNull(); expect(r.verified).toBeNull();
    expect(r.seat).toBe('bu');
  });

  it('shows no holder when the seat is empty and no due date when the calendar has none', async () => {
    // Access maintenance refuses to empty a required seat (cd72f915); a review created before that rule can still have one.
    await owner.db.delete(schema.rewardMember).where(and(eq(schema.rewardMember.unitId, unitId), eq(schema.rewardMember.role, 'bu')));
    const r = await row();
    expect(r.holders).toEqual([]); expect(r.due).toBeNull(); expect(r.daysUntilDue).toBeNull();
  });

  it('refuses direct creation outside an independently approved plan without changing the existing review',async()=>{
    const before=await row();
    const [other]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'BR',name:'Branch'}).returning();
    await establishRewardMembership(admin,{tenantId:b.tenantId,companyId:b.companyId,businessUnitId:other.id,departmentId:b.deptA,year});
    await expect(createRewardUnit(admin,{cycleId:before.cycleId,year,companyId:b.companyId,businessUnitId:other.id,snapshotDate:today})).rejects.toThrow(/approved \(active\) Shared Rewards Configuration/);
    await expect(createRewardUnit(admin,{name:'  ',year,companyId:b.companyId,businessUnitId:other.id,snapshotDate:today})).rejects.toThrow(/approved \(active\) Shared Rewards Configuration/);
    expect(await listRewardUnits(admin,[b.companyId])).toHaveLength(1);
    expect(await row()).toEqual(before);
  });

  it('reads the effective date from the review settings', async () => {
    const v = await view();
    await saveRewardPolicy(admin, unitId, v.unit.revision, completeRewardFixturePolicy({ ...v.unit.policy, effectiveFrom: `${year + 1}-03-01` }));
    expect((await row()).effectiveFrom).toBe(`${year + 1}-03-01`);
  });

  it('cancels a started review with a reason: kept read-only, off the board, the task list and posting', async () => {
    const rev = await submit();
    expect((await pendingRewardTasks(actors.bg!, undefined)).map(x => x.id)).toContain(unitId);
    await expect(cancelRewardReview(admin, unitId, rev, 'too short')).rejects.toThrow('at least 10 characters');
    await expect(cancelRewardReview(actors.bu!, unitId, rev, 'Unit merged into another review')).rejects.toThrow('Only Group Rewards, CTRO or the company HR Admin');
    const receipt = await cancelRewardReview(admin, unitId, rev, 'Unit merged into another review');
    const v = await view();
    expect(v.unit.status).toBe('withdrawn'); expect(v.rows).toHaveLength(2);
    // 6ea6a6fc: the cancellation is recorded in Activity's change log (who, when, why), not as a route decision.
    expect(v.decisions.filter(d => d.action === 'withdraw')).toEqual([]);
    const logged = await owner.db.execute<{ area: string; actorId: string; reason: string; companyIds: string[] }>(sql`select area, actor_id::text as "actorId", reason, company_ids::text[] as "companyIds"
      from reward_config_change where subject_unit_id = ${unitId}::uuid and action = 'review-cancelled'`);
    expect([...logged]).toEqual([{ area: 'plan', actorId: admin.userId, reason: 'Unit merged into another review', companyIds: [b.companyId] }]);
    const [event] = await events('reward-unit.cancelled');
    expect(receipt).toEqual({ unitId, eventId: event.id, cancelledRevision: rev, currentRevision: rev + 1, status: 'withdrawn' });
    // The administrator holds the fixture's Group Rewards seat on the review, so the cancel is by Group Rewards.
    expect(event.payload).toMatchObject({ fromStage: 'bg', reason: 'Unit merged into another review', before: { status: 'bg' }, after: { status: 'withdrawn' }, companyId: b.companyId, year, by: 'gr', source: 'review' });
    expect(await pendingRewardTasks(actors.bg!, undefined)).toEqual([]);
    expect((await rewardApprovalsBoard(admin, [b.companyId])).map(x => x.id)).not.toContain(unitId);
    await expect(decideRewardUnit(actors.bg!, unitId, v.unit.revision, 'approve', 'Approving a cancelled review')).rejects.toThrow();
    await expect(cancelRewardReview(admin, unitId, v.unit.revision, 'Cancel it a second time')).rejects.toThrow('can no longer be cancelled');
    const r = await row();
    // The day PostgreSQL stamped on the cancellation event, converted by PostgreSQL; on the case's day by the fence.
    const cancelledOn = await eventHrDay(unitId, 'reward-unit.cancelled');
    expect(cancelledOn).toBe(today);
    expect(r).toMatchObject({ status: 'withdrawn', canCancel: false, seat: null, cancellation: { on: cancelledOn, reason: 'Unit merged into another review', by: 'Fictional Rewards administrator' } });
  });

  it('dates a cancellation by the Kuala Lumpur day of the instant PostgreSQL stamped, on both sides of its midnight', async () => {
    await cancelRewardReview(admin, unitId, await submit(), 'Unit merged into another review');
    // occurred_at is the cancelling transaction's now(); a Node clock pin cannot move it. Placed one millisecond either
    // side of Kuala Lumpur midnight (16:00 UTC), the list names the stamp's own day, read back from PostgreSQL.
    const stampedAt = async (at: string) => {
      await owner.db.update(schema.domainEvent).set({ occurredAt: new Date(at) }).where(and(eq(schema.domainEvent.aggregateId, unitId), eq(schema.domainEvent.eventType, 'reward-unit.cancelled')));
      return { listed: (await row()).cancellation?.on, stamped: await eventHrDay(unitId, 'reward-unit.cancelled') };
    };
    expect(await stampedAt(`${today}T15:59:59.999Z`)).toEqual({ listed: today, stamped: today });
    // A cancellation stamped at 00:00 Kuala Lumpur belongs to the next day: an expectation built on the case's Node day
    // (the old `on: today`) fails here exactly as it did when a gate's cancel ran after midnight.
    expect(await stampedAt(`${today}T16:00:00.000Z`)).toEqual({ listed: addDays(today, 1), stamped: addDays(today, 1) });
  });

  it('rolls back cancellation, decision and audit when the custody transaction fails', async () => {
    const rev = await submit(), before = await view(), priorEvents = await events('reward-unit.cancelled');
    await expect(withTenant(admin, async tx => {
      const receipt = await cancelRewardReviewTx(tx, admin, unitId, rev, 'Cancelled during custody rollback check');
      expect(receipt.currentRevision).toBe(rev + 1);
      throw new Error('custody write failed');
    })).rejects.toThrow('custody write failed');
    const after = await view();
    expect(after.unit.status).toBe(before.unit.status);
    expect(after.unit.revision).toBe(rev);
    expect(after.decisions).toEqual(before.decisions);
    expect(await events('reward-unit.cancelled')).toEqual(priorEvents);
  });

  it('lets a seatless company administrator cancel, recorded by the audit event alone', async () => {
    const rev = await submit();
    const [p] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional seatless administrator', primaryEmail: 'seatless@rewards-config.test' }).returning();
    const seatless = { ...admin, userId: await createAppUser(b.tenantId, p.id, 'hr_admin'), personId: p.id };
    await keepCarriedRewardsAdmin(seatless);
    expect((await row(seatless)).canCancel).toBe(true);
    await cancelRewardReview(seatless, unitId, rev, 'Stopped by the company administrator');
    expect((await view()).decisions.filter(d => d.action === 'withdraw')).toEqual([]);
    expect(await events('reward-unit.cancelled')).toHaveLength(1);
    expect((await row()).status).toBe('withdrawn');
  });

  it('keeps delete refused for a used draft and offers cancel instead', async () => {
    const v = await view();
    await saveRewardEntry(admin, unitId, v.unit.revision, v.rows[0].id, v.rows[0].recommendation, { ...emptyFacts(), reviewed: true, talent: 'SCORE', performance: 'ME' });
    expect(await row()).toMatchObject({ deletionReason: 'recommendations', canCancel: true });
  });

  it('records before and after for deadline and policy edits, and deadlines stay editable after launch', async () => {
    await submit();
    const first = { ...emptyRewardCalendar(), due: { ...emptyRewardCalendar().due, bg: addDays(today, 5) } };
    await saveRewardCalendar(admin, unitId, 0, first);
    await saveRewardCalendar(admin, unitId, 1, { ...first, due: { ...first.due, bg: addDays(today, 9) } });
    const calendar = await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.eventType, 'reward-calendar.updated')).orderBy(schema.domainEvent.occurredAt);
    expect(calendar[0].payload).toMatchObject({ before: null, after: { due: { bg: addDays(today, 5) } } });
    expect(calendar[1].payload).toMatchObject({ before: { due: { bg: addDays(today, 5) } }, after: { due: { bg: addDays(today, 9) } } });
    expect((await row()).due).toBe(addDays(today, 9));
    const [policy] = (await events('reward-unit.policy-updated')).slice(-1);
    expect(policy.payload).toMatchObject({ before: { effectiveFrom: `${year + 1}-01-01` }, after: { effectiveFrom: today } });
    expect(Object.keys((policy.payload as { before: object }).before)).not.toContain('patActual');
    expect(Object.keys((policy.payload as { after: object }).after)).not.toContain('patActual');
    expect(Object.keys((policy.payload as { after: object }).after)).not.toContain('meritMatrix');
  });
  // The list must project both current admissions and preserved annual reviews.
  it('9040c2eb: measures one projection per review with a 50-company annual-review fixture',async()=>{
    const companyIds=[b.companyId],targets:{companyId:string;businessUnitId:string}[]=[];
    for(let i=1;i<50;i++){
      const [company]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:`Overview company ${i}`}).returning();companyIds.push(company.id);
      const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:company.id,code:`OVERVIEW-${i}`,label:`Fictional unit ${i}`,name:`Fictional unit ${i}`}).returning();
      targets.push({companyId:company.id,businessUnitId:bu.id});
    }
    await setupCompanyStructureFixture(admin, targets, today);
    for (const target of targets) {
      await establishRewardMembership(admin, { ...target, tenantId: b.tenantId, year, hiredOn: today });
    }
    await owner.withTenant(admin, async tx => {
      const [cycle] = await tx.insert(schema.rewardCycle).values({
        tenantId: b.tenantId, createdBy: admin.userId!, year, name: 'Fictional historical review cycle',
      }).returning();
      const reviews = await tx.insert(schema.rewardUnit).values(targets.map(target => ({
        ...target, tenantId: b.tenantId, createdBy: admin.userId!, cycleId: cycle.id,
        snapshotDate: today, policy: defaultPolicy(year),
      }))).returning({ id: schema.rewardUnit.id });
      await tx.insert(schema.rewardMember).values(reviews.map(review => ({
        tenantId: b.tenantId, unitId: review.id, userId: admin.userId!, role: 'gr' as const,
      })));
    });
    const started=performance.now(),overview=await listRewardReviewStatus(admin,companyIds),elapsed=performance.now()-started;
    expect(overview.rows).toHaveLength(50);expect(new Set(overview.rows.map(row=>row.id)).size).toBe(50);
    console.info(`Rewards review list 50-review fixture: ${elapsed.toFixed(1)} ms`);
  },120_000);
  it('b4729de7: gives scope-safe empty reasons without another company or cycle name',async()=>{
    expect((await listRewardReviewStatus(admin,[])).emptyReason).toBe('noScope');
    const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional empty company'}).returning();
    const empty=await listRewardReviewStatus(admin,[other.id]);expect(empty.rows).toEqual([]);expect(empty.emptyReason).toBe('noCycle');
    const outside=await listRewardReviewStatus(actors.ec!,[other.id]);expect(outside.rows).toEqual([]);expect(outside.emptyReason).toBe('otherScope');expect(JSON.stringify(outside)).not.toContain('Fictional Annual');
    const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional unassigned reviewer',primaryEmail:'unassigned-list@rewards-config.test'}).returning();
    const userId=await createAppUser(b.tenantId,p.id,'employee');
    const none=await listRewardReviewStatus({...admin,userId,personId:p.id,roles:['employee'],grants:undefined},[b.companyId]);
    expect(none.rows).toEqual([]);expect(none.emptyReason).toBe('noRole');expect(JSON.stringify(none)).not.toContain('Fictional Annual');
  });

});
