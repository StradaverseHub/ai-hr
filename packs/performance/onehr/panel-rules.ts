/**
 * The two 360 panel rules: how many raters a panel holds, and how many people one person rates in a cycle.
 * Ported from OneHR's `effective_panel_size`, `effective_assessor_cap`, `_assessor_load`, `_rater_cap_refusal`, the
 * "rules" action of its settings page and the cycle's own `set_rules` / `clear_rules`.
 *
 * `raterCapRefusal` is the one question every add asks, in the transaction that adds. It holds for every administrator,
 * the super admin included. Nobody is ever taken off a panel by it.
 */
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { onehrCycle, person, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { auditAssessmentAdminTx } from './admin-context';
import { onehrEmployment } from './employment-projection';
import { effectiveAssessorCap, effectivePanelSize } from './midyear-panel-model';
import { policySchema } from './model';
import { onehrLabel } from './person-labels';

/** 1 to 20, or 0 for No maximum. Null in a stored row: no answer there. */
const LARGEST = 20;
interface Stored { defaultSize: number | null; defaultCap: number | null; cycleSize: number | null; cycleCap: number | null }
/** Null is No maximum. */
export interface PanelRules { size: number | null; cap: number | null }

async function storedTx(tx: Tx, cycleId: string | null): Promise<Stored> {
  const [row] = await tx.execute<{ value: Stored | null }>(sql`SELECT app.onehr_panel_rules(${cycleId}::uuid) AS value`);
  if (!row?.value) throw new Error('The 360 panel rules are not available.');
  return row.value;
}
/** A stored number in the words OneHR's own readers take: 0 is "none", null is unset. */
const setting = (n: number | null) => (n === null ? null : n === 0 ? 'none' : String(n));
function effective(s: Stored): PanelRules {
  const settings = { panel_size: setting(s.defaultSize), assessor_cap: setting(s.defaultCap) };
  const own = { id: 0, panelSize: s.cycleSize, assessorCap: s.cycleCap };
  return { size: effectivePanelSize(settings, own), cap: effectiveAssessorCap(settings, own) };
}
/** The rules in force for a cycle; with no cycle, the default. */
export async function panelRulesTx(tx: Tx, cycleId: string | null): Promise<PanelRules> {
  return effective(await storedTx(tx, cycleId));
}

export interface RaterLoad { rates: number; onPanel: boolean }
/** Active panels per rater over the whole cycle, by employment, counted per person. `hold` locks the raters first. */
export async function raterLoadsTx(tx: Tx, q: { cycleId: string; reviewId?: string; employmentIds: readonly string[]; hold: boolean }): Promise<Map<string, RaterLoad>> {
  const ids = [...new Set(q.employmentIds)];
  if (!ids.length) return new Map();
  const rows = [...await tx.execute<{ id: string; rates: number; here: boolean }>(sql`
    SELECT rater_employment_id AS id, rates, on_panel AS here FROM app.onehr_rater_loads(${q.cycleId}::uuid,
      ${q.reviewId ?? null}::uuid, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)::uuid), ${q.hold})`)];
  return new Map(rows.map((r) => [r.id, { rates: r.rates, onPanel: r.here }]));
}

async function raterNamesTx(tx: Tx, ids: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const id of ids) {
    const [row] = await tx.select({ name: onehrLabel.labelOrPerson(person.fullName, onehrEmployment.id) })
      .from(onehrEmployment).leftJoin(person, eq(person.id, onehrEmployment.personId)).where(eq(onehrEmployment.id, id));
    if (row?.name) names.set(id, row.name);
  }
  return names;
}

/**
 * Why these raters can't be put on this review's panel, naming each one at the cap; null when they all can. Someone
 * already on the panel adds nobody, so they pass however many they rate. The raters stay locked until the transaction ends.
 */
export async function raterCapRefusal(tx: Tx, q: { cycleId: string; reviewId: string; employmentIds: readonly string[] }): Promise<string | null> {
  if (!q.employmentIds.length) return null;
  // Locked before the rule is read, so a cap lowered meanwhile is the one that counts.
  const loads = await raterLoadsTx(tx, { ...q, hold: true });
  const { cap } = await panelRulesTx(tx, q.cycleId);
  if (cap === null) return null;
  const full = [...loads].filter(([, l]) => !l.onPanel && l.rates >= cap);
  if (!full.length) return null;
  const names = await raterNamesTx(tx, full.map(([id]) => id));
  return full.map(([id, { rates }]) => `${names.get(id) || 'This person'} already rates ${rates} ${rates === 1 ? 'person' : 'people'} this cycle, `
    + 'the most allowed. The super admin sets that limit in Feedback › Settings › Panel rules.').join(' ');
}

/** What the settings page shows. `own` is the cycle's own answers (0: No maximum, null: follows the default). */
export async function getPanelRules(ctx: SessionContext, cycleId: string) {
  z.uuid().parse(cycleId);
  return withPerformanceTenant(ctx, async (tx) => {
    const s = await storedTx(tx, cycleId);
    const [who] = await tx.execute<{ ok: boolean }>(sql`SELECT app.onehr_ye_super() AS ok`);
    const fallback = effective({ ...s, cycleSize: null, cycleCap: null });
    return { inForce: effective(s), fallback, own: { size: s.cycleSize, cap: s.cycleCap }, canEdit: who?.ok === true };
  });
}

const answer = (what: string) => z.number({ error: `${what} must be a whole number, or No maximum.` })
  .int(`${what} must be a whole number, or No maximum.`)
  .min(0, `${what} must be between 1 and 20, or No maximum.`).max(LARGEST, `${what} must be between 1 and 20, or No maximum.`);
const answers = z.object({ size: answer('Panel size'), cap: answer('The most people one person rates') });

async function requireSuperTx(tx: Tx): Promise<void> {
  const [who] = await tx.execute<{ ok: boolean }>(sql`SELECT app.onehr_ye_super() AS ok`);
  if (who?.ok !== true) throw new Error('Only the super admin sets the 360 panel rules.');
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(app.current_tenant_id()::text || ':onehr-panel-rules', 0))`);
}
function checkThreshold(minValid: number, size: number | null, cycle: string): void {
  if (minValid > (size ?? LARGEST)) {
    throw new Error(`${cycle}: the Stage 1 threshold (${minValid}) must be between 1 and ${size === null ? LARGEST : `the panel size (${size})`}.`);
  }
}

/** The default, for the open cycles that follow it and every later one. A closed cycle keeps the rules it closed with. */
export async function savePanelRuleDefaults(ctx: SessionContext, raw: { size: number; cap: number }): Promise<void> {
  const next = answers.parse(raw);
  await withPerformanceTenant(ctx, async (tx) => {
    await requireSuperTx(tx);
    const before = await panelRulesTx(tx, null);
    const cycles = await tx.select({ id: reviewCycle.id, name: reviewCycle.name, status: reviewCycle.status, policy: onehrCycle.policy })
      .from(onehrCycle).innerJoin(reviewCycle, eq(reviewCycle.id, onehrCycle.cycleId)).where(eq(onehrCycle.tenantId, ctx.tenantId));
    for (const c of cycles) {
      const s = await storedTx(tx, c.id);
      if (c.status === 'closed') {
        if (s.cycleSize !== null && s.cycleCap !== null) continue;
        await writeCycleTx(tx, ctx, c.id, s.cycleSize ?? before.size ?? 0, s.cycleCap ?? before.cap ?? 0);
      } else if (s.cycleSize === null) checkThreshold(policySchema.parse(c.policy).minValid, next.size || null, c.name);
    }
    await tx.execute(sql`INSERT INTO public.onehr_panel_rule (tenant_id, cycle_id, panel_size, assessor_cap, updated_by)
      VALUES (${ctx.tenantId}::uuid, NULL, ${next.size}, ${next.cap}, ${ctx.userId}::uuid)
      ON CONFLICT (tenant_id) WHERE cycle_id IS NULL
      DO UPDATE SET panel_size = excluded.panel_size, assessor_cap = excluded.assessor_cap, updated_at = now(), updated_by = excluded.updated_by`);
    await auditAssessmentAdminTx(tx, ctx, ctx.tenantId, 'panel-rules-default-set', { before, after: { size: next.size || null, cap: next.cap || null } });
  });
}

async function writeCycleTx(tx: Tx, ctx: SessionContext, cycleId: string, size: number | null, cap: number | null): Promise<void> {
  await tx.execute(sql`INSERT INTO public.onehr_panel_rule (tenant_id, cycle_id, panel_size, assessor_cap, updated_by)
    VALUES (${ctx.tenantId}::uuid, ${cycleId}::uuid, ${size}::integer, ${cap}::integer, ${ctx.userId}::uuid)
    ON CONFLICT (tenant_id, cycle_id) WHERE cycle_id IS NOT NULL
    DO UPDATE SET panel_size = excluded.panel_size, assessor_cap = excluded.assessor_cap, updated_at = now(), updated_by = excluded.updated_by`);
}

/** One cycle's own rules; null puts it back on the default. */
export async function saveCyclePanelRules(ctx: SessionContext, cycleId: string, raw: { size: number; cap: number } | null): Promise<void> {
  z.uuid().parse(cycleId);
  const next = raw === null ? null : answers.parse(raw);
  await withPerformanceTenant(ctx, async (tx) => {
    await requireSuperTx(tx);
    const [cycle] = await tx.select({ name: reviewCycle.name, status: reviewCycle.status, policy: onehrCycle.policy })
      .from(onehrCycle).innerJoin(reviewCycle, eq(reviewCycle.id, onehrCycle.cycleId))
      .where(and(eq(onehrCycle.cycleId, cycleId), eq(onehrCycle.tenantId, ctx.tenantId)));
    if (!cycle) throw new Error('Cycle not found.');
    if (cycle.status === 'closed') throw new Error('An archived cycle is read-only.');
    const before = await panelRulesTx(tx, cycleId);
    await writeCycleTx(tx, ctx, cycleId, next?.size ?? null, next?.cap ?? null);
    const after = await panelRulesTx(tx, cycleId);
    checkThreshold(policySchema.parse(cycle.policy).minValid, after.size, cycle.name);
    await auditAssessmentAdminTx(tx, ctx, cycleId, next ? 'panel-rules-cycle-set' : 'panel-rules-cycle-cleared', { before, after });
  });
}
