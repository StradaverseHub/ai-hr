/** Board bf9cab9e, stage 2 — THE CASES of "which steps are open", put to the application's rule (test/leave-approval-together-bf9cab9e.test.ts)
 *  and to the database's two (test/leave-approval-together-bf9cab9e-db.test.ts), so that the three can never disagree. */
import type { LeaveStepState } from '../../lib/leave-open-steps';

/** `status level`, with `+` for a level that asks everybody at once and no level for a step from before migration 10920. */
const steps = (...written: string[]): LeaveStepState[] => written.map((step, stepIndex) => {
  const [status, level] = step.split(' ') as [string, string | undefined];
  return { stepIndex, status, levelIndex: level === undefined ? null : Number.parseInt(level, 10), openTogether: level === undefined ? null : level.endsWith('+') };
});

export const OPEN_STEP_CASES: { name: string; steps: LeaveStepState[]; open: number[] }[] = [
  { name: 'steps from before: the first pending one', steps: steps('pending', 'pending', 'pending'), open: [0] },
  { name: 'steps from before, the first decided: the second', steps: steps('approved', 'pending', 'pending'), open: [1] },
  { name: 'one level, one step', steps: steps('pending 0', 'pending 1'), open: [0] },
  { name: 'a level that runs in order: one step at a time', steps: steps('approved 0', 'pending 1', 'pending 1', 'pending 2'), open: [1] },
  { name: 'everybody at once: all of the first level, none of the next', steps: steps('pending 0+', 'pending 0+', 'pending 0+', 'pending 1'), open: [0, 1, 2] },
  { name: 'everybody at once, the middle one decided: the other two', steps: steps('pending 0+', 'approved 0+', 'pending 0+', 'pending 1'), open: [0, 2] },
  { name: 'everybody at once, the first one decided: the rest of the level only', steps: steps('approved 0+', 'pending 0+', 'pending 0+', 'pending 1'), open: [1, 2] },
  { name: 'two such levels one after the other: never both', steps: steps('pending 0+', 'pending 0+', 'pending 1+', 'pending 1+'), open: [0, 1] },
  { name: 'the first of them closed: the second', steps: steps('approved 0+', 'approved 0+', 'pending 1+', 'pending 1+'), open: [2, 3] },
  { name: 'a level at once behind an open step does not open with it', steps: steps('pending 0', 'pending 1+', 'pending 1+'), open: [0] },
  { name: 'after an open step the whole level opens', steps: steps('approved 0', 'pending 1+', 'pending 1+', 'pending 2'), open: [1, 2] },
  { name: 'a level at once with one approver left after the others were skipped', steps: steps('pending 3+', 'pending 4'), open: [0] },
  { name: 'nothing is pending', steps: steps('approved 0+', 'approved 0+'), open: [] },
  { name: 'there are no steps', steps: [], open: [] },
];
