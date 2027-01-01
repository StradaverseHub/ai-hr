/** What the team chat says back (English only, as the review chat's own replies are). */
export const TEAM_SAY = {
  opening: 'Ask "Who is left?", or name someone to open them. I only lock, approve or close when you ask, and you confirm it.',
  noTeam: 'Nobody in your team has a Year-End review for you.',
  allDone: 'Nothing is waiting on you. Everyone here is done, or has not sent theirs yet.',
  locked: "The Year-End windows for your team are closed, so the chat is locked. You can still open and read each review.",
  notFound: 'I can only open people in your team. Who did you mean?',
  which: 'More than one person matches. Which one?',
  whichPerson: 'That could be for more than one person in your team, so nothing is done. Which one? Open them, or type the full name.',
  openFirst: 'Open the person first, so it is clear whose review you mean.',
  hold: 'Nothing is done. When you want it, say what to lock, approve or close, then press Confirm.',
  band: 'I do not choose or move ratings or bands from here. Change them on the card.',
  unread: 'Nothing is done, because part of that would not be recorded. Ask for one thing at a time, for the person who is open. Start a comment with "Plan comment:", "Goal comment:" or "Career comment:". To record the talk as you close a plan, type "Close development plan on YYYY-MM-DD: what you agreed". The date and the words are optional.',
  remarkYours: 'Type "Plan comment: ..." to write it.',
  remarkTheirs: 'Their line manager writes it. Someone who approves their KPIs writes it only when no line manager reviews the plan.',
  nothingToAct: 'Nothing on this review is waiting for that from you.',
  whichAct: 'Which one?',
  propose: 'Check this, then press Confirm. Nothing is done yet.',
  changed: 'This review changed since I showed it. Ask again to see the current one.',
  help: 'I can tell you who is left, open a person, and lock, approve or close their review when you ask.',
} as const;

/** Replies that say whose review they are about: a name in the message, or where the words were saved. */
export const TEAM_SAYS = {
  openNamed: (name: string, open: string) => `That is for ${name}, so nothing is done on ${open}'s review. Open ${name} first, then say it again.`,
  stranger: (open: string) => `That reads as if it is for someone who is not in your team, so nothing is done. ${open} is open. Open the person you mean, or say it again without the name.`,
  savedPlan: (open: string, said: string) => `Saved on ${open}'s plan. ${said}`,
  savedCareer: (open: string, said: string) => `Saved on ${open}'s career profile. ${said}`,
  savedDraft: (open: string, said: string) => `Saved on ${open}'s review. ${said}`,
  passedOn: (open: string, said: string) => `On ${open}'s review: ${said}`,
} as const;

export const ACT_LABEL = { results: 'Confirm KPI results', kpi: 'Confirm KPI', competencies: 'Approve competency review', plan: 'Close development plan' } as const;
export const ACT_CHIP = { results: 'Confirm all KPI results', competencies: 'Approve competency review', plan: 'Close development plan' } as const;
