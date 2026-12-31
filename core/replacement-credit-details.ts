/**
 * cc6006e7 stage 1 (plan point 7) · ONE REPLACEMENT CREDIT, EXPLAINED: the counted hours, the rule used, where the credit
 * came from and what the approver wrote, for the details panel on HR > Replacement Credit.
 *
 * EVERY FIGURE IS READ, none is worked out again. The hours and days are the ones frozen on the credit (`toil_accrual`), the
 * rule is what the `toil.accrued` event recorded when it was granted, and the remarks are the request's own. A credit
 * granted before the rule was recorded says so (`rule: null`, "Not recorded") rather than showing today's settings, which
 * may not be the ones it was granted under.
 *
 * An HR administrator only, for an employee of a company that administrator manages. Like the register it opens from, it
 * works while the module is winding down. Inside the leave pack's drift boundary.
 */
import { and, asc, eq } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { domainEvent, employment, person, replacementLeaveRequest, replacementLeaveRequestDate, toilAccrual, type ToilExpiryBasis } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { todayInKualaLumpur } from '../lib/hr-date';
import { TOIL_EXPIRY_BASES, isRealMonthDay, type RecordedExpiryRule } from '../lib/replacement-credit-expiry';
import type { DatedToilCredit } from '../lib/toil-dated-credit';
import { actorDisplayNamesTx } from './actor-display-names';
import { adminCompaniesTx } from './read';
import { ToilSweepForbiddenError } from './toil';

type Tiers = { halfDayMinutes: number; fullDayMinutes: number; breakMinutes: number; graceMinutes: number };

/** The rule a credit was granted under, as recorded on its event. */
export type ReplacementCreditRule =
  /** Hours worked (or their premium equivalent) over an 8-hour day. */
  | { kind: 'measured'; accrualBasis: string }
  /** The company's hour steps, after break and grace. */
  | ({ kind: 'steps' } & Tiers)
  /** Work that ran over several days, each day by its own rule. */
  | ({ kind: 'dated'; accrualBasis: string; parts: Pick<DatedToilCredit, 'date' | 'dayClass' | 'rule' | 'countedMinutes' | 'days'>[] } & Tiers)
  /** The days were given as they are: the hour steps would not have produced this figure. `declared` (08baa4ba) when HR entered the
   *  days themselves, with no times behind them. */
  | { kind: 'entered'; declared?: true };

/** What gave a credit its expiry date, as recorded on its event: the company's rule and the day it was counted from, or HR. */
export type ReplacementCreditExpiry =
  | ({ basis: ToilExpiryBasis; from: string } & RecordedExpiryRule)
  | { unit: 'typed' };

export type ReplacementCreditDetails = {
  accrualId: string;
  employeeName: string;
  employeeCode: string | null;
  workedDate: string;
  workedDayKind: string | null;
  /** Null when HR entered the days: no hours were counted. */
  countedMinutes: number | null;
  daysCredited: number;
  expiresOn: string;
  /** Null: granted before the expiry rule was recorded. */
  expiry: ReplacementCreditExpiry | null;
  /** Null: granted before the rule was recorded. */
  rule: ReplacementCreditRule | null;
  /** 'roster', 'auto_approval', 'employee_request', 'hr_manual_grant', or null when an old credit does not say. */
  source: string | null;
  /** Who granted or approved it, and on which day. */
  grantedBy: string | null;
  grantedOn: string | null;
  /** The employee's request behind it, when there was one. */
  request: { submittedOn: string; reason: string | null; fromTime: string | null; toTime: string | null; approverRemarks: string | null } | null;
  /** 3f49a779 · on a credit HR added: whether the day's attendance could be read then. Null: not recorded, or not HR's. */
  attendanceChecked: boolean | null;
  /** What HR wrote on a credit added by hand. */
  hrReason: string | null;
  hrRemarks: string | null;
};

const numberOr = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const text = (v: string | null | undefined) => v?.trim() || null;

/** The recorded rule in the panel's words. Null when the event carries none. */
export function recordedCreditRule(payload: unknown, credit: { countedMinutes: number; daysCredited: number }): ReplacementCreditRule | null {
  const v = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const r = v.conversionRule && typeof v.conversionRule === 'object' ? (v.conversionRule as Record<string, unknown>) : null;
  if (!r || r.v !== 1) return null;
  const accrualBasis = typeof v.accrualBasis === 'string' ? v.accrualBasis : 'hours_worked';
  const tiers: Tiers = {
    halfDayMinutes: numberOr(r.halfDayMinutes, 0),
    fullDayMinutes: numberOr(r.fullDayMinutes, 0),
    breakMinutes: numberOr(r.breakMinutes, 0),
    graceMinutes: numberOr(r.graceMinutes, 0),
  };
  if (r.days === 'declared') return { kind: 'entered', declared: true };
  if (r.days === 'measured') return { kind: 'measured', accrualBasis };
  if (r.days === 'dated') {
    const dated = v.datedCredit && typeof v.datedCredit === 'object' ? (v.datedCredit as { parts?: DatedToilCredit[] }) : {};
    return {
      kind: 'dated',
      accrualBasis,
      ...tiers,
      parts: (dated.parts ?? []).map((p) => ({ date: p.date, dayClass: p.dayClass, rule: p.rule, countedMinutes: p.countedMinutes, days: p.days })),
    };
  }
  // 'given': the caller supplied the days. They are the hour steps' answer exactly when the counted minutes earn that figure
  // (the minutes on the credit already have break and grace taken off); anything else was entered by a person.
  const steps = credit.countedMinutes >= tiers.fullDayMinutes ? 1 : credit.countedMinutes >= tiers.halfDayMinutes ? 0.5 : 0;
  return steps > 0 && steps === credit.daysCredited ? { kind: 'steps', ...tiers } : { kind: 'entered' };
}

/** The recorded expiry rule. Null when the event carries none, or one this version does not know: never today's settings. */
export function recordedCreditExpiry(payload: unknown): ReplacementCreditExpiry | null {
  const v = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  if (v.expiresOnTypedByHr === true) return { unit: 'typed' };
  const r = v.expiryRule && typeof v.expiryRule === 'object' ? (v.expiryRule as Record<string, unknown>) : null;
  const basis = TOIL_EXPIRY_BASES.find((b) => b === v.expiryBasis);
  if (!r || !basis || typeof v.expiryAnchorOn !== 'string') return null;
  const counted = { basis, from: v.expiryAnchorOn };
  if ((r.unit === 'days' || r.unit === 'months') && typeof r.count === 'number') return { ...counted, unit: r.unit, count: r.count };
  if (r.unit === 'fixed_date' && isRealMonthDay(r.month, r.day)) return { ...counted, unit: r.unit, month: r.month as number, day: r.day as number };
  return null;
}

/** Whether attendance could be checked when HR added the credit. The figures HR's grant recorded say it was, unless the grant
 *  itself recorded that it could not be. Null when the event carries no HR grant. */
export function recordedAttendanceChecked(payload: unknown): boolean | null {
  const v = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const grant = v.hrGrant && typeof v.hrGrant === 'object' ? (v.hrGrant as Record<string, unknown>) : null;
  return grant && (grant.attendanceChecked !== false);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One credit's details, or null when there is no such credit for this administrator (unknown and out of scope read alike). */
export async function replacementCreditDetails(ctx: SessionContext, p: { accrualId: string }): Promise<ReplacementCreditDetails | null> {
  const own = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map((grant) => ({ ...grant })) };
  if (!isAdmin({ ...own, roles: own.roles ?? (own.grants ?? []).map((g) => g.role) }))
    throw new ToilSweepForbiddenError('Only HR administrators may view the earned credit register.');
  if (!UUID.test(p.accrualId)) return null;
  return withTenant(own, async (tx) => {
    const [row] = await tx
      .select({ lot: toilAccrual, name: person.fullName, code: employment.employeeCode, companyId: employment.companyId })
      .from(toilAccrual)
      .innerJoin(employment, eq(employment.id, toilAccrual.employmentId))
      .innerJoin(person, eq(person.id, employment.personId))
      .where(eq(toilAccrual.id, p.accrualId))
      .limit(1);
    if (!row || !(await adminCompaniesTx(tx)).some((c) => c.id === row.companyId)) return null;
    const { lot } = row;
    const [granted] = await tx
      .select({ actorId: domainEvent.actorId, payload: domainEvent.payload })
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.tenantId, own.tenantId),
          eq(domainEvent.aggregateType, 'toil-accrual'),
          eq(domainEvent.aggregateId, lot.id),
          eq(domainEvent.eventType, 'toil.accrued'),
        ),
      )
      .orderBy(asc(domainEvent.sequence))
      .limit(1);
    const [request] = await tx
      .select({
        submittedOn: replacementLeaveRequest.submittedOn,
        reason: replacementLeaveRequest.reason,
        note: replacementLeaveRequest.decisionNote,
        decidedBy: replacementLeaveRequest.decidedByUserId,
        fromTime: replacementLeaveRequestDate.fromTime,
        toTime: replacementLeaveRequestDate.toTime,
      })
      .from(replacementLeaveRequestDate)
      .innerJoin(replacementLeaveRequest, eq(replacementLeaveRequest.id, replacementLeaveRequestDate.requestId))
      .where(and(eq(replacementLeaveRequestDate.subjectEmploymentId, lot.employmentId), eq(replacementLeaveRequestDate.accrualId, lot.id)))
      .limit(1);
    const by = request?.decidedBy ?? granted?.actorId ?? null;
    const names = await actorDisplayNamesTx(tx, [by]);
    const credit = { countedMinutes: Number(lot.otMinutes), daysCredited: Number(lot.daysCredited) };
    const rule = recordedCreditRule(granted?.payload, credit);
    return {
      accrualId: lot.id,
      employeeName: row.name,
      employeeCode: row.code,
      workedDate: lot.workedDate,
      workedDayKind: lot.workedDayKind ?? lot.dayType ?? null,
      countedMinutes: rule?.kind === 'entered' && rule.declared ? null : credit.countedMinutes,
      daysCredited: credit.daysCredited,
      expiresOn: lot.expiresOn,
      expiry: recordedCreditExpiry(granted?.payload),
      rule,
      source: lot.source ?? null,
      grantedBy: (by && names.get(by.toLowerCase())) || null,
      grantedOn: lot.approvedOn ? todayInKualaLumpur(lot.approvedOn) : null,
      request: request
        ? { submittedOn: request.submittedOn, reason: text(request.reason), fromTime: request.fromTime, toTime: request.toTime, approverRemarks: text(request.note) }
        : null,
      attendanceChecked: recordedAttendanceChecked(granted?.payload),
      hrReason: text(lot.note),
      hrRemarks: text(lot.remarks),
    };
  });
}
