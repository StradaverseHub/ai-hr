// OneHR CSF port, slice C1c-2: the Group-standard CSF (what the standard is, how it lands on a plan, Group's straight-line monthly plan) and the
// Group KPI baseline check. Source: OneHR @ rev-a.
//   source_module: GROUP_STD_SEED / GROUP_STD_SEED_KPIS (2840-2870), csf_due_text 2870, csf_group_eligible, _same, csf_group_apply 3179, csf_group_follow_in_place
//   3282, csf_group_due_month 3367, csf_group_line 3376, csf_group_line_sync 3395.
//   source_module_admin: do_baseline_check 2283, the route gate 2997-3015, refuse_if_signing_stage.
// Pure: every database read is a fact the caller passes in (one batched read per population); every write is an op the caller's store runs, in order, in
// ONE transaction. No SQL here. csf_renumber_plan, renumber_aps and refresh_kpis are store operations, run after the ops (see "not ported" in the port notes).
import { PyDate, PyError, num, pyFloat, pyG, pyStr } from "./csf-py";
import { MONTH_ABBR, CSF_FY_START_MONTH } from "./csf-periods";
import { csfPhasingYtds } from "./csf-score";
import { pyStrip } from "./csf-pytext";

// ---- the standard (config copied from the source) ----
export const GROUP_STD_SEED_FY = 2027;
export const GROUP_STD_SEED = { name: "Group-Standard Standard-Factor Programme", definition: null as string | null, weight: 30 } as const;
export interface StdKpi {
  ord: number; name: string; definition: string | null; unit: string | null; direction: string; isGate: boolean | number;
  target: number | null; stretch: number | null; weight: number | null; frequency: string | null; ytdBasis: string | null; dueOn: string | null;
}
export interface Std { fy: number; name: string | null; definition: string | null; weight: number | null }
export const GROUP_STD_SEED_KPIS: readonly StdKpi[] = [
  { ord: 1, name: "Group measure 1", definition: "Definition 1", unit: "% vs baseline", direction: "lower", isGate: 0, target: -80, stretch: -90, weight: 60, frequency: "monthly", ytdBasis: "latest", dueOn: "2027-09-30" },
  { ord: 2, name: "Group measure 2", definition: "Definition 2", unit: "% vs baseline", direction: "lower", isGate: 0, target: -25, stretch: -40, weight: 40, frequency: "monthly", ytdBasis: "latest", dueOn: "2027-10-31" },
];
export const GROUP_STD_NAME_MARK = "group-standard";
export const GROUP_LINE_DP = 1;
export const GROUP_LINE_FOOT = "Group KPIs: the monthly plan is Group's straight line to the due date.";
const QUARTER_ENDS: ReadonlyMap<string, number> = new Map([["3,31", 1], ["6,30", 2], ["9,30", 3], ["12,31", 4]]);

/** python's date.fromisoformat(str(x)[:10]), or null when it is not a date. */
function isoDate(x: unknown): PyDate | null {
  try {
    return PyDate.fromIso(pyStr(x).slice(0, 10));
  } catch (e) {
    if (e instanceof PyError) return null;
    throw e;
  }
}

/** csf_due_text (source_module:2870): "End 2027", "Q1 2027" or "By 9 Jun 2027"; "" when blank or not a date. */
export function csfDueText(dueOn: unknown): string {
  const d = isoDate(dueOn);
  if (!d) return "";
  if (d.m === 12 && d.d === 31) return `End ${d.y}`;
  const q = QUARTER_ENDS.get(`${d.m},${d.d}`);
  if (q) return `Q${q} ${d.y}`;
  return `By ${d.d} ${MONTH_ABBR[d.m - 1]} ${d.y}`;
}

/** csf_group_due_month (3367): the financial-year month holding the due date (below 1 before the year, above 12 after it); null when blank or not a date. */
export function csfGroupDueMonth(fy: number, dueOn: unknown): number | null {
  const d = isoDate(dueOn);
  if (!d) return null;
  return (d.y - fy) * 12 + (d.m - CSF_FY_START_MONTH) + 1;
}

/** Decimal(repr(x)).quantize(Decimal("0.1"), ROUND_HALF_UP) as a float: half away from zero on the shortest decimal digits. */
function halfUpTenth(x: number): number {
  const m = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(Math.abs(x)));
  if (!m) throw new PyError("ValueError", "bad number");
  const frac = m[2] ?? "";
  const digits = BigInt((m[1] as string) + frac);
  const scale = Number(m[3] ?? 0) - frac.length + GROUP_LINE_DP; // value * 10^dp = digits * 10^scale
  let q: bigint;
  if (scale >= 0) q = digits * BigInt(10) ** BigInt(scale);
  else {
    const div = BigInt(10) ** BigInt(-scale);
    q = digits / div;
    if ((digits % div) * BigInt(2) >= div) q += BigInt(1);
  }
  const v = Number(q) / 10 ** GROUP_LINE_DP;
  return x < 0 ? -v : v;
}

/** csf_group_line (3376): the 12 monthly plan figures, target * min(m, due) / due to one decimal (half away from zero), held from the due month on; null with no target or due date. */
export function csfGroupLine(fy: number, target: unknown, dueOn: unknown): number[] | null {
  const t = num(target);
  let due = csfGroupDueMonth(fy, dueOn);
  if (t === null || due === null) return null;
  due = Math.max(due, 1);
  const out: number[] = [];
  for (let m = 1; m <= 12; m++) out.push(m >= due ? t : halfUpTenth((t * m) / due));
  return out;
}

/** _same: None and "" alike; numbers within 1e-9; text that is not a number compares as is. */
export function same(a: unknown, b: unknown): boolean {
  const blank = (v: unknown) => v === null || v === undefined || v === "";
  if (blank(a) && blank(b)) return true;
  if (blank(a) || blank(b)) return false;
  try {
    return Math.abs(pyFloat(a) - pyFloat(b)) < 1e-9;
  } catch (e) {
    if (e instanceof PyError) return a === b;
    throw e;
  }
}

/** csf_group_eligible: the whole standard reaches only a draft nobody has signed. */
export function csfGroupEligible(status: unknown, signedBuAt: unknown, signedGceoAt: unknown, signedEcAt: unknown): boolean {
  const none = (v: unknown) => v === null || v === undefined || v === "";
  return status === "draft" && none(signedBuAt) && none(signedGceoAt) && none(signedEcAt);
}

/** csf_commit_agreed over facts: a commitment tick by the unit (or a member company), or the EC's active sign, makes the plan agreed. */
export function csfCommitAgreed(tickedCompanies: readonly string[], unitCompanies: readonly string[], ecSignActive: boolean): boolean {
  const want = new Set([...unitCompanies, ""]);
  return tickedCompanies.some((c) => want.has(c)) || ecSignActive;
}

// ---- csf_group_apply ----
export interface GFactor { id: number; number: number; name: string | null; definition: string | null; weight: number | null; isGroupCommon: number; ownerUserId: number | null; sort: number; groupStdFy: number | null }
export interface GKpi {
  id: number; number: string; name: string | null; definition: string | null; unit: string | null; direction: string | null; isGate: boolean | number;
  threshold: number | null; target: number | null; stretch: number | null; weight: number | null; frequency: string | null; ytdBasis: string | null;
  dueOn: string | null; ownerUserId: number | null; groupStdOrd: number | null; sort: number;
  /** csf_kpis.group_unit_own (u10): 1 = this plan's own threshold, target, stretch and owner stand; absent / null = the standard's. */
  groupUnitOwn: number | null;
  /** csf_kpis.owner_role_text (u15): the words shown while nobody is named. */
  ownerRoleText: string | null;
  /** csf_kpis.group_unit_added / group_unit_weight (rev-c): a unit's own KPI under the Group CSF / the plan's own Group KPI weight. NOT ported: decideGroupApply refuses to run over them. */
  groupUnitAdded: number | null;
  groupUnitWeight: number | null;
}
export interface GroupApplyFacts {
  fy: number; status: string; signedBuAt: unknown; signedGceoAt: unknown; signedEcAt: unknown;
  agreed: boolean; followAll: boolean; std: Std | null; stdKpis: readonly StdKpi[]; seatOwner: number | null;
  /** csf_factors_live of the plan ordered by sort, number, id. */
  factors: readonly GFactor[];
  /** Top-level KPIs per factor id, ordered by sort, number, id; and the largest sort among a factor's child KPIs (0 when none). */
  kpisByFactor: Readonly<Record<number, readonly GKpi[]>>;
  childSortMax: Readonly<Record<number, number>>;
  /** Archived top-level KPIs per factor id: csf_kpis.group_unit_off 1 marks a Group KPI the super admin took off this plan (csf_group_off_ords). */
  archivedByFactor: Readonly<Record<number, ReadonlyArray<{ groupStdOrd: number | null; groupUnitOff: number | null }>>>;
}
export type KpiFields = Omit<GKpi, "id" | "number" | "sort" | "groupStdOrd" | "groupUnitOwn" | "ownerRoleText" | "groupUnitAdded" | "groupUnitWeight">;
export type GroupOp =
  | { op: "factor_unflag"; id: number }
  | { op: "factor_insert"; number: number; sort: number; name: string | null; definition: string | null; weight: number | null; ownerUserId: number | null; groupStdFy: number }
  | { op: "factor_update"; id: number; name: string | null; definition: string | null; weight: number | null; ownerUserId: number | null; groupStdFy: number }
  | { op: "kpi_remove"; id: number } // actions and indicators lose the KPI, its co-owner rows go, the row goes, then the caller renumbers the plan and its action plans
  | { op: "kpi_insert"; factorId: number | "new"; number: string; sort: number; groupStdOrd: number; fields: KpiFields } // plus 12 empty phasing rows
  | { op: "kpi_update"; id: number; fields: KpiFields }
  | { op: "kpi_follow"; id: number; fields: Omit<KpiFields, "weight" | "ownerUserId"> }; // follow in place: no weight, no owner
export interface GroupApplyPlan { mode: "none" | "full" | "follow"; ops: GroupOp[]; changes: string[]; dropped: boolean; touched: number[] }
export const GROUP_SYNC_WORDS = "the Group KPIs' monthly plan is Group's straight line to the due date";

const gate = (v: unknown): number => (v ? 1 : 0);

/** The figures and owner a Group KPI row carries: the plan's own where group_unit_own = 1 (AD.group_unit_figures), else the standard's. */
function wantFigures(row: GKpi, sk: StdKpi, owner: number | null): { threshold: number | null; target: number | null; stretch: number | null; ownerUserId: number | null } {
  const roleOnly = row.ownerUserId === null && pyStrip(row.ownerRoleText ?? "") !== ""; // a role is shown (u15): the seat holder is not put back
  return row.groupUnitOwn === 1
    ? { threshold: row.threshold, target: row.target, stretch: row.stretch, ownerUserId: row.ownerUserId }
    : { threshold: sk.target, target: sk.target, stretch: sk.stretch, ownerUserId: roleOnly ? null : owner };
}

function kpiMatches(row: GKpi, sk: StdKpi, owner: number | null): boolean {
  const w = wantFigures(row, sk, owner);
  return (
    same(row.name, sk.name) && same(row.definition, sk.definition) && same(row.unit, sk.unit) && row.direction === sk.direction &&
    gate(row.isGate) === gate(sk.isGate) && same(row.threshold, w.threshold) && same(row.target, w.target) && same(row.stretch, w.stretch) &&
    same(row.weight, sk.weight) && same(row.frequency, sk.frequency) && same(row.ytdBasis, sk.ytdBasis) && same(row.dueOn, sk.dueOn) && row.ownerUserId === w.ownerUserId
  );
}

function stdFields(sk: StdKpi, owner: number | null): KpiFields {
  return {
    name: sk.name, definition: sk.definition, unit: sk.unit, direction: sk.direction, isGate: gate(sk.isGate), threshold: sk.target, target: sk.target,
    stretch: sk.stretch, weight: sk.weight, frequency: sk.frequency, ytdBasis: sk.ytdBasis, dueOn: sk.dueOn, ownerUserId: owner,
  };
}

/** csf_group_follow_in_place (3282): a signed, agreed or frozen plan keeps its weights and owners and follows the standard's words and figures. */
function followInPlace(f: GroupApplyFacts, std: Std): GroupApplyPlan {
  const out: GroupApplyPlan = { mode: "follow", ops: [], changes: [], dropped: false, touched: [] };
  const gf = f.factors.find((x) => x.groupStdFy === f.fy);
  if (!gf) return { ...out, changes: [] };
  if (!(same(gf.name, std.name) && same(gf.definition, std.definition))) {
    out.ops.push({ op: "factor_update", id: gf.id, name: std.name, definition: std.definition, weight: gf.weight, ownerUserId: gf.ownerUserId, groupStdFy: f.fy });
    out.changes.push("the Group CSF now carries the standard's name and definition");
  }
  const have = new Map<number, GKpi>();
  for (const k of f.kpisByFactor[gf.id] ?? []) if (k.groupStdOrd !== null && !have.has(k.groupStdOrd)) have.set(k.groupStdOrd, k);
  for (const sk of f.stdKpis) {
    const row = have.get(sk.ord);
    if (!row) continue;
    const w = wantFigures(row, sk, null);   // the owner is not followed in place
    const want = [sk.name, sk.definition, sk.unit, sk.direction, gate(sk.isGate), w.threshold, w.target, w.stretch, sk.frequency, sk.ytdBasis, sk.dueOn];
    const got = [row.name, row.definition, row.unit, row.direction, gate(row.isGate), row.threshold, row.target, row.stretch, row.frequency, row.ytdBasis, row.dueOn];
    if (!got.every((x, i) => same(x, want[i]))) {
      const fields: Omit<KpiFields, "weight" | "ownerUserId"> = {
        name: sk.name, definition: sk.definition, unit: sk.unit, direction: sk.direction, isGate: gate(sk.isGate), threshold: w.threshold, target: w.target,
        stretch: w.stretch, frequency: sk.frequency, ytdBasis: sk.ytdBasis, dueOn: sk.dueOn,
      };
      out.ops.push({ op: "kpi_follow", id: row.id, fields });
      out.changes.push(`KPI ${row.number} follows the standard again`);
      out.touched.push(row.id);
    }
  }
  return out;
}

/** csf_group_apply (3179-3278): what to write so the plan carries exactly one Group CSF with the standard's KPIs. Idempotent: a plan already right gets no ops. */
export function decideGroupApply(f: GroupApplyFacts): GroupApplyPlan {
  const none: GroupApplyPlan = { mode: "none", ops: [], changes: [], dropped: false, touched: [] };
  const full = csfGroupEligible(f.status, f.signedBuAt, f.signedGceoAt, f.signedEcAt) && !f.agreed;
  if (!full && !f.followAll) return none;
  const std = f.std;
  if (!std) return none;
  if (!full) return followInPlace(f, std);
  // rev-c keeps a unit's own KPIs (group_unit_added) and the plan's own Group KPI weights (group_unit_weight); this port has neither, so a full apply would
  // delete the first and write the standard's weight over the second. Leave such a plan alone until that part is ported (CSF-PORT.md "u10").
  for (const ks of Object.values(f.kpisByFactor)) if (ks.some((k) => k.groupUnitAdded === 1 || (k.groupUnitWeight ?? null) !== null)) return none;
  const owner = f.seatOwner;
  const ops: GroupOp[] = [];
  const changes: string[] = [];
  const flagged = f.factors.filter((x) => x.groupStdFy === f.fy);
  for (const extra of flagged.slice(1)) {
    ops.push({ op: "factor_unflag", id: extra.id });
    changes.push(`CSF ${extra.number} is no longer a second Group CSF`);
  }
  let gf: GFactor | null = flagged[0] ?? null;
  if (gf === null) {
    const want = (std.name ?? "").trim().toLowerCase();
    gf = f.factors.find((x) => x.groupStdFy === null && ((x.name ?? "").trim().toLowerCase() === want || (x.name ?? "").toLowerCase().includes(GROUP_STD_NAME_MARK))) ?? null;
    if (gf !== null) changes.push(`took CSF ${gf.number}, ${gf.name}, as the Group CSF`);
  }
  let gid: number | "new";
  if (gf === null) {
    const top = f.factors.reduce((m, x) => Math.max(m, x.number), 0);
    ops.push({ op: "factor_insert", number: top + 1, sort: top + 1, name: std.name, definition: std.definition, weight: std.weight, ownerUserId: owner, groupStdFy: f.fy });
    gid = "new";
    changes.push(`added the Group CSF as CSF ${top + 1}`);
  } else {
    gid = gf.id;
    const words = same(gf.name, std.name) && same(gf.definition, std.definition) && same(gf.weight, std.weight);
    if (!(words && gf.isGroupCommon === 1 && gf.groupStdFy === f.fy && gf.ownerUserId === owner)) {
      ops.push({ op: "factor_update", id: gf.id, name: std.name, definition: std.definition, weight: std.weight, ownerUserId: owner, groupStdFy: f.fy });
      if (!words) changes.push("the Group CSF now carries the standard's name, definition and weight");
    }
  }
  const have = gid === "new" ? [] : f.kpisByFactor[gid] ?? [];
  const wantOrds = new Set(f.stdKpis.map((k) => k.ord));
  const byOrd = new Map<number, GKpi>();
  const drop: GKpi[] = [];
  for (const k of have) {
    if (k.groupStdOrd !== null && wantOrds.has(k.groupStdOrd) && !byOrd.has(k.groupStdOrd)) byOrd.set(k.groupStdOrd, k);
    else drop.push(k);
  }
  for (const k of drop) {
    ops.push({ op: "kpi_remove", id: k.id });
    changes.push(`removed KPI ${k.number}, which is not a Group KPI`);
  }
  const kept = have.filter((k) => !drop.includes(k));
  let topSort = Math.max(0, gid === "new" ? 0 : f.childSortMax[gid] ?? 0, ...kept.map((k) => k.sort));
  // A Group KPI the super admin took off this plan is not put back (u11); a live row of the same ord is found in byOrd first, so it needs no check here.
  const off = new Set((gid === "new" ? [] : f.archivedByFactor[gid] ?? []).filter((k) => k.groupUnitOff === 1).map((k) => k.groupStdOrd));
  for (const sk of f.stdKpis) {
    const row = byOrd.get(sk.ord);
    if (!row && off.has(sk.ord)) continue;
    if (!row) {
      topSort += 1;
      ops.push({ op: "kpi_insert", factorId: gid, number: `T${topSort}`, sort: topSort, groupStdOrd: sk.ord, fields: stdFields(sk, owner) });
      changes.push(`added Group KPI ${sk.ord}, ${sk.name}`);
      continue;
    }
    if (!kpiMatches(row, sk, owner)) {
      ops.push({ op: "kpi_update", id: row.id, fields: { ...stdFields(sk, owner), ...wantFigures(row, sk, owner) } });
      changes.push(`KPI ${row.number} follows the standard again`);
    }
  }
  return { mode: "full", ops, changes, dropped: drop.length > 0, touched: [] };
}

// ---- Group's straight line, written into the monthly plan (csf_group_line_sync 3395) ----
export interface LineSyncKpi { id: number; target: unknown; dueOn: unknown; ytdBasis: unknown; fy: number; months: readonly { month: number; planMonth: unknown; planYtd: unknown }[] }
export interface LineUpsert { kpiId: number; month: number; planMonth: number; planYtd: number | null }

/** The month rows that differ from Group's line for every Group KPI of the plan(s) (one batched read); n counts rows written; moved lists the KPIs touched. */
export function groupLineSyncPlan(kpis: readonly LineSyncKpi[]): { upserts: LineUpsert[]; n: number; moved: number[] } {
  const upserts: LineUpsert[] = [];
  const moved: number[] = [];
  for (const k of kpis) {
    const line = csfGroupLine(k.fy, k.target, k.dueOn);
    if (line === null) continue;
    const basis = k.ytdBasis ? k.ytdBasis : "latest";
    const ytds = csfPhasingYtds(line, basis);
    const have = new Map(k.months.map((r) => [r.month, r]));
    let touched = false;
    for (let m = 1; m <= 12; m++) {
      const r = have.get(m);
      if (r && same(r.planMonth, line[m - 1]) && same(r.planYtd, ytds[m - 1])) continue;
      upserts.push({ kpiId: k.id, month: m, planMonth: line[m - 1] as number, planYtd: ytds[m - 1] ?? null });
      touched = true;
    }
    if (touched) moved.push(k.id);
  }
  return { upserts, n: upserts.length, moved };
}

/** The words for one apply, in the source's order: the ops' words, the line-sync words when it wrote anything, then what the renumber moved. */
export function groupApplyWords(plan: GroupApplyPlan, syncN: number, renumberWords: readonly string[]): string[] {
  const w = [...plan.changes];
  if (syncN) w.push(GROUP_SYNC_WORDS);
  return [...w, ...renumberWords];
}

// ---- the baseline check (source_module_admin do_baseline_check 2283) ----
export const SIGNING_STAGE_WORDS = "Only the super admin changes this plan until set-up opens.";
export const BASELINE_LATE_NOTE = " (plan already signed, frozen or agreed: only the check is recorded, the signed document, signatures and stored copies are unchanged)";
const STATUS_LABEL: Readonly<Record<string, string>> = { draft: "Draft", signed: "Signed", frozen: "Frozen" };
export interface BaselineFacts {
  status: string; signedBuAt: unknown; agreed: boolean; isSuper: boolean; stage: "signing" | "setup" | "checkin";
  kpi: { number: string; groupStdOrd: number | null; baseline: unknown } | null; checked: boolean; mark: "mark" | "clear";
}
export type BaselineDecision =
  | { ok: false; refusal: string }
  | { ok: true; write: "mark" | "clear"; versioned: boolean; late: boolean; words: string };

/** plan_editable: a draft nobody has signed or agreed. */
export function planEditable(status: string, signedBuAt: unknown, agreed: boolean): boolean {
  return status === "draft" && !signedBuAt && !agreed;
}

export function decideBaselineCheck(f: BaselineFacts): BaselineDecision {
  const late = !planEditable(f.status, f.signedBuAt, f.agreed);
  if (late && !f.isSuper) {
    const label = f.status === "draft" ? "in the commitment signing" : (STATUS_LABEL[f.status] ?? f.status).toLowerCase();
    return { ok: false, refusal: `This plan is ${label}, so its baseline can't be checked now: the check is made while it is a draft (only the super admin checks it after that).` };
  }
  if (!f.isSuper && f.stage === "signing") return { ok: false, refusal: SIGNING_STAGE_WORDS };
  const k = f.kpi;
  if (!k) return { ok: false, refusal: "That KPI is not in this plan." };
  if (k.groupStdOrd === null) return { ok: false, refusal: `KPI ${k.number} is not a Group KPI: only the Group KPIs' baselines are checked against the unit baselines.` };
  const b = num(k.baseline);
  if (b === null) return { ok: false, refusal: `KPI ${k.number} has no past baseline yet: the BU gives it first, then the Group team checks it.` };
  const note = late ? BASELINE_LATE_NOTE : "";
  if (f.mark === "clear") {
    if (!f.checked) return { ok: false, refusal: `KPI ${k.number}'s baseline is not marked as checked.` };
    return { ok: true, write: "clear", versioned: !late, late, words: `cleared the unit baseline check of KPI ${k.number}'s past baseline${note}` };
  }
  return { ok: true, write: "mark", versioned: !late, late, words: `marked KPI ${k.number}'s past baseline (${pyG(b)} units) as checked against the unit baselines${note}` };
}

