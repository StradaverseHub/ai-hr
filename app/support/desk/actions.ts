'use server';
/**
 * Board 773bab8f — Support Tickets, the desk's saves. The desk is the customer's own HR administrators (owner decision
 * 17 Dec 2026): scopedAdmin admits administrators only, and its role-covered companies are the desk's scope. The owner
 * (packs/support-tickets/service) re-checks the ticket against that scope, and the database's read rules (migration
 * 10130, app.admin_company_ids) decide again on every statement. Each save keeps the app frame (ADR 0181 decision 4).
 */
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scopedAdmin } from '@/lib/scope';
import { requestsClientNavigation, type ActionNavigation } from '@/lib/action-navigation';
import { ModuleNotEnabledError } from '@/core/entitlements';
import {
  SupportTicketError, closeOrReopenSupportTicket, copySupportTicketToFeedback, postSupportTicketDeskMessage, resolveSupportTicket,
  updateSupportTicketAsDesk,
} from '@/packs/support-tickets/service';

const go = (data: FormData, href: string): ActionNavigation => {
  if (requestsClientNavigation(data)) return { navigate: href };
  redirect(href);
};
const text = (data: FormData, name: string) => {
  const v = data.get(name);
  return typeof v === 'string' ? v : '';
};
const ticketHref = (ticketId: string, feedback: Record<string, string>) =>
  `/support/desk/${encodeURIComponent(ticketId)}?${new URLSearchParams(feedback).toString()}`;

async function refusal(error: unknown): Promise<string> {
  const t = await getTranslations('supportTickets.errors');
  if (error instanceof SupportTicketError) return t(error.code);
  if (error instanceof ModuleNotEnabledError) return t('module');
  throw error;
}

/** One desk save, with the ticket's address and the toast on success. */
async function deskSave(data: FormData, toastKey: string, save: (ctx: Awaited<ReturnType<typeof scopedAdmin>>['s'], companies: string[], ticketId: string) => Promise<unknown>) {
  const t = await getTranslations('supportTickets');
  const ticketId = text(data, 'ticketId');
  const { s, allowedCompanyIds } = await scopedAdmin();
  try {
    await save(s, allowedCompanyIds ?? [], ticketId);
    return go(data, ticketHref(ticketId, { toast: t(toastKey) }));
  } catch (error) {
    return go(data, ticketHref(ticketId, { error: await refusal(error) }));
  }
}

/** Assignee, team, priority and status in one save. */
export async function deskUpdateSupportTicketAction(data: FormData): Promise<ActionNavigation> {
  return deskSave(data, 'toast.updated', (s, companies, ticketId) => updateSupportTicketAsDesk(s, companies, {
    ticketId, priority: text(data, 'priority') || null, assigneeUserId: text(data, 'assigneeUserId') || null,
    assignedTeam: data.has('assignedTeam') ? text(data, 'assignedTeam') : null, status: text(data, 'status') || null,
  }));
}

/** A reply to the writer (kind=reply, requestInfo=1 asks for more information) or an internal note (kind=internal_note). */
export async function deskMessageSupportTicketAction(data: FormData): Promise<ActionNavigation> {
  const kind = text(data, 'kind') === 'internal_note' ? 'internal_note' : 'reply';
  return deskSave(data, kind === 'internal_note' ? 'toast.noted' : 'toast.replied', (s, companies, ticketId) => postSupportTicketDeskMessage(s, companies, {
    ticketId, kind, body: text(data, 'body'), requestInfo: kind === 'reply' && text(data, 'requestInfo') === '1',
    uploadIds: data.getAll('uploadIds').filter((v): v is string => typeof v === 'string' && v !== ''),
  }));
}

export async function deskResolveSupportTicketAction(data: FormData): Promise<ActionNavigation> {
  return deskSave(data, 'toast.resolved', (s, companies, ticketId) => resolveSupportTicket(s, companies, {
    ticketId, resolutionSummary: text(data, 'resolutionSummary'), rootCause: text(data, 'rootCause'), correctiveAction: text(data, 'correctiveAction'),
  }));
}

/** to=closed closes a Resolved ticket; to=reopened reopens a Resolved or Closed one under the same Ticket ID. */
export async function deskCloseOrReopenSupportTicketAction(data: FormData): Promise<ActionNavigation> {
  const to = text(data, 'to') === 'reopened' ? 'reopened' : 'closed';
  return deskSave(data, to === 'closed' ? 'toast.closed' : 'toast.reopened', (s, companies, ticketId) => closeOrReopenSupportTicket(s, companies, { ticketId, to }));
}

/** Enhancement Request → the Feedback board, only while this customer's Feedback menu is on. */
export async function deskCopySupportTicketToFeedbackAction(data: FormData): Promise<ActionNavigation> {
  return deskSave(data, 'toast.copied', (s, companies, ticketId) => copySupportTicketToFeedback(s, companies, ticketId));
}
