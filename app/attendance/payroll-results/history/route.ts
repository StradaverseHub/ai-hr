/** Board 77cc26d7, step 2 — what happened to one date of one employee since it was first closed. Read when somebody opens the date. Only
 * payroll administrators of the company that closed it get an entry (row rules of migration 11230). */
import {requireAdmin, requireModule} from '@/lib/authz';
import {attendanceCloseHistory} from '@/packs/attendance/service';
import {closeAnswer} from '../close-http';

export const runtime = 'nodejs';
export async function GET(request: Request) {
  const s = await requireAdmin();
  await requireModule('attendance', s);
  const query = new URL(request.url).searchParams;
  return closeAnswer(async () => ({entries: await attendanceCloseHistory(s, {employmentId: query.get('employee') ?? '', date: query.get('date') ?? ''})}));
}
