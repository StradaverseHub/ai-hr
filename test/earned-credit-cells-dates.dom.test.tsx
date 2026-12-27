/**
 * Replacement Credit list: its dates name the month. They were written by the browser language's own numbers, and "en" means
 * month first, so 4 January 2027 read as 01/04/2027, which HR here reads as 1 April.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { EarnedLeaveCreditRow } from '../packs/leave/service';

vi.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  getTranslations: async () => (key: string, values?: Record<string, unknown>) => [key, ...Object.values(values ?? {})].join(' '),
}));

import { EarnedCreditCells } from '../components/leave/earned-credit-cells';

const row: EarnedLeaveCreditRow = {
  accrualId: 'credit', employmentId: 'employment', employeeName: 'Fictional Worker', employeeCode: 'F-0001',
  workedDate: '2026-09-16', workedDayKind: 'holiday', expiresOn: '2027-01-04',
  earned: 1, used: 0.5, available: 0.5, expired: 0, status: 'partially_used', reversible: false,
  // 01:30 on 7 October in Kuala Lumpur, still 6 October in UTC.
  reason: 'Fictional reason', actorName: 'Fictional HR', actorIsSystem: false, recordedAt: '2026-10-06T17:30:00.000Z',
  usage: [{ requestId: 'request', date: '2026-11-02', days: 0.5 }],
  unattributedUsed: 0, settled: false, reversalReason: null,
};

async function drawn() {
  const place = document.createElement('div');
  place.innerHTML = renderToStaticMarkup(<table><tbody><tr>{await EarnedCreditCells({ row, includeEmployee: true })}</tr></tbody></table>);
  return place;
}

describe('the dates of a Replacement Credit in the list', () => {
  it('are written day, month name, year, on the Kuala Lumpur calendar', async () => {
    const text = (await drawn()).textContent;
    for (const written of ['16-Sep-2026', '04-Jan-2027', '02-Nov-2026', '07-Oct-2026 01:30']) expect(text).toContain(written);
    expect(text).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
  });

  it('keep the added date in one piece: only the time may go to the next line', async () => {
    const whole = [...(await drawn()).querySelectorAll('span.whitespace-nowrap')].map((part) => part.textContent);
    expect(whole).toEqual(expect.arrayContaining(['07-Oct-2026', '01:30', '02-Nov-2026']));
  });
});
