/**
 * Board fda51b37 — THE LEAVE APPROVAL LEVEL BEHAVIOUR AS IT WAS BEFORE PER-LEVEL MODES (main at 928d866aa8).
 *
 * A frozen copy of the parse, store, compare, drop and step rules of lib/leave-approval-kinds.ts and core/leave.ts as
 * they stood before that item. It imports nothing from either, on purpose: test/leave-approval-levels-baseline-*.test.ts
 * replays every template shape stored before the change through this copy AND through the live code, and the two must
 * answer the same. Do not "update" this file when the live rules change: it is the record of what stored templates did.
 */
const LEVEL_KINDS = ['direct_manager', 'manager_manager', 'department_head', 'business_unit_head', 'hr_admin', 'hr_manager', 'payroll', 'custom_role', 'specific_employee'];
const isFixed = (kind: string) => kind === 'specific_employee';

export type ReferenceApprover = { kind: string; employmentId: string | null };
export type ReferenceLevel = ReferenceApprover & { alternates: ReferenceApprover[] };
export type ReferenceFacts = { hasManager: boolean; managerManager: string | null; deptHead: string | null; buHead: string | null };
export type ReferenceStep = { stepIndex: number; approverKind: string; approverEmploymentId: string | null; approverAlternates: unknown[] | null };

const approversOf = (level: ReferenceLevel): ReferenceApprover[] => [{ kind: level.kind, employmentId: level.employmentId }, ...level.alternates];
const approverKey = (a: ReferenceApprover) => (a.employmentId ? `${a.kind}:${a.employmentId}` : a.kind);

function sanitizeApprover(entry: unknown): ReferenceApprover | null {
  if (typeof entry === 'string') {
    if (!LEVEL_KINDS.includes(entry) || isFixed(entry)) return null;
    return { kind: entry, employmentId: null };
  }
  if (!entry || typeof entry !== 'object') return null;
  const kind = (entry as { kind?: unknown }).kind;
  const employmentId = (entry as { employmentId?: unknown }).employmentId;
  if (typeof kind !== 'string' || !LEVEL_KINDS.includes(kind)) return null;
  if (isFixed(kind)) {
    if (typeof employmentId !== 'string' || employmentId.trim() === '') return null;
    return { kind, employmentId: employmentId.trim() };
  }
  return { kind, employmentId: null };
}

export function referenceSanitize(raw: unknown): ReferenceLevel[] {
  if (!Array.isArray(raw)) return [];
  const out: ReferenceLevel[] = [];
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
      const alternates: ReferenceApprover[] = [];
      if (Array.isArray(rawAlt)) {
        const seen = new Set([approverKey(primary)]);
        for (const alt of rawAlt) {
          const a = sanitizeApprover(alt);
          if (!a) continue;
          const key = approverKey(a);
          if (seen.has(key)) continue;
          seen.add(key);
          alternates.push(a);
        }
      }
      out.push({ ...primary, alternates });
    }
  }
  return out;
}

export function referenceSerialize(levels: readonly ReferenceLevel[]): unknown[] {
  return levels.map((l) => {
    if (!l.employmentId && l.alternates.length === 0) return l.kind;
    const base: Record<string, unknown> = { kind: l.kind, employmentId: l.employmentId };
    if (l.alternates.length) base.alternates = l.alternates.map((a) => (a.employmentId ? { kind: a.kind, employmentId: a.employmentId } : a.kind));
    return base;
  });
}

export const referenceLevelKey = (level: ReferenceLevel) => approversOf(level).map(approverKey).join('|');

export function referenceRequiresSteps(levels: readonly ReferenceLevel[]): boolean {
  if (levels.length !== 1) return levels.length > 1;
  return levels[0].kind !== 'direct_manager' || levels[0].alternates.length > 0;
}

const unresolved = (a: ReferenceApprover, facts: ReferenceFacts): boolean =>
  (a.kind === 'direct_manager' && !facts.hasManager)
  || (a.kind === 'manager_manager' && !facts.managerManager)
  || (a.kind === 'department_head' && !facts.deptHead)
  || (a.kind === 'business_unit_head' && !facts.buHead);

/** The leave_approval_step rows a stored template wrote for a request, before per-level modes. */
export function referenceSteps(stored: unknown, facts: ReferenceFacts): ReferenceStep[] {
  const levels = referenceSanitize(stored);
  if (!referenceRequiresSteps(levels)) return [];
  return levels
    .filter((level) => !approversOf(level).every((a) => unresolved(a, facts)))
    .map((level, stepIndex) => ({
      stepIndex,
      approverKind: level.kind,
      approverEmploymentId: level.employmentId,
      approverAlternates: level.alternates.length
        ? level.alternates.map((a) => (a.employmentId ? { kind: a.kind, employmentId: a.employmentId } : a.kind))
        : null,
    }));
}

/** Every shape a template could hold before per-level modes: bare strings, named people, alternates, and the leftovers a
 *  reader has always had to tolerate. `a` and `b` are two employment ids. `canonical` shapes are exactly what a save
 *  writes, so they must come back byte for byte; the others are cleaned the way they always were. */
export function storedLevelShapes(a: string, b: string): { name: string; stored: unknown; canonical: boolean }[] {
  const dynamic = LEVEL_KINDS.filter((k) => !isFixed(k));
  return [
    ...dynamic.map((kind) => ({ name: `one level: ${kind}`, stored: [kind], canonical: true })),
    { name: 'superior then HR', stored: ['direct_manager', 'hr_admin'], canonical: true },
    { name: 'every dynamic kind in order', stored: [...dynamic], canonical: true },
    { name: 'the same kind twice', stored: ['hr_admin', 'hr_admin'], canonical: true },
    { name: 'one named person', stored: [{ kind: 'specific_employee', employmentId: a }], canonical: true },
    { name: 'superior then a named person', stored: ['direct_manager', { kind: 'specific_employee', employmentId: a }], canonical: true },
    { name: 'superior or HR', stored: [{ kind: 'direct_manager', employmentId: null, alternates: ['hr_admin'] }], canonical: true },
    { name: 'superior or department head', stored: [{ kind: 'direct_manager', employmentId: null, alternates: ['department_head'] }], canonical: true },
    { name: 'superior or a named person', stored: [{ kind: 'direct_manager', employmentId: null, alternates: [{ kind: 'specific_employee', employmentId: a }] }], canonical: true },
    { name: 'two named people, either one', stored: [{ kind: 'specific_employee', employmentId: a, alternates: [{ kind: 'specific_employee', employmentId: b }] }], canonical: true },
    {
      name: 'mixed levels with alternates',
      stored: [
        { kind: 'department_head', employmentId: null, alternates: ['business_unit_head', { kind: 'specific_employee', employmentId: b }] },
        'manager_manager',
        { kind: 'specific_employee', employmentId: a, alternates: ['hr_manager', 'payroll'] },
        'hr_admin',
      ],
      canonical: true,
    },
    { name: 'no levels', stored: [], canonical: true },
    { name: 'not a list', stored: { kind: 'hr_admin' }, canonical: false },
    { name: 'an unknown kind beside a known one', stored: ['retired_kind', 'hr_admin'], canonical: false },
    { name: 'a named person with nobody named', stored: [{ kind: 'specific_employee', employmentId: null }, 'hr_admin'], canonical: false },
    { name: 'a bare named-person string', stored: ['specific_employee', 'hr_admin'], canonical: false },
    { name: 'a stray employee on a dynamic kind', stored: [{ kind: 'hr_admin', employmentId: a }], canonical: false },
    { name: 'a repeated alternate', stored: [{ kind: 'direct_manager', employmentId: null, alternates: ['direct_manager', 'hr_admin', 'hr_admin'] }], canonical: false },
    { name: 'an empty alternates list', stored: [{ kind: 'direct_manager', employmentId: null, alternates: [] }], canonical: false },
    { name: 'an unknown extra key', stored: [{ kind: 'direct_manager', employmentId: null, alternates: ['hr_admin'], note: 'x' }], canonical: false },
  ];
}
