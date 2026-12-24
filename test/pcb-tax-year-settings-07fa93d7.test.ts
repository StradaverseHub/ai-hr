/**
 * 07fa93d7 — THE PCB SETTINGS PAGE, one tax year at a time: what it shows, what its save accepts, and what a forged post
 * gets. The real page, action and database; only the Next.js edge (session, cookies, redirect) is replaced. Translations
 * are the real English ones, so a missing key or placeholder fails here. The clock is pinned: 20 December 2026 or
 * 15 January 2027, never the real date.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { createTranslator } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
const messagesOf = (locale: string) =>
  JSON.parse(readFileSync(join(fileURLToPath(new URL('..', import.meta.url)), `messages/${locale}.json`), 'utf8'));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/payroll/configuration/pcb' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  getTranslations: async (arg?: string | { namespace?: string }) =>
    createTranslator({ locale: 'en', messages: messagesOf('en'), namespace: (typeof arg === 'string' ? arg : arg?.namespace) as never, onError: (e) => { throw e; } }),
}));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', async (importOriginal) => ({ ...await importOriginal<typeof import('next/cache')>(), revalidatePath, revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...await importOriginal<typeof import('next/navigation')>(),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { url }); }),
  notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/session')>(),
  getSession: async () => state.session, getBrowserCommandSession: async () => state.session,
}));

import * as schema from '../db/schema';
import { saveStatutoryAction } from '../app/payroll/configuration/actions';
import PcbConfigPage from '../app/payroll/configuration/pcb/page';
import { PcbTaxYearFigures } from '../app/payroll/configuration/pcb/tax-year-figures';
import { childReliefPrices } from '../localization/my/child-relief';
import { MY_STATUTORY_TAX_YEARS } from '../localization/my/statutory-config';
import { CHILD_RELIEF_CATEGORY_KEYS, DEFAULT_MY_STATUTORY, MY_STATUTORY_2027, type StatutoryRuleset } from '../localization/my/statutory-tables';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';

let b: Base;
const clock = (day: string) => vi.setSystemTime(new Date(`${day}T12:00:00+08:00`));
beforeAll(async () => {
  await migrateTestDb();
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterAll(async () => {
  vi.useRealTimers();
  await closeAll();
});
beforeEach(async () => {
  clock('2027-01-15');
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'payroll', 'active');
  state.session = adminCtx(b);
  revalidatePath.mockClear();
});

const stored = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const rows = () => owner.db.select().from(schema.statutoryRuleset).where(eq(schema.statutoryRuleset.tenantId, b.tenantId));
const insert = (version: string, effectiveFrom: string, data: StatutoryRuleset, archivedAt: Date | null = null) =>
  owner.db.insert(schema.statutoryRuleset).values({ tenantId: b.tenantId, country: 'MY', version, effectiveFrom, data, archivedAt });

type Node = { type?: string; props?: Record<string, unknown>; rendered?: unknown };
async function open(params: { year?: string; edit?: string } = {}) {
  const tree = await serverTreeSnapshot(await PcbConfigPage({ searchParams: Promise.resolve(params) }));
  const nodes: Node[] = [];
  const words: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === 'string') words.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') {
      const node = value as Node;
      if (typeof node.type === 'string') nodes.push(node);
      if (node.props) walk(node.props.children);
      if (node.rendered !== undefined) walk(node.rendered);
    }
  };
  walk(tree);
  return { tree: JSON.stringify(tree), text: words.join(' ').replace(/\s+/g, ' '), of: (type: string) => nodes.filter((n) => n.type === type) };
}

describe('the page shows one tax year', () => {
  it('opens on the current year: 2026 on 20 December 2026, 2027 on 15 January 2027', async () => {
    clock('2026-12-20');
    const december = await open();
    expect(december.text).toContain('Reliefs for 2026');
    expect(december.text).toContain('RM9,000');
    expect(december.text).not.toContain('RM12,000');
    clock('2027-01-15');
    const january = await open();
    expect(january.text).toContain('Reliefs for 2027');
    expect(january.text).toContain('Tax table for 2027');
    expect(january.text).toMatch(/RM9,000 RM12,000 Changed/);
  });

  it('?year= shows the other year whatever the day, and an unknown year shows the current one', async () => {
    clock('2026-12-20');
    expect((await open({ year: '2027' })).text).toContain('Tax table for 2027');
    clock('2027-01-15');
    expect((await open({ year: '2026' })).text).toContain('Tax table for 2026');
    expect((await open({ year: '2030' })).text).toContain('Tax table for 2027');
  });

  it('a company’s own 2026 figures and version stay under 2026', async () => {
    const own = stored(DEFAULT_MY_STATUTORY);
    own.pcb.reliefs.individual = 9_111;
    await insert('own-2026', '2026-03-01', own);
    const own27 = stored(MY_STATUTORY_2027);
    await insert('archived-2027', '2027-01-01', own27, new Date('2027-01-10T00:00:00Z'));

    const y2026 = await open({ year: '2026' });
    expect(y2026.text).toContain('RM9,111');
    expect(y2026.text).toContain('own-2026');
    expect(y2026.text).not.toContain('archived-2027');
    expect(y2026.text).toContain('01-Mar-2026');

    const y2027 = await open({ year: '2027' });
    // The year before is the company's own figure in the comparison, never this year's.
    expect(y2027.text).toMatch(/RM9,111 RM12,000 Changed/);
    expect(y2027.text).toContain('archived-2027');
    expect(y2027.text).not.toContain('own-2026');
  });

  it('says so when the saved figures change during the year', async () => {
    const own = stored(MY_STATUTORY_2027);
    own.pcb.reliefs.individual = 12_500;
    await insert('june-2027', '2027-06-01', own);
    const page = await open({ year: '2027' });
    expect(page.text).toContain('RM12,000');
    expect(page.text).toContain('15-Jan-2027');
    clock('2027-07-01');
    expect((await open({ year: '2027' })).text).toContain('RM12,500');
  });

  it('the Advanced edit belongs to the year shown and keeps the date inside it', async () => {
    const form = (await open({ year: '2027', edit: '1' })).of('StatutoryConfigForm')[0].props as { pcbYear: unknown; ruleset: StatutoryRuleset; sections: string[]; cancelHref: string };
    expect(form.pcbYear).toEqual({ taxYear: '2027', from: '2027-01-01', until: null, defaultDate: '2027-01-15' });
    expect(form.sections).toEqual(['pcb']);
    expect(form.cancelHref).toBe('/payroll/configuration/pcb?year=2027');
    const before = (await open({ year: '2026', edit: '1' })).of('StatutoryConfigForm')[0].props as { pcbYear: unknown };
    expect(before.pcbYear).toEqual({ taxYear: '2026', from: null, until: '2026-12-31', defaultDate: '2026-12-31' });
  });
});

describe('the save', () => {
  const post = async (fields: Record<string, string>) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    try { await saveStatutoryAction(form); } catch (e) {
      if (typeof (e as { url?: unknown }).url === 'string') return new URL((e as { url: string }).url, 'https://app.test');
      throw e;
    }
    throw new Error('the action did not redirect');
  };
  const fields = (effectiveFrom: string, data: StatutoryRuleset, extra: Record<string, string> = {}) => ({
    data: JSON.stringify(data), version: 'typed-by-hand', effectiveFrom, returnTo: '/payroll/configuration/pcb', sections: 'pcb', taxYear: '2027', ...extra,
  });

  it('a 2027 edit is saved and comes back to 2027', async () => {
    const own = stored(MY_STATUTORY_2027);
    own.pcb.reliefs.individual = 12_500;
    const url = await post(fields('2027-01-01', own));
    expect([url.pathname, url.searchParams.get('year'), url.searchParams.get('error')]).toEqual(['/payroll/configuration/pcb', '2027', null]);
    expect((await rows()).map((r) => [r.effectiveFrom, (r.data as StatutoryRuleset).pcb.reliefs.individual])).toEqual([['2027-01-01', 12_500]]);
  });

  it('a date outside the year is refused in plain words, on the same year’s form, and nothing is written', async () => {
    const early = await post(fields('2026-12-31', stored(MY_STATUTORY_2027)));
    expect(early.searchParams.get('year')).toBe('2027');
    expect(early.searchParams.get('edit')).toBe('1');
    expect(early.searchParams.get('error')).toBe(messagesOf('en').payroll.config.pcbYearMismatch);
    const late = await post(fields('2027-01-01', stored(DEFAULT_MY_STATUTORY), { taxYear: '2026' }));
    expect(late.searchParams.get('year')).toBe('2026');
    expect(late.searchParams.get('error')).toBe(messagesOf('en').payroll.config.pcbYearMismatch);
    expect(await rows()).toEqual([]);
  });

  it('a post without the list of sections gets the strict answer', async () => {
    const { sections: _omitted, ...rest } = fields('2027-01-01', stored(DEFAULT_MY_STATUTORY));
    expect((await post(rest)).searchParams.get('error')).toBe(messagesOf('en').payroll.config.pcbYearMismatch);
    expect(await rows()).toEqual([]);
  });

  it('a forged post by somebody who is not an administrator writes nothing', async () => {
    state.session = { tenantId: b.tenantId, userId: b.adminUserId, roles: ['employee'] };
    const outcome = await post(fields('2027-01-01', stored(MY_STATUTORY_2027))).catch((e: unknown) => e);
    if (outcome instanceof URL) expect(outcome.searchParams.get('error')).toBeTruthy();
    else expect(outcome).toBeInstanceOf(Error);
    expect(await rows()).toEqual([]);
  });
});

describe('the figures in every language', () => {
  const [y2026, y2027] = MY_STATUTORY_TAX_YEARS;
  const figures = (y: (typeof MY_STATUTORY_TAX_YEARS)[number]) => ({ year: y, pcb: y.ruleset.pcb, childPrices: childReliefPrices(y.ruleset.pcb.reliefs) });
  const render = (locale: string, year: 2026 | 2027) => {
    const t = createTranslator({ locale, messages: messagesOf(locale), namespace: 'payroll.config', onError: (e) => { throw e; } });
    return renderToStaticMarkup(createElement(PcbTaxYearFigures, {
      current: figures(year === 2027 ? y2027 : y2026), previous: year === 2027 ? figures(y2026) : null, otherYear: year === 2027 ? 2026 : 2027,
      version: { version: year === 2027 ? '2027.2' : '2026.11', source: 'default' }, severalVersions: false, asOf: `${year}-01-15`,
      childKeys: CHILD_RELIEF_CATEGORY_KEYS, t: t as unknown as (key: string, values?: Record<string, string | number>) => string,
    }));
  };
  const count = (html: string, needle: string) => html.split(needle).length - 1;

  it.each(['en', 'ms', 'zh', 'ta', 'th', 'vi'])('%s: both years render with their own figures and the sign-off label', (locale) => {
    const m = messagesOf(locale).payroll.config;
    const html27 = render(locale, 2027), html26 = render(locale, 2026);
    expect(count(html27, 'data-differs="true"'), 'six rows differ, from RM100,000 up').toBe(6);
    expect(count(html26, 'data-differs')).toBe(0);
    expect(count(html27, `>${m.pcbChanged}<`), 'only the individual relief changed').toBe(1);
    expect(html27).toContain(m.pendingSignOff);
    expect(html27).toContain('Spesifikasi-Kaedah-Pengiraan-Berkomputer-PCB-2027.pdf');
    expect(html27).toContain('247,600');
    expect(html26).toContain('528,400');
    expect(html26).not.toContain('247,600');
    // 0.28 * 100 is 28.000000000000004: a whole rate prints whole.
    expect(html27).toContain('>28%<');
    expect(html27 + html26).not.toContain('28.00%');
  });
});
