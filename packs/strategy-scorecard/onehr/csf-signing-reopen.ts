// OneHR CSF port, slice C2a part 2 piece 1: the super admin's Reopen and Reset of the signing.
// Source: OneHR @ rev-a, source_module_commit: _reason 965, _chain 1608, reopen_preview 1617, _unfreeze_blockers 1624,
//   _froze_by_ec 1641, reopen 1654, _retire_copies 1747, _tick_rows_raw 1768, reset_targets 1773, _unit_unsign 1802, _keep_ticks 1831,
//   reset_signing 1841, _gceo_seated 927.
// Rules kept from S: a Reopen clears ONE signature and what rests on it now; every other signature stands. A plan the Approver's signing froze goes back to draft only when clean (no re-baseline, no later version, no check-in data),
// else the whole Reopen / Reset is refused and nothing changes. A plan frozen the earlier manual way is left alone. A unit's Reset of the BG CEO or
// the Approver takes their signature off THIS unit only. Every cleared signature,
// agree and branch-manager row is kept inactive with who / why. Signatures stay on a doc edit: nothing here is called by one.
// Transactions: reopen and resetSigning are ALL OR NOTHING; the caller runs each in one transaction and rolls back on a Refuse (S reset_signing
// docstring), which matters for resetSigning's branch-manager check, made after its writes.
// Not ported here (later pieces): branch-manager tick / sign, the readers
// (may_read_*), group_state / scope_state, budget_figures_clear and budget_agreed internals (store methods), the email outbox wording.
import type { CsfUserRow } from "./csf-access";
import {
  BM, BM_SEP, GROUP_ROLES, REASON_MAX, ROLES, Refuse, activeSign, cosignerMembers, gceoSkipped, planCompanyOf, settle, signRow, skipBu, unitBuSigners, unitPlan, unitsOf,
  type PlanRow, type SignRow, type SigningStore, type SigningWorld, type TickRow,
} from "./csf-signing";

// ---- rows and the store ----
export interface BranchCommitRow { company: string; branch: string; userId: number; agreedAt: string | null; signedAt: string | null }
export interface ReopenWorld extends SigningWorld {
  /** active csf_branch_commits rows of the group's year. */
  branchCommits: readonly BranchCommitRow[];
  /** companies with a csf_budget_docs row for the group's year. */
  budgetDocs: readonly string[];
}
/** The check-in data a frozen plan may already have (_unfreeze_blockers' five reads, in S's order). */
export const CHECKIN_LABELS = ["monthly KPI numbers", "action plan updates", "indicator readings", "month sign-offs", "month reviews"] as const;
export const OUT_OF_DATE = "The page is out of date: someone on it has changed. Reload and try again. Nothing was changed.";
export const BM_FROZEN = "The plan is frozen with the branch managers' signatures in it, so a branch manager can't sign again on their own. Choose the "
  + "BU CEO or the Group approver too, so the plan goes back to draft. Nothing was changed.";

export interface ReopenStore extends SigningStore {
  read(bg: string, fy: number): ReopenWorld;
  isSuper(me: CsfUserRow): boolean;
  /** ai_draft.stored_text_refusal: true when the text can't be stored as written. */
  storedTextRefusal(text: string): boolean;
  /** _gceo_seated: the lowest id of a user with bgceo_bg == bg and not left, or null. */
  gceoSeated(bg: string): number | null;
  /** which CHECKIN_LABELS the plan already has data for (one call; order does not matter). */
  checkinHas(planId: number): ReadonlySet<string>;
  /** AD.budget_agreed. */
  budgetAgreed(bg: string, company: string, fy: number): boolean;
  /** budget_figures_clear(..., signing=True): the books an unlock took out of the signing lose their Revenue and PAT. */
  budgetFiguresClear(bg: string, companies: readonly string[], fy: number, byId: number, reason: string): void;
  /** the sign row goes inactive with cleared_at / cleared_by / clear_reason. */
  clearSign(signId: number, byId: number, reason: string): void;
  /** every active sign of `role` stored for a single unit (company <> '') goes inactive, as clearSign. */
  clearUnitSigns(bg: string, fy: number, role: string, byId: number, reason: string): void;
  /** every active owed row of `role` goes inactive. */
  deactivateOwed(bg: string, fy: number, role: string): void;
  deleteTicks(bg: string, company: string, fy: number, role: string): void;
  /** DELETE the group ('') gceo ticks whose user is not `seated` (all of them when seated is null). */
  deleteGceoGroupTicksExcept(bg: string, fy: number, seated: number | null): void;
  /** signed_<role>_by / _at = NULL on the plan. */
  clearStamp(planId: number, role: string): void;
  /** status 'draft', frozen_by / frozen_at NULL, and target_signed NULL on every KPI row: the next freeze stamps them again. */
  unfreezePlan(planId: number): void;
  /** active csf_commit_copies of the group's year (only `companies` when given) go inactive; their queued copy emails are withdrawn. */
  retireCopies(bg: string, fy: number, companies: readonly string[] | null): void;
  insertOwed(bg: string, company: string, fy: number, role: string, signId: number, userId: number, signedAt: string | null, byId: number, reason: string): void;
  /** _keep_ticks: copy each agree into csf_commit_ticks_cleared with who / why. */
  keepTicks(rows: readonly TickRow[], byId: number, reason: string): void;
  /** the branch's active csf_branch_commits row goes inactive with who / why. */
  clearBranchCommit(bg: string, company: string, fy: number, branch: string, byId: number, reason: string): void;
}

export interface Cleared { role: string; company: string; user_id: number; signed_at: string | null }
export interface ResetTarget { key: string; role: string; company: string; user_id: number; agreed_at: string | null; signed_at: string | null }

const bmSplit = (sc: string): [string, string] => { const i = sc.indexOf(BM_SEP); return i < 0 ? [sc, ""] : [sc.slice(0, i), sc.slice(i + 1)]; };

/** _reason: required, at most REASON_MAX characters, storable. */
export function reasonOf(s: ReopenStore, reason: string | null | undefined, label = "A reason"): string {
  const r = (reason ?? "").trim();
  if (!r) throw new Refuse(`${label} is required.`);
  if ([...r].length > REASON_MAX) throw new Refuse(`${label} is ${[...r].length} characters; the most is ${REASON_MAX}. Shorten it.`);
  if (s.storedTextRefusal(r)) throw new Refuse(`${label} can't be saved as written. Reword it.`);
  return r;
}

/** _chain: the active signature a reopen of (role, company) clears, that one alone. */
export function chainOf(w: SigningWorld, role: string, company: string): SignRow[] {
  if (!(ROLES as readonly string[]).includes(role)) throw new Refuse("Unknown role.");
  const row = activeSign(w, role === "bu" ? company : "", role, { raw: true });
  return row ? [row] : [];
}
const clearedOf = (r: SignRow): Cleared => ({ role: r.role, company: r.company, user_id: r.userId, signed_at: r.signedAt ?? null });

/** reopen_preview: the signature a reopen would clear (every other stands); [] when there is nothing to clear. */
export function reopenPreview(s: ReopenStore, bg: string, company: string, fy: number, role: string): Cleared[] {
  return chainOf(s.read(bg, fy), role, role === "bu" ? company : "").map(clearedOf);
}

/** _unfreeze_blockers: why a frozen plan cannot go back; [] when clean. */
export function unfreezeBlockers(s: ReopenStore, w: SigningWorld, p: PlanRow): string[] {
  const why: string[] = [];
  if (p.rebaselinedAt) why.push("its action plan dates were re-baselined");
  if (w.plans.some((x) => x.company === p.company && x.version > p.version)) why.push("a later version exists");
  const has = s.checkinHas(p.id);
  for (const label of CHECKIN_LABELS) if (has.has(label)) why.push(`it already has ${label}`);
  return why;
}

const frozeAfter = (p: PlanRow, r: SignRow | null): boolean => !!r && p.frozenBy === r.userId && (p.frozenAt ?? "") >= (r.signedAt ?? "");

/** _froze_by_ec: the Approver's signing froze plan `p` (his group signature, or on a group reopen his re-sign for that unit). */
export function frozeByEc(w: SigningWorld, p: PlanRow, ecRow: SignRow, role: string): boolean {
  if (frozeAfter(p, ecRow)) return true;
  if (role !== "bu") return frozeAfter(p, signRow(w, p.company, "ec"));
  return false;
}

/** _retire_copies: a BU CEO's reopen retires the unit's copies and the group pack; the BG CEO's or the Approver's every copy of the year. */
export function retireCopies(s: ReopenStore, bg: string, comp: string, fy: number, role: string): void {
  if (role !== "bu") { s.retireCopies(bg, fy, null); return; }
  const w = s.read(bg, fy);
  const plan = unitPlan(w, comp);
  const cos = new Set<string>([comp, "", ...cosignerMembers(w, comp)]);
  if (plan) for (const [m] of unitBuSigners(s, bg, w, plan)) cos.add(m);
  s.retireCopies(bg, fy, [...cos].sort());
}

/** reopen: SUPER ADMIN ONLY. Clears one signature and what rests on it now; returns the signature cleared. */
export function reopen(s: ReopenStore, me: CsfUserRow | null, bg: string, company: string, fy: number, role: string, reason: string | null | undefined): Cleared[] {
  if (!me || !s.isSuper(me)) throw new Refuse("Only the super admin can reopen a signature.");
  const why = reasonOf(s, reason, "A reason");
  const comp = role === "bu" ? company : "";
  let w = s.read(bg, fy);
  const chain = chainOf(w, role, comp);
  if (chain.length === 0) throw new Refuse("There is no signature to reopen here.");
  const plans = unitsOf(w);
  const pcomp = comp ? (planCompanyOf(w, comp) ?? comp) : "";
  const ecRow = role === "bu" ? activeSign(w, "", "ec", { unit: pcomp }) : activeSign(w, "", "ec", { raw: true });
  let touched = role === "bu" ? plans.filter((p) => p.company === pcomp)
    : role === "gceo" ? plans.filter((p) => p.signedGceoAt != null || p.status !== "frozen") : [...plans];
  const unfreeze: PlanRow[] = [];
  const keep: PlanRow[] = [];
  for (const p of touched) {
    if (p.status !== "frozen") keep.push(p);
    else if (ecRow && frozeByEc(w, p, ecRow, role)) { unfreeze.push(p); keep.push(p); }
  }
  touched = keep;
  const blockers: string[] = [];
  for (const p of unfreeze) { const b = unfreezeBlockers(s, w, p); if (b.length) blockers.push(`${p.company}: ${b.join("; ")}`); }
  if (blockers.length) throw new Refuse(`Cannot reopen: a frozen plan cannot go back (${blockers.join(" | ")}). Nothing was changed.`);
  const lockedBefore = w.budgetDocs.filter((co) => s.budgetAgreed(bg, co, fy));
  const out: Cleared[] = [];
  for (const r of chain) {
    s.clearSign(r.id, me.id, why);
    s.deleteTicks(bg, r.company, fy, r.role);
    out.push(clearedOf(r));
  }
  if (GROUP_ROLES.includes(role)) { s.clearUnitSigns(bg, fy, role, me.id, why); s.deactivateOwed(bg, fy, role); }
  if (activeSign(s.read(bg, fy), "", "gceo", { raw: true }) === null) s.deleteGceoGroupTicksExcept(bg, fy, s.gceoSeated(bg));
  w = s.read(bg, fy);
  const skip = gceoSkipped(s, bg, w);
  const unfrozen = new Set(unfreeze.map((u) => u.id));
  for (const p of touched) {
    s.clearStamp(p.id, role);
    if (unfrozen.has(p.id)) { s.unfreezePlan(p.id); s.audit("csf_plan_status", `plan:${p.company}`, { status: ["frozen", "draft"] }, "un-frozen by the Reopen"); }
    settle(s, bg, fy, p.id, skip, skipBu(s, bg, s.read(bg, fy), p));
  }
  retireCopies(s, bg, pcomp, fy, role);
  s.budgetFiguresClear(bg, lockedBefore.filter((co) => !s.budgetAgreed(bg, co, fy)), fy, me.id, why);
  return out;
}

/** _tick_rows_raw: S has no ORDER BY, so SQLite walks the UNIQUE(business_group, company, fy, doc, role) index: by doc ('budget' before 'csf'). */
const tickRowsRaw = (w: SigningWorld, company: string, role: string): TickRow[] =>
  w.ticks.filter((t) => t.company === company && t.role === role).sort((a, b) => (a.doc < b.doc ? -1 : a.doc > b.doc ? 1 : a.id - b.id));

/** reset_targets: everyone on a unit's document who has agreed or signed it, in the cover's order; `key` is what the Reset form posts. */
export function resetTargets(s: ReopenStore, bg: string, planCompany: string, fy: number): ResetTarget[] {
  const w = s.read(bg, fy);
  const out: ResetTarget[] = [];
  const pc = planCompanyOf(w, planCompany) ?? planCompany;
  for (const co of [pc, ...cosignerMembers(w, pc).filter((m) => m !== pc)]) {
    const sg = activeSign(w, co, "bu");
    const tk = tickRowsRaw(w, co, "bu");
    if (sg !== null || tk.length) {
      const ats = tk.map((t) => t.agreedAt ?? null).filter((x): x is string => x !== null).sort();
      out.push({ key: `bu:${co}`, role: "bu", company: co, user_id: sg !== null ? sg.userId : tk[0].userId, agreed_at: ats[0] ?? null, signed_at: sg !== null ? sg.signedAt ?? null : null });
    }
  }
  const bms = w.branchCommits.filter((r) => r.company === pc && (r.agreedAt !== null || r.signedAt !== null))
    .sort((a, b) => (a.branch < b.branch ? -1 : a.branch > b.branch ? 1 : 0));
  for (const r of bms) out.push({ key: `bm:${r.branch}`, role: BM, company: `${pc}${BM_SEP}${r.branch}`, user_id: r.userId, agreed_at: r.agreedAt, signed_at: r.signedAt });
  for (const role of GROUP_ROLES) {
    const sg = activeSign(w, "", role, { unit: pc });
    if (sg !== null) out.push({ key: role, role, company: "", user_id: sg.userId, agreed_at: null, signed_at: sg.signedAt ?? null });
  }
  return out;
}

/** _unit_unsign: the BG CEO's or the Approver's signature stops counting for THIS unit only; the unit is owed it again. */
export function unitUnsign(s: ReopenStore, me: CsfUserRow, bg: string, pc: string, fy: number, role: string, why: string): void {
  const w = s.read(bg, fy);
  const plan = unitPlan(w, pc);
  const eff = activeSign(w, "", role, { unit: pc });
  if (plan === null || eff === null) throw new Refuse(OUT_OF_DATE);
  if (plan.status === "frozen") {
    if (!frozeAfter(plan, activeSign(w, "", "ec", { unit: pc }))) {
      throw new Refuse("This unit's plan was frozen the earlier way, not by the signing, so its signatures can't be reset here. Nothing was changed.");
    }
    const b = unfreezeBlockers(s, w, plan);
    if (b.length) throw new Refuse(`Cannot reset: a frozen plan cannot go back (${pc}: ${b.join("; ")}). Nothing was changed.`);
    s.unfreezePlan(plan.id);
    s.audit("csf_plan_status", `plan:${plan.company}`, { status: ["frozen", "draft"] }, "un-frozen by the Reset");
  }
  if (eff.company) s.clearSign(eff.id, me.id, why);
  s.insertOwed(bg, pc, fy, role, eff.id, eff.userId, eff.signedAt ?? null, me.id, why);
  s.clearStamp(plan.id, role);
  const w2 = s.read(bg, fy);
  settle(s, bg, fy, plan.id, gceoSkipped(s, bg, w2), skipBu(s, bg, w2, plan));
  retireCopies(s, bg, pc, fy, "bu");
}

/** reset_signing: SUPER ADMIN ONLY. Resets the signing of one unit's document for the people chosen (`keys`, from resetTargets). */
export function resetSigning(s: ReopenStore, me: CsfUserRow | null, bg: string, planCompany: string, fy: number, keys: readonly string[] | null | undefined, reason: string | null | undefined): ResetTarget[] {
  if (!me || !s.isSuper(me)) throw new Refuse("Only the super admin can reset the signing.");
  const why = reasonOf(s, reason, "A reason");
  const w = s.read(bg, fy);
  const pc = planCompanyOf(w, planCompany) ?? planCompany;
  if (unitPlan(w, pc) === null) throw new Refuse(`This unit has no CSF plan for FY${fy}.`);
  const allt = new Map(resetTargets(s, bg, pc, fy).map((t) => [t.key, t] as const));
  if (allt.size === 0) throw new Refuse("Nobody has agreed or signed this document yet: there is nothing to reset.");
  const ks = [...new Set(keys ?? [])];
  if (ks.length === 0) throw new Refuse("Choose who signs again.");
  if (ks.some((k) => !allt.has(k))) throw new Refuse(OUT_OF_DATE);
  const chosen = ks.map((k) => allt.get(k) as ResetTarget);
  const lockedBefore = w.budgetDocs.filter((co) => s.budgetAgreed(bg, co, fy));
  const done: ResetTarget[] = [];
  for (const t of chosen) {
    if (t.role === BM) s.clearBranchCommit(bg, pc, fy, bmSplit(t.company)[1], me.id, why);
    else if (GROUP_ROLES.includes(t.role)) unitUnsign(s, me, bg, pc, fy, t.role, why);
    else {
      s.keepTicks(tickRowsRaw(s.read(bg, fy), t.company, t.role), me.id, why);
      if (t.signed_at) reopen(s, me, bg, t.company, fy, t.role, why);
      s.deleteTicks(bg, t.company, fy, t.role);
    }
    done.push(t);
  }
  if (chosen.some((t) => t.role === BM) && unitPlan(s.read(bg, fy), pc)?.status === "frozen") throw new Refuse(BM_FROZEN);
  s.budgetFiguresClear(bg, lockedBefore.filter((co) => !s.budgetAgreed(bg, co, fy)), fy, me.id, why);
  return done;
}
