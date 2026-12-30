/**
 * The writers of the BU KPIs page: one unit's own setting for a KPI (OneHR's _bu_kpi_save_one and _bu_kpi_take_off).
 * A save and a take-off reach the lines of those it covers in the same transaction (bu-kpi-carry-model). Adding
 * someone who does not hold the KPI (everyone, departments, grade, a pick) is an Early Year setting; outside one it goes
 * only on the holders. Variants, guests, late save and Grade H are not built.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { auditAssessmentAdminTx } from './admin-context';
import { carrySave, carryTakeOff, coversPerson, heldLine, totalOf, type Change, type HolderRow, type Total } from './bu-kpi-carry-model';
import { carrierModes, weightBandSchema, weightModes } from './bu-kpi-service';
import { loadKpiAdminAccess, ownsCompany } from './kpi-admin-access';
import { scaleError } from './kpi-scale';
import { kpiUnitNormalise } from './kpi-unit-model';
import { completeScoring, draftScoringSchema, isEarlyYearCycle, kpiSchema, scorecard, type KPI, type Policy } from './model';
import { EARLY_YEAR_UNIT, unitOffProblem, unitOnProblem } from './person-kpi-model';
import { loadCycle, touchReview } from './review-access';

const figure = z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : Number(v.replace(/,/g, ''))) : v ?? null), z.number().finite().nullable());

export const buKpiSaveSchema = z.object({
  cycleId: z.uuid(), companyId: z.uuid(),
  /** A saved setting's id when editing; else the library entry being added. */
  setupId: z.uuid().optional(), libraryId: z.uuid().optional(),
  unit: z.string().max(300).default(''), method: z.enum(['more', 'less']),
  rates: z.tuple([figure, figure, figure, figure, figure]),
  threshold: figure, target: figure, excellence: figure, multiple: figure,
  weightPct: figure,
  /** Who carries it and how it is weighted: an Early Year's choice; outside one only the holders, each keeping their own weight. */
  carriers: z.enum(carrierModes).optional(),
  departments: z.array(z.string().max(300)).max(500).default([]),
  minGrade: z.string().max(10).default(''), maxGrade: z.string().max(10).default(''),
  people: z.array(z.uuid()).max(5000).default([]),
  weightMode: z.enum(weightModes).optional(),
  bands: z.array(z.object({ min: z.string().max(10), max: z.string().max(10), weight: z.string().max(10) })).max(20).default([]),
});

function grade(text: string, refusal: string): number | null {
  if (!text.trim()) return null;
  const n = Number(text);
  if (!Number.isInteger(n)) throw Error(refusal);
  return n;
}

/** Bands cover every grade once, stored from the highest down (_bu_kpi_parse). */
function gradeBands(name: string, posted: { min: string; max: string; weight: string }[]) {
  const bands = posted.filter((b) => b.min.trim() || b.max.trim() || b.weight.trim()).map((b) => {
    const refusal = `'${name}': each grade band needs its grades and a weight, as numbers.`;
    const weight = Number(b.weight);
    if (!b.weight.trim() || !Number.isFinite(weight)) throw Error(refusal);
    const weightBp = Math.round(weight * 100);
    if (weightBp <= 0 || weightBp > 10000) throw Error(`'${name}': each band's weight must be above 0 and at most 100%.`);
    return { min: grade(b.min, refusal), max: grade(b.max, refusal), weightBp };
  }).sort((a, b) => (a.min ?? -Infinity) - (b.min ?? -Infinity));
  const whole = bands.length > 0 && bands[0].min === null && bands[bands.length - 1].max === null
    && bands.every((b, i) => (b.min === null || b.max === null || b.min <= b.max)
      && (i === 0 || (b.min !== null && bands[i - 1].max !== null && b.min === bands[i - 1].max! + 1)));
  if (!whole) throw Error(`'${name}': the grade bands must cover every grade once, from the lowest to the highest, with no gap or overlap.`);
  return bands.reverse();
}

async function mayWrite(tx: Tx, ctx: SessionContext, cycleId: string, companyId: string) {
  const access = await loadKpiAdminAccess(tx, ctx, cycleId);
  return { may: access.admin('pm.bu_kpi') && (await ownsCompany(tx, companyId)), isSuper: access.isSuper };
}

/** The checks every write shares: access, then the Department Review lock. Returns the cycle. */
async function openCycle(tx: Tx, ctx: SessionContext, cycleId: string, companyId: string) {
  const access = await mayWrite(tx, ctx, cycleId, companyId);
  if (!access.may) throw Error('You have view access only on BU KPIs.');
  const cycle = await loadCycle(tx, cycleId, false);
  const opens = cycle.policy.windows.pm_hod?.opensAt;
  if (opens && new Date(opens).getTime() <= Date.now()) {
    throw Error(`The Department Review started on ${opens.slice(0, 10)}, so BU KPIs read only.`);
  }
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`bu-kpi:${cycleId}:${companyId}`}, 0))`);
  return { cycle, isSuper: access.isSuper };
}

/** The unit's participating people with their lines, locked for this write, in one read. */
async function unitRows(tx: Tx, cycleId: string, companyId: string): Promise<(HolderRow & { revision: number })[]> {
  const rows = await tx.execute<{ review_id: string; grade: string | null; kpis: unknown; name: string | null; code: string | null; submitted: boolean; released: boolean; rated: boolean; revision: number; department: string | null }>(sql`
    select d.name as department, r.review_id, r.grade, r.kpis, p.full_name as name, e.employee_code as code, r.results_submitted_at is not null as submitted,
      r.manager_performance is not null as rated, r.revision,
      (pr.closed_at is not null or r.review_id = any((select app.onehr_unit_kpi_released(${cycleId}::uuid, ${companyId}::uuid))::uuid[])) as released
    from performance_onehr_review r
    join performance_review pr on pr.id = r.review_id and pr.tenant_id = r.tenant_id
    join employment e on e.id = r.employment_id and e.tenant_id = r.tenant_id
    join person p on p.id = e.person_id and p.tenant_id = e.tenant_id
    left join lateral (select dp.name from assignment a join department dp on dp.id = a.department_id and dp.tenant_id = a.tenant_id
      where a.employment_id = e.id and a.tenant_id = r.tenant_id and a.superseded_at is null
        and a.valid_from <= (now() at time zone 'Asia/Kuala_Lumpur')::date
        and (a.valid_to is null or a.valid_to >= (now() at time zone 'Asia/Kuala_Lumpur')::date)
      order by a.valid_from desc limit 1) d on true
    where r.cycle_id = ${cycleId}::uuid and r.company_id = ${companyId}::uuid and app.assessment_review_participates(r.review_id)
    order by r.review_id for update of r`);
  return rows.map((r) => {
    const grade = r.grade === null || r.grade.trim() === '' ? NaN : Number(r.grade);
    return { reviewId: r.review_id, department: r.department, name: r.name ?? r.code ?? r.review_id, code: r.code, grade: Number.isFinite(grade) ? Math.trunc(grade) : null,
      kpis: z.array(kpiSchema).parse(r.kpis ?? []), submitted: r.submitted, released: r.released, rated: r.rated, revision: Number(r.revision) };
  });
}

/** The audit row of one line a BU KPI changed. */
export async function auditBuKpiLineTx(tx: Tx, ctx: SessionContext, setupId: string, c: Pick<Change, 'reviewId' | 'what' | 'before' | 'after'>) {
  await auditAssessmentAdminTx(tx, ctx, c.reviewId, `bu-kpi-line-${c.what}`, { setupId, kpiId: (c.before ?? c.after)!.id, before: c.before, after: c.after });
}
/** Their KPI lines are theirs to redo: a line was lost, or the weights no longer make 100%. It emails nobody: a unit KPI
 * line is Group People's to fill, and OneHR sends nothing for a line taken off or a weight. */
export async function buKpiRedoTx(tx: Tx, ctx: SessionContext, reviewId: string, setupId: string, totalBp: number) {
  await auditAssessmentAdminTx(tx, ctx, reviewId, 'bu-kpi-redo', { setupId, totalBp });
}

/** One write and one audit row a person. A line taken off or given back, or a total no longer 100%, is theirs to redo. */
async function writeCarried(tx: Tx, ctx: SessionContext, unit: { policy: Policy; companyId: string }, setupId: string, rows: (HolderRow & { revision: number })[], changes: Change[], wrong: Total[]) {
  const latest = new Map(changes.map((c) => [c.reviewId, c.kpis]));
  let remoderated = 0;
  // A line already answered: the database keeps the answer and hands a moderation back where the figures moved.
  const revision = new Map(rows.map((r) => [r.reviewId, r.revision]));
  const answered = new Set<string>();
  for (const c of changes) {
    if (!c.answered || !c.after) continue;
    const card = c.kpis.every((k) => k.locked) && totalOf(c.kpis) === 10000 ? scorecard(c.kpis, unit.policy, unit.companyId, true) : null;
    const rating = card?.score != null ? card : null;
    const [done] = await tx.execute<{ out: { line: unknown; remoderated: boolean } }>(sql`select app.onehr_retarget_unit_kpi(${c.reviewId}::uuid, ${revision.get(c.reviewId)!}::integer,
      ${c.after.id}::uuid, ${JSON.stringify(c.after)}::jsonb, ${rating?.band ?? null}::text, ${rating ? String(rating.score) : null}::numeric) as out`);
    c.after = kpiSchema.parse(done!.out.line);
    if (done!.out.remoderated) remoderated++;
    answered.add(c.reviewId);
  }
  const submitted = new Set(rows.filter((r) => r.submitted).map((r) => r.reviewId));
  for (const [reviewId, kpis] of latest) {
    if (answered.has(reviewId)) continue;
    // The one line Group People still had to fill came off: the rating follows, as it does when they fill it.
    const final = submitted.has(reviewId) && kpis.every((k) => k.locked) && totalOf(kpis) === 10000 ? scorecard(kpis, unit.policy, unit.companyId, true) : null;
    await touchReview(tx, reviewId, { kpis, ...(final?.score != null ? { managerPerformance: final.band, managerScore: String(final.score) } : {}) });
  }
  for (const c of changes) await auditBuKpiLineTx(tx, ctx, setupId, c);
  const off = new Map(wrong.map((w) => [w.reviewId, w.totalBp]));
  const lost = new Set(changes.filter((c) => c.what === 'removed' || c.what === 'returned').map((c) => c.reviewId));
  for (const row of rows) {
    if (!latest.has(row.reviewId) || !(lost.has(row.reviewId) || off.has(row.reviewId))) continue;
    await buKpiRedoTx(tx, ctx, row.reviewId, setupId, off.get(row.reviewId) ?? 10000);
  }
  return { withResults: answered.size, remoderated };
}

/** What to tell the admin about totals; names, never a rescale. */
function totalsNote(wrong: Total[]): string {
  if (!wrong.length) return '';
  const named = wrong.slice(0, 10).map((w) => `${w.name} (${w.totalBp / 100}%)`).join(', ');
  return ` Weightages must total exactly 100%: ${named}${wrong.length > 10 ? ` and ${wrong.length - 10} more` : ''}.`;
}

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

type LibraryRow = { id: string; name: string; company_id: string | null; bu_level: boolean | null; unit: string | null; category: string | null };

async function libraryRows(tx: Tx, companyId: string, everything: boolean) {
  return tx.execute<LibraryRow>(sql`select l.id, l.name, l.company_id, l.bu_level, l.template->>'unit' as unit, l.template->>'category' as category
    from performance_kpi_library l
    where l.archived_at is null and (${everything} or l.bu_level)
      and (l.company_id = ${companyId}::uuid or (l.company_id is null and l.group_company_id is not null and app.is_company_descendant(${companyId}::uuid, l.group_company_id)))
    order by lower(l.name), l.company_id nulls last`);
}

/** An Early Year's choices: the unit's departments and people taking part. */
async function earlyChoices(tx: Tx, cycleId: string, companyId: string) {
  const rows = await unitRows(tx, cycleId, companyId);
  return {
    departments: [...new Set(rows.map((r) => (r.department ?? '').trim()).filter(Boolean))].sort(),
    people: rows.map((r) => ({ reviewId: r.reviewId, name: r.name, code: r.code })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** What the page may offer: whether to draw write controls, and for the super admin the library KPIs not yet BU-level. */
export async function getBuKpiWriteOptions(ctx: SessionContext, cycleId: string, companyId: string) {
  z.uuid().parse(cycleId); z.uuid().parse(companyId);
  return withPerformanceTenant(ctx, async (tx) => {
    const access = await mayWrite(tx, ctx, cycleId, companyId);
    if (!access.may) return { mayWrite: false, notBuLevel: [] as { id: string; name: string }[], early: null };
    const early = isEarlyYearCycle((await loadCycle(tx, cycleId, false)).policy) ? await earlyChoices(tx, cycleId, companyId) : null;
    const rows = access.isSuper ? await libraryRows(tx, companyId, true) : [];
    const taken = new Set(rows.filter((r) => r.bu_level).map((r) => r.name.trim().toLowerCase()));
    return { mayWrite: true, early, notBuLevel: rows.filter((r) => !taken.has(r.name.trim().toLowerCase())).map((r) => ({ id: r.id, name: r.name })) };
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
    const { cycle, isSuper } = await openCycle(tx, ctx, v.cycleId, v.companyId);
    const [old] = v.setupId ? await tx.execute<{ id: string; name: string; weight_mode: string; carriers: string; weight_bp: number | null; weight_bands: unknown; library_id: string | null; category: string }>(sql`select id, name, weight_mode, carriers, weight_bp, weight_bands, library_id, category from performance_onehr_bu_kpi
      where id = ${v.setupId}::uuid and cycle_id = ${v.cycleId}::uuid and company_id = ${v.companyId}::uuid and taken_off_at is null for update`) : [];
    if (v.setupId && !old) throw Error('That BU KPI is no longer saved for this unit.');
    let entry: LibraryRow | undefined;
    if (!old) {
      const rows = await libraryRows(tx, v.companyId, isSuper);
      entry = rows.find((r) => r.id === v.libraryId);
      if (!entry) throw Error('Pick a BU-level KPI from the library.');
    }
    const name = old?.name ?? entry!.name;
    const early = isEarlyYearCycle(cycle.policy);
    const mode = v.carriers ?? (early ? 'everyone' : 'holders');
    if (!early && mode !== 'holders') {
      throw Error(`'${name}': outside an Early Year a BU KPI goes only on those who carry it now: their KPIs already add up to 100%.`);
    }
    // Outside an Early Year each person keeps the weight on their line, whatever an older setting recorded.
    const weightMode = v.weightMode ?? (early ? 'grade' : 'own');
    if (!early && weightMode !== 'own') {
      throw Error(`'${name}': outside an Early Year each person keeps the weight on their line.`);
    }
    const rows = await unitRows(tx, v.cycleId, v.companyId);
    const choice = { departments: [] as string[], min: null as number | null, max: null as number | null, reviewIds: [] as string[], name };
    if (mode === 'holders') {
      if (!rows.some((r) => heldLine(r.kpis, old?.id ?? null, name))) throw Error(`'${name}': nobody in the unit carries it now.`);
    } else if (mode === 'departments') {
      const there = new Set(rows.map((r) => (r.department ?? '').trim()).filter(Boolean));
      choice.departments = [...new Set(v.departments.map((d) => d.trim()))].filter((d) => there.has(d)).sort();
      if (!choice.departments.length) throw Error(`'${name}': tick at least one department to carry it.`);
    } else if (mode === 'grade') {
      const refusal = `'${name}': the grades that carry it must be numbers.`;
      choice.min = grade(v.minGrade, refusal);
      choice.max = grade(v.maxGrade, refusal);
      if (choice.min === null && choice.max === null) throw Error(`'${name}': give the lowest grade, the highest, or both.`);
      if (choice.min !== null && choice.max !== null && choice.min > choice.max) throw Error(`'${name}': the lowest grade is above the highest.`);
    } else if (mode === 'pick') {
      choice.reviewIds = rows.filter((r) => v.people.includes(r.reviewId)).map((r) => r.reviewId);
      if (!choice.reviewIds.length) throw Error(`'${name}': pick at least one person to carry it.`);
    }
    // 'holders' is read off the lines themselves; a line this setting linked still counts after a rename.
    const covers = (r: HolderRow) => mode === 'holders' ? Boolean(heldLine(r.kpis, old?.id ?? null, name)) : coversPerson(mode, choice, r);
    const covered = rows.filter(covers);
    if (!covered.length) throw Error(`'${name}': nobody taking part in the unit is covered by that choice.`);
    if (cycle.policy.kind === 'mid_year') throw Error(`'${name}': the Mid-Year has its own figures, and carrying them to people's lines is not built yet. Nothing was saved.`);

    const band = cycle.policy.bBands.find((b) => b.companyId === v.companyId);
    if (band) {
      if (v.threshold === null || v.target === null) throw Error(`'${name}' needs Threshold and Target (Mechanism B).`);
    } else if (v.rates.some((r) => r === null)) throw Error(`'${name}' needs Rate 1-5 (Mechanism A).`);
    const scoring = draftScoringSchema.parse(band
      ? { mechanism: 'B', method: v.method, variant: band.variant, threshold: v.threshold, target: v.target, multiple: v.multiple, excellence: band.variant === 'excellence' ? v.excellence : null }
      : { mechanism: 'A', method: v.method, rates: v.rates });
    const wrong = scaleError(scoring, name);
    if (wrong) throw Error(wrong);

    let weightBp: number | null = null;
    let weightBands: z.infer<typeof weightBandSchema>[] = [];
    if (weightMode === 'own' && mode !== 'holders') {
      throw Error(`'${name}': keeping each person's own weight goes with those who carry it now.`);
    } else if (weightMode === 'grade') {
      weightBands = gradeBands(name, v.bands);
      const none = covered.filter((r) => r.grade === null).length;
      if (none) throw Error(`'${name}': ${people(none)} carrying it have a grade that isn't a number, so no band fits them: use one weight for all, or fix their grade.`);
    } else if (weightMode === 'one') {
      if (v.weightPct === null) throw Error(`'${name}': give its weight on their scorecard.`);
      weightBp = Math.round(v.weightPct * 100);
      if (weightBp <= 0 || weightBp > 10000) throw Error(`'${name}': its weight must be above 0 and at most 100%.`);
    }
    const unit = kpiUnitNormalise(v.unit || entry?.unit) ?? '';
    const json = JSON.stringify(scoring);
    const chosen = {
      departments: choice.departments, ...(choice.min === null ? {} : { min: choice.min }), ...(choice.max === null ? {} : { max: choice.max }),
      people: covered.map((r) => r.code).filter(Boolean).sort(),
    };
    const bandsJson = JSON.stringify(weightBands);
    let id: string, libraryId: string | null = null;
    if (old) {
      id = old.id;
      await tx.execute(sql`update performance_onehr_bu_kpi set unit_of_measure = ${unit}, scoring = ${json}::jsonb, carriers = ${mode},
        carriers_config = (carriers_config - 'departments' - 'min' - 'max' - 'people') || ${JSON.stringify(chosen)}::jsonb,
        weight_mode = ${weightMode}, weight_bp = ${weightBp}::int, weight_bands = ${bandsJson}::jsonb,
        updated_at = now(), updated_by = ${ctx.userId ?? null}::uuid where id = ${id}::uuid`);
    } else {
      const made = entry!.bu_level ? null : await markBuLevel(tx, entry!, v.companyId);
      const config = JSON.stringify({ ...chosen, ...(made ? { made: made.made } : {}) });
      libraryId = made?.id ?? entry!.id;
      const [row] = await tx.execute<{ id: string }>(sql`insert into performance_onehr_bu_kpi
        (tenant_id, cycle_id, company_id, library_id, name, category, unit_of_measure, scoring, carriers, carriers_config, weight_mode, weight_bp, weight_bands, updated_by)
        values (${ctx.tenantId}::uuid, ${v.cycleId}::uuid, ${v.companyId}::uuid, ${libraryId}::uuid, ${name}, ${entry!.category ?? ''}, ${unit},
          ${json}::jsonb, ${mode}, ${config}::jsonb, ${weightMode}, ${weightBp}, ${bandsJson}::jsonb, ${ctx.userId ?? null}::uuid) returning id`);
      id = row.id;
    }
    const carried = carrySave({
      id, name, unit, scoring, libraryId: old ? old.library_id : libraryId, category: old ? old.category : entry!.category ?? '',
      weightMode, weightBp, weightBands, ...(early ? { covers } : {}),
    }, rows);
    const done = await writeCarried(tx, ctx, { policy: cycle.policy, companyId: v.companyId }, id, rows, carried.changes, carried.wrongTotals);
    const counts = { updated: carried.changes.length, held: carried.held, differs: carried.differs, released: carried.released, ...done };
    await auditAssessmentAdminTx(tx, ctx, id, 'bu-kpi-saved', { cycleId: v.cycleId, companyId: v.companyId, name, unit, scoring, weightBp, added: !old, ...counts });
    const note = `Saved. ${people(counts.updated)} updated.`
      + (counts.withResults ? ` ${people(counts.withResults)} with results took the target.` : '')
      + (counts.remoderated ? ` ${counts.remoderated} went back to their moderators.` : '')
      + (counts.differs ? ` ${people(counts.differs)} held: the method or unit differs.` : '')
      + (counts.held > counts.differs ? ` ${people(counts.held - counts.differs)} held: someone acted on the line.` : '')
      + (counts.released ? ` ${people(counts.released)} whose rating is set or result released left as they were.` : '')
      + totalsNote(carried.wrongTotals);
    return { id, name, note, ...counts, wrongTotals: carried.wrongTotals };
  });
}

export async function takeOffBuKpi(ctx: SessionContext, input: unknown) {
  const v = z.object({ cycleId: z.uuid(), companyId: z.uuid(), setupId: z.uuid() }).parse(input);
  return withPerformanceTenant(ctx, async (tx) => {
    const { cycle } = await openCycle(tx, ctx, v.cycleId, v.companyId);
    const [old] = await tx.execute<{ name: string; library_id: string | null; made: string | null }>(sql`select name, library_id, carriers_config->>'made' as made
      from performance_onehr_bu_kpi where id = ${v.setupId}::uuid and cycle_id = ${v.cycleId}::uuid and company_id = ${v.companyId}::uuid and taken_off_at is null for update`);
    if (!old) throw Error('That BU KPI is no longer saved for this unit.');
    const rows = await unitRows(tx, v.cycleId, v.companyId);
    const carried = carryTakeOff(v.setupId, rows);
    await writeCarried(tx, ctx, { policy: cycle.policy, companyId: v.companyId }, v.setupId, rows, carried.changes, carried.wrongTotals);
    const removed = carried.changes.filter((c) => c.what === 'removed').length;
    const counts = { removed, returned: carried.changes.length - removed, held: carried.held };
    const note = `${counts.removed} taken off, ${counts.returned} given back as they were` + (counts.held ? `, ${counts.held} held: someone acted on them` : '') + '.' + totalsNote(carried.wrongTotals);
    // With lines held the setting stays, so they still have something to read.
    if (!carried.held) {
      await tx.execute(sql`update performance_onehr_bu_kpi set taken_off_at = now(), taken_off_by = ${ctx.userId ?? null}::uuid where id = ${v.setupId}::uuid`);
      if (old.made && old.library_id) {
        await tx.execute(sql`update performance_kpi_library set bu_level = false, revision = revision + 1,
          archived_at = case when ${old.made === 'copy'} then now() else archived_at end where id = ${old.library_id}::uuid`);
      }
    }
    await auditAssessmentAdminTx(tx, ctx, v.setupId, 'bu-kpi-taken-off', { cycleId: v.cycleId, companyId: v.companyId, name: old.name, stays: carried.held > 0, ...counts });
    return { name: old.name, note: carried.held ? `Still a BU KPI: ${note}` : `No longer a BU KPI: ${note}`, ...counts, wrongTotals: carried.wrongTotals };
  });
}

/** The unit's BU KPIs as set up now, and how many carry each. */
export async function unitSetups(tx: Tx, cycleId: string, companyId: string) {
  const rows = await tx.execute<{ id: string; library_id: string | null; name: string; category: string | null; unit: string | null; scoring: unknown; carriers: string; weight_mode: string; people: string[] | null; linked: number }>(sql`
    select s.id, s.library_id, s.name, s.category, s.unit_of_measure as unit, s.scoring, s.carriers, s.weight_mode, s.carriers_config->'people' as people,
      (select count(*)::int from performance_onehr_review r, jsonb_array_elements(r.kpis) k where r.cycle_id = s.cycle_id and r.company_id = s.company_id and k->>'buKpiId' = s.id::text) as linked
    from performance_onehr_bu_kpi s where s.cycle_id = ${cycleId}::uuid and s.company_id = ${companyId}::uuid and s.taken_off_at is null order by s.name, s.id`);
  return rows.map((s) => ({ id: s.id, libraryId: s.library_id, name: s.name, category: s.category ?? '', unit: s.unit ?? '', scoring: draftScoringSchema.parse(s.scoring),
    carriers: s.carriers, weightMode: s.weight_mode, people: s.people ?? [], linked: s.linked }));
}

type One = { cycleId: string; companyId: string; reviewId: string; setupId: string };
/** What putting one person on a unit KPI, or taking them off, shares: the unit's own checks, then their row and the setup. */
async function openOne(tx: Tx, ctx: SessionContext, v: One) {
  const { cycle, isSuper } = await openCycle(tx, ctx, v.cycleId, v.companyId);
  if (!isSuper) throw Error('You have view access only on BU KPIs.');
  if (isEarlyYearCycle(cycle.policy)) throw Error(EARLY_YEAR_UNIT);
  await tx.execute(sql`select 1 from performance_onehr_bu_kpi where id = ${v.setupId}::uuid for update`);
  const setup = (await unitSetups(tx, v.cycleId, v.companyId)).find((s) => s.id === v.setupId);
  const row = (await unitRows(tx, v.cycleId, v.companyId)).find((r) => r.reviewId === v.reviewId);
  if (!setup || !row || row.released) throw Error('That line is not on a BU KPI of their unit.');
  return { unit: { policy: cycle.policy, companyId: v.companyId }, setup, row };
}
const keepPeople = (tx: Tx, ctx: SessionContext, setupId: string, codes: Iterable<string>) => tx.execute(sql`update performance_onehr_bu_kpi
  set carriers_config = carriers_config || ${JSON.stringify({ people: [...new Set(codes)].sort() })}::jsonb, updated_at = now(), updated_by = ${ctx.userId ?? null}::uuid where id = ${setupId}::uuid`);

/** Puts one person on their unit's KPI at their own weight, at the unit's figures (OneHR `_bu_kpi_add_one`). */
export async function carryOne(tx: Tx, ctx: SessionContext, v: One & { weight: number; line: Partial<KPI> }): Promise<KPI> {
  const { unit, setup, row } = await openOne(tx, ctx, v);
  const problem = unitOnProblem(setup, row.kpis, setup.name, v.weight);
  if (problem) throw Error(problem);
  const { changes: [c], wrongTotals } = carrySave({ ...setup, weightMode: 'one', weightBp: Math.round(v.weight * 100), weightBands: [], covers: () => true }, [row]);
  if (c?.what !== 'added' || !c.after) throw Error('That did not come out as planned, so nothing was changed.');
  // Outside an Early Year nobody sets KPIs any more, so the line is set as it goes on.
  const line: KPI = { ...c.after, ...v.line, scoring: completeScoring(c.after.scoring) };
  await writeCarried(tx, ctx, unit, setup.id, [row], [{ ...c, after: line, kpis: c.kpis.map((k) => (k.id === line.id ? line : k)) }], wrongTotals);
  await keepPeople(tx, ctx, setup.id, [...setup.people, ...(row.code ? [row.code] : [])]);
  return line;
}

/** Takes one person off their unit's KPI (OneHR `_bu_kpi_remove_one`): true when their own line came back as it was. */
export async function dropOne(tx: Tx, ctx: SessionContext, v: One & { acted: boolean }): Promise<boolean> {
  const { unit, setup, row } = await openOne(tx, ctx, v);
  const problem = unitOffProblem(setup, row.code, setup.linked, v.acted);
  if (problem) throw Error(problem);
  const { changes, held, wrongTotals } = carryTakeOff(setup.id, [row]);
  if (held || changes.length !== 1) throw Error('That did not come out as planned, so nothing was changed.');
  await writeCarried(tx, ctx, unit, setup.id, [row], changes, wrongTotals);
  await keepPeople(tx, ctx, setup.id, setup.people.filter((c) => c !== row.code));
  return changes[0]!.what === 'returned';
}
