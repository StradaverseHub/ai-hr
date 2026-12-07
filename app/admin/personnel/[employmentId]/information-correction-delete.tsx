import Link from 'next/link';
import type { InformationWithdrawalPreview } from '@/lib/information-correction-withdrawal';

/**
 * Board f3d30999 — the Delete review of an Information corrected line (Employment History → Delete). The server
 * review (previewInformationCorrectionWithdrawal, read-only) lists each field now and after the delete, names the
 * earlier corrections that apply again and gives the closed-payroll notice exactly as a movement delete does. The
 * form posts to the Employment History Delete (reverseMovementEventAction), which repeats every check, with the
 * required reason. Every caption arrives translated from the page.
 */
export type InformationCorrectionDeleteLabels = {
  title: string;
  intro: string;
  /** "Saved by NAME on DATE", already formatted; empty when unknown. */
  saved: string;
  savedReason: string;
  field: string;
  now: string;
  after: string;
  kept: string;
  restoredTitle: string;
  /** One line per earlier correction that applies again, keyed by its sequence, already formatted. */
  restored: Record<number, string>;
  /** The closed-payroll notice, already formatted; empty when no closed payroll is affected. */
  closedPayroll: string;
  reason: string;
  reasonPlaceholder: string;
  confirm: string;
  cancel: string;
};

export function InformationCorrectionDeleteCard({ employmentId, preview, error, errorLink = null, labels, fieldLabels, cancelHref, context, action }: {
  employmentId: string;
  preview: InformationWithdrawalPreview | null;
  error: string | null;
  /** Board 87938611 — the record the refusal names (a later movement, correction, salary record or date), already
   *  translated; null when there is nothing to open. */
  errorLink?: { href: string; label: string } | null;
  labels: InformationCorrectionDeleteLabels;
  fieldLabels: Record<string, string>;
  cancelHref: string;
  context: { showCorrected?: string; from?: string };
  action: (data: FormData) => Promise<void>;
}) {
  return (
    <section id="section-information-correction-delete" className="space-y-4 p-4 text-sm" aria-label={labels.title}>
      {error && (
        <div role="alert" className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-destructive">
          <p>{error}</p>
          {errorLink && <Link href={errorLink.href} data-delete-dependent-link="" className="inline-block font-medium underline underline-offset-2">{errorLink.label}</Link>}
        </div>
      )}
      {preview && <>
        <p>{labels.intro}</p>
        {(labels.saved || preview.reason) && (
          <p className="text-muted-foreground" data-delete-saved="">
            {labels.saved}{labels.saved && preview.reason ? ' · ' : ''}{preview.reason ? `${labels.savedReason}: ${preview.reason}` : ''}
          </p>
        )}
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr><th className="p-3">{labels.field}</th><th className="p-3">{labels.now}</th><th className="p-3">{labels.after}</th></tr>
            </thead>
            <tbody>
              {preview.rows.map((row) => (
                <tr key={row.field} className="border-t" data-delete-field={row.field} data-delete-kept={row.kept ? '1' : undefined}>
                  <th className="p-3 font-normal">{fieldLabels[row.field] ?? row.field}</th>
                  <td className="p-3">{row.now ?? '—'}</td>
                  <td className="p-3 font-semibold">{row.kept ? <span className="font-normal text-muted-foreground">{row.now ?? '—'} · {labels.kept}</span> : row.after ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {preview.restoredCorrections.length > 0 && (
          <div role="note" data-delete-restored="" className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:bg-amber-950 dark:text-amber-100">
            <p className="font-semibold">{labels.restoredTitle}</p>
            <ul className="list-disc space-y-1 pl-5">
              {preview.restoredCorrections.map((c) => <li key={c.sequence}>{labels.restored[c.sequence]}</li>)}
            </ul>
          </div>
        )}
        {labels.closedPayroll && (
          <p role="note" data-delete-closed-payroll="" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:bg-amber-950 dark:text-amber-100">{labels.closedPayroll}</p>
        )}
        <form action={action} className="space-y-3">
          <input type="hidden" name="employmentId" value={employmentId} />
          <input type="hidden" name="informationCorrectionEventId" value={preview.eventId} />
          <input type="hidden" name="movementPage" value="history" />
          <input type="hidden" name="showCorrected" value={context.showCorrected ?? ''} />
          <input type="hidden" name="from" value={context.from ?? ''} />
          <label htmlFor="information-correction-delete-reason" className="block space-y-1">
            <span className="block font-medium">{labels.reason}</span>
            <textarea id="information-correction-delete-reason" name="reason" required minLength={3} maxLength={1000} placeholder={labels.reasonPlaceholder}
              className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm" />
          </label>
          <div className="flex justify-end gap-2">
            <Link href={cancelHref} className="rounded-md border px-4 py-2 font-medium">{labels.cancel}</Link>
            <button type="submit" className="rounded-md bg-destructive px-4 py-2 font-medium text-destructive-foreground">{labels.confirm}</button>
          </div>
        </form>
      </>}
    </section>
  );
}
