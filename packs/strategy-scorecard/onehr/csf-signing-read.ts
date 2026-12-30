// OneHR CSF port, slice C2a part 2 piece 2: the signing READERS and states (branch-manager aware). Read-only; nothing here writes.
// Source: OneHR @ rev-a, source_module_commit (line numbers below are that file's):
//   bm_sc / bm_split (BM_SEP "|"), role_sc, signer_title, _bm_row 309, _active_sign / _holder_ids 487 / _ticks 495 / marks 514 for BM,
//   _has_budget 536, my_roles 1036, bm_scope_of 1059, _role_of 1078, group_state 1126, bm_rows ~1566, bm_card 1573, _bm_done 1486,
//   _groups_of_signature 1922, may_read_signature 1932, may_read_signed_pack 1956, latest_fy 1978, scope_state 1998, my_scope_states 2047;
//   source_module_print._myt_day 171 (the signed-on day).
// Co-signers are NOT ported: `blocked` and `cosigned` are false, `signer_sign` is activeSign(m, "bu").
// Part 1's myRoles / roleOf / activeSign / holderIds / ticksOf stay as they were (BM unaware); the `*Any` functions here add the branch manager
// and delegate to them for every other role. Every read goes through ReadStore: one batched `read` and one batched `readBm` per group and year.
import { CSF_ROLE_NAMES, type CsfUserRow, type Unit } from "./csf-access";
import { TIER_HELD, tierHold,
  ABILITY, BM, BM_SEP, DOCS, GROUP_ROLES, ROLE_LABEL, ROLES, SIGN_ONLY, UNIT_ROLES, Refuse,
  activeSign, ecTurnOpen, gceoSkipped, holderIds, holdsRole, isBgceoOf, myRoles, noRoleRefusal, planCompanyOf, roleOf,
  ticksOf, unitBuSigners, unitPlan, unitsOf, windowState, cosignerBlocked, cosignerMembers, signerSign,
  type SigningStore, type SigningWorld, type WindowState,
} from "./csf-signing";

/** csf_branch_commits, active rows (the newest per company and branch wins). */
export interface BmRow { id: number; company: string; branch: string; userId: number; agreedAt: string | null; signedAt: string | null; signatureId: number | null }
export interface BranchRef { bg: string; company: string; branch: string }
export interface ReadStore extends SigningStore {
  /** the active branch rows of (bg, fy): ONE read. */
  readBm(bg: string, fy: number): readonly BmRow[];
  /** C.branch_of(uid): the branch the person is the named manager of. */
  branchOf(uid: number): BranchRef | null;
  /** C.branch_signers(bg, company): {branch code: user id}. */
  branchSigners(bg: string, company: string): Readonly<Record<string, number>>;
  /** C.BRANCH_COMPANY and C.BRANCHES ([code, name] in order). */
  branchCompany(): string;
  branches(): ReadonlyArray<readonly [string, string]>;
  /** the companies of (bg, fy) with a csf_budget_docs row: ONE read. */
  budgetCompanies(bg: string, fy: number): ReadonlySet<string>;
  jobTitle(uid: number): string | null;
  isSuper(uid: number): boolean;
  unitName(bg: string, company: string): string;
  groupName(bg: string): string;
  /** the groups a signature signed in (csf_commit_signs, then csf_branch_commits), each once, in that order. */
  groupsOfSignature(signatureId: number): readonly string[];
  /** a csf_plans row exists for (bg, fy). */
  planExists(bg: string, fy: number): boolean;
  /** SELECT MAX(fy) FROM csf_plans. */
  latestFy(): number | null;
  /** C.properName: the display form of a job title. */
  properName(text: string): string;
}
export interface ReadWorld { w: SigningWorld; bw: readonly BmRow[] }
export const readAll = (s: ReadStore, bg: string, fy: number): ReadWorld => ({ w: s.read(bg, fy), bw: s.readBm(bg, fy) });

// ---- the branch scope ----
export const bmSc = (company: string, branch: string): string => company + BM_SEP + branch;
/** bm_split: str.partition("|"): (company, branch); no separator gives (sc, ""). */
export function bmSplit(sc: string | null | undefined): [string, string] {
  const t = sc || "";
  const i = t.indexOf(BM_SEP);
  return i < 0 ? [t, ""] : [t.slice(0, i), t.slice(i + BM_SEP.length)];
}
/** role_sc: the stored scope of `role` for a person acting in `company`. */
export function roleScAny(s: ReadStore, me: CsfUserRow, role: string, company: string): string {
  if (role === "bu") return company;
  if (role === BM) {
    if (company.includes(BM_SEP)) return company;
    const b = s.branchOf(me.id);
    return b !== null && company ? bmSc(company, b.branch) : company;
  }
  return "";
}
/** signer_title: the BU CEO's own job title (proper case), else the role's label. */
export function signerTitle(s: ReadStore, role: string, userId: number | null): string {
  if (role !== "bu" || !userId) return ROLE_LABEL[role];
  const t = (s.jobTitle(userId) ?? "").trim();
  return t ? s.properName(t) : ROLE_LABEL.bu;
}

// ---- BM-aware sign, holders, ticks (the active_sign, _holder_ids, _ticks of S for a branch scope) ----
export interface SignLike { id: number; userId: number; signedAt?: string | null }
const bmRowOf = (bw: readonly BmRow[], sc: string): BmRow | null => {
  const [co, br] = bmSplit(sc);
  return bw.filter((r) => r.company === co && r.branch === br).reduce<BmRow | null>((m, r) => (m === null || r.id > m.id ? r : m), null);
};
export function activeSignAny(rw: ReadWorld, company: string, role: string, opts: { unit?: string | null; raw?: boolean } = {}): SignLike | null {
  if (role === BM) { const r = bmRowOf(rw.bw, company); return r !== null && r.signedAt ? { id: r.id, userId: r.userId, signedAt: r.signedAt } : null; }
  return activeSign(rw.w, company, role, opts);
}
export function holderIdsAny(s: ReadStore, bg: string, company: string, role: string): Set<number> {
  if (role === BM) { const [co, br] = bmSplit(company); const h = s.branchSigners(bg, co)[br]; return h ? new Set([h]) : new Set(); }
  return holderIds(s, bg, company, role);
}
export interface TickLike { userId: number; agreedAt?: string | null }
export function ticksAny(s: ReadStore, bg: string, rw: ReadWorld, company: string, role: string, anyHolder = false): Record<string, TickLike> {
  if (role !== BM) return ticksOf(s, bg, rw.w, company, role, anyHolder);
  const r = bmRowOf(rw.bw, company);
  if (r === null || !r.agreedAt) return {};
  if (!anyHolder && !r.signedAt && !holderIdsAny(s, bg, company, BM).has(r.userId)) return {};
  return { csf: { userId: r.userId, agreedAt: r.agreedAt } };
}
/** marks: who agreed or signed what, for the doc and the PDF. */
export function marks(s: ReadStore, bg: string, rw: ReadWorld, company: string, role: string, anyHolder = false, unit: string | null = null): Record<string, { user_id: number; at: string | null; kind: string }> {
  const tk = ticksAny(s, bg, rw, company, role, anyHolder);
  const out: Record<string, { user_id: number; at: string | null; kind: string }> = {};
  for (const d of Object.keys(tk)) out[d] = { user_id: tk[d].userId, at: tk[d].agreedAt ?? null, kind: "agreed" };
  if (SIGN_ONLY.includes(role)) {
    const sg = activeSignAny(rw, company, role, { unit });
    if (sg === null) return {};
    const o: Record<string, { user_id: number; at: string | null; kind: string }> = {};
    for (const d of DOCS) o[d] = { user_id: sg.userId, at: sg.signedAt ?? null, kind: "signed" };
    return o;
  }
  return out;
}
/** _turn_open: only the Group approver's turn can be shut. */
export const turnOpen = (s: ReadStore, role: string, bg: string, w: SigningWorld): boolean => (role === "ec" ? ecTurnOpen(s, bg, w) : true);

// ---- the branch manager's scope, roles ----
/** bm_scope_of: (bg, company) a branch manager signs for in `fy`; null for everyone else. `can` also asks role AND tick. */
export function bmScopeOf(s: ReadStore, me: CsfUserRow | null, fy: number, can = true): Unit | null {
  if (!me || me.role === "admin") return null;
  if (can && !(holdsRole(s, me, BM) && s.abilityOn(me.id, ABILITY.bm))) return null;
  const b = s.branchOf(me.id);
  if (b === null || b.company !== s.branchCompany()) return null;
  if (s.buceoSeats(me.id).some((x) => x[0] === b.bg && x[1] === b.company)) return null;
  if (unitPlan(s.read(b.bg, fy), b.company) === null) return null;
  return [b.bg, b.company];
}
/** my_roles with the branch manager's unit under `bm`. */
export function myRolesAny(s: ReadStore, me: CsfUserRow | null, fy: number, bgs: { planBgs: readonly string[] }): Record<string, Array<string | Unit>> {
  const out = myRoles(s, me, fy, bgs);
  const b = bmScopeOf(s, me, fy);
  if (b !== null) out[BM] = [b];
  return out;
}
/** _role_of with the branch manager: a person who holds no BU CEO seat of the unit may be its branch manager. */
export function roleOfAny(s: ReadStore, me: CsfUserRow | null, bg: string, company: string, fy: number): string {
  if (!me) throw new Refuse("Sign in first.");
  if (me.leftAt) throw new Refuse("You no longer hold a seat in this chain.");
  if (company && !s.buceoSeats(me.id).some((x) => x[0] === bg && x[1] === company)) {
    const b = bmScopeOf(s, me, fy, false);
    if (b !== null && b[0] === bg && b[1] === company) {
      if (!holdsRole(s, me, BM)) throw new Refuse(noRoleRefusal(BM));
      if (!s.abilityOn(me.id, ABILITY.bm)) throw new Refuse(s.abilityOffMessage(ABILITY.bm));
      return BM;
    }
    throw new Refuse("You do not hold the BU CEO seat of this unit.");
  }
  return roleOf(s, me, bg, company, fy);
}

// ---- the branch card ----
export interface BmCardBranch { code: string; name: string; user_id: number | null; named: boolean; signed: { id: number; user_id: number; signed_at: string } | null; agreed: boolean }
export interface BmCard { branches: BmCardBranch[]; signed: number; total: number; named: number; named_signed: number; company: string }
/** bm_rows: {branch: row} of the active rows (a later row wins). */
export function bmRows(bw: readonly BmRow[], company: string): Record<string, BmRow> {
  const out: Record<string, BmRow> = {};
  for (const r of [...bw].sort((a, b) => a.id - b.id)) if (r.company === company) out[r.branch] = r;
  return out;
}
export function bmCard(s: ReadStore, bg: string, company: string, fy: number, rw?: ReadWorld): BmCard | null {
  const world = rw ?? readAll(s, bg, fy);
  const pc = planCompanyOf(world.w, company) ?? company;
  if (pc !== s.branchCompany()) return null;
  const named = s.branchSigners(bg, pc);
  const rows = bmRows(world.bw, pc);
  if (Object.keys(named).length === 0 && Object.keys(rows).length === 0) return null;
  const branches: BmCardBranch[] = [];
  for (const [code, name] of s.branches()) {
    const r = rows[code];
    const sg = r && r.signedAt ? { id: r.id, user_id: r.userId, signed_at: r.signedAt } : null;
    branches.push({ code, name, user_id: sg ? sg.user_id : named[code] ?? null, named: code in named, signed: sg, agreed: r !== undefined && !!r.agreedAt });
  }
  const namedBranches = branches.filter((b) => b.named);
  return { branches, signed: branches.filter((b) => b.signed !== null).length, total: branches.length, named: namedBranches.length, named_signed: namedBranches.filter((b) => b.signed !== null).length, company: pc };
}
/** _bm_done: every named branch manager has signed (true with no branch card). */
export const bmDone = (card: BmCard | null): boolean => card === null || card.named_signed === card.named;

// ---- group_state ----
export interface SignOut2 { id: number; user_id: number; signed_at: string | null }
const signOut = (r: SignLike | null): SignOut2 | null => (r === null ? null : { id: r.id, user_id: r.userId, signed_at: r.signedAt ?? null });
const docMap = (tk: Record<string, unknown>): Record<string, boolean> => Object.fromEntries(DOCS.map((d) => [d, d in tk]));
export interface SignerState { company: string; holder_id: number | null; signed: boolean; sign: SignOut2 | null; blocked: boolean; ticks: Record<string, boolean> }
export interface UnitState {
  company: string; plan_id: number; plan_status: string; has_plan: boolean; has_budget: boolean; holder_id: number | null; bu_step: boolean; cosigned: boolean;
  signers: SignerState[]; ticks: Record<string, boolean>; signed: boolean; sign: SignOut2 | null;
}
export interface GroupState {
  bg: string; fy: number; window: WindowState; units: UnitState[]; signed: number; total: number; unit_count: number; bu_step: boolean; all_units_signed: boolean;
  group_docs: Record<string, boolean>;
  gceo: { holder_id: number | null; seated: boolean; turn_open: boolean; ticks: Record<string, boolean>; signed: boolean; sign: SignOut2 | null };
  ec: { holder_id: number | null; turn_open: boolean; ticks: Record<string, boolean>; signed: boolean; sign: SignOut2 | null };
  frozen: boolean;
}
/** _gceo_seated: the lowest id of the group's non-left BG CEOs, or null. */
export const gceoSeated = (s: ReadStore, bg: string): number | null => { const ids = s.gceoIds(bg); return ids.length ? Math.min(...ids) : null; };
export function groupState(s: ReadStore, bg: string, fy: number, today: string, rw?: ReadWorld): GroupState {
  const world = rw ?? readAll(s, bg, fy);
  const w = world.w;
  const plans = unitsOf(w);
  const books = s.budgetCompanies(bg, fy);
  const units: UnitState[] = [];
  for (const p of plans) {
    const h = s.holderOf(bg, p.company);
    const signers: SignerState[] = unitBuSigners(s, bg, w, p).map(([m, mh]) => {
      const blocked = cosignerBlocked(w, p, m); // a member with its own plan: its signature and ticks belong to that plan
      const ms = signerSign(w, p, m);
      return { company: m, holder_id: mh ? mh.id : null, signed: ms !== null, sign: signOut(ms), blocked, ticks: docMap(blocked ? {} : ticksOf(s, bg, w, m, "bu")) };
    });
    const members = cosignerMembers(w, p.company);
    const own: Record<string, unknown> = members.length === 0 ? ticksOf(s, bg, w, p.company, "bu") : {};
    if (members.length > 0) for (const d of DOCS) if (signers.length > 0 && signers.every((x) => x.ticks[d])) own[d] = true;
    const done = signers.length > 0 && signers.every((x) => x.signed);
    let sg: SignOut2 | null = null;
    if (done) sg = signers.map((x) => x.sign as SignOut2).reduce((m, r) => ((r.signed_at ?? "") > (m.signed_at ?? "") || ((r.signed_at ?? "") === (m.signed_at ?? "") && r.id > m.id) ? r : m));
    units.push({
      company: p.company, plan_id: p.id, plan_status: p.status, has_plan: true, has_budget: books.has(p.company),
      holder_id: signers.length ? signers[0].holder_id : h ? h.id : null, bu_step: signers.length > 0, cosigned: members.length > 0, signers,
      ticks: docMap(own), signed: done, sign: sg,
    });
  }
  const stepped = units.filter((u) => u.bu_step);
  const signed = stepped.reduce((n, u) => n + u.signers.filter((x) => x.signed).length, 0);
  const total = stepped.reduce((n, u) => n + u.signers.length, 0);
  const gs = activeSign(w, "", "gceo", {});
  const es = activeSign(w, "", "ec", {});
  const bgceo = gceoSeated(s, bg);
  return {
    bg, fy, window: windowState(w, today), units, signed, total, unit_count: units.length, bu_step: stepped.length > 0, all_units_signed: units.length > 0 && signed === total,
    group_docs: { csf: plans.length > 0 },
    gceo: { holder_id: bgceo, seated: bgceo !== null, turn_open: !gceoSkipped(s, bg, w), ticks: docMap(ticksOf(s, bg, w, "", "gceo")), signed: gs !== null, sign: signOut(gs) },
    ec: { holder_id: s.chairId(), turn_open: ecTurnOpen(s, bg, w), ticks: docMap(ticksOf(s, bg, w, "", "ec")), signed: es !== null, sign: signOut(es) },
    frozen: plans.length > 0 && plans.every((p) => p.status === "frozen"),
  };
}

// ---- who may read a signature or a signed pack ----
/** `sig` is a csf_signatures row ({id, userId}) or its id (S 1936-1943: an id is looked up; a missing row reads false). */
export function mayReadSignature(s: ReadStore, me: CsfUserRow | null, sig: number | { id: number; userId: number } | null | undefined): boolean {
  if (!me || sig === null || sig === undefined) return false;
  let row: { id: number; userId: number };
  if (typeof sig === "number") {
    const o = s.signatureOwner(sig);
    if (o === null) return false;
    row = { id: sig, userId: o };
  } else row = sig;
  if (row.userId === me.id || s.isSuper(me.id)) return true;
  const seats = s.buceoSeats(me.id);
  for (const bg of s.groupsOfSignature(row.id)) {
    if (isBgceoOf(me, bg) || s.chairId() === me.id) return true;
    if (seats.some((x) => x[0] === bg)) return true;
  }
  return false;
}
export function mayReadSignedPack(s: ReadStore, me: CsfUserRow | null, bg: string, fy: number, company = ""): boolean {
  if (!me) return false;
  if (s.isSuper(me.id)) return true;
  if (company) {
    const w = s.read(bg, fy);
    for (const [sb, sc] of s.buceoSeats(me.id)) if (sb === bg && (sc === company || planCompanyOf(w, sc) === company)) return true;
    const b = bmScopeOf(s, me, fy, false);
    if (b !== null && b[0] === bg && b[1] === company) return true;
  }
  if (isBgceoOf(me, bg)) return true;
  return s.chairId() === me.id && s.planExists(bg, fy);
}

// ---- scope_state: everything the signing page needs for one scope ----
export interface ScopeState {
  fy: number; role: string; role_label: string; bg: string; company: string; branch: string; branch_code: string; bm_named: number; bm_signed: number;
  unit_name: string; group_name: string; window: WindowState; docs: Record<string, { avail: boolean; agreed: boolean }>; sign_only: boolean;
  todo: string[]; missing: string[]; signed: boolean; signed_on: string; my_turn: boolean; waiting_on: string | null;
  bu_signed: number | null; bu_total: number | null; bu_step: boolean; gceo_seated: boolean; gceo_signed: boolean; ec_signed: boolean; next_after: null; chain_done: boolean; tier_line: string;
}
const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
/** source_module_print._myt_day: a UTC stamp as the Malaysian day ("8 Dec 2026"); "" when it cannot be read. */
export function mytDay(ts: string | null | undefined): string {
  const txt = String(ts ?? "").trim().replace("T", " ");
  let d: Date;
  if (txt.length <= 10) {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(txt);
    if (!m) return "";
    d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return "";
  } else {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2}) (\d{1,2}):(\d{1,2}):(\d{1,2})$/.exec(txt.slice(0, 19));
    if (!m || +m[4] > 23 || +m[5] > 59 || +m[6] > 59) return "";
    d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] + 8, +m[5], +m[6]));
    if (new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCMonth() !== +m[2] - 1) return "";
  }
  return `${d.getUTCDate()} ${MONTH_ABBR[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** scope_state: null when the person has no role in the scope (the refusal is swallowed). */
export function scopeState(s: ReadStore, me: CsfUserRow | null, bg: string, company: string, fy: number, today: string): ScopeState | null {
  let role: string;
  try { role = roleOfAny(s, me, bg, company, fy); } catch (e) { if (e instanceof Refuse) return null; throw e; }
  const user = me as CsfUserRow;
  const rw = readAll(s, bg, fy);
  const gs = groupState(s, bg, fy, today, rw);
  const sc = roleScAny(s, user, role, company);
  const sign = activeSignAny(rw, sc, role);
  const ticks = ticksAny(s, bg, rw, sc, role);
  const isUnit = UNIT_ROLES.includes(role);
  const avail: Record<string, boolean> = isUnit ? { csf: unitPlan(rw.w, planCompanyOf(rw.w, company) ?? company) !== null } : { ...gs.group_docs };
  const only = SIGN_ONLY.includes(role);
  const stamped = only ? marks(s, bg, rw, sc, role) : ticks;
  const docs: Record<string, { avail: boolean; agreed: boolean }> = {};
  for (const d of DOCS) docs[d] = { avail: !!avail[d], agreed: d in stamped };
  let turn = turnOpen(s, role, bg, rw.w);
  if (role === "gceo" && gceoSkipped(s, bg, rw.w)) turn = false;
  let waiting = sign === null && !turn && role === "ec" ? "bu" : null;
  const held = sign === null && tierHold(s, user, role, fy);
  if (held && gs.window.state === "open") { turn = false; waiting = "tier"; }
  const card = isUnit ? bmCard(s, bg, company, fy, rw) : null;
  const uc = isUnit ? company : "";
  const code = role === BM ? bmSplit(sc)[1] : "";
  const brName = s.branches().find((b) => b[0] === code);
  return {
    fy, role, role_label: signerTitle(s, role, user.id), bg, company: uc, branch: brName ? brName[1] : "", branch_code: code,
    bm_named: card ? card.named : 0, bm_signed: card ? card.named_signed : 0, unit_name: uc ? s.unitName(bg, uc) : "", group_name: s.groupName(bg), window: gs.window,
    docs, sign_only: only, todo: only ? [] : DOCS.filter((d) => docs[d].avail && !docs[d].agreed), missing: DOCS.filter((d) => !docs[d].avail && !docs[d].agreed),
    signed: sign !== null, signed_on: sign ? mytDay(sign.signedAt) : "", my_turn: turn && sign === null, waiting_on: waiting,
    bu_signed: role === "bu" ? null : gs.signed, bu_total: role === "bu" ? null : gs.total, bu_step: gs.bu_step,
    gceo_seated: gs.gceo.seated, gceo_signed: gs.gceo.signed, ec_signed: gs.ec.signed, next_after: null, chain_done: gs.ec.signed, tier_line: held ? TIER_HELD : "",
  };
}
/** my_scope_states: one state per scope the person acts in (branch scope first, then unit seats, then groups). */
export function myScopeStates(s: ReadStore, me: CsfUserRow | null, fy: number | null, today: string, bgs: { planBgs: readonly string[] }): ScopeState[] {
  if (!me || s.isSuper(me.id)) return [];
  const year = fy ?? s.latestFy();
  if (year === null || year === 0) return [];
  const roles = myRolesAny(s, me, year, bgs);
  const scopes: Array<[string, string]> = [];
  for (const b of roles[BM]) scopes.push([(b as Unit)[0], (b as Unit)[1]]);
  for (const b of roles.bu) { const u = b as Unit; if (planCompanyOf(s.read(u[0], year), u[1]) !== null) scopes.push([u[0], u[1]]); }
  for (const b of [...(roles.gceo as string[]), ...(roles.ec as string[])]) if (unitsOf(s.read(b, year)).length > 0) scopes.push([b, ""]);
  const seen = new Set<string>();
  const out: ScopeState[] = [];
  for (const [b, c] of scopes) {
    const key = b + "\u0000" + c;
    if (seen.has(key)) continue;
    seen.add(key);
    const st = scopeState(s, me, b, c, year, today);
    if (st !== null) out.push(st);
  }
  return out;
}
export { ROLES, GROUP_ROLES, CSF_ROLE_NAMES };
