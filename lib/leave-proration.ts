/**
 * 80f9d462 (revision 5) — WHO GETS ONLY A PART OF THE YEAR'S LEAVE: the ticks New Joiners and Resignees of a leave type.
 *
 * A new joiner gets the part of the year from the joining date to 31 December, and an employee who leaves keeps the part up to
 * the last day: the year's days, divided by 365, times the days employed in that year. HR sets both per leave type. The ticks
 * work where the leave year is a calendar year (Anniversary to Calendar, and Calendar Year). With Anniversary Year and Event /
 * Lifetime Quota nothing is prorated, nor for a leave type whose days the system treats as a legal minimum.
 *
 * WHICH RULE COUNTS. `leave_type_proration_rule` (migration 11170) only grows: one row each time a tick or the Leave Cycle
 * changes. A new joiner follows the row in force on the hire date, and a leaver the row in force when the last day was recorded,
 * so a later change never moves the days somebody already has. A person who joined before the first row, or whose last day was
 * recorded before the release, has no row here: `leaveYearShareRule` answers null and the engine works as it did.
 *
 * WHO ASKS. `leaveYearShare` in core/leave.ts, for every engine: the hire grant, the year opening, the credit run, the
 * recalculation, the leave benefit date and the figures on the screens. A caller with a rule of its own would show one figure
 * and give another.
 *
 * Dependency-free, like lib/leave-earning.ts, so the Leave Policy tab greys the ticks by the question the server asks.
 */

/** One row, as `leaveProrationRulesSql` (core/leave-proration-rules.ts) reads them with the leave type. */
export type LeaveProrationRule = {
  /** The Leave Cycle stored then; null: the company's own. */
  cycle: string | null;
  joiners: boolean;
  leavers: boolean;
  /** The days are a legal minimum that everybody gets in full. A stored fact: no engine asks the name or the category. */
  keepsFullDays: boolean;
  /** YYYY-MM-DD. */
  effectiveFrom: string;
  savedAt: string;
};

/** The employee, as the rule needs them. `employmentEnd` is payroll's last day (core/employment-end.ts). */
export type LeaveShareEmployee = {
  hiredOn: string;
  /** The leave cycle of the employee's company. */
  companyCycle: string | null;
  employmentEnd: string | null;
  /** When that day was last recorded, changed or taken back; null: before the release, or never. */
  endRecordedAt: Date | string | null;
};

const inOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const savedMs = (rule: LeaveProrationRule) => Date.parse(rule.savedAt);

/** The row a person who joined on `day` follows; null: they joined before the first one. */
export function prorationRuleForJoiner(rules: readonly LeaveProrationRule[], day: string): LeaveProrationRule | null {
  return (
    rules
      .filter((rule) => rule.effectiveFrom <= day)
      .sort((a, b) => inOrder(a.effectiveFrom, b.effectiveFrom) || savedMs(a) - savedMs(b))
      .at(-1) ?? null
  );
}

/** The row a person follows whose last day was recorded at `at`; null: there was none yet. */
export function prorationRuleForLeaver(rules: readonly LeaveProrationRule[], at: Date | string): LeaveProrationRule | null {
  const moment = new Date(at).getTime();
  return rules.filter((rule) => savedMs(rule) <= moment).sort((a, b) => savedMs(a) - savedMs(b)).at(-1) ?? null;
}

/** Since when the leave type is Anniversary to Calendar without a break; null: it is not. */
function anniversaryToCalendarSince(rules: readonly LeaveProrationRule[]): string | null {
  const ordered = [...rules].sort((a, b) => savedMs(a) - savedMs(b));
  let since: string | null = null;
  for (const rule of ordered) since = rule.cycle === 'a2c' ? (since ?? rule.effectiveFrom) : null;
  return since;
}

/** The rules as they will be once the Leave Cycle is `cycle` from `day` on, with the ticks as they are. */
export function prorationRulesWithCycle(rules: readonly LeaveProrationRule[], cycle: string | null, day: string): readonly LeaveProrationRule[] {
  const last = [...rules].sort((a, b) => savedMs(a) - savedMs(b)).at(-1);
  if (!last || last.cycle === cycle) return rules;
  return [...rules, { ...last, cycle, effectiveFrom: day > last.effectiveFrom ? day : last.effectiveFrom, savedAt: new Date(Math.max(Date.now(), savedMs(last) + 1)).toISOString() }];
}

/** Can anything be prorated under this rule: a calendar leave year, and days that are not a legal minimum? */
const prorates = (rule: LeaveProrationRule, companyCycle: string | null): boolean =>
  !rule.keepsFullDays && (rule.cycle === null ? companyCycle !== 'anniversary' : rule.cycle === 'a2c' || rule.cycle === 'c2c');

/** The days of one calendar year that count for one employee. */
export type LeaveYearShareRule = {
  /** The first and the last day that count, both included. `to` before `from`: none do. */
  from: string;
  to: string;
  yearStart: string;
  yearEnd: string;
  /** The joining date, or the last day, cuts the year. */
  joinerPart: boolean;
  leaverPart: boolean;
  /** The person joined this year, before the first rule: that part is still worked out as it was then. */
  joinedBeforeRules: boolean;
};

/**
 * The part of the leave year that starts on `yearStart` (1 January), or null: no rule counts for this employee in it, and the
 * engine works the days out as it did before. That is everybody who joined in an earlier year and is not leaving, too.
 *
 * `recalculatesOnA2c`: the leave type whose joiners of the year are worked out again when it becomes Anniversary to Calendar
 * (core/leave.ts `reprojectA2cEntitlement`, owner decision D6). They follow the rule of that change.
 */
export function leaveYearShareRule(p: {
  rules: readonly LeaveProrationRule[];
  employee: LeaveShareEmployee;
  yearStart: string;
  recalculatesOnA2c: boolean;
  /** How a joiner of the year was treated before the first rule: from the joining date, or the whole year. */
  beforeRulesFrom: 'hire' | 'year';
  /** The Earning Method. With Yearly Accrual on the last day of the year the tick Resignees is grey (`prorationBlocks`): nobody who
   *  left before that day receives anything, so the last day leaves no part of the year to show either. */
  method?: string | null;
}): LeaveYearShareRule | null {
  const { rules, employee, yearStart } = p;
  const yearEnd = `${yearStart.slice(0, 4)}-12-31`;
  const { hiredOn, companyCycle, employmentEnd, endRecordedAt } = employee;

  const joined = hiredOn > yearStart && hiredOn <= yearEnd;
  const a2cSince = joined && p.recalculatesOnA2c ? anniversaryToCalendarSince(rules) : null;
  const own = joined ? prorationRuleForJoiner(rules, hiredOn) : null;
  const joiner = own && a2cSince !== null && a2cSince > hiredOn ? prorationRuleForJoiner(rules, a2cSince) : own;

  const leaves = p.method !== EARNED_AT_YEAR_END && employmentEnd !== null && endRecordedAt !== null && employmentEnd < yearEnd;
  const leaver = leaves ? prorationRuleForLeaver(rules, endRecordedAt) : null;
  if (joiner === null && leaver === null) return null;

  const joinedBeforeRules = joined && joiner === null;
  const joinerPart = joinedBeforeRules ? p.beforeRulesFrom === 'hire' : joiner !== null && joiner.joiners && prorates(joiner, companyCycle);
  const leaverPart = leaver !== null && leaver.leavers && prorates(leaver, companyCycle);
  return {
    from: joinerPart ? hiredOn : yearStart,
    to: leaverPart ? employmentEnd! : yearEnd,
    yearStart,
    yearEnd,
    joinerPart,
    leaverPart,
    joinedBeforeRules,
  };
}

/** The days from `from` to `to`, both included; 0 when there are none. */
export function daysEmployedBetween(from: string, to: string): number {
  return Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1);
}

/** What `days` a year come to for that many days employed: never above the year's days, a leap year included. */
export function proratedDays(days: number, daysEmployed: number): number {
  return Math.round(Math.min((days / 365) * daysEmployed, days) * 100) / 100;
}

/** Why a tick cannot be used now. It stays as HR left it, and counts again when the reason goes. */
export type ProrationBlock =
  /** Anniversary Year: everybody's leave year starts on the joining date. */
  | 'anniversary'
  /** Event / Lifetime Quota: the days come per event. */
  | 'event'
  /** The days are a legal minimum (owner decision D1). */
  | 'keeps_full_days'
  /** The days are earned while the person is employed, so there is nothing left to cut. */
  | 'earned';

/** The earning methods under which employees earn only while they are employed. */
const EARNED_WHILE_EMPLOYED = ['earned_monthly', 'earned_quarterly', 'earned_daily', 'earned_yearly'];
/** Yearly Accrual on the last day of the year: a joiner's part is worked out on that day, and somebody who left before it gets
 *  nothing, so only the tick New Joiners decides anything. */
const EARNED_AT_YEAR_END = 'earned_yearly_end';

/** Whether the ticks decide the days this method gives. */
export const prorationMethodApplies = (method: string | null | undefined): boolean => !EARNED_WHILE_EMPLOYED.includes(method ?? '');

/** Why each tick is grey, asked with the Leave Cycle and the Earning Method on the page and again by the server. */
export function prorationBlocks(p: {
  /** `leave_type.year_cycle_override`; null: the company's own. */
  cycle: string | null;
  companyCycle: string | null;
  method: string | null;
  keepsFullDays: boolean;
}): { joiners: ProrationBlock | null; leavers: ProrationBlock | null } {
  const both = (block: ProrationBlock) => ({ joiners: block, leavers: block });
  if (p.cycle === 'event') return both('event');
  if (p.keepsFullDays) return both('keeps_full_days');
  if (p.cycle === 'a2a' || (p.cycle === null && p.companyCycle === 'anniversary')) return both('anniversary');
  if (!prorationMethodApplies(p.method)) return both('earned');
  return { joiners: null, leavers: p.method === EARNED_AT_YEAR_END ? 'earned' : null };
}
