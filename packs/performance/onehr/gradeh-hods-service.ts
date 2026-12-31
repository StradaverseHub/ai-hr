/**
 * A Grade H person's heads of department: the first, a second one and the split between them. The rules, the locks and the write
 * are the database function's; this asks it and keeps the audit row in the same transaction. No page calls it yet.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { withPerformanceTenant } from '../../../core/module-gate';
import { PERSON_NOT_FOUND } from './gradeh-people-model';
import { open } from './gradeh-people-service';

const HODS_NOT_ALLOWED = 'Only the super admin, or an admin whose role includes Grade H people, sets a Grade H HOD.';

const pair = z.object({ hod: z.uuid().nullable(), hod2: z.uuid().nullable(), split: z.number().int().nullable() });
type Pair = z.output<typeof pair>;

export const setHodsSchema = z.object({
  cycleId: z.uuid(),
  employmentId: z.uuid(),
  /** Blank leaves that head of department as they are. */
  hodId: z.uuid().nullable().default(null),
  hod2Id: z.uuid().nullable().default(null),
  /** The first head's share, 10 to 90 in tens. Blank: what it is now, or 50 for a new second head. */
  split: z.number().int().nullable().default(null),
  clearSecond: z.boolean().default(false),
  /** The heads of department and the split the page showed. */
  seen: pair,
});

type Answer = { id: string; name: string; live: number; before: Pair; after: Pair; hodName: string | null; hod2Name: string | null; soleName: string | null };

export function hodsMessage(r: Pick<Answer, 'name' | 'live' | 'after' | 'hodName' | 'hod2Name' | 'soleName'>): string {
  if (!r.after.hod2 || r.after.split === null) return `${r.name} has one Grade H HOD again.`;
  const away = r.soleName === r.hodName ? r.hod2Name : r.hodName;
  const note = r.live === 2 ? ''
    : r.live === 1 ? ` ${away} doesn't hold the HOD role now, so ${r.soleName} takes them at 100%.`
      : ' Neither holds the HOD role, so the BU CEO covers them.';
  return `${r.hodName} and ${r.hod2Name} are now ${r.name}'s Grade H HODs, ${r.after.split} : ${100 - r.after.split}.${note}`;
}

export async function setGradehHods(ctx: SessionContext, input: z.input<typeof setHodsSchema>) {
  const p = setHodsSchema.parse(input);
  if (!ctx.userId) throw new Error('Sign in to set a Grade H HOD.');
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    if (a.adminRefusal('gradeh.people')) throw new Error(HODS_NOT_ALLOWED);
    if (!a.link.person(p.employmentId) || a.adminRefusal('gradeh.people', p.employmentId)) throw new Error(PERSON_NOT_FOUND);
    const rows = await tx.execute(sql`SELECT app.onehr_gradeh_hods_set(${p.cycleId}::uuid, ${p.employmentId}::uuid, ${p.hodId}::uuid,
      ${p.hod2Id}::uuid, ${p.split}::integer, ${p.clearSecond}::boolean, ${JSON.stringify(p.seen)}::text::jsonb) AS answer`);
    const r = (rows as unknown as Array<{ answer: Answer }>)[0]!.answer;
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: r.id, eventType: 'onehr.gradeh_hods_set', actor: actorOf(ctx),
      payload: { cycleId: p.cycleId, employmentId: p.employmentId, before: r.before, after: r.after,
        secondShare: r.after.split === null ? null : 100 - r.after.split },
    });
    return { message: hodsMessage(r) };
  });
}
