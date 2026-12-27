// Mid-Year slice 7b: Help's quick answers, a faithful port of OneHR's help_answers family at 05db05ec
// (app.py _help_mine_kpi_keys / _help_mine_idp_keys, _help_view_label, _help_oneway_first,
// _help_items, help_answers, _help_answers_base, _help_day). Fixed words, NEVER a model: every function here is pure and
// synchronous, and reads only the plain-data HelpFacts a caller gathers (one batched read per fact, never per person).
// The words, lists and tables are midyear-help-source.json, generated from OneHR's own code by gen_midyear_help.py.
// Not ported: the real 2027 email switch behind s27_mail_words (facts.mailOff / the s27MailWords hook stands in),
// nor the IDP check-in email switch (facts.idpMailOff: that line is taken out). AI+ Learning, the talent pool and past Talent Boxes are facts.
import source from './midyear-help-source.json';

export type HelpItem = { key: string; q: string; a: string };
export type HelpAnswers = { label: string; items: HelpItem[]; hint: string; where: string | null };

export type HelpUser = { admin: boolean; super: boolean; chair: boolean; id: string; bgceo_bg: string | null };

/** Reads that raise in OneHR (sqlite3.Error) and are swallowed: the code takes the no-answer path. */
export type HelpErr = 'oneway' | 'notice' | 'round2' | 'quick' | 'added';

export type HelpNotice = { kind: string; what: string; when: string; start: string; end: string; closes: boolean };

/** Facts about the person and the cycle: one field per OneHR read the Help code makes (see slice_midyear_7b.py). */
export type HelpFacts = {
  released: boolean; cyc: number | null; awaiting: boolean; firstOpens: string | null; notice: HelpNotice | null;
  err: HelpErr[]; s27Flow: boolean; s27Done: boolean; starTool: boolean; manages: boolean; planEnded: boolean;
  planYears: Array<string | null>; participates: boolean; mailOff: boolean; readyOn: boolean; views: string[];
  viewNotOpen: Record<string, boolean>; viewIsCg: Record<string, boolean>; viewCgLabel: Record<string, string>;
  window: Record<string, [string, boolean]>; buGroupsAll: boolean; unitHasGroups: boolean;
  tiers: Array<[string, string[]]>; tboxNamed: boolean; tboxScopes: boolean; splitIds: string[]; kpisBuOnly: boolean;
  nrOk: boolean; career27ye: boolean; uroleAllowsPm: boolean; subsScope: boolean; leaderCan: Record<string, boolean>;
  learnLeaderOff: boolean; mfaShown: boolean; history: boolean; chatHistoryOn: boolean; coaOn: boolean; ghOn: boolean;
  lmsOn: boolean; paOn: boolean; ghAud: string[]; ghStaffPerson: { language: string; cycle_id: number } | null;
  ghOfflinePerson: { language: string } | null; ghDeemedOn: boolean; csfShown: boolean; csfKeys: string[];
  csfVisible: boolean; pmPeriod: { id: number } | null; roundPushed: boolean; quickHeld: boolean; addedKpi: boolean;
  addedTc: boolean;
  dashOneOn: boolean; idpMailOff: boolean; canPassword: boolean; talentRow: boolean; pastBox: boolean;
  lmsCanAdmin: boolean; lmsAdminOn: boolean; uroleAllowsLms: boolean; learnReports: boolean; learnDept: boolean;
  /** Hook: the 2027 answers' email words (app.py s27_mail_words). Default follows facts.mailOff. */
  s27MailWords?: (a: string) => string;
};

type QA = { key: string; q: string; a: string };
const QA = new Map<string, [string, string]>((source.qa as QA[]).map((x) => [x.key, [x.q, x.a]]));
const LISTS = source.lists as Record<string, { label: string; keys: string[] }>;
const LIST_MAX = source.listMax as number;
const STAGE_PART = source.stagePart as Record<string, string>;
const CELL = new Map<string, string>((source.cell as string[][]).map(([v, p, k]) => [`${v}\u0000${p}`, k]));
const VIEW_LABEL = source.viewLabel as Record<string, string>;
const SEATS = source.seats as string[][];
const CSF_DASH = source.csfDashHelp as string[];
const DASH_ONE = source.dashOne as Record<string, string>; // the one-page dashboard's own wording of an answer
const CHAIR_VIEW = 'chairgrp';
const CHAIRL_VIEW = 'chairlead';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const raises = (f: HelpFacts, name: HelpErr): boolean => f.err.includes(name);
const mailWords = (f: HelpFacts, a: string): string =>
  f.s27MailWords ? f.s27MailWords(a) : f.mailOff ? a.replaceAll('email', 'mail') : a;

/** _help_day: '2 Nov' from the cycle's first-open date (ISO yyyy-mm-dd). */
export function helpDay(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

/** _help_view_label: a pure calibrator's BU-level view is CG (or BGCFO), else the fixed name. */
export function helpViewLabel(f: HelpFacts, v: string): string {
  return f.viewCgLabel[v] || VIEW_LABEL[v] || v;
}

/** _help_items: ready_note only while the notices are on, deduped, unknown dropped, at most LIST_MAX. */
export function helpItems(f: HelpFacts, keys: string[]): HelpItem[] {
  const out: HelpItem[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    if (k === 'ready_note' && !f.readyOn) continue;
    const qa = QA.get(k);
    if (qa && !seen.has(k) && out.length < LIST_MAX) {
      seen.add(k);
      const a = f.dashOneOn && DASH_ONE[k] !== undefined ? DASH_ONE[k] : qa[1];
      out.push({
        key: k, q: qa[0],
        a: k.startsWith('s27_') ? mailWords(f, a) : k === 'ck27_how' && f.idpMailOff ? a.replaceAll(source.idpMailLine as string, '') : a,
      });
    }
  }
  return out;
}

/** _help_mine_kpi_keys. */
export function helpMineKpiKeys(f: HelpFacts, keys: string[]): string[] {
  if (!f.cyc || !f.nrOk) return keys;
  return keys.map((k) => (k === 'kpi_agent' ? 'kpi_nr' : k));
}

/** _help_mine_idp_keys. */
export function helpMineIdpKeys(f: HelpFacts, keys: string[]): string[] {
  if (!f.cyc || !f.career27ye) return keys;
  const swap: Record<string, string> = { idp_goals: 'idp27_goals', idp_share: 'idp27_own', idp_change: 'idp27_plans' };
  return keys.map((k) => swap[k] ?? k);
}

/** _help_oneway_first: a swallowed read keeps the keys gathered before it (none, as the read comes first). */
export function helpOnewayFirst(f: HelpFacts): string[] {
  const keys: string[] = [];
  let done27 = false;
  try {
    if (f.cyc) {
      if (raises(f, 'oneway')) throw new Error('oneway');
      if (f.s27Flow) {
        if (f.participates) {
          if (f.s27Done) done27 = true;
          else keys.push('s27_wait');
        }
        if (f.manages) keys.push('s27_lm_dash');
      }
    }
    if (f.starTool) keys.push('ck27_how');
    if (done27) keys.push(...(source.recordFirst as string[]));
    if (f.planEnded && f.planYears.some((s) => !!s)) keys.push('plan_ref');
  } catch {
    // sqlite3.Error swallowed in OneHR
  }
  return keys;
}

const ask = (hint: string, where: string | null, lab: string, items: HelpItem[]): HelpAnswers => ({
  label: lab, items, hint, where,
});
const ASK_ADMIN = 'Not here? Ask the Admin Agent.';
const ASK_DASH = 'Not here? Ask OneHR on your dashboard.';
const ASK_PANEL =
  'Not here? Ask OneHR, in the panel on the left; folded, the red spark there opens it (on a phone, the Ask OneHR button at the foot of the dashboard).';

/** An AI+ Learning admin page's own answers, put first; null on any other page. */
function adminLearningKeys(f: HelpFacts, ep: string, view: string): string[] | null {
  if (!f.lmsCanAdmin) return null;
  if (f.lmsOn) {
    if (ep === 'admin_learning_quiz') return ['adm_lm_quiz'];
    if (ep === 'admin_learning_session') return ['adm_lm_trainer'];
    if (ep === 'admin_learning_academy_quiz') return ['adm_ac_quiz'];
    if (ep === 'admin_learning_academy_course') return ['adm_ac_steps', 'adm_ac_file'];
  }
  if (ep !== 'admin_learning_settings') return null;
  if (f.lmsAdminOn && view !== 'dates' && view !== 'access') return ['adm_lm_setup'];
  return f.lmsOn && view === 'dates' ? ['adm_ac_defaults'] : null;
}

/** _help_answers_base. */
function helpAnswersBase(f: HelpFacts, u: HelpUser, epIn: string, view: string, stage: string): HelpAnswers {
  const ep = (epIn || '').trim();
  const list = (k: string) => LISTS[k];
  const items = (keys: string[]) => helpItems(f, keys);
  if (u.admin) {
    if (ep === 'admin_kpi_new_kpis' && f.coaOn && u.super) {
      return ask(ASK_ADMIN, 'Admin · New KPIs', list('kpi_new').label, items(list('kpi_new').keys));
    }
    if (f.ghOn && ep.startsWith('admin_gradeh')) {
      return ask(ASK_ADMIN, 'Admin · Grade H Appraisal', list('gh_admin').label, items(list('gh_admin').keys));
    }
    if (f.ghOn && ['admin_email_schedule', 'admin_emails', 'admin_reminders', 'admin_reminders_leaders',
      'admin_email_sent', 'admin_notices'].includes(ep)) {
      return ask(ASK_ADMIN, 'Admin · Email', list('gh_admin_email').label, items(list('gh_admin_email').keys));
    }
    const { label, keys: k0 } = list('admin');
    let keys = k0;
    const rest = () => k0.filter((k) => k !== 'adm_reports');
    const plain = () => k0.filter((k) => k !== 'adm_reports' && k !== 'theme');
    if (ep === 'admin_csf_docs') keys = ['adm_csf_docs', ...rest()];
    else if (ep.startsWith('admin_learning') && adminLearningKeys(f, ep, view)) keys = [...adminLearningKeys(f, ep, view)!, ...plain()];
    else if ((ep === 'admin_learning_required' || ep === 'admin_learning_academy_report') && f.lmsOn) keys = ['adm_ac_req', ...rest()];
    else if ((ep === 'admin_learning_academy' || ep === 'admin_learning_academy_draft') && f.lmsOn && f.lmsCanAdmin) keys = ['adm_ac_file', ...rest()];
    else if (ep === 'admin_person' && u.super) keys = ['adm_final_band', 'adm_record', 'adm_exclude', 'adm_reset_link', ...plain()];
    else if (ep === 'admin_person') keys = ['adm_record', 'adm_exclude', ...(f.canPassword ? ['adm_reset_link'] : []), ...plain()];
    return ask(ASK_ADMIN, 'Admin', label, items(keys));
  }
  const cid = f.cyc;
  const awaiting = !!(cid && f.awaiting);
  const out = !!(cid && f.released);
  const gh = new Set(f.ghAud);
  if (gh.size) {
    if ((ep === 'review_gradeh' || ep === 'review_gradeh_person') && gh.has('lm')) {
      return ask('Not here? Ask OneHR, in the panel on this page.', 'Grade H Appraisal', list('gh_lm').label, items(list('gh_lm').keys));
    }
    if (ep === 'calib_gradeh_hod' && gh.has('hod')) {
      return ask('Not here? Ask OneHR on your dashboard.', 'Grade H calibration · HOD', list('gh_hod').label, items(list('gh_hod').keys));
    }
    if (ep === 'calib_gradeh_unit' && gh.has('buceo')) {
      return ask('Not here? Ask OneHR on your dashboard.', 'Grade H calibration · BU CEO', list('gh_bu').label, items(list('gh_bu').keys));
    }
    if ((ep === 'dashboard' || ep === 'home') && gh.has('staff')) {
      const person = f.ghStaffPerson;
      const i = person && person.language === 'bm' ? 1 : 0;
      const deemed = f.ghDeemedOn; // gradeh_deemed_on(person's cycle): the fact is already per that cycle
      const rows = (source.gradeHStaff as string[][][])
        .map((qa, n) => ({ n, qa }))
        .filter(({ qa }) => deemed || qa[0][0] !== (source.gradeHDeemedQ as string)) // filter first, then cap
        .slice(0, LIST_MAX);
      return ask(ASK_PANEL, 'Dashboard', i === 0 ? 'My Appraisal' : 'Penilaian Saya',
        rows.map(({ n, qa }) => ({ key: `gh_staff_${n}`, q: qa[i][0], a: qa[i][1] })));
    }
    if ((ep === 'dashboard' || ep === 'home') && gh.has('offline')) {
      const person = f.ghOfflinePerson;
      const i = person && person.language === 'bm' ? 1 : 0;
      const o = source.gradeHOffline as { whatQ: string[]; what: string[]; qQ: string[]; q: string[] };
      const src: Record<string, [string[], string[]]> = { gh_off_what: [o.whatQ, o.what], gh_off_q: [o.qQ, o.q] };
      const { label, keys } = list('gh_offline');
      return ask(ASK_PANEL, 'Dashboard', i === 0 ? label : 'Penilaian Saya',
        keys.map((k) => ({ key: k, q: src[k][0][i], a: src[k][1][i] })).slice(0, LIST_MAX));
    }
  }
  if (ep === 'review_journey') return reviewJourney(f, u, view, stage, out);
  if ((ep === 'dashboard' || ep === 'home') && f.lmsOn && f.uroleAllowsLms
    && ((view === 'learn_team' && f.learnReports) || (view === 'learn_dept' && f.learnDept))) {
    const team = view === 'learn_team';
    const l = list(view);
    const but = (...drop: string[]) => l.keys.filter((k) => !drop.includes(k));
    let keys = l.keys;
    if (team && stage === 'tnom') keys = ['lt_nominate', 'lt_withdraw', ...but('lt_nominate', 'lt_absent')];
    if (team && stage === 'treq') keys = ['lt_required', ...but('lt_nominate')];
    if (!team && stage === 'drounds') keys = ['ld_round', 'lt_withdraw', ...but('ld_round', 'ld_passed')];
    if (!f.learnLeaderOff) keys = keys.filter((k) => k !== 'lt_off');
    return ask('Not here? Ask OneHR, in the panel on the left.', `AI+ Learning · ${team ? 'Your team' : 'Your department'}`, l.label,
      items(keys.slice(0, LIST_MAX)));
  }
  if ((ep === 'dashboard' || ep === 'home') && view === 'csf' && f.csfShown) {
    return ask('Not here? Ask OneHR, in the panel on the left.', 'CSF Scorecard', list('csf').label, items(f.csfKeys));
  }
  if (ep === 'dashboard' || ep === 'home') return dashboard(f, u, out, awaiting);
  if (ep.startsWith('csf') && f.csfShown) {
    return ask('Not here? Ask OneHR, in the panel on the dashboard.', 'CSF Scorecard', list('csf').label, items(f.csfKeys));
  }
  if (ep.startsWith('learning') && f.lmsOn) {
    let key: string;
    let where: string;
    if (ep.startsWith('learning_academy')) [key, where] = ['learn_ac', 'AI+ Learning · Academy'];
    else if (ep === 'learning_programme') [key, where] = ['learn_prog', 'AI+ Learning · a programme'];
    else if (ep === 'learning_checkin' || ep === 'learning_checkout') [key, where] = ['learn_apply', 'AI+ Learning · clocking in'];
    else if (ep === 'learning_home' && view === 'mine') {
      key = stage === 'apply' || stage === 'progress' ? 'learn_apply' : 'learn_mine';
      where = 'AI+ Learning · Mine';
    } else if (ep === 'learning_home') [key, where] = ['learn_cal', 'AI+ Learning · Calendar'];
    else [key, where] = ['learn_mine', 'AI+ Learning'];
    const { label } = list(key);
    let keys = list(key).keys;
    if (ep === 'learning_checkin' || ep === 'learning_checkout') keys = ['learn_clock', ...keys.filter((k) => k !== 'learn_clock')];
    return ask('Not here? Ask the learning coach on this page.', where, label, items(keys));
  }
  if (ep === 'account_two_step' && f.mfaShown) {
    return ask(ASK_DASH, 'Two-step sign-in', list('two_step').label, items(list('two_step').keys));
  }
  if (ep === 'my_settings') {
    const l = list(f.mfaShown ? 'profile_two_step' : 'profile');
    return ask(ASK_DASH, 'Profile', l.label, items(l.keys));
  }
  return ask(ASK_DASH, null, list('other').label, items(list('other').keys));
}

function reviewJourney(f: HelpFacts, u: HelpUser, view: string, stage: string, out: boolean): HelpAnswers {
  const cid = f.cyc;
  const views = f.views;
  const v = views.includes(view) && !(view === CHAIRL_VIEW && f.viewNotOpen[view])
    ? view : views.includes('mine') ? 'mine' : views.length ? views[0] : 'mine';
  const part = STAGE_PART[stage] || (v === 'mine' || v === 'team' ? 'kpi' : 'perf');
  let key: string;
  if (v === 'bg' || v === 'group') key = v;
  else if (v === CHAIR_VIEW || v === CHAIRL_VIEW) key = v === CHAIR_VIEW ? 'chair_group' : 'chair_lead';
  else if (v === 'dept' || v === 'bu') key = `${v}_${part === 'pot' ? 'pot' : 'perf'}`;
  else if (v === 'team' && (stage === 'agree_review' || stage === 'plan_review27')) {
    key = stage === 'agree_review' ? 'team_s27_kpi' : 'team_s27_plan';
  } else key = `${v}_${['kpi', 'tm', 'idp'].includes(part) ? part : 'kpi'}`;
  const lab = LISTS[key].label;
  let keys = LISTS[key].keys;
  if (key === 'mine_kpi') keys = helpMineKpiKeys(f, keys);
  if (key === 'mine_idp') keys = helpMineIdpKeys(f, keys);
  let first: string[] = [];
  let cell: string | undefined = v === 'mine' && stage === 'feedback'
    ? 'f360' : CELL.get(`${v}\u0000${v !== 'bg' && v !== 'group' ? part : 'perf'}`);
  if (v === 'team' && (stage === 'agree_review' || stage === 'plan_review27')) cell = 'pm_setting_approve';
  const win = cell ? f.window[cell] ?? ['open', false] : null;
  if (cell && cid && win && win[0] === 'closed' && win[1]) first = ['closed_read', 'closed_chat', 'closed_missed'];
  else if (v === 'mine' && out) first = ['rel_bands', 'rel_kpi'];
  else if (v === 'bg' && f.buGroupsAll) first = ['tb_cal'];
  else if (v === 'bu' && f.buGroupsAll) {
    if (f.tiers.some(([t]) => t === 'bugrp')) first = ['bu_grp_cal'];
    else if (f.tiers.some(([t]) => t === 'buceo') && f.unitHasGroups) first = ['bu_grp'];
  }
  if (v === 'bu' && (part === 'perf' || part === 'pot') && f.tboxNamed && f.tboxScopes) first = ['bu_tbox_step', ...first];
  if (v === 'mine' && part === 'kpi' && cid && !out && f.splitIds.includes(u.id)) first = [...first, 'transferred'];
  if (v === 'mine' && part === 'kpi' && cid && f.kpisBuOnly) {
    first = [...first, 'kpi_bu'];
    keys = keys.filter((k) => !['kpi_wrong', 'kpi_agent', 'kpi_rating', 'kpi_file', 'kpi_nr'].includes(k));
  }
  const vl = helpViewLabel(f, v);
  return {
    label: v === 'mine' ? lab : `${vl} · ${lab}`,
    items: helpItems(f, [...first, ...keys]),
    hint: 'Not here? Ask OneHR Agent in the chat on this page.',
    where: `AI+ check-in · ${vl} · ${lab}`,
  };
}

function dashboard(f: HelpFacts, u: HelpUser, out: boolean, awaiting: boolean): HelpAnswers {
  const cid = f.cyc;
  const viewSet = new Set(f.views);
  if (u.chair) {
    const { label, keys } = LISTS[f.paOn ? 'chair_dash_pa' : 'chair_dash'];
    const seat = SEATS.find(([v]) => viewSet.has(v) && (v === CHAIR_VIEW || v === CHAIRL_VIEW))?.[1];
    const body = seat ? [...keys.slice(0, LIST_MAX - 1), seat] : keys;
    return {
      label, items: helpItems(f, body).slice(0, LIST_MAX),
      hint: f.paOn ? 'Not here? Ask AI+ OneHR, in the panel on the left.' : ASK_PANEL, where: 'Dashboard',
    };
  }
  let lab: string;
  let keys: string[];
  let first: string[];
  if (!f.uroleAllowsPm) { ({ label: lab, keys } = LISTS.basic); first = []; }
  else {
    ({ label: lab, keys } = LISTS.dash);
    first = awaiting ? ['awaiting'] : out ? ['rel_bands'] : ['dash_start'];
  }
  let seat: string | undefined = SEATS.find(([v]) => viewSet.has(v))?.[1];
  if (seat === 'seat_bu' && f.viewIsCg.bu) seat = f.viewCgLabel.bu === 'BGCFO' ? 'seat_bgcfo' : 'seat_cg';
  if (cid && !out && f.splitIds.includes(u.id)) first = [...first, 'transferred'];
  if (cid && f.subsScope) first = [...first, 'subs_who'];
  first = [...first, ...helpOnewayFirst(f)];
  if (cid && first[0] === 'dash_start') {
    const tiers = new Set(f.tiers.map(([t]) => t));
    if (tiers.has('buceo') && !tiers.has('bgceo') && f.leaderCan['bu.view'] && f.participates) first = [...first, 'dash_own'];
    else if (tiers.has('bugrp') && !tiers.has('bgceo') && f.leaderCan['cg.view']) {
      first = [...first, f.viewCgLabel.bu === 'BGCFO' ? 'dash_bgcfo' : 'dash_cg'];
    }
  }
  let items: HelpItem[] = [];
  for (const k of first) {
    if (k === 'awaiting') {
      const when = f.firstOpens;
      items.push({
        key: 'awaiting', q: 'When can I start my check-in?',
        a: when
          ? `On ${helpDay(when)}, when your part opens. Until then, Where you stand shows your KPI targets and competencies.`
          : 'When Group People opens it. Until then, Where you stand shows your KPI targets and competencies.',
      });
    } else items = [...items, ...helpItems(f, [k])];
  }
  let body = keys.filter((k) => !first.includes(k));
  const ghKey = f.ghAud.includes('lm') ? 'gh_dash_lm' : f.ghAud.some((a) => a === 'hod' || a === 'buceo') ? 'gh_dash_cal' : null;
  // AI+ Learning's Team and Department drawers: a line manager's or HOD's answer
  const leadKey = !f.lmsOn || !f.uroleAllowsLms ? null : f.learnReports ? 'lt_approve' : f.learnDept ? 'ld_passed' : null;
  let tail = [...(leadKey ? [leadKey] : []), ...(ghKey ? [ghKey] : []), ...(seat ? [seat] : [])];
  if (tail.length) {
    const room = Math.max(0, LIST_MAX - items.length);
    body = body.filter((k) => !tail.includes(k));
    if (tail.length > room && leadKey) tail = tail.slice(1); // the newest tail answer gives way first
    tail = room ? tail.slice(-room) : [];
    body = [...body.slice(0, Math.max(0, room - tail.length)), ...tail];
  }
  items = [...items, ...helpItems(f, body)].slice(0, LIST_MAX);
  if (f.csfVisible) {
    const tl = keys.includes('fb_card') ? ['fb_card', CSF_DASH[0]] : [...CSF_DASH];
    items = [...items.filter((i) => !tl.includes(i.key)).slice(0, LIST_MAX - tl.length), ...helpItems(f, tl)];
  }
  return { label: lab, items, hint: ASK_PANEL, where: 'Dashboard' };
}

/** help_answers: the base list plus the notice, history, round 2, quick start and added-line answers. */
export function helpAnswers(f: HelpFacts, u: HelpUser, epIn: string, view = '', stage = ''): HelpAnswers {
  const out = helpAnswersBase(f, u, epIn, view, stage);
  const ep = (epIn || '').trim();
  const has = (k: string) => out.items.some((i) => i.key === k);
  const dashLike = ep === 'dashboard' || ep === 'home' || ep === 'review_journey';
  const plain = !u.admin && dashLike && out.label !== 'My Appraisal' && out.label !== 'Penilaian Saya' && has('whats_new');
  const qa = (k: string): HelpItem => ({ key: k, q: QA.get(k)![0], a: QA.get(k)![1] });
  const front = (item: HelpItem) => {
    out.items = [item, ...out.items.filter((i) => i.key !== item.key)].slice(0, LIST_MAX);
  };
  if (f.chatHistoryOn && plain && !has('chat_history')) {
    let it = [...out.items];
    if (it.length >= LIST_MAX) it = [...it.slice(0, LIST_MAX - 2), ...it.slice(-1)];
    out.items = it.length ? [...it.slice(0, -1), qa('chat_history'), ...it.slice(-1)] : [qa('chat_history')];
  }
  if (plain && !has('history_drawer') && f.history) {
    const it = [...out.items];
    if (it.length >= LIST_MAX) {
      let drop = -1;
      for (let j = 0; j < it.length - 1; j++) if (it[j].key !== 'chat_history') drop = j;
      if (drop >= 0) it.splice(drop, 1);
    }
    out.items = [...it.slice(0, -1), qa('history_drawer'), ...it.slice(-1)];
  }
  // the talent pool, then past Talent Boxes: one answer each for a login that has the page; it takes an ordinary answer's
  // place, never the seat's line, the chats', the history's or (past boxes) each other's and "my own results"
  const pageAnswer = (k: string, spared: string[]) => {
    const it = [...out.items];
    if (it.length >= LIST_MAX) {
      let drop = -1;
      for (let j = 1; j < it.length - 1; j++) if (!spared.includes(it[j].key)) drop = j;
      if (drop >= 0) it.splice(drop, 1);
    }
    if (it.length < LIST_MAX) out.items = [...it.slice(0, -1), qa(k), ...it.slice(-1)];
  };
  const onDash = !u.admin && (ep === 'dashboard' || ep === 'home') && out.where === 'Dashboard';
  if (onDash && f.talentRow) pageAnswer('talent_pool', ['chat_history', 'history_drawer']);
  if (onDash && f.pastBox) pageAnswer('past_box', ['chat_history', 'history_drawer', 'talent_pool', 'dash_own']);
  const n = raises(f, 'notice') ? null : f.notice;
  if (n) {
    const span = `${n.when.toLowerCase()}, ${n.start} – ${n.end}`;
    const what = n.what;
    const a = n.closes || n.kind === 'fix'
      ? `Yes: ${span}, for ${what}. Anything you save before ${n.start} is kept; the bar at the top counts down, and OneHR opens again on its own once the work is done.`
      : `No. There's ${what} ${span}, but OneHR stays open; some pages may be slow.`;
    front({ key: 'notice_now', q: 'Is OneHR closing?', a });
  }
  const isBg = ep === 'review_journey' && !u.admin && (view || 'mine') === 'bg' && !!u.bgceo_bg;
  if (isBg) front(qa('bg_offcurve'));
  if (isBg && !raises(f, 'round2') && f.pmPeriod && f.roundPushed) front(qa('bg_round2'));
  if (ep === 'review_journey' && !u.admin && ['team', 'dept', 'bu', 'bg'].includes(view)) {
    const qc = CELL.get(`${view}\u0000${STAGE_PART[stage]}`);
    if (qc && !raises(f, 'quick') && f.quickHeld) front(qa('open_early'));
  }
  if (ep === 'review_journey' && !u.admin && (view || 'mine') === 'mine' && !raises(f, 'added')) {
    const part = STAGE_PART[stage];
    const ak = part === 'kpi' && stage === 'account' && f.addedKpi ? 'kpi_added'
      : part === 'tm' && stage === 'competency' && f.addedTc ? 'tc_added' : null;
    if (ak) front(qa(ak));
  }
  return out;
}
