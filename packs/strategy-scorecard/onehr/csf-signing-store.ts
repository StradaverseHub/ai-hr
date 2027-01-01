// OneHR CSF port: the database behind the signing rules (csf-signing.ts), and the calls that agree, sign and set the window.
// Source: OneHR, source_module_commit (tick, sign), source_module_commit_routes (the sign route), source_module_admin (admin_csf_commit_window) and sign_open_set.
// The rules run first on one read of the group's year and give the words. Then only the agree or the signature is written: migrations 19802
// and 19804 check it again, write the audit row, stamp the plans and freeze them. What the rules expected and what the database did must agree.
// A co-signer agrees and signs with their own company's id; a branch's manager with the branch unit's. A branch's manager reads only their own
// branch (world.own, migration 19810), so for them the database alone settles the plan.
// The Reset's calls are in csf-reset-store.ts, the signed copies in csf-signed-copy-store.ts.
import { sql } from "drizzle-orm";
import { withTenant, type SessionContext, type Tx } from "../../../db/client";
import { isDatabaseError, pgSqlState } from "../../../lib/db-error";
import { isSuperSession, type RoleResult } from "../../performance/onehr/role-admin-service";
import { LEADER_ABILITY_LABEL } from "../../performance/onehr/yearend-permissions";
import { storedTextRefusal } from "../../performance/onehr/source-screen";
import type { CsfUserRow } from "./csf-access";
import { keepFrozenGaps } from "./csf-frozen-gaps";
import {
  ABILITY, BM, REASON_MAX, Refuse, ROLE_LABEL, SIGN_CSF_ROLE, cosignerMembers, planCompanyOf, unitPlan, unitsOf,
  type OwedRow, type PlanRow, type SigningStore, type SignRow, type TickRow,
} from "./csf-signing";
import { signAny, tickAny, type BmStore } from "./csf-signing-bm";
import { NO_PICTURE, screenSignature, type SignaturePicture } from "./csf-signature-picture";
import type { ReopenStore } from "./csf-signing-reopen";
import { bmCard, bmDone, type BmRow } from "./csf-signing-read";

export interface DbWorld {
  group: string;
  own: boolean; // a branch's manager with no seat: their own unit, branch and rows only
  units: Array<{ id: string; name: string; holders: number[] }>;
  plans: Array<{ id: number; unit: string; version: number; status: string; bu: string | null; gceo: string | null; ec: string | null }>;
  ticks: Array<{ id: number; unit: string | null; role: string; person: number; wording: string }>;
  signs: Array<{ id: number; unit: string | null; role: string; person: number; signature: number; wording: string }>;
  owed: Array<{ id: number; unit: string; role: string; person: number }>;
  window: [string, string | null] | null;
  open: Record<string, boolean>;
  gceo: number[]; approver: number | null; seatsOn: boolean; off: string[];
  me: number | null; admins: number[]; signatures: number[]; today: string;
  cosigners: Array<{ plan: string; member: string; sort: number }>;
  branchUnit: string | null;
  branches: Array<{ code: string; name: string }>;
  managers: Array<{ branch: string; person: number; left: boolean; owner: boolean }>;
  branchCommits: Array<{ id: number; unit: string; branch: string; person: number; agreed: string; signature: number | null; signed: string | null }>;
}
type Write =
  | { kind: "tick"; role: string; wording: string } | { kind: "sign"; unit: string | null; role: string; wording: string; signatureId: number }
  | { kind: "bm-tick"; branch: string; wording: string } | { kind: "bm-sign"; rowId: number; wording: string; signatureId: number };

/** What the Reset's rules read besides (app.onehr_csf_reset_world, the super admin's only), by row id. */
export interface ResetFacts {
  agreed: Record<string, string>;
  signed: Record<string, string>;
  plans: Record<string, { at: string | null; by: number | null; rebaselined: string | null; has: string[] }>;
  books: Array<{ unit: string | null; uploaded: string; figures: boolean }>; // the Budgets on file, no unit = the group's own; figures: it has a Revenue or a PAT
}
/** One read, the wider one. budgetsCleared: the Budgets the writes so far took the Revenue and PAT of, by unit ("" the group's own). */
export type CsfStore = Omit<BmStore, "read"> & ReopenStore & { budgetsCleared(): string[] };

export const NOT_IN_GROUP = "You are not the BG CEO of this group or the Group approver.";
export const SIGN_IN_AS_SIGNER = "Only the person in the seat agrees or signs, in their own session.";
const WINDOW_ADMIN = "Only the super admin, or an admin whose role covers the whole company, sets the signing window.";
const DISAGREE = "CSF signing: the plans' state after the write is not what the rules worked out.";
const NEW_PICTURE = -1; // the picture being signed with, before it is saved

/** The rules and the screens tell a group's units apart by name, as OneHR does, so units that share one are numbered: "Name", "Name (2)". The
 * order is by id, so a unit keeps its number from one read to the next. */
function tellApart(units: DbWorld["units"]): DbWorld["units"] {
  const taken = new Set(units.map((u) => u.name));
  const seen = new Set<string>();
  const named = new Map([...units].sort((a, b) => (a.id < b.id ? -1 : 1)).map((u) => {
    let name = u.name;
    for (let n = 2; seen.has(name) || (name !== u.name && taken.has(name)); n++) name = `${u.name} (${n})`;
    seen.add(name);
    return [u.id, name] as const;
  }));
  return units.map((u) => ({ ...u, name: named.get(u.id) ?? u.name }));
}

export async function readWorld(tx: Tx, groupId: string, fy: number): Promise<DbWorld | null> {
  const w = [...await tx.execute<{ w: DbWorld | null }>(sql`SELECT app.onehr_csf_sign_world(${groupId}::uuid, ${fy}::integer) AS w`)][0]?.w ?? null;
  return w && { ...w, units: tellApart(w.units) };
}

/** The store the signing rules expect, over one read. Names are the keys, as in OneHR; its writes stay in memory, and the one agree or
 * signature to save is left in `writes`. */
export function storeOf(d: DbWorld, facts: ResetFacts | null = null): { store: CsfStore; writes: Write[]; me: CsfUserRow | null } {
  const nameOf = new Map(d.units.map((u) => [u.id, u.name]));
  const unit = (id: string | null): string => (id === null ? "" : nameOf.get(id) ?? id);
  const idOf = new Map(d.units.map((u) => [u.name, u.id]));
  const holders = new Map(d.units.map((u) => [u.name, u.holders]));
  const person = (id: number): CsfUserRow => ({ id, role: d.admins.includes(id) ? "admin" : "user", leftAt: null, bgceoBg: d.gceo.includes(id) ? d.group : null });
  const now = new Date().toISOString();
  const plans: PlanRow[] = d.plans.map((p) => ({ id: p.id, company: unit(p.unit), version: p.version, status: p.status, signedBuAt: p.bu, signedGceoAt: p.gceo, signedEcAt: p.ec,
    frozenBy: facts?.plans[p.id]?.by ?? null, frozenAt: facts?.plans[p.id]?.at ?? null, rebaselinedAt: facts?.plans[p.id]?.rebaselined ?? null }));
  let ticks: TickRow[] = d.ticks.map((t) => ({ id: t.id, company: unit(t.unit), role: t.role, doc: "csf", userId: t.person, agreedWording: t.wording, agreedAt: facts?.agreed[t.id] ?? null }));
  let signs: SignRow[] = d.signs.map((s) => ({ id: s.id, company: unit(s.unit), role: s.role, userId: s.person, signatureId: s.signature, signedWording: s.wording, signedAt: facts?.signed[s.id] ?? null }));
  let owed: OwedRow[] = d.owed.map((o) => ({ id: o.id, company: unit(o.unit), role: o.role, userId: o.person }));
  const writes: Write[] = [];
  const nextId = (rows: ReadonlyArray<{ id: number }>): number => Math.max(0, ...rows.map((r) => r.id)) + 1;
  const plan = (id: number): PlanRow => {
    const p = plans.find((x) => x.id === id);
    if (!p) throw new Error("CSF signing: no such plan in this group's year.");
    return p;
  };
  const branchUnit = unit(d.branchUnit);
  let commits: BmRow[] = d.branchCommits.map((c) => ({ id: c.id, company: unit(c.unit), branch: c.branch, userId: c.person, agreedAt: c.agreed, signedAt: c.signed, signatureId: c.signature }));
  const cosigners = d.cosigners.map((c) => ({ planCompany: unit(c.plan), memberCompany: unit(c.member), sort: c.sort }));
  const managers = d.managers.filter((m) => !m.left && !d.admins.includes(m.person));
  const books = (facts?.books ?? []).map((b) => ({ ...b, company: unit(b.unit) }));
  const cleared = new Set<string>();
  const forScreens = (): never => { throw new Error("CSF signing: this read comes with the signing screens."); };
  const store: CsfStore = {
    read: () => ({ plans: plans.map((p) => ({ ...p })), signs: [...signs], ticks: [...ticks], owed: [...owed], window: d.window, cosigners, branchCommits: [...commits], budgetDocs: books.map((b) => b.company) }),
    user: person,
    holderOf: (_bg, company) => { const h = holders.get(company)?.[0]; return h === undefined ? null : person(h); },
    gceoIds: () => d.gceo,
    buceoSeats: (uid) => d.units.filter((u) => u.holders.includes(uid)).map((u) => [d.group, u.name] as const),
    rolesOf: (uid) => new Set([
      ...(d.seatsOn && d.units.some((u) => u.holders.includes(uid)) ? [SIGN_CSF_ROLE.bu!] : []),
      ...(d.seatsOn && d.gceo.includes(uid) ? [SIGN_CSF_ROLE.gceo!] : []),
      ...(d.seatsOn && d.approver === uid ? [SIGN_CSF_ROLE.ec!] : []),
      ...(d.managers.some((m) => m.person === uid && m.owner) ? [SIGN_CSF_ROLE[BM]!] : []), // given by the super admin, no seat needed
    ]),
    seatsOn: () => d.seatsOn,
    chairId: () => d.approver,
    abilityOn: (uid, ability) => d.admins.includes(uid) || !d.off.includes(ability), // a leader switch never stops an admin
    abilityOffMessage: (ability) => `${LEADER_ABILITY_LABEL[ability] ?? "This"} is switched off for your role in OneHR.`,
    signatureOwner: (id) => (d.signatures.includes(id) ? d.me : null),
    signOpen: () => d.open,
    bmDone: (bg, p, fy) => bmDone(bmCard(store, bg, p.company, fy)),
    readBm: () => commits,
    branchOf: (uid) => { const m = managers.find((x) => x.person === uid); return m ? { bg: d.group, company: branchUnit, branch: m.branch } : null; },
    // who can sign for each branch: OneHR's branch_signers
    branchSigners: (_bg, company) => Object.fromEntries(company !== branchUnit || d.off.includes(ABILITY.bm!) ? []
      : managers.filter((m) => m.owner && !holders.get(branchUnit)?.includes(m.person)).map((m) => [m.branch, m.person])),
    branchCompany: () => branchUnit,
    branches: () => d.branches.map((b) => [b.code, b.name] as const),
    unitName: (_bg, company) => company,
    groupName: (bg) => bg,
    budgetCompanies: () => new Set(books.map((b) => b.company)), // the Reset's read only; the signing screens come with the upload
    jobTitle: forScreens, groupsOfSignature: forScreens, planExists: forScreens, latestFy: forScreens, properName: forScreens,
    clearOtherBmAgrees: (_bg, company, _fy, branch, uid) => {
      commits = commits.filter((c) => !(c.company === company && c.branch === branch && c.signedAt === null && c.userId !== uid));
    },
    insertBmAgree: (_bg, company, _fy, branch, uid, wording) => {
      if (commits.some((c) => c.company === company && c.branch === branch)) return false;
      commits = [...commits, { id: nextId(commits), company, branch, userId: uid, agreedAt: now, signedAt: null, signatureId: null }];
      writes.push({ kind: "bm-tick", branch, wording });
      return true;
    },
    signBm: (rowId, signatureId, wording) => {
      if (!commits.some((c) => c.id === rowId && c.signedAt === null)) return false;
      commits = commits.map((c) => (c.id === rowId ? { ...c, signedAt: now, signatureId } : c));
      writes.push({ kind: "bm-sign", rowId, wording, signatureId });
      return true;
    },
    deleteOtherTicks: (_bg, company, _fy, doc, role, uid) => {
      ticks = ticks.filter((t) => !(t.company === company && t.doc === doc && t.role === role && t.userId !== uid));
    },
    insertTick: (_bg, company, _fy, doc, role, uid, wording) => {
      if (ticks.some((t) => t.company === company && t.doc === doc && t.role === role)) return false;
      ticks.push({ id: nextId(ticks), company, role, doc, userId: uid, agreedWording: wording });
      writes.push({ kind: "tick", role, wording });
      return true;
    },
    insertSign: (_bg, company, _fy, role, uid, signatureId, wording) => {
      if (signs.some((x) => x.company === company && x.role === role)) return false;
      signs.push({ id: nextId(signs), company, role, userId: uid, signatureId, signedWording: wording });
      writes.push({ kind: "sign", unit: company === "" ? null : idOf.get(company) ?? null, role, wording, signatureId });
      return true;
    },
    stampPlan: (id, role) => {
      const p = plan(id);
      if (role === "bu") p.signedBuAt = now; else if (role === "gceo") p.signedGceoAt = now; else p.signedEcAt = now;
    },
    setStatus: (id, status) => { plan(id).status = status; },
    freezePlan: (p) => { plan(p.id).status = "frozen"; },
    clearOwed: (id) => { owed = owed.filter((o) => o.id !== id); },
    isSuper: () => facts !== null,
    storedTextRefusal: (text) => !!storedTextRefusal(text),
    gceoSeated: () => (d.gceo.length ? Math.min(...d.gceo) : null),
    checkinHas: (planId) => new Set(facts?.plans[planId]?.has ?? []),
    // budget_agreed, as app.onehr_csf_budget_agreed: any agree on the unit's plan; or, with a Budget on file, final plans or a group act made after it
    budgetAgreed: (bg, company, fy) => {
      const w = store.read(bg, fy);
      const pc = company && (planCompanyOf(w, company) ?? company);
      if (company && w.ticks.some((t) => t.doc === "csf" && (t.company === pc || cosignerMembers(w, pc).includes(t.company)))) return true;
      const book = books.find((b) => b.company === company);
      if (!book) return false;
      const its = company ? [unitPlan(w, pc)] : unitsOf(w);
      if (its.length > 0 && its.every((p) => p?.status === "frozen")) return true;
      return w.ticks.some((t) => t.doc === "csf" && t.company === "" && (t.agreedAt ?? "") >= book.uploaded)
        || w.signs.some((x) => x.company === "" && x.role === "ec" && (x.signedAt ?? "") >= book.uploaded);
    },
    budgetFiguresClear: (_bg, companies) => { for (const b of books) if (b.figures && companies.includes(b.company)) { b.figures = false; cleared.add(b.company); } },
    budgetsCleared: () => [...cleared].sort(),
    retireCopies: () => {}, // the database's Reset does it (migration 19830)
    keepTicks: () => {}, // the database keeps a cleared agree on its own row
    clearSign: (id) => { signs = signs.filter((x) => x.id !== id); },
    clearUnitSigns: (_bg, _fy, role) => { signs = signs.filter((x) => !(x.role === role && x.company !== "")); },
    deactivateOwed: (_bg, _fy, role) => { owed = owed.filter((o) => o.role !== role); },
    deleteTicks: (_bg, company, _fy, role) => { ticks = ticks.filter((t) => !(t.company === company && t.role === role)); },
    deleteGceoGroupTicksExcept: (_bg, _fy, seated) => { ticks = ticks.filter((t) => !(t.company === "" && t.role === "gceo" && t.userId !== seated)); },
    clearStamp: (id, role) => {
      const p = plan(id);
      if (role === "bu") p.signedBuAt = null; else if (role === "gceo") p.signedGceoAt = null; else p.signedEcAt = null;
    },
    unfreezePlan: (id) => { Object.assign(plan(id), { status: "draft", frozenBy: null, frozenAt: null }); },
    insertOwed: (_bg, company, _fy, role, _signId, userId) => { owed = [...owed, { id: nextId(owed), company, role, userId }]; },
    clearBranchCommit: (_bg, company, _fy, branch) => { commits = commits.filter((c) => !(c.company === company && c.branch === branch)); },
    audit: () => {}, // the database writes the audit row with the change itself
  };
  return { store, writes, me: d.me === null ? null : person(d.me) };
}

/** Stops the whole write when the database's plans, or what is owed, are not what the rules worked out. */
export function mustAgree(ours: CsfStore, after: DbWorld, fy: number): void {
  const state = (s: CsfStore): string => {
    const w = s.read(after.group, fy);
    return JSON.stringify([unitsOf(w).map((p) => [p.id, p.status, !!p.signedBuAt, !!p.signedGceoAt, !!p.signedEcAt]).sort((a, b) => Number(a[0]) - Number(b[0])),
      w.owed.map((o) => `${o.role} ${o.company}`).sort()]);
  };
  if (state(storeOf(after).store) !== state(ours)) throw new Error(DISAGREE);
}

const refusalOf = (error: unknown, codes: readonly string[]): string | null => {
  if (error instanceof Refuse) return error.message;
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    if (codes.includes(String((e as { code?: unknown }).code)) && !/permission denied|row-level security/.test(e.message)) return e.message; // the database's own words
  }
  return null;
};
/** An unexpected database error without its message or values, which the server's console would print: the SQLSTATE only. */
export class CsfDatabaseError extends Error {
  constructor(readonly code: string | undefined) {
    super(`CSF: database error ${code ?? "without a code"}`);
    this.name = "CsfDatabaseError";
  }
}
/** The one way the CSF stores write: a refusal comes back in its own words, an unexpected database error goes up without its values. */
export async function write(session: SessionContext, fn: (tx: Tx) => Promise<string>, codes: readonly string[] = ["42501"]): Promise<RoleResult> {
  try {
    return { ok: true, message: await withTenant(session, fn) };
  } catch (error) {
    const message = refusalOf(error, codes);
    if (message !== null) return { ok: false, message };
    throw isDatabaseError(error) ? new CsfDatabaseError(pgSqlState(error)) : error;
  }
}

/** Where someone agrees or signs: a unit for its BU CEO (a co-signer: their own company) or a branch's manager, else the whole business group. */
export interface SignScope { groupId: string; companyId: string | null; fy: number }
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
/** What a page sent, as a place to sign; null when it is not one. */
export function signScopeOf(sent: unknown): SignScope | null {
  if (typeof sent !== "object" || sent === null) return null;
  const { groupId, companyId, fy } = sent as Record<string, unknown>;
  if (typeof groupId !== "string" || !UUID.test(groupId) || typeof fy !== "number" || !Number.isInteger(fy) || fy < 2000 || fy > 2200) return null;
  if (companyId !== null && (typeof companyId !== "string" || !UUID.test(companyId))) return null;
  return { groupId, companyId, fy };
}

type Rule<T> = (s: BmStore, me: CsfUserRow, bg: string, company: string, today: string) => T;
/** One read of the group's year and the rules over it; what is to be written is left in `writes`. */
async function decide<T>(tx: Tx, at: SignScope, rule: Rule<T>): Promise<{ out: T; d: DbWorld; store: CsfStore; writes: Write[] }> {
  const d = await readWorld(tx, at.groupId, at.fy);
  if (!d) throw new Refuse(NOT_IN_GROUP);
  d.signatures.push(NEW_PICTURE);
  const { store, writes, me } = storeOf(d);
  if (!me) throw new Refuse(SIGN_IN_AS_SIGNER);
  const unit = at.companyId === null ? "" : d.units.find((u) => u.id === at.companyId)?.name;
  if (unit === undefined) throw new Refuse("You do not hold the BU CEO seat of this unit.");
  return { out: rule(store, me, d.group, unit, d.today), d, store, writes };
}

async function act<T>(tx: Tx, at: SignScope, rule: Rule<T>, picture: SignaturePicture | null = null): Promise<{ out: T; final: number }> {
  // one agree or signature in a group's year at a time, read after the wait (the database takes the same lock)
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', app.current_tenant_id(), ${at.groupId}::uuid, ${at.fy}::integer), 0))`);
  const { out, d, store, writes } = await decide(tx, at, rule);
  // the rules have passed: the picture goes in with the signature, and a refusal after this takes both back
  if (picture) {
    const { id } = [...await tx.execute<{ id: number }>(sql`INSERT INTO public.onehr_csf_signature (tenant_id, person_id, kind, image)
      VALUES (app.current_tenant_id(), app.onehr_csf_signer(), ${picture.kind}, decode(${Buffer.from(picture.image).toString("hex")}, 'hex')) RETURNING id`)][0]!;
    for (const w of writes) if ("signatureId" in w) w.signatureId = id;
  }
  // one signature for every unit owed again goes in as one statement: all of them or none
  const signs = writes.filter((w) => w.kind === "sign");
  if (signs.length) {
    await tx.execute(sql`INSERT INTO public.onehr_csf_sign (tenant_id, group_id, company_id, fy, role, signature_id, wording)
      VALUES ${sql.join(signs.map((w) => sql`(app.current_tenant_id(), ${at.groupId}::uuid, ${w.unit}::uuid, ${at.fy}::integer, ${w.role}, ${w.signatureId}::integer, ${w.wording})`), sql`, `)}`);
  }
  for (const w of writes) {
    if (w.kind === "tick") {
      await tx.execute(sql`INSERT INTO public.onehr_csf_tick (tenant_id, group_id, company_id, fy, role, wording)
        VALUES (app.current_tenant_id(), ${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}, ${w.role}, ${w.wording})`);
    } else if (w.kind === "bm-tick") {
      await tx.execute(sql`INSERT INTO public.onehr_csf_branch_commit (tenant_id, group_id, company_id, fy, branch, wording)
        VALUES (app.current_tenant_id(), ${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}, ${w.branch}, ${w.wording})`);
    } else if (w.kind === "bm-sign") {
      const done = await tx.execute(sql`UPDATE public.onehr_csf_branch_commit SET signature_id = ${w.signatureId}, signed_wording = ${w.wording} WHERE id = ${w.rowId} RETURNING id`);
      if ([...done].length !== 1) throw new Refuse("Agree the CSF plan before signing.");
    }
  }
  await keepFrozenGaps(tx);
  const after = await readWorld(tx, at.groupId, at.fy);
  if (!after) throw new Error(DISAGREE);
  if (!d.own) mustAgree(store, after, at.fy);
  const wasFinal = new Set(d.plans.filter((p) => p.status === "frozen").map((p) => p.id));
  return { out, final: after.plans.filter((p) => p.status === "frozen" && !wasFinal.has(p.id)).length };
}

/** Agree the CSF plan. `words` is the token of the wording the page showed (wordsToken). */
export const agreePlan = (session: SessionContext, at: SignScope, words: string): Promise<RoleResult> => write(session, async (tx) => {
  const { out } = await act(tx, at, (s, me, bg, company, today) => tickAny(s, me, bg, company, at.fy, "csf", today, needWords(words)));
  return `Agreed as ${ROLE_LABEL[out.role]}.`;
});
/** Sign with a drawn or uploaded picture. The rules come first, so a refused signer's picture is never opened; it is then screened with no lock held, and
 * the rules, the picture and the signature go in one transaction. With no unit, a BG CEO or approver who owes units after a Reset signs again for all. */
export async function signPlans(session: SessionContext, at: SignScope, picture: SignaturePicture, words: string): Promise<RoleResult> {
  const rule: Rule<ReturnType<typeof signAny>> = (s, me, bg, company, today) => signAny(s, me, bg, company, at.fy, NEW_PICTURE, today, needWords(words));
  let kept: SignaturePicture;
  const checked = await write(session, async (tx) => { await decide(tx, at, rule); return ""; });
  if (!checked.ok) return checked;
  try {
    if (picture.kind !== "draw" && picture.kind !== "upload") throw new Refuse(NO_PICTURE);
    kept = { kind: picture.kind, image: await screenSignature(picture.image) };
  } catch (error) {
    if (error instanceof Refuse) return { ok: false, message: error.message };
    throw error;
  }
  return write(session, async (tx) => {
    const { out, final } = await act(tx, at, rule, kept);
    const left = out.waiting_on_cosigners;
    const again = out.resigned?.length ? ` again for ${out.resigned.join(", ")}` : "";
    return `Signed${again} as ${ROLE_LABEL[out.role]}.${left > 0 ? ` The plan still waits for ${left} co-signer${left === 1 ? "" : "s"}.` : ""}${final > 0 ? ` ${final} plan${final === 1 ? " is" : "s are"} now final.` : ""}`;
  });
}
function needWords(words: string): string {
  if (!words.trim()) throw new Refuse("Reload the page and read the wording again.");
  return words;
}

/** A saved signature's picture, or null when the reader may not see it (the row rule is mayReadSignature's). */
export const readSignature = (session: SessionContext, id: number): Promise<Uint8Array | null> => withTenant(session, (tx) => signaturePicture(tx, id));
export async function signaturePicture(tx: Tx, id: number): Promise<Uint8Array | null> {
  const hex = [...await tx.execute<{ hex: string }>(sql`SELECT encode(image, 'hex') AS hex FROM public.onehr_csf_signature WHERE id = ${id}`)][0]?.hex;
  return hex ? new Uint8Array(Buffer.from(hex, "hex")) : null;
}

const DAY = /^\d{4}-\d\d-\d\d$/;
const realDay = (v: string): boolean => DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
/** Set or change a year's one signing window. `seen` is the pair the page showed (null = not set); changing set dates needs a reason. */
export const setSigningWindow = (
  session: SessionContext, fy: number, dates: { opensOn: string; closesOn: string | null }, seen: { opensOn: string; closesOn: string | null } | null, reason: string,
): Promise<RoleResult> => write(session, async (tx) => {
  if (![...await tx.execute<{ ok: boolean }>(sql`SELECT app.onehr_csf_window_admin() AS ok`)][0]?.ok) throw new Refuse(WINDOW_ADMIN);
  if (!realDay(dates.opensOn) || (dates.closesOn !== null && !realDay(dates.closesOn))) throw new Refuse("The dates must be real dates.");
  if (dates.closesOn !== null && dates.closesOn < dates.opensOn) throw new Refuse("The closing date can't be before the opening date.");
  const was = [...await tx.execute<{ o: string; c: string | null }>(sql`SELECT opens_on::text AS o, closes_on::text AS c FROM public.onehr_csf_sign_window WHERE fy = ${fy} FOR UPDATE`)][0] ?? null;
  if ((was?.o ?? null) !== (seen?.opensOn ?? null) || (was?.c ?? null) !== (seen?.closesOn ?? null)) throw new Refuse("The signing window changed since the page was opened. Reload it and try again.");
  if (!was) {
    await tx.execute(sql`INSERT INTO public.onehr_csf_sign_window (tenant_id, fy, opens_on, closes_on) VALUES (app.current_tenant_id(), ${fy}, ${dates.opensOn}::date, ${dates.closesOn}::date)`);
    return "The signing window is set.";
  }
  const why = reason.trim();
  if (why.length > REASON_MAX) throw new Refuse(`The reason must be ${REASON_MAX} characters or fewer.`);
  if (why && storedTextRefusal(why)) throw new Refuse("The reason can't be saved as written: say it plainly.");
  await tx.execute(sql`SELECT set_config('app.onehr_csf_reason', ${why}, true)`);
  await tx.execute(sql`UPDATE public.onehr_csf_sign_window SET opens_on = ${dates.opensOn}::date, closes_on = ${dates.closesOn}::date WHERE fy = ${fy}`);
  return "The signing window is changed.";
});
/** Switch one signer role on or off for a year. `seen` is the state the page showed. */
export const setSignOpen = (session: SessionContext, fy: number, role: "bm" | "bu" | "gceo" | "ec", open: boolean, seen: boolean): Promise<RoleResult> => write(session, async (tx) => {
  if (!isSuperSession(session)) throw new Refuse("Only the super admin switches who can sign.");
  const was = [...await tx.execute<{ open: boolean }>(sql`SELECT open FROM public.onehr_csf_sign_open WHERE fy = ${fy} AND role = ${role} FOR UPDATE`)][0]?.open;
  if ((was ?? false) !== seen) throw new Refuse("This switch changed since the page was opened. Reload it and try again.");
  if ((was ?? false) === open) throw new Refuse(`${ROLE_LABEL[role]} signing is already ${open ? "open" : "held"}.`);
  if (was === undefined) await tx.execute(sql`INSERT INTO public.onehr_csf_sign_open (tenant_id, fy, role, open) VALUES (app.current_tenant_id(), ${fy}, ${role}, ${open})`);
  else await tx.execute(sql`UPDATE public.onehr_csf_sign_open SET open = ${open} WHERE fy = ${fy} AND role = ${role}`);
  return `${ROLE_LABEL[role]} signing is ${open ? "open" : "held"}.`;
});

const PEOPLE_CODES = ["42501", "22023"]; // the two calls below say why in plain words under both
/** Name, move or take off a branch's manager. `seen` is what the page showed: the branch the person manages and who manages the picked branch. */
export const setBranchManager = (
  session: SessionContext, op: "add" | "move" | "remove", branch: string | null, personId: number, seen: { personBranch: string | null; branchManager: number | null },
): Promise<RoleResult> => write(session, async (tx) => {
  if (!isSuperSession(session)) throw new Refuse("Only the super admin names or removes a branch manager.");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(format('onehr_csf_branch:%s', app.current_tenant_id()), 0))`);
  const now = [...await tx.execute<{ has: string | null; by: number | null; who: string | null; name: string | null }>(sql`SELECT
    (SELECT m.branch FROM public.onehr_csf_branch_manager m WHERE m.person_id = ${personId}) AS has,
    (SELECT m.person_id FROM public.onehr_csf_branch_manager m WHERE m.branch = ${branch}::text) AS by,
    (SELECT p.employee_id FROM public.onehr_ye_person p WHERE p.id = ${personId}) AS who,
    (SELECT b.name FROM public.onehr_csf_branch b WHERE b.code = ${branch}::text) AS name`)][0]!;
  if (now.has !== seen.personBranch || (op !== "remove" && now.by !== seen.branchManager)) throw new Refuse("The branch managers changed since the page was opened. Reload it and try again.");
  const changed = [...await tx.execute<{ ok: boolean }>(sql`SELECT app.onehr_csf_branch_manager_set(${op}, ${branch}::text, ${personId}::integer) AS ok`)][0]?.ok;
  await keepFrozenGaps(tx); // a branch left with no signer may have been the last thing a plan waited for
  if (!changed) return op === "remove" ? `${now.who} isn't a branch manager.` : `${now.who} already manages ${now.name}.`;
  return op === "remove" ? `${now.who} is no longer a branch manager.` : `${now.who} is now the branch manager of ${now.name}.`;
}, PEOPLE_CODES);
/** Name a company as a co-signer of a unit's plan. `seen` is the plan's co-signing companies the page showed. */
export const addCosigner = (session: SessionContext, planUnitId: string, memberId: string, fy: number, seen: readonly string[]): Promise<RoleResult> => write(session, async (tx) => {
  if (!isSuperSession(session)) throw new Refuse("Only the super admin names a co-signer.");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(format('onehr_csf_branch:%s', app.current_tenant_id()), 0))`);
  const has = [...await tx.execute<{ m: string }>(sql`SELECT member_company_id AS m FROM public.onehr_csf_cosigner WHERE plan_company_id = ${planUnitId}::uuid`)].map((r) => r.m);
  if ([...has].sort().join() !== [...seen].sort().join()) throw new Refuse("The co-signers changed since the page was opened. Reload it and try again.");
  await tx.execute(sql`SELECT app.onehr_csf_cosigner_add(${planUnitId}::uuid, ${memberId}::uuid, ${fy}::integer)`);
  return has.includes(memberId) ? "That company already co-signs this plan." : "The co-signer is added.";
}, PEOPLE_CODES);
