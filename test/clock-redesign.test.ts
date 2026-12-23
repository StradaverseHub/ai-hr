/**
 * af552c5d legacy display derivations and per-punch site metadata remain covered.
 * r378 replaces the circular control/shared form with mandatory camera review and a single private
 * capture endpoint. Source guards retain double-submit, server-clock, shift-count, device/location and
 * legacy entry-point authority checks against that approved replacement.
 */
import fs from 'node:fs';
import {liveClockSeconds} from '../lib/clock-elapsed';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { eq } from 'drizzle-orm';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { hireEmployee } from '../core/org';
import { attendancePunchesForRange, checkIn, checkOut } from '../core/attendance';
import {
  createClockingLocation,
  setClockingControl,
} from '../core/clocking-location';
import { createLocation } from '../core/location';
import {
  RING_CLASSES,
  completedSessions,
  cumulativeWorkedSeconds,
  elapsedDisplaySeconds,
  formatElapsed,
  latestSessionStart,
  ringState,
  secondsOf,
  type ClockPunch,
} from '../app/attendance/clock/clock-display';

// ─── Pure display derivations ────────────────────────────────────────────────────────────────────────

const IN = (time: string): ClockPunch => ({ time, direction: 'in' });
const OUT = (time: string): ClockPunch => ({ time, direction: 'out' });

describe('ringState — the three-state circle (idle / in / out)', () => {
  it('is grey/idle before the first clock-in of the day', () => {
    expect(ringState([])).toBe('idle');
  });
  it('is red/in while clocked in (action = Clock Out)', () => {
    expect(ringState([IN('09:00')])).toBe('in');
    expect(ringState([IN('09:00'), OUT('12:00'), IN('13:00')])).toBe('in');
  });
  it('is green/out between sessions (action = Clock In)', () => {
    expect(ringState([IN('09:00'), OUT('12:00')])).toBe('out');
  });
});

describe('RING_CLASSES — state-driven gradient drift guard', () => {
  it('keeps the reporter’s color mapping: grey idle, red clocked-in, green clocked-out', () => {
    expect(RING_CLASSES.idle).toMatch(/slate/);
    expect(RING_CLASSES.idle).not.toMatch(/red|emerald/);
    expect(RING_CLASSES.in).toMatch(/red/);
    expect(RING_CLASSES.in).not.toMatch(/emerald|slate/);
    expect(RING_CLASSES.out).toMatch(/emerald/);
    expect(RING_CLASSES.out).not.toMatch(/red-|slate/);
  });
  it('every state carries a gradient, an outer glow ring, and dark-mode variants', () => {
    for (const cls of Object.values(RING_CLASSES)) {
      expect(cls).toContain('bg-gradient-to-br');
      expect(cls).toMatch(/ring-8/);
      expect(cls).toMatch(/shadow-/);
      expect(cls).toMatch(/dark:/);
    }
  });
  it('the three states are visually distinct', () => {
    expect(new Set(Object.values(RING_CLASSES)).size).toBe(3);
  });
});

describe('cumulativeWorkedSeconds — the timer shows cumulative hours worked today', () => {
  it('is zero before the first clock-in', () => {
    expect(cumulativeWorkedSeconds([], secondsOf('10:00'))).toBe(0);
  });
  it('counts an open session from the SERVER clock-in time to the server now', () => {
    // Clocked in at 08:36, server renders at 15:56:29 → 7h20m29s — the screenshot’s counter.
    const s = cumulativeWorkedSeconds([IN('08:36')], secondsOf('15:56:29'));
    expect(s).toBe(7 * 3600 + 20 * 60 + 29);
    expect(formatElapsed(s)).toBe('07h 20m 29s');
  });
  it('a refresh never resets it — the base depends only on server punches + server now', () => {
    const events = [IN('08:36')];
    const atRender = cumulativeWorkedSeconds(events, secondsOf('12:00'));
    const afterRefresh = cumulativeWorkedSeconds(events, secondsOf('12:00'));
    expect(afterRefresh).toBe(atRender);
  });
  it('sums completed pairs and freezes between sessions (lunch pattern)', () => {
    const lunch = [IN('09:00'), OUT('12:00'), IN('13:00'), OUT('15:30')];
    expect(cumulativeWorkedSeconds(lunch, secondsOf('16:00'))).toBe((3 + 2.5) * 3600);
    // Between sessions the server now does not accrue.
    const atLunch = [IN('09:00'), OUT('12:00')];
    expect(cumulativeWorkedSeconds(atLunch, secondsOf('12:45'))).toBe(3 * 3600);
  });
  it('an open second session adds its running span on top of the completed pair', () => {
    const events = [IN('09:00'), OUT('12:00'), IN('13:00')];
    expect(cumulativeWorkedSeconds(events, secondsOf('14:00'))).toBe(4 * 3600);
  });
  it('tolerates stray punches and clamps negatives (cross-midnight open session)', () => {
    expect(cumulativeWorkedSeconds([OUT('09:00')], secondsOf('10:00'))).toBe(0); // stray out
    expect(cumulativeWorkedSeconds([IN('09:00'), IN('09:30'), OUT('10:00')], secondsOf('11:00'))).toBe(3600); // dup in
    expect(cumulativeWorkedSeconds([IN('22:00')], secondsOf('01:00'))).toBe(0); // next-day render clamps
  });
});

describe('elapsedDisplaySeconds — client tick is skew-tolerant and display-only', () => {
  it('adds only the client-clock DELTA while clocked in, so absolute skew cannot shift it', () => {
    const base = 1000;
    // Two clients whose absolute clocks differ by 6 hours see the SAME counter after 5 ticking seconds.
    const onTime = elapsedDisplaySeconds(base, true, 1_000_000, 1_005_000);
    const skewed = elapsedDisplaySeconds(base, true, 21_601_000_000, 21_601_005_000);
    expect(onTime).toBe(base + 5);
    expect(skewed).toBe(onTime);
  });
  it('does not tick while clocked out (frozen at the server base)', () => {
    expect(elapsedDisplaySeconds(500, false, 0, 60_000)).toBe(500);
  });
  it('never runs backwards even if the client clock jumps behind the mount instant', () => {
    expect(elapsedDisplaySeconds(500, true, 10_000, 4_000)).toBe(500);
  });
});

describe('session derivations for the status row', () => {
  it('counts completed in→out pairs for the numbered badge', () => {
    expect(completedSessions([])).toBe(0);
    expect(completedSessions([IN('09:00')])).toBe(0); // open session not yet completed
    expect(completedSessions([IN('09:00'), OUT('12:00')])).toBe(1);
    expect(completedSessions([IN('09:00'), OUT('12:00'), IN('13:00'), OUT('18:00')])).toBe(2);
  });
  it('surfaces the most recent session’s clock-in time', () => {
    expect(latestSessionStart([])).toBeNull();
    expect(latestSessionStart([IN('08:36:00')])).toBe('08:36');
    expect(latestSessionStart([IN('09:00'), OUT('12:00'), IN('13:05')])).toBe('13:05');
  });
});

describe('formatElapsed', () => {
  it('renders the zero-padded h/m/s form', () => {
    expect(formatElapsed(0)).toBe('00h 00m 00s');
    expect(formatElapsed(59)).toBe('00h 00m 59s');
    expect(formatElapsed(3661)).toBe('01h 01m 01s');
    expect(formatElapsed(-5)).toBe('00h 00m 00s'); // defensive clamp
  });
});

// r430 — showShiftSwitch and its describe block are DELETED here, not retired: the function itself was
// already dead code outside this very test (clock-client.tsx inlined the same >1 check rather than calling
// it) before this round removed the Switch link, and the export is now gone from clock-display.ts entirely.

// ─── Source guards on the client island ('use client' — not renderable in a node test) ───────────────

const ISLAND = fs.readFileSync(path.resolve(__dirname, '../app/attendance/clock/clock-client.tsx'), 'utf8');
const BOX = fs.readFileSync(path.resolve(__dirname, '../app/attendance/clock/location-box.tsx'), 'utf8');
const LOG = fs.readFileSync(path.resolve(__dirname, '../app/attendance/clock/today-log.tsx'), 'utf8');
const CAPTURE = fs.readFileSync(path.resolve(__dirname, '../components/attendance-clock-button.tsx'), 'utf8');

describe('clock-client source guards (r430 — Switch removed, always-on buttons, device gate removed, conditional photo)', () => {
  it('both Clock In and Clock Out share the safety gate without clock-state gating, with synchronous duplicate protection', () => {
    // 73490540 — the photo now comes before the direction, so an open camera or a chosen direction no longer blocks;
    // with the camera ON a ready photo is needed, and with geofencing on a position must be on the page.
    expect(ISLAND).toContain("const blocked=!!removing||busy||pending||!synced||!today.locationValid||(today.geofencingRequired&&location.state!=='detected')||(cameraOn&&!(camera.state==='ready'&&photo));");
    expect(ISLAND).not.toContain('today.deviceValid');
    // r430 — neither button is gated by today.clockedIn any more: clocking out with no clock-in first, or
    // clocking in again after a clock-out, are both allowed. `blocked` (removal/busy/pending/sync/geo/photo)
    // is the only reason either button is ever disabled.
    expect(ISLAND).toContain("disabled={blocked} onClick={()=>startClock('in')}");
    expect(ISLAND).toContain("disabled={blocked} onClick={()=>startClock('out')}");
    expect(ISLAND).not.toContain('blocked||today.clockedIn');
    expect(ISLAND).not.toContain('blocked||!today.clockedIn');
    // confirm() does not require a photo (the server owns that rule). Its synchronous ref prevents
    // two handlers entering before React commits busy state; uncertainty also locks new intents.
    expect(ISLAND).toContain('if(inFlight.current)return;');
    expect(ISLAND).toContain('inFlight.current=true;setBusy(true)');
    expect(ISLAND).not.toContain('if(!photo||!action||busy)return');
    expect(ISLAND).toContain('body:command.current.body');
  });
  /** Geofencing off permits an absent fix, but only an actual fix may be described as recorded. 73490540 moved the
   *  words to the location box (location-box.tsx) and the log (today-log.tsx); the behaviour is in board-clock-client. */
  it('distinguishes recorded and unavailable location when geofencing is off, in all six locales', () => {
    expect(BOX).toContain("t(geofencingRequired?'locationBox.geofenceBlocked':'locationBox.geofenceOff')");
    expect(BOX).toContain("t(outside?'locationBox.geofenceOutside':'withinLocation')");
    // Stored evidence is distinct from geofencing policy; missing historical policy stays unknown.
    expect(LOG).toContain("t(`log.noPosition.${c.locationStatus&&c.locationStatus!=='recorded'?c.locationStatus:'unknown'}`)");
    expect(LOG).toContain("c.geofencingRequired!=null?t(c.geofencingRequired?'geofenceEnforced':'geofencingNotRequired'):'—'");
    for (const loc of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
      const m = JSON.parse(fs.readFileSync(path.resolve(__dirname, `../messages/${loc}.json`), 'utf8'));
      expect(m.attendance.clock.geofencingNotRequired, loc).toBeTruthy();
      for (const status of ['unknown','denied','unavailable','timeout','unsupported']) {
        expect(m.attendance.clock.captureLocation[status], `${loc}/${status}`).toBeTruthy();
        expect(m.attendance.clock.log.noPosition[status], `${loc}/log/${status}`).toBeTruthy();
      }
      for (const state of ['denied','unavailable','timeout','unsupported']) for (const part of ['','Title','Help'])
        expect(m.attendance.clock.locationBox[state+part], `${loc}/${state}${part}`).toBeTruthy();
    }
    const READ = fs.readFileSync(path.resolve(__dirname, '../core/attendance-clock-read.ts'), 'utf8');
    expect(READ).toContain('locationValid = result.enforced ? !!result.clockingLocationId : true');
    expect(READ).toContain('let locationValid = !geofencingRequired;');
    expect(READ).toContain('const locationAvailable = !!geo');
    expect(READ).not.toContain('required:true');
  });
  it('the Switch link is GONE entirely — there is no shift-switching control on the client island at all', () => {
    // Not 'shiftOptions'/'registerDeviceAction': this file's own retirement comments name them, so a plain
    // substring check on the whole source would fail on the documentation, not the code. setShiftIdx/
    // showShiftSwitch/switchShift are unambiguous — no comment needs to spell a removed state setter or
    // i18n key to explain what changed.
    for (const needle of ['setShiftIdx', 'showShiftSwitch', "t('switchShift')"]) {
      expect(ISLAND, needle).not.toContain(needle);
    }
  });
  it('anchors the clock and worked duration to authenticated server values plus a monotonic delta', () => {
    expect(ISLAND).toContain("fetch('/api/time',{cache:'no-store'})");
    expect(ISLAND).toContain('Date.parse(clockValue.serverNow)+(end-clockStart)/2');
    expect(ISLAND).toContain('base.current.server+performance.now()-base.current.mono');
    expect(ISLAND).toContain("import {liveClockSeconds} from '@/lib/clock-elapsed'");
    expect(ISLAND).toContain('liveClockSeconds(today,now??Date.parse(today.serverNow))');
    const snapshot={serverNow:'2026-01-01T00:00:00Z',openSince:'2026-01-01T00:00:00Z',clockedIn:true,workedSeconds:300};
    const baseline=Date.parse(snapshot.serverNow);
    expect(liveClockSeconds(snapshot,baseline+90000)).toBe(390);
    expect(liveClockSeconds(snapshot,baseline-30000)).toBe(300);
    expect(liveClockSeconds({...snapshot,clockedIn:false},baseline+90000)).toBe(300);
    expect(ISLAND).not.toContain('Date.now()');
  });
  it('renders separate accessible green IN and red OUT controls, both always clickable', () => {
    expect(ISLAND).toContain("onClick={()=>startClock('in')}");
    expect(ISLAND).toContain("onClick={()=>startClock('out')}");
    expect(ISLAND).toContain('bg-[#12795A]');
    expect(ISLAND).toContain('bg-[#B3402A]');
    expect(ISLAND).toContain('min-h-14');
    expect(ISLAND).toContain('disabled:opacity-[.35]');
  });
  // r430 — was "keeps one mandatory photo/device/location writer": the device half of that claim is now
  // false by design (DELETED, not kept) and the photo half is now CONDITIONAL, not mandatory. Split into
  // two guards so each makes one true claim rather than one that silently went half-wrong.
  it('removes the registered-device badge, Register card and device-token plumbing entirely', () => {
    // Not 'registerDeviceAction': this file's own retirement comment names it (see the header note).
    for (const needle of [
      'getStoredDeviceToken(',
      'storeDeviceToken(',
      'suggestDeviceLabel(',
      'today.deviceValid',
      "t('deviceRegisteredHint')",
      "t('registerDevice')",
    ]) {
      expect(ISLAND, needle).not.toContain(needle);
    }
    expect(ISLAND).not.toMatch(/\bimport\s*\{\s*registerDeviceAction/);
  });
  it('runs a conditional photo flow from the employee’s own attendancePhotoSetting — required/optional/not_required, never decided client-side', () => {
    expect(ISLAND).toContain('today.attendancePhotoSetting');
    expect(ISLAND).toContain("setting==='required'");
    expect(ISLAND).toContain("setting==='not_required'");
    // 73490540 — Optional is an On/Off choice made before clocking; Skip Photo is gone from this page.
    expect(ISLAND).toContain("const cameraOn=setting==='required'||setting==='optional'&&wanted;");
    expect(ISLAND).not.toContain("t('skipPhoto')");
    // The photo FormData field is set only when a photo exists — never unconditional any more.
    expect(ISLAND).toContain("if(photo)body.set('photo',photo,'attendance.jpg')");
  });
  it('keeps the geolocation capture and the one private clock endpoint; legacy self-service entry points stay dead redirects', () => {
    expect(ISLAND).toContain('navigator.geolocation.getCurrentPosition');
    expect(ISLAND).toContain("navigator.mediaDevices.getUserMedia({video:{facingMode:'user'},audio:false})");
    expect(ISLAND).toContain("fetch('/api/attendance/clock',{method:'POST'");
    expect(ISLAND).toContain('stream.current?.getTracks().forEach(track=>track.stop())');
    for (const [file, names] of [
      ['../app/me/actions.ts', ['myCheckIn', 'myCheckOut']],
      ['../app/attendance/clock/actions.ts', ['clockInAction', 'clockOutAction']],
    ] as const) {
      const source = fs.readFileSync(path.resolve(__dirname, file), 'utf8');
      for (const name of names) {
        const body = source.slice(source.indexOf(`export async function ${name}`)).split('\n}')[0];
        expect(body).toContain('await getSession()');
        expect(body).toContain("redirect('/attendance/clock')");
        expect(body).not.toMatch(/await check(?:In|Out)\(/);
      }
    }
    // The existing /me wrapper remains a legacy entry point, never an independent photo writer.
    expect(CAPTURE).toContain('export function AttendanceClockButton');
    expect(CAPTURE).not.toContain('/api/attendance/clock');
  });
});

// ─── i18n — the new keys exist in all six locales ────────────────────────────────────────────────────

describe('i18n keys (attendance.clock)', () => {
  const KEYS = ['switchShift', 'shiftEndsAt', 'clockedInAt', 'sessionsToday', 'locationUnknown'];
  for (const locale of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
    it(`${locale}.json carries the redesign keys`, () => {
      const messages = JSON.parse(
        fs.readFileSync(path.resolve(__dirname, `../messages/${locale}.json`), 'utf8'),
      );
      const clock = messages.attendance?.clock ?? {};
      for (const key of KEYS) {
        expect(clock[key], `${locale}: attendance.clock.${key}`).toBeTypeOf('string');
      }
      expect(clock.shiftEndsAt).toContain('{time}');
      expect(clock.clockedInAt).toContain('{time}');
      expect(clock.sessionsToday).toContain('{count');
    });
    // 73490540 — an instruction names the button exactly as the button names itself, and nothing on this page offers to
    // skip a photo any more. (skipPhoto and photoOptionalPrompt remain for the mobile preview only.)
    it(`${locale}.json names the real buttons and no longer offers to skip a photo`, () => {
      const clock = JSON.parse(fs.readFileSync(path.resolve(__dirname, `../messages/${locale}.json`), 'utf8')).attendance.clock;
      const names = (text: string, button: string) => expect(text.toLocaleLowerCase(), text).toContain(button.toLocaleLowerCase());
      for (const key of ['cameraDenied', 'cameraUnavailable', 'cameraBusy']) names(clock[key], clock.retryCamera);
      for (const key of ['deniedHelp', 'unavailableHelp', 'timeoutHelp', 'geofenceOutside']) names(clock.locationBox[key], clock.locationBox.checkAgain);
      for (const button of [clock.clockIn, clock.clockOut]) names(clock.camera.hintReady, button);
      for (const text of [clock.camera.openWebClocking, clock.camera.blocked, clock.locationBox.unsupportedHelp]) names(text, clock.title);
      const skip = { en: 'skip', ms: 'langkau', ta: 'தவிர்', th: 'ข้าม', vi: 'bỏ qua', zh: '跳过' }[locale]!;
      expect(clock.skipPhoto.toLocaleLowerCase(), 'the word this check looks for is the right one').toContain(skip);
      const { skipPhoto: _skipPhoto, photoOptionalPrompt: _photoOptionalPrompt, ...page } = clock;
      expect(JSON.stringify(page).toLocaleLowerCase()).not.toContain(skip);
    });
  }
});

// ─── attendancePunchesForRange now carries the matched site + coordinates (integration) ──────────────

let b: Base;
const uniqEmail = () => `clockui_${randomUUID().slice(0, 8)}@t.local`;
// ADR-0144: an enforced punch must report its uncertainty (distance + accuracy <= radius); 0 m, as clocking-geofence uses.
const HQ = { lat: 3.139, lng: 101.6869, accuracy: 0 };
const MON = '2026-07-06';

beforeAll(async () => {
  await migrateTestDb();
});
afterAll(async () => {
  await closeAll();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});

const hire = () =>
  hireEmployee(adminCtx(b), {
    person: { fullName: 'Clock UI Emp', primaryEmail: uniqEmail() },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });

describe('attendancePunchesForRange — per-punch matched site + coordinates (af552c5d)', () => {
  it('carries the geofence-matched clocking-location name and captured coordinates on each punch', async () => {
    const a = adminCtx(b);
    const { employmentId } = await hire();
    // 1fff489c — a clocking point now REQUIRES its own radius and a link to a `location` in the same
    // company. Neither is what this test is about; both are supplied so the punch path still runs.
    const { id: locationId } = await createLocation(a, { companyId: b.companyId, code: 'MCH', name: 'Menara Chin Hin' });
    const { id: site } = await createClockingLocation(a, {
      name: 'MENARA CHIN HIN',
      lat: HQ.lat,
      lng: HQ.lng,
      radiusM: 500,
      locationId,
      companyIds: [b.companyId],
    });
    await setClockingControl(a, { employmentId, enabled: true, clockingLocationIds: [site] });

    await checkIn(a, { employmentId, date: MON, time: '08:36', geo: HQ });
    await checkOut(a, { employmentId, date: MON, time: '12:00', geo: HQ });

    const [dayRow] = await owner.db
      .select({ id: schema.attendance.id })
      .from(schema.attendance)
      .where(eq(schema.attendance.employmentId, employmentId));
    const trail = (await attendancePunchesForRange(a, employmentId, MON, MON)).get(dayRow.id)!;
    expect(trail).toHaveLength(2);
    for (const punch of trail) {
      expect(punch.locationName).toBe('MENARA CHIN HIN');
      expect(punch.lat).toBeCloseTo(HQ.lat, 6);
      expect(punch.lng).toBeCloseTo(HQ.lng, 6);
    }
    // The pure derivations consume this trail directly (page → island contract).
    expect(ringState(trail.map((p) => ({ time: p.punchAt, direction: p.direction })))).toBe('out');
    expect(completedSessions(trail.map((p) => ({ time: p.punchAt, direction: p.direction })))).toBe(1);
  });

  it('leaves site + coordinates null when geofencing is off and no geo was sent (unchanged behaviour)', async () => {
    const a = adminCtx(b);
    const { employmentId } = await hire();
    await checkIn(a, { employmentId, date: MON, time: '09:00' });

    const [dayRow] = await owner.db
      .select({ id: schema.attendance.id })
      .from(schema.attendance)
      .where(eq(schema.attendance.employmentId, employmentId));
    const trail = (await attendancePunchesForRange(a, employmentId, MON, MON)).get(dayRow.id)!;
    expect(trail).toHaveLength(1);
    expect(trail[0].locationName).toBeNull();
    expect(trail[0].lat).toBeNull();
    expect(trail[0].lng).toBeNull();
  });
});
