/**
 * A Grade H person's heads of department: the first, a second one and the split between them. The rules, the locks and the write
 * are the database function's; this asks it and keeps the audit row in the same transaction. One person, or many from the list.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import type { Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { PERSON_NOT_FOUND } from './gradeh-people-model';
import { open } from './gradeh-people-service';
import { guarded } from './leader-seat-service';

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

type Access = Awaited<ReturnType<typeof open>>;

/** One person, inside the caller's transaction. */
export async function setTx(tx: Tx, ctx: SessionContext, a: Access, p: z.output<typeof setHodsSchema>): Promise<Answer> {
  if (!a.link.person(p.employmentId) || a.adminRefusal('gradeh.people', p.employmentId)) throw new Error(PERSON_NOT_FOUND);
  const rows = await tx.execute(sql`SELECT app.onehr_gradeh_hods_set(${p.cycleId}::uuid, ${p.employmentId}::uuid, ${p.hodId}::uuid,
    ${p.hod2Id}::uuid, ${p.split}::integer, ${p.clearSecond}::boolean, ${JSON.stringify(p.seen)}::text::jsonb) AS answer`);
  const r = (rows as unknown as Array<{ answer: Answer }>)[0]!.answer;
  await appendEvent(tx, {
    tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: r.id, eventType: 'onehr.gradeh_hods_set', actor: actorOf(ctx),
    payload: { cycleId: p.cycleId, employmentId: p.employmentId, before: r.before, after: r.after,
      secondShare: r.after.split === null ? null : 100 - r.after.split },
  });
  return r;
}

export async function setGradehHods(ctx: SessionContext, input: z.input<typeof setHodsSchema>) {
  const p = setHodsSchema.parse(input);
  if (!ctx.userId) throw new Error('Sign in to set a Grade H HOD.');
  return guarded(() => withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    if (a.adminRefusal('gradeh.people')) throw new Error(HODS_NOT_ALLOWED);
    return { message: hodsMessage(await setTx(tx, ctx, a, p)) };
  }));
}

export const GRADEH_BULK_MAX = 200;

export const setHodsBulkSchema = z.object({
  cycleId: z.uuid(),
  people: z.array(z.object({ employmentId: z.uuid(), seen: pair })).min(1, 'Tick at least one person.')
    .max(GRADEH_BULK_MAX, `Set at most ${GRADEH_BULK_MAX} people at once.`),
  hodId: z.uuid('Pick the HOD from the list.'),
  /** Blank keeps each person's own second HOD. */
  hod2Id: z.uuid().nullable().default(null),
  split: z.number().int().nullable().default(null),
  clearSecond: z.boolean().default(false),
});

/** The same HODs for many. Anyone the writer refuses is left out with its words; the rest are saved together. */
export async function setGradehHodsBulk(ctx: SessionContext, input: z.input<typeof setHodsBulkSchema>) {
  const p = setHodsBulkSchema.parse(input);
  if (!ctx.userId) throw new Error('Sign in to set a Grade H HOD.');
  if (p.hod2Id && p.clearSecond) throw new Error('Pick a second HOD or take it away, not both.');
  if (p.hod2Id === p.hodId) throw new Error('The second HOD is the same person as the HOD: pick someone else.');
  if (p.split !== null && !p.hod2Id) throw new Error('A split needs a second HOD: pick one, or leave the split out.');
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    if (a.adminRefusal('gradeh.people')) throw new Error(HODS_NOT_ALLOWED);
    const out: string[] = [];
    let changed = 0, outside = 0;
    let names: Pick<Answer, 'hodName' | 'hod2Name' | 'after'> | null = null;
    for (const one of p.people) {
      const person = a.link.person(one.employmentId);
      if (!person || a.adminRefusal('gradeh.people', one.employmentId)) { outside += 1; continue; }
      try {
        // A savepoint each: a refused person leaves nothing behind. Taking the second HOD away is asked only of those who have one.
        const r = await guarded(() => tx.transaction((inner) => setTx(inner as Tx, ctx, a, {
          cycleId: p.cycleId, employmentId: one.employmentId, hodId: p.hodId, hod2Id: p.hod2Id, split: p.split,
          clearSecond: p.clearSecond && one.seen.hod2 !== null, seen: one.seen,
        })));
        changed += 1;
        names = r;
      } catch (error) {
        const why = error instanceof Error && error.constructor === Error ? error.message : null;
        if (why === null) throw error;
        out.push(`${person.name} (${why.replace(/\.$/, '')})`);
      }
    }
    if (outside) out.push(`${outside} ${outside === 1 ? 'person' : 'people'} (outside your group or units)`);
    const left = out.length ? `left out: ${out.slice(0, 8).join('; ')}${out.length > 8 ? `, and ${out.length - 8} more` : ''}.` : '';
    if (!changed || !names) throw new Error(`Nobody was changed; ${left}`);
    const who = changed === 1 ? '1 person' : `${changed} people`;
    const lead = p.hod2Id && names.after.split !== null
      ? `${names.hodName} and ${names.hod2Name} are now the Grade H HODs of ${who}, ${names.after.split} : ${100 - names.after.split}`
      : `${names.hodName} is now the Grade H HOD of ${who}`;
    return { message: left ? `${lead}; ${left}` : `${lead}.` };
  });
}
