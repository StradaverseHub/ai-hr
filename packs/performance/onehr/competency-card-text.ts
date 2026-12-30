/** The competency card's words, exactly as OneHR shows them today (journey_chat.js at 30b0b8e3). */
import type { RemarkTone } from './competency-card-model';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const CARD_TEXT = {
  none: 'No competencies assigned this cycle.',
  yes: 'Demonstrate',
  no: 'Developing',
  less: 'Show less',
  goBack: 'Go back',
  remarks: 'Remarks',
  remarkLabel: 'Your overall remark',
  summaryRemark: 'Your remark',
  save: 'Save',
  submit: 'Save & submit',
  saving: 'Saving…',
  saved: 'Saved',
  locked: 'Submitted to your manager — locked in.',
  answersFailed: "Couldn't save your answers — please try again.",
  answersRefused: "Some answers couldn't be saved — they're still selected on the card.",
  remarkFailed: "Couldn't save your remark — try again.",
  remarkOffline: "Couldn't save your remark — check your connection.",
} as const;

export const headLine = (answered: number, total: number) => `Competencies — ${answered} of ${total} answered`;
/** What the page sends as the person's own words after Save. */
export const SAVED_ANSWERS = "I've saved my competency answers.", SAVED_REMARK = "I've saved my remark.";
export const sectionsLine = (n: number) => `${n} ${plural(n, 'section', 'sections')}`;
export const moreLine = (n: number) => `+${n} more`;
export const turnLine = (from: string, to: string) => `${from} is done. Moved you on to ${to}.`;
export const wordsLine = (n: number) => `${n} ${plural(n, 'word', 'words')} · aim 50–100`;
export const tooLongLine = (max: number) => `Too long to save — keep it under ${max} words (about 100 is the aim)`;
export const unsavedLine = (n: number) =>
  `${n} ${plural(n, 'answer', 'answers')} not saved yet — Save and Save & submit are on the last page, under your remark.`;

/** todoNote (2918). */
export function todoLine(missing: number, here: number): string {
  const where = here === missing ? 'marked in red below.'
    : here ? `${here} on this page, marked in red.` : 'none on this page; use the arrows.';
  return `${missing} ${plural(missing, 'competency', 'competencies')} still to answer — ${where}`;
}

export function remarkNeed(tone: RemarkTone): string {
  if (tone === 'high') return 'Required before you submit — specific examples for your strong ratings';
  if (tone === 'all_developing') return "Required before you submit — where you'd like to improve";
  return "Required before you submit — your strengths and the areas you're developing";
}

export function remarkPlaceholder(tone: RemarkTone): string {
  if (tone === 'high') {
    return "Looks like you've shown strong demonstration of these competencies. Please give specific examples to "
      + 'justify it (about 50–100 words)';
  }
  if (tone === 'all_developing') return 'What, or where, would you like to improve? (about 50–100 words)';
  return "Your strengths, and the areas you're still developing (about 50–100 words)";
}
