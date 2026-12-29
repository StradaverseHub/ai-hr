/** The words of the journey's frame, shared by every part and exactly as OneHR shows them today (_journey_nav.html,
 * review.html and the pop-up in journey_chat.js at 30b0b8e3). A part's own words live beside its card. */
export const FRAME_TEXT = {
  panel: 'To do', onScreen: 'On screen', upNext: 'Up next', done: 'Done', less: 'Show less',
  nothingElse: 'Nothing else is waiting on you here.', nothing: 'Nothing to do in this part.',
  toDoKey: 'to do', doneKey: 'done', waitingKey: 'waiting', previous: 'Previous', next: 'Next',
  waiting: 'Waiting', start: 'Start', startWith: 'Start with',
  reply: 'Type your reply…', send: 'Send', agent: 'Assistant', you: 'You',
  noReply: 'Something went wrong — please try again.',
} as const;
export const moreRows = (n: number) => `+${n} more`;

export const POPUP_TEXT = {
  failed: "Couldn't check that", failedWhy: 'Something went wrong checking your card. Please try again in a moment.',
  already: 'Already submitted', notReady: 'Not quite ready to submit', before: 'Before you can submit:',
  goTo: 'Go to', back: 'Back to the card', ok: 'OK', cancel: 'Cancel', submitting: 'Submitting…',
  final: 'Once confirmed, you will not be able to make changes.',
  offline: "Couldn't reach OneHR — check your connection and try again.", refused: "Couldn't submit — please try again.",
} as const;

/** The tabs across the top (_journey_modtabs.html) and the Mine / Team switch (_review_viewtabs.html). */
export const TAB_TEXT = {
  views: 'Review view', parts: 'Parts of your review',
  viewFull: { mine: 'My Review', team: 'Team Review' } as Record<string, string>,
  part: { feedback: { short: '360 Feedback', full: '360 Feedback' }, competency: { short: 'Competency', full: 'Competency Assessment' } } as Record<string, { short: string; full: string }>,
  submitted: 'Submitted', locked: 'opens once your KPI check-in and competency assessment are done',
} as const;
/** "360 Feedback — 1 of 2 colleagues submitted". */
export function partTip(full: string, part: { done: number; total: number; complete: boolean; unit: 'colleagues' | 'answers' | 'people' }): string {
  if (part.unit === 'colleagues') return `${full} — ${part.done} of ${part.total} colleague${part.total === 1 ? '' : 's'} submitted`;
  if (part.unit === 'people') return `${full} — ${part.done} of ${part.total} reviewed`;
  return `${full} — ${part.done} of ${part.total} answered${part.complete ? ', submitted' : ''}`;
}
export function teamWords(s: { kind: 'done' | 'turn' | 'wait' | 'none'; n: number }): string {
  if (s.kind === 'done') return `All ${s.n} done`;
  if (s.kind === 'turn') return `${s.n} waiting on you`;
  return s.kind === 'wait' ? `Waiting on ${s.n}` : 'No one to review';
}

/** The left list (_journey_nav.html). */
export const LIST_TEXT = {
  turn: { feedback: 'Pending to assess', idp: 'Pending to fill in', team: 'To review', mine: 'To do' },
  waitingKey: 'waiting', laterKey: 'later',
  keys: { team: { turn: 'yours', done: 'done' }, feedback: { turn: 'to assess', done: 'submitted' } },
  matrixReport: 'Matrix report', waiting: 'Waiting', later: 'Later', done: 'Done',
  line: { submitted: 'Submitted', done: 'Done', waiting: 'Waiting on them', locked: 'Not open yet', review: 'To review', fill: 'To fill in' },
} as const;
export const listProgress = (done: number, total: number) => `${done} of ${total} done`;
export const countLine = (kind: 'answered' | 'filled', answered: number, total: number) => `${answered} of ${total} ${kind === 'filled' ? 'filled in' : 'answered'}`;
