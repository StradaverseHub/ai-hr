/** The Grade H results as a workbook, for the business group and company picked on the page. Out of reach reads as not found. */
import { requireOnehrAdminAccess } from '@/lib/authz';
import { CORE_DOWNLOAD_HEADERS, XLSX_TYPE } from '@/packs/performance/onehr/core-views-download';
import { downloadGradehResults } from '@/packs/performance/onehr/gradeh-results-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const plain = (message: string, status: number) =>
  new Response(message, { status, headers: { ...CORE_DOWNLOAD_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } });

export async function GET(request: Request): Promise<Response> {
  const s = await requireOnehrAdminAccess();
  const q = new URL(request.url).searchParams, pick = (key: string) => q.get(key)?.slice(0, 300) || undefined;
  try {
    const file = await downloadGradehResults(s, { group: pick('group'), company: pick('company') });
    return new Response(new Uint8Array(file.body), { status: 200,
      headers: { ...CORE_DOWNLOAD_HEADERS, 'Content-Type': XLSX_TYPE, 'Content-Disposition': `attachment; filename="${file.fileName}"` } });
  } catch (error) {
    if (error instanceof Error && error.message === 'Not found.') return plain('Not found.', 404);
    console.error('Grade H results download failed', error);
    return plain('The download is unavailable.', 500);
  }
}
