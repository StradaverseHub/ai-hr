import type {ReactNode} from 'react';
import type {TaxBasisCorrectionHistory, TaxBasisCorrectionHistoryEntry} from '@/lib/payroll-tax-basis-notices';

/** Already-translated strings. Server component only: the formatters are plain functions handed down by the page. */
export type TaxBasisHistoryLabels = {
  button: (count: number) => string;
  heading: string;
  intro: string;
  noAccess: string;
  none: string;
  truncated: (count: number) => string;
  colWhen: string;
  colActor: string;
  colReason: string;
  colPrevious: string;
  colNew: string;
  reason: (entry: TaxBasisCorrectionHistoryEntry) => string;
  taxable: (amount: string) => string;
  exempt: (amount: string) => string;
  version: (version: number) => string;
  notRecorded: string;
  when: (iso: string) => string;
  money: (amount: number) => string;
};

/**
 * Board 84c6bd0d — the correction notices moved off the top of the PCB detail page and behind a
 * "View income tax correction history" button. A native details/summary disclosure, so the panel needs
 * no client script and opens from the keyboard. The calculation on the page stays exactly as recorded; the
 * panel only LISTS what was corrected afterwards, with the figures the reviewer confirmed at the time.
 * Nothing renders when there is neither a correction record nor a notice to show.
 */
export function TaxBasisCorrectionHistoryPanel({history, labels, notices, noticeCount}: {
  history: TaxBasisCorrectionHistory;
  labels: TaxBasisHistoryLabels;
  notices: ReactNode;
  noticeCount: number;
}) {
  const count = history.permitted ? history.entries.length : noticeCount;
  if (!history.entries.length && !noticeCount) return null;
  const money = (v: number | null) => (v === null ? labels.notRecorded : labels.money(v));
  const figures = (e: TaxBasisCorrectionHistoryEntry, side: 'before' | 'after') => {
    if (e.kind === 'reprocess') {
      const v = side === 'before' ? e.versionBefore : e.versionAfter;
      return <span>{v === null ? labels.notRecorded : labels.version(v)}</span>;
    }
    const taxable = side === 'before' ? e.beforeTaxable : e.taxable;
    const exempt = side === 'before' ? e.beforeExempt : e.exempt;
    return <span className="block space-y-0.5">
      <span className="block">{labels.taxable(money(taxable))}</span>
      <span className="block">{labels.exempt(money(exempt))}</span>
    </span>;
  };
  return <details className="group w-full rounded-lg border border-border print:hidden" data-tax-correction-history>
    <summary className="inline-flex cursor-pointer list-none items-center rounded-md px-3 py-1.5 text-sm font-medium hover:bg-muted" role="button">
      {labels.button(count)}
    </summary>
    <section aria-label={labels.heading} className="space-y-3 border-t border-border p-4 text-sm">
      <h2 className="font-semibold">{labels.heading}</h2>
      <p className="text-muted-foreground">{labels.intro}</p>
      {!history.permitted
        ? <p>{labels.noAccess}</p>
        : !history.entries.length
          ? <p>{labels.none}</p>
          : <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted/50"><tr>
                  {[labels.colWhen, labels.colActor, labels.colReason, labels.colPrevious, labels.colNew].map(h => <th key={h} scope="col" className="p-2 font-medium">{h}</th>)}
                </tr></thead>
                <tbody>{history.entries.map(e => <tr key={e.kind + e.id} className="border-t border-border align-top" data-tax-correction-entry={e.kind}>
                  <td className="whitespace-nowrap p-2">{labels.when(e.createdAt)}</td>
                  <td className="p-2">{e.actorName}</td>
                  <td className="p-2">{labels.reason(e)}</td>
                  <td className="p-2 tabular-nums">{figures(e, 'before')}</td>
                  <td className="p-2 tabular-nums">{figures(e, 'after')}</td>
                </tr>)}</tbody>
              </table>
            </div>}
      {history.truncated && <p className="text-xs text-muted-foreground">{labels.truncated(history.entries.length)}</p>}
      {notices}
    </section>
  </details>;
}
