# Support Tickets: a tenant-side help desk, internal notes the writer never reads (board 773bab8f stage 1)

Date: 17 December 2026. Status: built on branch `claude/ticket-desk-773bab8f` for review. Migration:
`10130_support_tickets` (journal index 13530). Not installed. The approved plan on board item 773bab8f (revision 2)
and the owner's decisions of 17 December 2026 are the requirement. This record grants no deployment authority.

## Context

The reporter asked for a ticket loop inside AI-HR: anyone who uses the system raises a ticket (category, priority,
module, page, description, files), follows it, answers questions, and confirms the fix; a support desk assigns,
answers, writes internal notes, resolves and closes. Stage 2 (reports, SLA timers, configurable categories and
numbering) is separate.

Three owner decisions of 17 December 2026 shape it:

1. **The desk is each customer's own HR administrators.** No operator console desk, no `app.operator_support_*`
   function, and no operator read of ticket content or files. A ticket never leaves its tenant.
2. **Not billable.** The module is a catalogue row only; no price, seat or meter.
3. **Module switch only.** `support_tickets` is off by default and switched per customer like any other module; no
   setting row. The two `packs/catalog.ts` entries (the `MODULE_CATALOG` row and the reserved
   `LEGACY_MODULE_ENV_GATES` name) are the approved catalogue change, recorded in the restricted-upgrade
   `leafAdditions`.

## Decisions

1. **Actors.** A *writer* is any signed-in account (every role; Function Access column "My Tickets", guard
   `scopedSession`). The *desk* is an HR administrator (`hr_admin` or `super_admin`) for the ticket's company
   (Function Access column "Answer support tickets", guard `scopedAdmin`). The plan's two permission names map onto
   these columns: `support.ticket.submit` is the first, `support.ticket.answer` the second. Function Access is
   derived from the guards repository-wide (`lib/permissions.ts` `canReach`), so neither is a separately grantable
   key in stage 1; making answer authority grantable per role needs the read rules below to read that grant too, and
   is left for a later decision rather than built half-way.

   **Amended 18 December 2026 (board 132ddc4b, migration `10150_support_ticket_answer_access`, journal index 13550).**
   Answering is now the grantable company-scoped permission `support.ticket.answer` ("Answer support tickets"), a
   tickable cell (View, Add, Edit; Delete unavailable) in Roles and User Groups like any other capability. Day one
   changes nothing: 10150 grants it to every active System administrator and HR administrator group, and
   `app.access_install_defaults` gives it to a new customer's HR administrators; the grant moves no configuration
   revision and writes no event (as 5773 did for movement deletion), and every later change through the editor is
   audited by the existing `access-configuration.changed` history. One reader owns the answer:
   `app.support_desk_company_ids()` (the companies the signed-in person answers for, one InitPlan per statement;
   set-based, equal company by company to `app.access_allowed_for_tenant`; before a customer's Access configuration
   is installed it keeps the stage 1 rule, an HR or super administrator role covering the company). The desk branches
   of the 10130 read rules call it in place of `app.admin_company_ids()`; the writer's branches are unchanged. The
   desk pages use `scopedSession` and send home anyone with no desk company; the desk commands check the ticket's
   company against the same function inside their own transaction (the session's role no longer decides); the menu
   row follows the shell fact `supportDeskAccess` from the same function. The Assign to list and the desk notices'
   recipients come from `app.support_ticket_answerers(tenant, company)` (owner only), read through
   `app.support_ticket_answerer_ids(ticket)` (a caller who answers that ticket) and
   `app.support_ticket_desk_recipients(event)` (keyed by the ticket's desk notice event, as
   `app.bulk_job_notice_recipients`), bounded to 500. Function Access lists the desk under `scopedSession` with a
   scope note. Ticket writers are not affected.
2. **Rows and visibility (migration 10130, row security on, application role).**
   - `support_ticket`: the writer reads their own tickets and drafts; the desk reads the *submitted* tickets of the
     companies it administers. A draft is its writer's alone.
   - `support_ticket_message`: replies are read by the writer and the desk; internal notes by the desk only.
   - `support_ticket_attachment`: a file on an internal note is read by the desk only; the rest like their message.
   - `support_ticket_event`: history rows marked `desk` (an internal note added, a copy to Feedback) are the desk's only.
   - `support_ticket_upload`: a person's staged files, theirs alone, cleared after a day if never sent.
   - `support_ticket_counter`: owner only, written by the guard trigger.
   Every rule reads the administration scope once per statement,
   `company_id = ANY ((SELECT app.admin_company_ids())::uuid[])` (ADR 0181), and no rule calls a function with a
   column of the row. The application code never names `app.admin_company_ids()`; desk commands take the desk's
   companies from the page (`scopedAdmin`) and the rule re-checks them. The writer's read
   (`readSupportTicket(..., { view: 'writer' })`) also leaves out internal notes, their files and desk-only history,
   and the writer's screens drop them once more (`components/support-tickets/ticket-views.tsx`), so a page can never
   draw them even for a writer who also administers the company.
3. **Append-only.** The application role has SELECT and INSERT only on messages, attachments and history: a reply,
   a note, a file and a history row are never edited or removed. Only a draft can be deleted, by its writer. The
   migration revokes UPDATE, DELETE and TRUNCATE explicitly, because `deploy/bootstrap-db.sql` gives every new table
   full write by default privilege (the 0313 recipe); `test/support-tickets-db.test.ts` proves the refusal as the app role.
4. **The original stays the original.** `app.support_ticket_guard()` (BEFORE INSERT OR UPDATE, every writer,
   the owner included) refuses any change to the Ticket ID, submitted time, company, category, module, page,
   affected employee, subject or description once submitted, and any change of writer or identity ever. More
   information arrives as a reply.
5. **Ticket ID.** `TKT-YYYY-NNNNNN`, per tenant and per Malaysian calendar year of submission, allocated in the
   submitting transaction by the guard under the counter row's lock (`INSERT … ON CONFLICT DO UPDATE … RETURNING`),
   so concurrent submits never share or skip a number. Drafts have no number. A reopened ticket keeps its number.
6. **Nine statuses after Draft.** New, Open, Assigned, In Progress, Pending User Response, Pending Development,
   Resolved, Closed, Reopened. The guard enforces the machine: any active status moves to another active status or
   to Resolved (desk); Resolved moves to Closed or Reopened; Closed moves to Reopened (desk). The writer has exactly
   two moves of their own: answering a Pending User Response (back to Open) and confirming a Resolved ticket
   (Yes closes it with reason `confirmed`; No reopens it with the same Ticket ID). Those two moves can change the
   status only, never the desk's fields.
7. **Auto-close.** A ticket Resolved for 7 days without an answer closes with reason `auto` in the nightly pass
   (`scripts/review-sweep.ts`, job key `review.sweep`, whose job-run record now carries `supportTicketsAutoClosed`
   and `supportTicketUploadsCleared`), through the owner connection in bounded batches. It writes a history row
   with no actor and a `support-ticket.closed` event, so the writer is told. No new cron line or job kind.
8. **Files.** Admitted by content, never by name or declared type (`lib/support-tickets/files.ts`): PNG, JPEG, PDF,
   XLSX and DOCX by signature (the two Office types by their ZIP entries), CSV only when it is text without NUL
   bytes; 10 MB a file, 5 a message (the database checks the signatures again and counts the files under an
   advisory lock). Files are stored in the database (bytea), like feedback attachments. A download is
   `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store` and a
   sandboxing CSP, never shown inline, and appends a `support-ticket.attachment-downloaded` event (the audit row).
   A link the reader's rules do not admit answers 404, the same as a missing file. There is no malware scanning in
   the codebase; content admission and download-only headers are the stage 1 protection.
9. **Notifications.** Each command appends its domain event in the same transaction; eight registry recipes turn
   them into notices: new ticket, writer replied and writer reopened go to the desk (the HR administrators of the
   ticket's company); desk replied, more information requested, resolved, closed and reopened by the desk go to the
   writer. Events never carry the subject, description or message text, only the Ticket ID. Stage 1 delivers them in
   the app only (no email category), see Consequences.

   *Amended 18 December 2026 (board f092b402, migration 10160).* Owner 18 Dec 2026: opt-in like other email types,
   superseding the plan's default-on. The five notices that go to the writer (desk replied, more information
   requested, resolved, closed, reopened by the desk) are the new "Support tickets" email category
   (`support_tickets`). As for every other category, the customer's switch is off until a group administrator turns it
   on, and each person opts in through the existing verified-identity consent flow; nothing is on by default. The email
   goes only to the person who raised the ticket and carries only the Ticket ID and the link to open the ticket: the
   text comes from `app.private_workflow_mail`, which answers only for a delivery whose recipient is the ticket's
   writer, so no subject, description, message, internal note or file travels by email. Desk notices stay in the
   bell, and internal notes raise no event, so they never email. Both delivery paths (embedded login and the
   compatibility relay) read the same database message.
10. **Copy to Feedback.** An Enhancement Request can be copied by the desk to a Feedback item (category
    enhancement), once, and only while the customer's Feedback menu is on. The link is kept on the ticket.
11. **Reads.** Lists are keyset pages with capped counts (`listCountCap`), one company-array parameter, and the
    desk's New and Waiting counters are bounded the same way. Every page and action has a read budget.
12. **Menu.** One "Support Tickets" main menu in the shared part of the rail (both workspaces): My Tickets, Submit a
    Ticket, and the Support Desk for HR administrators. It shows only while the module is on for the customer
    (`MODULE_OF_HREF`), and every page refuses on its own when the module is off.

## Consequences

- An HR administrator is both a writer (their own tickets) and the desk (their companies' tickets). A ticket raised
  by an HR administrator about their own company is visible to every HR administrator of that company, themselves
  included; there is no "desk-only for others" split.
- A customer whose HR team wants a ticket answered by the AI-HR operator still needs the existing Feedback route:
  operators cannot read tickets by design.
- Email delivery of ticket notices was not wired in stage 1 (in-app notices only). Since 18 December 2026 (board
  f092b402) the writer's notices can also be emailed, opt-in per customer and per person like every other email type;
  the Support Desk's notices stay in the bell. A compatibility identity-email relay built before this change skips the
  new category (`notEligible`, nothing sent) until it is rebuilt; embedded-login installations need no host change.
- Answer authority follows the "Answer support tickets" permission and its company scope (amended 18 December
  2026, board 132ddc4b). A customer can give it to any role, or take it from HR administrators; the System
  administrator role keeps every capability, so a group administrator always answers. A person who holds the
  permission for a company sees every submitted ticket of it, internal notes included.

## Evidence

`test/support-tickets-db.test.ts` (isolation as the application role across tenants, companies, writers and
internal notes; numbering race; status machine; confirm and reopen; auto-close; append-only; immutable original;
attachment admission in the database), `test/support-tickets-files.test.ts` (content sniffing and download headers),
`test/support-tickets-10130-policy-timing.test.ts` (the read rules at 71-company scale), the read-budget tests and
the rendered journeys in `test/support-tickets-journeys.dom.test.tsx`. Board 132ddc4b adds
`test/support-tickets-answer-access-db.test.ts` (grant and removal per role and company, a custom role for one
company, the set reader against the canonical decision, the Assign to list, desk notices, tenants, writers, and the
uninstalled-configuration fallback) and `test/support-tickets-10150-policy-timing.test.ts` (the rewritten rules at
71-company scale, a custom-role reader and a removed grant). Board f092b402 adds
`test/support-tickets-email-db.test.ts` (switch off, no consent, the five notices to the writer only, internal notes
and desk notices never emailed, the Ticket-ID-only text in a stored locale, and no text for anyone but the writer).
