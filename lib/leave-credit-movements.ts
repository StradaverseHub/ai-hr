/**
 * 939767d3 — the words of Replacement Credit's Audit History: the 11 kinds of movement, and one line as the panel shows it.
 * No database import, because the panel in the browser and the reader (core/leave-credit-movements.ts) both use it.
 */
import type { ToilWorkedDayKind } from '../db/schema';

export const LEAVE_CREDIT_MOVEMENTS = [
  'earned_request',
  'earned_roster',
  'earned_attendance',
  'earned_other',
  'added_hr',
  'used',
  'returned',
  'reversed',
  'expired',
  'paid_out',
  'other',
] as const;
export type LeaveCreditMovement = (typeof LEAVE_CREDIT_MOVEMENTS)[number];
export type LeaveCreditStatus = 'available' | 'used' | 'reversed' | 'expired' | 'paid_out';

export const isLeaveCreditMovement = (value: unknown): value is LeaveCreditMovement =>
  (LEAVE_CREDIT_MOVEMENTS as readonly unknown[]).includes(value);

/** Rows on one page, of the credits and of their movements. */
export const REPLACEMENT_CREDIT_PAGE_SIZE = 50;

export type LeaveCreditMovementRow = {
  ledgerEntryId: string;
  employmentId: string;
  employeeName: string;
  employeeCode: string | null;
  leaveTypeId: string;
  /** The ledger row's effective date — the DATE column, and the date the panel's From and To ask about. */
  effectiveOn: string;
  /** When the row was written (ISO instant) — the "when" beside who did it. */
  recordedAt: string;
  movement: LeaveCreditMovement;
  accrualId: string | null;
  workedDate: string | null;
  workedDayKind: ToilWorkedDayKind | null;
  balanceBefore: number;
  days: number;
  balanceAfter: number;
  expiresOn: string | null;
  reason: string | null;
  actorName: string | null;
  actorIsSystem: boolean;
  status: LeaveCreditStatus | null;
};

/** One page of a numbered list. `page` is the page read: one past the end answers with the last. */
export type NumberedPage<Row> = { rows: Row[]; matched: number; page: number };
