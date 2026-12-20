/**
 * 9c8dad7a / 3aae0789 — what the Borang A review screen and its THREE download routes all have to do, in
 * one place.
 *
 * THE FOUR SURFACES MUST NOT BE ABLE TO DISAGREE. The screen says who is missing an EPF member number and
 * hides the buttons; the PDF route draws the form; the text route writes the same content out for reading
 * while you key; the file route emits the i-Akaun upload file. If any one of them resolved the company,
 * validated the period, applied the contribution-month override or gated on readiness differently from
 * the others, the operator would check one document and download another. So all four call `loadBorangA`
 * and there is exactly one of each decision.
 *
 * NO PACK IMPORT (ADR-0080 D1). Everything here goes through `reportPreview` — the generic core seam — so
 * `app/` never names `localization/my`. The form's own header rides on `ReportResult.meta.formHeader` and
 * is turned back into a printable form by `lib/borang-a.ts`.
 *
 * ── TWO READINESS GATES, NOT ONE, AND THEY ARE NOT THE SAME LIST ──────────────────────────────────
 * The PRINTED form blocks on ABSENCE: no EPF member number, no identity card number, or a payroll run
 * that recorded no EPF wage basis. The UPLOAD FILE blocks on all of that AND on FORMAT, because a
 * fixed-width numeric field cannot carry `EPF9203030` — and MEASURED on production 2026-08-13, four of
 * the nine employees who have a member number at all carry exactly that shape, and one of the three
 * companies with an EPF employer reference has `xx` in the box. A value the paper can print is not
 * automatically a value the file can carry, so `loadBorangAFile` layers the second gate on the first.
 *
 * ── THE PER-GENERATION INPUTS ─────────────────────────────────────────────────────────────────────
 * `epfPeriod` — the contribution month. Defaults to payroll + 1 (the rule printed on the form); an
 *               override WARNS and is honoured, because some employers file late or early on purpose.
 * `code`      — the employer's 3-character short code for the upload file's 01 record. THERE IS NO
 *               COLUMN FOR THIS ANYWHERE in the schema, and one is deliberately not added: a second
 *               sample file has not yet proved the value is stable per employer, and a stored field that
 *               turns out to be per-submission is a migration to undo. Typed per generation, blank ⇒
 *               three spaces.
 * `control`   — an OVERRIDE for the trailer's control total. Blank, which it normally is, means the file
 *               derives it: cc74dcb2's sample proves it is the sum of the EPF member numbers on the file.
 *               The box stays because KWSP may ask a particular employer for something else.
 * `batch`     — the batch/sequence number written identically into the 00 and 01 records. Defaults to 1.
 * None of them is persisted.
 *
 * ⚠️ AND ONE OF THEM DOES NOW REACH THE PACK. This paragraph used to end "none of them reaches the pack:
 * `ReportParams` stays {companyId, periodKey}", and r372 (item f022dd70) made that false: the payroll-cycle
 * selection is read off the SAME query by `parseRunSelection` and forwarded as `runSeqs`, because it
 * changes WHICH PAYSLIPS the figures come from and no amount of post-processing on the form can do that.
 * The four inputs above are still form-level and still stop here; the distinction is not "per-generation
 * input" versus "parameter", it is whether the input changes the POPULATION or the presentation.
 *
 * ⚠️ THE REQUEST'S "SUBMIT-ON PERIOD" HAS NO FIELD AND THEREFORE HAS NO INPUT. The item lists it among
 * the filters, but its own field tables — which are the specification — give it no position in any of the
 * four records. The 00 record's only date is the FILE DATE, which is the day the file is produced. An
 * input that lands nowhere would be a control that silently does nothing, so there is not one.
 */
import { reportPreview } from '@/core/reporting';
import { borangAHasContributions } from './query';
import { scopedAdmin } from '@/lib/scope';
import { parseRunSelection } from '@/lib/payroll-run-selection';
import {
  borangAFrom,
  contributionPeriodOverridden,
  isEpfPeriodKey,
  missingBorangAHeader,
  missingBorangARep,
  withContributionPeriod,
  type BorangAForm,
  type BorangARow,
} from '@/lib/borang-a';
import {
  borangAFileEmployeesFrom,
  borangAFileReadiness,
  buildBorangAFile,
  BorangAFileError,
  type BorangAFileReadiness,
} from '@/lib/kwsp-borang-a-file';

/** r407 — the routes' plain-text refusal for a selection with no EPF contribution on it. */
export const NO_CONTRIBUTIONS =
  'No processed EPF contributions for this month and these payroll cycles — no Borang A is produced.';

/** The catalog id this screen is the form for. One literal, shared, rather than four. */
export const BORANG_A_REPORT_ID = 'my.borang-a';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export type BorangAMissing = {
  employmentId: string;
  name: string;
  missing: string[];
  /** Board 6bffcfc9 — the Employee ID and the gaps as codes (localization/my/borang-a.ts `borangAGapsOf`). */
  staffNo: string;
  gaps: { code: string; detail?: string }[];
};

export type BorangALoad =
  | { ok: false; reason: 'not-found' }
  | { ok: false; reason: 'no-batch' }
  /**
   * r372 (item f022dd70) — the month has payroll runs, but none of them is a cycle the operator
   * ticked. NOT 'no-batch': that one tells them to run payroll, and this one tells them to look at
   * the pop-up. Reachable only from a hand-edited link, because the control offers what exists.
   */
  | { ok: false; reason: 'selection-empty' }
  /** r372 — the run parameters on the link are not run numbers. Refused, never quietly widened. */
  | { ok: false; reason: 'bad-selection'; message: string }
  /**
   * r407 (item 4f45f9b0) — the runs exist and were ticked, but they carry NO EPF contribution at all
   * (nobody on them, or not a sen of EPF charged). "The system shall not generate an empty statutory
   * form": a Borang A of 0.00 boxes asserts a filing of nothing. Refused HERE so the preview, the PDF, the
   * text copy, the i-Akaun file and the Payment Submission shelf all refuse it the same way.
   */
  | { ok: false; reason: 'no-contributions' }
  | {
      ok: false;
      reason: 'not-ready';
      missing: BorangAMissing[];
      /** Employer-level header fields the form cannot be filed without. See `missingBorangAHeader`. */
      headerMissing: string[];
    }
  | {
      ok: true;
      form: BorangAForm;
      /**
       * Who cannot go on a filed form. ALWAYS EMPTY unless `includeIncomplete` was set — the download
       * routes never reach `ok: true` with anybody in here, which is what makes the gate a property of
       * this function rather than of each caller's discipline.
       */
      missing: BorangAMissing[];
      /** The employer-level gaps, same rule and same guarantee as `missing` above. */
      headerMissing: string[];
      /** The representative block's gaps. ADVISORY — never blocks. See `missingBorangARep`. */
      repMissing: string[];
      /** Board 6bffcfc9 — the people the selection paid no EPF (not on the form), with their Employee ID. */
      leftOff: { employmentId: string; staffNo: string; name: string }[];
      /** What additionally stops the i-AKAUN FILE, which is a stricter list than the paper form's. */
      fileReadiness: BorangAFileReadiness;
      /** True when the contribution month was moved off payroll + 1. A warning, never a refusal. */
      periodOverridden: boolean;
      /** Reconciliation tiles: the run's own figures beside the form's. */
      summary: { label: string; value: string | number }[];
      notes: string[];
      statutoryVersion: string;
    };

/** Every row on the form, in printed order. Used by the file builder and the readiness checks. */
export function borangARows(form: BorangAForm): BorangARow[] {
  return form.pages.flatMap((p) => p.rows);
}

/**
 * r418 (item 5c31d379) — THE ROWS AS THE i-AKAUN FILE SEES THEM: the IC FIELD as stored in the IC slot, not
 * the printed identity number. The printed column now follows the EPF citizenship status (a non-citizen's
 * passport), but the file's 02 record has a 12-digit IC field and no passport field on the one real EPFORMA2
 * file in this repository (test/fixtures/kwsp-borang-a-epforma2.txt), so the file is NOT changed: it carries
 * what it carried before r418, and a passport-only person is refused by name rather than written into it.
 * ONE place, used by the file's readiness list and by its writer, so the two cannot disagree.
 */
export function borangAFileRows(form: BorangAForm): BorangARow[] {
  return borangARows(form).map((r) => ({ ...r, ic: r.icNumber }));
}

/**
 * Resolve, validate, generate and gate — for a caller that already holds the request's query.
 *
 * FAILS CLOSED TWICE, and answers the SAME 'not-found' for every way of being refused: a malformed id, a
 * period that is not YYYY-MM, a company this admin does not administer, and a company whose jurisdiction
 * does not register this form. `isAdmin` is deliberately not used — it is true for an hr_admin grant on
 * ANY company, so it would let a guessed companyId export another company's employee names, identity card
 * numbers, wages and contributions.
 *
 * READINESS IS ENFORCED HERE, NOT ONLY ON THE SCREEN. A URL is not a screen: hiding the download button
 * while the route still answers 200 means a bookmarked link files a Borang A with somebody's No. Ahli box
 * empty. `includeIncomplete` exists for the REVIEW screen alone, which must be able to render the table
 * in order to name who is missing.
 *
 * ── r372 (item f022dd70): THE PAYROLL CYCLES THIS DOWNLOAD COVERS ─────────────────────────────────
 * Read off the SAME query the rest of the per-generation inputs are read from, and validated in ONE place
 * (lib/payroll-run-selection.ts) so the three statutory formats cannot disagree about what a bad value
 * means. NO run parameters ⇒ `undefined` ⇒ the whole month, which is what every link written before r372
 * is. Since r407 (item 4f45f9b0) the review screen, its framed PDF and all three downloads carry the
 * criteria step's selection too, through ONE list (`./query.ts`), so a filtered review can no longer
 * download a whole-month file. An
 * INVALID one is REFUSED rather than dropped: dropping it would build the file over a different population
 * from the one the URL named, which is the reporter's acceptance criterion read backwards.
 */
export async function loadBorangA(p: {
  companyId: string;
  periodKey: string;
  query: URLSearchParams;
  includeIncomplete?: boolean;
  /**
   * r407 verify D1 — the "nothing to file" refusal is the FORM's (preview, PDF, text): the plan promises no
   * empty Borang A is drawn. The i-Akaun upload file keeps its pre-r407 behaviour — a zero month still
   * builds a valid EPFORMA2 with zero totals — because whether KWSP expects a nil filing is UNKNOWN, and a
   * refusal there would block a filing nobody asked us to stop. `loadBorangAFile` passes false.
   */
  refuseEmpty?: boolean;
}): Promise<BorangALoad> {
  if (!UUID.test(p.companyId) || !PERIOD.test(p.periodKey)) return { ok: false, reason: 'not-found' };
  const { s, scopeIds } = await scopedAdmin();
  if (!scopeIds.includes(p.companyId)) return { ok: false, reason: 'not-found' };

  const selection = parseRunSelection(p.query);
  if (!selection.ok) return { ok: false, reason: 'bad-selection', message: selection.reason };

  let result;
  try {
    result = await reportPreview(s, {
      companyId: p.companyId,
      reportId: BORANG_A_REPORT_ID,
      periodKey: p.periodKey,
      runSeqs: selection.runSeqs,
    });
  } catch {
    // `resolveDef` throws for a jurisdiction whose pack does not register this form. Same bare answer as
    // an out-of-scope company, so the URL cannot be used to enumerate either.
    return { ok: false, reason: 'not-found' };
  }
  if (!result.meta.hasBatch) return { ok: false, reason: 'no-batch' };
  // r372 — the month ran, the ticked cycles are not in it. Answered apart from 'no-batch' so the
  // operator is sent to the control they got wrong rather than to a payroll run that already exists.
  if (result.meta.selectionEmpty) return { ok: false, reason: 'selection-empty' };
  // r407 — nothing to file. Checked on the ROWS the read returned, before any readiness gap is reported:
  // naming who is missing a member number on a form that would carry no money is the wrong conversation.
  if (p.refuseEmpty !== false && !borangAHasContributions(result.rows)) return { ok: false, reason: 'no-contributions' };

  const missing = result.readiness.map((r) => ({
    employmentId: r.employmentId,
    name: r.name,
    missing: r.missing,
    staffNo: r.staffNo ?? '',
    gaps: r.gaps ?? [],
  }));
  // TWO KINDS OF GAP, ONE GATE. `missing` is per-employee; `headerMissing` is employer-level (no EPF
  // employer reference) and gaps EVERY page at once. Either one means the document cannot be filed, so
  // either one blocks the download — and the review screen shows both, which is the entire reason it must
  // still render when they exist.
  const headerMissing = missingBorangAHeader(result.meta.formHeader);
  if ((missing.length > 0 || headerMissing.length > 0) && !p.includeIncomplete) {
    return { ok: false, reason: 'not-ready', missing, headerMissing };
  }

  const base = borangAFrom({ header: result.meta.formHeader, rows: result.rows });
  // The operator's contribution month, applied to the FORM rather than passed into the read. An invalid
  // value is ignored rather than throwing: this is a render path and a junk query string must not 500.
  const requested = p.query.get('epfPeriod') ?? '';
  const form = isEpfPeriodKey(requested) ? withContributionPeriod(base, requested) : base;

  return {
    ok: true,
    form,
    missing,
    headerMissing,
    repMissing: missingBorangARep(result.meta.formHeader),
    leftOff: result.meta.leftOff ?? [],
    fileReadiness: borangAFileReadiness({ employerRef: form.employerRef, rows: borangAFileRows(form) }),
    periodOverridden: contributionPeriodOverridden(form.payrollPeriodKey, form.contributionPeriodKey),
    summary: result.meta.summary ?? [],
    notes: result.meta.notes ?? [],
    statutoryVersion: result.meta.statutoryVersion,
  };
}

export type BorangAFileLoad =
  | { ok: false; status: number; message: string }
  | { ok: true; form: BorangAForm; text: string };

/**
 * The i-Akaun upload file, gated by BOTH readiness lists and then by the file's own totals check.
 *
 * THREE REFUSALS, IN ORDER, AND ALL OF THEM BEFORE ANYTHING IS OFFERED:
 *   1. the paper form's gate (`loadBorangA` above), so the file cannot be produced from a form that
 *      could not itself be filed;
 *   2. the file's own stricter gate — a member number that is not digits, an identity card number that
 *      is not twelve digits, an employer reference that is not numeric;
 *   3. `buildBorangAFile`'s self-check, which re-reads its own emitted bytes and refuses when the header
 *      totals, the trailer totals and the sum over the 02 records do not all agree.
 * "Refuse to emit rather than emit a file i-Akaun will reject" is the requirement, and each of the three
 * catches a different way of failing it.
 */
export async function loadBorangAFile(p: {
  companyId: string;
  periodKey: string;
  query: URLSearchParams;
}): Promise<BorangAFileLoad> {
  const loaded = await loadBorangA({ companyId: p.companyId, periodKey: p.periodKey, query: p.query, refuseEmpty: false });
  if (!loaded.ok) {
    if (loaded.reason === 'not-found') return { ok: false, status: 404, message: 'Not found' };
    if (loaded.reason === 'no-batch') {
      return { ok: false, status: 422, message: 'No payroll run for this month — run payroll first.' };
    }
    // r372 (item f022dd70) — two more refusals, both about the payroll-cycle selection and both
    // 422 rather than 404: the operator can fix each of them from the pop-up they came from.
    if (loaded.reason === 'selection-empty') {
      return {
        ok: false,
        status: 422,
        message: 'No payroll run for this month matches the payroll cycles you selected.',
      };
    }
    if (loaded.reason === 'bad-selection') return { ok: false, status: 422, message: loaded.message };
    if (loaded.reason === 'no-contributions') return { ok: false, status: 422, message: NO_CONTRIBUTIONS };
    return { ok: false, status: 422, message: `Cannot produce a Borang A upload file: ${describeGaps(loaded)}.` };
  }

  const { fileReadiness } = loaded;
  if (!fileReadiness.ok) {
    const why = [
      ...fileReadiness.employer,
      ...fileReadiness.employees.map((e) => `${e.name}: ${e.problem}`),
    ].join('; ');
    return { ok: false, status: 422, message: `Cannot produce a Borang A upload file: ${why}.` };
  }

  const form = loaded.form;
  // r418 — the IC field, never the printed passport. See `borangAFileRows`.
  const rows = borangAFileRows(form);
  const period = form.contributionPeriodKey;
  const batchRaw = p.query.get('batch') ?? '';
  const batchNo = /^\d{1,5}$/.test(batchRaw) ? Number(batchRaw) : 1;

  try {
    const text = buildBorangAFile({
      employer: {
        epfRefNo: form.employerRef,
        // Typed per generation; no column exists and none is added. See the header comment.
        code: p.query.get('code') ?? '',
        periodMonth: Number(period.slice(5, 7)),
        periodYear: Number(period.slice(0, 4)),
      },
      // THREE AMOUNTS, NOT TWO, AND NEVER ADDED TOGETHER — employer, then employee, then the wage they
      // were worked out from (672.00 / 616.00 / 5,600.00 on one of the sample's lines, which is 12% and
      // 11% of 5,600). Summing the two shares into one box, as this used to, filed a number KWSP has no
      // field for. The mapping itself lives in borangAFileEmployeesFrom and is NOT restated here: two
      // adjacent nine-wide digit fields are transposable without anything downstream noticing, so there
      // is exactly one copy of which share goes where, and the golden test drives that copy.
      employees: borangAFileEmployeesFrom(rows),
      batchNo,
      trailerControlNumber: p.query.get('control') ?? '',
    });
    return { ok: true, form, text };
  } catch (e) {
    // A BorangAFileError is an operator-fixable refusal and says exactly what did not fit. Anything else
    // is a bug and must not be dressed up as one.
    if (e instanceof BorangAFileError) {
      return { ok: false, status: 422, message: `Cannot produce a Borang A upload file: ${e.message}` };
    }
    throw e;
  }
}

/** The two kinds of gap, named, for a route that has to answer in plain text. */
export function describeGaps(loaded: { missing: BorangAMissing[]; headerMissing: string[] }): string {
  return [
    loaded.headerMissing.length ? `the company is missing: ${loaded.headerMissing.join(', ')}` : null,
    loaded.missing.length
      ? loaded.missing.map((m) => `${m.name} (${m.missing.join(', ')})`).join('; ')
      : null,
  ]
    .filter(Boolean)
    .join('; ');
}

/**
 * 20f6c6a8 — `kwsp-borang-a-<employer ref>-<contribution period>.txt`, and the `-check.txt` variant for
 * the field-by-field report. MOVED HERE FROM `file/route.ts`, unchanged, when the Payment Submission
 * shelf became a second surface that hands this file over.
 *
 * ONE DEFINITION, FOR THE SAME REASON EVERYTHING ELSE IN THIS FILE IS SHARED. The route restating the
 * name and the shelf restating it again is how the same month's file arrives under two names and an
 * operator uploads yesterday's by mistake. `perkesoUploadFilename` (lib/perkeso-socso-file.ts) is the
 * sibling form's copy of this decision, and it was already exported for exactly this reason.
 */
export function borangAUploadFilename(
  employerRef: string,
  contributionPeriodKey: string,
  report = false,
): string {
  const ref = (employerRef || 'EMP').replace(/[^A-Za-z0-9]+/g, '');
  const stem = `kwsp-borang-a-${ref}-${contributionPeriodKey.replace('-', '')}`;
  return report ? `${stem}-check.txt` : `${stem}.txt`;
}
