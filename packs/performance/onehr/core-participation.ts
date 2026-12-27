/**
 * Performance Core slice A — who takes part in a cycle's own review, and who has a Career Plan.
 *
 * A pure port of OneHR `participation()` / `idp_participation()` at cc994df2 (app.py 15028 / 15134), held to
 * `scripts/onehr-parity/fixtures/slice-a-cc994df2.json`, which `slice_a.py` derives by running OneHR's own code — the
 * SQL predicate `participant_sql` and its Python mirror, which must agree — on synthetic rows.
 *
 * The caller resolves the facts that OneHR reads from its tables (the active cycle, its unit exclusions, the
 * per-person override, a current offline result, the person's user-role modules); this module only decides.
 * Rules, in OneHR's order (each is one step below, so a test can remove it and see a fixture case fail):
 *   1. left: only a set leaving date (`leftAt`); the HR-master load sets it only on a Terminate Reason (`hrMasterLeaving`).
 *   2. Grade H is never in the normal review, whatever the floor (asked before the floor; not for the Career Plan).
 *   3. below the cycle's minimum job grade (JG 12 at launch): a letter grade (H, GM) is below any minimum.
 *   4. a current Year-End offline result (not for the Career Plan).
 *   5. a unit, or a department of it, that the cycle leaves out.
 *   6. an admin's add / remove for this cycle.
 *   7. the user role: a hand-given role decides; otherwise Full once the confirmation date has come (`asOf`, MYT),
 *      or with the service switch on more than a year's service; else Basic.
 * BG CEOs: the hand-given "BG CEO" user role is Full minus `competency` and `idp` (Chris 2026-11-01), so step 7 takes
 * them out of the competency part and the Career Plan (`BG_CEO_ROLE_MODULES`).
 */

import { pyStrip } from './midyear-py-text';

export const REVIEW_MODULES = ['pm', 'tm_rated', 'competency'] as const;
export type ReviewModule = (typeof REVIEW_MODULES)[number];
export type ParticipationWhy =
  | 'left' | 'grade_h' | 'below_min_grade' | 'offline' | 'unit_out' | 'added' | 'removed' | 'role' | 'confirmed' | 'not_confirmed';
export type CareerPlanWhy = ParticipationWhy | 'excluded';

export type UnitExclusion = { businessGroup: string; company: string; department: string };
export type ParticipationPerson = {
  leftAt: string | null;
  jobGrade: string | number | null;
  businessGroup: string | null;
  company: string | null;
  department: string | null;
  /** ISO date (a time part is ignored). */
  confirmationDate: string | null;
  yearsOfService: number | null;
  /** A user role given by hand: its modules. null = the automatic rule (Full / Basic). */
  handRoleModules: readonly string[] | null;
};
/** The active cycle; null when none is active. */
export type ParticipationCycle = { minJobGrade: number | null; exclusions: readonly UnitExclusion[] } | null;
export type ParticipationFacts = { offline: boolean; override: 'add' | 'remove' | null; careerPlanExcluded: boolean };
export type ParticipationPolicy = { fullModules: readonly string[]; basicModules: readonly string[]; serviceCounts: boolean };
export type ParticipationInput = {
  person: ParticipationPerson;
  cycle: ParticipationCycle;
  facts: ParticipationFacts;
  policy: ParticipationPolicy;
  /** The day the confirmation date is compared with (ISO, MYT). OneHR uses today; the tenant policy may pass a cut-off. */
  asOf: string;
  /** One part of the review; null = any of them. */
  module?: ReviewModule | null;
};
export type Participation = { takingPart: boolean; why: ParticipationWhy };

/** OneHR `grade_num`: a stored number, or digit-only text; anything else (H, GM, G12, blank) is not a number. */
export function gradeNumber(jg: string | number | null | boolean): number | null {
  if (jg === null || typeof jg === 'boolean') return null;
  if (typeof jg === 'number') return Math.trunc(jg);
  const t = pyStrip(jg);
  return /^[0-9]+$/.test(t) ? Number.parseInt(t, 10) : null;
}

/** build_assignments `is_grade_h`: job grade 'H', trimmed, any case. */
export function isGradeH(jg: string | number | null): boolean {
  return jg !== null && pyStrip(String(jg)).toUpperCase() === 'H';
}

/** OneHR `below_min_grade`: true when there is a minimum and the grade is not a number at or above it. */
export function belowMinGrade(jg: string | number | null, minJobGrade: number | null): boolean {
  if (minJobGrade === null) return false;
  const n = gradeNumber(jg);
  return n === null || n < minJobGrade;
}

/** OneHR `unit_out`: the cycle leaves out this person's unit, or their (trimmed) department of it. */
export function unitLeftOut(p: Pick<ParticipationPerson, 'businessGroup' | 'company' | 'department'>, exclusions: readonly UnitExclusion[]): boolean {
  const bg = p.businessGroup ?? '', co = p.company ?? '', dept = pyStrip(p.department ?? '');
  return exclusions.some((x) => x.businessGroup === bg && x.company === co && (!x.department || x.department === dept));
}

/** OneHR `urole_auto_full`: Full once the confirmation date has come, or (service switch on) more than a year's service. */
export function autoFull(p: Pick<ParticipationPerson, 'confirmationDate' | 'yearsOfService'>, asOf: string, serviceCounts: boolean): boolean {
  const cd = pyStrip(String(p.confirmationDate ?? '')).slice(0, 10);
  if (cd && cd <= asOf) return true;
  return serviceCounts && (p.yearsOfService ?? 0) > 1;
}

/** The user role's modules and how it was reached (OneHR `urole_of` / `urole_modules_of`). */
export function userRoleOf(input: Pick<ParticipationInput, 'person' | 'policy' | 'asOf'>): { how: 'hand' | 'full' | 'basic'; modules: ReadonlySet<string> } {
  const { person, policy } = input;
  if (person.handRoleModules) return { how: 'hand', modules: new Set(person.handRoleModules) };
  return autoFull(person, input.asOf, policy.serviceCounts)
    ? { how: 'full', modules: new Set(policy.fullModules) }
    : { how: 'basic', modules: new Set(policy.basicModules) };
}

type Ctx = ParticipationInput & { career: boolean };
/** One rule: an answer, or null to ask the next one. */
export type ParticipationStep = { guard: string; decide: (c: Ctx) => Participation | null };

export const PARTICIPATION_STEPS: readonly ParticipationStep[] = [
  { guard: 'left', decide: (c) => (c.person.leftAt ? { takingPart: false, why: 'left' } : null) },
  { guard: 'grade-h-first', decide: (c) => (!c.career && isGradeH(c.person.jobGrade) ? { takingPart: false, why: 'grade_h' } : null) },
  { guard: 'jg-floor', decide: (c) => (belowMinGrade(c.person.jobGrade, c.cycle?.minJobGrade ?? null) ? { takingPart: false, why: 'below_min_grade' } : null) },
  { guard: 'offline', decide: (c) => (c.cycle && !c.career && c.facts.offline ? { takingPart: false, why: 'offline' } : null) },
  { guard: 'unit-out', decide: (c) => (c.cycle && unitLeftOut(c.person, c.cycle.exclusions) ? { takingPart: false, why: 'unit_out' } : null) },
  {
    guard: 'override',
    decide: (c) => (c.cycle && c.facts.override ? { takingPart: c.facts.override === 'add', why: c.facts.override === 'add' ? 'added' : 'removed' } : null),
  },
  {
    guard: 'user-role',
    decide: (c) => {
      const role = userRoleOf(c);
      const want: readonly string[] = c.module ? [c.module] : REVIEW_MODULES;
      const takes = want.some((m) => role.modules.has(m));
      if (role.how === 'hand') return { takingPart: takes, why: 'role' };
      if (role.how === 'full') return { takingPart: takes, why: takes ? 'confirmed' : 'role' };
      return { takingPart: takes, why: takes ? 'role' : 'not_confirmed' };
    },
  },
];

/** Runs the steps in order. Exported for falsification tests; callers use `participation`. */
export function participationWith(steps: readonly ParticipationStep[], input: ParticipationInput, career = false): Participation {
  const ctx: Ctx = { ...input, career };
  for (const s of steps) {
    const r = s.decide(ctx);
    if (r) return r;
  }
  throw new Error('participation: no step decided');
}

/** Whether this person takes part in the cycle's own review (or one part of it), and why. */
export function participation(input: ParticipationInput): Participation {
  return participationWith(PARTICIPATION_STEPS, input);
}

/**
 * OneHR `idp_participation`: the Career Plan is everyone's (Grade H and people rated offline included) unless they
 * left, are below the floor or in a unit left out, their user role has no `idp` (a BG CEO), or the super admin's
 * Exclude took the plan out. An admin's take-out alone keeps the plan (why stays 'removed').
 */
export function careerPlanWith(steps: readonly ParticipationStep[], input: ParticipationInput): { hasPlan: boolean; why: CareerPlanWhy } {
  const { why } = participationWith(steps, { ...input, module: null }, true);
  if (why === 'left' || why === 'below_min_grade' || why === 'unit_out') return { hasPlan: false, why };
  if (!userRoleOf(input).modules.has('idp')) return { hasPlan: false, why: 'role' };
  if (input.cycle && input.facts.careerPlanExcluded) return { hasPlan: false, why: 'excluded' };
  return { hasPlan: true, why };
}
export function careerPlan(input: ParticipationInput): { hasPlan: boolean; why: CareerPlanWhy } {
  return careerPlanWith(PARTICIPATION_STEPS, input);
}

/** The modules of OneHR's hand-given "BG CEO" user role: Full minus the competency self-assessment and the Career Plan. */
export function bgCeoRoleModules(fullModules: readonly string[]): string[] {
  return fullModules.filter((m) => m !== 'competency' && m !== 'idp');
}

/**
 * Leaving from an HR-master row (Chris 2026-10-29, OneHR CLAUDE.md "Leaving needs a reason"): only a Terminate Reason
 * (VOL_*, serving notice, ...) means leaving, never a Terminate Date alone; a transfer is a move. Not in app.py: OneHR
 * applies it when its roster is loaded, so this is hand-written and its tests cite that rule.
 */
export function hrMasterLeaving(row: { terminateReason: string | null; terminateDate: string | null }): { leaving: boolean; leftAt: string | null } {
  const reason = pyStrip(row.terminateReason ?? '');
  if (!reason) return { leaving: false, leftAt: null };
  const date = pyStrip(row.terminateDate ?? '').slice(0, 10);
  return { leaving: true, leftAt: date || null };
}
