/**
 * HR's list of Replacement Credits shows all ten columns, Action included, without a sideways scroll. The list is as wide here as
 * it is in the app with the side menu open, in a window of 1280 pixels (934) and of 1366 pixels (1020), the usual laptop. jsdom
 * computes no layout, so this runs in real engines, in six languages. The people and the reasons are examples only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';

const at = vi.hoisted(() => ({ locale: 'en', messages: {} as Record<string, unknown> }));
vi.mock('next-intl/server', () => ({
  getLocale: async () => at.locale,
  getTranslations: async (namespace: string) => createTranslator({ locale: at.locale, messages: at.messages, namespace } as never),
}));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { EarnedCreditTable } from '../components/leave/earned-credit-cells';
import { LeaveCreditReverseDialog } from '../components/leave/leave-credit-reverse-dialog';
import { ReplacementCreditDetailsButton } from '../components/leave/replacement-credit-details';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import type { EarnedLeaveCreditRow } from '../packs/leave/service';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;

const row = (n: number, over: Partial<EarnedLeaveCreditRow> = {}): EarnedLeaveCreditRow => ({
  accrualId: `credit-${n}`, employmentId: `employment-${n}`, employeeName: 'Fictional Worker', employeeCode: `F-000${n}`,
  workedDate: '2026-09-16', workedDayKind: 'holiday', expiresOn: '2027-01-04',
  earned: 1, used: 0, available: 1, expired: 0, status: 'available', reversible: true,
  reason: 'Work on non working day', actorName: 'Fictional Officer', actorIsSystem: false, recordedAt: '2026-10-06T01:00:00.000Z',
  usage: [], unattributedUsed: 0, settled: false, reversalReason: null, ...over,
});
const ROWS = [
  row(1),
  row(2, {
    employeeName: 'Fictional Muhammad Kamaruddin bin Abdul Rahman', employeeCode: 'FICTION00012MY', used: 0.5, available: 0.5, status: 'partially_used', reversible: false,
    usage: [{ requestId: 'request', date: '2026-11-02', days: 0.5 }], reason: 'Stock take at the Fictional Distribution Centre', actorName: 'Fictional Letchumanan a/l Subramaniam',
  }),
  row(3, { workedDayKind: 'workday', status: 'reversed', available: 0, reversible: false, reversalReason: 'Entered twice', actorName: null, actorIsSystem: true }),
  row(4, { workedDayKind: 'rest_day', used: 1, available: 0, status: 'fully_used', reversible: false, usage: [{ requestId: 'whole day', date: '2026-11-02', days: 1 }] }),
  row(5, { workedDayKind: 'off_day', status: 'expired', available: 0, expired: 1, reversible: false }),
  row(6, { status: 'paid_out', available: 0, reversible: false }),
];

/** A browser may end a line after a slash, so "a/l" counts as two words. Firefox does. */
const WORDS = /[^\s/]+\/?/g;
const DATES = /\d{2}-[A-Za-z]{3}-\d{4}/g;
/** Words, or dates, of the list that stand on more than one line. */
const broken = (root: HTMLElement, what: RegExp) => {
  const text = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out: string[] = [];
  while (text.nextNode()) {
    const node = text.currentNode as Text;
    for (const word of node.data.matchAll(what)) {
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      if (new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1) out.push(word[0]);
    }
  }
  return out;
};

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  await page.viewport(1280, 720);
});

describe.each(Object.keys(RAW) as Locale[])('%s', (locale) => {
  it.each([[1280, 934], [1366, 1020]])('in a window of %d, Action is on the screen and nothing is cut', async (window_, width) => {
    await page.viewport(window_, 800);
    document.documentElement.setAttribute('data-ui-theme', 'atelier');
    at.locale = locale;
    at.messages = fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never;
    const list = await EarnedCreditTable({
      rows: ROWS,
      action: (r) => (
        <div className="flex flex-col items-start gap-1.5">
          <ReplacementCreditDetailsButton accrualId={r.accrualId} read={vi.fn()} />
          {r.reversible && <LeaveCreditReverseDialog accrualId={r.accrualId} action={vi.fn()} />}
        </div>
      ),
    });
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={at.messages as never}>
        <main style={{ width }}>{list}</main>
      </NextIntlClientProvider>,
    );
    const table = screen.getByTestId('earned-leave-credits');
    const box = table.parentElement!;
    const headings = [...table.querySelectorAll('thead th')];
    expect(headings).toHaveLength(10);
    expect(box.clientWidth, 'as wide as in the app').toBe(width);
    const widths = headings.map((h) => `${h.textContent} ${Math.round(h.getBoundingClientRect().width)}`).join(', ');
    expect(box.scrollWidth, `no sideways scroll: ${widths}`).toBeLessThanOrEqual(box.clientWidth);
    for (const button of screen.getAllByTestId('replacement-credit-details')) expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(box.getBoundingClientRect().right);
    expect(table.textContent!.match(DATES)!.length, 'every row has its dates').toBeGreaterThan(ROWS.length * 3);
    expect(broken(table, DATES), 'a date is in one piece').toEqual([]);
    // Thai and Chinese are written without spaces, so a line may end between any two of their words.
    if (locale !== 'th' && locale !== 'zh') expect(broken(table, WORDS)).toEqual([]);
  });
});
