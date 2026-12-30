import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadKpiAdminAccess } from './kpi-admin-access';
import { draftScoringSchema, kpiSchema } from './model';
import { loadCycle } from './review-access';

export const carrierModes = ['everyone', 'departments', 'grade', 'pick', 'holders'] as const;
export const weightModes = ['one', 'grade', 'own'] as const;
const gradeRange = { min: z.number().int().nullable().optional(), max: z.number().int().nullable().optional() };
export const carriersConfigSchema = z.object({ departments: z.array(z.string().max(300)).max(500).optional(), made: z.enum(['flag', 'copy']).optional(), people: z.array(z.string().max(100)).max(5000).optional(), ...gradeRange });
export const weightBandSchema = z.object({ ...gradeRange, weightBp: z.number().int().min(0).max(10000) });
type Scoring = z.infer<typeof draftScoringSchema>;

/** One unit's setting for one KPI. The writers (next slice) take and return this shape. */
export type BuKpiSetup = {
  id: string; companyId: string; libraryId: string | null; name: string; category: string; unit: string;
  scoring: Scoring | null; midScoring: Scoring | null;
  carriers: (typeof carrierModes)[number]; carriersConfig: z.infer<typeof carriersConfigSchema>;
  weightMode: (typeof weightModes)[number]; weightBp: number | null; weightBands: z.infer<typeof weightBandSchema>[];
  updatedAt: string; updatedBy: string | null;
};
export type BuKpiCarrier = {
  reviewId: string; name: string; code: string | null; grade: string; department: string | null;
  weightBp: number; scoring: Scoring; unit: string;
  /** The line reads the unit's unit of measure and figures. */
  onSetup: boolean;
};
export type BuKpiRow = {
  /** `?kpi=` address: the setup's id, or the library entry's while unsaved. */
  key: string; name: string; setup: BuKpiSetup | null; libraryId: string | null; carriers: BuKpiCarrier[];
};

type RawSetup = {
  id: string; company_id: string; library_id: string | null; name: string; category: string; unit_of_measure: string;
  scoring: unknown; mid_scoring: unknown; carriers: string; carriers_config: unknown; weight_mode: string;
  weight_bp: number | null; weight_bands: unknown; updated_at: string; updated_by: string | null;
};
type RawPerson = { review_id: string; company_id: string; grade: string; kpis: unknown; name: string | null; code: string | null; department: string | null };
type RawUnit = { id: string; name: string; group_id: string; group_name: string };
type RawLibrary = { id: string; name: string; company_id: string | null; group_company_id: string | null };

const same = (a: string) => a.trim().toLowerCase();
const stable = (value: unknown): string => Array.isArray(value) ? `[${value.map(stable).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}:${stable(v)}`).join(',')}}`
  : JSON.stringify(value);

function setupOf(r: RawSetup): BuKpiSetup {
  return {
    id: r.id, companyId: r.company_id, libraryId: r.library_id, name: r.name, category: r.category, unit: r.unit_of_measure,
    scoring: r.scoring === null ? null : draftScoringSchema.parse(r.scoring),
    midScoring: r.mid_scoring === null ? null : draftScoringSchema.parse(r.mid_scoring),
    carriers: z.enum(carrierModes).parse(r.carriers), carriersConfig: carriersConfigSchema.parse(r.carriers_config),
    weightMode: z.enum(weightModes).parse(r.weight_mode), weightBp: r.weight_bp, weightBands: z.array(weightBandSchema).parse(r.weight_bands),
    updatedAt: new Date(r.updated_at).toISOString(), updatedBy: r.updated_by,
  };
}

/** The BU KPIs page: the units with people in the cycle, and the picked unit's KPIs with who carries each. */
export async function getBuKpis(ctx: SessionContext, cycleId: string, pick: { group?: string; company?: string }) {
  z.uuid().parse(cycleId);
  return withPerformanceTenant(ctx, async (tx) => {
    const access = await loadKpiAdminAccess(tx, ctx, cycleId);
    if (!access.mayView) return null;
    const cycle = await loadCycle(tx, cycleId, false);
    const units = await tx.execute<RawUnit>(sql`select c.id, c.legal_name as name, coalesce(g.id, c.id) as group_id, coalesce(g.legal_name, c.legal_name) as group_name
      from company c
      left join company g on g.id = c.parent_company_id and g.tenant_id = c.tenant_id
      where exists(select 1 from performance_onehr_review r where r.cycle_id = ${cycleId}::uuid and r.company_id = c.id
        and app.assessment_review_participates(r.review_id)) and app.onehr_admin(c.id)
      order by 4, 2`);
    const group = units.find((u) => u.group_id === pick.group) ?? null;
    const unit = units.find((u) => u.id === pick.company && u.group_id === group?.group_id) ?? null;
    const head = {
      cycleName: cycle.native.name,
      groups: [...new Map(units.map((u) => [u.group_id, u.group_name]))].map(([id, name]) => ({ id, name })),
      units: units.filter((u) => u.group_id === group?.group_id).map((u) => ({ id: u.id, name: u.name })),
      group: group ? { id: group.group_id, name: group.group_name } : null,
      reviewStartsAt: cycle.policy.windows.pm_hod?.opensAt ?? null,
    };
    if (!group || !unit) return { ...head, unit: null };

    const setups = (await tx.execute<RawSetup>(sql`select s.id, s.company_id, s.library_id, s.name, s.category, s.unit_of_measure, s.scoring, s.mid_scoring, s.carriers, s.carriers_config,
        s.weight_mode, s.weight_bp, s.weight_bands, s.updated_at, pn.full_name as updated_by
      from performance_onehr_bu_kpi s left join app_user u on u.id = s.updated_by and u.tenant_id = s.tenant_id
      left join person pn on pn.id = u.person_id and pn.tenant_id = s.tenant_id
      where s.cycle_id = ${cycleId}::uuid and s.company_id = ${unit.id}::uuid and s.taken_off_at is null`)).map(setupOf);
    const library = await tx.execute<RawLibrary>(sql`select id, name, company_id, group_company_id from performance_kpi_library
      where bu_level and archived_at is null and (company_id = ${unit.id}::uuid or (company_id is null and group_company_id = ${group.group_id}::uuid))`);
    const people = await tx.execute<RawPerson>(sql`select r.review_id, r.company_id, r.grade, r.kpis,
        app.onehr_review_header(r.review_id)->>'name' as name, e.employee_code as code, d.name as department
      from performance_onehr_review r
      join performance_review pr on pr.id = r.review_id and pr.tenant_id = r.tenant_id
      join employment e on e.id = pr.employment_id and e.tenant_id = r.tenant_id
      left join lateral (select dp.name from assignment a join department dp on dp.id = a.department_id and dp.tenant_id = a.tenant_id
        where a.employment_id = e.id and a.tenant_id = r.tenant_id and a.superseded_at is null
          and a.valid_from <= (now() at time zone 'Asia/Kuala_Lumpur')::date
          and (a.valid_to is null or a.valid_to >= (now() at time zone 'Asia/Kuala_Lumpur')::date)
        order by a.valid_from desc limit 1) d on true
      where r.cycle_id = ${cycleId}::uuid and r.company_id = ${unit.id}::uuid and app.assessment_review_participates(r.review_id)`);

    // Lines carry no link to a setup yet, so a line belongs to a KPI by its name.
    const byName = new Map<string, { person: RawPerson; line: z.infer<typeof kpiSchema> }[]>();
    for (const person of people) {
      for (const line of z.array(kpiSchema).parse(person.kpis ?? [])) {
        const list = byName.get(same(line.title));
        if (list) list.push({ person, line }); else byName.set(same(line.title), [{ person, line }]);
      }
    }
    const figures = (setup: BuKpiSetup) => cycle.policy.kind === 'mid_year' ? setup.midScoring : setup.scoring;
    const row = (name: string, setup: BuKpiSetup | null, libraryId: string | null): BuKpiRow => ({
      key: setup?.id ?? libraryId ?? '', name, setup, libraryId,
      carriers: !setup ? [] : (byName.get(same(name)) ?? []).map(({ person, line }) => ({
        reviewId: person.review_id, name: person.name ?? '', code: person.code, grade: person.grade, department: person.department,
        weightBp: line.weightBp, scoring: line.scoring, unit: line.unit,
        onSetup: same(line.unit) === same(setup.unit) && figures(setup) !== null && stable(line.scoring) === stable(figures(setup)),
      })).sort((a, b) => a.name.localeCompare(b.name)),
    });
    const byTitle = (a: { name: string }, b: { name: string }) => same(a.name).localeCompare(same(b.name));
    const saved = setups.map((s) => row(s.name, s, s.libraryId)).sort(byTitle);
    // The unit's own library entry wins over the group-wide one of the same name.
    const offered = new Map<string, RawLibrary>();
    for (const entry of [...library].sort((a, b) => Number(a.company_id !== null) - Number(b.company_id !== null))) offered.set(same(entry.name), entry);
    for (const s of setups) offered.delete(same(s.name));
    const unsaved = [...offered.values()].map((entry) => row(entry.name, null, entry.id)).sort(byTitle);
    const mechanismB = cycle.policy.bBands.find((b) => b.companyId === unit.id);
    return {
      ...head,
      unit: {
        id: unit.id, name: unit.name, people: people.length,
        mechanism: mechanismB ? 'B' as const : 'A' as const, excellence: mechanismB?.variant === 'excellence',
        libraryHasBuLevel: library.length > 0, saved, unsaved,
      },
    };
  });
}

export type BuKpiPage = NonNullable<Awaited<ReturnType<typeof getBuKpis>>>;
