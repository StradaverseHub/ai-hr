/** core/organisation-options.ts: the Movement form's destination lists read once for all companies and split per
 * company equal, row for row and in order, what the per-company readers return (3 Dec 2026 New Movement fix). */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';

import * as schema from '../db/schema';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { createBusinessUnit, createDepartment, createPosition } from '../core/admin';
import { createLocation } from '../core/location';
import { assignLabelToCompanies, setLabelGlobal } from '../core/system-labels';
import { readOrganisationOptions, readOrganisationOptionsByCompany } from '../core/organisation-options';

let b: Base;

async function company(name: string): Promise<string> {
  const [row] = await owner.db
    .insert(schema.company)
    .values({ tenantId: b.tenantId, legalName: name, country: 'MY', currency: 'MYR' })
    .returning({ id: schema.company.id });
  return row.id;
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

describe('organisation options for many companies', () => {
  it('splits one read per list into exactly the per-company lists, global, shared and own labels included', async () => {
    const a = adminCtx(b);
    const coB = await company('Options Co B Sdn Bhd');
    const coC = await company('Options Co C Sdn Bhd');
    const missing = randomUUID();

    const groupDept = await createDepartment(a, { companyId: coB, name: 'Group Finance' });
    await setLabelGlobal(a, { kind: 'department', labelId: groupDept.id, isGlobal: true });
    const sharedDept = await createDepartment(a, { companyId: coC, name: 'Shared Operations' });
    await assignLabelToCompanies(a, { kind: 'department', labelId: sharedDept.id, companyIds: [coB] });
    const cDept = await createDepartment(a, { companyId: coC, name: 'C Workshop' });
    const groupPosition = await createPosition(a, { companyId: coC, title: 'Group Auditor' });
    await setLabelGlobal(a, { kind: 'position', labelId: groupPosition.id, isGlobal: true });
    const bPosition = await createPosition(a, { companyId: coB, title: 'B Supervisor' });
    const cUnit = await createBusinessUnit(a, { companyId: coC, code: 'CRET', name: 'C Retail' });
    await createLocation(a, { companyId: coB, code: 'B01', name: 'B Branch' });
    await createLocation(a, { companyId: coC, code: 'C01', name: 'C Branch' });
    await createLocation(a, { companyId: coC, code: 'C02', name: 'C Depot' });

    const ids = [b.companyId, coB, coC, missing];
    const split = await readOrganisationOptionsByCompany(a, ids);
    expect([...split.keys()]).toEqual(ids);
    for (const id of ids) expect(split.get(id), id).toEqual(await readOrganisationOptions(a, id));

    // Independent expectations, so equality with an empty or wrong per-company read cannot pass unnoticed.
    const names = (id: string) => {
      const [deps, poss, bus, locs] = split.get(id)!;
      return {
        deps: deps.map(d => d.name),
        poss: poss.map(p => p.title),
        bus: bus.map(u => u.name),
        locs: locs.map(l => l.code),
      };
    };
    expect(names(coB).deps).toEqual(expect.arrayContaining(['Group Finance', 'Shared Operations']));
    expect(names(coB).deps).not.toContain('C Workshop');
    expect(names(coC).deps).toEqual(expect.arrayContaining(['Group Finance', 'Shared Operations', 'C Workshop']));
    expect(names(b.companyId).deps).toContain('Group Finance');
    expect(names(b.companyId).deps).not.toContain('Shared Operations');
    expect(names(coB).poss).toEqual(expect.arrayContaining(['Group Auditor', 'B Supervisor']));
    expect(names(coC).poss).toContain('Group Auditor');
    expect(names(coC).poss).not.toContain('B Supervisor');
    expect(names(coC).bus).toContain('C Retail');
    expect(names(coB).bus).not.toContain('C Retail');
    expect(names(coB).locs).toEqual(['B01']);
    expect(names(coC).locs).toEqual(['C01', 'C02']);
    expect(split.get(missing)).toEqual([[], [], [], []]);
    expect(cDept.id && bPosition.id && cUnit.id).toBeTruthy();
  });

  it('returns nothing and reads nothing for no companies', async () => {
    expect((await readOrganisationOptionsByCompany(adminCtx(b), [])).size).toBe(0);
  });
});
