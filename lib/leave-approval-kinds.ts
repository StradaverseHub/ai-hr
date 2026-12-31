/**
 * r293 — THE APPROVER VOCABULARY, in a CLIENT-SAFE leaf.
 *
 * These constants were born in `core/leave-approval-policy.ts` and still read as if they live there: that
 * module re-exports every symbol below, so no existing import changed and the kernel remains their public
 * server-side door. They moved because the Approval Workflow BUILDER is a 'use client' component and needs
 * the same vocabulary the engine routes on — and `core/leave-approval-policy.ts` imports `db/client`,
 * `db/events` and `db/schema`, so importing it from a client component would drag the database kernel into
 * the browser bundle. The alternative, a second hand-maintained list inside the editor, is what this file
 * exists to delete: `app/admin/leave-approval/step-list-editor.tsx` carried exactly such a copy, and
 * nothing failed when the two disagreed — a kind the engine accepts but the picker never offers is
 * invisible until somebody hand-writes a template row.
 *
 * Same pattern as `lib/completed-years.ts` and `lib/payroll-permissions.ts`: pure data and pure functions,
 * no I/O, no imports.
 */

// 6fadb036 (R17 gap-close) — the reporter's full approver-step vocabulary (list C). Ordered as the
// request lists them; `hr_admin` is the internal id for the "HR" label. Each kind has a concrete
// decision-time resolver in core/leave.ts (assertCanDecideLeaveStep) and a generation-time drop rule:
//   direct_manager      → the subject's active administrative manager         (dropped when none)
//   manager_manager     → a SECOND hop up the same administrative line: the direct manager's own
//                         manager. r293 phase 2. Dropped when either hop is missing, and also when the
//                         second hop resolves back to the subject (a two-person reporting cycle would
//                         otherwise route a request to the person who raised it)                   (dropped when none)
//   third_level_manager,
//   fourth_level_manager,
//   fifth_level_manager → bf9cab9e. The same line walked further: the third, fourth and fifth person above the
//                         subject. All five are ONE source on the screen, "Direct Superior" with a level; see
//                         SUPERIOR_LEVEL_KINDS below for the order                                 (dropped when none)
//   department_head     → department.head_employment_id of the subject's dept (dropped when unset)
//   business_unit_head  → business_unit.head_employment_id of the subject's BU (dropped when unset)
//   hr_admin ("HR")     → hr_admin / super_admin role                          (never dropped)
//   hr_manager          → HR-tier authority (hr_admin / super_admin) — a distinct gate; a ranked
//                         hr_manager sub-role is a documented follow-up (ADR-0071 §i)                (never dropped)
//   payroll             → payroll_partner (subject's company) / super_admin    (never dropped)
//   custom_role         → an admin gate (hr_admin / super_admin); binding a specific named role per
//                         step is a documented follow-up (ADR-0071 §i custom_position guard)         (never dropped)
//   specific_employee   → a NAMED PERSON, stored as an employment id ON THE LEVEL. r293 phase 3, and the
//                         only FIXED kind: it resolves nothing, follows nothing, and can never be
//                         dropped. See FIXED_LEVEL_KINDS for why that asymmetry is the whole item's risk.
//                                                                                                    (never dropped)
export const LEVEL_KINDS = [
  'direct_manager',
  'manager_manager',
  'third_level_manager',
  'fourth_level_manager',
  'fifth_level_manager',
  'department_head',
  'business_unit_head',
  'hr_admin',
  'hr_manager',
  'payroll',
  'custom_role',
  'specific_employee',
] as const;
export type LeaveLevelKind = (typeof LEVEL_KINDS)[number];

/**
 * bf9cab9e — THE SUPERIOR LEVELS, IN ORDER: the one place that says which kind is which level, and back.
 *
 * Levels 1 and 2 keep the names they have always been stored under, so no saved workflow and no submitted request
 * changes. app.leave_superior_kinds() (migration 10830) holds the same list in the same order for the database;
 * test/leave-approval-levels-bf9cab9e-db.test.ts compares the two.
 */
export const SUPERIOR_LEVEL_KINDS = ['direct_manager', 'manager_manager', 'third_level_manager', 'fourth_level_manager', 'fifth_level_manager'] as const;
export type SuperiorLevelKind = (typeof SUPERIOR_LEVEL_KINDS)[number];
/** How far up the reporting line a level can ask. */
export const MAX_SUPERIOR_DEPTH = SUPERIOR_LEVEL_KINDS.length;

/** 1 for the person the employee reports to, 2 for that person's superior, up to 5; null for every other kind. */
export function superiorDepthOf(kind: string): number | null {
  const at = (SUPERIOR_LEVEL_KINDS as readonly string[]).indexOf(kind);
  return at < 0 ? null : at + 1;
}

/** The kind stored for a superior level, or null when there is no such level. */
export function superiorKindAt(depth: number): SuperiorLevelKind | null {
  return SUPERIOR_LEVEL_KINDS[depth - 1] ?? null;
}

/** Kinds that route to an org-chart HEAD (department / business unit). A step of these kinds is generated
 *  only when the subject's dept/BU actually has a head set — otherwise dropped (no dead step). */
export const HEAD_LEVEL_KINDS: readonly LeaveLevelKind[] = ['department_head', 'business_unit_head'];

/**
 * r293 — DYNAMIC vs FIXED, the distinction the builder puts a badge on.
 *
 * A DYNAMIC kind names a RELATIONSHIP that core/leave.ts resolves at step-generation time against the org
 * chart as it stands that moment: change an employee's manager or department and the chain follows without
 * anyone editing the template. A FIXED kind names a PERSON (an employment id stored on the level itself)
 * and follows nothing.
 *
 * That asymmetry is not cosmetic, and it is the reason the badge exists: a dynamic level that resolves to
 * nobody is DROPPED (see DROPPABLE_LEVEL_KINDS) and the request carries on down the chain, whereas a fixed
 * level has nothing to resolve and so can never be dropped — if the named person leaves, every request at
 * that level stalls until a human edits the template.
 *
 * `specific_employee` (r293 phase 3) is the only member and every other kind is dynamic;
 * `test/r293-approval-builder.test.ts` pins BOTH arms of that, so a kind added without wiring the badge,
 * the drop rule and the departed-approver warning fails rather than passing silently.
 */
export const FIXED_LEVEL_KINDS: readonly LeaveLevelKind[] = ['specific_employee'];

/** True when the kind names a specific PERSON rather than a relationship. The single owner of the
 *  Dynamic/Fixed classification — the builder badge, the preview and the drop rule all read this. */
export function isFixedLevelKind(kind: string): boolean {
  return (FIXED_LEVEL_KINDS as readonly string[]).includes(kind);
}

/**
 * r293 — the kinds whose step is DROPPED when the subject has nobody in that relationship.
 *
 * This set was previously spelled out only inside `generateApprovalSteps`'s filter in core/leave.ts, so the
 * builder had no way to tell the administrator which levels can be skipped and which always run — and r285
 * is what that costs: `department_head` and `business_unit_head` silently skipped for every request on the
 * customer's tenant because no department or BU had a head set, and no screen said so. Naming the set here
 * gives the filter and the UI one owner; `test/r293-approval-builder.test.ts` pins that this set is exactly
 * the set `applyChainDropRules` can drop, across both files.
 *
 * Role-based kinds (hr_admin / hr_manager / payroll / custom_role) are NEVER dropped: they resolve to role
 * authority at decision time, and an HR admin can clear any step, so they always have a decider.
 */
export const DROPPABLE_LEVEL_KINDS: readonly LeaveLevelKind[] = [
  // r293 phase 2 — a superior who does not exist is dropped whatever the level: a step nobody can clear stalls the
  // request forever.
  ...SUPERIOR_LEVEL_KINDS,
  ...HEAD_LEVEL_KINDS,
];

/** True when a level of this kind is skipped (rather than stalling) when it resolves to nobody. */
export function isDroppableLevelKind(kind: string): boolean {
  return (DROPPABLE_LEVEL_KINDS as readonly string[]).includes(kind);
}


/**
 * r293 phase 3 — ONE LEVEL OF A CHAIN, and the shape the jsonb column has always been able to hold.
 *
 * Every kind before `specific_employee` resolves a RELATIONSHIP at step-generation time and needs nothing
 * stored beyond its name, which is why a level was a bare string for three years. A fixed approver has no
 * relationship to resolve, so the person has to be written down: `employmentId` is that, and it is
 * non-null for exactly the fixed kinds.
 *
 * ⚠️ THE STORED SHAPE OF AN EXISTING TEMPLATE IS UNCHANGED. `serializeApprovalLevels` writes a dynamic
 * level back as a plain string and only a fixed level as an object, so every row written before r293 round
 * -trips byte-identically, every reader that only wants kinds keeps working through `sanitizeLevels`, and
 * NO MIGRATION IS NEEDED FOR THE TEMPLATE. (A migration IS needed for the generated STEP, which had
 * nowhere to record which person a fixed step belongs to — see 0467.)
 */
export type ApprovalApprover = {
  kind: LeaveLevelKind;
  /** The named approver's employment id — non-null exactly when `kind` is a FIXED kind. */
  employmentId: string | null;
  /** fda51b37 — which approver SOURCE of a sequential level this approver belongs to (1, 2, 3…). Present on every
   *  approver of a level with `sequentialSources`, and absent (not undefined) everywhere else. */
  source?: number;
};

export type ApprovalLevel = ApprovalApprover & {
  /**
   * r293 phase 4 — the OTHER approvers of this level. Without the flags below any ONE of the approvers may clear it
   * (the reporter's "Sarah OR Ahmad at level 2"), and an empty list is a single approver who must approve. That is
   * every level stored before fda51b37, byte for byte.
   */
  alternates: ApprovalApprover[];
  /**
   * fda51b37 — "Sequential Approval": the level's sources are asked ONE AFTER ANOTHER, in the order listed.
   *
   * ⚠️ THE FLAGS EXIST ONLY WHERE THEY CHANGE SOMETHING. Until fda51b37 there was deliberately no stored mode: a flag
   * that can disagree with the list beside it was the r79 0322 defect. "One approval per source, in order" and "any
   * one of these" hold the same list of approvers, so the list alone can no longer answer, and a flag is needed. The
   * old rule survives in the sanitizer: a level with fewer than two sources never keeps either flag, and `mode` never
   * survives without `sequentialSources`. So a stored flag always means a different chain, never a decoration.
   */
  sequentialSources?: true;
  /** fda51b37 — "Everyone Needs to Approve" (called All Approvers until bf9cab9e): every approver approves, one after
   *  another in the listed order unless `askTogether` says otherwise. Absent = any one approver of each source. Only ever
   *  beside `sequentialSources`. */
  mode?: 'all_required';
  /**
   * bf9cab9e — "Everyone Needs to Approve" with "Sequential Approval" NOT ticked: every approver is asked at the same time
   * and they may answer in any order. Only ever beside `mode`.
   *
   * ⚠️ IT IS THE UNTICKED BOX THAT IS STORED, beside `sequentialSources`. Until this flag existed Leave always asked one
   * person after another, so a workflow saved before it has no flag, reads as ticked and stays as it was until somebody
   * unticks the box and saves (decision D4). And a release that does not know the flag reads the rest of the level, which
   * says one after another: it asks everybody too, only in turn. Without `sequentialSources` it would have let any one of
   * them approve alone.
   */
  askTogether?: true;
};

/** Every approver who may clear a level, primary first. One entry unless the level is any-one. */
export function approversOf(level: ApprovalLevel): ApprovalApprover[] {
  const primary: ApprovalApprover = { kind: level.kind, employmentId: level.employmentId };
  if (level.source !== undefined) primary.source = level.source;
  return [primary, ...level.alternates];
}

/** bf9cab9e — true when every approver of this level is asked at the same time. */
export function isAskedTogether(level: ApprovalLevel): boolean {
  return level.askTogether === true;
}

/** True when any ONE of several approvers is enough for this level. */
export function isAnyOneLevel(level: ApprovalLevel): boolean {
  return level.alternates.length > 0 && !level.sequentialSources;
}

/**
 * fda51b37 — a level's approver SOURCES in order, each with its approvers.
 *
 * On a sequential level the stored source numbers say it. On any other level nothing is stored, because the grouping
 * changes nothing there: each relationship or role is a source, and named employees listed next to each other are one
 * "Selected Employees" source.
 */
export function approvalSourcesOf(level: ApprovalLevel): ApprovalApprover[][] {
  const out: ApprovalApprover[][] = [];
  for (const approver of approversOf(level)) {
    const last = out.at(-1);
    const joins = last && (level.sequentialSources
      ? last[0].source === approver.source
      : isFixedLevelKind(approver.kind) && isFixedLevelKind(last[0].kind));
    if (joins) last.push(approver);
    else out.push([approver]);
  }
  return out;
}

/**
 * bf9cab9e, revision 3 — THE SOURCES THAT ARE NO LONGER OFFERED. A new source is a Direct Superior or Selected Employees, as in
 * Attendance. A workflow saved with one of these keeps it and works as before; nobody can choose it again.
 *
 * Only the list of choices and the writers ask this. Every reader goes on understanding all of LEVEL_KINDS, because stored workflows and
 * submitted requests hold them.
 */
export const OLDER_SOURCE_KINDS = ['hr_admin', 'hr_manager', 'payroll', 'custom_role', 'department_head', 'business_unit_head'] as const;
export type OlderSourceKind = (typeof OLDER_SOURCE_KINDS)[number];
export function isOlderSourceKind(kind: string): kind is OlderSourceKind {
  return (OLDER_SOURCE_KINDS as readonly string[]).includes(kind);
}

/**
 * bf9cab9e, revision 3 — "HR can approve instead of this superior": one Direct Superior, then HR, either of them enough. Stored as such a
 * level always was, so one saved earlier shows the tick and nothing about it changes. HR first and the superior second is not this level:
 * there HR is a source of its own.
 */
export function hasHrAlternative(level: ApprovalLevel): boolean {
  return !level.sequentialSources && superiorDepthOf(level.kind) !== null && level.alternates.length === 1 && level.alternates[0].kind === 'hr_admin';
}

/** One older source, and the approval level it stands in, counted from 1. */
export type OlderSource = { level: number; kind: OlderSourceKind };
export function olderSourcesOf(levels: readonly ApprovalLevel[]): OlderSource[] {
  return levels.flatMap((level, i) => (hasHrAlternative(level) ? [] : approversOf(level).flatMap(({ kind }) => (isOlderSourceKind(kind) ? [{ level: i + 1, kind }] : []))));
}
/** The older sources of `next` that the stored workflow does not have (`held` null: a new workflow or a copy, which has none). To keep one,
 *  move it to another level, replace it or remove it adds none. */
export function olderSourcesAdded(next: readonly ApprovalLevel[], held: readonly ApprovalLevel[] | null): OlderSource[] {
  const stored = olderSourcesOf(held ?? []).map(({ kind }) => kind);
  return olderSourcesOf(next).filter(({ kind }) => {
    const at = stored.indexOf(kind);
    if (at < 0) return true;
    stored.splice(at, 1);
    return false;
  });
}

/** fda51b37 — the most steps a chain with a sequential level may compile to. The CC message carries the step's number
 *  and refuses one above 20 (lib/leave-approval-cc.ts `leaveCcMessage`). */
export const MAX_APPROVAL_STEPS = 20;

/**
 * fda51b37 — THE CONSECUTIVE STEPS ONE LEVEL COMPILES TO. The single owner of what the mode and the tick box mean.
 *
 *   Any One Approver, Sequential off  → the level itself: one step any one of its approvers clears (unchanged)
 *   Any One Approver, Sequential on   → one step per source, in order; any one person of that source clears it
 *   Everyone Needs to Approve         → one step per approver, in the listed order. With Sequential on they are asked one
 *                                       after another; off, all at once (bf9cab9e): `placeApprovalSteps` says which
 *
 * Each result is a plain level (no flags, no source numbers), so the drop rules, the step rows, escalation, the
 * decision gate and per-date approval all work on it exactly as they do on a level an administrator wrote by hand.
 */
export function expandLevelToSteps(level: ApprovalLevel): ApprovalLevel[] {
  if (!level.sequentialSources) return [level];
  const sources = approvalSourcesOf(level);
  const steps = level.mode === 'all_required' ? sources.flat().map((approver) => [approver]) : sources;
  const plain = (a: ApprovalApprover): ApprovalApprover => ({ kind: a.kind, employmentId: a.employmentId });
  return steps.map(([first, ...others]) => ({ ...plain(first), alternates: others.map(plain) }));
}

/** fda51b37 — the whole chain as the steps a request runs. Unchanged for a chain with no sequential level. */
export function expandApprovalChain(levels: readonly ApprovalLevel[]): ApprovalLevel[] {
  return levels.flatMap(expandLevelToSteps);
}

/** bf9cab9e — for each step of `expandApprovalChain`, in the same order: the level it belongs to, counted from 0, and
 *  whether that level asks everybody at once. What a submitted request stores beside each step. */
export type ApprovalStepPlace = { levelIndex: number; openTogether: boolean };
export function placeApprovalSteps(levels: readonly ApprovalLevel[]): ApprovalStepPlace[] {
  return levels.flatMap((level, levelIndex) => expandLevelToSteps(level).map(() => ({ levelIndex, openTogether: isAskedTogether(level) })));
}

/**
 * Read a stored `levels` jsonb (or a posted form value) into levels the engine can route on.
 *
 * Tolerant in one direction only. An unknown kind is dropped, as it always was. A FIXED level with no
 * employment id is ALSO dropped rather than kept as a half-level: a named-person step with nobody named
 * cannot be resolved, cannot be decided and cannot be dropped at generation time, so it would be a
 * permanent stall written by a save that looked like it worked. A dynamic level carrying a stray
 * employment id has it cleared — the id would be unreachable and a later reader might believe it.
 *
 * fda51b37 — `sequentialSources`, `mode` and the source numbers are read only from a level that has two or more sources
 * once cleaned; any other level comes back exactly as it did before they existed. bf9cab9e — `askTogether` only beside `mode`.
 */
export function sanitizeApprovalLevels(raw: unknown): ApprovalLevel[] {
  if (!Array.isArray(raw)) return [];
  const out: ApprovalLevel[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string') {
      const a = sanitizeApprover(entry);
      if (a) out.push({ ...a, alternates: [] });
      continue;
    }
    if (entry && typeof entry === 'object') {
      const primary = sanitizeApprover(entry);
      if (!primary) continue;
      const rawAlt = (entry as { alternates?: unknown }).alternates;
      // r293 phase 4 — an alternate is an approver by the SAME rules as the primary (unknown kinds and
      // named-nobody levels are dropped), and DE-DUPLICATED against the primary and each other: the same
      // person twice is not a choice, and "any one of [Sarah, Sarah]" would read as a two-approver level
      // on every screen that counts them.
      const alternates: ApprovalApprover[] = [];
      if (Array.isArray(rawAlt)) {
        const seen = new Set([approverKey(primary)]);
        for (const raw of rawAlt) {
          const a = sanitizeApprover(raw);
          if (!a) continue;
          const key = approverKey(a);
          if (seen.has(key)) continue;
          seen.add(key);
          alternates.push(a);
        }
      }
      out.push(withSequentialSources(entry, { ...primary, alternates }));
    }
  }
  return out;
}

/** fda51b37 — put the sequential flags on a cleaned level when the stored entry asks for them AND two or more sources
 *  remain. Sources are renumbered 1, 2, 3… in the order they are first listed, and each source's people are kept
 *  together. An approver stored without a usable source number is a source of its own. */
function withSequentialSources(entry: object, level: ApprovalLevel): ApprovalLevel {
  if ((entry as { sequentialSources?: unknown }).sequentialSources !== true) return level;
  const stored = new Map<string, unknown>();
  const note = (raw: unknown) => {
    const approver = sanitizeApprover(raw);
    if (approver && !stored.has(approverKey(approver))) stored.set(approverKey(approver), (raw as { source?: unknown }).source);
  };
  note(entry);
  const alternates = (entry as { alternates?: unknown }).alternates;
  if (Array.isArray(alternates)) alternates.forEach(note);
  const sources = new Map<string, ApprovalApprover[]>();
  approversOf(level).forEach((approver, i) => {
    const number = stored.get(approverKey(approver));
    const group = typeof number === 'number' && Number.isInteger(number) ? `source ${number}` : `alone ${i}`;
    sources.set(group, [...(sources.get(group) ?? []), approver]);
  });
  if (sources.size < 2) return level;
  const [first, ...others] = [...sources.values()].flatMap((group, i) => group.map((a) => ({ ...a, source: i + 1 })));
  const { mode, askTogether } = entry as { mode?: unknown; askTogether?: unknown };
  return {
    ...first,
    alternates: others,
    sequentialSources: true,
    ...(mode === 'all_required' ? { mode: 'all_required' as const, ...(askTogether === true ? { askTogether: true as const } : {}) } : {}),
  };
}

/**
 * fda51b37 — why a POSTED level cannot be saved as it was chosen, or null when it can.
 *
 * Only for a level that asks for one of the new flags: the sanitizer quietly cleans what it cannot use, and here that
 * would route a request differently from what the administrator chose. Levels without the flags keep the old handling.
 *   - `all_needs_sources`: Everyone Needs to Approve over several people without a source number each. The level has no
 *     order to run by, so the flag would be dropped and any one of those people could approve alone. The screen numbers
 *     every person of a single Selected Employees source (level-draft.ts), so it never posts this.
 *   - `approver_dropped`: an approver is repeated, unknown or names nobody.
 *   - `unknown_mode`: a mode this version does not know, or everybody asked at once where not everybody has to approve.
 * bf9cab9e — and for any level at all:
 *   - `superior_repeated`: the same superior level twice in one approval level. It is one person, so the second would be
 *     dropped without a word.
 */
export type ApprovalLevelProblem = 'all_needs_sources' | 'approver_dropped' | 'unknown_mode' | 'superior_repeated';
export function approvalLevelProblem(posted: unknown): ApprovalLevelProblem | null {
  if (!posted || typeof posted !== 'object') return null;
  const { mode, sequentialSources, askTogether, alternates } = posted as { mode?: unknown; sequentialSources?: unknown; askTogether?: unknown; alternates?: unknown };
  const superiors = [posted, ...(Array.isArray(alternates) ? alternates : [])]
    .map((entry) => (typeof entry === 'string' ? entry : (entry as { kind?: unknown } | null)?.kind))
    .filter((kind): kind is string => typeof kind === 'string' && superiorDepthOf(kind) !== null);
  if (new Set(superiors).size !== superiors.length) return 'superior_repeated';
  const together = askTogether != null && askTogether !== false;
  if (mode == null && sequentialSources !== true && !together) return null;
  if (mode != null && mode !== 'all_required') return 'unknown_mode';
  if (together && (askTogether !== true || mode !== 'all_required')) return 'unknown_mode';
  const [level] = sanitizeApprovalLevels([posted]);
  if (!level) return null;
  const kept = approversOf(level).length;
  if (kept !== 1 + (Array.isArray(alternates) ? alternates.length : 0)) return 'approver_dropped';
  return mode === 'all_required' && kept > 1 && level.mode !== 'all_required' ? 'all_needs_sources' : null;
}

/** One approver, from a bare kind string or a `{ kind, employmentId }` object. Null when unusable. */
function sanitizeApprover(entry: unknown): ApprovalApprover | null {
  if (typeof entry === 'string') {
    if (!(LEVEL_KINDS as readonly string[]).includes(entry) || isFixedLevelKind(entry)) return null;
    return { kind: entry as LeaveLevelKind, employmentId: null };
  }
  if (!entry || typeof entry !== 'object') return null;
  const kind = (entry as { kind?: unknown }).kind;
  const employmentId = (entry as { employmentId?: unknown }).employmentId;
  if (typeof kind !== 'string' || !(LEVEL_KINDS as readonly string[]).includes(kind)) return null;
  if (isFixedLevelKind(kind)) {
    if (typeof employmentId !== 'string' || employmentId.trim() === '') return null;
    return { kind: kind as LeaveLevelKind, employmentId: employmentId.trim() };
  }
  return { kind: kind as LeaveLevelKind, employmentId: null };
}

/** An approver's identity — the key both de-duplication and chain comparison are built on. */
export function approverKey(a: ApprovalApprover): string {
  return a.employmentId ? `${a.kind}:${a.employmentId}` : a.kind;
}

/** The value to store in the jsonb column. Dynamic levels stay bare strings so pre-r293 rows round-trip
 *  byte-identically and no migration is needed for the template itself. fda51b37: a sequential level is always an
 *  object, with a source number on every approver; every other level is stored exactly as before. */
export function serializeApprovalLevels(levels: readonly ApprovalLevel[]): unknown[] {
  return levels.map((l) => {
    if (l.sequentialSources) {
      return {
        kind: l.kind, employmentId: l.employmentId, source: l.source,
        alternates: l.alternates.map((a) => (a.employmentId ? { kind: a.kind, employmentId: a.employmentId, source: a.source } : { kind: a.kind, source: a.source })),
        sequentialSources: true,
        ...(l.mode ? { mode: l.mode } : {}),
        ...(l.askTogether ? { askTogether: true } : {}),
      };
    }
    // Still a bare STRING for the plain, single, relationship-resolved level — which is every level in
    // every template written before r293 — so those rows round-trip byte-identically and neither phase
    // needed a migration on the template.
    if (!l.employmentId && l.alternates.length === 0) return l.kind;
    const base: Record<string, unknown> = { kind: l.kind, employmentId: l.employmentId };
    if (l.alternates.length) {
      base.alternates = l.alternates.map((a) => (a.employmentId ? { kind: a.kind, employmentId: a.employmentId } : a.kind));
    }
    return base;
  });
}

/** A level's full IDENTITY, for comparing two chains. Two `specific_employee` levels naming different
 *  people are DIFFERENT chains, which `sanitizeLevels`'s kinds-only view cannot see — and
 *  core/leave-approval-consolidation.ts reuses an existing template when two chains look equal. */
export function levelKey(level: ApprovalLevel): string {
  // r293 phase 4 — the alternates are part of the identity: "Direct manager" and "Direct manager OR
  // Sarah" are different levels, and a comparison that could not tell them apart would let
  // core/leave-approval-consolidation.ts reuse one template for the other.
  const approvers = approversOf(level);
  if (!level.sequentialSources) return approvers.map(approverKey).join('|');
  // fda51b37 — "any one of these", "one of each, in order", "every one, in order" and (bf9cab9e) "every one, at once" can
  // list the same approvers, so the flags and the source numbers are part of the identity too.
  return `${isAskedTogether(level) ? 'all-at-once' : level.mode === 'all_required' ? 'all-in-order' : 'each-in-order'}[${approvers.map((a) => `${a.source}:${approverKey(a)}`).join('|')}]`;
}

/** fda51b37 — a whole chain's identity. The separator between LEVELS must differ from the one between a level's
 *  approvers: joined with `|`, a one-level "Direct Superior or HR" read the same as Direct Superior THEN HR. */
export function approvalChainKey(levels: readonly ApprovalLevel[]): string {
  return levels.map(levelKey).join(' → ');
}

/** The kind sequence alone — every reader that routes on WHO APPROVES rather than on WHICH PERSON.
 *  Deliberately a projection of `sanitizeApprovalLevels` and not a second parse of the same jsonb. */
export function sanitizeLevels(raw: unknown): LeaveLevelKind[] {
  return sanitizeApprovalLevels(raw).map((l) => l.kind);
}
