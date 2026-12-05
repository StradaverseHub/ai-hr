/**
 * 82a98bda — each refused draft delete maps to its own message, and every message exists in all six locales.
 * Pure: classification is by error name (lib/payroll-draft-delete-error.ts), so no payroll core is loaded.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { draftDeleteMessageKey, type DraftDeleteMessageKey } from '../lib/payroll-draft-delete-error';

const named = (name: string, extra: Record<string, unknown> = {}) => Object.assign(new Error('x'), { name }, extra);

describe('draftDeleteMessageKey', () => {
  it('maps each known refusal to its own message', () => {
    expect(draftDeleteMessageKey(named('BatchNotDraftError'))).toBe('deleteDraftNotDraft');
    expect(draftDeleteMessageKey(named('DraftBatchNotFoundError'))).toBe('deleteDraftGone');
    expect(draftDeleteMessageKey(named('PayrollPeriodOwnershipUnavailable'))).toBe('deleteDraftBusy');
    for (const reason of ['rewards', 'leave', 'loan', 'attendance', 'tax', 'history', 'linked'])
      expect(draftDeleteMessageKey(named('DraftDeleteBlockedError', { reason }))).toBe(`deleteDraftBlocked.${reason}`);
  });

  it('keeps the general message for anything unclassified, and an unknown block reason reads as linked', () => {
    expect(draftDeleteMessageKey(new Error('boom'))).toBe('deleteDraftFailed');
    expect(draftDeleteMessageKey('not an error')).toBe('deleteDraftFailed');
    expect(draftDeleteMessageKey(named('DraftDeleteBlockedError', { reason: 'something-new' }))).toBe(
      'deleteDraftBlocked.linked',
    );
  });

  it('every key resolves to a non-empty message in all six locales, and the confirmation names the run', () => {
    const keys: DraftDeleteMessageKey[] = [
      'deleteDraftNotDraft', 'deleteDraftGone', 'deleteDraftBusy', 'deleteDraftFailed',
      'deleteDraftBlocked.rewards', 'deleteDraftBlocked.leave', 'deleteDraftBlocked.loan',
      'deleteDraftBlocked.attendance', 'deleteDraftBlocked.tax', 'deleteDraftBlocked.history',
      'deleteDraftBlocked.linked',
    ];
    for (const locale of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
      const list = JSON.parse(readFileSync(join(__dirname, '..', 'messages', `${locale}.json`), 'utf8')).payroll.list;
      for (const key of keys) {
        const value = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], list);
        expect(typeof value === 'string' && value.trim().length > 0, `${locale} payroll.list.${key}`).toBe(true);
      }
      for (const param of ['{company}', '{period}', '{cycle}']) expect(list.deleteDraftBody, locale).toContain(param);
    }
  });
});
