/**
 * 939767d3 — the Audit History panel in the real browser engines, in six languages, in a window of 1280 and of 1366 pixels: all 11
 * columns are on the screen without a sideways scroll, every date is in one piece, nothing hangs out of its column, and the panel
 * leaves a part of the page in sight; a filter that leaves one short line moves no heading. In a window of 768 it fills the screen and shows each movement as a card. The people and
 * the reasons are examples only. What HR does in it is in replacement-credit-audit-history-939767d3.dom.test.tsx.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/admin/leave-config/leave-credit', useSearchParams: () => new URLSearchParams() }));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { AuditHistoryButton } from '../app/admin/leave-config/leave-credit/audit-history';
import { LEAVE_CREDIT_MOVEMENTS, type LeaveCreditHistoryLine } from '../lib/leave-credit-movements';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const STATUSES = ['available', 'used', 'reversed', 'expired', 'paid_out'] as const;
const KINDS = ['workday', 'rest_day', 'off_day', 'holiday'] as const;
/** One line of every movement, with the longest things a line holds. */
const ROWS: LeaveCreditHistoryLine[] = LEAVE_CREDIT_MOVEMENTS.map((movement, i) => ({
  ledgerEntryId: `line-${i}`, movement, effectiveOn: '2026-12-28', recordedAt: '2026-12-28T04:30:00.000Z',
  employeeName: i % 2 ? 'Fictional Muhammad Kamaruddin bin Abdul Rahman' : 'Fictional Worker', employeeCode: i % 2 ? 'FICTION00012MY' : 'F-0001',
  workedDate: i % 4 === 3 ? null : '2026-12-08', workedDayKind: i % 4 === 3 ? null : KINDS[i % 4]!,
  balanceBefore: 100.25, days: i % 2 ? -10.5 : 10.5, balanceAfter: i % 2 ? 89.75 : 110.75, expiresOn: i % 4 === 3 ? null : '2027-03-08',
  reason: i % 3 ? 'Stock take at the Fictional Distribution Centre' : null, actorName: i % 2 ? 'Fictional Letchumanan a/l Subramaniam' : null, actorIsSystem: i % 2 === 0,
  status: STATUSES[i % STATUSES.length]!,
}));

/** A line with the shortest things a line holds. */
const SHORT: LeaveCreditHistoryLine = { ...ROWS[0]!, ledgerEntryId: 'short', movement: 'other', employeeName: 'Aina', employeeCode: null, workedDate: null, workedDayKind: null, balanceBefore: 0, days: 1, balanceAfter: 1, expiresOn: null, reason: null, actorName: null, actorIsSystem: false, status: null };

const DATES = /\d{2}-[A-Za-z]{3}-\d{4}/g;
/** Dates that stand on more than one line. */
const broken = (root: HTMLElement) => {
  const text = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), out: string[] = [];
  while (text.nextNode()) for (const date of (text.currentNode as Text).data.matchAll(DATES)) {
    const range = document.createRange();
    range.setStart(text.currentNode, date.index);
    range.setEnd(text.currentNode, date.index + date[0].length);
    if (new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1) out.push(date[0]);
  }
  return out;
};
/** Words that stand further to the right than their own column. */
const hanging = (table: HTMLElement) => [...table.querySelectorAll('th, td')].flatMap((cell) => {
  const range = document.createRange();
  range.selectNodeContents(cell);
  const by = Math.max(0, ...[...range.getClientRects()].map((r) => r.right)) - cell.getBoundingClientRect().right;
  return by > 1 ? [`${cell.textContent} by ${Math.round(by)}`] : [];
});

async function openAt(locale: Locale, width: number, height: number) {
  await page.viewport(width, height);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      <AuditHistoryButton employee={null} read={async (asked) => ({ ok: true, value: asked.movement ? { rows: [SHORT], matched: 1, page: 1 } : { rows: ROWS, matched: 312, page: 1 } })} search={async () => ({ ok: true, value: { rows: [], more: false } })} />
    </NextIntlClientProvider>,
  );
  screen.getByTestId('replacement-credit-audit-history').click();
  const table = await screen.findByRole('table'), panel = screen.getByRole('dialog');
  await expect.poll(() => panel.getAnimations().filter((a) => a.playState === 'running').length).toBe(0);
  return { table, panel, body: panel.querySelector<HTMLElement>('[data-drawer-body]')! };
}

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  await page.viewport(1280, 720);
});

describe.each(Object.keys(RAW) as Locale[])('%s', (locale) => {
  it.each([1280, 1366])('in a window of %d, all 11 columns are on the screen and nothing is cut', async (width) => {
    const { table, panel, body } = await openAt(locale, width, 800), at = panel.getBoundingClientRect(), box = table.parentElement!;
    expect(Math.round(at.right)).toBe(width);
    expect(at.left, 'a part of the page stays in sight').toBeGreaterThan(150);
    const headings = [...table.querySelectorAll('thead th')], widths = headings.map((h) => `${h.textContent} ${Math.round(h.getBoundingClientRect().width)}`).join(', ');
    expect(headings).toHaveLength(11);
    expect(box.scrollWidth, `no sideways scroll: ${widths}`).toBeLessThanOrEqual(box.clientWidth);
    expect(body.scrollWidth, widths).toBeLessThanOrEqual(body.clientWidth);
    expect(headings.at(-1)!.getBoundingClientRect().right).toBeLessThanOrEqual(width);
    expect(table.textContent!.match(DATES)!.length, 'every line has its dates').toBeGreaterThan(ROWS.length * 3);
    expect(broken(table), 'a date is in one piece').toEqual([]);
    expect(hanging(table), widths).toEqual([]);
  });
  it('the headings stand still whatever the lines say', async () => {
    const { table, panel } = await openAt(locale, 1366, 800);
    const places = () => [...panel.querySelectorAll('thead th')].map((h) => { const r = h.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(' '); });
    const before = places();
    expect(within(table).getAllByRole('row')).toHaveLength(1 + ROWS.length);
    fireEvent.change(panel.querySelector('select')!, { target: { value: 'other' } });
    await expect.poll(() => within(panel).getAllByRole('row').length).toBe(2);
    expect(places()).toEqual(before);
  });
  it('in a window of 768 the panel fills the screen', async () => {
    const { table, panel, body } = await openAt(locale, 768, 1024), at = panel.getBoundingClientRect();
    expect([at.left, at.width].map(Math.round)).toEqual([0, 768]);
    expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth);
    expect(broken(table)).toEqual([]);
  });
});
