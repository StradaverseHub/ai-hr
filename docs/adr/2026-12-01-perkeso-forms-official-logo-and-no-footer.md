# PERKESO forms: official logo from PERKESO's own file, no footer

Decision: the reporter approved board item b8b9972e on 1 December 2026. The implementation is on branch
`claude/perkeso-forms-b8b9972e`. Staging acceptance is a separate step.

This reverses the r408/r412 decision that the drawn Borang 8A, Borang 8B and EIS (SIP) schedule print no
PERKESO logo and say at the foot of each page that the page is ours, exactly as
`2026-11-25-kwsp-forms-official-logo-and-no-footer.md` did for the KWSP forms.

## Logo

- The logo is the 92 x 92 image PERKESO embeds on page 1 of its own blank Borang 8A
  (perkeso.gov.my, retrieved by the owner on 1 December 2026), extracted unchanged and committed as
  `assets/perkeso/perkeso-logo.png`. Source URL, file and PNG SHA-256 are in `assets/perkeso/README.md`.
  The PNG's hash equals the image in the reporter's attached Borang 8A and 8B. Nothing is traced or redrawn,
  and the vendor logo in the reporter's SIP sample (a report containing real personal data) is never used.
- `lib/agency-logo.ts` is now the one reader of agency marks, with a per-agency table: KWSP keeps its path and
  180 px minimum; PERKESO is 92 px, the size PERKESO itself prints (46.08 pt, 144 dpi). `lib/kwsp-logo.ts`
  re-exports the KWSP names unchanged. Without the file, the box stays empty and nothing else moves.
- **Position: top left, not top right.** The request says top right. PERKESO's own Borang 8A, the reporter's
  Borang 8A and 8B attachments, the SIP sample and PERKESO's SIP 2 / SIP 2A all print the logo top left. The
  forms follow PERKESO. On 8A and 8B the box is PERKESO's own (68.64, 770.16, 46.08 pt square). The official 8B
  file was not downloaded; its box and corner marks were measured from the reporter's Borang8B_final.pdf and
  are the 8A's to the hundredth of a point.
- The four corner marks are drawn on 8A and 8B, measured off the same pages. The OCR form id at the top right
  (for example 2346249101) stays off: it identifies PERKESO's own blank paper, which our page is not.

## Footer

The provenance lines at the foot of 8A, 8B and the SIP schedule are removed. What the page is, and which payroll
month it came from, moves to the PDF Subject and Keywords, and stays on the review screen beside the preview.
Fidelity is unchanged: 8A and 8B stay `agency-layout`; the SIP schedule stays `figures` (it follows a vendor
report, not a PERKESO form).

## Borang 8B lines stay blank

The system holds no record of an under-paid amount (core/back-pay.ts charges arrears in the month paid), so the
8B's employee lines and amounts stay blank and it has no Detail Listing. Filling them needs a new record of
under-payments, raised as its own request.

## Employee Registration Forms, SIP 2 and SIP 2A

- "Employee Registration Forms" (`perkeso.employee-registration`) is removed from the shelf. It was a planned
  card with no form, route, record or audit behind it; no data is touched. Its keys are retired, not deleted.
- "SIP 2 / SIP 2A" is built as two independent forms, `my.sip-2` and `my.sip-2a`, each with its own model,
  read, measured sheet, renderer, routes and Detail Listing. They share only drawing primitives and the
  read of employee facts; never a template.
- Both were measured off PERKESO's own 2017 files (Letter, landscape). Their fields, as the files print them:
  - **SIP 2 (Borang Pendaftaran Pekerja):** (1) Jenis Kad Pengenalan, (2) No. Kad Pengenalan, (3) Tarikh Lahir,
    (4) Nama Pekerja, (5) Jantina, (6) Bangsa, (7) Tarikh Mula Kerja, (8) Pekerjaan, (9) wage over RM4,000.00;
    declaration under section 16 of the Act. Covers employees whose join date (else hire date) falls in the
    chosen month, as the plan expected.
  - **SIP 2A (Borang Pemberitahuan Pekerja):** (1), (2), (3), (4), (8), (9) only — no gender, race or start
    date; declaration under section 17. The form names no narrower population, and it has no start-date column,
    which fits the plan's reading (PERKESO Pekeliling Majikan Bil. 3/2018: the notification of employees by an
    employer already registered under the 1969 Act). It covers the company's employees in employment during the
    chosen month. Its inner bar reads "BORANG SIP 2A - PENDAFTARAN PEKERJA" on PERKESO's file and is reproduced
    as printed. PERKESO's file puts its last line ("Tandatangan tidak diperlukan…") alone on a page 2; it is
    drawn at the foot of each sheet, where SIP 2 has it.
- Column (9) compares the month's SOCSO/EIS wage, taken from the payslips by `monthWagesFrom`, with the
  RM4,000.00 printed on the 2017 forms. No wage for the month leaves the box blank and names the person.
  Every other missing fact prints blank and is named; only a missing employer code or company name holds the
  form. Both forms add "Lembaran n/N" because ten people fit a sheet.

## Navigation and Detail Listing

All five previews put Back first, at the top left, to the criteria step with the selection kept. The employee
tables under the 8A and SIP previews are replaced by a Detail Listing page (`…/listing`), shared in design with
KWSP (board 6bffcfc9): paged by key in SQL, searched across the whole form, exact totals, and each page's rows
derived through the form's own read. Borang 8A's typed S / T statuses are typed there and travel back in the
same `st_` parameters.
