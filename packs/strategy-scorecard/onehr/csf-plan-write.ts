// OneHR CSF port: the one writer of a plan's lines (add, change, remove a CSF, KPI, action plan or leading indicator).
// Source: OneHR, source_module_admin (do_csf_*, do_kpi_*, do_ap_*, do_ind_*, remove_line) and source_module_plan_edit (_need).
// Who may do what is decided by the rule files (csf-plan-super, csf-owner-lock, csf-target-signed) on facts the database works out; migration 19801
// holds the same rules for a change made any other way, and writes the Changes row and the audit row. Change both together.
// Not here yet (refused): the Group CSF's lines, months, contributors, co-owners, "Set the weights", put back and reorder.
import { sql, type SQL } from "drizzle-orm";
import { withTenant, type SessionContext, type Tx } from "../../../db/client";
import { isSuperSession, type RoleResult } from "../../performance/onehr/role-admin-service";
import { storedTextRefusal } from "../../performance/onehr/source-screen";
import { kpiOwnerChangeGate, planEditCan, type PlanEditFacts, type PlanEditWhat, type SetupStage } from "./csf-owner-lock";
import { planEditRefusal, planStartGate, removalGate, SUPER_CSF, type PlanLineAction } from "./csf-plan-super";
import { frozenTargetGuard, TARGET_FIELDS, targetMayChange, type SignedStamp } from "./csf-target-signed";
import { kpiUnitNormalise } from "./csf-unit-tables";

export type PlanLineKind = "csf" | "kpi" | "ap" | "ind";
type Value = string | number | boolean | null;
type Row = Record<string, Value>;

interface DbFacts {
  status: string; inUse: boolean; super: boolean; coordinator: boolean; phase: SetupStage; me: number | null;
  ownerRole: boolean; pageOpen: boolean; pageAdmin: boolean; planKpiAdmin: boolean;
}

export const READ_ONLY = "This plan is read-only.";
export const NOTHING_CHANGED = "Nothing changed: those are the line's values already.";
export const STALE_LINE = "This line changed since the page was opened. Reload it and try again.";
export const GONE_LINE = "That line is no longer in this plan.";
export const GROUP_LINE = "The Group CSF is changed by Group CSF admin, not here.";
export const NO_SETUP = "Set-up has not opened yet, so only the super admin changes this plan.";
export const REASON_NEEDED = "The reason for the change is needed.";
export const CSF_WEIGHTS_TOGETHER = "On a frozen plan the weights change together, so they still add up to 100: use Set the weights.";
const REASON_MAX = 400;

class Refuse extends Error {}
const no = (message: string): never => { throw new Refuse(message); };

const TABLE: Record<PlanLineKind, SQL> = {
  csf: sql.raw("public.onehr_csf_factor"), kpi: sql.raw("public.onehr_csf_kpi"),
  ap: sql.raw("public.onehr_csf_action"), ind: sql.raw("public.onehr_csf_indicator"),
};
const WORD: Record<PlanLineKind, string> = { csf: "CSF", kpi: "KPI", ap: "action plan", ind: "leading indicator" };

type Field =
  | { t: "text"; label: string; max: number; required?: true }
  | { t: "num"; label: string; lo?: number; hi?: number; int?: true }
  | { t: "pick"; label: string; of: readonly string[] }
  | { t: "unit" | "date" | "flag" | "person" | "kpi"; label: string };
const DIRECTION: Field = { t: "pick", label: "the direction", of: ["higher", "lower"] };
const YTD: Field = { t: "pick", label: "how the year to date builds", of: ["sum", "average", "latest"] };
const WEIGHT: Field = { t: "num", label: "The weight", lo: 0, hi: 100 };

/** The columns a person fills, by line, with the live editor's caps. What isn't here isn't changed by this writer. */
const FIELDS: Record<PlanLineKind, Readonly<Record<string, Field>>> = {
  csf: {
    name: { t: "text", label: "The CSF name", max: 120, required: true },
    definition: { t: "text", label: "The CSF definition", max: 600 },
    weight: { t: "num", label: "The CSF weight", lo: 0, hi: 100 },
  },
  kpi: {
    name: { t: "text", label: "The KPI name", max: 120, required: true },
    definition: { t: "text", label: "The definition", max: 600 },
    formula: { t: "text", label: "The formula", max: 400 },
    unit: { t: "unit", label: "The unit" },
    direction: DIRECTION,
    ytd_basis: YTD,
    is_gate: { t: "flag", label: "The gate" },
    baseline: { t: "num", label: "The baseline" },
    threshold: { t: "num", label: "The threshold" },
    target: { t: "num", label: "The target" },
    stretch: { t: "num", label: "The stretch" },
    weight: WEIGHT,
    source_system: { t: "text", label: "The data source system", max: 80 },
    arrives: { t: "pick", label: "how the figure arrives", of: ["typed", "upload", "feed_planned", "feed_live"] },
    automatable: { t: "pick", label: "whether it can be automated", of: ["yes", "partly", "no"] },
    owner_role_text: { t: "text", label: "The role", max: 60 },
    owner_person_id: { t: "person", label: "The KPI owner" },
  },
  ap: {
    name: { t: "text", label: "The action plan name", max: 120, required: true },
    kpi_id: { t: "kpi", label: "the KPI it moves" },
    what_changes: { t: "text", label: "What changes", max: 600 },
    key_steps: { t: "text", label: "The key steps", max: 600 },
    evidence_of_done: { t: "text", label: "The evidence of done", max: 400 },
    start_on: { t: "date", label: "The start date" },
    end_on: { t: "date", label: "The end date" },
    weight: WEIGHT,
    kind: { t: "pick", label: "the kind", of: ["build", "working"] },
    target_text: { t: "text", label: "The action plan's target", max: 160 },
    target_value: { t: "num", label: "The target" },
    stretch_value: { t: "num", label: "The stretch" },
    target_unit: { t: "unit", label: "The unit" },
    direction: DIRECTION,
    ytd_basis: YTD,
    owner_person_id: { t: "person", label: "The action plan owner" },
  },
  ind: {
    name: { t: "text", label: "The indicator name", max: 120, required: true },
    kpi_id: { t: "kpi", label: "the KPI it watches" },
    unit: { t: "unit", label: "The unit" },
    direction: DIRECTION,
    watch_level: { t: "num", label: "The watch level" },
    trigger_level: { t: "num", label: "The trigger" },
    response: { t: "text", label: "The pre-agreed response", max: 400 },
    sla_days: { t: "num", label: "The SLA in days", lo: 1, hi: 90, int: true },
    owner_person_id: { t: "person", label: "The indicator owner" },
    escalate_person_id: { t: "person", label: "Who it escalates to" },
  },
};

const clean = (raw: string | null | undefined, label: string, max: number, required = false): string | null => {
  const v = (raw ?? "").trim();
  if (!v) return required ? no(`${label} is needed.`) : null;
  const n = [...v].length;
  if (n > max) no(`${label} can be at most ${max} characters; it is ${n}. Shorten it.`);
  if ([...v].some((c) => c.charCodeAt(0) < 32 && c !== "\n" && c !== "\t" && c !== "\r")) no(`${label} holds a character that cannot be stored.`);
  return v;
};

/** One posted box as its column's value. A text posted back as it is stored stays, over the cap or not. */
function valueOf(field: Field, raw: string | null, stored: Value): Value {
  const v = (raw ?? "").trim();
  switch (field.t) {
    case "text":
      return typeof stored === "string" && v && v.replaceAll("\r\n", "\n") === stored.trim().replaceAll("\r\n", "\n") ? stored : clean(raw, field.label, field.max, field.required);
    case "unit": {
      const unit = kpiUnitNormalise(clean(raw, field.label, 60));
      return unit === kpiUnitNormalise(stored) ? stored : unit;
    }
    case "num": {
      if (!v) return null;
      if (field.int ? !/^-?\d{1,9}$/.test(v) : !/^-?\d{1,15}(\.\d{1,6})?$/.test(v)) no(field.int ? `${field.label} must be a whole number.` : `${field.label} must be a plain number (no commas, units or spaces); "${v.slice(0, 30)}" is not.`);
      const x = Number(v);
      if (field.lo !== undefined && x < field.lo) no(`${field.label} can't be below ${field.lo}.`);
      if (field.hi !== undefined && x > field.hi) no(`${field.label} can't be above ${field.hi}.`);
      return x;
    }
    case "pick":
      return field.of.includes(v) ? v : no(`${field.label[0]!.toUpperCase()}${field.label.slice(1)}: "${v.slice(0, 30)}" is not on the list. Pick one from it.`);
    case "date": {
      if (!v) return null;
      const d = new Date(`${v}T00:00:00Z`);
      if (!/^\d{4}-\d\d-\d\d$/.test(v) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) no(`${field.label} must be a real date.`);
      return v < "2000-01-01" || v > "2100-12-31" ? no(`${field.label} is out of range.`) : v;
    }
    case "flag": return v === "1" || v === "true" || v === "on";
    case "person": case "kpi":
      if (!v) return null;
      return /^\d{1,9}$/.test(v) ? Number(v) : no(`Pick ${field.label[0]!.toLowerCase()}${field.label.slice(1)} from the list.`);
  }
}

const refusalOf = (error: unknown): string | null => {
  if (error instanceof Refuse) return error.message;
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    if ((e as { code?: unknown }).code === "42501" && !/permission denied|row-level security/.test(e.message)) return e.message; // the database's own words
  }
  return null;
};

async function write(session: SessionContext, fn: (tx: Tx) => Promise<string>): Promise<RoleResult> {
  try {
    return { ok: true, message: await withTenant(session, fn) };
  } catch (error) {
    const message = refusalOf(error);
    if (message === null) throw error;
    return { ok: false, message };
  }
}

async function factsOf(tx: Tx, planId: number): Promise<DbFacts> {
  const f = [...await tx.execute<{ f: DbFacts | null }>(sql`SELECT app.onehr_csf_facts(${planId}) AS f`)][0]?.f;
  if (!f || !f.inUse) return no(READ_ONLY);
  if (!f.super && f.phase === "signing") return no(NO_SETUP);
  return f;
}

/** A frozen plan's change says why; the reason travels to the database's Changes row. */
async function giveReason(tx: Tx, f: DbFacts, raw: string | undefined): Promise<string | null> {
  const reason = clean(raw, "The reason for the change", REASON_MAX);
  if (!reason && f.status === "frozen") return no(REASON_NEEDED);
  if (reason && storedTextRefusal(reason)) return no("The reason for the change can't be saved as written: say it plainly.");
  await tx.execute(sql`SELECT set_config('app.onehr_csf_reason', ${reason ?? ""}, true)`);
  return reason;
}

async function lineOf(tx: Tx, kind: PlanLineKind, planId: number, id: number): Promise<{ row: Row; stamp: string }> {
  const found = [...await tx.execute<{ row: Row; stamp: string }>(sql`
    SELECT to_jsonb(t) AS row, md5(to_jsonb(t)::text) AS stamp FROM ${TABLE[kind]} t WHERE t.id = ${id} AND t.plan_id = ${planId} AND t.archived_at IS NULL`)][0];
  if (!found) return no(GONE_LINE);
  return (kind === "csf" ? found.row.group_std_fy : kind === "kpi" ? found.row.group_std_ord : null) != null ? no(GROUP_LINE) : found;
}

/** One writer to a plan at a time, so the stamp and the sums read next are still true when the change is written. */
const holdPlan = (tx: Tx, planId: number): Promise<unknown> => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('onehr_csf_plan'), ${planId})`);

const editFacts = (f: DbFacts, kpi: Row | null): PlanEditFacts => ({
  signedIn: true, planInUse: f.inUse, adminActs: f.super || f.planKpiAdmin, isSuper: f.super, isAdminRole: f.super || f.planKpiAdmin, phase: f.phase,
  isCoordinator: f.coordinator, owns: f.ownerRole && f.me !== null && kpi !== null && kpi.owner_person_id === f.me,
  kpi: kpi ? { ownerUserId: kpi.owner_person_id as number | null } : null, planStatus: f.status, targetSigned: (kpi?.target_signed ?? null) as SignedStamp,
});

/** The plan page's own door: the super admin, or an admin with the plan's tick, while the page still writes. */
const onPage = (f: DbFacts): boolean => f.pageOpen && (f.super || f.pageAdmin);

const labelOf = (kind: PlanLineKind, row: Row): string =>
  kind === "csf" || kind === "kpi" ? `${WORD[kind]} ${row.number}` : `${WORD[kind]} "${row.name}"`;

/** The super admin starts a unit's plan for a year, empty. */
export async function startCsfPlan(session: SessionContext, input: { companyId: string; fy: number; title: string }): Promise<RoleResult> {
  const refused = planStartGate("new", isSuperSession(session));
  if (refused) return { ok: false, message: refused };
  return write(session, async (tx) => {
    if (!Number.isInteger(input.fy) || input.fy < 2000 || input.fy > 2100) no("Pick the year from the list.");
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.companyId)) no("Pick the unit from the list.");
    const title = clean(input.title, "The title", 120);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('onehr_csf_plan_start'), hashtext(${`${input.companyId}|${input.fy}`}))`);
    const [seen] = [...await tx.execute<{ unit: boolean; has: boolean }>(sql`
      SELECT ${input.companyId}::uuid = ANY (app.onehr_csf_units()) AS unit,
        EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.company_id = ${input.companyId}::uuid AND p.fy = ${input.fy}) AS has`)];
    if (!seen?.unit) no("Pick the unit from the list.");
    if (seen!.has) no(`This unit already has a plan for ${input.fy}.`);
    await tx.execute(sql`
      INSERT INTO public.onehr_csf_plan (tenant_id, company_id, fy, title, created_by)
      VALUES (app.current_tenant_id(), ${input.companyId}::uuid, ${input.fy}, ${title}, app.current_user_id())`);
    return "The plan is started.";
  });
}

export interface AddLine {
  planId: number; kind: PlanLineKind; name: string;
  /** csf and kpi: its number, "3" or "3.2". */
  number?: string;
  /** kpi, and an action plan or indicator with no KPI: the CSF it sits under. */
  factorId?: number;
  /** ap and ind: the KPI it is for. */
  kpiId?: number | null;
  reason?: string;
}

export async function addPlanLine(session: SessionContext, input: AddLine): Promise<RoleResult> {
  return write(session, async (tx) => {
    const { planId, kind } = input;
    await holdPlan(tx, planId);
    const f = await factsOf(tx, planId);
    const gate = removalGate(`${kind}_add` as PlanLineAction, { isSuper: f.super, removedKind: null, postedOwner: undefined, apHasOwner: false });
    if (gate) no(gate);
    const kpi = input.kpiId ? (await parentKpi(tx, planId, input.kpiId)) : null;
    const allowed = kind === "csf" || kind === "ind" ? onPage(f)
      : kind === "kpi" ? planEditCan("kpi_add", null, editFacts(f, null))
      : onPage(f) || planEditCan("ap_add", null, editFacts(f, kpi));
    if (!allowed) no(f.super ? READ_ONLY : planEditRefusal(`${kind}_add`, null, editFacts(f, kpi), null));
    await giveReason(tx, f, input.reason);
    const name = clean(input.name, (FIELDS[kind].name as { label: string }).label, 120, true)!;
    const factorId = kpi ? kpi.factor_id as number : input.factorId;
    const factor = kind === "csf" ? null : factorId ? (await lineOf(tx, "csf", planId, factorId)).row : no("Pick the CSF from the list.");
    let id: number;
    if (kind === "csf") {
      const number = /^\d{1,2}$/.test((input.number ?? "").trim()) ? Number(input.number) : no("The CSF number must be a whole number.");
      if (number < 1) no("The CSF number must be a whole number.");
      await numberFree(tx, "csf", planId, number);
      id = await insert(tx, sql`INSERT INTO public.onehr_csf_factor (tenant_id, plan_id, number, name, weight, sort)
        VALUES (app.current_tenant_id(), ${planId}, ${number}, ${name}, ${f.status === "frozen" ? 0 : null}, ${number}) RETURNING id`);
    } else if (kind === "kpi") {
      const number = (input.number ?? "").trim();
      const parts = /^(\d{1,2})\.(\d{1,2})$/.exec(number) ?? no("The KPI number looks like 3.2.");
      if (Number(parts[1]) !== factor!.number) no(`A KPI of CSF ${factor!.number} is numbered ${factor!.number}.1, ${factor!.number}.2 and so on.`);
      await numberFree(tx, "kpi", planId, number);
      id = await insert(tx, sql`INSERT INTO public.onehr_csf_kpi (tenant_id, plan_id, factor_id, number, name, sort)
        VALUES (app.current_tenant_id(), ${planId}, ${factorId}, ${number}, ${name},
          ${Number(parts[1]) * 100} + (SELECT count(*)::integer FROM public.onehr_csf_kpi k WHERE k.factor_id = ${factorId} AND k.archived_at IS NULL)) RETURNING id`);
      // a KPI added to a frozen plan was not signed: the database stamps it so (STAMP_ADDED_LATER), and it starts with no weight
      if (f.status === "frozen") await tx.execute(sql`UPDATE public.onehr_csf_kpi SET weight = 0 WHERE id = ${id} AND weight IS DISTINCT FROM 0`);
    } else {
      id = await insert(tx, sql`INSERT INTO ${TABLE[kind]} (tenant_id, plan_id, factor_id, kpi_id, name, sort)
        VALUES (app.current_tenant_id(), ${planId}, ${factorId}, ${input.kpiId ?? null}, ${name},
          (SELECT coalesce(max(t.sort), 0) + 1 FROM ${TABLE[kind]} t WHERE t.plan_id = ${planId})) RETURNING id`);
    }
    const what = `${WORD[kind]} ${input.number && (kind === "csf" || kind === "kpi") ? input.number.trim() : id}`;
    return `Added ${what}.`;
  });
}

const insert = async (tx: Tx, statement: SQL): Promise<number> => [...await tx.execute<{ id: number }>(statement)][0]!.id;

async function parentKpi(tx: Tx, planId: number, id: number): Promise<Row> {
  const row = [...await tx.execute<{ row: Row }>(sql`
    SELECT to_jsonb(k) AS row FROM public.onehr_csf_kpi k WHERE k.id = ${id} AND k.plan_id = ${planId} AND k.archived_at IS NULL AND k.parent_kpi_id IS NULL`)][0]?.row;
  return row ?? no("Pick the KPI from the list.");
}

async function numberFree(tx: Tx, kind: "csf" | "kpi", planId: number, number: string | number): Promise<void> {
  const taken = [...await tx.execute(sql`SELECT 1 FROM ${TABLE[kind]} t WHERE t.plan_id = ${planId} AND t.archived_at IS NULL AND t.number::text = ${String(number)}`)].length;
  if (taken) no(`${WORD[kind]} ${number} is already in this plan.`);
}

export interface SaveLine {
  planId: number; kind: PlanLineKind; id: number;
  /** The line's stamp as the page read it (`planLineStamp`). */
  stamp: string;
  /** Only the boxes the page showed: a field left out keeps its value. */
  fields: Readonly<Record<string, string | null>>;
  reason?: string;
  /** After set-up, why a held KPI owner changes: "left" or "other". `reason` is then its note. */
  ownerReason?: string;
}

export async function savePlanLine(session: SessionContext, input: SaveLine): Promise<RoleResult> {
  return write(session, async (tx) => {
    const { planId, kind, id } = input;
    await holdPlan(tx, planId);
    const f = await factsOf(tx, planId);
    const { row, stamp } = await lineOf(tx, kind, planId, id);
    if (stamp !== input.stamp) no(STALE_LINE);
    const gate = removalGate(`${kind}_save` as PlanLineAction, {
      isSuper: f.super, removedKind: null, apHasOwner: kind === "ap" && row.owner_person_id !== null,
      postedOwner: "owner_person_id" in input.fields ? input.fields.owner_person_id : String(row.owner_person_id ?? ""),
    });
    if (gate) no(gate);

    const next: Row = {};
    for (const [col, raw] of Object.entries(input.fields)) {
      const field = Object.hasOwn(FIELDS[kind], col) ? FIELDS[kind][col]! : no("That field isn't changed here.");
      const value = valueOf(field, raw, row[col] ?? null);
      if (value !== (row[col] ?? null)) next[col] = value;
    }
    if (kind === "ap" && "target_value" in next) {
      if (next.target_value === null) next.stretch_value = null;
      next.measure_kind = next.target_value === null ? "completion" : "measured";
    }
    if (!Object.keys(next).length) no(NOTHING_CHANGED);
    const start = (next.start_on ?? row.start_on) as string | null, end = (next.end_on ?? row.end_on) as string | null;
    if (kind === "ap" && start && end && start > end && !(next.start_on === null || next.end_on === null)) no("The start date can't be after the end date.");

    const kpi = kind === "kpi" ? row : kind === "ap" && row.kpi_id !== null
      ? [...await tx.execute<{ row: Row }>(sql`SELECT to_jsonb(k) AS row FROM public.onehr_csf_kpi k WHERE k.id = ${row.kpi_id} AND k.plan_id = ${planId}`)][0]?.row ?? null : null;
    const facts = editFacts(f, kpi);
    let ownerWhy: string | null = null;
    if (kind === "kpi" && "owner_person_id" in next) {
      const change = kpiOwnerChangeGate({
        kpi: facts.kpi, newOwnerId: next.owner_person_id as number | null, phase: f.phase, ownerAdmin: f.planKpiAdmin,
        form: { ...(input.ownerReason === undefined ? {} : { owner_reason: input.ownerReason }), reason: input.reason },
      }, storedTextRefusal);
      if (change && "refused" in change) no(change.refused);
      if (change && "reason" in change) ownerWhy = change.reason;
    }
    if (kind === "kpi" && f.status === "frozen") {
      const read = (from: Row): { target: unknown; unit: unknown; ytd_basis: unknown } => ({ target: from.target, unit: from.unit, ytd_basis: from.ytd_basis });
      const refused = frozenTargetGuard(
        { number: String(row.number), isGroupKpi: false, mayChange: targetMayChange(facts), stored: read(row), posted: read({ ...row, ...next }), stamp: facts },
        (a, b) => kpiUnitNormalise(a) === kpiUnitNormalise(b),
      );
      if (refused) no(refused);
    }
    if (kind === "csf" && f.status === "frozen" && "weight" in next) no(CSF_WEIGHTS_TOGETHER);
    for (const col of Object.keys(next)) if (!mayChange(kind, col, f, facts, ownerWhy !== null)) {
      no(kind === "csf" ? (f.super ? READ_ONLY : SUPER_CSF) : planEditRefusal(`${kind}_fields`, col.replace("_person_id", ""), facts, kind === "kpi" ? String(row.number) : null));
    }

    // a line put on another KPI follows it to that KPI's CSF, and needs the right to add one there
    if ("kpi_id" in next && next.kpi_id !== null) {
      const to = await parentKpi(tx, planId, next.kpi_id as number);
      if (kind === "ap" && !onPage(f) && !(planEditCan("ap_move", null, facts) && planEditCan("ap_add", null, editFacts(f, to)))) no("You can't move the action plan to that KPI.");
      if (to.factor_id !== row.factor_id) next.factor_id = to.factor_id!;
    }
    if (kind === "ap" && "kpi_id" in next && row.part_kpi_id !== null) next.part_kpi_id = null;

    await giveReason(tx, f, ownerWhy ?? input.reason);
    await tx.execute(sql`UPDATE ${TABLE[kind]} SET ${sql.join(Object.entries(next).map(([c, v]) => sql`${sql.identifier(c)} = ${v}`), sql`, `)} WHERE id = ${id} AND plan_id = ${planId}`);
    const label = labelOf(kind, row);
    return `Saved ${label}.`;
  });
}

function mayChange(kind: PlanLineKind, col: string, f: DbFacts, facts: PlanEditFacts, ownerCleared: boolean): boolean {
  const page = onPage(f);
  if (kind === "csf" || kind === "ind") return page;
  const what: PlanEditWhat = kind === "ap" ? "ap_fields" : col === "target" ? "kpi_target" : "kpi_fields";
  const field = col === "owner_person_id" ? "owner" : col;
  if (planEditCan(what, field, facts)) return true;
  if (kind === "kpi" && field === "owner" && facts.kpi?.ownerUserId != null && f.phase === "checkin") return ownerCleared;
  return page && !(kind === "kpi" && f.status === "frozen" && (field === "weight" || TARGET_FIELDS.has(field)));
}

export interface RemoveLine {
  planId: number; kind: PlanLineKind; id: number; stamp: string; reason?: string;
  /** A CSF or KPI that carries weight, on a frozen plan: the new weight of each line left beside it, by id. */
  weights?: Readonly<Record<string, string>>;
}

/** The super admin takes a line off. It is kept, marked removed; a CSF takes its KPIs and action plans with it, a KPI leaves its action plans unlinked. */
export async function removePlanLine(session: SessionContext, input: RemoveLine): Promise<RoleResult> {
  return write(session, async (tx) => {
    const { planId, kind, id } = input;
    await holdPlan(tx, planId);
    const f = await factsOf(tx, planId);
    const gate = removalGate(`${kind}_delete` as PlanLineAction, { isSuper: f.super, removedKind: null, postedOwner: undefined, apHasOwner: false });
    if (gate) no(gate);
    if ((kind === "csf" || kind === "ind") && !onPage(f)) no(READ_ONLY);
    const { row, stamp } = await lineOf(tx, kind, planId, id);
    if (stamp !== input.stamp) no(STALE_LINE);
    const reason = await giveReason(tx, f, input.reason);
    const off = (table: SQL, where: SQL): Promise<unknown> =>
      tx.execute(sql`UPDATE ${table} SET archived_at = now(), archive_reason = ${reason} WHERE plan_id = ${planId} AND archived_at IS NULL AND ${where}`);

    if (kind === "csf") {
      await off(TABLE.ind, sql`factor_id = ${id}`);
      await off(TABLE.ap, sql`factor_id = ${id}`);
      await off(TABLE.kpi, sql`factor_id = ${id} AND parent_kpi_id IS NOT NULL`);
      await off(TABLE.kpi, sql`factor_id = ${id}`);
    }
    if (kind === "kpi") {
      const own = sql`SELECT k.id FROM public.onehr_csf_kpi k WHERE k.plan_id = ${planId} AND (k.id = ${id} OR k.parent_kpi_id = ${id})`;
      await tx.execute(sql`UPDATE public.onehr_csf_action SET kpi_id = CASE WHEN kpi_id IN (${own}) THEN NULL ELSE kpi_id END, part_kpi_id = NULL
        WHERE plan_id = ${planId} AND archived_at IS NULL AND (kpi_id IN (${own}) OR part_kpi_id IN (${own}))`);
      await tx.execute(sql`UPDATE public.onehr_csf_indicator SET kpi_id = NULL WHERE plan_id = ${planId} AND archived_at IS NULL AND kpi_id IN (${own})`);
      await off(TABLE.kpi, sql`parent_kpi_id = ${id}`);
    }
    if ((kind === "csf" || kind === "kpi") && Number(row.weight ?? 0) > 0 && f.status === "frozen") await shareWeight(tx, kind, planId, row, input.weights ?? {});
    await off(TABLE[kind], sql`id = ${id}`);
    const label = labelOf(kind, row);
    return `Removed ${label}.`;
  });
}

async function shareWeight(tx: Tx, kind: "csf" | "kpi", planId: number, row: Row, weights: Readonly<Record<string, string>>): Promise<void> {
  const left = [...await tx.execute<{ id: number; number: string; weight: number | null; fixed: boolean }>(sql`
    SELECT t.id, t.number::text AS number, t.weight::float8 AS weight, to_jsonb(t) ->> ${kind === "csf" ? "group_std_fy" : "group_std_ord"} IS NOT NULL AS fixed
    FROM ${TABLE[kind]} t WHERE t.plan_id = ${planId} AND t.archived_at IS NULL AND t.id <> ${row.id}
      ${kind === "kpi" ? sql`AND t.factor_id = ${row.factor_id} AND t.parent_kpi_id IS NOT DISTINCT FROM ${row.parent_kpi_id}::integer` : sql``} ORDER BY t.id`)];
  if (!left.length) return;
  const words = `Give the weight it leaves to the others: the ${kind === "csf" ? "CSF" : "KPI"} weights must still add up to 100.`;
  let total = 0;
  const moved: [number, number][] = [];
  for (const line of left) {
    const posted = weights[String(line.id)];
    const weight = line.fixed || posted === undefined ? line.weight ?? 0 : valueOf({ ...WEIGHT, label: `The weight of ${WORD[kind]} ${line.number}` } as Field, posted, null) as number | null ?? no(words);
    total += weight;
    if (weight !== line.weight) moved.push([line.id, weight]);
  }
  if (Math.abs(total - 100) > 0.01) no(words);
  for (const [lineId, weight] of moved) await tx.execute(sql`UPDATE ${TABLE[kind]} SET weight = ${weight} WHERE id = ${lineId}`);
}

/** What a page keeps with a line it shows, to send back with the change. */
export async function planLineStamp(tx: Tx, kind: PlanLineKind, planId: number, id: number): Promise<string | null> {
  return [...await tx.execute<{ stamp: string }>(sql`
    SELECT md5(to_jsonb(t)::text) AS stamp FROM ${TABLE[kind]} t WHERE t.id = ${id} AND t.plan_id = ${planId} AND t.archived_at IS NULL`)][0]?.stamp ?? null;
}
