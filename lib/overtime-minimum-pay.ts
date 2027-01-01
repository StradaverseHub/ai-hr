/**
 * 80728604 — the money of overtime priced by quantity, shared over its dates and kept at each date's legal minimum.
 *
 * A Pay Item prices an employee's whole quantity in the run once. That amount is shared over the dated lines by largest
 * remainder, so the lines always add up to it. Each date is then held against its minimum AS PAID.
 *
 * Exact cuts what is after the second decimal, and the cut alone can take a date below its minimum: 1.5 hours at the legal
 * rate of a Basic Salary of RM3,000 are 32.445, and the minimum is kept as 32.45. The owner decided on 1 January 2027 that
 * such overtime pays the same calculation to the nearest sen instead. It is the one exception to "Exact never rounds up":
 * overtime without a minimum, or still at it after the cut, is cut, and no other method is raised. What is below its
 * minimum even then is for the caller to refuse.
 *
 * Dependency-free and exact: sen and quantities are whole numbers.
 */

export type OvertimePricedGroup = {
  /** What the group pays, in sen, by its Pay Item's own Rounding. */
  cents: bigint;
  /** The same calculation to the nearest sen, for an item on Exact. null for every other method. */
  exactToNearestCent: bigint | null;
  /** The dated lines in a stable order, each with its exact quantity (n over d). Together they are more than zero. */
  lines: readonly { key: string; n: bigint; d: bigint }[];
};
/** The least the lines of one date pay together. */
export type OvertimeDateMinimum = { keys: readonly string[]; minimumMinor: number };

const ZERO = BigInt(0), ONE = BigInt(1);
const gcd = (a: bigint, b: bigint): bigint => (b === ZERO ? a : gcd(b, a % b));

/** `cents` shared in proportion to the quantities: whole sen first, then one sen each to the largest remainders, and to the
 *  earlier line where two are equal. */
function shareCents(cents: bigint, lines: OvertimePricedGroup['lines']): [string, bigint][] {
  const unit = lines.reduce((common, line) => (common / gcd(common, line.d)) * line.d, ONE);
  const parts = lines.map((line) => line.n * (unit / line.d));
  const total = parts.reduce((sum, part) => sum + part, ZERO);
  const shares = lines.map((line, i) => ({ key: line.key, sen: (cents * parts[i]) / total, rest: (cents * parts[i]) % total }));
  let left = cents - shares.reduce((sum, share) => sum + share.sen, ZERO);
  for (const share of [...shares].sort((a, b) => (b.rest > a.rest ? 1 : b.rest < a.rest ? -1 : 0))) {
    if (left <= ZERO) break;
    share.sen += ONE;
    left -= ONE;
  }
  return shares.map((share) => [share.key, share.sen]);
}

/**
 * What every line pays, in sen. `money` holds the lines whose amount is already final.
 *
 * Where a date is below its minimum, every Exact group with a line on that date pays its nearest-sen amount and is shared
 * again. That can move a sen between the group's other dates, so the dates are looked at again until none is short or none of
 * the short ones has an Exact group left to raise. A group is raised once, so this ends.
 */
export function overtimePayPerLine(groups: readonly OvertimePricedGroup[], minimums: readonly OvertimeDateMinimum[], money: ReadonlyMap<string, bigint>): Map<string, bigint> {
  const paid = new Map(money);
  const pay = (group: OvertimePricedGroup, cents: bigint) => { for (const [key, sen] of shareCents(cents, group.lines)) paid.set(key, sen); };
  for (const group of groups) pay(group, group.cents);
  const cut = new Set(groups.filter((group) => group.exactToNearestCent !== null && group.exactToNearestCent > group.cents));
  for (;;) {
    const short = new Set(minimums.filter((date) => date.keys.reduce((sum, key) => sum + (paid.get(key) ?? ZERO), ZERO) < BigInt(date.minimumMinor)).flatMap((date) => date.keys));
    const raise = [...cut].filter((group) => group.lines.some((line) => short.has(line.key)));
    if (!raise.length) return paid;
    for (const group of raise) { cut.delete(group); pay(group, group.exactToNearestCent!); }
  }
}
