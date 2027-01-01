// OneHR CSF port, slice C2a part 2 piece 3: the branch manager's tick and sign (writes), and the role-dispatching wrappers.
// Source: OneHR @ rev-a, source_module_commit:
//   commit_wording 227 (BM: unit = the company part of the scope, branch = C.BRANCH_NAME or the code), sign_wording 241,
//   _check_ready ~1195 (BM aware through _role_of 1078 and role_sc), tick 1329 (the BM dispatch), sign_refusal 1396 (no BM branch of its
//   own: it reads the BM-aware _ticks 495), sign 1412 (sign_refusal first, then the BM dispatch), _bm_tick 1524, _bm_sign 1549.
// Part 1's tick / sign / checkReady stay as they were; tickAny / signAny / checkReadyAny send a branch manager here and every other role to them.
// Every write is a BmStore method, called in S's order; datetime('now') belongs to the store.
import type { CsfUserRow } from "./csf-access";
import { TIER_HELD, tierHold,
  BM, DOCS, DOC_LABEL, ROLE_LABEL, STALE_WORDING, Refuse, Stale,
  agreeWords, docRefusal, gceoSkipped, ecTurnOpen, needOpen, orphanUnits, orphanWords, planCompanyOf, settleFreeze, sign, signLine,
  tick, unitPlan, wordsToken,
  type PlanRow, type SignOut, type Skipped,
} from "./csf-signing";
import {
  activeSignAny, bmSplit, readAll, roleOfAny, roleScAny, ticksAny,
  type ReadStore,
} from "./csf-signing-read";

export interface BmStore extends ReadStore {
  /** UPDATE csf_branch_commits SET active=0, cleared_at=now, clear_reason='A new branch manager' WHERE (bg, company, fy, branch) active, unsigned, user<>uid. */
  clearOtherBmAgrees(bg: string, company: string, fy: number, branch: string, uid: number): void;
  /** INSERT a branch row (agreed now, with the wording); false on S's IntegrityError (one active row per branch). */
  insertBmAgree(bg: string, company: string, fy: number, branch: string, uid: number, wording: string): boolean;
  /** UPDATE ... SET signature_id, signed_at=now, signed_wording WHERE id=? AND active=1 AND signed_at IS NULL; true when one row changed. */
  signBm(rowId: number, signatureId: number, wording: string): boolean;
}
export interface SignOutBm extends SignOut { branch?: string }

/** commit_wording for a branch scope: unit = the company part, branch = the branch's name (the code when unknown). */
export function commitWordingBm(s: ReadStore, bg: string, sc: string, fy: number, doc: string): string {
  const [co, code] = bmSplit(sc);
  const branch = s.branches().find((b) => b[0] === code)?.[1] ?? code;
  return agreeWords(BM, doc, fy, co, bg, branch);
}
/** sign_wording(BM): sign_line(role, fy, group, True). */
export const signWordingBm = (bg: string, fy: number): string => signLine(BM, fy, bg, true);

/** _check_ready with the branch manager in _role_of and role_sc (same refusals, same order). */
export function checkReadyAny(s: ReadStore, me: CsfUserRow | null, bg: string, company: string, fy: number, today: string): { role: string; plan: PlanRow | null } {
  const role = roleOfAny(s, me, bg, company, fy);
  const rw = readAll(s, bg, fy);
  const w = rw.w;
  needOpen(w, today);
  if (tierHold(s, me as CsfUserRow, role, fy)) throw new Refuse(TIER_HELD);
  const pc = company ? planCompanyOf(w, company) : null;
  const plan = pc ? unitPlan(w, pc) : null;
  if (company && plan === null) throw new Refuse(`This unit has no CSF plan for FY${fy}.`);
  if (company && plan !== null && plan.status === "frozen") throw new Refuse("This unit's plan is already frozen (signed off the earlier way); it cannot take a commitment signature.");
  if (activeSignAny(rw, roleScAny(s, me as CsfUserRow, role, company), role) !== null) throw new Stale("A signature is final.");
  if (role === "gceo" && gceoSkipped(s, bg, w)) throw new Stale("Every plan of the group is already final, so there is nothing left to sign.");
  if (role === "ec" && !ecTurnOpen(s, bg, w)) throw new Refuse(orphanWords(orphanUnits(s, bg, w)));
  return { role, plan };
}

/** _bm_tick: one csf_branch_commits row for the branch; FINAL; a former manager's unsigned agree is cleared first. */
export function bmTick(s: BmStore, me: CsfUserRow, bg: string, company: string, fy: number, doc: string, plan: PlanRow | null, wtok?: string | null): { role: string; doc: string } {
  const sc = roleScAny(s, me, BM, company);
  const rw = readAll(s, bg, fy);
  const why = docRefusal(rw.w, company, doc, plan);
  if (why) throw new Refuse(why);
  if (doc in ticksAny(s, bg, rw, sc, BM)) throw new Refuse(`You have already agreed ${DOC_LABEL[doc]}; an agree is final.`);
  const words = commitWordingBm(s, bg, sc, fy, doc);
  if (wtok && wtok !== wordsToken(words)) throw new Stale(STALE_WORDING);
  const [co, branch] = bmSplit(sc);
  s.clearOtherBmAgrees(bg, co, fy, branch, me.id);
  if (!s.insertBmAgree(bg, co, fy, branch, me.id, words)) throw new Refuse(`You have already agreed ${DOC_LABEL[doc]}; an agree is final.`);
  s.audit("csf_commit_tick", `FY${fy} ${bg} / ${co} / ${branch}`, [[ROLE_LABEL[BM], `${DOC_LABEL[doc]} agree`, "not agreed", "agreed"]]);
  return { role: BM, doc };
}

/** _bm_sign: stamps the branch's own row (no plan stamp), then settle_freeze: the last branch signature may be the plan's last. */
export function bmSign(s: BmStore, me: CsfUserRow, bg: string, company: string, fy: number, signatureId: number | null | undefined, wtok?: string | null): SignOutBm {
  const sc = roleScAny(s, me, BM, company);
  const owner = signatureId ? s.signatureOwner(signatureId) : null;
  if (!signatureId || owner === null || owner !== me.id) throw new Refuse("Pick your own saved signature.");
  const line = signWordingBm(bg, fy);
  if (wtok && wtok !== wordsToken(line)) throw new Stale(STALE_WORDING);
  const [co, branch] = bmSplit(sc);
  const r = s.readBm(bg, fy).filter((x) => x.company === co && x.branch === branch).reduce<{ id: number; userId: number } | null>((m, x) => (m === null || x.id > m.id ? x : m), null);
  if (r === null || r.userId !== me.id) throw new Refuse("Agree the document before signing.");
  if (!s.signBm(r.id, signatureId, line)) throw new Stale("A signature is final.");
  s.audit("csf_commit_sign", `FY${fy} ${bg} / ${co} / ${branch}`, [[ROLE_LABEL[BM], "signature", "not signed", "signed"]]);
  const out: SignOutBm = { role: BM, company, branch, late: false, frozen: [], skipped: [] as Skipped[], waiting_on_cosigners: 0 };
  settleFreeze(s, bg, fy, out);
  return out;
}

/** sign_refusal, which has no branch of its own: it reads the BM-aware _ticks, so a branch manager with no agree is told to agree every DOC. */
export function signRefusalAny(s: ReadStore, role: string, bg: string, sc: string, fy: number): void {
  const rw = readAll(s, bg, fy);
  const have = ticksAny(s, bg, rw, sc, role);
  const missing = DOCS.filter((d) => !(d in have));
  if (missing.length > 0) throw new Refuse(`Agree ${missing.map((d) => DOC_LABEL[d]).join(" and ")} before signing.`);
}

/** tick(): the branch manager goes to bmTick; every other role to part 1's tick, unchanged. */
export function tickAny(s: BmStore, me: CsfUserRow | null, bg: string, company: string, fy: number, doc: string, today: string, wtok?: string | null): { role: string; doc: string } {
  if (!(DOCS as readonly string[]).includes(doc)) throw new Refuse("Unknown document.");
  const probe = roleOfAny(s, me, bg, company, fy);
  if (probe !== BM) return tick(s, me, bg, company, fy, doc, today, wtok);
  const { plan } = checkReadyAny(s, me, bg, company, fy, today);
  return bmTick(s, me as CsfUserRow, bg, company, fy, doc, plan, wtok);
}

/** sign(): sign_refusal (BM aware), then the branch manager's own signing; every other role to part 1's sign, unchanged. */
export function signAny(s: BmStore, me: CsfUserRow | null, bg: string, company: string, fy: number, signatureId: number | null | undefined, today: string, wtok?: string | null): SignOutBm {
  const probe = roleOfAny(s, me, bg, company, fy);
  if (probe !== BM) return sign(s, me, bg, company, fy, signatureId, today, wtok);
  const { role } = checkReadyAny(s, me, bg, company, fy, today);
  signRefusalAny(s, role, bg, roleScAny(s, me as CsfUserRow, role, company), fy);
  return bmSign(s, me as CsfUserRow, bg, company, fy, signatureId, wtok);
}
