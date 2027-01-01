// OneHR CSF port, C4c piece 10j-1: the coordinator's routes of `register(app, app_module)` in source_module_coord, as framework-free handlers.
// Source: OneHR @ rev-a, source_module_coord 3285-3558: _me, _args, _plan, _back, _jsonish, _audit, _next_anchor, _do, _kind_id and the routes csf_coord_index,
// csf_coord_save, csf_coord_preview, csf_coord_confirm, csf_coord_confirm_all, csf_coord_reply, csf_coord_send, csf_coord_dates.
//
// THE HANDLER SHAPE (decided here; the repo had no route layer yet: register-all.ts / catalog.ts are left for the merge). A handler is a plain function
//   (ctx: CoordRouteCtx, user: User, p: RouteParams, req: RouteRequest) => Outcome
// that holds only what S's route holds: the gate, ONE call to the shared writer (never reimplemented: `ctx.deps.writers`, bound to the ported csf-coord-*.ts / csf-dates.ts functions by
// `bindCoordWriters`), the audit and flash words, and the transaction discipline (`ctx.tx.commit()` / `.rollback()`). `Outcome` is data: {abort} | {json} | {redirect}, each with the
// flashes S raised, in order; the framework (Next route handler, or whatever the merge picks) turns it into a response. `COORD_ROUTES` is the route table (rule, methods, gate, handler name)
// the fixture pins. NOT here, by design: the sign-in redirect (`@A.login_required` / `@A.admin_required`'s is-admin check are the framework's; `user` is the signed-in user), CSRF, the HTTP parse
// (`req.form` is Flask's request.form with the FIRST value of each field; `req.formLists` carries every value of a field the route reads as a list, today only `pid` on the admin's add-coordinator
// (csf-coord-admin-routes.ts); `req.args` the query, `req.files` the uploads, `req.jsonish` = jsonishOf(headers)), url_for (a platform seam).
// `csfRouteGate` below is the check every scorecard path passes before its handler; every route spec carries `csf: true` so an adapter applies it first. The caller supplies the person's access answers.
// Adapter duties the specs cannot express: `<int:pid>` / `<int:fy>` / `<int:month>` / `<int:iid>` / `<int:kid>` are Werkzeug int converters: digits only, no sign, no ".5"; a path that
// does not convert is the framework's 404 and never reaches `_args`. `req.jsonish` must come from `jsonishOf` over STRING header values (Flask's headers.get gives the first value of a repeated header).
// Not ported: csf_coord_table (the GET page: it assembles a template from source_module_health / source_module_final / head_unit_filter / month_nav, none in TS yet; its 404 gates are the same _me /
// _args / _plan below), the coordinator's own dash_card (the index's `dashCard` is a seam), the demo reset, and the HTML templates.
//
// Rules kept from S: an admin is never a coordinator (404); only a unit the person coordinates, and only its CURRENT plan of the asked year (the same 404 for both); a refusal rolls back and shows its
// words (a JSON {ok, error, gaps, confirm} 400 for the drawer, else a flash and back to the row), a Stale refusal is a 409 {stale, who, role, when}; an evidence file leaves the disk only after the
// commit; the auto draft of a send starts only after the commit and never blocks or fails the send; the preview writes nothing and never commits.
// A refusal rolls the whole route back. The store must serialise writers of one group and month, and hold the lock until the route commits or rolls back.
// `late`: S reads n["late"] from send_items' answer; coordinatorSend and SendDeps.sendItems are typed SendCounts = Pick<Sent, "kpis" | "aps" | "late">, so a binding that drops it fails the type check.
// One connection: `RouteTx` and every store in `WriterSeams` / `DatesCtx` (and the admin file's binders) share one transaction, which the route commits.
import type { CsfScope } from "./csf-access";
import { Confirm, MONTH_NAMES, Refuse } from "./csf-checkin-pure";
import type { FileResult } from "./csf-checkin-save";
import type { Row } from "./csf-checkin-view";
import type { User } from "./csf-checkin-work";
import { type ConfirmDeps, confirmAllFound, confirmAllWords, confirmItem, previewItem } from "./csf-coord-confirm";
import type { CoordPlatform } from "./csf-coord-admin";
import { type CoordLoadStore, type LoadDeps, coordPlan, replyToCeo, tabArg } from "./csf-coord-load";
import { Stale, saveItem } from "./csf-coord-save";
import { type SendCounts, type SendDeps, type SendStore, coordinatorSend } from "./csf-coord-send";
import { CSF_SIDE_PATH, type DatesCtx, type SaveDatesOut, savePlanDates } from "./csf-dates";
import { type GateFlags, csfSigningOnly, signingPathOpen } from "./csf-signing";
import { type Dict, PyDate, truthy } from "./csf-py";
import { pyStrip } from "./csf-pytext";
import { unitName } from "./csf-review-notify";

export const KIND_NOUN: Readonly<Record<string, string>> = { kpi: "KPI", ap: "action plan", ind: "indicator" };
export const KIND_KEY: Readonly<Record<string, string>> = { kpi: "kpis", ap: "aps", ind: "inds" };
const RSQ = "’";   // DT._RSQ
const noun = (kind: string): string => KIND_NOUN[kind] as string;
const plural = (n: number): string => (n === 1 ? "" : "s");

// ---- what a handler is handed and gives back ----
export type Flash = readonly [text: string, level: "ok" | "error" | "info"];
export type Outcome =
  | { kind: "abort"; status: 403 | 404 }
  | { kind: "json"; status: 200 | 400 | 409; body: Dict; flashes: Flash[] }
  | { kind: "redirect"; location: string; flashes: Flash[] };

/** _jsonish: the drawer's fetch (X-Requested-With: XMLHttpRequest) or any caller that accepts JSON gets JSON; header names are case-insensitive, as Flask's. */
export function jsonishOf(headers: Dict): boolean {
  const h = (name: string): unknown => Object.entries(headers).find(([k]) => k.toLowerCase() === name)?.[1];
  const accept = h("accept");
  return h("x-requested-with") === "XMLHttpRequest" || (typeof accept === "string" && accept.includes("application/json"));
}

/** The parsed request. ONE meaning each:
 *  - `form` = Flask's request.form `.get`: the FIRST value of each posted field, a string, never an array. Every route reads `form` this way (`next`, `on`, `person`, `pid` on remove ...).
 *  - `formLists` = Flask's `.getlist` for the fields a route reads as lists: EVERY value in post order. Only `pid` on the admin's add-coordinator uses it; absent = no list posted. A route never
 *    mixes the two for one field. An adapter that fills `formLists` for every field is fine: only `pid` is read.
 *  - `args` = the query (first value), `files` = the uploads, `jsonish` = jsonishOf(headers). */
export interface RouteRequest { form: Dict; formLists?: Readonly<Record<string, readonly string[]>>; args: Dict; files?: Dict | null; jsonish: boolean }
export interface RouteParams { pid: number; fy: number; month: number; kind?: string; iid?: number; kid?: number }

/** The shared writers a coordinator route calls (S's module functions), already bound to the store and the check-in's seams: see `bindCoordWriters`. */
export interface CoordWriters {
  /** coord_plan(db, scope, pid) */
  coordPlan(scope: CsfScope, pid: number): Row | null;
  /** save_item(db, u, plan, month, kind, iid, form, files, iso): the removed evidence files' paths to drop after the commit */
  saveItem(u: User, plan: Row, month: number, kind: string, iid: number, form: Dict, files: Dict | null, iso: string): FileResult | null;
  /** preview_item: what a typed figure would show; writes nothing */
  previewItem(u: User, plan: Row, month: number, kind: string, iid: number, form: Dict, iso: string): Dict;
  confirmItem(u: User, plan: Row, month: number, kind: string, iid: number, on: boolean, iso: string): void;
  confirmAllFound(u: User, plan: Row, month: number, iso: string): { confirmed: string[]; skipped: Array<[string, string]> };
  replyToCeo(u: User, plan: Row, month: number, kid: number, form: Dict, iso: string): void;
  coordinatorSend(u: User, plan: Row, month: number, iso: string): SendCounts;
  /** DT.save_plan_dates(db, u, plan, month, form, iso) */
  savePlanDates(u: User, plan: Row, month: number, form: Dict, iso: string): SaveDatesOut;
}

export interface CoordRouteDeps {
  writers: CoordWriters;
  /** A.is_admin(u) */
  isAdmin(u: User): boolean;
  /** A._today_myt() */
  todayMyt(): PyDate;
  /** C.csf_scope(u, db) */
  csfScope(u: User): CsfScope;
  /** the coordinator's dash_card(db, u) (source_module_coord 2716, not ported yet): its `url`, or null for a person with nothing to send */
  dashCard(u: User): { url: string } | null;
  /** line_stamp(db): the time a line was opened (UTC 'YYYY-MM-DD HH:MM:SS') */
  lineStamp(): string;
  /** CK._drop_evidence(rel): take a removed evidence file off the disk (after the commit) */
  dropEvidence(rel: string): void;
  /** RV.start_auto_draft(db, plan, month, iso). S passes A.get_db(): the REQUEST'S OWN connection, already committed; a failure path rolls back `ctx.tx`, which is that same connection. If a store
   * gives the draft a connection of its own, startAutoDraft must roll that one back itself, or the route's rollback lands on the wrong connection. */
  startAutoDraft(plan: Row, month: number, iso: string): void;
  /** A.app.logger.exception(what) */
  logException(what: string): void;
}

/** The database connection's end of a transaction. */
export interface RouteTx { commit(): void; rollback(): void }
export interface RoutePlatform extends Pick<CoordPlatform, "displayBg" | "displayCompany" | "logActivity"> {
  /** url_for(endpoint, **params): the path, with the query the framework builds */
  urlFor(endpoint: string, params: Dict): string;
}
export interface CoordRouteCtx { tx: RouteTx; platform: RoutePlatform; deps: CoordRouteDeps }

// ---- the production binding of the writers (the ported functions, never reimplemented) ----
export interface WriterSeams { store: SendStore & CoordLoadStore; send: SendDeps & ConfirmDeps; load: LoadDeps; dates: DatesCtx }
export function bindCoordWriters(s: WriterSeams): CoordWriters {
  return {
    coordPlan: (scope, pid) => coordPlan(s.store, scope, pid),
    saveItem: (u, plan, month, kind, iid, form, files, iso) => saveItem(s.store, s.send, u, plan, month, kind, iid, form, files, iso),
    previewItem: (u, plan, month, kind, iid, form, iso) => previewItem(s.store, s.send, u, plan, month, kind, iid, form, iso),
    confirmItem: (u, plan, month, kind, iid, on, iso) => void confirmItem(s.store, s.send, u, plan, month, kind, iid, on, iso),
    confirmAllFound: (u, plan, month, iso) => confirmAllFound(s.store, s.send, u, plan, month, iso),
    replyToCeo: (u, plan, month, kid, form, iso) => void replyToCeo(s.store, s.load, u, plan, month, kid, form, iso),
    coordinatorSend: (u, plan, month, iso) => coordinatorSend(s.store, s.send, u, plan, month, iso),
    savePlanDates: (u, plan, month, form, iso) => savePlanDates(s.dates, u as unknown as Row, plan, month, form, iso),
  };
}

// ---- S's inner helpers ----
const abort = (status: 403 | 404): Outcome => ({ kind: "abort", status });

/** _me: an admin never fills (admins are not employees): a 404. */
function me(ctx: CoordRouteCtx, u: User): Outcome | null {
  return ctx.deps.isAdmin(u) ? abort(404) : null;
}
/** _args: a year or month out of range is a 404. */
function argsOk(fy: number, month: number): boolean {
  return 2020 <= fy && fy <= 2040 && 1 <= month && month <= 12;
}
/** _plan: the current plan of that year in a unit this person coordinates; anything else is the same 404 (nothing leaks). */
function planOf(ctx: CoordRouteCtx, u: User, pid: number, fy: number): Row | null {
  const plan = ctx.deps.writers.coordPlan(ctx.deps.csfScope(u), pid);
  return plan === null || plan.fy !== fy ? null : plan;
}
/** The three gates every coordinator route starts with, in S's order: _me, _args, _plan. */
function gate(ctx: CoordRouteCtx, u: User, p: RouteParams): { plan: Row } | { out: Outcome } {
  const a = me(ctx, u);
  if (a !== null) return { out: a };
  if (!argsOk(p.fy, p.month)) return { out: abort(404) };
  const plan = planOf(ctx, u, p.pid, p.fy);
  return plan === null ? { out: abort(404) } : { plan };
}
const isoOf = (ctx: CoordRouteCtx): string => ctx.deps.todayMyt().isoformat();

/** _back: a Remind from board D (no script) goes back to the dashboard's CSF view; else the table, on the tab the person was on (the form's, then the query's), at the row's anchor. */
function back(ctx: CoordRouteCtx, p: RouteParams, req: RouteRequest, anchor = ""): string {
  if (req.form.next === "dashboard") return "/dashboard?view=csf";
  const url = ctx.platform.urlFor("csf_coord_table", { pid: p.pid, fy: p.fy, month: p.month, view: "month", f: tabArg(req.form, req.args) });
  return url + (anchor ? `#${anchor}` : "");
}
const redirectTo = (location: string, flashes: Flash[] = []): Outcome => ({ kind: "redirect", location, flashes });

/** _audit: one app audit line of a coordinator write, with the unit, the year and the month, cut to 900 code points; never commits. */
function audit(ctx: CoordRouteCtx, u: User, action: string, plan: Row, month: number, detail: string): void {
  const text = `${unitName(ctx.platform, plan)} FY${String(plan.fy)} ${MONTH_NAMES[month - 1]}: ${detail}`;
  ctx.platform.logActivity(u.id, action, Array.from(text).slice(0, 900).join(""), null, false);
}

/** _next_anchor: the row "Confirm and next" opens after a confirm: the form's `next` if it is a row anchor (row-k12, row-a3, row-i7), else `default`. */
export function nextAnchor(form: Dict, dflt: string): string {
  const raw = form.next;
  const n = pyStrip(truthy(raw) ? String(raw) : "");
  return /^row-[kai]\p{Nd}{1,9}$/u.test(n) ? n : dflt;
}

interface Run { detail?: string; cleanup?: readonly string[] | null; after?: () => void; res?: { confirmed: string[]; skipped: Array<[string, string]> } }

/** _do: run one write for the coordinator: validate whole, write, audit, commit; a refusal shows its words and writes nothing (and comes back to the row it was on). */
function doWrite(ctx: CoordRouteCtx, u: User, p: RouteParams, req: RouteRequest, fn: (plan: Row, iso: string) => Run, okFlash: string | ((res: Run) => string) | null, action: string,
  anchor = "", okAnchor: (() => string) | null = null): Outcome {
  const g = gate(ctx, u, p);
  if ("out" in g) return g.out;
  const { plan } = g;
  const { tx, deps } = ctx;
  const iso = isoOf(ctx);
  let res: Run;
  try {
    res = fn(plan, iso);
    audit(ctx, u, `csf_coord_${action}`, plan, p.month, res.detail ?? action);
    tx.commit();
  } catch (e) {
    tx.rollback();
    if (e instanceof Stale) {
      return req.jsonish ? { kind: "json", status: 409, body: { ok: false, stale: true, error: e.message, who: e.who, role: e.role, when: e.when }, flashes: [] }
        : redirectTo(back(ctx, p, req, anchor), [[e.message, "error"]]);
    }
    if (e instanceof Refuse) {
      return req.jsonish ? { kind: "json", status: 400, body: { ok: false, error: e.message, gaps: (e as { gaps?: string[] }).gaps ?? [], confirm: e instanceof Confirm }, flashes: [] }
        : redirectTo(back(ctx, p, req, anchor), [[e.message, "error"]]);
    }
    throw e;
  }
  for (const rel of res.cleanup ?? []) deps.dropEvidence(rel);   // a removed evidence file goes off the disk only after the commit
  if (res.after) res.after();   // something to start now the write is committed (the auto draft of a send)
  if (req.jsonish) {
    const extra: Dict = res.res !== undefined ? { confirmed: res.res.confirmed, skipped: res.res.skipped } : {};
    extra.stamp = deps.lineStamp();   // the drawer's new opened_at: its own saves never warn, and a Save mine is not asked again
    return { kind: "json", status: 200, body: { ok: true, ...extra }, flashes: [] };
  }
  const flashes: Flash[] = okFlash ? [[typeof okFlash === "function" ? okFlash(res) : okFlash, "ok"]] : [];
  return redirectTo(back(ctx, p, req, okAnchor ? okAnchor() : anchor), flashes);
}

/** _kind_id: a kind that is not kpi / ap / ind is a 404, before anything else. */
const kindOk = (kind: string | undefined): boolean => kind !== undefined && Object.hasOwn(KIND_KEY, kind);

// ---- the routes ----
/** csf_coord_index: GET /csf/coordinator: on to the card's month, else back to the dashboard with a note. */
export function csfCoordIndex(ctx: CoordRouteCtx, u: User): Outcome {
  const a = me(ctx, u);
  if (a !== null) return a;
  const card = ctx.deps.dashCard(u);
  if (card !== null && truthy(card)) return redirectTo(card.url);
  return redirectTo(CSF_SIDE_PATH, [["You have nothing to send in the CSF check-in right now.", "info"]]);
}

/** csf_coord_save: POST .../<kind>/<iid>/save */
export function csfCoordSave(ctx: CoordRouteCtx, u: User, p: RouteParams, req: RouteRequest): Outcome {
  if (!kindOk(p.kind)) return abort(404);
  const kind = p.kind as string, iid = p.iid as number;
  return doWrite(ctx, u, p, req, (plan, iso) => {
    const res = ctx.deps.writers.saveItem(u, plan, p.month, kind, iid, req.form, req.files ?? null, iso);
    return { detail: `saved ${noun(kind)} ${iid}`, cleanup: res?.drop };
  }, "Saved.", "save", `row-${kind.charAt(0)}${iid}`);
}

/** csf_coord_preview: POST .../<kind>/<iid>/preview: the colour and achievement a typed figure would show; writes nothing, no audit, no commit. */
export function csfCoordPreview(ctx: CoordRouteCtx, u: User, p: RouteParams, req: RouteRequest): Outcome {
  if (!kindOk(p.kind)) return abort(404);
  const a = me(ctx, u);
  if (a !== null) return a;
  if (!argsOk(p.fy, p.month)) return abort(404);
  const plan = planOf(ctx, u, p.pid, p.fy);
  if (plan === null) return abort(404);
  try {
    return { kind: "json", status: 200, body: ctx.deps.writers.previewItem(u, plan, p.month, p.kind as string, p.iid as number, req.form, isoOf(ctx)), flashes: [] };
  } catch (e) {
    if (e instanceof Refuse) return { kind: "json", status: 400, body: { ok: false, error: e.message }, flashes: [] };
    throw e;
  }
}

/** csf_coord_confirm: POST .../<kind>/<iid>/confirm: tick (on) or untick one found item; a tick lands on the next row. */
export function csfCoordConfirm(ctx: CoordRouteCtx, u: User, p: RouteParams, req: RouteRequest): Outcome {
  if (!kindOk(p.kind)) return abort(404);
  const kind = p.kind as string, iid = p.iid as number;
  const on = typeof req.form.on === "string" && ["1", "on", "true", "yes"].includes(req.form.on);
  const here = `row-${kind.charAt(0)}${iid}`;
  return doWrite(ctx, u, p, req, (plan, iso) => {
    ctx.deps.writers.confirmItem(u, plan, p.month, kind, iid, on, iso);
    return { detail: `${on ? "confirmed" : "unconfirmed"} ${noun(kind)} ${iid}` };
  }, null, "confirm", here, on ? () => nextAnchor(req.form, here) : null);
}

/** csf_coord_confirm_all: POST .../confirm-all */
export function csfCoordConfirmAll(ctx: CoordRouteCtx, u: User, p: RouteParams, req: RouteRequest): Outcome {
  return doWrite(ctx, u, p, req, (plan, iso) => {
    const res = ctx.deps.writers.confirmAllFound(u, plan, p.month, iso);
    return { detail: `confirmed ${res.confirmed.length} found item${plural(res.confirmed.length)}, left ${res.skipped.length} alone`, res };
  }, (run) => confirmAllWords(run.res as NonNullable<Run["res"]>), "confirm_all");
}

/** csf_coord_reply: POST .../kpi/<kid>/reply: the coordinator answers their BU CEO's comment. */
export function csfCoordReply(ctx: CoordRouteCtx, u: User, p: RouteParams, req: RouteRequest): Outcome {
  const kid = p.kid as number;
  return doWrite(ctx, u, p, req, (plan, iso) => {
    ctx.deps.writers.replyToCeo(u, plan, p.month, kid, req.form, iso);
    return { detail: `replied to the BU CEO on KPI ${kid}` };
  }, "Your reply is added. Your BU CEO sees it on the review.", "reply", `row-k${kid}`);
}

/** csf_coord_send: POST .../send: the month to the BU CEO; its auto draft starts only after the commit and never blocks or fails the send. */
export function csfCoordSend(ctx: CoordRouteCtx, u: User, p: RouteParams, req: RouteRequest): Outcome {
  return doWrite(ctx, u, p, req, (plan, iso) => {
    const n = ctx.deps.writers.coordinatorSend(u, plan, p.month, iso);
    const afterSend = (): void => {
      // the send is committed: the month with the BU CEO gets its story and key highlights drafted in the background; the send never waits on the model
      try {
        ctx.deps.startAutoDraft(plan, p.month, iso);
      } catch {
        ctx.tx.rollback();
        try {
          ctx.deps.logException("csf auto draft start");
        } catch { /* a failing logger is no reason to fail a send that is committed */ }
      }
    };
    return { detail: `sent ${n.kpis} KPI${plural(n.kpis)}, ${n.aps} action plan${plural(n.aps)} to the BU CEO${truthy(n.late) ? ", late" : ""}`, after: afterSend };
  }, "Sent to the BU CEO. Thank you.", "send");
}

/** csf_coord_dates: POST .../dates: save the coordinator's plan dates for one unit-month. ONE writer (savePlanDates) checks, writes both tables in one transaction and queues the notices; this
 * route audits and commits, and ROLLS BACK on any refusal or other failure. A refusal shows in the dialog (JSON {ok, error}), or flashes and returns to the CSF side of the dashboard. */
export function csfCoordDates(ctx: CoordRouteCtx, u: User, p: RouteParams, req: RouteRequest): Outcome {
  const g = gate(ctx, u, p);
  if ("out" in g) return g.out;
  const { plan } = g;
  const iso = isoOf(ctx);
  let res: SaveDatesOut;
  try {
    res = ctx.deps.writers.savePlanDates(u, plan, p.month, req.form, iso);
    audit(ctx, u, "csf_coord_dates", plan, p.month, res.detail);
    ctx.tx.commit();
  } catch (e) {
    ctx.tx.rollback();
    if (e instanceof Refuse) {
      return req.jsonish ? { kind: "json", status: 400, body: { ok: false, error: e.message }, flashes: [] } : redirectTo(CSF_SIDE_PATH, [[e.message, "error"]]);
    }
    throw e;
  }
  let words = `${MONTH_NAMES[p.month - 1]}${RSQ}s dates are saved.`;
  if (res.mailed) words += ` The group${RSQ}s other coordinators have been told of the group dates.`;
  const flashes: Flash[] = [[words, "ok"]];
  return req.jsonish ? { kind: "json", status: 200, body: { ok: true }, flashes } : redirectTo(CSF_SIDE_PATH, flashes);
}

// ---- the route table ----
/** source_module CSF_PATHS: S's `_csf_gate` runs on a request whose path is one of these or under one. */
export const CSF_PATHS: readonly string[] = ["/csf", "/admin/csf"];
export const underCsfPaths = (path: string): boolean => CSF_PATHS.some((x) => path === x || path.startsWith(`${x}/`));
const PEOPLE_JSON_RE = /^\/csf\/review\/\d+\/people\.json$/;

/** What the gate needs about the request. `csfDoor` / `hasCsfDoor` / `viewOnlyAdmin` are lazy; the caller supplies the answers. */
export interface CsfGateInput {
  path: string; signedIn: boolean; admin: boolean; flags: GateFlags;
  /** csf_door(u): a signed-in person who has not left and holds any CSF role (csf-access.ts csfDoor) */
  csfDoor(): boolean;
  /** _has_csf_door(u) (source_module 4637) */
  hasCsfDoor(): boolean;
  method: string;
  /** csf-access.ts viewOnlyAdmin(); false when the session's user no longer exists. */
  viewOnlyAdmin(): boolean;
}
const VIEW_ADMIN_RE = /^\/admin\/csf\/(?:commit|docs|docs\/state\.json|docs\/doc\.pdf)$/;
const VIEW_ADMIN_FULL_RE = /^\/admin\/csf(?:|\/month|\/plan\/\d+|\/plan\/\d+\/download\.xlsx)$/;
const VIEW_ADMIN_POST_RE = /^\/csf\/(?:look|health\/ask|final\/\d+\/\d+\/\d+\/ask)$/;
/** view_admin_path_open: the /admin/csf pages a view-only admin reads. */
export const viewAdminPathOpen = (path: string, flags: GateFlags): boolean => VIEW_ADMIN_RE.test(path) || (!csfSigningOnly(flags) && VIEW_ADMIN_FULL_RE.test(path));
/** view_admin_read_shut: the reads a view-only admin does not get. */
export const viewAdminReadShut = (path: string, flags: GateFlags): boolean => path === "/csf/unit-check" || (csfSigningOnly(flags) && path.startsWith("/csf/plan/"));
/** The gate as data: 404 or null (let the route run). A signed-out request goes on to the route's own sign-in redirect. */
export function csfRouteGate(i: CsfGateInput): 404 | null {
  const p = i.path;
  if (!underCsfPaths(p)) return null;
  if (!i.flags.csfOn) return i.signedIn ? 404 : null;
  if (csfSigningOnly(i.flags) && i.signedIn && !signingPathOpen(p, i.admin)) return 404;
  if (i.signedIn && (p.startsWith("/admin/csf") || PEOPLE_JSON_RE.test(p)) && !i.hasCsfDoor()) return 404;
  const reads = i.method === "GET" || i.method === "HEAD";
  if (i.signedIn && p.startsWith("/admin/csf") && i.viewOnlyAdmin() && !(reads && viewAdminPathOpen(p, i.flags))) return 404;
  if (i.signedIn && !p.startsWith("/admin/")) {
    if (!i.admin && !i.csfDoor()) return 404;
    if ((p === "/csf" || p.startsWith("/csf/")) && i.viewOnlyAdmin()) {
      if (reads || i.method === "OPTIONS" ? viewAdminReadShut(p, i.flags) : !VIEW_ADMIN_POST_RE.test(p)) return 404;
    }
  }
  return null;
}

/** `csf`: the rule is under CSF_PATHS, so `csfRouteGate` applies before the handler (pinned in the fixture). */
export interface RouteSpec { name: string; rule: string; methods: readonly ("GET" | "POST")[]; gate: "login" | "admin"; csf: boolean }
export type CoordHandler = (ctx: CoordRouteCtx, u: User, p: RouteParams, req: RouteRequest) => Outcome;
const P = "/csf/coordinator/<int:pid>/<int:fy>/<int:month>";
export const COORD_ROUTES: readonly RouteSpec[] = [
  { name: "csf_coord_index", rule: "/csf/coordinator", methods: ["GET"], gate: "login", csf: true },
  { name: "csf_coord_save", rule: `${P}/<kind>/<int:iid>/save`, methods: ["POST"], gate: "login", csf: true },
  { name: "csf_coord_preview", rule: `${P}/<kind>/<int:iid>/preview`, methods: ["POST"], gate: "login", csf: true },
  { name: "csf_coord_confirm", rule: `${P}/<kind>/<int:iid>/confirm`, methods: ["POST"], gate: "login", csf: true },
  { name: "csf_coord_confirm_all", rule: `${P}/confirm-all`, methods: ["POST"], gate: "login", csf: true },
  { name: "csf_coord_reply", rule: `${P}/kpi/<int:kid>/reply`, methods: ["POST"], gate: "login", csf: true },
  { name: "csf_coord_send", rule: `${P}/send`, methods: ["POST"], gate: "login", csf: true },
  { name: "csf_coord_dates", rule: `${P}/dates`, methods: ["POST"], gate: "login", csf: true },
];
export const COORD_HANDLERS: Readonly<Record<string, CoordHandler>> = {
  csf_coord_save: csfCoordSave, csf_coord_preview: csfCoordPreview, csf_coord_confirm: csfCoordConfirm, csf_coord_confirm_all: csfCoordConfirmAll,
  csf_coord_reply: csfCoordReply, csf_coord_send: csfCoordSend, csf_coord_dates: csfCoordDates,
};
