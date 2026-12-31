/**
 * c507f512 revision 5 — the days beside each leave type, read for the signed-in person's own employment.
 *
 * Server only. ONE read for every type together (`leaveTypeApplySummaries`: the figure the submission refuses by), then
 * the pure rules of lib/leave-type-offer.ts. The figures stop here: the page and the actions hand the browser the finished
 * answers, and for a type whose available days HR hides, an answer without the figure.
 */
import type { SessionContext } from '@/db/client';
import { leaveTypeApplySummaries, leaveTypeIs, type LeaveTypeApplySummary } from '@/core/leave';
import { normalizeLeaveOverrideRules, resolveLeaveOverrideRule } from '@/core/leave-override';
import { leaveCreditRegisterLive } from '@/core/leave-credit-live';
import { activeLeaveTypeApplySummaries } from '@/core/my-leave';
import { replacementLeaveLedger } from '@/core/read';
import { pickReplacementLeaveType, resolveEssView } from '@/core/ess-view';
import { listReplacementLeaveRequests } from '@/packs/leave/service';
import { todayInKualaLumpur } from '@/lib/hr-date';
import {
  leaveTypeOffer, leaveTypeOfferFacts, replacementCreditLines,
  type LeaveTypeOffer, type LeaveTypeOfferFacts, type LeaveTypeOfferSettings, type ReplacementCreditLines,
} from '@/lib/leave-type-offer';

/** A leave type as the readers already return it: its settings, and what names it. */
export type OwnLeaveOfferType = LeaveTypeOfferSettings & { role?: string | null; code: string; overrideRules: unknown };

type Position = Pick<LeaveTypeApplySummary, 'available' | 'balance' | 'essViewConfig' | 'eventQuota'>;
type CreditRegister = [Awaited<ReturnType<typeof replacementLeaveLedger>>, Awaited<ReturnType<typeof listReplacementLeaveRequests>>];

/** The employee's position in every one of these types, in one transaction whatever their number. Null when the read
 *  failed: the list then shows the names alone, never a zero nobody measured, and the form still works. */
export async function readLeaveTypePositions(session: SessionContext, employmentId: string, leaveTypeIds: readonly string[]): Promise<Map<string, Position> | null> {
  return positionsOrNull(leaveTypeApplySummaries(session, employmentId, leaveTypeIds));
}

/** The same for every active leave type, from the leave rows My Leave's own figures are worked out from (8c6b510b). Not for
 *  a screen as it stands: `offeredPositions` keeps the types this person may apply for. */
export async function readActiveLeaveTypePositions(session: SessionContext, employmentId: string, today: string): Promise<Map<string, Position> | null> {
  return positionsOrNull(activeLeaveTypeApplySummaries(session, employmentId, today));
}
export const offeredPositions = (positions: ReadonlyMap<string, Position> | null, offeredIds: readonly string[]): Map<string, Position> | null =>
  positions && new Map(offeredIds.flatMap((id) => { const position = positions.get(id); return position ? [[id, position] as const] : []; }));

const positionsOrNull = (read: Promise<Map<string, Position>>): Promise<Map<string, Position> | null> =>
  read.catch((error: unknown) => {
    console.error('[leave] days beside the leave types could not be read', error);
    return null;
  });

/** Is the available figure shown for this type? The same question the figures under the form ask (app/leave/actions.ts). */
const availableVisible = (position: Position) => resolveEssView(position.essViewConfig).available;

/** What an enabled "balance does not cover it" rule does, asked as the submission asks it. */
function balanceRuleOf(type: OwnLeaveOfferType): LeaveTypeOfferFacts['balanceRule'] {
  const rule = resolveLeaveOverrideRule(normalizeLeaveOverrideRules(type.overrideRules), 'insufficient_balance');
  return rule == null ? null : rule.action === 'split_unpaid' ? 'split_unpaid' : 'block';
}

export function leaveOfferFacts(types: readonly OwnLeaveOfferType[], positions: ReadonlyMap<string, Position> | null): Map<string, LeaveTypeOfferFacts> {
  const facts = new Map<string, LeaveTypeOfferFacts>();
  for (const type of types) {
    const position = positions?.get(type.id);
    if (!position) continue;
    facts.set(type.id, leaveTypeOfferFacts(type, position, {
      emergency: leaveTypeIs(type, 'emergency'), balanceRule: balanceRuleOf(type), availableVisible: availableVisible(position),
    }));
  }
  return facts;
}

/** The Replacement Leave type whose approved credits the form lists, of the types this person may apply for; null where
 *  there is none, or while the Replacement Credit add-on is off. `types` is the active catalogue. */
export function creditedLeaveType(session: SessionContext, types: readonly OwnLeaveOfferType[], offeredIds: ReadonlySet<string>): OwnLeaveOfferType | null {
  const type = pickReplacementLeaveType(types);
  return type && offeredIds.has(type.id) && leaveCreditRegisterLive(session) ? type : null;
}

/** The credits and the requests for credit of one employment, as the Replacement Leave card reads them. */
export const readCreditRegister = (session: SessionContext, employmentId: string): Promise<CreditRegister> =>
  Promise.all([replacementLeaveLedger(session, employmentId), listReplacementLeaveRequests(session, employmentId)]);

/** The same for the form alone, which works without them: null when they could not be read. */
export const readCreditRegisterForForm = (session: SessionContext, employmentId: string): Promise<CreditRegister | null> =>
  readCreditRegister(session, employmentId).catch((error: unknown) => {
    console.error('[leave] the credits behind Replacement Leave could not be read', error);
    return null;
  });

/** Days asked to be credited and not decided yet: `pending` rows only, because an approved request is already a credit. */
export const waitingCreditDays = (requests: readonly { status: string; totalDays: number }[]): number =>
  Math.round(requests.filter((r) => r.status === 'pending').reduce((sum, r) => sum + r.totalDays, 0) * 100) / 100;

export function ownCreditLines(type: OwnLeaveOfferType | null, positions: ReadonlyMap<string, Position> | null, register: CreditRegister | null, today: string): ReplacementCreditLines | null {
  const position = type && positions?.get(type.id);
  // The credits add up to the available figure, so where HR hides it they are not sent either.
  if (!type || !position || !register || position.eventQuota || !availableVisible(position)) return null;
  const [ledger, requests] = register;
  return replacementCreditLines({ leaveTypeId: type.id, rows: ledger.rows, balance: position.balance, waitingDays: waitingCreditDays(requests), today });
}

/** Both for a form that opens by itself (Edit & Resubmit): the offers of these types, then the credits, one after the other.
 *  A failure of either leaves the names without figures, or the form without the credits. */
export async function ownLeaveOffers(session: SessionContext, employmentId: string, types: readonly OwnLeaveOfferType[]): Promise<{
  offers: Map<string, LeaveTypeOffer>;
  replacementCredits: ReplacementCreditLines | null;
}> {
  const positions = await readLeaveTypePositions(session, employmentId, types.map((type) => type.id));
  const offers = new Map([...leaveOfferFacts(types, positions)].map(([id, facts]) => [id, leaveTypeOffer(facts)]));
  const credited = positions && creditedLeaveType(session, types, new Set(types.map((type) => type.id)));
  const register = credited ? await readCreditRegisterForForm(session, employmentId) : null;
  return { offers, replacementCredits: ownCreditLines(credited, positions, register, todayInKualaLumpur()) };
}
