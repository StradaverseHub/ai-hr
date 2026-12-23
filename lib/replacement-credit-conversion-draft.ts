/**
 * cc6006e7 stage 2 (plan points 8 and 9) · THE FOUR CONVERSION TABLES AS THE CONFIGURATION PAGE HOLDS THEM.
 *
 * Pure: what HR typed, box by box, and what it means. HR types where a row starts and its credit; "up to" is worked out from the
 * next start, so two rows can never overlap or leave a gap. A row stays where HR put it while the page is open, whatever is
 * typed in it, and the rows are put in order when they are saved: a table that sorted itself would move the box under the
 * pointer. So the only things that can be wrong are a start that is not a time, a credit out of range, and two equal starts.
 *
 * The authority stays the service (`setToilPolicy`, core/toil.ts), which checks every rule again and refuses rows out of order.
 */
import {
  CONVERSION_DAY_TYPES,
  CONVERSION_LAST_START,
  conversionStepProblems,
  conversionVersionOn,
  sameConversionTables,
  type ConversionDayType,
  type ConversionStep,
  type ConversionTables,
  type ConversionVersion,
} from './replacement-credit-conversion';

/** One row as typed. `key` only tells the rows apart on the page. */
export type ConversionRowDraft = { key: string; hours: string; minutes: string; days: string };
/** `startsOn` is an ISO date or ''. */
export type ConversionDraft = { startsOn: string; tables: Record<ConversionDayType, ConversionRowDraft[]> };

const rowOf = (step: ConversionStep, key: string): ConversionRowDraft => ({
  key,
  hours: String(Math.floor(step.from / 60)),
  minutes: String(step.from % 60).padStart(2, '0'),
  days: step.days.toFixed(2),
});
const everyTable = <T>(of: (day: ConversionDayType) => T): Record<ConversionDayType, T> => ({
  workday: of('workday'),
  off_day: of('off_day'),
  rest_day: of('rest_day'),
  holiday: of('holiday'),
});
const upcomingOf = (versions: readonly ConversionVersion[], today: string) => versions.find((v) => v.startsOn !== null && v.startsOn > today) ?? null;

/** What the page shows when it opens: the change that has not started yet with its date, else the tables that apply today. */
export function conversionDraft(versions: readonly ConversionVersion[], today: string): ConversionDraft {
  const upcoming = upcomingOf(versions, today);
  const { tables } = upcoming ?? conversionVersionOn(versions, today);
  return { startsOn: upcoming?.startsOn ?? '', tables: everyTable((day) => tables[day].map((step) => rowOf(step, `s${step.from}`))) };
}

/** The first date a change may start on: today, or the day after when rules already started today and are in use. */
export function earliestConversionStart(versions: readonly ConversionVersion[], today: string): string {
  const { startsOn } = conversionVersionOn(versions, today);
  return startsOn !== null && startsOn >= today ? new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : today;
}

/** "8" and "30" are 510 minutes; one of the two may be empty. NaN: not a time. */
function startMinutes(row: ConversionRowDraft): number {
  const hours = row.hours.trim();
  const minutes = row.minutes.trim();
  if ((hours === '' && minutes === '') || !/^\d{0,2}$/.test(hours) || !/^\d{0,2}$/.test(minutes) || Number(minutes) > 59) return Number.NaN;
  return Number(hours) * 60 + Number(minutes);
}
/** "0.5", ".5" and "0,5" are half a day: a phone's number pad has a comma in some languages. NaN: not a number of days. */
function creditDays(row: ConversionRowDraft): number {
  const days = row.days.trim().replace(',', '.');
  return /^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(days) ? Number(days) : Number.NaN;
}

export type ConversionRowProblem = 'start' | 'credit' | 'repeated';
/** Where a row ends: `minutes` is the next start, null is no upper limit. Undefined while its own start is not settled. */
export type ConversionRowView = { problem: ConversionRowProblem | null; from: number; upTo: number | null | undefined };

/** One table as typed: each row's problem and end, in the page's order, and the steps in ascending order, null while anything is wrong. */
export function readConversionRows(rows: readonly ConversionRowDraft[]): { views: ConversionRowView[]; firstStart: number | null; problems: number; steps: ConversionStep[] | null } {
  const read = rows.map((row, at) => ({ at, from: startMinutes(row), days: creditDays(row) }));
  const last = (n: number) => (Number.isNaN(n) ? Number.POSITIVE_INFINITY : n);
  // Sorting keeps the order of equal starts, so of two rows that start together the later one is marked.
  const inOrder = [...read].sort((a, b) => (last(a.from) === last(b.from) ? a.at - b.at : last(a.from) - last(b.from)));
  const found = conversionStepProblems(inOrder);
  const problemAt = new Map(inOrder.map((row, i) => [row.at, found[i] as ConversionRowProblem | null]));
  const starts = inOrder.map((r) => r.from).filter((n) => Number.isInteger(n) && n >= 1 && n <= CONVERSION_LAST_START);
  const views = read.map(({ at, from }): ConversionRowView => {
    const settled = starts.includes(from) && starts.indexOf(from) === starts.lastIndexOf(from);
    return { problem: problemAt.get(at) ?? null, from, upTo: settled ? (starts.find((s) => s > from) ?? null) : undefined };
  });
  const problems = views.filter((v) => v.problem !== null).length;
  return { views, firstStart: starts[0] ?? null, problems, steps: problems ? null : inOrder.map(({ from, days }) => ({ from, days })) };
}

const readTables = (draft: ConversionDraft) => everyTable((day) => readConversionRows(draft.tables[day]));
const stepsOf = (read: ReturnType<typeof readTables>): ConversionTables | null =>
  CONVERSION_DAY_TYPES.every((day) => read[day].steps !== null) ? everyTable((day) => read[day].steps!) : null;

/** What a save would send, or what is still wrong. Tables equal to today's need no start date and never carry one. */
export function readConversionDraft(
  draft: ConversionDraft,
  rules: { current: ConversionTables; earliest: string },
): { ok: true; conversion: { startsOn: string | null; tables: ConversionTables } } | { ok: false; problems: Record<ConversionDayType, number>; date: 'missing' | 'early' | null } {
  const read = readTables(draft);
  const problems = everyTable((day) => read[day].problems);
  const tables = stepsOf(read);
  if (!tables) return { ok: false, problems, date: null };
  if (sameConversionTables(tables, rules.current)) return { ok: true, conversion: { startsOn: null, tables } };
  if (draft.startsOn === '') return { ok: false, problems, date: 'missing' };
  return draft.startsOn < rules.earliest ? { ok: false, problems, date: 'early' } : { ok: true, conversion: { startsOn: draft.startsOn, tables } };
}

const sameTyped = (a: readonly ConversionRowDraft[], b: readonly ConversionRowDraft[]) =>
  a.length === b.length && a.every((r, i) => r.hours === b[i].hours && r.minutes === b[i].minutes && r.days === b[i].days);
/** Whether two tables hold the same rules: "4 00 0.5" is "04 0 0.50", in any order. Unfinished typing is compared as typed. */
export function sameConversionRows(a: readonly ConversionRowDraft[], b: readonly ConversionRowDraft[]): boolean {
  const x = readConversionRows(a).steps;
  const y = readConversionRows(b).steps;
  return x && y ? x.length === y.length && x.every((s, i) => s.from === y[i].from && s.days === y[i].days) : sameTyped(a, b);
}

/** The start date that counts: none while the tables are the ones that apply today. */
export function effectiveStartsOn(draft: ConversionDraft, current: ConversionTables): string {
  const tables = stepsOf(readTables(draft));
  return tables && sameConversionTables(tables, current) ? '' : draft.startsOn;
}

/** How many of HR's own choices a save would change: each table is one, and the start date is one. */
export const countConversionChanges = (draft: ConversionDraft, saved: ConversionDraft, current: ConversionTables): number =>
  CONVERSION_DAY_TYPES.filter((day) => !sameConversionRows(draft.tables[day], saved.tables[day])).length
  + (effectiveStartsOn(draft, current) === effectiveStartsOn(saved, current) ? 0 : 1);

/** The page was drawn again from newer rules: every table HR changed keeps what HR typed, every other one takes the newer rows. */
export const rebaseConversionDraft = (draft: ConversionDraft, before: ConversionDraft, now: ConversionDraft): ConversionDraft => ({
  startsOn: draft.startsOn === before.startsOn ? now.startsOn : draft.startsOn,
  tables: everyTable((day) => (sameConversionRows(draft.tables[day], before.tables[day]) ? now.tables[day] : draft.tables[day])),
});

/** What was just saved, as the page goes on holding it: the same rows, in order and written the usual way. */
export function savedConversionDraft(draft: ConversionDraft, startsOn: string | null): ConversionDraft {
  return {
    startsOn: startsOn ?? '',
    tables: everyTable((day) => {
      const rows = draft.tables[day].map((row) => ({ from: startMinutes(row), row: rowOf({ from: startMinutes(row), days: creditDays(row) }, row.key) }));
      return rows.sort((a, b) => a.from - b.from).map((r) => r.row);
    }),
  };
}

const freeKey = (rows: readonly ConversionRowDraft[]): string => {
  let n = rows.length;
  while (rows.some((r) => r.key === `n${n}`)) n++;
  return `n${n}`;
};
/** Add row: one hour after the latest start with the same credit, so it changes nothing until HR does. The first row of an empty table
 *  is 4 hours for half a day. */
export function withRowAdded(rows: readonly ConversionRowDraft[]): ConversionRowDraft[] {
  const { views } = readConversionRows(rows);
  const latest = views.reduce((at, v, i) => (Number.isFinite(v.from) && (at < 0 || v.from >= views[at].from) ? i : at), -1);
  if (latest < 0) return [...rows, rows.length ? { key: freeKey(rows), hours: '', minutes: '', days: '' } : rowOf({ from: 240, days: 0.5 }, freeKey(rows))];
  const from = views[latest].from + 60;
  const added = from <= CONVERSION_LAST_START ? rowOf({ from, days: 0 }, freeKey(rows)) : { key: freeKey(rows), hours: '', minutes: '' };
  return [...rows, { ...added, days: rows[latest].days }];
}

/** Copy from another day type: separate rows with the same values. */
export const copiedRows = (rows: readonly ConversionRowDraft[]): ConversionRowDraft[] => rows.map((row, i) => ({ ...row, key: `c${i}` }));
