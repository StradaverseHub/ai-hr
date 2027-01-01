/**
 * THE reader for "is this part open for this person today". Calibration, the Talent Box, late passes and the emails
 * ask here. The person is their platform employment id; an Employee ID is turned into one here and nowhere else.
 */
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { onehrCycle, onehrReview, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadAccess } from './access-store';
import { dayClosesAt, dayOpensAt, partDateRefusal, partWindow, type PartWindow } from './cycle-window-model';
import { loadOpenings } from './late-pass-store';
import { policySchema, windowCells, type WindowCell } from './model';
import { peopleLink } from './people-link';
import { audit, loadCycle, revision } from './review-access';

export type PartPerson = string | { employeeNo: string };
export type PartWindowOf = (person: PartPerson, subjectEmploymentId?: string) => PartWindow;

const NOBODY: PartWindow = { state: 'not_dated', canAct: false, opensOn: null, closesOn: null };

/** One read of the cycle and one of the late passes, however many people are asked about. */
export async function partWindows(tx: Tx, session: SessionContext, cycleId: string, part: WindowCell,
  people: readonly PartPerson[], now = new Date()): Promise<PartWindowOf> {
  const [cycle] = await tx.select({ policy: onehrCycle.policy, status: reviewCycle.status })
    .from(onehrCycle).innerJoin(reviewCycle, eq(reviewCycle.id, onehrCycle.cycleId)).where(eq(onehrCycle.cycleId, cycleId));
  if (!cycle) return () => NOBODY;
  const policy = policySchema.parse(cycle.policy);
  const link = people.some((p) => typeof p !== 'string') ? await peopleLink(tx, session) : null;
  const idOf = (p: PartPerson) => (typeof p === 'string' ? p : link?.byEmployeeId(p.employeeNo)?.employmentId ?? null);
  const openings = await loadOpenings(tx, session, cycleId, people.map(idOf).filter((id): id is string => id !== null));
  const running = cycle.status === 'open' || cycle.status === 'calibration';
  return (person, subjectEmploymentId) => {
    const id = idOf(person);
    if (id === null) return NOBODY;
    const answer = partWindow(policy, part, now, openings.get(id, part, subjectEmploymentId));
    // A cycle that is not running is read-only, whatever its dates say.
    return running ? answer : { ...answer, state: 'closed', canAct: false };
  };
}

export async function partWindowFor(tx: Tx, session: SessionContext, cycleId: string, part: WindowCell,
  person: PartPerson, now = new Date(), subjectEmploymentId?: string): Promise<PartWindow> {
  return (await partWindows(tx, session, cycleId, part, [person], now))(person, subjectEmploymentId);
}

// ---- The admin's screen: one part's dates. The super admin only. ----

const changeInput = z.object({ cycleId: z.uuid(), revision: z.number().int(), cell: z.enum(windowCells),
  opensOn: z.iso.date().nullable(), closesOn: z.iso.date().nullable() });
export type PartDatesChange = z.infer<typeof changeInput>;
/** Who a change touches, among the people in the cycle. */
export type PartDatesEffect = { people: number; gain: number; lose: number; latePass: number; before: PartWindow; after: PartWindow };

async function planChange(tx: Tx, session: SessionContext, change: PartDatesChange, lock: boolean) {
  if (!(await loadAccess(tx, session)).isSuper) throw Error('Only the super admin sets part dates.');
  const cycle = await loadCycle(tx, change.cycleId, lock);
  revision(cycle.config.revision, change.revision);
  if (!['draft', 'open', 'calibration'].includes(cycle.native.status)) throw Error('Closed periods are read-only.');
  const { periodStart: start, periodEnd: end } = cycle.native;
  const refusal = partDateRefusal({ start, end }, change.opensOn, change.closesOn);
  if (refusal === 'outside_cycle') throw Error(`Dates must be inside the cycle (${start} to ${end}).`);
  if (refusal === 'closes_before_opens') throw Error('It closes before it opens.');
  const now = new Date();
  const before = partWindow(cycle.policy, change.cell, now);
  if (before.opensOn === change.opensOn && before.closesOn === change.closesOn) throw Error('Nothing changed.');
  const windows = policySchema.shape.windows.parse({ ...cycle.policy.windows, [change.cell]: {
    opensAt: change.opensOn && dayOpensAt(change.opensOn), closesAt: change.closesOn && dayClosesAt(change.closesOn) } });
  const after = partWindow({ windows, opensByDate: cycle.policy.opensByDate }, change.cell, now);
  const ids = (await tx.select({ id: onehrReview.employmentId }).from(onehrReview).where(eq(onehrReview.cycleId, change.cycleId))).map((r) => r.id);
  const openings = await loadOpenings(tx, session, change.cycleId, ids);
  const effect: PartDatesEffect = { people: ids.length, gain: 0, lose: 0, latePass: 0, before, after };
  for (const id of ids) {
    const opening = openings.get(id, change.cell);
    const was = partWindow(cycle.policy, change.cell, now, opening).canAct;
    const will = partWindow({ windows, opensByDate: cycle.policy.opensByDate }, change.cell, now, opening).canAct;
    if (!was && will) effect.gain += 1;
    if (was && !will) effect.lose += 1;
    if (!after.canAct && will) effect.latePass += 1;
  }
  return { cycle, windows, effect };
}

export async function previewPartDates(session: SessionContext, raw: PartDatesChange): Promise<PartDatesEffect> {
  const change = changeInput.parse(raw);
  return withPerformanceTenant(session, async (tx) => (await planChange(tx, session, change, false)).effect);
}

export async function savePartDates(session: SessionContext, raw: PartDatesChange, reason: string): Promise<void> {
  const change = changeInput.parse(raw);
  const why = z.string().trim().min(1).max(4000).parse(reason);
  await withPerformanceTenant(session, async (tx) => {
    const { cycle, windows, effect } = await planChange(tx, session, change, true);
    await tx.update(onehrCycle).set({ policy: { ...cycle.policy, windows }, revision: cycle.config.revision + 1 })
      .where(eq(onehrCycle.cycleId, change.cycleId));
    await audit(tx, session, change.cycleId, 'windows-updated', { reason: why, part: change.cell,
      previous: cycle.policy.windows, next: windows, gain: effect.gain, lose: effect.lose });
  });
}

/** The screen's list. `canEdit` is false for everyone but the super admin, and once the cycle is closed. */
export async function partDateList(session: SessionContext, cycleId: string) {
  return withPerformanceTenant(session, async (tx) => {
    const cycle = await loadCycle(tx, cycleId);
    const canEdit = (await loadAccess(tx, session)).isSuper && ['draft', 'open', 'calibration'].includes(cycle.native.status);
    const now = new Date();
    return { canEdit, revision: cycle.config.revision, start: cycle.native.periodStart, end: cycle.native.periodEnd,
      parts: windowCells.map((cell) => ({ cell, ...partWindow(cycle.policy, cell, now) })) };
  });
}
