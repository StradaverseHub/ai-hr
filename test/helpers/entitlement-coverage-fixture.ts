/**
 * ef42c78b — the details the entitlement coverage tests need on top of the 71-company fixture (ai-centre-scale-fixture.ts):
 * hire dates, job grades, departments, positions, dated assignments and personal details, with known gaps, and leave types
 * with tables and selections written as stored. Everything follows from the number `n` in the employee ID, so a test can say
 * what an employee has without reading it back. Written as the owner. Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import type { OrgCriteria } from '../../core/org-criteria';
import type { ServiceBand } from '../../core/leave-compute';
import * as schema from '../../db/schema';
import { owner, type Base } from '../harness';

/** The day every test asks about. The fixture's leavers left on 30 June 2026. */
export const COVERAGE_DAY = '2026-12-01';
/** Employees 100 to 109 share one name, so only their ids order them. */
export const SHARED_NAME = 'Fictional Same Name';

/** What employee `n` has recorded (null: nothing), by the SQL below. */
export const recorded = {
  grade: (n: number) => (n % 5 === 0 ? null : n % 5 < 3 ? 'Fictional Executive' : 'Fictional Clerk'),
  /** 8: the only assignment ended in 2020. 9: none at all. */
  placed: (n: number) => n % 10 < 8,
  employmentType: (n: number) => (n % 10 < 8 ? (['full_time', 'part_time', 'contract'] as const)[n % 3] : null),
  department: (n: number) => (n % 10 < 8 ? (n % 2 === 0 ? 'finance' : 'stores') : null),
  branch: (n: number) => (n % 4 === 0 ? 'Head Office' : n % 4 === 1 ? 'Fictional North' : null),
  gender: (n: number) => (n % 3 === 0 ? 'female' : n % 3 === 1 ? 'male' : null),
};
export const numberOf = (code: string | null): number | null => (code && /^FX-\d+$/.test(code) ? Number(code.slice(3)) : null);

export type CoverageDetails = { executive: string; clerk: string; finance: string[]; stores: string[]; positions: string[] };

export async function addCoverageDetails(b: Base, companyIds: readonly string[]): Promise<CoverageDetails> {
  const grades = await owner.db
    .insert(schema.jobGrade)
    .values(['Fictional Executive', 'Fictional Clerk'].map((name, i) => ({ tenantId: b.tenantId, code: `EC${i}`, name })))
    .returning({ id: schema.jobGrade.id });
  const [executive, clerk] = grades.map((g) => g.id);
  const departments = async (name: string) =>
    (await owner.db.insert(schema.department).values(companyIds.map((companyId) => ({ tenantId: b.tenantId, companyId, name }))).returning({ id: schema.department.id })).map((d) => d.id);
  const finance = await departments('Fictional Finance');
  const stores = await departments('Fictional Stores');
  const positions = (
    await owner.db.insert(schema.position).values(companyIds.map((companyId) => ({ tenantId: b.tenantId, companyId, title: 'Fictional Officer' }))).returning({ id: schema.position.id })
  ).map((p) => p.id);

  await owner.client.begin(async (tx) => {
    // A read fixture in bulk: the per-row triggers (audit epochs, reconciliation queues) have nothing to say about it.
    await tx`set local session_replication_role = replica`;
    await tx`create temporary table coverage_n on commit drop as
      select e.id, e.person_id, e.company_id, right(e.employee_code, -3)::int as n from employment e
      where e.tenant_id = ${b.tenantId}::uuid and e.employee_code ~ '^FX-[0-9]+$'`;
    await tx`update employment e set
        hired_on = case x.n when 11 then '2024-02-29'::date when 12 then '2012-12-01'::date when 13 then '2012-12-02'::date
          when 14 then '2027-01-04'::date else '2008-03-15'::date + (x.n * 37 % 6500) end,
        grade_id = case when x.n % 5 = 0 then null when x.n % 5 < 3 then ${executive}::uuid else ${clerk}::uuid end,
        org_branch = case x.n % 4 when 0 then 'Head Office' when 1 then 'Fictional North' when 2 then '' end,
        confirmation_date = case when x.n % 6 = 0 then '2027-03-01'::date end
      from coverage_n x where x.id = e.id`;
    await tx`update person p set
        full_name = case when x.n between 100 and 109 then ${SHARED_NAME}::text else p.full_name end,
        gender = case x.n % 3 when 0 then 'female' when 1 then 'male' end,
        nationality = case when x.n % 7 = 0 then null when x.n % 7 < 5 then 'Malaysian' else 'Indonesian' end
      from coverage_n x where x.person_id = p.id`;
    await tx`with place as (
        select x.*, (select d.id from department d where d.company_id = x.company_id and d.name = case when x.n % 2 = 0 then 'Fictional Finance' else 'Fictional Stores' end) as department_id,
          (select d.id from department d where d.company_id = x.company_id and d.name = 'Fictional Stores') as replaced_id,
          (select q.id from position q where q.company_id = x.company_id and q.title = 'Fictional Officer') as position_id,
          (array['full_time', 'part_time', 'contract'])[1 + x.n % 3]::employment_type as employment_type
        from coverage_n x)
      insert into assignment (tenant_id, employment_id, department_id, position_id, employment_type, valid_from, valid_to, superseded_at)
      -- The assignment in force. A handover (6) ends on the day itself, and only its successor has a position.
      select ${b.tenantId}::uuid, id, department_id, case when n % 4 = 0 and n % 10 <> 6 then position_id end, employment_type, '2010-01-01'::date,
          case when n % 10 = 6 then ${COVERAGE_DAY}::date end, null::timestamptz from place where n % 10 < 8
      union all select ${b.tenantId}::uuid, id, department_id, position_id, employment_type, ${COVERAGE_DAY}::date, null, null from place where n % 10 = 6
      union all select ${b.tenantId}::uuid, id, replaced_id, position_id, employment_type, '2010-01-01'::date, null, now() from place where n % 10 = 7
      union all select ${b.tenantId}::uuid, id, department_id, position_id, employment_type, '2010-01-01'::date, '2020-12-31'::date, null from place where n % 10 = 8`;
  });
  await owner.client.unsafe('analyze public.employment, public.person, public.company, public.assignment, public.department, public.job_grade, public.position');
  return { executive, clerk, finance, stores, positions };
}

export type SelectionSpec = {
  name: string;
  criteria: OrgCriteria;
  /** Chosen by name: these employees, within `criteria`. */
  named?: readonly string[];
  /** 1472380d: the employees HR took out of it, from a day on (its first day when none is given). */
  takenOut?: readonly { employmentIds: readonly string[]; from?: string }[];
  validFrom?: string;
  validTo?: string;
  createdAt?: string;
};
export type TableSpec = {
  name: string;
  bands?: ServiceBand[];
  validFrom?: string;
  validTo?: string;
  isDefault?: boolean;
  rules?: SelectionSpec[];
  /** Earlier versions of the same table. */
  earlier?: { bands: ServiceBand[]; validFrom: string; validTo: string }[];
};
export type CoverageType = { id: string; tables: Record<string, string>; rules: Map<string, string> };

export const RANGES: ServiceBand[] = [
  { fromYears: 0, toYears: 2, days: 14 },
  { fromYears: 2, toYears: 5, days: 18 },
  { fromYears: 5, toYears: null, days: 22 },
];

export async function leaveTypeWith(
  b: Base,
  name: string,
  tables: TableSpec[],
  own: Pick<Partial<typeof schema.leaveType.$inferInsert>, 'eligibility' | 'probationEligibility'> = {},
): Promise<CoverageType> {
  const [type] = await owner.db
    .insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: `C${randomUUID().slice(0, 7).toUpperCase()}`, name: `Fictional ${name}`, paid: true, counting: 'calendar_days', ...own })
    .returning({ id: schema.leaveType.id });
  const out: CoverageType = { id: type.id, tables: {}, rules: new Map() };
  for (const t of tables) {
    const lineageId = randomUUID();
    out.tables[t.name] = lineageId;
    const version = { tenantId: b.tenantId, lineageId, leaveTypeId: type.id, name: t.name };
    await owner.db.insert(schema.entitlementTemplate).values([
      ...(t.earlier ?? []).map((v) => ({ ...version, serviceBands: v.bands, validFrom: v.validFrom, validTo: v.validTo })),
      { ...version, serviceBands: t.bands ?? RANGES, validFrom: t.validFrom ?? '2026-01-01', validTo: t.validTo ?? null },
    ]);
    for (const r of t.rules ?? []) {
      const id = randomUUID();
      out.rules.set(id, r.name);
      await owner.db.insert(schema.entitlementEligibilityRule).values({
        id,
        tenantId: b.tenantId,
        lineageId: id,
        name: r.name,
        templateLineageId: lineageId,
        criteria: r.criteria,
        selectionMode: r.named ? 'named' : 'criteria',
        validFrom: r.validFrom ?? '2026-01-01',
        validTo: r.validTo ?? null,
        createdAt: new Date(r.createdAt ?? '2026-01-01T00:00:00Z'),
      });
      const members = (r.named ?? []).map((employmentId) => ({ tenantId: b.tenantId, ruleId: id, employmentId }));
      for (let i = 0; i < members.length; i += 1000) await owner.db.insert(schema.entitlementEligibilityMember).values(members.slice(i, i + 1000));
      const gone = (r.takenOut ?? []).flatMap((x) => x.employmentIds.map((employmentId) => ({ tenantId: b.tenantId, ruleId: id, employmentId, validFrom: x.from ?? r.validFrom ?? '2026-01-01' })));
      for (let i = 0; i < gone.length; i += 1000) await owner.db.insert(schema.entitlementEligibilityExclusion).values(gone.slice(i, i + 1000));
    }
  }
  const fallback = tables.find((t) => t.isDefault);
  if (fallback) await owner.client`update leave_type set default_entitlement_template_lineage_id = ${out.tables[fallback.name]}::uuid where id = ${type.id}::uuid`;
  return out;
}
