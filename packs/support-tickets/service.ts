/**
 * Support Tickets service facade (board 773bab8f). The ONE module outside-the-pack callers import for ticket services;
 * it re-exports the implementation in place (core/support-tickets.ts). test/support-tickets-pack-drift.test.ts fails any
 * file outside the pack surface that imports the implementation directly.
 *
 * Server-only in practice (drags in db/client) — never import from client components; the pack's client-safe
 * declaration is `packs/support-tickets/index.ts`, and the shared vocabulary is lib/support-tickets/model.ts.
 */
export * from '../../core/support-tickets';
export * from '../../core/onehr-ticket-report';
