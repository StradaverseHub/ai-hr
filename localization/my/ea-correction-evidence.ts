/**
 * 2026-12-01 ADR (EA corrected income, totals-only originals; amends ADR-0167) — a payslip that saved NO Pay
 * Item lines: imported history, or an older processed payslip. Nothing on it was ever routed between EA boxes
 * (there is nothing to route), so its EA contribution is its totals and nothing else. A `componentLines` key
 * that exists but is not an array is malformed evidence, not absent evidence, and does not qualify.
 *
 * Its own file, not `ea-routing.ts`: that file's financial bytes are pinned against the CP21 baseline by
 * test/r415-cp21-particulars.test.ts, and this predicate is a correction-evidence rule, not a routing rule.
 */
export function hasNoStoredEaLines(slip: { statutory: unknown }): boolean {
  if (slip.statutory == null) return true;
  if (typeof slip.statutory !== 'object' || Array.isArray(slip.statutory)) return false;
  const lines = (slip.statutory as Record<string, unknown>).componentLines;
  return lines === undefined || (Array.isArray(lines) && lines.length === 0);
}
