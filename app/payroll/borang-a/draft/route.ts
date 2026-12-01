/**
 * Board 6bffcfc9 — THE BORANG A DRAFT: the form drawn for PREVIEW while some people (or the company) still have gaps.
 *
 * WHY A SEPARATE ROUTE, AND NOT `../pdf?draft=1`. The PDF route is a download: it refuses a form that cannot be
 * filed (the loader's gate, `includeIncomplete` never passed — test/borang-a.test.ts pins that). This route is the
 * preview's frame only. It calls the SAME loader with `includeIncomplete: true`, draws with the SAME renderer, and
 * differs in exactly three ways, all of them on purpose:
 *   • `draft: true` — a "DRAF - BUKAN UNTUK DIHANTAR KE KWSP / DRAFT - NOT FOR SUBMISSION" band on EVERY sheet, and
 *     the PDF's title, subject and keywords say draft too;
 *   • ALWAYS `inline`, never `attachment`, under a `-draft` filename: nothing here is a download;
 *   • gaps print as blanks — an empty No. Ahli, "(tiada)" for a wage that was not recorded — never a guessed value.
 * Same scope rule as every sibling (`scopedAdmin` inside the loader): a company this admin does not administer is a
 * bare 404. A route handler, so it has no column in the function-access matrix (only page.tsx files do).
 */
import { borangAFilename } from '@/lib/borang-a';
import { renderBorangAPdf } from '@/lib/borang-a-pdf';
import { readKwspLogo } from '@/lib/kwsp-logo';
import { NO_CONTRIBUTIONS, loadBorangA } from '../shared';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const loaded = await loadBorangA({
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
    // `not-ready` cannot reach here: `includeIncomplete` turns it into the draft itself.
    return new Response('Not found', { status: 404 });
  }

  const pdf = await renderBorangAPdf(loaded.form, { logo: readKwspLogo(), draft: true });
  return new Response(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${borangAFilename(loaded.form, 'pdf').replace(/\.pdf$/, '-draft.pdf')}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
