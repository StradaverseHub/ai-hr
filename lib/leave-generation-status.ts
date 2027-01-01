/**
 * a90db304 — HOW A GENERATE ENTITLEMENT RUN ENDED, for manual and automatic runs alike.
 *
 * Three facts live here and nowhere else: the status of a run, the reason codes a failure may carry, and the shape of the
 * summary a run stores for each leave type. Nothing here decides entitlement.
 *
 * DEPENDENCY-FREE, so the services, the screen and a plain unit test read the same rule.
 */

export type GenerationExecutionType = 'manual' | 'scheduler';
export type GenerationEmployeeGroup = 'existing' | 'new_joiner';

/** 'running' is an automatic run that has not finished. */
export const GENERATION_RUN_STATUSES = ['running', 'completed', 'partial', 'failed'] as const;
export type GenerationRunStatus = (typeof GENERATION_RUN_STATUSES)[number];

/**
 * Why an employee, or a whole run, failed. A CODE: the database takes nothing else in these columns (11070), so an error's own
 * text, which may hold database words or a name, cannot reach the record. The words are the screen's, in six languages.
 *   information_correction  a correction to the employee's record waits for HR's review (the engines' own guard).
 *   timeout                 the database stopped the statement, or the records kept changing while it ran.
 *   access_lost             the person who started a manual run may no longer make it.
 *   engine_error            anything else. The run's reference finds it in the server log.
 */
export const GENERATION_FAILURE_REASONS = ['information_correction', 'timeout', 'access_lost', 'engine_error'] as const;
export type GenerationFailureReason = (typeof GENERATION_FAILURE_REASONS)[number];

/** A stored code as this version knows it; one written by a later version reads as the general reason. */
export function generationFailureReason(stored: string | null | undefined): GenerationFailureReason | null {
  if (stored == null) return null;
  return (GENERATION_FAILURE_REASONS as readonly string[]).includes(stored) ? (stored as GenerationFailureReason) : 'engine_error';
}

/** The employees a run reached. The three never overlap, so together they are Employees Processed. */
export type GenerationEmployeeCounts = { successful: number; notGranted: number; failed: number };

export const employeesProcessed = (n: GenerationEmployeeCounts): number => n.successful + n.notGranted + n.failed;

/**
 * THE STATUS RULE (plan change 4). `processed`: at least one employee came through for one leave type. `error`: something went
 * wrong for an employee, or an error ended the run or a part of it.
 *   failed     an error, and nothing was processed: the run stopped before the first employee, or everybody failed for everything.
 *   partial    an error, and the rest was processed: the other employees, or the year was opened and the earned part failed.
 *   completed  no error. An employee who is not granted is not a failure (D1).
 */
export function generationRunStatus({ processed, error }: { processed: boolean; error: boolean }): Exclude<GenerationRunStatus, 'running'> {
  if (!error) return 'completed';
  return processed ? 'partial' : 'failed';
}

/** What one leave type came to in one run. Each employee the run reached for the type is in exactly one of the four counts. */
export type GenerationTypeTotals = {
  leaveTypeId: string;
  /** Employees who got days in this run, and the days. */
  added: number;
  days: number;
  upToDate: number;
  /** Employees by reason (`GenerationNotGrantedReason`). */
  notGranted: Record<string, number>;
  failed: number;
};
/** The `summary` a run stores (11070). `notGranted` here counts an employee ONCE, under one reason; the types count each pair.
 *  `people` (fed8129b) is absent for a run made before it was kept: the screen says so, and never works it out afterwards. */
export type LeaveGenerationRunTotals = { v: 1; types: GenerationTypeTotals[]; notGranted: Record<string, number>; people?: GenerationStoredPeople };

/**
 * Why no entitlement is due. The generation engine's own verdicts, plus the zero it names under a `no_entitlement`: too late a
 * joiner ('prorated_to_zero'). Its other detail, 'no_band', is no table or no row of one for the employee, which is what
 * 'no_entitlement' says. In the order the one reason of an employee with several is chosen: what HR can act on first.
 */
export const GENERATION_NOT_GRANTED_REASONS = [
  'no_entitlement', 'prorated_to_zero', 'unconfigured_method', 'earned_method', 'frozen', 'pack_blocked', 'not_eligible',
  'follows_replacement_credit', 'no_balance',
] as const;
export type GenerationNotGrantedReason = (typeof GENERATION_NOT_GRANTED_REASONS)[number];

export function notGrantedReason(stored: string): GenerationNotGrantedReason {
  return (GENERATION_NOT_GRANTED_REASONS as readonly string[]).includes(stored) ? (stored as GenerationNotGrantedReason) : 'no_entitlement';
}

/** One employee and leave type, as a run left it. */
export type GenerationPairResult = {
  employmentId: string;
  leaveTypeId: string;
  result: 'added' | 'up_to_date' | 'not_granted' | 'failed';
  /** 'added' only. */
  days?: number;
  /** 'not_granted' only. */
  reason?: string;
};

const round2 = (n: number): number => Math.round(n * 100) / 100;
const rank = (reason: string): number => (GENERATION_NOT_GRANTED_REASONS as readonly string[]).indexOf(notGrantedReason(reason));

/**
 * A run counted from its pairs, once: the employees (failed if any pair failed, else successful if any has its leave, else not
 * granted) and the leave types. Manual and automatic runs both come through here, so the list, View Results and the log agree.
 */
export function countGenerationPairs(pairs: Iterable<GenerationPairResult>): { counts: GenerationEmployeeCounts; totals: LeaveGenerationRunTotals; processed: boolean } {
  const employees = new Map<string, { failed: boolean; has: boolean; reason: string | null }>();
  const types = new Map<string, GenerationTypeTotals>();
  let processed = false;
  for (const p of pairs) {
    const e = employees.get(p.employmentId) ?? { failed: false, has: false, reason: null };
    const t = types.get(p.leaveTypeId) ?? { leaveTypeId: p.leaveTypeId, added: 0, days: 0, upToDate: 0, notGranted: {}, failed: 0 };
    employees.set(p.employmentId, e);
    types.set(p.leaveTypeId, t);
    if (p.result !== 'failed') processed = true;
    if (p.result === 'failed') {
      e.failed = true;
      t.failed += 1;
    } else if (p.result === 'not_granted') {
      const reason = notGrantedReason(p.reason ?? '');
      if (e.reason === null || rank(reason) < rank(e.reason)) e.reason = reason;
      t.notGranted[reason] = (t.notGranted[reason] ?? 0) + 1;
    } else {
      e.has = true;
      if (p.result === 'added') {
        t.added += 1;
        t.days = round2(t.days + (p.days ?? 0));
      } else t.upToDate += 1;
    }
  }
  const counts: GenerationEmployeeCounts = { successful: 0, notGranted: 0, failed: 0 };
  const notGranted: Record<string, number> = {};
  for (const e of employees.values()) {
    if (e.failed) counts.failed += 1;
    else if (e.has) counts.successful += 1;
    else {
      counts.notGranted += 1;
      const reason = e.reason ?? 'no_entitlement';
      notGranted[reason] = (notGranted[reason] ?? 0) + 1;
    }
  }
  return { counts, processed, totals: { v: 1, types: [...types.values()].sort((a, b) => a.leaveTypeId.localeCompare(b.leaveTypeId)), notGranted } };
}

/**
 * fed8129b — WHAT A RUN DOES FOR ONE EMPLOYEE, in four words. Step 3, the result, the History Log, View Results and the
 * log all read it from here, for manual and automatic runs alike.
 *   ready         new entitlement is given for at least one leave type.
 *   granted       nothing is added: they already hold what is due.
 *   not_eligible  a rule leaves them out: no table covers them, the balance is frozen, or they are outside the type's eligibility.
 *   needs_review  HR has something to put right first: a correction to review, no earning method, no active country rules, or a
 *                 calculation that failed.
 */
export const GENERATION_PERSON_STATUSES = ['ready', 'granted', 'not_eligible', 'needs_review'] as const;
export type GenerationPersonStatus = (typeof GENERATION_PERSON_STATUSES)[number];

const FAILED_VERDICTS: ReadonlySet<string> = new Set(GENERATION_FAILURE_REASONS);
const REVIEW_VERDICTS: ReadonlySet<string> = new Set(['unconfigured_method', 'pack_blocked']);

/**
 * THE RULE, over what the run came to for each of the employee's leave types: 'added', 'up_to_date', why nothing is due
 * (`GenerationNotGrantedReason`) or why it failed (`GenerationFailureReason`). An employee is counted ONCE (D5): Ready to Generate
 * if any leave type is still missing. A failure comes first, as in `countGenerationPairs`, so a run never reads as finished for
 * somebody it failed for; that also keeps Successful equal to ready plus granted.
 */
export function generationPersonStatus(verdicts: Iterable<string>): GenerationPersonStatus {
  const seen = new Set(verdicts);
  const any = (codes: ReadonlySet<string>) => [...seen].some((code) => codes.has(code));
  if (any(FAILED_VERDICTS)) return 'needs_review';
  if (seen.has('added')) return 'ready';
  if (seen.has('up_to_date')) return 'granted';
  return any(REVIEW_VERDICTS) ? 'needs_review' : 'not_eligible';
}

/** The four counts of employees. `total` is always their sum. */
export type GenerationPeople = { total: number; ready: number; granted: number; notEligible: number; needsReview: number };
const COUNT_OF = { ready: 'ready', granted: 'granted', not_eligible: 'notEligible', needs_review: 'needsReview' } as const satisfies Record<GenerationPersonStatus, keyof GenerationPeople>;
export const peopleInStatus = (people: GenerationPeople, status: GenerationPersonStatus): number => people[COUNT_OF[status]];

export function countPeople(statuses: Iterable<GenerationPersonStatus>): GenerationPeople {
  const n: GenerationPeople = { total: 0, ready: 0, granted: 0, notEligible: 0, needsReview: 0 };
  for (const status of statuses) {
    n.total += 1;
    n[COUNT_OF[status]] += 1;
  }
  return n;
}

/** Each employee of these pairs, with their status. */
export function generationPairStatuses(pairs: Iterable<GenerationPairResult>): Map<string, GenerationPersonStatus> {
  const verdicts = new Map<string, Set<string>>();
  for (const p of pairs) {
    const seen = verdicts.get(p.employmentId) ?? new Set<string>();
    seen.add(p.result === 'not_granted' ? notGrantedReason(p.reason ?? '') : p.result === 'failed' ? 'engine_error' : p.result);
    verdicts.set(p.employmentId, seen);
  }
  return new Map([...verdicts].map(([id, seen]) => [id, generationPersonStatus(seen)]));
}

/**
 * What a run keeps of it, in its `summary`. A manual run also keeps `statuses`, one letter for each employee who has a line in the
 * run, in the order of their ids, so View Results can filter and turn pages without deciding anything again; and `companies`, the
 * counts of each company, because an administrator of some companies is shown theirs only.
 */
export type GenerationStoredPeople = GenerationPeople & { statuses?: string; results?: GenerationResults; companies?: Record<string, GenerationCompanyCounts> };
/** ready, granted, not eligible, needs review; then the record's own three: successful, not granted, failed. 470dbc9d adds the
 *  results: given, already there, failed, not applicable. A run made before it has the first seven. */
export type GenerationCompanyCounts = [number, number, number, number, number, number, number, ...number[]];

/**
 * 470dbc9d — WHAT STANDS BEHIND 'no_entitlement', the engine's one word for "this leave type gives them 0 days". The engine says it
 * on the branch that decided it (core/leave.ts), a run keeps it with the line, and nobody works it out afterwards:
 *   no_tables    the leave type has no entitlement table in force on that day, for anybody.
 *   no_table     it has tables, and none of them holds the employee.
 *   table_later  as no_table, and by the day of the run a table does hold them: they were put into it after `on`.
 *   no_tier      their table starts at more completed years of service than they have.
 *   zero_days    the tier of their table gives 0 days.
 * `on` is the day the entitlement was worked out for: 1 January, the first day of the leave type's tables, or the joining date.
 */
export const GENERATION_REASON_DETAILS = ['no_tables', 'no_table', 'table_later', 'no_tier', 'zero_days'] as const;
export type GenerationReasonKind = (typeof GENERATION_REASON_DETAILS)[number];
export type GenerationReasonDetail = {
  kind: GenerationReasonKind;
  on: string;
  /** The lineage and the name of their table. Absent when no table holds them. */
  tableId?: string;
  tableName?: string;
  /** Completed years of service on that day, and the years the table starts at. */
  years?: number;
  fromYears?: number;
};

/** The detail of an employee whose leave type came to 0 days, from the table the engine's own resolver found for them. */
export function noEntitlementReason(
  table: { templateLineageId: string; templateName: string; serviceBands: readonly { fromYears: number }[] } | null,
  p: { on: string; years: number; typeHasTables: boolean },
): GenerationReasonDetail {
  if (!table) return { kind: p.typeHasTables ? 'no_table' : 'no_tables', on: p.on };
  const from = Math.min(...table.serviceBands.map((band) => band.fromYears));
  const about = { on: p.on, tableId: table.templateLineageId, tableName: table.templateName, years: p.years };
  return Number.isFinite(from) && p.years < from ? { ...about, kind: 'no_tier', fromYears: from } : { ...about, kind: 'zero_days' };
}

/** A stored detail as this version knows it, or null: a line without one, or one a later version wrote. */
export function readReasonDetail(stored: unknown): GenerationReasonDetail | null {
  const d = stored as Partial<GenerationReasonDetail> | null | undefined;
  if (!d || typeof d !== 'object' || typeof d.on !== 'string') return null;
  return (GENERATION_REASON_DETAILS as readonly unknown[]).includes(d.kind) ? (d as GenerationReasonDetail) : null;
}

/**
 * 470dbc9d — SUCCESSFUL, FAILED OR NOT APPLICABLE: how a run that has ended is counted for HR, in the result on the page, View
 * Results, the History Log and the log. The four statuses above say what the run does for somebody, and stay as they are stored;
 * the group says whether HR has something to correct.
 *   successful      they have the leave: given by this run, or already there.
 *   failed          they received nothing for a leave type, and HR can correct the reason.
 *   not_applicable  nothing is due, by the rules or the dates.
 */
export const GENERATION_RESULT_GROUPS = ['successful', 'failed', 'not_applicable'] as const;
export type GenerationResultGroup = (typeof GENERATION_RESULT_GROUPS)[number];

/**
 * 470dbc9d — how the employees of a run are chosen (`leave_generation_run.target_mode`):
 *   criteria     everybody the filters match; with none chosen, everybody.
 *   individual   the people picked one by one.
 *   tables       everybody the entitlement tables of the run's leave types hold, worked out by the server when the run starts.
 */
export const GENERATION_TARGET_MODES = ['criteria', 'individual', 'tables'] as const;
export type GenerationTargetMode = (typeof GENERATION_TARGET_MODES)[number];
export const generationTargetMode = (value: unknown): GenerationTargetMode => GENERATION_TARGET_MODES.find((mode) => mode === value) ?? 'criteria';

/** How the employees and the leave types of a run were chosen: what decides whether being in no table is something to correct. */
export type GenerationRunChoice = {
  /** The run was for everybody in the tables, or automatic: nobody chose an employee who is in none. */
  forTables: boolean;
  /** HR named the leave types. Without it a run covers every leave type, set up or not. */
  typesChosen: boolean;
};

/** An automatic run, or one for the tables, chose nobody by name or by filter. `leaveTypes`: the ones the run names. */
export const generationRunChoice = (run: { automatic: boolean; targetMode: GenerationTargetMode; leaveTypes: number }): GenerationRunChoice => ({
  forTables: run.automatic || run.targetMode === 'tables',
  typesChosen: run.automatic || run.leaveTypes > 0,
});

/** Every reason HR can correct, in the order they are listed: the tables, the settings, what waits for HR, then what went wrong. A
 *  reason that is not here is a rule or a date, and nothing is due. */
export const GENERATION_CORRECTABLE = [
  'no_table', 'no_tables', 'no_tier', 'zero_days', 'no_entitlement', 'no_band', 'unconfigured_method', 'pack_blocked',
  'table_later', 'information_correction', 'information_correction_review', 'timeout', 'access_lost', 'engine_error',
] as const;
export type GenerationCorrectable = (typeof GENERATION_CORRECTABLE)[number];
/** Two of them are, to HR, the same as another one: the list of failed employees knows them under that name only. */
export const SAME_CORRECTION = { no_band: 'no_entitlement', information_correction_review: 'information_correction' } as const satisfies Partial<Record<GenerationCorrectable, GenerationCorrectable>>;
export type GenerationFailedReason = Exclude<GenerationCorrectable, keyof typeof SAME_CORRECTION>;
export const GENERATION_FAILED_REASONS = GENERATION_CORRECTABLE.filter((reason): reason is GenerationFailedReason => !Object.hasOwn(SAME_CORRECTION, reason));

/** What a leave type nobody set up gives, for certain or because the run kept no more than that nothing was given. */
export const NOT_SET_UP: readonly string[] = ['no_tables', 'no_entitlement', 'no_band'];
/** Is this reason something HR has to correct in this run? In a run for the tables, being in no table of ONE of the leave types is
 *  not; and a leave type nobody has set up is not, unless HR asked for it by name. */
export function isCorrectable(reason: string, run: GenerationRunChoice): boolean {
  if (reason === 'no_table' && run.forTables) return false;
  if (NOT_SET_UP.includes(reason) && (run.forTables || !run.typesChosen)) return false;
  return (GENERATION_CORRECTABLE as readonly string[]).includes(reason);
}

export const correctableIn = (run: GenerationRunChoice): GenerationCorrectable[] => GENERATION_CORRECTABLE.filter((reason) => isCorrectable(reason, run));
/** Reasons another run does not clear, whatever HR corrects first: the days are added in Leave Adjustments. */
export const NOT_CLEARED_BY_GENERATING: readonly GenerationFailedReason[] = ['table_later', 'information_correction'];

/** THE RULE, over what the run came to for each leave type of ONE employee: 'added', 'up_to_date', or the reason nothing was given.
 *  One count for each employee, and a failure wins. */
export function generationResultGroup(verdicts: Iterable<string>, run: GenerationRunChoice): GenerationResultGroup {
  let has = false;
  for (const verdict of verdicts) {
    if (isCorrectable(verdict, run)) return 'failed';
    if (verdict === 'added' || verdict === 'up_to_date') has = true;
  }
  return has ? 'successful' : 'not_applicable';
}

/** The employees of a run by group; the successful ones as given by this run and already there. The four are everybody. */
export type GenerationResults = { given: number; already: number; failed: number; notApplicable: number };
export const NO_RESULTS: Readonly<GenerationResults> = { given: 0, already: 0, failed: 0, notApplicable: 0 };
export const resultsTotal = (r: GenerationResults): number => r.given + r.already + r.failed + r.notApplicable;
export const resultsSuccessful = (r: GenerationResults): number => r.given + r.already;

/** Which of the four counts one employee is in. */
export function resultCountOf(verdicts: readonly string[], run: GenerationRunChoice): keyof GenerationResults {
  const group = generationResultGroup(verdicts, run);
  if (group === 'failed') return 'failed';
  if (group === 'not_applicable') return 'notApplicable';
  return verdicts.includes('added') ? 'given' : 'already';
}

export function countResults(each: Iterable<keyof GenerationResults>): GenerationResults {
  const n = { ...NO_RESULTS };
  for (const key of each) n[key] += 1;
  return n;
}

/** The stored four counts, or null for a run that did not keep them. */
export function readGenerationResults(stored: unknown): GenerationResults | null {
  const r = stored as Partial<GenerationResults> | null | undefined;
  const n = r && typeof r === 'object' ? [r.given, r.already, r.failed, r.notApplicable] : [];
  if (n.length !== 4 || !n.every((x): x is number => typeof x === 'number' && Number.isFinite(x))) return null;
  return { given: n[0], already: n[1], failed: n[2], notApplicable: n[3] };
}

const LETTER = { ready: 'r', granted: 'g', not_eligible: 'n', needs_review: 'w' } as const satisfies Record<GenerationPersonStatus, string>;
export const statusLetter = (status: GenerationPersonStatus): string => LETTER[status];
export const statusOfLetter = (letter: string): GenerationPersonStatus | null => GENERATION_PERSON_STATUSES.find((status) => LETTER[status] === letter) ?? null;

/** The stored four counts, or null for a run that did not keep them. */
export function readGenerationPeople(stored: unknown): GenerationPeople | null {
  const p = stored as Partial<GenerationPeople> | null | undefined;
  const n = p && typeof p === 'object' ? [p.ready, p.granted, p.notEligible, p.needsReview] : [];
  if (n.length !== 4 || !n.every((x): x is number => typeof x === 'number' && Number.isFinite(x))) return null;
  const [ready, granted, notEligible, needsReview] = n;
  return { total: ready + granted + notEligible + needsReview, ready, granted, notEligible, needsReview };
}

/** The stored summary, or null: a run made before 11070, one that failed before any employee, or a shape this version cannot read. */
export function readGenerationTotals(stored: unknown): LeaveGenerationRunTotals | null {
  if (!stored || typeof stored !== 'object') return null;
  const s = stored as Partial<LeaveGenerationRunTotals>;
  if (s.v !== 1 || !Array.isArray(s.types)) return null;
  return { v: 1, types: s.types, notGranted: s.notGranted ?? {} };
}
