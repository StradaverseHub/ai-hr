/**
 * The writers of the BU KPIs page: one unit's own setting for a KPI (OneHR's _bu_kpi_save_one and _bu_kpi_take_off).
 * Carrying a setting on to people's lines is not built, so both writers refuse when anyone in the unit holds the KPI.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { auditAssessmentAdminTx } from './admin-context';
import { loadKpiAdminAccess } from './kpi-admin-access';
import { scaleError } from './kpi-scale';
import { kpiUnitNormalise } from './kpi-unit-model';
import { draftScoringSchema, kpiSchema } from './model';
import { loadCycle } from './review-access';
import { requireYearendSuper } from './yearend-super-gate';

const figure = z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : Number(v.replace(/,/g, ''))) : v ?? null), z.number().finite().nullable());

export const buKpiSaveSchema = z.object({
  cycleId: z.uuid(), companyId: z.uuid(),
  /** A saved setting's id when editing; else the library entry being added. */
  setupId: z.uuid().optional(), libraryId: z.uuid().optional(),
  unit: z.string().max(300).default(''), method: z.enum(['more', 'less']),
  rates: z.tuple([figure, figure, figure, figure, figure]),
  threshold: figure, target: figure, excellence: figure, multiple: figure,
  weightPct: figure,
});

async function mayWrite(tx: Tx, cycleId: string) {
  return (await loadKpiAdminAccess(tx, cycleId)).admin('pm.bu_kpi');
}

async function isSuper(tx: Tx, tenantId: string) {
  try { await requireYearendSuper(tx, tenantId, 'Marking a library KPI BU-level'); return true; } catch { return false; }
}

/** The checks every write shares: access, then the Department Review lock. Returns the cycle. */
async function openCycle(tx: Tx, cycleId: string, companyId: string) {
  if (!(await mayWrite(tx, cycleId))) throw Error('You have view access only on BU KPIs.');
  const cycle = await loadCycle(tx, cycleId, false);
  const opens = cycle.policy.windows.pm_hod?.opensAt;
  if (opens && new Date(opens).getTime() <= Date.now()) {
    throw Error(`The Department Review started on ${opens.slice(0, 10)}, so BU KPIs read only.`);
  }
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`bu-kpi:${cycleId}:${companyId}`}, 0))`);
  return cycle;
}

async function refuseIfHeld(tx: Tx, cycleId: string, companyId: string, name: string) {
  const people = await tx.execute<{ kpis: unknown }>(sql`select r.kpis from performance_onehr_review r
    where r.cycle_id = ${cycleId}::uuid and r.company_id = ${companyId}::uuid and app.assessment_review_participates(r.review_id)`);
  const wanted = name.trim().toLowerCase();
  const holders = people.filter((p) => z.array(kpiSchema).parse(p.kpis ?? []).some((k) => k.title.trim().toLowerCase() === wanted)).length;
  if (holders) throw Error(`'${name}': ${holders} ${holders === 1 ? 'person holds' : 'people hold'} it, and carrying a change on to their lines is not built yet. Nothing was saved.`);
}

/** The redo email is queued here once it is built (EMAILS.md, "Settled"). Nothing is carried to people yet, so it does nothing. */
function queueRedoEmail(): void {}

type LibraryRow = { id: string; name: string; company_id: string | null; bu_level: boolean | null; unit: string | null; category: string | null };

async function libraryRows(tx: Tx, companyId: string, everything: boolean) {
  return tx.execute<LibraryRow>(sql`select l.id, l.name, l.company_id, l.bu_level, l.template->>'unit' as unit, l.template->>'category' as category
    from performance_kpi_library l
    where l.archived_at is null and (${everything} or l.bu_level)
      and (l.company_id = ${companyId}::uuid or (l.company_id is null and l.group_company_id is not null and app.is_company_descendant(${companyId}::uuid, l.group_company_id)))
    order by lower(l.name), l.company_id nulls last`);
}

/** What the page may offer: whether to draw write controls, and for the super admin the library KPIs not yet BU-level. */
export async function getBuKpiWriteOptions(ctx: SessionContext, cycleId: string, companyId: string) {
  z.uuid().parse(cycleId); z.uuid().parse(companyId);
  return withPerformanceTenant(ctx, async (tx) => {
    if (!(await mayWrite(tx, cycleId))) return { mayWrite: false, notBuLevel: [] as { id: string; name: string }[] };
    const rows = (await isSuper(tx, ctx.tenantId)) ? await libraryRows(tx, companyId, true) : [];
    const taken = new Set(rows.filter((r) => r.bu_level).map((r) => r.name.trim().toLowerCase()));
    return { mayWrite: true, notBuLevel: rows.filter((r) => !taken.has(r.name.trim().toLowerCase())).map((r) => ({ id: r.id, name: r.name })) };
  });
}

/**
 * The super admin's pick of an entry that is not BU-level (OneHR's _bu_kpi_unit_row): the unit's own entry is flagged;
 * a group entry is copied as the unit's own, BU-level. The answer is remembered so a take-off can undo it.
 */
async function markBuLevel(tx: Tx, row: LibraryRow, companyId: string): Promise<{ id: string; made: 'flag' | 'copy' }> {
  if (row.company_id === companyId) {
    await tx.execute(sql`update performance_kpi_library set bu_level = true, revision = revision + 1 where id = ${row.id}::uuid`);
    return { id: row.id, made: 'flag' };
  }
  const [copy] = await tx.execute<{ id: string }>(sql`insert into performance_kpi_library (tenant_id, company_id, group_company_id, tier, name, description, template, grades, department_ids, bu_level)
    select tenant_id, ${companyId}::uuid, null, tier, name, description, template, grades, department_ids, true
    from performance_kpi_library where id = ${row.id}::uuid returning id`);
  return { id: copy.id, made: 'copy' };
}

export async function saveBuKpi(ctx: SessionContext, input: unknown) {
  const v = buKpiSaveSchema.parse(input);
  return withPerformanceTenant(ctx, async (tx) => {
    const cycle = await openCycle(tx, v.cycleId, v.companyId);
    const [old] = v.setupId ? await tx.execute<{ id: string; name: string; weight_mode: string }>(sql`select id, name, weight_mode from performance_onehr_bu_kpi
      where id = ${v.setupId}::uuid and cycle_id = ${v.cycleId}::uuid and company_id = ${v.companyId}::uuid and taken_off_at is null for update`) : [];
    if (v.setupId && !old) throw Error('That BU KPI is no longer saved for this unit.');
    let entry: LibraryRow | undefined;
    if (!old) {
      const rows = await libraryRows(tx, v.companyId, await isSuper(tx, ctx.tenantId));
      entry = rows.find((r) => r.id === v.libraryId);
      if (!entry) throw Error('Pick a BU-level KPI from the library.');
    }
    const name = old?.name ?? entry!.name;
    await refuseIfHeld(tx, v.cycleId, v.companyId, name);

    const band = cycle.policy.bBands.find((b) => b.companyId === v.companyId);
    if (band) {
      if (v.threshold === null || v.target === null) throw Error(`'${name}' needs Threshold and Target (Mechanism B).`);
    } else if (v.rates.some((r) => r === null)) throw Error(`'${name}' needs Rate 1-5 (Mechanism A).`);
    const scoring = draftScoringSchema.parse(band
      ? { mechanism: 'B', method: v.method, variant: band.variant, threshold: v.threshold, target: v.target, multiple: v.multiple, excellence: band.variant === 'excellence' ? v.excellence : null }
      : { mechanism: 'A', method: v.method, rates: v.rates });
    const wrong = scaleError(scoring, name);
    if (wrong) throw Error(wrong);

    const ownWeight = !old || old.weight_mode === 'one';
    let weightBp: number | null = null;
    if (ownWeight) {
      if (v.weightPct === null) throw Error(`'${name}': give its weight on their scorecard.`);
      weightBp = Math.round(v.weightPct * 100);
      if (weightBp <= 0 || weightBp > 10000) throw Error(`'${name}': its weight must be above 0 and at most 100%.`);
    }
    const unit = kpiUnitNormalise(v.unit || entry?.unit) ?? '';
    const json = JSON.stringify(scoring);
    let id: string;
    if (old) {
      id = old.id;
      await tx.execute(sql`update performance_onehr_bu_kpi set unit_of_measure = ${unit}, scoring = ${json}::jsonb,
        weight_bp = case when weight_mode = 'one' then ${weightBp}::int else weight_bp end, updated_at = now(), updated_by = ${ctx.userId ?? null}::uuid
        where id = ${id}::uuid`);
    } else {
      const made = entry!.bu_level ? null : await markBuLevel(tx, entry!, v.companyId);
      const config = JSON.stringify(made ? { made: made.made } : {});
      const [row] = await tx.execute<{ id: string }>(sql`insert into performance_onehr_bu_kpi
        (tenant_id, cycle_id, company_id, library_id, name, category, unit_of_measure, scoring, carriers, carriers_config, weight_mode, weight_bp, updated_by)
        values (${ctx.tenantId}::uuid, ${v.cycleId}::uuid, ${v.companyId}::uuid, ${made?.id ?? entry!.id}::uuid, ${name}, ${entry!.category ?? ''}, ${unit},
          ${json}::jsonb, 'everyone', ${config}::jsonb, 'one', ${weightBp}, ${ctx.userId ?? null}::uuid) returning id`);
      id = row.id;
    }
    await auditAssessmentAdminTx(tx, ctx, id, 'bu-kpi-saved', { cycleId: v.cycleId, companyId: v.companyId, name, unit, scoring, weightBp, added: !old });
    queueRedoEmail();
    return { id, name };
  });
}

export async function takeOffBuKpi(ctx: SessionContext, input: unknown) {
  const v = z.object({ cycleId: z.uuid(), companyId: z.uuid(), setupId: z.uuid() }).parse(input);
  return withPerformanceTenant(ctx, async (tx) => {
    await openCycle(tx, v.cycleId, v.companyId);
    const [old] = await tx.execute<{ name: string; library_id: string | null; made: string | null }>(sql`select name, library_id, carriers_config->>'made' as made
      from performance_onehr_bu_kpi where id = ${v.setupId}::uuid and cycle_id = ${v.cycleId}::uuid and company_id = ${v.companyId}::uuid and taken_off_at is null for update`);
    if (!old) throw Error('That BU KPI is no longer saved for this unit.');
    await refuseIfHeld(tx, v.cycleId, v.companyId, old.name);
    await tx.execute(sql`update performance_onehr_bu_kpi set taken_off_at = now(), taken_off_by = ${ctx.userId ?? null}::uuid where id = ${v.setupId}::uuid`);
    if (old.made && old.library_id) {
      await tx.execute(sql`update performance_kpi_library set bu_level = false, revision = revision + 1,
        archived_at = case when ${old.made === 'copy'} then now() else archived_at end where id = ${old.library_id}::uuid`);
    }
    await auditAssessmentAdminTx(tx, ctx, v.setupId, 'bu-kpi-taken-off', { cycleId: v.cycleId, companyId: v.companyId, name: old.name });
    queueRedoEmail();
    return { name: old.name };
  });
}
