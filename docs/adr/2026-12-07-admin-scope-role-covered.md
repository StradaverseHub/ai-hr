# Being employed at a company never adds admin access to it (board 3a58ec92)

Date: 7 December 2026. Status: built on branch `claude/admin-company-scope-3a58ec92`, migration 8470, not installed. The
approved plan on item 3a58ec92 is the requirement. This record grants no deployment authority and changes no data or
role assignment.

## Context

`core/read.ts allowedCompanies` answers every company a session may see: the companies its role assignments cover and
the companies it is employed at, each labelled `role` or `employment` (24 Nov 2026). `lib/scope.ts scopedAdmin` handed
that whole set to every admin page as its company scope, and `payroll_cycle` was readable tenant-wide, so Payroll Process
showed the cycles and periods of a company an HR administrator merely works at. Payroll runs, payslips and company
payroll settings were already limited to payroll administrators.

## Decisions

1. **Admin scope is role-covered companies only.** `scopedAdmin` (through `adminCompanyContextForPage`, derived from the
   frame's cached company context, no extra statement) and every admin-side caller of `allowedCompanies` keep only
   `role` rows (`core/admin-company-scope.ts isRoleCovered`): the assigned company, a descendant of an assigned parent
   company, every company under a group-wide non-employee role, every company for a group administrator. Employment
   companies stay for Mine, self-service and mixed-audience screens whose rows row security bounds
   (`companyContextForPage`, `scopedSession`). `test/admin-company-scope-inventory.test.ts` classifies every caller.
2. **Payroll screens use the payroll-admin set.** Payroll Process, its actions and the multi-company run read the
   companies the session administers payroll for (`payrollAdminCompanies`, 8210's `app.payroll_admin_company_ids()`),
   narrowed to the admin scope, with one set-based cycle read.
3. **payroll_cycle reads like payroll runs.** Migration 8470: a cycle is readable by a payroll administrator of its
   company or, for the cycle name Mine prints, through one's own payslips. Writes are unchanged.
4. **Refusal.** A request naming another company (an edited form or server-action argument, a typed resume link, a run
   visible only through one's own payslip on the run register, a Transaction View company parameter) is refused as a
   whole with one message that names nothing ("You do not have access to this company"), and the attempt is recorded in
   the payroll access log: a `payroll-data.accessed` event with action `refused`, the person, the surface, the company
   asked for and, where known, the run and month.

## Consequences

Some people see fewer companies in the company picker of admin screens; adding the company to their role restores it.
The top-bar company switcher still lists the employer as "own records only"; on an admin screen a pick of only that
company falls back to every role-covered company. Other tenant-only company catalogues and admin exports that silently
drop an out-of-scope company parameter are listed in the pull request for follow-up.
