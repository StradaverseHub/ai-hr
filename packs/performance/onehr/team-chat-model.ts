/**
 * How the line manager's team chat reads a message (OneHR's rules for the manager's Year-End chat). Pure: the server
 * reads the manager's own words, never a model's. Nothing here writes; an act is only ever proposed, then confirmed.
 */
export const TEAM_ACTS = ['results', 'kpi', 'competencies', 'plan'] as const;
export type TeamAct = (typeof TEAM_ACTS)[number];

export type TeamIntent =
  | { kind: 'left' }
  | { kind: 'open'; name: string }
  /** `act` null: "lock it" — whatever is waiting on the open person. */
  | { kind: 'act'; act: TeamAct | null; kpi?: string }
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
const ONE_KPI = new RegExp(`${LEAD}(?:confirm|lock) +kpi *: *(.+?)[.!]*$`);
const COMMAND = new RegExp(`${LEAD}(?:lock|approve|confirm|close|sign[ -]?off|finali[sz]e|submit|accept)\\b(.*)$`);

export function readTeamIntent(words: string): TeamIntent {
  const m = normal(words);
  if (LEFT.test(m)) return { kind: 'left' };
  if (AFFIRM.test(m) || NO_LEAD.test(m) || NEGATED.test(m) || QUESTION.test(m) && VERB.test(m)) return { kind: 'hold' };
  const kpi = m.match(ONE_KPI);
  if (kpi) return { kind: 'act', act: 'kpi', kpi: kpi[1] };
  const command = m.match(COMMAND);
  if (command) {
    const rest = command[1];
    const act = /competenc/.test(rest) ? 'competencies' : /\bplan\b|conversation/.test(rest) ? 'plan' : /kpi|result|performance|scorecard/.test(rest) ? 'results' : null;
    return { kind: 'act', act };
  }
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

/** Words the per-review sender would act on at once. The team chat never hands these on: an act goes through Confirm. */
export const actsAtOnce = (words: string) => /^(?:please\s+)?(?:confirm|approve|lock|close)\b/i.test(words.trim());
