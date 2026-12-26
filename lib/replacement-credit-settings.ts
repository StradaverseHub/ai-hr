/**
 * cc6006e7 stage 1 · THE SETTINGS OF REPLACEMENT CREDIT CONFIGURATION, AS THE PAGE HOLDS THEM.
 *
 * Pure: the page's browser code and its server action share one list of settings, one reading of a number box and one check,
 * so a message on screen names the box the server would refuse. The authority stays `setToilPolicy` (core/toil.ts), which
 * checks the same limits again.
 *
 * 29246f3d revision 3 · HR TYPES HOURS, EVERYTHING ELSE COUNTS WHOLE MINUTES. The four lengths of time are stored, checked and
 * sent as minutes. Only a box holds hours, as the text HR sees, and a box HR did not touch sends the stored minutes, never a
 * value worked back from its text. `hoursText` and `minutesFromHours` are the one way there and back; every screen of this
 * subject writes a length of time with the first.
 *
 * NOT HERE, on purpose: `enabled` (Start and Stop are their own actions), `autoAccrueOnApproval` and `carryForwardAtYearEnd`
 * (their switches left the page; what a company has stored stays stored) and who may ask (its own panel, its own save). A save
 * of this page never sends them.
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
  employeeRequestEnabled: boolean;
};
export type ReplacementCreditSettingName = keyof ReplacementCreditSettings;

/** The page's three sections and what each holds. */
export const REPLACEMENT_CREDIT_SECTIONS = {
  conversion: [
    'accrualBasis', 'extendedHalfDayMinutes', 'extendedFullDayMinutes', 'extendedBreakMinutes', 'extendedGraceMinutes',
    'extendedHoursEnabled', 'allowFirstScheduleEligible',
  ],
  expiry: ['expiryBasis', 'expiryUnit', 'expiryDays', 'expiryMonths', 'expiryFixedDay', 'expiryFixedMonth', 'onExpiry'],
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

/** The lengths of time: whole minutes in the settings, hours in their boxes. */
export const REPLACEMENT_CREDIT_HOURS = ['extendedHalfDayMinutes', 'extendedFullDayMinutes', 'extendedBreakMinutes', 'extendedGraceMinutes'] as const;
export type ReplacementCreditHoursName = (typeof REPLACEMENT_CREDIT_HOURS)[number];
export const isReplacementCreditHours = (name: string): name is ReplacementCreditHoursName => (REPLACEMENT_CREDIT_HOURS as readonly string[]).includes(name);

/**
 * 240 → "4", 450 → "7.5", 239 → "3.98": hours to at most two decimals, without trailing zeros. Two decimals are enough: a
 * hundredth of an hour is less than a minute, so `minutesFromHours` brings every whole minute of a day back exactly.
 */
export const hoursText = (minutes: number): string => String(Math.round((minutes * 100) / 60) / 100);

/** What a sentence about a length of time is given: the hours as written, and the number that chooses "hour" or "hours". */
export const hoursValues = (minutes: number): { hours: string; count: number } => ({ hours: hoursText(minutes), count: Number(hoursText(minutes)) });

/**
 * "7.5" → 450, to the nearest whole minute. Null for anything that is not hours with at most two decimals: "1.234", and
 * "4,5", which means four and a half to one reader and forty-five to another.
 */
export function minutesFromHours(typed: string): number | null {
  const parts = /^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(typed.trim());
  // Counted in hundredths of an hour, so no value depends on how a fraction is held.
  return parts ? Math.round(((Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0'))) * 60) / 100) : null;
}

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

/** What the form holds: a number box keeps what was typed until Save, a length of time in hours. */
export type ReplacementCreditDraft = {
  [K in ReplacementCreditSettingName]: ReplacementCreditSettings[K] extends number ? string : ReplacementCreditSettings[K];
};

export const isReplacementCreditNumber = (name: string): name is ReplacementCreditNumberName => Object.hasOwn(REPLACEMENT_CREDIT_NUMBERS, name);

/** Only the page's own settings: an extra key on the input (the policy row has many) does not travel. */
export function replacementCreditDraft(settings: ReplacementCreditSettings): ReplacementCreditDraft {
  return Object.fromEntries(
    REPLACEMENT_CREDIT_SETTING_NAMES.map((name) => [
      name,
      isReplacementCreditHours(name) ? hoursText(settings[name]) : isReplacementCreditNumber(name) ? String(settings[name]) : settings[name],
    ]),
  ) as ReplacementCreditDraft;
}

const numberOf = (typed: unknown): number | null => {
  const text = typeof typed === 'number' ? String(typed) : typeof typed === 'string' ? typed.trim() : '';
  return /^\d{1,6}$/.test(text) ? Number(text) : null;
};

/** Whether two drafts hold the same value: "08" is the same number as "8", and "4.0" the same hours as "4". */
export function sameReplacementCreditValue(name: ReplacementCreditSettingName, a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!isReplacementCreditNumber(name)) return false;
  const read = isReplacementCreditHours(name) ? (typed: unknown) => minutesFromHours(String(typed)) : numberOf;
  const x = read(a);
  return x !== null && x === read(b);
}

/** 'range': not a whole number within its limits. 'hours': not hours with at most two decimals. 'order': a full day must need
 *  more time than half a day. 'choice': not offered. 'date': the month has no such day. */
export type ReplacementCreditProblem = { field: ReplacementCreditSettingName; code: 'range' | 'hours' | 'order' | 'choice' | 'date' };
export type ReplacementCreditReading = { ok: true; settings: ReplacementCreditSettings } | { ok: false; problems: ReplacementCreditProblem[] };

/**
 * The form's draft as settings, or everything wrong with it. A length of time HR did not touch is the stored minutes
 * themselves; only a box HR changed is worked out from its text.
 */
export function readReplacementCreditDraft(draft: ReplacementCreditDraft, stored: ReplacementCreditSettings): ReplacementCreditReading {
  const sent: Record<string, unknown> = { ...draft };
  const notHours = new Set<string>();
  for (const name of REPLACEMENT_CREDIT_HOURS) {
    const typed = draft[name].trim();
    if (typed === hoursText(stored[name])) {
      sent[name] = stored[name];
      continue;
    }
    const minutes = minutesFromHours(typed);
    // Under the lowest value written below the box: "0.01" would round up to a minute.
    sent[name] = minutes !== null && Number(typed) < Number(hoursText(REPLACEMENT_CREDIT_NUMBERS[name].min)) ? -1 : minutes;
    if (minutes === null) notHours.add(name);
  }
  const read = checkReplacementCreditSettings(sent);
  return read.ok ? read : { ok: false, problems: read.problems.map((p) => (notHours.has(p.field) ? { ...p, code: 'hours' } : p)) };
}

/**
 * Settings as they are sent and saved, or everything wrong with them, one problem per box, in the page's order. A length of
 * time is a number of whole minutes here and nothing else: a text would be hours read as minutes.
 */
export function checkReplacementCreditSettings(raw: unknown): ReplacementCreditReading {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  const problems: ReplacementCreditProblem[] = [];
  for (const name of REPLACEMENT_CREDIT_SETTING_NAMES) {
    if (isReplacementCreditNumber(name)) {
      const n = isReplacementCreditHours(name) ? (Number.isInteger(v[name]) ? (v[name] as number) : null) : numberOf(v[name]);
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
