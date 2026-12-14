# Alliance Bank BizSmart payment files, stage 1 (board 6b7f4edf)

Date: 9 December 2026. Status: built on branch `claude/alliance-bank-files-6b7f4edf`, migration 9030 (renumbered from 8790 on 14 December 2026), not installed. The
approved plan on item 6b7f4edf is the requirement; this records stage 1 only. It grants no deployment authority and
changes no data.

## Context

A customer pays salary and statutory amounts through Alliance Bank BizSmart. Payment Submission produced files for OCBC and
Maybank only. The customer supplied Alliance's guides and text samples for salary (Payroll / Bulk Payment V1.8, Aug 2023;
Bulk Single Payment V1.2, Sep 2025), LHDN / PCB, KWSP, SOCSO and EIS. The Excel templates and the Zakat guide have not
arrived yet. The guides are private customer material and are not stored in this repository.

## Decisions

1. **Settings belong to the account.** `company_bank_profile.alliance_payment_settings` (9030) holds the salary file type
   (`bp` | `sbp`), the salary Payment Description (null = `SALARY <MON> <YEAR>` of the paid month) and one output
   (`text` | `excel` | null) for each category (salary, KWSP, SOCSO, EIS, LHDN, Zakat). Its shape check admits a value only
   on an `alliance_bank` account, and `core/bank-profile.ts`, the only writer, clears it when the bank changes. This mirrors
   3702 for Maybank. The ID check reuses `require_payee_id_check`, and the file contact reuses `file_contact_*`, as OCBC does.
2. **Only built layouts can be chosen.** `ALLIANCE_LAYOUTS` lists what exists: salary text and LHDN text in stage 1. The
   schema refuses any other output, and the form shows it as waiting for the bank's layout. NULL settings mean no Alliance
   file is offered, so an existing Alliance account produces nothing until an administrator saves its settings.
3. **One owner, three formats.** `my.alliance.salary_bp`, `my.alliance.salary_sbp` and `my.alliance.lhdn` join the
   existing bank-file owner (`localization/my/ocbc-payment.ts`). That owner already provides authorization, closed-payroll
   selection, the digest-checked download, tape IDs, immutable `bank_payment_export` rows and the `generated` event. The
   pure writers are in `localization/my/alliance-file.ts`. The account offers the salary format its settings name; LHDN
   uses the account chosen for LHDN in statutory settings, or else the primary account, as OCBC does.
4. **Mode is decided, never guessed.** A receiving bank in the Alliance group is LIP (intrabank). A bank on Alliance's IBG
   list is LGP, limited to RM500,000 per record, the guide's own IBG rule. "On the IBG list" means listed for IBG in both
   supplied code lists. RENTAS (LSP) and Instant Transfer (LIC) need address and account-type details that payroll does not
   hold, so they are not produced. Receiving codes reuse the verified BIC resolution of the Maybank writer, including the
   Islamic variants by account prefix.
5. **Every problem at once.** An Alliance file collects every problem of every employee, named by Employee ID, and
   refuses with all of them (the first 50 are listed and the rest counted). Nothing is truncated, rounded or invented. OCBC
   and Maybank keep stopping at the first problem.
6. **A refusal leaves a record.** `bank-payment-file.refused` (aggregate: the bank account) records the company, account,
   format, period, run and problem count. It is appended in its own transaction after the refused one rolls back. It
   stores no file and no employee detail, and a failure to record never hides the refusal. History readers that join
   `bank_payment_export` to `generated` are unaffected.
7. **Feedback accepts Excel.** The feedback forms accept `.xls` and `.xlsx`, so the customer can attach the templates.
   Downloads of those types already use attachment disposition.

## Record layouts and their assumptions

The guides do not say how a record ends or how an empty field is written, so each salary type follows its own sample:

- BP: Payment Mode through Payment Advice Indicator (`N`), 12 fields. An empty optional field is a single space, and the
  record has a trailing `|`.
- SBP: Payment Mode through Beneficiary Others, 11 fields. An empty field is empty, and there is no trailing `|`.
- All three files separate records with CRLF and have none after the last record, as the samples do.
- LHDN: a 57-character header (H; HQ and employer number; year, month; PCB total and count; CP38 total and count) and
  136-character details. The tax reference has its SG / OG prefix removed, and its final digit is the Wife Code (0–9).

These are open questions for the bank (plan questions 1–3) and are unconfirmed. A generated file is not proof of
acceptance. As with Maybank and OCBC, a test upload in BizSmart must pass before live use.

## Consequences

Stages 2 (KWSP, SOCSO, EIS text, after the bank's answers) and 3 (Excel outputs and Zakat) extend `ALLIANCE_LAYOUTS` and
add writers. Excel output needs binary content in `bank_payment_export`, which requires its own migration.

Rechecked against every attachment on 14 December 2026 (no new attachment or bank reply since the plan was approved);
stages 2 and 3 stay blocked on these facts, not on effort:

- KWSP: the guide gives the name as 80 characters, but its own remark ("if < 34") and the sample use 34 (detail line 108,
  not 154). The hash total of membership numbers is undefined: the sample's `61221203` is not their sum (81110) or any
  plain product with the amounts. The guide does not say whether amounts are ringgit or sen.
- SOCSO with SKBBK: the 273-character layout is self-consistent, but the sample trailer `37110` equals the first three
  contributions plus all four SKBBK amounts and leaves out the fourth contribution, so the trailer rule is unproven. The
  guide does not say whether "Nov-26 onwards" is the contribution month or the sending month, or which of SCEF / SCNF the
  bank wants.
- EIS: the guide's fields add up to 245 characters; the sample has 243. The sample header is `HEIS12A` (7 characters),
  not H plus an 8-character name.
- Zakat: only a 17-field pipe-delimited sample with unnamed fields; the format guide was never attached.
