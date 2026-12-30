/**
 * The library files (OneHR `admin_export_kpi_library`, `admin_export_competency_library`, `admin_export_career_routes`),
 * for the super admin and an admin role with `reports.libraries`. None is one cycle's people, and none holds personal data.
 */
import { asc, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '@/db/client';
import { company, department, performanceKpiLibrary } from '@/db/schema';
import { loadSeatAuthority } from './access-store';
import type { Sheet } from './lock-status-export';

/** `_dl_library_bg`: null for every business group (the super admin and a whole-company role), else the groups of the
 * companies this admin manages. */
async function libraryGroupsTx(tx: Tx, ctx: SessionContext): Promise<ReadonlySet<string> | null> {
  const who = await loadSeatAuthority(tx, ctx);
  if (who.isSuper || who.scopeKind === 'company') return null;
  const companies = await tx.select({ id: company.id, parent: company.parentCompanyId }).from(company);
  return new Set(companies.filter((c) => who.companyIds.has(c.id)).map((c) => c.parent ?? c.id));
}

/** `_kpi_library_export`: the library import's own columns first; no target, rate, threshold or weight is read. */
export async function kpiLibrarySheets(tx: Tx, ctx: SessionContext): Promise<Sheet[]> {
  const own = await libraryGroupsTx(tx, ctx);
  const lib = performanceKpiLibrary;
  const rows = await tx.select({
    groupId: lib.groupCompanyId, companyId: lib.companyId, tier: lib.tier, name: lib.name, description: lib.description,
    category: sql<string>`coalesce(${lib.template}->>'category','')`,
    unit: sql<string>`coalesce(${lib.template}->>'unit','')`,
    method: sql<string>`coalesce(${lib.template}->'scoring'->>'method','')`,
    grades: lib.grades, departmentIds: lib.departmentIds, archivedAt: lib.archivedAt,
  }).from(lib).orderBy(asc(lib.name), asc(lib.id));
  const companies = new Map((await tx.select({ id: company.id, name: company.legalName, parent: company.parentCompanyId }).from(company))
    .map((c) => [c.id, c]));
  const departments = new Map((await tx.select({ id: department.id, name: department.name }).from(department)).map((d) => [d.id, d.name]));
  const groupOf = (r: (typeof rows)[number]) => r.groupId ?? (r.companyId ? companies.get(r.companyId)?.parent ?? r.companyId : null);
  const named = (id: string | null) => (id ? companies.get(id)?.name ?? '' : '');
  const mine = rows.filter((r) => own === null || groupOf(r) === null || own.has(groupOf(r)!))
    .sort((a, b) => named(groupOf(a)).localeCompare(named(groupOf(b))));
  const key = (r: (typeof rows)[number]) => JSON.stringify([r.groupId, r.companyId, r.departmentIds.length === 1 ? r.departmentIds : [],
    r.tier, r.grades.length === 1 ? r.grades : [], r.name]);
  const keys = new Map<string, number>();
  for (const r of mine) if (!r.archivedAt) keys.set(key(r), (keys.get(key(r)) ?? 0) + 1);
  const head = ['Business Group', 'Company', 'Department', 'Tier', 'Job Grade', 'KPI', 'Strategic Thrust / Category',
    'KPI Description', 'Unit of Measure', 'Method', 'Active', 'Job grades (a list)', 'Departments (a list)',
    'Departments list means', 'Same import key as another row'];
  const line = (r: (typeof rows)[number]): string[] => {
    const names = r.departmentIds.map((id) => departments.get(id) ?? '');
    return [named(r.groupId), named(r.companyId), names.length === 1 ? names[0]! : '', r.tier ? String(r.tier) : '',
      r.grades.length === 1 ? r.grades[0]! : '', r.name, r.category, r.description, r.unit,
      r.method === 'less' ? 'Less' : 'More', r.archivedAt ? 'No' : 'Yes', r.grades.length > 1 ? r.grades.join(', ') : '',
      names.length > 1 ? names.join(', ') : '', names.length > 1 ? 'only these' : '',
      !r.archivedAt && keys.get(key(r))! > 1 ? 'Yes' : ''];
  };
  return [
    { name: 'KPI library', head, rows: mine.filter((r) => !r.archivedAt).map(line) },
    { name: 'Retired', head, rows: mine.filter((r) => r.archivedAt).map(line) },
  ];
}
