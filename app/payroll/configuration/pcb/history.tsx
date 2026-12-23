import Link from 'next/link';
import { Button } from '@/components/ui';
import { formatDmy } from '@/lib/date-display';
import { archiveStatutoryComponentAction } from '../actions';

export type TaxYearHistoryRow = {
  id: string;
  /** `all` = a whole saved version (every body), `pcb` = an override of the PCB body alone. */
  scope: 'all' | 'pcb';
  version: string;
  effectiveFrom: string;
  notes: string | null;
  archivedAt: string | null;
};

/** 07fa93d7 — the saved versions that supply PCB for ONE tax year, newest first. A whole version also carries EPF, SOCSO and
 *  EIS, so it is archived from the Overview, where that is said; an override of PCB alone is archived here. */
export function TaxYearHistory({ rows, empty, t }: { rows: TaxYearHistoryRow[]; empty: string; t: (key: string) => string }) {
  if (rows.length === 0) return <p className="mt-2 text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs font-medium text-muted-foreground">
          <tr>
            <th className="py-1.5 pr-4 font-medium">{t('version')}</th>
            <th className="py-1.5 pr-4 font-medium">{t('pcbHistoryCovers')}</th>
            <th className="py-1.5 pr-4 font-medium">{t('effectiveFrom')}</th>
            <th className="py-1.5 pr-4 font-medium">{t('fieldNotes')}</th>
            <th className="py-1.5 font-medium" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-border align-top">
              <td className="py-2 pr-4">
                <span className="font-mono">{row.version}</span>
                {row.archivedAt && (
                  <span className="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{t('archived')}</span>
                )}
              </td>
              <td className="py-2 pr-4">{t(row.scope === 'all' ? 'pcbHistoryAll' : 'pcbHistoryOnly')}</td>
              <td className="whitespace-nowrap py-2 pr-4 tabular-nums">{formatDmy(row.effectiveFrom)}</td>
              <td className="py-2 pr-4 text-muted-foreground">{row.notes ?? '—'}</td>
              <td className="py-2 text-right">
                {row.archivedAt ? null : row.scope === 'all' ? (
                  <Link href="/payroll/configuration" className="text-xs text-primary underline-offset-2 hover:underline">
                    {t('viewBody')}
                  </Link>
                ) : (
                  <form action={archiveStatutoryComponentAction}>
                    <input type="hidden" name="id" value={row.id} />
                    <Button type="submit" variant="ghost" size="sm">{t('archive')}</Button>
                  </form>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
