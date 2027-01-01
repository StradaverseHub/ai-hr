// OneHR CSF port, C4c piece 10i: the admin page's coordinators, the Group committee copy list and the unit links (cluster I of source_module_coord). Source: OneHR @ rev-a,
// source_module_coord 2870-3155 (_frozen_unit_plans, admin_unit_rows, _unit_month_words, copy_rows, coordinator_buceo_refusal, add_coordinator, remove_coordinator, _admin_pick_plans,
// admin_add_coordinators, admin_remove_coordinator, add_copy, remove_copy, _unit_in_scope, link_unit_options, _people_counts, unit_link_rows, _link_plan_unit, add_unit_link, remove_unit_link,
// kpi_due, next_due_month, not_due_words), plus the readers they call that were not ported yet: source_module unit_coordinators / unit_coordinator_entries / csf_group_owner_of, and the platform
// buceo_holders / _admin_list_choice. The demo reset (/csf/demo/reset, the rest of that file's cluster) is NOT ported (open: port or drop).
// Rules kept from S: a unit's coordinators are read in one place (earliest named first); only a unit with a frozen plan (its newest) is on the page, and an admin who is not the super admin sees only
// units inside their CSF scope; adding a coordinator is all or nothing, refuses someone already named and the unit's BU CEO, and writes one audit line a unit (Employee ID, no name, cut at 900);
// taking one off deletes the row (the audit line keeps who); the copy list never hard-deletes (removed_at / removed_by); a unit link is a strict pick, one row a pair, deleted when removed.
// Seams (logged in the oracle): A.is_super, A.display_bg / display_company / proper_name, A._today_myt, A.log_activity (the APP audit, table activity_log: not csf_activity), C.csf_scope,
// RV.month_state, _candidate_months (piece 10f's).
import { adminInt, adminChoice, adminPerson, type ThreadStore } from "./csf-review-thread";
import { dshort, MONTH_NAMES, Refuse } from "./csf-checkin-pure";
import { csfNotDueWords } from "./csf-checkin-view";
import type { Row } from "./csf-checkin-view";
import { unitKey } from "./csf-checkin-work";
import { csfKpiDue, csfNextDueMonth } from "./csf-periods";
import { PyDate, truthy, pyStr } from "./csf-py";
import { pyHead, pyStrip, S } from "./csf-pytext";
import { dayText } from "./csf-review-other";
import { unitName } from "./csf-review-notify";

/** The Group committee copy list's labels (a pick, never typed). */
export const COPY_LABELS: readonly string[] = ["Group approver", "Group officer 2", "Group officer 1"];

/** Thrown by CoordStore.buceoSeatUser when the buceo_seats table is not there (sqlite3.OperationalError in S). */
export class NoSuchTable extends Error {}

/** The statements S runs on its connection. */
export interface CoordStore extends Pick<ThreadStore, "activePerson"> {
  /** SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN (<CSF_TABLES>) >= len(CSF_TABLES): every CSF table is there */
  tablesComplete(): boolean;
  /** SELECT p.* FROM csf_plans p WHERE p.status='frozen' ORDER BY p.fy, p.version */
  frozenPlanRows(): Row[];
  /** SELECT user_id FROM csf_unit_coordinators WHERE business_group=? AND company=? ORDER BY set_at, id: the user ids */
  coordinatorUserIds(bg: unknown, co: unknown): unknown[];
  /** SELECT c.business_group, c.company, c.user_id, c.set_by, c.set_at, u.full_name, u.employee_id, u.job_title, u.left_at FROM csf_unit_coordinators c JOIN users u ON u.id=c.user_id
   *  [WHERE c.business_group=? AND c.company=?] ORDER BY c.set_at, c.id (the WHERE when both are given) */
  coordinatorRows(bg: unknown, co: unknown): Row[];
  /** SELECT business_group, bgceo_bg, full_name, job_title FROM users WHERE COALESCE(bgceo_bg,'')!='' AND left_at IS NULL ORDER BY id */
  bgCeoRows(): Row[];
  /** SELECT s.business_group sbg, s.company sco, u.* FROM buceo_seats s JOIN users u ON u.id=s.user_id [WHERE s.business_group=?] (the WHERE when `bg` is truthy) */
  buceoRows(bg: unknown): Row[];
  /** SELECT user_id FROM buceo_seats WHERE business_group=? AND company=?: the user id or null; throws NoSuchTable when the table is missing */
  buceoSeatUser(bg: unknown, co: unknown): unknown;
  /** SELECT COUNT(*) FROM csf_kpis_live WHERE plan_id=? AND parent_kpi_id IS NULL */
  topKpiCount(planId: unknown): number;
  /** SELECT COUNT(*) FROM csf_report_drafts d JOIN csf_kpis_live k ON k.id=d.item_id WHERE d.plan_id=? AND d.month=? AND d.kind='kpi' AND d.state IN ('confirmed','owner_done') AND k.parent_kpi_id IS NULL */
  confirmedDraftCount(planId: unknown, month: number): number;
  /** SELECT c.*, u.full_name, u.employee_id, u.job_title, u.left_at FROM csf_copy_list c JOIN users u ON u.id=c.user_id ORDER BY (c.removed_at IS NOT NULL), c.added_at, c.id */
  copyListRows(): Row[];
  /** INSERT INTO csf_unit_coordinators(business_group, company, user_id, set_by) VALUES (?,?,?,?) */
  insertCoordinator(bg: unknown, co: unknown, uid: unknown, setBy: unknown): void;
  /** DELETE FROM csf_unit_coordinators WHERE business_group=? AND company=? AND user_id=?: the rows deleted */
  deleteCoordinator(bg: unknown, co: unknown, uid: unknown): number;
  /** SELECT id, full_name, employee_id FROM users WHERE id=? */
  userBrief(uid: unknown): Row | null;
  /** SELECT 1 FROM csf_copy_list WHERE user_id=? AND removed_at IS NULL */
  copyActive(uid: unknown): boolean;
  /** INSERT INTO csf_copy_list(user_id, label, added_by) VALUES (?,?,?) */
  insertCopy(uid: unknown, label: string, by: unknown): void;
  /** SELECT c.*, u.full_name FROM csf_copy_list c JOIN users u ON u.id=c.user_id WHERE c.id=? */
  copyEntry(id: unknown): Row | null;
  /** UPDATE csf_copy_list SET removed_at=datetime('now'), removed_by=? WHERE id=? AND removed_at IS NULL */
  removeCopyEntry(by: unknown, id: unknown): void;
  /** SELECT business_group, company FROM org_units WHERE active=1 AND COALESCE(business_group,'')!='' ORDER BY business_group, company */
  orgUnitRows(): Row[];
  /** SELECT business_group AS bg, company AS co, COUNT(*) AS n FROM users WHERE role!='admin' AND left_at IS NULL GROUP BY business_group, company */
  peopleCountRows(): Row[];
  /** SELECT business_group, company FROM csf_plans */
  planUnitRows(): Row[];
  /** SELECT * FROM csf_unit_links ORDER BY id */
  linkRows(): Row[];
  /** SELECT 1 FROM csf_unit_links WHERE business_group=? AND company=? AND linked_bg=? AND linked_company=? */
  linkExists(bg: unknown, co: unknown, lbg: unknown, lco: unknown): boolean;
  /** INSERT INTO csf_unit_links(business_group, company, linked_bg, linked_company, set_by, set_at) VALUES (?,?,?,?,?,datetime('now')) */
  insertLink(bg: unknown, co: unknown, lbg: unknown, lco: unknown, by: unknown): void;
  /** SELECT * FROM csf_unit_links WHERE id=? */
  linkById(id: unknown): Row | null;
  /** DELETE FROM csf_unit_links WHERE id=? */
  deleteLink(id: unknown): void;
}

export interface CoordPlatform {
  /** A.proper_name */
  properName(s: string): string;
  displayBg(bg: unknown): string | null;
  displayCompany(bg: unknown, company: unknown): string | null;
  /** A.is_super(u) */
  isSuper(user: Row): boolean;
  /** C.csf_scope(u, db): the admin's CSF scope (one read) */
  csfScope(user: Row): { seesUnit(bg: string, co: string): boolean };
  /** A.log_activity(db, uid, action, detail, target_user_id=, commit=): the app's audit line (activity_log) */
  logActivity(uid: unknown, action: string, detail: string, targetUserId: unknown, commit: boolean): void;
  /** A._today_myt() */
  todayMyt(): PyDate;
}

export interface CoordDeps {
  /** _candidate_months(db, plan, iso) (piece 10f): the plan's months a month page may open, newest first */
  candidateMonths(plan: Row, iso: string): Row[];
  /** RV.month_state(db, plan, month, iso): the state word */
  monthState(plan: Row, month: number, iso: string): string;
}

const cpCmp = (a: unknown, b: unknown): number => {
  const x = Array.from(pyStr(a));
  const y = Array.from(pyStr(b));
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
};

// ---- the readers of source_module and the platform ----

/** unit_coordinators: THE reader of a unit's CSF coordinators: [user id], earliest named first. [] when the tables are not all there yet. */
export function unitCoordinators(store: CoordStore, bg: unknown, co: unknown): unknown[] {
  if (!store.tablesComplete()) return [];
  return store.coordinatorUserIds(bg, co);
}

/** unit_coordinator_entries: {(bg, company): [row]} earliest named first; one unit when both are given, else every unit; {} when the tables are not all there yet. */
export function unitCoordinatorEntries(store: CoordStore, bg: unknown = null, co: unknown = null): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  if (!store.tablesComplete()) return out;
  for (const r of store.coordinatorRows(bg, co)) {
    const k = unitKey(r.business_group, r.company);
    const l = out.get(k);
    if (l === undefined) out.set(k, [r]);
    else l.push(r);
  }
  return out;
}

/** csf_group_owner_of: the user id of the unit's BU CEO seat holder, or null when the seat is empty or the table is not there. */
export function csfGroupOwnerOf(store: CoordStore, bg: unknown, co: unknown): unknown {
  try {
    return store.buceoSeatUser(bg, co);
  } catch (e) {
    if (e instanceof NoSuchTable) return null;
    throw e;
  }
}

/** buceo_holders: {(bg, company): users row} of every held BU CEO seat (one group's, with `bg`). */
export function buceoHolders(store: CoordStore, bg: unknown = null): Map<string, Row> {
  const out = new Map<string, Row>();
  for (const r of store.buceoRows(bg)) out.set(unitKey(r.sbg, r.sco), r);
  return out;
}

/** _admin_list_choice: [value, is_new, error] of a choose-or-new field: one of `allowed` (any case gives the list's spelling), a new one ("__new__" + <field>_new), the value already held, or blank. */
export function adminListChoice(form: Row, field: string, allowed: readonly string[], current: unknown = null, what = "department", maxlen = 80): [string | null, boolean, string | null] {
  const get = (k: string): string => pyStrip(truthy(form[k]) ? (form[k] as string) : "");
  const v = get(field);
  if (v === "__new__") {
    const nv = pyHead(get(field + "_new").replace(new RegExp(`${S}+`, "gu"), " "), maxlen);
    if (!nv) return [null, false, `Type the new ${what}, or pick one from the list.`];
    const hit = allowed.find((a) => a.toLowerCase() === nv.toLowerCase());
    return [hit ?? nv, !hit, null];
  }
  if (!v) return [null, false, null];
  const hit = allowed.includes(v) ? v : allowed.find((a) => a.toLowerCase() === v.toLowerCase()); // the exact spelling first: of two that differ only in case, the one posted is meant
  if (hit) return [hit, false, null];
  if (truthy(current) && v.toLowerCase() === pyStr(current).trim().toLowerCase()) return [pyStr(current).trim(), false, null];
  return [null, false, `Pick a ${what} from the list, or choose “A new ${what}…” to add one.`];
}

// ---- the admin page ----

export interface FrozenUnit { key: [unknown, unknown]; plan: Row }

/** _frozen_unit_plans: every unit's newest frozen plan, in the order units first appear; with `me`, only the units inside that admin's CSF scope (the super admin: every unit). One read. */
export function frozenUnitPlans(store: CoordStore, platform: CoordPlatform, me: Row | null = null): FrozenUnit[] {
  const plans = new Map<string, FrozenUnit>();
  if (!store.tablesComplete()) return [];
  for (const p of store.frozenPlanRows()) plans.set(unitKey(p.business_group, p.company), { key: [p.business_group, p.company], plan: p });
  let out = [...plans.values()];
  if (me !== null && !platform.isSuper(me)) {
    const sc = platform.csfScope(me);
    out = out.filter((u) => sc.seesUnit(u.key[0] as string, truthy(u.key[1]) ? (u.key[1] as string) : ""));
  }
  return out;
}

/** _unit_month_words: where the unit's newest opened, unapproved month stands, in words, for the admin table. */
export function unitMonthWords(store: CoordStore, deps: CoordDeps, plan: Row, iso: string, hasCoord: boolean): string {
  const per = deps.candidateMonths(plan, iso)[0] ?? null;
  if (per === null) return "No month open";
  const mname = MONTH_NAMES[(per.month as number) - 1];
  const state = deps.monthState(plan, per.month as number, iso);
  if (state === "in_review") return `${mname} · with the BU CEO`;
  if (!hasCoord) return `${mname} · owners check in one by one`;
  const n = store.topKpiCount(plan.id);
  const c = store.confirmedDraftCount(plan.id, per.month as number);
  return `${mname} · ${c} of ${n} KPIs confirmed, due ${dshort(per.notes_due)}`;
}

/** admin_unit_rows: one row per unit that has a frozen plan, for Coordinators and copies. A GET: it writes nothing. */
export function adminUnitRows(store: CoordStore, platform: CoordPlatform, deps: CoordDeps, iso: string, me: Row | null = null): Row[] {
  const plans = frozenUnitPlans(store, platform, me);
  const coords = unitCoordinatorEntries(store, null, null);
  const bu = buceoHolders(store, null);
  const bgCeo = new Map<unknown, Row>();
  for (const r of store.bgCeoRows()) if (!bgCeo.has(r.bgceo_bg)) bgCeo.set(r.bgceo_bg, r);
  const out: Row[] = [];
  const sorted = [...plans].sort((x, y) => cpCmp(x.key[0], y.key[0]) || cpCmp(x.key[1], y.key[1]));
  for (const { key: [bg, co], plan } of sorted) {
    const mine = coords.get(unitKey(bg, co)) ?? [];
    const cs = mine.map((c) => ({
      uid: c.user_id, name: c.full_name, eid: c.employee_id, title: platform.properName(truthy(c.job_title) ? (c.job_title as string) : ""), left: truthy(c.left_at), since: dayText(c.set_at, platform),
    }));
    const c = cs.length > 0 ? mine[0]! : null;
    const b = bu.get(unitKey(bg, co));
    const g = bgCeo.get(bg);
    const row: Row = {
      pid: plan.id,
      bg: platform.displayBg(bg),
      unit: platform.displayCompany(bg, co) || platform.displayBg(bg),
      fy: plan.fy,
      bg_raw: bg,
      co_raw: truthy(co) ? co : "",
      coords: cs,
      coord: cs.length > 0 ? cs[0] : null,
      since: c !== null ? dayText(c.set_at, platform) : "",
      buceo: b !== undefined ? { name: b.full_name, title: platform.properName(truthy(b.job_title) ? (b.job_title as string) : "") } : null,
      bgceo: g !== undefined ? { name: g.full_name, title: platform.properName(truthy(g.job_title) ? (g.job_title as string) : "") } : null,
    };
    row.month = unitMonthWords(store, deps, plan, iso, c !== null);
    out.push(row);
  }
  return out;
}

/** copy_rows: the Group committee copy list, the active entries first (label order), then the ones taken off. A GET: it writes nothing. */
export function copyRows(store: CoordStore, platform: CoordPlatform): Row[] {
  return store.copyListRows().map((r) => ({
    id: r.id, label: r.label, name: r.full_name, eid: r.employee_id, title: platform.properName(truthy(r.job_title) ? (r.job_title as string) : ""), left: truthy(r.left_at), removed: truthy(r.removed_at),
    since: dayText(r.added_at, platform),
  }));
}

/** coordinator_buceo_refusal: the unit's BU CEO can't also be one of its CSF coordinators. The refusal words naming who and why, or null. */
export function coordinatorBuceoRefusal(store: CoordStore, bg: unknown, company: unknown, person: Row | null, unitNameText: string): string | null {
  if (person !== null && csfGroupOwnerOf(store, bg, company) === person.id) {
    return `${pyStr(person.full_name)} is the BU CEO of ${unitNameText}, so can't also be its CSF coordinator: the BU CEO reviews what the coordinator sends. Pick someone else, or move the BU CEO seat first.`;
  }
  return null;
}

/** add_coordinator: add one CSF coordinator to a unit. Refuses someone already a coordinator of the unit, and the unit's BU CEO. The caller commits and audits. */
export function addCoordinator(store: CoordStore, platform: CoordPlatform, meId: unknown, plan: Row, person: Row): void {
  const bg = plan.business_group;
  const co = plan.company;
  if (unitCoordinators(store, bg, co).includes(person.id)) throw new Refuse(`${pyStr(person.full_name)} is already a CSF coordinator for ${unitName(platform, plan)}.`);
  const why = coordinatorBuceoRefusal(store, bg, co, person, unitName(platform, plan));
  if (why) throw new Refuse(why);
  store.insertCoordinator(bg, co, person.id, meId);
}

/** remove_coordinator: take one CSF coordinator off a unit. Returns whether a row went. The caller commits and audits. */
export function removeCoordinator(store: CoordStore, plan: Row, uid: unknown): boolean {
  return store.deleteCoordinator(plan.business_group, plan.company, uid) > 0;
}

/** _admin_pick_plans: the units ticked on the add form (each a plan id, "pid"), as plans, in the order ticked; anything outside the admin's scope or without a frozen plan refuses the whole add. */
export function adminPickPlans(store: CoordStore, platform: CoordPlatform, me: Row, pids: readonly unknown[]): Row[] {
  const plans = new Map<string, Row>();
  for (const u of frozenUnitPlans(store, platform, me)) plans.set(pyStr(u.plan.id), u.plan);
  const picked: Row[] = [];
  const seen = new Set<string>();
  for (const v of pids) {
    const [val, isNew, err] = adminListChoice({ pid: v }, "pid", [...plans.keys()], null, "unit");
    if (err || isNew || !val) throw new Refuse("Tick units from the list: one you picked isn't a unit with a frozen plan that you look after.");
    if (!seen.has(val)) {
      seen.add(val);
      picked.push(plans.get(val)!);
    }
  }
  if (picked.length === 0) throw new Refuse("Tick at least one unit.");
  return picked;
}

/** The first value of a posted field, or null (S's form.get). */
const first = (form: Record<string, unknown>, k: string): unknown => {
  const v = form[k];
  return Array.isArray(v) ? (v.length > 0 ? v[0] : null) : (v ?? null);
};
const scalar = (form: Record<string, unknown>): Row => Object.fromEntries(Object.keys(form).map((k) => [k, first(form, k)]));

/** admin_add_coordinators: the person picked becomes a CSF coordinator of every unit ticked. All or nothing. One audit line a unit (Employee ID, no name). Returns [person, plans]. The caller commits. */
export function adminAddCoordinators(store: CoordStore, platform: CoordPlatform, me: Row, form: Record<string, unknown>): [Row, Row[]] {
  const p = adminPerson(store, scalar(form), "coordinator", "the CSF coordinator", true)!;
  const raw = form.pid;
  const pids = Array.isArray(raw) ? raw : (raw === undefined ? [] : [raw]);
  const plans = adminPickPlans(store, platform, me, pids);
  for (const plan of plans) {
    addCoordinator(store, platform, me.id, plan, p);
    platform.logActivity(me.id, "csf_coord_add", pyHead(`${unitName(platform, plan)}: added a CSF coordinator (Employee ID ${pyStr(p.employee_id)})`, 900), p.id, false);
  }
  return [p, plans];
}

/** admin_remove_coordinator: take one coordinator off one unit. The unit must be inside the admin's CSF scope and the person one of its coordinators. One audit line. Returns [users row, plan, coordinators left]. */
export function adminRemoveCoordinator(store: CoordStore, platform: CoordPlatform, me: Row, form: Record<string, unknown>): [Row, Row, number] {
  const f = scalar(form);
  const pid = adminInt(f, "pid", "The business unit", true);
  const plan = frozenUnitPlans(store, platform, me).map((u) => u.plan).find((x) => x.id === pid) ?? null;
  if (plan === null) throw new Refuse("Pick a unit with a frozen plan that you look after.");
  const uid = adminInt(f, "uid", "The coordinator", true);
  const who = store.userBrief(uid);
  if (who === null || !removeCoordinator(store, plan, uid)) throw new Refuse(`That person is not a CSF coordinator for ${unitName(platform, plan)}.`);
  platform.logActivity(me.id, "csf_coord_remove", pyHead(`${unitName(platform, plan)}: took off a CSF coordinator (Employee ID ${pyStr(who.employee_id)})`, 900), uid, false);
  return [who, plan, unitCoordinators(store, plan.business_group, plan.company).length];
}

/** add_copy: put a person on the Group committee copy list with a label from COPY_LABELS. One active entry a person. Returns [person, label]. */
export function addCopy(store: CoordStore, meId: unknown, form: Record<string, unknown>): [Row, string | null] {
  const f = scalar(form);
  const p = adminPerson(store, f, "person", "the person", true)!;
  const label = adminChoice(f, "label", "their role", COPY_LABELS);
  if (store.copyActive(p.id)) throw new Refuse("That person is already on the copy list.");
  store.insertCopy(p.id, label as string, meId);
  return [p, label];
}

/** remove_copy: take a person off the copy list: the row stays with removed_at / removed_by. Returns the entry (with the person's full_name). */
export function removeCopy(store: CoordStore, meId: unknown, form: Record<string, unknown>): Row {
  const cid = adminInt(scalar(form), "id", "The copy entry", true);
  const r = store.copyEntry(cid);
  if (r === null || truthy(r.removed_at)) throw new Refuse("That person is not on the copy list.");
  store.removeCopyEntry(meId, cid);
  return r;
}

/** _unit_in_scope: the unit-link writers and the card read a unit only inside the admin's CSF scope (the super admin: everything). One check. */
export function unitInScope(platform: CoordPlatform, me: Row, bg: unknown, co: unknown): boolean {
  return platform.isSuper(me) || platform.csfScope(me).seesUnit(bg as string, truthy(co) ? (co as string) : "");
}

export type LinkOption = [label: string, bg: string, company: string];

/** link_unit_options: the units a plan's owners may be linked from, for the strict pick: 'All <group> units' for each group, then each active unit of org_units. */
export function linkUnitOptions(store: CoordStore, platform: CoordPlatform, me: Row | null = null): LinkOption[] {
  let out: LinkOption[] = [];
  const groups = new Map<string, string[]>();
  for (const r of store.orgUnitRows()) {
    const l = groups.get(r.business_group as string);
    const co = truthy(r.company) ? (r.company as string) : "";
    if (l === undefined) groups.set(r.business_group as string, [co]);
    else l.push(co);
  }
  for (const bg of [...groups.keys()].sort(cpCmp)) {
    out.push([`${platform.displayBg(bg)}: all units`, bg, ""]);
    for (const co of groups.get(bg)!) {
      if (co) out.push([`${platform.displayBg(bg)}: ${platform.displayCompany(bg, co) || co}`, bg, co]);
    }
  }
  if (me !== null) out = out.filter((o) => unitInScope(platform, me, o[1], o[2]));
  return out;
}

/** _people_counts: active non-admin people per (group, unit) and per group. One batched query. */
export function peopleCounts(store: CoordStore): { byUnit: Map<string, number>; byBg: Map<unknown, number> } {
  const byUnit = new Map<string, number>();
  const byBg = new Map<unknown, number>();
  for (const r of store.peopleCountRows()) {
    byUnit.set(unitKey(r.bg, r.co), r.n as number);
    byBg.set(r.bg, (byBg.get(r.bg) ?? 0) + (r.n as number));
  }
  return { byUnit, byBg };
}

/** unit_link_rows: one row per plan unit inside `me`'s CSF scope: its linked units (only those inside the scope too) and how many people its owner picker can reach. A GET. */
export function unitLinkRows(store: CoordStore, platform: CoordPlatform, me: Row): Row[] {
  const { byUnit, byBg } = peopleCounts(store);
  const count = (bg: unknown, co: unknown): number => (truthy(co) ? (byUnit.get(unitKey(bg, co)) ?? 0) : (byBg.get(bg) ?? 0));
  const seen = new Map<string, [unknown, unknown]>();
  for (const r of store.planUnitRows()) seen.set(unitKey(r.business_group, r.company), [r.business_group, r.company]);
  const units = [...seen.values()].sort((x, y) => cpCmp(x[0], y[0]) || cpCmp(x[1], y[1]));
  const links = new Map<string, Row[]>();
  for (const r of store.linkRows()) {
    const k = unitKey(r.business_group, r.company);
    const l = links.get(k);
    if (l === undefined) links.set(k, [r]);
    else l.push(r);
  }
  const out: Row[] = [];
  for (const [bg, co] of units) {
    if (!unitInScope(platform, me, bg, co)) continue;
    const mine = (links.get(unitKey(bg, co)) ?? []).filter((r) => unitInScope(platform, me, r.linked_bg, r.linked_company));
    const lk = mine.map((r) => ({
      id: r.id,
      label: !truthy(r.linked_company) ? `${platform.displayBg(r.linked_bg)}: all units` : `${platform.displayBg(r.linked_bg)}: ${platform.displayCompany(r.linked_bg, r.linked_company) || pyStr(r.linked_company)}`,
    }));
    let people = count(bg, co);
    for (const r of mine) if (r.linked_bg !== bg || r.linked_company !== co) people += count(r.linked_bg, r.linked_company);
    out.push({
      key: `${pyStr(bg)}|${pyStr(co)}`, bg, company: co, bg_name: platform.displayBg(bg), unit: platform.displayCompany(bg, co) || platform.displayBg(bg), links: lk, people,
    });
  }
  return out;
}

/** _link_plan_unit: the unit row of the form's "unit" key, or a refusal. */
export function linkPlanUnit(store: CoordStore, platform: CoordPlatform, me: Row, form: Record<string, unknown>): Row {
  const key = pyStrip(truthy(first(form, "unit")) ? (first(form, "unit") as string) : "");
  for (const r of unitLinkRows(store, platform, me)) if (r.key === key) return r;
  throw new Refuse("Pick a CSF plan from the list.");
}

/** add_unit_link: let a plan unit take owners from one more unit (or a whole business group). One row a pair. Returns [unit row, linked label]. */
export function addUnitLink(store: CoordStore, platform: CoordPlatform, me: Row, form: Record<string, unknown>): [Row, string] {
  const row = linkPlanUnit(store, platform, me, form);
  const opts = linkUnitOptions(store, platform, me);
  const [label, , err] = adminListChoice(scalar(form), "linked", opts.map((o) => o[0]), null, "unit");
  if (err || !label) throw new Refuse(err || "Pick a unit from the list.");
  const [, lbg, lco] = opts.find((o) => o[0] === label)!;
  if (lbg === row.bg && lco === row.company) throw new Refuse("That is the plan's own unit: its people are always included.");
  if (store.linkExists(row.bg, row.company, lbg, lco)) throw new Refuse(`${label} is already linked to ${pyStr(row.unit)}.`);
  store.insertLink(row.bg, row.company, lbg, lco, me.id);
  return [row, label];
}

/** remove_unit_link: take one linked unit off a plan unit. The link row is deleted. Returns [unit row, label]. */
export function removeUnitLink(store: CoordStore, platform: CoordPlatform, me: Row, form: Record<string, unknown>): [Row, string] {
  const lid = adminInt(scalar(form), "id", "The link", true);
  const r = store.linkById(lid);
  if (r === null) throw new Refuse("That link is already gone.");
  if (!(unitInScope(platform, me, r.business_group, r.company) && unitInScope(platform, me, r.linked_bg, r.linked_company))) throw new Refuse("That link is outside the units you work on.");
  const label = !truthy(r.linked_company) ? `${platform.displayBg(r.linked_bg)}: all units` : `${platform.displayBg(r.linked_bg)}: ${platform.displayCompany(r.linked_bg, r.linked_company) || pyStr(r.linked_company)}`;
  const row = { bg: r.business_group, company: r.company, unit: platform.displayCompany(r.business_group, r.company) || platform.displayBg(r.business_group) };
  store.deleteLink(lid);
  return [row, label];
}

// ---- the months a KPI is due in ----

/** kpi_due: whether a KPI of this frequency is reported in this financial-year month. */
export const kpiDue = (freq: unknown, month: number, planNd: unknown = null): boolean => csfKpiDue(freq, month, planNd);
/** next_due_month: the next month after `month` a KPI of this frequency (and plan) is reported in, or null. */
export const nextDueMonth = (freq: unknown, month: number, planNd: unknown = null): number | null => csfNextDueMonth(freq, month, planNd) ?? null;
/** not_due_words: 'Not due in March · quarterly, next in June'. */
export const notDueWords = (freq: unknown, month: number, planNd: unknown = null): string => csfNotDueWords(freq, month, MONTH_NAMES, planNd);
