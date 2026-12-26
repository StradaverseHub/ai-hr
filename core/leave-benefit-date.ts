/**
 * 7ee0135e revision 3 — THE LEAVE BENEFIT DATE: what HR sees before saving it, saving it, and taking it away (ADR 2026-12-26).
 *
 * "Leave follows this benefit effective date" on Profile > Leave: the entitlement table of the Job Grade an employee came from
 * counts until the day before the date, and the table of today's Job Grade counts from it. This module decides nothing about
 * days. The rule is `splitEntitlement` and the plan is `readEntitlementPlanTx`, both in core/leave.ts; the row and its events
 * are core/leave-benefit-date-row.ts; the correction is `reprojectEntitlementForEmployment`, as after any profile change.
 *
 * PREVIEW AND SAVE RUN ONE PLANNING FUNCTION (`planTx`). The preview answers with a fingerprint of what the save would do; the
 * save works the plan out again inside its own transaction, under the employee's leave lock, and is refused with the new
 * figures when the fingerprints differ. The row, its event and the correction are then written together or not at all, unlike
 * the best-effort recalculation behind other profile saves.
 *
 * WHO: an administrator who may maintain this employee (`workforce.maintain`), in all three services, the preview included.
 * There is no AI tool and no import column for it.
 *
 * THE DATE may be to come, up to the end of the next leave year. Saving it corrects what is different today: a split Annual
 * Leave year, and leave given in full back to the earlier table. On the day itself the nightly check gives the days of today's
 * Job Grade's table (core/leave-benefit-date-reached.ts). Leave years opened ahead of today are corrected from their own first
 * day; a year before the current one never is.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { company, domainEvent, employment, employmentLeaveBenefitDate, jobGrade, leaveLedger } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { isCalendarDate } from '../lib/calendar-date';
import { todayInKualaLumpur } from '../lib/hr-date';
import type {
  LeaveBenefitDateChange,
  LeaveBenefitDateFigure,
  LeaveBenefitDateIssue,
  LeaveBenefitDatePreview,
  LeaveBenefitDateRecord,
  LeaveBenefitDateRefusal,
  LeaveBenefitDateSave,
  LeaveBenefitDateUnavailable,
} from '../lib/leave-benefit-date';
import { lockAccessConfigurationTx } from './access-configuration-lock';
import { actorDisplayNamesTx } from './actor-display-names';
import { leaveBenefitDatePeriodTx, type LeaveBenefitDatePeriod } from './benefit-effective';
import type { ResolverBenefitDate } from './entitlement-template';
import {
  assertInformationLeavePeriodTx,
  earnedCycleStart,
  isEarnedAccrualType,
  isEarnedMethod,
  leaveCycleEnd,
  readEntitlementPlanTx,
  reprojectEntitlementForEmployment,
  type EntitlementPlan,
  type EntitlementPlanEmployment,
  type EntitlementPlanLine,
  type EntitlementPlanType,
} from './leave';
import {
  LEAVE_BENEFIT_DATE_ENDED_EVENT,
  LEAVE_BENEFIT_DATE_SET_EVENT,
  countingLeaveBenefitDatesTx,
  endLeaveBenefitDateTx,
  insertLeaveBenefitDateTx,
  type LeaveBenefitDate,
  type LeaveBenefitDateDays,
} from './leave-benefit-date-row';
import { lockLeaveDependenciesWaitTx } from './leave-dependency-lock';
import { withPersonnelRead } from './personnel-read-bounds';
import { pickName, type LeaveTypeI18n } from './read';
import { WorkforceAccessError, assertWorkforceEmploymentTx, workforceEmploymentPredicate } from './workforce-access';

/** The recalculation history's own reasons (`people.detail.recalcReason`). */
const SET_TRIGGER = 'benefit_date_set';
const CLEARED_TRIGGER = 'benefit_date_cleared';
/** View history: an employee has a handful of dates; the list is bounded all the same. */
const HISTORY_LIMIT = 200;

/** A refusal in the reader's own terms, with the figures as they are now. */
export class LeaveBenefitDateError extends Error {
  constructor(
    readonly code: LeaveBenefitDateRefusal,
    readonly preview: LeaveBenefitDatePreview,
  ) {
    super(`Leave benefit date refused: ${code}`);
    this.name = 'LeaveBenefitDateError';
  }
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

type Facts = {
  employment: EntitlementPlanEmployment;
  gradeName: string | null;
  keptGradeName: string | null;
  /** The live row, while it counts (its grade is the employee's own). */
  live: LeaveBenefitDate | null;
  period: LeaveBenefitDatePeriod | null;
  unavailable: LeaveBenefitDateUnavailable | null;
};

async function factsTx(tx: Tx, ctx: SessionContext, employmentId: string, today: string): Promise<Facts> {
  const [emp] = await tx
    .select({
      employmentId: employment.id,
      hiredOn: employment.hiredOn,
      gradeId: employment.gradeId,
      companyId: employment.companyId,
      terminatedOn: employment.terminatedOn,
      country: company.country,
      leaveCycle: company.leaveCycle,
    })
    .from(employment)
    .innerJoin(company, eq(company.id, employment.companyId))
    .where(and(eq(employment.tenantId, ctx.tenantId), eq(employment.id, employmentId)))
    .limit(1);
  if (!emp) throw new WorkforceAccessError();
  const [live] = await countingLeaveBenefitDatesTx(tx, [employmentId]);
  const period = await leaveBenefitDatePeriodTx(tx, ctx.tenantId, employmentId, today);
  const gradeIds = [...new Set([emp.gradeId, period?.keptGradeId, live?.keptGradeId])].filter((id): id is string => !!id);
  const names = new Map(
    (gradeIds.length
      ? await tx.select({ id: jobGrade.id, name: jobGrade.name }).from(jobGrade).where(and(eq(jobGrade.tenantId, ctx.tenantId), inArray(jobGrade.id, gradeIds)))
      : []
    ).map((g) => [g.id, g.name]),
  );
  const unavailable = ((): LeaveBenefitDateUnavailable | null => {
    if (emp.terminatedOn !== null && emp.terminatedOn < today) return 'employeeLeft';
    if (!emp.gradeId) return 'noCurrentGrade';
    if (!period?.hasEarlier) return 'noEarlierGrade';
    // The history cannot name the grade before, or does not agree with the record about the grade today.
    return !period.keptGradeId || period.gradeId !== emp.gradeId ? 'earlierGradeNotRecorded' : null;
  })();
  const keptGradeId = period?.keptGradeId ?? live?.keptGradeId ?? null;
  return {
    employment: emp,
    gradeName: emp.gradeId ? (names.get(emp.gradeId) ?? null) : null,
    keptGradeName: keptGradeId ? (names.get(keptGradeId) ?? null) : null,
    live: live ?? null,
    period,
    unavailable,
  };
}

/** The date's own rules, once the box can be used. */
function issueOf(benefitOn: string | null, startedOn: string, latestOn: string): LeaveBenefitDateIssue | null {
  if (!benefitOn || !isCalendarDate(benefitOn)) return 'dateMissing';
  if (benefitOn < startedOn) return 'dateBeforeGrade';
  return benefitOn > latestOn ? 'dateTooLate' : null;
}

/** The end of the leave year after the current one, by the company's own leave cycle. */
function latestBenefitDate(emp: Pick<EntitlementPlanEmployment, 'hiredOn' | 'leaveCycle'>, today: string): string {
  const thisYear = earnedCycleStart(emp.hiredOn, today, emp.leaveCycle);
  return leaveCycleEnd(`${Number(thisYear.slice(0, 4)) + 1}${thisYear.slice(4)}`);
}

/** One leave year the save would look at: the current one, then each later one that was already opened. */
type PlannedYear = { asOf: string; ahead: boolean; leaveTypeIds?: string[]; plan: EntitlementPlan };

/**
 * The later leave years that were already opened, each with the leave types given in it. Leave given up front is granted by
 * calendar year on its first day (`openLeaveYear`), so a later year starts on 1 January. Leave earned through the year has
 * no days in a year that has not begun.
 */
async function yearsAheadTx(tx: Tx, employmentId: string, types: readonly EntitlementPlanType[], today: string) {
  const upFront = types.filter((type) => !isEarnedMethod(type.accrualMethod)).map((type) => type.id);
  if (!upFront.length) return [];
  const year = sql<string>`extract(year from ${leaveLedger.effectiveOn})::text`;
  const rows = await tx
    .selectDistinct({ year, leaveTypeId: leaveLedger.leaveTypeId })
    .from(leaveLedger)
    .where(
      and(
        eq(leaveLedger.employmentId, employmentId),
        inArray(leaveLedger.leaveTypeId, upFront),
        eq(leaveLedger.entryType, 'accrual'),
        sql`${leaveLedger.effectiveOn} > ${`${today.slice(0, 4)}-12-31`}::date`,
      ),
    )
    .orderBy(year, leaveLedger.leaveTypeId);
  const byYear = new Map<string, string[]>();
  for (const row of rows) byYear.set(row.year, [...(byYear.get(row.year) ?? []), row.leaveTypeId]);
  return [...byYear].map(([ahead, leaveTypeIds]) => ({ asOf: `${ahead}-01-01`, leaveTypeIds }));
}

/** Each leave type's balance on the last day of each leave year asked about. One statement. */
async function balancesTx(tx: Tx, employmentId: string, until: readonly string[]): Promise<(leaveTypeId: string, day: string) => number> {
  if (!until.length) return () => 0;
  const rows = await tx.execute<{ leaveTypeId: string; until: string; days: string }>(sql`
    select l.leave_type_id as "leaveTypeId", c.until::text as until, sum(l.days)::text as days
    from ${leaveLedger} l
    inner join unnest(${`{${until.join(',')}}`}::date[]) c(until) on l.effective_on <= c.until
    where l.employment_id = ${employmentId}::uuid
    group by 1, 2`);
  const days = new Map([...rows].map((row) => [`${row.leaveTypeId}|${row.until}`, round2(Number(row.days))]));
  return (leaveTypeId, day) => days.get(`${leaveTypeId}|${day}`) ?? 0;
}

type SaveKind = 'set' | 'clear';
type Planned = { facts: Facts; preview: LeaveBenefitDatePreview; years: PlannedYear[]; daysOf(kind: SaveKind): LeaveBenefitDateDays[] };

/**
 * THE ONE PLAN, for the preview and for both saves. Read only.
 *
 * `benefitOn` undefined = the card was just opened: the date in use, or else the day the grade started.
 */
async function planTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; benefitOn?: string; locale?: string },
  today: string,
): Promise<Planned> {
  const facts = await factsTx(tx, ctx, p.employmentId, today);
  const { employment: emp, live, period, unavailable } = facts;
  const benefitOn = (p.benefitOn ?? live?.benefitOn ?? period?.startedOn) || null;
  const latestOn = latestBenefitDate(emp, today);
  const issue = unavailable || !period ? null : issueOf(benefitOn, period.startedOn, latestOn);
  const date = !unavailable && !issue && period?.keptGradeId && benefitOn ? { keptGradeId: period.keptGradeId, benefitOn } : null;

  await assertInformationLeavePeriodTx(tx, today, { employmentIds: [p.employmentId] });
  const dates = new Map<string, ResolverBenefitDate>(date ? [[p.employmentId, date]] : []);
  const current: PlannedYear = { asOf: today, ahead: false, plan: await readEntitlementPlanTx(tx, ctx, emp, today, dates, { a2cFirstYear: true }) };
  const notTickedLines = current.plan.lines(false);
  const years = [current];
  for (const next of await yearsAheadTx(tx, p.employmentId, notTickedLines.map((line) => line.type), today)) {
    years.push({ ...next, ahead: true, plan: await readEntitlementPlanTx(tx, ctx, emp, next.asOf, dates, { leaveTypeIds: next.leaveTypeIds }) });
  }

  const linesOf = (withBenefitDate: boolean) => years.map((year) => ({ year, lines: year.plan.lines(withBenefitDate) }));
  const sides = { notTicked: linesOf(false), ticked: date ? linesOf(true) : null };
  const windowEnds = [...sides.notTicked, ...(sides.ticked ?? [])].flatMap(({ lines }) => lines.flatMap((line) => (line.projected ? [line.projected.windowEnd] : [])));
  const balanceOn = await balancesTx(tx, p.employmentId, [...new Set(windowEnds)].sort());
  const nameOf = (type: EntitlementPlanType) => pickName(type.name, type.i18n as LeaveTypeI18n, p.locale);
  const posts = (line: EntitlementPlanLine) => round2(line.delta + line.reversal);

  const changesOf = (side: typeof sides.notTicked): LeaveBenefitDateChange[] => {
    const soFar = new Map<string, number>();
    return side.flatMap(({ year, lines }) =>
      lines.flatMap((line) => {
        const days = posts(line);
        if (!line.projected || days === 0) return [];
        const before = round2(balanceOn(line.type.id, line.projected.windowEnd) + (soFar.get(line.type.id) ?? 0));
        soFar.set(line.type.id, round2((soFar.get(line.type.id) ?? 0) + days));
        return [{ leaveTypeId: line.type.id, leaveType: nameOf(line.type), year: Number(line.projected.windowStart.slice(0, 4)), ahead: year.ahead, days, before, after: round2(before + days) }];
      }),
    );
  };

  /** What a date still to come will change, in the terms of this leave type: the step on the day, or the next leave year. */
  const toComeOf = (type: EntitlementPlanType, yearEnd: string, on: string, now: number): Pick<LeaveBenefitDateFigure, 'then' | 'nextYear'> => {
    if (!isEarnedAccrualType(type)) {
      const that = current.plan.onLaterDay(type, on);
      return !that || that.expected === now ? {} : { then: { on, tableDays: that.split?.currentDays ?? that.expected, days: that.expected, thisYear: on <= yearEnd } };
    }
    if (on <= yearEnd) return {};
    // The leave year that holds the date, on its last day: the whole of what it gives.
    const start = current.plan.onLaterDay(type, on)?.windowStart;
    const to = start && leaveCycleEnd(start);
    const days = to ? current.plan.onLaterDay(type, to)?.expected : undefined;
    return start && to && days !== undefined ? { nextYear: { from: start, to, days } } : {};
  };

  // ── The two boxes: the current leave year, one leave type at a time ─────────────────────────────────────────
  const tickedLines = new Map((sides.ticked?.[0].lines ?? []).map((line) => [line.type.id, line]));
  const tickedInUse = !!live && !!date && live.benefitOn === date.benefitOn && live.keptGradeId === date.keptGradeId;
  const notTicked: LeaveBenefitDateFigure[] = [];
  const ticked: LeaveBenefitDateFigure[] = [];
  const same: LeaveBenefitDatePreview['same'] = [];
  const notSplit: string[] = [];
  const leaveYears: { from: string; to: string; differs: boolean }[] = [];
  for (const line of notTickedLines) {
    const { type, projected } = line;
    if (!projected) continue;
    const earned = isEarnedMethod(type.accrualMethod);
    const balance = balanceOn(type.id, projected.windowEnd);
    const wholeYear = current.plan.atYearEnd(type, false)?.expected ?? projected.expected;
    const base = { leaveTypeId: type.id, leaveType: nameOf(type) };
    const other = tickedLines.get(type.id);
    const split = other?.projected?.split ? (current.plan.atYearEnd(type, true)?.split ?? other.projected.split) : null;
    const figure: LeaveBenefitDateFigure = {
      ...base,
      days: wholeYear,
      byToday: earned ? projected.expected : null,
      difference: 0,
      // The whole year on today's table, in the same words as the split beside it.
      parts: split?.parts.length
        ? [{ grade: 'current', from: split.parts[0].from, to: projected.windowEnd, tableDays: split.currentDays, days: wholeYear }]
        : [],
      legalMinimumUsed: false,
      balance: live ? round2(balance + posts(line)) : balance,
    };
    const tickedYear = other?.projected ? (current.plan.atYearEnd(type, true)?.expected ?? other.projected.expected) : null;
    if (date && !split) notSplit.push(base.leaveType);
    const differs = !!other?.projected && tickedYear !== null && (tickedYear !== wholeYear || other.projected.expected !== projected.expected);
    leaveYears.push({ from: projected.windowStart, to: projected.windowEnd, differs });
    if (!differs || !other?.projected || tickedYear === null) {
      same.push({ ...base, days: wholeYear });
      continue;
    }
    notTicked.push(figure);
    ticked.push({
      ...base,
      days: tickedYear,
      byToday: earned ? other.projected.expected : null,
      difference: round2(tickedYear - wholeYear),
      parts: (split?.parts ?? []).map((part) => ({ grade: part.table, from: part.from, to: part.to, tableDays: part.annualDays, days: part.days })),
      legalMinimumUsed: split?.legalMinimumUsed ?? false,
      balance: tickedInUse ? balance : round2(balance + posts(other)),
      ...(benefitOn && benefitOn > today ? toComeOf(type, projected.windowEnd, benefitOn, tickedYear) : {}),
    });
  }

  // ── What Save would do, each way ────────────────────────────────────────────────────────────────────────────
  // Saving the date in use again is offered when Employment History has since moved the start of the grade or named another
  // earlier one: the row then takes them over.
  const sideOf = (kind: SaveKind) => {
    if (unavailable === 'employeeLeft') return null;
    if (kind === 'clear') return live ? sides.notTicked : null;
    return tickedInUse && live?.gradeStartedOn === period?.startedOn ? null : sides.ticked;
  };
  const saveOf = (kind: SaveKind): LeaveBenefitDateSave | null => {
    const side = sideOf(kind);
    if (!side) return null;
    const changes = changesOf(side);
    const plan = side.flatMap(({ year, lines }) =>
      lines.map((line) => [
        year.asOf, line.type.id, line.state, line.projected?.expected ?? null, line.alreadyPosted, line.delta, line.reversal,
        line.projected ? balanceOn(line.type.id, line.projected.windowEnd) : null,
      ]));
    return {
      changes,
      belowZero: changes.some((change) => change.days < 0 && change.after < 0),
      notGivenYet: side[0].lines.some((line) => line.state === 'not_given' && ticked.some((figure) => figure.leaveTypeId === line.type.id)),
      fingerprint: createHash('sha256')
        .update(JSON.stringify([kind, emp.employmentId, emp.gradeId, period, live, kind === 'set' ? date : null, plan]))
        .digest('hex'),
    };
  };
  const daysOf = (kind: SaveKind): LeaveBenefitDateDays[] =>
    (sideOf(kind) ?? []).flatMap(({ lines }) =>
      lines.filter((line) => posts(line) !== 0).map((line) => ({ leaveTypeId: line.type.id, before: line.alreadyPosted, after: line.projected!.expected })));

  const leaveYear = leaveYears.find((year) => year.differs) ?? leaveYears[0];
  const preview: LeaveBenefitDatePreview = {
    asOf: today,
    gradeName: facts.gradeName,
    gradeStartedOn: period?.startedOn ?? null,
    keptGradeName: facts.keptGradeName,
    inUse: live?.benefitOn ?? null,
    benefitOn,
    latestOn,
    unavailable,
    issue,
    leaveYear: leaveYear ? { from: leaveYear.from, to: leaveYear.to } : null,
    notTicked,
    ticked: date ? ticked : null,
    same,
    notSplit,
    frozen: notTickedLines.filter((line) => line.state === 'frozen').map((line) => nameOf(line.type)),
    set: saveOf('set'),
    clear: saveOf('clear'),
  };
  return { facts, preview, years, daysOf };
}

export type LeaveBenefitDatePreviewInput = { employmentId: string; benefitOn?: string; locale?: string };

/** Both answers side by side, and what Save would do. One read-only snapshot: it takes no lock and holds nobody up. */
export async function previewLeaveBenefitDate(ctx: SessionContext, input: LeaveBenefitDatePreviewInput): Promise<LeaveBenefitDatePreview> {
  if (!isAdmin(ctx)) throw new WorkforceAccessError();
  return withPersonnelRead(ctx, async (tx) => {
    const [row] = await tx.execute<{ allowed: boolean }>(sql`select ${workforceEmploymentPredicate(sql`${input.employmentId}::uuid`, 'maintain')} as allowed`);
    if (row?.allowed !== true) throw new WorkforceAccessError();
    return (await planTx(tx, ctx, input, todayInKualaLumpur())).preview;
  });
}

export type LeaveBenefitDateSaveInput = {
  employmentId: string;
  reason: string;
  /** Of the preview the person saw. */
  fingerprint: string;
  confirmBelowZero?: boolean;
  locale?: string;
};

/** Tick the box, or move the date of a ticked one. */
export function setLeaveBenefitDate(ctx: SessionContext, input: LeaveBenefitDateSaveInput & { benefitOn: string }): Promise<LeaveBenefitDatePreview> {
  return save(ctx, 'set', input);
}

/** Untick the box: the employee's leave goes back to the ordinary rule, for the current leave year and the ones opened after it. */
export function clearLeaveBenefitDate(ctx: SessionContext, input: LeaveBenefitDateSaveInput): Promise<LeaveBenefitDatePreview> {
  return save(ctx, 'clear', input);
}

/** Answers with the plan it carried out. */
async function save(ctx: SessionContext, kind: SaveKind, input: LeaveBenefitDateSaveInput & { benefitOn?: string }): Promise<LeaveBenefitDatePreview> {
  if (!isAdmin(ctx)) throw new WorkforceAccessError();
  const { employmentId } = input;
  const reason = input.reason.trim();
  return withTenant(ctx, async (tx) => {
    // The recalculation's own locks, in its order: the grade, the tables and the employee's leave hold still from here on.
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    await assertWorkforceEmploymentTx(tx, ctx, employmentId, 'maintain');
    await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, []);
    await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, [employmentId]);

    const benefitOn = kind === 'set' ? (input.benefitOn ?? '') : undefined;
    const { facts, preview, years, daysOf } = await planTx(tx, ctx, { employmentId, benefitOn, locale: input.locale }, todayInKualaLumpur());
    const refuse = (code: LeaveBenefitDateRefusal) => new LeaveBenefitDateError(code, preview);
    // Taking the date away needs no earlier grade: only an employee who has left is out of reach.
    if (preview.unavailable && (kind === 'set' || preview.unavailable === 'employeeLeft')) throw refuse(preview.unavailable);
    if (kind === 'set' && preview.issue) throw refuse(preview.issue);
    const planned = preview[kind];
    if (!planned) throw refuse('nothingChanged');
    if (!reason) throw refuse('reasonRequired');
    if (planned.fingerprint !== input.fingerprint) throw refuse('previewChanged');
    if (planned.belowZero && !input.confirmBelowZero) throw refuse('belowZeroNotConfirmed');

    const record = { reason, days: daysOf(kind) };
    if (kind === 'clear') await endLeaveBenefitDateTx(tx, ctx, { employmentId, kind: 'unticked', ...record });
    else {
      await endLeaveBenefitDateTx(tx, ctx, { employmentId, kind: 'replaced' });
      await insertLeaveBenefitDateTx(tx, ctx, {
        employmentId,
        gradeId: facts.employment.gradeId!,
        keptGradeId: facts.period!.keptGradeId!,
        gradeStartedOn: facts.period!.startedOn,
        benefitOn: preview.benefitOn!,
        ...record,
      });
    }
    let posted = 0;
    for (const year of years) {
      const { totalDelta } = await reprojectEntitlementForEmployment(ctx, {
        employmentId,
        asOf: year.asOf,
        trigger: kind === 'set' ? SET_TRIGGER : CLEARED_TRIGGER,
        // The history names the day a change took effect. With a date still to come, what is posted now takes effect now.
        changeEffectiveOn: kind === 'set' && preview.benefitOn! <= preview.asOf ? preview.benefitOn : null,
        leaveTypeIds: year.leaveTypeIds,
      }, tx);
      posted = round2(posted + totalDelta);
    }
    // The row is written now, so the recalculation has read it for itself. It must have done exactly what HR was shown.
    const shown = round2(planned.changes.reduce((sum, change) => sum + change.days, 0));
    if (posted !== shown) throw new Error(`The leave correction (${posted}) differs from the comparison that was saved (${shown}).`);
    return preview;
  });
}

/** The date in use, for the first drawing of the card: one indexed read. null = the box is not ticked, or no administrator. */
export async function leaveBenefitDateInUse(ctx: SessionContext, employmentId: string): Promise<string | null> {
  if (!isAdmin(ctx)) return null;
  return withPersonnelRead(ctx, async (tx) => (await countingLeaveBenefitDatesTx(tx, [employmentId]))[0]?.benefitOn ?? null);
}

/** View history: every benefit date this employee has had, newest first, with who, when and why. null = not an administrator. */
export async function leaveBenefitDateHistoryFor(ctx: SessionContext, employmentId: string): Promise<LeaveBenefitDateRecord[] | null> {
  if (!isAdmin(ctx)) return null;
  const today = todayInKualaLumpur();
  return withPersonnelRead(ctx, async (tx) => {
    const rows = await tx
      .select()
      .from(employmentLeaveBenefitDate)
      .where(and(eq(employmentLeaveBenefitDate.tenantId, ctx.tenantId), eq(employmentLeaveBenefitDate.employmentId, employmentId)))
      .orderBy(desc(employmentLeaveBenefitDate.setAt), desc(employmentLeaveBenefitDate.id))
      .limit(HISTORY_LIMIT);
    if (!rows.length) return [];
    const recordOf = sql<string>`${domainEvent.payload}->>'leaveBenefitDateId'`;
    const [grades, names, events] = await Promise.all([
      tx.select({ id: jobGrade.id, name: jobGrade.name }).from(jobGrade)
        .where(and(eq(jobGrade.tenantId, ctx.tenantId), inArray(jobGrade.id, [...new Set(rows.flatMap((row) => [row.gradeId, row.keptGradeId]))]))),
      actorDisplayNamesTx(tx, rows.flatMap((row) => [row.setBy, row.endedBy])),
      // The reason is on the event only: the row is readable wherever the employee's own leave is worked out.
      tx.select({ type: domainEvent.eventType, recordId: recordOf, reason: sql<string | null>`${domainEvent.payload}->>'reason'`, copyOf: sql<string | null>`${domainEvent.payload}->>'copyOf'` })
        .from(domainEvent)
        .where(and(
          eq(domainEvent.tenantId, ctx.tenantId), eq(domainEvent.aggregateType, 'employment'), eq(domainEvent.aggregateId, employmentId),
          inArray(domainEvent.eventType, [LEAVE_BENEFIT_DATE_SET_EVENT, LEAVE_BENEFIT_DATE_ENDED_EVENT]),
        )),
    ]);
    const gradeOf = new Map(grades.map((grade) => [grade.id, grade.name]));
    const nameOf = (id: string | null) => (id ? (names.get(id.toLowerCase()) ?? null) : null);
    const eventOf = new Map(events.map((event) => [`${event.type}|${event.recordId}`, event]));
    return rows.map((row) => {
      const set = eventOf.get(`${LEAVE_BENEFIT_DATE_SET_EVENT}|${row.id}`);
      return {
        id: row.id,
        benefitOn: row.benefitOn,
        gradeName: gradeOf.get(row.gradeId) ?? null,
        keptGradeName: gradeOf.get(row.keptGradeId) ?? null,
        setAt: row.setAt.toISOString(),
        setBy: nameOf(row.setBy),
        reason: set?.reason ?? null,
        carriedOn: !!set?.copyOf,
        toCome: row.endedAt === null && row.benefitOn > today,
        endedAt: row.endedAt?.toISOString() ?? null,
        endedBy: nameOf(row.endedBy),
        endedKind: row.endedKind as LeaveBenefitDateRecord['endedKind'],
        endedReason: eventOf.get(`${LEAVE_BENEFIT_DATE_ENDED_EVENT}|${row.id}`)?.reason ?? null,
      };
    });
  });
}
