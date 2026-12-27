/* eslint-disable @typescript-eslint/no-explicit-any -- OneHR's ctx and records keep their Python snake_case keys; they are data, not a typed domain */
// Mid-Year slice 11b: Ask OneHR's direct answers, part 1 (OneHR 1be8eeee app.py `_ask_intent`): the head (CSF answers, the
// chair, how-2027, the intent key, the CSF jump, the go-gate) and the keys subs, own, help, missed, notice, textsize, whatsnew, theme,
// twostep, settings, pending and approve; with the release-notice helpers (`NOTICE_KIND`, `notice_times`, `_notice_hm`,
// `notice_when_word`, `_parse_when`). Slice 11c ports the other 15 keys (kpis27 on), so no key throws "key not ported" any more.
//
// ASK ONEHR IS A GUIDE, NEVER A REPORT: every `say` is OneHR's fixed words; only a count of what waits (pending, approve) varies.
// Every database read and flag is a typed hook on `AskIntentWorld`, never a call.
import { AskIntentPartsWorld, askChairIntent, askHow27, askQuickStartLeaderRow, at, G, K, or, pf, py, s27CardTitle, s27WaitWords } from './midyear-ask-intent-parts';
import { chipDue, GH_OFFLINE_WHAT0 } from './midyear-ask-facts';
import { pyRe } from './source-screen';
import { goGateOpen, intentKey } from './midyear-ask-model';

type Obj = Record<string, any>;

export interface AskIntentWorld extends AskIntentPartsWorld {
  csfOn(): boolean;
  lmsOn(): boolean;
  twostepOpen(): boolean; // _ask_twostep_open()
  gradehAudiences(): unknown; // gradeh_audiences(): truthy = a seat
  gradehHeldSay(): unknown; // gradeh_held_say(): the held person's words, or null
  csfCommitAnswer(msg: string): Obj | null; // CSFK.commit_answer(db, user, msg)
  csfSwitchIntent(msg: string): Obj | null; // CSFSW.ask_intent(db, user, msg)
  csfAskCsfMatch(msg: string): boolean; // CSFK.ASK_CSF_RE.search(msg)
  csfVisible(): boolean; // CSFK.visible(db, user)
  csfAskAnswer(msg: string): Obj | null; // CSFK.ask_answer(db, user, msg)
  noticeNext(): Obj | null; // notice_next(db): a site_notices row
  nowMyt(): string; // _now_myt() as 'YYYY-MM-DD HH:MM'
  releaseRules(): Obj; // release_rules()
  s27FlowActive(cycleId: unknown): boolean; // _s27_flow_active(db, cid)
  // An AI+ button's hand-over (its own action, with the form's values), or null.
  askAip(): Obj | null;
  pastYearRef(): number; // the active cycle's year, else this year (MYT)
  // AI+ Learning is its own area, not ported yet: these are its answers as whole replies; its fixed words here are Ask OneHR's own.
  lmsFitAsk(uid: unknown, sid: unknown): Obj | null; // lms_fit_ask: a leader's AI+ on one of their people's learning profile
  lmsFitTyped(msg: string): Obj | null; // lms_fit_typed
  askRequiredLead(msg: string, ctx: Obj): Obj | null; // _ask_required_lead: a leader asking who still owes a required course
  askLearnStaffWhat(msg: string, ctx: Obj): string | null; // _ask_learn_staff_what: which of their own Learning actions is asked for
  lmsStaffAsk(what: string, msg: string, aip: Obj | null): Obj; // lms_staff_ask: {say, cards, named?, browse?}
  lmsLeadAsk(what: string, msg: string): Obj | null; // lms_lead_ask: {say, cards}
  lmsAcademyShown(): boolean;
  lmsAcReqMine(): { pid: unknown; title: string; chip: string }[];
  askHasReports(): boolean;
  lmsBuceoStepHolder(): boolean;
  currentUser(): unknown; // current_user(): the signed-in person (truthy), or null
  journeyLeaderViews(): string[]; // _journey_leader_views(db, current_user()): the leader views they hold
}

/** The keys this port answers: every key `intentKey` can return (11b, then 11c). */
export const PORTED_KEYS: readonly string[] = ['pastbox', 'talent', 'subs', 'own', 'help', 'missed', 'notice', 'textsize', 'whatsnew', 'theme', 'twostep', 'settings', 'pending', 'approve',
  'kpis27', 'setting', 'report', 'targets', 'comps', 'gradeh', 'learning', 'card', 'plan', 'history', 'records', 'team', 'dept', 'calib', 'led'];

// Where in AI+ Learning a question goes: the source strings are OneHR's, copied exactly.
const LEARN_TEAM_RE = pyRe(String.raw`\b(approv\w*|nominat\w*|my (team|people|reports|department|dept)'?s?|requests? (waiting|to approve))\b`, { i: true });
const LEARN_LEAD_READ_RE = pyRe(String.raw`\b(my (team|people|reports|department|dept)'?s? (xp|levels?|learning|records?|requests?|hours)|waits? on me|waiting (on|for) me)\b`, { i: true });
const LEARN_NOUN_RE = pyRe(String.raw`\b(courses?|training|trainings|programmes?|programs?|sessions?|workshops?|class(es)?|learning|runs?)\b`, { i: true });
const ACREQ_RE = pyRe(String.raw`\b(required|mandatory|compulsory|must (?:i )?(?:take|do|finish|complete))\b.{0,40}\b(courses?|training|learning|academy)\b|\b(courses?|training)\b.{0,30}\b(required|mandatory|compulsory|due|overdue)\b`, { i: true });
const ACREQ_TEAM_RE = pyRe(String.raw`\b(team|team's|my people|my staff|(my|our) reports|direct reports?)\b`, { i: true });
const ACADEMY_RE = pyRe(String.raw`\b(academy|online courses?|e-?learning|self[- ]paced|video courses?)\b`, { i: true });
const NOT_OWN_RE = pyRe(String.raw`\b(team|team's|department|dept|my people|my staff|reports?)\b`, { i: true });
const LEARN_CAL_RE = pyRe(String.raw`\b(calendar|schedule|this month|next month|upcoming|january|february|march|april|june|july|august|september|october|november|december)\b`, { i: true });
const LEARN_CHECK_RE = pyRe(String.raw`\b(check-?ins?|(1|one|3|three)[- ]month|what i (applied|used)|clock(ed|ing)? (in|out)|rate (the|my|a) (course|training|session))\b`, { i: true });
const LEARN_CERT_RE = pyRe(String.raw`\b(certificates?|cert|badges?)\b`, { i: true });
const LEARN_REG_RE = pyRe(String.raw`\b(register\w*|sign ?up|enrol\w*|book|join|apply for|withdraw\w*)\b`, { i: true });
const ABOUT_H_RE = pyRe(String.raw`\b(grade h|appraise|appraising)\b`, { i: true });
const TALENT_BOX_RE = pyRe(String.raw`\btalent box\b|\boff (the )?curve\b|\bsuggest with ai\b`, { i: true });
const P70_RE = pyRe(String.raw`70[- ]?20[- ]?10`);

/** Python's `x in aud` for the audiences gradeh_audiences() returns (a list, set or string; None raises). */
function inAud(aud: any, x: string): boolean {
  if (Array.isArray(aud)) return aud.includes(x);
  if (typeof aud === 'string') return aud.includes(x);
  if (aud != null && typeof aud === 'object') return x in aud;
  throw new Error('TypeError: aud');
}

/** `{t_["key"] for t_ in tabs} & {"team", "dept"}`: a tab that is no dict, or whose key cannot be a set member, raises TypeError. */
function leadTabs(tabs: any): string[] {
  if (!py(tabs)) return [];
  if (!Array.isArray(tabs)) throw new Error('TypeError: tabs'); // iterating a dict yields strings, a number is not iterable
  const out: string[] = [];
  for (const t of tabs) {
    if (t == null || typeof t !== 'object' || Array.isArray(t)) throw new Error('TypeError: tab');
    const k = K(t, 'key');
    if (k != null && typeof k === 'object') throw new Error('TypeError: unhashable');
    if ((k === 'team' || k === 'dept') && !out.includes(k)) out.push(k);
  }
  return out;
}

/** `_ask_learn_lead_hit`: a line manager or HOD asks for their people's Learning items in words; a how / why / when goes to the model. */
function learnLeadHit(world: AskIntentWorld, msg: string, ctx: Obj): boolean {
  if (!world.lmsOn() || /^\s*(how|why|when|who|can|could|should|is|are|does|do)\b/i.test(msg)) return false;
  return leadTabs(or(G(or(G(or(ctx['learn'], {}), 'card'), {}), 'tabs'), [])).length > 0 && (LEARN_TEAM_RE.test(msg) || LEARN_LEAD_READ_RE.test(msg));
}

/** `_ask_past_years_only`: whether every year asked for is before the active cycle's. No year named passes; "this year" does not. */
export function pastYearsOnly(msg: string, ref: () => number): boolean {
  if (/\bthis year\b|\bcurrent\b/i.test(msg)) return false;
  const named = (msg.match(/\b20\d\d\b/g) ?? []).map(Number);
  return named.length === 0 || Math.max(...named) < ref();
}

/** `_lms_dash`: the dashboard with the learning drawer open on a tab. */
const learnDash = (world: AskIntentWorld, tab: 'todo' | 'level'): string => world.urlFor('dashboard', { learn: tab });

/** `_ask_required_team`: "has my team done its required courses?" -- the drawer's Requests tab, never names in chat. */
const requiredTeam = (world: AskIntentWorld): Obj => ({
  say: 'Your team\'s required courses are in Your team\'s learning, on its Requests tab: who is late, not started, in progress or finished, with each due date.',
  cards: [{
    type: 'link', label: "Open your team's learning", source: 'AI+ Learning', href: world.urlFor('dashboard', { learn: 'treq' }), panel: null, arg: null, mark: null,
    title: "Your team's learning", sub: 'Requests · required courses', ai: false, help: null, history: false,
  }],
  mark: 'learning',
});

/** `_lms_browse_card`: the learning calendar. */
const browseCard = (world: AskIntentWorld): Obj => ({
  type: 'link', label: 'Open the learning calendar', source: 'AI+ Learning', href: world.urlFor('learning_home', { view: 'calendar' }), panel: null, arg: null, mark: null,
  title: 'Open the learning calendar', sub: 'Runs open to you, with seats', ai: false, help: null, history: false,
});

/** Their own Learning, or a leader's ask about it, answered before the intents (the head of `_ask_intent`); null goes on. */
function askLearningFirst(world: AskIntentWorld, msg: string, ctx: Obj): Obj | null {
  const aip = world.askAip();
  if (py(aip) && K(aip, 'kind') === 'fit') return world.lmsFitAsk(G(aip, 'uid'), G(aip, 'sid'));
  if (world.lmsOn()) {
    const fit = world.lmsFitTyped(msg);
    if (py(fit)) return fit;
  }
  const lead = py(aip) ? null : world.askRequiredLead(msg, ctx);
  if (py(lead)) return lead;
  const selfOk = world.lmsOn() && py(G(or(ctx['learn'], {}), 'self'));
  const what: string | null = py(aip) && selfOk ? K(aip, 'kind') : world.askLearnStaffWhat(msg, ctx);
  if (!what) return null;
  const got = world.lmsStaffAsk(what, msg, aip);
  // nothing of theirs to act on and no word of Learning: the guide and the model answer it
  if (!py(K(got, 'cards')) && !py(G(got, 'named')) && !LEARN_NOUN_RE.test(msg)) return null;
  let cards: Obj[] = py(got['cards']) ? got['cards'] : ['rate', 'withdraw', 'level', 'prepare', 'results'].includes(what) ? [] : [browseCard(world)];
  if (py(G(got, 'browse')) && py(got['cards'])) cards = [...cards, browseCard(world)];
  return { say: K(got, 'say'), cards, mark: null };
}

const NOTICE_KINDS: readonly (readonly string[])[] = [
  ['upgrade', 'Upgrade', 'an upgrade', 'upgrade', 'a planned upgrade', "it's being upgraded"],
  ['maintenance', 'Maintenance', 'maintenance', 'maintenance', 'planned maintenance', "it's under maintenance"],
  ['fix', 'Urgent fix', 'a quick fix', 'quick fix', 'a quick fix', "it's being fixed"],
  ['data', 'Data update', 'a data update', 'data update', 'a planned data update', "it's being updated"],
];
const NOTICE_KIND: Record<string, { key: string; label: string; what: string; short: string; planned: string; being: string }> = {};
for (const k of NOTICE_KINDS) NOTICE_KIND[k[0] as string] = { key: k[0] as string, label: k[1] as string, what: k[2] as string, short: k[3] as string, planned: k[4] as string, being: k[5] as string };

// A MYT wall-clock datetime is held as ms since 1970 read in UTC fields (naive, as Python's datetime).
const MIN = 60000, DAY = 86400000;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `_parse_when` (18488): 'YYYY-MM-DD', with 'T' or ' ' then HH:MM[:SS]; a date alone is 00:00; None when it does not parse. */
export function parseWhen(raw: unknown): number | null {
  if (!py(raw)) return null;
  const s = String(raw).trim().replace(/T/g, ' ');
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(s);
  if (!m) return null;
  // Mutation sweep, equivalent mutants (proved, not hidden): `?? '0'` -> `?? !'0'` (Number(false) is 0, as Number('0'));
  // the month and hour bounds below, and `||` -> `&&` in the round-trip check, change nothing because Date.UTC rolls an
  // out-of-range month, day or hour over and the round-trip check (month AND date) refuses every such roll.
  const [y, mo, d, h, mi, se] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0', m[6] ?? '0'].map(Number) as number[];
  if (mo! < 1 || mo! > 12 || h! > 23 || mi! > 59 || se! > 59) return null;
  const t = Date.UTC(y!, mo! - 1, d!, h!, mi!, se!);
  const back = new Date(t);
  if (back.getUTCMonth() !== mo! - 1 || back.getUTCDate() !== d) return null; // 31 Feb
  return t;
}

// `int(x)`: a number truncates, a numeric string parses; else ValueError (str) / TypeError (None, dict, list).
const pyInt = (x: any): number => {
  if (typeof x === 'number') return Math.trunc(x);
  if (typeof x === 'boolean') return x ? 1 : 0;
  if (typeof x === 'string') {
    if (!/^\s*[+-]?\d+\s*$/.test(x)) throw new Error('ValueError: int');
    return parseInt(x, 10);
  }
  throw new Error('TypeError: int');
};
const hm = (t: number): string => { const d = new Date(t); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };

/** `notice_times` (164865): {start, end, show_from, warn_at}. */
function noticeTimes(world: AskIntentWorld, n: Obj): { start: number; end: number; show_from: number; warn_at: number } {
  const rules = world.releaseRules();
  const start = parseWhen(K(n, 'starts_at'));
  const down = pyInt(K(n, 'downtime_min')); // the timedelta is built before None + it is refused
  if (start == null) throw new Error('TypeError: None + timedelta');
  const end = start + down * MIN;
  // `show_from` (and so `lead`) is computed as in OneHR but no ask answer reads it, so `fix_lead` is unobservable here
  // (mutation `!K(rules, 'fix_lead')` is equivalent).
  const lead = K(n, 'kind') === 'fix' ? K(rules, 'fix_lead') : K(rules, 'bar_lead');
  return { start, end, show_from: start - lead * MIN, warn_at: start - K(rules, 'warn_lead') * MIN };
}

/** `notice_when_word` (164880): 'Tonight' / 'Today' / 'Tomorrow' / 'Wed 4 Nov'. */
function noticeWhenWord(start: number, now: number): string {
  const sd = Math.floor(start / DAY), nd = Math.floor(now / DAY);
  if (sd === nd) return new Date(start).getUTCHours() >= 18 ? 'Tonight' : 'Today';
  if (sd === nd + 1) return 'Tomorrow';
  const d = new Date(start);
  return pf('%s %d %s', DOW[d.getUTCDay()], d.getUTCDate(), MON[d.getUTCMonth()]);
}

const norm = (x: unknown): any => (x === undefined ? null : x);

/** `_ask_intent` (39328-39500): a way somewhere answered in code, or null. {say, cards, mark}. */
export function askIntent(world: AskIntentWorld, msg: string, ctx: Obj): Obj | null {
  if (world.csfOn()) {
    const sg = world.csfCommitAnswer(msg);
    if (py(sg)) return sg;
  }
  if (py(ctx['chair'])) {
    const hit = askChairIntent(world, msg, ctx);
    if (py(hit)) return hit;
  }
  if (world.csfOn()) {
    const sw = world.csfSwitchIntent(msg);
    if (py(sw)) return sw;
  }
  const hit27 = askHow27(world, msg, ctx);
  if (py(hit27)) return hit27;
  const aip = world.askAip();
  const first = askLearningFirst(world, msg, ctx);
  if (py(first) || (py(aip) && G(aip, 'kind') === 'fit')) return first;
  let key = intentKey(msg, {
    learning: world.lmsOn(),
    history: py(ctx['history_on']),
    talent: py(ctx['talent_pool']) && !py(ctx['chair']), // the page's holders only
    pastbox: py(ctx['past_box']) && !py(ctx['chair']) && pastYearsOnly(msg, () => world.pastYearRef()),
    twostep: world.twostepOpen(),
    gradeh: py(world.gradehAudiences()) || py(world.gradehHeldSay()),
  });
  if (!['settings', 'help', 'notice'].includes(key as string) && world.csfAskCsfMatch(msg) && world.csfOn() && world.csfVisible()) return world.csfAskAnswer(msg);
  if (!key) return null;
  const heldSay = key === 'gradeh' ? world.gradehHeldSay() : null;
  if (!goGateOpen(key, msg, py(heldSay)) && !(key === 'learning' && learnLeadHit(world, msg, ctx))) return null;
  const here: Obj = or(ctx['here'], {});
  const pnl: Obj = or(ctx['panel'], {});
  const tools: Obj = {};
  for (const t of or(ctx['tool_cards'], [])) {
    if (t == null || typeof t !== 'object' || Array.isArray(t)) throw new Error('TypeError: card');
    tools[K(t, 'key')] = t;
  } // {t["key"]: t ...}: a card with no key raises, as in OneHR
  const rec: Obj = or(ctx['rec'], {});

  const go = (label: any, source: any, o: { href?: any; panel?: any; arg?: any; mark?: any; title?: any; sub?: any; ai?: any; help_?: any; history?: any } = {}): Obj => ({
    type: 'link', label: norm(label), source: norm(source), href: norm(o.href), panel: norm(o.panel), arg: norm(o.arg), mark: norm(o.mark),
    title: or(o.title, label), sub: or(o.sub, ''), ai: py(o.ai), help: norm(o.help_), history: py(o.history),
  });

  if (key === 'pastbox') return { say: 'Past Talent Boxes open after results are released to leaders: on your dashboard, open the results of your BU or group, then pick the year in the Talent Box. List shows that year\'s people and what moved; tap a name to see how they moved. If it is not there while KPI setting is open, it returns when KPI setting closes.', cards: [], mark: null }; // where it is, in words; never a name or a result
  if (key === 'talent' && ctx['talent_pool'] === 'No results') return { say: 'Your talent pool shows nothing yet: it opens once results are released to leaders.', cards: [], mark: null }; // the row opens nothing, so no card
  if (key === 'talent') {
    return {
      say: 'Your talent pool opens beside the dashboard: your top talents in your own unit or group, from released results. Open a person there to read about them; I don\'t hold names or results.',
      cards: [go('Talent pool', 'Your dashboard', { panel: 'talent', mark: 'talent', title: 'Talent pool', sub: 'Opens beside the dashboard' })], mark: 'talent',
    };
  }
  if (key === 'subs') {
    const sb = ctx['subs'];
    if (!py(sb)) return null;
    if (typeof sb !== 'object' || Array.isArray(sb)) throw new Error('TypeError: subs');
    const sc = K(sb, 'scopes');
    if (sc == null || typeof sc !== 'object') throw new Error('TypeError: scopes');
    return {
      say: "Who has submitted opens beside the dashboard: your own people, part by part, with who is yet to submit. I can't list names myself; the panel does, and it never shows a result.",
      cards: [go('Who has submitted', 'Your dashboard', { panel: 'subs', arg: K(at(sc, 0), 'key'), mark: 'subs', title: 'Who has submitted', sub: 'Opens beside the dashboard' })],
      mark: 'subs',
    };
  }
  if (key === 'own') {
    if (ctx['mode'] === 'running' && py(ctx['standing'])) {
      if (py(ctx['own_view'])) {
        if (py(ctx['one_page'])) return { say: 'Your own entries this cycle are in Where you stand: See all lists them, and they stay your own entries until your final result is released.', cards: [], mark: 'own' };
        return { say: "Your own results this cycle are on the card on the right. I've switched it to Own; Details opens the rest; it shows your own entries until your final result is released.", cards: [], mark: 'own' };
      }
      return { say: pf('Your own results this cycle are in Where you stand, on the right. %s', py(ctx['one_page']) ? 'See all lists every one.' : 'Details opens the rest.'), cards: [], mark: 'stand' };
    }
    return null; // between cycles: their record, which the model and the other ways on point to
  }
  if (key === 'help') {
    return {
      say: "Sorry about that. Get Help, in your Account menu at the top right, has quick answers for the page you're on, and Report a problem sends it to Group People with a reference. Their reply comes back to you there.",
      cards: [go('Report a problem', 'Get Help', { title: 'Report a problem', help_: 'report', sub: 'Opens Get Help on the right' })], mark: null,
    };
  }
  if (key === 'missed') {
    return {
      say: "Once a part has closed you can still read it, but it can't be changed here. If something stopped you finishing in time, ask Group People: only they can open it again for you, and I can't promise it. Get Help, in your Account menu, reaches them; say what stopped you.",
      cards: [go('Ask Group People', 'Get Help', { title: 'Ask Group People', help_: 'report', sub: 'Opens Get Help on the right' })], mark: null,
    };
  }
  if (key === 'notice') {
    const n = world.noticeNext();
    if (!py(n)) {
      return { say: "No upgrade or maintenance is planned right now. If one is, you'll see a notice at the top of OneHR at least an hour before, and get an email if you still have something to do.", cards: [], mark: null };
    }
    const k = K(NOTICE_KIND, K(n, 'kind'));
    const tm = noticeTimes(world, n as Obj);
    const closes = py(K(n, 'closes')) || K(n, 'kind') === 'fix';
    const now = parseWhen(world.nowMyt());
    if (now == null) throw new Error('TypeError: now');
    const word = noticeWhenWord(tm.start, now);
    const mins = pyInt(K(n, 'downtime_min'));
    const named = ['Tonight', 'Today', 'Tomorrow'].includes(word);
    let say: string, sub: string;
    if (closes) {
      say = pf('Yes. OneHR closes %s for %s.', named ? word.toLowerCase() : 'on ' + word, k.what);
      const dur: Record<number, string> = { 60: '1 hour', 90: '1½ hours', 120: '2 hours' };
      sub = pf('About %s. Save your work before %s. Anything saved is kept.', dur[mins] ?? pf('%d minutes', mins), hm(tm.start));
    } else {
      say = pf("There's %s %s. OneHR stays open.", k.what, named ? word.toLowerCase() : 'on ' + word);
      sub = 'Some pages may be slow while it runs.';
    }
    return { say, cards: [{ type: 'info', kicker: named ? word.toUpperCase() : word, title: pf('%s – %s · %s', hm(tm.start), hm(tm.end), k.label), sub }], mark: null };
  }
  if (key === 'textsize') {
    return { say: 'Account menu, at the top right, then Text size: Small, Standard, Larger or XL. It changes at once and is saved to your account, so it\'s the same on any computer you sign in on.', cards: [], mark: null };
  }
  if (key === 'whatsnew') {
    return { say: "Account menu, at the top right, then What's new: the changes in AI+ OneHR that you can use, newest first, with a New tag on any you haven't read. A new one also pops out once at your next visit to your dashboard.", cards: [], mark: null };
  }
  if (key === 'theme') {
    return { say: "Account menu, at the top right, then Theme: Light, Dark or Device (Device follows your computer's light or dark setting). It changes at once and is saved to your account, so it's the same on any computer you sign in on. Emails, downloads and printed pages stay light.", cards: [], mark: null };
  }
  if (key === 'twostep') {
    return {
      say: "Two-step sign-in adds a 6-digit code from an authenticator app (Microsoft Authenticator or Google Authenticator) to your password. To set it up or move it to a new phone, open Two-step sign-in from your Profile and follow the steps; save the 10 recovery codes it gives you, as each works once if you lose your phone. It asks again in a new browser, after you clear cookies, change your password or press Sign out everywhere, or when the remembered time ends. With no phone and no recovery code, use sign-in help on the sign-in page and choose I can't get my code: Group People will reset it. I can't see or change your own set-up from here.",
      cards: [go('Open two-step sign-in', 'Your Account menu', { href: world.urlFor('account_two_step'), title: 'Two-step sign-in', sub: 'Set up, new phone, recovery codes' })], mark: null,
    };
  }
  if (key === 'settings') {
    return {
      say: "Your Profile, in your Account menu at the top right, shows your work details from Group People's records, and there you change what I call you, your picture and your password. Only you see the name and picture; your official name stays on your records.",
      cards: [go('Open Profile', 'Your Account menu', { href: world.urlFor('my_settings'), title: 'Profile', sub: 'Your work profile, name and picture' })], mark: null,
    };
  }
  if (key === 'pending') {
    const acts: any[] = or(G(here, 'acts'), []);
    const todo: any[] = or(G(here, 'learn_todo'), []); // the Your record tray's To dos: one card for them all,
    const nTodo: number = or(G(here, 'learn_todo_n'), 0); // counted as the tray counts them
    const cards: Obj[] = [];
    for (const a of acts.slice(0, nTodo ? 2 : 3)) {
      const tag = or(G(a, 'tag'), '');
      const kicker = G(a, 'kind') === 'team' && py(tag) ? pf('Your team · %s', tag) : tag;
      const sub = G(a, 'kind') === 'own' ? or(G(a, 'due'), G(a, 'sub')) : or(G(a, 'sub'), G(a, 'due'));
      cards.push(go(or(or(G(a, 'aria'), G(a, 'button')), G(a, 'title')), or(kicker, 'Your dashboard'),
        { href: G(a, 'url'), title: G(a, 'title'), sub, ai: 'ai' in a ? a['ai'] : true }));
    }
    if (nTodo) {
      cards.push(go('Open To do', 'AI+ Learning', { href: '/dashboard?learn=todo', title: pf('Learning · %d to do', nTodo),
        sub: or(todo.slice(0, 2).map((t) => or(G(t, 'title'), '')).join('; '), 'In Your record'), ai: false }));
    }
    const nAll = acts.length + nTodo;
    const tray = !nTodo ? '' : nTodo === 1 ? ' Your Learning To do is in Your record, under Your learning.' : pf(' Your %d Learning To dos are in Your record, under Your learning.', nTodo);
    let say: string;
    if (!acts.length && nTodo) say = (nAll === 1 ? 'One thing needs you.' : pf('%d things need you.', nAll)) + tray;
    else if (nAll === 1) say = "One thing needs you. I've marked it in You are here.";
    // OneHR's own order, kept for parity: with nothing at all pending this branch answers "0 things need you", so its
    // "Nothing needs you right now" words are never reached. Reported to OneHR; follow its fix when it ships.
    else if (nAll <= 3) say = pf('%d things need you. Start with the first; I\'ve marked them in You are here.%s', nAll, tray);
    else say = pf('%d things need you. Here are the first three; I\'ve marked them all in You are here.%s', nAll, tray);
    return { say, cards, mark: 'here', waits: or(G(here, 'waits'), []).slice(0, 2) };
  }
  if (key === 'approve' && py(ctx['team']) && py(ctx['cycle']) && world.s27FlowActive(rowGet(K(ctx, 'cycle'), 'id'))) {
    return {
      say: "You set your team's 2027 KPIs and plans under Your team in your AI check-in, one person at a time: the KPIs first, then their plan. The people on your team have nothing to submit.",
      cards: [go("Set your team's KPIs", 'Your team', { href: G(ctx['team'], 'url'), title: 'Your team', sub: 'Set their 2027 KPIs and plan', ai: true })], mark: 'here',
    };
  }
  if (key === 'approve') {
    const a = G(pnl, 'approvals');
    if (py(a)) {
      const n = K(a, 'waiting');
      if (py(n) && typeof n !== 'number') throw new Error('TypeError: %d'); // "%d" % "2"
      return {
        say: py(n) ? pf("%d %s KPIs wait on you. They open on the KPI approval page.", n, n === 1 ? "person's" : "people's") : 'Every KPI scorecard you approve is approved.',
        cards: [go('Review their KPIs', 'Your team', { href: K(a, 'url'), title: 'Approve their KPIs', sub: 'On the KPI approval page' })], mark: py(n) ? 'here' : null,
      };
    }
    return { say: 'No KPIs are waiting on your approval in this cycle.', cards: [], mark: null };
  }
  if (key === 'kpis27' && !py(G(pnl, 'flow27'))) key = 'targets'; // outside the one-way Early Year, "my 2026 KPIs" is this cycle's targets
  if (key === 'kpis27') {
    const yr = or(G(pnl, 'year27'), '');
    if (py(G(pnl, 'complete')) && py(G(pnl, 'record27'))) {
      return {
        say: pf('Your %s KPIs are final. They\'re in your %s report card, which opens beside the dashboard.', yr, s27CardTitle(pnl)),
        cards: [go(or(G(pnl, 'record27_label'), 'View your KPIs'), 'Your next step', { href: world.urlFor('dashboard', { record: K(pnl, 'record27') }), title: pf('Your %s report card', s27CardTitle(pnl)), sub: 'Opens beside the dashboard' })],
        mark: 'here',
      };
    }
    return { say: pf('Your line manager is setting your %s KPIs. %s Nothing needs you until then.', yr, s27WaitWords(world)), cards: [], mark: 'here' };
  }
  if (key === 'setting') {
    if (py(G(pnl, 'early_year')) && py(G(pnl, 'button'))) {
      return {
        say: "Your KPI setting is open. It's an AI chat: you build your scorecard, then submit it.",
        cards: [go(pnl['button'], 'Your KPI setting', { href: G(pnl, 'url'), sub: 'Build your scorecard, then submit it', ai: true })], mark: 'here',
      };
    }
    if (py(G(pnl, 'early_year'))) return { say: or(G(pnl, 'title'), 'Your KPI setting is done.'), cards: [], mark: 'here' };
    return { say: "KPI setting isn't open in this cycle: it runs in the Early Year cycle, after the Year-End closes.", cards: [], mark: null };
  }
  if (key === 'report') {
    const t = G(tools, 'report');
    if (py(t)) {
      return {
        say: pf("It's on your dashboard, among your tools, and I've marked it. %s.", or(G(t, 'line1'), '')),
        cards: [go('Open my 360 report', 'Your dashboard', { panel: 'report', mark: 'report', title: 'My 360 report', sub: 'Opens beside the dashboard' })], mark: 'report',
      };
    }
    return { say: 'You have no 360 report yet. It shows on your dashboard once Group People releases one.', cards: [], mark: null };
  }
  if (key === 'targets' || key === 'comps') {
    const aw = or(G(ctx, 'awaiting'), {});
    const [tab, what] = key === 'targets' ? ['kpi', 'KPI targets'] : ['comp', 'competencies'];
    if (py(G(aw, 'details')) || (G(ctx, 'mode') === 'running' && py(G(ctx, 'standing')))) {
      return {
        say: pf('Your %s for this cycle are in Where you stand, under Details.', what),
        cards: [go('Open my ' + what, 'Where you stand', { panel: 'current', arg: tab, title: 'Your ' + what, sub: key === 'targets' ? 'The lines Group People set for this cycle' : 'The 5 for your job, now and next level' })],
        mark: null,
      };
    }
    return { say: pf('You have no %s for the cycle on your dashboard yet.', what), cards: [], mark: null };
  }
  if (key === 'gradeh') {
    // where Grade H Appraisal is, for the seat that has it; anyone else goes on to the model
    const aud = world.gradehAudiences();
    const aboutH = ABOUT_H_RE.test(msg);
    if (inAud(aud, 'staff')) {
      return {
        say: 'Your Grade H appraisal is on My Appraisal, a page of its own. You choose English or Bahasa Melayu there, and it shows what to do next.',
        cards: [go('Open My Appraisal', 'My Appraisal', { href: world.urlFor('my_appraisal'), title: 'My Appraisal', sub: 'Your Grade H appraisal' })], mark: null,
      };
    }
    if (inAud(aud, 'offline')) {
      return {
        say: 'Your Grade H appraisal shows on My Appraisal as Offline rating. ' + GH_OFFLINE_WHAT0,
        cards: [go('Open My Appraisal', 'My Appraisal', { href: world.urlFor('my_appraisal'), title: 'My Appraisal', sub: 'Offline rating' })], mark: null,
      };
    }
    if (inAud(aud, 'lm') && aboutH) {
      return {
        say: 'Your Grade H staff are in Grade H Appraisal, under Your team. The card on your dashboard shows how many are ready for you; it opens the list.',
        cards: [go('Open Grade H Appraisal', 'Your team', { href: world.urlFor('review_gradeh'), title: 'Grade H Appraisal', sub: 'Your Grade H staff to appraise', mark: 'gradeh' })], mark: 'gradeh',
      };
    }
    if (inAud(aud, 'hod') && aboutH) {
      const dept = py(world.currentUser()) && world.journeyLeaderViews().includes('dept'); // worded per case (23 Nov 2026)
      return {
        say: dept
          ? 'Grade H calibration is the Grade H tab at the top of your Department Review: potential first, then performance. Your dashboard shows it just before Department review, with a row under Your next step while it is open.'
          : 'Grade H calibration opens from Your next step on your dashboard (a Move to H calibration row while it is open): potential first, then performance.',
        cards: [go('Open Grade H calibration', 'Grade H tab', { href: world.urlFor('calib_gradeh_hod'), title: 'Grade H calibration', sub: "Your department's Grade H people" })], mark: null,
      };
    }
    if (inAud(aud, 'buceo') && aboutH) {
      return {
        say: "Grade H calibration is the Grade H tab at the top of your Calibration: your unit's Grade H people in a Talent Box. Your dashboard shows it just before Calibration, with a row for each unit open to you under Your next step: Move to H calibration opens it.",
        cards: [go('Open Grade H calibration', 'Grade H tab', { href: world.urlFor('calib_gradeh_unit'), title: 'Grade H calibration', sub: "Your unit's Grade H people" })], mark: null,
      };
    }
    if (py(heldSay)) return { say: heldSay, cards: [], mark: null }; // held out by the confirmation cut-off: no page to open, no card, no result; just why
    return null;
  }
  if (key === 'learning') {
    const acreq = ACREQ_RE.test(msg) && world.lmsAcademyShown();
    if (acreq && !learnLeadHit(world, msg, ctx) && !NOT_OWN_RE.test(msg)) {
      // "what courses must I finish?": their own dates; a leader's team question goes on below
      const rq = world.lmsAcReqMine();
      const r = rq[0];
      if (!r) return { say: 'No Academy course is required of you right now. When Group People L&D makes one required, it leads your Learning card with its due date.', cards: [], mark: 'learning' };
      return {
        say: pf('%s required course%s to finish. The first: %s, %s.', rq.length === 1 ? 'One' : String(rq.length), rq.length === 1 ? '' : 's', r.title, chipDue(r.chip)),
        cards: [go('Open the course', 'AI+ Learning', { href: world.urlFor('learning_academy_course', { pid: String(r.pid) }), title: r.title, sub: r.chip })], mark: 'learning',
      };
    }
    if (acreq && world.askHasReports() && ACREQ_TEAM_RE.test(msg)) return requiredTeam(world); // a how / when about their team's
    if (ACADEMY_RE.test(msg) && world.lmsAcademyShown()) {
      return {
        say: 'The Academy is Group People L&D\'s online courses, at your own pace: start one there, and your hours, XP, badge and certificate come when you finish.',
        cards: [go('Open the Academy', 'AI+ Learning', { href: world.urlFor('learning_academy'), title: 'The Academy' })], mark: null,
      };
    }
    const lrn: Obj = or(ctx['learn'], {});
    const lead = leadTabs(or(G(or(G(lrn, 'card'), {}), 'tabs'), []));
    if (py(lrn) && py(world.currentUser()) && world.lmsBuceoStepHolder() && !lead.includes('dept')) lead.push('dept'); // a BU CEO's approval step is decided in Department
    const sp = 'AI+ Learning';
    if (py(lrn) && lead.length && (LEARN_TEAM_RE.test(msg) || LEARN_LEAD_READ_RE.test(msg))) {
      // the Team and Department items as cards: what waits on them, the Nominate card and the read cards
      const team = lead.includes('team'), dept = lead.includes('dept');
      const round = /\bround/i.test(msg);
      let what = 'wait';
      if (/\bnominat/i.test(msg) && !round) what = 'nom';
      else if (team && /\b(xp|level|levels)\b/i.test(msg)) what = 'xp';
      else if (team && /\b(complet\w*|finish\w*|done)\b/i.test(msg)) what = 'done';
      else if (dept && /\b(records?|hours|department'?s learning|dept'?s learning)\b/i.test(msg)) what = 'records';
      else if (team && /\brequests?\b/i.test(msg) && !/\b(wait\w*|approv\w*|pending)\b/i.test(msg)) what = 'regs';
      const opensDrawer = /^\W*(open|show|go to|take me to)\b/i.test(msg) && !/\b(xp|levels?)\b/i.test(msg); // "open my team's learning"
      const got = opensDrawer || !py(world.currentUser()) ? null : world.lmsLeadAsk(what, msg);
      if (py(got) && py(K(got, 'cards'))) return { say: K(got, 'say'), cards: K(got, 'cards'), mark: null };
      const tabs: Record<string, string> = team ? { nom: 'tnom', regs: 'treq', done: 'treq' } : { records: 'drec', nom: 'drounds' };
      const tab = tabs[what] ?? (team ? 'team' : round ? 'drounds' : 'dept');
      return {
        say: (py(got) ? K(got, 'say') + ' ' : '') + (team ? 'Your team\'s learning opens over your dashboard: Waiting, Nominate and Requests.' : 'Your department\'s learning opens over your dashboard: Waiting, Nominate and Records.'),
        cards: [go(team ? "Open your team's learning" : "Open your department's learning", sp, { panel: 'learning', arg: tab })], mark: null,
      };
    }
    if (py(lrn) && LEARN_CAL_RE.test(msg)) {
      return {
        say: 'The learning calendar shows the runs open to you, month by month, with the seats left. Runs that build your Career Plan come first. On your dashboard, Your learning\'s Browse opens it over the page.',
        cards: [go('Open the learning calendar', sp, { href: world.urlFor('learning_home', { view: 'calendar' }), sub: 'Runs open to you, with seats' })], mark: null,
      };
    }
    if (py(lrn) && LEARN_CERT_RE.test(msg)) {
      return {
        say: 'Your course badges and ELA certificates are in your learning level: on your dashboard, click your level on the Your learning card. A course you came to every day gets both once Group People L&D closes it, and the certificate comes by email too.',
        cards: [go('Open my level', 'Your dashboard', { href: learnDash(world, 'level'), sub: 'Course badges and certificates' })], mark: null,
      };
    }
    if (py(lrn) && LEARN_CHECK_RE.test(msg)) {
      return {
        say: 'Your check-ins are in your learning record, under To do on your dashboard\'s Your learning card: a few lines on what you\'ve used, and at 3 months your line manager confirms it.',
        cards: [go('Open To do', 'Your dashboard', { href: learnDash(world, 'todo'), sub: 'Check-ins, rating a course, certificates' })], mark: null,
      };
    }
    if (py(lrn) && LEARN_REG_RE.test(msg)) {
      return {
        say: 'You register in the learning calendar: pick a run with seats and send your request. It goes to your line manager first. On your dashboard, Your learning\'s Browse opens it.',
        cards: [go('Find a course', sp, { href: world.urlFor('learning_home', { view: 'calendar' }), sub: 'Runs for your plan first' })], mark: null,
      };
    }
    if (py(G(tools, 'learning'))) {
      return {
        say: "Learning is on your dashboard, and I've marked it: programmes for your Career Plan, and any competency you'd like to explore. AI+ Learning has the rest.",
        cards: [go('Open my learning', 'Your dashboard', { panel: 'learning', mark: 'learning', title: 'My learning', sub: 'Opens beside the dashboard' })].concat(
          py(lrn) ? [go('Open my record', 'Your dashboard', { href: learnDash(world, 'todo'), sub: 'To do, Attended, Coming up' })] : []),
        mark: 'learning',
      };
    }
    return null;
  }
  if (key === 'card') {
    const rc = G(rec, 'card');
    if (py(rc) && py(G(ctx, 'record_all'))) {
      return {
        say: pf("Your %s is in Your history: open that year and it opens beside the dashboard, with Open full page at its foot. I've marked the card.", K(rc, 'title')),
        cards: [go('Open my full record', 'Your record', { panel: 'records', mark: 'hist', title: 'My full record', sub: 'Opens beside the dashboard' })], mark: 'hist',
      };
    }
    if (py(G(ctx, 'record_all'))) {
      return {
        say: "Each year in Your history opens its report card once there is one. I've marked the card.",
        cards: [go('Open my full record', 'Your record', { panel: 'records', mark: 'hist', title: 'My full record', sub: 'Opens beside the dashboard' })], mark: 'hist',
      };
    }
    return { say: 'You have no past year on record yet. Your history fills in once one closes.', cards: [], mark: 'hist' };
  }
  if (key === 'plan') {
    const t = G(tools, 'plan');
    if (py(t) && G(t, 'name') === 'Your IDP check-in') {
      // a person whose line manager set a 70-20-10 (R7, 18 Nov 2026): the row's own words
      return {
        say: "Your IDP check-in is on your dashboard, and I've marked it: your 70-20-10 as your line manager set it, and your quarterly check-ins.",
        cards: [go('Open my IDP check-in', 'Your tools', { panel: 'plan', mark: 'plan', title: 'My IDP check-in', sub: 'Opens beside the dashboard' })], mark: 'plan',
      };
    }
    if (P70_RE.test(msg)) return null; // not theirs to open (they have no IDP check-in): the guide answers what it is
    if (py(t)) {
      return {
        say: "Your Career Plan is on your dashboard, and I've marked it.",
        cards: [go('Open my Career Plan', 'Your dashboard', { panel: 'plan', mark: 'plan', title: 'My Career Plan', sub: 'Opens beside the dashboard' })], mark: 'plan',
      };
    }
    return { say: "Your Career Plan isn't open on your dashboard right now.", cards: [], mark: null };
  }
  if (key === 'history') {
    // the closed-cycle History drawer (2026-12-03): fixed words, no figure, no model
    return {
      say: 'Your history opens on the right: each cycle that has closed, read only. It shows your own record and, if you led people then and have a Full user role, the people you led (Basic sees their own result only). Only results already released to the person or to their leaders show.',
      cards: [go('Open my history', 'Your history', { history: true, title: 'My history', sub: 'Opens beside the dashboard' })], mark: null,
    };
  }
  if (key === 'records') {
    if (py(G(ctx, 'record_all'))) {
      return {
        say: 'Your full record opens beside the dashboard; your history is on the dashboard (Past years in Where you stand, or its own card), and I\'ve marked it.',
        cards: [go('Open my full record', 'Your record', { panel: 'records', mark: 'hist', title: 'My full record', sub: 'Opens beside the dashboard' })], mark: 'hist',
      };
    }
    return { say: 'You have no past cycle on record yet. Your history fills in once one closes.', cards: [], mark: 'hist' };
  }
  if (key === 'team') {
    if (py(G(ctx, 'team'))) {
      return {
        say: 'Your Team review is in your AI check-in.',
        cards: [go('Take me to my Team review', 'Your team', { href: G(ctx['team'], 'url'), title: 'Team review', sub: 'In your AI check-in', ai: true })], mark: null,
      };
    }
    return { say: 'You have no Team review open in this cycle.', cards: [], mark: null };
  }
  if (key === 'dept' || key === 'calib') {
    // a leader's part, as Quick start's chip names it; only the row they hold, else the model answers
    const want = key === 'dept' ? 'hod' : TALENT_BOX_RE.test(msg) ? 'bg' : 'bu';
    const row = askQuickStartLeaderRow(ctx, want);
    if (!py(row)) return null;
    const nm = { hod: 'Department Review', bu: 'Calibration', bg: 'Talent Box' }[want];
    return {
      say: pf('Your %s is in your AI check-in.', nm),
      cards: [go('Take me to my ' + nm, "Your leaders' part", { href: K(row, 'url'), title: nm, sub: 'In your AI check-in', ai: true })], mark: null,
    };
  }
  if (key === 'led') {
    if (py(G(rec, 'led'))) {
      const open = py(K(G(rec, 'led'), 'open'));
      return {
        say: open ? 'What you led opens beside the dashboard, and I\'ve marked its card.' : 'I\'ve marked its card. Your people\'s results come once Group People releases them to you.',
        cards: open ? [go('Open What you led', 'Your record', { panel: 'led', mark: 'led', title: 'What you led', sub: 'Opens beside the dashboard' })] : [], mark: 'led',
      };
    }
    return { say: "There's nothing you led to show yet: it appears once a cycle you led closes.", cards: [], mark: null };
  }
  return null;
}

/** `_row_get` (19065): row[key], or None when the column is missing. */
function rowGet(row: any, key: string): any {
  if (row == null || typeof row !== 'object' || Array.isArray(row)) throw new Error('TypeError: row');
  return key in row ? row[key] : null;
}
