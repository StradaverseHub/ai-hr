/** Board 2bea4d8e, owner decision D5 — leave given per event is applied for on the web. The phone has no field for the date of the event,
 * so it says where to apply and never asks for a date; before, the refusal was an error without a reason. Through the real route
 * handlers, with only the bearer session injected: the two ways the phone sends leave are the preview and the request.
 *  - the request is refused with one sentence the app shows as it is, in the caller's language, and nothing is written;
 *  - the preview says the same before anything is sent;
 *  - so does an application that too little notice turns into leave given per event; one turned into other leave is sent as always;
 *  - every other leave type is previewed and sent as it was.
 * What the app does with it is in test/mobile-native-journey-screens.dom.test.tsx. Fictional people only. */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { LeavePreviewResponse, LeaveResult } from '../lib/mobile-api/contract';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import { bookableWeekdays } from './helpers/leave-year-days';
import { sickReplacesAnnualFixture, type SickReplacesAnnualFixture } from './helpers/sick-replaces-annual-fixture';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';

let caller: SessionContext;
vi.mock('../lib/session', async (original) => ({ ...(await original<typeof import('../lib/session')>()), getMobileSession: async () => caller }));
const requests = await import('../app/api/mobile/v1/leave-requests/route');
const previews = await import('../app/api/mobile/v1/leave-preview/route');

let f: SickReplacesAnnualFixture;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); f = await sickReplacesAnnualFixture(); caller = f.employee.ctx; });
afterAll(closeAll);

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh } as const;
type Language = keyof typeof CATALOGUES;
const [DAY] = bookableWeekdays(1);
const AT = 'https://hr.example.com/api/mobile/v1';
const SENTENCE = 'Marriage Leave is given per event. Apply for it on the web, where you can enter the date of the event.';
const command = (leaveTypeId: string) => ({ requestId: randomUUID(), leaveTypeId, startDate: DAY, endDate: DAY, durationType: 'full_day', reason: 'Fictional reason' });

async function send(leaveTypeId: string, language: Language = 'en') {
  const body = new FormData();
  body.set('command', JSON.stringify(command(leaveTypeId)));
  const answer = await requests.POST(new Request(`${AT}/leave-requests`, { method: 'POST', headers: { 'accept-language': language }, body }));
  const json = await answer.json() as Record<string, unknown>;
  expect(LeaveResult.safeParse(json).success, 'the published contract').toBe(true);
  return { status: answer.status, ...json };
}
async function preview(leaveTypeId: string, language: Language = 'en') {
  const answer = await previews.POST(new Request(`${AT}/leave-preview`, { method: 'POST', headers: { 'content-type': 'application/json', 'accept-language': language }, body: JSON.stringify(command(leaveTypeId)) }));
  expect(answer.status).toBe(200);
  return LeavePreviewResponse.parse(await answer.json());
}
const refused = (message: string) => ({ status: 200, outcome: 'refused', code: 'leave_refused', message });
/** What is on record of the employee's leave, and the receipts of what the phone sent. */
const written = async () => ({
  ...(await f.rowsOf()),
  receipts: await owner.db.select({ id: schema.domainEvent.id }).from(schema.domainEvent).where(and(eq(schema.domainEvent.tenantId, f.b.tenantId), eq(schema.domainEvent.aggregateType, 'mobile-leave-command'))),
});
const perEvent = (over: Parameters<typeof f.addType>[0] | object = {}) =>
  f.addType({ code: 'WED', name: 'Marriage Leave', role: 'marriage', yearCycleOverride: 'event', eventDaysPerEvent: '3', ...over });
/** Too little notice, always: no day of the leave year is 400 days away. */
const shortNotice = (target: string | null) => ({ minAdvanceDays: 400, overrideRules: [{ trigger: 'advance_notice_not_met' as const, action: 'convert_to_emergency' as const, enabled: true, ...(target ? { targetLeaveTypeId: target } : {}) }] });

describe('leave given per event', () => {
  it('is refused when it is sent, with where to apply, and nothing is written', async () => {
    const id = await perEvent(), before = await written();
    expect(await send(id)).toEqual(refused(SENTENCE));
    expect(await written()).toEqual(before);
  });

  it('is said before it is sent, with the same sentence', async () => {
    const id = await perEvent(), before = await written();
    expect(await preview(id)).toMatchObject({ refused: SENTENCE, overrides: [] });
    expect(await written()).toEqual(before);
  });

  it.each(Object.keys(CATALOGUES) as Language[])('%s: both in the caller\'s language, with the leave type\'s own name there', async (language) => {
    const id = await perEvent({ i18n: { ms: { name: 'Cuti Perkahwinan' }, zh: { name: '婚假' } } });
    const typeName = language === 'ms' ? 'Cuti Perkahwinan' : language === 'zh' ? '婚假' : 'Marriage Leave';
    const sentence = CATALOGUES[language].leave.errors.eventApplyOnWeb.replace('{typeName}', typeName);
    expect(sentence).toContain(typeName);
    expect(await send(id, language)).toEqual(refused(sentence));
    expect((await preview(id, language)).refused).toBe(sentence);
    // The web's own sentence asks for a date the phone has no field for.
    expect(sentence).not.toBe(CATALOGUES[language].leave.errors.eventDateRequired?.replace('{typeName}', typeName));
  });

  it.each(['maternity', 'paternity'] as const)('%s leave on the event cycle is answered the same', async (role) => {
    const name = role === 'maternity' ? 'Maternity Leave' : 'Paternity Leave';
    const id = await perEvent({ code: role === 'maternity' ? 'ML' : 'PL', name, role });
    const sentence = SENTENCE.replace('Marriage Leave', name);
    expect(await send(id)).toEqual(refused(sentence));
    expect((await preview(id)).refused).toBe(sentence);
  });
});

describe('an application that too little notice makes another leave type', () => {
  it('into leave given per event: refused, and it names what the application would have become', async () => {
    const target = await perEvent();
    const id = await f.addType({ code: 'FAMILY', name: 'Fictional Family Leave', allowNegativeBalance: true, ...shortNotice(target) }), before = await written();
    const sentence = `The minimum advance notice is not met, so this application would be submitted as Marriage Leave. It was not sent. ${SENTENCE}`;
    expect(await send(id)).toEqual(refused(sentence));
    expect((await preview(id)).refused).toBe(sentence);
    expect(await written()).toEqual(before);
  });

  it('out of leave given per event, into Emergency Leave: no event, so it is sent as always', async () => {
    const emergency = await f.addType({ code: 'EMERGENCY', name: 'Emergency Leave', role: 'emergency', balanceSourceTypeId: f.b.annualLeaveTypeId });
    const id = await perEvent(shortNotice(emergency));
    expect(await preview(id)).toMatchObject({ refused: null, overrides: [{ action: 'convert_to_emergency', toTypeName: 'Emergency Leave' }] });
    const sent = await send(id);
    expect(sent).toMatchObject({ outcome: 'accepted', days: 1 });
    expect((await f.request(String((sent as { id?: unknown }).id))).leaveTypeId).toBe(emergency);
  });

  it('with no active Emergency Leave to become: that is the reason, and the only one', async () => {
    const id = await perEvent(shortNotice(null));
    expect(await preview(id)).toMatchObject({ refused: null, overrides: [{ action: 'convert_to_emergency', toTypeName: null }] });
    const sent = await send(id);
    expect(sent).toMatchObject({ status: 200, outcome: 'refused', message: en.leave.errors.convertUnavailable.replace('{typeName}', 'Marriage Leave') });
  });
});

it('every other leave type is previewed and sent as before', async () => {
  expect(await preview(f.b.annualLeaveTypeId)).toMatchObject({ refused: null, days: 1, overrides: [] });
  expect(await send(f.b.annualLeaveTypeId)).toMatchObject({ outcome: 'accepted', days: 1 });
});
