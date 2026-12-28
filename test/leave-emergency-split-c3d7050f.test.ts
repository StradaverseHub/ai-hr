/**
 * Board c3d7050f, decision D4: how an Emergency Leave span is shared between Sick Leave, Annual Leave and unpaid days when a
 * half-day shift may deduct 1 day from one of them and 0.5 from the other. Pure arithmetic (core/leave-emergency-split.ts).
 *
 * The first part is the promise that nothing changes while no box is ticked: over a grid of spans and balances the plan gives
 * the figures of the single walk it replaced, written out here as it was. The second part is worked by hand.
 */
import { describe, expect, it } from 'vitest';
import { planEmergencyPaidParts, resolveEmergencyIllnessCascade } from '../core/leave-emergency-split';

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The walk before c3d7050f: one weight per date, the cascade measured on one span total, whole dates taken off the front. */
function walkBefore(weights: number[], sickBalance: number, annualBalance: number) {
  const span = round2(weights.reduce((n, w) => n + w, 0));
  const { sickCovered, alCovered } = resolveEmergencyIllnessCascade(sickBalance, annualBalance, span);
  let cursor = 0;
  const take = (cover: number) => {
    let dates = 0;
    let days = 0;
    while (cursor < weights.length) {
      if (days + weights[cursor] > cover + 1e-9) break;
      days += weights[cursor];
      dates += 1;
      cursor += 1;
    }
    return { dates, days: round2(days) };
  };
  const sick = take(sickCovered);
  const annual = take(alCovered);
  return { sick, annual, days: span };
}

describe('c3d7050f · the same weight in both leave types: the figures of the walk it replaced', () => {
  const spans: number[][] = [];
  for (let length = 1; length <= 6; length++) {
    for (let bits = 0; bits < 2 ** length; bits++) spans.push(Array.from({ length }, (_, i) => ((bits >> i) & 1 ? 0.5 : 1)));
  }
  const balances = [-1, 0, 0.25, 0.5, 1, 1.5, 1.75, 2, 2.5, 3, 4.5, 6, 10];

  it('for every order of full and half days up to six dates, and every pair of balances', () => {
    let compared = 0;
    const different: string[] = [];
    for (const span of spans) {
      for (const sick of balances) {
        for (const annual of balances) {
          const plan = planEmergencyPaidParts(span.map((w) => ({ sick: w, annual: w })), sick, annual);
          const before = walkBefore(span, sick, annual);
          if (JSON.stringify(plan) !== JSON.stringify(before)) different.push(`${span.join('+')} sick ${sick} annual ${annual}`);
          compared += 1;
        }
      }
    }
    expect(compared).toBe(126 * 169);
    expect(different).toEqual([]);
  });
});

describe('c3d7050f · a half-day shift that is 1 day of Annual Leave and 0.5 of Sick Leave', () => {
  const FRI = { sick: 1, annual: 1 };
  const SAT = { sick: 0.5, annual: 1 };
  const MON = { sick: 1, annual: 1 };

  it('without illness the whole span weighs as Annual Leave', () => {
    expect(planEmergencyPaidParts([FRI, SAT], 0, 5)).toEqual({ sick: { dates: 0, days: 0 }, annual: { dates: 2, days: 2 }, days: 2 });
  });
  it('Annual Leave of 1.5 covers the Friday only: the Saturday needs a whole day', () => {
    expect(planEmergencyPaidParts([FRI, SAT], 0, 1.5)).toEqual({ sick: { dates: 0, days: 0 }, annual: { dates: 1, days: 1 }, days: 2 });
  });
  it('Sick Leave that covers the Saturday deducts 0.5 for it', () => {
    expect(planEmergencyPaidParts([FRI, SAT, MON], 1.5, 5)).toEqual({ sick: { dates: 2, days: 1.5 }, annual: { dates: 1, days: 1 }, days: 2.5 });
  });
  it('Sick Leave that ends on the Friday leaves the Saturday to Annual Leave, at 1 day', () => {
    expect(planEmergencyPaidParts([FRI, SAT, MON], 1, 5)).toEqual({ sick: { dates: 1, days: 1 }, annual: { dates: 2, days: 2 }, days: 3 });
  });
  it('and the other way round: ticked on Sick Leave only', () => {
    const sat = { sick: 1, annual: 0.5 };
    expect(planEmergencyPaidParts([FRI, sat], 1.5, 5)).toEqual({ sick: { dates: 1, days: 1 }, annual: { dates: 1, days: 0.5 }, days: 1.5 });
    expect(planEmergencyPaidParts([FRI, sat], 2, 5)).toEqual({ sick: { dates: 2, days: 2 }, annual: { dates: 0, days: 0 }, days: 2 });
  });
  it('no balance anywhere: nothing is paid, and the span still says what it would have weighed as Annual Leave', () => {
    expect(planEmergencyPaidParts([FRI, SAT], 0, 0)).toEqual({ sick: { dates: 0, days: 0 }, annual: { dates: 0, days: 0 }, days: 2 });
  });
});
