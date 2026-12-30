/**
 * The admin adds a competency to one person's list (OneHR `admin_person_competency`, add). Before they submit it joins
 * their list; after they submit only the new one opens for them (the database marks it), and their other answers and
 * remark stay. Refused once their manager has reviewed.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadAccess } from './access-store';
import { competencyAddKinds, competencyAddPlan, findCompetencies, type CompetencyFind } from './competency-add-model';
import { ownsCompany } from './kpi-admin-access';
import { queueRedoEmail, redoEmailGoes } from './redo-email';
import { audit, isSelf, loadReview, revision, touchReview } from './review-access';

async function openList(tx: Tx, ctx: SessionContext, reviewId: string, lock: boolean) {
  const r = await loadReview(tx, reviewId, lock);
  const [cycle] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_cycle_admin(${r.row.cycleId}::uuid) as ok`);
  if (!cycle?.ok || !(await loadAccess(tx, ctx)).admin('competency.add') || !await ownsCompany(tx, r.row.companyId)) throw Error('Performance administrator access is required.');
  if (await isSelf(tx, r.row.employmentId)) throw Error('Ask another administrator to change your own competencies.');
  if (!r.cycle.policy.modules.tm || !['open', 'calibration'].includes(r.cycle.native.status)) throw Error('There is no active cycle to change.');
  if (r.row.competencyStatus === 'reviewed') throw Error(`Their manager has reviewed the self-assessment, so the list is final for ${r.cycle.native.name}.`);
  const [state] = await tx.execute<{ open: boolean; name: string | null }>(sql`select app.onehr_competency_add_open(${reviewId}::uuid) as open,
    (select l.full_name from app.onehr_person_labels(array[${r.row.employmentId}]::uuid[]) l) as name`);
  if (!state?.open) throw Error(`${state?.name ?? 'This person'}'s ${r.cycle.native.name} potential result is released, so their competencies are final.`);
  return { ...r, name: state.name ?? 'This person', library: r.cycle.policy.skills ?? [] };
}

/** `emails`: adding one would email them, so the confirm box asks. */
export type CompetencyFinds = { revision: number; total: number; rows: CompetencyFind[]; emails: boolean };

/** What the library holds for the typed letters, each row saying what may be added. */
export async function findPersonCompetencies(ctx: SessionContext, reviewId: string, query: string): Promise<CompetencyFinds> {
  const q = z.string().max(200).parse(query);
  return withPerformanceTenant(ctx, async (tx) => {
    const r = await openList(tx, ctx, reviewId, false);
    return { revision: r.row.revision, emails: await redoEmailGoes(tx, 'tc_add', r.row.cycleId, r.row.employmentId), ...findCompetencies(r.library, r.competencies, q) };
  });
}

const inputSchema = z.object({ reviewId: z.uuid(), expected: z.number().int(), skillId: z.string().min(1).max(100), kind: z.enum(competencyAddKinds), email: z.boolean().default(true) });

/** Returns whether they had already submitted, so that only the new one opens for them. */
export async function addPersonCompetency(ctx: SessionContext, raw: z.input<typeof inputSchema>): Promise<{ submitted: boolean }> {
  const input = inputSchema.parse(raw);
  return withPerformanceTenant(ctx, async (tx) => {
    const r = await openList(tx, ctx, input.reviewId, true);
    revision(r.row.revision, input.expected);
    const plan = competencyAddPlan(r.library, r.competencies, input.skillId, input.kind, r.name);
    if ('problem' in plan) throw Error(plan.problem);
    const added = plan.add.map((s) => ({ ...s, self: null, manager: null, selfRemark: '', managerRemark: '' }));
    const submitted = r.row.competencyStatus === 'submitted';
    const withheld = !input.email && await redoEmailGoes(tx, 'tc_add', r.row.cycleId, r.row.employmentId);
    await touchReview(tx, input.reviewId, { competencies: [...r.competencies, ...added] });
    await audit(tx, ctx, input.reviewId, 'competency-added', {
      added: added.map((s) => ({ id: s.id, title: s.skillTitle ?? s.text, level: s.skillLevel ?? null, future: s.future })), submitted, ...(withheld ? { notEmailed: true } : {}),
    });
    if (input.email) await queueRedoEmail(tx, 'tc_add', r.row.cycleId, r.row.employmentId);
    return { submitted };
  });
}
