/**
 * a76bbe93 "Simplify Leave Entitlement Rounding": migration 9640 and the credited figures, against a real
 * database. Fictional tenants and leave types only.
 *
 * The release switches the days credited for leave given up front (hire grant, year-open, re-projection, and
 * the Earned to Date column and Explain line of such a type) from `leave_type.rounding_*` to the Entitlement
 * rounding (`entitlement_rounding_*`). Migration 9640 copies `rounding_*` into the entitlement columns of every
 * up-front type that has no Entitlement rounding, so the switch moves no balance. Earned (accrual) types keep
 * `rounding_*`.
 *
 *   §1 9640 on populated data, run from the ACTUAL file as the restricted owner in one transaction: only the
 *      intended rows change, and only their entitlement columns; a second run changes nothing. The deploy log
 *      names every Annual Leave type given up front whose shown Entitlement now rounds (coordinator option A).
 *   §2 the read-only guard: a type whose two rules already disagree makes 9640 refuse, naming the tenant, the
 *      leave type and both rules. The copy rolls back with it and no constraint is added.
 *   §3 golden figures for Annual Leave given up front with the reporter's table, in the state 9640 leaves:
 *      the hire grant, the re-projection and the year-open credit exactly what the pre-release engine credited
 *      (`applyRounding(raw, rounding_*)`). So do the Earned to Date column and the Explain line. The
 *      Entitlement shown to a current-year joiner moves to the rounded figure, which is the one decided change.
 *   §4 Daily Accrual with a custom table: every figure is byte-identical across the migration.
 *   §5 where the two rules DIFFER, the up-front credit reads the Entitlement rounding and the earned accrual
 *      reads `rounding_*`.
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
import { accrueEarnedLeave, openLeaveYear, reprojectEntitlementForLeaveTypeCohort } from '../core/leave';
import { applyRounding, type RoundingBand } from '../core/leave-compute';
import { leaveEntitlementBreakdown } from '../core/read';
import { adminCtx, closeAll, ledgerBalance, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATION = resolve(here, '../db/migrations/9640_leave_entitlement_rounding_one_setting.sql');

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

/** The migration's statements, split exactly as drizzle's migrator splits the file, run in ONE transaction
 *  on the migration owner's connection (the restricted owner the release applies it as). */
const statements = () =>
  readFileSync(MIGRATION, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
async function runMigration(): Promise<void> {
  await noticeClient.begin(async (tx) => {
    for (const s of statements()) await tx.unsafe(s);
  });
}
const noticeTexts = () => notices.map((n) => n.message);
const copiedNotice = () => noticeTexts().filter((m) => m.startsWith('9640: copied '));
const shownNotice = () => noticeTexts().filter((m) => m.startsWith('9640: on '));

/** Every leave_type row, whole, as the database holds it (rule_version and every other column included). */
async function allRows(): Promise<Record<string, Record<string, unknown>>> {
  const r = await owner.db.execute(sql`SELECT t.id::text AS id, to_jsonb(t) AS row FROM public.leave_type t ORDER BY t.id`);
  return Object.fromEntries(
    Array.from(r as unknown as { id: string; row: Record<string, unknown> }[]).map((x) => [x.id, x.row]),
  );
}
const ENTITLEMENT_KEYS = ['entitlement_rounding_method', 'entitlement_rounding_threshold', 'entitlement_rounding_bands'];
const without = (row: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));

const leaveTypeConstraints = async () =>
  Array.from(
    (await owner.db.execute(
      sql`SELECT conname::text AS name FROM pg_catalog.pg_constraint WHERE conrelid='public.leave_type'::regclass ORDER BY conname`,
    )) as unknown as { name: string }[],
  ).map((r) => r.name);

/** The reporter's own table (r303): 0.00–0.24 → 0, 0.25–0.74 → 0.5, 0.75–0.99 → 1. */
const T: RoundingBand[] = [
  { from: 0, to: 0.24, result: 0 },
  { from: 0.25, to: 0.74, result: 0.5 },
  { from: 0.75, to: 0.99, result: 1 },
];
/** A second, different table: every decimal goes up to the next whole day. */
const ROUND_UP: RoundingBand[] = [{ from: 0, to: 0.99, result: 1 }];

type TypeRow = Partial<typeof schema.leaveType.$inferInsert>;
async function addType(tenantId: string, code: string, cols: TypeRow): Promise<string> {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({ tenantId, code, name: `${code} (fictional)`, ...cols })
    .returning({ id: schema.leaveType.id });
  return row!.id;
}
const setType = (id: string, cols: TypeRow) => owner.db.update(schema.leaveType).set(cols).where(eq(schema.leaveType.id, id));

const hire = (hiredOn: string) =>
  hireEmployee(adminCtx(b), {
    person: { fullName: 'Rounding Fixture', primaryEmail: `a76_${randomUUID().slice(0, 8)}@example.test` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn,
    gradeId: null,
    grantLeaveTypes: [{ id: b.annualLeaveTypeId, code: 'ANNUAL' }],
  });
const balance = (employmentId: string) => ledgerBalance(employmentId, b.annualLeaveTypeId);
const breakdown = (employmentId: string, asOf: string) =>
  leaveEntitlementBreakdown(adminCtx(b), employmentId, b.annualLeaveTypeId, asOf, 'en', { derivation: true });
const recalc = (asOf: string) =>
  reprojectEntitlementForLeaveTypeCohort(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, trigger: 'leave_type_rules', asOf });

// ── §1 ────────────────────────────────────────────────────────────────────────────────────────────────
describe('§1 migration 9640 on populated data: only the intended rows, only their entitlement columns', () => {
  it('is set-based: one UPDATE, no loop, five statements', () => {
    const stmts = statements();
    expect(stmts).toHaveLength(5);
    const all = stmts.join('\n');
    expect(all.match(/\bUPDATE public\.leave_type\b/g)).toHaveLength(1);
    expect(all).not.toMatch(/\bLOOP\b|\bFOR\s+\w+\s+IN\b/i);
    expect(all).not.toMatch(/\b(ALTER|CREATE|DROP|GRANT|REVOKE)\b/);
  });

  it('copies the rule onto up-front types with no Entitlement rounding, in every tenant; a second run changes nothing', async () => {
    const A = b.tenantId;
    const other = await seedBase();
    const B = other.tenantId;
    const id = {
      // Tenant A ─ copied
      CPL: await addType(A, 'CPL', { accrualMethod: 'grant_on_hire_prorated', roundingMethod: 'custom', roundingBands: T }),
      CGL: await addType(A, 'CGL', { accrualMethod: null, roundingMethod: 'custom', roundingBands: ROUND_UP }),
      NONE: await addType(A, 'NONE', { accrualMethod: 'grant_on_hire_prorated', roundingMethod: 'none' }),
      HALF: await addType(A, 'HALF', { accrualMethod: 'lump_sum', roundingMethod: 'nearest_half', roundingThreshold: '0.750' }),
      ARCH: await addType(A, 'ARCH', { accrualMethod: 'grant_on_hire_prorated', roundingMethod: 'custom', roundingBands: T, archivedAt: new Date('2026-03-01T00:00:00Z') }),
      // Tenant A ─ left alone
      SAME: await addType(A, 'SAME', {
        accrualMethod: 'grant_on_hire_prorated', roundingMethod: 'custom', roundingBands: T,
        entitlementRoundingMethod: 'custom', entitlementRoundingBands: T,
      }),
      // Rounds the same way under both rules (a NULL threshold reads as 0.5), so the guard lets it through.
      EQUIV: await addType(A, 'EQUIV', {
        accrualMethod: 'grant_on_hire_prorated', roundingMethod: 'nearest_half', roundingThreshold: null,
        entitlementRoundingMethod: 'nearest_half', entitlementRoundingThreshold: '0.500',
      }),
      UNSET: await addType(A, 'UNSET', { accrualMethod: 'grant_on_hire_prorated', carryForwardMax: '5' }),
      // No rule the engine counts, so it resolves no rounding at all; neither copied nor guarded.
      ENTONLY: await addType(A, 'ENTONLY', { entitlementRoundingMethod: 'custom', entitlementRoundingBands: ROUND_UP }),
      MONTHLY: await addType(A, 'MONTHLY', { accrualMethod: 'earned_monthly', roundingMethod: 'custom', roundingBands: T }),
      QUARTER: await addType(A, 'QUARTER', { accrualMethod: 'earned_quarterly', roundingMethod: 'up' }),
      YEARLY: await addType(A, 'YEARLY', { accrualMethod: 'earned_yearly', roundingMethod: 'custom', roundingBands: ROUND_UP }),
      ANNUAL_A: b.annualLeaveTypeId,
      // Tenant B ─ copied, two of them Annual Leave given up front whose rule rounds (the shown Entitlement moves)
      ANNUAL_B: other.annualLeaveTypeId,
      AL: await addType(B, 'AL', { role: 'annual', accrualMethod: null, roundingMethod: 'up' }),
      ALNONE: await addType(B, 'ALNONE', { role: 'annual', accrualMethod: 'grant_on_hire_prorated', roundingMethod: 'none' }),
      CPLB: await addType(B, 'CPLB', { accrualMethod: 'grant_on_hire_prorated', roundingMethod: 'custom', roundingBands: T }),
      // Annual Leave by its code, but recorded with another role: the role wins, as in the engine.
      SICKANN: await addType(B, 'SICK', { role: 'sick', accrualMethod: 'grant_on_hire_prorated', roundingMethod: 'custom', roundingBands: T }),
    };
    await setType(id.ANNUAL_A, { accrualMethod: 'earned_daily', roundingMethod: 'custom', roundingBands: T });
    await setType(id.ANNUAL_B, { accrualMethod: 'grant_on_hire_prorated', roundingMethod: 'custom', roundingBands: T });

    const COPIED = ['CPL', 'CGL', 'NONE', 'HALF', 'ARCH', 'ANNUAL_B', 'AL', 'ALNONE', 'CPLB', 'SICKANN'] as const;
    const before = await allRows();
    const constraintsBefore = await leaveTypeConstraints();
    expect(Object.keys(before)).toHaveLength(Object.keys(id).length);

    await runMigration();
    const after = await allRows();

    for (const [name, typeId] of Object.entries(id)) {
      const was = before[typeId]!;
      const now = after[typeId]!;
      if ((COPIED as readonly string[]).includes(name)) {
        // The three entitlement columns now hold exactly what the three rounding columns hold.
        expect(now.entitlement_rounding_method, name).toBe(was.rounding_method);
        expect(now.entitlement_rounding_threshold, name).toEqual(was.rounding_threshold);
        expect(now.entitlement_rounding_bands, name).toEqual(was.rounding_bands);
        // Nothing else moved but the rule-version label the 0925 trigger keeps (and rounding_* is untouched).
        const moved = [...ENTITLEMENT_KEYS, 'rule_version', 'updated_at'];
        expect(without(now, moved), name).toEqual(without(was, moved));
        expect(Number(now.rule_version), name).toBe(Number(was.rule_version) + 1);
      } else {
        expect(now, name).toEqual(was);
      }
    }
    expect(after[id.HALF]!.entitlement_rounding_threshold).toBe(0.75);
    expect(after[id.ARCH]!.archived_at).not.toBeNull();

    // The deploy log: the count, then each Annual Leave type given up front whose rule rounds, by tenant, id
    // and code. ALNONE stores 'none' (nothing rounds), CPLB is not Annual Leave, SICKANN is recorded as Sick.
    expect(copiedNotice()).toEqual([`9640: copied Rounding method into Entitlement rounding on ${COPIED.length} up-front leave type(s)`]);
    const shown = shownNotice();
    expect(shown).toHaveLength(1);
    expect(shown[0]).toContain('9640: on 2 Annual Leave type(s) given up front, the Entitlement shown to employees who joined during the current leave year is now rounded by the same rule as the days credited to them (no balance changes): ');
    expect(shown[0]).toContain(`tenant ${B} leave type ${id.ANNUAL_B} (code ANNUAL)`);
    expect(shown[0]).toContain(`tenant ${B} leave type ${id.AL} (code AL)`);
    for (const name of ['ALNONE', 'CPLB', 'SICKANN', 'CPL', 'CGL', 'ARCH', 'ANNUAL_A'] as const) {
      expect(shown[0], name).not.toContain(id[name]);
    }
    expect(await leaveTypeConstraints()).toEqual(constraintsBefore);

    // Idempotent: a second run matches no row, so nothing changes, not even the rule-version label.
    notices = [];
    await runMigration();
    expect(await allRows()).toEqual(after);
    expect(copiedNotice()).toEqual(['9640: copied Rounding method into Entitlement rounding on 0 up-front leave type(s)']);
    expect(shownNotice()).toEqual([]);
  });
});

// ── §2 ────────────────────────────────────────────────────────────────────────────────────────────────
describe('§2 the guard refuses where the switch would move credited days, and changes nothing', () => {
  it('names the tenant, the leave type and both rules; the copy rolls back; no constraint is added', async () => {
    const conflicting = await addType(b.tenantId, 'CONFLICT', {
      accrualMethod: 'grant_on_hire_prorated',
      roundingMethod: 'custom',
      roundingBands: T,
      entitlementRoundingMethod: 'custom',
      entitlementRoundingBands: ROUND_UP,
    });
    // A nearest-half pair whose thresholds differ (0.75 against the 0.5 a NULL reads as) also disagrees.
    const halfConflict = await addType(b.tenantId, 'HALFC', {
      accrualMethod: null,
      roundingMethod: 'nearest_half',
      roundingThreshold: '0.750',
      entitlementRoundingMethod: 'nearest_half',
    });
    // An archived type is checked too: its past figures are still shown.
    const archivedConflict = await addType(b.tenantId, 'ARCHC', {
      accrualMethod: 'grant_on_hire_prorated',
      roundingMethod: 'up',
      entitlementRoundingMethod: 'down',
      archivedAt: new Date('2026-03-01T00:00:00Z'),
    });
    // A row the copy WOULD change, to prove the refusal takes the copy back with it.
    const copyable = await addType(b.tenantId, 'CPL', { accrualMethod: 'grant_on_hire_prorated', roundingMethod: 'custom', roundingBands: T });
    // An earned type whose rules differ is not the guard's business: its credit keeps rounding_*.
    await addType(b.tenantId, 'EARNED', {
      accrualMethod: 'earned_monthly',
      roundingMethod: 'custom',
      roundingBands: T,
      entitlementRoundingMethod: 'custom',
      entitlementRoundingBands: ROUND_UP,
    });
    const before = await allRows();
    const constraintsBefore = await leaveTypeConstraints();

    const err = await runMigration().then(
      () => null,
      (e: unknown) => e as Error & { code?: string },
    );
    expect(err, '9640 must refuse').not.toBeNull();
    expect(err!.code).toBe('55000');
    const msg = err!.message;
    expect(msg).toMatch(/^9640 refused: 3 leave type\(s\) given up front already store an Entitlement rounding that rounds differently from their Rounding method/);
    expect(msg).toContain(`tenant ${b.tenantId} leave type ${conflicting}: Rounding method custom `);
    expect(msg).toContain(`tenant ${b.tenantId} leave type ${halfConflict}: Rounding method nearest_half 0.750, Entitlement rounding nearest_half 0.5`);
    expect(msg).toContain(`tenant ${b.tenantId} leave type ${archivedConflict} (archived): Rounding method up, Entitlement rounding down`);
    // Both tables are named in full, so the operator can see which rows differ.
    expect(msg).toContain('Entitlement rounding custom [{"to": 0.99, "from": 0, "result": 1}]');
    expect(msg).not.toContain(copyable);

    // The copy ran first and rolled back with the refusal; no row and no constraint changed.
    expect(await allRows()).toEqual(before);
    expect((await allRows())[copyable]!.entitlement_rounding_method).toBeNull();
    expect(await leaveTypeConstraints()).toEqual(constraintsBefore);

    // Make the two rules agree, as the message says, and the release applies.
    await setType(conflicting, { entitlementRoundingBands: T });
    await setType(halfConflict, { entitlementRoundingThreshold: '0.750' });
    await setType(archivedConflict, { entitlementRoundingMethod: 'up' });
    await runMigration();
    expect((await allRows())[copyable]!.entitlement_rounding_method).toBe('custom');
  });
});

// ── §3 ────────────────────────────────────────────────────────────────────────────────────────────────
describe('§3 Annual Leave given up front with the reporter table: what was credited is what is credited', () => {
  /** The pre-release stored state: the rule lives in rounding_* only, Entitlement rounding unset. */
  const configurePreRelease = () =>
    setType(b.annualLeaveTypeId, { accrualMethod: 'grant_on_hire_prorated', roundingMethod: 'custom', roundingBands: T });
  /** What the pre-release engine credited for a raw figure: `applyRounding(raw, rounding_*)` at every site. */
  const preRelease = (raw: number) => applyRounding(raw, 'custom', null, T);

  it('hire grant, re-projection and year-open credit exactly the pre-release figures', async () => {
    const tpl = await seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays: 12.4, validFrom: '2026-01-01' });
    await configurePreRelease();
    await runMigration();

    // Joined on the first day of the leave year: 12.40, decimal .40 is in 0.25–0.74 ⇒ 12.50.
    const full = await hire('2026-01-01');
    expect(await balance(full.employmentId)).toBe(12.5);
    expect(preRelease(12.4)).toBe(12.5);
    // Joined 15 June: Annual Leave pro-rates by whole months, 12.4 × 7/12 = 7.23; .23 is in 0.00–0.24 ⇒ 7.00.
    const joiner = await hire('2026-06-15');
    expect(await balance(joiner.employmentId)).toBe(7);
    expect(preRelease(7.23)).toBe(7);

    // The re-projection agrees to the day, so a rules save posts nothing.
    expect((await recalc('2026-06-30')).affected).toBe(0);
    expect(await balance(full.employmentId)).toBe(12.5);
    expect(await balance(joiner.employmentId)).toBe(7);

    // The table's days corrected to 14.6 in place: 14.60 ⇒ 14.50; the joiner 14.6 × 7/12 = 8.52 ⇒ 8.50.
    await owner.db
      .update(schema.entitlementTemplate)
      .set({ serviceBands: [{ fromYears: 0, toYears: null, days: 14.6 }] })
      .where(eq(schema.entitlementTemplate.lineageId, tpl.lineageId));
    expect((await recalc('2026-06-30')).affected).toBe(2);
    expect(await balance(full.employmentId)).toBe(14.5);
    expect(await balance(joiner.employmentId)).toBe(8.5);
    expect([preRelease(14.6), preRelease(8.52)]).toEqual([14.5, 8.5]);

    // Year-open 2027: no carry (the type states no carry rule), a fresh 14.60 ⇒ 14.50 for both.
    await openLeaveYear(adminCtx(b), { year: 2027 });
    expect(await balance(full.employmentId)).toBe(14.5);
    expect(await balance(joiner.employmentId)).toBe(14.5);
  });

  it('the Earned to Date column and the Explain line are the pre-release ones; the joiner Entitlement now rounds (option A)', async () => {
    await seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays: 12.4, validFrom: '2026-01-01' });
    // Granted before any rule existed, so the ledger holds the raw figures: 12.40 and 7.23.
    const full = await hire('2026-01-01');
    const joiner = await hire('2026-06-15');
    expect(await balance(full.employmentId)).toBe(12.4);
    expect(await balance(joiner.employmentId)).toBe(7.23);
    await configurePreRelease();

    // The Entitlement shown to the joiner, before the release: 12.4 × 200/365 (15 June to 31 December,
    // both included) = 6.79, unrounded because the Entitlement rounding is unset. The display code did not
    // change, so this is the pre-release figure.
    const shownBefore = (await breakdown(joiner.employmentId, '2026-12-31'))!.entitlement;
    expect(shownBefore.displayEntitlementDays).toBe(6.79);
    expect(shownBefore.roundingApplied).toBe(false);

    await runMigration();
    expect(shownNotice()[0]).toContain(`tenant ${b.tenantId} leave type ${b.annualLeaveTypeId} (code ANNUAL)`);

    const fullAfter = (await breakdown(full.employmentId, '2026-12-31'))!;
    const joinerAfter = (await breakdown(joiner.employmentId, '2026-12-31'))!;
    // Earned to Date shows the ledger figure through the rule that rounds the credit: 12.40 ⇒ 12.50 and
    // 7.23 ⇒ 7.00, exactly what the pre-release column showed through rounding_*.
    expect(fullAfter.currentYearEntitlement).toBe(12.4);
    expect(fullAfter.currentYearEntitlementRounded).toBe(12.5);
    expect(joinerAfter.currentYearEntitlementRounded).toBe(7);
    expect([preRelease(12.4), preRelease(7.23)]).toEqual([12.5, 7]);
    // The Explain line names the same rule it named before the release.
    expect(fullAfter.derivation!.earned.rounding).toBe('custom');
    expect(fullAfter.derivation!.earned.method).toBe('up_front');
    // The one decided change: the joiner's shown Entitlement, 6.79, is now rounded like the credit (.79 ⇒ 7.00).
    expect(joinerAfter.entitlement.unroundedEntitlementDays).toBe(6.79);
    expect(joinerAfter.entitlement.displayEntitlementDays).toBe(7);
    expect(joinerAfter.entitlement.roundingApplied).toBe(true);
    // A full-year employee's shown Entitlement is the table figure, never rounded, before and after.
    expect(fullAfter.entitlement.displayEntitlementDays).toBe(12.4);
    // No balance moved.
    expect(await balance(full.employmentId)).toBe(12.4);
    expect(await balance(joiner.employmentId)).toBe(7.23);
  });
});

// ── §4 ────────────────────────────────────────────────────────────────────────────────────────────────
describe('§4 Daily Accrual with a custom table: every figure is byte-identical across the migration', () => {
  it('accrual, Earned to Date, Explain line and the shown Entitlement', async () => {
    await seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays: 20, validFrom: '2026-01-01' });
    await setType(b.annualLeaveTypeId, { accrualMethod: 'earned_daily', roundingMethod: 'custom', roundingBands: T });
    const emp = await hire('2026-02-01');
    // 1 February to 10 April, both included, is 69 days: 20 × 69/365 = 3.78; .78 is in 0.75–0.99 ⇒ 4.00.
    await accrueEarnedLeave(adminCtx(b), { asOf: '2026-04-10', leaveTypeIds: [b.annualLeaveTypeId] });
    expect(await balance(emp.employmentId)).toBe(4);
    const before = await breakdown(emp.employmentId, '2026-04-10');
    expect(before!.currentYearEntitlementRounded).toBe(4);
    expect(before!.derivation!.earned.rounding).toBe('custom');
    // 20 × 334/365 (1 February to 31 December) = 18.30, unrounded: the Entitlement rounding is unset.
    expect(before!.entitlement.displayEntitlementDays).toBe(18.3);

    await runMigration();
    // Not copied: an earned type keeps its own rule, and its Entitlement rounding stays unset.
    const [row] = await owner.db
      .select({ m: schema.leaveType.entitlementRoundingMethod })
      .from(schema.leaveType)
      .where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    expect(row!.m).toBeNull();
    expect(await breakdown(emp.employmentId, '2026-04-10')).toEqual(before);
    expect(await balance(emp.employmentId)).toBe(4);

    // The next sweep still rounds with rounding_*: 79 days, 20 × 79/365 = 4.33 ⇒ 4.50.
    await accrueEarnedLeave(adminCtx(b), { asOf: '2026-04-20', leaveTypeIds: [b.annualLeaveTypeId] });
    expect(await balance(emp.employmentId)).toBe(4.5);
  });
});

// ── §5 ────────────────────────────────────────────────────────────────────────────────────────────────
describe('§5 where the two rules differ, each figure reads the rule that owns it', () => {
  it('leave given up front is credited through the Entitlement rounding, not rounding_*', async () => {
    await seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays: 12.4, validFrom: '2026-01-01' });
    await setType(b.annualLeaveTypeId, {
      accrualMethod: 'grant_on_hire_prorated',
      roundingMethod: 'custom',
      roundingBands: ROUND_UP,
      entitlementRoundingMethod: 'custom',
      entitlementRoundingBands: T,
    });
    const emp = await hire('2026-01-01');
    // The Entitlement table: 12.40 ⇒ 12.50. The rounding_* table would have made it 13.
    expect(await balance(emp.employmentId)).toBe(12.5);
    expect((await recalc('2026-06-30')).affected).toBe(0);
    const bd = (await breakdown(emp.employmentId, '2026-12-31'))!;
    expect(bd.currentYearEntitlementRounded).toBe(12.5);
    expect(bd.derivation!.earned.rounding).toBe('custom');
  });

  it('an earned type keeps rounding_* for its accrual and its Earned to Date', async () => {
    await seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays: 20, validFrom: '2026-01-01' });
    await setType(b.annualLeaveTypeId, {
      accrualMethod: 'earned_daily',
      roundingMethod: 'custom',
      roundingBands: ROUND_UP,
      entitlementRoundingMethod: 'custom',
      entitlementRoundingBands: T,
    });
    const emp = await hire('2026-02-01');
    // 79 days: 4.33. rounding_* (every decimal up) ⇒ 5; the Entitlement table would have made it 4.50.
    await accrueEarnedLeave(adminCtx(b), { asOf: '2026-04-20', leaveTypeIds: [b.annualLeaveTypeId] });
    expect(await balance(emp.employmentId)).toBe(5);
    const bd = (await breakdown(emp.employmentId, '2026-04-20'))!;
    expect(bd.currentYearEntitlementRounded).toBe(5);
    // …while the shown Entitlement, 20 × 334/365 = 18.30, is rounded by the Entitlement table: .30 ⇒ 18.50.
    expect(bd.entitlement.displayEntitlementDays).toBe(18.5);
  });
});
