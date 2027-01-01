/** "Who has submitted", shaped for the dashboard. Whose people are counted is the read's answer, never decided here. */
import { partTimes } from './cycle-window-model';
import type { Policy } from './model';

export const SUBMITTED_PARTS = ['pm_results', 'tc_self', 'idp_self', 'f360'] as const;
export type SubmittedPart = (typeof SUBMITTED_PARTS)[number];
export type SubmittedKind = 'hod' | 'bu' | 'cg' | 'bg' | 'gc';
export type SubmittedRow = { kind: SubmittedKind; scopeId: string | null; department: string | null; company: string | null; part: SubmittedPart; n: number; done: number };
export type SubmittedLine = { part: SubmittedPart; done: number; n: number };
/** An HOD's first department, as live names it; `company` is set only when two of their departments share a name. */
export type SubmittedHodLine = SubmittedLine & { department: string; company: string | null };

const PART_MODULE = { pm_results: 'pm', tc_self: 'tm', idp_self: 'idp', f360: 'tm' } as const;
/** The cycle's own parts that have opened, closed ones too. A part that opens later is not counted yet. */
export function submittedParts(policy: Pick<Policy, 'modules' | 'windows' | 'opensByDate'>, now: Date): SubmittedPart[] {
  return SUBMITTED_PARTS.filter((part) => policy.modules[PART_MODULE[part]] && partTimes(policy, part, now).state !== 'before');
}

const line = ({ part, done, n }: SubmittedRow): SubmittedLine => ({ part, done, n });

/** The HOD's row: the first department with anyone to count, and the cycle's first part. */
export function submittedHodLine(rows: readonly SubmittedRow[]): SubmittedHodLine | null {
  const hod = rows.filter((r) => r.kind === 'hod');
  const counted = hod.find((r) => r.n > 0);
  if (!counted) return null;
  const first = hod.find((r) => r.scopeId === counted.scopeId && r.department === counted.department)!;
  const twice = hod.some((r) => r.department === first.department && r.scopeId !== first.scopeId);
  return { ...line(first), department: first.department ?? '', company: twice ? first.company : null };
}

/** The card's strip, "Their own parts": the first two parts of the unit or group the card shows. */
export function submittedStrip(rows: readonly SubmittedRow[], kind: Exclude<SubmittedKind, 'hod'>, scopeId?: string): SubmittedLine[] {
  const own = rows.filter((r) => r.kind === kind);
  const scope = scopeId ?? own[0]?.scopeId;
  return own.filter((r) => r.scopeId === scope).slice(0, 2).map(line);
}
