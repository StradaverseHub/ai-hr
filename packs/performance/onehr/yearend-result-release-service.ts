// Year-End slice 5b: the two-step RESULT RELEASE route (POST branch of `admin_talent_release` L123010, its board is slice 5c) and the one-step
// `admin_release` L119395 (the 360 report), plus `talent_period_cycle` L119545. OneHR app.py @ cc994df2. Store-interface style as 5a: every SQL statement is a
// store method (its contract in its comment); the order of statements, hooks, flashes, the key rule and every comparison are here. The release e-mail queue
// (`release_email_queue`) is a port (slice 5c); `final_result`, `talent_status_for`, `pm_final_overalls`, the Round 2 hold's rounds are the 5a / later seams.
import { pyInt } from './midyear-checkin-model';
import { isSuper } from './yearend-tbox-enforce-model';
import { resultPin, resultUnpinIfUnreleased, type PinHooks, type PinStore, type PinSubject } from './yearend-result-pin-service';

export interface RelCycle { id: number; name: string }
/** The one store contract for `users.job_grade` (the board's `BoardUser` shares it): OneHR's column has INTEGER affinity, so a numeric grade comes
 *  back as a number and only text that is no number literal (H, GM, but also '1_3') as a string, which is what OneHR's report threshold tests
 *  (`isinstance(job_grade, str)`). A store over a text column may return the text: both the POST and the board put it through `asStoredGrade` first,
 *  so a numeric grade never counts as a letter grade (which would release a 360 report on one rating). The whitespace is SQLite's, not JavaScript's. */
export const asStoredGrade = (g: number | string | null): number | string | null =>
  typeof g === 'string' && /^[ \t\n\v\f\r]*[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?[ \t\n\v\f\r]*$/i.test(g) ? Number(g) : g;
export interface RelUser extends PinSubject { job_grade: number | string | null; business_group: string; company: string | null; full_name?: string }
export interface EmailSummary { leaders: number; people: number; no_email: number; waves?: number }
export type RelTo = 'leaders' | 'employees' | 'both';
export interface ReleaseStore extends PinStore {
  /** `SELECT * FROM cycles WHERE id=?`. */
  cycleById(id: number): Promise<RelCycle | null>;
  /** `SELECT * FROM cycles WHERE name=?` (no ORDER BY: the first row, the lowest id). */
  cycleByName(name: string): Promise<RelCycle | null>;
  /** `active_pm_period`: `SELECT * FROM cycles WHERE is_active=1 ORDER BY id LIMIT 1`. */
  activePeriod(): Promise<RelCycle | null>;
  /** `SELECT ... FROM users WHERE id IN (...) AND role != 'admin'`, ORDER BY id (SQLite returns the rowid order; it sets the `done`, audit and e-mail order). */
  nonAdminUsers(ids: readonly number[]): Promise<RelUser[]>;
  /** `SELECT subject_id, COUNT(*) FROM assignments WHERE cycle_id=? AND status='submitted' AND archived=0 AND subject_id IN (...) GROUP BY subject_id`. */
  submittedCounts(cycleId: number, ids: readonly number[]): Promise<Map<number, number>>;
  /** `DELETE FROM report_releases WHERE cycle_id=? AND subject_id IN (...)`. */
  deleteReportReleases(cycleId: number, ids: readonly number[]): Promise<void>;
  /** `INSERT INTO report_releases ... ON CONFLICT(cycle_id, subject_id) DO UPDATE SET released_at=excluded.released_at, released_by=excluded.released_by`. */
  upsertReportRelease(cycleId: number, sid: number, by: number): Promise<void>;
  /** `SELECT subject_id FROM <talent_releases | result_releases (AND kind=?)> WHERE cycle_id=? AND subject_id IN (...)`. */
  employeeReleased(kind: string, cycleId: number, ids: readonly number[]): Promise<Set<number>>;
  /** `DELETE FROM <talent_releases | result_releases (AND kind=?)> WHERE cycle_id=? AND subject_id IN (...)`. */
  deleteEmployeeReleases(kind: string, cycleId: number, ids: readonly number[]): Promise<void>;
  /** `DELETE FROM leader_releases WHERE cycle_id=? AND kind=? AND subject_id IN (...)`. */
  deleteLeaderReleases(cycleId: number, kind: string, ids: readonly number[]): Promise<void>;
  /** `leader_released_ids`: {subject_id} of leader_releases (cycle, kind); an empty set for a falsy cycle id. */
  leaderReleasedIds(kind: string, cycleId: number): Promise<Set<number>>;
  /** `INSERT OR IGNORE INTO leader_releases(cycle_id, subject_id, kind, released_by)`. */
  insertLeaderRelease(cycleId: number, sid: number, kind: string, by: number): Promise<void>;
  /** `INSERT OR IGNORE INTO talent_releases(cycle_id, subject_id, released_by)` (kind talent) or `result_releases(cycle_id, subject_id, kind, released_by)`. */
  insertEmployeeRelease(kind: string, cycleId: number, sid: number, by: number): Promise<void>;
  /** `db.commit()`. Every read and write before it runs in ONE transaction and sees its own writes; the caller that owns the request
   *  transaction rolls it back when adminTalentRelease / adminRelease throws (an abort or a failed statement), as Flask's teardown does. */
  commit(): Promise<void>;
  /** `log_activity(db, user, action, detail, target_user_id=)` (commits). */
  logActivity(userId: number, action: string, detail: string, targetUserId: number | null): Promise<void>;
}
export interface ReleasePorts extends PinHooks {
  /** Read these people in one batch before `finalResult` is called for each of them. */
  primeFinalResults?(cycleId: number, ids: number[]): Promise<void>;
  /** Keep these people's department, grade, title and manager as they are at the release; only those with a frozen result, and only once. */
  keepFacts?(cycleId: number, ids: readonly number[], by: number): Promise<void>;
  flash(message: string, category: string): void;
  /** `pm_final_overalls(db, cycle, ids)`: the PM overalls map handed to final_result / _result_pin (a later slice). */
  pmFinalOveralls(cycleId: number, ids: readonly number[]): Promise<unknown>;
  /** `_tb_round_release_hold(db, period_id, subs)`. */
  roundHold(periodId: number, subs: readonly RelUser[]): Promise<string[]>;
  minValid(): number;
  /** `release_email_queue(db, me, period, cyc, done, to)`: null = "this server sends none" (slice 5c). */
  emailQueue(period: RelCycle, cyc: RelCycle, done: ReadonlyMap<string, readonly number[]>, to: RelTo): Promise<EmailSummary | null>;
  waveRules(): { size: number; gap: number };
  outboxPerMin: number;
  canAccess(bg: string | null, co: string | null): boolean;
  /** `viewed_cycle(db)`. */
  viewedCycle(): Promise<RelCycle | null>;
  /** `_safe_next()`. */
  safeNext(): string;
}
export class ReleaseAbort extends Error { constructor(readonly code: number) { super(`abort ${code}`); } }
export interface BackParams { period: number | null; bg: string | null; bu: string | null; dept: string | null; status: string | null }
export type ReleaseRedirect = { back: BackParams } | { next: string };
/** The request: `request.values` (query over form) and `request.form`; a value is a string or what the world seeded. */
export interface ReleaseRequest { values: Readonly<Record<string, unknown>>; form: Readonly<Record<string, unknown>>; formIds: readonly unknown[] }

const RESULT_KINDS: readonly (readonly [string, string])[] = [['report', '360 report'], ['pm', 'Performance'], ['pot', 'Potential'], ['talent', 'Talent status']];
const KIND_LABEL: Record<string, string> = Object.fromEntries(RESULT_KINDS);
const LEADER_RELEASE_KINDS = ['pm', 'pot', 'talent'];
const truthy = (v: unknown): boolean => v !== undefined && v !== null && v !== '' && v !== 0 && v !== false;
const str = (v: unknown): string => String(v ?? '');
const thousands = (n: number): string => n.toLocaleString('en-US');
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** `ids = sorted({int(x) for x in raw if str(x).strip()})`; a ValueError is the 400 (form values are strings). */
function parseIds(raw: readonly unknown[]): number[] {
  try { return [...new Set(raw.filter((x) => str(x).trim() !== '').map((x) => pyInt(x)))].sort((a, b) => a - b); } catch { throw new ReleaseAbort(400); }
}

/** `talent_period_cycle(db, cycle_id)`: the (period, cycle) pair, the cycle matched by NAME. */
export async function talentPeriodCycle<C extends RelCycle>(s: { cycleById(id: number): Promise<C | null>; cycleByName(name: string): Promise<C | null>; activePeriod(): Promise<C | null> }, cycleId: number | null): Promise<[C | null, C | null]> {
  const period = cycleId ? await s.cycleById(cycleId) : await s.activePeriod();
  if (!period) return [null, null];
  return [period, await s.cycleByName(period.name)];
}

/** `@super_required`, on both routes and before anything they read: no user goes to the login page, anyone but the super admin is a 403. */
export type ReleaseActor = { id: number; role: string; admin_bg: string | null };
/** `is_super`, failing closed: an actor handed over without `admin_bg` (a row that never selected it) is refused. `''` is a super admin, as in OneHR. */
export const isReleaseSuper = (me: ReleaseActor): boolean => me.admin_bg !== undefined && isSuper(me);
const superGate = (me: ReleaseActor | null): me is ReleaseActor => {
  if (!me) return false;
  if (!isReleaseSuper(me)) throw new ReleaseAbort(403);
  return true;
};
const LOGIN: ReleaseRedirect = { next: '/login' };

/** The POST of `admin_talent_release`: release / revoke the results of the chosen people. Returns where it redirects; flashes go through the port. */
export async function adminTalentRelease(s: ReleaseStore, p: ReleasePorts, me: ReleaseActor | null, req: ReleaseRequest): Promise<ReleaseRedirect> {
  if (!superGate(me)) return LOGIN;
  const meId = me.id;
  let pid: number | null;
  try { pid = pyInt(truthy(req.values.period) ? req.values.period : 0) || null; } catch { pid = null; }
  const [period, cyc] = await talentPeriodCycle(s, pid);
  const fbg = str(req.values.bg ?? '').trim(); const fbu = str(req.values.bu ?? '').trim();
  const fdept = str(req.values.dept ?? '').trim(); const fstatus = str(req.values.status ?? '').trim();
  const back = (): ReleaseRedirect => ({ back: { period: period ? period.id : null, bg: fbg || null, bu: fbu || null, dept: fdept || null, status: fstatus || null } });
  if (!(period && cyc)) { p.flash('No period with a matching 360 cycle to release for.', 'error'); return back(); }
  const action = 'action' in req.form ? str(req.form.action) : 'release';
  const what = 'result' in req.form ? str(req.form.result) : 'talent';
  const to = (truthy(req.form.to) ? str(req.form.to) : 'both') as RelTo;
  if (!['release', 'revoke'].includes(action) || !['report', 'pm', 'pot', 'talent', 'all', 'three'].includes(what) || !['leaders', 'employees', 'both'].includes(to)) throw new ReleaseAbort(400);
  const raw = [...req.formIds]; if (truthy(req.form.id)) raw.push(req.form.id);
  const ids = parseIds(raw);
  if (!ids.length) { p.flash('Select at least one person.', 'warn'); return back(); }
  const subs = await s.nonAdminUsers(ids);
  if (subs.length !== ids.length) throw new ReleaseAbort(404);
  let kinds = what === 'all' ? RESULT_KINDS.map(([k]) => k) : what === 'three' ? ['pm', 'pot', 'talent'] : [what];
  if (action === 'release' && what !== 'report') {
    const held = await p.roundHold(period.id, subs);
    if (held.length) {
      p.flash(`Nothing was released: Talent Box Round 2 isn't finished for ${held.join(', ')}. Finish it (lock Round 2), or take those people out of the selection.`, 'error');
      return back();
    }
  }
  if (to === 'leaders') kinds = kinds.filter((k) => LEADER_RELEASE_KINDS.includes(k));
  const done = new Map<string, number[]>(); const skipped = new Map<string, number>(); const first = new Map<string, number>(); const still = new Map<string, number>();
  const subIds = subs.map((r) => r.id);
  for (const kind of kinds) {
    const key = kind === 'pot' || kind === 'report' ? cyc.id : period.id;
    if (kind === 'report') {
      if (action === 'revoke') { await s.deleteReportReleases(key, ids); done.set(kind, [...subIds]); continue; }
      const nIn = await s.submittedCounts(key, ids);
      const ok = subs.filter((r) => (nIn.get(r.id) ?? 0) >= (typeof asStoredGrade(r.job_grade) === 'string' ? 1 : p.minValid())).map((r) => r.id);
      for (const sid of ok) await s.upsertReportRelease(key, sid, meId);
      done.set(kind, ok); skipped.set(kind, ids.length - ok.length);
      continue;
    }
    if (action === 'revoke') {
      let ok = [...subIds];
      if (to === 'employees' || to === 'both') await s.deleteEmployeeReleases(kind, key, ids);
      if (to === 'leaders' || to === 'both') {
        if (to === 'leaders') {   // release 2 rests on release 1: take it back from the person first
          const out = await s.employeeReleased(kind, key, ids);
          ok = ok.filter((i) => !out.has(i));
          if (out.size) still.set(kind, out.size);
        }
        if (ok.length) await s.deleteLeaderReleases(key, kind, ok);
      }
      await resultUnpinIfUnreleased(s, key, subIds, kind);   // a part with no release left is unfrozen
      done.set(kind, ok);
      continue;
    }
    // only ever release a result that resolves
    let ovMap: unknown;
    let ok: number[] = [];
    if (kind === 'talent') {
      await p.primeFinalResults?.(cyc.id, subIds);
      for (const r of subs) { const st = await p.talentStatus(r, cyc.id); if (st && Object.keys(st).length) ok.push(r.id); }
    } else {
      ovMap = kind === 'pm' ? await p.pmFinalOveralls(key, ids) : undefined;
      await p.primeFinalResults?.(key, subIds);
      for (const r of subs) { const fr = await p.finalResult(r, key, kind as 'pm' | 'pot', true, ovMap); if (fr && Object.keys(fr).length) ok.push(r.id); }
    }
    const nRes = ok.length;
    const byId = new Map(subs.map((r) => [r.id, r]));
    const pinOv = kind === 'pm' ? ovMap : undefined;
    if (to === 'leaders' || to === 'both') {
      for (const sid of ok) { await resultPin(s, p, key, byId.get(sid) as RelUser, kind, pinOv); await s.insertLeaderRelease(key, sid, kind, meId); }
    }
    if (to === 'employees') {   // release 2 only after release 1
      const lead = await s.leaderReleasedIds(kind, key);
      first.set(kind, ok.filter((i) => !lead.has(i)).length);
      ok = ok.filter((i) => lead.has(i));
    }
    if (to === 'employees' || to === 'both') {
      for (const sid of ok) { await resultPin(s, p, key, byId.get(sid) as RelUser, kind, pinOv); await s.insertEmployeeRelease(kind, key, sid, meId); }
    }
    if (ok.length) await p.keepFacts?.(key, ok, meId);   // after the freeze, in the same transaction
    done.set(kind, ok); skipped.set(kind, ids.length - nRes);
  }
  await s.commit();
  const verb = action === 'revoke' ? 'revoked' : 'released';
  const aud = { leaders: ' to leaders', employees: ' to the person', both: '' }[to];
  for (const [kind, sids] of done) {
    const code = to === 'leaders' && kind !== 'report' ? 'leader_release' : ({ talent: 'talent_release', report: 'release' } as Record<string, string>)[kind] ?? 'result_release';
    for (const sid of sids) await s.logActivity(meId, code, `${KIND_LABEL[kind]} ${verb}${kind === 'report' ? '' : aud} for ${period.name}`, sid);
  }
  const parts = [...done].filter(([, v]) => v.length).map(([k, v]) => `${KIND_LABEL[k]} for ${v.length}`);
  if (parts.length) p.flash(`${cap(verb)}${{ leaders: ' to leaders', employees: ' to employees', both: '' }[to]} ${parts.join('; ')}.`, 'ok');
  const words = (m: ReadonlyMap<string, number>): string[] => [...m].filter(([, n]) => n).map(([k, n]) => `${n} ${KIND_LABEL[k].toLowerCase()}`);
  const miss = words(skipped); if (miss.length) p.flash(`Skipped, no result yet: ${miss.join(', ')}.`, 'warn');
  const need = words(first); if (need.length) p.flash(`Not released to employees — release to leaders first: ${need.join(', ')}.`, 'warn');
  const held = words(still); if (held.length) p.flash(`Still with employees — revoke from them first: ${held.join(', ')}.`, 'warn');
  if (action === 'release') {   // the release sends its own emails; a revoke sends none
    const em = await p.emailQueue(period, cyc, done, to);
    if (em === null) p.flash('No email went: this server sends none.', 'warn');
    else if (em.leaders || em.people || em.no_email) {
      const bits = [em.leaders ? `${em.leaders} leader${em.leaders === 1 ? '' : 's'}` : '', em.people ? `${em.people} ${em.people === 1 ? 'person' : 'people'}` : ''].filter((x) => x);
      const wr = p.waveRules();
      const head = (em.waves ?? 0) > 1
        ? `Emailing ${bits.join(' and ')} in the background, in ${em.waves} waves of ${thousands(wr.size)} every ${wr.gap} minutes (the first now), about ${p.outboxPerMin} a minute.`
        : bits.length ? `Emailing ${bits.join(' and ')} in the background, about ${p.outboxPerMin} a minute.` : 'Nobody new to email.';
      p.flash(head + (em.no_email ? ` ${em.no_email} ${em.no_email === 1 ? 'has' : 'have'} no email on file, so they get none.` : ''), 'ok');
    }
  }
  return back();
}

/** `admin_release`: release (or revoke) the anonymised 360 report of one person or a selection, for the cycle being viewed. */
export async function adminRelease(s: ReleaseStore, p: ReleasePorts, me: ReleaseActor | null, req: ReleaseRequest): Promise<ReleaseRedirect> {
  if (!superGate(me)) return LOGIN;
  const meId = me.id;
  const action = 'action' in req.form ? str(req.form.action) : 'release';
  const raw = [...req.formIds]; if (truthy(req.form.id)) raw.push(req.form.id);
  const ids = parseIds(raw);
  const nxt: ReleaseRedirect = { next: p.safeNext() };
  if (!ids.length) { p.flash('Select at least one person to release.', 'warn'); return nxt; }
  const cyc = await p.viewedCycle();
  if (!cyc) { p.flash('No review cycle to release for.', 'error'); return nxt; }
  const subs = await s.nonAdminUsers(ids);
  if (subs.length !== ids.length) throw new ReleaseAbort(404);
  for (const r of subs) if (!p.canAccess(r.business_group, r.company)) throw new ReleaseAbort(403);   // out of this admin's scope: reject the whole batch
  let verb: string;
  if (action === 'revoke') { await s.deleteReportReleases(cyc.id, ids); verb = 'revoked'; }
  else { for (const sid of ids) await s.upsertReportRelease(cyc.id, sid, meId); verb = 'released'; }
  await s.commit();
  await s.logActivity(meId, 'release', `Report ${verb} for ${ids.length} subject(s) (${cyc.name})`, null);
  p.flash(`Report ${verb} for ${ids.length === 1 ? subs[0].full_name : `${ids.length} people`} (${cyc.name}).`, 'ok');
  return nxt;
}
