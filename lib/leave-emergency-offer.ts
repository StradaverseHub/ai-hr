/**
 * 54667f1a — THE TICK BOX "Offer Emergency Leave when the notice is too short" (Application Rules, Minimum Advance Notice).
 *
 * It is one of the override rules of core/leave-override.ts, stored as it always was: an application with too little notice
 * may be sent as Emergency Leave instead, once the employee agrees. Pure: the settings page draws the box with it and
 * `updateLeaveType` saves the box with it. What an application is offered is core/leave.ts `noticeOfferTx`.
 */
import { leaveTypeIs } from './leave-type-role';
import { resolveLeaveOverrideRule, type LeaveOverrideRule } from '../core/leave-override';

/** The organisation's active Emergency Leave type, or null: the box is drawn, and may be saved, only while there is one. A
 *  recorded role before a type recognised by its code, then the lowest id: the order the engine looks in. */
export function activeEmergencyTypeOf<T extends { id: string; role?: string | null; code?: string | null; archivedAt?: Date | string | null }>(
  types: readonly T[],
): T | null {
  const [first] = types
    .filter((type) => type.archivedAt == null && leaveTypeIs(type, 'emergency'))
    .sort((a, b) => Number(!a.role) - Number(!b.role) || (a.id < b.id ? -1 : 1));
  return first ?? null;
}

/** Why the box cannot be saved. The page draws no box in either case, so whoever posts one has a page from before a change. */
export class LeaveEmergencyOfferError extends Error {
  constructor(readonly reason: 'noEmergencyType' | 'emergencyItself') {
    super(
      reason === 'noEmergencyType'
        ? 'Emergency Leave cannot be offered: this organisation has no active Emergency Leave type. Reload the page.'
        : 'Emergency Leave itself has no Emergency Leave to offer. Reload the page.',
    );
    this.name = 'LeaveEmergencyOfferError';
  }
}

/** Is the box ticked? An enabled conversion that leads to that leave type, chosen by id or found without one. An enabled
 *  `block`, a rule that is off and a conversion into some other leave type all read as not ticked. */
export function offersEmergencyLeave(rules: readonly LeaveOverrideRule[], emergencyTypeId: string): boolean {
  const rule = resolveLeaveOverrideRule(rules, 'advance_notice_not_met');
  return rule?.action === 'convert_to_emergency' && (rule.targetLeaveTypeId ?? emergencyTypeId) === emergencyTypeId;
}

/** The rules after the box is saved: the notice rules become the one it stands for, or none, and every rule of another
 *  trigger stays. A box that did not change gives back the rules it was drawn from, so saving the card for its other
 *  fields never rewrites a rule the screen does not show. */
export function withEmergencyLeaveOffer(rules: LeaveOverrideRule[], emergencyTypeId: string, offer: boolean): LeaveOverrideRule[] {
  if (offersEmergencyLeave(rules, emergencyTypeId) === offer) return rules;
  const others = rules.filter((rule) => rule.trigger !== 'advance_notice_not_met');
  if (!offer) return others;
  return [{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', enabled: true, targetLeaveTypeId: emergencyTypeId }, ...others];
}
