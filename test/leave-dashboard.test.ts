/**
 * Leave View Dashboard (feedback 6d78f373) — the employee /me Leave-tab redesign into PRIMARY summary cards +
 * SECONDARY collapsible groups, with sensitive/rarely-used types hidden. This build is PRESENTATION-ONLY (no
 * calc/entitlement/eligibility change); the numeric source (deriveBalanceRow), the placement resolution
 * (lib/leave-groups, exercised by leave-grouping-visibility.test.ts) and the side panel are reused as-is.
 *
 * What is NEW here and therefore tested:
 *   1. Partition + group assignment the card/group renderer relies on (pure lib/leave-groups):
 *      - PRIMARY_CODES ⇒ 'primary' (cards); else ⇒ 'secondary'. bcf3c0ce: nothing defaults to hidden.
 *      - resolveSecondaryGroup buckets secondary types into Family & Personal / Education / Other.
 *   2. bcf3c0ce (owner-approved plan) — the Request Leave dropdown is ELIGIBILITY ALONE: a type stored as
 *      hidden, closed to applications, or coded like the old default-hidden set is offered to every eligible
 *      employee; an ineligible type is still not offered.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { listEligibleLeaveTypesFor } from '../core/read';
import type { SessionContext } from '../db/client';
import {
  PRIMARY_CODES,
  SECONDARY_GROUPS,
  defaultPlacementForCode,
  resolvePlacement,
  resolveSecondaryGroup,
} from '../lib/leave-groups';
import {
  adminCtx,
  closeAll,
  createAppUser,
  migrateTestDb,
  owner,
  resetDb,
  seedBase,
  type Base,
} from './harness';

let b: Base;

function uniqCode(prefix = 'DASH'): string {
  return `${prefix}_${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`;
}

/** Insert an active, everyone-eligible, calendar-counted leave type (unique code ⇒ insert-only is safe). */
async function leaveType(
  code: string,
  opts: { essPlacement?: string | null; visibleToEmployee?: boolean | null; employeeCanApply?: boolean | null; eligibility?: Record<string, unknown> | null } = {},
): Promise<string> {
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
      employeeCanApply: opts.employeeCanApply ?? null,
      eligibility: opts.eligibility ?? null,
    })
    .returning({ id: schema.leaveType.id });
  return row.id;
}

async function hireEmployeeCtx(): Promise<{ ctx: SessionContext; employmentId: string }> {
  const { employmentId, personId } = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Dash', primaryEmail: `dash_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
  const userId = await createAppUser(b.tenantId, personId, 'employee');
  return { ctx: { tenantId: b.tenantId, userId, roles: ['employee'], personId }, employmentId };
}

describe('leave-groups — card / group partition (pure)', () => {
  it('PRIMARY_CODES resolve to primary cards; unknown codes fall to secondary', () => {
    for (const code of PRIMARY_CODES) {
      expect(defaultPlacementForCode(code)).toBe('primary');
      expect(resolvePlacement(code)).toBe('primary');
    }
    expect(resolvePlacement(uniqCode())).toBe('secondary');
  });

  it('bcf3c0ce — the old sensitive/rarely-used set is no longer hidden: it sits in a group', () => {
    for (const code of ['PROLONGED_ILLNESS_FULL', 'SUSPENSION_NOPAY', 'UNRECORDED', 'UNPAID_MEDICAL']) {
      expect(resolvePlacement(code)).toBe('secondary');
    }
  });

  it('resolveSecondaryGroup buckets into the three labelled groups (unknown ⇒ other)', () => {
    expect(resolveSecondaryGroup('MARRIAGE')).toBe('family_personal');
    expect(resolveSecondaryGroup('MATERNITY')).toBe('family_personal');
    expect(resolveSecondaryGroup('STUDY')).toBe('education');
    expect(resolveSecondaryGroup('EXAMINATION')).toBe('education');
    expect(resolveSecondaryGroup(uniqCode())).toBe('other');
    // every bucket is a declared group
    for (const g of ['family_personal', 'education', 'other'] as const) {
      expect(SECONDARY_GROUPS).toContain(g);
    }
  });
});

describe('Request Leave dropdown — eligibility alone (listEligibleLeaveTypesFor, bcf3c0ce)', () => {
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

  it('offers a type coded like the old default-hidden set, next to an ordinary one', async () => {
    const { ctx, employmentId } = await hireEmployeeCtx();
    const ordinary = await leaveType(uniqCode('ORD'));
    const oldHiddenByCode = await leaveType(`PROLONGED_ILLNESS_${randomUUID().slice(0, 8).toUpperCase()}`);

    const ids = new Set((await listEligibleLeaveTypesFor(ctx, employmentId)).map((t) => t.id));
    expect(ids.has(ordinary)).toBe(true);
    expect(ids.has(oldHiddenByCode)).toBe(true);
  });

  it('offers a type stored as hidden (visible_to_employee=false) or closed (employee_can_apply=false)', async () => {
    const { ctx, employmentId } = await hireEmployeeCtx();
    const storedHidden = await leaveType(uniqCode('FLAGHIDE'), { visibleToEmployee: false });
    const storedClosed = await leaveType(uniqCode('CLOSED'), { employeeCanApply: false });

    const ids = new Set((await listEligibleLeaveTypesFor(ctx, employmentId)).map((t) => t.id));
    expect(ids.has(storedHidden)).toBe(true);
    expect(ids.has(storedClosed)).toBe(true);
  });

  it('still does NOT offer a type the employee is not eligible for, whatever was stored', async () => {
    const { ctx, employmentId } = await hireEmployeeCtx();
    // Hired 2020-01-01: a 600-month minimum service is a rule they cannot meet today.
    const ineligible = await leaveType(uniqCode('LONGSVC'), { eligibility: { minServiceMonths: 600 }, visibleToEmployee: true });
    const ids = new Set((await listEligibleLeaveTypesFor(ctx, employmentId)).map((t) => t.id));
    expect(ids.has(ineligible)).toBe(false);
  });
});
