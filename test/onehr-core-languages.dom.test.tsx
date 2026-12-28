/**
 * Performance Core in the six languages: each page, the correction form and Help, drawn with every catalogue and checked
 * that no word is missing and none is left in English; and the services' refusals, which are written in English and
 * shown through `refusal-words.ts`, each with its message.
 */
import { readFileSync } from 'node:fs';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/form', () => ({ default: ({ children, ...rest }: { children: ReactNode }) => <form {...rest}>{children}</form> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/performance/core/kpi-list', useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('../app/performance/core/kpi-list/actions', () => ({ correctKpiRecordAction: vi.fn(async () => null) }));

import { CoreHelpList } from '../app/performance/core/core-help-panel';
import { CoreRefusal, LeaderScreen, MyKpisScreen, MyTeamScreen } from '../app/performance/core/core-views';
import { KpiListScreen } from '../app/performance/core/kpi-list/kpi-list-screen';
import { REFUSAL_KEYS, refusalWords } from '../app/performance/core/refusal-words';
import { locales, type Locale } from '../i18n/config';
import { messagesForLocale } from '../i18n/catalogs';
import type { CoreScope } from '../packs/performance/onehr/core-permissions';
import { BU_LINE_FIELDS, KPI_METHODS, LINE_FIELDS, PLAN_FIELDS } from '../packs/performance/onehr/core-kpi-record';
import * as svc from '../packs/performance/onehr/core-read-service';
import { fixtureStore } from './onehr-core-slice-d-fixture';

type Messages = Awaited<ReturnType<typeof messagesForLocale>>;
const O: svc.CoreReadOptions = { year: 2027, historyLabel: '2026 Year-End' };
const catalogs = {} as Record<Locale, Messages>;
/** Draw in one language; a missing word throws instead of showing its key. */
const draw = (locale: Locale, ui: ReactNode) => render(
  <NextIntlClientProvider locale={locale} messages={catalogs[locale]} timeZone="Asia/Kuala_Lumpur" onError={(e) => { throw e; }}>{ui}</NextIntlClientProvider>,
);
const leaves = (v: unknown, at = ''): [string, string][] => (typeof v === 'string' ? [[at, v]]
  : Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => leaves(x, at ? `${at}.${k}` : k)));

beforeAll(async () => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn(),
  }));
  for (const locale of locales) catalogs[locale] = await messagesForLocale(locale);
}, 60_000);
afterEach(cleanup);

/** The same in another language on purpose: names, abbreviations and signs. */
const SAME = /^(lines\.(kpi|unit|unitKpi|no)|people\.kpis|correction\.fields\.(kpiName|csfLabel|unit)|correction\.dialogItem|reach\.(unit|business_group)|units\.(group|company))$/;

describe('the catalogues', () => {
  it('no other language still shows an English sentence', () => {
    const english = new Map(leaves(catalogs.en.performanceCore));
    for (const locale of locales.filter((l) => l !== 'en')) {
      const same = leaves(catalogs[locale].performanceCore).filter(([key, text]) => text === english.get(key) && !SAME.test(key));
      expect(same, locale).toEqual([]);
    }
  });
  it('fills the names of the company and the group in every language, and says Group People, never HR', () => {
    for (const locale of locales) for (const [key, text] of leaves(catalogs[locale].performanceCore)) {
      expect(text, `${locale} ${key}`).not.toContain('[[');
      expect(text, `${locale} ${key}`).not.toMatch(/\bHR\b|HRBP/);
    }
  });
  it('has words for every reach, method and field the screens can show', () => {
    const w = catalogs.en.performanceCore;
    const scopes: Record<CoreScope, true> = { self: true, reports: true, department: true, calibration_group: true, unit: true, business_group: true, tenant: true };
    expect(Object.keys(w.reach).sort()).toEqual(Object.keys(scopes).sort());
    for (const m of KPI_METHODS) expect(w.methods).toHaveProperty(m);
    for (const f of [...LINE_FIELDS, ...PLAN_FIELDS, ...BU_LINE_FIELDS]) expect(w.correction.fields).toHaveProperty(f);
  });
});

describe.each([...locales])('%s', (locale) => {
  const w = () => catalogs[locale].performanceCore;
  const text = (c: HTMLElement, selector: string) => [...c.querySelectorAll(selector)].map((x) => x.textContent);

  it('My KPIs, My team and Leader', async () => {
    const store = fixtureStore({ releasedToPerson: true, releasedToLeaders: true });
    const mine = draw(locale, <MyKpisScreen view={await svc.myKpis(store, { employmentId: 'E0', roles: ['employee'] }, O)} downloadHref="/x" />);
    expect(text(mine.container, 'h1')).toEqual([w().titles.myKpis]);
    expect(text(mine.container, '[data-core-kpi-lines] th')).toEqual(Object.values(w().lines).slice(0, 8));
    expect(mine.container.textContent).toContain(w().methods.more);
    expect(mine.container.textContent).toContain(w().yearEnd2026);
    expect(mine.container.textContent).toContain('Own KPI one'); // what a person typed stays as it is stored
    expect(text(mine.container, '[data-core-action="download"]')).toEqual([w().download]);
    cleanup();
    const team = draw(locale, <MyTeamScreen people={await svc.myTeam(store, { employmentId: 'E0', roles: ['employee', 'line_manager'] }, O)} downloadHref="/x" />);
    expect(text(team.container, 'h1')).toEqual([w().titles.team]);
    expect(text(team.container, '[data-core-people] > thead th')).toEqual([w().people.employeeId, w().people.name, w().people.department, w().people.kpis, w().people.plan, w().kinds.pm, w().kinds.pot]);
    expect(team.container.textContent).toContain(w().people.notSet);
    cleanup();
    const leader = draw(locale, <LeaderScreen reaches={await svc.leaderView(store, { employmentId: 'E0', roles: ['employee', 'hod', 'bu_ceo', 'calibrator', 'bg_ceo'] }, O)} />);
    expect(text(leader.container, 'h1')).toEqual([w().titles.leader]);
    expect(text(leader.container, '[data-core-units] th').slice(0, 6)).toEqual(Object.values(w().units));
  });

  it('the KPI list, its search and the correction dialog', async () => {
    const people = await svc.adminKpiList(fixtureStore(), { employmentId: 'E0', roles: ['super_admin'] }, O);
    const { container } = draw(locale, <KpiListScreen people={people} showResults search="Person" size={25} canCorrect downloadHref="/x" pager={null} />);
    expect(text(container, 'h1')).toEqual([w().titles.list]);
    expect(container.querySelector('[data-core-search-in]')!.getAttribute('placeholder')).toBe(w().list.searchPlaceholder);
    expect(container.textContent).toContain(w().list.clear);
    const u = userEvent.setup();
    const field = container.querySelector('select[name="field"]') as HTMLSelectElement;
    expect([...field.options].map((o) => o.textContent)).toEqual(LINE_FIELDS.map((f) => w().correction.fields[f as keyof Messages['performanceCore']['correction']['fields']]));
    for (const pick of ['weight', 'description', 'method']) {
      await u.selectOptions(field, pick);
      await u.click(screen.getByRole('button', { name: w().correction.verb }));
      const dialog = await screen.findByRole('alertdialog');
      expect(dialog.textContent).toContain('Person 1');
      expect(dialog.textContent).not.toMatch(/\{\w+\}/);
      await u.keyboard('{Escape}');
    }
  });

  it('Help and a refusal', () => {
    for (const s of ['my-kpis', 'team', 'kpi-list'] as const) {
      const { container } = draw(locale, <CoreHelpList screen={s} />);
      expect(container.textContent).toContain(w().help.hint);
      cleanup();
    }
    const { container } = draw(locale, <CoreRefusal screen="team" message="My team is for line managers." />);
    expect(text(container, '[data-core-refusal]')).toEqual([w().refusals.team]);
  });
});

describe('the services’ refusals', () => {
  const read = (f: string) => readFileSync(f, 'utf8');
  /** Every sentence the services, the writer and the routes can answer with: a quoted sentence that ends in a full stop. */
  const sentences = [
    'packs/performance/onehr/core-admin-correction.ts', 'packs/performance/onehr/core-kpi-record.ts', 'packs/performance/onehr/core-read-service.ts',
    'packs/performance/onehr/core-views-runtime.ts', 'packs/performance/onehr/core-views-download.ts', 'app/performance/core/load.ts',
  ].flatMap((f) => [...read(f).matchAll(/'([A-Z][^'\n]* [^'\n]*\.)'/g)].map((m) => m[1]!));
  /** Never shown: a runtime used without a viewer, which `readOrRefusal` answers first. */
  const NOT_SHOWN = ['The KPI list needs a viewer.'];

  it('each has a message', () => {
    expect(new Set(sentences).size).toBeGreaterThan(25);
    expect([...new Set(sentences)].filter((x) => !NOT_SHOWN.includes(x) && !Object.hasOwn(REFUSAL_KEYS, x))).toEqual([]);
    expect(Object.keys(REFUSAL_KEYS).filter((x) => x !== 'Keep the reason to 300 words.' && !sentences.includes(x))).toEqual([]);
    expect(Object.values(REFUSAL_KEYS).sort()).toEqual(Object.keys(catalogs.en.performanceCore.refusals).sort());
  });
  it('the English message is the service’s own sentence; the leader one names the leaders as the organisation does', () => {
    for (const [sentence, key] of Object.entries(REFUSAL_KEYS)) {
      const shown = catalogs.en.performanceCore.refusals[key as keyof Messages['performanceCore']['refusals']];
      if (key === 'leader') expect(shown).toMatch(/^The Leader view is for HODs, .+ CEOs, calibrators, .+ CEOs and Group Chiefs\.$/);
      else expect(shown).toBe(sentence);
    }
  });
  it('a sentence nobody listed is shown as it is, never as a message key', () => {
    const t = vi.fn((key: string) => `translated ${key}`);
    expect(refusalWords(t, 'Something new.')).toBe('Something new.');
    expect(refusalWords(t, 'constructor')).toBe('constructor');
    expect(t).not.toHaveBeenCalled();
    expect(refusalWords(t, 'Enter a number.')).toBe('translated refusals.number');
  });
});
