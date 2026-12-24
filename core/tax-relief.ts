import { todayInKualaLumpur } from '../lib/hr-date';
import { createHash } from 'node:crypto';
/**
 * Self-service Personal Tax Relief — LHDN TP1 (ADR-0050, #1.1.3; per-category breakdown a2f1fa24).
 *
 * An employee declares their optional reliefs (TP1) per assessment year on /me, and HR maintains the same
 * record on /payroll/transactions/tp1 — since 7ad37961 one record per DEDUCTION MONTH. The SUM of the
 * winning APPROVED declaration per month, over the months already effective, feeds monthly PCB/MTD as LP₁.
 *
 * ⚠️ WHO CONSUMES IT CHANGED IN item 3fa088fb, and this line used to name the wrong thing. The consumer
 * was `prefillTp1FromSelfRelief` — a MANUAL form action behind a button on the draft batch screen — and
 * nothing called it when payroll was processed, so the SUM below reached a payslip only if an operator
 * remembered to press the button. Measured on production: 8 approved 2026 declarations, 88 payslips
 * issued, ZERO carrying a relief. `generatePayslips` now DERIVES LP₁ itself (see `resolveTp1Feed` in
 * core/payroll), and the prefill is a preview of that derivation rather than the only bridge to it.
 *
 * ══ THE ONE RULE, AND WHY IT IS ONE (r209) ══════════════════════════════════════════════════════════
 * Which row wins a month, which months count, and what each contributes are ALL answered by
 * `tp1CountForYear` + `tp1EffectiveFromMonth` in this file. Every consumer calls them: the limit check
 * at the write, the screen's Accumulated/Remaining strip, the printed form's ACCUMULATED column, the
 * payroll feed, and the reconciliation. There is no second spelling anywhere, and there must not be one.
 *
 * That is not tidiness. In r201 there WERE two: the payroll feed filtered on `approved_month` in SQL and
 * summed `tp1_amount`; this file filtered on nothing and accumulated only C1–C17 attribution. A
 * declaration carried forward from before the 2026 form has money but no attribution, so it counted in
 * FULL on one side and ZERO on the other. HR was shown a "Remaining" figure that did not know about it,
 * keyed an increment against that figure, and the PCB came out wrong — with no error on the screen, in
 * the log, or on the payslip. The build was held for it, two fix passes patched one side each and moved
 * money the wrong way, and the rule was collapsed into one place instead. If you are about to add a
 * month predicate or a sum anywhere near TP1, put it in `tp1CountForYear` and let both sides read it.
 *
 * ⚠️ THE FEED GATE MOVED FROM `submitted` TO `approved` IN 7ad37961 (ADR-0081). Migration 0449 stamps
 * every pre-existing submitted row approved, effective from the month it was approved; without that
 * backfill, every existing employee's relief stops silently. If you are reading this because relief went
 * missing, check the backfill first.
 *
 * As of 7ad37961 the declaration is the FULL official form: the numbered deduction items (2026: C1–C17, 2027: C1–C16)
 * with their lettered sub-lines, the Section D rebate lines, the Section E employee declaration and the
 * Section F employer consent. The item structure and every annual limit come from the COUNTRY PACK, by assessment year
 * (`payroll.taxYearFigures(year).taxReliefCatalogue`), never from this file and never from a message catalogue.
 *
 * ⚠️ ONE FORM PER ASSESSMENT YEAR (07fa93d7). A new declaration uses its own year's form; a stored one keeps the form it
 * names and is read with that form's catalogue only. `tp1CatalogueFor` and `tp1CatalogueOf` are the two ways to get one.
 *
 * As of a2f1fa24 the declaration was captured as an eight-key per-category breakdown (individual, spouse,
 * children, parent, medical/insurance, lifestyle, education, other + a remarks note). THOSE ROWS ARE
 * STILL READ, STILL EDITABLE, STILL PRINTED AND STILL FEED PAYROLL — `resolveInput` branches on the
 * payload's `form` discriminator and `TP1_CATEGORY_KEYS` remains the legacy key list for exactly that.
 *
 * The authoritative `tp1Amount` REMAINS the server-computed round2 SUM of the DEDUCTION items — the
 * single number the PCB kernel consumes — so the monthly MTD math is unchanged by any of this. Section D
 * rebates are stored and printed but deliberately excluded from that sum (a rebate reduces tax, not
 * chargeable income). Legacy scalar-only rows (categories NULL) keep working: callers may still pass a
 * bare `tp1Amount` and no breakdown.
 *
 * Shape: the append-only request-row pattern (profile_change_request / resignation_request). The latest
 * row per (person, year) wins (`orderBy(desc(createdAt))`); the editable draft for a year is UPDATEd in
 * place; a submitted row is immutable, so a correction is a NEW submitted row. Per-year isolation comes
 * from the `assessmentYear` WHERE clause; history comes from never deleting + the DomainEvent log.
 *
 * `personId` is resolved from `ctx.personId` ONLY (never a form field) — RLS (`app.can_see_person`) also
 * confines every read and write to the caller's own row (self) or an admin. PDPA Layer-0 (ADR-0030): the
 * tp1.* event payloads reference the row id + year + month + changed field NAMES, never the cleartext
 * amounts. That holds for the three new decision events (tp1.approved / rejected / cancelled) too.
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { type SessionContext, type Tx } from '../db/client';
import { decodeJsonFieldRows, jsonFieldsSql, jsonRowsSql } from '../db/json-fields';
// ADR-0077 D3 SERVICE GATE (r294, closing r292's stated gap). `withTenant` here is
// `withPayrollTenant`: every TP1 entry point in this file — the whole declare → submit → approve write
// path included — refuses a tenant without the Payroll module. A `layout.tsx` covers /me/tax-relief and
// /payroll/transactions/tp1 for a RENDER; it covers no server action, and `app/me/actions.ts`
// (saveTp1Draft / submitTp1) posts from a CORE segment that has no payroll layout above it.
//
// Safe to bind because every consumer outside the payroll route trees takes only the PURE exports, which
// never open a transaction and are therefore untouched: `TP1_COUNTABLE_COLUMNS` + `tp1CountForYear`
// (core/payroll.ts — itself payroll-bound — and localization/my/reports.ts's EA dataset, which
// dynamic-imports them and runs its own query), and `tp1CatalogueFor` / `tp1CatalogueOf`
// (components/tp1-declaration-form.tsx, lib/tp1-form-input.ts). See core/module-gate.ts.
import { withPayrollSnapshotTenant, withPayrollTenant as withTenant } from './module-gate';
import { actorOf, appendEvent, subjectEmploymentForPerson } from '../db/events';
import { isAdmin } from '../lib/authz-model';
import { actorDisplayNamesTx } from './actor-display-names';
import {
  company,
  companyStatutoryMy,
  employeeStatutoryMy,
  employment,
  person,
  tp1Relief,
  TP1_CATEGORY_KEYS,
  isTp1FormCategories,
  type Tp1CategoryKey,
  type Tp1Categories,
  type Tp1FormCategories,
  type Tp1LegacyCategories,
  type Tp1ItemAmounts,
} from '../db/schema';
import { countryPacks } from '../localization/registry';
import type { Tp1Catalogue } from '../localization/country-pack';

export class TaxReliefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TaxReliefError';
  }
}

export class Tp1ChangedError extends TaxReliefError {
  constructor(){super('This TP1 changed while you were editing. Reload the declaration before saving.');this.name='Tp1ChangedError';}
}

/** 07fa93d7 — the amounts were keyed on another assessment year's form: a page left open over a year change, or a posted
 *  marker that does not belong to the posted year. Refused, because the same item code can be another relief. */
export class Tp1OtherFormError extends TaxReliefError {
  constructor(readonly assessmentYear: number) {
    super(`These amounts were entered on the Form TP1 of another assessment year. Reload the page and enter them on the ${assessmentYear} form.`);
    this.name = 'Tp1OtherFormError';
  }
}

/**
 * ══ A LIMIT REFUSAL, AS DATA RATHER THAN AS AN ENGLISH SENTENCE (r352, item 0df7dd44) ═══════════════
 *
 * Every refusal below used to be a prepared English string built in this file, and five of the six
 * locales showed it in English — on a statutory form, to a reader who keyed the figure in Malay. A
 * kernel cannot translate (it has no request, no locale and no catalogue, and it must not acquire one),
 * so it now states WHAT was refused and the UI layer says it in the reader's language.
 *
 * ⚠️ THE MESSAGE IS STILL BUILT, AND DELIBERATELY UNCHANGED. `Tp1LimitError extends TaxReliefError` and
 * carries the same sentence it always did, because the API path, the logs and every existing refusal
 * test read `.message`. The structured `breach` is ADDITIONAL, not a replacement: a caller that knows
 * nothing about it behaves exactly as before.
 *
 * ⚠️ AND `remaining` IS limit − already, NEVER the limit. Someone with an RM 8,000 line and RM 5,000
 * already approved this year may still claim RM 3,000. A UI that clamped to the LIMIT instead would
 * silently over-claim for every employee who has claimed once already this year, and the over-claim
 * would reach payroll as a real reduction in somebody's tax. This is the one number in this file that
 * must not be re-derived anywhere else — see `assertWithinRemaining`, which computes it.
 */
export type Tp1LimitBreachCode =
  /** A lettered sub-line's own "(Limited RM…)" figure, checked against THIS claim alone. */
  | 'lineLimit'
  /** An item's ANNUAL LIMIT column, checked against THIS claim's total for the item. */
  | 'itemLimit'
  /** The year-to-date check: this claim plus what is already APPROVED for the assessment year. */
  | 'annualRemaining';

export type Tp1LimitBreach = {
  code: Tp1LimitBreachCode;
  /** The form's OWN name for the offending box — "C5", "C1(c)". Never translated: it is printed. */
  label: string;
  /** The catalogue item code (`c1`, `c2`, …, `d1`) the box belongs to. */
  item: string;
  /** The lettered sub-line code, or null for an item's single box. */
  sub: string | null;
  /** The figure the agency's form prints against the offending line. */
  limit: number;
  /** What is ALREADY approved this assessment year against it. Null ⇒ a this-claim-only check. */
  already: number | null;
  /** What was keyed. */
  claim: number;
  /** The most this box may still hold: `max(0, limit − already)`. NOT the limit. */
  remaining: number;
  /** `claim + already − limit`, i.e. how far past the line this went. */
  over: number;
};

export class Tp1LimitError extends TaxReliefError {
  readonly breach: Tp1LimitBreach;
  constructor(breach: Tp1LimitBreach, message: string) {
    super(message);
    this.name = 'Tp1LimitError';
    this.breach = breach;
  }
}

// A non-negative finite amount under a sane annual ceiling, in a sane year range.
const TP1_MAX = 1_000_000; // generous ceiling on the SUM; per-category caps below where sourced.
const YEAR_MIN = 2000;
const YEAR_MAX = 2100;
const REMARKS_MAX = 2000;

// Per-category caps we ACTUALLY have a sourced statutory number for — supplied by the country packs
// (ADR-0080 D6, rung 5a: `payroll.taxYearFigures(year).taxReliefCategoryCaps`; MY sources them from the LHDN
// MTD reliefs of the declaration's OWN assessment year, 07fa93d7). The pack supplies ONLY the categories
// with a genuine sourced cap. The other TP1 categories (medical/insurance, lifestyle, parent,
// education, other) have NO sourced cap in the system today; under ADR-0008 (no unsourced statutory
// number) they get the non-negative check only, and a sourced per-category cap is a DEFERRED follow-up
// (owned by the pack). TP1 declarations are person-level with no acting company, so the caps merge
// across registered packs — byte-identical with MY as the only pack; per-person pack resolution is a
// later slice. (`children` / EPF stay per-unit in the pack tables; a flat aggregate cap would be wrong.)
const sourcedCategoryCaps = (assessmentYear: number): Partial<Record<Tp1CategoryKey, number>> => Object.assign(
  {},
  ...countryPacks().map((p) => p.payroll.taxYearFigures(String(assessmentYear)).taxReliefCategoryCaps),
);

/**
 * The FULL TP1 catalogue OF ONE ASSESSMENT YEAR — its numbered items with their lettered sub-lines, the annual limit the
 * agency's own form prints against each, and the Section D rebate lines (7ad37961, ADR-0081; by year since 07fa93d7).
 * Supplied by the pack, exactly like the caps above: MY ships LHDN TP1 (1/2026) and (1/2027) from
 * `localization/my/statutory-tables`.
 *
 * TYPED STRUCTURALLY OFF THE PACK CONTRACT, never by importing the MY module — a core/ file that names a
 * pack implementation is the R55 mistake ADR-0080 rung 5a undid, and re-making it here would put a
 * jurisdiction's table names back into the kernel's import graph.
 *
 * MERGED BY CODE ACROSS REGISTERED PACKS, first pack wins, for the same reason the caps merge: a TP1
 * declaration is PERSON-level with no acting company, so there is no company whose pack could be
 * selected. With MY as the only registered pack this is byte-identical to "the MY catalogue"; a second
 * jurisdiction makes per-person pack resolution a real question, and it is a later slice either way.
 *
 * `items` — these, and only these, roll up into `tp1_amount`. `rebates` (Section D) are captured, stored and printed, and
 * deliberately NOT summed into it: a rebate reduces the TAX, not the chargeable income the PCB kernel projects from.
 * Rolling them into the relief total would silently move every affected employee's monthly MTD.
 */
export type { Tp1Catalogue };
export type Tp1CatalogueItem = Tp1Catalogue['items'][number];

function mergeByCode(lists: readonly (readonly Tp1CatalogueItem[])[]): readonly Tp1CatalogueItem[] {
  const byCode = new Map<string, Tp1CatalogueItem>();
  for (const list of lists) for (const item of list) if (!byCode.has(item.code)) byCode.set(item.code, item);
  return [...byCode.values()];
}

const tp1Catalogues = new Map<string, Tp1Catalogue>();
/** The Form TP1 of an assessment year: what a new declaration for that year is entered, checked and printed with. */
export function tp1CatalogueFor(assessmentYear: number): Tp1Catalogue {
  const all = countryPacks().map((p) => p.payroll.taxYearFigures(String(assessmentYear)).taxReliefCatalogue);
  let merged = tp1Catalogues.get(all[0].form);
  if (!merged) {
    merged = { ...all[0], items: mergeByCode(all.map((c) => c.items)), rebates: mergeByCode(all.map((c) => c.rebates)) };
    tp1Catalogues.set(merged.form, merged);
  }
  return merged;
}

/** The form a STORED payload was entered on, whatever its assessment year: what it is shown and printed with. Null for a
 *  legacy payload (eight keys, or no breakdown) and for a form this build does not know. */
export function tp1CatalogueOf(categories: Tp1Categories | null | undefined): Tp1Catalogue | null {
  if (!isTp1FormCategories(categories)) return null;
  const catalogue = tp1CatalogueFor(Number(categories.form.slice(4)));
  return catalogue.form === categories.form ? catalogue : null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 1–12, or null. The official form's DEDUCTION MONTH box; null is a whole-year declaration. */
function validateMonth(raw: unknown, label: string): number | null {
  if (raw == null || raw === '') return null;
  const month = Math.trunc(Number(raw));
  if (!Number.isFinite(month) || month < 1 || month > 12) {
    throw new TaxReliefError(`${label} must be a month between 1 and 12.`);
  }
  return month;
}

function validateYear(assessmentYear: number): number {
  const year = Math.trunc(Number(assessmentYear));
  if (!Number.isFinite(year) || year < YEAR_MIN || year > YEAR_MAX) {
    throw new TaxReliefError(`Assessment year must be between ${YEAR_MIN} and ${YEAR_MAX}.`);
  }
  return year;
}

/**
 * A single non-negative, finite RM amount (2-dp rounded), with an optional sourced per-category cap.
 *
 * `where` names the catalogue box the amount came from, so the cap refusal can be reported as data and
 * translated by the UI (see `Tp1LimitError`). It is absent on the legacy eight-key path, whose labels are
 * category keys rather than form boxes — that path keeps the plain `TaxReliefError` it always threw.
 */
function validateAmount(
  raw: unknown,
  label: string,
  cap?: number,
  where?: { item: string; sub: string | null },
): number {
  const amount = Number(raw ?? 0);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new TaxReliefError(`${label} must be a non-negative number.`);
  }
  const rounded = round2(amount);
  if (cap != null && rounded > cap) {
    // The sentence is unchanged on purpose — the API path and every existing refusal test read it.
    const message = `${label} must not exceed the statutory cap of RM ${cap}.`;
    if (!where) throw new TaxReliefError(message);
    throw new Tp1LimitError(
      {
        code: 'lineLimit',
        label,
        item: where.item,
        sub: where.sub,
        limit: cap,
        // This check sees ONE claim; the year is `assertWithinRemaining`'s question, not this one's.
        already: null,
        claim: rounded,
        remaining: cap,
        over: round2(rounded - cap),
      },
      message,
    );
  }
  return rounded;
}

/**
 * Normalise + validate a per-category breakdown, returning the cleaned `categories` object and the
 * server-computed `tp1Amount` roll-up (round2 sum of the numeric categories). Every category is
 * non-negative; the four we have a sourced cap for are cap-checked; the SUM is held under `TP1_MAX`.
 * The client NEVER supplies the total — it is always recomputed here.
 */
function validateCategories(raw: Partial<Record<string, unknown>>, assessmentYear: number): {
  categories: Tp1LegacyCategories;
  amount: number;
} {
  const categories: Tp1LegacyCategories = {};
  const caps = sourcedCategoryCaps(assessmentYear);
  let sum = 0;
  for (const key of TP1_CATEGORY_KEYS) {
    const value = validateAmount(raw[key], key, caps[key]);
    categories[key] = value;
    sum += value;
  }
  const remarks = readRemarks(raw.remarks);
  if (remarks != null) categories.remarks = remarks;
  const amount = round2(sum);
  if (amount > TP1_MAX) {
    throw new TaxReliefError(`Total relief must not exceed ${TP1_MAX}.`);
  }
  return { categories, amount };
}

/**
 * Normalise + validate a CATALOGUE payload (7ad37961, ADR-0081) on its assessment year's own form: the numbered
 * items with their lettered sub-lines, plus the Section D rebate lines. Returns the cleaned payload and the
 * server-computed `tp1Amount` roll-up.
 *
 * ── WHAT IS CAPPED HERE, AND WHAT IS NOT ─────────────────────────────────────────────────────────────
 * This function checks THIS CLAIM ON ITS OWN: every amount non-negative and 2-dp, every sub-line against
 * the "(Limited RM…)" its own form line prints, every group against the item's ANNUAL LIMIT column. What
 * it CANNOT see is the rest of the year — the accumulated check needs the person's earlier approved
 * declarations and therefore a transaction, so it lives in `assertWithinRemaining` and runs at the write.
 *
 * ADR-0008 THROUGHOUT: `limit: null` means the agency's form prints no figure against that line. Those
 * are captured, summed and printed, and nothing blocks on them. A guessed cap on live payroll is a
 * wrong-figure defect; an absent check is a missing check. We take the missing check, deliberately.
 *
 * THE ITEM TOTAL IS ALWAYS RECOMPUTED, at every level. For an item with lettered boxes the item amount is
 * the round2 sum of those boxes — a client-sent item total is ignored exactly as a client-sent grand
 * total is. `tp1Amount` stays the single number the PCB kernel consumes, so the monthly MTD arithmetic is
 * byte-identical to what it was before this catalogue existed.
 */
function validateCatalogueCategories(raw: Partial<Record<string, unknown>>, assessmentYear: number): {
  categories: Tp1FormCategories;
  amount: number;
} {
  const catalogue = tp1CatalogueFor(assessmentYear);
  if (raw.form !== catalogue.form) throw new Tp1OtherFormError(assessmentYear);
  const rawItems = (raw.items ?? {}) as Record<string, { amount?: unknown; subItems?: Record<string, unknown> }>;
  const rawRebates = (raw.rebates ?? {}) as Record<string, { amount?: unknown; subItems?: Record<string, unknown> }>;

  const readGroup = (
    defs: readonly Tp1CatalogueItem[],
    source: Record<string, { amount?: unknown; subItems?: Record<string, unknown> }>,
  ): { out: Record<string, Tp1ItemAmounts>; total: number } => {
    const out: Record<string, Tp1ItemAmounts> = {};
    let total = 0;
    for (const def of defs) {
      const entry = source[def.code] ?? {};
      let amount: number;
      let subItems: Record<string, number> | undefined;
      if (def.subItems.length > 0) {
        const subs: Record<string, number> = {};
        let sum = 0;
        for (const sub of def.subItems) {
          const label = `${def.code.toUpperCase()}(${sub.code})`;
          const v = validateAmount((entry.subItems ?? {})[sub.code], label, sub.limit ?? undefined, {
            item: def.code,
            sub: sub.code,
          });
          if (v > 0) subs[sub.code] = v;
          sum += v;
        }
        amount = round2(sum);
        if (Object.keys(subs).length > 0) subItems = subs;
      } else {
        amount = validateAmount(entry.amount, def.code.toUpperCase());
      }
      // The group ANNUAL LIMIT column. The `perSubLimit` item (home loan) has none — the form gives each of their
      // bands its own limit AND its own Current/Accumulated row, so they are two claims, not a group.
      if (def.limit != null && !def.perSubLimit && amount > def.limit) {
        const label = def.code.toUpperCase();
        throw new Tp1LimitError(
          {
            code: 'itemLimit',
            label,
            item: def.code,
            sub: null,
            limit: def.limit,
            already: null,
            claim: amount,
            remaining: def.limit,
            over: round2(amount - def.limit),
          },
          `${label} must not exceed its annual limit of RM ${def.limit.toFixed(2)}.`,
        );
      }
      out[def.code] = subItems ? { amount, subItems } : { amount };
      total = round2(total + amount);
    }
    return { out, total };
  };

  const items = readGroup(catalogue.items, rawItems);
  // Rebates are validated and stored — and their total is DISCARDED, on purpose. See the catalogue's note above.
  const rebates = readGroup(catalogue.rebates, rawRebates);

  const categories: Tp1FormCategories = { form: catalogue.form, items: items.out, rebates: rebates.out };
  const remarks = readRemarks(raw.remarks);
  if (remarks != null) categories.remarks = remarks;

  const amount = round2(items.total);
  if (amount > TP1_MAX) throw new TaxReliefError(`Total relief must not exceed ${TP1_MAX}.`);
  return { categories, amount };
}

/** Optional free-text note, trimmed and length-checked. Shared by both payload shapes. */
function readRemarks(raw: unknown): string | null {
  if (raw == null || String(raw).trim() === '') return null;
  const remarks = String(raw).trim();
  if (remarks.length > REMARKS_MAX) {
    throw new TaxReliefError(`Remarks must be at most ${REMARKS_MAX} characters.`);
  }
  return remarks;
}

/**
 * ══ THE ONE RULE FOR "WHAT IS THIS PERSON'S APPROVED TP1 FOR THIS YEAR" ══════════════════════════════
 *
 * A YEAR IS A SET OF MONTH BUCKETS, AND EACH BUCKET HAS EXACTLY ONE WINNER. `tp1_relief` is append-only
 * and approval is an UPDATE, so a CORRECTION to an already-approved month is a NEW row while the
 * superseded one keeps `status = 'approved'`. Counting both rows would break two things at once:
 *
 *   · the limit check would refuse a correction BY ITS OWN PRIOR FIGURE ("RM 2,500 has already been
 *     approved, so at most RM 0.00 can be claimed now" — the row refusing itself), and
 *   · the payroll feed would DOUBLE-COUNT the corrected month and silently over-relieve.
 *
 * So approved rows collapse per `deduction_month`: newest `created_at` wins, tie-broken on id. That is
 * the SAME collapse `listTp1DeclarationsForPersonYear` shows HR, so the screen, the server's refusal,
 * the printed ACCUMULATED column and the figure `prefillTp1FromSelfRelief` feeds cannot disagree about
 * which row is the record for a month — they all call THIS function.
 *
 * `deduction_month` NULL IS ITS OWN BUCKET, not January. Every declaration written before 7ad37961 has
 * no month, and /me self-service still declares for the whole year with no month box, so folding those
 * into January would invent a month nobody keyed and would let a January increment silently supersede a
 * whole-year declaration.
 */
export function collapseTp1ApprovedByMonth<
  T extends { id: string; deductionMonth: number | null; createdAt: Date },
>(rows: readonly T[]): T[] {
  const byMonth = new Map<number, T>();
  const newestFirst = [...rows].sort(
    (a, b) =>
      b.createdAt.getTime() - a.createdAt.getTime() ||
      // Tie-break on id so two runs of this can never disagree about which row won on a
      // microsecond-identical created_at. Same rule, same direction, as the month list's.
      (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
  for (const r of newestFirst) {
    const key = r.deductionMonth ?? 0; // 0 is the month-less bucket; a real month is 1–12, so no collision
    if (!byMonth.has(key)) byMonth.set(key, r);
  }
  return [...byMonth.values()];
}

/**
 * ══ THE ONE RULE, HALF ONE: WHEN DOES A DECLARATION START COUNTING ══════════════════════════════════
 *
 * Section F's "approved for the deduction of MONTH / YEAR" box is a declaration's EFFECTIVE-FROM month.
 * A relief approved from June must not reduce March's tax, and — the whole reason this file was reworked
 * — a declaration that predates this form is effective from the month it was APPROVED, not from January.
 *
 * WHY THAT MATTERS ENOUGH TO BE ITS OWN FUNCTION (r209, item 7ad37961). The first cut of this round
 * backfilled every pre-existing declaration with `approved_month = 1` and let each side of the system
 * decide for itself what that meant. The payroll feed SUMMED those rows in full while the limit check
 * skipped them, so an RM 9,000 legacy declaration added nothing to the "Remaining" figure HR keys
 * against and its full amount to what payroll received. Neither half was wrong on its own; the CONTRACT
 * between them was. Two agent passes patched one half each and moved money the wrong way. So the rule
 * now exists exactly once, here, and both halves call it.
 *
 * THE FALLBACKS, IN ORDER, AND WHY EACH IS THE HONEST ANSWER:
 *   approved_month   Section F said so. Always wins.
 *   deduction_month  No Section F month (a hand-inserted row that never went through the approve
 *                    action): the month it was CLAIMED for is the only month it names.
 *   1                Neither: a month-less whole-year declaration (/me self-service still writes these).
 *                    Effective all year, which is what it has always meant.
 *
 * Out-of-range values are clamped rather than trusted — `approved_month` is a smallint with no CHECK, and
 * a 0 or a 13 must not silently make a declaration effective before January or never at all.
 */
export function tp1EffectiveFromMonth(r: {
  deductionMonth: number | null;
  approvedMonth: number | null;
}): number {
  const raw = r.approvedMonth ?? r.deductionMonth ?? 1;
  const m = Math.trunc(Number(raw));
  return Number.isFinite(m) ? Math.min(12, Math.max(1, m)) : 1;
}

/**
 * ══ THE ONE RULE, HALF TWO: WHAT HAS BEEN COUNTED FOR THE YEAR ══════════════════════════════════════
 *
 * ONE reduction over a person's APPROVED declarations for one assessment year, consumed by BOTH sides:
 *
 *   · `accumulatedInTx` (the screen's Accumulated/Remaining strip, the printed ACCUMULATED column and
 *     the refusal at the write) calls it for the whole year, leaving out the bucket being keyed.
 *   · `prefillTp1FromSelfRelief` (core/payroll) calls it with `throughMonth` = the batch's month and
 *     takes `.total` — the money it feeds the PCB kernel.
 *
 * There is no second implementation of "which rows count" anywhere. That is the fix: before r209 the
 * payroll feed filtered on `approved_month` in SQL and reduced with its own `.reduce()`, while this file
 * filtered on nothing and reduced with a categories-only `accumulate()`. Same two questions, two
 * answers, no error message between them.
 *
 * ── `total` AND `items`/`subItems` ARE NOT THE SAME MONEY, ON PURPOSE ────────────────────────────────
 * `total` is every counted ringgit — the authoritative `tp1_amount` roll-up, which is what payroll takes.
 * `items`/`subItems` are the attribution to the numbered lines of the ASSESSMENT YEAR'S OWN form, and a legacy
 * eight-key or scalar-only row HAS NONE: there is no honest way to split "medicalInsurance" across C4, C11 and C13, and
 * inventing one would produce a refusal citing a number nobody entered. A row entered on ANOTHER year's form has none
 * either (07fa93d7): its `c8` is not this form's `c8`, so adding the two would hold childcare against the SSPN limit.
 * So that money counts in `total` and appears in `sources` flagged `attributed: false` — it is never silently dropped,
 * and the screen prints it under "already counted for this year" so the remaining figure is not a number HR has to trust
 * blindly.
 *
 * ── `sources` IS THE PROVENANCE, NOT A DEBUG AID ────────────────────────────────────────────────────
 * One entry per COUNTED declaration, month order, carrying its deduction month, its Section F approved
 * month, the effective-from the rule above produced, its money and whether that money is attributed. The
 * screen renders it; the reconciliation walks it; a reader who wonders where a figure came from reads it.
 */
export type Tp1CountedSource = {
  id: string;
  /** The form's DEDUCTION MONTH box. Null on a whole-year declaration (every pre-r209 row). */
  deductionMonth: number | null;
  /** Section F's approved-for month, exactly as stored. Null on a row that never went through approval. */
  approvedMonth: number | null;
  /** `tp1EffectiveFromMonth` applied — the month this declaration starts feeding payroll. */
  effectiveFrom: number;
  /** The authoritative `tp1_amount` roll-up for this declaration. */
  amount: number;
  /** True ⇒ this row's money is also in `items`/`subItems`. False ⇒ it counts in `total` only. */
  attributed: boolean;
};

export type Tp1Accumulated = {
  /** Per item code of the assessment year's form — the sum of that item's `amount` across the counted rows. */
  items: Record<string, number>;
  /** Per item code, then per lettered sub-line code. */
  subItems: Record<string, Record<string, number>>;
};

export type Tp1Counted = Tp1Accumulated & {
  /** Every counted ringgit — attributed or not. THE figure `prefillTp1FromSelfRelief` feeds. */
  total: number;
  /** The part of `total` with no attribution to this year's items (legacy rows, and rows on another year's form). */
  unattributedTotal: number;
  /** Where `total` came from, one entry per counted declaration, in effective-from then month order. */
  sources: Tp1CountedSource[];
};

export type Tp1CountableRow = {
  id: string;
  /** The declaration's own year: which form its item codes have to be on to be attributed. */
  assessmentYear: number;
  deductionMonth: number | null;
  approvedMonth: number | null;
  createdAt: Date;
  tp1Amount: number | string;
  categories: Tp1Categories | null;
};

export type Tp1CountOptions = {
  /**
   * Count only declarations effective through this month (`tp1EffectiveFromMonth <= throughMonth`).
   * `null` ⇒ the whole year, which is what an ANNUAL limit check has to ask: a relief approved from June
   * still consumes 2026's allowance when HR keys March, even though payroll will not take it until June.
   */
  throughMonth: number | null;
  /**
   * Leave one deduction-month bucket out. The screen and the write pass the month being keyed, because
   * "already claimed" means the OTHER months — otherwise correcting an approved month would be refused
   * by the very figure it replaces. Absent ⇒ count every bucket, which is what payroll wants.
   * A `deductionMonth` of `null` is the month-LESS bucket and is a legitimate thing to exclude, so this
   * is an object rather than a nullable number: absence and "the null bucket" are different requests.
   */
  excluding?: { deductionMonth: number | null };
};

export function tp1CountForYear(
  approvedRows: readonly Tp1CountableRow[],
  opts: Tp1CountOptions,
): Tp1Counted {
  const through = opts.throughMonth == null ? null : Math.trunc(Number(opts.throughMonth));
  // ⚠️ NARROW TO WHAT WAS IN FORCE **BEFORE** COLLAPSING, NOT AFTER. The order of these two steps is the
  // whole correctness of this function, and getting it the other way round loses money silently.
  //
  // `collapseTp1ApprovedByMonth` is newest-wins per deduction month. Ask it first and it hands back the
  // LATEST row for March — which may be a correction whose Section F effective month is August. Filtering
  // that result by `effectiveFrom <= May` then drops it, and March contributes NOTHING to May, even though
  // the row it superseded was approved from March and was genuinely in force all along. A correction keyed
  // in August therefore reaches back and deletes the original's money from every month between.
  //
  // Concretely, and this is reachable through the shipped UI: an employee with March RM 1,000 (approved
  // from March) plus an August correction to RM 1,500 (approved from August) counted 0 through May —
  // HR opens /payroll/transactions/tp1/2026/3, submits the correction, types 8 in the free 1–12 Section F
  // box, and every batch for March–July created or reprocessed afterwards feeds 0 instead of 1,000.
  //
  // Narrowing first asks the right question — "of the declarations in force by `through`, which is newest
  // for each month" — so a later correction supersedes its predecessor only from the month it takes
  // effect, and the earlier figure keeps standing until then. r201 filtered before collapsing for exactly
  // this reason (c0fbe661: WHERE approvedMonth IS NULL OR approvedMonth <= month, then collapse and sum);
  // the r209 rework reordered them and that was the regression.
  const inForce =
    through == null ? approvedRows : approvedRows.filter((r) => tp1EffectiveFromMonth(r) <= through);
  const counted = collapseTp1ApprovedByMonth(inForce)
    .filter((r) => (opts.excluding ? r.deductionMonth !== opts.excluding.deductionMonth : true))
    .sort(
      (a, b) =>
        tp1EffectiveFromMonth(a) - tp1EffectiveFromMonth(b) ||
        (a.deductionMonth ?? 0) - (b.deductionMonth ?? 0),
    );

  const out: Tp1Counted = { items: {}, subItems: {}, total: 0, unattributedTotal: 0, sources: [] };
  for (const row of counted) {
    const amount = round2(Number(row.tp1Amount ?? 0));
    const cat = isTp1FormCategories(row.categories) && row.categories.form === tp1CatalogueFor(row.assessmentYear).form ? row.categories : null;
    const attributed = cat != null;
    out.total = round2(out.total + amount);
    if (!attributed) out.unattributedTotal = round2(out.unattributedTotal + amount);
    out.sources.push({
      id: row.id,
      deductionMonth: row.deductionMonth,
      approvedMonth: row.approvedMonth,
      effectiveFrom: tp1EffectiveFromMonth(row),
      amount,
      attributed,
    });
    if (!cat) continue; // a legacy row, or one on another year's form — its money is in `total`; see the note above
    for (const source of [cat.items ?? {}, cat.rebates ?? {}]) {
      for (const [code, entry] of Object.entries(source)) {
        out.items[code] = round2((out.items[code] ?? 0) + Number(entry?.amount ?? 0));
        for (const [sub, v] of Object.entries(entry?.subItems ?? {})) {
          const bucket = (out.subItems[code] ??= {});
          bucket[sub] = round2((bucket[sub] ?? 0) + Number(v ?? 0));
        }
      }
    }
  }
  return out;
}

/**
 * 72d1a390 (r352) — THE SECTION D REBATE IN FORCE BY A MONTH: zakat paid otherwise than through
 * salary, D1(a), plus the Umrah / religious-travel departure levy, D1(b).
 *
 * ── IN FORCE BY THE MONTH, NOT CLAIMED FOR IT — AND THE DIFFERENCE IS THE EMPLOYEE'S MONEY ─────────
 * The obvious reading of rule 15 ("treated as zakat for current month in the month claimed") is "the
 * row whose deduction month is this month", and that reading silently loses money. A claim FOR March
 * that HR only approves in August is in force from August, and March is long paid — so a per-month read
 * offsets it in neither month and the employee keeps the over-deduction this item exists to end. The
 * caller therefore treats this as a running total and feeds
 *     max(0, inForceByNow − alreadyOffsetByUs)
 * replaying its own payslips for the second term, which is `resolveTp1Feed`'s shape for Section C and is
 * self-correcting under a late approval, a correction and a re-run alike. This function owns only the
 * first term; it deliberately does not know what has been fed.
 *
 * ── THE ORDER OF THE TWO STEPS IS `tp1CountForYear`'S, DELIBERATELY ─────────────────────────────────
 * Narrow to what was in force by the month, THEN collapse newest-wins. The long note on that function
 * records the money this ordering loses when it is reversed — an August correction reaching back and
 * deleting March's figure from every month between — and a second spelling of the rule here would be
 * free to drift from it. Same helpers, same sequence, same reason.
 *
 * ── WHAT IT DOES NOT DO ────────────────────────────────────────────────────────────────────────────
 * It does not apply a limit: the paper form prints no annual limit against either D1 line and
 * the catalogue records both as `limit: null` under ADR-0008 (no unsourced statutory number).
 * It reads the rebates of whatever form the row is on: D1(a) and D1(b) are the same two lines on every one so far.
 * It does not read `amount` when sub-lines are present — the form posts D1 as sub-lines only
 * (`tp1_rebates_d1_sub_a` / `_b`), and summing both would double the claim.
 */
export function tp1RebateInForce(approvedRows: readonly Tp1CountableRow[], throughMonth: number): number {
  const m = Math.trunc(Number(throughMonth));
  if (!Number.isFinite(m)) return 0;
  const inForce = approvedRows.filter((r) => tp1EffectiveFromMonth(r) <= m);
  let total = 0;
  for (const row of collapseTp1ApprovedByMonth(inForce)) {
    const cat = isTp1FormCategories(row.categories) ? row.categories : null;
    if (!cat) continue; // a legacy row carries no attributed rebate; its money is Section C only
    for (const entry of Object.values(cat.rebates ?? {})) {
      const subs = Object.values(entry?.subItems ?? {});
      total = subs.length
        ? subs.reduce((s, v) => round2(s + Number(v ?? 0)), total)
        : round2(total + Number(entry?.amount ?? 0));
    }
  }
  return round2(Math.max(0, total));
}

/**
 * The check the reporter actually asked for: "the system stops an over-claim before payroll ever sees
 * it". Accumulated + this claim against the annual limit, per item AND per lettered sub-line, with the
 * SHORTFALL named in the message — "by RM 300.00" is actionable; "invalid" is not.
 *
 * Only lines with a sourced limit are checked (ADR-0008). A `perSubLimit` item has no group limit to
 * check and its bands are caught by the sub-line pass below, which is the same pass that catches an
 * ordinary item's "(Limited RM…)" sub-line — one rule, not two.
 */
function assertWithinRemaining(categories: Tp1FormCategories, catalogue: Tp1Catalogue, prior: Tp1Accumulated): void {
  const check = (
    where: { item: string; sub: string | null },
    limit: number | null,
    claim: number,
    already: number,
  ) => {
    if (limit == null || claim <= 0) return;
    const total = round2(already + claim);
    if (total <= limit) return;
    const over = round2(total - limit);
    // ⚠️ THE NUMBER THE SCREEN CLAMPS TO. limit − already, floored at zero — never the limit. It has
    // always been computed here; since r352 it also leaves this function as data, so the box the reader
    // is keying into can be reduced to exactly the figure this refusal would have named.
    const remaining = Math.max(0, round2(limit - already));
    const label = where.sub == null ? where.item.toUpperCase() : `${where.item.toUpperCase()}(${where.sub})`;
    throw new Tp1LimitError(
      {
        code: 'annualRemaining',
        label,
        item: where.item,
        sub: where.sub,
        limit,
        already,
        claim,
        remaining,
        over,
      },
      // Unchanged wording: the API path, the logs and the existing refusal tests read `.message`.
      `${label} exceeds its annual limit of RM ${limit.toFixed(2)} by RM ${over.toFixed(2)}. ` +
        `RM ${already.toFixed(2)} has already been approved for this assessment year, ` +
        `so at most RM ${remaining.toFixed(2)} can be claimed now.`,
    );
  };
  for (const def of [...catalogue.items, ...catalogue.rebates]) {
    const entry = (categories.items[def.code] ?? categories.rebates?.[def.code]) as Tp1ItemAmounts | undefined;
    if (!entry) continue;
    if (!def.perSubLimit) {
      check({ item: def.code, sub: null }, def.limit, Number(entry.amount ?? 0), prior.items[def.code] ?? 0);
    }
    for (const sub of def.subItems) {
      check(
        { item: def.code, sub: sub.code },
        sub.limit,
        Number((entry.subItems ?? {})[sub.code] ?? 0),
        prior.subItems[def.code]?.[sub.code] ?? 0,
      );
    }
  }
}

/**
 * Resolve the write input into a validated year, roll-up amount, and (optional) categories.
 * - When `categories` carries a `form`, the CATALOGUE path runs, on the assessment year's own form. A payload marked
 *   with another year's form is refused (`Tp1OtherFormError`), never read as if it were this year's.
 * - When `categories` is the legacy eight-key object, the legacy path runs UNCHANGED. Rows written
 *   before 7ad37961 keep being readable, editable and payroll-feeding exactly as they were — this is the
 *   branch that makes that true, and it is why `TP1_CATEGORY_KEYS` is still exported from db/schema.
 * - When only a scalar `tp1Amount` is supplied (legacy / API callers), it is validated as a single amount
 *   and no `categories` breakdown is stored (row stays scalar-only, categories NULL).
 */
function resolveInput(p: Tp1WriteInput): { year: number; amount: number; categories: Tp1Categories | null } {
  const year = validateYear(p.assessmentYear);
  if (p.categories) {
    const { categories, amount } =
      p.categories.form != null
        ? validateCatalogueCategories(p.categories, year)
        : validateCategories(p.categories, year);
    return { year, amount, categories };
  }
  const amount = validateAmount(p.tp1Amount, 'Relief amount');
  if (amount > TP1_MAX) throw new TaxReliefError(`Relief amount must not exceed ${TP1_MAX}.`);
  return { year, amount, categories: null };
}

export type Tp1WriteInput = {
  /** Optional optimistic token; Mine always supplies one. Legacy API callers retain their contract. */
  expectedRevision?: string;
  assessmentYear: number;
  /** Scalar total — accepted for legacy/API callers when no `categories` breakdown is provided. */
  tp1Amount?: number;
  /** Structured breakdown: the assessment year's catalogue payload (a2f1fa24 legacy shape still accepted). */
  categories?: Partial<Record<string, unknown>>;
  /** The official form's DEDUCTION MONTH (1–12). Absent ⇒ a whole-year declaration, as before. */
  deductionMonth?: number | string | null;
  /**
   * Section E — the employee declaration tick, as an EXPLICIT boolean.
   *
   * RULE 17: the transport never reads this by presence. A hidden input is ALWAYS submitted, so a form
   * that asked "did the `declarationAccepted` field arrive?" would answer yes for an unticked box. The
   * action reads the VALUE ('yes' / 'no') and passes the decision here already made.
   */
  declarationAccepted?: boolean;
};

/** Every state a TP1 record can be in (migration 0448). */
export type Tp1Status = 'draft' | 'submitted' | 'approved' | 'rejected' | 'cancelled';

export type Tp1Row = {
  id: string;
  assessmentYear: number;
  status: Tp1Status;
  tp1Amount: number;
  categories: Tp1Categories | null;
  submittedAt: Date | null;
  createdAt: Date;
  /** 0449 — the form's DEDUCTION MONTH; null on every declaration written before this round. */
  deductionMonth: number | null;
  /** Section E: when the employee confirmed the declaration. */
  declaredAt: Date | null;
  /** Section F. */
  approvedBy: string | null;
  approvedAt: Date | null;
  approvedMonth: number | null;
  approvedYear: number | null;
  approverPosition: string | null;
  /**
   * Section F's "Name" box — the approver, RESOLVED THROUGH `approved_by` rather than copied onto the
   * row, so a renamed user is never two different names on two different screens (db/schema.ts says so
   * at the column, and this is the join that makes the sentence true rather than aspirational).
   *
   * NULL when nobody has approved yet or when the approving login has no (unvoided) person behind it (a
   * service principal) — the declaration is returned either way, and the screen and the printed form both
   * render an absent name as blank rather than as a name they invented. Named through
   * app.actor_display_names (0bf0b3f9 D3 option A), so a company-scoped administrator still sees an
   * approver whose person row lies outside their companies.
   */
  approvedByName: string | null;
};

/** The column list every single-row read shares, so a new column can never reach one read and not another. */
const TP1_ROW_COLUMNS = {
  id: tp1Relief.id,
  assessmentYear: tp1Relief.assessmentYear,
  status: tp1Relief.status,
  tp1Amount: tp1Relief.tp1Amount,
  categories: tp1Relief.categories,
  submittedAt: tp1Relief.submittedAt,
  createdAt: tp1Relief.createdAt,
  deductionMonth: tp1Relief.deductionMonth,
  declaredAt: tp1Relief.declaredAt,
  approvedBy: tp1Relief.approvedBy,
  approvedAt: tp1Relief.approvedAt,
  approvedMonth: tp1Relief.approvedMonth,
  approvedYear: tp1Relief.approvedYear,
  approverPosition: tp1Relief.approverPosition,
} as const;

type Tp1RowRaw = { [K in keyof typeof TP1_ROW_COLUMNS]: unknown };

// 0bf0b3f9 D3 option A: Section F's Name box (Tp1Row.approvedByName) is no longer a left join app_user → person under the
// reader's row security; every read that selects TP1_ROW_COLUMNS hands its rows here, which names the approvers through
// app.actor_display_names in one statement for the rows read.
async function toTp1RowsTx(tx: Tx, rows: readonly Tp1RowRaw[]): Promise<Tp1Row[]> {
  const names = await actorDisplayNamesTx(tx, rows.map((row) => (typeof row.approvedBy === 'string' ? row.approvedBy : null)));
  return rows.map((row) => ({ ...row, tp1Amount: Number(row.tp1Amount), categories: row.categories ?? null,
    approvedByName: typeof row.approvedBy === 'string' ? names.get(row.approvedBy) ?? null : null }) as Tp1Row);
}

function requirePerson(ctx: SessionContext): string {
  if (!ctx.personId) throw new TaxReliefError('This account is not linked to an employee profile.');
  return ctx.personId;
}

/** Mine binds the actual login, not a caller-supplied Person, even when that login also administers Payroll. */
async function assertMyTp1OwnerTx(tx:Tx,personId:string,lock=true) {
  // A read-only snapshot (listMyTp1DeclarationsSnapshot) cannot take, and needs no, row lock: it reads the login as of its snapshot.
  const rows=await tx.execute(myTp1OwnerSql(personId,lock));
  if(!rows.length)throw new TaxReliefError('This account is not linked to this employee profile.');
}
const myTp1OwnerSql=(personId:string,lock:boolean)=>sql`select u.id from public.app_user u where u.id=app.current_user_id() and u.tenant_id=app.current_tenant_id() and u.person_id=${personId}::uuid and u.archived_at is null and not app.login_blocked(u.id) and app.principal_snapshot_current() and app.is_self_person(${personId}::uuid)${lock?sql` for share`:sql``}`;

/**
 * Admin-on-behalf gate (Standardize-TP1, item 0cde61f3). The `*ForPerson` entry points let an HR admin
 * open/maintain ANOTHER employee's TP1 declaration — the SAME single tp1_relief master row the employee
 * edits on /me, so there is exactly one declaration per person per year (no duplicate store). The DB is the
 * real backstop: the tp1_relief RLS policy is `app.can_see_person(person_id)` for both USING and WITH CHECK
 * (self OR admin), so a non-admin session physically cannot read or write a peer's row. This service gate
 * fails fast BEFORE the DB, and `personId` is always resolved server-side from the selected employment —
 * never a raw form field. actorOf(ctx) records the HR admin as the event actor.
 */
function requireAdminTarget(ctx: SessionContext, personId: string | null | undefined): string {
  if (!isAdmin(ctx)) {
    throw new TaxReliefError('Only an HR administrator can maintain another employee’s TP1 declaration.');
  }
  if (!personId) throw new TaxReliefError('Select an employee before maintaining a TP1 declaration.');
  return personId;
}

type Tp1RevisionSource = {
  id:string; status:string; tp1Amount:number|string; categories:unknown; declaredAt:Date|null;
  approvedBy:string|null; approvedAt:Date|null; approvedMonth:number|null; approvedYear:number|null;
  approverPosition:string|null;
};
/** Opaque change token over canonical claim and consent; no second financial record. */
export function tp1Revision(row:Tp1RevisionSource|null):string {
  if(!row)return 'new';
  return createHash('sha256').update(JSON.stringify([row.id,row.status,Number(row.tp1Amount),row.categories,
    row.declaredAt?.toISOString()??null,row.approvedBy,row.approvedAt?.toISOString()??null,
    row.approvedMonth,row.approvedYear,row.approverPosition])).digest('hex');
}
async function lockTp1YearTx(tx:Tx,ctx:SessionContext,personId:string,year:number) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tp1|${ctx.tenantId}|${personId}|${year}`},0))`);
}
async function checkTp1RevisionTx(tx:Tx,ctx:SessionContext,personId:string,year:number,month:number|null,expected:string|undefined) {
  await lockTp1YearTx(tx,ctx,personId,year);
  if(expected===undefined)return;
  const [latest]=await tx.select().from(tp1Relief).where(and(eq(tp1Relief.personId,personId),sql`app.principal_snapshot_current() AND app.is_self_person(${tp1Relief.personId})`,eq(tp1Relief.assessmentYear,year),month==null?isNull(tp1Relief.deductionMonth):eq(tp1Relief.deductionMonth,month)))
    .orderBy(desc(tp1Relief.createdAt),desc(tp1Relief.id)).limit(1);
  if(tp1Revision(latest??null)!==expected)throw new Tp1ChangedError();
}

/** The latest TP1 row for the caller for an assessment year (RLS-scoped). Read-only, no event. */
export function getTp1(
  ctx: SessionContext,
  p: { assessmentYear: number },
): Promise<Tp1Row | null> {
  return getTp1ForPersonId(ctx, requirePerson(ctx), p.assessmentYear);
}

/** Admin-on-behalf read: the latest TP1 row for a SELECTED employee + year (same master row the employee
 *  reads). Admin-gated; RLS confines the read to self+admin. Read-only, no event. */
export async function getTp1ForPerson(
  ctx: SessionContext,
  p: { personId: string; assessmentYear: number },
): Promise<Tp1Row | null> {
  return getTp1ForPersonId(ctx, requireAdminTarget(ctx, p.personId), p.assessmentYear);
}

/** Internal person-keyed read shared by the self and admin entry points (identical query + shape). */
function getTp1ForPersonId(
  ctx: SessionContext,
  personId: string,
  assessmentYear: number,
): Promise<Tp1Row | null> {
  const year = Math.trunc(Number(assessmentYear));
  return withTenant(ctx, async (tx): Promise<Tp1Row | null> => {
    const [row] = await tx
      .select(TP1_ROW_COLUMNS)
      .from(tp1Relief)
      .where(and(eq(tp1Relief.personId, personId), eq(tp1Relief.assessmentYear, year)))
      .orderBy(desc(tp1Relief.createdAt))
      .limit(1);
    return row ? (await toTp1RowsTx(tx, [row]))[0] : null;
  });
}

/** One TP1 row by id, for a person already resolved by the caller. Read-only, RLS-scoped, no event. */
function getTp1RowById(ctx: SessionContext, personId: string, id: string, ownOnly=false): Promise<Tp1Row | null> {
  return withTenant(ctx, async (tx): Promise<Tp1Row | null> => {
    const [row] = await tx
      .select(TP1_ROW_COLUMNS)
      .from(tp1Relief)
      .where(and(eq(tp1Relief.id, id), eq(tp1Relief.personId, personId),ownOnly?sql`app.principal_snapshot_current() AND app.is_self_person(${tp1Relief.personId})`:undefined))
      .limit(1);
    return row ? (await toTp1RowsTx(tx, [row]))[0] : null;
  });
}

/** Admin-on-behalf read of ONE declaration by id (the month form's own read). Admin-gated. */
export async function getTp1ByIdForPerson(
  ctx: SessionContext,
  p: { personId: string; id: string },
): Promise<Tp1Row | null> {
  return getTp1RowById(ctx, requireAdminTarget(ctx, p.personId), p.id);
}

/** Exact owned declaration, with the same bare absence for foreign and unknown IDs. */
export function getMyTp1ById(ctx: SessionContext, p: {id: string}): Promise<Tp1Row | null> {
  const personId = requirePerson(ctx);
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(p.id)) return Promise.resolve(null);
  return getTp1RowById(ctx, personId, p.id, true);
}

/** Retained versions of one owned month; null remains the recorded month-less bucket. */
export function listMyTp1Versions(ctx: SessionContext, p: {assessmentYear:number; deductionMonth:number|null}): Promise<Tp1Row[]> {
  const personId=requirePerson(ctx), year=validateYear(p.assessmentYear), month=validateMonth(p.deductionMonth,'Deduction month');
  return withTenant(ctx,async tx => toTp1RowsTx(tx,await tx.select(TP1_ROW_COLUMNS).from(tp1Relief)
    .where(and(eq(tp1Relief.personId,personId),sql`app.principal_snapshot_current() AND app.is_self_person(${tp1Relief.personId})`,eq(tp1Relief.assessmentYear,year),month==null?isNull(tp1Relief.deductionMonth):eq(tp1Relief.deductionMonth,month)))
    .orderBy(desc(tp1Relief.createdAt),desc(tp1Relief.id))));
}

/**
 * The latest APPROVED TP1 for a person + year, effective for a given deduction month — i.e. the WINNING
 * declaration for that point in the year (7ad37961; was `getLatestSubmittedTp1` before the approval gate
 * existed).
 *
 * ⚠️ THIS IS ONE ROW, NOT THE YEAR'S TOTAL. Since a year now holds up to twelve declarations and the
 * screen teaches HR to enter each month's INCREMENT, the figure `prefillTp1FromSelfRelief` feeds is the
 * SUM of the winning row per effective month (`tp1CountForYear`) — not this row. Use this to ask "is
 * there an approved declaration in force for month M, and which row is it"; never as the annual relief.
 *
 * TWO PREDICATES, AND BOTH MATTER:
 *   status = 'approved'         Section F consent gates the feed. A submitted-but-unapproved declaration
 *                               is an employee's claim, not an employer's instruction to payroll.
 *   tp1EffectiveFromMonth <= M  the form's own effective-from box. A relief approved from June must not
 *                               reduce March's tax.
 *
 * ⚠️ THE SECOND PREDICATE IS APPLIED IN TYPESCRIPT, DELIBERATELY (r209). It used to be a SQL
 * `or(isNull(approved_month), approved_month <= month)`, which is a SECOND spelling of
 * `tp1EffectiveFromMonth` — and a second spelling is how this round's defect happened in the first
 * place. The rule has exactly one home; every caller reads it from there. The row count per person-year
 * is at most twelve, so filtering after the read costs nothing.
 *
 * THE MIGRATION IS WHAT MAKES THIS SAFE ON LIVE DATA. Every declaration that existed before this round is
 * 'submitted', so this predicate would have withheld relief from all of them; 0449 stamps them approved,
 * effective from the month they were approved. If that backfill did not run, this function is where the
 * lights go out — and silently, because "no approved declaration" is indistinguishable from "nobody
 * declared anything".
 *
 * `month` is optional so a historical view can ask "what is approved for this year at all". RLS-scoped
 * (self + admin). Read-only, no event.
 */
export function getLatestApprovedTp1(
  ctx: SessionContext,
  p: { personId: string; assessmentYear: number; deductionMonth?: number },
): Promise<Tp1Row | null> {
  const year = Math.trunc(Number(p.assessmentYear));
  const month = p.deductionMonth == null ? null : Math.trunc(Number(p.deductionMonth));
  return withTenant(ctx, async (tx): Promise<Tp1Row | null> => {
    const rows = await tx
      .select(TP1_ROW_COLUMNS)
      .from(tp1Relief)
      .where(
        and(
          eq(tp1Relief.personId, p.personId),
          eq(tp1Relief.assessmentYear, year),
          eq(tp1Relief.status, 'approved'),
        ),
      )
      .orderBy(desc(tp1Relief.createdAt));
    const inForce = (await toTp1RowsTx(tx, rows))
      .filter((r) => month == null || tp1EffectiveFromMonth(r) <= month);
    return inForce[0] ?? null;
  });
}

/**
 * The ACCUMULATED column of the official form: what this person already has APPROVED this assessment
 * year, per item and per lettered sub-line, EXCLUDING the deduction month being declared. Drives the
 * limit / current / accumulated / remaining strip on the declaration screen, the ACCUMULATED column on
 * the printed form, AND the refusal at the write.
 *
 * `deductionMonth` IS REQUIRED, AND THAT IS THE POINT. Every surface has to name the month it is asking
 * about, because "already claimed" means the OTHER months: the HR month page passes its own month, the
 * PDF passes the month of the row it prints, /me passes `null` (self-service declares for the year and
 * writes a month-less row), and `submitTp1ForPersonId` passes the month it is about to write. All four
 * land in `accumulatedInTx`, so the number the screen shows as remaining IS the number the server
 * enforces — one implementation, not two that agree today.
 *
 * IT RETURNS MONEY AND PROVENANCE, NOT JUST ATTRIBUTION (r209). `total` is every counted ringgit and
 * `sources` says where each came from, so the screen can print what has already been counted for the
 * year — including the declarations carried forward from before this form, whose money reaches payroll
 * but attributes to no numbered item. That figure used to be invisible on the screen and present in the
 * payslip; see `tp1CountForYear`.
 *
 * THE LIMIT CHECK ASKS FOR THE WHOLE YEAR (`throughMonth: null`), NOT "as at this month". An annual
 * limit is annual: a relief already approved from June consumes 2026's allowance even while HR is keying
 * March, and hiding it would let the year's total exceed the limit one month at a time. The payroll feed
 * asks the SAME function for the same year with `throughMonth` set to the batch's month, because what it
 * needs is the money in force NOW. One rule, two questions, one implementation.
 */
export function getTp1AccumulatedForPerson(
  ctx: SessionContext,
  p: { personId: string; assessmentYear: number; deductionMonth: number | null },
): Promise<Tp1Counted> {
  return readAccumulated(ctx, requireAdminTarget(ctx, p.personId), p.assessmentYear, p.deductionMonth);
}

/** The employee's own view of the same figures on /me (month-less: self-service declares for the year). */
export function getTp1Accumulated(
  ctx: SessionContext,
  p: { assessmentYear: number; deductionMonth: number | null },
): Promise<Tp1Counted> {
  return readAccumulated(ctx, requirePerson(ctx), p.assessmentYear, p.deductionMonth);
}

function readAccumulated(
  ctx: SessionContext,
  personId: string,
  assessmentYear: number,
  deductionMonth: number | null,
): Promise<Tp1Counted> {
  const year = Math.trunc(Number(assessmentYear));
  return withTenant(ctx, (tx) => accumulatedInTx(tx, personId, year, deductionMonth));
}

/**
 * The APPROVED declarations of one person for one assessment year, in the shape `tp1CountForYear` reduces.
 * EVERY caller of the rule — this file's limit check, the screen, the printed form, the payroll feed and
 * the reconciliation — starts from this column list, so a column the rule needs can never reach one side
 * and not the other. The month filter is deliberately NOT in SQL: `tp1EffectiveFromMonth` is the rule and
 * it lives in TypeScript, and a WHERE clause repeating it is exactly the second implementation this round
 * exists to delete.
 */
export const TP1_COUNTABLE_COLUMNS = {
  id: tp1Relief.id,
  assessmentYear: tp1Relief.assessmentYear,
  deductionMonth: tp1Relief.deductionMonth,
  approvedMonth: tp1Relief.approvedMonth,
  createdAt: tp1Relief.createdAt,
  tp1Amount: tp1Relief.tp1Amount,
  categories: tp1Relief.categories,
} as const;

/** The WHERE every counted read shares: this person, this assessment year, approved only. */
export const tp1CountableWhere = (personId: string, assessmentYear: number) =>
  and(
    eq(tp1Relief.personId, personId),
    eq(tp1Relief.assessmentYear, assessmentYear),
    eq(tp1Relief.status, 'approved'),
  );

/**
 * THE function — the read every surface and the write itself go through. Kept `tx`-shaped so the refusal
 * inside `submitTp1ForPersonId` runs the identical query in its own transaction rather than a
 * second implementation that drifts.
 */
async function accumulatedInTx(
  tx: Tx,
  personId: string,
  assessmentYear: number,
  deductionMonth: number | null,
): Promise<Tp1Counted> {
  const rows = await tx
    .select(TP1_COUNTABLE_COLUMNS)
    .from(tp1Relief)
    .where(tp1CountableWhere(personId, assessmentYear));
  const month = deductionMonth == null ? null : Math.trunc(Number(deductionMonth));
  return tp1CountForYear(rows, { throughMonth: null, excluding: { deductionMonth: month } });
}

/**
 * ══ THE RECONCILIATION THE PLAN PROMISED ════════════════════════════════════════════════════════════
 *
 * For one person and one assessment year: month by month, what the SCREEN accounts for and what the
 * PAYROLL FEED takes. Both come from `tp1CountForYear` over the same rows, which is the point — before
 * r209 they came from two implementations that disagreed by the whole of every legacy declaration, and
 * nothing anywhere compared them.
 *
 * `agrees` is therefore true by construction TODAY, and that is the guard, not a weakness: the day
 * somebody re-forks one of the two paths this read starts reporting `false`, and the round's
 * reconciliation test (test/tp1-counted-contract.test.ts) drives the REAL payroll write against these
 * figures so the equality is proved end to end rather than asserted in prose.
 *
 * Admin-gated and RLS-scoped like every other read here. No event: it is a read.
 */
export type Tp1MonthReconciliation = {
  month: number;
  /** What this month is owed computed from ONLY the declarations that existed by it — later-dated rows
   *  withheld. Independent of `fed` by construction, which is what makes `agrees` falsifiable. */
  counted: number;
  /** Money `prefillTp1FromSelfRelief` feeds a batch for this month. */
  fed: number;
  agrees: boolean;
};

export type Tp1Reconciliation = {
  personId: string;
  assessmentYear: number;
  months: Tp1MonthReconciliation[];
  /** Every counted declaration for the year, whatever month it becomes effective. */
  sources: Tp1CountedSource[];
  /** The part of the year's money with no attribution to the year's own items. */
  unattributedTotal: number;
  /** True when no later-dated declaration changes what an earlier month is owed. This is the release
   *  gate the plan promised, and it CAN fail: reordering the collapse and the narrowing in
   *  `tp1CountForYear` breaks it on any employee holding a correction. */
  agrees: boolean;
};

export function reconcileTp1ForYear(
  ctx: SessionContext,
  p: { personId: string; assessmentYear: number },
): Promise<Tp1Reconciliation> {
  const personId = requireAdminTarget(ctx, p.personId);
  const year = Math.trunc(Number(p.assessmentYear));
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select(TP1_COUNTABLE_COLUMNS)
      .from(tp1Relief)
      .where(tp1CountableWhere(personId, year));
    const whole = tp1CountForYear(rows, { throughMonth: null });
    const months: Tp1MonthReconciliation[] = [];
    for (let month = 1; month <= 12; month++) {
      const fed = tp1CountForYear(rows, { throughMonth: month }).total;
      // ⚠️ THE COMPARISON HAS TO USE A SET THIS FUNCTION DID NOT ALREADY COLLAPSE, or it proves nothing.
      //
      // The previous version derived `counted` by filtering `whole.sources` — the collapse of the WHOLE
      // year — and compared it to `tp1CountForYear(rows, { throughMonth: month })`. Both sides were the
      // same collapsed set narrowed by the same predicate, so `agrees` was an algebraic identity: true
      // for every possible input, including the one where a later correction had silently deleted an
      // earlier month's money. A gate that cannot fail is worse than no gate, because the round then
      // reports it as evidence.
      //
      // `counted` is now computed from ONLY the rows that already existed by this month — every row whose
      // effective month is later is withheld entirely. That is the independent question: does a
      // declaration approved from a LATER month change what this month is owed? It must not. This is
      // exactly the defect r209 introduced and this file was corrected for, and unlike the identity above
      // it fails loudly when the collapse and the narrowing are reordered.
      const asKnownThen = rows.filter((r) => tp1EffectiveFromMonth(r) <= month);
      const counted = tp1CountForYear(asKnownThen, { throughMonth: month }).total;
      months.push({ month, counted, fed, agrees: counted === fed });
    }
    return {
      personId,
      assessmentYear: year,
      months,
      sources: whole.sources,
      unattributedTotal: whole.unattributedTotal,
      agrees: months.every((m) => m.agrees),
    };
  });
}

/**
 * One row per ASSESSMENT YEAR for a selected employee — the TP1 Relief screen's "Transaction history"
 * (feedback 3e3d3fb2). Admin-gated (requireAdminTarget); RLS confines the read to self+admin.
 *
 * WHAT A ROW IS, AND WHY IT IS NOT ONE PER tp1_relief ROW. `tp1_relief` is APPEND-ONLY: a correction
 * INSERTs another submitted row and the LATEST one wins (submitTp1ForPersonId, and the
 * `orderBy(desc(createdAt)).limit(1)` in getTp1ForPersonId that every read goes through). The superseded
 * rows are version history, not records — listing them would show HR three "2026" lines of which only one
 * is the declaration, and clicking any of them would open the same single per-year form. So this collapses
 * to the winning row per year and reports how many versions sit behind it (`versions`), which is the fact
 * a reader actually wants from the older rows.
 *
 * THE LATEST-WINS RULE IS COPIED, NOT REINVENTED: newest `created_at` within the year, tie-broken on `id`
 * so two runs of this list can never disagree about which row won. (getTp1ForPersonId does not tie-break —
 * on the microsecond-identical created_at that would need, Postgres picks; the tie-break here only makes
 * THIS list deterministic, it cannot make the pair disagree in any case that is not already arbitrary.)
 *
 * `tp1_relief` HAS NO updated_at COLUMN — a draft is UPDATEd in place, so "last saved" for a draft is its
 * created_at (when the draft was started) and for a submitted row its submitted_at. Both are returned; the
 * screen decides. Adding an updated_at is a migration, deliberately not taken for a UI change.
 *
 * Read-only, no domain event (pure SELECT).
 */
export type Tp1DeclarationSummary = {
  id: string;
  assessmentYear: number;
  status: Tp1Status;
  /** The authoritative server-computed annual total on the winning row. */
  tp1Amount: number;
  submittedAt: Date | null;
  createdAt: Date;
  /** How many append-only rows exist for this year, the winning one included (1 ⇒ no corrections). */
  versions: number;
};

export async function listTp1DeclarationsForPerson(
  ctx: SessionContext,
  p: { personId: string },
): Promise<Tp1DeclarationSummary[]> {
  const personId = requireAdminTarget(ctx, p.personId);
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({
        id: tp1Relief.id,
        assessmentYear: tp1Relief.assessmentYear,
        status: tp1Relief.status,
        tp1Amount: tp1Relief.tp1Amount,
        submittedAt: tp1Relief.submittedAt,
        createdAt: tp1Relief.createdAt,
      })
      .from(tp1Relief)
      .where(eq(tp1Relief.personId, personId))
      .orderBy(desc(tp1Relief.assessmentYear), desc(tp1Relief.createdAt), desc(tp1Relief.id));
    const byYear = new Map<number, Tp1DeclarationSummary>();
    for (const r of rows) {
      const won = byYear.get(r.assessmentYear);
      if (won) {
        won.versions += 1; // an older, superseded row — counted, never listed
        continue;
      }
      byYear.set(r.assessmentYear, { ...r, tp1Amount: Number(r.tp1Amount), versions: 1 });
    }
    return [...byYear.values()];
  });
}

/**
 * ONE ROW PER DEDUCTION MONTH for a selected employee within ONE assessment year — the TP1 Relief
 * screen's record list as the reporter sketched it (January / February / March, with a status, the
 * current relief and a View or Edit).
 *
 * ── THIS DELIBERATELY REVERSES HALF OF THE 3e3d3fb2 RULE, AND KEEPS THE OTHER HALF ──────────────────
 * `listTp1DeclarationsForPerson` above collapses to ONE ROW PER ASSESSMENT YEAR, and its header explains
 * why: `tp1_relief` is append-only, so listing every row would show HR three "2026" lines of which only
 * one is the declaration. That reasoning was correct for a world with one declaration per year, and item
 * 7ad37961 changes that world: the official form has a DEDUCTION MONTH box, so a year legitimately holds
 * up to twelve declarations and collapsing them would hide eleven real records.
 *
 * WHAT IS KEPT, UNCHANGED, IS THE PART THAT WAS NEVER ABOUT YEARS: a CORRECTION must not produce two
 * competing lines for the same month. So this collapses per MONTH — newest created_at wins within the
 * month, tie-broken on id so two runs can never disagree — and reports the superseded rows as `versions`.
 * That is the same rule, applied at the grain the form actually has.
 *
 * ROWS WITH NO MONTH ARE NOT INVENTED INTO ONE. Every declaration written before this round has
 * `deduction_month` NULL: it was a whole-year declaration and was never keyed against a month. They
 * collapse into a single month-less line (sorted last) that the screen labels for what it is. Stamping
 * them "January" would be writing a fact about a statutory record that nobody entered.
 *
 * Admin-gated (requireAdminTarget); RLS confines the read to self + admin. Read-only, no event.
 */
export type Tp1MonthDeclaration = Tp1DeclarationSummary & {
  /** 1–12, or null for a pre-7ad37961 whole-year declaration. */
  deductionMonth: number | null;
  approvedAt: Date | null;
  approvedMonth: number | null;
  /** Latest saved draft event; old records without that evidence retain their creation timestamp. */
  lastSavedAt?: Date;
};

/**
 * Every declaration for a person, one row per (year, month), newest year first.
 *
 * 27605faa — `assessmentYear` IS NOW OPTIONAL, and omitting it returns EVERY year. The reporter's point:
 * the Transaction History is a history, and being made to pick an Assessment Year before any record
 * appears is a filter masquerading as a precondition. Passing a year still behaves exactly as before.
 *
 * ⚠️ THE COLLAPSE KEY HAD TO GAIN THE YEAR, and this is the trap the change turns on. The append-only
 * table holds several rows per month (a correction is another row; the newest wins and the rest are
 * counted as `versions`). That collapse used to key on the MONTH alone, which is sound while the query
 * is fenced to one year — and silently wrong the moment it is not: January 2025 and January 2026 would
 * land in the same bucket, one of them would be reported as a "version" of the other, and a whole year's
 * declaration would vanish from the list while inflating another's version count.
 */
export async function listTp1DeclarationsForPersonYear(
  ctx: SessionContext,
  p: { personId: string; assessmentYear?: number },
): Promise<Tp1MonthDeclaration[]> {
  return listTp1MonthDeclarations(ctx, requireAdminTarget(ctx, p.personId), p.assessmentYear);
}

/** Mine never accepts a subject, including when the caller also has payroll administration rights. */
export function listMyTp1Declarations(
  ctx: SessionContext, p: {assessmentYear?: number} = {},
): Promise<Tp1MonthDeclaration[]> {
  return listTp1MonthDeclarations(ctx, requirePerson(ctx), p.assessmentYear, true);
}

/** listMyTp1Declarations for the read-only Before payroll checklist (core/pre-salary/person-items.ts): the same owner
 * check, rows and projection behind the same Payroll module gate, read in ONE REPEATABLE READ READ ONLY snapshot without
 * the payroll-history barrier (core/payroll-history-lock.ts). The barrier keeps a multi-statement READ COMMITTED read
 * from straddling a history correction. Both statements here read one snapshot, taken at the transaction's first
 * statement, so they are atomic against every writer transaction; the barrier could only delay this read until an
 * in-flight writer committed (the reasoning of core/payroll-self-metadata.ts). Nothing is written; inside the
 * request's shared snapshot (db/shared-read.ts) it needs no transaction of its own. Every other caller keeps the
 * barrier and the row lock. */
export function listMyTp1DeclarationsSnapshot(ctx: SessionContext, p: {assessmentYear?: number} = {}): Promise<Tp1MonthDeclaration[]> {
  const personId = requirePerson(ctx);
  const year = p.assessmentYear == null ? null : validateYear(p.assessmentYear);
  return withPayrollSnapshotTenant(ctx, async (tx) => {
    await assertMyTp1OwnerTx(tx, personId, false);
    return tp1MonthDeclarationsTx(tx, personId, year);
  });
}

/** listMyTp1DeclarationsSnapshot in the one-statement Before payroll read (core/pre-salary/before-payroll-bundle.ts): its
 * owner check (the same statement, as an EXISTS) and its rows (the same select, predicate and order). null where the
 * owner refuses before reading (no person, an invalid year). */
export function listMyTp1DeclarationsSnapshotBundleSql(ctx: SessionContext, p: {assessmentYear?: number} = {}) {
  if (!ctx.personId) return null;
  let year: number | null;
  try { year = p.assessmentYear == null ? null : validateYear(p.assessmentYear); } catch { return null; }
  return sql`jsonb_build_object('owner',exists(${myTp1OwnerSql(ctx.personId, false)}),
   'rows',${jsonRowsSql({ row: jsonFieldsSql(TP1_MONTH_FIELDS), from: sql`${tp1Relief}`, where: tp1MonthWhere(ctx.personId, year),
     order: sql`${tp1Relief.createdAt} desc, ${tp1Relief.id} desc` })})`;
}
/** The owner's result over those rows, or null when the owner check finds no row (the owner itself then refuses). */
export function listMyTp1DeclarationsSnapshotFromBundle(value: unknown): Tp1MonthDeclaration[] | null {
  const raw = value as { owner: boolean; rows: unknown };
  if (raw.owner !== true) return null;
  return tp1MonthDeclarationsFrom(decodeJsonFieldRows(TP1_MONTH_FIELDS, raw.rows) as Tp1MonthRow[]);
}

function listTp1MonthDeclarations(ctx: SessionContext, personId: string, assessmentYear?: number, ownOnly=false): Promise<Tp1MonthDeclaration[]> {
  // Validated only when supplied: an absent year is "every year", not year zero.
  const year = assessmentYear == null ? null : validateYear(assessmentYear);
  return withTenant(ctx, async (tx) => {
    if(ownOnly)await assertMyTp1OwnerTx(tx,personId);
    return tp1MonthDeclarationsTx(tx, personId, year);
  });
}
async function tp1MonthDeclarationsTx(tx: Tx, personId: string, year: number | null): Promise<Tp1MonthDeclaration[]> {
    const rows = await tx
      .select(TP1_MONTH_FIELDS)
      .from(tp1Relief)
      .where(tp1MonthWhere(personId, year))
      .orderBy(desc(tp1Relief.createdAt), desc(tp1Relief.id));
    return tp1MonthDeclarationsFrom(rows);
}
const tp1MonthWhere = (personId: string, year: number | null) => year == null
          ? eq(tp1Relief.personId, personId)
          : and(eq(tp1Relief.personId, personId), eq(tp1Relief.assessmentYear, year));
const TP1_MONTH_FIELDS = {
        id: tp1Relief.id,
        assessmentYear: tp1Relief.assessmentYear,
        status: tp1Relief.status,
        tp1Amount: tp1Relief.tp1Amount,
        submittedAt: tp1Relief.submittedAt,
        createdAt: tp1Relief.createdAt,
        deductionMonth: tp1Relief.deductionMonth,
        // Keep outer references qualified: single-table SELECT interpolation strips column qualifiers,
        // which would otherwise compare the event against its own id and fall back to creation time.
        lastSavedAt:sql<Date>`coalesce((select max(ev.occurred_at) from public.domain_event ev
          where ev.tenant_id=tp1_relief.tenant_id and ev.aggregate_type='tp1-relief'
            and ev.aggregate_id=tp1_relief.id and ev.event_type='tp1.draft.saved'),${tp1Relief.createdAt})`
          .mapWith(tp1Relief.createdAt),
        approvedAt: tp1Relief.approvedAt,
        approvedMonth: tp1Relief.approvedMonth,
};
type Tp1MonthRow = Omit<Tp1MonthDeclaration, 'tp1Amount' | 'versions'> & { tp1Amount: string; lastSavedAt: Date };
function tp1MonthDeclarationsFrom(rows: readonly Tp1MonthRow[]): Tp1MonthDeclaration[] {
    // KEYED ON YEAR **AND** MONTH — see the header on why the month alone is unsound once the query is
    // not fenced to one year. `0` is the bucket for a month-less legacy row: a real month is 1–12, so it
    // cannot collide with one.
    const byYearMonth = new Map<string, Tp1MonthDeclaration>();
    for (const r of rows) {
      const key = `${r.assessmentYear}|${r.deductionMonth ?? 0}`;
      const won = byYearMonth.get(key);
      if (won) {
        won.versions += 1; // an older, superseded row for the SAME month — counted, never listed
        continue;
      }
      byYearMonth.set(key, { ...r, tp1Amount: Number(r.tp1Amount), versions: 1 });
    }
    // Newest YEAR first, then January first within it, and the month-less legacy line last rather than
    // ahead of January. For a single-year call this is the same order it has always produced.
    return [...byYearMonth.values()].sort(
      (a, b) =>
        b.assessmentYear - a.assessmentYear || (a.deductionMonth ?? 99) - (b.deductionMonth ?? 99),
    );
}

/**
 * SECTIONS A AND B of the official form, read from the records that already hold them (7ad37961).
 *
 * "These should normally be system-populated rather than manually re-keyed" is the reporter's own
 * sentence, and it is the whole design of these two sections: A1/A2 come from the employing company's
 * Malaysian statutory record, B1/B2/B3 from the person and their statutory profile. The screen renders
 * them READ-ONLY. Nobody types a tax number onto a form when the system already knows it, and nobody
 * gets to type a DIFFERENT one.
 *
 * EVERY FIELD IS NULLABLE and an absent value renders as an em dash rather than a blank that looks
 * filled. A2 in particular: `myinvois_tin` is the TIN the form asks for and `lhdn_employer_no` is the
 * "E" number, which is NOT the same identifier — so the TIN falls back to nothing rather than to the E
 * number. Printing an E number in a TIN box is a wrong-figure defect on a statutory form.
 *
 * B2 is "Identity Card/Passport Number": the IC when there is one, otherwise the passport, which is the
 * order the form's own slash implies and the order every other MY statutory read in this repo uses.
 *
 * RLS-scoped through withTenant; the caller has already resolved and scope-guarded the employment.
 * Read-only, no event.
 */
export type Tp1FormIdentity = {
  employer: { name: string; tin: string | null } | null;
  employee: { name: string; idNumber: string | null; tin: string | null };
};

export function getTp1FormIdentity(
  ctx: SessionContext,
  p: { personId: string; companyId?: string | null },
  ownOnly=false,
): Promise<Tp1FormIdentity> {
  return withTenant(ctx, async (tx): Promise<Tp1FormIdentity> => {
    if(ownOnly)await assertMyTp1OwnerTx(tx,p.personId);
    // The HR screen already knows which employment the reader selected and passes its company. The
    // employee's own screen does not, so the company is resolved from their employment here rather than
    // making /me guess — and a person with no employment simply has no Section A, which is the honest
    // answer for an account not linked to one.
    const companyId =
      p.companyId ??
      (
        await tx
          .select({ companyId: employment.companyId })
          .from(employment)
          .where(eq(employment.personId, p.personId))
          .orderBy(desc(employment.hiredOn))
          .limit(1)
      )[0]?.companyId ??
      null;
    const [[co], [ident], [who]] = await Promise.all([
      companyId
        ? tx
        // A1 is the EMPLOYER'S NAME on a statutory form, so it is the LEGAL name, never a trading
        // short name. `company.legal_name` is the only name this table holds and it is the right one.
            .select({ name: company.legalName, tin: companyStatutoryMy.myinvoisTin })
            .from(company)
            .leftJoin(companyStatutoryMy, eq(companyStatutoryMy.companyId, company.id))
            .where(eq(company.id, companyId))
            .limit(1)
        : Promise.resolve([]),
      tx
        .select({
          ic: employeeStatutoryMy.icNumber,
          passport: employeeStatutoryMy.passportNumber,
          taxNumber: employeeStatutoryMy.taxNumber,
        })
        .from(employeeStatutoryMy)
        .where(eq(employeeStatutoryMy.personId, p.personId))
        .limit(1),
      tx.select({ fullName: person.fullName }).from(person).where(eq(person.id, p.personId)).limit(1),
    ]);
    return {
      employer: co ? { name: co.name, tin: co.tin ?? null } : null,
      employee: {
        name: who?.fullName ?? '',
        idNumber: ident?.ic?.trim() || ident?.passport?.trim() || null,
        tin: ident?.taxNumber?.trim() || null,
      },
    };
  });
}

/** Distinct assessment years the caller has TP1 rows for (drives the year selector + historical view). */
export function listTp1Years(ctx: SessionContext): Promise<number[]> {
  return listTp1YearsForPersonId(ctx, requirePerson(ctx));
}

/** Admin-on-behalf: distinct assessment years a SELECTED employee has TP1 rows for. Admin-gated. */
export async function listTp1YearsForPerson(ctx: SessionContext, p: { personId: string }): Promise<number[]> {
  return listTp1YearsForPersonId(ctx, requireAdminTarget(ctx, p.personId));
}

function listTp1YearsForPersonId(ctx: SessionContext, personId: string): Promise<number[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .selectDistinct({ year: tp1Relief.assessmentYear })
      .from(tp1Relief)
      .where(eq(tp1Relief.personId, personId))
      .orderBy(desc(tp1Relief.assessmentYear));
    return rows.map((r) => r.year);
  });
}

/**
 * Save the single editable DRAFT for an assessment year: UPDATE the open draft if present, else INSERT.
 * A submitted row is never touched here (a submitted year is corrected via `submitTp1`).
 */
export function saveTp1Draft(ctx: SessionContext, p: Tp1WriteInput): Promise<{ id: string }> {
  return saveTp1DraftForPersonId(ctx, requirePerson(ctx), p);
}

/** Admin-on-behalf draft save: UPSERT the SELECTED employee's editable draft for a year. Admin-gated;
 *  writes the SAME master row the employee edits; HR is recorded as the event actor. */
export async function saveTp1DraftForPerson(
  ctx: SessionContext,
  p: { personId: string } & Tp1WriteInput,
): Promise<{ id: string }> {
  return saveTp1DraftForPersonId(ctx, requireAdminTarget(ctx, p.personId), p);
}

async function saveTp1DraftForPersonId(
  ctx: SessionContext,
  personId: string,
  p: Tp1WriteInput,
  ownOnly=false,
): Promise<{ id: string }> {
  const { year, amount, categories } = resolveInput(p);
  const deductionMonth = validateMonth(p.deductionMonth, 'Deduction month');
  // PDPA Layer-0: list the changed FIELD names only — never the cleartext amounts.
  const fields = categories ? ['tp1Amount', 'categories'] : ['tp1Amount'];
  if (deductionMonth != null) fields.push('deductionMonth');
  const isCatalogue = isTp1FormCategories(categories);
  return withTenant(ctx, async (tx) => {
    if(ownOnly)await assertMyTp1OwnerTx(tx,personId);
    await checkTp1RevisionTx(tx,ctx,personId,year,deductionMonth,p.expectedRevision);
    // ⚠️ THE YEAR-TO-DATE CHECK RUNS ON A DRAFT TOO (r352, item 0df7dd44), and until this round it did
    // not. `resolveInput` above has always checked THIS claim on its own — each sub-line against its
    // printed cap, each item against its annual-limit column — but the accumulated check needs the
    // person's other approved months and therefore a transaction, so it lived only in the submit path.
    //
    // The consequence was a draft that saved clean and then refused on submit with a figure the reader
    // had already been told was fine. The reporter's words for the same defect on the submit path were
    // that they "do not receive a clear explanation of why the entry was rejected"; being told a month
    // late is the same complaint. It is the SAME function with the SAME month, so a draft and a
    // submission cannot disagree about what is left to claim.
    //
    // A draft is not money — nothing here reaches payroll until it is submitted AND approved — so this
    // is a guard for the reader, not for the ledger. It refuses rather than clamps: silently rewriting
    // somebody's statutory figure at save time is the thing this item was raised to stop.
    if (isCatalogue) {
      assertWithinRemaining(categories, tp1CatalogueFor(year), await accumulatedInTx(tx, personId, year, deductionMonth));
    }
    // THE OPEN DRAFT IS NOW PER (YEAR, MONTH), not per year. With a deduction month on the record, one
    // draft per year would make keying February overwrite the January draft — a data-loss bug that no
    // type check can see. A month-less save keeps the old behaviour and reuses the month-less draft.
    const [draft] = await tx
      .select({ id: tp1Relief.id, categories: tp1Relief.categories })
      .from(tp1Relief)
      .where(
        and(
          eq(tp1Relief.personId, personId),
          eq(tp1Relief.assessmentYear, year),
          eq(tp1Relief.status, 'draft'),
          deductionMonth == null
            ? isNull(tp1Relief.deductionMonth)
            : eq(tp1Relief.deductionMonth, deductionMonth),
          // An older draft is retained history after submission/correction. Reusing it would save
          // behind the current row and reopen a superseded version instead of the new correction.
          sql`not exists(select 1 from public.tp1_relief newer
            where newer.tenant_id=${tp1Relief.tenantId} and newer.person_id=${tp1Relief.personId}
              and newer.assessment_year=${tp1Relief.assessmentYear}
              and newer.deduction_month is not distinct from ${tp1Relief.deductionMonth}
              and (newer.created_at,newer.id)>(${tp1Relief.createdAt},${tp1Relief.id}))`,
        ),
      )
      .orderBy(desc(tp1Relief.createdAt),desc(tp1Relief.id))
      .limit(1);
    // 07fa93d7 — a draft on ANOTHER year's form is not overwritten: a new draft starts beside it and becomes the current
    // one, and the old one stays readable as an earlier version, exactly as it was entered.
    const sameForm = !isCatalogue || !isTp1FormCategories(draft?.categories) || draft.categories.form === categories.form;
    let id: string;
    if (draft && sameForm) {
      await tx
        .update(tp1Relief)
        .set({ tp1Amount: amount.toFixed(2), categories, deductionMonth })
        .where(eq(tp1Relief.id, draft.id));
      id = draft.id;
    } else {
      const [row] = await tx
        .insert(tp1Relief)
        .values({
          tenantId: ctx.tenantId,
          personId,
          assessmentYear: year,
          status: 'draft',
          tp1Amount: amount.toFixed(2),
          categories,
          deductionMonth,
        })
        .returning({ id: tp1Relief.id });
      id = row.id;
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'tp1-relief',
      aggregateId: id,
      eventType: 'tp1.draft.saved',
      actor: actorOf(ctx),
      subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, personId),
      // PDPA Layer-0 (ADR-0030): reference the row + year + field NAMES, NEVER the cleartext amounts — the
      // event is subject-readable, so the amounts must live only on the RLS-protected tp1_relief row.
      payload: { tp1ReliefId: id, assessmentYear: year, deductionMonth, fields },
    });
    return { id };
  });
}

/**
 * Submit a TP1 declaration for an assessment year: INSERT a new SUBMITTED row (a correction is just another
 * append — latest-submitted wins). Never closes/supersedes a prior row.
 */
export function submitTp1(ctx: SessionContext, p: Tp1WriteInput): Promise<{ id: string }> {
  return submitTp1ForPersonId(ctx, requirePerson(ctx), p);
}

/** Admin-on-behalf submit: INSERT a SUBMITTED correction for the SELECTED employee (latest-submitted
 *  wins, history kept). Admin-gated; writes the SAME master row the employee reads; HR is the actor. */
export async function submitTp1ForPerson(
  ctx: SessionContext,
  p: { personId: string } & Tp1WriteInput,
): Promise<{ id: string }> {
  return submitTp1ForPersonId(ctx, requireAdminTarget(ctx, p.personId), p);
}

async function submitTp1ForPersonId(
  ctx: SessionContext,
  personId: string,
  p: Tp1WriteInput,
  ownOnly=false,
): Promise<{ id: string }> {
  const { year, amount, categories } = resolveInput(p);
  const deductionMonth = validateMonth(p.deductionMonth, 'Deduction month');
  const fields = categories ? ['tp1Amount', 'categories'] : ['tp1Amount'];
  if (deductionMonth != null) fields.push('deductionMonth');
  // Section E. The declaration is what makes a submission a DECLARATION — the paper form carries the
  // s.113(1)(b) acknowledgement above the signature, and submitting without it would file an unsigned
  // statutory form. The catalogue shape requires it; a legacy scalar/eight-key caller (the API path
  // and every pre-7ad37961 test fixture) submits as it always did, because demanding a tick from a
  // caller that has no form to tick it on would break the shape this round promised to keep working.
  const isCatalogue = isTp1FormCategories(categories);
  if (isCatalogue && p.declarationAccepted !== true) {
    throw new TaxReliefError('Tick the employee declaration (Section E) before submitting this TP1.');
  }
  return withTenant(ctx, async (tx) => {
    if(ownOnly)await assertMyTp1OwnerTx(tx,personId);
    await checkTp1RevisionTx(tx,ctx,personId,year,deductionMonth,p.expectedRevision);
    // The person-year lock above serializes claims and consent before this canonical headroom check.
    if (isCatalogue) {
      // THE SAME FUNCTION THE SCREEN CALLS, with the month this row is about to be written against — so
      // a correction to an already-approved month is measured against the REST of the year and not
      // against the figure it is replacing, and so the strip and this refusal can never disagree.
      assertWithinRemaining(categories, tp1CatalogueFor(year), await accumulatedInTx(tx, personId, year, deductionMonth));
    }
    const [row] = await tx
      .insert(tp1Relief)
      .values({
        tenantId: ctx.tenantId,
        personId,
        assessmentYear: year,
        status: 'submitted',
        tp1Amount: amount.toFixed(2),
        categories,
        submittedAt: sql`now()`,
        deductionMonth,
        // Server-stamped, never client-supplied: a declaration date the browser could set is not
        // evidence of anything.
        declaredAt: isCatalogue ? sql`now()` : null,
      })
      .returning({ id: tp1Relief.id });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'tp1-relief',
      aggregateId: row.id,
      eventType: 'tp1.submitted',
      actor: actorOf(ctx),
      subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, personId),
      // PDPA Layer-0: reference the field NAMES only — the amounts live on the RLS-protected row.
      payload: { tp1ReliefId: row.id, assessmentYear: year, deductionMonth, fields },
    });
    return { id: row.id };
  });
}

// ═══════════════════════════════════════════════════════════════════════════════════════════════════
// SECTION F — EMPLOYER CONSENT (7ad37961, ADR-0081)
// ═══════════════════════════════════════════════════════════════════════════════════════════════════
//
// Approve / reject / cancel a submitted declaration. ADMIN ONLY, through the SAME `requireAdminTarget`
// gate the on-behalf writers use — an employee cannot approve their own claim, which is the entire point
// of the section, and the tp1_relief RLS policy is the backstop underneath it.
//
// APPROVAL IS AN UPDATE, NOT AN APPEND, and that is the one place this file departs from the append-only
// shape. A decision is a fact ABOUT a row, not a new declaration: appending an approved COPY would put
// two rows in the same month, and the month list would then have to decide which is the record — which
// is exactly the ambiguity the append-only latest-wins rule exists to avoid for CLAIMS. The history is
// not lost: every decision appends a DomainEvent carrying who, when and which fields.
//
// PDPA Layer-0 (ADR-0030): the payloads carry the row id, year, month and the changed FIELD NAMES. Never
// an amount — the event log is subject-readable and the figures live only on the RLS-protected row.

export type Tp1DecisionInput = {
  personId: string;
  /** The declaration being decided. Resolved against the person, so an id from another person 404s. */
  id: string;
  /** Section F "approved for the deduction of MONTH / YEAR". Approve only. */
  approvedMonth?: number | string | null;
  approvedYear?: number | string | null;
  /** Section F "Position" — a fact about the moment of approval, so it is stored, not derived. */
  approverPosition?: string | null;
};

/**
 * 27605faa — AN ADMINISTRATOR MAY NOT APPROVE THEIR OWN TAX RELIEF.
 *
 * ⚠️ THIS CLOSES A HOLE THAT WAS ALREADY OPEN, and the item's plan said so in writing before it was
 * approved. `requireAdminTarget` checks `isAdmin(ctx)` and NOTHING ELSE — no self test — so until now an
 * HR administrator could approve their own TP1 declaration. TP1 relief reduces PCB, which is money, and
 * every other approval in this product already refuses a decider who is the subject: attendance
 * (`assertCanDecide`, core/approvals.ts) and leave both do.
 *
 * Nobody had walked through it — measured on production 2026-09-21, two approvals carry an approver and
 * ZERO are self-approved — which is exactly why it was safe to close: it breaks nothing that exists. The
 * reason it belongs in THIS item is that the same round adds a one-press "submit and approve", and a
 * one-press hole is a very different thing from a two-screen one.
 *
 * THE RULE IS `assertCanDecide`'s, MIRRORED INCLUDING ITS ESCAPE HATCH: blocked for an hr_admin, allowed
 * for a super_admin, so a company whose only administrator is also an employee is not stranded with a
 * declaration nobody can approve. Copying the shape rather than inventing a second one is deliberate —
 * two spellings of "you may not decide your own" is how one of them quietly stops matching the other.
 *
 * ⚠️ IT LIVES HERE AND NOT IN THE COMBINED ACTION. Putting it in the one-press path would leave the
 * two-step screen — the same buttons, one page apart — still able to do it.
 */
function refuseSelfApproval(ctx: SessionContext, subjectPersonId: string): void {
  const roles = ctx.roles ?? [];
  if (roles.includes('super_admin')) return;
  if (ctx.personId != null && ctx.personId === subjectPersonId) {
    throw new TaxReliefError(
      'You cannot approve your own TP1 declaration — it has been submitted and needs a second person.',
    );
  }
}

/** Section F: the employer consents, and the declaration starts feeding payroll from `approvedMonth`. */
export async function approveTp1ForPerson(ctx: SessionContext, p: Tp1DecisionInput): Promise<{ id: string }> {
  const personId = requireAdminTarget(ctx, p.personId);
  // BEFORE the row is read, so the refusal cannot depend on what is in it.
  refuseSelfApproval(ctx, personId);
  const current = await getTp1RowById(ctx, personId, p.id);
  if (!current) throw new TaxReliefError('That TP1 declaration was not found.');
  if (current.status !== 'submitted') {
    throw new TaxReliefError('Only a submitted TP1 declaration can be approved.');
  }
  const approvedMonth = validateMonth(p.approvedMonth ?? current.deductionMonth ?? 1, 'Approved month') ?? 1;
  const approvedYear = validateYear(Number(p.approvedYear ?? current.assessmentYear));
  const position = p.approverPosition == null ? null : String(p.approverPosition).trim().slice(0, 200) || null;
  return decide(ctx, personId, current, 'approved', 'tp1.approved', {
    approvedBy: ctx.userId ?? null,
    approvedAt: sql`now()`,
    approvedMonth,
    approvedYear,
    approverPosition: position,
  });
}

/** Section F refused. The row stops being a candidate for the payroll feed; nothing is deleted. */
export async function rejectTp1ForPerson(ctx: SessionContext, p: Tp1DecisionInput): Promise<{ id: string }> {
  const personId = requireAdminTarget(ctx, p.personId);
  const current = await getTp1RowById(ctx, personId, p.id);
  if (!current) throw new TaxReliefError('That TP1 declaration was not found.');
  if (current.status !== 'submitted') {
    throw new TaxReliefError('Only a submitted TP1 declaration can be rejected.');
  }
  return decide(ctx, personId, current, 'rejected', 'tp1.rejected', {
    approvedBy: ctx.userId ?? null,
    approvedAt: sql`now()`,
  });
}

/**
 * Withdraw a declaration. Unlike reject, an ALREADY APPROVED row may be cancelled — that is the whole
 * use: a relief approved in error is stopped from feeding the next run. A cancelled row keeps its
 * approval stamps, because "who approved this, and when, before it was cancelled" is the audit question.
 */
export async function cancelTp1ForPerson(ctx: SessionContext, p: Tp1DecisionInput): Promise<{ id: string }> {
  const personId = requireAdminTarget(ctx, p.personId);
  const current = await getTp1RowById(ctx, personId, p.id);
  if (!current) throw new TaxReliefError('That TP1 declaration was not found.');
  if (current.status !== 'submitted' && current.status !== 'approved') {
    throw new TaxReliefError('Only a submitted or approved TP1 declaration can be cancelled.');
  }
  return decide(ctx, personId, current, 'cancelled', 'tp1.cancelled', {});
}

/**
 * 27605faa — DISCARD A DRAFT, which until now could not be removed by any means.
 *
 * THE GAP, and it is wider than the ticket reported. The ticket asked to "delete an existing TP1 Relief
 * record". A submitted or approved one could already be CANCELLED (above) — the right answer for a tax
 * record, because it keeps the history. A DRAFT could not: `cancelTp1ForPerson` refuses anything that is
 * not submitted or approved, so a draft somebody started and abandoned stayed on the screen forever.
 * Measured on production 2026-09-21: two such drafts, unreachable by any path.
 *
 * ⚠️ STILL NOT A ROW DELETE. `tp1_relief` is a tax record and its history is the point, so this writes
 * status 'cancelled' through the SAME `decide()` writer the other three decisions use — which is what
 * stops a new stamp reaching one path and not another, and what makes the discard show up in the event
 * log as an act somebody performed rather than as a row that silently stopped existing.
 *
 * DRAFT AND ONLY DRAFT. A submitted declaration has been declared to the employer and an approved one is
 * feeding payroll; both keep `cancelTp1ForPerson`, which is a different act with a different meaning.
 * Refusing every other status here rather than widening the one above keeps those two meanings apart.
 */
export async function discardTp1DraftForPerson(
  ctx: SessionContext,
  p: Tp1DecisionInput,
): Promise<{ id: string }> {
  const personId = requireAdminTarget(ctx, p.personId);
  const current = await getTp1RowById(ctx, personId, p.id);
  if (!current) throw new TaxReliefError('That TP1 declaration was not found.');
  if (current.status !== 'draft') {
    throw new TaxReliefError('Only a draft TP1 declaration can be discarded.');
  }
  return decide(ctx, personId, current, 'cancelled', 'tp1.cancelled', {});
}

/** The one write + event both decisions share, so a new stamp can never reach one path and not another. */
async function decide(
  ctx: SessionContext,
  personId: string,
  current: Tp1Row,
  status: Tp1Status,
  eventType: 'tp1.approved' | 'tp1.rejected' | 'tp1.cancelled',
  stamps: Record<string, unknown>,
): Promise<{ id: string }> {
  return withTenant(ctx, async (tx) => {
    await lockTp1YearTx(tx,ctx,personId,current.assessmentYear);
    const [live]=await tx.select().from(tp1Relief).where(and(eq(tp1Relief.id,current.id),eq(tp1Relief.personId,personId))).limit(1);
    if(!live || tp1Revision(live)!==tp1Revision(current))throw new Tp1ChangedError();
    await tx
      .update(tp1Relief)
      .set({ status, ...stamps })
      .where(and(eq(tp1Relief.id, current.id), eq(tp1Relief.personId, personId)));
    // 124a979e — only an APPROVED declaration feeds PCB, from its effective month to the end of its assessment year
    // (tp1EffectiveFromMonth, the rule prefillTp1FromSelfRelief applies). Approving one, or cancelling one that was
    // approved, therefore changes those months: mark the person's processed runs in them. A rejection, or a
    // cancellation of a merely submitted declaration, never reached payroll and marks nothing.
    if (status === 'approved' || (status === 'cancelled' && current.status === 'approved')) {
      const effective = tp1EffectiveFromMonth({
        deductionMonth: current.deductionMonth,
        approvedMonth: status === 'approved' ? Number(stamps.approvedMonth ?? current.deductionMonth ?? 1) : current.approvedMonth,
      });
      const { markRunsAffectedByEmploymentChangeTx } = await import('./payroll');
      await markRunsAffectedByEmploymentChangeTx(tx, ctx, {
        personId, category: 'tax_profile',
        from: `${current.assessmentYear}-${String(effective).padStart(2, '0')}-01`,
        until: `${current.assessmentYear + 1}-01-01`,
      });
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'tp1-relief',
      aggregateId: current.id,
      eventType,
      actor: actorOf(ctx),
      subjectEmploymentId: await subjectEmploymentForPerson(tx, ctx.tenantId, personId),
      // Field NAMES only — never an amount (ADR-0030 Layer-0).
      payload: {
        tp1ReliefId: current.id,
        assessmentYear: current.assessmentYear,
        deductionMonth: current.deductionMonth,
        fields: ['status', ...Object.keys(stamps)],
      },
    });
    return { id: current.id };
  });
}

export function getMyTp1FormIdentity(ctx:SessionContext):Promise<Tp1FormIdentity> {
  return getTp1FormIdentity(ctx,{personId:requirePerson(ctx)},true);
}
export function getMyTp1Accumulated(ctx:SessionContext,p:{assessmentYear:number;deductionMonth:number|null}):Promise<Tp1Counted> {
  const personId=requirePerson(ctx),year=validateYear(p.assessmentYear);
  return withTenant(ctx,async tx=>{await assertMyTp1OwnerTx(tx,personId);return accumulatedInTx(tx,personId,year,p.deductionMonth);});
}
function validateMyTp1Write(p:Tp1WriteInput) {
  if(p.assessmentYear<Number(todayInKualaLumpur().slice(0,4)))throw new TaxReliefError('Past assessment years are read-only.');
  if(typeof p.expectedRevision!=='string'||!p.expectedRevision)throw new Tp1ChangedError();
}
export async function saveMyTp1Draft(ctx:SessionContext,p:Tp1WriteInput):Promise<{id:string}> {
  validateMyTp1Write(p);return saveTp1DraftForPersonId(ctx,requirePerson(ctx),p,true);
}
export async function submitMyTp1(ctx:SessionContext,p:Tp1WriteInput):Promise<{id:string}> {
  validateMyTp1Write(p);return submitTp1ForPersonId(ctx,requirePerson(ctx),p,true);
}
