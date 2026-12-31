/**
 * RLS delete-gap audit (20 Dec 2026), Tier A — A1 to A10: only an HR administrator may run these deletes.
 *
 * Each table behind them has one FOR ALL policy whose admin term sits on WITH CHECK only, and PostgreSQL never
 * applies WITH CHECK to a DELETE. Until this change every one of these server actions opened with getSession() and
 * its service had no administrator check, so any signed-in employee could POST the delete.
 *
 * Pinned here:
 *   1. DB: an employee session is refused by every Tier A service, and the row (proven to exist first) is still
 *      there afterwards. A8 includes a shift's pay settings, which cd72cebb split in two saves: the overtime windows
 *      (replaceShiftOtWindows deletes the ones left out) and the premium (saveShiftPay). It also includes the only other
 *      thing that can happen to a window, its end date, whose rule is narrower: a group-wide administrator.
 *   2. DB: an HR administrator of another company is refused the company-scoped deletes (A5 logo, A6 labels).
 *   3. DB: an HR administrator's deletes still work.
 *   4. Source: every Tier A action opens with requireAdmin(), and every service checks before its transaction.
 *
 * Out of scope (owner questions 2 and 3 of the audit): restrictive FOR DELETE policies, and own-row deletes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import {
  createCostCenter,
  createDepartment,
  createPosition,
  deleteCostCenter,
  deleteDepartment,
  deleteLeaveType,
  deletePosition,
  removeCompanyLogo,
  setCompanyLogo,
} from '../core/admin';
import { createConfig, deleteConfig } from '../core/employee-id-config';
import { createClaimType, deleteClaimType } from '../core/claims';
import { deletePayComponent, upsertPayComponent } from '../core/pay-components';
import { createAttendanceRule, deleteAttendanceRule } from '../core/attendance-rule';
import { createShift, deleteShift, replaceShiftOtWindows, saveShiftPay } from '../core/roster';
import { acceptShiftWindowCompanies, acceptShiftWindowDifferences, endShiftWindows, startShiftWindowComparison } from '../core/shift-ot-window-retirement';
import { createCard, deleteCard } from '../core/dashboard-card-config';
import { deleteApprovalTemplate } from '../core/leave-approval-template';
import {
  ADMIN_DELETE_MESSAGE,
  AdminDeleteForbiddenError,
  COMPANY_ADMIN_DELETE_MESSAGE,
  SHIFT_PAY_ADMIN_MESSAGE,
  companyAdminQuery,
} from '../core/admin-delete-guard';
import {
  adminCtx,
  closeAll,
  createAppUser,
  harnessSnapshot,
  migrateTestDb,
  owner,
  resetDb,
  seedBase,
  type Base,
} from './harness';
import { createStoredTemplate } from './helpers/older-approval-sources';
import { seedShiftOtWindows, shiftOtWindowRows } from './helpers/shift-ot-windows';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const tag = () => randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();

let b: Base;
let employee: SessionContext;
let otherCompanyAdmin: SessionContext;

beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  const [p] = await owner.db
    .insert(schema.person)
    .values({ tenantId: b.tenantId, fullName: 'Fictional Tier A employee', primaryEmail: `tiera_${tag()}@example.test` })
    .returning({ id: schema.person.id });
  employee = {
    tenantId: b.tenantId,
    userId: await createAppUser(b.tenantId, p.id, 'employee'),
    personId: p.id,
    roles: ['employee'],
    grants: [{ role: 'employee', companyId: null }],
    entitlements: harnessSnapshot(b.tenantId),
  };
  // An HR administrator of a second, unrelated company in the same tenant.
  const [other] = await owner.db
    .insert(schema.company)
    .values({ tenantId: b.tenantId, legalName: 'Fictional Other Sdn Bhd' })
    .returning({ id: schema.company.id });
  otherCompanyAdmin = {
    tenantId: b.tenantId,
    userId: await createAppUser(b.tenantId, null, 'hr_admin'),
    roles: ['hr_admin'],
    grants: [{ role: 'hr_admin', companyId: other.id }],
    entitlements: harnessSnapshot(b.tenantId),
  };
});
afterAll(async () => {
  await closeAll();
});

/** Rows of `table` with this id, read as the owner (no row security). */
async function count(table: { id: unknown }, id: string): Promise<number> {
  const t = table as unknown as typeof schema.leaveType;
  return (await owner.db.select({ id: t.id }).from(t).where(eq(t.id, id))).length;
}

type Case = {
  name: string;
  table: { id: unknown };
  make: (a: SessionContext) => Promise<string>;
  remove: (ctx: SessionContext, id: string) => Promise<unknown>;
};

const cases: Case[] = [
  {
    name: 'A1 leave type',
    table: schema.leaveType,
    make: async () => {
      const [row] = await owner.db
        .insert(schema.leaveType)
        .values({ tenantId: b.tenantId, code: `TA${tag()}`, name: 'Fictional Tier A leave', paid: true })
        .returning({ id: schema.leaveType.id });
      return row.id;
    },
    remove: (ctx, id) => deleteLeaveType(ctx, { id }),
  },
  {
    name: 'A2 employee ID configuration',
    table: schema.employeeIdConfig,
    make: async (a) => {
      const prefix = `T${tag()}`;
      await createConfig(a, { companyId: null, prefix, startNumber: 1, numberLength: 4, increment: 1 });
      const [row] = await owner.db
        .select({ id: schema.employeeIdConfig.id })
        .from(schema.employeeIdConfig)
        .where(and(eq(schema.employeeIdConfig.tenantId, b.tenantId), eq(schema.employeeIdConfig.prefix, prefix)));
      return row.id;
    },
    remove: (ctx, id) => deleteConfig(ctx, { id }),
  },
  {
    name: 'A3 claim type',
    table: schema.claimType,
    make: async (a) =>
      (await createClaimType(a, { code: `TA${tag()}`, name: 'Fictional Tier A claim', defaultTaxable: false, requiresReceipt: false })).id,
    remove: (ctx, id) => deleteClaimType(ctx, id),
  },
  {
    name: 'A4 pay component',
    table: schema.payComponent,
    make: async (a) => {
      const code = `TA${tag()}`;
      await upsertPayComponent(a, {
        label: 'Fictional Tier A allowance', code, name: 'Fictional Tier A allowance', kind: 'allowance',
        includedInEpf: false, includedInSocsoEis: false, includedInPcb: true, includedInHrdfBase: false,
        isNonPayable: false, prorates: true,
      });
      const [row] = await owner.db
        .select({ id: schema.payComponent.id })
        .from(schema.payComponent)
        .where(and(eq(schema.payComponent.tenantId, b.tenantId), eq(schema.payComponent.code, code)));
      return row.id;
    },
    remove: (ctx, id) => deletePayComponent(ctx, id),
  },
  {
    name: 'A6 department',
    table: schema.department,
    make: async (a) => (await createDepartment(a, { companyId: b.companyId, name: `Fictional Tier A dept ${tag()}` })).id,
    remove: (ctx, id) => deleteDepartment(ctx, { id }),
  },
  {
    name: 'A6 position',
    table: schema.position,
    make: async (a) => (await createPosition(a, { companyId: b.companyId, title: `Fictional Tier A position ${tag()}` })).id,
    remove: (ctx, id) => deletePosition(ctx, { id }),
  },
  {
    name: 'A6 cost centre',
    table: schema.costCenter,
    make: async (a) => {
      const t = tag();
      return (await createCostCenter(a, { companyId: b.companyId, code: `TA_${t}`, name: `Fictional Tier A cost ${t}` })).id;
    },
    remove: (ctx, id) => deleteCostCenter(ctx, { id }),
  },
  {
    name: 'A7 Schedule Group',
    table: schema.attendanceRule,
    make: async (a) =>
      (await createAttendanceRule(a, {
        name: `Fictional Tier A group ${tag()}`, status: 'active',
        lateGracePeriodMinutes: 5, lateAfterMinutes: 0, lateDeductMinutes: 0, includeGraceInLateness: false,
        earlyGracePeriodMinutes: 0, earlyAfterMinutes: 0, earlyDeductMinutes: 0, includeGraceInEarlyOut: false,
        applyToEarlyOt: false, otRows: [],
      })).id,
    remove: (ctx, id) => deleteAttendanceRule(ctx, { ruleId: id }),
  },
  {
    name: 'A8 shift',
    table: schema.shift,
    make: async (a) =>
      (await createShift(a, {
        companyId: b.companyId, name: `Fictional Tier A shift ${tag()}`, code: `TA${tag()}`,
        startTime: '09:00', endTime: '18:00', weeklyPattern: [1, 2, 3, 4, 5],
      })).id,
    remove: (ctx, id) => deleteShift(ctx, { shiftId: id }),
  },
  {
    name: 'A9 dashboard card',
    table: schema.dashboardCardConfig,
    make: async (a) => (await createCard(a, { cardKey: `tierA${tag()}`, name: 'Fictional Tier A card', displayOrder: 9 })).id,
    remove: (ctx, id) => deleteCard(ctx, { id }),
  },
  {
    name: 'A10 leave approval template',
    table: schema.leaveApprovalTemplate,
    make: async (a) => (await createStoredTemplate(a, { name: `Fictional Tier A template ${tag()}`, levels: ['hr_admin'] })).id,
    remove: (ctx, id) => deleteApprovalTemplate(ctx, id),
  },
];

describe('an employee cannot run a Tier A delete', () => {
  it.each(cases)('$name: refused, and the row is still there', async ({ table, make, remove }) => {
    const id = await make(adminCtx(b));
    expect(await count(table, id)).toBe(1);
    const refused = remove(employee, id);
    await expect(refused).rejects.toBeInstanceOf(AdminDeleteForbiddenError);
    await expect(remove(employee, id)).rejects.toThrow(ADMIN_DELETE_MESSAGE);
    expect(await count(table, id)).toBe(1);
  });

  it('A5 company logo: refused, and the logo is still there', async () => {
    await setCompanyLogo(adminCtx(b), { companyId: b.companyId, content: PNG, fileName: 'logo.png', mimeType: 'image/png', sizeBytes: PNG.byteLength });
    const logos = () => owner.db.select({ id: schema.companyLogo.id }).from(schema.companyLogo).where(eq(schema.companyLogo.companyId, b.companyId));
    expect(await logos()).toHaveLength(1);
    await expect(removeCompanyLogo(employee, { companyId: b.companyId })).rejects.toThrow(ADMIN_DELETE_MESSAGE);
    expect(await logos()).toHaveLength(1);
  });

  it("A8 shift pay: refused replacing a shift's overtime windows, and the windows are still there", async () => {
    const a = adminCtx(b);
    const shiftId = await cases.find((c) => c.name === 'A8 shift')!.make(a);
    const [before, after] = await seedShiftOtWindows(b.tenantId, shiftId, [
      { label: 'Before work', startTime: '07:00', endTime: '09:00' }, { label: 'After work', startTime: '18:00', endTime: '20:00' }]);
    const windows = await shiftOtWindowRows(shiftId);
    expect(windows).toHaveLength(2);
    // Leaving one out deletes it; the other is kept as it is.
    const kept = { shiftId, windows: [{ id: after.id, label: 'After work', startTime: '18:00', endTime: '20:00' }] };
    await expect(replaceShiftOtWindows(employee, kept)).rejects.toBeInstanceOf(AdminDeleteForbiddenError);
    await expect(replaceShiftOtWindows(employee, kept)).rejects.toThrow(SHIFT_PAY_ADMIN_MESSAGE);
    expect(await shiftOtWindowRows(shiftId)).toEqual(windows);
    // The same save by an administrator does delete it, so the refusal above is what kept it.
    await replaceShiftOtWindows(a, kept);
    expect((await shiftOtWindowRows(shiftId)).map((row) => row.id)).toEqual([after.id]);
    expect(await count(schema.shiftOtWindow, before.id)).toBe(0);
  });

  it('A8 shift premium: refused changing or clearing it, and it is still there', async () => {
    const a = adminCtx(b);
    const shiftId = await cases.find((c) => c.name === 'A8 shift')!.make(a);
    const premium = async () => (await owner.db.select({ value: schema.shift.differential }).from(schema.shift).where(eq(schema.shift.id, shiftId)))[0].value;
    await saveShiftPay(a, { shiftId, differential: { kind: 'flat_per_shift', value: 20 }, confirmClear: false });
    expect(await premium()).toEqual({ kind: 'flat_per_shift', value: 20 });
    await expect(saveShiftPay(employee, { shiftId, differential: null, confirmClear: true })).rejects.toThrow(SHIFT_PAY_ADMIN_MESSAGE);
    await expect(saveShiftPay(employee, { shiftId, differential: { kind: 'flat_per_shift', value: 90 }, confirmClear: false })).rejects.toThrow(SHIFT_PAY_ADMIN_MESSAGE);
    expect(await premium()).toEqual({ kind: 'flat_per_shift', value: 20 });
  });

  it('A8 end date of the overtime windows: refused to an employee and to an administrator of one company', async () => {
    const shiftId = await cases.find((c) => c.name === 'A8 shift')!.make(adminCtx(b));
    await seedShiftOtWindows(b.tenantId, shiftId, [{ label: 'After work', startTime: '18:00', endTime: '20:00' }]);
    const windows = await shiftOtWindowRows(shiftId);
    const comparisonId = randomUUID(), reason = 'Fictional reason';
    for (const ctx of [employee, otherCompanyAdmin]) {
      for (const attempt of [
        () => startShiftWindowComparison(ctx, { shiftId }),
        () => acceptShiftWindowDifferences(ctx, { shiftId, comparisonId, employmentIds: [randomUUID()], reason }),
        () => acceptShiftWindowCompanies(ctx, { shiftId, comparisonId, companyIds: [b.companyId], reason }),
        () => endShiftWindows(ctx, { shiftId, comparisonId, retiredFrom: '2999-01-01' }),
      ]) await expect(attempt()).rejects.toMatchObject({ code: 'notAllowed' });
    }
    expect(await shiftOtWindowRows(shiftId)).toEqual(windows);
    expect(await owner.db.$count(schema.shiftOtWindowComparison)).toBe(0);
  });
});

describe("an HR administrator of another company cannot delete this company's rows", () => {
  it.each(cases.filter((c) => c.name.startsWith('A6')))('$name: refused, and the row is still there', async ({ table, make, remove }) => {
    const id = await make(adminCtx(b));
    await expect(remove(otherCompanyAdmin, id)).rejects.toThrow(COMPANY_ADMIN_DELETE_MESSAGE);
    expect(await count(table, id)).toBe(1);
  });

  it('A5 company logo: refused, and the logo is still there', async () => {
    await setCompanyLogo(adminCtx(b), { companyId: b.companyId, content: PNG, fileName: 'logo.png', mimeType: 'image/png', sizeBytes: PNG.byteLength });
    await expect(removeCompanyLogo(otherCompanyAdmin, { companyId: b.companyId })).rejects.toThrow(COMPANY_ADMIN_DELETE_MESSAGE);
    expect(await owner.db.select({ id: schema.companyLogo.id }).from(schema.companyLogo).where(eq(schema.companyLogo.companyId, b.companyId))).toHaveLength(1);
  });
});

describe('an HR administrator can still delete', () => {
  it.each(cases)('$name: deleted', async ({ table, make, remove }) => {
    const a = adminCtx(b);
    const id = await make(a);
    expect(await count(table, id)).toBe(1);
    await remove(a, id);
    expect(await count(table, id)).toBe(0);
  });

  it('A5 company logo: removed', async () => {
    const a = adminCtx(b);
    await setCompanyLogo(a, { companyId: b.companyId, content: PNG, fileName: 'logo.png', mimeType: 'image/png', sizeBytes: PNG.byteLength });
    await removeCompanyLogo(a, { companyId: b.companyId });
    expect(await owner.db.select({ id: schema.companyLogo.id }).from(schema.companyLogo).where(eq(schema.companyLogo.companyId, b.companyId))).toHaveLength(0);
  });

  // cd72cebb: the last window is no longer deleted by a save. It ends on a date, after a check of the closed months.
  it('A8 shift pay: deletes an overtime window, but never the last one, and clears the premium', async () => {
    const a = adminCtx(b);
    const shiftId = await cases.find((c) => c.name === 'A8 shift')!.make(a);
    const [, after] = await seedShiftOtWindows(b.tenantId, shiftId, [
      { label: 'Before work', startTime: '07:00', endTime: '09:00' }, { label: 'After work', startTime: '18:00', endTime: '20:00' }]);
    await saveShiftPay(a, { shiftId, differential: { kind: 'flat_per_shift', value: 20 }, confirmClear: false });
    await replaceShiftOtWindows(a, { shiftId, windows: [{ id: after.id, label: 'After work', startTime: '18:00', endTime: '20:00' }] });
    expect((await shiftOtWindowRows(shiftId)).map((row) => row.id)).toEqual([after.id]);
    await expect(replaceShiftOtWindows(a, { shiftId, windows: [] })).rejects.toMatchObject({ code: 'lastWindow' });
    await saveShiftPay(a, { shiftId, differential: null, confirmClear: true });
    expect(await owner.db.select({ value: schema.shift.differential }).from(schema.shift).where(eq(schema.shift.id, shiftId))).toEqual([{ value: null }]);
    expect(await shiftOtWindowRows(shiftId)).toHaveLength(1);
  });
});

describe('the company check is app.is_admin_for, read set-based', () => {
  it('lets an administrator of the parent company delete a subsidiary\'s department', async () => {
    const [child] = await owner.db
      .insert(schema.company)
      .values({ tenantId: b.tenantId, legalName: 'Fictional Tier A Child Sdn Bhd', parentCompanyId: b.companyId })
      .returning({ id: schema.company.id });
    const parentAdmin: SessionContext = { ...otherCompanyAdmin, grants: [{ role: 'hr_admin', companyId: b.companyId }] };
    const { id } = await createDepartment(adminCtx(b), { companyId: child.id, name: `Fictional Tier A child dept ${tag()}` });
    await expect(deleteDepartment(otherCompanyAdmin, { id })).rejects.toThrow(COMPANY_ADMIN_DELETE_MESSAGE);
    expect(await count(schema.department, id)).toBe(1);
    await deleteDepartment(parentAdmin, { id });
    expect(await count(schema.department, id)).toBe(0);
  });

  it('gives the same answer as app.is_admin_for for every grant shape and company', async () => {
    const [root] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Tier A Root' }).returning({ id: schema.company.id });
    await owner.db.update(schema.company).set({ parentCompanyId: root.id }).where(eq(schema.company.id, b.companyId));
    const [child] = await owner.db
      .insert(schema.company)
      .values({ tenantId: b.tenantId, legalName: 'Fictional Tier A Grandchild', parentCompanyId: b.companyId })
      .returning({ id: schema.company.id });
    const other = otherCompanyAdmin.grants![0].companyId!;
    const companies = [root.id, b.companyId, child.id, other];
    const shapes: SessionContext['grants'][] = [
      [{ role: 'hr_admin', companyId: null }],
      [{ role: 'super_admin', companyId: null }],
      [{ role: 'hr_admin', companyId: root.id }],
      [{ role: 'hr_admin', companyId: b.companyId }],
      [{ role: 'super_admin', companyId: child.id }],
      [{ role: 'hr_admin', companyId: other }],
      [{ role: 'employee', companyId: null }],
      [{ role: 'manager', companyId: b.companyId }, { role: 'hr_admin', companyId: other }],
    ];
    let compared = 0;
    for (const grants of shapes) {
      const ctx: SessionContext = { ...otherCompanyAdmin, roles: [...new Set(grants!.map((g) => g.role))], grants };
      const answers = await withTenant(ctx, async (tx) => {
        const out: [boolean, boolean][] = [];
        for (const companyId of companies) {
          const [mine] = await tx.execute<{ ok: boolean }>(companyAdminQuery(companyId));
          const [theirs] = await tx.execute<{ ok: boolean }>(sql`select app.is_admin_for(${companyId}::uuid) as ok`);
          out.push([mine.ok, theirs.ok]);
        }
        return out;
      });
      for (const [mine, theirs] of answers) {
        expect(mine, JSON.stringify(grants)).toBe(theirs);
        compared++;
      }
    }
    expect(compared).toBe(shapes.length * companies.length);
    // Both answers occur, so the comparison is not vacuous.
    const any = await withTenant({ ...otherCompanyAdmin, grants: [{ role: 'hr_admin', companyId: b.companyId }] }, async (tx) => {
      const [yes] = await tx.execute<{ ok: boolean }>(companyAdminQuery(child.id));
      const [no] = await tx.execute<{ ok: boolean }>(companyAdminQuery(root.id));
      return [yes.ok, no.ok];
    });
    expect(any).toEqual([true, false]);
  });
});

/** The text of one top-level function, from its declaration to its first closing brace in column 0. */
function body(src: string, declaration: string): string {
  const start = src.indexOf(declaration);
  expect(start, `${declaration} exists`).toBeGreaterThan(-1);
  expect(src.indexOf(declaration, start + 1), `${declaration} is unique`).toBe(-1);
  const rest = src.slice(start + declaration.length);
  const end = rest.indexOf('\n}');
  expect(end, `${declaration} closes`).toBeGreaterThan(-1);
  return declaration + rest.slice(0, end + 2);
}

describe('source: every Tier A path checks the administrator', () => {
  const actions: [string, string[]][] = [
    ['app/admin/actions.ts', ['deleteLeaveTypeAction', 'removeCompanyLogoAction', 'deleteDepartmentAction', 'deletePositionAction', 'deleteCostCenterAction']],
    ['app/admin/settings/actions.ts', ['deleteDepartmentAction', 'deletePositionAction', 'deleteCostCenterAction']],
    ['app/admin/settings/employee-id/actions.ts', ['deleteConfigAction']],
    ['app/admin/claims/actions.ts', ['deleteClaimTypeAction']],
    ['app/admin/pay-components/actions.ts', ['deleteComponentAction']],
    ['app/admin/attendance-policy/rule-actions.ts', ['deleteAttendanceRuleAction']],
    ['app/admin/attendance/shift-actions.ts', ['deleteShiftAction', 'saveShiftPayAction']],
    ['app/admin/attendance/[shiftId]/overtime-windows/actions.ts', ['saveShiftWindowsAction', 'startShiftWindowCheckAction', 'acceptShiftWindowDifferencesAction', 'acceptShiftWindowCompaniesAction', 'endShiftWindowsAction']],
    ['app/admin/settings/dashboard/actions.ts', ['deleteCardAction']],
    ['app/admin/leave-approval/actions.ts', ['deleteApprovalTemplateAction']],
  ];
  it.each(actions)('%s: each Tier A action opens with requireAdmin()', (file, names) => {
    const src = read(file);
    for (const name of names) {
      const text = body(src, `export async function ${name}(`);
      expect(text.match(/const s = await (\w+)\(\);/)?.[1], `${file} ${name}`).toBe('requireAdmin');
      expect(text, name).not.toMatch(/await getSession\(/);
    }
  });

  const services: [string, string, string][] = [
    ['core/admin.ts', 'export async function deleteLeaveType(', 'assertAdminDelete(ctx);'],
    ['core/admin.ts', 'export async function removeCompanyLogo(', 'assertAdminDelete(ctx);'],
    ['core/admin.ts', 'export async function deleteDepartment(', 'assertAdminDelete(ctx);'],
    ['core/admin.ts', 'export async function deletePosition(', 'assertAdminDelete(ctx);'],
    ['core/admin.ts', 'export async function deleteCostCenter(', 'assertAdminDelete(ctx);'],
    ['core/employee-id-config.ts', 'export async function deleteConfig(', 'assertAdminDelete(ctx);'],
    ['core/claims.ts', 'export async function deleteClaimType(', 'assertAdminDelete(ctx);'],
    ['core/pay-components.ts', 'export async function deletePayComponent(', 'assertAdminDelete(ctx);'],
    ['core/attendance-rule.ts', 'export async function deleteAttendanceRule(', 'assertAdminDelete(ctx);'],
    ['core/roster.ts', 'export async function deleteShift(', 'assertAdminDelete(ctx);'],
    ['core/roster.ts', 'export async function saveShiftPay(', 'assertAdminDelete(ctx, SHIFT_PAY_ADMIN_MESSAGE);'],
    ['core/roster.ts', 'export async function replaceShiftOtWindows(', 'assertAdminDelete(ctx, SHIFT_PAY_ADMIN_MESSAGE);'],
    ['core/dashboard-card-config.ts', 'export async function deleteCard(', 'assertAdminDelete(ctx);'],
    ['core/leave-approval-template.ts', 'export async function deleteApprovalTemplate(', 'assertAdminDelete(ctx);'],
  ];
  it.each(services)('%s %s checks the administrator before its transaction', (file, declaration, check) => {
    const text = body(read(file), declaration);
    const at = text.indexOf(check);
    expect(at, `${declaration} checks`).toBeGreaterThan(-1);
    expect(at, `${declaration} checks before withTenant`).toBeLessThan(text.indexOf('withTenant('));
  });

  it.each(['startShiftWindowComparison', 'acceptShiftWindowDifferences', 'acceptShiftWindowCompanies', 'endShiftWindows'])(
    'core/shift-ot-window-retirement.ts %s asks for a group-wide administrator before its transaction', (name) => {
      const text = body(read('core/shift-ot-window-retirement.ts'), `export async function ${name}(`);
      const at = text.indexOf("if (!mayEndShiftWindows(ctx)) refuse('notAllowed');"), transaction = text.indexOf('withAttendanceTenant(');
      expect(at, `${name} checks`).toBeGreaterThan(-1);
      expect(transaction, `${name} has a transaction`).toBeGreaterThan(-1);
      expect(at, `${name} checks first`).toBeLessThan(transaction);
    });

  it('the company-scoped deletes also check the row company inside the transaction, with no per-row access function', () => {
    const core = read('core/admin.ts');
    for (const declaration of ['export async function removeCompanyLogo(', 'export async function deleteDepartment(', 'export async function deletePosition(', 'export async function deleteCostCenter(']) {
      const text = body(core, declaration);
      const at = text.indexOf('await assertAdminForCompanyTx(tx, ');
      expect(at, declaration).toBeGreaterThan(text.indexOf('withTenant('));
      expect(at, `${declaration} checks before it deletes`).toBeLessThan(text.indexOf('.delete('));
    }
    const guard = read('core/admin-delete-guard.ts');
    expect(guard).toContain('from app.current_grants() as g');
    expect(guard).toContain('app.is_company_descendant(${companyId}::uuid, g.company_id)');
    expect(guard).not.toMatch(/app\.(is_admin_for|admin_company_ids|can_admin_payroll_for|has_role_for)\s*\(/);
  });

  it("the shift delete's comment no longer claims row security gates it", () => {
    expect(read('core/roster.ts')).not.toContain('RLS (migration 0075: is_admin_for(company_id)) gates who may delete');
  });
});
