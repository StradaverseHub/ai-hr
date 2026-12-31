/**
 * cc6006e7 stage 1 · REPLACEMENT CREDIT CONFIGURATION.
 *
 * What the configuration page does: save the settings, of one company or of several at once (through `writeToilPoliciesTx`,
 * core/toil.ts, still their one writer), start one or several companies, stop one, choose who may ask with the shared Select Eligible Employees panel, count and list them, and read the
 * change history.
 *
 * WHO. Every function asks for an HR administrator AND for a company that administrator manages, here in the service:
 * hiding a button is not a control. The company list is `adminCompaniesTx` (core/read.ts), the one the page's own company
 * selector is built from. Lists of people are further limited to the companies whose staff the session may view on the
 * directory, exactly as the entitlement tables' panel is.
 *
 * WHO MAY ASK has one owner, core/replacement-eligibility.ts: the number, the list and the gate use its condition.
 *
 * Inside the leave pack's drift boundary; outside callers go through packs/leave/service.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent, appendEvents } from '../db/events';
import { uuidArrayParam } from '../db/sql-arrays';
import { domainEvent, employment, leaveType, person, toilPolicy, type ReplacementRequestEligibility } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { todayInKualaLumpur } from '../lib/hr-date';
import { PERSONNEL_EMPLOYMENT_TYPES } from '../lib/personnel-choice-vocabulary';
import { sameReplacementCreditSettings, withReplacementCreditChanges, type ReplacementCreditChanges } from '../lib/replacement-credit-companies';
import { checkReplacementCreditSettings, type ReplacementCreditProblem, type ReplacementCreditSettings } from '../lib/replacement-credit-settings';
import {
  REQUEST_SELECTION_AXES,
  REQUEST_SELECTION_ID_AXES,
  legacyRequestChoiceView,
  type RequestSelectionCriteria,
} from '../lib/replacement-request-selection';
import { lockAccessConfigurationWriteTx } from './access-configuration-lock';
import { actorDisplayNamesTx } from './actor-display-names';
import {
  EmployeeSelectionError,
  IN_WORKFORCE_SCOPE,
  SELECTION_UUID as UUID,
  activeOn,
  cleanSelectionCursor,
  cleanSelectionFilter,
  cleanSelectionOps,
  listSelectedEmployeesTx,
  searchEmployeeSelectionTx,
  selectionTickedCondition,
  type SelectionFilter,
  type SelectionInput,
  type SelectionOp,
  type SelectionSearchResult,
  type TableEmployee,
} from './employee-selection';
import { EMPLOYMENT_STATUSES } from './employment-status';
import { assertModuleEnabled } from './entitlements';
import { leaveCreditRegisterLive } from './leave-credit-live';
import { lockLeaveDependencyConfigurationWaitTx } from './leave-dependency-lock';
import type { OrgCriteria } from './org-criteria';
import { adminCompaniesTx, countOfferedByOwnConditionsTx } from './read';
import { asEligibilityList, mayAskCondition, savedRequestMembersCondition, type ReplacementRequestChoice } from './replacement-eligibility';
import {
  ReplacementLeaveLinkError,
  askingPoliciesTx,
  assignedCondition,
  audienceCondition,
  followBlockingTablesTx,
  followCountsTx,
  type FollowBlockingTable,
  type FollowCounts,
} from './replacement-leave-link';
import {
  ToilPolicyStaleError,
  ToilSweepForbiddenError,
  ensureReplacementLeaveTypeForSweepTx,
  findReplacementLeaveTypeIdTx,
  lockedToilPoliciesTx,
  staleToilPolicies,
  writeToilPoliciesTx,
  type ToilPolicyInput,
} from './toil';

// ── Authority ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The caller's context, copied (a caller cannot change its roles while the call runs), for an HR administrator with the
 *  Replacement Credit module on. */
function administrator(ctx: SessionContext): SessionContext {
  const own = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map((grant) => ({ ...grant })) };
  if (!isAdmin({ ...own, roles: own.roles ?? (own.grants ?? []).map((g) => g.role) }))
    throw new ToilSweepForbiddenError('Only an HR administrator may change the replacement-leave settings.');
  assertModuleEnabled(own, 'toil');
  return own;
}

/** Every company must be one this administrator manages: one that is not refuses them all, the same way whether it exists or
 *  not. Each is returned once, by name. One statement whatever the number. */
async function assertCompaniesTx(tx: Tx, companyIds: readonly string[]): Promise<{ id: string; name: string }[]> {
  const asked = new Set(companyIds);
  const found = asked.size > 0 && [...asked].every((id) => UUID.test(id)) ? (await adminCompaniesTx(tx)).filter((c) => asked.has(c.id)) : [];
  if (asked.size === 0 || found.length !== asked.size) throw new ToilSweepForbiddenError('Choose a company you manage.');
  return found;
}
const assertCompanyTx = async (tx: Tx, companyId: string) => (await assertCompaniesTx(tx, [companyId]))[0];

const policyOfTx = async (tx: Tx, companyId: string) =>
  (await tx.select().from(toilPolicy).where(eq(toilPolicy.companyId, companyId)).limit(1))[0] ?? null;

// ── Start and Stop ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * START USING REPLACEMENT CREDIT IN ONE COMPANY OR SEVERAL, OR STOP IT IN ONE: `enabled`, and nothing else.
 *
 * A company that is off has no settings on screen and an ordinary save keeps `enabled` as it is, so this is the only way the
 * page turns a company on or off, confirmed by a person and recorded as its own event, one per company.
 *
 * Start: a manager can choose replacement leave on the roster and HR can add a credit. The tenant's REPLACEMENT leave type
 * is created when there is none, as switching on always did. Whether employees may ask stays its own switch, off for a
 * company that never had settings, and with it who has Replacement Leave where that type follows this configuration
 * (core/replacement-leave-link.ts reads both on the day). Several companies start in one transaction: all of them, or none.
 *
 * Stop: nobody can earn or ask for a new credit, and a request still waiting cannot be approved (`bankToilCreditTx` refuses
 * it), only rejected or cancelled. Credits already held are untouched: the expiry and year-end runs read what was frozen on
 * each credit, not this switch. One company at a time, because its confirmation counts that company's waiting requests.
 *
 * Already in the asked state: that company is not written and gets no event; `changed` is false when no company changed.
 */
export async function setReplacementCreditInUse(
  ctx: SessionContext,
  p: { companyId: string; inUse: boolean } | { companyIds: readonly string[]; inUse: true },
): Promise<{ changed: boolean }> {
  const own = administrator(ctx);
  const inUse = p.inUse === true;
  const asked = 'companyIds' in p ? [...p.companyIds] : [p.companyId];
  if (!inUse && 'companyIds' in p) throw new Error('Stop using Replacement Credit in one company at a time.');
  return withTenant(own, async (tx) => {
    const companies = await assertCompaniesTx(tx, asked);
    await lockAccessConfigurationWriteTx(tx, own.tenantId);
    await lockLeaveDependencyConfigurationWaitTx(tx, own.tenantId);
    const ids = companies.map((c) => c.id);
    const stored = new Map((await tx.select({ companyId: toilPolicy.companyId, enabled: toilPolicy.enabled }).from(toilPolicy).where(inArray(toilPolicy.companyId, ids))).map((r) => [r.companyId, r.enabled]));
    const changing = ids.filter((id) => (stored.get(id) ?? false) !== inUse);
    if (changing.length === 0) return { changed: false };
    const rows = await tx
      .insert(toilPolicy)
      .values(changing.map((companyId) => ({ tenantId: own.tenantId, companyId, enabled: inUse })))
      .onConflictDoUpdate({ target: toilPolicy.companyId, set: { enabled: inUse, updatedAt: new Date() } })
      .returning({ id: toilPolicy.id, companyId: toilPolicy.companyId });
    if (inUse) await ensureReplacementLeaveTypeForSweepTx(tx, own);
    await appendEvents(
      tx,
      rows.map((row) => ({
        tenantId: own.tenantId,
        aggregateType: 'toil-policy',
        aggregateId: row.id,
        eventType: inUse ? 'toil-policy.started' : 'toil-policy.stopped',
        actor: actorOf(own),
        payload: { companyId: row.companyId, enabled: inUse, previous: { enabled: stored.get(row.companyId) ?? false } },
      })),
    );
    return { changed: true };
  });
}

// ── The page's Save ────────────────────────────────────────────────────────────────────────────────────────────────

/** A save was refused because of one of the companies in it, and nothing was saved in any of them. Another change saved in
 *  between is `ToilPolicyStaleError`. */
export class ReplacementCreditSaveError extends Error {
  constructor(
    /** 'not_in_use': the company does not use Replacement Credit. 'invalid': its settings with the changes in place break a
     *  rule (`problems`). */
    readonly code: 'not_in_use' | 'invalid',
    /** By name, in the order of the company list. */
    readonly companies: readonly string[],
    readonly problems: readonly ReplacementCreditProblem[] = [],
  ) {
    super(
      code === 'not_in_use'
        ? `${companies.join(', ')}: Replacement Credit is not in use, so nothing was saved. Start using it first.`
        : `These settings do not suit ${companies.join(', ')}, so nothing was saved.`,
    );
    this.name = 'ReplacementCreditSaveError';
  }
}

/**
 * SAVE THE SETTINGS OF ONE COMPANY OR OF SEVERAL (29246f3d stage 2): `changes` holds only what HR touched, and every company
 * keeps its own value of everything else.
 *
 * All of them are saved, or none. Every company must be one the administrator manages and must use Replacement Credit, and the
 * save must be of the settings the page was drawn from (`version`, compared under the writer's locks). Each company's settings
 * with the changes in place then pass the check a save of that company alone passes, and the writer checks every value again.
 * What refuses is named. A company that already holds every new value is left as it is, with no event.
 *
 * `enabled`, automatic credits, carry forward and who may ask are not part of the page's Save: a value for one of them is left
 * out here whatever the caller sent, and the writer keeps the stored one.
 *
 * The statements do not grow with the number of companies.
 */
export async function saveReplacementCreditSettingsForCompanies(
  ctx: SessionContext,
  p: { versions: readonly { companyId: string; version: string }[]; changes: ReplacementCreditChanges },
): Promise<{ versions: { companyId: string; version: string }[]; premiumEquivalentWarning?: string }> {
  const own = administrator(ctx);
  const drawn = new Map(p.versions.map((v) => [v.companyId, v.version]));
  const changes = { ...p.changes };
  return withTenant(own, async (tx) => {
    const companies = await assertCompaniesTx(tx, [...drawn.keys()]);
    const versions = companies.map((c) => ({ companyId: c.id, version: drawn.get(c.id)! }));
    const stored = await lockedToilPoliciesTx(tx, own, companies.map((c) => c.id));
    const names = (of: (companyId: string) => boolean) => companies.filter((c) => of(c.id)).map((c) => c.name);

    const off = names((id) => !stored.get(id)?.enabled);
    if (off.length) throw companies.length === 1 ? new Error('This company does not use Replacement Credit. Start using it first.') : new ReplacementCreditSaveError('not_in_use', off);
    const stale = staleToilPolicies(stored, versions);
    if (stale.length) throw new ToilPolicyStaleError(companies.length === 1 ? [] : names((id) => stale.includes(id)));

    const inputs: ToilPolicyInput[] = [];
    const refused: { name: string; problems: ReplacementCreditProblem[] }[] = [];
    for (const c of companies) {
      const before = stored.get(c.id)!;
      const read = checkReplacementCreditSettings(withReplacementCreditChanges(before, changes));
      if (!read.ok) refused.push({ name: c.name, problems: read.problems });
      else if (!sameReplacementCreditSettings(read.settings, before)) inputs.push({ companyId: c.id, ...read.settings });
    }
    if (refused.length) throw new ReplacementCreditSaveError('invalid', refused.map((r) => r.name), refused.flatMap((r) => r.problems));

    const written = await writeToilPoliciesTx(tx, own, stored, inputs);
    const newer = new Map(written.map((w) => [w.companyId, w.version]));
    return {
      versions: versions.map((v) => ({ ...v, version: newer.get(v.companyId) ?? v.version })),
      premiumEquivalentWarning: written.find((w) => w.premiumEquivalentWarning)?.premiumEquivalentWarning,
    };
  });
}

/** Save the settings of one company, every setting at once: the one-company case of the save above. */
export async function saveReplacementCreditSettings(
  ctx: SessionContext,
  p: { companyId: string; settings: ReplacementCreditSettings; expectedVersion: string },
): Promise<{ version: string; premiumEquivalentWarning?: string }> {
  administrator(ctx);
  const read = checkReplacementCreditSettings(p.settings);
  if (!read.ok) throw new Error('Some of these settings are missing or out of range, so nothing was saved. Reload the page and try again.');
  const saved = await saveReplacementCreditSettingsForCompanies(ctx, { versions: [{ companyId: p.companyId, version: String(p.expectedVersion) }], changes: read.settings });
  return { version: saved.versions[0].version, premiumEquivalentWarning: saved.premiumEquivalentWarning };
}

// ── The choice of who may ask ──────────────────────────────────────────────────────────────────────────────────────

export type RequestSelectionView = {
  /** 'earlier': no choice was saved with the panel yet, so the older stored value decides. */
  source: 'earlier' | 'saved';
  mode: 'criteria' | 'named';
  criteria: RequestSelectionCriteria;
  /** Employees named: the saved list, or the people an older value names. */
  namedCount: number;
  /** An older value that says "these filters, and also these people". */
  filtersAndNamed: boolean;
  /** An older value whose company list leaves out its own company, so its filters match nobody. */
  otherCompanyOnly: boolean;
  /** Send back as `expectedVersion`. */
  version: string;
};

type StoredChoice = ReplacementRequestChoice & { memberCount: number; memberDigest: string };

/** The stored choice and which members it names, as one version. Two short reads of one policy. */
async function storedChoiceTx(tx: Tx, companyId: string): Promise<(StoredChoice & { enabled: boolean }) | null> {
  const row = await policyOfTx(tx, companyId);
  if (!row) return null;
  const [members] = Array.from(
    await tx.execute<{ n: number; digest: string }>(sql`select count(*)::int as n,
      md5(coalesce(string_agg(rm.employment_id::text, ',' order by rm.employment_id), '')) as digest
      from toil_request_member rm where rm.policy_id = ${row.id}::uuid`),
  );
  return { ...row, memberCount: Number(members?.n ?? 0), memberDigest: members?.digest ?? '' };
}

const versionOf = (c: StoredChoice): string =>
  createHash('sha256')
    .update(JSON.stringify([c.requestSelectionMode ?? null, c.requestCriteria ?? null, c.requestEligibility ?? null, c.memberDigest]))
    .digest('hex');

/** The choice in the page's words, without the version only an editor needs. */
function choiceViewOf(c: ReplacementRequestChoice & { memberCount: number }): Omit<RequestSelectionView, 'version'> {
  if (c.requestSelectionMode === 'criteria' || c.requestSelectionMode === 'named') {
    return {
      source: 'saved',
      mode: c.requestSelectionMode,
      criteria: (c.requestCriteria ?? {}) as RequestSelectionCriteria,
      namedCount: c.requestSelectionMode === 'named' ? c.memberCount : 0,
      filtersAndNamed: false,
      otherCompanyOnly: false,
    };
  }
  return { source: 'earlier', ...legacyRequestChoiceView(c.requestEligibility, c.companyId) };
}
const viewOf = (c: StoredChoice): RequestSelectionView => ({ ...choiceViewOf(c), version: versionOf(c) });

/** Who the panel may list at all: this company's staff, within the companies whose staff the session may view. */
const populationOf = (companyId: string): SQL => sql`(employment.company_id = ${companyId}::uuid and ${IN_WORKFORCE_SCOPE})`;

/** Ticked before any pending change: the saved list, or the people an older value names. A saved choice of filters names
 *  nobody; the panel turns the filters into ticks itself when HR switches to a list. */
function savedTicks(c: ReplacementRequestChoice | null): SQL {
  if (c?.requestSelectionMode === 'named') return savedRequestMembersCondition(c.id);
  if (c && c.requestSelectionMode == null) {
    const named = asEligibilityList(c.requestEligibility?.employmentIds).filter((id) => UUID.test(id));
    if (named.length) return sql`employment.id = any(${uuidArrayParam(named)})`;
  }
  return sql`false`;
}

/**
 * Only the panel's own filters, with values of the right kind. Anything else is REFUSED, never dropped: a restriction that
 * went missing on the way in would let more people ask than HR chose.
 */
function offeredCriteria(raw: unknown): RequestSelectionCriteria {
  const invalid = () => new EmployeeSelectionError('invalid', 'Choose valid filters.');
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw invalid();
  const out: RequestSelectionCriteria = {};
  for (const [name, value] of Object.entries(raw)) {
    if (value == null || value === '' || (Array.isArray(value) && value.length === 0)) continue;
    const axis = REQUEST_SELECTION_AXES.find((a) => a === name);
    if (!axis) throw new EmployeeSelectionError('invalid', 'One of these filters cannot be used here. Reload the page and choose again.');
    if (!Array.isArray(value) || value.length > FILTER_VALUES_MAX || value.some((v) => typeof v !== 'string' || !v.trim() || v.length > 200)) throw invalid();
    const values = [...new Set(value as string[])];
    const known =
      axis === 'employmentTypes'
        ? values.every((v) => (PERSONNEL_EMPLOYMENT_TYPES as readonly string[]).includes(v))
        : axis === 'employmentStatuses'
          ? values.every((v) => (EMPLOYMENT_STATUSES as readonly string[]).includes(v))
          : !REQUEST_SELECTION_ID_AXES.includes(axis) || values.every((v) => UUID.test(v));
    if (!known) throw invalid();
    out[axis] = values;
  }
  return out;
}
const FILTER_VALUES_MAX = 500;

export type ReplacementRequestOverview = {
  selection: RequestSelectionView;
  /** Active employees of the company whom the stored choice lets ask today, and all active employees. */
  mayAsk: number;
  active: number;
  /** Requests waiting for a decision, counted up to `PENDING_COUNT_CAP`. */
  pendingRequests: number;
  pendingCapped: boolean;
};
export const PENDING_COUNT_CAP = 1_000;

/** Section 4 of the page and the Stop confirmation's number, for one company that has settings. Null when it has none. */
export async function replacementRequestOverview(
  ctx: SessionContext,
  p: { companyId: string; today?: string },
): Promise<ReplacementRequestOverview | null> {
  const own = administrator(ctx);
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(own, async (tx) => {
    const { id: companyId } = await assertCompanyTx(tx, p.companyId);
    const choice = await storedChoiceTx(tx, companyId);
    if (!choice) return null;
    const [n] = Array.from(
      await tx.execute<{ may_ask: number; active: number; pending: number }>(sql`select
        (select count(*)::int from employment where ${IN_WORKFORCE_SCOPE} and ${mayAskCondition(choice, today)}) as may_ask,
        (select count(*)::int from employment where ${populationOf(companyId)} and ${activeOn(today)}) as active,
        (select count(*)::int from (select 1 from replacement_leave_request pr join employment pe on pe.id = pr.employment_id
           where pr.status = 'pending' and pe.company_id = ${companyId}::uuid limit ${PENDING_COUNT_CAP + 1}) pc) as pending`),
    );
    const pending = Number(n?.pending ?? 0);
    return {
      selection: viewOf(choice),
      mayAsk: Number(n?.may_ask ?? 0),
      active: Number(n?.active ?? 0),
      pendingRequests: Math.min(pending, PENDING_COUNT_CAP),
      pendingCapped: pending > PENDING_COUNT_CAP,
    };
  });
}

/** ONE PAGE OF THE PANEL for one company: the shared search (core/employee-selection.ts) over that company's staff. */
export async function searchReplacementRequestSelection(
  ctx: SessionContext,
  p: { companyId: string; filter: unknown; ops: unknown; after?: unknown; today?: string },
): Promise<SelectionSearchResult> {
  const own = administrator(ctx);
  const filter = { search: cleanSelectionFilter(p.filter).search, criteria: offeredCriteria((p.filter as SelectionFilter | null)?.criteria) as OrgCriteria };
  const ops = cleanOps(p.ops);
  const after = cleanSelectionCursor(p.after);
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(own, async (tx) => {
    const { id: companyId } = await assertCompanyTx(tx, p.companyId);
    const choice = await policyOfTx(tx, companyId);
    return searchEmployeeSelectionTx(tx, {
      population: populationOf(companyId),
      saved: savedTicks(choice),
      filter,
      ops,
      after,
      asOf: today,
      withOrganisation: true,
    });
  });
}

/** The panel's pending changes, their filters read by the same rule as the panel's own. */
function cleanOps(raw: unknown): SelectionOp[] {
  return cleanSelectionOps(raw).map((op, i) =>
    'filter' in op ? { ...op, filter: { ...op.filter, criteria: offeredCriteria((raw as { filter?: { criteria?: unknown } }[])[i]?.filter?.criteria) as OrgCriteria } } : op,
  );
}

/** "VIEW LIST": who may ask today under the stored choice, a keyset page at a time. The condition the number counts. */
export async function listReplacementRequestEmployees(
  ctx: SessionContext,
  p: { companyId: string; after?: unknown; today?: string },
): Promise<{ rows: TableEmployee[]; more: boolean }> {
  const own = administrator(ctx);
  const after = cleanSelectionCursor(p.after);
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(own, async (tx) => {
    const { id: companyId } = await assertCompanyTx(tx, p.companyId);
    const choice = await policyOfTx(tx, companyId);
    if (!choice) return { rows: [], more: false };
    return listSelectedEmployeesTx(tx, {
      condition: sql`${IN_WORKFORCE_SCOPE} and ${mayAskCondition(choice, today)}`,
      after,
      asOf: today,
      withOrganisation: true,
    });
  });
}

/** An event keeps at most this many of the employees one save added and removed; the counts are always exact. */
const EVENT_MEMBER_LIMIT = 500;

export type SavedRequestSelection = { mode: 'criteria' | 'named'; memberCount: number | null };

/**
 * SAVE WHO MAY ASK, the one write behind the panel's "Save Selection".
 *
 * Everyone matching the filters: the filters are stored and answered on the day of each request, later joiners included.
 * Only the employees ticked: the ticked set is computed here, in SQL, from the saved list and the panel's changes, within
 * this company and active today, and stored as a fixed list.
 *
 * The older stored value is left as it is and no longer read (migration 10570). The policy row is written every time, also
 * when only the list changed, because a reviewed request is checked against that row's version (core/replacement-request.ts).
 *
 * Refused, with nothing written: a company the caller does not manage or that does not use Replacement Credit, a filter the
 * panel does not offer, an empty list, or a choice somebody else changed since the panel opened.
 */
export async function saveReplacementRequestSelection(
  ctx: SessionContext,
  p: { companyId: string; selection: SelectionInput; expectedVersion?: string; today?: string },
): Promise<SavedRequestSelection> {
  const own = administrator(ctx);
  const today = p.today ?? todayInKualaLumpur();
  if (p.selection.mode !== 'criteria' && p.selection.mode !== 'named')
    throw new EmployeeSelectionError('invalid', 'Choose who may ask: everyone matching the filters, or only the employees ticked.');
  const criteria = p.selection.mode === 'criteria' ? offeredCriteria(p.selection.criteria) : null;
  const ops = p.selection.mode === 'named' ? cleanOps(p.selection.ops) : [];
  return withTenant(own, async (tx) => {
    const { id: companyId } = await assertCompanyTx(tx, p.companyId);
    await lockAccessConfigurationWriteTx(tx, own.tenantId);
    await lockLeaveDependencyConfigurationWaitTx(tx, own.tenantId);
    const before = await storedChoiceTx(tx, companyId);
    if (!before?.enabled) throw new EmployeeSelectionError('invalid', 'This company does not use Replacement Credit. Start using it first.');
    if (p.expectedVersion !== undefined && p.expectedVersion !== versionOf(before))
      throw new EmployeeSelectionError('stale', 'This selection was changed after you opened it, so nothing was saved. Reload the page and choose again.');

    let memberIds: string[] = [];
    if (criteria === null) {
      const picked = Array.from(
        await tx.execute<{ id: string }>(sql`select employment.id from employment
          where ${populationOf(companyId)} and ${activeOn(today)} and ${selectionTickedCondition(savedTicks(before), ops, today)}`),
      );
      if (picked.length === 0)
        throw new EmployeeSelectionError('empty_named', 'Tick at least one employee, or choose "Everyone matching these filters".');
      memberIds = picked.map((r) => r.id);
    }
    await tx
      .update(toilPolicy)
      .set({ requestSelectionMode: p.selection.mode, requestCriteria: criteria, updatedAt: new Date() })
      .where(eq(toilPolicy.id, before.id));
    const removed = Array.from(
      await tx.execute<{ id: string }>(sql`delete from toil_request_member where policy_id = ${before.id}::uuid
        and not (employment_id = any(${uuidArrayParam(memberIds)})) returning employment_id as id`),
    ).map((r) => r.id);
    const added = memberIds.length
      ? Array.from(
          await tx.execute<{ id: string }>(sql`insert into toil_request_member (tenant_id, policy_id, employment_id)
            select ${own.tenantId}::uuid, ${before.id}::uuid, m.id from unnest(${uuidArrayParam(memberIds)}) as m(id)
            on conflict (policy_id, employment_id) do nothing returning employment_id as id`),
        ).map((r) => r.id)
      : [];
    const memberCount = criteria === null ? memberIds.length : null;
    await appendEvent(tx, {
      tenantId: own.tenantId,
      aggregateType: 'toil-policy',
      aggregateId: before.id,
      eventType: 'toil-policy.request-selection-saved',
      actor: actorOf(own),
      payload: {
        companyId,
        mode: p.selection.mode,
        criteria,
        memberCount,
        added: added.slice(0, EVENT_MEMBER_LIMIT),
        addedCount: added.length,
        removed: removed.slice(0, EVENT_MEMBER_LIMIT),
        removedCount: removed.length,
        previous: {
          mode: before.requestSelectionMode ?? null,
          criteria: before.requestCriteria ?? null,
          memberCount: before.requestSelectionMode === 'named' ? before.memberCount : null,
          // The older value this save takes over from; null once a choice was saved with the panel.
          requestEligibility: before.requestSelectionMode == null ? (before.requestEligibility ?? null) : null,
        },
      },
    });
    return { mode: p.selection.mode, memberCount };
  });
}

// ── Change history ─────────────────────────────────────────────────────────────────────────────────────────────────

export const HISTORY_PAGE = 20;
/** Employees named per change; the count beside them is exact. */
const HISTORY_NAMES = 5;

export type HistoryChoice =
  | { mode: 'criteria'; criteria: RequestSelectionCriteria }
  | { mode: 'named'; count: number }
  /** `otherCompanyOnly`: its filters named only other companies, so they matched nobody here. */
  | { mode: 'earlier'; criteria: RequestSelectionCriteria; namedCount: number; otherCompanyOnly: boolean };

export type ReplacementCreditHistoryEntry = {
  id: string;
  /** Send back as `before` for the next page. */
  sequence: number;
  /** ISO instant. */
  at: string;
  /** The person's name, or null for the system or a person who can no longer be named. */
  by: string | null;
  kind: 'started' | 'stopped' | 'settings' | 'selection' | 'other';
  /** Settings: each value that changed. `from` is undefined on an entry written before old values were recorded. */
  changes: { field: string; from?: string | number | boolean | null; to: string | number | boolean | null }[];
  /** False when the entry carries new values only. */
  previousRecorded: boolean;
  selection: { from: HistoryChoice | null; to: HistoryChoice; added: string[]; addedCount: number; removed: string[]; removedCount: number } | null;
};

/** The settings an entry can show, in the page's own order. A payload field not listed here is not shown. 'expiryFixedDate'
 *  is the month and the day of a fixed calendar expiry date as one value, "12-31": half of it changed is a changed date. */
export const HISTORY_SETTING_FIELDS = [
  'accrualBasis', 'extendedHoursEnabled', 'extendedHalfDayMinutes', 'extendedFullDayMinutes', 'extendedBreakMinutes', 'extendedGraceMinutes',
  'allowFirstScheduleEligible', 'expiryBasis', 'expiryUnit', 'expiryMonths', 'expiryDays', 'expiryFixedDate', 'onExpiry', 'carryForwardAtYearEnd',
  'employeeRequestEnabled', 'enabled', 'autoAccrueOnApproval', 'replacementLeaveFrom',
] as const;

type Json = Record<string, unknown>;
const objectOf = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const idsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && UUID.test(x)) : []);
const plain = (v: unknown): string | number | boolean | null =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : null;
/** A payload with its fixed calendar date as the one value the history shows. Nothing is added where none was recorded. */
const withFixedDate = (v: Json): Json =>
  'expiryFixedMonth' in v ? { ...v, expiryFixedDate: v.expiryFixedMonth && v.expiryFixedDay ? `${v.expiryFixedMonth}-${v.expiryFixedDay}` : null } : v;

function choiceOf(v: Json, companyId: string): HistoryChoice | null {
  if (v.mode === 'criteria') return { mode: 'criteria', criteria: objectOf(v.criteria) as RequestSelectionCriteria };
  if (v.mode === 'named') return { mode: 'named', count: Number(v.memberCount ?? 0) };
  if (!('requestEligibility' in v)) return null;
  const earlier = legacyRequestChoiceView(v.requestEligibility as ReplacementRequestEligibility | null, companyId);
  return { mode: 'earlier', criteria: earlier.criteria, namedCount: earlier.namedCount, otherCompanyOnly: earlier.otherCompanyOnly };
}

/**
 * CHANGE HISTORY of one company's configuration: who changed what, newest first, a page at a time. It reads the policy's
 * own events. They carry no employee, so row security shows them to every HR administrator of the tenant: the company check
 * here is what keeps one company's history from an administrator of another.
 */
export async function listReplacementCreditHistory(
  ctx: SessionContext,
  p: { companyId: string; before?: number },
): Promise<{ entries: ReplacementCreditHistoryEntry[]; more: boolean }> {
  const own = administrator(ctx);
  const before = Number.isSafeInteger(p.before) && p.before! > 0 ? p.before! : null;
  return withTenant(own, async (tx) => {
    const { id: companyId } = await assertCompanyTx(tx, p.companyId);
    const policy = await policyOfTx(tx, companyId);
    if (!policy) return { entries: [], more: false };
    const rows = await tx
      .select({
        id: domainEvent.id,
        sequence: domainEvent.sequence,
        at: domainEvent.occurredAt,
        type: domainEvent.eventType,
        actorId: domainEvent.actorId,
        payload: domainEvent.payload,
      })
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.tenantId, own.tenantId),
          eq(domainEvent.aggregateType, 'toil-policy'),
          eq(domainEvent.aggregateId, policy.id),
          before === null ? undefined : lt(domainEvent.sequence, before),
        ),
      )
      .orderBy(desc(domainEvent.sequence))
      .limit(HISTORY_PAGE + 1);
    const page = rows.slice(0, HISTORY_PAGE);
    const actors = await actorDisplayNamesTx(tx, page.map((r) => r.actorId));
    const shown = [...new Set(page.flatMap((r) => {
      const v = objectOf(r.payload);
      return [...idsOf(v.added).slice(0, HISTORY_NAMES), ...idsOf(v.removed).slice(0, HISTORY_NAMES)];
    }))];
    const people = shown.length
      ? await tx.select({ id: employment.id, name: person.fullName }).from(employment).innerJoin(person, eq(person.id, employment.personId)).where(inArray(employment.id, shown))
      : [];
    const nameOf = new Map(people.map((r) => [r.id, r.name]));
    const named = (v: unknown) => idsOf(v).slice(0, HISTORY_NAMES).flatMap((id) => nameOf.get(id) ?? []);

    return {
      more: rows.length > HISTORY_PAGE,
      entries: page.map((r): ReplacementCreditHistoryEntry => {
        const v = withFixedDate(objectOf(r.payload));
        const previousRecorded = v.previous !== undefined && v.previous !== null;
        const previous = withFixedDate(objectOf(v.previous));
        const kind = ({
          'toil-policy.started': 'started',
          'toil-policy.stopped': 'stopped',
          'toil-policy.updated': 'settings',
          'toil-policy.request-selection-saved': 'selection',
        } as const)[r.type] ?? 'other';
        const changes = kind !== 'settings' ? [] : HISTORY_SETTING_FIELDS.flatMap((field): ReplacementCreditHistoryEntry['changes'] => {
          if (v[field] === undefined) return [];
          const to = plain(v[field]);
          if (!previousRecorded) return to === null ? [] : [{ field, to }];
          const from = plain(previous[field]);
          return from === to ? [] : [{ field, from, to }];
        });
        // A save made before the panel existed (or by a script) carried the older choice among the settings.
        const olderChoice = kind === 'settings' && v.requestEligibility !== undefined
          && !(previousRecorded && JSON.stringify(previous.requestEligibility ?? null) === JSON.stringify(v.requestEligibility));
        const to = kind === 'selection' ? choiceOf(v, companyId) : olderChoice ? choiceOf({ requestEligibility: v.requestEligibility }, companyId) : null;
        return {
          id: r.id,
          sequence: r.sequence,
          at: r.at.toISOString(),
          by: (r.actorId && actors.get(r.actorId.toLowerCase())) || null,
          kind,
          changes,
          previousRecorded,
          selection: to && {
            from: previousRecorded ? choiceOf(kind === 'selection' ? previous : { requestEligibility: previous.requestEligibility ?? null }, companyId) : null,
            to,
            added: named(v.added),
            addedCount: Number(v.addedCount ?? 0),
            removed: named(v.removed),
            removedCount: Number(v.removedCount ?? 0),
          },
        };
      }),
    };
  });
}

// ── Replacement Leave that follows this configuration (b3a88b4c) ─────────────────────────────────────────────────────

export type ReplacementCreditCompany = {
  id: string;
  name: string;
  /** The company uses Replacement Credit, and its employees may ask for a credit. */
  inUse: boolean;
  requestsOn: boolean;
  /** The stored choice of who may ask; null for a company that never had settings. */
  selection: Omit<RequestSelectionView, 'version'> | null;
  /** Active employees who see and may use Replacement Leave today because the company selects them, and all active ones. */
  eligible: number;
  active: number;
};

/**
 * EVERY COMPANY THE ADMINISTRATOR MANAGES, and whom each selects: the read-only list on Replacement Leave's Employee
 * Assignment tab. Four statements whatever the number of companies. The number is the condition "View list" counts, and 0
 * for a company whose employees may not ask (owner decision D5) or that does not use Replacement Credit.
 */
export async function replacementCreditCompanies(ctx: SessionContext, p: { today?: string } = {}): Promise<ReplacementCreditCompany[]> {
  const own = administrator(ctx);
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(own, async (tx) => {
    const companies = await adminCompaniesTx(tx);
    if (companies.length === 0) return [];
    const ids = uuidArrayParam(companies.map((c) => c.id));
    const policies = await tx.select().from(toilPolicy).where(sql`${toilPolicy.companyId} = any(${ids})`);
    const members = new Map(
      Array.from(
        await tx.execute<{ id: string; n: number }>(sql`select rm.policy_id as id, count(*)::int as n from toil_request_member rm
          where rm.policy_id = any(${uuidArrayParam(policies.map((c) => c.id))}) group by rm.policy_id`),
      ).map((r) => [r.id, Number(r.n)]),
    );
    const asking = policies.filter((c) => c.enabled && c.employeeRequestEnabled);
    const counts = new Map(
      Array.from(
        await tx.execute<{ id: string; active: number; eligible: number }>(sql`select employment.company_id as id,
            count(*) filter (where ${activeOn(today)})::int as active,
            count(*) filter (where ${assignedCondition(asking, today)})::int as eligible
          from employment where employment.company_id = any(${ids}) and ${IN_WORKFORCE_SCOPE} group by employment.company_id`),
      ).map((r) => [r.id, r]),
    );
    const policyOf = new Map(policies.map((c) => [c.companyId, c]));
    return companies.map((c) => {
      const policy = policyOf.get(c.id);
      return {
        id: c.id,
        name: c.name,
        inUse: policy?.enabled ?? false,
        requestsOn: policy?.employeeRequestEnabled ?? false,
        selection: policy ? choiceViewOf({ ...policy, memberCount: members.get(policy.id) ?? 0 }) : null,
        eligible: Number(counts.get(c.id)?.eligible ?? 0),
        active: Number(counts.get(c.id)?.active ?? 0),
      };
    });
  });
}

export type ReplacementLeaveSetup = {
  /** "Follow RL Credit" is ticked. */
  follows: boolean;
  /** "Used by 2 of 3 companies": over the companies the administrator manages. */
  inUse: number;
  companies: number;
  /** The entitlement tables that still give the type days, now or later. */
  tables: FollowBlockingTable[];
};

/**
 * WHERE REPLACEMENT LEAVE'S DAYS COME FROM, for the leave type's own screens: the box, and whether the type has settings of
 * its own to show. Null, and then those screens are as they always were, on an account without the Replacement Credit add-on
 * and for any type approved credits are not added to. A constant number of statements.
 */
export async function replacementLeaveSetup(ctx: SessionContext, p: { leaveTypeId: string; today?: string }): Promise<ReplacementLeaveSetup | null> {
  if (!leaveCreditRegisterLive(ctx)) return null;
  const own = administrator(ctx);
  return withTenant(own, async (tx) => {
    if ((await findReplacementLeaveTypeIdTx(tx, own.tenantId)) !== p.leaveTypeId) return null;
    const [type] = await tx.select({ follows: leaveType.followReplacementCredit }).from(leaveType).where(eq(leaveType.id, p.leaveTypeId)).limit(1);
    if (!type) return null;
    const tables = await followBlockingTablesTx(tx, p.leaveTypeId, p.today ?? todayInKualaLumpur());
    const companies = await adminCompaniesTx(tx);
    const [used] = companies.length
      ? await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(toilPolicy)
          .where(and(eq(toilPolicy.enabled, true), sql`${toilPolicy.companyId} = any(${uuidArrayParam(companies.map((c) => c.id))})`))
      : [];
    return { follows: type.follows, inUse: Number(used?.n ?? 0), companies: companies.length, tables };
  });
}

export type FollowReplacementCreditPreview =
  /** Entitlement tables still give days: the box cannot be ticked. */
  | { tables: FollowBlockingTable[]; counts: null }
  /** `leaving`: active employees whom the type's own conditions let see it today and who will not see it any more. */
  | { tables: []; counts: FollowCounts & { leaving: number } };

/**
 * WHAT TICKING "FOLLOW RL CREDIT" MEANS TODAY, for the confirmation: over the active employees this administrator may read,
 * in a constant number of statements. It writes nothing and decides nothing: the save asks every condition again
 * (`updateLeaveType`, core/admin.ts).
 */
export async function followReplacementCreditPreview(
  ctx: SessionContext,
  p: { leaveTypeId: string; today?: string },
): Promise<FollowReplacementCreditPreview> {
  const own = administrator(ctx);
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(own, async (tx) => {
    const leaveTypeId = await findReplacementLeaveTypeIdTx(tx, own.tenantId);
    if (!leaveTypeId || leaveTypeId !== p.leaveTypeId) {
      throw new ReplacementLeaveLinkError('not_replacement_leave', 'This is not the leave type approved Replacement Credits are added to.');
    }
    const tables = await followBlockingTablesTx(tx, leaveTypeId, today);
    if (tables.length > 0) return { tables, counts: null };
    const policies = await askingPoliciesTx(tx);
    const population = sql`(${IN_WORKFORCE_SCOPE} and ${activeOn(today)})`;
    const counts = await followCountsTx(tx, { leaveTypeId, policies, population, asOf: today });
    const leaving = await countOfferedByOwnConditionsTx(
      tx,
      leaveTypeId,
      sql`${population} and not ${audienceCondition(policies, sql`${leaveTypeId}::uuid`, today)}`,
      today,
    );
    return { tables: [], counts: { ...counts, leaving } };
  });
}
