// OneHR CSF port, C4b piece 8b-ii: the 08:30 "your pending items" email, everything that USES the parts. Source: OneHR @ rev-a, source_module_review: PENDING_KIND 1628,
// pending_on 1646, _days_back 1652, _iso_d 1659, _qm 1666, _pn_lines 1822, _pn_section 1851, pending_mail 1862, pending_send 1877, csf_pending_auto 1906, _pn_cancel 1930, pending_recheck 1935,
// pending_dates_moved 1962. NOT here (piece 8b-i, still to do): pending_parts, the big batched read of what waits on each person; it is the `PendingDeps.pendingParts` seam.
// Rules kept from S (privacy: who is mailed, and when it is withdrawn): ONE merged email a person a day (the outbox's person + kind + detail "csf_pending:<iso>" dedupe); a person who
// opted out of reminders gets none, at queue time AND again just before it goes (`optoutDrop`, which fails closed); gated by the CSF switch and the super admin's switch (off by default);
// a recheck cancels it when nothing waits on the person any more; the email carries codes, names and counts only, never a figure; admins, people who left and people with no address
// are refused by queueMail. Mass sends go out in waves. Nothing here sends: it queues and withdraws outbox rows.
import { dshort } from "./csf-checkin-pure";
import type { Row } from "./csf-checkin-view";
import { PyDate, type PyDateTime, truthy, type Dict } from "./csf-py";
import { pyStrip } from "./csf-pytext";
import { queueMail, waveArgs, withWave, type ReviewPlatform, type ReviewStore } from "./csf-review-notify";

export const PENDING_KIND = "csf_pending";
export const PENDING_SETTING = "csf_pending_email_on";
export const PENDING_LAST_KEY = "csf_pending_last";
export const PN_PLACEHOLDERS: readonly string[] = ["display_name", "first_name", "full_name", "date"];

/** One person's parts (S's dict of four lists); a unit's `key` is any value that is the same for the same unit. */
export type PendingParts = { owner?: Dict[]; coord?: Dict[]; buceo?: Dict[]; bgceo?: Dict[] };

export interface PendingStore extends ReviewStore {
  /** SELECT value FROM app_settings WHERE key=? : the value, null when there is no row */
  settingValue(key: string): string | null;
  /** INSERT OR REPLACE INTO app_settings(key,value) VALUES (?, ?) */
  setSetting(key: string, value: string): void;
  /** SELECT * FROM users WHERE id IN (...) (one read of at most 500 ids) */
  usersByIds(ids: number[]): Row[];
  /** SELECT * FROM users WHERE id=? */
  userRow(id: unknown): Row | null;
  /** SELECT * FROM email_outbox WHERE id=? */
  outboxRow(id: unknown): Row | null;
  /** UPDATE email_outbox SET status='cancelled', error=? WHERE id=? */
  cancelOutbox(id: unknown, why: string): void;
  /** UPDATE email_outbox SET subject=?, body=? WHERE id=? */
  setOutboxText(id: unknown, subject: string, body: string): void;
  /** UPDATE email_outbox SET status='cancelled', error='dates changed' WHERE kind='csf_pending' AND status='queued' AND detail=?: the rows changed */
  cancelQueuedPending(detail: string): number;
  /** db.commit() / db.rollback() of OneHR's caller's transaction */
  commit(): void;
  rollback(): void;
  /** SAVEPOINT csf_pn_moved / ROLLBACK TO csf_pn_moved + RELEASE csf_pn_moved / RELEASE csf_pn_moved */
  savepoint(): void;
  rollbackToSavepoint(): void;
  releaseSavepoint(): void;
}

export interface PendingPlatform extends ReviewPlatform {
  /** A._EM_FONT */
  emFont(): string;
  onehrEmail(heading: string, body: string, opts: { button: [string, string]; sub: string; cycle: string; footer: string; lightHead?: boolean }): string;
  /** C.csf_on(): the CSF switch for this server */
  csfOn(): boolean;
  /** A.email_optout_ids(db, kind): the ids of people who opted out of that kind */
  optoutIds(kind: string): Set<number>;
  /** {"send_time": A.ready_rules()["send_time"]} */
  readySendTime(): unknown;
  /** A.lp_due_now(db, {"send_time": ...}, now, last_key=, what=): [due, why] */
  lpDueNow(sendTime: unknown, now: PyDateTime, lastKey: string, what: string): [boolean, string];
  /** A._now_myt() */
  nowMyt(): PyDateTime;
  /** A._today_myt() */
  todayMyt(): PyDate;
  /** A._outbox_optout_drop(db, row, "reminder", kind): true when the row was dropped because the person opted out since it was queued (fails closed) */
  optoutDrop(row: Row, optKind: string, kind: unknown): boolean;
  /** A.log_notification(db, cycle_id, user_id, to_email, status, 0, why, kind=) */
  logNotification(cycleId: unknown, userId: unknown, toEmail: unknown, status: string, n: number, why: string, kind: unknown): void;
}

export interface PendingDeps {
  /** pending_parts(db, today, uid=None): {user id: parts} of what waits on each person TODAY (8b-i); with `uid` only that person's part, {} when none. A GET: writes nothing. */
  pendingParts(today: PyDate, uid?: unknown): Map<number, PendingParts>;
}

const AP_PREFIX = "Action plan";

/** pending_on: whether the super admin has switched the pending items email on (CSF settings card). Off by default. */
export function pendingOn(store: PendingStore): boolean {
  const v = store.settingValue(PENDING_SETTING);
  return v !== null && v === "1";
}

/** _days_back: the date n CALENDAR days before `d` (weekends included). */
export function daysBack(d: PyDate, n: number): PyDate {
  return d.addDays(-n);
}

/** _iso_d: the date of the first ten characters of a value, null when there is none or it does not read. */
export function isoD(v: unknown): PyDate | null {
  if (!truthy(v)) return null;
  try {
    return PyDate.fromIso(String(v).slice(0, 10));
  } catch {
    return null;
  }
}

/** _qm: n question marks, comma-joined. */
export function qm(n: number): string {
  return Array.from({ length: n }, () => "?").join(",");
}

const asStr = (v: unknown): string => String(v);

/** _pn_lines: the email's sections, in plain words: [(heading, [lines])], ONE section a unit, the person's own part there only; a BG CEO's counts get a section a group. */
export function pnLines(parts: PendingParts): Array<[string, string[]]> {
  const units = new Map<unknown, [string, string[]]>();
  const add = (unit: string, line: string, key?: unknown): void => {
    const k = truthy(key) ? key : unit;
    let e = units.get(k);
    if (e === undefined) {
      e = [unit, []];
      units.set(k, e);
    }
    e[1].push(line);
  };
  for (const o of parts.owner ?? []) {
    for (const x of o.lines as string[]) add(o.unit as string, `${x}: no ${asStr(o.month)} ${x.startsWith(AP_PREFIX) ? "update" : "result"} yet`, o.key);
  }
  for (const c of parts.coord ?? []) {
    if (truthy(c.ready)) add(c.unit as string, `${asStr(c.month)}: every due line is in; check the table, then lock and submit`, c.key);
    else add(c.unit as string, `${asStr(c.month)}: ${asStr(c.open)} of ${asStr(c.due)} due lines not filled yet`, c.key);
  }
  for (const b of parts.buceo ?? []) {
    add(b.unit as string, truthy(b.late)
      ? `Your review is late (it was due ${asStr(b.due)}): ${asStr(b.in)} of ${asStr(b.total)} KPIs in for ${asStr(b.month)}`
      : `Your review is due ${asStr(b.due)}: ${asStr(b.in)} of ${asStr(b.total)} KPIs in for ${asStr(b.month)}`, b.key);
  }
  const out: Array<[string, string[]]> = [...units.values()];
  for (const g of parts.bgceo ?? []) {
    const lines: string[] = [];
    const waiting = g.waiting as number;
    const notApproved = g.not_approved as number;
    if (waiting) lines.push(`${asStr(g.month)}: ${waiting} unit${waiting === 1 ? "" : "s"} approved and waiting for your sign-off: ${(g.units as string[]).join(", ")}`);
    if (notApproved) lines.push(`${asStr(g.month)}: ${notApproved} unit${notApproved === 1 ? "" : "s"} not yet approved by the BU CEO`);
    out.push([g.group as string, lines]);
  }
  return out.filter(([, ls]) => ls.length > 0);
}

/** _pn_section: one unit's section: a white box (bgcolor too, for Outlook), the unit's name on the left, the person's lines beside it. */
export function pnSection(platform: PendingPlatform, head: string, lines: string[]): string {
  const F = platform.emFont();
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" class="oh-row" '
    + 'style="margin:0 0 8px;background:#ffffff;border:1px solid #e3e6ee;border-radius:10px;border-collapse:separate"><tr>'
    + `<td valign="top" style="padding:12px 14px;width:34%;font:700 14px/1.45 ${F};color:#252A59">${platform.emEsc(head)}</td>`
    + `<td valign="top" class="oh-t" style="padding:12px 14px 12px 0;font:14px/1.55 ${F};color:#3a4060">${lines.map((x) => platform.emEsc(x)).join("<br>")}</td></tr></table>`;
}

/** pending_mail: [subject, html] of one person's merged email: the template's words around the list. */
export function pendingMail(platform: PendingPlatform, user: Row, parts: PendingParts, today: PyDate, words: Dict | null = null): [string, string] {
  const t = words !== null && truthy(words) ? words : platform.emailTplWords(PENDING_KIND);
  const vals: Dict = { ...platform.emailNames(user), date: dshort(today.isoformat()) };
  const fill = (k: string): string => platform.tplFill(truthy(t[k]) ? String(t[k]) : "", vals);
  const body = [platform.emGreet(fill("greeting")), platform.emP(platform.emEsc(fill("opening")))];
  for (const [head, lines] of pnLines(parts)) body.push(pnSection(platform, head, lines));
  if (fill("closing")) body.push(platform.emP(platform.emEsc(fill("closing"))));
  return [fill("subject"), platform.onehrEmail(fill("heading"), body.join(""), { button: [fill("button"), `${platform.appBaseUrl()}/csf`], sub: fill("sub"), cycle: "CSF Scorecard", footer: fill("footer") })];
}

/** pending_send: queue today's merged email for everyone something waits on, in waves; once a person a day. The caller commits. */
export function pendingSend(store: PendingStore, deps: PendingDeps, platform: PendingPlatform, today: PyDate): { people: number; queued: number } {
  const parts = deps.pendingParts(today);
  let n = 0;
  const off = platform.optoutIds("reminder");   // a person off reminders gets no pending email
  const todo = [...parts.keys()].sort((a, b) => a - b).filter((u) => pnLines(parts.get(u)!).length > 0 && !off.has(u));
  const users = new Map<number, Row>();
  for (let i = 0; i < todo.length; i += 500) {
    for (const r of store.usersByIds(todo.slice(i, i + 500))) users.set(r.id as number, r);
  }
  const words = todo.length > 0 ? platform.emailTplWords(PENDING_KIND) : null;
  withWave(platform, () => {
    for (const u of todo) {
      const pt = parts.get(u)!;
      const user = users.get(u);
      if (user === undefined) continue;
      const [subject, body] = pendingMail(platform, user, pt, today, words);
      const [sendAfter, batch] = waveArgs(platform);
      if (queueMail(store, PENDING_KIND, user, subject, body, `csf_pending:${today.isoformat()}`, null, sendAfter, batch) !== null) n += 1;
    }
  });
  return { people: parts.size, queued: n };
}

/** csf_pending_auto: the 08:30 job's turn, once a day, gated by the CSF switch and the super admin's switch. */
export function csfPendingAuto(store: PendingStore, deps: PendingDeps, platform: PendingPlatform, nowIn: PyDateTime | null = null): string {
  const now = nowIn ?? platform.nowMyt();
  if (!platform.csfOn()) return "CSF pending items email: the CSF switch is off.";
  if (!pendingOn(store)) return "CSF pending items email: switched off on CSF settings.";
  const [due, why] = platform.lpDueNow(platform.readySendTime(), now, PENDING_LAST_KEY, "the CSF pending items email");
  if (!due) return why;
  store.setSetting(PENDING_LAST_KEY, now.date().isoformat());
  store.commit();
  let t: { people: number; queued: number };
  try {
    t = pendingSend(store, deps, platform, now.date());
    store.commit();
  } catch (e) {
    store.rollback();
    throw e;
  }
  return `CSF pending items email: ${t.people} people with something pending, ${t.queued} queued (they go out where email is set up).`;
}

function pnCancel(store: PendingStore, platform: PendingPlatform, row: Row, why: string): void {
  store.cancelOutbox(row.id, why);
  platform.logNotification(row.cycle_id, row.user_id, row.to_email, "skipped", 0, why, row.kind);
}

/** pending_recheck: a claimed pending email, worked out again just before it goes: switch off, or nothing left waiting (or opted out since) cancels it (null back); else it is written
 * again from what waits now, stored when it reads differently. */
export function pendingRecheck(store: PendingStore, deps: PendingDeps, platform: PendingPlatform, row: Row): Row | null {
  if (!platform.csfOn() || !pendingOn(store)) {
    pnCancel(store, platform, row, "CSF pending items email switched off");
    return null;
  }
  if (platform.optoutDrop(row, "reminder", row.kind)) return null;   // opted out of reminders since it was queued; fails closed
  const detail = truthy(row.detail) ? String(row.detail) : "";
  const at = detail.indexOf(":");
  const day = isoD(at < 0 ? detail : detail.slice(at + 1)) ?? platform.todayMyt();
  const parts = deps.pendingParts(day, row.user_id).get(row.user_id as number);
  if (parts === undefined || pnLines(parts).length === 0) {
    pnCancel(store, platform, row, "done before the send");
    return null;
  }
  const user = store.userRow(row.user_id);
  if (user === null) {
    pnCancel(store, platform, row, "no such person");
    return null;
  }
  // A queued email is dropped when its person has left or is an admin by the time it is sent.
  if (truthy(user.left_at) || user.role === "admin") {
    pnCancel(store, platform, row, "no longer a recipient (left or now an admin)");
    return null;
  }
  const [subject, body] = pendingMail(platform, user, parts, day);
  let out: Row | null = row;
  if (subject !== row.subject || body !== row.body) {
    store.setOutboxText(row.id, subject, body);
    store.commit();   // never hold a write transaction across the send
    out = store.outboxRow(row.id);
  }
  return out;
}

/** pending_dates_moved: a CSF date changed: today's unsent pending emails are cancelled and, when today's run has already gone, queued again from the new dates. Never raises. */
export function pendingDatesMoved(store: PendingStore, deps: PendingDeps, platform: PendingPlatform): number {
  if (!platform.csfOn()) return 0;
  store.savepoint();
  try {
    const today = platform.todayMyt();
    const n = store.cancelQueuedPending(`csf_pending:${today.isoformat()}`);
    const last = store.settingValue(PENDING_LAST_KEY);
    if (pendingOn(store) && last !== null && last === today.isoformat()) pendingSend(store, deps, platform, today);
    store.releaseSavepoint();
    return n;
  } catch {
    store.rollbackToSavepoint();
    store.releaseSavepoint();
    try {
      platform.logException("csf pending dates moved");
    } catch {
      /* the log itself failed */
    }
    return 0;
  }
}

export { pyStrip };
