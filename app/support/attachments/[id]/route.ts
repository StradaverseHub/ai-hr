/**
 * Board 773bab8f — download one Support Ticket file. Always a download (Content-Disposition: attachment), never shown
 * inline, with nosniff and no-store. The database's read rules decide whether this person may have it (internal-note
 * files: the desk only); anyone else, a wrong id and a switched-off module all get the same 404. Every download writes
 * an audit event (support-ticket.attachment-downloaded) in the same transaction as the read.
 */
import { getSession } from '@/lib/session';
import { ModuleNotEnabledError } from '@/core/entitlements';
import { SupportTicketError, downloadSupportTicketAttachment } from '@/packs/support-tickets/service';
import { supportTicketDownloadDisposition } from '@/lib/support-tickets/files';

const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let file;
  try {
    file = await downloadSupportTicketAttachment(await getSession(), id);
  } catch (error) {
    if (error instanceof ModuleNotEnabledError || error instanceof SupportTicketError) return notFound();
    throw error;
  }
  if (!file) return notFound();
  return new Response(new Uint8Array(file.content), {
    status: 200,
    headers: {
      'Content-Type': file.contentType,
      'Content-Disposition': supportTicketDownloadDisposition(file.fileName),
      'Content-Length': String(file.content.length),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}
