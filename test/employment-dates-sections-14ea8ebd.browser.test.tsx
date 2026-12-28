/**
 * Board 14ea8ebd — "Hold still", measured in a real engine (jsdom computes no layout): on the Employment tab nothing moves
 * after loading, typing in each field, changing each unit, opening the date picker, a Save that fails and a Save that
 * works. Widths 375, 768 and 1280, light and dark. Every field, its caption, every heading, link and date of the card is
 * compared with where it stood on load, and a watcher looks at every frame in between, so a jump that goes back counts too.
 *
 * Not measured here: Organisation Assignment above these sections. Its Business Group arrives late today; board item
 * f15cbbcc owns that and measures it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/personnel/emp-fictional',
  useSearchParams: () => new URLSearchParams(),
}));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { Card, SectionHeader } from '../components/ui';
import { TabSaveScope } from '../components/tab-save-scope';
import { EmploymentDatesSections } from '../app/admin/personnel/[employmentId]/employment-dates-sections';
import { movementHistoryHref, movementPageHref, movementPointer } from '../lib/personnel-movement-navigation';
import type { TabSaveResult } from '../lib/tab-save-sections';
import { EMPLOYEE, RESIGNATION } from './helpers/employment-dates-sections';

const ID = 'emp-fictional';
const WIDTHS = [375, 768, 1280] as const;
type Width = (typeof WIDTHS)[number];
const LOOKS = WIDTHS.flatMap((width) => [false, true].map((dark) => ({ width, dark, name: `${width} px, ${dark ? 'dark' : 'light'}` })));

const still = document.createElement('style');
still.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; } body { margin: 0; }';
let watching = false;
beforeEach(() => { document.head.append(still); });
afterEach(async () => {
  watching = false;
  cleanup();
  still.remove();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  await page.viewport(1280, 720);
});

/** The card inside the tab's one Save, in the page column as the shell gives it: beside the 248 px sidebar from 1024 px on. */
async function mount(width: Width, dark: boolean, { locale = 'en', type = 'full_time', resignation = RESIGNATION.scheduled }: {
  locale?: 'en' | 'ta'; type?: string; resignation?: (typeof RESIGNATION)[keyof typeof RESIGNATION];
} = {}) {
  await page.viewport(width, 1400);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.documentElement.classList.toggle('dark', dark);
  const save = vi.fn<(payload: FormData) => Promise<TabSaveResult>>();
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={(locale === 'en' ? en : ta) as never}>
      <main style={{ boxSizing: 'border-box', width: width >= 1024 ? width - 248 : width, padding: width === 375 ? '0 16px' : '0 32px' }}>
        <TabSaveScope tabKey="job" identity={{ employmentId: ID }} saveAction={save} covers={['Employment Information']}>
          <Card data-testid="card">
            <SectionHeader title="Employment Information" />
            <form data-save-section="employment">
              <input type="hidden" name="employmentId" value={ID} />
              <EmploymentDatesSections emp={{ ...EMPLOYEE, extendedConfirmationDate: '2027-02-28' }} employmentType={type} groupServiceLabel="3 Months 25 Days"
                currentServiceLabel="3 Months 25 Days" resignation={resignation} pointer={movementPointer(ID, { canCorrectMovement: true, canRehire: false })}
                historyHref={movementHistoryHref(ID)} viewHref={(id) => movementPageHref(ID, 'view', id)} />
            </form>
          </Card>
        </TabSaveScope>
      </main>
    </NextIntlClientProvider>,
  );
  await act(async () => { await document.fonts.ready; });
  return save;
}

/** Where every part of the card stands. Boxes by their edges; text by where it starts and how high it is. */
function places(): Record<string, string> {
  const card = screen.getByTestId('card');
  const parts = [card, ...card.querySelectorAll('section, h3, input:not([type="hidden"]), select, textarea, [data-date-field], a, dt, dd, label, p, [data-ui-section-header]')];
  // A date box is named by what it is, not by the date in it, which the test changes.
  const nameOf = (el: Element) => el.getAttribute('name') ?? (el.matches('[data-date-field]') ? 'date box' : (el.matches('label') ? el.querySelector('span') : el)?.textContent?.trim().slice(0, 30));
  return Object.fromEntries(parts.map((el, i) => {
    const r = el.getBoundingClientRect();
    return [`${i} ${el.tagName} ${nameOf(el)}`, [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2).join(' ')];
  }));
}

/** Looks on every frame until `stop`, and keeps each arrangement it had not seen yet. */
function watch() {
  const seen = new Set<string>();
  watching = true;
  const look = () => {
    if (!watching) return;
    if (screen.queryByTestId('card')) seen.add(Object.values(places()).join('|'));
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  return { seen, stop: () => { watching = false; } };
}
const frames = () => act(async () => { for (let i = 0; i < 3; i += 1) await new Promise((resolve) => requestAnimationFrame(() => resolve(null))); });
const field = (name: string) => document.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
const change = (name: string, value: string) => act(async () => { fireEvent.change(field(name), { target: { value } }); });

describe('the Employment tab holds still', () => {
  it.each(LOOKS)('$name: typing, units, the date picker and Save', async ({ width, dark }) => {
    const save = await mount(width, dark);
    const before = places();
    const names = Object.keys(before);
    // Four fields with their three units, three headings, the dates and the links: the list is not empty by accident.
    expect(names.length).toBeGreaterThan(30);
    const look = watch();
    const holds = async (when: string) => { await frames(); expect(places(), when).toEqual(before); };

    await holds('after loading');
    for (const name of ['probationValue', 'noticeBeforeConfirmationValue', 'noticeAfterConfirmationValue']) {
      await userEvent.fill(field(name), '12');
      expect(field(name).value).toBe('12');
      await holds(`typed in ${name}`);
    }
    for (const name of ['probationUnit', 'noticeBeforeConfirmationUnit', 'noticeAfterConfirmationUnit']) {
      for (const unit of ['week', 'day']) {
        await userEvent.selectOptions(field(name) as unknown as HTMLSelectElement, unit);
        expect(field(name).value).toBe(unit);
        await holds(`${name} ${unit}`);
      }
    }
    const picker = vi.spyOn(HTMLInputElement.prototype, 'showPicker');
    await userEvent.click(field('confirmationDate'));
    expect(picker).toHaveBeenCalled();
    await holds('the date picker opened');
    await userEvent.keyboard('{Escape}');
    picker.mockRestore();
    await change('confirmationDate', '');
    await holds('no confirmation date');
    await change('confirmationDate', '2026-12-28');
    await holds('another confirmation date');

    const button = () => screen.getByRole('button', { name: en.components.tabSave.saveChanges });
    save.mockResolvedValueOnce({ ok: false, saved: [], failedSection: 'employment', error: 'Fictional refusal.' });
    await act(async () => { button().click(); });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await holds('a Save that failed');
    // What was typed is still there.
    expect(['probationValue', 'probationUnit', 'confirmationDate'].map((name) => field(name).value)).toEqual(['12', 'day', '2026-12-28']);
    save.mockResolvedValueOnce({ ok: true, saved: ['employment'] });
    await act(async () => { button().click(); });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await holds('a Save that worked');
    look.stop();
    expect(look.seen.size, 'arrangements seen, looking at every frame').toBe(1);
  });

  it.each(LOOKS)('$name: nothing runs over the edge of the card, whatever the state, also in Tamil', async ({ width, dark }) => {
    for (const locale of ['en', 'ta'] as const) for (const [state, resignation] of Object.entries(RESIGNATION)) {
      await mount(width, dark, { locale, resignation, type: 'contract' });
      const card = screen.getByTestId('card').getBoundingClientRect();
      for (const el of screen.getByTestId('card').querySelectorAll('h3, input:not([type="hidden"]), select, textarea, a, dt, dd, p')) {
        const r = el.getBoundingClientRect();
        expect([r.left >= card.left, r.right <= card.right + 0.5], `${locale} ${state}: ${el.tagName} ${el.textContent}`).toEqual([true, true]);
      }
      expect(document.documentElement.scrollWidth, `${locale} ${state}`).toBeLessThanOrEqual(width);
      cleanup();
    }
  });

  it('puts the four fields beside each other on a desktop, two by two on a tablet and under each other on a phone', async () => {
    const columns = async (width: Width) => {
      await mount(width, false);
      const lefts = new Set(['probationValue', 'confirmationDate', 'noticeBeforeConfirmationValue', 'noticeAfterConfirmationValue']
        .map((name) => Math.round((field(name).closest('[data-date-field]') ?? field(name)).getBoundingClientRect().left)));
      cleanup();
      return lefts.size;
    };
    expect([await columns(1280), await columns(768), await columns(375)]).toEqual([4, 2, 1]);
  });
});
