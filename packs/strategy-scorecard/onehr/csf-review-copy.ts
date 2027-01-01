// OneHR CSF port, C4b piece 8a: the copy mail (who gets the copy of an approved month, what it says, queueing it) and the BG CEO's mail (the "ready for your sign-off" note, the
// "sent back" notice). Source: OneHR @ rev-a. source_module_review: _TONE 1978, _cp_box 1984, copy_facts 1997, build_copy_mail 2035, queue_copies 2082, signoff_ready_send_after
// 2127, _round_no 2141, bg_ceos_of 2146, mark_ready_for_signoff 2152, queue_signoff_ready 2165, notify_bg_sent_back 2291; source_module: copy_recipients 4482, csf_tables_present 935,
// signoff_row 1114, log_activity 1086 (with ACTIVITY_KINDS / ACTIVITY_ROLES).
// Rules kept from S (privacy: who gets which email): the copy goes to the BG CEO of the plan's group (every active non-admin holder of the seat) first, then each ACTIVE Group committee entry in list
// order, a person once. The BG CEOs go into `seen` even when exco_only (the BG CEO's own sign-off copies Group committee alone): a BG CEO who is also on the copy list is therefore never copied as
// EXCO then; exco_only drops them from the output only. An entry with removed_at is gone; an admin is never mailed; someone who has left or has no address is skipped and logged by id. The
// same email goes to everyone and names no one. The ready-for-sign-off note goes to the unit's BG CEOs only, the sent-back notice to the unit's BU CEO only (the KPI numbers and names, never the
// note). Every mail function never raises into its caller. Sending is the outbox's job, not ours: these only queue.
// Seams (the TS platform and source_module_final / the review's own load_lines own them): load_lines, score_words, open_log, source_module_final.asks_in_code and own_asks (C4d), the email layout.
import { dshort } from "./csf-checkin-pure";
import type { Row } from "./csf-checkin-view";
import { PyDate, PyError, pyStr, truthy } from "./csf-py";
import { pyStrip } from "./csf-pytext";
import type { ReviewRv } from "./csf-review-layout";
import { monthDates, monthName, queueMail, buildMail, unitName, type ReviewPlatform, type ReviewStore } from "./csf-review-notify";
import { dayText } from "./csf-review-other";
import { BG_BACK_KIND, COPY_KIND, SIGNOFF_READY_KIND } from "./csf-review-mail";
import type { Dict } from "./csf-py";
import type { ApproveDeps } from "./csf-review-approve";
import type { SampleDeps } from "./csf-review-mail";

export const ACTIVITY_KINDS: readonly string[] = ["asked", "reminded", "reminded_all", "answered", "sent", "ceo_sent_back", "approved", "ready_for_signoff",
  "bg_sent_back", "ceo_amended", "signed_off", "dates_set", "group_dates_set", "report_dropped", "replied"];
export const ACTIVITY_ROLES: readonly string[] = ["coordinator", "kpi_owner", "ap_owner", "bu_ceo", "bg_ceo", "csf_admin"];
/** (hour, minute) MYT of the run the "ready for your sign-off" note goes out in; null = send at once. */
export const SIGNOFF_READY_AT_MYT: readonly [number, number] | null = [8, 30];

export interface CopyStore extends ReviewStore {
  /** csf_tables_present(db) >= len(CSF_TABLES): every CSF table is there */
  tablesPresent(): boolean;
  /** SELECT * FROM users WHERE bgceo_bg=? AND role!='admin' AND left_at IS NULL ORDER BY id */
  bgceoRows(bg: unknown): Row[];
  /** SELECT u.*, c.label AS copy_label FROM csf_copy_list c JOIN users u ON u.id=c.user_id WHERE c.removed_at IS NULL AND u.role!='admin' ORDER BY c.added_at, c.id */
  copyListRows(): Row[];
  /** SELECT * FROM csf_signoffs WHERE plan_id=? AND month=? */
  signoffRow(planId: unknown, month: number): Row | null;
  /** SELECT * FROM csf_digests WHERE plan_id=? AND month=? */
  digestRow(planId: unknown, month: number): Row | null;
  /** SELECT COUNT(*) FROM csf_activity WHERE plan_id=? AND month=? AND kind=? */
  activityCount(planId: unknown, month: number, kind: string): number;
  /** INSERT INTO csf_activity(plan_id, fy, month, kind, role, item_kind, item_id, actor_id, detail) VALUES (?,?,?,?,?,?,?,?,?): the new id */
  insertActivity(planId: unknown, fy: unknown, month: number, kind: string, role: string, itemKind: unknown, itemId: unknown, actorId: unknown, detail: unknown): number;
  /** SELECT datetime('now') */
  nowText(): string;
  /** INSERT INTO csf_signoffs(plan_id, fy, month, status, ready_at, updated_at) VALUES (?,?,?, 'waiting', ?, ?) ON CONFLICT(plan_id, month) DO UPDATE SET status='waiting',
   * ready_at=excluded.ready_at, signed_by=NULL, signed_at=NULL, updated_at=excluded.updated_at */
  upsertSignoffWaiting(planId: unknown, fy: unknown, month: number, now: string): void;
  /** UPDATE csf_bg_returns SET resolved_at=? WHERE plan_id=? AND month=? AND resolved_at IS NULL */
  resolveBgReturns(planId: unknown, month: number, now: string): void;
}

export interface CopyPlatform extends ReviewPlatform {
  emP(text: string, style?: string): string;
  /** A._EM_FONT */
  emFont(): string;
  onehrEmail(heading: string, body: string, opts: { button: [string, string]; sub: string; cycle: string; footer: string; lightHead?: boolean }): string;
  /** app._today_myt() */
  todayMyt(): PyDate;
  /** A.app.logger.info */
  logInfo(message: string, ...args: unknown[]): void;
}

export interface CopyDeps {
  /** load_lines(db, plan, month, iso, state) */
  loadLines(plan: Row, month: number, iso: string, state: string): ReviewRv & Row;
  /** score_words(rv): [total, words] */
  scoreWords(rv: ReviewRv & Row): [string, string];
  /** open_log(db, plan_id, month) */
  openLog(planId: unknown, month: number): Row[];
  /** source_module_final.asks_in_code(rv, log_open): the report's asks of EXCO (C4d) */
  asksInCode(rv: ReviewRv & Row, logOpen: Row[]): Row[];
  /** len(source_module_final.own_asks(source_module_final.sections_of(dg, "approved"))): the asks the BU CEO added in their own words (C4d) */
  ownAskCount(dg: Row | null): number;
}

const KEY_ERROR = (k: string): PyError => new PyError("KeyError", k);

// ---- source_module ----------------------------------------------------------------------------------------------------------------------------

/** log_activity: write one event of a unit's month and return its row id. ValueError for a kind or role not on the lists. Never commits. */
export function logActivity(store: Pick<CopyStore, "insertActivity">, planId: unknown, fy: unknown, month: number, kind: string, role: string, actorId: unknown, itemKind: unknown = null, itemId: unknown = null,
  detail: unknown = null): number {
  if (!ACTIVITY_KINDS.includes(kind)) throw new PyError("ValueError", `unknown activity kind: ${kind}`);
  if (!ACTIVITY_ROLES.includes(role)) throw new PyError("ValueError", `unknown activity role: ${role}`);
  if (itemKind !== null && itemKind !== "kpi" && itemKind !== "ap") throw new PyError("ValueError", "unknown activity item kind");
  return store.insertActivity(planId, fy, month, kind, role, itemKind, itemId, actorId, detail);
}

/** copy_recipients: [(users row, label)] the people a plan's month is copied to. See the file's rules: BG CEOs enter `seen` even with exco_only. */
export function copyRecipients(store: CopyStore, plan: Row, excoOnly = false): Array<[Row, unknown]> {
  if (!store.tablesPresent()) return [];
  const out: Array<[Row, unknown]> = [];
  const seen = new Set<unknown>();
  const bg = pyStrip(truthy(plan.business_group) ? (plan.business_group as string) : "");
  if (bg) {
    for (const r of store.bgceoRows(bg)) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        if (!excoOnly) out.push([r, "BG CEO"]);
      }
    }
  }
  for (const r of store.copyListRows()) {
    if (!seen.has(r.id)) {
      seen.add(r.id);
      out.push([r, r.copy_label]);
    }
  }
  return out;
}

// ---- source_module_review: the copy mail -------------------------------------------------------------------------------------------------------

const TONE = new Map<unknown, string>([["blue", "#bcd0f5"], ["green", "#b9e3c9"], ["amber", "#f0d6b4"], ["red", "#f0c9c9"], [null, "#dfe3ec"]]);
const TONE_INK: Record<string, string> = { on: "#1d6b3c", watch: "#8a4a12", off: "#a32424", not_in: "#4a5165", not_due: "#4a5165", target_follow: "#4a5165" };
const TONE_OF: Record<string, string> = { green: "on", blue: "on", amber: "watch", red: "off" };

/** _cp_box: a white box with its tone in the border (the border on the cell, bgcolor white as well as background). */
function cpBox(font: string, border: string, inner: string, width = ""): string {
  return `<table role="presentation" ${width ? `width="${width}" ` : 'width="100%" '}cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" class="oh-row" style="background:#ffffff;`
    + `border-collapse:separate;margin:0 0 12px"><tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${border};border-radius:10px;`
    + `padding:14px 16px;font:14px/1.5 ${font};color:#3a4060">${inner}</td></tr></table>`;
}

/** copy_facts: what the copy email says about an approved month, all of it OneHR's own. No person is named anywhere in it. */
export function copyFacts(store: CopyStore, deps: CopyDeps, platform: CopyPlatform, plan: Row, month: number, iso: string): Dict {
  const rv = deps.loadLines(plan, month, iso, "approved");
  const [total, words] = deps.scoreWords(rv);
  const counts: Record<string, number> = { on: 0, watch: 0, off: 0, not_in: 0, not_due: 0, target_follow: 0 };
  const off: Array<[string, string]> = [];
  for (const ln of rv.lines) {
    if (truthy(ln.target_follow)) { counts.target_follow! += 1; continue; }   // its own count: never "not in", never "not due"
    if (truthy(ln.not_due)) { counts.not_due! += 1; continue; }   // not due this month is not "not in"
    if (ln.state !== "in" || !truthy(ln.rag)) { counts.not_in! += 1; continue; }
    const bucket = TONE_OF[ln.rag as string];
    if (bucket === undefined || !Object.hasOwn(TONE_OF, ln.rag as string)) throw KEY_ERROR(pyStr(ln.rag));
    counts[bucket]! += 1;
    if (ln.rag === "red") {
      off.push([`${pyStr(ln.number)} ${pyStr(ln.name)}`, truthy(ln.variance) && ln.variance !== "on plan" ? `${pyStr(ln.variance)} year to date` : "off track against its plan to date"]);
    }
  }
  const asks = deps.asksInCode(rv, deps.openLog(plan.id, month));
  const decisions = [...new Set(asks.filter((a) => truthy(a.num)).map((a) => a.num as string))];
  const decisionsUnnumbered = asks.filter((a) => !truthy(a.num)).length;
  const decisionsOwn = deps.ownAskCount(store.digestRow(plan.id, month));
  const dgr = store.digestRow(plan.id, month);
  const approvedAt = dgr !== null ? (truthy(dgr.report_approved_at) ? dgr.report_approved_at : dgr.approved_at) : null;
  const so = store.signoffRow(plan.id, month);
  const signedOn = so !== null && so.status === "signed" && truthy(so.signed_at) ? dayText(so.signed_at, platform) : "";
  return {
    signed_on: signedOn, score: total, status: truthy(total) ? words : "Partial", tone: truthy(total) ? rv.colour : null, counts, n: rv.n_total, off, decisions,
    decisions_unnumbered: decisionsUnnumbered, decisions_own: decisionsOwn, approved_on: truthy(approvedAt) ? dayText(approvedAt, platform) : dshort(iso),
    unit: unitName(platform, plan), group: platform.displayBg(plan.business_group) || "", fy: plan.fy, partial_words: truthy(total) ? "" : words,
    basis: truthy((rv as Row).basis) ? (rv as Row).basis : "",
  };
}

function count(c: Dict, k: string): number {
  if (!Object.hasOwn(c, k)) throw KEY_ERROR(k);
  return c[k] as number;
}

/** build_copy_mail: [subject, html] of the copy email, the same for every recipient. Light only, white boxes. It names no person. */
export function buildCopyMail(platform: CopyPlatform, facts: Dict, mname: string, path: string, words: Dict | null = null): [string, string] {
  const t = words !== null && truthy(words) ? words : platform.emailTplWords(COPY_KIND);
  const vals: Dict = { unit: facts.unit, group: facts.group, month: mname, fy: pyStr(facts.fy), score: truthy(facts.score) ? facts.score : "partial", status: facts.status, approved_on: facts.approved_on };
  const fill = (k: string): string => platform.tplFill(truthy(t[k]) ? String(t[k]) : "", vals);
  const esc = platform.emEsc;
  const F = platform.emFont();
  const c = facts.counts as Dict;
  const INK: Record<string, string> = { amber: "#8a4a12", red: "#a32424", green: "#1d6b3c", blue: "#1f4ba3" };
  const inkOf = typeof facts.tone === "string" && Object.hasOwn(INK, facts.tone) ? INK[facts.tone]! : "#4a5165";
  const scoreCell = `<span style="font:12px/1.4 ${F};color:#5f6678">Month score</span><br><span style="font:700 26px/1.2 ${F};color:#252A59">${esc(truthy(facts.score) ? String(facts.score) : "Partial")}</span><br>`
    + `<span style="font:700 13px/1.4 ${F};color:${inkOf}">${esc(truthy(facts.score) ? String(facts.status) : (truthy(facts.partial_words) ? String(facts.partial_words) : "Partial"))}</span>`
    + (truthy(facts.basis) ? `<br><span style="font:12px/1.4 ${F};color:#5f6678">${esc(String(facts.basis))}</span>` : "");
  const labels: Array<[string, string]> = [["on", "on track"], ["watch", "watch"], ["off", "off track"], ["not_in", "not in"], ["not_due", "not due"], ["target_follow", "target to follow"]];
  const parts: string[] = [];
  for (const [k, lab] of labels) {
    if ((k !== "not_due" && k !== "target_follow") || truthy(c[k])) parts.push(`<b style="color:${TONE_INK[k]!}">${count(c, k)}</b> ${lab}`);
  }
  const n = facts.n as number;
  const nCell = `<span style="font:12px/1.4 ${F};color:#5f6678">${n} KPI${n === 1 ? "" : "s"}</span><br><span style="font:13.5px/1.7 ${F};color:#3a4060">${parts.join(" &middot; ")}</span>`;
  const body: string[] = [platform.emGreet(fill("greeting")), platform.emP(esc(fill("opening"))),
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td valign="top" width="40%">'
    + `${cpBox(F, TONE.has(facts.tone) ? TONE.get(facts.tone)! : TONE.get(null)!, scoreCell)}</td><td width="12"></td><td valign="top">${cpBox(F, TONE.get(null)!, nCell)}</td></tr></table>`];
  const offList = facts.off as Array<[string, string]>;
  if (offList.length > 0) {
    const lines = offList.map(([k, v]) => `<p style="margin:8px 0 0;font:13.5px/1.5 ${F};color:#3a4060"><b>${esc(k)}:</b> ${esc(v)}.</p>`).join("");
    body.push(cpBox(F, TONE.get("red")!, `<b style="font:700 13.5px/1.4 ${F};color:#a32424">Off track</b>${lines}`));
  }
  if (truthy(facts.signed_on)) body.push(platform.emP(esc(`The BG CEO signed it off on ${String(facts.signed_on)}.`)));
  const dec = facts.decisions as string[];
  const unnum = truthy(facts.decisions_unnumbered) ? (facts.decisions_unnumbered as number) : 0;
  let decWords = "";
  if (dec.length > 0) decWords = `KPI ${dec.join(", KPI ")}${unnum ? ` and ${unnum} more open in the decision log` : ""}. The words are in the CSF view.`;
  else if (unnum) decWords = `${unnum} open in the decision log. The words are in the CSF view.`;
  const own = truthy(facts.decisions_own) ? (facts.decisions_own as number) : 0;
  if (own) decWords = `${decWords ? decWords.replace(/\.+$/, "") + ", and " : ""}${own} added by the BU CEO. The words are in the CSF report.`;
  body.push(platform.emP(`<b>Decisions asked:</b> ${decWords ? esc(decWords) : "none this month."}`, `font:13.5px/1.5 ${F};color:#3a4060`));
  if (fill("closing")) body.push(platform.emP(esc(fill("closing"))));
  const html = platform.onehrEmail(fill("heading"), body.join(""), { button: [fill("button"), platform.appBaseUrl() + path], sub: fill("sub"), cycle: `FY${pyStr(facts.fy)} CSF Scorecard`,
    footer: fill("footer"), lightHead: true });
  return [fill("subject"), html];
}

/** queue_copies: queue the copy of an approved month: ONE email to each recipient, the same to all, in waves. `excoOnly`: Group committee alone. Idempotent per unit-month and person. Never raises. */
export function queueCopies(store: CopyStore, deps: CopyDeps, platform: CopyPlatform, u: Row | null, plan: Row, month: number, iso: string, excoOnly = false): { queued: number; skipped: number } {
  const out = { queued: 0, skipped: 0 };
  try {
    const recips = excoOnly ? copyRecipients(store, plan, true) : copyRecipients(store, plan);
    if (recips.length === 0) return out;
    const facts = copyFacts(store, deps, platform, plan, month, iso);
    const [subject, body] = buildCopyMail(platform, facts, monthName(month), `/csf/final/${String(plan.id)}/${String(plan.fy)}/${month}`);   // the CSF report page, not the review
    const rules = platform.waveRules();
    const start = platform.utcNow();
    const batch = `csf-copy-${String(plan.id)}-${month}-${platform.batchStamp()}`;
    const detail = `csf_copy:plan${String(plan.id)}:m${month}`;
    for (const [r] of recips) {
      if (truthy(r.left_at) || !pyStrip(truthy(r.email) ? (r.email as string) : "")) {
        out.skipped += 1;
        try {
          platform.logInfo("csf copy email not queued: user %s has %s", r.id, truthy(r.left_at) ? "left" : "no address");
        } catch {
          /* the log itself failed */
        }
        continue;
      }
      if (queueMail(store, COPY_KIND, r, subject, body, detail, u !== null ? u.id : null, platform.emailWaveAt(out.queued, rules, start), batch) !== null) out.queued += 1;
    }
  } catch {
    try {
      platform.logException("csf copy email");
    } catch {
      /* nothing more to do */
    }
  }
  return out;
}

// ---- source_module_review: the BG CEO's mail ---------------------------------------------------------------------------------------------------

const pad = (n: number): string => String(n).padStart(2, "0");

/** signoff_ready_send_after: the send_after (UTC text) of a ready-for-sign-off note: the next SIGNOFF_READY_AT_MYT at or after now, or null (due now) when the constant is null. */
export function signoffReadySendAfter(platform: Pick<ReviewPlatform, "utcNow">, nowUtc: Date | null = null, at: readonly [number, number] | null = SIGNOFF_READY_AT_MYT): string | null {
  if (at === null) return null;
  const now = nowUtc ?? platform.utcNow();
  const nowMyt = now.getTime() + 8 * 3600000;
  const d = new Date(nowMyt);
  let run = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), at[0], at[1], 0, 0);
  if (run < nowMyt) run += 86400000;
  const r = new Date(run - 8 * 3600000);
  return `${r.getUTCFullYear()}-${pad(r.getUTCMonth() + 1)}-${pad(r.getUTCDate())} ${pad(r.getUTCHours())}:${pad(r.getUTCMinutes())}:${pad(r.getUTCSeconds())}`;
}

/** _round_no: how many times this unit-month has logged `kind` (a re-approval after a send-back is round 2). Part of the email's detail key. */
export function roundNo(store: Pick<CopyStore, "activityCount">, planId: unknown, month: number, kind: string): number {
  return store.activityCount(planId, month, kind);
}

/** bg_ceos_of: the active, non-admin holders of the plan's BG CEO seat, by id. */
export function bgCeosOf(store: CopyStore, plan: Row): Row[] {
  const bg = pyStrip(truthy(plan.business_group) ? (plan.business_group as string) : "");
  if (!bg) return [];
  return store.bgceoRows(bg);
}

/** queue_signoff_ready: one "ready for your sign-off" email to each BG CEO of the plan's group (unit, month, the group's sign-off date, a link; no figure). Idempotent per round. Never raises. */
export function queueSignoffReady(store: CopyStore, platform: CopyPlatform, u: Row | null, plan: Row, month: number, readyAt: string, round: number): { queued: number; skipped: number } {
  const out = { queued: 0, skipped: 0 };
  try {
    const md = monthDates(store, plan.business_group, plan.company, plan.fy, month);
    const vals: Dict = { unit: unitName(platform, plan), month: monthName(month), fy: pyStr(plan.fy), signoff_on: md !== null ? dayText(md.signoff_on, platform) : "" };
    const sendAfter = signoffReadySendAfter(platform);
    const detail = `csf_signoff_ready:plan${String(plan.id)}:m${month}:${readyAt}:r${round}`;
    const batch = `csf-signoff-${String(plan.id)}-${month}`;
    for (const r of bgCeosOf(store, plan)) {
      const [subject, body] = buildMail(platform, SIGNOFF_READY_KIND, r, vals, `/csf/review/${String(plan.id)}/${String(plan.fy)}/${month}`, null, plan.fy as number);
      if (queueMail(store, SIGNOFF_READY_KIND, r, subject, body, detail, u !== null ? u.id : null, sendAfter, batch) !== null) out.queued += 1;
      else out.skipped += 1;
    }
  } catch {
    try {
      platform.logException("csf sign-off ready email");
    } catch {
      /* nothing more to do */
    }
  }
  return out;
}

/** mark_ready_for_signoff: the BU CEO has approved a unit whose BG CEO signs it off: the sign-off becomes 'waiting', open send-backs are resolved, 'ready_for_signoff' is logged, and each BG CEO is told. */
export function markReadyForSignoff(store: CopyStore, platform: CopyPlatform, u: Row, plan: Row, month: number): { queued: number; skipped: number } {
  const now = store.nowText();
  store.upsertSignoffWaiting(plan.id, plan.fy, month, now);
  store.resolveBgReturns(plan.id, month, now);
  logActivity(store, plan.id, plan.fy, month, "ready_for_signoff", "bu_ceo", u.id);
  return queueSignoffReady(store, platform, u, plan, month, now, roundNo(store, plan.id, month, "ready_for_signoff"));
}

/** notify_bg_sent_back: tell the unit's BU CEO the BG CEO sent KPIs back: the KPI numbers and names, a link; never the note's words. Idempotent per round; never raises. */
export function notifyBgSentBack(store: CopyStore, platform: CopyPlatform, u: Row | null, plan: Row, month: number, kpis: readonly Row[], round: number): number | null {
  try {
    const holder = store.buceoHolder(plan.business_group, plan.company);
    if (holder === null) return null;
    const names = kpis.map((k) => `KPI ${pyStr(k.number)} ${pyStr(k.name)}`);
    if (names.length === 0) throw new PyError("IndexError", "list index out of range");
    const vals: Dict = { unit: unitName(platform, plan), month: monthName(month), kpis: names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]!}` : names[0]! };
    const [subject, body] = buildMail(platform, BG_BACK_KIND, holder, vals, `/csf/review/${String(plan.id)}/${String(plan.fy)}/${month}`, null, plan.fy as number);
    return queueMail(store, BG_BACK_KIND, holder, subject, body, `csf_bg_sent_back:plan${String(plan.id)}:m${month}:r${round}`, u !== null ? u.id : null);
  } catch {
    try {
      platform.logException("csf bg sent back email");
    } catch {
      /* nothing more to do */
    }
    return null;
  }
}

// ---- the seams of pieces 6 and 7, filled ------------------------------------------------------------------------------------------------------

/** Piece 6's ApproveDeps seams: the BU CEO's report approval marks a BG-signed unit ready (and tells its BG CEOs) or queues the copy to Group committee and the BG CEO. Same functions, no second copy. */
export function approveMailSeams(store: CopyStore, deps: CopyDeps, platform: CopyPlatform): Pick<ApproveDeps, "markReadyForSignoff" | "queueCopies"> {
  return {
    markReadyForSignoff: (u, plan, month) => markReadyForSignoff(store, platform, u, plan, month),
    queueCopies: (u, plan, month, iso) => queueCopies(store, deps, platform, u, plan, month, iso),
  };
}

/** Piece 7's SampleDeps seam: email_sample's copy body is build_copy_mail's own. */
export function sampleMailSeams(platform: CopyPlatform): Pick<SampleDeps, "buildCopyMail"> {
  return { buildCopyMail: (facts, mname, path, words) => buildCopyMail(platform, facts, mname, path, words) };
}
