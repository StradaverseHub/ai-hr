/**
 * 84c6bd0d — PCB on additional remuneration subtracts the zakat already paid, and 5-sen rounding is applied once.
 *
 * Owner sign-off 2026-12-04 (ADR-0014 addendum). Two changes, both from the LHDN PCB calculation slip:
 *   1. Step 4: MTD(C) = CS − [MTD(B) + Z]. The engine computed CS − MTD(B) + Z, over-deducting twice the year's
 *      accumulated zakat in every month with additional remuneration (the reported case: RM4,380 against LHDN's
 *      RM380 with RM2,000 of zakat).
 *   2. [C] stays at two decimals through MTD(B) and the current-month zakat; the round-up to 5 sen is applied
 *      once, to the amount deducted.
 *
 * Every expected figure below is worked by hand from the 2026 Table 1 bands (50,001–70,000: M 50,000, R 11%,
 * B 1,500) and the RM9,000 individual relief, written out beside the assertion. Fictional inputs only.
 */
import { describe, expect, it } from 'vitest';
import { pcbMonth, zakatOffsetWorkingExact } from '../localization/my/payroll';

describe('84c6bd0d — Step 4 subtracts accumulated zakat', () => {
  // November (n = 1), EPF relief already used up (K = 4,000, so K1 = K2 = Kt = 0), category 1.
  //   P1 = 60,000 + 6,000 + 6,000 × 1 − 9,000 = 63,000.00; tax = 13,000 × 11% + 1,500 = 2,930.00
  //   C  = (2,930.00 − (1,000.00 + 1,199.97)) / 2 = 365.015 → 365.01 (kept unrounded)
  //   MTD(B) = 1,199.97 + 365.01 × 2 = 1,929.99
  //   P2 = 63,000 + 3,000 = 66,000.00; CS = 16,000 × 11% + 1,500 = 3,260.00
  //   MTD(C) = 3,260.00 − (1,929.99 + 1,000.00) = 330.01
  //   Current zakat 100: net normal 365.01 − 100 = 265.01; total 265.01 + 330.01 = 595.02 → 595.05
  //   (The old sign gave 3,260.00 − 1,930.07 + 1,000.00 → 2,329.95 and a total of 2,595.00: RM2,000 = 2 × Z too much.)
  const november = pcbMonth({
    monthlyWage: 6000,
    epfMonthly: 0,
    month: 11,
    profile: { category: 1 },
    acc: { netRemuneration: 60000, epfClaimed: 4000, pcbPaid: 1199.97, zakatPaid: 1000 },
    additional: 3000,
    epfOnAdditional: 0,
    zakatCurrent: 100,
  });

  it('works the LHDN slip sequence to the sen', () => {
    const t = november.snapshot.trace!;
    expect(november.snapshot.P1).toBe(63000);
    expect(november.snapshot.P2).toBe(66000);
    expect(t.taxOnP1).toBe(2930);
    expect(t.mtdNormalCalc).toBe(365.01);
    expect(t.totalMtdYear).toBe(1929.99);
    expect(t.totalTaxYear).toBe(3260);
    expect(t.Z).toBe(1000);
    expect(t.mtdAdditionalCalc).toBe(330.01);
    expect(t.mtdBeforeRounding).toBe(595.02);
    expect(t.roundingVersion).toBe(2);
  });

  it('deducts the LHDN total, and the two reported legs add up to it', () => {
    expect(november.total).toBe(595.05);
    expect(november.normal).toBe(265.05);
    expect(november.additional).toBe(330);
    expect(Math.round((november.normal + november.additional) * 100)).toBe(Math.round(november.total * 100));
  });

  it('zakat now lowers the additional MTD instead of raising it', () => {
    const noZakat = pcbMonth({
      monthlyWage: 6000,
      epfMonthly: 0,
      month: 11,
      profile: { category: 1 },
      acc: { netRemuneration: 60000, epfClaimed: 4000, pcbPaid: 1199.97, zakatPaid: 0 },
      additional: 3000,
      epfOnAdditional: 0,
    });
    // Without zakat: C = (2,930 − 1,199.97) / 2 = 865.015 → 865.01; MTD(B) = 1,199.97 + 1,730.02 = 2,929.99;
    // MTD(C) = 3,260.00 − 2,929.99 = 330.01. The additional leg is the tax the bonus adds, with or without zakat.
    expect(noZakat.snapshot.trace!.mtdAdditionalCalc).toBe(330.01);
    expect(november.snapshot.trace!.mtdAdditionalCalc).toBe(noZakat.snapshot.trace!.mtdAdditionalCalc);
  });

  it('a December bonus (n = 0) with zakat paid earlier in the year', () => {
    // P1 = 66,000 + 7,000 − 9,000 = 64,000.00; tax = 14,000 × 11% + 1,500 = 3,040.00
    // C = 3,040.00 − (600.00 + 2,399.98) = 40.02; MTD(B) = 2,399.98 + 40.02 = 2,440.00
    // P2 = 69,000.00; CS = 19,000 × 11% + 1,500 = 3,590.00; MTD(C) = 3,590.00 − (2,440.00 + 600.00) = 550.00
    // Total 40.02 + 550.00 = 590.02 → 590.05. (The old sign gave 1,750.00 extra-tax and 1,790.05 in total.)
    const december = pcbMonth({
      monthlyWage: 7000,
      epfMonthly: 0,
      month: 12,
      profile: { category: 1 },
      acc: { netRemuneration: 66000, epfClaimed: 4000, pcbPaid: 2399.98, zakatPaid: 600 },
      additional: 5000,
      epfOnAdditional: 0,
    });
    expect(december.snapshot.trace!.mtdNormalCalc).toBe(40.02);
    expect(december.snapshot.trace!.totalMtdYear).toBe(2440);
    expect(december.snapshot.trace!.mtdAdditionalCalc).toBe(550);
    expect(december.total).toBe(590.05);
    expect(december.normal).toBe(40.05);
    expect(december.additional).toBe(550);
  });
});

describe('84c6bd0d — rounding once leaves an ordinary month unchanged', () => {
  it('a month with no additional pay and no current zakat deducts exactly what it did before', () => {
    // July, n = 5. K = 3,300, K1 = min(550, 700) = 550, K2 = (4,000 − 3,300 − 550) / 5 = 30.00
    // P1 = 30,000 + (5,000 − 550) + (5,000 − 30) × 5 − 9,000 = 50,300.00; tax = 300 × 11% + 1,500 = 1,533.00
    // C = (1,533.00 − (200.00 + 600.00)) / 6 = 122.1666… → 122.16; deducted 122.20, as before.
    const july = pcbMonth({
      monthlyWage: 5000,
      epfMonthly: 550,
      month: 7,
      profile: { category: 1 },
      acc: { netRemuneration: 30000, epfClaimed: 3300, pcbPaid: 600, zakatPaid: 200 },
    });
    expect(july.snapshot.P1).toBe(50300);
    expect(july.snapshot.trace!.mtdNormalCalc).toBe(122.16);
    expect(july.total).toBe(122.2);
    expect(july.normal).toBe(122.2);
    expect(july.additional).toBe(0);
    // The percent-of-PCB zakat election keeps multiplying the rounded normal MTD it always did.
    expect(july.normalPreZakat).toBe(122.2);
    expect(july.snapshot.trace).not.toHaveProperty('totalMtdYear');
  });

  it('the RM10 rule is still judged on each amount as it would be deducted', () => {
    // 9.96 would be deducted as 10.00, so it is kept (as before); 9.94 → 9.95 is below RM10 and dropped.
    expect(zakatOffsetWorkingExact(9.96, 0, 0)).toMatchObject({ flooredNormal: 9.96, normal: 9.96 });
    expect(zakatOffsetWorkingExact(9.94, 0, 0)).toMatchObject({ flooredNormal: 0, normal: 0 });
    expect(zakatOffsetWorkingExact(200, 9.94, 0)).toMatchObject({ flooredAdditional: 0, additional: 0 });
    // Current zakat still offsets the normal leg first, and only the remainder reaches the additional leg.
    expect(zakatOffsetWorkingExact(50.02, 300, 80)).toMatchObject({ normal: 0, zakatLeftover: 29.98, additional: 270.02 });
  });
});
