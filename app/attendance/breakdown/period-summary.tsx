import { getLocale, getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import { fmtDayDate } from '@/components/attendance-format';
import type { BreakdownPeriod } from '@/core/attendance-breakdown-read';
import { moneyText, postingText } from '@/core/attendance-breakdown-sheet';

/**
 * Board 383bf151 — the Attendance Breakdown's period summary strip: attendance allowance, absence deduction and other
 * attendance deduction results, which Payroll works out once per period and which are never split across days (that
 * would invent figures Payroll never uses). Server component; every figure arrives from
 * core/attendance-breakdown-read.ts, amounts already hidden where the caller has no payroll rights.
 */
export async function AttendanceBreakdownPeriodSummary({ periods, amountsHidden }: { periods: BreakdownPeriod[]; amountsHidden: boolean }) {
  const [t, locale] = await Promise.all([getTranslations('attendance'), getLocale()]);
  const rt = (key: string, values?: Record<string, string | number>) => t(`breakdownReview.${key}` as never, values as never);
  const kindText = {
    allowance: t('breakdownReview.kind.allowance'),
    absence: t('breakdownReview.kind.absence'),
    formula: t('breakdownReview.kind.formula'),
  };
  const unitText = {
    minutes: t('breakdownReview.unit.minutes'),
    hours: t('breakdownReview.unit.hours'),
    days: t('breakdownReview.unit.days'),
    amount: t('breakdownReview.unit.amount'),
  };
  const DASH = '—';
  const th = 'whitespace-nowrap px-2 py-2 font-medium';
  const thNum = `${th} text-right`;
  const td = 'whitespace-nowrap px-2 py-2 text-muted-foreground';
  const tdNum = `${td} text-right tabular-nums`;
  return (
    <Card className="overflow-hidden" data-period-summary="">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-medium">{t('breakdownReview.periodTitle')}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{t('breakdownReview.periodHint')}</p>
        {amountsHidden && <p className="mt-1 text-xs text-muted-foreground">{t('breakdownReview.moneyHiddenNote')}</p>}
      </div>
      {periods.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">{t('breakdownReview.periodEmpty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-max min-w-full text-sm">
            <thead className="bg-muted text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className={th}>{t('breakdownReview.col.type')}</th>
                <th className={th}>{t('breakdownReview.col.code')}</th>
                <th className={th}>{t('breakdownReview.col.periodFrom')}</th>
                <th className={th}>{t('breakdownReview.col.periodTo')}</th>
                <th className={th}>{t('breakdownReview.col.payItemName')}</th>
                <th className={th}>{t('breakdownReview.col.qualified')}</th>
                <th className={thNum}>{t('breakdownReview.col.quantity')}</th>
                <th className={thNum}>{t('breakdownReview.col.amount')}</th>
                <th className={th}>{t('breakdownReview.col.posting')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {periods.map((p, i) => (
                <tr key={i}>
                  <td className={td}>{kindText[p.kind]}</td>
                  <td className={td}>{p.code ? `${p.code}${p.description ? ` — ${p.description}` : ''}` : DASH}</td>
                  <td className={`${td} tabular-nums`}>{fmtDayDate(p.periodFrom, locale)}</td>
                  <td className={`${td} tabular-nums`}>{fmtDayDate(p.periodTo, locale)}</td>
                  <td className={td}>{p.payItemCode ? `${p.payItemCode} — ${p.payItemName ?? ''}` : DASH}</td>
                  <td className={td}>{p.qualified === null ? DASH : p.qualified ? t('breakdownReview.yes') : t('breakdownReview.no')}</td>
                  <td className={tdNum}>{p.quantity ? `${p.quantity.value} ${unitText[p.quantity.unit]}` : DASH}</td>
                  <td className={tdNum}>{moneyText(p.amount, rt)}</td>
                  <td className={td}>{postingText(p.posting, rt)}{p.posting.state === 'sent' ? ` · ${p.posting.payMonth}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
