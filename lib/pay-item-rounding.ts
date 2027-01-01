/**
 * 80728604 — how a calculated Pay Item amount becomes money. One rule, used once per amount, wherever a Pay Item
 * calculation is turned into ringgit and sen: the payroll run, saved formulas, back pay, entered and imported
 * transactions, overtime, attendance deductions and the formula test.
 *
 * Exact decimals throughout. A binary double carries noise (3100 x 10 / 31 is 1000.0000000000001 or 999.9999999999999),
 * and a method that CUTS would turn that noise into a missing sen. So the value is settled at 8 decimals first, and the
 * method is applied once to what is left. Proration comes in as the exact day ratio and is multiplied before it is divided.
 *
 * Not used for Basic Salary, statutory contributions, tax, or the company's rounding of total pay
 * (core/payroll-policy-config.ts applyRounding). Each keeps its own owner.
 *
 * Dependency-free: the settings page loads it in the browser.
 */

/** The methods in the order HR reads them in the Rounding list. `none` is shown as "Exact (no rounding)". */
export const ROUNDING_METHODS = ['none', 'nearest_cent', 'nearest_5_cents', 'nearest', 'up', 'down'] as const;
export type RoundingMethod = (typeof ROUNDING_METHODS)[number];
export const isRoundingMethod = (value: unknown): value is RoundingMethod => (ROUNDING_METHODS as readonly unknown[]).includes(value);

/** A stored or submitted method this version does not know. Never treated as Exact: that would pay a different amount. */
export class UnknownRoundingMethodError extends Error {
  constructor(public readonly method: string) {
    super(`The pay item rounding method "${method}" is not supported. Choose one of: ${ROUNDING_METHODS.join(', ')}.`);
    this.name = 'UnknownRoundingMethodError';
  }
}

/** The paid part of the month as it was counted: days over days. A quotient a payslip saved as a double is given over 1;
 *  a shortened one (a few decimals of it) is not exact enough to cut an amount by. */
export type PayItemProration = { numerator: number | string; denominator: number | string };

const ZERO = BigInt(0), ONE = BigInt(1), TWO = BigInt(2), TEN = BigInt(10), HUNDRED = BigInt(100);
const SETTLED = TEN ** BigInt(8), SEN = SETTLED / HUNDRED;
/** Digits a double can be trusted for. The rest is noise from the calculation that produced it. */
const DOUBLE_DIGITS = 14;

/** Half away from zero. `d` is positive. */
const nearest = (n: bigint, d: bigint): bigint => (n < ZERO ? -((-n * TWO + d) / (d * TWO)) : (n * TWO + d) / (d * TWO));

function exactDecimal(value: number | string): { n: bigint; d: bigint } {
  const text = typeof value === 'number'
    ? value.toFixed(Math.max(0, Math.min(10, DOUBLE_DIGITS - Math.trunc(Math.abs(value)).toString().length)))
    : value.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d*))?$/.exec(text);
  if (!match) throw new RangeError('A pay item amount must be a plain decimal number.');
  const fraction = match[3] ?? '';
  const n = BigInt(match[2] + fraction);
  return { n: match[1] === '-' ? -n : n, d: TEN ** BigInt(fraction.length) };
}

/** A part of a proration, with every digit a double holds: it is multiplied by an amount, so nothing may be dropped here. */
const exactPart = (value: number | string) => exactDecimal(typeof value === 'number' ? value.toFixed(17) : value);

/**
 * The payable amount of one Pay Item calculation, as decimal text ("1000", "1.3", "-1.33").
 *
 * `amount` is the calculated amount BEFORE any rounding, and `proration` the part of the month it is paid for.
 *  - Exact (`none`, or no method): everything after the second decimal is cut, toward zero. 1.339 is 1.33, -1.339 is -1.33.
 *  - Nearest cent, Nearest 5 Cents, Nearest RM: the closest sen, 5 sen or ringgit; exactly halfway moves away from zero.
 *  - Round up / Round down (RM): the next whole ringgit above / below.
 */
export function roundPayItemAmount(amount: number | string, method: string | null | undefined, proration?: PayItemProration | null): string {
  const rounding = method ?? 'none';
  if (!isRoundingMethod(rounding)) throw new UnknownRoundingMethodError(String(method));
  let { n, d } = exactDecimal(amount);
  if (proration) {
    const over = exactPart(proration.numerator), under = exactPart(proration.denominator);
    if (under.n <= ZERO) throw new RangeError('A proration needs a positive number of days.');
    n *= over.n * under.d;
    d *= over.d * under.n;
  }
  const settled = nearest(n * SETTLED, d);
  let sen: bigint;
  switch (rounding) {
    case 'none': sen = settled / SEN; break; // BigInt division cuts toward zero.
    case 'nearest_cent': sen = nearest(settled, SEN); break;
    case 'nearest_5_cents': sen = nearest(settled, SEN * BigInt(5)) * BigInt(5); break;
    case 'nearest': sen = nearest(settled, SETTLED) * HUNDRED; break;
    case 'up': sen = (settled / SETTLED + (settled > ZERO && settled % SETTLED !== ZERO ? ONE : ZERO)) * HUNDRED; break;
    case 'down': sen = (settled / SETTLED - (settled < ZERO && settled % SETTLED !== ZERO ? ONE : ZERO)) * HUNDRED; break;
  }
  const size = sen < ZERO ? -sen : sen;
  const cents = (size % HUNDRED).toString().padStart(2, '0').replace(/0+$/, '');
  return (sen < ZERO ? '-' : '') + (size / HUNDRED).toString() + (cents ? '.' + cents : '');
}

/** A row of pay as a run, an ORP total or back pay holds it once its rule is worked out. */
export type PayItemRowAmount = {
  amount: number | string;
  rounding?: string | null;
  /** The amount is final money already: a one-off transaction pays what was saved on it, whether a person typed it or
   *  the system priced (and rounded) it. Only paying part of the month is a new calculation. */
  settled?: boolean;
};
const wholeMonth = (proration?: PayItemProration | null): boolean => !proration || Number(proration.numerator) === Number(proration.denominator);

/** What a row pays: its calculated amount rounded once by its Pay Item's method, or the saved amount it already is. */
export const payablePayItemAmount = (row: PayItemRowAmount, proration?: PayItemProration | null): string =>
  roundPayItemAmount(row.amount, row.settled && wholeMonth(proration) ? 'none' : row.rounding, proration);

/**
 * The amount to hold against a legal minimum, such as the lowest overtime pay. That minimum is itself worked out to the
 * nearest sen, and Exact drops a part of a sen that no one can be paid. Compared as cut, pay at exactly the legal rate
 * would fail on every second day, so Exact is compared to the nearest sen, as it was before 80728604. Every other method
 * is compared as it pays: a whole ringgit taken off is a lower pay.
 */
export const payItemAmountForMinimum = (amount: number | string, method: string | null | undefined, proration?: PayItemProration | null): string =>
  roundPayItemAmount(amount, (method ?? 'none') === 'none' ? 'nearest_cent' : method, proration);

/**
 * What payroll paid for the same calculation BEFORE 80728604: rounded to the nearest sen, then again by the method.
 * Closed months keep those amounts. This only recognises one of them when a later calculation has to prove that it reads
 * the same figures; it never decides what is paid.
 */
export const payItemAmountBeforeSingleRounding = (amount: number | string, method: string | null | undefined, proration?: PayItemProration | null): string =>
  roundPayItemAmount(roundPayItemAmount(amount, 'nearest_cent', proration), method);
