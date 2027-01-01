/**
 * Loads what the readiness list and the close blockers are worked out from. Every population read is one
 * query for the whole cycle. The button and the server refusal both come from `cycleCloseBlockersTx`.
 */
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { SessionContext, Tx } from '../../../db/client';
import { calibrationGroup, leaderSeat, onehrCalibration, onehrReview, performanceReview } from '../../../db/schema';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { trackedScope } from './department-review';
import { assessmentAdminCompaniesTx, assessmentAdminReadCycleTx } from './admin-report-service';
import { profitCurveFor } from './calibration-curve-model';
import {
  has,
  notChecked,
  partHref,
  step,
  type CloseBlocker,
  type CloseBlockers,
  type ReadyCheck,
} from './cycle-readiness-model';
import { isCycleSuper } from './cycle-start-model';
import { onehrEmployment } from './employment-projection';
import { adminPageHref } from './admin-sections';
import { isEarlyYearCycle, kpiApprovers, minimumRaters } from './model';
import { gradehSwitchedOn } from './gradeh-people-service';
import { cycleMembers } from './panel-membership';
import { assessmentParticipantsTx } from './participation-service';
import { profitAchievementsTx } from './profit-service';

/** Stores this branch does not have. With nothing passed, the check reads "not checked". */
export type ReadinessPorts = {
  /** Which of these companies have a scoring mechanism set. */
  scoringMechanisms?: (tx: Tx, cycleId: string, companyIds: string[]) => Promise<{ setCompanyIds: string[] }>;
  /** Grade H results: people still unreleased in units a BU CEO can sign off, and units left out because none is seated.
   * A count of null: this reader can't be told. */
  gradeH?: (tx: Tx, cycleId: string) => Promise<{ unreleased: number | null; unitsWithoutBuCeo: number }>;
};

type Card = { result?: { performance?: unknown; potential?: unknown; talent?: unknown } | null } | null;
type Released = { performance: string | null; potential: string | null; talent: string | null; feedback: string | null };

/** The leader seats held today. */
export const currentSeatsTx = (tx: Tx, today: string) =>
  tx.select({ type: leaderSeat.seatType, companyId: leaderSeat.companyId, groupId: leaderSeat.calibrationGroupId })
    .from(leaderSeat)
    .leftJoin(calibrationGroup, eq(calibrationGroup.id, leaderSeat.calibrationGroupId))
    .where(sql`${leaderSeat.validFrom}<=${today}::date and (${leaderSeat.validTo} is null or ${leaderSeat.validTo}>${today}::date) and ${calibrationGroup.retiredAt} is null`);

async function loadTx(tx: Tx, cycleId: string) {
  const { cycle, policy } = await assessmentAdminReadCycleTx(tx, cycleId);
  const companies = await assessmentAdminCompaniesTx(tx, cycleId);
  const participants = await assessmentParticipantsTx(tx, cycleId);
  const taking = participants.filter((p) => p.takingPart);
  const takingIds = new Set(taking.map((p) => p.employmentId));
  const allReviews = await tx
    .select({
      reviewId: onehrReview.reviewId,
      employmentId: onehrReview.employmentId,
      companyId: onehrReview.companyId,
      grade: onehrReview.grade,
      kpis: onehrReview.kpis,
      resultsSubmittedAt: onehrReview.resultsSubmittedAt,
      managerId: performanceReview.reviewerEmploymentId,
    })
    .from(onehrReview)
    .innerJoin(performanceReview, eq(performanceReview.id, onehrReview.reviewId))
    .where(eq(onehrReview.cycleId, cycleId));
  const reviews = allReviews.filter((r) => takingIds.has(r.employmentId));

  const members = await tx.execute<{ review_id: string; peer_employment_id: string; submitted: boolean }>(
    sql`select review_id, peer_employment_id, (submitted_at is not null) as submitted from ${cycleMembers(cycleId)} m where archived_at is null`,
  );
  const panels = new Map<string, { peer: string; submitted: boolean }[]>();
  for (const m of members) {
    const list = panels.get(m.review_id) ?? [];
    list.push({ peer: m.peer_employment_id, submitted: m.submitted });
    panels.set(m.review_id, list);
  }

  const rows = await tx.execute<{ review_id: string; card: Card } & Released>(sql`
    select r.review_id, app.onehr_result_card(r.review_id) as card,
      rel.performance_released_at::text as performance, rel.potential_released_at::text as potential,
      rel.talent_released_at::text as talent, rel.feedback_released_at::text as feedback
    from performance_onehr_review r
    left join performance_assessment_release rel on rel.review_id=r.review_id and rel.tenant_id=r.tenant_id
    where r.cycle_id=${cycleId}::uuid and r.tenant_id=app.current_tenant_id()`);
  const results = new Map([...rows].map((r) => [r.review_id, r]));

  const sessions = await tx
    .select()
    .from(onehrCalibration)
    .where(and(eq(onehrCalibration.cycleId, cycleId), ne(onehrCalibration.tier, 'final'), trackedScope(cycle.status === 'closed')));
  const today = todayInKualaLumpur();
  const seats = await currentSeatsTx(tx, today);

  return { cycle, policy, companies, participants, taking, reviews, panels, results, sessions, seats, today };
}
type Data = Awaited<ReturnType<typeof loadTx>>;

const locked = (s: Data['sessions'][number]) => !!(s.lockedAt || (s.performanceLockedAt && s.potentialLockedAt));
const submittedCount = (d: Data, reviewId: string) => (d.panels.get(reviewId) ?? []).filter((m) => m.submitted).length;
const isGradeH = (grade: string) => grade.trim().toUpperCase() === 'H';
const hasResult = (card: Card) => !!(card?.result && (card.result.performance || card.result.potential || card.result.talent));
/** A result that exists and has not reached the person, part by part. */
function unreleasedResult(card: Card, r: Released) {
  const x = card?.result;
  return !!x && ((!!x.performance && !r.performance) || (!!x.potential && !r.potential) || (!!x.talent && !r.talent));
}
const reportUnreleased = (d: Data) =>
  d.reviews.filter((r) => submittedCount(d, r.reviewId) >= minimumRaters(r.grade, d.policy) && !d.results.get(r.reviewId)?.feedback);

/** Where a unit is calibrated: its business group CEO's scope, else its own BU CEO's, else nowhere. */
export function calibrationPlace(seats: readonly { type: string; companyId: string | null }[], companyId: string, parent: string | null) {
  const seated = (type: string, id: string) => seats.some((s) => s.type === type && s.companyId === id);
  const bg = [parent, companyId].find((id): id is string => !!id && seated('bg_ceo', id));
  if (bg) return { tier: 'bg' as const, companyId: bg };
  return seated('bu_ceo', companyId) ? { tier: 'bu' as const, companyId } : null;
}

/** Every seat that should lock a scope, against the sessions that are locked. */
function talentUnits(d: Data) {
  const lockedFor = (tier: string, companyId: string) => {
    const own = d.sessions.filter((s) => s.tier === tier && s.companyId === companyId);
    return own.length > 0 && own.every(locked);
  };
  const unlocked = new Set<string>();
  const unseated = new Set<string>();
  for (const companyId of new Set(d.reviews.map((r) => r.companyId))) {
    const parent = d.companies.find((c) => c.id === companyId)?.parent ?? null;
    const place = calibrationPlace(d.seats, companyId, parent);
    if (!place) unseated.add(companyId);
    else if (!lockedFor(place.tier, place.companyId)) unlocked.add(`${place.tier}:${place.companyId}`);
  }
  for (const s of d.sessions) if (s.tier === 'group' && !locked(s)) unlocked.add(`group:${s.id}`);
  return { unlocked: unlocked.size, unseated: unseated.size };
}

async function blockersFromTx(tx: Tx, d: Data, ports: ReadinessPorts): Promise<CloseBlockers> {
  const modules = d.policy.modules;
  const cycleId = d.cycle.id;
  const yearEnd = d.policy.kind === 'year_end';
  const blocking: CloseBlocker[] = [];
  const info: CloseBlocker[] = [];
  const add = (to: CloseBlocker[], kind: string, label: string, count: number | null, unit: string, extra: Partial<CloseBlocker> = {}) => {
    if (count === 0) return;
    to.push({ kind, label, count, unit, href: null, linkLabel: '', people: [], ...extra });
  };
  const release = { href: adminPageHref(cycleId, 'cycle', 'release'), linkLabel: 'Release' };

  const reports = reportUnreleased(d).map((r) => r.employmentId);
  add(blocking, 'report', '360 reports not released', reports.length, 'people', { ...release, people: reports });
  const results = d.reviews
    .filter((r) => {
      const row = d.results.get(r.reviewId);
      return !!row && unreleasedResult(row.card, row);
    })
    .map((r) => r.employmentId);
  add(blocking, 'result', 'Results not released', results.length, 'people', { ...release, people: results });

  const units = modules.calibration === false ? null : talentUnits(d);
  if (yearEnd && units) {
    add(blocking, 'tbox', 'Talent Box not locked', units.unlocked, 'units', { href: partHref(cycleId, 'calibration.sessions'), linkLabel: 'Locks' });
  }

  // Only a cycle that runs Grade H Appraisal has these results to release.
  if (yearEnd && modules.gradeh && gradehSwitchedOn()) {
    const h = ports.gradeH ? await ports.gradeH(tx, cycleId) : null;
    add(blocking, 'gradeh', 'Grade H results not released', h ? h.unreleased : null, 'people', release);
    if (h) add(info, 'gradeh_nobu', 'Grade H units with no BU CEO seated', h.unitsWithoutBuCeo, 'units');
  }
  if (modules.tm && !isEarlyYearCycle(d.policy)) {
    const none = d.reviews.filter((r) => !isGradeH(r.grade) && submittedCount(d, r.reviewId) < minimumRaters(r.grade, d.policy)).map((r) => r.employmentId);
    add(info, 'noreport', 'No 360 report', none.length, 'people', { people: none });
  }
  if (units) add(info, 'unseated', 'No BU or BG CEO seated', units.unseated, 'units');
  return { blocking, info };
}

/** The ports this app wires in. The close button and the server refusal both read it. */
export const wiredPorts: ReadinessPorts = {
  // The release board's own rows, which answer the super admin only; anyone else reads "not checked".
  gradeH: async (tx, cycleId) => {
    const [row] = await tx.execute<{ super: boolean; unreleased: number; nobu: number }>(sql`
      select app.onehr_ye_super() as super, coalesce(sum(u.people) filter (where u.seated or u.offline = u.people), 0)::int as unreleased,
        count(u.company_id) filter (where not u.seated and u.offline < u.people)::int as nobu
      from (select 1) one left join app.onehr_gradeh_release_state(${cycleId}::uuid) u on u.released_at is null`);
    return { unreleased: row?.super ? row.unreleased : null, unitsWithoutBuCeo: row?.nobu ?? 0 };
  },
};

export async function cycleCloseBlockersTx(tx: Tx, cycleId: string, ports: ReadinessPorts = wiredPorts) {
  const d = await loadTx(tx, cycleId);
  return { name: d.cycle.name, ...(await blockersFromTx(tx, d, ports)) };
}

async function checksTx(tx: Tx, d: Data, ports: ReadinessPorts): Promise<ReadyCheck[]> {
  const { cycle, policy, companies, taking, reviews } = d;
  const modules = policy.modules;
  const id = cycle.id;
  const checks: ReadyCheck[] = [];
  const byEmployment = new Map(reviews.map((r) => [r.employmentId, r]));
  const ids = taking.map((p) => p.employmentId);
  const owing = (ok: (employmentId: string) => boolean) => ids.filter((e) => !ok(e));
  const counted = (missing: string[], total: number) => ({ done: total - missing.length, people: missing });

  // Foundation
  checks.push(
    has({ key: 'units', group: 'foundation', label: 'Business groups and units', why: 'Everything else is keyed on these. Config written before they exist has nothing to attach to.', href: null }, companies.length, ' units'),
    has({ key: 'cycle', group: 'foundation', label: 'An active cycle', why: 'The clock every module reads. Without one there is nothing for a module to report.', href: '/performance' }, cycle.status === 'open' || cycle.status === 'calibration' ? 1 : 0, '', cycle.name),
    has({ key: 'people', group: 'foundation', label: 'People loaded', why: 'The roster. Panels, KPI targets and pay all resolve against it.', href: partHref(id, 'participants') }, d.participants.length, ' people'),
  );
  const managerIds = [...new Set(reviews.flatMap((r) => (r.managerId ? [r.managerId] : [])))];
  const managers = managerIds.length
    ? await tx.select({ id: onehrEmployment.id, left: onehrEmployment.terminatedOn }).from(onehrEmployment).where(inArray(onehrEmployment.id, managerIds))
    : [];
  const activeManagers = new Set(managers.filter((m) => !m.left || m.left > d.today).map((m) => m.id));
  const noManager = owing((e) => {
    const m = byEmployment.get(e)?.managerId;
    return !!m && m !== e && activeManagers.has(m);
  });
  const lm = counted(noManager, ids.length);
  checks.push(step({ key: 'ready-no-lm', group: 'foundation', label: 'Everyone taking part has a line manager', why: 'The line manager moderates their KPI lines, reviews their competencies and rates them in the 360. Without one their KPI lines have no moderator, so nothing of theirs can lock.', href: partHref(id, 'participants') }, lm.done, ids.length, ' people taking part', { people: lm.people }));

  // 360 feedback
  if (modules.tm) {
    checks.push(has({ key: 'framework', group: 'feedback', label: 'Leadership framework', why: 'The principles and behaviours people are actually rated on.', href: partHref(id, 'framework') }, policy.framework.reduce((n, f) => n + f.statements.length, 0), ' principles'));
    const raterIds = ids.filter((e) => !isGradeH(byEmployment.get(e)?.grade ?? ''));
    const panelOf = (e: string) => d.panels.get(byEmployment.get(e)?.reviewId ?? '') ?? [];
    const noPanel = raterIds.filter((e) => !panelOf(e).length);
    checks.push(step({ key: 'ready-no-panel', group: 'feedback', label: 'Assessor panels built', why: 'Who rates whom. Nobody can be assessed without one.', href: partHref(id, 'panels') }, raterIds.length - noPanel.length, raterIds.length, ' people taking part', { people: noPanel }));
    const all = reviews.flatMap((r) => d.panels.get(r.reviewId) ?? []);
    checks.push(step({ key: 'f360-owing', group: 'feedback', label: 'Responses in', why: 'Submitted assessments. A report needs enough of these to be valid.', href: partHref(id, 'progress.assessors') }, all.filter((m) => m.submitted).length, all.length, ' assessments', { waits: true, people: [...new Set(all.filter((m) => !m.submitted).map((m) => m.peer))] }));
    const subjects = reviews.filter((r) => d.panels.get(r.reviewId)?.length);
    const held = subjects.filter((r) => !d.results.get(r.reviewId)?.feedback).map((r) => r.employmentId);
    checks.push(step({ key: 'ready-unreleased', group: 'feedback', label: 'Reports released', why: 'Until released, nobody sees their own result.', href: adminPageHref(id, 'cycle', 'release') }, subjects.length - held.length, subjects.length, ' people', { people: held }));
  }

  // Performance
  const awaiting = cycle.status === 'draft';
  const groupOf = (companyId: string) => companies.find((c) => c.id === companyId)?.parent ?? companyId;
  if (modules.pm || awaiting) {
    const groupIds = [...new Set(taking.map((p) => groupOf(p.companyId)))];
    const mechanism = { key: 'mechanism', group: 'performance' as const, label: 'Scoring mechanism per business group', why: 'Decides how a KPI is scored. A BG without one scores nobody.', href: partHref(id, 'policy') };
    if (ports.scoringMechanisms) {
      const set = new Set((await ports.scoringMechanisms(tx, id, groupIds)).setCompanyIds);
      checks.push(step(mechanism, groupIds.filter((g) => set.has(g)).length, groupIds.length, ' BGs'));
    } else checks.push(notChecked(mechanism));
    const bandUnits = [...new Set(reviews.filter((r) => (r.kpis as { scoring?: { mechanism?: string } }[]).some((k) => k.scoring?.mechanism === 'B')).map((r) => r.companyId))];
    if (bandUnits.length) {
      const needed = [...new Set(bandUnits.map(groupOf))];
      const short = new Set(bandUnits.filter((u) => !policy.bBands.some((b) => b.companyId === u || b.companyId === groupOf(u))).map(groupOf));
      checks.push(step({ key: 'cutoffs', group: 'performance', label: 'Rating cutoffs for achievement-% business groups', why: 'Turns an achievement % into a band, for this cycle (each cycle holds its own). Without them every band pill in that BG renders blank.', href: partHref(id, 'policy') }, needed.length - short.size, needed.length, ' BGs'));
    }
    type Line = { setting?: string; hrOwned?: boolean; moderatorEmploymentId?: string | null; approvalChain?: { employmentId: string; at: string | null }[] };
    const lines = (e: string) => (byEmployment.get(e)?.kpis ?? []) as Line[];
    const noKpi = owing((e) => lines(e).length > 0 && lines(e).every((k) => k.setting === 'approved'));
    checks.push(step({ key: 'ready-no-kpi', group: 'performance', label: 'KPI targets in', why: 'Imported, or composed by employees and approved. Nothing scores without them.', href: partHref(id, 'kpiImport') }, ids.length - noKpi.length, ids.length, ' people taking part', { people: noKpi }));
    const everyLine = ids.flatMap((e) => lines(e).map((k) => ({ e, ok: kpiApprovers({ moderatorEmploymentId: k.moderatorEmploymentId ?? null, approvalChain: k.approvalChain }).length > 0 })));
    checks.push(step({ key: 'ready-kpi-nomod', group: 'performance', label: 'Every KPI line has a moderator', why: "A KPI line with no moderator can never lock, so that person's overall rating never completes.", href: partHref(id, 'progress.pm') }, everyLine.filter((l) => l.ok).length, everyLine.length, ' KPI lines', { people: [...new Set(everyLine.filter((l) => !l.ok).map((l) => l.e))] }));
    if (!awaiting) {
      const own = ids.filter((e) => !(lines(e).length && lines(e).every((k) => k.hrOwned)));
      const notScored = own.filter((e) => !byEmployment.get(e)?.resultsSubmittedAt);
      checks.push(step({ key: 'ready-not-scored', group: 'performance', label: 'Results submitted', why: "The employee's own numbers. Moderation has nothing to act on until these are in.", href: partHref(id, 'progress.pm') }, own.length - notScored.length, own.length, ' people', { waits: true, people: notScored }));
    }
  }

  // Calibration and talent
  if (modules.calibration !== false) {
    const unitIds = [...new Set(taking.map((p) => p.companyId))];
    const figures = await profitAchievementsTx(tx, id);
    const entered = unitIds.filter((u) => profitCurveFor(u, companies.find((c) => c.id === u)?.parent ?? null, figures).entered);
    checks.push(step({ key: 'pat', group: 'calibration', label: 'PAT achievement per business unit', why: 'Picks the reference distribution curve. Missing, and the unit silently calibrates against the normal curve.', href: partHref(id, 'profit') }, entered.length, unitIds.length, ' units'));
    // A live CEO seat with no session yet is a scope still to lock.
    const missing = policy.kind !== 'year_end' ? 0 : d.seats.filter((s) => {
      const tier = s.type === 'bu_ceo' ? 'bu' : s.type === 'bg_ceo' ? 'bg' : null;
      return !!tier && unitIds.some((u) => u === s.companyId || (tier === 'bg' && groupOf(u) === s.companyId)) && !d.sessions.some((x) => x.tier === tier && x.companyId === s.companyId);
    }).length;
    const scopes = policy.kind === 'year_end' ? d.sessions : d.sessions.filter((s) => s.tier === 'hod');
    checks.push(step({ key: 'locks', group: 'calibration', label: 'Calibration locked', why: 'Every HOD department review, BU CEO calibration and Talent Box unit, locked by the leader who holds it, in their own login. Lock status shows which are still open.', href: partHref(id, 'calibration.sessions') }, scopes.filter(locked).length, scopes.length + missing, ' scopes', { waits: true }));
    const released = reviews.filter((r) => {
      const row = d.results.get(r.reviewId);
      return !!row && hasResult(row.card) && !!(row.performance || row.potential || row.talent);
    }).length;
    checks.push(has({ key: 'released', group: 'calibration', label: 'Results released', why: 'Until released, the final bands and the talent status are internal to the calibrators.', href: adminPageHref(id, 'cycle', 'release') }, released, ' people released'));
  }
  return checks;
}

export type CycleReadinessView = {
  checks: ReadyCheck[];
  blockers: CloseBlockers;
  /** Names behind the counts; empty for anyone but the super admin. */
  names: Record<string, string>;
};

export async function cycleReadinessTx(tx: Tx, ctx: SessionContext, cycleId: string, ports: ReadinessPorts = wiredPorts): Promise<CycleReadinessView> {
  const d = await loadTx(tx, cycleId);
  const checks = await checksTx(tx, d, ports);
  const blockers = await blockersFromTx(tx, d, ports);
  const items = [...checks, ...blockers.blocking, ...blockers.info];
  const names: Record<string, string> = {};
  if (!isCycleSuper(ctx)) {
    for (const item of items) item.people = [];
    return { checks, blockers, names };
  }
  const wanted = [...new Set(items.flatMap((i) => i.people))];
  if (wanted.length) {
    const rows = await tx.execute<{ employment_id: string; full_name: string; employee_code: string | null }>(sql`
      select employment_id, full_name, employee_code from app.onehr_person_labels(
        (select array_agg(value::uuid) from jsonb_array_elements_text(${JSON.stringify(wanted)}::jsonb)))`);
    for (const r of rows) names[r.employment_id] = r.employee_code ? `${r.full_name} (${r.employee_code})` : r.full_name;
  }
  return { checks, blockers, names };
}

export function getCycleReadiness(ctx: SessionContext, cycleId: string) {
  return withPerformanceTenant(ctx, (tx) => cycleReadinessTx(tx, ctx, cycleId));
}
