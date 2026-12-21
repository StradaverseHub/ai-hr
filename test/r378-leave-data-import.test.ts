import { describe, expect, it } from 'vitest';
import { LEAVE_HISTORY_COLUMNS } from '../lib/leave-history-import-schema';
import { LEAVE_BF_COLUMNS } from '../lib/leave-bf-import-schema';
import { leaveDataImportType, requireLeaveImportHeaders } from '../lib/leave-data-import';
const history = LEAVE_HISTORY_COLUMNS.map(column => column.header);
const bf = LEAVE_BF_COLUMNS.map(column => column.header);
describe('selected leave import contract', () => {
  it('has no default and accepts only explicit recognized types', () => {
    for (const value of [undefined, null, '', 'balance', [], { type: 'bf' }]) expect(leaveDataImportType(value)).toBeNull();
    expect(leaveDataImportType('history')).toBe('history'); expect(leaveDataImportType('bf')).toBe('bf');
  });
  it('accepts both actual supplied template headers', () => {
    expect(() => requireLeaveImportHeaders('history', history)).not.toThrow();
    expect(() => requireLeaveImportHeaders('bf', bf)).not.toThrow();
  });
  // 91a2a986 / 623cd002 — UPDATED, NOT LOOSENED: each page has a fixed type now, so the refusal names the card
  // the file belongs on instead of a Step 1 choice that no longer exists.
  it('refuses wrong and conflicting files before any writes, naming the right card', () => {
    expect(() => requireLeaveImportHeaders('history', bf)).toThrow('A carry-forward file belongs on Import Carry Forward');
    expect(() => requireLeaveImportHeaders('bf', history)).toThrow('A leave history file belongs on Import Leave History');
    expect(() => requireLeaveImportHeaders('history', [...history, 'B/F Days'])).toThrow('Import Carry Forward');
    expect(() => requireLeaveImportHeaders('bf', [...bf, 'Leave Start Date'])).toThrow('Import Leave History');
    expect(() => requireLeaveImportHeaders('unknown', bf)).toThrow('Unknown leave import type');
    for (const t of ['history', 'bf']) expect(() => requireLeaveImportHeaders(t, [])).toThrow();
  });
  it('each server action checks its own fixed type', async () => {
    const { readFileSync } = await import('node:fs');
    const history = readFileSync('app/admin/leave-config/history-import/actions.ts', 'utf8');
    const carry = readFileSync('app/admin/leave-config/bf-import/actions.ts', 'utf8');
    expect(history.match(/requireLeaveImportHeaders\('history', headers\)/g)).toHaveLength(2);
    expect(carry.match(/requireLeaveImportHeaders\('bf', headers\)/g)).toHaveLength(2);
  });
  it('preserves accepted aliases, any order and unrelated extra columns', () => {
    const aliases = history.map(header => header === 'Employee No.' ? 'Employee Code' : header === 'Leave Reference' ? 'Leave Ref' : header === 'Number of Day' ? 'No of Days' : header).reverse();
    expect(() => requireLeaveImportHeaders('history', [...aliases, 'External Note'])).not.toThrow();
    const bfAliases = bf.map(header => header === 'Employee ID' ? 'Employee Number' : header === 'B/F Days' ? 'Brought Forward Days' : header === 'Entitlement Year' ? 'Year' : header);
    expect(() => requireLeaveImportHeaders('bf', [...bfAliases, 'External Note'])).not.toThrow();
  });
});
