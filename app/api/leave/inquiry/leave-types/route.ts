import { getLocale } from 'next-intl/server';
import { listLeaveTypes } from '@/core/read';
import { AuthRequiredError } from '@/lib/auth-errors';
import { isAdmin } from '@/lib/authz';
import { capacityAwareRoute } from '@/lib/database-degraded';
import { getSession } from '@/lib/session';

const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization', 'X-Content-Type-Options': 'nosniff' };

/**
 * Board 0c66303a — the leave types Export Balances of Leave Management can be narrowed by: the active ones, by name, in the language of
 * the screen. Read when its box is opened, and not with every view of that page. A read, with no parameter, for HR administrators, who
 * are the ones who get the file (app/admin/leave-config/leave-management/export/route.ts).
 */
export const GET = capacityAwareRoute(async function GET(request: Request) {
  if (new URL(request.url).search) return Response.json({ error: 'invalid' }, { status: 400, headers });
  try {
    const session = await getSession();
    if (!isAdmin(session)) return Response.json({ error: 'forbidden' }, { status: 403, headers });
    const leaveTypes = await listLeaveTypes(session, { locale: await getLocale() });
    return Response.json({ leaveTypes: leaveTypes.map(({ id, name }) => ({ id, name })) }, { headers });
  } catch (error) {
    if (error instanceof AuthRequiredError) return Response.json({ error: 'authentication' }, { status: 401, headers });
    return Response.json({ error: 'unavailable' }, { status: 503, headers });
  }
});
