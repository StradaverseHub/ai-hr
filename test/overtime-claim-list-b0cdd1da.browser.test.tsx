/**
 * Board b0cdd1da — THE TEMPLATE LIST HOLDS STILL, measured in a real engine (jsdom computes no layout).
 *
 * Switching a template on or off changes two words in its row, and moving one changes which arrows can be pressed. Every cell and
 * every button of the row keeps its place and its width in all six languages, on a phone and on a desktop, and only the table
 * scrolls sideways. The server actions are stand-ins; nothing here reads a database. All names are invented.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { NextIntlClientProvider } from 'next-intl';
import { act, cleanup, render, screen } from '@testing-library/react';

const { router, actions, feedback } = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }, feedback: vi.fn(),
  actions: { deleteOvertimeClaimTemplateAction: vi.fn(), moveOvertimeClaimTemplateAction: vi.fn(), setOvertimeClaimTemplateActiveAction: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/attendance/settings/ot-claimable', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', async () => { const { createElement } = await import('react'); return { default: ({ prefetch: _prefetch, ...props }: Record<string, unknown>) => createElement('a', props) }; });
vi.mock('../components/ui/toast-trigger', () => ({ useActionFeedbackToast: () => feedback }));
vi.mock('../app/admin/attendance/settings/ot-claimable/actions', () => actions);

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { TemplateList, type TemplateListRow } from '../app/admin/attendance/settings/ot-claimable/template-list';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const SCREENS = { phone: { width: 375, column: 375, side: 16 }, desktop: { width: 1280, column: 1032, side: 32 } } as const;
type Screen = keyof typeof SCREENS;
const CASES = (Object.keys(SCREENS) as Screen[]).flatMap((size) => (Object.keys(CATALOGUES) as Locale[]).map((locale) => [size, locale] as const));

const row = (n: number, over: Partial<TemplateListRow> = {}): TemplateListRow => ({
  id: `t${n}`, versionId: `v${n}`, place: n, aboveId: n > 1 ? `t${n - 1}` : null, belowId: n < 3 ? `t${n + 1}` : null, name: `Fictional template ${n}`, code: `T${n}`,
  companies: 'Fictional First Manufacturing Sdn Bhd', conditions: [{ key: 'departmentIds', text: 'Department: Fictional warehouse' }], entitlement: 'leave', active: true, legalNoteOpen: true, writable: true, ...over,
});
const rows = (active: boolean) => [row(1, { active }), row(2, { active: !active, entitlement: 'none' }), row(3, { writable: false, entitlement: 'pay', legalNoteOpen: false, conditions: [] })];
const ui = (locale: Locale, size: Screen, shown: TemplateListRow[]) => (
  <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale] as never} timeZone="Asia/Kuala_Lumpur">
    <main data-testid="main" style={{ boxSizing: 'border-box', width: SCREENS[size].column, padding: `0 ${SCREENS[size].side}px` }}><TemplateList rows={shown} last /></main>
  </NextIntlClientProvider>
);
const places = () => [...document.querySelectorAll('[data-claim-templates] td, [data-claim-templates] button, [data-claim-templates] a')].map((element) => {
  const box = element.getBoundingClientRect();
  return [box.left, box.top + window.scrollY, box.width, box.height].map((n) => Math.round(n * 2) / 2);
});
afterEach(async () => { cleanup(); vi.clearAllMocks(); document.documentElement.removeAttribute('data-ui-theme'); document.body.style.margin = ''; await page.viewport(1280, 720); });

describe('the template list', () => {
  it.each(CASES)('%s, %s: switching templates on and off moves nothing, and only the table scrolls sideways', async (size, locale) => {
    await page.viewport(SCREENS[size].width, 900);
    document.documentElement.setAttribute('data-ui-theme', 'atelier'); document.body.style.margin = '0';
    const view = render(ui(locale, size, rows(true)));
    await document.fonts.ready;
    const before = places();
    expect(before.length).toBeGreaterThan(30);
    view.rerender(ui(locale, size, rows(false)));
    expect(places()).toEqual(before);
    const main = screen.getByTestId('main');
    expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth);
  });

  it('each button asks for its own template as it was shown; a template of other companies can only be opened', async () => {
    const said = en.overtimeClaim.list, named = (text: string, n: number) => text.replace('{name}', `Fictional template ${n}`);
    for (const action of Object.values(actions)) action.mockResolvedValue({ ok: true });
    render(ui('en', 'desktop', rows(true)));
    const press = (name: string) => act(async () => { screen.getByRole('button', { name }).click(); });
    await press(named(said.disableOf, 1));
    expect(actions.setOvertimeClaimTemplateActiveAction).toHaveBeenLastCalledWith({ id: 't1', versionId: 'v1', active: false });
    await press(named(said.moveDown, 1));
    expect(actions.moveOvertimeClaimTemplateAction).toHaveBeenLastCalledWith({ id: 't1', neighbourId: 't2', up: false });
    expect(screen.getByRole('button', { name: named(said.moveUp, 1) })).toHaveProperty('disabled', true);
    for (const name of [said.moveUp, said.moveDown]) expect(screen.getByRole('button', { name: named(name, 3) })).toHaveProperty('disabled', true);
    expect(screen.queryByRole('button', { name: named(said.deleteOf, 3) })).toBeNull();
    expect(screen.getByRole('link', { name: named(said.viewOf, 3) }).getAttribute('href')).toBe('/admin/attendance/settings/ot-claimable?edit=t3');
    // Nothing is deleted before the prompt is answered.
    await press(named(said.deleteOf, 2));
    expect(actions.deleteOvertimeClaimTemplateAction).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });
});
