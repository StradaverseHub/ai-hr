/**
 * Performance Core slice E: Help's fixed answers. The words are OneHR's HELP_QA / HELP_LISTS at cc994df2, derived
 * through OneHR's own `_help_items` (app.py:27396) and `_help_mine_kpi_keys`
 * (app.py:26321); vitest asserts the port gives the same words. Help's quick answers are fixed words, never a model
 * (OneHR rule "Agents"): the provider egress is spied and nothing reaches it; the spy is shown to catch a call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import fixture from '../scripts/onehr-parity/fixtures/slice-e-cc994df2.json';

const egress = vi.hoisted(() => ({
  withProviderEgressDispatch: vi.fn(), assertProviderEgressDispatch: vi.fn(),
  consumeProviderEgressDispatch: vi.fn(), consumeOpenRouterProviderEgress: vi.fn(),
}));
vi.mock('../lib/ai/provider-egress', () => egress);

import * as egressModule from '../lib/ai/provider-egress';
import {
  CORE_HELP_HINT, CORE_HELP_QA, CORE_PAGE_HELP, HELP_HINT_ADMIN, HELP_HINT_CHECKIN, HELP_LIST_MAX, coreHelpItems, coreHelpList, mineKpiKeys,
} from '../packs/performance/onehr/core-help';

const expected = new Map(fixture.results.map((r) => [r.id, r.expected as unknown]));
const plain = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;

describe('Help parity with OneHR cc994df2', () => {
  it('has all five oracle cases', () => {
    expect([...expected.keys()]).toEqual(['mine_kpi', 'mine_kpi_nr', 'team_kpi', 'admin', 'items_dedupe_cap']);
  });
  it.each([
    ['mine_kpi', () => coreHelpList('my-kpis')],
    ['mine_kpi_nr', () => coreHelpList('my-kpis', { nrGate: true })],
    ['team_kpi', () => coreHelpList('team')],
    ['admin', () => coreHelpList('kpi-list')],
  ])('%s: the same label, questions, answers and hint', (id, port) => {
    // OneHR's check-in hint points to a chat these pages lack: the port shows CORE_HELP_HINT in its place.
    const want = expected.get(id) as { hint: string };
    const swapped = want.hint === HELP_HINT_CHECKIN ? { ...want, hint: CORE_HELP_HINT } : want;
    expect(plain(port())).toEqual(swapped);
  });
  it('the Core hint never points to a chat; the admin hint is OneHR\'s', () => {
    for (const k of ['my-kpis', 'team'] as const) {
      expect(coreHelpList(k).hint).toBe(CORE_HELP_HINT);
      expect(coreHelpList(k).hint).not.toMatch(/chat/i);
    }
    expect((expected.get('mine_kpi') as { hint: string }).hint).toBe(HELP_HINT_CHECKIN);
  });
  it('items_dedupe_cap: a repeat dropped, an unknown key skipped, at most HELP_LIST_MAX kept', () => {
    const keys = ['kpi_who', 'kpi_who', 'no_such_key', 'kpi_wrong', 'kpi_agent', 'kpi_rating', 'kpi_file', 'kpi_nr'];
    expect(plain({ items: coreHelpItems(keys) })).toEqual(expected.get('items_dedupe_cap'));
    expect(coreHelpItems(keys)).toHaveLength(HELP_LIST_MAX);
  });
  it('falsified: a port without the dedupe, the cap or the kpi_nr swap differs from the fixture', () => {
    const keys = ['kpi_who', 'kpi_who', 'kpi_wrong', 'kpi_agent', 'kpi_rating', 'kpi_file', 'kpi_nr'];
    const noDedupe = keys.filter((k) => k in CORE_HELP_QA).slice(0, HELP_LIST_MAX);
    expect(noDedupe).not.toEqual(coreHelpItems(keys).map((i) => i.key));
    expect(keys.filter((k, i) => keys.indexOf(k) === i)).toHaveLength(6); // without the cap, 6 would show
    const nr = expected.get('mine_kpi_nr') as { items: { key: string }[] };
    expect(nr.items.map((i) => i.key)).toContain('kpi_nr');
    expect(mineKpiKeys(['kpi_agent'], false)).toEqual(['kpi_agent']);
    expect(mineKpiKeys(['kpi_agent'], true)).toEqual(['kpi_nr']);
  });
});

describe('Help wording', () => {
  it('staff Help never mentions Reopen; the wording is never HR', () => {
    for (const s of ['my-kpis', 'team'] as const) {
      for (const nrGate of [false, true]) {
        const text = JSON.stringify(coreHelpList(s, { nrGate }));
        expect(text).not.toMatch(/reopen/i);
        expect(text).not.toMatch(/\bHR\b|HRBP/);
      }
    }
    expect(coreHelpList('kpi-list').hint).toBe(HELP_HINT_ADMIN);
  });
});

describe('What the pages show', () => {
  type Item = { q: string; a: string };
  const itemsOf = (locale: string) => (JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as { performanceCore: { help: { items: Record<string, Item> } } }).performanceCore.help.items;
  const shown = [...new Set(Object.values(CORE_PAGE_HELP).flat())];

  it.each(['en', 'ms', 'ta', 'th', 'vi', 'zh'])('%s: every question a page lists has its words, and no words are left over', (locale) => {
    const items = itemsOf(locale);
    expect(Object.keys(items).sort()).toEqual([...shown].sort());
    for (const key of shown) for (const words of [items[key]!.q, items[key]!.a]) expect(words.trim(), `${locale} ${key}`).not.toBe('');
  });
  it('one to HELP_LIST_MAX questions a page, none twice', () => {
    for (const [screen, keys] of Object.entries(CORE_PAGE_HELP)) {
      expect(keys.length, screen).toBeGreaterThan(0);
      expect(keys.length, screen).toBeLessThanOrEqual(HELP_LIST_MAX);
      expect(new Set(keys).size, screen).toBe(keys.length);
    }
  });
  // The pages only show the 2027 record: they save no result, take no file and have no chat.
  const ABSENT = /agent|chat|attach|upload|evidence|submit|save your|reopen|\bHR\b|HRBP/i;
  it('names nothing these pages do not have', () => {
    for (const [key, { q, a }] of Object.entries(itemsOf('en'))) expect(`${q} ${a}`, key).not.toMatch(ABSENT);
  });
  it("falsified: OneHR's own check-in list does name them", () => {
    expect(JSON.stringify(coreHelpList('my-kpis').items)).toMatch(ABSENT);
  });
});

describe('Help calls no model', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { fetchSpy = vi.spyOn(globalThis, 'fetch'); for (const f of Object.values(egress)) f.mockClear(); });
  afterEach(() => fetchSpy.mockRestore());

  it('builds every list with zero provider egress and zero network calls', () => {
    for (const s of ['my-kpis', 'team', 'kpi-list'] as const) coreHelpList(s, { nrGate: s === 'my-kpis' });
    for (const f of Object.values(egress)) expect(f).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('falsified: the spy does catch a provider egress and a network call', async () => {
    egressModule.assertProviderEgressDispatch(undefined as never, undefined as never);
    expect(egress.assertProviderEgressDispatch).toHaveBeenCalledTimes(1);
    fetchSpy.mockResolvedValueOnce(new Response('x'));
    await fetch('http://127.0.0.1:1/');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
  it('core-help.ts imports nothing: no path to a model at all', () => {
    const src = readFileSync('packs/performance/onehr/core-help.ts', 'utf8');
    expect(src).not.toMatch(/^\s*import\s/m);
    expect(src.length).toBeGreaterThan(500);
  });
});
