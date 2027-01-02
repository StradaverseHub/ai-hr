'use server';

/**
 * Board 77cc26d7, step 2 — Close Attendance and Unlock Attendance on Attendance Payroll Results.
 *  - startAttendanceCheckAction: starts the check of who can be closed. It changes no attendance.
 *  - closeAttendanceAction: closes what that check found, with the missing clockings HR accepted.
 *  - stopAttendanceCloseAction: stops the person's own check or closing.
 *  - unlockAttendanceAction: opens closed dates again, with a reason.
 * Each answers with a value and the window draws the page below the frame again (ADR 0181 rule 4). requireAdmin stays outside the try.
 * Who may act at which company is decided in packs/attendance/close-access.ts; here the address only narrows it.
 */
import {BULK_JOB_ALREADY_RUNNING, BULK_JOB_BEING_INSTALLED, BulkJobError} from '@/core/bulk-job';
import type {AcceptedClock, CloseFailure} from '@/lib/attendance-close';
import {requireAdmin, requireModule} from '@/lib/authz';
import {publicErrorMessage} from '@/lib/public-error';
import {AttendanceCloseRefused, attendanceCloseAccess, attendancePayListIds, startAttendanceClose, startAttendanceCloseCheck, stopAttendanceClose, unlockAttendance} from '@/packs/attendance/service';
import {attendancePayFilterOf, type AttendancePaySearch} from './filters';
import {attendancePayScope} from './scope';

export type CloseRefusal = {ok: false; code: CloseFailure; dates: string[]; /** Only for `unknown`: the sentence of the error. */ error?: string};
export type CloseAnswer<T extends object = object> = ({ok: true} & T) | CloseRefusal;

const refused = (code: CloseFailure): CloseRefusal => ({ok: false, code, dates: []});
async function answer<T extends object>(work: () => Promise<T | CloseRefusal>): Promise<CloseAnswer<T>> {
  try {
    const done = await work();
    return 'ok' in done ? done as CloseRefusal : {ok: true, ...done as T};
  } catch (error) {
    if (error instanceof AttendanceCloseRefused) return {ok: false, code: error.reason, dates: [...error.dates]};
    if (error instanceof BulkJobError && error.message === BULK_JOB_ALREADY_RUNNING) return refused('running');
    if (error instanceof BulkJobError && error.message === BULK_JOB_BEING_INSTALLED) return refused('installing');
    return {ok: false, code: 'unknown', dates: [], error: publicErrorMessage(error)};
  }
}

/** `employmentIds`: the ticked employees; null: everyone in the list the address describes. */
export async function startAttendanceCheckAction(asked: {search: AttendancePaySearch; from: string; to: string; employmentIds: string[] | null; operationKey: string}): Promise<CloseAnswer<{jobId: string}>> {
  const s = await requireAdmin();
  await requireModule('attendance', s);
  const {scopeIds} = await attendancePayScope(s);
  return answer(async () => {
    const {companyId, filter, inverted} = attendancePayFilterOf(asked.search, scopeIds), may = new Set((await attendanceCloseAccess(s)).close), companyIds = filter.companyIds.filter((id) => may.has(id));
    // The page leaves out a company that is not the reader's and shows their others. Here that would lock dates nobody asked for.
    if (!companyIds.length || (asked.search.company && !companyId)) return refused('permission');
    if (inverted) return refused('range');
    // A list that no filter narrows is everybody the companies employed, and the check finds them itself.
    const ids = asked.employmentIds ?? (filter.departmentId || filter.q || filter.unsentOnly || filter.status ? await attendancePayListIds(s, {...filter, companyIds}) : undefined);
    if (ids === null) return refused('too_many');
    return startAttendanceCloseCheck(s, {companyIds, ...(ids ? {employmentIds: ids} : {}), from: String(asked.from), to: String(asked.to), operationKey: String(asked.operationKey)});
  });
}
export async function closeAttendanceAction(asked: {checkId: string; accept: AcceptedClock[]; operationKey: string}): Promise<CloseAnswer<{jobId: string}>> {
  const s = await requireAdmin();
  await requireModule('attendance', s);
  return answer(() => startAttendanceClose(s, {checkId: String(asked.checkId), operationKey: String(asked.operationKey),
    accept: asked.accept.map((row) => ({employmentId: String(row.employmentId), date: String(row.date), remark: String(row.remark)}))}));
}
export async function stopAttendanceCloseAction(jobId: string): Promise<CloseAnswer> {
  const s = await requireAdmin();
  await requireModule('attendance', s);
  return answer(async () => {
    await stopAttendanceClose(s, String(jobId));
    return {};
  });
}
export async function unlockAttendanceAction(asked: {employmentIds: string[]; from: string; to: string; reason: string}): Promise<CloseAnswer<{employees: number; days: number; allowances: number; nothingToUnlock: number}>> {
  const s = await requireAdmin();
  await requireModule('attendance', s);
  return answer(() => unlockAttendance(s, {employmentIds: asked.employmentIds.map(String), from: String(asked.from), to: String(asked.to), reason: String(asked.reason)}));
}
