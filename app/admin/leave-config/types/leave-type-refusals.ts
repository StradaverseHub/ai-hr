/**
 * a32e894e revision 4 — WHY A LEAVE TYPE WAS NOT DELETED, OR NOT MADE ACTIVE OR INACTIVE, in the reader's language.
 *
 * One place turns the services' refusals into the short reason the screens show, so the Delete dialog (which asks first,
 * `leaveTypeDeleteCheck`) and the delete itself (which asks again under the lock, core/admin.ts) say the same sentence.
 * A delete shows ONE reason, the first of the verdict's: the services put what can never be cleared first.
 * A refusal no screen expects keeps `publicErrorMessage`, which never shows a database error's own text.
 *
 * Server code only (both actions files import it).
 */
import { getTranslations } from 'next-intl/server';
import {
  LeaveTypeDeleteBlockedError,
  LeaveTypeGoneError,
  LeaveTypeJustUsedError,
  LeaveTypeReplacementInUseError,
  type LeaveTypeDeleteVerdict,
} from '@/core/leave-type-delete';
import { LeaveTypeNoBalanceError } from '@/core/leave-no-balance';
import { LeaveEmergencyOfferError } from '@/core/leave-override';
import { LeavePolicyActivationError } from '@/core/leave-policy-review';
import { LeaveTypeProrationError } from '@/core/leave-type-proration';
import { LeaveTypeReasonError } from '@/core/leave-type-reasons';
import { LeaveTypeScheduleError } from '@/core/leave-type-schedule';
import { LeaveTypeWorkflowError } from '@/core/leave-type-workflow';
import { LeaveTypeEarningError } from '@/lib/leave-earning';
import { publicErrorMessage } from '@/lib/public-error';
import { ReplacementLeaveLinkError } from '@/packs/leave/service';
import { leaveLockRefusal } from '../leave-busy-text';

/** The reason a delete is refused, or null when the verdict allows it. */
export async function leaveTypeDeleteReason(verdict: LeaveTypeDeleteVerdict): Promise<string | null> {
  const [first] = verdict.blockers;
  if (!first) return null;
  const t = await getTranslations('admin.leaveTypeList.reason');
  // "Make it inactive instead" is no advice about a type that is inactive already.
  if (first === 'records') return t(verdict.inactive ? 'recordsInactive' : 'records');
  if (first === 'approvalRules') return t(verdict.inactive ? 'approvalRulesInactive' : 'approvalRules');
  if (first === 'balanceSource') return t('balanceSource', { names: verdict.balanceTakers.join(', ') });
  return t(first);
}

/** b3a88b4c — why "Follow RL Credit" cannot be ticked, or what a type that follows Replacement Credit refuses. */
export async function followRefusalText(e: ReplacementLeaveLinkError): Promise<string> {
  const t = await getTranslations('admin.followReplacementCredit.refused');
  return e.reason === 'entitlement_table'
    ? t('entitlement_table', { count: e.tables.length, tables: e.tables.map((x) => `“${x.name}”`).join(', ') })
    : t(e.reason);
}

/** ba72bef2 — why the approval workflow chosen for a leave type was refused. */
export async function workflowRefusalText(e: LeaveTypeWorkflowError): Promise<string> {
  return (await getTranslations('admin.leaveTypeWorkflow.refused'))(e.reason);
}

/** df384f3d — why the reasons employees can choose for a leave type were refused. */
export async function leaveReasonRefusalText(e: LeaveTypeReasonError): Promise<string> {
  return (await getTranslations('admin.leaveTypeReason.refused'))(e.reason);
}

/** dea9ee30 — why the Automatic Entitlement Scheduler of a leave type could not be saved. 80f9d462: or the ticks below it. */
export async function scheduleRefusalText(e: LeaveTypeScheduleError | LeaveTypeProrationError): Promise<string> {
  return (await getTranslations('admin.leaveTypeSchedule.refused'))(e.reason);
}

/** 54667f1a — why the Emergency Leave box could not be saved: the page was drawn before the change that removed it. */
export async function emergencyOfferRefusalText(e: LeaveEmergencyOfferError): Promise<string> {
  return (await getTranslations('admin.leave.offerEmergencyRefused'))(e.reason);
}

/** ea12f4c1 — why a leave type cannot be No Balance, or what a No Balance type refuses. */
export async function noBalanceRefusalText(e: LeaveTypeNoBalanceError): Promise<string> {
  // d5444f97 — the same words as every other page that is out of date.
  if (e.reason === 'page_changed') return (await getTranslations('admin.leaveConfigTypes.saveBar'))('pageChanged');
  const t = await getTranslations('admin.leaveConfigTypes.entitlementType.refused');
  return t(e.reason, { names: (e.detail.names ?? []).join(', '), count: e.detail.employees ?? 0 });
}

/** 54667f1a — why a leave type cannot earn its days over the year, or what one that does refuses. */
export async function earningRefusalText(e: LeaveTypeEarningError): Promise<string> {
  const t = await getTranslations('admin.leave.subStep');
  if (e.reason === 'not_confirmed') return t('earningNotConfirmed');
  const reason = t(`earningRefused.${e.reason}`);
  return e.direction === 'method' ? reason : t('earningSettingRefused', { type: e.leaveTypeName, reason });
}

export async function leaveTypeRefusalText(e: unknown): Promise<string> {
  const t = await getTranslations('admin.leaveTypeList.reason');
  if (e instanceof LeaveTypeWorkflowError) return workflowRefusalText(e);
  if (e instanceof LeaveTypeReasonError) return leaveReasonRefusalText(e);
  if (e instanceof LeaveEmergencyOfferError) return emergencyOfferRefusalText(e);
  if (e instanceof ReplacementLeaveLinkError) return followRefusalText(e);
  if (e instanceof LeaveTypeNoBalanceError) return noBalanceRefusalText(e);
  if (e instanceof LeaveTypeEarningError) return earningRefusalText(e);
  if (e instanceof LeaveTypeDeleteBlockedError) return (await leaveTypeDeleteReason(e.verdict)) ?? t('busy');
  if (e instanceof LeaveTypeGoneError) return t('gone');
  if (e instanceof LeaveTypeJustUsedError) return t('justUsed');
  if (e instanceof LeaveTypeReplacementInUseError) return t('replacementInUse');
  if (e instanceof LeavePolicyActivationError) {
    const review = await getTranslations('admin.leaveConfigTypes.review.checkText');
    return t('notReady', { checks: e.findings.map((f) => review(f.code, { count: f.count ?? 0 })).join(' ') });
  }
  return publicErrorMessage(await leaveLockRefusal(e));
}
