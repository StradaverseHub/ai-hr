import {
  personnelDetailsExportReceipt, readPersonnelDetailsExportJob, readPersonnelDetailsExportPart,
} from '@/core/personnel-details-export';
import { BulkJobError } from '@/core/bulk-job';
import { BulkJobAuthorityLost } from '@/core/bulk-job-worker';
import { requireWorkforceAccess } from '@/lib/workforce-authz';

export const runtime = 'nodejs';

/**
 * Board 5b6320fd — download one prepared "All Employee Details" file. Only its requester, only while their Workforce
 * view still reaches every company of the file, only for one day: readPersonnelDetailsExportJob checks the creator and
 * the companies, and every part is read through app.personnel_details_export_read (migration 8730), which checks them
 * again with the expiry in the same statement. Read-only, like the synchronous download (no DomainEvent).
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { s, companyIds } = await requireWorkforceAccess({ personnelList: true });
  const { id } = await params;
  try {
    const job = await readPersonnelDetailsExportJob(s, id);
    if (job.state !== 'completed' || job.company_ids.some((companyId) => !companyIds.includes(companyId))) {
      return new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
    }
    const receipt = personnelDetailsExportReceipt(job.result);
    const first = await readPersonnelDetailsExportPart(s, id, 0);
    let part = 0;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (part >= receipt.parts) return controller.close();
        const buffer = part === 0 ? first : await readPersonnelDetailsExportPart(s, id, part);
        controller.enqueue(new Uint8Array(buffer));
        part++;
      },
    });
    return new Response(stream, {
      headers: {
        'Cache-Control': 'private, no-store', 'Vary': 'Cookie', 'Referrer-Policy': 'no-referrer',
        'Content-Length': String(receipt.bytes),
        'Content-Disposition': `attachment; filename="${receipt.filename}.xlsx"`,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
    });
  } catch (error) {
    if (error instanceof BulkJobError || error instanceof BulkJobAuthorityLost) {
      return new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
    }
    throw error;
  }
}
