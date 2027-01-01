// OneHR CSF port, C4b piece 3d: the BU CEO's review list as words (the KPI box and the lead layout). Source: OneHR @ rev-a, source_module_review 440-730
// (line_achievement, ach_item, pct_of_plan, kpi_box, kpi_lines, row_needs, _holder_words, _kid_row, lead_layout, log_counts, _join_nums, _missing_words, guide_lines, score_words,
// _kpi_ref, missing_sentence, _names_number, with_missing_named) and when_text (1061).
// Rules kept from S: everything the page shows is worked out HERE from the numbers the engine already stored; the box shows the year-to-date figure in the engine's stored tint
// (a share-of-plan KPI shows its % of plan), a KPI that is not due or has no target yet shows words in a dashed box; row_needs is THE one rule for what a line needs of the BU CEO
// (a CSF with none folds to its band); ach_item is THE rule for what a line adds to its CSF's weighted achievement (a "Target to follow" line keeps the CSF partial); the guide's
// words are written in code from the review's own numbers (no model); a partial figure is never printed as a total.
// Pure: every function reads the dicts it is given. A missing key the source reads with [] raises KeyError here too.
import { csfAchRound, csfAchText, csfAchTint, csfAchWeighted, csfAchievement, csfPartsShareAchievement, csfScoreText, TARGET_FOLLOW_TITLE, TARGET_FOLLOW_WORDS, type BuScore } from "./csf-score";
import { fnum } from "./csf-checkin-pure";
import type { Row } from "./csf-checkin-view";
import { MONTH_ABBR } from "./csf-periods";
import { PyDate, PyError, pyStr, truthy } from "./csf-py";
import { D, pyRstrip, pyStrip } from "./csf-pytext";

/** ln["k"]: a missing key is a KeyError. */
function req(o: Row, k: string): unknown {
  if (!Object.hasOwn(o, k)) throw new PyError("KeyError", k);
  return o[k];
}
/** ln.get("k"): a missing key reads as None. */
const get = (o: Row, k: string): unknown => (Object.hasOwn(o, k) ? (o[k] ?? null) : null);
const orElse = (x: unknown, d: string): unknown => (truthy(x) ? x : d);
const s = (x: unknown): string => pyStr(x);
const notNone = (x: unknown): boolean => x !== null && x !== undefined;
const DOT = " · ";

const DAY_ABBR = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const STRP = /^([0-9]{4})-(1[0-2]|0[1-9]|[1-9])-(3[0-1]|[1-2][0-9]|0[1-9]|[1-9]| [1-9])\s+(2[0-3]|[0-1][0-9]|[0-9]):([0-5][0-9]|[0-9]):(6[0-1]|[0-5][0-9]|[0-9])$/;

/** when_text: a stored UTC time as MYT words for a thread or a note: 'Wed 7 Oct, 09:40'. A value that is not a time passes through. */
export function whenText(ts: unknown): unknown {
  const t = pyStrip(s(ts)).replaceAll("T", " ");
  const m = STRP.exec(Array.from(t).slice(0, 19).join(""));
  if (!m || Number(m[6]) > 59) return truthy(ts) ? ts : "";
  let day: PyDate;
  try {
    day = new PyDate(Number(m[1]), Number(m[2]), Number(String(m[3]).trim()));
  } catch (e) {
    if (e instanceof PyError && e.pyClass === "ValueError") return truthy(ts) ? ts : "";
    throw e;
  }
  const h = Number(m[4]) + 8;
  const d = h >= 24 ? day.addDays(1) : day;
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${DAY_ABBR[d.weekday()]} ${d.d} ${MONTH_ABBR[d.m - 1]}, ${two(h % 24)}:${two(Number(m[5]))}`;
}

/** A KPI line's YEAR-TO-DATE achievement (actual / plan, a lower-is-better KPI flipped) as a float, or None. A KPI with parts scored as a share of plan holds its % of plan as its year to date. */
export function lineAchievement(ln: Row): number | null {
  if (truthy(get(ln, "share"))) return csfPartsShareAchievement(get(ln, "ytd"), get(ln, "share"));
  return csfAchievement(get(ln, "ytd"), get(ln, "plan_ytd"), get(ln, "direction"));
}

/** (achievement, weight) a KPI line adds to its CSF's weighted year-to-date achievement, or null when it is left out. THE rule the review and the tracker's YTD % column both ask. */
export function achItem(ln: Row): [number | null, unknown] | null {
  if (truthy(get(ln, "target_follow"))) return [null, req(ln, "weight")];
  if (truthy(get(ln, "not_due"))) return null;
  const inState = req(ln, "state") === "in";
  const achV = inState ? lineAchievement(ln) : null;
  if (inState && achV === null) return null;
  return [achV, req(ln, "weight")];
}

/** A KPI's year-to-date achievement against its plan to date as a whole percent, or null. For a box's hover. */
export function pctOfPlan(ln: Row): number | null {
  return csfAchRound(lineAchievement(ln));
}

export interface KpiBox { num: string; unit: unknown; tint: unknown; tip: string; kind: "val" | "none" }

/** The read-only box of a KPI line as words: kind 'val' (the year-to-date figure in its tint) or 'none' (dashed: "Not in yet" / "Not due"). */
export function kpiBox(ln: Row, notInText = "Not in yet"): KpiBox {
  const unit = orElse(get(ln, "unit"), "count");
  if (truthy(get(ln, "target_follow"))) return { num: TARGET_FOLLOW_WORDS, unit, tint: "", tip: TARGET_FOLLOW_TITLE, kind: "none" };
  if (truthy(get(ln, "not_due"))) return { num: "Not due", unit, tint: "", tip: s(req(ln, "not_due")), kind: "none" };
  if (req(ln, "state") !== "in" || get(ln, "ytd") === null) return { num: notInText, unit, tint: "", tip: "OneHR works the year to date out once the figure is in", kind: "none" };
  const ach = pctOfPlan(ln);
  const parts: string[] = ach !== null ? [`${ach}% of plan to date`] : [];
  parts.push(`plan to date ${s(orElse(req(ln, "plan_text"), "-"))}, year to date ${s(orElse(req(ln, "ytd_text"), "-"))}`);
  if (truthy(get(ln, "score_text"))) parts.push(`score ${s(get(ln, "score_text"))}`);
  if (truthy(get(ln, "variance"))) parts.push(s(get(ln, "variance")));
  if (truthy(get(ln, "share")) && ach !== null) return { num: String(ach), unit: "% of plan", tint: orElse(get(ln, "rag"), ""), tip: parts.join(DOT), kind: "val" };
  return { num: fnum(req(ln, "ytd")), unit, tint: orElse(get(ln, "rag"), ""), tip: parts.join(DOT), kind: "val" };
}

/** (l2, lo, l3): the target in bold (with the plan to date), the owner's name, and the grey weight / how often / definition. */
export function kpiLines(ln: Row): [string, string, string] {
  const tgt = s(orElse(get(ln, "target_text"), ""));
  const gate = truthy(get(ln, "gate"));
  let l2 = tgt ? `Target ${tgt}${gate ? ", a gate" : ""}` : gate ? "A gate" : "";
  if (truthy(get(ln, "plan_text")) && !gate) l2 += `${l2 ? DOT : ""}plan to date ${s(get(ln, "plan_text"))}`;
  const wt = notNone(get(ln, "weight")) ? `Weight ${fnum(get(ln, "weight"))}%` : "";
  const l3 = [wt, orElse(get(ln, "freq_word"), ""), orElse(get(ln, "definition"), "")].filter(truthy).map(s).join(DOT);
  return [l2, `Owner: ${s(orElse(get(ln, "owner_label"), "No owner"))}`, l3];
}

const lastKind = (thread: readonly Row[] | null | undefined): unknown => (thread && thread.length > 0 ? get(thread[thread.length - 1] as Row, "kind") : undefined);

/** THE one function that says what a KPI line needs of the BU CEO: a list of short reasons, [] for a line that is on plan. */
export function rowNeeds(ln: Row, thread: readonly Row[] | null | undefined): string[] {
  if (truthy(get(ln, "not_due"))) return [];
  const out: string[] = [];
  const st = req(ln, "state");
  if (st === "sent_back") out.push("sent back");
  else if (st !== "in") out.push("not in");
  else if (get(ln, "rag") === "red") out.push("off plan");
  else if (get(ln, "rag") === "amber") out.push("just short");
  if (lastKind(thread) === "reply") out.push("owner replied");
  return out;
}

/** _owner_words: who a line is with. A role shown while nobody is named is never written as though someone holds the line. */
function ownerWords(ln: Row): unknown {
  const role = get(ln, "owner_role");
  return truthy(role) ? `no named owner yet (${s(role)})` : req(ln, "owner_label");
}

export function holderWords(ln: Row, coordMode: boolean): unknown {
  return coordMode ? "the CSF coordinator" : ownerWords(ln);
}

/** An action plan or indicator of the month as a read-only row under its KPI or CSF. */
export function kidRow(o: Row): Row {
  return {
    kind: req(o, "kind") === "Action plan" ? "ap" : "ind", label: req(o, "label"), name: req(o, "name"), l2: orElse(get(o, "l2"), ""), num: orElse(get(o, "num"), ""),
    from: get(o, "from"), unit: orElse(get(o, "unit"), ""), tint: orElse(get(o, "tint"), ""), tip: orElse(get(o, "tip"), ""), note: orElse(get(o, "note"), ""),
    stands: orElse(get(o, "stands"), ""), evs: truthy(get(o, "evs")) ? get(o, "evs") : [], st_word: orElse(get(o, "st_word"), ""),
  };
}

export interface ReviewRv { lines: Row[]; n_in?: unknown; n_total?: unknown; score?: BuScore; colour?: unknown }

/** The review's list in plan order: [{n, name, weight, rows, loose, pill, waiting, need, open, words}]. Pure: it reads rv (load_lines, each line's thread set) and others (other_lines) only. */
export function leadLayout(rv: ReviewRv, others: readonly Row[], coordMode: boolean, acting: unknown, state: unknown, ro: unknown, bgReturns: ReadonlyMap<unknown, Row> | null = null): Row[] {
  const byKpi = new Map<unknown, Row[]>();
  const byCsf = new Map<unknown, Row[]>();
  const numOf = new Set<unknown>(rv.lines.map((ln) => ln.id));
  for (const o of others) {
    if (numOf.has(get(o, "kpi_id"))) {
      const k = get(o, "kpi_id");
      byKpi.set(k, [...(byKpi.get(k) ?? []), kidRow(o)]);
    } else {
      const k = get(o, "factor_id");
      byCsf.set(k, [...(byCsf.get(k) ?? []), kidRow(o)]);
    }
  }
  const out: Row[] = [];
  const seen = new Map<unknown, Row>();
  for (const ln of rv.lines) {
    let c = seen.get(req(ln, "csf_no"));
    if (c === undefined) {
      c = { n: req(ln, "csf_no"), name: req(ln, "csf_name"), weight: req(ln, "csf_weight"), fid: req(ln, "factor_id"), rows: [], loose: [], kpis: [], waiting: 0, need: 0 };
      seen.set(ln.csf_no, c);
      out.push(c);
    }
    const th = (truthy(get(ln, "thread")) ? (get(ln, "thread") as Row[]) : []) as Row[];
    let why = rowNeeds(ln, th);
    const bgret = bgReturns?.get(req(ln, "id")); // a KPI the BG CEO sent back is flagged on the BU CEO's page, with the note, until they approve again
    if (truthy(bgret)) why = [...why, "sent back by your BG CEO"];
    const [l2, lo, l3] = kpiLines(ln);
    const stIn = req(ln, "state") === "in";
    const notDue = truthy(get(ln, "not_due"));
    let under = "";
    if (notDue) under = "";
    else if (ln.state === "sent_back") under = `Sent back to ${s(holderWords(ln, coordMode))}`;
    else if (!stIn) under = `Still with ${s(holderWords(ln, coordMode))}`;
    if (stIn && truthy(get(ln, "late")) && !notDue) under = "Sent late";
    const unanswered = th.length > 0 && lastKind(th) === "reply";
    let remark: unknown;
    if (notDue) remark = orElse(get(ln, "explanation"), truthy(get(ln, "target_follow")) ? "Target to follow: the BU has not set this KPI's target yet." : "Not due this month: no figure is taken.");
    else if (stIn) remark = orElse(get(ln, "explanation"), get(ln, "rag") === "red" || get(ln, "rag") === "amber" ? "No note from the owner." : "");
    else if (ln.state === "sent_back") remark = `Sent back: ${s(orElse(get(ln, "note"), "to look at again"))}`;
    else remark = "";
    // the achievement beside the figure: the year to date, a dash when there is no plan or figure
    const achOn = stIn && !notDue;
    const achV = achOn ? lineAchievement(ln) : null;
    const ach = achOn ? csfAchText(achV) : "";
    const box0 = kpiBox(ln);
    // the strict three-column row: the target and the plan to date (l2) are in the figure's hover, then the year to date and what is left of the box's own hover
    let tipS = box0.kind === "val"
      ? [l2, ...box0.tip.split(DOT).filter((p) => !p.startsWith("plan to date"))].filter(truthy).join(DOT)
      : [l2, box0.tip].filter(truthy).join(DOT);
    if (box0.kind === "val" && truthy(get(ln, "ytd_text"))) tipS += `${DOT}year to date ${s(get(ln, "ytd_text"))}`;
    const row: Row = {
      ln, key: `k${s(ln.id)}`, why, open: why.length > 0, box: box0, box_s: { ...box0, tip: tipS }, ach, ach_tint: ach ? csfAchTint(achV) : "", ach_v: achV, l2, lo, l3, under,
      under_gap: !stIn && !notDue, remark, bgret: truthy(bgret) ? { note: req(bgret as Row, "note"), at: whenText(req(bgret as Row, "at")) } : null,
      kids: byKpi.get(ln.id) ?? [], n_thread: th.length, thread_open: unanswered || ln.state === "sent_back",
      can_comment: truthy(acting) && state === "in_review" && (ln.state === "in" || ln.state === "sent_back"),
    };
    (c.rows as Row[]).push(row);
    (c.kpis as Row[]).push({ weight: ln.weight, score: stIn ? get(ln, "score") : null, not_due: notDue && !truthy(get(ln, "target_follow")) });
    const it = achItem(ln); // target to follow: (None, w), the CSF stays partial; in with no plan: left out; not in: partial
    if (it !== null) ((c.ach_items ??= []) as unknown[]).push(it);
    if (!stIn && !notDue) c.waiting = (c.waiting as number) + 1;
    if (why.length > 0) c.need = (c.need as number) + 1;
  }
  for (const c of out) {
    c.loose = byCsf.get(c.fid) ?? [];
    byCsf.delete(c.fid);
  }
  if (out.length > 0) { // an action plan or indicator with neither a KPI nor a CSF of this plan closes the last CSF
    const last = out[out.length - 1] as Row;
    last.loose = [...(last.loose as Row[]), ...[...byCsf.values()].flat()];
  }
  for (const c of out) {
    const [av, cov, tot] = csfAchWeighted((c.ach_items ?? []) as [unknown, unknown][]); // each KPI capped at 120%; a dash-KPI makes it partial
    c.ach_v = av;
    c.pill = av !== null ? { text: csfAchText(av), colour: csfAchTint(av) } : null;
    c.partial_words = `Partial: ${cov} of ${tot} KPIs have an achievement, so there is no total yet`;
    c.all_not_due = (c.kpis as Row[]).every((k) => truthy(get(k, "not_due")));
    if (tot === 0 && !c.all_not_due) c.partial_words = "None of its KPIs has a plan to measure against, so there is no figure";
    c.open = (c.need as number) > 0;
    const need = c.need as number;
    if (state === "approved" || truthy(ro)) c.words = need ? `${need} to read` : "All on plan";
    else c.words = need ? `${need} need${need > 1 ? "" : "s"} your eye` : "All on plan";
  }
  return out;
}

/** (open, due this week): the log's open items, and those due from today to six days on. Dates are the stored ISO days. */
export function logCounts(log: readonly Row[], iso: string): [number, number] {
  const opn = log.filter((it) => req(it, "status") === "open");
  const end = PyDate.fromIso(iso).addDays(6).isoformat();
  return [opn.length, opn.filter((it) => { const d = req(it, "due_on"); return truthy(d) && iso <= (d as string) && (d as string) <= end; }).length];
}

export function joinNums(rows: readonly Row[]): string {
  const names = rows.map((r) => `${s((r.ln as Row).number)} ${s((r.ln as Row).name)}`);
  if (names.length <= 3) {
    if (names.length === 0) throw new PyError("IndexError", "list index out of range");
    return names.slice(0, -1).join(", ") + (names.length > 1 ? " and " : "") + (names[names.length - 1] as string);
  }
  return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}

/** '3.1 Cost per unit (sent back to Head of Operations); 3.2 Inventory days (Head of Supply Chain)': each KPI not in, with its owner's name. */
export function missingWords(missing: readonly Row[], coordMode: boolean): string {
  const parts = missing.slice(0, 5).map((r) => {
    const ln = r.ln as Row;
    const who = coordMode ? "CSF coordinator" : s(ownerWords(ln));
    return `${s(req(ln, "number"))} ${s(req(ln, "name"))} (${req(ln, "state") === "sent_back" ? "sent back to " : "with "}${who})`;
  });
  return parts.join("; ") + (missing.length > 5 ? ` and ${missing.length - 5} more` : "");
}

export interface GuideChip { label: string; show?: string; approve?: boolean }

/** The AI+ panel's words and chips for the review, written in code from the review's own numbers (no model is called): ([text, ...], [{label, show|approve}]). */
export function guideLines(layout: readonly Row[], rv: ReviewRv, mname: string, state: unknown, acting: unknown, ro: unknown, coordMode: boolean, mmmLine = ""): [string[], GuideChip[]] {
  const rows = layout.flatMap((c) => c.rows as Row[]);
  const nIn = req(rv as unknown as Row, "n_in");
  const nTotal = req(rv as unknown as Row, "n_total");
  const msgs: string[] = [];
  const chips: GuideChip[] = [];
  const lnOf = (r: Row): Row => r.ln as Row;
  const missing = rows.filter((r) => lnOf(r).state !== "in" && !truthy(get(lnOf(r), "not_due")));
  if (state === "approved") {
    msgs.push(`${mname} is approved, so the month is read-only. The figures, statuses and scores here are what the group view reads.`);
    if (missing.length > 0) msgs.push(`It was approved without KPI ${missing.map((r) => s(lnOf(r).number)).join(", ")}.`);
    if (truthy(mmmLine) && !truthy(ro)) msgs.push(mmmLine);
    return [msgs, chips];
  }
  if (state === "open" || state === "upcoming") {
    msgs.push(`${mname} is still open: ${s(nIn)} of ${s(nTotal)} KPIs are in. The review starts when every KPI is in, or on the digest date.`);
    return [msgs, chips];
  }
  msgs.push(`${mname}: ${s(nIn)} of ${s(nTotal)} KPIs are in.` + (missing.length > 0 ? ` Still out: ${missingWords(missing, coordMode)}.` : ""));
  if (coordMode && truthy(acting)) msgs.push("The month was filled in and verified by the CSF coordinator. Your comments go to the coordinators.");
  const why = (r: Row): string[] => r.why as string[];
  const off = rows.filter((r) => why(r).includes("off plan"));
  const short = rows.filter((r) => why(r).includes("just short"));
  if (off.length > 0 || short.length > 0) {
    const bits: string[] = [];
    if (off.length > 0) bits.push(`${joinNums(off)} ${off.length === 1 ? "is" : "are"} off plan`);
    if (short.length > 0) bits.push(`${joinNums(short)} ${short.length === 1 ? "is" : "are"} just short`);
    msgs.push(`What needs you: ${bits.join("; ")}. The rest are on plan, folded.`);
  } else msgs.push("Everything that is in is on plan.");
  if (!truthy(ro)) {
    const first = rows.find((r) => why(r).includes("owner replied"));
    let tail = first
      ? `Read ${mname}'s one-pager below (AI+ drafted it when the month reached you; edit any box), answer ${s(lnOf(first).number)}, then Approve.`
      : `Read ${mname}'s one-pager below (AI+ drafted it when the month reached you; edit any box), then Approve.`;
    if (missing.length > 0 && truthy(acting)) tail = `${tail.slice(0, -1)} (with ${missing.length} not in, if you will not wait).`;
    msgs.push(tail + (truthy(acting) ? " Once you approve, the month is locked and the group view reads it." : ""));
    if (truthy(mmmLine)) msgs.push(mmmLine);
  }
  if (truthy(acting)) {
    for (const r of [...off, ...short].slice(0, 3)) {
      if (!chips.some((c) => c.show === r.key)) chips.push({ label: `Show ${s(lnOf(r).number)}`, show: r.key as string });
    }
    chips.push({ label: missing.length > 0 ? `Approve with ${missing.length} not in` : "Approve", approve: true });
  }
  return [msgs, chips];
}

/** ('97%', 'Watch') for a complete score, or ('', 'Partial: 8 of 10 KPIs scored') - never a partial figure as a total. */
export function scoreWords(rv: { score: BuScore; colour?: unknown }): [string, string] {
  const { value, covered, total } = rv.score;
  if (value === null) {
    if (rv.score.allNotDue) return ["", "Not due"]; // every KPI is not due this month: no score, and nothing partial about it
    return ["", `Partial: ${covered} of ${total} KPIs scored, so there is no total yet`];
  }
  const WORD: Record<string, string> = { blue: "Ahead", green: "On track", amber: "Watch", red: "Off track" };
  const c = rv.colour;
  if (typeof c !== "string" || !Object.hasOwn(WORD, c)) throw new PyError("KeyError", s(c));
  return [csfScoreText(value), WORD[c] as string];
}

export const kpiRef = (ln: Row): string => `KPI ${s(req(ln, "number"))} ${s(req(ln, "name"))}`;

/** The sentence that names the KPIs that are not in ('Not yet in: KPI 2.2 Weighted win rate (with its owner), ...'). Built in code so the digest and the approved story always name them. */
export function missingSentence(lines: readonly Row[]): string {
  if (lines.length === 0) return "";
  const bits = lines.map((ln) => `${kpiRef(ln)} (${req(ln, "state") === "sent_back" ? "sent back to" : "still with"} ${Object.hasOwn(ln, "with_whom") ? s(ln.with_whom) : "its owner"})`);
  return `Not yet in: ${bits.join(", ")}.`;
}

const reEscape = (t: string): string => t.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

export function namesNumber(text: unknown, number: unknown): boolean {
  if (typeof number !== "string") throw new PyError("TypeError", "re.escape");
  return new RegExp(`(?<![${D}.])${reEscape(number)}(?!${D})`, "u").test(truthy(text) ? s(text) : "");
}

/** source_module_review._MISSING_PARA as Python writes it (its `$` is END: the end, or just before a final newline). */
export const MISSING_PARA_PY = "(?:^|\\n\\n)Not yet in: [^\\n]*(?=\\n\\n|$)";
const MISSING_PARA = new RegExp(MISSING_PARA_PY.replace("|$)", `|\\n?$)`), "gu");

/** The story, with the missing sentence added when it does not name every missing KPI (by its number). A story that already carries OneHR's own "Not yet in: ..." paragraph has it
 * REWRITTEN to cover every KPI that is out now, never a second "Not yet in:" beside it. */
export function withMissingNamed(story: string, lines: readonly Row[]): string {
  const absent = lines.filter((ln) => !namesNumber(story, req(ln, "number")));
  if (absent.length === 0) return story;
  MISSING_PARA.lastIndex = 0;
  if (MISSING_PARA.test(story)) {
    MISSING_PARA.lastIndex = 0;
    return pyStrip(`${pyStrip(story.replace(MISSING_PARA, ""))}\n\n${missingSentence(lines)}`);
  }
  return pyStrip(`${pyRstrip(story)}\n\n${missingSentence(absent)}`);
}
