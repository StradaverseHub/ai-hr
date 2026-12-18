/**
 * Support Tickets (board 773bab8f, stage 1) — the shared, client-safe vocabulary: categories, priorities, the affected
 * module list, the nine statuses and who may move a ticket where. No database, no server import.
 *
 * Codes are stable and stored as text (migration 10130 checks the same lists); labels live in the `supportTickets`
 * message namespace, so stage 2 can make the lists configurable without rewriting stored tickets.
 */
export const SUPPORT_TICKET_CATEGORIES = [
  'system_error', 'function_not_working', 'access_permission', 'payroll', 'attendance', 'leave',
  'employee_personnel', 'data_information', 'how_to', 'enhancement', 'other',
] as const;
export type SupportTicketCategory = (typeof SUPPORT_TICKET_CATEGORIES)[number];

export const SUPPORT_TICKET_PRIORITIES = ['low', 'normal', 'high', 'critical'] as const;
export type SupportTicketPriority = (typeof SUPPORT_TICKET_PRIORITIES)[number];

/** The affected AI-HR area the writer picks ("Module"). Stage 1 offers a fixed list; stage 2 may configure it. */
export const SUPPORT_TICKET_MODULES = [
  'employees', 'organisation', 'leave', 'attendance', 'claims', 'payroll', 'performance', 'rewards', 'recruitment',
  'lifecycle', 'approvals', 'self_service', 'reports', 'settings', 'security', 'ai_centre', 'other',
] as const;
export type SupportTicketModule = (typeof SUPPORT_TICKET_MODULES)[number];

/** `draft` is the writer's private stage before submit; the other nine are the plan's statuses. */
export const SUPPORT_TICKET_STATUSES = [
  'draft', 'new', 'open', 'assigned', 'in_progress', 'pending_user', 'pending_development', 'resolved', 'closed', 'reopened',
] as const;
export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];
export const SUBMITTED_STATUSES = SUPPORT_TICKET_STATUSES.filter((s) => s !== 'draft') as Exclude<SupportTicketStatus, 'draft'>[];

/** Statuses in which the desk is working the ticket (the machine's "active" set). */
export const ACTIVE_STATUSES = ['new', 'open', 'assigned', 'in_progress', 'pending_user', 'pending_development', 'reopened'] as const;
/** "Waiting for us": the desk owes the next step (not waiting on the writer, development, or the writer's confirmation). */
export const WAITING_FOR_DESK_STATUSES = ['new', 'open', 'assigned', 'in_progress', 'reopened'] as const;

/** Statuses the desk may set by hand from an active status (Resolved needs a resolution summary). */
export const DESK_ACTIVE_TARGETS = ['open', 'assigned', 'in_progress', 'pending_user', 'pending_development', 'resolved'] as const;

export type SupportTicketActor = 'writer' | 'desk' | 'system';

/**
 * Whether `actor` may move a ticket from `from` to `to`. The database guard (app.support_ticket_guard) enforces the
 * same machine for every writer; the actor split mirrors the read rules (the writer's two answers, the desk's work).
 */
export function canMoveSupportTicket(actor: SupportTicketActor, from: SupportTicketStatus, to: SupportTicketStatus): boolean {
  if (from === to) return false;
  if (actor === 'writer') {
    return (from === 'draft' && to === 'new')
      || (from === 'pending_user' && to === 'open')
      || (from === 'resolved' && (to === 'closed' || to === 'reopened'));
  }
  if (actor === 'system') return from === 'resolved' && to === 'closed';
  if ((ACTIVE_STATUSES as readonly string[]).includes(from)) return (DESK_ACTIVE_TARGETS as readonly string[]).includes(to);
  if (from === 'resolved') return to === 'closed' || to === 'reopened';
  if (from === 'closed') return to === 'reopened';
  return false;
}

/** The statuses the desk is offered from `from` (resolve, close and reopen have their own buttons). */
export function deskStatusChoices(from: SupportTicketStatus): SupportTicketStatus[] {
  if (!(ACTIVE_STATUSES as readonly string[]).includes(from)) return [];
  return (['open', 'assigned', 'in_progress', 'pending_user', 'pending_development'] as const).filter((to) => to !== from);
}

export const SUPPORT_TICKET_AUTO_CLOSE_DAYS = 7;

/** Attachment admission (plan: up to 5 files of 10 MB each per message). */
export const SUPPORT_TICKET_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const SUPPORT_TICKET_MAX_FILES_PER_MESSAGE = 5;
/** Staged files one person may hold before sending (protects storage; a message still carries at most five). */
export const SUPPORT_TICKET_MAX_STAGED_UPLOADS = 20;

export const SUPPORT_TICKET_SUBJECT_MAX = 200;
export const SUPPORT_TICKET_TEXT_MAX = 10000;
export const SUPPORT_TICKET_RESOLUTION_MAX = 4000;
export const SUPPORT_TICKET_PAGE_MAX = 200;
export const SUPPORT_TICKET_TEAM_MAX = 120;

export type SupportTicketMessageKind = 'reply' | 'internal_note';
export type SupportTicketEventKind =
  | 'submitted' | 'assigned' | 'priority_changed' | 'status_changed' | 'replied' | 'note_added' | 'resolved'
  | 'confirmed' | 'reopened' | 'closed' | 'auto_closed' | 'copied_to_feedback';

export const SUPPORT_TICKET_SORTS = ['updated', 'submitted', 'priority'] as const;
export type SupportTicketSort = (typeof SUPPORT_TICKET_SORTS)[number];

export const isSupportTicketCategory = (v: unknown): v is SupportTicketCategory =>
  typeof v === 'string' && (SUPPORT_TICKET_CATEGORIES as readonly string[]).includes(v);
export const isSupportTicketPriority = (v: unknown): v is SupportTicketPriority =>
  typeof v === 'string' && (SUPPORT_TICKET_PRIORITIES as readonly string[]).includes(v);
export const isSupportTicketModule = (v: unknown): v is SupportTicketModule =>
  typeof v === 'string' && (SUPPORT_TICKET_MODULES as readonly string[]).includes(v);
export const isSupportTicketStatus = (v: unknown): v is SupportTicketStatus =>
  typeof v === 'string' && (SUPPORT_TICKET_STATUSES as readonly string[]).includes(v);
export const isSupportTicketSort = (v: unknown): v is SupportTicketSort =>
  typeof v === 'string' && (SUPPORT_TICKET_SORTS as readonly string[]).includes(v);

/** A Ticket ID search term, normalised for a contains match: "tkt-2026-12" → "TKT-2026-12", "123" → "123". Only
 *  letters TKT, digits and dashes are kept as a term, so it never carries a LIKE wildcard. Anything else is ignored. */
export function normaliseTicketNoSearch(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim().toUpperCase();
  return /^(TKT-?)?[0-9-]{1,16}$/.test(v) && /[0-9]/.test(v) ? v : undefined;
}

/** "17 Dec 2026, 14:05" in Malaysian time (the HR date owner's zone), or '—'. */
export function formatSupportTicketTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kuala_Lumpur', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date);
}

/** File size for people: "820 KB", "4.2 MB". */
export function formatSupportTicketFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
