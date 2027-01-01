import { getTranslations } from 'next-intl/server';
import { renderLeadershipPrinciplesPdf } from '@/lib/leadership-principles-pdf';
import { getSession } from '@/lib/session';
import { exportLeadershipPrinciples, reportOpen } from '@/packs/performance/service';
import { leadershipPrinciplesLabels } from './labels';

/** The PDF of what the page shows, with the same choices. They are checked again against what this reader may see. */
export async function GET(request: Request, { params }: { params: Promise<{ cycleId: string }> }) {
  const s = await getSession(), { cycleId } = await params, q = new URL(request.url).searchParams;
  if (!await reportOpen(s, 'leadership-principles', cycleId)) return new Response('Not found', { status: 404 });
  const report = await exportLeadershipPrinciples(s, cycleId, { bg: q.get('bg') ?? '', company: q.get('company') ?? '', grade: q.get('grade') ?? '' });
  if (!report) return new Response('Not found', { status: 404 });
  const bytes = await renderLeadershipPrinciplesPdf(report, leadershipPrinciplesLabels(report, await getTranslations('performanceAdmin.leadershipPrinciples'), new Date()));
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="leadership-principle-report.pdf"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
