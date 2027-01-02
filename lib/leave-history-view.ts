/**
 * Board acb42d8f — Leave > HR > Leave Management > Leave History: which year the tab shows, what each line says was really
 * taken, and the approval history of one application in the order it happened.
 *
 * A CLIENT-SAFE LEAF (no db; the core types are types only). Nothing here reads or works out a leave figure: the amounts are
 * those of the shared Leave Taken rules (summariseLeaveTaken, core/leave-management.ts), and the history is the recorded steps
 * and events. Where nothing is recorded, nothing is guessed: a name that cannot be found stays null, and an event is matched
 * to its approval level by the level it says it is for, never by a time that looks close.
 */
import type {
  LeaveHistoryCancellation, LeaveHistoryDetails, LeaveHistoryEvent, LeaveHistoryMember, LeaveHistoryPart, LeaveHistoryReplacement, LeaveHistoryStep, LeaveTakenRecord,
} from '@/packs/leave/service';
import { formatDmyTime } from './date-display';
import { todayInKualaLumpur } from './hr-date';
import { spacedDate } from './leave-details';
import { parseReportingPeriod } from './reporting-period';

const round2 = (n: number) => Math.round(n * 100) / 100;

/** An amount of leave in the unit its leave type is managed in. Days and hours are never added together. */
export type LeaveQuantity = { unit: 'day' | 'hour'; amount: number };

/** Amounts of the same unit added up, days first; a unit nothing is in is left out. */
export function addLeaveQuantities(parts: readonly LeaveQuantity[]): LeaveQuantity[] {
  return (['day', 'hour'] as const).flatMap((unit) => {
    const mine = parts.filter((p) => p.unit === unit);
    return mine.length ? [{ unit, amount: round2(mine.reduce((n, p) => n + p.amount, 0)) }] : [];
  });
}

// ─── The year ────────────────────────────────────────────────────────────────────────────────────────────────

/** A longer stretch of years than this comes from a mistyped date (2926 for 2026): then only the years with leave are offered. */
export const LEAVE_HISTORY_YEAR_SPAN = 100;

/**
 * The years the Year filter offers, latest first: the current year always; every year from the first leave to the current
 * one; and a later year only when the employee has leave in it (D5).
 */
export function offeredHistoryYears(withLeave: readonly number[], currentYear: number): number[] {
  const earliest = Math.min(currentYear, ...withLeave);
  const years = new Set([currentYear, ...withLeave]);
  if (currentYear - earliest <= LEAVE_HISTORY_YEAR_SPAN) for (let y = earliest; y < currentYear; y++) years.add(y);
  return [...years].sort((a, b) => b - a);
}

type Param = string | string[] | undefined;

/**
 * The year the address asks for: `?year=` as a whole number, or, on a link from before this tab had a year, the year its
 * reporting period starts in. Only a year that is offered counts; anything else is the current year.
 */
export function selectedHistoryYear(sp: { year?: Param; period?: Param; from?: Param; to?: Param }, offered: readonly number[], today: string): number {
  let asked: number | null = null;
  if (sp.year !== undefined) asked = typeof sp.year === 'string' && /^\d{4}$/.test(sp.year) ? Number(sp.year) : null;
  else {
    const old = parseReportingPeriod({ period: sp.period, from: sp.from, to: sp.to }, today);
    if (old.ok) asked = Number(old.period.from.slice(0, 4));
  }
  return asked !== null && offered.includes(asked) ? asked : Number(today.slice(0, 4));
}

// ─── What was really taken ───────────────────────────────────────────────────────────────────────────────────

/** The year's Leave Taken read, ready to be looked up: the counted records, every application it read, and whether it was cut. */
export type TakenInYear = { records: ReadonlyMap<string, LeaveTakenRecord>; read: ReadonlySet<string>; more: boolean };

export type TakenNote =
  /** `year` is set when the leave runs over the end of the year: the amount is that year's part only. */
  | { kind: 'taken'; amounts: LeaveQuantity[]; year: number | null }
  | { kind: 'notYetTaken' }
  /** Pending, rejected, withdrawn and cancelled leave. */
  | { kind: 'notCounted' }
  /** The year holds more applications than one read considers and this one was not among them. */
  | { kind: 'notWorkedOut' };

/** The small line under Duration, for all parts of one application together. */
export function takenNote(members: readonly LeaveHistoryMember[], taken: TakenInYear, year: number): TakenNote {
  const approved = members.filter((m) => m.status === 'approved');
  if (approved.length === 0) return { kind: 'notCounted' };
  const first = `${year}-01-01`, last = `${year}-12-31`;
  const inYear = approved.filter((m) => m.startDate <= last && m.endDate >= first);
  if (taken.more && inYear.some((m) => !taken.read.has(m.requestId))) return { kind: 'notWorkedOut' };
  const records = inYear.flatMap((m) => taken.records.get(m.requestId) ?? []);
  if (records.some((r) => r.future > 0) && records.every((r) => r.taken === 0)) return { kind: 'notYetTaken' };
  const amounts = addLeaveQuantities(records.map((r) => ({ unit: r.source.unit, amount: r.taken })));
  const crosses = approved.some((m) => m.startDate < first || m.endDate > last);
  return { kind: 'taken', amounts: amounts.length ? amounts : [{ unit: approved[0].unit, amount: 0 }], year: crosses ? year : null };
}

/** Days with the dates they fall on. `dates` is null when the working days have changed and the leave is not split by date. */
export type DatedAmount = { amounts: LeaveQuantity[]; dates: string[] | null };
export type ApplicationDays = {
  /** What was taken up to today, over the whole application. Not worked out: the read was cut before a part of it. */
  taken: DatedAmount | 'notCounted' | 'notWorkedOut';
  /** Approved dates still to come. */
  notYetTaken: DatedAmount | null;
  cancelled: { amounts: LeaveQuantity[]; periods: { from: string; to: string }[] } | null;
  /** The balances the days came off, with what each gave. Empty: nothing was deducted. */
  deductedFrom: (LeaveQuantity & { leaveType: string })[];
  notSplit: boolean;
  imported: boolean;
};

/** The open application's days: `records` are its own, over all of its dates (it can run over the end of a year), and `read`
 *  says which applications the read they come from had, and whether it was cut. */
export function applicationDays(parts: readonly LeaveHistoryPart[], records: readonly LeaveTakenRecord[], read: Pick<TakenInYear, 'read' | 'more'>): ApplicationDays {
  const approved = parts.filter((p) => p.status === 'approved'), cancelled = parts.filter((p) => p.status === 'cancelled');
  const notSplit = records.some((r) => r.source.notSplit);
  const dated = (days: 'takenDays' | 'futureDays', amount: 'taken' | 'future'): DatedAmount => ({
    amounts: addLeaveQuantities(records.map((r) => ({ unit: r.source.unit, amount: r[amount] }))),
    dates: notSplit ? null : [...new Set(records.flatMap((r) => r[days].map((d) => d.date)))].sort(),
  });
  const missing = read.more && approved.some((p) => !read.read.has(p.requestId));
  const future = records.some((r) => r.future > 0);
  const deducted = new Map<string, LeaveQuantity & { leaveType: string }>();
  for (const { source } of records) for (const b of source.balances) {
    const key = `${b.leaveTypeId}|${source.unit}`, before = deducted.get(key);
    deducted.set(key, { leaveType: b.leaveType, unit: source.unit, amount: round2((before?.amount ?? 0) + b.deducted) });
  }
  return {
    taken: approved.length === 0 ? 'notCounted' : missing ? 'notWorkedOut' : dated('takenDays', 'taken'),
    notYetTaken: future && !missing ? dated('futureDays', 'future') : null,
    // A request withdrawn before any decision had no days to cancel: its status says what happened.
    cancelled: cancelled.length === 0 || (approved.length === 0 && !cancelled.some((p) => p.charged || p.decidedAt !== null)) ? null : {
      amounts: addLeaveQuantities(cancelled.map((p) => ({ unit: p.unit, amount: p.days }))),
      periods: cancelled.map((p) => ({ from: p.startDate, to: p.endDate })),
    },
    deductedFrom: [...deducted.values()],
    notSplit,
    imported: parts.some((p) => p.importedHistory),
  };
}

// ─── Dates in words ──────────────────────────────────────────────────────────────────────────────────────────

/** An instant on the Malaysian clock, as the panel writes it: `21 Jul 2026, 09:05`. */
export const spacedDateTime = (at: string): string => formatDmyTime(at).replace(/-/g, ' ').replace(/ (\d{2}:\d{2})$/, ', $1');

const nextDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Dates as runs: two days in a row stay two dates, three or more become a period, so a long leave stays readable. */
export function datePeriods(dates: readonly string[]): { from: string; to: string }[] {
  const runs: string[][] = [];
  for (const date of [...new Set(dates)].sort()) {
    const run = runs.at(-1);
    if (run && nextDay(run.at(-1)!) === date) run.push(date);
    else runs.push([date]);
  }
  return runs.flatMap((run) => (run.length < 3 ? run.map((d) => ({ from: d, to: d })) : [{ from: run[0], to: run.at(-1)! }]));
}

/** `10 Aug, 11 Aug` when every date is in one year, else each with its year. `range` puts the two ends of a period in words. */
export function datesText(periods: readonly { from: string; to: string }[], range: (from: string, to: string) => string, withYear = false): string {
  const years = new Set(periods.flatMap((p) => [p.from.slice(0, 4), p.to.slice(0, 4)]));
  const say = (iso: string) => (withYear || years.size > 1 ? spacedDate(iso) : spacedDate(iso).replace(/ \d{4}$/, ''));
  return periods.map((p) => (p.from === p.to ? say(p.from) : range(say(p.from), say(p.to)))).join(', ');
}

// ─── The approval history ────────────────────────────────────────────────────────────────────────────────────

export type HistoryOutcome = 'approved' | 'rejected' | 'pending' | 'notReached';
export type HistoryEntryKind =
  | 'submitted'
  /** One approval level. */
  | 'level'
  /** The decision on an application that has no recorded levels. */
  | 'decision'
  /** A level decided before the employee changed the application: the levels started again after that. */
  | 'earlierLevel'
  | 'edited' | 'document'
  /** A request to cancel some or all dates, with what was decided about it. */
  | 'cancellation'
  | 'datesCancelled' | 'cancelledByHr' | 'withdrawn' | 'datesCorrected' | 'reminder'
  /** a57a182b — on Annual Leave: approved Sick Leave took some or all of its dates. */
  | 'replaced'
  /** a57a182b — on the leave that did: the Annual Leave it took dates from. */
  | 'replacedAnnual'
  /** An event this screen has no words for. Its stored name is never shown. */
  | 'other';
export type HistoryEntry = {
  kind: HistoryEntryKind;
  /** An instant, or a day alone where the hour is not known. Null: not recorded. */
  at: string | null;
  outcome: HistoryOutcome | null;
  /** 1 for the first level. */
  level: number | null;
  approverKind: string | null;
  /** Null: not recorded. `automatic`: the system did it, nobody. */
  who: string | null;
  automatic: boolean;
  actingMode: string | null;
  onBehalfOf: string | null;
  /** Set only when the parts of an Emergency Leave application did not go the same way. */
  leaveType: string | null;
  /** What the decision says: the reason of a rejection or, on an older approval on behalf of the approver, the note of whoever took it. */
  remark: string | null;
  /** The note of whoever decided on behalf of the approver, when the decision has a reason of its own next to it. */
  actingNote: string | null;
  /** Dates rejected one by one, with their reasons, under the decision they belong to. */
  rejectedDates: { date: string; reason: string | null }[];
  /** The dates a cancellation is about. */
  dates: string[];
  /** a57a182b — the other leave, on the two replacement entries. */
  replacement?: LeaveHistoryReplacement;
  /** What became of a request to cancel. Null while it waits. `closed`: HR cancelled the leave; `overtaken`: approved Sick Leave took
   *  dates of it (a57a182b). */
  decided: { outcome: 'approved' | 'rejected' | 'closed' | 'overtaken'; who: string | null; at: string | null; automatic: boolean;
    /** Only when it was decided on behalf of its approver (8c6b510b). */
    actingMode?: string; onBehalfOf?: string | null } | null;
};
export type ApprovalHistory = {
  entries: HistoryEntry[];
  /** The leave came from the previous system, which did not pass on its approval history. */
  imported: boolean;
};

const REQUEST = 'leave-request.';
/** Written together with another event that already tells the reader: a second entry would only repeat it. */
const COMPANIONS = new Set(['credit-dates.frozen', 'per-date.initialized', 'on-behalf-decided', 'split', 'approved', 'date.decided', 'returned-to-closed-year'].map((e) => REQUEST + e));
/** Written on an application for HR's holiday calendar (core/holidays.ts): nothing happened to the application itself. */
const NOT_ITS_HISTORY = new Set(['holiday.completeness.warned']);
const EVENT_KIND: Record<string, HistoryEntryKind> = {
  [`${REQUEST}edited`]: 'edited', [`${REQUEST}document.attached`]: 'document', [`${REQUEST}cancelled`]: 'datesCancelled',
  [`${REQUEST}admin-cancelled`]: 'cancelledByHr', [`${REQUEST}self-cancelled`]: 'withdrawn', [`${REQUEST}dates-corrected`]: 'datesCorrected',
  [`${REQUEST}escalation-due`]: 'reminder', [`${REQUEST}replaced`]: 'replaced',
};

const entry = (kind: HistoryEntryKind, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  kind, at: null, outcome: null, level: null, approverKind: null, who: null, automatic: false, actingMode: null, onBehalfOf: null, leaveType: null,
  remark: null, actingNote: null, rejectedDates: [], dates: [], decided: null, ...over,
});

/** Where an entry stands: its time, then the order things happen in within one instant. */
type Placed = { entry: HistoryEntry; at: string; rank: number };
/** After every instant: a level that is still waiting. */
const LAST = '~';
/** ISO instants, and LAST, by character code: a language's own order would put LAST before the digits. */
const inOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** One application's own approval: its first part, with every part a cancellation split from it. */
type Chain = { root: LeaveHistoryPart; parts: LeaveHistoryPart[] };

/** The parts by the application they belong to. Emergency Leave has one for each leave type; any other application has one. */
function chainsOf(details: LeaveHistoryDetails): Chain[] {
  const { parts, events, line } = details, byId = new Map(parts.map((p) => [p.requestId, p]));
  const from = new Map(events.flatMap((e) => (e.type === `${REQUEST}split` && e.splitFromId && byId.has(e.splitFromId) ? [[e.subjectId, e.splitFromId] as const] : [])));
  const rootOf = (id: string) => {
    for (const seen = new Set<string>(); from.has(id) && !seen.has(id);) { seen.add(id); id = from.get(id)!; }
    return byId.get(id)!;
  };
  if (!line.emergency) return [{ root: parts.find((p) => p.steps.length > 0) ?? rootOf(parts[0].requestId), parts }];
  const chains = new Map<string, Chain>();
  for (const part of parts) {
    const root = rootOf(part.requestId), chain = chains.get(root.requestId) ?? { root, parts: [] };
    chain.parts.push(part);
    chains.set(root.requestId, chain);
  }
  return [...chains.values()];
}

/** The dates rejected one by one: from the date-by-date decisions, or from the rejection that names each date. */
function rejectedDates(chain: Chain, event: LeaveHistoryEvent | undefined): HistoryEntry['rejectedDates'] {
  const given = new Map((event?.dateReasons ?? []).map((d) => [d.date, d.reason]));
  const recorded = chain.parts.flatMap((p) => p.dates).filter((d) => d.status === 'rejected').map((d) => ({ date: d.date, reason: d.reason ?? given.get(d.date) ?? null }));
  const all = recorded.length ? recorded : [...given].map(([date, reason]) => ({ date, reason }));
  // One reason for the whole application is the decision's own remark: repeating it for each date says nothing more.
  if (given.size === 0 && event?.remark && all.every((d) => d.reason === null || d.reason === event.remark)) return [];
  return all.sort((a, b) => inOrder(a.date, b.date));
}

/**
 * The words of a decision, from its own event. An approval has none, unless it was taken on behalf of the approver while Approve
 * on Behalf still asked for a note (before revision 2 of 8c6b510b). On an approval that note is the remark; next to the reason of a
 * rejection, or to dates with their own reasons, it stays a text of its own.
 */
function wordsOf(event: LeaveHistoryEvent | undefined, approved: boolean, byDate = false): Pick<HistoryEntry, 'remark' | 'actingNote'> {
  const remark = byDate ? null : event?.remark ?? null, note = event?.actingNote ?? null;
  return approved && !byDate && remark === null ? { remark: note, actingNote: null } : { remark, actingNote: note };
}

/** A chain's levels, or its one decision when no level was recorded, in order; and the earlier levels an edit replaced. */
function decisionsOf(chain: Chain, events: readonly LeaveHistoryEvent[], submittedAt: string): Placed[] {
  const { root } = chain, own = events.filter((e) => e.subjectId === root.requestId);
  const edited = own.findLastIndex((e) => e.type === `${REQUEST}edited`);
  const now = own.slice(edited + 1), pending = root.status === 'pending';
  const levelEvent = (e: LeaveHistoryEvent) => e.stepIndex !== null && (e.type === `${REQUEST}step.approved` || e.type === `${REQUEST}rejected`);
  const used = new Set<LeaveHistoryEvent>();
  const steps = [...root.steps].sort((a, b) => a.stepIndex - b.stepIndex);
  const lastDecided = steps.findLast((s) => s.status === 'approved' || s.status === 'rejected');
  /** Dates are decided one by one within one level: the last one decided, or the one that is still at it. */
  const datesUnder = lastDecided ?? steps.find((s) => s.status === 'pending');
  /** The step's own event says which level it is for. The approval of the whole application says none: it is the last level's. */
  const eventOf = (s: LeaveHistoryStep) => {
    const type = s.status === 'approved' ? 'step.approved' : s.status === 'rejected' ? 'rejected' : null;
    if (type === null) return undefined;
    return now.findLast((e) => e.type === REQUEST + type && e.stepIndex === s.stepIndex)
      ?? (s === lastDecided ? now.findLast((e) => e.type === REQUEST + s.status && e.stepIndex === null) : undefined);
  };
  let at = edited >= 0 && own[edited].at > submittedAt ? own[edited].at : submittedAt;
  const placed: Placed[] = [];
  for (const s of steps) {
    const event = eventOf(s), who = s.decidedBy ?? event?.actor ?? null, when = s.decidedAt ?? event?.at ?? null;
    if (event) used.add(event);
    const decided = s.status === 'approved' || s.status === 'rejected';
    const dates = s === datesUnder ? rejectedDates(chain, event) : [];
    if (when && when > at) at = when;
    placed.push({
      at: decided || !pending ? at : LAST, rank: 2,
      entry: entry('level', {
        at: decided ? when : null, level: s.stepIndex + 1, approverKind: s.approverKind, who: decided ? who : null, automatic: decided && who === null && event?.automatic === true,
        outcome: decided ? (s.status as 'approved' | 'rejected') : pending ? 'pending' : 'notReached',
        actingMode: s.actingMode, onBehalfOf: s.onBehalfOf, ...wordsOf(event, s.status === 'approved', dates.length > 0), rejectedDates: dates,
      }),
    });
  }
  if (steps.length === 0) {
    const event = now.findLast((e) => e.type === `${REQUEST}approved` || e.type === `${REQUEST}rejected`);
    const { decision } = root, when = decision.at ?? event?.at ?? null, who = decision.by ?? event?.actor ?? null;
    if (event) used.add(event);
    // A cancelled leave was approved first when a decision is recorded for it; one withdrawn before any decision was not.
    const outcome: HistoryOutcome | null = pending ? 'pending' : root.status === 'rejected' ? 'rejected' : root.status === 'approved' || when !== null || root.charged ? 'approved' : null;
    if (outcome !== null && !(root.importedHistory && when === null)) {
      const dates = rejectedDates(chain, event);
      if (when && when > at) at = when;
      placed.push({
        at: pending ? LAST : at, rank: 2,
        entry: entry('decision', {
          // The previous system passed on the day it was decided, not the hour.
          at: root.importedHistory && when !== null ? todayInKualaLumpur(new Date(when)) : when, outcome, who: pending ? null : who, automatic: !pending && who === null && event?.automatic === true, actingMode: decision.actingMode, onBehalfOf: decision.onBehalfOf,
          ...wordsOf(event, outcome === 'approved', dates.length > 0), rejectedDates: dates,
        }),
      });
    }
  }
  own.forEach((e, i) => {
    if (!levelEvent(e) || used.has(e)) return;
    placed.push({
      at: e.at, rank: 2,
      entry: entry(i < edited ? 'earlierLevel' : 'level', {
        at: e.at, level: e.stepIndex! + 1, approverKind: e.approverKind, who: e.actor, automatic: e.automatic,
        outcome: e.type === `${REQUEST}rejected` ? 'rejected' : 'approved', ...wordsOf(e, e.type !== `${REQUEST}rejected`),
      }),
    });
  });
  return placed;
}

function cancellationEntry(c: LeaveHistoryCancellation, events: readonly LeaveHistoryEvent[]): HistoryEntry {
  const of = (type: string) => events.findLast((e) => e.subjectId === c.id && e.type === `leave-cancellation.${type}`);
  const requested = of('requested'), overtaken = c.status === 'rejected' ? of('overtaken') : undefined;
  const decision = overtaken ?? (c.status === 'approved' ? of('approved') : c.status === 'rejected' ? of('rejected') : undefined);
  const who = c.decidedBy ?? decision?.actor ?? null;
  return entry('cancellation', {
    at: c.requestedAt, who: requested?.actor ?? null, automatic: requested?.automatic === true, dates: c.dates, remark: c.reason, actingNote: decision?.actingNote ?? null,
    decided: c.status === 'approved' || c.status === 'rejected'
      ? { outcome: overtaken ? 'overtaken' : decision?.superseded ? 'closed' : c.status, who, at: c.decidedAt ?? decision?.at ?? null, automatic: who === null && decision?.automatic === true,
        ...(c.actingMode ? { actingMode: c.actingMode, onBehalfOf: c.onBehalfOf ?? null } : {}) } : null,
  });
}

/** The form sends its documents right after the application itself, as events of their own. */
const SENT_WITH_MS = 5 * 60_000;

/** What makes two parts' entries the same thing to a reader: everything the panel prints, at the minute it prints. */
const signature = (e: HistoryEntry) =>
  JSON.stringify(e, (key, value: unknown) => (key === 'leaveType' ? undefined : key === 'at' && typeof value === 'string' ? value.slice(0, 16) : value));

/**
 * The approval history of one application, oldest first: when it was submitted, one entry for each approval level with who
 * decided it and what they wrote, and every later change. A level that nobody reached on a finished application says so.
 *
 * WHO: the approver recorded on the level, then the login recorded on it, then the login of the level's own event. That event is
 * found by the application and the level it names, after the last change of the application (a change starts the levels again).
 */
export function approvalHistory(details: LeaveHistoryDetails): ApprovalHistory {
  const { events, cancellations } = details, chains = chainsOf(details);
  const groupEvent = events.find((e) => e.type === `${REQUEST}emergency.submitted`);
  const placed: Placed[] = [];
  const perChain = chains.map((chain) => {
    const { root } = chain, mine = new Set(chain.parts.map((p) => p.requestId)), out: Placed[] = [];
    const sent = groupEvent ?? events.find((e) => e.subjectId === root.requestId && e.type === `${REQUEST}submitted`);
    const at = sent?.at ?? root.submittedAt;
    if (sent || !root.importedHistory) out.push({ at, rank: 0, entry: entry('submitted', { at, who: sent?.actor ?? root.submittedBy, automatic: sent?.automatic === true }) });
    out.push(...decisionsOf(chain, events, at));
    const cancelled = cancellations.filter((c) => mine.has(c.requestId));
    const approvals = cancelled.filter((c) => c.status === 'approved'), approvalEvents = events.filter((e) => e.type === 'leave-cancellation.approved' && approvals.some((c) => c.id === e.subjectId));
    for (const c of cancelled) out.push({ at: c.requestedAt, rank: 3, entry: cancellationEntry(c, events) });
    const replacedIds = new Set(events.flatMap((e) => (e.type === `${REQUEST}replaced` ? e.cancelledIds : [])));
    let sentAt: string | null = null;
    for (const e of events) {
      if (!mine.has(e.subjectId)) continue;
      // a57a182b — one entry for each Annual Leave application whose dates this approval took.
      if (e.type === `${REQUEST}approved`) for (const replacement of e.replacements ?? []) out.push({ at: e.at, rank: 3, entry: entry('replacedAnnual', { at: e.at, automatic: true, dates: replacement.dates, replacement }) });
      if (e.type === `${REQUEST}submitted`) { sentAt = e.at; continue; }
      // The replacement's own entry says which dates went, and why.
      if (e.type === `${REQUEST}cancelled` && replacedIds.has(e.subjectId)) continue;
      // The approved request to cancel already says which dates went and why.
      if (e.type === `${REQUEST}cancelled` && (approvalEvents.some((a) => a.cancelledIds.includes(e.subjectId)) || (e.cancelDate !== null && approvals.some((c) => c.dates.includes(e.cancelDate!))))) continue;
      if (COMPANIONS.has(e.type) || NOT_ITS_HISTORY.has(e.type) || e.type === `${REQUEST}step.approved` || e.type === `${REQUEST}rejected`) continue;
      // Documents sent with the application are part of sending it. Application Details lists every one.
      if (e.type === `${REQUEST}document.attached` && sentAt !== null && Date.parse(e.at) - Date.parse(sentAt) < SENT_WITH_MS) continue;
      const kind = EVENT_KIND[e.type] ?? 'other';
      out.push({ at: e.at, rank: kind === 'edited' || kind === 'document' ? 1 : 3, entry: entry(kind, {
        at: e.at, who: e.actor, automatic: e.automatic, remark: e.reason ?? e.remark, dates: kind === 'datesCancelled' && e.cancelDate ? [e.cancelDate] : [],
        ...(kind === 'replaced' && e.replacements?.[0] ? { dates: e.replacements[0].dates, replacement: e.replacements[0] } : {}),
      }) });
    }
    return out;
  });
  if (perChain.length === 1) placed.push(...perChain[0]);
  else {
    // Emergency Leave: what happened to every leave type alike is said once; anything else names its leave type.
    const everywhere = new Set(perChain[0].map((p) => signature(p.entry)).filter((s) => perChain.every((chain) => chain.some((p) => signature(p.entry) === s))));
    const said = new Set<string>();
    perChain.forEach((chain, i) => chain.forEach((p) => {
      const s = signature(p.entry);
      if (!everywhere.has(s)) placed.push({ ...p, entry: { ...p.entry, leaveType: chains[i].root.leaveType } });
      else if (!said.has(s)) { said.add(s); placed.push(p); }
    }));
  }
  return {
    entries: placed.map((p, i) => ({ ...p, i })).sort((a, b) => inOrder(a.at, b.at) || a.rank - b.rank || a.i - b.i).map((p) => p.entry),
    imported: details.parts.some((p) => p.importedHistory),
  };
}
