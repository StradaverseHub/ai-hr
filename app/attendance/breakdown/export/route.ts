import {buffer} from 'node:stream/consumers';
import {getLocale, getTranslations} from 'next-intl/server';
import {scopedAdmin} from '@/lib/scope';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {readEmployeeChoices} from '@/core/employee-choice';
import {ATTENDANCE_RANGE_MAX_DAYS} from '@/packs/attendance/service';
import {
  ATTENDANCE_BREAKDOWN_XLSX, AttendanceBreakdownExportRefused, attendanceBreakdownWorkbook, statusWords,
} from '@/core/attendance-breakdown-export';
import {resolveMyAttendanceRange} from '../../my-records/range';

export const runtime = 'nodejs';

/**
 * Board 383bf151 — Attendance Breakdown › Export › "Selected employee": the screen's employee and date range as an .xlsx
 * file, built in this request (one employee, at most ATTENDANCE_RANGE_MAX_DAYS days).
 *
 * The SAME door as the screen: scopedAdmin, then the employee is authorized by the same scope-fenced employee-choice
 * read the screen's panel uses (an employee outside the caller's companies is never `selected`). The range is resolved
 * by the screen's one range owner, so the file covers exactly the days the screen would show. Ringgit amounts follow the
 * screen's rule (core/attendance-breakdown-read.ts). Read-only; nothing is stored.
 */
export async function GET(request: Request) {
  const {s, scopeIds} = await scopedAdmin();
  const params = new URL(request.url).searchParams;
  const sp = {emp: params.get('emp') ?? undefined, from: params.get('from') ?? undefined, to: params.get('to') ?? undefined};
  const range = resolveMyAttendanceRange(sp, todayInKualaLumpur(), ATTENDANCE_RANGE_MAX_DAYS);
  const refuse = (status: number) => new Response(null, {status, headers: {'Cache-Control': 'private, no-store'}});
  if (!sp.emp || range.refusal) return refuse(400);
  const choices = await readEmployeeChoices(s, {companyIds: scopeIds, labelMode: 'names', selectedId: sp.emp});
  const selected = choices.selected;
  if (!selected) return refuse(404);
  const [tr, locale] = await Promise.all([getTranslations('attendance'), getLocale()]);
  const t = (key: string, values?: Record<string, string | number>) => tr(`breakdownReview.${key}` as never, values as never);
  try {
    const workbook = attendanceBreakdownWorkbook(s, [selected.employmentId], range.from, range.to,
      {t, status: statusWords((key) => tr(key as never))});
    // One employee and at most ATTENDANCE_RANGE_MAX_DAYS rows: built whole, so a failed read is an error, not a cut file.
    const bytes = await buffer(workbook.stream);
    const code = (selected.employeeCode ?? 'employee').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40) || 'employee';
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'private, no-store', 'Vary': 'Cookie', 'Referrer-Policy': 'no-referrer', 'Content-Language': locale,
        'Content-Disposition': `attachment; filename="attendance-breakdown-${code}-${range.from}-${range.to}.xlsx"`,
        'Content-Type': ATTENDANCE_BREAKDOWN_XLSX,
      },
    });
  } catch (error) {
    if (error instanceof AttendanceBreakdownExportRefused) return refuse(400);
    throw error;
  }
}
