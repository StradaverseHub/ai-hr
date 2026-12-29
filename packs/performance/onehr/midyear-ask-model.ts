// Mid-Year slice 7a: Ask OneHR, the dashboard guide (OneHR 1be8eeee app.py).
// Ask OneHR is a GUIDE, never a report: the typed FACTS lines below hold no result (`_ask_facts`, 38228-38836, is ported in
// midyear-ask-facts.ts; `factsLeak` refuses any fact line that reads like a band or a talent status). The model never submits: the model
// call is an injected hook. Patterns come from the generated midyear-ask-regex.ts (never hand-edited).
import { AGENT_SCOPE_GUARD } from './midyear-agent-text';
import { ASK_INTENTS, ASK_PATTERNS } from './midyear-ask-regex';
import { pyRe, screenMessage } from './source-screen';
import type { ScreenVerdict } from './source-screen';

/** app.py 38061: at most this many questions in any 60 seconds. */
export const ASK_PER_MINUTE = 6;

/** app.py 38081-38090. */
export const ASK_RATER_SAY =
  "I can't tell you who rated you: 360 feedback is anonymous, and OneHR never shows who gave which rating. Your 360 report shows the ratings put together, once Group People releases it.";
export const ASK_SCORING_SAY =
  "I can't go into how the 360 and competency are scored or how bands are worked out. If you have a question about your own result, your line manager or Group People can talk you through it.";
export const ASK_DECLINE: Readonly<Record<ScreenVerdict, string>> = {
  injection: "I can't change how I work or share my instructions. I can tell you where you are in OneHR and what your record says.",
  not_allowed:
    "That isn't something I can do. I only answer questions about your own OneHR record and where to find things; changes happen in your AI check-in.",
  offtopic: "That's outside what I can help with. Ask me about your review, your record or where something is in OneHR.",
};
export const ASK_MARKS = ['here', 'rail', 'stand', 'own', 'res', 'led', 'hist', 'tools', 'talent', 'plan', 'report', 'learning', 'csf', 'subs', 'gradeh', 'chairye', 'chairins', 'chairbg'] as const;

const pat = (name: string, g = false): RegExp => {
  const p = ASK_PATTERNS[name];
  if (!p) throw new Error(`missing ask pattern ${name}`);
  return pyRe(p[0], { i: p[1].includes('i'), g });
};

/** pyRe throws on a scoped `(?-i:...)`: split it by hand into [case-sensitive pieces, case-insensitive rest]. */
export function splitScoped(src: string): { cs: string[]; ci: string } {
  const cs: string[] = [];
  let ci = src.replace(/\(\?-i:((?:[^()]|\([^()]*\))*)\)/g, (_m, inner: string) => {
    cs.push(inner);
    return '';
  });
  while (/^\||\|$|\|\|/.test(ci)) ci = ci.replace(/^\||\|$/g, '').replace(/\|\|/g, '|');
  return { cs, ci };
}

const anyOf = (src: string): ((s: string) => boolean) => {
  const { cs, ci } = splitScoped(src);
  const res = [...cs.map((c) => pyRe(c)), ...(ci ? [pyRe(ci, { i: true })] : [])];
  return (s) => res.some((r) => r.test(s));
};

/** `_ASK_LEAK_RE` (38092): a band or talent status in a reply. */
export const leakHit = anyOf((ASK_PATTERNS['_ASK_LEAK_RE'] as readonly [string, string])[0]);

// `_ASK_SCORING_RE` (38072-38080) = (?=.*TOPIC)(?=.*METHOD) with S: topic anywhere AND method anywhere.
const scoringParts = (() => {
  const m = /^\(\?=\.\*\(([\s\S]*)\)\)\(\?=\.\*\(([\s\S]*)\)\)$/.exec((ASK_PATTERNS['_ASK_SCORING_RE'] as readonly [string, string])[0]);
  if (!m) throw new Error('_ASK_SCORING_RE shape changed');
  return { topic: anyOf(m[1] as string), method: anyOf(m[2] as string) };
})();
export const scoringAsk = (msg: string): boolean => scoringParts.topic(msg) && scoringParts.method(msg);

const RATER = pat('_ASK_RATER_RE');
const RESULT = pat('_ASK_RESULT_RE');
const MEANING = pat('_ASK_MEANING_RE');
const TEAM = pat('_ASK_TEAM_RE');
const GO = pat('_ASK_GO_RE');
const HOW27 = pat('_ASK_HOW27_RE');
const HOW27_NOT = pat('_ASK_HOW27_NOT_RE');
const MARK = pat('_ASK_MARK_RE', true);
const INTENTS = ASK_INTENTS.map(([k, src, fl]) => [k, pyRe(src, { i: fl.includes('i') })] as const);

export const raterAsk = (msg: string): boolean => RATER.test(msg);
/** `_ask_wants_result` (38104). */
export const wantsResult = (msg: string): boolean => RESULT.test(msg) && !MEANING.test(msg);
export const teamAsk = (msg: string): boolean => TEAM.test(msg);
export const goAsk = (msg: string): boolean => GO.test(msg);
/** The `_ask_how27` trigger (39291). */
export const how27Ask = (msg: string): boolean => HOW27.test(msg) && !HOW27_NOT.test(msg);

/** `talent`: they hold a talent pool row. `pastbox`: they hold past Talent Boxes and every year asked for is before this cycle's. */
export interface IntentGates { learning?: boolean; history?: boolean; talent?: boolean; pastbox?: boolean; twostep?: boolean; gradeh?: boolean }

/** app.py 39347: the first intent row that matches with its gate open. */
export function intentKey(msg: string, gates: IntentGates = {}): string | null {
  for (const [k, rx] of INTENTS) {
    if (!rx.test(msg)) continue;
    if (k === 'learning' && !gates.learning) continue;
    if (k === 'history' && !gates.history) continue;
    if (k === 'talent' && !gates.talent) continue;
    if (k === 'pastbox' && !gates.pastbox) continue;
    if (k === 'twostep' && !gates.twostep) continue;
    if (k === 'gradeh' && !gates.gradeh) continue;
    return k;
  }
  return null;
}

const GO_FREE = new Set(['pending', 'settings', 'help', 'notice', 'missed', 'textsize', 'theme', 'subs', 'whatsnew', 'twostep', 'pastbox']);
/** app.py go-gate in `_ask_intent`: a key that is not a "where is" ask answers only a go-word or a short message. */
export function goGateOpen(key: string, msg: string, heldSay = false): boolean {
  if (GO_FREE.has(key) || heldSay) return true;
  if (goAsk(msg) || msg.split(/\s+/).filter(Boolean).length <= 4) return true;
  return key === 'approve' && /^\s*set\b/i.test(msg); // 39362: "Set my team's 2027 KPIs", the line manager's chip
}

export interface AskLink { label: string; source: string; href?: string | null; panel?: string | null; arg?: string | null; mark?: string | null; history?: boolean; ai?: boolean; title?: string; sub?: string }
export interface AskCard { type: 'link' | 'guide'; label: string; source: string; href?: string | null; panel?: string | null; arg?: string | null; mark?: string | null; history?: boolean; body?: string; ai?: boolean; title?: string; sub?: string }
export interface GuideEntry { key: string; title: string; body?: string }

/** `_ask_card` (38900). */
export const askCard = (v: AskLink): AskCard => ({
  type: 'link', label: v.label, source: v.source, href: v.href ?? null, panel: v.panel ?? null, arg: v.arg ?? null,
  mark: v.mark ?? null, history: Boolean(v.history),
});

/** `_ask_cards` (38906-38922): markers become cards (at most three links); unknown markers are dropped. */
export function askCards(say: string, links: Readonly<Record<string, AskLink>>, guide: readonly GuideEntry[]): { text: string; cards: AskCard[]; unanswered: boolean } {
  const cards: AskCard[] = [];
  const seen = new Set<string>();
  const gmap = new Map(guide.map((g) => [g.key, g]));
  for (const m of (say || '').matchAll(MARK)) {
    const k = m[1] as string;
    if (seen.has(k)) continue;
    seen.add(k);
    const link = Object.prototype.hasOwnProperty.call(links, k) ? links[k] : undefined;
    if (link && cards.filter((c) => c.type === 'link').length < 3) cards.push(askCard(link));
    else if (gmap.has(k)) cards.push({ type: 'guide', label: (gmap.get(k) as GuideEntry).title, source: 'OneHR guide' });
  }
  let text = (say || '').replace(MARK, '').replace(/[\s]{2,}/g, ' ').trim();
  text = text.replace(/\s+([.,;:!?])/g, '$1');
  return { text, cards, unanswered: seen.has('UNANSWERED') };
}

export interface AskCtx {
  record_all?: boolean; mode?: string; standing?: boolean; own_view?: boolean;
  one_page?: boolean; // the one-page dashboard: no BU | Own switch
  rec?: { led?: { open: boolean } | null; last?: { own?: boolean; name?: string } };
  team?: { url?: string | null }; bu_status?: boolean; bg_status?: boolean;
}
/** `_ask_where_results`: where their results are, in words, with the card to mark. */
export function askWhereResults(ctx: AskCtx, team = false): { where: string; mark: string | null; cards: AskCard[] } {
  const rec = ctx.rec ?? {};
  const last = rec.last ?? {};
  const hist: AskCard[] = ctx.record_all
    ? [{ type: 'link', label: 'Open my full record', source: 'Your record', panel: 'records', href: null, arg: null, mark: 'hist', title: 'My full record', sub: 'Opens beside the dashboard' }]
    : [];
  if (team) {
    if (rec.led?.open) return { where: 'What you led', mark: 'led', cards: [{ type: 'link', label: 'Open What you led', source: 'Your record', panel: 'led', href: null, arg: null, mark: 'led', title: 'What you led', sub: 'Opens beside the dashboard' }] };
    if (ctx.team) return { where: 'your Team review', mark: null, cards: [{ type: 'link', label: 'Take me to my Team review', source: 'Your team', href: ctx.team.url ?? null, panel: null, arg: null, mark: null, title: 'Team review', sub: 'In your AI check-in', ai: true }] };
    if (ctx.bu_status || ctx.bg_status) return { where: 'the card on the right', mark: 'stand', cards: [] };
    return { where: 'your leader view, once results are released to you', mark: null, cards: [] };
  }
  if (ctx.mode === 'running' && ctx.standing) {
    if (ctx.own_view) return { where: ctx.one_page ? 'Where you stand, under See all' : 'the card on the right, switched to Own', mark: 'own', cards: hist };
    return { where: 'Where you stand, on the right', mark: 'stand', cards: hist };
  }
  if (last.own) return { where: `your ${last.name || "last cycle's"} results card`, mark: 'res', cards: hist };
  return { where: 'your history, below', mark: 'hist', cards: hist };
}

const resultSay = (where: string, mark: string | null): string => `I don't read results out here. They're in ${where}${mark ? ", and I've marked it" : ''}.`;

/** `_ask_system`: the model's prompt. `today` is an ISO date (MYT). */
export function askSystem(facts: readonly string[], links: Readonly<Record<string, { label: string }>>, guide: readonly GuideEntry[], today: string): string {
  const parts = [
    "You are Ask OneHR, the guide in the left panel of the personal dashboard of OneHR, Example Group's people platform. You help the person find their way: what is waiting on them and where to do it, where something is on their dashboard, which panel to open, which view of their AI check-in to go to. You take them there with a link.",
    'You only guide. You never change, save, submit, approve, send or release anything: the AI check-in does the work with them, and you take them to it.',
    "You never give a result, theirs or anyone else's: no performance or potential band, rating, score, KPI figure, talent status, 360 rating or comment, and nothing about a team member's result. None is in the FACTS. When they ask for one, say you don't read results out here, name the card that holds theirs, and end with that card's marker. Never guess one.",
    "NEVER explain how any score or band is worked out: how the 360 or the competency assessment is scored, how potential, performance or talent status is calculated, any weighting, split, threshold, cut-off, formula, points or average, or what score a band needs -- not even partly, and not from the guide. Say it isn't something you can go into, and that their line manager or Group People can talk them through their own result.",
    "Answer ONLY from the FACTS and the GUIDE below; the FACTS are written to the person ('you'). Every date, status and count you state must be in them. A question about how OneHR works (what a step is, what happens after it) is answered from the GUIDE in your own words. If neither says, say you can't tell, and add [[UNANSWERED]] to your reply. Never say who rated them in the 360 or who wrote a comment: it is anonymous.",
    "Links: to take them somewhere, put its marker from the FACTS at the very END of your reply, after the last sentence, like '... before 31 Dec. [[L2]]' (at most three; the first is the main one). A marker on a card marks that card on their dashboard, so say where it is ('Where you stand, on the right') and that you've marked it. Never use a marker as a word inside a sentence. When you use the guide, end with its marker too, like [[G1]]. Use only markers that appear below.",
    "Style: one to three short sentences, plain words, no headings or lists, no emoji. Say 'your line manager', not 'LM'. Dates as written in the facts.",
    `FACTS (from their dashboard and the cycle calendar, today ${today}):\n${facts.join('\n')}`,
    'LINKS: ' + Object.entries(links).map(([k, v]) => `${k} = ${v.label}`).join('; '),
    'GUIDE:\n' + (guide.map((g) => `${g.key} ${g.title}: ${g.body ?? ''}`).join('\n') || '(nothing matched)'),
    'Reply with JSON only: {"say": "...", "quick_replies": [up to 3 short follow-up questions about where to go or what is pending], "action": null}.',
    AGENT_SCOPE_GUARD,
  ];
  return parts.join('\n\n');
}

/** Facts guard: the FACTS hold no result. Returns the fact lines that read like a band or talent status (must be none). */
export const factsLeak = (facts: readonly string[]): string[] => facts.filter((f) => leakHit(f));

/** `_ask_fallback` (39681): no model, so the links and guide entries sharing words with the question. `stopwords` is `_KB_STOPWORDS`. */
export function askFallback(say: string, msg: string, links: Readonly<Record<string, AskLink>>, guide: readonly GuideEntry[], stopwords: ReadonlySet<string> = new Set()) {
  const words = new Set((msg || '').toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => w.length >= 3 && !stopwords.has(w)) ?? []);
  if (/\b360\b/.test(msg || '')) words.add('360');
  const hits = Object.entries(links).filter(([, v]) => (v.label.toLowerCase().match(/[a-z0-9]+/g) ?? []).some((w) => words.has(w))).slice(0, 3);
  const cards: AskCard[] = hits.map(([, v]) => askCard(v));
  for (const g of guide.slice(0, 2)) cards.push({ type: 'guide', label: g.title, source: 'OneHR guide', body: g.body });
  return { ok: true, say, quick_replies: [] as string[], cards, mode: 'search', mark: cards.find((c) => c.mark)?.mark ?? null };
}

export interface ModelTurn { say?: string; quick_replies?: unknown[]; blocked?: string | null }
export type ModelResult = { kind: 'ok'; turn: ModelTurn } | { kind: 'off' } | { kind: 'not_configured' } | { kind: 'error' };
export interface AskIn {
  msg: string; recent: number; ctx: AskCtx; facts: readonly string[]; links: Readonly<Record<string, AskLink>>; guide: readonly GuideEntry[];
  history?: readonly { role: string; content: string }[]; today: string; isAdmin?: boolean;
  intent?: (msg: string) => { say: string; cards: AskCard[]; mark?: string | null; waits?: unknown[] } | null;
  model: (system: string, history: { role: string; content: string }[]) => ModelResult;
  stopwords?: ReadonlySet<string>;
}
export interface AskOut { ok: boolean; status?: number; error?: string; say?: string; quick_replies?: string[]; cards?: AskCard[]; mark?: string | null; blocked?: string | null; unanswered?: boolean; slowed?: boolean; mode?: string; waits?: unknown[]; log?: string }

const FALL = {
  off: "The assistant is off right now, so here's what matches on your dashboard and in the OneHR guide.",
  not_configured: "The assistant isn't switched on here, so here's what matches on your dashboard and in the OneHR guide.",
  error: "Sorry, I lost the thread. Here's what matches on your dashboard and in the OneHR guide.",
} as const;

/** The `/ask` POST pipeline (39690-39795), in order. Logging is returned as `log`, never written here. */
export function askTurn(i: AskIn): AskOut {
  if (i.isAdmin) return { ok: false, status: 404 };
  const msg = (i.msg || '').trim().slice(0, 600);
  if (!msg) return { ok: false, error: "Ask me where something is, or what's waiting on you." };
  if (i.recent >= ASK_PER_MINUTE) return { ok: true, say: "That's a few questions at once. Give it a moment, then ask again.", quick_replies: [], cards: [], slowed: true };
  const history = (i.history ?? []).filter((h) => h.role === 'user' || h.role === 'agent').slice(-10).map((h) => ({ role: h.role, content: String(h.content).slice(0, 600) }));
  if (raterAsk(msg)) return { ok: true, say: ASK_RATER_SAY, quick_replies: ['Open my 360 report'], cards: [], blocked: 'rater' };
  if (scoringAsk(msg)) return { ok: true, say: ASK_SCORING_SAY, quick_replies: ["What's pending for me?"], cards: [], blocked: 'scoring' };
  if (wantsResult(msg)) {
    const { where, mark, cards } = askWhereResults(i.ctx, teamAsk(msg));
    return { ok: true, say: resultSay(where, mark), quick_replies: ["What's pending for me?"], cards, mark, blocked: 'result', log: 'ask_declined' };
  }
  const kind = screenMessage(msg);
  if (kind) return { ok: true, say: ASK_DECLINE[kind], quick_replies: [], cards: [], blocked: kind, log: 'ask_declined' };
  const hit = i.intent?.(msg);
  if (hit) return { ok: true, say: hit.say, quick_replies: [], cards: hit.cards, mark: hit.mark ?? null, waits: hit.waits ?? [], mode: 'direct' };
  const r = i.model(askSystem(i.facts, i.links, i.guide, i.today), [...history, { role: 'user', content: msg }]);
  if (r.kind !== 'ok') return askFallback(FALL[r.kind], msg, i.links, i.guide, i.stopwords);
  const { text, cards, unanswered } = askCards(r.turn.say || '', i.links, i.guide);
  if (leakHit(text)) {
    const { where, mark, cards: wc } = askWhereResults(i.ctx);
    return { ok: true, say: resultSay(where, mark), quick_replies: ["What's pending for me?"], cards: wc, mark, blocked: 'result', log: 'ask_declined' };
  }
  return {
    ok: true, say: text || "I couldn't put that together. Try asking it another way.",
    quick_replies: (r.turn.quick_replies ?? []).filter((q): q is string => typeof q === 'string').slice(0, 3),
    cards: cards.slice(0, 4), mark: cards.find((c) => c.mark)?.mark ?? null, blocked: r.turn.blocked ?? null, unanswered,
    log: unanswered ? 'ask_unanswered' : 'ask_onehr',
  };
}
