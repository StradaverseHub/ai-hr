// OneHR CSF port: uploading Finance's Budget PDF of a unit or a group, and opening it.
// Source: OneHR, source_module_admin (read_budget_pdf_bytes, admin_csf_commit_budget), source_module_commit (budget_figures_read). Migration 19826 checks who,
// which place, the size and the agreed Budget again and writes; 19827 says who opens one.
import { sql } from "drizzle-orm";
import { withTenant, type SessionContext } from "../../../db/client";
import { extractPdfPages, type PdfPages } from "../../performance/onehr/evidence-extraction";
import { uploadContentRefusal } from "../../performance/onehr/evidence-file-content";
import type { RoleResult } from "../../performance/onehr/role-admin-service";
import { screenFileText, storedTextRefusal } from "../../performance/onehr/source-screen";
import { BUDGET_MAX_BYTES } from "./csf-budget-limits";
import { FIG_WHY, budgetFiguresParse, type FigResult } from "./csf-budget-bridge";
import { Refuse } from "./csf-signing";
import { write, type SignScope } from "./csf-signing-store";

const AGREED = "This Budget has already been agreed";
const AGREED_MEANWHILE = "This Budget was agreed while the file was being read, so it can't be uploaded or replaced now. The super admin's Reopen clears it.";

/** One Budget this person may upload. `companyId` null = the group's own; `member` = a co-signing company's own page. `why` = why the file gave no figures. */
export interface BudgetSlot {
  groupId: string; companyId: string | null; member: boolean; group: string; unit: string | null; agreed: boolean; opens: boolean;
  file: { seen: string; name: string; size: number; pages: number; on: string; by: string | null; why: string | null } | null;
}
export interface BudgetPage { fy: number; years: number[]; slots: BudgetSlot[] }

/** The Budgets this person may upload for a year, the latest with a plan when none is asked for. Null when there are none: no page. */
export const loadBudgetPage = (session: SessionContext, asked?: number): Promise<BudgetPage | null> => withTenant(session, async (tx) => {
  const years = [...await tx.execute<{ fy: number }>(sql`SELECT DISTINCT fy FROM onehr_csf_plan ORDER BY fy DESC`)].map((r) => r.fy);
  const fy = asked !== undefined && years.includes(asked) ? asked : years[0];
  if (fy === undefined) return null;
  type Row = Omit<BudgetSlot, "file"> & { file: (Omit<NonNullable<BudgetSlot["file"]>, "why"> & { note: string | null }) | null };
  const rows = [...await tx.execute<{ page: Row[] }>(sql`SELECT app.onehr_csf_budget_page(${fy}::integer) AS page`)][0]?.page ?? [];
  if (rows.length === 0) return null;
  return { fy, years, slots: rows.map(({ file, ...r }) => {
    if (!file) return { ...r, file: null };
    const { note, ...facts } = file;
    return { ...r, file: { ...facts, why: note === null ? null : FIG_WHY[note] ?? note } };
  }) };
});

/** Revenue and PAT of a Budget PDF, in RM million, or why they were not read. A layout nobody foresaw never fails the upload. */
export function budgetFiguresOf(read: PdfPages, group: boolean): FigResult {
  if (read.status !== "ok") return [null, null, read.status];
  try {
    return budgetFiguresParse(read.pages.map(([n, text]) => [n, text.replace(/[^\S\n]+/g, " ")] as const), group);
  } catch {
    return [null, null, "unreadable"];
  }
}

/** The checks of the file itself, in the source's order; what the PDF says page by page. */
async function readBudgetPdf(name: string, data: Uint8Array): Promise<PdfPages> {
  if (!name) throw new Refuse("Choose Finance's Budget PDF to upload.");
  if (!name.toLowerCase().endsWith(".pdf")) throw new Refuse("The Budget must be a PDF file.");
  if (data.length === 0) throw new Refuse("That file is empty.");
  if (data.length > BUDGET_MAX_BYTES) throw new Refuse("That file is too large: 5 MB is the limit.");
  const bytes = Buffer.from(data);
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Refuse("That is not a PDF file, whatever its name says.");
  const why = await uploadContentRefusal("pdf", bytes);
  if (why) throw new Refuse(why);
  const read = await extractPdfPages(data);
  if (read.open === "encrypted") throw new Refuse("That PDF is password protected. Upload one without a password.");
  if (read.open !== "ok") throw new Refuse("That PDF can't be read. Export it again and upload the new file.");
  if (read.total < 1) throw new Refuse("That PDF has no pages.");
  if (storedTextRefusal(name)) throw new Refuse("That file's name can't be saved as written. Rename the file.");
  if (screenFileText(name) || screenFileText(read.pages.map(([, text]) => text).join("\n"))) {
    throw new Refuse("That PDF has words in it aimed at an AI, so it can't be stored. Check the file with Finance.");
  }
  return read;
}

/** Uploads a Budget, or replaces the one the page showed (`seen`; null = none). The file is read before anything is written, and no transaction waits for it. */
export async function uploadBudget(session: SessionContext, at: SignScope, member: boolean, seen: string | null, sentName: string, data: Uint8Array): Promise<RoleResult> {
  const place = sql`${at.groupId}::uuid, ${at.companyId}::uuid, ${at.fy}::integer, ${member}::boolean`;
  const may = await write(session, async (tx) => {
    await tx.execute(sql`SELECT app.onehr_csf_budget_slot(${place})`);
    return "";
  });
  if (!may.ok) return may;
  const name = sentName.trim();
  let read: PdfPages;
  try {
    read = await readBudgetPdf(name, data);
  } catch (error) {
    if (error instanceof Refuse) return { ok: false, message: error.message };
    throw error;
  }
  const [rev, pat, note] = budgetFiguresOf(read, at.companyId === null);
  const done = await write(session, async (tx) => {
    await tx.execute(sql`SELECT app.onehr_csf_budget_put(${place}, ${seen}::text, ${Array.from(name).slice(0, 200).join("")}::text, ${read.total}::integer, ${Buffer.from(data)}::bytea,
      ${rev === null ? null : String(rev)}::numeric, ${pat === null ? null : String(pat)}::numeric, ${note}::text)`);
    const [n] = [...await tx.execute<{ name: string }>(sql`SELECT legal_name AS name FROM company WHERE id = ${at.companyId ?? at.groupId}::uuid`)];
    return `Done: the ${at.companyId === null ? "group book" : "Budget PDF"} (${read.total} page${read.total === 1 ? "" : "s"}) is on file${n ? ` for ${n.name}` : ""}. `
      + (note === null ? "Revenue and PAT were read from page 1 and tie to the Profit and loss page." : `Revenue and PAT were not read (${FIG_WHY[note]}), so the cover shows –.`);
  }, ["42501", "23505"]);
  if (!done.ok && done.message.startsWith(AGREED)) return { ok: false, message: AGREED_MEANWHILE };
  return done;
}

/** A Budget PDF for someone who reads that Budget, asked of the database each time; null for anyone else and for a file that is gone. */
export const openBudget = (session: SessionContext, file: string): Promise<{ name: string; content: Uint8Array } | null> => withTenant(session, async (tx) => {
  const [row] = [...await tx.execute<{ original_name: string | null; content: Uint8Array }>(sql`SELECT original_name, content FROM app.onehr_csf_budget_open(${file}::text)`)];
  return row ? { name: row.original_name ?? "Budget.pdf", content: new Uint8Array(row.content) } : null;
});
