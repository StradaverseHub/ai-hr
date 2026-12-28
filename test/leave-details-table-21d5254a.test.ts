/**
 * 21d5254a — Leave > Leave Details on a real database, drawn whole: seven columns with one View Details each, and one panel.
 *
 *  1. The seven headings in order, the name before the code, one action a row, and Explain gone.
 *  2. BY LIST: each of the sixteen columns of the Excel file is in the table or in the panel of the same row, with the same digits.
 *  3. Leave that uses another balance shows its own days under Taken and Pending; the file keeps them under Share.
 *  4. The table, the figures on top, the sum and the working give one Available.
 *  5. A figure hidden from employees is in neither the page nor what is sent to the browser, and its records are not read.
 *  6. The leave year and the date move the table and the panel together; only the open type's working is sent.
 *
 * Mocked: the request's session, next-intl's request catalogue (the shipping English messages, a missing key throws), the
 * router, and the two popups that only open in a browser, which are drawn open. Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { eq } from 'drizzle-orm';
import { NextIntlClientProvider } from 'next-intl';
import * as XLSX from 'xlsx';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
// jsdom ships no type declarations in this repo; the one constructor used is typed against the DOM lib's own Window.
// @ts-expect-error -- jsdom has no bundled types and @types/jsdom is not installed
import * as jsdomModule from 'jsdom';
const { JSDOM } = jsdomModule as unknown as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };

const held = vi.hoisted(() => ({ session: null as unknown, hidden: null as Record<string, boolean> | null }));
vi.mock('@/lib/session', () => ({ getSession: vi.fn(async () => held.session) }));
vi.mock('@/lib/scope', () => ({ scopedSession: vi.fn(async () => ({ s: held.session, scopeIds: [], allowedCount: 1 })) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('next/link', async () => {
  const react = await import('react');
  return {
    default: ({ href, children, scroll: _s, prefetch: _p, replace: _r, ...rest }: { href: string; children?: ReactNode; scroll?: boolean; prefetch?: boolean; replace?: boolean }) => react.createElement('a', { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return {
    getTranslations: async (ns?: string) => createTranslator({ locale: 'en', messages, namespace: ns as never, onError: (e: Error) => { throw e; } }),
    getLocale: async () => 'en',
  };
});
vi.mock('@/components/ui/drawer', async () => {
  const react = await import('react');
  return { Drawer: ({ open, title, description, children }: { open: boolean; title: string; description?: string; children?: ReactNode }) => (open ? react.createElement('aside', { 'data-panel': '' }, react.createElement('h2', null, title), react.createElement('p', { 'data-context': '' }, description), children) : null) };
});
vi.mock('@/components/leave/inquiry-note', async () => {
  const react = await import('react');
  return { InquiryNote: ({ children }: { children?: ReactNode }) => react.createElement('span', { 'data-note': '' }, children) };
});
// No stored setting hides a figure today (bcf3c0ce), and the rule that would is still in force: here it is given a switch.
vi.mock('../app/leave/employee-balances/rows', async (importOriginal) => {
  const real = await importOriginal<typeof import('../app/leave/employee-balances/rows')>();
  return {
    ...real,
    employeeBalanceRows: async (...args: Parameters<typeof real.employeeBalanceRows>) => {
      const rows = await real.employeeBalanceRows(...args);
      return held.hidden ? rows.map((r) => real.selfView(r as never, held.hidden)) : rows;
    },
  };
});

import messages from '../messages/en.json';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import * as ownLeave from '../core/own-leave-details';
import { createEligibilityRule, createEntitlementTemplate } from '../core/entitlement-template';
import { ESS_VIEW_COMPONENT_KEYS } from '../core/ess-view';
import { hireEmployee } from '../core/org';
import { formatDays, formatSignedDays } from '../lib/day-format';
import { todayInKualaLumpur } from '../lib/hr-date';
import { spacedDate } from '../lib/leave-details';
import { employeeBalanceRows, selfView, type SelfBalanceRow } from '../app/leave/employee-balances/rows';
import { LEAVE_DETAILS_COLUMNS, LEAVE_DETAILS_FIGURES, LEAVE_DETAILS_SCREEN_COLUMNS, leaveDetailsScreenFigures, loadLeaveDetailsScreen, type LeaveDetailsColumnId } from '../app/leave/details/data';
import { GET as download } from '../app/leave/details/export/route';
import LeaveDetailsPage from '../app/leave/details/page';
import { addDays } from './helpers/leave-booking-frame';
import { resolveServerTree } from './helpers/server-tree';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

const TODAY = todayInKualaLumpur();
const Y = Number(TODAY.slice(0, 4));
/** A date every record below is on or before. In the first weeks of January it is ahead of today. */
const AS_OF = TODAY > `${Y}-01-31` ? TODAY : `${Y}-01-31`;
let b: Base;

const leaveType = async (code: string, over: Partial<typeof schema.leaveType.$inferInsert> = {}) =>
  (await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code, name: `Fictional ${code}`, paid: true, counting: 'calendar_days', allowNegativeBalance: true, ...over }).returning({ id: schema.leaveType.id }))[0].id;

/** One person with every kind of balance this page can show. */
async function world() {
  const admin = adminCtx(b);
  // 4.50 of the 4.75 days left over may be carried: the columns of the file say so, the lines of the working what is held.
  const AL = await leaveType('FXAL', { role: 'annual', carryForwardEnabled: true, carryForwardMax: '4.5' }), EL = await leaveType('FXEL', { balanceSourceTypeId: AL }), CL = await leaveType('FXCL', { balanceSourceTypeId: AL });
  const SL = await leaveType('FXSL'), OD = await leaveType('FXOD'), NG = await leaveType('FXNG');
  const ML = await leaveType('FXML', { yearCycleOverride: 'event', eventDaysPerEvent: '3.00', eventMaxEvents: 1 });
  const RL = await leaveType('REPLACEMENT', { name: 'Replacement Leave', counting: 'working_days' });
  for (const [leaveTypeId, name, days] of [[AL, 'Fictional Office Staff', 16], [NG, 'Fictional Later Table', 5]] as const) {
    const table = await createEntitlementTemplate(admin, { leaveTypeId, name, serviceBands: [{ fromYears: 0, toYears: null, days }], validFrom: '2019-01-01' });
    await createEligibilityRule(admin, { name: `${name} rule`, templateLineageId: table.lineageId, criteria: {} as never, validFrom: '2019-01-01' });
  }
  const e = await hireEmployee(admin, { person: { fullName: 'Aina Sofea', primaryEmail: `${randomUUID()}@details.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2020-01-01' });
  const ctx: SessionContext = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, e.personId, 'employee'), personId: e.personId, roles: ['employee'], entitlements: (await entitledCtx(b)).entitlements };
  const entry = async (leaveTypeId: string, days: number, effectiveOn: string, over: Partial<typeof schema.leaveLedger.$inferInsert> = {}) =>
    (await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: e.employmentId, leaveTypeId, entryType: 'accrual', days: days.toFixed(2), effectiveOn, ...over }).returning({ id: schema.leaveLedger.id }))[0].id;
  const application = async (leaveTypeId: string, startDate: string, days: number, status: 'approved' | 'pending' = 'approved', from = leaveTypeId) => {
    const [r] = await owner.db.insert(schema.leaveRequest).values({ tenantId: b.tenantId, employmentId: e.employmentId, leaveTypeId, startDate, endDate: addDays(startDate, Math.ceil(days) - 1), days: days.toFixed(2), status, createdAt: new Date(`${addDays(startDate, -20)}T04:00:00Z`) }).returning({ id: schema.leaveRequest.id });
    if (status === 'approved') await entry(from, -days, startDate, { entryType: 'debit', sourceRequestId: r.id });
  };
  await entry(AL, 7, `${Y - 1}-01-01`);
  await application(AL, `${Y - 1}-05-04`, 2.25);
  await entry(AL, 15.5, `${Y}-01-01`);
  await entry(AL, 1.35, `${Y}-01-05`, { entryType: 'adjustment', reason: 'Fictional company event day' });
  await application(AL, `${Y}-01-07`, 3);
  await application(AL, `${Y}-01-15`, 2, 'pending');
  await application(EL, `${Y}-01-12`, 1, 'approved', AL);
  await application(EL, `${Y}-01-16`, 0.5, 'pending');
  await application(CL, `${Y}-01-13`, 0.75, 'approved', AL);
  await entry(SL, 14, `${Y}-01-01`);
  await application(SL, `${Y}-01-20`, 0.5);
  await entry(OD, 1, `${Y}-01-01`);
  await application(OD, `${Y}-01-21`, 2.5);
  await application(ML, `${Y}-01-22`, 3, 'pending');
  const credit = await entry(RL, 1.25, `${Y}-01-08`, { entryType: 'in_lieu_accrual' });
  await owner.db.insert(schema.toilAccrual).values({ tenantId: b.tenantId, employmentId: e.employmentId, workedDate: `${Y}-01-08`, otMinutes: 480, daysCredited: '1.25', accrualBasis: 'hours_worked', dayType: 'rest_day', source: 'hr_manual_grant', approvedOn: new Date(`${Y}-01-09T04:00:00Z`), expiresOn: `${Y + 2}-01-08`, status: 'active', ledgerEntryId: credit });
  return { AL, EL, CL, SL, OD, NG, ML, RL, who: { ctx, employmentId: e.employmentId } };
}
type World = Awaited<ReturnType<typeof world>>;

/** The page as the browser draws it, and as the server sends it. */
async function show(w: World, input: Record<string, string> = {}) {
  held.session = w.who.ctx;
  const page = () => LeaveDetailsPage({ searchParams: Promise.resolve({ asOf: AS_OF, ...input }) });
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: 'en', messages, timeZone: 'Asia/Kuala_Lumpur', onError: (e: Error) => { throw e; } } as never, await resolveServerTree(await page())));
  const sent = JSON.stringify(await serverTreeSnapshot(await page()));
  const doc = new JSDOM(html).window.document;
  const text = (at: ParentNode | null, selector?: string) => ((selector ? at?.querySelector(selector) : (at as Element | null))?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const row = (id: string) => doc.querySelector(`[data-testid="leave-details-row"][data-leave-type="${id}"]`)!;
  const panel = doc.querySelector('[data-panel]');
  /** A line of the working: what it prints, and the sentences under it. */
  const line = (key: string) => {
    const words = panel?.querySelector(`[data-testid="leave-explain-${key}"]`);
    if (!words) return null;
    return { value: text(words.parentElement!.firstElementChild!.lastElementChild), whole: text(words.parentElement) };
  };
  return {
    html, sent, doc, panel, text, row, line,
    cell: (id: string, key: string) => text(row(id), `[data-cell="${key}"]`),
    figure: (id: string, key: string) => text(row(id), `[data-cell="${key}"] [data-days]`),
    other: (key: string) => { const at = panel?.querySelector(`[data-other="${key}"]`); return at ? { label: text(at, 'dt'), value: text(at, 'dd') } : null; },
    fact: (key: string) => text(panel, `[data-fact="${key}"]`),
  };
}
type Shown = Awaited<ReturnType<typeof show>>;

/** The Excel file of the same address, as a reader's spreadsheet opens it. */
async function file(w: World, input: Record<string, string> = {}) {
  held.session = w.who.ctx;
  const res = await download(new Request(`http://t.local/leave/details/export?${new URLSearchParams({ asOf: AS_OF, ...input })}`));
  const book = XLSX.read(new Uint8Array(await res.arrayBuffer()), { type: 'array' });
  const [headings, ...rows] = XLSX.utils.sheet_to_json<(string | number | null)[]>(book.Sheets[book.SheetNames[0]!]!, { header: 1, defval: null });
  return { headings, rows };
}

beforeAll(async () => { await migrateTestDb(); });
afterAll(async () => { await closeAll(); });
beforeEach(async () => {
  held.hidden = null;
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
});

describe('1 · the table', () => {
  it('has seven columns in the plan’s order, the leave name before its code, and one View Details in every row', async () => {
    const w = await world(), page = await show(w);
    const headings = [...page.doc.querySelectorAll('[data-testid="leave-details-table"] thead th')].map((h) => h.textContent);
    expect(headings).toEqual(['Leave Type', 'Leave Cycle', 'Entitlement', 'Taken', 'Pending', 'Available Balance', 'Action']);
    expect(LEAVE_DETAILS_SCREEN_COLUMNS).toHaveLength(7);
    const rows = [...page.doc.querySelectorAll('[data-testid="leave-details-row"]')];
    expect(rows).toHaveLength(8);
    for (const r of rows) {
      expect(r.children, 'one cell under each heading').toHaveLength(7);
      const buttons = [...r.lastElementChild!.querySelectorAll('a, button')];
      expect(buttons.map((x) => x.textContent)).toEqual(['View Details']);
      expect(new URL(buttons[0].getAttribute('href')!, 'http://t.local').searchParams.get('type')).toBe(r.getAttribute('data-leave-type'));
    }
    expect(page.text(page.row(w.AL).firstElementChild)).toMatch(/^Fictional FXAL ?FXAL ?Available: 14\.35$/);
    expect(page.text(page.row(w.EL).firstElementChild), 'whose balance it uses is said under the name').toMatch(/^Fictional FXEL ?FXEL ?Uses Fictional FXAL balance ?Available: 14\.35$/);
    expect(page.text(page.doc.body)).not.toMatch(/\bExplain\b/);
    expect(page.cell(w.NG, 'fullEntitlement'), 'a table whose days were not added yet still says so').toContain(messages.me.leaveBalanceTable.statusNotGenerated);
    expect([page.figure(w.ML, 'fullEntitlement'), page.cell(w.ML, 'available')], 'per event: no yearly figures').toEqual(['—', '—']);
    expect(page.panel, 'no panel until one is asked for').toBeNull();
  });
});

describe('2 · nothing is lost', () => {
  it('each of the sixteen columns of the file is in the table or in View Details, with the same digits, for every kind of leave', async () => {
    const w = await world(), { headings, rows } = await file(w);
    expect(headings).toEqual(LEAVE_DETAILS_COLUMNS.map((c) => `${c.ns}.${c.key}`.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], messages)));
    expect(headings).toHaveLength(16);
    const ids = (await loadLeaveDetailsScreen(w.who.ctx, { asOf: AS_OF }, 'en')).rows.map((r) => r.leaveTypeId);
    expect(rows).toHaveLength(ids.length);
    const met = { working: 0, listed: 0, within: 0, exceptions: 0 };
    for (const [i, id] of ids.entries()) {
      const page = await show(w, { type: id });
      expect(page.panel, 'every row opens').not.toBeNull();
      /** A figure that is listed under Other figures, or else is a line of the working. */
      const worked = (other: string, key: string) => {
        const listed = page.other(other);
        if (listed) { met.listed++; if (listed.label.includes('within the limit')) met.within++; return listed.value; }
        met.working++;
        return page.line(key)!.value;
      };
      // Every column, by list: a seventeenth would not compile without a place here.
      const place: Record<LeaveDetailsColumnId, () => string> = {
        leaveCode: () => page.text(page.row(id).firstElementChild),
        entitlementYear: () => page.fact('year'),
        fullEntitlement: () => page.figure(id, 'fullEntitlement'),
        ytdEntitled: () => { const listed = page.other('ytdEntitled'); if (listed) return listed.value; const at = page.line('ytdEntitled')!; return /Rounded to:? ?(-?[\d.]+)/.exec(at.whole)?.[1] ?? at.value; },
        broughtForward: () => worked('broughtForward', 'broughtForward'),
        taken: () => page.cell(id, 'taken'),
        pending: () => page.cell(id, 'pending'),
        adjustment: () => worked('adjustment', 'adjustment'),
        share: () => page.other('share')!.value,
        pendingShare: () => page.other('pendingShare')!.value,
        overutilized: () => page.other('overutilized')!.value,
        forfeitedBf: () => worked('forfeitedBf', 'forfeited'),
        balance: () => page.other('balance')!.value,
        available: () => page.cell(id, 'available'),
        date: () => page.text(page.doc, '[data-testid="leave-details-as-at"]'),
        explanation: () => `${page.fact('table')} ${page.cell(id, 'fullEntitlement')}`,
      };
      const uses = [w.EL, w.CL].includes(id);
      for (const [j, { id: column }] of LEAVE_DETAILS_COLUMNS.entries()) {
        const inFile = rows[i][j], onScreen = place[column](), said = `${rows[i][0]}, ${column}`;
        if (column === 'leaveCode') { const [, code, name] = /^(\S+) \((.*)\)$/.exec(String(inFile))!; expect(onScreen, said).toContain(name); expect(onScreen, said).toContain(code); }
        else if (column === 'entitlementYear') expect(onScreen, said).toBe(String(inFile));
        else if (column === 'date') expect(onScreen, said).toBe(`Balances as at ${spacedDate(String(inFile))}`);
        else if (column === 'explanation') {
          // The file writes the name of the table, and a word on the status: on screen that word is there when it needs saying.
          const status = messages.me.leaveBalanceTable, unsaid: string[] = [status.statusGenerated, status.statusFromCredits, ...(id === w.ML ? [status.statusNoEntitlementTable] : [])];
          for (const part of String(inFile ?? '').split(' · ').filter((p) => p && !unsaid.includes(p))) expect(onScreen, said).toContain(part.replace(/^Entitlement table: /, ''));
        } else if (uses && column === 'ytdEntitled') {
          // By design: the file says 0.00, and the panel says it in words beside the figure of the balance it uses.
          expect(Number(inFile)).toBe(0);
          expect(page.text(page.panel, '[data-testid="panel-pooled-entitlement"]'), said).toContain('Fictional FXAL');
          met.exceptions++;
        } else if (uses && (column === 'taken' || column === 'pending')) {
          // Decision D3, proved below.
          expect(Number(inFile), said).toBe(0);
          met.exceptions++;
        } else if (id === w.ML && onScreen === '—') {
          // Leave given per event has no yearly figures: 0.00, or what a waiting application makes of it, is not one.
          expect([null, 0, 3, -3], said).toContain(inFile);
          met.exceptions++;
        } else expect(onScreen.replace('−', '-').replace('+', ''), said).toBe(formatDays(inFile));
      }
    }
    // Not empty: some are lines of the working, some are listed, and one line that differs from its column is listed as well.
    expect(met.working).toBeGreaterThan(8);
    expect(met.listed).toBeGreaterThan(2);
    expect(met.within, 'brought forward before and after the limit on carrying forward').toBeGreaterThan(0);
    expect(met.exceptions).toBeGreaterThan(6);
  });

  it('the panel says the leave cycle, the table the days come from and who shares the balance, then the rest in the plan’s order', async () => {
    const w = await world(), page = await show(w, { type: w.AL });
    // The balance names its leave types in the order of their ids, which differs from run to run.
    const sharedWith = (at: Shown) => { const [, types, pool] = /^Shares one balance with (.+) \(pool: (.+)\)$/.exec(at.fact('shared'))!; return { types: types.split(', ').sort(), pool }; };
    expect([page.fact('cycle'), page.fact('year'), page.fact('table')]).toEqual([`01 Jan ${Y} – 31 Dec ${Y}`, String(Y), 'Fictional Office Staff']);
    expect(sharedWith(page)).toEqual({ types: ['Fictional FXCL', 'Fictional FXEL'], pool: 'Fictional FXAL' });
    expect(page.other('share'), 'which leave types, and how many days of each').toEqual({ label: 'Share (Fictional FXCL 0.75, Fictional FXEL 1.00)', value: '1.75' });
    expect(page.other('pendingShare')).toEqual({ label: 'Pending Share (Fictional FXEL)', value: '0.50' });
    expect(page.other('balance')!.label).toBe('Balance before pending leave');
    const order = ['leave-details-facts', 'leave-details-in-short', 'leave-details-sum', 'leave-details-working', 'leave-details-others', 'leave-details-taken', 'leave-details-pending', 'leave-details-adjustments'];
    const at = order.map((id) => page.html.indexOf(`data-testid="${id}"`));
    expect(at.every((n) => n > 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    // Nine lines, each with a sentence, in the page's own voice and dates. It is the only place the date can be chosen.
    const lines = ['eligible', 'ytdEntitled', 'broughtForward', 'adjustment', 'total', 'taken', 'pendingApproval', 'forfeited', 'available'].map((k) => page.line(k)!);
    expect(lines.every((l) => l.whole.length > l.value.length + 8)).toBe(true);
    const working = page.text(page.panel, '[data-testid="leave-details-working"]');
    expect(working).toContain('How this balance is worked out');
    expect(working).toContain(`05 Jan ${Y}: +1.35 — Fictional company event day`);
    expect(working).toMatch(/matches you\./);
    expect(working).not.toMatch(/this employee|\d{4}-\d{2}-\d{2}/);
    expect(page.panel!.querySelectorAll('input, form')).toHaveLength(0);
    // A borrower has no table of its own, and its days are said to be the other balance's.
    const uses = await show(w, { type: w.EL });
    expect(uses.fact('table')).toBe('');
    expect(sharedWith(uses)).toEqual({ types: ['Fictional FXAL', 'Fictional FXCL'], pool: 'Fictional FXAL' });
    // Per event: the note, and no working that would say 0.00 where the table has a dash.
    const event = await show(w, { type: w.ML });
    expect(event.fact('cycle')).toBe('Per event · Up to 3.00 days each');
    expect(event.text(event.panel, '[data-testid="leave-details-event-note"]')).toContain('up to 3.00 day(s) for each event');
    expect(event.panel!.querySelector('[data-testid="leave-details-working"]')).toBeNull();
    expect(event.text(event.panel, '[data-testid="leave-details-pending"]')).toContain('Pending leave · 3.00 days');
    // Days that were not added yet: the notice comes before the figures.
    const later = await show(w, { type: w.NG });
    expect(later.html.indexOf(messages.leave.breakdown.statusNotGeneratedTitle)).toBeGreaterThan(later.html.indexOf('data-testid="leave-details-facts"'));
    expect(later.html.indexOf(messages.leave.breakdown.statusNotGeneratedTitle)).toBeLessThan(later.html.indexOf('data-testid="leave-details-in-short"'));
  });
});

describe('3 · leave that uses another balance', () => {
  it('shows its own days under Taken and Pending on screen; the file keeps 0.00 there and the days under Share', async () => {
    const w = await world(), page = await show(w), { rows } = await file(w);
    const inFile = (code: string, column: LeaveDetailsColumnId) => rows.find((r) => String(r[0]).startsWith(`${code} (`))![LEAVE_DETAILS_COLUMNS.findIndex((c) => c.id === column)];
    expect([page.cell(w.EL, 'taken'), page.cell(w.EL, 'pending')]).toEqual(['1.00', '0.50']);
    expect((['taken', 'pending', 'share', 'pendingShare'] as const).map((c) => inFile('FXEL', c))).toEqual([0, 0, 1, 0.5]);
    expect([page.cell(w.CL, 'taken'), page.cell(w.CL, 'pending')]).toEqual(['0.75', '0.00']);
    // The balance they use shows its own leave alone, as in the file.
    expect([page.cell(w.AL, 'taken'), page.cell(w.AL, 'pending')]).toEqual([formatDays(inFile('FXAL', 'taken')), formatDays(inFile('FXAL', 'pending'))]);
    expect(page.cell(w.AL, 'pending')).toBe('2.00');
  });
});

describe('4 · one Available', () => {
  it('in the table, the figures on top, the sum and the working: own, shared, borrowed, from credits, overdrawn', async () => {
    const w = await world();
    const seen: Record<string, string> = {};
    for (const [name, id, summed] of [['own', w.SL, true], ['shared', w.AL, true], ['borrowed', w.EL, false], ['credits', w.RL, true], ['overdrawn', w.OD, true]] as const) {
      const page = await show(w, { type: id }), table = page.cell(id, 'available');
      seen[name] = table;
      expect(page.text(page.panel, '[data-figure="available"] dd'), `${name}: on top`).toBe(table);
      expect(page.line('available')!.value, `${name}: the last line of the working`).toBe(table);
      expect(page.text(page.panel, '[data-testid="leave-details-sum"] [data-term="available"]'), `${name}: the sum`).toBe(summed ? `= ${table}` : '');
      expect(page.text(page.doc, `[data-leave-type="${id}"] [data-testid="leave-details-available-here"]`)).toBe(`Available: ${table}`);
    }
    // 7 − 2.25 left over, 15.50 earned, 1.35 adjusted, 3 + 1 + 0.75 taken, 2 + 0.50 pending.
    expect(seen).toEqual({ own: '13.50', shared: '14.35', borrowed: '14.35', credits: '1.25', overdrawn: '-1.50' });
  });
});

describe('5 · what employees may not see', () => {
  const FIGURES = [...LEAVE_DETAILS_FIGURES];
  it.each(ESS_VIEW_COMPONENT_KEYS)('%s switched off: not on the page, not sent, no working, no sum, no records', async (key) => {
    const w = await world();
    const [whole] = await employeeBalanceRows(w.who.ctx, w.who.employmentId, AS_OF, 'en', { typeIds: [w.AL] }, { audience: 'self' });
    const seen = selfView(whole as never, { [key]: false });
    held.hidden = { [key]: false };
    const records = vi.spyOn(ownLeave, 'ownLeaveRecordsTx');
    const page = await show(w, { type: w.AL });
    expect(records, 'the records are not even read').not.toHaveBeenCalled();
    records.mockRestore();
    expect(page.panel, 'the row still opens').not.toBeNull();
    expect(page.panel!.querySelector('[data-testid="leave-details-no-working"]')!.textContent).toBe(messages.leaveDetails.panel.noWorking);
    for (const gone of ['leave-details-working', 'leave-details-sum', 'leave-details-taken', 'leave-details-pending', 'leave-details-adjustments', 'leave-details-booked']) expect(page.panel!.querySelector(`[data-testid="${gone}"]`), gone).toBeNull();
    expect(page.text(page.panel)).not.toContain(messages.leaveDetails.panel.none);
    // The figure itself, wherever it might have slipped in: every hidden one is a number no visible figure shares.
    const visible = new Set(FIGURES.map((f) => seen[f]).filter((v) => v != null).map((v) => formatDays(v)));
    const hidden = FIGURES.filter((f) => seen[f] == null && whole[f] != null).map((f) => formatDays(whole[f])).filter((v) => v !== '0.00' && !visible.has(v));
    if (key !== 'total') expect(hidden.length, 'there is something to hide').toBeGreaterThan(0);
    const own = page.text(page.row(w.AL)) + page.text(page.panel);
    for (const v of hidden) expect(own, `${v} is not on the page`).not.toMatch(new RegExp(`(^|[^\\d.])${v.replace('.', '\\.')}(?!\\d)`));
    // Sent: no breakdown of any leave type, which holds them all.
    expect(page.sent).not.toMatch(/"derivation"|"takenThisCycle"|"totalAvailable"|"displayEntitlementDays"/);
    for (const f of FIGURES) if (seen[f] == null && page.other(f)) expect(page.other(f)!.value, `${f} is a dash`).toBe('—');
    if (key === 'eligible') expect(page.sent, 'nor the name of the table behind a hidden Entitlement').not.toContain('Fictional Office Staff');
    if (key === 'ytdEntitled' || key === 'broughtForward') expect(page.text(page.panel, '[data-figure="earned"] dd'), 'a sum with a hidden part is not said').toBe('—');
  });

  it('a type whose balance is one this person cannot have: its own figures, and no working', async () => {
    const w = await world();
    await owner.db.update(schema.leaveType).set({ eligibility: { gender: ['female'] } }).where(eq(schema.leaveType.id, w.AL));
    await owner.db.update(schema.person).set({ gender: 'male' });
    const page = await show(w, { type: w.EL });
    expect(page.row(w.AL), 'the balance itself is not listed').toBeNull();
    expect(page.cell(w.EL, 'taken')).toBe('1.00');
    expect(page.panel!.querySelector('[data-testid="leave-details-no-working"]')).not.toBeNull();
    expect(page.sent).not.toContain('"derivation"');
  });

  it('a hidden figure stays a dash in the four figures of the table, also for leave that uses another balance', () => {
    const base = { leaveTypeId: 'el', fullEntitlement: 0, taken: 0, share: 1, pending: 0, pendingShare: 0.5, available: 9, sharedBalance: { sourceLeaveTypeId: 'al', sourceLeaveTypeName: 'Annual', contributingLeaveTypes: [] } } as unknown as SelfBalanceRow;
    expect(leaveDetailsScreenFigures(base)).toEqual({ fullEntitlement: 0, taken: 1, pending: 0.5, available: 9 });
    expect(leaveDetailsScreenFigures({ ...base, share: null, pendingShare: null, available: null }), 'never 0.00 for a day that is hidden').toEqual({ fullEntitlement: 0, taken: null, pending: null, available: null });
    expect(leaveDetailsScreenFigures({ ...base, leaveTypeId: 'al', taken: 3, pending: 2 })).toMatchObject({ taken: 3, pending: 2 });
  });
});

describe('6 · the date, and what is sent', () => {
  it('an earlier leave year and a chosen date change the table and the panel together', async () => {
    const w = await world();
    const now = await show(w, { type: w.AL }), then = await show(w, { type: w.AL, asOf: `${Y - 1}-12-31` }), early = await show(w, { type: w.AL, asOf: `${Y}-01-10` });
    expect([now, then, early].map((p) => p.cell(w.AL, 'available'))).toEqual(['14.35', '4.75', '18.60']);
    expect([now, then, early].map((p) => p.cell(w.AL, 'taken')), 'every day taken up to the date, earlier years too, as in the file').toEqual(['5.25', '2.25', '5.25']);
    for (const [page, asOf, year] of [[now, AS_OF, Y], [then, `${Y - 1}-12-31`, Y - 1], [early, `${Y}-01-10`, Y]] as const) {
      expect(page.line('available')!.value).toBe(page.cell(w.AL, 'available'));
      expect(page.text(page.panel, '[data-context]')).toBe(`01 Jan ${year} – 31 Dec ${year} · as at ${spacedDate(asOf)}`);
      expect([page.fact('year'), page.fact('cycle')]).toEqual([String(year), `01 Jan ${year} – 31 Dec ${year}`]);
      expect(page.line('taken')!.whole, 'the sentences are about the same dates').toContain(spacedDate(asOf));
    }
    expect(then.line('adjustment')!.value).toBe('0.00');
    expect(formatSignedDays(1.35)).toBe(now.text(now.panel, '[data-figure="adjustment"] dd'));
  });

  it('only the working of the leave type that is open is sent to the browser', async () => {
    const w = await world();
    expect((await show(w)).sent, 'none while nothing is open').not.toMatch(/"derivation"|"takenThisCycle"/);
    const open = (await show(w, { type: w.SL })).sent;
    expect(open.split('"derivation"').length - 1, 'one, not one for every row').toBe(1);
    expect(open).not.toContain('Fictional company event day');
  });
});
