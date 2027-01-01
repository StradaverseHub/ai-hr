/**
 * bf9cab9e — THE OPEN STEPS of a leave request, or of a cancellation: whose turn it is.
 *
 * A request normally asks one step at a time: the pending step with the lowest number. A level an administrator set to
 * "Everyone Needs to Approve" without "Sequential Approval" asks all its people at once, so every pending step of that
 * level is open until each of them has decided.
 *
 * THE ONLY PLACE THE APPLICATION WORKS THIS OUT. Deciding, waiting lists, counts, escalation, stand-ins, cancellations and
 * every screen use it. Its twin for the database is app.leave_open_steps / app.leave_cancellation_open_steps (migration
 * 10920); test/leave-approval-together-bf9cab9e-db.test.ts puts the same cases to both. Client-safe: no imports.
 *
 * The caller looks only at a request that is itself still pending: a rejection ends the request and leaves the steps nobody
 * decided as they were.
 */
export type LeaveStepState = {
  stepIndex: number;
  status: string;
  /** The level the step belongs to, counted from 0; null or absent on a request submitted before migration 10920. */
  levelIndex?: number | null;
  /** True when everybody in the step's level is asked at once. */
  openTogether?: boolean | null;
};

/** Whether two steps belong to one level whose people are all asked at once. */
export const sameOpenLevel = (a: LeaveStepState, b: LeaveStepState): boolean =>
  a.openTogether === true && b.openTogether === true && a.levelIndex != null && a.levelIndex === b.levelIndex;

const inOrder = <T extends LeaveStepState>(steps: readonly T[]): T[] => [...steps].sort((a, b) => a.stepIndex - b.stepIndex);

/** The steps that wait for a decision now, in order. Empty when nothing is pending. */
export function openLeaveSteps<T extends LeaveStepState>(steps: readonly T[]): T[] {
  const pending = inOrder(steps).filter((step) => step.status === 'pending');
  const [first] = pending;
  return first ? pending.filter((step) => step === first || sameOpenLevel(first, step)) : [];
}

/** The steps in order as a person sees them: a level that asks everybody at once is one entry, any other step is its own. */
export function leaveStepLevels<T extends LeaveStepState>(steps: readonly T[]): T[][] {
  const levels: T[][] = [];
  for (const step of inOrder(steps)) {
    const last = levels.at(-1);
    if (last && sameOpenLevel(last[0], step)) last.push(step);
    else levels.push([step]);
  }
  return levels;
}

/** The open level when it asks two or more people at once: all its steps, in order. Null for a step that is asked alone. */
export function openLeaveLevel<T extends LeaveStepState>(steps: readonly T[]): T[] | null {
  const [first] = openLeaveSteps(steps);
  const level = first ? inOrder(steps).filter((step) => step === first || sameOpenLevel(first, step)) : [];
  return level.length > 1 ? level : null;
}

/** How far the open level is, for a line such as "1 of 3 approved". */
export type LeaveLevelProgress = { approved: number; total: number };
export function openLevelProgress(steps: readonly LeaveStepState[]): LeaveLevelProgress | null {
  const level = openLeaveLevel(steps);
  return level && { approved: level.filter((step) => step.status === 'approved').length, total: level.length };
}

/** Whom one approver of an open step is: a person, or nobody in particular (`who` null: a role, or a superior who is not set). */
export type OpenStepApprover = { stepIndex: number; kind: string; who: string | null };

/** The steps that ask a role rather than a person: HR's, and Payroll's. */
export const HR_KINDS: readonly string[] = ['hr_admin', 'hr_manager', 'custom_role'];
const ROLE_KINDS: readonly string[] = [...HR_KINDS, 'payroll'];

/**
 * WHICH OPEN STEPS ONE DECISION CLOSES, among the steps the caller may decide (`allowed`, in order). The first of the
 * answer is the step the decision is recorded under.
 *
 * One decision is one person's answer:
 *   - somebody who is asked in the level decides their own steps, all of them, however often the level names them;
 *   - somebody who decides for another person (a stand-in, HR for an approver who is away) closes that one person's steps;
 *   - a role (HR, HR Manager, Payroll, a custom role) is one step of its own each time.
 * So one decision never counts as two different people's approval. A person who is asked in their own name and also stands
 * in for somebody else, or also holds the HR role, answers for themselves first and is then asked again.
 *
 * `standIn`: the caller decides as a stand-in who cannot see the employee, so a role they hold elsewhere is not why they
 * may decide. `administers`: they are HR for this employee; anybody else who may decide a role's step holds that role.
 */
export function stepsOfOneDecision<T extends LeaveStepState>(p: {
  allowed: readonly T[]; approvers: readonly OpenStepApprover[]; me: string | null; standIn: boolean; administers: boolean;
}): T[] {
  const kindOf = (step: T) => p.approvers.find((a) => a.stepIndex === step.stepIndex)?.kind ?? '';
  const asks = (step: T, who: string) => p.approvers.some((a) => a.stepIndex === step.stepIndex && a.who === who);
  const { me } = p;
  const mine = me === null ? [] : p.allowed.filter((step) => asks(step, me));
  if (mine.length) return mine;
  const held = p.administers ? HR_KINDS : ROLE_KINDS;
  const first = p.allowed.find((step) => (p.standIn ? !ROLE_KINDS.includes(kindOf(step)) : held.includes(kindOf(step)))) ?? p.allowed[0];
  if (!first) return [];
  const person = p.approvers.find((a) => a.stepIndex === first.stepIndex && a.who !== null)?.who;
  return person == null ? [first] : p.allowed.filter((step) => asks(step, person));
}
