/**
 * Board 559b2b0e — WITH THE BOX TICKED, TOO LITTLE NOTICE ALWAYS MEANS EMERGENCY LEAVE, for every way in and against a real
 * database. "When the minimum advance notice is not met, submit as Emergency Leave" is on for the fictional Planned Leave; here:
 *
 *   · exactly the days asked for is enough, one day less is not; today and a date that has passed are too little; in calendar
 *     days and in working days, for the preview and the submission alike (D2);
 *   · an employee, HR and a Super Admin, for themselves, on behalf and when sending again; what a caller posts, an agreement of
 *     an older page included, never keeps the leave type that was chosen (D1, D3);
 *   · everything the application is judged by is Emergency Leave's own: eligibility, document, durations, balance. When it
 *     cannot be used nothing is saved, and the web says which leave type the refusal is about and why (D3);
 *   · divided into paid and unpaid days, it can be sent, with the unpaid days agreed to (D4), and keeps the file and the remark;
 *   · a waiting application cannot be moved to a date with too little notice, HR included (D5);
 *   · without the box: the ordinary refusal for an employee, and HR's own pass.
 *
 * Planned Leave asks for five days, and every application starts on the same Monday; the day it is made on differs. The rule as
 * HR saves it is in test/leave-emergency-offer-54667f1a.test.ts, the reason in test/leave-type-reasons-df384f3d-applications.test.ts,
 * the approvers in test/leave-approval-flow-4ba2e127-db.test.ts, the phone in test/mobile-native-journeys.test.ts. Names are invented.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, locale: 'en' }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/leave' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { readFileSync } = await import('node:fs');
  const translate = (namespace?: string) => createTranslator({ locale: state.locale, messages: JSON.parse(readFileSync(`messages/${state.locale}.json`, 'utf8')), namespace: namespace as never });
  return { getLocale: async () => state.locale, getTranslations: async (arg?: string | { namespace?: string }) => translate(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { requestLeaveAction } from '../app/leave/actions';
import { requestLeaveOnBehalfAction } from '../app/leave/on-behalf/actions';
import { leaveResubmissionFormAction, resubmitLeaveAction } from '../app/leave/resubmit-actions';
import { myRequestLeave } from '../app/me/actions';
import { archiveLeaveType, updateLeaveType } from '../core/admin';
import {
  cancelOwnLeave, editLeaveRequest, InsufficientLeaveBalanceOnSubmitError, LeaveAdvanceNoticeRequiredError, LeaveDocumentRequiredError,
  LeaveDurationNotAllowedError, LeaveNoticeConversionUnavailableError, leaveTypeOfRefusal, previewLeaveDeduction, requestLeave, UnpaidConsentRequiredError,
} from '../core/leave';
import { leaveApplicationStatus } from '../core/leave-application-status';
import { leaveOverrideConsentToken } from '../core/leave-override';
import { resubmitLeave } from '../core/leave-resubmission';
import { listEligibleLeaveTypesFor } from '../core/read';
import { parseApplicationStatusQuery } from '../lib/leave-application-status';
import en from '../messages/en.json';
import { closeAll, latestEventPayload, migrateTestDb, owner, resetDb } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

const PLANNED = 'Fictional Planned Leave';
const OLD_AGREEMENT = [leaveOverrideConsentToken('advance_notice_not_met', 'convert_to_emergency')];
const LABEL = 'When the minimum advance notice is not met, submit as Emergency Leave';
const PDF = { fileName: 'fictional note.pdf', mimeType: 'application/pdf', content: Buffer.from('%PDF-1.4 fictional note') };
let f: OutsideApproverFixture;
let hana: Person;
let planned: string, emergency: string;
const annual = () => f.b.annualLeaveTypeId;

beforeAll(async () => { vi.useFakeTimers({ now: new Date(`${APPLY_ON}T02:00:00Z`), toFake: ['Date'] }); await migrateTestDb(); });
afterAll(async () => { vi.useRealTimers(); await closeAll(); });
beforeEach(async () => {
  state.locale = 'en';
  await resetDb();
  f = await outsideApproverFixture();
  await f.levels(['direct_manager']);
  hana = await f.hire('Hana Rahman', 'hr_admin');
  planned = await addType('FIC_PLANNED', { name: PLANNED, minDaysPerApplication: '0.50', allowNegativeBalance: true });
  // Emergency Leave takes its days from Annual Leave, of which everybody here has 20.
  emergency = await addType('EMERGENCY', { name: 'Emergency Leave', balanceSourceTypeId: annual() });
  await rule({ days: 5 });
  state.session = f.nurul.ctx;
});

const addType = async (code: string, values: Partial<typeof schema.leaveType.$inferInsert> = {}) => (await owner.db.insert(schema.leaveType)
  .values({ tenantId: f.b.tenantId, code, name: code, paid: true, counting: 'calendar_days', minDaysPerApplication: '1.00', ...values }).returning({ id: schema.leaveType.id }))[0]!.id;
const setType = (id: string, values: Partial<typeof schema.leaveType.$inferInsert>) => owner.db.update(schema.leaveType).set(values).where(eq(schema.leaveType.id, id));
/** HR's save of the card. */
const rule = ({ days = 5, working = false, on = true }: { days?: number; working?: boolean; on?: boolean }) =>
  updateLeaveType(f.hr, { id: planned, name: PLANNED, minAdvanceDays: days, minAdvanceDayType: working ? 'working_days' : 'calendar_days', offerEmergencyLeave: on });
/** Emergency Leave without a balance of its own, which is divided into the leave types it is charged to. */
const divided = async () => {
  await setType(emergency, { balanceSourceTypeId: null });
  return addType('UNPAID', { name: 'Unpaid Leave', paid: false });
};
const onlyDays = async (left: number, who = f.nurul) => { await owner.db.insert(schema.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: who.employmentId, leaveTypeId: annual(), entryType: 'adjustment', days: (left - 20).toFixed(2), effectiveOn: APPLY_ON }); };
type Application = Parameters<typeof requestLeave>[1];
/** Planned Leave for that Monday, made on the Friday before: three days of notice. */
const FRI = addDays(MON, -3);
const application = (who: Person, more: Partial<Application> = {}): Application => ({ employmentId: who.employmentId, leaveTypeId: planned, startDate: MON, endDate: MON, today: FRI, ...more });
const filed = async (who = f.nurul) => owner.db.select({ id: schema.leaveRequest.id, type: schema.leaveRequest.leaveTypeId, start: schema.leaveRequest.startDate, days: schema.leaveRequest.days, remark: schema.leaveRequest.employeeRemark })
  .from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, who.employmentId)).orderBy(schema.leaveRequest.startDate);
const refusal = (work: Promise<unknown>): Promise<Error> => work.then(() => { throw new Error('expected a refusal, and it went through'); }, (e: unknown) => e as Error);

describe('the notice an application gives', () => {
  it.each([
    ['calendar days, exactly five', false, -5, 5, false],
    ['calendar days, one day short', false, -4, 4, true],
    ['calendar days, applied on the day itself', false, 0, 0, true],
    ['calendar days, a date that has passed', false, 1, -1, true],
    // The Monday a week before: five working days up to it. Two of them are lost over a weekend that calendar days count.
    ['working days, exactly five', true, -7, 5, false],
    ['working days, one day short', true, -6, 4, true],
    ['working days, five calendar days are three', true, -5, 3, true],
    ['working days, applied on the day itself', true, 0, 0, true],
    ['working days, a date that has passed', true, 1, 0, true],
  ])('%s', async (_name, working, applied, given, converted) => {
    await rule({ working });
    const today = addDays(MON, applied);
    for (const [who, ctx] of [['the employee', f.nurul.ctx], ['HR', hana.ctx]] as const) {
      const { overrides } = await previewLeaveDeduction(ctx, application(f.nurul, { today }));
      expect(overrides ?? [], who).toEqual(converted ? [{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', consentToken: OLD_AGREEMENT[0], needsConsent: false,
        fromTypeName: PLANNED, toTypeName: 'Emergency Leave', daysInAdvance: given, minAdvanceDays: 5, minAdvanceDayType: working ? 'working_days' : 'calendar_days' }] : []);
    }
    const { leaveRequestId } = await requestLeave(f.nurul.ctx, application(f.nurul, { today }));
    expect((await filed()).map((row) => row.type)).toEqual([converted ? emergency : planned]);
    const event = await latestEventPayload(f.b.tenantId, leaveRequestId, 'leave-request.submitted');
    if (converted) expect(event).toMatchObject({ convertedBy: 'rule', convertedFromLeaveTypeId: planned, daysInAdvance: given, minAdvanceDays: 5, advanceNoticeDayType: working ? 'working_days' : 'calendar_days' });
    else expect(event).not.toHaveProperty('leaveOverrideApplied');
  });
});

describe('whoever sends it', () => {
  /** An earlier application of the person's own that ended, to send again. */
  const ended = async (who: Person) => {
    const { leaveRequestId } = await requestLeave(who.ctx, { employmentId: who.employmentId, leaveTypeId: annual(), startDate: addDays(MON, 7), endDate: addDays(MON, 7), today: APPLY_ON });
    await cancelOwnLeave(who.ctx, { leaveRequestId });
    return leaveRequestId;
  };
  const superAdmin = (who: Person): SessionContext => ({ ...who.ctx, roles: ['super_admin'] });
  const WAYS: Record<string, (more: Partial<Application>) => Promise<{ who: Person }>> = {
    'an employee': async (more) => { await requestLeave(f.nurul.ctx, application(f.nurul, more)); return { who: f.nurul }; },
    'HR for their own leave': async (more) => { await requestLeave(hana.ctx, application(hana, more)); return { who: hana }; },
    'HR on behalf': async (more) => { await requestLeave(hana.ctx, application(f.nurul, more)); return { who: f.nurul }; },
    'a Super Admin for their own leave': async (more) => { await requestLeave(superAdmin(hana), application(hana, more)); return { who: hana }; },
    'a Super Admin on behalf': async (more) => { await requestLeave(superAdmin(hana), application(f.nurul, more)); return { who: f.nurul }; },
    'an employee sending an ended application again': async (more) => {
      const { today, startDate, endDate, overrideConsent } = application(f.nurul, more);
      await resubmitLeave(f.nurul.ctx, { originalId: await ended(f.nurul), leaveTypeId: planned, startDate, endDate, today, overrideConsent, attachment: 'none' });
      return { who: f.nurul };
    },
  };

  it.each(Object.keys(WAYS))('%s: Emergency Leave, whatever is posted with it', async (way) => {
    for (const [index, more] of [{}, { overrideConsent: OLD_AGREEMENT }, { overrideConsent: ['advance_notice_not_met:block', 'nonsense'] }].entries()) {
      const { who } = await WAYS[way]!({ startDate: addDays(MON, index), endDate: addDays(MON, index), today: addDays(FRI, index), ...more });
      const made = (await filed(who)).filter((row) => row.start === addDays(MON, index));
      expect(made.map((row) => row.type), JSON.stringify(more)).toEqual([emergency]);
    }
    const all = await filed();
    expect(all.some((row) => row.type === planned)).toBe(false);
  });

  it('without the box: the ordinary refusal for the employee, and HR and a Super Admin pass', async () => {
    await rule({ on: false });
    expect((await refusal(requestLeave(f.nurul.ctx, application(f.nurul)))).constructor).toBe(LeaveAdvanceNoticeRequiredError);
    for (const [index, ctx] of [hana.ctx, superAdmin(hana)].entries()) {
      const day = addDays(MON, index);
      expect((await previewLeaveDeduction(ctx, application(f.nurul, { startDate: day, endDate: day }))).overrides ?? []).toEqual([]);
      await requestLeave(ctx, application(f.nurul, { startDate: day, endDate: day }));
    }
    expect((await filed()).map((row) => row.type)).toEqual([planned, planned]);
  });
});

describe('Emergency Leave decides, and when it cannot be used nothing is saved', () => {
  const refusedAs = async (more: Partial<Application>, why: new (...args: never[]) => Error) => {
    for (const ctx of [f.nurul.ctx, hana.ctx]) {
      const error = await refusal(requestLeave(ctx, application(f.nurul, more)));
      expect(error).toBeInstanceOf(why);
      expect(leaveTypeOfRefusal(error)).toMatchObject({ id: emergency, name: 'Emergency Leave' });
    }
    expect(await filed()).toEqual([]);
  };

  it('no days left', async () => {
    await onlyDays(0);
    await refusedAs({}, InsufficientLeaveBalanceOnSubmitError);
  });

  it('a half day, which Planned Leave allows and Emergency Leave does not', async () => {
    await refusedAs({ durationType: 'half_day_am' }, LeaveDurationNotAllowedError);
  });

  it('its document rule, and not the one of the leave type that was chosen', async () => {
    await setType(emergency, { requiresDocument: true, allowedMimeTypes: ['application/pdf'], maxDocBytes: 1000 });
    await refusedAs({}, LeaveDocumentRequiredError);
    await setType(emergency, { requiresDocument: false });
    await setType(planned, { requiresDocument: true });
    await requestLeave(f.nurul.ctx, application(f.nurul));
    expect((await filed()).map((row) => row.type)).toEqual([emergency]);
  });

  it('its eligibility, in one application or divided', async () => {
    await setType(emergency, { eligibility: { minServiceMonths: 600 } });
    await refusedAs({}, Error);
    await divided();
    await refusedAs({}, Error);
  });

  it('a refusal that is not about a conversion names no other leave type', async () => {
    await onlyDays(0);
    await setType(annual(), { allowNegativeBalance: false });
    const error = await refusal(requestLeave(f.nurul.ctx, application(f.nurul, { leaveTypeId: annual(), today: APPLY_ON })));
    expect(error).toBeInstanceOf(InsufficientLeaveBalanceOnSubmitError);
    expect(leaveTypeOfRefusal(error)).toBeNull();
  });

  it('no active Emergency Leave: refused for everyone, on the form as well; enough notice still goes through', async () => {
    await archiveLeaveType(f.hr, { id: emergency, archived: true });
    for (const ctx of [f.nurul.ctx, hana.ctx]) {
      expect((await previewLeaveDeduction(ctx, application(f.nurul))).overrides).toMatchObject([{ action: 'convert_to_emergency', toTypeName: null, needsConsent: false }]);
      expect(await refusal(requestLeave(ctx, application(f.nurul)))).toBeInstanceOf(LeaveNoticeConversionUnavailableError);
    }
    expect(await filed()).toEqual([]);
    await requestLeave(f.nurul.ctx, application(f.nurul, { today: APPLY_ON }));
    expect((await filed()).map((row) => row.type)).toEqual([planned]);
  });
});

describe('Emergency Leave that is divided into paid and unpaid days (D4)', () => {
  it('needs the unpaid days agreed to, and then keeps the file and the remark', async () => {
    const unpaid = await divided();
    await onlyDays(1);
    const three = { endDate: addDays(MON, 2), employeeRemark: 'Back on Thursday', document: PDF };
    const preview = await previewLeaveDeduction(f.nurul.ctx, application(f.nurul, three));
    expect(preview).toMatchObject({ isEmergencySplit: true, overrides: [{ toTypeName: 'Emergency Leave' }] });
    expect(await refusal(requestLeave(f.nurul.ctx, application(f.nurul, three)))).toBeInstanceOf(UnpaidConsentRequiredError);
    expect(await filed()).toEqual([]);
    await requestLeave(f.nurul.ctx, application(f.nurul, { ...three, unpaidConsent: true }));
    const rows = await filed();
    expect(rows.map(({ type, days, remark }) => ({ type, days, remark }))).toEqual([
      { type: annual(), days: '1.00', remark: 'Back on Thursday' }, { type: unpaid, days: '2.00', remark: 'Back on Thursday' },
    ]);
    expect(await owner.db.select({ on: schema.leaveRequestAttachment.leaveRequestId }).from(schema.leaveRequestAttachment)).toEqual([{ on: rows[0]!.id }]);
    // Application Status says beside each part that it is Emergency Leave, and beside an ordinary application nothing.
    const ordinary = await f.apply(f.manager, 1);
    const status = async (params = {}) => (await leaveApplicationStatus(f.hr, [f.b.companyId], parseApplicationStatusQuery(params), 'en')).rows;
    expect(Object.fromEntries((await status()).map((row) => [row.id, row.emergencyPart]))).toEqual({ [rows[0]!.id]: true, [rows[1]!.id]: true, [ordinary]: false });
    // Its Leave Type filter finds a row by each name the row shows (46df174c).
    const found = async (...type: string[]) => (await status({ type })).map((row) => row.id).sort();
    expect(await found(emergency)).toEqual([rows[0]!.id, rows[1]!.id].sort());
    expect(await found(unpaid)).toEqual([rows[1]!.id]);
    expect(await found(annual())).toEqual([rows[0]!.id, ordinary].sort());
    expect(await found(planned)).toEqual([]);
    expect(await found(planned, emergency)).toEqual([rows[0]!.id, rows[1]!.id].sort());
  });

  it('is sent by the web form with the two answers it now asks for', async () => {
    const unpaid = await divided();
    await rule({ days: 90 });
    await onlyDays(1);
    const three = { leaveTypeId: planned, durationType: 'full_day', startDate: MON, endDate: addDays(MON, 2), startHalf: '', endHalf: '', employeeRemark: '' };
    const send = (more: Record<string, string> = {}) => requestLeaveAction(formOf({ ...three, ...more }), true);
    expect(await send()).toEqual({ error: expect.stringMatching(/^The minimum advance notice is not met, so this application would be submitted as Emergency Leave\. It was not sent\. .+/) });
    expect(await send({ unpaidConsent: 'on', reasonCategory: 'personal' })).toHaveProperty('redirectTo');
    expect((await filed()).map((row) => row.type)).toEqual([annual(), unpaid]);
  });
});

const formOf = (fields: Record<string, string | File>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

describe('the web actions', () => {
  const POST = () => ({ leaveTypeId: planned, durationType: 'full_day', startDate: MON, endDate: MON, startHalf: '', endHalf: '', employeeRemark: '', overrideConsent: OLD_AGREEMENT[0]! });
  /** What the person reads, or '' when it was sent. */
  const SAID: Record<string, (more?: Record<string, string>) => Promise<string>> = {
    'Apply for Leave': async (more) => (await requestLeaveAction(formOf({ ...POST(), ...more }), true) as { error?: string } | undefined)?.error ?? '',
    'Request on Behalf': async (more) => { state.session = hana.ctx; return (await requestLeaveOnBehalfAction(formOf({ ...POST(), employmentId: f.nurul.employmentId, ...more }))).error ?? ''; },
    'Edit & Resubmit': async (more) => {
      const { leaveRequestId } = await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: annual(), startDate: addDays(MON, 14), endDate: addDays(MON, 14), today: APPLY_ON });
      await cancelOwnLeave(f.nurul.ctx, { leaveRequestId });
      const answer = await resubmitLeaveAction(formOf({ ...POST(), originalId: leaveRequestId, attachment: 'none', leaveOrigin: 'history', ...more }));
      return 'error' in answer ? answer.error : '';
    },
    'My profile': async (more) => {
      try { await myRequestLeave(formOf({ ...POST(), ...more })); } catch (e) {
        const url = new URL(String((e as Error).message).replace('NEXT_REDIRECT ', ''), 'http://in-app.invalid');
        return url.searchParams.get('error') ?? '';
      }
      throw new Error('the action always leaves the page');
    },
  };
  const ways = Object.keys(SAID);
  beforeEach(() => rule({ days: 90 }));

  it.each(ways)('%s: a post with the leave type that was chosen and an old agreement saves Emergency Leave', async (way) => {
    expect(await SAID[way]!()).toBe('');
    expect((await filed()).filter((row) => row.start === MON).map((row) => row.type)).toEqual([emergency]);
  });

  it.each(ways)('%s: a refusal says what the application would be submitted as, and why that cannot be used', async (way) => {
    const said = await SAID[way]!({ durationType: 'half_day_am' });
    expect(said).toBe('The minimum advance notice is not met, so this application would be submitted as Emergency Leave. It was not sent. Emergency Leave cannot be taken for this duration. Choose another duration.');
    expect((await filed()).filter((row) => row.start === MON)).toEqual([]);
  });

  it.each(ways)('%s: with no active Emergency Leave it names the setting', async (way) => {
    await archiveLeaveType(f.hr, { id: emergency, archived: true });
    const said = await SAID[way]!();
    expect(said).toContain(`The minimum advance notice for ${PLANNED} is not met.`);
    expect(said).toContain(`“${LABEL}”`);
    expect(en.admin.leave.offerEmergencyLabel, 'the words HR reads beside the box').toBe(LABEL);
    expect((await filed()).filter((row) => row.start === MON)).toEqual([]);
  });

  it.each(['en', 'ms', 'zh', 'ta', 'th', 'vi'])('the refusal is in the reader’s language: %s', async (locale) => {
    state.locale = locale;
    await setType(emergency, { i18n: { ms: { name: 'Cuti Kecemasan' } } });
    const words = (await import(`../messages/${locale}.json`)).default.leave.errors as Record<string, string>;
    const said = await SAID['Apply for Leave']!({ durationType: 'half_day_am' });
    const name = locale === 'ms' ? 'Cuti Kecemasan' : 'Emergency Leave';
    expect(said).toBe(words.refusedAsConverted!.replace('{typeName}', name).replace('{reason}', words.durationNotAllowed!.replace('{typeName}', name)));
  });
});

describe('what the forms are opened with', () => {
  it('a leave type with the box carries its notice and what it is submitted as; the others carry nothing', async () => {
    const of = async (id: string) => (await listEligibleLeaveTypesFor(f.nurul.ctx, f.nurul.employmentId, 'en')).find((type) => type.id === id)!.shortNotice;
    await rule({ days: 5, working: true });
    expect(await of(planned)).toEqual({ days: 5, workingDays: true, to: { id: emergency, label: 'Emergency Leave', splits: false, takesFrom: { id: annual(), label: 'Annual Leave' }, reasonRule: { setting: 'optional', reasonIds: [] } } });
    expect([await of(annual()), await of(emergency)]).toEqual([undefined, undefined]);
    await setType(emergency, { balanceSourceTypeId: null });
    expect((await of(planned))!.to).toMatchObject({ splits: true, takesFrom: { id: annual() } });
    await archiveLeaveType(f.hr, { id: emergency, archived: true });
    expect(await of(planned)).toEqual({ days: 5, workingDays: true, to: null });
    await archiveLeaveType(f.hr, { id: emergency, archived: false });
    await rule({ on: false });
    expect(await of(planned)).toBeUndefined();
  });

  it('Edit & Resubmit opens with the balance of the leave type it would be submitted as', async () => {
    await rule({ days: 90 });
    await setType(planned, { minAdvanceDays: null });
    const { leaveRequestId } = await requestLeave(f.nurul.ctx, application(f.nurul, { today: APPLY_ON }));
    await cancelOwnLeave(f.nurul.ctx, { leaveRequestId });
    await setType(planned, { minAdvanceDays: 90 });
    const answer = await leaveResubmissionFormAction(leaveRequestId);
    if ('error' in answer) throw new Error(answer.error);
    expect(answer.opening.values.typeId, 'the earlier leave type stays chosen').toBe(planned);
    expect(answer.opening.values.preview!.overrides).toMatchObject([{ toTypeName: 'Emergency Leave' }]);
    expect(answer.opening.values.summary!.available).toBe(20);
    expect(answer.opening.notes.dates, 'the dates can be used, as Emergency Leave').toBeNull();
  });
});

describe('a waiting application (D5)', () => {
  /** Planned Leave applied for with enough notice, waiting for the manager. */
  const waiting = async (who: Person) => (await requestLeave(who.ctx, application(who, { startDate: addDays(MON, 7), endDate: addDays(MON, 7), today: APPLY_ON }))).leaveRequestId;
  const move = (ctx: SessionContext, leaveRequestId: string, more: Partial<Parameters<typeof editLeaveRequest>[1]> = {}) =>
    editLeaveRequest(ctx, { leaveRequestId, leaveTypeId: planned, startDate: MON, endDate: MON, today: FRI, ...more });

  it.each([['an employee', () => f.nurul], ['HR', () => hana]] as const)('%s cannot move it to a date with too little notice, and it stays as it was', async (_name, who) => {
    const id = await waiting(who());
    for (const today of [FRI, MON, addDays(MON, 1)]) expect(await refusal(move(who().ctx, id, { today }))).toBeInstanceOf(LeaveAdvanceNoticeRequiredError);
    expect((await filed(who())).map(({ type, start }) => ({ type, start }))).toEqual([{ type: planned, start: addDays(MON, 7) }]);
    // Five days is enough, for both.
    await move(who().ctx, id, { today: addDays(MON, -5) });
    expect((await filed(who())).map(({ type, start }) => ({ type, start }))).toEqual([{ type: planned, start: MON }]);
  });

  it('HR changes the rest of one whose start date stays, and moves it where the box is not ticked', async () => {
    const id = await waiting(hana);
    const late = addDays(MON, 6);
    await move(hana.ctx, id, { startDate: addDays(MON, 7), endDate: addDays(MON, 8), today: late, reason: 'One day more' });
    expect((await filed(hana)).map((row) => row.days)).toEqual(['2.00']);
    await rule({ on: false });
    await move(hana.ctx, id);
    expect((await filed(hana)).map(({ type, start }) => ({ type, start }))).toEqual([{ type: planned, start: MON }]);
  });
});
