'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Button, tableDateCls } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { ScrollRegion } from '@/components/ui/scroll-region';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import type { LeaveBenefitDateHistoryAnswer } from './leave-benefit-date-actions';

type History = Extract<LeaveBenefitDateHistoryAnswer, { status: 'ok' }>;

/**
 * 7ee0135e revision 3 — "View history" on the Benefit Effective card, read only when it is opened. Two lists, newest first:
 * the Job Grade periods Employment History gives with the entitlement tables of each (the table the card used to show), and
 * every benefit effective date with who set it, who ended it, when and why.
 */
export function LeaveBenefitDateHistory({ open, onClose, employmentId, load }: {
  open: boolean;
  onClose: () => void;
  employmentId: string;
  load: (employmentId: string) => Promise<LeaveBenefitDateHistoryAnswer>;
}) {
  const t = useTranslations('people.detail.benefitEffective');
  return (
    <Drawer open={open} onOpenChange={(next) => { if (!next) onClose(); }} title={t('history.title')} width="wide" closeLabel={t('history.close')}>
      <HistoryBody employmentId={employmentId} load={load} />
    </Drawer>
  );
}

/** Mounted with the open panel, so every opening reads again. */
function HistoryBody({ employmentId, load }: { employmentId: string; load: (employmentId: string) => Promise<LeaveBenefitDateHistoryAnswer> }) {
  const t = useTranslations('people.detail.benefitEffective');
  const [round, setRound] = useState(0);
  const [history, setHistory] = useState<History | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    load(employmentId).then(
      (answer) => {
        if (!current) return;
        if (answer.status === 'ok') setHistory(answer);
        else setFailed(answer.message);
      },
      () => { if (current) setFailed(''); },
    );
    return () => { current = false; };
  }, [employmentId, load, round]);
  const again = useCallback(() => { setFailed(null); setRound((n) => n + 1); }, []);

  if (failed !== null) {
    return (
      <div role="alert" className="space-y-2 text-sm text-destructive">
        <p>{failed || t('history.failed')}</p>
        <Button type="button" size="sm" variant="outline" onClick={again}>{t('tryAgain')}</Button>
      </div>
    );
  }
  if (!history) return <p role="status" className="text-sm text-muted-foreground">{t('history.loading')}</p>;
  return (
    // The panel's own room, scrolled here and not by the panel, so a long history is seen to go on. The bar is at the panel's edge.
    <div className="relative h-full">
      <ScrollRegion label={t('history.title')} testId="benefit-effective-history" className="-mr-5 h-full space-y-6 overflow-y-auto pr-5 text-sm">
        <section>
          <h3 className="font-medium">{t('history.dates')}</h3>
          {history.dates.length === 0 ? <p className="mt-2 text-muted-foreground">{t('history.noDates')}</p> : <Dates dates={history.dates} />}
        </section>
        <section>
          <h3 className="font-medium">{t('history.grades')}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{t('intro')}</p>
          {history.periods.length === 0 ? <p className="mt-2 text-muted-foreground">{t('empty')}</p> : <Periods periods={history.periods} />}
        </section>
      </ScrollRegion>
    </div>
  );
}

/** Wider than a phone: `label` names the part that scrolls sideways there. The room below the last row is the bar's. */
function Table({ label, heads, children }: { label: string; heads: readonly string[]; children: ReactNode }) {
  return (
    <div className="relative mt-2">
      <ScrollRegion label={label} className="overflow-x-auto pb-2">
        <table className="w-full min-w-xl text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">{heads.map((head) => <th key={head} scope="col" className="py-1 pr-3 font-medium">{head}</th>)}</tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </ScrollRegion>
    </div>
  );
}

function Dates({ dates }: { dates: History['dates'] }) {
  const t = useTranslations('people.detail.benefitEffective');
  const none = useTranslations('people.detail')('gradeNone');
  const by = (at: string, who: string | null) => (who ? t('history.by', { when: formatDmyTime(at), who }) : formatDmyTime(at));
  /** Two grades where the earlier one's table was kept, and otherwise the grade the date was set in. */
  const gradeOf = (row: History['dates'][number]) => {
    const grade = row.gradeId ? (row.gradeName ?? t('notRecorded')) : none;
    return row.keptGradeId ? t('history.move', { from: row.keptGradeName ?? t('notRecorded'), to: grade }) : grade;
  };
  return (
    <Table label={t('history.dates')} heads={[t('history.colDate'), t('history.colMove'), t('history.colSet'), t('history.colEnded')]}>
      {dates.map((row) => (
        <tr key={row.id} className="border-t border-border align-top" data-testid={`benefit-effective-date-${row.id}`}>
          <td className={`py-1.5 pr-3 ${tableDateCls}`}>{formatDmy(row.benefitOn)}</td>
          <td className="py-1.5 pr-3">{gradeOf(row)}</td>
          <td className="py-1.5 pr-3">
            <p>{by(row.setAt, row.setBy)}</p>
            {row.carriedOn ? <p className="text-xs text-muted-foreground">{t('history.carriedOn')}</p> : row.reason && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{t('history.reason', { reason: row.reason })}</p>}
          </td>
          <td className="py-1.5">
            {row.endedAt === null ? <span className="font-medium text-primary">{t(row.toCome ? 'history.toCome' : 'history.inUse')}</span> : (
              <>
                <p>{row.endedKind ? t(`history.ended.${row.endedKind}`) : ''}</p>
                <p className="text-xs text-muted-foreground">{by(row.endedAt, row.endedBy)}</p>
                {row.endedReason && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{t('history.reason', { reason: row.endedReason })}</p>}
              </>
            )}
          </td>
        </tr>
      ))}
    </Table>
  );
}

function Periods({ periods }: { periods: History['periods'] }) {
  const t = useTranslations('people.detail.benefitEffective');
  const none = useTranslations('people.detail')('gradeNone');
  return (
    <Table label={t('history.grades')} heads={[t('colStart'), t('colEnd'), t('colGrade'), t('colTable')]}>
      {periods.map((period) => (
        <tr key={period.startDate} className="border-t border-border align-top" data-testid={`benefit-effective-row-${period.startDate}`}>
          <td className={`py-1.5 pr-3 ${tableDateCls}`}>{formatDmy(period.startDate)}</td>
          <td className={`py-1.5 pr-3 ${tableDateCls}`}>{formatDmy(period.endDate)}</td>
          <td className="py-1.5 pr-3">{!period.gradeKnown ? t('notRecorded') : period.gradeId ? (period.gradeName ?? t('notRecorded')) : none}</td>
          <td className="py-1.5">
            {period.tables === null ? <em>{t('notRecorded')}</em> : period.tables.length === 0 ? t('noTablesConfigured') : (
              <ul className="space-y-0.5">
                {period.tables.map((row) => (
                  <li key={row.leaveTypeId}>
                    {t('tableLine', { leaveType: row.leaveTypeName, table: row.tableName === null ? t('noTable') : row.viaDefault ? `${row.tableName} ${t('defaultTable')}` : row.tableName })}
                  </li>
                ))}
              </ul>
            )}
          </td>
        </tr>
      ))}
    </Table>
  );
}
