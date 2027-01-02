import {getTranslations} from 'next-intl/server';
import {closedAttendanceRefusal} from '../core/attendance-close-guard';
import {attendanceClosedText} from './attendance-close-text';

/** Board 77cc26d7, step 2 — the sentence for a date that HR has closed, in the reader's language; null for any other error. `own`: the employee's
 * own screen. Everybody else (HR, an approver, somebody who files for another) reads who has to unlock it first. */
export async function attendanceClosedMessage(error: unknown, own: boolean): Promise<string | null> {
  const dates = closedAttendanceRefusal(error);
  return dates && attendanceClosedSentence(dates, own);
}
/** The same, where a service gives back the dates instead of the error. */
export async function attendanceClosedSentence(dates: readonly string[], own: boolean): Promise<string> {
  const t = await getTranslations('attendance');
  return attendanceClosedText((key, values) => t(key as never, values as never), dates, own);
}
