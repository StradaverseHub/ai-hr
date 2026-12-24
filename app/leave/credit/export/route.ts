/**
 * r389 bc3e203d · c507f512 · 2af612d5 · REPLACEMENT CREDIT REQUEST, EXPORTED — "it downloads exactly what you are looking at".
 *
 * WHOSE ROWS. The SAME two reads the page uses, which resolve the signed-in person's employments themselves. No
 * employment or person id is read off the query string at all, so a download of somebody else's credits is not a
 * value that can be typed. Pattern: app/attendance/request-status/export/route.ts.
 *
 * WHICH ROWS. The page's own join, query parser and filter (lib/leave-credit-history.ts), so the tab and the filters
 * narrow the file exactly as they narrow the screen (test/r389-leave-credit-history.test.ts compares the two). Paging
 * is ignored on purpose: the file is the whole filtered list, not the ten rows of one page. Like the screen, it stays
 * readable when the add-on is off.
 *
 * WHAT IS IN IT. The screen's columns: day figures and dates, never how much of a credit was used or is left, and no
 * money (the reads select none). Credited / Deducted is a plain signed number, so a spreadsheet can add it up; the day
 * HR took a credit back, which the screen prints under the figure, has its own last column. Column headers stay English (ADR-0047 §9: the payload is read by external tools); the
 * values that name a state are the viewer's words, as on screen.
 */
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { myEmployment } from '@/core/read';
import { ownCreditScreenFacts } from '@/core/own-leave-screens';
import { listOwnLeaveCreditHistory } from '@/packs/leave/service';
import { serializeReport, type ReportFormat } from '@/lib/report-export';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { formatDmy } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { DAY_TYPE_LABEL_KEY, applyCreditRequestFilters, creditRequestRows, parseCreditRequestQuery } from '@/lib/leave-credit-history';

export const runtime = 'nodejs'; // pdf-lib needs the Node runtime (serializeReport dispatches to it)

const FORMATS: ReportFormat[] = ['csv', 'xlsx', 'pdf'];

/** English, in the screen's column order (View and Cancel have nothing to export). Not exported: a route file may
 * export only its handlers and segment config. */
const EXPORT_COLUMNS = ['Date', 'Date Worked', 'Day Type', 'Requested (days)', 'Credited / Deducted (days)', 'Expiry Date', 'Approval Status', 'Source', 'Reversed by HR on'] as const;
const WIDTHS = [14, 14, 18, 16, 24, 14, 16, 20, 18];

/** RFC 5987 Content-Disposition: an ASCII-safe fallback plus a UTF-8-encoded `filename*`. */
function contentDisposition(base: string, ext: string): string {
  const full = `${base}.${ext}`;
  const ascii = full.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(full).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export async function GET(req: Request) {
  const s = await getSession();
  const me = await myEmployment(s);
  if (!me) return new Response('Forbidden', { status: 403 });

  const url = new URL(req.url);
  const fmtRaw = url.searchParams.get('format');
  const format: ReportFormat = FORMATS.includes(fmtRaw as ReportFormat) ? (fmtRaw as ReportFormat) : 'xlsx';
  const { filters } = parseCreditRequestQuery(Object.fromEntries(url.searchParams.entries()));

  const t = await getTranslations('leaveCreditHistory');
  const tLeave = await getTranslations('leave');
  const tRequest = await getTranslations('replacementRequest');

  try {
    const [lines, facts] = await Promise.all([listOwnLeaveCreditHistory(s), ownCreditScreenFacts(s)]);
    const { rows } = applyCreditRequestFilters(creditRequestRows(lines, facts), filters);
    if (rows.length === 0) return new Response(t('emptyFiltered'), { status: 404 });

    const date = (iso: string | null) => (iso ? formatDmy(iso) : '');
    const body = rows.map((r) => [
      formatDmy(r.date),
      date(r.workedDate),
      r.dayType ? tRequest(DAY_TYPE_LABEL_KEY[r.dayType]) : '',
      formatDays(r.requestedDays, { placeholder: '' }),
      formatDays(r.creditedDays, { placeholder: '' }),
      date(r.expiresOn),
      r.status ? tLeave(`status.${r.status}`) : '',
      r.source === 'other' ? '' : t(`source.${r.source}`),
      date(r.reversedOn),
    ]);

    const stamp = todayInKualaLumpur().replace(/-/g, '');
    const base = `ReplacementCreditRequest_${me.employeeCode ?? me.employmentId}_${stamp}`;
    const { bytes, contentType, ext } = await serializeReport(
      {
        filename: base,
        title: t('title'),
        columns: [...EXPORT_COLUMNS],
        rows: body,
        layout: {
          header: [me.name, me.employeeCode, me.position, me.company].filter(Boolean).join(' · '),
          description: `Produced ${formatDmy(todayInKualaLumpur())} (Malaysia time)`,
          orientation: 'landscape',
          widths: WIDTHS,
          freeze: 1,
        },
      },
      format,
    );
    return new Response(new Uint8Array(bytes), {
      headers: { 'Content-Type': contentType, 'Content-Disposition': contentDisposition(base, ext) },
    });
  } catch (e) {
    console.error('replacement credit request export failed', e);
    return new Response('Could not generate the export — please try again.', { status: 500 });
  }
}
