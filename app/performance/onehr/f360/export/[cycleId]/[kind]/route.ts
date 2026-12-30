import { getSession } from '@/lib/session';
import { exportF360 } from '@/packs/performance/onehr/f360-export-service';
import { reportOpen } from '@/packs/performance/service';
import { buildF360Workbook } from '@/packs/performance/onehr/f360-xlsx';

export async function GET(_request: Request, { params }: { params: Promise<{ cycleId: string; kind: string }> }) {
  const s = await getSession(), { cycleId, kind } = await params;
  if (kind !== 'responses' && kind !== 'results') return new Response('Not found', { status: 404 });
  if (!await reportOpen(s, `f360-${kind}`, cycleId)) return new Response('Not found', { status: 404 });
  const bytes = buildF360Workbook(await exportF360(s, cycleId, kind), new Date());
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="360-${kind}.xlsx"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
