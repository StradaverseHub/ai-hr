/** Board 77cc26d7, step 2 — one check of Close Attendance, for the person who started it (row security on bulk_job). Without `group`: how it
 * goes. With it: the employees of that group, 50 at a time. */
import {requireAdmin, requireModule} from '@/lib/authz';
import type {CloseCheckGroup} from '@/lib/attendance-close';
import {readAttendanceCloseCheck} from '@/packs/attendance/service';
import {closeAnswer} from '../../close-http';

export const runtime = 'nodejs';
const GROUPS: readonly CloseCheckGroup[] = ['ready', 'waiting', 'clock', 'other'];
export async function GET(request: Request, {params}: {params: Promise<{jobId: string}>}) {
  const s = await requireAdmin();
  await requireModule('attendance', s);
  const {jobId} = await params, query = new URL(request.url).searchParams, group = GROUPS.find((one) => one === query.get('group')), [employmentId, companyId] = (query.get('after') ?? '').split('.');
  return closeAnswer(() => readAttendanceCloseCheck(s, group ? {checkId: jobId, group, ...(employmentId && companyId ? {after: {employmentId, companyId}} : {})} : {checkId: jobId, limit: 0, watch: true}));
}
