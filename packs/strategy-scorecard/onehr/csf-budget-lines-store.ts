// OneHR CSF port: the one-page figures of a Budget: reading them, filing a figures file, the super admin's edit in the signing and the history.
// Source: OneHR, source_module_admin (admin_csf_commit_budget_figures), source_module_docedit (budget_save, edit_view). Migration 19829 checks who, which
// place, the lock, the page's freshness and the shape again, and writes the figures, the history row and the audit row together.
import { sql } from "drizzle-orm";
import { withTenant, type SessionContext } from "../../../db/client";
import type { RoleResult } from "../../performance/onehr/role-admin-service";
import { properName } from "../../performance/onehr/source-guards";
import { storedTextRefusal } from "../../performance/onehr/source-screen";
import { LINES_FILE_MAX_BYTES, LINES_MAX_ROWS } from "./csf-budget-limits";
import { budgetLinesParse, isV3, v3ColumnViews, type AnyLines } from "./csf-budget-v3";
import {
  BUDGET_BY_COMPANY_NO_EDIT, budgetByCompanyNote, budgetDiff, budgetEditorRows, budgetRawFromForm, budgetVersionTexts, figText, kInput, thousandfoldSlip, type BudgetSnapV3,
} from "./csf-budget-v3-edit";
import { reasonOf } from "./csf-docedit";
import { Refuse } from "./csf-signing";
import { mytDay } from "./csf-signing-read";
import { write, type SignScope } from "./csf-signing-store";

const STALE = "This Budget changed since the page was opened. Reload it and try again.";

/** A row as shown and as typed: this year's Budget, then the earlier year. `key` is empty for a line of the unit's own. */
export interface BudgetLine { key: string; label: string; kind: string; block: string; shown: [string, string]; typed: [string, string] }
export interface BudgetLinesView {
  fy: number; group: string; unit: string | null; basis: string; notes: string[]; onFile: boolean; version: number;
  tables: Array<{ name: string; rows: BudgetLine[] }>;
  /** Why the figures can't be edited here; null = the super admin may. */
  locked: "reader" | "file_only" | "not_in_signing" | "by_company" | null;
}
type LinesRow = { group_name: string; unit_name: string | null; lines: AnyLines | null; version: number; locked: "reader" | "file_only" | "not_in_signing" | null };
type Run = Parameters<Parameters<typeof withTenant>[1]>[0];

const rowsOf = (lines: AnyLines | null): BudgetLine[] => budgetEditorRows(lines).map((r) => ({
  key: r.key, label: r.label, kind: r.kind, block: r.block,
  shown: [figText(r.values[0]), figText(r.values[1])], typed: [kInput(r.values[0]), kInput(r.values[1])],
}));
/** One Budget's figures as filed; undefined for whoever may not read them. */
export const readLines = async (tx: Run, at: SignScope): Promise<LinesRow | undefined> =>
  [...await tx.execute<LinesRow>(sql`SELECT * FROM app.onehr_csf_budget_lines(${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}::integer)`)][0];

/** One Budget's figures, for whoever reads that Budget; null for anyone else. */
export async function loadBudgetLines(session: SessionContext, at: SignScope): Promise<BudgetLinesView | null> {
  const row = await withTenant(session, (tx) => readLines(tx, at));
  if (!row) return null;
  const { lines } = row;
  const v3 = lines !== null && isV3(lines) ? lines : null;
  const byCompany = v3 !== null && budgetByCompanyNote(v3) !== "";
  return {
    fy: at.fy, group: row.group_name, unit: row.unit_name, basis: v3?.basis ?? "", notes: v3?.notes ?? [], onFile: lines !== null, version: row.version,
    tables: byCompany && v3 ? v3ColumnViews(v3).map(([name, view]) => ({ name, rows: rowsOf(view) })) : [{ name: "", rows: rowsOf(lines) }],
    locked: row.locked ?? (byCompany ? "by_company" : null),
  };
}

/** Files the one-page figures beside the PDF, or replaces them, until the Budget is agreed. */
export function uploadBudgetLines(session: SessionContext, at: SignScope, member: boolean, seen: number, data: Uint8Array): Promise<RoleResult> {
  const place = sql`${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}::integer, ${member}::boolean`;
  return refusing(() => write(session, async (tx) => {
    await tx.execute(sql`SELECT app.onehr_csf_budget_slot(${place})`);
    if (data.length === 0) throw new Refuse("Choose the figures file first.");
    if (data.length > LINES_FILE_MAX_BYTES) throw new Refuse("That file is too large for a figures file.");
    const [lines, why] = budgetLinesParse(data, true, storedTextRefusal);
    if (lines === null) throw new Refuse(why ?? "That is not a figures file.");
    await tx.execute(sql`SELECT app.onehr_csf_budget_lines_put(${place}, ${seen}::integer, ${JSON.stringify(lines)}::text::jsonb)`);
    const [n] = [...await tx.execute<{ name: string }>(sql`SELECT legal_name AS name FROM company WHERE id = ${at.companyId ?? at.groupId}::uuid`)];
    return `Done: the one-page budget figures are on file${n ? ` for ${n.name}` : ""}.`;
  }));
}

export interface BudgetEditRow { key: string; label: string; block: string; budget: string; prior: string }
export interface BudgetEdit { basis: string; rows: BudgetEditRow[] }
/** What a page sent, as an edit; null when it is not one. */
export function budgetEditOf(sent: unknown): BudgetEdit | null {
  if (typeof sent !== "object" || sent === null) return null;
  const { basis, rows } = sent as Record<string, unknown>;
  if (typeof basis !== "string" || !Array.isArray(rows) || rows.length < 1 || rows.length > LINES_MAX_ROWS) return null;
  const out: BudgetEditRow[] = [];
  for (const r of rows as unknown[]) {
    if (typeof r !== "object" || r === null) return null;
    const { key, label, block, budget, prior } = r as Record<string, unknown>;
    if (typeof key !== "string" || typeof label !== "string" || typeof block !== "string" || typeof budget !== "string" || typeof prior !== "string") return null;
    out.push({ key, label, block, budget, prior });
  }
  return { basis, rows: out };
}
const formOf = (edit: BudgetEdit) => {
  const fields = new Map<string, string>([["basis", edit.basis]]);
  edit.rows.forEach((r, i) => {
    for (const [k, v] of [["key", r.key], ["label", r.label], ["block", r.block], ["b", r.budget], ["p", r.prior]] as const) fields.set(`r_${k}_${i}`, v);
  });
  return { get: (k: string) => fields.get(k), getlist: (k: string) => (k === "r_idx" ? edit.rows.map((_r, i) => String(i)) : []) };
};
const snapOf = (figures: AnyLines | null): BudgetSnapV3 => ({ figures });

/** The super admin's edit of a unit's figures once its plan is in the signing. Signatures stay. */
export function editBudgetLines(session: SessionContext, at: SignScope, seen: number, edit: BudgetEdit, reason: string): Promise<RoleResult> {
  return refusing(() => write(session, async (tx) => {
    const row = await readLines(tx, at);
    if (!row || row.locked === "reader") throw new Refuse("Only the super admin edits the Budget in the signing.");
    if (row.locked === "file_only") throw new Refuse("Only a unit's own Budget is edited here. Upload a new figures file for this one.");
    if (row.locked === "not_in_signing") throw new Refuse("This plan is not in the signing: upload a new figures file instead.");
    const why = reasonOf(reason, storedTextRefusal);
    if (row.version !== seen) throw new Refuse(STALE);
    const old = row.lines;
    if (budgetByCompanyNote(old)) throw new Refuse(BUDGET_BY_COMPANY_NO_EDIT);
    const kept = old !== null && isV3(old) ? old : null;
    const [lines, whyNot] = budgetLinesParse(budgetRawFromForm(formOf(edit), kept?.notes ?? null, kept?.title ?? null, kept?.tile_labels ?? null), true, storedTextRefusal);
    if (lines === null) throw new Refuse(whyNot ?? "Those are not Budget figures. Nothing was changed.");
    const changed = budgetDiff(old, lines).length;
    if (changed === 0) throw new Refuse("Nothing changed: the figures are the same as on file.");
    const slip = thousandfoldSlip(old, lines);
    if (slip) throw new Refuse(`${slip[0]} reads ${slip[1]} thousand against ${slip[2]} on file, about 1,000 times smaller. The figures are in RM '000: type 1,000 for RM 1 million.`);
    const what = budgetVersionTexts(snapOf(old), snapOf(lines))?.label ?? "Budget figures edited";
    await tx.execute(sql`SELECT app.onehr_csf_budget_lines_edit(${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}::integer, ${seen}::integer, ${JSON.stringify(lines)}::text::jsonb,
      ${what}::text, ${changed}::integer, ${why}::text)`);
    return `Budget saved: ${changed} line${changed === 1 ? "" : "s"} changed.`;
  }));
}

/** A refusal of the parser or the row editor, in its own words; anything else goes on up. */
async function refusing(run: () => Promise<RoleResult>): Promise<RoleResult> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Refuse) return { ok: false, message: error.message };
    throw error;
  }
}

export interface BudgetChange { version: number; on: string; by: string | null; what: string; reason: string | null }
export interface BudgetHistory { fy: number; group: string; unit: string | null; rows: BudgetChange[] }
/** Every change of one Budget, newest first. The table shows its rows to the super admin alone; null when there is none to show. */
export const loadBudgetHistory = (session: SessionContext, at: SignScope): Promise<BudgetHistory | null> => withTenant(session, async (tx) => {
  type Row = { source: string; title: string; before: BudgetSnapV3 | null; after: BudgetSnapV3 | null; reason: string | null; made: string; who: string | null; group_name: string; unit_name: string | null };
  const rows = [...await tx.execute<Row>(sql`SELECT h.source, h.title, h.before, h.after, h.reason, (h.made_at AT TIME ZONE 'UTC')::text AS made, p.full_name AS who, g.legal_name AS group_name, u.legal_name AS unit_name
    FROM onehr_csf_budget_history h JOIN company g ON g.id = h.group_id LEFT JOIN company u ON u.id = h.company_id LEFT JOIN onehr_ye_person p ON p.id = h.by_person
    WHERE h.group_id = ${at.groupId}::uuid AND h.company_id IS NOT DISTINCT FROM ${at.companyId}::uuid AND h.fy = ${at.fy}::integer ORDER BY h.id DESC`)];
  const [first] = rows;
  if (!first) return null;
  return { fy: at.fy, group: first.group_name, unit: first.unit_name, rows: rows.map((r, i) => ({
    version: rows.length - i, on: mytDay(r.made), by: r.who === null ? null : String(properName(r.who)), reason: r.reason,
    what: r.source === "edit_page" ? r.title : budgetVersionTexts(r.before, r.after, r.title)?.label ?? r.title,
  })) };
});
