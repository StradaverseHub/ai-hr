import { NRIC_AMBIGUOUS_MESSAGE } from '../lib/nric-policy-message';
/**
 * LEAVE BALANCE IMPORT ("Leave Data Import & Migration Tool") — bulk-load leave ledger transactions
 * (opening balances, carry-forward amounts, ad-hoc credits and correcting adjustments) from a
 * paste-CSV, mirroring the
 * dry-run/commit shape of core/import.ts (employee), core/attendance.ts importAttendancePunches, and
 * core/pay-components.ts importBatchComponents.
 *
 * Writes directly into leave_ledger as admin-driven adjustments — exactly the semantics grantAdHocLeave
 * (core/leave.ts) already uses for historical/backdated leave rows: no requestLeave / decideLeave, no
 * eligibility check, no supporting-document requirement. This is a trusted-HR-admin migration path.
 * sourceRequestId is left null for import rows (like grantAdHocLeave), so imported rows are ledger-only.
 *
 * Balance is always computed live from leave_ledger (leaveBalance() = signed sum(days)), so an imported
 * row shows up in the employee's balance immediately — no separate posting step.
 *
 * SCOPE BOUNDARY: this NEVER touches leave_policy or entitlement config. An 'accrual'-type row from the
 * file is a plain ledger accrual against an existing leave type, not an edit to the policy engine.
 *
 * ⚠️ …BUT AN IMPORTED 'accrual' ROW IS STILL READ BY THE ENTITLEMENT ENGINE, AND THAT IS ITEM b2713800.
 * `yearOpenMarkerCond` (core/leave.ts) treats ANY accrual row inside a leave year as that year's own
 * "already opened" marker, with no filter on `reason` — so an imported accrual dated in a year that has NOT
 * yet been generated makes the next Generate Entitlement skip that (employment, leave type) entirely and
 * grant nothing. One import line, and the employee's whole year of entitlement is gone, silently; balances
 * are encashed at resignation, so it is a wrong payment. The importer cannot fix the kernel's marker (two
 * engines depend on it — see that predicate's header), so it SAYS SO at preview time: see the year-open
 * marker if/else in `analyze()`. The message names `adjustment`, which moves the balance identically and is
 * not a marker.
 *
 * TOIL DECISION (v1): in_lieu_accrual (TOIL) is rejected with a clear message. A bare in_lieu_accrual
 * ledger row would have no companion toil_accrual row (db/migrations/0076_toil.sql) and would be
 * invisible to the TOIL expiry sweep — a silent data-integrity gap. TOIL import is a named follow-up.
 *
 * YEAR-BOUNDARY DECISION (v1, option a): openLeaveYear / the carry-forward forfeit sweep both scan
 * leave_ledger by effectiveOn range, so a row backdated into a year that has ALREADY been rolled over
 * for that employee can retroactively change what a prior openLeaveYear computed. We do NOT block such
 * rows (final-pay reconciliation legitimately needs backdated history), but flag them as a non-blocking
 * 'rolled-over year' warning so HR is told to re-run openLeaveYear for the affected year if needed.
 *
 * b2713800 corrected that warning's KEY. It read "an accrual row dated at 1 January" — exact only until
 * r193 moved the grant to max(1 January, entitlement-table start, join date). It now asks the kernel's own
 * question (any accrual row inside the leave year), which is also what makes its new `else` branch honest.
 */
// `and` and `sql` left with the 1-January marker query b2713800 removed (the marker set is now derived in
// memory from the one ledger read). `inArray` / `isNull` were already unused before it.
import { publicErrorMessage } from '@/lib/public-error';
import { eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { withTenant, type Tx, type SessionContext } from '../db/client';
import { appendEvent, actorOf } from '../db/events';
import { employment, person, employeeStatutoryMy, leaveType, leaveLedger } from '../db/schema';
import { isGroupAdmin, hasGrantFor, withEffectiveGrants } from '../lib/authz-model';
import { listLeaveTypes } from './read';
import { lockAccessConfigurationWriteTx } from './access-configuration-lock';
import { LeaveDependencyUnavailable, lockLeaveDependenciesTx } from './leave-dependency-lock';
import { isReplacementLeaveType } from './ess-view';
import { leaveCreditRegisterLive } from './leave-credit-live';
import { SetPathDeclined } from './import-set-group';
import { chooseEmployeeCodePeriod, employeeCodePeriodColumns, periodFactsOf, type EmployeeCodePeriodFacts } from './employee-code-subject';
import {
  LEAVE_IMPORT_COLUMNS,
  LEAVE_IMPORT_ENTRY_TYPES,
  LEAVE_IMPORT_OTHER_COMPANY,
  type LeaveImportEntryType,
  type LeaveImportRecord,
  type LeaveRowResult,
  type LeaveImportPreview,
  type LeaveImportResult,
  type LeaveImportSource,
} from '../lib/leave-import-schema';

export {
  LEAVE_IMPORT_COLUMNS,
  LEAVE_IMPORT_ENTRY_TYPES,
  LEAVE_IMPORT_OTHER_COMPANY,
  type LeaveImportEntryType,
  type LeaveImportRecord,
  type LeaveRowResult,
  type LeaveImportPreview,
  type LeaveImportResult,
  type LeaveImportSource,
};

// YYYY-MM-DD with real month/day ranges (mirrors DATE_RE in core/import.ts L33).
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const onlyDigits = (s: string) => s.replace(/\D+/g, '');
const norm = (s: string | undefined) => (s ?? '').trim();
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** A resolved employment matched from a file's employee_id, carrying the fields analyze() needs. */
type MatchedEmp = { id: string; companyId: string; terminated: boolean; facts: EmployeeCodePeriodFacts };

/** A row that passed validation and is ready to write, paired with its preview result. */
type ResolvedRow = {
  result: LeaveRowResult;
  employmentId: string;
  leaveTypeId: string;
  entryType: LeaveImportEntryType;
  days: number;
  effectiveOn: string;
  dedupeKey: string; // employment|leaveType|entryType|effectiveOn|days — the ticket's duplicate key
};

/**
 * Pure validation phase (dry run). Reads the tenant's employments + leave types once, then validates
 * each record in memory:
 *  - authority (per-row, so the preview reflects true commit-ability under RLS — no fake "Success")
 *  - employee_id → employment (active OR terminated; terminated is a warning, not "not found")
 *  - leave_type → non-archived leaveType.code (case-insensitive)
 *  - transaction_type → entryType enum (in_lieu_accrual rejected)
 *  - sign-vs-entryType invariant
 *  - date format, mandatory fields, finite non-zero days
 *  - in-file duplicate (error) + already-in-ledger duplicate (warning + skip-on-commit)
 *  - the year-open marker, BOTH WAYS: rolled-over-year warning where a marker exists, and the
 *    cancelled-entitlement warning on an 'accrual' row where one does NOT (b2713800). Both non-blocking.
 */
async function analyze(
  ctx: SessionContext,
  records: LeaveImportRecord[],
  existingTx?: Tx,
  /** A company-scoped import (core/chat-import): a row matched to an employment of any other company is refused. */
  companyId?: string,
): Promise<{ preview: LeaveImportPreview; resolved: ResolvedRow[] }> {
  // ONE RECORD RE-CHECKED INSIDE ITS OWN WRITE TRANSACTION (applyLeaveImportRowTx, under the Access and employee
  // locks) reads only what that record's reference can match (readLeaveImportSource). The preview and the
  // whole-file plan still read everything.
  const singleRef = existingTx && records.length === 1 ? norm(records[0].employee_id) : '';
  const source = await readLeaveImportSource(ctx, existingTx, narrowableLeaveImportRef(singleRef) ? [singleRef] : null);
  return decideLeaveImport(ctx, records, source, companyId);
}

/** A reference a locked re-check may narrow its read to: non-empty plain ASCII (see readLeaveImportSource). */
const narrowableLeaveImportRef = (ref: string) => ref !== '' && /^[\x20-\x7e]+$/.test(ref);
/** One ledger row's duplicate key and year-open key, exactly as the validation compares them. */
type LedgerKeyRow = { employmentId: string; leaveTypeId: string; entryType: string; effectiveOn: string; days: string | number };
const ledgerDedupeKey = (l: LedgerKeyRow) => `${l.employmentId}|${l.leaveTypeId}|${l.entryType}|${l.effectiveOn}|${round2(Number(l.days)).toFixed(2)}`;
const ledgerOpenedYear = (l: LedgerKeyRow) => (l.entryType === 'accrual' ? `${l.employmentId}|${l.leaveTypeId}|${l.effectiveOn.slice(0, 4)}` : null);
/** What one validation reads: the leave types, the employments the references can match, and those employments'
 * ledger keys. */
type LeaveImportReads = {
  types: Awaited<ReturnType<typeof listLeaveTypes>>;
  emps: { id: string; personId: string; companyId: string; code: string | null; email: string | null; ic: string | null; terminatedOn: string | null; periodEnd: string | null; periodOrder: string }[];
  existingKeys: Set<string>;
  openedYears: Set<string>;
};

/**
 * The reads of one validation. `refs` null: every employment the caller may see and the whole ledger (the preview
 * and the whole-file plan). `refs` given (a locked re-check of one row, or of one set-based group of rows, each a
 * narrowable reference): only what those references can match — every employment whose code or email equals one of
 * them ignoring case, or whose IC digits equal one's digits, plus any employment whose code or email is not plain
 * ASCII (so no case-folding difference between the database and the matcher can drop one), and only those
 * employments' ledger rows. The matcher looks a reference up by that reference's own keys only, and the duplicate
 * and year-open keys are per employment, so on this set (or on a group's union of sets) every row decides exactly as
 * on the whole tenant; the locked read no longer grows with the tenant.
 */
async function readLeaveImportSource(ctx: SessionContext, existingTx: Tx | undefined, refs: readonly string[] | null): Promise<LeaveImportReads> {
  // Leave types (non-archived) matched by code, case-insensitive. listLeaveTypes lives in core/read.
  const types = await listLeaveTypes(ctx, {}, existingTx);
  const narrow = refs !== null && refs.length > 0;
  // Every employment the caller may see (RLS-scoped), matched on employeeCode / primaryEmail / IC.
  // NOT active-only: leave history migration routinely includes people who have since left (their final
  // unconsumed balance matters for final-pay reconciliation). Match ALL employments; terminated ones are
  // flagged, never conflated with "not found".
  const readSource = async (tx: Tx) => {
    const lowers = narrow ? [...new Set(refs.map((ref) => ref.toLowerCase()))] : [];
    const digits = narrow ? [...new Set(refs.map(onlyDigits).filter((d) => d !== ''))] : [];
    const list = (values: string[]) => sql.join(values.map((value) => sql`${value}`), sql`, `);
    const rows = await tx
      .select({
        id: employment.id,
        personId: employment.personId,
        companyId: employment.companyId,
        code: employment.employeeCode,
        email: person.primaryEmail,
        ic: employeeStatutoryMy.icNumber,
        terminatedOn: employment.terminatedOn,
        ...employeeCodePeriodColumns(),
      })
      .from(employment)
      .innerJoin(person, eq(person.id, employment.personId))
      .leftJoin(employeeStatutoryMy, eq(employeeStatutoryMy.personId, employment.personId))
      .where(narrow ? or(
        sql`lower(${employment.employeeCode}) in (${list(lowers)})`,
        sql`lower(${person.primaryEmail}) in (${list(lowers)})`,
        sql`${employment.employeeCode} !~ '^[ -~]*$'`,
        sql`${person.primaryEmail} !~ '^[ -~]*$'`,
        digits.length ? sql`regexp_replace(${employeeStatutoryMy.icNumber}, '[^0-9]+', '', 'g') in (${list(digits)})` : undefined,
      ) : undefined);
    // Existing ledger rows keyed on (employment|leaveType|entryType|effectiveOn|days) so a re-upload of an
    // already-loaded batch is a no-op (warning + skip on commit), per the ticket's dedupe requirement.
    const candidateIds = [...new Set(rows.map((r) => r.id))];
    const ledger = narrow && candidateIds.length === 0 ? [] : await tx
      .select({
        employmentId: leaveLedger.employmentId,
        leaveTypeId: leaveLedger.leaveTypeId,
        entryType: leaveLedger.entryType,
        effectiveOn: leaveLedger.effectiveOn,
        days: leaveLedger.days,
      })
      .from(leaveLedger)
      .where(narrow ? inArray(leaveLedger.employmentId, candidateIds) : undefined);
    const existingKeys = new Set(ledger.map(ledgerDedupeKey));
    // ⚠️ THE YEAR-OPEN MARKER, KEYED THE WAY THE KERNEL KEYS IT. `yearOpenMarkerCond` (core/leave.ts,
    // read its header) is `entryType = 'accrual' AND effective_on BETWEEN <year>-01-01 AND <year>-12-31`:
    // ANY accrual row inside the leave year, deliberately WITHOUT a filter on `reason`. Two kernel engines
    // consume it — `openLeaveYear` (do not grant twice) and `expireCarriedLeave` (only sweep a year that
    // was opened) — so (employment, leave type, calendar year of effective_on) is the key here too.
    //
    // OLD CLAIM, NOW RETIRED: "an 'accrual' row dated at Jan-1 is openLeaveYear's own open-marker", which
    // is what this set used to select on (`extract(month…) = 1 and extract(day…) = 1`). That was true only
    // until r193 moved the grant to max(1 January, entitlement-table start, join date) — a March joiner's
    // hire grant IS the marker for their first year and is not dated 1 January. A Jan-1-only key made the
    // rolled-over warning below MISS those years, and would have made the new accrual warning beside it
    // fire on rows that cancel nothing.
    //
    // Derived from the ledger read above rather than from a second query: that read is already unfiltered,
    // so the marker set costs nothing extra and cannot drift from the rows the dedupe key is built from.
    const openedYears = new Set(ledger.map(ledgerOpenedYear).filter((key): key is string => key !== null));
    return { emps: rows, existingKeys, openedYears };
  };
  return { types, ...(await (existingTx ? readSource(existingTx) : withTenant(ctx, readSource))) };
}

/** A ledger row written after the source was read (an earlier row of the same set-based group), so a later row's
 * re-check sees it exactly as the per-row re-check would have read it. */
function rememberLedgerRow(source: LeaveImportReads, l: LedgerKeyRow) {
  source.existingKeys.add(ledgerDedupeKey(l));
  const opened = ledgerOpenedYear(l);
  if (opened) source.openedYears.add(opened);
}

/** The validation of `records` on what readLeaveImportSource read (pure: no statement). */
function decideLeaveImport(
  ctx: SessionContext,
  records: LeaveImportRecord[],
  source: LeaveImportReads,
  companyId: string | undefined,
): { preview: LeaveImportPreview; resolved: ResolvedRow[] } {
  const effective = withEffectiveGrants(ctx);
  const groupAdmin = isGroupAdmin(effective);
  const { types, emps, existingKeys, openedYears } = source;
  const typeByCode = new Map(types.map((t) => [t.code.toLowerCase(), t.id]));
  // 3fb1a611 (r299) — the Replacement Leave type(s): an imported row on one is a balance with no credit behind
  // it (no date worked, no expiry, no place in the expiring-first order), the same ghost Leave Adjustments now
  // refuses. Replacement Leave balances change on Leave Config › Leave Credit.
  const replacementTypeIds = new Set(types.filter((t) => isReplacementLeaveType(t)).map((t) => t.id));
  // …ONLY WHILE THE TENANT'S LEAVE CREDIT REGISTER IS LIVE (fix pass, D3) — the same condition, for the same
  // reason, as Leave Adjustments (core/leave-adjustment.ts): without the paid `toil` module there is no Leave
  // Credit screen to go to, and the import is main@60a40452's. Asked lazily, once, and only when a row actually
  // names a Replacement Leave type, so a file of other types never reaches an entitlement question.
  let registerLive: boolean | undefined;
  const leaveCreditLive = () => (registerLive ??= leaveCreditRegisterLive(ctx));

  // Keep every candidate. Duplicated NRICs and multiple employments must never let
  // iteration order decide whose leave balance changes. An explicit Employee ID wins.
  const byCode = new Map<string, MatchedEmp[]>(), byEmail = new Map<string, MatchedEmp[]>(), byIc = new Map<string, MatchedEmp[]>();
  const add=(index:Map<string,MatchedEmp[]>,key:string|undefined,employee:MatchedEmp)=>{
    if(!key)return;const matches=index.get(key)??[];if(!matches.some(item=>item.id===employee.id))matches.push(employee);index.set(key,matches);
  };
  for (const e of emps) {
    const m: MatchedEmp = { id: e.id, companyId: e.companyId, terminated: e.terminatedOn != null, facts: periodFactsOf(e) };
    add(byCode,e.code?.toLowerCase(),m);add(byEmail,e.email?.toLowerCase(),m);add(byIc,e.ic?onlyDigits(e.ic):undefined,m);
  }
  // a1412a3d — an Employee ID kept on Rehired names several periods of ONE person: they resolve to the period
  // current on the row's effective date (core/employee-code-subject.ts); two people stay ambiguous. Email and IC
  // keep the old rule (several matches are ambiguous): one person's employments found that way may run side by side.
  const matchRef = (ref: string, asOf: string | null): MatchedEmp | 'ambiguous' | undefined => {
    const byEmployeeId=byCode.get(ref.toLowerCase());
    if(byEmployeeId)return chooseEmployeeCodePeriod(byEmployeeId, asOf, (m) => m.facts);
    const matches=byEmail.get(ref.toLowerCase())??(onlyDigits(ref)?byIc.get(onlyDigits(ref)):undefined);
    return matches && matches.length>1?'ambiguous':matches?.[0];
  };

  // `openedYears` — which (employment, leave type, leave year) pairs already carry a year-open marker — is
  // built from the single ledger read above. It used to be a SECOND query with a 1-January filter; see the
  // retired claim recorded there.

  const presentColumns = new Set(records.length ? Object.keys(records[0]) : []);
  const missingColumns = LEAVE_IMPORT_COLUMNS.required.filter((c) => !presentColumns.has(c));

  const seenInFile = new Set<string>(); // in-file dedupe key
  const resolved: ResolvedRow[] = [];

  records.forEach((rec, idx) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const employeeRef = norm(rec.employee_id);
    const leaveTypeRaw = norm(rec.leave_type);
    const txnRaw = norm(rec.transaction_type).toLowerCase().replace(/[\s-]+/g, '_');
    const daysRaw = norm(rec.days).replace(/[,_]/g, '');
    const dateRaw = norm(rec.effective_date);

    // ── Mandatory fields ──
    if (!employeeRef) errors.push('Missing employee_id');
    if (!leaveTypeRaw) errors.push('Missing leave_type');
    if (!txnRaw) errors.push('Missing transaction_type');
    if (!daysRaw) errors.push('Missing days');
    if (!dateRaw) errors.push('Missing effective_date');

    // ── Employee resolution (active + terminated) ──
    const match = employeeRef ? matchRef(employeeRef, DATE_RE.test(dateRaw) ? dateRaw : null) : undefined;
    if(match==='ambiguous')errors.push(NRIC_AMBIGUOUS_MESSAGE);
    const emp=match==='ambiguous'?undefined:match;
    if (employeeRef && !emp && match!=='ambiguous') errors.push(`Employee not found: ${employeeRef}`);
    if (emp?.terminated) warnings.push('Terminated employee');
    // A company-scoped import writes rows for its own company only. Matching still runs across every employment the
    // caller may see, so a row of another company is named as such rather than "not found" (and never retargeted).
    if (emp && companyId !== undefined && emp.companyId !== companyId) errors.push(LEAVE_IMPORT_OTHER_COMPANY);

    // ── Authority: check the acting admin can write for the employee's company. Doing this in analyze()
    //    (not deferred to commit) means the preview never shows a false "Success" for a row that RLS would
    //    reject at commit. ──
    if (emp && !(groupAdmin || hasGrantFor(effective, 'hr_admin', emp.companyId))) {
      errors.push("Not authorized for this employee's company");
    }

    // ── Leave type resolution (non-archived, case-insensitive) ──
    const leaveTypeId = leaveTypeRaw ? typeByCode.get(leaveTypeRaw.toLowerCase()) : undefined;
    if (leaveTypeRaw && !leaveTypeId) errors.push(`Leave type not found: ${leaveTypeRaw}`);
    if (leaveTypeId && replacementTypeIds.has(leaveTypeId) && leaveCreditLive()) {
      errors.push('Replacement Leave balances are changed on Leave Config › Replacement Credit, not by import');
    }

    // ── Transaction type → entryType enum (in_lieu_accrual explicitly rejected) ──
    let entryType: LeaveImportEntryType | undefined;
    if (txnRaw) {
      if ((LEAVE_IMPORT_ENTRY_TYPES as readonly string[]).includes(txnRaw)) {
        entryType = txnRaw as LeaveImportEntryType;
      } else if (txnRaw === 'in_lieu_accrual') {
        errors.push('TOIL import not supported — use the TOIL grant tool');
      } else {
        errors.push(`Invalid transaction_type: ${rec.transaction_type}`);
      }
    }

    // ── Days: finite, non-zero, 2dp, sane magnitude, sign-vs-entryType invariant ──
    const daysNum = daysRaw === '' ? NaN : Number(daysRaw);
    let days = NaN;
    if (daysRaw) {
      if (!Number.isFinite(daysNum) || daysNum === 0) {
        errors.push(`Invalid days: ${rec.days}`);
      } else {
        days = round2(daysNum);
        if (Math.abs(days) > 366) warnings.push('Days magnitude over 366');
        // Sign invariant (mirrors every core/leave.ts debit writer using negative days, and grantAdHocLeave's
        // positive-days boundary check). adjustment is the catch-all correction type (opening balance /
        // carry-forward) so it may be either sign.
        if (entryType === 'debit' && days > 0) errors.push('A debit row must have days ≤ 0');
        if ((entryType === 'accrual') && days < 0) errors.push('An accrual row must have days ≥ 0');
      }
    }

    // ── Date format ──
    if (dateRaw && !DATE_RE.test(dateRaw)) errors.push(`effective_date must be YYYY-MM-DD (got "${dateRaw}")`);

    // ── Duplicate detection (only meaningful once the row is otherwise resolvable) ──
    let dedupeKey = '';
    if (emp && leaveTypeId && entryType && Number.isFinite(days) && dateRaw && DATE_RE.test(dateRaw)) {
      dedupeKey = `${emp.id}|${leaveTypeId}|${entryType}|${dateRaw}|${days.toFixed(2)}`;
      if (seenInFile.has(dedupeKey)) {
        errors.push('Duplicate row in this file');
      } else {
        seenInFile.add(dedupeKey);
        if (existingKeys.has(dedupeKey)) warnings.push('Already imported — will be skipped');
      }
      /**
       * ── THE YEAR-OPEN MARKER, BOTH WAYS ROUND (item b2713800) ──────────────────────────────────────
       *
       * One question — "does a year-open marker already exist for this employment, this leave type and
       * this leave year?" — with a different consequence per answer, so the two warnings are one if/else
       * and can never both fire.
       *
       * YES ⇒ the row lands in a year that has ALREADY been granted. Backdated history can retroactively
       * change what that year's openLeaveYear computed, so HR is told to re-run it. Non-blocking: final-pay
       * reconciliation legitimately needs backdated rows (see this file's YEAR-BOUNDARY DECISION).
       *
       * NO, AND THE ROW IS ITSELF AN ACCRUAL ⇒ THE DAMAGING CASE, AND IT IS THE ONE WITH NO PRE-EXISTING
       * ACCRUAL AT ALL. The imported row is what lands FIRST, and by landing it BECOMES the marker: the next
       * Generate Entitlement for that year reads `yearOpenMarkerCond` (core/leave.ts), finds this row, logs
       * `already_open`, and posts NOTHING. The employee's whole year of entitlement is cancelled by an import
       * line, with no error anywhere — and leave balances are encashed at resignation, so the missing days are
       * missing money. A warning conditioned on FINDING an existing accrual is green on exactly these rows,
       * which is why the condition is the absence, not the presence.
       *
       * `adjustment` is the answer the message names because it moves the balance by the same signed days and
       * is NOT a marker — the same reason Leave History Data Import writes `adjustment` and never `accrual`.
       *
       * Only when the row would actually be written: a row with errors is never imported, so telling HR what
       * it will do to the year would be false. The non-damaging accrual (a marker already exists) takes the
       * rolled-over branch instead.
       */
      if (openedYears.has(`${emp.id}|${leaveTypeId}|${dateRaw.slice(0, 4)}`)) {
        warnings.push('Effective date falls in an already-rolled-over leave year');
      } else if (entryType === 'accrual' && errors.length === 0) {
        warnings.push(
          `Entitlement for ${dateRaw.slice(0, 4)} will NOT be generated for this leave type — ` +
            'Generate Entitlement reads an imported accrual row as the leave year already being opened and ' +
            'grants nothing. Use transaction_type "adjustment" for an opening balance or a carry-forward.',
        );
      }
    }

    const ok = errors.length === 0;
    resolved.push({
      result: { rowNum: idx + 1, employeeRef, leaveType: leaveTypeRaw, ok, errors, warnings },
      employmentId: emp?.id ?? '',
      leaveTypeId: leaveTypeId ?? '',
      entryType: (entryType ?? 'adjustment') as LeaveImportEntryType,
      days: Number.isFinite(days) ? days : 0,
      effectiveOn: dateRaw,
      dedupeKey,
    });
  });

  const preview: LeaveImportPreview = {
    total: records.length,
    validCount: resolved.filter((r) => r.result.ok).length,
    rows: resolved.map((r) => r.result),
    missingColumns,
  };
  return { preview, resolved };
}

/** Dry-run wrapper — validates against the tenant catalog + existing ledger, writes nothing. */
export async function validateLeaveImport(
  ctx: SessionContext,
  p: { records: LeaveImportRecord[]; companyId?: string },
): Promise<LeaveImportPreview> {
  const { preview } = await analyze(ctx, p.records, undefined, p.companyId);
  return preview;
}

/**
 * Commit the valid, non-duplicate, authorized rows. Re-runs analyze() server-side (never trusts the
 * client preview), writes one leave_ledger row per accepted record inside withTenant, continues past a
 * per-row failure so one bad row can't strand the rest (mirrors commitEmployeeImport's not-atomic-by-
 * design loop). RLS WITH CHECK denials (can_see_employment / company-scope rejection, migration
 * 0109_hierarchy_visibility_rls.sql) are caught per-row and surfaced as a clear failure message rather
 * than aborting the whole batch. ONE summary event is appended (per-row skip convention matching
 * grantAdHocLeave / openLeaveYear — the ledger rows are the per-item audit).
 */
export async function commitLeaveImport(
  ctx: SessionContext,
  p: { records: LeaveImportRecord[]; source?: LeaveImportSource; companyId?: string },
): Promise<LeaveImportResult> {
  p = { ...p, records: p.records.map(record => ({ ...record })) };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  const plan = await planLeaveImport(ctx, p);
  let skipped = plan.skipped;
  const failed: LeaveImportResult['failed'] = [];
  let imported = 0;
  const batchId = randomUUID();

  // Each row runs in its OWN transaction (like commitEmployeeImport's per-row services): a per-row RLS
  // WITH CHECK denial or FK error aborts only that row's transaction, so the JS catch below can record it
  // and continue. A single shared transaction would go into an aborted state on the first per-row error,
  // failing every subsequent insert AND the summary event too — the not-atomic-by-design requirement.
  // The background job (core/leave-import-worker.ts) runs the same row writer, one row per step.
  for (const r of plan.writable) {
    try {
      const written = await withTenant(ctx, (tx) => applyLeaveImportRowTx(tx, ctx, r, p.records[r.result.rowNum - 1], p.companyId));
      // Counters describe committed effects, including a duplicate discovered under ownership.
      if (written) imported += 1;
      else skipped += 1;
    } catch (e) {
      // RLS WITH CHECK (can_see_employment / company scope) or any per-row DB error: record + continue.
      failed.push({ rowNum: r.result.rowNum, employeeRef: r.result.employeeRef, message: publicErrorMessage(e) });
    }
  }

  // Substrate: ONE summary DomainEvent in its own transaction.
  await withTenant(ctx, (tx) => appendLeaveImportCompletedTx(tx, ctx, batchId, { imported, failed: failed.length, skipped, totalRows: plan.totalRows, source: p.source ?? null }));
  return { imported, failed, skipped, totalRows: plan.totalRows, ...(plan.otherCompany === undefined ? {} : { otherCompany: plan.otherCompany }) };
}

/** A resolved row is safe to keep as a background job step: ids, dates, days and validation output only. */
export type LeaveImportPlanRow = ResolvedRow;

/**
 * Validates the whole file once, outside any write transaction. Each row is re-checked under its own
 * locks by applyLeaveImportRowTx, so this plan only nominates work.
 */
export async function planLeaveImport(
  ctx: SessionContext,
  p: { records: LeaveImportRecord[]; companyId?: string },
): Promise<{ totalRows: number; writable: LeaveImportPlanRow[]; skipped: number; otherCompany: number | undefined }> {
  const { resolved } = await analyze(ctx, p.records, undefined, p.companyId);
  // Skip = a valid row that already exists in the ledger (already-imported warning) — never written.
  const alreadyImported = (r: ResolvedRow) => r.result.warnings.some((w) => w.startsWith('Already imported'));
  return {
    totalRows: resolved.length,
    writable: resolved.filter((r) => r.result.ok && !alreadyImported(r)),
    skipped: resolved.filter((r) => r.result.ok && alreadyImported(r)).length,
    otherCompany: p.companyId === undefined ? undefined : resolved.filter((r) => r.result.errors.includes(LEAVE_IMPORT_OTHER_COMPANY)).length,
  };
}

/**
 * Writes one planned row in the caller's transaction. Returns false when the row turned out to exist
 * already (skip on commit). Throws LeaveDependencyUnavailable when the row no longer matches its plan
 * ('changed') or another writer holds the employee right now ('busy').
 */
export async function applyLeaveImportRowTx(
  tx: Tx,
  ctx: SessionContext,
  r: LeaveImportPlanRow,
  raw: LeaveImportRecord | undefined,
  companyId?: string,
): Promise<boolean> {
  await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  await lockLeaveDependenciesTx(tx, ctx.tenantId, [r.employmentId]);
  // The earlier preview nominates a row; all authorizing source reads and duplicate checks
  // join this actual row transaction after ownership. Do not lock a whole file or retarget.
  if (!raw) throw new LeaveDependencyUnavailable();
  const { resolved: freshRows } = await analyze(ctx, [raw], tx, companyId);
  if (!recheckLeaveImportRow(r, freshRows[0])) return false;
  await tx.insert(leaveLedger).values(leaveImportLedgerValues(ctx, r));
  return true;
}

/** The locked re-check's verdict on one planned row: true = write it, false = it already exists (skip on commit).
 * Throws LeaveDependencyUnavailable ('changed') when the row no longer matches its plan. */
function recheckLeaveImportRow(r: LeaveImportPlanRow, fresh: ResolvedRow | undefined): boolean {
  if (!fresh?.result.ok || fresh.employmentId !== r.employmentId || fresh.leaveTypeId !== r.leaveTypeId
    || fresh.entryType !== r.entryType || fresh.days !== r.days || fresh.effectiveOn !== r.effectiveOn
    || fresh.dedupeKey !== r.dedupeKey) throw new LeaveDependencyUnavailable();
  return !fresh.result.warnings.some((w) => w.startsWith('Already imported'));
}
const leaveImportLedgerValues = (ctx: SessionContext, r: LeaveImportPlanRow) => ({
  tenantId: ctx.tenantId,
  employmentId: r.employmentId,
  leaveTypeId: r.leaveTypeId,
  entryType: r.entryType,
  days: r.days.toFixed(2),
  effectiveOn: r.effectiveOn,
  reason: 'Imported (leave migration)',
});

/** A planned row the set path may write (ADR 0181 J2): its record is present and its reference narrowable. */
export function isLeaveImportSetShape(raw: LeaveImportRecord | undefined): boolean {
  return raw !== undefined && narrowableLeaveImportRef(norm(raw.employee_id));
}

/**
 * ADR 0181 J2, imports: several planned rows (consecutive steps of the background import) in the caller's
 * savepoint, deciding each exactly as applyLeaveImportRowTx would, one after the other, in file order:
 *  - the same locks, taken once: the tenant's Access lock, then the leave configuration and every row's employee
 *    in ONE statement (the same keys, all non-waiting);
 *  - the same reads, once for the group: the leave types, and the employments every row's reference can match with
 *    their ledger keys (readLeaveImportSource on the union of the references, which decides each row as its own
 *    narrowed read does);
 *  - the same validation and plan comparison per row (decideLeaveImport, recheckLeaveImportRow), each row seeing the
 *    rows the group wrote before it (rememberLedgerRow), as the per-row re-check sees committed earlier rows;
 *  - the rows written in ONE multi-row insert in file order.
 * Returns, per row, whether it was written (false: already imported, skipped). It never decides a refusal: a row
 * that no longer matches its plan, a busy employee or any database refusal throws SetPathDeclined or the error,
 * and the caller rolls the savepoint back so every row takes applyLeaveImportRowTx, which records its own outcome.
 */
export async function applyLeaveImportGroupTx(
  tx: Tx,
  ctx: SessionContext,
  rows: readonly { plan: LeaveImportPlanRow; raw: LeaveImportRecord | undefined }[],
  companyId?: string,
): Promise<boolean[]> {
  if (!rows.length || rows.some((row) => !isLeaveImportSetShape(row.raw))) throw new SetPathDeclined('shape');
  await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  try {
    await lockLeaveDependenciesTx(tx, ctx.tenantId, rows.map((row) => row.plan.employmentId));
  } catch (error) {
    if (error instanceof LeaveDependencyUnavailable) throw new SetPathDeclined(error.reason === 'busy' ? 'busy' : 'changed');
    throw error;
  }
  const source = await readLeaveImportSource(ctx, tx, rows.map((row) => norm(row.raw!.employee_id)));
  const written: boolean[] = [];
  const values: ReturnType<typeof leaveImportLedgerValues>[] = [];
  for (const row of rows) {
    const fresh = decideLeaveImport(ctx, [row.raw!], source, companyId).resolved[0];
    let write: boolean;
    try { write = recheckLeaveImportRow(row.plan, fresh); } catch { throw new SetPathDeclined('changed'); }
    written.push(write);
    if (!write) continue;
    values.push(leaveImportLedgerValues(ctx, row.plan));
    rememberLedgerRow(source, row.plan);
  }
  if (values.length) await tx.insert(leaveLedger).values(values);
  return written;
}

/**
 * Substrate: ONE summary DomainEvent. Per-row ledger inserts are the per-item audit (deliberate skip,
 * matching grantAdHocLeave / openLeaveYear). No subjectEmploymentId — batch-level. `source` records how
 * the batch reached commit (file upload vs paste) so a migration is distinguishable in audit.
 */
export function appendLeaveImportCompletedTx(
  tx: Tx,
  ctx: SessionContext,
  batchId: string,
  payload: { imported: number; failed: number; skipped: number; totalRows: number; source: LeaveImportSource | null },
) {
  return appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'leave-ledger-import',
    aggregateId: batchId,
    eventType: 'leave.import.completed',
    actor: actorOf(ctx),
    payload,
  });
}
