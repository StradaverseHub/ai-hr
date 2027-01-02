/** Board 2bea4d8e — THROWAWAY: pictures of "When an employee resigns" for the comparison with the approved sketch, saved with one pay item
 * and the other empty, and refused with one that was switched off since, at 1280 and 375 pixels. The other parts of the sketches are drawn
 * by test/leave-type-setup-2bea4d8e-rendered.test.ts. Never merged. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/leave-config/types',
  useSearchParams: () => new URLSearchParams(),
}));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { drawnOnce, picture } from './helpers/drawn-screen';
import { ENCASH, LeavePolicyTab, NOTHING_SAVED, payItems } from './helpers/leave-pay-item-screens';

const OLD = { id: '0fffffff-0000-4000-8000-0000d5444f97', code: 'OLD_OVR', name: 'Old overtaken leave', active: false };
const T = en.admin.leaveConfigTypes.payrollItems;
afterEach(async () => { cleanup(); document.documentElement.removeAttribute('data-ui-theme'); document.body.style.margin = ''; await page.viewport(1280, 720); });
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 40)); });

describe('the pay items of a resignation', () => {
  it.each([1280, 375].flatMap((width) => (['one-alone', 'switched-off'] as const).map((name) => [width, name] as const)))('%i pixels, %s', async (width, name) => {
    await page.viewport(width, 900);
    document.documentElement.setAttribute('data-ui-theme', 'atelier');
    document.body.style.margin = '0';
    const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
    render(
      <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(en, ORGANISATION_NAME_DEFAULTS.en) as never}>
        <main style={{ boxSizing: 'border-box', width: width === 375 ? 375 : 1016, padding: width === 375 ? '0 16px' : '0 32px', background: 'var(--background)' }}>
          <LeavePolicyTab annual items={payItems({ ...NOTHING_SAVED, overtaken: name === 'switched-off' ? OLD : null })} saveTab={saveTab} />
        </main>
      </NextIntlClientProvider>,
    );
    await document.fonts.ready;
    const field = (use: string) => screen.getByTestId(`pay-item-${use}`).querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
    act(() => field('encashment').click());
    await settle();
    act(() => { fireEvent.change(within(screen.getByTestId('pay-item-encashment')).getByRole('combobox'), { target: { value: ENCASH.code } }); });
    act(() => { fireEvent.mouseDown(screen.getByRole('option', { name: new RegExp(ENCASH.code) })); });
    await settle();
    act(() => [...screen.getByTestId('tab-save-bar').querySelectorAll('button')].at(-1)!.click());
    const overtaken = within(screen.getByTestId('pay-item-overtaken'));
    if (name === 'one-alone') {
      await waitFor(() => expect(saveTab).toHaveBeenCalledOnce());
      expect(saveTab.mock.calls[0]![0].cards.map((card) => card.kind)).toEqual(['resignationPayItems']);
      expect(overtaken.queryByText(T.chooseFor.replace('{use}', T.use.overtaken))).toBeNull();
      expect(field('overtaken').textContent).toBe(T.choose);
    } else {
      await overtaken.findByRole('alert');
      expect(saveTab).not.toHaveBeenCalled();
    }
    await settle();
    await drawnOnce();
    await picture('2bea4d8e', `resignation-${name}-${width}`, screen.getByTestId('policy-resignation'));
  });
});
