/**
 * Everything around the employee's competency card, worked out from the same card data: the agent's fixed lines, the
 * left panel's queue, the step bar and the check before submitting. No model, no database, no write.
 * Sources: OneHR app.py at 30b0b8e3, named on each function. Test: test/onehr-competency-journey.test.ts holds every
 * answer to OneHR's own functions (scripts/onehr-parity/competency_journey.py).
 */
import { competencyPages, type CardItem, type CompetencyCardData } from './competency-card-model';

export type CompetencyJourney = {
  firstName: string;
  card: CompetencyCardData;
  /** Set while the part's dates keep it shut, with the sentence that says so. */
  window: { state: 'not_open' | 'closed'; note: string } | null;
  /** The part's last day in Malaysia, YYYY-MM-DD, when it has one. */
  closesOn?: string | null;
  /** The other parts still open to them, by name. */
  partsLeft: readonly string[];
  /** The same list once this part is submitted, and, for someone who reviews others, the offer and the answer to "Not now". */
  partsAfterSubmit?: readonly string[];
  teamOffer?: string;
  teamLater?: string;
  /** Nobody reviews this person's own answers: they are final as submitted. */
  nobodyReviews: boolean;
};
export type AgentLine = { say: string; chips: string[] };

const PART = 'Competency Assessment';
const HELP_CHIPS = ['What do the levels mean?', 'Help me write my remark'];
const COUNT_WORDS = ['', 'one competency', 'two competencies', 'three competencies', 'four competencies', 'five competencies', 'six competencies'];
const REMARK_WHY = "Your manager reads it with your ratings, and it's carried into your development plan.";
/** People or steps shown under Up next; the rest fold under "+N more" (_TEAM_UP_NEXT). */
export const UP_NEXT = 3;
/** Competencies the "Answer ..." line names before "and N more". */
const NAMED_IN_BLOCKER = 8;

type PartState = 'closed' | 'not_open' | 'submitted' | 'empty' | 'fresh' | 'partial' | 'all_in';
type PartFacts = { state: PartState; total: number; rated: number; next: string | null; remark: boolean };

/** _switch_facts (97665), its competency branch. A competency counts once both its levels are answered. */
function partFacts({ card, window }: CompetencyJourney): PartFacts {
  const pages = competencyPages(card.groups);
  const open = pages.filter((p) => p.items.some((i) => i.answer === null));
  const facts = { total: pages.length, rated: pages.length - open.length, next: open[0]?.title ?? null, remark: !!card.overallRemark.trim() };
  let state: PartState = 'partial';
  if (window) state = window.state;
  else if (card.status === 'submitted') state = 'submitted';
  else if (!pages.length) state = 'empty';
  else if (!open.length) state = 'all_in';
  else if (!facts.rated) state = 'fresh';
  return { ...facts, state };
}

function lookOnlyLine(journey: CompetencyJourney, state: PartState): AgentLine | null {
  if (journey.window) {
    return { say: `${journey.window.note} You can ${journey.window.state === 'closed' ? 'still look through it' : 'look through it now'}.`, chips: [] };
  }
  if (state !== 'submitted') return null;
  return { say: `Your ${PART} is submitted, so it's read-only now.`, chips: journey.partsLeft.slice(0, 3) };
}

/** _journey_switch_line (97736): what the agent says when they move to this part. */
export function switchLine(journey: CompetencyJourney): AgentLine {
  const facts = partFacts(journey);
  const shut = lookOnlyLine(journey, facts.state);
  if (shut) return shut;
  const say: Partial<Record<PartState, string>> = {
    empty: `Here's your ${PART}.`,
    fresh: `Here's your ${PART}: ${facts.total} competenc${facts.total === 1 ? 'y' : 'ies'}. Rate each one on your card, and ask me what any of them means.`,
    partial: `Back to your ${PART}: ${facts.rated} of ${facts.total} rated. Next up: ${facts.next}.`,
    all_in: facts.remark
      ? `All ${facts.total} are rated and your overall remark is written. Save & submit when you're ready.`
      : `All ${facts.total} are rated. Add your overall remark, then Save & submit when you're ready.`,
  };
  return { say: say[facts.state] ?? '', chips: [...HELP_CHIPS] };
}

/** The same function with here=True: they named the part they are already on. */
export function hereLine(journey: CompetencyJourney): AgentLine {
  const facts = partFacts(journey);
  const shut = lookOnlyLine(journey, facts.state);
  if (shut) return shut;
  let tail = 'Everything here is in.';
  if (facts.next) tail = `Next up: ${facts.next}.`;
  else if (facts.state === 'all_in') tail = facts.remark ? 'Next up: Save & submit.' : 'Next up: your overall remark, then Save & submit.';
  return { say: `You're on your ${PART}. ${tail}`, chips: [] };
}

/** _journey_short_opening (84525): the one line that opens the part, before the card. */
export function openingLine(journey: CompetencyJourney): AgentLine {
  const facts = partFacts(journey);
  const line = facts.state === 'fresh'
    ? { say: `Rate your ${COUNT_WORDS[facts.total] ?? 'competencies'}, then add one remark. Ask me anything as you go.`, chips: [] }
    : switchLine(journey);
  return { say: `Hi ${journey.firstName || 'there'}. ${line.say}`, chips: line.chips };
}

/** 'waiting' is somebody else's move (not submitted yet): never counted as the reader's to do. */
export type QueueRow = { id: string; name: string; line: string; state: 'turn' | 'done' | 'waiting' };
export type JourneyQueue = {
  progress: string;
  /** The one on the card, with its neighbours. */
  on: QueueRow; prev: QueueRow | null; next: QueueRow | null;
  /** Still to do, from the one after `on` and round to the start, the remark and Save & submit last. */
  up: QueueRow[]; more: QueueRow[]; done: QueueRow[];
  segs: { state: QueueRow['state']; here: boolean; name: string }[];
  /** Not open yet: its own fold, apart from what waits on somebody else. `openDone` once nothing is left. */
  later?: QueueRow[]; openDone?: boolean;
  toDo: number;
  /** _team_queue: folded at the foot, above the done ones. */
  waiting?: QueueRow[];
  /** The legend word for the reader's own turn: 'yours' on a team part. */
  turnKey?: string;
  /** Rows are people: initials, a tick once done. */
  people?: boolean;
  /** The part's summary is on screen: its words and one Start button, no Previous / Next. */
  summary?: { text: string; start: QueueRow | null };
};
export const REMARK_ROW = 'remark', SUBMIT_ROW = 'confirm';

/** _journey_nav_items_base (85180) and _mine_queue (86553). `onPage` is the card's page; without it, the first still open. */
export function competencyQueue(card: CompetencyCardData, onPage?: string): JourneyQueue | null {
  const pages = competencyPages(card.groups);
  if (!pages.length) return null;
  const rows = pages.map((p): QueueRow => {
    const left = p.items.filter((i) => i.answer === null).length;
    return { id: p.key, name: p.title || 'Other', line: left ? `${left} left` : 'All answered', state: left ? 'turn' : 'done' };
  });
  const written = !!card.overallRemark.trim(), submitted = card.status === 'submitted';
  const steps: QueueRow[] = [
    { id: REMARK_ROW, name: 'Overall remark', line: written ? 'Written' : 'Required', state: written ? 'done' : 'turn' },
    { id: SUBMIT_ROW, name: 'Save & submit', line: submitted ? 'Submitted' : 'Final step', state: submitted ? 'done' : 'turn' },
  ];
  const focus = onPage ?? pages.find((p) => p.items.some((i) => i.assignmentId === card.focusId))?.key;
  const at = Math.max(0, rows.findIndex((r) => r.id === focus));
  const all = [...rows, ...steps], open = (r: QueueRow) => r.state === 'turn';
  // OneHR rounds the list from the one on screen only while that one is itself still to do.
  const pending = open(rows[at]) ? [...rows.slice(at + 1), ...rows.slice(0, at)].filter(open) : rows.filter(open);
  const up = [...pending, ...steps.filter(open)];
  return {
    progress: `${card.answered} of ${card.total} answered`,
    on: rows[at], prev: rows[at - 1] ?? null, next: rows[at + 1] ?? null,
    up: up.slice(0, UP_NEXT), more: up.slice(UP_NEXT), done: all.filter((r) => !open(r)),
    segs: all.map((r) => ({ state: r.state, here: r.id === rows[at].id, name: r.name })),
    toDo: all.filter(open).length,
  };
}

export type JourneyStep = { key: 'rate' | 'remark' | 'submit'; label: string; done: boolean; current: boolean; tip: string };
/** _journey_tm_steps (85267), its competency group: Rate, Remark, Submit. */
export function competencySteps(card: CompetencyCardData): JourneyStep[] {
  if (!card.total) return [];
  const sent = card.status === 'submitted', written = !!card.overallRemark.trim();
  const rated = sent || card.answered >= card.total;
  const steps: Omit<JourneyStep, 'current'>[] = [
    { key: 'rate', label: 'Rate', done: rated, tip: `${card.answered} of ${card.total} competencies rated` },
    { key: 'remark', label: 'Remark', done: sent || (rated && written), tip: `Your overall remark${written ? ' is written' : ' -- about 100 words'}` },
    { key: 'submit', label: 'Submit', done: sent, tip: sent ? 'Submitted to your manager' : 'Save & submit on the card' },
  ];
  const now = steps.findIndex((s) => !s.done);
  return steps.map((s, i) => ({ ...s, current: i === now }));
}

export type SignOffGap = { text: string; go: { kind: 'tc_item'; id: string } | { kind: 'remark' } };
export type SignOffCheck = {
  ready: boolean; already: boolean; blockers: string[]; todo: SignOffGap[];
  title: string; detail: string; confirm: string; done: string;
};
type OpenItem = { category: string; item: CardItem };

/** A competency on two levels is listed twice under one name: the start of its description tells them apart, since the
 * level is never named to the person. */
function gapLine({ category, item }: OpenItem, all: readonly OpenItem[]): string {
  const name = `Answer ${item.title}${category ? ` (${category})` : ''}`;
  const twins = all.filter((o) => o.category === category && o.item.title === item.title).length > 1;
  const starts = item.detail.trim().split(/\s+/).slice(0, 7).join(' ').replace(/[.,;:]+$/, '');
  return twins && starts ? `${name}: ${starts}…` : `${name}.`;
}

/** _signoff_preview (95097), its competency branch: may this be submitted, and all that is missing at once. Reads only. */
export function signOffCheck({ card, nobodyReviews }: CompetencyJourney): SignOffCheck {
  const blockers: string[] = [], todo: SignOffGap[] = [];
  const already = card.total > 0 && !card.editable;
  if (!card.total) blockers.push('You have no competencies assigned this cycle.');
  else if (!already) {
    const open = card.groups.flatMap((g) => g.items.filter((i) => i.answer === null).map((item) => ({ category: g.category, item })));
    if (open.length) {
      const extra = open.length - NAMED_IN_BLOCKER;
      blockers.push(`Answer ${open.slice(0, NAMED_IN_BLOCKER).map((o) => o.item.title).join(', ')}${extra > 0 ? ` and ${extra} more` : ''}.`);
      todo.push(...open.map((o): SignOffGap => ({ text: gapLine(o, open), go: { kind: 'tc_item', id: o.item.assignmentId } })));
    }
    if (!card.addedOnly && !card.overallRemark.trim()) {
      blockers.push(`Write your overall remark in the remark box on the card's last page -- about 100 words on your strengths and the areas you're still developing. ${REMARK_WHY}`);
      todo.push({ text: 'Write your overall remark.', go: { kind: 'remark' } });
    }
  }
  return {
    ready: !already && !blockers.length, already, blockers, todo,
    title: 'Submit your competency assessment?', confirm: 'Confirm & submit',
    detail: nobodyReviews ? 'Nobody reviews it, so your own answers count.' : 'Your answers and overall remark go to your manager.',
    done: nobodyReviews ? 'Your competency self-assessment is already submitted and locked.' : 'Your competency self-assessment is already submitted to your manager and locked.',
  };
}

/** _journey_after_signoff_reply (94941): the agent's line once Confirm went through, with the parts still to do. */
export function afterSubmitLine({ partsLeft, partsAfterSubmit, teamOffer, nobodyReviews }: Pick<CompetencyJourney, 'partsLeft' | 'partsAfterSubmit' | 'teamOffer' | 'nobodyReviews'>): AgentLine {
  const done = nobodyReviews
    ? 'Done -- your competency self-assessment is submitted. Nobody reviews it, so your own answers count.'
    : 'Done -- your competency self-assessment is submitted to your manager.';
  const chips = [...(partsAfterSubmit ?? partsLeft)];
  if (!chips.length) {
    const end = `${done} That's everything in your review done -- thank you!`;
    return teamOffer ? { say: `${end} ${teamOffer}`, chips: [TEAM_YES, TEAM_NOT_NOW] } : { say: end, chips };
  }
  if (chips.length === 1) return { say: `${done} Next up is your ${chips[0]} -- shall we start?`, chips };
  return { say: `${done} What would you like to do next -- your ${chips.slice(0, -1).join(', ')} or ${chips.at(-1)}?`, chips };
}

const nameList = (xs: readonly string[]) => (xs.length < 2 ? xs[0] ?? '' : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
/** Titles the "still to answer" line names before "and N more". */
const NAMED_STILL_OPEN = 4;

/** _tc_incomplete_line (79991). */
function stillOpenLine(titles: readonly string[], remarkIn: boolean): string {
  const names = [...new Set(titles)], n = titles.length, extra = names.length - NAMED_STILL_OPEN;
  const listed = nameList(names.slice(0, NAMED_STILL_OPEN)) + (extra > 0 ? ` and ${extra} more` : '');
  const count = n === 1 ? 'one competency is' : `${n} competencies are`;
  const lead = remarkIn ? `Your remark is saved. Next, ${count} still to answer: ${listed}.` : `Before your remark, ${count} still to answer: ${listed}.`;
  return `${lead} ${n === 1 ? "It's" : "They're"} marked in red on the card below -- choose Demonstrate or Developing for ${n === 1 ? 'it' : 'each'} and Save.`;
}

/** _tc_remark_question (95463), with _tc_justify_gate's `both` and _tc_developing: the one question about the remark. */
function remarkQuestion(card: CompetencyCardData): string {
  const both: string[] = [], now: string[] = [], next: string[] = [];
  for (const group of card.groups) {
    for (const title of new Set(group.items.map((i) => i.title))) {
      const levels = group.items.filter((i) => i.title === title);
      const today = levels.find((i) => !i.future)?.answer, ahead = levels.find((i) => i.future)?.answer;
      if (today === 'yes' && ahead === 'yes') both.push(title);
      if (today === 'no') now.push(title);
      else if (ahead === 'no' && (today === undefined || today === 'yes')) next.push(title);
    }
  }
  let extra = both.length ? ` You rated yourself as fully demonstrating ${nameList(both)} -- include what shows that.` : '';
  if (now.length) extra += ` You marked ${nameList(now)} as Developing -- those are your development areas, so say what's getting in the way and what you'll work on.`;
  else if (next.length) extra += ` You're still growing into the next level of ${nameList(next)} -- that's a good place for your development goals.`;
  return "Last step before you submit: in 50-100 words, tell me your strengths and the areas you're still developing -- what's going well, and the challenges."
    + `${extra} It's carried into your development plan, and your manager reads it with your ratings. Type it in the remark box on the last page of your competency card (it saves as you type), or send it to me here. `
    + 'Tip: the STAR method helps -- Situation, Task, Action, Result.';
}

/** The agent's line after Save: what is still open, else the one question about the remark, else where to submit
 * (_tc_incomplete_backstop, _tc_remark_backstop, _signoff_ready_line). */
export function savedLine(card: CompetencyCardData): AgentLine {
  const open = card.groups.flatMap((g) => g.items.filter((i) => i.answer === null).map((i) => i.title));
  const written = !!card.overallRemark.trim();
  if (open.length) return { say: stillOpenLine(open, written), chips: [] };
  if (!written && !card.addedOnly) return { say: remarkQuestion(card), chips: [] };
  return { say: "Your remark is in and every competency is answered -- when you're ready, tap Save & submit on the card's last page and confirm in the pop-up.", chips: [] };
}

/** OneHR's order after the competency part; Career Plan last. */
const NEXT_PARTS = [
  { name: 'KPI check-in', is: (i: OwnItem) => i.module === 'pm' },
  { name: '360 Feedback', is: (i: OwnItem) => i.stage === 'feedback' },
  { name: 'Career Plan', is: (i: OwnItem) => i.module === 'idp' },
];
export const TEAM_YES = 'Yes, start my team review';
export const TEAM_NOT_NOW = 'Not now';
export type OwnItem = { view: string; module: string; stage: string; state: string; locked: boolean; shut?: boolean };
const pending = (i: OwnItem) => i.state === 'open' || i.state === 'waiting';

/** The parts to offer: `now` as the page stands; `after` once the competency part is submitted, when a Career Plan
 * held only by that part has opened (an open KPI check-in still holds it). */
export function ownPartsLeft<T extends OwnItem>(mine: readonly T[]) {
  const kpiHolds = mine.some((i) => i.module === 'pm' && pending(i));
  const list = (opens: (i: T) => boolean) => NEXT_PARTS.flatMap(({ name, is }) => {
    const item = mine.find((i) => !i.shut && is(i) && opens(i));
    return item ? [{ name, item }] : [];
  });
  const open = (i: T) => pending(i) && !i.locked;
  // A held plan is not pending yet: the workspace gives it as locked and `later`.
  const unlocks = (i: T) => !kpiHolds && i.module === 'idp' && i.locked && i.state === 'later';
  return { now: list(open), after: list((i) => open(i) || unlocks(i)) };
}

/** OneHR's offer to someone who also reviews others: their direct reports first, then a calibration. `others` are the
 * items the person holds outside their own review. */
export function teamReviewOffer<T extends OwnItem>(others: readonly T[]) {
  const live = others.filter((i) => !i.shut);
  if (!live.length) return null;
  const direct = live.filter((i) => i.view === 'team');
  const first = direct.find(pending) ?? live.find(pending);
  const offer = direct.some(pending) ? 'You also have direct reports waiting for your evaluation -- shall we start your team review now?'
    : first ? 'You also have a team calibration waiting -- shall we start your team review now?'
      : 'Your team review is open too -- shall we go there now?';
  return { offer, item: first ?? live[0]! };
}

export function teamLaterLine(tab: string): AgentLine {
  return { say: `No problem -- your team review will be there whenever you're ready. Tap ${tab} at the top, or just tell me when you'd like to start.`, chips: [] };
}
