/**
 * The Input Types a one-off Individual Transaction may record its quantity in. Dependency-free, so the entry screen,
 * the Excel template and the ledger service read the same list.
 *
 * 0f4f9b77 — 'minutes' is APPENDED: the existing five keep their order and meaning. A Minutes quantity is stored and
 * shown exactly as keyed (90 stays 90 minutes); nothing converts it to hours. Which Pay Items accept it is decided by
 * `payRuleAcceptsMinutes` (core/pay-rule.ts).
 */
export const TXN_UNITS = ['amount', 'qty', 'hours', 'days', 'units', 'minutes'] as const;
export type TxnUnit = (typeof TXN_UNITS)[number];
export const isTxnUnit = (value: unknown): value is TxnUnit => TXN_UNITS.includes(value as TxnUnit);
