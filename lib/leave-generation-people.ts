/**
 * fed8129b — GENERATE ENTITLEMENT, EMPLOYEE BY EMPLOYEE: one row each, and why. View Results and the log build them from what the
 * run stored; both come through here, so the same employee reads the same in each.
 *
 * Nothing here decides entitlement or a status (`generationPersonStatus`). A reason is a CODE with its facts; the words are the
 * screen's, in six languages, and the log's, in English like the rest of that file.
 *
 * SAFE IN THE BROWSER, like lib/leave-generation-results.ts, for the same readers.
 */
import type { LeaveGenerationRunResults } from '../core/leave-generation';
import { formatDmy } from './date-display';
import { formatDays } from './day-format';
import {
  GENERATION_NOT_GRANTED_REASONS,
  GENERATION_REASON_DETAILS,
  generationFailureReason,
  generationPersonStatus,
  type GenerationFailedReason,
  type GenerationPersonStatus,
  type GenerationReasonDetail,
} from './leave-generation-status';
import { NOT_INCLUDED_REASONS, type GenerationFixLink, type NotIncludedReason } from './leave-generation-results';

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
  /** 470dbc9d — a reason about an entitlement table: which one, and what about it. */
  detail?: GenerationReasonDetail;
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
};

/** 470dbc9d — one employee and leave type a run failed for, as the list prints it. `leaveTypeId` null: the reason is about the
 *  employee, whatever the leave type. */
export type GenerationFailedRow = {
  employmentId: string;
  name: string;
  employeeCode: string | null;
  leaveTypeId: string | null;
  leaveTypeName: string | null;
  reason: GenerationFailedReason;
  /** Which table, and what about it. Null: the run kept none. */
  detail: GenerationReasonDetail | null;
};

/** 470dbc9d — one employee of the list in step 2: who is selected, as at today, and nothing about what the run will do for them. */
export type GenerationSelectedRow = {
  employmentId: string;
  name: string;
  employeeCode: string | null;
  company: string;
  department: string | null;
  position: string | null;
};

/** What the ledger and the audit log add to a reason. */
export type GenerationWhyFacts = {
  /** By `employmentId|leaveTypeId`: what somebody holds for the year. */
  held?: ReadonlyMap<string, { days: number; on: string; parts: boolean }>;
  /** By employment: the correction that waits for HR. */
  corrected?: ReadonlyMap<string, { on: string; fields: readonly string[] }>;
};

const place = (code: string): number =>
  (GENERATION_REASON_DETAILS as readonly string[]).includes(code) ? 0 : (GENERATION_NOT_GRANTED_REASONS as readonly string[]).indexOf(code);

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

/** The page where HR puts a reason right. */
const FIX: Readonly<Record<string, GenerationFixLink>> = {
  no_tables: 'entitlementTables',
  no_table: 'entitlementTables',
  no_tier: 'entitlementTables',
  zero_days: 'entitlementTables',
  table_later: 'leaveAdjustments',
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
  no_tables: { type: true }, no_table: { type: true }, table_later: { type: false }, no_tier: { type: false }, zero_days: { type: true },
  added: { type: true },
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
export function whySentence(why: GenerationWhy): { key: GenerationWhySentence; namesType: boolean; fix: GenerationFixLink | null } {
  const key = ((): GenerationWhySentence => {
    switch (why.code) {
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
    ...detailValues(why.detail ?? null),
  };
}

/** 470dbc9d — the facts of a reason about a table. `on` is the day the entitlement was worked out for. */
export const detailValues = (d: GenerationReasonDetail | null): Record<string, string | number> =>
  d === null ? {} : { table: d.tableName ?? '', years: d.years ?? 0, start: d.fromYears ?? 0, date: formatDmy(d.on) };

/** One stored line of a run: the days it gave, and what it came to. */
type StoredLine = { outcome: string; days: string | number; earnedDays: string | number | null };
export const storedDays = (i: StoredLine): number => (i.outcome === 'granted' ? Number(i.days) : 0) + Number(i.earnedDays ?? 0);
/** Read from the line alone (`storedOutcome`): the settings of today have no say in what a past run did. */
export function storedVerdict(i: StoredLine & { failure: string | null }): string {
  if (i.failure) return generationFailureReason(i.failure) ?? 'engine_error';
  if (storedDays(i) > 0) return 'added';
  return i.outcome === 'granted' || i.outcome === 'already_open' || i.earnedDays !== null ? 'up_to_date' : i.outcome;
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
