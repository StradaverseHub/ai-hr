/** Board 77cc26d7, step 2 — how many employees of the list have each Attendance Status. The page asks for it after it has opened, because the
 * answer is about everybody the filters choose and not only about one page. Same guard and same filters as the page, without the status. */
import {attendanceJobJson} from '@/lib/attendance-job-http';
import {requireAdmin, requireModule} from '@/lib/authz';
import {attendancePayCloseCounts} from '@/packs/attendance/service';
import {attendancePayFilterOf} from '../filters';
import {attendancePayScope} from '../scope';

export const runtime = 'nodejs';
export async function GET(request: Request) {
  const s = await requireAdmin();
  await requireModule('attendance', s);
  const {scopeIds} = await attendancePayScope(s);
  return attendanceJobJson(await attendancePayCloseCounts(s, attendancePayFilterOf(Object.fromEntries(new URL(request.url).searchParams), scopeIds).filter));
}
