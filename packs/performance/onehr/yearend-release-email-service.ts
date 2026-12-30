// Year-End slice 5c-1: the RELEASE E-MAIL QUEUE. OneHR app.py @ cc994df2: `release_email_queue` L164411, `_release_leaders_of` L164270, `_bg_moved_ids` L164291,
// `_release_emailed` L164366, `release_email_who` L164499. Store-interface style as 5a / 5b: every SQL statement is a store method (its contract in its comment);
// the order of the statements, hooks, the counts and every comparison are here. The HTML bodies (`_release_lead_mail` / `_release_person_mail`), the template words,
// `_outbox_add` / `_outbox_kick` and the mailer are ports (PYTHON_ONLY here, listed in the slice report).
import { emailWaveAt } from './source-guards';
import type { EmailSummary, RelCycle, RelTo, ReleasePorts } from './yearend-result-release-service';

export const LEADER_RELEASE_KINDS: readonly string[] = ['pm', 'pot', 'talent'];
export const RELEASE_LEAD_KIND = 'release_leaders';
export const RELEASE_PERSON_KIND = 'release_person';

/** The `users` columns this module reads (a store row is the whole row). `left_at` is truthy when the person has left. */
export interface EmailUser {
  id: number; email: string | null; left_at: string | null; manager_id: number | null; hod_id: number | null;
  business_group: string | null; company: string | null; full_name: string | null; [k: string]: unknown;
}
export type Axis = 'pm' | 'pot';
export interface SeatHolder { business_group: string; company: string; id: number; left_at: string | null }
export interface WaveRules { on: boolean; size: number; gap: number }
export interface LeadMove { n: number }
export interface EmailStore {
  /** `buceo_holders`: `SELECT s.business_group, s.company, u.id, u.left_at FROM buceo_seats s JOIN users u ON u.id = s.user_id`, in the table's rowid order
   *  (a later row for the same (business_group, company) wins in the caller's map). */
  buceoSeatHolders(): Promise<SeatHolder[]>;
  /** `SELECT id FROM users WHERE left_at IS NULL AND role != 'admin' AND id IN (...)` (the caller never passes an empty list; chunks of 900 are the store's business). */
  activeNonAdminIds(ids: readonly number[]): Promise<Set<number>>;
  /** `_bg_moved_ids` per axis: subject ids with a move of the BG CEO's: `s.cycle_id=? AND s.tier='bgceo' AND a.pinned IS NULL AND COALESCE(a.adjusted_band,'')!=''
   *  AND a.adjusted_band != COALESCE(a.original_band,'') AND a.subject_id IN (...)` over `pm_calibration_adjustments` JOIN `pm_calibration_sessions` (axis pm, key = the
   *  period id) or `calibration_adjustments` JOIN `calibration_sessions` (axis pot, key = the cycle id). The caller never passes an empty list. */
  bgMoved(axis: Axis, key: number, ids: readonly number[]): Promise<number[]>;
  /** `SELECT * FROM users WHERE id IN (...)` (any order; the caller keys them by id). Ids with no row are simply absent. */
  usersByIds(ids: readonly number[]): Promise<EmailUser[]>;
  /** `_release_emailed`: `SELECT recipient_id, subject_id, kind FROM release_emails WHERE cycle_id=? AND step=?`. */
  releaseEmailed(periodId: number, step: 'leaders' | 'person'): Promise<{ recipient_id: number; subject_id: number; kind: string }[]>;
  /** `INSERT OR IGNORE INTO release_emails(cycle_id, step, recipient_id, subject_id, kind, outbox_id) VALUES (...)`; the row's queued_at is the database's now.
   *  An existing (cycle_id, step, recipient_id, subject_id, kind) keeps its row. Runs in the request transaction. */
  insertReleaseEmail(periodId: number, step: 'leaders' | 'person', recipient: number, subject: number, kind: string, outboxId: number): Promise<void>;
  /** `db.commit()` (the caller owning the request transaction rolls it back on a throw): everything inserted above becomes visible together (one commit at the end of the queue; an abort before it leaves no `release_emails` row). */
  commit(): Promise<void>;
}
export interface EmailPorts {
  /** `mailer.is_configured()`. */
  mailerConfigured(): boolean;
  /** `_utc_now()`: the wave clock's start (a fixed time in a test). */
  now(): Date;
  /** `"release-" + secrets.token_hex(6)`: the 12 hex characters. */
  newBatchToken(): string;
  waveRules(): WaveRules;
  /** The Email page's switch for this kind: off queues nothing and records nothing as emailed. */
  kindOn(kind: 'release_lead' | 'release_person'): Promise<boolean>;
  /** `email_tpl_words(kind)`: an opaque template-words value handed straight to the mail builder (PYTHON_ONLY here). */
  tplWords(kind: 'release_lead' | 'release_person'): unknown;
  /** `cycle_is_mid_year(db, period_id)`. */
  midYear(periodId: number): Promise<boolean>;
  /** `urole_allows(person, 'results', db)`. */
  uroleAllowsResults(person: EmailUser): Promise<boolean>;
  /** `display_company(business_group, company)`. */
  displayCompany(bg: string | null, company: string | null): string;
  /** `_release_lead_mail`: builds the subject and body (the HTML is PYTHON_ONLY); only its arguments are the contract. */
  leadMail(lead: EmailUser, n: number, moved: LeadMove | null, units: string[], period: RelCycle, midYear: boolean, both: boolean, tpl: unknown): { subject: string; body: string };
  /** `_release_person_mail`: `kinds` sorted. */
  personMail(person: EmailUser, kinds: string[], period: RelCycle, tpl: unknown): { subject: string; body: string };
  /** `_outbox_add(...)`: returns the new outbox row's id. It writes in the store's request transaction (the one `EmailStore.commit()` commits at the end of the queue)
   *  and never commits itself: a throw mid-queue leaves the outbox rows and the `release_emails` rows together uncommitted, and the caller that owns the
   *  request transaction rolls both back, so a retry re-sends cleanly. Committing each outbox row separately would queue mail with no dedupe row and a retry would duplicate it. */
  outboxAdd(kind: string, to: string, subject: string, body: string, userId: number, cycleId: number, detail: string, actorId: number, sendAfter: string | null, batch: string): Promise<number>;
  /** `_outbox_kick()`: nudges the sender after the commit. */
  outboxKick(): void;
}

const chunked = <T>(v: readonly T[], n = 900): T[][] => { const o: T[][] = []; for (let i = 0; i < v.length; i += n) o.push(v.slice(i, i + n)); return o; };
const numAsc = (a: number, b: number): number => a - b;
const strAsc = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const stripped = (s: string | null | undefined): string => (s ?? '').trim();

/** `_release_emailed(db, period, step, None)`: the set of "recipient|subject|kind" already queued. */
export async function releaseEmailed(store: EmailStore, periodId: number, step: 'leaders' | 'person'): Promise<Set<string>> {
  return new Set((await store.releaseEmailed(periodId, step)).map((r) => `${r.recipient_id}|${r.subject_id}|${r.kind}`));
}

/** `_release_leaders_of`: {subject_id: {leader_id: sorted roles}} (line manager, HOD, the unit's BU CEO), active, not an admin, never the person themselves. */
export async function releaseLeadersOf(store: EmailStore, subs: readonly EmailUser[]): Promise<Map<number, Map<number, string[]>>> {
  const seats = new Map<string, number>(); // a later holder row of one seat wins, then a seat whose holder has left is dropped
  const all = new Map<string, SeatHolder>();
  for (const r of await store.buceoSeatHolders()) all.set(`${r.business_group}\u0000${r.company}`, r);
  for (const [k, r] of all) if (!r.left_at) seats.set(k, r.id);
  const out = new Map<number, Map<number, Set<string>>>();
  for (const s of subs) {
    const lead = new Map<number, Set<string>>();
    const seat = s.business_group !== null && s.company !== null ? seats.get(`${s.business_group}\u0000${s.company}`) ?? null : null;
    for (const [role, lid] of [['lm', s.manager_id], ['hod', s.hod_id], ['buceo', seat]] as const) {
      if (lid && lid !== s.id) { const set = lead.get(lid) ?? new Set<string>(); set.add(role); lead.set(lid, set); }
    }
    out.set(s.id, lead);
  }
  const ids = [...new Set([...out.values()].flatMap((d) => [...d.keys()]))].sort(numAsc);
  const ok = new Set<number>();
  if (ids.length) for (const c of chunked(ids)) for (const i of await store.activeNonAdminIds(c)) ok.add(i);
  const res = new Map<number, Map<number, string[]>>();
  for (const [sid, d] of out) { const m = new Map<number, string[]>(); for (const [lid, roles] of d) if (ok.has(lid)) m.set(lid, [...roles].sort(strAsc)); res.set(sid, m); }
  return res;
}

/** `_bg_moved_ids`: {subject_id: sorted axes} the BG CEO moved (a move of theirs, not a pin, to another band); {} for no ids. */
export async function bgMovedIds(store: EmailStore, periodId: number, cycleId: number, ids: readonly number[]): Promise<Map<number, Axis[]>> {
  const out = new Map<number, Set<Axis>>();
  if (!ids.length) return new Map();
  for (const [axis, key] of [['pm', periodId], ['pot', cycleId]] as const) {
    for (const c of chunked(ids)) for (const sid of await store.bgMoved(axis, key, c)) { const s = out.get(sid) ?? new Set<Axis>(); s.add(axis); out.set(sid, s); }
  }
  return new Map([...out].map(([k, v]) => [k, [...v].sort(strAsc)]));
}

/** `release_email_who`: the leaders each shown person's release reaches and, for each, [name, has an e-mail]. */
export async function releaseEmailWho(store: EmailStore, rows: readonly { u: EmailUser }[]): Promise<{ reach: Map<number, Map<number, string[]>>; who: Map<number, [string | null, boolean]> }> {
  const reach = await releaseLeadersOf(store, rows.map((r) => r.u));
  const ids = [...new Set([...reach.values()].flatMap((d) => [...d.keys()]))].sort(numAsc);
  const who = new Map<number, [string | null, boolean]>();
  if (ids.length) for (const c of chunked(ids)) for (const r of await store.usersByIds(c)) who.set(r.id, [r.full_name, !!stripped(r.email)]);
  return { reach, who: new Map([...who].sort((a, b) => a[0] - b[0])) };
}

/** `release_email_queue(db, me, period, cyc, done, to)`: null when this server sends no e-mail, else the counts. `me` is the acting admin's id. */
export async function releaseEmailQueue(store: EmailStore, ports: EmailPorts, me: number, period: RelCycle, cyc: RelCycle, done: ReadonlyMap<string, readonly number[]>, to: RelTo): Promise<EmailSummary | null> {
  if (!ports.mailerConfigured()) return null;
  const out = { leaders: 0, people: 0, no_email: 0, waves: 0 };
  const rules = ports.waveRules(); const start = ports.now(); const batch = `release-${ports.newBatchToken()}`;
  const leadTpl = ports.tplWords('release_lead'); const personTpl = ports.tplWords('release_person');
  const leadOn = await ports.kindOn('release_lead'); const personOn = await ports.kindOn('release_person');
  const pid = period.id;
  const allIds = [...new Set([...done.values()].flatMap((v) => [...v]))].sort(numAsc);
  if (!allIds.length) return out;
  const subs = new Map<number, EmailUser>();
  for (const c of chunked(allIds)) for (const r of await store.usersByIds(c)) subs.set(r.id, r);
  const midYear = await ports.midYear(pid);
  if (leadOn && (to === 'leaders' || to === 'both')) {
    const leadDone = [...done].filter(([k, v]) => LEADER_RELEASE_KINDS.includes(k) && v.length);
    const leadIds = [...new Set(leadDone.flatMap(([, v]) => [...v]))].sort(numAsc);
    const reach = await releaseLeadersOf(store, leadIds.filter((i) => subs.has(i)).map((i) => subs.get(i) as EmailUser));
    const seen = await releaseEmailed(store, pid, 'leaders');
    const moved = midYear ? new Map<number, Axis[]>() : await bgMovedIds(store, pid, cyc.id, leadIds);
    const per = new Map<number, { subs: Set<number>; rows: [number, string][]; bu: Set<number> }>();
    for (const [kind, sids] of leadDone) {
      for (const sid of sids) {
        for (const [lid, roles] of reach.get(sid) ?? []) {
          if (seen.has(`${lid}|${sid}|${kind}`)) continue;
          let d = per.get(lid); if (!d) { d = { subs: new Set(), rows: [], bu: new Set() }; per.set(lid, d); }
          d.subs.add(sid); d.rows.push([sid, kind]);
          if (roles.includes('buceo')) d.bu.add(sid);
        }
      }
    }
    const leaders = new Map<number, EmailUser>();
    for (const c of chunked([...per.keys()])) for (const r of await store.usersByIds(c)) leaders.set(r.id, r);
    for (const [lid, d] of per) {
      const lead = leaders.get(lid);
      if (!lead || !stripped(lead.email)) { out.no_email += 1; continue; }
      let mv: LeadMove | null = null;
      const buMoved = [...d.bu].filter((s) => (moved.get(s) ?? []).length);
      if (d.bu.size && !midYear && buMoved.length) mv = { n: buMoved.length };
      const units = [...new Set([...d.bu].filter((s) => subs.get(s)?.company).map((s) => ports.displayCompany((subs.get(s) as EmailUser).business_group, (subs.get(s) as EmailUser).company)))].sort(strAsc);
      const m = ports.leadMail(lead, d.subs.size, mv, units, period, midYear, to === 'both', leadTpl);
      const oid = await ports.outboxAdd(RELEASE_LEAD_KIND, stripped(lead.email), m.subject, m.body, lid, pid, `${d.subs.size} people`, me, emailWaveAt(out.leaders, rules, start), batch);
      for (const [sid, kind] of d.rows) await store.insertReleaseEmail(pid, 'leaders', lid, sid, kind, oid);
      out.leaders += 1;
    }
  }
  if (personOn && (to === 'employees' || to === 'both')) {
    const seen = await releaseEmailed(store, pid, 'person');
    const mine = new Map<number, Set<string>>();
    for (const [kind, sids] of done) for (const sid of sids) if (!seen.has(`${sid}|${sid}|${kind}`)) { const s = mine.get(sid) ?? new Set<string>(); s.add(kind); mine.set(sid, s); }
    for (const [sid, kinds] of mine) {
      const p = subs.get(sid);
      if (!p || p.left_at) continue;
      if (!(await ports.uroleAllowsResults(p))) continue;
      if (!stripped(p.email)) { out.no_email += 1; continue; }
      const ks = [...kinds].sort(strAsc);
      const m = ports.personMail(p, ks, period, personTpl);
      const oid = await ports.outboxAdd(RELEASE_PERSON_KIND, stripped(p.email), m.subject, m.body, sid, pid, ks.join(','), me, emailWaveAt(out.leaders + out.people, rules, start), batch);
      for (const kind of kinds) await store.insertReleaseEmail(pid, 'person', sid, sid, kind, oid);
      out.people += 1;
    }
  }
  await store.commit();
  const n = out.leaders + out.people;
  out.waves = rules.on ? (n ? Math.ceil(n / rules.size) : 0) : n ? 1 : 0;
  if (out.leaders || out.people) ports.outboxKick();
  return out;
}

/** The `ReleasePorts.emailQueue` seam of slice 5b, closed over the acting admin: what `_rel_post` calls once a release has committed. */
export function makeEmailQueuePort(store: EmailStore, ports: EmailPorts, me: number): ReleasePorts['emailQueue'] {
  return (period, cyc, done, to) => releaseEmailQueue(store, ports, me, period, cyc, done, to);
}
