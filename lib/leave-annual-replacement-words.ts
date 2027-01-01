/**
 * a57a182b — what the employee, HR and the approver are told about approved Annual Leave on the same dates, in one place: the apply
 * form, Approvals, Approve on Behalf, Application Status and the phone print the same sentences (`leave.annualReplacement`).
 * Which dates and how many days is worked out by the service (core/leave.ts); nothing is counted here.
 */
import { formatDmy } from './date-display';
import type { AnnualReplacementBlock, AnnualReplacementMark, AnnualReplacementPreview } from './leave-annual-replacement';
import { datePeriods } from './leave-history-view';

/** Who reads it: the employee about their own leave, somebody who applies for them, or whoever decides. */
export type ReplacementAudience = 'own' | 'other' | 'approver';
export type ReplacementLine = { key: string; values: Record<string, string | number> };
export type ReplacementWords = {
  /** The leave cannot be approved (or not sent, for half a day) until something else is done. */
  stop: boolean;
  /** The heading and the sentences, as keys of `leave.annualReplacement`. */
  heading: 'title' | 'titleBlocked';
  lines: ReplacementLine[];
};

/** `12-Jan-2027 and 13-Jan-2027`; three days or more in a row become a period. `range` puts its two ends in words. */
export function replacementDatesText(dates: readonly string[], locale: string, range: (from: string, to: string) => string): string {
  const parts = datePeriods(dates).map(({ from, to }) => (from === to ? formatDmy(from) : range(formatDmy(from), formatDmy(to))));
  return new Intl.ListFormat(locale === 'en' ? 'en-GB' : locale, { type: 'conjunction' }).format(parts);
}

/** Why an approval was refused, as a key of `leave.annualReplacement`. */
export const REPLACEMENT_BLOCK_KEY: Record<AnnualReplacementBlock, string> = {
  emergency: 'blockedEmergency', closedPayroll: 'blockedClosedPayroll', halfDay: 'blockedHalfDay',
};

/**
 * The sentences for one application. `last`: the reader's approval is the last one, so the dates move when they press Approve;
 * with more levels to come the sentence says "when it is approved", because their own approval changes nothing yet.
 */
export function annualReplacementWords(preview: AnnualReplacementPreview, p: {
  typeName: string; audience: ReplacementAudience; last: boolean; locale: string; range: (from: string, to: string) => string;
}): ReplacementWords {
  const { audience, typeName: type } = p;
  const datesOf = (dates: readonly string[]) => replacementDatesText(dates, p.locale, p.range);
  const own = audience === 'own', lines: ReplacementLine[] = [], stops: ReplacementLine[] = [];
  const going = preview.overlaps.filter((overlap) => overlap.block === null);
  for (const overlap of preview.overlaps) {
    const period = overlap.annualStart === overlap.annualEnd ? formatDmy(overlap.annualStart) : p.range(formatDmy(overlap.annualStart), formatDmy(overlap.annualEnd));
    const dates = overlap.dates === null ? period : datesOf(overlap.dates);
    if (overlap.block === 'halfDay') stops.push({ key: audience === 'approver' ? 'blockedHalfDay' : own ? 'fullDayOwn' : 'fullDayOther', values: { type, dates } });
    else if (overlap.block === 'emergency') stops.push({ key: audience === 'approver' ? 'blockedEmergency' : own ? 'emergencyOwn' : 'emergencyOther', values: { type, dates } });
    else if (overlap.inside) lines.push(overlap.dates === null ? { key: 'insideSomeDates', values: {} } : { key: 'insideDates', values: { dates, count: overlap.dates.length } });
    else if (overlap.dates === null) lines.push({ key: 'otherSomeDates', values: { period } });
    else lines.push({ key: own ? 'ownDates' : 'otherDates', values: { dates, count: overlap.dates.length, period } });
  }
  // One date that cannot move stops all of them: what would go back is then not said, because nothing does.
  if (stops.length > 0) return { stop: true, heading: 'titleBlocked', lines: stops };
  if (going.length > 0) {
    const who = audience === 'approver' && p.last ? 'approver' : own ? 'own' : 'other';
    const days = Math.round(going.reduce((sum, overlap) => sum + (overlap.days ?? 0), 0) * 100) / 100;
    const unpaid = Math.round(going.reduce((sum, overlap) => sum + overlap.unpaidDays, 0) * 100) / 100;
    if (going.some((overlap) => overlap.days === null)) lines.push({ key: who === 'approver' ? 'approverReturnsSome' : 'otherReturnsSome', values: { type } });
    else if (days === 0) lines.push({ key: `${who}ReturnsNone`, values: { type } });
    else {
      lines.push({ key: `${who}Returns`, values: { type, days } });
      if (unpaid > 0) lines.push({ key: 'unpaidFirst', values: { days: unpaid } });
    }
    if (preview.closedYear) lines.push({ key: 'closedYear', values: { days: preview.closedYear.days, date: formatDmy(preview.closedYear.endedOn) } });
  }
  return { stop: false, heading: 'title', lines };
}

/** A refusal (core/leave-annual-replacement.ts annualReplacementRefusal) in the reader's language. */
export function replacementRefusalText(refusal: { key: string; dates: readonly string[] }, typeName: string, locale: string, t: (key: string, values?: Record<string, string | number>) => string): string {
  return t(refusal.key, { type: typeName, count: refusal.dates.length, dates: replacementDatesText(refusal.dates, locale, (from, to) => t('period', { from, to })) });
}

type PlainText = (key: string, values?: Record<string, string | number | ((chunks: string) => string)>) => string | null;
/** The same as plain text, for the phone: a heading and its sentences. Null when there is nothing to say. */
export function annualReplacementPlain(preview: AnnualReplacementPreview | null | undefined, t: PlainText, p: {
  typeName: string; audience: ReplacementAudience; last: boolean; locale: string;
}): { stop: boolean; heading: string; lines: string[] } | null {
  if (!preview || preview.overlaps.length === 0) return null;
  const words = annualReplacementWords(preview, { ...p, range: (from, to) => t('period', { from, to }) ?? `${from} - ${to}` });
  const heading = t(words.heading), lines = words.lines.flatMap((line) => t(line.key, { ...line.values, b: (chunks) => chunks }) ?? []);
  return heading === null || lines.length === 0 ? null : { stop: words.stop, heading, lines };
}

/** After the approval, one stored application in words: the "Adjusted" label, one sentence, and the other leave it is about. */
export type ReplacementNote = { adjusted: string | null; text: string; others: { id: string; period: string }[] };
/** `t` reads `leave.annualReplacement`. The same sentence on the employee's own list, for HR and on the phone. */
export function replacementNote(mark: AnnualReplacementMark | null | undefined, t: (key: string, values?: Record<string, string | number>) => string): ReplacementNote | null {
  if (!mark) return null;
  const period = (leave: { startDate: string; endDate: string }) =>
    leave.startDate === leave.endDate ? formatDmy(leave.startDate) : t('period', { from: formatDmy(leave.startDate), to: formatDmy(leave.endDate) });
  if (mark.replacedBy) return { adjusted: null, text: t(`reason_${mark.replacedBy.reason}`), others: [{ id: mark.replacedBy.id, period: period(mark.replacedBy) }] };
  if (mark.replaced.length > 0) return { adjusted: null, text: t('replacedNote'), others: mark.replaced.map((leave) => ({ id: leave.id, period: period(leave) })) };
  return mark.adjusted && { adjusted: t('adjusted'), others: [],
    text: mark.adjusted.on ? t('adjustedNote', { replaced: mark.adjusted.replaced, total: mark.adjusted.total, date: formatDmy(mark.adjusted.on) }) : t('adjusted') };
}
