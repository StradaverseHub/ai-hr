/**
 * fed8129b — GENERATE ENTITLEMENT, EMPLOYEE BY EMPLOYEE: one row each, and why. Step 3 builds its rows from the rehearsal, View
 * Results and the log from what the run stored; all of them come through here, so the same employee reads the same everywhere.
 *
 * Nothing here decides entitlement or a status (`generationPersonStatus`). A reason is a CODE with its facts; the words are the
 * screen's, in six languages, and the log's, in English like the rest of that file.
 *
 * SAFE IN THE BROWSER, like lib/leave-generation-results.ts, for the same readers.
 */
import type { LeaveGenerationResult, LeaveGenerationRunResults } from '../core/leave-generation';
import { formatDmy } from './date-display';
import { formatDays } from './day-format';
import { GENERATION_NOT_GRANTED_REASONS, generationFailureReason, generationPersonStatus, type GenerationPersonStatus } from './leave-generation-status';
import {
  NOT_INCLUDED_REASONS,
  generationLineReason,
  generationLineVerdict,
  type GenerationFigureLine,
  type GenerationFixLink,
  type GenerationSummaryLine,
  type NotIncludedReason,
} from './leave-generation-results';

/** Employees on a page, in every list of them. */
export const GENERATION_PEOPLE_PAGE = 25;

/** Why one leave type came to what it did, or, without a leave type, why the employee was left out. */
export type GenerationWhy = {
  leaveTypeId: string | null;
  leaveTypeName: string | null;
  /** `generationLineVerdict`, or a `NotIncludedReason`. */
  code: string;
  /** 'added': the days this run gives. 'up_to_date': the days they hold for the year. */
  days?: number;
  /** 'up_to_date': the day they were given, or the last of several. A correction: the day it counts from. */
  on?: string;
  /** 'up_to_date': given in more than one part. */
  parts?: boolean;
  /** 'added': they hold days of it already, and this run gives the rest. */
  more?: boolean;
  /** A correction: what was corrected, of `INFORMATION_LEAVE_FIELDS`. Empty when the event names no field. */
  fields?: string[];
  /** The employment's two dates, where the reason names them. */
  hiredOn?: string;
  terminatedOn?: string | null;
};

/** One employee, as the list prints them. */
export type GenerationPersonRow = {
  employmentId: string;
  name: string;
  employeeCode: string | null;
  /** The position they hold today. */
  position: string | null;
  status: GenerationPersonStatus;
  /** The days this run gives. Null: none. */
  days: number | null;
  /** What decided the status comes first; then the other leave types, by name. */
  why: GenerationWhy[];
  /** The rehearsal only: how the figures come about (a4c7243d, 790f6fbc), and the entitlement rule (6e9a126e). */
  lines?: GenerationFigureLine[];
  summary?: GenerationSummaryLine[];
  decidedBy?: Omit<LeaveGenerationResult['decidedBy'][number], 'employmentId'>;
};

/** What the ledger and the audit log add to a reason. */
export type GenerationWhyFacts = {
  /** By `employmentId|leaveTypeId`: what somebody holds for the year. */
  held?: ReadonlyMap<string, { days: number; on: string; parts: boolean }>;
  /** By employment: the correction that waits for HR. */
  corrected?: ReadonlyMap<string, { on: string; fields: readonly string[] }>;
};

const place = (code: string): number => (GENERATION_NOT_GRANTED_REASONS as readonly string[]).indexOf(code);

/** The reason that decided the status first, then what HR can act on first, then by name. */
export function orderWhy(status: GenerationPersonStatus, why: readonly GenerationWhy[]): GenerationWhy[] {
  const decided = (w: GenerationWhy) => (w.leaveTypeId === null || generationPersonStatus([w.code]) === status ? 0 : 1);
  return [...why].sort((a, b) => decided(a) - decided(b) || place(a.code) - place(b.code) || (a.leaveTypeName ?? '').localeCompare(b.leaveTypeName ?? ''));
}

/** Somebody the run never handed to the engine, in one reason. */
export function leftOutWhy(
  reason: NotIncludedReason,
  e: { employmentId: string; hiredOn: string; terminatedOn: string | null },
  corrected?: GenerationWhyFacts['corrected'],
): GenerationWhy {
  const none = { leaveTypeId: null, leaveTypeName: null, code: reason };
  if (reason !== 'information_correction_review') return { ...none, hiredOn: e.hiredOn, terminatedOn: e.terminatedOn };
  const correction = corrected?.get(e.employmentId);
  return correction ? { ...none, on: correction.on, fields: [...correction.fields] } : none;
}

const byTypeName = (a: { leaveTypeName: string }, b: { leaveTypeName: string }) => a.leaveTypeName.localeCompare(b.leaveTypeName);

/** The rows of a rehearsal, in the order of its employees. */
export function rehearsalRows(res: Pick<LeaveGenerationResult, 'employees' | 'lines' | 'decidedBy'>, facts: GenerationWhyFacts = {}): GenerationPersonRow[] {
  const linesOf = new Map<string, LeaveGenerationResult['lines']>();
  for (const l of res.lines) {
    const mine = linesOf.get(l.employmentId);
    if (mine) mine.push(l);
    else linesOf.set(l.employmentId, [l]);
  }
  const ruleOf = new Map(res.decidedBy.map(({ employmentId, ...rule }) => [employmentId, rule]));
  return res.employees.map((e) => {
    const lines = linesOf.get(e.employmentId) ?? [];
    const why = e.notIncluded
      ? [leftOutWhy(e.notIncluded.reason, { employmentId: e.employmentId, ...e.notIncluded }, facts.corrected)]
      : lines.map((l): GenerationWhy => {
          const code = generationLineVerdict(l);
          const held = facts.held?.get(`${l.employmentId}|${l.leaveTypeId}`);
          const about = { leaveTypeId: l.leaveTypeId, leaveTypeName: l.leaveTypeName };
          if (l.joinedAfterMonth && !l.failure) return { ...about, code: 'joined_after_month', on: l.joinedAfterMonth };
          if (code === 'added') return { ...about, code, days: l.summary?.additional ?? l.days, ...((l.summary?.existing ?? 0) > 0 ? { more: true } : {}) };
          return { ...about, code, ...(code === 'up_to_date' ? held : {}) };
        });
    const decidedBy = ruleOf.get(e.employmentId);
    return {
      employmentId: e.employmentId,
      name: e.name,
      employeeCode: e.employeeCode,
      position: e.position,
      status: e.person,
      days: e.days > 0 ? e.days : null,
      why: orderWhy(e.person, why),
      lines: lines
        .flatMap((l) => (l.figures ? [{ leaveTypeId: l.leaveTypeId, leaveTypeName: l.leaveTypeName, reason: generationLineReason(l), figures: l.figures }] : []))
        .sort(byTypeName),
      summary: lines.flatMap((l) => (l.summary ? [{ leaveTypeId: l.leaveTypeId, leaveTypeName: l.leaveTypeName, summary: l.summary }] : [])).sort(byTypeName),
      ...(decidedBy ? { decidedBy } : {}),
    };
  });
}

/** The page where HR puts a reason right. */
const FIX: Readonly<Record<string, GenerationFixLink>> = {
  no_band: 'entitlementTables',
  no_entitlement: 'entitlementTables',
  no_leave_type: 'entitlementTables',
  not_eligible: 'leaveTypes',
  follows_replacement_credit: 'leaveTypes',
  unconfigured_method: 'leaveTypes',
  information_correction_review: 'leaveAdjustments',
  information_correction: 'leaveAdjustments',
};

/** Every sentence a reason can be: the keys of `admin.leaveGenerate.why`. Where `type` is true the sentence names the leave type
 *  itself; with several leave types the screen puts the name before the others. */
export const GENERATION_WHY_SENTENCES = {
  ready: { type: true }, readyMore: { type: true }, added: { type: true },
  grantedOn: { type: false }, grantedLast: { type: false }, upToDate: { type: false },
  no_band: { type: true }, prorated_to_zero: { type: true }, joined_after_month: { type: false },
  unconfigured_method: { type: true }, earned_method: { type: true }, frozen: { type: true }, pack_blocked: { type: false },
  not_eligible: { type: true }, follows_replacement_credit: { type: true }, no_balance: { type: true },
  corrected: { type: false }, correctedNoField: { type: false }, correctedUnknown: { type: false },
  timeout: { type: false }, access_lost: { type: false }, engine_error: { type: false },
  joined_after_year: { type: false }, left_before_year: { type: false }, not_started_yet: { type: false },
  joined_and_left_in_year: { type: false }, no_leave_type: { type: false }, not_reached: { type: false },
} as const satisfies Record<string, { type: boolean }>;
export type GenerationWhySentence = keyof typeof GENERATION_WHY_SENTENCES;

/** What the reason says, as a sentence and its facts; the caller writes the dates, the numbers and the names of the fields. */
export function whySentence(why: GenerationWhy, done: boolean): { key: GenerationWhySentence; namesType: boolean; fix: GenerationFixLink | null } {
  const key = ((): GenerationWhySentence => {
    switch (why.code) {
      case 'added':
        return done ? 'added' : why.more ? 'readyMore' : 'ready';
      case 'up_to_date':
      case 'already_open':
        return why.on === undefined || !why.days ? 'upToDate' : why.parts ? 'grantedLast' : 'grantedOn';
      case 'information_correction':
      case 'information_correction_review':
        return why.on === undefined ? 'correctedUnknown' : why.fields?.length ? 'corrected' : 'correctedNoField';
      case 'no_entitlement':
        return 'no_band';
      default:
        return Object.hasOwn(GENERATION_WHY_SENTENCES, why.code) ? (why.code as GenerationWhySentence) : 'not_reached';
    }
  })();
  return { key, namesType: GENERATION_WHY_SENTENCES[key].type, fix: FIX[why.code] ?? null };
}

/** The facts of a sentence, as every reader writes them: dates and days through the house formatters. `fields` are the caller's own
 *  words for the corrected fields. */
export function whyValues(why: GenerationWhy, p: { year: number; fields: readonly string[] }): Record<string, string | number> {
  return {
    type: why.leaveTypeName ?? '',
    year: p.year,
    days: formatDays(why.days),
    count: why.fields ? p.fields.length : (why.days ?? 0),
    fields: p.fields.join(', '),
    // The day somebody left is the one that explains `left_before_year`; every other sentence with one date is about joining.
    date: formatDmy(why.on ?? (why.code === 'left_before_year' ? why.terminatedOn : why.hiredOn)),
    from: formatDmy(why.hiredOn),
    to: formatDmy(why.terminatedOn),
  };
}

/** One stored line of a run: the days it gave, and what it came to. */
type StoredLine = { outcome: string; days: string | number; earnedDays: string | number | null };
export const storedDays = (i: StoredLine): number => (i.outcome === 'granted' ? Number(i.days) : 0) + Number(i.earnedDays ?? 0);
export function storedVerdict(i: StoredLine & { failure: string | null; /** Whether the leave type's earning method is in use. */ methodInUse: boolean }): string {
  if (i.failure) return generationFailureReason(i.failure) ?? 'engine_error';
  if (storedDays(i) > 0) return 'added';
  if (i.outcome === 'granted' || i.outcome === 'already_open' || i.earnedDays !== null) return 'up_to_date';
  return i.outcome === 'earned_method' && !i.methodInUse ? 'unconfigured_method' : i.outcome;
}

export const isNotIncluded = (code: string): code is NotIncludedReason => (NOT_INCLUDED_REASONS as readonly string[]).includes(code);

/**
 * Who a run did not grant, for one that kept only its lines (made before fed8129b): the same rows, from the outcomes as they were
 * stored. An outcome of the engine says why nothing was due; the rule for the status is the one of today.
 */
export function olderRunRows(employees: LeaveGenerationRunResults['employees']): GenerationPersonRow[] {
  return employees.map((e) => {
    const why = e.lines.map((l): GenerationWhy => ({
      leaveTypeId: l.leaveTypeId, leaveTypeName: l.leaveTypeName, code: l.earnedMethodNotAnnualLeave ? 'unconfigured_method' : l.outcome,
    }));
    const status = generationPersonStatus(why.map((w) => w.code));
    return { employmentId: e.employmentId, name: e.name, employeeCode: e.employeeCode, position: null, status, days: null, why: orderWhy(status, why) };
  });
}
