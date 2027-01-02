/**
 * Leave Management > View details: the lines of Balance Movement add up to the Available Balance under them, and Leave Taken counts the leave
 * year shown. Against a real database, with the screen's own components:
 *  - for every kind of leave type, in an earlier leave year, in the middle of one, at its end and far ahead, the lines as they are printed
 *    add up to the balance as it is printed; a few of them are worked out by hand, line by line;
 *  - carried days that expired in two entries on one date are both counted, listed and in the file;
 *  - the page, its explanation and the file of leave balances say the same about Leave Taken, and so do Leave History and My Leave;
 *  - "Fully used" and the list of leave types do not lose anybody by it;
 *  - My Leave > Leave Details and the balance read behind My Team, the personnel record, the assistant and settlement stay as they are.
 *
 * Mocked: the login, the request's cookies, next-intl's request catalogue (the shipping messages; a missing key throws), the link, and the
 * side panel of the explanation, whose lines are drawn in the page instead. All names are invented (test/helpers/leave-figures-fixture.ts).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const held = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));
vi.mock('../lib/session', async (original) => ({ ...(await original<typeof import('../lib/session')>()), getSession: async () => held.session, getBrowserCommandSession: async () => held.session }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return {
    getLocale: async () => 'en',
    getTranslations: async (arg?: string | { namespace?: string }) => createTranslator({
      locale: 'en', messages, namespace: (typeof arg === 'string' ? arg : arg?.namespace) as never, onError: (e: Error) => { throw e; } }),
  };
});
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return { default: ({ href, children }: { href: string; children?: unknown }) => createElement('a', { href }, children as never) };
});
vi.mock('../components/leave/EntitlementBreakdown', async () => {
  const { createElement } = await import('react');
  const { NextIntlClientProvider } = await import('next-intl');
  const { useLeaveWorking } = await import('../components/leave/leave-working');
  const messages = (await import('../messages/en.json')).default;
  type Given = Omit<Parameters<typeof useLeaveWorking>[0], 'dateText'>;
  const Lines = (p: Given) => createElement('div', { 'data-testid': 'explanation' }, useLeaveWorking({ data: p.data, summary: p.summary, asOf: p.asOf, hrExplanation: p.hrExplanation, dateText: (iso) => iso }).lines);
  return { EntitlementBreakdown: (p: Given) => createElement(NextIntlClientProvider, { locale: 'en', timeZone: 'Asia/Kuala_Lumpur', messages: messages as never, children: createElement(Lines, p) }) };
});

import { renderToStaticMarkup } from 'react-dom/server';
import { GET } from '../app/admin/leave-config/leave-management/export/route';
import { EntitlementDetails } from '../app/admin/leave-config/leave-management/entitlement-details';
import { readHistoryTabTx } from '../app/admin/leave-config/leave-management/history-data';
import { leaveEntitlementDetailsTx, leaveEntitlementOverviewTx, type LeaveEntitlementOverviewRow } from '../app/admin/leave-config/leave-management/overview-data';
import { employeeBalanceRows } from '../app/leave/balance-rows/rows';
import { CARRY_FORFEIT_REASON_EXPIRY } from '../core/leave';
import { leaveInquirySnapshot } from '../core/leave-inquiry';
import { myLeaveDashboard } from '../core/my-leave';
import { leaveBalances } from '../core/read';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { parseCsv } from '../lib/csv';
import { applicableOverview, entitlementTransactionHistory, historyTotal, zeroBalanceReason } from '../lib/leave-entitlement-overview';
import { parseInquiryQuery } from '../lib/leave-inquiry-query';
import { createEligibilityRule, createEntitlementTemplate } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildLeaveFigures, KINDS, type Figures, type Member } from './helpers/leave-figures-fixture';

const MIDDLE = '2026-06-30', END = '2026-12-31', AHEAD = '2031-03-15';
let b: Base, w: Figures;

type Entry = { type: string; on: string; days: number; entry?: 'accrual' | 'adjustment'; /** Leave taken: the leave type applied for, and the days of it that were unpaid. */ as?: string; unpaid?: number; reason?: string };
/** Stored rows of one employee, as the fixture writes them: a debit has its application. */
async function record(who: Member, entries: readonly Entry[]) {
  for (const { type, on, days, entry, as, unpaid, reason } of entries) {
    let sourceRequestId: string | null = null;
    if (as) {
      const [row] = await owner.db.insert(schema.leaveRequest).values({ tenantId: b.tenantId, employmentId: who.employmentId, leaveTypeId: w.types[as]!, startDate: on, endDate: on,
        days: (-days + (unpaid ?? 0)).toFixed(2), unpaidDays: unpaid?.toFixed(2) ?? null, status: 'approved' }).returning({ id: schema.leaveRequest.id });
      sourceRequestId = row!.id;
    }
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: who.employmentId, leaveTypeId: w.types[type]!, entryType: as ? 'debit' : entry ?? 'accrual', days: days.toFixed(2), effectiveOn: on, sourceRequestId, reason: reason ?? null });
  }
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  w = await buildLeaveFigures(b);
  held.session = w.hr;

  const type = async (code: string, name: string, over: Partial<typeof schema.leaveType.$inferInsert> = {}) => {
    const [row] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code, name, allowNegativeBalance: true, ...over }).returning({ id: schema.leaveType.id });
    w.types[code] = row!.id;
  };
  // Two shared balances whose leave types follow different leave years: one from the joining date lent to a calendar one, and the other way round.
  await type('CLUB', 'Club Leave', { yearCycleOverride: 'a2a' });
  await type('CLUBC', 'Club Calendar Leave', { yearCycleOverride: 'c2c', balanceSourceTypeId: w.types.CLUB });
  await type('TRIP', 'Trip Leave', { yearCycleOverride: 'c2c' });
  await type('TRIPA', 'Trip Anniversary Leave', { yearCycleOverride: 'a2a', balanceSourceTypeId: w.types.TRIP });
  await type('EVENT', 'Event Leave', { yearCycleOverride: 'event', eventDaysPerEvent: '3' });
  await type('PAST', 'Past Leave', { allowUnpaidLeave: true });
  await type('FULL', 'Full Leave');
  await type('LENT', 'Lent Leave');
  await type('LENTB', 'Lent Borrower Leave', { balanceSourceTypeId: w.types.LENT });
  await type('KEPT', 'Kept Leave', { carryForwardEnabled: true, carryForwardMax: '5.00', carryForwardExpiryMode: 'date', carryForwardExpiryMonth: 3, carryForwardExpiryDay: 31 });
  for (const code of ['FULL', 'LENT', 'KEPT']) {
    const { lineageId } = await createEntitlementTemplate(w.hr, { leaveTypeId: w.types[code]!, name: `${code} table`, serviceBands: [{ fromYears: 0, toYears: null, days: 14 }], validFrom: '2020-01-01' });
    await createEligibilityRule(w.hr, { name: `${code} rule`, templateLineageId: lineageId, criteria: { companyIds: [b.companyId] }, validFrom: '2020-01-01' });
  }

  await record(w.of('anniversary'), [
    // The leave year of Club Leave starts on 1 April: the day in January belongs to the one before, also for the calendar leave type.
    { type: 'CLUB', on: '2025-04-01', days: 5 }, { type: 'CLUB', on: '2026-01-12', days: -1, as: 'CLUBC' }, { type: 'CLUB', on: '2026-04-01', days: 5 }, { type: 'CLUB', on: '2026-05-18', days: -2, as: 'CLUBC' }, { type: 'CLUB', on: '2026-06-02', days: -1, as: 'CLUB' },
    // The one of Trip Leave starts on 1 January: the days in February belong to it, also for the leave type of the joining date.
    { type: 'TRIP', on: '2025-01-01', days: 6 }, { type: 'TRIP', on: '2025-11-10', days: -1, as: 'TRIPA' }, { type: 'TRIP', on: '2026-01-01', days: 6 }, { type: 'TRIP', on: '2026-02-10', days: -2, as: 'TRIPA' },
    { type: 'EVENT', on: '2025-06-02', days: 3 }, { type: 'EVENT', on: '2025-06-02', days: -3, as: 'EVENT' }, { type: 'EVENT', on: '2026-06-02', days: 3 }, { type: 'EVENT', on: '2026-06-02', days: -3, as: 'EVENT' },
  ]);
  await record(w.of('joiner'), [{ type: 'ANNUAL', on: '2026-12-01', days: -0.5, as: 'ANNUAL' }]);
  // Nothing but two unpaid days of the year before, under a leave type that no table gives anybody.
  await record(w.of('rules'), [{ type: 'PAST', on: '2025-08-04', days: 0, as: 'PAST', unpaid: 2 }]);

  const given = (type: string, year: number, days = 14): Entry => ({ type, on: `${year}-01-01`, days });
  const withdrawn: Entry = { type: 'FULL', on: '2026-02-02', days: -14, entry: 'adjustment', reason: 'Fictional withdrawal' };
  await record(w.of('history', 0), [given('FULL', 2025), { type: 'FULL', on: '2025-07-01', days: -14, as: 'FULL' }, given('FULL', 2026), withdrawn]);
  await record(w.of('history', 1), [given('FULL', 2025), { type: 'FULL', on: '2025-07-01', days: -28, as: 'FULL' }, given('FULL', 2026)]);
  await record(w.of('history', 2), [given('FULL', 2025), { type: 'FULL', on: '2025-07-01', days: -14, as: 'FULL' }, given('FULL', 2026), { type: 'FULL', on: '2026-07-01', days: -14, as: 'FULL' }]);
  await record(w.of('history', 3), [given('FULL', 2026), withdrawn]);
  await record(w.of('history', 0), [given('LENT', 2025, 2), { type: 'LENT', on: '2025-07-01', days: -2, as: 'LENT' }, given('LENT', 2026, 2), { type: 'LENT', on: '2026-07-01', days: -2, as: 'LENTB' }]);
  // Leave of two leave years, all of it paid by its own balance.
  await record(w.of('earned', 1), [given('FULL', 2025), { type: 'FULL', on: '2025-07-01', days: -4, as: 'FULL' }, given('FULL', 2026), { type: 'FULL', on: '2026-08-03', days: -3, as: 'FULL' }]);

  // Two entries of the yearly expiry on one date: 5 days brought forward, 2 of them used in February, so 3 expired; then the leave of February was
  // cancelled and the 2 days that came back expired as well. Afterwards one of them took 11 days. For two others HR took the days by hand
  // instead, and one of these took 11 days afterwards; for the last one the yearly expiry took 3 and HR dated 2 more on the same date.
  const expired = (days: number): Entry => ({ type: 'KEPT', on: '2026-03-31', days, entry: 'adjustment', reason: CARRY_FORFEIT_REASON_EXPIRY });
  const byHand = (days: number): Entry => ({ type: 'KEPT', on: '2026-03-31', days, entry: 'adjustment', reason: 'Fictional: carried days expired' });
  const later: Entry = { type: 'KEPT', on: '2026-05-04', days: -11, as: 'KEPT' };
  for (const [who, second] of [[w.of('recalculated', 1), expired(-2)], [w.of('recalculated', 2), expired(-2)], [w.of('earned', 2), byHand(-2)]] as const) {
    await record(who, [given('KEPT', 2025, 5), given('KEPT', 2026), { type: 'KEPT', on: '2026-02-10', days: -2, as: 'KEPT' }, expired(-3), second]);
    const [cancelled] = await owner.db.update(schema.leaveRequest).set({ status: 'cancelled' }).where(and(eq(schema.leaveRequest.employmentId, who.employmentId), eq(schema.leaveRequest.leaveTypeId, w.types.KEPT!))).returning({ id: schema.leaveRequest.id });
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: who.employmentId, leaveTypeId: w.types.KEPT!, entryType: 'debit', days: '2.00', effectiveOn: '2026-02-10', sourceRequestId: cancelled!.id });
  }
  await record(w.of('recalculated', 2), [later]);
  await record(w.of('recalculated', 3), [given('KEPT', 2025, 5), given('KEPT', 2026), byHand(-5)]);
  await record(w.of('earned', 3), [given('KEPT', 2025, 5), given('KEPT', 2026), byHand(-5), later]);
}, 300_000);
afterAll(closeAll);

// ── What the screen prints ───────────────────────────────────────────────────────────────────────────────

const overview = (who: Member, today: string, year?: string) => {
  const q = parseInquiryQuery({ emp: who.employmentId, asOf: today }, 'balances');
  return leaveInquirySnapshot(w.hr, [b.companyId], q, (tx, scope) => leaveEntitlementOverviewTx(tx, w.hr, scope, q, { today, rawYear: year, locale: 'en' }));
};
/** Its name in the fixture; the one leave type that the product added by itself (REPLACEMENT) goes by its own code. */
const codeOf = (row: LeaveEntitlementOverviewRow) => Object.entries(w.types).find(([, id]) => id === row.leaveTypeId)?.[0] ?? row.code;

type Line = { key: string; sign: string; label: string; figure: string };
type Panel = { html: string; lines: Line[]; available: string; explained: { from: string; to: string; days: string } | null; text: string };
/** One leave type's details, as the browser gets them. */
async function drawn(row: LeaveEntitlementOverviewRow, who: Member): Promise<Panel> {
  const html = renderToStaticMarkup(await EntitlementDetails({ details: { open: true, row, records: null }, employmentId: who.employmentId, retryHref: '/retry' }));
  const lines = [...html.matchAll(/data-testid="leave-details-movement-(\w+)"><div[^>]*><span[^>]*><span aria-hidden="true"[^>]*>([^<]*)<\/span>(?:<span class="sr-only">[^<]*<\/span>)?([^<]*)<\/span><span[^>]*data-figure="\w+">([^<]*)</g)]
    .map(([, key, sign, label, figure]) => ({ key: key!, sign: sign!, label: label!, figure: figure! }));
  const available = /data-field="available"[\s\S]*?<dd[^>]*>([\s\S]*?)<\/dd>/.exec(html)?.[1]?.replaceAll(/<[^>]+>/g, '') ?? 'not a figure';
  const text = html.slice(html.indexOf('data-testid="explanation"'), html.indexOf('data-testid="leave-details-section-movement"')).replaceAll(/<[^>]+>/g, '\n').replaceAll(/\n+/g, '\n');
  const said = /(Approved|No) leave taken from (\S+) to (\d{4}-\d\d-\d\d)(?:: (-?\d+\.\d\d))?\.\n/.exec(text);
  return { html, lines, available, text, explained: said && { from: said[2]!, to: said[3]!, days: said[1] === 'No' ? '0.00' : said[4]! } };
}
/** The rows of a table in the drawn details, cell by cell, as text. */
const tableIn = (html: string, id: string) => [...(new RegExp(`data-testid="${id}"[\\s\\S]*?<tbody[^>]*>([\\s\\S]*?)</tbody>`).exec(html)?.[1] ?? '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)]
  .map(([, row]) => [...row!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(([, cell]) => cell!.replaceAll(/<[^>]+>/g, '')));
const figureOf = (panel: Panel, key: string) => Number(panel.lines.find((line) => line.key === key)?.figure ?? 0);
const cents = (v: number) => Math.round(v * 100);
/** What the reader gets by adding the printed lines, in hundredths of a day. */
const added = (panel: Panel) => panel.lines.reduce((sum, { sign, figure }) => sum + (sign === '−' ? -1 : 1) * cents(Number(figure)), 0);

/** The cells of one date's file: `code|leave type` to Leave Taken and the days of other leave types. */
async function file(asOf: string) {
  const res = await GET(new Request(`http://leave.test/file?asOf=${asOf}`));
  expect(res.status).toBe(200);
  const [head, ...rows] = parseCsv(await res.text());
  expect([4, 9, 10, 13, 18, 19].map((i) => head![i])).toEqual(['Leave Code', 'Brought Forward', 'Taken', 'Share', 'Forfeited BF', 'Balance']);
  return new Map(rows.map((row) => [`${row[0]}|${row[4]}`, { brought: row[9], taken: row[10], share: row[13], expired: row[18], balance: row[19] }]));
}

const TIMES = [['the end of the leave year', END, undefined], ['the leave year before', END, '2025'], ['the middle of a leave year', MIDDLE, undefined], ['a day far ahead', AHEAD, undefined]] as const;

describe('the printed lines of Balance Movement', () => {
  it.each(TIMES)('add up to the printed balance for every kind of leave type: %s', async (_, today, year) => {
    const wrong: string[] = [], seen = new Set<string>();
    for (const kind of KINDS) {
      const who = w.of(kind, kind === 'history' ? 1 : 0);
      for (const row of (await overview(who, today, year)).rows) {
        if (!row.breakdown) continue;
        const panel = await drawn(row, who), what = `${kind} ${codeOf(row)}`;
        seen.add(codeOf(row));
        if (row.entitlementFromPool !== null) {
          // It has no balance of its own: nothing of the shared balance is printed as if it were, and no sum is promised.
          expect(panel.lines.map((line) => line.figure), what).toEqual(['0.00', '—', '—', '—', '0.00', '0.00']);
          expect(panel.available, what).toMatch(/^Uses .+ balance/);
          continue;
        }
        expect(panel.lines.map((line) => line.key), what).toEqual(expect.arrayContaining(['ytdEntitled', 'broughtForward', 'forfeitedBf', 'adjustment', 'taken', 'pending']));
        if (added(panel) !== cents(Number(panel.available))) wrong.push(`${what}: ${panel.lines.map((line) => `${line.sign} ${line.figure} ${line.label}`).join(' ')} = ${panel.available}`);
      }
    }
    expect(wrong).toEqual([]);
    expect([...seen].sort()).toEqual(expect.arrayContaining(['AGED', 'ANNUAL', 'CLUB', 'CLUBC', 'EMERG', 'EVENT', 'FULL', 'LENT', 'MONTHLY', 'MOVED', 'NOPAY', 'STUDY', 'TRIP', 'VOL']));
  }, 600_000);

  const EARNED = 'Earned to Date', BEFORE = 'Balance from the leave year before', EXPIRED = 'Expired Brought Forward', TAKEN = 'Leave Taken', SHARE = 'Used by other leave types sharing this balance',
    WITHOUT = 'Taken without using this balance', PENDING = 'Pending Duration', PENDING_SHARE = 'Pending in other leave types', FORMER = 'Used by leave types that no longer share this balance';
  it.each<[string, Member['kind'], string, string, string | undefined, [string, string, string][], string]>([
    // 12 - 4 - 2 left 6 days, of which 1 was over the limit and 2 expired. Half a day of the 3.5 was unpaid.
    ['a shared balance', 'pool', 'ANNUAL', END, undefined, [['', EARNED, '14.00'], ['+', BEFORE, '6.00'], ['−', EXPIRED, '3.00'], ['+', 'Adjustment', '1.25'], ['−', TAKEN, '3.50'], ['−', SHARE, '3.00'], ['+', WITHOUT, '0.50'], ['−', PENDING, '0.50'], ['−', PENDING_SHARE, '1.00']], '10.75'],
    ['a shared balance in its earlier leave year', 'pool', 'ANNUAL', END, '2025', [['', EARNED, '12.00'], ['−', TAKEN, '4.00'], ['−', SHARE, '2.00']], '6.00'],
    ['a shared balance in the middle of the year', 'pool', 'ANNUAL', MIDDLE, undefined, [['', EARNED, '14.00'], ['+', BEFORE, '6.00'], ['−', EXPIRED, '3.00'], ['+', 'Adjustment', '1.25'], ['−', TAKEN, '3.50'], ['−', SHARE, '1.00'], ['+', WITHOUT, '0.50']], '14.25'],
    ['a shared balance far ahead', 'pool', 'ANNUAL', AHEAD, undefined, [['+', BEFORE, '26.25'], ['−', PENDING, '0.50'], ['−', PENDING_SHARE, '2.00']], '23.75'],
    ['days earned month by month and rounded', 'earned', 'MONTHLY', END, undefined, [['', EARNED, '13.00'], ['−', 'Rounding', '0.13'], ['+', BEFORE, '7.04'], ['−', EXPIRED, '4.04'], ['−', TAKEN, '1.00']], '14.87'],
    ['a leave year from the joining date', 'anniversary', 'STUDY', END, undefined, [['', EARNED, '6.00'], ['+', BEFORE, '4.00'], ['−', TAKEN, '1.00']], '9.00'],
    ['a shared balance from the joining date, used by a calendar leave type', 'anniversary', 'CLUB', END, undefined, [['', EARNED, '5.00'], ['+', BEFORE, '4.00'], ['−', TAKEN, '1.00'], ['−', SHARE, '2.00']], '6.00'],
    ['a calendar balance, used by a leave type from the joining date', 'anniversary', 'TRIP', END, undefined, [['', EARNED, '6.00'], ['+', BEFORE, '5.00'], ['−', SHARE, '2.00']], '9.00'],
    ['leave given per event', 'anniversary', 'EVENT', END, undefined, [['', EARNED, '3.00'], ['−', TAKEN, '3.00']], '0.00'],
    ['the first part of a year', 'joiner', 'ANNUAL', END, undefined, [['', EARNED, '1.00'], ['−', TAKEN, '0.50']], '0.50'],
    ['leave without a balance', 'noBalance', 'VOL', END, undefined, [['−', TAKEN, '3.00'], ['+', WITHOUT, '3.00']], '0.00'],
    ['unpaid leave', 'noBalance', 'NOPAY', END, undefined, [['−', TAKEN, '2.00'], ['+', WITHOUT, '2.00'], ['−', PENDING, '1.00']], '-1.00'],
    // A day of Annual Leave went off Moved Leave, and two days of Moved Leave off Annual Leave, while the two were linked.
    ['a balance that was shared before', 'relinked', 'ANNUAL', END, undefined, [['', EARNED, '14.00'], ['−', TAKEN, '1.00'], ['−', FORMER, '2.00'], ['+', WITHOUT, '1.00']], '12.00'],
    ['a leave type that used another balance before', 'relinked', 'MOVED', END, undefined, [['', EARNED, '3.00'], ['−', TAKEN, '2.00'], ['−', FORMER, '1.00'], ['+', WITHOUT, '2.00'], ['−', PENDING, '1.00']], '1.00'],
    ['more taken than there was the year before', 'history', 'FULL', END, undefined, [['', EARNED, '14.00'], ['+', BEFORE, '-14.00']], '0.00'],
  ])('are the days that were given and used: %s', async (_, kind, code, today, year, want, available) => {
    const who = w.of(kind, kind === 'history' ? 1 : 0);
    const panel = await drawn((await overview(who, today, year)).rows.find((row) => codeOf(row) === code)!, who);
    expect(panel.lines.filter((line) => Number(line.figure) !== 0).map(({ sign, label, figure }) => [sign, label, figure])).toEqual(want);
    expect(panel.available).toBe(available);
  }, 60_000);

  it('name the leave types, and the days that are behind a line', async () => {
    const who = w.of('pool'), q = parseInquiryQuery({ emp: who.employmentId, asOf: END }, 'balances');
    const details = await leaveInquirySnapshot(w.hr, [b.companyId], q, async (tx, scope) => {
      const view = await leaveEntitlementOverviewTx(tx, w.hr, scope, q, { today: END, rawYear: undefined, locale: 'en' });
      return leaveEntitlementDetailsTx(tx, w.hr, scope, q, view, w.types.ANNUAL);
    });
    if (!details?.open) throw new Error('The details are open.');
    const html = renderToStaticMarkup(await EntitlementDetails({ details, employmentId: who.employmentId, retryHref: '/retry' }));
    const table = (id: string) => tableIn(html, id);
    expect(table('leave-details-shared-use')).toEqual([['Emergency Leave', '1.00'], ['Family Care Leave', '2.00']]);
    expect(table('leave-details-pending-shared')).toEqual([['Emergency Leave', '1.00']]);
    expect(table('leave-details-without-balance')).toEqual([['2026-05-04', '0.50']]);
    // The limit is said with the days it let through, and the history of the year starts with the same balance as the lines.
    expect(/data-testid="leave-details-bf"[\s\S]*?<\/dl>/.exec(html)![0].replaceAll(/<[^>]+>/g, ' ').replaceAll(/\s+/g, ' ')).toContain('Within the limit 5.00');
    const history = entitlementTransactionHistory(details.row.breakdown!, details.records, { borrower: false });
    expect([historyTotal(history, ['carry_forward']), historyTotal(history, ['forfeit'])]).toEqual([6, -3]);
    const monthly = (await overview(w.of('earned'), END)).rows.find((row) => codeOf(row) === 'MONTHLY')!;
    // 14.04 - 7 - 4.04 + 12.87, and the day of September, which the records read would list.
    expect(historyTotal(entitlementTransactionHistory(monthly.breakdown!, null, { borrower: false }), ['carry_forward', 'forfeit', 'credit', 'adjustment', 'system_adjustment', 'other_deduction'])).toBe(15.87);
  }, 60_000);
});

describe('the carried days that expired', () => {
  const BROUGHT = 'Brought Forward', EARNED = 'Earned to Date', EXPIRED = 'Expired Brought Forward';
  it.each<[string, number, [string, string, string][], string, string]>([
    ['whose leave before the expiry was cancelled after it', 1, [['', EARNED, '14.00'], ['+', BROUGHT, '5.00'], ['−', EXPIRED, '5.00']], '0.00', '14.00'],
    ['who took most of the other days afterwards', 2, [['', EARNED, '14.00'], ['+', BROUGHT, '5.00'], ['−', EXPIRED, '5.00'], ['−', 'Leave Taken', '11.00']], '11.00', '3.00'],
  ])('two entries on one date are both counted, listed and written in the file, of somebody %s', async (_, copy, want, taken, balance) => {
    const who = w.of('recalculated', copy), q = parseInquiryQuery({ emp: who.employmentId, asOf: END }, 'balances');
    const details = await leaveInquirySnapshot(w.hr, [b.companyId], q, async (tx, scope) => {
      const view = await leaveEntitlementOverviewTx(tx, w.hr, scope, q, { today: END, rawYear: undefined, locale: 'en' });
      return leaveEntitlementDetailsTx(tx, w.hr, scope, q, view, w.types.KEPT);
    });
    if (!details?.open) throw new Error('The details are open.');
    const { row, records } = details, panel = await drawn(row, who);
    expect(row.forfeitedBf).toBe(5); // beside the name on the overview, and in Leave History
    expect(panel.lines.filter((line) => Number(line.figure) !== 0).map(({ sign, label, figure }) => [sign, label, figure])).toEqual(want);
    expect([panel.available, added(panel)]).toEqual([balance, cents(Number(balance))]);
    expect(tableIn(panel.html, 'leave-details-forfeits').sort()).toEqual([['2026-03-31', '2.00', 'Expired'], ['2026-03-31', '3.00', 'Expired']]);
    expect(panel.html).not.toContain('leave-details-forfeit-counted');
    const history = entitlementTransactionHistory(row.breakdown!, records, { borrower: false });
    expect(history.entries.filter((entry) => entry.kind === 'forfeit').map((entry) => entry.days).sort()).toEqual([-2, -3]);
    expect((await file(END)).get(`${who.code}|KEPT`)).toEqual({ brought: '5.00', taken, share: '0.00', expired: '5.00', balance });
  }, 120_000);

  // An adjustment of HR stands for the days that expire only while the yearly expiry took nothing for the leave year, as in that job.
  it.each<[string, 'recalculated' | 'earned', number, string, string | null]>([
    ['that HR took by hand on that date do not count still', 'recalculated', 3, '14.00', null],
    ['that HR took by hand do not count still when fewer are left now', 'earned', 3, '3.00', null],
    ['that are left after the yearly expiry took a part count still, also beside an adjustment of as many on that date', 'earned', 2, '14.00', '2.00'],
  ])('days %s', async (_, kind, copy, available, counted) => {
    const who = w.of(kind, copy), panel = await drawn((await overview(who, END)).rows.find((row) => codeOf(row) === 'KEPT')!, who);
    expect([panel.available, added(panel)]).toEqual([available, cents(Number(available))]);
    if (counted == null) expect(panel.html).not.toContain('leave-details-forfeit-counted');
    else expect(panel.html).toContain(`Another ${counted} are over the limit or expired, and still count in the balance.`);
  }, 60_000);
});

describe('Leave Taken is the leave of the leave year shown', () => {
  it.each(TIMES)('in the page, its explanation and the file alike: %s', async (_, today, year) => {
    const files = new Map<string, Awaited<ReturnType<typeof file>>>();
    let compared = 0;
    for (const kind of KINDS) {
      const who = w.of(kind);
      for (const row of (await overview(who, today, year)).rows) {
        if (!row.breakdown) continue;
        const panel = await drawn(row, who), what = `${kind} ${codeOf(row)}`;
        if (!files.has(row.asOf)) files.set(row.asOf, await file(row.asOf));
        const cells = files.get(row.asOf)!.get(`${who.code}|${codeOf(row)}`)!;
        expect(cells.taken, what).toBe(panel.lines.find((line) => line.key === 'taken')!.figure);
        if (row.entitlementFromPool !== null) { expect(cells.share, what).toBe(row.share!.toFixed(2)); continue; }
        expect(Number(cells.share || 0), what).toBe(figureOf(panel, 'share'));
        // The explanation is about the whole balance: this leave type's days and those of the ones that share it.
        expect(panel.explained, what).toEqual({ from: row.cycleStart, to: row.asOf, days: ((cents(figureOf(panel, 'taken')) + cents(figureOf(panel, 'share'))) / 100).toFixed(2) });
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(KINDS.length * 10);
  }, 600_000);

  it('with the figures worked out by hand', async () => {
    const at = async (kind: Member['kind'], code: string, today: string, year?: string) => { const row = (await overview(w.of(kind), today, year)).rows.find((r) => codeOf(r) === code)!; return [row.taken, row.share]; };
    expect(await at('pool', 'ANNUAL', END)).toEqual([3.5, 3]);
    expect(await at('pool', 'EMERG', END)).toEqual([0, 1]);
    expect(await at('pool', 'ANNUAL', END, '2025')).toEqual([4, 2]);
    expect(await at('pool', 'ANNUAL', AHEAD)).toEqual([0, 0]);
    expect(await at('earned', 'MONTHLY', END)).toEqual([1, 0]);
    expect(await at('anniversary', 'CLUB', END)).toEqual([1, 2]);
    expect(await at('anniversary', 'CLUBC', END)).toEqual([0, 2]);
    expect(await at('anniversary', 'CLUB', END, '2025')).toEqual([0, 1]);
    expect(await at('anniversary', 'EVENT', END)).toEqual([3, 0]);
    const said = await drawn((await overview(w.of('pool'), END)).rows.find((row) => codeOf(row) === 'ANNUAL')!, w.of('pool'));
    expect(said.text).toContain('Approved leave taken from 2026-01-01 to 2026-12-31: 6.50.\n0.50 of these days did not use this balance.\n');
    expect(said.text).toContain('Emergency Leave: 1.00\nFamily Care Leave: 2.00\nTogether: 3.00.\n');
  }, 120_000);

  it.each([['2026', END, 3], ['2025', '2025-12-31', 4]] as const)('on Leave Management, in the file and on My Leave alike, for leave of two leave years: %s', async (year, asOf, taken) => {
    const who = w.of('earned', 1);
    const row = (await overview(who, END, year)).rows.find((r) => codeOf(r) === 'FULL')!;
    const card = (await myLeaveDashboard(w.hr, who.employmentId, { today: END, year, locale: 'en' })).cards.find((c) => c.leaveTypeId === w.types.FULL)!;
    expect({ page: row.taken, file: Number((await file(asOf)).get(`${who.code}|FULL`)!.taken), mine: card.taken }).toEqual({ page: taken, file: taken, mine: taken });
  }, 120_000);

  it('and in Leave History, beside an application of that year', async () => {
    const who = w.of('pool'), q = parseInquiryQuery({ emp: who.employmentId, asOf: END }, 'balances');
    for (const [on, taken] of [['2026-05-04', 3.5], ['2025-03-10', 4]] as const) {
      const [request] = await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(and(eq(schema.leaveRequest.employmentId, who.employmentId), eq(schema.leaveRequest.startDate, on)));
      const tab = await leaveInquirySnapshot(w.hr, [b.companyId], q, (tx, scope) => readHistoryTabTx(tx, w.hr, scope, q, { sp: { year: on.slice(0, 4), open: request!.id }, today: END, locale: 'en' }));
      const balance = tab.open!.details!.balance;
      expect(balance.kind === 'row' && balance.row.taken, on).toBe(taken);
    }
  }, 60_000);
});

describe('what else reads the figure', () => {
  it('"Fully used" is for a balance that leave has used up, and nobody else', async () => {
    const reason = async (copy: number, code: string) => {
      const row = (await overview(w.of('history', copy), END)).rows.find((r) => codeOf(r) === code)!;
      expect(row.available, `${copy} ${code}`).toBe(0);
      return zeroBalanceReason(row)?.kind ?? null;
    };
    // All of last year's days taken last year; this year's were withdrawn by HR and nothing is taken. It said "Fully used" before.
    expect(await reason(0, 'FULL')).toBeNull();
    // Twice the days taken last year, so this year's are used up already; all of this year's taken; and nothing ever taken.
    expect([await reason(1, 'FULL'), await reason(2, 'FULL'), await reason(3, 'FULL')]).toEqual(['fully_used', 'fully_used', null]);
    // Its own leave was last year; this year the leave type sharing the balance used it up.
    expect(await reason(0, 'LENT')).toBe('fully_used');
  }, 60_000);

  it('a leave type with leave of an earlier leave year only is still on the list', async () => {
    const all = (await overview(w.of('rules'), END)).rows, listed = applicableOverview(all).rows;
    const past = listed.find((row) => codeOf(row) === 'PAST')!;
    expect([past.taken, past.available, past.recorded, zeroBalanceReason(past)?.kind]).toEqual([0, 0, true, 'recorded_only']);
    // And a leave type with nothing at all is not: the others of this employee have no table and no record.
    expect(listed.map(codeOf)).not.toContain('CLUB');
  }, 60_000);

  it('My Leave > Leave Details, and every other reader of the balance, counts as it did', async () => {
    const who = w.of('pool'), three = (row: { taken: number | null; share?: number | null; available: number | null } | undefined) => [row?.taken, row?.share, row?.available];
    const mine = await employeeBalanceRows(w.hr, who.employmentId, END, 'en', {}, { audience: 'self' });
    // 4 and 3.5 days of its own; 2 and 1 of Emergency Leave and 2 of Family Care Leave.
    expect(three(mine.find((row) => row.leaveTypeId === w.types.ANNUAL))).toEqual([7.5, 5, 10.75]);
    expect(three(mine.find((row) => row.leaveTypeId === w.types.EMERG))).toEqual([0, 3, 10.75]);
    expect(mine.find((row) => row.leaveTypeId === w.types.ANNUAL)!.sharedBalance!.contributions!.map((c) => [c.code, c.share])).toEqual([['EMERG', 3], ['FAMILY', 2]]);
    // The options of My Team, the personnel record, the personnel list and its file, the assistant, and settlement.
    for (const options of [{}, { asOf: END }, { includeHidden: true, includeArchived: true, includeIneligible: true, asOf: END }, { includeArchived: false }, { asOf: END, includeHidden: true, includeArchived: true }]) {
      const rows = await leaveBalances(w.hr, who.employmentId, 'en', options), of = (code: string) => rows.find((row) => row.leaveTypeId === w.types[code]);
      expect([of('ANNUAL')!.taken, of('ANNUAL')!.share, of('EMERG')!.taken, of('EMERG')!.share], JSON.stringify(options)).toEqual([7.5, 5, 3, 3]);
    }
  }, 60_000);
});
