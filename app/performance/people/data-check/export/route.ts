import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { toOpenXmlReport } from '@/lib/report-xlsx';
import * as perf from '@/packs/performance/service';

export async function GET() {
  await requireOnehrAdminAccess();
  const data = await perf.exportDataCheck(await getSession());
  if (!data) return new Response('Not found', { status: 404 });
  const t = await getTranslations('onehr.dataCheck');
  const file = await toOpenXmlReport({
    filename: 'data-check', title: t('title'),
    columns: [t('column.rule'), t('column.code'), t('column.name'), t('column.unit'), t('column.department'), t('column.detail')],
    rows: data.findings.map((f) => [t(`rule.${f.rule}`), f.code ?? '', f.name, f.unit, f.dept ?? '',
      t(`detail.${f.rule}`, { other: f.other ?? '', count: f.count, need: f.need, note: f.note ?? '' })]),
  });
  return new Response(new Uint8Array(file.bytes), { headers: {
    'Content-Type': file.contentType, 'Content-Disposition': 'attachment; filename="data-check.xlsx"',
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  } });
}
