/**
 * cc6006e7 stage 1 · THE SETTINGS OF REPLACEMENT CREDIT CONFIGURATION, AS THE PAGE HOLDS THEM.
 *
 * Pure: the page's browser code and its server action share one list of settings, one reading of a number box and one check,
 * so a message on screen names the box the server would refuse. The authority stays `setToilPolicy` (core/toil.ts), which
 * checks the same limits again.
 *
 * NOT HERE, on purpose: `enabled` (Start and Stop are their own actions), `autoAccrueOnApproval` (its switch left the page;
 * a company that has it on keeps it) and who may ask (its own panel, its own save). A save of this page never sends them.
 */
import { isRealMonthDay } from './replacement-credit-expiry';

export type ReplacementCreditSettings = {
  accrualBasis: 'hours_worked' | 'premium_equivalent';
  extendedHoursEnabled: boolean;
  extendedHalfDayMinutes: number;
  extendedFullDayMinutes: number;
  extendedBreakMinutes: number;
  extendedGraceMinutes: number;
  allowFirstScheduleEligible: boolean;
  expiryBasis: 'approval_date' | 'worked_date' | 'applied_date';
  expiryUnit: 'days' | 'months' | 'fixed_date';
  expiryDays: number;
  expiryMonths: number;
  /** The fixed calendar date (stage 3). Null unless `expiryUnit` is 'fixed_date'. */
  expiryFixedDay: number | null;
  expiryFixedMonth: number | null;
  onExpiry: 'convert_to_pay' | 'lapse';
  carryForwardAtYearEnd: boolean;
  employeeRequestEnabled: boolean;
};
export type ReplacementCreditSettingName = keyof ReplacementCreditSettings;

/** The page's four sections and what each holds (plan point 3). */
export const REPLACEMENT_CREDIT_SECTIONS = {
  conversion: [
    'accrualBasis', 'extendedHalfDayMinutes', 'extendedFullDayMinutes', 'extendedBreakMinutes', 'extendedGraceMinutes',
    'extendedHoursEnabled', 'allowFirstScheduleEligible',
  ],
  expiry: ['expiryBasis', 'expiryUnit', 'expiryDays', 'expiryMonths', 'expiryFixedDay', 'expiryFixedMonth', 'onExpiry'],
  carryForward: ['carryForwardAtYearEnd'],
  requests: ['employeeRequestEnabled'],
} as const satisfies Record<string, readonly ReplacementCreditSettingName[]>;
export type ReplacementCreditSection = keyof typeof REPLACEMENT_CREDIT_SECTIONS;

export const REPLACEMENT_CREDIT_SETTING_NAMES: readonly ReplacementCreditSettingName[] = Object.values(REPLACEMENT_CREDIT_SECTIONS).flat();

export const replacementCreditSectionOf = (name: ReplacementCreditSettingName): ReplacementCreditSection =>
  (Object.keys(REPLACEMENT_CREDIT_SECTIONS) as ReplacementCreditSection[]).find((s) =>
    (REPLACEMENT_CREDIT_SECTIONS[s] as readonly string[]).includes(name),
  )!;

/** Whole numbers with their limits, as `setToilPolicy` checks them. */
export const REPLACEMENT_CREDIT_NUMBERS = {
  extendedHalfDayMinutes: { min: 1, max: 1440 },
  extendedFullDayMinutes: { min: 1, max: 1440 },
  extendedBreakMinutes: { min: 0, max: 1440 },
  extendedGraceMinutes: { min: 0, max: 1440 },
  expiryDays: { min: 1, max: 730 },
  expiryMonths: { min: 1, max: 24 },
} as const;
export type ReplacementCreditNumberName = keyof typeof REPLACEMENT_CREDIT_NUMBERS;

/** The two lists of the fixed calendar date: chosen from a list, so a number or nothing, never typed text. */
export const REPLACEMENT_CREDIT_FIXED_DATE = ['expiryFixedDay', 'expiryFixedMonth'] as const;
const isFixedDatePart = (name: ReplacementCreditSettingName): name is (typeof REPLACEMENT_CREDIT_FIXED_DATE)[number] =>
  (REPLACEMENT_CREDIT_FIXED_DATE as readonly string[]).includes(name);

const CHOICES = {
  accrualBasis: ['hours_worked', 'premium_equivalent'],
  expiryBasis: ['approval_date', 'worked_date', 'applied_date'],
  expiryUnit: ['days', 'months', 'fixed_date'],
  onExpiry: ['convert_to_pay', 'lapse'],
} as const;

/** What the form holds: a number box keeps what was typed until Save. */
export type ReplacementCreditDraft = {
  [K in ReplacementCreditSettingName]: ReplacementCreditSettings[K] extends number ? string : ReplacementCreditSettings[K];
};

export const isReplacementCreditNumber = (name: string): name is ReplacementCreditNumberName => Object.hasOwn(REPLACEMENT_CREDIT_NUMBERS, name);

/** Only the page's own settings: an extra key on the input (the policy row has many) does not travel. */
export function replacementCreditDraft(settings: ReplacementCreditSettings): ReplacementCreditDraft {
  return Object.fromEntries(
    REPLACEMENT_CREDIT_SETTING_NAMES.map((name) => [name, isReplacementCreditNumber(name) ? String(settings[name]) : settings[name]]),
  ) as ReplacementCreditDraft;
}

const numberOf = (typed: unknown): number | null => {
  const text = typeof typed === 'number' ? String(typed) : typeof typed === 'string' ? typed.trim() : '';
  return /^\d{1,6}$/.test(text) ? Number(text) : null;
};

/** Whether two drafts hold the same value: "08" is the same number as "8". */
export function sameReplacementCreditValue(name: ReplacementCreditSettingName, a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!isReplacementCreditNumber(name)) return false;
  const x = numberOf(a);
  return x !== null && x === numberOf(b);
}

/** 'range': not a whole number within its limits. 'order': a full day must need more time than half a day. 'choice': not
 *  offered. 'date': the month has no such day. */
export type ReplacementCreditProblem = { field: ReplacementCreditSettingName; code: 'range' | 'order' | 'choice' | 'date' };

/** The draft as settings, or everything wrong with it, one problem per box, in the page's order. */
export function readReplacementCreditDraft(
  raw: unknown,
): { ok: true; settings: ReplacementCreditSettings } | { ok: false; problems: ReplacementCreditProblem[] } {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  const problems: ReplacementCreditProblem[] = [];
  for (const name of REPLACEMENT_CREDIT_SETTING_NAMES) {
    if (isReplacementCreditNumber(name)) {
      const n = numberOf(v[name]);
      const { min, max } = REPLACEMENT_CREDIT_NUMBERS[name];
      if (n === null || n < min || n > max) problems.push({ field: name, code: 'range' });
      else out[name] = n;
    } else if (name in CHOICES) {
      if ((CHOICES[name as keyof typeof CHOICES] as readonly unknown[]).includes(v[name])) out[name] = v[name];
      else problems.push({ field: name, code: 'choice' });
    } else if (isFixedDatePart(name)) {
      // Kept only with its own unit, whatever was sent. Both parts are judged together, once, at the day.
      out[name] = v.expiryUnit === 'fixed_date' ? v[name] : null;
      if (name === 'expiryFixedDay' && v.expiryUnit === 'fixed_date' && !isRealMonthDay(v.expiryFixedMonth, v.expiryFixedDay))
        problems.push({ field: name, code: 'date' });
    } else if (typeof v[name] === 'boolean') out[name] = v[name];
    // Never read as "off": a switch missing from what was sent would turn a company's setting off.
    else problems.push({ field: name, code: 'choice' });
  }
  const half = out.extendedHalfDayMinutes;
  const full = out.extendedFullDayMinutes;
  if (typeof half === 'number' && typeof full === 'number' && full <= half) problems.push({ field: 'extendedFullDayMinutes', code: 'order' });
  return problems.length ? { ok: false, problems } : { ok: true, settings: out as ReplacementCreditSettings };
}

/**
 * What a Save would send. The count of a unit HR did not choose is not on screen, so it goes as stored; a fixed calendar
 * date that is not in use is not kept at all.
 */
export function effectiveReplacementCreditDraft(draft: ReplacementCreditDraft, saved: ReplacementCreditDraft): ReplacementCreditDraft {
  const unit = draft.expiryUnit;
  return {
    ...draft,
    expiryDays: unit === 'days' ? draft.expiryDays : saved.expiryDays,
    expiryMonths: unit === 'months' ? draft.expiryMonths : saved.expiryMonths,
    ...(unit === 'fixed_date' ? {} : { expiryFixedDay: null, expiryFixedMonth: null }),
  };
}

/** How many of HR's own choices a Save would change. Moving to or from a fixed date is one: its day and month come with it. */
export function countReplacementCreditChanges(draft: ReplacementCreditDraft, saved: ReplacementCreditDraft): number {
  const now = effectiveReplacementCreditDraft(draft, saved);
  return REPLACEMENT_CREDIT_SETTING_NAMES.filter(
    (name) => !sameReplacementCreditValue(name, now[name], saved[name]) && !(isFixedDatePart(name) && now.expiryUnit !== saved.expiryUnit),
  ).length;
}

/**
 * The page was drawn again from newer settings while HR had edits of their own: every box HR changed keeps what HR typed,
 * every other box takes the newer value. After HR's own save the two are the same, and nothing is left unsaved.
 */
export function rebaseReplacementCreditDraft(draft: ReplacementCreditDraft, before: ReplacementCreditDraft, now: ReplacementCreditDraft): ReplacementCreditDraft {
  const out: Record<string, unknown> = { ...now };
  for (const name of REPLACEMENT_CREDIT_SETTING_NAMES)
    if (!sameReplacementCreditValue(name, draft[name], before[name]) && !sameReplacementCreditValue(name, draft[name], now[name])) out[name] = draft[name];
  return out as ReplacementCreditDraft;
}

/** 240 → { hours: 4, minutes: 0 }: the summary beside a section's name says "4 h", not "240 minutes". */
export function hoursAndMinutes(total: number): { hours: number; minutes: number } {
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}
