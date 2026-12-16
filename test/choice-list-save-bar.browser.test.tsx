/**
 * AN OPEN SEARCHABLE LIST NEVER HIDES ROWS UNDER THE STICKY SAVE BAR (9d152a92 follow-up).
 *
 * Staging, 16 Dec 2026, build 7prsG1FeP6OcbFegdRwRk: on a Personnel record at 1280px, the EPF Category list
 * opened a little above the tab's sticky Save bar. Measured against the window it "fitted", so it opened
 * downwards, and the Save bar (`sticky bottom-3 z-30`, components/tab-save-scope.tsx) was drawn over its last
 * rows (z-20): three of the eight categories in Monolith, "Exempt (no contribution)" in Classic and Atelier.
 * Before 9d152a92 the field was a native <select>, whose list the browser draws above the page.
 *
 * The list must treat the bar as its lower edge (components/ui/fit-to-view.ts, FLOATING_BAR_ATTR): open
 * upwards, or shrink and scroll, and never cover the bar either. This mounts the REAL TabSaveScope and the
 * REAL ChoiceSelect in real Chromium with the compiled CSS of all three themes, places the trigger where the
 * defect showed (room to the window's edge, not to the bar), and checks what a person can see and click.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import '../app/globals.css';
import '../app/atelier.css';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }) }));

const { TabSaveScope } = await import('../components/tab-save-scope');
const { ChoiceSelect } = await import('../components/ui/choice-select');

// Eight choices, as EPF Category has: above SEARCH_MIN_CHOICES, so ChoiceSelect renders the searchable list.
const EPF = [
  ['auto', 'Auto (statutory)'],
  ['manual_percentage', 'Manual (by percentage)'],
  ['topup', 'Top-up (existing percentage election)'],
  ['semi_auto', 'Semi-Auto (employee rate only)'],
  ['manual_employee_amount', 'Manual (Employee by Amount)'],
  ['manual_employer_amount', 'Manual (Employer by Amount)'],
  ['manual_both_amount', 'Manual (Employee and Employer by Amount)'],
  ['exempt', 'Exempt (no contribution)'],
].map(([value, label]) => ({ value, label }));

/** Room left between the trigger's bottom and the window's bottom edge: more than the open list needs, so
 *  measured against the window alone it would open downwards, straight under the stuck Save bar. */
const ROOM_TO_WINDOW = 330;

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

async function mount(theme: string, width: number, height: number) {
  await page.viewport(width, height);
  await new Promise((r) => setTimeout(r, 100));
  document.documentElement.setAttribute('data-ui-theme', theme);
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale="en" messages={messages as never} onError={() => {}}>
      {/* The app shell: the window never scrolls, <main> does (app/layout.tsx). */}
      <div className="h-dvh overflow-hidden">
        <main className="relative h-full overflow-y-auto p-4">
          <TabSaveScope
            tabKey="bankStatutory"
            identity={{ employmentId: '00000000-0000-4000-8000-000000000001' }}
            saveAction={async () => ({ ok: true }) as never}
            covers={['Statutory (Malaysia)']}
          >
            <form data-save-section="statutory" className="space-y-4">
              <div style={{ height: 600 }} />
              <label className="block max-w-80 text-sm">
                EPF Category
                <ChoiceSelect name="epfMode" options={EPF} defaultValue="auto" />
              </label>
              <div style={{ height: 1400 }} />
            </form>
          </TabSaveScope>
        </main>
      </div>
    </NextIntlClientProvider>,
  );
  const main = document.querySelector('main') as HTMLElement;
  const trigger = document.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
  // Scroll the page so the trigger sits where the defect showed.
  main.scrollTop += trigger.getBoundingClientRect().bottom - (window.innerHeight - ROOM_TO_WINDOW);
  await new Promise((r) => requestAnimationFrame(() => r(null)));
  return { main, trigger, bar: document.querySelector('[data-tab-save-bar]') as HTMLElement };
}

/** True when a pointer at the centre of `el` lands on `el` (or inside it), not on something drawn over it. */
function hittable(el: Element): boolean {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!hit && (hit === el || el.contains(hit));
}

describe.each(['monolith', 'classic', 'atelier'])('theme %s', (theme) => {
  it.each([
    ['desktop', 1280, 900],
    ['phone', 375, 812],
  ] as const)('%s: the open EPF list stays clear of the Save bar and every category can be picked', async (_, width, height) => {
    const { trigger, bar } = await mount(theme, width, height);

    const triggerRect = trigger.getBoundingClientRect();
    const barRect = bar.getBoundingClientRect();
    // The scenario is the defect's: the bar is stuck on screen, below the trigger, closer than the window edge.
    expect(barRect.bottom, 'the Save bar is not stuck on screen').toBeLessThanOrEqual(window.innerHeight);
    expect(barRect.top).toBeGreaterThan(triggerRect.bottom);

    await act(async () => trigger.click());
    // Firefox can paint the opened list a frame after the click settles (gate 49828604568: "list is null" on the
    // phone size only), so wait for the list itself rather than reading it synchronously.
    const list = await vi.waitFor(() => {
      const found = document.querySelector('[role="listbox"]');
      if (!(found instanceof HTMLElement)) throw new Error('the EPF list has not opened yet');
      return found;
    });
    const panel = list.parentElement as HTMLElement;
    const natural = panel.scrollHeight;
    expect(window.innerHeight - triggerRect.bottom, 'the window alone would have room: this is the case that failed').toBeGreaterThan(natural);
    expect(barRect.top - triggerRect.bottom, 'the bar leaves room below: the test no longer reaches the defect').toBeLessThan(natural);

    // The list and the bar do not overlap, whichever way the list opened.
    const p = panel.getBoundingClientRect();
    const b = bar.getBoundingClientRect();
    expect(p.bottom <= b.top || p.top >= b.bottom, `the list (${p.top}–${p.bottom}) overlaps the Save bar (${b.top}–${b.bottom})`).toBe(true);
    expect(p.top, 'the list runs above the window').toBeGreaterThanOrEqual(0);

    // Every category can be seen and pointed at once scrolled to inside the list.
    const options = [...list.querySelectorAll('[role="option"]')];
    expect(options).toHaveLength(EPF.length);
    for (const option of options) {
      option.scrollIntoView({ block: 'nearest' });
      expect(hittable(option), `"${option.textContent}" is covered`).toBe(true);
    }
    // The Save bar is still on top where its buttons are: the list does not cover the bar instead. The
    // point is checked against the BAR, not the button: with nothing changed, Save and Discard are disabled,
    // and a disabled Button has `pointer-events: none` (components/ui/button.tsx), so the point lands on the
    // bar behind it. Anything of the list's there would be a hit outside the bar.
    for (const button of bar.querySelectorAll('button')) {
      const r = button.getBoundingClientRect();
      if (r.height === 0) continue;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      expect(!!hit && bar.contains(hit), `the list is drawn over "${button.textContent}" on the Save bar`).toBe(true);
    }

    // A real pointer click on the last category reaches it and the form posts it.
    await page.getByRole('option', { name: 'Exempt (no contribution)', exact: true }).click();
    expect(document.querySelector('[role="listbox"]'), 'the list stayed open after the pick').toBeNull();
    expect((document.querySelector('input[type="hidden"][name="epfMode"]') as HTMLInputElement).value).toBe('exempt');
    expect(trigger.textContent).toContain('Exempt (no contribution)');
  });
});
