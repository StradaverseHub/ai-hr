/**
 * The feedback card asked when a person finishes their part of a cycle: who it speaks to, where it is asked and when a
 * part counts as finished. Pure. `journey-feedback-service.ts` loads the facts and is the one writer.
 */
import { kpiApprovers, type KpiWork, type Tier } from './model';

export const reviewFeedbackPersonas = ['employee', 'lm', 'hod', 'buceo', 'bgceo', 'group'] as const;
/** Grade H has its own keys, so its rows never collide with the review's. */
export const gradeHFeedbackPersonas = ['gh_employee', 'gh_lm', 'gh_hod', 'gh_buceo'] as const;
export const feedbackPersonas = [...reviewFeedbackPersonas, ...gradeHFeedbackPersonas] as const;
export type FeedbackPersona = (typeof feedbackPersonas)[number];
/** The personas whose finish is connected to the card. Grade H's are not. */
export const wiredFeedbackPersonas = ['employee', 'lm', 'hod', 'buceo', 'bgceo', 'group'] as const;
export type WiredFeedbackPersona = (typeof wiredFeedbackPersonas)[number];
/** The role a calibration tier's sign-off asks as. The final override is an administrator's and asks nothing. */
export const leaderFeedbackPersonas: Partial<Record<Tier, WiredFeedbackPersona>> = { hod: 'hod', bu: 'buceo', bg: 'bgceo', group: 'group' };

export const FEEDBACK_COMMENT_MAX = 300;
export const feedbackStatuses = ['asked', 'rated', 'commented', 'closed'] as const;
export type FeedbackStatus = (typeof feedbackStatuses)[number];

export type FeedbackWhere = Record<FeedbackPersona, boolean>;
/**
 * The stored setting, `{module: {role: boolean}}`. Unset or unreadable: the review is asked for every role, Grade H for
 * none. A key the table does not know is ignored. Grade H stays off until its finishes carry the card.
 */
export function feedbackWhere(stored: string | null): FeedbackWhere {
  let value: unknown = null;
  try { value = JSON.parse(stored ?? 'null'); } catch { value = null; }
  const review = (value as { review?: Record<string, unknown> } | null)?.review;
  const where = {} as FeedbackWhere;
  for (const persona of reviewFeedbackPersonas) where[persona] = typeof review?.[persona] === 'boolean' ? review[persona] as boolean : true;
  for (const persona of gradeHFeedbackPersonas) where[persona] = false;
  return where;
}

type Part = { state: 'open' | 'waiting' | 'done' | 'later' };

/**
 * The person's own parts of one cycle: something is done, and nothing is open or waiting. A later part holds nothing back.
 * A part whose dates have closed with nothing submitted is still open and does hold it back: live's stages read no deadline.
 */
export const ownPartFinished = (parts: readonly Part[]) =>
  parts.some((p) => p.state === 'done') && !parts.some((p) => p.state === 'open' || p.state === 'waiting');

/** A BU CEO's or named calibrator's finish is their calibration: their Talent Box asks nothing. */
export const askedSignOffParts = <P extends { stage: string }>(tier: Tier, parts: readonly P[]) =>
  tier === 'bu' ? parts.filter((p) => p.stage !== 'talent_box') : [...parts];

/**
 * A leader has finished a role in a cycle when every part they sign off in it is locked, across all their sessions of that
 * tier. Read off the locks, so a part closed by a later tier and never submitted does not count.
 */
export const leaderPartFinished = (parts: readonly Part[]) => parts.length > 0 && parts.every((p) => p.state === 'done');

/** Nothing for this manager to moderate: the report has KPI lines and the manager approves none of them. */
export const nothingToModerate = (kpis: readonly KpiWork[], ownEmploymentIds: readonly string[]) =>
  kpis.length > 0 && !kpis.some((k) => !k.hrOwned && kpiApprovers(k).some((id) => ownEmploymentIds.includes(id)));

export type TeamPart = Part & { module: string; kpis: readonly KpiWork[] };
/** Every team part of every direct report is done, or holds nothing of the manager's. A team with no part is not a finish. */
export const teamPartFinished = (parts: readonly TeamPart[], ownEmploymentIds: readonly string[]) =>
  parts.length > 0 && parts.every((p) => p.state === 'done' || (p.module === 'pm' && nothingToModerate(p.kpis, ownEmploymentIds)));
