// OneHR CSF port, C4c piece 10g: the coordinator's board D, the "<Month> submission" under the dashboard card. Source: OneHR @ rev-a, source_module_coord 2057-2307:
// _myt_stamp 2057, _NB / BOARD_REVIEWER / BOARD_NOTE / ACTIVITY_SHOWN 2070-2075, _nb_dates 2078, _days_words 2083, _join_and 2087, _act_time 2091, _item_refs 2101, activity_rows 2116,
// board_sub 2179, board_d 2194.
// Everything board D shows is worked out here and nothing is written (a GET): the activity, the item names and the KPIs sent back are one batched read each. Roles and job titles only,
// never a name. Real here: review_steps and bg_return_rows (csf-review-signoff.ts, 9a), day_text, dshort, the month names. Seams (other C4c pieces own them, so the test scripts them):
// the activity read (C.activity, a store method with its SQL below), month_state / signoff_kind / month_dates / released_to_exco (SignoffDeps), A.display_bg (SignoffPlatform),
// and load_table / counts (clusters A and B, 10c and 10a: `BoardDeps.loadTable` / `counts`).
import { dshort } from "./csf-checkin-pure";
import { MONTHS, mytStamp } from "./csf-coord-save";
import type { Row } from "./csf-checkin-view";
import { PyDate, PyError, pyStr, truthy, type Dict } from "./csf-py";
import { B as WB, D as DIGIT, pyIntOfText, pySplit } from "./csf-pytext";
import { monthName } from "./csf-review-notify";
import { dayText } from "./csf-review-other";
import { bgReturnRows, reviewSteps, type SignoffDeps, type SignoffPlatform, type SignoffStore } from "./csf-review-signoff";

export const NB = " ";
export const BOARD_REVIEWER: Record<string, string> = { units: "BU CEO", single: "BG CEO", none: "BU CEO" };
export const BOARD_NOTE: Record<string, string> = {
  units: "Once your BU CEO approves, your BG CEO signs off your unit. Then copies go to Group committee.",
  single: "Copies go to Group committee once your BG CEO signs off.",
  none: "Copies go to Group committee once your BU CEO approves.",
};
export const ACTIVITY_SHOWN = 4; // the latest four are listed, the rest sit in a fold ("N more")

export interface BoardStore extends SignoffStore {
  /** C.activity(db, plan_id, month): SELECT * FROM csf_activity WHERE plan_id=? AND month=? ORDER BY at DESC, id DESC (newest first, ties newest id first) */
  activity(planId: unknown, month: number): Row[];
  /** SELECT id, number FROM csf_kpis_live WHERE plan_id=? AND id IN (...) (kind "kpi") or FROM csf_actions_live (kind "ap"): the ids are sorted, de-duplicated, never empty */
  itemNumbers(kind: "kpi" | "ap", planId: unknown, ids: number[]): Row[];
  /** SELECT m.kpi_id, m.status, k.number, k.name FROM csf_months m JOIN csf_kpis_live k ON k.id=m.kpi_id WHERE k.plan_id=? AND m.month=? (no ORDER BY: a later row of a KPI wins) */
  monthKpiRows(planId: unknown, month: number): Row[];
}

export interface BoardDeps extends SignoffDeps {
  /** load_table(db, u, plan, month, iso): cluster A (10c). Only read when no table is handed in. */
  loadTable(u: Row, plan: Row, month: number, iso: string): Dict;
  /** counts(rows): cluster B (10a). Board D reads cards and cards_done. */
  counts(rows: Row[]): Dict;
}

const NB_DATES = new RegExp(`${WB}(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (${DIGIT}+) (${MONTHS.join("|")})${WB}`, "gu");

/** s[:10] of a value that may be None: a None is Python's TypeError. */
function head10(s: string | null): string {
  if (s === null) throw new PyError("TypeError", "'NoneType' object is not subscriptable");
  return Array.from(s).slice(0, 10).join("");
}

/** _nb_dates: 'Mon 9 Nov' held together so a date never breaks across lines. */
export function nbDates(text: string): string {
  return text.replace(NB_DATES, (_m, d: string, n: string, mo: string) => `${d}${NB}${n}${NB}${mo}`);
}

export const daysWords = (n: number): string => `${n} day${n === 1 ? "" : "s"}`;

export function joinAnd(xs: string[]): string {
  return xs.length === 1 ? xs[0]! : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

/** _act_time: 'Today 09:12' for a time on today's MYT day, else 'Mon 9 Nov' (MYT). */
export function actTime(utcText: unknown, iso: string): string {
  const stamp = mytStamp(utcText);
  if (stamp === null) return "";
  if (head10(stamp) === iso) return `Today ${stamp.slice(11, 16)}`;
  return dshort(head10(stamp));
}

const refKey = (kind: unknown, id: unknown): string => `${pyStr(kind)}\u0000${pyStr(id)}`;

/** _item_refs: {(kind, id): 'KPI 1.1' | 'AP 2.1.1'} for every item the activity names: two batched reads (KPIs, action plans), none a row. */
export function itemRefs(store: Pick<BoardStore, "itemNumbers">, planId: unknown, acts: Row[]): Map<string, string> {
  const ids = (k: string): number[] => [...new Set(acts.filter((a) => a.item_kind === k && truthy(a.item_id)).map((a) => a.item_id as number))].sort((x, y) => x - y);
  const out = new Map<string, string>();
  const kpi = ids("kpi");
  const ap = ids("ap");
  if (kpi.length) for (const r of store.itemNumbers("kpi", planId, kpi)) out.set(refKey("kpi", r.id), `KPI${NB}${pyStr(r.number)}`);
  if (ap.length) {
    for (const r of store.itemNumbers("ap", planId, ap)) {
      const num = truthy(r.number) ? pyStr(r.number) : "AP";
      out.set(refKey("ap", r.id), (num.toUpperCase().startsWith("AP") ? num : `AP ${num}`).replaceAll(" ", NB));
    }
  }
  return out;
}

export interface ActLine { when: string; words: string }

/** activity_rows: the Activity column's lines, newest first, worded from the coordinator's side. Several KPIs sent back in one action are one line. `acts` is C.activity's rows. */
export function activityRows(acts: Row[], refs: Map<string, string>, meId: unknown, kind: string, mname: string, group: unknown, iso: string): ActLine[] {
  const rv = BOARD_REVIEWER[kind];
  if (rv === undefined) throw new PyError("KeyError", kind);
  const out: ActLine[] = [];
  const n = acts.length;
  const refOf = (a: Row): string => refs.get(refKey(a.item_kind, a.item_id)) ?? "";
  let i = 0;
  while (i < n) {
    const a = acts[i]!;
    const k = a.kind;
    const ref = refOf(a);
    const mine = a.actor_id === meId;
    const who = mine ? "You" : "Another coordinator";
    const title = truthy(a.detail) ? pyStr(a.detail) : "";
    let words: string;
    if (k === "ceo_sent_back" || k === "bg_sent_back") { // the rows of one action share their time: they read as one line
      let grp = [ref];
      while (i + 1 < n && acts[i + 1]!.kind === k && acts[i + 1]!.at === a.at) {
        i += 1;
        grp.push(refOf(acts[i]!));
      }
      grp = grp.reverse().filter((g) => truthy(g)); // the rows come newest first: list the KPIs in the order they were sent back
      const names = grp.length ? joinAnd(grp) : "a KPI";
      words = k === "ceo_sent_back" ? `Your ${rv} sent back ${names}` : `Your BG CEO sent ${names} back to your BU CEO`;
    } else if (k === "asked") {
      words = `${who} asked ${title || "an owner"}${ref ? ` · ${ref}` : ""}`;
    } else if (k === "answered") {
      words = `${title || (a.role === "kpi_owner" ? "The KPI owner" : "The action plan owner")} answered${ref ? ` \u00b7 ${ref}` : ""}`;
    } else if (k === "reminded") {
      words = `${who} reminded ${title || "an owner"}${ref ? ` · ${ref}` : ""}`;
    } else if (k === "reminded_all") {
      let cnt: number;
      try {
        const first = truthy(a.detail) ? pySplit(pyStr(a.detail))[0] : undefined;
        if (first === undefined) throw new PyError("IndexError", "list index out of range");
        cnt = pyIntOfText(first);
      } catch (e) {
        if (!(e instanceof PyError && (e.pyClass === "ValueError" || e.pyClass === "IndexError"))) throw e;
        cnt = 0;
      }
      words = `${who} reminded ${cnt ? `${cnt} owner${cnt === 1 ? "" : "s"}` : "the owners still waiting"}`;
    } else if (k === "sent") {
      words = `${who} sent ${mname} to your ${rv}`;
    } else if (k === "ceo_amended") {
      const det = truthy(a.detail) ? pyStr(a.detail) : "";
      const tail = det.includes(": ") ? det.slice(det.indexOf(": ") + 2) : det;
      words = `Your BU CEO amended ${ref || "a line"}${det ? ` (${tail})` : ""}`;
    } else if (k === "replied") {
      words = `${who} answered ${ref || "a KPI"}`;
    } else if (k === "approved") {
      words = `Your ${a.role === "bg_ceo" ? "BG CEO" : "BU CEO"} approved ${mname}`;
    } else if (k === "ready_for_signoff") {
      i += 1;
      continue; // the same approval, told to the BG CEO: the Approved line says it
    } else if (k === "signed_off") {
      words = `Your BG CEO signed off ${mname}`;
    } else if (k === "report_dropped") {
      words = `${who} dropped in the ${mname} report`;
    } else if (k === "dates_set") {
      // a group date moved alone logs a dates_set and a group_dates_set of the same words: the group line says it
      if (acts.some((b) => b.kind === "group_dates_set" && b.detail === a.detail && b.actor_id === a.actor_id && b.at === a.at)) {
        i += 1;
        continue;
      }
      words = `${who} planned ${mname}’s dates`;
    } else if (k === "group_dates_set") {
      words = mine ? "You moved the group’s dates" : `A ${pyStr(group)} coordinator moved the group’s dates`;
    } else {
      i += 1;
      continue;
    }
    out.push({ when: actTime(a.at, iso), words: nbDates(words) });
    i += 1;
  }
  return out;
}

/** board_sub: the month's state in one line, from board D's own header words (one source). */
export function boardSub(b: Dict): string {
  const hd = b.hd as Dict;
  const chipWords = pyStr((hd.chip as Dict).words);
  const low = (x: string): string => (x ? Array.from(x)[0]!.toLowerCase() + Array.from(x).slice(1).join("") : "");
  const st = b.state;
  const end = pyStr(hd.end);
  if (st === "released") return chipWords;
  if (st === "bgback") return truthy(end) ? `${chipWords} · ${end}` : chipWords;
  const head = pyStr(hd.m);
  const tail = [low(chipWords), low(end)].filter((x) => x).join(", ");
  return head ? `${head} · ${tail}` : tail;
}

/** Python's str ordering for two values: both text, else a TypeError (None >= None too). */
function pyCmp(x: unknown, y: unknown): number {
  if (typeof x !== "string" || typeof y !== "string") throw new PyError("TypeError", "'<' not supported between instances");
  return x < y ? -1 : x > y ? 1 : 0;
}

const dayNo = (d: PyDate): number => Date.UTC(d.y, d.m - 1, d.d) / 86400000;

/** board_d: everything board D shows for one unit-month, for the coordinator `u`: {state, kind, mname, hd, act, c3, post_url, next}. */
export function boardD(store: BoardStore, platform: SignoffPlatform, deps: BoardDeps, u: Row, plan: Row, month: number, iso: string, t: Dict | null = null): Dict {
  const bg = plan.business_group;
  const co = plan.company;
  const fy = plan.fy;
  const kind = deps.signoffKind(bg, co);
  const rv = BOARD_REVIEWER[kind];
  if (rv === undefined) throw new PyError("KeyError", String(kind));
  const md: Dict = deps.monthDates(bg, co, fy, month) ?? {};
  const mname = monthName(month);
  const today = PyDate.fromIso(iso);
  const tab: Dict = t !== null && truthy(t) ? t : deps.loadTable(u, plan, month, iso);
  const rows = tab.rows as Row[];
  const cn = deps.counts(rows);
  const ms = deps.monthState(plan, month, iso);
  const pm = store.planMonthStatus(plan.id, month) ?? "open";
  const so = kind === "units" ? store.signoffRow(plan.id, month) : null;
  const returns = bgReturnRows(store, plan.id, month);
  const acts = store.activity(plan.id, month);
  const refs = itemRefs(store, plan.id, acts);
  const d = (key: string): string => (truthy(md[key]) ? dshort(md[key]) : "");
  const approvedAt = acts.find((a) => a.kind === "approved")?.at ?? null;
  const sentAt = [...acts].reverse().find((a) => a.kind === "sent")?.at ?? null;
  const dayOf = (at: unknown): string => (truthy(at) && mytStamp(at) !== null ? dshort(head10(mytStamp(at))) : "");
  const sentDay = dayOf(sentAt);
  // the state
  let state: string;
  if (pm === "approved" || ms === "approved") {
    state = kind === "units" && so !== null && so.status === "waiting" ? "bgwait" : "released";
  } else if (kind === "units" && returns.length > 0) {
    state = "bgback";
  } else if (pm === "in_review" || (ms === "in_review" && !rows.some((r) => truthy((r.item as Dict).editable)))) {
    state = "review";
  } else {
    state = "send";
  }
  // the header
  let hd: Dict;
  if (state === "send") {
    const days = truthy(md.send_on) ? dayNo(today) - dayNo(PyDate.fromIso(pyStr(md.send_on))) : 0;
    const chip = days > 0 ? { cls: "red", words: `${daysWords(days)} late` }
      : days >= -1 ? { cls: "amber", words: days === 0 ? "Due today" : "Due tomorrow" } : { cls: "", words: "On track" };
    hd = { m: `Send to your ${rv} · due ${d("send_on")}`, chip, end: `${pyStr(cn.cards_done)} of ${pyStr(cn.cards)} cards done` };
  } else if (state === "review") {
    const by = kind === "single" ? md.signoff_on : md.review_on;
    hd = { m: sentDay ? `Sent ${sentDay}` : "Sent", chip: { cls: "blue", words: `With your ${rv}` }, end: truthy(by) ? `${kind === "single" ? "Review and sign-off" : "Review"} by ${dshort(by)}` : "" };
  } else if (state === "bgwait" || state === "bgback") {
    const ap = dayOf(approvedAt);
    const m = ap ? `Your BU CEO approved ${ap}` : "Your BU CEO approved";
    hd = state === "bgwait"
      ? { m, chip: { cls: "blue", words: "With your BG CEO" }, end: truthy(md.signoff_on) ? `Sign-off by ${d("signoff_on")}` : "" }
      : { m, chip: { cls: "amber", words: "Sent back by your BG CEO" }, end: `${returns.length} KPI${returns.length === 1 ? "" : "s"} back with your BU CEO` };
  } else {
    const pmr = store.planMonthApprovedAt(plan.id, month);
    const when = (so !== null && truthy(so.signed_at) ? so.signed_at : null) ?? (pmr !== null ? pmr.approved_at : null);
    hd = { m: "", chip: { cls: "green", words: truthy(when) ? `Copies out ${pyStr(dayText(when, platform))}` : "Copies out" }, end: "" };
  }
  hd.m = nbDates(pyStr(hd.m));
  hd.end = nbDates(pyStr(hd.end));
  const base = `/csf/coordinator/${pyStr(plan.id)}/${pyStr(fy)}/${month}`;
  // column 1: activity
  const lines = activityRows(acts, refs, u.id, kind, mname, platform.displayBg(bg), iso);
  const act = { rows: lines.slice(0, ACTIVITY_SHOWN), more: lines.slice(ACTIVITY_SHOWN) };
  // column 2
  const meetBy = d("mmm_on");
  const meet = { small: meetBy ? nbDates(`${meetBy} · reads ${kind === "single" ? "the report you sent" : "the BU CEO’s approved report"}`) : "" };
  const steps = reviewSteps(store, platform, deps, plan, month, iso);
  const tlItem = (name: unknown, sub: unknown, st: string): Dict => ({ name, sub: nbDates(pyStr(sub)), state: st });
  let c3: Dict;
  if (state === "send") {
    const sendLate = truthy(md.send_on) && iso > pyStr(md.send_on);
    const tl = [tlItem("You send", sendLate ? `was due ${d("send_on")}` : d("send_on"), sendLate ? "late" : "here")];
    for (const s of steps) tl.push(tlItem(s.name, truthy(s.date) && iso > pyStr(s.date) ? `was due ${pyStr(s.sub)}` : s.sub, ""));
    c3 = { title: "Review and sign-off", sub: "after you send", tl, rows: null, note: "" };
  } else if (state === "released") {
    const tl = [tlItem("You send", sentDay, "done"), ...steps.map((s) => tlItem(s.name, s.sub, "done"))];
    c3 = { title: "Review and sign-off", sub: "all done", tl, rows: null, note: "" };
  } else if (state === "bgwait") {
    const late = truthy(md.signoff_on) && iso > pyStr(md.signoff_on);
    const tl = [tlItem("BU CEO approved", dayOf(approvedAt), "done"),
      tlItem("BG CEO signs off", late ? `was due ${d("signoff_on")}` : `by ${d("signoff_on")}`, late ? "late" : "here"),
      tlItem("Copies out", "Group committee, on BG CEO sign-off", "")];
    c3 = { title: "BG CEO sign-off", sub: "your unit", tl, rows: null, note: "Your BG CEO signs off each unit on its own, so other units never hold yours back." };
  } else if (state === "bgback") {
    const rr = returns.map((r) => ({ ref: `KPI${NB}${pyStr(r.number)}`, name: r.name, sub: nbDates(`BG CEO sent it back ${pyStr(dayText(r.at, platform))}`),
      chip: { cls: "amber", words: "With your BU CEO" }, url: "", remind_url: "" }));
    c3 = { title: "BG CEO sign-off", sub: "your unit", tl: null, rows: rr, empty: "", note: `Once your BU CEO approves it again, the unit goes back to your BG CEO to sign off by ${d("signoff_on")}.` };
  } else { // review: the KPIs the reviewer sent back to the coordinator (one batched read), each "To answer" or "Answered"
    const back = new Map<unknown, Row>();
    for (const r of store.monthKpiRows(plan.id, month)) back.set(r.kpi_id, r);
    const sbAt = new Map<unknown, string>();
    for (const a of [...acts].reverse()) { // oldest first: the latest send-back of each KPI wins
      if (a.kind === "ceo_sent_back" && truthy(a.item_id)) sbAt.set(a.item_id, a.at as string);
    }
    const rr: Dict[] = [];
    for (const [kid, at] of sbAt) {
      const r = back.get(kid);
      if (r === undefined) continue;
      const open = r.status === "sent_back";
      const ans = open ? null : ([...acts].reverse().find((a) => pyCmp(a.at, at) >= 0 && (a.kind === "sent" || (a.kind === "replied" && a.item_id === kid))) ?? null)?.at ?? null;
      const sub = open ? `Sent back ${dshort(head10(mytStamp(at)))}` : (truthy(ans) ? `Answered ${dshort(head10(mytStamp(ans)))}` : "Answered");
      rr.push({ ref: `KPI${NB}${pyStr(r.number)}`, name: r.name, sub: nbDates(sub), at, chip: { cls: open ? "red" : "green", words: open ? "To answer" : "Answered" },
        url: `${base}?view=month#row-k${pyStr(kid)}`, remind_url: "" });
    }
    rr.sort((x, y) => -pyCmp(x.at, y.at));
    c3 = { title: `${rv} review`, sub: "sent back to you", tl: null, rows: rr, empty: "Nothing has been sent back to you.", note: BOARD_NOTE[kind] };
  }
  c3.meet = meet;
  return { state, kind, mname, hd, act, c3, post_url: base, next: "/dashboard?view=csf" };
}
