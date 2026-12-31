'use server';

/**
 * c507f512 Stage 2 — Edit & Resubmit on Leave Request: what the form opens with, and sending it.
 *
 * Both take the earlier application's id from the browser and nothing else about it: whose it is, whether it may be
 * resubmitted, and every leave rule are the service's (core/leave-resubmission.ts). An id that is not one of the
 * signed-in person's own applications gets the same answer as one that does not exist. No employment is read from the
 * post, and the attachment to keep is named by "keep", never by the browser.
 *
 * The answer is a value, so the form stays open with a refusal; a saved application answers with the address to open.
 */
import { getLocale, getTranslations } from 'next-intl/server';
import { localizeLeaveError } from '@/app/me/actions';
import type { LeaveResubmissionOpening } from '@/components/leave/resubmit-leave-dialog';
import type { LeaveTypeOption } from '@/components/leave-duration-fields';
import { listLeaveTypes, myEmploymentIdsAll } from '@/core/read';
import { todayInKualaLumpur } from '@/lib/hr-date';
import type { ActionNavigation } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import { requestRefOf } from '@/lib/leave-credit-history';
import { halfDayEdgeFromForm } from '@/lib/leave-duration';
import { offeredLeaveReasons } from '@/lib/leave-reason-choice';
import { balanceTypeIdOf, noticeConversionIn, submissionOf } from '@/lib/leave-short-notice';
import { leaveReasonFromForm } from '@/lib/leave-reason-form';
import { LEAVE_DURATIONS, resubmissionDuration, resubmissionReason } from '@/lib/leave-resubmission';
import { leaveSelfReturnUrl } from '@/lib/leave-return-context';
import { orderLeaveTypesByOffer } from '@/lib/leave-type-offer';
import { getSession } from '@/lib/session';
import {
  LeaveResubmissionRefusedError,
  leaveResubmissionForm,
  listActiveLeaveReasons,
  resubmitLeave,
  type ResubmitLeaveInput,
} from '@/packs/leave/service';
import { leaveApplySummaryAction, previewLeaveDeductionAction } from './actions';
import { ownLeaveOffers } from './own-leave-offers';

/** Refusals about the earlier application itself: the list behind the form shows an older state of it. */
const LIST_IS_OLD = new Set(['not_available', 'not_finished', 'already_resubmitted', 'partly_approved', 'apply_for_leave']);
const listIsOld = (e: unknown) => e instanceof LeaveResubmissionRefusedError && LIST_IS_OLD.has(e.refusal);

export type LeaveResubmissionFormAnswer = { opening: LeaveResubmissionOpening } | { error: string };

/** Everything the form opens with, the first count and balance included, so nothing is filled in after it opens. */
export async function leaveResubmissionFormAction(originalId: string): Promise<LeaveResubmissionFormAnswer> {
  const session = await getSession();
  const locale = await getLocale();
  try {
    const form = await leaveResubmissionForm(session, String(originalId), { locale });
    const { original } = form;
    const t = await getTranslations('leave');
    // The options of Apply for Leave; a type whose application is split into parts is sent from there only.
    const offered = form.types.filter((type) => !type.splits);
    const offeredTypes: LeaveTypeOption[] = offered.map((type) => ({
      id: type.id,
      label: type.name,
      durations: type.durations ?? null,
      code: type.code,
      applyNotice: (type.customMessages as Record<string, string> | null)?.applyNotice ?? null,
      borrowsBalance: type.balanceSourceTypeId != null,
      eventQuota: type.eventQuota,
      reasonRule: type.reasonRule,
      shortNotice: type.shortNotice,
    }));
    const type = form.typeState === 'offered' ? (offeredTypes.find((option) => option.id === original.leaveTypeId) ?? null) : null;
    const { durationType, halfDayEdge, durationLost, halfDayLost } = resubmissionDuration(original, type);
    const endDate = durationType === 'full_day' ? original.endDate : original.startDate;
    const [fromTime, toTime] = [original.fromTime, original.toTime].map((time) => (time ?? '').slice(0, 5));
    const eventDate = type?.eventQuota ? (original.eventDate ?? '') : '';
    const asked = { employmentId: form.employmentId, leaveTypeId: type?.id ?? '', ...(eventDate ? { eventDate } : {}) };
    const readFigures = async () => {
      if (!type) return { preview: null, summary: null, to: null };
      const preview = durationType === 'hourly' && !(fromTime && toTime) ? null : await previewLeaveDeductionAction({
        ...asked, startDate: original.startDate, endDate, durationType,
        ...(halfDayEdge ? { halfDayEdge } : {}),
        ...(durationType === 'hourly' ? { fromTime, toTime } : {}),
      });
      // 559b2b0e — the balance of the leave type these dates are submitted as, which is what the form shows.
      const to = submissionOf(type.shortNotice, noticeConversionIn(preview?.overrides), preview?.isEmergencySplit ?? false);
      const balanceTypeId = to ? balanceTypeIdOf(to) : type.id;
      return { preview, to, summary: balanceTypeId ? await leaveApplySummaryAction({ ...asked, leaveTypeId: balanceTypeId }) : null };
    };
    const [reasons, { preview, summary, to }, { offers, replacementCredits }] = await Promise.all([
      listActiveLeaveReasons(session),
      readFigures(),
      // c507f512 revision 5 — the days beside each type, and the credits behind Replacement Leave, as on Apply for Leave.
      ownLeaveOffers(session, form.employmentId, offered.map((option) => option.settings)),
    ]);
    const types = orderLeaveTypesByOffer(offeredTypes.map((option) => ({ ...option, offer: offers.get(option.id) ?? null })), locale);
    const reason = resubmissionReason(original, reasons);
    // df384f3d — a reason still on the list, but not one this leave type offers: said too. The form keeps it in mind, for
    // another leave type that does.
    const reasonRule = to ? to.reasonRule : type?.reasonRule;
    const offeredReasons = reasonRule ? offeredLeaveReasons(reasonRule, reasons) : reasons;
    const reasonNotOffered = reasons.length > 0 && reason.reason && !offeredReasons.some((r) => r.name === reason.reason) ? reason.reason : null;
    const reasonToReplace = reason.lost ?? reasonNotOffered;
    const reference = requestRefOf(form.originalId);
    const refused = form.attachment?.refused;
    const splitTypes = form.types.filter((option) => option.splits).map((option) => option.name);
    const TYPE_NOTE = { archived: 'resubmit.typeArchived', not_offered: 'resubmit.typeNotOffered', split: 'resubmit.typeSplit' } as const;
    return {
      opening: {
        originalId: form.originalId,
        reference,
        employmentId: form.employmentId,
        types,
        replacementCredits,
        values: {
          typeId: type?.id ?? '',
          durationType,
          startDate: original.startDate,
          endDate,
          halfDayEdge,
          fromTime,
          toTime,
          eventDate,
          confinementDate: original.confinementDate ?? '',
          survivingChildren: original.survivingChildren == null ? '' : String(original.survivingChildren),
          preview,
          summary,
        },
        was: {
          start: t('resubmit.was', { value: formatDmy(original.startDate) }),
          end: t('resubmit.was', { value: original.durationType === 'hourly' && fromTime && toTime ? `${fromTime}–${toTime}` : formatDmy(original.endDate) }),
        },
        reasons: reasons.map(({ id, name }) => ({ id, name })),
        reason: reason.reason,
        remark: original.employeeRemark ?? '',
        document: form.attachment && !refused ? { fileName: form.attachment.fileName } : null,
        notes: {
          type: form.typeState === 'offered' ? null : t(TYPE_NOTE[form.typeState], { type: original.leaveTypeName }),
          splitTypes: splitTypes.length > 0 ? t('resubmit.splitTypesElsewhere', { types: new Intl.ListFormat(locale, { type: 'conjunction' }).format(splitTypes) }) : null,
          duration: durationLost
            ? t('resubmit.durationNotOffered', { duration: t(`duration.${LEAVE_DURATIONS.find((d) => d === original.durationType) ?? 'full_day'}`) })
            : halfDayLost ? t('resubmit.halfDayNotOffered') : null,
          dates: form.dateRefusal ? t('resubmit.datesRefused', { reason: await localizeLeaveError(form.dateRefusal, type?.label) }) : null,
          reason: reasonToReplace ? t('resubmit.reasonNotListed', { reason: reasonToReplace }) : null,
          document: refused ? t('resubmit.documentRefused', { fileName: form.attachment!.fileName, reason: await localizeLeaveError(refused, type?.label) }) : null,
        },
      },
    };
  } catch (e) {
    return { error: await localizeLeaveError(e) };
  }
}

export type ResubmitLeaveAnswer = { error: string; /** What the list behind the form shows is no longer so. */ listIsOld?: true } | ActionNavigation;

const text = (formData: FormData, name: string) => String(formData.get(name) ?? '').trim();

export async function resubmitLeaveAction(formData: FormData): Promise<ResubmitLeaveAnswer> {
  const session = await getSession();
  const originalId = text(formData, 'originalId');
  const leaveTypeId = text(formData, 'leaveTypeId');
  const durationType = LEAVE_DURATIONS.find((d) => d === text(formData, 'durationType')) ?? 'full_day';
  const survivingChildren = text(formData, 'survivingChildren');
  const file = formData.get('document');
  const choice = text(formData, 'attachment');
  try {
    let attachment: ResubmitLeaveInput['attachment'] = choice === 'keep' ? 'keep' : 'none';
    if (choice === 'new') {
      // The form says a file was chosen: without one, sending the application with no document would be a silent change.
      if (!(file instanceof File) || file.size === 0) throw new LeaveResubmissionRefusedError('document_changed');
      attachment = { fileName: file.name, mimeType: file.type || 'application/octet-stream', content: Buffer.from(await file.arrayBuffer()) };
    }
    // `keepReason` belongs to editing a pending application: a resubmission takes its reason from today's list.
    const { keepReason: _kept, ...reason } = leaveReasonFromForm(formData);
    const result = await resubmitLeave(session, {
      originalId,
      leaveTypeId,
      startDate: text(formData, 'startDate'),
      endDate: text(formData, 'endDate'),
      ...reason,
      employeeRemark: text(formData, 'employeeRemark') || undefined,
      durationType,
      halfDayEdge: halfDayEdgeFromForm(formData),
      fromTime: durationType === 'hourly' ? text(formData, 'fromTime') || undefined : undefined,
      toTime: durationType === 'hourly' ? text(formData, 'toTime') || undefined : undefined,
      overrideConsent: formData.getAll('overrideConsent').map(String).filter((token) => token !== ''),
      survivingChildren: survivingChildren === '' ? undefined : Number(survivingChildren),
      confinementDate: text(formData, 'confinementDate') || undefined,
      eventDate: text(formData, 'eventDate') || undefined,
      attachment,
      today: todayInKualaLumpur(),
    });
    const t = await getTranslations('leave');
    const back = new URL(leaveSelfReturnUrl(formData, 'toast', t('resubmit.sent', { reference: requestRefOf(result.leaveRequestId) })), 'http://in-app.invalid');
    // The earlier application stays open, now saying what it was resubmitted as.
    back.searchParams.set('request', originalId.toLowerCase());
    const warning = result.holidayWarnings?.[0];
    if (warning) {
      for (const [key, value] of [['warnHoliday', '1'], ['loaded', String(warning.loaded)], ['state', warning.state ?? ''], ['year', String(warning.year)]] as const) {
        back.searchParams.set(key, value);
      }
    }
    return { navigate: `${back.pathname}${back.search}` };
  } catch (e) {
    const [locale, own] = await Promise.all([getLocale(), myEmploymentIdsAll(session)]);
    const typeName = (await listLeaveTypes(session, { locale })).find((type) => type.id === leaveTypeId)?.name;
    const error = await localizeLeaveError(e, typeName, own.length === 1
      ? { ctx: session, employmentId: own[0].employmentId, leaveTypeId, subject: 'self' } : undefined);
    return { error, ...(listIsOld(e) ? { listIsOld: true as const } : {}) };
  }
}
