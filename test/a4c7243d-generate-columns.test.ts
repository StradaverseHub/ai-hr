/**
 * a4c7243d stage 3 — the working behind a line of Generate Entitlement, without a database: it exists on a dry run only, and nothing
 * that is stored, staged or logged reads it.
 *
 * UPDATED FOR 470dbc9d revision 2, on purpose: the fourteen columns stood in the preview step, which is withdrawn at the reporter's
 * request, so their words and their table went with it (checked here to be gone from every language). The engine still works the
 * figures out, and test/a4c7243d-generate-columns-db.test.ts proves them against a real database.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { olderRunRows } from '../lib/leave-generation-people';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');
const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
const leaveMessages = (loc: string) => JSON.parse(read(`messages/${loc}.json`)).admin.leave as Record<string, string>;

describe('a4c7243d stage 3 · the copy and the wiring', () => {
  it('a run kept no figures, so its rows have none', () => {
    const [row] = olderRunRows([{ employmentId: 'e1', name: 'Aina', employeeCode: null, lines: [{ leaveTypeId: 'lt-s', leaveTypeName: 'Study Leave', outcome: 'no_entitlement', earnedMethodNotAnnualLeave: false }] }]);
    expect(Object.keys(row)).not.toContain('lines');
  });

  it('the words of the withdrawn columns are gone from every language, so nobody translates what no screen shows', () => {
    for (const loc of LOCALES) {
      expect(Object.keys(leaveMessages(loc)).filter((key) => /^generateFigure/.test(key)), loc).toEqual([]);
    }
  });

  it('the figures exist on a dry run only, and nothing stored reads them', () => {
    const leave = read('core/leave.ts');
    expect(leave).toContain('const figuresBase = dryRun');
    expect(leave).toContain('if (dryRun) pair.earnedToDate = earnedToDate;');
    const gen = read('core/leave-generation.ts');
    // The run item insert names its columns; `figures` is not one of them, nor in the event payload.
    const insert = gen.slice(gen.indexOf('tx.insert(leaveGenerationRunItem)'), gen.indexOf('await appendEvent(tx, {', gen.indexOf('tx.insert(leaveGenerationRunItem)')));
    expect(insert.length).toBeGreaterThan(100);
    expect(insert).not.toContain('figures');
    const payload = gen.slice(gen.indexOf("eventType: 'leave-generation.run'"), gen.indexOf('await logTx?.('));
    expect(payload.length).toBeGreaterThan(50);
    expect(payload).not.toContain('figures');
  });
});
