// Grade H: sends a submitted appraisal, a head of department's review or a unit's sign-off back. One writer for the three,
// app.onehr_gradeh_reopen: it alone says whose it is, clears what was built on the step and keeps the copy of a fresh start.
import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { onehrGradehPerson } from '../../../db/onehr-gradeh-schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { Access } from './access';
import { partState } from './access-rules';
import { open, yearEnd } from './gradeh-people-service';
import { NOT_RUNNING, NO_RIGHT, dayWords, lateFor, lateUntil, mytDay, passesToGive,
  type LateCell, type LateNeed, type ReopenBox, type ReopenForm, type ReopenKind, type ReopenPart } from './gradeh-reopen-model';
import { insertLatePass, openingDenied } from './late-pass-service';
import { loadOpenings } from './late-pass-store';
import { partDates, policySchema, type Policy } from './model';
import { storedTextRefusal } from './source-screen';

const STALE = 'This page is out of date. Open it again.';
type State = {
  released: boolean; submittedAt?: string | null; signedAt?: string | null; signerEmploymentId?: string | null; name?: string;
  acknowledged?: boolean; agreed?: number; moves?: number; people?: number; signed?: Partial<Record<ReopenPart, string>>;
  units?: { companyId: string; name: string; signedAt: string }[]; own?: Record<ReopenPart, [number, string | null]>;
};
type Level = { kind: ReopenKind; target: string; holder: string | null };
type Cycle = { cycleId: string; name: string; policy: Policy };

const mayReopen = (a: Access): boolean => a.isSuper || a.admin('gradeh.reopen');
const digest = (s: State): string => createHash('sha256').update(JSON.stringify(s)).digest('hex');
const submittedOn = (s: State): ReopenBox['submitted'] => (s.signed
  ? (['pot', 'perf'] as const).flatMap((part) => (s.signed![part] ? [{ part, on: dayWords(s.signed![part]!) }] : []))
  : [s.submittedAt ?? s.signedAt].flatMap((at) => (at ? [{ part: null, on: dayWords(at) }] : [])));

/** The reason as it is kept, or why it can't be. */
function reopenReason(raw: string): string {
  const reason = raw.replace(/\s+/g, ' ').trim();
  if (!reason) throw new Error('Give a reason to reopen it.');
  if (reason.length > 500) throw new Error('Keep the reason under 500 characters.');
  if (storedTextRefusal(reason)) throw new Error('Reword the reason: it reads like an instruction rather than a reason.');
  return reason;
}

async function running(tx: Tx): Promise<Cycle | null> {
  const cycle = await yearEnd(tx);
  if (!cycle) return null;
  const policy = policySchema.parse(cycle.policy);
  return policy.modules.gradeh ? { cycleId: cycle.cycleId, name: cycle.name, policy } : null;
}

async function stateOf(tx: Tx, cycleId: string, kind: ReopenKind, target: string): Promise<State | null> {
  const [row] = await tx.execute<{ s: State | null }>(sql`SELECT app.onehr_gradeh_reopen_state(${cycleId}::uuid, ${kind}, ${target}::uuid) AS s`);
  return row?.s ?? null;
}

/** Who appraises them now: the appraiser set for the cycle, or their line manager. It may not be who submitted. */
async function appraiserOf(tx: Tx, a: Access, cycleId: string, employmentId: string): Promise<string | null> {
  const [row] = await tx.select({ id: onehrGradehPerson.appraiserEmploymentId }).from(onehrGradehPerson)
    .where(and(eq(onehrGradehPerson.cycleId, cycleId), eq(onehrGradehPerson.employmentId, employmentId)));
  return row?.id ?? a.link.managerOf(employmentId)?.employmentId ?? null;
}

/** Whose window has closed on what would come back. */
async function lateNeeds(tx: Tx, ctx: SessionContext, a: Access, cycle: Cycle, level: Level, s: State, now: Date): Promise<LateNeed[]> {
  const closed = (cell: LateCell) => partState(partDates(cycle.policy, cell), now).state === 'closed';
  const out: LateNeed[] = [];
  const need = async (holder: string, cell: LateCell, unitId: string | null, subject?: string) => {
    const held = (await loadOpenings(tx, ctx, cycle.cycleId, [holder], unitId ?? undefined)).get(holder, cell, subject).latePassUntil;
    out.push({ holder, name: a.link.person(holder)?.name ?? 'The leader', cell, unitId, standing: held ? dayWords(held) : null,
      can: openingDenied(a, 'cycle.late_pass', holder) === null });
  };
  if (level.kind === 'lm' && closed('gradeh_lm')) {
    const appraiser = await appraiserOf(tx, a, cycle.cycleId, level.target);
    if (appraiser) await need(appraiser, 'gradeh_lm', null, level.target);
  }
  if (level.kind === 'hod' && level.holder) {
    for (const cell of ['gradeh_hod_pot', 'gradeh_hod_perf'] as const) if (closed(cell)) await need(level.holder, cell, null);
  }
  const units = level.kind === 'hod' ? (s.units ?? []).map((u) => u.companyId) : level.kind === 'bu' ? [level.target] : [];
  if (closed('gradeh_buceo')) {
    for (const unit of units) {
      const seats = await tx.execute<{ id: string }>(sql`SELECT app.onehr_gradeh_reopen_ceos(${cycle.cycleId}::uuid, ${unit}::uuid) AS id`);
      for (const { id } of seats) await need(id, 'gradeh_buceo', unit);
    }
  }
  return out;
}

const levelsOf = async (tx: Tx, cycleId: string, employmentId: string): Promise<Level[]> =>
  [...await tx.execute<Level>(sql`SELECT kind, target, holder FROM app.onehr_gradeh_reopen_levels(${cycleId}::uuid, ${employmentId}::uuid)`)];

/** What of one person's can be sent back by this admin, each with what goes with it. Null: nothing to offer. */
export async function gradehReopenForm(ctx: SessionContext, employmentId: string): Promise<ReopenForm | null> {
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx), now = new Date();
    if (!mayReopen(a)) return null;
    const cycle = await running(tx), person = a.link.person(employmentId);
    if (!cycle || !person) return null;
    const boxes: ReopenBox[] = [];
    for (const level of await levelsOf(tx, cycle.cycleId, employmentId)) {
      const s = await stateOf(tx, cycle.cycleId, level.kind, level.target);
      if (!s || s.released || !submittedOn(s).length) continue;
      const leader = level.kind === 'hod' ? level.holder : s.signerEmploymentId;
      boxes.push({
        kind: level.kind, target: level.target, person: person.name, unit: s.name ?? null,
        leader: leader ? a.link.person(leader)?.name ?? null : null,
        submitted: submittedOn(s), units: (s.units ?? []).map((u) => u.name), acknowledged: !!s.acknowledged,
        agreed: s.agreed ?? 0, people: s.people ?? 0,
        own: s.own ? { pot: s.own.pot[0], perf: s.own.perf[0] } : s.moves ?? null,
        late: await lateNeeds(tx, ctx, a, cycle, level, s, now), seen: digest(s),
      });
    }
    return boxes.length ? { cycleId: cycle.cycleId, cycleName: cycle.name, day: mytDay(now, 2), lastDay: mytDay(now, 14), boxes } : null;
  });
}

export const gradehReopenSchema = z.object({
  cycleId: z.uuid(), employmentId: z.uuid(), kind: z.enum(['lm', 'hod', 'bu']), target: z.uuid(),
  part: z.enum(['pot', 'perf']).nullable(), fresh: z.boolean(), reason: z.string().max(5000), until: z.string().max(20),
  /** The state the box showed. */
  seen: z.string().max(100),
}).strict();

/** Sends one step back, with the late passes it needs, all or nothing. */
export async function reopenGradeh(ctx: SessionContext, input: z.input<typeof gradehReopenSchema>): Promise<{ message: string }> {
  const { cycleId, employmentId, kind, target, part, fresh, seen, ...raw } = gradehReopenSchema.parse(input);
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx), now = new Date();
    if (!mayReopen(a)) throw new Error(NO_RIGHT[kind === 'lm' ? 'lm' : 'signoff']);
    const cycle = await running(tx);
    if (!cycle) throw new Error(NOT_RUNNING);
    if (cycle.cycleId !== cycleId) throw new Error(STALE);
    const reason = reopenReason(raw.reason);
    if (kind === 'hod' && !part) throw new Error('Say which part to reopen: Potential or Performance.');
    const s = await stateOf(tx, cycleId, kind, target);
    if (!s) {
      throw new Error(kind === 'lm' ? 'That person is not on the Grade H list for this cycle.'
        : "That sign-off reaches people outside your group or units, so you can't reopen it.");
    }
    const level = (await levelsOf(tx, cycleId, employmentId)).find((l) => l.kind === kind && l.target === target);
    const name = kind === 'bu' ? s.name ?? 'That unit' : a.link.person(kind === 'lm' ? target : level?.holder ?? '')?.name ?? 'That person';
    if (s.released) {
      throw new Error(kind === 'bu' ? `${name}'s results are out (released), so nothing in it can be reopened.`
        : `${name}'s results are out (the unit is released), so nothing in this cycle can be reopened.`);
    }
    if (kind === 'lm' && !s.submittedAt) throw new Error(`Nothing of ${name}'s to reopen: it isn't submitted.`);
    if (kind === 'bu' && !s.signedAt) throw new Error(`Nothing to reopen: ${name} has not been signed off.`);
    if (kind === 'hod' && !(s.signed?.perf || (part === 'pot' && s.signed?.pot))) {
      throw new Error(`Nothing to reopen: they have not submitted ${part === 'pot' ? 'Potential or Performance' : 'Performance'}.`);
    }
    if (!level || digest(s) !== seen) throw new Error(STALE);

    const late = lateFor({ kind, late: await lateNeeds(tx, ctx, a, cycle, level, s, now) }, part);
    const give = passesToGive(late), until = give.length ? lateUntil(raw.until, now) : null;
    await tx.execute(sql`SELECT app.onehr_gradeh_reopen(${cycleId}::uuid, ${kind}, ${target}::uuid, ${kind === 'hod' ? part : null}, ${JSON.stringify(s)}::jsonb, ${fresh})`);
    for (const l of give) {
      await insertLatePass(tx, ctx, { cycleId, part: l.cell, holder: l.holder, subject: null, until: until!, reason, unitId: l.unitId ?? undefined }, now);
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: cycleId, eventType: 'onehr.gradeh_reopened', actor: actorOf(ctx),
      payload: {
        kind, part: kind === 'hod' ? part : null, target, holderEmploymentId: level.holder ?? s.signerEmploymentId ?? null, reason, fresh,
        submittedAt: s.submittedAt ?? s.signedAt ?? s.signed ?? null, unitsReopened: (s.units ?? []).map((u) => u.companyId),
        acknowledgementRemoved: !!s.acknowledged, latePasses: give.map((l) => ({ employmentId: l.holder, part: l.cell })),
      },
    });
    const what = kind === 'lm' ? `${name}'s appraisal is reopened for their line manager` : kind === 'bu' ? `${name} is reopened for its BU CEO`
      : `${name}'s ${part === 'pot' ? 'Potential and Performance are' : 'Performance is'} reopened`;
    const names = [...new Set(give.map((l) => l.name))].join(', ');
    return { message: `${what}${fresh ? ', starting fresh (a copy is kept in the audit)' : ''}.${until ? ` Late pass until ${dayWords(until)}: ${names}.` : ''}` };
  });
}
