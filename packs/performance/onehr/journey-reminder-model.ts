/**
 * The reminder before leaving a part that is all filled in and not submitted: when it shows and what it says.
 * OneHR: _switch_leave_check, _switch_reminder_say and _team_switch_say (app.py), swReminder (journey_chat.js) at 5abb2e42.
 * Pure and client-safe. It never submits: its button only opens the part's own check.
 */
import type { WorkspaceModule } from './workspace-model';

/** What a part says about itself when it is ready to submit. A part with something missing gives null. */
export type LeaveReady = {
  /** Which card this is: one review of one part. Letters and digits; it is a browser storage key, never a name. */
  id: string;
  /** Changes whenever something in the card changes (`cardMark`). */
  mark: string;
  /** `submit` a card of your own, `share` a career plan, `feedback` about colleagues, `team` reviews of your people. */
  kind: 'submit' | 'share' | 'feedback' | 'team';
  /** The part's name; for `team` one review of it, such as "KPI review". */
  part: string;
  /** Who the filled-in work is about, for `feedback` and `team`. */
  names?: readonly string[];
  /** `team` only: what finishing it is called. */
  verb?: 'Lock' | 'Approve';
  /** The part's last day in Malaysia, YYYY-MM-DD. */
  closesOn?: string | null;
};
/** What a person has already said "later" to, and the closing day they were last reminded on. */
export type LeaveMemory = { later?: string; day?: string };

/** A short mark of what is on a card, so the browser keeps no answer or remark. */
export function cardMark(parts: readonly unknown[]): string {
  const text = JSON.stringify(parts);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `${(hash >>> 0).toString(36)}${text.length.toString(36)}`;
}

/** Once per filled-in state; "later", or moving again while the reminder is up, keeps it quiet until something changes,
 * or once more on the closing day. */
export function leaveCheck(ready: LeaveReady | null, up: boolean, memory: LeaveMemory, today: string): { hold: boolean; memory: LeaveMemory } {
  if (!ready) return { hold: false, memory };
  if (up) return { hold: false, memory: { ...memory, later: ready.mark } };
  const closing = ready.closesOn === today;
  if (memory.later === ready.mark && !(closing && memory.day !== today)) return { hold: false, memory };
  return { hold: true, memory: closing ? { ...memory, day: today } : memory };
}

const listed = (names: readonly string[]) => names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

export function reminderWords(ready: LeaveReady, to: string | null) {
  const { kind, part } = ready, names = (ready.names ?? []).filter(Boolean);
  const many = kind === 'team' && names.length > 1, it = many ? 'them' : 'it', verb = ready.verb ?? 'Lock';
  const ACT = { submitted: 'submit', shared: 'share', locked: 'lock', approved: 'approve' };
  const say = (what: string, are: string, act: keyof typeof ACT, reaches = '') =>
    `Before you go: your ${what} ${are} not ${act} yet. I'd ${ACT[act]} ${it} now${reaches}. If you'd like to look ${it} over again first, ${many ? 'they' : 'it'} will wait for you here.`;
  const later = `Check ${it} later, go to ${to ?? 'the next part'}`;
  if (kind === 'team') return {
    say: say(`${part}${many ? 's' : ''} for ${listed(names)}`, `${many ? 'are' : 'is'} filled in but`, verb === 'Lock' ? 'locked' : 'approved'),
    head: `Ready to ${verb.toLowerCase()}: ${names.join(', ')}`, later, act: `${verb} ${(names[0] ?? '').split(/\s+/)[0]}`.trim(),
  };
  if (kind === 'feedback') return { say: say(`feedback for ${listed(names)}`, 'is filled in but', 'submitted'), head: `Ready to submit: ${names.join(', ')}`, later, act: 'Save & submit feedback' };
  const share = kind === 'share';
  return { say: say(part, 'is all filled in but', share ? 'shared' : 'submitted', ' so it reaches your line manager'), head: `Ready to ${share ? 'share' : 'submit'}: ${part}`, later, act: `Save & ${share ? 'share' : 'submit'} ${part}` };
}

/** The part a tab leads to, by the name the reminder uses; null for one it has no name for. */
export function moveWord(module: WorkspaceModule, stage: string, team: boolean): string | null {
  if (module === 'pm') return team ? 'KPI review' : 'KPI check-in';
  if (module === 'idp') return team ? 'Plan review' : 'Career Plan';
  if (module !== 'tm') return null;
  if (stage === 'feedback') return '360 Feedback';
  return stage === 'competency' ? (team ? 'Competency review' : 'Competency Assessment') : null;
}
