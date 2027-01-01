/**
 * Board 80728604 — overtime under a legal minimum (owner decision, 1 January 2027: "Protect the minimum").
 *
 * Every amount is worked out by hand. The legal rate for a Basic Salary of RM3,000.00 is 1.5 x (3,000 / 26 / 8 = 14.42) = 21.63 an
 * hour, and a date's minimum is that times its hours, kept to the nearest sen: 1 hour 21.63, 1.5 hours 32.445 -> 32.45,
 * 2 hours 43.26, 2.5 hours 54.075 -> 54.08, 0.5 hour 10.815 -> 10.82.
 */
import { describe, expect, it } from 'vitest';
import { overtimePayPerLine, type OvertimeDateMinimum, type OvertimePricedGroup } from '../lib/overtime-minimum-pay';

const sen = (n: number | bigint) => BigInt(n);
/** Quantities in quarter hours, so that every one is exact. */
const lines = (hours: Record<string, number>) => Object.entries(hours).map(([key, h]) => ({ key, n: sen(h * 4), d: sen(4) }));
const exact = (cents: number, nearest: number, hours: Record<string, number>): OvertimePricedGroup => ({ cents: sen(cents), exactToNearestCent: sen(nearest), lines: lines(hours) });
const other = (cents: number, hours: Record<string, number>): OvertimePricedGroup => ({ cents: sen(cents), exactToNearestCent: null, lines: lines(hours) });
const date = (minimumMinor: number, ...keys: string[]): OvertimeDateMinimum => ({ keys, minimumMinor });
const pay = (groups: OvertimePricedGroup[], minimums: OvertimeDateMinimum[], money: Record<string, number> = {}) =>
  Object.fromEntries([...overtimePayPerLine(groups, minimums, new Map(Object.entries(money).map(([key, n]) => [key, sen(n)])))].map(([key, n]) => [key, Number(n)]));

describe('what each dated line pays', () => {
  it('1.5 hours at the legal rate: 32.445 pays the minimum of 32.45, and 32.44 where no minimum applies', () => {
    expect(pay([exact(3244, 3245, { a: 1.5 })], [date(3245, 'a')])).toEqual({ a: 3245 });
    expect(pay([exact(3244, 3245, { a: 1.5 })], [date(0, 'a')])).toEqual({ a: 3244 });
  });
  it('an amount that is still at the minimum after the cut stays cut', () => {
    // 1.5 x 21.638 = 32.457: 32.45 cut, 32.46 to the nearest sen.
    expect(pay([exact(3245, 3246, { a: 1.5 })], [date(3245, 'a')])).toEqual({ a: 3245 });
  });
  it('two dates of one item where only one is short: the item pays 75.71 for both, not 75.70', () => {
    // 3.5 x 21.63 = 75.705. Cut, 75.70 is 32.44 + 43.26 and only the first date is short of 32.45; 75.71 is 32.45 + 43.26.
    const group = exact(7570, 7571, { a: 1.5, b: 2 });
    expect(pay([group], [])).toEqual({ a: 3244, b: 4326 });
    expect(pay([group], [date(3245, 'a'), date(4326, 'b')])).toEqual({ a: 3245, b: 4326 });
  });
  it('an item of another employee or another date is not raised with it', () => {
    expect(pay([exact(3244, 3245, { a: 1.5 }), exact(3244, 3245, { z: 1.5 })], [date(3245, 'a'), date(0, 'z')])).toEqual({ a: 3245, z: 3244 });
  });
  it('two items on one date: every Exact one on it pays to the nearest sen', () => {
    // 1 x 21.638 = 21.638 and 1.5 x 21.63 = 32.445. Cut, 21.63 + 32.44 = 54.07 is short of 54.08; raised, 21.64 + 32.45 = 54.09.
    expect(pay([exact(2163, 2164, { a: 1 }), exact(3244, 3245, { b: 1.5 })], [date(5408, 'a', 'b')])).toEqual({ a: 2164, b: 3245 });
  });
  it('a date with an Exact item beside one on another method raises the Exact one only', () => {
    expect(pay([other(2163, { a: 1 }), exact(3244, 3245, { b: 1.5 })], [date(5408, 'a', 'b')])).toEqual({ a: 2163, b: 3245 });
  });
  it('an amount already worked out counts towards its date and is never changed', () => {
    expect(pay([exact(3244, 3245, { b: 1.5 })], [date(5408, 'a', 'b')], { a: 2163 })).toEqual({ a: 2163, b: 3245 });
    expect(pay([], [date(5408, 'a')], { a: 2163 })).toEqual({ a: 2163 });
  });
  it('a new split can leave another date short, so its items are looked at again', () => {
    // Item 1 is a 2, b 2, c 1 hours and item 2 is c 1 hour. 104 sen over 2, 2, 1 is 42, 41, 21 and 105 sen is 42, 42, 21: date b is
    // short at 41 of 42. Date c holds 21 + 21 = 42 and is at its minimum both times.
    expect(pay([exact(104, 105, { a: 2, b: 2, c: 1 }), exact(21, 22, { c2: 1 })], [date(42, 'a'), date(42, 'b'), date(42, 'c', 'c2')])).toEqual({ a: 42, b: 42, c: 21, c2: 21 });
    // 10 sen over 6, 6, 2 is 4, 4, 2; 11 sen is 5, 5, 1. Raising the item for date a takes a sen from date c, and then the second
    // item on date c, still cut, is raised too.
    expect(pay([exact(10, 11, { a: 6, b: 6, c: 2 }), exact(5, 6, { c2: 1 })], [date(5, 'a'), date(4, 'b'), date(7, 'c', 'c2')])).toEqual({ a: 5, b: 5, c: 1, c2: 6 });
  });
  it('another method below the minimum, and a rate truly below the legal one, stay short for the caller to refuse', () => {
    expect(pay([other(3200, { a: 1.5 })], [date(3245, 'a')])).toEqual({ a: 3200 });
    // 1.5 x 21.615 = 32.4225 is 32.42 both ways.
    expect(pay([exact(3242, 3242, { a: 1.5 })], [date(3245, 'a')])).toEqual({ a: 3242 });
    // 1.5 x 21.62 = 32.43 exactly; and 1.5 x 21.625 = 32.4375 is raised to 32.44 and is still short of 32.45.
    expect(pay([exact(3243, 3244, { a: 1.5 })], [date(3245, 'a')])).toEqual({ a: 3244 });
  });
});

/** The split of the code before this board item, copied from main: each share rounded down, then one sen each to the largest
 * fractions, equal ones in line order. */
function splitOnMain(cents: bigint, members: { key: string; n: bigint; d: bigint }[]) {
  const total = members.reduce((sum, m) => ({ n: sum.n * m.d + m.n * sum.d, d: sum.d * m.d }), { n: sen(0), d: sen(1) });
  const shares = members.map((m) => { const num = cents * m.n * total.d, den = m.d * total.n; return { key: m.key, floor: num / den, rest: { n: num % den, d: den } }; });
  let residual = cents - shares.reduce((sum, row) => sum + row.floor, sen(0));
  for (const row of [...shares].sort((a, b) => { const c = b.rest.n * a.rest.d - a.rest.n * b.rest.d; return c > sen(0) ? 1 : c < sen(0) ? -1 : 0; })) {
    if (residual <= sen(0)) break;
    row.floor += sen(1); residual -= sen(1);
  }
  return new Map(shares.map((row) => [row.key, row.floor]));
}

describe('against the amounts on main, for 20,000 fictional runs', () => {
  it('whatever passed there at the nearest sen passes, every date that passes is paid its minimum, and the lines add up', () => {
    let seed = 80728604;
    const random = (n: number) => { seed = (seed * 48271) % 2147483647; return Math.floor((seed / 2147483647) * n); };
    const seen = { raised: 0, passed: 0, refused: 0 };
    for (let run = 0; run < 20_000; run++) {
      // One or two items on Exact over one to six dates, at or around the legal rate of 2,163 sen an hour; quantities in quarter hours.
      const dates = 1 + random(6), groups: OvertimePricedGroup[] = [], onMain = new Map<string, bigint>(), hoursOf: number[] = Array(dates).fill(0);
      for (let item = 0; item <= random(2); item++) {
        const members = Array.from({ length: dates }, (_, i) => i).filter((i) => item === 0 || random(2) === 0).map((i) => { const quarters = 1 + random(24); hoursOf[i] += quarters; return { key: `${item}:${i}`, n: sen(quarters), d: sen(4) }; });
        if (!members.length) continue;
        // The rate in hundredths of a sen, so the amount is a whole number over 400.
        const rate = 216300 + (random(3) === 0 ? random(200) - 100 : 0);
        const scaled = members.reduce((sum, m) => sum + Number(m.n), 0) * rate, cut = Math.floor(scaled / 400), nearest = Math.floor((scaled + 200) / 400);
        groups.push({ cents: sen(cut), exactToNearestCent: sen(nearest), lines: members });
        for (const [key, amount] of splitOnMain(sen(nearest), members)) onMain.set(key, amount);
      }
      const minimums = hoursOf.map((quarters, i) => date(Math.floor((quarters * 2163 + 2) / 4), ...groups.flatMap((g) => g.lines.map((l) => l.key)).filter((key) => key.endsWith(`:${i}`))));
      const passes = (paid: ReadonlyMap<string, bigint>) => minimums.every((m) => m.keys.reduce((sum, key) => sum + paid.get(key)!, sen(0)) >= sen(m.minimumMinor));
      const paid = overtimePayPerLine(groups, minimums, new Map());
      for (const group of groups) {
        const total = group.lines.reduce((sum, line) => sum + paid.get(line.key)!, sen(0));
        expect([group.cents, group.exactToNearestCent]).toContain(total);
        if (total !== group.cents) seen.raised++;
      }
      if (passes(onMain)) expect(passes(paid), `run ${run}`).toBe(true);
      if (passes(paid)) seen.passed++; else seen.refused++;
      // Nothing is raised where nothing is short.
      expect(overtimePayPerLine(groups, [], new Map())).toEqual(new Map(groups.flatMap((group) => [...splitOnMain(group.cents, [...group.lines])])));
    }
    // The fixture reaches all three: a raised item, an accepted run and a refused one.
    expect(Math.min(seen.raised, seen.passed, seen.refused)).toBeGreaterThan(1_000);
  });
});
