# Who may delete a row: the database holds the administrator check

Date: 24 December 2026. Status: built on branch `claude/delete-admin-rules-10650` for review; the owner approved the direction
on 24 December 2026 for set-up tables and employee records. Migration: `10650_delete_admin_rules` (journal index 14050). Not
installed. This record grants no deployment authority.

## Context

Most tables have one `FOR ALL` rule. Its `USING` says who sees a row and its `WITH CHECK` says which administrator may write
one. PostgreSQL never reads `WITH CHECK` for a DELETE, so in 65 tables every session that could see a row could also delete it:
any session of the organisation for set-up, the employee or their manager for an employee record. The application checks the
administrator itself and no screen offers such a delete, so this is a second line of defence that was missing, not a known loss.

## Decisions

1. **One restrictive rule per table, for DELETE, for `ai_hr_app` only.** It is added to the existing rules, so SELECT, INSERT and
   UPDATE do not change. Foreign-key cascades and the owner's connections do not run as `ai_hr_app` and are not affected.
2. **It asks what the table's own `WITH CHECK` asks**, in the once-per-statement forms of ADR 0181. No allowlist grows.
3. **Records of an employee ask for an administrator of the employee's company**, also where the write rule accepts any
   administrator (`employee_cp38`, `employee_qualification`, `employment_review_reminder`, `review_document`,
   `leave_encashment_snapshot`). Nothing in the application deletes these, and an HR Admin role counts only in its companies.
4. **Two rules are wider than the write rule, because a leave type's delete would break otherwise.** An administrator of one
   company may delete a leave type nobody uses, with its settings. `entitlement_eligibility_rule` asks for any administrator:
   a selection naming another company would stay behind, silently. `leave_approval_policy` asks for the company's administrator,
   or any administrator when the rule belongs to one leave type: the foreign key would refuse the leave type.
5. **An employee may write a delegate line and never delete one.** Delegations are ended, not deleted, and nothing deletes a line
   for the employee. Likewise a person's own row and emergency contacts: written by the person, deleted by an administrator.
6. **A run's payslips are deleted through `payroll_history_native_payslip_write`**, a view that runs as its owner and asks
   `app.can_admin_payroll_employment` for each row. Reset, reprocess and draft delete are unchanged; the new rule closes the
   direct DELETE on `payslip`.
7. **A refused DELETE removes nothing and raises nothing.** Four services now check: clearing an EA amendment, deleting a payroll
   cycle, removing a profile photo, and the photo and emergency contacts of a data erasure.
8. **`leave_adjustment_batch` and `pcb_payment` are left out.** Their write rule names no administrator, so who may delete is a
   question for the owner. `test/delete-admin-rules.test.ts` lists them and fails for any other table with the gap.

## Consequences

- `CREATE POLICY` reads no row. It takes an ACCESS EXCLUSIVE lock on its table until the migration's transaction ends, so 65
  tables are locked for as long as 65 catalogue writes take (`test/delete-admin-rules-10650-timing.test.ts` measures it). The
  tables every page reads come last. A table that stays busy for 5 seconds refuses the whole migration, which leaves nothing
  behind and can be run again.
- The previous release keeps working on the new schema. In that release a payroll partner who also manages the employee would see
  an EA amendment "cleared" that stays; they could never set one.
- A record of a voided employment is hidden from the rule's own lookup, so only the owner's connection removes it.
