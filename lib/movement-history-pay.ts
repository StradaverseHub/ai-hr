import { PAYMENT_METHODS, type PaymentMethod } from './payment-methods';
import { historicalPayValue, isHistoricalPayColumn, type HistoricalPay, type HistoricalPayColumn } from './movement-historical-record';

export const MOVEMENT_HISTORY_PAY_FIELDS = ['basicSalary', 'paymentMethod'] as const;
export type HistoryPayField = (typeof MOVEMENT_HISTORY_PAY_FIELDS)[number];
export type HistoryPayFacts = Partial<Record<HistoryPayField, { before: string; after?: string }>>;

export const isMovementHistoryPayField = (field: string): field is HistoryPayField =>
  (MOVEMENT_HISTORY_PAY_FIELDS as readonly string[]).includes(field);

export function normaliseHistoryPayValue(field: HistoryPayField, value: string): string | null {
  if (field === 'paymentMethod') return PAYMENT_METHODS.includes(value as PaymentMethod) ? value : null;
  return /^\d{1,10}(?:\.\d{1,2})?$/.test(value) ? Number(value).toFixed(2) : null;
}

/** Board 8753bcbc — the pay cells of a historical record, "as given": what the file said, with no before value and no
 * meaning for payroll. The same protected store, a shape of its own so a history replay can never read it as a change. */
export type HistoryPayGiven = Partial<Record<HistoricalPayColumn, { given: string }>>;
export function normaliseHistoryPayGiven(pay: HistoricalPay): HistoryPayGiven | null {
  const facts: HistoryPayGiven = {};
  for (const [column, raw] of Object.entries(pay)) {
    const value = isHistoricalPayColumn(column) && typeof raw === 'string' && raw.trim() ? historicalPayValue(column, raw.trim()) : null;
    if (value === null) return null;
    facts[column as HistoricalPayColumn] = { given: value };
  }
  return Object.keys(facts).length ? facts : null;
}
