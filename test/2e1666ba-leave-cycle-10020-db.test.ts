/**
 * 2e1666ba rev 4 — Leave Cycle without "Company default": migration 10020 and the two writers, against a real
 * database. Fictional tenants and leave types only.
 *
 * The editor no longer offers "Company default" (leave_type.year_cycle_override NULL, which the engine resolves to the
 * company's own cycle). Migration 10020 writes, on each type still on NULL, the cycle it already runs on wherever
 * every company of the tenant uses one cycle: 'c2c' for calendar, 'a2a' for anniversary, archived types included.
 * A tenant with mixed cycles (or none) keeps NULL and the editor asks HR to choose.
 *
 *   §1 10020 on populated data, run from the ACTUAL file as the restricted owner in one transaction: only the
 *      intended rows change, and only their cycle (plus the rule-version label its trigger keeps); the deploy log
 *      counts them; a second run changes nothing.
 *   §2 golden balances: every ledger row is byte-identical across the migration, the balances are the hand-worked
 *      figures before and after, and the engines give byte-identical answers after it (the accrual preview, the
 *      profile recalculation, the Leave Summary figures).
 *   §3 the writers: createLeaveType stores the tenant's one cycle (c2c by default, a2a when every company is
 *      anniversary), and updateLeaveType refuses a blank from the Leave Cycle card.
 *
 * Every expected figure is worked by hand in a comment beside it. None is read back from the code under test.
 */
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { createLeaveType, LeaveTypeRuleError, setLeaveTypeRules, updateLeaveType } from '../core/admin';
import { accrueEarnedLeave, reprojectEntitlementForEmployment } from '../core/leave';
import { leaveEntitlementBreakdown } from '../core/read';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATION = resolve(here, '../db/migrations/10020_leave_type_cycle_from_company.sql');

type Notice = { severity: string; message: string };
let notices: Notice[] = [];
const noticeClient = postgres(process.env.TEST_MIGRATION_DATABASE_URL!, {
  max: 1,
  onnotice: (n) => notices.push({ severity: String(n.severity), message: String(n.message) }),
});

let b: Base;

beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  notices = [];
});
afterAll(async () => {
  await noticeClient.end();
  await closeAll();
});

/** The migration's statements, split exactly as drizzle's migrator splits the file, run in ONE transaction on the
 *  migration owner's connection (the restricted owner the release applies it as). */
const statements = () =>
  readFileSync(MIGRATION, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
const withoutComments = (s: string) =>
  s
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n');
async function runMigration(): Promise<void> {
  await noticeClient.begin(async (tx) => {
    for (const s of statements()) await tx.unsafe(s);
  });
}
const noticeTexts = () => notices.map((n) => n.message).filter((m) => m.startsWith('10020: '));

/** Every leave_type row, whole, as the database holds it. */
async function typeRows(): Promise<Record<string, Record<string, unknown>>> {
  const r = await owner.db.execute(sql`SELECT t.id::text AS id, to_jsonb(t) AS row FROM public.leave_type t ORDER BY t.id`);
  return Object.fromEntries(Array.from(r as unknown as { id: string; row: Record<string, unknown> }[]).map((x) => [x.id, x.row]));
}
/** Every ledger row, whole, as the database holds it. */
async function ledgerRows(): Promise<unknown[]> {
  const r = await owner.db.execute(sql`SELECT to_jsonb(l) AS row FROM public.leave_ledger l ORDER BY l.id`);
  return Array.from(r as unknown as { row: unknown }[]).map((x) => x.row);
}
const without = (row: Record<string, unknown>, keys: string[]) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));

type TypeRow = Partial<typeof schema.leaveType.$inferInsert>;
async function addType(tenantId: string, code: string, cols: TypeRow = {}): Promise<string> {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({ tenantId, code, name: `${code} (fictional)`, ...cols })
    .returning({ id: schema.leaveType.id });
  return row!.id;
}
const setType = (id: string, cols: TypeRow) => owner.db.update(schema.leaveType).set(cols).where(eq(schema.leaveType.id, id));
const setCompanyCycle = (companyId: string, leaveCycle: string) =>
  owner.db.update(schema.company).set({ leaveCycle }).where(eq(schema.company.id, companyId));
const storedCycle = async (id: string) =>
  (await owner.db.select({ c: schema.leaveType.yearCycleOverride }).from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!.c;

const hireInto = (base: Base, hiredOn: string) =>
  hireEmployee(adminCtx(base), {
    person: { fullName: 'Cycle Fixture', primaryEmail: `c10020_${randomUUID().slice(0, 8)}@example.test` },
    companyId: base.companyId,
    departmentId: base.deptA,
    employmentType: 'full_time',
    hiredOn,
    gradeId: null,
    grantLeaveTypes: [{ id: base.annualLeaveTypeId, code: 'ANNUAL' }],
  });
const balanceOf = async (employmentId: string, leaveTypeId: string) => {
  const [r] = await owner.db
    .select({ bal: sql<string>`coalesce(sum(${schema.leaveLedger.days}), 0)` })
    .from(schema.leaveLedger)
    .where(sql`${schema.leaveLedger.employmentId} = ${employmentId} AND ${schema.leaveLedger.leaveTypeId} = ${leaveTypeId}`);
  return Number(r!.bal);
};

/**
 * The fixture: four tenants.
 *   A (b) — one calendar company. Annual Leave given up front (16 days), a joiner on 15 March 2026; an archived
 *           type and two types that already hold a cycle of their own.
 *   B     — one anniversary company. Annual Leave on Monthly Accrual (16 days), a joiner on 1 June 2026 accrued to
 *           30 November 2026; one more type on NULL.
 *   C     — a calendar and an anniversary company: mixed. One type on NULL, one already on c2c.
 *   D     — a tenant with no company at all, one type on NULL.
 */
async function seedFixture() {
  const A = b;
  await seedEntitlement(adminCtx(A), { leaveTypeId: A.annualLeaveTypeId, annualDays: 16, validFrom: '2019-01-01' });
  await setType(A.annualLeaveTypeId, { accrualMethod: 'grant_on_hire_prorated' });
  const idA = {
    ANNUAL: A.annualLeaveTypeId,
    ARCH: await addType(A.tenantId, 'ARCH', { archivedAt: new Date('2026-03-01T00:00:00Z') }),
    OWN_A2C: await addType(A.tenantId, 'OWN_A2C', { yearCycleOverride: 'a2c' }),
    OWN_A2A: await addType(A.tenantId, 'OWN_A2A', { yearCycleOverride: 'a2a' }),
  };
  const empA = await hireInto(A, '2026-03-15');

  const B = await seedBase();
  await setCompanyCycle(B.companyId, 'anniversary');
  await seedEntitlement(adminCtx(B), { leaveTypeId: B.annualLeaveTypeId, annualDays: 16, validFrom: '2019-01-01' });
  await setLeaveTypeRules(adminCtx(B), { id: B.annualLeaveTypeId, accrualMethod: 'earned_monthly' });
  const idB = { ANNUAL: B.annualLeaveTypeId, OTHER: await addType(B.tenantId, 'OTHER') };
  const empB = await hireInto(B, '2026-06-01');
  await accrueEarnedLeave(adminCtx(B), { asOf: '2026-11-30', leaveTypeIds: [B.annualLeaveTypeId] });

  const C = await seedBase();
  await owner.db.insert(schema.company).values({ tenantId: C.tenantId, legalName: 'Mixed Cycle Sdn Bhd (fictional)', leaveCycle: 'anniversary' });
  const idC = { ANNUAL: C.annualLeaveTypeId, OWN_C2C: await addType(C.tenantId, 'OWN_C2C', { yearCycleOverride: 'c2c' }) };

  const [d] = await owner.db.insert(schema.tenant).values({ workosOrgId: `org_${randomUUID()}`, name: 'No Company Group (fictional)' }).returning({ id: schema.tenant.id });
  const idD = { ANNUAL: await addType(d!.id, 'ANNUAL') };

  return { A, B, C, idA, idB, idC, idD, empA: empA.employmentId, empB: empB.employmentId };
}

// ── §1 ────────────────────────────────────────────────────────────────────────────────────────────────
describe('§1 migration 10020 on populated data: only the intended rows, only their cycle', () => {
  it('is set-based: one UPDATE, no loop, no DDL, four statements', () => {
    const stmts = statements();
    expect(stmts).toHaveLength(4);
    const code = stmts.map(withoutComments).join('\n');
    expect(code.match(/\bUPDATE public\.leave_type\b/g)).toHaveLength(1);
    expect(code).not.toMatch(/\bLOOP\b|\bFOR\s+\w+\s+IN\b/i);
    expect(code).not.toMatch(/\b(ALTER|CREATE|DROP|GRANT|REVOKE)\b/);
    // The forced-row-security preflight comes first and the lock bound is set before the write and reset after it.
    expect(stmts[0]).toContain('relforcerowsecurity');
    expect(stmts[1]).toBe("SET LOCAL lock_timeout='5s';");
    expect(stmts[3]).toBe('SET LOCAL lock_timeout TO DEFAULT;');
  });

  it('sets c2c in a calendar tenant and a2a in an anniversary tenant (archived included); mixed and company-less tenants keep NULL; a second run changes nothing', async () => {
    const f = await seedFixture();
    const before = await typeRows();
    // A: 4 types, B: 2, C: 2, D: 1.
    expect(Object.keys(before)).toHaveLength(9);

    await runMigration();
    const after = await typeRows();

    const SET: Record<string, string> = {
      [f.idA.ANNUAL]: 'c2c',
      [f.idA.ARCH]: 'c2c',
      [f.idB.ANNUAL]: 'a2a',
      [f.idB.OTHER]: 'a2a',
    };
    for (const [id, was] of Object.entries(before)) {
      const now = after[id]!;
      if (SET[id]) {
        expect(was.year_cycle_override, id).toBeNull();
        expect(now.year_cycle_override, id).toBe(SET[id]);
        // Nothing else moved but the rule-version label the 0925/9500 trigger keeps.
        const moved = ['year_cycle_override', 'rule_version', 'updated_at'];
        expect(without(now, moved), id).toEqual(without(was, moved));
        expect(Number(now.rule_version), id).toBe(Number(was.rule_version) + 1);
      } else {
        expect(now, id).toEqual(was);
      }
    }
    expect(after[f.idA.ARCH]!.archived_at).not.toBeNull();
    expect(after[f.idA.OWN_A2C]!.year_cycle_override).toBe('a2c');
    expect(after[f.idA.OWN_A2A]!.year_cycle_override).toBe('a2a');
    expect(after[f.idC.ANNUAL]!.year_cycle_override).toBeNull();
    expect(after[f.idC.OWN_C2C]!.year_cycle_override).toBe('c2c');
    expect(after[f.idD.ANNUAL]!.year_cycle_override).toBeNull();

    // The deploy log: 2 set to c2c (A's Annual Leave and archived type), 2 to a2a (B's two), and C's and D's NULL rows.
    expect(noticeTexts()).toEqual([
      '10020: set the leave cycle of 2 leave type(s) to Calendar Year (c2c) and 2 to Anniversary Year (a2a), the cycle every company of their tenant uses',
      '10020: 2 leave type(s) in 2 tenant(s) whose companies do not share one leave cycle keep no cycle of their own; the editor asks HR to choose one',
    ]);

    // Idempotent: a second run matches no row, so nothing changes, not even the rule-version label.
    notices = [];
    await runMigration();
    expect(await typeRows()).toEqual(after);
    expect(noticeTexts()[0]).toBe(
      '10020: set the leave cycle of 0 leave type(s) to Calendar Year (c2c) and 0 to Anniversary Year (a2a), the cycle every company of their tenant uses',
    );
  });
});

// ── §2 ────────────────────────────────────────────────────────────────────────────────────────────────
describe('§2 golden balances: nothing on the ledger moves, and the engines answer exactly as before', () => {
  it('ledger byte-identical, hand-worked balances, identical accrual preview, recalculation and Leave Summary figures', async () => {
    const f = await seedFixture();
    // Hand-worked figures. A: 16 days given up front to a 15 March joiner, March to December = 10 months,
    // 16 × 10 ÷ 12 = 13.33. B: Monthly Accrual in an anniversary cycle opening 1 June 2026, June to November =
    // 6 months, 16 ÷ 12 × 6 = 8.00.
    expect(await balanceOf(f.empA, f.idA.ANNUAL)).toBe(13.33);
    expect(await balanceOf(f.empB, f.idB.ANNUAL)).toBe(8);

    const previewB = () => accrueEarnedLeave(adminCtx(f.B), { asOf: '2026-12-31', leaveTypeIds: [f.idB.ANNUAL], dryRun: true });
    const summary = (base: Base, employmentId: string, leaveTypeId: string) =>
      leaveEntitlementBreakdown(adminCtx(base), employmentId, leaveTypeId, '2026-12-17', 'en');

    const ledgerBefore = await ledgerRows();
    const previewBefore = await previewB();
    const summaryABefore = await summary(f.A, f.empA, f.idA.ANNUAL);
    const summaryBBefore = await summary(f.B, f.empB, f.idB.ANNUAL);
    // December's slice: 16 ÷ 12 × 7 = 9.33 earned to date, 8.00 held, so 1.33 would be credited.
    expect(previewBefore.granted).toBe(1);
    expect(previewBefore.breakdown.map((g) => g.entitlementGenerated)).toEqual([1.33]);

    await runMigration();
    expect(await storedCycle(f.idA.ANNUAL)).toBe('c2c');
    expect(await storedCycle(f.idB.ANNUAL)).toBe('a2a');

    expect(await ledgerRows()).toEqual(ledgerBefore);
    expect(await balanceOf(f.empA, f.idA.ANNUAL)).toBe(13.33);
    expect(await balanceOf(f.empB, f.idB.ANNUAL)).toBe(8);
    expect(await previewB()).toEqual(previewBefore);
    expect(await summary(f.A, f.empA, f.idA.ANNUAL)).toEqual(summaryABefore);
    expect(await summary(f.B, f.empB, f.idB.ANNUAL)).toEqual(summaryBBefore);

    // The profile recalculation projects what is already on the ledger, so it posts nothing in either tenant.
    const recalcA = await reprojectEntitlementForEmployment(adminCtx(f.A), { employmentId: f.empA, asOf: '2026-12-17', trigger: 'test_profile_edit' });
    const recalcB = await reprojectEntitlementForEmployment(adminCtx(f.B), { employmentId: f.empB, asOf: '2026-11-30', trigger: 'test_profile_edit' });
    expect(recalcA.totalDelta).toBe(0);
    expect(recalcB.totalDelta).toBe(0);
    expect(await ledgerRows()).toEqual(ledgerBefore);
  });
});

// ── §3 ────────────────────────────────────────────────────────────────────────────────────────────────
describe('§3 the writers', () => {
  it('createLeaveType stores Calendar Year in a calendar tenant, Anniversary Year when every company is anniversary, and Calendar Year in a mixed one', async () => {
    const calendar = await createLeaveType(adminCtx(b), { counting: 'calendar_days', category: 'operational', code: 'CYC_CAL', name: 'Calendar fixture' });
    expect(await storedCycle(calendar.id)).toBe('c2c');

    const anniversary = await seedBase();
    await setCompanyCycle(anniversary.companyId, 'anniversary');
    const a = await createLeaveType(adminCtx(anniversary), { counting: 'calendar_days', category: 'operational', code: 'CYC_ANN', name: 'Anniversary fixture' });
    expect(await storedCycle(a.id)).toBe('a2a');

    // A second company on the calendar cycle makes the tenant mixed: Calendar Year.
    await owner.db.insert(schema.company).values({ tenantId: anniversary.tenantId, legalName: 'Second Co (fictional)', leaveCycle: 'calendar' });
    const mixed = await createLeaveType(adminCtx(anniversary), { counting: 'calendar_days', category: 'operational', code: 'CYC_MIX', name: 'Mixed fixture' });
    expect(await storedCycle(mixed.id)).toBe('c2c');

    // An inactive type is created with its cycle too.
    const inactive = await createLeaveType(adminCtx(b), { counting: 'calendar_days', category: 'operational', code: 'CYC_OFF', name: 'Inactive fixture', active: false });
    expect(await storedCycle(inactive.id)).toBe('c2c');
  });

  it('updateLeaveType refuses a blank Leave Cycle from the card and keeps the stored value; a chosen cycle saves', async () => {
    const id = await addType(b.tenantId, 'CYC_UPD');
    let refusal: unknown = null;
    try {
      await updateLeaveType(adminCtx(b), { id, name: 'CYC_UPD (fictional)', yearCycleOverride: '' });
    } catch (e) {
      refusal = e;
    }
    expect(refusal).toBeInstanceOf(LeaveTypeRuleError);
    expect((refusal as Error).message).toContain('Choose a leave cycle for this leave type');
    expect(await storedCycle(id)).toBeNull();

    await updateLeaveType(adminCtx(b), { id, name: 'CYC_UPD (fictional)', yearCycleOverride: 'a2a' });
    expect(await storedCycle(id)).toBe('a2a');
    await updateLeaveType(adminCtx(b), { id, name: 'CYC_UPD (fictional)', yearCycleOverride: '' }).catch(() => undefined);
    expect(await storedCycle(id)).toBe('a2a');
  });
});
