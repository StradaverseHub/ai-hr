/**
 * Performance Core slice E: Help's fixed answers for the Core screens. Fixed words, never a model (OneHR
 * help_answers, app.py:27413 at cc994df2: "At most HELP_LIST_MAX, fixed words, no model"). The words are OneHR's own
 * HELP_QA (app.py:26339) and HELP_LISTS (app.py:27289), checked word for word against
 * scripts/onehr-parity/fixtures/slice-e-cc994df2.json. This module imports nothing:
 * it cannot reach a model, a database or the network.
 *
 * Two lists live here. `CORE_PAGE_HELP` is what the pages show today: questions about viewing the 2027 record, whose words
 * are in messages/<locale>.json (`performanceCore.help.items`). `CORE_HELP_LISTS` and `coreHelpList` are OneHR's own words
 * for the KPI check-in, moderation and admin screens; no page shows them until those screens exist here, because they
 * describe saving results, attaching files and an agent chat that these pages do not have.
 */

/** HELP_LIST_MAX (app.py:26286): at most five answers a list. */
export const HELP_LIST_MAX = 5;

export type CoreHelpKey =
  | 'adm_button' | 'adm_reports' | 'adm_submitted' | 'kpi_agent' | 'kpi_file' | 'kpi_nr' | 'kpi_rating' | 'kpi_who'
  | 'kpi_wrong' | 'team_ai' | 'team_behalf' | 'team_bulk' | 'team_close' | 'team_mod' | 'text_size' | 'theme';

export type CoreHelpAnswer = {readonly q: string; readonly a: string};

/** HELP_QA's entries for the three lists below (kpi_file's limits come from OneHR's EVIDENCE_* constants). */
export const CORE_HELP_QA: Readonly<Record<CoreHelpKey, CoreHelpAnswer>> = {
  adm_button: {q: "Why is a button missing for me?", a: "Your admin role sets what you can change. The super admin sets roles in Leaders and admins › Roles & access."},
  adm_reports: {q: "Where do Help reports and sign-in requests go?", a: "To the super admin, by email and in Ticketing, below All settings, where OneHR Agent reads each ticket against OneHR's records and suggests what to do. An admin whose role is given Ticketing sees their own people's there. The super admin can also assign a ticket to a BG or BU admin of the person's business group: that admin is emailed, sees it under Ticketing › Tickets, Assigned to you, and replies and closes it."},
  adm_submitted: {q: "Why can't I change a submitted result?", a: "Admins never edit a submission. Reopen, on the person's page, sends it back to them with your reason. A leader's review or calibration is unlocked, or given more time, from Lock status or from the leader's page: their role chip. A line manager's own review of one person gets more time from that person's page. For a calibrator named for the Talent Box step, the super admin's Unlock can reopen only their Talent Box, or one table with it, and keep the rest locked."},
  kpi_agent: {q: "Can OneHR Agent fill in my results?", a: "Yes. Tell it the figure and it puts it on the card and says back what it saved. It never submits for you."},
  kpi_file: {q: "Why does a KPI ask me for a file?", a: "A result in the top two ratings needs a supporting file before you can submit: up to 4 files, 5 MB each, as PDF, an image, Word, Excel, PowerPoint, CSV or TXT (a photo is made smaller for you). The file must really be that kind, and a file with macros or a password can't be attached. A business-unit result filled in for you doesn't need one."},
  kpi_nr: {q: "Can my line manager take a KPI out?", a: "Yes, from the next review cycle on, if a KPI stopped applying to your role during the year. Your line manager gives a reason and that KPI counts for 0%; its weight goes to your other KPIs. Until your final result is released you see your own entries as you filled them, and you get an email then; your released table shows it as Not counted. Once your line manager confirms and locks, it is final for this cycle."},
  kpi_rating: {q: "Some KPIs ask for a rating, not a figure. Why?", a: "Some KPIs are rated 1 to 5 by their own words. Pick the rating whose words fit your year; Read all shows what each means. 5 is best."},
  kpi_who: {q: "Who moderates my KPIs?", a: "Your line manager, or the manager named on that KPI line. They agree your figure or set their own."},
  kpi_wrong: {q: "I saved the wrong results. Can I resubmit?", a: "Yes, until you submit. Fix it on the card and tap Save, or tell OneHR Agent. Save & submit sends your check-in on as final, so check every figure before you confirm."},
  team_ai: {q: "What does the AI insight check?", a: "Whether their results are backed by what they wrote and attached. It suggests what to ask; you decide."},
  team_behalf: {q: "Someone in my team didn't submit?", a: "Once their own deadline has passed, they're yours to assess on their behalf, at the top of your Team list. Key in each KPI figure and their competency levels from what you know of their year, write why, and confirm. It's final. If you don't by your deadline, their HOD sets their band."},
  team_bulk: {q: "Can I approve several people at once?", a: "Tick the people who are ready and press Approve; it locks their results as they stand. Before it does, the box lists anyone the AI+ check found not or only partly justified whose results you haven't moderated, with the reason and a Go to their page. You can approve them all, or approve the others and come back to those."},
  team_close: {q: "When does my part close?", a: "Its last day is on the top bar. After that your team's reviews can be read but not changed."},
  team_mod: {q: "How do I moderate a result?", a: "Open them in Team, check each result and its file, then agree it or put in your own figure, and add your remark. Your figure is the one that counts; theirs stays on record."},
  text_size: {q: "How do I make the text bigger or smaller?", a: "Account menu › Text size: Small, Standard, Larger or XL. It changes at once and is saved to your account, so it is the same on any computer you sign in on."},
  theme: {q: "Can I use dark mode?", a: "Yes. Account menu › Theme: Light, Dark or Device (Device follows your computer's light or dark setting). It changes at once and is saved to your account, so it is the same on any computer you sign in on."},
};

export type CoreHelpListKey = 'mine_kpi' | 'team_kpi' | 'admin';

/** HELP_LISTS (app.py:27291, 27294, 27320). */
export const CORE_HELP_LISTS: Readonly<Record<CoreHelpListKey, readonly [string, readonly CoreHelpKey[]]>> = {
  mine_kpi: ['KPI check-in', ['kpi_wrong', 'kpi_agent', 'kpi_rating', 'kpi_file', 'kpi_who']],
  team_kpi: ['KPI moderation', ['team_mod', 'team_bulk', 'team_behalf', 'team_ai', 'team_close']],
  admin: ['Admin', ['adm_submitted', 'adm_button', 'text_size', 'theme', 'adm_reports']],
};

/** help_answers' hints (app.py:27527 for an admin page, 27615 for the AI+ check-in). */
export const HELP_HINT_ADMIN = 'Not here? Ask the Admin Agent.';
export const HELP_HINT_CHECKIN = 'Not here? Ask OneHR Agent in the chat on this page.';
/**
 * The hint the Core pages show in place of HELP_HINT_CHECKIN: these pages have no chat, so the hint must not point to one
 * (decided under the standing rule). The admin hint is unchanged. Group People wording, never HR.
 */
export const CORE_HELP_HINT = 'Not here? Ask Group People.';

export type CoreHelpItem = {readonly key: CoreHelpKey; readonly q: string; readonly a: string};
export type CoreHelpList = {readonly label: string; readonly items: readonly CoreHelpItem[]; readonly hint: string};

/** _help_items (app.py:27396): known keys only, each once, at most HELP_LIST_MAX. */
export function coreHelpItems(keys: readonly string[]): CoreHelpItem[] {
  const out: CoreHelpItem[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    if (!Object.hasOwn(CORE_HELP_QA, k) || seen.has(k) || out.length >= HELP_LIST_MAX) continue;
    seen.add(k);
    const {q, a} = CORE_HELP_QA[k as CoreHelpKey];
    out.push({key: k as CoreHelpKey, q, a});
  }
  return out;
}

/** _help_mine_kpi_keys (app.py:26321): past the KPI Not-relevant gate, kpi_nr takes kpi_agent's place. */
export function mineKpiKeys(keys: readonly CoreHelpKey[], nrGate: boolean): CoreHelpKey[] {
  return nrGate ? keys.map((k) => (k === 'kpi_agent' ? 'kpi_nr' : k)) : [...keys];
}

export type CoreHelpScreen = 'my-kpis' | 'team' | 'kpi-list';

/** The questions each page answers, at most HELP_LIST_MAX. When a page gains or loses something, change its list. */
export const CORE_PAGE_HELP: Readonly<Record<CoreHelpScreen, readonly string[]>> = {
  'my-kpis': ['whoSets', 'wrong', 'method', 'myResult', 'myDownload'],
  team: ['teamWho', 'teamOpen', 'setNotSet', 'teamResults', 'teamChange'],
  'kpi-list': ['listWho', 'listFind', 'setNotSet', 'listCorrect', 'listDownload'],
};

/**
 * OneHR's Help list for a screen, kept for the check-in stage (see the head of this file). My KPIs: the employee's KPI check-in list; My team: the line manager's
 * moderation list, labelled "Team · KPI moderation" as OneHR's check-in labels a team view (_HELP_VIEW_LABEL);
 * the admin KPI list: the admin list. `nrGate` is whether the cycle is past the KPI Not-relevant gate.
 */
export function coreHelpList(screen: CoreHelpScreen, o: {nrGate?: boolean} = {}): CoreHelpList {
  if (screen === 'kpi-list') {
    const [label, keys] = CORE_HELP_LISTS.admin;
    return {label, items: coreHelpItems(keys), hint: HELP_HINT_ADMIN};
  }
  if (screen === 'team') {
    const [label, keys] = CORE_HELP_LISTS.team_kpi;
    return {label: `Team · ${label}`, items: coreHelpItems(keys), hint: CORE_HELP_HINT};
  }
  const [label, keys] = CORE_HELP_LISTS.mine_kpi;
  return {label, items: coreHelpItems(mineKpiKeys(keys, o.nrGate === true)), hint: CORE_HELP_HINT};
}
