// OneHR CSF port, C4c piece 10d: the coordinator's item save and the owner's input (cluster D of source_module_coord).
// Source: OneHR @ rev-a, source_module_coord: _now_sql 100, _set_state 112, _final_row 135, _set_source 140, _REMARK_FIELD 339, _col_of 356, _find 1166,
// _need_open_month 1173, save_item 1184, OI_ROLE .. AUDIT_FIELD 1243-1245, oi_values 1248, oi_row 1259, oi_rows 1265, oi_main_owner 1270, oi_mode 1279, oi_gate 1284,
// _oi_fields 1306, _oi_label 1315, audit_step 1323, save_owner_input 1331, _line_boxes 1359, _norm_box 1372, oi_after_coord_save 1384, oi_view 1412, line_last_save 1432,
// Stale 1442, line_stamp 1453, line_stale_check 1458, oi_time_words 1494, _part_figures 1542, _file_ids 1680, _abort_missing 1687, _myt_stamp 2057.
// Rules kept from S: the coordinator saves a table row through THE check-in writers (saveKpi / saveAp / saveInd, called, never mocked); a changed figure un-confirms the row and takes
// off its source and the BU CEO's tag; the owner's input is stored apart from the line (csf_owner_inputs) and never reaches a score, a colour, a report or an agent; every saved
// step goes in csf_checkin_audit once (auditStep); a stale save (someone else saved the line after the drawer opened) is refused with who and when. Every write is one store call;
// the SQL S runs is written beside each method. The caller commits (and rolls back on a Refuse).
// Seams (CoordSaveDeps; other C4c pieces own them, so the test scripts them): load_table (cluster A, 10c: the unit's table), drop_differing_draft_figure (cluster E, 10e),
// A.is_admin and the MYT day (A._today_myt), and the check-in's own seams (SaveDeps: the AI screen and the evidence-file writer).
// Also here because cluster D cannot run without them (the other clusters' pieces dedupe later): finalRow, setState, setSource, partFigures, fileIds, find, abortMissing, colOf,
// mytStamp, oiTimeWords. 10c imports setState / setSource / finalRow from here.
import { MONTH_NAMES, Refuse, apField, col, fplain, fplainCommas } from "./csf-checkin-pure";
import { type CheckinSaveStore, type FileResult, type SaveDeps, type Upload, kpiCols, apCols, saveAp, saveInd, saveKpi } from "./csf-checkin-save";
import type { Row } from "./csf-checkin-view";
import { type User, coordModeUnits, evidenceFiles, unitKey } from "./csf-checkin-work";
import { type Dict, PyDate, PyError, floatOfText, isDict, pyStr, rowKey, truthy } from "./csf-py";
import { asciiDigits, pySplit, pyStrip } from "./csf-pytext";

// ---- the shared small pieces ----
/** _FINAL: a kind's final table and its item column. */
export const FINAL: Readonly<Record<string, readonly [string, string]>> = {
  kpi: ["csf_months", "kpi_id"], ap: ["csf_action_updates", "action_id"], ind: ["csf_indicator_readings", "indicator_id"],
};
/** _VALUE_COLS: the columns save_item compares before and after. */
export const VALUE_COLS: Readonly<Record<string, readonly string[]>> = { kpi: ["actual", "explanation"], ap: ["pct_done", "note"], ind: ["reading", "trigger_fired", "response_taken"] };
/** _REMARK_FIELD: the row's remark box (an indicator has none). */
export const REMARK_FIELD: Readonly<Record<string, string>> = { kpi: "explanation", ap: "note" };
export const OI_ROLE: Readonly<Record<string, string>> = { kpi: "kpi_owner", ap: "ap_owner" };
export const OI_OWNER_COL: Readonly<Record<string, readonly [string, string]>> = { kpi: ["csf_kpis", "owner_user_id"], ap: ["csf_actions", "owner_user_id"] };
export const AUDIT_FIELD: Readonly<Record<string, string>> = { actual: "result", pct_done: "result", explanation: "remark", note: "remark" };

const has = (d: Dict, k: string): boolean => Object.prototype.hasOwnProperty.call(d, k);

/** `kind in FINAL` then FINAL[kind]: a KeyError for an unknown kind. */
function finalOf(kind: string): readonly [string, string] {
  const f = has(FINAL as Dict, kind) ? FINAL[kind] : undefined;
  if (f === undefined) throw new PyError("KeyError", JSON.stringify(kind));
  return f;
}

/** The unit's table as load_table (10c) hands it over: the month's period and one row per item. */
export interface CoordRow {
  kind: string;
  id: number;
  /** the item as the check-in's writers take it (a drafted row's overlay is never handed to a writer) */
  raw: Dict;
  dstate: string;
  drafted?: boolean;
  pushed_to_label?: string | null;
  item: { window: string; editable: boolean; row: Dict | null };
}
export interface CoordTable { period: Row | null; rows: CoordRow[] }

export interface CoordSaveStore extends CheckinSaveStore {
  /** SELECT * FROM <table> WHERE <item column>=? AND month=?  (table and column from FINAL[kind]) */
  finalRow(kind: string, iid: unknown, month: number): Row | null;
  /** INSERT INTO csf_report_drafts(plan_id, month, kind, item_id, <names>) VALUES (?,?,?,?, <?, or datetime('now') for the value "@now">) ON CONFLICT(plan_id, month, kind, item_id)
   * DO UPDATE SET <n>=excluded.<n>...   `sets` is {state, ...cols} in order. */
  upsertDraftState(planId: unknown, month: number, kind: string, iid: unknown, sets: Dict): void;
  /** UPDATE <t> SET source_file_id=CASE WHEN source IS NULL THEN ? ELSE source_file_id END, source_page=CASE WHEN source IS NULL THEN ? ELSE source_page END,
   * source=COALESCE(source, ?) WHERE <col>=? AND month=? */
  fillSource(kind: string, iid: unknown, month: number, source: unknown, fileId: unknown, page: unknown): void;
  /** UPDATE <t> SET source='owner' WHERE <col>=? AND month=? */
  stampOwnerSource(kind: string, iid: unknown, month: number): void;
  /** UPDATE <t> SET source=?, source_file_id=?, source_page=? WHERE <col>=? AND month=? */
  setSourceCols(kind: string, iid: unknown, month: number, source: unknown, fileId: unknown, page: unknown): void;
  /** UPDATE <t> SET source_evidence_id=NULL WHERE <col>=? AND month=?   (kpi and ap only) */
  clearSourceEvidence(kind: string, iid: unknown, month: number): void;
  /** UPDATE <t> SET ceo_saved_at=NULL, ceo_saved_by=NULL, ceo_was=NULL WHERE id=? AND ceo_saved_at IS NOT NULL */
  clearCeoSaved(kind: string, rowId: unknown): void;
  /** SELECT m.kpi_id, m.actual FROM csf_months m JOIN csf_kpis_live p ON p.id=m.kpi_id WHERE p.parent_kpi_id=? AND p.part_role IS NOT NULL AND m.month=?  (query order) */
  partFigureRows(kpiId: unknown, month: number): Row[];
  /** SELECT * FROM csf_owner_inputs WHERE kind=? AND item_id=? AND month=? */
  ownerInput(kind: string, iid: unknown, month: number): Row | null;
  /** SELECT * FROM csf_owner_inputs WHERE plan_id=? AND month=?  (query order) */
  ownerInputs(planId: unknown, month: number): Row[];
  /** SELECT <owner_user_id> FROM <csf_kpis_live | csf_actions_live> WHERE id=? AND plan_id=?  (null for no row) */
  mainOwnerId(kind: string, iid: unknown, planId: unknown): unknown;
  /** SELECT name, sort FROM csf_kpis_live WHERE id=?  (a KPI or one of its parts; null for none) */
  kpiNameSort(id: number): Row | null;
  /** INSERT INTO csf_checkin_audit(plan_id, kind, item_id, month, actor_id, role, step, field, old_val, new_val) VALUES (?,?,?,?,?,?,?,?,?,?)  (at: its default, datetime('now')) */
  insertAudit(planId: unknown, kind: string, iid: unknown, month: number, actorId: unknown, role: string, step: string, field: string, oldVal: string | null, newVal: string | null): void;
  /** INSERT INTO csf_owner_inputs(plan_id, kind, item_id, month, user_id, values_json, saved_at) VALUES (?,?,?,?,?,?, datetime('now')) ON CONFLICT(kind, item_id, month) DO UPDATE SET
   * plan_id=excluded.plan_id, user_id=excluded.user_id, values_json=excluded.values_json, saved_at=excluded.saved_at, coord_use=NULL, coord_fig=NULL, coord_at=NULL, applied_at=NULL, coord_by=NULL */
  upsertOwnerInput(planId: unknown, kind: string, iid: unknown, month: number, userId: unknown, valuesJson: string): void;
  /** UPDATE csf_owner_inputs SET applied_at=datetime('now') WHERE id=? */
  markApplied(id: unknown): void;
  /** UPDATE csf_owner_inputs SET coord_use=?, coord_fig=?, coord_at=datetime('now'), coord_by=? WHERE id=? */
  setCoordUse(id: unknown, use: string, fig: string, userId: unknown): void;
  /** SELECT u.full_name, a.at FROM csf_checkin_audit a LEFT JOIN users u ON u.id=a.actor_id WHERE a.plan_id=? AND a.month=? AND a.kind=? AND a.item_id=? AND a.step<>'owner_input'
   * ORDER BY a.id DESC LIMIT 1 */
  lastSaveRow(planId: unknown, kind: string, iid: unknown, month: number): { full_name: unknown; at: unknown } | null;
  /** SELECT u.full_name, a.role, a.at FROM csf_checkin_audit a LEFT JOIN users u ON u.id=a.actor_id WHERE a.plan_id=? AND a.month=? AND a.kind=? AND a.item_id=?
   * AND a.step<>'owner_input' AND a.at>=? AND (a.actor_id IS NULL OR a.actor_id<>?) ORDER BY a.id DESC LIMIT 1 */
  staleRow(planId: unknown, kind: string, iid: unknown, month: number, opened: string, uid: unknown): { full_name: unknown; role: unknown; at: unknown } | null;
  /** SELECT datetime('now') */
  nowStamp(): string;
}

export interface CoordSaveDeps {
  /** the check-in's seams (the AI screen, the evidence-file I/O, the evidence stamp, MONTHLY_INDICATORS) */
  save: SaveDeps;
  /** A.is_admin(u) */
  isAdmin(u: User): boolean;
  /** A._today_myt(): today's MYT day (the HR date owner) */
  todayMyt(): PyDate;
  /** load_table(db, u, plan, month, iso) (cluster A, 10c) */
  loadTable(store: CoordSaveStore, u: User | null, plan: Row, month: number, iso: string): CoordTable;
  /** drop_differing_draft_figure(db, plan_id, month, kind, iid, final) (cluster E, 10e) */
  dropDifferingDraftFigure(store: CoordSaveStore, planId: unknown, month: number, kind: string, iid: unknown, final: Row | null): void;
}

// ---- Python's own text and number forms ----
/** repr(float(x)): the shortest text that reads back, in Python's layout. */
export function pyFloatRepr(x: number): string {
  if (Number.isNaN(x)) return "nan";
  if (x === Infinity) return "inf";
  if (x === -Infinity) return "-inf";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const sign = x < 0 ? "-" : "";
  const [mant, exp] = Math.abs(x).toExponential().split("e") as [string, string];
  const digits = mant.replace(".", "");
  const decpt = Number(exp) + 1;
  if (decpt <= -4 || decpt > 16) {
    const e = decpt - 1;
    const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    return `${sign}${m}e${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`;
  }
  if (decpt <= 0) return `${sign}0.${"0".repeat(-decpt)}${digits}`;
  if (decpt >= digits.length) return `${sign}${digits}${"0".repeat(decpt - digits.length)}.0`;
  return `${sign}${digits.slice(0, decpt)}.${digits.slice(decpt)}`;
}

/** json.dumps of a flat dict (ensure_ascii, separators ', ' and ': '): the text csf_owner_inputs.values_json holds. */
export function pyJsonDumps(d: Dict): string {
  const str = (s: string): string => {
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
  };
  const val = (v: unknown): string => {
    if (v === null || v === undefined) return "null";
    if (typeof v === "string") return str(v);
    if (typeof v === "boolean") return v ? "true" : "false";
    if (typeof v === "number") return Number.isInteger(v) ? String(v) : pyFloatRepr(v);
    throw new PyError("TypeError", "not JSON serializable");
  };
  return `{${Object.keys(d).map((k) => `${str(k)}: ${val(d[k])}`).join(", ")}}`;
}

// ---- time: a stored UTC time as MYT text and words ----
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// strptime "%Y-%m-%d %H:%M:%S" read whole: the day field also takes " 1".."9", and Python's \d is any Unicode decimal digit
const STAMP = /^(\p{Nd}{4})-(1[0-2]|0[1-9]|[1-9])-(3[0-1]|[1-2]\p{Nd}|0[1-9]|[1-9]| [1-9])\s+(2[0-3]|[0-1]\p{Nd}|\p{Nd}):([0-5]\p{Nd}|\p{Nd}):(6[0-1]|[0-5]\p{Nd}|\p{Nd})$/u;
const p2 = (n: number): string => String(n).padStart(2, "0");

/** _myt_stamp: a stored UTC time as MYT text 'YYYY-MM-DD HH:MM', or null. */
export function mytStamp(utcText: unknown): string | null {
  const t = pyStrip(pyStr(utcText)).replaceAll("T", " ");
  const m0 = STAMP.exec(Array.from(t).slice(0, 19).join(""));
  if (!m0) return null;
  const m = m0.map((x) => asciiDigits(x));
  if (Number(m[6]) > 59) return null;
  let day: PyDate;
  try {
    day = new PyDate(Number(m[1]), Number(m[2]), Number(String(m[3]).trim()));
  } catch (e) {
    if (e instanceof PyError && e.pyClass === "ValueError") return null;
    throw e;
  }
  let h = Number(m[4]) + 8;
  if (h >= 24) {
    h -= 24;
    if (day.y === 9999 && day.m === 12 && day.d === 31) throw new PyError("OverflowError", "date value out of range");
    day = day.addDays(1);
  }
  return `${day.isoformat()} ${p2(h)}:${p2(Number(m[5]))}`;
}

/** oi_time_words: '2:40 pm' (MYT) for a stored UTC time today, '27 Nov, 2:40 pm' on an earlier day; '' when it can't be read. */
export function oiTimeWords(deps: Pick<CoordSaveDeps, "todayMyt">, utcText: unknown): string {
  const st = mytStamp(utcText);
  if (!st) return "";
  const g = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)$/.exec(st)!;
  const [y, mo, d, h, mi] = [Number(g[1]), Number(g[2]), Number(g[3]), Number(g[4]), g[5]!];
  const hm = `${h % 12 === 0 ? 12 : h % 12}:${mi} ${h < 12 ? "am" : "pm"}`;
  const today = deps.todayMyt();
  return today.y === y && today.m === mo && today.d === d ? hm : `${d} ${MONTHS[mo - 1]}, ${hm}`;
}

// ---- the final row, the table state, the source stamp ----
/** _final_row */
export function finalRow(store: CoordSaveStore, kind: string, iid: unknown, month: number): Row | null {
  finalOf(kind);
  return store.finalRow(kind, iid, month);
}

/** _set_state: write one item's table state, whatever it was (a missing row is made). `cols` are the row's other columns; the string '@now' is the database's UTC time. */
export function setState(store: CoordSaveStore, planId: unknown, month: number, kind: string, iid: unknown, state: string, cols: Dict = {}): void {
  store.upsertDraftState(planId, month, kind, iid, { state, ...cols });
}

/** _set_source: stamp where the final row's figure came from. keep=true only fills a row that has none yet; keep=false sets it (null clears it with its file and page). */
export function setSource(store: CoordSaveStore, kind: string, iid: unknown, month: number, source: unknown, keep = false, fileId: unknown = null, page: unknown = null): void {
  finalOf(kind);
  if (keep) store.fillSource(kind, iid, month, source, fileId, page);
  else if (source === "owner") store.stampOwnerSource(kind, iid, month);
  else {
    store.setSourceCols(kind, iid, month, source, fileId, page);
    if (kind === "kpi" || kind === "ap") store.clearSourceEvidence(kind, iid, month);
  }
}

/** _col_of: row[c], null for a missing key or index (the source catches KeyError and IndexError). A string row is indexed by character. */
export function colOf(row: unknown, c: unknown): unknown {
  if (Array.isArray(row) || typeof row === "string") {
    if (typeof c !== "number" || !Number.isInteger(c)) throw new PyError("TypeError", "indices must be integers");
    const xs = Array.isArray(row) ? row : Array.from(row);
    const v = xs[c < 0 ? xs.length + c : c];
    return v === undefined ? null : v;
  }
  if (!isDict(row)) throw new PyError("TypeError", "'NoneType' object is not subscriptable");
  return typeof c === "string" && has(row, c) && row[c] !== undefined ? row[c] : null;
}

/** _part_figures: {part id: figure} of a KPI's parts for the month ({} for none). */
export function partFigures(store: CoordSaveStore, kid: unknown, month: number): Map<number, unknown> {
  return new Map(store.partFigureRows(kid, month).map((r) => [r.kpi_id as number, r.actual] as [number, unknown]));
}

/** _file_ids: the ids of a month row's evidence files, in the order added (empty when the row does not exist yet). */
export function fileIds(store: CoordSaveStore, kind: string, row: Row | null): unknown[] {
  if (row === null) return [];
  return (evidenceFiles(store, kind, [row.id])[String(row.id)] ?? []).map((f) => f.id);
}

/** _find */
export function find(table: CoordTable, kind: string, iid: unknown): CoordRow | null {
  for (const r of table.rows) if (r.kind === kind && r.id === iid) return r;
  return null;
}

/** _abort_missing */
export function abortMissing(): never {
  throw new Refuse("That item is not in this month's table.");
}

/** _need_open_month */
export function needOpenMonth(table: CoordTable): void {
  if (table.period === null) throw new Refuse("That month is not in the calendar.");
  const wins = new Set(table.rows.map((r) => r.item.window));
  if (wins.has("approved")) throw new Refuse("This month is approved, so it is read-only.");
  if (wins.has("upcoming")) throw new Refuse("This month is not open yet.");
}

// ---- audit ----
/** audit_step: ONE writer of csf_checkin_audit: a saved step, never edited. Values as shown (text). */
export function auditStep(store: CoordSaveStore, planId: unknown, kind: string, iid: unknown, month: number, actorId: unknown, role: string, step: string,
  field: unknown = "", old: unknown = null, nw: unknown = null): void {
  const t = (v: unknown): string | null => (v === null || v === undefined ? null : pyStr(v));
  store.insertAudit(planId, kind, iid, month, actorId, role, step, truthy(field) ? pyStr(field) : "", t(old), t(nw));
}

// ---- owner input ----
/** oi_values: an owner input's boxes ({form name: typed text}), {} for none or a broken row. */
export function oiValues(row: Row | null): Dict {
  if (row === null) return {};
  let v: unknown;
  try {
    v = JSON.parse(truthy(row.values_json) ? pyStr(row.values_json) : "{}");
  } catch {
    return {};
  }
  return isDict(v) ? { ...v } : {};
}

/** oi_row */
export function oiRow(store: CoordSaveStore, kind: string, iid: unknown, month: number): Row | null {
  if (!has(OI_ROLE as Dict, kind)) return null;
  return store.ownerInput(kind, iid, month);
}

/** The key of a line in oiRows. */
export const oiKey = (kind: unknown, id: unknown): string => JSON.stringify([kind, id]);

/** oi_rows: {(kind, item_id): row} of a unit's month: ONE read. */
export function oiRows(store: CoordSaveStore, planId: unknown, month: number): Map<string, Row> {
  return new Map(store.ownerInputs(planId, month).map((r) => [oiKey(r.kind, r.item_id), r] as [string, Row]));
}

/** oi_main_owner: the line's main owner's user id (owner_user_id), or null. */
export function oiMainOwner(store: CoordSaveStore, plan: Row, kind: string, iid: unknown): unknown {
  if (!has(OI_OWNER_COL as Dict, kind)) return null;
  const v = store.mainOwnerId(kind, iid, plan.id);
  return v === undefined ? null : v;
}

/** oi_mode: true when the plan's unit has a CSF coordinator (the owner gives input; the coordinator owns the line). */
export function oiMode(store: CoordSaveStore, plan: Row): boolean {
  return coordModeUnits(store).has(unitKey(plan.business_group, plan.company));
}

/** oi_gate: THE gate of an owner's input (the drawer's form and its save). Returns the table row; raises Refuse with the words to show. */
export function oiGate(store: CoordSaveStore, deps: CoordSaveDeps, u: User | null, plan: Row, month: number, kind: string, iid: unknown, iso: string): CoordRow {
  if (u === null || deps.isAdmin(u)) throw new Refuse("Only the line's owner gives their input here.");
  if (!has(OI_ROLE as Dict, kind)) throw new Refuse("Only a KPI or an action plan takes an owner's input.");
  if (!oiMode(store, plan)) throw new Refuse("This unit has no CSF coordinator: save the line itself.");
  if (oiMainOwner(store, plan, kind, iid) !== u.id) throw new Refuse("Only the line's owner gives the input.");
  const table = deps.loadTable(store, u, plan, month, iso);
  needOpenMonth(table);
  const r = find(table, kind, iid);
  if (r === null) throw new Refuse("That line is not in this month.");
  if (!r.item.editable) {
    const name = MONTH_NAMES[month - 1];
    if (name === undefined) throw new PyError("IndexError", "tuple index out of range");
    throw new Refuse(`This line is locked for ${name}.`);
  }
  return r;
}

/** _oi_fields: the box names an owner's input keeps, as the drawer posts them. */
export function oiFields(kind: string, it: unknown, form: Dict): string[] {
  const names = kind === "kpi" ? ["actual", "explanation", ...Object.keys(form).filter((n) => n.startsWith("part_"))] : [apField(it), "note"];
  return names.filter((n) => has(form, n));
}

/** _oi_label: the audit's word for a box: result / remark, or a part's own name. */
export function oiLabel(store: CoordSaveStore, name: string): string {
  const tail = name.slice(5);
  if (name.startsWith("part_") && /^\p{Nd}+$/u.test(tail)) {
    const r = store.kpiNameSort(Number(asciiDigits(tail)));
    return `part: ${r !== null ? pyStr(r.name) : tail}`;
  }
  return has(AUDIT_FIELD as Dict, name) ? AUDIT_FIELD[name]! : name;
}

/** Python == of two stored values (numbers, booleans as numbers, text, null, lists, dicts, maps). */
export function pyEq(a: unknown, b: unknown): boolean {
  const x = a === undefined ? null : a;
  const y = b === undefined ? null : b;
  const num = (v: unknown): number | null => (typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : null);
  if (num(x) !== null && num(y) !== null) return num(x) === num(y);
  if (x === y) return true;
  if (Array.isArray(x) && Array.isArray(y)) return x.length === y.length && x.every((v, i) => pyEq(v, y[i]));
  if (x instanceof Map && y instanceof Map) return x.size === y.size && [...x].every(([k, v]) => y.has(k) && pyEq(v, y.get(k)));
  if (isDict(x) && isDict(y) && !(x instanceof Map) && !(y instanceof Map)) {
    const kx = Object.keys(x);
    return kx.length === Object.keys(y).length && kx.every((k) => has(y, k) && pyEq(x[k], y[k]));
  }
  return false;
}

/** save_owner_input: save the main owner's input for one line (the drawer's Save): checked by the line's own validation, stored as typed in csf_owner_inputs, never on the line. */
export function saveOwnerInput(store: CoordSaveStore, deps: CoordSaveDeps, u: User, plan: Row, month: number, kind: string, iid: unknown, form: Dict, iso: string): Dict {
  const r = oiGate(store, deps, u, plan, month, kind, iid, iso);
  const it = r.raw;
  if (kind === "kpi") kpiCols(store, deps.save, u, it, month, form);
  else apCols(deps.save, form, it);
  const names = oiFields(kind, it, form);
  const before = oiRow(store, kind, iid, month);
  const old = oiValues(before);
  const nw: Dict = { ...old };
  for (const n of names) nw[n] = pyStrip(truthy(form[n]) ? pyStr(form[n]) : "");
  if (before !== null && pyEq(nw, old)) return { changed: false, saved_at: before.saved_at };
  store.upsertOwnerInput(plan.id, kind, iid, month, u.id, pyJsonDumps(nw));
  const keys = [...new Set([...Object.keys(nw), ...Object.keys(old)])].sort();
  for (const n of keys) {
    const o = truthy(old[n]) ? old[n] : "";
    const v = truthy(nw[n]) ? nw[n] : "";
    if (!pyEq(o, v)) auditStep(store, plan.id, kind, iid, month, u.id, OI_ROLE[kind]!, "owner_input", oiLabel(store, n), truthy(old[n]) ? old[n] : null, truthy(nw[n]) ? nw[n] : null);
  }
  return { changed: true, saved_at: oiRow(store, kind, iid, month)!.saved_at };
}

/** _line_boxes: the line's saved boxes as the drawer shows them, by form name: {name: text} (figure grouped, remark as saved, each part's figure). */
export function lineBoxes(store: CoordSaveStore, kind: string, it: unknown, iid: unknown, month: number): Record<string, string> {
  const row = finalRow(store, kind, iid, month);
  if (kind === "kpi") {
    const out: Record<string, string> = {
      actual: row !== null ? fplainCommas(col(row, "actual")) : "",
      explanation: row !== null ? pyStr(truthy(col(row, "explanation")) ? col(row, "explanation") : "") : "",
    };
    for (const [pid, fig] of partFigures(store, iid, month)) out[`part_${pid}`] = fig !== null && fig !== undefined ? fplainCommas(fig) : "";
    return out;
  }
  const fld = apField(it);
  const v = row !== null ? col(row, fld) : null;
  return {
    [fld]: v !== null && v !== undefined ? (fld === "actual" ? fplainCommas(v) : fplain(v)) : "",
    note: row !== null ? pyStr(truthy(col(row, "note")) ? col(row, "note") : "") : "",
  };
}

/** _norm_box: a box's text for comparing an owner's input with the line: a figure without its separators and trailing zeros, a remark trimmed. */
export function normBox(name: string, v: unknown): string {
  let t = pyStrip(truthy(v) ? pyStr(v) : "");
  if (name === "explanation" || name === "note") return pySplit(t).join(" ");
  t = t.replaceAll(",", "");
  if (!t) return "";
  try {
    return pyFloatRepr(floatOfText(asciiDigits(t)));
  } catch (e) {
    if (e instanceof PyError && e.pyClass === "ValueError") return t;
    throw e;
  }
}

const orNull = (v: unknown): string | null => (truthy(v) ? pyStr(v) : null);

/** oi_after_coord_save: after the coordinator's save of a line (saveItem): the audit rows of each box that changed (step 'apply' when the save carries the owner's input the
 * drawer's Apply put in, else 'coordinator_save'; 'ceo_save' under role 'bu_ceo'), and what the save did with the owner's input: 'used', 'changed' (Applied, then changed), 'own'. */
export function oiAfterCoordSave(store: CoordSaveStore, u: User, plan: Row, month: number, kind: string, iid: unknown, it: unknown, form: Dict, beforeBoxes: Record<string, string>,
  role = "coordinator"): void {
  if (!has(OI_ROLE as Dict, kind)) return;
  const after = lineBoxes(store, kind, it, iid, month);
  const oi = oiRow(store, kind, iid, month);
  const applied = oi !== null && (truthy(form.oi_applied) ? pyStr(form.oi_applied) : "") === oi.saved_at;
  const step = role === "bu_ceo" ? "ceo_save" : applied ? "apply" : "coordinator_save";
  for (const n of [...new Set([...Object.keys(after), ...Object.keys(beforeBoxes)])].sort()) {
    if (normBox(n, beforeBoxes[n]) !== normBox(n, after[n])) auditStep(store, plan.id, kind, iid, month, u.id, role, step, oiLabel(store, n), orNull(beforeBoxes[n]), orNull(after[n]));
  }
  if (oi === null) return;
  const vals = oiValues(oi);
  if (applied) store.markApplied(oi.id);
  const same = Object.keys(vals).every((n) => normBox(n, vals[n]) === normBox(n, after[n]));
  const use = same ? "used" : applied || truthy(oi.applied_at) ? "changed" : "own";
  const figName = kind === "kpi" ? "actual" : apField(it);
  let fig = after[figName] ?? "";
  if (kind === "kpi" && !fig && Object.keys(after).some((n) => n.startsWith("part_"))) {
    fig = Object.keys(after).sort().filter((n) => n.startsWith("part_") && after[n]).map((n) => after[n]).join(", ");
  }
  store.setCoordUse(oi.id, use, fig, u.id);
}

/** oi_view: the coordinator's drawer's read of the owner's input: null for no input. A GET: it writes nothing. */
export function oiView(store: CoordSaveStore, deps: Pick<CoordSaveDeps, "todayMyt">, plan: Row, month: number, kind: string, iid: unknown, it: unknown): Dict | null {
  void plan;
  const oi = oiRow(store, kind, iid, month);
  if (oi === null) return null;
  const vals = oiValues(oi);
  const figName = kind === "kpi" ? "actual" : apField(it);
  const parts: Array<{ label: unknown; fig: unknown; sort: number }> = [];
  for (const n of Object.keys(vals)) {
    if (n.startsWith("part_") && /^\p{Nd}+$/u.test(n.slice(5))) {
      const pr = store.kpiNameSort(Number(asciiDigits(n.slice(5))));
      parts.push({ label: pr !== null ? pr.name : n.slice(5), fig: vals[n], sort: pr !== null && pr.sort !== null && pr.sort !== undefined ? (pr.sort as number) : 0 });
    }
  }
  parts.sort((a, b) => a.sort - b.sort || (pyStr(a.label) < pyStr(b.label) ? -1 : pyStr(a.label) > pyStr(b.label) ? 1 : 0));
  const stamp = mytStamp(oi.saved_at) ?? "";
  const fig = truthy(vals[figName]) ? vals[figName] : parts.filter((p) => truthy(p.fig)).map((p) => {
    if (typeof p.fig !== "string") throw new PyError("TypeError", "sequence item: expected str instance");
    return p.fig;
  }).join(", ");
  if (!has(REMARK_FIELD as Dict, kind)) throw new PyError("KeyError", JSON.stringify(kind));
  const rem = vals[REMARK_FIELD[kind]!];
  return {
    saved_at: stamp, at: oi.saved_at, when: oiTimeWords(deps, oi.saved_at), values: vals, fig, remark: truthy(rem) ? rem : "", parts,
    new: oi.coord_use === null || oi.coord_use === undefined, use: oi.coord_use ?? null, fig_name: figName,
  };
}

// ---- the stale check ----
/** line_last_save: [saver's name, 'when' words] of the last save of one line's month (any role; an owner's input is not a save of the line), or null. */
export function lineLastSave(store: CoordSaveStore, deps: Pick<CoordSaveDeps, "todayMyt">, planId: unknown, kind: string, iid: unknown, month: number): [unknown, string] | null {
  const r = store.lastSaveRow(planId, kind, iid, month);
  if (r === null || !truthy(r.full_name)) return null;
  return [r.full_name, oiTimeWords(deps, r.at)];
}

/** Someone else saved this line after the drawer was opened: the save is refused (409) and the drawer offers Reload theirs / Save mine. who / role / when name the other save. */
export class Stale extends Refuse {
  readonly who: string;
  readonly role: string;
  readonly when: string;
  override readonly kind: string = "Stale";
  constructor(msg: string, who = "", role = "", when = "") {
    super(msg);
    this.who = who;
    this.role = role;
    this.when = when;
  }
}

const STAMP_RE = /^\p{Nd}{4}-\p{Nd}{2}-\p{Nd}{2} \p{Nd}{2}:\p{Nd}{2}:\p{Nd}{2}$/u;

/** line_stamp: the time a line was opened, on the audit's own clock and format (UTC 'YYYY-MM-DD HH:MM:SS'): the drawer posts it back as opened_at. */
export function lineStamp(store: CoordSaveStore): string {
  return store.nowStamp();
}

const STALE_ROLE: Readonly<Record<string, string>> = { bu_ceo: "the BU CEO", coordinator: "another coordinator" };

/** line_stale_check: THE stale-save check for every line save. Skipped with no or an unreadable opened_at (a chat tool, an old page) and on Save mine (force=1). */
export function lineStaleCheck(store: CoordSaveStore, deps: Pick<CoordSaveDeps, "todayMyt">, u: User, planId: unknown, kind: string, iid: unknown, month: number, form: Dict): void {
  const opened = pyStrip(truthy(form.opened_at) ? pyStr(form.opened_at) : "");
  if (!STAMP_RE.test(opened) || (truthy(form.force) ? pyStr(form.force) : "") === "1") return;
  const r = store.staleRow(planId, kind, iid, month, opened, u.id);
  if (r === null) return;
  const who = truthy(r.full_name) ? pyStr(r.full_name) : "Someone else";
  const role = has(STALE_ROLE as Dict, truthy(r.role) ? pyStr(r.role) : "") ? STALE_ROLE[truthy(r.role) ? pyStr(r.role) : ""]! : "";
  const when = oiTimeWords(deps, r.at);
  const by = who + (role ? ` (${role})` : "");
  const at = when ? (when.includes(",") ? " on " : " at ") + when : "";
  throw new Stale(`${by} saved this line${at}, after you opened it. Reload theirs, or Save mine to replace it.`, who, role, when);
}

// ---- the coordinator's save ----
/** save_item: save one row of the table through THE existing writer (saveKpi / saveAp / saveInd), built from the same form. If the saved value changed, the row is no longer
 * confirmed and no longer credited to whoever entered it before. Returns the writer's result (the removed evidence files' paths, to delete from disk after the commit).
 * role: whose save it is in the audit ('coordinator', or 'bu_ceo' for the BU CEO's save on the open month's draft). */
export function saveItem(store: CoordSaveStore, deps: CoordSaveDeps, u: User, plan: Row, month: number, kind: string, iid: unknown, form0: Dict, files: Dict | null, iso: string,
  role = "coordinator"): FileResult | null {
  let form = form0;
  const table = deps.loadTable(store, u, plan, month, iso);
  needOpenMonth(table);
  const r = find(table, kind, iid) ?? abortMissing();
  lineStaleCheck(store, deps, u, plan.id, kind, iid, month, form);
  if (r.dstate === "pushed") {
    throw new Refuse(`This line is still marked as asked of ${truthy(r.pushed_to_label) ? pyStr(r.pushed_to_label) : "its owner"} from before asks were removed. Reload the page and try again.`);
  }
  const it = r.raw;
  const rem = has(REMARK_FIELD as Dict, kind) ? REMARK_FIELD[kind] : undefined;
  if (rem && truthy(r.drafted) && !has(form, rem)) {
    const v = colOf(r.item.row, rem);
    const dv = pyStrip(truthy(v) ? pyStr(v) : "");
    if (dv) form = { ...form, [rem]: dv };
  }
  const before = finalRow(store, kind, iid, month);
  const beforeBoxes = has(OI_ROLE as Dict, kind) ? lineBoxes(store, kind, it, iid, month) : {};
  const old: Dict = {};
  if (before !== null) for (const c of VALUE_COLS[kind]!) old[c] = rowKey(before, c);
  if (kind !== "ind") old.files = fileIds(store, kind, before);
  if (kind === "kpi") old.parts = partFigures(store, iid, month);
  let res: FileResult | null = null;
  const uu = u as User;
  if (kind === "kpi") res = saveKpi(store, deps.save, uu, it, month, form, files);
  else if (kind === "ap") res = saveAp(store, deps.save, uu, it, month, form, files);
  else saveInd(store, deps.save, uu, it, month, form);
  const after = finalRow(store, kind, iid, month);
  const nw: Dict = {};
  if (after !== null) for (const c of VALUE_COLS[kind]!) nw[c] = rowKey(after, c);
  if (kind !== "ind") nw.files = fileIds(store, kind, after);
  if (kind === "kpi") nw.parts = partFigures(store, iid, month);
  const changed = !pyEq(nw, old);
  if (changed && (r.dstate === "confirmed" || r.dstate === "owner_done")) {
    setState(store, plan.id, month, kind, iid, "draft", { confirmed_by: null, confirmed_at: null, owner_done_at: null });
  }
  if (changed && after !== null) {
    setSource(store, kind, iid, month, null);
    if (role !== "bu_ceo" && (kind === "kpi" || kind === "ap")) store.clearCeoSaved(kind, after.id);
  }
  deps.dropDifferingDraftFigure(store, plan.id, month, kind, iid, after);
  oiAfterCoordSave(store, u, plan, month, kind, iid, it, form, beforeBoxes, role);
  return res;
}

export type { Upload };
