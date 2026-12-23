import { canonicalColumnKey, LEAVE_HISTORY_REQUIRED_KEYS } from './leave-history-import-schema';
import { canonicalBfColumnKey, LEAVE_BF_REQUIRED_KEYS } from './leave-bf-import-schema';
export type LeaveDataImportType = 'history' | 'bf';
export function leaveDataImportType(value: unknown): LeaveDataImportType | null {
  return value === 'history' || value === 'bf' ? value : null;
}
/**
 * The wrong-file check both leave import pages share. Since 91a2a986 / 623cd002 each page has a FIXED type
 * (Import Leave History = 'history', Import Carry Forward = 'bf'), so a refusal names the card the file
 * belongs on rather than a Step 1 choice that no longer exists. The client checks first with the same
 * function (translated message); the server actions repeat it so nothing is written from the wrong file.
 */
export function requireLeaveImportHeaders(type: unknown, headers: readonly string[]): void {
  const selected = leaveDataImportType(type);
  if (!selected) throw new Error('Unknown leave import type.');
  const history = new Set(headers.map(canonicalColumnKey));
  const bf = new Set(headers.map(canonicalBfColumnKey));
  const wrongType = selected === 'history' ? bf.has('bf_days') : history.has('leave_reference') || history.has('leave_start_date') || history.has('leave_end_date');
  const required = selected === 'history' ? LEAVE_HISTORY_REQUIRED_KEYS : LEAVE_BF_REQUIRED_KEYS;
  const keys = selected === 'history' ? history : bf;
  if (wrongType || required.some(key => !keys.has(key))) throw new Error(selected === 'history'
    ? 'This file is not a leave history file. A carry-forward file belongs on Import Carry Forward; otherwise download this page\'s template.'
    : 'This file is not a carry-forward file. A leave history file belongs on Import Leave History; otherwise download this page\'s template.');
}
