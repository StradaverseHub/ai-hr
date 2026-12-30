/**
 * The one answer to "does Round 2 allow this move or lock for this seat", in the oracle's words and order. Round 2 has no
 * close of its own: the unit's lock closes it. Pure: the caller reads, this decides, and what was not read is never open.
 */
import {
  bgceoLockRefusal, moveGate, wholeLockRefusal, type R2Ctx, type R2Ports, type R2User,
} from './yearend-tbox-round2-model';

/** One person the BU CEO's or calibrator's action reaches. */
export interface Round2Reach {
  id: number;
  /** business group and unit, the thing a BG CEO closes */
  unit: string;
  /** the unit's name as shown */
  label: string;
  /** why the database holds them closed to this tier ('bg' = locked by the BG CEO or in an open Round 2), null when open, undefined when not read */
  read: string | null | undefined;
}

export type Round2Ask =
  | { seat: 'bu' | 'cg'; reach: readonly Round2Reach[] }
  | { seat: 'bgceo'; action: 'move'; ports: R2Ports; user: R2User | null; ctx: R2Ctx; subjectId: number | string }
  | { seat: 'bgceo'; action: 'lock'; ports: R2Ports; user: R2User | null; ctx: R2Ctx; company: string }
  | { seat: 'bgceo'; action: 'wholeLock'; ports: R2Ports; ctx: R2Ctx };

/** _bg_closed's sentence; the Talent Box and the BU calibration are both "its calibration". */
export const closedSentence = (unitLabel: string): string =>
  `Your BG CEO has locked ${unitLabel} on the Talent Box, so its calibration is closed — their decision is final.`;

export const unreadSentence = (unitLabel: string): string =>
  `Round 2 can't be read for ${unitLabel}, so its calibration can't be changed here.`;

/** Why not, or null. A move passes the one person it reaches; a lock or a reset passes everyone on the table. */
export function round2Refusal(ask: Round2Ask): string | null {
  if (ask.seat === 'bgceo') {
    if (ask.action === 'move') return moveGate(ask.ports, ask.user, 'bgceo', ask.ctx, ask.subjectId)[1];
    if (ask.action === 'lock') return bgceoLockRefusal(ask.ports, ask.user, ask.ctx, ask.company);
    return wholeLockRefusal(ask.ports, ask.ctx);
  }
  const unread = ask.reach.find((r) => r.read === undefined);
  if (unread) return unreadSentence(unread.label);
  // A unit is closed when anyone in it reads closed. A calibration group closes only once every unit is; a unit seat whose
  // name sits in several business groups closes on any one (strict: the database refuses a write that reaches it).
  const units = new Map<string, { label: string; closed: boolean }>();
  for (const r of ask.reach) {
    const u = units.get(r.unit) ?? { label: r.label, closed: false };
    units.set(r.unit, { label: u.label, closed: u.closed || r.read === 'bg' });
  }
  const all = [...units.values()];
  const closed = all.filter((u) => u.closed);
  return closed.length && (ask.seat === 'bu' || closed.length === all.length) ? closedSentence(closed[0].label) : null;
}
