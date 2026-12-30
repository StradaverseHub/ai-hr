import { getSession } from '@/lib/session';
import { exportResultFile } from '@/packs/performance/service';

export async function GET(_request: Request, { params }: { params: Promise<{ cycleId: string; kind: string }> }) {
  const s = await getSession(), { cycleId, kind } = await params;
  const file = await exportResultFile(s, cycleId, kind);
  if (!file) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(file.bytes), { headers: {
    'Content-Type': file.contentType,
    'Content-Disposition': `attachment; filename="${file.filename}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  } });
}
