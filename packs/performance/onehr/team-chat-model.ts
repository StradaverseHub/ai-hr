/**
 * How the line manager's team chat reads a message (OneHR's rules for the manager's Year-End chat). Pure: the server
 * reads the manager's own words, never a model's. Nothing here writes. An act (lock, approve, close) is only ever
 * proposed, then confirmed; the three typed comments are saved at once by the review chat they are passed to.
 */
import { z } from 'zod';
import { nameReader, strayWords, type Clash } from './team-chat-names';

export const TEAM_ACTS = ['results', 'kpi', 'competencies', 'plan'] as const;
export type TeamAct = (typeof TEAM_ACTS)[number];

export type TeamIntent =
  | { kind: 'left' }
  | { kind: 'open'; name: string }
  /** `acts` empty: "lock it", whatever is waiting on the open person. `not`: the parts the message leaves out. */
  | { kind: 'act'; acts: TeamAct[]; not: TeamAct[]; kpi?: string; heldOn?: string | null; text?: string | null }
  /** An act with words in it that would not be recorded or followed: nothing is proposed, so nothing is dropped. */
  | { kind: 'unread' }
  /** "Plan / Goal / Career comment: ...", for the review chat's career step. */
  | { kind: 'comment' }
  /** A bare yes, a "not yet" or a question about an act: nothing is done. */
  | { kind: 'hold' }
  | { kind: 'band' }
  | { kind: 'other' };

const normal = (text: string) => text.normalize('NFKC').replace(/[’‘]/g, "'").trim().toLocaleLowerCase('en');

const LEFT = /\bwho(?:'s| is| are)?\b.*\b(?:left|pending|outstanding|next|to (?:review|do))\b|\bwhat(?:'s| is)? (?:left|next|pending|outstanding)\b|^(?:left|pending|my team)\??$/;
const OPEN = /^(?:please )?(?:open|review|show me|show|check|look at) +(.+?)[.!?]*$/;
const VERB = /\b(?:lock|approv|confirm|clos|sign(?:ed)?[ -]?off|finali[sz]|submit|accept)/;
const NEGATED = /\b(?:don'?t|do not|not|never|no need to|hold off|wait|before you|shouldn'?t|can'?t|cannot)\b(?:\W+\w+){0,3}?\W+(?:lock|approv|confirm|clos|sign|finali|submit|record|accept)/;
const NO_LEAD = /^(?:(?:ok(?:ay)?|thanks?|thank you|hmm|well)[ ,.!]*)*(?:no\b|nope\b|not (?:yet|now)\b|wait\b|hold on\b|later\b)/;
const QUESTION = /^(?:what|why|how|when|where|who|which|is|are|was|were|does|do|did|will|should|has|have)\b/;
const AFFIRM = /^(?:(?:yes|yeah|yep|sure|ok(?:ay)?|alright|go ahead|please do|do it|go|fine)\b[ ,.!]*(?:please|thanks?)?[ ,.!]*)+$/;
const BAND = /\b(?:move|raise|lower|bump|upgrade|downgrade|rate|set|change|mark)\b.*(?:\b(?:band|rating|ua|ae|ou|below|above|meets|outstanding|unacceptable|higher|lower|up|down)\b)/;
const LEAD = '^(?:(?:ok(?:ay)?|yes|sure)[ ,.!]+)?(?:please )?(?:(?:can|could|would) you (?:please )?)?';
const ONE_KPI = new RegExp(`${LEAD}(?:confirm|lock)\\s+kpi\\s*$`);
const COMMAND = new RegExp(`${LEAD}(?:lock|approve|confirm|close|sign[ -]?off|finali[sz]e|submit|accept)\\b(.*)$`, 's');
const COMMENT = /^(?:plan|goal|career) comment\s*:/i;
/** The same with more words in it ("Goal comment for Ali: ..."), which the review chat would not read as a comment. */
const LOOSE_COMMENT = /^(?:please )?(?:plan|goal|career) comments?\b[^:：]*[:：]/i;
/** "Can you confirm who is left?" asks; "approve the competencies and tell me who is left" does not only ask. */
const ASKS_WHO = /^\W*who\b/;
/** "For everyone" and the like: one review is open, so nothing here is done for several people. */
const FOR_MANY = /\bfor (?:the )?(?:all|both|everything|rest|others|these|those)\b/;
/** What the message leaves out: from "not", "except" and the like to the next "but", or the end. */
const LEFT_OUT = /\b(?:not|don'?t|do not|never|except(?:ing)?|excluding|without|other than|apart from|rather than|instead of)\b[\s\S]*?(?=\bbut\b|$)/g;
const LEFT_OUT_MARK = /\b(?:not|don'?t|do not|never|except(?:ing)?|excluding|without|other than|apart from|rather than|instead of)\b/g;
const ISO = /\b\d{4}-\d{2}-\d{2}\b/;
const PLAN_DATE = /(?:\b(?:held )?on +)?\b(\d{4}-\d{2}-\d{2})\b/;
const actsIn = (text: string): TeamAct[] => [
  // "Competency results" are competencies, never KPI results.
  ...(/kpi|result|performance|scorecard/.test(text.replace(/competenc\w*(?: review)?(?: results?| performance)?/g, '')) ? ['results' as const] : []),
  ...(/competenc/.test(text) ? ['competencies' as const] : []),
  ...(/\bplans?\b|conversation/.test(text) ? ['plan' as const] : []),
];

/** The words before the first colon decide the act; what follows is the manager's own text and decides nothing. */
function splitCommand(raw: string): { head: string; text: string | null } {
  const at = raw.search(/[:：]/);
  return at >= 0 && COMMAND.test(normal(raw.slice(0, at))) ? { head: raw.slice(0, at), text: raw.slice(at + 1).trim() || null } : { head: raw, text: null };
}

/** One rule for every act, named or not: each word is the command's own, or nothing is proposed. */
function readAct(rest: string, text: string | null, person: string): TeamIntent {
  const left = rest.match(LEFT_OUT) ?? [], kept = rest.replace(LEFT_OUT, ' ');
  const acts = actsIn(kept), not = [...new Set(left.flatMap(actsIn))], closing = acts.length === 1 && acts[0] === 'plan';
  const on = closing ? kept.match(PLAN_DATE) : null, heldOn = on?.[1] ?? null;
  const stray = strayWords(`${on ? kept.replace(PLAN_DATE, ' ') : kept} ${left.join(' ').replace(LEFT_OUT_MARK, ' ')}`, person);
  // "Everything except statement 3": a part no act can leave out. Only closing a plan records a date or words.
  if (stray.length || FOR_MANY.test(rest) || left.some((l) => !actsIn(l).length) || text && !closing || heldOn && !z.iso.date().safeParse(heldOn).success) return { kind: 'unread' };
  if (!acts.length && !not.length && !/\b(?:it|this|that|them|these|those|all|everything|rest|both)\b/.test(kept)) return { kind: 'hold' };
  return closing ? { kind: 'act', acts, not, heldOn, text } : { kind: 'act', acts, not };
}

/** `person`: who is open. Their own name in "close Ali's plan" is not a stray word. */
export function readTeamIntent(words: string, person = ''): TeamIntent {
  const raw = words.trim();
  if (COMMENT.test(raw)) return { kind: 'comment' };
  if (LOOSE_COMMENT.test(raw)) return { kind: 'unread' };
  const colon = raw.indexOf(':');
  // An exact KPI name can hold any word, so it is taken before the words are read.
  if (colon > 0 && ONE_KPI.test(normal(raw.slice(0, colon))) && raw.slice(colon + 1).trim()) return { kind: 'act', acts: ['kpi'], not: [], kpi: raw.slice(colon + 1).trim() };
  const { head, text } = splitCommand(raw), m = normal(head), command = m.match(COMMAND);
  if (LEFT.test(m) && (!command || ASKS_WHO.test(command[1]))) return { kind: 'left' };
  if (AFFIRM.test(m) || NO_LEAD.test(m) || NEGATED.test(m) || QUESTION.test(m) && VERB.test(m)) return { kind: 'hold' };
  if (command) return readAct(command[1], text, person);
  if (BAND.test(m)) return { kind: 'band' };
  const open = m.match(OPEN);
  if (open) return { kind: 'open', name: open[1] };
  return { kind: 'other' };
}

/** Whom a name means among the people handed in (already only those the manager may open). An exact name wins. */
export function matchPeople<T extends { name: string }>(said: string, people: readonly T[]): T[] {
  const want = normal(said).replace(/(?:'s)?(?: (?:review|kpis?|results?|competencies|plan))?[.!?]*$/, '');
  if (!want) return [];
  const exact = people.filter((p) => normal(p.name) === want);
  if (exact.length) return exact;
  const tokens = want.split(/\s+/);
  return people.filter((p) => { const have = normal(p.name).split(/\s+/); return tokens.every((t) => have.some((h) => h.startsWith(t))); });
}

/** The KPI a "Confirm KPI:" names: its exact title first, as the review chat reads it, then the nearest single match. */
export function matchKpi<T extends { name: string }>(said: string, kpis: readonly T[]): T[] {
  for (const want of [normal(said), normal(said).replace(/[.!]+$/, '')]) {
    const exact = kpis.filter((k) => normal(k.name) === want);
    if (exact.length) return exact;
  }
  return matchPeople(said, kpis);
}

/**
 * Whom a message names besides the open person. Of a command or a typed comment the words before the colon are read, and
 * from what follows only whom it is for: a colleague mentioned inside stays allowed. Of anything else, all of it is read.
 * `titles`: the open review's own KPI and goal names, which are never taken for a person.
 */
export function namesAnother<T extends { name: string }>(message: string, kind: TeamIntent['kind'], open: T, team: readonly T[], titles: readonly string[] = []): Clash<T> | null {
  const raw = message.trim(), read = nameReader(open, team, titles), at = raw.search(/[:：]/), body = raw.slice(at + 1).trim();
  const isTitle = (said: string) => titles.some((t) => normal(t) === normal(said));
  if (kind === 'comment' || LOOSE_COMMENT.test(raw)) {
    const lead = raw.slice(0, at), head = read.command(lead) ?? read.atEnd(lead);
    if (head || !/^(?:please )?goal/i.test(raw)) return head ?? read.atStart(body) ?? read.atEnd(body);
    // "Goal comment: [goal]: words": the goal's own name may be anyone's, the words are for the open person.
    const [, boxed, plain, said] = body.match(/^(?:\[([^\]]+)\]|([^:：]+))\s*[:：]\s*([\s\S]*)$/) ?? [], title = boxed ?? plain;
    const named = title === undefined || boxed || isTitle(title) ? null : read.atStart(body) ?? read.atEnd(title, true);
    return named ?? read.atStart(said ?? body) ?? read.atEnd(said ?? body);
  }
  if (kind !== 'act' && kind !== 'unread') return read.passedOn(raw, kind === 'open');
  const kpi = at > 0 && ONE_KPI.test(normal(raw.slice(0, at))), { head, text } = splitCommand(raw);
  return read.command(head) ?? (text && !(kpi && isTitle(text)) ? read.atStart(text) ?? read.atEnd(text, kpi) : null);
}

/** Words the per-review sender would act on at once. The team chat never hands these on: an act goes through Confirm. */
export const actsAtOnce = (words: string) => /^(?:please\s+)?(?:confirm|approve|lock|close)\b/i.test(words.trim());
