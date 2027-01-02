/** Board 77cc26d7, step 2 — how one closing goes and what it did, for the person who started it (row security on bulk_job). */
import {requireAdmin, requireModule} from '@/lib/authz';
import {readAttendanceClose} from '@/packs/attendance/service';
import {closeAnswer} from '../../close-http';

export const runtime = 'nodejs';
export async function GET(_request: Request, {params}: {params: Promise<{jobId: string}>}) {
  const s = await requireAdmin();
  await requireModule('attendance', s);
  const {jobId} = await params;
  return closeAnswer(() => readAttendanceClose(s, jobId, {watch: true}));
}
