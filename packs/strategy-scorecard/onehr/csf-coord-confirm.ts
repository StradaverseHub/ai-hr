// OneHR CSF port, C4c piece 10e: the coordinator's draft clash, preview and confirm (cluster E of source_module_coord).
// Source: OneHR @ rev-a, source_module_coord: _FIGURE_FIELDS 338, _drop_draft_figure 1548, drop_differing_draft_figure 1565, _clash_row 1581, keep_mine 1597, take_report 1608,
// PREVIEW_FIELD 1621, row_preview 1624, preview_item 1682, _fnum 1700, form_from_draft 1704, confirm_item 1720, confirm_all_found 1773, confirm_all_words 1797, pick_figure 1806, ask_ref 1834.
// Rules kept from S: a figure the person saves beats the report's read (the draft's differing figure is dropped after a save); keep mine drops the report's figure, take the report saves it
// through THE writer a typed figure goes through (saveItem) and stamps the report as its source; a preview writes nothing and is the save's own validator over the typed figure plus
// figureLook, the function the saved box is drawn with; a tick saves a drafted figure first through the same writer, checks the row as saved, and stamps the source ('report' when the saved
// figure is the report's, else 'coordinator'); Confirm all runs confirmItem for each ready item in its own savepoint, a refusal undoes that item alone and is named; pick_figure picks one of
// the report's two figures. Every write is one store call; the SQL S runs is written beside each method. The caller commits.
// Seams (ConfirmDeps; other C4c pieces own them, so the test scripts them): loadTable (cluster A, 10c; its rows carry the keys listed in ConfirmRow), figureLook (10b's, here a dep), apBoxFor
// (source_module_health.ap_box_for, not ported), and the others CoordSaveDeps names. dropDifferingDraftFigure of CoordSaveDeps is THIS file's dropDifferingDraftFigure.
import { apIsMeasured, apMeasureLook } from "./csf-action-status";
import { Refuse, apField, col, fplain, indicatorTrigger } from "./csf-checkin-pure";
import { needOpen, typedCheck } from "./csf-checkin-save";
import { COORD, type Viewer } from "./csf-checkin-view";
import { draftAlt, draftValues, figureSame, FIGURE_FIELDS, itemLabel, same } from "./csf-coord-draft";
import { IND_TIP, type Look } from "./csf-coord-rows";
import { type CoordRow, type CoordSaveDeps, type CoordSaveStore, type CoordTable, VALUE_COLS, abortMissing, colOf, find, finalRow, needOpenMonth, pyFloatRepr, saveItem, setSource, setState } from "./csf-coord-save";
import { type Dict, PyError, isDict, pyFloat, pyRound, pyStr, fixedHalfEven, rowKey, truthy } from "./csf-py";
import { pyIntOfText, pySplit, pyStrip } from "./csf-pytext";
import { dayText } from "./csf-review-other";
import { csfAchRound } from "./csf-score";
import type { Row } from "./csf-checkin-view";
import type { User } from "./csf-checkin-work";

const has = (d: Dict, k: string): boolean => Object.prototype.hasOwnProperty.call(d, k);
const nul = (x: unknown): unknown => (x === undefined ? null : x);
/** dict.get(key) */
const get = (d: unknown, k: string): unknown => (isDict(d) && has(d, k) ? nul(d[k]) : null);
const tab = <T>(t: Readonly<Record<string, T>>, k: string): T => {
  if (!has(t as Dict, k)) throw new PyError("KeyError", k);
  return t[k] as T;
};

/** A row of the coordinator's table as load_table (10c) hands it over: the keys piece 10e reads. */
export interface ConfirmRow extends CoordRow {
  /** the item's draft row (SELECT * of csf_report_drafts), null for none */
  draft: Row | null;
  label?: unknown;
  name?: unknown;
  alt?: unknown;
  has_value?: unknown;
  gaps?: unknown[];
  not_due?: unknown;
  remark_ai?: unknown;
  remark_saved?: unknown;
  remark_found?: unknown;
  check?: unknown;
  cat?: unknown;
  optional?: unknown;
  reason?: unknown;
  need_words?: unknown;
  clash?: unknown;
}
export interface ConfirmTable extends CoordTable { rows: ConfirmRow[] }

export interface ConfirmStore extends CoordSaveStore {
  /** SELECT values_json FROM csf_report_drafts WHERE plan_id=? AND month=? AND kind=? AND item_id=? AND state='draft'  (the one column, as S selects it) */
  draftValuesOnly(planId: unknown, month: number, kind: string, iid: unknown): Row | null;
  /** SELECT * FROM csf_report_drafts WHERE plan_id=? AND month=? AND kind=? AND item_id=? AND state='draft' */
  draftOfState(planId: unknown, month: number, kind: string, iid: unknown): Row | null;
  /** UPDATE csf_report_drafts SET values_json=?, alt_json=NULL WHERE plan_id=? AND month=? AND kind=? AND item_id=? AND state='draft' */
  setDraftValues(valuesJson: string, planId: unknown, month: number, kind: string, iid: unknown): void;
  /** UPDATE csf_report_drafts SET values_json=?, file_id=?, page=?, quote=?, check_status='ok', check_reason=?, alt_json=NULL WHERE plan_id=? AND month=? AND kind=? AND item_id=? AND state='draft' */
  setDraftPick(valuesJson: string, fileId: unknown, page: unknown, quote: unknown, reason: string, planId: unknown, month: number, kind: string, iid: unknown): void;
  /** db.in_transaction */
  inTransaction(): boolean;
  /** BEGIN IMMEDIATE */
  beginImmediate(): void;
  /** SAVEPOINT csf_confirm_one */
  savepointOne(): void;
  /** ROLLBACK TO SAVEPOINT csf_confirm_one */
  rollbackToOne(): void;
  /** RELEASE SAVEPOINT csf_confirm_one */
  releaseOne(): void;
}

export interface ConfirmDeps extends CoordSaveDeps {
  /** load_table over the confirm table (cluster A, 10c) */
  loadTable(store: CoordSaveStore, u: User | null, plan: Row, month: number, iso: string): ConfirmTable;
  /** figure_look (10b): the saved box's look; `view` is a KPI's view over the figure, `indState` an indicator's state */
  figureLook(kind: string, it: Dict, row: unknown, view: Dict | null, indState: unknown): Look;
  /** source_module_health.ap_box_for(db, item, month, fig): a target-based plan's box over the figure, or null */
  apBoxFor(store: CoordSaveStore, item: Dict, month: number, fig: unknown): { pct: number; tint: string; title: string } | null;
}

// ---- json.dumps of a nested value: ensure_ascii, separators ', ' and ': ' (a draft's values_json) ----
function pyJsonStr(s: string): string {
  let o = '"';
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    const ch = s[i]!;
    if (ch === '"') o += '\\"';
    else if (ch === "\\") o += "\\\\";
    else if (ch === "\n") o += "\\n";
    else if (ch === "\r") o += "\\r";
    else if (ch === "\t") o += "\\t";
    else if (ch === "\b") o += "\\b";
    else if (ch === "\f") o += "\\f";
    else if (c < 0x20 || c > 0x7e) o += `\\u${c.toString(16).padStart(4, "0")}`;
    else o += ch;
  }
  return `${o}"`;
}
export function pyJsonDeep(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") return pyJsonStr(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : pyFloatRepr(v);
  if (Array.isArray(v)) return `[${v.map(pyJsonDeep).join(", ")}]`;
  if (isDict(v)) return `{${Object.keys(v).map((k) => `${pyJsonStr(k)}: ${pyJsonDeep(v[k])}`).join(", ")}}`;
  throw new PyError("TypeError", "not JSON serializable");
}

// ---- the draft's figure ----
/** _drop_draft_figure: take the report's figure (and its page and line, and a second figure) out of the item's draft, keeping its other fields. Only a draft in state 'draft'. */
export function dropDraftFigure(store: ConfirmStore, planId: unknown, month: number, kind: string, iid: unknown): void {
  const dr = store.draftValuesOnly(planId, month, kind, iid);
  if (dr === null) return;
  const vals = draftValues(dr);
  let changed = false;
  for (const f of tab(FIGURE_FIELDS, kind)) {
    if (has(vals, f)) {
      delete vals[f];
      changed = true;
    }
    const src = get(vals, "_src");
    if (isDict(src) && has(src, f)) {
      delete src[f];
      changed = true;
    }
  }
  const src2 = get(vals, "_src");
  if (isDict(src2) && Object.keys(src2).length === 0) delete vals._src;
  // the same error as the source for a row without that column
  if (!changed) throw new PyError("IndexError", "No item with that key");
  store.setDraftValues(pyJsonDeep(vals), planId, month, kind, iid);
}

/** drop_differing_draft_figure: after a save, drop the draft's figure when it differs from the one now saved. */
export function dropDifferingDraftFigure(store: ConfirmStore, planId: unknown, month: number, kind: string, iid: unknown, final: Row | null): void {
  if (final === null) return;
  const dr = store.draftOfState(planId, month, kind, iid);
  if (dr === null) return;
  const vals = draftValues(dr);
  for (const f of tab(FIGURE_FIELDS, kind)) {
    if (get(vals, f) !== null && colOf(final, f) !== null && !same(colOf(final, f), vals[f])) {
      dropDraftFigure(store, planId, month, kind, iid);
      return;
    }
  }
}

/** _clash_row: the one row a clash writer works on: open month, editable, in the table, not with its owner, with a clash. */
export function clashRow(store: ConfirmStore, deps: ConfirmDeps, u: User | null, plan: Row, month: number, kind: string, iid: unknown, iso: string): ConfirmRow {
  const table = deps.loadTable(store, u, plan, month, iso);
  needOpenMonth(table);
  const r = (find(table, kind, iid) as ConfirmRow | null) ?? abortMissing();
  if (!r.item.editable) throw new Refuse("This has been sent, so it is locked.");
  if (r.dstate === "pushed") {
    throw new Refuse(`This line is still marked as asked of ${truthy(r.pushed_to_label) ? pyStr(r.pushed_to_label) : "its owner"} from before asks were removed. Reload the page and try again.`);
  }
  if (!truthy(r.clash)) throw new Refuse("There is nothing to settle for this one: the report's figure does not differ from yours.");
  return r;
}

/** keep_mine: the saved figure stays and the report's figure is dropped from the draft. */
export function keepMine(store: ConfirmStore, deps: ConfirmDeps, u: User | null, plan: Row, month: number, kind: string, iid: unknown, iso: string): void {
  clashRow(store, deps, u, plan, month, kind, iid, iso);
  dropDraftFigure(store, plan.id, month, kind, iid);
}

/** take_report: the draft's figure saved through THE writer (saveItem over only the figure), then the report stamped as its source. Returns the saved figure. */
export function takeReport(store: ConfirmStore, deps: ConfirmDeps, u: User | null, plan: Row, month: number, kind: string, iid: unknown, iso: string): unknown {
  const r = clashRow(store, deps, u, plan, month, kind, iid, iso);
  const dr = r.draft;
  const vals = draftValues(dr);
  const fld = tab(FIGURE_FIELDS, kind)[0]!;
  if (get(vals, fld) === null) throw new Refuse("There is nothing to settle for this one: the report's figure does not differ from yours.");
  saveItem(store, deps, u as User, plan, month, kind, iid, formFromDraft(kind, { [fld]: vals[fld] }), {}, iso);
  const srcAll = get(vals, "_src");
  if (truthy(srcAll) && !isDict(srcAll)) throw new PyError("AttributeError", "object has no attribute 'get'");
  const s1 = truthy(srcAll) ? get(srcAll, fld) : null;
  const sc = truthy(s1) ? (s1 as Dict) : {};
  const fid = truthy(get(sc, "file_id")) ? get(sc, "file_id") : rowKey(dr, "file_id");
  const pg = truthy(get(sc, "page")) ? get(sc, "page") : rowKey(dr, "page");
  setSource(store, kind, iid, month, "report", false, fid, pg);
  return vals[fld];
}

// ---- the preview ----
/** PREVIEW_FIELD: the figure box of each kind. */
export const PREVIEW_FIELD: Readonly<Record<string, string>> = { kpi: "actual", ap: "pct_done", ind: "reading" };

/** row_preview: what a figure box WOULD show if the typed figure were saved. WRITES NOTHING. Raises Refuse when the row cannot be saved at all. */
export function rowPreview(store: ConfirmStore, deps: ConfirmDeps, u: User, kind: string, item: Dict, month: number, form: Dict, viewer: Viewer = COORD): Dict {
  needOpen(item, kind, "this row");
  const name = kind === "ap" ? apField(item) : tab(PREVIEW_FIELD, kind);
  const typed = get(form, name);
  const f: Dict = { [name]: pyStrip(truthy(typed) ? pyStr(typed) : ""), confirm_figure: "1" };
  if (kind === "ind" && has(form, "trigger_declared")) f.trigger_declared = get(form, "trigger_declared");
  const plain: Dict = { ok: true, tint: "", ach: "", ach_tint: "", st_word: "", st_tip: "" };
  let res: Dict;
  try {
    res = typedCheck(store, deps.save, u, kind, item, month, f, viewer);
  } catch (e) {
    if (e instanceof Refuse) return plain;
    throw e;
  }
  const cols = res.cols as Dict;
  if (get(cols, name) === null) return plain;
  const row = res.row as Dict;
  let look: Look;
  if (kind === "kpi") look = deps.figureLook("kpi", item, row, res.view as Dict | null, null);
  else if (kind === "ap") look = deps.figureLook("ap", item, row, null, null);
  else look = deps.figureLook("ind", item, row, null, indicatorTrigger(item, rowKey(row, "reading"), truthy(rowKey(row, "trigger_fired")))[1]);
  let stTip = "";
  if (truthy(look.st_word)) {
    const pct = col(row, "pct_done");
    if (kind === "ind") {
      const state = indicatorTrigger(item, rowKey(row, "reading"), truthy(rowKey(row, "trigger_fired")))[1];
      stTip = has(IND_TIP as Dict, pyStr(state)) && state !== null ? IND_TIP[state]! : "";
    } else {
      const mv = apMeasureLook(item, row);
      const due = truthy(get(item, "end_on")) ? `Due ${pyStr(dayText(get(item, "end_on"), { todayMyt: deps.todayMyt }))}` : "";
      const tail = truthy(mv) ? ` · ${pyStr((mv as unknown as Dict).of)}` : pct !== null ? ` · ${fplain(pct)}% done` : "";
      stTip = [due, look.st_word + tail].filter((x) => truthy(x)).join(" · ");
    }
  }
  const out: Dict = { ok: true, tint: look.tint, ach: look.ach, ach_tint: look.ach_tint, st_word: look.st_word, st_tip: stTip };
  if (kind === "ap" && name === "actual") {
    const bx = deps.apBoxFor(store, item, month, get(cols, name));
    if (truthy(bx)) {
      const b = bx!;
      const a = csfAchRound(b.pct);
      out.box = `${a !== null ? a : pyRound(b.pct, 0)}%`;
      out.box_tint = b.tint;
      out.box_tip = b.title;
    }
  }
  return out;
}

/** preview_item: the coordinator's preview of one row's typed figure: the save's own gates, then rowPreview over the row as saved. */
export function previewItem(store: ConfirmStore, deps: ConfirmDeps, u: User | null, plan: Row, month: number, kind: string, iid: unknown, form: Dict, iso: string): Dict {
  const table = deps.loadTable(store, u, plan, month, iso);
  needOpenMonth(table);
  const r = (find(table, kind, iid) as ConfirmRow | null) ?? abortMissing();
  if (r.dstate === "pushed") {
    throw new Refuse(`This line is still marked as asked of ${truthy(r.pushed_to_label) ? pyStr(r.pushed_to_label) : "its owner"} from before asks were removed. Reload the page and try again.`);
  }
  return rowPreview(store, deps, u as User, kind, r.raw, month, form);
}

// ---- the form a draft would post ----
/** _fnum: ("%.6f" % float(v)).rstrip("0").rstrip("."). */
export function fnum(v: unknown): string {
  const x = pyFloat(v);
  let s: string;
  if (Number.isNaN(x)) s = "nan";
  else if (!Number.isFinite(x)) s = x < 0 ? "-inf" : "inf";
  else s = `${x < 0 || Object.is(x, -0) ? "-" : ""}${fixedHalfEven(Math.abs(x), 6)}`;
  return s.replace(/0+$/, "").replace(/\.+$/, "");
}

/** form_from_draft: the form a person's own save would have posted for the AI's draft. */
export function formFromDraft(kind: string, vals: Dict): Dict {
  const f: Dict = {};
  for (const c of tab(VALUE_COLS, kind)) {
    const v = get(vals, c);
    if (v === null || v === "") continue;
    f[c] = c === "actual" || c === "reforecast" || c === "pct_done" || c === "reading" ? fnum(v) : pyStr(v);
  }
  if (kind === "kpi" || kind === "ind") f.confirm_figure = "1";
  return f;
}

// ---- confirm ----
const pushedWords = (r: ConfirmRow): string => `This line is still marked as asked of ${truthy(r.pushed_to_label) ? pyStr(r.pushed_to_label) : "its owner"} from before asks were removed. Reload the page and try again.`;
const squash = (v: unknown): string => pySplit(truthy(v) ? pyStr(v) : "").join(" ");

/** confirm_item: tick or untick one item. Returns the new table state ("draft" / "confirmed"). `table` is a table the caller has just loaded. */
export function confirmItem(store: ConfirmStore, deps: ConfirmDeps, u: User, plan: Row, month: number, kind: string, iid: unknown, on: unknown, iso: string, table0: ConfirmTable | null = null): string {
  let table = table0 ?? deps.loadTable(store, u, plan, month, iso);
  needOpenMonth(table);
  let r = (find(table, kind, iid) as ConfirmRow | null) ?? abortMissing();
  const it = r.item;
  if (!it.editable) throw new Refuse("This has been sent, so it is locked.");
  if (r.dstate === "pushed") throw new Refuse(pushedWords(r));
  if (!truthy(on)) {
    if (r.dstate === "confirmed" || r.dstate === "owner_done") setState(store, plan.id, month, kind, iid, "draft", { confirmed_by: null, confirmed_at: null, owner_done_at: null });
    return "draft";
  }
  if (truthy(r.alt)) throw new Refuse("The report gives two figures for this one: pick the right one first.");
  const dr = r.draft;
  let vals = draftValues(dr);
  const ndRemark = truthy(r.not_due) && !truthy(r.has_value);
  if (ndRemark && !(truthy(r.remark_ai) || truthy(r.remark_saved))) throw new Refuse(`${pyStr(r.not_due)}. Nothing to confirm: a line not due this month needs nothing.`);
  if (truthy(r.drafted) && !(ndRemark && truthy(r.remark_saved))) {
    if (ndRemark) vals = { explanation: get(vals, "explanation") };
    saveItem(store, deps, u, plan, month, kind, iid, formFromDraft(kind, vals), {}, iso);
    table = deps.loadTable(store, u, plan, month, iso);
    r = (find(table, kind, iid) as ConfirmRow | null) ?? abortMissing();
    vals = draftValues(dr);
  }
  if (ndRemark) {
    if (!truthy(r.remark_saved)) throw new Refuse("The remark was not saved. Type it in the row, or try again.");
    setState(store, plan.id, month, kind, iid, "confirmed", { confirmed_by: u.id, confirmed_at: "@now" });
    const final = finalRow(store, kind, iid, month);
    if (dr !== null && truthy(rowKey(dr, "file_id")) && squash(colOf(final, "explanation")) === squash(get(vals, "explanation"))) {
      setSource(store, kind, iid, month, "report", true, rowKey(dr, "file_id"), rowKey(dr, "page"));
    } else setSource(store, kind, iid, month, "coordinator", true);
    return "confirmed";
  }
  if (!truthy(r.has_value)) {
    throw new Refuse(`Nothing is in yet: fill in the ${kind === "kpi" ? "figure" : kind === "ap" ? (apIsMeasured(r.item) ? "figure to date" : "percentage done") : "reading"} first.`);
  }
  if (truthy(r.gaps)) throw new Refuse(`Not confirmed yet: ${(r.gaps as unknown[]).map(pyStr).join("; ")}.`);
  setState(store, plan.id, month, kind, iid, "confirmed", { confirmed_by: u.id, confirmed_at: "@now" });
  const final = finalRow(store, kind, iid, month);
  if (dr !== null && truthy(rowKey(dr, "file_id")) && figureSame(kind, final, vals)) setSource(store, kind, iid, month, "report", true, rowKey(dr, "file_id"), rowKey(dr, "page"));
  else setSource(store, kind, iid, month, "coordinator", true);
  return "confirmed";
}

/** confirm_all_found: confirm every found item that is only waiting for its tick, each through confirmItem in its own savepoint. Returns {confirmed: [labels], skipped: [[label, why]]}. */
export function confirmAllFound(store: ConfirmStore, deps: ConfirmDeps, u: User, plan: Row, month: number, iso: string): { confirmed: string[]; skipped: Array<[string, string]> } {
  const table = deps.loadTable(store, u, plan, month, iso);
  needOpenMonth(table);
  const todo: ConfirmRow[] = [];
  const skipped: Array<[string, string]> = [];
  for (const r of table.rows) {
    if (r.dstate !== "draft" || r.check !== "ok" || !r.item.editable || (truthy(r.optional) && !truthy(r.remark_found))) continue;
    if (r.cat === "" || truthy(r.remark_found)) todo.push(r);
    else {
      const need = truthy(r.need_words) ? `still needs ${Array.from(pyStr(r.need_words)).slice("Still needed: ".length).join("")}` : "";
      const gaps = (r.gaps ?? []).map(pyStr).join("; ");
      const why = [r.reason, need, gaps, "it needs a look first"].find((x) => truthy(x));
      skipped.push([itemLabel(r as unknown as Row), pyStr(why)]);
    }
  }
  if (!store.inTransaction()) store.beginImmediate();
  const done: string[] = [];
  for (const r of todo) {
    store.savepointOne();
    try {
      try {
        confirmItem(store, deps, u, plan, month, r.kind, r.id, true, iso, table);
        done.push(itemLabel(r as unknown as Row));
      } catch (e) {
        if (!(e instanceof Refuse)) throw e;
        store.rollbackToOne();
        skipped.push([itemLabel(r as unknown as Row), e.message]);
      }
    } finally {
      store.releaseOne();
    }
  }
  return { confirmed: done, skipped };
}

/** confirm_all_words: the one flash line of a Confirm all. */
export function confirmAllWords(res: { confirmed: unknown[]; skipped: Array<[string, string]> }): string {
  const n = res.confirmed.length;
  let head = n ? `Confirmed ${n} item${n === 1 ? "" : "s"}.` : "Nothing was waiting for its tick.";
  if (res.skipped.length) head += ` Not confirmed: ${res.skipped.map(([lab, why]) => `${lab} (${why.replace(/\.+$/, "")})`).join("; ")}.`;
  return head;
}

/** int(x) as Python does it for the values pick_figure is handed. */
function pyInt(x: unknown): number {
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "number") {
    if (Number.isNaN(x)) throw new PyError("ValueError", "cannot convert float NaN to integer");
    if (!Number.isFinite(x)) throw new PyError("OverflowError", "cannot convert float infinity to integer");
    return Math.trunc(x);
  }
  if (typeof x === "string") return pyIntOfText(x);
  throw new PyError("TypeError", "int() argument must be a string or a real number");
}

/** pick_figure: choose between the two figures the report gave for one item (only a draft). Nothing final is written. Returns the chosen figure. */
export function pickFigure(store: ConfirmStore, deps: ConfirmDeps, u: User | null, plan: Row, month: number, kind: string, iid: unknown, which: unknown, iso: string): unknown {
  const table = deps.loadTable(store, u, plan, month, iso);
  needOpenMonth(table);
  const r = (find(table, kind, iid) as ConfirmRow | null) ?? abortMissing();
  if (!r.item.editable) throw new Refuse("This has been sent, so it is locked.");
  if (truthy(r.not_due)) throw new Refuse(`${pyStr(r.not_due)}. A line not due this month needs nothing, so there is nothing to pick.`);
  if (r.dstate !== "draft" || !truthy(r.alt)) throw new Refuse("There is nothing to pick for this one.");
  let cand: Dict;
  try {
    const k = pyInt(which);
    const alt = draftAlt(r.draft);
    if (alt === null) throw new PyError("TypeError", "'NoneType' object is not subscriptable");
    const cands = alt.cands as unknown[];
    const c = cands[k < 0 ? cands.length + k : k];
    if (c === undefined || k < -cands.length) throw new PyError("IndexError", "list index out of range");
    cand = c as Dict;
  } catch (e) {
    if (e instanceof PyError && (e.pyClass === "TypeError" || e.pyClass === "ValueError" || e.pyClass === "IndexError" || e.pyClass === "KeyError")) throw new Refuse("Pick one of the two figures.");
    throw e;
  }
  const alt2 = draftAlt(r.draft) as Dict;
  const field = truthy(get(alt2, "field")) ? (get(alt2, "field") as string) : tab(FIGURE_FIELDS, kind)[0]!;
  const vals = draftValues(r.draft);
  vals[field] = get(cand, "value");
  const srcRec = { file_id: get(cand, "file_id"), page: get(cand, "page"), quote: get(cand, "quote") };
  if (has(vals, "_src")) {
    const s = vals._src;
    if (!isDict(s)) throw new PyError("TypeError", "object does not support item assignment");
    s[field] = srcRec;
  } else vals._src = { [field]: srcRec };
  store.setDraftPick(pyJsonDeep(vals), get(cand, "file_id"), get(cand, "page"), get(cand, "quote"), "You picked this figure of the two the report gave.", plan.id, month, kind, iid);
  return get(cand, "value");
}

/** ask_ref: the short name of an item, as the table shows it: 'KPI 1.2', 'AP 2.1.1' (an action plan with no number reads 'AP'). */
export function askRef(r: Dict): string {
  if (r.kind === "kpi") return `KPI ${pyStr(rowKey(r, "label"))}`;
  const lab = pyStr(truthy(rowKey(r, "label")) ? rowKey(r, "label") : "AP");
  return lab.toUpperCase().startsWith("AP") ? lab : `AP ${lab}`;
}
