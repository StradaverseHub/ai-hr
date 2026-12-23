import {captureStatutorySourceContext,lockStatutorySourceTx} from './statutory-source-lock';
/**
 * LHDN TP3, on the form of its assessment year — the PREVIOUS-EMPLOYMENT record (item df35d60d; item 1bb09a73 joined
 * it to PCB; one form per assessment year since 07fa93d7).
 *
 * ══ WHAT THIS IS, AND WHAT IT DELIBERATELY IS NOT ═══════════════════════════════════════════════════
 *
 * A new employee who worked elsewhere earlier in the same year hands their new employer a TP3: who they
 * worked for, what that employment paid them, what was exempt, what EPF and zakat came off it, what PCB
 * was already deducted, and which reliefs they already claimed through that employer. This file is the
 * one service that reads and writes that record.
 *
 * ⚠️ IT NOW MOVES TAX — item 1bb09a73, and this is STAGE 2 of the boundary stage 1 wrote down.
 *
 * `core/payroll.ts` seeds the PCB accumulators from `employee_statutory_my.tp3_*` — `tp3Applies =
 * e.tp3Year === pYear`, then netRemuneration / epfClaimed / pcbPaid / zakatPaid / lp, LHDN's ∑(Y−K), K,
 * X, Z and ∑LP — AND, since item 1785b766, the per-code EXEMPTION LEDGER (`tp3_exemption_used`,
 * migration 0489), which is not a formula variable at all: it is how much of each ANNUAL PER-EMPLOYEE
 * exemption cap the previous employer already spent, so this employer's pay items draw only on the
 * headroom that is left. Before it, a July joiner who had used their whole RM6,000 travel exemption
 * elsewhere was handed a fresh RM6,000 here and too little tax was taken. ⚠️ ∑LP IS NEW IN ITEM 20837372 and it is the reason to re-read this header: stage 2 of
 * item 1bb09a73 wired three of the four variables the specification's printed page 22 names, SECTION D
 * was the missing fourth, and a new joiner who declared their previous employer's reliefs was deducted
 * MORE than they owed because ∑LP is subtracted inside P. Migration 0488 adds the column and backfills
 * it. Stage 1 wrote the form into `employee_tp3` and stopped, so the figures HR keyed off the paper form
 * reached nothing: production carried ONE `employee_tp3` row (person b57268ae) and ONE statutory row
 * with a `tp3_year` (person d4ef0b58) — two stores holding DIFFERENT PEOPLE, a form-filler contributing
 * nothing to payroll and payroll figures with no form behind them. `saveTp3` now writes both.
 *
 * ══ WHICH SIDE OWNS THE ACCUMULATOR SEED — THE DECISION STAGE 1 DEFERRED ════════════════════════════
 *
 * THE FORM OWNS IT FOR A PERSON-YEAR THAT HAS A FORM. `employee_tp3.payload` is the authoritative record
 * and the SIX columns become its DERIVED PROJECTION for that person; for a person with NO form they
 * stay exactly what they are today, a hand-keyed opening balance (migration / pre-system months) that
 * nothing here touches. That is the only reading that leaves one authoritative owner per fact
 * (CLAUDE.md §1) without taking the migration case away from HR.
 *
 * THE COLUMNS HOLD ONE YEAR AND THE FORM TABLE HOLDS MANY, so the projection is CONDITIONAL: a form for
 * assessment year Y writes the columns only when the stored `tp3_year` is absent or is Y or EARLIER.
 * Recording a 2025 form after 2026's figures are in place must never demote the year the PCB kernel
 * matches on — that is a statutory regression with no error message, and `test/df35d60d-tp3-form.test.ts`
 * has pinned exactly that ordering since stage 1. The save still succeeds (the form is a real record);
 * it reports `applied: false` and the screen says which year holds the columns, so nothing is silent.
 *
 * ══ THE OVERLAP IS STILL SHOWN, BECAUSE A LATER HAND EDIT IS STILL ALLOWED ══════════════════════════
 *
 * `deriveAccumulatorSeed` computes the seed from the form's own boxes — C1 + Σ max(C2ₖ − limitₖ, 0) − C3, C3, C5, C4(i),
 * since item 20837372 the total of Section D, and since item 1785b766 the C2 sub-lines split by the PCB exemption code
 * each one draws on — and it is the ONE place that mapping exists: the reconciliation strip on the screen and the write below
 * read the same function, so the figure an operator is shown is the figure that lands. The Payroll tab's
 * `setTp3Action` still edits the columns by hand afterwards and this file does not fight it; the strip
 * shows the difference. What is NOT tolerated is the YEAR diverging, which `core/payroll.ts` refuses at
 * the pre-processing gate rather than seeding a silent zero onto a statutory deduction.
 *
 * ══ THE TAXONOMY IS THE TP1'S, READ FOR A DIFFERENT EMPLOYER ════════════════════════════════════════
 *
 * ⚠️ AND SINCE ITEM 20837372 THAT SHARED TAXONOMY IS LOAD-BEARING ON THE MONEY PATH, not only on the
 * two screens: Section D's total becomes ∑LP, the same variable this employer's own TP1 declarations
 * feed month by month through `payslip.statutory.lp`. The specification's own definition is what makes
 * one variable carry both — printed page 11: "∑LP  Accumulated allowable deductions in the current
 * year, including from previous employment, if any".
 *
 * Section D is the pack's `tp3Catalogue.sectionD`, which is the SAME ARRAY OBJECT as that year's
 * `taxReliefCatalogue.items` — the reliefs the TP1 calls C1, C2, … and the TP3 calls D1, D2, …, with
 * the same limits and the same lettered sub-lines. Section D amounts are stored in EXACTLY the shape
 * `tp1_relief.categories.items` uses, so one payload type describes both and a limit that moves moves in
 * one place. `test/df35d60d-tp3-form.test.ts` asserts the identity, so a copy fails the suite.
 *
 * ⚠️ ONE FORM PER ASSESSMENT YEAR (07fa93d7). LHDN renumbers the items, so a code means nothing without its form: a
 * stored record is read with the form it names (`tp3CatalogueOf`), a save uses its own year's form (`tp3CatalogueFor`),
 * and no line is ever moved from one form's number to another's.
 *
 * TYPED STRUCTURALLY OFF THE PACK CONTRACT, never by importing the MY module — a core/ file that names a
 * pack implementation is the R55 mistake ADR-0080 rung 5a undid (the reasoning core/tax-relief.ts
 * records over its catalogue applies here verbatim).
 *
 * ══ AUTHORIZATION ═══════════════════════════════════════════════════════════════════════════════════
 *
 * Existing administrative READS use person visibility. Administrative WRITES retain both gates:
 * `requireAdminTarget` here and `WITH CHECK app.is_admin()` in migration 0480. HR keys this from the
 * paper form. Mine uses private staging plus a separate own-only insertion/projection port; it never
 * changes roles or calls the administrator entry point.
 */
import { and, eq, desc, sql } from 'drizzle-orm';
import { type SessionContext, type Tx } from '../db/client';
import { decodeJsonRow, jsonRowSql } from '../db/json-row';
import { decodeJsonFieldRows, jsonFieldsSql, jsonRowsSql } from '../db/json-fields';
// ADR-0077 D3 SERVICE GATE — the same binding core/tax-relief.ts uses and for the same reason: a
// `layout.tsx` covers a RENDER and covers no server action, so the module check belongs on the service.
import { assertModuleGate, withPayrollSnapshotTenant, withPayrollTenant as withTenant } from './module-gate';
import { actorOf, appendEvent, subjectEmploymentForPerson } from '../db/events';
import { isAdmin } from '../lib/authz-model';
import {
  employment,company,
  employeeStatutoryMy,
  employeeTp3,
  person,
  type Tp1ItemAmounts,
  type Tp3Payload,
  type Tp3PreviousEmployer,
} from '../db/schema';
import { countryPacks } from '../localization/registry';
import type { Tp3Catalogue } from '../localization/country-pack';
import type {MyTp3JoinDates} from '../lib/my-tp3-eligibility';
import { lockPayrollHistoryReadTx } from './payroll-history-lock';

/** Every refusal this service raises. Callers render `.message` — it is written to be read by HR. */
export class Tp3Error extends Error {
  /**
   * `reason`, `field` and `detail` are OPTIONAL and change nothing about `.message`, which every existing caller
   * still renders. They exist for the Form TP3 Excel import (board 5084d02e): a row problem is reported as row,
   * Employee ID, COLUMN and reason in the reader's own language, so the import needs a stable code for the
   * refusal and the form box (`C2(i)`, `D2`, `deductionMonth`, ...) it is about, not an English sentence.
   */
  constructor(
    message: string,
    readonly reason?: string,
    readonly field?: string,
    readonly detail?: Readonly<Record<string, string | number>>,
  ) {
    super(message);
    this.name = 'Tp3Error';
  }
}

// ── The catalogue, from the pack ────────────────────────────────────────────────────────────────────

export type { Tp3Catalogue };
export type Tp3MoneyLine = Tp3Catalogue['sectionC'][number];
export type Tp3ReliefItem = Tp3Catalogue['sectionD'][number];

/** The registered packs that HAVE a previous-employment form for the year. Empty ⇒ the whole surface is absent. */
function tp3Packs(assessmentYear: number): Tp3Catalogue[] {
  return countryPacks()
    .map((p) => p.payroll.taxYearFigures(String(assessmentYear)).tp3Catalogue)
    .filter((c): c is Tp3Catalogue => c != null);
}

/**
 * The EPF relief cap of the pack that owns the TP3 catalogue — LHDN's K limit (item 20837372).
 *
 * ⚠️ READ FROM THE PACK, NEVER WRITTEN HERE. `core/payroll.ts` already caps K with
 * the pack's `taxYearFigures(...).epfReliefCap` and its comment says why ("pack-owned: cap math always matches the
 * calculator"). A second literal in this file would be the duplicate-source-of-truth CLAUDE.md §1
 * forbids, and the two copies would disagree the first time an agency moved the figure.
 *
 * NULL ⇒ no cap is sourced for this country, and none is invented — the same discipline
 * `tp3ExemptionOverLimits` applies to a sub-line whose `exemptionLimit` is null.
 *
 * EXPORTED IN r345 so the TP3 screen can print C3's cap beside the box. The screen must not carry a
 * literal 4000 and must not work the cap out a second way: this accessor and `deriveAccumulatorSeed`
 * are then provably reading one figure, which is the whole point of the item that exported it.
 *
 * 07fa93d7 — the cap of the record's ASSESSMENT YEAR. 2026 and 2027 both cap K at RM4,000.
 */
export function tp3EpfReliefCap(assessmentYear: number): number | null {
  const figures = countryPacks().map((p) => p.payroll.taxYearFigures(String(assessmentYear)));
  return figures.find((f) => f.tp3Catalogue != null)?.epfReliefCap ?? null;
}

/**
 * ONE Section C line, totalled with each sub-line held to its own statutory limit (item 20837372).
 *
 * The limits are the SAME `exemptionLimit` values `tp3ExemptionOverLimits` compares against, read off
 * the same catalogue, so the warning the operator sees and the figure the calculation uses can never
 * describe different rules. A sub-line with no sourced limit contributes in full; a line with no
 * sub-lines has nothing to cap and contributes its stored amount.
 */
/**
 * ΣC2's TAXABLE EXCESS — the part of each sub-line ABOVE its own statutory exemption limit (r350).
 *
 * The mirror of `cappedLineTotal` and deliberately a SECOND walk rather than a tuple out of the first:
 * the two totals answer different questions (what is exempt / what is taxable) and are printed in
 * different places, and one of them is struck against the money while the other is not.
 *
 * ⚠️ A SUB-LINE WITH NO SOURCED LIMIT CONTRIBUTES 0, WHICH IS NOT THE SAME AS "NOTHING IS OVER".
 * C2(iii) and C2(v) carry no limit anywhere in the specification's printed-page-21 table, so no excess
 * can be PROVEN for them and none is asserted. The screen says "no limit is published" rather than
 * printing 0.00 — CLAUDE.md §8: an absent box asserts nothing, `0.00` asserts the money does not exist.
 *
 * ⚠️ THE NO-SUB-LINES BRANCH RETURNS 0 for the same reason `cappedLineTotal` returns the amount there:
 * a hand-built or legacy payload carrying an `amount` with no `subItems` behind it has nothing to apply
 * a PER-SUB limit to, so there is no excess to compute and a recomputed guess would be invented money.
 */
function excessLineTotal(sectionC: Tp3Catalogue['sectionC'], payload: Tp3Payload, code: string): number {
  const line = sectionC.find((l) => l.code === code);
  const stored = (payload.sectionC ?? {})[code];
  if (line == null || line.subItems.length === 0) return 0;
  if (stored?.subItems == null) return 0;
  return round2(
    line.subItems.reduce((sum, sub) => {
      const keyed = Number(stored.subItems?.[sub.code] ?? 0);
      const limit = sub.exemptionLimit;
      return sum + (limit == null ? 0 : Math.max(keyed - limit, 0));
    }, 0),
  );
}

/**
 * ΣC2 SPLIT BY THE PCB EXEMPTION CODE EACH SUB-LINE DRAWS ON (item 1785b766) — the previous employer's
 * usage of this employee's ANNUAL, PER-EMPLOYEE exemption caps.
 *
 * ══ WHY THIS EXISTS ═════════════════════════════════════════════════════════════════════════════════
 *
 * `MY_PCB_EXEMPTION_CODES`'s own header states the grain: "Caps are ANNUAL, tracked per employee per
 * code". `core/payroll.ts` tracked them per EMPLOYER — it replays this employer's issued payslips
 * (`statutory.exemptionUsed`) and nothing else — so a person who joined in July having already spent
 * the whole RM6,000 travel exemption at their old job arrived here with a fresh RM6,000. The exemption
 * was given twice in one year and too little tax was taken. The TP3 is the record that says how much
 * was spent; this function is the mapping from its boxes onto the codes that cap them.
 *
 * ══ WHAT COUNTS AGAINST THE CAP IS THE EXEMPT PART, NOT THE KEYED AMOUNT ════════════════════════════
 *
 * `min(keyed, limit)` — the same figure `cappedLineTotal` totals, per code instead of in one sum. The
 * part ABOVE the limit was never exempt: r350 established that it is taxable and is ADDED to ∑(Y−K)
 * (`excessLineTotal`), so it is already being taxed and must not ALSO eat exemption headroom, which
 * would tax it a second time by denying this employer's own allowance.
 *
 * ══ A SUB-LINE WITH NO MAPPED CODE CONTRIBUTES NOTHING, AND THAT IS AN ANSWER ═══════════════════════
 *
 * C2(iii) and C2(v) map to no code (see `MY_TP3_2026_SECTION_C`: (iii) has no entry in the
 * specification's printed-page-21 table, (v) is a remainder over entries with different limit shapes).
 * Money keyed there spends no code's cap. Inventing a code for them — `PCB_COMPANY_PROD` is the
 * tempting one and its RM1,000 is verified against nothing — would take a real exemption away from a
 * real employee on an unverified figure.
 *
 * ⚠️ NO SUB-LINES STORED ⇒ AN EMPTY MAP, for the same reason `excessLineTotal` returns 0 there: a
 * hand-built or legacy payload carrying an `amount` with no `subItems` behind it says nothing about
 * WHICH exemption the money used, and attributing it to a code by guess would net a cap off on a guess.
 */
function exemptionUsedByCode(sectionC: Tp3Catalogue['sectionC'], payload: Tp3Payload): Record<string, number> {
  const out: Record<string, number> = {};
  for (const line of sectionC) {
    const stored = (payload.sectionC ?? {})[line.code];
    if (stored?.subItems == null) continue;
    for (const sub of line.subItems) {
      const code = sub.exemptionCode;
      const limit = sub.exemptionLimit;
      if (code == null || limit == null) continue;
      const keyed = Number(stored.subItems?.[sub.code] ?? 0);
      const used = Math.min(keyed, limit);
      // Zero is not recorded: an absent key means "this exemption was not used", which is what the
      // payroll ledger reads a missing code as. Writing 0.00 would assert a measurement nobody made.
      if (used > 0) out[code] = round2((out[code] ?? 0) + used);
    }
  }
  return out;
}

function cappedLineTotal(sectionC: Tp3Catalogue['sectionC'], payload: Tp3Payload, code: string): number {
  const line = sectionC.find((l) => l.code === code);
  const stored = (payload.sectionC ?? {})[code];
  const amount = Number(stored?.amount ?? 0);
  if (line == null || line.subItems.length === 0) return amount;
  // ⚠️ NO SUB-LINES STORED ⇒ USE THE AMOUNT, NEVER A RECOMPUTED ZERO. `readGroup` above sets a
  // sub-lined item's `amount` to the SUM of its sub-lines and writes `subItems` only where one is
  // above zero, so a payload this codebase saved can never carry a non-zero `amount` here without the
  // sub-lines behind it. A hand-built or legacy payload can, and summing its absent keys would silently
  // erase the figure — which is how the first cut of this change turned a −400 keying error into +500
  // and hid it. There is nothing to apply a PER-SUB limit to in that shape, so the amount stands.
  if (stored?.subItems == null) return amount;
  return round2(
    line.subItems.reduce((sum, sub) => {
      const keyed = Number(stored.subItems?.[sub.code] ?? 0);
      const limit = sub.exemptionLimit;
      return sum + (limit == null ? keyed : Math.min(keyed, limit));
    }, 0),
  );
}

function mergeByCode<T extends { code: string }>(lists: readonly (readonly T[])[]): readonly T[] {
  const byCode = new Map<string, T>();
  for (const list of lists) for (const item of list) if (!byCode.has(item.code)) byCode.set(item.code, item);
  return [...byCode.values()];
}

const tp3Catalogues = new Map<string, Tp3Catalogue>();
/**
 * The Form TP3 of an assessment year: what a record for that year is entered, checked and printed with.
 *
 * `sectionC` — the previous employment's accumulated money lines (C1–C5). TP3's OWN, with no TP1 counterpart: they are
 * what makes the form fillable, because the stored (Y−K) is not invertible.
 * `sectionD` — THE SHARED RELIEF SCHEDULE of that year's TP1, the property `test/df35d60d-tp3-form.test.ts` pins.
 * `formCode` — the agency's own revision string, printed on the PDF. `maxEmployers` — how many previous employers the
 * printed form is RULED FOR (MY: two, A1/A2 and A3/A4).
 */
export function tp3CatalogueFor(assessmentYear: number): Tp3Catalogue {
  const all = tp3Packs(assessmentYear);
  if (!all.length) return { form: `tp3-${assessmentYear}`, edition: '', labels: 'items', formCode: 'TP3', sectionC: [], sectionD: [], maxEmployers: 0 };
  let merged = tp3Catalogues.get(all[0].form);
  if (!merged) {
    merged = { ...all[0], sectionC: mergeByCode(all.map((c) => c.sectionC)), sectionD: mergeByCode(all.map((c) => c.sectionD)) };
    tp3Catalogues.set(merged.form, merged);
  }
  return merged;
}

/** The form a STORED payload was entered on, whatever its assessment year: what it is shown, printed and read for the tax
 *  calculation with. Null for a payload that names no form, or one this build does not know. */
export function tp3CatalogueOf(payload: Tp3Payload | null | undefined): Tp3Catalogue | null {
  const year = /^tp3-(\d{4})$/.exec(String(payload?.form ?? ''))?.[1];
  if (year == null) return null;
  const catalogue = tp3CatalogueFor(Number(year));
  return catalogue.form === payload?.form ? catalogue : null;
}

/** The record's own form when it is NOT the form of its assessment year, else null: a record keyed before that year's
 *  form was available. It is shown on the form it was entered on; its Section D is never read as this year's lines. */
export function tp3OtherForm(payload: Tp3Payload | null | undefined, assessmentYear: number): Tp3Catalogue | null {
  const own = tp3CatalogueOf(payload);
  return own && own.form !== tp3CatalogueFor(assessmentYear).form ? own : null;
}

/** Does the record claim any relief in Section D? */
export const tp3SectionDHasMoney = (payload: Tp3Payload | null | undefined): boolean =>
  Object.values(payload?.sectionD ?? {}).some((item) => Number(item?.amount ?? 0) > 0);

/** Saving on this year's form replaces a record keyed on another year's form. Its reliefs have other item numbers there,
 *  so they are not carried over; whoever saves has to say they have entered them again (07fa93d7). */
export function assertOtherFormReplaced(stored: Tp3Payload | null | undefined, assessmentYear: number, confirmed: boolean | undefined): void {
  const other = tp3OtherForm(stored, assessmentYear);
  if (!other || confirmed === true || !tp3SectionDHasMoney(stored)) return;
  throw new Tp3Error(
    `This ${assessmentYear} record was entered on the ${other.form.slice(4)} form, and its Section D items have other numbers there. Enter Section D again on this form, then confirm that it replaces the earlier entries.`,
    'replacesOtherForm', undefined, { year: String(assessmentYear), form: other.form.slice(4), current: tp3CatalogueFor(assessmentYear).form.slice(4) },
  );
}

/**
 * The line number the TP3 prints against an item of its Section D — `c1` → 1, drawn as "D1".
 *
 * DERIVED FROM POSITION IN THE SCHEDULE, never from parsing the code: an item inserted into the
 * schedule renumbers both forms together, instead of only the one whose renderer somebody remembered.
 */
export function tp3LineNumber(sectionD: Tp3Catalogue['sectionD'], code: string): number | null {
  const i = sectionD.findIndex((x) => x.code === code);
  return i < 0 ? null : i + 1;
}

// ── Validation ──────────────────────────────────────────────────────────────────────────────────────

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Same ceiling core/tax-relief.ts applies to a TP1 total — a typo, not a tax policy. */
const TP3_MAX_AMOUNT = 10_000_000;
const NAME_MAX = 200;
const TIN_MAX = 40;
const REMARKS_MAX = 2000;
/**
 * The text limits the checks below apply, exported for the Excel import's Instructions sheet (board 5084d02e) so the
 * template states the limits these checks enforce rather than a second copy of them.
 */
export const TP3_TEXT_LIMITS = Object.freeze({ employerName: NAME_MAX, employerTin: TIN_MAX, remarks: REMARKS_MAX });

/** A ringgit figure as the import reports it beside a limit: grouped, two decimals (6,000.00). */
const rm = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function validateAmount(raw: unknown, label: string, cap?: number): number {
  if (raw == null || raw === '') return 0;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Tp3Error(`${label} must be a number.`, 'amountNotNumber', label);
  if (n < 0) throw new Tp3Error(`${label} must not be negative.`, 'amountNegative', label);
  const v = round2(n);
  if (v > TP3_MAX_AMOUNT) throw new Tp3Error(`${label} is implausibly large.`, 'amountTooLarge', label, { max: rm(TP3_MAX_AMOUNT) });
  // A sourced sub-limit the agency's own form prints. ADR-0008: an item with no printed cap is captured
  // and never blocked — we do not invent one to have something to check.
  if (cap != null && v > cap) {
    throw new Tp3Error(`${label} must not exceed its limit of RM ${cap.toFixed(2)}.`, 'overLimit', label, { limit: rm(cap) });
  }
  return v;
}

/** 1–12, or null. The form's DEDUCTION MONTH box; null is "left blank", never January. */
function validateMonth(raw: unknown): number | null {
  if (raw == null || raw === '') return null;
  const m = Math.trunc(Number(raw));
  if (!Number.isInteger(m) || m < 1 || m > 12) throw new Tp3Error('Deduction month must be between 1 and 12.', 'monthInvalid', 'deductionMonth');
  return m;
}

function validateYear(raw: unknown): number {
  const y = Math.trunc(Number(raw));
  if (!Number.isInteger(y) || y < 2000 || y > 2100) throw new Tp3Error('Assessment year must be between 2000 and 2100.', 'yearInvalid', 'assessmentYear');
  return y;
}

/**
 * Section A. Blank pairs are DROPPED, not stored as empty employers — an absent box asserts nothing, and
 * a row of `{name: '', tin: ''}` would print an empty-named employer onto a statutory form.
 *
 * A TIN with no name is a REFUSAL rather than a silent drop: it is the one combination that means the
 * operator keyed something and it did not land.
 *
 * MORE THAN THE FORM IS RULED FOR IS ALSO A REFUSAL, quoting the form's own footnote. Silently keeping
 * the first two would print a TP3 that omits an employer nobody was told about.
 */
function validateEmployers(raw: unknown, maxEmployers: number): Tp3PreviousEmployer[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: Tp3PreviousEmployer[] = [];
  for (const [i, e] of list.entries()) {
    const src = (e ?? {}) as { name?: unknown; tin?: unknown };
    const name = String(src.name ?? '').trim();
    const tin = String(src.tin ?? '').trim();
    if (name === '' && tin === '') continue;
    if (name === '') throw new Tp3Error(`Previous employer ${i + 1} has a tax reference number but no name.`, 'employerTinNoName', `employer${i + 1}Name`, { n: i + 1 });
    if (name.length > NAME_MAX) throw new Tp3Error(`Previous employer ${i + 1}'s name is too long.`, 'employerNameTooLong', `employer${i + 1}Name`, { n: i + 1, max: NAME_MAX });
    if (tin.length > TIN_MAX) throw new Tp3Error(`Previous employer ${i + 1}'s tax reference number is too long.`, 'employerTinTooLong', `employer${i + 1}Tin`, { n: i + 1, max: TIN_MAX });
    out.push({ name, tin: tin === '' ? null : tin });
  }
  if (out.length > maxEmployers) {
    throw new Tp3Error(
      `Form TP3 is ruled for ${maxEmployers} previous employers. The form's own note says to use an additional attachment for the next employment.`,
      'tooManyEmployers',
      undefined,
      { max: maxEmployers },
    );
  }
  return out;
}

type RawGroup = Record<string, { amount?: unknown; subItems?: Record<string, unknown> } | undefined>;

/**
 * Read one lettered/numbered group against its catalogue definition. IDENTICAL in shape and in rules to
 * `validateCatalogueCategories` in core/tax-relief.ts, deliberately: Section D is the same taxonomy, so
 * a figure that would be refused on a TP1 is refused here, and an item's amount is ALWAYS the server's
 * sum of its sub-lines. The client never sends a total, at any level.
 */
function readGroup(
  defs: readonly { code: string; limit?: number | null; perSubLimit?: boolean; subItems: readonly { code: string; limit?: number | null }[] }[],
  source: RawGroup,
  prefix: string,
): { out: Record<string, Tp1ItemAmounts>; total: number } {
  const out: Record<string, Tp1ItemAmounts> = {};
  let total = 0;
  for (const def of defs) {
    const entry = source[def.code] ?? {};
    const label = `${prefix}${def.code.replace(/^c/, '').toUpperCase()}`;
    let amount: number;
    let subItems: Record<string, number> | undefined;
    if (def.subItems.length > 0) {
      const subs: Record<string, number> = {};
      let sum = 0;
      for (const sub of def.subItems) {
        const v = validateAmount((entry.subItems ?? {})[sub.code], `${label}(${sub.code})`, sub.limit ?? undefined);
        if (v > 0) subs[sub.code] = v;
        sum += v;
      }
      amount = round2(sum);
      if (Object.keys(subs).length > 0) subItems = subs;
    } else {
      amount = validateAmount(entry.amount, label);
    }
    // The group ANNUAL LIMIT column. A `perSubLimit` item (the two house-price bands) has none:
    // the form gives each band its own limit AND its own accumulated box, so they are two claims.
    if (def.limit != null && !def.perSubLimit && amount > def.limit) {
      throw new Tp3Error(`${label} must not exceed its annual limit of RM ${def.limit.toFixed(2)}.`, 'overAnnualLimit', label, { limit: rm(def.limit) });
    }
    out[def.code] = subItems ? { amount, subItems } : { amount };
    total = round2(total + amount);
  }
  return { out, total };
}

/** What a caller hands `saveTp3`. Every figure is a box on the paper form; nothing is a total. */
export type Tp3WriteInput = {
  /** Admin-only, and required: HR keys this ON BEHALF OF somebody. */
  personId: string;
  assessmentYear: number;
  /** The form the boxes were keyed on (`tp3-2027`), as the screen or the import file names it. When given it must be the
   *  assessment year's own form: the same item code can be another relief on another year's form (07fa93d7). */
  form?: string;
  /** The person saving has entered Section D again and confirms that it replaces a record keyed on another year's form. */
  replacesOtherForm?: boolean;
  deductionMonth?: number | null;
  previousEmployers?: unknown;
  sectionC?: RawGroup;
  sectionD?: RawGroup;
  declarationAccepted?: boolean;
  remarks?: unknown;
};

function readRemarks(raw: unknown): string | null {
  if (raw == null || String(raw).trim() === '') return null;
  const r = String(raw).trim();
  if (r.length > REMARKS_MAX) throw new Tp3Error(`Remarks must be at most ${REMARKS_MAX} characters.`, 'remarksTooLong', 'remarks', { max: REMARKS_MAX });
  return r;
}

// ── The derived accumulator seed — the bridge, and it is read-only ──────────────────────────────────

/**
 * The PCB accumulator seed, computed from the form's own boxes.
 *
 * ⚠️ THE ONE PLACE THE SECTION-LINE → PAYROLL-COLUMN MAPPING EXISTS (item 1bb09a73). The reconciliation
 * strip on the TP3 screen prints it, `saveTp3` writes it into `employee_statutory_my`, and the payroll
 * pre-processing gate re-derives it to decide whether a run is about to drop a declared figure. One
 * function, three readers: the figure the operator is shown is the figure the PCB calculation uses.
 * A second transcription of these four lines is the competing source of truth CLAUDE.md §1 forbids.
 *
 * ⚠️ READ OFF THE FORM'S OWN DEFINITION, NEVER GUESSED FROM THE COLUMN NAMES. Every line below is named
 * by `MY_TP3_2026_SECTION_C` (the 2027 form has the same five lines) in `localization/my/statutory-tables.ts` (C1 "is LHDN's Y before anything is
 * taken off it"; C3 "is LHDN's K"; C4(i) "Total Zakat", and its comment says why it is NOT the TP1's
 * rebate line; C5 "is LHDN's X", excluding CP38) and printed in those words on the form itself
 * (`messages/*.json` → `taxRelief.tp3.money`). C4(ii) — the Umrah / religious-travel departure levy — is
 * a RELIEF and not zakat, so it is deliberately not part of Z.
 *
 * The arithmetic is LHDN's own, and it is the arithmetic that could not be run backwards:
 *
 *     netRemuneration (∑(Y − K)) = C1 + Σ max(C2ₖ − limitₖ, 0) − C3
 *     epfClaimed      (K)        = C3
 *     pcbPaid         (X)        = C5          (the form's own "excluding CP38")
 *     zakatPaid       (Z)        = C4(i)
 *
 * ═══ r350 — ΣC2 IS ADDED, NOT SUBTRACTED, AND THE REPORTER WAS RIGHT FIVE TIMES RUNNING ═══
 *
 * This line read `C1 − ΣC2 − C3` from item 1bb09a73 until r350. It was wrong, it understated every
 * TP3 employee's chargeable income by the whole of their exempt allowances, and it therefore
 * UNDER-DEDUCTED their MTD every month. The premise it rested on — "C1 is GROSS, so the exempt money is
 * in C1 and must come off" — was an ASSUMPTION about C1 that nobody had read off the form. r348 went
 * further and told the reporter their contest was mistaken ON THAT ASSUMPTION. It was not.
 *
 * WHAT THE FORM ITSELF SAYS. `bm-borang-tp3-2026.pdf` and `Borang_TP_3_2023.pdf`, BAHAGIAN C, identical
 * wording in both editions:
 *
 *     C1  "Jumlah saraan kasar bulanan dan saraan tambahan termasuk elaun / perkuisit /
 *          pemberian / Manfaat YANG DIKENAKAN CUKAI"          ← subject to tax
 *     C2  "Jumlah elaun/perkuisit/pemberian/manfaat YANG DIKECUALIKAN CUKAI"   ← exempt from tax
 *
 * C1 carries ONLY the taxable items. The exempt allowances were never in it, so subtracting them
 * removed money that was not there. This settles the UNKNOWN written down in the
 * `MY_TP3_2026_SECTION_C` header in localization/my/statutory-tables.ts, which said only the
 * `Nota Penerangan Borang TP3` could decide it — the form decides it, and the notes are still 404.
 *
 * FOUR MORE SOURCES AGREE, so this is not one reading of one caption:
 *   · the specification's OWN WORKED EXAMPLE, printed page 21 — normal 5,000 + car 800 + meal 300
 *     (exempt) + childcare 250 (exempt) = 6,350, and "To determine MTD amount, taxable income as
 *     follow: … Total taxable remuneration : RM5,800". The exempt items are simply not in it;
 *   · printed page 20 item 9 — "MTD is to be deducted from the employee's TAXABLE REMUNERATION ONLY.
 *     All the tax exemption … shall be EXCLUDED FROM THE REMUNERATION for MTD purposes. Any amount
 *     exceed the restricted amount shall be taxable.";
 *   · Form C.P.8A (EA) Pin. 2023 — Section B is headed "(EXCLUDING Tax Exempt Allowances / Perquisites
 *     / Gifts / Benefits)" and the exempt total gets its own Section F. Same architecture;
 *   · our OWN current-employment path already works this way (localization/my/reports.ts:1084-1091):
 *     the exempt portion is a memo line off the PCB exemption ledger, never a second subtraction.
 *
 * SO THE EXCESS IS ADDED. Anything above a sub-line's limit is taxable (page 20 item 9) and is
 * therefore NOT in C1, because C1 holds only taxable pay. `excessTotal` is that part and nothing else;
 * the within-limit part is genuinely exempt and contributes zero. The reporter's two worked examples,
 * now pinned in test/20837372-tp3-section-c-limits.test.ts:
 *
 *     C1 60,000, C2(i) 3,600 (limit 6,000), C3 4,000  →  60,000 + 0     − 4,000 = 56,000
 *     C1 60,000, C2(i) 7,000 (limit 6,000), C3 4,000  →  60,000 + 1,000 − 4,000 = 57,000
 *
 * NEGATIVE IS RETURNED AS NEGATIVE, not clamped to zero. A negative (Y − K) now means the EPF box alone
 * exceeds C1 plus any taxable excess, which is a keying error the operator must see — clamping it would
 * hide the one thing this function exists to surface.
 */
export type Tp3AccumulatorSeed = {
  netRemuneration: number;
  epfClaimed: number;
  pcbPaid: number;
  zakatPaid: number;
  /**
   * ∑LP — the total of SECTION D, the reliefs already claimed through the previous employer.
   *
   * ⚠️ ADDED BY ITEM 20837372, AND IT IS THE FOURTH OF THE FOUR VARIABLES THE SPECIFICATION NAMES.
   * Printed page 22 of `spesifikasi-kaedah-pengiraan-berkomputer-pcb-2026.pdf`, item 10, verbatim: "The
   * information amount from the TP3 Form shall be treated in the formula as variable (Y–K*), X, Z and
   * ∑LP." Until this round only the first three existed here and Section D reached nothing at all.
   *
   * SUMMED FROM THE ITEM AMOUNTS, never from a client total: `readGroup` already made each item's
   * `amount` the server's own sum of its sub-lines and already refused anything over that item's
   * printed annual limit, so this total cannot exceed what Section D is allowed to carry.
   */
  lpDeclared: number;
  /**
   * ΣC2 AS IT COUNTS — each sub-line held to its own statutory limit (item 20837372). This is the
   * figure `netRemuneration` is struck against; `exemptEntered` below is what the operator keyed.
   */
  exemptTotal: number;
  /** ΣC2 exactly as keyed, so the form can print what was entered beside what counts. */
  exemptEntered: number;
  /**
   * ΣC2's TAXABLE EXCESS — Σ max(keyed − limit, 0) over the sub-lines that HAVE a sourced limit (r350).
   *
   * This is the only part of Section C2 that reaches `netRemuneration`, and it is ADDED to C1, not
   * subtracted from it. See the arithmetic note on `deriveAccumulatorSeed` below for why.
   */
  excessTotal: number;
  /**
   * ΣC2 SPLIT BY PCB EXEMPTION CODE — how much of each ANNUAL, PER-EMPLOYEE exemption cap the previous
   * employer already spent (item 1785b766). `{}` when the form claims no mapped exemption.
   *
   * ⚠️ IT IS THE OPENING BALANCE OF A LEDGER, NOT A REPORTING FIGURE. `core/payroll.ts` seeds
   * `priorUsed` from it under the SAME `tp3Applies = tp3Year === pYear` gate as the other five columns,
   * and `roomFor(code, cap) = cap − priorUsed[code] − exemptionUsed[code]` then hands this employer's
   * pay items only the REMAINING headroom. Before this existed the TP3 contributed nothing to that
   * ledger and a mid-year joiner was handed a second full set of annual exemptions.
   *
   * ⚠️ IT MUST NOT REACH THE EA FORM. `localization/my/reports.ts` builds the EA's exempt-allowances
   * figure by replaying THIS employer's payslips' `statutory.exemptionUsed`, and that is correct: the EA
   * reports what this employer paid. The previous employer's exempt money belongs on THEIR EA, and
   * adding it to ours would overstate our own. Nothing in the reports path reads this field.
   */
  exemptionUsed: Record<string, number>;
  /**
   * C3 held to the EPF relief cap — LHDN's K, which the specification DEFINES as capped. `epfClaimed`
   * above is the raw box, and it stays raw because the form prints it.
   */
  epfAllowable: number;
  /** C1 — the gross before anything comes off it. */
  gross: number;
};

/** The limits a record's Section C counts to: those of its ASSESSMENT YEAR, whatever form it was entered on. The lines
 *  C1 to C5 are the same on every form so far, and a limit belongs to the year of the income. */
const sectionCLimits = (assessmentYear: number) => tp3CatalogueFor(assessmentYear).sectionC;

export function deriveAccumulatorSeed(payload: Tp3Payload | null | undefined, assessmentYear: number): Tp3AccumulatorSeed | null {
  // 07fa93d7 — the LINES are read with the form the record names; the LIMITS are its assessment year's.
  const catalogue = tp3CatalogueOf(payload);
  if (!payload || !catalogue) return null;
  const limits = sectionCLimits(assessmentYear);
  const c = payload.sectionC ?? {};
  const gross = Number(c.c1?.amount ?? 0);
  // ⚠️ CAPPED, AND THIS IS THE ITEM (20837372). Until this round both lines below went into
  // `netRemuneration` exactly as keyed, so a box over its statutory limit reduced taxable pay by the
  // whole of itself. The specification's printed page 20 item 9 says the opposite of that: "Any amount
  // exceed the restricted amount shall be taxable." See the note on `tp3ExemptionOverLimits` for why
  // the earlier reading of this file was wrong.
  const exemptEntered = Number(c.c2?.amount ?? 0);
  const exemptTotal = cappedLineTotal(limits, payload, 'c2');
  const excessTotal = excessLineTotal(limits, payload, 'c2');
  // Item 1785b766 — the same capped money as `exemptTotal`, split by the exemption code each sub-line
  // draws on, so this employer's ledger opens where the previous employer left it. See the accessor.
  const exemptionUsed = exemptionUsedByCode(limits, payload);
  const epfClaimed = Number(c.c3?.amount ?? 0);
  const epfCap = tp3EpfReliefCap(assessmentYear);
  const epfAllowable = epfCap == null ? epfClaimed : Math.min(epfClaimed, epfCap);
  const pcbPaid = Number(c.c5?.amount ?? 0);
  const zakatPaid = Number(c.c4?.subItems?.i ?? 0);
  // ∑LP — Section D, item 20837372. OVER THE CATALOGUE, not over the payload's own keys: a stored
  // payload written before an item left the schedule would otherwise keep contributing to a statutory
  // deduction through a line the form no longer has. The record's own form is the array the save validated
  // against, so what is summed here is exactly what the screen showed and the form printed.
  const lpDeclared = round2(
    catalogue.sectionD.reduce((sum, item) => sum + Number((payload.sectionD ?? {})[item.code]?.amount ?? 0), 0),
  );
  return {
    gross,
    exemptTotal,
    exemptEntered,
    excessTotal,
    exemptionUsed,
    epfClaimed,
    epfAllowable,
    pcbPaid,
    zakatPaid,
    lpDeclared,
    // ∑(Y−K) IS STRUCK AGAINST THE ALLOWABLE FIGURES, NOT THE KEYED ONES. K is defined as capped, so
    // (Y−K) must subtract the capped K — `core/payroll.ts` already caps K itself, and until this round
    // the two disagreed about the same box: on the one production form C3 was 8,979 against a 4,000
    // cap, so K was 4,000 while this subtracted 8,979 and understated accumulated pay by 4,979.
    netRemuneration: round2(gross + excessTotal - epfAllowable),
  };
}

/**
 * The C2 sub-lines whose keyed figure is ABOVE the statutory exemption limit for that line (item
 * 20837372). Empty when every box is within its limit, or when no limit is sourced for it.
 *
 * ⚠️ IT REPORTS; IT NEVER REFUSES. TP3 Section C prints ONE money column and no limit column (verified
 * on the agency's own Exhibit 2, printed page 39, and on the standalone `bm-borang-tp3-2026.pdf`), so
 * ADR-0008's "an item with no printed cap is captured and never blocked" decides the INPUT: the form
 * stores exactly what the operator keyed, and this function's job is to tell them when a box looks
 * wrong. That is unchanged.
 *
 * ⚠️⚠️ THIS COMMENT HAS BEEN WRONG TWICE AND BOTH VERSIONS ARE RECORDED RATHER THAN DELETED.
 *
 * (1) Before r345 it argued the excess needed no treatment at all, because it "is therefore already
 *     sitting in C1 as taxable pay by the time the form is filled in".
 * (2) r345 replaced that with "C1 is GROSS … so the excess is in C1 either way", and had the capping
 *     SUBTRACT less from C1.
 *
 * Both rested on the same unread assumption about what C1 contains. C1 contains only the TAXABLE items
 * — the form says so in its own caption, "…YANG DIKENAKAN CUKAI" — so the excess is NOT in C1 and
 * cannot be reached by subtracting less. r350 adds it: `deriveAccumulatorSeed` now computes
 * `C1 + Σ max(keyed − limit, 0) − C3`. The full evidence is on that function.
 *
 * ⚠️ AN OVER-LIMIT BOX IS NO LONGER A KEYING ERROR. This function used to end by saying a figure over
 * the limit "usually means the FORM was filled wrong". It does not. The previous employer is entitled
 * to pay more than the exempt limit; the part above it is simply taxable, and from r350 it IS taxed.
 * This still reports — the operator should see which boxes are over and by how much — but the warning
 * now explains a tax consequence rather than accusing the form of being mis-keyed.
 */
export type Tp3ExemptionOverLimit = {
  /** 'c2' — the Section C line. */
  code: string;
  /** 'i' | 'ii' | 'iv' — the roman sub-line the form prints. */
  subCode: string;
  amount: number;
  limit: number;
  /** amount − limit, the figure to name in the warning. */
  excess: number;
};

export function tp3ExemptionOverLimits(payload: Tp3Payload | null | undefined, assessmentYear: number): Tp3ExemptionOverLimit[] {
  if (!payload || !tp3CatalogueOf(payload)) return [];
  const out: Tp3ExemptionOverLimit[] = [];
  for (const line of sectionCLimits(assessmentYear)) {
    const stored = (payload.sectionC ?? {})[line.code];
    for (const sub of line.subItems) {
      const limit = sub.exemptionLimit;
      if (limit == null) continue; // no sourced limit — nothing to compare against, and none is invented
      const amount = Number(stored?.subItems?.[sub.code] ?? 0);
      if (amount > limit) out.push({ code: line.code, subCode: sub.code, amount, limit, excess: round2(amount - limit) });
    }
  }
  return out;
}

// ── Reads ───────────────────────────────────────────────────────────────────────────────────────────

export type Tp3Record = {
  id: string;
  personId: string;
  assessmentYear: number;
  deductionMonth: number | null;
  previousEmployers: Tp3PreviousEmployer[];
  payload: Tp3Payload | null;
  declaredAt: Date | null;
  remarks: string | null;
  updatedAt: Date;
};

function requireAdminTarget(ctx: SessionContext, personId: string | null | undefined): string {
  if (!isAdmin(ctx)) throw new Tp3Error('Only an administrator can maintain a TP3 record.', 'notAdmin');
  const id = personId ?? null;
  if (!id) throw new Tp3Error('No employee selected.', 'employeeNotFound', 'employeeId');
  return id;
}

/**
 * ONE person's TP3 for ONE assessment year, or null.
 *
 * Reachable by the employee for their OWN row (RLS is `app.can_see_person`), which is why this takes no
 * admin check: the database decides who a row is visible to, and a self-read of one's own TP3 is exactly
 * what `/me` would need. Writes are admin-only in both places.
 */
export function getTp3ForPersonYear(
  ctx: SessionContext,
  p: { personId: string; assessmentYear: number },
): Promise<Tp3Record | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select()
      .from(employeeTp3)
      .where(and(eq(employeeTp3.personId, p.personId), eq(employeeTp3.assessmentYear, p.assessmentYear)))
      .limit(1);
    return row ? toRecord(row) : null;
  });
}

type Row = typeof employeeTp3.$inferSelect;
const toRecord = (r: Row): Tp3Record => ({
  id: r.id,
  personId: r.personId,
  assessmentYear: r.assessmentYear,
  deductionMonth: r.deductionMonth,
  previousEmployers: r.previousEmployers ?? [],
  payload: r.payload,
  declaredAt: r.declaredAt,
  remarks: r.remarks,
  updatedAt: r.updatedAt,
});

/**
 * Every assessment year this person has a TP3 record for, newest first.
 *
 * ORDERED IN THE QUERY. An asserted array from a query needs an ORDER BY (CLAUDE.md §8), and "the years
 * with a record" is read straight into a selector.
 */
export function listTp3YearsForPerson(ctx: SessionContext, p: { personId: string }): Promise<number[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({ y: employeeTp3.assessmentYear })
      .from(employeeTp3)
      .where(eq(employeeTp3.personId, p.personId))
      .orderBy(employeeTp3.assessmentYear);
    return rows.map((r) => r.y).sort((a, b) => b - a);
  });
}

/**
 * The B1–B3 identity the form prints, and the five stored MONEY columns the screen reconciles
 * against. ONE read rather than two, because the screen always wants both together.
 *
 * ⚠️ THE STORED COLUMNS ARE RETURNED AS-READ. They are the PCB kernel's input, and since item 1bb09a73
 * `saveTp3` PROJECTS this form's Section C onto them (see the file header) — so the strip that renders
 * this now shows, for the form's own year, what the tax calculation will actually use. It still reads
 * them rather than re-deriving them, which is what makes a later hand edit visible instead of hidden.
 */
export type Tp3Identity = {
  employee: { name: string; idNumber: string | null; tin: string | null };
  stored: {
    tp3Year: number | null;
    netRemuneration: number | null;
    epfClaimed: number | null;
    pcbPaid: number | null;
    zakatPaid: number | null;
    /** ∑LP — Section D's projection (item 20837372). Null = none recorded, which the kernel reads as 0. */
    lp: number | null;
  };
};

export function getTp3Identity(ctx: SessionContext, p: { personId: string }, ownOnly=false): Promise<Tp3Identity> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        name: person.fullName,
        ic: employeeStatutoryMy.icNumber,
        passport: employeeStatutoryMy.passportNumber,
        tin: employeeStatutoryMy.taxNumber,
        tp3Year: employeeStatutoryMy.tp3Year,
        net: employeeStatutoryMy.tp3NetRemuneration,
        epf: employeeStatutoryMy.tp3EpfClaimed,
        pcb: employeeStatutoryMy.tp3PcbPaid,
        zakat: employeeStatutoryMy.tp3ZakatPaid,
        lp: employeeStatutoryMy.tp3Lp,
      })
      .from(person)
      .leftJoin(employeeStatutoryMy, eq(employeeStatutoryMy.personId, person.id))
      .where(and(eq(person.id, p.personId),ownOnly?sql`app.principal_snapshot_current() AND app.is_self_person(${person.id})`:undefined))
      .limit(1);
    const num = (v: string | null | undefined) => (v == null ? null : Number(v));
    return {
      employee: {
        name: row?.name ?? '',
        // IC first, passport second — the form's own box is "Identity Card/Passport Number", and a
        // Malaysian is identified by the IC. Null when neither is on file: the printed box stays blank,
        // because an absent box asserts nothing and an invented identity number is not an option.
        idNumber: row?.ic ?? row?.passport ?? null,
        tin: row?.tin ?? null,
      },
      stored: {
        tp3Year: row?.tp3Year ?? null,
        netRemuneration: num(row?.net),
        epfClaimed: num(row?.epf),
        pcbPaid: num(row?.pcb),
        zakatPaid: num(row?.zakat),
        lp: num(row?.lp),
      },
    };
  });
}

// ── The write ───────────────────────────────────────────────────────────────────────────────────────

/**
 * What the save did to the figures the payroll run reads — SIX since item 1785b766 added the per-code
 * exemption ledger's opening balance. Returned so the caller can SAY so: a
 * projection that quietly did not happen is the defect this item exists to remove, one level up.
 */
export type Tp3SeedOutcome =
  /** The six projected columns and `tp3_year` now hold this form's figures. */
  | { applied: true; seed: Tp3AccumulatorSeed }
  /** A LATER assessment year holds the columns; this form is recorded and the columns are untouched. */
  | { applied: false; reason: 'laterYearHoldsColumns'; heldBy: number }
  /** The person has no `employee_statutory_my` row, and this form asserts no money to put in one. */
  | { applied: false; reason: 'noStatutoryProfile' };

/**
 * `employee_statutory_my` is UNIQUE ON `person_id` (`employee_statutory_my_person_uq`), so the projected
 * figures are a PERSON-level fact and always have been — `core/payroll.ts` joins
 * employment → person → this row, and a person holding two concurrent employments already seeds both
 * runs from the one row. This projection inherits that grain and changes nothing about it; it is stated
 * here because writing the columns from a person-keyed form makes it look like a new decision. It is
 * not, and a per-employment previous-employment balance would need a new column before it could be one.
 */
/**
 * Re-derive every stored TP3 projection from the form it came from (item 20837372, r342).
 *
 * ⚠️ WHY A RESYNC IS OWED AT ALL. `employee_statutory_my`'s TP3 columns are a PROJECTION, written
 * only when the form is saved. r342 changed the arithmetic that produces them — Section C is now
 * counted to its statutory limits — so every row stored before this round holds a figure derived by the
 * old rule and will keep seeding PCB with it until somebody re-saves that form. On the reporter's
 * system that is one row, and it is wrong by RM4,979.
 *
 * ⚠️ IT REUSES `projectSeedOntoStatutory`, WHICH IS THE POINT. A script that wrote the six columns
 * itself would be a second author of the same projection, and the two would drift the first time one of
 * them changed. This walks the forms and hands each freshly-derived seed to the SAME function the save
 * path uses, so the resynced row is byte-identical to what a re-save would have produced — including
 * the `laterYearHoldsColumns` refusal and the missing-profile refusal, which are reported, not
 * overridden.
 *
 * Returns one outcome per form so the caller can print what moved and what did not. CLAUDE.md §6:
 * `deploy.sh` runs migrations, not scripts — this must be run on the box and its rows verified.
 */
export async function resyncTp3Projections(
  ctx: SessionContext,
  opts: { dryRun?: boolean } = {},
): Promise<{ personId: string; assessmentYear: number; before: number | null; after: number; outcome: Tp3SeedOutcome }[]> {
  ctx=captureStatutorySourceContext(ctx);opts=structuredClone(opts);
  return withTenant(ctx, async (tx) => {
    if(!opts.dryRun)await lockStatutorySourceTx(tx,ctx);
    const forms = await tx
      .select({ personId: employeeTp3.personId, assessmentYear: employeeTp3.assessmentYear, payload: employeeTp3.payload })
      .from(employeeTp3)
      .orderBy(employeeTp3.personId, employeeTp3.assessmentYear);
    const out: { personId: string; assessmentYear: number; before: number | null; after: number; outcome: Tp3SeedOutcome }[] = [];
    for (const f of forms) {
      const seed = deriveAccumulatorSeed(f.payload as Tp3Payload | null, f.assessmentYear);
      if (seed == null) continue;
      const [stat] = await tx
        .select({ net: employeeStatutoryMy.tp3NetRemuneration })
        .from(employeeStatutoryMy)
        .where(eq(employeeStatutoryMy.personId, f.personId))
        .limit(1);
      const before = stat?.net == null ? null : Number(stat.net);
      const outcome = opts.dryRun
        ? ({ applied: false, reason: 'dryRun' } as unknown as Tp3SeedOutcome)
        : await projectSeedOntoStatutory(tx, ctx, { personId: f.personId, assessmentYear: f.assessmentYear, seed });
      out.push({ personId: f.personId, assessmentYear: f.assessmentYear, before, after: seed.netRemuneration, outcome });
    }
    return out;
  });
}

/** 124a979e — did the TP3 projection's figures change (numbers compared as numbers, the ledger as sorted JSON)? */
function tp3ProjectionMoved(before: Record<string, unknown>, after: Record<string, unknown>): boolean {
  const norm = (v: unknown): string => {
    if (v == null) return 'null';
    if (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))) return String(Number(v));
    if (typeof v === 'object') return JSON.stringify(Object.fromEntries(Object.entries(v as object).sort(([a], [b]) => a.localeCompare(b))));
    return String(v);
  };
  return Object.keys(after).some((k) => norm(before[k]) !== norm(after[k]));
}
/** 124a979e — mark the person's processed runs (not closed) in these assessment years, category Tax settings. One
 * mark covering the earliest to the latest year. Lazy import through the pack facade: the payroll kernel reads this module. */
async function markTp3YearsTx(tx: Tx, ctx: SessionContext, personId: string, years: readonly number[]) {
  const valid = years.filter((y) => Number.isInteger(y) && y > 1900 && y < 3000);
  if (!valid.length) return;
  const { markRunsAffectedByEmploymentChangeTx } = await import('../packs/payroll/service');
  await markRunsAffectedByEmploymentChangeTx(tx, ctx, {
    personId, category: 'tax_profile', from: `${Math.min(...valid)}-01-01`, until: `${Math.max(...valid) + 1}-01-01`,
  });
}

async function projectSeedOntoStatutory(
  tx: Tx,
  ctx: SessionContext,
  p: { personId: string; assessmentYear: number; seed: Tp3AccumulatorSeed },
  selfDraftId?:string,
): Promise<Tp3SeedOutcome> {
  const [stat] = await tx
    .select({
      id: employeeStatutoryMy.id,
      tp3Year: employeeStatutoryMy.tp3Year,
      net: employeeStatutoryMy.tp3NetRemuneration,
      epf: employeeStatutoryMy.tp3EpfClaimed,
      pcb: employeeStatutoryMy.tp3PcbPaid,
      zakat: employeeStatutoryMy.tp3ZakatPaid,
      lp: employeeStatutoryMy.tp3Lp,
      exemptionUsed: employeeStatutoryMy.tp3ExemptionUsed,
    })
    .from(employeeStatutoryMy)
    .where(eq(employeeStatutoryMy.personId, p.personId))
    .limit(1).for('update');

  // NO ROW TO PROJECT INTO. Refusing (and rolling the form back with it) rather than creating a bare one:
  // an `employee_statutory_my` row is what `preProcessChecksTx` reads as "this employee HAS a statutory
  // profile", so inserting an empty one here would silence a real readiness warning on the payroll run.
  // A form whose money cannot reach the calculation must not save quietly — that is the whole defect.
  throwIfNowhereToLand(stat, p.seed);
  if (!stat) {
    if(selfDraftId)await tx.execute(sql`select app.my_tp3_projection(${selfDraftId}::uuid,NULL::jsonb)`);
    return { applied: false, reason: 'noStatutoryProfile' };
  }

  // A LATER year holds the columns. See the file header: demoting `tp3_year` is a statutory regression
  // with no error message, so the form is kept and the projection is REPORTED as not applied.
  if (stat.tp3Year != null && stat.tp3Year > p.assessmentYear) {
    if(selfDraftId)await tx.execute(sql`select app.my_tp3_projection(${selfDraftId}::uuid,NULL::jsonb)`);
    return { applied: false, reason: 'laterYearHoldsColumns', heldBy: stat.tp3Year };
  }

  const money = (n: number) => n.toFixed(2);
  const after = {
    tp3Year: p.assessmentYear,
    tp3NetRemuneration: money(p.seed.netRemuneration),
    tp3EpfClaimed: money(p.seed.epfClaimed),
    tp3PcbPaid: money(p.seed.pcbPaid),
    tp3ZakatPaid: money(p.seed.zakatPaid),
    // ∑LP — Section D (item 20837372). Written in the SAME statement as the other four and governed by
    // the SAME `tp3_year`, so they can never describe different forms.
    tp3Lp: money(p.seed.lpDeclared),
    // ── THE PER-CODE EXEMPTION LEDGER'S OPENING BALANCE (item 1785b766) ─────────────────────────────
    //
    // SIXTH, IN THE SAME STATEMENT, UNDER THE SAME `tp3_year`, for the reason the ∑LP comment above
    // gives: six figures describing one form must be written once or they can describe two.
    //
    // ⚠️ AND THIS IS WHY POINTS 5, 9 AND 10 OF THE REPORTER'S EXPECTED FUNCTION NEED NO MECHANISM.
    // "Amending the form recalculates", "reprocessing must not double-count" and "a cancelled form stops
    // counting" all fall out of the SHAPE of this write and are not implemented anywhere:
    //
    //   · there is exactly ONE `employee_tp3` row per person per year (`employee_tp3_person_year_uq`), so
    //     there is one payload to derive from and no history to sum;
    //   · this column is DERIVED from that payload and REWRITTEN WHOLE on every save. It is not a ledger
    //     that is appended to, so amending C2(i) from 2,000 to 2,500 REPLACES 2,000 with 2,500 — it can
    //     never accumulate to 4,500. `test/1785b766-tp3-exemption-headroom.test.ts` pins that number;
    //   · a payroll run READS this column and writes nothing back to it, so running the same month five
    //     times consumes the previous employer's exemption exactly once;
    //   · deleting the form clears it through `clearProjectionForYear`, by the same single path.
    //
    // A future reader looking for a reconciliation or de-duplication step should stop here: adding one
    // would be a second author of a derived figure, which is the drift this whole item exists to remove.
    //
    // EMPTY ⇒ NULL, not `{}`. "No mapped exemption on this form" and "no form" must read identically in
    // `core/payroll.ts`, and null is what the column already means everywhere else.
    tp3ExemptionUsed: Object.keys(p.seed.exemptionUsed).length ? p.seed.exemptionUsed : null,
  };
  if(selfDraftId)await tx.execute(sql`select app.my_tp3_projection(${selfDraftId}::uuid,${JSON.stringify(after)}::jsonb)`);
  else await tx
    .update(employeeStatutoryMy)
    .set({ ...after, updatedAt: new Date() })
    .where(eq(employeeStatutoryMy.id, stat.id));
  // 124a979e — the previous-employer opening balances seed PCB for the whole assessment year: when the projection
  // moved, mark the person's processed runs in that year (and in the year it displaced, when the columns held an
  // earlier one). A re-save that projects the same figures (and resyncTp3Projections over unchanged forms) marks nothing.
  const projected = { tp3Year: stat.tp3Year, tp3NetRemuneration: stat.net, tp3EpfClaimed: stat.epf, tp3PcbPaid: stat.pcb,
    tp3ZakatPaid: stat.zakat, tp3Lp: stat.lp, tp3ExemptionUsed: stat.exemptionUsed };
  if (tp3ProjectionMoved(projected, after)) {
    await markTp3YearsTx(tx, ctx, p.personId, [p.assessmentYear, ...(stat.tp3Year != null ? [stat.tp3Year] : [])]);
  }

  // THE SAME EVENT TYPE THE HAND PATH EMITS (`setTp3ProfileMY`), on the same aggregate, so an auditor
  // reconstructing the opening balances that seeded a PCB figure reads ONE stream and does not have to
  // know which screen moved them. `source` is what distinguishes the two.
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'employee-statutory',
    aggregateId: stat.id,
    eventType: 'employee.tp3.updated',
    actor: actorOf(ctx),
    subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, p.personId),
    payload: {
      personId: p.personId,
      source: 'tp3-form',
      assessmentYear: p.assessmentYear,
      before: {
        tp3Year: stat.tp3Year,
        tp3NetRemuneration: stat.net,
        tp3EpfClaimed: stat.epf,
        tp3PcbPaid: stat.pcb,
        tp3ZakatPaid: stat.zakat,
        tp3Lp: stat.lp,
        tp3ExemptionUsed: stat.exemptionUsed,
      },
      after,
    },
  });
  return { applied: true, seed: p.seed };
}

/**
 * Withdraw the projection this year's form put onto the statutory row. See `deleteTp3`'s header for why
 * the year equality is the test for "these figures came from that form", and why a different year is
 * left alone.
 */
async function clearProjectionForYear(
  tx: Tx,
  ctx: SessionContext,
  p: { personId: string; assessmentYear: number },
): Promise<void> {
  const [stat] = await tx
    .select({
      id: employeeStatutoryMy.id,
      tp3Year: employeeStatutoryMy.tp3Year,
      net: employeeStatutoryMy.tp3NetRemuneration,
      epf: employeeStatutoryMy.tp3EpfClaimed,
      pcb: employeeStatutoryMy.tp3PcbPaid,
      zakat: employeeStatutoryMy.tp3ZakatPaid,
      lp: employeeStatutoryMy.tp3Lp,
      exemptionUsed: employeeStatutoryMy.tp3ExemptionUsed,
    })
    .from(employeeStatutoryMy)
    .where(eq(employeeStatutoryMy.personId, p.personId))
    .limit(1);
  if (!stat || stat.tp3Year !== p.assessmentYear) return;
  const after = {
    tp3Year: null,
    tp3NetRemuneration: null,
    tp3EpfClaimed: null,
    tp3PcbPaid: null,
    tp3ZakatPaid: null,
    // ∑LP is withdrawn with the rest (item 20837372). Leaving it behind would keep LOWERING the monthly
    // deduction from a Section D on a form that no longer exists — the same half of the production
    // defect this function was written for, pointing the other way.
    tp3Lp: null,
    // The per-code exemption ledger's opening balance goes with them (item 1785b766). Left behind it
    // would keep DENYING this employer's own exemption headroom on the strength of a form that no longer
    // exists — the reporter's Expected Function point 10, and it needs no mechanism beyond this line
    // because the column is derived from the deleted row and is written whole, never appended to.
    tp3ExemptionUsed: null,
  };
  await tx
    .update(employeeStatutoryMy)
    .set({ ...after, updatedAt: new Date() })
    .where(eq(employeeStatutoryMy.id, stat.id));
  // 124a979e — the form's opening balances stop seeding that year's PCB: mark the person's processed runs in it.
  await markTp3YearsTx(tx, ctx, p.personId, [p.assessmentYear]);
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'employee-statutory',
    aggregateId: stat.id,
    eventType: 'employee.tp3.updated',
    actor: actorOf(ctx),
    subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, p.personId),
    payload: {
      personId: p.personId,
      source: 'tp3-form-deleted',
      assessmentYear: p.assessmentYear,
      before: {
        tp3Year: stat.tp3Year,
        tp3NetRemuneration: stat.net,
        tp3EpfClaimed: stat.epf,
        tp3PcbPaid: stat.pcb,
        tp3ZakatPaid: stat.zakat,
        tp3Lp: stat.lp,
        tp3ExemptionUsed: stat.exemptionUsed,
      },
      after,
    },
  });
}

/**
 * Does this form assert any money at all? An all-blank Section C AND Section D carries nothing to lose.
 *
 * ⚠️ SECTION D COUNTS SINCE ITEM 20837372. It did not before, because it reached nothing; now it lowers
 * the monthly deduction, so a form carrying ONLY Section D has money that must land somewhere. Saving
 * it against a person with no statutory profile would recreate exactly the defect item 1bb09a73 closed
 * — a form whose figures reach no calculation — in the one section that used to be harmless.
 */
// ⚠️ `exemptionUsed` IS DELIBERATELY NOT TESTED HERE, and it is not an omission: every ringgit in that
// map is part of `exemptTotal` by construction (it is the same `min(keyed, limit)` money, split by code),
// so a non-empty map already implies `exemptTotal !== 0`. Adding it would be a second test of one fact.
const seedCarriesMoney = (s: Tp3AccumulatorSeed) =>
  s.gross !== 0 ||
  s.exemptTotal !== 0 ||
  s.epfClaimed !== 0 ||
  s.pcbPaid !== 0 ||
  s.zakatPaid !== 0 ||
  s.lpDeclared !== 0;

/**
 * Whether a form's seed carries money that needs a statutory profile to land on: the SAME test
 * `throwIfNowhereToLand` applies at save, exported so the Excel import (board 5084d02e) can report the missing
 * profile as a row problem while it checks the file, instead of a second rule guessing at it.
 */
export function tp3SeedCarriesMoney(seed: Tp3AccumulatorSeed): boolean {
  return seedCarriesMoney(seed);
}

function throwIfNowhereToLand(stat: unknown, seed: Tp3AccumulatorSeed): void {
  if (stat == null && seedCarriesMoney(seed)) {
    throw new Tp3Error(
      'This Form TP3 records previous-employment pay or reliefs, but the employee has no Malaysian statutory profile for the tax calculation to read it from. Save the employee’s identity card number on Bank & Statutory first, then save the form again.',
      'noStatutoryProfile',
    );
  }
}

/**
 * Create or replace ONE person's TP3 for ONE assessment year, AND project its Section C figures onto the
 * four `employee_statutory_my` columns the payroll run reads (item 1bb09a73).
 *
 * UPSERT ON THE GRAIN, not an append: see the header on db/schema's `employeeTp3` for why a record of
 * fact keeps its history in the event log where a declaration keeps it in rows. The unique index is what
 * makes the grain true; this is `onConflictDoUpdate` against it, so two concurrent saves cannot produce
 * two records for one year.
 *
 * ONE TRANSACTION covers the form row, the projection and both events: a form that saved while its
 * figures did not reach payroll is precisely the state this item was raised about, and a partial commit
 * would recreate it.
 */
export type PreparedTp3 = ReturnType<typeof prepareTp3>;
/**
 * Every check `saveTp3` makes before it touches the database: the same limits, the same rules for previous
 * employers and the same totals. PURE: no read, no write. Exported for the Excel import (board 5084d02e), which
 * runs it on every row while it checks the file and again for each row it saves, so an imported TP3 passes
 * exactly the checks a hand-saved one does.
 */
export function prepareTp3(p:Tp3WriteInput) {
  const assessmentYear = validateYear(p.assessmentYear);
  const deductionMonth = validateMonth(p.deductionMonth);
  const catalogue = tp3CatalogueFor(assessmentYear);
  // 07fa93d7 — a page left open over a year change, or a posted marker that does not belong to the posted year.
  if (p.form != null && p.form !== catalogue.form) {
    throw new Tp3Error(`These figures were entered on the Form TP3 of another assessment year. Reload the page and enter them on the ${assessmentYear} form.`, 'otherForm', 'assessmentYear', { year: String(assessmentYear), current: catalogue.form.slice(4) });
  }
  const previousEmployers = validateEmployers(p.previousEmployers, catalogue.maxEmployers);
  const sectionC = readGroup(
    // Section C lines carry no printed annual limit — the form's Section C has no limit column at all.
    catalogue.sectionC.map((l) => ({ code: l.code, limit: null, subItems: l.subItems.map((s) => ({ code: s.code, limit: null })) })),
    p.sectionC ?? {},
    'C',
  );
  const sectionD = readGroup(catalogue.sectionD, p.sectionD ?? {}, 'D');
  const remarks = readRemarks(p.remarks);

  const payload: Tp3Payload = { form: catalogue.form, sectionC: sectionC.out, sectionD: sectionD.out };
  if (remarks != null) payload.remarks = remarks;

  const seed=deriveAccumulatorSeed(payload,assessmentYear);
  if(!seed)throw new Tp3Error('This Form TP3 could not be read for the tax calculation.','unreadable');
  if(seed.netRemuneration<0)throw new Tp3Error('Section C does not add up: the tax-exempt amounts (C2) plus the EPF contributions (C3) are more than the total remuneration (C1). Check those boxes before saving.','sectionCNegative','C1');
  return {assessmentYear,deductionMonth,previousEmployers,payload,remarks};
}
type MyTp3Storage = {draftId:string;revision:number};
export async function saveTp3(ctx: SessionContext,p:Tp3WriteInput):Promise<{id:string;seed:Tp3SeedOutcome}> {
  ctx=captureStatutorySourceContext(ctx);p=structuredClone(p);
  const personId=requireAdminTarget(ctx,p.personId),prepared=prepareTp3(p);
  return withTenant(ctx,async tx=>{await lockStatutorySourceTx(tx,ctx,{personId});return savePreparedTp3Tx(tx,ctx,personId,p,prepared);});
}
/** One writer at a time for one person's TP3 for one year. The one owner of this lock key. */
const lockTp3PersonYearTx=(tx:Tx,tenantId:string,personId:string,assessmentYear:number)=>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'tp3|'+tenantId+'|'+personId+'|'+assessmentYear},0))`);
/** Which import and which row of its file a TP3 save came from (board 5084d02e). */
export type Tp3ImportOrigin = { jobId: string; rowNumber: number };
/** Key order does not matter in jsonb; compare stored and new values in one canonical shape. */
const canonical=(v:unknown):unknown=>Array.isArray(v)?v.map(canonical)
  :v!=null&&typeof v==='object'?Object.fromEntries(Object.keys(v as object).sort().map(k=>[k,canonical((v as Record<string,unknown>)[k])])):v;
const sameValue=(a:unknown,b:unknown)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
/**
 * ONE row of a Form TP3 Excel import (board 5084d02e), inside the import worker's own short transaction for that
 * row. It is `saveTp3` with these differences and no others:
 *  - the caller's transaction instead of a new one (the same module gate and payroll-history barrier
 *    `withPayrollTenant` gives `saveTp3`, then the same admin check, the same checks (`prepareTp3`) and the same
 *    statutory lock), so a re-import REPLACES the year's record through the same upsert on (tenant, person, year)
 *    and the same projection onto the payroll figures, `laterYearHoldsColumns` included;
 *  - the event says which import and row it came from;
 *  - THE SECTION E DECLARATION IS KEPT AS IT IS. The template carries the form's figures and no declaration column,
 *    so a row says nothing about the employee's signature: a re-import must not withdraw a declaration somebody
 *    recorded on the screen, and an import never records one;
 *  - A ROW IDENTICAL TO THE STORED FORM WRITES NOTHING (`unchanged`): no second event and no re-projection. The
 *    approved plan promises that importing the same file again saves nothing twice; the projection is already the
 *    one this same form produced when it was saved.
 */
export async function saveImportedTp3Tx(tx:Tx,ctx:SessionContext,p:Tp3WriteInput,origin:Tp3ImportOrigin):Promise<{id:string;seed:Tp3SeedOutcome|null;unchanged:boolean}> {
  ctx=captureStatutorySourceContext(ctx);p=structuredClone(p);
  assertModuleGate(ctx,'payroll');
  await lockPayrollHistoryReadTx(tx,ctx.tenantId);
  const personId=requireAdminTarget(ctx,p.personId),prepared=prepareTp3(p);
  await lockStatutorySourceTx(tx,ctx,{personId});
  await lockTp3PersonYearTx(tx,ctx.tenantId,personId,prepared.assessmentYear);
  const [existing]=await tx.select().from(employeeTp3)
    .where(and(eq(employeeTp3.personId,personId),eq(employeeTp3.assessmentYear,prepared.assessmentYear))).limit(1);
  if(existing&&existing.deductionMonth===prepared.deductionMonth&&(existing.remarks??null)===(prepared.remarks??null)
    &&sameValue(existing.previousEmployers,prepared.previousEmployers)&&sameValue(existing.payload,prepared.payload))
    return {id:existing.id,seed:null,unchanged:true};
  return {...await savePreparedTp3Tx(tx,ctx,personId,p,prepared,undefined,origin),unchanged:false};
}
async function savePreparedTp3Tx(tx:Tx,ctx:SessionContext,personId:string,p:Tp3WriteInput,prepared:PreparedTp3,self?:MyTp3Storage,origin?:Tp3ImportOrigin):Promise<{id:string;seed:Tp3SeedOutcome}> {
  const {assessmentYear,deductionMonth,previousEmployers,payload,remarks}=prepared;
  await lockTp3PersonYearTx(tx,ctx.tenantId,personId,assessmentYear);
    const [existing] = await tx
      .select()
      .from(employeeTp3)
      .where(and(eq(employeeTp3.personId, personId), eq(employeeTp3.assessmentYear, assessmentYear)))
      .limit(1);
    assertOtherFormReplaced(existing?.payload, assessmentYear, p.replacesOtherForm);

    // Section E. The tick is an explicit VALUE read by the form reader (never by presence), and the
    // TIMESTAMP is the server's. Unticking CLEARS it: a declaration that was withdrawn must not keep
    // printing a date under the acknowledgement.
    // An import (board 5084d02e) keeps whatever declaration is already recorded: its file has no declaration column.
    let declaredAt = origin ? (existing?.declaredAt ?? null) : p.declarationAccepted ? (existing?.declaredAt ?? new Date()) : null;

    const values = {
      tenantId: ctx.tenantId,
      personId,
      assessmentYear,
      deductionMonth,
      previousEmployers,
      payload,
      declaredAt,
      remarks,
    };

    let saved:{id:string};
    if(self) {
      if(existing)throw new Tp3Error('A TP3 record already exists for this year. Ask Payroll for a correction.');
      const [row]=await tx.execute(sql`select app.my_tp3_insert(${self.draftId}::uuid,${self.revision},${deductionMonth}::smallint,${JSON.stringify(previousEmployers)}::jsonb,${JSON.stringify(payload)}::jsonb) as id`) as unknown as {id:string}[];
      if(!row?.id)throw new Tp3Error('The TP3 submission could not be saved.');
      saved=row;
      const [actual]=await tx.select({declaredAt:employeeTp3.declaredAt}).from(employeeTp3).where(eq(employeeTp3.id,row.id));
      declaredAt=actual?.declaredAt??null;
    } else {
      [saved] = await tx
      .insert(employeeTp3)
      .values(values)
      .onConflictDoUpdate({
        target: [employeeTp3.tenantId, employeeTp3.personId, employeeTp3.assessmentYear],
        set: {
          deductionMonth,
          previousEmployers,
          payload,
          declaredAt,
          remarks,
          updatedAt: new Date(),
        },
      })
      .returning({ id: employeeTp3.id });

    }

    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-tp3',
      aggregateId: saved.id,
      eventType: 'employee.tp3form.updated',
      actor: actorOf(ctx),
      subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, personId),
      // BEFORE/AFTER OF THE WHOLE RECORD. These are a PREVIOUS employer's accumulated year-to-date
      // figures, not this employer's per-payslip cleartext pay, so they sit on the event under the same
      // reading of ADR-0030 that `employee.tp3.updated` already relies on — and a compliance auditor
      // reconstructing a filed TP3 needs exactly this.
      payload: {
        personId,
        assessmentYear,
        // Board 5084d02e: an imported save names its import job and the row of the file it came from.
        ...(origin ? { source: 'tp3-import', importJobId: origin.jobId, rowNumber: origin.rowNumber } : {}),
        before: existing
          ? {
              deductionMonth: existing.deductionMonth,
              previousEmployers: existing.previousEmployers,
              payload: existing.payload,
              declaredAt: existing.declaredAt?.toISOString() ?? null,
            }
          : null,
        after: {
          deductionMonth,
          previousEmployers,
          payload,
          declaredAt: declaredAt?.toISOString() ?? null,
        },
      },
    });

    // ── The projection onto the figures the payroll run reads (item 1bb09a73; six of them since 1785b766) ──
    //
    // AFTER the form row and INSIDE the same transaction. `deriveAccumulatorSeed` cannot return null
    // here — the payload was built by `prepareTp3` on a form the pack supplies — but the non-null assertion
    // is a `??` fallback rather than a `!`, so a future payload revision that this function does not yet
    // understand raises rather than silently seeding zeros onto a statutory deduction.
    const seed = deriveAccumulatorSeed(payload, assessmentYear);
    if (!seed) throw new Tp3Error('This Form TP3 could not be read for the tax calculation.');
    // A NEGATIVE ∑(Y−K) is a keying error, and it is the one `deriveAccumulatorSeed` deliberately does
    // not clamp (see its header). Clamping it to zero here would understate previous-employment income
    // and under-deduct PCB; writing it through would put a negative accumulator into LHDN's formula.
    // Both are wrong figures on a statutory deduction, so the save refuses and names the boxes.
    if (seed.netRemuneration < 0) {
      throw new Tp3Error(
        'Section C does not add up: the tax-exempt amounts (C2) plus the EPF contributions (C3) are more than the total remuneration (C1). Check those boxes before saving.',
      );
    }
    const outcome = await projectSeedOntoStatutory(tx, ctx, { personId, assessmentYear, seed }, self?.draftId);

    return { id: saved.id, seed: outcome };
}

/**
 * Remove ONE person's TP3 record for ONE year.
 *
 * A HARD DELETE, unlike `cancelTp1ForPerson`'s status write, and the difference is what the two records
 * ARE. A TP1 is the employee's own filed declaration and a cancelled one is still a fact about what they
 * declared. A TP3 keyed against the wrong person or the wrong year is a data-entry mistake with no
 * statutory meaning of its own — the paper form the employee handed in is the record, and the employer
 * keeps it for seven years as the form's own note says. The event log carries the before-image.
 *
 * ⚠️ IT ALSO CLEARS THE PROJECTION IT PUT THERE (item 1bb09a73), and only that one: the six columns are
 * cleared when `tp3_year` equals the year being deleted, and left alone otherwise. Since `saveTp3` for
 * year Y sets `tp3_year = Y`, that equality is what says "these figures came from the form now being
 * withdrawn". Leaving them behind would leave payroll seeding from a form that no longer exists, which
 * is the half of the production defect that had figures with no form behind them. A hand-keyed opening
 * balance for a DIFFERENT year is untouched, and the before-image is on the event either way.
 */
export async function deleteTp3(ctx: SessionContext, p: { personId: string; assessmentYear: number }): Promise<void> {
  ctx=captureStatutorySourceContext(ctx);p=structuredClone(p);
  const personId = requireAdminTarget(ctx, p.personId);
  const assessmentYear = validateYear(p.assessmentYear);
  await withTenant(ctx, async (tx) => {
    await lockStatutorySourceTx(tx,ctx,{personId});
    const [existing] = await tx
      .select()
      .from(employeeTp3)
      .where(and(eq(employeeTp3.personId, personId), eq(employeeTp3.assessmentYear, assessmentYear)))
      .limit(1);
    if (!existing) return;
    await tx.delete(employeeTp3).where(eq(employeeTp3.id, existing.id));
    await clearProjectionForYear(tx, ctx, { personId, assessmentYear });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-tp3',
      aggregateId: existing.id,
      eventType: 'employee.tp3form.deleted',
      actor: actorOf(ctx),
      subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, personId),
      payload: {
        personId,
        assessmentYear,
        before: {
          deductionMonth: existing.deductionMonth,
          previousEmployers: existing.previousEmployers,
          payload: existing.payload,
          declaredAt: existing.declaredAt?.toISOString() ?? null,
        },
      },
    });
  });
}


export type MyTp3Employment = MyTp3JoinDates & {employmentId:string;company:string;employeeCode:string|null};
export type MyTp3Draft = {id:string;employmentId:string;assessmentYear:number;revision:number;deductionMonth:number|null;previousEmployers:Tp3PreviousEmployer[];payload:Tp3Payload;declarationAccepted:boolean;submittedAt:Date|null;canonicalId:string|null;projectionOutcome:Exclude<Tp3SeedOutcome,{applied:true}>|{applied:true}|null;updatedAt:Date};
const ownTp3=sql`app.principal_snapshot_current() AND app.is_self_person(${employment.personId})`;
export function myTp3Employments(ctx:SessionContext):Promise<MyTp3Employment[]> {
  const personId=ctx.personId;
  if(!personId)return Promise.resolve([]);
  return withTenant(ctx,tx=>myTp3EmploymentsTx(tx,personId));
}
const MY_TP3_EMPLOYMENT_FIELDS={employmentId:employment.id,company:company.legalName,employeeCode:employment.employeeCode,joinDate:employment.joinDate,hiredOn:employment.hiredOn,terminatedOn:employment.terminatedOn,resignationDate:employment.resignationDate,lastWorkingDate:employment.lastWorkingDate,blacklistedAt:employment.blacklistedAt};
const myTp3EmploymentsWhere=(personId:string)=>and(eq(employment.personId,personId),ownTp3);
function myTp3EmploymentsTx(tx:Tx,personId:string):Promise<MyTp3Employment[]> {
  return tx.select(MY_TP3_EMPLOYMENT_FIELDS).from(employment).innerJoin(company,eq(company.id,employment.companyId)).where(myTp3EmploymentsWhere(personId)).orderBy(desc(employment.hiredOn),employment.id);
}
/** myTp3Employments and myTp3History for the read-only Before payroll checklist (core/pre-salary/person-items.ts): the
 * same statements behind the same Payroll module gate, in ONE REPEATABLE READ READ ONLY snapshot without the
 * payroll-history barrier. The employments are one statement; the history's two statements read the same snapshot,
 * taken at the transaction's first statement, so neither can see half of a history correction and the barrier could
 * only delay them (the reasoning of core/payroll-self-metadata.ts). Nothing is written. Every other caller keeps it. */
export async function myTp3EmploymentsSnapshot(ctx:SessionContext):Promise<MyTp3Employment[]> {
  const personId=ctx.personId;
  if(!personId)return [];
  return withPayrollSnapshotTenant(ctx,tx=>myTp3EmploymentsTx(tx,personId));
}
export async function myTp3HistorySnapshot(ctx:SessionContext):Promise<{records:Tp3Record[];drafts:MyTp3Draft[]}> {
  const personId=ctx.personId;
  if(!personId)return {records:[],drafts:[]};
  return withPayrollSnapshotTenant(ctx,tx=>myTp3HistoryTx(tx,personId));
}
export {myTp3Eligibility} from '../lib/my-tp3-eligibility';
/** Both top-level and legacy payload notes are removed before this model leaves its owner. */
function personalTp3(row:Row):Tp3Record {
  const record=toRecord(row);
  const payload=record.payload?{...record.payload}:null;
  if(payload)delete payload.remarks;
  return {...record,payload,remarks:null};
}
export function myTp3History(ctx:SessionContext):Promise<{records:Tp3Record[];drafts:MyTp3Draft[]}> {
  const personId=ctx.personId;
  if(!personId)return Promise.resolve({records:[],drafts:[]});
  return withTenant(ctx,tx=>myTp3HistoryTx(tx,personId));
}
const myTp3RecordWhere=(personId:string)=>and(eq(employeeTp3.personId,personId),sql`app.principal_snapshot_current() AND app.is_self_person(${employeeTp3.personId})`);
const myTp3DraftsSql=(personId:string)=>sql`select id,employment_id as "employmentId",assessment_year as "assessmentYear",revision,deduction_month as "deductionMonth",previous_employers as "previousEmployers",payload,declaration_accepted as "declarationAccepted",submitted_at as "submittedAt",canonical_id as "canonicalId",projection_outcome as "projectionOutcome",updated_at as "updatedAt" from public.employee_tp3_draft where person_id=${personId}::uuid and app.principal_snapshot_current() and app.is_self_person(person_id) order by assessment_year desc,id`;
type MyTp3DraftRow=Omit<MyTp3Draft,'updatedAt'|'submittedAt'>&{updatedAt:string|Date;submittedAt:string|Date|null};
async function myTp3HistoryTx(tx:Tx,personId:string):Promise<{records:Tp3Record[];drafts:MyTp3Draft[]}> {
    const records=await tx.select().from(employeeTp3).where(myTp3RecordWhere(personId)).orderBy(desc(employeeTp3.assessmentYear),employeeTp3.id);
    const drafts=await tx.execute(myTp3DraftsSql(personId)) as unknown as MyTp3DraftRow[];
    return myTp3HistoryFrom(records,drafts);
}
function myTp3HistoryFrom(records:readonly Row[],drafts:readonly MyTp3DraftRow[]):{records:Tp3Record[];drafts:MyTp3Draft[]}{
    // Raw SQL has no Drizzle timestamp decoder; expose the Date contract used by the shared form.
    const date=(value:string|Date)=>new Date(value instanceof Date?value.getTime():value);
    return {records:records.map(personalTp3),drafts:drafts.map(row=>({...row,updatedAt:date(row.updatedAt),submittedAt:row.submittedAt==null?null:date(row.submittedAt)}))};
}
/** myTp3EmploymentsSnapshot and myTp3HistorySnapshot in the one-statement Before payroll read
 * (core/pre-salary/before-payroll-bundle.ts): their three statements as one JSON value, the same predicates (each with
 * its own principal and own-person proof) and orders; the drafts' timestamps as the text the driver returns for them.
 * null without a person (both owners then answer empty without reading). */
export function myTp3SnapshotBundleSql(ctx:SessionContext){
  const personId=ctx.personId;
  if(!personId)return null;
  return sql`jsonb_build_object('employments',${jsonRowsSql({row:jsonFieldsSql(MY_TP3_EMPLOYMENT_FIELDS),from:sql`${employment} inner join ${company} on ${eq(company.id,employment.companyId)}`,
    where:myTp3EmploymentsWhere(personId),order:sql`${employment.hiredOn} desc, ${employment.id}`})},
   'records',${jsonRowsSql({row:jsonRowSql(employeeTp3,'employee_tp3'),from:sql`${employeeTp3}`,where:myTp3RecordWhere(personId),order:sql`${employeeTp3.assessmentYear} desc, ${employeeTp3.id}`})},
   'drafts',(select coalesce(jsonb_agg(to_jsonb(draft) || jsonb_build_object('submittedAt',draft."submittedAt"::text,'updatedAt',draft."updatedAt"::text)
     order by draft."assessmentYear" desc, draft.id),'[]'::jsonb) from (${myTp3DraftsSql(personId)}) draft))`;
}
export function myTp3SnapshotFromBundle(value:unknown):{employments:MyTp3Employment[];history:{records:Tp3Record[];drafts:MyTp3Draft[]}}{
  const raw=value as {employments:unknown;records:Record<string,unknown>[];drafts:MyTp3DraftRow[]};
  return {employments:decodeJsonFieldRows(MY_TP3_EMPLOYMENT_FIELDS,raw.employments) as MyTp3Employment[],
    // The draft keys in the owner's select order (jsonb orders object keys by length).
    history:myTp3HistoryFrom(raw.records.map(row=>decodeJsonRow(employeeTp3,row)),raw.drafts.map(row=>({id:row.id,employmentId:row.employmentId,
     assessmentYear:row.assessmentYear,revision:row.revision,deductionMonth:row.deductionMonth,previousEmployers:row.previousEmployers,payload:row.payload,
     declarationAccepted:row.declarationAccepted,submittedAt:row.submittedAt,canonicalId:row.canonicalId,projectionOutcome:row.projectionOutcome,updatedAt:row.updatedAt})))};
}
export function myTp3Identity(ctx:SessionContext):Promise<Tp3Identity> {
  if(!ctx.personId)throw new Tp3Error('This account is not linked to an employee profile.');
  // The identity reader takes its subject from the actual login inside its transaction.
  return getTp3Identity(ctx,{personId:ctx.personId},true);
}
export type MyTp3WriteInput=Omit<Tp3WriteInput,'personId'|'remarks'> & {employmentId:string;expectedRevision:number};
async function saveMyTp3Tx(tx:Tx,ctx:SessionContext,input:MyTp3WriteInput,submit:boolean) {
  ctx=captureStatutorySourceContext(ctx);input=structuredClone(input);await lockStatutorySourceTx(tx,ctx,{personId:ctx.personId??null,employmentId:input.employmentId});
  if(!ctx.personId||!Number.isInteger(input.expectedRevision)||input.expectedRevision<0)throw new Tp3Error('Reload this TP3 draft before saving.');
  const [actual]=await tx.execute(sql`select u.id from public.app_user u where u.id=app.current_user_id() and u.tenant_id=app.current_tenant_id() and u.person_id=${ctx.personId}::uuid and u.archived_at is null and not app.login_blocked(u.id) and app.principal_snapshot_current() and app.is_self_person(${ctx.personId}::uuid) for share`) as unknown as {id:string}[];
  if(!actual?.id)throw new Tp3Error('This account is not linked to this employee profile.');
  if(submit&&input.declarationAccepted!==true)throw new Tp3Error('Confirm the employee declaration before submitting.');
  const prepared=prepareTp3({...input,personId:ctx.personId,remarks:null});
  // 07fa93d7 — a draft keyed on another year's form is replaced only when the person says its Section D is entered again,
  // and the replaced entries stay on the save's own event. The function below refuses if the draft moved after this read.
  const [replaced]=await tx.execute(sql`select payload from public.employee_tp3_draft where employment_id=${input.employmentId}::uuid and assessment_year=${prepared.assessmentYear} and person_id=${ctx.personId}::uuid`) as unknown as {payload:Tp3Payload}[];
  assertOtherFormReplaced(replaced?.payload,prepared.assessmentYear,input.replacesOtherForm);
  const replacedForm=tp3OtherForm(replaced?.payload,prepared.assessmentYear)?replaced.payload:null;
  const [draft]=await tx.execute(sql`select app.my_tp3_save_draft(${input.employmentId}::uuid,${prepared.assessmentYear},${input.expectedRevision},${prepared.deductionMonth}::smallint,${JSON.stringify(prepared.previousEmployers)}::jsonb,${JSON.stringify(prepared.payload)}::jsonb,${input.declarationAccepted===true}) as id`) as unknown as {id:string}[];
  if(!draft?.id)throw new Tp3Error('The TP3 draft could not be saved.');
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'employee-tp3-draft',aggregateId:draft.id,eventType:'employee.tp3draft.saved',actor:actorOf(ctx),subjectEmploymentId:input.employmentId,payload:{assessmentYear:prepared.assessmentYear,revision:input.expectedRevision+1,...(replacedForm?{replacedForm}:{})}});
  if(!submit)return {id:draft.id,revision:input.expectedRevision+1,seed:null};
  const result=await savePreparedTp3Tx(tx,ctx,ctx.personId,{...input,personId:ctx.personId},prepared,{draftId:draft.id,revision:input.expectedRevision+1});
  return {...result,revision:input.expectedRevision+2};
}
export function saveMyTp3Draft(ctx:SessionContext,input:MyTp3WriteInput) {ctx=captureStatutorySourceContext(ctx);input=structuredClone(input);return withTenant(ctx,tx=>saveMyTp3Tx(tx,ctx,input,false));}
export function submitMyTp3(ctx:SessionContext,input:MyTp3WriteInput) {ctx=captureStatutorySourceContext(ctx);input=structuredClone(input);return withTenant(ctx,tx=>saveMyTp3Tx(tx,ctx,input,true));}
