import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { Card, Field, PageHeader, btnGhost, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
import { SupportTicketFilePicker } from '@/components/support-tickets/file-picker';
import { SupportTicketConversation, SupportTicketDetails, supportTicketFileLabels } from '@/components/support-tickets/ticket-views';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import {
  SUPPORT_TICKET_PRIORITIES, SUPPORT_TICKET_RESOLUTION_MAX, SUPPORT_TICKET_TEAM_MAX, SUPPORT_TICKET_TEXT_MAX, canMoveSupportTicket,
  deskStatusChoices,
} from '@/lib/support-tickets/model';
import { readSupportTicketForDesk } from '@/packs/support-tickets/service';
import {
  deskCloseOrReopenSupportTicketAction, deskCopySupportTicketToFeedbackAction, deskMessageSupportTicketAction,
  deskResolveSupportTicketAction, deskUpdateSupportTicketAction,
} from '../actions';
import { OnehrTicketAssignCard } from '../onehr-assign-card';
import { OnehrTicketCloseCard } from '../onehr-close-card';

/**
 * Board 773bab8f — one ticket on the Support Desk: the details and the whole conversation (internal notes included, each
 * marked), then the desk's tools: assign and set priority, team and status; reply, ask for information or write an
 * internal note; resolve; close or reopen; and copy an Enhancement Request to Feedback while this customer's Feedback
 * menu is on. Reads: the ticket in one read-only transaction and the people who answer its company's tickets. Board
 * 132ddc4b: the ticket is found only for someone holding "Answer support tickets" for its company (the database
 * decides, app.support_desk_company_ids); anyone else gets "not found".
 * An OneHR ticket (19400) opens for its super administrator or a role that reads tickets, inside its people; its tools show
 * to a role that acts on them, and it closes on its own card.
 */
export default async function SupportDeskTicketPage({ params }: { params: Promise<{ id: string }> }) {
  await requireModule('support_tickets');
  const { s } = await scopedSession();
  const t = await getTranslations('supportTickets');
  const { id } = await params;
  const found = await readSupportTicketForDesk(s, null, id);
  if (!found) notFound();
  const { ticket, assignees, onehrAssignees, canAct, canClose, feedbackOpen } = found;
  const statusChoices = deskStatusChoices(ticket.status).filter((v) => !ticket.onehr || v !== 'assigned');
  const canResolve = !ticket.onehr && canMoveSupportTicket('desk', ticket.status, 'resolved');
  const hidden = <input type="hidden" name="ticketId" value={ticket.id} />;
  const files = supportTicketFileLabels(t);
  return (
    <div className={pageWideCls}>
      <PageHeader title={ticket.subject} back={{ href: '/support/desk', label: t('desk.title') }} />
      <SupportTicketDetails ticket={ticket} view="desk" />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-6">
          <SupportTicketConversation ticket={ticket} view="desk" />
          {canAct && ticket.status !== 'closed' && (
            <Card className="p-5">
              <ActionNavigateForm action={deskMessageSupportTicketAction} className="space-y-3" data-desk-message-form>
                {hidden}
                <fieldset className="flex flex-wrap gap-4 text-sm">
                  <legend className="sr-only">{t('deskForm.messageKind')}</legend>
                  <label className="inline-flex items-center gap-2"><input type="radio" name="kind" value="reply" defaultChecked />{t('deskForm.reply')}</label>
                  <label className="inline-flex items-center gap-2"><input type="radio" name="kind" value="internal_note" data-desk-note-kind />{t('deskForm.internalNote')}</label>
                </fieldset>
                <textarea name="body" required maxLength={SUPPORT_TICKET_TEXT_MAX} rows={4} aria-label={t('deskForm.message')} className={`${inputCls} h-auto py-2`} />
                <label className="inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" name="requestInfo" value="1" />{t('deskForm.requestInfo')}
                </label>
                <p className="text-xs text-muted-foreground">{t('deskForm.noteHint')}</p>
                <SupportTicketFilePicker labels={files} />
                <button type="submit" className={btnPrimary} data-desk-send>{t('deskForm.send')}</button>
              </ActionNavigateForm>
            </Card>
          )}
        </div>
        <div className="space-y-6">
          {canAct && !(ticket.onehr && ticket.status === 'closed') && <Card className="p-5">
            <ActionNavigateForm action={deskUpdateSupportTicketAction} className="space-y-3" data-desk-update-form>
              {hidden}
              <h2 className="text-sm font-semibold">{t('deskForm.manage')}</h2>
              {!ticket.onehr && <>
              <Field label={t('fields.assignee')}>
                <ChoiceSelect name="assigneeUserId" aria-label={t('fields.assignee')} className={inputCls} defaultValue={ticket.assigneeUserId ?? 'none'}
                  options={[{ value: 'none', label: t('desk.unassigned'), uncounted: true }, ...assignees.map((a) => ({ value: a.userId, label: a.name || a.userId }))]} />
              </Field>
              <Field label={t('fields.team')}>
                <input name="assignedTeam" maxLength={SUPPORT_TICKET_TEAM_MAX} defaultValue={ticket.assignedTeam ?? ''} className={inputCls} />
              </Field>
              </>}
              <Field label={t('fields.priority')}>
                <select name="priority" defaultValue={ticket.priority} className={inputCls}>
                  {SUPPORT_TICKET_PRIORITIES.map((v) => <option key={v} value={v}>{t(`priority.${v}`)}</option>)}
                </select>
              </Field>
              {statusChoices.length > 0 && (
                <Field label={t('fields.status')}>
                  <select name="status" defaultValue="" className={inputCls}>
                    <option value="">{t('deskForm.keepStatus', { status: t(`status.${ticket.status}`) })}</option>
                    {statusChoices.map((v) => <option key={v} value={v}>{t(`status.${v}`)}</option>)}
                  </select>
                </Field>
              )}
              <button type="submit" className={btnPrimary} data-desk-save>{t('deskForm.save')}</button>
            </ActionNavigateForm>
          </Card>}
          {onehrAssignees.length > 0 && ticket.status !== 'closed' && <OnehrTicketAssignCard ticket={ticket} choices={onehrAssignees} />}
          {ticket.onehr && canClose && <OnehrTicketCloseCard ticket={ticket} />}
          {canResolve && (
            <Card className="p-5">
              <ActionNavigateForm action={deskResolveSupportTicketAction} className="space-y-3" data-desk-resolve-form>
                {hidden}
                <h2 className="text-sm font-semibold">{t('deskForm.resolveTitle')}</h2>
                <Field label={t('fields.resolutionSummary')} required requiredAriaLabel={t('form.required')}>
                  <textarea name="resolutionSummary" required maxLength={SUPPORT_TICKET_RESOLUTION_MAX} rows={3} className={`${inputCls} h-auto py-2`} />
                </Field>
                <Field label={t('fields.rootCause')}>
                  <textarea name="rootCause" maxLength={SUPPORT_TICKET_RESOLUTION_MAX} rows={2} className={`${inputCls} h-auto py-2`} />
                </Field>
                <Field label={t('fields.correctiveAction')}>
                  <textarea name="correctiveAction" maxLength={SUPPORT_TICKET_RESOLUTION_MAX} rows={2} className={`${inputCls} h-auto py-2`} />
                </Field>
                <p className="text-xs text-muted-foreground">{t('deskForm.resolveHint')}</p>
                <button type="submit" className={btnPrimary} data-desk-resolve>{t('deskForm.resolve')}</button>
              </ActionNavigateForm>
            </Card>
          )}
          {!ticket.onehr && (ticket.status === 'resolved' || ticket.status === 'closed') && (
            <Card className="flex flex-wrap gap-3 p-5">
              {ticket.status === 'resolved' && (
                <ActionNavigateForm action={deskCloseOrReopenSupportTicketAction}>
                  {hidden}<input type="hidden" name="to" value="closed" />
                  <button type="submit" className={btnGhost} data-desk-close>{t('deskForm.close')}</button>
                </ActionNavigateForm>
              )}
              <ActionNavigateForm action={deskCloseOrReopenSupportTicketAction}>
                {hidden}<input type="hidden" name="to" value="reopened" />
                <button type="submit" className={btnGhost} data-desk-reopen>{t('deskForm.reopen')}</button>
              </ActionNavigateForm>
            </Card>
          )}
          {!ticket.onehr && ticket.category === 'enhancement' && (
            <Card className="space-y-2 p-5" data-desk-feedback>
              <h2 className="text-sm font-semibold">{t('deskForm.feedbackTitle')}</h2>
              {ticket.feedbackRequestId ? (
                <p className="text-sm">{t('deskForm.feedbackCopied')} {feedbackOpen && <Link className="text-primary hover:underline" href="/feedback">{t('deskForm.feedbackOpen')}</Link>}</p>
              ) : feedbackOpen ? (
                <ActionNavigateForm action={deskCopySupportTicketToFeedbackAction}>
                  {hidden}
                  <button type="submit" className={btnGhost} data-desk-copy-feedback>{t('deskForm.feedbackCopy')}</button>
                </ActionNavigateForm>
              ) : (
                <p className="text-sm text-muted-foreground">{t('deskForm.feedbackClosed')}</p>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
