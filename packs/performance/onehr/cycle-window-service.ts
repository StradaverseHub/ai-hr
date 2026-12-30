/**
 * THE reader for "is this part open for this person today". Calibration, the Talent Box, late passes and the emails
 * ask here. The person is their platform employment id; an Employee ID is turned into one here and nowhere else.
 */
import { eq } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { onehrCycle, reviewCycle } from '../../../db/schema';
import { partWindow, type PartWindow } from './cycle-window-model';
import { loadOpenings } from './late-pass-store';
import { policySchema, type WindowCell } from './model';
import { peopleLink } from './people-link';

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
    return running ? answer : { ...answer, state: answer.state === 'not_dated' ? 'not_dated' : 'closed', canAct: false };
  };
}

export async function partWindowFor(tx: Tx, session: SessionContext, cycleId: string, part: WindowCell,
  person: PartPerson, now = new Date(), subjectEmploymentId?: string): Promise<PartWindow> {
  return (await partWindows(tx, session, cycleId, part, [person], now))(person, subjectEmploymentId);
}
