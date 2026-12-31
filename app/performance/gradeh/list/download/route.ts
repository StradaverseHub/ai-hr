/** The Grade H people list as a workbook, under the page's own search and filters. Out of reach reads as not found. */
import { requireOnehrAdminAccess } from '@/lib/authz';
import { CORE_DOWNLOAD_HEADERS, XLSX_TYPE } from '@/packs/performance/onehr/core-views-download';
import { SEARCH_FIELDS, type GradehFilter, type SearchField } from '@/packs/performance/onehr/gradeh-people-model';
import { downloadGradehList } from '@/packs/performance/onehr/gradeh-results-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const plain = (message: string, status: number) =>
  new Response(message, { status, headers: { ...CORE_DOWNLOAD_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } });

export async function GET(request: Request): Promise<Response> {
  const s = await requireOnehrAdminAccess();
  const q = new URL(request.url).searchParams, pick = (key: string) => q.get(key)?.slice(0, 200) || undefined;
  const field = pick('in'), route = pick('route');
  const filter: GradehFilter = {
    q: pick('q'), company: pick('company'),
    in: field && Object.hasOwn(SEARCH_FIELDS, field) ? field as SearchField : undefined,
    route: route === 'A' || route === 'B' ? route : undefined,
  };
  try {
    const file = await downloadGradehList(s, filter);
    return new Response(new Uint8Array(file.body), { status: 200,
      headers: { ...CORE_DOWNLOAD_HEADERS, 'Content-Type': XLSX_TYPE, 'Content-Disposition': `attachment; filename="${file.fileName}"` } });
  } catch (error) {
    if (error instanceof Error && error.message === 'Not found.') return plain('Not found.', 404);
    console.error('Grade H list download failed', error);
    return plain('The download is unavailable.', 500);
  }
}
