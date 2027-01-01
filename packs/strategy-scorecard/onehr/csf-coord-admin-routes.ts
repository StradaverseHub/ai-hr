// OneHR CSF port, C4c piece 10j-2: the admin's coordinator routes of `register(app, app_module)` in source_module_coord, as framework-free handlers (same shape as csf-coord-routes.ts, 10j-1).
// Source: OneHR @ rev-a, source_module_coord 3589-3751: the list panel `_list_coord_units` and the routes admin_csf_coordinators (GET), admin_csf_coordinator_add / _remove,
// admin_csf_copy_add / _remove, admin_csf_link_add / _remove.
//
// THE SHAPE: (ctx, me, req) => AdminOutcome. ctx = { tx, platform, deps }; deps.writers are the ported csf-coord-admin.ts functions bound to the store (`bindAdminWriters`), deps.readers the
// page's reads. The GET's template context is returned as DATA ({kind: "page", data}): the template itself is not ported.
// Access: `access` and `csf: true` on every `ADMIN_ROUTES` spec are applied by the adapter before the handler (pinned in the fixture, and against CSF_ADMIN_ACCESS_MAP in csf-permissions.ts by the
// test); a handler checks only what is left to it.
// NOT here: the demo reset, the HTML templates, and the HTTP parse (`req.form` = the FIRST value of each field; `req.formLists.pid` = every ticked
// unit on add-coordinator, see RouteRequest in csf-coord-routes.ts; `req.args` the query). `_has_csf_door` is not ported (csf-coord-routes.ts).
// Rules kept from S: a refusal rolls back, flashes its words and returns to the page's anchor; every audit line is written with commit=false and committed with the write.
// The stores behind `bindAdminWriters` / `bindAdminReaders` and `ctx.tx` must be one connection / transaction (the route commits what the writer began).
// Adding coordinators is all or nothing: a refusal rolls back every one written so far.
// The readers `peopleByIds` / `userFullName` are plain reads
// the production store adds (CoordStore has no read of the users table by id).
import { Refuse } from "./csf-checkin-pure";
import type { Row } from "./csf-checkin-view";
import type { User } from "./csf-checkin-work";
import type { CsfAdminItem } from "./csf-permissions";
import { COPY_LABELS, type CoordPlatform, type LinkOption, adminAddCoordinators, adminRemoveCoordinator, addCopy, addUnitLink, removeCopy, removeUnitLink } from "./csf-coord-admin";
import type { CoordStore, CoordDeps } from "./csf-coord-admin";
import { adminUnitRows, copyRows, linkUnitOptions, unitLinkRows } from "./csf-coord-admin";
import type { Flash, RoutePlatform, RouteRequest, RouteTx } from "./csf-coord-routes";
import { type Dict, PyDate, truthy, pyStr } from "./csf-py";
import { asciiDigits, pyHead, pyStrip } from "./csf-pytext";
import { unitName } from "./csf-review-notify";

export type AdminOutcome =
  | { kind: "abort"; status: 403 | 404 }
  | { kind: "redirect"; location: string; flashes: Flash[] }
  | { kind: "page"; template: string; data: Dict };

export interface AdminWriters {
  adminAddCoordinators(me: Row, form: Dict): [Row, Row[]];
  adminRemoveCoordinator(me: Row, form: Dict): [Row, Row, number];
  addCopy(meId: unknown, form: Dict): [Row, string | null];
  removeCopy(meId: unknown, form: Dict): Row;
  addUnitLink(me: Row, form: Dict): [Row, string];
  removeUnitLink(me: Row, form: Dict): [Row, string];
}
export interface AdminReaders {
  /** admin_unit_rows(db, iso, me) */
  adminUnitRows(iso: string, me: Row): Row[];
  copyRows(): Row[];
  unitLinkRows(me: Row): Row[];
  linkUnitOptions(me: Row): LinkOption[];
  /** SELECT id, full_name, employee_id, job_title, job_grade, email FROM users WHERE id IN (...): the people behind a search (not in CoordStore). The route never calls it with no ids (a naive
   * Postgres `IN ()` is a syntax error, where SQLite accepts it): keep that guard, and an implementation must not query for an empty list either (review: EQUIVALENT-mutant note). */
  peopleByIds(ids: readonly number[]): Row[];
  /** SELECT full_name FROM users WHERE id=? : the users row's full_name, or null when there is no such user (a row with a null name is still a row: S prints "None"). */
  userFullName(uid: number): { full_name: string | null } | null;
}
export interface AdminRouteDeps {
  writers: AdminWriters;
  readers: AdminReaders;
  /** A.admin_can_item(me, item) */
  adminCan(me: User, item: string): boolean;
  isSuper(me: User): boolean;
  todayMyt(): PyDate;
  /** C.csf_on() */
  csfOn(): boolean;
  /** A.people_search_args(): [q, qin, menu] */
  peopleSearchArgs(args: Dict): [string, string, unknown];
  /** A.people_search_match(qin, q, u) */
  peopleSearchMatch(qin: string, q: string, u: Row): boolean;
}
export interface AdminRouteCtx { tx: RouteTx; platform: RoutePlatform; deps: AdminRouteDeps }

export function bindAdminWriters(store: CoordStore, platform: CoordPlatform): AdminWriters {
  return {
    adminAddCoordinators: (me, form) => adminAddCoordinators(store, platform, me, form),
    adminRemoveCoordinator: (me, form) => adminRemoveCoordinator(store, platform, me, form),
    addCopy: (meId, form) => addCopy(store, meId, form),
    removeCopy: (meId, form) => removeCopy(store, meId, form),
    addUnitLink: (me, form) => addUnitLink(store, platform, me, form),
    removeUnitLink: (me, form) => removeUnitLink(store, platform, me, form),
  };
}
export function bindAdminReaders(store: CoordStore, platform: CoordPlatform, deps: CoordDeps, extra: Pick<AdminReaders, "peopleByIds" | "userFullName">): AdminReaders {
  return {
    adminUnitRows: (iso, me) => adminUnitRows(store, platform, deps, iso, me),
    copyRows: () => copyRows(store, platform),
    unitLinkRows: (me) => unitLinkRows(store, platform, me),
    linkUnitOptions: (me) => linkUnitOptions(store, platform, me),
    ...extra,
  };
}

const PAGE = "admin_csf_coordinators";
const abort = (status: 403 | 404): AdminOutcome => ({ kind: "abort", status });
const to = (ctx: AdminRouteCtx, anchor = "", flashes: Flash[] = []): AdminOutcome => ({ kind: "redirect", location: ctx.platform.urlFor(PAGE, {}) + anchor, flashes });
const cp = (a: unknown, b: unknown): number => {
  const x = Array.from(pyStr(a)), y = Array.from(pyStr(b));
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
};
const head900 = (s: string): string => pyHead(s, 900);

/** The list panel's registration, A.admin_list("csf-coord-units", "csf") with the defaults all_admins=False, item=None (source_module_coord 3310): the super admin's alone (the platform admin_list_view
 * 403s anyone else) and it lists who coordinates which units. Pinned against what S's register() recorded (the j2 fixture `lists`). The adapter serves `listCoordUnits` at the list-view route. */
export const ADMIN_LISTS: ReadonlyArray<{ key: string; module: string; allAdmins: boolean; item: string | null; handler: string }> = [
  { key: "csf-coord-units", module: "csf", allAdmins: false, item: null, handler: "listCoordUnits" },
];

/** _list_coord_units: the "N units" chip on Coordinators: the units one coordinator covers, inside the viewer's scope, and since when. A read. CSF off: a 404. */
export function listCoordUnits(ctx: AdminRouteCtx, me: User, args: Dict): AdminOutcome {
  const { deps } = ctx;
  if (!deps.csfOn()) return abort(404);
  const raw = pyStrip(truthy(args.uid) ? String(args.uid) : "");
  const uid = /^\p{Nd}+$/u.test(raw) ? Number(asciiDigits(raw)) : 0;
  const who = deps.readers.userFullName(uid);
  const rows: Dict[] = [];
  for (const r of deps.readers.adminUnitRows(deps.todayMyt().isoformat(), me as unknown as Row)) {
    for (const c of r.coords as Dict[]) {
      if (c.uid === uid) rows.push({ name: r.unit, eid: `FY${pyStr(r.fy)}`, eid_only: true, dept: "", jg: "", bu: r.bg, cells: [[truthy(c.since) ? c.since : "-", ""]] });
    }
  }
  rows.sort((x, y) => cp(x.bu, y.bu) || cp(x.name, y.name));
  return {
    kind: "page", template: "list", data: {
      kicker: "CSF coordinators", title: `${who !== null ? pyStr(who.full_name) : "Coordinator"} · ${rows.length} unit${rows.length === 1 ? "" : "s"}`,
      sub: "The units this person is a CSF coordinator for, and since when.", full: ctx.platform.urlFor(PAGE, {}), head: ["Unit", "Group"], cols: ["Since"], no_open: true, rows,
      empty: "Not a CSF coordinator for any unit you look after.",
    },
  };
}

/** admin_csf_coordinators: GET: the units inside the admin's CSF scope, each with its coordinators, the copy list and the unit links. Writes nothing. */
export function adminCoordinatorsPage(ctx: AdminRouteCtx, me: User, req: RouteRequest): AdminOutcome {
  const { deps } = ctx;
  const m = me as unknown as Row;
  const iso = deps.todayMyt().isoformat();
  const rows = deps.readers.adminUnitRows(iso, m);
  // S's people_search_args() reads request.values (args plus form); for this GET that is the query alone (L-5), which is what `req.args` is.
  const [q, qin, menu] = deps.peopleSearchArgs(req.args);
  let shown = rows;
  if (truthy(q)) {
    const ids = [...new Set(rows.flatMap((r) => (r.coords as Dict[]).map((c) => c.uid as number)))].sort((a, b) => a - b);
    const hit = new Set<number>();
    if (ids.length > 0) for (const u of deps.readers.peopleByIds(ids)) if (deps.peopleSearchMatch(qin, q, u)) hit.add(u.id as number);
    const ql = q.toLowerCase();
    shown = rows.filter((r) => (truthy(r.unit) ? String(r.unit) : "").toLowerCase().includes(ql) || (r.coords as Dict[]).some((c) => hit.has(c.uid as number)));
  }
  const byRaw = new Map<unknown, { bg: unknown; units: Row[] }>();
  for (const r of rows) {
    let g = byRaw.get(r.bg_raw);
    if (g === undefined) byRaw.set(r.bg_raw, (g = { bg: r.bg, units: [] }));
    g.units.push(r);
  }
  const groups = [...byRaw.keys()].sort((a, b) => cp(byRaw.get(a)!.bg, byRaw.get(b)!.bg)).map((k) => byRaw.get(k)!);
  for (const g of groups) g.units.sort((x, y) => cp(x.unit, y.unit));
  const rawPick = pyStrip(truthy(req.args.pid) ? String(req.args.pid) : "");
  const pick = /^\p{Nd}+$/u.test(rawPick) ? Number(asciiDigits(rawPick)) : null;
  const covers: Record<number, number> = {};
  for (const r of rows) for (const c of r.coords as Dict[]) covers[c.uid as number] = (covers[c.uid as number] ?? 0) + 1;
  const copies = deps.readers.copyRows();
  const canEdit = deps.adminCan(me, "csf.plan");
  const canList = deps.isSuper(me);
  const links = deps.readers.unitLinkRows(m);
  const linkOptions = deps.readers.linkUnitOptions(m).map((o) => o[0]);
  const canEditLinks = deps.adminCan(me, "csf.unit_links");
  return {
    kind: "page", template: "csf/admin_coordinators.html", data: {
      rows: shown, total: rows.length, groups, pick, covers, copies, copy_labels: COPY_LABELS, named: rows.filter((r) => (r.coords as unknown[]).length > 0).length, can_edit: canEdit,
      can_list: canList, search_in: menu, q, qin, links, link_options: linkOptions, can_edit_links: canEditLinks,
    },
  };
}

/** S hands the writer request.form whole; its `form.getlist("pid")` reads every ticked unit. `form` holds first values, so `pid` is replaced by `formLists.pid` when the adapter posted one. */
const addForm = (req: RouteRequest): Dict => (req.formLists?.pid !== undefined ? { ...req.form, pid: [...req.formLists.pid] } : req.form);

/** admin_csf_coordinator_add: POST. All or nothing: a refusal at any point rolls back every coordinator written so far. */
export function adminCoordinatorAdd(ctx: AdminRouteCtx, me: User, req: RouteRequest): AdminOutcome {
  const { tx, deps } = ctx;
  if (!deps.adminCan(me, "csf.plan")) return abort(403);
  let person: Row, plans: Row[];
  try {
    [person, plans] = deps.writers.adminAddCoordinators(me as unknown as Row, addForm(req));
    tx.commit();
  } catch (e) {
    if (!(e instanceof Refuse)) throw e;
    tx.rollback();
    return to(ctx, "#csf-coord-add", [[e.message, "error"]]);
  }
  const n = plans.length;
  return to(ctx, "", [[`${pyStr(person.full_name)} is now a CSF coordinator for ${n === 1 ? unitName(ctx.platform, plans[0] as Row) : `${n} units`}.`, "ok"]]);
}

/** admin_csf_coordinator_remove: POST. */
export function adminCoordinatorRemove(ctx: AdminRouteCtx, me: User, req: RouteRequest): AdminOutcome {
  const { tx, deps } = ctx;
  if (!deps.adminCan(me, "csf.plan")) return abort(403);
  let who: Row, plan: Row, left: number;
  try {
    [who, plan, left] = deps.writers.adminRemoveCoordinator(me as unknown as Row, req.form);
    tx.commit();
  } catch (e) {
    if (!(e instanceof Refuse)) throw e;
    tx.rollback();
    return to(ctx, "", [[e.message, "error"]]);
  }
  return to(ctx, "", [[`${pyStr(who.full_name)} is no longer a CSF coordinator for ${unitName(ctx.platform, plan)}.${left ? "" : " The unit has none now, so its check-in goes back to owner by owner."}`, "ok"]]);
}

/** admin_csf_copy_add: POST. */
export function adminCopyAdd(ctx: AdminRouteCtx, me: User, req: RouteRequest): AdminOutcome {
  const { tx, deps, platform } = ctx;
  let person: Row, label: string | null;
  try {
    [person, label] = deps.writers.addCopy(me.id, req.form);
    platform.logActivity(me.id, "csf_copy_add", head900(`${pyStr(label)} added to the CSF copy list (Employee ID ${pyStr(person.employee_id)})`), person.id, false);
    tx.commit();
  } catch (e) {
    if (!(e instanceof Refuse)) throw e;
    tx.rollback();
    return to(ctx, "#copies", [[e.message, "error"]]);
  }
  return to(ctx, "#copies", [[`${pyStr(person.full_name)} is on the copy list as ${pyStr(label)}.`, "ok"]]);
}

/** admin_csf_copy_remove: POST. */
export function adminCopyRemove(ctx: AdminRouteCtx, me: User, req: RouteRequest): AdminOutcome {
  const { tx, deps, platform } = ctx;
  let r: Row;
  try {
    r = deps.writers.removeCopy(me.id, req.form);
    platform.logActivity(me.id, "csf_copy_remove", head900(`${pyStr(r.label)} taken off the CSF copy list`), r.user_id, false);
    tx.commit();
  } catch (e) {
    if (!(e instanceof Refuse)) throw e;
    tx.rollback();
    return to(ctx, "#copies", [[e.message, "error"]]);
  }
  return to(ctx, "#copies", [[`${pyStr(r.full_name)} is off the copy list. Nothing is deleted.`, "ok"]]);
}

/** admin_csf_link_add: POST. */
export function adminLinkAdd(ctx: AdminRouteCtx, me: User, req: RouteRequest): AdminOutcome {
  const { tx, deps, platform } = ctx;
  let row: Row, label: string;
  try {
    [row, label] = deps.writers.addUnitLink(me as unknown as Row, req.form);
    platform.logActivity(me.id, "csf_unit_link_add", head900(`${pyStr(row.unit)}: owners can now come from ${label}`), null, false);
    tx.commit();
  } catch (e) {
    if (!(e instanceof Refuse)) throw e;
    tx.rollback();
    return to(ctx, "#links", [[e.message, "error"]]);
  }
  return to(ctx, "#links", [[`${pyStr(row.unit)}'s owners can now come from ${label}.`, "ok"]]);
}

/** admin_csf_link_remove: POST. */
export function adminLinkRemove(ctx: AdminRouteCtx, me: User, req: RouteRequest): AdminOutcome {
  const { tx, deps, platform } = ctx;
  let row: Row, label: string;
  try {
    [row, label] = deps.writers.removeUnitLink(me as unknown as Row, req.form);
    platform.logActivity(me.id, "csf_unit_link_remove", head900(`${pyStr(row.unit)}: ${label} no longer linked for owners`), null, false);
    tx.commit();
  } catch (e) {
    if (!(e instanceof Refuse)) throw e;
    tx.rollback();
    return to(ctx, "#links", [[e.message, "error"]]);
  }
  return to(ctx, "#links", [[`${label} is no longer linked to ${pyStr(row.unit)}. People already on a line stay on it.`, "ok"]]);
}

// ---- the route table ----
/** `gate: "admin"` = S's admin_required, which also applies `access`: the ADMIN_ACCESS_MAP item a POST needs (a GET needs the module's read, `csf.read`); `csf: true` = the rule is under CSF_PATHS, so
 * `csfRouteGate` (csf-coord-routes.ts) applies first. An adapter applies both before the handler. Pinned against S's own map and CSF_PATHS in the j2 fixture. */
export interface AdminRouteSpec { name: string; rule: string; methods: readonly ("GET" | "POST")[]; gate: "login" | "admin"; csf: boolean; access: CsfAdminItem | "super" | "always" }
export type AdminHandler = (ctx: AdminRouteCtx, me: User, req: RouteRequest) => AdminOutcome;
export const ADMIN_ROUTES: readonly AdminRouteSpec[] = [
  { name: "admin_csf_coordinators", rule: "/admin/csf/coordinators", methods: ["GET"], gate: "admin", csf: true, access: "csf.read" },
  { name: "admin_csf_coordinator_add", rule: "/admin/csf/coordinators/add", methods: ["POST"], gate: "admin", csf: true, access: "csf.plan" },
  { name: "admin_csf_coordinator_remove", rule: "/admin/csf/coordinators/remove", methods: ["POST"], gate: "admin", csf: true, access: "csf.plan" },
  { name: "admin_csf_copy_add", rule: "/admin/csf/coordinators/copy/add", methods: ["POST"], gate: "admin", csf: true, access: "csf.plan" },
  { name: "admin_csf_copy_remove", rule: "/admin/csf/coordinators/copy/remove", methods: ["POST"], gate: "admin", csf: true, access: "csf.plan" },
  { name: "admin_csf_link_add", rule: "/admin/csf/coordinators/links/add", methods: ["POST"], gate: "admin", csf: true, access: "csf.unit_links" },
  { name: "admin_csf_link_remove", rule: "/admin/csf/coordinators/links/remove", methods: ["POST"], gate: "admin", csf: true, access: "csf.unit_links" },
];
/** Who is asking, for `adminRouteRefused`: the signed-in user's admin facts (`is_admin(u)`, `is_super(u)`) and `admin_items(u)`, the items of their admin ROLE (a super admin holds every item; the adapter reads the role from the store). */
export interface AdminWho { isAdmin: boolean; isSuper: boolean; items: ReadonlySet<string> }
/** The CSF module's read item: what a GET under /admin/csf needs (`_access_page_module` maps the page to "csf", `admin_can(u, "csf", "read")` = ADMIN_READ_ITEM["csf"], the module's first read row). */
export const CSF_READ_ITEM: CsfAdminItem = "csf.read";
/** ACCESS_LABEL["csf"]: the words of the refusal flash. */
export const CSF_ACCESS_LABEL = "CSF Scorecard";

/** S's `admin_required` with `admin_access_refused` (16516), as data (the oracle's `access` case runs S's own functions over every persona x route).
 * `null` = the handler runs; else the outcome the adapter returns instead. Signed out = redirect to login; not an admin = 403; then the item gate, for a non-super admin:
 *  - a GET (the page): needs the module's read item (`csf.read`); refused = a flash "Your admin role doesn't include CSF Scorecard." and a redirect to admin_overview;
 *  - a POST: needs the route's `access` ("always" passes, "super" is refused to every non-super admin, else the one item; S's "lms" kind is not used by a CSF route); refused = 403.
 * The super admin is never refused. `_tk_assign_allows` (a ticket assigned to the admin) is for two ticketing endpoints and never applies to these routes. Applies to `gate: "admin"` specs; a `login` spec returns null.
 * It is the adapter's duty to call it BEFORE the handler, after `csfRouteGate`. */
export function adminRouteRefused(spec: AdminRouteSpec, who: AdminWho | null, urlFor: (endpoint: string, params: Dict) => string): AdminOutcome | null {
  if (spec.gate !== "admin") return null;
  if (who === null) return { kind: "redirect", location: urlFor("login", {}), flashes: [] };
  if (!who.isAdmin) return abort(403);
  if (who.isSuper) return null;
  const isGet = spec.methods.includes("GET");
  let refused: boolean;
  if (isGet) refused = !who.items.has(CSF_READ_ITEM);
  else if (spec.access === "always") refused = false;
  else if (spec.access === "super") refused = true;
  else refused = !who.items.has(spec.access);
  if (!refused) return null;
  if (isGet) return { kind: "redirect", location: urlFor("admin_overview", {}), flashes: [[`Your admin role doesn't include ${CSF_ACCESS_LABEL}.`, "error"]] };
  return abort(403);
}

export const ADMIN_HANDLERS: Readonly<Record<string, AdminHandler>> = {
  admin_csf_coordinators: adminCoordinatorsPage, admin_csf_coordinator_add: adminCoordinatorAdd, admin_csf_coordinator_remove: adminCoordinatorRemove,
  admin_csf_copy_add: adminCopyAdd, admin_csf_copy_remove: adminCopyRemove, admin_csf_link_add: adminLinkAdd, admin_csf_link_remove: adminLinkRemove,
};
