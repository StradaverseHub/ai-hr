/**
 * c507f512 Stage 2 — the two server actions behind Edit & Resubmit (app/leave/resubmit-actions.ts), run against the
 * database as the browser calls them: what the form opens with, what a hand-made post can and cannot do, what the second
 * press answers, and what each costs in database work. The service's own rules are in test/leave-resubmit-c507f512.test.ts.
 * The clock stands on the fixture's application day, so nothing here depends on the real date. All names are invented.
 */
import { randomUUID } from 'node:crypto';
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
import { cancelOwnLeaveAction, editLeaveAction, leaveApplySummaryAction, previewLeaveDeductionAction } from '../app/leave/actions';
import { leaveResubmissionFormAction, resubmitLeaveAction } from '../app/leave/resubmit-actions';
import type { LeaveResubmissionOpening } from '../components/leave/resubmit-leave-dialog';
import { decideLeave, requestLeave } from '../core/leave';
import { createLeaveReason } from '../core/leave-reason';
import { formatDmy } from '../lib/date-display';
import { requestRefOf } from '../lib/leave-credit-history';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, type OutsideApproverFixture } from './helpers/outside-approver-fixture';
import { observeStatements } from './helpers/statement-observer';

/** Recorded on the first measurement plus a little room; budgets only go down. Neither grows with the number of employees,
 *  applications or leave types. Revision 5 raised the form once, on purpose, from 5 and 36: it now says the days beside every
 *  leave type, one read for all of them together. Measured on 26 December 2026: 6 transactions and 39 statements. */
const BUDGETS = { form: { transactions: 6, statements: 43 }, submit: { transactions: 1, statements: 45 } } as const;

const FILE = { fileName: 'clinic letter.pdf', mimeType: 'application/pdf', content: Buffer.from('%PDF-1.4 fictional clinic letter: tonsillitis') };
let f: OutsideApproverFixture;
beforeAll(async () => { vi.useFakeTimers({ now: new Date(`${APPLY_ON}T02:00:00Z`), toFake: ['Date'] }); await migrateTestDb(); });
afterAll(async () => { vi.useRealTimers(); await closeAll(); });
beforeEach(async () => { state.locale = 'en'; await resetDb(); f = await outsideApproverFixture(); await f.levels(['direct_manager', 'hr_admin']); state.session = f.nurul.ctx; });

const as = (who: SessionContext) => { state.session = who; };
const annual = () => f.b.annualLeaveTypeId;
const setType = (values: Partial<typeof schema.leaveType.$inferInsert>, id = annual()) => owner.db.update(schema.leaveType).set(values).where(eq(schema.leaveType.id, id));
const rejected = async (extra = {}, week = 0) => {
  const id = await f.apply(f.nurul, week, { document: FILE, employeeRemark: 'Back on Thursday', ...extra });
  await decideLeave(f.manager.ctx, { leaveRequestId: id, decision: 'rejected', rejectReason: 'Year-end stock count.' });
  return id;
};
const opened = async (id: string): Promise<LeaveResubmissionOpening> => {
  const answer = await leaveResubmissionFormAction(id);
  if ('error' in answer) throw new Error(answer.error);
  return answer.opening;
};
/** What the form posts, with some fields changed or added by hand. */
const post = (originalId: string, over: Record<string, string | File> = {}) => {
  const data = new FormData();
  const fields: Record<string, string | File> = { originalId, leaveOrigin: 'history', leaveContext: 'hStatus=rejected', leaveTypeId: annual(), durationType: 'full_day',
    startDate: addDays(MON, 7), endDate: addDays(MON, 9), startHalf: '', endHalf: '', reason: 'My cousin\'s wedding', attachment: 'keep', employeeRemark: '', ...over };
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const requests = async () => (await owner.db.select({ id: schema.leaveRequest.id, from: schema.leaveRequest.resubmittedFromId, employmentId: schema.leaveRequest.employmentId,
  status: schema.leaveRequest.status }).from(schema.leaveRequest));

describe('what the form opens with', () => {
  it('the earlier values, with the count and the balance Apply for Leave would show for them', async () => {
    const id = await rejected();
    const opening = await opened(id);
    const asked = { employmentId: f.nurul.employmentId, leaveTypeId: annual() };
    expect(opening).toMatchObject({
      originalId: id, reference: requestRefOf(id), employmentId: f.nurul.employmentId, reasons: [], reason: 'My cousin\'s wedding', remark: 'Back on Thursday',
      document: { fileName: FILE.fileName }, was: { start: `Was ${formatDmy(MON)}`, end: `Was ${formatDmy(addDays(MON, 2))}` },
      values: { typeId: annual(), durationType: 'full_day', startDate: MON, endDate: addDays(MON, 2), halfDayEdge: null },
      notes: { type: null, duration: null, dates: null, reason: null, document: null },
    });
    expect(opening.values.preview).toEqual(await previewLeaveDeductionAction({ ...asked, startDate: MON, endDate: addDays(MON, 2), durationType: 'full_day' }));
    expect(opening.values.summary).toEqual(await leaveApplySummaryAction(asked));
    expect(opening.values.preview!.days).toBe(3);
    // Revision 5: the days beside the type are the figure under the form, one number read two ways.
    expect(opening.types.find((type) => type.id === annual())!.offer).toEqual({ kind: 'days', days: opening.values.summary!.available });
    // Nothing the approver wrote and no consent is in it.
    expect(JSON.stringify(opening)).not.toMatch(/stock count|consent"/i);
  });

  it('says why the type, the reason or the file could not be carried over, in the reader’s language', async () => {
    const id = await rejected();
    await setType({ archivedAt: new Date('2026-01-05T00:00:00Z') });
    await createLeaveReason(adminCtx(f.b), { name: 'Family matters' });
    const archived = await opened(id);
    expect(archived.values).toMatchObject({ typeId: '', preview: null, summary: null, startDate: MON });
    expect(archived.types.some((type) => type.id === annual())).toBe(false);
    expect(archived.notes.type).toBe('Annual Leave is no longer used. Choose another leave type.');
    expect([archived.reason, archived.notes.reason]).toEqual([null, 'The earlier reason, “My cousin\'s wedding”, is not in the list. Choose one from the list.']);
    state.locale = 'ms';
    expect((await opened(id)).notes.type).toBe('Annual Leave tidak lagi digunakan. Pilih jenis cuti lain.');
    state.locale = 'en';
    await setType({ archivedAt: null, eligibility: { gender: 'female' } as never });
    expect((await opened(id)).notes.type).toBe('Annual Leave is no longer offered to you. Choose another leave type.');
    await setType({ eligibility: null, minAdvanceDays: 90, allowedMimeTypes: ['image/png'] });
    const late = await opened(id);
    expect(late.values.startDate, 'the earlier dates stay in the form').toBe(MON);
    expect(late.notes.dates).toMatch(/^The earlier dates can no longer be used\. .+/);
    expect(late.document).toBeNull();
    expect(late.notes.document).toMatch(/^clinic letter\.pdf was not kept\. .+/);
  });

  it('leaves out a type whose application is split, and says where to apply for it', async () => {
    const [emergency] = await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: 'EMERGENCY', name: 'Emergency Leave', paid: true, counting: 'calendar_days' }).returning({ id: schema.leaveType.id });
    const opening = await opened(await rejected());
    expect(opening.types.some((type) => type.id === emergency!.id)).toBe(false);
    expect(opening.values.emergencySplits).toBe(true);
    expect(opening.notes.splitTypes).toBe('For Emergency Leave, use Apply for Leave.');
  });
});

describe('sending it', () => {
  it('saves a new application and goes back to the list, with the earlier one still open and a sentence in the reader’s language', async () => {
    const id = await rejected();
    const answer = await resubmitLeaveAction(post(id));
    const made = (await requests()).find((r) => r.from === id)!;
    if (!('navigate' in answer)) throw new Error(JSON.stringify(answer));
    const url = new URL(answer.navigate, 'http://in-app.invalid');
    expect([url.pathname, url.searchParams.get('hStatus'), url.searchParams.get('request'), url.searchParams.get('toast')])
      // c7655244 — the list is on Approval Status.
      .toEqual(['/leave/approval-status', 'rejected', id, `Resubmitted for approval as ${requestRefOf(made.id)}.`]);
  });

  it('a second press and an old page get a sentence with where to continue, and no second application', async () => {
    const id = await rejected();
    await resubmitLeaveAction(post(id));
    const made = (await requests()).find((r) => r.from === id)!;
    const sentence = `This application was already resubmitted as ${requestRefOf(made.id)}. Continue from that one.`;
    expect(await resubmitLeaveAction(post(id))).toEqual({ error: sentence, listIsOld: true });
    expect(await leaveResubmissionFormAction(id)).toEqual({ error: sentence });
    expect((await requests()).filter((r) => r.from === id)).toHaveLength(1);
    const other = await rejected({}, 1);
    const both = await Promise.all([resubmitLeaveAction(post(other, { startDate: addDays(MON, 14), endDate: addDays(MON, 15) })), resubmitLeaveAction(post(other, { startDate: addDays(MON, 14), endDate: addDays(MON, 15) }))]);
    expect(both.filter((a) => 'navigate' in a)).toHaveLength(1);
    expect(both.filter((a) => 'error' in a && /already resubmitted as/.test(a.error))).toHaveLength(1);
    expect((await requests()).filter((r) => r.from === other)).toHaveLength(1);
  });

  it('a rule that refuses it answers in words, on the form', async () => {
    const id = await rejected();
    await setType({ minAdvanceDays: 90 });
    const answer = await resubmitLeaveAction(post(id));
    expect(answer).toEqual({ error: expect.stringMatching(/90/) });
    await setType({ minAdvanceDays: null });
    // "Another file" without one is not sent as an application without a document.
    expect(await resubmitLeaveAction(post(id, { attachment: 'new', document: new File([], '') }))).toEqual({ error: 'The attached document could not be read. Choose the file again, or remove it.' });
    expect((await requests()).filter((r) => r.from === id)).toEqual([]);
    expect(await resubmitLeaveAction(post(id, { attachment: 'new', document: new File(['fictional booking'], 'booking.png', { type: 'image/png' }) }))).toHaveProperty('navigate');
  });

  it('a leave type HR stops using, before or while the form is open, is refused and never exchanged for another one', async () => {
    const id = await rejected();
    const [study] = await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: 'FIC_STUDY', name: 'Study Leave', paid: true, counting: 'calendar_days' }).returning({ id: schema.leaveType.id });
    await owner.db.insert(schema.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, leaveTypeId: study!.id, entryType: 'accrual', days: '20.00', effectiveOn: APPLY_ON });
    const ofType = async () => (await owner.db.select({ from: schema.leaveRequest.resubmittedFromId, leaveTypeId: schema.leaveRequest.leaveTypeId }).from(schema.leaveRequest));
    expect((await opened(id)).values.typeId).toBe(annual());
    await setType({ archivedAt: new Date('2026-01-05T00:00:00Z') });
    // The form that was already open (or a post made by hand) gets the refusal of any other application for an inactive
    // type; one sent with no type chosen is asked for one.
    expect(await resubmitLeaveAction(post(id, { leaveTypeId: annual() }))).toEqual({ error: 'This leave type is no longer offered.' });
    expect(await resubmitLeaveAction(post(id, { leaveTypeId: '' }))).toEqual({ error: 'This leave type is not available to you. Choose another one.' });
    expect(await ofType()).toEqual([{ from: null, leaveTypeId: annual() }]);
    // Opened now, no type is chosen, although another one is offered; the person's own choice of it is what is sent.
    const opening = await opened(id);
    expect([opening.values.typeId, opening.types.map((type) => type.id).includes(study!.id), opening.types.map((type) => type.id).includes(annual())]).toEqual(['', true, false]);
    expect(await resubmitLeaveAction(post(id, { leaveTypeId: study!.id }))).toHaveProperty('navigate');
    expect(await ofType()).toEqual(expect.arrayContaining([{ from: null, leaveTypeId: annual() }, { from: id, leaveTypeId: study!.id }]));
  });

  it('a hand-made post cannot send somebody else’s application, or make one for somebody else', async () => {
    const id = await rejected();
    const elsewhere = await seedBase();
    const tara = await f.hire('Tara Tenant', 'employee', 'first', elsewhere);
    const theirs = (await requestLeave(tara.ctx, { employmentId: tara.employmentId, leaveTypeId: elsewhere.annualLeaveTypeId, startDate: MON, endDate: MON, today: APPLY_ON })).leaveRequestId;
    const before = (await requests()).length;
    const answers = new Set<string>();
    for (const [who, target] of [[f.manager.ctx, id], [f.hr, id], [f.nurul.ctx, theirs], [f.nurul.ctx, randomUUID()], [f.nurul.ctx, 'x']] as const) {
      as(who);
      const sent = await resubmitLeaveAction(post(target)), form = await leaveResubmissionFormAction(target);
      if (!('error' in sent) || !('error' in form)) throw new Error('it was allowed');
      answers.add(sent.error).add(form.error);
    }
    expect([...answers]).toEqual(['This application was not found among your own leave applications.']);
    expect(await requests()).toHaveLength(before);
    // Fields the form does not have are not read: the new application is the signed-in person's, pending and unapproved.
    as(f.nurul.ctx);
    await resubmitLeaveAction(post(id, { employmentId: f.manager.employmentId, status: 'approved', resubmittedFromId: randomUUID(), unpaidConsent: 'on', today: '2020-01-01' }));
    expect((await requests()).filter((r) => r.from === id)).toEqual([{ id: expect.any(String), from: id, employmentId: f.nurul.employmentId, status: 'pending' }]);
  });
});

it('what each costs in database work', async () => {
  const id = await rejected();
  const form = await observeStatements(() => leaveResubmissionFormAction(id));
  const submit = await observeStatements(() => resubmitLeaveAction(post(id)));
  expect(form.result).toHaveProperty('opening');
  expect(submit.result).toHaveProperty('navigate');
  const cost = Object.fromEntries(([['form', form], ['submit', submit]] as const).map(([name, o]) => [name, { transactions: o.transactions, statements: o.statements.length }])) as Record<keyof typeof BUDGETS, { transactions: number; statements: number }>;
  console.log(`RESUBMIT_BUDGET ${JSON.stringify(cost)}`);
  for (const name of ['form', 'submit'] as const) {
    expect(cost[name].transactions).toBeGreaterThan(0);
    expect(cost[name].transactions).toBeLessThanOrEqual(BUDGETS[name].transactions);
    expect(cost[name].statements).toBeLessThanOrEqual(BUDGETS[name].statements);
  }
});

it('after an employee edits or withdraws their own application the message is a sentence in their language, not a code', async () => {
  const said = async (work: Promise<unknown>) => {
    const error = await work.then(() => null, (e: unknown) => e) as { digest?: string } | null;
    return new URL(error!.digest!.split(';')[2]!, 'http://in-app.invalid').searchParams.get('toast');
  };
  const id = await f.apply(f.nurul, 0);
  const edit = post(id, { leaveRequestId: id });
  expect(await said(editLeaveAction(edit))).toBe('Leave request updated.');
  state.locale = 'zh';
  const withdraw = new FormData();
  withdraw.set('leaveRequestId', id);
  expect(await said(cancelOwnLeaveAction(withdraw))).toBe('请假申请已取消。');
});
