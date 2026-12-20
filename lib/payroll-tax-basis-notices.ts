/** Public audit references contain no payroll figures or administrative batch details. */
export type TaxBasisNoticeReference = {batchId: string; reference: string; canOpen: boolean};
export type TaxBasisNoticeStrings = {description: string; references: string; view: string};

export function taxBasisNoticeBatchIds(references: unknown): string[] {
  if (!Array.isArray(references)) return [];
  const ids = references.flatMap(reference => {
    const id = reference && typeof reference === 'object' ? reference.batchId : null;
    return typeof id === 'string' && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id) ? [id.toLowerCase()] : [];
  });
  return [...new Set(ids)];
}

/** Board 84c6bd0d — one row of a payslip's income-tax correction history, as RECORDED. `correction` is a confirmed
 * recalculation (payroll_tax_basis_revision); `reprocess` is a later reprocess that carried that correction onto the
 * payslip's next version (payroll_tax_basis_replacement). Previous/new figures are the reviewed preview's own month
 * values, copied, never recomputed; null where the record does not hold them. There is no free-text reason in the
 * records: the reason shown is derived from the recalculation it belongs to (reference, year, months covered). */
export type TaxBasisCorrectionHistoryEntry = {
  id: string; kind: 'correction' | 'reprocess'; batchId: string; reference: string; createdAt: string; actorName: string;
  year: number | null; upToMonth: number | null; replacesEarlier: boolean; recalculated: boolean | null;
  beforeTaxable: number | null; taxable: number | null; beforeExempt: number | null; exempt: number | null;
  versionBefore: number | null; versionAfter: number | null;
};
export type TaxBasisCorrectionHistory = {permitted: boolean; entries: TaxBasisCorrectionHistoryEntry[]; truncated: boolean};
export const TAX_BASIS_CORRECTION_HISTORY_LIMIT = 50;
