import { getTranslations } from 'next-intl/server';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { Card, Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { ONEHR_TICKET_TEXT_MAX, type SupportTicketDetail } from '@/packs/support-tickets/service';
import { onehrCloseTicketAction, onehrReopenTicketAction } from './actions';

/**
 * Closing an OneHR ticket (19400): what was done, kept on the desk, and the reply to the writer; the person signed in is
 * who closed it. A closed one can be reopened, which tells nobody. Shown only to someone who may act on the ticket.
 */
export async function OnehrTicketCloseCard({ ticket }: { ticket: SupportTicketDetail }) {
  const t = await getTranslations('supportTickets');
  const closed = ticket.status === 'closed';
  const who = { ticketNo: ticket.ticketNo ?? '', name: ticket.reporterName ?? '' };
  return (
    <Card className="p-5">
      <ActionNavigateForm action={closed ? onehrReopenTicketAction : onehrCloseTicketAction} className="space-y-3" data-desk-onehr-close={closed ? 'reopen' : 'close'}>
        <input type="hidden" name="ticketId" value={ticket.id} />
        <input type="hidden" name="updatedAt" value={ticket.updatedAt} />
        {!closed && (
          <>
            <h2 className="text-sm font-semibold">{t('deskForm.close')}</h2>
            <Field label={t('fields.onehrDone')} required requiredAriaLabel={t('form.required')}>
              <textarea name="done" required maxLength={ONEHR_TICKET_TEXT_MAX} rows={3} defaultValue={ticket.onehrDone ?? ''} className={`${inputCls} h-auto py-2`} />
            </Field>
            <Field label={t('fields.onehrReply')} required requiredAriaLabel={t('form.required')}>
              <textarea name="reply" required maxLength={ONEHR_TICKET_TEXT_MAX} rows={3} className={`${inputCls} h-auto py-2`} />
            </Field>
          </>
        )}
        <div className="flex justify-end">
          <ConfirmSubmit variant={closed ? 'outline' : 'default'} confirmVariant="default" disableWhilePending
            title={t(closed ? 'deskForm.onehrReopenTitle' : 'deskForm.onehrCloseTitle', who)}
            description={t(closed ? 'deskForm.onehrReopenText' : 'deskForm.onehrCloseText', who)}
            confirmLabel={t(closed ? 'deskForm.reopen' : 'deskForm.close')}>
            {t(closed ? 'deskForm.reopen' : 'deskForm.close')}
          </ConfirmSubmit>
        </div>
      </ActionNavigateForm>
    </Card>
  );
}
