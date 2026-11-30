/**
 * Board 2f9404ea — a termination refused by a later reporting line names the exact record(s).
 *
 * Regression of production 100805 (fictional data here): the employee's own Movement shows Hired and a Changed
 * Direct Superior on the same Effective Date, then a hire correction. A later joiner's Direct Superior is this
 * employee from their hire date, so a termination dated before that hire is refused — and the refusal must say it is
 * that joiner's hire line, with its Effective Date, rather than "a reporting line for this employee". Nothing is
 * written by the refusal; once the joiner's Direct Superior is corrected the same termination saves.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asc, eq, inArray, or } from 'drizzle-orm';
import { createTranslator, type AbstractIntlMessages } from 'next-intl';
import { createMovementEvent, movementHistory } from '../core/movement';
import { correctHireDetails } from '../core/hire-correction';
import { hireEmployee, ReportingLineAfterTerminationError } from '../core/org';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { reportingLineBlockedLink, reportingLineBlockedMessage } from '../lib/reporting-line-blocked-message';
import en from '../messages/en.json';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let base: Base;
let admin: SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { await resetDb(); base = await seedBase(); admin = adminCtx(base); });

const t = createTranslator({ locale: 'en', messages: en as unknown as AbstractIntlMessages, namespace: 'people.detail' } as Parameters<typeof createTranslator>[0]) as unknown as (key: string, values?: Record<string, string>) => string;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dmy = (iso: string) => { const [y, m, d] = iso.split('-'); return `${d}-${MONTHS[Number(m) - 1]}-${y}`; };

async function hire(code: string, name: string, hiredOn: string, over: { managerEmploymentId?: string; companyId?: string; departmentId?: string } = {}) {
  return (await hireEmployee(admin, {
    person: { fullName: name, primaryEmail: `${code.toLowerCase()}-${randomUUID()}@fixture.test` },
    employeeCode: code,
    companyId: over.companyId ?? base.companyId,
    ...(over.companyId ? { departmentId: over.departmentId } : { departmentId: base.deptA, positionId: base.positionId }),
    employmentType: 'full_time',
    hiredOn,
    ...(over.managerEmploymentId ? { reportingManagerEmploymentId: over.managerEmploymentId } : {}),
  })).employmentId;
}
const terminate = (ctx: SessionContext, employmentId: string, date: string) => createMovementEvent(ctx, {
  employmentId, kind: 'termination', effectiveDate: date, endDate: date, terminationReasonCode: 'redundancy',
});
const refusal = async (p: Promise<unknown>) => {
  const error = await p.then(() => null, (e: unknown) => e);
  expect(error, 'the termination must be refused').toBeInstanceOf(ReportingLineAfterTerminationError);
  return error as ReportingLineAfterTerminationError;
};
/** Every fact the termination writes: the employment row, its assignments, every line it or its reports hold, and the event ledger. */
const physical = async (ids: string[]) => ({
  employment: await owner.db.select().from(schema.employment).where(inArray(schema.employment.id, ids)).orderBy(asc(schema.employment.id)),
  assignments: await owner.db.select().from(schema.assignment).where(inArray(schema.assignment.employmentId, ids)).orderBy(asc(schema.assignment.id)),
  lines: await owner.db.select().from(schema.reportingLine).where(or(inArray(schema.reportingLine.subordinateEmploymentId, ids), inArray(schema.reportingLine.managerEmploymentId, ids))).orderBy(asc(schema.reportingLine.id)),
  events: await owner.db.select({ id: schema.domainEvent.id }).from(schema.domainEvent).where(inArray(schema.domainEvent.subjectEmploymentId, ids)).orderBy(asc(schema.domainEvent.sequence)),
});

describe('a termination refused by a later reporting line', () => {
  it('names the joiner whose hire line starts later, writes nothing, and saves once that line is corrected', async () => {
    const boss = await hire('FX0001', 'SAMPLE SENIOR MANAGER', '2025-06-01');
    const otherBoss = await hire('FX0002', 'SAMPLE OTHER MANAGER', '2025-06-01');
    const m = await hire('FX0805', 'SAMPLE LEAVER', '2026-01-15');
    // Hired and Changed Direct Superior on the same Effective Date, then a hire correction (corrected later).
    await createMovementEvent(admin, { employmentId: m, kind: 'reportingLineChange', effectiveDate: '2026-01-15', managerEmploymentId: boss, remarks: 'Fixture superior' });
    await correctHireDetails(admin, { employmentId: m, changes: { departmentId: base.deptB }, reason: 'Fixture hire correction.' });
    const s = await hire('FX0901', 'SAMPLE JOINER', '2026-11-16', { managerEmploymentId: m });
    const kinds = (await movementHistory(admin, m)).map((row) => [row.kind, row.effectiveDate]);
    expect(kinds).toEqual(expect.arrayContaining([['hired', '2026-01-15'], ['reportingLineChange', '2026-01-15']]));
    expect(kinds.some(([, date]) => date === '2026-11-16'), 'no event on this employee carries 16-Nov-2026').toBe(false);

    const before = await physical([m, s]);
    expect(before.lines.length).toBeGreaterThanOrEqual(2);
    const error = await refusal(terminate(admin, m, '2026-11-13'));
    expect(error.lineStart).toBe('2026-11-16');
    expect(error.terminationDate).toBe('2026-11-13');
    expect(error.total).toBe(1);
    expect(error.blockers).toHaveLength(1);
    expect(error.blockers[0]).toMatchObject({ role: 'reports', kind: 'hire', effectiveDate: '2026-11-16', otherEmploymentId: s, otherCode: 'FX0901', otherName: 'SAMPLE JOINER', otherVisible: true, movementId: null });
    const [line] = await owner.db.select().from(schema.reportingLine).where(eq(schema.reportingLine.id, error.blockers[0].lineId));
    expect([line.subordinateEmploymentId, line.managerEmploymentId, line.validFrom, line.validTo, line.supersededAt]).toEqual([s, m, '2026-11-16', null, null]);
    // The English sentence (logs, imports) names the record; the screen sentence names it in the viewer's language.
    expect(error.message).toContain('which starts on 16-Nov-2026');
    expect(error.message).toContain('employee FX0901 SAMPLE JOINER starting to report to this employee (set when they were hired), effective 16-Nov-2026');
    expect(reportingLineBlockedMessage(error.blockers, error.terminationDate, t, dmy, error.total))
      .toBe('The termination date 13-Nov-2026 is before 16-Nov-2026, when employee FX0901 SAMPLE JOINER starts reporting to this employee (set when they were hired). Correct that record first, or use a termination date on or after 16-Nov-2026, then record the termination again.');
    expect(reportingLineBlockedLink(error.blockers)).toEqual({ kind: 'employee', id: s });
    // The refusal wrote nothing and created, changed or removed no Movement event.
    expect(await physical([m, s])).toEqual(before);

    // Correct the joiner's hire Direct Superior; the same termination now saves.
    await correctHireDetails(admin, { employmentId: s, changes: { managerEmploymentId: otherBoss }, reason: 'Fixture: wrong Direct Superior keyed at hire.' });
    await terminate(admin, m, '2026-11-13');
    const [left] = await owner.db.select({ terminatedOn: schema.employment.terminatedOn }).from(schema.employment).where(eq(schema.employment.id, m));
    expect(left.terminatedOn).toBe('2026-11-13');
    const own = await owner.db.select().from(schema.reportingLine).where(eq(schema.reportingLine.subordinateEmploymentId, m));
    const live = own.filter((l) => !l.supersededAt);
    expect(live.map((l) => [l.managerEmploymentId, l.validFrom, l.validTo])).toEqual([[boss, '2026-01-15', '2026-11-13']]);
  });

  it('names the employee’s own later Changed Direct Superior and the Movement row that recorded it', async () => {
    const boss = await hire('FX0011', 'SAMPLE FIRST MANAGER', '2025-06-01');
    const next = await hire('FX0012', 'SAMPLE NEXT MANAGER', '2025-06-01');
    const m = await hire('FX0813', 'SAMPLE MOVER', '2026-01-15', { managerEmploymentId: boss });
    await createMovementEvent(admin, { employmentId: m, kind: 'reportingLineChange', effectiveDate: '2026-06-01', managerEmploymentId: next, remarks: 'Fixture change' });
    const row = (await movementHistory(admin, m)).find((r) => r.kind === 'reportingLineChange' && r.effectiveDate === '2026-06-01');
    expect(row?.id).toBeTruthy();
    const before = await physical([m]);
    const error = await refusal(terminate(admin, m, '2026-05-01'));
    expect(error.blockers).toHaveLength(1);
    expect(error.blockers[0]).toMatchObject({ role: 'own', kind: 'directSuperiorChange', effectiveDate: '2026-06-01', movementId: row!.id, otherEmploymentId: next, otherCode: 'FX0012' });
    expect(reportingLineBlockedLink(error.blockers)).toEqual({ kind: 'row', id: row!.id });
    expect(reportingLineBlockedMessage(error.blockers, error.terminationDate, t, dmy, error.total))
      .toContain('01-Jun-2026, when this employee’s own Direct Superior changes (Changed Direct Superior event)');
    expect(await physical([m])).toEqual(before);
  });

  it('lists every blocking record earliest first, and the earliest date drives lineStart', async () => {
    const boss = await hire('FX0021', 'SAMPLE MANAGER A', '2025-06-01');
    const next = await hire('FX0022', 'SAMPLE MANAGER B', '2025-06-01');
    const m = await hire('FX0820', 'SAMPLE TEAM LEAD', '2026-01-15', { managerEmploymentId: boss });
    const late = await hire('FX0920', 'SAMPLE LATE JOINER', '2026-11-20', { managerEmploymentId: m });
    const early = await hire('FX0916', 'SAMPLE EARLY JOINER', '2026-11-16', { managerEmploymentId: m });
    await createMovementEvent(admin, { employmentId: m, kind: 'reportingLineChange', effectiveDate: '2026-11-18', managerEmploymentId: next, remarks: 'Fixture change' });
    const error = await refusal(terminate(admin, m, '2026-11-13'));
    expect(error.lineStart).toBe('2026-11-16');
    expect(error.total).toBe(3);
    expect(error.blockers.map((b) => [b.effectiveDate, b.role, b.kind, b.otherEmploymentId])).toEqual([
      ['2026-11-16', 'reports', 'hire', early],
      ['2026-11-18', 'own', 'directSuperiorChange', next],
      ['2026-11-20', 'reports', 'hire', late],
    ]);
    const text = reportingLineBlockedMessage(error.blockers, error.terminationDate, t, dmy, error.total);
    expect(text.startsWith('The termination date 13-Nov-2026 is before 3 reporting lines that start later: 16-Nov-2026, when employee FX0916 SAMPLE EARLY JOINER')).toBe(true);
    expect(text.indexOf('18-Nov-2026')).toBeGreaterThan(text.indexOf('16-Nov-2026'));
    expect(text.indexOf('20-Nov-2026, when employee FX0920 SAMPLE LATE JOINER')).toBeGreaterThan(text.indexOf('18-Nov-2026'));
  });

  it('withholds an employee in a company the actor cannot view, in the error and the translated message', async () => {
    const [other] = await owner.db.insert(schema.company).values({ tenantId: base.tenantId, legalName: 'Fictional other employer' }).returning();
    const [otherDept] = await owner.db.insert(schema.department).values({ tenantId: base.tenantId, companyId: other.id, name: 'Fictional other department' }).returning();
    const boss = await hire('FX0031', 'SAMPLE MANAGER C', '2025-06-01');
    const m = await hire('FX0830', 'SAMPLE SCOPED LEAD', '2026-01-15', { managerEmploymentId: boss });
    await hire('FX0930', 'SAMPLE HIDDEN JOINER', '2026-11-16', { managerEmploymentId: m, companyId: other.id, departmentId: otherDept.id });
    const [account] = await owner.db.insert(schema.appUser).values({ tenantId: base.tenantId, workosUserId: 'fixture_' + randomUUID() }).returning();
    await owner.db.insert(schema.roleAssignment).values({ tenantId: base.tenantId, appUserId: account.id, companyId: base.companyId, role: 'hr_admin' });
    const scoped: SessionContext = { ...admin, userId: account.id, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: base.companyId }] };
    const error = await refusal(terminate(scoped, m, '2026-11-13'));
    expect(error.blockers).toHaveLength(1);
    expect(error.blockers[0]).toMatchObject({ role: 'reports', effectiveDate: '2026-11-16', otherVisible: false, otherEmploymentId: null, otherCode: null, otherName: null });
    expect(reportingLineBlockedLink(error.blockers)).toBeNull();
    const text = reportingLineBlockedMessage(error.blockers, error.terminationDate, t, dmy, error.total);
    expect(text).toContain('16-Nov-2026, when an employee in a company you do not manage starts reporting to this employee');
    for (const shown of [text, error.message]) {
      expect(shown).not.toContain('FX0930');
      expect(shown).not.toContain('SAMPLE HIDDEN JOINER');
    }
    // A full administrator sees the same record named.
    const full = await refusal(terminate(admin, m, '2026-11-13'));
    expect(full.blockers[0]).toMatchObject({ otherVisible: true, otherCode: 'FX0930', otherName: 'SAMPLE HIDDEN JOINER' });
  });
});
