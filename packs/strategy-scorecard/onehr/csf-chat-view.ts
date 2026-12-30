// OneHR CSF port, C5a-i: the coordinator's and the owner's AI+ panel, the code intents (source_module_chat 172-1035 at rev-a): make_ctx, the row words, cards, chips and the
// greet / next / ready / offplan / where / send / picked / files / after_* / what_read / read_play handlers. No model here but `aiFill` (draft_owner), behind the injected seam.
// Handlers return the reply dict as data; they write nothing. Parity oracle: scripts/onehr-parity/csf/csf_c5a1.py.
// SEAMS (ChatDeps, the platform wires them): row_view / table_layout (CO), load_table / load_owner_table (ChatStore), url_for, RP.*, A.welcome_identity, PE.*, EV.*, aiFill, aiAvailable,
// RV._unit_name / day_text. Real inside: every word, the counts, gaps, card_json, fval, ap_status, ap_measure_line.
import { AP_STATUS_LABEL, apIsMeasured, apStatus } from "./csf-action-status";
import { MONTH_NAMES, col, fplain, fval } from "./csf-checkin-pure";
import { cardJson } from "./csf-checkin-view";
import { counts, draftAlt, draftValues, isCard, progressWords, sendGaps, sendTitle, tableCounts } from "./csf-coord-draft";
import { pageLabel } from "./csf-coord-page";
import { askRef } from "./csf-coord-confirm";
import { FREQ_WORD, csfKpiDue, csfPlanNdWhy, csfPlanNdWords } from "./csf-periods";
import { type Dict, PyError, isDict, pyStr, rowKey, truthy } from "./csf-py";
import { pyHead, pyLen, pyRstrip, pySplit, pyStrip } from "./csf-pytext";
import { TARGET_FOLLOW_WORDS } from "./csf-score";
import { LIST_MAX, OFF_WORDS, OWNER_FILE_READ, OWNER_GREET_FILE, apFigNoun, apMeasureLine } from "./csf-chat-text";

type Row = Dict;
const nul = (x: unknown): unknown => (x === undefined ? null : x);
/** dict.get(k) */
const get = (d: unknown, k: string): unknown => (isDict(d) && Object.hasOwn(d, k) ? nul(d[k]) : null);
/** d[k] (KeyError when absent) */
const k = (d: unknown, key: string): unknown => rowKey(d, key);
const T = truthy;
const s = pyStr;
const n = (x: unknown): number => Math.trunc(Number(x));

export const MAIN_FIELD: Readonly<Record<string, string>> = { kpi: "actual", ap: "pct_done", ind: "reading" };
export const REM_FIELD: Readonly<Record<string, string>> = { kpi: "explanation", ap: "note", ind: "response_taken" };
export const FIG_FIELD: Readonly<Record<string, string>> = { kpi: "actual", ap: "pct_done", ind: "reading" };

export interface ChatStore {
  /** CO.load_table(db, u, plan, month, iso) */
  loadTable(u: Dict, plan: Dict, month: number, iso: string): Dict;
  /** CO.load_owner_table(db, u, fy, month, iso): null when the owner has no check-in */
  loadOwnerTable(u: Dict, fy: unknown, month: number, iso: string): Dict | null;
  /** SELECT * FROM csf_report_reads WHERE id=? AND plan_id=? AND month=? */
  reportRead(id: number, planId: unknown, month: number): Dict | null;
  /** SELECT name FROM csf_evidence_files WHERE id=? -> the name, or null */
  evidenceFileName(id: unknown): string | null;
  commit(): void;
}

export interface ChatDeps {
  unitDisplay(u: string): string | null;
  measureUnitDisplay(u: string): string | null;
  rowView(r: Row, mname: string): Dict;
  tableLayout(rows: Row[], factors: unknown, mode: string): [Dict[], unknown[]];
  unitName(plan: Dict): string;
  dayText(v: unknown): unknown;
  aiAvailable(): boolean;
  welcomeIdentity(u: Dict): Dict | null;
  urlFor(endpoint: string, params: Dict): string;
  setupStage(plan: Dict): string;
  ownersToConfirm(plan: Dict, u: Dict): Dict[];
  rp: { MAX_FILES: number; MAX_MB: unknown; TYPES_TEXT: string; EXTS: readonly string[]; fileRows(planId: unknown, month: number): Dict[]; statusPayload(plan: Dict, month: number): Dict };
  ev: { pendingSuggestions(c: ChatCtx): [Row, Dict][]; rowTag(r: Row): string };
  aiFill(u: Dict, raw: unknown, month: number, notes: string): Promise<Dict>;
  /** seams of the typed fill (C5a-ii-2b): the report read's scale rules, CK.typed_check and source_module_health.ap_planned_words_one */
  typed: TypedSeams;
}

export interface TypedSeams {
  /** RP.scale_step(text): the thousand-step a text shows, 0 none, null more than one */
  scaleStep(text: string): number | null;
  /** RP.unit_step(unit) */
  unitStep(unit: unknown): number | null;
  /** RP.figure_in_quote(value, quote, unit) */
  figureInQuote(value: string, quote: string, unit: unknown): boolean;
  /** RP.shows_base_unit(quote, unit) */
  showsBaseUnit(quote: string, unit: unknown): boolean;
  /** RP._NEG.search(text) is not None */
  neg(text: string): boolean;
  /** CK.typed_check(db, u, kind, raw, month, form, viewer=None): {row, pairs, view}; throws Refuse (or Confirm) */
  typedCheck(u: Dict, kind: string, raw: unknown, month: number, form: Dict, viewer: unknown): Dict;
  /** source_module_health.ap_planned_words_one(db, it, month) */
  apPlannedWordsOne(it: Dict, month: number): string;
}

export interface ChatCtx {
  owner: boolean;
  db: ChatStore;
  deps: ChatDeps;
  u: Dict;
  plan: Dict | null;
  pid: unknown;
  fy: unknown;
  month: number;
  iso: string;
  t: Dict;
  filt: string;
  rows: Row[];
  by_key: Map<unknown, Row>;
  cnt: Dict;
  cn: Dict;
  gaps: string[];
  gaps_ai: string[];
  display: unknown;
  order: string[];
  status: string;
  all_sent: boolean;
  can_act: boolean;
  mname: string;
  unit: string;
  has_read: boolean;
  ai_on: boolean;
  /** the row boxes the page posts with a turn (set by the route; try_fill reads them) */
  boxes?: Record<string, Dict>; read?: string; vals?: string; notes?: string; msg?: string; job?: string; keys_raw?: string; kind?: string; opened?: string; refused?: boolean; /* the route's turn fields (csf-chat-routes.ts) */
}

function windowStatus(rows: Row[]): { status: string; all_sent: boolean; can_act: boolean } {
  const wins = new Set(rows.map((r) => k(k(r, "item"), "window")));
  const status = wins.size === 1 && wins.has("approved") ? "approved" : wins.size === 1 && wins.has("upcoming") ? "upcoming" : "open";
  const all_sent = status === "open" && !rows.some((r) => T(k(k(r, "item"), "editable")));
  return { status, all_sent, can_act: status === "open" && !all_sent };
}

/** the month as the coordinator sees it, or null when the month has no table. */
export function makeCtx(db: ChatStore, deps: ChatDeps, u: Dict, plan: Dict, pid: unknown, fy: unknown, month: number, iso: string, filt = ""): ChatCtx | null {
  const t = db.loadTable(u, plan, month, iso);
  if (k(t, "period") === null || !T(k(t, "rows"))) return null;
  const rows = k(t, "rows") as Row[];
  const mn = MONTH_NAMES[month - 1] as string;
  for (const r of rows) r.v = deps.rowView(r, mn);
  const [display, order] = deps.tableLayout(rows, k(t, "factors"), "all");
  const seen = new Set(order);
  const c: ChatCtx = {
    owner: false, db, deps, u, plan, pid, fy, month, iso, t, filt, rows, by_key: new Map(rows.map((r) => [k(r, "key"), r])),
    cnt: tableCounts(rows), cn: counts(rows), gaps: sendGaps(rows), gaps_ai: sendGaps(rows, "pushed_to_title"), display,
    order: [...order.map(String), ...rows.map((r) => String(k(r, "key"))).filter((x) => !seen.has(x))],
    ...windowStatus(rows), mname: mn, unit: deps.unitName(plan), has_read: k(t, "read") !== null, ai_on: deps.aiAvailable(),
  };
  return c;
}

/** the owner's twin of makeCtx. */
export function makeOwnerCtx(db: ChatStore, deps: ChatDeps, u: Dict, fy: unknown, month: number, iso: string): ChatCtx | null {
  const t = db.loadOwnerTable(u, fy, month, iso);
  if (t === null) return null;
  const rows = k(t, "rows") as Row[];
  const order: string[] = [];
  for (const cs of k(t, "layout") as Dict[]) for (const g of k(cs, "groups") as Dict[]) for (const r of k(g, "rows") as Row[]) order.push(String(k(r, "key")));
  const seen = new Set(order);
  const gaps = ownerSendGapsOf(rows);
  return {
    owner: true, db, deps, u, plan: null, pid: null, fy, month, iso, t: { files: {}, letters: {}, read: null, rows }, filt: "", rows,
    by_key: new Map(rows.map((r) => [k(r, "key"), r])), cnt: tableCounts(rows), cn: counts(rows), gaps, gaps_ai: gaps, display: [],
    order: [...order, ...rows.map((r) => String(k(r, "key"))).filter((x) => !seen.has(x))], ...windowStatus(rows),
    mname: MONTH_NAMES[month - 1] as string, unit: ((k(t, "units") as unknown[]).map(s)).join(" · "), has_read: false, ai_on: deps.aiAvailable(),
  };
}

/** CO.owner_send_gaps (source_module_coord:229): every gap of every item of the owner's that can still be sent, in plan order. */
function ownerSendGapsOf(rows: Row[]): string[] {
  return rows.filter((r) => T(k(k(r, "item"), "editable"))).flatMap((r) => (k(k(r, "item"), "gaps") as unknown[]).map(s));
}

export const isOwner = (c: ChatCtx): boolean => c.owner;

/** '1.1' for a KPI, '1.4 AP2' for an action plan, '' for an indicator. */
export function code(r: Row): string {
  const lab = s(T(k(r, "label")) ? k(r, "label") : "");
  if (k(r, "kind") === "ind") return "";
  if (k(r, "kind") === "ap") {
    const kn = get(k(r, "item"), "kpi_number");
    if (T(kn) && !lab.startsWith(s(kn)) && !lab.includes(`AP ${s(kn)}.`)) return pyStrip(`${s(kn)} ${lab}`);
  }
  return lab;
}

export function title(r: Row): string {
  return pyStrip(`${code(r)} ${s(k(r, "name"))}`);
}

export function figText(r: Row, d: ChatDeps): string {
  const it = k(r, "item");
  const row = k(it, "row");
  if (T(k(r, "alt"))) return "2 figures";
  if (!T(k(r, "has_value")) || k(r, "dstate") === "pushed" || row === null) return "";
  if (k(r, "kind") === "kpi") return fval(k(row, "actual"), get(it, "unit"), d.unitDisplay);
  if (k(r, "kind") === "ap") {
    if (apIsMeasured(it)) return col(row, "actual") !== null ? fval(col(row, "actual"), get(it, "target_unit"), d.unitDisplay) : "";
    return k(row, "pct_done") !== null ? `${fplain(k(row, "pct_done"))}% done` : "";
  }
  return fval(k(row, "reading"), get(it, "unit"), d.unitDisplay);
}

export function fromText(r: Row): string {
  const fv = k(r, "from_view");
  const chips = k(fv, "chips") as Dict[];
  if (T(chips)) return chips.map((ch) => pyStrip(`${s(k(ch, "l"))} ${s(k(ch, "w"))}`)).join(", ");
  return T(k(fv, "word")) ? s(k(fv, "word")) : "";
}

/** (label, words) for where a figure stands. */
export function stand(r: Row, d: ChatDeps): [string, string] {
  const it = k(r, "item");
  const row = k(it, "row");
  if (k(r, "kind") === "kpi") {
    if (!T(k(r, "has_value")) || T(k(r, "alt"))) return ["", ""];
    const cj = cardJson(it as Dict, d.unitDisplay);
    return [T(cj.rag_label) ? s(cj.rag_label) : "", T(cj.variance) ? s(cj.variance) : ""];
  }
  if (k(r, "kind") === "ap") {
    const st = row !== null ? apStatus(it, row) : null;
    return T(st) ? [AP_STATUS_LABEL[st as string] ?? "", ""] : ["", ""];
  }
  const st = get(it, "ind_state");
  const m: Record<string, string> = { fired: "Trigger fired", watch: "Watch", ok: "Fine" };
  return [T(st) ? (m[st as string] ?? "") : "", ""];
}

export function isOffPlan(r: Row, d: ChatDeps): boolean {
  const it = k(r, "item");
  if (k(r, "kind") === "kpi") {
    return T(k(r, "needs_notes")) || (T(k(r, "has_value")) && !T(k(r, "alt")) && OFF_WORDS.includes(s(cardJson(it as Dict, d.unitDisplay).rag)));
  }
  if (k(r, "kind") === "ap") return T(k(r, "has_value")) && k(it, "row") !== null && apStatus(it, k(it, "row")) === "late";
  return ["watch", "fired"].includes(s(get(it, "ind_state")));
}

export function remarkGap(r: Row): boolean {
  return k(r, "kind") === "kpi" && T(get(r, "remark_needed")) && T(k(r, "has_value")) && T(k(r, "gaps")) && !T(k(k(k(r, "item"), "view"), "missing"));
}

export function plural(num: number, one: string, many: string | null = null): string {
  return `${num} ${num === 1 ? one : (many ?? `${one}s`)}`;
}

export function chip(label: string, intent: string | null = null, key: string | null = null, ai = false, kw: Dict = {}): Dict {
  const d: Dict = { label, ai: ai };
  if (T(intent)) d.intent = intent;
  if (T(key)) d.key = key;
  return Object.assign(d, kw);
}

export function reply(say: string, cards: unknown[] | null = null, chips: unknown[] | null = null, focus: unknown = null, open_csf: unknown = null, view: unknown = null, refresh = false, extra: Dict = {}): Dict {
  return Object.assign({ ok: true, say, cards: [...(cards ?? [])], chips: [...(chips ?? [])], focus: T(focus) ? { key: focus } : null, open_csf, view, refresh }, extra);
}

export function csfOfKey(c: ChatCtx, key: unknown): unknown {
  const r = c.by_key.get(key);
  return r !== undefined ? k(r, "csf_no") : null;
}

/** a reply that puts the chat on one row. */
export function focusReply(c: ChatCtx, r: Row, say: string, cards: unknown[] | null = null, chips: Dict[] | null = null, kw: Dict = {}): Dict {
  let ch = chips;
  if (isOwner(c) && k(r, "kind") === "kpi" && T(k(r, "editable")) && c.can_act && c.ai_on && !(chips ?? []).some((x) => T(x.intent) && x.intent === "draft_why")) {
    ch = [chip("Draft the remark", "draft_why", s(k(r, "key")), true), ...(chips ?? [])];
  }
  return reply(say, cards, ch, k(r, "key"), k(r, "csf_no"), kw.view ?? null, T(kw.refresh), omit(kw, ["view", "refresh"]));
}

function omit(d: Dict, ks: string[]): Dict {
  return Object.fromEntries(Object.entries(d).filter(([x]) => !ks.includes(x)));
}

export function baseChips(c: ChatCtx, limit = 4): Dict[] {
  const out: Dict[] = [];
  if (!c.can_act) {
    if (T(c.cnt.all)) return [chip("What's off plan?", "offplan")];
    return out;
  }
  if (!T(c.gaps)) out.push(chip(isOwner(c) ? `Send ${c.mname}` : "Lock", "send"));
  if (T(c.cnt.look)) out.push(chip("Start with what needs me", "next"));
  if (c.rows.some((r) => isOffPlan(r, c.deps))) out.push(chip("What's off plan?", "offplan"));
  return out.slice(0, limit);
}

export function brief(r: Row, d: ChatDeps): Dict {
  const fv = k(r, "from_view");
  return { key: k(r, "key"), code: code(r), name: k(r, "name"), fig: figText(r, d), src: (k(fv, "chips") as Dict[]).map((ch) => ({ l: k(ch, "l"), w: k(ch, "w") })), word: T(k(fv, "word")) ? k(fv, "word") : "" };
}

export function uploadCard(c: ChatCtx): Dict {
  const d = c.deps;
  const plan = c.plan as Dict;
  const files: Dict[] = [];
  for (const f of d.rp.fileRows(k(plan, "id"), c.month)) {
    files.push({ id: k(f, "id"), letter: T(get(k(c.t, "letters"), s(k(f, "id")))) ? get(k(c.t, "letters"), s(k(f, "id"))) : "", ext: k(f, "ext"), name: k(f, "name"), meta: k(f, "meta"), note: k(f, "note"), ok: k(f, "ok"),
      remove_url: d.urlFor("csf_report_remove", { pid: c.pid, fy: c.fy, month: c.month, fid: k(f, "id") }) });
  }
  const st = d.rp.statusPayload(plan, c.month);
  return { type: "upload", files, max_files: d.rp.MAX_FILES, max_mb: d.rp.MAX_MB, types: d.rp.TYPES_TEXT, exts: d.rp.EXTS.map((e) => `.${e}`).join(","),
    ai_on: c.ai_on, can_read: files.some((f) => T(f.ok)), reading: ["queued", "reading"].includes(s(k(st, "status"))), has_read: c.has_read, locked: !c.can_act, mname: c.mname,
    upload_url: d.urlFor("csf_report_upload", { pid: c.pid, fy: c.fy, month: c.month }), read_url: d.urlFor("csf_report_read", { pid: c.pid, fy: c.fy, month: c.month }),
    status_url: d.urlFor("csf_report_status", { pid: c.pid, fy: c.fy, month: c.month }),
    pay_note: "If the report shows pay or names staff, drop in only its CSF pages.",
    screen_note: `The files are screened before AI+ reads them, and kept with ${c.mname} so your BU CEO can open the page a figure came from. A figure AI+ fills in is a draft until you confirm it, and OneHR checks every figure is really in the files.` };
}

export function pickCard(c: ChatCtx, r: Row): Dict {
  const it = k(r, "item");
  const opts = (k(k(r, "alt"), "cands") as Dict[]).map((cd) => ({ i: k(cd, "i"), v: fval(k(cd, "value"), get(it, "unit"), c.deps.unitDisplay), l: k(cd, "l"), w: k(cd, "label"), quote: k(cd, "quote") }));
  return { type: "pick", key: k(r, "key"), title: `${title(r)} · ${c.mname}`, opts, url: c.deps.urlFor("csf_report_pick", { pid: c.pid, fy: c.fy, month: c.month, kind: k(r, "kind"), iid: k(r, "id") }) };
}

export function confirmChip(c: ChatCtx, r: Row, label: string | null = null): Dict {
  return chip(T(label) ? (label as string) : `Confirm ${T(code(r)) ? code(r) : s(k(r, "name"))}`, null, s(k(r, "key")), false,
    { act: { url: c.deps.urlFor("csf_coord_confirm", { pid: c.pid, fy: c.fy, month: c.month, kind: k(r, "kind"), iid: k(r, "id") }), fields: { on: "1" } }, after: { intent: "after_confirm", key: k(r, "key") } });
}

/** The lines of the report that name this row: [{l, w, q, field}]. */
export function reportQuotes(r: Row, c: ChatCtx): Dict[] {
  const dr = k(r, "draft");
  const out: Dict[] = [];
  const seen = new Set<string>();
  if (dr === null) return out;
  const files = k(c.t, "files");
  const letters = k(c.t, "letters");
  const add = (fid: unknown, pg: unknown, q: unknown, field: string): void => {
    const fl = isDict(files) && typeof fid === "string" ? get(files, fid) : isDict(files) ? get(files, s(fid)) : null;
    if (!T(q) || fl === null || T(k(fl, "removed_at"))) return;
    const sk = JSON.stringify([fid, pg, q]);
    if (seen.has(sk)) return;
    seen.add(sk);
    out.push({ l: T(get(letters, s(fid))) ? get(letters, s(fid)) : "", w: pageLabel(k(fl, "ext"), pg), q: s(q), field });
  };
  const vals = draftValues(dr);
  const src = T(vals._src) ? (vals._src as Dict) : {};
  for (const [f, sc] of Object.entries(src)) if (isDict(sc)) add(get(sc, "file_id"), get(sc, "page"), get(sc, "quote"), f);
  if (T(k(dr, "file_id"))) add(k(dr, "file_id"), k(dr, "page"), k(dr, "quote"), "main");
  const alt = draftAlt(dr);
  if (alt) for (const cd of alt.cands as Dict[]) add(get(cd, "file_id"), get(cd, "page"), get(cd, "quote"), T(get(alt, "field")) ? s(get(alt, "field")) : "main");
  return out;
}

export function monthCountsWords(c: ChatCtx): string {
  return progressWords(c.cn);
}

export function helloWords(c: ChatCtx): string {
  const ident = c.deps.welcomeIdentity(c.u);
  return ident ? `${s(k(ident, "greeting"))} ${s(k(ident, "first_name"))}.` : "Hello.";
}

export function ocOpenWords(c: ChatCtx): [string, Dict] | null {
  if (c.plan === null || c.owner) return null;
  if (c.deps.setupStage(c.plan) !== "setup") return null;
  const rows = c.deps.ownersToConfirm(c.plan, c.u).filter((x) => T(get(x, "can")) && ["kpi", "ap", "contrib"].includes(s(k(x, "slot"))));
  if (!rows.length) return null;
  const x = rows[0] as Dict;
  const parts = s(k(x, "line")).split(", ");
  const line = parts[parts.length - 1] as string;
  const key = `${k(x, "slot") === "ap" ? "ap" : "k"}${s(k(x, "line_id"))}`;
  const num = rows.length;
  return [`${num} ${num === 1 ? "owner" : "owners"} to confirm. Start with ${line}.`, chip("Start", null, key, false, { client: "oc_open" })];
}

export function doGreet(c: ChatCtx): Dict {
  const d = doGreetInner(c);
  const w = ocOpenWords(c);
  if (w) {
    d.say = `${s(d.say)} ${w[0]}`;
    d.chips = [w[1], ...((d.chips as Dict[] | undefined) ?? [])];
  }
  return d;
}

function lockedWhy(c: ChatCtx, mn: string, openWord: string): string {
  return c.status === "approved" ? `${mn} is approved, so it is read-only` : c.all_sent ? `${mn} ${openWord}` : `${mn} is not open yet`;
}

export function doGreetInner(c: ChatCtx): Dict {
  const mn = c.mname;
  const hi = helloWords(c);
  if (!c.can_act) return reply(`${hi} ${lockedWhy(c, mn, "is with your BU CEO and locked here")}. I can still tell you what is in the list.`, null, baseChips(c));
  const num = n(c.cn.cards);
  const cards = !c.has_read ? [uploadCard(c)] : [];
  if (c.has_read || c.rows.some((r) => T(k(r, "has_value")) && !T(k(r, "drafted")))) {
    const say = `${hi} ${monthCountsWords(c)}. ${n(c.cn.cards_done) < num ? "Where shall we start?" : "That is every card."}`;
    return reply(say, cards, [...baseChips(c, 3), ...(c.has_read ? [chip("Replay the read", null, null, false, { client: "replay" })] : [])]);
  }
  return reply(`${hi} ${mn} has ${plural(num, "card")}. Upload the month's report and I'll fill them, or we can go card by card.`, cards, [chip("Go card by card", "next"), chip("What does AI+ read?", "what_read")]);
}

export function doGreetOwner(c: ChatCtx, fileRead: boolean = OWNER_FILE_READ): Dict {
  const mn = c.mname;
  const hi = helloWords(c);
  if (!c.can_act) return reply(`${hi} ${lockedWhy(c, mn, "is with your BU CEO and locked here")}. I can still tell you what is on your cards.`, null, baseChips(c));
  const num = n(c.cn.cards);
  let say = `${hi} ${mn} has ${plural(num, "card")} for you.`;
  if (T(c.cn.cards_done)) say += ` ${monthCountsWords(c)}.`;
  if (fileRead) say += OWNER_GREET_FILE;
  let chips: Dict[] = T(c.cnt.look) ? [chip("Start with what needs me", "next")] : [];
  let room = 2;
  if (fileRead && c.ai_on) {
    const pend = c.deps.ev.pendingSuggestions(c);
    if (pend.length) {
      const [r0, rd0] = pend[0] as [Row, Dict];
      const f0 = c.db.evidenceFileName(k(rd0, "evidence_file_id"));
      say += ` I read ${f0 !== null ? f0 : "your file"} for ${c.deps.ev.rowTag(r0)} and have a suggestion.`;
      chips = [chip(`See the suggestion for ${c.deps.ev.rowTag(r0)}`, "ev_result", s(k(r0, "key")), true, { read: k(rd0, "id") }), ...chips];
      room = 1;
    }
  }
  return reply(say, null, [...chips, ...baseChips(c, 3).filter((x) => x.intent !== "next").slice(0, room)]);
}

/** the owner's "Draft the remark": the model is the injected `aiFill`; nothing is written here. */
export async function doDraftOwner(c: ChatCtx, key: string | null, cur: string | null, notesIn: string | null, outcome: string[]): Promise<Dict> {
  const r = c.by_key.get(T(key) ? key : cur);
  if (r === undefined) return reply("Which card? Open one, then ask me again.", null, baseChips(c, 3));
  const t = title(r);
  const nextChip = (): Dict => chip("Next that needs me", "next", s(k(r, "key")));
  if (k(r, "kind") !== "kpi") return focusReply(c, r, `I draft the remark of a KPI. ${t} has its note in the row: write it there.`, null, [nextChip()]);
  if (!T(k(r, "editable")) || !c.can_act) return focusReply(c, r, `${t} is locked, so I can't draft into it.`, null, baseChips(c, 3));
  const notes = pyStrip(T(notesIn) ? (notesIn as string) : "");
  if (!notes) {
    outcome[0] = "no notes";
    return focusReply(c, r, `Type a few words about ${t} in its remark box first (what moved, and why), then ask me again. I only use what you write and the card's own figures.`, null,
      [chip("I'll type it", null, s(k(r, "key")), false, { client: "focus_input", field: "explanation" }), nextChip()]);
  }
  if (!c.ai_on) {
    outcome[0] = "no AI";
    return focusReply(c, r, "AI+ isn't switched on here, so I can't draft it. Write the remark in the row yourself.", null, [nextChip()]);
  }
  c.db.commit();
  const payload = await c.deps.aiFill(c.u, k(r, "raw"), c.month, notes);
  if (!T(get(payload, "ok"))) {
    outcome[0] = T(get(payload, "blocked")) ? "draft refused" : "no draft";
    const say = T(get(payload, "say")) ? s(get(payload, "say")) : T(get(payload, "error")) ? s(get(payload, "error")) : "AI+ couldn't draft it just now. Write the remark in the row yourself.";
    return focusReply(c, r, say, null, [nextChip()]);
  }
  const pr = T(get(payload, "proposal")) ? (get(payload, "proposal") as Dict) : {};
  const expl = pyStrip(T(get(pr, "explanation")) ? s(get(pr, "explanation")) : "");
  if (!expl) {
    outcome[0] = "nothing to draft";
    return focusReply(c, r, "Your words don't say enough for a remark. Add what moved and why in the remark box and ask me again.", null, [nextChip()]);
  }
  outcome[0] = "drafted a remark";
  return focusReply(c, r, "Drafted in the row from your words. Check it, then save.", null,
    [chip(`Save ${T(code(r)) ? code(r) : s(k(r, "name"))}`, null, s(k(r, "key")), false, { client: "save" }), nextChip()], { fill: { key: k(r, "key"), remark: expl, src_label: "your words" } });
}

export function drafted_figure(r: Row, dr: unknown): boolean {
  if (draftAlt(dr)) return true;
  const v = draftValues(dr);
  const val = v[MAIN_FIELD[s(k(r, "kind"))] as string];
  return !(val === null || val === undefined || val === "");
}

const flat = (x: unknown): string => pySplit(s(x)).join(" ");

export function filledCount(c: ChatCtx): number {
  let num = 0;
  for (const r of c.rows) {
    const dr = k(r, "draft");
    if (dr === null || ["pushed", "owner_done"].includes(s(k(r, "dstate"))) || !["ok", "needs_look"].includes(s(k(r, "check"))) || T(get(r, "clash"))) continue;
    if (T(get(r, "not_due"))) {
      if (T(k(r, "required")) && T(flat(draftValues(dr).explanation === null || draftValues(dr).explanation === undefined || draftValues(dr).explanation === "" || !T(draftValues(dr).explanation) ? "" : draftValues(dr).explanation))) num += 1;
      continue;
    }
    if (drafted_figure(r, dr)) num += 1;
  }
  return num;
}

export function remarkOnlyCount(c: ChatCtx): number {
  let num = 0;
  for (const r of c.rows) {
    const dr = k(r, "draft");
    if (dr === null || ["pushed", "owner_done"].includes(s(k(r, "dstate"))) || !["ok", "needs_look"].includes(s(k(r, "check"))) || T(get(r, "clash")) || T(get(r, "not_due"))) continue;
    if (!drafted_figure(r, dr) && T(draftValues(dr))) num += 1;
  }
  return num;
}

export function clashCount(c: ChatCtx): number {
  return c.rows.filter((r) => k(r, "gap") === "clash" && isCard(r)).length;
}

export function ref(r: Row): string {
  return k(r, "kind") !== "ind" ? askRef(r) : "Indicator";
}

export function refTitle(r: Row): string {
  return pyStrip(`${ref(r)} ${s(k(r, "name"))}`);
}

/** (the report's words for this field, trimmed to about 90 characters, and the page it is on). */
export function quoteOf(r: Row, field: string): [string, string] {
  const ai = T(get(r, "ai")) ? (get(r, "ai") as Dict) : {};
  const srcs = get(ai, "src");
  const src0 = T(srcs) ? get(srcs, field) : null;
  const src = (T(src0) ? src0 : T(get(ai, "main")) ? get(ai, "main") : {}) as Dict;
  let q = flat(T(get(src, "quote")) ? get(src, "quote") : "");
  if (q.includes("|")) q = q.split("|").map((x) => pyStrip(x)).filter((x) => x).join(", ");
  if (pyLen(q) > 90) q = `${pyRstrip(pyHead(q, 89)).replace(/[ ,;:.-]+$/, "")}…`;
  return [q, T(get(src, "label")) ? s(get(src, "label")) : ""];
}

export function cite(q: string, pg: string): string {
  if (q) return `“${q}”${pg ? ` (${pg})` : ""}`;
  return pg ? `the report (${pg})` : "the report";
}

export function playSay(c: ChatCtx, r: Row): string | null {
  const d = c.deps;
  if (!T(get(r, "drafted")) || T(get(r, "clash")) || T(get(r, "alt")) || ["pushed", "owner_done"].includes(s(k(r, "dstate"))) || !T(k(k(r, "item"), "editable")) || !T(get(r, "ai"))) return null;
  const fvw = T(k(r, "from_view")) ? k(r, "from_view") : {};
  if (!T(get(fvw, "chips"))) return null;
  const kind = s(k(r, "kind"));
  const rem = flat(T(col(k(k(r, "item"), "row"), REM_FIELD[kind] as string)) ? col(k(k(r, "item"), "row"), REM_FIELD[kind] as string) : "");
  const t = refTitle(r);
  const remq = rem ? ` Remark from the report: “${pyRstrip(rem.slice(0, 200)).replace(/[ .]+$/, "")}”.` : "";
  if (T(get(r, "optional"))) {
    if (!rem) return null;
    const [q, pg] = quoteOf(r, REM_FIELD[kind] as string);
    return `${t}. It isn't due in ${c.mname}, so it takes a remark. The report says ${cite(q, pg)}.${remq}`;
  }
  if (!T(k(r, "has_value"))) return null;
  const [q, pg] = quoteOf(r, FIG_FIELD[kind] as string);
  const fig = figText(r, d);
  let put: string;
  if (kind === "kpi") {
    const ach = get(T(get(r, "v")) ? get(r, "v") : {}, "ach");
    put = `so I'm putting in ${fig}${T(ach) ? `: ${s(ach)} of ${c.mname}'s plan` : ""}.`;
  } else if (kind === "ap") {
    put = `so I'm putting in ${fig}.`;
    const st = apStatus(k(r, "item"), k(k(r, "item"), "row"));
    if (T(st) && st !== null && st in AP_STATUS_LABEL) put += ` OneHR works it out as ${(AP_STATUS_LABEL[st] as string).toLowerCase()}.`;
  } else put = `so I'm putting in a reading of ${fig}.`;
  let say = `${t}. The report says ${cite(q, pg)}, ${put}`;
  if (kind === "kpi" && T(k(r, "needs_notes")) && !rem) say += ` It's ${stand(r, d)[1] || "behind plan"} year to date, so it needs a remark: I'll come back to it.`;
  else if (T(k(r, "gaps")) && !rem) say += ` It still needs ${(T(k(r, "need_words")) ? pyRstrip(s(k(r, "need_words")).replace("Still needed: ", "")).replace(/\.+$/, "") : "") || "something more"}: I'll come back to it.`;
  return say + remq;
}

export function playOf(c: ChatCtx): Dict[] {
  const out: Dict[] = [];
  for (const key of c.order) {
    const say = playSay(c, c.by_key.get(key) as Row);
    if (say) out.push({ key, say });
  }
  return out;
}

export function doReadPlay(c: ChatCtx, job: unknown, keysRaw: unknown, outcome: string[]): Dict {
  let jid = 0;
  if (typeof job === "number" && Number.isFinite(job)) jid = Math.trunc(job);   // S: int(4.5) is 4
  else if (typeof job === "boolean") jid = job ? 1 : 0;
  else if (typeof job === "string" && /^\s*[+-]?\d+\s*$/.test(job)) jid = Number(job);
  const row = jid && !isOwner(c) ? c.db.reportRead(jid, k(c.plan, "id"), c.month) : null;
  if (row === null) {
    outcome[0] = "refused (not this month's read)";
    return reply("That read isn't this month's.", null, [], null, null, null, false, { play: [], read_id: null });
  }
  let prog: Dict = {};
  try {
    const p = JSON.parse(T(k(row, "progress")) ? s(k(row, "progress")) : "{}");
    if (!isDict(p)) throw new PyError("AttributeError", "progress is not a dict");
    prog = p;
  } catch (e) {
    if (e instanceof PyError) throw e;
    prog = {};
  }
  const readKeys = new Set(((T(get(prog, "keys")) ? get(prog, "keys") : []) as unknown[]).map(s));
  let asked: unknown = [];
  try {
    asked = T(keysRaw) ? JSON.parse(s(keysRaw)) : [];
  } catch {
    asked = [];
  }
  const askedSet = new Set(Array.isArray(asked) ? asked.slice(0, 400).map(s) : []);
  const out: Dict[] = [];
  for (const key of c.order) {
    if (readKeys.has(key) && askedSet.has(key)) {
      const say = playSay(c, c.by_key.get(key) as Row);
      if (say) out.push({ key, say });
    }
  }
  outcome[0] = `${out.length} card${out.length === 1 ? "" : "s"}`;
  return reply("", null, [], null, null, null, false, { play: out, read_id: jid });
}

export function unreadPartsWords(c: ChatCtx): string {
  let sm: unknown;
  try {
    const v = JSON.parse(s(T(k(k(c.t, "read"), "summary")) ? k(k(c.t, "read"), "summary") : "null"));
    sm = T(v) ? v : {};
  } catch {
    return "";
  }
  if (!isDict(sm)) throw new PyError("AttributeError", "summary is not a dict");
  const num = n(T(sm.failed_parts) ? sm.failed_parts : 0) + (n(T(sm.skipped) ? sm.skipped : 0) ? 1 : 0);
  if (num <= 0) return "";
  return ` ${num} part${num === 1 ? "" : "s"} of the report couldn't be read: read it again to try ${num === 1 ? "it" : "them"}.`;
}

export function doAfterRead(c: ChatCtx): Dict {
  if (!c.has_read) return reply("The read didn't finish. Read it again, or fill in the list yourself.", null, [chip("Fill it in myself", "skip_report")]);
  const num = n(c.cn.cards);
  const filled = filledCount(c);
  const clash = clashCount(c);
  const gaps = c.order.filter((key) => T(k(c.by_key.get(key) as Row, "gap")));
  const remOnly = remarkOnlyCount(c);
  let say = `Done. I filled ${filled} of ${num} cards from the report, each with the page it came from${clash ? `; ${clash} ${clash === 1 ? "differs" : "differ"} from what you typed` : ""}.`;
  if (remOnly) say += ` On ${remOnly} more I found only a remark, so the figure is yours to put in.`;
  say += unreadPartsWords(c);
  const readId = k(k(c.t, "read"), "id");
  if (!gaps.length) {
    return reply(`${say} Nothing needs you. ${!T(c.gaps) ? `Here's ${c.mname} before you send it.` : ""}`, !T(c.gaps) ? [sendCard(c)] : [],
      [...baseChips(c, 3), chip("Replay the read", null, null, false, { client: "replay" })], null, null, null, true, { replay: true, read_id: readId, play: playOf(c) });
  }
  say += ` ${gaps.length} need${gaps.length === 1 ? "s" : ""} you; I've marked ${gaps.length === 1 ? "it" : "them"} in amber. First one:`;
  const d = describe(c, c.by_key.get(gaps[0]) as Row, say);
  d.refresh = true;
  d.replay = true;
  d.read_id = readId;
  d.play = playOf(c);
  d.chips = [...(d.chips as Dict[]).slice(0, 3), chip("Replay the read", null, null, false, { client: "replay" })];
  return d;
}

export function describeClash(c: ChatCtx, r: Row, leadIn = ""): Dict {
  const d = c.deps;
  const lead = leadIn ? `${leadIn} ` : "";
  const h = k(r, "clash");
  const kind = s(k(r, "kind"));
  const it = k(r, "item");
  const unit = get(it, "unit");
  const repFig = kind === "ap" ? `${fplain(k(h, "value"))}% done` : fval(k(h, "value"), unit, d.unitDisplay);
  const mine = figText(r, d);
  const mineBare = fplain(col(k(it, "row"), FIG_FIELD[kind] as string));
  const say = `${lead}${refTitle(r)}. I noticed the report gives ${s(T(k(r, "name")) ? k(r, "name") : "it").toLowerCase()} as ${repFig}${T(get(h, "label")) ? ` (${s(get(h, "label"))})` : ""}, but the box shows ${mine}, which you typed. Which one is correct?`;
  const url = d.urlFor("csf_report_clash", { pid: c.pid, fy: c.fy, month: c.month, kind, iid: k(r, "id") });
  const after = { intent: "after_confirm", key: k(r, "key") };
  const key = s(k(r, "key"));
  return focusReply(c, r, say, null, [
    chip(`${fplain(k(h, "value"))} · the report`, null, key, false, { act: { url, fields: { which: "report" } }, after }),
    chip(`${mineBare} · keep mine`, null, key, false, { act: { url, fields: { which: "mine" } }, after }),
    chip("I'll give the number", null, key, false, { client: "focus_input", field: FIG_FIELD[kind] }),
  ]);
}

export function describe(c: ChatCtx, r: Row, leadIn = ""): Dict {
  const d = c.deps;
  const t = title(r);
  const lead = leadIn ? `${leadIn} ` : "";
  const qs = reportQuotes(r, c);
  const key = s(k(r, "key"));
  const nextChip = (): Dict => chip("Next that needs me", "next", key);
  let chips: Dict[] = [];
  if (T(k(r, "alt"))) {
    const cands = k(k(r, "alt"), "cands") as Dict[];
    const c0 = cands[0] as Dict;
    const c1 = cands[1] as Dict;
    const unit = get(k(r, "item"), "unit");
    const say = `${lead}${t}: the report gives ${fval(k(c0, "value"), unit, d.unitDisplay)} on ${T(k(c0, "label")) ? s(k(c0, "label")) : "one page"} and ${fval(k(c1, "value"), unit, d.unitDisplay)} on ${T(k(c1, "label")) ? s(k(c1, "label")) : "another"}. Which one?`;
    const purl = d.urlFor("csf_report_pick", { pid: c.pid, fy: c.fy, month: c.month, kind: k(r, "kind"), iid: k(r, "id") });
    chips = cands.map((cd) => chip(`${fval(k(cd, "value"), unit, d.unitDisplay)} · ${T(k(cd, "label")) ? s(k(cd, "label")) : "p.?"}`, null, key, false,
      { act: { url: purl, fields: { which: s(k(cd, "i")) } }, after: { intent: "picked", key: k(r, "key") } }));
    chips.push(chip("Show me the lines", "where", key));
    return focusReply(c, r, say, null, chips.slice(0, 4));
  }
  if (k(r, "state") === "sent_back") {
    if (isOwner(c)) return focusReply(c, r, `${lead}${t}. Your BU CEO sent it back. Read the note under it, change what needs changing, then send ${c.mname} again.`, null, [nextChip()]);
    return focusReply(c, r, `${lead}${t}. Your BU CEO sent it back. Read the note under it, change what needs changing, then press Looks right.`, null, [confirmChip(c, r, "Looks right"), nextChip()]);
  }
  if (k(r, "dstate") === "pushed" && !isOwner(c)) {
    const dr = k(r, "draft");
    const since = dr !== null && T(k(dr, "pushed_at")) ? `, asked ${s(d.dayText(k(dr, "pushed_at")))}` : "";
    return focusReply(c, r, `${lead}${t} is with ${T(k(r, "pushed_to_title")) ? s(k(r, "pushed_to_title")) : "its owner"}${since}. Nothing for you to do until they send it.`, null, [nextChip()]);
  }
  if (get(r, "gap") === "clash") return describeClash(c, r, pyStrip(lead));
  if (T(get(r, "optional"))) {
    const whyNd = T(get(r, "target_follow")) ? "Its target is to follow: the BU has not set it yet, so it is not scored" : `It is not due in ${c.mname}`;
    if (T(get(r, "target_follow"))) {
      const picks = remarkPicks(c, r);
      return focusReply(c, r, `${lead}${t}. ${whyNd}, so it takes no figure. ${T(get(r, "remark_saved")) ? "Its remark is in." : "A remark is optional: tap one below, or type your own here."}`, null,
        [...picks.map((p) => chip(p, "remark_pick", key, false, { text: p })), nextChip()]);
    }
    return focusReply(c, r, `${lead}${t}. ${whyNd}, so nothing is asked of it: no figure and no remark.`, null, [nextChip()]);
  }
  if (!T(k(r, "has_value"))) {
    const v = k(r, "v");
    const tgt = k(r, "kind") === "kpi" && T(get(v, "l2")) ? ` ${s(get(v, "l2")).split(" · ")[0]}.` : "";
    let why = k(r, "check") === "not_in_report" ? "isn't in the report. " : "";
    if (why) why += "\u0001";
    let say: string;
    if (k(r, "kind") === "kpi") {
      say = `${lead}${t}: ${why}what was ${c.mname}'s figure?${tgt}`;
      chips = [chip("I'll type it", null, key, false, { client: "focus_input" })];
    } else if (k(r, "kind") === "ap" && apIsMeasured(k(r, "item"))) {
      const it = k(r, "item") as Dict;
      say = `${lead}${t}: ${why}what is ${apFigNoun(it)}${T(get(it, "target_unit")) ? ` in ${s(get(it, "target_unit"))}` : ""}? Its target is ${apMeasureLine(it, d.measureUnitDisplay)}. OneHR works out the % and on track, late or done from it.`;
      chips = [chip("I'll fill it in", null, key, false, { client: "focus_input" })];
    } else if (k(r, "kind") === "ap") {
      say = `${lead}${t}: ${why}how far along is it? Tell me its % done, for example “40%”. OneHR works out on track, late or done from its due date.`;
      chips = [chip("I'll fill it in", null, key, false, { client: "focus_input" })];
    } else {
      say = `${lead}Indicator ${s(k(r, "name"))}: ${why}what is ${c.mname}'s reading?${T(get(v, "l2")) ? ` ${s(get(v, "l2"))}.` : ""}`;
      chips = [chip("I'll type it", null, key, false, { client: "focus_input" })];
    }
    chips.push(chip("Skip for now", "next", key));
    say = say.replace(/\u0001([\p{L}\p{N}_])/gu, (_m, g: string) => g.toUpperCase());
    return focusReply(c, r, say, null, chips);
  }
  const fig = figText(r, d);
  const [lab, words] = stand(r, d);
  const standing = lab && k(r, "kind") === "kpi" ? `${fig} puts ${code(r) || s(k(r, "name"))} at ${lab}${words ? `: ${words} year to date` : ""}.` : fig ? `${t}: ${fig}.` : `${t}.`;
  if (remarkGap(r)) {
    const src = qs.length ? ` The report has lines for it (${[...new Set(qs.map((q) => `${s(q.l)} ${s(q.w)}`))].sort().join(", ")}).` : "";
    let say = `${lead}${standing} ${T(k(r, "needs_notes")) ? "Off plan, so it needs a remark." : "It needs a remark."}${src}`;
    if (isOwner(c) && c.ai_on) say += ` Jot a few words about ${T(k(r, "needs_notes")) ? "why" : "the month"} in its remark box and I can turn them into a remark.`;
    if (qs.length && c.ai_on) {
      say += " Shall I draft the remark from it?";
      chips = [chip("Draft the remark from the report", "draft_why", key, true)];
    }
    chips.push(nextChip());
    return focusReply(c, r, say, null, chips);
  }
  if (T(k(r, "gaps"))) {
    const need = T(k(r, "need_words")) ? s(k(r, "need_words")) : (k(r, "gaps") as unknown[]).map(s).join("; ");
    return focusReply(c, r, `${lead}${t}. ${need.replace(/\.+$/, "")}.`, null, [nextChip()]);
  }
  if (T(k(r, "look_open"))) {
    return focusReply(c, r, `${lead}${t}. ${T(k(r, "reason")) ? s(k(r, "reason")) : "AI+ marked this figure as needing a look."}`, null, [confirmChip(c, r, "Looks right"), chip("Show me the lines", "where", key), nextChip()]);
  }
  if (T(k(r, "done"))) return focusReply(c, r, `${lead}${standing} It is done.`, null, [nextChip()]);
  return focusReply(c, r, `${lead}${t} ${s(k(r, "needs"))}.`, null, [nextChip()]);
}

/** '' when this row can be written to by this viewer, else the words for why not. */
export function whyLocked(c: ChatCtx, r: Row): string {
  if (k(r, "dstate") === "pushed") return "with its owner";
  if (!c.can_act || !T(k(r, "editable")) || k(r, "dstate") === "sent") return "locked";
  if (k(r, "kind") === "kpi" && get(k(r, "item"), "arrives") === "feed_live") return "fed live from its system";
  return "";
}

/** the quick remarks to offer for a not-due KPI that still needs its remark. */
export function remarkPicks(c: ChatCtx, r: Row): string[] {
  if (k(r, "kind") !== "kpi" || !T(get(r, "optional")) || whyLocked(c, r)) return [];
  if (T(get(r, "target_follow")) ? T(get(r, "remark_saved")) : T(get(r, "remark_in"))) return [];
  return T(get(r, "picks")) ? ([...(get(r, "picks") as unknown[])] as string[]) : [];
}

export function doNext(c: ChatCtx, cur = "", lead = ""): Dict {
  const look = c.order.filter((key) => k(c.by_key.get(key) as Row, "bucket") === "look");
  if (look.length) {
    let nxt = look[0] as string;
    if (c.order.includes(cur)) {
      const after = look.filter((key) => c.order.indexOf(key) > c.order.indexOf(cur));
      nxt = after.length ? (after[0] as string) : nxt;
    }
    return describe(c, c.by_key.get(nxt) as Row, lead);
  }
  const pre = lead ? `${lead} ` : "";
  if (!c.can_act) return reply(`${pre}Nothing is open for you in ${c.mname}.`, null, baseChips(c));
  if (T(c.cnt.owner)) {
    const no = n(c.cnt.owner);
    return reply(`${pre}Nothing else needs you. ${no} ${no === 1 ? "is" : "are"} with ${no === 1 ? "its owner" : "their owners"}.`.replace(/^Nothing/, "Nothing"), null, baseChips(c));
  }
  if (!T(c.gaps)) return reply(`${pre}All ${n(c.cn.cards)} cards are done and nothing needs you. Here's ${c.mname} before you send it.`, [sendCard(c)], baseChips(c, 2));
  return reply(`${pre}Nothing is left for me to point you to. ${sendTitle(c.rows, c.cnt, c.gaps)}`, null, baseChips(c));
}

export function doReady(c: ChatCtx): Dict {
  return reply(`There is nothing to confirm card by card: a card is done once its figure is in, and Send confirms what is done. ${monthCountsWords(c)}.`, null, baseChips(c));
}

const andJoin = (xs: string[]): string => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : (xs[0] as string));

export function doOffplan(c: ChatCtx): Dict {
  const rows = c.order.map((key) => c.by_key.get(key) as Row).filter((r) => isOffPlan(r, c.deps));
  if (!rows.length) return reply(`Nothing is off plan in ${c.mname} so far.`, null, baseChips(c));
  const lines = rows.slice(0, LIST_MAX).map((r) => {
    const [lab, words] = stand(r, c.deps);
    return { key: k(r, "key"), code: code(r), name: k(r, "name"), chip: lab, sub: words };
  });
  const lab = (r: Row): string => code(r) || s(k(r, "name"));
  const need = rows.filter((r) => T(k(r, "gaps")) && T(k(r, "needs_notes"))).map(lab);
  const have = rows.filter((r) => k(r, "kind") === "kpi" && T(k(r, "needs_notes")) && !T(k(r, "gaps"))).map(lab);
  let note = "";
  if (have.length) note += `${andJoin(have)} ${have.length === 1 ? "has" : "have"} its notes. `;
  if (need.length) note += `${andJoin(need)} still need${need.length === 1 ? "s" : ""} a remark.`;
  const card = { type: "offplan", title: `Off plan in ${c.mname} · ${rows.length}`, rows: lines, more: Math.max(0, rows.length - LIST_MAX), note: pyStrip(note) };
  return reply(`${plural(rows.length, "row is", "rows are")} off plan in ${c.mname}.`, [card], baseChips(c, 3));
}

export function doWhere(c: ChatCtx, key = ""): Dict {
  const r = key ? c.by_key.get(key) : undefined;
  if (r === undefined) {
    if (!c.has_read) return reply("There's no read yet, so there's no copy to show. Drop in the report first.", null, baseChips(c, 3));
    return reply("The files I read are listed in this panel. Tap a page link beside a figure (for example p.3) and I'll open that page on the right, with the line it came from marked.", null, baseChips(c, 3));
  }
  if (!c.has_read || !T(k(k(r, "from_view"), "chips"))) {
    return reply(`${title(r)} wasn't taken from the report: ${pyRstrip(T(k(r, "from")) ? s(k(r, "from")) : "nothing is in yet").replace(/\.+$/, "")}.`, null, baseChips(c, 3), k(r, "key"), k(r, "csf_no"));
  }
  return reply(`${title(r)} came from ${fromText(r)}. I've opened that page on the right, with the line marked.`, null, [chip("Next that needs me", "next", s(k(r, "key")))], k(r, "key"), k(r, "csf_no"), "source");
}

export function sourceBreakdown(rs: Row[]): string {
  const rep = rs.filter((r) => T(k(k(r, "from_view"), "chips"))).length;
  const own = rs.filter((r) => k(k(r, "from_view"), "word") === "Owner").length;
  const you = rs.length - rep - own;
  const bits: string[] = [];
  if (rep) bits.push(`${rep} from the report`);
  if (own) bits.push(`${own} from ${own === 1 ? "the owner" : "owners"}`);
  if (you) bits.push(`${you} typed by you`);
  return bits.join(" · ") || "none";
}

export function sendCard(c: ChatCtx): Dict {
  const kpis = c.rows.filter((r) => k(r, "kind") === "kpi" && !T(k(r, "sub")));
  const kp = kpis.filter((r) => !T(k(r, "not_due")));
  const nd = kpis.filter((r) => T(k(r, "not_due")) && !T(get(r, "target_follow")));
  const tf = kpis.filter((r) => T(get(r, "target_follow")));
  const ap = c.rows.filter((r) => k(r, "kind") === "ap");
  const ind = c.rows.filter((r) => k(r, "kind") === "ind");
  const lines: string[][] = [[`${plural(kp.length, "KPI")} due`, sourceBreakdown(kp)], [plural(ap.length, "action plan"), sourceBreakdown(ap)]];
  if (ind.length) lines.push([plural(ind.length, "indicator"), sourceBreakdown(ind)]);
  if (nd.length) {
    const words: string[] = [];
    for (const r of nd) {
      const it = k(r, "item");
      const w = csfKpiDue(get(it, "frequency"), c.month) && T(csfPlanNdWhy(get(it, "plan_nd"), c.month))
        ? csfPlanNdWords(get(it, "plan_nd"), c.month, MONTH_NAMES)
        : (FREQ_WORD[s(get(it, "frequency"))] ?? (T(get(it, "frequency")) ? s(get(it, "frequency")) : ""));
      if (w && !words.includes(w)) words.push(w);
    }
    lines.push([`Not due in ${c.mname}`, `${plural(nd.length, "KPI")}${words.length ? `: ${words.join(", ")}` : ""}`]);
  }
  if (tf.length) lines.push([TARGET_FOLLOW_WORDS, `${plural(tf.length, "KPI")}, not scored until the BU sets the target`]);
  const off = c.rows.filter((r) => k(r, "kind") === "kpi" && T(k(r, "needs_notes")));
  if (off.length) lines.push(["Off plan", `${andJoin(off.map((r) => code(r) || s(k(r, "name"))))}, all with notes`]);
  else lines.push(["Off plan", "none"]);
  if (isOwner(c)) {
    return { type: "send", title: `${c.mname} · ready to send`, lines: [...lines, ["Goes to", "the BU CEO, for review"]], button: `Send ${c.mname} to the BU CEO`, url: c.deps.urlFor("csf_checkin_submit", { fy: c.fy, month: c.month }) };
  }
  lines.push(["Goes to", "the BU CEO, for review"]);
  return { type: "send", title: `${c.mname} · ready to lock and submit`, lines, button: "Lock", url: c.deps.urlFor("csf_coord_send", { pid: c.pid, fy: c.fy, month: c.month }) };
}

export function doSend(c: ChatCtx): Dict {
  if (!c.can_act) {
    const why = c.status === "approved" ? `${c.mname} is approved, so it is read-only.` : c.all_sent ? `${c.mname} is with your BU CEO and locked here.` : `${c.mname} is not open yet.`;
    return reply(why, null, baseChips(c, 3));
  }
  if (T(c.gaps)) return reply(sendTitle(c.rows, c.cnt, c.gaps), null, baseChips(c, 4).filter((x) => x.intent !== "send").slice(0, 3));
  return reply(`All ${n(c.cn.cards)} cards are done and nothing needs you. Here's ${c.mname} before you send it.`, [sendCard(c)], c.rows.some((r) => isOffPlan(r, c.deps)) ? [chip("What's off plan?", "offplan")] : []);
}

export function doPicked(c: ChatCtx, key: string): Dict {
  const r = c.by_key.get(key);
  if (r === undefined) return reply("Picked.", null, baseChips(c, 3), null, null, null, true);
  const d = describe(c, r, "");
  d.refresh = true;
  return d;
}

export function doAfterConfirm(c: ChatCtx, key: string): Dict {
  const r = c.by_key.get(key);
  const d = r !== undefined && k(r, "bucket") === "look" ? describe(c, r, "Saved.")
    : doNext(c, key, r !== undefined && k(r, "bucket") === "done" ? `${title(r)} is done.` : "");
  d.refresh = true;
  return d;
}

export function doAfterConfirmAll(c: ChatCtx): Dict {
  return reply(`Done. ${monthCountsWords(c)}.`, null, baseChips(c), null, null, null, true);
}

export function doFiles(c: ChatCtx): Dict {
  return reply("", [uploadCard(c)]);
}

export function doSkipReport(c: ChatCtx): Dict {
  return doNext(c, "", "Fine, fill it in yourself.");
}

export function doWhatRead(c: ChatCtx): Dict {
  return reply(`I read PDF, Word, PowerPoint and Excel files, up to ${c.deps.rp.MAX_FILES}, against your frozen plan. Every figure I fill in shows its file and page, OneHR checks it is really in the file, `
    + "and nothing counts until you confirm it. As I read, I fill the cards in part by part, one by one while you watch, then ask only about what needs you. A KPI that is not due this month (every KPI is monthly; a month with no target of its own is not due) needs nothing from you, no figure and no remark. Scanned pages can't be read.",
  null, [chip("No report? I'll fill it in myself", "skip_report")]);
}
