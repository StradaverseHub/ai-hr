import { resolveDisplayCategory, type PayDisplayCategory } from './pay-display-category';
/**
 * Feedback 6b134681 + 417d4937 — ONE ROOT CAUSE, THREE SURFACES.
 *
 * Both board items say the same thing in two shapes: a payroll result screen printed a CATEGORY
 * ("Bonus") or a stale free-text REMARK ("A0020 — DIRECTOR FEE") where the PAY ITEM's own code and
 * description belonged. The information was never lost — the kernel stamps every processed line into
 * `statutory.componentLines` with its code, its name and the figures it contributed to
 * (core/payroll.ts `earningsOf`). What was missing is that each renderer decided for itself which
 * buckets to itemise and how to label a line, so the ESS payslip, the PDF and Transaction View →
 * History could and did disagree about the same ringgit.
 *
 * This module is the single answer to both questions, so the three surfaces cannot drift:
 *
 *   1. WHICH LINES explain a summarised figure  → `payItemLinesForBuckets`
 *   2. HOW A LINE IS LABELLED                   → `payItemLabel` (code + description, never a category)
 *   3. MAY THEY REPLACE THE LUMPED ROW          → `payItemLinesReconcile`
 *
 * THREE RULES THIS FILE EXISTS TO HOLD IN ONE PLACE:
 *
 *  a. READ THE PAYSLIP'S OWN STAMP, never today's pay-item catalogue. A description edited in March must
 *     not rewrite what January's payslip said, and a payslip issued before the stamp existed has no
 *     detail to recover — it yields an empty list, which every caller renders as the grouped row it
 *     always showed (plus the `detailNotRecorded` caption where one exists).
 *
 *     417d4937 CARVES ONE NARROW, DELIBERATE EXCEPTION OUT OF RULE (a), AND ONLY ONE: `recordLines`.
 *     See `recordLineIdentity` below for the whole argument. `componentLines` keep rule (a) untouched —
 *     they were never wrong, which is why Transaction Detail's grid rows were correct all along.
 *
 *  b. NO ARITHMETIC BEYOND COPYING. A bucket's stored contribution is summed and rounded, nothing is
 *     re-derived. That is what makes the itemised rows incapable of disagreeing with the total printed
 *     beside them.
 *
 *  c. RECONCILE BEFORE REPLACING. A payslip whose display categories moved money between boxes
 *     (3c473773 `displayEarnings`) has a stored FIGURE that no longer equals the sum of its lines.
 *     Printing the lines there would put rows on a money document that do not add up to the total above
 *     them, so the named rows replace a grouped row only when they reconcile to it.
 *
 * Pure and dependency-free: imported by `lib/payslip-pdf.ts` (the printed document), the ESS payslip
 * server component and the client History table. No DB, no i18n, no React — deliberately, because a
 * client bundle pulls this in.
 */

/** Which summarised figure a pay item's money landed in. Mirrors the kernel's stamp in core/payroll.ts
 *  `earningsOf` — these names are a STORED contract, not a display choice. */
export type EarningBucket = 'wage' | 'ot' | 'bonus' | 'reimburse' | 'deduct';

/** One `statutory.componentLines` entry, read STRUCTURALLY. Read by shape rather than by importing the
 *  kernel's type so that `lib/` and a client component can use it without dragging core/payroll in. */
export type StoredComponentLine = {
  /** Declaration as this run used it; absent on older snapshots. */
  displayCategory?: string | null;
  inputQuantity?: { qty?: unknown; unit?: unknown } | null;
  code?: string | null;
  name?: string | null;
  amount?: unknown;
  buckets?: { bucket?: string | null; amount?: unknown }[] | null;
  /** a96d320c — the quantity and unit rate the item's rule multiplied, stamped at run time by the kernel
   *  (core/payroll.ts `earningsOf`). Absent on every line written before it shipped and on every item
   *  whose rule is not literally quantity × rate. Read STRUCTURALLY, like the rest of this type. */
  detail?: { qty?: unknown; rate?: unknown; unit?: unknown } | null;
};

/** a96d320c — WHICH LEG OF THE STATUTORY OVERTIME CALCULATION a line describes. A STORED contract (the
 *  pack writes these strings — localization/my/payroll.ts `OvertimeLineKind`); a reader maps it to a
 *  localized label and may never reinterpret it. A value outside this set is DROPPED rather than guessed,
 *  which costs the whole itemisation its reconciliation and therefore prints the grouped row — the
 *  correct outcome for a payslip a later version stamped in a shape this one does not understand. */
export type OtLegKind = 'workday' | 'rest_day' | 'rest_day_excess' | 'holiday' | 'holiday_excess';
export const OT_LEG_KINDS: readonly OtLegKind[] = [
  'workday',
  'rest_day',
  'rest_day_excess',
  'holiday',
  'holiday_excess',
];

/** a96d320c — "10 hours × MYR 36.045": what was multiplied to reach the amount on this line. `unit` is
 *  null for a bare keyed quantity (`qty_rate`), so the renderer prints the count with no unit word. */
export type PayItemRateDetail = { qty: number; rate: number; unit: 'hours' | 'days' | null };

/** A pay item as a renderer needs it: its own code, its own description, and what it contributed.
 *  0f4f9b77 — a keyed Minutes quantity is carried as minutes, exactly as keyed; it is never read as hours. */
export type PayItemInputQuantity = { qty: number; unit: 'hours' | 'days' | 'qty' | 'units' | 'amount' | 'minutes' | null };

/** The payslip word printed after a line's quantity ("10 hours", "2 days", "90 minutes"), as the label key every
 *  renderer resolves from its own catalogue (`me.payslip.*` on screen, PayslipPdfLabels in the document). Null for a
 *  bare count (Qty, Units, a `qty_rate` detail), which is printed with no unit word, exactly as before. One mapping, so
 *  the payslip screen, the History panel and the PDF cannot name a quantity differently. */
export type PayItemQuantityUnitWord = 'hourUnit' | 'hoursUnit' | 'dayUnit' | 'daysUnit' | 'minuteUnit' | 'minutesUnit';
export function payItemQuantityUnitWord(q: { qty: number; unit: string | null }): PayItemQuantityUnitWord | null {
  const one = q.qty === 1;
  if (q.unit === 'hours') return one ? 'hourUnit' : 'hoursUnit';
  if (q.unit === 'days') return one ? 'dayUnit' : 'daysUnit';
  if (q.unit === 'minutes') return one ? 'minuteUnit' : 'minutesUnit';
  return null;
}

export type NamedPayItemLine = {
  inputQuantity?: PayItemInputQuantity;
  code: string | null;
  name: string;
  amount: number;
  /** a96d320c — present ONLY when `round2(qty × rate)` is `amount`, so the factors always explain the
   *  figure beside them. See `payItemLinesForBuckets`. */
  detail?: PayItemRateDetail | null;
  /** a96d320c — set only on a statutory overtime leg, whose NAME is a localized label the renderer owns
   *  rather than a pay item's stored description. `name` is empty on those lines. */
  otLeg?: OtLegKind | null;
};

const n = (v: unknown) => Number(v ?? 0);
const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * `A0040 · MEAL ALLOWANCE` — the pay item's identity, in the one format every screen uses.
 *
 * THE WHOLE POINT OF BOTH BOARD ITEMS. The category (Bonus / Allowance / Overtime) says which box the
 * money landed in; it never gets to stand in for the item's own name. A line with no code prints its
 * description alone rather than an empty prefix, and a line with no description prints its code — an
 * unlabelled row on a payslip is worse than a terse one.
 */
export function payItemLabel(l: { code?: string | null; name?: string | null }): string {
  const code = (l.code ?? '').trim();
  const name = (l.name ?? '').trim();
  if (!code) return name;
  if (!name) return code;
  return `${code} · ${name}`;
}

/**
 * Today's pay-item catalogue, as a renderer needs it: CODE → the item's current description.
 *
 * Keyed by code because that is the only thing a line written months ago and a catalogue row have in
 * common — the id is meaningless to a stored line, and the description is the thing being repaired.
 * Plain data on purpose: it crosses the RSC boundary to the client History table, and a function prop
 * there returns a 500 on every request while tsc, the suite and `next build` all stay green.
 */
export type PayItemNames = Record<string, string>;

/**
 * 417d4937 — HOW A **RECORD LINE** IS LABELLED, AND THE ONE PLACE RULE (a) IS REVERSED.
 *
 * THE DEFECT. r196 taught the kernel to name a consumed one-off's record line from the PAY ITEM
 * (`row.name`) instead of from the transaction's free-text remark (`t.notes`). That fix is FORWARD-ONLY:
 * it takes effect when a run is CALCULATED, and no screen re-derives it afterwards. So a payslip written
 * before that deploy carries "A0020 - DIRECTOR FEE" against pay item A0040 forever, on every surface that
 * prints `statutory.recordLines` — which is exactly what the reporter re-opened Transaction View and saw.
 * Nothing on the plan said the fix could not reach an already-calculated run.
 *
 * WHY REVERSING RULE (a) IS RIGHT **HERE** AND WRONG EVERYWHERE ELSE. Rule (a) protects a figure's
 * PROVENANCE: what January's payslip said about January's money. A TXN-DERIVED record line's `name` is not
 * provenance — before r196 it was a free-text remark that had no defined relationship to the item at all,
 * which is the whole defect. Showing the catalogue's description against the stored CODE is strictly more
 * truthful than showing words that were never that item's. The stated trade-off, which the reporter
 * approved in as many words: an item whose description has since been EDITED will show its current
 * description on an older payroll. The code and the amount are untouched either way.
 *
 * ...AND WHY THAT ARGUMENT DOES NOT REACH THE **BIK** HALF OF THE SAME ARRAY, WHICH IS WHY THERE IS A
 * BRANCH. `statutory.recordLines` is an explicitly MIXED population (core/payroll.ts `PayslipRecordLine`
 * says so): the txn-derived lines `pushTxnLine` writes, and the record-only benefits in kind `earningsOf`
 * writes as `{ code: c.code, name: c.name, …, nonPayable: true }`. A BIK line's `name` IS the pay item's
 * own description as it stood when the run folded it — genuine provenance, of exactly the kind rule (a)
 * exists to protect, and never a remark anyone typed. Repairing it would do two wrong things at once:
 * print today's naming about a month already paid, and caption it "Entered as …", asserting that an
 * operator typed words the SYSTEM generated. So a line stamped `nonPayable: true` is returned untouched.
 *
 * THE DISCRIMINATOR IS THE STORED FLAG, NEVER A RE-DERIVATION. `nonPayable` is stamped at write time
 * (f35f758a, r185) — `false` by `pushTxnLine`, `true` by both BIK push sites — and matching a code back to
 * today's `pay_component.is_non_payable` would answer with today's configuration about last month's pay,
 * which is the same mistake in a different place.
 *
 * AN UNFLAGGED LINE (a payslip calculated before r185) IS REPAIRED, and that is the treatment the kernel
 * already prescribes, not an exception to it: an unflagged list must be read as ONE list, exactly as it is
 * read today, and the only other reader of this flag — `nonPayableLinesOf` in lib/payslip-pdf.ts — takes
 * `=== true` for the same reason, leaving everything else in the ordinary population. Withholding the
 * repair from unflagged lines would instead strand the reporter's own case, whose payslips predate r185.
 * It costs nothing today: the production catalogue has ZERO non-payable pay items (verified 2026-08-10),
 * so no unflagged BIK line exists to mislabel.
 *
 * NOTHING IS REWRITTEN OR HIDDEN. When the stored words differ from the catalogue they are returned as
 * `remark`, for the caller to print underneath. Both are on screen, which is what an audit needs.
 *
 * THE SYNTHETIC CODES NEED NO BRANCH. `TXN_OVERTIME` / `TXN_UNPAID` / `TXN_LEAVE` / `TXN_EARNING` /
 * `TXN_DEDUCTION` (core/payroll.ts `pushTxnLine`) can never match a `pay_component.code`, so their
 * remark-derived names survive by construction rather than by a rule someone has to remember. Same for a
 * code that has been deleted from the catalogue, and for a caller that has no catalogue to hand.
 *
 * `label` IS CODE + DESCRIPTION; `name` IS THE DESCRIPTION ALONE. Both are returned because the surfaces
 * legitimately differ and neither should re-derive the other: the admin screens print the code (an
 * operator reconciles by code), while the EMPLOYEE's own payslip has always printed the description alone
 * and must keep doing so — "TXN_OVERTIME · Overtime (one-off)" is a worse answer for an employee than the
 * words they were shown before, and this item is not licence to change that.
 *
 * NOT APPLIED TO THE PRINTED PDF, deliberately (417d4937 scope). The document's only record-line surface
 * is `nonPayableLines` — the subset the KERNEL stamped `nonPayable: true`, which is empty on every
 * payslip in production and cannot contain the reporter's line (a paid one-off is never non-payable).
 * Wiring a catalogue read into both PDF routes to repair a list that is always empty would buy nothing
 * and would risk the two documents drifting apart if only one were wired.
 */
export function recordLineIdentity(
  l: { code?: string | null; name?: string | null; nonPayable?: boolean | null },
  names?: PayItemNames,
): { label: string; name: string; remark: string | null } {
  const code = (l.code ?? '').trim();
  const stored = (l.name ?? '').trim();
  // A stamped BIK keeps its stored name: that name is the pay item's own description as the run folded it,
  // i.e. provenance rule (a) protects, not a remark. See the docblock. `=== true` on purpose — an unflagged
  // line (pre-r185) is read as the ordinary population, exactly as `nonPayableLinesOf` reads it.
  const current = code && l.nonPayable !== true ? (names?.[code] ?? '').trim() : '';
  if (!current || current === stored) return { label: payItemLabel(l), name: stored, remark: null };
  return { label: payItemLabel({ code, name: current }), name: current, remark: stored || null };
}

/** The stored per-item stamp on a payslip's statutory blob, or an empty list where the run predates it. */
export function storedComponentLines(statutory: unknown): StoredComponentLine[] {
  const st = (statutory ?? {}) as { componentLines?: unknown };
  return Array.isArray(st.componentLines) ? (st.componentLines as StoredComponentLine[]) : [];
}

/**
 * The named pay items behind ONE summarised figure.
 *
 * `buckets` is a list because a single displayed figure can be fed by more than one stored bucket: the
 * payslip's allowance column is `wage + reimburse` (+ a converted OT excess, which the caller appends
 * because it is not a component line). A line that contributed NOTHING to the figure is not a row about
 * it and is dropped — otherwise a zero row would appear under every total in turn.
 */
export function payItemLinesForBuckets(
  lines: StoredComponentLine[],
  buckets: readonly EarningBucket[],
): NamedPayItemLine[] {
  const want = new Set<string>(buckets);
  const out: NamedPayItemLine[] = [];
  for (const l of lines) {
    const amount = round2(
      (l.buckets ?? []).filter((b) => b?.bucket != null && want.has(b.bucket)).reduce((s, b) => s + n(b.amount), 0),
    );
    if (amount === 0) continue;
    // The key is OMITTED, not set to null, when there is no detail: a line off a payslip written before
    // this shipped must be the object it has always been. These lines cross the RSC boundary to the
    // client History table and are compared by value in several tests, so "absent" and "present but
    // empty" are not the same answer.
    const det = rateDetailFor(l, amount);
    out.push({ code: l.code ?? null, name: l.name ?? '', amount, ...(det ? { detail: det } : {}), ...(storedInputQuantity(l, amount) ? { inputQuantity: storedInputQuantity(l, amount)! } : {}) });
  }
  return out;
}

/**
 * a96d320c — THE STORED QUANTITY AND RATE, BUT ONLY AGAINST THE AMOUNT THIS ROW PRINTS.
 *
 * The kernel stamps the detail against the component's WHOLE applied amount. What a row prints is that
 * component's contribution to ONE summarised figure, and the two are not always the same number: a pay
 * item whose money split across buckets — an exempt portion paid untaxed plus a taxable remainder
 * (09b554e9) — contributes part of itself to the allowance line and the rest elsewhere. Captioning the
 * partial row with the factors behind the whole item would print a multiplication that does not produce
 * the figure beside it.
 *
 * So the check is repeated HERE, against the contribution actually being rendered. It is the same rule
 * the itemisation itself lives under (rule c of this file's header: reconcile before replacing), applied
 * one level down. A line that does not satisfy it keeps its name and its amount and loses only the
 * caption, which is exactly the right amount of degradation.
 */
function rateDetailFor(l: StoredComponentLine, amount: number): PayItemRateDetail | null {
  const d = l.detail;
  if (!d) return null;
  const unit = d.unit === 'hours' || d.unit === 'days' ? d.unit : d.unit == null ? null : undefined;
  if (unit === undefined) return null; // a unit this version does not know ⇒ say nothing
  const qty = round2(n(d.qty));
  const rate = n(d.rate);
  if (qty <= 0 || !Number.isFinite(rate)) return null;
  if (round2(qty * rate) !== round2(amount)) return null;
  return { qty, rate, unit };
}

/**
 * a96d320c — THE STATUTORY OVERTIME LEGS THIS PAYSLIP'S OWN RUN RECORDED.
 *
 * `statutory.otDetail` is copied onto the payslip by `generatePayslips` from the `payroll_input` row the
 * attendance prefill stamped (migration 0479), and only when its total still equals the overtime figure
 * the payslip prints. This reads it back as ordinary named lines so the OVERTIME figure is itemised by
 * exactly the mechanism the allowance and bonus figures already are — including the reconciliation guard,
 * which is what makes the rows incapable of disagreeing with the total above them.
 *
 * EVERY LINE IS RE-CHECKED ON READ. `round2(qty × rate) === amount` was true when the kernel wrote it; it
 * is asserted again here because this function is reading a jsonb blob, and a blob is not a type. A leg
 * that fails, or carries a `kind` this version does not know, is DROPPED — which makes the remaining legs
 * fall short of the overtime total, which makes `payItemLinesReconcile` refuse the itemisation, which
 * prints the single grouped Overtime row. Three independent failures all landing on the same safe answer
 * is the design, not a coincidence.
 *
 * Returns an empty list for every payslip issued before this shipped: those runs never recorded the
 * detail and it cannot be recovered — the hours live in attendance, which is correctable after a run.
 */
export function storedOvertimeLines(statutory: unknown): NamedPayItemLine[] {
  const st = (statutory ?? {}) as { otDetail?: unknown };
  const detail = st.otDetail as { lines?: unknown } | null | undefined;
  if (!detail || !Array.isArray(detail.lines)) return [];
  const out: NamedPayItemLine[] = [];
  for (const raw of detail.lines as { kind?: unknown; qty?: unknown; unit?: unknown; rate?: unknown; amount?: unknown }[]) {
    const kind = OT_LEG_KINDS.find((k) => k === raw?.kind);
    if (!kind) continue;
    const unit = raw?.unit === 'hours' || raw?.unit === 'days' ? raw.unit : null;
    if (unit == null) continue;
    const amount = round2(n(raw?.amount));
    const qty = round2(n(raw?.qty));
    const rate = n(raw?.rate);
    if (amount === 0 || qty <= 0 || !Number.isFinite(rate)) continue;
    if (round2(qty * rate) !== amount) continue;
    out.push({ code: null, name: '', amount, detail: { qty, rate, unit }, otLeg: kind });
  }
  return out;
}

/**
 * a96d320c rev 2 — IS THERE ANYTHING ON THIS EARNING LINE?
 *
 * The reporter read their own payslip and found Allowance 0.00, Overtime 0.00 and Bonus 0.00 under a
 * basic salary, and asked for "a payslip as short as the month it describes". This is that rule, and it
 * lives here for the same reason everything else in this file does: the printed document, the employee's
 * own payslip screen and the admin Individual Payslip all render the same three figures, and three copies
 * of one predicate is exactly how `socsoSkbbk > 0` ended up wrong in four places at once
 * (docs/audits/0085-delta-keys-sign-inventory.md).
 *
 * `!== 0`, NOT `> 0`. A figure that went negative is money the reader must be able to see and question,
 * and hiding it would also stop the printed rows adding up to the total beside them — the Class B failure
 * of that same audit, which it calls the worst class precisely because nothing is left on the page to
 * question. Rounded to the sen first, so a stored figure that is 0.0000001 away from zero through a
 * float round-trip does not print a row that says `0.00`.
 *
 * WHAT THIS IS NOT FOR. Not the BASIC SALARY row — it is the one line that says what the employment pays
 * rather than what a pay item added, and on an additional (bonus-only) run "Basic salary 0.00" is the
 * statement that this run did not pay the monthly wage. And emphatically not the statutory deduction
 * lines: EPF, SOCSO, EIS and PCB print at 0.00 on purpose, because there the zero IS the assertion
 * (CLAUDE.md §8, and the reporter approved that exception in writing).
 */
export function earningRowShown(amount: unknown): boolean {
  return round2(n(amount)) !== 0;
}

/**
 * Do these named lines add up to the figure they claim to explain?
 *
 * Half a cent of tolerance, because every input is already rounded to the sen. An empty list NEVER
 * reconciles: a payslip with no stamp would otherwise "reconcile" to a zero figure and silently replace
 * the grouped row with nothing at all.
 */
export function payItemLinesReconcile(lines: NamedPayItemLine[], total: unknown): boolean {
  if (lines.length === 0) return false;
  return Math.abs(round2(lines.reduce((s, l) => s + l.amount, 0)) - round2(n(total))) < 0.005;
}

/** Display-only itemization uses the run's category declaration, never today's catalogue.
 * Older snapshots retain their original bucket inference; reconciliation remains the caller's gate. */
export function payItemLinesForCategory(lines: StoredComponentLine[], category: PayDisplayCategory): NamedPayItemLine[] {
  return lines.flatMap(line => {
    const buckets = (line.buckets ?? []).filter(b =>
      ['wage','ot','bonus','reimburse','deduct'].includes(b.bucket ?? '') &&
      resolveDisplayCategory(line.displayCategory, b.bucket as EarningBucket) === category);
    return payItemLinesForBuckets([{ ...line, buckets }], ['wage','ot','bonus','reimburse','deduct']);
  });
}

export type PayslipQuantitySource = {
  componentCode: string | null;
  consumedByThisRun: boolean;
  quantityEvidenceCurrent?: boolean;
  kind: string;
  amount: string;
  quantity?: string | null;
  unit?: string | null;
};

/** Older slips can use dated inputs when the exact paid results and consumed
 * entries agree by code, count and amount. Input amounts only match evidence. */
export function restorePayItemQuantities(
  lines: NamedPayItemLine[],
  sources: readonly PayslipQuantitySource[],
  kind: 'earning' | 'deduction',
): NamedPayItemLine[] {
  if (sources.length === 0) return lines;
  const restored = new Map<string, PayItemInputQuantity[]>();
  for (const code of new Set(lines.map(line => line.code))) {
    // 2026-11-13 — every deduction code, not only ABSENT: a keyed unpaid-leave day count (unit 'days') is
    // restored the same way, so a grouped row can say "3 days". A bare null unit is still ABSENT-only below.
    if (!code) continue;
    const items = lines.filter(line => line.code === code);
    if (items.some(line => line.detail || line.inputQuantity)) continue;
    const inputs = sources.filter(row => row.consumedByThisRun && row.kind === kind && row.componentCode === code);
    if (items.length !== inputs.length) continue;
    const expectedUnit = kind === 'earning' ? 'hours' : 'days';
    if (inputs.some(row => row.quantityEvidenceCurrent !== true || row.quantity == null || !Number.isFinite(Number(row.quantity)) || Number(row.quantity) < 0 ||
      (row.unit !== expectedUnit && !(code === 'ABSENT' && row.unit == null)))) continue;

    const match = items.map(line => {
      const index = inputs.findIndex(row => round2(Number(row.amount)) === line.amount);
      return index < 0 ? null : inputs.splice(index, 1)[0];
    });
    if (match.some(row => row == null)) continue;
    restored.set(code, match.map(row => ({ qty: Number(row!.quantity), unit: expectedUnit })));
  }
  return lines.map(line => {
    const inputQuantity = line.code ? restored.get(line.code)?.shift() : undefined;
    return inputQuantity ? { ...line, inputQuantity } : line;
  });
}

/** Group saved results by code within one payslip. A quantity is usable only when
 * every contributing result recorded the same unit. Keep a rate only if it still
 * explains the grouped amount. */
export function groupNamedPayItemLines(lines: NamedPayItemLine[], onlyCode?: string): NamedPayItemLine[] {
  const byCode = new Map<string, NamedPayItemLine[]>();
  for (const line of lines) {
    if (!line.code || (onlyCode && line.code !== onlyCode)) continue;
    const group = byCode.get(line.code) ?? [];
    group.push(line);
    byCode.set(line.code, group);
  }

  return lines.flatMap(line => {
    const group = line.code ? byCode.get(line.code) : undefined;
    if (!group || group.length === 1) return [line];
    if (group.length === 0) return [];
    if (group[0] !== line) return [];
    byCode.set(line.code!, []);

    const amount = group.reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0) / 100;
    const combined: NamedPayItemLine = { code: line.code, name: line.name, amount };
    const quantities = group.map(entry => entry.detail ?? entry.inputQuantity);
    const first = quantities[0];
    if (!first || quantities.some(entry => !entry || entry.unit !== first.unit)) return [combined];

    const qty = Number(quantities.reduce((sum, entry) => sum + (entry?.qty ?? 0), 0).toPrecision(15));
    const rate = line.detail?.rate;
    if (rate != null && group.every(entry => entry.detail?.rate === rate) && round2(qty * rate) === amount) {
      combined.detail = { ...line.detail!, qty };
    } else {
      combined.inputQuantity = { qty, unit: first.unit };
    }
    return [combined];
  });
}

export function payslipOvertimeLines(lines: StoredComponentLine[], statutory: unknown, sources: readonly PayslipQuantitySource[] = []): NamedPayItemLine[] {
  const recorded = payItemLinesForCategory(lines, 'overtime');
  const display = (statutory as { displayEarnings?: { overtime?: unknown; bonus?: unknown } } | null)?.displayEarnings;
  let overtime = recorded;
  if (display && !payItemLinesReconcile(recorded, display.overtime)) {
    // Migration 0393 moved OT1_5 into the overtime display total. Some saved slips
    // have that overlay but still lack a category on the historical component lines.
    const legacyLines = lines.filter(line => line.displayCategory == null &&
      line.code?.trim().toUpperCase() === 'OT1_5' &&
      line.buckets?.length === 1 && line.buckets[0].bucket === 'bonus');
    const recovered = payItemLinesForBuckets(legacyLines, ['bonus']);
    const candidate = [...recorded, ...recovered];
    const bonus = payItemLinesForCategory(lines, 'bonus');
    const remainingBonus = round2(bonus.reduce((sum, line) => sum + line.amount, 0) -
      recovered.reduce((sum, line) => sum + line.amount, 0));
    if (recovered.length && display.bonus != null && remainingBonus === round2(n(display.bonus)) &&
      payItemLinesReconcile(candidate, display.overtime)) overtime = candidate;
  }
  return overtime.length ? groupNamedPayItemLines(restorePayItemQuantities(overtime, sources, 'earning')) : storedOvertimeLines(statutory);
}

/** Descriptive transaction quantity, not a rate or a calculated paid allocation. Only a whole saved
 * contribution may carry it; never repeat a whole input beside a partial bucket amount. */
function storedInputQuantity(line: StoredComponentLine, amount: number): PayItemInputQuantity | null {
  const input = line.inputQuantity;
  if (!input || !Number.isFinite(Number(input.qty)) || Number(input.qty) < 0 || round2(n(line.amount)) !== amount) return null;
  if (input.unit != null && !['hours','days','qty','units','amount','minutes'].includes(String(input.unit))) return null;
  return {qty: Number(input.qty), unit: input.unit == null ? null : input.unit as PayItemInputQuantity['unit']};
}
