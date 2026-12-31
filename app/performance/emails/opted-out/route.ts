import { getSession } from '@/lib/session';
import { optOutWorkbook, readOptOutList } from '@/packs/performance/service';

export async function GET() {
  const session = await getSession();
  if (!session) return new Response('Not found', { status: 404 });
  try {
    const bytes = optOutWorkbook(await readOptOutList(session));
    return new Response(new Uint8Array(bytes), { headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="opted-out-of-emails.xlsx"',
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
