// OneHR CSF port, slice C1b: the access model. Source: OneHR @ rev-a, source_module
// (CSF_ROLE_KEYS 1, csf_seats_on 78, csf_roles_of / _seat_roles_of / csf_given_holders / csf_door / coord_units_of, _exco_reads_board,
// CsfScope, csf_scope, csf_filter_plans / csf_filter_kpis). Seat roles (bu, bg, ec) come from seats; coord and owner are given by hand.
// Every database read goes through CsfAccessStore; a population is ONE batched call (givenHolders).
export const CSF_ROLE_KEYS = ["coord", "owner", "bu", "bg", "ec"] as const;
export type CsfRoleKey = (typeof CSF_ROLE_KEYS)[number];
export const CSF_ROLE_NAMES: Readonly<Record<CsfRoleKey, string>> = { coord: "Coordinator", owner: "Owner", bu: "BU CEO", bg: "BG CEO", ec: "Group approver" };
export const CSF_ROLE_SHORT: Readonly<Record<CsfRoleKey, string>> = { coord: "Coordinator", owner: "Owner", bu: "BU CEO", bg: "BG CEO", ec: "Group approver" };
export const CSF_ROLE_PURPOSE: Readonly<Record<CsfRoleKey, string>> = {
  coord: "Fills and sends their unit's month",
  owner: "Checks in on their own KPIs and action plans; a branch manager signs for their branch",
  bu: "Approves the month, signs the unit's plan",
  bg: "Signs off months, signs the group's plan",
  ec: "Signs the group's plan last",
};
export const CSF_SEAT_ROLES: readonly CsfRoleKey[] = ["bu", "bg", "ec"];
export const CSF_GIVEN_ROLES: readonly CsfRoleKey[] = ["coord", "owner"];
/** A branch manager is the owner role signing for a branch; "bm" is not a role. */
export const CSF_BRANCH_ROLE = "bm";
export const BRANCH_SIGN_ROLE: CsfRoleKey = "owner";

export interface CsfFlags {
  /** SCORECARD_SEATS == "1": leader seats open CSF. Off by default. */
  seatsOn: boolean;
  /** chair_on(): the Group approver view. */
  chairOn: boolean;
  /** csf_on(): the module. */
  csfOn: boolean;
}

export interface CsfUserRow { id: number; role: string; leftAt: string | null; bgceoBg: string | null }
export type Unit = readonly [string, string];
/** The owner's lines (csf_scope's owner block). `coowned` keys are `${line_kind}:${line_id}` (csf_line_coowners on the current frozen plan);
 *  `held` is the ids of the cascade links (csf_cascade, status 'sent') naming them as holder. */
export interface OwnerLines { owned: ReadonlySet<number>; fills: ReadonlySet<number>; actions: ReadonlySet<number>; indicators: ReadonlySet<number>; coowned: ReadonlySet<string>; held: ReadonlySet<number> }
export const coownedKey = (kind: string, id: number): string => `${kind}:${id}`;

export interface CsfAccessStore {
  user(uid: number): CsfUserRow | null;
  /** csf_role_people roles held by a person (any value; csfRolesOf keeps only the given ones). */
  givenRoles(uid: number): readonly string[];
  /** ONE batched query: of these ids, who holds `role`, active, non-admin, not left. */
  givenHolders(role: string, uids: readonly number[]): ReadonlySet<number>;
  buceoSeats(uid: number): readonly Unit[];
  /** A._buceo_col_seat(u): the column-based BU CEO seat. */
  buceoColSeat(uid: number): readonly Unit[];
  isChair(uid: number): boolean;
  coordUnits(uid: number): readonly Unit[];
  /** True when every CSF table is present (csf_tables_present == len(CSF_TABLES)). */
  tablesComplete(): boolean;
  /** An active csf_copy_list row for the person (removed_at IS NULL). */
  copyListActive(uid: number): boolean;
  /** board_bgs: business groups that have a CSF plan. */
  boardBgs(): ReadonlySet<string>;
  ownerLines(uid: number): OwnerLines;
  /** admin_items(u): the admin items ticked for this account. */
  adminItems(uid: number): ReadonlySet<string>;
  /** admin_bg_of(u) (null for a company-wide role), admin_role_of(u).scope_kind (role null = no role row) and admin_companies_of(u). */
  adminSeat(uid: number): { bg: string | null; role: { scopeKind: string | null } | null; companies: readonly string[] };
  /** csf_plan_cosigners rows of one group as [plan_company, member_company]; [] when the table is missing. */
  cosigners(bg: string): ReadonlyArray<readonly [string, string]>;
  isSuper(uid: number): boolean;
}

/** csf_role_keys_shown: "ec" shows only when the Approver view is on. */
export function csfRoleKeysShown(flags: CsfFlags): readonly CsfRoleKey[] {
  return CSF_ROLE_KEYS.filter((k) => k !== "ec" || flags.chairOn);
}

/** _seat_roles_of: bu from a BU CEO seat, bg from a BG CEO seat, ec for the Approver; none for an admin or someone who left, or seats off. */
export function seatRolesOf(s: CsfAccessStore, flags: CsfFlags, uid: number): Set<CsfRoleKey> {
  const got = new Set<CsfRoleKey>();
  if (!flags.seatsOn) return got;
  const u = s.user(uid);
  if (u === null || u.role === "admin" || u.leftAt) return got;
  if (s.buceoSeats(uid).length > 0) got.add("bu");
  if ((u.bgceoBg || "").trim()) got.add("bg");
  if (s.isChair(uid)) got.add("ec");
  return got;
}

/** csf_roles_of: given roles (coord, owner) plus seat roles, kept to the shown ones. */
export function csfRolesOf(s: CsfAccessStore, flags: CsfFlags, uid: number | null | undefined): ReadonlySet<CsfRoleKey> {
  if (!uid) return new Set();
  const got = new Set<CsfRoleKey>();
  for (const r of s.givenRoles(uid)) if ((CSF_GIVEN_ROLES as readonly string[]).includes(r)) got.add(r as CsfRoleKey);
  for (const r of seatRolesOf(s, flags, uid)) got.add(r);
  const shown = new Set(csfRoleKeysShown(flags));
  return new Set([...got].filter((r) => shown.has(r)));
}

export function csfHolds(s: CsfAccessStore, flags: CsfFlags, uid: number | null | undefined, role: CsfRoleKey): boolean {
  return csfRolesOf(s, flags, uid).has(role);
}

/** csf_given_holders: the people of `uids` holding a GIVEN role, in one batched call. */
export function csfGivenHolders(s: CsfAccessStore, flags: CsfFlags, role: string, uids: ReadonlyArray<number | null | undefined>): ReadonlySet<number> {
  const ids = [...new Set(uids.filter((u): u is number => !!u))].sort((a, b) => a - b);
  if (ids.length === 0 || !(CSF_GIVEN_ROLES as readonly string[]).includes(role)) return new Set();
  if (!(csfRoleKeysShown(flags) as readonly string[]).includes(role)) return new Set();
  return s.givenHolders(role, ids);
}

/** csf_door: a signed-in person who has not left and holds any CSF role. */
export function csfDoor(s: CsfAccessStore, flags: CsfFlags, uid: number | null): boolean {
  if (uid === null) return false;
  const u = s.user(uid);
  if (u === null || u.leftAt) return false;
  return csfRolesOf(s, flags, uid).size > 0;
}

/** _exco_reads_board: Group committee reads the whole Board while the module is on and the person is on the copy list. */
export function excoReadsBoard(s: CsfAccessStore, flags: CsfFlags, uid: number | null): boolean {
  if (uid === null || !flags.csfOn || !s.tablesComplete()) return false;
  return s.copyListActive(uid);
}

const key = (u: Unit): string => `${u[0]}\u0000${u[1]}`;

export class CsfScope {
  readonly everything: boolean;
  readonly bgs: ReadonlySet<string>;
  readonly bus: ReadonlySet<string>;
  readonly owned: ReadonlySet<number>;
  readonly fills: ReadonlySet<number>;
  readonly actionIds: ReadonlySet<number>;
  readonly indicatorIds: ReadonlySet<number>;
  readonly roles: readonly string[];
  readonly board: boolean;
  /** Ids of the cascade links they hold (csf_cascade): not check-in work, so not part of `empty`. */
  readonly held: ReadonlySet<number>;
  readonly coord: ReadonlySet<string>;
  readonly readBgs: ReadonlySet<string>;
  readonly chairRead: boolean;
  readonly coowned: ReadonlySet<string>;
  /** A BG or BU admin's own group or units (view only): deliberately not `bgs` / `bus`, so no signer or owner rule takes them for a seat. */
  readonly adminBgs: ReadonlySet<string>;
  readonly adminBus: ReadonlySet<string>;
  constructor(p: Partial<{ everything: boolean; bgs: Iterable<string>; bus: Iterable<Unit>; owned: Iterable<number>; fills: Iterable<number>; actionIds: Iterable<number>; indicatorIds: Iterable<number>; roles: Iterable<string>; board: boolean; held: Iterable<number>; coord: Iterable<Unit>; readBgs: Iterable<string>; chairRead: boolean; coowned: Iterable<string>; adminBgs: Iterable<string>; adminBus: Iterable<Unit> }> = {}) {
    this.everything = !!p.everything;
    this.bgs = new Set(p.bgs ?? []);
    this.bus = new Set([...(p.bus ?? [])].map(key));
    this.owned = new Set(p.owned ?? []);
    this.fills = new Set(p.fills ?? []);
    this.actionIds = new Set(p.actionIds ?? []);
    this.indicatorIds = new Set(p.indicatorIds ?? []);
    this.roles = [...(p.roles ?? [])];
    this.board = !!p.board;
    this.held = new Set(p.held ?? []);
    this.coord = new Set([...(p.coord ?? [])].map(key));
    this.readBgs = new Set(p.readBgs ?? []);
    this.chairRead = !!p.chairRead;
    this.coowned = new Set(p.coowned ?? []);
    this.adminBgs = new Set(p.adminBgs ?? []);
    this.adminBus = new Set([...(p.adminBus ?? [])].map(key));
  }
  get kpiIds(): ReadonlySet<number> { return new Set([...this.owned, ...this.fills]); }
  get seesUnits(): boolean { return this.everything || this.bgs.size > 0 || this.bus.size > 0 || this.adminBgs.size > 0 || this.adminBus.size > 0; }
  get empty(): boolean {
    return !(this.everything || this.bgs.size || this.bus.size || this.adminBgs.size || this.adminBus.size || this.owned.size || this.fills.size || this.actionIds.size || this.indicatorIds.size || this.coord.size || this.coowned.size);
  }
  /** `(business_group, company) in scope.bus`: whether they hold this unit's BU CEO seat. */
  holdsSeat(bg: string, co: string): boolean { return this.bus.has(key([bg, co])); }
  coordinates(bg: string, co: string): boolean { return this.coord.has(key([bg, co])); }
  readsAsExco(bg: string, co: string): boolean { return !this.everything && this.readBgs.has(bg) && !this.bus.has(key([bg, co])); }
  adminSees(bg: string, co: string): boolean { return this.adminBgs.has(bg) || this.adminBus.has(key([bg, co])); }
  /** The whole group is theirs to read (a unit admin's is not). */
  seesBg(bg: string): boolean { return this.everything || this.bgs.has(bg) || this.adminBgs.has(bg); }
  seesUnit(bg: string, co: string): boolean { return this.everything || this.bgs.has(bg) || this.bus.has(key([bg, co])) || this.adminSees(bg, co); }
  readsHealth(bg: string, co: string): boolean { return this.chairRead || this.seesUnit(bg, co); }
  releasedOnly(bg: string, co: string): boolean { return this.readsAsExco(bg, co) || (this.chairRead && !this.seesUnit(bg, co)); }
  worksUnit(bg: string, co: string): boolean { return this.everything || (this.bgs.has(bg) && !this.readBgs.has(bg)) || this.bus.has(key([bg, co])) || this.adminSees(bg, co); }
}

/** _admin_scope: what an admin holding csf.read reads. A company-wide role reads everything; a BG or BU admin their own group or units. Anything unclear reads nothing. */
function adminScope(s: CsfAccessStore, uid: number): CsfScope {
  const { bg, role, companies } = s.adminSeat(uid);
  if (role === null) return new CsfScope();
  if (bg === null) return new CsfScope({ everything: true, roles: ["csf_admin"] });
  if (bg.startsWith("@")) return new CsfScope();
  if (companies.length === 0) {
    if (role.scopeKind === "units" || role.scopeKind === "learning") return new CsfScope();
    return new CsfScope({ adminBgs: [bg], roles: ["scoped_admin"] });
  }
  const seen: Unit[] = companies.map((c): Unit => [bg, c]);
  for (const [plan, member] of s.cosigners(bg)) if (companies.includes(member)) seen.push([bg, plan]);
  return new CsfScope({ adminBus: seen, roles: ["scoped_admin"] });
}

export const CSF_EDIT_ITEMS: readonly string[] = ["csf.plan", "csf.freeze", "csf.chase", "csf.group", "csf.amend", "csf.plan_kpi", "csf.plan_ap", "csf.unit_links"];
/** view_only_admin: an admin scoped to a business group or units whose role holds no CSF edit item. */
export function viewOnlyAdmin(s: CsfAccessStore, uid: number | null): boolean {
  if (uid === null) return false;
  const u = s.user(uid);
  if (u === null || u.role !== "admin" || s.isSuper(uid) || s.adminSeat(uid).bg === null) return false;
  const items = s.adminItems(uid);
  return !CSF_EDIT_ITEMS.some((i) => items.has(i));
}

/** csf_scope: what a person reads and works in CSF. Order as OneHR: admin, held roles, BU, BG, EXCO board, owner, co-owner, links, coordinator, Approver. */
export function csfScope(s: CsfAccessStore, flags: CsfFlags, uid: number | null): CsfScope {
  if (uid === null) return new CsfScope();
  const u = s.user(uid);
  if (u === null || u.leftAt) return new CsfScope();
  if (u.role === "admin") {
    if (s.isSuper(uid)) return new CsfScope({ everything: true, roles: ["super_admin"] });
    if (s.adminItems(uid).has("csf.read")) return adminScope(s, uid);
    return new CsfScope();
  }
  const held = csfRolesOf(s, flags, uid);
  if (held.size === 0) return new CsfScope();
  const roles: string[] = [];
  const bgs = new Set<string>();
  const bus: Unit[] = [];
  const readBgs = new Set<string>();
  let board = false;
  if (held.has("bu")) {
    const seats = s.buceoSeats(uid).length > 0 ? [...s.buceoSeats(uid)] : [...s.buceoColSeat(uid)]; // A.buceo_seats(...) or A._buceo_col_seat(u)
    if (seats.length > 0) { bus.push(...seats); roles.push("bu_ceo"); }
  }
  const bgc = held.has("bg") ? (u.bgceoBg || "").trim() : "";
  if (bgc) { bgs.add(bgc); roles.push("bg_ceo"); }
  if (excoReadsBoard(s, flags, uid)) {
    const exco = s.boardBgs();
    if (exco.size > 0) {
      for (const b of exco) { bgs.add(b); if (b !== bgc) readBgs.add(b); }
      board = true;
      roles.push("group_exco");
    }
  }
  let owned: ReadonlySet<number> = new Set();
  let fills: ReadonlySet<number> = new Set();
  let acts: ReadonlySet<number> = new Set();
  let inds: ReadonlySet<number> = new Set();
  let coowned: ReadonlySet<string> = new Set();
  let heldLinks: ReadonlySet<number> = new Set();
  if (held.has("owner") && s.tablesComplete()) {
    const o = s.ownerLines(uid);
    owned = o.owned; fills = o.fills; acts = o.actions; inds = o.indicators; coowned = o.coowned; heldLinks = o.held;
    if (owned.size) roles.push("kpi_owner");
    if (fills.size || acts.size || inds.size) roles.push("contributor");
    if (coowned.size) roles.push("co_owner");
    if (heldLinks.size) roles.push("link_holder");
  }
  const coord: Unit[] = held.has("coord") ? [...s.coordUnits(uid)] : [];
  if (coord.length) roles.push("csf_coordinator");
  const chairRead = s.isChair(uid) && held.has("ec");
  if (chairRead) roles.push("chair_read");
  return new CsfScope({ everything: false, bgs, bus, owned, fills: [...fills].filter((f) => !owned.has(f)), actionIds: acts, indicatorIds: inds, roles, board, held: heldLinks, coord, readBgs, chairRead, coowned });
}

/** csf_filter_plans */
export function csfFilterPlans<T extends { business_group: string; company: string }>(scope: CsfScope, rows: readonly T[]): T[] {
  return rows.filter((r) => scope.seesUnit(r.business_group, r.company));
}
/** csf_filter_kpis */
export function csfFilterKpis<T extends { id: number; business_group: string; company: string }>(scope: CsfScope, rows: readonly T[]): T[] {
  return rows.filter((r) => scope.seesUnit(r.business_group, r.company) || scope.kpiIds.has(r.id));
}
