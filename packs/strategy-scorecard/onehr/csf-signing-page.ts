// What the CSF signing page shows one person. Read only: the states and the reasons come from the signing service (csf-signing-read.ts,
// csf-signing-bm.ts), the people and the plan lines from what the database lets this login read. Where it gives no plan lines, the page
// offers no agree or signature that needs them read first.
import { sql } from "drizzle-orm";
import { withTenant, type SessionContext, type Tx } from "../../../db/client";
import { isSuperSession } from "../../performance/onehr/role-admin-service";
import { properName } from "../../performance/onehr/source-guards";
import { Refuse, commitWording, signWording, unitPlan, planCompanyOf, unitBuSigners, cosignerMembers, wordsToken } from "./csf-signing";
import { checkReadyAny, commitWordingBm, signWordingBm } from "./csf-signing-bm";
import { BM, BM_SEP } from "./csf-signing";
import type { CsfUserRow } from "./csf-access";
import { bmCard, groupState, mytDay, myScopeStates, readAll, roleScAny, type ReadStore, type ScopeState } from "./csf-signing-read";
import { readWorld, storeOf, type CsfStore, type DbWorld, type SignScope } from "./csf-signing-store";

export interface PlanLines {
  id: number; unit: string; version: number; status: string; title: string | null;
  factors: Array<{ id: number; number: string; name: string; definition: string | null; weight: string | null;
    kpis: Array<{ id: number; number: string; name: string; unit: string | null; baseline: string | null; target: string | null; stretch: string | null; weight: string | null }>;
    actions: Array<{ id: number; number: string; name: string; start: string | null; end: string | null }> }>;
}
export interface CosignCard { plan: string; of: number; signed: number; meSigned: boolean; waiting: string[]; again: string[] }
export interface BranchLine { code: string; name: string; named: boolean; signedOn: string; mine: boolean; again: boolean }
export interface UnitLine { unit: string; signers: Array<{ company: string; signedOn: string; signed: boolean; again: boolean }> }
/** A Budget on file that this person reads, and where it is. */
export interface BudgetDoc { at: SignScope; name: string }
export interface SigningScope {
  key: string; groupId: string; companyId: string | null; state: ScopeState;
  plans: PlanLines[];
  budgets: BudgetDoc[];
  /** whether this person's own signed copy is stored; null until they have signed, and for a branch's manager, who gets none */
  copy: boolean | null;
  /** every plan this signature is about is one the database lets this person read */
  readable: boolean;
  /** the day the window opens (not yet open) or closes */
  windowDay: string;
  /** the service's own words for why nothing can be done now; null when it can, or once signed */
  why: string | null;
  canAgree: boolean; canSign: boolean;
  agreeWords: string; agreeToken: string; signWords: string; signToken: string;
  /** the units whose signature this person, as BG CEO or Group approver, owes again after a Reset; never the reason, which is the super admin's alone */
  owed: string[];
  /** this person's own signature here was reset and is not made again yet */
  again: boolean;
  cosign: CosignCard | null;
  branches: BranchLine[] | null;
  progress: { signed: number; total: number; units: UnitLine[]; groupCeoOn: string; approverOn: string; groupCeoAgain: string[]; approverAgain: string[] } | null;
}
/** One group's signing, read only: how far it is, its branches and its plans. Nothing here can be agreed or signed. */
export interface GroupView { groupId: string; name: string; groups: Array<{ id: string; name: string }>; plans: PlanLines[]; budgets: BudgetDoc[]; branches: BranchLine[] | null; progress: NonNullable<SigningScope["progress"]> }
export interface SigningPage {
  fy: number;
  /** the years this person can open here, newest first */
  years: number[];
  scopes: SigningScope[]; name: string;
  /** the super admin's read only group; null for everyone else */
  group: GroupView | null;
}

const ids = (values: readonly number[]) => sql`ANY(ARRAY[${sql.join(values.map((v) => sql`${v}`), sql`, `)}]::integer[])`;

async function planLines(tx: Tx, planIds: number[]): Promise<Map<number, Omit<PlanLines, "unit">>> {
  const out = new Map<number, Omit<PlanLines, "unit">>();
  if (planIds.length === 0) return out;
  const plans = await tx.execute<{ id: number; version: number; status: string; title: string | null }>(sql`SELECT id, version, status, title FROM public.onehr_csf_plan WHERE id = ${ids(planIds)}`);
  for (const p of plans) out.set(p.id, { ...p, factors: [] });
  const factors = await tx.execute<{ id: number; plan: number; number: string; name: string; definition: string | null; weight: string | null }>(sql`SELECT id, plan_id AS plan, number::text AS number, name, definition, weight::text AS weight
    FROM public.onehr_csf_factor WHERE plan_id = ${ids(planIds)} AND archived_at IS NULL ORDER BY plan_id, sort, id`);
  const byId = new Map<number, PlanLines["factors"][number]>();
  for (const { plan, ...f } of factors) {
    const row = { ...f, kpis: [], actions: [] };
    byId.set(f.id, row);
    out.get(plan)?.factors.push(row);
  }
  const kpis = await tx.execute<PlanLines["factors"][number]["kpis"][number] & { factor: number }>(sql`SELECT id, factor_id AS factor, number::text AS number, name, unit, baseline::text AS baseline, target::text AS target, stretch::text AS stretch, weight::text AS weight
    FROM public.onehr_csf_kpi WHERE plan_id = ${ids(planIds)} AND archived_at IS NULL ORDER BY factor_id, number, id`);
  for (const { factor, ...k } of kpis) byId.get(factor)?.kpis.push(k);
  const actions = await tx.execute<PlanLines["factors"][number]["actions"][number] & { factor: number }>(sql`SELECT id, factor_id AS factor, number::text AS number, name, start_on::text AS start, end_on::text AS "end"
    FROM public.onehr_csf_action WHERE plan_id = ${ids(planIds)} AND archived_at IS NULL ORDER BY factor_id, number, id`);
  for (const { factor, ...a } of actions) byId.get(factor)?.actions.push(a);
  return out;
}

const refusal = (fn: () => unknown): string | null => {
  try { fn(); return null; } catch (e) { if (e instanceof Refuse) return e.message; throw e; }
};

interface Found { d: DbWorld; groupId: string; fy: number; store: ReadStore; me: CsfUserRow | null; roles: ScopeState[] }

/** The signing store as a screen or a document reads it. The group's read carries no day for an agree or a signature, so those are read under the same
 * access rule (in UTC, as mytDay expects). */
export async function screenStore(tx: Tx, base: CsfStore, groupId: string, fy: number, jobTitle: (uid: number) => string | null): Promise<ReadStore> {
  const at = new Map([...await tx.execute<{ k: string; at: string }>(sql`SELECT 's' || id AS k, to_char(signed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS at
      FROM public.onehr_csf_sign WHERE group_id = ${groupId}::uuid AND fy = ${fy}
    UNION ALL SELECT 't' || id, to_char(agreed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') FROM public.onehr_csf_tick WHERE group_id = ${groupId}::uuid AND fy = ${fy}`)].map((r) => [r.k, r.at] as const));
  const read: typeof base.read = (...a) => {
    const w = base.read(...a);
    return { ...w, signs: w.signs.map((x) => ({ ...x, signedAt: at.get(`s${x.id}`) ?? null })), ticks: w.ticks.map((x) => ({ ...x, agreedAt: at.get(`t${x.id}`) ?? null })) };
  };
  return { ...base, read, isSuper: () => false, latestFy: () => fy, jobTitle, properName: (t) => String(properName(t)) };
}

/** One group's year, with this person's roles in it; null when it has no plan. */
async function readGroup(tx: Tx, groupId: string, fy: number, title: string | null): Promise<Found | null> {
  const d = await readWorld(tx, groupId, fy);
  if (!d || d.plans.length === 0) return null;
  const { store: base, me } = storeOf(d);
  // as in OneHR, a super admin who holds a seat signs in it like anyone else, so the roles are worked out from the seats alone
  const store = await screenStore(tx, base, groupId, fy, (uid) => (uid === d.me ? title : null));
  return { d, groupId, fy, store, me, roles: myScopeStates(store, me, fy, d.today, { planBgs: [d.group] }) };
}

/** Why this role can't agree or sign now, in the page's own words; null when it can. */
const whyNot = ({ d, fy, store, me }: Found, st: ScopeState): string | null => refusal(() => checkReadyAny(store, me, d.group, st.company, fy, d.today));

/** Whether a role here has a signature to make: one it can give now, or one owed again after a Reset. */
const toSign = (f: Found): boolean => f.roles.some((st) => (!st.signed && st.my_turn && whyNot(f, st) === null)
  || f.d.owed.some((o) => o.role === st.role && (!st.company || f.d.units.find((u) => u.id === o.unit)?.name === st.company)));

/** The group's signing as its cards show it. */
async function signingOf(tx: Tx, { d, groupId, fy, store }: Found) {
  const rw = readAll(store, d.group, fy);
  const gs = groupState(store, d.group, fy, d.today, rw);
  const nameOf = (id: string) => d.units.find((u) => u.id === id)?.name ?? "";
  const owedRows = [...await tx.execute<{ unit: string; role: string }>(sql`SELECT company_id AS unit, role FROM public.onehr_csf_owed
    WHERE group_id = ${groupId}::uuid AND fy = ${fy} AND closed_at IS NULL ORDER BY id`)];
  // signatures a Reset or Reopen took away; one of these not yet made again shows as such
  const cleared = new Set([...await tx.execute<{ unit: string }>(sql`SELECT company_id AS unit FROM public.onehr_csf_sign
    WHERE group_id = ${groupId}::uuid AND fy = ${fy} AND role = 'bu' AND cleared_at IS NOT NULL`)].map((r) => nameOf(r.unit)));
  const clearedBranches = new Set([...await tx.execute<{ unit: string; branch: string }>(sql`SELECT company_id AS unit, branch FROM public.onehr_csf_branch_commit
    WHERE group_id = ${groupId}::uuid AND fy = ${fy} AND cleared_at IS NOT NULL AND signature_id IS NOT NULL`)].map((r) => `${r.unit}:${r.branch}`));
  const owedUnits = (role: string) => owedRows.filter((o) => o.role === role).map((o) => nameOf(o.unit));
  /** the branches of a unit's plan; with `only`, that one branch */
  const branchesOf = (company: string, only: string | null): BranchLine[] | null => {
    const planCompany = planCompanyOf(rw.w, company) ?? company;
    return bmCard(store, d.group, company, fy, rw)?.branches.filter((b) => only === null || b.code === only)
      .map((b) => ({ code: b.code, name: b.name, named: b.named, signedOn: b.signed ? mytDay(b.signed.signed_at) : "", mine: b.code === only,
        again: !b.signed && clearedBranches.has(`${d.units.find((u) => u.name === planCompany)?.id}:${b.code}`) })) ?? null;
  };
  const progress = (): NonNullable<SigningScope["progress"]> => ({
    signed: gs.signed, total: gs.total,
    units: gs.units.map((u) => ({ unit: u.company, signers: u.signers.map((x) => ({ company: x.company, signed: x.signed, signedOn: x.sign ? mytDay(x.sign.signed_at) : "", again: !x.signed && cleared.has(x.company) })) })),
    groupCeoOn: gs.gceo.sign ? mytDay(gs.gceo.sign.signed_at) : "", approverOn: gs.ec.sign ? mytDay(gs.ec.sign.signed_at) : "",
    groupCeoAgain: owedUnits("gceo"), approverAgain: owedUnits("ec"),
  });
  /** The Budgets on file for these plans, each unit's then its co-signers' own pages; with `whole`, the group's own first. The database gives only those this person reads. */
  const budgetsOf = async (units: typeof gs.units, whole: boolean): Promise<BudgetDoc[]> => {
    const at = units.flatMap((u) => [u.company, ...cosignerMembers(rw.w, u.company).filter((m) => planCompanyOf(rw.w, m) === u.company)])
      .flatMap((name) => d.units.find((u) => u.name === name)?.id ?? []);
    const places: Array<string | null> = [...(whole ? [null] : []), ...new Set(at)];
    if (places.length === 0) return [];
    return [...await tx.execute<{ unit: string | null; name: string }>(sql`SELECT x.unit, coalesce(b.unit_name, b.group_name) AS name
      FROM (VALUES ${sql.join(places.map((id, i) => sql`(${i}::integer, ${id}::uuid)`), sql`, `)}) x(n, unit)
      CROSS JOIN LATERAL app.onehr_csf_budget_lines(${groupId}::uuid, x.unit, ${fy}::integer) b ORDER BY x.n`)].map((r) => ({ at: { groupId, companyId: r.unit, fy }, name: r.name }));
  };
  return { rw, gs, cleared, owedUnits, branchesOf, progress, budgetsOf };
}

/** This person's own signatures in one group's year. */
async function scopesOf(tx: Tx, f: Found): Promise<SigningScope[]> {
  const { d, groupId, fy, store, me, roles } = f;
  if (!me || roles.length === 0) return [];
  const { rw, gs, cleared, owedUnits, branchesOf, progress, budgetsOf } = await signingOf(tx, f);
  const shownIn = (company: string) => (company ? gs.units.filter((u) => u.company === (planCompanyOf(rw.w, company) ?? company)) : gs.units);
  const lines = await planLines(tx, [...new Set(roles.flatMap((st) => shownIn(st.company).map((u) => u.plan_id)))]);
  const idOf = (company: string) => (company ? d.units.find((u) => u.name === company)?.id ?? null : null);
  const docs = new Map<ScopeState, Pick<SigningScope, "budgets" | "copy">>();
  for (const st of roles) {
    const copy = st.signed && st.role !== BM
      ? [...await tx.execute<{ id: number | null }>(sql`SELECT app.onehr_csf_copy_for(${groupId}::uuid, ${idOf(st.company)}::uuid, ${fy}::integer) AS id`)][0]?.id != null : null;
    docs.set(st, { budgets: await budgetsOf(shownIn(st.company), !st.company), copy });
  }
  return roles.map((st): SigningScope => {
    const company = st.company;
    const companyId = idOf(company);
    const sc = roleScAny(store, me, st.role, company);
    const agree = st.role === BM ? commitWordingBm(store, d.group, sc, fy, "csf") : commitWording(st.role, d.group, company, fy, "csf");
    const sign = st.role === BM ? signWordingBm(d.group, fy) : signWording(store, st.role, d.group, fy);

    let cosign: CosignCard | null = null;
    const plan = company ? unitPlan(rw.w, planCompanyOf(rw.w, company) ?? company) : null;
    if (st.role === "bu" && plan && cosignerMembers(rw.w, plan.company).length > 0) {
      const signers = gs.units.find((u) => u.company === plan.company)?.signers ?? [];
      const mine = new Set(unitBuSigners(store, d.group, rw.w, plan).filter(([, holder]) => holder?.id === me.id).map(([m]) => m));
      cosign = { plan: plan.company, of: signers.length, signed: signers.filter((x) => x.signed).length,
        meSigned: signers.some((x) => mine.has(x.company) && x.signed), waiting: signers.filter((x) => !x.signed && !mine.has(x.company)).map((x) => x.company),
        again: signers.filter((x) => !x.signed && cleared.has(x.company)).map((x) => x.company) };
    }
    // the unit's branches: its BU CEO sees them all, a branch's manager their own
    const branches = company ? branchesOf(company, st.role === BM ? sc.slice(sc.indexOf(BM_SEP) + BM_SEP.length) : null) : null;
    const why = st.signed ? null : whyNot(f, st);
    const shown = shownIn(company);
    const plans = shown.flatMap((u) => { const p = lines.get(u.plan_id); return p ? [{ ...p, unit: u.company }] : []; });
    const readable = shown.length > 0 && plans.length === shown.length;
    const open = !st.signed && why === null && st.my_turn;
    const toAgree = st.todo.includes("csf");
    return {
      key: `${fy}:${groupId}:${companyId ?? ""}:${st.role}`, groupId, companyId, state: st, plans, ...docs.get(st)!, readable,
      windowDay: mytDay(st.window.state === "before" ? st.window.opens_on : st.window.closes_on), why,
      agreeWords: agree, agreeToken: wordsToken(agree), signWords: sign, signToken: wordsToken(sign), cosign, branches,
      // the group's signing as a whole: its BG CEO and the Group approver
      progress: company ? null : progress(),
      again: !st.signed && (owedUnits(st.role).length > 0 || (st.role === "bu" && company !== "" && cleared.has(company))
        || (st.role === BM && (branches ?? []).some((b) => b.mine && b.again))),
      owed: owedUnits(st.role),
      // a sign-only signer need not read first; everyone else agrees to what they have read, then signs
      canAgree: open && !st.sign_only && readable && toAgree,
      canSign: open && st.missing.length === 0 && !toAgree && (st.sign_only || readable),
    };
  });
}

/** One of the year's groups, read only: the one asked for, else the first by name. */
async function groupViewOf(tx: Tx, found: Found[], wanted?: string): Promise<GroupView | null> {
  const list = [...found].sort((a, b) => a.d.group.localeCompare(b.d.group));
  const f = list.find((x) => x.groupId === wanted) ?? list[0];
  if (!f) return null;
  const { gs, branchesOf, progress, budgetsOf } = await signingOf(tx, f);
  const lines = await planLines(tx, gs.units.map((u) => u.plan_id));
  return { groupId: f.groupId, name: f.d.group, groups: list.map((x) => ({ id: x.groupId, name: x.d.group })), progress: progress(), budgets: await budgetsOf(gs.units, true),
    plans: gs.units.flatMap((u) => { const p = lines.get(u.plan_id); return p ? [{ ...p, unit: u.company }] : []; }),
    branches: gs.units.map((u) => branchesOf(u.company, null)).find((b) => b !== null) ?? null };
}

/** Null for someone with no part in any signing (and while CSF is off): the page is then not found. The super admin reads every group with a plan,
 * and signs only in a seat they hold. `want` is what the address asks for: a year or group that is not this person's is passed over. */
export async function loadSigningPage(session: SessionContext, want: { fy?: number; group?: string } = {}): Promise<SigningPage | null> {
  const reads = isSuperSession(session);
  return withTenant(session, async (tx) => {
    const head = [...await tx.execute<{ on: boolean; me: number | null; groups: string[] | null; years: number[] | null }>(sql`SELECT app.onehr_csf_flag('onehr_csf') AS "on", app.onehr_csf_signer() AS me,
      to_json(app.onehr_csf_sign_groups() || app.onehr_csf_branch_groups()) AS groups, to_json(app.onehr_csf_sign_years()) AS years`)][0]!;
    if (!head.on || (head.me === null && !reads) || !head.groups?.length) return null;
    const own = head.me === null ? undefined : [...await tx.execute<{ n: string; t: string | null }>(sql`SELECT full_name AS n, job_title AS t FROM public.onehr_ye_person WHERE id = ${head.me}`)][0];
    const groups = [...new Set(head.groups)];
    const mine = new Map<number, Found[]>();
    // the years with a plan in those groups, newest first: a signer may have a role in a plan they can't open yet
    for (const fy of head.years ?? []) {
      const found: Found[] = [];
      for (const groupId of groups) {
        const f = await readGroup(tx, groupId, fy, own?.t ?? null);
        if (f && (reads || f.roles.length > 0)) found.push(f);
      }
      if (found.length > 0) mine.set(fy, found);
    }
    // newest first: the year asked for, else the newest with a signature to make now, else the newest
    const years = [...mine.keys()];
    const fy = years.find((y) => y === want.fy) ?? years.find((y) => mine.get(y)!.some(toSign)) ?? years[0];
    if (fy === undefined) return null;
    const found = mine.get(fy)!;
    const scopes: SigningScope[] = [];
    for (const f of found) scopes.push(...await scopesOf(tx, f));
    // a group the super admin signs for as a whole is already on the page
    const group = reads ? await groupViewOf(tx, found.filter((f) => !scopes.some((s) => s.groupId === f.groupId && s.companyId === null)), want.group) : null;
    return { fy, years, scopes, name: own ? String(properName(own.n)) : "", group };
  });
}
