// OneHR CSF port, slice C2b: the versioned doc edit (append-only csf_doc_edits), the plan snapshot and its diff, the budget edit and the Documents list.
// Source: OneHR @ rev-a, source_module_docedit (_short 39, in_signing 50, signing_map 62, doc_versions 98, _loads 109, changed_since 116,
// addressed_words 125, _next_version 158, _audit_text 162, record_version 178, audit_any 195, event_audit 203, plan_snapshot 237, _vlabel 297,
// snapshot_changes 308, _version_texts 332, Versioned 366, budget_snapshot 498, _unit_plan 511, budget_version 517, _super_only 557, _reason_of,
// _num, budget_raw_from_form, _budget_diff, _fmt, budget_save 627, plan_edit 660, docs_allowed 817, docs_sees 822, _docs_stamp, _sig_at, _later,
// _myt_iso_day, docs_meta, docs_head, docs_find, docs_open_bg, docs_rows 857).
// Pure: every database read is a precomputed fact or ONE store call (the population reads are batched by the store), so the rules are functions.
// Binding: a frozen plan changes only through this versioned edit, super admin only, every edit appends a version row with a full audit line, and
// nothing here removes a signature. Not ported: the PDF/HTML render, anchor_url / comments_for_page, edit_lines / when_text / page
// data (S 710-800) and the plan-edit (PE) writers themselves, which arrive behind the PlanEditStore.writes dispatcher.
import { createHash } from "node:crypto";
import { PyDate, PyError, PyFloat, pyG, pyStr, truthy } from "./csf-py";
import { same } from "./csf-group-std";
import { MONTH_ABBR } from "./csf-periods";
import { Refuse } from "./csf-signing";
import { BRIDGE, budgetLinesParse, pySplitWs, type BudgetLines, type ExtraLine, type Pair } from "./csf-budget-bridge";

export const AUDIT_CAP = 900; // S 162, 203
export const MAX_EXTRA = 8; // S 20
export const LINE_ACTIONS: readonly string[] = ["kpi_fields", "ap_fields", "ap_add", "ap_remove", "csf_save", "csf_weights", "kpi_add", "kpi_delete"]; // S 21
export const V_SKIP: ReadonlySet<string> = new Set(["updated_at", "created_at", "added_at", "set_at", "sort", "id", "plan_id"]); // S 228
export const V_TABLES: ReadonlyArray<readonly [string, string]> = [["csf", "csf_factors"], ["kpi", "csf_kpis"], ["ap", "csf_actions"], ["ind", "csf_indicators"]]; // S 229
export const V_ORDER: Readonly<Record<string, number>> = { plan: 0, csf: 1, kpi: 2, ap: 3, ind: 4 }; // S 230
export const ACT_WORD: Readonly<Record<string, string>> = { add: "added", remove: "deleted", archive: "removed", put_back: "put back" }; // S 331
export const B_FIELDS = ["original_name", "size", "pages", "sha256", "rev_m", "pat_m", "figures_note"] as const; // S 498
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export type Snap = Record<string, unknown>;
export type PlanSnap = Record<string, Snap>;
export type Me = { id: unknown; isSuper?: boolean } | null;
export type Plan = Snap & { id: number | null; business_group: string; company: string; fy: unknown };
export type Action = "add" | "remove" | "edit" | "archive" | "put_back";
export type Change = readonly [string, Action, Record<string, [unknown, unknown]>];
export type Ref = { kind: string; ref: unknown };

// ---- Python text helpers (code points, not UTF-16 units) ----
const cps = (s: string): string[] => Array.from(s);
export const pylen = (s: string): number => cps(s).length;
const pyslice = (s: string, a: number, b?: number): string => cps(s).slice(a, b).join("");
export function cpCmp(a: string, b: string): number {
  const x = cps(a), y = cps(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) { const d = (x[i] as string).codePointAt(0)! - (y[i] as string).codePointAt(0)!; if (d !== 0) return d; }
  return x.length - y.length;
}
const replUnder = (s: string): string => s.split("_").join(" ");

/** _short (S 39): whole floats read as ints, None as "", spaces collapsed, cut to n with an ellipsis. */
export function shortText(v: unknown, n = 60): string {
  let x = v;
  if (x instanceof PyFloat && Number.isInteger(x.v)) x = x.v;
  if (x === null || x === undefined) x = "";
  const s = pySplitWs(pyStr(x)).join(" ");
  return pylen(s) > n ? pyslice(s, 0, n - 1) + "…" : s;
}

/** json.dumps(x, default=str) with Python's separators and ensure_ascii; compact = (",", ":"). */
export function pyDumps(v: unknown, o: { compact?: boolean; sortKeys?: boolean } = {}): string {
  const isep = o.compact ? "," : ", ", ksep = o.compact ? ":" : ": ";
  const str = (s: string): string => {
    let r = '"';
    for (const ch of s) {
      const c = ch.codePointAt(0)!;
      if (ch === '"') r += '\\"'; else if (ch === "\\") r += "\\\\"; else if (ch === "\n") r += "\\n"; else if (ch === "\r") r += "\\r";
      else if (ch === "\t") r += "\\t"; else if (ch === "\b") r += "\\b"; else if (ch === "\f") r += "\\f";
      else if (c >= 0x20 && c <= 0x7e) r += ch;
      else if (c > 0xffff) { const k = c - 0x10000; r += "\\u" + (0xd800 + (k >> 10)).toString(16).padStart(4, "0") + "\\u" + (0xdc00 + (k & 0x3ff)).toString(16).padStart(4, "0"); }
      else r += "\\u" + c.toString(16).padStart(4, "0");
    }
    return r + '"';
  };
  const go = (x: unknown): string => {
    if (x === null || x === undefined) return "null";
    if (typeof x === "boolean") return x ? "true" : "false";
    if (typeof x === "number") return Number.isInteger(x) ? String(x) : String(x);
    if (typeof x === "string") return str(x);
    if (x instanceof PyFloat) return Number.isInteger(x.v) ? `${x.v}.0` : String(x.v);
    if (x instanceof PyDate) return str(x.isoformat());
    if (Array.isArray(x)) return "[" + x.map(go).join(isep) + "]";
    if (x instanceof Map) return "{" + [...x.entries()].map(([k, w]) => str(String(k)) + ksep + go(w)).join(isep) + "}";
    const keys = Object.keys(x as object);
    if (o.sortKeys) keys.sort(cpCmp);
    return "{" + keys.map((k) => str(k) + ksep + go((x as Record<string, unknown>)[k])).join(isep) + "}";
  };
  return go(v);
}

/** _loads (S 109): the default on empty or unreadable text. */
export function loads<T>(s: string | null | undefined, dflt: T): unknown {
  if (!s) return dflt;
  try { return JSON.parse(s) as unknown; } catch { return dflt; }
}

/** Python deep equality (numbers by value, dicts unordered). */
export function deepEq(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const n = (x: unknown): number | null => (typeof x === "number" ? x : x instanceof PyFloat ? x.v : null);
  if (n(a) !== null && n(b) !== null) return n(a) === n(b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEq(x, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEq((a as Snap)[k], (b as Snap)[k]));
  }
  return false;
}

// ---- who is in the signing (S 50, 62) ----
/** in_signing: the plan's CSF is agreed, or a tick / active signature stands on its unit or the group ("" company) (S 50). */
export function inSigning(f: { agreed: boolean; tickCompanies: readonly string[]; activeSignCompanies: ReadonlySet<string> }): boolean {
  if (f.agreed) return true;
  return [...f.tickCompanies, ""].some((c) => f.activeSignCompanies.has(c));
}
/** signing_map (S 62): per plan, whether any of its own, the group's or a co-signer's company has a tick or active signature. */
export function signingMap(plans: ReadonlyArray<{ id: number; business_group: string; company: string; fy: unknown }>,
  cosigners: ReadonlyMap<string, readonly string[]>, hot: ReadonlySet<string>): Map<number, boolean> {
  const out = new Map<number, boolean>();
  for (const p of plans) {
    const cs = [p.company, "", ...(cosigners.get(ukey(p.business_group, p.company)) ?? [])];
    out.set(p.id, cs.some((c) => hot.has(JSON.stringify([p.business_group, String(p.fy), c]))));
  }
  return out;
}
export const hotKey = (bg: string, fy: unknown, company: string): string => JSON.stringify([bg, String(fy), company]);
export const ukey = (bg: string, co: string): string => JSON.stringify([bg, co]);

// ---- reading versions (S 116, 125) ----
export interface VersionRow { version: number; label: string | null; refs_json?: string | null; made_at?: string | null; in_signing?: number }
/** changed_since (S 116): the signing-time versions made after a moment; [] when there is no moment. */
export function changedSince(rows: readonly VersionRow[], since: string | null | undefined): Array<{ version: number; label: string | null; refs: unknown; made_at: string | null }> {
  if (!since) return [];
  return rows.filter((r) => r.in_signing === 1 && (r.made_at ?? "") > since).sort((a, b) => b.version - a.version)
    .map((r) => ({ version: r.version, label: r.label, refs: loads(r.refs_json, []), made_at: r.made_at ?? null }));
}
/** addressed_words (S 125, u05 rev-g): "Changed in version N: label." for each, oldest first; a draft reads "Changed: label.". `vn` names the unit's versions. */
export function addressedWords(rows: readonly { version: number; label: string | null }[], vn: VersionNames): string {
  if (!rows.length) return "";
  return [...rows].sort((a, b) => a.version - b.version).map((r) => {
    const n = vn.number(r.version), lab = (r.label ?? "").replace(/\.+$/, "");
    return n ? `Changed in version ${n}: ${lab}.` : `Changed: ${lab}.`;
  }).join(" ");
}

// ---- what a version is CALLED (u05 rev-g: every version before signing opens is version 1; the count restarts, the history stays) ----
// csf_doc_edits.version stays the raw series; every reader that SHOWS a number asks this one rule. base = the raw version on file when signing opened for the
// unit (struck once into csf_doc_baselines by recordVersion, never moved); saves up to it are drafts, the document then is version 1, a later save raw - base + 1.
export class VersionNames {
  readonly top: number;
  constructor(public base: number | null = null, top: number | null = 0) { this.top = top || 0; }
  /** The number a save shows, or null for a draft. */
  number(raw: number | null | undefined): number | null {
    if (this.base === null || raw === null || raw === undefined || raw <= this.base) return null;
    return raw - this.base + 1;
  }
  /** 'version N' or 'draft N' (N raw). */
  label(raw: number | null | undefined): string {
    const n = this.number(raw);
    return n ? `version ${n}` : `draft ${raw || 0}`;
  }
  /** The document's version now: 1 until a save after signing opened. */
  get current(): number { return this.number(this.top) || 1; }
  /** What the next save will be called; `opened` = signing_opened now (that save strikes the base when none is). */
  nextLabel(opened: boolean): string {
    if (this.base === null && opened) return "version 2";
    return this.label(this.top + 1);
  }
}
export interface NameEdit { business_group: string; company: string; fy: unknown; version: number }
export interface NameBase { business_group: string; company: string; fy: unknown; version: number }
/** _names_rows / version_names / version_names_year (S): the unit-keyed VersionNames from the year's csf_doc_edits (max version) and csf_doc_baselines. */
export function versionNamesMap(edits: readonly NameEdit[], bases: readonly NameBase[]): Map<string, VersionNames> {
  const out = new Map<string, VersionNames>();
  const key = (r: { business_group: string; company: string; fy: unknown }): string => JSON.stringify([r.business_group, r.company, String(r.fy)]); // fy as text: a bigint / string year still finds its unit
  const tops = new Map<string, [NameEdit, number]>();
  for (const e of edits) {
    const k = key(e), t = tops.get(k);
    if (!t || e.version > t[1]) tops.set(k, [e, e.version]);
  }
  for (const [k, [, v]] of tops) out.set(k, new VersionNames(null, v));
  for (const b of bases) {
    const k = key(b), cur = out.get(k);
    if (cur) cur.base = b.version; else out.set(k, new VersionNames(b.version, 0));
  }
  return out;
}
export function versionNamesOf(m: ReadonlyMap<string, VersionNames>, bg: string, company: string | null | undefined, fy: unknown): VersionNames {
  return m.get(JSON.stringify([bg, company || "", String(fy)])) ?? new VersionNames();
}
/** window_reached / signing_opened (S): has signing opened for the unit (its year's window reached its first day, or the unit is in signing). */
export const windowReached = (state: string): boolean => state === "open" || state === "closed";
export const signingOpened = (signing: boolean, state: string): boolean => signing || windowReached(state);

// ---- recording a version (S 162-215) ----
export interface DocEditRow {
  business_group: string; company: string; fy: unknown; plan_id: number | null; kind: string; version: number; label: string; refs_json: string;
  change_ids_json: string; before_json: string | null; after_json: string | null; reason: string | null; source: string; by_user: unknown; run_id: string | null; in_signing: 0 | 1;
}
export interface RecordStore {
  nextVersion(bg: string, company: string, fy: unknown): number;
  insertVersion(row: DocEditRow): void;
  unitLabel(plan: Plan): string;
  planTag(plan: Snap): string;
  inSigningOf(plan: Plan): boolean;
  /** window_reached(plan.fy): the year's signing window has reached its first day. */
  windowReachedFor(plan: Plan): boolean;
  /** INSERT OR IGNORE INTO csf_doc_baselines: strike version 1 once, at the raw version on file. */
  strikeBaseline(bg: string, company: string, fy: unknown, version: number): void;
  /** The unit's VersionNames as read now (after the insert). */
  versionNamesOf(bg: string, company: string, fy: unknown): VersionNames;
  /** A._audit with a signed-in person (S 195). */
  auditPlan(me: NonNullable<Me>, action: string, plan: Plan, detail: string): void;
  /** A.log_activity (no commit). */
  logActivity(userId: unknown, action: string, detail: string): void;
}
/** _audit_text (S 162, u05): one audit line, capped; a long body keeps whole parts and points to the version. `name` = VersionNames.label ('version N' / 'draft N'). */
export function auditText(store: Pick<RecordStore, "unitLabel" | "planTag">, name: string, plan: Plan, parts: readonly string[]): string {
  const head = `${name.startsWith("version ") ? `v${name.slice("version ".length)}` : name} ${store.unitLabel(plan)}: `, tail = `; full detail: ${name}`;
  const room = AUDIT_CAP - pylen(store.planTag(plan)) - 2 - pylen(head);
  const body = parts.join("; ");
  if (pylen(body) <= room) return head + body;
  const keep = room - pylen(tail);
  let cut = pyslice(body, 0, Math.max(keep, 0));
  if (cut.includes("; ")) cut = cut.slice(0, cut.lastIndexOf("; "));
  return head + cut + tail;
}
/** audit_any (S 195). */
export function auditAny(store: RecordStore, me: Me, action: string, plan: Plan, detail: string): void {
  if (me) store.auditPlan(me, action, plan, detail);
  else store.logActivity(null, action, pyslice(`${store.planTag(plan)}: ${detail}`, 0, AUDIT_CAP));
}
export interface RecordOpts {
  kind: string; label: string | null; refs?: readonly Ref[] | null; reason?: string | null; source: string; changeIds?: readonly number[];
  before?: unknown; after?: unknown; auditParts?: readonly string[] | null; runId?: string | null; signing?: boolean | null | undefined;
}
/** record_version (S 178): append one row of the series and its audit line; returns the version number. */
export function recordVersion(store: RecordStore, plan: Plan, me: Me, o: RecordOpts): number {
  const signing = o.signing === null || o.signing === undefined ? store.inSigningOf(plan) : o.signing;
  const n = store.nextVersion(plan.business_group, plan.company, plan.fy);
  if (signing || store.windowReachedFor(plan)) store.strikeBaseline(plan.business_group, plan.company, plan.fy, n - 1); // u05: the first save after signing opened strikes version 1
  const dump = (x: unknown): string | null => (x === null || x === undefined ? null : pyDumps(x, { compact: true }));
  store.insertVersion({
    business_group: plan.business_group, company: plan.company, fy: plan.fy, plan_id: plan.id, kind: o.kind, version: n, label: pyslice(o.label ?? "", 0, 500),
    refs_json: dump(o.refs ?? []) as string, change_ids_json: dump([...(o.changeIds ?? [])]) as string, before_json: dump(o.before), after_json: dump(o.after),
    reason: (o.reason ?? "").trim() || null, source: o.source, by_user: me ? me.id : null, run_id: o.runId ?? null, in_signing: signing ? 1 : 0,
  });
  auditAny(store, me, "csf_doc_version", plan, auditText(store, store.versionNamesOf(plan.business_group, plan.company, plan.fy).label(n), plan, o.auditParts ?? [o.label ?? ""]));
  return n;
}
/** event_audit (S 203): one audit line for a change with no version; null when nothing changed. */
export function eventAudit(store: RecordStore, me: Me, action: string, about: Plan | string,
  changes: Array<readonly [string, string, unknown, unknown]> | Record<string, [unknown, unknown]>, extra?: string | null): string | null {
  const list = Array.isArray(changes) ? changes : Object.entries(changes).map(([f, v]) => ["", f, v[0], v[1]] as const);
  const parts: string[] = [];
  for (const [lab, f, o, n] of list) {
    if (same(o, n)) continue;
    parts.push(`${lab ? `${lab} ` : ""}${replUnder(String(f))} ${shortText(o)} > ${shortText(n)}`);
  }
  if (!parts.length && !extra) return null;
  const body = [...(extra ? [extra] : []), ...parts].join("; ");
  if (typeof about !== "string") auditAny(store, me, action, about, pyslice(body, 0, AUDIT_CAP - pylen(store.planTag(about)) - 2));
  else store.logActivity(me ? me.id : null, action, pyslice(`${about}: ${body}`, 0, AUDIT_CAP));
  return body;
}

// ---- the plan snapshot (S 237) and its diff (S 308) ----
export interface SnapFacts {
  plans: Snap[]; // csf_plans rows
  lines: Record<"csf" | "kpi" | "ap" | "ind", Snap[]>; // each with id and plan_id
  kpiPhasing: Snap[]; // kpi_id, month, plan_month, plan_ytd, milestone
  actionPhasing: Snap[]; // action_id, month, plan_month, plan_ytd, milestone
  actionPlanMonths: Snap[]; // action_id, month, plan_ytd
  kpiPeople: Snap[]; // kpi_id, user_id, role, ordered by kpi_id, user_id, role
  coowners: Snap[]; // line_kind, line_id, user_id, ordered by line_kind, line_id, user_id
  cosigners: Snap[]; // business_group, plan_company, member_company, ordered by sort, member_company
}
export function monthName(m: unknown): string {
  const i = Math.trunc(Number(m)) - 1;
  if (!Number.isFinite(i)) throw new PyError("TypeError", "month");
  const j = i < 0 ? MONTHS.length + i : i;
  const r = MONTHS[j];
  if (r === undefined) throw new PyError("IndexError", "tuple index out of range");
  return r;
}
const without = (r: Snap): Snap => { const o: Snap = {}; for (const k of Object.keys(r)) if (!V_SKIP.has(k)) o[k] = r[k]; return o; };
/** plan_snapshot (S 237): {plan_id: {key: {field: value}}}; the store reads each table once and passes the rows. */
export function assembleSnapshot(planIds: Iterable<number>, f: SnapFacts): Map<number, PlanSnap> {
  const ids = [...new Set([...planIds].filter((p) => p))].sort((a, b) => a - b);
  const out = new Map<number, PlanSnap>(ids.map((p) => [p, {}]));
  if (!ids.length) return out;
  const plans = new Map<number, Snap>();
  for (const r of f.plans) { (out.get(r.id as number) as PlanSnap)["plan"] = without(r); plans.set(r.id as number, r); }
  const where = new Map<string, number>();
  for (const [kind] of V_TABLES) for (const r of f.lines[kind as "csf" | "kpi" | "ap" | "ind"]) {
    (out.get(r.plan_id as number) as PlanSnap)[`${kind}:${r.id}`] = without(r);
    where.set(`${kind}:${r.id}`, r.plan_id as number);
  }
  const line = (kind: string, id: unknown): Snap | null => { const pid = where.get(`${kind}:${id}`); return pid === undefined ? null : ((out.get(pid) as PlanSnap)[`${kind}:${id}`] as Snap); };
  for (const r of f.kpiPhasing) {
    const d = line("kpi", r.kpi_id); if (!d) continue; const m = monthName(r.month);
    d[`plan ${m}`] = r.plan_month; d[`plan ytd ${m}`] = r.plan_ytd; d[`milestone ${m}`] = r.milestone;
  }
  for (const r of f.actionPhasing) {
    const d = line("ap", r.action_id); if (!d) continue; const m = monthName(r.month);
    d[`ap target ${m}`] = r.plan_month; d[`ap ytd ${m}`] = r.plan_ytd; d[`ap milestone ${m}`] = r.milestone;
  }
  for (const r of f.actionPlanMonths) { const d = line("ap", r.action_id); if (d) d[`plan ${monthName(r.month)}`] = r.plan_ytd; }
  const people = new Map<unknown, string[]>();
  for (const r of f.kpiPeople) { const a = people.get(r.kpi_id) ?? []; a.push(`${pyStr(r.user_id)}:${truthy(r.role) ? pyStr(r.role) : ""}`); people.set(r.kpi_id, a); }
  for (const [kid, v] of people) { const d = line("kpi", kid); if (d) d["contributors"] = v.join(","); }
  const co = new Map<string, string[]>();
  for (const r of f.coowners) { const k = `${r.line_kind}:${r.line_id}`; const a = co.get(k) ?? []; a.push(pyStr(r.user_id)); co.set(k, a); }
  for (const [k, v] of co) { const i = k.indexOf(":"); const d = line(k.slice(0, i), k.slice(i + 1)); if (d) d["co-owners"] = v.join(","); }
  if (plans.size) {
    const cos = new Map<string, string[]>();
    for (const r of f.cosigners) { const k = ukey(r.business_group as string, r.plan_company as string); const a = cos.get(k) ?? []; a.push(r.member_company as string); cos.set(k, a); }
    for (const [pid, p] of plans) ((out.get(pid) as PlanSnap)["plan"] as Snap)["co-signers"] = (cos.get(ukey(p.business_group as string, p.company as string)) ?? []).join(",");
  }
  return out;
}
const blankVal = (v: unknown): boolean => v === null || v === undefined || v === "";
/** snapshot_changes (S 308): what differs between two snapshots of ONE plan, ordered plan, CSF, KPI, AP, ind. */
export function snapshotChanges(before: PlanSnap, after: PlanSnap): Change[] {
  const out: Change[] = [];
  const idOf = (k: string): number => (k.includes(":") ? Number.parseInt(k.split(":")[1] as string, 10) : 0);
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort((a, b) =>
    (V_ORDER[a.split(":")[0] as string] ?? 9) - (V_ORDER[b.split(":")[0] as string] ?? 9) || idOf(a) - idOf(b));
  for (const k of keys) {
    const b = before[k], a = after[k];
    if (b === undefined) out.push([k, "add", Object.fromEntries(Object.entries(a as Snap).filter(([, v]) => !blankVal(v)).map(([f, v]) => [f, [null, v] as [unknown, unknown]]))]);
    else if (a === undefined) out.push([k, "remove", Object.fromEntries(Object.entries(b).filter(([, v]) => !blankVal(v)).map(([f, v]) => [f, [v, null] as [unknown, unknown]]))]);
    else {
      const ch: Record<string, [unknown, unknown]> = {};
      for (const f of [...new Set([...Object.keys(b), ...Object.keys(a)])].sort(cpCmp)) if (!same(b[f], a[f])) ch[f] = [b[f] ?? null, a[f] ?? null];
      if (Object.keys(ch).length) {
        let act: Action = "edit";
        if ("archived_at" in ch) act = truthy((ch["archived_at"] as [unknown, unknown])[1]) ? "archive" : "put_back";
        out.push([k, act, ch]);
      }
    }
  }
  return out;
}
/** _vlabel (S 297). `lineLabel` may throw (the S KeyError / TypeError / IndexError), which falls back to the key. */
export function vLabel(key: string, d: Snap, lineLabel: (kind: string, d: Snap) => string): string {
  const kind = key.split(":")[0] as string;
  if (kind === "plan") return "Plan";
  try { return lineLabel(kind, d).trim(); } catch (e) { if (e instanceof PyError || e instanceof TypeError || e instanceof RangeError) return key; throw e; }
}
/** The 480-character label cut: whole parts, then "; and more" (S 361, 540, 654). */
export function cutLabel(label: string, checkSemi: boolean): string {
  if (pylen(label) <= 480) return label;
  const head = pyslice(label, 0, 440), idx = head.lastIndexOf("; ");
  if (checkSemi) return idx >= 0 ? head.slice(0, idx) + "; and more" : pyslice(label, 0, 470) + "…";
  return (idx >= 0 ? head.slice(0, idx) : pyslice(label, 0, pylen(label) - 1)) + "; and more"; // S: label[:rfind] with -1 drops the last character
}
export interface VersionTexts { label: string; refs: Ref[]; before: Record<string, Snap>; after: Record<string, Snap>; parts: string[] }
/** _version_texts (S 332): the label, refs, before / after fields and audit parts of one plan's changes. */
export function versionTexts(changes: readonly Change[], before: PlanSnap, after: PlanSnap, lineLabel: (kind: string, d: Snap) => string, title?: string | null): VersionTexts {
  const labels: string[] = [], refs: Ref[] = [], bj: Record<string, Snap> = {}, aj: Record<string, Snap> = {};
  let parts: string[] = [];
  for (const [key, act, ch] of changes) {
    const lab = vLabel(key, after[key] ?? before[key] ?? {}, lineLabel);
    const i = key.indexOf(":"), kind = i < 0 ? key : key.slice(0, i), rid = i < 0 ? "" : key.slice(i + 1);
    refs.push({ kind, ref: /^[0-9]+$/.test(rid) ? Number.parseInt(rid, 10) : null });
    for (const [f, [was, now]] of Object.entries(ch)) { (bj[key] ??= {})[f] = was; (aj[key] ??= {})[f] = now; }
    if (act === "archive" && before[key]) bj[key] = { ...before[key] };
    else if (act === "put_back" && after[key]) aj[key] = { ...after[key] };
    const word = ACT_WORD[act];
    if (word !== undefined) {
      const vals = Object.entries(ch).filter(([f]) => !["archived_at", "archived_by", "archive_reason"].includes(f)).map(([f, v]) => [f, act === "add" ? v[1] : v[0]] as const);
      labels.push(`${lab} ${word}`);
      parts.push(vals.length && (act === "add" || act === "remove")
        ? `${lab} ${word} (${vals.slice(0, 6).map(([f, v]) => `${replUnder(f)} ${shortText(v, 30)}`).join("; ")})` : `${lab} ${word}`);
    } else {
      const fs = Object.entries(ch);
      labels.push(`${lab}: ${fs.slice(0, 3).map(([f, v]) => `${replUnder(f)} ${shortText(v[0], 30)} > ${shortText(v[1], 30)}`).join("; ")}${fs.length > 3 ? `; and ${fs.length - 3} more` : ""}`);
      for (const [f, v] of fs) parts.push(`${lab} ${replUnder(f)} ${shortText(v[0])} > ${shortText(v[1])}`);
    }
  }
  let label = labels.join("; ");
  if (title) { label = `${title}: ${label}`; parts = [title, ...parts]; }
  return { label: cutLabel(label, true), refs, before: bj, after: aj, parts };
}

// ---- Versioned (S 366): cover plans, write, then record one version per changed plan ----
export interface VersionStore extends RecordStore {
  snapshot(ids: readonly number[]): Map<number, PlanSnap>;
  signingMap(ids: readonly number[]): Map<number, boolean>;
  maxChangeIds(ids: readonly number[]): Map<number, number>;
  /** ONE csf_plans read of the given ids. */
  planRows(ids: readonly number[]): Map<number, Plan>;
  /** csf_plan_changes (plan_id, id) of those plans with id > low, ordered by id. */
  changeIds(ids: readonly number[], low: number): Array<readonly [number, number]>;
  plansOfUnit(bg: string, company: string, fy: unknown): number[];
  plansOfFy(fy: unknown): number[];
  newRunId(): string;
  lineLabel(kind: string, d: Snap): string;
  /** The per-connection stack of open sets (S _open_set). */
  open: Versioned[];
}
export interface VersionedOpts { plans?: ReadonlyArray<number | { id: number } | null>; units?: ReadonlyArray<readonly [string, string, unknown]>; fy?: unknown; reason?: string | null; title?: string | null; runId?: string | null }
export class Versioned {
  readonly before = new Map<number, PlanSnap>(); readonly since = new Map<number, number>(); readonly signing = new Map<number, boolean>();
  made = new Map<number, number>(); done = false;
  private outer: Versioned | null = null;
  constructor(readonly store: VersionStore, readonly me: Me, readonly source: string, readonly o: VersionedOpts = {}) {
    const ids = new Set<number>();
    for (const p of o.plans ?? []) if (p) ids.add(typeof p === "object" ? p.id : p);
    for (const [bg, co, y] of o.units ?? []) for (const id of store.plansOfUnit(bg, co, y)) ids.add(id);
    if (o.fy !== null && o.fy !== undefined) for (const id of store.plansOfFy(o.fy)) ids.add(id);
    this.outer = store.open.length ? (store.open[store.open.length - 1] as Versioned) : null;
    if (this.outer) { this.outer.cover(ids); this.done = true; return; }
    this.cover(ids);
    store.open.push(this);
  }
  cover(ids: Iterable<number>): void {
    const fresh = [...new Set(ids)].filter((p) => !this.before.has(p)).sort((a, b) => a - b);
    if (!fresh.length) return;
    for (const [p, s] of this.store.snapshot(fresh)) this.before.set(p, s);
    const mx = this.store.maxChangeIds(fresh), sg = this.store.signingMap(fresh);
    for (const p of fresh) { this.since.set(p, mx.get(p) ?? 0); this.signing.set(p, sg.get(p) ?? false); }
  }
  add(planId: number): number {
    if (this.outer) return this.outer.add(planId);
    if (!this.before.has(planId)) { this.before.set(planId, {}); if (!this.since.has(planId)) this.since.set(planId, 0); this.signing.set(planId, false); }
    return planId;
  }
  private close(): void { this.done = true; const i = this.store.open.indexOf(this); if (i >= 0) this.store.open.splice(i, 1); }
  cancel(): void { if (this.outer === null) this.close(); }
  get signedMade(): boolean { return [...this.made.keys()].some((p) => this.signing.get(p)); }
  finish(reason?: string | null): Map<number, number> {
    if (this.done) return new Map();
    this.close();
    const ids = [...this.before.keys()].sort((a, b) => a - b);
    const after = this.store.snapshot(ids), multi = ids.length > 1;
    const changed = new Map<number, Change[]>();
    for (const pid of ids) { const ch = snapshotChanges(this.before.get(pid) as PlanSnap, after.get(pid) ?? {}); if (ch.length) changed.set(pid, ch); }
    const out = new Map<number, number>();
    if (!changed.size) { this.made = out; return out; }
    const changedIds = [...changed.keys()];
    const planRows = this.store.planRows(changedIds);
    const low = Math.min(...changedIds.map((p) => this.since.get(p) ?? 0));
    const cidRows = new Map<number, number[]>();
    for (const [pid, cid] of this.store.changeIds(changedIds, low)) { const a = cidRows.get(pid) ?? []; a.push(cid); cidRows.set(pid, a); }
    let runId = this.o.runId ?? null;
    for (const pid of ids) {
      const ch = changed.get(pid); if (!ch) continue;
      let plan = planRows.get(pid);
      if (!plan) {
        const p0 = (this.before.get(pid) as PlanSnap)["plan"];
        if (!p0 || !Object.keys(p0).length) continue;
        plan = { ...p0, id: pid } as Plan;
      }
      if (multi && runId === null) runId = "run-" + this.store.newRunId();
      const t = versionTexts(ch, this.before.get(pid) as PlanSnap, after.get(pid) ?? {}, this.store.lineLabel.bind(this.store), this.o.title);
      const cids = (cidRows.get(pid) ?? []).filter((c) => c > (this.since.get(pid) ?? 0));
      out.set(pid, recordVersion(this.store, plan, this.me, { kind: "plan", label: t.label, refs: t.refs, reason: reason !== undefined && reason !== null ? reason : this.o.reason,
        source: this.source, changeIds: cids, before: t.before, after: t.after, auditParts: t.parts, runId, signing: this.signing.get(pid) }));
    }
    this.made = out;
    return out;
  }
}
/** `with Versioned(...) as v:` (S 366): finishes on a clean exit, cancels on an error. */
export function withVersioned<T>(store: VersionStore, me: Me, source: string, o: VersionedOpts, fn: (v: Versioned) => T): T {
  const v = new Versioned(store, me, source, o);
  let r: T;
  try { r = fn(v); } catch (e) { v.cancel(); throw e; }
  v.finish();
  return r;
}

// ---- the budget (S 498-660) ----
export type BudgetSnap = { [K in (typeof B_FIELDS)[number]]: unknown } & { figures: BudgetLines | null };
export interface BudgetStore extends RecordStore {
  budgetRow(bg: string, company: string, fy: unknown): Snap | null;
  newestPlan(bg: string, company: string, fy: unknown): Plan | null;
  storedTextRefusal(text: string): unknown;
}
/** budget_snapshot (S 498): the file's fields and its parsed one-page figures, or null with no row. */
export function budgetSnapshot(row: Snap | null, storedRefusal: (t: string) => unknown): BudgetSnap | null {
  if (!row) return null;
  const o: Snap = {};
  for (const f of B_FIELDS) o[f] = row[f] ?? null;
  o["figures"] = truthy(row["figures_json"]) ? budgetLinesParse(row["figures_json"] as string, false, storedRefusal)[0] : null;
  return o as BudgetSnap;
}
/** _unit_plan (S 511): the unit's newest plan, or a stand-in with no id. */
export function unitPlan(newest: Plan | null, bg: string, company: string, fy: unknown): Plan {
  return newest ?? ({ id: null, business_group: bg, company, fy, version: 0, status: "draft" } as Plan);
}
export const fmtNum = (x: number | null | undefined): string => (x === null || x === undefined ? "none" : pyG(x)); // _fmt
type PairOrNull = Pair | null;
/** _budget_diff (S 586): [label, was, now] per changed bridge line, then per changed extra line. */
export function budgetDiff(old: BudgetLines | null, nw: BudgetLines | null): Array<[string, PairOrNull, PairOrNull]> {
  const out: Array<[string, PairOrNull, PairOrNull]> = [];
  const dash: Pair = [null, null];
  for (const [key, lab] of BRIDGE) {
    const a = old?.lines?.[key], b = nw?.lines?.[key];
    if (!deepEq(a ?? dash, b ?? dash)) out.push([lab, a ?? null, b ?? null]);
  }
  const ea = new Map((old?.extra ?? []).map((x) => [x.label, x] as const)), eb = new Map((nw?.extra ?? []).map((x) => [x.label, x] as const));
  const labs = [...ea.keys(), ...[...eb.keys()].filter((l) => !ea.has(l))];
  const sig = (x: ExtraLine | undefined) => (x ? [x.values, x.after ?? null, x.kind ?? null] : null);
  for (const lab of labs) {
    const a = ea.get(lab), b = eb.get(lab);
    if (!deepEq(sig(a), sig(b))) out.push([lab, a ? a.values : null, b ? b.values : null]);
  }
  return out;
}
const pairText = (x: PairOrNull): string => (x ?? [null, null]).map(fmtNum).join("/");
/** budget_version (S 517): record a version for a budget change; null when nothing differs. */
export function budgetVersion(store: BudgetStore, me: Me, bg: string, company: string, fy: unknown, before: BudgetSnap | null, source: string,
  o: { reason?: string | null; title?: string | null; signing?: boolean | null } = {}): number | null {
  const after = budgetSnapshot(store.budgetRow(bg, company, fy), (t) => store.storedTextRefusal(t));
  const b = (before ?? {}) as Partial<BudgetSnap>, a = (after ?? {}) as Partial<BudgetSnap>;
  const parts: string[] = [], refs: Ref[] = [];
  for (const f of B_FIELDS) if (!same(b[f] ?? null, a[f] ?? null)) { parts.push(`Budget ${replUnder(f)} ${shortText(b[f])} > ${shortText(a[f])}`); refs.push({ kind: "budget", ref: f }); }
  if (!deepEq(truthy(b.figures) ? b.figures : null, truthy(a.figures) ? a.figures : null)) {
    if (truthy(a.figures)) for (const [lab, x, y] of budgetDiff(b.figures ?? null, a.figures ?? null)) { parts.push(`${lab} ${pairText(x)} > ${pairText(y)}`); refs.push({ kind: "budget_line", ref: lab }); }
    else { parts.push("one-page figures cleared"); refs.push({ kind: "budget", ref: "figures" }); }
  }
  if (!parts.length) return null;
  const label = cutLabel([...(o.title ? [o.title] : []), ...parts].join("; "), false);
  return recordVersion(store, unitPlan(store.newestPlan(bg, company, fy), bg, company, fy), me, { kind: "budget", label, refs, reason: o.reason, source, before, after,
    auditParts: [...(o.title ? [o.title] : []), ...parts], signing: o.signing });
}
/** _super_only (S 557). */
export function superOnly(me: Me): void { if (!me || !me.isSuper) throw new Refuse("Only the super admin can edit the signing document."); }
/** _reason_of (S 563): the reason, words collapsed. */
export function reasonOf(raw: string | null | undefined, storedRefusal: (t: string) => unknown): string {
  const r = pySplitWs(raw ?? "").join(" ");
  if (!r) throw new Refuse("The reason for the change is needed.");
  if (pylen(r) > 400) throw new Refuse("The reason is up to 400 characters.");
  if (truthy(storedRefusal(r))) throw new Refuse("The reason can't be saved as written: say it plainly.");
  return r;
}
/** Python's float() reads any Unicode decimal digit (category Nd) as its value. */
function asciiDigits(s: string): string {
  return s.replace(/\p{Nd}/gu, (ch) => {
    const cp = ch.codePointAt(0) as number;
    let start = cp;
    while (start > 0 && /^\p{Nd}$/u.test(String.fromCodePoint(start - 1))) start--;
    return String((cp - start) % 10);
  });
}
/** _num (S 575): "1,234" -> 1234, blank -> null, otherwise a plain refusal. */
export function numOf(raw: string | null | undefined, what: string): number | null {
  const s = (raw ?? "").trim().split(",").join("");
  if (!s) return null;
  const t = asciiDigits(s.trim());
  if (/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(t.replace(/_/g, "").replace(/(?<=\d)_(?=\d)/g, ""))) return Number(t.replace(/_/g, ""));
  if (/^[+-]?(inf|infinity|nan)$/i.test(t)) return /nan/i.test(t) ? Number.NaN : t.startsWith("-") ? -Infinity : Infinity;
  throw new Refuse(`${what} is not a number.`);
}
/** budget_raw_from_form (S 596): the form's boxes as the version-2 figures JSON text (Python's default separators). */
export function budgetRawFromForm(form: Readonly<Record<string, string | undefined>>): string {
  const g = (k: string): string => form[k] ?? "";
  const lines: Record<string, Pair> = {};
  for (const [key, lab] of BRIDGE) lines[key] = [numOf(g(`b_${key}_0`), `${lab} (budget)`), numOf(g(`b_${key}_1`), `${lab} (earlier forecast)`)];
  const extra: ExtraLine[] = [];
  for (let i = 0; i <= MAX_EXTRA; i++) {
    const lab = pySplitWs(g(`x_label_${i}`)).join(" ");
    if (!lab) continue;
    extra.push({ label: lab, values: [numOf(g(`x_b_${i}`), lab), numOf(g(`x_p_${i}`), lab)], after: (g(`x_after_${i}`) || "pat").trim(), kind: (g(`x_kind_${i}`) || "memo").trim() });
  }
  return pyDumps({ v: 2, lines, extra });
}

export interface BudgetSaveStore extends RecordStore {
  planAmendable(plan: Plan): boolean;
  planCompanyOf(bg: string, company: string, fy: unknown): string | null;
  budgetDocRow(bg: string, pc: string, fy: unknown): { id: number; figures_json: string | null } | null;
  writeBudgetFigures(id: number, lines: BudgetLines): void;
  storedTextRefusal(text: string): unknown;
}
const NOT_IN_SIGNING = "This plan is not in the signing: edit it on the plan page.";
const OLD_FROZEN = "This is an older frozen version: it is read only. Edit the version in use.";
/** budget_save (S 627): the super admin edits the one-page figures of a unit in the signing; returns [version, message]. */
export function budgetSave(store: BudgetSaveStore, me: Me, plan: Plan, form: Readonly<Record<string, string | undefined>>, reason: string): [number, string] {
  superOnly(me);
  const why = reasonOf(reason, (t) => store.storedTextRefusal(t));
  if (!store.inSigningOf(plan)) throw new Refuse(NOT_IN_SIGNING);
  if (plan["status"] === "frozen" && !store.planAmendable(plan)) throw new Refuse(OLD_FROZEN);
  const [lines, reasonText] = budgetLinesParse(budgetRawFromForm(form), true, (t) => store.storedTextRefusal(t));
  if (lines === null) throw new Refuse(reasonText ?? "");
  const bg = plan.business_group, fy = plan.fy;
  const pc = store.planCompanyOf(bg, plan.company, fy) || plan.company;
  const row = store.budgetDocRow(bg, pc, fy);
  if (!row) throw new Refuse("This unit has no Budget on file to edit: upload its Budget first.");
  const old = truthy(row.figures_json) ? budgetLinesParse(row.figures_json as string, false, (t) => store.storedTextRefusal(t))[0] : null;
  const diff = budgetDiff(old, lines);
  if (!diff.length) throw new Refuse("Nothing changed: the figures are the same as on file.");
  store.writeBudgetFigures(row.id, lines);
  const parts = diff.map(([lab, x, y]) => `${lab} ${pairText(x)} > ${pairText(y)}`);
  const label = cutLabel(`Budget: ${parts.join("; ")}`, false);
  const n = recordVersion(store, plan, me, { kind: "budget", label, refs: diff.map(([lab]) => ({ kind: "budget_line", ref: lab })), reason: why, source: "edit_page",
    before: old, after: lines, auditParts: parts.map((p, i) => (i === 0 ? `Budget ${p} (budget/earlier forecast)` : p)) });
  return [n, `Budget saved as ${store.versionNamesOf(plan.business_group, plan.company, plan.fy).label(n)}.`];
}

// ---- plan_edit (S 660) ----
export interface PlanEditStore extends VersionStore {
  planAmendable(plan: Plan): boolean;
  storedTextRefusal(text: string): unknown;
  /** S _plan_edit_writes (683): the writer of that action; the text it did, or null for nothing changed. */
  writes(action: string, plan: Plan, me: NonNullable<Me>, form: Record<string, string | undefined>, mode: "frozen" | "draft"): string | null;
  touchPlan(planId: number): void;
}
/** plan_edit (S 660): the super admin edits a plan in the signing; one version is recorded. Returns [version, what]. */
export function planEdit(store: PlanEditStore, me: Me, plan: Plan, action: string, form: Readonly<Record<string, string | undefined>>, reason: string): [number, string] {
  superOnly(me);
  if (!store.inSigningOf(plan)) throw new Refuse(NOT_IN_SIGNING);
  if (!LINE_ACTIONS.includes(action)) throw new Refuse("That change is not one this page makes.");
  const why = reasonOf(reason, (t) => store.storedTextRefusal(t));
  let mode: "frozen" | "draft";
  if (plan["status"] === "frozen" && store.planAmendable(plan)) mode = "frozen";
  else if (plan["status"] !== "frozen") mode = "draft";
  else throw new Refuse(OLD_FROZEN);
  const f: Record<string, string | undefined> = { ...form, reason: why };
  const v = new Versioned(store, me, "edit_page", { plans: [plan.id as number] });
  try {
    const what = store.writes(action, plan, me as NonNullable<Me>, f, mode);
    if (what === null) throw new Refuse("Nothing changed.");
    const n = v.finish(why).get(plan.id as number);
    if (n === undefined) throw new Refuse("Nothing changed: those are the values already.");
    store.auditPlan(me as NonNullable<Me>, "csf_plan_edit", plan, what);
    store.touchPlan(plan.id as number);
    return [n, what];
  } catch (e) { v.cancel(); throw e; }
}

// ---- the Documents list (S 817-1006) ----
export interface DocsActor { isAdmin: boolean; isSuper: boolean; canDocsItem: boolean; canCsfRead: boolean; scope: { seesUnit(bg: string, company: string): boolean; seesBg(bg: string): boolean } }
export const docsAllowed = (a: DocsActor | null): boolean => !!(a && a.isAdmin && (a.isSuper || (a.canDocsItem && a.canCsfRead))); // S 817
export function docsSees(a: DocsActor | null, bg: string, companies: readonly string[]): boolean { // S 822
  if (!a || !docsAllowed(a)) return false;
  if (a.isSuper) return true;
  if (companies.length) return companies.some((c) => a.scope.seesUnit(bg, c));
  return a.scope.seesBg(bg);
}
/** _docs_stamp (S 834): a short fingerprint of the parts a row depends on. */
export function docsStamp(parts: unknown): string { return createHash("sha1").update(pyDumps(parts, { sortKeys: true }), "utf8").digest("hex").slice(0, 16); }
export interface Sign { signed_at?: string | null }
export const sigAt = (sg: Sign | null | undefined): string | null => (sg ? (sg.signed_at ?? null) : null); // _sig_at
export function later(...ts: Array<string | null | undefined>): string | null { // _later
  const xs = ts.filter((t): t is string => !!t).map(String);
  return xs.length ? xs.reduce((m, x) => (x > m ? x : m)) : null;
}
/** _myt_iso_day: a stored UTC timestamp's MYT day, or null when it can't be read. */
export function mytIsoDay(ts: unknown): string | null {
  const s = pyslice(String(ts).trim().split("T").join(" "), 0, 19);
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const t = new Date(0); t.setUTCFullYear(y, mo - 1, d); t.setUTCHours(h, mi, se, 0); // Date.UTC maps years 0-99 to 19xx
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d || h > 23 || mi > 59 || se > 59) return null;
  return new Date(t.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
export interface DocRow extends Snap { key: string; bg: string; company: string; kind: "unit" | "group"; title: string; version: number; units?: number; fy?: unknown }
export const docsMeta = (r: { kind: string; units?: number; version?: number }): string => // S 960
  r.kind === "group" ? `${r.units ?? 0} unit${r.units === 1 ? "" : "s"}` : `version ${r.version}`; // u05: VersionNames.current, 1 until a save after signing opened
/** docs_head (S 965): the heading line; `whenText` (page data, S 710-800) is injected. */
export function docsHead(r: { kind: string; group_title: string; fy: unknown; version: number; units?: number; edited_at?: unknown; edited_by?: unknown }, whenText: (t: unknown) => string): string {
  const parts = [r.group_title, `FY${pyStr(r.fy)}`];
  if (r.kind === "unit") parts.push(truthy(r.edited_at) ? `version ${r.version}, changed ${whenText(r.edited_at)} by ${truthy(r.edited_by) ? pyStr(r.edited_by) : "a super admin"}` : `version ${r.version}, no edits yet`);
  else parts.push(docsMeta(r));
  return parts.join(" · ");
}
export const docsFind = <T extends { bg: string; company: string }>(rows: readonly T[], bg: string, company: string): T | null => rows.find((r) => r.bg === bg && r.company === company) ?? null;
export const docsOpenBg = (asked: { bg: string } | null | undefined): string | null => (asked ? asked.bg : null);

export interface GroupUnit { company: string; plan_status?: string; plan_id?: number | null; signers: Array<{ company: string; holder_id?: unknown; sign: Sign | null }> }
export interface GroupState { units: GroupUnit[]; gceo: { sign: Sign | null }; ec: { sign: Sign | null }; frozen?: boolean }
export interface DocsFacts {
  fy: unknown; today: string; actor: DocsActor | null; bgs: readonly string[];
  edits: ReadonlyArray<{ business_group: string; company: string; id: number; version: number; made_at: string | null; who: string | null }>;
  budgets: ReadonlyArray<{ bg: string; company: string; sha256: unknown; uploaded_at: string | null }>;
  signs: ReadonlyArray<{ id: number; bg: string; company: string; role: string; active: number; signed_at: string | null; cleared_at: string | null }>;
  ticks: ReadonlyArray<{ id: number; bg: string; company: string; agreed_at: string | null }>;
  branches: ReadonlyArray<{ id: number; bg: string; company: string; active: number; agreed_at: string | null; signed_at: string | null; cleared_at: string | null }>;
  cosign: ReadonlyArray<{ bg: string; plan_company: string; member_company: string }>;
  /** The year's VersionNames by [bg, company, fy] (versionNamesMap); absent = none struck. */
  names?: ReadonlyMap<string, VersionNames>;
  planRows: ReadonlyMap<number, readonly [unknown, unknown, unknown, unknown]>;
  planChg: ReadonlyMap<number, number>;
  groupState(bg: string): GroupState;
  noGceoSlot(bg: string, company?: string): boolean;
  displayBg(bg: string): string | null;
  displayCompany(bg: string, company: string): string | null;
}
/** docs_group_line (rev-e): the BU CEOs' count, then the BG CEO's signing where `top`, the strip's own signer list, has that slot. */
export function docsGroupLine(nBu: number, mBu: number, top: ReadonlyArray<readonly [string, Sign | null]>): string {
  const parts = [mBu ? `${nBu} of ${mBu} BU CEOs signed` : "No BU CEO step"];
  for (const [lab, sg] of top) {
    if (lab !== "BG CEO") continue;
    const day = mytIsoDay(sigAt(sg));
    parts.push(day ? `BG CEO signed ${Number(day.slice(8))} ${MONTH_ABBR[Number(day.slice(5, 7)) - 1]}` : "BG CEO waiting");
  }
  return parts.join(" · ");
}
/** docs_sstate: every signer in, none at all (a group row counts its BU CEOs too), or part of them. */
export const docsSstate = (r: Readonly<Record<string, unknown>>): "all" | "part" | "none" =>
  truthy(r["all_signed"]) ? "all" : truthy(r["signed"]) || truthy(r["bu_signed"]) ? "part" : "none";
type Strip = { who: string; at: string | null; count?: string };
const cmpKey = (a: readonly string[], b: readonly string[]): number => cpCmp(a[0] as string, b[0] as string) || cpCmp(a[1] as string, b[1] as string);
/** docs_rows (S 857): one row per unit and one per group, from facts the store read in a fixed number of queries. */
export function docsRows(f: DocsFacts): DocRow[] {
  if (!f.fy || !docsAllowed(f.actor)) return [];
  const actor = f.actor as DocsActor;
  const edits = new Map(f.edits.map((e) => [ukey(e.business_group, e.company), e] as const));
  const budgets = new Map(f.budgets.map((b) => [ukey(b.bg, b.company), [b.sha256, b.uploaded_at] as const] as const));
  const branches = new Map<string, Array<(typeof f.branches)[number]>>();
  for (const x of f.branches) { const k = ukey(x.bg, x.company); const a = branches.get(k) ?? []; a.push(x); branches.set(k, a); }
  const cosign = new Map<string, string[]>();
  for (const x of f.cosign) { const k = ukey(x.bg, x.plan_company); const a = cosign.get(k) ?? []; a.push(x.member_company); cosign.set(k, a); }
  const out: DocRow[] = [];
  for (const bg of f.bgs) {
    const st = f.groupState(bg), units = st.units, gtitle = f.displayBg(bg) || bg;
    const top: Array<[string, Sign | null]> = [...(f.noGceoSlot(bg) ? [] : [["BG CEO", st.gceo.sign] as [string, Sign | null]]), ["Group approver", st.ec.sign]];
    let nBu = units.reduce((n, u) => n + u.signers.filter((x) => truthy(x.sign)).length, 0), mBu = units.reduce((n, u) => n + u.signers.length, 0);
    const bgSigns = f.signs.filter((x) => x.bg === bg), bgTicks = f.ticks.filter((x) => x.bg === bg);
    const whole = docsSees(actor, bg, []); // the group's document and totals are theirs (never a unit admin's)
    const seenUnits: typeof units = [];
    const rows: DocRow[] = [];
    for (const u of units) {
      const co = u.company;
      const comps = [co, ...[...(cosign.get(ukey(bg, co)) ?? []), ...u.signers.map((x) => x.company)].filter((c) => c !== co)];
      if (!docsSees(actor, bg, comps)) continue;
      seenUnits.push(u);
      const mine = new Set([...comps, ""]);
      const utop = f.noGceoSlot(bg, co) ? top.filter(([l]) => l !== "BG CEO") : top;
      const strip: Array<[string, Sign | null]> = [...u.signers.map((x) => [`BU CEO${u.signers.length > 1 ? ` ${f.displayCompany(bg, x.company) ?? ""}` : ""}`, x.sign] as [string, Sign | null]), ...utop];
      const ed = edits.get(ukey(bg, co)) ?? null;
      const sorted = [...mine].sort(cpCmp);
      const uSigns = bgSigns.filter((x) => mine.has(x.company)), uTicks = bgTicks.filter((x) => mine.has(x.company));
      const bud = sorted.map((c) => budgets.get(ukey(bg, c)) ?? null);
      const uBr = sorted.flatMap((c) => branches.get(ukey(bg, c)) ?? []);
      const changed = later(ed?.made_at, ...bud.filter((b) => b !== null).map((b) => (b as readonly [unknown, string | null])[1]), ...uSigns.map((x) => x.signed_at), ...uSigns.map((x) => x.cleared_at),
        ...uTicks.map((x) => x.agreed_at), ...uBr.flatMap((x) => [x.agreed_at, x.signed_at, x.cleared_at]));
      const nIn = strip.filter(([, sg]) => truthy(sg)).length;
      const pid = u.plan_id ?? null;
      rows.push({
        key: `${bg}|${co}`, bg, company: co, kind: "unit", group_title: gtitle, title: f.displayCompany(bg, co) || co, plan_status: u.plan_status ?? null, frozen: u.plan_status === "frozen",
        version: versionNamesOf(f.names ?? new Map(), bg, co, f.fy).current, edited_at: ed?.made_at ?? null, edited_by: ed?.who ?? null, changed_at: changed, signed: nIn, need: strip.length, all_signed: strip.length > 0 && nIn === strip.length,
        strip: strip.map(([who, sg]): Strip => ({ who, at: sigAt(sg) })),
        stamp: docsStamp([ed ? ed.id : null, bud, uSigns.map((x) => [x.id, x.active, x.cleared_at]), uTicks.map((x) => x.id), uBr.map((x) => [x.id, x.active, x.agreed_at, x.signed_at, x.cleared_at]),
          pid, pid === null ? null : (f.planRows.get(pid) ?? null), pid === null ? null : (f.planChg.get(pid) ?? null), strip.map(([lab, sg]) => [lab, sigAt(sg)])]),
      });
    }
    rows.sort((a, b) => cpCmp((a.title ?? "").toLowerCase(), (b.title ?? "").toLowerCase()));
    if (units.length && whole) {
      const gEd = [...edits.entries()].filter(([k]) => (JSON.parse(k) as string[])[0] === bg).map(([, e]) => e);
      let last: (typeof gEd)[number] | null = null;
      for (const e of gEd) if (last === null || (e.made_at ?? "") > (last.made_at ?? "")) last = e;
      const gBr = [...branches.entries()].filter(([k]) => (JSON.parse(k) as string[])[0] === bg).sort(([a], [b]) => cmpKey(JSON.parse(a) as string[], JSON.parse(b) as string[])).flatMap(([, v]) => v);
      const bgBud = [...budgets.entries()].filter(([k]) => (JSON.parse(k) as string[])[0] === bg).sort(([a], [b]) => cmpKey(JSON.parse(a) as string[], JSON.parse(b) as string[]));
      const changed = later(last?.made_at, ...bgBud.map(([, b]) => b[1]), ...bgSigns.map((x) => x.signed_at), ...bgSigns.map((x) => x.cleared_at), ...bgTicks.map((x) => x.agreed_at),
        ...gBr.flatMap((x) => [x.agreed_at, x.signed_at, x.cleared_at]));
      const nIn = top.filter(([, sg]) => truthy(sg)).length;
      rows.unshift({
        key: `${bg}|`, bg, company: "", kind: "group", group_title: gtitle, title: "Group document", plan_status: st.frozen ? "frozen" : "", frozen: !!st.frozen, version: 0, units: units.length,
        edited_at: last?.made_at ?? null, edited_by: last?.who ?? null, changed_at: changed, bu_signed: nBu, bu_need: mBu, signed: nIn, need: top.length,
        all_signed: top.length > 0 && nIn === top.length && nBu === mBu,
        strip: [...(mBu ? [{ who: "BU CEOs", at: null, count: `${nBu} of ${mBu}` } as Strip] : []), ...top.map(([who, sg]): Strip => ({ who, at: sigAt(sg) }))],
        stamp: docsStamp([gEd.map((e) => [[e.business_group, e.company], e.id] as const).sort((a, b) => cmpKey(a[0], b[0])),
          bgBud.map(([k, v]) => [JSON.parse(k) as string[], v]), bgSigns.map((x) => [x.id, x.active, x.cleared_at]), bgTicks.map((x) => x.id),
          gBr.map((x) => [x.id, x.active, x.agreed_at, x.signed_at, x.cleared_at]),
          units.map((u) => { const p = u.plan_id ?? null; return [p, p === null ? null : (f.planRows.get(p) ?? null), p === null ? null : (f.planChg.get(p) ?? null), u.signers.map((x) => [x.company, x.holder_id ?? null, truthy(x.sign)])]; }),
          top.map(([lab, sg]) => [lab, sigAt(sg)]), nBu, mBu]),
      });
    }
    let lineTop = top;
    if (!whole) { // a unit admin's fold line counts their own units only, never the group's, and names a BG CEO only where one of their strips does
      if (seenUnits.every((u) => f.noGceoSlot(bg, u.company))) lineTop = top.filter(([l]) => l !== "BG CEO");
      nBu = seenUnits.reduce((n, u) => n + u.signers.filter((x) => truthy(x.sign)).length, 0);
      mBu = seenUnits.reduce((n, u) => n + u.signers.length, 0);
    }
    if (rows.length) for (const r of rows) r["group_line"] = docsGroupLine(nBu, mBu, lineTop);
    out.push(...rows);
  }
  for (const r of out) { r.fy = f.fy; r["changed_today"] = !!(r["changed_at"] && mytIsoDay(r["changed_at"]) === f.today); r["sstate"] = docsSstate(r as unknown as Record<string, unknown>); }
  return out;
}
