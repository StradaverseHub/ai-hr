// OneHR CSF port, C5a-ii-1: the code-only half of the chat's "panel follows the row" layer (source_module_chat 1175-1635 at rev-a): quiet, load_json, clean_vals, stored_vals,
// why_cant_fill, join_and, refused_say, remark_owed / group_key / remark_owed_in_group / remark_owed_reply, do_remark_pick, do_after_row, clean_text, ap_fields, other_unit_word,
// notes_fields, _status_only, ref_key, match_text. Pure: no database, no model; handlers return the reply dict as data and write nothing.
// NOT here (see CSF-PORT.md "C5a-ii-1"): month_facts, check_say, do_free, do_draft_why (the model), is_bare_figure, fill_remark, check_typed / typed_say /
// typed_reply / do_row_typed, figure_fields, figure_guard, extract_fields, try_fill (they need RP.scale_step / unit_step / figure_in_quote, CK.typed_check, ap_planned_words_one), dispatch, register.
// Parity oracle: scripts/onehr-parity/csf/csf_c5a2.py.
import { AP_STATUSES, apIsMeasured } from "./csf-action-status";
import { MIN_EXPLAIN_WORDS, apField, col, fplain, needs3, words } from "./csf-checkin-pure";
import { TYPED_FIELDS } from "./csf-checkin-save";
import { type ChatCtx, baseChips, chip, code, describe, doNext, focusReply, reply, reportQuotes, title, whyLocked } from "./csf-chat-view";
import { RULES, VAL_MAX, VALS_MAX_CHARS, apFigNoun, pyRe, wordsAskNotRemark } from "./csf-chat-text";
import { type Dict, isDict, pyStr, rowKey, truthy } from "./csf-py";
import { pyHead, pyLen, pySplit, pyStrip } from "./csf-pytext";

type Row = Dict;
const nul = (x: unknown): unknown => (x === undefined ? null : x);
const get = (d: unknown, key: string): unknown => (isDict(d) && Object.hasOwn(d, key) ? nul(d[key]) : null);
const k = (d: unknown, key: string): unknown => rowKey(d, key);
const T = truthy;
const s = pyStr;
const g = (rx: RegExp): RegExp => new RegExp(rx.source, rx.flags.includes("g") ? rx.flags : `${rx.flags}g`);
/** re.escape for a pattern the pyRe translation reads (only the characters a `u`-flag RegExp lets a backslash escape). */
const esc = (t: string): string => t.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
/** s.strip(chars) */
export function stripChars(t: string, chars: string): string {
  const a = [...t];
  let i = 0;
  let j = a.length;
  while (i < j && chars.includes(a[i] as string)) i++;
  while (j > i && chars.includes(a[j - 1] as string)) j--;
  return a.slice(i, j).join("");
}
const collapse = (t: string): string => pySplit(t).join(" ");

/** an answer the script ignores (nothing to say): no turn in the log. */
export function quiet(): Dict {
  return reply("", null, null, null, null, null, false, { quiet: true });
}

/** the JSON object in `text` (a dict), or null; over `cap` code points is refused. */
export function loadJson(text: unknown, cap: number = VALS_MAX_CHARS): Dict | null {
  if (!T(text) || pyLen(s(text)) > cap) return null;
  let d: unknown;
  try {
    d = JSON.parse(s(text));
  } catch {
    return null;
  }
  return isDict(d) ? d : null;
}

/** the box values a turn carries, kept to the boxes that row's own save form has (strings, cut at VAL_MAX). */
export function cleanVals(kind: string, raw: unknown): Dict {
  const out: Dict = {};
  if (!isDict(raw)) return out;
  for (const f of (TYPED_FIELDS[kind] as readonly string[])) {
    let v = nul(raw[f]);
    if (typeof v === "number") v = fplain(v);
    if (typeof v === "string") out[f] = pyHead(v, VAL_MAX);
  }
  return out;
}

/** the row's boxes as the page draws them: the strings its save form would post. */
export function storedVals(r: Row): Dict {
  const it = k(r, "item");
  const row = k(it, "row");
  const out: Dict = {};
  for (const f of (TYPED_FIELDS[k(r, "kind") as string] as readonly string[])) {
    if (f === "trigger_declared") {
      if (get(it, "trigger_level") === null) out[f] = T(col(row, "trigger_fired")) ? "1" : "0";
      continue;
    }
    if (k(r, "kind") === "ap" && (f === "actual" || f === "pct_done") && f !== apField(it)) continue;
    const v = col(row, f);
    out[f] = ["actual", "pct_done", "reading"].includes(f) ? fplain(v) : T(v) ? s(v) : "";
  }
  return out;
}

/** '' when the row's boxes can be filled, else the words for why not. */
export function whyCantFill(c: ChatCtx, r: Row): string {
  const why = whyLocked(c, r);
  if (why) return why;
  if (k(r, "kind") === "kpi" && (T(k(r, "not_due")) || T(get(r, "optional")))) return T(get(r, "target_follow")) ? "target to follow" : "not due this month";
  return "";
}

/** "a, b and c". */
export function joinAnd(items: readonly unknown[]): string {
  const xs = items.filter((x) => T(x)).map(s);
  if (xs.length === 1) return xs[0] as string;
  return xs.length > 0 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1] as string}` : "";
}

/** Confirm was refused: what the row still needs and the FIRST box to go to. */
export function refusedSay(c: ChatCtx, r: Row): [string, string] {
  void c;
  const it = k(r, "item");
  const trip = T(k(r, "has_value")) ? needs3(k(r, "kind") as string, it, k(it, "row"), get(it, "view") as Dict | null) : [];
  let words_: string;
  let first: string;
  let fields: string[];
  if (trip.length > 0) {
    words_ = joinAnd(trip.map((x) => x[1]));
    first = (trip[0] as [string, string, string])[2];
    fields = trip.map((x) => x[2]);
  } else {
    const kind = k(r, "kind") as string;
    words_ = ({ kpi: "its figure", ap: apIsMeasured(it) ? `its ${apFigNoun(it)}` : "its % done", ind: "its reading" } as Record<string, string>)[kind] as string;
    const fl = get(r, "fields");
    first = T(fl) ? s((fl as unknown[])[0]) : "";
    fields = [];
  }
  const how = fields.includes("pct_done") ? " Type it here (say \"40%\") or in the box outlined in red, then press Looks right again."
    : " Tell me here or type it in the box outlined in red, then press Looks right again.";
  return [`**${code(r) || s(k(r, "name"))} isn't settled yet:** it still needs ${words_}.${how}`, first];
}

/** a saved KPI or action plan whose figure box is open and holds a figure but whose remark box is open and empty. */
export function remarkOwed(r: Row): boolean {
  if (!["kpi", "ap"].includes(k(r, "kind") as string) || !T(k(r, "editable")) || !T(k(r, "has_value")) || T(get(r, "optional"))) return false;
  const v = get(r, "v");
  if (T(v) && T(get(v, "ro"))) return false;
  const colName = k(r, "kind") === "kpi" ? "explanation" : "note";
  const x = col(k(k(r, "item"), "row"), colName);
  return collapse(T(x) ? s(x) : "") === "";
}

/** the page's group of a row: [`k`, its KPI's id] or [`tail`, its CSF's tail]. */
export function groupKey(c: ChatCtx, r: Row): [string, unknown] {
  const kids = new Set<string>();
  for (const x of c.by_key.values()) if (k(x, "kind") === "kpi" && !T(get(x, "sub"))) kids.add(JSON.stringify(k(x, "id")));
  if (k(r, "kind") === "kpi" && !T(get(r, "sub"))) return ["k", k(r, "id")];
  if (kids.has(JSON.stringify(get(r, "parent_kid")))) return ["k", get(r, "parent_kid")];
  return ["tail", get(r, "csf_no")];
}

/** the first card, in table order, of the row's group that owes a remark; this row first when it does. */
export function remarkOwedInGroup(c: ChatCtx, r: Row): Row | null {
  if (remarkOwed(r)) return r;
  const gk = JSON.stringify(groupKey(c, r));
  for (const key of c.order) {
    const xr = c.by_key.get(key);
    if (xr !== undefined && xr !== r && JSON.stringify(groupKey(c, xr)) === gk && remarkOwed(xr)) return xr;
  }
  return null;
}

/** "Saved." and the remark it still wants, staying on the row. */
export function remarkOwedReply(c: ChatCtx, r: Row): Dict {
  const t = title(r);
  const chips: Dict[] = [];
  if (!c.owner && k(r, "kind") === "kpi" && T(get(r, "remark_needed")) && c.ai_on && reportQuotes(r, c).length > 0) {
    chips.push(chip("Draft the remark from the report", "draft_why", s(k(r, "key")), true));
  }
  const canDraft = chips.length > 0 || (c.owner && k(r, "kind") === "kpi" && c.can_act && c.ai_on);
  const say = `Saved. Add a remark for ${t}: type it in the box${canDraft ? ", or I can draft it" : ""}.`;
  chips.push(chip("Next that needs me", "next", s(k(r, "key"))));
  return focusReply(c, r, say, null, chips);
}

/** a quick remark the person tapped for a not-due KPI: its words go in the row's remark box and the page saves the row through its own save. */
export function doRemarkPick(c: ChatCtx, key: string, msg: string, outcome: string[]): Dict {
  const r = c.by_key.get(key);
  const next = (x: Row): Dict[] => [chip("Next that needs me", "next", s(k(x, "key")))];
  if (r === undefined || k(r, "kind") !== "kpi" || !T(get(r, "optional"))) {
    outcome[0] = "pick refused (not a not-due KPI)";
    return reply("That one isn't waiting for a remark.", null, baseChips(c, 3));
  }
  const why = whyLocked(c, r);
  if (why) {
    outcome[0] = `pick refused (${why})`;
    return focusReply(c, r, `${title(r)} is ${why}, so I can't fill it.`, null, baseChips(c, 3));
  }
  const picks = (T(get(r, "picks")) ? get(r, "picks") : []) as unknown[];
  if (!picks.includes(msg)) {
    outcome[0] = "pick refused (not one of its remarks)";
    return focusReply(c, r, `That isn't one of the quick remarks for ${title(r)}. Type its remark here instead.`, null, next(r));
  }
  outcome[0] = "remark picked";
  return focusReply(c, r, `Putting “${msg}” in the remark of ${title(r)} and saving it.`, null, next(r),
    { fill: { key: k(r, "key"), fields: { explanation: msg }, src_label: "your pick", no_mark: true }, auto_save: true });
}

/** the page came back from the row's own Save, Confirm or pick: say Saved or confirmed and what the row (or the next row the page opened) wants. */
export function doAfterRow(c: ChatCtx, key: string, kind: string, opened: string, refused = false): Dict {
  const r = c.by_key.get(key);
  if (r === undefined) return quiet();
  let d: Dict;
  if (kind === "pick") d = describe(c, r, "Picked.");
  else if (kind === "confirm") {
    const it = k(r, "item");
    if (refused && k(r, "dstate") === "draft" && k(r, "bucket") !== "done" && !T(k(r, "alt")) && T(k(it, "editable")) && (T(k(r, "gaps")) || !T(k(r, "has_value")))) {
      const [say, first] = refusedSay(c, r);
      d = focusReply(c, r, say, null, [chip("I'll fill it in", null, s(k(r, "key")), false, { client: "focus_input", field: first }), chip("Next that needs me", "next", s(k(r, "key")))]);
    } else if (k(r, "bucket") === "done") {
      const lead = `${title(r)} is done.`;
      const nx = T(opened) && opened !== key ? c.by_key.get(opened) : undefined;
      d = nx !== undefined && k(nx, "bucket") === "look" ? describe(c, nx, lead) : doNext(c, key, lead);
    } else if (k(r, "dstate") === "draft") {
      d = focusReply(c, r, `${title(r)} is not settled. Change it if you need to, then press Looks right.`, null, [chip("Next that needs me", "next", s(k(r, "key")))]);
    } else return quiet();
  } else if (k(r, "bucket") === "done" && remarkOwedInGroup(c, r) !== null) d = remarkOwedReply(c, remarkOwedInGroup(c, r) as Row);
  else if (k(r, "bucket") === "done") d = doNext(c, key, "Saved.");
  else d = describe(c, r, "Saved.");
  const fo = d.focus;
  if (T(fo) && [key, opened].includes((fo as Dict).key as string)) d.stay = true;
  return d;
}

// ---- the chat fills the row: the coordinator's own values, taken out of his message by plain rules (no model) ----
export const LEAD_RE = pyRe(String.raw`^\W*(?:who|what|whats|which|why|when|where|how|is|are|do|does|did|can|could|should|would|will|show|list|tell|give|open|confirm|push|send|submit|draft|` +
  String.raw`write|next|start|begin|go|hi|hello|hey|good|please|read|explain|help|ask|take|check|view|find|yes|yep|yeah|ok|okay|no|thanks|thank)\b`, true);
export const PCT_RE = pyRe(String.raw`(?<![\w.])(\d{1,3}(?:\.\d+)?)\s*(?:%|percent\b|pct\b)(?:\s*(?:done|complete|completed))?`, true);
export const BARE_RE = pyRe(String.raw`^\W*(\d{1,3}(?:\.\d+)?)\W*(?:done|complete|completed)?\W*$`, true);
export const NOTE_RE = pyRe(String.raw`\b(because(?: of)?|due to|owing to|waiting (?:on|for)|as(?!\s+(?:of|at|per|far|soon|well|long|many|much)\b))\b`, true);
export const FILLER_RE = pyRe(String.raw`^\W*(?:(?:it|this|that)\s+)?(?:(?:is|are|was|now|currently|at|about|around|'s)\b\W*)+`, true);
export const STATUS_RES: readonly (readonly [string, RegExp])[] = AP_STATUSES.map(([key, lab]) => [key, pyRe(String.raw`\b` + pySplit(lab.toLowerCase()).map(esc).join(String.raw`[\s_-]+`) + String.raw`\b`, true)] as const);
export const AP_FIG_RE = pyRe(String.raw`(?<![\w.,])(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?)(?![\w.,]*\d)(?!\s*%)`, false);
export const AP_FIG_PCT_RE = pyRe(String.raw`(?<![\w.,])(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?)(?![\w.,]*\d)`, false);
export const UNIT_WORD_RE = pyRe(String.raw`(?<![\w.])\d[\d,]*(?:\.\d+)?\s*([A-Za-z]{2,})\b`, false);
export const UNIT_OK = new Set(["percent", "pct", "done", "complete", "completed", "mil", "million", "mn", "bil", "billion", "bn", "thousand", "of", "at", "is", "in", "on", "out", "for", "and", "the", "to", "by", "as",
  "rm", "myr", "usd", "sgd", "pts", "points", "percentage"]);
export const UNIT_ONE = new Set(["project", "unit", "day", "case", "deal", "person", "people", "hour", "week", "month", "year", "launch", "site", "lot", "customer", "staff", "head", "headcount"]);
export const UNIT_NOT = new Set(["this", "thus", "was", "has", "its", "plus", "less", "across", "always", "towards", "whereas", "unless", "yes", "basis"]);

/** the message without the row's own number ('1.1', 'AP 1.3', '1.5 AP 1.3'), spaces folded. */
export function cleanText(msg: string, r: Row): string {
  let t = msg;
  const pats = [code(r), ...(T(k(r, "label")) ? [s(k(r, "label"))] : [])].filter((p) => T(p));
  const uniq = [...new Set(pats)].sort((a, b) => pyLen(b) - pyLen(a));
  for (const cd of uniq) {
    const pat = String.raw`(?<![\w.])` + pySplit(cd).map(esc).join(String.raw`\s*`) + String.raw`(?![\w]|\.\d)`;
    t = t.replace(g(pyRe(pat, true)), " ");
  }
  return collapse(t);
}

/** ['ok', {pct_done | actual, note}] read out of an action plan message, ['ask', words] for two figures, or null when it gives none. */
export function apFields(c: ChatCtx, r: Row, text: string): [string, string | Dict] | null {
  void c;
  const it = k(r, "item") as Dict;
  const m = NOTE_RE.exec(text);
  const head = m ? text.slice(0, m.index) : text;
  if (apIsMeasured(it)) {
    const figs: string[] = [];
    const tu = pyStrip(T(get(it, "target_unit")) ? s(get(it, "target_unit")) : "");
    const pctUnit = tu === "%";
    const figRx = g(pctUnit ? AP_FIG_PCT_RE : AP_FIG_RE);
    for (const fm of head.matchAll(figRx)) if (!figs.includes(fm[1] as string)) figs.push(fm[1] as string);
    if (figs.length > 1) {
      return ["ask", `I read more than one figure (${figs.join(" and ")}). Which one is ${title(r)}'s ${apFigNoun(it)}${T(get(it, "target_unit")) ? ` in ${s(get(it, "target_unit"))}` : ""}?`];
    }
    if (figs.length === 0) return null;
    const fields: Dict = { actual: fplain(Number((figs[0] as string).replaceAll(",", ""))) };
    let rest = head.replace(figRx, " ");
    if (tu) rest = rest.replace(g(pyRe(String.raw`(?<!\w)${esc(tu)}(?!\w)`, true)), " ");
    for (const [, rx] of STATUS_RES) rest = rest.replace(g(rx), " ");
    let note: string;
    if (m) note = (m[1] as string).toLowerCase().startsWith("waiting") ? text.slice(m.index) : text.slice(m.index + m[0].length);
    else note = collapse(rest.replace(/[,;:]+/g, " ")).replace(FILLER_RE, "");
    if (!m && words(note) < 3) note = "";
    note = stripChars(collapse(note), " ,;:.-");
    if (note) fields.note = pyHead(note, VAL_MAX);
    return ["ok", fields];
  }
  const pcts: string[] = [];
  for (const pm of text.matchAll(g(PCT_RE))) if (!pcts.includes(pm[1] as string)) pcts.push(pm[1] as string);
  if (pcts.length > 1) return ["ask", `I read more than one percentage (${pcts.join("%% and ")}%). Which one is ${title(r)}'s % done?`];
  const fields: Dict = {};
  let rest = head.replace(g(PCT_RE), " ");
  if (pcts.length > 0) fields.pct_done = fplain(Number(pcts[0]));
  else {
    const mb = BARE_RE.exec(head);
    if (mb) {
      fields.pct_done = fplain(Number(mb[1]));
      rest = "";
    }
  }
  for (const [, rx] of STATUS_RES) rest = rest.replace(g(rx), " ");
  if (Object.keys(fields).length === 0) return null;
  let note: string;
  if (m) {
    note = (m[1] as string).toLowerCase().startsWith("waiting") ? text.slice(m.index) : text.slice(m.index + m[0].length);
    note = note.replace(g(PCT_RE), " ");
  } else {
    note = collapse(rest.replace(/[,;:]+/g, " ")).replace(FILLER_RE, "");
    if (words(note) < 3) note = "";
  }
  note = stripChars(collapse(note), " ,;:.-");
  if (note) fields.note = pyHead(note, VAL_MAX);
  return ["ok", fields];
}

/** the word right after a number that names a unit other than a percentage ('projects' in '5 projects'), or ''. */
export function otherUnitWord(text: unknown): string {
  for (const m of (T(text) ? s(text) : "").matchAll(g(UNIT_WORD_RE))) {
    const w = (m[1] as string).toLowerCase();
    if (!UNIT_OK.has(w) && !UNIT_NOT.has(w) && ((pyLen(w) >= 4 && w.endsWith("s")) || UNIT_ONE.has(w))) return w;
  }
  return "";
}

/** ['ok', {explanation}] for what a KPI still lacks once its figure is in (its remark), read out of the coordinator's own words, or null. */
export function notesFields(c: ChatCtx, r: Row, text: string): [string, Dict] | null {
  void c;
  const row = k(k(r, "item"), "row");
  const out: Dict = {};
  if (wordsAskNotRemark(text)) return null;
  const ex = col(row, "explanation");
  if (!pyStrip(T(ex) ? s(ex) : "") && words(text) >= MIN_EXPLAIN_WORDS) out.explanation = pyHead(text, VAL_MAX);
  return Object.keys(out).length > 0 ? ["ok", out] : null;
}

/** true when the message is nothing but an action plan status word or two ('on track', 'late', 'at risk'). */
export function statusOnly(text: string): boolean {
  let t = text;
  let hit = false;
  for (const [, rx] of STATUS_RES) {
    if (rx.test(t)) {
      hit = true;
      t = t.replace(g(rx), " ");
    }
  }
  return hit && !/[A-Za-z0-9]/.test(collapse(t).replace(FILLER_RE, ""));
}

/** the row a message names by its code ('1.1', '1.4 AP2') or, for an action plan, by its own number ('AP 1.3'), or ''. Longest first; of several of the same length the one the chat is on wins. */
export function refKey(c: ChatCtx, msg: string, cur = ""): string {
  const cands: [string, string][] = [];
  for (const r of c.rows) {
    const cd = code(r);
    if (cd) cands.push([cd, s(k(r, "key"))]);
    if (k(r, "kind") === "ap" && T(k(r, "label")) && s(k(r, "label")) !== cd && /[A-Za-z]/.test(s(k(r, "label")))) cands.push([s(k(r, "label")), s(k(r, "key"))]);
  }
  cands.sort((a, b) => pyLen(b[0]) - pyLen(a[0]));
  const low = msg.toLowerCase();
  const hits: string[] = [];
  let best: number | null = null;
  for (const [text, key] of cands) {
    if (best !== null && pyLen(text) < best) break;
    const pat = String.raw`(?<![\w.])` + pySplit(text.toLowerCase()).map(esc).join(String.raw`\s*`) + String.raw`(?![\w]|\.\d)`;
    if (pyRe(pat, false).test(low)) {
      best = pyLen(text);
      hits.push(key);
    }
  }
  if (hits.length === 0) return "";
  return hits.includes(cur) ? cur : (hits[0] as string);
}

/** [intent, key] for typed words that a rule catches, or [null, '']. */
export function matchText(c: ChatCtx, msg: string): [string | null, string] {
  for (const [intent, test] of RULES) if (test(msg)) return [intent, refKey(c, msg)];
  const key = refKey(c, msg);
  return key ? ["open", key] : [null, ""];
}
