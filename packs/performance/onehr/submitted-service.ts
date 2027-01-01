/**
 * The dashboard's two leader reads: "Who has submitted" and "Cycles you led". The database decides whose people count,
 * by the viewer's own seats and each seat's switch (20037, 20038); nothing here widens it, and no name comes back.
 */
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '../../../db/client';
import { onehrCycle } from '../../../db/schema';
import { isModuleEnabled } from '../../../core/entitlements';
import { withPerformanceTenant } from '../../../core/module-gate';
import { policySchema } from './model';
import { SUBMITTED_PARTS, submittedParts, type SubmittedRow } from './submitted-model';

const count = z.number().int().nonnegative();
const submittedRow = z.object({
  kind: z.enum(['hod', 'bu', 'cg', 'bg', 'gc']), scopeId: z.uuid().nullable(), leadId: z.uuid().nullable(), department: z.string().nullable(), company: z.string().nullable(),
  part: z.enum(SUBMITTED_PARTS), n: count, done: count,
}).strict();
const ledCycle = z.object({
  id: z.uuid(), name: z.string(), closedOn: z.iso.date(), midYear: z.boolean(), seat: z.enum(['bg', 'group']),
  lockedOn: z.iso.date().nullable(), units: count.nullable(), people: count,
}).strict();
export type LedCycle = z.infer<typeof ledCycle>;

/** The viewer's people by place and part, for the parts of a running cycle that have opened. Empty for anyone who leads nobody. */
export async function getSubmittedCounts(ctx: SessionContext, cycleId: string, now = new Date()): Promise<SubmittedRow[]> {
  const id = z.uuid().parse(cycleId);
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return [];
  return withPerformanceTenant(ctx, async (tx) => {
    const rows = await tx.execute(sql`select kind, scope_id as "scopeId", lead_id as "leadId", department, company, part, n, done from app.onehr_submitted_counts(${id}::uuid) with ordinality x(kind, scope_id, lead_id, department, company, part, n, done, o) order by o`);
    const counted = z.array(submittedRow).parse([...rows]);
    if (!counted.length) return [];
    const [cycle] = await tx.select({ policy: onehrCycle.policy }).from(onehrCycle).where(and(eq(onehrCycle.tenantId, ctx.tenantId), eq(onehrCycle.cycleId, id))).limit(1);
    if (!cycle) return [];
    const open = submittedParts(policySchema.parse(cycle.policy), now);
    return counted.filter((r) => open.includes(r.part));
  });
}

/** The finished cycles of a BG CEO's group, else a Group Chief's: newest first, four at most. Empty for everyone else. */
export async function getLedCycles(ctx: SessionContext): Promise<LedCycle[]> {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return [];
  return withPerformanceTenant(ctx, async (tx) => {
    const rows = await tx.execute(sql`select cycle_id as id, name, closed_on::text as "closedOn", mid_year as "midYear", seat, locked_on::text as "lockedOn", units, people from app.onehr_led_cycle_lines()`);
    return z.array(ledCycle).parse([...rows]);
  });
}
