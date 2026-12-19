import {scopedAdmin} from '@/lib/scope';
import {BulkJobError} from '@/core/bulk-job';
import {BulkJobAuthorityLost} from '@/core/bulk-job-worker';
import {
  ATTENDANCE_BREAKDOWN_XLSX, attendanceBreakdownExportReceipt, readAttendanceBreakdownExportJob, readAttendanceBreakdownExportPart,
} from '@/core/attendance-breakdown-export';

export const runtime = 'nodejs';

/**
 * Board 383bf151 — download one prepared Attendance Breakdown file ("All employees"). Only its requester, only while
 * they still administer every company of the file and those companies are in their selected scope, only for one day,
 * and (for a file carrying ringgit amounts) only while they still hold payroll rights for those companies: the job read
 * checks the creator and companies, and every part is read through app.attendance_breakdown_export_read (migration
 * 10200), which checks them all again with the expiry in the same statement. Read-only.
 */
export async function GET(_request: Request, {params}: {params: Promise<{id: string}>}) {
  const {s, scopeIds} = await scopedAdmin();
  const {id} = await params;
  const missing = () => new Response(null, {status: 404, headers: {'Cache-Control': 'private, no-store'}});
  try {
    const job = await readAttendanceBreakdownExportJob(s, id);
    if (job.state !== 'completed' || job.company_ids.some((companyId) => !scopeIds.includes(companyId))) return missing();
    const receipt = attendanceBreakdownExportReceipt(job.result);
    const first = await readAttendanceBreakdownExportPart(s, id, 0);
    let part = 0;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (part >= receipt.parts) return controller.close();
        const buffer = part === 0 ? first : await readAttendanceBreakdownExportPart(s, id, part);
        controller.enqueue(new Uint8Array(buffer));
        part++;
      },
    });
    return new Response(stream, {
      headers: {
        'Cache-Control': 'private, no-store', 'Vary': 'Cookie', 'Referrer-Policy': 'no-referrer',
        'Content-Length': String(receipt.bytes),
        'Content-Disposition': `attachment; filename="${receipt.filename}.xlsx"`,
        'Content-Type': ATTENDANCE_BREAKDOWN_XLSX,
      },
    });
  } catch (error) {
    if (error instanceof BulkJobError || error instanceof BulkJobAuthorityLost) return missing();
    throw error;
  }
}
