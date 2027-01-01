/**
 * The super admin adds one KPI line to one person, or takes one off, from the person's page (OneHR `admin_person_kpi`,
 * `_person_kpi_add_bu`, `_person_kpi_take_off_bu`). A library KPI is written here; the unit's own KPI goes through the
 * unit's writer (bu-kpi-write-service.ts). Once they have submitted, only an added line opens for them.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { carryOne, dropOne, unitSetups } from './bu-kpi-write-service';
import { lineActedOn, totalOf } from './bu-kpi-carry-model';
import { chairBarred } from './chair-model';
import { chairState } from './chair-state';
import { loadKpiAdminAccess, ownsCompany } from './kpi-admin-access';
import { completeScoring, draftScoringSchema, isEarlyYearCycle, kpiSchema, scorecard, type KPI, type Scoring } from './model';
import { EARLY_YEAR_UNIT, KPI_FIND_LIMIT, kpiAddProblem, kpiLineName, kpiOffProblem, unitOffProblem, unitOnProblem } from './person-kpi-model';
import { queueRedoEmail, redoEmailGoes } from './redo-email';
import { audit, isSelf, loadReview, revision, touchReview } from './review-access';
import { availableKpiLibraryTx } from './service';

async function openCard(tx: Tx, ctx: SessionContext, reviewId: string, lock: boolean) {
  const r = await loadReview(tx, reviewId, lock);
  if (!(await loadKpiAdminAccess(tx, ctx, r.row.cycleId)).isSuper || !await ownsCompany(tx, r.row.companyId)) throw Error('Performance administrator access is required.');
  if (await isSelf(tx, r.row.employmentId)) throw Error('Ask another administrator to change your own KPIs.');
  if (!r.cycle.policy.modules.pm || !['open', 'calibration'].includes(r.cycle.native.status)) throw Error('There is no active cycle to change.');
  const [state] = await tx.execute<{ taking: boolean; open: boolean; name: string | null; code: string | null; moderator: string | null; entered: string[] }>(sql`select
      app.assessment_review_participates(${reviewId}::uuid) as taking, app.onehr_kpis_entered(${reviewId}::uuid) as entered,
      app.onehr_added_item_open(${reviewId}::uuid) and not ${reviewId}::uuid = any((select app.onehr_unit_kpi_released(${r.row.cycleId}::uuid, ${r.row.companyId}::uuid))::uuid[]) as open,
      (select l.full_name from app.onehr_person_labels(array[${r.row.employmentId}]::uuid[]) l) as name,
      (select e.employee_code from employment e where e.id = ${r.row.employmentId}::uuid) as code,
      (select m.id from employment m join employment e on e.id = ${r.row.employmentId}::uuid where m.id = ${r.native.reviewerEmploymentId}::uuid and m.person_id <> e.person_id
        and (m.terminated_on is null or m.terminated_on > (now() at time zone 'Asia/Kuala_Lumpur')::date)) as moderator`);
  const name = state?.name ?? 'This person';
  if (!state?.taking) throw Error(`${name} isn't taking part in ${r.cycle.native.name}. Add them on Taking part first.`);
  if (!state.open) throw Error(`${name}'s ${r.cycle.native.name} performance result is released, so their KPI lines are final.`);
  if (r.row.managerPerformance) throw Error(`${name}'s performance rating is set, so their KPI lines are final. Reopen it with their moderator first.`);
  const barred = chairBarred(await chairState(tx), r.row.employmentId, r.native.reviewerEmploymentId);
  return { ...r, name, code: state.code, entered: new Set(state.entered), moderator: state.moderator && !barred.includes(state.moderator) ? state.moderator : null,
    submitted: !!r.row.resultsSubmittedAt };
}
type Card = Awaited<ReturnType<typeof openCard>>;

const actedOn = (r: Card, k: KPI) => r.entered.has(k.id) || lineActedOn({ submitted: r.submitted } as Parameters<typeof lineActedOn>[0], k);

export type PersonKpiLine = { id: string; title: string; weightBp: number; ofUnit: boolean; entered: boolean; /** Why it stays; null = it may come off. */ stays: string | null };
/** `emails`: adding one would email them, so the confirm box asks. */
export type PersonKpiCard = { revision: number; submitted: boolean; emails: boolean; lines: PersonKpiLine[] };

/** Their lines, each saying whether it may come off. Whether they entered something, never what. */
export async function personKpiCard(ctx: SessionContext, reviewId: string): Promise<PersonKpiCard> {
  return withPerformanceTenant(ctx, async (tx) => {
    const r = await openCard(tx, ctx, reviewId, false);
    const setups = r.kpis.some((k) => k.buKpiId) ? await unitSetups(tx, r.row.cycleId, r.row.companyId) : [];
    const early = isEarlyYearCycle(r.cycle.policy);
    return {
      revision: r.row.revision, submitted: r.submitted, emails: await redoEmailGoes(tx, 'kpi', r.row.cycleId, r.row.employmentId),
      lines: r.kpis.map((k) => {
        const setup = setups.find((s) => s.id === k.buKpiId);
        return { id: k.id, title: k.title, weightBp: k.weightBp, ofUnit: !!k.buKpiId, entered: r.entered.has(k.id),
          stays: !k.buKpiId ? kpiOffProblem(k) : early ? EARLY_YEAR_UNIT : unitOffProblem(setup, r.code, setup?.linked ?? 0, actedOn(r, k)) };
      }),
    };
  });
}

export type KpiFind = { id: string; kind: 'library' | 'unit'; title: string; category: string; unit: string; scoring: Scoring; /** Why it cannot go on; null = it may. */ why: string | null };
export type KpiFinds = { total: number; rows: KpiFind[] };

/** The KPIs of this person's library, and their unit's own, whose name holds the typed letters. */
export async function findPersonKpis(ctx: SessionContext, reviewId: string, query: string): Promise<KpiFinds> {
  const q = z.string().max(200).parse(query).trim().toLowerCase();
  return withPerformanceTenant(ctx, async (tx) => {
    const r = await openCard(tx, ctx, reviewId, false);
    if (q.length < 2) return { total: 0, rows: [] };
    const early = isEarlyYearCycle(r.cycle.policy);
    const unit: KpiFind[] = (await unitSetups(tx, r.row.cycleId, r.row.companyId)).map((s) => ({
      id: s.id, kind: 'unit', title: s.name, category: s.category, unit: s.unit, scoring: s.scoring, why: early ? EARLY_YEAR_UNIT : unitOnProblem(s, r.kpis, s.name, null) }));
    const library: KpiFind[] = (await ownLibrary(tx, r)).map((l) => ({ id: l.id, kind: 'library', title: l.title, category: l.category ?? '', unit: l.unit ?? '', scoring: l.defaultScoring, why: null }));
    const hits = [...unit, ...library].filter((k) => k.title.toLowerCase().includes(q));
    return { total: hits.length, rows: hits.slice(0, KPI_FIND_LIMIT) };
  });
}

/** Their library without the unit's KPIs: those go on from the unit's own setup. */
async function ownLibrary(tx: Tx, r: Card) {
  const rows = await availableKpiLibraryTx(tx, r);
  const unitOwn = new Set((await tx.execute<{ id: string }>(sql`select id from performance_kpi_library where bu_level is true`)).map((l) => l.id));
  return rows.filter((l) => !unitOwn.has(l.id));
}

const base = { reviewId: z.uuid(), expected: z.number().int(), weight: z.number(), email: z.boolean().default(true) };
const addSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unit'), id: z.uuid(), ...base }),
  z.object({ kind: z.literal('library'), id: z.uuid(), ...base, focus: z.string().max(300).default(''), unit: z.string().max(100).default(''), scoring: draftScoringSchema }),
]);

/** Returns whether they had already submitted, so that only the new line opens for them. */
export async function addPersonKpi(ctx: SessionContext, raw: z.input<typeof addSchema>): Promise<{ title: string; submitted: boolean; ofUnit: boolean }> {
  const input = addSchema.parse(raw);
  return withPerformanceTenant(ctx, async (tx) => {
    const r = await openCard(tx, ctx, input.reviewId, true);
    revision(r.row.revision, input.expected);
    const withheld = !input.email && await redoEmailGoes(tx, 'kpi', r.row.cycleId, r.row.employmentId);
    const theirs = { moderatorEmploymentId: r.moderator, moderatorSource: 'line' as const, setting: 'approved' as const,
      approvalChain: r.moderator ? [{ employmentId: r.moderator, actual: null, remark: '', at: null }] : [] };
    let line: KPI;
    if (input.kind === 'unit') {
      line = await carryOne(tx, ctx, { cycleId: r.row.cycleId, companyId: r.row.companyId, reviewId: input.reviewId, setupId: input.id, weight: input.weight, line: theirs });
    } else {
      const pick = (await ownLibrary(tx, r)).find((l) => l.id === input.id);
      if (!pick) {
        const [ofUnit] = await tx.execute<{ name: string }>(sql`select name from performance_kpi_library where id = ${input.id}::uuid and bu_level is true`);
        throw Error(ofUnit ? `'${ofUnit.name}' is a BU KPI: it goes on a scorecard from the BU KPI page, not here.` : "Pick a KPI from the KPI library. A KPI that isn't there is added to the KPI library first.");
      }
      const asks = pick.defaultScoring, s = input.scoring;
      if (s.mechanism !== asks.mechanism || s.mechanism === 'B' && asks.mechanism === 'B' && s.variant !== asks.variant) throw Error('This record changed. Reload before saving.');
      const problem = kpiAddProblem(r.kpis, { title: pick.title, unit: pick.unit ?? '' }, input, r.name);
      if (problem) throw Error(problem);
      line = kpiSchema.parse({
        id: crypto.randomUUID(), title: kpiLineName(pick.title, input.focus), category: pick.category, description: pick.description, weightBp: Math.round(input.weight * 100),
        unit: input.unit, scoring: completeScoring(s), libraryId: pick.id, ...theirs, settingApprovals: [], settingRemark: '',
        actual: null, note: '', approvedActual: null, moderationRemark: '', locked: false,
      });
      await touchReview(tx, input.reviewId, { kpis: [...r.kpis, line] });
    }
    await audit(tx, ctx, input.reviewId, 'kpi-added', { added: [{ id: line.id, title: line.title, weightBp: line.weightBp }], from: input.kind, submitted: r.submitted, ...(withheld ? { notEmailed: true } : {}) });
    if (input.email) await queueRedoEmail(tx, 'kpi', r.row.cycleId, r.row.employmentId);
    return { title: line.title, submitted: r.submitted, ofUnit: input.kind === 'unit' };
  });
}

const offSchema = z.object({ reviewId: z.uuid(), expected: z.number().int(), kpiId: z.uuid(), reason: z.string().trim().max(300).default('') });

/** The line comes off with whatever was entered on it, which is why that asks for a reason. It emails nobody. */
export async function takeOffPersonKpi(ctx: SessionContext, raw: z.input<typeof offSchema>): Promise<{ title: string; returned: boolean }> {
  const input = offSchema.parse(raw);
  return withPerformanceTenant(ctx, async (tx) => {
    const r = await openCard(tx, ctx, input.reviewId, true);
    revision(r.row.revision, input.expected);
    const line = r.kpis.find((k) => k.id === input.kpiId);
    if (!line) throw Error('This record changed. Reload before saving.');
    let returned = false;
    if (line.buKpiId) {
      returned = await dropOne(tx, ctx, { cycleId: r.row.cycleId, companyId: r.row.companyId, reviewId: input.reviewId, setupId: line.buKpiId, acted: actedOn(r, line) });
    } else {
      const problem = kpiOffProblem(line);
      if (problem) throw Error(problem);
      if (r.entered.has(line.id) && !input.reason) throw Error(`${r.name} has entered something on '${line.title}'. Give a reason to delete it.`);
      const kpis = r.kpis.filter((k) => k.id !== line.id);
      // It was the one line still to be moderated: the rating follows, as it does when a moderator settles the last one.
      const final = r.submitted && kpis.every((k) => k.locked) && totalOf(kpis) === 10000 ? scorecard(kpis, r.cycle.policy, r.row.companyId, true) : null;
      await touchReview(tx, input.reviewId, { kpis, ...(final?.score != null ? { managerPerformance: final.band, managerScore: String(final.score) } : {}) });
    }
    await audit(tx, ctx, input.reviewId, 'kpi-removed', { kpiId: line.id, title: line.title, weightBp: line.weightBp, ofUnit: !!line.buKpiId, returned, ...(input.reason ? { reason: input.reason } : {}) });
    return { title: line.title, returned };
  });
}
