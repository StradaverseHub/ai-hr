'use server';
/**
 * Board 773bab8f — Support Tickets, the desk's saves. The desk is whoever holds "Answer support tickets" for the
 * ticket's company (board 132ddc4b; by default the customer's HR administrators and System administrators). No role in
 * the session decides it: the owner (packs/support-tickets/service) checks the ticket's company against
 * app.support_desk_company_ids() in the command's own transaction, and the read rules (migration 10150) decide again on
 * every statement. Each save keeps the app frame (ADR 0181 decision 4).
 */
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getBrowserCommandSession } from '@/lib/session';
import type { SessionContext } from '@/db/client';
import { requestsClientNavigation, type ActionNavigation } from '@/lib/action-navigation';
import { ModuleNotEnabledError } from '@/core/entitlements';
import {
  SupportTicketError, assignOnehrTicket, closeOnehrTicket, closeOrReopenSupportTicket, copySupportTicketToFeedback, postSupportTicketDeskMessage,
  reopenOnehrTicket, resolveSupportTicket,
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
async function deskSave<T>(data: FormData, toastKey: string, save: (ctx: SessionContext, companies: null, ticketId: string) => Promise<T>,
  /** The ticket is no longer this person's to open: back to the queue. */ gone?: (saved: T) => boolean) {
  const t = await getTranslations('supportTickets');
  const ticketId = text(data, 'ticketId');
  const s = await getBrowserCommandSession();
  try {
    // null: every company this person answers for; the owner checks the ticket's company against it.
    const saved = await save(s, null, ticketId);
    if (gone?.(saved)) return go(data, `/support/desk?${new URLSearchParams({ toast: t(toastKey) }).toString()}`);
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

/** An OneHR ticket closes in one step, with what was done and the reply; the person signed in is who closed it. */
export async function onehrCloseTicketAction(data: FormData): Promise<ActionNavigation> {
  return deskSave(data, 'toast.closed', (s, _companies, ticketId) => closeOnehrTicket(s, {
    ticketId, updatedAt: text(data, 'updatedAt'), done: text(data, 'done'), reply: text(data, 'reply'),
  }), (saved) => !saved.stillReadable);
}

export async function onehrAssignTicketAction(data: FormData): Promise<ActionNavigation> {
  return deskSave(data, 'toast.saved', (s, _companies, ticketId) => assignOnehrTicket(s, {
    ticketId, updatedAt: text(data, 'updatedAt'), assigneeUserId: text(data, 'assigneeUserId'),
  }));
}

export async function onehrReopenTicketAction(data: FormData): Promise<ActionNavigation> {
  return deskSave(data, 'toast.reopened', (s, _companies, ticketId) => reopenOnehrTicket(s, { ticketId, updatedAt: text(data, 'updatedAt') }));
}

/** Enhancement Request → the Feedback board, only while this customer's Feedback menu is on. */
export async function deskCopySupportTicketToFeedbackAction(data: FormData): Promise<ActionNavigation> {
  return deskSave(data, 'toast.copied', (s, companies, ticketId) => copySupportTicketToFeedback(s, companies, ticketId));
}
