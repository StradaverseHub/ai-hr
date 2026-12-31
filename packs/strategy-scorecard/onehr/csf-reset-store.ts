// OneHR CSF port: the super admin's Reset of the signing, and what the BG CEO or the Group approver then owes.
// Source: OneHR, source_module_commit (reset_targets, reset_signing, reopen, owed_rows). The rules are csf-signing-reopen.ts, run first on one read of
// the group's year; migration 19813 checks and does the same in the database, and the two must agree. Owed signatures come from here only (19812):
// signing them is signPlans (csf-signing-store.ts) with no unit.
import { sql } from "drizzle-orm";
import { withTenant, type SessionContext, type Tx } from "../../../db/client";
import { isSuperSession, type RoleResult } from "../../performance/onehr/role-admin-service";
import { properName } from "../../performance/onehr/source-guards";
import type { CsfUserRow } from "./csf-access";
import { BM, GROUP_ROLES, Refuse, ROLE_LABEL, activeSign, planCompanyOf, wordsToken } from "./csf-signing";
import { mytDay } from "./csf-signing-read";
import { BM_FROZEN, OUT_OF_DATE, reopen, resetSigning, resetTargets } from "./csf-signing-reopen";
import { NOT_IN_GROUP, mustAgree, readWorld, storeOf, write, type CsfStore, type DbWorld, type ResetFacts, type SignScope } from "./csf-signing-store";

const ONLY_SUPER = "Only the super admin can reset the signing.";

/** One who has agreed or signed: `key` is what the Reset sends; `company` is the unit or co-signing company, `branch` the branch code. */
export interface ResetChoice { key: string; role: string; company: string | null; branch: string | null; personId: number; agreedAt: string | null; signedAt: string | null }
/** The people a Reset can choose, and the token of the list the page showed. */
export interface ResetList { choices: ResetChoice[]; seen: string }

const factsOf = async (tx: Tx, groupId: string, fy: number): Promise<ResetFacts | null> =>
  [...await tx.execute<{ f: ResetFacts | null }>(sql`SELECT app.onehr_csf_reset_world(${groupId}::uuid, ${fy}::integer) AS f`)][0]?.f ?? null;

async function world(tx: Tx, at: SignScope): Promise<{ d: DbWorld; facts: ResetFacts; store: CsfStore; unit: string }> {
  const d = await readWorld(tx, at.groupId, at.fy);
  const facts = await factsOf(tx, at.groupId, at.fy);
  if (!d) throw new Refuse(NOT_IN_GROUP);
  if (!facts) throw new Refuse(ONLY_SUPER);
  const { store } = storeOf(d, facts);
  // a co-signing company stands for the unit whose document it signs
  const named = at.companyId === null ? "" : d.units.find((u) => u.id === at.companyId)?.name;
  const unit = named ? planCompanyOf(store.read(d.group, at.fy), named) : named;
  if (unit === undefined || unit === null) throw new Refuse(`This unit has no CSF plan for FY${at.fy}.`);
  return { d, facts, store, unit };
}

/** The list, with each choice's key as the rules name it (`rule`), and its token, which also covers the agreed Budgets that have figures to lose. A unit's document, or the group's own signatures when no unit is given. */
function listOf(d: DbWorld, facts: ResetFacts, store: CsfStore, unit: string, fy: number): { list: ResetList; rule: Map<string, string> } {
  const rule = new Map<string, string>();
  let choices: ResetChoice[];
  if (unit === "") {
    const w = store.read(d.group, fy);
    choices = GROUP_ROLES.flatMap((role) => {
      const s = activeSign(w, "", role, { raw: true });
      if (s) rule.set(role, role);
      return s ? [{ key: role, role, company: null, branch: null, personId: s.userId, agreedAt: null, signedAt: s.signedAt ?? null }] : [];
    });
  } else {
    choices = resetTargets(store, d.group, unit, fy).map((t) => {
      const id = t.role === "bu" ? d.units.find((u) => u.name === t.company)?.id : undefined;
      const key = id === undefined ? t.key : `bu:${id}`;
      rule.set(key, t.key);
      return { key, role: t.role, company: t.role === "bu" ? t.company : null, branch: t.role === BM ? t.key.slice(3) : null, personId: t.user_id, agreedAt: t.agreed_at, signedAt: t.signed_at };
    });
  }
  const books = facts.books.filter((b) => b.figures && store.budgetAgreed(d.group, d.units.find((u) => u.id === b.unit)?.name ?? "", fy));
  return { list: { choices, seen: wordsToken(JSON.stringify([choices, books])) }, rule };
}

/** Who has agreed or signed a unit's document (or, with no unit, for the whole group). Null for anyone but the super admin. */
export const readResetList = (session: SessionContext, at: SignScope): Promise<ResetList | null> => withTenant(session, async (tx) => {
  if (!isSuperSession(session)) return null;
  const { d, facts, store, unit } = await world(tx, at);
  return listOf(d, facts, store, unit, at.fy).list;
});

/** The rules' Reset of the people chosen, on one read; nothing is saved. */
async function worked(tx: Tx, at: SignScope, keys: readonly string[], seen: string, reason: string) {
  const { d, facts, store, unit } = await world(tx, at);
  const { list, rule } = listOf(d, facts, store, unit, at.fy);
  if (list.seen !== seen) throw new Refuse(OUT_OF_DATE);
  const chosen = [...new Set(keys)];
  // the rules read a super admin's id for the record only; the database records the login itself
  const me: CsfUserRow = { id: d.me ?? 0, role: "admin", leftAt: null, bgceoBg: null };
  if (unit === "") {
    if (chosen.length !== 1) throw new Refuse("Choose who signs again.");
    if (!rule.has(chosen[0]!)) throw new Refuse(OUT_OF_DATE);
    reopen(store, me, d.group, "", at.fy, chosen[0]!, reason);
  } else resetSigning(store, me, d.group, unit, at.fy, chosen.map((k) => rule.get(k) ?? ""), reason);
  return { d, facts, store, unit, list, chosen };
}

/** For the confirm box: the Budgets that lose their Revenue and PAT if these people are chosen, "" for the group's own; or why this Reset is refused. */
export const resetBudgetsOf = (session: SessionContext, at: SignScope, keys: readonly string[], seen: string, reason: string): Promise<{ ok: true; budgets: string[] } | { ok: false; message: string }> =>
  withTenant(session, async (tx) => {
    try {
      if (!isSuperSession(session)) throw new Refuse(ONLY_SUPER);
      return { ok: true as const, budgets: (await worked(tx, at, keys, seen, reason)).store.budgetsCleared() };
    } catch (e) {
      if (e instanceof Refuse) return { ok: false as const, message: e.message };
      throw e;
    }
  });

/** Reset the signing for the people chosen: `keys` from readResetList, `seen` its token. All of it happens, or nothing does. With no unit, one of the
 * group's own signatures is taken back for every unit, and that person signs for the whole group again. */
export const resetSigningOf = (session: SessionContext, at: SignScope, keys: readonly string[], seen: string, reason: string): Promise<RoleResult> => write(session, async (tx) => {
  if (!isSuperSession(session)) throw new Refuse(ONLY_SUPER);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', app.current_tenant_id(), ${at.groupId}::uuid, ${at.fy}::integer), 0))`);
  const { d, facts, store, unit, list, chosen } = await worked(tx, at, keys, seen, reason);
  await tx.execute(sql`SELECT app.onehr_csf_reset(${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}::integer, ARRAY[${sql.join(chosen.map((k) => sql`${k}`), sql`, `)}]::text[], ${reason.trim()})`);
  const after = await readWorld(tx, at.groupId, at.fy);
  if (!after) throw new Error("CSF signing: the group's year is gone after the Reset.");
  mustAgree(store, after, at.fy);
  const left = (await factsOf(tx, at.groupId, at.fy))?.books.filter((b) => b.figures).map((b) => b.unit ?? "").sort();
  if (JSON.stringify(left) !== JSON.stringify(facts.books.filter((b) => b.figures && !store.budgetsCleared().includes(d.units.find((u) => u.id === b.unit)?.name ?? "")).map((b) => b.unit ?? "").sort())) {
    throw new Error("CSF signing: the Budgets after the Reset are not what the rules worked out.");
  }
  const names = list.choices.filter((c) => chosen.includes(c.key)).map((c) => `${ROLE_LABEL[c.role] ?? c.role}${c.company ?? c.branch ? `, ${c.company ?? c.branch}` : ""}`);
  return `The signing is reset for ${unit || d.group}. Signs again: ${names.join("; ")}.`;
});

/** A unit whose BG CEO or approver signs again after a Reset. `mine`: the reader holds that seat now, so one signature of theirs closes it. */
export interface OwedUnit { role: string; unitId: string; unit: string; mine: boolean; /** the Reset's words: the super admin's read only */ reason?: string }
/** What is owed in a group's year: every row for the super admin, a signer's own for the BG CEO and the approver, none for anyone else. */
export const readOwed = (session: SessionContext, groupId: string, fy: number): Promise<OwedUnit[]> => withTenant(session, async (tx) => {
  const d = await readWorld(tx, groupId, fy);
  if (!d) return [];
  const all = isSuperSession(session);
  const reasons = new Map(!all ? [] : [...await tx.execute<{ unit: string; role: string; reason: string }>(sql`SELECT unit, role, reason FROM app.onehr_csf_owed_reasons(${groupId}::uuid, ${fy}::integer)`)].map((o) => [`${o.role}:${o.unit}`, o.reason] as const));
  return d.owed.map((o) => ({ ...(all ? { reason: reasons.get(`${o.role}:${o.unit}`) } : {}), role: o.role, unitId: o.unit, unit: d.units.find((u) => u.id === o.unit)?.name ?? "",
    mine: d.me !== null && (o.role === "ec" ? d.approver === d.me : d.gceo.includes(d.me)) })).filter((o) => all || o.mine);
});

/** A choice as the Reset page shows it. `why` is the rules' own refusal when this one can't be reset. */
export interface ResetPick { key: string; role: string; company: string | null; branch: string | null; name: string; agreedOn: string; signedOn: string; why: string | null }
/** One signature that was taken back (source: reset_history): who signed, who took it back and why. A name is empty when its person can't be found. */
export interface ClearedSign { role: string; company: string | null; branch: string | null; signer: string; signedOn: string; clearedOn: string; clearedBy: string; reason: string }
/** One unit's document, or (companyId null) the group's own signatures. */
export interface ResetUnit { groupId: string; group: string; companyId: string | null; unit: string; seen: string; picks: ResetPick[]; owed: string[]; history: ClearedSign[] }
/** `years`: every year with a plan, newest first. */
export interface ResetPage { fy: number; years: number[]; units: ResetUnit[] }

/** What the rules would answer to resetting this one alone, on a copy whose writes go nowhere. */
function refusalFor(d: DbWorld, facts: ResetFacts, unit: string, fy: number, rule: string): string | null {
  const { store } = storeOf(d, facts);
  const me: CsfUserRow = { id: d.me ?? 0, role: "admin", leftAt: null, bgceoBg: null };
  try {
    if (unit === "") reopen(store, me, d.group, "", fy, rule, "check");
    else resetSigning(store, me, d.group, unit, fy, [rule], "check");
    return null;
  } catch (e) {
    if (!(e instanceof Refuse)) throw e;
    return e.message === BM_FROZEN ? null : e.message; // a branch manager can still be chosen together with others
  }
}

/** The group's year of signatures taken back, newest first, by unit ("" for the group's own). The database answers the super admin only. */
async function historyOf(tx: Tx, groupId: string, fy: number): Promise<Map<string, ClearedSign[]>> {
  const out = new Map<string, ClearedSign[]>();
  for (const h of await tx.execute<{ unit: string | null; company: string | null; role: string; branch: string | null; signer: string | null; signed: string; cleared: string; by: string | null; reason: string | null }>(
    sql`SELECT unit, company, role, branch, signer, (signed_at AT TIME ZONE 'UTC')::text AS signed, (cleared_at AT TIME ZONE 'UTC')::text AS cleared, cleared_by AS "by", reason FROM app.onehr_csf_sign_history(${groupId}::uuid, ${fy}::integer)`)) {
    const row: ClearedSign = { role: h.role, company: h.company, branch: h.branch, signer: String(properName(h.signer ?? "")), signedOn: mytDay(h.signed), clearedOn: mytDay(h.cleared),
      clearedBy: String(properName(h.by ?? "")), reason: h.reason ?? "" };
    out.set(h.unit ?? "", [...out.get(h.unit ?? "") ?? [], row]);
  }
  return out;
}

/** One year with a plan, unit by unit: `wanted`, or the newest (source: admin_csf_commit, _commit_fy). Null for anyone but the super admin, and while
 * CSF is off. */
export const loadResetPage = (session: SessionContext, wanted?: number): Promise<ResetPage | null> => withTenant(session, async (tx) => {
  if (!isSuperSession(session)) return null;
  const head = [...await tx.execute<{ on: boolean; groups: string[] | null; years: number[] | null }>(sql`SELECT app.onehr_csf_flag('onehr_csf') AS "on",
    to_json(app.onehr_csf_sign_groups()) AS groups, (SELECT json_agg(y.fy ORDER BY y.fy DESC) FROM (SELECT DISTINCT p.fy FROM public.onehr_csf_plan p) y) AS years`)][0]!;
  const years = head.years ?? [];
  if (!head.on || years.length === 0) return null;
  const fy = wanted !== undefined && years.includes(wanted) ? wanted : years[0]!;
  const names = new Map([...await tx.execute<{ id: number; n: string }>(sql`SELECT id, full_name AS n FROM public.onehr_ye_person`)].map((r) => [r.id, String(properName(r.n))] as const));
  const units: ResetUnit[] = [];
  for (const groupId of head.groups ?? []) {
    const d = await readWorld(tx, groupId, fy);
    const facts = await factsOf(tx, groupId, fy);
    if (!d || !facts || d.plans.length === 0) continue;
    const past = await historyOf(tx, groupId, fy);
    const planned = new Set(d.plans.map((p) => p.unit));
    const own = d.units.filter((u) => planned.has(u.id)).sort((a, b) => a.name.localeCompare(b.name));
    for (const u of [{ id: null as string | null, name: "" }, ...own]) {
      const { list, rule } = listOf(d, facts, storeOf(d, facts).store, u.name, fy);
      const picks = list.choices.map((c): ResetPick => ({ key: c.key, role: c.role, company: c.company === u.name ? null : c.company, branch: c.branch,
        name: names.get(c.personId) ?? "", agreedOn: mytDay(c.agreedAt), signedOn: mytDay(c.signedAt), why: refusalFor(d, facts, u.name, fy, rule.get(c.key)!) }));
      const history = past.get(u.id ?? "") ?? [];
      if (u.id === null && picks.length === 0 && history.length === 0) continue;
      units.push({ groupId, group: d.group, companyId: u.id, unit: u.name, seen: list.seen, picks, owed: d.owed.filter((o) => o.unit === u.id).map((o) => o.role), history });
    }
  }
  return { fy, years, units };
});
