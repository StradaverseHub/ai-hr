/**
 * 7ee0135e revision 3, stage 1 — THE TABLE ITSELF: who may read a row, who may write one, and that nobody may delete one.
 *
 * The services check the administrator's right to maintain the employee; this is the row security and the grants behind them
 * (migration 10700), asked with raw statements as the application's own database role. The three server actions are here too,
 * posted by people the page would never have offered them to.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const edge = vi.hoisted(() => ({ session: null as unknown, asked: 0 }));
vi.mock('../lib/authz', () => ({ requireAdmin: async () => { edge.asked += 1; return edge.session; } }));
vi.mock('next/navigation', () => ({ unstable_rethrow: () => undefined, redirect: () => { throw new Error('NEXT_REDIRECT'); } }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return { getTranslations: async (namespace?: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never }), getLocale: async () => 'en' };
});
vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => (at ? real.todayInKualaLumpur(at) : '2026-12-01') };
});

import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import '../core/movement';
import { readLeaveBenefitDateHistoryAction, previewLeaveBenefitDateAction, saveLeaveBenefitDateAction } from '../app/admin/personnel/[employmentId]/leave-benefit-date-actions';
import { previewAccessConfiguration, saveAccessConfiguration } from '../core/access-configuration';
import { accessConfigurationStore } from '../core/access-configuration-store';
import { leaveBalancesTx } from '../core/read';
import { workforceEmploymentAccess } from '../core/workforce-access';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { BENEFIT_ON, REASON, aina, dateRows, dates, events, hire, ledger, promote, seedWorld, tick, type World } from './helpers/leave-benefit-date-fixture';

let w: World;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); w = await seedWorld(); edge.session = w.ctx; edge.asked = 0; });
afterAll(closeAll);

const personOf = async (id: string) => (await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, id)))[0].personId;
const sessionOf = async (personId: string, role: 'employee' | 'manager' | 'hr_admin', companyId: string | null = null): Promise<SessionContext> =>
  ({ ...w.ctx, userId: await createAppUser(w.b.tenantId, personId, role), personId, roles: [role], grants: [{ role, companyId }] });
const readable = (as: SessionContext, employmentId: string) =>
  withTenant(as, async (tx) => (await tx.execute<{ on: string }>(sql`select benefit_on::text as on from employment_leave_benefit_date where employment_id = ${employmentId}::uuid`)).length);
const message = async (work: Promise<unknown>) => {
  const error = await work.then(() => null, (caught: unknown) => caught as Error & { cause?: Error });
  return error === null ? null : `${error.message} ${error.cause?.message ?? ''}`;
};
const insertAs = (as: SessionContext, employmentId: string, more: { tenantId?: string } = {}) =>
  withTenant(as, (tx) => tx.execute(sql`insert into employment_leave_benefit_date (tenant_id, employment_id, grade_id, kept_grade_id, grade_started_on, benefit_on, set_by)
    values (${more.tenantId ?? w.b.tenantId}::uuid, ${employmentId}::uuid, ${w.jg2}::uuid, ${w.jg1}::uuid, '2026-07-01', '2026-10-01', ${as.userId ?? null})`));

describe('row security of employment_leave_benefit_date', () => {
  it('read: the employee, their manager and an administrator of the company; nobody else', async () => {
    const managerId = await hire(w, 'MANAGER');
    const id = await aina(w);
    await owner.db.insert(schema.reportingLine).values({ tenantId: w.b.tenantId, subordinateEmploymentId: id, managerEmploymentId: managerId, lineType: 'administrative', validFrom: '2025-01-01' });
    const colleague = await hire(w, 'COLLEAGUE');
    await tick(w, id);
    const beta = await hire(w, 'BETA-ADMIN', { companyId: w.company2 });
    expect(await readable(w.ctx, id)).toBe(1);
    expect(await readable(await sessionOf(await personOf(id), 'employee'), id)).toBe(1);
    expect(await readable(await sessionOf(await personOf(managerId), 'manager'), id)).toBe(1);
    expect(await readable(await sessionOf(await personOf(colleague), 'employee'), id)).toBe(0);
    expect(await readable(await sessionOf(await personOf(beta), 'hr_admin', w.company2), id)).toBe(0);
    expect(await readable(adminCtx(await seedBase()), id)).toBe(0);
  });

  it('write: an administrator of the employee\'s company only, and only what the product writes', async () => {
    const id = await aina(w);
    const own = await sessionOf(await personOf(id), 'employee');
    const manager = await sessionOf(await personOf(await hire(w, 'MANAGER')), 'manager');
    const beta = await sessionOf(await personOf(await hire(w, 'BETA-ADMIN', { companyId: w.company2 })), 'hr_admin', w.company2);
    const other = adminCtx(await seedBase());
    for (const [who, as] of Object.entries({ own, manager, beta, other })) expect(await message(insertAs(as, id)), who).toMatch(/row-level security/);
    // Under the other tenant's own id the employee is not one of its people either.
    expect(await message(insertAs(other, id, { tenantId: other.tenantId }))).toMatch(/row-level security/);
    expect(await dateRows(id)).toEqual([]);

    await tick(w, id);
    const [row] = await dateRows(id);
    const end = (as: SessionContext) => withTenant(as, async (tx) => (await tx.execute(sql`update employment_leave_benefit_date set ended_at = now(), ended_kind = 'unticked' where id = ${row.id}::uuid returning id`)).length);
    for (const as of [own, manager, beta, other]) expect(await end(as)).toBe(0);
    expect(await dateRows(id)).toEqual([row]);

    // Nothing but the three ended columns can be changed, a second live row is refused, and there is no DELETE at all.
    const asAdmin = (statement: ReturnType<typeof sql>) => message(withTenant(w.ctx, (tx) => tx.execute(statement)));
    expect(await asAdmin(sql`update employment_leave_benefit_date set benefit_on = '2026-11-01' where id = ${row.id}::uuid`)).toMatch(/permission denied/);
    expect(await asAdmin(sql`delete from employment_leave_benefit_date where id = ${row.id}::uuid`)).toMatch(/permission denied/);
    expect(await message(insertAs(w.ctx, id))).toMatch(/duplicate key|unique/);
    expect(await end({ ...w.ctx, grants: [{ role: 'hr_admin', companyId: w.b.companyId }] })).toBe(1);
    // An ended row cannot be opened again.
    expect(await withTenant(w.ctx, async (tx) => (await tx.execute(sql`update employment_leave_benefit_date set ended_at = null, ended_kind = null where id = ${row.id}::uuid returning id`)).length)
      .catch(() => 0)).toBe(0);
    expect((await dateRows(id))[0].endedAt).not.toBeNull();
  });

  // 52307561: a date before the grade started is allowed now (migration 10810).
  it('the shape of a row is checked: no kept grade without a current one, and ended with a reason or not at all', async () => {
    const id = await aina(w);
    const bad = (benefitOn: string, endedAt: string | null, kind: string | null, gradeId: string | null = w.jg2) => message(owner.db.insert(schema.employmentLeaveBenefitDate).values({
      tenantId: w.b.tenantId, employmentId: id, gradeId, keptGradeId: w.jg1, gradeStartedOn: '2026-07-01', benefitOn, endedAt: endedAt ? new Date(endedAt) : null, endedKind: kind as never,
    }));
    expect(await bad('2026-10-01', null, null, null)).toMatch(/check constraint/);
    expect(await bad('2026-10-01', '2026-11-01T00:00:00Z', null)).toMatch(/check constraint/);
    expect(await bad('2026-10-01', null, 'unticked')).toMatch(/check constraint/);
    expect(await bad('2026-10-01', '2026-11-01T00:00:00Z', 'something')).toMatch(/check constraint/);
    expect(await dateRows(id)).toEqual([]);
  });

  it('an employee sees their own balance after the change, worked out from the same row', async () => {
    const id = await aina(w);
    await tick(w, id);
    const own = await sessionOf(await personOf(id), 'employee');
    const rows = await withTenant(own, (tx) => leaveBalancesTx(tx, own, id, 'en'));
    const admin = await withTenant(w.ctx, (tx) => leaveBalancesTx(tx, w.ctx, id, 'en'));
    const annual = (list: typeof rows) => Number((list.find((row) => row.leaveTypeId === w.b.annualLeaveTypeId) as { balance: number | string }).balance);
    expect([annual(rows), annual(admin)]).toEqual([9, 9]);
  });
});

describe('the server actions, whatever is posted', () => {
  const input = (employmentId: string, fingerprint: string) => ({ employmentId, ticked: true, benefitOn: BENEFIT_ON, reason: REASON, fingerprint, confirmBelowZero: false });
  const refusal = { status: 'refused', message: 'Employee record or permission is unavailable.' };
  const everything = async (id: string) => ({ rows: await dateRows(id), ledger: await ledger(id), events: await events(id) });

  it('a forged post by somebody who may not maintain this employee is refused and writes nothing', async () => {
    const id = await aina(w);
    const shown = await previewLeaveBenefitDateAction({ employmentId: id, benefitOn: BENEFIT_ON });
    if (shown.status !== 'ok') throw new Error(shown.message);
    const fingerprint = shown.preview.set!.fingerprint;
    const people: Record<string, SessionContext> = {
      employee: await sessionOf(await personOf(id), 'employee'),
      manager: await sessionOf(await personOf(await hire(w, 'MANAGER')), 'manager'),
      'an administrator of another company': await sessionOf(await personOf(await hire(w, 'BETA-ADMIN', { companyId: w.company2 })), 'hr_admin', w.company2),
      'another tenant': adminCtx(await seedBase()),
    };
    const before = await everything(id);
    for (const [who, session] of Object.entries(people)) {
      edge.session = session;
      expect(await previewLeaveBenefitDateAction({ employmentId: id, benefitOn: BENEFIT_ON }), who).toEqual(refusal);
      expect(await saveLeaveBenefitDateAction(input(id, fingerprint)), who).toEqual(refusal);
      expect(await saveLeaveBenefitDateAction({ ...input(id, fingerprint), ticked: false }), who).toEqual(refusal);
      expect(await readLeaveBenefitDateHistoryAction(id), who).toEqual(refusal);
    }
    expect(await everything(id)).toEqual(before);
    // Each call asked who is signed in first.
    expect(edge.asked).toBe(1 + 4 * Object.keys(people).length);
    edge.session = w.ctx;
    expect(await saveLeaveBenefitDateAction(input(id, fingerprint))).toEqual({ status: 'saved', message: 'Saved. Leave follows the benefit effective date 01-Oct-2026.' });
  });

  it('an administrator who may view the employee but not maintain them: no comparison and no save; the history can be read', async () => {
    const id = await aina(w);
    await tick(w, id);
    const viewOnly = await sessionOf(await personOf(await hire(w, 'VIEWER')), 'hr_admin');
    const groupAdmin: SessionContext = { ...w.ctx, grants: [{ role: 'hr_admin', companyId: null }] };
    // Installation-wide catalogue row that survives resetDb: put back whatever happens.
    const [capability] = await owner.db.execute<{ supported: boolean; bindings: unknown }>(sql`select supported, bindings from access_capability where id = 'workforce.maintain'`);
    try {
      await owner.db.execute(sql`update access_capability set supported = true, bindings = '[{"owner":"draft-workforce-consumer-fixture","operation":"maintain"}]'::jsonb where id = 'workforce.maintain'`);
      const current = await withTenant(groupAdmin, (tx) => accessConfigurationStore.loadCurrent(tx, groupAdmin));
      const edit = { expectedRevision: current.snapshot.revision, command: { kind: 'setOverride' as const, userId: viewOnly.userId!, capabilityId: 'workforce.maintain', companyId: w.b.companyId, effect: 'deny' as const } };
      const preview = await previewAccessConfiguration(groupAdmin, edit, accessConfigurationStore);
      await saveAccessConfiguration(groupAdmin, { ...edit, previewFingerprint: preview.fingerprint }, accessConfigurationStore);
      expect([await workforceEmploymentAccess(viewOnly, id, 'view'), await workforceEmploymentAccess(viewOnly, id, 'maintain')]).toEqual([true, false]);
      const before = await everything(id);
      edge.session = viewOnly;
      expect(await previewLeaveBenefitDateAction({ employmentId: id })).toEqual(refusal);
      expect(await saveLeaveBenefitDateAction(input(id, 'none'))).toEqual(refusal);
      expect(await saveLeaveBenefitDateAction({ ...input(id, 'none'), ticked: false })).toEqual(refusal);
      expect(await readLeaveBenefitDateHistoryAction(id)).toMatchObject({ status: 'ok', dates: [{ benefitOn: BENEFIT_ON, reason: REASON, endedAt: null }] });
      expect(await everything(id)).toEqual(before);
    } finally {
      await owner.db.execute(sql`update access_capability set supported = ${capability.supported}, bindings = ${JSON.stringify(capability.bindings)}::jsonb where id = 'workforce.maintain'`);
    }
  });

  it('a refusal in the service\'s words, with the figures as they are now; and an unticked save', async () => {
    const id = await aina(w);
    expect(await saveLeaveBenefitDateAction({ ...input(id, 'old'), benefitOn: '2026-06-30' })).toMatchObject({ status: 'refused', message: 'The date cannot be before the current Job Grade started (01-Jul-2026).' });
    const answer = await saveLeaveBenefitDateAction(input(id, 'old'));
    expect(answer).toMatchObject({ status: 'refused', message: 'Nothing was saved: the figures changed while this page was open. The new figures are shown. Check them, then save again.', preview: { benefitOn: BENEFIT_ON } });
    if (answer.status !== 'refused') throw new Error('not refused');
    // Things a form cannot send: a text for the tick, no reason, an employee that is not one.
    expect(await saveLeaveBenefitDateAction({ ...input(id, answer.preview!.set!.fingerprint), reason: 7 as never })).toMatchObject({ status: 'refused', message: 'Enter a reason.' });
    expect(await saveLeaveBenefitDateAction({ ...input(id, 'x'), ticked: 'true' as never })).toMatchObject({ status: 'refused', message: 'Nothing has changed, so there is nothing to save.' });
    expect(await previewLeaveBenefitDateAction({ employmentId: randomUUID() })).toEqual(refusal);
    expect(await dates(id)).toEqual([]);
    expect(await saveLeaveBenefitDateAction(input(id, answer.preview!.set!.fingerprint))).toMatchObject({ status: 'saved' });
    const open = await previewLeaveBenefitDateAction({ employmentId: id });
    if (open.status !== 'ok') throw new Error(open.message);
    expect(await saveLeaveBenefitDateAction({ ...input(id, open.preview.clear!.fingerprint), ticked: false })).toEqual({ status: 'saved', message: 'Saved. Leave no longer follows a benefit effective date.' });
    expect(await dates(id)).toEqual([[BENEFIT_ON, 'unticked']]);
  });

  it('View history shows the grade periods the old table showed, and every date', async () => {
    const id = await aina(w);
    await tick(w, id);
    await promote(w, id, { on: '2026-11-15', gradeId: w.jg1, kind: 'demotion' });
    const answer = await readLeaveBenefitDateHistoryAction(id);
    if (answer.status !== 'ok') throw new Error(answer.message);
    expect(answer.periods.map((row) => [row.startDate, row.endDate, row.gradeName, row.tables?.map((entry) => entry.tableName) ?? null])).toEqual([
      ['2026-11-15', null, 'JG1', ['Fictional JG1 Standard']],
      ['2026-07-01', '2026-11-14', 'JG2', ['Fictional JG2 Standard']],
      ['2025-01-01', '2026-06-30', 'JG1', ['Fictional JG1 Standard']],
    ]);
    expect(answer.dates).toMatchObject([{ benefitOn: BENEFIT_ON, gradeName: 'JG2', keptGradeName: 'JG1', endedKind: 'grade_changed', carriedOn: false }]);
  });
});
