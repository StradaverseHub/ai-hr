/**
 * The line manager's Grade H appraisal and its own dates, on a real database: each state, what each write answers in it,
 * late passes, reopening, and a cycle set up before the part had dates.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { onehrFormText, onehrGradehPerson } from '../db/onehr-gradeh-schema';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import * as perf from '../packs/performance/service';
import { assertWindow, defaultPolicy, type Policy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { assessmentDefaultPolicyTx } from '../packs/performance/onehr/catalogue-default-service';
import { partDateList, previewPartDates, savePartDates } from '../packs/performance/onehr/cycle-window-service';
import { addDays } from '../packs/performance/onehr/email-days';
import { GRADEH_FORM, GRADEH_FORM_KEYS, GRADEH_FORM_VERSION } from '../packs/performance/onehr/form-text-model';
import { ackGradehInPerson, gradehDraft, gradehTeam, saveGradehDraft, submitGradehAppraisal } from '../packs/performance/onehr/gradeh-appraisal-service';
import { gradehHodReview } from '../packs/performance/onehr/gradeh-hod-service';
import { GRADEH_ATTRIBUTES, GRADEH_STATEMENTS } from '../packs/performance/onehr/gradeh-model';
import { findPeople } from '../packs/performance/onehr/people-find-service';
import { competencyTeam } from '../packs/performance/onehr/competency-team-service';
import { exportF360 } from '../packs/performance/onehr/f360-export-service';
import { loadAccess } from '../packs/performance/onehr/access-store';
import { AREAS_OFF } from '../packs/performance/onehr/access-admin-items';
import { listPersonConversations } from '../packs/performance/onehr/person-conversations';
import { getAssessmentPersonalRecord } from '../packs/performance/onehr/personal-record-service';
import { teamChatStart } from '../packs/performance/onehr/team-chat-service';
import { gradehReopenForm, reopenGradeh } from '../packs/performance/onehr/gradeh-reopen-service';
import { endLatePass, giveLatePass } from '../packs/performance/onehr/late-pass-service';
import { getOnehrReview, updateOnehrWindows } from '../packs/performance/onehr/service';
import { giveOnehrRole } from './onehr-admin-role-fixture';
import { closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';

const today = todayInKualaLumpur();
const year = Number(today.slice(0, 4));
const CLOSED = 'This step is closed.', NOT_OPEN = 'This step has not opened yet.';
type Part = { opensAt: string | null; closesAt: string | null };
const part = (from: number | null, to: number | null): Part => ({
  opensAt: from === null ? null : `${addDays(today, from)}T00:00:00+08:00`, closesAt: to === null ? null : `${addDays(today, to)}T23:59:59+08:00`,
});
const OPEN = part(-5, 3), SHUT = part(-9, -2), LATER = part(2, 9);

type Person = { employmentId: string; personId: string; userId: string; ctx: SessionContext };
let b: Base, a: SessionContext, starter: SessionContext, cycleId: string;
let manager: Person, other: Person, staff: Person[];

const hire = async (name: string, role: 'employee' | 'manager' = 'employee'): Promise<Person> => {
  const e = await hireEmployee(a, { person: { fullName: name, primaryEmail: `${randomUUID()}@onehr.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
  const userId = await createAppUser(b.tenantId, e.personId, role);
  return { employmentId: e.employmentId, personId: e.personId, userId, ctx: { ...a, userId, personId: e.personId, roles: [role], grants: [{ role, companyId: null }] } };
};
const asStarter = (change: SQL) => owner.db.transaction(async (tx) => {
  await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true), set_config('app.user_id',${starter.userId},true)`);
  await tx.execute(change);
});
/** The dates as the cycle holds them; undefined leaves the part out altogether. */
const dates = (value?: Part, cell = 'gradeh_lm') => owner.db.execute(value
  ? sql`update performance_onehr_cycle set policy = jsonb_set(policy, array['windows',${cell}], ${JSON.stringify(value)}::jsonb) where cycle_id = ${cycleId}`
  : sql`update performance_onehr_cycle set policy = policy #- array['windows',${cell}] where cycle_id = ${cycleId}`);
const held = async () => {
  const [row] = await owner.db.execute<{ policy: Policy; revision: number }>(sql`select policy, revision from performance_onehr_cycle where cycle_id = ${cycleId}`);
  return row!;
};
const list = (p: Person, appraiser: Person | null, hod: Person | null = null) => owner.db.insert(onehrGradehPerson).values({
  tenantId: b.tenantId, cycleId, employmentId: p.employmentId, route: 'B', appraiserEmploymentId: appraiser?.employmentId ?? null,
  hodEmploymentId: hod?.employmentId ?? null, addedBy: starter.userId!, addedReason: 'Example' });

beforeEach(async () => {
  vi.stubEnv('ONEHR_GRADEH', '1');
  await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active'); a = await entitledCtx(b);
  starter = { ...await entitledCtx(b, ['super_admin']), userId: await createAppUser(b.tenantId, null, 'super_admin'), roles: ['super_admin'], grants: [{ role: 'super_admin', companyId: null }] };
  manager = await hire('Pretend Manager', 'manager'); other = await hire('Sample Manager', 'manager');
  staff = [await hire('Example Subject'), await hire('Sample Colleague'), await hire('Invented Person')];
  const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
  await owner.db.update(schema.employment).set({ gradeId: grade!.id }).where(eq(schema.employment.tenantId, b.tenantId));
  ({ cycleId } = await perf.createCycle(starter, { name: 'Example annual assessment', companyId: b.companyId, periodStart: `${year - 1}-01-01`, periodEnd: `${year + 1}-12-31` }));
  const policy = { ...defaultPolicy(framework), opensByDate: true };
  policy.profiles = [{ id: randomUUID(), companyId: b.companyId, grade: '12', name: 'Engineering', competencies: [{ id: 'skill-1', principle: 'Technical', text: 'Current skill', future: false }] }];
  await perf.configureOnehrCycle(starter, cycleId, null, policy); await perf.openCycle(starter, { cycleId });
  await owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{modules,gradeh}', 'true') where cycle_id = ${cycleId}`);
  // Two of the three are this manager's; the third is the other's.
  for (const [p, lead] of [[staff[0]!, manager], [staff[1]!, manager], [staff[2]!, other]] as const) await asStarter(sql`insert into reporting_line(tenant_id,subordinate_employment_id,manager_employment_id,line_type,valid_from)
    values (${b.tenantId},${p.employmentId},${lead.employmentId},'administrative',${`${year - 1}-01-01`})`);
  await list(staff[0]!, manager); await list(staff[1]!, manager); await list(staff[2]!, other);
  await owner.db.insert(onehrFormText).values(GRADEH_FORM_KEYS.map((key) => ({
    tenantId: b.tenantId, form: GRADEH_FORM, version: GRADEH_FORM_VERSION, language: 'en', key, value: 'Example', updatedBy: starter.userId! })));
});
afterEach(() => { vi.unstubAllEnvs(); });
afterAll(closeAll);

const version = async (p: Person) => {
  const [row] = await owner.db.execute<{ version: number }>(sql`select version from onehr_gradeh_record where cycle_id = ${cycleId} and employment_id = ${p.employmentId}`);
  return row?.version ?? 0;
};
type Step = Parameters<typeof saveGradehDraft>[1]['step'];
const STEPS: Step[] = [
  { name: 'attributes', ratings: Object.fromEntries(GRADEH_ATTRIBUTES.map((k) => [k, 3])) },
  { name: 'statements', answers: Object.fromEntries(GRADEH_STATEMENTS.map(([lp, stmt]) => [`${lp}.${stmt}`, 'yes'])) },
  { name: 'comments', achievements: 'Example', strengths: 'Example', development: 'Example', promo: 'no', conversationHeld: true },
];
const save = async (who: Person, p: Person, step: Step = STEPS[0]!) =>
  saveGradehDraft(who.ctx, { cycleId, employmentId: p.employmentId, version: await version(p), step });
const submit = async (who: Person, p: Person) => submitGradehAppraisal(who.ctx, { cycleId, employmentId: p.employmentId, version: await version(p) });
const appraise = async (who: Person, p: Person) => { for (const step of STEPS) await save(who, p, step); return submit(who, p); };
const shutOf = async (who: Person, p: Person) => (await gradehDraft(who.ctx, p.employmentId)).shut;
/** Every write refuses with these words, and nothing is stored. */
const refused = async (who: Person, p: Person, words: string) => {
  const before = await version(p);
  for (const step of STEPS) await expect(save(who, p, step), step.name).rejects.toThrow(words);
  await expect(submit(who, p), 'submit').rejects.toThrow(words);
  expect(await version(p)).toBe(before);
};
const pass = (holder: Person, subject: Person | null = null) => asStarter(sql`insert into performance_onehr_late_pass
  (tenant_id,cycle_id,part,holder_employment_id,subject_employment_id,until_at,reason,given_by)
  values (${b.tenantId},${cycleId},'gradeh_lm',${holder.employmentId},${subject?.employmentId ?? null},now() + interval '1 day','Example',${starter.userId})`);
const passes = async () => [...await owner.db.execute<{ holder: string; subject: string | null; kind: string | null }>(sql`
  select holder_employment_id as holder, subject_employment_id as subject, close_kind as kind from performance_onehr_late_pass where cycle_id = ${cycleId} order by until_at`)];

describe("the line manager's Grade H part", () => {
  it('before it opens: nothing is saved, and the page still reads', async () => {
    await dates(LATER);
    await refused(manager, staff[0]!, NOT_OPEN);
    expect(await gradehDraft(manager.ctx, staff[0]!.employmentId)).toMatchObject({ shut: NOT_OPEN, opensOn: addDays(today, 2), closesOn: addDays(today, 9) });
  });

  it('while open: each step saves and it submits', async () => {
    await dates(OPEN);
    expect(await shutOf(manager, staff[0]!)).toBeNull();
    expect(await appraise(manager, staff[0]!)).toEqual({ submitted: true });
    expect((await gradehTeam(manager.ctx)).people.map((p) => [p.shut, p.closesOn])).toEqual([[null, addDays(today, 3)], [null, addDays(today, 3)]]);
  });

  it('after it closes: what was written still reads and nothing changes', async () => {
    await dates(OPEN);
    await save(manager, staff[0]!);
    await dates(SHUT);
    await refused(manager, staff[0]!, CLOSED);
    const view = await gradehDraft(manager.ctx, staff[0]!.employmentId);
    expect(view.shut).toBe(CLOSED);
    expect(Object.keys(view.draft.ratings)).toHaveLength(GRADEH_ATTRIBUTES.length);
    expect((await gradehTeam(manager.ctx)).people.map((p) => p.shut)).toEqual([CLOSED, CLOSED]);
  });

  it('closed says so before it says anything about the staff member', async () => {
    await owner.db.update(onehrGradehPerson).set({ route: 'A' }).where(eq(onehrGradehPerson.employmentId, staff[0]!.employmentId));
    await dates(SHUT);
    await refused(manager, staff[0]!, CLOSED);
    await dates(OPEN);
    await refused(manager, staff[0]!, 'Their KPI achievement is not in yet.');
  });

  it('a talk recorded after the appraisal is in does not wait on the dates', async () => {
    await dates(OPEN); await appraise(manager, staff[0]!); await dates(SHUT);
    expect(await ackGradehInPerson(manager.ctx, { cycleId, employmentId: staff[0]!.employmentId, talkedOn: today })).toEqual({ talkedOn: today });
  });

  it('follows the dates as they change while it is open', async () => {
    await dates(OPEN);
    await save(manager, staff[0]!);
    const change = async (opensOn: string | null, closesOn: string | null) =>
      savePartDates(starter, { cycleId, revision: (await held()).revision, cell: 'gradeh_lm', opensOn, closesOn }, 'Example');
    await change(addDays(today, -5), addDays(today, -1));
    await expect(save(manager, staff[0]!)).rejects.toThrow(CLOSED);
    await change(addDays(today, 1), addDays(today, 4));
    await expect(save(manager, staff[0]!)).rejects.toThrow(NOT_OPEN);
    await change(addDays(today, -5), today);
    expect((await save(manager, staff[0]!)).version).toBe(2);
  });
});

describe('a cycle set up before the part had dates', () => {
  it('stays open to everyone appraising, whether or not its other parts open by date', async () => {
    for (const byDate of [true, false]) {
      // Fixed once a cycle is open, so the earlier kind is put in place as it would have been set up.
      await owner.db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{opensByDate}', ${JSON.stringify(byDate)}::jsonb) where cycle_id = ${cycleId}`);
      });
      expect((await held()).policy.windows).not.toHaveProperty('gradeh_lm');
      expect((await gradehTeam(manager.ctx)).people.map((p) => [p.shut, p.opensOn, p.closesOn])).toEqual([[null, null, null], [null, null, null]]);
      expect(await appraise(manager, staff[byDate ? 0 : 1]!)).toEqual({ submitted: true });
    }
  });

  it('is open for this part alone: its neighbours keep their own rule', async () => {
    const { policy } = await held();
    expect(() => assertWindow(policy, 'gradeh_lm')).not.toThrow();
    for (const cell of ['gradeh_kpi', 'gradeh_ack', 'gradeh_hod_pot', 'gradeh_buceo', 'pm_hod'] as const) expect(() => assertWindow(policy, cell), cell).toThrow(NOT_OPEN);
  });

  it('goes by the dates once the cycle names them', async () => {
    await dates(part(null, null));
    await refused(manager, staff[0]!, NOT_OPEN);
  });

  it('a new cycle names the part from the start', async () => {
    const policy = await withTenant(starter, (tx) => assessmentDefaultPolicyTx(tx, b.companyId));
    expect(policy.windows.gradeh_lm).toEqual({ opensAt: null, closesAt: null });
    expect(() => assertWindow({ ...policy, modules: { ...policy.modules, gradeh: true } }, 'gradeh_lm')).toThrow(NOT_OPEN);
  });

  it('a save that leaves the part out keeps its dates', async () => {
    await dates(SHUT);
    const { policy, revision } = await held();
    const { gradeh_lm: _gone, ...rest } = policy.windows;
    await updateOnehrWindows(starter, cycleId, revision, { ...rest, pm_hod: OPEN }, 'Example');
    expect((await held()).policy.windows).toMatchObject({ gradeh_lm: SHUT, pm_hod: OPEN });
    await refused(manager, staff[0]!, CLOSED);
  });

  it('a draft cycle configured again without the part keeps its dates', async () => {
    const { cycleId: draft } = await perf.createCycle(starter, { name: 'Example next assessment', companyId: b.companyId, periodStart: `${year + 2}-01-01`, periodEnd: `${year + 2}-12-31` });
    const policy = defaultPolicy(framework), named = { opensAt: `${year + 2}-02-01T00:00:00+08:00`, closesAt: `${year + 2}-03-01T00:00:00+08:00` };
    await perf.configureOnehrCycle(starter, draft, null, { ...policy, windows: { gradeh_lm: named } });
    const read = async () => (await owner.db.execute<{ policy: Policy; revision: number }>(sql`select policy, revision from performance_onehr_cycle where cycle_id = ${draft}`))[0]!;
    await perf.configureOnehrCycle(starter, draft, (await read()).revision, policy);
    expect((await read()).policy.windows.gradeh_lm).toEqual(named);
  });
});

describe("setting the part's dates", () => {
  const change = async (opensOn: string | null, closesOn: string | null) => ({ cycleId, revision: (await held()).revision, cell: 'gradeh_lm' as const, opensOn, closesOn });

  it('is listed with the other parts, between the KPIs and the acknowledgement', async () => {
    const cells = (await partDateList(starter, cycleId)).parts.map((p) => p.cell);
    expect(cells.slice(cells.indexOf('gradeh_kpi'), cells.indexOf('gradeh_kpi') + 3)).toEqual(['gradeh_kpi', 'gradeh_lm', 'gradeh_ack']);
  });

  it('previews, saves and is audited with what was there before', async () => {
    const plan = await change(addDays(today, -1), addDays(today, 5));
    expect(await previewPartDates(starter, plan)).toMatchObject({ before: { canAct: true, opensOn: null }, after: { canAct: true, opensOn: addDays(today, -1) } });
    await savePartDates(starter, plan, 'Example');
    const [row] = await owner.db.execute<{ text: string }>(sql`select payload::text as text from domain_event where tenant_id = ${b.tenantId} and aggregate_id = ${cycleId} and payload::text like '%gradeh_lm%' order by occurred_at desc limit 1`);
    expect(row!.text).toContain('Example');
  });

  it('has the checks its neighbours have', async () => {
    await expect(savePartDates(starter, await change(null, null), 'Example')).rejects.toThrow('Nothing changed.');
    await expect(savePartDates(starter, await change(addDays(today, 5), addDays(today, 1)), 'Example')).rejects.toThrow('It closes before it opens.');
    await expect(savePartDates(starter, await change(`${year + 3}-01-01`, null), 'Example')).rejects.toThrow('Dates must be inside the cycle');
    await expect(savePartDates(starter, { ...await change(today, null), revision: 999 }, 'Example')).rejects.toThrow();
    await expect(savePartDates(manager.ctx, await change(today, null), 'Example')).rejects.toThrow();
    await expect(savePartDates(a, await change(today, null), 'Example')).rejects.toThrow('Only the super admin sets part dates.');
    expect((await held()).policy.windows).not.toHaveProperty('gradeh_lm');
  });
});

describe('a late pass for the part', () => {
  beforeEach(() => dates(SHUT));

  it("opens one manager's team and nobody else's", async () => {
    expect(await giveLatePass(starter, { cycleId, personId: manager.employmentId, parts: ['gradeh_lm'], until: new Date(Date.now() + 86_400_000), reason: 'Example' })).toMatchObject({ ok: true });
    expect((await gradehTeam(manager.ctx)).people.map((p) => p.shut)).toEqual([null, null]);
    await save(manager, staff[0]!); await save(manager, staff[1]!);
    await refused(other, staff[2]!, CLOSED);
  });

  it('for one person opens that person only, and ends when they are submitted', async () => {
    await pass(manager, staff[0]!);
    expect((await gradehTeam(manager.ctx)).people.map((p) => [p.employmentId === staff[0]!.employmentId, p.shut]).sort()).toEqual([[false, CLOSED], [true, null]]);
    await refused(manager, staff[1]!, CLOSED);
    await appraise(manager, staff[0]!);
    expect((await passes()).map((p) => p.kind)).toEqual(['used']);
  });

  it('for the team ends once everyone is submitted, not before', async () => {
    await pass(manager); await pass(other);
    await appraise(manager, staff[0]!);
    expect((await passes()).map((p) => p.kind)).toEqual([null, null]);
    await appraise(manager, staff[1]!);
    const left = await passes();
    expect(left.find((p) => p.holder === manager.employmentId)!.kind).toBe('used');
    expect(left.find((p) => p.holder === other.employmentId)!.kind).toBeNull();
  });

  const gone: [string, (p: Person) => Promise<unknown>][] = [
    ['has left', (p) => owner.db.update(schema.employment).set({ terminatedOn: addDays(today, -1) }).where(eq(schema.employment.id, p.employmentId))],
    ['has an import not released yet', (p) => owner.db.transaction(async (tx) => { await tx.execute(sql`set local session_replication_role = replica`); await tx.execute(sql`update employment set import_pending_attempt_id = ${randomUUID()}::uuid where id = ${p.employmentId}`); })],
  ];
  it.each(gone)('for the team does not wait for someone who %s', async (_why, change) => {
    await pass(manager);
    await change(staff[1]!);
    await appraise(manager, staff[0]!);
    expect((await passes()).map((p) => p.kind)).toEqual(['used']);
  });

  it('ended early, it is closed again', async () => {
    const given = await giveLatePass(starter, { cycleId, personId: manager.employmentId, parts: ['gradeh_lm'], until: new Date(Date.now() + 86_400_000), reason: 'Example' });
    if (!given.ok) throw new Error(given.refusal);
    await save(manager, staff[0]!);
    expect(await endLatePass(starter, given.ids[0]!)).toMatchObject({ ok: true });
    await refused(manager, staff[0]!, CLOSED);
  });

  it('does not open a part that has not opened', async () => {
    await pass(manager); await dates(LATER);
    await refused(manager, staff[0]!, NOT_OPEN);
  });

  it('can be marked used by its holder alone', async () => {
    await expect(withTenant(other.ctx, (tx) => tx.execute(sql`select app.onehr_gradeh_lm_pass_used(${cycleId}::uuid, ${manager.employmentId}::uuid)`)))
      .rejects.toMatchObject({ cause: { message: 'This is not your step.' } });
  });
});

describe('an appraisal sent back', () => {
  const box = async (p: Person) => (await gradehReopenForm(starter, p.employmentId))!.boxes.find((x) => x.kind === 'lm')!;
  const reopen = async (p: Person, until: string) => reopenGradeh(starter, { cycleId, employmentId: p.employmentId, kind: 'lm', target: p.employmentId, part: null, fresh: false,
    reason: 'Example', until, seen: (await box(p)).seen });
  beforeEach(async () => { await dates(OPEN); await appraise(manager, staff[0]!); });

  it('while the part is open asks for no date and gives no pass', async () => {
    expect((await box(staff[0]!)).late).toEqual([]);
    await reopen(staff[0]!, '');
    expect(await passes()).toEqual([]);
    await save(manager, staff[0]!);
  });

  it('once it has closed needs an end date, and opens it for the appraiser until then', async () => {
    await dates(SHUT);
    expect((await box(staff[0]!)).late).toMatchObject([{ holder: manager.employmentId, cell: 'gradeh_lm', unitId: null, standing: null, can: true }]);
    await expect(reopen(staff[0]!, '')).rejects.toThrow('Their window has closed');
    await refused(other, staff[2]!, CLOSED);
    await reopen(staff[0]!, addDays(today, 2));
    expect((await passes()).map((p) => [p.holder, p.kind])).toEqual([[manager.employmentId, null]]);
    await save(manager, staff[0]!);
    await refused(other, staff[2]!, CLOSED);
  });

  it('with no appraiser set goes to their line manager', async () => {
    await owner.db.update(onehrGradehPerson).set({ appraiserEmploymentId: null }).where(eq(onehrGradehPerson.employmentId, staff[0]!.employmentId));
    await dates(SHUT);
    expect((await box(staff[0]!)).late).toMatchObject([{ holder: manager.employmentId, cell: 'gradeh_lm' }]);
  });

  it('a cycle with no dates for the part asks for none', async () => {
    await dates();
    expect((await box(staff[0]!)).late).toEqual([]);
  });
});

describe('beside the other leaders and other places', () => {
  it('a manager who is also the head of department has each part by its own dates', async () => {
    await owner.db.update(onehrGradehPerson).set({ hodEmploymentId: manager.employmentId }).where(eq(onehrGradehPerson.employmentId, staff[0]!.employmentId));
    const pot = async () => (await gradehHodReview(manager.ctx)).stages.find((s) => s.key === 'pot')!.over;
    await dates(SHUT); await dates(OPEN, 'gradeh_hod_pot');
    await refused(manager, staff[0]!, CLOSED);
    expect(await pot()).toBeNull();
    await dates(OPEN); await dates(SHUT, 'gradeh_hod_pot');
    await save(manager, staff[0]!);
    expect(await pot()).toBe(CLOSED);
    // A pass for the one is not a pass for the other.
    await dates(SHUT); await pass(manager);
    await save(manager, staff[0]!);
    expect(await pot()).toBe(CLOSED);
  });

  it("another manager's person is not found, whatever the dates", async () => {
    for (const value of [OPEN, SHUT, undefined]) {
      await dates(value);
      await expect(save(manager, staff[2]!)).rejects.toThrow('Not found.');
      await expect(submit(manager, staff[2]!)).rejects.toThrow('Not found.');
      await expect(gradehDraft(manager.ctx, staff[2]!.employmentId)).rejects.toThrow('Not found.');
    }
  });

  it("another business group's manager follows the same dates and sees only their own", async () => {
    const [company] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Example Other Sdn Bhd', countryCode: 'MY', baseCurrency: 'MYR' }).returning();
    await owner.db.update(schema.employment).set({ companyId: company!.id }).where(eq(schema.employment.id, other.employmentId));
    await dates(SHUT);
    await refused(other, staff[2]!, CLOSED);
    await dates(OPEN);
    await save(other, staff[2]!);
    await expect(save(other, staff[0]!)).rejects.toThrow('Not found.');
  });

  it('another tenant neither reads nor changes it', async () => {
    await dates(OPEN);
    const away = await seedBase(); await setModule(away.tenantId, 'performance', 'active');
    const there: SessionContext = { ...await entitledCtx(away, ['super_admin']), userId: await createAppUser(away.tenantId, null, 'super_admin') };
    const before = await held();
    await expect(savePartDates(there, { cycleId, revision: before.revision, cell: 'gradeh_lm', opensOn: today, closesOn: today }, 'Example')).rejects.toThrow();
    await expect(partDateList(there, cycleId)).rejects.toThrow();
    await expect(saveGradehDraft(there, { cycleId, employmentId: staff[0]!.employmentId, version: 0, step: STEPS[0]! })).rejects.toThrow('Not found.');
    expect(await held()).toEqual(before);
  });
});

describe("an administrator's account appraises nobody", () => {
  const assign = (who: Person, role: 'super_admin' | 'hr_admin', companyId: string | null) =>
    owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: who.userId, companyId, role });
  const kinds: [string, (who: Person) => Promise<unknown>][] = [
    ['a super admin', (who) => assign(who, 'super_admin', null)],
    ['an HR admin of one company', (who) => assign(who, 'hr_admin', b.companyId)],
    ['an HR admin', (who) => assign(who, 'hr_admin', null)],
    ['a custom admin role', (who) => giveOnehrRole(b.tenantId, who.userId, ['cycle.view'], [b.companyId])],
    ['a custom admin role with nothing ticked', (who) => giveOnehrRole(b.tenantId, who.userId, [], [])],
  ];
  // One is the line manager of the person, the other is set as their appraiser from outside the line.
  for (const way of ['their own line', 'a person set to them'] as const) it.each(kinds)(`${way}: %s`, async (_kind, give) => {
    const who = way === 'their own line' ? manager : other, subject = staff[0]!;
    await owner.db.update(onehrGradehPerson).set({ appraiserEmploymentId: way === 'their own line' ? null : other.employmentId }).where(eq(onehrGradehPerson.employmentId, subject.employmentId));
    await dates(OPEN);
    for (const step of STEPS) await save(who, subject, step);
    const team = () => gradehTeam(who.ctx).then((t) => t.people.map((p) => p.employmentId));
    const ack = () => ackGradehInPerson(who.ctx, { cycleId, employmentId: subject.employmentId, talkedOn: today });
    expect(await team()).toContain(subject.employmentId);
    await give(who);
    const stopped = async () => {
      await expect(team()).rejects.toThrow('Not found.');
      await expect(gradehDraft(who.ctx, subject.employmentId)).rejects.toThrow('Not found.');
      await refused(who, subject, 'Not found.');
      await expect(ack()).rejects.toThrow('Not found.');
    };
    await stopped();
    // Submitted before the role came: the talk is no longer theirs to record either.
    await asStarter(sql`update onehr_gradeh_record set lm_submitted_at = now() where cycle_id = ${cycleId} and employment_id = ${subject.employmentId}`);
    await expect(ack()).rejects.toThrow('Not found.');
  });
});

describe('an appraiser set from outside the reporting line', () => {
  const setTo = (p: Person, appraiser: Person | null) => owner.db.update(onehrGradehPerson).set({ appraiserEmploymentId: appraiser?.employmentId ?? null })
    .where(eq(onehrGradehPerson.employmentId, p.employmentId));
  const subject = () => staff[0]!;
  const names = async (who: Person) => (await gradehTeam(who.ctx)).people.map((p) => p.name);
  const fromDatabase = async (who: Person, cycle = cycleId) => [...await withTenant(who.ctx, (tx) => tx.execute<{ full_name: string }>(
    sql`select full_name from app.onehr_gradeh_appraisee_names(${cycle}::uuid) order by 1`))].map((r) => r.full_name);
  const ack = (who: Person) => ackGradehInPerson(who.ctx, { cycleId, employmentId: subject().employmentId, talkedOn: today });
  /** Not listed, not opened, and every write refused: the appraisal is not theirs. */
  const notTheirs = async (who: Person) => {
    expect(await gradehTeam(who.ctx).then((t) => t.people.map((p) => p.employmentId), (e: Error) => [e.message])).not.toContain(subject().employmentId);
    expect(await fromDatabase(who)).not.toContain('Example Subject');
    await expect(gradehDraft(who.ctx, subject().employmentId)).rejects.toThrow('Not found.');
    await refused(who, subject(), 'Not found.');
    await expect(ack(who)).rejects.toThrow('Not found.');
  };
  // The appraiser works in another department, with one person of their own there.
  beforeEach(async () => {
    await dates(OPEN); await setTo(subject(), other);
    await owner.db.execute(sql`update assignment set department_id = ${b.deptB} where employment_id in (${other.employmentId}, ${staff[2]!.employmentId})`);
  });

  it('lists, opens, saves, submits and records the talk, with the name and department only', async () => {
    const row = (await gradehTeam(other.ctx)).people.find((p) => p.employmentId === subject().employmentId)!;
    expect(row).toMatchObject({ name: 'Example Subject', department: 'Finance' });
    expect(Object.keys((await gradehDraft(other.ctx, subject().employmentId)).person).sort()).toEqual(['department', 'employmentId', 'name']);
    expect(await names(other)).toEqual(['Example Subject', 'Invented Person']);
    expect(await appraise(other, subject())).toEqual({ submitted: true });
    expect(await ack(other)).toEqual({ talkedOn: today });
  });

  it('works the same for an appraiser in another company', async () => {
    const [company] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Example Other Sdn Bhd', countryCode: 'MY', baseCurrency: 'MYR' }).returning();
    await owner.db.update(schema.employment).set({ companyId: company!.id }).where(eq(schema.employment.id, other.employmentId));
    expect(await names(other)).toContain('Example Subject');
    expect(await appraise(other, subject())).toEqual({ submitted: true });
  });

  it('is theirs and not the line manager\'s while one is set, and the line manager\'s once none is', async () => {
    await notTheirs(manager);
    await setTo(subject(), null);
    await notTheirs(other);
    expect(await names(manager)).toContain('Example Subject');
    await save(manager, subject());
  });

  /** A change made without the checks that guard it. */
  const past = (change: SQL) => owner.db.transaction(async (tx) => { await tx.execute(sql`set local session_replication_role = replica`); await tx.execute(change); });
  const ends: [string, () => Promise<unknown>][] = [
    ['the appraiser is changed', () => setTo(subject(), staff[1]!)],
    ['the appraiser leaves', () => owner.db.update(schema.employment).set({ terminatedOn: addDays(today, -1) }).where(eq(schema.employment.id, other.employmentId))],
    ['the appraiser is blocked from signing in', () => owner.db.execute(sql`update app_user set archived_at = now() where id = ${other.userId}`)],
    ['their Grade H right goes', () => asStarter(sql`insert into onehr_leader_ability(tenant_id,ability,allowed) values (${b.tenantId},'lm.gradeh',false)`)],
    ['they become an admin', () => owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: other.userId, companyId: null, role: 'hr_admin' })],
    ['the person is held out of the part', () => asStarter(sql`insert into onehr_gradeh_held(tenant_id,cycle_id,employment_id,held_by)
      values (${b.tenantId},${cycleId},${subject().employmentId},${starter.userId})`)],
    ['the person is taken off the part', () => past(sql`delete from onehr_gradeh_person where employment_id = ${subject().employmentId}`)],
    ['the person leaves', () => owner.db.update(schema.employment).set({ terminatedOn: addDays(today, -1) }).where(eq(schema.employment.id, subject().employmentId))],
    ['the module goes off', () => setModule(b.tenantId, 'performance', 'disabled')],
  ];
  it.each(ends)('ends when %s, also with the page already open', async (_why, change) => {
    await save(other, subject());
    expect(await fromDatabase(other)).toContain('Example Subject');
    const open = await version(subject());
    await change();
    expect(await fromDatabase(other)).not.toContain('Example Subject');
    // The page either leaves them out or is not there at all.
    expect(await gradehTeam(other.ctx).then((t) => t.people.map((p) => p.name), () => [])).not.toContain('Example Subject');
    // Stopped for not being theirs, before the version or what is still missing is looked at.
    const ended = (work: Promise<unknown>) => expect(work).rejects.toThrow(/^Not found\.$|not enabled/);
    await ended(saveGradehDraft(other.ctx, { cycleId, employmentId: subject().employmentId, version: open, step: STEPS[0]! }));
    await ended(submitGradehAppraisal(other.ctx, { cycleId, employmentId: subject().employmentId, version: open }));
    await ended(ack(other));
    await ended(gradehDraft(other.ctx, subject().employmentId));
  });

  it('ends with the employment it was set to, though another of theirs goes on', async () => {
    await past(sql`update employment set person_id = ${other.personId} where id = ${staff[1]!.employmentId}`);
    expect(await fromDatabase(other)).toContain('Example Subject');
    await owner.db.update(schema.employment).set({ terminatedOn: addDays(today, -1) }).where(eq(schema.employment.id, other.employmentId));
    await notTheirs(other);
  });

  it('never lists them to themself, under another employment of their own either', async () => {
    await expect(setTo(subject(), subject())).rejects.toThrow();
    await past(sql`update employment set person_id = ${other.personId} where id = ${subject().employmentId}`);
    expect(await fromDatabase(other)).toEqual(['Invented Person']);
    await notTheirs(other);
  });

  it('is for the cycle that is open, and for this tenant', async () => {
    expect(await fromDatabase(other, randomUUID())).toEqual([]);
    const away = await seedBase(); await setModule(away.tenantId, 'performance', 'active');
    expect(await fromDatabase({ ...other, ctx: { ...other.ctx, tenantId: away.tenantId } })).toEqual([]);
    await past(sql`update review_cycle set status = 'closed' where id = ${cycleId}`);
    expect(await fromDatabase(other)).toEqual([]);
  });

  it('follows the dates, and a pass opens the one person it names', async () => {
    await dates(LATER); await refused(other, subject(), NOT_OPEN);
    await dates(SHUT); await refused(other, subject(), CLOSED);
    await pass(other, subject());
    expect(await shutOf(other, subject())).toBeNull();
    await refused(other, staff[2]!, CLOSED);
    await save(other, subject());
  });

  /** Every row of every table the signed-in login may read that names one of these ids, by table. */
  const readable = async (who: Person, ids: string[]) => withTenant(who.ctx, async (tx) => {
    const found: Record<string, number> = {};
    const tables = await tx.execute<{ name: string }>(sql`select quote_ident(c.relname) as name from pg_class c where c.relnamespace = 'public'::regnamespace
      and c.relkind in ('r','p') and has_table_privilege(c.oid, 'SELECT') order by 1`);
    for (const { name } of tables) {
      const [row] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.raw(name)} t where to_jsonb(t)::text ~ ${ids.join('|')}`);
      if (row!.n) found[name] = row!.n;
    }
    return found;
  });

  let reviewId: string;
  const reviewOf = async (p: Person) => {
    const [native] = await owner.db.insert(schema.performanceReview).values({ tenantId: b.tenantId, cycleId, employmentId: p.employmentId, reviewerEmploymentId: manager.employmentId, status: 'self_review' }).returning();
    reviewId = native!.id;
    await owner.db.insert(schema.onehrReview).values({ tenantId: b.tenantId, cycleId, reviewId, employmentId: p.employmentId, companyId: b.companyId, grade: '12',
      competencies: [{ id: 'skill-1', principle: 'Technical', text: 'Current skill', future: false, self: 'yes', manager: null, managerRemark: '' }], competencyStatus: 'submitted' });
  };

  it('adds the Grade H rows of that one person to what the login can read, and no other row', async () => {
    const ids = [subject().employmentId, subject().personId, subject().userId];
    await setTo(subject(), manager); await appraise(manager, subject()); await reviewOf(subject());
    const without = await readable(other, ids);
    await setTo(subject(), other);
    const given = await readable(other, ids);
    expect(Object.keys(given).filter((t) => given[t] !== without[t]).sort()).toEqual(['onehr_gradeh_lp_answer', 'onehr_gradeh_person', 'onehr_gradeh_rating', 'onehr_gradeh_record']);
    for (const t of ['employment', 'person', 'assignment', 'performance_review', 'performance_onehr_review']) expect(given, t).not.toHaveProperty(t);
    // The line manager's login does read them, so the empty answers above are the rule's.
    expect(await readable(manager, ids)).toMatchObject({ employment: expect.any(Number), person: expect.any(Number), performance_onehr_review: expect.any(Number) });
  });

  it('works for a database owner that row security binds', async () => {
    const role = `gradeh_owner_${randomUUID().replaceAll('-', '')}`, client = owner.client;
    const tables = await client<{ name: string; was: string }[]>`select format('%I.%I', n.nspname, c.relname) as name, quote_ident(pg_get_userbyid(c.relowner)) as was
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'app') and c.relkind in ('r','p')
      and c.relowner = (select relowner from pg_class where oid = 'onehr_gradeh_person'::regclass)`;
    const fns = await client<{ name: string; was: string }[]>`select p.oid::regprocedure::text as name, quote_ident(pg_get_userbyid(p.proowner)) as was
      from pg_proc p where p.pronamespace = 'app'::regnamespace and p.prokind = 'f'
      and p.proowner = (select proowner from pg_proc where oid = 'app.onehr_gradeh_appraisee_names(uuid)'::regprocedure)`;
    const hand = (to: (x: { was: string }) => string) => client.unsafe([...tables.map((t) => `ALTER TABLE ${t.name} OWNER TO ${to(t)}`),
      ...fns.map((f) => `ALTER FUNCTION ${f.name} OWNER TO ${to(f)}`)].join(';'));
    await client.unsafe(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
    try {
      await client.unsafe(`GRANT ai_hr_app TO ${role} WITH INHERIT FALSE; GRANT USAGE, CREATE ON SCHEMA public, app TO ${role}`);
      await hand(() => role);
      const [flags] = await client`select r.rolsuper, r.rolbypassrls, p.prosecdef, (select bool_and(c.relforcerowsecurity) from pg_class c
        where c.oid in ('onehr_gradeh_person'::regclass, 'onehr_gradeh_held'::regclass)) as forced
        from pg_proc p join pg_roles r on r.oid = p.proowner where p.oid = 'app.onehr_gradeh_appraisee_names(uuid)'::regprocedure and r.rolname = ${role}`;
      expect(flags).toEqual({ rolsuper: false, rolbypassrls: false, prosecdef: true, forced: true });
      expect(await names(other)).toEqual(['Example Subject', 'Invented Person']);
      expect(await appraise(other, subject())).toEqual({ submitted: true });
      await notTheirs(manager);
      await asStarter(sql`insert into onehr_gradeh_held(tenant_id,cycle_id,employment_id,held_by) values (${b.tenantId},${cycleId},${staff[2]!.employmentId},${starter.userId})`);
      expect(await fromDatabase(other)).toEqual(['Example Subject']);
    } finally {
      await hand((x) => x.was);
      await client.unsafe(`DROP OWNED BY ${role}`); await client.unsafe(`DROP ROLE ${role}`);
    }
  });

  it("a head of department from another company sees their Grade H person by name on that part's page", async () => {
    const [company] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Example Other Sdn Bhd', countryCode: 'MY', baseCurrency: 'MYR' }).returning();
    await owner.db.update(schema.employment).set({ companyId: company!.id }).where(eq(schema.employment.id, other.employmentId));
    await dates(OPEN, 'gradeh_hod_pot');
    await owner.db.update(onehrGradehPerson).set({ hodEmploymentId: other.employmentId }).where(eq(onehrGradehPerson.employmentId, staff[1]!.employmentId));
    expect(JSON.stringify(await gradehHodReview(other.ctx))).toContain('Sample Colleague');
  });

  it("opens nothing else of that person: no record, review, search, team page, chat or download", async () => {
    await setTo(subject(), manager); await reviewOf(subject());
    await setTo(subject(), other);
    const link = (who: Person) => withTenant(who.ctx, async (tx) => (await loadAccess(tx, who.ctx, AREAS_OFF)).link.person(subject().employmentId));
    const words = (f: Promise<unknown>) => f.then((v) => JSON.stringify(v) ?? 'undefined', (e: Error) => e.message);
    // Each place, with somebody who does get an answer there.
    const places: [string, Person, (who: Person) => Promise<unknown>, string][] = [
      ['their record', manager, link, 'Example Subject'],
      ['their review', manager, (w) => getOnehrReview(w.ctx, reviewId), 'Example Subject'],
      ['their own results page', subject(), (w) => getAssessmentPersonalRecord(w.ctx, reviewId), 'Example annual assessment'],
      ['the competency page', manager, (w) => competencyTeam(w.ctx, cycleId), 'Example Subject'],
      ['the team chat', manager, (w) => teamChatStart(w.ctx), 'say'],
      ['people search', { ...manager, ctx: starter }, (w) => findPeople(w.ctx, { q: 'Example' } as never), 'Example Subject'],
      ['their chats', { ...manager, ctx: starter }, (w) => listPersonConversations(w.ctx, subject().employmentId), '[]'],
      ['the 360 download', { ...manager, ctx: starter }, (w) => exportF360(w.ctx, cycleId, 'results'), 'Example annual assessment'],
    ];
    for (const [place, reader, read, seen] of places) {
      expect.soft(await words(read(reader)), place).toContain(seen);
      expect.soft(await words(read(other)), place).not.toContain(seen);
    }
    expect((await gradehDraft(other.ctx, subject().employmentId)).person.name).toBe('Example Subject');
  });
});
