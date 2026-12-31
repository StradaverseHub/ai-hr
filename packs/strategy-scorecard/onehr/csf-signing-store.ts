// OneHR CSF port: the database behind the signing rules (csf-signing.ts), and the calls that agree, sign, save a signature and set the window.
// Source: OneHR, source_module_commit (tick, sign), source_module_admin (admin_csf_commit_window) and sign_open_set.
// The rules run first on one read of the group's year and give the words. Then only the agree or the signature is written: migrations 19802
// and 19804 check it again, write the audit row, stamp the plans and freeze them. What the rules expected and what the database did must agree.
// Not here yet: branch managers, co-signed units, the budget, signed copies, Reopen and Reset.
import { sql } from "drizzle-orm";
import { withTenant, type SessionContext, type Tx } from "../../../db/client";
import { isSuperSession, type RoleResult } from "../../performance/onehr/role-admin-service";
import { LEADER_ABILITY_LABEL } from "../../performance/onehr/yearend-permissions";
import { storedTextRefusal } from "../../performance/onehr/source-screen";
import type { CsfUserRow } from "./csf-access";
import {
  REASON_MAX, Refuse, ROLE_LABEL, SIGN_CSF_ROLE, sign, tick, unitsOf,
  type OwedRow, type PlanRow, type SigningStore, type SignOut, type SignRow, type TickRow,
} from "./csf-signing";

interface DbWorld {
  group: string;
  units: Array<{ id: string; name: string; holders: number[] }>;
  plans: Array<{ id: number; unit: string; version: number; status: string; bu: string | null; gceo: string | null; ec: string | null }>;
  ticks: Array<{ id: number; unit: string | null; role: string; person: number; wording: string }>;
  signs: Array<{ id: number; unit: string | null; role: string; person: number; signature: number; wording: string }>;
  window: [string, string | null] | null;
  open: Record<string, boolean>;
  gceo: number[]; approver: number | null; seatsOn: boolean; off: string[];
  me: number | null; admins: number[]; signatures: number[]; today: string;
}
type Write = { kind: "tick" | "sign"; company: string; role: string; wording: string; signatureId?: number };

export const NOT_IN_GROUP = "You are not the BG CEO of this group or the Group approver.";
export const SIGN_IN_AS_SIGNER = "Only the person in the seat agrees or signs, in their own session.";
const WINDOW_ADMIN = "Only the super admin, or an admin whose role covers the whole company, sets the signing window.";
const DISAGREE = "CSF signing: the plans' state after the write is not what the rules worked out.";
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const SIGNATURE_MAX = 2 * 1024 * 1024;

async function readWorld(tx: Tx, groupId: string, fy: number): Promise<DbWorld | null> {
  return [...await tx.execute<{ w: DbWorld | null }>(sql`SELECT app.onehr_csf_sign_world(${groupId}::uuid, ${fy}::integer) AS w`)][0]?.w ?? null;
}

/** The store the signing rules expect, over one read. Names are the keys, as in OneHR; its writes stay in memory, and the one agree or
 * signature to save is left in `writes`. */
function storeOf(d: DbWorld): { store: SigningStore; writes: Write[]; me: CsfUserRow | null } {
  const nameOf = new Map(d.units.map((u) => [u.id, u.name]));
  if (new Set(nameOf.values()).size !== nameOf.size) throw new Refuse("Two units of this group have the same name. Rename one before anyone signs.");
  const unit = (id: string | null): string => (id === null ? "" : nameOf.get(id) ?? id);
  const holders = new Map(d.units.map((u) => [u.name, u.holders]));
  const person = (id: number): CsfUserRow => ({ id, role: d.admins.includes(id) ? "admin" : "user", leftAt: null, bgceoBg: d.gceo.includes(id) ? d.group : null });
  const now = new Date().toISOString();
  const plans: PlanRow[] = d.plans.map((p) => ({ id: p.id, company: unit(p.unit), version: p.version, status: p.status, signedBuAt: p.bu, signedGceoAt: p.gceo, signedEcAt: p.ec }));
  let ticks: TickRow[] = d.ticks.map((t) => ({ id: t.id, company: unit(t.unit), role: t.role, doc: "csf", userId: t.person, agreedWording: t.wording }));
  const signs: SignRow[] = d.signs.map((s) => ({ id: s.id, company: unit(s.unit), role: s.role, userId: s.person, signatureId: s.signature, signedWording: s.wording }));
  const owed: OwedRow[] = [];
  const writes: Write[] = [];
  const nextId = (rows: ReadonlyArray<{ id: number }>): number => Math.max(0, ...rows.map((r) => r.id)) + 1;
  const plan = (id: number): PlanRow => {
    const p = plans.find((x) => x.id === id);
    if (!p) throw new Error("CSF signing: no such plan in this group's year.");
    return p;
  };
  const store: SigningStore = {
    read: () => ({ plans: plans.map((p) => ({ ...p })), signs: [...signs], ticks: [...ticks], owed, window: d.window }),
    user: person,
    holderOf: (_bg, company) => { const h = holders.get(company)?.[0]; return h === undefined ? null : person(h); },
    gceoIds: () => d.gceo,
    buceoSeats: (uid) => d.units.filter((u) => u.holders.includes(uid)).map((u) => [d.group, u.name] as const),
    rolesOf: (uid) => new Set(!d.seatsOn ? [] : [
      ...(d.units.some((u) => u.holders.includes(uid)) ? [SIGN_CSF_ROLE.bu!] : []),
      ...(d.gceo.includes(uid) ? [SIGN_CSF_ROLE.gceo!] : []),
      ...(d.approver === uid ? [SIGN_CSF_ROLE.ec!] : []),
    ]),
    seatsOn: () => d.seatsOn,
    chairId: () => d.approver,
    abilityOn: (uid, ability) => d.admins.includes(uid) || !d.off.includes(ability), // a leader switch never stops an admin
    abilityOffMessage: (ability) => `${LEADER_ABILITY_LABEL[ability] ?? "This"} is switched off for your role in OneHR.`,
    signatureOwner: (id) => (d.signatures.includes(id) ? d.me : null),
    signOpen: () => d.open,
    bmDone: () => true, // ai-hr names no branch managers yet
    deleteOtherTicks: (_bg, company, _fy, doc, role, uid) => {
      ticks = ticks.filter((t) => !(t.company === company && t.doc === doc && t.role === role && t.userId !== uid));
    },
    insertTick: (_bg, company, _fy, doc, role, uid, wording) => {
      if (ticks.some((t) => t.company === company && t.doc === doc && t.role === role)) return false;
      ticks.push({ id: nextId(ticks), company, role, doc, userId: uid, agreedWording: wording });
      writes.push({ kind: "tick", company, role, wording });
      return true;
    },
    insertSign: (_bg, company, _fy, role, uid, signatureId, wording) => {
      if (signs.some((x) => x.company === company && x.role === role)) return false;
      signs.push({ id: nextId(signs), company, role, userId: uid, signatureId, signedWording: wording });
      writes.push({ kind: "sign", company, role, wording, signatureId });
      return true;
    },
    stampPlan: (id, role) => {
      const p = plan(id);
      if (role === "bu") p.signedBuAt = now; else if (role === "gceo") p.signedGceoAt = now; else p.signedEcAt = now;
    },
    setStatus: (id, status) => { plan(id).status = status; },
    freezePlan: (p) => { plan(p.id).status = "frozen"; },
    clearOwed: () => { throw new Error("CSF signing: no signature is owed before Reset is built."); },
    audit: () => {}, // the database writes the audit row with the change itself
  };
  return { store, writes, me: d.me === null ? null : person(d.me) };
}

const refusalOf = (error: unknown): string | null => {
  if (error instanceof Refuse) return error.message;
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    if ((e as { code?: unknown }).code === "42501" && !/permission denied|row-level security/.test(e.message)) return e.message; // the database's own words
  }
  return null;
};
async function write(session: SessionContext, fn: (tx: Tx) => Promise<string>): Promise<RoleResult> {
  try {
    return { ok: true, message: await withTenant(session, fn) };
  } catch (error) {
    const message = refusalOf(error);
    if (message === null) throw error;
    return { ok: false, message };
  }
}

/** Where someone agrees or signs: a unit for the BU CEO, else the whole business group. */
export interface SignScope { groupId: string; companyId: string | null; fy: number }

async function act<T>(tx: Tx, at: SignScope, rule: (s: SigningStore, me: CsfUserRow, bg: string, company: string, today: string) => T): Promise<T> {
  // one agree or signature in a group's year at a time, read after the wait (the database takes the same lock)
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', app.current_tenant_id(), ${at.groupId}::uuid, ${at.fy}::integer), 0))`);
  const d = await readWorld(tx, at.groupId, at.fy);
  if (!d) throw new Refuse(NOT_IN_GROUP);
  const { store, writes, me } = storeOf(d);
  if (!me) throw new Refuse(SIGN_IN_AS_SIGNER);
  const unit = at.companyId === null ? "" : d.units.find((u) => u.id === at.companyId)?.name;
  if (unit === undefined) throw new Refuse("You do not hold the BU CEO seat of this unit.");
  const out = rule(store, me, d.group, unit, d.today);
  for (const w of writes) {
    if (w.kind === "tick") {
      await tx.execute(sql`INSERT INTO public.onehr_csf_tick (tenant_id, group_id, company_id, fy, role, wording)
        VALUES (app.current_tenant_id(), ${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}, ${w.role}, ${w.wording})`);
    } else {
      await tx.execute(sql`INSERT INTO public.onehr_csf_sign (tenant_id, group_id, company_id, fy, role, signature_id, wording)
        VALUES (app.current_tenant_id(), ${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}, ${w.role}, ${w.signatureId ?? null}, ${w.wording})`);
    }
  }
  const after = await readWorld(tx, at.groupId, at.fy);
  const state = (rows: PlanRow[]): string => JSON.stringify(rows.map((p) => [p.id, p.status, !!p.signedBuAt, !!p.signedGceoAt, !!p.signedEcAt]).sort((a, b) => Number(a[0]) - Number(b[0])));
  if (!after || state(unitsOf(storeOf(after).store.read(d.group, at.fy))) !== state(unitsOf(store.read(d.group, at.fy)))) throw new Error(DISAGREE);
  return out;
}

/** Agree the CSF plan. `words` is the token of the wording the page showed (wordsToken). */
export const agreePlan = (session: SessionContext, at: SignScope, words: string): Promise<RoleResult> => write(session, async (tx) => {
  const out = await act(tx, at, (s, me, bg, company, today) => tick(s, me, bg, company, at.fy, "csf", today, needWords(words)));
  return `Agreed as ${ROLE_LABEL[out.role]}.`;
});
/** Sign with one of the signer's own saved signatures. */
export const signPlans = (session: SessionContext, at: SignScope, signatureId: number, words: string): Promise<RoleResult> => write(session, async (tx) => {
  const out: SignOut = await act(tx, at, (s, me, bg, company, today) => sign(s, me, bg, company, at.fy, signatureId, today, needWords(words)));
  const n = out.frozen.length;
  return `Signed as ${ROLE_LABEL[out.role]}.${n > 0 ? ` ${n} plan${n === 1 ? " is" : "s are"} now final.` : ""}`;
});
function needWords(words: string): string {
  if (!words.trim()) throw new Refuse("Reload the page and read the wording again.");
  return words;
}

/** Save the signer's own signature, a PNG. Returns its id. */
export async function saveSignature(session: SessionContext, kind: "draw" | "upload", image: Uint8Array): Promise<{ ok: true; id: number } | { ok: false; message: string }> {
  if (image.length > SIGNATURE_MAX) return { ok: false, message: "The signature must be 2 MB or smaller." };
  if (image.length < 9 || PNG.some((b, i) => image[i] !== b)) return { ok: false, message: "The signature must be a PNG picture." };
  return withTenant(session, async (tx) => {
    const may = [...await tx.execute<{ me: number | null; may: boolean }>(sql`SELECT app.onehr_csf_signer() AS me, cardinality(app.onehr_csf_sign_groups()) > 0 AS may`)][0];
    if (!may?.me || !may.may) return { ok: false as const, message: SIGN_IN_AS_SIGNER };
    const row = [...await tx.execute<{ id: number }>(sql`INSERT INTO public.onehr_csf_signature (tenant_id, person_id, kind, image)
      VALUES (app.current_tenant_id(), app.onehr_csf_signer(), ${kind}, decode(${Buffer.from(image).toString("hex")}, 'hex')) RETURNING id`)][0]!;
    return { ok: true as const, id: row.id };
  });
}
/** A saved signature's picture, or null when the reader may not see it (the row rule is mayReadSignature's). */
export const readSignature = (session: SessionContext, id: number): Promise<Uint8Array | null> => withTenant(session, async (tx) => {
  const hex = [...await tx.execute<{ hex: string }>(sql`SELECT encode(image, 'hex') AS hex FROM public.onehr_csf_signature WHERE id = ${id}`)][0]?.hex;
  return hex ? new Uint8Array(Buffer.from(hex, "hex")) : null;
});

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
