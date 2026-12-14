import {ownErrorIdForDigest} from '@/core/error-record-read';
import {getSession} from '@/lib/session';

const headers = {'Cache-Control': 'private, no-store', Vary: 'Cookie'};

/**
 * Board a8305c22 — the Error ID the error screen shows (components/degraded-state.tsx): the signed-in person's own record
 * for the page error with this digest, or the ID derived the same way the server derived it when the record could not be
 * saved (signed out, or the database is down). Reveals nothing about other accounts: a derived ID is a hash.
 */
export async function GET(request: Request): Promise<Response> {
  const digest = new URL(request.url).searchParams.get('digest') ?? '';
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(digest)) return Response.json({error: 'invalid'}, {status: 400, headers});
  let session = null;
  try {session = await getSession();} catch {session = null;}
  try {
    return Response.json({errorId: await ownErrorIdForDigest(session, digest)}, {headers});
  } catch {
    return Response.json({error: 'unavailable'}, {status: 503, headers});
  }
}
