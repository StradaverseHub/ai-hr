/* eslint-disable @typescript-eslint/no-explicit-any -- OneHR's ctx and records keep their Python snake_case keys; they are data, not a typed domain */
// Mid-Year slice 11b: Ask OneHR's direct answers, part 1 (OneHR cc994df2 app.py `_ask_intent` 39328-39500): the head (CSF answers, the
// chair, how-2027, the intent key, the CSF jump, the go-gate) and the keys subs, own, help, missed, notice, textsize, whatsnew, theme,
// twostep, settings, pending and approve; with the release-notice helpers (`NOTICE_KIND`, `notice_times`, `_notice_hm`,
// `notice_when_word`, `_parse_when`: 164672-164890, 18488). The other keys (kpis27 on: 11c) throw a named Error until ported.
//
// ASK ONEHR IS A GUIDE, NEVER A REPORT: every `say` is OneHR's fixed words; only a count of what waits (pending, approve) varies.
// Every database read and flag is a typed hook on `AskIntentWorld`, never a call.
import { AskIntentPartsWorld, askChairIntent, askHow27, at, G, K, or, pf, py } from './midyear-ask-intent-parts';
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
}

/** The keys this slice answers; 11c adds the rest. */
export const PORTED_KEYS: readonly string[] = ['subs', 'own', 'help', 'missed', 'notice', 'textsize', 'whatsnew', 'theme', 'twostep', 'settings', 'pending', 'approve'];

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
  let key = intentKey(msg, {
    learning: world.lmsOn(),
    history: py(ctx['history_on']),
    twostep: world.twostepOpen(),
    gradeh: py(world.gradehAudiences()) || py(world.gradehHeldSay()),
  });
  if (!['settings', 'help', 'notice'].includes(key as string) && world.csfAskCsfMatch(msg) && world.csfOn() && world.csfVisible()) return world.csfAskAnswer(msg);
  if (!key) return null;
  const heldSay = key === 'gradeh' ? world.gradehHeldSay() : null;
  if (!goGateOpen(key, msg, py(heldSay))) return null;
  const here: Obj = or(ctx['here'], {});
  const pnl: Obj = or(ctx['panel'], {});
  const tools: Obj = {};
  for (const t of or(ctx['tool_cards'], [])) {
    if (t == null || typeof t !== 'object' || Array.isArray(t)) throw new Error('TypeError: card');
    tools[K(t, 'key')] = t;
  } // {t["key"]: t ...}: a card with no key raises, as in OneHR
  const rec: Obj = or(ctx['rec'], {});
  void tools; // read by the keys of slice 11c
  void rec;

  const go = (label: any, source: any, o: { href?: any; panel?: any; arg?: any; mark?: any; title?: any; sub?: any; ai?: any; help_?: any; history?: any } = {}): Obj => ({
    type: 'link', label: norm(label), source: norm(source), href: norm(o.href), panel: norm(o.panel), arg: norm(o.arg), mark: norm(o.mark),
    title: or(o.title, label), sub: or(o.sub, ''), ai: py(o.ai), help: norm(o.help_), history: py(o.history),
  });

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
        return { say: "Your own results this cycle are on the card on the right. I've switched it to Own; Details opens the rest; it shows your own entries until your final result is released.", cards: [], mark: 'own' };
      }
      return { say: 'Your own results this cycle are in Where you stand, on the right. Details opens the rest.', cards: [], mark: 'stand' };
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
      return { say: "No upgrade or maintenance is planned right now. If one is, you'll see a notice at the top of OneHR at least an hour before, and get an email if your part is open.", cards: [], mark: null };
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
    const cards: Obj[] = [];
    for (const a of acts.slice(0, 3)) {
      const tag = or(G(a, 'tag'), '');
      const kicker = G(a, 'kind') === 'team' && py(tag) ? pf('Your team · %s', tag) : tag;
      const sub = G(a, 'kind') === 'own' ? or(G(a, 'due'), G(a, 'sub')) : or(G(a, 'sub'), G(a, 'due'));
      cards.push(go(or(or(G(a, 'aria'), G(a, 'button')), G(a, 'title')), or(kicker, 'Your dashboard'),
        { href: G(a, 'url'), title: G(a, 'title'), sub, ai: 'ai' in a ? a['ai'] : true }));
    }
    let say: string;
    if (acts.length === 1) say = "One thing needs you. I've marked it in You are here.";
    else if (acts.length <= 3 && acts.length) say = pf("%d things need you. Start with the first; I've marked them in You are here.", acts.length);
    else if (acts.length) say = pf("%d things need you. Here are the first three; I've marked them all in You are here.", acts.length);
    else say = or(G(here, 'not_required'), 'Nothing needs you right now.') + " I've marked You are here.";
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
  key = key as string;
  throw new Error('key not ported: ' + key);
}

/** `_row_get` (19065): row[key], or None when the column is missing. */
function rowGet(row: any, key: string): any {
  if (row == null || typeof row !== 'object' || Array.isArray(row)) throw new Error('TypeError: row');
  return key in row ? row[key] : null;
}
