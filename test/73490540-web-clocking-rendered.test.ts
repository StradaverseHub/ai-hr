/**
 * Board 73490540 — Web Clocking RENDERED in a real browser against the real page (Turbopack preview, test database,
 * fictional employees, a fake camera). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR (the focused evidence artifact).
 *
 *   · The location box fills in by itself, and each state (checking, detected, permission off, no GPS, too slow) keeps
 *     the box, the camera card, the clock buttons and the log exactly where they were.
 *   · Optional camera: off, on, photo ready, saved. Same places in every state. The photo reaches the stored record.
 *   · Required camera with geofencing on: locked on, and both buttons held outside the assigned location.
 *   · The camera opens after an in-app link to this page, which arrives with the earlier page's camera refusal.
 *   · Desktop and phone, light and dark, with no sideways scrolling.
 */
import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { desc, eq } from 'drizzle-orm';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase } from './harness';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { createClockingLocation, setAttendancePhotoSetting, setClockingControl } from '../core/clocking-location';
import { captureEmployeeClock } from '../core/attendance-clock';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import en from '../messages/en.json';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const clock = en.attendance.clock;
const OFFICE = { lat: 3.04467, lng: 101.44562 };
const north = (metres: number) => ({ latitude: OFFICE.lat + metres / 111_194.93, longitude: OFFICE.lng, accuracy: 18 });
let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '73490540 rendered cleanup failed');
}, 30000);

/** The browser's own answer unless a test asks for a failure (1 permission off, 2 no GPS, 3 too slow) or a wait. */
function geolocationSwitch() {
  type Mode = 'real' | 'wait' | 1 | 2 | 3;
  const state = window as unknown as { geoMode: Mode; geoAnswer?: () => void };
  state.geoMode = 'real';
  const real = Geolocation.prototype.getCurrentPosition;
  Geolocation.prototype.getCurrentPosition = function (ok, fail, options) {
    if (state.geoMode === 'wait') state.geoAnswer = () => real.call(this, ok, fail, options);
    else if (typeof state.geoMode === 'number') fail?.({ code: state.geoMode } as GeolocationPositionError);
    else real.call(this, ok, fail, options);
  };
}
const setGeo = (page: Page, mode: 'real' | 'wait' | 1 | 2 | 3) => page.evaluate((m) => { (window as unknown as { geoMode: unknown }).geoMode = m; }, mode);

/** Place, from the page's own heading, and size of what must not move while the location or the camera changes. The page
 *  scrolls inside the shell, so a distance from the window would also change when a click scrolls. */
const places = (page: Page) =>
  page.evaluate((words) => {
    const find = {
      locationBox: document.querySelector('[data-location-state]'),
      cameraCard: document.querySelector('[data-camera-state]'),
      cameraSwitch: document.querySelector('[role="switch"]'),
      clockIn: [...document.querySelectorAll('button')].find((b) => b.textContent === words.clockIn),
      clockOut: [...document.querySelectorAll('button')].find((b) => b.textContent === words.clockOut),
      log: [...document.querySelectorAll('h2')].find((h) => h.textContent === words.todayLog),
    };
    const heading = document.querySelector('main h1')!.getBoundingClientRect();
    return Object.fromEntries(Object.entries(find).map(([name, el]) => {
      if (!el) return [name, 'missing'];
      const r = el.getBoundingClientRect();
      return [name, [r.left - heading.left, r.top - heading.top, r.width, r.height].map((n) => Math.round(n)).join(',')];
    }));
  }, { clockIn: clock.clockIn, clockOut: clock.clockOut, todayLog: clock.todayLog });
const sidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

it('draws the location box, the camera choice and the log, and holds still while they change', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-73490540-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase(), admin = adminCtx(b);
  const office = await createClockingLocation(admin, { name: 'Fictional Office, Klang', lat: OFFICE.lat, lng: OFFICE.lng, radiusM: 150, companyIds: [b.companyId] });
  const person = async (fullName: string, setting: 'optional' | 'required', geofenced: boolean) => {
    const hired = await hireEmployee(admin, { person: { fullName, primaryEmail: randomUUID() + '@fixture.invalid' }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01' });
    const userId = await createAppUser(b.tenantId, hired.personId, 'employee');
    await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, userId));
    if (geofenced) await setClockingControl(admin, { employmentId: hired.employmentId, enabled: true, clockingLocationIds: [office.id] });
    await setAttendancePhotoSetting(admin, { employmentId: hired.employmentId, setting });
    const ctx: SessionContext = { tenantId: b.tenantId, userId, personId: hired.personId, roles: ['employee'], entitlements: harnessSnapshot(b.tenantId), grants: [{ role: 'employee', companyId: null }] };
    return { ...hired, userId, ctx };
  };
  // One person for each screen size, so both start from the same log.
  const optional = [await person('Fictional Optional Photo', 'optional', false), await person('Fictional Optional Photo Phone', 'optional', false)], required = await person('Fictional Required Photo', 'required', true);
  // Earlier today: inside the office, 420 m from it, with location permission off, and 7 km away.
  for (const [action, position] of [['in', north(10)], ['out', north(420)], ['in', null], ['out', north(7_000)]] as const) {
    for (const { ctx } of optional) await captureEmployeeClock(ctx, { action, requestId: randomUUID(), lat: position?.latitude ?? null, lng: position?.longitude ?? null, accuracy: position?.accuracy ?? null, locationStatus: position ? 'recorded' : 'denied' });
    await delay(1100);
  }

  const origin = 'http://127.0.0.1:3192', address = origin + '/attendance/clock';
  preview = new OwnedVisualPreview(origin, join(evidence, '73490540-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  await preview.start();
  const checks: Record<string, unknown> = {};
  const DESKTOP = { width: 1440, height: 1200 }, PHONE = { width: 390, height: 844 };
  const contexts: BrowserContext[] = [];
  async function open(userId: string, viewport: { width: number; height: number }, theme: 'light' | 'dark', metres: number) {
    const context = await browser!.newContext({ viewport, colorScheme: theme, geolocation: north(metres), permissions: ['geolocation', 'camera'], timezoneId: 'Asia/Kuala_Lumpur' });
    contexts.push(context);
    await context.addCookies([{ name: 'dev_user', value: userId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
    await context.addInitScript((t) => { try { localStorage.setItem('theme', t); } catch { /* blank page */ } }, theme);
    await context.addInitScript(geolocationSwitch);
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    return page;
  }
  const located = (page: Page, state: string) => page.locator(`[data-location-state="${state}"]`).waitFor();
  const camera = (page: Page, state: string) => page.locator(`[data-camera-state="${state}"]`).waitFor();
  const clockIn = (page: Page) => page.getByRole('button', { name: clock.clockIn, exact: true });
  const ready = (page: Page) => page.waitForFunction((word) => [...document.querySelectorAll('button')].some((el) => el.textContent === word && !el.disabled), clock.clockIn);
  async function shot(page: Page, name: string) {
    // The page scrolls inside the shell: a picture of all of it needs a window as tall as the page.
    const size = page.viewportSize()!;
    const hidden = await page.evaluate(() => {
      let more = 0;
      for (let el: Element | null = document.querySelector('main'); el; el = el.parentElement) more = Math.max(more, el.scrollHeight - el.clientHeight);
      return more;
    });
    if (hidden > 0) await page.setViewportSize({ ...size, height: size.height + hidden });
    await page.screenshot({ path: join(evidence, `73490540-${name}.png`) });
    if (hidden > 0) await page.setViewportSize(size);
  }
  async function clean(page: Page, label: string) {
    expect(await page.locator('main').innerText(), label).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|\[\[|attendance\.clock\./);
    expect(await sidewaysScroll(page), `${label}: sideways scroll`).toBeLessThanOrEqual(0);
  }

  // ── Optional camera, 320 m from the office, geofencing off ──
  for (const [subject, name, viewport, theme] of [[optional[0], 'desktop-light', DESKTOP, 'light'], [optional[1], 'phone-dark', PHONE, 'dark']] as const) {
    const latest = async () => (await owner.db.select().from(s.attendanceClockCapture).where(eq(s.attendanceClockCapture.employmentId, subject.employmentId)).orderBy(desc(s.attendanceClockCapture.serverRecordedAt)).limit(1))[0];
    const page = await open(subject.userId, viewport, theme, 323);
    expect((await page.goto(address, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status()).toBe(200);
    await located(page, 'detected'); await ready(page);
    await page.getByText('About 320 m from Fictional Office, Klang').first().waitFor();
    await clean(page, name);
    const still = await places(page);
    expect(Object.values(still)).not.toContain('missing');
    await camera(page, 'off'); await shot(page, `${name}-optional-off`);

    // Each location state keeps every place, and with geofencing off none of them holds the buttons.
    const again = page.getByRole('button', { name: clock.locationBox.checkAgain, exact: true });
    for (const [mode, state] of [[1, 'denied'], [2, 'unavailable'], [3, 'timeout']] as const) {
      await setGeo(page, mode); await again.click(); await located(page, state); await ready(page);
      await page.getByText(clock.locationBox.geofenceOff).waitFor();
      await shot(page, `${name}-location-${state}`);
      expect(await places(page), `${name}: ${state}`).toEqual(still);
    }
    await setGeo(page, 'wait'); await again.click(); await located(page, 'checking'); await ready(page);
    expect(await places(page), `${name}: checking`).toEqual(still);
    await setGeo(page, 'real'); await page.evaluate(() => (window as unknown as { geoAnswer: () => void }).geoAnswer()); await located(page, 'detected');
    expect(await places(page), `${name}: detected again`).toEqual(still);

    // Camera on, photo, then the clocking.
    await page.getByRole('switch', { name: clock.camera.label }).click(); await camera(page, 'live');
    await page.waitForFunction(() => (document.querySelector('video')?.videoWidth ?? 0) > 0);
    expect(await clockIn(page).isDisabled(), `${name}: camera on without a photo`).toBe(true);
    await shot(page, `${name}-optional-live`);
    expect(await places(page), `${name}: camera live`).toEqual(still);
    await page.getByRole('button', { name: clock.takePhoto, exact: true }).click(); await camera(page, 'ready'); await ready(page);
    await shot(page, `${name}-optional-ready`);
    expect(await places(page), `${name}: photo ready`).toEqual(still);
    expect(await page.evaluate(() => document.querySelector('video')), 'the camera is closed once the photo is taken').toBeNull();
    const before = await latest();
    await clockIn(page).click();
    await camera(page, 'paused'); await page.getByText(clock.camera.pausedSaved).waitFor();
    const first = await latest();
    expect([first.id === before.id, first.direction]).toEqual([false, 'in']);
    expect(await places(page), `${name}: clocked in`).toEqual(still);
    // The next clocking needs its own photo: the camera opens again only when asked.
    await page.getByRole('button', { name: clock.camera.turnOn, exact: true }).click(); await camera(page, 'live');
    await page.waitForFunction(() => (document.querySelector('video')?.videoWidth ?? 0) > 0);
    await page.getByRole('button', { name: clock.takePhoto, exact: true }).click(); await camera(page, 'ready'); await ready(page);
    await page.getByRole('button', { name: clock.clockOut, exact: true }).click();
    await camera(page, 'paused'); await page.getByText(clock.camera.pausedSaved).waitFor();
    const saved = await latest();
    expect([saved.id === first.id, saved.direction]).toEqual([false, 'out']);
    expect(saved.photoDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(saved).toMatchObject({ locationCaptureStatus: 'recorded', clockingLocationId: null, geofencingRequired: false });
    expect(saved.lat).toBeCloseTo(north(323).latitude, 6);
    const thumbnails = page.getByRole('button', { name: clock.openPhoto });
    await thumbnails.last().waitFor(); expect(await thumbnails.count()).toBe(2);
    await page.waitForFunction((label) => [...document.querySelectorAll<HTMLImageElement>(`button[aria-label="${label}"] img`)].every((img) => img.complete && img.naturalWidth > 0), clock.openPhoto);
    const log = page.getByRole('table', { name: clock.todayLog });
    expect(await log.getByRole('row').count(), 'heading and six clockings').toBe(7);
    for (const text of ['Fictional Office, Klang', 'About 420 m from Fictional Office, Klang', clock.log.noPosition.denied, clock.locationBox.nameUnavailable])
      expect(await log.getByText(text, { exact: true }).count(), text).toBe(1);
    if (viewport === DESKTOP) {
      const left = (cell: ReturnType<Page['locator']>) => cell.evaluate((el) => { const range = document.createRange(); range.selectNodeContents(el); return Math.round(range.getBoundingClientRect().left); });
      expect(await left(log.getByRole('row').nth(1).getByRole('cell').nth(3)), 'the latitude starts under its heading').toBe(await left(log.getByRole('columnheader').nth(3)));
    }
    await clean(page, name + ' saved'); await shot(page, `${name}-saved`);
    expect(await places(page), `${name}: saved`).toEqual(still);

    // The choice is remembered on this device.
    await page.reload({ waitUntil: 'domcontentloaded' }); await camera(page, 'live');
    expect(await page.getByRole('switch', { name: clock.camera.label }).getAttribute('aria-checked')).toBe('true');
    await page.getByRole('switch', { name: clock.camera.label }).click(); await camera(page, 'off'); await ready(page);
    checks[name] = still;
  }

  // ── Required camera, geofencing on: outside, then inside ──
  for (const [name, viewport, theme] of [['desktop-dark', DESKTOP, 'dark'], ['phone-light', PHONE, 'light']] as const) {
    const page = await open(required.userId, viewport, theme, 900);
    await page.goto(address, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await located(page, 'detected'); await camera(page, 'live');
    await page.getByRole('alert').getByText(clock.outsideLocation).waitFor();
    const lock = page.getByRole('switch', { name: clock.camera.label });
    expect([await lock.getAttribute('aria-checked'), await lock.isDisabled()]).toEqual(['true', true]);
    await page.waitForFunction(() => (document.querySelector('video')?.videoWidth ?? 0) > 0);
    await page.getByRole('button', { name: clock.takePhoto, exact: true }).click(); await camera(page, 'ready');
    expect(await clockIn(page).isDisabled(), 'outside the assigned location').toBe(true);
    await clean(page, name); await shot(page, `${name}-required-outside`);
    const still = await places(page);
    await page.context().setGeolocation(north(20));
    await page.getByRole('button', { name: clock.locationBox.checkAgain, exact: true }).click();
    await page.getByText(clock.withinLocation).waitFor(); await ready(page);
    await shot(page, `${name}-required-inside`);
    expect(await places(page), `${name}: inside`).toEqual(still);
    await setGeo(page, 1); await page.getByRole('button', { name: clock.locationBox.checkAgain, exact: true }).click(); await located(page, 'denied');
    await page.getByRole('alert').getByText(clock.locationBox.geofenceBlocked).waitFor(); expect(await clockIn(page).isDisabled()).toBe(true);
    await shot(page, `${name}-required-denied`);
    expect(await places(page), `${name}: denied`).toEqual(still);
    checks[name] = still;
  }

  // ── Reached by an in-app link: the first page's header refuses the camera until this address is loaded itself ──
  const page = await open(required.userId, DESKTOP, 'light', 20);
  await page.goto(origin + '/attendance/my-records', { waitUntil: 'load', timeout: 180000 });
  const allowed = () => page.evaluate(() => (document as unknown as { featurePolicy: { allowsFeature(f: string): boolean } }).featurePolicy.allowsFeature('camera'));
  checks.cameraAllowedOnOtherPage = await allowed();
  expect(checks.cameraAllowedOnOtherPage).toBe(false);
  // Only a page that is running moves by an in-app link; before that, Next falls back to loading the address in full.
  await page.waitForFunction(() => !!(window as unknown as { next?: { router?: unknown } }).next?.router && Object.keys(document.querySelector('main h1') ?? {}).some((key) => key.startsWith('__reactFiber')));
  await delay(1500);
  await page.evaluate(() => (window as unknown as { next: { router: { push(href: string): void } } }).next.router.push('/attendance/clock'));
  await page.waitForURL('**/attendance/clock'); await camera(page, 'live');
  checks.cameraAllowedAfterInAppLink = await allowed();
  checks.arrivedBy = await page.evaluate(() => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).type);
  expect([checks.cameraAllowedAfterInAppLink, checks.arrivedBy]).toEqual([true, 'reload']);
  await shot(page, 'desktop-light-required-live');

  expect(await owner.db.select().from(s.attendanceClockCapture).where(eq(s.attendanceClockCapture.employmentId, required.employmentId))).toHaveLength(0);
  for (const context of contexts) await context.close();
  await preview.stop();
  writeFileSync(join(evidence, '73490540-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, complete: true, checks }, null, 2));
}, 900_000);
