// The Lock status file: every calibration scope of a cycle in four sheets, locks and inputs only, never a band
// (live: _calib_progress_sheets). A scope is listed when the reader holds calibration.read over someone in it, and only
// those people are counted. The Calibrator sheet holds a unit's calibration groups, each under its own calibrator.
// A HOD row counts the line manager's KPI moderation and competency review once that part has opened. A HOD's review
// also counts as in where a higher tier's lock has closed it.
import { and, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '@/db/client';
import { company, employment, leaderSeat, onehrBuGroup, onehrCalibration, onehrCalibrationEntry, onehrCycle, onehrReview, reviewCycle } from '@/db/schema';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { loadAccess } from './access-store';
import { businessGroupOf } from './business-group';
import { calibrationWindowState } from './calibration-list-model';
import { chairLeavesUnmoderated } from './chair-model';
import { chairState } from './chair-state';
import { partWindow } from './cycle-window-model';
import { trackedScope } from './department-review';
import { kpiSchema, policySchema, ratedPerformance, type Tier } from './model';

export type Sheet = { name: string; head: string[]; rows: string[][] };

const HEADS = {
  hod: ['Business group', 'Unit', 'Department(s)', 'HOD', 'Employee ID', 'People', 'Inputs in', 'Inputs not in', 'KPI moderated (n of m)', 'Competency reviewed (n of m)', 'Performance', 'Potential', 'Closes'],
  calibrator: ['Business group', 'Unit(s)', 'Calibration group', 'Calibrator', 'Employee ID', 'People', 'Inputs in', 'Inputs not in', 'Performance', 'Potential', 'Closes'],
  bu: ['Business group', 'Unit (or units together)', 'BU CEO', 'Employee ID', 'People', 'HODs locked (n of m)', 'Inputs in', 'Inputs not in', 'Performance', 'Potential', 'Closes'],
  bg: ['Business group', 'Unit', 'BG CEO', 'Employee ID', 'People', 'BU CEO locked', 'Talent Box', 'Closes'],
};

const day = (at: Date) => todayInKualaLumpur(at);

export async function lockStatusSheets(tx: Tx, ctx: SessionContext, cycleId: string): Promise<Sheet[]> {
  const access = await loadAccess(tx, ctx);
  const [cycle] = await tx.select({ status: reviewCycle.status, policy: onehrCycle.policy }).from(onehrCycle)
    .innerJoin(reviewCycle, eq(reviewCycle.id, onehrCycle.cycleId)).where(eq(onehrCycle.cycleId, cycleId));
  const policy = policySchema.parse(cycle!.policy), pm = ratedPerformance(policy), pot = !!policy.modules.tm;
  const found = await tx.select({ session: onehrCalibration, entry: onehrCalibrationEntry }).from(onehrCalibration)
    .innerJoin(onehrCalibrationEntry, eq(onehrCalibrationEntry.sessionId, onehrCalibration.id))
    .where(and(eq(onehrCalibration.cycleId, cycleId), inArray(onehrCalibration.tier, ['hod', 'bu', 'bg']), trackedScope(cycle!.status === 'closed')));
  type Session = typeof found[number]['session'];
  type Entry = typeof found[number]['entry'];
  const locked = (s: Session, e?: Entry) => ({
    performance: e?.performanceLockedAt ?? e?.lockedAt ?? s.performanceLockedAt ?? s.lockedAt,
    potential: e?.potentialLockedAt ?? e?.lockedAt ?? s.potentialLockedAt ?? s.lockedAt,
  });
  // Locks by person from the whole read: a scope outside the reader's still counts.
  const axes = ([['performance', pm], ['potential', pot]] as const).filter(([, on]) => on).map(([axis]) => axis);
  const buLocked = new Map<string, Set<'performance' | 'potential'>>(), bgLocked = new Set<string>(), bu = new Map<string, boolean>();
  for (const { session: s, entry: e } of found) {
    const at = locked(s, e);
    if (s.tier === 'bu') {
      bu.set(e.reviewId, axes.every((axis) => !!at[axis]));
      buLocked.set(e.reviewId, new Set(axes.filter((axis) => !!at[axis])));
    }
    if (s.tier === 'bg' && axes.some((axis) => !!at[axis])) bgLocked.add(e.reviewId);
  }
  // A HOD's review is in when each axis is locked by them or closed by a higher lock over any of their people.
  const hodOf = new Map<string, string>(), own = new Map<string, Set<string>>(), closed = new Map<string, Set<string>>();
  for (const { session: s, entry: e } of found) {
    if (s.tier !== 'hod' || !s.anchorEmploymentId) continue;
    const id = s.anchorEmploymentId, at = locked(s, e);
    hodOf.set(e.reviewId, id);
    const mine = own.get(id) ?? new Set<string>(), above = closed.get(id) ?? new Set<string>();
    for (const axis of axes) {
      if (at[axis]) mine.add(axis);
      if (bgLocked.has(e.reviewId) || buLocked.get(e.reviewId)?.has(axis)) above.add(axis);
    }
    own.set(id, mine); closed.set(id, above);
  }
  const hodIn = (id: string) => axes.every((axis) => own.get(id)!.has(axis) || closed.get(id)!.has(axis));

  const scopes = new Map<string, { session: Session; entries: Entry[] }>();
  for (const { session, entry } of found) {
    if (!access.isSuper && !access.adminFor(entry.employmentId, 'calibration.read')) continue;
    const scope = scopes.get(session.id) ?? { session, entries: [] };
    scope.entries.push(entry); scopes.set(session.id, scope);
  }

  const today = todayInKualaLumpur();
  const companies = new Map((await tx.select({ id: company.id, parentId: company.parentCompanyId, name: company.legalName }).from(company)).map((c) => [c.id, c]));
  const people = [...scopes.values()].flatMap((s) => s.entries.map((e) => e.employmentId));
  const placed = new Map(people.length ? (await tx.select({ id: employment.id, companyId: employment.companyId, department: sql<string>`coalesce((select d.name from app.onehr_assignment a join department d on d.id=a.department_id and d.tenant_id=a.tenant_id where a.employment_id=employment.id and a.tenant_id=employment.tenant_id and a.superseded_at is null and a.valid_from<=${today}::date and (a.valid_to is null or a.valid_to>${today}::date) order by a.valid_from desc,a.id limit 1),'')` }).from(employment).where(inArray(employment.id, people))).map((p) => [p.id, p]) : []);
  const groupIds = [...new Set([...scopes.values()].flatMap((s) => s.session.buGroupId ?? []))];
  const unitGroups = new Map(groupIds.length ? (await tx.select({ id: onehrBuGroup.id, name: onehrBuGroup.name, calibrator: onehrBuGroup.calibratorEmploymentId })
    .from(onehrBuGroup).where(inArray(onehrBuGroup.id, groupIds))).map((g) => [g.id, g]) : []);
  const seats = await tx.select({ type: leaderSeat.seatType, companyId: leaderSeat.companyId, holder: leaderSeat.holderEmploymentId }).from(leaderSeat)
    .where(and(isNull(leaderSeat.endedAt), or(isNull(leaderSeat.validTo), gte(leaderSeat.validTo, today))));

  // The line manager's two parts, for the people on the HOD rows.
  const now = new Date();
  const opened = (cell: 'pm_approve' | 'tc_approve', on: boolean) => on && partWindow(policy, cell, now).state !== 'not_open';
  const kpiOpen = opened('pm_approve', !!policy.modules.pm), compOpen = opened('tc_approve', !!policy.modules.tm);
  const hodReviews = [...scopes.values()].flatMap((s) => s.session.tier === 'hod' ? s.entries.map((e) => e.reviewId) : []);
  const reviews = new Map(hodReviews.length ? (await tx.select({
    id: onehrReview.reviewId, kpis: onehrReview.kpis, submitted: onehrReview.resultsSubmittedAt, moderated: onehrReview.managerPerformance,
    competencies: onehrReview.competencies, competency: onehrReview.competencyStatus,
  }).from(onehrReview).where(inArray(onehrReview.reviewId, hodReviews))).map((r) => [r.id, r]) : []);
  const seat = await chairState(tx);
  // Each part answers done, waiting (still to come from the line manager or the person) or not counted.
  type Part = 'done' | 'waiting' | 'none';
  const kpiPart = (e: Entry): Part => {
    const r = reviews.get(e.reviewId);
    if (!r) return 'none';
    const lines = kpiSchema.array().parse(r.kpis), takes = lines.some((k) => !k.hrOwned);
    if (!r.submitted) return takes ? 'waiting' : 'none';
    if (chairLeavesUnmoderated(seat, e.employmentId, access.link.managerOf(e.employmentId)?.employmentId ?? null)) return 'none';
    return r.moderated ? 'done' : 'waiting';
  };
  const compPart = (e: Entry): Part => {
    const r = reviews.get(e.reviewId);
    if (!r || !(r.competencies as unknown[]).length) return 'none';
    if (r.competency === 'pending') return 'waiting';
    const unreviewed = !seat.competency && !!seat.chair && e.employmentId !== seat.chair
      && access.link.managerOf(e.employmentId)?.employmentId === seat.chair;
    return unreviewed ? 'none' : r.competency === 'reviewed' ? 'done' : 'waiting';
  };

  const rows: Record<'hod' | 'calibrator' | 'bu' | 'bg', string[][]> = { hod: [], calibrator: [], bu: [], bg: [] };
  for (const { session: s, entries } of scopes.values()) {
    const tier = s.tier as 'hod' | 'bu' | 'bg';
    const unitId = s.companyId ?? placed.get(entries[0]!.employmentId)?.companyId ?? '';
    const unit = companies.get(unitId)?.name ?? '';
    const group = unitId ? companies.get(businessGroupOf(companies, unitId))?.name ?? '' : '';
    const unitGroup = s.buGroupId ? unitGroups.get(s.buGroupId) : undefined;
    const holders = s.buGroupId ? (unitGroup ? [unitGroup.calibrator] : [])
      : tier === 'hod' ? (s.anchorEmploymentId ? [s.anchorEmploymentId] : [])
      : seats.filter((x) => x.type === `${tier}_ceo` && x.companyId === s.companyId).map((x) => x.holder);
    const who = holders.map((id) => access.link.person(id));
    const names = who.map((p) => p?.name ?? '').filter(Boolean).join(', ');
    const codes = who.map((p) => p?.employeeNo ?? '').filter(Boolean).join(', ');
    const window = calibrationWindowState(policy, s.tier as Tier, cycle!.status === 'closed');
    const byBg = tier === 'bu' && entries.some((e) => bgLocked.has(e.reviewId));
    const axis = (on: boolean, at: Date | null) => !on ? '' : at ? `Locked ${day(at)}` : byBg ? "Closed by the BG CEO's lock" : 'Open';
    const at = locked(s), n = entries.length, closes = window.closesOn ?? '';
    if (tier === 'hod') {
      const departments = [...new Set(entries.map((e) => placed.get(e.employmentId)?.department).filter((d): d is string => !!d))].sort().join(', ');
      const kpi = kpiOpen ? entries.map(kpiPart) : null, comp = compOpen ? entries.map(compPart) : null;
      const count = (parts: Part[] | null) => parts
        ? `${parts.filter((x) => x === 'done').length} of ${parts.filter((x) => x !== 'none').length}` : '';
      const inputs = kpi || comp ? entries.filter((_, i) => kpi?.[i] !== 'waiting' && comp?.[i] !== 'waiting').length : null;
      rows.hod.push([group, unit, departments || 'Their people', names, codes, String(n),
        inputs === null ? '' : String(inputs), inputs === null ? '' : String(n - inputs), count(kpi), count(comp),
        axis(pm, at.performance), axis(pot, at.potential), closes]);
    } else if (tier === 'bu') {
      const hods = [...new Set(entries.flatMap((e) => hodOf.get(e.reviewId) ?? []))];
      const inputs = entries.filter((e) => { const id = hodOf.get(e.reviewId); return !id || hodIn(id); }).length;
      if (s.buGroupId) rows.calibrator.push([group, unit, unitGroup?.name ?? s.name, names, codes, String(n),
        String(inputs), String(n - inputs), axis(pm, at.performance), axis(pot, at.potential), closes]);
      else rows.bu.push([group, unit, names, codes, String(n), `${hods.filter(hodIn).length} of ${hods.length}`,
        String(inputs), String(n - inputs), axis(pm, at.performance), axis(pot, at.potential), closes]);
    } else {
      const under = entries.flatMap((e) => bu.has(e.reviewId) ? [bu.get(e.reviewId)!] : []);
      const box = [at.performance, at.potential].filter((_, i) => [pm, pot][i]);
      rows.bg.push([group, unit, names, codes, String(n), under.length ? (under.every(Boolean) ? 'Yes' : 'No') : '',
        box.length && box.every(Boolean) ? `Locked ${day(box[0]!)}` : 'Can lock any time', closes]);
    }
  }
  const sorted = (list: string[][]) => list.sort((a, b) => a.slice(0, 3).join('\u0000').localeCompare(b.slice(0, 3).join('\u0000')));
  return [
    { name: 'HOD', head: HEADS.hod, rows: sorted(rows.hod) },
    { name: 'Calibrator', head: HEADS.calibrator, rows: sorted(rows.calibrator) },
    { name: 'BU CEO', head: HEADS.bu, rows: sorted(rows.bu) },
    { name: 'BG CEO', head: HEADS.bg, rows: sorted(rows.bg) },
  ];
}
