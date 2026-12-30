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

/** One line as it is sent to the panel: what a person reads, and no other record's id. */
export type LeaveCreditHistoryLine = Omit<LeaveCreditMovementRow, 'employmentId' | 'leaveTypeId' | 'accrualId'>;

/** One page of a numbered list. `page` is the page read: one past the end answers with the last. */
export type NumberedPage<Row> = { rows: Row[]; matched: number; page: number };

/** Somebody the Employee filter can choose. */
export type CreditEmployee = { id: string; name: string; employeeCode: string | null };

/** What a read-only action of this screen answers with: a refusal is said, never thrown. */
export type ScreenAnswer<T> = { ok: true; value: T } | { ok: false; error: string };
export type SearchCreditEmployees = (search: string) => Promise<ScreenAnswer<{ rows: CreditEmployee[]; more: boolean }>>;

/** What the panel asks for: '' where a filter is not set. */
export type CreditHistoryQuestion = { employee: string; movement: LeaveCreditMovement | ''; from: string; to: string; page: number };
export type ReadCreditHistory = (asked: CreditHistoryQuestion) => Promise<ScreenAnswer<NumberedPage<LeaveCreditHistoryLine>>>;
