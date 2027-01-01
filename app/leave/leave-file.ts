/**
 * Board 0c66303a — the two files HR downloads about leave: the leave records (Leave > HR > Application History, Export) and the leave
 * balances (Leave Management, Export Balances). What both share: how a file is sent, and how a refusal reads. And the columns of the
 * records, in one place, because the address the file had before still serves it.
 */
import { getTranslations } from 'next-intl/server';
import { formatDays } from '@/lib/day-format';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { durationLabel } from '@/lib/leave-duration';
import { InquiryQueryError } from '@/lib/leave-inquiry-query';
import { toCsvReport, toXlsxReport, type ReportData } from '@/lib/report-export';

export function leaveFileResponse(data: ReportData, format: string): Response {
  const file = format === 'xlsx' ? toXlsxReport(data) : toCsvReport(data);
  return new Response(Buffer.from(file.bytes), {
    headers: { 'Content-Type': file.contentType, 'Content-Disposition': `attachment; filename="${data.filename}.${file.ext}"` },
  });
}

/** Filters that cannot be read, and a file that is too long, in the reader's language. Any other error is not ours to explain. */
export async function leaveFileRefusal(error: unknown): Promise<Response> {
  if (!(error instanceof InquiryQueryError)) throw error;
  const t = await getTranslations('leave.inquiry');
  return new Response(t(error.message.startsWith('Export exceeds') ? 'exportLimit' : error.message.startsWith('Results changed') ? 'exportChanged' : 'invalidQuery'), { status: 400 });
}

type RecordRow = {
  id: string; employeeCode: string | null; employee: string; company: string; department: string | null; startDate: string; endDate: string;
  days: string | number; durationType: string; hours: string | number | null; halfDayEdge: string | null; typeCode: string | null; leaveType: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'; reason: string | null; hasDocument: boolean; appliedOn: Date | string; decidedAt: Date | string | null;
};
/** The file of leave records. It says whether a document is attached, and never holds the document. */
export async function leaveRecordsFile(rows: readonly RecordRow[], filename: string): Promise<ReportData> {
  const t = await getTranslations('leave'), tInq = await getTranslations('leave.inquiry');
  // Instants, not dates: they are printed as the day in Malaysia.
  const day = (v: Date | string | null) => (v ? todayInKualaLumpur(new Date(v)) : '');
  return {
    filename,
    title: (await getTranslations('leaveApplicationStatus.export'))('file'),
    columns: [
      t('filters.employeeId'), t('filters.reference'), t('colEmployee'), t('filters.company'), t('filters.department'), t('filters.dateFrom'), t('filters.dateTo'),
      t('colDays'), tInq('colLeaveCode'), t('colStatus'), tInq('colReason'), tInq('colAttachment'), t('colApplied'), tInq('colFinalApproval'),
    ],
    rows: rows.map((r) => {
      const duration = durationLabel(t, r.durationType, r.hours, r.halfDayEdge);
      return [
        r.employeeCode ?? '', `#${r.id.slice(0, 8)}`, r.employee, r.company, r.department ?? '', r.startDate, r.endDate,
        `${formatDays(r.days)}${duration ? ` ${duration}` : ''}`, r.typeCode ?? r.leaveType, t(`status.${r.status}`), r.reason ?? '', r.hasDocument ? tInq('attachmentYes') : '', day(r.appliedOn), day(r.decidedAt),
      ];
    }),
  };
}
