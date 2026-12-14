import Link from 'next/link';
import {notFound} from 'next/navigation';
import {getLocale, getTranslations} from 'next-intl/server';
import {Card, pageWideCls} from '@/components/ui';
import {SecurityPageHeader} from '@/app/admin/users/security-page';
import {readErrorRecord, type ErrorRecordDetail} from '@/core/error-record-read';
import {explainError, reasonOfCode} from '@/lib/error-explanations';
import {requireGroupAdministration} from '@/lib/security-center-authz';
import {actionInWords, formatErrorTime} from '../format';
import {ErrorReviewForm} from './review-form';

function Row({label, children}: {label: string; children: React.ReactNode}) {
  return <div className="grid gap-1 py-2 sm:grid-cols-3"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="text-sm sm:col-span-2">{children}</dd></div>;
}

/**
 * Board a8305c22 — one error record: what happened, where, the reviewed explanation, and its investigation. Technical
 * traces and request contents are not stored (ADR-0146); support finds them in the server log by the same Error ID.
 */
export default async function ErrorRecordPage({params}: {params: Promise<{recordId: string}>}) {
  const session = await requireGroupAdministration();
  const {recordId} = await params;
  const found = await readErrorRecord(session, {id: recordId});
  if (!found) notFound();
  const {record, notes} = found;
  const t = await getTranslations('errorRecords');
  const tCommon = await getTranslations('common');
  const locale = await getLocale();
  const explanation = explainError(record.kind, record.reasonCode);
  const e = (key: string) => t(`explanations.${explanation.key}.${key}`);
  const none = t('none');
  return (
    <div className={pageWideCls}>
      <SecurityPageHeader title={t('detail.title', {id: record.errorId})} />
      <Link href="/admin/security-center/errors" className="text-sm text-primary hover:underline">← {t('detail.backToList')}</Link>
      <Card className="p-6">
        <h2 className="text-base font-semibold">{t('detail.overview')}</h2>
        <dl className="mt-2 divide-y divide-border/60">
          <Row label={t('columns.errorId')}><span className="font-mono">{record.errorId}</span></Row>
          <Row label={t('columns.summary')}>{e('summary')}</Row>
          <Row label={t('detail.messageSeen')}>{messageSeen(record, t, tCommon)}</Row>
          <Row label={t('columns.kind')}>{t(`kinds.${record.kind}`)}</Row>
          <Row label={t('columns.status')}>{t(`statuses.${record.status}`)}</Row>
          <Row label={t('columns.occurredAt')}>{formatErrorTime(record.occurredAt, locale)}</Row>
          {record.occurrences > 1 && <Row label={t('detail.occurrences')}>{t('detail.occurrencesValue', {count: record.occurrences, last: formatErrorTime(record.lastSeenAt, locale)})}</Row>}
        </dl>
      </Card>
      <Card className="p-6">
        <h2 className="text-base font-semibold">{t('detail.origin')}</h2>
        <dl className="mt-2 divide-y divide-border/60">
          <Row label={t('columns.module')}>{record.module}</Row>
          <Row label={t('detail.screen')}><span className="font-mono text-xs">{record.routeShape}</span></Row>
          <Row label={t('detail.action')}>{actionInWords(record.actionName) ?? none}</Row>
          <Row label={t('detail.source')}>{t(`sources.${record.source}`)}</Row>
          <Row label={t('columns.company')}>{record.companyName ?? none}</Row>
          <Row label={t('columns.user')}>{record.userName ? `${record.userName}${record.userEmail ? ` (${record.userEmail})` : ''}` : record.userEmail ?? none}</Row>
          <Row label={t('columns.employee')}>{record.employeeName ? `${record.employeeName}${record.employeeCode ? ` (${record.employeeCode})` : ''}` : none}</Row>
          <Row label={t('detail.roles')}>{record.roleSnapshot.length ? record.roleSnapshot.join(', ') : none}</Row>
        </dl>
      </Card>
      <Card className="p-6">
        <h2 className="text-base font-semibold">{t('detail.explanation')}</h2>
        <p className="mt-2 text-sm font-medium">{t(`confidence.${explanation.confidence}`)}</p>
        <p className="mt-2 text-sm">{e('cause')}</p>
        <h3 className="mt-4 text-sm font-semibold">{t('detail.steps')}</h3>
        <p className="mt-1 whitespace-pre-line text-sm">{e('steps')}</p>
        <p className="mt-4 text-sm"><span className="text-muted-foreground">{t('detail.whoFixes')} </span>{t(`fixers.${explanation.fixer}`)}</p>
      </Card>
      <Card className="p-6">
        <h2 className="text-base font-semibold">{t('detail.technical')}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{t('detail.technicalNote')}</p>
        <dl className="mt-2 divide-y divide-border/60">
          <Row label={t('detail.legacyRef')}>{record.legacyRef ? <span className="font-mono text-xs">{record.legacyRef}</span> : none}</Row>
          <Row label={t('detail.appVersion')}>{record.appVersion ?? none}</Row>
        </dl>
      </Card>
      <Card className="p-6">
        <h2 className="text-base font-semibold">{t('detail.investigation')}</h2>
        {record.statusChangedAt && (
          <p className="mt-2 text-sm text-muted-foreground">
            {t('detail.statusChanged', {name: record.statusChangedByName ?? none, at: formatErrorTime(record.statusChangedAt, locale)})}
          </p>
        )}
        {notes.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{t('detail.noNotes')}</p> : (
          <ol className="mt-3 space-y-3">
            {notes.map(note => (
              <li key={note.id} className="rounded-md border border-border/60 p-3 text-sm">
                <p className="text-xs text-muted-foreground">{note.actorName ?? note.actorEmail ?? none} · {formatErrorTime(note.at, locale)} · {t(`noteKinds.${note.noteKind}`)}</p>
                {note.noteKind === 'status'
                  ? <p className="mt-1">{t('detail.statusMove', {from: t(`statuses.${note.fromStatus ?? 'new'}`), to: t(`statuses.${note.toStatus ?? 'new'}`)})}</p>
                  : <p className="mt-1 whitespace-pre-line">{note.body}</p>}
              </li>
            ))}
          </ol>
        )}
        <div className="mt-4"><ErrorReviewForm recordId={record.id} status={record.status} /></div>
      </Card>
    </div>
  );
}

type Translate = (key: string, values?: Record<string, string>) => string;
/** The message the person saw, rebuilt from the closed kind and reason (the record stores no text). */
function messageSeen(record: ErrorRecordDetail, t: Translate, tCommon: Translate): string {
  const reason = reasonOfCode(record.reasonCode);
  if (record.legacyRef?.startsWith('DB-')) {
    const sentence = reason ? tCommon(`databaseErrorReason.${reason}`, {ref: record.legacyRef})
      : tCommon(`databaseError.${record.kind === 'unexpected' ? 'system' : record.kind}`, {ref: record.legacyRef});
    return `${sentence} ${tCommon('errorIdSuffix', {id: record.errorId})}`;
  }
  if (record.source === 'job') return t('seen.job');
  if (record.source === 'mobile') return t('seen.mobile');
  if (record.kind === 'busy') return tCommon('degraded.body');
  return tCommon('degraded.unexpectedBody');
}
