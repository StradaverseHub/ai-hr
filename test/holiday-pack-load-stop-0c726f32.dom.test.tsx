/**
 * Board 0c726f32 — what the Holidays page shows while the person's own Malaysia holiday load is queued or working
 * (app/admin/holidays/holiday-pack-job-progress.tsx): never "step 0 of 0", "waiting" while the worker is retrying, and
 * Stop, which stays "requested" until the worker honours it and is not offered once the load is finishing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';

const mocks = vi.hoisted(() => ({ stop: vi.fn(), router: { replace: vi.fn(), refresh: vi.fn(), push: vi.fn() } }));
vi.mock('../app/admin/holidays/pack-load-actions', () => ({ stopHolidayPackLoadAction: mocks.stop }));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));

import { HolidayPackJobProgress, type HolidayPackJobView } from '../app/admin/holidays/holiday-pack-job-progress';

const t = en.admin.holidays.packLoad;
const base: HolidayPackJobView = { id: '11111111-1111-4111-8111-111111111111', state: 'running', stepsDone: 3, stepsTotal: 9, waiting: false, stopRequested: false };
const show = (over: Partial<HolidayPackJobView> = {}) =>
  render(<NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur"><HolidayPackJobProgress job={{ ...base, ...over }} /></NextIntlClientProvider>);
const status = () => screen.getByRole('status').textContent;
const stopButton = () => screen.queryByRole('button', { name: t.stop });

beforeEach(() => { mocks.stop.mockReset(); mocks.router.replace.mockReset(); mocks.router.refresh.mockReset(); });
afterEach(cleanup);

describe('0c726f32: the running holiday load', () => {
  it('never shows "step 0 of 0" before its steps exist', () => {
    for (const [state, text] of [['queued', t.jobQueued], ['preparing', t.jobPreparing]] as const) {
      const { container } = show({ state, stepsDone: 0, stepsTotal: 0 });
      expect(status()).toBe(text);
      expect(container.textContent).not.toMatch(/0 of 0/);
      expect(stopButton()).not.toBeNull();
      cleanup();
    }
  });

  it('shows the steps once they exist', () => {
    show();
    expect(status()).toBe('Loading holidays in the background: step 3 of 9.');
    expect(screen.getByText(t.stopHint)).toBeTruthy();
  });

  it('says it is waiting and will try again by itself while the worker is retrying', () => {
    const { container } = show({ state: 'preparing', stepsDone: 0, stepsTotal: 0, waiting: true });
    expect(status()).toBe('The holiday load is waiting because the system is busy. It will try again by itself.');
    expect(container.textContent).not.toMatch(/0 of 0/);
    expect(stopButton()).not.toBeNull();
    cleanup();
    show({ waiting: true });
    expect(status()).toBe(t.jobWaiting);
    expect(screen.getByText('3 of 9 steps done.')).toBeTruthy();
  });

  it('keeps showing the stop request until the worker honours it, and offers no second one', () => {
    show({ stopRequested: true, waiting: true });
    expect(status()).toBe(t.jobStopRequested);
    expect(stopButton()).toBeNull();
    expect(screen.getByText(t.stopHint)).toBeTruthy();
  });

  it('offers no Stop while finishing, even when a stop was requested just before', () => {
    show({ state: 'finalizing', stopRequested: true });
    expect(status()).toBe(t.jobFinishing);
    expect(stopButton()).toBeNull();
    expect(screen.queryByText(t.stopHint)).toBeNull();
  });

  it('asks to stop this load and draws the page again below the frame', async () => {
    mocks.stop.mockResolvedValue({ ok: true });
    show();
    await userEvent.setup().click(stopButton()!);
    expect(mocks.stop).toHaveBeenCalledExactlyOnceWith(base.id);
    await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledTimes(1));
    expect(mocks.router.refresh).not.toHaveBeenCalled();
  });

  it.each([['tooLate', t.stopTooLate], ['unavailable', t.stopUnavailable]] as const)('explains a %s refusal', async (code, text) => {
    mocks.stop.mockResolvedValue({ ok: false, code, error: '' });
    show();
    await userEvent.setup().click(stopButton()!);
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('has the waiting and stop text in every language', () => {
    const keys = ['jobQueued', 'jobPreparing', 'jobWaiting', 'jobFinishing', 'jobStopRequested', 'stop', 'stopHint', 'stoppedKept', 'stoppedNone'] as const;
    for (const [locale, messages] of Object.entries({ ms, ta, th, vi: vi_, zh })) {
      const own = (messages as typeof en).admin.holidays.packLoad;
      for (const key of keys) {
        expect(own[key], `${locale} ${key}`).toBeTruthy();
        expect(own[key], `${locale} ${key} is translated`).not.toBe(t[key]);
      }
    }
  });
});
