'use client';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { DatabaseErrorText } from '@/components/database-error-text';
import { movementRecordAnchor, movementRowAnchor, splitMovementRefusalLink, type MovementRefusalLink } from '@/lib/assignment-blocked-message';
import { movementPageHref, type MovementPageContext } from '@/lib/personnel-movement-navigation';

/** Board eb01800b — the New Event refusal; when it names a later record, a link goes to that record's line.
 *  Board 2f9404ea — a blocking reporting line links to this employee's Changed Direct Superior row, their Direct
 *  Superior card, or the other employee's Employment History (never for an employee the viewer may not see). */
function refusalHref(link: MovementRefusalLink, employmentId: string, context?: MovementPageContext): string {
  switch (link.kind) {
    case 'record': return `${movementPageHref(employmentId, 'history', undefined, context)}#${movementRecordAnchor(link.id)}`;
    case 'row': return `${movementPageHref(employmentId, 'history', undefined, context)}#${movementRowAnchor(link.id)}`;
    case 'superior': return `/admin/personnel/${encodeURIComponent(employmentId)}?tab=job#section-direct-superior`;
    case 'employee': return movementPageHref(link.id, 'history');
  }
}

export function MovementRefusalText({ message, employmentId, context }: { message: string; employmentId: string; context?: MovementPageContext }) {
  const t = useTranslations('people.detail');
  const { text, link } = splitMovementRefusalLink(message);
  return (
    <>
      <DatabaseErrorText message={text} />
      {link && (
        <>
          {' '}
          <Link
            href={refusalHref(link, employmentId, context)}
            {...(link.kind === 'record' ? { 'data-movement-record-link': link.id } : { 'data-refusal-link': link.kind })}
            className="font-medium underline underline-offset-2"
          >
            {link.kind === 'record' ? t('assignmentBlocked.goToRecord') : t('reportingLineBlocked.openRecord')}
          </Link>
        </>
      )}
    </>
  );
}
