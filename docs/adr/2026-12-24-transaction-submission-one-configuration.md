# Payroll Transaction Submission: one configuration says who submits, for whom, which Pay Items and until when

Date: 24 December 2026. Status: stage 1 built on branch `claude/transaction-submission-aa66fa72` for review (board aa66fa72,
approved). Migration: `10690_payroll_txn_submission_one_config` (journal index 14090). Not installed. This record grants no
deployment authority. The new menu name, the submitter's workspace and its employee list are stage 2.

## Context

Since board 6e7d2d2f a configuration named submitters per company, Master Persons and Pay Items; the cut-off day belonged to
the company. Whoever had a company could submit for every employee in it. With two configurations a submitter had the
companies of one and the Pay Items of the other together. A Master Person could follow submissions and nothing else.

## Decisions

1. **A configuration is Master Employees × Companies, employment details, Pay Items and a cut-off day.** One form saves all of
   it. Every Master Employee of a configuration has every company of it.
2. **One submission belongs to one configuration** (`payroll_txn_submission.config_id`). Create, the employee lookup, each
   row, the import and the submission read that one. Two configurations never combine. A submitter with several chooses first.
3. **Eligibility is the shared criteria of `core/org-criteria.ts`,** limited to employment details (`ELIGIBILITY_FIELDS`);
   gender, race, religion and nationality are not offered. A Master Employee may not read the assignments of the people they
   submit for, so the database answers: `app.payroll_txn_config_employees` (definer, the caller's own configurations only)
   over `app.payroll_txn_criteria_employments` (invoker). This is a second evaluation of the same conditions.
   `test/payroll-txn-submission-eligibility-aa66fa72.test.ts` holds the two equal for every offered field. A field added to
   the one list is refused by the function until it is added there.
4. **The day that counts** is the last day of the payroll month, or the employee's last day when that is earlier. Someone who
   leaves in the month is also covered by their status on the day before their last day, when they were not Resigned yet.
5. **The administrator's count and list use the same rule** in the administrator's own session, over the companies they
   administer payroll for.
6. **After the cut-off day a configuration refuses a first submission or marks it Late.** New ones refuse; existing ones keep
   Late. The day is checked with the HR date under the row lock of the submission. One that HR returned is always accepted
   again, and is marked Late.
7. **The watch-only Master Person ends.** They are told nothing more and gain no right to submit. The stored rows and the
   names on sent submissions stay as history; the edit form names them until it is saved.
8. **HR's review, check, transfer and closed payroll are unchanged.**

## Migration

- Every login keeps exactly the (company, Pay Item) pairs it had. A configuration whose submitters had different companies
  becomes one per set of companies, with the same Pay Items and a neutral name, and is marked for HR to look at.
- The cut-off day becomes the companies' day; where they differed, the earliest, and the form says which they were.
- A sent submission gets the one configuration it was sent under; a draft the one its submitter has for the company. With
  none or several it stays empty and the submitter chooses before sending. Nothing is guessed.
- `payroll_txn_submission_setting` cut-off days and `payroll_txn_submission_config_master` keep their rows and are not read.

## Consequences

- An employee who leaves the department after a row was saved blocks the submission. The page names them, and removing the
  row is the way out.
- The previous web version keeps working while both run: its database functions stay, and a submission it creates without a
  configuration is given the only one the submitter has.
- An employment removed by reverting an import is no longer offered.
