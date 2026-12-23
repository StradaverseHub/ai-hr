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
import { CONVERSION_DAY_TYPES, type ConversionDayType } from '../lib/replacement-credit-conversion';
import { DAY_CLASS_TABLE, type DatedToilCredit } from '../lib/toil-dated-credit';
import { actorDisplayNamesTx } from './actor-display-names';
import { adminCompaniesTx } from './read';
import { ToilSweepForbiddenError } from './toil';

type Tiers = { halfDayMinutes: number; fullDayMinutes: number; breakMinutes: number; graceMinutes: number };

/** cc6006e7 stage 2 · one date read from a conversion table: the version's start date (null: the company's first version), the row
 *  that matched, and what it gave. `fromMinutes` null: the date earned nothing. */
type TableRead = { dayType: ConversionDayType; startsOn: string | null; fromMinutes: number | null; countedMinutes: number; days: number };

/** The rule a credit was granted under, as recorded on its event. */
export type ReplacementCreditRule =
  /** The conversion table of the day, after break and grace. Every credit granted since stage 2, unless HR entered the days. */
  | ({ kind: 'table'; breakMinutes: number; graceMinutes: number } & TableRead)
  /** Work that ran over several days, each date read from its own table. */
  | { kind: 'tables'; breakMinutes: number; graceMinutes: number; parts: (TableRead & Pick<DatedToilCredit, 'date' | 'dayClass'>)[] }
  // ── The four below are how credits granted before the tables were recorded. What they mean does not change. ──
  /** Hours worked (or their premium equivalent) over an 8-hour day. */
  | { kind: 'measured'; accrualBasis: string }
  /** The company's hour steps, after break and grace. */
  | ({ kind: 'steps' } & Tiers)
  /** Work that ran over several days, each day by its own rule. */
  | ({ kind: 'dated'; accrualBasis: string; parts: Pick<DatedToilCredit, 'date' | 'dayClass' | 'rule' | 'countedMinutes' | 'days'>[] } & Tiers)
  /** The days were given as they are: the hour steps would not have produced this figure. */
  | { kind: 'entered' };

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
  countedMinutes: number;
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
  if (r?.v === 2) return recordedTableRule(v, r, credit);
  if (!r || r.v !== 1) return null;
  const accrualBasis = typeof v.accrualBasis === 'string' ? v.accrualBasis : 'hours_worked';
  const tiers: Tiers = {
    halfDayMinutes: numberOr(r.halfDayMinutes, 0),
    fullDayMinutes: numberOr(r.fullDayMinutes, 0),
    breakMinutes: numberOr(r.breakMinutes, 0),
    graceMinutes: numberOr(r.graceMinutes, 0),
  };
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

/** cc6006e7 stage 2 · the rule as recorded since the conversion tables: the version by its start date, never today's tables. */
function recordedTableRule(v: Record<string, unknown>, r: Record<string, unknown>, credit: { countedMinutes: number; daysCredited: number }): ReplacementCreditRule | null {
  if (r.days === 'declared') return { kind: 'entered' };
  const versions = Array.isArray(r.versions) ? (r.versions as { id?: unknown; startsOn?: unknown }[]) : [];
  const startOf = (id: unknown): string | null => {
    const found = versions.find((x) => x?.id === id)?.startsOn;
    return typeof found === 'string' ? found : null;
  };
  const deductions = { breakMinutes: numberOr(r.breakMinutes, 0), graceMinutes: numberOr(r.graceMinutes, 0) };
  if (r.days === 'dated') {
    const dated = v.datedCredit && typeof v.datedCredit === 'object' ? (v.datedCredit as { parts?: DatedToilCredit[] }) : {};
    return {
      kind: 'tables',
      ...deductions,
      parts: (dated.parts ?? []).map((p) => ({
        date: p.date,
        dayClass: p.dayClass,
        dayType: DAY_CLASS_TABLE[p.dayClass],
        startsOn: startOf(p.versionId),
        fromMinutes: p.fromMinutes ?? null,
        countedMinutes: p.countedMinutes,
        days: p.days,
      })),
    };
  }
  const dayType = CONVERSION_DAY_TYPES.find((d) => d === r.dayType);
  if (r.days !== 'table' || !dayType) return null;
  return {
    kind: 'table',
    ...deductions,
    dayType,
    startsOn: startOf(versions[0]?.id),
    fromMinutes: typeof r.fromMinutes === 'number' ? r.fromMinutes : null,
    countedMinutes: numberOr(r.countedMinutes, credit.countedMinutes),
    days: credit.daysCredited,
  };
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
    // The minutes the days came from. Since stage 2 a credit read from one table has them in `conversion_minutes`, and one over
    // several dates in its dated evidence. Every other credit, and every older one, has only `ot_minutes`. That column is the
    // day's whole overtime ONLY on a roster or automatic credit for one rest day or holiday (an unused one may be paid on it); on
    // a request, HR's Add and a dated credit it is the counted minutes, and on a declared credit the minutes behind the figure.
    const credit = { countedMinutes: Number((lot.conversionBasis === 'dated' ? lot.datedCredit?.countedMinutes : lot.conversionMinutes) ?? lot.otMinutes), daysCredited: Number(lot.daysCredited) };
    return {
      accrualId: lot.id,
      employeeName: row.name,
      employeeCode: row.code,
      workedDate: lot.workedDate,
      workedDayKind: lot.workedDayKind ?? lot.dayType ?? null,
      ...credit,
      expiresOn: lot.expiresOn,
      expiry: recordedCreditExpiry(granted?.payload),
      rule: recordedCreditRule(granted?.payload, credit),
      source: lot.source ?? null,
      grantedBy: (by && names.get(by.toLowerCase())) || null,
      grantedOn: lot.approvedOn ? todayInKualaLumpur(lot.approvedOn) : null,
      request: request
        ? { submittedOn: request.submittedOn, reason: text(request.reason), fromTime: request.fromTime, toTime: request.toTime, approverRemarks: text(request.note) }
        : null,
      hrReason: text(lot.note),
      hrRemarks: text(lot.remarks),
    };
  });
}
