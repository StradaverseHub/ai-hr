/**
 * Board b8b9972e — Borang SIP 2A as a PDF. A route handler, not a guarded page: every decision is
 * ../../sip-registration/shared.ts's (`loadSip2a`), so the framed preview and the download are the same bytes.
 * NO DOMAIN EVENT: rendering a form is a read.
 */
import { renderSip2aPdf, sip2aFilename } from '@/lib/sip-2a-pdf';
import { readPerkesoLogo } from '@/lib/agency-logo';
import { loadSip2a } from '../../sip-registration/shared';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const loaded = await loadSip2a({ companyId: q.get('companyId') ?? '', periodKey: q.get('periodKey') ?? '' });
  if (!loaded.ok) {
    if (loaded.reason === 'not-found' || loaded.reason === 'no-access') return new Response('Not found', { status: 404 });
    return new Response(`Cannot produce Borang SIP 2A: the company is missing: ${loaded.headerMissing.join(', ')}.`, { status: 422 });
  }
  const pdf = await renderSip2aPdf(loaded.form, { logo: readPerkesoLogo() });
  const disposition = q.get('disposition') === 'inline' ? 'inline' : 'attachment';
  return new Response(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${disposition}; filename="${sip2aFilename(loaded.form)}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
