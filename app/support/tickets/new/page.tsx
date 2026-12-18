import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { Card, Field, PageHeader, btnGhost, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
import { SupportTicketFilePicker } from '@/components/support-tickets/file-picker';
import { supportTicketFileLabels } from '@/components/support-tickets/ticket-views';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import {
  SUPPORT_TICKET_CATEGORIES, SUPPORT_TICKET_MODULES, SUPPORT_TICKET_PAGE_MAX, SUPPORT_TICKET_PRIORITIES, SUPPORT_TICKET_SUBJECT_MAX,
  SUPPORT_TICKET_TEXT_MAX,
} from '@/lib/support-tickets/model';
import { readSupportTicket, supportTicketCompanyChoices } from '@/packs/support-tickets/service';
import { deleteSupportTicketDraftAction, saveSupportTicketAction } from '../actions';

/**
 * Board 773bab8f — Submit a Ticket (and continue a saved draft, ?draft=). The writer picks one of the companies of their
 * current company context; the Ticket ID is given on submit. Files go up one by one through the picker before the form is
 * sent. Reads: the company names (one statement) and, for a draft, the draft itself.
 */
export default async function SubmitTicketPage({ searchParams }: { searchParams: Promise<{ draft?: string }> }) {
  await requireModule('support_tickets');
  const { s, scopeIds } = await scopedSession();
  const t = await getTranslations('supportTickets');
  const { draft: draftId } = await searchParams;
  const [companies, draft] = await Promise.all([
    supportTicketCompanyChoices(s, scopeIds),
    draftId ? readSupportTicket(s, draftId, { view: 'writer' }) : null,
  ]);
  if (draftId && !draft) notFound();
  if (draft && draft.status !== 'draft') redirect(`/support/tickets/${draft.id}`);
  const required = t('form.required');
  return (
    <div className={pageWideCls}>
      <PageHeader title={draft ? t('form.draftTitle') : t('form.title')} description={t('form.description')}
        back={{ href: '/support/tickets', label: t('list.title') }} />
      <Card className="p-5" data-tour="support-ticket-form">
        <ActionNavigateForm action={saveSupportTicketAction} className="grid grid-cols-1 gap-4 md:grid-cols-2" data-support-ticket-form>
          {draft && <input type="hidden" name="draftId" value={draft.id} />}
          <Field label={t('fields.company')} required requiredAriaLabel={required}>
            <ChoiceSelect name="companyId" required aria-label={t('fields.company')} className={inputCls}
              defaultValue={draft?.companyId ?? (companies.length === 1 ? companies[0].id : '')}
              blank={companies.length === 1 ? null : t('form.choose')} options={companies.map((c) => ({ value: c.id, label: c.name }))} />
          </Field>
          <Field label={t('fields.category')} required requiredAriaLabel={required}>
            <ChoiceSelect name="category" required aria-label={t('fields.category')} className={inputCls} defaultValue={draft?.category ?? ''}
              blank={t('form.choose')} options={SUPPORT_TICKET_CATEGORIES.map((v) => ({ value: v, label: t(`category.${v}`) }))} />
          </Field>
          <Field label={t('fields.module')} required requiredAriaLabel={required}>
            <ChoiceSelect name="moduleCode" required aria-label={t('fields.module')} className={inputCls} defaultValue={draft?.moduleCode ?? ''}
              blank={t('form.choose')} options={SUPPORT_TICKET_MODULES.map((v) => ({ value: v, label: t(`module.${v}`) }))} />
          </Field>
          <Field label={t('fields.priority')} required requiredAriaLabel={required}>
            <select name="priority" required defaultValue={draft?.priority ?? 'normal'} className={inputCls}>
              {SUPPORT_TICKET_PRIORITIES.map((v) => <option key={v} value={v}>{t(`priority.${v}`)}</option>)}
            </select>
          </Field>
          <Field label={t('fields.page')}>
            <input name="page" maxLength={SUPPORT_TICKET_PAGE_MAX} defaultValue={draft?.page ?? ''} placeholder={t('form.pageHint')} className={inputCls} />
          </Field>
          <Field label={t('fields.affectedEmployee')}>
            <input name="affectedEmployeeCode" maxLength={60} defaultValue={draft?.affectedEmployeeCode ?? ''} placeholder={t('form.employeeHint')} className={inputCls} autoComplete="off" />
          </Field>
          <Field label={t('fields.subject')} required requiredAriaLabel={required} className="md:col-span-2">
            <input name="subject" required maxLength={SUPPORT_TICKET_SUBJECT_MAX} defaultValue={draft?.subject ?? ''} className={inputCls} />
          </Field>
          <Field label={t('fields.description')} required requiredAriaLabel={required} className="md:col-span-2">
            <textarea name="description" required maxLength={SUPPORT_TICKET_TEXT_MAX} rows={8} defaultValue={draft?.description ?? ''}
              placeholder={t('form.descriptionHint')} className={`${inputCls} h-auto py-2`} />
          </Field>
          <div className="space-y-1.5 md:col-span-2">
            <span className="text-xs font-medium text-muted-foreground">{t('files.title')}</span>
            <SupportTicketFilePicker initial={draft?.draftUploads ?? []} labels={supportTicketFileLabels(t)} />
          </div>
          <p className="text-xs text-muted-foreground md:col-span-2">{t('form.afterSubmit')}</p>
          <div className="flex flex-wrap gap-3 md:col-span-2">
            <button type="submit" name="intent" value="submit" className={btnPrimary} data-ticket-submit>{t('form.submit')}</button>
            <button type="submit" name="intent" value="draft" formNoValidate className={btnGhost} data-ticket-save-draft>{t('form.saveDraft')}</button>
          </div>
        </ActionNavigateForm>
        {draft && (
          <ActionNavigateForm action={deleteSupportTicketDraftAction} className="mt-4 border-t border-border pt-4">
            <input type="hidden" name="draftId" value={draft.id} />
            <button type="submit" className="text-sm text-destructive hover:underline" data-ticket-delete-draft>{t('form.deleteDraft')}</button>
          </ActionNavigateForm>
        )}
      </Card>
    </div>
  );
}
