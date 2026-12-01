/**
 * Board 6bffcfc9 — THE BBCD DRAFT: the one-page cover drawn for PREVIEW while its Borang A still has gaps.
 *
 * The Borang A draft's twin (../../borang-a/draft/route.ts): the same loader with `includeIncomplete: true` (here
 * `loadBorangBbcd`, which IS `loadBorangA` plus a projection), the same renderer with `draft: true` (the band, the
 * draft metadata), ALWAYS inline under a `-draft` filename. The Amaun Caruman is that Borang A draft's total — from
 * the same figures, never recalculated. The download route (../pdf) is unchanged and still refuses while any gap is
 * open. A route handler, not a guarded page.
 */
import { renderBorangBbcdPdf } from '@/lib/borang-bbcd-pdf';
import { readKwspLogo } from '@/lib/kwsp-logo';
import { borangBbcdFilename } from '@/lib/borang-bbcd';
import { NO_CONTRIBUTIONS } from '../../borang-a/shared';
import { loadBorangBbcd } from '../shared';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const loaded = await loadBorangBbcd({
    companyId: q.get('companyId') ?? '',
    periodKey: q.get('periodKey') ?? '',
    query: q,
    includeIncomplete: true,
  });

  if (!loaded.ok) {
    if (loaded.reason === 'not-found') return new Response('Not found', { status: 404 });
    if (loaded.reason === 'no-batch') {
      return new Response('No payroll run for this month — run payroll first.', { status: 422 });
    }
    if (loaded.reason === 'selection-empty') {
      return new Response('No payroll run for this month matches the payroll cycles you selected.', { status: 422 });
    }
    if (loaded.reason === 'bad-selection') return new Response(loaded.message, { status: 422 });
    if (loaded.reason === 'no-contributions') return new Response(NO_CONTRIBUTIONS, { status: 422 });
    return new Response('Not found', { status: 404 });
  }

  const pdf = await renderBorangBbcdPdf(loaded.bbcd, { logo: readKwspLogo(), draft: true });
  return new Response(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${borangBbcdFilename(loaded.bbcd).replace(/\.pdf$/, '-draft.pdf')}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
