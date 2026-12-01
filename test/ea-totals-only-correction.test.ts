import { describe, expect, it } from 'vitest';
import { accumulateEaRouting, eaIncomePartsForSource, hasCompleteHistoricalEaProvenance } from '../localization/my/ea-routing';
import { hasNoStoredEaLines } from '../localization/my/ea-correction-evidence';
import { EA_LINE_TO_FIELD } from '../localization/my/reports';

/**
 * 2026-12-01 ADR (EA corrected income, totals-only originals; amends ADR-0167).
 *
 * The decision rests on one arithmetic claim: for a payslip with NO saved Pay Item lines, what the EA's year
 * sum put on the form (basic + overtime → gross salary, bonus → bonus, allowance less PCB exemptions →
 * allowances, and NO routing) is exactly what `eaIncomePartsForSource` takes back out before the corrected
 * items are added. These cases pin that claim for both routing modes, and pin that a payslip WITH lines still
 * needs complete evidence.
 */
const mapping = new Map<string, string | null>([
  ['BASIC', null],
  ['DIRECTOR', 'director_fee'],
]);
const imported = { basic: '5000.00', overtime: '120.50', bonus: '800.00', allowance: '650.00', statutory: { pcb: 0 } };

describe('EA corrections over payslips with no saved Pay Item lines', () => {
  it('recognises absent and empty line lists, and refuses malformed ones', () => {
    expect(hasNoStoredEaLines({ statutory: null })).toBe(true);
    expect(hasNoStoredEaLines({ statutory: { pcb: 0 } })).toBe(true);
    expect(hasNoStoredEaLines({ statutory: { componentLines: [] } })).toBe(true);
    expect(hasNoStoredEaLines({ statutory: { componentLines: [{ code: 'BASIC', buckets: [] }] } })).toBe(false);
    expect(hasNoStoredEaLines({ statutory: { componentLines: 'BASIC' } })).toBe(false);
    expect(hasNoStoredEaLines({ statutory: { componentLines: null } })).toBe(false);
    expect(hasNoStoredEaLines({ statutory: 'not-an-object' })).toBe(false);
    expect(hasNoStoredEaLines({ statutory: [] })).toBe(false);
  });

  it('is exactly what the year sum added: totals in, the same totals out, nothing routed', () => {
    // Independent of the code under test: the EA year loop's own rule, written out.
    const exempt = 150;
    const added = { grossSalary: 5000 + 120.5, bonus: 800, allowances: 650 - exempt };
    for (const routingActive of [false, true]) {
      expect(accumulateEaRouting([], mapping, EA_LINE_TO_FIELD, routingActive).deltas).toEqual({});
      const parts = eaIncomePartsForSource(imported, exempt, mapping, EA_LINE_TO_FIELD, routingActive);
      expect(parts).toEqual(added);
    }
  });

  it('still refuses a payslip whose saved lines exist but do not reconcile', () => {
    const partial = {
      ...imported,
      statutory: { componentLines: [{ code: 'DIRECTOR', amount: 100, buckets: [{ bucket: 'wage', amount: 100 }] }] },
    };
    expect(hasNoStoredEaLines(partial)).toBe(false);
    expect(hasCompleteHistoricalEaProvenance([partial], mapping)).toBe(false);
  });

  it('the totals-only rule never accepts what the complete-evidence rule accepts, and vice versa', () => {
    // A payslip with complete lines takes the existing path; the new path is only for no lines at all.
    const complete = {
      allowance: '650.00',
      bonus: '0.00',
      statutory: { componentLines: [{ code: 'DIRECTOR', amount: 650, buckets: [{ bucket: 'wage', amount: 650 }] }] },
    };
    expect(hasCompleteHistoricalEaProvenance([complete], mapping)).toBe(true);
    expect(hasNoStoredEaLines(complete)).toBe(false);
    expect(hasCompleteHistoricalEaProvenance([imported], mapping)).toBe(false);
    expect(hasNoStoredEaLines(imported)).toBe(true);
  });
});
