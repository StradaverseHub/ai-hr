/**
 * Board 773bab8f — Support Tickets server views shared by the writer's pages (/support/tickets) and the desk's pages
 * (/support/desk): the ticket list table, the ticket's details, its conversation with files, and its history. All text
 * comes from the `supportTickets` catalogue. What a view shows is what the read already returned: internal notes, their
 * files and desk-only history rows are never in a writer's read (core/support-tickets.ts and migration 10130).
 */
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Download, Lock } from 'lucide-react';
import { Card, StatusBadge, tableDateCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import type { SupportTicketDetail, SupportTicketListRow } from '@/packs/support-tickets/service';
import { formatSupportTicketFileSize, formatSupportTicketTime } from '@/lib/support-tickets/model';
import type { SupportTicketFilePickerLabels } from './file-picker';

type T = (key: string, values?: Record<string, string | number>) => string;

/** The picker's strings, from the page's translator. */
export function supportTicketFileLabels(t: T): SupportTicketFilePickerLabels {
  return {
    add: t('files.add'), remove: t('files.remove'), uploading: t('files.uploading'), hint: t('files.hint'), limit: t('files.limit'),
    errors: {
      fileType: t('errors.fileType'), fileTooLarge: t('errors.fileTooLarge'), fileEmpty: t('errors.fileEmpty'), fileName: t('errors.fileName'),
      tooManyStaged: t('errors.tooManyStaged'), module: t('errors.module'), unavailable: t('errors.module'), tooLarge: t('errors.fileTooLarge'),
      file: t('errors.fileType'), failed: t('errors.uploadFailed'),
    },
  };
}

export async function SupportTicketTable({ rows, view }: { rows: SupportTicketListRow[]; view: 'writer' | 'desk' }) {
  const t = await getTranslations('supportTickets');
  const href = (row: SupportTicketListRow) => view === 'desk' ? `/support/desk/${row.id}`
    : row.status === 'draft' ? `/support/tickets/new?draft=${row.id}` : `/support/tickets/${row.id}`;
  if (rows.length === 0) return <Card className="p-6 text-sm text-muted-foreground">{view === 'desk' ? t('desk.empty') : t('list.empty')}</Card>;
  return (
    <div className={tableWrapCls}>
      <table className="w-full text-sm" data-support-ticket-table={view}>
        <thead className={theadCls}>
          <tr>
            <th className={thCls}>{t('fields.ticketNo')}</th>
            <th className={thCls}>{t('fields.subject')}</th>
            {view === 'desk' && <th className={thCls}>{t('fields.company')}</th>}
            <th className={thCls}>{t('fields.category')}</th>
            <th className={thCls}>{t('fields.module')}</th>
            <th className={thCls}>{t('fields.priority')}</th>
            <th className={thCls}>{t('fields.status')}</th>
            {view === 'desk' && <th className={thCls}>{t('fields.assignee')}</th>}
            <th className={thCls}>{t('fields.submittedAt')}</th>
            <th className={thCls}>{t('fields.updatedAt')}</th>
          </tr>
        </thead>
        <tbody className={tbodyCls}>
          {rows.map((row) => (
            <tr key={row.id} data-ticket-row={row.ticketNo ?? 'draft'}>
              <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
                <Link className="text-primary hover:underline" href={href(row)}>{row.ticketNo ?? t('status.draft')}</Link>
              </td>
              <td className="px-3 py-2"><Link className="hover:underline" href={href(row)}>{row.subject}</Link></td>
              {view === 'desk' && <td className="px-3 py-2">{row.companyName}</td>}
              <td className="px-3 py-2">{t(`category.${row.category}`)}</td>
              <td className="px-3 py-2">{t(`module.${row.moduleCode}` )}</td>
              <td className="px-3 py-2"><StatusBadge status={row.priority === 'critical' ? 'blacklisted' : row.priority === 'high' ? 'withhold' : 'resigned'} label={t(`priority.${row.priority}`)} /></td>
              <td className="px-3 py-2"><StatusBadge status={statusTone(row.status)} label={t(`status.${row.status}`)} /></td>
              {view === 'desk' && <td className="px-3 py-2">{row.assigneeName ?? t('desk.unassigned')}</td>}
              <td className={`px-3 py-2 ${tableDateCls}`}>{formatSupportTicketTime(row.submittedAt)}</td>
              <td className={`px-3 py-2 ${tableDateCls}`}>{formatSupportTicketTime(row.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The kit's status colours (components/ui.tsx STATUS_STYLES) for the ticket statuses: blue while the desk works,
 *  amber while it waits on someone else, rose when reopened, green when done, grey for a draft. */
export function statusTone(status: string): string {
  if (status === 'resolved' || status === 'closed') return 'active';
  if (status === 'pending_user' || status === 'pending_development') return 'active_serving_notice';
  if (status === 'reopened') return 'blacklisted';
  if (status === 'draft') return 'draft';
  return 'probation';
}

export async function SupportTicketDetails({ ticket, view }: { ticket: SupportTicketDetail; view: 'writer' | 'desk' }) {
  const t = await getTranslations('supportTickets');
  const row = (label: string, value: React.ReactNode) => (
    <div className="space-y-0.5"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm">{value}</dd></div>
  );
  return (
    <Card className="space-y-4 p-5" data-support-ticket-details>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm" data-ticket-no>{ticket.ticketNo ?? t('status.draft')}</span>
        <StatusBadge status={statusTone(ticket.status)} label={t(`status.${ticket.status}`)} />
        {ticket.reopenCount > 0 && <span className="text-xs text-muted-foreground">{t('detail.reopened', { count: ticket.reopenCount })}</span>}
      </div>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {row(t('fields.company'), ticket.companyName)}
        {row(t('fields.category'), t(`category.${ticket.category}`))}
        {row(t('fields.module'), t(`module.${ticket.moduleCode}` ))}
        {row(t('fields.priority'), t(`priority.${ticket.priority}`))}
        {row(t('fields.page'), ticket.page ?? '—')}
        {row(t('fields.affectedEmployee'), ticket.affectedEmployeeCode ? `${ticket.affectedEmployeeName ?? ''} (${ticket.affectedEmployeeCode})` : '—')}
        {view === 'desk' && row(t('fields.reporter'), ticket.reporterName ?? '—')}
        {row(t('fields.assignee'), ticket.assigneeName ?? t('desk.unassigned'))}
        {view === 'desk' && row(t('fields.team'), ticket.assignedTeam ?? '—')}
        {row(t('fields.submittedAt'), formatSupportTicketTime(ticket.submittedAt))}
        {row(t('fields.updatedAt'), formatSupportTicketTime(ticket.updatedAt))}
        {ticket.closedAt && row(t('fields.closedAt'), `${formatSupportTicketTime(ticket.closedAt)} · ${t(`closeReason.${ticket.closeReason ?? 'desk'}`)}`)}
      </dl>
      <div className="space-y-1">
        <h2 className="text-base font-semibold" data-ticket-subject>{ticket.subject}</h2>
        <p className="whitespace-pre-wrap text-sm" data-ticket-description>{ticket.description}</p>
        <SupportTicketFiles ticket={ticket} messageId={null} />
      </div>
      {ticket.resolutionSummary && (
        <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3" data-ticket-resolution>
          {row(t('fields.resolutionSummary'), <span className="whitespace-pre-wrap">{ticket.resolutionSummary}</span>)}
          {ticket.rootCause && row(t('fields.rootCause'), <span className="whitespace-pre-wrap">{ticket.rootCause}</span>)}
          {ticket.correctiveAction && row(t('fields.correctiveAction'), <span className="whitespace-pre-wrap">{ticket.correctiveAction}</span>)}
          {row(t('fields.resolvedAt'), formatSupportTicketTime(ticket.resolvedAt))}
        </div>
      )}
      {view === 'desk' && ticket.onehrDone && (
        <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3" data-ticket-onehr-done>
          {row(t('fields.onehrDone'), <span className="whitespace-pre-wrap">{ticket.onehrDone}</span>)}
          {ticket.status === 'closed' && row(t('fields.closedBy'), ticket.closedByName ?? '—')}
        </div>
      )}
    </Card>
  );
}

async function SupportTicketFiles({ ticket, messageId }: { ticket: SupportTicketDetail; messageId: string | null }) {
  const t = await getTranslations('supportTickets');
  const files = ticket.attachments.filter((a) => a.messageId === messageId && (messageId !== null || a.messageKind === 'submission'));
  if (files.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2 pt-1" aria-label={t('files.attached')}>
      {files.map((f) => (
        <li key={f.id}>
          {/* A download, never rendered in the page: the route answers Content-Disposition: attachment. */}
          <a href={`/support/attachments/${f.id}`} download className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent" data-ticket-file={f.fileName}>
            <Download className="h-3.5 w-3.5" aria-hidden />{f.fileName}<span className="text-muted-foreground">{formatSupportTicketFileSize(f.sizeBytes)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export async function SupportTicketConversation({ ticket, view }: { ticket: SupportTicketDetail; view: 'writer' | 'desk' }) {
  const t = await getTranslations('supportTickets');
  // The writer's read never carries the desk's rows; the writer's view drops them again, so a page can never show them.
  const messages = view === 'writer' ? ticket.messages.filter((m) => m.kind !== 'internal_note') : ticket.messages;
  const events = view === 'writer' ? ticket.events.filter((e) => e.visibility === 'all') : ticket.events;
  return (
    <section className="space-y-3" aria-labelledby="ticket-conversation">
      <h2 id="ticket-conversation" className="text-sm font-semibold">{t('detail.conversation')}</h2>
      {messages.length === 0 && <p className="text-sm text-muted-foreground">{t('detail.noMessages')}</p>}
      <ol className="space-y-3">
        {messages.map((m) => {
          const note = m.kind === 'internal_note';
          const mine = m.authorUserId === ticket.reporterUserId;
          return (
            <li key={m.id} data-ticket-message={m.kind} className={`rounded-md border p-3 ${note ? 'border-amber-300 bg-amber-50/60 dark:bg-amber-950/20' : mine ? 'border-border' : 'border-primary/30 bg-primary/5'}`}>
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {note && <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300"><Lock className="h-3 w-3" aria-hidden />{t('detail.internalNote')}</span>}
                <span className="font-medium text-foreground">{m.authorName ?? (mine ? t('detail.writer') : t('detail.desk'))}</span>
                <span>{formatSupportTicketTime(m.createdAt)}</span>
              </div>
              <p className="whitespace-pre-wrap text-sm">{m.body}</p>
              <SupportTicketFiles ticket={ticket} messageId={m.id} />
            </li>
          );
        })}
      </ol>
      <details className="rounded-md border border-border p-3" data-ticket-history>
        <summary className="cursor-pointer text-sm font-medium">{t('detail.history')}</summary>
        <ol className="mt-2 space-y-1 text-xs">
          {events.map((e) => (
            <li key={e.id} data-ticket-event={e.kind} className="flex flex-wrap gap-2">
              <span className={tableDateCls}>{formatSupportTicketTime(e.createdAt)}</span>
              <span className="font-medium">{e.system ? t('detail.system') : e.actorName ?? '—'}</span>
              <span>{t(`event.${e.kind}`)}</span>
              {e.fromStatus && e.toStatus && <span className="text-muted-foreground">{t('detail.statusMove', { from: t(`status.${e.fromStatus}`), to: t(`status.${e.toStatus}`) })}</span>}
              {view === 'desk' && e.visibility === 'desk' && <span className="text-amber-700 dark:text-amber-300">{t('detail.deskOnly')}</span>}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
