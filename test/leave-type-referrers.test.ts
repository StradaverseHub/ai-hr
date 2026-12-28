/**
 * 1ae7f3ab + 4fdb69b2, and a32e894e revision 4 — WHAT REFERENCES A LEAVE TYPE IS DECLARED ONCE, AND THE DECLARATION IS
 * THE DATABASE'S, NOT SOMEBODY'S MEMORY.
 *
 * `deleteLeaveType` once counted five tables, the list's Delete button three, and the database carried twelve foreign
 * keys, so Delete was offered on types Postgres would refuse and the admin got a raw 23503. Every hand-written list since
 * has missed a table. So this file holds core/leave-type-refs.ts to the live schema, in both directions:
 *
 *  · every foreign key to leave_type is declared, and every column that names a leave type WITHOUT a foreign key too
 *    (benefit_period_snapshot, which no constraint would stop a delete from orphaning);
 *  · every `history` table is one the database's own answer (app.leave_type_record_kinds, migration 10540) reads, proved
 *    one row at a time, and that answer reads no other table.
 *
 * A new table that names a leave type fails here until somebody decides what deleting should do about it. That decision
 * cannot be defaulted: guessing `config` would delete data, guessing `history` would make types undeletable. **Do not
 * widen this test to make it pass.** Declaring the new row, and adding it to the database's answer when it is history, IS
 * the fix. What the rule does with the answers is test/a32e894e-leave-type-delete-rule.test.ts.
 */
import { sql } from 'drizzle-orm';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import * as schema from '../db/schema';
import { withTenant } from '../db/client';
import { createEntitlementTemplate } from '../core/entitlement-template';
import { hireEmployee } from '../core/org';
import { LEAVE_TYPE_REFERRERS, configReferrers, historyReferrers } from '../core/leave-type-refs';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
/** An employment to hang history rows off — Base does not carry one. */
let employmentId: string;
let personId: string;

beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  ({ employmentId, personId } = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Referrer Fixture', primaryEmail: `ref_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    positionId: b.positionId,
    costCenterId: b.costCenterId,
    employmentType: 'full_time',
    hiredOn: '2026-01-01',
  }));
});
afterAll(async () => {
  await closeAll();
});

/** A bare leave type, so a test chooses exactly which references it carries. leave_type_code_shape (0031) wants capitals. */
async function makeType(): Promise<string> {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: `FIC${randomUUID().slice(0, 6).toUpperCase()}`, name: `Fictional Leave ${randomUUID().slice(0, 6)}`, paid: true })
    .returning({ id: schema.leaveType.id });
  return row.id;
}

describe('the declared referrer set matches the live schema', () => {
  it('declares EXACTLY the foreign keys the database carries to leave_type', async () => {
    // The column that names the leave type is the one the key pairs with leave_type.id. A key that names the tenant as well
    // (leave_type_reason, migration 10930) also has a tenant_id column, which names no leave type.
    const rows = (await owner.db.execute(sql`
      select referrer.relname::text as table_name, own.attname::text as column_name
        from pg_catalog.pg_constraint fk
        join pg_catalog.pg_class referrer on referrer.oid = fk.conrelid
        cross join lateral unnest(fk.conkey, fk.confkey) as pair(own_key, type_key)
        join pg_catalog.pg_attribute own on own.attrelid = fk.conrelid and own.attnum = pair.own_key
        join pg_catalog.pg_attribute named on named.attrelid = fk.confrelid and named.attnum = pair.type_key
       where fk.contype = 'f' and fk.confrelid = 'public.leave_type'::regclass and named.attname = 'id'
    `)) as unknown as { table_name: string; column_name: string }[];
    const keys = (await owner.db.execute(sql`
      select count(*)::int as n from pg_catalog.pg_constraint where contype = 'f' and confrelid = 'public.leave_type'::regclass
    `)) as unknown as { n: number }[];
    expect(rows.length, 'every foreign key to leave_type names the type by its id, so none is left out').toBe(keys[0].n);

    const live = [...new Set(rows.map((r) => `${r.table_name}.${r.column_name}`))].sort();
    // Referrers without a foreign key say so: through the template lineage, or a bare column (the next test's).
    const declared = LEAVE_TYPE_REFERRERS.filter((r) => !r.viaTemplateLineage && !r.noForeignKey)
      .map((r) => `${r.table}.${r.column}`)
      .sort();

    // Both directions matter. Missing => a delete that fails at the last moment (the reported bug).
    // Extra   => a cascade aimed at a table that no longer references the type, e.g. after release three
    //            of 6e9a126e drops leave_policy.
    expect(declared, 'core/leave-type-refs.ts must declare every FK to leave_type, and no others').toEqual(
      live,
    );
  });

  it('declares EXACTLY the columns that name a leave type and have no foreign key', async () => {
    const rows = (await owner.db.execute(sql`
      select c.relname::text as table_name, a.attname::text as column_name
        from pg_catalog.pg_attribute a
        join pg_catalog.pg_class c on c.oid = a.attrelid and c.relkind in ('r', 'p')
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
       where a.attnum > 0 and not a.attisdropped and a.atttypid = 'uuid'::regtype and a.attname like '%leave_type_id'
         and not exists (select 1 from pg_catalog.pg_constraint fk
                          where fk.conrelid = c.oid and fk.contype = 'f' and a.attnum = any(fk.conkey)
                            and fk.confrelid = 'public.leave_type'::regclass)
    `)) as unknown as { table_name: string; column_name: string }[];
    const live = rows.map((r) => `${r.table_name}.${r.column_name}`).sort();
    expect(live, 'positive control: the query finds the one table known to have no foreign key').toContain('benefit_period_snapshot.leave_type_id');
    expect(LEAVE_TYPE_REFERRERS.filter((r) => r.noForeignKey).map((r) => `${r.table}.${r.column}`).sort()).toEqual(live);
  });

  it('includes leave_generation_run_item — the twelfth referrer every written list had missed', () => {
    const declared = LEAVE_TYPE_REFERRERS.map((r) => r.table);
    expect(declared).toContain('leave_generation_run_item');
  });

  it('leaves to the database exactly the tables whose key is ON DELETE CASCADE, and only settings', async () => {
    // One declared and not so in the database would strand its rows; one so in the database and not declared would lose rows in
    // silence, history included.
    const rows = (await owner.db.execute(sql`
      select fk.conrelid::regclass::text as table_name from pg_catalog.pg_constraint fk
       where fk.contype = 'f' and fk.confrelid = 'public.leave_type'::regclass and fk.confdeltype = 'c'
    `)) as unknown as { table_name: string }[];
    const declared = LEAVE_TYPE_REFERRERS.filter((r) => r.onDeleteCascade);
    expect(declared.map((r) => r.table).sort()).toEqual(rows.map((r) => r.table_name).sort());
    expect(declared.map((r) => r.disposition)).toEqual(declared.map(() => 'config'));
  });

  it('gives every referrer a disposition and a reason', () => {
    for (const r of LEAVE_TYPE_REFERRERS) {
      expect(['history', 'config', 'configVersions', 'self'], `${r.table}.${r.column}`).toContain(r.disposition);
      expect(r.note.length, `${r.table} must say WHY it carries its disposition`).toBeGreaterThan(20);
    }
  });

  it('nothing references the tables the cascade deletes, so it needs no second level', async () => {
    // The cascade removes config rows and then the leave type. If any of those config tables were
    // themselves referenced by something else, the delete would abort on a nested foreign-key violation —
    // which is the SAME raw 23503 at the admin that these two items exist to remove, just one level down.
    // Verified against the live schema rather than assumed, and pinned here so a future table that hangs
    // off (say) leave_policy has to be dealt with deliberately.
    const cascaded = configReferrers()
      .filter((r) => !r.viaTemplateLineage)
      .map((r) => r.table);
    // This guard needs table edges, not expanded information_schema column/privilege views.
    // OID joins also identify the actual relationship when constraint names are reused.
    const foreignKeys = sql`
      select referenced.relname::text as referenced, referrer.relname::text as referrer
      from pg_catalog.pg_constraint fk
      join pg_catalog.pg_class referrer on referrer.oid = fk.conrelid
      join pg_catalog.pg_class referenced on referenced.oid = fk.confrelid
      where fk.contype = 'f' and referrer.relname <> referenced.relname
    `;
    type TableEdge = { referenced: string; referrer: string };
    const offendersIn = (rows: TableEdge[]) => rows.filter(
      (r) => cascaded.includes(r.referenced) && !cascaded.includes(r.referrer),
    );
    const rows = await owner.db.execute(foreignKeys);
    expect(
      offendersIn(rows as unknown as TableEdge[]).map((o) => `${o.referrer} -> ${o.referenced}`),
      'a table now references one the cascade deletes; deleting it would raise a nested FK error',
    ).toEqual([]);

    // Positive control: an empty or incorrectly joined catalogue must not pass this guard.
    // Create/drop the row-free probe in one transaction; failure rolls the DDL back.
    // A TEMP table cannot reference the permanent entitlement table in PostgreSQL.
    expect(cascaded).toContain('entitlement_template');
    const probe = `b3_fk_probe_${randomUUID().replaceAll('-', '')}`;
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`
        create table ${sql.identifier(probe)} (
          template_id uuid references entitlement_template(id)
        )
      `);
      const controlled = await tx.execute(foreignKeys);
      expect(offendersIn(controlled as unknown as TableEdge[]).map((o) => `${o.referrer} -> ${o.referenced}`))
        .toContain(`${probe} -> entitlement_template`);
      await tx.execute(sql`drop table ${sql.identifier(probe)}`);
    });
  });

  it('never cascades a table that holds leave people took', () => {
    const cascaded = configReferrers().map((r) => r.table);
    for (const historyTable of ['leave_request', 'leave_ledger', 'leave_encashment_snapshot', 'benefit_period_snapshot']) {
      expect(cascaded, `${historyTable} must never be cascaded`).not.toContain(historyTable);
    }
  });
});

describe('app.leave_type_record_kinds answers for exactly the declared history tables', () => {
  /** One row in ONE history table, written as the owner. Every declared history table needs a line here. */
  const rowIn: Record<string, (leaveTypeId: string) => Promise<unknown>> = {
    leave_request: (leaveTypeId) =>
      owner.db.insert(schema.leaveRequest).values({
        tenantId: b.tenantId, employmentId, leaveTypeId, startDate: '2026-01-05', endDate: '2026-01-05', days: '1.00', status: 'cancelled',
      }),
    leave_ledger: (leaveTypeId) =>
      owner.db.insert(schema.leaveLedger).values({
        tenantId: b.tenantId, employmentId, leaveTypeId, entryType: 'adjustment', days: '1.00', effectiveOn: '2026-01-05', reason: 'fictional',
      }),
    leave_encashment_snapshot: async (leaveTypeId) => {
      const [resignation] = await owner.db
        .insert(schema.resignationRequest)
        .values({ tenantId: b.tenantId, employmentId, personId, lastWorkingDay: '2026-03-31' })
        .returning({ id: schema.resignationRequest.id });
      await owner.db.insert(schema.leaveEncashmentSnapshot).values({
        tenantId: b.tenantId, employmentId, resignationRequestId: resignation.id, leaveTypeId,
        balanceDays: '1.00', encashableDays: '1.00', calculatedAsOf: '2026-03-31',
      });
    },
    leave_entitlement_recalc_audit: (leaveTypeId) =>
      owner.db.insert(schema.leaveEntitlementRecalcAudit).values({
        tenantId: b.tenantId, employmentId, leaveTypeId, previousEntitlement: '1.00', newEntitlement: '2.00', delta: '1.00',
        reason: 'fictional', effectiveOn: '2026-01-05',
      }),
    leave_generation_run_item: async (leaveTypeId) => {
      const [run] = await owner.db
        .insert(schema.leaveGenerationRun)
        .values({ tenantId: b.tenantId, leaveYear: 2026, targetMode: 'individual' })
        .returning({ id: schema.leaveGenerationRun.id });
      await owner.db.insert(schema.leaveGenerationRunItem).values({
        tenantId: b.tenantId, runId: run.id, employmentId, leaveTypeId, outcome: 'skipped',
      });
    },
    replacement_leave_request: (leaveTypeId) =>
      owner.db.insert(schema.replacementLeaveRequest).values({
        tenantId: b.tenantId, employmentId, leaveTypeId, unit: 'day', submittedOn: '2026-01-05',
      }),
    benefit_period_snapshot: (leaveTypeId) =>
      owner.db.insert(schema.benefitPeriodSnapshot).values({
        tenantId: b.tenantId, employmentId, leaveTypeId, periodStart: '2026-01-01', periodEnd: '2026-02-01', movementId: randomUUID(),
      }),
  };
  const kinds = async (leaveTypeId: string): Promise<string[]> =>
    withTenant(adminCtx(b), async (tx) => {
      const [row] = await tx.execute<{ kinds: string[] }>(sql`select app.leave_type_record_kinds(${leaveTypeId}::uuid) as kinds`);
      return row.kinds;
    });

  it('has a fixture for every history table', () => {
    expect(Object.keys(rowIn).sort()).toEqual(historyReferrers().map((r) => r.table).sort());
  });

  it.each(historyReferrers().map((r) => r.table))('%s alone is reported, by its own name', async (table) => {
    const used = await makeType();
    const beside = await makeType();
    expect(await kinds(used)).toEqual([]);
    await rowIn[table](used);
    expect(await kinds(used)).toEqual([table]);
    expect(await kinds(beside), 'another leave type is not affected').toEqual([]);
  });

  it('setup is not a record: tables and approval rules are not reported', async () => {
    const id = await makeType();
    await owner.db.insert(schema.leaveApprovalPolicy).values({ tenantId: b.tenantId, companyId: b.companyId, leaveTypeId: id, ruleName: 'Fictional rule' });
    await createEntitlementTemplate(adminCtx(b), {
      leaveTypeId: id, name: 'Fictional table', serviceBands: [{ fromYears: 0, toYears: null, days: 3 }], validFrom: '2026-01-01',
    });
    expect(await kinds(id)).toEqual([]);
  });
});
