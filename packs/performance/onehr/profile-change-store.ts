/**
 * Where Personnel's change of group, unit, department, grade or title meets OneHR: `withProfileFollowTx` goes around
 * Personnel's own write, in its transaction. Personnel stays the only writer of the facts; every write here is one
 * narrow database function of migrations 17700 on, which refuses unless the change was claimed in the same transaction.
 *
 * The facts are compared before and after the write, so a change dated later does nothing until the nightly run applies
 * it, and an unrelated movement is never refused over an older difference. A reversal follows to the facts as they then
 * stand, never to old values. What stays behind is caught up by the nightly run (`profile-change-catch-up.ts`). A unit that matches no OneHR unit moves
 * nothing and is named in OneHR's activity log.
 * No home in the tables yet, so not followed: the Grade H sign-off lock.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { isModuleEnabled, resolveEntitlementsTx } from '../../../core/entitlements';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { businessGroupOf } from './business-group';
import { isGradeH, participation, type UnitExclusion } from './core-participation';
import { followProfileChangeTx, type ProfileFollowStore } from './profile-change-follow-service';
import { profileChangePlan, type ProfileCycle, type ProfileFacts, type ProfileState } from './profile-change-model';
import { tierForGrade } from './yearend-pot360-model';

type Unit = { id: string; name: string; parentId: string | null };
type OwnFacts = Pick<ProfileFacts, 'department' | 'jobTitle' | 'jobGrade'>;
interface FactsRow { companyId: string; companies: Unit[]; old: ProfileFacts; new: OwnFacts }
interface StateRow {
  buCeoSeatUnits: string[]; bgCeoOfGroup: string | null; calibrationGroupNames: string[]; groupChiefCount: number;
  hodOfCount: number; bandTiers: string[]; released: boolean; buScopeChanges: boolean;
  drops: { id: number; name: string }[]; calibUnit: { businessGroup: string | null; company: string } | null;
  confirmationDate: string | null; yearsOfService: number | null; handRoleModules: string[] | null;
  fullModules: string[]; basicModules: string[]; settings: Record<string, string | null>;
  cycle: {
    id: number; name: string; minJobGrade: number | null; tiersJson: string | null; exclusions: UnitExclusion[];
    offline: boolean; override: 'add' | 'remove' | null;
  } | null;
}

async function one<T>(tx: Tx, query: ReturnType<typeof sql>): Promise<T | null> {
  const [row] = (await tx.execute(query)) as unknown as { v: T | null }[];
  return row?.v ?? null;
}
const factsOf = (tx: Tx, employmentId: string) => one<FactsRow>(tx, sql`SELECT app.onehr_profile_facts(${employmentId}::uuid) AS v`);
interface ReviewState { bandTiers: string[]; released: boolean; windows: { cycleKind: string | null; hodOpensAt: string | null }[] }

/** The Year-End copy and the open review answer together: a band or a release in either holds the move. A calibration
 * session belongs to a unit, so a band on the review makes a new unit a new calibrator. */
async function stateOf(tx: Tx, employmentId: string, old: ProfileFacts, next: ProfileFacts): Promise<StateRow | null> {
  const s = await one<StateRow>(tx, sql`SELECT app.onehr_profile_state(${employmentId}::uuid, ${JSON.stringify(next)}::jsonb) AS v`);
  const review = await one<ReviewState>(tx, sql`SELECT app.onehr_profile_review_state(${employmentId}::uuid) AS v`);
  if (!s || !review) return s;
  const held = review.bandTiers.length > 0 || review.released;
  return {
    ...s, bandTiers: [...new Set([...s.bandTiers, ...review.bandTiers])], released: s.released || review.released,
    buScopeChanges: s.buScopeChanges || (held && (old.company ?? '') !== (next.company ?? '')),
  };
}

/** The group and unit names OneHR would hold for a company, by the rule the core intake uses. */
function placeOf(companies: readonly Unit[], companyId: string): { groupId: string; businessGroup: string | null; company: string | null } {
  const byId = new Map(companies.map((c) => [c.id, c]));
  const groupId = businessGroupOf(byId, companyId);
  return { groupId, businessGroup: byId.get(groupId)?.name ?? null, company: byId.get(companyId)?.name ?? null };
}

function planState(s: StateRow, old: ProfileFacts, next: ProfileFacts): ProfileState {
  return {
    buCeoSeatUnits: s.buCeoSeatUnits, bgCeoOfGroup: s.bgCeoOfGroup, calibrationGroupNames: s.calibrationGroupNames,
    groupChiefNames: s.groupChiefCount ? [`${s.groupChiefCount} group${s.groupChiefCount === 1 ? '' : 's'}`] : [],
    hodOfCount: s.hodOfCount, bandTiers: s.bandTiers, released: s.released, buScopeChanges: s.buScopeChanges,
    oldUnit: { name: old.company ?? '', gradeHLocked: false }, newUnit: { name: next.company ?? '', gradeHLocked: false },
    oldIsGradeH: isGradeH(old.jobGrade), newIsGradeH: isGradeH(next.jobGrade),
  };
}

function planCycle(s: StateRow, old: ProfileFacts, next: ProfileFacts): (ProfileCycle & { name: string }) | null {
  const c = s.cycle;
  if (!c) return null;
  const takesPart = (f: ProfileFacts) => participation({
    person: {
      leftAt: null, jobGrade: f.jobGrade, businessGroup: f.businessGroup, company: f.company, department: f.department,
      confirmationDate: s.confirmationDate, yearsOfService: s.yearsOfService, handRoleModules: s.handRoleModules,
    },
    cycle: { minJobGrade: c.minJobGrade, exclusions: c.exclusions },
    facts: { offline: c.offline, override: c.override, careerPlanExcluded: false },
    policy: { fullModules: s.fullModules, basicModules: s.basicModules, serviceCounts: s.settings['urole_service_counts'] === '1' },
    asOf: todayInKualaLumpur(), module: 'tm_rated',
  }).takingPart;
  return {
    name: c.name, buKpiOn: false, tookPart: takesPart(old), takesPart: takesPart(next),
    oldTier: tierForGrade(c.tiersJson, s.settings['tiers'], old.jobGrade), newTier: tierForGrade(c.tiersJson, s.settings['tiers'], next.jobGrade),
  };
}

function databaseStore(tx: Tx, employmentId: string, groupId: string, s: StateRow, old: ProfileFacts, next: ProfileFacts): ProfileFollowStore {
  const id = sql`${employmentId}::uuid`;
  const cycle = planCycle(s, old, next);
  return {
    claim: async () => (await one<boolean>(tx, sql`SELECT app.onehr_profile_claim(${id}, ${groupId}::uuid) AS v`)) === true,
    state: async () => planState(s, old, next),
    cycle: async () => cycle,
    calibUnitSetting: async () => s.calibUnit,
    clearCalibUnit: async () => { await tx.execute(sql`SELECT app.onehr_profile_clear_calib(${id})`); },
    moveBusinessGroup: async () => {
      const r = await one<{ picks: number; held: number; back: number }>(tx, sql`SELECT app.onehr_profile_move_group(${id}) AS v`);
      const lines = (n: number) => `${n} KPI line${n === 1 ? '' : 's'}`;
      return [
        ...(r?.held ? [`${lines(r.held)} of the old group's framework held`] : []),
        ...(r?.back ? [`${lines(r.back)} of the new group's framework back`] : []),
        ...(r?.picks ? [`${r.picks} BU calibration pick${r.picks === 1 ? '' : 's'} removed`] : []),
      ];
    },
    moveReview: async () => { await tx.execute(sql`SELECT app.onehr_profile_move_review(${id})`); },
    followUnit: async (unitMoved) => {
      const n = Number(await one<number>(tx, sql`SELECT app.onehr_profile_move_unit(${id}) AS v`) ?? 0);
      return n ? [`${n} KPI line${n === 1 ? '' : 's'} now carr${n === 1 ? 'ies' : 'y'} their new ${unitMoved ? 'unit and department' : 'department'}`] : [];
    },
    followGrade: async () => [],
    pickDrops: async () => s.drops,
    removePicks: async () => { await tx.execute(sql`SELECT app.onehr_profile_drop_picks(${id})`); },
    syncRated360: async () => {
      const takesPart = cycle?.takesPart ?? false;
      const n = Number(await one<number>(tx, sql`SELECT app.onehr_profile_sync_ratings(${id}, ${takesPart}) AS v`) ?? 0);
      return { archived: takesPart ? 0 : n, restored: takesPart ? n : 0, keptByCap: 0 };
    },
    stampScopeMove: async () => { await tx.execute(sql`SELECT app.onehr_profile_stamp_scope(${id})`); },
    retierPending: async (tier) => Number(await one<number>(tx, sql`SELECT app.onehr_profile_retier(${id}, ${tier}::integer) AS v`) ?? 0),
    // The rating record keeps no organisation columns: it reads the person's.
    refreshRatingRecord: async () => {},
  };
}

/** Performance on for the company they leave or the one they join. The nightly run carries no entitlements: read them. */
async function performanceOn(tx: Tx, ctx: SessionContext, companyIds: readonly string[]): Promise<boolean> {
  const fresh = { ...ctx, entitlements: await resolveEntitlementsTx(tx, ctx.tenantId), entitlementsExempt: undefined, entitlementsError: undefined };
  return [...new Set(companyIds)].some((id) => isModuleEnabled(fresh, 'performance', id));
}

const ownFacts = (f: FactsRow) => JSON.stringify([f.companyId, f.new.department, f.new.jobTitle, f.new.jobGrade]);

/** The people an outer write already follows. An edit reverses and then records again, and an import file changes one
 * person row by row: only the outermost write follows, on the facts as they finally stand. */
const followed = new AsyncLocalStorage<Set<string>>();
/** A scope for `beginProfileFollowTx`: every write inside it leaves the people begun here to the scope's own follow. */
export const profileFollowScope = <T>(run: () => Promise<T>): Promise<T> => followed.run(new Set(followed.getStore()), run);

/** Reads the facts now; the function it returns follows whatever Personnel changed since. Call it in a scope. */
export async function beginProfileFollowTx(tx: Tx, ctx: SessionContext, employmentId: string): Promise<() => Promise<void>> {
  const held = followed.getStore();
  if (held?.has(employmentId)) return async () => {}; // the outer write follows
  const before = await factsOf(tx, employmentId);
  if (!before) return async () => {}; // not in OneHR
  held?.add(employmentId);
  return async () => {
    const after = await factsOf(tx, employmentId);
    if (!after || ownFacts(after) === ownFacts(before)) return;
    await followFactsTx(tx, ctx, employmentId, after, () => performanceOn(tx, ctx, [before.companyId, after.companyId]));
  };
}

/** Moves OneHR to these facts. Returns the unit names OneHR does not know: with one, nothing moves. */
async function followFactsTx(tx: Tx, ctx: SessionContext, employmentId: string, facts: FactsRow, stops: () => Promise<boolean>): Promise<string[]> {
  const { groupId, businessGroup, company } = placeOf(facts.companies, facts.companyId);
  const missing = await one<string[]>(tx, sql`SELECT app.onehr_profile_note_unmapped(${employmentId}::uuid, ${groupId}::uuid) AS v`);
  if (missing?.length) return missing; // named in the activity log
  const next: ProfileFacts = { businessGroup, company, ...facts.new };
  const state = await stateOf(tx, employmentId, facts.old, next);
  if (!state) return [];
  await followProfileChangeTx(tx, ctx, databaseStore(tx, employmentId, groupId, state, facts.old, next), { employmentId, old: facts.old, new: next, stops });
  return [];
}

/** The nightly catch-up: OneHR to Personnel's facts as they stand, whenever they came to differ. A refusal always
 * throws, so the run can note it; Personnel's facts are saved already and stay. */
export async function followProfileNowTx(tx: Tx, ctx: SessionContext, employmentId: string): Promise<string[]> {
  const facts = await factsOf(tx, employmentId);
  return facts ? followFactsTx(tx, ctx, employmentId, facts, async () => true) : [];
}

/** Personnel's write with OneHR following it. A refusal throws `ProfileChangeRefused`, so the write rolls back. */
export async function withProfileFollowTx<T>(tx: Tx, ctx: SessionContext, employmentId: string, write: () => Promise<T>): Promise<T> {
  return withProfileFollowsTx(tx, ctx, [employmentId], write);
}
/** The same for a write over several people. */
export function withProfileFollowsTx<T>(tx: Tx, ctx: SessionContext, employmentIds: readonly string[], write: () => Promise<T>): Promise<T> {
  return profileFollowScope(async () => {
    const follows: (() => Promise<void>)[] = [];
    for (const id of new Set(employmentIds)) follows.push(await beginProfileFollowTx(tx, ctx, id));
    const result = await write();
    for (const follow of follows) await follow();
    return result;
  });
}

export interface ProfileMovePreview { missingUnits: string[]; refusals: string[]; moves: string[] }
/** Facts not saved yet; an omitted one stays as Personnel holds it now. */
export interface ProposedFacts { companyId?: string | null; department?: string | null; jobTitle?: string | null; jobGrade?: string | null }

/** Only a Performance administrator sees what moves in Performance. */
export const readsProfileMoves = async (tx: Tx) => (await one<boolean>(tx, sql`SELECT app.onehr_admin(NULL::uuid) AS v`)) === true;
export const companyTreeTx = async (tx: Tx) =>
  (await tx.execute(sql`SELECT id, legal_name AS name, parent_company_id AS "parentId" FROM company WHERE tenant_id = app.current_tenant_id()`)) as unknown as Unit[];

/** "What moves in Performance" for facts not saved yet. The caller asks `readsProfileMoves` first. Null when the person
 * is not in OneHR or nothing would change. */
export async function previewProfileChangeTx(
  tx: Tx, ctx: SessionContext, employmentId: string, change: ProposedFacts, companies: readonly Unit[], held?: FactsRow,
): Promise<ProfileMovePreview | null> {
  const now = held ?? await factsOf(tx, employmentId);
  if (!now) return null;
  const { companyId, facts: next } = proposed(now, change, companies);
  if (!differs(now, companyId, next)) return null;
  const names = JSON.stringify([next.businessGroup, next.company].filter(Boolean));
  const missingUnits = await one<string[]>(tx, sql`SELECT app.onehr_profile_missing_units(ARRAY(SELECT jsonb_array_elements_text(${names}::jsonb))) AS v`) ?? [];
  if (missingUnits.length) return { missingUnits, refusals: [], moves: [] };
  const state = await stateOf(tx, employmentId, now.old, next);
  if (!state) return null;
  const plan = profileChangePlan(now.old, next, planState(state, now.old, next), planCycle(state, now.old, next), state.drops.map((d) => d.name));
  if (!plan.flags.changed.length) return null;
  // With Performance off a refusal stops nothing and moves nothing, so there is nothing to list.
  if (plan.refusals.length && !await performanceOn(tx, ctx, [now.companyId, companyId])) return null;
  return { missingUnits: [], refusals: plan.refusals.map((r) => r.words), moves: plan.refusals.length ? [] : plan.auto.map((a) => a.words) };
}

function proposed(now: FactsRow, change: ProposedFacts, companies: readonly Unit[]): { companyId: string; facts: ProfileFacts } {
  const companyId = change.companyId || now.companyId;
  const { businessGroup, company } = placeOf(companies, companyId);
  return { companyId, facts: {
    businessGroup, company, department: change.department || now.new.department, jobTitle: change.jobTitle || now.new.jobTitle,
    jobGrade: change.jobGrade ? change.jobGrade.trim().replace(/^JG\s*(?=\d+$)/i, '') : now.new.jobGrade,
  } };
}
const differs = (now: FactsRow, companyId: string, next: ProfileFacts) =>
  companyId !== now.companyId || next.department !== now.new.department || next.jobTitle !== now.new.jobTitle || next.jobGrade !== now.new.jobGrade;

/** One checked import employee: the details after their last row, as the check shows them (labels, not ids). */
export interface ProposedLabels { employmentId: string; company: string | null; department: string | null; position: string | null; grade: string | null }
interface ResolvedRow { employmentId: string; facts: FactsRow; companyId: string | null; department: string | null; jobTitle: string | null; jobGrade: string | null }

/** The same list for a checked import. One read finds who really changes; at most `limit` of them are worked out. */
export async function previewProfileLabelsTx(
  tx: Tx, ctx: SessionContext, rows: readonly ProposedLabels[], limit: number,
): Promise<{ people: (ProfileMovePreview & { employmentId: string })[]; more: number }> {
  const found = (await tx.execute(sql`
    SELECT r."employmentId", f.v AS facts,
      (SELECT min(c.id::text) FROM company c WHERE c.tenant_id = app.current_tenant_id()
        AND r.company IN (c.legal_name, c.legal_name || ' (' || c.company_label || ')') HAVING count(*) = 1) AS "companyId",
      (SELECT min(d.name) FROM department d WHERE d.tenant_id = app.current_tenant_id()
        AND r.department IN (coalesce(nullif(btrim(d.label), ''), d.name), coalesce(nullif(btrim(d.label), ''), d.name) || ' (' || d.name || ')') HAVING count(DISTINCT d.name) = 1) AS department,
      (SELECT min(p.title) FROM position p WHERE p.tenant_id = app.current_tenant_id()
        AND r.position IN (coalesce(nullif(btrim(p.label), ''), p.title), coalesce(nullif(btrim(p.label), ''), p.title) || ' (' || p.title || ')') HAVING count(DISTINCT p.title) = 1) AS "jobTitle",
      (SELECT min(g.name) FROM job_grade g WHERE g.tenant_id = app.current_tenant_id() AND r.grade = g.code || ' · ' || g.name HAVING count(DISTINCT g.name) = 1) AS "jobGrade"
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r("employmentId" uuid, company text, department text, position text, grade text)
    CROSS JOIN LATERAL (SELECT app.onehr_profile_facts(r."employmentId") AS v) f
    WHERE f.v IS NOT NULL`)) as unknown as ResolvedRow[];
  const companies = await companyTreeTx(tx);
  const changing = found.filter((r) => { const next = proposed(r.facts, r, companies); return differs(r.facts, next.companyId, next.facts); });
  const people: (ProfileMovePreview & { employmentId: string })[] = [];
  for (const r of changing.slice(0, limit)) {
    const preview = await previewProfileChangeTx(tx, ctx, r.employmentId, r, companies, r.facts);
    if (preview) people.push({ employmentId: r.employmentId, ...preview });
  }
  return { people, more: Math.max(0, changing.length - limit) };
}
