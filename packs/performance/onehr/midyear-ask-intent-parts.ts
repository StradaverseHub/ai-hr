/* eslint-disable @typescript-eslint/no-explicit-any -- OneHR's ctx and records keep their Python snake_case keys; they are data, not a typed domain */
// Mid-Year slice 11a: the small pure parts of Ask OneHR's intent (OneHR 1be8eeee app.py): the Quick start chips and
// `_ask_suggestions` (38925-39026), `_ask_chair_intent` (39214-39277), `_ask_how27` (39291-39325), `_s27_card_title` (37653) and
// `s27_wait_words` (72886, over the shared `s27MailWords`).
//
// ASK ONEHR IS A GUIDE, NEVER A REPORT: the chair and how-2027 answers hold no figure, count, name or result; every `say` here is
// OneHR's own fixed words. The one flag read (the 2027 email switch) and the URL builder are typed hooks, never a database call.
import { ASK_PATTERNS } from './midyear-ask-regex';
import { s27MailWords } from './midyear-journey-prompt';
import { pyRe } from './source-screen';

type Obj = Record<string, any>;

export interface AskIntentPartsWorld {
  s27EmailOn(): boolean; // s27_email_on(): the super admin's switch for the 2027 flow emails (no row = off)
  urlFor(endpoint: string, kwargs?: Record<string, string>): string;
}

// Python truthiness, `or`, `%` formatting and KeyError / IndexError, for a faithful port.
export const py = (x: unknown): boolean => {
  if (x == null || x === false || x === 0 || x === '') return false;
  if (Array.isArray(x)) return x.length > 0;
  if (typeof x === 'object') return Object.keys(x as object).length > 0;
  return true;
};
export const or = (a: any, b: any): any => (py(a) ? a : b);
export const pys = (v: unknown): string => (v == null ? 'None' : v === true ? 'True' : v === false ? 'False' : String(v));
export const pf = (fmt: string, ...a: unknown[]): string => {
  let i = 0;
  return fmt.replace(/%([sd%])/g, (_m: string, c: string) => {
    if (c === '%') return '%';
    const v = a[i++];
    return c === 'd' ? String(Math.trunc(Number(v))) : pys(v);
  });
};
export const K = (o: any, k: string): any => {
  if (o == null || typeof o !== 'object' || !(k in o)) throw new Error('KeyError: ' + k);
  return o[k];
};
// `x.get(k)`: a dict's read; a list, string, number or None raises AttributeError, as Python does.
export const G = (o: any, k: string): any => {
  if (o == null || typeof o !== 'object' || Array.isArray(o)) throw new Error('AttributeError: get');
  return o[k];
};
export const at = (a: any, i: number): any => {
  if (!Array.isArray(a) || i >= a.length) throw new Error('IndexError: [' + i + ']');
  return a[i];
};
// Python's `\s` / str.split(): str.isspace().
const WS = '\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
export const pySplit = (s: string): string[] => s.split(new RegExp('[' + WS + ']+')).filter((x) => x !== '');
/** `re.escape` (3.7+): a backslash before each special character. */
export const reEscape = (s: string): string => s.replace(/[()[\]{}?*+\-|^$\\.&~# \t\n\r\v\f]/g, '\\$&');

export const pat = (name: string): RegExp => {
  const p = ASK_PATTERNS[name];
  if (!p) throw new Error(`missing ask pattern ${name}`);
  return pyRe(p[0], { i: p[1].includes('i') });
};
const CHAIR_LEADERS = pat('_ASK_CHAIR_LEADERS_RE');
const CHAIR_360 = pat('_ASK_CHAIR_360_RE');
const CHAIR_INSIGHT = pat('_ASK_CHAIR_INSIGHT_RE');
const CHAIR_MOST = pat('_ASK_CHAIR_MOST_RE');
const CHAIR_GO = pat('_ASK_CHAIR_GO_RE');
const CHAIR_GROUP = pat('_ASK_CHAIR_GROUP_RE');
const HOW27 = pat('_ASK_HOW27_RE');
const HOW27_NOT = pat('_ASK_HOW27_NOT_RE');

/** 13838-13839: the Chairman's Group Talent Box view and stage. */
export const CHAIR_VIEW = 'chairgrp';
export const CHAIR_STAGE = 'chair_group';

// ---- Quick start chips (38925-38960) ----
const QS_LEADER_ROW: Record<string, readonly [string, string]> = {
  hod: ['dept_review', 'Take me to my Department Review'],
  bu: ['calibration', 'Take me to my Calibration'],
  bg: ['calibration', 'Take me to my Talent Box'],
};

/** `_ask_quick_start_leader_row`: the dashboard's leader row for a Quick start tier, else null. */
export function askQuickStartLeaderRow(ctx: Obj, tier: string): Obj | null {
  const key = (QS_LEADER_ROW[tier] ?? [null])[0];
  for (const c of or(ctx.leaders, []) as Obj[]) {
    if (G(c, 'key') !== key || !py(G(c, 'url'))) continue;
    if ((tier === 'bg') === String(K(c, 'url')).includes('stage=talent_box')) return c;
  }
  return null;
}

/** `_ask_quick_start_chip`: the chip for one tier, or '' where its page is not on their dashboard. */
export function askQuickStartChip(tier: string, ctx: Obj): string {
  if (tier === 'lm') {
    if (py(ctx.team)) return 'Take me to my Team review';
    const pnl = or(ctx.panel, {});
    if (py(G(or(G(pnl, 'approvals'), {}), 'url')) && py(G(pnl, 'early_year'))) return "Take me to my team's KPIs";
    return '';
  }
  if (tier in QS_LEADER_ROW && askQuickStartLeaderRow(ctx, tier)) return QS_LEADER_ROW[tier]![1];
  return '';
}

/** `_ask_quick_start_chips`: one chip per part Quick start opened early, tier order, leaving out an absent page. */
export function askQuickStartChips(ctx: Obj): string[] {
  return (or(ctx.qs_early_tiers, []) as string[]).map((t) => askQuickStartChip(t, ctx)).filter((c) => c);
}

// ---- _s27_card_title (37653), s27_wait_words (72886) ----
/** The report card a 2027 KPI set lands on: "2026/27" for the 2027 Early Year ("your" with no year). */
export function s27CardTitle(panel: Obj | null | undefined): string {
  const y = String(or(G(or(panel, {}), 'year27'), ''));
  return /^\d+$/.test(y) && y.length === 4 ? `${Number(y) - 1}/${y.slice(2)}` : 'your';
}

/** The person's sentence while their line manager sets their 2027 KPIs, after the switch (P7). */
export function s27WaitWords(world: AskIntentPartsWorld): string {
  return s27MailWords("You'll get an email when they're final.", world.s27EmailOn());
}

// ---- _ask_suggestions (38960-39026) ----
/** Up to four things worth asking, from where they are: each a way somewhere or what is pending, never a result. */
export function askSuggestions(ctx: Obj): string[] {
  const out: string[] = [];
  out.push(...askQuickStartChips(ctx));
  const ch = ctx.chair;
  if (py(ch)) {
    const firstCard = (K(ch, 'cards') as Obj[]).find((c) => py(K(c, 'key')) && py(K(c, 'released')));
    const firstBg = firstCard === undefined ? null : K(firstCard, 'name');
    if (py(firstBg)) {
      out.push(pf('Show the Super Stars in %s', firstBg));
      out.push('Which group has the most Stars?');
    }
    if (py(G(or(G(ch, 'ratings'), {}), 'url'))) out.push('Take me to my 360 ratings');
    if (py(G(or(at(or(G(ch, 'steps'), [{}, {}]), 1), {}), 'url'))) out.push("Take me to my leaders' Talent Box");
    out.push('How does the review work?');
    return out.slice(0, 4);
  }
  const here = or(ctx.here, {});
  const pnl = or(ctx.panel, {});
  const toolCards: Obj[] = or(ctx.tool_cards, []);
  const tools = new Set(toolCards.map((t) => K(t, 'key')));
  const rec = or(ctx.rec, {});
  const aw = or(ctx.awaiting, {});
  const t27 = py(G(or(ctx.team, {}), 'flow27'));
  const p27 = py(G(pnl, 'flow27'));
  const planQ = (): string => (toolCards.some((t) => G(t, 'name') === 'Your IDP check-in') ? "Where's my IDP check-in?" : "Where's my Career Plan?");
  if (t27 || p27) {
    const yr = or(G(pnl, 'year27'), '2027');
    let plan: string | null = null;
    if (tools.has('plan')) plan = planQ();
    const full = py(ctx.record_all) ? 'Open my full record' : null;
    let f27: (string | null)[];
    if (t27) f27 = ["What's pending for me?", pf("Set my team's %s KPIs", yr), plan, pf('How does %s KPI setting work?', yr)];
    else if (py(G(pnl, 'complete')) && py(G(pnl, 'record27'))) f27 = [pf('Show my %s KPIs', yr), plan, full];
    else f27 = ["What's pending for me?", plan, full, pf('How does %s KPI setting work?', yr)];
    return [...out, ...f27.filter((q): q is string => py(q))].filter((q) => q).slice(0, 4);
  }
  if (py(G(aw, 'kpis')) && py(G(aw, 'taking_part'))) out.push('Show my KPI targets');
  if (py(G(aw, 'comps')) && py(G(aw, 'taking_part'))) out.push('Show my competencies');
  if (py(G(here, 'acts')) || py(G(here, 'waits')) || py(G(here, 'learn_todo_n'))) out.push("What's pending for me?");
  if (py(ctx.subs)) out.push("Who hasn't submitted yet?");
  if (py(G(pnl, 'early_year')) && py(G(pnl, 'approvals'))) out.push("Take me to my team's KPIs");
  if (py(ctx.team)) out.push('Take me to my Team review');
  if (py(ctx.learn)) out.push('Open my learning');
  if (py(G(rec, 'led')) && py(K(G(rec, 'led'), 'open'))) out.push('Open What you led');
  if (tools.has('report')) out.push('Open my 360 report');
  if (tools.has('plan')) out.push(planQ());
  if (py(ctx.record_all)) out.push('Open my full record');
  out.push('How does the review work?');
  let seen: string[] = [];
  for (const q of out) if (!seen.includes(q)) seen.push(q);
  seen = seen.slice(0, 4);
  if (py(ctx.history_on)) {
    const i = seen.indexOf('Open my full record');
    seen.splice(i >= 0 ? i + 1 : seen.length, 0, 'Open my history');
  }
  return seen;
}

// ---- _ask_chair_intent (39214-39277) ----
const go = (label: string, source: string, href: any = null, title?: string, sub?: string): Obj => ({
  type: 'link', label, source, href, panel: null, arg: null, mark: null, title: title || label, sub: sub || '', ai: false, help: null,
});

/** The Executive Chairman's ways somewhere, answered in code. A GUIDE: never a figure, a count or a name. null when none. */
export function askChairIntent(world: AskIntentPartsWorld, msg: string, ctx: Obj): Obj | null {
  const ch = ctx.chair;
  if (!py(ch)) return null;
  const released = (K(ch, 'cards') as Obj[]).filter((c) => py(K(c, 'key')) && py(K(c, 'released')));
  if (CHAIR_LEADERS.test(msg)) {
    const step = at(K(ch, 'steps'), 1);
    const url = G(or(step, {}), 'url');
    if (py(G(or(at(K(ch, 'steps'), 1), {}), 'not_open'))) {
      return { say: pf('%s It opens with the BG CEO Talent Box.', K(at(K(ch, 'steps'), 1), 'not_open')), cards: [], mark: 'chairye' };
    }
    if (!py(url)) {
      return { say: "Your leaders' Talent Box isn't open yet: it opens at Year-End, once there are leaders in it.", cards: [], mark: 'chairye' };
    }
    return {
      say: "Your leaders' Talent Box is where you place your BG CEOs, Group Chiefs and senior leaders, then lock it.",
      cards: [go("Open your leaders' Talent Box", 'Your dashboard', url, "Your leaders' Talent Box", 'In the AI+ check-in')],
      mark: 'chairye',
    };
  }
  if (CHAIR_360.test(msg)) {
    const rt = or(G(ch, 'ratings'), {});
    if (py(G(rt, 'url'))) {
      return { say: 'Your 360 ratings are in your AI check-in.', cards: [go('Take me to my 360 ratings', 'Your dashboard', K(rt, 'url'), 'Your 360 ratings', 'The colleagues waiting on your rating')], mark: 'chairye' };
    }
    return { say: 'No one is waiting on your 360 rating right now.', cards: [], mark: 'chairye' };
  }
  if (CHAIR_INSIGHT.test(msg)) {
    if (py(G(ch, 'insight'))) {
      return {
        say: "The AI insight is just under your Year-End row, and I've marked it. Each finding's link opens its people in the Group Talent Box. I don't read the figures out here.",
        cards: [go('Open the Group Talent Box', 'Your dashboard', G(ch, 'box_url') ?? null, 'Group Talent Box', 'Read only, every business group')],
        mark: 'chairins',
      };
    }
    return { say: 'The AI insight shows once results are released to leaders.', cards: [], mark: 'chairye' };
  }
  if (CHAIR_MOST.test(msg)) {
    if (!released.length) {
      return { say: 'Nothing is released to leaders yet, so there is no group to compare. Talent by business group fills in once it is.', cards: [], mark: 'chairbg' };
    }
    return {
      say: "Talent by business group, below, has a card for each group with its share. I've marked it. I don't read the figures out here; a card opens that group in the Group Talent Box.",
      cards: [go('Open the Group Talent Box', 'Your dashboard', G(ch, 'box_url') ?? null, 'Group Talent Box', 'Read only, every business group')],
      mark: 'chairbg',
    };
  }
  if (CHAIR_GROUP.test(msg) && (CHAIR_GO.test(msg) || pySplit(msg).length <= 5)) {
    if (!released.length) {
      return { say: 'Nothing is released to leaders yet, so the Group Talent Box has no one to show. It fills in once results are released (step 1).', cards: [], mark: 'chairbg' };
    }
    const low = msg.toLowerCase();
    const hit = released.find((c) => pyRe('\\b' + reEscape(String(K(c, 'name')).toLowerCase()) + '\\b').test(low)
      || pyRe('\\b' + reEscape(String(K(c, 'key')).toLowerCase()) + '\\b').test(low));
    const narrow = pyRe('\\bstars?\\b|\\bsuper ?stars?\\b').test(low);
    const kw: Record<string, string> = narrow ? { show: 'talent' } : {};
    if (hit) kw['bg'] = K(hit, 'key');
    const href = world.urlFor('review_journey', { view: CHAIR_VIEW, stage: CHAIR_STAGE, ...kw });
    const what = hit && narrow ? pf("%s's Stars and Super Stars", K(hit, 'name'))
      : hit ? K(hit, 'name') : narrow ? 'the Stars and Super Stars' : 'every business group';
    return {
      say: pf("Here is the Group Talent Box on %s. It is read only; open a name for a short summary. I don't read the people out here.", what),
      cards: [go('Open the Group Talent Box', 'Your dashboard', href, 'Group Talent Box', String(what).charAt(0).toUpperCase() + String(what).slice(1))],
      mark: null,
    };
  }
  return null;
}

// ---- _ask_how27 (39291-39325) ----
/** How 2027 KPI setting works, in fixed words for who is asking, or null. No figure, name or result. */
export function askHow27(world: AskIntentPartsWorld, msg: string, ctx: Obj): Obj | null {
  const m = msg || '';
  if (!HOW27.test(m) || HOW27_NOT.test(m)) return null;
  const team = or(ctx.team, {});
  const pnl = or(ctx.panel, {});
  const t27 = py(G(team, 'flow27'));
  const p27 = py(G(pnl, 'flow27'));
  if (!(t27 || p27)) return null;
  const yr = or(G(pnl, 'year27'), '2027');
  if (t27) {
    const mail = world.s27EmailOn() ? ' and emails the person, with a copy to you' : '; no email goes out, and the person sees them on their dashboard';
    let say = pf("You set each person's %s KPIs and plan under Your team in your AI check-in, one person at a time. Step 1 is their KPI table: their lines start from 2026, Save opens Check KPIs, and Next: IDP sets the KPIs once nothing needs fixing. Step 2 is their plan: your remark for the year is required, then Done makes the KPIs and plan final%s. The people on your team have nothing to submit.", yr, mail);
    if (p27) say += pf(' Your own %s KPIs are set by your line manager.', yr);
    let cards: Obj[] = [];
    if (py(G(team, 'url'))) {
      cards = [{ type: 'link', label: "Set your team's KPIs", source: 'Your team', href: team.url, panel: null, arg: null, mark: null, title: 'Your team', sub: pf('Set their %s KPIs and plan', yr), ai: true, help: null, history: false }];
    }
    return { say, cards, mark: 'here' };
  }
  if (py(G(pnl, 'complete'))) {
    let say = pf('Your %s KPIs are final; you have nothing to fill in or submit.', yr);
    if (py(G(pnl, 'record27'))) say += pf(' View your %s KPIs & IDP on your dashboard opens them in your %s report card.', yr, s27CardTitle(pnl));
    return { say, cards: [], mark: 'here' };
  }
  return {
    say: pf('Your line manager sets your %s KPIs this year; you have nothing to fill in, propose or submit. %s Then View your %s KPIs & IDP on your dashboard opens them in your report card. If one looks wrong, talk to your line manager.', yr, s27WaitWords(world), yr),
    cards: [], mark: 'here',
  };
}
