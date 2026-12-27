/**
 * 29246f3d stage 2 · THE SETTINGS OF SEVERAL COMPANIES, CHANGED TOGETHER.
 *
 * Pure, and shared by the page's browser code and the service, so the box HR confirms and the save work out the same values.
 *
 * ONLY WHAT HR TOUCHED TRAVELS. The page holds each company's stored settings and, apart from them, the settings HR touched. A
 * setting nobody touched is never sent, whatever the companies hold, so every company keeps its own value of it. The settings a
 * company would have (`withReplacementCreditChanges`) are judged by the check a save of one company passes: a half day that
 * suits two companies can be longer than the full day of a third.
 */
import {
  REPLACEMENT_CREDIT_SETTING_NAMES,
  effectiveReplacementCreditDraft,
  readReplacementCreditDraft,
  replacementCreditDraft,
  sameReplacementCreditValue,
  type ReplacementCreditDraft,
  type ReplacementCreditProblem,
  type ReplacementCreditSettingName,
  type ReplacementCreditSettings,
} from './replacement-credit-settings';

/** One company as the page was drawn: its settings, and the version a save of them is compared with. */
export type ReplacementCreditCompanySettings = { id: string; name: string; version: string; settings: ReplacementCreditSettings };
export type ReplacementCreditChanges = Partial<ReplacementCreditSettings>;
/** What HR typed or chose, by setting. */
export type ReplacementCreditTouched = Partial<ReplacementCreditDraft>;

/** The settings a company would have after the changes. A fixed calendar date is kept only with its own unit. */
export function withReplacementCreditChanges(stored: ReplacementCreditSettings, changes: ReplacementCreditChanges): ReplacementCreditSettings {
  const next: Record<string, unknown> = {};
  for (const name of REPLACEMENT_CREDIT_SETTING_NAMES) next[name] = changes[name] === undefined ? stored[name] : changes[name];
  return { ...next, ...(next.expiryUnit === 'fixed_date' ? {} : { expiryFixedDay: null, expiryFixedMonth: null }) } as ReplacementCreditSettings;
}

export const sameReplacementCreditSettings = (a: ReplacementCreditSettings, b: ReplacementCreditSettings): boolean =>
  REPLACEMENT_CREDIT_SETTING_NAMES.every((name) => a[name] === b[name]);

/** The value every company holds, as its box shows it; undefined where they differ. */
export function commonReplacementCreditValue<K extends ReplacementCreditSettingName>(
  companies: readonly ReplacementCreditCompanySettings[],
  name: K,
): ReplacementCreditDraft[K] | undefined {
  const first = companies[0].settings[name];
  return companies.every((c) => c.settings[name] === first) ? replacementCreditDraft(companies[0].settings)[name] : undefined;
}

const FIXED_DATE = ['expiryFixedDay', 'expiryFixedMonth'] as const;
/** The box beside the expiry unit, by unit. */
const COUNT_OF = { days: 'expiryDays', months: 'expiryMonths' } as const;

/**
 * What HR touched and a save would send: not a box typed back to the value every company has, and not the count or the date of
 * a unit that is not on screen. The day and the month of a fixed calendar date go together, or one day would become another
 * date in each company; a part that is neither chosen nor the same everywhere stays undefined and is refused below.
 */
export function effectiveReplacementCreditTouched(companies: readonly ReplacementCreditCompanySettings[], touched: ReplacementCreditTouched): ReplacementCreditTouched {
  const unit = touched.expiryUnit ?? commonReplacementCreditValue(companies, 'expiryUnit');
  const onScreen = (name: ReplacementCreditSettingName) =>
    name === 'expiryDays' ? unit === 'days' : name === 'expiryMonths' ? unit === 'months' : name === 'expiryFixedDay' || name === 'expiryFixedMonth' ? unit === 'fixed_date' : true;
  const sent = Object.fromEntries(
    REPLACEMENT_CREDIT_SETTING_NAMES.filter((name) => {
      if (touched[name] === undefined || !onScreen(name)) return false;
      const common = commonReplacementCreditValue(companies, name);
      return common === undefined || !sameReplacementCreditValue(name, touched[name], common);
    }).map((name) => [name, touched[name]]),
  ) as ReplacementCreditTouched;
  if (FIXED_DATE.some((part) => sent[part] !== undefined))
    for (const part of FIXED_DATE) sent[part] = touched[part] ?? commonReplacementCreditValue(companies, part);
  return sent;
}

/** How many settings HR changed. A fixed calendar date is one, and moving to it is one with the date that comes with it. */
export function countReplacementCreditTouched(sent: ReplacementCreditTouched): number {
  const names = Object.keys(sent).filter((name) => !(FIXED_DATE as readonly string[]).includes(name));
  return names.length + (names.length !== Object.keys(sent).length && sent.expiryUnit === undefined ? 1 : 0);
}

/** One setting that would change: its new value, and each company with the value it has now. The day and the month of a fixed
 *  calendar date are one setting to HR, 'expiryFixedDate', "12-31", as Change history writes it. */
export type ReplacementCreditPlanLine = {
  field: ReplacementCreditSettingName | 'expiryFixedDate';
  to: string | number | boolean | null;
  companies: { id: string; name: string; from: string | number | boolean | null }[];
};
/** `companies`: named when the values do not suit every company chosen; empty when they suit none of them. */
export type ReplacementCreditSeveralReading =
  | { ok: true; changes: ReplacementCreditChanges; plan: ReplacementCreditPlanLine[] }
  | { ok: false; problems: ReplacementCreditProblem[]; companies: string[] };

const fixedDateOf = (s: ReplacementCreditSettings): string | null => (s.expiryFixedMonth && s.expiryFixedDay ? `${s.expiryFixedMonth}-${s.expiryFixedDay}` : null);

/**
 * What HR touched, as the changes to send and the lines of the confirmation, or everything wrong with it. Each company's own
 * settings with the changes in place are read by the check a save of that company alone passes.
 *
 * A new expiry unit takes the number beside it along, as it stands on screen. Where the companies hold different numbers HR
 * must type one: a company counted in months still stores an old number of days, which nobody has seen for a long time.
 */
export function readReplacementCreditTouched(companies: readonly ReplacementCreditCompanySettings[], touched: ReplacementCreditTouched): ReplacementCreditSeveralReading {
  const sent = effectiveReplacementCreditTouched(companies, touched);
  if (sent.expiryUnit === 'days' || sent.expiryUnit === 'months') {
    const count = COUNT_OF[sent.expiryUnit];
    sent[count] = touched[count] ?? commonReplacementCreditValue(companies, count);
  }
  const missing = REPLACEMENT_CREDIT_SETTING_NAMES.find((name) => Object.hasOwn(sent, name) && sent[name] === undefined);
  if (missing) return { ok: false, problems: [{ field: missing, code: missing === 'expiryFixedDay' || missing === 'expiryFixedMonth' ? 'date' : 'range' }], companies: [] };
  const names = REPLACEMENT_CREDIT_SETTING_NAMES.filter((name) => sent[name] !== undefined);
  const refused: { name: string; problems: ReplacementCreditProblem[] }[] = [];
  let changes: ReplacementCreditChanges = {};
  for (const c of companies) {
    const stored = replacementCreditDraft(c.settings);
    const read = readReplacementCreditDraft(effectiveReplacementCreditDraft({ ...stored, ...sent } as ReplacementCreditDraft, stored), c.settings);
    if (read.ok) changes = Object.fromEntries(names.map((name) => [name, read.settings[name]])) as ReplacementCreditChanges;
    else refused.push({ name: c.name, problems: read.problems });
  }
  if (refused.length) {
    const problems = refused.flatMap((r) => r.problems);
    return {
      ok: false,
      problems: problems.filter((p, i) => problems.findIndex((q) => q.field === p.field && q.code === p.code) === i),
      companies: refused.length < companies.length ? refused.map((r) => r.name) : [],
    };
  }
  return { ok: true, changes, plan: replacementCreditPlan(companies, changes) };
}

/** Every setting that would change in at least one company, with what each company holds now. The number or the date that ends
 *  a credit is null for a company that counts in another unit now. */
export function replacementCreditPlan(companies: readonly ReplacementCreditCompanySettings[], changes: ReplacementCreditChanges): ReplacementCreditPlanLine[] {
  const after = companies.map((c) => withReplacementCreditChanges(c.settings, changes));
  type Read = (s: ReplacementCreditSettings) => string | number | boolean | null;
  const line = (field: ReplacementCreditPlanLine['field'], of: Read): ReplacementCreditPlanLine[] =>
    companies.some((c, i) => of(c.settings) !== of(after[i])) ? [{ field, to: of(after[0]), companies: companies.map((c) => ({ id: c.id, name: c.name, from: of(c.settings) })) }] : [];
  const lines = REPLACEMENT_CREDIT_SETTING_NAMES.flatMap((name): ReplacementCreditPlanLine[] => {
    if (name === 'expiryFixedDay' || name === 'expiryFixedMonth' || changes[name] === undefined) return [];
    const unit = name === 'expiryDays' ? 'days' : name === 'expiryMonths' ? 'months' : null;
    return line(name, (s) => (unit === null || s.expiryUnit === unit ? s[name] : null));
  });
  return after.every((s) => s.expiryUnit === 'fixed_date') ? [...lines, ...line('expiryFixedDate', fixedDateOf)] : lines;
}
