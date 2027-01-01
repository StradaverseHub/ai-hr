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
const words = (list: string) => new Set(list.split(' '));
/** The only words a command may hold beside its date and the open person's name. Any other word would not be recorded
    or followed, so it refuses the command: "a", "my" and "plans" are not here, as they can mean the whole team. */
const FILL = words('lock approve confirm close sign off signoff finalise finalize submit accept '
  + 'kpi kpis result results performance scorecard assessment competency competencies competence competences review rating ratings development career plan conversation answers statements '
  + 'the it this that these those them him his her their all both everything rest of for me and but also only just too then now yet please thanks thank you ok okay yes');
/** Ordinary words some people are called. Alone, one is a name only where it is written as one: "for May", "May's", "Approve May". */
const ORDINARY = words([...FILL].join(' ') + ' a an my our your we us he she i is are was were be been being am has have had do does did done can could would should will may might must shall '
  + 'to with on up at in or not if as by from no so go such than except without other apart rather instead never dont who what when where why how which '
  + 'mark bill art pat rich frank drew chase grant dean sue hope joy grace faith rose summer may june april august ray guy man low long young new old good well best better more less high fair fine '
  + 'bright wise kind real main king page day song sun son see say set show open check look add note record change move rate sales price stone field case bin binti');
type Said = { word: string; owned: boolean; after: boolean; capital: boolean };
/** A text's words, marks folded ("Zoë" is "zoe"), each with how it was written. Names are split the same way. */
function saidIn(raw: string): Said[] {
  const text = raw.normalize('NFKC').replace(/[’‘ʼ`]/g, "'").replace(/(?<![\p{L}\p{N}])[asd]\/[lpo](?![\p{L}\p{N}])/giu, ' ');
  const out: Said[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}\p{M}][\p{L}\p{N}\p{M}']*/gu)) {
    const owned = /'s$/i.test(m[0]) || /s'$/i.test(m[0]);
    const word = m[0].replace(/'s$/i, '').replace(/'+$/, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('en').replace(/đ/g, 'd');
    const last = out.at(-1), before = out.at(-2);
    const after = !!last && (/^(?:for|of)$/.test(last.word) || /^(?:and|or)$/.test(last.word) && !!before?.after);
    out.push({ word, owned, after, capital: /^\p{Lu}/u.test(m[0]) && !!last && !/[.!?:：\n]\s*$/.test(text.slice(0, m.index)) });
  }
  return out;
}
const partsOf = (name: string) => saidIn(name).map((t) => t.word);
/** Words in a command that are neither its own nor the open person's name. */
function strayWords(text: string, person: string): string[] {
  const mine = partsOf(person);
  return saidIn(text).filter((t) => !FILL.has(t.word) && !mine.includes(t.word)
    && !((t.after || t.owned) && t.word.length >= 3 && mine.some((n) => n.startsWith(t.word)))).map((t) => t.word);
}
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
 * Whom a message names besides the open person. `another`: only someone else. `both`: the words fit the open person too,
 * so the manager is asked. Whole names come first, at any length; the start of a name counts only when no whole one does.
 * Of a command or a typed comment only the words before the colon are read; of anything else, all of them.
 */
export function namesAnother<T extends { name: string }>(message: string, kind: TeamIntent['kind'], open: T, team: readonly T[]): { fits: 'another' | 'both'; people: T[] } | null {
  const raw = message.trim(), command = kind === 'act' || kind === 'unread';
  const said = saidIn(command || kind === 'comment' ? LOOSE_COMMENT.test(raw) ? raw.slice(0, raw.search(/[:：]/)) : splitCommand(raw).head : raw);
  const names = team.map((person) => ({ person, parts: partsOf(person.name) }));
  const holding = (run: string[]) => names.filter((n) => run.every((w) => n.parts.includes(w)));
  const found: { person: T; parts: string[] }[][] = [];
  for (let i = 0; i < said.length;) {
    let end = i;
    while (end < said.length && holding(said.slice(i, end + 1).map((t) => t.word)).length) end += 1;
    const run = said.slice(i, Math.max(end, i + 1)), spoken = run.map((t) => t.word);
    i += run.length;
    const whole = end > i - run.length ? holding(spoken) : [];
    if (whole.length) {
      const full = whole.filter((n) => n.parts.length === spoken.length);
      const asName = run.some((t) => !ORDINARY.has(t.word) || t.after || t.owned || command && t.capital) || run.length > 1 && full.length > 0;
      // The open person's own full name is theirs, even where a longer name holds the same words.
      if (asName && !(full.length === 1 && full[0].person === open)) found.push(whole);
      continue;
    }
    const [t] = run;
    if (t.word.length < 3 || ORDINARY.has(t.word) || !command && !t.after && !t.owned) continue;
    const starting = (w: string) => names.filter((n) => n.parts.some((p) => p === w || w.length >= 3 && p.startsWith(w)));
    const near = starting(t.word);
    // "Alis results": the name with its apostrophe left out.
    found.push(near.length || !command || !t.word.endsWith('s') ? near : starting(t.word.slice(0, -1)));
  }
  const clash = found.filter((f) => f.some((n) => n.person !== open));
  const another = clash.filter((f) => !f.some((n) => n.person === open)), use = another.length ? another : clash;
  return use.length ? { fits: another.length ? 'another' : 'both', people: [...new Set(use.flat().map((n) => n.person))] } : null;
}

/** Words the per-review sender would act on at once. The team chat never hands these on: an act goes through Confirm. */
export const actsAtOnce = (words: string) => /^(?:please\s+)?(?:confirm|approve|lock|close)\b/i.test(words.trim());
