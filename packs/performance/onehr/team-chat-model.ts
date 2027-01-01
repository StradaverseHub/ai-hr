/**
 * How the line manager's team chat reads a message (OneHR's rules for the manager's Year-End chat). Pure: the server
 * reads the manager's own words, never a model's. Nothing here writes. An act (lock, approve, close) is only ever
 * proposed, then confirmed; the three typed comments are saved at once by the review chat they are passed to.
 */
import { z } from 'zod';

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
/** What the message leaves out: from "not", "except" and the like to the next "but", or the end. */
const LEFT_OUT = /\b(?:not|don'?t|do not|never|except(?:ing)?|excluding|without|other than|apart from|rather than|instead of)\b[\s\S]*?(?=\bbut\b|$)/g;
const ISO = /\b\d{4}-\d{2}-\d{2}\b/;
const PLAN_DATE = /(?:\b(?:held )?on +)?\b(\d{4}-\d{2}-\d{2})\b/;
/** Words a command is made of. None of them is a name here unless it is written as one ("Mark's"). */
const COMMAND_WORDS = new Set(('lock approve confirm close sign signoff off finalise finalize submit accept the a an all everything both it them this that these those his her their '
  + 'my our your of for to with on up at in and or but not now then please thanks thank you ok okay yes sure can could would will may '
  + 'development career plan plans conversation competency competencies competence review reviews rating ratings kpi kpis result results performance scorecard '
  + 'do dont never except excepting excluding without other than apart from rather instead mark').split(' '));
/** Words that add nothing to "close the plan". Anything else left in it is not read, so it is not dropped either. */
const PLAN_FILL = new Set('the a this that his her their my please now thanks thank you for of and development career plan conversation review it'.split(' '));
const wordsOf = (text: string) => text.match(/[\p{L}\p{N}\p{M}'.@/-]+/gu)?.map((w) => w.replace(/^[.'/-]+|[.'/-]+$/g, '')).filter(Boolean) ?? [];
const partsOf = (name: string) => wordsOf(normal(name));
const actsIn = (text: string): TeamAct[] => [
  // "Competency results" are competencies, never KPI results.
  ...(/kpi|result|performance|scorecard/.test(text.replace(/competenc\w*(?: review)?(?: results?| performance)?/g, '')) ? ['results' as const] : []),
  ...(/competenc/.test(text) ? ['competencies' as const] : []),
  ...(/\bplans?\b|conversation/.test(text) ? ['plan' as const] : []),
];

/** The words before the first colon decide the act; what follows is the manager's own text and decides nothing. */
function splitCommand(raw: string): { head: string; text: string | null } {
  const at = raw.search(/[:：]/), head = at < 0 ? '' : normal(raw.slice(0, at));
  const command = head.match(COMMAND);
  if (command && actsIn(command[1]).length) return { head, text: raw.slice(at + 1).trim() || null };
  return { head: normal(raw), text: null };
}

function readAct(rest: string, text: string | null, person: string): TeamIntent {
  const left = rest.match(LEFT_OUT) ?? [], kept = rest.replace(LEFT_OUT, ' ');
  const acts = actsIn(kept), not = [...new Set(left.flatMap(actsIn))];
  // "Everything except statement 3": a part no act can leave out.
  if (left.some((l) => !actsIn(l).length)) return { kind: 'unread' };
  if (!acts.length && not.length && !/\b(?:it|this|that|them|these|those|all|everything|rest|both)\b/.test(kept)) return { kind: 'hold' };
  if (acts.length !== 1 || acts[0] !== 'plan') return text || ISO.test(rest) ? { kind: 'unread' } : { kind: 'act', acts, not };
  const on = kept.match(PLAN_DATE), heldOn = on?.[1] ?? null;
  if (heldOn && !z.iso.date().safeParse(heldOn).success) return { kind: 'unread' };
  const names = partsOf(person);
  const extra = wordsOf(kept.replace(PLAN_DATE, ' ')).filter((w) => !PLAN_FILL.has(w) && !names.includes(w.replace(/'s$/, '')) && w !== 'but');
  return extra.length ? { kind: 'unread' } : { kind: 'act', acts, not, heldOn, text };
}

/** `person`: who is open. Their own name in "close Ali's plan" is not a stray word. */
export function readTeamIntent(words: string, person = ''): TeamIntent {
  const raw = words.trim();
  if (COMMENT.test(raw)) return { kind: 'comment' };
  const colon = raw.indexOf(':');
  // An exact KPI name can hold any word, so it is taken before the words are read.
  if (colon > 0 && ONE_KPI.test(normal(raw.slice(0, colon))) && raw.slice(colon + 1).trim()) return { kind: 'act', acts: ['kpi'], not: [], kpi: raw.slice(colon + 1).trim() };
  const { head: m, text } = splitCommand(raw);
  if (LEFT.test(m)) return { kind: 'left' };
  if (AFFIRM.test(m) || NO_LEAD.test(m) || NEGATED.test(m) || QUESTION.test(m) && VERB.test(m)) return { kind: 'hold' };
  const command = m.match(COMMAND);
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

/** Whether a command names someone in the team other than the open person. The text after a colon is never read for it. */
export function namesAnother(words: string, open: string, others: readonly string[]): boolean {
  const mine = partsOf(open), theirs = others.flatMap(partsOf);
  return wordsOf(splitCommand(words).head).some((w) => {
    const owned = /'s$/.test(w), said = w.replace(/'s$/, '');
    if (said.length < 3 || !owned && COMMAND_WORDS.has(said)) return false;
    return theirs.some((n) => n.startsWith(said)) && !mine.some((n) => n.startsWith(said));
  });
}

/** Words the per-review sender would act on at once. The team chat never hands these on: an act goes through Confirm. */
export const actsAtOnce = (words: string) => /^(?:please\s+)?(?:confirm|approve|lock|close)\b/i.test(words.trim());
