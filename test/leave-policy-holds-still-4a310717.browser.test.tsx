/**
 * Board 4a310717 — LEAVE POLICY HOLDS STILL WHILE HR FILLS IT IN, measured in a real engine (jsdom computes no layout), at
 * 1280 and 390 pixels, in six languages. 565e61c4: and so does Application Rules, the tab its lower half became:
 *
 *   · every control of the page is used once, in screen order (each list picked, each box ticked, each figure typed), and
 *     after each one every box, heading, field and button is where it was, to half a pixel;
 *   · opening a rule moves only what stands below it: not its own heading, the one beside it, nor anything above;
 *   · 54667f1a: typing a minimum marks another row of the table under it, and only the mark moves: no row, column or word;
 *   · one Save: the same while it saves and once it has saved;
 *   · nothing runs over the edge of the screen.
 *
 * Four choices are left out because they ask for more: Allow Negative Balance shows its figure and its pay item (d5444f97,
 * measured in test/leave-pay-items-d5444f97.browser.test.tsx), Event / Lifetime Quota shows its three figures, a custom rounding
 * table shows its rows, and the Reason setting shows what belongs to each of its answers (df384f3d, measured in
 * test/leave-type-reasons-df384f3d.browser.test.tsx). Fictional values only. The real pages are in test/69d66f90-leave-config-rendered.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/leave-config/policy',
  useSearchParams: () => new URLSearchParams(),
}));

import '../app/globals.css';
import '../app/atelier.css';
import '../app/action-feedback.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';
import { UNPAID, payItems } from './helpers/leave-pay-item-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1280, 390] as const;
const noop = () => {};

type Tab = 'policy' | 'application';
/** acf8325b — every choice that shows settings under it is made, so they are all there to be used. */
const IN_USE = {
  counting: 'working_days', // 54667f1a: shows the tick for half-day shifts
  // d5444f97: the furthest a balance may drop, and the pay item of unpaid leave, which either of its two ticks keeps on the page
  allowNegativeBalance: true, maxNegativeBalance: 5, allowUnpaidLeave: true,
  minDaysPerApplication: 3, maxConsecutiveDays: 14, maxConsecutiveUnit: 'calendar_days', maxDaysPerLeaveYear: 20, maxDaysPeriod: 'leave_year', requiresDocument: true,
  customMessages: { minDaysPerApplication: 'Three days or more (fictional).', applyNotice: 'Hand over your work first (fictional).' }, employeeCancelApproved: true,
} satisfies Partial<LeaveTypeTabsData>;
/** Those choices: opening or closing moves what stands below the choice, which is measured in
 *  test/application-rules-when-needed-acf8325b.browser.test.tsx, test/half-shift-deduction-card-c3d7050f.browser.test.tsx and
 *  test/leave-pay-items-d5444f97.browser.test.tsx. */
const CHOICES = '[name="countingValue"],[name="requiresDocumentValue"],[name$="-choice"],[name="enableApplyNotice"],[name="employeeCancelApproved"],[data-testid="policy-negative-balance"] input[type="checkbox"]';
async function mount(width: (typeof WIDTHS)[number], locale: Locale, tab: Tab, saveTab: SaveLeaveTypeTab) {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width on a phone. */}
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 390 ? 390 : 1016, padding: width === 390 ? '0 16px' : '0 32px' }}>
        <LeaveTypeTabs
          type={replacementLeaveType({
            id: '0aaaaaaa-0000-4000-8000-00004a310717', name: 'Annual Leave', code: 'ANNUAL_FIC', role: 'annual', yearCycleOverride: 'c2c',
            offersEmergencyLeave: false, rules: { accrualMethod: 'grant_on_hire_prorated' }, ...IN_USE,
          })}
          sweep={{
            leaveTypeName: 'Annual Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [],
            earnedMethods: ['earned_monthly', 'earned_daily', 'earned_quarterly', 'earned_yearly', 'earned_yearly_end'],
            refusal: null,
            needsConfirming: false,
            notInUse: false,
          }}
          checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
          view={tab}
          payItems={payItems({ unpaid: { ...UNPAID, active: true } })}
          updateTypeAction={noop}
          setTypeRulesAction={noop}
          saveTabAction={saveTab}
        />
      </main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  return screen.getByTestId('main');
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const triggerOf = (testId: string) => screen.getByTestId(testId).querySelector<HTMLElement>('[role="combobox"]')!;

type Place = { what: string; at: number[] };
const isHeading = (what: string) => /^h[34] /.test(what);
const nameOf = (el: Element) =>
  `${el.tagName.toLowerCase()} ${el.getAttribute('name') ?? el.getAttribute('data-testid') ?? el.textContent?.trim().slice(0, 30) ?? ''}`;
/** Every box, heading, field and button, from the top left corner of the page. The page is measured from its top: a field
 *  that takes the focus scrolls it, and on a phone the Save bar stays at the top of the window wherever the page is. */
function places(main: HTMLElement): Place[] {
  window.scrollTo(0, 0);
  const from = main.getBoundingClientRect();
  return [...main.querySelectorAll('section,details,summary,h3,h4,th,td,label,input:not([type="hidden"]),select,textarea,[role="combobox"],[role="switch"],button')].map((el) => {
    const r = el.getBoundingClientRect();
    return { what: nameOf(el), at: [r.left - from.left, r.top - from.top, r.width, r.height].map((n) => Math.round(n * 2) / 2) };
  });
}
/** What is somewhere else than before; one line each, so a failure says what jumped. A section's heading gets its unsaved dot
 *  after its words: the words stay, so its width is not asked for. */
function moved(before: Place[], after: Place[]): string[] {
  if (before.length !== after.length) return [`${before.length} things on the page became ${after.length}`];
  return before.flatMap((p, i) =>
    p.at.some((n, k) => !(k === 2 && isHeading(p.what)) && Math.abs(n - after[i].at[k]) > 0.5) ? [`${p.what}: ${p.at.join(' ')} → ${after[i].at.join(' ')}`] : [],
  );
}
const runsOver = (main: HTMLElement) =>
  [...main.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > main.getBoundingClientRect().right + 0.5).map(nameOf);

/** Uses one control as HR would: another choice, the other state, a figure, some words. Returns false when it cannot be used. */
async function use(el: Element): Promise<boolean> {
  if (el.matches(`:disabled,${CHOICES}`) || el.closest('[aria-hidden="true"]')) return false;
  if (el instanceof HTMLSelectElement) {
    const next = [...el.options].find((o) => !o.disabled && o.value !== el.value && !(el.name === 'entitlementRoundingMethod' && o.value === 'custom'));
    if (!next) return false;
    act(() => { fireEvent.change(el, { target: { value: next.value } }); });
  } else if (el instanceof HTMLTextAreaElement) {
    act(() => { fireEvent.change(el, { target: { value: 'Tell your team first (fictional).' } }); });
  } else if (el instanceof HTMLInputElement && el.type === 'number') {
    act(() => { el.focus(); fireEvent.change(el, { target: { value: '2' } }); el.blur(); });
  } else if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    act(() => el.click());
  } else return false;
  // A card reports its change one tick later; the save bar and the section dot follow.
  await act(async () => { await new Promise((done) => setTimeout(done, 5)); });
  return true;
}

describe('Leave Policy and Application Rules hold still', () => {
  const cases = (['policy', 'application'] as const).flatMap((tab) => LOCALES.flatMap((locale) => WIDTHS.map((width) => [tab, locale, width] as const)));
  it.each(cases)('%s, %s at %i pixels: nothing moves while HR picks, ticks, types and saves', async (tab, locale, width) => {
    let finish = noop;
    const saveTab = vi.fn<SaveLeaveTypeTab>((input) => new Promise((done) => { finish = () => done({ ok: true, saved: input.cards.length }); }));
    const main = await mount(width, locale, tab, saveTab);
    expect(runsOver(main), 'folded').toEqual([]);

    // Closed: opening a rule moves only what stands below it.
    const folds = [...main.querySelectorAll('details')];
    expect(folds).toHaveLength(tab === 'application' ? 3 : 0);
    const headings = () => folds.map((fold) => {
      const r = fold.querySelector('summary')!.getBoundingClientRect();
      const top = main.getBoundingClientRect().top;
      return [r.left, r.top - top, r.width, r.height].map((n) => Math.round(n * 2) / 2);
    });
    for (const fold of folds) {
      const summary = fold.querySelector('summary')!;
      const before = headings();
      await act(async () => { summary.click(); await new Promise((done) => setTimeout(done, 5)); });
      expect(fold.open).toBe(true);
      const after = headings();
      const own = before[folds.indexOf(fold)]![1]!;
      before.forEach((at, i) => {
        if (at[1]! <= own) expect(after[i], `${nameOf(folds[i]!)} after opening ${nameOf(fold)}`).toEqual(at);
      });
    }
    expect(runsOver(main), 'every rule open').toEqual([]);

    const start = places(main);
    expect(start.length, 'non-vacuous').toBeGreaterThan(tab === 'application' ? 70 : 20);
    const jumps: string[] = [];
    const check = (after: string) => { for (const line of moved(start, places(main))) jumps.push(`${after} | ${line}`); };

    // The lists that describe their choices: every choice of each.
    for (const testId of tab === 'policy' ? (['leave-cycle-field', 'earning-method-field', 'credit-on-year'] as const) : []) {
      const count = (await optionsOf(testId)).length;
      expect(count, testId).toBeGreaterThan(1);
      for (let i = 0; i < count; i++) {
        const option = (await optionsOf(testId))[i];
        if (option.getAttribute('aria-disabled') === 'true' || (testId === 'leave-cycle-field' && i === count - 1)) {
          act(() => triggerOf(testId).click());
          continue;
        }
        const words = option.textContent;
        await act(async () => { option.click(); await new Promise((done) => setTimeout(done, 5)); });
        check(`${testId} → ${words?.slice(0, 30)}`);
      }
    }
    // 54667f1a — two rows of the table, and a figure that is on none of them. The third row is a blank minimum, which takes the
    // message under it away (acf8325b): it is in test/leave-minimum-table-54667f1a.dom.test.tsx.
    if (tab === 'application') {
      const minimum = main.querySelector<HTMLInputElement>('input[name="minDaysPerApplication"]')!;
      const rows: (string | undefined)[] = [];
      for (const typed of ['1', '0.5', '0.3', '1.5']) {
        act(() => { minimum.focus(); fireEvent.change(minimum, { target: { value: typed } }); minimum.blur(); });
        await act(async () => { await new Promise((done) => setTimeout(done, 5)); });
        rows.push(main.querySelector<HTMLElement>('[data-minimum-row][aria-current="true"]')?.dataset.minimumRow);
        check(`minimum ${typed}`);
      }
      expect(rows).toEqual(['full', 'half', undefined, 'full']);
    }
    // Everything else, in screen order. The list is read once: nothing is added or taken away by using it.
    let used = 0;
    for (const el of main.querySelectorAll('input:not([type="hidden"]),select,textarea')) {
      if (await use(el)) { used++; check(nameOf(el)); }
    }
    // Leave Policy has two left beside its lists: the furthest a balance may drop, and the one tick of Unpaid Leave (d5444f97).
    expect(used, 'the controls were used').toBeGreaterThan(tab === 'application' ? 20 : 1);
    expect(jumps).toEqual([]);

    // One Save: while it saves, and once it has.
    const save = [...screen.getByTestId('tab-save-bar').querySelectorAll('button')].at(-1)!;
    await waitFor(() => expect(save.disabled).toBe(false));
    const refused = [...main.querySelectorAll<HTMLInputElement>('input,select,textarea')].filter((el) => !el.checkValidity()).map(nameOf);
    expect(refused, 'the figures typed are ones the page accepts').toEqual([]);
    await act(async () => { save.click(); });
    // "Allow Unpaid Leave" was ticked on a leave type without a balance, which is asked about before it is saved.
    if (tab === 'policy') {
      const asked = within(await screen.findByRole('alertdialog')).getByRole('button', { name: RAW[locale].admin.leave.saveConfirmConfirm });
      await act(async () => { asked.click(); });
    }
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(save.getAttribute('aria-busy')).toBe('true');
    expect(save.querySelector('.action-spinner')!.getBoundingClientRect().width, 'measured with its spinner').toBeGreaterThan(5);
    check('saving');
    await act(async () => { finish(); await new Promise((done) => setTimeout(done, 20)); });
    await waitFor(() => expect(save.getAttribute('aria-busy')).toBe('false'));
    check('saved');
    expect(jumps).toEqual([]);
  }, 60_000);

  async function optionsOf(testId: string): Promise<HTMLElement[]> {
    const trigger = triggerOf(testId);
    if (trigger.getAttribute('aria-expanded') !== 'true') await act(async () => { trigger.click(); });
    const list = document.getElementById(trigger.getAttribute('aria-controls')!)!;
    return [...list.querySelectorAll<HTMLElement>('[role="option"]')];
  }
});
