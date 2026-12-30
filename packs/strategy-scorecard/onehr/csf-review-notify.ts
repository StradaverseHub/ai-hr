// OneHR CSF port, C4b piece 1: the BU CEO's "in review" notice. notifyInReview (the check-in's sync calls it once, on the move of a unit-month into review),
// what it needs of source_module_review (unitName, allIn, queueMail, buildMail, the wave of a mass run) and of source_module (monthDates, signoffKind, reviewDueOn).
// Source: OneHR @ rev-a. source_module: _merge_dates 991, month_dates 1010, signoff_kind 1036, review_due_on 1073;
//   source_module_review: _unit_name 101, _all_in 161, wave 1573, _wave_args 1583, build_mail 1592, queue_mail 1604, notify_in_review 1960.
// Rules kept from S: a unit's dates are the coordinator's if saved (not NULL, not blank), else the CSF admin's calendar; the displayed review date is the unit's
// BG CEO sign-off date for a "single" unit once a coordinator set it; the notice goes to the unit's BU CEO seat holder, a count and a link, never twice for the
// same unit-month; it NEVER raises into the caller (a failed email must not stop a check-in's Send); a run that queues several goes out in waves.
// Platform seams (the platform, the TS platform owns them): the email words, names, fill and layout, the outbox, the wave rules and clock, the unit names.
import { type CheckinSyncStore, type SyncDeps, kpisIn } from "./csf-checkin-sync";
import { MONTH_NAMES, dshort } from "./csf-checkin-pure";
import { type Row, getPeriod } from "./csf-checkin-view";
import { type Dict, PyError, truthy } from "./csf-py";
import { pyStrip } from "./csf-pytext";

export const IN_REVIEW_KIND = "csf_in_review";
export const UNIT_STEPS = ["drop_on", "owners_by", "send_on", "review_on", "mmm_on"] as const;
export const GROUP_STEPS = ["signoff_on", "exco_on"] as const;
/** Which csf_periods column stands for a step until a coordinator saves a plan. */
export const DATE_FALLBACK: Record<string, string> = {
  drop_on: "numbers_due", owners_by: "notes_due", send_on: "notes_due", review_on: "review_due", mmm_on: "mmm_on", signoff_on: "group_view_on", exco_on: "group_view_on",
};

export interface ReviewStore extends CheckinSyncStore {
  /** SELECT * FROM csf_plans WHERE id=? */
  planRow(planId: unknown): Row | null;
  /** SELECT * FROM csf_periods WHERE fy=? AND month=? */
  periodRow(fy: unknown, month: number): Row | null;
  /** SELECT * FROM csf_unit_dates WHERE business_group=? AND company=? AND fy=? AND month=? */
  unitDatesRow(bg: unknown, company: unknown, fy: unknown, month: number): Row | null;
  /** SELECT * FROM csf_group_dates WHERE business_group=? AND fy=? AND month=? */
  groupDatesRow(bg: unknown, fy: unknown, month: number): Row | null;
  /** SELECT id FROM users WHERE bgceo_bg=? AND role!='admin' AND left_at IS NULL */
  bgceoIds(bg: unknown): unknown[];
  /** A.buceo_holder: SELECT u.* FROM buceo_seats s JOIN users u ON u.id=s.user_id WHERE s.business_group=? AND s.company=? */
  buceoHolder(bg: unknown, company: unknown): Row | null;
  /** SELECT 1 FROM email_outbox WHERE user_id=? AND kind=? AND detail=? AND status IN ('queued','sending','sent') */
  outboxHas(userId: unknown, kind: string, detail: string): boolean;
  /** A._outbox_add(db, kind, to, subject, body, user_id=, detail=, actor_id=, send_after=, batch=): the new outbox id. */
  outboxAdd(kind: string, to: string, subject: string, body: string, userId: unknown, detail: string, actorId: unknown, sendAfter: string | null, batch: string | null): number;
}

export interface WaveRules { on: boolean; size: number; gap: number }
export interface ReviewPlatform {
  displayCompany(bg: unknown, company: unknown): string | null;
  displayBg(bg: unknown): string | null;
  /** A.email_names(db, user): {display_name, first_name, full_name}. */
  emailNames(user: Row): Dict;
  /** A.email_tpl_words(key, db=db): the template in use. */
  emailTplWords(key: string): Dict;
  tplFill(text: string, vals: Dict): string;
  emGreet(text: string): string;
  emP(text: string): string;
  emEsc(text: string): string;
  onehrEmail(heading: string, body: string, opts: { button: [string, string]; sub: string; cycle: string; footer: string }): string;
  appBaseUrl(): string;
  waveRules(): WaveRules;
  /** A._utc_now() */
  utcNow(): Date;
  /** A._email_wave_at(i, rules, start): the send_after text of the i-th email of a run, null with waves off. */
  emailWaveAt(i: number, rules: WaveRules, start: Date): string | null;
  /** time.strftime("%Y%m%d%H%M%S") of the run's start. */
  batchStamp(): string;
  /** A.app.logger.exception */
  logException(message: string): void;
}

// ---- source_module: the unit's dates and how its month is signed off ----------------------------------------------------------------------------------

export type MonthDates = Dict & { source: Record<string, "plan" | "calendar"> };

/** _merge_dates: each step the plan's own value if saved (not NULL, not blank), else the calendar's. */
export function mergeDates(period: Row, unit: Row | null, group: Row | null): MonthDates {
  const out: Dict = {};
  const source: Record<string, "plan" | "calendar"> = {};
  for (const key of [...UNIT_STEPS, ...GROUP_STEPS]) {
    const row = (UNIT_STEPS as readonly string[]).includes(key) ? unit : group;
    const raw = row !== null ? row[key] : null;
    const v = truthy(raw) ? raw : null;
    out[key] = truthy(v) ? v : period[DATE_FALLBACK[key]];
    source[key] = truthy(v) ? "plan" : "calendar";
  }
  out.source = source;
  out.unit_set_by = unit !== null ? unit.set_by : null;
  out.unit_set_at = unit !== null ? unit.set_at : null;
  out.group_set_by = group !== null ? group.set_by : null;
  out.group_set_at = group !== null ? group.set_at : null;
  return out as MonthDates;
}

/** month_dates: the dates of ONE unit's month; null when csf_periods has no such month. */
export function monthDates(store: ReviewStore, bg: unknown, company: unknown, fy: unknown, month: number): MonthDates | null {
  const period = store.periodRow(fy, month);
  if (period === null) return null;
  return mergeDates(period, store.unitDatesRow(bg, company, fy, month), store.groupDatesRow(bg, fy, month));
}

/** signoff_kind: "none" (no BG CEO), "single" (the unit's BU CEO is the BG CEO), else "units". */
export function signoffKind(store: ReviewStore, bg: unknown, company: unknown): "none" | "single" | "units" {
  const bgceos = store.bgceoIds(bg);
  if (bgceos.length === 0) return "none";
  const holder = store.buceoHolder(bg, company);
  if (holder !== null && bgceos.includes(holder.id)) return "single";
  return "units";
}

/** review_due_on: the day the BU CEO's review of a unit's month is due, as the coordinator planned it. */
export function reviewDueOn(store: ReviewStore, bg: unknown, company: unknown, fy: unknown, month: number): unknown {
  const md = monthDates(store, bg, company, fy, month);
  if (md === null) return null;
  if (md.source.signoff_on === "plan" && signoffKind(store, bg, company) === "single") return md.signoff_on;
  return md.review_on;
}

// ---- source_module_review ---------------------------------------------------------------------------------------------------------------------------

/** _unit_name */
export function unitName(platform: Pick<ReviewPlatform, "displayCompany" | "displayBg">, plan: Row): string {
  return platform.displayCompany(plan.business_group, plan.company) || platform.displayBg(plan.business_group) || "";
}

/** _all_in: [every KPI in, how many are in, how many there are]. */
export function allIn(store: ReviewStore, planId: unknown, month: number): [boolean, number, number] {
  const [sent, n] = kpisIn(store, planId, month);
  return [n !== 0 && sent >= n, sent, n];
}

interface WaveState { i: number; rules: WaveRules; start: Date; batch: string }
let waveState: WaveState | null = null;

/** wave: a run that may queue several "in review" emails at once (the worker's sweep): they go out in waves, counted over the whole run. */
export function withWave<T>(platform: ReviewPlatform, run: (state: WaveState) => T): T {
  waveState = { i: 0, rules: platform.waveRules(), start: platform.utcNow(), batch: `csf-review-${platform.batchStamp()}` };
  try {
    return run(waveState);
  } finally {
    waveState = null;
  }
}

/** _wave_args: [send_after, batch] of the next email of the run; [null, null] outside one. */
export function waveArgs(platform: ReviewPlatform): [string | null, string | null] {
  const st = waveState;
  if (!st) return [null, null];
  const i = st.i;
  st.i += 1;
  return [platform.emailWaveAt(i, st.rules, st.start), st.batch];
}

const BLANK_DROPS_SENTENCE = ["closes_on"];
const BODY_FIELDS = ["opening", "closing", "footer"];
/** drop_blank_sentences: the text without each sentence holding a blank placeholder; line breaks kept. */
export function dropBlankSentences(text: string, blank: readonly string[]): string {
  if (blank.length === 0 || !text) return text || "";
  const marks = blank.map((b) => `{${b}}`);
  return text.split(/(\n+)/).map((part) => part.startsWith("\n") ? part
    : part.split(/(?<=[.!?])[ \t]+/).filter((x) => !marks.some((m) => x.includes(m))).join(" ")).join("");
}

/** Python's re `\n\s*\n` (JS `\s` differs: it takes U+FEFF and leaves U+001C-U+001F and U+0085 out). */
const BLANK_LINE = /\n[\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*\n/;
/** The signing emails, tagged "Budget & CSF" (the two reminder kinds' senders are not ported). */
const BUDGET_KINDS: readonly string[] = ["csf_commit_ready", "csf_sign_remind", "csf_sign_progress"];

/** build_mail: [subject, html] of one CSF email in the words of the template in use, addressed to `user`. */
export function buildMail(platform: ReviewPlatform, key: string, user: Row, vals: Dict, path: string, words: Dict | null = null, fy: number | null = null): [string, string] {
  const t = words !== null && truthy(words) ? words : platform.emailTplWords(key);
  const all: Dict = { ...platform.emailNames(user), ...vals };
  // u08: a blank closing date drops the whole sentence in the body fields, never "closes on .".
  const blank = BLANK_DROPS_SENTENCE.filter((b) => b in vals && !truthy(vals[b]));
  const fill = (k: string): string => {
    const raw = truthy(t[k]) ? String(t[k]) : "";
    return platform.tplFill(BODY_FIELDS.includes(k) ? dropBlankSentences(raw, blank) : raw, all);
  };
  // A blank line in the opening or closing starts a new paragraph.
  const paras = (k: string): string[] => fill(k).split(BLANK_LINE).map(pyStrip).filter(Boolean).map((p) => platform.emP(platform.emEsc(p)));
  const body = [platform.emGreet(fill("greeting")), ...paras("opening"), ...paras("closing")];
  const tag = BUDGET_KINDS.includes(key) ? "Budget & CSF" : "CSF Scorecard";
  return [fill("subject"), platform.onehrEmail(fill("heading"), body.join(""), {
    button: [fill("button"), platform.appBaseUrl() + path], sub: fill("sub"), cycle: truthy(fy) ? `FY${fy} ${tag}` : tag, footer: fill("footer"),
  })];
}

/** queue_mail: one email into the outbox for an active, non-admin person with an address; never twice for the same event (kind, person and detail). */
export function queueMail(store: ReviewStore, kind: string, user: Row | null, subject: string, body: string, detail: string, actorId: unknown,
  sendAfter: string | null = null, batch: string | null = null): number | null {
  if (user === null || truthy(user.left_at) || user.role === "admin" || !pyStrip(String(user.email ?? ""))) return null;
  if (store.outboxHas(user.id, kind, detail)) return null;
  return store.outboxAdd(kind, pyStrip(String(user.email)), subject, body, user.id, detail, actorId, sendAfter, batch);
}

/** MONTH_NAMES[month - 1] as Python indexes it: a month past 12 or before -11 is an IndexError (which notify_in_review swallows). */
export function monthName(month: number): string {
  const j = month - 1 < 0 ? MONTH_NAMES.length + month - 1 : month - 1;
  if (j < 0 || j >= MONTH_NAMES.length) throw new PyError("IndexError", "tuple index out of range");
  return MONTH_NAMES[j]!;
}

/** notify_in_review: a unit's month has just gone into review: tell the unit's BU CEO, a count and a link. Never raises into the caller. */
export function notifyInReview(store: ReviewStore, platform: ReviewPlatform, planId: unknown, fy: unknown, month: number): number | null {
  try {
    const plan = store.planRow(planId);
    const holder = plan ? store.buceoHolder(plan.business_group, plan.company) : null;
    if (holder === null) return null;
    getPeriod(store, fy, month);
    const [, nIn, nTotal] = allIn(store, planId, month);
    const due = reviewDueOn(store, plan!.business_group, plan!.company, fy, month);   // the unit's own date when its coordinator planned one, else the calendar's
    const vals: Dict = { unit: unitName(platform, plan!), month: monthName(month), in_count: String(nIn), total_count: String(nTotal), due: truthy(due) ? dshort(due) : "" };
    const [subject, body] = buildMail(platform, IN_REVIEW_KIND, holder, vals, `/csf/review/${String(planId)}/${String(fy)}/${month}`, null, fy as number);
    const [sendAfter, batch] = waveArgs(platform);
    return queueMail(store, IN_REVIEW_KIND, holder, subject, body, `csf_in_review:plan${String(planId)}:m${month}`, null, sendAfter, batch);
  } catch {
    try {
      platform.logException("csf in-review email");
    } catch {
      /* the log itself failed: nothing more to do */
    }
    return null;
  }
}

/** The check-in sync's seam, wired: a unit-month that moves into review tells its BU CEO. */
export function reviewSyncDeps<St extends ReviewStore>(platform: ReviewPlatform): SyncDeps<St> {
  return { notifyInReview: (store, planId, fy, month) => void notifyInReview(store, platform, planId, fy, month) };
}
