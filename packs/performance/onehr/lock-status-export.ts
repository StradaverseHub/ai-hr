// The Lock status file: every calibration scope of a cycle in four sheets, locks and inputs only, never a band
// (live: _calib_progress_sheets). A scope is listed when the reader holds calibration.read over someone in it, and only
// those people are counted. The Calibrator sheet has its headings only: unit calibration groups are not in this build.
// HOD rows leave "Inputs in" and the two line-manager counts blank.
import { and, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '@/db/client';
import { company, employment, leaderSeat, onehrCalibration, onehrCalibrationEntry, onehrCycle, reviewCycle } from '@/db/schema';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { loadAccess } from './access-store';
import { businessGroupOf } from './business-group';
import { calibrationWindowState } from './calibration-list-model';
import { policySchema, ratedPerformance, type Tier } from './model';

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
    .where(and(eq(onehrCalibration.cycleId, cycleId), inArray(onehrCalibration.tier, ['hod', 'bu', 'bg'])));
  type Session = typeof found[number]['session'];
  type Entry = typeof found[number]['entry'];
  const locked = (s: Session, e?: Entry) => ({
    performance: e?.performanceLockedAt ?? e?.lockedAt ?? s.performanceLockedAt ?? s.lockedAt,
    potential: e?.potentialLockedAt ?? e?.lockedAt ?? s.potentialLockedAt ?? s.lockedAt,
  });
  const both = (s: Session, e: Entry) => { const at = locked(s, e); return (!pm || !!at.performance) && (!pot || !!at.potential); };

  // Whether each person's earlier tiers are locked, from the whole read: a scope outside the reader's still counts.
  const hod = new Map<string, { done: boolean; session: string }>(), bu = new Map<string, boolean>();
  for (const { session: s, entry: e } of found) {
    if (s.tier === 'hod') hod.set(e.reviewId, { done: both(s, e), session: s.id });
    if (s.tier === 'bu') bu.set(e.reviewId, both(s, e));
  }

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
  const seats = await tx.select({ type: leaderSeat.seatType, companyId: leaderSeat.companyId, holder: leaderSeat.holderEmploymentId }).from(leaderSeat)
    .where(and(isNull(leaderSeat.endedAt), or(isNull(leaderSeat.validTo), gte(leaderSeat.validTo, today))));

  const rows: Record<'hod' | 'bu' | 'bg', string[][]> = { hod: [], bu: [], bg: [] };
  for (const { session: s, entries } of scopes.values()) {
    const tier = s.tier as 'hod' | 'bu' | 'bg';
    const unitId = s.companyId ?? placed.get(entries[0]!.employmentId)?.companyId ?? '';
    const unit = companies.get(unitId)?.name ?? '';
    const group = unitId ? companies.get(businessGroupOf(companies, unitId))?.name ?? '' : '';
    const holders = tier === 'hod' ? (s.anchorEmploymentId ? [s.anchorEmploymentId] : [])
      : seats.filter((x) => x.type === `${tier}_ceo` && x.companyId === s.companyId).map((x) => x.holder);
    const who = holders.map((id) => access.link.person(id));
    const names = who.map((p) => p?.name ?? '').filter(Boolean).join(', ');
    const codes = who.map((p) => p?.employeeNo ?? '').filter(Boolean).join(', ');
    const window = calibrationWindowState(policy, s.tier as Tier, cycle!.status === 'closed');
    const axis = (on: boolean, at: Date | null) => !on ? '' : at ? `Locked ${day(at)}` : window.window === 'closed' ? 'Closed' : window.window === 'upcoming' ? 'Not open yet' : 'Open';
    const own = locked(s), n = entries.length, closes = window.closesOn ?? '';
    if (tier === 'hod') {
      const departments = [...new Set(entries.map((e) => placed.get(e.employmentId)?.department).filter((d): d is string => !!d))].sort().join(', ');
      rows.hod.push([group, unit, departments || 'Their people', names, codes, String(n), '', '', '', '', axis(pm, own.performance), axis(pot, own.potential), closes]);
    } else if (tier === 'bu') {
      const above = new Map<string, boolean>();
      for (const e of entries) { const below = hod.get(e.reviewId); if (below) above.set(below.session, (above.get(below.session) ?? true) && below.done); }
      const inputs = entries.filter((e) => hod.get(e.reviewId)?.done ?? true).length;
      rows.bu.push([group, unit, names, codes, String(n), above.size ? `${[...above.values()].filter(Boolean).length} of ${above.size}` : '',
        String(inputs), String(n - inputs), axis(pm, own.performance), axis(pot, own.potential), closes]);
    } else {
      const under = entries.flatMap((e) => bu.has(e.reviewId) ? [bu.get(e.reviewId)!] : []);
      const box = [own.performance, own.potential].filter((_, i) => [pm, pot][i]);
      rows.bg.push([group, unit, names, codes, String(n), under.length ? (under.every(Boolean) ? 'Yes' : 'No') : '',
        box.length && box.every(Boolean) ? `Locked ${day(box[0]!)}` : 'Can lock any time', closes]);
    }
  }
  const sorted = (list: string[][]) => list.sort((a, b) => a.slice(0, 3).join('\u0000').localeCompare(b.slice(0, 3).join('\u0000')));
  return [
    { name: 'HOD', head: HEADS.hod, rows: sorted(rows.hod) },
    { name: 'Calibrator', head: HEADS.calibrator, rows: [] },
    { name: 'BU CEO', head: HEADS.bu, rows: sorted(rows.bu) },
    { name: 'BG CEO', head: HEADS.bg, rows: sorted(rows.bg) },
  ];
}
