/**
 * Board 773bab8f — stage one Support Ticket file (POST) or remove one of my staged files (DELETE ?id=). The picker sends
 * one file a request, so five 10 MB files never ride one body. Same-origin only; the byte stream is bounded before it is
 * parsed (lib/notice-upload-request.ts). The owner sniffs the content and decides the type; the name never does.
 * Answers carry no-store and nosniff. A refusal is a code the picker translates.
 */
import { getSession } from '@/lib/session';
import { NoticeUploadRequestError, noticeUploadSameOrigin, readNoticeUploadRequest } from '@/lib/notice-upload-request';
import { ModuleNotEnabledError } from '@/core/entitlements';
import { SupportTicketError, removeSupportTicketUpload, stageSupportTicketUpload } from '@/packs/support-tickets/service';
import { SUPPORT_TICKET_MAX_FILE_BYTES } from '@/lib/support-tickets/model';

const response = (body: unknown, status: number) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });

function refused(error: unknown): Response {
  if (error instanceof NoticeUploadRequestError) return response({ error: error.reason === 'tooLarge' ? 'fileTooLarge' : error.reason }, error.status);
  if (error instanceof ModuleNotEnabledError) return response({ error: 'module' }, 404);
  if (error instanceof SupportTicketError) {
    return response({ error: error.code }, error.code === 'notFound' ? 404 : error.code === 'fileTooLarge' ? 413 : error.code === 'signedIn' ? 401 : 400);
  }
  return response({ error: 'failed' }, 500);
}

export async function POST(request: Request) {
  if (!noticeUploadSameOrigin(request)) return response({ error: 'unavailable' }, 403);
  try {
    const ctx = await getSession();
    const data = await readNoticeUploadRequest(request, SUPPORT_TICKET_MAX_FILE_BYTES);
    const files = data.getAll('file');
    const file = files.length === 1 ? files[0] : null;
    if (!(file instanceof File)) return response({ error: 'file' }, 400);
    if (file.size > SUPPORT_TICKET_MAX_FILE_BYTES) return response({ error: 'fileTooLarge' }, 413);
    const staged = await stageSupportTicketUpload(ctx, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    return response(staged, 201);
  } catch (error) {
    return refused(error);
  }
}

export async function DELETE(request: Request) {
  if (!noticeUploadSameOrigin(request)) return response({ error: 'unavailable' }, 403);
  try {
    const id = new URL(request.url).searchParams.get('id') ?? '';
    await removeSupportTicketUpload(await getSession(), id);
    return response({ removed: true }, 200);
  } catch (error) {
    return refused(error);
  }
}
