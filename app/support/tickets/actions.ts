'use server';
/**
 * Board 773bab8f — Support Tickets, the writer's saves: save a draft or submit, delete a draft, reply, and answer
 * "Has your issue been resolved?". Each keeps the app frame (ADR 0181 decision 4): from an <ActionNavigateForm> it returns
 * where to go with the outcome as a toast; from a plain form it redirects without revalidating. The owner
 * (packs/support-tickets/service) checks the module, the person and the ticket; the database's read rules (migration
 * 10110) decide what this person may write.
 */
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getBrowserCommandSession } from '@/lib/session';
import { inAppHref, requestsClientNavigation, type ActionNavigation } from '@/lib/action-navigation';
import { ModuleNotEnabledError } from '@/core/entitlements';
import {
  SupportTicketError, confirmSupportTicketResolution, deleteSupportTicketDraft, replyToSupportTicket, saveSupportTicketDraft,
  submitSupportTicket,
} from '@/packs/support-tickets/service';

const go = (data: FormData, href: string): ActionNavigation => {
  if (requestsClientNavigation(data)) return { navigate: href };
  redirect(href);
};
const text = (data: FormData, name: string) => {
  const v = data.get(name);
  return typeof v === 'string' ? v : '';
};
const withFeedback = (href: string, feedback: Record<string, string>) => {
  const url = new URL(inAppHref(href) ?? '/support/tickets', 'http://in-app.invalid');
  for (const [k, v] of Object.entries(feedback)) url.searchParams.set(k, v);
  return `${url.pathname}?${url.searchParams.toString()}`;
};

async function refusal(error: unknown): Promise<string> {
  const t = await getTranslations('supportTickets.errors');
  if (error instanceof SupportTicketError) return t(error.code);
  if (error instanceof ModuleNotEnabledError) return t('module');
  throw error;
}

/** Save draft (intent=draft) or Submit (intent=submit) from the ticket form. */
export async function saveSupportTicketAction(data: FormData): Promise<ActionNavigation> {
  const t = await getTranslations('supportTickets');
  const draftId = text(data, 'draftId') || null;
  const here = draftId ? `/support/tickets/new?draft=${encodeURIComponent(draftId)}` : '/support/tickets/new';
  const input = {
    draftId, companyId: text(data, 'companyId'), category: text(data, 'category'), priority: text(data, 'priority'),
    moduleCode: text(data, 'moduleCode'), page: text(data, 'page'), subject: text(data, 'subject'), description: text(data, 'description'),
    affectedEmployeeCode: text(data, 'affectedEmployeeCode'),
    uploadIds: data.getAll('uploadIds').filter((v): v is string => typeof v === 'string' && v !== ''),
  };
  try {
    const ctx = await getBrowserCommandSession();
    if (text(data, 'intent') === 'draft') {
      const { id } = await saveSupportTicketDraft(ctx, input);
      return go(data, withFeedback(`/support/tickets/new?draft=${id}`, { toast: t('toast.draftSaved') }));
    }
    const { id, ticketNo } = await submitSupportTicket(ctx, input);
    return go(data, withFeedback(`/support/tickets/${id}`, { toast: t('toast.submitted', { ticketNo }) }));
  } catch (error) {
    return go(data, withFeedback(here, { error: await refusal(error) }));
  }
}

export async function deleteSupportTicketDraftAction(data: FormData): Promise<ActionNavigation> {
  const t = await getTranslations('supportTickets');
  const draftId = text(data, 'draftId');
  try {
    await deleteSupportTicketDraft(await getBrowserCommandSession(), draftId);
    return go(data, withFeedback('/support/tickets', { toast: t('toast.draftDeleted') }));
  } catch (error) {
    return go(data, withFeedback(`/support/tickets/new?draft=${encodeURIComponent(draftId)}`, { error: await refusal(error) }));
  }
}

export async function replySupportTicketAction(data: FormData): Promise<ActionNavigation> {
  const t = await getTranslations('supportTickets');
  const ticketId = text(data, 'ticketId');
  const here = `/support/tickets/${encodeURIComponent(ticketId)}`;
  try {
    await replyToSupportTicket(await getBrowserCommandSession(), {
      ticketId, body: text(data, 'body'),
      uploadIds: data.getAll('uploadIds').filter((v): v is string => typeof v === 'string' && v !== ''),
    });
    return go(data, withFeedback(here, { toast: t('toast.replied') }));
  } catch (error) {
    return go(data, withFeedback(here, { error: await refusal(error) }));
  }
}

/** "Has your issue been resolved?" — answer=yes closes the ticket; answer=no reopens it under the same Ticket ID. */
export async function confirmSupportTicketAction(data: FormData): Promise<ActionNavigation> {
  const t = await getTranslations('supportTickets');
  const ticketId = text(data, 'ticketId');
  const here = `/support/tickets/${encodeURIComponent(ticketId)}`;
  const resolved = text(data, 'answer') === 'yes';
  try {
    await confirmSupportTicketResolution(await getBrowserCommandSession(), { ticketId, resolved, comment: text(data, 'comment') });
    return go(data, withFeedback(here, { toast: resolved ? t('toast.confirmed') : t('toast.reopened') }));
  } catch (error) {
    return go(data, withFeedback(here, { error: await refusal(error) }));
  }
}
