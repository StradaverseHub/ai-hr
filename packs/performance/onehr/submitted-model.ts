/** "Who has submitted", shaped for the dashboard. Whose people are counted is the read's answer, never decided here. */
import { partTimes } from './cycle-window-model';
import type { Policy } from './model';

export const SUBMITTED_PARTS = ['pm_results', 'tc_self', 'idp_self', 'f360'] as const;
export type SubmittedPart = (typeof SUBMITTED_PARTS)[number];
export type SubmittedKind = 'hod' | 'bu' | 'cg' | 'bg' | 'gc';
export type SubmittedRow = { kind: SubmittedKind; scopeId: string | null; leadId: string | null; department: string | null; company: string | null; part: SubmittedPart; n: number; done: number };
export type SubmittedLine = { part: SubmittedPart; done: number; n: number };
/** An HOD's first department, as live names it; `company` is set only when two of their departments share a name. */
export type SubmittedHodLine = SubmittedLine & { department: string; company: string | null };

const PART_MODULE = { pm_results: 'pm', tc_self: 'tm', idp_self: 'idp', f360: 'tm' } as const;
/** The cycle's own parts that have opened, closed ones too. A part that opens later is not counted yet. */
export function submittedParts(policy: Pick<Policy, 'modules' | 'windows' | 'opensByDate'>, now: Date): SubmittedPart[] {
  return SUBMITTED_PARTS.filter((part) => policy.modules[PART_MODULE[part]] && partTimes(policy, part, now).state !== 'before');
}

const line = ({ part, done, n }: SubmittedRow): SubmittedLine => ({ part, done, n });

/** The HOD's row, as live: their first department by name and the cycle's first part, even when nobody there has it to send. */
export function submittedHodLine(rows: readonly SubmittedRow[]): SubmittedHodLine | null {
  const hod = rows.filter((r) => r.kind === 'hod');
  const first = hod[0];
  if (!first) return null;
  const twice = hod.some((r) => r.department === first.department && r.scopeId !== first.scopeId);
  return { ...line(first), department: first.department ?? '', company: twice ? first.company : null };
}

/** The card's strip, "Their own parts": the first two parts of the unit or group the card shows. A joined unit's card shows one
 * of its units, never their sum: the unit it goes by, else the first of them the viewer holds, else their first. */
export function submittedStrip(rows: readonly SubmittedRow[], kind: Exclude<SubmittedKind, 'hod'>, scopeId?: string): SubmittedLine[] {
  const own = rows.filter((r) => r.kind === kind);
  const shown = own.find((r) => r.scopeId === scopeId) ?? own.find((r) => r.leadId === scopeId) ?? own[0];
  return own.filter((r) => r.scopeId === shown?.scopeId).slice(0, 2).map(line);
}
