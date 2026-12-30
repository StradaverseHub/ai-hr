import { getTranslations } from 'next-intl/server';
import { requireModule } from '@/lib/authz';
import { toOpenXmlReport } from '@/lib/report-xlsx';
import { chairStarsFor } from '@/packs/performance/onehr/chair-review-service';

export const runtime = 'nodejs';

const COLUMNS = ['name', 'employeeId', 'jobTitle', 'businessGroup', 'unit', 'department', 'jobGrade', 'lineManager', 'kpiBand', 'potentialBand', 'talentStatus'] as const;

/** The Stars and Super Stars of the Executive Chairman's Talent Box, as picked on the page. */
export async function GET(request: Request): Promise<Response> {
  const s = await requireModule('performance');
  const q = new URL(request.url).searchParams;
  const stars = await chairStarsFor(s, { group: q.get('group'), unit: q.get('unit') });
  if (!stars) return new Response('Not found', { status: 404 });
  const t = await getTranslations('onehr.chairReview');
  const title = t('stars.title');
  const file = await toOpenXmlReport({
    filename: 'stars', title: `${title} - ${stars.scope ?? t('allGroups')}`, columns: COLUMNS.map((c) => t(`stars.${c}`)), rows: stars.rows,
  });
  const name = encodeURIComponent(`${title} - ${stars.scope ?? t('allGroups')}.xlsx`).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(new Uint8Array(file.bytes), { headers: {
    'Content-Type': file.contentType, 'Content-Disposition': `attachment; filename="stars.xlsx"; filename*=UTF-8''${name}`,
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  } });
}
