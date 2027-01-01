/**
 * Mid-Year slice 6: OneHR's email outbox, as a pure model over an in-memory world.
 *
 * A port of app.py, first at cc994df2 (line numbers cite that file) and followed to 1be8eeee, checked case by case against
 * scripts/onehr-parity/fixtures/midyear-6-1be8eeee.json, which slice_midyear_6.py derives by running OneHR's own code on
 * synthetic rows. No email is sent here: every send, token, check owned by another slice and clock is a hook.
 *
 * What it covers:
 *  - waves (app.py 17873-17970): default 200 people every 30 minutes, a stored value outside its range reads as the default;
 *  - the queue (17975-18320): a row is added, claimed when due (oldest first), worked out again just before it goes, and
 *    tried once more on a fresh token before it is marked failed;
 *  - the re-check (18175-18300): the opt-out fails CLOSED; Everyone's reminder is rewritten from what waits now with the
 *    template of the day it was queued; other kinds go to their own checks (hooks, ported in their own slices);
 *  - the "something changed" email (167075-167480): a change that makes someone redo their part emails them, one email a
 *    person, in waves when more than one; dropped just before it goes when nothing waits any more;
 *  - templates (167557-167965): EMAIL_TPL_KINDS, email_tpl_words (the template whose dates cover the day, else the usual
 *    one, else the older settings), _tpl_words_from (refused, never trimmed);
 *  - a closed admin gets no task emails: admin_notify_addresses / _admin_task_email as OneHR runs them since the
 *    admin email fix (commit 8f104590, app.py 127057-127100 there). The cc994df2 baseline lacks the rule.
 *
 * Not here: the test-server mail catch (_outbox_demo_mark / _outbox_demo_refusal). Only a demo server runs it.
 */
import { emailWaveAt, emailWaveGapRange, emailWaveMinutes, emailWaveSizeRange, outboxPerMin, type WaveRules } from './source-guards';

// ---- Constants (app.py lines as cited) ----------------------------------------------------------------------------

export const REMINDER_KIND = 'pending_reminder'; // 17648
export const REMINDER_NOTHING_LEFT = 'nothing pending when its wave came'; // 17649
export const REMINDER_OPTOUT_UNREAD = 'could not check the opt-out when its wave came'; // 17650
export const REMINDER_OPTED_OUT = 'opted out when its wave came'; // 17653
export const OUTBOX_TOKEN_MAX_S = 45 * 60; // 17862
export const OUTBOX_RETRY_WAIT_S = 5; // 17863
export const EMAIL_WAVE_DEFAULT: WaveRules = { on: true, size: 200, gap: 30 }; // 17873
export const OWN_KIND = 'email_own'; // 167537
export const GRADEH_REMINDER_KIND = 'gradeh_reminder'; // 160157
export const LP_KIND = 'leader_progress'; // 161431
export const READY_KIND = 'ready_notice'; // 163756
export const QUICK_START_KIND = 'quick_start_open'; // 137625
export const LATE_REMIND_KIND = 'late_pass_reminder'; // 139197
export const GH_PROG_KIND = { hod: 'gradeh_lp_hod', buceo: 'gradeh_lp_buceo' } as const; // 167486
export const GH_READY_KIND = { hod: 'gradeh_ready_hod', buceo: 'gradeh_ready_buceo' } as const; // 167488
/** onehr_csf_review.py 1459 / 1621 at cc994df2. */
export const CSF_KINDS = { pending: 'csf_pending', commitCopy: 'csf_commit_copy', commitReady: 'csf_commit_ready', signRemind: 'csf_sign_remind', signProgress: 'csf_sign_progress' } as const;
/** app.py 72785-72787: the 2027 flow's F3 / F5 / import emails. */
export const S27_MAIL_KINDS = ['kpi27_review', 'kpi27_done', 'kpi27_imported'] as const;
/** 1be8eeee 77906: the 70-20-10 check-in emails. */
export const IDP27_MAIL_KINDS = ['idp27_ck_open', 'idp27_ck_remind7', 'idp27_ck_due', 'idp27_ck_card', 'idp27_ck_missed'] as const;
export const REDO_KIND = 'redo_notice'; // 167075
export const REDO_SWITCH_KEY = 'redo_email_enabled'; // 167076
export const REDO_NOTHING_LEFT = 'nothing left for them to fill in when it was due'; // 167077
export const REDO_SWITCHED_OFF = 'switched off by the super admin before it was due'; // 167078
export const ADMIN_TASK_KIND = 'admin_task'; // 8f104590 127053
export const ADMIN_TASK_ERR_SEP = ' · error: '; // 8f104590 127054

/** (key, label, ceiling, required): app.py 161011 / 167080. */
export type TplField = readonly [key: string, label: string, ceiling: number, required: boolean];
export const REMINDER_PLACEHOLDERS = ['display_name', 'first_name', 'full_name', 'count', 'things', 'cycle', 'closes', 'days_left', 'tasks'] as const; // 161009
export const REMINDER_TPL_FIELDS: readonly TplField[] = [
  ['subject', 'Subject', 200, true], ['heading', 'Heading', 120, true], ['greeting', 'Greeting', 80, true],
  ['button', 'Button', 40, true], ['opening', 'Opening', 500, false],
  ['sec_f360', '360 feedback', 40, true], ['sec_team', 'Your team', 40, true], ['sec_own', 'Your own review', 40, true],
  ['sec_lead', 'What you lead', 40, true], ['closing', 'Closing line', 300, false], ['footer', 'Footer', 500, false],
];
export const REMINDER_TPL_MULTILINE = ['opening', 'closing', 'footer'] as const;
export const REDO_PLACEHOLDERS = ['display_name', 'first_name', 'full_name', 'cycle'] as const; // 167079
export const REDO_TPL_FIELDS: readonly TplField[] = [
  ['subject', 'Subject', 200, true], ['heading', 'Heading', 120, true], ['greeting', 'Greeting', 80, true],
  ['opening', 'Opening', 500, true], ['instruction', 'What to do', 500, true], ['button', 'Button', 40, true],
  ['closing', 'Closing line', 300, false],
];
export const REDO_TPL_MULTILINE = ['opening', 'instruction', 'closing'] as const; // 167084

export type TplWords = Record<string, string>;
/** app.py 1577 / 1581 / 161016: the daily reminder approved on 2026-10-24. */
export const REMINDER_TPL_DEFAULT: Readonly<TplWords> = {
  subject: '{days_left}: {tasks} you need to do in AI+ OneHR',
  heading: '{count} {things} still waiting on you',
  greeting: 'Hi {display_name},',
  button: 'Continue in AI+ OneHR',
  opening: 'Here\'s what is still open for you in {cycle}. The first part closes on {closes}. You must finish it before the '
    + 'deadline: once a part closes, it can only be read.',
  sec_f360: '360 feedback you give', sec_team: 'Your team\'s reviews', sec_own: 'Your own check-in',
  sec_lead: 'What you lead',
  closing: 'Your AI agent picks up where you left off. Check your results before you press Save & submit, because '
    + 'a submitted part is final.',
  footer: 'You get this because these parts are open and waiting on you. AI+ OneHR sends at most one reminder a '
    + 'day. Need help? Open Get Help in the account menu at the top right of AI+ OneHR, or write to Group '
    + 'People at group.people@example.com.',
};
/** app.py 167085; the AI+ OneHR words as at 5c004c29. */
export const REDO_TPL_DEFAULT: Readonly<TplWords> = {
  subject: 'Something new to fill in on your {cycle} check-in',
  heading: 'Something changed on your check-in',
  greeting: 'Hi {display_name},',
  opening: 'Group People changed your KPI or competency in the {cycle} check-in, and there is something for you to '
    + 'fill in. This is what changed:',
  instruction: 'Open AI+ OneHR, fill in the new item and submit it. Everything else you have already entered or '
    + 'submitted stays as it is.',
  button: 'Open AI+ OneHR',
  closing: 'If this looks wrong, contact Group People.',
};
/** app.py 172233 `EMAIL_TPL_RENAMED` at 5c004c29: old defaults a template may have saved, read as the new words. */
export const EMAIL_TPL_RENAMED: Readonly<Record<string, string>> = {
  'Open OneHR': 'Open AI+ OneHR',
  'Open OneHR, fill in the new item and submit it. Everything else you have already entered or submitted stays as it is.':
    'Open AI+ OneHR, fill in the new item and submit it. Everything else you have already entered or submitted stays as it is.',
  'OneHR {what_short} {when}, {from} – {until} ({length})':
    'AI+ OneHR {what_short} {when}, {from} – {until} ({length})',
  'OneHR {what_short} {when}': 'AI+ OneHR {what_short} {when}',
  'OneHR will close {when} for {planned}.': 'AI+ OneHR will close {when} for {planned}.',
  'OneHR has {planned} {when}. It stays open.': 'AI+ OneHR has {planned} {when}. It stays open.',
  'Please save what you\'re working on before {from}. While OneHR is closed you can\'t sign in or save; you\'ll see a page saying {being}.':
    'Please save what you\'re working on before {from}. While AI+ OneHR is closed you can\'t sign in or save; you\'ll see a page saying {being}.',
  'OneHR is back': 'AI+ OneHR is back',
  '{done} is done and OneHR is open again. Everything you saved is there, so you can carry on where you left off.':
    '{done} is done and AI+ OneHR is open again. Everything you saved is there, so you can carry on where you left off.',
  'The BU CEO approved {month} on {approved_on}. The month score, the KPIs and the decisions asked are below; OneHR worked out every status and score.':
    'The BU CEO approved {month} on {approved_on}. The month score, the KPIs and the decisions asked are below; AI+ OneHR worked out every status and score.',
  'You get this because you are the BG CEO for {unit}\'s group, or on Group EXCO. The link opens the CSF report for that month; sign-in needed. Figures and scores are worked out by OneHR.':
    'You get this because you are the BG CEO for {unit}\'s group, or on Group EXCO. The link opens the CSF report for that month; sign-in needed. Figures and scores are worked out by AI+ OneHR.',
  'It stays in OneHR under CSF Scorecard › FY{fy} commitment.':
    'It stays in AI+ OneHR under CSF Scorecard › FY{fy} commitment.',
  'Open in OneHR': 'Open in AI+ OneHR',
};
/** app.py 167544: what "Write new" starts from. */
export const OWN_TPL_DEFAULT: Readonly<TplWords> = {
  subject: '', heading: '', greeting: 'Hi {name},', opening: '', button: 'Open AI+ OneHR', closing: '',
  footer: 'Need help? Open Get Help in the account menu at the top right of AI+ OneHR, or write to Group People at '
    + 'group.people@example.com.',
};
/** app.py 167192: the confirm box's "Email them" tick, [ticked, unticked]. */
export const REDO_TICK_WORDS: Readonly<Record<RedoKind, readonly [string, string]>> = {
  tc_add: ['One email naming what was added. Untick to make the change without emailing them.',
    'They won\'t be emailed. They still see the new competency when they next open OneHR, and the trail notes it.'],
  tc_swap: ['One email naming what was added and removed. Untick to swap without emailing them.',
    'They won\'t be emailed. They still see the new set when they next open OneHR, and the trail notes it.'],
  kpi: ['One email naming the new KPI. Untick to add it without emailing them.',
    'They won\'t be emailed. They still see the new KPI when they next open OneHR, and the trail notes it.'],
};

/** EMAIL_TPL_KINDS (app.py 167557, += 167719): every email the super admin words, its tab title, the first template's
 * name, the page it lives on, the leader role it goes to, and whether its template is shared. Generated from the
 * source's literals (slice_midyear_6.tpl_kinds); the vitest matches it to the fixture. */
export type TplKind = { key: string; title: string; first: string; page: string; role?: string; shared?: boolean };
export const EMAIL_TPL_KINDS: readonly TplKind[] = [
  { key: 'reminder', title: 'Everyone\'s reminder', first: 'Reminder', page: 'admin_reminders' },
  { key: 'lp_buceo', title: 'Leader progress · BU CEOs', first: 'BU CEO progress', page: 'admin_reminders_leaders', role: 'buceo' },
  { key: 'lp_cg', title: 'Leader progress · Calibrators', first: 'Calibrator progress', page: 'admin_reminders_leaders', role: 'cg' },
  { key: 'lp_bgceo', title: 'Leader progress · BG CEOs', first: 'BG CEO progress', page: 'admin_reminders_leaders', role: 'bgceo' },
  { key: 'lp_hod', title: 'Leader progress · HODs', first: 'HOD progress', page: 'admin_reminders_leaders', role: 'hod' },
  { key: 'lp_bgadmin', title: 'Leader progress · BG admins', first: 'BG admin progress', page: 'admin_reminders_leaders', role: 'bgadmin' },
  { key: 'release_lead', title: 'Results to leaders', first: 'Results to leaders', page: 'admin_talent_release' },
  { key: 'release_person', title: 'Results to each person', first: 'Results to each person', page: 'admin_talent_release' },
  { key: 'gradeh_ready', title: 'Grade H · your appraisal is ready', first: 'Appraisal ready', page: 'admin_gradeh' },
  { key: 'gradeh_result', title: 'Grade H · your result is released', first: 'Result released', page: 'admin_gradeh' },
  { key: 'notice_before', title: 'Before an upgrade or maintenance', first: 'Before an upgrade', page: 'admin_notices' },
  { key: 'notice_after', title: 'OneHR is back', first: 'OneHR is back', page: 'admin_notices' },
  { key: 'gradeh_reminder', title: 'Grade H · a reminder for staff', first: 'Grade H reminder', page: 'admin_email_schedule' },
  { key: 'redo_notice', title: 'Your KPI or competency changed', first: 'Something changed', page: 'admin_emails' },
  { key: 'ready_hod', title: 'Ready · HODs', first: 'HOD ready', page: 'admin_reminders_leaders' },
  { key: 'ready_buceo', title: 'Ready · BU CEOs', first: 'BU CEO ready', page: 'admin_reminders_leaders' },
  { key: 'ready_cg', title: 'Ready · Calibrators', first: 'Calibrator ready', page: 'admin_reminders_leaders' },
  { key: 'gradeh_lp_hod', title: 'Grade H · progress for HODs', first: 'Grade H HOD progress', page: 'admin_email_schedule' },
  { key: 'gradeh_lp_buceo', title: 'Grade H · progress for BU CEOs', first: 'Grade H BU CEO progress', page: 'admin_email_schedule' },
  { key: 'gradeh_ready_hod', title: 'Grade H · ready for HODs', first: 'Grade H HOD ready', page: 'admin_email_schedule' },
  { key: 'gradeh_ready_buceo', title: 'Grade H · ready for BU CEOs', first: 'Grade H BU CEO ready', page: 'admin_email_schedule' },
  { key: 'tb_round2', title: 'Talent Box · PAT updated', first: 'PAT updated', page: 'admin_talent_box' },
  { key: 'quick_start_open', title: 'Your part is open early', first: 'Open early', page: 'admin_emails' },
  { key: 'kpi27_review', title: 'Set your team\'s 2027 KPIs and plans', first: 'The window opens', page: 'admin_emails' },
  { key: 'kpi27_done', title: 'Your 2026/27 report card is ready', first: 'Report card ready', page: 'admin_emails' },
  { key: 'late_pass_reminder', title: 'Late pass · daily reminder', first: 'Late pass reminder', page: 'admin_emails' },
  { key: 'kpi27_imported', title: 'Your 2027 KPIs are final (imported)', first: 'KPIs imported', page: 'admin_emails' },
  { key: 'idp27_ck_open', title: 'IDP check-in · your window is open', first: 'Window opens', page: 'admin_emails' },
  { key: 'idp27_ck_remind7', title: 'IDP check-in · one week left', first: 'One week left', page: 'admin_emails' },
  { key: 'idp27_ck_due', title: 'IDP check-in · due today', first: 'Due today', page: 'admin_emails' },
  { key: 'idp27_ck_card', title: 'IDP check-in · submitted', first: 'Check-in submitted', page: 'admin_emails' },
  { key: 'idp27_ck_missed', title: 'IDP check-in · missed in your team', first: 'Check-ins missed', page: 'admin_emails' },
  { key: 'own', title: 'Your own emails', first: 'Usual words', page: 'admin_email_schedule', shared: true },
  { key: 'csf_in_review', title: 'CSF · a month in review', first: 'Month in review', page: 'admin_emails' },
  { key: 'csf_plan_changed', title: 'CSF · a frozen plan line changed', first: 'Plan line changed', page: 'admin_emails' },
  { key: 'csf_dates', title: 'CSF · the group\'s dates changed', first: 'Group dates changed', page: 'admin_emails' },
  { key: 'csf_copy', title: 'CSF · a copy of an approved month', first: 'Approved month copy', page: 'admin_emails' },
  { key: 'csf_signoff_ready', title: 'CSF · a unit is ready for the BG CEO\'s sign-off', first: 'Ready for sign-off', page: 'admin_emails' },
  { key: 'csf_bg_sent_back', title: 'CSF · KPIs sent back by the BG CEO', first: 'KPIs sent back by the BG CEO', page: 'admin_emails' },
  { key: 'csf_commit_copy', title: 'CSF · the signed commitment copy', first: 'Your signed copy', page: 'admin_emails' },
  { key: 'csf_commit_ready', title: 'CSF · your signature is next', first: 'Your signature is next', page: 'admin_emails' },
  { key: 'csf_commit_resign', title: 'CSF · please sign again', first: 'Please sign again', page: 'admin_emails' },
  { key: 'csf_pending', title: 'CSF · your pending items', first: 'Your pending CSF items', page: 'admin_emails' },
  { key: 'csf_sign_remind', title: 'CSF · reminder to sign', first: 'Reminder to sign', page: 'admin_emails' },
  { key: 'csf_sign_progress', title: 'CSF · BU signing progress for the BG CEO', first: 'BU signing progress', page: 'admin_emails' },
];

// ---- The world --------------------------------------------------------------------------------------------------

export type OxUser = { id: number; role: string; leftAt: string | null; email: string | null; fullName: string };
export type OxCycle = { id: number; name: string };
export type OutboxRow = {
  id: number; kind: string; cycleId: number | null; userId: number | null; toEmail: string; subject: string; body: string;
  detail: string | null; createdBy: number | null; sendAfter: string | null; batch: string | null; attach: unknown[] | null;
  ccEmail: string | null; status: string; error: string | null; claim: string | null; sentAt: string | null; createdAt: string;
};
export type NoteRow = {
  id: number; cycleId: number | null; userId: number | null; toEmail: string | null; kind: string; pendingCount: number | null;
  status: string; detail: string | null;
};
export type TplRow = {
  id: number; email: string; name: string; words: string | null; usual: number; dateFrom: string | null; dateTo: string | null;
  retiredAt: string | null;
};
export type RedoKind = 'kpi' | 'tc_add' | 'tc_swap';
/** {"kind": "kpi", tid, name} | {"kind": "tc_add", aid, title} | {"kind": "tc_swap", added, removed, aids}. */
export type RedoChange = {
  kind: string; tid?: number; name?: unknown; aid?: number; title?: unknown; added?: unknown[]; removed?: unknown[];
  aids?: number[] | null;
};

export type OutboxWorld = {
  settings: Record<string, unknown>;
  cycles: OxCycle[];
  activeCycle: number;
  users: OxUser[];
  outbox: OutboxRow[];
  notifications: NoteRow[];
  templates: TplRow[];
  copies: { id: number; active: number }[];
  targets: { id: number; cycleId: number; subjectId: number; kpiName: string | null; status: string | null }[];
  results: { id: number; kpiTargetId: number; adminFilled: number | null; draft: number | null }[];
  sessions: { cycleId: number; subjectId: number; lockedAt: string | null }[];
  tcAssignments: { id: number; cycleId: number; subjectId: number; addedOpen: number | null }[];
  tcAssessments: { id: number; cycleId: number; subjectId: number; status: string | null }[];
  tcScores: { id: number; assessmentId: number; assignmentId: number; answer: string | null }[];
  notifyEmails: { id: number; userId: number; email: string }[];
  /** null: the opt-out can't be read (a locked database, say). */
  optouts: { userId: number; kind: string; endedAt: string | null; until: string | null }[] | null;
  /** _redo_bucket: the changes collected in this save, {cycle id: {user id: [change]}} in insertion order. */
  redoPending: Map<number, Map<number, RedoChange[]>>;
  /** secrets.token_hex's state, so claim and batch keys are reproducible. */
  tokens: number;
};

export type OtherCheck = 'own' | 'gradeh' | 'csf_pending' | 's27' | 'late'
  | 'csf_commit_ready' | 'csf_sign_remind' | 'csf_sign_progress' | 'idp27' | 'lms_interest' | 'lms_ac_req' | 'lms_prework';
export type OutboxHooks = {
  /** The clock (UTC instant). */
  now: () => Date;
  /** mailer.is_configured: false where no mailer is set, and then nothing is sent. */
  mailConfigured: () => boolean;
  /** mailer.send_mail / send_meeting: throw when the transport refuses. */
  sendMail: (to: string, subject: string, body: string, opts: { token?: string; cc?: string[]; attachments?: unknown[] }) => void;
  sendMeeting: (to: string, subject: string, body: string, content: unknown, method: unknown, opts: { token: string }) => void;
  getToken: () => string;
  /** reminder_items_with_staff: what waits on the person now. */
  reminderItems: (u: OxUser, cyc: OxCycle, honourSkips: boolean) => unknown[];
  /** reminder_mail: (subject, body) from the items and the template. */
  reminderMail: (u: OxUser, items: unknown[], cyc: OxCycle, tpl: TplWords) => [string, string];
  /** reminder_lm_cc: the line manager's copy; may throw (unreadable = no copy). */
  lmCc: (u: OxUser, items: unknown[]) => string | null;
  /** The other kinds' own checks, ported in their own slices: the row to send, or null when dropped. May throw. */
  otherCheck: (name: OtherCheck, row: OutboxRow) => OutboxRow | null;
  /** _report_takes_part. */
  takesPart: (uid: number, module: 'pm' | 'competency') => boolean;
  /** pm_review_locked. */
  reviewLocked: (uid: number, cid: number) => boolean;
  /** pm_bu_level_names: the person's BU-level KPI names, normalised. */
  buNames: (u: OxUser, cid: number) => Set<string>;
  /** _results_out: when the person's results were released, else null. */
  resultsOut: (uid: number, cid: number) => string | null;
  /** _redo_mail: (subject, body). */
  redoMail: (p: OxUser, changes: RedoChange[], cyc: OxCycle, tpl: TplWords) => [string, string];
  /** The admin task email's body (onehr_email with its greeting and paragraphs). */
  adminBody: (who: OxUser, heading: string, paras: string[]) => string;
  /** app.logger.exception. */
  logged: (what: string) => void;
  /** _outbox_kick: start the sender. */
  kick: () => void;
};

// ---- Small helpers ----------------------------------------------------------------------------------------------

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** A naive UTC datetime as SQLite text. */
export const fmtWhen = (d: Date) => `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} `
  + `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
const isoDay = (d: Date) => fmtWhen(d).slice(0, 10);
const todayMyt = (h: OutboxHooks) => isoDay(new Date(h.now().getTime() + 8 * 3_600_000));
const addDays = (day: string, n: number) => isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000));
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const commas = (n: number) => String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** Python's "%s" of a value. */
const pyStr = (v: unknown): string => (v === null ? 'None' : v === true ? 'True' : v === false ? 'False' : String(v));
const truthy = (v: unknown): boolean => !(v === null || v === undefined || v === false || v === 0 || v === ''
  || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0));
const isDict = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const parseJson = (s: string): { ok: true; v: unknown } | { ok: false } => {
  try { return { ok: true, v: JSON.parse(s) as unknown }; } catch { return { ok: false }; }
};
/** Python int() of a stored setting: a whole number (spaces allowed), else NaN. */
const pyInt = (v: unknown): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.trunc(v) : NaN;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v).trim();
  return /^[+-]?\d+$/.test(s) ? Number(s) : NaN;
};
const setting = (w: OutboxWorld, key: string, dflt: unknown = null): unknown => (key in w.settings ? w.settings[key] : dflt);
/** secrets.token_hex(k) on the world's counter. */
const tokenHex = (w: OutboxWorld, k: number) => (w.tokens += 1).toString(16).padStart(k * 2, '0');
const userById = (w: OutboxWorld, id: number | null | undefined) => (id === null || id === undefined ? null : w.users.find((u) => u.id === id) ?? null);
const cycleById = (w: OutboxWorld, id: number) => w.cycles.find((c) => c.id === id) ?? null;
const nextId = (rows: { id: number }[]) => rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;

/** app.py 18488 `_parse_when`: a stored date or date-time, else null. A date alone is 00:00. */
export function parseWhen(raw: unknown): Date | null {
  if (!truthy(raw)) return null;
  const s = String(raw).trim().replace(/T/g, ' ');
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?: (\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(s);
  if (!m) return null;
  const [y, mo, d, hh, mi, ss] = m.slice(1).map((x) => (x === undefined ? 0 : Number(x)));
  const t = new Date(Date.UTC(y!, mo! - 1, d!, hh!, mi!, ss!));
  return t.getUTCMonth() === mo! - 1 && t.getUTCDate() === d! && hh! < 24 && mi! < 60 && ss! < 60 ? t : null;
}

/** app.py 18736 `log_notification`. */
export function logNotification(w: OutboxWorld, cycleId: number | null, userId: number | null, toEmail: string | null, status: string,
  pendingCount: number | null = null, detail: string | null = null, kind: string | null = null): void {
  w.notifications.push({ id: nextId(w.notifications), cycleId, userId, toEmail, kind: kind || REMINDER_KIND, pendingCount, status, detail });
}

/** app.py 162853 `email_optout_ids`: who the super admin took off this email today. Throws when unreadable. */
export function emailOptoutIds(w: OutboxWorld, h: OutboxHooks, kind: string): Set<number> {
  if (w.optouts === null) throw new Error('no such table: email_optouts');
  const today = todayMyt(h);
  return new Set(w.optouts.filter((o) => o.kind === kind && o.endedAt === null && (o.until === null || o.until >= today)).map((o) => o.userId));
}

// ---- Waves (app.py 17878-17970) ---------------------------------------------------------------------------------

/** app.py 17878 `_wave_setting`: a stored whole number inside [lo, hi], else the default. */
function waveSetting(w: OutboxWorld, key: string, dflt: number, lo: number, hi: number): number {
  const raw = setting(w, key, '');
  const v = pyInt(truthy(raw) ? raw : dflt);
  return lo <= v && v <= hi ? v : dflt; // NaN (not a whole number) fails the range too: the default
}

/** app.py 17886 `email_wave_rules`: on, 200, 30 unless the super admin saved others. */
export function emailWaveRules(w: OutboxWorld): WaveRules {
  return {
    on: setting(w, 'email_wave_on', '1') !== '0',
    size: waveSetting(w, 'email_wave_size', EMAIL_WAVE_DEFAULT.size, ...emailWaveSizeRange),
    gap: waveSetting(w, 'email_wave_gap', EMAIL_WAVE_DEFAULT.gap, ...emailWaveGapRange),
  };
}

/** app.py 17920 `_wave_form_int`: a posted whole number of people or minutes (up to 5 digits), else null. */
export function waveFormInt(raw: string | null | undefined): number | null {
  const s = (raw || '').trim();
  return /^\d{1,5}$/.test(s) ? Number(s) : null;
}

/** app.py 17934 `email_wave_times`: each of n emails' send_after, in queue order. */
export function emailWaveTimes(w: OutboxWorld, h: OutboxHooks, n: number, rules?: WaveRules | null, start?: Date | null): (string | null)[] {
  const r = rules ?? emailWaveRules(w), s = start ?? h.now();
  return Array.from({ length: n }, (_, i) => emailWaveAt(i, r, s));
}

/** app.py 17942 `_email_dur`: '4 h 30 min' / '2 h' / '30 min'. */
export function emailDur(minutes: number): string {
  const t = Math.trunc(minutes), hrs = Math.floor(t / 60), mins = t - hrs * 60;
  return [hrs ? `${hrs} h` : '', mins || !hrs ? `${mins} min` : ''].filter(Boolean).join(' ');
}

export type WavePlan = { n: number; waves: number; last_min: number; rule: string; text: string };
/** app.py 17948 `email_wave_plan`. */
export function emailWavePlan(w: OutboxWorld, n: number, rules?: WaveRules | null): WavePlan {
  const r = rules ?? emailWaveRules(w);
  const rule = `${commas(r.size)} every ${r.gap} min`;
  if (!r.on) return { n, waves: n ? 1 : 0, last_min: 0, rule: '', text: n ? 'all at once (waves are off)' : '' };
  const waves = n ? Math.ceil(n / r.size) : 0;
  return { n, waves, last_min: Math.max(waves - 1, 0) * r.gap, rule, text: n ? `in ${waves} wave${waves === 1 ? '' : 's'} (${rule})` : '' };
}

/** app.py 17961 `email_wave_line`: the Reminders card's line for everyone. */
export function emailWaveLine(w: OutboxWorld, n: number, rules?: WaveRules | null): string {
  const r = rules ?? emailWaveRules(w);
  const who = `Everyone (${commas(n)})`;
  if (!r.on) return `${who}: all at once, about ${emailDur(Math.max(emailWaveMinutes(n), 1))} to go out at ${outboxPerMin} a minute.`;
  const plan = emailWavePlan(w, n, r);
  if (plan.waves <= 1) return `${who}: one wave, at ${outboxPerMin} a minute.`;
  return `${who}: ${plan.waves} waves, the last one about ${emailDur(plan.last_min)} after the first.`;
}

// ---- The queue (app.py 17975-18320) -----------------------------------------------------------------------------

export type OutboxAdd = {
  kind: string; toEmail: string; subject: string; body: string; userId?: number | null; cycleId?: number | null;
  detail?: string | null; actorId?: number | null; sendAfter?: string | null; batch?: string | null; attach?: unknown[] | null;
  ccEmail?: string | null;
};
/** app.py 17975 `_outbox_add`: queue one email; its id. */
export function outboxAdd(w: OutboxWorld, h: OutboxHooks, a: OutboxAdd): number {
  const id = nextId(w.outbox);
  w.outbox.push({
    id, kind: a.kind, cycleId: a.cycleId ?? null, userId: a.userId ?? null, toEmail: a.toEmail, subject: a.subject, body: a.body,
    detail: a.detail ?? null, createdBy: a.actorId ?? null, sendAfter: a.sendAfter ?? null, batch: a.batch ?? null,
    attach: a.attach && a.attach.length ? a.attach : null, ccEmail: (a.ccEmail || '').trim() || null, status: 'queued', error: null,
    claim: null, sentAt: null, createdAt: fmtWhen(h.now()),
  });
  return id;
}

/** app.py 18002 `_outbox_send_row`: a meeting request, a copy, or a plain email. */
export function outboxSendRow(h: OutboxHooks, row: OutboxRow, token: string): void {
  const cc = (row.ccEmail || '').trim();
  if (row.attach && row.attach.length) {
    const meeting = row.attach.find((x) => isDict(x) && truthy(x.meeting)) as Record<string, unknown> | undefined;
    if (meeting) h.sendMeeting(row.toEmail, row.subject, row.body, meeting.content, meeting.meeting, { token });
    else h.sendMail(row.toEmail, row.subject, row.body, { token, attachments: row.attach });
  } else if (cc) {
    h.sendMail(row.toEmail, row.subject, row.body, { token, cc: [cc] });
  } else {
    h.sendMail(row.toEmail, row.subject, row.body, { token });
  }
}

/** `_OUTBOX_DUE` (app.py 17864): queued and its wave has come. */
const isDue = (r: OutboxRow, now: string) => r.status === 'queued' && (r.sendAfter === null || r.sendAfter <= now);

/** app.py 18163 `_outbox_next_wait`: seconds to the next queued email (0 when one is due), null when nothing waits. */
export function outboxNextWait(w: OutboxWorld, h: OutboxHooks): number | null {
  const queued = w.outbox.filter((r) => r.status === 'queued');
  if (!queued.length) return null;
  const now = fmtWhen(h.now());
  if (queued.some((r) => isDue(r, now))) return 0;
  const first = queued.map((r) => r.sendAfter).filter((s): s is string => s !== null).sort()[0];
  const nxt = parseWhen(first);
  // as OneHR; the max() can't bite (a past send_after would be due above), kept for parity
  return nxt ? Math.max((nxt.getTime() - h.now().getTime()) / 1000, 0) : 0;
}

const cancel = (row: OutboxRow, why: string) => { row.status = 'cancelled'; row.error = why; };
const live = (w: OutboxWorld, row: OutboxRow) => w.outbox.find((r) => r.id === row.id) ?? row;

/** app.py 18175 `_outbox_optout_drop`: true when the row is dropped because its person is opted out. Fails CLOSED: an
 * unreadable opt-out drops the row too, never sent on a guess. */
export function outboxOptoutDrop(w: OutboxWorld, h: OutboxHooks, row: OutboxRow, key: string, logKind: string | null): boolean {
  const uid = row.userId;
  if (!uid) return false;
  let hit: boolean, err: string;
  try {
    hit = emailOptoutIds(w, h, key).has(uid);
    err = REMINDER_OPTED_OUT;
  } catch {
    hit = true; err = REMINDER_OPTOUT_UNREAD;
  }
  if (!hit) return false;
  cancel(live(w, row), err);
  logNotification(w, row.cycleId, uid, row.toEmail, 'skipped', 0, err, logKind);
  return true;
}

/** app.py 18196 `_outbox_reminder_recheck`: a claimed row worked out again just before it goes; null when it is not sent. */
export function outboxReminderRecheck(w: OutboxWorld, h: OutboxHooks, row: OutboxRow): OutboxRow | null {
  const k = row.kind;
  if (k === 'lms') {
    const batch = row.batch || '';
    if (batch.startsWith('lms-announce-')) return h.otherCheck('lms_interest', row);
    if (batch.startsWith('lms-acreq-')) return h.otherCheck('lms_ac_req', row);
    if (batch.startsWith('lms-pw-')) return h.otherCheck('lms_prework', row);
  }
  if (k === OWN_KIND) return h.otherCheck('own', row);
  if (k === GRADEH_REMINDER_KIND) return h.otherCheck('gradeh', row);
  if (k === CSF_KINDS.signRemind || k === CSF_KINDS.signProgress) return h.otherCheck(k, row);
  if (k === CSF_KINDS.pending) return h.otherCheck('csf_pending', row);
  if (k === CSF_KINDS.commitCopy) {
    // a signed copy is owed to the signer (no opt-out drops it), but one a Reopen retired is not sent
    const tail = String(row.detail || '').split(':').slice(1).join(':');
    const retired = String(row.detail || '').includes(':') && /^\s*[+-]?\d+\s*$/.test(tail)
      && w.copies.some((c) => c.id === Number(tail) && c.active === 0);
    if (retired) {
      cancel(live(w, row), 'copy retired by a reopen');
      logNotification(w, row.cycleId, row.userId, row.toEmail, 'skipped', 0, 'copy retired by a reopen', k);
      return null;
    }
    return row;
  }
  if (k === LP_KIND || k === READY_KIND || k === CSF_KINDS.commitReady) {
    if (outboxOptoutDrop(w, h, row, 'leader_progress', k)) return null;
    return k === CSF_KINDS.commitReady ? h.otherCheck(k, row) : row; // signed since, or their tier back on hold
  }
  if (k === GH_PROG_KIND.hod || k === GH_PROG_KIND.buceo || k === GH_READY_KIND.hod || k === GH_READY_KIND.buceo) {
    return outboxOptoutDrop(w, h, row, 'leader_progress', k) || outboxOptoutDrop(w, h, row, 'reminder', k) ? null : row;
  }
  if (k === REDO_KIND) return outboxRedoRecheck(w, h, row);
  if ((S27_MAIL_KINDS as readonly string[]).includes(k)) return h.otherCheck('s27', row);
  if ((IDP27_MAIL_KINDS as readonly string[]).includes(k)) return h.otherCheck('idp27', row);
  if (k === LATE_REMIND_KIND) return h.otherCheck('late', row);
  if (k === QUICK_START_KIND) {
    return outboxOptoutDrop(w, h, row, 'reminder', k) || outboxOptoutDrop(w, h, row, 'leader_progress', k) ? null : row;
  }
  if (k !== REMINDER_KIND) return row;
  if (outboxOptoutDrop(w, h, row, 'reminder', null)) return null;
  const u = row.userId ? userById(w, row.userId) : null;
  const cyc = cycleById(w, w.activeCycle);
  const sendNow = (row.detail || '').startsWith('Send now'); // Send now ignores a skip: so does its recheck
  const items = u && cyc && cyc.id === row.cycleId ? h.reminderItems(u, cyc, !sendNow) : [];
  if (!items.length || !u || !cyc) {
    cancel(live(w, row), REMINDER_NOTHING_LEFT);
    logNotification(w, row.cycleId, row.userId, row.toEmail, 'skipped', 0, REMINDER_NOTHING_LEFT);
    return null;
  }
  const queued = parseWhen(row.createdAt);
  const tpl = emailTplWords(w, h, 'reminder', queued ? isoDay(new Date(queued.getTime() + 8 * 3_600_000)) : null);
  const [subject, body] = h.reminderMail(u, items, cyc, tpl);
  let cc: string | null;
  try { cc = h.lmCc(u, items) ?? null; } catch { cc = null; } // unreadable = no copy; the email still goes
  if (subject !== row.subject || body !== row.body || cc !== row.ccEmail) {
    const r = live(w, row);
    r.subject = subject; r.body = body; r.ccEmail = cc;
    return { ...r };
  }
  return row;
}

/** app.py 18302 `_outbox_drain` (inline): send what is due, oldest first, each row claimed first; a failed re-check sends
 * the row as queued; a failed send is tried once more on a fresh token before the row is marked failed. */
export function outboxDrain(w: OutboxWorld, h: OutboxHooks): void {
  let token: string | null = null;
  try {
    for (;;) {
      const claim = tokenHex(w, 8);
      const now = fmtWhen(h.now());
      const due = w.outbox.filter((r) => isDue(r, now)).sort((a, b) => a.id - b.id)[0];
      if (!due) break; // inline: nothing due, done
      due.status = 'sending'; due.claim = claim;
      let row: OutboxRow | null = { ...due };
      try {
        row = outboxReminderRecheck(w, h, row);
      } catch {
        h.logged(`reminder re-check failed for outbox row ${due.id}`); // the check never holds an email back
      }
      if (row === null) continue;
      const sending: OutboxRow = row;
      try {
        try {
          if (!token) token = h.getToken();
          outboxSendRow(h, sending, token);
        } catch {
          token = h.getToken(); // once more, on a fresh token
          outboxSendRow(h, sending, token);
        }
        const r = live(w, sending);
        r.status = 'sent'; r.sentAt = now;
        logNotification(w, sending.cycleId, sending.userId, sending.toEmail, 'sent', null, sending.detail, sending.kind);
      } catch (e) {
        token = null;
        const msg = e instanceof Error ? e.message : String(e);
        const r = live(w, sending);
        r.status = 'failed'; r.error = msg.slice(0, 300);
        logNotification(w, sending.cycleId, sending.userId, sending.toEmail, 'failed', null, msg.slice(0, 200), sending.kind);
      }
    }
  } catch {
    h.logged('outbox sender stopped'); // the next kick carries on
  }
}

// ---- The "something changed" email (app.py 167075-167480) -------------------------------------------------------

/** app.py 167099 `redo_email_on`: the super admin's switch, on unless saved off. */
export function redoEmailOn(w: OutboxWorld): boolean {
  const v = setting(w, REDO_SWITCH_KEY, '1');
  return (truthy(v) ? v : '1') !== '0';
}

/** app.py 167104 `_redo_names`: '“A”, “B” and “C”'. */
export function redoNames(names: unknown[]): string {
  const q = names.map((n) => `“${pyStr(n)}”`);
  if (!q.length) return '';
  return q.length === 1 ? q[0]! : `${q.slice(0, -1).join(', ')} and ${q[q.length - 1]!}`;
}

/** app.py 167110 `_redo_change_text`: one change in the person's words. */
export function redoChangeText(ch: RedoChange): string {
  if (ch.kind === 'kpi') return `KPI added: “${'name' in ch ? pyStr(ch.name) : ''}”`;
  if (ch.kind === 'tc_add') return `Competency added: “${'title' in ch ? pyStr(ch.title) : ''}”`;
  const bits: string[] = [];
  if (truthy(ch.added)) bits.push(`added ${redoNames(ch.added!)}`);
  if (truthy(ch.removed)) bits.push(`removed ${redoNames(ch.removed!)}`);
  return `Competencies updated to match your job: ${bits.join(', ') || 'nothing new to answer'}. Your other answers are kept.`;
}

/** app.py 167162 `_redo_collect`: a writer records a change it made for person `pid`; nothing is sent here. */
export function redoCollect(w: OutboxWorld, cid: number, pid: number, change: RedoChange): void {
  let mine = w.redoPending.get(cid);
  if (!mine) { mine = new Map(); w.redoPending.set(cid, mine); }
  const list = mine.get(pid) ?? [];
  list.push(change);
  mine.set(pid, list);
}

/** app.py 167169 `_redo_started_kpi`: an own result (HR's fill is never theirs) or a locked check-in. */
export function redoStartedKpi(w: OutboxWorld, h: OutboxHooks, uid: number, cid: number): boolean {
  const mine = new Set(w.targets.filter((t) => t.cycleId === cid && t.subjectId === uid).map((t) => t.id));
  if (w.results.some((r) => mine.has(r.kpiTargetId) && !(r.adminFilled ?? 0))) return true;
  return h.reviewLocked(uid, cid);
}

/** The people with an own competency answer, or a self-assessment that is not pending (NULL status counts as neither). */
function tcStarted(w: OutboxWorld, cid: number, uid: number): boolean {
  const asg = new Map(w.tcAssignments.filter((a) => a.cycleId === cid && a.subjectId === uid).map((a) => [a.id, a]));
  const asm = new Map(w.tcAssessments.map((t) => [t.id, t]));
  if (w.tcScores.some((s) => {
    const a = asg.get(s.assignmentId), t = asm.get(s.assessmentId);
    return a && t && t.cycleId === a.cycleId && t.subjectId === a.subjectId && s.answer !== null;
  })) return true;
  return w.tcAssessments.some((t) => t.cycleId === cid && t.subjectId === uid && t.status !== null && t.status !== 'pending');
}
/** app.py 167178 `_redo_started_tc`. */
export const redoStartedTc = (w: OutboxWorld, uid: number, cid: number) => tcStarted(w, cid, uid);

/** app.py 167203 `redo_tick_shown`: does the confirm box show its "Email them" tick for this change. */
export function redoTickShown(w: OutboxWorld, h: OutboxHooks, p: OxUser | null, cyc: { id: number } | null, kind: string): boolean {
  if (!cyc || !p || !(kind in REDO_TICK_WORDS) || !redoEmailOn(w)) return false;
  if (p.role === 'admin' || p.leftAt) return false;
  if (!h.takesPart(p.id, kind === 'kpi' ? 'pm' : 'competency')) return false;
  if (kind === 'kpi') return redoStartedKpi(w, h, p.id, cyc.id);
  if (kind === 'tc_add') return redoStartedTc(w, p.id, cyc.id);
  return true;
}

export type RedoFacts = {
  users: Map<number, OxUser>; startedKpi: Set<number>; startedTc: Set<number>;
  part: { pm: Set<number>; competency: Set<number> } | null; bu: Map<number, Set<string>>; need: Set<number>;
};

const normName = (s: string | null) => (s || '').toLowerCase().split(/\s+/).filter(Boolean).join(' ');

/** app.py 167261 `_redo_applies`: true when this change makes the person do something. */
export function redoApplies(w: OutboxWorld, h: OutboxHooks, cyc: { id: number }, u: OxUser, ch: RedoChange, facts?: RedoFacts | null): boolean {
  const cid = cyc.id, uid = u.id;
  const part = (m: 'pm' | 'competency') => (facts && facts.part ? facts.part[m].has(uid) : h.takesPart(uid, m));
  if (ch.kind === 'tc_swap') return part('competency');
  if (ch.kind === 'tc_add') {
    return w.tcAssignments.some((a) => a.id === ch.aid && a.subjectId === uid && a.cycleId === cid)
      && part('competency') && (facts ? facts.startedTc.has(uid) : redoStartedTc(w, uid, cid));
  }
  const t = w.targets.find((x) => x.id === ch.tid && x.subjectId === uid && x.cycleId === cid);
  if (!t || (t.status || 'approved') !== 'approved') return false; // pm_result_entry_open
  const bu = facts ? facts.bu.get(uid)! : h.buNames(u, cid);
  if (bu.has(normName(t.kpiName))) return false; // a BU-level KPI Group People fills
  if (w.results.some((r) => r.kpiTargetId === t.id)) return false;
  return part('pm') && (facts ? facts.startedKpi.has(uid) : redoStartedKpi(w, h, uid, cid));
}

/** app.py 167290 `_redo_change_waiting`: is there still something to fill in for this change. */
export function redoChangeWaiting(w: OutboxWorld, h: OutboxHooks, uid: number, cid: number, ch: RedoChange): boolean {
  if (h.resultsOut(uid, cid)) return false;
  if (ch.kind === 'kpi') {
    const t = w.targets.find((x) => x.id === ch.tid && x.subjectId === uid && x.cycleId === cid);
    if (!t) return false;
    const r = w.results.find((x) => x.kpiTargetId === t.id);
    return !r || r.draft === null || !!r.draft;
  }
  const asm = w.tcAssessments.find((t) => t.cycleId === cid && t.subjectId === uid) ?? null;
  const aids = ch.kind === 'tc_add' ? [ch.aid] : [...(ch.aids || [])];
  if (ch.kind === 'tc_swap' && !aids.length) return !!asm && asm.status === 'pending';
  for (const aid of aids) {
    const r = w.tcAssignments.find((a) => a.id === aid && a.subjectId === uid && a.cycleId === cid);
    if (r && (!!r.addedOpen || (asm !== null && asm.status === 'pending'))) return true;
  }
  return false;
}

/** app.py 167233 `_redo_withhold`: the admin unticked "Email them": take the person's changes back out; true (and one
 * "skipped" trail line) when an email WOULD have gone. */
export function redoWithhold(w: OutboxWorld, h: OutboxHooks, cid: number, pid: number): boolean {
  const mine = w.redoPending.get(cid) ?? new Map<number, RedoChange[]>();
  const changes = mine.get(pid) ?? [];
  mine.delete(pid);
  if (!mine.size) w.redoPending.delete(cid);
  if (!changes.length || !redoEmailOn(w)) return false;
  const u = userById(w, pid);
  if (!u || u.role === 'admin' || u.leftAt) return false;
  if (!changes.some((c) => redoApplies(w, h, { id: cid }, u, c))) return false;
  logNotification(w, cid, pid, (u.email || '').trim() || null, 'skipped', null, 'the admin chose not to email', REDO_KIND);
  return true;
}

/** app.py 167312 `_redo_notice`: THE writer of the email. One email a person naming every change still waiting, queued
 * (never sent here); waves when more than one person (`bulk`). {queued, skipped}. */
export function redoNotice(w: OutboxWorld, h: OutboxHooks, cyc: OxCycle, items: [OxUser, RedoChange[]][], actorId: number | null,
  bulk?: boolean | null): { queued: number; skipped: number } {
  const tally = { queued: 0, skipped: 0 };
  if (!redoEmailOn(w)) return tally;
  const rows: [OxUser, RedoChange[]][] = [];
  for (const [p, changes] of items) {
    const keep = changes.filter((c) => redoChangeWaiting(w, h, p.id, cyc.id, c));
    if (keep.length && !p.leftAt && p.role !== 'admin') rows.push([p, keep]);
  }
  if (!rows.length) return tally;
  const isBulk = bulk === null || bulk === undefined ? rows.length > 1 : bulk;
  const tpl = emailTplWords(w, h, REDO_KIND);
  const rules = emailWaveRules(w), start = h.now();
  const waiting = w.outbox.filter((r) => r.kind === REDO_KIND && r.status === 'queued').length;
  const batch = isBulk ? `redo-${fmtWhen(start).replace(/[- :]/g, '')}-${tokenHex(w, 3)}` : null;
  for (const [p, changes] of rows) {
    const to = (p.email || '').trim();
    if (!to) {
      logNotification(w, cyc.id, p.id, null, 'skipped', null, 'no email on file', REDO_KIND);
      tally.skipped += 1;
      continue;
    }
    if (!h.mailConfigured()) {
      logNotification(w, cyc.id, p.id, to, 'skipped', null, 'this server sends no email', REDO_KIND);
      tally.skipped += 1;
      continue;
    }
    const [subject, body] = h.redoMail(p, changes, cyc, tpl);
    const ids = {
      k: changes.filter((c) => c.kind === 'kpi').map((c) => c.tid),
      c: [...changes.filter((c) => c.kind === 'tc_add').map((c) => c.aid), ...changes.filter((c) => c.kind === 'tc_swap').flatMap((c) => c.aids || [])],
      s: changes.some((c) => c.kind === 'tc_swap') ? 1 : 0,
    };
    const words = changes.map(redoChangeText).join('; ');
    outboxAdd(w, h, {
      kind: REDO_KIND, toEmail: to, subject, body, userId: p.id, cycleId: cyc.id,
      detail: `${[...words].slice(0, 300).join('')} | ${JSON.stringify(ids)}`, actorId,
      sendAfter: isBulk ? emailWaveAt(waiting + tally.queued, rules, start) : null, batch,
    });
    tally.queued += 1;
  }
  return tally;
}

/** app.py 167362 `_redo_facts`: what the flush needs about everyone collected for, read for the whole population. */
export function redoFacts(w: OutboxWorld, h: OutboxHooks, cyc: { id: number }, people: Map<number, RedoChange[]>): RedoFacts {
  const cid = cyc.id, ids = new Set(people.keys());
  const users = new Map(w.users.filter((u) => ids.has(u.id)).map((u) => [u.id, u]));
  const tgt = new Map(w.targets.filter((t) => t.cycleId === cid && ids.has(t.subjectId)).map((t) => [t.id, t.subjectId]));
  const kSt = new Set<number>([
    ...w.results.filter((r) => tgt.has(r.kpiTargetId) && !(r.adminFilled ?? 0)).map((r) => tgt.get(r.kpiTargetId)!),
    ...w.sessions.filter((s) => s.cycleId === cid && s.lockedAt !== null && ids.has(s.subjectId)).map((s) => s.subjectId),
  ]);
  const tSt = new Set([...ids].filter((uid) => tcStarted(w, cid, uid)));
  // who could still get an email: a swap always, a KPI or competency only for someone who has started. This, the
  // users-table filter and the active-cycle read below only spare reads: _redo_applies and _redo_notice (which also skip
  // an admin, a leaver and the switch off, as the flush does) reach the same answer without them (TS sweep, slice 6).
  const need = new Set([...people].filter(([uid, chs]) => chs.some((c) => c.kind === 'tc_swap'
    || (c.kind === 'kpi' && kSt.has(uid)) || (c.kind === 'tc_add' && tSt.has(uid)))).map(([uid]) => uid));
  let part: RedoFacts['part'] = null;
  if (need.size && cid === w.activeCycle) {
    // participant_sql reads the users table: only people on it can take part
    const on = [...need].filter((uid) => users.has(uid));
    part = { pm: new Set(on.filter((uid) => h.takesPart(uid, 'pm'))), competency: new Set(on.filter((uid) => h.takesPart(uid, 'competency'))) };
  }
  const bu = new Map<number, Set<string>>();
  for (const uid of need) {
    const u = users.get(uid);
    bu.set(uid, u && kSt.has(uid) && (part === null || part.pm.has(uid)) ? h.buNames(u, cid) : new Set());
  }
  return { users, startedKpi: kSt, startedTc: tSt, part, bu, need };
}

/** app.py 167401 `_redo_flush`: the end of a save. One email each for the changes that make someone do something; safe
 * to call twice (what was collected is taken once); never raises into the save it follows. How many were queued. */
export function redoFlush(w: OutboxWorld, h: OutboxHooks, actorId: number | null = null): number {
  const pending = new Map(w.redoPending);
  w.redoPending.clear();
  let queued = 0;
  for (const [cid, people] of pending) {
    try {
      const cyc = cycleById(w, cid);
      if (!cyc || !redoEmailOn(w)) continue;
      const facts = redoFacts(w, h, cyc, people);
      const items: [OxUser, RedoChange[]][] = [];
      for (const [uid, changes] of people) {
        const u = facts.users.get(uid);
        if (!u || u.role === 'admin' || u.leftAt || !facts.need.has(uid)) continue;
        const keep = changes.filter((c) => redoApplies(w, h, cyc, u, c, facts));
        if (keep.length) items.push([u, keep]);
      }
      if (items.length) queued += redoNotice(w, h, cyc, items, actorId).queued;
    } catch {
      h.logged(`redo notice failed for cycle ${cid}`); // an email never undoes the change it follows
    }
  }
  if (queued) h.kick();
  return queued;
}

/** app.py 167454 `_outbox_redo_recheck`: dropped just before it goes when switched off since, or when nothing it names
 * waits now. The words stay as queued. */
export function outboxRedoRecheck(w: OutboxWorld, h: OutboxHooks, row: OutboxRow): OutboxRow | null {
  let why: string | null = null;
  if (!redoEmailOn(w)) {
    why = REDO_SWITCHED_OFF;
  } else {
    const d = row.detail || '', at = d.lastIndexOf(' | ');
    const parsed = parseJson(at < 0 ? d : d.slice(at + 3));
    const ids = parsed.ok ? parsed.v : null;
    if (ids !== null) {
      if (!isDict(ids)) throw new TypeError('the queued ids are not a mapping'); // AttributeError in OneHR
      const list = (v: unknown) => (truthy(v) && Array.isArray(v) ? v : []) as number[];
      const ch: RedoChange[] = [...list(ids.k).map((t) => ({ kind: 'kpi', tid: t })), ...list(ids.c).map((a) => ({ kind: 'tc_add', aid: a }))];
      if (truthy(ids.s) && !truthy(ids.c)) ch.push({ kind: 'tc_swap', aids: [] });
      if (!ch.some((c) => redoChangeWaiting(w, h, row.userId as number, row.cycleId as number, c))) why = REDO_NOTHING_LEFT;
    }
  }
  if (why === null) return row;
  cancel(live(w, row), why);
  logNotification(w, row.cycleId, row.userId, row.toEmail, 'skipped', 0, why, REDO_KIND);
  return null;
}

// ---- Templates (app.py 167791-167965) ---------------------------------------------------------------------------

/** app.py 167791 `own_id_of`: 'own:12' -> 12, else null. */
export function ownIdOf(key: unknown): number | null {
  const m = /^own:(\d{1,9})$/.exec(key === null || key === undefined || key === '' ? '' : pyStr(key));
  return m ? Number(m[1]) : null;
}

/** app.py 167822 `_email_tpl_default`: OneHR's own words. This slice ports the reminder's, the "something changed"
 * email's and the super admin's own emails'; every other email's defaults come with its own slice. */
export function emailTplDefault(key: string): TplWords {
  if (key === 'own' || ownIdOf(key)) return { ...OWN_TPL_DEFAULT };
  if (key === 'reminder') return { ...REMINDER_TPL_DEFAULT };
  if (key === REDO_KIND) return { ...REDO_TPL_DEFAULT };
  throw new Error(`no defaults ported for the ${key} email`);
}

/** app.py 172263 `_email_tpl_clean`: saved words (text only, known fields only) over OneHR's; a saved word
 * still holding a renamed old default reads the current default, an edited one is kept. */
function emailTplClean(key: string, saved: Record<string, unknown>): TplWords {
  const t = emailTplDefault(key);
  const usual = { ...t };
  for (const [k, v] of Object.entries(saved)) if (k in t && typeof v === 'string') t[k] = v;
  for (const [f, v] of Object.entries(t)) if (EMAIL_TPL_RENAMED[v] === usual[f]) t[f] = usual[f]!;
  return t;
}

/** app.py 167865 `_email_tpl_legacy`: the older settings over OneHR's own, before the email had a template. */
function emailTplLegacy(w: OutboxWorld, key: string): TplWords {
  let saved: Record<string, unknown> = {};
  if (key === 'reminder') {
    for (const [k, old] of [['subject', 'reminder_all_subject'], ['opening', 'reminder_all_opening']] as const) {
      if (truthy(setting(w, old))) saved[k] = setting(w, old);
    }
    const raw = setting(w, 'reminder_template', '');
    const p = parseJson(truthy(raw) ? String(raw) : '{}');
    if (!p.ok || (truthy(p.v) && !isDict(p.v))) saved = {};
    else if (isDict(p.v)) saved = { ...saved, ...p.v };
  }
  return emailTplClean(key, saved);
}

/** app.py 167882 `email_tpl_rows`: templates in use, the usual one first, then by their dates. */
export function emailTplRows(w: OutboxWorld, key: string): TplRow[] {
  const from = (r: TplRow) => r.dateFrom ?? '9999-12-31';
  return w.templates.filter((r) => r.email === key && r.retiredAt === null)
    .sort((a, b) => (b.usual || 0) - (a.usual || 0) || (from(a) < from(b) ? -1 : from(a) > from(b) ? 1 : 0) || a.id - b.id);
}

/** app.py 167888 `email_tpl_pick`: the template whose dates cover `day`, else the usual one, else null. */
export function emailTplPick(rows: TplRow[], day: string): TplRow | null {
  for (const r of rows) if (r.dateFrom && r.dateTo && r.dateFrom <= day && day <= r.dateTo) return r;
  return rows.find((r) => truthy(r.usual)) ?? null;
}

/** app.py 167897 `email_tpl_saved`: one template's words over OneHR's. */
export function emailTplSaved(row: TplRow): TplWords {
  const p = parseJson(row.words || '{}');
  return emailTplClean(row.email, p.ok && isDict(p.v) ? p.v : {});
}

/** app.py 167906 `email_tpl_words`: every word of `key`'s email on `day` (today, MYT). */
export function emailTplWords(w: OutboxWorld, h: OutboxHooks, key: string, day?: string | null): TplWords {
  const row = emailTplPick(emailTplRows(w, key), day || todayMyt(h));
  return row ? emailTplSaved(row) : emailTplLegacy(w, key);
}

/** app.py 167914 `email_tpl_changes`: each day after `day` within `horizon` on which another template takes over. */
export function emailTplChanges(rows: TplRow[], day: string, horizon = 120): [string, TplRow][] {
  let cur = emailTplPick(rows, day);
  const edges = new Set<string>();
  for (const r of rows) {
    if (r.dateFrom && r.dateTo) { edges.add(r.dateFrom); edges.add(addDays(r.dateTo, 1)); }
  }
  const out: [string, TplRow][] = [];
  for (const e of [...edges].sort()) {
    if (e <= day || dayDiff(e, day) > horizon) continue;
    const nxt = emailTplPick(rows, e);
    if (nxt !== null && (cur === null || nxt.id !== cur.id)) { out.push([e, nxt]); cur = nxt; }
  }
  return out;
}

/** app.py 167958 `_tpl_words_from`: (words, errors) from a posted form over `base`. A field not sent stays; a required
 * one sent empty is refused; over its ceiling is refused, never trimmed; an unknown placeholder is refused. */
export function tplWordsFrom(form: Record<string, unknown>, fields: readonly TplField[], placeholders: readonly string[],
  base: TplWords, multiline: readonly string[]): [TplWords, string[]] {
  const t = { ...base }, errs: string[] = [], known = new Set(placeholders);
  for (const [key, label, cap, req] of fields) {
    if (!(key in form)) continue;
    const raw = truthy(form[key]) ? pyStr(form[key]) : '';
    const v = multiline.includes(key) ? raw.trim() : raw.split(/\s+/).filter(Boolean).join(' ');
    if (req && !v) { errs.push(`${label} can't be empty.`); continue; }
    if ([...v].length > cap) { errs.push(`Keep ${label.toLowerCase()} under ${cap} characters.`); continue; }
    const bad = [...new Set([...v.matchAll(/\{([\p{L}\p{N}_]+)\}/gu)].map((m) => m[1]!))].filter((p) => !known.has(p)).sort();
    if (bad.length) {
      errs.push(`${label} uses {${bad[0]!}}, which OneHR doesn't fill in. You can use ${placeholders.map((p) => `{${p}}`).join(', ')}.`);
      continue;
    }
    t[key] = v;
  }
  return [t, errs];
}

// ---- Admin task emails (8f104590 app.py 127057-127100) ----------------------------------------------------------

/** `admin_notify_addresses`: the addresses on the admin account's notification emails; none for a closed account. */
export function adminNotifyAddresses(w: OutboxWorld, uid: number): string[] {
  const u = userById(w, uid);
  if (!u || u.leftAt !== null) return []; // a closed account hears nothing (8 Dec 2026)
  return w.notifyEmails.filter((e) => e.userId === uid).sort((a, b) => a.id - b.id).map((e) => e.email);
}

/** `_admin_task_email`: one pending-task email to every address on an admin account; how many went. A failure is
 * logged, never raised. Nothing for a closed or retired admin (an admin email fix). */
export function adminTaskEmail(w: OutboxWorld, h: OutboxHooks, uid: number, subj: string, heading: string, paras: string[]): number {
  if (!h.mailConfigured()) return 0;
  const addrs = adminNotifyAddresses(w, uid);
  const who = userById(w, uid);
  if (!addrs.length || !who || who.leftAt) return 0; // the JOIN already says so: kept as defence in depth
  const body = h.adminBody(who, heading, paras);
  let n = 0;
  for (const a of addrs) {
    try {
      h.sendMail(a, subj, body, {});
      logNotification(w, null, uid, a, 'sent', null, [...subj].slice(0, 200).join(''), ADMIN_TASK_KIND);
      n += 1;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      logNotification(w, null, uid, a, 'failed', null, [...([...subj].slice(0, 120).join('') + ADMIN_TASK_ERR_SEP + msg)].slice(0, 200).join(''), ADMIN_TASK_KIND);
    }
  }
  return n;
}
