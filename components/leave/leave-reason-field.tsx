'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { Field, inputCls } from '../ui';
import { offeredLeaveReasons, type LeaveReasonRule } from '@/lib/leave-reason-choice';
import { KEEP_LEAVE_REASON, NO_LEAVE_REASON } from '@/lib/leave-reason-form';
import { cn } from '@/lib/utils';

export type LeaveReasonChoice = { id: string; name: string };

const OPTIONAL: LeaveReasonRule = { setting: 'optional', reasonIds: [] };

/**
 * f03e1456, df384f3d — the Reason field of the leave application forms: apply, on behalf, edit a pending application, and
 * edit & resubmit. What it asks follows the leave type chosen on the form (`rule`, lib/leave-reason-choice.ts):
 *
 *  · Required: the reasons HR ticked for that leave type, and one must be chosen.
 *  · Optional: every active reason, after "No reason".
 *  · Not shown: nothing is drawn, and nothing is posted.
 *
 * With no active reasons (`reasons` empty or absent) it is the typed box instead, so nothing changes for employees until HR
 * adds the first reason on Leave Settings > Leave Reasons.
 *
 * The field stays mounted while the leave type changes. A choice the new type does not offer is not shown and not posted;
 * one it does offer stays. On the edit form the recorded wording is matched against today's active reasons: the same wording
 * is selected; anything else (typed by hand, a reason since renamed or deactivated, or one no longer ticked) shows as "kept",
 * selected, so saving the edit without touching the field keeps exactly what was recorded. It can be kept only while the
 * application stays on its leave type (`keep`). The server decides everything again (core/leave-reason.ts).
 *
 * 559b2b0e — while an application will be submitted as Emergency Leave for its short notice, `rule` is Emergency Leave's, on the
 * apply forms: its list, and whether a reason must be given. A reason chosen before that Emergency Leave does not offer is no
 * longer chosen; it comes back with dates that keep the original leave type.
 */
export function LeaveReasonField({
  reasons,
  rule = OPTIONAL,
  current,
  keep = true,
  keepPlace = false,
  note,
}: {
  reasons?: readonly LeaveReasonChoice[];
  /** The Reason setting of the leave type chosen on the form. Absent (no type chosen yet): Optional. */
  rule?: LeaveReasonRule;
  /** What an application being edited or sent again records today. Absent on the apply form. */
  current?: { reason?: string | null };
  /** The recorded reason may be kept as it is: editing, with the application's own leave type chosen. */
  keep?: boolean;
  /** With a leave type that shows no Reason field: leave its place empty, because another date brings it back (559b2b0e). */
  keepPlace?: boolean;
  /** Why the recorded reason could not be carried over: drawn under the field while the leave type does not offer it. */
  note?: ReactNode;
}) {
  const t = useTranslations('leave');
  const recorded = current?.reason || null;
  const listed = recorded ? reasons?.find((r) => r.name === recorded) : undefined;
  const [typed, setTyped] = useState(recorded ?? '');
  const [choice, setChoice] = useState(listed ? listed.id : recorded ? KEEP_LEAVE_REASON : current && keep ? NO_LEAVE_REASON : '');

  if (rule.setting === 'hidden') {
    // The room of the field and nothing in it: not seen, not reached by the keyboard, not posted.
    return keepPlace ? (
      <div aria-hidden className="invisible" data-testid="leave-reason-place">
        <Field label={t('fieldReason')}><input type="text" disabled tabIndex={-1} className={inputCls} /></Field>
      </div>
    ) : null;
  }
  const required = rule.setting === 'required';
  const label = { label: t(required ? 'fieldReasonRequired' : 'fieldReason'), required, requiredAriaLabel: t('requiredMark') };

  if (!reasons || reasons.length === 0) {
    return (
      <div>
        <Field {...label}>
          <input
            name="reason"
            required={required}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            className={inputCls}
            placeholder={t('reasonPlaceholder')}
          />
        </Field>
        {note}
      </div>
    );
  }

  const offered = offeredLeaveReasons(rule, reasons);
  const isOffered = (id: string | undefined) => offered.some((r) => r.id === id);
  const kept = keep && recorded && !isOffered(listed?.id) ? recorded : null;
  const value = isOffered(choice)
    ? choice
    : kept && (choice === KEEP_LEAVE_REASON || choice === listed?.id)
      ? KEEP_LEAVE_REASON
      : !required && choice === NO_LEAVE_REASON
        ? NO_LEAVE_REASON
        : '';
  return (
    <div>
      <Field {...label}>
        <select
          name="leaveReasonId"
          required={required}
          value={value}
          onChange={(event) => setChoice(event.target.value)}
          className={cn(inputCls, value === '' && 'text-muted-foreground')}
          data-testid="leave-reason-select"
        >
          {/* Shown while nothing is chosen; not one of the choices. */}
          <option value="" hidden>{t('reasonChoose')}</option>
          {!required && <option value={NO_LEAVE_REASON} className="text-foreground">{t('reasonNone')}</option>}
          {kept != null && <option value={KEEP_LEAVE_REASON} className="text-foreground">{t('reasonKept', { reason: kept })}</option>}
          {offered.map((r) => (
            <option key={r.id} value={r.id} className="text-foreground">{r.name}</option>
          ))}
        </select>
      </Field>
      {!isOffered(listed?.id) && note}
    </div>
  );
}
