/** Annual EA routing consumes processed bucket amounts; it never recalculates payroll. */
import type { StoredComponentLine } from '../../core/payslip-earning-lines';
import type { EaField } from './reports';

export const EA_BUCKET_SOURCE_FIELD = { wage: 'allowances', ot: 'grossSalary', bonus: 'bonus' } as const;

export function accumulateEaRouting(
  lines: readonly StoredComponentLine[],
  mapping: ReadonlyMap<string, string | null>,
  targets: Readonly<Record<string, EaField>>,
  active: boolean,
): { deltas: Partial<Record<EaField, number>>; unmapped: Set<string> } {
  const deltas: Partial<Record<EaField, number>> = {};
  const unmapped = new Set<string>();
  for (const line of lines) {
    const code = (line.code ?? '').trim();
    if (!code) continue;
    const classification = mapping.get(code) ?? null;
    for (const bucket of line.buckets ?? []) {
      const source = EA_BUCKET_SOURCE_FIELD[(bucket.bucket ?? '') as keyof typeof EA_BUCKET_SOURCE_FIELD];
      if (!source) continue;
      const amount = Number(bucket.amount ?? 0);
      if (!Number.isFinite(amount) || amount === 0) continue;
      // A blank taxable income assignment has the approved B1(a) default. Exempt,
      // reimbursement and deduction amounts never become salary through this default.
      const target = classification == null ? 'grossSalary' : targets[classification];
      if (classification == null && !active || classification != null && !target && classification !== 'allowance_exempt') unmapped.add(code);
      if (!active || !target || target === source) continue;
      deltas[source] = (deltas[source] ?? 0) - amount;
      deltas[target] = (deltas[target] ?? 0) + amount;
    }
  }
  return { deltas, unmapped };
}

/**
 * 2026-12-01 ADR (amends ADR-0167) — a payslip that saved NO Pay Item lines: imported history, or an older
 * processed payslip. Nothing on it was ever routed between EA boxes (there is nothing to route), so its EA
 * contribution is its totals and nothing else. A `componentLines` key that exists but is not an array is
 * malformed evidence, not absent evidence, and does not qualify.
 */
export function hasNoStoredEaLines(slip: { statutory: unknown }): boolean {
  if (slip.statutory == null) return true;
  if (typeof slip.statutory !== 'object' || Array.isArray(slip.statutory)) return false;
  const lines = (slip.statutory as Record<string, unknown>).componentLines;
  return lines === undefined || (Array.isArray(lines) && lines.length === 0);
}

/** Complete earlier-year evidence, never reconstruction from current pay settings.
 * Item OT is stamped before caps; converted OT has no item allocation consumed by
 * this accumulator. Neither can establish a historical mapping exception.
 */
export function hasCompleteHistoricalEaProvenance(
  slips: readonly { allowance: unknown; bonus: unknown; statutory: unknown }[],
  mapping: ReadonlyMap<string, string | null>,
): boolean {
  const cents = (value: unknown): number | null => {
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value))) return null;
    const n = Number(value);
    const rounded = Math.round(n * 100);
    return Number.isFinite(n) && n >= 0 && Number.isSafeInteger(rounded) && Math.abs(n * 100 - rounded) < 1e-7 ? rounded : null;
  };
  if (slips.length === 0) return false;
  return slips.every(slip => {
    const allowance = cents(slip.allowance), bonus = cents(slip.bonus);
    if (allowance === null || bonus === null || !slip.statutory || typeof slip.statutory !== 'object') return false;
    const st = slip.statutory as Record<string, unknown>;
    if (!Array.isArray(st.componentLines) || st.componentLines.length === 0) return false;
    if (st.otConvert !== undefined) {
      if (!st.otConvert || typeof st.otConvert !== 'object' || cents((st.otConvert as Record<string, unknown>).amount) !== 0) return false;
    }
    let wage = 0, reimburse = 0, additional = 0;
    for (const raw of st.componentLines) {
      if (!raw || typeof raw !== 'object') return false;
      const line = raw as Record<string, unknown>;
      if (typeof line.code !== 'string' || !line.code.trim() || !mapping.has(line.code.trim())) return false;
      if (!Array.isArray(line.buckets) || line.buckets.length === 0) return false;
      for (const rawBucket of line.buckets) {
        if (!rawBucket || typeof rawBucket !== 'object') return false;
        const bucket = rawBucket as Record<string, unknown>;
        if (typeof bucket.bucket !== 'string' || !['wage', 'bonus', 'ot', 'reimburse', 'deduct'].includes(bucket.bucket)) return false;
        const amount = cents(bucket.amount);
        if (amount === null || (bucket.bucket === 'ot' && amount !== 0)) return false;
        if (bucket.bucket === 'wage') wage += amount;
        if (bucket.bucket === 'reimburse') reimburse += amount;
        if (bucket.bucket === 'bonus') additional += amount;
      }
    }
    let exempt = 0;
    if (st.exemptionUsed !== undefined) {
      if (!st.exemptionUsed || typeof st.exemptionUsed !== 'object' || Array.isArray(st.exemptionUsed)) return false;
      for (const [code, value] of Object.entries(st.exemptionUsed)) {
        const amount = cents(value);
        if (amount === null) return false;
        if (code.startsWith('PCB_')) exempt += amount;
      }
    }
    return [wage, reimburse, additional, exempt, wage + reimburse].every(Number.isSafeInteger) && wage + reimburse === allowance && additional === bonus && exempt <= reimburse;
  });
}

/** The exact pre-correction contribution already included in the report's selected routing mode. */
export function eaIncomePartsForSource(source:{basic:unknown;overtime:unknown;bonus:unknown;allowance:unknown;statutory:unknown},exempt:number,mapping:ReadonlyMap<string,string|null>,targets:Readonly<Record<string,EaField>>,routingActive:boolean):Partial<Record<EaField,number>>{
 const lines=(source.statutory as {componentLines?:StoredComponentLine[]}|null)?.componentLines??[];
 const parts:Partial<Record<EaField,number>>={grossSalary:Number(source.basic??0)+Number(source.overtime??0),bonus:Number(source.bonus??0),allowances:Number(source.allowance??0)-exempt};
 for(const [field,amount]of Object.entries(accumulateEaRouting(lines,mapping,targets,routingActive).deltas))parts[field as EaField]=(parts[field as EaField]??0)+(amount??0);
 return parts;
}
