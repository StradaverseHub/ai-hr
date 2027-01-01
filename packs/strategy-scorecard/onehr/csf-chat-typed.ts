// OneHR CSF port, C5a-ii-2b: the chat's typed-fill layer, source_module_chat 1277-1760 (S rev-a): is_bare_figure, fill_remark, check_typed, typed_say, typed_reply, do_row_typed,
// figure_fields, extract_fields, figure_guard, try_fill. Pure: no database, no model; handlers return the reply dict as data and write nothing.
// The report read's scale rules (RP.scale_step / unit_step / figure_in_quote / shows_base_unit / _NEG), CK.typed_check and ap_planned_words_one are the injected `deps.typed` seams (source_module_report
// is not ported yet: C5c); the oracle (csf_c5a4.py) records each call and its answer, and the replay answers from that record. Parity oracle: scripts/onehr-parity/csf/csf_c5a4.py.
import { apIsMeasured, AP_STATUS_LABEL, apChip, apMeasureLook, apStatus } from "./csf-action-status";
import { MONTH_NAMES, NUM_TOKEN, Refuse, addsAFigure, col, fplain, fval, unitKind, words } from "./csf-checkin-pure";
import { csfNotDueFigureLine, csfTargetFollowFigureLine } from "./csf-checkin-save";
import { FILL_MAX_WORDS, VAL_MAX, apFigNoun, pyRe, remarkRequest, wordsAskNotRemark } from "./csf-chat-text";
import { LEAD_RE, apFields, cleanVals, cleanText, joinAnd, loadJson, matchText, notesFields, otherUnitWord, quiet, refKey, statusOnly, stripChars, storedVals, whyCantFill } from "./csf-chat-fill";
import { type ChatCtx, baseChips, chip, code, focusReply, isOwner, ref, remarkGap, remarkPicks, title, whyLocked } from "./csf-chat-view";
import { type Dict, isDict, pyStr, rowKey, truthy } from "./csf-py";
import { asciiDigits, pyHead, pyStrip } from "./csf-pytext";

type Row = Dict;
const nul = (x: unknown): unknown => (x === undefined ? null : x);
const get = (d: unknown, key: string): unknown => (isDict(d) && Object.hasOwn(d, key) ? nul(d[key]) : null);
const k = (d: unknown, key: string): unknown => rowKey(d, key);
const T = truthy;
const s = pyStr;
const g = (rx: RegExp): RegExp => new RegExp(rx.source, rx.flags.includes("g") ? rx.flags : `${rx.flags}g`);

/** the source function of the same name */
export const FIG_ONLY_RE = pyRe(String.raw`(?:\d[\d,]*(?:\.\d+)?|%|percent|pct|rm|myr|usd|sgd|\$|mil|million|mn|bil|billion|k|is|at|about|around|of|the|a)\b|[%$]`, true);
/** the source function of the same name */
export const CURRENCY_RE = pyRe(String.raw`\b(?:rm|myr|usd|sgd)\b|\$`, true);

/** the words are a figure and not a remark: a number with a unit or fewer than three real words round it. */
export function isBareFigure(c: ChatCtx, r: Row, text: string): boolean {
  return words(text.replace(g(FIG_ONLY_RE), " ")) < 3 && (figureFields(c, r, text) !== null || !/[A-Za-z]{3,}/.test(text));
}

/** typed words for a focused KPI that is not due this month are its REMARK (never a figure). */
export function fillRemark(c: ChatCtx, msg: string, r: Row, outcome: string[]): Dict | null {
  const text = cleanText(msg, r);
  if (!/[A-Za-z]/.test(text) && !/\p{Nd}/u.test(text)) return null;
  if (wordsAskNotRemark(text) || wordsAskNotRemark(msg)) return null;
  const t = title(r);
  const why = whyLocked(c, r);
  if (T(why)) {
    outcome[0] = `no fill (${why})`;
    return focusReply(c, r, `${t} is ${why}, so I can't fill it.`, null, baseChips(c, 3));
  }
  if (isBareFigure(c, r, text)) {
    outcome[0] = "fill refused (figure for a not-due KPI)";
    const item = k(r, "item");
    const nm = T(code(r)) ? code(r) : k(r, "name");
    const say = T(k(r, "target_follow")) ? csfTargetFollowFigureLine(nm) : csfNotDueFigureLine(nm, get(item, "frequency"), c.month, MONTH_NAMES, get(item, "plan_nd"));
    return focusReply(c, r, `${say}, so it takes no figure this month. Nothing is asked of it, but tell me a remark if you want to add one.`, null,
      [...remarkPicks(c, r).map((p) => chip(p, "remark_pick", s(k(r, "key")), false, { text: p })), chip("Next that needs me", "next", s(k(r, "key")))]);
  }
  const fields: Dict = { explanation: pyHead(text, VAL_MAX) };
  const fill: Dict = { key: k(r, "key"), fields, src_label: "your message", no_mark: true };
  outcome[0] = "filled explanation";
  if (isOwner(c)) {
    return focusReply(c, r, `${t}: your words are in the remark box, not saved yet.`, null,
      [chip(`Save ${s(T(code(r)) ? code(r) : k(r, "name"))}`, null, s(k(r, "key")), false, { client: "save" }), chip("Next that needs me", "next", s(k(r, "key")))], { fill });
  }
  return focusReply(c, r, `Got it. ${t}`, null, [chip("Next that needs me", "next", s(k(r, "key")))], { fill, auto_save: true });
}

/** [result, null] from CK.typed_check, or [null, the save's own refusal words]. Writes nothing. */
export function checkTyped(c: ChatCtx, r: Row, vals: unknown): [Dict | null, string | null] {
  const form = cleanVals(s(k(r, "kind")), vals);
  try {
    if (isOwner(c)) return [c.deps.typed.typedCheck(c.u, s(k(r, "kind")), k(r, "raw"), c.month, form, k(c.u, "id")), null];
    return [c.deps.typed.typedCheck(c.u, s(k(r, "kind")), k(r, "raw"), c.month, form, null), null];
  } catch (e) {
    if (e instanceof Refuse) return [null, e.message];
    throw e;
  }
}

/** [the words, whether the row now has everything it needs] for what the typed values would leave. */
export function typedSay(c: ChatCtx, r: Row, res: Dict): [string, boolean] {
  const t = title(r);
  const it = k(r, "item") as Dict;
  const row = k(res, "row");
  const pairs = k(res, "pairs") as [unknown, string][];
  const view = k(res, "view");
  const ws = pairs.map(([, w]) => w);
  const kind = k(r, "kind");
  if (kind === "ap") {
    const st = apStatus(it, row);
    const pct = col(row, "pct_done");
    const note = pyStrip(s(col(row, "note") ?? ""));
    const got: string[] = [];
    const mv = apMeasureLook(it, row);
    if (mv) {
      got.push(mv.of as string);
      const pw = c.deps.typed.apPlannedWordsOne(it, c.month);
      if (T(pw)) got.push(pw);
    } else if (pct !== null && pct !== undefined) got.push(`${fplain(pct)}% done`);
    if (st !== null && Object.hasOwn(AP_STATUS_LABEL, st)) got.push(apChip(it, row)[0]);
    if (T(note)) got.push("with a note");
    if (got.length === 0) return [`${t} has nothing in yet. Tell me its ${apIsMeasured(it) ? apFigNoun(it) : "% done"} here, or fill it in the row.`, false];
    if (pairs.length === 0) return [`${t}: ${got.join(", ")}. That's all it needs.`, true];
    return [`Got ${joinAnd(got)}. It still needs ${joinAnd(ws)}.`, false];
  }
  if (kind === "kpi") {
    const act = col(row, "actual");
    if (act === null || act === undefined) return [`${t} has no figure yet. Tell me the figure, or type it in the row.`, false];
    const fig = fval(act, get(it, "unit"), c.deps.unitDisplay);
    const stand = T(view) && T(k(view, "rag")) ? s(k(view, "rag_label")) + (T(k(view, "variance")) ? ` (${s(k(view, "variance"))})` : "") : "";
    if (pairs.length === 0) return [`${t}: ${fig}${stand ? `, ${stand}` : ""}. That's all it needs.`, true];
    if (T(view) && T(k(view, "needs_notes")) && !T(k(view, "missing"))) return [`Got ${fig}. It's ${stand || "off plan"}, so it also needs ${joinAnd(ws)}.`, false];
    return [`Got ${fig}. It still needs ${joinAnd(ws)}.`, false];
  }
  const rd = col(row, "reading");
  if (rd === null || rd === undefined) return pairs.length > 0 ? [`${t} has no reading yet. Tell me the reading, or type it in the row.`, false] : ["", false];
  const fig = fval(rd, get(it, "unit"), c.deps.unitDisplay);
  const fired = T(col(row, "trigger_fired"));
  if (pairs.length === 0) return [`${t}: reading ${fig}${fired ? ", trigger fired" : ""}. That's all it needs.`, true];
  return [`Got reading ${fig}${fired ? " (trigger fired)" : ""}. It still needs ${joinAnd(ws)}.`, false];
}

/** the answer to values typed in a row (or filled into it from the chat, `fields`). Writes nothing. */
export function typedReply(c: ChatCtx, r: Row, vals: unknown, stay = false, fields: Dict | null = null, outcome: string[] | null = null): Dict {
  const [res, why] = checkTyped(c, r, vals);
  const extra: Dict = stay ? { stay: true } : {};
  const key = s(k(r, "key"));
  const nm = T(code(r)) ? code(r) : k(r, "name");
  if (res === null) {
    if (outcome !== null) outcome[0] = "fill refused (the save would)";
    return focusReply(c, r, `${s(nm)}: ${s(why)}`, null, [chip("I'll fix it in the row", null, key, false, { client: "focus_input" })], extra);
  }
  let [say, ok] = typedSay(c, r, res); // eslint-disable-line prefer-const -- say is reassigned, ok is not
  if (!say) {
    if (!T(fields)) return quiet();
    say = `${title(r)}: filled in the row, not saved.`;
  }
  const chips = ok
    ? [chip(`Save ${s(nm)}`, null, key, false, { client: "save" }), chip("Next that needs me", "next", key)]
    : [chip("I'll fill it in", null, key, false, { client: "focus_input" }), chip("Next that needs me", "next", key)];
  if (T(fields) && isOwner(c)) {
    return focusReply(c, r, `${say} It is in the row, not saved yet.`, null, chips, { fill: { key: k(r, "key"), fields, src_label: "your message" }, ...extra });
  }
  if (T(fields)) {
    return focusReply(c, r, (ok ? "Got it. " : "") + say, null, chips, { fill: { key: k(r, "key"), fields, src_label: "your message" }, auto_save: true, ...extra });
  }
  return focusReply(c, r, say, null, chips, extra);
}

/** values typed in a row's boxes, not saved: what the row would still need. Silent for a row nobody can type in. */
export function doRowTyped(c: ChatCtx, key: string, valsJson: unknown): Dict {
  const r = c.by_key.get(key);
  const vals = loadJson(valsJson);
  if (r === undefined || vals === null || T(whyCantFill(c, r))) return quiet();
  return typedReply(c, r, vals, true);
}

/** decimal text of `tok` (ASCII digits, optional '.') with its point moved by `n` places: Decimal.scaleb */
function shift(tok: string, n: number): string {
  const [ip, fp = ""] = tok.split(".");
  const digits = (ip as string) + fp;
  const point = (ip as string).length + n;
  if (point <= 0) return `0.${"0".repeat(-point)}${digits}`;
  if (point >= digits.length) return digits + "0".repeat(point - digits.length);
  return `${digits.slice(0, point)}.${digits.slice(point)}`;
}

/** ['ok', {actual|reading}] for a message that carries ONE figure read in the row's own unit, ['ask', words] for two or a unit that does not match, or null. */
export function figureFields(c: ChatCtx, r: Row, text: string): [string, string | Dict] | null {
  const toks: string[] = [];
  for (const m of text.matchAll(g(NUM_TOKEN))) {
    let n = ((m[1] ?? "") || (m[2] ?? "")).replaceAll(",", "");
    if (n.includes(".")) n = n.replace(/0+$/, "").replace(/\.+$/, "");
    if (!toks.includes(n)) toks.push(n);
  }
  if (toks.length === 0) return null;
  const t = title(r);
  const kind = k(r, "kind");
  const field = kind === "kpi" ? "actual" : "reading";
  if (toks.length > 1) return ["ask", `I read more than one figure (${joinAnd(toks)}). Which one is ${t}'s ${kind === "kpi" ? `${c.mname} figure` : "reading"}?`];
  const unit = get(k(r, "item"), "unit");
  const qs = c.deps.typed.scaleStep(text);
  const us = c.deps.typed.unitStep(unit);
  const pctUnit = unitKind(unit) === "percent";
  const other = pctUnit ? otherUnitWord(text) : "";
  if (T(other)) return ["ask", `${ref(r)} is counted in %, but you wrote ${other}. What is the figure in %?`];
  if (qs === null) return ["ask", `That shows more than one scale. What figure should I put in ${t}, in ${T(unit) ? s(unit) : "its unit"}?`];
  if ((T(qs) && us === null) || (text.includes("%") && !pctUnit) || (pctUnit && CURRENCY_RE.test(text))) {
    return ["ask", `${t} is in ${T(unit) ? s(unit) : "its own unit"}, and that doesn't match. What figure should I put in?`];
  }
  const neg = c.deps.typed.neg(text);
  let shiftBy = 0;
  if (T(qs) && us !== null && qs !== us) shiftBy = 3 * (qs - us);
  else if (!T(qs) && T(us) && c.deps.typed.showsBaseUnit(text, unit)) shiftBy = -3 * (us as number);
  const digits = asciiDigits(toks[0] as string);
  // Decimal's unary minus keeps zero unsigned (-Decimal("0") is Decimal("0"))
  const v = Number(`${neg && /[1-9]/.test(digits) ? "-" : ""}${shift(digits, shiftBy)}`);
  return ["ok", { [field]: fplain(v) }];
}

/** the source function of the same name */
export function extractFields(c: ChatCtx, r: Row, text: string): [string, string | Dict] | null {
  if (k(r, "kind") === "ap") return apFields(c, r, text);
  const got = figureFields(c, r, text);
  if (got === null && remarkGap(r)) return notesFields(c, r, text);
  return got;
}

const WORDS_RE = /[\p{L}\p{N}_'-]+/gu;

/** True when everything about to go in a box is the coordinator's own. */
export function figureGuard(c: ChatCtx, msg: string, r: Row, fields: Dict): boolean {
  const item = k(r, "item");
  const unit = T(get(item, "unit")) ? get(item, "unit") : get(item, "target_unit");
  for (const [f, v] of Object.entries(fields)) {
    if (f === "pct_done" || f === "actual" || f === "reading") {
      if (!c.deps.typed.figureInQuote(s(v), msg, f === "pct_done" ? "%" : unit)) return false;
    } else if (f === "note" || f === "explanation") {
      if (addsAFigure(v, msg).size > 0) return false;
      const have = new Set(msg.toLowerCase().match(WORDS_RE) ?? []);
      for (const w of new Set(s(v).toLowerCase().match(WORDS_RE) ?? [])) if (!have.has(w)) return false;
    } else return false;
  }
  return true;
}

/** a typed message that states a row's values fills that row's boxes (unsaved); null when it is not that. */
export function tryFill(c: ChatCtx, msg: string, cur: string, outcome: string[]): Dict | null {
  if (remarkRequest(msg)) return null;
  const cr = c.by_key.get(cur);
  if (cr !== undefined && k(cr, "kind") === "kpi" && T(get(cr, "optional")) && !T(whyLocked(c, cr)) && !T(get(cr, "remark_saved"))
    && ((get(cr, "picks") as string[] | null) ?? []).some((p) => p.toLowerCase() === stripChars(msg, " .!").toLowerCase())) {
    return fillRemark(c, stripChars(msg, " .!"), cr, outcome);
  }
  if (msg.includes("?") || LEAD_RE.test(msg) || words(msg) > FILL_MAX_WORDS) return null;
  const r = c.by_key.get(refKey(c, msg, cur) || cur);
  if (r === undefined) return null;
  if (k(r, "kind") === "kpi" && T(get(r, "optional")) && get(k(r, "item"), "arrives") !== "feed_live") {
    if (matchText(c, msg)[0] !== null) return null;
    return fillRemark(c, msg, r, outcome);
  }
  const got = extractFields(c, r, cleanText(msg, r));
  if (got === null) {
    if (k(r, "kind") === "ap" && statusOnly(cleanText(msg, r)) && !T(whyCantFill(c, r))) {
      outcome[0] = "status word ignored";
      const it = k(r, "item") as Dict;
      const [a, b] = apIsMeasured(it) ? [apFigNoun(it), apFigNoun(it)] : ["% done", "% done, for example “40%”"];
      return focusReply(c, r, `OneHR works out on track, late or done from the ${a} and the plan's due date, so there is no status to give. Tell me its ${b}.`, null,
        [chip("I'll fill it in", null, s(k(r, "key")), false, { client: "focus_input" })]);
    }
    return null;
  }
  const [how, payload] = got;
  const t = title(r);
  const why = whyCantFill(c, r);
  if (T(why)) {
    outcome[0] = `no fill (${why.split(" (")[0]})`;
    return focusReply(c, r, `${t} is ${why}, so I can't fill it.`, null, baseChips(c, 3));
  }
  if (how === "ask") {
    outcome[0] = "asked which";
    return focusReply(c, r, payload as string, null, [chip("I'll type it", null, s(k(r, "key")), false, { client: "focus_input" })]);
  }
  const fields = payload as Dict;
  if (!figureGuard(c, msg, r, fields)) {
    outcome[0] = "fill refused (figure)";
    return focusReply(c, r, "I couldn't match that to what you wrote, so I haven't filled anything. Type it in the row.", null, [chip("I'll type it", null, s(k(r, "key")), false, { client: "focus_input" })]);
  }
  const vals: Dict = { ...storedVals(r), ...cleanVals(s(k(r, "kind")), (c.boxes ?? {})[s(k(r, "key"))]) };
  Object.assign(vals, fields);
  outcome[0] = `filled ${Object.keys(fields).sort().join(",")}`;
  return typedReply(c, r, vals, false, fields, outcome);
}
