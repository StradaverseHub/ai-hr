/**
 * 5c198931 — every localized string the payslip document needs, resolved ONCE.
 *
 * WHY THIS MODULE EXISTS. Two routes print the payslip: the employee's own
 * (`app/me/payslip/[payslipId]/pdf`) and the admin review copy
 * (`app/payroll/individual-payslip/[payslipId]/pdf`). Each used to assemble its own 25-line label object
 * by hand, and the redesign takes that to forty-odd. Two hand-maintained copies of the same object is how
 * one of them quietly loses a block and the employee's payslip stops being the document the reviewer
 * approved — which is the exact failure this board item was raised about. So the object is built here and
 * tsc keeps the two routes identical by construction.
 *
 * THREE NAMESPACES, deliberately. `me.payslip` owns the payslip vocabulary both surfaces already shared;
 * `payroll.individualPayslip` owns the employment/identity/YTD field names the screen already had (adding
 * a second copy of "Department" under `me.` would be a translation to keep in step for nothing); and
 * `payroll.transactions` owns the payroll-cycle names. Namespaces are not a permission boundary — the
 * admin route has resolved `me.payslip` since 169e3c24 — so this is deduplication, not scope-widening.
 */
import { getTranslations } from 'next-intl/server';

import type { PayslipPdfLabels } from './payslip-pdf';
import type { EmployerBorneKey } from '../core/payslip-employer-borne';
// r360 — the ONE rule that decides whether a payslip says "Monthly" or "Regular". The Individual Payslip
// SCREEN calls the same function with its own read's cycle name, so the downloaded file and the screen it
// came from cannot answer that question differently.
import { payslipCycleLabel } from '../core/payslip-cycle-label';

/**
 * f35f758a — "August 2026", not "2026-08".
 *
 * The stored pay period is a TEXT column in `YYYY-MM`, and the document printed it raw. This is the idiom
 * four screens in this repo already use for a month name (statutory-forms, the roster, scheduled actions,
 * the EA report): `Intl.DateTimeFormat`, month long, timeZone UTC — so no month can shift by one in a
 * negative-offset render — over `Date.UTC(y, m - 1, 1)`. No new message keys: twelve month names per
 * locale is a translation set to keep in step for something the platform already knows.
 *
 * PINNED TO ENGLISH, deliberately and only here. The document embeds Helvetica, which is WinAnsi
 * (Latin-1), and `safe()` in the renderer folds anything outside it to '?'. A Chinese, Thai or Tamil month
 * name would print as question marks on a payslip. The SCREENS format the same period with the reader's
 * own locale; the file cannot until a Unicode font is embedded (the deferred half of ADR-0036).
 */
function englishMonthYear(payPeriod: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(payPeriod ?? '');
  if (!m) return payPeriod ?? ''; // not a period we recognise ⇒ print what was stored, never a guess
  const month = Number(m[2]);
  if (month < 1 || month > 12) return payPeriod;
  return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(Number(m[1]), month - 1, 1)),
  );
}

/**
 * 3c88d593 — the same month name, with the SEGMENT the slip actually covers appended when the month was
 * split by a mid-month entity transfer. "August 2026 (1 Aug - 10 Aug)".
 *
 * WHY THE DOCUMENT AND NOT ONLY THE SCREEN. An employee who transfers mid-month receives TWO payslips for
 * one month, from two different employers. A document headed "August 2026" on both is not a record of
 * anything — the reader cannot tell which ten days it paid, and neither can an auditor five years later.
 *
 * ENGLISH, and short-form dates, for the same reason the month name is English: Helvetica is Latin-1 and
 * `safe()` in the renderer folds anything outside it to '?'. The en dash is U+2013 (Latin-1 does not carry
 * it) so a plain hyphen is used — a payslip with a '?' in its period line would be worse than plain.
 *
 * No segment ⇒ this returns exactly `englishMonthYear`, so every payslip that is not split prints the
 * period line it printed before this item existed.
 */
function englishPeriodLabel(payPeriod: string, segment: { from: string; to: string } | null): string {
  const base = englishMonthYear(payPeriod);
  if (!segment) return base;
  const short = (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!m) return iso;
    return new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
      new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))),
    );
  };
  return `${base} (${short(segment.from)} - ${short(segment.to)})`;
}

/**
 * a96d320c — "30 September 2026", not "2026-09-30".
 *
 * `payDate` is the raw ISO out of `payroll_batch.batch_date` and the document printed it exactly as
 * stored. This is the SAME idiom `englishMonthYear` above uses for the pay period, and deliberately the
 * same one: `Intl.DateTimeFormat` over `Date.UTC(...)` with `timeZone: 'UTC'`, so no date can shift by
 * one in a negative-offset render. There is no month table here and there must never be one — twelve
 * hardcoded month names would be a second source of truth for something the platform already knows, and
 * it is the copy that rots.
 *
 * ENGLISH, FOR THE SAME REASON THE PERIOD LINE IS — and this is the one place the approved plan's build
 * note is overruled by the source. The note asked for the date resolved "in the request locale". The
 * document embeds Helvetica, which is WinAnsi (Latin-1), and `safe()` in the renderer folds anything
 * outside it to '?': a Thai, Tamil or Chinese month name would print "30 ?????? 2026" on a payslip. The
 * SCREENS already show the reader their own language; the file cannot until a Unicode font is embedded
 * (the deferred half of ADR-0036). Only the VALUE is English — `payDateLine` ("Payment date: {date}")
 * stays localized exactly as it was, in all six locales, and is not touched by this item.
 *
 * `en-GB`, not `en`: Malaysia writes the day first, and the approved plan's own worked example is
 * "30 September 2026". `englishMonthYear` can stay on `en` because month+year reads identically in both.
 *
 * A value that is not an ISO calendar date is returned UNTOUCHED. Printing what was stored is a fact; a
 * date this function invented from a malformed one would be a claim about when someone was paid.
 */
export function englishLongDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return iso ?? '';
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  // `Date.UTC` rolls an impossible day FORWARD (2026-02-31 ⇒ 3 March), which would print a payment date
  // the payroll never used. Round-trip the three fields and refuse anything that did not survive.
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

/** Actual saved calendar date, never inferred from the pay period or today's date. */
export function payslipPaymentDate(iso: string, locale = 'en-GB'): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return iso ?? '';
  const year=Number(m[1]), month=Number(m[2]), day=Number(m[3]);
  const dt=new Date(Date.UTC(year,month-1,day));
  if(dt.getUTCFullYear()!==year || dt.getUTCMonth()!==month-1 || dt.getUTCDate()!==day) return iso;
  const dateLocale=locale==='en'?'en-GB':locale;
  return new Intl.DateTimeFormat(dateLocale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).formatToParts(dt).map(part=>part.type==='month' && part.value==='Sept'?'Sep':part.value).join('');
}

const CYCLES = ['regular', 'off_cycle', 'bonus', 'adjustment'] as const;
const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'intern'] as const;
const PAYMENT_METHODS = ['bank_transfer', 'cheque', 'cash'] as const;

export type PayslipPdfStrings = {
  labels: PayslipPdfLabels;
  borneLabels: Record<EmployerBorneKey, string>;
  /**
   * The cycle half of the letterhead subtitle.
   *
   * r360 — "Monthly" / "Bonus run", the COMPANY'S OWN Pay Cycle name, falling back to the run-type word
   * ("Regular" / "Bonus") for a batch that names no cycle. Decided by `payslipCycleLabel`, which the
   * Individual Payslip screen also calls — the reporter asked for the configured name because "Regular" is
   * kernel vocabulary nobody in the company chose.
   */
  cycleLabel: string | null;
  /** The stored enums, resolved to display text. Null when the record does not carry one. */
  employmentType: string | null;
  paymentMethod: string | null;
};

/**
 * `runType`, `employmentType` and `paymentMethod` are STORED ENUM VALUES, and each is looked up against a
 * closed list before being used as a message key. A value outside the list resolves to null (the field is
 * then omitted from the document) rather than being interpolated into `t()`, which would raise
 * MISSING_MESSAGE at render time — a class of bug that passes tsc, the suite and `next build` and only
 * shows up on the page.
 */
export async function payslipPdfStrings(p: {
  /** The stored `YYYY-MM`. Printed as a month name; the sortable form still names the download. */
  payPeriod: string;
  payDate: string | null;
  ytdYear: string;
  runType: string | null;
  /**
   * r360 — the NAME of the configured Pay Cycle the run was opened under (`payroll_cycle.name`, reached
   * through `payroll_batch.payroll_cycle_id`). Both reads that feed a PDF route return it
   * (`payslipForReview`, `payslipDetail`).
   *
   * OPTIONAL, and null/absent is the pre-0441 production state, not a caller's mistake: the letterhead then
   * prints the run-type word exactly as it does today. It is NOT run through the closed-list check below —
   * it is free text an admin typed, not a stored enum being used as a message key.
   */
  cycleName?: string | null;
  employmentType: string | null;
  paymentMethod: string | null;
  /**
   * 3c88d593 — the entity segment this slip covers, when a mid-month transfer split the month
   * (core/payslip-segment.ts reads it off the payslip's own snapshot). Absent/null ⇒ the period line is
   * the plain month name, exactly as before.
   */
  segment?: { from: string; to: string } | null;
}): Promise<PayslipPdfStrings> {
  const t = await getTranslations('me.payslip');
  const tIp = await getTranslations('payroll.individualPayslip');
  const tTxn = await getTranslations('payroll.transactions');
  // r360 — the "Reg. no." caption, REUSED from the Organization screen that owns the field rather than
  // minted again under `me.` or `payroll.`: one company registration number, one word for it, already
  // translated in all six catalogues. A fourth namespace, on the same reasoning as the three above — a
  // namespace here is deduplication, not a permission boundary.
  const tOrg = await getTranslations('admin.organization');

  const known = <T extends string>(list: readonly T[], v: string | null): T | null =>
    v != null && (list as readonly string[]).includes(v) ? (v as T) : null;
  const cycle = known(CYCLES, p.runType);
  const empType = known(EMPLOYMENT_TYPES, p.employmentType);
  const payMethod = known(PAYMENT_METHODS, p.paymentMethod);

  return {
    borneLabels: { epf: t('epf'), socso: t('socso'), skbbk: t('skbbk'), eis: t('eis'), tax: t('pcb') },
    // r360 — the configured cycle's name, or the run-type word when the batch named no cycle. ONE rule,
    // shared with the screen (core/payslip-cycle-label.ts); resolving it here as well as there is how the
    // downloaded file starts disagreeing with the screen the Download button sits on.
    cycleLabel: payslipCycleLabel({
      cycleName: p.cycleName,
      runTypeLabel: cycle ? tTxn(`individual.cycle.${cycle}`) : null,
    }),
    employmentType: empType ? tIp(`employmentType_${empType}`) : null,
    paymentMethod: payMethod ? tIp(`paymentMethod_${payMethod}`) : null,
    labels: {
      title: t('pdfTitle'),
      payPeriod: t('payPeriodLabel'),
      employeeCode: tIp('fieldEmployeeCode'),
      earnings: t('earnings'),
      basicSalary: t('basicSalary'),
      allowances: t('allowances'),
      overtime: t('overtime'),
      bonus: t('bonus'),
      grossPay: t('grossPay'),
      deductions: t('deductionsHeading'),
      epf: t('epf'),
      socso: t('socso'),
      skbbk: t('skbbk'),
      eis: t('eis'),
      pcb: t('pcb'),
      cp38: t('cp38'),
      // 3a092cf0 — the same key the two payslip screens print, so the document and the screen cannot
      // name one deduction two different things.
      zakat: t('zakat'),
      otherDeductions: t('otherDeductions'),
      // e2632276 — the two named absence lines + the bare "days" word appended to each count.
      unpaidLeaveLine: t('unpaidLeaveLine'),
      absentLine: t('absentLine'),
      dayUnit: t('dayUnit'),
      daysUnit: t('daysUnit'),
      totalDeductions: t('totalDeductions'),
      netPay: t('netPay'),
      employerContributions: t('employerContributionsHeading'),
      totalEmployerCost: t('totalEmployerCost'),
      generatedNote: t('generatedNote'),
      confidentialHeading: t('confidentialHeading'),
      employeeProfile: t('employeeProfile'),
      companyName: t('companyName'),
      descriptionColumn: t('descriptionColumn'),
      quantityColumn: t('quantityColumn'),
      amountColumn: t('amountColumn'),
      statutoryCodeColumn: t('statutoryCodeColumn'),
      mtdEmployerColumn: t('mtdEmployerColumn'),
      ytdEmployeeColumn: t('ytdEmployeeColumn'),
      ytdEmployerColumn: t('ytdEmployerColumn'),
      normalEmployerNote: t('normalEmployerNote'),
      periodScopeNote: t('periodScopeNote'),
      configuredContributionsHeading: t('configuredContributionsHeading'),
      paySummaryHeading: t('paySummaryHeading'),
      hrContactNote: t('hrContactNote'),
      periodNotRecorded: t('periodNotRecorded'),
      claim: t('claim'),
      employerBorne: t('employerBorneHeading'),
      employerBorneTotal: t('employerBorneTotal'),
      employerBorneNote: t('employerBorneNote'),
      documentSubtitle: tIp('pdfSubtitle'),
      // r360 — the caption for the company registration number the letterhead prints again, this time WITH
      // a word in front of it. `admin.organization.regNo` is the label the Organization screen that OWNS
      // the field already uses, in all six catalogues; a second key would be a translation to keep in step
      // for one number that already has a name.
      companyReg: tOrg('regNo'),
      // r381: caption and actual date are separate profile cells; neither asserts bank settlement.
      paymentDate: p.payDate ? payslipPaymentDate(p.payDate) : '',
      paymentDateLabel: t('paymentDateLabel'),
      payrollCycleLabel: tIp('fieldCycle'),
      employmentInfo: tIp('employmentInfoHeading'),
      department: tIp('fieldDepartment'),
      position: tIp('fieldPosition'),
      grade: tIp('fieldGrade'),
      employmentType: tIp('fieldEmploymentType'),
      daysWorked: tIp('fieldDaysWorked'),
      currency: tIp('fieldCurrency'),
      ic: tIp('fieldIc'),
      passport: tIp('fieldPassport'),
      epfNumber: tIp('fieldEpfNumber'),
      socsoNumber: tIp('fieldSocsoNumber'),
      taxNumber: tIp('fieldTaxNumber'),
      totalEarnings: tIp('totalEarnings'),
      hrdf: t('hrdf'),
      employerContributionsNote: tIp('employerContributionsNote'),
      paymentInformation: tIp('paymentInfoHeading'),
      paymentMethod: tIp('fieldPaymentMethod'),
      bankName: tIp('fieldBankName'),
      bankAccount: tIp('fieldBankAccount'),
      ytdHeading: tIp('ytdHeading', { year: p.ytdYear }),
      ytdItem: tIp('ytdItem'),
      ytdCurrent: tIp('ytdCurrent'),
      ytdToDate: tIp('ytdToDate'),
      detailNotRecorded: tIp('earningsDetailNote'),
      earningsContinued: tIp('earningsContinued'),
      periodLabel: englishPeriodLabel(p.payPeriod, p.segment ?? null),
      // f35f758a — the Non-payable box. `nonPayableNote` reuses `me.payslip.recordLinesNote`, which already
      // says exactly the right thing ("recorded for your reference only — these do not affect your gross or
      // net pay") and which is only NOW true of everything it labels: the same sentence used to head a
      // mixed list that included one-off payments the employee really did receive.
      //
      // a96d320c rev 3 — `nonPayableHeading` NOW READS "Other", in all six locales. The KEY still names
      // the concept (these are the lines the run stamped `nonPayable`, and nothing else ever goes in that
      // box); the VALUE is what the reporter asked the column to be called now that it sits beside
      // Employer contributions rather than full width under NET PAY. The key is resolved here and nowhere
      // else — no screen prints it — so the rename reaches the document and nothing else.
      //
      // `nonPayableTotal` is DELIBERATELY NOT RENAMED with it. "Other" is a heading, not an explanation,
      // and "TOTAL NON-PAYABLE" on the total row is the one place the box still says in words what the
      // figures in it are. A box headed "Other" whose total also said "Total other" would name the
      // amounts twice and define them nowhere.
      nonPayable: t('nonPayableHeading'),
      nonPayableTotal: t('nonPayableTotal'),
      nonPayableNote: t('recordLinesNote'),
      // a96d320c — the rate-and-input vocabulary. `hourUnit`/`hoursUnit` join the day words that already
      // compose "2 days" beside an absence line; `otLegs` names the five legs of the statutory overtime
      // calculation. Resolved here, once, like every other label — the two routes cannot differ.
      hourUnit: t('hourUnit'),
      hoursUnit: t('hoursUnit'),
      // 0f4f9b77 — a line keyed in Minutes says so ("90 minutes"); nothing is converted to hours.
      minuteUnit: t('minuteUnit'),
      minutesUnit: t('minutesUnit'),
      otLegs: {
        workday: t('otLegWorkday'),
        rest_day: t('otLegRestDay'),
        rest_day_excess: t('otLegRestDayExcess'),
        holiday: t('otLegHoliday'),
        holiday_excess: t('otLegHolidayExcess'),
      },
    },
  };
}
