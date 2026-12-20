# Alliance Bank BizSmart payment files (board 6b7f4edf)

Date: 9 December 2026. Status: built on branch `claude/alliance-bank-files-6b7f4edf`, migration 9030 (renumbered from 8790 on 14 December 2026), not installed. The
approved plan on item 6b7f4edf is the requirement. It grants no deployment authority and
changes no data. Stages 2 and 3 (plan revision 2) are recorded in the amendment at the end: 15 December 2026, branch
`claude/alliance-bank-stage2-6b7f4edf`, migration 9560, not installed.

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

## Amendment, 15 December 2026: stages 2 and 3 (plan revision 2)

Plan revision 2 asks for all seven Alliance files in Excel and in Text: Salary BP, Salary SBP, KWSP / EPF, SOCSO /
PERKESO with SKBBK (November 2026 layout), SOCSO EIS / SIP, LHDN / PCB and Zakat (Lembaga Zakat Selangor). It resolves the
open points above by following each written guide where its own sample disagrees.

Sources, read on 15 December 2026 and not stored in this repository: the item's attachments (the guides and text samples
listed above), and, with the owner's approval, the public files of Alliance Bank's Download Payment Template page: the
Excel templates for Payroll / Bulk Payment, Bulk Single Payment, KWSP, SOCSO (November 2026 onwards), EIS, LHDN (the LHDN
CP39 template) and Zakat, the Zakat Payment via Payroll file format and its text and Excel samples, and the SOCSO text
samples (SCEF and SCNF).

8. **Every category in Text and Excel.** `ALLIANCE_LAYOUTS` lists both outputs for every category, so the settings form has
   no waiting state and the settings shape (9030) is unchanged. A first-time form still preselects every built text
   layout, which is now every category; nothing is produced until the account's settings are saved.
9. **Eleven more formats, one owner.** `my.alliance.kwsp`, `socso`, `eis` and `zakat`, and an `_excel` variant of all seven,
   join `localization/my/ocbc-payment.ts`. Each statutory file uses the account chosen for that authority in
   `company_statutory_authority` (`epf`, `socso`, `eis`, `lhdn`, `zakat`), or else the primary account, as stage 1 does for
   LHDN. Payment Submission gains the `eis` payment category; only an Alliance account offers a file for it, so an OCBC or
   Maybank account shows it as not matching, and their own files are unchanged.
10. **Excel files are stored as bytes (9560).** `bank_payment_export` gains `content_bytes` and `content_type`, and
    `bank_payment_export_content_one` keeps exactly one of text `content` or non-empty bytes with an Excel media type. The
    owner's download insert is the only writer. A repeated request key returns the stored bytes; the route serves the
    stored type as an attachment with `nosniff` and records the hand-over as `xls` or `xlsx`; the payroll audit hashes a
    text file's characters or an Excel file's bytes.
11. **Excel copies the bank's template.** `localization/my/alliance-workbook.ts` writes each template's sheet names,
    headings, fixed labels, cell positions, merged cells, number formats and column widths, from the same validated
    records as the text file, so both outputs carry the same data and refuse the same problems. Statutory and Zakat
    workbooks are Excel 97-2003 (`.xls`), as the bank gives them; salary workbooks are `.xlsx`. Identity, account and
    reference numbers are text cells; amounts are numbers in the template's unit (sen for KWSP, SOCSO and EIS; ringgit for
    salary, LHDN and Zakat). The templates' row-inserting macros, their "Add New Record (Ctrl + Shift + A)" hint, the LHDN
    template's very hidden "2D BarCode" sheet and its "Unknown" country row are not written. LHDN's totals are written as
    the template's SUM and COUNT formulas over rows 17 to 1921, with their values; the hidden Kod Negara sheet lists
    `lib/countries`. The LHDN workbook therefore holds at most 1,905 employees and refuses more, pointing to the Text file.
12. **Where the data comes from.** KWSP: officer and contact phone from the account's contact name and phone, employer
    reference from the EPF employer no., amounts and the month's EPF wage from saved payroll, membership number or else
    the IC. SOCSO and EIS: the SOCSO employer code (EIS files under the same PERKESO code), the SSM registration no. as
    Myco / SSM, the month's SOCSO wage from `statutory-month-wage.ts`, the saved SKBBK leg, and a join or leave in the
    month as Borang 8A reads it (corrections in force for the month). Zakat: employees whose zakat state is Selangor, with
    their permanent address and mobile phone number; emails are left blank. LHDN Excel: the employer block from the
    company record and statutory settings; the email, the officer's IC and the payment details (cheque, date, bank) are
    not held and are left blank.
13. **Refusals and notices.** Each file names every problem by employee and field, as stage 1 does. SOCSO needs a 12-digit
    new IC and EIS a new or old IC, because neither layout has a passport field. Zakat for another state, or with no state
    recorded, is not a problem: the employee is listed by name in the preview as not in this file, and a month with no
    Selangor zakat is refused with that list.

Guide over sample (each sample disagrees with its own guide; the guide is followed):

- KWSP: the employee name is 34 characters (the guide's remark and the sample; its table says 80), and the trailer hash
  is the sum of the membership numbers, as the guide says (the sample's value cannot be derived). Amounts are in sen, as
  the KWSP template says.
- SOCSO: the trailer total is every contribution plus every SKBBK amount (guide field 3.3). Only the November 2026 layout
  (SCEF) is offered; SCNF is not.
- EIS: a detail record is the guide's full 245 characters (the sample has 243).
- EIS: the header is H followed by `EIS12A` in the guide's 8-character field, 9 characters in all (the sample has 7).

- SOCSO and EIS text status (owner decision, 15 December 2026, following the written guides as the plan's own rule and the
  reporter's "latest bank specification" ask): B for a join in the month, M when the leaving in the month is a death,
  and H for every other leaving, with that day's date. The status comes from `borang8AStatusFor` in
  `localization/my/borang-8a.ts`, the one rule Borang 8A uses, reading the employment's termination date and type; the
  guides' S and T are not written. The SOCSO and EIS Excel templates have no status or date column, so they carry none.

Open: the KWSP name stays at 34 characters; bank acceptance of every layout is unproven until a BizSmart test upload
passes.
