import { Inbox, LifeBuoy, ListChecks, SquarePen } from 'lucide-react';
import { registerPack, type ModulePack } from '../registry';

/**
 * Support Tickets pack (board 773bab8f, stage 1; docs/adr/2026-12-17-support-tickets.md). Client-safe declaration:
 * flat descriptors and lucide refs only. The services are core/support-tickets.ts behind ./service; the nightly
 * auto-close and staged-file cleanup are ./sweep (plain Node, run by scripts/review-sweep.ts).
 *
 * Menu: one "Support Tickets" node in the Home section, beside Feedback. Every signed-in user sees My Tickets and
 * Submit Ticket; the Support Desk row is for the people who answer tickets (the customer's own desk, owner decision
 * 17 December 2026; board 132ddc4b: whoever holds "Answer support tickets" for a company, the rail's supportDeskAccess
 * fact). The whole node follows the `support_tickets` module (lib/navigation/shell-inventory.ts MODULE_OF_HREF), so a
 * customer without the module sees no row, and every page and action refuses on its own as well.
 */
export const supportTicketsPack: ModulePack = {
  id: 'support_tickets',
  kind: 'module',
  serviceFacade: 'packs/support-tickets/service',
  navNodes: [{
    group: 'main',
    labelKey: 'supportTickets',
    icon: LifeBuoy,
    activeMatch: 'children',
    children: [
      { href: '/support/tickets', labelKey: 'myTickets', icon: ListChecks, exactHref: true },
      { href: '/support/tickets/new', labelKey: 'submitTicket', icon: SquarePen },
      { href: '/support/desk', labelKey: 'supportDesk', icon: Inbox },
    ],
  }],
  satelliteTables: [
    { table: 'support_ticket', note: 'one ticket under one Ticket ID (TKT-YYYY-NNNNNN): original content, desk fields, status' },
    { table: 'support_ticket_counter', note: 'per-tenant, per-year Ticket ID counter (owner only, written by the guard trigger)' },
    { table: 'support_ticket_message', note: 'append-only replies and internal notes' },
    { table: 'support_ticket_attachment', note: 'append-only files of a submission, reply or note (sniffed type, 10 MB)' },
    { table: 'support_ticket_event', note: 'append-only ticket history; desk-only rows never reach the writer' },
    { table: 'support_ticket_upload', note: 'a person\'s staged files before sending (private, cleared after a day)' },
  ],
};

// Static module-load registration (ADR-0080 D8 wiring convention). Idempotent under dev HMR.
registerPack(supportTicketsPack);
