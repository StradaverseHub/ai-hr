import Link from 'next/link';
import type { AssignmentRecordSource } from '@/core/assignment-record-source';
import { InformationCorrectionDrawer } from '../information-correction-form';

/**
 * Board eb01800b — the Employment History line for a dated record that is not a career movement (an
 * Information-Only Correction, an organisation-structure update or an untagged assignment change). Every caption
 * arrives translated from the page. View opens the record's facts in place; Correct (maintain authority, never for
 * an organisation-structure update) opens Information-Only Correction on the record's Effective Date.
 *
 * Board f3d30999 — an Information corrected line has the same three actions as a movement: View (with the earlier
 * versions of an edited correction), Edit (the same correction form on that correction's Effective Date; the save
 * names the edited correction, so the list keeps one line) and Delete (the movement delete permission; it opens the
 * review of what goes back, then asks for the reason). A deleted correction's line is hidden with the other corrected
 * entries and, when shown, is marked Deleted with who, when and why.
 *
 * Board 63a82cd0 — when the line cannot offer Edit or Delete, a "Why no Edit or Delete" disclosure says why in plain
 * words and names the right place (the page builds the text from the projection's reason and the viewer's access).
 * View also shows the reason HR gave when the correction was saved, and each earlier version's.
 *
 * Board ba3d0460 — an Information corrected line's View leads with the CORRECTED VALUES (each field's final value),
 * its Effective Date, reason and who recorded it; the values before the correction are folded under a closed
 * disclosure. Nothing is dropped: the before → after lines are the same ones, one click away.
 */
export type MovementRecordChangeLabels = {
  title: string;
  badge: string;
  /** "by NAME on DATE" or "recorded on DATE", already formatted; empty when unknown. */
  recorded: string;
  noFields: string;
  view: string;
  changed: string;
  before: string;
  after: string;
  effectiveDate: string;
  correct: string;
  hint: string;
  /** Board f3d30999 */
  edit: string;
  delete: string;
  earlierVersions: string;
  /** Each earlier version's "saved by NAME on DATE", keyed by event id, already formatted. */
  earlierRecorded: Record<string, string>;
  deletedBadge: string;
  /** "Deleted by NAME on DATE · REASON", already formatted; empty unless the correction was deleted. */
  deleted: string;
  /** Board 63a82cd0 — the caption of the correction's reason in View. */
  reason: string;
  /** Board 63a82cd0 — the disclosure's caption ("Why no Edit or Delete") and its plain explanation, already
   *  formatted; empty when the line offers every action it can. */
  whyNoActions: string;
  unavailable: string;
  /** Board 87938611 — the screen that changes a correction another screen recorded (Correct hire details, Direct
   *  Superior), already translated; absent otherwise. */
  unavailableLink?: { href: string; label: string };
  /** Board ba3d0460 — "Corrected values" and "Show values before this correction". */
  correctedValues: string;
  showBefore: string;
};

export function MovementRecordChangeSummary({ record, fieldLabels, labels }: {
  record: AssignmentRecordSource;
  fieldLabels: Record<string, string>;
  labels: MovementRecordChangeLabels;
}) {
  const fields = record.fields.map((f) => fieldLabels[f] ?? f).join(', ');
  return (
    <>
      <span className={record.withdrawn ? 'line-through' : undefined}>{labels.title}</span>
      {record.withdrawn ? (
        <span data-record-deleted="" className="ml-2 rounded border border-red-300 bg-red-50 px-1.5 py-0.5 align-middle text-[10px] font-medium uppercase tracking-wide text-red-800 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300">
          {labels.deletedBadge}
        </span>
      ) : (
        <span className="ml-2 rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0.5 align-middle text-[10px] font-medium uppercase tracking-wide text-indigo-800 dark:border-indigo-500/40 dark:bg-indigo-500/10 dark:text-indigo-300">
          {labels.badge}
        </span>
      )}
      <p className="mt-1 text-xs font-normal text-muted-foreground" data-record-fields="">
        {record.withdrawn && labels.deleted ? labels.deleted : <>
          {fields || labels.noFields}
          {labels.recorded ? ` · ${labels.recorded}` : ''}
        </>}
      </p>
    </>
  );
}

export function MovementRecordChangeActions({ employmentId, record, fieldLabels, labels, effectiveDateText, canCorrect, canEdit = false, editOpen = false, deleteHref }: {
  employmentId: string;
  record: AssignmentRecordSource;
  fieldLabels: Record<string, string>;
  labels: MovementRecordChangeLabels;
  effectiveDateText: string;
  canCorrect: boolean;
  /** Board f3d30999 — the projection's correctability of an Information corrected line (row.canEdit). */
  canEdit?: boolean;
  /** Board 87938611 — open this correction's Edit on arrival (a refusal linked straight to it). */
  editOpen?: boolean;
  /** Board f3d30999 — the Delete review's address, only when the viewer holds the movement delete permission and
   *  the correction can be deleted (row.canReverse). */
  deleteHref?: string;
}) {
  const correction = record.kind === 'correction';
  const beforeAfter = <>
    <div><dt className="inline text-muted-foreground">{labels.changed}: </dt><dd className="inline">{record.fields.map((f) => fieldLabels[f] ?? f).join(', ') || labels.noFields}</dd></div>
    {record.values.map((value) => (
      <div key={value.field} data-record-value={value.field}>
        <dt className="inline text-muted-foreground">{fieldLabels[value.field] ?? value.field}: </dt>
        <dd className="inline">{labels.before} {value.before ?? '—'} → {labels.after} {value.after ?? '—'}</dd>
      </div>
    ))}
  </>;
  return (
    <div className="flex flex-wrap items-start gap-3">
      <details className="max-w-sm text-sm">
        <summary className="cursor-pointer text-primary">{labels.view}</summary>
        {correction && <p className="mt-2 text-xs font-medium text-foreground" data-record-corrected-title="">{labels.correctedValues}</p>}
        <dl className="mt-2 space-y-1 text-xs">
          <div><dt className="inline text-muted-foreground">{labels.effectiveDate}: </dt><dd className="inline tabular-nums">{effectiveDateText}</dd></div>
          {correction ? record.values.map((value) => (
            <div key={value.field} data-record-corrected={value.field}>
              <dt className="inline text-muted-foreground">{fieldLabels[value.field] ?? value.field}: </dt>
              <dd className="inline font-medium">{value.after ?? '—'}</dd>
            </div>
          )) : beforeAfter}
          {labels.recorded && <div><dd className="text-muted-foreground">{labels.recorded}</dd></div>}
          {correction && record.reason && (
            <div data-record-reason=""><dt className="inline text-muted-foreground">{labels.reason}: </dt><dd className="inline">{record.reason}</dd></div>
          )}
          {record.withdrawn && labels.deleted && <div data-record-deleted-detail=""><dd className="text-muted-foreground">{labels.deleted}</dd></div>}
        </dl>
        {correction && (
          <details className="mt-2 border-t pt-2 text-xs" data-record-before="">
            <summary className="cursor-pointer text-primary">{labels.showBefore}</summary>
            <dl className="mt-1 space-y-1">{beforeAfter}</dl>
          </details>
        )}
        {!!record.earlier?.length && (
          <section className="mt-2 border-t pt-2 text-xs" data-record-earlier="">
            <p className="font-medium">{labels.earlierVersions}</p>
            {record.earlier.map((version) => (
              <dl key={version.eventId} className="mt-1 space-y-0.5" data-record-earlier-version={version.sequence}>
                {version.values.map((value) => (
                  <div key={value.field}>
                    <dt className="inline text-muted-foreground">{fieldLabels[value.field] ?? value.field}: </dt>
                    <dd className="inline">{labels.before} {value.before ?? '—'} → {labels.after} {value.after ?? '—'}</dd>
                  </div>
                ))}
                {labels.earlierRecorded[version.eventId] && <div><dd className="text-muted-foreground">{labels.earlierRecorded[version.eventId]}</dd></div>}
                {version.reason && <div data-record-earlier-reason=""><dt className="inline text-muted-foreground">{labels.reason}: </dt><dd className="inline">{version.reason}</dd></div>}
              </dl>
            ))}
          </section>
        )}
        <p className="mt-2 text-xs text-muted-foreground">{labels.hint}</p>
      </details>
      {!record.withdrawn && canCorrect && record.kind !== 'mapping' && (!correction
        ? <InformationCorrectionDrawer employmentId={employmentId} effectiveOn={record.effectiveDate} label={labels.correct} />
        : canEdit && record.eventId && <InformationCorrectionDrawer employmentId={employmentId} effectiveOn={record.effectiveDate} label={labels.edit} editsEventId={record.eventId} initialOpen={editOpen} />)}
      {!record.withdrawn && canCorrect && correction && deleteHref && (
        <Link href={deleteHref} data-record-delete={record.eventId ?? ''} className="text-destructive hover:underline">{labels.delete}</Link>
      )}
      {!record.withdrawn && correction && labels.unavailable && (
        <details className="max-w-sm text-sm" data-record-unavailable={record.unavailable?.reason ?? 'permission'}>
          <summary className="cursor-pointer text-primary">{labels.whyNoActions}</summary>
          <p className="mt-2 text-muted-foreground">{labels.unavailable}</p>
          {labels.unavailableLink && <Link href={labels.unavailableLink.href} data-record-unavailable-link="" className="mt-1 inline-block text-primary underline underline-offset-2">{labels.unavailableLink.label}</Link>}
        </details>
      )}
    </div>
  );
}
