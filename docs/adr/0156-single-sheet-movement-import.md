# ADR-0156 — Single-sheet Movement import, per-row company and whole-import revert

> Decision record at its recorded date; implementation/status observations are historical. Verify current source and later amendments. [Branch/release policy](../REPOSITORY-AND-ENVIRONMENTS.md) governs operations.

- **Date:** 2026-10-29
- **Status:** Proposed with board item ac6645ec (approved plan). Accepted is not merged, tested, installed or released.
- **Supersedes:** the company binding and the per-type sheet envelope of [ADR-0130](0130-movement-workbook-admission.md).
  ADR-0130's other decisions (Movement owner adjudicates, private sequence rehearsal/replay, the employment Test
  record marker and its admission lock, the dedicated `MOVEMENT_IMPORT_WORKBOOK_KEY` custody contract) stand.
- **Builds on:** [ADR-0155](0155-shared-import-history-and-revert.md) (shared import history and revert).
- **Migration:** none.
- **Amended by:** [ADR-0164](0164-movement-corrections-behind-closed-payroll.md) slice C (template version 4: Action, Movement Event ID and Reason columns; Update and Delete rows and their revert).
  Board 3d0e6c77 (§4 below): template version 6, one row per event, Hired rows outside replace, and Rate as a movement field.

## 1. Context

The Movement workbook was one sheet per movement type, signed to ONE company chosen before download. HR asked
for one template for every type and company, one row per field change, a Before value checked against the
record, an import history and a safe undo of a whole import.

## 2. Decision

1. **One Movements sheet, eight columns in this order:** Company ID, Employee ID, Employee Name (optional,
   informational), Effective Date, Event Type, System Fields, Before, After. Instructions, a Reference sheet
   (event types × allowed System Fields, the exact Company ID of every company the user may import for, and
   per-company allowed values) and hidden drop-down lists accompany it. The same columns are accepted as CSV.
2. **The signature binds the tenant and the movement-type catalogue, not a company.** `_meta` version 3 carries a
   tenant MAC, the catalogue hash and the signed captions. It is context binding only and authorizes nothing.
   Internal UUIDs are still refused in every cell. A version 2 (per-type, per-company) workbook or the old CSV
   headers are refused with "download the new template"; there is no conversion.
3. **Company per row.** Company ID is resolved with the cost-allocation matcher (`matchAllocationCompany`:
   Company Code, else registration number, else legal name; unknown and ambiguous refused) over the companies
   the actor administers with Workforce view and maintain. A company outside the actor's rights is "unknown"
   (no existence disclosure). The employee is matched by `employee_code` within that company.
4. **Grouping.** Rows with the same company, employee, effective date and event type are ONE movement; System
   Fields map to the existing per-behaviour inputs (the same field set the per-type layout offered, including
   Increment Amount). One employee of one company is the unit of preview fingerprint, rehearsal and
   transaction, as before; limits are unchanged (200 rows, 50 employees, 20 movements per employee).
5. **Before** is optional. When given it must equal the as-of value immediately before that movement in the
   rehearsed sequence (reference fields by id, code or label; money to the cent; dates by day). A mismatch is a
   row error, which stops that whole employee; nothing is overwritten.
6. **History and revert (ADR-0155 kind `movement`).** The upload is an import attempt with the original bytes;
   `apply` names only the attempt, its preview hash and the chosen employees, and the server re-reads the stored
   file. Inside each employee's transaction the ledger marker before and after each movement captures the
   history rows (movement ids) it created; each is an `applied` item with the changed fields' display values
   and the raw values the movement left. Revert is all or nothing: every item must pass the Movement owner's
   own rollback guards (reversible type, not superseded, not already reversed, no closed payroll period — the
   same `reversalGuardTx` the rollback runs), and every changed field must still hold the value this import left
   (otherwise a later change blocks it). Movements are rolled back newest first through `reverseMovementTx`
   with the revert reason; they stay in Employment History marked reversed. The framework's `apply` now
   receives the validated reason.

## 3. Consequences

- One file may hold several companies; each administrator's history shows only their companies' items.
- A per-type prefilled workbook (grey current values, salary formulas, employee filters) is no longer offered;
  Before replaces the grey snapshot as the staleness check, and preview remains authoritative.
- The field check compares current values, so a later change that restores the imported value does not block a
  revert. Movements recorded before this change have no attempt and are rolled back one by one as today.
>>>

## 4. Amendment — one row per event (board 3d0e6c77, 2026-12-17)

1. **Template version 6, "Movement events (one row per event)", is the default download.** One header row in the
   order of the customer's sample: Employee ID, Employee Name (Optional), Effective Date, Event Type, Company,
   Business Unit, Department, Position, Job Grade, Employment Type, Division, Branch, Region, Line, Section, Team, Base,
   Category, Group Join Date (First Hired), Join Date, Probation Period — Value / — Unit, Extended Probation Period — Value /
   — Unit, Confirmation Date, the two Notice … Confirmation — Value / — Unit pairs, Tender Resignation Date, Resignation Date, Last Working Date, Direct Superior, Basic salary, Pay Mode, Payment
   Method, Currency, Payment Term, Rate (per day) / (per hours); then Work Location, Termination Reason, Contract End
   Date and Remarks, which some events cannot be saved without. `_meta` version 6 signs these captions exactly as
   versions 3 to 5 sign theirs; the upload also accepts any shipped language's caption and the sample's spelling
   "Employement Type" (the printed captions are the sample's, cell for cell, except "Employment Type"). Header
   cells match ignoring case and surrounding spaces, as versions 3 to 5 do, and the captions printed before the sample's
   ("Probation Period Unit", "Basic Salary"…) are still accepted. A CSV with the version 6 header, or with only the
   sample's 39 columns, reads the same way. The column list and the reader are
   `lib/movement-import-wide.ts`.
2. **One row is one record.** Its cells are keyed by the New Event form field, so the check, the commit, the
   per-employee savepoints, the fingerprints, Import History and the Error Log are unchanged. The company comes from
   the Employee ID (as version 5); Company is the destination of an Entity Transfer. Resignation Date is a
   Resignation's resignation date and a Termination's resignation date; Last Working Date is the event's end date
   (the last working day, or the end of a Probation Extension, Secondment or Acting Position).
3. **Blank is no change; a repeated value is no change.** A filled cell the event type cannot change is dropped
   when it repeats the value in force on the row's date, read inside the employee's rehearsed sequence (so earlier
   rows of the file count), and refused as `not_applicable:<field>` when it differs. Group Join Date and Join Date
   on any row but Hired may only repeat the hire dates (or a Group Join Date Correction's / Join Date Change's own
   date). Cells the event type can change keep today's rule: the writer ignores a value equal to the current one.
4. **A Hired row corrects the first hire without "Remove all".** Event Type Hired, New Hired or First Hired goes
   through the same `correctHireFromImportTx` the replace path uses, with nothing removed, before the employee's
   other rows (so they are checked against the corrected hire). Correct hire details' own rule applies: later
   events keep what they set themselves and only inherited values follow; a Join Date after a later joining
   decision is refused. At most one Hired row per employee. On version 6 the Group Join Date (First Hired) column
   is the corrected Group Join Date (blank keeps it) and the Effective Date must be the resulting Join Date or Group
   Join Date (`movement_hire_date_mismatch`); earlier versions keep "Effective Date is the hire date". Currency, Pay
   Mode, Payment Term and Rate on a Hired row are refused (`movement_hire_field_not_accepted`) unless they repeat the
   value in force. Closed payroll the correction reaches needs the closed-payroll box (sealed as
   `hireClosedPayrollPeriods`); the import item records the correction and a revert keeps it, as for replace.
5. **Rate (per day / per hour) is a movement field** (`rateAmount`, registry id
   `payroll.basic_salary_and_salary_history.rateamount`) on every comparison type, in the import and on the New
   Event form. A given rate is written on the movement's salary record (omitted keeps the current rate, as before);
   the salary owner's rule that daily or hourly pay needs a rate greater than zero applies
   (`movement_rate_required`). The rate has no Field Control of its own: it follows Pay Mode's (the stored
   vocabulary is unchanged, no migration). The Payroll effect shows the rate.
6. Version 5 is no longer offered for download; version 5 files are still read. Version 4 ("Correct existing
   events") is unchanged. Not in version 6: Internship End Date, Termination Notice Days, Blacklisted and Increment
   Amount (use Basic Salary); a Blacklist row is recorded through Remarks.
