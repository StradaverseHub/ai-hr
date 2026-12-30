/**
 * Ask OneHR for the Year-End dashboard: what it may know (`_ask_facts`) and what it answers by itself (`_ask_intent`).
 * A guide, never a report. The context below has no field for a band, a score, a rater or another person's name, so
 * nothing read from it can hold one. The patterns and fixed answers are the ones the mid-year Ask already ports.
 */
import {
  ASK_DECLINE, ASK_PER_MINUTE, ASK_RATER_SAY, ASK_SCORING_SAY, askCard, factsLeak, goGateOpen, intentKey, leakHit, raterAsk, scoringAsk, teamAsk, wantsResult,
  type AskCard,
} from './midyear-ask-model';
import { pyRe, screenMessage, type ScreenVerdict } from './source-screen';
import type { HomeStepKey, HomeStepState } from './home-cards';
import type { PerformanceTabId } from './tab-model';

export type AskPart = {
  key: HomeStepKey; state: HomeStepState; count: number | null;
  window: 'before' | 'open' | 'closed' | null; opensOn: string | null; closesOn: string | null; openUntil: string | null;
};
export type AskAct = { kind: 'kpi' | 'kpiSetting' | 'competency' | 'careerPlan' | 'feedback360' | 'team' | 'lead'; count: number; left: number; dueOn: string | null; href: string; lead?: AskLead };
export type AskLead = 'department' | 'calibration' | 'talentBox';
export type YearendAskContext = {
  mode: 'running' | 'record';
  cycle: { name: string; closesOn: string | null } | null;
  /** Their own parts, or a leader's rail. A part switched off for them, or not asked of them, is not here at all. */
  parts: readonly AskPart[];
  acts: readonly AskAct[];
  /** The tabs they may open now. */
  doors: Readonly<Partial<Record<PerformanceTabId, string>>>;
  leads: Readonly<Partial<Record<AskLead, string>>>;
  team: { waiting: number; href: string } | null;
  /** Where you stand is on their dashboard. The way in only, never what it says. */
  standHref: string | null;
  /** Between cycles: their results card's way in. */
  resultsHref: string | null;
  recordHref: string | null;
  planHref: string | null;
  reportHref: string | null;
  /** What they led, once a cycle closed. `open`: something in it has been released to them. */
  led: { open: boolean; href: string } | null;
  notIn: boolean;
  helpReport: boolean;
};
/** One thing the assistant may say, by id. `href` opens a page they may open now. */
export type YearendAskFact = { id: string; source: string; text: string; href: string | null };
export type YearendAskHit = { key: string; say: string; cards: AskCard[] };
export type YearendAskOut = {
  say: string; cards: AskCard[]; quickReplies: string[];
  /** direct: answered here. blocked: a fixed refusal. open: nothing fixed fits, so the guide (and a model) may look. */
  mode: 'direct' | 'blocked' | 'slowed' | 'empty' | 'open';
  blocked?: 'rater' | 'scoring' | 'result' | 'colleague' | ScreenVerdict;
};

const HELP = '/performance/onehr/help';
const PART: Record<HomeStepKey, string> = {
  kpi: 'KPI check-in', kpiSetting: 'KPI setting', feedback360: '360 feedback', competency: 'Competency self-assessment',
  careerPlan: 'Career Plan', teamReview: 'Team review', calibration: 'Calibration', results: 'Results',
};
const STATE: Record<HomeStepState, string> = {
  done: 'done', yourTurn: 'your turn', waiting: 'waiting', locked: 'not open yet', inProgress: 'in progress', released: 'released', notRequired: 'not required',
};
const LEAD: Record<AskLead, string> = { department: 'Department Review', calibration: 'Calibration', talentBox: 'Talent Box' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
};
const card = (label: string, source: string, href: string, title: string, sub = ''): AskCard => ({ ...askCard({ label, source, href }), title, sub });
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

function actCard(a: AskAct): AskCard {
  const due = a.dueOn ? `Due ${day(a.dueOn)}` : '';
  if (a.kind === 'team') return card('Open Your team', 'Your team', a.href, 'Your team', `${people(a.count)} waiting on you`);
  if (a.kind === 'lead') { const name = LEAD[a.lead ?? 'calibration']; return card(`Open ${name}`, "Your leaders' part", a.href, name, due); }
  if (a.kind === 'feedback360') return card('Open 360 feedback', 'Your next step', a.href, PART.feedback360, due || `${a.count} to go`);
  return card(`Open ${PART[a.kind]}`, 'Your next step', a.href, PART[a.kind], due || (a.left > 0 ? `${a.left} to go` : ''));
}

/** `_ask_facts`: the page they are on, in words. Counts, dates and where things are. */
export function yearendAskFacts(c: YearendAskContext): YearendAskFact[] {
  const out: YearendAskFact[] = [];
  const add = (id: string, source: string, text: string, href: string | null = null) => { out.push({ id, source, text, href }); };
  if (c.cycle) add('cycle', 'Your dashboard', `${c.cycle.name} is open${c.cycle.closesOn ? ` until ${day(c.cycle.closesOn)}` : ''}.`);
  else add('cycle', 'Your dashboard', 'No cycle is open; your dashboard shows your record.');
  if (c.notIn) add('not-in', 'Your dashboard', "You are not in this cycle's own review.");
  c.acts.forEach((a, i) => {
    const k = actCard(a);
    add(`act:${i}`, k.source, `Needs you now: ${k.title}${k.sub ? ` (${k.sub})` : ''}.`, a.href);
  });
  if (c.mode === 'running' && !c.acts.length) add('act:none', 'Your dashboard', 'Nothing needs you right now.');
  for (const p of c.parts) {
    const until = p.openUntil ? ` It is open for you until ${day(p.openUntil)}.` : '';
    const dates = p.window === 'before' && p.opensOn ? ` It opens on ${day(p.opensOn)}.`
      : p.window === 'open' && p.closesOn && !until ? ` It closes on ${day(p.closesOn)}.`
      : p.window === 'closed' && p.closesOn && !until ? ` It closed on ${day(p.closesOn)}: it can be read, not changed.` : '';
    add(`part:${p.key}`, "The cycle's steps", `${PART[p.key]}: ${p.state === 'waiting' && p.count ? `${p.count} waiting` : STATE[p.state]}.${dates}${until}`);
  }
  if (c.team) add('team', 'Your team', c.team.waiting ? `${people(c.team.waiting)} on your team ${c.team.waiting === 1 ? 'is' : 'are'} waiting on you.` : 'No one on your team is waiting on you.', c.team.href);
  for (const k of Object.keys(LEAD) as AskLead[]) if (c.leads[k]) add(`lead:${k}`, "Your leaders' part", `Your ${LEAD[k]} is on your dashboard.`, c.leads[k]!);
  if (c.standHref) add('stand', 'Your dashboard', 'Where you stand shows your own results this cycle. I do not read out what it says.', c.standHref);
  if (c.resultsHref) add('results', 'Your record', "Your last cycle's results card is on your dashboard. I do not read out what it says.", c.resultsHref);
  if (c.planHref) add('plan', 'Your dashboard', 'Your Career Plan is on your dashboard.', c.planHref);
  if (c.reportHref) add('report', 'Your record', 'Your 360 report is ready to open. It never names who wrote what.', c.reportHref);
  if (c.recordHref) add('record', 'Your record', 'Your full record holds your past cycles.', c.recordHref);
  if (c.led?.open) add('led', 'Your record', 'What you led is on your dashboard.', c.led.href);
  add('closed-part', 'OneHR guide', "After a part's last day it can be read, not changed. If you missed it, ask Group People; I can't promise it will open again.");
  add('help', 'Get Help', 'Get Help has quick answers for each page.', HELP);
  return out.filter((f) => !factsLeak([f.text]).length);
}

/** `_ask_where_results`: where results are, in words. Their own, or for a team question the leader's own way in. */
export function yearendWhereResults(c: YearendAskContext, team = false): { where: string; cards: AskCard[] } {
  if (team) {
    if (c.led?.open) return { where: 'What you led, on your dashboard', cards: [ledCard(c.led.href)] };
    if (c.team) return { where: 'your Team review', cards: [teamCard(c.team.href)] };
    const lead = (['department', 'calibration', 'talentBox'] as const).find((k) => c.leads[k]);
    if (lead) return { where: `your ${LEAD[lead]}`, cards: [leadCard(lead, c.leads[lead]!)] };
    return { where: 'your leader view, once results are released to you', cards: [] };
  }
  const record = c.recordHref ? [recordCard(c.recordHref)] : [];
  if (c.mode === 'running' && c.standHref) return { where: 'Where you stand, on your dashboard', cards: [card('Open Where you stand', 'Your dashboard', c.standHref, 'Where you stand')] };
  if (c.resultsHref) return { where: "your last cycle's results card, on your dashboard", cards: record };
  return { where: 'your history, on your dashboard', cards: record };
}
const teamCard = (href: string) => card('Take me to my Team review', 'Your team', href, 'Team review');
const leadCard = (k: AskLead, href: string) => card(`Take me to my ${LEAD[k]}`, "Your leaders' part", href, LEAD[k]);
const ledCard = (href: string) => card('Open What you led', 'Your record', href, 'What you led');
const recordCard = (href: string) => card('Open my full record', 'Your record', href, 'My full record');

const TALENT_BOX = pyRe(String.raw`\btalent box\b|\boff (the )?curve\b|\bsuggest with ai\b`, { i: true });
const IDP_702010 = pyRe(String.raw`70[- ]?20[- ]?10`);

/** `_ask_intent`: the questions with one right answer. Null: nothing fixed fits, or the page it is about is not here yet. */
export function yearendAskIntent(msg: string, c: YearendAskContext): YearendAskHit | null {
  const key = intentKey(msg);
  if (!key || !goGateOpen(key, msg)) return null;
  const hit = (say: string, cards: AskCard[] = []): YearendAskHit => ({ key, say, cards });
  const helpCards = (title: string) => [card(title, 'Get Help', HELP, title)];
  switch (key) {
    case 'own':
      return c.mode === 'running' && c.standHref
        ? hit('Your own results this cycle are in Where you stand, on your dashboard. Details opens the rest.', [card('Open Where you stand', 'Your dashboard', c.standHref, 'Where you stand')]) : null;
    case 'help':
      return hit(`Sorry about that. Get Help has quick answers for each page${c.helpReport ? ', and Report a problem sends it to Group People with a reference. Their reply comes back to you there' : ''}.`,
        helpCards(c.helpReport ? 'Report a problem' : 'Get Help'));
    case 'missed':
      return hit("Once a part has closed you can still read it, but it can't be changed here. If something stopped you finishing in time, ask Group People: only they can open it again for you, and I can't promise it.",
        c.helpReport ? helpCards('Ask Group People') : []);
    case 'textsize':
      return hit('Account menu, at the top right, then Text size. It changes at once and is kept in this browser.');
    case 'theme':
      return hit('The sun or moon button at the top right switches between light and dark. It changes at once.');
    case 'pending': {
      const n = c.acts.length;
      return hit(n === 0 ? 'Nothing needs you right now.' : n === 1 ? 'One thing needs you.' : n <= 3 ? `${n} things need you. Start with the first.` : `${n} things need you. Here are the first three.`,
        c.acts.slice(0, 3).map(actCard));
    }
    case 'approve': {
      const href = c.doors['pm.approve'];
      return href ? hit("Your team's KPIs open on the KPI approval page.", [card('Review their KPIs', 'Your team', href, 'Approve their KPIs')])
        : hit('No KPIs are waiting on your approval in this cycle.');
    }
    case 'setting': {
      const href = c.doors['pm.setting'];
      return href ? hit('Your KPI setting is on your dashboard.', [card('Open my KPI setting', 'Your KPI setting', href, 'KPI setting')])
        : hit("KPI setting isn't open in this cycle: it runs in the Early Year cycle, after the Year-End closes.");
    }
    case 'report':
      return c.reportHref ? hit("It's ready to open from here.", [card('Open my 360 report', 'Your record', c.reportHref, 'My 360 report')])
        : hit('You have no 360 report yet. It shows on your dashboard once Group People releases one.');
    case 'kpis27': // outside the one-way Early Year, "my KPIs" is this cycle's targets
    case 'targets':
    case 'comps': {
      const what = key === 'comps' ? 'competencies' : 'KPI targets';
      const href = c.doors[key === 'comps' ? 'competency.my' : 'pm.my'];
      return href ? hit(`Your ${what} for this cycle open from here.`, [card(`Open my ${what}`, 'Your dashboard', href, `Your ${what}`)])
        : hit(`You have no ${what} for the cycle on your dashboard yet.`);
    }
    case 'plan':
      if (IDP_702010.test(msg)) return null;
      return c.planHref ? hit('Your Career Plan is on your dashboard.', [card('Open my Career Plan', 'Your dashboard', c.planHref, 'My Career Plan')])
        : hit("Your Career Plan isn't open on your dashboard right now.");
    case 'records':
      return c.recordHref ? hit('Your full record opens on its own page; your history is on your dashboard too.', [recordCard(c.recordHref)])
        : hit('You have no past cycle on record yet. Your history fills in once one closes.');
    case 'team':
      return c.team ? hit('Your Team review is on your dashboard, under Your team.', [teamCard(c.team.href)]) : hit('You have no Team review open in this cycle.');
    case 'dept':
    case 'calib': {
      const k: AskLead = key === 'dept' ? 'department' : TALENT_BOX.test(msg) ? 'talentBox' : 'calibration';
      const href = c.leads[k];
      return href ? hit(`Your ${LEAD[k]} opens from here.`, [leadCard(k, href)]) : null;
    }
    case 'led':
      return c.led?.open ? hit('What you led is on your dashboard.', [ledCard(c.led.href)])
        : hit(c.led ? "Your people's results come once Group People releases them to you." : "There's nothing you led to show yet: it appears once a cycle you led closes.");
    default:
      return null; // its page is not in this app yet: listed in the notes, never guessed at
  }
}
/** The intents answered here; the rest wait for their page. */
export const YEAREND_ASK_KEYS = ['own', 'help', 'missed', 'textsize', 'theme', 'pending', 'approve', 'setting', 'report', 'kpis27', 'targets', 'comps', 'plan', 'records', 'team', 'dept', 'calib', 'led'] as const;

/** `_ask_suggestions`: up to four, only what is theirs. */
export function yearendAskSuggestions(c: YearendAskContext): string[] {
  const out: string[] = [];
  if (c.doors['pm.my']) out.push('Show my KPI targets');
  if (c.doors['competency.my']) out.push('Show my competencies');
  if (c.acts.length) out.push("What's pending for me?");
  if (c.doors['pm.approve']) out.push("Take me to my team's KPIs");
  if (c.team) out.push('Take me to my Team review');
  if (c.led?.open) out.push('Open What you led');
  if (c.reportHref) out.push('Open my 360 report');
  if (c.planHref) out.push("Where's my Career Plan?");
  if (c.recordHref) out.push('Open my full record');
  out.push('How does the review work?');
  return out.slice(0, 4);
}

const resultSay = (where: string) => `I don't read results out here. They're in ${where}.`;
/** What a model wrote goes through this before anyone sees it: null when it is fine, else the fixed answer. */
export function yearendAskLeak(text: string, c: YearendAskContext): YearendAskOut | null {
  if (!leakHit(text)) return null;
  const w = yearendWhereResults(c);
  return { mode: 'blocked', blocked: 'result', say: resultSay(w.where), cards: w.cards, quickReplies: ["What's pending for me?"] };
}

const RESULT_NOUN = String.raw`(?:ratings?|results?|scores?|bands?|grades?|marks?|potential|talent status|panels?|360|feedback|performance)`;
const NAME = String.raw`[\p{L}][\p{L}\p{M}\p{N}.-]*`;
/** Words that stand where a name would, and are not one. */
const NOT_A_NAME = new Set(('i me my mine we us our ours you your yours it its this that these those the a an any all each every other last next past previous '
  + 'current final overall old new first year month week cycle q1 q2 q3 q4 h1 h2 quarter half part phase stage step line today what who where when how which here there let one onehr ai hr group people team company '
  + 'department unit bu bg kpi kpis competency competencies career plan development review reviews self assessment calibration moderation talent box '
  + 'performance potential rating ratings result results score scores band bands grade grades panel feedback report reports record records history dashboard '
  + 'page and or of in on at to is are was were be not no do does did have has going done open released ready out').split(' '));
const COLLEAGUE = [
  String.raw`(?<!\p{L})(${NAME})(?:\s+\p{N}+)?(?:['\u2019]s|(?<=s)['\u2019])\s+(?:[\p{L}\p{N}-]+\s+){0,3}${RESULT_NOUN}(?!\p{L})`,
  String.raw`(?<!\p{L})${RESULT_NOUN}\s+(?:(?:is|was|were|are|did|does|has)\s+)?(?:of|for|about|did|does|has)\s+(${NAME})`,
  String.raw`(?<!\p{L})how\s+(?:did|has|is|was)\s+(${NAME})(?:\s+${NAME}){0,3}\s+(?:do|done|doing|score|scored|perform|performed|performing|fare|rated|graded|calibrated)(?!\p{L})`,
  String.raw`(?<!\p{L})(?:what|which)(?:\s+${NAME})?\s+did\s+(${NAME})(?:\s+${NAME}){0,3}\s+(?:get|score|receive)(?!\p{L})`,
  String.raw`(?<!\p{L})(?:show|tell|give|read)\s+me\s+(${NAME})(?:\s+${NAME}){0,2}\s+${RESULT_NOUN}(?!\p{L})`,
  String.raw`(?<!\p{L})(?:who\s+(?:rated|scored|assessed|reviewed)|(?:is|was)(?=.*\bon\b.*\bpanel\b))\s+(${NAME})`,
].map((src) => new RegExp(src, 'giu'));
const COLLEAGUE_WORD = new RegExp(String.raw`(?<!\p{L})(?:his|her|their|(?:someone|somebody)(?: else)?['\u2019]s|(?:colleague|peer|manager|boss)s?['\u2019]s?)\s+(?:[\p{L}\p{N}-]+\s+){0,3}${RESULT_NOUN}(?!\p{L})`, 'iu');
/**
 * Someone else's rating, result or panel. It reads the words only and never looks the name up, so the answer is the same
 * whether or not there is such a person. OneHR leaves this to the model; here nothing is sent to one.
 */
export function colleagueAsk(msg: string): boolean {
  const text = msg.normalize('NFKC');
  return COLLEAGUE_WORD.test(text) || COLLEAGUE.some((re) => [...text.matchAll(re)].some((m) => !NOT_A_NAME.has(m[1]!.toLowerCase())));
}
export const ASK_COLLEAGUE_SAY = "That isn't something I can tell you. I only help with your own review and where things are.";

/** The `/ask` pipeline up to the model, in OneHR's order: raters, scoring, results, the screen, then the intents. */
export function yearendAskTurn(i: { msg: string; recent: number; context: YearendAskContext }): YearendAskOut {
  const msg = (i.msg || '').trim().slice(0, 600);
  const blocked = (b: NonNullable<YearendAskOut['blocked']>, say: string, quickReplies: string[] = [], cards: AskCard[] = []): YearendAskOut => ({ mode: 'blocked', blocked: b, say, quickReplies, cards });
  if (!msg) return { mode: 'empty', say: "Ask me where something is, or what's waiting on you.", cards: [], quickReplies: [] };
  if (i.recent >= ASK_PER_MINUTE) return { mode: 'slowed', say: "That's a few questions at once. Give it a moment, then ask again.", cards: [], quickReplies: [] };
  if (raterAsk(msg)) return blocked('rater', ASK_RATER_SAY, i.context.reportHref ? ['Open my 360 report'] : []);
  if (scoringAsk(msg)) return blocked('scoring', ASK_SCORING_SAY, ["What's pending for me?"]);
  if (wantsResult(msg)) {
    const w = yearendWhereResults(i.context, teamAsk(msg));
    return blocked('result', resultSay(w.where), ["What's pending for me?"], w.cards);
  }
  if (colleagueAsk(msg)) return blocked('colleague', ASK_COLLEAGUE_SAY, ["What's pending for me?"]);
  const kind = screenMessage(msg);
  if (kind) return blocked(kind, ASK_DECLINE[kind]);
  const hit = yearendAskIntent(msg, i.context);
  if (hit) return { mode: 'direct', say: hit.say, cards: hit.cards, quickReplies: [] };
  return { mode: 'open', say: '', cards: [], quickReplies: [] };
}
