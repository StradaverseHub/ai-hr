// OneHR CSF port, slice C2a: the commitment signing (agree, sign, settle, freeze) and the signing-only gate.
// Source: OneHR @ rev-a.
//   source_module: csf_signing_only 84 (csf_on 63, csf_full_on 69), signing_path_open and its 3 regexes ~92-103.
//   source_module_commit: constants 35-140, AGREE_WORDS 165, agree_words 187, sign_line 192, commit_wording 227, sign_wording 241,
//     _units 289, _unit_plan, _sign_row, _owed_rows, _active_sign 341, plan_company_of 400, unit_bu_signers 418, _holder_ids 480,
//     _ticks ~495, _doc_refusal 528, window_state 979, _need_open 995, my_roles 1036, _role_of 1078, _check_ready 1195, tick 1329,
//     _settle 1363, _freeze 1381, sign_refusal 1396, sign 1412, _resign_units ~1450, _bm_done, settle_freeze 1492, _gceo_skipped 854,
//     _seat_is_step 886, seat_bu_step 902, group_bu_step 910, _skip_bu 922, words_token 1319.
// Rules kept from S: signing has NO order; a plan freezes when its LAST required signature
// lands; a signature is final; signatures stay on a doc edit. Flags are inputs, never process.env. Every read goes through
// SigningStore (one batched read per population: `read`); every write is a store method, called in S's order. Never ported here:
// reopen, reset, may_read_*, scope_state / group_state, branch-manager tick / sign, co-signers, freeze_plan internals, PDFs (later slices).
import { createHash } from "node:crypto";
import { CSF_ROLE_NAMES, CSF_ROLE_SHORT, type CsfRoleKey, type CsfUserRow, type Unit } from "./csf-access";

// ---- the gate (source_module 63-103) ----
export interface GateFlags { csfOn: boolean; csfFullOn: boolean }
/** csf_signing_only: SCORECARD_ON on and SCORECARD_FULL off. */
export const csfSigningOnly = (f: GateFlags): boolean => f.csfOn && !f.csfFullOn;
const SIGNING_OPEN_RE = /^\/csf(?:\/commit(?:\/.*)?|\/demo\/(?:sign-reset|stage))?$/;
const SIGNING_ADMIN_OPEN_RE = /^(?:\/csf\/plan\/\d+\/.*|\/csf\/unit-check|\/admin\/csf(?:\/.*)?)$/;
const SIGNING_ADMIN_SHUT_RE = /^\/admin\/csf\/(?:month|calendar|audit|coordinators)(?:[/.].*)?$/;
/** signing_path_open: python fullmatch (no m flag: a trailing newline never matches; `.` is not given the s flag). */
export function signingPathOpen(path: string, admin: boolean): boolean {
  if (SIGNING_OPEN_RE.test(path)) return true;
  return !!admin && SIGNING_ADMIN_OPEN_RE.test(path) && !SIGNING_ADMIN_SHUT_RE.test(path);
}

// ---- constants (commit.py 35-140) ----
export type SignRole = "bu" | "gceo" | "ec" | "bm";
export const ROLES = ["bu", "gceo", "ec"] as const;
export const BM = "bm";
export const UNIT_ROLES: readonly string[] = ["bu", BM];
export const GROUP_ROLES: readonly string[] = ["gceo", "ec"];
export const SIGN_ONLY: readonly string[] = ["ec"];
export const DOCS = ["csf"] as const;
export const REASON_MAX = 500;
export const BM_SEP = "|";
export const ROLE_LABEL: Readonly<Record<string, string>> = { bu: "BU CEO", gceo: "BG CEO", ec: "Group approver", bm: "Branch manager" };
export const ABILITY: Readonly<Record<string, string>> = { bu: "csf.commit_bu", gceo: "csf.commit_bg", ec: "ec.commit_sign", bm: "csf.commit_bm" };
export const SIGN_CSF_ROLE: Readonly<Record<string, CsfRoleKey>> = { bu: "bu", gceo: "bg", ec: "ec", bm: "owner" };
export const DOC_LABEL: Readonly<Record<string, string>> = { budget: "the budget", csf: "the CSF plan" };
export const SIGN_ONLY_REFUSAL = "The Group approver signs only; there is nothing to agree one by one.";
export const STALE_WORDING = "The wording on this page has changed since you opened it. Reload the page and read it again.";
export const NO_SIGNER_BELOW = "Needs a BG CEO or BU CEO signature: the Group approver's alone does not freeze it.";
export const NOT_RECORDED = "(wording not recorded)";
const NO_SIGNER_UNITS = "Seat a BG CEO first: %d unit%s of this group %s no BU CEO and no BG CEO to sign for %s.";
export function orphanWords(n: number): string {
  return NO_SIGNER_UNITS.replace("%d", String(n)).replace("%s", n === 1 ? "" : "s").replace("%s", n === 1 ? "has" : "have").replace("%s", n === 1 ? "it" : "them");
}

/** S raises Refuse / Stale (a Stale is a Refuse that asks for a reload). */
export class Refuse extends Error { constructor(message: string) { super(message); this.name = "Refuse"; } }
export class Stale extends Refuse { constructor(message: string) { super(message); this.name = "Stale"; } }

// ---- the words (AGREE_WORDS 165-186) ----
const AGREE_WORDS: Readonly<Record<string, string>> = {
  bu: "I agree to the FY{fy} plan of {unit}.",
  gceo: "I endorse the FY{fy} plans of {group}.",
  ec: "I approve the FY{fy} plan of {group}.",
  bm: "As branch manager of {branch}, I agree to the FY{fy} plan of {unit}.",
};
/** agree_words: the wording a role reads and agrees to. The doc key is "csf" only (S's table has no other). */
export function agreeWords(acting: string, doc: string, fy: number, unitName: string, groupName: string, branchName = ""): string {
  if (doc !== "csf") throw new Error(`KeyError: ${doc}`);
  const t = AGREE_WORDS[acting];
  if (t === undefined) throw new Error(`KeyError: ${acting}`);
  return t.replace("{fy}", String(fy)).replace("{unit}", unitName).replace("{group}", groupName).replace("{branch}", branchName);
}
export function signLine(acting: string, fy: number, groupName: string, buStep = true): string {
  if (UNIT_ROLES.includes(acting) || (acting === "gceo" && !buStep)) return "By signing, I agree to this plan.";
  if (acting === "gceo") return "By signing, I endorse these plans.";
  if (acting === "ec") return `By signing, I approve the FY${fy} plan of ${groupName}.`;
  return "";
}
/** words_token: the first 16 hex of sha256 of the UTF-8 text (None / empty gives ""'s hash). */
export const wordsToken = (text: string | null | undefined): string => createHash("sha256").update(text ?? "", "utf8").digest("hex").slice(0, 16);

// ---- rows and the store ----
export interface PlanRow {
  id: number; company: string; version: number; status: string;
  signedBuAt: string | null; signedGceoAt: string | null; signedEcAt: string | null;
  /** C2a part 2 (reopen / reset) reads these; part 1 never does. */
  frozenBy?: number | null; frozenAt?: string | null; rebaselinedAt?: string | null;
  /** C2a part 2 piece 2 (readers) reads these; the writers never do. */
  signedBuBy?: number | null; signedGceoBy?: number | null; signedEcBy?: number | null;
}
export interface SignRow { id: number; company: string; role: string; userId: number; signatureId: number | null; signedWording: string | null; signedAt?: string | null }
export interface TickRow { id: number; company: string; role: string; doc: string; userId: number; agreedWording: string | null; agreedAt?: string | null }
export interface OwedRow { id: number; company: string; role: string; userId: number }
export interface CosignRow { planCompany: string; memberCompany: string; sort: number }
export interface SigningWorld {
  /** co-signed plan units of the group (csf_plan_cosigners, not keyed by year); absent = none. */
  cosigners?: readonly CosignRow[];
  /** every plan of the group for the year (any version); `unitsOf` keeps the newest per company. */
  plans: readonly PlanRow[];
  /** active signatures only. */
  signs: readonly SignRow[];
  ticks: readonly TickRow[];
  /** active owed rows (csf_commit_unit_owed). */
  owed: readonly OwedRow[];
  window: readonly [string | null, string | null] | null;
}
export type AuditChanges = ReadonlyArray<readonly [string, string, string, string]> | { status: readonly [string, string] };
export interface SigningStore {
  /** ONE batched read of the group's year; call it again after a write. */
  read(bg: string, fy: number): SigningWorld;
  user(uid: number): CsfUserRow | null;
  /** buceo_holder(bg, company): the users row, or null. */
  holderOf(bg: string, company: string): CsfUserRow | null;
  /** ids of users with bgceo_bg == bg and not left (the seated BG CEO marker). */
  gceoIds(bg: string): readonly number[];
  buceoSeats(uid: number): readonly Unit[];
  /** csf_roles_of(uid). */
  rolesOf(uid: number): ReadonlySet<string>;
  seatsOn(): boolean;
  /** chair_user_id when chair_on, else null. */
  chairId(): number | null;
  abilityOn(uid: number, ability: string): boolean;
  abilityOffMessage(ability: string): string;
  signatureOwner(signatureId: number): number | null;
  /** sign_open: csf_commit_sign_open for the year (u06/u07). A role with no true entry is held. */
  signOpen(fy: number): Readonly<Partial<Record<string, boolean>>>;
  /** _bm_done for the unit: every named branch manager has signed (true with no branches). */
  bmDone(bg: string, plan: PlanRow, fy: number): boolean;
  deleteOtherTicks(bg: string, company: string, fy: number, doc: string, role: string, uid: number): void;
  /** false when the unique (bg, company, fy, doc, role) row already exists. */
  insertTick(bg: string, company: string, fy: number, doc: string, role: string, uid: number, wording: string): boolean;
  /** false when an active signature for the scope and role already exists. */
  insertSign(bg: string, company: string, fy: number, role: string, uid: number, signatureId: number, wording: string): boolean;
  stampPlan(planId: number, role: string, uid: number): void;
  setStatus(planId: number, status: string): void;
  /** freeze_plan: sets the plan frozen (frozen_by the Approver) and, in the same write, every KPI row's target_signed (stampAtFreeze); throws
   *  Refuse when it cannot (gaps). */
  freezePlan(plan: PlanRow, ecId: number): void;
  clearOwed(owedId: number): void;
  /** `extra` is event_audit's extra note (the reopen / reset un-freeze). */
  audit(event: string, subject: string, changes: AuditChanges, extra?: string): void;
}

// ---- pure reads over a world ----
/** _units: the newest version per company, ordered by company. */
export function unitsOf(w: SigningWorld): PlanRow[] {
  const sorted = [...w.plans].sort((a, b) => (a.company < b.company ? -1 : a.company > b.company ? 1 : b.version - a.version || b.id - a.id));
  const seen = new Set<string>();
  const out: PlanRow[] = [];
  for (const p of sorted) { if (!seen.has(p.company)) { seen.add(p.company); out.push(p); } }
  return out;
}
export const unitPlan = (w: SigningWorld, company: string): PlanRow | null => unitsOf(w).find((p) => p.company === company) ?? null;
export const lastById = <T extends { id: number }>(rows: readonly T[]): T | null => rows.reduce<T | null>((m, r) => (m === null || r.id > m.id ? r : m), null);
export const signRow = (w: SigningWorld, company: string, role: string): SignRow | null => lastById(w.signs.filter((r) => r.company === company && r.role === role));
export const owedRows = (w: SigningWorld, role: string): OwedRow[] => w.owed.filter((r) => r.role === role).sort((a, b) => a.id - b.id);

/** cosigner_members: the companies whose BU CEOs co-sign the plan unit, in sort order ([] for a plain unit). */
export const cosignerMembers = (w: SigningWorld, planCompany: string): string[] =>
  (w.cosigners ?? []).filter((c) => c.planCompany === planCompany)
    .sort((a, b) => a.sort - b.sort || byText(a.memberCompany, b.memberCompany)).map((c) => c.memberCompany);
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** plan_company_of: the unit's own plan wins; else the first plan unit it co-signs that has a plan this year; else null. */
export function planCompanyOf(w: SigningWorld, company: string): string | null {
  if (unitPlan(w, company) !== null) return company;
  const pcs = (w.cosigners ?? []).filter((c) => c.memberCompany === company).map((c) => c.planCompany).sort(byText);
  return pcs.find((pc) => unitPlan(w, pc) !== null) ?? null;
}
/** cosigner_blocked: a co-signing member with its OWN plan this year signs that one; its co-signed step stays unsigned. */
export const cosignerBlocked = (w: SigningWorld, plan: PlanRow, m: string): boolean =>
  m !== plan.company && cosignerMembers(w, plan.company).includes(m) && unitPlan(w, m) !== null;
/** signer_sign: the active BU CEO signature that counts for the plan unit's signer `m`. */
export const signerSign = (w: SigningWorld, plan: PlanRow, m: string): SignRow | null => (cosignerBlocked(w, plan, m) ? null : signRow(w, m, "bu"));

/** _seat_is_step: a seat held by the group's own BG CEO, or empty, is no BU CEO step. */
export function seatIsStep(bg: string, h: CsfUserRow | null): boolean {
  if (h === null) return false;
  return !(h.bgceoBg === bg && h.role !== "admin" && !h.leftAt);
}
/** unit_bu_signers: [[company the signature is keyed by, seat holder]] in order; [] when the unit has no BU CEO step. A co-signed unit is its
 * member companies (the plan unit's own seat makes no step); a member signs while its seat makes a step or it already holds a signature. */
export function unitBuSigners(s: SigningStore, bg: string, w: SigningWorld, plan: PlanRow): Array<[string, CsfUserRow | null]> {
  const members = cosignerMembers(w, plan.company);
  if (members.length > 0) {
    const frozenWithout = plan.status === "frozen" && !!plan.signedEcAt && !plan.signedBuAt;
    return members.flatMap((m): Array<[string, CsfUserRow | null]> => {
      const h = s.holderOf(bg, m);
      return signRow(w, m, "bu") !== null || (!frozenWithout && seatIsStep(bg, h)) ? [[m, h]] : [];
    });
  }
  const holder = s.holderOf(bg, plan.company);
  if (plan.signedBuAt || signRow(w, plan.company, "bu") !== null) return [[plan.company, holder]];
  if (plan.status === "frozen" && plan.signedEcAt) return [];
  return seatIsStep(bg, holder) ? [[plan.company, holder]] : [];
}
export const planBuStep = (s: SigningStore, bg: string, w: SigningWorld, p: PlanRow): boolean => unitBuSigners(s, bg, w, p).length > 0;
export const skipBu = (s: SigningStore, bg: string, w: SigningWorld, p: PlanRow): boolean => !planBuStep(s, bg, w, p);
export function seatBuStep(s: SigningStore, bg: string, w: SigningWorld, seatCompany: string): boolean {
  const pc = planCompanyOf(w, seatCompany);
  const p = pc ? unitPlan(w, pc) : null;
  if (p === null) return true;
  return unitBuSigners(s, bg, w, p).some(([m]) => m === seatCompany);
}
export const groupBuStep = (s: SigningStore, bg: string, w: SigningWorld): boolean => unitsOf(w).some((p) => planBuStep(s, bg, w, p));

/** _active_sign: the signature that counts for a scope (a group role's group signature also covers every unit not owed a re-sign). */
export function activeSign(w: SigningWorld, company: string, role: string, opts: { unit?: string | null; raw?: boolean } = {}): SignRow | null {
  if (role === BM) return null;
  if (!GROUP_ROLES.includes(role) || company) return signRow(w, company, role);
  const g = signRow(w, "", role);
  if (opts.raw || g === null) return g;
  const owedCos = new Set(owedRows(w, role).map((r) => r.company));
  if (opts.unit) {
    const pc = planCompanyOf(w, opts.unit) ?? opts.unit;
    const u = signRow(w, pc, role);
    if (u !== null) return u;
    return owedCos.has(pc) ? null : g;
  }
  return owedCos.size > 0 ? null : g;
}
export const roleSc = (role: string, company: string): string => (role === "bu" || role === BM ? company : "");

export function nextSignoff(p: PlanRow, skipGceo: boolean, skipBuStep: boolean): string | null {
  for (const [k, at] of [["bu", p.signedBuAt], ["gceo", p.signedGceoAt], ["ec", p.signedEcAt]] as const) {
    if ((k === "gceo" && skipGceo) || (k === "bu" && skipBuStep)) continue;
    if (!at) return k;
  }
  return null;
}

/** _gceo_skipped: the BG CEO's signature is not needed (nobody seated, or the Approver signed every frozen unit past them). */
export function gceoSkipped(s: SigningStore, bg: string, w: SigningWorld): boolean {
  if (signRow(w, "", "gceo") !== null) return false;
  if (s.gceoIds(bg).length === 0) return true;
  const units = unitsOf(w);
  if (units.length === 0 || units.some((p) => p.status !== "frozen")) return false;
  return units.some((p) => !p.signedGceoAt && !!p.signedEcAt);
}
/** _no_gceo_slot: a unit's BG CEO slot reads "No BG CEO seated": its plan froze without their stamp (whoever is seated or has signed since), else the group's rule. */
export function noGceoSlot(s: SigningStore, bg: string, w: SigningWorld, unit: string): boolean {
  const plan = unitPlan(w, planCompanyOf(w, unit) ?? unit);
  return (plan !== null && plan.status === "frozen" && !plan.signedGceoAt) || gceoSkipped(s, bg, w);
}
/** _orphan_units: units with nobody to sign for them (no BU CEO step) while no BG CEO has signed. */
export function orphanUnits(s: SigningStore, bg: string, w: SigningWorld): number {
  if (signRow(w, "", "gceo") !== null) return 0;
  return unitsOf(w).filter((p) => p.status !== "frozen" && !planBuStep(s, bg, w, p)).length;
}
export const ecTurnOpen = (s: SigningStore, bg: string, w: SigningWorld): boolean => s.gceoIds(bg).length > 0 || orphanUnits(s, bg, w) === 0;

export function holderIds(s: SigningStore, bg: string, company: string, role: string): Set<number> {
  if (role === "bu") { const h = s.holderOf(bg, company); return h ? new Set([h.id]) : new Set(); }
  if (role === "gceo") return new Set(s.gceoIds(bg));
  if (role === BM) return new Set();
  const c = s.chairId();
  return c !== null ? new Set([c]) : new Set();
}
/** _ticks: {doc: tick} of `role`; until the role has signed only the seat's current holder's ticks count. */
export function ticksOf(s: SigningStore, bg: string, w: SigningWorld, company: string, role: string, anyHolder = false): Record<string, TickRow> {
  let rows = w.ticks.filter((t) => t.company === company && t.role === role);
  if (!anyHolder && activeSign(w, company, role, { raw: true }) === null) {
    const mine = holderIds(s, bg, company, role);
    rows = rows.filter((t) => mine.has(t.userId));
  }
  const out: Record<string, TickRow> = {};
  for (const t of rows) out[t.doc] = t;
  return out;
}
export function docRefusal(w: SigningWorld, company: string, doc: string, plan: PlanRow | null): string | null {
  if (doc === "csf" && (company ? !plan : unitsOf(w).length === 0)) return "There is no CSF plan to agree to yet.";
  return null;
}

// ---- the window ----
export interface WindowState { state: "before" | "open" | "closed"; opens_on: string | null; closes_on: string | null; set: boolean }
export function windowState(w: SigningWorld, today: string): WindowState {
  const win = w.window;
  if (!win || !win[0]) return { state: "before", opens_on: null, closes_on: null, set: false };
  const [o, c] = win;
  // u08: an empty or missing close date means the window stays open.
  const closes = c || null;
  return { state: today < o ? "before" : closes && today > closes ? "closed" : "open", opens_on: o, closes_on: closes, set: true };
}
export function needOpen(w: SigningWorld, today: string): void {
  const ws = windowState(w, today);
  if (ws.state === "open") return;
  if (ws.state === "closed") throw new Refuse(`The signing window closed on ${ws.closes_on}. Agreeing and signing are closed now.`);
  if (ws.set) throw new Refuse(`The signing window opens on ${ws.opens_on}. Agreeing and signing are not taken before then.`);
  throw new Refuse("The signing window has not been set yet.");
}

// ---- who may act ----
export const isBgceoOf = (u: CsfUserRow | null, bg: string): boolean => !!u && u.bgceoBg === bg;
export function holdsRole(s: SigningStore, me: CsfUserRow, role: string): boolean {
  if (me.role === "admin") return s.seatsOn();
  return s.rolesOf(me.id).has(SIGN_CSF_ROLE[role]);
}
export const noRoleRefusal = (role: string): string => `You don't hold the ${CSF_ROLE_NAMES[SIGN_CSF_ROLE[role]]} CSF role. The super admin gives it on Roles & access › ${CSF_ROLE_SHORT[SIGN_CSF_ROLE[role]]}.`;

/** my_roles: {role: [scopes]} the person can sign as now (bm is not ported and stays empty). */
export function myRoles(s: SigningStore, me: CsfUserRow | null, fy: number, bgs: { planBgs: readonly string[] }): Record<string, Array<string | Unit>> {
  const out: Record<string, Array<string | Unit>> = { bu: [], gceo: [], ec: [], bm: [] };
  if (!me) return out;
  for (const seat of s.buceoSeats(me.id)) {
    const w = s.read(seat[0], fy);
    if (seatBuStep(s, seat[0], w, seat[1])) out.bu.push(seat);
  }
  const bg = (me.bgceoBg || "").trim() ? me.bgceoBg : null;
  if (bg && isBgceoOf(me, bg)) out.gceo = [bg];
  if (s.chairId() === me.id) out.ec = [...bgs.planBgs];
  for (const r of ROLES) {
    if (out[r].length > 0 && !(holdsRole(s, me, r) && s.abilityOn(me.id, ABILITY[r]))) out[r] = [];
  }
  return out;
}

/** SIGN_OPEN_ROLES: the roles the super admin switches on one by one. */
const SIGN_OPEN_ROLES = ["bm", "bu", "gceo", "ec"];
export const TIER_HELD = "Signing opens for you later.";
/** tier_hold: true while this role's signing is not switched on for the year; an admin is never held. */
export function tierHold(s: SigningStore, me: CsfUserRow, role: string, fy: number): boolean {
  return me.role !== "admin" && SIGN_OPEN_ROLES.includes(role) && s.signOpen(fy)[role] !== true;
}

export function roleOf(s: SigningStore, me: CsfUserRow | null, bg: string, company: string, fy: number): string {
  if (!me) throw new Refuse("Sign in first.");
  if (me.leftAt) throw new Refuse("You no longer hold a seat in this chain.");
  const w = s.read(bg, fy);
  if (company) {
    if (!s.buceoSeats(me.id).some((x) => x[0] === bg && x[1] === company)) throw new Refuse("You do not hold the BU CEO seat of this unit.");
    if (!seatBuStep(s, bg, w, company)) throw new Refuse("This unit has no BU CEO step: the BG CEO signs for it, for the group.");
    if (!holdsRole(s, me, "bu")) throw new Refuse(noRoleRefusal("bu"));
    if (!s.abilityOn(me.id, ABILITY.bu)) throw new Refuse(s.abilityOffMessage(ABILITY.bu));
    return "bu";
  }
  const cands: string[] = [];
  if (isBgceoOf(me, bg)) cands.push("gceo");
  if (s.chairId() === me.id) cands.push("ec");
  if (cands.length === 0) throw new Refuse("You are not the BG CEO of this group or the Group approver.");
  const norole = cands.filter((r) => !holdsRole(s, me, r));
  let left = cands.filter((r) => !norole.includes(r));
  if (left.length === 0) throw new Refuse(noRoleRefusal(norole[0]));
  const off = left.filter((r) => !s.abilityOn(me.id, ABILITY[r]));
  left = left.filter((r) => !off.includes(r));
  if (left.length === 0) throw new Refuse(s.abilityOffMessage(ABILITY[off[0]]));
  const unsigned = left.filter((r) => activeSign(w, "", r, { raw: true }) === null);
  // A role whose signing is on hold never hides one the person can sign (stable: held last).
  if (unsigned.length > 1) unsigned.sort((a, b) => Number(tierHold(s, me, a, fy)) - Number(tierHold(s, me, b, fy)));
  return unsigned[0] ?? left[0];
}

export function checkReady(s: SigningStore, me: CsfUserRow | null, bg: string, company: string, fy: number, today: string): { role: string; plan: PlanRow | null } {
  const role = roleOf(s, me, bg, company, fy);
  const w = s.read(bg, fy);
  needOpen(w, today);
  if (tierHold(s, me as CsfUserRow, role, fy)) throw new Refuse(TIER_HELD);
  const pc = company ? planCompanyOf(w, company) : null;
  const plan = pc ? unitPlan(w, pc) : null;
  if (company && plan === null) throw new Refuse(`This unit has no CSF plan for FY${fy}.`);
  if (company && plan !== null && plan.status === "frozen") throw new Refuse("This unit's plan is already frozen (signed off the earlier way); it cannot take a commitment signature.");
  if (activeSign(w, roleSc(role, company), role) !== null) throw new Stale("A signature is final.");
  if (role === "gceo" && gceoSkipped(s, bg, w)) throw new Stale("Every plan of the group is already final, so there is nothing left to sign.");
  if (role === "ec" && !ecTurnOpen(s, bg, w)) throw new Refuse(orphanWords(orphanUnits(s, bg, w)));
  return { role, plan };
}

export const subjectOf = (fy: number, bg: string, company: string): string => `FY${fy} ${bg}${company ? " / " + company : ""}`;

/** commit_wording: the agree wording for the role in the scope (the unit and group names are shown as filed). */
export function commitWording(role: string, bg: string, company: string, fy: number, doc: string): string {
  return agreeWords(role, doc, fy, company, bg, "");
}
export function signWording(s: SigningStore, role: string, bg: string, fy: number): string {
  const w = s.read(bg, fy);
  return signLine(role, fy, bg, role === "gceo" ? groupBuStep(s, bg, w) : true);
}

export function tick(s: SigningStore, me: CsfUserRow | null, bg: string, company: string, fy: number, doc: string, today: string, wtok?: string | null): { role: string; doc: string } {
  if (!(DOCS as readonly string[]).includes(doc)) throw new Refuse("Unknown document.");
  const { role, plan } = checkReady(s, me, bg, company, fy, today);
  if (SIGN_ONLY.includes(role)) throw new Refuse(SIGN_ONLY_REFUSAL);
  const w = s.read(bg, fy);
  const why = docRefusal(w, plan ? plan.company : company, doc, plan);
  if (why) throw new Refuse(why);
  if (doc in ticksOf(s, bg, w, company, role)) throw new Refuse(`You have already agreed ${DOC_LABEL[doc]}; an agree is final.`);
  const words = commitWording(role, bg, company, fy, doc);
  if (wtok && wtok !== wordsToken(words)) throw new Stale(STALE_WORDING);
  const m = me as CsfUserRow;
  s.deleteOtherTicks(bg, company, fy, doc, role, m.id);
  if (!s.insertTick(bg, company, fy, doc, role, m.id, words)) throw new Refuse(`You have already agreed ${DOC_LABEL[doc]}; an agree is final.`);
  s.audit("csf_commit_tick", subjectOf(fy, bg, company), [[ROLE_LABEL[role], `${DOC_LABEL[doc]} agree`, "not agreed", "agreed"]]);
  return { role, doc };
}

/** _settle: status follows the stamps ('signed' once every needed one is in, else 'draft'); a frozen plan is never touched. */
export function settle(s: SigningStore, bg: string, fy: number, planId: number, skipGceo: boolean, skipBuStep: boolean): PlanRow {
  const p = s.read(bg, fy).plans.find((x) => x.id === planId) as PlanRow;
  if (p.status === "frozen") return p;
  const st = nextSignoff(p, skipGceo, skipBuStep) === null ? "signed" : "draft";
  s.setStatus(planId, st);
  if (st !== p.status) s.audit("csf_plan_status", `plan:${p.company}`, { status: [p.status, st] });
  return s.read(bg, fy).plans.find((x) => x.id === planId) as PlanRow;
}
/** cosigner_add: THE one writer of a co-signer row, with its refusals. Returns the new row's sort. */
export function cosignerAdd(s: { read(bg: string, fy: number): SigningWorld; insertCosigner(bg: string, planCompany: string, member: string, sort: number, by: number | null): void },
  bg: string, planCompany: string, member: string, fy: number, by: number | null = null): number {
  const [g, pc, m] = [bg.trim(), planCompany.trim(), member.trim()];
  if (!(g && pc && m)) throw new Refuse("Name the business group, the plan unit and the member company.");
  if (m === pc) throw new Refuse(`${m} is the plan unit itself: its own BU CEO makes no step, so it cannot also be a co-signer of its plan.`);
  const w = s.read(g, fy);
  if (unitPlan(w, pc) === null) throw new Refuse(`${pc} has no FY${fy} plan to co-sign.`);
  if (unitPlan(w, m) !== null) throw new Refuse(`${m} has its own FY${fy} plan, so it signs that plan and cannot co-sign ${pc}'s. Remove or merge its own plan first.`);
  const other = (w.cosigners ?? []).find((c) => c.memberCompany === m && c.planCompany !== pc);
  if (other) throw new Refuse(`${m} already co-signs ${other.planCompany}'s plan, so it cannot co-sign ${pc}'s.`);
  const sort = Math.max(-1, ...(w.cosigners ?? []).filter((c) => c.planCompany === pc).map((c) => c.sort)) + 1;
  s.insertCosigner(g, pc, m, sort, by);
  return sort;
}

export interface Skipped { plan_id: number; company: string; reason: string }
export function freeze(s: SigningStore, bg: string, fy: number, planId: number, ecId: number, skipped: Skipped[], company: string, skipGceo: boolean, skipBuStep: boolean): boolean {
  const p = settle(s, bg, fy, planId, skipGceo, skipBuStep);
  if (p.status === "frozen") return false;
  if (skipGceo && skipBuStep) { skipped.push({ plan_id: planId, company, reason: NO_SIGNER_BELOW }); return false; }
  try { s.freezePlan(p, ecId); return true; } catch (e) {
    if (e instanceof Refuse) { skipped.push({ plan_id: planId, company, reason: e.message }); return false; }
    throw e;
  }
}

export function signRefusal(s: SigningStore, role: string, bg: string, company: string, fy: number, plan: PlanRow | null): void {
  const w = s.read(bg, fy);
  if (SIGN_ONLY.includes(role)) {
    for (const d of DOCS) {
      const why = docRefusal(w, company, d, plan);
      if (why) throw new Refuse(why.replace("cannot be agreed", "cannot be signed").replace("to agree to", "to sign"));
    }
    return;
  }
  const have = ticksOf(s, bg, w, company, role);
  const missing = DOCS.filter((d) => !(d in have));
  if (missing.length > 0) throw new Refuse(`Agree ${missing.map((d) => DOC_LABEL[d]).join(" and ")} before signing.`);
}

export interface SignOut { role: string; company: string; late: boolean; frozen: number[]; skipped: Skipped[]; waiting_on_cosigners: number; resigned?: string[] }

export function sign(s: SigningStore, me: CsfUserRow | null, bg: string, company: string, fy: number, signatureId: number | null | undefined, today: string, wtok?: string | null): SignOut {
  const { role, plan } = checkReady(s, me, bg, company, fy, today);
  signRefusal(s, role, bg, roleSc(role, company), fy, plan);
  const m = me as CsfUserRow;
  const owner = signatureId ? s.signatureOwner(signatureId) : null;
  if (!signatureId || owner === null || owner !== m.id) throw new Refuse("Pick your own saved signature.");
  const line = signWording(s, role, bg, fy);
  if (wtok && wtok !== wordsToken(line)) throw new Stale(STALE_WORDING);
  let w = s.read(bg, fy);
  if (GROUP_ROLES.includes(role) && activeSign(w, "", role, { raw: true }) !== null) return resignUnits(s, m, bg, fy, role, signatureId, line);
  if (!s.insertSign(bg, company, fy, role, m.id, signatureId, line)) throw new Stale("A signature is final.");
  s.audit("csf_commit_sign", subjectOf(fy, bg, company), [[ROLE_LABEL[role] ?? role, "signature", "not signed", "signed"]]);
  w = s.read(bg, fy);
  const targets = role === "bu" ? [plan as PlanRow] : unitsOf(w).filter((p) => p.status !== "frozen");
  const out: SignOut = { role, company, late: false, frozen: [], skipped: [], waiting_on_cosigners: 0 };
  if (role === "bu") {
    // a co-signed unit's BU CEO step is complete only when every co-signer has signed; the plan's stamp is the last signer's
    const p = plan as PlanRow;
    const left = unitBuSigners(s, bg, w, p).filter(([x]) => signerSign(w, p, x) === null);
    if (left.length > 0) return { ...out, waiting_on_cosigners: left.length };
  }
  const skip = gceoSkipped(s, bg, w);
  for (const p of targets) {
    s.stampPlan(p.id, role, m.id);
    settle(s, bg, fy, p.id, skip, skipBu(s, bg, s.read(bg, fy), p));
  }
  settleFreeze(s, bg, fy, out);
  return out;
}

/** _resign_units: the BG CEO / Approver signs again for the units a Reset took their signature off, and only those. */
export function resignUnits(s: SigningStore, me: CsfUserRow, bg: string, fy: number, role: string, signatureId: number, line: string): SignOut {
  const out: SignOut = { role, company: "", late: false, frozen: [], skipped: [], waiting_on_cosigners: 0, resigned: [] };
  const skip = gceoSkipped(s, bg, s.read(bg, fy));
  for (const o of owedRows(s.read(bg, fy), role)) {
    s.clearOwed(o.id);
    const p = unitPlan(s.read(bg, fy), o.company);
    if (p === null) continue;
    if (!s.insertSign(bg, o.company, fy, role, me.id, signatureId, line)) throw new Stale("A signature is final.");
    if (p.status !== "frozen") {
      s.stampPlan(p.id, role, me.id);
      settle(s, bg, fy, p.id, skip, skipBu(s, bg, s.read(bg, fy), p));
    }
    (out.resigned as string[]).push(o.company);
  }
  s.audit("csf_commit_sign", `FY${fy} ${bg} / ${(out.resigned as string[]).join(", ") || "-"}`, [[ROLE_LABEL[role] ?? role, "signature", "reset", "signed again"]]);
  settleFreeze(s, bg, fy, out);
  return out;
}

/** settle_freeze: each unit plan freezes as v1 the moment its LAST required signature is in, whoever signed last. */
export function settleFreeze(s: SigningStore, bg: string, fy: number, out: { frozen?: number[]; skipped?: Skipped[] } = {}): { frozen: number[]; skipped: Skipped[] } {
  const o = out as { frozen: number[]; skipped: Skipped[] };
  o.frozen ??= [];
  o.skipped ??= [];
  if (activeSign(s.read(bg, fy), "", "ec", { raw: true }) === null) return o;
  const skip = gceoSkipped(s, bg, s.read(bg, fy));
  for (const p of unitsOf(s.read(bg, fy))) {
    if (p.status === "frozen") continue;
    const w = s.read(bg, fy);
    const ec = activeSign(w, "", "ec", { unit: p.company });
    if (ec === null) continue;
    const sb = skipBu(s, bg, w, p);
    const cur = settle(s, bg, fy, p.id, skip, sb);
    if (nextSignoff(cur, skip, sb) !== null || !s.bmDone(bg, cur, fy)) continue;
    if (freeze(s, bg, fy, p.id, ec.userId, o.skipped, p.company, skip, sb)) o.frozen.push(p.id);
  }
  return o;
}
