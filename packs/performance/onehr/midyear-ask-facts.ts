/* eslint-disable @typescript-eslint/no-explicit-any -- OneHR's ctx and records keep their Python snake_case keys; they are data, not a typed domain */
// Mid-Year slice 10: Ask OneHR's facts (OneHR 05db05ec app.py `_ask_facts`, `_ask_facts_csf`).
//
// ASK ONEHR IS A GUIDE, NEVER A REPORT. `askFacts` therefore holds NO RESULT: every line says where a card or a
// place is and what it is for, never a band, a rating, a talent status or a person's progress beyond the counts a card shows.
// The vitest runs `factsLeak` (midyear-ask-model.ts) over the lines of every case and expects none. The strings below are
// OneHR's own, extracted from OneHR's source by a script and never hand-typed.
//
// Every flag, helper and database read OneHR's function makes is a typed hook on `AskFactsWorld` (no `db`), so the pure text and
// link logic is ported and the reads are injected. A throwing hook stands for the error OneHR's code raises; the port lets it
// propagate, except `career27Ye`, whose sqlite3.Error OneHR itself catches (here any throw counts as false).
import { ASK_MARKS } from './midyear-ask-model';
import type { AskLink } from './midyear-ask-model';
import { whenDisp } from './midyear-checkin-model';
import { myt } from './yearend-tbox-round2-model';

type Obj = Record<string, any>;

export interface AskFactsWorld {
  chatHistoryOn(): boolean;
  career27Ye(): boolean; // may throw: OneHR catches sqlite3.Error and reads false
  lmsOn(): boolean;
  csfOn(): boolean;
  csfFactsLine(u: Obj): string | null; // CSFK.facts_line (a hook: the CSF module is its own port)
  csfCommitFacts(u: Obj): string | null; // CSFK.commit_facts
  askOnewayLines(u: Obj, ctx: Obj): string[]; // _ask_oneway_lines (38198): a hook, its own big port
  readyRules(): { enabled: boolean }; // ready_rules(), asked only when ctx.leaders is non-empty
  calibTboxNamed(uid: unknown): boolean;
  calibTboxScopes(uid: unknown): unknown[]; // asked only when calibTboxNamed is true
  activePmPeriod(): { id: unknown } | null;
  tbRoundPushed(periodId: unknown, bg: unknown): { state: string }[];
  tbRatioScopes(): { units: [unknown, unknown][] };
  tbRatioSettingsFor(bg: unknown, unit: unknown, scopes: { units: [unknown, unknown][] }): { on: boolean; ticks: Record<string, boolean> };
  planCheckinsEnded(): boolean;
  gradehAudiences(u: Obj): string[];
  journeyLeaderViews(u: Obj): string[];
  journeyViews(u: Obj): string[];
  viewTitle(u: Obj, v: string): string;
  viewNotOpen(u: Obj, v: string): boolean;
  cycleModuleOn(name: string): boolean; // cycle_module_on(name, db, active cycle)
  activeCycleName(): string | null; // active_cycle(db)["name"], asked only on the record view (its ctx carries no cycle)
  gradehDashAlone(u: Obj, cycle: unknown): unknown; // truthy = a Grade H Appraisal is all that runs for them
  windowLatePass(u: Obj, cell: unknown, cid: number): { until_at: string }[] | null; // _window_late_pass, asked only for a closed cell
  reopenEnds(uid: unknown, cell: unknown, cid: number): (string | null)[]; // _reopen_ends: the open reopens they hold here, each its end in UTC (null = no end)
  // AI+ Learning is its own area, not ported yet: these are its answers, and only its fixed words live here.
  lmsAcademyShown(): boolean;
  lmsAcReqMine(): { title: string; chip: string }[]; // their own required courses; chip = "<state> · <due>"
  askHasReports(): boolean; // _ask_has_reports(current_user())
  lmsSelfOn(u: Obj): boolean;
  lmsCeoScope(u: Obj): unknown; // null = no BU or BG CEO scope
  lmsBuceoStepHolder(u: Obj): boolean;
  activeCycleId(): number | null;
  askCells(u: Obj): [unknown, string, string][]; // _ask_cells (38095): a hook
  cycleUnusedWhy(cycle: unknown, cell: unknown): unknown; // _cycle_unused_why: truthy skips the cell
  windowDates(cell: unknown, cid: number): [string | null, string | null];
  windowState(cell: unknown, cid: number): string;
  quickStartHeld(uid: unknown, cell: unknown, cid: number): unknown;
  urlFor(endpoint: string, kwargs?: Record<string, string>): string;
  displayCompany(bg: unknown, company: unknown): string;
  displayBg(bg: unknown): string;
}

export interface AskFactsOut { lines: string[]; links: Record<string, AskLink> }

// Python truthiness, `or`, `%` formatting and KeyError, for a faithful port.
const py = (x: unknown): boolean => {
  if (x == null || x === false || x === 0 || x === '') return false;
  if (Array.isArray(x)) return x.length > 0;
  if (typeof x === 'object') return Object.keys(x as object).length > 0;
  return true;
};
const or = (a: any, b: any): any => (py(a) ? a : b);
const pys = (v: unknown): string => (v == null ? 'None' : v === true ? 'True' : v === false ? 'False' : String(v));
const pf = (fmt: string, ...a: unknown[]): string => {
  let i = 0;
  return fmt.replace(/%([sd%])/g, (_m: string, c: string) => {
    if (c === '%') return '%';
    const v = a[i++];
    return c === 'd' ? String(Math.trunc(Number(v))) : pys(v);
  });
};
/** A required dict key: Python's `d["k"]` raises KeyError. */
const K = (o: any, k: string): any => {
  if (o == null || typeof o !== 'object' || !(k in o)) throw new Error('KeyError: ' + k);
  return o[k];
};
const G = (o: any, k: string): any => (o == null ? undefined : o[k]);
/** `x[0]`: Python raises IndexError on an empty list. */
const first = (a: any): any => {
  if (!Array.isArray(a) || a.length === 0) throw new Error('IndexError: [0]');
  return a[0];
};
const norm = (x: unknown): unknown => (x === undefined ? null : x);
const repl = (s: string, a: string, b: string): string => s.split(a).join(b);

const KPI_RATING_SENTENCE = 'Some KPIs are rated 1 to 5 by their own words: you pick the rating that fits, not a figure.';
const ASK_KPI_NR_FACT = 'KPI NOT RELEVANT (from the next review cycle on, not the 2026 Year-End): a line manager can set one of a person\'s KPIs as not relevant for the cycle, in their Team review, with a reason, using the Not relevant link under the figure box on that KPI. It then counts for 0% and its weight goes to the person\'s other KPIs, shared equally or as the line manager sets it; the person\'s figure and remark for it stay on their record. The person is not told while the cycle runs: they see their own entries, as they filled them, until the final result is released, and get an email then; the line shows as Not counted on the released result. Their HOD and the leaders who calibrate them see it with the reason. Until the line manager confirms and locks it can be put back; once they have, it is final for this cycle (anything else: ask Group People). Never say whose KPI was taken out, never give a weight, score or result, and never say you can set it: only the line manager does, in their own screen.';
const ASK_TBOX_STEP_LINE = '- Your Talent Box step: the super admin named you for it. Your calibration has three steps in the bar above the table: Performance, Potential, then the Talent Box. Each table ends in Save and go on (not a Lock); the Talent Box step opens once both are saved, with your group\'s people on the same card the BG CEO uses, and the same curve rule. Its Lock opens only when both curves fit; after it, your Talent Box is read only and with your BG CEO, who has the last word. Your placements there are not final results. Who has the step is set by the super admin, by name. Only guide them: no figure, band or name.';
const DASH_LEAD_NAME: Record<string, string> = { 'AI+ Dept Review': 'Department review', 'AI+ Calibration': 'Calibration', 'AI+ Talent Box': 'Talent Box' };
export const GH_OFFLINE_WHAT0 = 'Your appraisal was done offline with Group People and recorded on AI+ OneHR. It is final: there is no form to fill in and nothing to acknowledge. Your final result shows on My Appraisal once it is released.';
const GH_OFFLINE_Q0 = 'Talk to your line manager, or ask Group People: group.people@example.com.';
const TB_R1_FIT_SMALL = 10;
const TB_RATIO_STATUSES: readonly (readonly [string, string])[] = [['pip', 'PIP/Improvement'], ['core', 'Solid Core'], ['star', 'Star'], ['super', 'Super Star']];
const TB_RATIO_STATUS_KEYS: readonly string[] = ['pip', 'core', 'star', 'super'];
const TB_RATIO_LOCK_TIERS: readonly string[] = ['bgceo'];
const CHAIRL_VIEW = 'chairlead';
// The cycle module a calendar cell belongs to (_REMINDER_CELL_MODULE, then _PILL_CELL_MODULE: the first names every cell the second does).
const CELL_MODULE: Record<string, string> = {
  pm_setting: 'pm', pm_setting_approve: 'pm', pm_results: 'pm', pm_approve: 'pm', tc_self: 'tm', tc_approve: 'tm', f360: 'tm', idp_self: 'idp',
  idp_review: 'idp', pm_hod: 'pm', pot_hod: 'calibration', pm_buceo: 'pm', pot_buceo: 'calibration', tb_bgceo: 'calibration',
};
// LATE_LM_CELL's values and LATE_CEO_CELLS: a late pass here covers one report, unit or group, not the whole part.
const LATE_SCOPED_CELLS: readonly string[] = ['pm_approve', 'tc_approve', 'idp_review', 'pm_buceo', 'pot_buceo', 'tb_bgceo'];
/** `_cycle_label`: a cycle's name as people read it, never the "(staging)" suffix. */
const cycleLabel = (name: unknown): string => String(or(name, '')).replace(/\s*\(staging\)\s*$/, '').trim();
/** `chip.split(" · ", 1)[1]`: IndexError where the chip has no second part. */
export const chipDue = (chip: string): string => {
  const i = chip.indexOf(' · ');
  if (i < 0) throw new Error('IndexError: chip');
  return chip.slice(i + 3);
};
const ASK_MARK_LIST: readonly string[] = ASK_MARKS;

/** `_ask_facts` (38228-38675): the lines Ask OneHR may use and the links it may point to. Never a result. */
export function askFacts(world: AskFactsWorld, u: Obj, ctx: Obj): AskFactsOut {
  const lines: string[] = [];
  const links: Record<string, AskLink> = {};

  const link = (label: any, source: string, o: { href?: any; panel?: any; arg?: any; mark?: any; history?: boolean } = {}): string => {
    const href = norm(o.href), panel = norm(o.panel), arg = norm(o.arg), mark = norm(o.mark), history = o.history ?? false;
    if (!(py(href) || py(panel) || py(mark) || history)) return '';
    for (const k of Object.keys(links)) {
      const v = links[k];
      if (norm(v.href) === href && norm(v.panel) === panel && norm(v.arg) === arg && norm(v.mark) === mark && Boolean(v.history) === history) return k;
    }
    const key = 'L' + (Object.keys(links).length + 1);
    const rec: AskLink = { label: norm(label) as string, source, href: href as string | null, panel: panel as string | null, arg: arg as string | null, mark: mark as string | null };
    if (history) rec.history = true;
    links[key] = rec;
    return key;
  };

  const w: Obj = or(ctx.welcome, {});
  const pnl: Obj = or(ctx.panel, {});
  lines.push('ON A PHONE: AI+ OneHR works on a phone with the same check-in and dashboard. The To do list (the panel on the left on a computer) is a To do button under the top bar that opens it from the bottom, and Ask OneHR is the card at the foot of the dashboard (Any questions? Ask OneHR). A few wide screens, like tables, are easier on a computer.');
  lines.push('THE AI+ PANEL (1 Dec 2026): on a computer, drag the panel\'s right edge to make it wider (up to 600px, never so wide that the page beside it is cramped); double-click the edge to go back to the usual width; the width is kept on every page in this browser. New chat, the pencil button at the top of the panel, starts a fresh conversation straight away, with no question asked. Fold, the double arrow, tucks the panel away.');
  if (world.chatHistoryOn()) lines.push('CHAT HISTORY: every chat in the AI+ panel is saved. The clock button left of New chat in the panel header opens Chat history: past chats with a search box and All / This page. Open one to read it and carry on, or Open in its page for a chat from another page. New chat starts at once; the old one is already saved. Chats are kept 6 months after the last message, then deleted. Check-in and appraisal chats close with their page and are hidden once its deadline passes. They can delete a chat any time from its ... menu. A saved chat is never sent to the AI unless they continue it. Say nothing about who else can read chats.');
  lines.push('FEEDBACK: when you finish your part of the AI+ check-in, a small card at the bottom right asks how it went (five faces, then an optional line). It is optional and asked once for each part you finish; closing it counts as your one time, and it never affects a rating.');
  lines.push('WRITE WITH AI: every remark box in the AI+ check-in has a Write with AI menu with four choices: Help me write it, Help me elaborate it, Help me refine it and Help me improve clarity (the last three need a few words in the box first; a remark over its limit also gets Shorten it with AI). A pick puts a ready-made request in the chat; the AI+ agent answers there with a draft and they ask for changes there. It only uses what they have said and their record, and adds no figure, name or date they did not give. Nothing is saved until they say yes; the wording then sits in the remark box to read and edit before they save and submit. A remark should be in their own words, so if another AI tool helped draft it they should check it says what they mean.');
  let c27 = false;
  try { c27 = world.career27Ye(); } catch { c27 = false; }
  if (c27) lines.push('CAREER PLAN IN THE 2027 YEAR-END: they pick Happy where I am or a role, and the AI suggests development goals from the gaps in their current role (and the role\'s gaps if they picked a role). With a role they also write a 1-3 year plan and a 5 year plan (300 words each) and say where they would like to go. It is for their own reference: nothing is shared now, and their line manager reads it in the next Early Year. A role is an aim, never a promotion. Never say they share it, send it or wait for a review.');
  lines.push('A CLOSED PART: after a part\'s last day it can be read, not changed. If they missed it, say to ask Group People (Get Help, in the Account menu, reaches them): only Group People can open a closed part again, for one person and until a time they set. NEVER promise it, say it will be given, or say you can open it.');
  lines.push('A PART OPENED EARLY: where Group People has switched on Quick start, a leader\'s part (a line manager\'s review, an HOD\'s Department Review, a BU CEO\'s or calibrator\'s calibration, a BG CEO\'s Talent Box) can open before its start date, for that leader only, once everyone they were waiting on has finished. Their card then says it is open and the closing date does not change. A line manager or BG CEO is emailed; an HOD, BU CEO or calibrator is told by their Ready for you note. If their part still says it opens on a date, the people before them are not all done yet. Never promise it will open early.');
  lines.push('A KPI OR COMPETENCY ADDED LATER: Group People may add a KPI line or a competency after you have started or submitted your KPI check-in or your competency self-assessment. If they do, you get an email, and in OneHR only the new item is open for you, to fill in and submit. Everything you already submitted stays exactly as it is, your overall remark included, and you can fill the new item in even after the part\'s last day, until your results are released. Never promise that it will happen for someone, and never say Group People changes what you submitted.');
  for (const m of or(G(or(ctx.panel, {}), 'modules'), []) as Obj[]) {
    for (const p of or(G(m, 'parts'), []) as Obj[]) {
      if (py(G(p, 'late')) && py(G(p, 'note'))) {
        lines.push(pf('OPEN FOR YOU: your %s is open for you until %s (it closed for others). Say that time if they ask.', String(or(G(p, 'name'), 'part')).toLowerCase(), repl(K(p, 'note'), 'Open for you until ', '')));
      } else if (py(G(p, 'until'))) {
        lines.push(pf('OPEN FOR YOU: your %s is open for you until %s (it closed for others). Say that time if they ask; once it has passed they can\'t change it, and Group People is who to ask. Never promise more time.', String(or(G(p, 'name'), 'part')).toLowerCase(), K(p, 'until')));
      }
    }
  }
  lines.push('WHAT\'S NEW: What\'s new, in your Account menu at the top right on every page, lists the changes in AI+ OneHR that they can use, newest first; a new one pops out once at their next visit to the dashboard. Say where it is; never list or invent a change yourself.');
  lines.push('A COLLEAGUE THEY DON\'T KNOW: if they are asked to rate someone in the 360 they don\'t know or don\'t work with, tell them not to guess, skip them or give a neutral rating, and to open Help in the account menu, choose Report a problem and tell Group People, who will look at their 360 list. Never promise the colleague will be removed.');
  lines.push('GET HELP: Get Help, in your Account menu at the top right on every page, has quick answers for the page you\'re on and Report a problem, which reaches Group People with a reference; their reply shows there under Your reports.');
  lines.push('KPI CHECK-IN: ' + KPI_RATING_SENTENCE + ' Read all, under a KPI\'s name, shows what each rating means.');
  lines.push(ASK_KPI_NR_FACT);
  lines.push('TRANSFERRED: someone who changed role and KPIs between Mid-Year and Year-End can be marked Transferred by Group People. Their Year-End KPI result then counts their Mid-Year KPI score and their Year-End KPIs, in shares Group People set for that person. Their leaders see a grey Transferred tag beside their name, and the person has a Year-End / Mid-Year switch on their KPI view until their result is released to them. Say only that; never say who is transferred, give a share or a figure, or promise a person will be marked: that is Group People\'s call.');
  if (world.lmsOn()) lines.push('SEARCH BOXES: the search boxes in Learning suggest matches as you type, from 2 letters; pick one or press Enter to search.');
  lines.push(pf('ABOUT YOU: %s (%s), %s.', or(w.first_name, ''), or(w.subtitle, ''),
    or(or(world.displayCompany(K(u, 'business_group'), K(u, 'company')), world.displayBg(K(u, 'business_group'))), 'no business group on record')));
  const cyc: Obj | undefined = ctx.cycle;
  if (py(ctx.record_gh) || (py(cyc) && py(ctx.awaiting_open) && py(G(or(G(or(ctx.awaiting, {}), 'gh'), {}), 'under_way')))) {
    const name = py(ctx.record_gh) ? world.activeCycleName() : K(cyc, 'name');
    lines.push(pf('THIS CYCLE: %s. Their Grade H Appraisal is on the My Appraisal page; no other part is open.',
      cycleLabel(name)));
  } else if (py(cyc) && py(ctx.awaiting_open)) {
    lines.push(pf('THIS CYCLE: %s has started, but nothing in it is open yet: there is no check-in to do until Group People opens it.', K(cyc, 'name')));
  } else if (py(cyc)) {
    lines.push(pf('THIS CYCLE: %s is open%s%s%s.', K(cyc, 'name'),
      py(pnl.early_year) ? ' (an Early Year: KPI setting and its approval only, no results)' : '',
      py(ctx.ends_on) ? pf(', closing %s', K(ctx, 'ends_on')) : '',
      G(ctx, 'days_left') != null ? pf(' (%d days left)', K(ctx, 'days_left')) : ''));
  } else {
    lines.push('THIS CYCLE: no cycle is open; your dashboard shows your record.');
  }
  for (const l of world.askOnewayLines(u, ctx)) lines.push(l);
  const here: Obj = or(ctx.here, {});
  if (py(here)) {
    lines.push(pf('WHAT NEEDS YOU NOW (the You are here card) [%s]: %s.', link('You are here', 'Your dashboard', { mark: 'here' }), G(here, 'head') === undefined ? '' : G(here, 'head')));
    for (const a of or(here.acts, []) as Obj[]) {
      const lbl = ['Your AI check-in', 'Your KPI setting'].includes(G(a, 'tag')) ? G(a, 'button') : pf('%s: %s', G(a, 'tag'), G(a, 'title'));
      const k = link(or(lbl, G(a, 'title')), 'Your dashboard', { href: G(a, 'url') });
      let due: string = or(G(a, 'due'), '');
      due = /^(was )?(due|closes)\b/i.test(due) ? due : (py(due) ? 'due ' + due : '');
      lines.push(pf('- %s: %s%s%s [%s]', G(a, 'tag'), G(a, 'title'), py(G(a, 'sub')) ? pf(' (%s)', K(a, 'sub')) : '', py(due) ? pf(', %s', due) : '', k));
    }
    const todo: Obj[] = or(here.learn_todo, []);
    for (const a of todo) {
      lines.push(pf('- AI+ Learning, in the Your record tray: %s%s [%s]', G(a, 'title'), py(G(a, 'sub')) ? pf(' (%s)', K(a, 'sub')) : '',
        link(or(G(a, 'button'), G(a, 'title')), 'Your learning', { href: G(a, 'url') })));
    }
    if (or(here.learn_todo_n, 0) > todo.length) lines.push(pf('- AI+ Learning: %d To do in all in the Your record tray [%s]', K(here, 'learn_todo_n'), link('Open To do', 'Your learning', { href: '/dashboard?learn=todo' })));
    for (const wt of or(here.waits, []) as unknown[]) lines.push(pf('- you are waiting on someone else: %s', wt));
    if (py(here.not_required)) lines.push(pf('- %s', K(here, 'not_required')));
    if (py(here.done)) {
      const sm: Obj = or(here.summary, {});
      const k = link(or(G(sm, 'button'), ''), 'Your dashboard', { href: G(or(here.summary, {}), 'url') });
      lines.push(pf('- %s%s', K(here, 'done'), py(k) ? pf(' [%s]', k) : ''));
    }
  }
  const rail: Obj | undefined = ctx.rail;
  if (py(rail)) {
    lines.push(pf('THE CYCLE, STEP BY STEP (%s, %s, %d of %d done) [%s]:', ctx.mode === 'running' ? 'the steps at the top of Your next step' : 'the rail across the top',
      K(rail, 'title'), K(rail, 'done'), K(rail, 'total'), link("The cycle's steps", 'Your dashboard', { mark: 'rail' })));
    for (const s of K(rail, 'steps') as Obj[]) {
      const k = py(G(s, 'url')) ? link(pf('%s: %s', K(s, 'who'), K(s, 'name')), 'Your dashboard', { href: G(s, 'url') }) : '';
      lines.push(pf('- %s · %s: %s%s%s', K(s, 'who'), K(s, 'name'), or(G(s, 'word'), py(G(s, 'word')) ? '' : K(s, 'state')),
        py(G(s, 'line')) ? pf(' (%s)', K(s, 'line')) : '', py(k) ? pf(' [%s]', k) : ''));
    }
  }
  const ghOwn: Obj | undefined = or(or(G(or(ctx.not_in, {}), 'gh'), G(or(ctx.awaiting, {}), 'gh')), ctx.record_gh);
  if (py(ghOwn)) {
    const k = link('My Appraisal', 'My Appraisal', { href: K(ghOwn, 'url') });
    lines.push(pf('YOUR OWN REVIEW THIS CYCLE IS YOUR GRADE H APPRAISAL, on the My Appraisal page: %s%s', K(K(ghOwn, 'row'), 'gh_own'), py(k) ? pf(' [%s]', k) : ''));
  } else if (py(ctx.not_in)) lines.push(pf('YOU ARE NOT IN THIS CYCLE\'S OWN REVIEW: %s', G(ctx.not_in, 'why') === undefined ? '' : G(ctx.not_in, 'why')));
  const team: Obj | undefined = ctx.team;
  if (py(team)) {
    const kAll = link('Your Team review', 'Your AI check-in', { href: G(team, 'url') });
    lines.push(pf('YOUR TEAM (who is waiting; never anyone\'s result)%s:', py(kAll) ? pf(' [%s]', kAll) : ''));
    for (const p of or(G(team, 'parts'), []) as Obj[]) {
      const k = py(G(p, 'turn')) ? link(pf('Team review: %s', K(p, 'name')), 'Your AI check-in', { href: G(p, 'url') }) : '';
      lines.push(pf('- %s: waiting on you: %s; still writing theirs: %s%s', K(p, 'name'),
        or((or(G(p, 'turn'), []) as Obj[]).map((r) => K(r, 'name')).join(', '), 'nobody'),
        or((or(G(p, 'wait'), []) as Obj[]).map((r) => K(r, 'name')).join(', '), 'nobody'), py(k) ? pf(' [%s]', k) : ''));
    }
  }
  const sc27: Obj | undefined = ctx.scope27;
  if (py(sc27) && py(G(sc27, 'counts'))) {
    const n = K(sc27, 'counts');
    const scopeWord: Record<string, string> = { bg: 'group', bu: 'BU', dept: 'department' };
    const sk = K(sc27, 'scope');
    lines.push(pf('YOUR KPIs CARD (counts only): %d people in your %s, %d in Draft, %d Final, %d Viewed. The card lists them with a BU or department pick and a search; click it for the full list, and a person to see their final KPIs (none while they are in Draft).', K(n, 'total'), typeof sk === 'string' && Object.prototype.hasOwnProperty.call(scopeWord, sk) ? scopeWord[sk] : 'team',
      K(n, 'draft'), K(n, 'final'), K(n, 'viewed')));
  }
  for (const c of or(ctx.leaders, []) as Obj[]) {
    const k = link(or(or(G(c, 'button'), G(c, 'name')), ''), 'Your AI check-in', { href: G(c, 'url') });
    const dest: string = or(G(c, 'dest'), '');
    lines.push(pf('YOU LEAD: %s, %s%s', Object.prototype.hasOwnProperty.call(DASH_LEAD_NAME, dest) ? DASH_LEAD_NAME[dest] : or(or(G(c, 'dest'), G(c, 'name')), ''),
      or(G(c, 'sub'), ''), py(k) ? pf(' [%s]', k) : ''));
  }
  if (py(ctx.leaders) && world.readyRules().enabled) lines.push('READY NOTES: when the tier below a leader has finished, OneHR emails them once for that department, unit or Calibration Group. An HOD hears when every line manager\'s team in their department has finished KPI moderation and Competency review; a BU CEO or a Calibrator, when every HOD in their unit or Calibration Group has submitted their Department Review. The email says whether their own part is open (start now) or the day it opens, and carries counts and department names only, never a person\'s result. It goes with the next morning check, so it can arrive the morning after.');
  lines.push('THE DASHBOARD, CARD BY CARD (where things are; what a card says is not given to you):');
  const rec: Obj = or(ctx.rec, {});
  const last: Obj = or(rec.last, {});
  if (ctx.mode === 'running') {
    const one = py(ctx.one_page); // the one-page dashboard: one card, Where you stand, no BU | Own switch
    const own = py(ctx.own_view) ? pf(one ? '; your own entries this cycle are under See all on the same card, until your final result is released [%s]' : '; its Own switch shows your own entries this cycle, until your final result is released [%s]', link('Your own results', 'Your dashboard', { mark: 'own' })) : '';
    if (py(ctx.bu_status)) {
      if (world.calibTboxNamed(K(u, 'id')) && py(world.calibTboxScopes(K(u, 'id')))) lines.push(ASK_TBOX_STEP_LINE);
    }
    if (py(G(or(ctx.bu_status, {}), 'group'))) {
      lines.push(pf('- %s: your group\'s people, each department\'s reviews and whether each axis is ready to lock [%s]%s; with more than one unit or group, %s', one ? 'Where you stand (top card), your Calibration Group' : 'Your Calibration Group (right, top)',
        link(one ? 'Where you stand' : 'Your Calibration Group', 'Your dashboard', { mark: 'stand' }), own, one ? 'pick it on the same card' : 'a pill for each above it'));
      if (G(or(ctx.bu_status, {}), 'group_tag') === 'BGCFO') lines.push(pf('- You calibrate as a BG CFO (BGCFO): the Calibrator role under another name, with the same abilities. Your AI+ check-in tab%s BGCFO, not CG.', one ? ' reads' : ' and the card\'s switch beside Own read'));
    } else if (py(ctx.bu_status)) {
      lines.push(pf('- %s: each axis and department, ready to lock or not [%s]%s%s', one ? 'Where you stand (top card), your unit\'s status' : 'Where your BU is (right, top)',
        link(one ? 'Where you stand' : 'Where your BU is', 'Your dashboard', { mark: 'stand' }), own,
        py(G(or(ctx.bu_status, {}), 'units')) ? pf('; with more than one unit or group, %s', one ? 'pick it on the same card' : 'a pill for each above it') : ''));
      lines.push('- Once a BU CEO locks both performance and potential, the AI+ check-in\'s chat closes and a Calibration summary card shows the unit\'s Talent Box as they placed it: who they moved, when each part was locked, and a click on a box lists who is in it (read only). These are their placements, not final results; it goes to their BG CEO for final calibration. Only guide them to it: no figure, band or name.');
    } else if (py(ctx.bg_status)) {
      lines.push(pf('- %s: each business unit\'s calibration and Talent Box [%s]%s', one ? 'Where you stand (top card), your group\'s status' : 'Where the group is (right, top)',
        link(one ? 'Where you stand' : 'Where the group is', 'Your dashboard', { mark: 'stand' }), own));
    } else if (py(G(or(ctx.not_in, {}), 'gh'))) {
      lines.push(pf('- My Appraisal (right, top): where your Grade H Appraisal stands, and the way to it [%s]', link('My Appraisal', 'Your dashboard', { mark: 'stand' })));
    } else if (py(ctx.not_in)) {
      lines.push(pf('- Not in this cycle\'s review (right, top): why, and what is still yours [%s]', link("Not in this cycle's review", 'Your dashboard', { mark: 'stand' })));
    } else {
      const rows: string[] = [];
      for (const r of or(ctx.standing, []) as Obj[]) {
        const shown = or(or(G(r, 'band'), G(r, 'value')), G(r, 'text'));
        rows.push(pf('%s: %s', K(r, 'label'), py(shown) ? 'in the card' : or(G(r, 'pending'), 'not yet')));
      }
      lines.push(pf('- Where you stand (right, top): your own entries this cycle, until your final result is released -- %s [%s]', or(rows.join('; '), 'nothing yet'), link('Where you stand', 'Your dashboard', { mark: 'stand' })));
    }
    if (py(ctx.subs)) {
      lines.push(pf('- Who has submitted: your own people, part by part, and who is yet to submit, in a panel beside the dashboard [%s]; it never shows a result, and nothing downloads from it', link('Who has submitted', 'Your dashboard', { panel: 'subs', arg: K(first(K(ctx.subs, 'scopes')), 'key'), mark: 'subs' })));
    }
    if (G(or(ctx.bg_status, {}), 'scope') === 'group') {
      lines.push('- Under your Talent Box\'s title one line says how your call and the BG CEO\'s combine (yours replaces theirs, or both count by their weights); where Group People has switched on No BG CEO for your group, anyone whose business group has no BG CEO takes your call at 100 : 0, and the line says how many. The super admin decides each final band.');
      lines.push('- On your Talent Box one Filter line narrows who you see: Segment (the names Group People gave each batch of people) first, then, where Group People has switched them on for your group, business group, line manager (each person\'s direct line manager), department, job grade, cost centre or branch; business group and line manager also add their column to the list in View all. A tick applies as you make it, so tick several values in a chip to see people in any of them; each chip counts within the picks before it. It only narrows the view: no band, lock or move changes, and the lock still covers the whole group.');
    } else if (py(ctx.bu_status) || py(ctx.bg_status)) {
      lines.push('- On the calibration screens one Filter line narrows who you see, by department, job grade, cost centre or branch (the Talent Box also by calibrator), where Group People has switched it on for your unit (a calibrator: for you); a tick applies as you make it, so tick several values in a chip to see people in any of them. It only narrows the view: no band, lock or move changes, and the lock still covers the whole unit.');
    }
    if (py(ctx.bu_status) || py(ctx.bg_status) || (or(G(or(ctx.subs, {}), 'kinds'), []) as unknown[]).includes('hod')) lines.push('- In a calibration or Department Review chat, ask what someone wrote ("what did her line manager write?") and AI+ reads out, in the chat, the remarks that person\'s page shows you, each under who wrote it: never a draft, a 360 comment or who gave it.');
    if (py(ctx.bg_status)) lines.push('- On a computer your Talent Box shows the grid; View all at its top right opens the whole list, with the same filters, in a window over the page, and Close or Esc brings the grid back with every move you made. A phone switches between Grid and List.');
    if (py(ctx.bg_status) && G(or(ctx.bg_status, {}), 'scope') !== 'group' && py(K(u, 'bgceo_bg'))) {
      const pp = world.activePmPeriod();
      const ru = py(pp) ? world.tbRoundPushed(K(pp, 'id'), K(u, 'bgceo_bg')) : [];
      if (ru.length > 0) {
        const open = ru.filter((x) => K(x, 'state') === 'open');
        lines.push(pf('- TALENT BOX, PAT UPDATED [%s]: Group People entered the actual PAT for %d of your business units and the curve changed, so they are open again on your Talent Box (%d still open). Its Calibration bar has Calibration round 1 (your earlier box, read only) and Calibration round 2 (where you place people again, starting from your placements, with Suggest with AI on the PAT bar, which also shows the lock-by day). Only guide them there: no figure, band or name, and never say what Suggest with AI would move.', link('Open the Talent Box', 'Your dashboard', { href: world.urlFor('review_journey', { view: 'bg', stage: 'talent_box' }) }), ru.length, open.length));
      }
    }
    if (py(ctx.bg_status) && G(or(ctx.bg_status, {}), 'scope') !== 'group' && py(K(u, 'bgceo_bg'))) lines.push(pf('- TALENT BOX, NO AI+ CALIBRATION UNASKED: AI+ never moves a band on its own; it moves one only when they click to use it (Round 2\'s Suggest with AI proposes moves, and nothing changes until they click Apply). Until 27 Nov 2026, a business unit of %d people or more that its BU CEO didn\'t calibrate was placed on the curve by AI+ after the BU CEO\'s deadline; such a unit carries a dismissible note saying how many people AI+ moved, and Show moved lists them. They can move anyone into a status with room, and nothing is final until they lock the unit; that past AI calibration never holds the Lock back (a talent status ratio, when Group People set one, still can). Group People can undo it; AI+ never fits the unit again. Only guide them there: no unit, figure, band or name.', TB_R1_FIT_SMALL));
    if (py(ctx.bg_status) && G(or(ctx.bg_status, {}), 'scope') !== 'group' && py(K(u, 'bgceo_bg'))) {
      const sc = world.tbRatioScopes();
      const bg = K(u, 'bgceo_bg');
      let tg = [world.tbRatioSettingsFor(bg, '', sc)];
      for (const [b, un] of K(sc, 'units') as [unknown, unknown][]) if (b === bg) tg.push(world.tbRatioSettingsFor(bg, un, sc));
      tg = tg.filter((x) => py(K(x, 'on')) && TB_RATIO_LOCK_TIERS.includes('bgceo'));
      if (tg.length > 0) {
        const tk: Record<string, boolean> = {};
        for (const k of TB_RATIO_STATUS_KEYS) tk[k] = tg.some((x) => py(K(K(x, 'ticks'), k)));
        lines.push(pf('- Talent Box ratio: Group People set how many people each talent status should hold in a unit (%s; any other status has no limit), as a target for the unit\'s PAT curve plus or minus an allowance of a number of people set by the unit\'s size (Group People\'s allowance table). A status at its maximum is full: nobody can be moved into it until someone moves out; each box\'s heading in the Talent Box shows its count against the target and allowance, marks a box off the curve in red with how many need to move in or out, and a TO LOCK line says which moves bring it in. Lock waits for the curve. It turns on once every status fits. The way on: make those moves, or ask Group People about the ratio. Never say who is in which status.', TB_RATIO_STATUSES.filter(([k]) => tk[k]).map(([, wd]) => wd).join(', ')));
      }
    }
  } else {
    if (py(last.own) && py(rec.card)) {
      lines.push(pf('- Your %s results (left, top): your talent status once Group People releases it to you, with an Open your %s button for the record behind it, and Your 360 report [%s]', or(last.name, "last cycle's"), or(G(or(K(rec, 'card'), {}), 'title'), 'report card'),
        link(pf('Your %s results', or(last.name, 'last')), 'Your dashboard', { mark: 'res' })));
    } else if (py(last.own)) {
      lines.push(pf('- Your %s results (left, top): your final bands and talent status, once Group People releases them, with an AI read of the cycle [%s]', or(last.name, "last cycle's"), link(pf('Your %s results', or(last.name, 'last')), 'Your dashboard', { mark: 'res' })));
    }
    if (py(rec.led)) lines.push(pf('- What you led: your people\'s results, once released to you [%s]%s', link('What you led', 'Your dashboard', { mark: 'led' }),
      py(K(rec.led, 'open')) ? pf(' [%s]', link('Open What you led', 'Your record', { panel: 'led' })) : ''));
    if (py(rec.plan)) {
      lines.push(pf(world.planCheckinsEnded() ? '- This year: your plan, for your own reference [%s]' : '- This year: your plan, and your plan check-ins [%s]', link('Open your Career Plan', 'Your record', { panel: 'plan', arg: G(K(rec, 'plan'), 'year'), mark: 'plan' })));
      lines.push('- Career Plan roles: Group People can suggest roles for one person; they show in that person\'s Career Plan as Suggested by Group People. A suggested role one grade up from their grade is their recommended next step.');
      lines.push('- Career Plan roles, Skills match: a role tagged Skills match is in the person\'s own job family, from their grade to two grades up, one where they already hold at least 3 of its 5 competencies at the level it needs and their job\'s own routes do not offer it. At most three show, after the recommended step and the roles Group People suggested. It is an aim to plan development around, never a promotion and never a view on who should move; the recommended next step does not change.');
    }
  }
  const hist: unknown[] = or(ctx.record_all, []);
  lines.push(pf('- Your history (%s): your past years, each with its talent status once it is released to you (%d on record); a year opens its report card [%s]%s', ctx.mode === 'running' ? 'while a cycle runs, Past years at the foot of Where you stand, or its own card' : 'below, left', hist.length, link('Your history', 'Your dashboard', { mark: 'hist' }),
    hist.length > 0 ? pf(' [%s]', link('Open your full record', 'Your record', { panel: 'records', mark: 'hist' })) : ''));
  if (py(ctx.history_on)) lines.push(pf('- Your closed-cycle history: once a cycle has closed, a drawer on the right opens that cycle, read only: your own record, and for a leader the people they led there, by team, department, unit or business group (a Full user role; Basic sees their own result only). It shows only results already released to the person or to their leaders; the rest reads Not released [%s]', link('Open your history', 'Your history', { history: true })));
  const four = ctx.mode === 'running';
  for (const t of or(ctx.tool_cards, []) as Obj[]) {
    const k = link(pf('Open your %s', repl(K(t, 'name'), 'My ', '')), 'Your dashboard', { panel: K(t, 'key'), mark: ASK_MARK_LIST.includes(K(t, 'key')) ? K(t, 'key') : 'tools' });
    if (K(t, 'key') === 'talent') continue; // said once, below; its link is still numbered above
    lines.push(pf('- %s: %s, %s%s [%s]', four ? 'A row on the Where you stand card' : 'Your tools (below, right)', K(t, 'name'), or(G(t, 'line1'), ''),
      py(G(t, 'line2')) ? '; ' + K(t, 'line2') : '', k));
  }
  // The talent pool and the past Talent Boxes: where they are; never who, never a result.
  if (![null, undefined, '', 'No results'].includes(ctx.talent_pool) && !py(ctx.chair)) lines.push(pf('- A row on the Where you stand card: Talent pool, a drawer listing their top talents in their own unit or group, all year, from released results. You do not know who is in it: never name or count anyone [%s]', link('Open your Talent pool', 'Your dashboard', { panel: 'talent', mark: 'talent' })));
  if (py(ctx.past_box) && !py(ctx.chair)) lines.push('- Past Talent Boxes: after results are released to leaders, the results of their BU or group on their dashboard open the Talent Box; pick the year there, List shows that year\'s people and what moved, and a tap on a name shows how that person moved. If the row is not there while KPI setting is open, it returns when KPI setting closes. You hold none of those results: never name, count or describe anyone.');
  const lrn: Obj | undefined = ctx.learn;
  if (py(lrn) && py(G(lrn, 'card'))) {
    const tabs = (K(K(lrn, 'card'), 'tabs') as Obj[]).map((T) => K(T, 'label'));
    lines.push(pf('- %s (%s)%s%s [%s] [%s]', K(K(lrn, 'card'), 'title'), four ? 'a card on the dashboard' : 'below, left',
      tabs.length > 0 ? ', tabs: ' + tabs.join(', ') : '', py(G(lrn, 'stand')) ? ': your own learning this year, ' + K(K(lrn, 'stand'), 'text') : '',
      link('Your learning', 'Your dashboard', { mark: 'learning' }), link('Open my learning record', 'Your dashboard', { href: '/dashboard?learn=todo' })));
    if (world.lmsAcademyShown()) {
      lines.push(pf('- The Academy: Group People L&D\'s online courses (videos, readings, files, quizzes, acknowledgements: a tick and Confirm) taken at their own pace; Start (or Request, where the line manager approves) on the course\'s page; a step counts once OneHR sees it watched or read; a knowledge check is practice (any score), a final assessment must be passed (OneHR marks it, except written answers, which Group People L&D marks, the result waiting until all are marked; scores seen by the person and L&D only); each quiz shows the right answers after every try, once passed or never, as the course sets; out of tries at the final, Group People L&D can give another; a corrected right answer re-marks the try and never takes a pass away; a timed quiz shows its minutes before Start, its clock keeps running if they leave the page, and L&D can add time or reset a final\'s tries; a question can be worth several marks and a question or section can have its own time, shown first, that starts when they open it and locks it when it ends (they move on and cannot go back; the whole-quiz time still applies, whichever ends first wins); finishing gives the hours, XP, badge and certificate %s', link('Open the Academy', 'AI+ Learning', { href: world.urlFor('learning_academy') })));
      const rq = world.lmsAcReqMine();
      lines.push('- A required Academy course: Group People L&D sets who must finish it and by when (a date, or days from joining); it leads their Learning card and the Academy with its due date; email reminders before the date stop once they finish; if late, their line manager is told, then the HOD; nothing else is blocked. ' + (rq.length > 0 ? 'Required of them now: ' + rq.slice(0, 3).map((r) => pf('%s, %s', r.title, chipDue(r.chip))).join('; ') + '.' : 'None is required of them now.'));
      if (world.askHasReports()) lines.push('- Their team\'s required courses (they are a line manager): Your team\'s learning, on its Requests tab, lists each direct report\'s required course as Late, Not started, In progress or finished, with its due date; never a score.');
    }
    lines.push('- Their own learning by chat: "register me for <course>" gives one short card whose Open form opens the one register form (the same form a course\'s page, the calendar and Find learning open: When, For your goal, Cost to you, Approval, Why), where they press Submit and then see each step; "withdraw my <course> request", "rate my course" and "what\'s coming up?" give a card in this panel with its own Withdraw or Submit; you never send anything for them, and nothing goes until they press it. Also "what training should I do?" (ideas in the rules\' order), "I\'m interested in <course>" (Interested / Undo) and "what\'s my level?"; an AI+ button on their Withdraw or Rate form hands the form to this panel (the Register forms have none), and Draft writes a reason only when pressed; a request for a course that needs approval must say why.');
    if (world.lmsSelfOn(u)) lines.push('- Learning they did on their own or outside OneHR\'s calendar ("log my learning", "I did a course"): they log it themselves with Add on their learning record, under My own or Attended: what it was, the dates (up to today, no earlier than 1 January last year), the hours (at most 12 a day), and optionally a Career Plan goal, a certificate and a note. It counts in their hours at once, marked Self, with 10 XP, needs no approval, and is seen by them, their line manager and Group People L&D. They can edit or delete their own. It never changes a competency level or a rating and is never claimed from HRDC. You never log it for them.');
    lines.push('- Before and after a course (ship 5): "what do I need to do before my course?" gives a card for each course with its reading, pre-work and Before quiz and links to Prepare and Start quiz; "where are my quiz results?" gives their own scores with a link to the course\'s record, where their own answers show once the After quiz has closed if the quiz is set to show them (the trainer or Group People L&D sets it: once it closes, only if passed, or never). Only the person sees their answers; the trainer and Group People L&D see a score and pass, the line manager neither. You never mark or tick anything for them.');
    if (world.lmsCeoScope(u) != null) lines.push('- As a BU or BG CEO they can read one person\'s learning profile: Find person on their business unit\'s or group\'s Learning card while a review is running, after three letters of a name or Employee ID. It is read only and shows no band or talent status. People above them (their own managers, the Executive Chairman, a Group Chief) are not in it.');
    const leadKeys = (K(K(lrn, 'card'), 'tabs') as Obj[]).map((T) => K(T, 'key'));
    if (world.lmsBuceoStepHolder(u)) lines.push('- A learning request at the BU CEO step (a step Group People L&D may put in a chain) waits on them as the BU CEO: it is one row in Your next step and in Your department\'s learning\'s Waiting, decided the same way.');
    if (leadKeys.includes('team') || leadKeys.includes('dept')) {
      const team1 = leadKeys.includes('team');
      const drawer = team1 ? "Your team's learning" : "Your department's learning";
      lines.push(pf('- %s: opens from the Learning card\'s Open AI+ Learning button (%s). What waits on them (requests, 3-month check-ins, learning on the job, absences) is one row in Your next step that opens in this panel as cards with Approve / Reject / Confirm / Excuse buttons; ask "what learning waits on me", "nominate my team for training" (an HOD: "nominate my department for training"), "my team\'s learning XP" or "my department\'s learning records" for the same cards. An HOD may nominate their people for any open run, not only in a round: it counts as the line manager\'s step and the line manager is told. A nominee is told at once and has a place (or the waiting list, in turn), and Can\'t go takes them off with a reason the nominator reads. Nominating someone who already took an earlier run of the course shows a warning with their name and that run\'s date first; it never stops the nomination and asks for no extra reason. Whoever nominated may Withdraw their own nomination (under You nominated, on the drawer\'s Nominate or Rounds tab) with a reason, until the next person in the chain approves it, or until the day before the course where nobody else approves; after that Group People L&D. You never withdraw one for them. A name opens that person\'s learning profile (Profile button): their job, five competencies, shared Career Plan goals, hours, level and the runs that fit them (Fits, Partly, Not a fit, On it); a Not a fit nomination needs a line on why them; the profile never shows a band or talent status, and a BU or BG CEO reads it only. AI+ on a profile gives the reason for the first run listed in a few sentences, and asking whether a course is right for a person, by name, does so for any course; it never changes the verdict or nominates. In the drawer\'s Waiting, Open shows one request in full: the person, the goal or gap it builds, their learning this year and recent and next courses, their reason, the cost and the steps, with an AI+ suggestion in fixed words that never decides for them; Return and Reject there need a reason the person reads, and Approve ticked takes several at once. It never shows a band, rating, KPI, 360 result or pay. [%s]', drawer, team1 ? 'Waiting, Nominate, Requests' : 'Waiting, Nominate, Records',
        link('Open ' + drawer.replace('Your', 'your'), 'Your dashboard', { href: pf('/dashboard?learn=%s', team1 ? 'team' : 'dept') })));
    }
  }
  const ghAud = world.gradehAudiences(u);
  if (ghAud.includes('staff')) {
    lines.push(pf('- My Appraisal: your Grade H appraisal is on its own page, not in the AI check-in. You choose English or Bahasa Melayu there, and it shows what to do next. A KPI that shares the unit\'s result (for example Company performance) has no box: Group People fills it once for everyone who shares it, and the weighted result shows once it is filled. A KPI line can show a Target and a Multiplier that Group People set: the part above one hundred percent counts by the Multiplier, and Counts as shows the figure used where that differs from what was typed [%s]', link('Open My Appraisal', 'My Appraisal', { href: world.urlFor('my_appraisal') })));
  } else if (ghAud.includes('offline')) {
    lines.push(pf('- My Appraisal (Offline rating): %s %s [%s]', GH_OFFLINE_WHAT0, GH_OFFLINE_Q0.replace('Talk', 'With a question, talk'), link('Open My Appraisal', 'My Appraisal', { href: world.urlFor('my_appraisal') })));
  }
  if (py(ctx.gradeh) && ghAud.includes('lm')) {
    const gh: Obj = ctx.gradeh;
    lines.push(pf('- Grade H Appraisal (a card of its own, middle of the dashboard): your Grade H staff to appraise, how many are ready for you, with their staff and done%s [%s] [%s]. A KPI line that shares the unit\'s result (for example Company performance) is filled once by Group People, so you cannot change it and you submit without waiting for it. A KPI line can show a Target and a Multiplier that Group People set: the part above one hundred percent counts by the Multiplier, and Counts as shows the figure used where that differs from what was typed', py(G(gh, 'closes_full')) ? ', due ' + K(gh, 'closes_full') : '',
      link('Your Grade H Appraisal card', 'Your dashboard', { mark: 'gradeh' }), link('Open Grade H Appraisal', 'Your team', { href: K(gh, 'url') })));
  }
  if (ghAud.includes('hod')) {
    const ghDept = world.journeyLeaderViews(u).includes('dept');
    lines.push(pf('- Grade H calibration (your AI check-in, %s): your Grade H people\'s potential, then their performance, for you to calibrate and submit (anyone you leave unchanged keeps their line manager\'s band; anyone with no line manager rating needs a band from you first; Submit opens only once the spread fits the reference curve, with no override); it opens once all your Grade H people have acknowledged, or on a fallback date the page shows; a Filter line above the table narrows it by department, cost centre or branch where there is more than one; Fit the curve with AI there suggests the fewest one-band moves, for you to apply with your own remark; the page opens in the AI+ chat, where you can ask AI+ about anyone in it or have it set up a change on a card that you save with your own remark (it never moves, ticks or submits for you). Your Grade H people are the ones Group People\'s Grade H list names you HOD for, else the people whose OneHR HOD you are [%s]', ghDept ? 'the Grade H tab at the top of your Department Review, or your dashboard\'s Your next step, where a Move to H calibration row shows while your stage is open' : 'your dashboard\'s Your next step, where a Move to H calibration row shows while your stage is open; you have no Department Review of your own', link('Open Grade H calibration', 'Grade H tab', { href: world.urlFor('calib_gradeh_hod') })));
  }
  if (ghAud.includes('buceo')) lines.push(pf('- Grade H calibration (your AI check-in, the Grade H tab at the top of your Calibration, or your dashboard\'s Grade H calibration step just before Calibration and its Move to H calibration row for each unit open to you): your unit\'s Grade H people in a Talent Box, for you to calibrate and sign off; a unit\'s sign-off opens once its HODs have submitted, or on a fallback date the page shows; a Filter line above the box narrows it by department, HOD and, where Group People switched them on for the unit, cost centre and branch (what is shown only: the curves and sign-off stay the whole unit\'s); Fit the curve with AI suggests the fewest one-band moves, for you to apply with a remark if you want one; it is optional: they can move anyone and sign off without it; no reason is asked; the sign-off also waits until each ticked talent status fits its target and allowance (each box\'s heading shows its count against the target; Lock waits for the curve); a status at its most is marked Full and a move into it is refused until someone moves out; the page opens in the AI+ chat, where you can ask AI+ about anyone in the box or have it set up a move on a card that you save (it never moves or signs off for you); Move on a person\'s row in the box or in View all moves them in place, as on the BG CEO\'s Talent Box, and a remark is optional, there and on their page; a person tagged Final band · Group People shows at that band and can\'t be moved, and still counts in the cells, the curve and the ratio; Group People may move people on the box for them (tagged set by Group People; they can still move that person) or lock the unit for them (Signed off for you by Group People) [%s]', link('Open Grade H calibration', 'Grade H tab', { href: world.urlFor('calib_gradeh_unit') })));
  const ch: Obj | undefined = ctx.chair;
  if (py(ch)) {
    lines.push('THE EXECUTIVE CHAIRMAN\'S DASHBOARD, CARD BY CARD (where things are; what a card says is not given to you, and you never read a result, a count or a name of someone\'s talent out):');
    lines.push(pf('- The Year-End row (top): your 360 ratings, your leaders\' Talent Box and when results go to leaders [%s]', link('Your Year-End row', 'Your dashboard', { mark: 'chairye' })));
    if (py(G(ch, 'insight'))) lines.push(pf('- The AI insight (below it): a few findings OneHR counted from the released results, each with a link that opens its people in the Group Talent Box [%s]', link('The AI insight', 'Your dashboard', { mark: 'chairins' })));
    lines.push(pf('- Talent by business group: a card for each business group that opens that group in the Group Talent Box [%s] [%s]', link('Talent by business group', 'Your dashboard', { mark: 'chairbg' }), link('Open the Group Talent Box', 'Your dashboard', { href: G(ch, 'box_url') })));
    lines.push('- In the Group Talent Box, once you pick a business group, one Filter line narrows who you see by department, job grade, cost centre or branch (the ones Group People switched on for you), counted within that group; with All business groups it says to pick one first. A tick applies as you make it. It only narrows the view: nothing is placed or locked there.');
    const steps = K(ch, 'steps') as unknown[];
    if (steps.length < 2) throw new Error('IndexError: steps');
    if (py(G(or(steps[1], {}), 'url'))) lines.push(pf('- Your leaders\' Talent Box: where you place your BG CEOs, Group Chiefs and senior leaders, then lock [%s]', link("Your leaders' Talent Box", 'Your dashboard', { href: K(steps[1], 'url') })));
    if (py(G(or(G(ch, 'ratings'), {}), 'url'))) lines.push(pf('- Your 360 ratings: the colleagues waiting on your rating [%s]', link('Your 360 ratings', 'Your dashboard', { href: K(K(ch, 'ratings'), 'url') })));
  }
  if (py(pnl) && !py(pnl.early_year) && world.cycleModuleOn('review')) {
    const views = world.journeyViews(u);
    if (views.length > 0) {
      lines.push('YOUR AI CHECK-IN, BY VIEW:');
      for (const v of views) {
        if (v === CHAIRL_VIEW && world.viewNotOpen(u, v)) continue;
        lines.push(pf('- %s [%s]', world.viewTitle(u, v), link(world.viewTitle(u, v), 'Your AI check-in', { href: world.urlFor('review_journey', { view: v }) })));
      }
    }
  }
  const cid = py(ctx.cycle) ? world.activeCycleId() : null;
  if (py(cid)) {
    const cal: string[] = [];
    const alone = world.gradehDashAlone(u, K(ctx, 'cycle')); // their appraisal is all that runs: list no switched-off part
    for (const [cell, who, what] of world.askCells(u)) {
      const mod = CELL_MODULE[String(cell)];
      if (py(alone) && mod && !world.cycleModuleOn(mod)) continue;
      if (py(world.cycleUnusedWhy(K(ctx, 'cycle'), cell))) continue;
      const [opens, closes] = world.windowDates(cell, cid as number);
      const stt = world.windowState(cell, cid as number);
      const early = stt === 'not_open' && py(world.quickStartHeld(K(u, 'id'), cell, cid as number));
      const late = stt === 'closed' ? world.windowLatePass(u, cell, cid as number) : null;
      if (late && late.length > 0) {
        // closed for others, open for them: the pass's end, never "closed"
        cal.push(pf('- %s (%s): open for you until %s%s (it closed for others)', what, who, whenDisp(myt(first(late).until_at)),
          LATE_SCOPED_CELLS.includes(String(cell)) ? ', only for the people you were given more time for' : ''));
        continue;
      }
      const ends = stt === 'closed' ? world.reopenEnds(K(u, 'id'), cell, cid as number) : [];
      if (ends.length > 0) {
        // reopened for them. Several: the first to end where each opens its own piece, else the last, and no date where one has no end
        const part = LATE_SCOPED_CELLS.includes(String(cell)) || cell === 'f360'; // a 360 reopen is one colleague's
        const dated = ends.filter((e): e is string => py(e)).sort();
        const until = part && dated.length > 0 ? dated[0] : dated.length === ends.length ? dated[dated.length - 1] : null;
        cal.push(pf('- %s (%s): open for you, reopened%s%s (it closed for others)', what, who,
          until ? pf(' until %s', whenDisp(myt(until))) : '', part ? ', only for what was reopened' : ''));
        continue;
      }
      const word: Record<string, string> = { open: 'open', closed: 'closed', not_open: 'not open yet' };
      let state: string;
      if (!early) {
        if (!Object.prototype.hasOwnProperty.call(word, stt)) throw new Error('KeyError: ' + stt);
        state = word[stt];
      } else {
        state = 'open early for you (everyone you wait on is done)';
      }
      cal.push(pf('- %s (%s): %s%s%s', what, who, state, py(opens) && stt === 'not_open' && !early ? pf(', opens %s', whenDisp(opens)) : '',
        py(closes) ? pf(', closes %s', whenDisp(closes)) : ''));
    }
    if (cal.length > 0) {
      lines.push('THE CYCLE CALENDAR for your parts (Malaysia time):');
      for (const l of cal) lines.push(l);
    }
  }
  return { lines, links };
}

/** `_ask_facts_csf` (38817-38831): the CSF Scorecard's lines, appended to the same lines and links. */
export function askFactsCsf(world: AskFactsWorld, u: Obj, lines: string[], links: Record<string, AskLink>): AskFactsOut {
  const line = world.csfFactsLine(u);
  if (py(line)) {
    links['L' + (Object.keys(links).length + 1)] = { label: 'Go to CSF', source: 'CSF Scorecard', href: '/dashboard?view=csf', panel: null, arg: null, mark: 'csf' };
    lines.push(repl(line as string, '[CSFLINK]', '[L' + Object.keys(links).length + ']'));
  }
  if (world.csfOn()) {
    const sline = world.csfCommitFacts(u);
    if (py(sline)) {
      links['L' + (Object.keys(links).length + 1)] = { label: 'Open the signing page', source: 'CSF Scorecard', href: '/csf/commit', panel: null, arg: null, mark: 'csf' };
      lines.push(repl(sline as string, '[SIGNLINK]', '[L' + Object.keys(links).length + ']'));
    }
  }
  return { lines, links };
}
