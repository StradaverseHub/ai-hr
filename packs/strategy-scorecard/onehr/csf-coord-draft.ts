// OneHR CSF port, C4c piece 10a: the coordinator's pure draft overlay, counts and words (source_module_coord cluster B). Source: OneHR @ rev-a.
// Pure on rows: no database. Parity oracle: scripts/onehr-parity/csf/csf_c4c10a.py.
//
// OUTPUT SHAPES the later pieces rely on (10b takes `needs` / `counts` outputs as fixtures; 10c, 10e, 10h call the functions):
//   needs(r, who?)           -> [words, tone]  tone: "need" | "ready" | "owner" | "done"
//   counts(rows)             -> { kpis, kpis_in, n_all, n_all_in, cards, cards_done, cards_need, cards_owner, left: string[], rows, extra }
//   tableCounts(rows)        -> { all, look, ready (always 0), owner, done, need }
//   overlay(deps, kind, it, vals, month) -> a copy of `it` whose `row` is a DraftRow, with `gaps` (and `view` / `has_actual` for a KPI, `ind_state` for an indicator); null with no value
//   doneAndGap(r, ...)       -> void: writes r.look_open, r.done, r.gap in place
//   fromView(...)            -> { chips: [{l, w, t, fid, pg, q}], word }
//   fileLetters(files)       -> Map<fileId, letter>
// A row `r` is the coordinator table's row dict (keys as in OneHR: kind, dstate, state, has_value, optional, gaps, alt, done, gap, look_open, required, item, ...).
// SEAMS (scripted): `OverlayDeps.kpiView` (CK.kpi_view reads the database: 10c supplies the store-backed one, kpiView(store, it, month, COORD, {actual})), `FromWordsPlatform.todayMyt`.
import { apIsMeasured } from "./csf-action-status";
import { apGaps, indGaps, indicatorTrigger, kpiGaps } from "./csf-checkin-pure";
import { pageLabel } from "./csf-coord-page";
import { REMARK_FIELD, VALUE_COLS, colOf, pyEq } from "./csf-coord-save";
// The shared copies live in csf-coord-save.ts; these names stay importable from here for the pieces already written against draft.
export { REMARK_FIELD, VALUE_COLS, colOf };
import { type Dict, PyError, isDict, pyFloat, pyStr, rowKey, truthy } from "./csf-py";
import { type OtherPlatform, dayText } from "./csf-review-other";
import { whenText } from "./csf-review-layout";
import { TARGET_FOLLOW_WORDS } from "./csf-score";

type Row = Dict;
const nul = (x: unknown): unknown => (x === undefined ? null : x);
const ix = (d: unknown, k: string): unknown => nul(rowKey(d, k));
/** dict.get(key) */
const get = (d: unknown, k: string): unknown => (isDict(d) && Object.hasOwn(d, k) ? nul(d[k]) : null);
/** Python `x or y` */
const or = (x: unknown, y: unknown): unknown => (truthy(x) ? x : y);
/** `%d` of a number */
function fmtD(v: unknown): string {
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number" && Number.isFinite(v)) return String(Math.trunc(v));
  throw new PyError("TypeError", "%d format: a real number is required");
}
const head = (s: string, n: number): string => Array.from(s).slice(0, n).join("");

// ---- DraftRow: the AI's drafted values shaped like a saved row, never a saved one; a missing column reads null (a Proxy: the check-in's readers ask `key in row`) ----
const DRAFT = Symbol("DraftRow");
export type DraftRow = Dict & { readonly [DRAFT]: true };

export function draftRow(cols: Dict = {}): DraftRow {
  const target = Object.assign(Object.create(null) as Dict, cols);
  return new Proxy(target, {
    get: (t, k) => (k === DRAFT ? true : typeof k === "symbol" ? (t as Record<symbol, unknown>)[k] : nul(t[k])),
    has: (t, k) => (typeof k === "symbol" ? k === DRAFT || k in t : true),
  }) as DraftRow;
}
export function isDraftRow(x: unknown): x is DraftRow {
  return typeof x === "object" && x !== null && (x as Partial<DraftRow>)[DRAFT] === true;
}

export const FIGURE_FIELDS: Readonly<Record<string, readonly string[]>> = { kpi: ["actual"], ap: ["pct_done", "actual"], ind: ["reading"] };
const tab = <T>(t: Readonly<Record<string, T>>, k: string): T => {
  if (!Object.hasOwn(t, k)) throw new PyError("KeyError", k);
  return t[k] as T;
};

/** draft_values: the drafted values of a draft row as a dict ({} when it has none). */
export function draftValues(dr: unknown): Dict {
  if (!truthy(dr) || !truthy(ix(dr, "values_json"))) return {};
  const v = ix(dr, "values_json");
  if (typeof v !== "string") return {};
  try {
    const d: unknown = JSON.parse(v);
    return isDict(d) ? d : {};
  } catch {
    return {};
  }
}

/** draft_alt: the second figure a report gave, {field, cands: [{value, file_id, page, quote}, ...]}, or null. */
export function draftAlt(dr: unknown): Dict | null {
  if (!truthy(dr) || !truthy(ix(dr, "alt_json"))) return null;
  const v = ix(dr, "alt_json");
  if (typeof v !== "string") return null;
  try {
    const d: unknown = JSON.parse(v);
    return isDict(d) && Array.isArray(d.cands) && d.cands.length >= 2 ? d : null;
  } catch {
    return null;
  }
}

/** _has_value */
export function hasValue(kind: string, it: Row): boolean {
  const row = ix(it, "row");
  if (kind === "kpi") return truthy(get(it, "has_actual"));
  if (kind === "ap") return row !== null && ix(row, "pct_done") !== null;
  if (isDraftRow(row)) return row.reading !== null;
  return row !== null;
}

/** An item whose row is the AI's draft, its card, gaps and state of the trigger worked out the way the owner's own are, by the same functions; null when the draft holds no value for this kind. */
export interface OverlayDeps {
  /** CK.kpi_view(db, it, month, COORD, actual=...): the KPI's view over the drafted figure (reads the database). */
  kpiView(it: Row, month: number, actual: unknown): Dict;
}
export function overlay(deps: OverlayDeps, kind: string, it: Row, vals: Dict, month: number): Row | null {
  const cols: Dict = {};
  for (const c of tab(VALUE_COLS, kind)) {
    const v = get(vals, c);
    if (v !== null && v !== "") cols[c] = v;
  }
  if (Object.keys(cols).length === 0) return null;
  const row = draftRow(cols);
  const it2: Row = { ...it, row };
  const st = ix(it, "state");
  const open = st === "open" || st === "sent_back";
  if (kind === "kpi") {
    it2.view = deps.kpiView(it2, month, row.actual);
    it2.has_actual = row.actual !== null;
    it2.gaps = open ? kpiGaps(it2, row, it2.view as Dict) : [];
  } else if (kind === "ap") {
    it2.gaps = open ? apGaps(it2, row) : [];
  } else {
    const [fired, ist] = indicatorTrigger(it2, row.reading, null);
    row.trigger_fired = fired;
    it2.ind_state = ist;
    it2.gaps = open ? indGaps(it2, row) : [];
  }
  return it2;
}

/** _same: equal as numbers when both read as numbers, else as values. */
export function same(a: unknown, b: unknown): boolean {
  try {
    return Math.abs(pyFloat(a) - pyFloat(b)) < 1e-9;
  } catch (e) {
    if (e instanceof PyError && (e.pyClass === "TypeError" || e.pyClass === "ValueError")) return pyEq(a, b);
    throw e;
  }
}

/** figure_same: true when the saved row holds, for every figure field the draft names, exactly the draft's figure. */
export function figureSame(kind: string, row: unknown, vals: Dict): boolean {
  const fields = tab(FIGURE_FIELDS, kind).filter((c) => get(vals, c) !== null);
  return fields.length > 0 && row !== null && fields.every((c) => same(colOf(row, c), ix(vals, c)));
}

export type Files = ReadonlyMap<unknown, Dict>;

/** _src_words: 'From the report · p.4' for a final row whose figure the report gave. */
export function srcWords(srcRow: unknown, files: Files): string {
  const fid = colOf(srcRow, "source_file_id");
  const pg = colOf(srcRow, "source_page");
  const fl = truthy(fid) ? files.get(fid) : undefined;
  const ext = truthy(fid) ? ix(truthy(fl) ? (fl as Dict) : { ext: null }, "ext") : null;
  return "From the report" + (truthy(pg) ? ` · ${pageLabel(ext, pg)}` : "");
}

/** _src_map: {field: {label, quote, file}} from a draft's `_src`: where each drafted field was found. */
export function srcMap(vals: Dict, files: Files): Record<string, Dict> {
  const out: Record<string, Dict> = {};
  const src = or(get(vals, "_src"), {});
  if (!isDict(src)) throw new PyError("AttributeError", "no attribute 'items'");
  for (const [f, sc] of Object.entries(src)) {
    if (!isDict(sc)) continue;
    const fl0 = files.get(nul(sc.file_id));
    const fl = truthy(fl0) ? (fl0 as Dict) : { name: "", ext: null };
    out[f] = { label: pageLabel(ix(fl, "ext"), get(sc, "page")), quote: or(get(sc, "quote"), ""), file: ix(fl, "name") };
  }
  return out;
}

/** file_letters: {file_id: 'A'} in upload order (the id order), the month's files still in; a removed file that a figure may still cite follows them. */
export function fileLetters(files: Files): Map<unknown, string> {
  const ids = [...files.keys()] as number[];
  const live = ids.filter((i) => !truthy(ix(files.get(i), "removed_at"))).sort((a, b) => a - b);
  const gone = ids.filter((i) => truthy(ix(files.get(i), "removed_at"))).sort((a, b) => a - b);
  return new Map([...live, ...gone].map((fid, n) => [fid, n < 26 ? String.fromCharCode(65 + n) : "?"]));
}

const OPENISH = (st: unknown): boolean => st === "open" || st === "sent_back";

/** _done_and_gap: DONE and the one GAP of a row (writes r.look_open, r.done, r.gap). */
export function doneAndGap(r: Row, st: unknown, check: unknown, altView: unknown, ai: unknown, owner = false, readDone = false): void {
  const ds = ix(r, "dstate");
  r.look_open = truthy(ix(r, "has_value")) && ds === "draft" && OPENISH(st) && !truthy(ix(r, "optional"))
    && ((check === "needs_look" && ai !== null && ai !== undefined) || (ix(r, "kind") === "kpi" && st === "sent_back" && !owner));
  const settled = ds === "confirmed" || ds === "owner_done" || ds === "sent";
  const ownerBack = owner && ix(r, "kind") === "kpi" && st === "sent_back";
  const clash = truthy(get(r, "clash"));
  r.done = !ownerBack && !clash
    && ((((settled || truthy(ix(r, "optional"))) && (truthy(ix(r, "remark_in")) || truthy(get(r, "remark_found")) || !truthy(ix(r, "optional"))))
      || (ds === "draft" && OPENISH(st) && truthy(ix(r, "has_value")) && !truthy(ix(r, "gaps")) && !truthy(altView) && !truthy(ix(r, "look_open")))));
  let gap: string | null = null;
  if (!truthy(r.done) && ds !== "pushed") {
    if (truthy(altView)) gap = "pick";
    else if (clash) gap = "clash";
    else if (truthy(ix(r, "look_open"))) gap = "look";
    else if (ownerBack) gap = "look";
    else if (truthy(ix(r, "has_value")) && truthy(ix(r, "gaps"))) gap = "needs";
    else if (truthy(ix(r, "optional"))) gap = owner || readDone ? "needs" : null;
    else if (!truthy(ix(r, "has_value")) && (check === "not_in_report" || check === "needs_look" || truthy(ix(r, "reason")))) gap = "missing";
  }
  r.gap = gap;
}

export interface FromChip { l: string; w: string; t: string; fid: unknown; pg: unknown; q: string }

/** _from_view: what the From cell shows: {chips, word}. */
export function fromView(r: Row, it: Row, dr: Row | null, alt: Dict | null, files: Files, letters: ReadonlyMap<unknown, string>): { chips: FromChip[]; word: string } {
  const chips: FromChip[] = [];
  let word = "";
  const add = (fid: unknown, page: unknown, title = "", quote: unknown = ""): void => {
    const fl = files.get(fid);
    if (fl !== undefined) {
      chips.push({ l: letters.get(fid) ?? "", w: pageLabel(ix(fl, "ext"), page), t: `${title ? `${title} · ` : ""}${pyStr(ix(fl, "name"))}`, fid, pg: page, q: head(typeof quote === "string" ? quote : pyStr(or(quote, "")), 400) });
    }
  };
  const row = ix(it, "row");
  const src = row !== null && !isDraftRow(row) ? colOf(row, "source") : null;
  if (truthy(alt)) {
    for (const cd of ((alt as Dict).cands as Dict[]).slice(0, 2)) add(get(cd, "file_id"), get(cd, "page"), pyStr(get(cd, "value")), get(cd, "quote"));
  } else if (truthy(ix(r, "ai")) && truthy(ix(ix(r, "ai"), "main")) && dr !== null && truthy(ix(dr, "file_id"))) {
    add(ix(dr, "file_id"), ix(dr, "page"), "", ix(dr, "quote"));
  } else if (src === "report") {
    add(colOf(row, "source_file_id"), colOf(row, "source_page"), "", dr !== null && ix(dr, "file_id") === colOf(row, "source_file_id") ? ix(dr, "quote") : "");
  } else if (ix(r, "dstate") === "owner_done" || src === "owner") {
    word = "Owner";
  } else if (truthy(ix(r, "has_value")) && !truthy(ix(r, "drafted"))) {
    word = "You";
  }
  return { chips, word };
}

/** _bucket: the one group a row is in: done, owner (still with its owner) or look (everything else: it wants the coordinator). */
export function bucket(r: Row): "done" | "owner" | "look" {
  if (ix(r, "cat") === "done" || truthy(ix(r, "done"))) return "done";
  return ix(r, "dstate") === "pushed" ? "owner" : "look";
}

/** _needs: [words, tone] for the Needs column. `who` is the row key that names the owner the row is with. */
export function needs(r: Row, who = "pushed_to_label"): [string, string] {
  const ds = ix(r, "dstate");
  if (ds === "sent") return ["Sent", "done"];
  if (ds === "owner_done") return ["From owner", "done"];
  if (ds === "confirmed") return ["Confirmed", "done"];
  if (ds === "pushed") return [`With ${pyStr(or(ix(r, who), "its owner"))}`, "owner"];
  if (ix(r, "state") === "sent_back") return ["Sent back: read the note", "need"];
  if (get(r, "gap") === "clash") return ["The report differs from your figure", "need"];
  if (truthy(get(r, "optional"))) return ["Done", "done"];
  if (truthy(ix(r, "alt"))) return ["Pick one of 2 figures", "need"];
  if (!truthy(ix(r, "has_value"))) {
    if (ix(r, "kind") === "kpi") return ["Fill it in", "need"];
    return [ix(r, "kind") === "ap" ? (apIsMeasured(ix(r, "item")) ? "Enter the figure to date" : "Enter the % done") : "Enter its reading", "need"];
  }
  if (truthy(ix(r, "gaps"))) {
    if (truthy(ix(r, "needs_notes"))) return ["Off plan: add a remark", "need"];
    if (truthy(get(r, "remark_needed")) && truthy(ix(r, "has_value")) && pyStr(or(ix(r, "need_words"), "")).includes("a remark")) return ["Add a remark", "need"];
    return [pyStr(or(ix(r, "need_words"), "Fix what is named first")), "need"];
  }
  if (truthy(ix(r, "done"))) return ["Done", "done"];
  if (truthy(ix(r, "look_open"))) return ["Check it", "need"];
  return ["Needs you", "need"];
}

export interface FromWordsPlatform { todayMyt: OtherPlatform["todayMyt"] }

/** _from_words: the words under an item saying where its figure stands. */
export function fromWords(platform: FromWordsPlatform, r: Row, it: Row, files: Files | null = null): string {
  const dr = ix(r, "draft") as Row | null;
  const ds = ix(r, "dstate");
  const row = ix(it, "row");
  const src = row !== null && !isDraftRow(row) && isDict(row) && Object.hasOwn(row, "source") ? ix(row, "source") : null;
  if (ds === "pushed") return `With ${pyStr(or(ix(r, "pushed_to_label"), "its owner"))} · asked ${pyStr(dayText(ix(dr, "pushed_at"), platform))}`;
  if (ds === "owner_done") return `From ${pyStr(or(ix(r, "pushed_to_label"), "its owner"))} · sent ${pyStr(whenText(ix(dr, "owner_done_at")))}`;
  if (ds === "sent" || ds === "confirmed") {
    if (src === "report") return srcWords(row, files !== null && files.size > 0 ? files : new Map());
    return src === "owner" ? "From its owner" : ds === "sent" ? "Sent to the BU CEO" : "Confirmed by you";
  }
  if (ix(r, "kind") === "kpi" && row !== null && !isDraftRow(row) && ix(row, "status") === "sent_back") return "Sent back by your BU CEO · not confirmed yet";
  if (truthy(get(r, "alt"))) return "Two figures in the report: pick one";
  if (truthy(get(r, "optional"))) {
    if (truthy(get(r, "remark_found"))) return "AI+ read the remark from the report";
    const lead = truthy(get(r, "target_follow")) ? TARGET_FOLLOW_WORDS : "Not due this month";
    return truthy(get(r, "remark_saved")) ? `Remark: ${pyStr(ix(r, "remark"))}` : `${lead} · nothing asked this month`;
  }
  if (!truthy(ix(r, "has_value"))) return ix(r, "check") === "not_in_report" ? "Not in the report" : ix(r, "check") === "needs_look" ? "Needs a look" : "Nothing in yet";
  if (truthy(get(r, "drafted"))) return "AI+ read it from the report · not confirmed yet";
  return "Entered by you · not confirmed yet";
}

/** table_counts: THE count of the month; look + owner + done = all (`ready` stays 0). */
export function tableCounts(rows: Row[]): Record<string, number> {
  const out: Record<string, number> = { all: rows.length, look: 0, ready: 0, owner: 0, done: 0, need: 0 };
  for (const r of rows) {
    const b = ix(r, "bucket") as string;
    if (!Object.hasOwn(out, b)) throw new PyError("KeyError", String(b));
    out[b] = (out[b] as number) + 1;
    if (truthy(ix(r, "gap"))) out.need = (out.need as number) + 1;
  }
  return out;
}

/** is_card: a required row. */
export function isCard(r: Row): boolean {
  return truthy(ix(r, "required"));
}

/** counts: the card counts of the month, and `left`: what still stands between the table and Send. */
export function counts(rows: Row[]): Dict {
  const req = rows.filter((r) => truthy(ix(r, "required")));
  const k = req.filter((r) => ix(r, "kind") === "kpi");
  const cards = req.filter((r) => isCard(r));
  return {
    kpis: k.length, kpis_in: k.filter((r) => truthy(ix(r, "done"))).length, n_all: req.length, n_all_in: req.filter((r) => truthy(ix(r, "done"))).length,
    cards: cards.length, cards_done: cards.filter((r) => truthy(ix(r, "done"))).length, cards_need: cards.filter((r) => truthy(ix(r, "gap"))).length,
    cards_owner: cards.filter((r) => ix(r, "dstate") === "pushed").length, left: sendGaps(rows), rows: rows.length, extra: rows.length - cards.length,
  };
}

/** progress_words: '21 of 25 cards done · 2 need you · 1 with an owner'. */
export function progressWords(cn: Dict): string {
  const bits = [`${fmtD(ix(cn, "cards_done"))} of ${fmtD(ix(cn, "cards"))} cards done`];
  if (truthy(get(cn, "extra"))) {
    const e = ix(cn, "extra");
    bits.push(`${fmtD(e)} more row${e === 1 ? "" : "s"} ${e === 1 ? "is" : "are"} part of a KPI (${fmtD(ix(cn, "rows"))} in the table)`);
  }
  const need = ix(cn, "cards_need");
  if (truthy(need)) bits.push(`${fmtD(need)} need${(need as number) > 1 ? "" : "s"} you`);
  const own = ix(cn, "cards_owner");
  if (truthy(own)) bits.push(`${fmtD(own)} with ${(own as number) > 1 ? "owners" : "an owner"}`);
  return bits.join(" · ");
}

/** item_label: 'KPI 1.1', 'Action plan AP 1.1', 'Indicator "name"'. */
export function itemLabel(r: Row): string {
  const kind = ix(r, "kind");
  if (kind === "kpi") return `KPI ${pyStr(ix(r, "label"))}`;
  if (kind === "ap") return `Action plan ${pyStr(ix(r, "label") !== "AP" ? ix(r, "label") : ix(r, "name"))}`;
  return `Indicator "${pyStr(ix(r, "name"))}"`;
}

/** send_gaps: what stops Send, one plain sentence per item; [] when the table may go. */
export function sendGaps(rows: Row[], who = "pushed_to_label"): string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (!truthy(ix(r, "required")) || !truthy(ix(ix(r, "item"), "editable"))) continue;
    const lab = itemLabel(r);
    if (truthy(get(r, "optional"))) continue;
    if (ix(r, "dstate") === "pushed") out.push(`${lab} is with ${pyStr(or(ix(r, who), "its owner"))}, not back yet`);
    else if (truthy(ix(r, "alt"))) out.push(`${lab}: the report gives two figures, pick one`);
    else if (get(r, "gap") === "clash") out.push(`${lab}: the report's figure differs from yours, say which is right`);
    else if (truthy(ix(r, "gaps"))) out.push(...(ix(r, "gaps") as string[]));
    else if (truthy(ix(r, "look_open"))) out.push(`${lab}: AI+ marked it as needing a look: settle it with AI+ in the chat`);
    else if (!truthy(ix(r, "done"))) out.push(`${lab}: not done yet`);
  }
  return out;
}

/** send_title: what is in the way, from the table's own counts, then the first gap in Send's own words; '' when nothing is. */
export function sendTitle(rows: Row[], _cnt: unknown, gaps: string[]): string {
  if (gaps.length === 0) return "";
  const first = (gaps[0] as string).replace(/\.+$/, "");
  return `Not ready to send: ${progressWords(counts(rows))}. First: ${first}.`;
}

/** _need_why: why one top-level KPI row of all_units_rows' grouped read needs the coordinator, or "". */
export function needWhy(r: Row, sent: unknown, pushed: unknown, nd: unknown, kin: unknown, mon: unknown): string {
  if (ix(r, "ms") === "sent_back") return "sent back";
  if (truthy(sent)) return "";
  if (ix(r, "ds") === "owner_done") return "owner's input to apply";
  if (truthy(pushed)) return "waiting on owner";
  if (!truthy(kin)) return `no ${pyStr(mon)} ${truthy(nd) ? "remark" : "result"}`;
  return "";
}

/** _num_key: a KPI number ("1.2", "10.1", "") as a sort key: numeric parts first, so 2.1 comes before 10.1; anything else after, by its text. */
export function numKey(n: unknown): Array<[number, number, string]> {
  if (!truthy(n)) return [[2, 0, ""]];
  return pyStr(n).split(".").map((x): [number, number, string] => (/^[0-9]+$/.test(x) ? [0, Number(x), ""] : [1, 0, x]));
}
