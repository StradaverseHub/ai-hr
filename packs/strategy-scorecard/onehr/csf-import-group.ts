// OneHR CSF port, C5b-iii-a: the CSF import's Group matching (source_module_import 2181-2426 at rev-d): the file's Group-Standard CSF and its KPIs as the Group CSF will hold them, with a
// row of the difference list for everything the Group standard overrides. Pure: no clock, model or database. `grp` is what group_context returns ({std, kpis, holder_eid, seat, old});
// group_context and _old_group_work (database reads) are C5b-iii-b. groupCsf is the real seam resolve takes (ResolveDeps.groupCsf), replacing C5b-ii-b's stub.
// Parity oracle: scripts/onehr-parity/csf/csf_c5b3a.py. `old` is keyed by the standard's ord, its `ms` by the month (text keys here, as in every JS object).
import { pyRe } from "./csf-chat-text";
import { PyError, isPyInt, truthy } from "./csf-py";
import { pyIntOfText, pyLen } from "./csf-pytext";
import { allDates, clip, close, fig, matchPerson, norm, plain, readDirection, shortTitle, splitNames } from "./csf-import-forms";
import type { Person } from "./csf-import-forms";
import { kpiFileName } from "./csf-import-ai";
import { csfFyMonthEnd } from "./csf-periods";
import { csfDueText, csfGroupDueMonth, csfGroupLine } from "./csf-group-std";
import { resKpi, wfig } from "./csf-import-resolve";
import type { Rlike } from "./csf-import-resolve";

type Obj = { [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export const GROUP_NOTE_MAX = 6000;
const DUE_Q = pyRe("\\bq([1-4])\\s*(?:fy)?\\s*'?(\\d{4}|\\d{2})\\b", true);

const get = (d: Obj | null | undefined, k: string): any => (d && Object.hasOwn(d, k) ? d[k] : null); // eslint-disable-line @typescript-eslint/no-explicit-any
const or = <T>(x: T | null | undefined, d: T): T => (truthy(x) ? (x as T) : d);
/** d[k]: a missing key is a KeyError, as in S. */
const req = (d: Obj | null | undefined, k: string): any => { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!d || !Object.hasOwn(d, k)) throw new PyError("KeyError", k);
  return d[k];
};

/** C.csf_group_line(fy, ...): S's `d.year - fy` is a TypeError for an fy that is not a number once the due date reads as a date. */
function groupLine(fy: unknown, target: unknown, dueOn: unknown): number[] | null {
  if (!isPyInt(fy)) {
    if (csfGroupDueMonth(2000, dueOn) !== null) throw new PyError("TypeError", "unsupported operand type(s) for -: 'int' and a non-number fy");
    return null;
  }
  return csfGroupLine(fy, target, dueOn);
}

/** _due_in_words: the ONE date a figure's words give ("completed by Q1 2027" is 31 Mar 2027, "by Mar 2027" the month's last day), or null. */
export function dueInWords(text: unknown): string | null {
  const t = norm(text);
  const m = DUE_Q.exec(t);
  if (m) {
    let yr = pyIntOfText(m[2] as string);
    yr = yr < 100 ? yr + 2000 : yr;
    return csfFyMonthEnd(yr, pyIntOfText(m[1] as string) * 3).isoformat();
  }
  const d = allDates(t, true);
  return d.length === 1 ? (d[0] as string) : null;
}

/** _file_fig: [value or null, the file's figure as shown]: the number when one side gives exactly one (Form A first), else the words cut to 60 characters, else "blank". */
export function fileFig(k: Obj, field: string): [number | null, string] {
  const sides = [get(truthy(k.a) ? k.a : {}, field), get(truthy(k.b) ? k.b : {}, field)];
  for (const x of sides) if (truthy(x) && req(x, "why") === "ok") return [req(x, "v"), plain(req(x, "v"))];
  for (const x of sides) if (truthy(x) && norm(req(x, "raw"))) return [null, clip(norm(req(x, "raw")), 60)];
  return [null, "blank"];
}

export function fileUnit(k: Obj): string {
  for (const f of ["threshold", "target", "stretch", "baseline"]) {
    for (const side of [k.a, k.b]) {
      const u = get(or(get(truthy(side) ? side : {}, f), {}), "u");
      if (truthy(u)) return u as string;
    }
  }
  return "";
}

export function groupRow(rows: Obj[], where: string, was: string, keep: string, why: string): void {
  rows.push({ where, file: was, keep, why });
}

export const stdFig = (v: number | null): string => (v === null || v === undefined ? "None" : plain(v));

/** _restore_old: a re-import keeps the BU's own work on a Group KPI: what the new file does not give is put back from the draft it replaces. */
export function restoreOld(out: Obj, old: Obj | null | undefined, rows: Obj[], label: string): void {
  if (!truthy(old)) return;
  const o = old as Obj;
  if (get(out, "baseline") === null && get(o, "baseline") !== null) {
    out.baseline = o.baseline;
    if (truthy(get(o, "checked_by"))) out.keep_check = [o.checked_by, get(o, "checked_at")];
    groupRow(rows, `${label} baseline`, "not given", "kept from the earlier import", `the earlier import's baseline stays${truthy(get(o, "checked_by")) ? " with Group People's check" : ""}`);
  }
  if (!Object.keys(or(get(out, "ms"), {})).length && Object.values(or(get(o, "ms"), {})).some((v) => truthy(v))) {
    out.ms = { ...or(get(o, "ms"), {}) };
    groupRow(rows, `${label} milestones`, "not given", "kept from the earlier import", "the earlier import's milestone words stay");
  }
  if (!truthy(get(out, "source_system")) && truthy(get(o, "source"))) {
    out.source_system = o.source;
    const arrives = truthy(get(o, "arrives")) ? o.arrives : req(out, "arrives");
    const auto = truthy(get(o, "automatable")) ? o.automatable : req(out, "automatable");
    out.arrives = arrives;
    out.automatable = auto;
    groupRow(rows, `${label} data source`, "not given", "kept from the earlier import", "the earlier import's data source stays");
  }
  const back: string[] = [];
  for (const e of (or(get(o, "contrib"), []) as string[])) if (!(req(out, "contrib") as string[]).includes(e) && e !== get(out, "_holder")) back.push(e);
  if (back.length) {
    out.contrib = ([...out.contrib, ...back]).slice(0, 10);
    groupRow(rows, `${label} contributors`, `${out.contrib.length - back.length} named`, `${out.contrib.length}, ${back.length} kept from the earlier import`, "the people the BU added to the earlier import stay");
  }
}

/** _blank_group_kpi: a standard KPI the file has no KPI for: the Group's values and nothing of the BU's yet. */
export function blankGroupKpi(sk: Obj, gplan: number): Obj {
  const no = `${gplan}.${req(sk, "ord")}`;
  return { number: no, file_no: no, name: req(sk, "name"), definition: or(get(sk, "definition"), ""), formula: "", aps: [], inds: [], ai_fields: [], baseline: null, pm: Array(12).fill(null), ms: {},
    source_system: "", arrives: "typed", automatable: "no", owner: "", contrib: [], group_ord: sk.ord };
}

export function putGroupValues(out: Obj, sk: Obj): void {
  Object.assign(out, { threshold: req(sk, "target"), target: sk.target, stretch: req(sk, "stretch"), weight: req(sk, "weight"), unit: or(get(sk, "unit"), ""), direction: req(sk, "direction"),
    gate: truthy(req(sk, "is_gate")), ytd_basis: req(sk, "ytd_basis"), frequency: req(sk, "frequency"), due_on: req(sk, "due_on"), group_ord: sk.ord, owner: "" });
  out.ai_fields = (or(get(out, "ai_fields"), []) as string[]).filter((f) => ["baseline", "arrives", "automatable"].includes(f));
  delete out._holder;
}

const DIRECTION_WORD: Record<string, string> = { higher: "Higher is better", lower: "Lower is better" };

/** _group_kpi: the file's KPI that matches standard KPI `sk`, as the Group CSF will hold it, with a row of `rows` for each thing the standard overrides. */
export function groupKpi(r: Rlike, k: Obj, people: Person[], csf: unknown, grp: Obj, sk: Obj, rows: Obj[], fy: unknown): Obj {
  const out = resKpi(r, k, people, csf, sk);
  const a: Obj = or(k.a, {}), b: Obj = or(k.b, {});
  const lab = k.no as string;
  const thr = req(sk, "target");
  for (const [field, std, show] of [["threshold", thr, stdFig(thr)], ["target", req(sk, "target"), stdFig(req(sk, "target"))], ["stretch", req(sk, "stretch"), stdFig(req(sk, "stretch"))]] as [string, number | null, string][]) {
    const [v, txt] = fileFig(k, field);
    if (field === "stretch" && v === null && txt === "blank" && std === null) continue;
    if (v !== null && std !== null && close(v, std)) continue;
    if (v === null && std === null) continue;
    groupRow(rows, `${lab} ${field}`, txt, show, ({ threshold: "threshold = target", target: "Group standard", stretch: std !== null ? "Group standard" : "no stretch on this Group KPI" } as Record<string, string>)[field] as string);
  }
  const [wv, wtxt] = fileFig({ a: { wt: get(a, "wt") }, b: { wt: get(b, "wt") } }, "wt");
  if (!(wv !== null && close(wv, req(sk, "weight")))) {
    const two = (req(grp, "kpis") as Obj[]).slice(0, 2);
    if (two.length !== 2) throw new PyError("TypeError", "not enough arguments for format string");
    groupRow(rows, `${lab} weight`, wtxt, plain(sk.weight), `both Group KPIs are required, ${plain(two[0]?.weight)} / ${plain(two[1]?.weight)}`);
  }
  const fu = fileUnit(k);
  if (truthy(fu) && norm(fu).toLowerCase() !== norm(or(get(sk, "unit"), "")).toLowerCase()) groupRow(rows, `${lab} unit`, clip(fu, 60), or(get(sk, "unit"), "None"), "Group standard");
  const da = readDirection(get(a, "freqdir")) || readDirection(get(b, "direction_txt"), get(b, "scoring"));
  if (da && da !== req(sk, "direction")) {
    if (!Object.hasOwn(DIRECTION_WORD, da)) throw new PyError("KeyError", da);
    if (!Object.hasOwn(DIRECTION_WORD, sk.direction)) throw new PyError("KeyError", sk.direction);
    groupRow(rows, `${lab} direction`, DIRECTION_WORD[da] as string, DIRECTION_WORD[sk.direction] as string, "Group standard");
  }
  if (get(b, "gate") === false && truthy(req(sk, "is_gate"))) groupRow(rows, `${lab} gate`, "No", "Yes, a gate", "the Group standard makes this KPI a gate: 0 or 100 each month, up to 120 with a stretch");
  else if (get(b, "gate") === true && !truthy(sk.is_gate)) groupRow(rows, `${lab} gate`, "Yes, a gate", "No", "the Group standard scores this KPI against its target, not as a gate");
  let due: string | null = null;
  let dueTxt = "";
  for (const field of ["target", "threshold", "stretch"]) {
    for (const side of [a, b]) {
      const x = get(truthy(side) ? side : {}, field);
      if (truthy(x) && !due) {
        due = dueInWords(req(x, "raw"));
        dueTxt = clip(norm(req(x, "raw")), 60);
      }
    }
  }
  if (truthy(due) && truthy(get(sk, "due_on")) && due !== sk.due_on) groupRow(rows, `${lab} due`, dueTxt, csfDueText(sk.due_on), "Group standard");
  const holder = get(grp, "holder_eid");
  let names = splitNames(get(a, "owner"), people);
  if (!names.length) names = splitNames(get(b, "owner"), people);
  const found = names.map((nm) => [nm, matchPerson(people, nm)] as [string, ReturnType<typeof matchPerson>]);
  const ownersOk = found.filter(([, m]) => m[0] === "one").map(([nm, m]) => [nm, m[1] as Person] as [string, Person]);
  const contrib = ownersOk.filter(([, p]) => p.eid !== holder).map(([, p]) => p.eid as string);
  for (const nm of splitNames(get(b, "contrib"), people)) {
    const [st, p] = matchPerson(people, nm);
    if (st === "one" && (p as Person).eid !== holder && !contrib.includes((p as Person).eid as string)) contrib.push((p as Person).eid as string);
  }
  out.contrib = contrib.slice(0, 10);
  if (!(ownersOk.length && (ownersOk[0] as [string, Person])[1].eid === holder)) {
    let why: string;
    if (names.length) why = ownersOk.length ? `${clip((ownersOk[0] as [string, Person])[0], 40)} stays as a contributor` : `“${clip(names[0], 40)}” is not one person of this unit, so is not kept as a contributor`;
    else why = "the BU CEO owns both Group KPIs";
    if (!truthy(get(grp, "seat"))) why += " (the seat is empty now; the owner follows the seat when it is filled)";
    groupRow(rows, `${lab} owner`, names.length ? clip(names.join("; "), 60) : "no owner", "BU CEO seat", why);
  }
  const pm = out.pm as (number | null)[];
  if (pm.some((v) => v !== null)) {
    const line = groupLine(fy, sk.target, sk.due_on);
    if (!line || !truthy(line) || pm.some((v, i) => v !== null && Math.abs(v - (line[i] as number)) > 0.05 + 1e-9)) groupRow(rows, `${lab} phasing`, "the file's own monthly plan", "Group's straight line", "the monthly plan is Group's straight line to the due date");
  }
  out.pm = Array(12).fill(null);
  out._holder = holder;
  restoreOld(out, get(or(get(grp, "old"), {}), String(sk.ord)), rows, lab);
  putGroupValues(out, sk);
  return out;
}

const pyPlural = (n: number): string => (n === 1 ? "" : "s");

/** _group_csf: [the Group CSF's spec, the record] for a file: its KPIs in the standard's order, each the file's matched KPI with the Group's values, or blank; and the list of every difference. */
export function groupCsf(r: Rlike, people: Person[], grp: Obj, crow: Obj | undefined, gno: number | null, gmatch: Map<number, Obj>, gunmatched: Obj[], gplan: number, nFileCsfs: number, fy: unknown): [Obj, Obj] {
  const std = req(grp, "std") as Obj, skpis = req(grp, "kpis") as Obj[];
  const rows: Obj[] = [];
  if (gno !== null) {
    let v: number | null = null;
    let txt = "blank";
    const w = wfig(or(get(crow, "wt"), fig("") as Obj)) as Obj;
    if (req(w, "why") === "ok") { v = w.v; txt = plain(w.v); } else if (w.why === "text") txt = clip(req(w, "raw"), 60);
    if (!(v !== null && close(v, req(std, "weight")))) groupRow(rows, `CSF ${gno} weight`, txt, plain(std.weight), `Group CSF weight; your own CSFs now total ${plain(100 - std.weight)}`);
    if (gno !== nFileCsfs) groupRow(rows, `CSF ${gno} position`, `CSF ${gno} of ${nFileCsfs}`, `Last, CSF ${gplan}`, "the Group CSF is always last; the CSFs after it move up one");
  }
  const kpis: Obj[] = [];
  const added: [string, string][] = [];
  for (const sk of skpis) {
    const k = gmatch.get(req(sk, "ord"));
    if (k !== undefined) kpis.push(groupKpi(r, k, people, crow, grp, sk, rows, fy));
    else {
      const out = blankGroupKpi(sk, gplan);
      out._holder = get(grp, "holder_eid");
      restoreOld(out, get(or(get(grp, "old"), {}), String(sk.ord)), rows, `${gplan}.${sk.ord}`);
      putGroupValues(out, sk);
      kpis.push(out);
      if (gno !== null) added.push([out.number, sk.name]);
    }
  }
  for (const k of gunmatched) {
    const b = or(k.b, {});
    const aps = or(get(b, "aps"), []) as Obj[];
    const keptTo = skpis.slice(0, 2).map((x) => `${gplan}.${req(x, "ord")}`).join(" or ");
    groupRow(rows, `${k.no} ${clip(kpiFileName(k), 40)}`, `KPI, ${aps.length ? `${aps.length} action plan${pyPlural(aps.length)}` : "no action plans"}`, "Removed",
      `only the Group's KPIs stay in the Group CSF${aps.length ? "; its action plans are dropped, listed below" : ""}`);
    aps.forEach((ap, i) => groupRow(rows, `${k.no} action plan ${i + 1}`, clip(shortTitle(req(ap, "what")) || "(no words)", 60), "Dropped", `its KPI is removed; the BU may add it again under ${keptTo}`));
  }
  if (gno === null) groupRow(rows, "Group CSF", "none in the file", `Added, last (CSF ${gplan})`, "Added: the file had none");
  for (const [no, nm] of added) groupRow(rows, `${no} ${clip(nm, 40)}`, "no matching KPI in the file", "Added", "the Group's KPI is always in the Group CSF");
  const spec = { number: gplan, file_no: gno ?? 0, name: req(std, "name"), weight: std.weight, kpis, aps: [], group: true };
  const cr = crow ?? {};
  return [spec, { found_no: gno, found_name: gno !== null ? clip(norm(or(get(cr, "name"), or(get(cr, "card_name"), ""))), 80) : "", rows, gplan }];
}

/** group_note: the list as plain lines for the plan's import note (the CSF admin reads it later). Capped; the cap says so. */
export function groupNote(group: Obj | null | undefined): string {
  if (!truthy(group)) return "";
  const g = group as Obj;
  const fn = req(g, "found_no");
  const head = fn !== null ? `Group CSF: found in the file as CSF ${fn}${truthy(req(g, "found_name")) ? `, “${g.found_name}”` : ""}; the Group standard replaced what it said (${(req(g, "rows") as Obj[]).length}).`
    : `Group CSF: the file had none; it was added last (${(req(g, "rows") as Obj[]).length}).`;
  const lines = [head, ...(g.rows as Obj[]).map((x) => `- ${x.where}: file ${x.file}; kept ${x.keep} (${x.why})`)];
  const text = lines.join("\n");
  if (pyLen(text) <= GROUP_NOTE_MAX) return text;
  const cut = [...text].slice(0, GROUP_NOTE_MAX - 40).join("");
  const i = cut.lastIndexOf("\n");
  return (i < 0 ? cut : cut.slice(0, i)) + "\n... (the list is cut at this length)";
}
