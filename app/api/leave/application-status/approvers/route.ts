import { AuthRequiredError } from '@/lib/auth-errors';
import { capacityAwareRoute } from '@/lib/database-degraded';
import { InquiryQueryError } from '@/lib/leave-inquiry-query';
import { scopedSession } from '@/lib/scope';
import { leaveApplicationApprovers } from '@/packs/leave/service';

const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization', 'X-Content-Type-Options': 'nosniff' };

/**
 * Board 40efe4ea — the people the Current approver filter of Leave > HR > Application History offers: whoever an
 * application in this HR administrator's companies is waiting for now. A read, with no parameter: the session and the
 * companies chosen in the header decide everything, and the reader refuses anybody but an HR administrator.
 */
export const GET = capacityAwareRoute(async function GET(request: Request) {
  if (new URL(request.url).search) return Response.json({ error: 'invalid' }, { status: 400, headers });
  try {
    const { s, scopeIds } = await scopedSession();
    return Response.json(await leaveApplicationApprovers(s, scopeIds, request.signal), { headers });
  } catch (error) {
    if (error instanceof AuthRequiredError) return Response.json({ error: 'authentication' }, { status: 401, headers });
    if (error instanceof InquiryQueryError) return Response.json({ error: 'forbidden' }, { status: 403, headers });
    return Response.json({ error: 'unavailable' }, { status: 503, headers });
  }
});
