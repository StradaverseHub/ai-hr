'use server';

import { getLocale, getTranslations } from 'next-intl/server';
import { unstable_rethrow } from 'next/navigation';
import { benefitEffectivePeriodsFor, type BenefitEffectivePeriod } from '@/core/benefit-effective';
import { WorkforceAccessError } from '@/core/workforce-access';
import { requireAdmin } from '@/lib/authz';
import { formatDmy } from '@/lib/date-display';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { dayBefore, refusalDate, type LeaveBenefitDatePreview, type LeaveBenefitDateRecord } from '@/lib/leave-benefit-date';
import { publicErrorMessage, publicUnexpectedErrorMessage } from '@/lib/public-error';
import {
  LeaveBenefitDateError,
  LeaveInformationCorrectionReviewError,
  clearLeaveBenefitDate,
  leaveBenefitDateHistoryFor,
  previewLeaveBenefitDate,
  setLeaveBenefitDate,
} from '@/packs/leave/service';

/**
 * 7ee0135e revision 3 — Profile > Leave > Benefit Effective. Each action answers with a value and never moves the page: the
 * card keeps what HR entered. The service owns every rule, every figure and the right to maintain the employee
 * (core/leave-benefit-date.ts); nothing here works out a day.
 */
export type LeaveBenefitDatePreviewAnswer = { status: 'ok'; preview: LeaveBenefitDatePreview } | { status: 'refused'; message: string };
export type LeaveBenefitDateSaveAnswer =
  | { status: 'saved'; message: string }
  /** `preview` = the figures as they are now, when the service worked them out before it refused. */
  | { status: 'refused'; message: string; preview?: LeaveBenefitDatePreview };
export type LeaveBenefitDateHistoryAnswer =
  | { status: 'ok'; periods: BenefitEffectivePeriod[]; dates: LeaveBenefitDateRecord[] }
  | { status: 'refused'; message: string };

/** The refusals these services give in their own words; anything else is logged and shown as a reference. */
const messageOf = (error: unknown) =>
  error instanceof WorkforceAccessError || error instanceof LeaveInformationCorrectionReviewError
    ? publicErrorMessage(error)
    : publicUnexpectedErrorMessage(error, 'leave benefit date');

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** Both ways side by side, for this date. `benefitOn` left out = the card was just opened. */
export async function previewLeaveBenefitDateAction(input: { employmentId: string; benefitOn?: string }): Promise<LeaveBenefitDatePreviewAnswer> {
  const s = await requireAdmin();
  try {
    const preview = await previewLeaveBenefitDate(s, {
      employmentId: text(input.employmentId),
      benefitOn: input.benefitOn === undefined ? undefined : text(input.benefitOn),
      locale: await getLocale(),
    });
    return { status: 'ok', preview };
  } catch (error) {
    unstable_rethrow(error);
    return { status: 'refused', message: messageOf(error) };
  }
}

/** Save what the card shows: leave follows this date, or no longer follows one. */
export async function saveLeaveBenefitDateAction(input: {
  employmentId: string;
  ticked: boolean;
  benefitOn: string;
  reason: string;
  fingerprint: string;
  confirmBelowZero: boolean;
}): Promise<LeaveBenefitDateSaveAnswer> {
  const s = await requireAdmin();
  const t = await getTranslations('people.detail.benefitEffective');
  const save = {
    employmentId: text(input.employmentId),
    reason: text(input.reason),
    fingerprint: text(input.fingerprint),
    confirmBelowZero: input.confirmBelowZero === true,
    locale: await getLocale(),
  };
  try {
    if (input.ticked !== true) {
      await clearLeaveBenefitDate(s, save);
      return { status: 'saved', message: t('savedCleared') };
    }
    const benefitOn = text(input.benefitOn);
    const saved = await setLeaveBenefitDate(s, { ...save, benefitOn });
    const date = formatDmy(benefitOn);
    return { status: 'saved', message: benefitOn > saved.asOf ? t('savedSetToCome', { until: formatDmy(dayBefore(benefitOn)), date }) : t('savedSet', { date }) };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof LeaveBenefitDateError) {
      return { status: 'refused', message: t(`refusal.${error.code}`, { date: formatDmy(refusalDate(error.code, error.preview)) }), preview: error.preview };
    }
    return { status: 'refused', message: messageOf(error) };
  }
}

/** View history: the Job Grade periods with their entitlement tables, and every benefit effective date. Read when opened. */
export async function readLeaveBenefitDateHistoryAction(employmentId: string): Promise<LeaveBenefitDateHistoryAnswer> {
  const s = await requireAdmin();
  const id = text(employmentId);
  try {
    const [periods, dates] = await Promise.all([benefitEffectivePeriodsFor(s, id, todayInKualaLumpur()), leaveBenefitDateHistoryFor(s, id)]);
    if (!periods || !dates) throw new WorkforceAccessError();
    return { status: 'ok', periods, dates };
  } catch (error) {
    unstable_rethrow(error);
    return { status: 'refused', message: messageOf(error) };
  }
}
