/**
 * Leave grouping visibility (feedback b653ac1b), REDUCED TO THE BUILT-IN DEFAULT by bcf3c0ce.
 *
 * The owner-approved plan removed Employee Tab Placement and Employee Visibility from the leave type screen:
 *   - lib/leave-groups.resolvePlacement is the role map then the code map, nothing else: a stored
 *     ess_placement or visible_to_employee=false no longer changes the answer, and no code defaults to hidden
 *     (the old default-hidden codes sit in their Secondary group).
 *   - updateLeaveType has no writer for either column: a stale caller that still passes the retired keys
 *     changes nothing, and an ordinary save leaves the stored values exactly as they were (kept, so the change
 *     can be reversed).
 *   - leaveBalances threads the built-in placement onto every row and drops nothing for a stored "hidden".
 *   - migration 0191's column and its CHECK are untouched (the data is kept).
 */
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { updateLeaveType } from '../core/admin';
import { leaveBalances } from '../core/read';
import * as leaveGroups from '../lib/leave-groups';
import { defaultPlacementForCode, defaultPlacementForRole, resolvePlacement, PRIMARY_ROLES } from '../lib/leave-groups';
import { LEAVE_TYPE_ROLES } from '../core/leave';
import { adminCtx, closeAll, latestEventPayload, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;

function uniqCode(prefix = 'PLC'): string {
  return `${prefix}_${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`;
}

/** Upsert an active, everyone-eligible, calendar-counted leave type by code (seedBase pre-seeds some
 *  statutory codes like ANNUAL/SICK, so insert-only would collide on the tenant+code uniqueness index). */
async function leaveType(
  code: string,
  opts: {
    essPlacement?: string | null;
    visibleToEmployee?: boolean | null;
    /** 5ff7daff: `leave_type.role` — what the type IS, independent of the tenant's own code. */
    role?: schema.LeaveTypeRoleValue | null;
  } = {},
): Promise<string> {
  const existing = await owner.db
    .select({ id: schema.leaveType.id })
    .from(schema.leaveType)
    .where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, code)));
  if (existing[0]) {
    await owner.db
      .update(schema.leaveType)
      .set({
        essPlacement: opts.essPlacement ?? null,
        visibleToEmployee: opts.visibleToEmployee ?? null,
        role: opts.role ?? null,
      })
      .where(eq(schema.leaveType.id, existing[0].id));
    return existing[0].id;
  }
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({
      allowNegativeBalance: true, // 0ef0defd: test type opts out of the submit-time balance gate (test not about balance)
      tenantId: b.tenantId,
      code,
      name: code,
      paid: true,
      counting: 'calendar_days',
      essPlacement: opts.essPlacement ?? null,
      visibleToEmployee: opts.visibleToEmployee ?? null,
      role: opts.role ?? null,
    })
    .returning({ id: schema.leaveType.id });
  return row.id;
}

async function hire() {
  return hireEmployee(adminCtx(b), {
    person: { fullName: 'Plc', primaryEmail: `plc_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
}

beforeAll(async () => {
  await migrateTestDb();
});
afterAll(async () => {
  await closeAll();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});

// ── lib/leave-groups: pure resolution (no DB) ──────────────────────────────────────────────────────
describe('resolvePlacement — the built-in default only (bcf3c0ce)', () => {
  it('code-keyed defaults: primary codes, else secondary — no code defaults to hidden any more', () => {
    for (const code of ['ANNUAL', 'SICK', 'HOSPITALIZATION', 'EMERGENCY', 'REPLACEMENT']) {
      expect(defaultPlacementForCode(code)).toBe('primary');
      expect(resolvePlacement(code)).toBe('primary');
    }
    expect(defaultPlacementForCode('MARRIAGE')).toBe('secondary');
    expect(defaultPlacementForCode('SOME_CUSTOM')).toBe('secondary');
    expect(defaultPlacementForCode(null)).toBe('secondary');
    // The four sensitive codes the old default hid now sit in their group like any other type.
    for (const code of ['UNRECORDED', 'UNPAID_MEDICAL', 'PROLONGED_ILLNESS_TIER1', 'SUSPENSION_PENDING']) {
      expect(defaultPlacementForCode(code), code).toBe('secondary');
      expect(resolvePlacement(code), code).toBe('secondary');
    }
    expect('isDefaultHiddenCode' in leaveGroups, 'the default-hidden list is gone').toBe(false);
    expect('DEFAULT_HIDDEN_CODES' in leaveGroups).toBe(false);
  });

  it('takes no stored placement or visibility flag: HR has no override to pass', () => {
    // Two parameters, code and role. A caller cannot hand it ess_placement / visible_to_employee.
    expect(resolvePlacement.length).toBe(2);
    expect(resolvePlacement('MARRIAGE', null)).toBe('secondary');
  });
});

// ── 5ff7daff: the DEFAULT is role-aware, because PRIMARY_CODES holds the codes the SEED writes ──────
describe('resolvePlacement — role-keyed defaults (5ff7daff)', () => {
  it('a role-marked type defaults to Primary whatever the tenant coded it', () => {
    expect(defaultPlacementForRole('replacement')).toBe('primary');
    expect(defaultPlacementForRole('emergency')).toBe('primary');
    expect(resolvePlacement('RL', 'replacement')).toBe('primary');
    expect(resolvePlacement('EL', 'emergency')).toBe('primary');
    expect(resolvePlacement('RL', ' Replacement ')).toBe('primary');
  });

  it('an unclassified or non-primary role falls THROUGH to the code map', () => {
    expect(defaultPlacementForRole(null)).toBeNull();
    expect(defaultPlacementForRole('')).toBeNull();
    expect(resolvePlacement('RL', null)).toBe('secondary');
    expect(resolvePlacement('RL')).toBe('secondary');
    expect(resolvePlacement('ANNUAL', null)).toBe('primary');
    expect(defaultPlacementForRole('annual')).toBeNull();
    expect(resolvePlacement('AL', 'annual')).toBe('secondary');
  });

  it('PRIMARY_ROLES cannot drift from the closed role set (mirror pin)', () => {
    for (const r of PRIMARY_ROLES) expect(LEAVE_TYPE_ROLES as readonly string[]).toContain(r);
  });
});

// ── migration 0191: column + DB CHECK ──────────────────────────────────────────────────────────────
describe('migration 0191 — ess_placement column', () => {
  it('round-trips primary/secondary on a fresh test DB', async () => {
    const id = await leaveType(uniqCode(), { essPlacement: 'primary' });
    const [row] = await owner.db
      .select({ p: schema.leaveType.essPlacement })
      .from(schema.leaveType)
      .where(eq(schema.leaveType.id, id));
    expect(row?.p).toBe('primary');
  });

  it('DB CHECK rejects a stored "hidden" value (hidden is the flag, never the column)', async () => {
    await expect(leaveType(uniqCode(), { essPlacement: 'hidden' })).rejects.toThrow();
  });
});

// ── updateLeaveType: no writer for the retired columns (bcf3c0ce) ───────────────────────────────────────
describe('updateLeaveType — placement and visibility are no longer written', () => {
  async function readRow(id: string) {
    const [row] = await owner.db
      .select({ p: schema.leaveType.essPlacement, v: schema.leaveType.visibleToEmployee, a: schema.leaveType.employeeCanApply })
      .from(schema.leaveType)
      .where(eq(schema.leaveType.id, id));
    return row;
  }

  it('a stale caller passing the retired keys changes neither column, and the audit records none of them', async () => {
    const id = await leaveType(uniqCode(), { essPlacement: 'primary', visibleToEmployee: true });
    const stale = { id, name: 'X', essPlacement: 'hidden', visibleToEmployee: false, employeeCanApply: false };
    await updateLeaveType(adminCtx(b), stale as unknown as Parameters<typeof updateLeaveType>[1]);
    expect(await readRow(id)).toEqual({ p: 'primary', v: true, a: null });
    const payload = (await latestEventPayload(b.tenantId, id, 'leave-type.updated')) as
      | { before?: Record<string, unknown>; after?: Record<string, unknown> }
      | null;
    for (const key of ['essPlacement', 'visibleToEmployee', 'employeeCanApply']) {
      expect(payload?.after ?? {}, key).not.toHaveProperty(key);
    }
  });

  it('an ordinary save keeps the stored values exactly as they were (kept so the change can be reversed)', async () => {
    const id = await leaveType(uniqCode(), { essPlacement: 'secondary', visibleToEmployee: false });
    await updateLeaveType(adminCtx(b), { id, name: 'Renamed' });
    expect(await readRow(id)).toEqual({ p: 'secondary', v: false, a: null });
  });
});

// ── leaveBalances: the built-in placement, and no hidden state ────────────────────────────────────────
describe('leaveBalances — built-in placement (bcf3c0ce)', () => {
  it('ignores a stored placement, lists a type stored as hidden, and tags the old default-hidden codes secondary', async () => {
    const { employmentId } = await hire();
    const primaryId = await leaveType('ANNUAL');
    const secondaryId = await leaveType('MARRIAGE');
    const storedPrimaryId = await leaveType(uniqCode(), { essPlacement: 'primary' }); // HR's old override: ignored
    const oldDefaultHiddenId = await leaveType('UNRECORDED');
    const storedHiddenId = await leaveType(uniqCode(), { visibleToEmployee: false }); // HR's old Hidden: ignored

    const rows = await leaveBalances(adminCtx(b), employmentId);
    const byId = new Map(rows.map((r) => [r.leaveTypeId, r]));

    expect(byId.get(primaryId)?.placement).toBe('primary');
    expect(byId.get(secondaryId)?.placement).toBe('secondary');
    expect(byId.get(storedPrimaryId)?.placement).toBe('secondary');
    expect(byId.get(oldDefaultHiddenId)?.placement).toBe('secondary');
    expect(byId.has(storedHiddenId), 'an eligible type stored as hidden now appears').toBe(true);
    expect(byId.get(storedHiddenId)?.placement).toBe('secondary');
    expect(rows.every((r) => r.placement !== 'hidden')).toBe(true);
  });

  it('a role-marked replacement type coded RL is primary, even over a stored Secondary', async () => {
    const { employmentId } = await hire();
    const id = await leaveType('RL', { role: 'replacement', essPlacement: 'secondary' });
    const rows = await leaveBalances(adminCtx(b), employmentId);
    const row = rows.find((r) => r.leaveTypeId === id);
    expect(row?.role).toBe('replacement');
    expect(row?.placement).toBe('primary');
  });

  it('a role-marked emergency type coded EL stored as hidden is listed, as a primary card', async () => {
    const { employmentId } = await hire();
    const id = await leaveType('EL', { role: 'emergency', visibleToEmployee: false });
    const rows = await leaveBalances(adminCtx(b), employmentId);
    expect(rows.find((r) => r.leaveTypeId === id)?.placement).toBe('primary');
  });

  it('an UNCLASSIFIED type coded RL resolves to its code default', async () => {
    const { employmentId } = await hire();
    const id = await leaveType('RL', { role: null });
    const rows = await leaveBalances(adminCtx(b), employmentId);
    expect(rows.find((r) => r.leaveTypeId === id)?.placement).toBe('secondary');
  });
});
