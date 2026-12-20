'use client';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { DatabaseErrorText } from '@/components/database-error-text';
import { movementRecordAnchor, movementRowAnchor, splitMovementRefusalLink, type MovementRefusalLink } from '@/lib/assignment-blocked-message';
import { correctionEditHref, movementPageHref, type MovementPageContext } from '@/lib/personnel-movement-navigation';

/** Board eb01800b — the New Event refusal; when it names a later record, a link goes to that record's line.
 *  Board 2f9404ea — a blocking reporting line links to this employee's Changed Direct Superior row, their Direct
 *  Superior card, or the other employee's Employment History (never for an employee the viewer may not see). */
function refusalHref(link: MovementRefusalLink, employmentId: string, context?: MovementPageContext): string {
  switch (link.kind) {
    case 'record': return `${movementPageHref(employmentId, 'history', undefined, context)}#${movementRecordAnchor(link.id)}`;
    case 'row': return `${movementPageHref(employmentId, 'history', undefined, context)}#${movementRowAnchor(link.id)}`;
    case 'superior': return `/admin/personnel/${encodeURIComponent(employmentId)}?tab=job#section-direct-superior`;
    case 'employee': return movementPageHref(link.id, 'history');
    case 'correction': return `${movementPageHref(employmentId, 'history', undefined, context)}${link.versionId ? `#${movementRecordAnchor(link.versionId)}` : ''}`;
  }
}

/** Board 87938611 — a refusal that names an Information corrected event links straight to that correction's Edit and
 *  Delete, each only when the correction allows it and the viewer holds the permission (`correctionAccess`); when
 *  neither is offered it links to the correction's line, as before. */
export function MovementRefusalText({ message, employmentId, context, correctionAccess }: { message: string; employmentId: string; context?: MovementPageContext; correctionAccess?: { canCorrect: boolean; canDelete: boolean } }) {
  const t = useTranslations('people.detail');
  const { text, link } = splitMovementRefusalLink(message);
  if (link?.kind === 'correction') {
    const edit = link.edit && !!correctionAccess?.canCorrect;
    const del = link.delete && !!correctionAccess?.canCorrect && !!correctionAccess.canDelete;
    if (edit || del) return (
      <>
        <DatabaseErrorText message={text} />
        <span className="mt-2 flex flex-wrap gap-4">
          {edit && <Link href={correctionEditHref(employmentId, link.id, context, link.versionId ? movementRecordAnchor(link.versionId) : undefined)} data-correction-edit-link={link.id} className="font-medium underline underline-offset-2">{t('movement.recordChange.conflictEdit')}</Link>}
          {del && <Link href={movementPageHref(employmentId, 'delete-correction', link.id, context)} data-correction-delete-link={link.id} className="font-medium underline underline-offset-2">{t('movement.recordChange.conflictDelete')}</Link>}
        </span>
      </>
    );
    if (!link.versionId) return <DatabaseErrorText message={text} />;
  }
  return (
    <>
      <DatabaseErrorText message={text} />
      {link && (
        <>
          {' '}
          <Link
            href={refusalHref(link, employmentId, context)}
            {...(link.kind === 'record' ? { 'data-movement-record-link': link.id } : link.kind === 'correction' ? { 'data-movement-record-link': link.versionId ?? '' } : { 'data-refusal-link': link.kind })}
            className="font-medium underline underline-offset-2"
          >
            {link.kind === 'record' || link.kind === 'correction' ? t('assignmentBlocked.goToRecord') : t('reportingLineBlocked.openRecord')}
          </Link>
        </>
      )}
    </>
  );
}
