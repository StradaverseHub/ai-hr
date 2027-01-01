/**
 * The library files (OneHR `admin_export_kpi_library`, `admin_export_competency_library`, `admin_export_career_routes`),
 * for the super admin and an admin role with `reports.libraries`. None is one cycle's people, and none holds personal data.
 */
import { asc, eq, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '@/db/client';
import { company, department, onehrCycle, performanceKpiLibrary } from '@/db/schema';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { loadSeatAuthority } from './access-store';
import { careerRoutes, resolveTechnicalProfile, technicalProfilePlan } from './career-model';
import { onehrEmployment } from './employment-projection';
import type { Sheet } from './lock-status-export';
import type { Policy, Statement } from './model';
import { adminPeopleTx } from './people-find-service';

type Profile = Policy['profiles'][number];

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

interface JobHolder { companyId: string; employmentId: string; department: string; title: string; grade: string; people: number }

async function managedJobHoldersTx(tx: Tx): Promise<JobHolder[]> {
  const e = onehrEmployment;
  const people = await adminPeopleTx(tx, todayInKualaLumpur(), { companyId: sql<string>`${e.companyId}` }, sql`app.onehr_admin(${e.companyId})`);
  return people.filter((p) => !p.left).map((p) => ({
    companyId: p.companyId, employmentId: p.id, department: p.dept ?? '', title: p.title ?? '', grade: p.grade ?? '', people: 1,
  }));
}

/** `_tc_profile_holders`: every active person of the workspace, as counts by job, with no name in them. */
async function everyJobHolderTx(tx: Tx, cycleId: string): Promise<JobHolder[]> {
  const rows = await tx.execute<{ company_id: string; listed: string | null; department: string; title: string; grade: string; people: number }>(sql`
    select company_id, listed_employment_id as listed, department, title, grade, people from app.onehr_job_holder_facts(${cycleId}::uuid)`);
  return [...rows].map((r) => ({
    companyId: r.company_id, employmentId: r.listed ?? '', department: r.department, title: r.title, grade: r.grade, people: r.people,
  }));
}

/** The cycle's job profiles, as the library page reads them, and who holds each: one read of the policy, one of the
 * people the reader manages (or, for `everyone`, the counts of every active person), matched by the rule that assigns a
 * person's profile. */
async function jobsTx(tx: Tx, cycleId: string, everyone = false) {
  const [config] = await tx.select({ policy: onehrCycle.policy }).from(onehrCycle).where(eq(onehrCycle.cycleId, cycleId));
  const policy = config?.policy as Policy | undefined;
  const profiles = (policy?.profiles ?? []).filter((p) => p.active !== false);
  const companies = new Map((await tx.select({ id: company.id, name: company.legalName, parent: company.parentCompanyId }).from(company))
    .map((c) => [c.id, c]));
  const people = everyone ? await everyJobHolderTx(tx, cycleId) : await managedJobHoldersTx(tx);
  const holders = new Map<string, { companyId: string; people: number }[]>();
  for (const { people: count, ...identity } of people) {
    let held;
    try {
      held = resolveTechnicalProfile(profiles, identity);
    } catch {
      continue; // two profiles claim this person: the profile run names them, and no job counts them
    }
    if (held) holders.set(held.profile.id, [...(holders.get(held.profile.id) ?? []), { companyId: identity.companyId, people: count }]);
  }
  const named = (id: string | null) => (id ? companies.get(id)?.name ?? '' : '');
  const groupName = (id: string) => named(companies.get(id)?.parent ?? id);
  const jobTitle = (p: Profile) => p.jobTitle || p.name;
  profiles.sort((a, b) => jobTitle(a).localeCompare(jobTitle(b)) || a.grade.localeCompare(b.grade, 'en', { numeric: true }) || a.id.localeCompare(b.id));
  return { policy, profiles, holders, named, groupName, jobTitle };
}

/** `_competency_library_export`: a role on part of the company gets only the jobs its own people hold, and counts them alone. */
export async function competencyLibrarySheets(tx: Tx, ctx: SessionContext, cycleId: string): Promise<Sheet[]> {
  const own = await libraryGroupsTx(tx, ctx);
  const { policy, profiles, holders, named, groupName, jobTitle } = await jobsTx(tx, cycleId);
  const catalogue = policy?.skills ?? [];
  const jobs = profiles.filter((p) => own === null || holders.has(p.id));
  const skillKey = (s: Statement) => JSON.stringify([s.skillCode ?? '', s.skillTitle ?? s.principle, s.skillLevel ?? '']);
  const name = (s: Statement) => s.skillTitle ?? s.principle;
  const level = (s: Statement) => (s.skillLevel == null ? '' : String(s.skillLevel));
  const uses = new Map<string, { skill: Statement; jobs: Set<string>; anyLevel: Set<string> }>();
  const anyLevel = new Map<string, Set<string>>();
  const jobRows: string[][] = [];
  for (const p of jobs) {
    const held = holders.get(p.id) ?? [];
    const groups = [...new Set(held.map((h) => groupName(h.companyId)))].sort();
    const head = [jobTitle(p), p.name, p.grade, p.department ?? '', p.sector ?? '', p.track ?? '', named(p.companyId),
      groups.join(', '), String(held.length)];
    const plan = technicalProfilePlan(p, catalogue);
    if (!plan.length) jobRows.push([...head, '', '', '', '']);
    for (const s of plan) {
      jobRows.push([...head, s.skillCode ?? '', name(s), level(s), s.future ? 'Next' : 'Current']);
      const use = uses.get(skillKey(s)) ?? { skill: s, jobs: new Set<string>(), anyLevel: new Set<string>() };
      use.jobs.add(p.id);
      uses.set(skillKey(s), use);
      anyLevel.set(name(s), (anyLevel.get(name(s)) ?? new Set<string>()).add(p.id));
    }
  }
  // A whole-company reader also gets the levels no job uses yet.
  if (own === null) for (const s of catalogue) if (!uses.has(skillKey(s))) uses.set(skillKey(s), { skill: s, jobs: new Set(), anyLevel: new Set() });
  const competencies = [...uses.values()]
    .sort((a, b) => name(a.skill).localeCompare(name(b.skill)) || (a.skill.skillLevel ?? 0) - (b.skill.skillLevel ?? 0))
    .map(({ skill: s, jobs: at }) => [s.skillCode ?? '', name(s), level(s), s.principle, s.skillType ?? '', s.text,
      s.knowledge ?? '', s.ability ?? '', String(at.size), String(anyLevel.get(name(s))?.size ?? 0)]);
  return [
    { name: 'Jobs', head: ['Job title', 'Job profile', 'Job grade', 'Department', 'Sector', 'Track', 'Company',
      'Business groups (people holding it)', 'People holding it', 'Competency code', 'Competency', 'Level', 'Current or Next level'], rows: jobRows },
    { name: 'Competencies', head: ['Competency code', 'Competency', 'Level', 'Category', 'Type', 'Proficiency description',
      'Knowledge items', 'Ability items', 'Jobs using this level', 'Jobs using the competency (any level)'], rows: competencies },
  ];
}

/** `_career_routes_export`: every move offered from every active job, and the hidden ones marked; every group's, since a
 * route belongs to a job, and every holder counted, whatever part of the company the reader manages. */
export async function careerRouteSheets(tx: Tx, _ctx: SessionContext, cycleId: string): Promise<Sheet[]> {
  const { policy, profiles, holders, named, jobTitle } = await jobsTx(tx, cycleId, true);
  const overrides = policy?.careerRoutes ?? [];
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const cells = (p: Profile) => [jobTitle(p), p.grade, p.department ?? '', named(p.companyId)];
  const count = (p: Profile) => String((holders.get(p.id) ?? []).reduce((sum, h) => sum + h.people, 0));
  const rank = (p: Profile) => Number(p.grade.replace(/^JG\s*/i, '')) || 0;
  const rows: string[][] = [];
  for (const from of profiles) {
    const offered = careerRoutes(from, profiles, {}, overrides, Infinity);
    for (const move of offered) {
      const to = move.profile;
      rows.push([...cells(from), ...cells(to), move.pinned ? 'Suggested by Group People' : move.lane === 'deepen' ? 'Same track' : 'Another track',
        rank(from) && rank(to) ? String(rank(to) - rank(from)) : '', `${move.overlap}%`, count(to), move.pinned ? 'Pinned' : '']);
    }
    const hidden = overrides.filter((o) => o.kind === 'hidden' && o.fromProfileId === from.id && byId.has(o.toProfileId));
    for (const o of hidden) {
      const to = byId.get(o.toProfileId)!;
      rows.push([...cells(from), ...cells(to), '', '', '', count(to), 'Hidden']);
    }
    if (!offered.length && !hidden.length) rows.push([...cells(from), ...Array<string>(9).fill('')]);
  }
  return [{ name: 'Career routes', head: ['From job title', 'From job grade', 'From department', 'From company', 'To job title',
    'To job grade', 'To department', 'To company', 'How it is offered', 'Grades up', 'Skills that match', 'People holding the To job',
    "Group People's call"], rows }];
}
