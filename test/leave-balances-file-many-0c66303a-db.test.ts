/**
 * Board 0c66303a — the file of leave balances reads every employee together, and no figure changes by that. Against a real database:
 *  - the number of statements is the same for a department of eleven employees as for one of thirty-three;
 *  - every cell of the file is the figure the Leave Entitlement tab reads for that one employee on that date, as HR sees it written: shared
 *    balances, leave earned month by month, days brought forward, over the limit and expired, recalculations, somebody who left, a leave
 *    year from the joining date, leave types without a balance, retired and hidden ones, entitlement tables by grade, by name and with
 *    somebody taken out, a leave benefit date, Replacement Leave that follows Replacement Credit, and leave types whose link was changed;
 *  - on a past date, in the middle of a year, at the end of it and far ahead; as CSV and as Excel; in every language.
 *
 * Mocked: the login, the request's cookies, and next-intl's request catalogue (the shipping messages; a missing key throws).
 * Everything else is the production path. All names are invented (test/helpers/leave-figures-fixture.ts).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const held = vi.hoisted(() => ({ locale: 'en', session: undefined as unknown }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));
vi.mock('../lib/session', async (original) => ({ ...(await original<typeof import('../lib/session')>()), getSession: async () => held.session, getBrowserCommandSession: async () => held.session }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { messagesForLocale } = await import('../i18n/catalogs');
  return {
    getLocale: async () => held.locale,
    getTranslations: async (arg?: string | { namespace?: string }) => createTranslator({
      locale: held.locale, messages: await messagesForLocale(held.locale as never), namespace: (typeof arg === 'string' ? arg : arg?.namespace) as never,
      onError: (e: Error) => { throw e; } }),
  };
});

import { createTranslator } from 'next-intl';
import { GET } from '../app/admin/leave-config/leave-management/export/route';
import { leaveEntitlementOverviewTx } from '../app/admin/leave-config/leave-management/overview-data';
import { employeeBalanceRows, type EmployeeBalanceRow } from '../app/leave/balance-rows/rows';
import { leaveInquirySnapshot } from '../core/leave-inquiry';
import { withTenant } from '../db/client';
import { messagesForLocale } from '../i18n/catalogs';
import { locales } from '../i18n/config';
import { parseCsv } from '../lib/csv';
import { ENTITLEMENT_STATUS_LABEL_KEY } from '../lib/entitlement-status';
import { applicableOverview } from '../lib/leave-entitlement-overview';
import { parseInquiryQuery } from '../lib/leave-inquiry-query';
import { closeAll, migrateTestDb, resetDb, seedBase, type Base } from './harness';
import { buildLeaveFigures, EVERYBODY, ONLY, type Figures, type Member } from './helpers/leave-figures-fixture';
import { observeStatements } from './helpers/statement-observer';

const COMPANY = 'Acme Sdn Bhd';
const PAST = '2025-12-31', MIDDLE = '2026-06-30', END = '2026-12-31', AHEAD = '2031-03-15';
let b: Base, w: Figures;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  w = await buildLeaveFigures(b);
  held.session = w.hr;
}, 300_000);
afterAll(closeAll);

async function ask(query: string) {
  const res = await GET(new Request(`http://leave.test/file?${query}`));
  expect(res.status, query).toBe(200);
  return res.text();
}
/** The rows of the CSV file, without the headings. */
async function file(query: string) {
  const [head, ...rows] = parseCsv(await ask(query));
  for (const row of rows) expect(row).toHaveLength(head!.length);
  return rows;
}
/** The cells of an Excel file (a table of HTML), row by row, without the headings. */
const cellsOf = (workbook: string) => [...workbook.matchAll(/<tr>((?:<td[^>]*>[^<]*<\/td>)+)<\/tr>/g)].map(([, row]) => [...row!.matchAll(/<td[^>]*>([^<]*)<\/td>/g)]
  .map(([, cell]) => cell!.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')));

const days = (v: number | null) => (v == null ? '' : v.toFixed(2));
/** What the file has to print of one leave type of one employee, from the row the Leave Entitlement tab reads for that employee alone. */
async function cells(who: Member, r: EmployeeBalanceRow, asOf: string, locale: string) {
  const t = createTranslator({ locale, messages: (await messagesForLocale(locale as never)) as never, namespace: 'me.leaveBalanceTable' as never, onError: (e: Error) => { throw e; } }) as unknown as (key: string, values?: Record<string, string>) => string;
  const pool = r.sharedBalance, borrows = pool !== null && pool.sourceLeaveTypeId !== r.leaveTypeId;
  const from = (which: 'share' | 'pendingShare') => (pool === null ? '' : borrows ? pool.sourceLeaveTypeName : (pool.contributions ?? []).filter((c) => c[which] !== 0).map((c) => `${c.code} ${days(c[which])}`).join('; '));
  return [who.code, who.name, COMPANY, who.department, r.code, r.leaveType, r.cycleStart?.slice(0, 4) ?? '', days(r.fullEntitlement), days(r.ytdEntitled), days(r.broughtForward), days(r.taken), days(r.pending), days(r.adjustment),
    days(r.share), from('share'), days(r.pendingShare), from('pendingShare'), days(r.overutilized), days(r.forfeitedBf), days(r.balance), days(r.available),
    r.entitlementFromPool !== null ? t('statusPooledEntitlement', { pool: r.entitlementFromPool }) : t(ENTITLEMENT_STATUS_LABEL_KEY[r.entitlementStatus]), asOf];
}
/** Every row the file must have for these employees, in the order of the file: by employee ID and leave code, or as it was asked. */
async function expected(people: readonly Member[], asOf: string, { locale = 'en', only, sort = 'code', down = false }: { locale?: string; only?: readonly string[]; sort?: 'code' | 'name' | 'type'; down?: boolean } = {}) {
  const lines: { who: Member; code: string; cells: string[] }[] = [];
  for (const who of people) {
    const rows = await withTenant(w.hr, (tx) => employeeBalanceRows(w.hr, who.employmentId, asOf, locale, {}, { tx }), { readOnlySnapshot: true });
    for (const code of [...EVERYBODY, ...(ONLY[who.kind] ?? [])].filter((c) => !only || only.includes(c))) lines.push({ who, code, cells: await cells(who, rows.find((r) => r.code === code)!, asOf, locale) });
  }
  const { compare } = new Intl.Collator(locale, { sensitivity: 'base' }), sign = down ? -1 : 1;
  const by = { code: (x: Member, y: Member) => compare(x.code, y.code), name: (x: Member, y: Member) => compare(x.name, y.name) };
  return lines.sort((x, y) => sign * (sort === 'type' ? compare(x.code, y.code) : by[sort](x.who, y.who)) || by.code(x.who, y.who) || compare(x.code, y.code)).map((line) => line.cells);
}
/** As a CSV file writes it: a cell that a spreadsheet would run as a formula starts with an apostrophe. */
const inCsv = (rows: string[][]) => rows.map((row) => row.map((cell) => (/^[-=+@]/.test(cell) ? `'${cell}` : cell)));
const copies = (...which: number[]) => w.people.filter((p) => which.includes(p.copy));
const ofPeople = (rows: string[][], people: readonly Member[]) => rows.filter((row) => people.some((p) => p.code === row[0]));
const types = (...codes: string[]) => codes.map((code) => `&type=${w.types[code]}`).join('');

describe('the file of leave balances reads every employee together', () => {
  it('with the same number of statements for eleven employees as for thirty-three', async () => {
    const sent: Record<string, number[]> = {};
    for (const asOf of [END, END, MIDDLE]) for (const [name, query] of [['all leave types', ''], ['one leave type', types('ANNUAL')]] as const) {
      const few = await observeStatements(() => file(`asOf=${asOf}&department=${b.deptA}${query}`)), many = await observeStatements(() => file(`asOf=${asOf}&department=${b.deptB}${query}`));
      expect(many.result.length, `${name}: three times the rows`).toBe(3 * few.result.length);
      expect(few.result.length).toBeGreaterThan(10);
      sent[`${asOf}, ${name}`] = [few.statements.length, many.statements.length];
    }
    console.info('LEAVE_BALANCES_FILE_STATEMENTS ' + JSON.stringify(sent));
    for (const [what, [few, many]] of Object.entries(sent)) expect(many, `${what}: statements for three times the employees`).toBe(few);
  }, 300_000);
});

describe('every cell is the figure the Leave Entitlement tab reads for that one employee', () => {
  it('at the end of a year, for everybody, as CSV and as Excel', async () => {
    const want = await expected(w.people, END);
    expect(want).toHaveLength(44 * EVERYBODY.length + 4 * 3);
    // HR took three of these four out of Chosen Leave from June on, and its days stay recorded. A table no longer applies to the four who left either.
    expect(want.filter((row) => row[4] === 'TAKEN' && row[21] === 'No entitlement table applies').map((row) => row[0]))
      .toEqual([...[0, 1, 2, 3].map((copy) => w.of('leaver', copy).code), ...[0, 1, 3].map((copy) => w.of('rules', copy).code)]);
    expect(await file(`asOf=${END}`)).toEqual(inCsv(want));
    expect(cellsOf(await ask(`asOf=${END}&format=xlsx`))).toEqual(want);
    // Worked out by hand from the rows of the fixture: 12 - 4 - 2 brought 6 forward, of which 1 was over the limit and 2 expired; 14 and 1.25
    // were added, 3 + 1 + 2 taken, and half a day and one day wait for a decision.
    const annual = want.find((row) => row[0] === w.of('pool').code && row[4] === 'ANNUAL')!;
    expect([annual[19], annual[20]]).toEqual(['12.25', '10.75']);
  }, 300_000);

  it('and has the leave types the tab reads, no more and no fewer, with the figures of the tab', async () => {
    const some = copies(0, 2), rows = await file(`asOf=${END}`), folded = new Set<string>();
    for (const who of some) {
      const q = parseInquiryQuery({ emp: who.employmentId, asOf: END }, 'balances');
      const tab = await leaveInquirySnapshot(w.hr, [b.companyId], q, (tx, scope) => leaveEntitlementOverviewTx(tx, w.hr, scope, q, { today: END, rawYear: undefined, locale: 'en' }));
      const mine = rows.filter((row) => row[0] === who.code);
      const want = await Promise.all(tab.rows.map((r) => cells(who, r, END, 'en')));
      // The tab names a leave type this employee is not eligible for, with its balance, in a line under the table.
      const named = mine.filter((row) => !want.some((line) => line[4] === row[4]));
      expect(named.map((row) => [row[5], Number(row[19])]), who.code).toEqual(tab.ineligibleTypes.map((type) => [type.name, type.balance]));
      expect(mine.filter((row) => !named.includes(row)), who.code).toEqual(inCsv(want));
      // The page then leaves out the ones without a table and without a record. The file has them, as it always had.
      const shown = applicableOverview(tab.rows).rows.map((r) => r.code);
      for (const line of want) if (!shown.includes(line[4]!)) folded.add(line[4]!);
    }
    expect([...folded].sort()).toEqual(expect.arrayContaining(['AGED', 'REPLACEMENT']));
  }, 300_000);

  it.each([['the last day of the year before', PAST], ['the middle of a year', MIDDLE], ['a day far ahead', AHEAD]])('on %s', async (_, asOf) => {
    const some = copies(0, 2);
    expect(ofPeople(await file(`asOf=${asOf}`), some)).toEqual(inCsv(await expected(some, asOf)));
  }, 300_000);

  it('for one leave type, also when its balance or its leave is on the record of another one', async () => {
    const some = copies(0, 3);
    for (const only of [['ANNUAL'], ['EMERG'], ['MOVED'], ['STUDY', 'RL'], ['VOL', 'NOPAY', 'OLD', 'MAT']]) {
      expect(ofPeople(await file(`asOf=${END}${types(...only)}`), some), only.join()).toEqual(inCsv(await expected(some, END, { only })));
    }
  }, 300_000);

  it('in the order that was asked', async () => {
    const some = copies(1, 2, 3), query = `asOf=${END}&department=${b.deptB}${types('SICK', 'ANNUAL', 'STUDY')}`, only = ['SICK', 'ANNUAL', 'STUDY'];
    for (const sort of ['name', 'type'] as const) for (const down of [false, true]) {
      expect(await file(`${query}&sort=${sort}&dir=${down ? 'desc' : 'asc'}`), `${sort} ${down}`).toEqual(inCsv(await expected(some, END, { only, sort, down })));
    }
  }, 300_000);

  it('in every language, as CSV and as Excel', async () => {
    try {
      for (const locale of locales) {
        held.locale = locale;
        const want = await expected(copies(0), END, { locale });
        expect(await file(`asOf=${END}&department=${b.deptA}`), locale).toEqual(inCsv(want));
        expect(cellsOf(await ask(`asOf=${END}&department=${b.deptA}&format=xlsx`)), locale).toEqual(want);
      }
    } finally {
      held.locale = 'en';
    }
  }, 300_000);
});
