/**
 * AN APPROVAL WORKFLOW'S OWN FIELDS: what a stored one reads as, and what a saved one must be (its name, its approval levels and its CC
 * people). Shared by its two writers: the templates of an account that is not converted yet (core/leave-approval-template.ts) and the
 * ordered list of 86f2a191 (core/leave-workflow-list.ts). A leaf: it writes nothing.
 */
import { eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { employment, leaveApprovalTemplate } from '../db/schema';
import {
  MAX_APPROVAL_STEPS,
  approvalLevelProblem,
  expandApprovalChain,
  olderSourcesAdded,
  sanitizeApprovalLevels,
  serializeApprovalLevels,
  type ApprovalLevel,
  type ApprovalLevelProblem,
  type OlderSource,
} from '../lib/leave-approval-kinds';
import { LeaveCcConfigError, parseLeaveCcSources, storedLeaveCcSources, type LeaveCcSource } from '../lib/leave-approval-cc';
import type { ChoosingLeaveType } from './leave-type-workflow';

export type ApprovalTemplate = {
  id: string;
  name: string;
  description: string | null;
  /** r293 phase 3 — levels carry their named approver where they have one (`specific_employee`). Every
   *  other kind resolves a relationship and stores nothing but its name, exactly as before. */
  levels: ApprovalLevel[];
  isTenantDefault: boolean;
  active: boolean;
  /** How many active leave_approval_policy rows currently reference this template. */
  assignedCount: number;
  /** d2736b4c — the CC sources copied on each decision (Direct Superior and/or selected employees). */
  cc: LeaveCcSource[];
  /** d2736b4c — "Used by": the leave types the active rules naming this template cover, and whether any
   *  of them covers every leave type (a rule with no leave type). */
  leaveTypeIds: string[];
  allLeaveTypes: boolean;
  /** ba72bef2 — the leave types that chose this workflow themselves (leave_type.approval_template_id), active or not, by name.
   *  While there is one, the workflow can be neither made inactive nor deleted. */
  chosenBy: ChoosingLeaveType[];
};

export type ApprovalTemplateInput = {
  name: string;
  description?: string | null;
  /** Either the legacy CSV-of-kinds shape (a plain string per level) or the r293 object shape. Typed
   *  `unknown[]` because it arrives from a FORM: `sanitizeApprovalLevels` is the one place that decides
   *  what a posted level means, and a narrower type here would only move that decision to the caller. */
  levels: unknown[];
  /** d2736b4c — CC sources as posted; omitted keeps none. Validated by parseLeaveCcSources. */
  cc?: unknown[];
};

/**
 * r304 (board 85875e4b) — A REFUSAL THIS SERVICE RAISES ON PURPOSE, worded for the administrator.
 *
 * The template drawer (app/admin/leave-approval/template-manager.tsx, via saveApprovalTemplateAction) shows
 * the message of THIS class verbatim and nothing else's. Everything else a save can throw — a database
 * refusal (RLS, a constraint drizzle wraps as "Failed query: … params: <tenant id>,…"), a lost connection,
 * a missing session — is not a sentence for a screen; the action replaces it with one localized line and
 * logs it. A whitelist by class rather than a regex over the text, so a failure nobody anticipated cannot
 * walk through (the app/admin/attendance/schedule-assignment/actions.ts reasoning).
 *
 * Raised on the create / update path only, which is the only path whose caller reads it. The other writers
 * in this file still throw plain Errors to actions that redirect with them.
 */
export class ApprovalTemplateRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApprovalTemplateRefusedError';
  }
}

/** bf9cab9e, revision 3 — an approver source that is no longer offered, and that the stored workflow does not have. The actions name the
 *  sources and their levels in the reader's language (approval-chains/labels.ts). */
export class OlderApprovalSourceError extends ApprovalTemplateRefusedError {
  constructor(readonly sources: readonly OlderSource[]) {
    super(`No longer offered as an approver source: ${sources.map(({ kind, level }) => `${kind} (level ${level})`).join(', ')}`);
    this.name = 'OlderApprovalSourceError';
  }
}
/**
 * EVERY WRITER THAT TAKES LEVELS FROM A PERSON ASKS THIS, under its lock: `held` is what the same workflow has stored, or null for a new one
 * and for a copy. `cleanTemplate` cannot: it never sees the stored workflow. The conversions carry stored levels and do not ask.
 */
export function refuseAddedOlderSources(next: readonly ApprovalLevel[], held: unknown): void {
  const added = olderSourcesAdded(next, held === null ? null : sanitizeApprovalLevels(held));
  if (added.length) throw new OlderApprovalSourceError(added);
}

/** Postgres unique-violation (the partial unique index on active template names). Drizzle wraps the
 *  PostgresError, so walk the cause chain for code 23505. */
export function isUniqueViolation(e: unknown): boolean {
  let cur = e as { code?: string; cause?: unknown } | null | undefined;
  for (let i = 0; cur && i < 4; i++) {
    if (cur.code === '23505') return true;
    cur = cur.cause as { code?: string; cause?: unknown } | null | undefined;
  }
  return false;
}

const LEVEL_PROBLEM: Record<ApprovalLevelProblem, string> = {
  all_needs_sources: 'With Everyone Needs to Approve every approver needs a place of their own in the level',
  approver_dropped: 'Every approver source needs an approver, and an approver can be listed only once in a level',
  unknown_mode: 'Choose Any One Approver or Everyone Needs to Approve for every level',
  superior_repeated: 'The same Direct Superior level is chosen twice in one approval level. Choose a different superior level or remove one',
};

export function cleanTemplate(p: ApprovalTemplateInput) {
  const name = (p.name ?? '').replace(/\s+/g, ' ').trim();
  if (!name) throw new ApprovalTemplateRefusedError('Template name is required');
  const levels = sanitizeApprovalLevels(p.levels);
  if (levels.length === 0) throw new ApprovalTemplateRefusedError('A template needs at least one approval step');
  // A fixed level with nobody named is DROPPED by sanitize rather than saved half-built, so a save that
  // named no one would silently shorten the chain. Say so instead: the administrator chose that level.
  if (levels.length !== (Array.isArray(p.levels) ? p.levels.length : 0)) {
    throw new ApprovalTemplateRefusedError('Every approval level needs an approver — choose a person for any named-approver step');
  }
  // fda51b37 — a level asking for Everyone Needs to Approve or Sequential Approval is saved as it was chosen or not at all: the
  // sanitizer would otherwise drop what it cannot use, and the request would route differently from the screen.
  for (const posted of p.levels) {
    const problem = approvalLevelProblem(posted);
    if (problem) throw new ApprovalTemplateRefusedError(LEVEL_PROBLEM[problem]);
  }
  const steps = expandApprovalChain(levels).length;
  if (steps > MAX_APPROVAL_STEPS && levels.some((l) => l.sequentialSources)) {
    throw new ApprovalTemplateRefusedError(`These levels add ${steps} steps to a request — the most is ${MAX_APPROVAL_STEPS} when a level runs in order or everyone needs to approve`);
  }
  const description = p.description?.trim() ? p.description.trim() : null;
  let cc: LeaveCcSource[];
  try {
    cc = parseLeaveCcSources(p.cc ?? []);
  } catch (e) {
    if (e instanceof LeaveCcConfigError) throw new ApprovalTemplateRefusedError(e.message);
    throw e;
  }
  // Stored through `serializeApprovalLevels`: a dynamic level goes back as a bare string, so every row
  // written before r293 round-trips byte-identically and the template needed no migration.
  return { name, description, levels, stored: serializeApprovalLevels(levels), cc };
}

/** d2736b4c — every selected CC employee must be a record this administrator can read in the tenant. */
export async function assertCcEmployeesVisibleTx(tx: Tx, cc: readonly LeaveCcSource[]) {
  const ids = [...new Set(cc.flatMap((x) => (x.kind === 'specific_employee' ? [x.employmentId] : [])))];
  if (!ids.length) return;
  const rows = await tx.select({ id: employment.id }).from(employment).where(inArray(employment.id, ids));
  if (rows.length !== ids.length) throw new ApprovalTemplateRefusedError('A CC recipient is not an employee you can choose');
}

/** ba72bef2 — the leave types that chose a workflow themselves, inside a statement that reads leave_approval_template. The outer row
 *  is named in full: a one-table selection renders its columns unqualified, which would bind to the leave type. */
export const LEAVE_WORKFLOW_CHOSEN_BY = sql<ChoosingLeaveType[] | null>`(
    select jsonb_agg(jsonb_build_object('id', y.id, 'name', y.name, 'inactive', y.archived_at is not null) order by y.name, y.id)
    from public.leave_type y
    where y.tenant_id = leave_approval_template.tenant_id and y.approval_template_id = leave_approval_template.id
  )`;

/** d2736b4c — what the "Used by" column and the Make inactive / Delete refusals read: per template, the
 *  active rules naming it and the leave types they cover. One statement for the whole tenant. */
const usageColumns = {
  assignedCount: sql<number>`(
    select count(*)::int from leave_approval_policy p
    where p.template_id = ${leaveApprovalTemplate.id} and p.active = true
  )`,
  leaveTypeIds: sql<string[] | null>`(
    select array_agg(distinct p.leave_type_id::text order by p.leave_type_id::text) from leave_approval_policy p
    where p.template_id = ${leaveApprovalTemplate.id} and p.active = true and p.leave_type_id is not null
  )`,
  allLeaveTypes: sql<boolean>`exists (
    select 1 from leave_approval_policy p
    where p.template_id = ${leaveApprovalTemplate.id} and p.active = true and p.leave_type_id is null
  )`,
  chosenBy: LEAVE_WORKFLOW_CHOSEN_BY,
};

type TemplateRow = {
  id: string; name: string; description: string | null; levels: unknown; isTenantDefault: boolean; active: boolean;
  cc: unknown; assignedCount: number | null; leaveTypeIds: string[] | null; allLeaveTypes: boolean | null;
  chosenBy: ChoosingLeaveType[] | null;
};
export function templateFromRow(r: TemplateRow): ApprovalTemplate {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    levels: sanitizeApprovalLevels(r.levels),
    isTenantDefault: r.isTenantDefault,
    active: r.active,
    assignedCount: Number(r.assignedCount ?? 0),
    cc: storedLeaveCcSources(r.cc),
    leaveTypeIds: r.leaveTypeIds ?? [],
    allLeaveTypes: r.allLeaveTypes === true,
    chosenBy: r.chosenBy ?? [],
  };
}
export const templateSelection = {
  id: leaveApprovalTemplate.id,
  name: leaveApprovalTemplate.name,
  description: leaveApprovalTemplate.description,
  levels: leaveApprovalTemplate.levels,
  isTenantDefault: leaveApprovalTemplate.isTenantDefault,
  active: leaveApprovalTemplate.active,
  cc: leaveApprovalTemplate.cc,
  ...usageColumns,
};

/** One of the tenant's templates, or null. One statement. */
export async function readApprovalTemplateTx(tx: Tx, id: string): Promise<ApprovalTemplate | null> {
  const [row] = await tx.select(templateSelection).from(leaveApprovalTemplate).where(eq(leaveApprovalTemplate.id, id)).limit(1);
  return row ? templateFromRow(row) : null;
}

/** The tenant's templates, active first and then by name, each with its live assignment count. One statement. */
export async function listApprovalTemplatesTx(tx: Tx): Promise<ApprovalTemplate[]> {
  const rows = await tx
    .select(templateSelection)
    .from(leaveApprovalTemplate)
    .orderBy(sql`${leaveApprovalTemplate.active} desc`, sql`lower(${leaveApprovalTemplate.name})`);
  return rows.map(templateFromRow);
}
