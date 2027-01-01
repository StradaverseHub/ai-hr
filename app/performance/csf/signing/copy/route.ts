import { requireModule } from '@/lib/authz';
import { csfPathOpen } from '@/packs/strategy-scorecard/onehr/csf-gate';
import { openSignedCopy } from '@/packs/strategy-scorecard/onehr/csf-signed-copy-store';
import { budgetScopeOf } from '../budget/scope';

export const runtime = 'nodejs';

const PRIVATE = { 'Cache-Control': 'private, no-store', Vary: 'Cookie', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };

/** The reader's own signed copy, as a download. Who may open it is asked on every request; one answer when it is not theirs, not stored or not a place at all. */
export async function GET(req: Request) {
  const session = await requireModule('performance');
  const asked = new URL(req.url).searchParams;
  const at = budgetScopeOf({ fy: asked.get('fy') ?? undefined, group: asked.get('group') ?? undefined, unit: asked.get('unit') ?? undefined });
  const pdf = at && await csfPathOpen(session, '/csf/commit/copy') && await openSignedCopy(session, at);
  if (!pdf) return new Response('There is no signed copy here for you to open.', { status: 404, headers: { ...PRIVATE, 'Content-Type': 'text/plain; charset=utf-8' } });
  return new Response(new Uint8Array(pdf.content), {
    headers: { ...PRIVATE, 'Content-Type': 'application/pdf', 'Content-Length': String(pdf.content.byteLength), 'Content-Disposition': `attachment; filename="${pdf.name}"` },
  });
}
