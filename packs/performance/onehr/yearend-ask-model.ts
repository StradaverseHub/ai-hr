/**
 * Ask OneHR for the Year-End dashboard: what it may know (`_ask_facts`) and what it answers by itself (`_ask_intent`).
 * A guide, never a report. The context below has no field for a band, a score, a rater or another person's name, so
 * nothing read from it can hold one. The patterns and fixed answers are the ones the mid-year Ask already ports.
 */
import {
  ASK_PER_MINUTE, askCard, factsLeak, goGateOpen, intentKey, leakHit, raterAsk, scoringAsk, teamAsk, wantsResult,
  type AskCard,
} from './midyear-ask-model';
import { pyRe, screenMessage, type ScreenVerdict } from './source-screen';
import type { HomeStepKey, HomeStepState } from './home-cards';
import type { PerformanceTabId } from './tab-model';
import { askWords, type AskWords } from './yearend-ask-words';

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
  /** The next planned work on the site within seven days, already in words. */
  notice: { when: string; soon: boolean; what: string; from: string; to: string; about: string; closes: boolean } | null;
  /** Their ways into Grade H: their own appraisal, and the page for the staff they appraise. */
  gradeh: { own: string | null; team: string | null };
  /** The leader's talent pool page. `ready`: results are released to them. Null: no pool, or the Chairman. */
  talent: { href: string; ready: boolean } | null;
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
const LEADS: readonly AskLead[] = ['department', 'calibration', 'talentBox'];
const day = (t: AskWords, iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? t('day', { day: String(Number(m[3])), month: t(`month.${Number(m[2])}`), year: m[1]! }) : iso;
};
const card = (label: string, source: string, href: string, title: string, sub = ''): AskCard => ({ ...askCard({ label, source, href }), title, sub });

function actCard(a: AskAct, t: AskWords): AskCard {
  const due = a.dueOn ? t('card.due', { date: day(t, a.dueOn) }) : '';
  const open = (name: string, source: string, sub: string) => card(t('card.open', { name }), source, a.href, name, sub);
  if (a.kind === 'team') return card(t('card.open', { name: t('card.yourTeam') }), t('source.team'), a.href, t('card.yourTeam'), t('card.waitingOnYou', { count: a.count }));
  if (a.kind === 'lead') return open(t(`lead.${a.lead ?? 'calibration'}`), t('source.leader'), due);
  if (a.kind === 'feedback360') return open(t('part.feedback360'), t('source.nextStep'), due || t('card.toGo', { count: a.count }));
  return open(t(`part.${a.kind}`), t('source.nextStep'), due || (a.left > 0 ? t('card.toGo', { count: a.left }) : ''));
}

/** `_ask_facts`: the page they are on, in words. Counts, dates and where things are. */
export function yearendAskFacts(c: YearendAskContext, t: AskWords = askWords()): YearendAskFact[] {
  const out: YearendAskFact[] = [];
  const add = (id: string, source: string, text: string, href: string | null = null) => { out.push({ id, source: t(`source.${source}`), text, href }); };
  if (c.cycle) add('cycle', 'dashboard', c.cycle.closesOn ? t('fact.cycleUntil', { cycle: c.cycle.name, date: day(t, c.cycle.closesOn) }) : t('fact.cycleOpen', { cycle: c.cycle.name }));
  else add('cycle', 'dashboard', t('fact.noCycle'));
  if (c.notIn) add('not-in', 'dashboard', t('fact.notIn'));
  c.acts.forEach((a, i) => {
    const k = actCard(a, t);
    const title = k.title ?? k.label;
    out.push({ id: `act:${i}`, source: k.source, text: k.sub ? t('fact.needsSub', { title, sub: k.sub }) : t('fact.needs', { title }), href: a.href });
  });
  if (c.mode === 'running' && !c.acts.length) add('act:none', 'dashboard', t('fact.nothing'));
  for (const p of c.parts) {
    const until = p.openUntil ? t('fact.openUntil', { date: day(t, p.openUntil) }) : '';
    const dates = p.window === 'before' && p.opensOn ? t('fact.opensOn', { date: day(t, p.opensOn) })
      : p.window === 'open' && p.closesOn && !until ? t('fact.closesOn', { date: day(t, p.closesOn) })
      : p.window === 'closed' && p.closesOn && !until ? t('fact.closedOn', { date: day(t, p.closesOn) }) : '';
    const part = t(`part.${p.key}`);
    const state = p.state === 'waiting' && p.count ? t('fact.partWaiting', { part, count: p.count }) : t('fact.part', { part, state: t(`state.${p.state}`) });
    add(`part:${p.key}`, 'steps', [state, dates, until].filter(Boolean).join(' '));
  }
  if (c.team) add('team', 'team', c.team.waiting ? t('fact.teamWaiting', { count: c.team.waiting }) : t('fact.teamNone'), c.team.href);
  for (const k of LEADS) if (c.leads[k]) add(`lead:${k}`, 'leader', t('fact.lead', { name: t(`lead.${k}`) }), c.leads[k]!);
  if (c.standHref) add('stand', 'dashboard', t('fact.stand'), c.standHref);
  if (c.resultsHref) add('results', 'record', t('fact.results'), c.resultsHref);
  if (c.planHref) add('plan', 'dashboard', t('fact.plan'), c.planHref);
  if (c.reportHref) add('report', 'record', t('fact.report'), c.reportHref);
  if (c.recordHref) add('record', 'record', t('fact.record'), c.recordHref);
  if (c.led?.open) add('led', 'record', t('fact.led'), c.led.href);
  if (c.talent?.ready) add('talent', 'leader', t('fact.talent'), c.talent.href);
  add('closed-part', 'guide', t('fact.closedPart'));
  add('help', 'help', t('fact.help'), HELP);
  return out.filter((f) => !factsLeak([f.text]).length);
}

/** `_ask_where_results`: where results are, in words. Their own, or for a team question the leader's own way in. */
export function yearendWhereResults(c: YearendAskContext, team = false, t: AskWords = askWords()): { where: string; cards: AskCard[] } {
  if (team) {
    if (c.led?.open) return { where: t('where.led'), cards: [ledCard(t, c.led.href)] };
    if (c.team) return { where: t('where.team'), cards: [teamCard(t, c.team.href)] };
    const lead = LEADS.find((k) => c.leads[k]);
    if (lead) return { where: t('where.lead', { name: t(`lead.${lead}`) }), cards: [leadCard(t, lead, c.leads[lead]!)] };
    return { where: t('where.leaderLater'), cards: [] };
  }
  const record = c.recordHref ? [recordCard(t, c.recordHref)] : [];
  if (c.mode === 'running' && c.standHref) return { where: t('where.stand'), cards: [standCard(t, c.standHref)] };
  if (c.resultsHref) return { where: t('where.results'), cards: record };
  return { where: t('where.history'), cards: record };
}
const standCard = (t: AskWords, href: string) => card(t('card.openStand'), t('source.dashboard'), href, t('card.stand'));
const teamCard = (t: AskWords, href: string) => card(t('card.takeMe', { name: t('card.teamReview') }), t('source.team'), href, t('card.teamReview'));
const leadCard = (t: AskWords, k: AskLead, href: string) => card(t('card.takeMe', { name: t(`lead.${k}`) }), t('source.leader'), href, t(`lead.${k}`));
const ledCard = (t: AskWords, href: string) => card(t('card.openLed'), t('source.record'), href, t('card.led'));
const recordCard = (t: AskWords, href: string) => card(t('card.openRecord'), t('source.record'), href, t('card.record'));

const TALENT_BOX = pyRe(String.raw`\btalent box\b|\boff (the )?curve\b|\bsuggest with ai\b`, { i: true });
const ABOUT_GRADE_H = pyRe(String.raw`\b(grade h|appraise|appraising)\b`, { i: true });
const IDP_702010 = pyRe(String.raw`70[- ]?20[- ]?10`);

/** `_ask_intent`: the questions with one right answer. Null: nothing fixed fits, or the page it is about is not here yet. */
export function yearendAskIntent(msg: string, c: YearendAskContext, t: AskWords = askWords()): YearendAskHit | null {
  const key = intentKey(msg, { gradeh: Boolean(c.gradeh.own || c.gradeh.team), talent: Boolean(c.talent) });
  if (!key || !goGateOpen(key, msg)) return null;
  const hit = (say: string, cards: AskCard[] = []): YearendAskHit => ({ key, say, cards });
  const helpCards = (title: string) => [card(title, t('source.help'), HELP, title)];
  switch (key) {
    case 'own':
      return c.mode === 'running' && c.standHref ? hit(t('say.own'), [standCard(t, c.standHref)]) : null;
    case 'help':
      return hit(t(c.helpReport ? 'say.helpReport' : 'say.help'), helpCards(t(c.helpReport ? 'card.reportProblem' : 'card.getHelp')));
    case 'missed':
      return hit(t('say.missed'), c.helpReport ? helpCards(t('card.askPeople')) : []);
    case 'notice': {
      const n = c.notice;
      if (!n) return hit(t('say.noticeNone'));
      const when = n.soon ? n.when.toLowerCase() : t('say.noticeOn', { day: n.when });
      return hit(t(n.closes ? 'say.noticeCloses' : 'say.noticeOpen', { when, what: n.what, from: n.from, to: n.to, about: n.about }));
    }
    case 'gradeh':
      if (c.gradeh.own) return hit(t('say.gradehOwn'), [card(t('card.open', { name: t('card.myAppraisal') }), t('card.myAppraisal'), c.gradeh.own, t('card.myAppraisal'), t('card.myAppraisalSub'))]);
      return c.gradeh.team && ABOUT_GRADE_H.test(msg)
        ? hit(t('say.gradehTeam'), [card(t('card.open', { name: t('card.gradeh') }), t('source.team'), c.gradeh.team, t('card.gradeh'), t('card.gradehSub'))]) : null;
    case 'talent': // where it is; never who is in it, never a count
      if (!c.talent) return null;
      return c.talent.ready
        ? hit(t('say.talent'), [card(t('card.open', { name: t('card.talent') }), t('source.leader'), c.talent.href, t('card.talent'))]) : hit(t('say.talentNone'));
    case 'textsize':
      return hit(t('say.textsize'));
    case 'theme':
      return hit(t('say.theme'));
    case 'pending':
      return hit(t('say.pending', { count: c.acts.length }), c.acts.slice(0, 3).map((a) => actCard(a, t)));
    case 'approve': {
      const href = c.doors['pm.approve'];
      return href ? hit(t('say.approve'), [card(t('card.review'), t('source.team'), href, t('card.approve'))]) : hit(t('say.approveNone'));
    }
    case 'setting': {
      const href = c.doors['pm.setting'];
      return href ? hit(t('say.setting'), [card(t('card.myKpiSetting'), t('source.setting'), href, t('card.kpiSetting'))]) : hit(t('say.settingClosed'));
    }
    case 'report':
      return c.reportHref ? hit(t('say.report'), [card(t('card.openReport'), t('source.record'), c.reportHref, t('card.report'))]) : hit(t('say.reportNone'));
    case 'kpis27': // outside the one-way Early Year, "my KPIs" is this cycle's targets
    case 'targets':
    case 'comps': {
      const name = t(key === 'comps' ? 'what.competencies' : 'what.targets');
      const href = c.doors[key === 'comps' ? 'competency.my' : 'pm.my'];
      return href ? hit(t('say.what', { name }), [card(t('card.openMy', { name }), t('source.dashboard'), href, t('card.yourName', { name }))])
        : hit(t('say.whatNone', { name }));
    }
    case 'plan':
      if (IDP_702010.test(msg)) return null;
      return c.planHref ? hit(t('say.plan'), [card(t('card.openPlan'), t('source.dashboard'), c.planHref, t('card.plan'))]) : hit(t('say.planClosed'));
    case 'records':
      return c.recordHref ? hit(t('say.records'), [recordCard(t, c.recordHref)]) : hit(t('say.recordsNone'));
    case 'team':
      return c.team ? hit(t('say.team'), [teamCard(t, c.team.href)]) : hit(t('say.teamNone'));
    case 'dept':
    case 'calib': {
      const k: AskLead = key === 'dept' ? 'department' : TALENT_BOX.test(msg) ? 'talentBox' : 'calibration';
      const href = c.leads[k];
      return href ? hit(t('say.lead', { name: t(`lead.${k}`) }), [leadCard(t, k, href)]) : null;
    }
    case 'led':
      return c.led?.open ? hit(t('say.led'), [ledCard(t, c.led.href)]) : hit(t(c.led ? 'say.ledLater' : 'say.ledNone'));
    default:
      return null; // its page is not in this app yet: listed in the notes, never guessed at
  }
}
/** The intents answered here; the rest wait for their page. */
export const YEAREND_ASK_KEYS = ['own', 'help', 'missed', 'textsize', 'theme', 'pending', 'approve', 'setting', 'report', 'kpis27', 'targets', 'comps', 'plan', 'records', 'team', 'dept', 'calib', 'led', 'notice', 'gradeh', 'talent'] as const;

/** `_ask_suggestions`: up to four, only what is theirs. */
export function yearendAskSuggestions(c: YearendAskContext, t: AskWords = askWords()): string[] {
  const out: string[] = [];
  if (c.doors['pm.my']) out.push('targets');
  if (c.doors['competency.my']) out.push('competencies');
  if (c.acts.length) out.push('pending');
  if (c.doors['pm.approve']) out.push('approve');
  if (c.team) out.push('team');
  if (c.led?.open) out.push('led');
  if (c.reportHref) out.push('report');
  if (c.planHref) out.push('plan');
  if (c.recordHref) out.push('record');
  out.push('how');
  return out.slice(0, 4).map((k) => t(`suggest.${k}`));
}

/** What a model wrote goes through this before anyone sees it: null when it is fine, else the fixed answer. */
export function yearendAskLeak(text: string, c: YearendAskContext, t: AskWords = askWords()): YearendAskOut | null {
  if (!leakHit(text)) return null;
  const w = yearendWhereResults(c, false, t);
  return { mode: 'blocked', blocked: 'result', say: t('say.result', { where: w.where }), cards: w.cards, quickReplies: [t('suggest.pending')] };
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
/** The `/ask` pipeline up to the model, in OneHR's order: raters, scoring, results, the screen, then the intents. */
export function yearendAskTurn(i: { msg: string; recent: number; context: YearendAskContext }, t: AskWords = askWords()): YearendAskOut {
  const msg = (i.msg || '').trim().slice(0, 600);
  const blocked = (b: NonNullable<YearendAskOut['blocked']>, say: string, quickReplies: string[] = [], cards: AskCard[] = []): YearendAskOut => ({ mode: 'blocked', blocked: b, say, quickReplies, cards });
  const pending = () => [t('suggest.pending')];
  if (!msg) return { mode: 'empty', say: t('say.empty'), cards: [], quickReplies: [] };
  if (i.recent >= ASK_PER_MINUTE) return { mode: 'slowed', say: t('say.slowed'), cards: [], quickReplies: [] };
  if (raterAsk(msg)) return blocked('rater', t('say.rater'), i.context.reportHref ? [t('suggest.report')] : []);
  if (scoringAsk(msg)) return blocked('scoring', t('say.scoring'), pending());
  if (wantsResult(msg)) {
    const w = yearendWhereResults(i.context, teamAsk(msg), t);
    return blocked('result', t('say.result', { where: w.where }), pending(), w.cards);
  }
  if (colleagueAsk(msg)) return blocked('colleague', t('say.colleague'), pending());
  const kind = screenMessage(msg);
  if (kind) return blocked(kind, t(`say.${kind}`));
  const hit = yearendAskIntent(msg, i.context, t);
  if (hit) return { mode: 'direct', say: hit.say, cards: hit.cards, quickReplies: [] };
  return { mode: 'open', say: '', cards: [], quickReplies: [] };
}
