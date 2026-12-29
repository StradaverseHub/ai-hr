/**
 * Board acf8325b — WHAT APPLICATION RULES STORES SINCE A SETTING IS SHOWN ONLY WHEN A CHOICE NEEDS IT, against a real database, through
 * the tab's one Save. Nothing in the action or the service changed; this proves that the new page asks them for the same:
 *
 *   · for every list of steps, the post of the page before the change (recorded, test/fixtures) and the post of the page now store the
 *     same row, the same ticked reasons and the same change in the audit events; the page's own test proves that it sends that post;
 *   · a page opened before the change is saved whole, also the card that posts the attachment and the reason together;
 *   · a setting that is not shown is neither cleared nor written: the message for a short application, the document rules, the three
 *     cancellation settings; and what the choice itself does clear is cleared, as before: a maximum with what it counts, the apply
 *     message;
 *   · the size and the file types of an Optional attachment are changed by Required, Save, Optional, Save (owner decision D3);
 *   · the leave types that are read differently somewhere are saved the same way; so is an inactive one.
 *
 * All names are invented.
 */
import { readFileSync } from 'node:fs';
import { and, asc, eq, gt, max, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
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
import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { validateLeaveDocument } from '../core/leave';
import { storedDurationsFor } from '../lib/leave-durations';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { CASES, ID, NAME, REASONS, postedNow, type Case, type Sent } from './helpers/application-rules-posts-acf8325b';

const BEFORE = (JSON.parse(readFileSync(new URL('./fixtures/application-rules-before-acf8325b.json', import.meta.url), 'utf8')) as { sent: Record<string, Sent> }).sent;

let b: Base;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  state.session = adminCtx(b);
  // The base's own Annual Leave makes room for the one that is saved here.
  await owner.db.update(schema.leaveType).set({ code: 'FICTIONAL_BASE', role: null, archivedAt: new Date('2026-01-01T00:00:00Z') }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  await owner.db.insert(schema.leaveReason).values(REASONS.map(({ id, name }) => ({ id, name, tenantId: b.tenantId })));
});

type Row = Partial<typeof schema.leaveType.$inferInsert>;
const STORED = {
  off: { employeeCancelApproved: false },
  on: {
    minDaysPerApplication: '1.00', durations: storedDurationsFor(1),
    customMessages: { minDaysPerApplication: 'Take one day or more (fictional).', applyNotice: 'Hand over your work first (fictional).' },
    maxConsecutiveDays: '14.00', maxConsecutiveUnit: 'working_days', maxDaysPerLeaveYear: '20.00', maxDaysPeriod: 'calendar_year',
    requiresDocument: true, mandatoryAfterDays: 2, maxDocBytes: 5 * 1024 * 1024, allowedMimeTypes: ['application/pdf', 'image/jpeg'], hrRemarkRequired: true, employeeRemarkRequired: true,
    employeeCancelApproved: true, cancelNoticeDays: 3, cancelAutoApprove: true, cancelNotify: true, minAdvanceDays: 3, minAdvanceDayType: 'working_days', backdatingLimitDays: 7,
    dayTypeInclusion: { restDay: true }, halfShiftFullDeduction: true,
  },
} satisfies Record<Case['base'], Row>;
const OF_KIND = {
  plain: {},
  emergency: { code: 'EMERGENCY', role: 'emergency' },
  replacement: { code: 'REPLACEMENT', role: 'replacement', cancelAutoApprove: false },
  annual: { code: 'ANNUAL', role: 'annual' },
  sick: { code: 'SICK', role: 'sick' },
  noBalance: { entitlementType: 'none', paid: false },
  event: { yearCycleOverride: 'event', eventDaysPerEvent: '3.00', eventMaxEvents: 2 },
  keptDurations: { minDaysPerApplication: '1.00', durations: ['half_day_am'] },
  inUse: {},
} satisfies Record<NonNullable<Case['kind']>, Row>;

/** The leave type as the page was opened on it, new each time: the same id, so a recorded post finds it. */
async function start(row: Row) {
  await owner.db.delete(schema.leaveTypeReason).where(eq(schema.leaveTypeReason.leaveTypeId, ID));
  await owner.db.delete(schema.leaveType).where(eq(schema.leaveType.id, ID));
  await owner.db.insert(schema.leaveType).values({ code: 'FICTIONAL', ...row, id: ID, tenantId: b.tenantId, name: NAME, counting: 'working_days' } as typeof schema.leaveType.$inferInsert);
  await owner.db.insert(schema.leaveTypeReason).values(REASONS.filter((reason) => reason.ticked).map(({ id }) => ({ tenantId: b.tenantId, leaveTypeId: ID, leaveReasonId: id })));
}
/** Every column as Postgres writes it, without the two that count the saves. */
async function stored() {
  const [row] = await owner.db.execute<{ j: Record<string, unknown> }>(sql`select to_jsonb(t) as j from public.leave_type t where t.id = ${ID}::uuid`);
  const { rule_version: _version, created_at: _created, updated_at: _updated, ...columns } = row!.j;
  const ticked = await owner.db.select({ id: schema.leaveTypeReason.leaveReasonId }).from(schema.leaveTypeReason).where(eq(schema.leaveTypeReason.leaveTypeId, ID)).orderBy(asc(schema.leaveTypeReason.leaveReasonId));
  return { columns, ticked: ticked.map(({ id }) => id) };
}
const lastEvent = async () => (await owner.db.select({ at: max(schema.domainEvent.sequence) }).from(schema.domainEvent))[0]!.at ?? 0;
type Payload = { before?: Record<string, unknown>; after?: Record<string, unknown> };
/** The events of the leave type since then, and the changes they tell together. */
async function eventsSince(at: number) {
  const rows = await owner.db.select({ type: schema.domainEvent.eventType, payload: schema.domainEvent.payload }).from(schema.domainEvent)
    .where(and(eq(schema.domainEvent.aggregateId, ID), gt(schema.domainEvent.sequence, at))).orderBy(asc(schema.domainEvent.sequence));
  const payloads = rows.map((row) => row.payload as Payload);
  const before = Object.assign({}, ...[...payloads].reverse().map((p) => p.before ?? {})) as Record<string, unknown>, after = Object.assign({}, ...payloads.map((p) => p.after ?? {})) as Record<string, unknown>;
  // An event also lists what its card asked for and left as it was; that is not a change.
  const changes = Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])].sort().filter((name) => JSON.stringify(before[name]) !== JSON.stringify(after[name])).map((name) => [name, { from: before[name], to: after[name] }]));
  return { types: rows.map((row) => row.type), changes };
}
const save = (sent: Sent) => saveLeaveTypeTabAction({ leaveTypeId: ID, tab: 'application', cards: sent as LeaveTypeTabCard[] });
async function saved(row: Row, sent: Sent) {
  await start(row);
  const [before, at] = [await stored(), await lastEvent()];
  expect(await save(sent)).toEqual({ ok: true, saved: sent.length });
  return { before, after: await stored(), events: await eventsSince(at) };
}
const rowOf = (c: Case): Row => ({ ...STORED[c.base], ...(c.kind ? OF_KIND[c.kind] : {}) });
const changedIn = ({ before, after }: Awaited<ReturnType<typeof saved>>) => Object.keys(after.columns).filter((name) => JSON.stringify(after.columns[name]) !== JSON.stringify(before.columns[name])).sort();

describe('acf8325b · the page before the change and the page now store the same', () => {
  it('every list of steps was recorded', () => {
    expect(Object.keys(BEFORE).sort()).toEqual(Object.keys(CASES).sort());
    expect(Object.keys(CASES).length).toBeGreaterThan(40);
  });

  it.each(Object.entries(CASES))('%s', async (name, c) => {
    const then = await saved(rowOf(c), BEFORE[name]!);
    const sent = postedNow(BEFORE[name]!, c.base);
    const now = await saved(rowOf(c), sent);
    expect(now.before, 'the same start').toEqual(then.before);
    expect(now.after).toEqual(then.after);
    expect(now.events.changes, 'the audit tells the same change').toEqual(then.events.changes);
    if (changedIn(now).length > 0) expect(Object.keys(now.events.changes).length, 'and does tell it').toBeGreaterThan(0);
    expect(now.events.types).toEqual(sent.map(() => 'leave-type.updated'));
    // One card more only where the attachment and the reason were changed together.
    expect(now.events.types.length - then.events.types.length).toBe(name === 'attachment and reason' || name === 'everything off' ? 1 : 0);
  });

  it('an inactive leave type is saved the same way', async () => {
    const row = { ...STORED.on, archivedAt: new Date('2026-02-01T00:00:00Z') }, before = BEFORE['no limit at all']!;
    const [then, now] = [await saved(row, before), await saved(row, postedNow(before, 'on'))];
    expect(now.after).toEqual(then.after);
    expect(changedIn(now)).toEqual(['durations', 'max_consecutive_days', 'max_consecutive_unit', 'max_days_per_leave_year', 'max_days_period', 'min_days_per_application']);
  });
});

describe('acf8325b · a setting that is not shown is neither cleared nor written', () => {
  /** What is stored after the page now has sent these steps, from everything in use. */
  const after = async (name: keyof typeof CASES & string) => saved(rowOf(CASES[name]!), postedNow(BEFORE[name]!, CASES[name]!.base));

  it('no minimum: its message stays, for the day there is a minimum again', async () => {
    const result = await after('no minimum');
    expect(changedIn(result)).toEqual(['durations', 'min_days_per_application']);
    expect(result.after.columns.custom_messages).toEqual(STORED.on.customMessages);
  });

  it('Unlimited clears the maximum with what it counts, and nothing else', async () => {
    expect(changedIn(await after('no maximum'))).toEqual(['max_consecutive_days', 'max_consecutive_unit']);
    const year = await after('no maximum in the year');
    expect(changedIn(year)).toEqual(['max_days_per_leave_year', 'max_days_period']);
    expect([year.after.columns.max_days_per_leave_year, year.after.columns.max_days_period]).toEqual([null, null]);
  });

  it('Optional keeps every document rule, and writes no event about them', async () => {
    const result = await after('attachment optional');
    expect(changedIn(result)).toEqual(['requires_document']);
    expect(result.events.types).toHaveLength(1);
    expect(result.events.changes).toEqual({ requiresDocument: { from: true, to: false } });
  });

  it('cancellation off keeps its three settings; no apply message removes the text and leaves the other', async () => {
    expect(changedIn(await after('cancellation off'))).toEqual(['employee_cancel_approved']);
    const result = await after('no apply message');
    expect(changedIn(result)).toEqual(['custom_messages']);
    expect(result.after.columns.custom_messages).toEqual({ minDaysPerApplication: STORED.on.customMessages.minDaysPerApplication });
  });

  it('D3: the rules of an Optional attachment are changed by Required and Save, then Optional and Save, and apply to its files', async () => {
    const card = (...entries: [string, string][]): Sent[number] => ({ kind: 'type', entries: [['id', ID], ['name', NAME], ...entries] });
    await start({ ...STORED.on, requiresDocument: false });
    const rules = card(['document', '1'], ['mandatoryAfterDays', '4'], ['maxFileSizeMb', '3'], ['allowedMimeType', 'image/png']);
    expect(await save([card(['applicationFields', '1'], ['requiresDocumentValue', 'required']), rules])).toEqual({ ok: true, saved: 2 });
    expect(await save([card(['applicationFields', '1'], ['requiresDocumentValue', 'optional'])])).toEqual({ ok: true, saved: 1 });
    const [row] = await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, ID));
    expect([row!.requiresDocument, row!.mandatoryAfterDays, row!.maxDocBytes, row!.allowedMimeTypes, row!.hrRemarkRequired]).toEqual([false, 4, 3 * 1024 * 1024, ['image/png'], false]);
    // What an employee may add then: core/leave.ts checks the size and the type of every file.
    const file = (mimeType: string, sizeBytes = 1024) => () => validateLeaveDocument(row!, { mimeType, sizeBytes });
    expect(file('image/png')).not.toThrow();
    expect(file('application/pdf')).toThrow('File type not allowed');
    expect(file('image/png', 3 * 1024 * 1024 + 1)).toThrow('File exceeds the 3 MB limit');
  });
});
