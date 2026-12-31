import { requireModule } from '@/lib/authz';
import { openBudget } from '@/packs/strategy-scorecard/onehr/csf-budget-store';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

/** A Budget PDF, shown in the browser. Who may read it is asked on every request; not found for everyone else, and never kept by a cache. */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const session = await requireModule('performance');
  const { file } = await params;
  const pdf = UUID.test(file) ? await openBudget(session, file) : null;
  if (!pdf) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const plain = pdf.name.replace(/[^a-zA-Z0-9._ -]/g, '_');
  const full = encodeURIComponent(pdf.name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(new Uint8Array(pdf.content), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${plain}"; filename*=UTF-8''${full}`,
      'Content-Length': String(pdf.content.byteLength),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
