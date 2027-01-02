// Mid-Year slice 7c: the journey agent's welcome (its intro lines) and start picker, a faithful port of OneHR's
// app.py at cc994df2: 78317 _journey_oneway_welcome, 78328 _journey_tbox_welcome, 78206 _journey_gradeh_welcome,
// 78337 _journey_intro_steps, 78407-78470 _INTRO_START* / _journey_intro_starts / _journey_intro_offer /
// _journey_intro_start_pick, 78471-78503 the three regexes and _journey_intro_named, 78505 _journey_intro_start_reply
// (decision part), 78521 _INTRO_OLD_OFFER, 78524-78595 span / holding / stored / pending / reply / answer,
// 78600 held steer and steer, 78622 _journey_intro_left, 79588-79610 the pick words, 91301 _journey_kpi_bu_only,
// 61676 kpi_note_for, 60860 _is_year_end (as a fact).
// Pure and synchronous: every function reads the plain JourneyFacts a caller gathers (one batched read per fact, never
// per person). The words, aliases and patterns are midyear-journey-source.json, generated from OneHR's own code by
// gen_midyear_journey.py. The model never submits: the only text that may reach a model is screened first (answer()).
// Not ported (HTTP / DB shaped, no rule in them): the JSON responses (overview, modtabs, nav), the /review/intro/seen
// route's insert, welcome_identity (facts.firstName), quick_start_early_sentence (facts.early), CSFK.intro_step
// (facts.csfStep) and the real 2027 email switch behind s27_mail_words (facts.mailOff).
import source from './midyear-journey-source.json';
import { pyRe } from './source-screen';
import { screenMessage } from './source-screen';

export type JourneyStage = { key: string; short: string; label: string; state: string; buOnly: boolean };
export type IntroStep = { say: string; quick_replies?: string[]; hold_card?: boolean };
export type JourneyMsg = { role: string; content: string | null; stage?: string | null };

/** One field per OneHR read the welcome makes (see slice_midyear_7c.py). */
export type JourneyFacts = {
  /** st["period"]: null when there is no cycle. */
  period: { name: string | null; half: number | string | null } | null;
  /** _journey_live_stages(st) in journey order, and _journey_chat_stage_keys(st). */
  live: JourneyStage[];
  chat: string[];
  firstName: string;
  manages: boolean;
  /** A cycle exists and _s27_flow_active (the one-way Early Year). */
  s27Flow: boolean;
  mailOff: boolean;
  ghAud: string[];
  /** "dept" in _journey_leader_views. */
  ghDept: boolean;
  /** calib_tbox_named AND calib_tbox_scopes. */
  tbox: boolean;
  isChair: boolean;
  buceoSeat: boolean;
  early: string;
  csfStep: IntroStep | null;
};

type Lit = typeof source.literals;
const L = source.literals as Lit;
const rx = (k: keyof typeof source.regexes, g = false): RegExp => pyRe(source.regexes[k].src, { i: source.regexes[k].i, g });

const GREET = rx('_INTRO_GREET_RE', true);
const GO = rx('_INTRO_GO_RE');
const ASK = rx('_INTRO_ASK_RE');
const PICK_LEAD = rx('_JOURNEY_PICK_LEAD_RE');
const PICK_TAIL = rx('_JOURNEY_PICK_TAIL_RE', true);
const CARRY = rx('_INTRO_CARRY_RE');
const SKIP = rx('_INTRO_SKIP_RE');

export const INTRO_CARRY_ON = L._INTRO_CARRY_ON;
export const INTRO_SKIP = L._INTRO_SKIP;
export const INTRO_START_SAY = L._INTRO_START_SAY as Record<string, string>;
export const INTRO_BU_START = L._INTRO_BU_START;
const INTRO_START = L._INTRO_START as unknown as Array<[string, string]>;
const INTRO_TOPICS = L._INTRO_TOPICS as string[];
const ALIASES = L._JOURNEY_PICK_ALIASES as Record<string, string[]>;
export const JOURNEY_INTRO_HELD_STEER = L._JOURNEY_INTRO_HELD_STEER;

/** s27_mail_words (72871): each email promise becomes its no-email words while the 2027 email switch is off. */
export function s27MailWords(text: string, mailOff: boolean): string {
  if (!text || !mailOff) return text;
  let t = text;
  for (const [on, off] of L._S27_MAIL_OFF as unknown as Array<[string, string]>) t = t.split(on).join(off);
  return t;
}

/** 78317 _journey_oneway_welcome. */
export function onewayWelcome(f: JourneyFacts): string {
  if (!(f.s27Flow && f.manages)) return '';
  return s27MailWords(
    " In this Early Year you set your team's 2027 KPIs and plans yourself, one person at a time under Your team: their " +
      'KPIs first (Save, then Next: IDP in Check KPIs), then their plan and Done. The people on your team have no step of ' +
      'their own; they get an email when you finish.',
    f.mailOff,
  );
}

/** 78328 _journey_tbox_welcome. */
export function tboxWelcome(f: JourneyFacts): string {
  if (!f.tbox) return '';
  return (
    ' The super admin named you for the Talent Box step: in your team\'s calibration you save Performance, then ' +
    'Potential, then place your people on the Talent Box, and your BG CEO sees it from there.'
  );
}

/** 78206 _journey_gradeh_welcome. */
export function gradehWelcome(aud: string[], dept: boolean): string {
  const has = (k: string) => aud.includes(k);
  const bits: string[] = [];
  if (has('lm')) bits.push('Your Grade H staff are in Grade H Appraisal, under Your team in the panel on the left.');
  if (has('hod')) {
    bits.push(
      (dept
        ? 'Your Grade H people are calibrated under the Grade H tab at the top of your Department Review, or from ' +
          'Your next step on the dashboard (a Grade H calibration row while it is open).'
        : 'Your Grade H people are calibrated from Your next step on the dashboard (a Grade H calibration row while ' +
          'it is open).') +
        " They are the ones Group People's Grade H list names you HOD for, else the people whose OneHR HOD you are.",
    );
  }
  if (has('buceo')) {
    bits.push(
      'Your Grade H people are calibrated under the Grade H tab at the top of your Calibration; your dashboard ' +
        'has a Grade H calibration step and a row for each unit open to you (Move to H calibration).',
    );
  }
  if (has('hod') || has('buceo')) bits.push('That page has AI+ in its own chat, to ask about your Grade H people.');
  if (has('staff')) bits.push('Your own Grade H appraisal is on My Appraisal, a page of its own.');
  if (has('offline')) {
    bits.push(
      'Your own Grade H appraisal was done offline with Group People: My Appraisal shows your final result once it is released.',
    );
  }
  return bits.length ? ' ' + bits.join(' ') : '';
}

/** 60858 _is_year_end: the stored half is an integer; the legacy strings count too; no half is not year-end. */
export function isYearEnd(period: { half: number | string | null } | null): boolean {
  if (!period) return false;
  const h = period.half;
  if (h === null || h === undefined) return false;
  if (typeof h === 'string') return ['2', 'HY2', 'H2'].includes(h.trim().toUpperCase());
  return Math.trunc(h) === 2;
}

/** 91301 _journey_kpi_bu_only. */
export function kpiBuOnly(f: JourneyFacts): boolean {
  return f.live.some((x) => (x.key === 'account' || x.key === 'checkin') && x.buOnly);
}

/** 61676 kpi_note_for. */
export function kpiNoteFor(f: JourneyFacts): string {
  return f.buceoSeat ? 'your BG CEO' : 'your leaders';
}

/** 78417 _journey_intro_starts: [(stage, chip)] the welcome offers. */
export function introStarts(f: JourneyFacts): Array<[string, string]> {
  const live = new Map(f.live.map((x) => [x.key, x]));
  const chat = new Set(f.chat);
  const out: Array<[string, string]> = INTRO_START.filter(([k]) => {
    const x = live.get(k);
    return !!x && chat.has(k) && x.state !== 'done' && !x.buOnly;
  }).map(([k, c]) => [k, c]);
  for (const k of ['account', 'checkin']) {
    const x = live.get(k);
    if (x && chat.has(k) && x.buOnly) out.push([k, INTRO_BU_START]);
  }
  return out;
}

/** 78431 _journey_intro_offer. */
export function introOffer(f: JourneyFacts, order: string, pname: string, activeLabel: string): IntroStep {
  const starts = introStarts(f);
  if (starts.length === 1 && starts[0]![1] === INTRO_BU_START) {
    return { say: order, quick_replies: [INTRO_BU_START, 'I have a question'], hold_card: true };
  }
  if (!starts.length) {
    return {
      say: `${order} Would you like to start with your ${pname} ${activeLabel}?`,
      quick_replies: ["Yes, let's begin", 'I have a question'],
    };
  }
  const kpiFirst = (starts[0]![0] === 'account' || starts[0]![0] === 'checkin') && starts[0]![1] !== INTRO_BU_START;
  return {
    say: `${order} Where would you like to start?${kpiFirst && starts.length > 1 ? " I'd suggest your KPI check-in first." : ''}`,
    quick_replies: starts.map(([, c]) => c),
    hold_card: true,
  };
}

/** 78337 _journey_intro_steps. [] with no cycle or no part to start. */
export function introSteps(f: JourneyFacts, activeStage: string | null): IntroStep[] {
  if (!f.period || !activeStage) return [];
  const activeLabel = f.live.find((x) => x.key === activeStage)?.short ?? 'your review';
  const first = f.firstName || 'there';
  const pname = ((f.period.name ?? '').replace(/\s*\([^)]*\)/g, '').trim()) || 'this period';
  const yearEnd = isYearEnd(f.period);
  const mods = yearEnd
    ? 'Performance Management (PM), Talent Management (TM) and Individual Development Plan (IDP)'
    : 'Performance Management (PM) and Talent Management (TM)';
  let team = f.manages
    ? ' If you manage a team, the switch above the left panel takes you to your team\'s reviews; a tab stays greyed ' +
      'until that part opens, and hovering it shows the date.'
    : '';
  team += onewayWelcome(f);
  team += gradehWelcome(f.ghAud, f.ghAud.includes('hod') && f.ghDept);
  team += tboxWelcome(f);
  let order = yearEnd
    ? 'Your KPI check-in and the TM parts (360 feedback and competency) come first. Your Career Plan opens once ' +
      'your KPI check-in and competency are done.'
    : 'This Mid-Year round is your KPI check-in and the TM parts, 360 feedback and competency.';
  if (kpiBuOnly(f)) {
    order =
      "Your KPIs are business unit results that Group People fills in, so there's nothing for you to key " +
      `or submit there; you can leave a note for ${kpiNoteFor(f)} on your KPI card if you'd like. ` +
      (yearEnd
        ? 'The TM parts, 360 feedback and competency, come first. Your Career Plan opens once your competency is done.'
        : 'The rest of this Mid-Year round is the TM parts, 360 feedback and competency.');
  }
  let offer = introOffer(f, order, pname, activeLabel);
  if (f.isChair) {
    offer = introOffer(f, 'Your part is the 360: the colleagues you were asked to rate.', pname, activeLabel);
    return [
      {
        say:
          `Hi ${first}, I'm OneHR Agent, your AI assistant for the ${pname}. Your part of it is the 360: I'll take you ` +
          'through rating the colleagues you were asked to rate, and you can ask me anything along the way.',
      },
      {
        say:
          'First, a quick look around. The switch above the left panel takes you to your Group Talent Box ' +
          "(every business group, read only) and to your leaders' Talent Box, where you place and lock; that one " +
          'stays greyed, with its opening date, until the BG CEO Talent Box opens. The ' +
          "To do list (the panel on the left, or the To do button on a phone) shows what's still to do; tap an item to go to it. Fill in the card here in the chat " +
          "and tap Save, then Save & submit when it's all in. Nothing is submitted until you confirm.",
      },
      {
        say:
          L._INTRO_HELP_OPEN +
          " Tell me your answers and I'll put them on your card. If anything doesn't look " +
          'right, please report it with Get Help in the account menu at the top right.',
      },
      offer,
    ];
  }
  const steps: IntroStep[] = [
    {
      say:
        `Hi ${first}, I'm OneHR Agent, your AI assistant for your ${pname} review. I'll go through it with you part by ` +
        `part, from your performance results to ${yearEnd ? 'your development plan' : 'your talent review'}, and you can ask me anything along the way.${f.early ? ' ' + f.early : ''}`,
    },
    {
      say:
        `First, a quick look around. The tabs at the top are the modules: ${mods}. Your To do list (the panel on the left, or the To do button on a phone) shows ` +
        "what's still to do; tap an item to go to it. Fill in the card here in the chat and tap Save, then " +
        `Save & submit when it's all in. Nothing is submitted until you confirm.${team}`,
    },
    {
      say:
        L._INTRO_HELP_OPEN +
        ' Tell me your results or answers and I\'ll put them on your card. Ask me what ' +
        "any KPI, rating scale or competency means. I'll help you write your remarks in your own words" +
        `${yearEnd ? ', and shape your Career Plan from your results' : ''}. ` +
        'If anything doesn\'t look right, please report it with Get Help in the account menu at the top right.',
    },
    offer,
  ];
  if (f.csfStep) steps.splice(steps.length - 1, 0, f.csfStep);
  return steps;
}

/** 79605 _journey_pick_norm. */
export function pickNorm(s: string | null | undefined): string {
  let t = (s ?? '').toLowerCase().replace(/–/g, ' ').replace(/—/g, ' ').replace(/-/g, ' ');
  t = t.replace(/[^a-z0-9' ]+/g, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

/** 78477 _journey_intro_named: the start part a short message names or asks to go to; null for anything else. */
export function introNamed(f: JourneyFacts, starts: Array<[string, string]>, msg: string): string | null {
  let m = pickNorm(msg);
  if (!m || m.length > 60) return null;
  m = m.replace(GREET, '').trim();
  if (!m || ASK.test(m)) return null;
  const core = m.replace(PICK_LEAD, '').replace(PICK_TAIL, '').trim();
  const keys = new Set(starts.map(([k]) => k));
  const hits: string[] = [];
  for (const x of f.live) {
    if (!keys.has(x.key)) continue;
    const names = new Set([pickNorm(x.short), pickNorm(x.label), ...(ALIASES[x.key] ?? [])]);
    names.delete('');
    if ((core && names.has(core)) || names.has(m)) return x.key;
    if (GO.test(m) && [...names].some((n) => pyRe(`\\b${n.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\b`).test(m))) hits.push(x.key);
  }
  return hits.length === 1 ? hits[0]! : null;
}

/** The latest agent line's chips as OneHR reads them: bad or missing JSON is no chips. */
export function parseChips(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? (v as string[]) : [];
  } catch {
    return [];
  }
}

/** 78445 _journey_intro_start_pick. `lastChips` is the raw quick_replies of the latest agent line. */
export function introStartPick(f: JourneyFacts, msg: string | null, holding: boolean, lastChips: string | null): string | null {
  const m = (msg ?? '').trim();
  const starts = introStarts(f);
  const hit = starts.find(([, c]) => c === m)?.[0] ?? null;
  if (holding) return hit ?? introNamed(f, starts, m);
  if (!hit) return null;
  return parseChips(lastChips).includes(m) ? hit : null;
}

/** 78505 _journey_intro_start_reply: the fixed line, and whether the part's card renders (it is the part on screen). */
export function introStartReply(f: JourneyFacts, stage: string, screenStage: string): { say: string; renders: boolean } {
  let say = INTRO_START_SAY[stage]!;
  if ((stage === 'account' || stage === 'checkin') && kpiBuOnly(f)) {
    say =
      "Here are your KPIs. They're business unit results that Group People fills in, so there's nothing to " +
      `key or submit; you can leave a note for ${kpiNoteFor(f)} under them if you'd like.`;
  }
  return { say, renders: stage === screenStage };
}

/** 78524 _journey_intro_span: (holding, n). */
export function introSpan(steps: IntroStep[], msgs: JourneyMsg[]): [boolean, number] {
  const last = steps[steps.length - 1];
  if (!steps.length || !last?.hold_card || !msgs.length || msgs[0]!.content !== steps[0]!.say) return [false, 0];
  const first = msgs[0]!.stage;
  const starts = new Set(Object.values(INTRO_START_SAY));
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]!;
    if (m.role !== 'agent') continue;
    const c = m.content ?? '';
    if (starts.has(c) || c.includes(L._INTRO_OLD_OFFER) || (m.stage && m.stage !== first)) return [false, i];
  }
  return [true, msgs.length];
}

/** 78540 _journey_intro_holding: msgs is the whole transcript, oldest first. */
export function introHolding(f: JourneyFacts, activeStage: string | null, msgs: JourneyMsg[]): boolean {
  const steps = introSteps(f, activeStage);
  if (!steps.length || !steps[steps.length - 1]!.hold_card) return false;
  return introSpan(steps, msgs)[0];
}

/** 78556 _journey_intro_stored: indices of the welcome lines already in the transcript (a repeated line counts as its last index). */
export function introStored(steps: IntroStep[], msgs: JourneyMsg[]): Set<number> {
  if (!steps.length) return new Set();
  const at = new Map<string, number>();
  steps.forEach((s, i) => at.set(s.say, i));
  const out = new Set<number>();
  for (const m of msgs) {
    if (m.role === 'agent' && m.content != null && at.has(m.content)) out.add(at.get(m.content)!);
  }
  return out;
}

/** 78566 _journey_intro_pending: (lines, first line not yet shown | null). */
export function introPending(f: JourneyFacts, activeStage: string | null, msgs: JourneyMsg[]): [IntroStep[], number | null] {
  const steps = introSteps(f, activeStage);
  const got = introStored(steps, msgs);
  if (!steps.length || !got.size || got.has(steps.length - 1)) return [steps, null];
  for (let i = 0; i < steps.length; i++) if (!got.has(i)) return [steps, i];
  return [steps, null];
}

/**
 * 78585 _journey_intro_answer: where the welcome goes on from, or null. The message is screened first, as OneHR does
 * (ai_draft.screen_message): a screened message is never read as an answer. `lastChips` is the latest agent line's raw chips.
 */
export function introAnswer(f: JourneyFacts, activeStage: string | null, msgs: JourneyMsg[], lastChips: string | null, msg: string | null): number | null {
  if (!msg || screenMessage(msg)) return null;
  if (!parseChips(lastChips).includes(INTRO_CARRY_ON)) return null;
  const [steps, nxt] = introPending(f, activeStage, msgs);
  if (nxt === null) return null;
  const m = msg.trim();
  if (m === INTRO_CARRY_ON || (m.length <= 40 && CARRY.test(m))) return nxt;
  if (m === INTRO_SKIP || (m.length <= 40 && SKIP.test(m))) return steps.length - 1;
  return null;
}

/** 78611 _journey_intro_steer: the model's brief when they spoke in the middle of the welcome. */
export function introSteer(nxt: number): string {
  return (
    '\n\nTHEY SPOKE DURING YOUR WELCOME: you were part-way through introducing yourself (still to come: ' +
    INTRO_TOPICS.slice(nxt).join('; ') +
    '). Answer their message first, briefly and directly, as you would at any other time. Then ask, in one short ' +
    'line, whether you should carry on with your introduction. Do NOT carry on with the introduction yourself, ' +
    'and do NOT start the check-in unless they asked to.'
  );
}

/** 78622 _journey_intro_left: a welcome cut off by a reload; the rest, to play on. */
export function introLeft(f: JourneyFacts, activeStage: string | null, msgs: JourneyMsg[]): { steps: IntroStep[]; from: number } | null {
  const [steps, nxt] = introPending(f, activeStage, msgs);
  if (nxt === null || !msgs.length) return null;
  const last = msgs[msgs.length - 1]!;
  if (last.role !== 'agent' || !steps.some((s) => s.say === last.content)) return null;
  return { steps: steps.slice(nxt), from: nxt };
}
