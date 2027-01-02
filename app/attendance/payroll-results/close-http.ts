import 'server-only';

/** Board 77cc26d7, step 2 — the reads that the Close Attendance window makes while it is open. */
import {BulkJobError} from '@/core/bulk-job';
import {attendanceJobHttpError, attendanceJobJson} from '@/lib/attendance-job-http';
import {AttendanceCloseRefused} from '@/packs/attendance/service';

/** The answer of a read. 404: the job or the date is not this person's, or no longer there; the window stops asking. Anything else is asked again. */
export async function closeAnswer(read: () => Promise<unknown>): Promise<Response> {
  try {
    return attendanceJobJson(await read());
  } catch (error) {
    if (error instanceof AttendanceCloseRefused || (error instanceof BulkJobError && error.status === 404)) return Response.json({error: 'unavailable'}, {status: 404, headers: {'Cache-Control': 'private, no-store'}});
    return attendanceJobHttpError(error);
  }
}
