/**
 * Employee Leave View Configuration (feedback 65dec703 / duplicate 1fedb473).
 *
 * Per-leave-type `ess_view_config` JSONB (migration 0178) controls which entitlement/breakdown components an
 * employee sees in self-service (My Profile → Leave). HR ticks components in the Leave Config → Entitlements
 * panel. Semantics: a key mapped false ⇒ hidden in ESS; missing/true, or a null column, ⇒ visible (the
 * backward-compatible default). Gating applies to /me ONLY — the admin/HR EntitlementBreakdown passes
 * applyEssConfig=false and sees everything (that flag is a UI contract, asserted here via the same predicate).
 *
 * bcf3c0ce (owner-approved plan) RETIRED THE CONTROL: employees now see all nine lines for every leave type.
 * The stored column is KEPT (reversible) but resolveEssView ignores it and updateLeaveType no longer writes it.
 * The key-list pins below still hold (the panels draw exactly those lines); the behaviour sections now pin the
 * new contract on real fixtures — stored false keys present, every line visible.
 *
 * Former coverage: migration column round-trips; resolver default (null ⇒ all-visible); updateLeaveType tri-state
 * (an essView-only save leaves sibling columns untouched, and an unrelated save leaves ess_view_config
 * untouched) + audit before/after; unknown-key rejection; the read layer threads a resolved essView onto
 * BOTH leaveBalances rows and leaveEntitlementBreakdown (missing ⇒ visible, explicit false honoured); and the
 * /me-vs-admin gating contract (applyEssConfig=false ⇒ never gated).
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { updateLeaveType } from '../core/admin';
import { leaveBalances, leaveEntitlementBreakdown } from '../core/read';
import {
  resolveEssView,
  resolveEssViewForCode,
  essViewHasAnyVisibleRow,
  REPLACEMENT_COLUMN_KEYS,
  isEssViewComponentKey,
  ESS_VIEW_COMPONENT_KEYS,
  type EssViewComponentKey,
} from '../core/ess-view';
import {
  ENTITLEMENT_PANEL_SECTIONS,
  ESS_VIEW_CHECKLIST_GROUPS,
} from '../components/leave/entitlement-panel-config';
import type { SessionContext } from '../db/client';
import {
  adminCtx,
  closeAll,
  createAppUser,
  latestEventPayload,
  migrateTestDb,
  owner,
  resetDb,
  seedBase,
  type Base,
} from './harness';

let b: Base;

async function hireEmployeeCtx(): Promise<{ ctx: SessionContext; employmentId: string }> {
  const { employmentId, personId } = await hireEmployee(adminCtx(b), {
    person: { fullName: 'EssView', primaryEmail: `ev_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
  const userId = await createAppUser(b.tenantId, personId, 'employee');
  return { ctx: { tenantId: b.tenantId, userId, roles: ['employee'], personId }, employmentId };
}

function uniqCode(): string {
  return `EV_${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`;
}

/** Insert a calendar-counted leave type with an optional ess_view_config. */
async function leaveType(code: string, essViewConfig?: Record<string, boolean> | null): Promise<string> {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({
      allowNegativeBalance: true, // 0ef0defd: test type opts out of the submit-time balance gate (test not about balance)
      tenantId: b.tenantId,
      code,
      name: code,
      paid: true,
      counting: 'calendar_days',
      essViewConfig: essViewConfig ?? null,
    })
    .returning({ id: schema.leaveType.id });
  return row.id;
}

/** The /me-vs-admin gating contract, mirrored from components/leave/EntitlementBreakdown.tsx `show`. */
function show(applyEssConfig: boolean, essView: Record<string, boolean> | undefined, key: string): boolean {
  return !applyEssConfig || essView?.[key] !== false;
}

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

describe('resolveEssView — every line visible, the stored config ignored (bcf3c0ce)', () => {
  it('null config ⇒ every component visible', () => {
    const v = resolveEssView(null);
    for (const k of ESS_VIEW_COMPONENT_KEYS) expect(v[k]).toBe(true);
  });

  it('a stored map with false keys ⇒ STILL every component visible', () => {
    const v = resolveEssView({ available: false, taken: false, broughtForward: false, forfeited: false, ytdEntitled: false });
    expect(Object.keys(v).sort()).toEqual([...ESS_VIEW_COMPONENT_KEYS].sort());
    for (const k of ESS_VIEW_COMPONENT_KEYS) expect(v[k], k).toBe(true);
    expect(essViewHasAnyVisibleRow(v)).toBe(true);
  });

  it('an unknown or legacy stored key is ignored (never throws, never appears)', () => {
    const v = resolveEssView({ someLegacyKey: false, upcomingApprovedLeave: false } as Record<string, boolean>);
    expect(Object.keys(v).sort()).toEqual([...ESS_VIEW_COMPONENT_KEYS].sort());
    expect(ESS_VIEW_COMPONENT_KEYS).not.toContain('upcomingApprovedLeave');
  });

  it('Replacement Leave\'s six columns are all shown too, whatever was stored', () => {
    const v = resolveEssViewForCode({ role: 'replacement', code: 'RL' }, { approvalDate: false, remaining: false });
    expect(Object.keys(v).sort()).toEqual([...REPLACEMENT_COLUMN_KEYS].sort());
    for (const k of REPLACEMENT_COLUMN_KEYS) expect(v[k], k).toBe(true);
  });
});

/**
 * Feedback 1f6fd6d8 — the configuration screen and the employee panel must be ONE list.
 *
 * The reporter's complaint was that the Employee Leave View Configuration still offered field names the
 * redesigned Leave Balance Summary no longer shows. The defect underneath is a two-way drift, and both
 * directions are equally broken: a key with no row is a switch that does nothing, and a gated row with no key
 * is a row nobody can reach. Neither shows up in any behavioural test, because a dead switch behaves exactly
 * like a live one that happens to be on. So the property is asserted directly against the descriptor.
 */
describe('1f6fd6d8 — every switch gates a row, every gated row has a switch', () => {
  const sectionKeys = new Set(
    ENTITLEMENT_PANEL_SECTIONS.flatMap((s) => [
      s.essKey,
      s.itemsEssKey,
      ...(s.fields ?? []).map((f) => f.essKey),
    ]).filter((k): k is EssViewComponentKey => k != null),
  );

  it('no component key is orphaned — each one gates a section, a field or an itemised block', () => {
    const orphans = ESS_VIEW_COMPONENT_KEYS.filter((k) => !sectionKeys.has(k));
    expect(orphans).toEqual([]);
  });

  it('obsolete keys are gone, and every line of the revised summary is configurable', () => {
    for (const dead of [
      // Dropped by r75: their rows had already left the product.
      'entitlementToDate',
      'expiredBroughtForward',
      'transactionHistory',
      // Dropped by 1f6fd6d8 with the sections they gated. `unplanned`/`overutilized` were labels with no
      // value wiring at all; `carryForwardExpiry`'s date moved onto the Brought Forward Forfeited row and
      // hides with it; `entitlementCalcBreakdown` was that section's own gate and now names nothing.
      'unplanned',
      'overutilized',
      'carryForwardExpiry',
      'entitlementCalcBreakdown',
    ]) {
      expect(ESS_VIEW_COMPONENT_KEYS as readonly string[]).not.toContain(dead);
    }
    // The nine lines the reporter's revised summary names must all be configurable, and nothing else may be:
    // an item HR can tick that the summary does not render is precisely what ed17a4f9 was raised about.
    expect([...ESS_VIEW_COMPONENT_KEYS]).toEqual([
      'eligible',
      'ytdEntitled',
      'broughtForward',
      'adjustment',
      'total',
      'taken',
      'pendingApproval',
      'forfeited',
      'available',
    ]);
  });

  it('seven of the nine keys are the ORIGINAL strings, so stored selections survive the redesign', () => {
    // Key CHOICE is a data-migration decision, not cosmetics: reusing the existing key string is what keeps
    // an HR admin's saved show/hide choice for that row after the summary was rebuilt around it. Only the
    // two genuinely new lines needed new keys.
    for (const preserved of ['ytdEntitled', 'broughtForward', 'adjustment', 'taken', 'pendingApproval', 'forfeited', 'available']) {
      expect(ESS_VIEW_COMPONENT_KEYS as readonly string[]).toContain(preserved);
    }
    // bcf3c0ce: the stored selections are kept (reversible) but no longer read — every line resolves visible.
    expect(resolveEssView({ taken: false, ytdEntitled: false }).taken).toBe(true);
    expect(resolveEssView({ taken: false, ytdEntitled: false }).ytdEntitled).toBe(true);
    // …and a stored value under a RETIRED key is ignored rather than throwing or leaking through.
    const legacy = resolveEssView({ unplanned: false, entitlementCalcBreakdown: false, taken: false });
    expect((legacy as Record<string, unknown>).unplanned).toBeUndefined();
    expect(legacy.taken).toBe(true);
  });

  it('every ess-gated key the panel references is a REAL component key (no typo gates nothing)', () => {
    for (const k of sectionKeys) expect(isEssViewComponentKey(k)).toBe(true);
  });

  it('the admin checklist is the panel\'s own list, in the panel\'s own order, with no leftover group', () => {
    // Groups follow ascending section order …
    const order = ENTITLEMENT_PANEL_SECTIONS.slice().sort((a, c) => a.order - c.order).map((s) => s.key);
    const groupKeys = ESS_VIEW_CHECKLIST_GROUPS.map((g) => g.key);
    expect(groupKeys).toEqual(order.filter((k) => groupKeys.includes(k)));
    // … and the trailing "Other" bucket is empty now that no key is orphaned.
    expect(groupKeys).not.toContain('other');
    // Together the groups cover every key exactly once.
    const flat = ESS_VIEW_CHECKLIST_GROUPS.flatMap((g) => g.keys);
    expect(flat.slice().sort()).toEqual([...ESS_VIEW_COMPONENT_KEYS].sort());
  });

  it('EVERY rendered row is now reachable from the configuration screen — no exceptions left', () => {
    // This used to allow two documented exceptions: the reconciliation block (a sum an HR toggle could
    // half-hide would not add up) and §1's un-gated Balance row. 1f6fd6d8 removed the reconciliation block
    // and replaced Balance with Available Balance, which IS configurable — so the exception list is empty and
    // the reporter's ask ("any field enabled or disabled in the configuration should immediately reflect in
    // the Leave Balance Summary") holds for every line without a carve-out.
    const unreachable = ENTITLEMENT_PANEL_SECTIONS.flatMap((s) => (s.fields ?? []).map((f) => ({ section: s, field: f })))
      .filter(({ section, field }) => field.essKey == null && section.essKey == null)
      .map(({ section, field }) => `${section.key}.${field.key}`);
    expect(unreachable).toEqual([]);
  });
});

describe('migration 0178 — ess_view_config column', () => {
  it('exists and round-trips a JSONB map on a fresh test DB', async () => {
    const ltId = await leaveType(uniqCode(), { available: false, forfeited: false });
    const [row] = await owner.db
      .select({ cfg: schema.leaveType.essViewConfig })
      .from(schema.leaveType)
      .where(eq(schema.leaveType.id, ltId));
    expect((row?.cfg as Record<string, boolean> | null)?.available).toBe(false);
    expect((row?.cfg as Record<string, boolean> | null)?.forfeited).toBe(false);
  });
});

describe('updateLeaveType — no writer for ess_view_config any more (bcf3c0ce)', () => {
  const stored = async (id: string) =>
    (
      await owner.db.select({ cfg: schema.leaveType.essViewConfig }).from(schema.leaveType).where(eq(schema.leaveType.id, id))
    )[0]?.cfg as Record<string, boolean> | null;

  it('a stale caller passing essViewConfig changes nothing, and the audit records no essViewConfig', async () => {
    const ltId = await leaveType(uniqCode(), { available: false });
    const stale = { id: ltId, name: uniqCode(), essViewConfig: { available: true, taken: false } };
    await updateLeaveType(adminCtx(b), stale as unknown as Parameters<typeof updateLeaveType>[1]);
    expect(await stored(ltId)).toEqual({ available: false });
    const payload = await latestEventPayload(b.tenantId, ltId, 'leave-type.updated');
    expect('essViewConfig' in ((payload?.after as Record<string, unknown> | undefined) ?? {})).toBe(false);
  });

  it('an unrelated save keeps the stored config exactly (kept so the change can be reversed)', async () => {
    const ltId = await leaveType(uniqCode(), { available: false, forfeited: false });
    await updateLeaveType(adminCtx(b), { id: ltId, name: uniqCode(), requiresDocument: true });
    expect(await stored(ltId)).toEqual({ available: false, forfeited: false });
  });
});

describe('read layer — every line visible on balances & breakdown, with stored false keys present (bcf3c0ce)', () => {
  it('a type whose stored config hid lines shows all nine on the employee\'s own balances', async () => {
    const { ctx, employmentId } = await hireEmployeeCtx();
    const hiddenId = await leaveType(uniqCode(), { available: false, taken: false, pendingApproval: false });
    const rows = await leaveBalances(ctx, employmentId);
    const row = rows.find((r) => r.leaveTypeId === hiddenId);
    expect(row, 'the type is on the list').toBeTruthy();
    for (const k of ESS_VIEW_COMPONENT_KEYS) expect(row!.essView[k], k).toBe(true);
  });

  it('leaveEntitlementBreakdown (Leave Details) shows every line and returns no HR wording', async () => {
    const { ctx, employmentId } = await hireEmployeeCtx();
    const ltId = await leaveType(uniqCode(), { forfeited: false, ytdEntitled: false });
    await owner.db
      .update(schema.leaveType)
      .set({ formulaExplanations: { taken: { description: 'Custom HR wording (fictional)', formula: 'x + y' } } })
      .where(eq(schema.leaveType.id, ltId));
    const bd = await leaveEntitlementBreakdown(ctx, employmentId, ltId, '2026-06-15');
    expect(bd).not.toBeNull();
    for (const k of ESS_VIEW_COMPONENT_KEYS) expect(bd!.essView[k], k).toBe(true);
    // The one standard explanation per line replaces HR's text: the read returns none, so every surface draws
    // leave.breakdown.summaryTip.<line>.
    expect(Object.keys(bd!.formulaExplanations).sort()).toEqual([...ESS_VIEW_COMPONENT_KEYS].sort());
    for (const k of ESS_VIEW_COMPONENT_KEYS) expect(bd!.formulaExplanations[k], k).toBeNull();
  });
});

describe('gating contract — the /me panels and the admin view now show the same lines', () => {
  it('applyEssConfig=true no longer hides anything, because the resolved view is all-visible', () => {
    const essView = resolveEssView({ available: false, forfeited: false });
    for (const k of ESS_VIEW_COMPONENT_KEYS) {
      expect(show(true, essView, k), k).toBe(true);
      expect(show(false, essView, k), k).toBe(true);
    }
  });
});
