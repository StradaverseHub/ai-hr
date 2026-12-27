/**
 * 3f49a779 · one attendance day's clock records in the order they happened, and paired into lines for reading.
 *
 * Reading only: no hours are worked out here. A clock record is a time of day with no date, and a day's work can run past
 * midnight, so a record earlier than the day's first clock-in happened on the next day. Pure, with no database import, so the
 * reader (core/attendance.ts) and the panel use one rule.
 */

export type ClockRecord = { at: string; direction: 'in' | 'out'; place: string | null };
export type OrderedClockRecord = ClockRecord & { nextDay: boolean };
export type ClockTime = { at: string; nextDay: boolean };
export type ClockRecordLine = { clockIn: ClockTime | null; clockOut: ClockTime | null; places: string[] };

/** `08:54` and `08:54:00` are the same time. */
const withSeconds = (time: string) => (time.length === 5 ? `${time}:00` : time);
const earlier = (a: string, b: string) => withSeconds(a) < withSeconds(b);

export function orderClockRecords(firstClockIn: string | null, records: readonly ClockRecord[]): OrderedClockRecord[] {
  return records
    .map((record) => ({ ...record, nextDay: firstClockIn !== null && earlier(record.at, firstClockIn) }))
    .sort((a, b) =>
      Number(a.nextDay) - Number(b.nextDay)
      || withSeconds(a.at).localeCompare(withSeconds(b.at))
      // Clocked out and in again in the same second: the clock-out closes the line before.
      || Number(a.direction === 'in') - Number(b.direction === 'in'));
}

/** The day row's own two times, for a day that has no single records behind them. */
export function dayRowTimes(clockIn: string | null, clockOut: string | null): { clockIn: ClockTime | null; clockOut: ClockTime | null } {
  return {
    clockIn: clockIn === null ? null : { at: clockIn, nextDay: false },
    clockOut: clockOut === null ? null : { at: clockOut, nextDay: clockIn !== null && earlier(clockOut, clockIn) },
  };
}

/** A clock-in opens a line and a clock-out closes it. One without the other keeps a line of its own. */
export function clockRecordLines(records: readonly OrderedClockRecord[]): ClockRecordLine[] {
  const lines: ClockRecordLine[] = [];
  let open: ClockRecordLine | null = null;
  for (const { at, nextDay, direction, place } of records) {
    const line: ClockRecordLine = direction === 'out' && open ? open : { clockIn: null, clockOut: null, places: [] };
    if (line !== open) lines.push(line);
    line[direction === 'in' ? 'clockIn' : 'clockOut'] = { at, nextDay };
    if (place !== null && !line.places.includes(place)) line.places.push(place);
    open = direction === 'in' ? line : null;
  }
  return lines;
}

/** Minutes after the attendance date's midnight, so a time on the next day comes after every time on the day itself. */
export function clockTimeMinutes({ at, nextDay }: ClockTime): number {
  return Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5)) + (nextDay ? 1440 : 0);
}

/** `21:55`, or in the caller's words for a time on the next day. */
export function clockTimeText(time: ClockTime | null, nextDay: (time: string) => string): string | null {
  if (time === null) return null;
  const at = time.at.slice(0, 5);
  return time.nextDay ? nextDay(at) : at;
}
