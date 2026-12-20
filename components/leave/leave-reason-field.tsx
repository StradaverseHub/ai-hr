'use client';

import { useTranslations } from 'next-intl';

import { Field, inputCls } from '../ui';
import { KEEP_LEAVE_REASON } from '@/lib/leave-reason-form';

export type LeaveReasonChoice = { id: string; name: string };

/**
 * f03e1456 — the Reason field of the leave application forms (apply, and edit a pending application).
 *
 * With no active reasons (`reasons` empty or absent) it is today's typed box, unchanged, so nothing changes for
 * employees until HR adds the first reason on Leave Settings > Leave Reasons. With active reasons it is a drop-down
 * of them, alphabetically, after a "No reason" choice (the reason stays optional). On the edit form, the recorded
 * wording is matched against today's active reasons: the same wording is selected; anything else (typed by hand, or a
 * reason since renamed or deactivated) shows as "kept", selected, so saving the edit without touching the field keeps
 * exactly what was recorded. The server decides everything again (lib/leave-reason-form.ts, core/leave-reason.ts).
 */
export function LeaveReasonField({
  reasons,
  current,
}: {
  reasons?: readonly LeaveReasonChoice[];
  /** The edit form's application: the reason wording it records today. Absent on the apply form. */
  current?: { reason?: string | null };
}) {
  const t = useTranslations('leave');
  if (!reasons || reasons.length === 0) {
    return (
      <Field label={t('fieldReason')}>
        <input name="reason" defaultValue={current?.reason ?? ''} className={inputCls} placeholder={t('reasonPlaceholder')} />
      </Field>
    );
  }
  const listed = current?.reason ? reasons.find((r) => r.name === current.reason) : undefined;
  const kept = !listed && current?.reason ? current.reason : null;
  const initial = listed ? listed.id : kept ? KEEP_LEAVE_REASON : '';
  return (
    <Field label={t('fieldReason')}>
      <select name="leaveReasonId" defaultValue={initial} className={inputCls} data-testid="leave-reason-select">
        <option value="">{t('reasonNone')}</option>
        {kept != null && <option value={KEEP_LEAVE_REASON}>{t('reasonKept', { reason: kept })}</option>}
        {reasons.map((r) => (
          <option key={r.id} value={r.id}>{r.name}</option>
        ))}
      </select>
    </Field>
  );
}
