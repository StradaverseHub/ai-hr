/**
 * cc6006e7 stage 2 (plan points 8 and 9) · HOW MANY HOURS EARN HOW MUCH REPLACEMENT CREDIT. The one conversion.
 *
 * A company has four tables, one each for a normal working day, an off day, a rest day and a public holiday (a replacement
 * holiday uses the public holiday table), in versions with a start date. `replacementCreditFor` is the only function that
 * turns minutes into days: an employee's request on the web and the phone, HR's Add, the approver's list, the approval, the
 * roster and the automatic credits all call it with the versions of the company, and the WORKED date chooses the version,
 * never the day of the request, the approval or the grant.
 *
 * PURE. No clock, no database: the browser runs it on the form with the versions it was handed, so the figure on the form and
 * the figure that is banked are the same function on the same table. core/toil.ts `replacementCreditRulesTx` reads the versions.
 */

/** The kinds of day a table exists for, in the order the page shows them. Same words as `toil_worked_day_kind`. */
export const CONVERSION_DAY_TYPES = ['workday', 'off_day', 'rest_day', 'holiday'] as const;
export type ConversionDayType = (typeof CONVERSION_DAY_TYPES)[number];

/** From this many counted minutes a day earns this many days, until the next step starts. The last step is open-ended. */
export type ConversionStep = { from: number; days: number };
export type ConversionTables = Record<ConversionDayType, ConversionStep[]>;
/** `startsOn` null is the first version: every day worked before the next version starts. `id` null is a company without a
 *  settings row, which can show a figure and cannot bank one. */
export type ConversionVersion = { id: string | null; startsOn: string | null; tables: ConversionTables };

/** What the calculation needs of a company: the two deductions every day type shares, and every version of its tables. */
export type ReplacementCreditRules = {
  /** Unpaid break taken after the shift end, taken off before the table is read. */
  extendedBreakMinutes: number;
  /** The first N minutes do not count at all. Also taken off before the table is read. */
  extendedGraceMinutes: number;
  versions: ConversionVersion[];
};

/** Only what a form or a client needs to show the figure the server will grant. */
export const creditFigures = (p: ReplacementCreditRules): ReplacementCreditRules => ({
  extendedBreakMinutes: p.extendedBreakMinutes,
  extendedGraceMinutes: p.extendedGraceMinutes,
  versions: p.versions,
});

/** The minutes after break and grace, the credit, and the version and step it was read from (null when nothing is earned). */
export type ReplacementCreditResult = { countedMinutes: number; days: number; versionId: string | null; fromMinutes: number | null };

export const CONVERSION_LAST_START = 1440;
export const CONVERSION_MAX_STEPS = 24;
export const CONVERSION_MAX_DAYS = 1;
/** The half-day and full-day minutes of a company that never saved any: the column defaults of `toil_policy`. */
export const DEFAULT_HALF_DAY_MINUTES = 240;
export const DEFAULT_FULL_DAY_MINUTES = 480;

/**
 * The first version of a company: its half-day and full-day minutes in all four tables. The database writes the same for every
 * settings row (migration 10610, `app.seed_toil_conversion_version`), so this one is used only where there is no row.
 */
export function firstConversionTables(halfDayMinutes = DEFAULT_HALF_DAY_MINUTES, fullDayMinutes = DEFAULT_FULL_DAY_MINUTES): ConversionTables {
  const steps = (): ConversionStep[] =>
    halfDayMinutes < fullDayMinutes ? [{ from: halfDayMinutes, days: 0.5 }, { from: fullDayMinutes, days: 1 }] : [{ from: fullDayMinutes, days: 1 }];
  return { workday: steps(), off_day: steps(), rest_day: steps(), holiday: steps() };
}

/** The version for one worked date: the latest that started on or before it, else the first. */
export function conversionVersionOn(versions: readonly ConversionVersion[], workedDate: string): ConversionVersion {
  let chosen: ConversionVersion | undefined;
  for (const v of versions) {
    if (v.startsOn !== null && v.startsOn > workedDate) continue;
    if (!chosen || (v.startsOn ?? '') > (chosen.startsOn ?? '')) chosen = v;
  }
  if (!chosen) throw new Error('A company needs a first version of its conversion tables.');
  return chosen;
}

/** MINUTES → DAYS. Break and grace come off first; then the last step the counted minutes reach gives the credit. */
export function replacementCreditFor(
  p: { minutes: number; workedDate: string; dayType: ConversionDayType },
  rules: ReplacementCreditRules,
): ReplacementCreditResult {
  const countedMinutes = Math.max(0, Math.round(p.minutes) - rules.extendedBreakMinutes - rules.extendedGraceMinutes);
  const version = conversionVersionOn(rules.versions, p.workedDate);
  let step: ConversionStep | null = null;
  for (const s of version.tables[p.dayType]) if (s.from <= countedMinutes) step = s;
  return step && step.days > 0
    ? { countedMinutes, days: step.days, versionId: version.id, fromMinutes: step.from }
    : { countedMinutes, days: 0, versionId: null, fromMinutes: null };
}

/** The same rules for minutes that already have break and grace taken off. */
export const withoutDeductions = (rules: ReplacementCreditRules): ReplacementCreditRules => ({ ...rules, extendedBreakMinutes: 0, extendedGraceMinutes: 0 });

/** Where a table starts to earn: the "from" of its first step with a credit, or null when no hours on such a day earn one. */
export const firstEarningMinutes = (steps: readonly ConversionStep[]): number | null => steps.find((s) => s.days > 0)?.from ?? null;

/** The counted minutes a day needs before it earns anything, on its own date's version. */
export const earnsFromMinutes = (rules: ReplacementCreditRules, day: { workedDate: string; dayType: ConversionDayType }): number | null =>
  firstEarningMinutes(conversionVersionOn(rules.versions, day.workedDate).tables[day.dayType]);

/** One date that earned nothing: what it counted, and where its own table starts to earn (null: at no length). */
export type CreditShortfall = { workedDate: string; dayType: ConversionDayType; countedMinutes: number; earnsFrom: number | null };
export const creditShortfall = (rules: ReplacementCreditRules, day: Omit<CreditShortfall, 'earnsFrom'>): CreditShortfall => ({
  workedDate: day.workedDate,
  dayType: day.dayType,
  countedMinutes: day.countedMinutes,
  earnsFrom: earnsFromMinutes(rules, day),
});

const sameSteps = (a: readonly ConversionStep[], b: readonly ConversionStep[]) =>
  a.length === b.length && a.every((s, i) => s.from === b[i].from && s.days === b[i].days);
export const sameConversionTables = (a: ConversionTables, b: ConversionTables): boolean => CONVERSION_DAY_TYPES.every((d) => sameSteps(a[d], b[d]));

/** The half-day and full-day minutes when the four tables are still those two steps, else null. An installed phone and the
 *  one-line rule on the form can only say it that way. */
export function twoStepMinutes(tables: ConversionTables): { halfDayMinutes: number; fullDayMinutes: number } | null {
  const [half, full] = tables.workday;
  if (tables.workday.length !== 2 || half.days !== 0.5 || full.days !== 1) return null;
  return CONVERSION_DAY_TYPES.every((d) => sameSteps(tables[d], tables.workday)) ? { halfDayMinutes: half.from, fullDayMinutes: full.from } : null;
}

/** What is wrong with one step, if anything. `start`: whole minutes above 0 within a day. `repeated` and `order`: starts go up. */
export type ConversionStepProblem = 'start' | 'credit' | 'repeated' | 'order';
/** The first problem of each step, in order (null: fine). The page says it beside the row and the service refuses the save. */
export function conversionStepProblems(steps: readonly { from: number; days: number }[]): (ConversionStepProblem | null)[] {
  return steps.map((s, i) => {
    if (!Number.isInteger(s.from) || s.from < 1 || s.from > CONVERSION_LAST_START) return 'start';
    if (!Number.isFinite(s.days) || s.days < 0 || s.days > CONVERSION_MAX_DAYS || Math.abs(s.days * 100 - Math.round(s.days * 100)) > 1e-9) return 'credit';
    const before = steps.slice(0, i).filter((b) => Number.isFinite(b.from));
    if (before.some((b) => b.from === s.from)) return 'repeated';
    return before.some((b) => b.from > s.from) ? 'order' : null;
  });
}

const EN_DAY: Record<ConversionDayType, string> = { workday: 'Normal Working Day', off_day: 'Off Day', rest_day: 'Rest Day', holiday: 'Public Holiday' };
const EN_PROBLEM: Record<ConversionStepProblem, string> = {
  start: 'a row must start at a whole number of minutes above 0 and within one day',
  credit: 'the credit must be from 0 to 1.00 day, with at most two decimals',
  repeated: 'two rows start at the same time',
  order: 'the rows must start in ascending order',
};

/** Tables that came from outside: checked and copied field by field, or refused in English for the service's own callers. */
export function checkedConversionTables(input: unknown): ConversionTables {
  const given = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const table = (day: ConversionDayType): ConversionStep[] => {
    const rows = given[day];
    if (!Array.isArray(rows) || rows.length > CONVERSION_MAX_STEPS)
      throw new Error(`${EN_DAY[day]}: a conversion table is a list of at most ${CONVERSION_MAX_STEPS} rows.`);
    const steps = rows.map((r) => ({ from: (r as ConversionStep | null)?.from as number, days: (r as ConversionStep | null)?.days as number }));
    if (steps.some((s) => typeof s.from !== 'number' || typeof s.days !== 'number')) throw new Error(`${EN_DAY[day]}: ${EN_PROBLEM.start}.`);
    const problem = conversionStepProblems(steps).find((p) => p !== null);
    if (problem) throw new Error(`${EN_DAY[day]}: ${EN_PROBLEM[problem]}.`);
    return steps.map((s) => ({ from: s.from, days: Math.round(s.days * 100) / 100 }));
  };
  return { workday: table('workday'), off_day: table('off_day'), rest_day: table('rest_day'), holiday: table('holiday') };
}
