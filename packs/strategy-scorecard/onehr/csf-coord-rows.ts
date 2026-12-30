/**
 * CSF coordinator row views (C4c piece 10b): cluster C of source_module_coord @ rev-a, with source_module.ap_target_line.
 *
 * What the coordinator's table shows for each row, as plain words and values: figure_look, row_view, row_detail (the details pop-out), key_steps_display, the CSF achievement pill,
 * plan_layout / table_layout (the rows in plan order), and the owner-input words (oi_*, the lock done bar). Pure on data: rows, items and views arrive as plain objects.
 * Seams (`RowDeps`): the unit word table (U.unit_display), CK.admin_edit_title and source_module_print.full_ap_name (not ported yet), 10a's draft_values and is_card, today in Malaysia.
 * The three readers that touch the database (lock_done_bar, month_locked_by_ceo, the name in oi_status_words) go through `RowsStore`.
 */
import { apChip, apIsMeasured, apMeasureLook, apStatus, YEAR_END_MONTH } from "./csf-action-status";
import { MONTH_NAMES, apField, carriedWords, col, fnum, fplainCommas, fval } from "./csf-checkin-pure";
import { cardJson } from "./csf-checkin-view";
import { csfDueText } from "./csf-group-std";
import { mytStamp, oiTimeWords } from "./csf-coord-save";
import { MONTH_ABBR } from "./csf-periods";
import { Dict, PyDate, PyError, isDict, pyStr, rowKey, truthy } from "./csf-py";
import { pySplit, pyStrip, D, S } from "./csf-pytext";
import { dayText } from "./csf-review-other";
import { csfDueMonthsWord } from "./csf-review-view";
import { csfAchText, csfAchTint, csfAchWeighted, csfKpiFigureAchievement, csfPartsIsShare, csfPartsSharePlan } from "./csf-score";
import { kpiUnitNormalise } from "./csf-unit-tables";

export interface RowDeps {
  /** U.unit_display: the unit word fval prints after a figure. */
  unitDisplay(u: string): string | null;
  /** CK.admin_edit_title(row): "Corrected by a CSF admin, ..." or "" (not ported yet). */
  adminEditTitle(row: unknown): string;
  /** source_module_print.full_ap_name(name, what_changes) (not ported yet). */
  fullApName(name: unknown, whatChanges: unknown): string;
  /** 10a's draft_values: the drafted values of a draft row ({} when it has none). */
  draftValues(dr: unknown): Dict;
  /** 10a's is_card: a required row. */
  isCard(r: Dict): boolean;
  /** app._today_myt() */
  todayMyt(): PyDate;
}

export interface RowsStore {
  /** SELECT u.full_name, a.at FROM csf_checkin_audit a LEFT JOIN users u ON u.id=a.actor_id WHERE a.plan_id=? AND a.month=? AND a.step='lock_submit' ORDER BY a.id DESC LIMIT 1 */
  lockSubmitAudit(planId: unknown, month: unknown): { full_name: unknown; at: unknown } | null;
  /** SELECT role FROM csf_checkin_audit WHERE plan_id=? AND month=? AND step='lock_submit' ORDER BY id DESC LIMIT 1 */
  lockSubmitRole(planId: unknown, month: unknown): { role: unknown } | null;
  /** SELECT full_name FROM users WHERE id=? */
  userFullName(id: unknown): { full_name: unknown } | null;
}

const lookup = <T>(m: Readonly<Record<string, T>>, k: unknown, dflt: T): T => (typeof k === "string" && Object.prototype.hasOwnProperty.call(m, k) ? (m[k] as T) : dflt);
const inMap = (m: Readonly<Record<string, string>>, k: unknown): boolean => typeof k === "string" && Object.prototype.hasOwnProperty.call(m, k);
/** `str(x or "").strip()` */
const sv = (x: unknown): string => (truthy(x) ? pyStrip(pyStr(x)) : "");
const g = (d: unknown, k: string): unknown => (isDict(d) ? (d[k] === undefined ? null : d[k]) : null);
const isNone = (x: unknown): boolean => x === null || x === undefined;
const dot = (xs: readonly string[]): string => xs.filter((x) => x).join(" · ");

export const RAG_TINT_AP: Readonly<Record<string, string>> = { done: "blue", on_track: "green", at_risk: "amber", late: "red" };
export const IND_WORD: Readonly<Record<string, string>> = { fired: "Fired", watch: "Watch", ok: "Clear" };
export const IND_TIP: Readonly<Record<string, string>> = { ok: "Inside the watch level", watch: "Past the watch level", fired: "Past the trigger level" };
export const RAG_TINT_IND: Readonly<Record<string, string>> = { ok: "green", watch: "amber", fired: "red" };
export const BASIS_WORD: Readonly<Record<string, string>> = { sum: "added up", average: "averaged", latest: "the latest figure" };
export const PARTS_TIP = "Worked out from its parts: give each part's figure";

/** source_module.ap_target_line: the words of an action plan's Target: its own target, else "complete by <Mon YYYY>" from its end date; "" when it has neither. */
export function apTargetLine(targetText: unknown, endOn: unknown): string {
  const t = pySplit(truthy(targetText) ? pyStr(targetText) : "").join(" ");
  if (t) return t;
  let d: PyDate;
  try {
    d = PyDate.fromIso(Array.from(pyStr(endOn)).slice(0, 10).join(""));
  } catch (e) {
    if (e instanceof PyError && e.pyClass === "ValueError") return "";
    throw e;
  }
  return `complete by ${MONTH_ABBR[d.m - 1]} ${d.y}`;
}

/** A KPI row's achievement for THIS month (the month's actual over the month's plan) as a float, or null. */
export function achValue(it: Dict, row: unknown, view: Dict | null = null): number | null {
  const v = view !== null ? view : ((truthy(g(it, "view")) ? g(it, "view") : {}) as Dict);
  return csfKpiFigureAchievement(it, col(row, "actual"), g(v, "plan_month"), g(it, "direction"));
}

export interface Look { tint: string; ach: string; ach_tint: string; ach_v: number | null; st_word: string }

/** THE one place a row's colour and a KPI's achievement pill are worked out. */
export function figureLook(kind: string, it: Dict, row: unknown, deps: RowDeps, view: Dict | null = null, indState: unknown = null): Look {
  const out: Look = { tint: "", ach: "", ach_tint: "", ach_v: null, st_word: "" };
  if (kind === "kpi") {
    const vw = view !== null ? view : ((truthy(g(it, "view")) ? g(it, "view") : {}) as Dict);
    if (col(row, "actual") !== null) {
      const av = achValue(it, row, vw);
      out.ach = csfAchText(av);
      out.ach_tint = csfAchTint(av);
      out.ach_v = av;
    }
    out.tint = pyStr(cardJson({ ...it, view: vw }, deps.unitDisplay).rag);
  } else if (kind === "ap") {
    const stt = apStatus(it, row);
    out.st_word = stt !== null && inMap(RAG_TINT_AP, stt) ? apChip(it, row)[0] : "";
    out.tint = lookup(RAG_TINT_AP, stt, "");
  } else {
    out.tint = lookup(RAG_TINT_IND, indState, "");
    out.st_word = lookup(IND_WORD, indState, "");
  }
  return out;
}

const STEP_CODE_RE = new RegExp(`^(${S}*)AP${S}?${D}+(?:\\.${D}+)+(?!${D})`, "iu");

/** An action plan's key steps as the pop-out shows them: a line starting with the BU's own code ('AP2.1') reads 'Step N'. */
export function keyStepsDisplay(text: unknown): string {
  if (!truthy(text)) return "";
  const out: string[] = [];
  let n = 0;
  for (let ln of pyStr(text).split("\n")) {
    const m = STEP_CODE_RE.exec(ln);
    if (m) {
      n += 1;
      ln = `${m[1]}Step ${n}${ln.slice(m[0].length)}`;
    }
    out.push(ln);
  }
  return n ? out.join("\n") : pyStr(text);
}

const tidy = (t: unknown): string => pySplit(truthy(t) ? pyStr(t) : "").join(" ");
const wtWords = (wt: unknown): string => (wt !== null && wt !== undefined ? `Weight ${fnum(wt)}%` : "");

/** What a KPI's or an action plan's details pop-out holds, as words. */
export function rowDetail(r: Dict, mname: string, unit: unknown, deps: RowDeps): Dict {
  const it = rowKey(r, "item") as Dict;
  const kind = rowKey(r, "kind") as string;
  const label = rowKey(r, "label");
  const tag = kind === "kpi" ? `KPI ${pyStr(label)}` : pyStr(label).toLowerCase().startsWith("ap") ? pyStr(label) : `AP ${pyStr(label)}`;
  const csfNo = g(r, "csf_no");
  const csfName = tidy(g(it, "csf_name"));
  const wt = g(it, "weight");
  const name = rowKey(r, "name");
  const owner_ = rowKey(r, "owner_label");
  const facts: unknown[][] = [];
  const sections: unknown[][] = [];
  const d: Dict = { tag, title: sv(name), facts, sections, kind };
  const eye = !isNone(csfNo) ? `CSF ${pyStr(csfNo)}` : "";
  const owner = truthy(owner_) ? `Owner: ${pyStr(owner_)}` : "";
  const weight = wtWords(wt);
  if (kind === "kpi") {
    d.eyebrow = dot([eye, csfName]);
    const freq = csfDueMonthsWord(g(it, "frequency"), g(it, "plan_nd"), MONTH_NAMES, g(it, "fy"));
    d.meta = dot([owner, weight, freq]);
    const tgt = fval(g(it, "target"), unit, deps.unitDisplay) || "";
    const view = g(it, "view");
    const pm = truthy(view) ? fval(g(view, "plan_month"), unit, deps.unitDisplay) : "";
    if (tgt || truthy(g(it, "is_gate"))) facts.push(["Target", tgt ? tgt + (truthy(g(it, "is_gate")) ? ", a gate" : "") : "A gate", true]);
    const st_ = !isNone(g(it, "stretch")) ? fval(g(it, "stretch"), unit, deps.unitDisplay) : "";
    if (st_) facts.push(["Stretch", st_, false]);
    if (pm && !truthy(g(it, "is_gate"))) facts.push([`${mname} plan`, pm, false]);
    if (!isNone(g(it, "group_std_ord"))) {
      const due = csfDueText(g(it, "due_on"));
      facts.push(["Monthly plan", "Group's straight line to the due date" + (due ? ` (${due})` : ""), false]);
    }
    const way = lookup({ lower: "lower is better", higher: "higher is better" }, sv(g(it, "direction")).toLowerCase(), "");
    const un = dot([truthy(unit) || way ? deps.unitDisplay(truthy(unit) ? pyStr(unit) : "") || "count" : "", way]);
    if (un) facts.push(["Unit", un, false]);
    for (const [lab, fld] of [["Description", "definition"], ["Formula", "formula"], ["Source", "source_system"]] as const) {
      const t = sv(g(it, fld));
      if (t) sections.push([lab, t]);
    }
  } else {
    const kn = g(it, "kpi_number");
    const kname = tidy(g(it, "kpi_name"));
    d.eyebrow = dot([eye, truthy(kn) || kname ? pyStrip(`KPI ${pyStr(kn)} ${kname}`) : csfName]);
    d.meta = dot([owner, weight]);
    const tgt = apTargetLine(g(it, "target_text"), g(it, "end_on"));
    if (tgt) facts.push(["Target", tgt, true]);
    const ev = sv(g(it, "evidence_of_done"));
    if (ev) facts.push(["Done when", ev, true]);
    const st = truthy(g(it, "start_on")) ? pyStr(dayText(g(it, "start_on"), deps)) : "";
    const en = truthy(g(it, "end_on")) ? pyStr(dayText(g(it, "end_on"), deps)) : "";
    if (st && en) {
      const yr = (txt: string, iso: unknown): string => (/\b20\d\d\b/.test(txt) ? txt : `${txt} ${Array.from(pyStr(iso)).slice(0, 4).join("")}`);
      facts.push(["Runs", `${yr(st, g(it, "start_on"))} to ${yr(en, g(it, "end_on"))}`, false]);
    } else if (en) facts.push(["Due", en, false]);
    else if (st) facts.push(["Starts", st, false]);
    const wc = sv(g(it, "what_changes"));
    if (wc && tidy(wc) !== tidy(name)) sections.push(["Description", wc]);
    const ks = keyStepsDisplay(sv(g(it, "key_steps")));
    if (pyStrip(ks)) sections.push(["Key steps", ks]);
  }
  return d;
}

/** What the simple check-in's row shows, as plain words and values (the page computes and decides nothing). */
export function rowView(r: Dict, mname: string, deps: RowDeps): Dict {
  const it = rowKey(r, "item") as Dict;
  const row = rowKey(it, "row");
  const kind = rowKey(r, "kind") as string;
  const unit = kpiUnitNormalise(g(it, "unit"));
  const show = truthy(rowKey(r, "has_value")) && !truthy(rowKey(r, "alt")) && rowKey(r, "dstate") !== "pushed";
  const v: Dict = { num: "", unit: "", tint: "", tip: "", ach: "", ach_tint: "", l2: "", lo: "", l3: "", meta: "", tgt: "", desc: "", st: "", st_word: "",
    ro: !truthy(rowKey(r, "editable")) || (kind === "kpi" && g(it, "arrives") === "feed_live") };
  v.edited = row !== null ? deps.adminEditTitle(row) : "";
  v.carry = show ? carriedWords(row) : "";
  v.still_open = "";
  const ownerLabel = rowKey(r, "owner_label");
  v.lo = `Owner: ${truthy(ownerLabel) ? pyStr(ownerLabel) : "No owner"}`;
  const wt = g(it, "weight");
  const ownerPart = truthy(ownerLabel) ? `Owner: ${pyStr(ownerLabel)}` : "";
  if (kind === "kpi") {
    const view = rowKey(it, "view");
    v.unit = unit || "count";
    if (show && col(row, "actual") !== null) v.num = fplainCommas(rowKey(row, "actual"));
    const tgt = fval(g(it, "target"), unit, deps.unitDisplay) || "";
    const pm = truthy(view) ? fval(g(view, "plan_month"), unit, deps.unitDisplay) : "";
    const gate = truthy(g(it, "is_gate"));
    v.l2 = tgt ? `Target ${tgt}${gate ? ", a gate" : ""}` : gate ? "A gate" : "";
    if (pm && !gate) v.l2 += (v.l2 ? " · " : "") + `${mname} plan ${pm}`;
    const due = csfDueMonthsWord(g(it, "frequency"), g(it, "plan_nd"), MONTH_NAMES, g(it, "fy"));
    v.l3 = dot([wtWords(wt), due, sv(g(it, "definition"))]);
    v.meta = dot([ownerPart, wtWords(wt), due]);
    v.desc = sv(g(it, "definition"));
    const parts: string[] = v.l2 ? [v.l2 as string] : [];
    const cj = cardJson(it, deps.unitDisplay);
    const look = show ? figureLook("kpi", it, row, deps) : null;
    if (look && look.ach) {
      v.ach = look.ach;
      v.ach_tint = look.ach_tint;
      v.ach_v = look.ach_v;
    }
    if (look && look.tint) {
      v.tint = look.tint;
      const basis = g(it, "ytd_basis");
      parts.push(`plan to date ${pyStr(cj.plan_ytd)}, year to date ${pyStr(cj.ytd)} (${lookup(BASIS_WORD, basis, truthy(basis) ? pyStr(basis) : "")})`);
      if (truthy(cj.variance)) parts.push(pyStr(cj.variance));
    }
    v.tip = dot(parts);
    if (truthy(g(it, "parts_kind")) && !truthy(g(it, "parent_kpi_id"))) {
      v.ro = true;
      if (csfPartsIsShare(it)) v.unit = csfPartsSharePlan(it) === 100.0 ? "% of plan" : "% hits";
      v.tip = dot([PARTS_TIP, v.tip as string]);
    }
  } else if (kind === "ap") {
    const measured = apIsMeasured(it);
    v.unit = measured ? deps.unitDisplay(truthy(g(it, "target_unit")) ? pyStr(g(it, "target_unit")) : "") : "%";
    const fld = apField(it);
    if (show && col(row, fld) !== null) v.num = fplainCommas(rowKey(row, fld));
    const st = apStatus(it, row);
    if (show && inMap(RAG_TINT_AP, st)) v.tint = figureLook("ap", it, row, deps).tint;
    if (show && truthy(st)) {
      v.st = st;
      v.st_word = apChip(it, row)[0];
      const mv = apMeasureLook(it, row);
      v.tip = `${v.st_word as string}${mv ? ` · ${mv.of}` : truthy(v.num) ? ` · ${v.num as string}% done` : ""}`;
    }
    const endOn = g(it, "end_on");
    v.l2 = truthy(endOn) ? `Due ${pyStr(dayText(endOn, deps))}` : "Action plan";
    v.tip = dot([truthy(endOn) ? (v.l2 as string) : "", v.tip as string]);
    const monthEnd = g(it, "month_end");
    if (st !== "done" && truthy(endOn) && truthy(rowKey(r, "editable")) && truthy(monthEnd) && pyStr(endOn) <= pyStr(monthEnd)) {
      const dd = PyDate.fromIso(pyStr(endOn));
      const due_ = `${MONTH_ABBR[dd.m - 1]} ${dd.y}`;
      v.still_open = g(it, "month") === YEAR_END_MONTH ? `Was due ${due_}` : `Was due ${due_} · still open`;
    }
    v.l3 = dot([wtWords(wt), sv(g(it, "what_changes"))]);
    v.meta = dot([ownerPart, truthy(endOn) ? `Due ${pyStr(dayText(endOn, deps))}` : "", wtWords(wt)]);
    const ev_ = pySplit(truthy(g(it, "evidence_of_done")) ? pyStr(g(it, "evidence_of_done")) : "").join(" ");
    v.tgt = ev_ ? `Done when: ${ev_}` : "";
    v.desc = sv(g(it, "what_changes"));
    const full_ = deps.fullApName(rowKey(r, "name"), v.desc);
    v.full_name = full_ !== sv(rowKey(r, "name")) ? full_ : "";
  } else {
    v.unit = unit || "count";
    if (show && col(row, "reading") !== null) v.num = fplainCommas(rowKey(row, "reading"));
    const stt = g(it, "ind_state");
    if (show && inMap(RAG_TINT_IND, stt)) {
      const lk = figureLook("ind", it, row, deps, null, stt);
      v.tint = lk.tint;
      v.st_word = lk.st_word;
      v.tip = IND_TIP[stt as string];
    }
    const lv = [!isNone(g(it, "watch_level")) ? `Watch at ${fval(rowKey(it, "watch_level"), unit, deps.unitDisplay)}` : "",
      !isNone(g(it, "trigger_level")) ? `act at ${fval(rowKey(it, "trigger_level"), unit, deps.unitDisplay)}` : ""];
    v.l2 = dot(lv) || "Leading indicator";
    v.tip = dot([lv.some((x) => x) ? (v.l2 as string) : "", v.tip as string]);
    v.l3 = sv(g(it, "response"));
    if (v.l3) v.l3 = "Response: " + (v.l3 as string);
  }
  v.detail = kind === "kpi" || kind === "ap" ? rowDetail(r, mname, unit, deps) : null;
  v.nm_tip = dot([truthy(rowKey(r, "name")) ? pyStr(rowKey(r, "name")) : "", v.lo as string, v.l3 as string]);
  const rf = { kpi: "explanation", ap: "note", ind: "response_taken" }[kind] as string;
  v.rsrc = "";
  const ai = rowKey(r, "ai");
  if (truthy(ai) && truthy(g(rowKey(ai, "src"), rf))) {
    const dv = sv(g(deps.draftValues(rowKey(r, "draft")), rf));
    const cur = sv(col(row, rf));
    if (dv && dv === cur) v.rsrc = rowKey(rowKey(rowKey(ai, "src"), rf), "label");
  }
  return v;
}

/** {score, text, colour, title} for a CSF: its achievement for the month once all its due KPIs have one, "<n> of <m> in" while some have; null when none has. */
export function csfPill(rows: Dict[], deps: RowDeps): Dict | null {
  const items: [number | null, unknown][] = [];
  for (const r of rows) {
    if (rowKey(r, "kind") !== "kpi" || truthy(rowKey(r, "sub"))) continue;
    const it = rowKey(r, "item") as Dict;
    if (truthy(rowKey(r, "not_due")) && !truthy(rowKey(r, "has_value"))) continue;
    const has = truthy(rowKey(r, "has_value")) && !truthy(rowKey(r, "alt")) && rowKey(r, "dstate") !== "pushed";
    const av = has ? achValue(it, rowKey(it, "row")) : null;
    if (has && av === null) continue;
    items.push([av, truthy(g(it, "weight")) ? g(it, "weight") : 0]);
  }
  void deps;
  if (!items.length) return null;
  const [val, cov, tot] = csfAchWeighted(items);
  if (val === null) {
    if (!cov) return null;
    return { score: null, text: `${cov} of ${tot} in`, colour: "none", title: `${cov} of ${tot} KPIs have an achievement, so there is no total yet` };
  }
  return { score: val, text: csfAchText(val), colour: csfAchTint(val) || "none",
    title: `${csfAchText(val)} achievement: the weighted average of its KPIs, each counted at 120% at most, worked out by OneHR` };
}

export function group(head: Dict | null, rows: Dict[], deps: RowDeps, key: string | null = null): Dict {
  const cards = rows.filter((r) => deps.isCard(r));
  return { key: truthy(key) ? key : rowKey(head, "key"), head, rows, tail: head === null, cards: cards.length, done: cards.filter((r) => truthy(rowKey(r, "done"))).length,
    need: cards.filter((r) => truthy(rowKey(r, "gap"))).length, all_done: rows.every((r) => truthy(rowKey(r, "done"))), any_gap: rows.some((r) => truthy(rowKey(r, "gap"))) };
}

export function csfOf(n: unknown, f: Dict, groups: Dict[], deps: RowDeps): Dict {
  const cards = groups.reduce((a, x) => a + (x.cards as number), 0);
  const done = groups.reduce((a, x) => a + (x.done as number), 0);
  const rws = groups.flatMap((x) => x.rows as Dict[]);
  const allDone = groups.every((x) => truthy(x.all_done));
  return { n, name: truthy(g(f, "name")) ? g(f, "name") : "", definition: truthy(g(f, "definition")) ? g(f, "definition") : "", weight: g(f, "weight"), groups, cards, done,
    need: groups.reduce((a, x) => a + (x.need as number), 0), all_done: allDone, pill: n !== null ? csfPill(rws, deps) : null,
    words: allDone && cards ? `All ${cards} cards done` : cards ? `${done} of ${cards} cards done` : "Nothing due this month",
    tone: allDone ? "done" : groups.some((x) => truthy(x.any_gap)) ? "need" : "ok" };
}

/** The page's rows in PLAN ORDER, nested, and the current group's key (or null). `ghosts` maps a KPI id the person does not hold to {number, name}. */
export function planLayout(rows: Dict[], factors: Dict[], ghosts: Map<unknown, Dict> | null, deps: RowDeps): [Dict[], unknown] {
  const gh = ghosts ?? new Map<unknown, Dict>();
  const byId = new Map<unknown, Dict>();
  for (const r of rows) if (rowKey(r, "kind") === "kpi") byId.set(rowKey(r, "id"), r);
  const top = (r: Dict): Dict => (truthy(rowKey(r, "sub")) && byId.has(rowKey(r, "parent_kid")) ? (byId.get(rowKey(r, "parent_kid")) as Dict) : r);
  const meta = new Map<unknown, Dict>();
  for (const f of factors) meta.set(rowKey(f, "number"), f);
  const csfNos: unknown[] = factors.map((f) => rowKey(f, "number"));
  for (const r of rows) {
    if (rowKey(r, "kind") === "kpi" && !csfNos.includes(rowKey(r, "csf_no")) && rowKey(r, "csf_no") !== null) csfNos.push(rowKey(r, "csf_no"));
  }
  const under = new Map<unknown, Dict[]>();
  const tails = new Map<unknown, Dict[]>();
  const closing: Dict[] = [];
  const ghostRows = new Map<string, { n: unknown; k: unknown; rows: Dict[] }>();
  const push = <K>(m: Map<K, Dict[]>, k: K, r: Dict): void => void m.set(k, [...(m.get(k) ?? []), r]);
  for (const r of rows) {
    if (rowKey(r, "kind") === "kpi") continue;
    const par = byId.get(rowKey(r, "parent_kid"));
    if (par !== undefined) push(under, top(par).id, r);
    else if (gh.has(rowKey(r, "parent_kid")) && rowKey(r, "csf_no") !== null) {
      const gk = `${pyStr(rowKey(r, "csf_no"))}|${pyStr(rowKey(r, "parent_kid"))}`;
      const cur = ghostRows.get(gk) ?? { n: rowKey(r, "csf_no"), k: rowKey(r, "parent_kid"), rows: [] };
      cur.rows.push(r);
      ghostRows.set(gk, cur);
    } else if (rowKey(r, "csf_no") !== null) push(tails, rowKey(r, "csf_no"), r);
    else closing.push(r);
  }
  const subs = new Map<unknown, Dict[]>();
  for (const r of rows) if (rowKey(r, "kind") === "kpi" && truthy(rowKey(r, "sub")) && byId.has(rowKey(r, "parent_kid"))) push(subs, rowKey(r, "parent_kid"), r);
  const out: Dict[] = [];
  for (const n of csfNos) {
    const tops = rows.filter((r) => rowKey(r, "kind") === "kpi" && !truthy(rowKey(r, "sub")) && rowKey(r, "csf_no") === n);
    const orph = rows.filter((r) => rowKey(r, "kind") === "kpi" && truthy(rowKey(r, "sub")) && !byId.has(rowKey(r, "parent_kid")) && rowKey(r, "csf_no") === n);
    const groups: Dict[] = [];
    for (const k of tops) {
      const u = under.get(k.id) ?? [];
      groups.push(group(k, [k, ...(subs.get(k.id) ?? []), ...u.filter((x) => x.kind === "ap"), ...u.filter((x) => x.kind === "ind")], deps));
    }
    const gks = [...ghostRows.values()].filter((e) => e.n === n);
    gks.sort((a, b) => {
      const sa = pyStr(rowKey(gh.get(a.k), "number"));
      const sb = pyStr(rowKey(gh.get(b.k), "number"));
      return sa < sb ? -1 : sa > sb ? 1 : (a.k as number) - (b.k as number);
    });
    for (const e of gks) {
      const gg = group(null, e.rows, deps, `ghost-${pyStr(e.k)}`);
      gg.ghost = gh.get(e.k);
      groups.push(gg);
    }
    const tl = [...orph, ...(tails.get(n) ?? [])];
    if (tl.length) groups.push(group(null, tl, deps, `tail-${pyStr(n)}`));
    if (!groups.length) continue;
    out.push(csfOf(n, meta.get(n) ?? { name: "", weight: null, definition: "" }, groups, deps));
  }
  if (closing.length) out.push(csfOf(null, { name: "Leading indicators", weight: null, definition: "" }, [group(null, closing, deps, "tail-ind")], deps));
  let cur: unknown = null;
  for (const c of out) {
    for (const gr of c.groups as Dict[]) {
      if (!gr.tail && !gr.all_done) {
        cur = gr.key;
        break;
      }
    }
    if (truthy(cur)) break;
  }
  if (!truthy(cur)) {
    cur = null;
    for (const c of out) {
      for (const gr of c.groups as Dict[]) {
        if (gr.tail && !gr.all_done) {
          cur = gr.key;
          break;
        }
      }
      if (truthy(cur)) break;
    }
  }
  return [out, truthy(cur) ? cur : null];
}

/** The rows in plan order as (a flat display list, the keys in the same order). */
export function tableLayout(rows: Dict[], factors: Dict[], deps: RowDeps): [Dict[], unknown[]] {
  const [lay] = planLayout(rows, factors, null, deps);
  const out: Dict[] = [];
  const order: unknown[] = [];
  for (const c of lay) {
    out.push({ t: "csf", n: c.n, name: c.name, weight: c.weight, words: c.words, tone: c.tone, open: false, rows: (c.groups as Dict[]).flatMap((x) => x.rows as Dict[]) });
    for (const gr of c.groups as Dict[]) {
      for (const r of gr.rows as Dict[]) {
        const lvl = r === gr.head || gr.tail ? 0 : r.kind === "kpi" ? 1 : 2;
        out.push({ t: "row", r, csf: c.n, level: lvl, ap_of: null, n_aps: 0, aps_words: "" });
        order.push(r.key);
      }
    }
  }
  return [out, order];
}

const hm12 = (hh: number, mm: number): string => `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, "0")} ${hh < 12 ? "am" : "pm"}`;

/** A stored UTC time as MYT [y, m, d, hh, mm] (the shared `mytStamp`, read as numbers), or null. */
function mytParts(utc: unknown): [number, number, number, number, number] | null {
  const st = mytStamp(utc);
  if (!st) return null;
  const g = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)$/.exec(st)!;
  return [Number(g[1]), Number(g[2]), Number(g[3]), Number(g[4]), Number(g[5])];
}

/** The done bar once a coordinator's Lock and submit has locked the month, or null. */
export function lockDoneBar(store: RowsStore, plan: Dict, month: number): Dict | null {
  const r = store.lockSubmitAudit(rowKey(plan, "id"), month);
  if (r === null) return null;
  const p = mytParts(r.at);
  const when = p ? `${p[2]} ${MONTH_ABBR[p[1] - 1]}, ${hm12(p[3], p[4])}` : "";
  const words = "Locked and submitted" + (truthy(r.full_name) ? ` by ${pyStr(r.full_name)}` : "") + (when ? ` on ${when}` : "");
  return { state: "done", words, title: words };
}

/** The owner's status line under their input; '' for no input. */
export function oiStatusWords(oi: Dict | null, kind: string, deps: Pick<RowDeps, "todayMyt">, store: RowsStore | null = null): string {
  if (oi === null) return "";
  const res = kind === "kpi" ? "result" : "figure";
  const use = rowKey(oi, "coord_use");
  const fig = truthy(rowKey(oi, "coord_fig")) ? pyStr(rowKey(oi, "coord_fig")) : "";
  let who: string | null = null;
  if (truthy(use) && store !== null && "coord_by" in oi && truthy(oi.coord_by)) {
    const r = store.userFullName(oi.coord_by);
    who = r !== null ? sv(r.full_name) : null;
  }
  const w = truthy(who) ? (who as string) : "A coordinator";
  if (use === "used") return `${w} used your input${fig ? `: ${res} ${fig}` : ""}.`;
  if (use === "changed") return `${w} used your input and changed the ${res}${fig ? ` to ${fig}` : ""}.`;
  if (use === "own") return `${w} entered their own ${res}${fig ? `: ${fig}` : ""}.`;
  return `Saved ${oiTimeWords(deps, rowKey(oi, "saved_at"))}. Your coordinators decide what goes on the report.`;
}

/** True when the month's last Lock and submit was the BU CEO's own. */
export function monthLockedByCeo(store: RowsStore, planId: unknown, month: unknown): boolean {
  const r = store.lockSubmitRole(planId, month);
  return r !== null && r.role === "bu_ceo";
}

/** "Submitted by the coordinator 2:40 pm · result 93.7" for a final row that has been sent; '' before. */
export function oiSubmittedWords(row: Dict | null, kind: string, deps: Pick<RowDeps, "todayMyt">, byCeo = false): string {
  if (row === null || !truthy(rowKey(row, "submitted_at"))) return "";
  const fig = kind === "kpi" ? rowKey(row, "actual") : rowKey(row, "actual") !== null ? rowKey(row, "actual") : rowKey(row, "pct_done");
  const res = kind === "kpi" ? "result" : "figure";
  return `Submitted by the ${byCeo ? "BU CEO" : "coordinator"} ${oiTimeWords(deps, rowKey(row, "submitted_at"))}${fig !== null ? ` · ${res} ${fplainCommas(fig)}` : ""}`;
}
