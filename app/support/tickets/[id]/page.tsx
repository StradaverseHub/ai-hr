import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { Card, PageHeader, btnGhost, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
import { SupportTicketFilePicker } from '@/components/support-tickets/file-picker';
import { SupportTicketConversation, SupportTicketDetails, supportTicketFileLabels } from '@/components/support-tickets/ticket-views';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { ACTIVE_STATUSES, SUPPORT_TICKET_AUTO_CLOSE_DAYS, SUPPORT_TICKET_TEXT_MAX } from '@/lib/support-tickets/model';
import { readSupportTicket } from '@/packs/support-tickets/service';
import { confirmSupportTicketAction, replySupportTicketAction } from '../actions';

/**
 * Board 773bab8f — one of my tickets: its details, the conversation with the desk (replies only: internal notes, their
 * files and desk-only history are never read for this page), a reply box while the desk is working it, and "Has your
 * issue been resolved?" once it is Resolved. Reads: the ticket, its replies, files and history in one read-only
 * transaction.
 */
export default async function MyTicketPage({ params }: { params: Promise<{ id: string }> }) {
  await requireModule('support_tickets');
  const { s } = await scopedSession();
  const t = await getTranslations('supportTickets');
  const { id } = await params;
  const ticket = await readSupportTicket(s, id, { view: 'writer' });
  if (!ticket) notFound();
  if (ticket.status === 'draft') redirect(`/support/tickets/new?draft=${ticket.id}`);
  const canReply = (ACTIVE_STATUSES as readonly string[]).includes(ticket.status);
  return (
    <div className={pageWideCls}>
      <PageHeader title={ticket.subject} back={{ href: '/support/tickets', label: t('list.title') }} />
      <SupportTicketDetails ticket={ticket} view="writer" />
      {ticket.status === 'resolved' && (
        <Card className="space-y-3 border-primary/40 p-5" data-ticket-confirm>
          <h2 className="text-base font-semibold">{t('confirm.title')}</h2>
          <p className="text-sm text-muted-foreground">{t('confirm.description', { days: SUPPORT_TICKET_AUTO_CLOSE_DAYS })}</p>
          <ActionNavigateForm action={confirmSupportTicketAction} className="space-y-3">
            <input type="hidden" name="ticketId" value={ticket.id} />
            <textarea name="comment" maxLength={SUPPORT_TICKET_TEXT_MAX} rows={3} placeholder={t('confirm.commentHint')}
              aria-label={t('confirm.comment')} className={`${inputCls} h-auto py-2`} />
            <div className="flex flex-wrap gap-3">
              <button type="submit" name="answer" value="yes" className={btnPrimary} data-ticket-confirm-yes>{t('confirm.yes')}</button>
              <button type="submit" name="answer" value="no" className={btnGhost} data-ticket-confirm-no>{t('confirm.no')}</button>
            </div>
          </ActionNavigateForm>
        </Card>
      )}
      <SupportTicketConversation ticket={ticket} view="writer" />
      {canReply && (
        <Card className="p-5">
          <ActionNavigateForm action={replySupportTicketAction} className="space-y-3" data-ticket-reply-form>
            <input type="hidden" name="ticketId" value={ticket.id} />
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                {ticket.status === 'pending_user' ? t('reply.answerRequest') : t('reply.label')}
              </span>
              <textarea name="body" required maxLength={SUPPORT_TICKET_TEXT_MAX} rows={4} className={`${inputCls} h-auto py-2`} />
            </label>
            <SupportTicketFilePicker labels={supportTicketFileLabels(t)} />
            <button type="submit" className={btnPrimary} data-ticket-reply>{t('reply.send')}</button>
          </ActionNavigateForm>
        </Card>
      )}
      {ticket.status === 'closed' && <p className="text-sm text-muted-foreground">{t('detail.closedNote')}</p>}
    </div>
  );
}
