import { getSession } from '@/lib/session';
import { isAdmin } from '@/lib/authz';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { readSearchField } from '@/lib/people-search';
import { exportFeedback } from '@/packs/performance/onehr/journey-feedback-report';
import { peopleSearchExtras } from '@/packs/performance/onehr/people-find-service';

export async function GET(request: Request) {
  const s = await getSession();
  if (!isAdmin(s)) return new Response('Not found', { status: 404 });
  const q = new URL(request.url).searchParams;
  const bytes = await exportFeedback(s, {
    cycle: q.get('cycle') ?? undefined, persona: q.get('persona') ?? undefined, group: q.get('group') ?? undefined,
    q: q.get('q') ?? undefined, in: readSearchField(q.get('in') ?? undefined, peopleSearchExtras),
  });
  if (!bytes) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="ai_plus_feedback-${todayInKualaLumpur()}.xlsx"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
