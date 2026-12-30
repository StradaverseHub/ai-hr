import { AuthRequiredError } from '@/lib/auth-errors';
import { capacityAwareRoute } from '@/lib/database-degraded';
import { InquiryQueryError } from '@/lib/leave-inquiry-query';
import { isSameOriginBrowserRequest } from '@/lib/request-origin';
import { companyContextForPage, scopedSession } from '@/lib/scope';
import { leaveCalendarPeople } from '@/packs/leave/service';

const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization', 'X-Content-Type-Options': 'nosniff' };
/** The longest body in bytes: one hundred letters of any alphabet, and the braces around them. */
const BODY_MAX = 2048;

async function searchOf(request: Request): Promise<string> {
  if (new URL(request.url).search || !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '') || !request.body) throw new InquiryQueryError('Invalid body');
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  for (let size = 0, part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > BODY_MAX) { await reader.cancel(); throw new InquiryQueryError('Invalid body'); }
    chunks.push(part.value);
  }
  let body: unknown;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); } catch { throw new InquiryQueryError('Invalid body'); }
  const search = body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 1 ? (body as { search?: unknown }).search : undefined;
  if (typeof search !== 'string') throw new InquiryQueryError('Invalid body');
  return search;
}

/**
 * Board ff39792c — the employee search of Leave > Leave Calendar: name or Employee ID, among the people the signed-in person
 * sees on the calendar and nobody else (core/leave-calendar.ts). A read: it is a POST so that what is typed is in no address
 * and no access log.
 */
export const POST = capacityAwareRoute(async function POST(request: Request) {
  if (!isSameOriginBrowserRequest(request)) return Response.json({ error: 'origin' }, { status: 403, headers });
  try {
    const { s, scopeIds } = await scopedSession(), search = await searchOf(request), { allowed } = await companyContextForPage(s);
    return Response.json(await leaveCalendarPeople(s, { allowedIds: allowed.map((c) => c.id), scopeIds }, search), { headers });
  } catch (error) {
    const status = error instanceof AuthRequiredError ? 401 : error instanceof InquiryQueryError ? 400 : 503;
    return Response.json({ error: status === 401 ? 'authentication' : status === 400 ? 'invalid' : 'unavailable' }, { status, headers });
  }
});
