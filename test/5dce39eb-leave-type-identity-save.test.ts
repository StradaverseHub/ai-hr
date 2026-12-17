/**
 * 5dce39eb · Remove unnecessary fields from Leave Entitlement step 1 — WHAT THE SAVES NOW WRITE.
 *
 * The owner-approved plan removes "Reason for change" and "Leave Unit" from tab 1 (and Leave Unit from the Add Leave
 * Type dialog), and moves three settings into a collapsed "More settings" section without changing what they save.
 * The rendered forms are pinned in test/5dce39eb-leave-type-more-settings.dom.test.tsx; this file drives the REAL
 * server actions with exactly the FormData those forms now submit and asserts what was stored:
 *
 *   · an Hour type's identity save keeps Hour — the form no longer posts the `leaveUnit=1` marker, so the column is
 *     untouched (had the marker stayed with the select gone, every save would have written 'day');
 *   · a save without a reason still records its leave-type.updated event, with no reason on it;
 *   · the identity save no longer carries the AI box, so it leaves the AI mark exactly as stored;
 *   · the three forms under More settings still write what they wrote before (AI mark, placement, view config);
 *   · the Add Leave Type dialog without its Leave Unit field creates a Day type.
 *
 * Module mocks mirror test/leave-rounding-persistence.test.ts: redirect() throws in real Next.js, so the mock throws
 * too. Fictional data only.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let actionCtx: import('../db/client').SessionContext | null = null;
class RedirectError extends Error {
  constructor(public path: string) {
    super(`NEXT_REDIRECT:${path}`);
  }
}
vi.mock('../lib/session', () => ({ getSession: vi.fn(async () => actionCtx) }));
vi.mock('../lib/authz', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  requireAdmin: vi.fn(async () => actionCtx),
}));
vi.mock('next/navigation', () => ({
  redirect: (p: string): never => {
    throw new RedirectError(p);
  },
  notFound: vi.fn(() => undefined),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (k: string) => k }));

import * as schema from '../db/schema';
import { createLeaveType } from '../core/admin';
import { createLeaveTypeAction, updateLeaveTypeAction } from '../app/admin/actions';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;

/** Run an action that ends in redirect(); return the address (an error redirect fails the test). */
const run = async (fn: () => Promise<void>): Promise<string> => {
  try {
    await fn();
  } catch (e) {
    if (e instanceof RedirectError) {
      expect(e.path, 'the save was refused').not.toContain('error=');
      return e.path;
    }
    throw e;
  }
  throw new Error('the action did not redirect');
};

const fd = (fields: [string, string][]): FormData => {
  const f = new FormData();
  for (const [k, v] of fields) f.append(k, v);
  return f;
};

const code = () => `FIC_${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`;

async function row(id: string) {
  const [r] = await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id));
  return r;
}

async function updatedEvents(id: string): Promise<number> {
  const rows = await owner.db
    .select({ seq: schema.domainEvent.sequence })
    .from(schema.domainEvent)
    .where(
      and(
        eq(schema.domainEvent.tenantId, b.tenantId),
        eq(schema.domainEvent.aggregateId, id),
        eq(schema.domainEvent.eventType, 'leave-type.updated'),
      ),
    );
  return rows.length;
}

async function latestUpdatedPayload(id: string): Promise<Record<string, unknown>> {
  const rows = await owner.db
    .select({ payload: schema.domainEvent.payload, seq: schema.domainEvent.sequence })
    .from(schema.domainEvent)
    .where(
      and(
        eq(schema.domainEvent.tenantId, b.tenantId),
        eq(schema.domainEvent.aggregateId, id),
        eq(schema.domainEvent.eventType, 'leave-type.updated'),
      ),
    );
  rows.sort((x, y) => Number(x.seq) - Number(y.seq));
  return (rows.at(-1)?.payload ?? {}) as Record<string, unknown>;
}

/** Exactly what the identity form on tab 1 posts now: identity + visual markers, no leaveUnit, no reason, no AI box. */
const identityPost = (id: string, c: string, name: string): FormData =>
  fd([
    ['id', id],
    ['identity', '1'],
    ['visual', '1'],
    ['code', c],
    ['icon', ''],
    ['color', ''],
    ['name', name],
    ['paid', 'on'],
    ['description', 'Hourly study release (fictional).'],
  ]);

beforeAll(async () => {
  await migrateTestDb();
});
afterAll(async () => {
  await closeAll();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  actionCtx = adminCtx(b);
});

describe('5dce39eb · the identity save after Reason and Leave Unit were removed', () => {
  it('an Hour type saved through the identity form stays Hour, and the save still records ONE event with no reason', async () => {
    const c = code();
    const { id } = await createLeaveType(adminCtx(b), { category: 'extended', code: c, name: 'Study Release (fictional)', paid: true, leaveUnit: 'hour' });
    expect((await row(id)).leaveUnit, 'fixture is an Hour type').toBe('hour');
    const before = await updatedEvents(id);

    const to = await run(() => updateLeaveTypeAction(identityPost(id, c, 'Exam Release (fictional)')));
    expect(to).toContain(`#type-${id}`);

    const r = await row(id);
    expect(r.name).toBe('Exam Release (fictional)');
    expect(r.description).toBe('Hourly study release (fictional).');
    expect(r.leaveUnit, 'leave_unit is untouched by the identity save').toBe('hour');
    expect(await updatedEvents(id)).toBe(before + 1);
    const payload = await latestUpdatedPayload(id);
    expect(payload).not.toHaveProperty('reason');
    expect((payload.after as Record<string, unknown>).name).toBe('Exam Release (fictional)');
    // The event records only the columns the save touched: leave_unit is not among them.
    expect(payload.after as Record<string, unknown>).not.toHaveProperty('leaveUnit');
  });

  it('the identity save leaves the AI mark exactly as stored (the box moved to its own form)', async () => {
    const c = code();
    const { id } = await createLeaveType(adminCtx(b), { category: 'operational', code: c, name: 'Volunteer Leave (fictional)', paid: true });
    await owner.db.update(schema.leaveType).set({ aiSensitive: false }).where(eq(schema.leaveType.id, id));
    await run(() => updateLeaveTypeAction(identityPost(id, c, 'Community Leave (fictional)')));
    const r = await row(id);
    expect(r.name).toBe('Community Leave (fictional)');
    expect(r.aiSensitive).toBe(false);
  });
});

describe('5dce39eb · the three forms under More settings still write what they wrote before', () => {
  it('the AI form posts a real "no" with its own marker and changes nothing else', async () => {
    const c = code();
    const { id } = await createLeaveType(adminCtx(b), { category: 'operational', code: c, name: 'Wellness Leave (fictional)', paid: true, leaveUnit: 'hour' });
    expect((await row(id)).aiSensitive, 'new types start ticked').toBe(true);
    await run(() =>
      updateLeaveTypeAction(fd([['id', id], ['name', 'Wellness Leave (fictional)'], ['aiSensitivity', '1']])),
    );
    const r = await row(id);
    expect(r.aiSensitive).toBe(false);
    expect(r.name).toBe('Wellness Leave (fictional)');
    expect(r.code).toBe(c);
    expect(r.leaveUnit).toBe('hour');
    // …and ticking it again is a real "yes".
    await run(() =>
      updateLeaveTypeAction(
        fd([['id', id], ['name', 'Wellness Leave (fictional)'], ['aiSensitivity', '1'], ['aiSensitive', 'on']]),
      ),
    );
    expect((await row(id)).aiSensitive).toBe(true);
  });

  it('the placement form still hides a type from the employee (ess_placement + the shared visibility flag)', async () => {
    const { id } = await createLeaveType(adminCtx(b), { category: 'operational', code: code(), name: 'Sabbatical (fictional)', paid: false });
    await run(() =>
      updateLeaveTypeAction(
        fd([['id', id], ['name', 'Sabbatical (fictional)'], ['placement', '1'], ['placementValue', 'primary']]),
      ),
    );
    const shown = await row(id);
    expect(shown.essPlacement).toBe('primary');
    expect(shown.visibleToEmployee).toBe(true);
    await run(() =>
      updateLeaveTypeAction(
        fd([['id', id], ['name', 'Sabbatical (fictional)'], ['placement', '1'], ['placementValue', 'hidden']]),
      ),
    );
    const r = await row(id);
    // Hidden is stored as no placement override plus the visibility flag switched off (core/admin.ts updateLeaveType).
    expect(r.essPlacement).toBeNull();
    expect(r.visibleToEmployee).toBe(false);
  });

  it('the view configuration form still writes the summary lines and their explanations together', async () => {
    const { id } = await createLeaveType(adminCtx(b), { category: 'special_event', code: code(), name: 'Exam Leave (fictional)', paid: true });
    await run(() =>
      updateLeaveTypeAction(
        fd([
          ['id', id],
          ['name', 'Exam Leave (fictional)'],
          ['essView', '1'],
          ['formula', '1'],
          ['essView_taken', 'on'],
          ['essView_available', 'on'],
          ['formula_taken_description', 'Days already approved (fictional).'],
          ['formula_taken_formula', 'Sum of approved days (fictional).'],
        ]),
      ),
    );
    const r = await row(id);
    const view = r.essViewConfig as Record<string, boolean>;
    expect(view.taken).toBe(true);
    expect(view.available).toBe(true);
    expect(view.eligible).toBe(false);
    const explained = r.formulaExplanations as Record<string, { description?: string; formula?: string }>;
    expect(explained.taken).toMatchObject({
      description: 'Days already approved (fictional).',
      formula: 'Sum of approved days (fictional).',
    });
  });
});

describe('5dce39eb · the Add Leave Type dialog without its Leave Unit field', () => {
  it('creates a Day type — the column default applies', async () => {
    const c = code();
    const to = await run(() =>
      createLeaveTypeAction(
        fd([
          // 030d6d8d: the dialog posts the category of the "+ Add New Leave" it was opened from.
          ['category', 'special_event'],
          ['code', c],
          ['name', 'Graduation Leave (fictional)'],
          ['description', ''],
          ['active', 'active'],
          ['paid', 'on'],
        ]),
      ),
    );
    const [created] = await owner.db
      .select({ id: schema.leaveType.id, leaveUnit: schema.leaveType.leaveUnit, paid: schema.leaveType.paid, category: schema.leaveType.category })
      .from(schema.leaveType)
      .where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, c)));
    expect(created, 'the type was created').toBeTruthy();
    // 16282297 phase B: the new type continues into its set-up, on Basic Leave Info.
    expect(to).toContain(`/admin/leave-config/types?setup=${created.id}&step=basic`);
    expect(created.leaveUnit).toBe('day');
    expect(created.paid).toBe(true);
    expect(created.category).toBe('special_event');
  });
});
