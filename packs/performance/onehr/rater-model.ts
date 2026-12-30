/** The 360 rater card's rules, safe for the browser: relationship words, when a remark is required, and date words. */
import { scoreAnswers, type Statement } from './model';
import { REVIEW_REMARK_MAX_WORDS } from './midyear-competency-model';

/** Source REL_TO_ME: the stored relationship is the RATER's role toward the colleague; the rater reads who the colleague is to them. */
const RELATIONSHIP_TO_ME: Record<string, string> = {
  line_manager: 'Direct report',
  matrix_manager: 'Matrix report',
  peer: 'Peer/Stakeholder',
  direct_report: 'Line manager',
};
export const relationshipToMe = (stored: string) => RELATIONSHIP_TO_ME[stored] ?? stored;

export type RemarkReason = 'high' | 'all_developing' | null;

/** Source fbRemarkRule: nothing is asked until every behaviour has an answer. */
export function remarkReason(statements: Statement[], answers: Record<string, 'yes' | 'no'>, midMaxPct: number): RemarkReason {
  if (!statements.length || statements.some((s) => !answers[s.id])) return null;
  const { score, max } = scoreAnswers(statements, Object.fromEntries(statements.map((s) => [s.id, answers[s.id]])));
  if ((score / max) * 100 > midMaxPct) return 'high';
  return statements.every((s) => answers[s.id] === 'no') ? 'all_developing' : null;
}

export const remarkWords = (value: string) => value.trim().split(/\s+/u).filter(Boolean).length;

export function remarkTooLong(words: number): string {
  return `That's ${words} words -- keep it to about 100 (the limit is ${REVIEW_REMARK_MAX_WORDS}) and it saves.`;
}

export function missingRemarkMessage(reason: Exclude<RemarkReason, null>, name: string): string {
  return reason === 'high'
    ? `you've rated ${name} highly, so a short overall remark (about 100 words) backing it with concrete evidence is needed before you submit`
    : `you've marked every behaviour for ${name} as Developing, so a short overall remark (about 100 words) explaining it with a concrete example is needed before you submit`;
}

/** `30 Dec 2026, 18:00`, Malaysia time. */
export function windowDate(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kuala_Lumpur', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(iso)).replace('Sept', 'Sep');
}

export const feedbackClosedMessage = (closesAt: string) => `360 feedback closed on ${windowDate(closesAt)}.`;
export const feedbackLockedMessage = (name: string) => `Your feedback on ${name} is already submitted and locked.`;
