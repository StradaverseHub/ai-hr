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
 *   · the identity save leaves the AI mark exactly as stored, protected or not (e0a606e2: the box is gone);
 *   · e0a606e2 — a stale post from a tab opened before the box was removed (`aiSensitivity=1`, with or without the
 *     box) changes no mark, and a rename to a health or family name protects an unprotected type;
 *   · bcf3c0ce retired the placement and view config forms: their stale posts change nothing;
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
const run = async (fn: () => Promise<unknown>): Promise<string> => {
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

/** Exactly what the identity form on tab 1 posts now: identity + visual markers, no leaveUnit, no reason, no AI box.
 *  a32e894e Stage 1 — and no Paid or Description (Paid moved to Leave Policy; stored descriptions are kept). */
const identityPost = (id: string, c: string, name: string): FormData =>
  fd([
    ['id', id],
    ['identity', '1'],
    ['visual', '1'],
    ['code', c],
    ['icon', ''],
    ['color', ''],
    ['name', name],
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
    const { id } = await createLeaveType(adminCtx(b), { counting: 'calendar_days', category: 'extended', code: c, name: 'Study Release (fictional)', paid: true, leaveUnit: 'hour' });
    expect((await row(id)).leaveUnit, 'fixture is an Hour type').toBe('hour');
    await owner.db.update(schema.leaveType).set({ description: 'Hourly study release (fictional).' }).where(eq(schema.leaveType.id, id));
    const before = await updatedEvents(id);

    const to = await run(() => updateLeaveTypeAction(identityPost(id, c, 'Exam Release (fictional)')));
    expect(new URL(to, 'http://app.test').searchParams.get('leaveType')).toBe(id);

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

  it('the identity save leaves the AI mark exactly as stored, protected or not', async () => {
    for (const stored of [false, true]) {
      const c = code();
      const { id } = await createLeaveType(adminCtx(b), { counting: 'calendar_days', category: 'operational', code: c, name: `Volunteer Leave ${c} (fictional)`, paid: true });
      await owner.db.update(schema.leaveType).set({ aiSensitive: stored }).where(eq(schema.leaveType.id, id));
      await run(() => updateLeaveTypeAction(identityPost(id, c, `Community Leave ${c} (fictional)`)));
      const r = await row(id);
      expect(r.name).toBe(`Community Leave ${c} (fictional)`);
      expect(r.aiSensitive, `stored ${stored}`).toBe(stored);
    }
  });
});

describe('e0a606e2 · the AI name mark without its box; bcf3c0ce retired the other two forms', () => {
  it('a new type is stored protected, and a stale AI post from an old tab changes no mark', async () => {
    const c = code();
    const { id } = await createLeaveType(adminCtx(b), { counting: 'calendar_days', category: 'operational', code: c, name: 'Wellness Leave (fictional)', paid: true, leaveUnit: 'hour' });
    expect((await row(id)).aiSensitive, 'new types start protected').toBe(true);
    // The old AI card posted its marker with the box unticked: that used to clear the mark. It is ignored now.
    await run(() =>
      updateLeaveTypeAction(fd([['id', id], ['name', 'Wellness Leave (fictional)'], ['aiSensitivity', '1']])),
    );
    const r = await row(id);
    expect(r.aiSensitive).toBe(true);
    expect(r.name).toBe('Wellness Leave (fictional)');
    expect(r.code).toBe(c);
    expect(r.leaveUnit).toBe('hour');
    // …and a stale tick does not set an unprotected type's mark either.
    await owner.db.update(schema.leaveType).set({ aiSensitive: false }).where(eq(schema.leaveType.id, id));
    await run(() =>
      updateLeaveTypeAction(
        fd([['id', id], ['name', 'Wellness Leave (fictional)'], ['aiSensitivity', '1'], ['aiSensitive', 'on']]),
      ),
    );
    expect((await row(id)).aiSensitive).toBe(false);
  });

  it('renaming an unprotected type to "Medical Leave" protects it and records it; a protected type keeps its mark', async () => {
    const c = code();
    const { id } = await createLeaveType(adminCtx(b), { counting: 'calendar_days', category: 'operational', code: c, name: 'Study Leave (fictional)', paid: true });
    await owner.db.update(schema.leaveType).set({ aiSensitive: false }).where(eq(schema.leaveType.id, id));
    await run(() => updateLeaveTypeAction(identityPost(id, c, 'Medical Leave (fictional)')));
    expect((await row(id)).aiSensitive).toBe(true);
    const raised = await latestUpdatedPayload(id);
    expect(raised.before as Record<string, unknown>).toMatchObject({ name: 'Study Leave (fictional)', aiSensitive: false });
    expect(raised.after as Record<string, unknown>).toMatchObject({ name: 'Medical Leave (fictional)', aiSensitive: true });
    await run(() => updateLeaveTypeAction(identityPost(id, c, 'Wellness Leave Two (fictional)')));
    expect((await row(id)).aiSensitive, 'a rename never lowers the mark').toBe(true);
    expect((await latestUpdatedPayload(id)).after as Record<string, unknown>).not.toHaveProperty('aiSensitive');
  });

  // bcf3c0ce (owner-approved plan) removed Employee Tab Placement and Employee Leave View Configuration from the screen,
  // and the action no longer reads their `placement=1` / `essView=1` / `formula=1` markers. A stale post that still
  // carries them changes nothing: the stored columns are kept as they were (unused, so the removal can be reversed).
  it('bcf3c0ce — a stale placement post no longer hides the type or writes the placement', async () => {
    const { id } = await createLeaveType(adminCtx(b), { counting: 'calendar_days', category: 'operational', code: code(), name: 'Sabbatical (fictional)', paid: false });
    const before = await row(id);
    await run(() =>
      updateLeaveTypeAction(
        fd([['id', id], ['name', 'Sabbatical (fictional)'], ['placement', '1'], ['placementValue', 'hidden']]),
      ),
    );
    const r = await row(id);
    expect(r.essPlacement).toBe(before.essPlacement);
    expect(r.visibleToEmployee).toBe(before.visibleToEmployee);
    expect(r.name).toBe('Sabbatical (fictional)');
  });

  it('bcf3c0ce — a stale view configuration post no longer writes the summary lines or their explanations', async () => {
    const { id } = await createLeaveType(adminCtx(b), { counting: 'calendar_days', category: 'special_event', code: code(), name: 'Exam Leave (fictional)', paid: true });
    const before = await row(id);
    await run(() =>
      updateLeaveTypeAction(
        fd([
          ['id', id],
          ['name', 'Exam Leave (fictional)'],
          ['essView', '1'],
          ['formula', '1'],
          ['essView_taken', 'on'],
          ['formula_taken_description', 'Days already approved (fictional).'],
          ['formula_taken_formula', 'Sum of approved days (fictional).'],
        ]),
      ),
    );
    const r = await row(id);
    expect(r.essViewConfig).toEqual(before.essViewConfig);
    expect(r.formulaExplanations).toEqual(before.formulaExplanations);
  });
});

describe('5dce39eb · the Add Leave Type dialog without its Leave Unit field', () => {
  it('creates a Day type — the column default applies', async () => {
    const c = code();
    const to = await run(() =>
      createLeaveTypeAction(
        fd([
          // a32e894e Stage 1: the one "+ Add New Leave" posts no category and no Description; Paid rides a hidden "on".
          ['code', c],
          ['name', 'Graduation Leave (fictional)'],
          ['active', 'active'],
          ['paid', 'on'],
          // 2bea4d8e: how the days are counted is asked there, and never assumed.
          ['counting', 'calendar_days'],
        ]),
      ),
    );
    const [created] = await owner.db
      .select({ id: schema.leaveType.id, leaveUnit: schema.leaveType.leaveUnit, paid: schema.leaveType.paid, category: schema.leaveType.category })
      .from(schema.leaveType)
      .where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, c)));
    expect(created, 'the type was created').toBeTruthy();
    // ef42c78b: the new type opens on its own screen (16282297 phase B's set-up is retired).
    expect(to).toContain(`/admin/leave-config/types?leaveType=${created.id}`);
    expect(created.leaveUnit).toBe('day');
    expect(created.paid).toBe(true);
    // The database trigger leave_type_category_fill gives "Graduation" its category by the rule.
    expect(created.category).toBeTruthy();
  });
});
