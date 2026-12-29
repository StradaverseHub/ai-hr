/** The words of the journey's frame, shared by every part and exactly as OneHR shows them today (_journey_nav.html,
 * review.html and the pop-up in journey_chat.js at 30b0b8e3). A part's own words live beside its card. */
export const FRAME_TEXT = {
  panel: 'Your review', onScreen: 'On screen', upNext: 'Up next', done: 'Done', less: 'Show less',
  nothingElse: 'Nothing else is waiting on you here.', nothing: 'Nothing to do in this part.',
  toDoKey: 'to do', doneKey: 'done', previous: 'Previous', next: 'Next',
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
