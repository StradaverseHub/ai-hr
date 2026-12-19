/**
 * Board 6e7d2d2f — download one supporting file of a Payroll Transaction Submission. The submitter and the company's
 * reviewers only (row security of payroll_txn_submission_attachment, migration 10180); every refusal is a 404, so a
 * probe cannot tell "does not exist" from "not yours". Attachment disposition, private no-store caching and nosniff, as
 * the movement-document download (app/admin/personnel/[employmentId]/movement-documents/[documentId]/route.ts).
 */
import { requireModule } from '@/lib/authz';
import { readSubmissionAttachment } from '@/packs/payroll/service';

export async function GET(_request: Request, { params }: { params: Promise<{ attachmentId: string }> }) {
  const s = await requireModule('payroll');
  const { attachmentId } = await params;
  const file = await readSubmissionAttachment(s, attachmentId);
  if (!file) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(file.content), {
    headers: {
      'Content-Type': file.mimeType,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
