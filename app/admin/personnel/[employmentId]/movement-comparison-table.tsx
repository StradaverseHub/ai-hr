export type MovementComparisonRow = {
  key: string;
  label: string;
  before: string | null | undefined;
  after: string | null | undefined;
};

/** One table for ordinary comparisons and retained exit information. It receives
 * authorised display values only; no current-employment state is inferred here.
 *
 * Board ba3d0460 — with no Before (the First Hired row) it is a two-column table, Field | Initial details: the
 * employee's starting record, with no Before column to fill. With `corrected` (a Group Join Date Correction) it lists
 * the corrected values first and folds the full Before/After comparison under a closed disclosure. */
export function MovementComparisonTable({rows, hasBefore, labels, exit, corrected}: {
  rows: MovementComparisonRow[];
  hasBefore: boolean;
  labels: {field: string; before: string; after: string; initialDetails: string};
  exit?: {title: string; note: string; column: string};
  corrected?: {title: string; showBefore: string};
}) {
  if (corrected && hasBefore) {
    const changed = rows.filter(row => (row.before ?? null) !== (row.after ?? null));
    return <section data-testid="movement-corrected-values" className="border-t border-border" aria-label={corrected.title}>
      <h3 className="px-4 pt-4 text-sm font-medium text-foreground">{corrected.title}</h3>
      <dl className="divide-y divide-border">
        {changed.map(row => <div key={row.key} className="grid grid-cols-2 gap-4 px-4 py-2.5 text-sm">
          <dt className="break-words text-muted-foreground">{row.label}</dt>
          <dd className="break-words font-medium text-foreground">{row.after ?? '—'}</dd>
        </div>)}
      </dl>
      <details className="border-t border-border">
        <summary className="cursor-pointer px-4 py-3 text-sm text-primary">{corrected.showBefore}</summary>
        <MovementComparisonTable rows={rows} hasBefore labels={labels} />
      </details>
    </section>;
  }
  return <table className="w-full table-fixed border-t border-border text-sm">
    {exit && <caption className="caption-top border-t border-border px-4 py-3 text-left">
      <span className="block font-medium text-foreground">{exit.title}</span>
      <span className="mt-1 block text-sm text-muted-foreground">{exit.note}</span>
    </caption>}
    <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
      <tr>
        <th scope="col" className="break-words px-2 py-2 font-medium sm:px-4">{labels.field}</th>
        {hasBefore && <th scope="col" className="break-words px-2 py-2 font-medium sm:px-4">{labels.before}</th>}
        <th scope="col" className="break-words px-2 py-2 font-medium sm:px-4">{exit?.column ?? (hasBefore ? labels.after : labels.initialDetails)}</th>
      </tr>
    </thead>
    <tbody className="divide-y divide-border">
      {rows.map(row => {
        const changed = hasBefore && (row.before ?? null) !== (row.after ?? null);
        return <tr key={row.key} className={changed ? 'bg-primary/5' : undefined}>
          <th scope="row" className="break-words px-2 py-2.5 text-left font-normal text-muted-foreground sm:px-4">{row.label}</th>
          {hasBefore && <td className="break-words px-2 py-2.5 text-foreground sm:px-4">{row.before ?? '—'}</td>}
          <td className={`break-words px-2 py-2.5 font-medium sm:px-4 ${changed ? 'text-primary' : 'text-foreground'}`}>{row.after ?? '—'}</td>
        </tr>;
      })}
    </tbody>
  </table>;
}
