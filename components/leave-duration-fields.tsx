'use client';

import { type ReactNode, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Field, inputCls } from './ui';
// 4a1abc4a: the per-date preview quotes a fraction of a day ("Yes (0.5)"); the ledger row it becomes reads
// "0.50", so the preview says it the same way.
import { DAY_DASH, formatDays } from '@/lib/day-format';
import type { AnnualReplacementPreview } from '@/lib/leave-annual-replacement';
import type { LeaveApprovalFlowAction, LeaveApprovalFlowQuestion } from '@/lib/leave-approval-flow';
import type { LeaveReasonRule } from '@/lib/leave-reason-choice';
import { balanceTypeIdOf, noticeConversionIn, submissionOf, type ShortNoticeSetting } from '@/lib/leave-short-notice';
import type { LeaveTypeOffer, ReplacementCreditLines } from '@/lib/leave-type-offer';
import { AnnualReplacementBox } from './leave/annual-replacement-box';
import { ApprovalFlow } from './leave/approval-flow';
import { LeaveFiguresStrip } from './leave/leave-figures-strip';
import { LeaveTypeOfferField, NoLeaveDaysLine, ReplacementCreditList, hasLeaveTypeOffers } from './leave/leave-type-offer';
import { SubmittedAs, SubmittedAsFigures, balanceLine } from './leave/submitted-as';
import {
  HalfDayEndField,
  NO_HALF_DAY_ENDS,
  effectiveHalfDayEnds,
  halfDayEdgeOf,
  halfDayEndsAllowed,
  halfDayEndsOf,
  halfDayEndsOffered,
  type HalfDayEdge,
  type HalfDayEnds,
} from './leave/half-day-edge-field';
import { halfDayDateText } from '@/lib/leave-duration';

/** Employee apply-popup day-by-day panel: one row per date in the requested span. `status` mirrors
 *  core/leave.ts LeaveApplyDayStatus (rest and off day are ONE bucket, matching dayWeight's Phase-A collapse)
 *  and `days` is the exact weight that date contributes, so the rows always sum to `days` below. Only the
 *  ISO date is carried — the weekday is derived client-side via Intl so it has ONE source. */
export type LeaveApplyDayRow = { date: string; status: string; days: number };

/** Feedback 31474452 (Step 5): the shape previewLeaveDeduction / the server-action wrappers return. */
export type LeavePreview = {
  days: number;
  balanceAvailable: number;
  balanceAfter: number;
  hasHalfScheduleDate: boolean;
  isEmergencySplit: boolean;
  /** Present only when the caller asked for the day-by-day detail (the /leave apply popup does). */
  dayRows?: LeaveApplyDayRow[];
  /** Allow Unpaid Leave (a7fab30b): how many of `days` the balance will not cover. Present only when the
   *  selected type allows unpaid leave AND the request actually overflows — absent means fully paid. */
  unpaidDays?: number;
  /** Override Leave Application (56910869): the rule(s) HR configured that WOULD change this application if
   *  it were submitted now. Absent (never an empty array) when nothing fires, which is every leave type
   *  until HR enables a rule — so no other type gains a line.
   *
   *  Declared structurally rather than imported from core/leave-override: this is a client component and the
   *  leave pack's modules are server-side (the ADR-0080 ratchet). The shape crosses the boundary as plain
   *  serialisable data on the preview action's return value, which is the only thing that may cross it. */
  overrides?: LeaveOverrideNotice[];
  /** b19e17cd D2 — every chosen half-day date that is not a day this type counts; the submission will refuse it. */
  halfDayEdgeNotWorkingDay?: readonly { date: string; edge: 'first' | 'last' }[];
  /** a57a182b — the approved Annual Leave this application takes dates from once it is approved. Absent when there is none. */
  annualReplacement?: AnnualReplacementPreview;
};

/** One configured exception the employee must be told about — and, for unpaid days, agree to. */
export type LeaveOverrideNotice = {
  trigger: string;
  action: string;
  /** Posted back as `overrideConsent` when the employee ticks Yes. The SERVICE refuses the rule without it. */
  consentToken: string;
  /** false for a `block` rule, which only refuses, and for a conversion, which HR's setting decides (559b2b0e). */
  needsConsent: boolean;
  fromTypeName: string | null;
  /** Of a conversion: the leave type the application is submitted as; null: there is no active one, so it cannot be sent. */
  toTypeName?: string | null;
  daysInAdvance?: number;
  minAdvanceDays?: number | null;
  /** Advance Notice — calendar days or working days (7daac043): the UNIT both figures above are measured in.
   *  Absent ⇒ calendar days, the reading every leave type had before it shipped. READ IT before wording the
   *  notice: on a working-days type `daysInAdvance` is a working-day count, so printing it under the
   *  calendar-days sentence tells an employee they gave 3 days' notice when their wall calendar says 5. */
  minAdvanceDayType?: 'calendar_days' | 'working_days';
  paidDays?: number;
  unpaidDays?: number;
};

/** Employee apply-popup entitlement summary. A null figure means HR gated that component out of the employee
 *  self-service view (leave_type.ess_view_config) and it renders as a dash.
 *
 *  Only `pending` and `available` are RENDERED by the popup as of r76 (feedback 082fa566): while applying,
 *  the employee needs what is already spoken for and what is left, not the history or the intermediate.
 *  `taken` and `balance` are still computed and carried unchanged — the shape is deliberately NOT pruned, so
 *  the server action's arithmetic stays byte-identical and the balance screens keep their source of truth. */
export type LeaveApplySummary = {
  pending: number | null;
  /** Computed as before; no longer rendered on the apply popup (it still leads the balance screens). */
  taken: number | null;
  /** Ledger balance, GROSS of pending — the figure Available is derived from. Computed as before; no longer
   *  rendered on the apply popup (feedback 082fa566, r76), still shown on the balance screens. */
  balance: number | null;
  /** balance − pending: what the employee can still apply for, and the figure the submit-time guard uses. */
  available: number | null;
  /**
   * 3fb1a611 (r299) — Replacement Leave only: unused credit expiring within 30 days. OPTIONAL and null for
   * every other type, which has no per-credit expiry; the column renders only when it is a number.
   */
  expiringSoon?: number | null;
  /** 2e1666ba Part 3 — Event / Lifetime Quota types only: where the event named on the form (a new event before a
   *  date is entered) stands. Its `available` is the Available figure above. Absent/null for every other type. */
  eventQuota?: EventQuotaSummary | null;
};

/** 2e1666ba Part 3 — the Event / Lifetime Quota as the Apply form shows it (core/leave-compute.ts EventQuotaStatus,
 *  restated here because this client module imports no leave module). */
export type EventQuotaSummary = {
  daysPerEvent: number;
  maxEvents: number | null;
  maxTotalDays: number | null;
  usedThisEvent: number;
  eventsUsed: number;
  daysUsed: number;
  available: number;
};

/** The four duration types. full_day is always available; the other three are per-type opt-in. */
const ALL_DURATIONS = ['full_day', 'half_day_am', 'half_day_pm', 'hourly'] as const;
type Duration = (typeof ALL_DURATIONS)[number];

/** A heading of the figures under the form. Three long words (Tamil on a phone) are wider than the box, so one may break. */
const figureHeadCls = 'pb-0.5 pl-2 text-right align-bottom font-medium [overflow-wrap:anywhere]';

export type LeaveTypeOption = {
  id: string;
  label: string;
  durations: string[] | null;
  code?: string;
  /**
   * 76dbcaa1 — the shared leave group this type draws on, pre-translated, or absent for a type that
   * spends its own balance. Purely a LABEL for the picker: it groups the reasons under one heading so
   * the list stops reading as seven unrelated entitlements, and it changes nothing about what is
   * submitted — the form still posts one `leaveTypeId`, which is what the engine debits.
   */
  groupName?: string | null;
  /** Feedback 9d8cf621: optional HR-authored custom message shown to the employee when this type is selected
   *  on the apply form. Absent/empty ⇒ no notice. */
  applyNotice?: string | null;
  /** Balance Deduction Source (cdf9ca48): true when HR has pointed this type at another type's balance.
   *  Only consulted for EMERGENCY, whose special apply UI (reason category + unpaid-consent tick) belongs to
   *  the hardcoded ANNUAL+UNPAID decomposition — a configured source replaces that decomposition with the
   *  ordinary single-request path, so the special UI would collect answers nothing reads. Absent ⇒ false. */
  borrowsBalance?: boolean;
  /** 2e1666ba Part 3 — set for an Event / Lifetime Quota type: the form then asks for the event's date and states
   *  the quota. Absent/null for every other type. */
  eventQuota?: { daysPerEvent: number; maxEvents: number | null; maxTotalDays: number | null } | null;
  /** c507f512 revision 5 — what stands beside the name in the list, worked out on the server for the signed-in person
   *  (lib/leave-type-offer.ts). Absent on every type ⇒ the plain list of names. */
  offer?: LeaveTypeOffer | null;
  /** df384f3d — whether this type's Reason field is Required or Optional, and which reasons it offers. */
  reasonRule?: LeaveReasonRule;
  /** 559b2b0e — what an application of this type is submitted as when the notice is too short, while HR's setting is on for
   *  it. Absent for every other type, whose form is as it was. */
  shortNotice?: ShortNoticeSetting;
};

/**
 * c507f512 Stage 2 (Edit & Resubmit) — everything the form opens with, read BEFORE it is shown: the earlier
 * application's own values and the first count and balance for them. The form therefore opens filled in and nothing in
 * it changes until the person changes something. Absent ⇒ Apply for Leave, exactly as it was.
 */
export type LeaveFormOpening = {
  /** '' when the earlier leave type cannot be chosen any more: the form opens with none chosen. */
  typeId: string;
  durationType: Duration;
  startDate: string;
  endDate: string;
  halfDayEdge: HalfDayEdge | null;
  /** HH:MM, or ''. */
  fromTime: string;
  toTime: string;
  eventDate: string;
  confinementDate: string;
  survivingChildren: string;
  preview: LeavePreview | null;
  /** The balance of the leave type the application would be submitted as: `typeId`, or Emergency Leave where the preview
   *  converts it (559b2b0e). */
  summary: LeaveApplySummary | null;
};

/** The form's fields as separate parts, for a caller with its own layout. Each part keeps its place whatever is chosen. */
export type LeaveFormParts = {
  leaveType: ReactNode;
  duration: ReactNode;
  startDate: ReactNode;
  /** The End Date box: greyed out for a half day, and From and To in the same place for hours. */
  endDate: ReactNode;
  /** The two half-day choices; null when no leave type here has any. */
  halfDays: ReactNode;
  /** What the application will be submitted as (559b2b0e); null when HR's setting is on for no leave type here. */
  submittedAs: ReactNode;
  /** Available, this application and what is left. */
  figures: ReactNode;
  /** The caller's own Reason field, for the chosen leave type (`reasonField`). */
  reason: ReactNode;
  /** What only the chosen leave type asks for or says. */
  typeDetails: ReactNode;
  /** What the count found: half days on rest days, unpaid days, rules to agree to, and the dates one by one. */
  notices: ReactNode;
};

/** The day-by-day rows on screen, with the dates and halves they were counted for. */
type DayPanel = { rows: LeaveApplyDayRow[]; start: string; end: string; halves: HalfDayEnds };

/**
 * ADR-0048 client wrapper for the leave apply forms. It owns the Leave Type <select>, the Leave Duration
 * Type <select> (all four options, disabling the ones the selected type does not allow), a conditional
 * Hours input for 'hourly', the Start date, and the End date — which is shown only for full_day; for any
 * half/hourly value the End date is hidden and end is forced equal to start (single-day). The service-layer
 * LeaveDurationNotAllowedError remains the real guard. Field names are passed in so this fits both the
 * /leave and /me forms; extra controls (employee select, document) stay in the parent <form>. The Reason field is the
 * parent's too, but it follows the chosen leave type (df384f3d), so the parent hands it in as `reasonField` and it is
 * drawn here, above the remark, with the type that is chosen at that moment.
 *
 * Supporting-document config (Leave-Tab standardization): when `showDocumentFields` is set (the /leave
 * form), this component additionally renders the Supporting-document <input type=file> + Employee-remark
 * <textarea> INSIDE itself, so it can hide both when the selected type is EMERGENCY — EL decomposes into
 * child rows that never carry a document/remark, so attaching one would dangle a file on a hidden child.
 * The /me form leaves `showDocumentFields` off and renders its own doc/remark fields (EL is not selectable
 * there), so /me is untouched.
 */
export function LeaveDurationFields({
  types,
  startDefault,
  endDefault,
  durationDefault,
  defaultTypeId,
  layout = 'grid',
  showDocumentFields = false,
  employeeOptions,
  ownEmploymentId,
  forSomeoneElse = false,
  eligibleTypeIdsByEmployment,
  action: previewAction,
  summaryAction,
  onZeroDaysChange,
  opening,
  arrange,
  replacementCredits,
  approvalFlowAction,
  reasonField,
  onSubmittedAsChange,
}: {
  types: LeaveTypeOption[];
  /** 76dbcaa1 — the leave type to open on, when the employee arrived from a named Apply action. */
  defaultTypeId?: string | null;
  startDefault?: string;
  /** Issue 10 — SEEDED like defaultTypeId: the end date and duration a chat card's Edit opens the form on. A duration
   *  the selected type does not allow still falls back to full_day below; the service remains the guard. */
  endDefault?: string;
  durationDefault?: Duration;
  /** 'grid' = two-up for the /leave page; 'stack' = single-column for the /me sidebar. */
  layout?: 'grid' | 'stack';
  /** Supporting-document config: render the doc/remark fields here (and hide them for EMERGENCY). */
  showDocumentFields?: boolean;
  /** /leave only: renders the "Employee" <select> INSIDE this component (instead of the parent form) so the
   *  preview below can read the currently-selected employmentId reactively. /me omits this — the preview
   *  action there resolves the caller's own employment server-side. */
  employeeOptions?: { id: string; name: string }[];
  ownEmploymentId?:string;
  /** a57a182b — somebody applies for the employee (Request on Behalf), so a sentence about the leave is about them. */
  forSomeoneElse?: boolean;
  /**
   * ad965821 — which leave types each selectable employment actually qualifies for, resolved server-side by
   * the ONE gate in core/read.ts (conditions + employee_can_apply + hidden placement). Present only on the
   * on-behalf-of path, where the subject can change after the form is open; a plain self-service applicant
   * was already handed a list narrowed to them, so there is nothing left to re-draw.
   *
   * WHEN THIS IS PRESENT, `types` IS A SUPERSET AND MUST BE (rev 2). The filter below intersects `types`
   * with the selected subject's set, so whatever arrives in `types` bounds every subject: handing down the
   * VIEWER's own list produced eligible(manager) ∩ eligible(report), which is how a male manager lost the
   * ability to apply for Maternity on behalf of a female report. app/leave/page.tsx therefore passes the
   * UNION of every selectable subject's set, and this prop is what turns it back into one person's list.
   *
   * An ineligible type is ABSENT from the select — not disabled, not greyed, not counted. That is the
   * reporter's explicit ask, and a disabled <option> would still announce that the type exists.
   */
  eligibleTypeIdsByEmployment?: Record<string, string[]>;
  /** Feedback 31474452 (Step 5): server action returning a LeavePreview | null for the current
   *  {employmentId, leaveTypeId, startDate, endDate, durationType}. Omit to render no preview line (e.g. an
   *  admin on-behalf form that doesn't want it). Day-based durations only — hourly keeps hourlyTotal below.
   *  Named `action` (not previewAction) so source guards that assert every server action is bound as
   *  `action={...}` — e.g. test/me-tabs.test.ts — see this binding too; internally it stays previewAction. */
  action?: (p: {
    employmentId: string;
    leaveTypeId: string;
    startDate: string;
    endDate: string;
    durationType: Duration;
    /** b19e17cd — sent only when a half day on the start date, the end date or both is chosen. */
    halfDayEdge?: HalfDayEdge;
    /** 2e1666ba Part 3 — sent only for an Event / Lifetime Quota type. */
    eventDate?: string;
    /** c507f512 — sent only by a form with `opening`, whose figures also count hourly leave. */
    fromTime?: string;
    toTime?: string;
  }) => Promise<LeavePreview | null>;
  /** Employee apply-popup enhancement: the read-only entitlement summary for the selected leave type (of
   *  which the popup renders Pending approval / Available — see LeaveApplySummary), refreshed whenever the
   *  type (or the on-behalf employee) changes. REQUIRED — request-leave-dialog.tsx is
   *  the only consumer, so there is no "future caller" to keep optional. Best-effort: a null result renders
   *  nothing and never blocks the form. */
  summaryAction: (p: { employmentId: string; leaveTypeId: string; eventDate?: string }) => Promise<LeaveApplySummary | null>;
  onZeroDaysChange?: (zero:boolean) => void;
  /** c507f512 — the values and first figures to open with, and the caller's own layout. Given together or not at all. */
  opening?: LeaveFormOpening;
  arrange?: (parts: LeaveFormParts) => ReactNode;
  /** c507f512 revision 5 — the signed-in person's approved credits, listed while Replacement Leave is chosen. */
  replacementCredits?: ReplacementCreditLines | null;
  /** 4ba2e127 — who would approve the application, shown below the dates. Given by Request and Request on Behalf only. */
  approvalFlowAction?: LeaveApprovalFlowAction;
  /** df384f3d — the Reason field for the leave type chosen on this form (undefined while none is). While the application will
   *  be submitted as Emergency Leave, `rule` is that leave type's (559b2b0e), as the submission judges it. */
  reasonField?: (leaveType: LeaveTypeOption | undefined, rule: LeaveReasonRule | undefined) => ReactNode;
  /** 559b2b0e — the name of the leave type the application will be submitted as when it is not the one chosen, for the submit
   *  button; null while it stays as it was chosen or cannot be sent from this form. */
  onSubmittedAsChange?: (name: string | null) => void;
}) {
  const t = useTranslations('leave');
  // Cross-namespace reuse (already the convention on this page — app/leave/page.tsx holds two translators):
  // the column headers and the "{value} Days" figure format already exist elsewhere.
  const tAtt = useTranslations('attendance');
  const tCommon = useTranslations('common');
  const tMe = useTranslations('me');
  const locale = useLocale();
  /**
   * 76dbcaa1 — SEEDED, not forced. `defaultTypeId` is the type the employee arrived asking for (the Apply
   * button beside a reason on the Special Leave details screen). It is only an initial value: the select
   * is live afterwards, so they can change their mind without going back. An id that is not in `types` —
   * a stale link, or a type they do not qualify for — falls back to the first option rather than posting
   * something the subject cannot take.
   */
  const [typeId, setTypeId] = useState(
    opening ? opening.typeId : (defaultTypeId && types.some((t) => t.id === defaultTypeId) ? defaultTypeId : types[0]?.id) ?? '',
  );
  const [duration, setDuration] = useState<Duration>(opening?.durationType ?? durationDefault ?? 'full_day');
  const [start, setStart] = useState(opening?.startDate ?? startDefault ?? '');
  const [end, setEnd] = useState(opening?.endDate ?? endDefault ?? startDefault ?? '');
  const [employmentId, setEmploymentId] = useState(employeeOptions?.[0]?.id ?? ownEmploymentId ?? '');
  // Hourly-leave time window (0129): the two time pickers are controlled so we can show a live "Total: Nh"
  // as the user picks. This client total is DISPLAY-ONLY — the server recomputes hours authoritatively from
  // the same window on submit (the `required` attributes + the service-boundary throw are the real gates).
  const [fromTime, setFromTime] = useState(opening?.fromTime ?? '');
  const [toTime, setToTime] = useState(opening?.toTime ?? '');
  // b19e17cd — the half-day choices under the two dates of a multi-day full-day leave; both start as Full Day.
  const [halfDayEnds, setHalfDayEnds] = useState<HalfDayEnds>(opening ? halfDayEndsOf(opening.halfDayEdge) : NO_HALF_DAY_ENDS);
  const [preview, setPreview] = useState<LeavePreview | null>(opening?.preview ?? null);
  const [, startPreviewTransition] = useTransition();
  const [summary, setSummary] = useState<LeaveApplySummary | null>(opening?.summary ?? null);
  // 559b2b0e — the server's last answer about the notice, with the employee and leave type it was given for. It stays while the
  // days are counted again, so the form does not change to and fro; `preview` alone is the current answer.
  const [noticeAnswer, setNoticeAnswer] = useState<{ subject: string; conversion: LeaveOverrideNotice | null; splits: boolean } | null>(() =>
    opening?.preview
      ? { subject: `${ownEmploymentId ?? ''}|${opening.typeId}`, conversion: noticeConversionIn(opening.preview.overrides), splits: opening.preview.isEmergencySplit }
      : null);
  // 2e1666ba Part 3 — the event an Event / Lifetime Quota application is for.
  const [eventDate, setEventDate] = useState(opening?.eventDate ?? '');
  // 4ba2e127 — held here because an emergency for illness is filed as Medical Leave first, whose approvers may differ.
  const [reasonCategory, setReasonCategory] = useState('personal');
  // b19e17cd (revision 3) — the form keeps still while the days are counted again. `preview` is the CURRENT answer only
  // (null while counting), so every decision, the zero-day block and the consent ticks read nothing older; `dayPanel` is
  // the last answer's day-by-day rows with the dates and halves they were counted for, for display only.
  const [isUpdating, setIsUpdating] = useState(false);
  const [dayPanel, setDayPanel] = useState<DayPanel | null>(() =>
    opening?.preview?.dayRows?.length
      ? { rows: opening.preview.dayRows, start: opening.startDate, end: opening.endDate, halves: halfDayEndsOf(opening.halfDayEdge) }
      : null);
  // a57a182b — the last answer about approved Annual Leave on the same dates, with the name of the leave type it was given for.
  const [replacement, setReplacement] = useState<{ preview: AnnualReplacementPreview; typeName: string } | null>(() =>
    opening?.preview?.annualReplacement ? { preview: opening.preview.annualReplacement, typeName: types.find(({ id }) => id === opening.typeId)?.label ?? '' } : null);
  const previewSubject = useRef(opening ? `${ownEmploymentId ?? ''}|${opening.typeId}|${opening.durationType}` : '');
  // While the days are counted again the notices keep the height they had, so nothing below them moves and comes back.
  const noticesRef = useRef<HTMLDivElement>(null);
  const [noticesHeight, setNoticesHeight] = useState(0);
  useEffect(()=>{
    onZeroDaysChange?.(preview?.days===0);
  },[preview,onZeroDaysChange]);
  const [isSummarizing, startSummaryTransition] = useTransition();
  // Stale-response guards: switching type A → B → A must not let a slower earlier response overwrite the
  // newer one. Each effect stamps a monotonically increasing id and drops any reply that isn't the latest.
  const previewReq = useRef(0);
  const summaryReq = useRef(0);

  // ad965821 — the types on offer for the CURRENTLY selected subject: `types` (a superset when a map is
  // present — see the prop doc) intersected with that subject's own set. No map (the self-service path) or
  // no entry for this employment ⇒ the list is unchanged, so every existing caller behaves exactly as before.
  const visibleTypes = useMemo(() => {
    const allowed = eligibleTypeIdsByEmployment?.[employmentId];
    if (!allowed) return types;
    const set = new Set(allowed);
    return types.filter((x) => set.has(x.id));
  }, [types, eligibleTypeIdsByEmployment, employmentId]);

  // Switching employee must not carry the previous person's choice across: a leave type that does not apply
  // to the newly selected subject is dropped and the selection falls back to the first type that does. It
  // cannot simply be left pointing at the missing id — the summary and preview effects below are KEYED on
  // typeId, so a stale id would keep fetching figures for a type no longer on the list.
  useEffect(() => {
    if (visibleTypes.some((x) => x.id === typeId)) return;
    if (opening) return; // no leave type is chosen for the person: the earlier one is gone, and the form says so
    setTypeId(visibleTypes[0]?.id ?? '');
    setDuration('full_day');
    setReasonCategory('personal');
  }, [visibleTypes, typeId, opening]);

  const selected = types.find((x) => x.id === typeId);
  // 559b2b0e — WHAT THIS APPLICATION WILL BE SUBMITTED AS, by the server's answer for the dates on the form. Everything that
  // depends on the leave type below (balance, reason, approvers, the questions of a divided Emergency Leave, the submit button)
  // follows `to`; the submission decides it again and converts whether or not this form knew.
  const shortNotice = selected?.shortNotice;
  const noticeKnown = noticeAnswer?.subject === `${employmentId}|${typeId}` ? noticeAnswer : null;
  const conversion = noticeKnown?.conversion ?? null;
  const to = submissionOf(shortNotice, conversion, noticeKnown?.splits ?? false);
  // c507f512 revision 5 — the days beside the types and the credits are the signed-in person's own. While the form is for
  // somebody else, the list holds the names alone.
  const ownLeave = !employeeOptions || employmentId === ownEmploymentId;
  const offer = ownLeave ? selected?.offer : null;
  const credits = ownLeave && replacementCredits && replacementCredits.leaveTypeId === typeId ? replacementCredits : null;
  // With no leave type chosen yet (an opening whose type is gone) the earlier duration stays until one is.
  const allowed = new Set<Duration>(opening && !selected ? ALL_DURATIONS : ['full_day', ...((selected?.durations ?? []) as Duration[])]);
  // If the selected type does not allow the current duration, fall back to full_day (defensive).
  const effectiveDuration: Duration = allowed.has(duration) ? duration : 'full_day';
  void layout; // layout currently affects only the parent wrapper; the date row is two-up in both.
  // Emergency Leave (Phase-B #12, ADR-0061): when EL is selected, surface the reason-category select (illness
  // routes through paid SICK first) and the unpaid-days acknowledgement. The server is the authoritative gate
  // — it throws UnpaidConsentRequiredError when the cascade would create an UNPAID child without this consent.
  // Balance Deduction Source (cdf9ca48): …unless HR has given EL an explicit balance source, in which case
  // the server takes the ordinary single-request path and there is no cascade to consent to — so the special
  // UI comes off and the type renders like any other (balance summary and document fields included).
  const isEmergency = selected?.code === 'EMERGENCY' && !selected?.borrowsBalance;
  // 559b2b0e (D4) — an application converted into it is divided the same way, so it asks the same two questions; without them
  // one that needs unpaid days could not be sent at all.
  const isDivided = isEmergency || !!to?.splits;
  // Maternity (Phase-B #13, ADR-0062): when MATERNITY is selected, capture the EA s.37 paid-allowance facts —
  // surviving-children count + confinement date. The 98-day leave is always granted; the server computes
  // whether the paid ALLOWANCE is withheld (qualifying-service / 5th-child) and, if so, grants the leave
  // UNPAID. Missing inputs default to paid + a "paid-allowance unconfirmed" warning, so they are optional.
  const isMaternity = selected?.code === 'MATERNITY';
  // 2e1666ba Part 3 — Event / Lifetime Quota: the type is given per event, so the form asks which event. Only sent
  // for such a type, so every other type's preview and summary calls are exactly as before.
  const eventQuotaType = selected?.eventQuota ?? null;
  const sentEventDate = eventQuotaType && eventDate ? eventDate : undefined;
  // b19e17cd — the half days the form posts: only on a full-day span over more than one date, and only an end the
  // selected type offers (First/Second Half ticked; never Maternity or the Emergency decomposition).
  const allowedHalfDayEnds = halfDayEndsAllowed(selected, effectiveDuration);
  const offeredHalfDayEnds = halfDayEndsOffered(selected, effectiveDuration, start, end);
  const sentHalfDayEnds = effectiveHalfDayEnds(offeredHalfDayEnds, halfDayEnds);
  const sentHalfDayEdge = halfDayEdgeOf(sentHalfDayEnds);

  // Hourly-leave time window (0129): mirror the server's hoursBetween for the live total. Normalize via
  // slice(0, 5) (the seconds hazard) and only show a positive elapsed span. null hides the badge.
  const hourlyTotal = (() => {
    if (effectiveDuration !== 'hourly' || !fromTime || !toTime) return null;
    const mins = (s: string) => {
      const [h, m] = s.slice(0, 5).split(':').map(Number);
      return h * 60 + m;
    };
    const span = mins(toTime) - mins(fromTime);
    if (!(span > 0)) return null;
    return Math.round((span / 60) * 100) / 100;
  })();
  // 559b2b0e — also asked where too little notice changes the leave type, which hourly leave can have too.
  const hourlyWindow = (opening || shortNotice) && hourlyTotal != null ? `${fromTime}|${toTime}` : null;

  // c507f512 — the questions the opening figures already answer; the first one that differs is the first one asked.
  const previewQuestion = [employmentId, typeId, effectiveDuration, start, end, sentEventDate, sentHalfDayEdge, hourlyWindow].join('|');
  // 559b2b0e — the balance shown is the one the application is paid from.
  const balanceTypeId = to ? balanceTypeIdOf(to) : typeId;
  const summaryQuestion = [employmentId, balanceTypeId, sentEventDate].join('|');
  const [summaryAnswers, setSummaryAnswers] = useState(opening?.summary ? summaryQuestion : '');
  const previewOpenedFor = useRef(opening && (opening.preview || !opening.typeId) ? previewQuestion : null);
  const summaryOpenedFor = useRef(opening && (opening.summary || !opening.typeId) ? summaryQuestion : null);

  // Feedback 31474452 (Step 5): debounced pre-submission preview — "this will deduct X day(s)" + balance
  // before/after. Day-based durations only (hourly keeps the hourlyTotal display above, no server preview).
  // The server action remains the authoritative gate at submit; this is read-only and best-effort.
  useEffect(() => {
    // employmentId is required only when the caller renders the employee select here (/leave, on-behalf-of);
    // /me has no employeeOptions and resolves the caller's own employment server-side (see
    // app/me/actions.ts myPreviewLeaveDeduction), so an empty employmentId is fine there.
    if (previewOpenedFor.current === previewQuestion) return;
    previewOpenedFor.current = null;
    ++previewReq.current;
    setPreview(null);
    // Another employee, leave type or duration is another question: its old day rows are never shown.
    const subject = `${employmentId}|${typeId}|${effectiveDuration}`;
    if (previewSubject.current !== subject) {
      setDayPanel(null);
      setReplacement(null);
    }
    previewSubject.current = subject;
    const employmentReady = !employeeOptions || !!employmentId;
    const endDate = effectiveDuration === 'full_day' ? end || start : start;
    if (!previewAction || (effectiveDuration === 'hourly' && !hourlyWindow) || !employmentReady || !typeId || !start || endDate < start) {
      setIsUpdating(false);
      setDayPanel(null);
      setReplacement(null);
      setNoticeAnswer(null);
      return;
    }
    setNoticesHeight(noticesRef.current?.offsetHeight ?? 0);
    setIsUpdating(true);
    const handle = setTimeout(() => {
      const req = ++previewReq.current;
      startPreviewTransition(async () => {
        let r: LeavePreview | null = null;
        try {
          r = await previewAction({
            employmentId,
            leaveTypeId: typeId,
            startDate: start,
            endDate,
            durationType: effectiveDuration,
            ...(sentHalfDayEdge ? { halfDayEdge: sentHalfDayEdge } : {}),
            ...(sentEventDate ? { eventDate: sentEventDate } : {}),
            ...(hourlyWindow ? { fromTime, toTime } : {}),
          });
        } catch {
          // Best-effort: with no answer the total reads a dash; the submission is measured by the server.
        }
        if (req !== previewReq.current) return; // a newer request has since been issued — drop this reply
        setPreview(r);
        setNoticeAnswer(r && { subject: `${employmentId}|${typeId}`, conversion: noticeConversionIn(r.overrides), splits: r.isEmergencySplit });
        setReplacement(r?.annualReplacement ? { preview: r.annualReplacement, typeName: selected?.label ?? '' } : null);
        setDayPanel(r?.dayRows?.length ? { rows: r.dayRows, start, end: endDate, halves: halfDayEndsOf(sentHalfDayEdge) } : null);
        setIsUpdating(false);
      });
    }, 300);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewAction, employeeOptions, employmentId, typeId, effectiveDuration, start, end, sentEventDate, sentHalfDayEdge, hourlyWindow]);

  // Employee apply-popup enhancement: the entitlement summary for the selected leave type (rendered as
  // Pending approval / Available since r76; the action's payload is unchanged).
  // Keyed on (employmentId, the type the days come from) ONLY — it is date-independent, so changing the dates must not re-fetch
  // it unless they change what the application is submitted as (559b2b0e).
  // Reuses the same employmentReady guard as the preview so the admin on-behalf path never renders the
  // admin's own figures under someone else's name while the selector is still empty.
  useEffect(() => {
    const employmentReady = !employeeOptions || !!employmentId;
    if (summaryOpenedFor.current === summaryQuestion) return;
    summaryOpenedFor.current = null;
    if (opening) setSummary(null); // its "left after approval" must never mix two leave types
    if (!employmentReady || !balanceTypeId) {
      setSummary(null);
      return;
    }
    const handle = setTimeout(() => {
      const req = ++summaryReq.current;
      startSummaryTransition(async () => {
        const r = await summaryAction({ employmentId, leaveTypeId: balanceTypeId, ...(sentEventDate ? { eventDate: sentEventDate } : {}) });
        if (req !== summaryReq.current) return; // stale reply — a newer type/employee was picked meanwhile
        setSummary(r);
        setSummaryAnswers(summaryQuestion);
      });
    }, 300);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- summaryQuestion is these same values
  }, [summaryAction, employeeOptions, employmentId, balanceTypeId, sentEventDate]);
  // 559b2b0e — beside "will be submitted as", a figure of the other leave type is never shown, not for a moment.
  const balance = summaryAnswers === summaryQuestion ? summary : null;
  // Until it is read the figure is a dash and is marked as being read, from the moment another leave type's is needed.
  const balanceWaits = !!balanceTypeId && (!employeeOptions || !!employmentId) && summaryAnswers !== summaryQuestion;

  // "{value} Days" — the same format the balance table uses; a gated (null) figure shows a dash.
  //
  // 4a1abc4a: THIS COMMENT USED TO BE FALSE. It borrowed the balance table's `daysValue` key but formatted
  // the number with `toFixed(1)`, so one balance read "12.5 Days" in this popup and "12.50 Days" in the
  // table it was quoting — the reported drift, between two views of the same figure, with a comment
  // asserting they agreed. Both now call the shared formatter, so the claim is true by construction.
  const daysValue = (v: number | null | undefined) =>
    v == null ? DAY_DASH : tMe('leaveBalanceTable.daysValue', { value: formatDays(v) });
  const fmtDate = (iso: string) => {
    try {
      return new Intl.DateTimeFormat(locale, { day: '2-digit', month: 'short', year: 'numeric' }).format(
        new Date(`${iso}T00:00:00`),
      );
    } catch {
      return iso;
    }
  };
  const fmtWeekday = (iso: string) => {
    try {
      return new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(new Date(`${iso}T00:00:00`));
    } catch {
      return '';
    }
  };
  const shownDays = effectiveDuration === 'full_day' ? dayPanel : null;

  // 4ba2e127 — what the approvers depend on: the employee, the leave type and the days as the count above gives them. The
  // dates themselves are part of the question only where they decide which leave types it is filed as (a split Emergency
  // Leave, too little notice) or where there is no count to say so, so choosing other dates of the same length asks nothing.
  const datesDecideFlow = isDivided || !preview || preview.isEmergencySplit || noticeConversionIn(preview.overrides) !== null;
  const flowEnd = effectiveDuration === 'full_day' ? end || start : start;
  const flowQuestion: LeaveApprovalFlowQuestion | null = typeId && (!employeeOptions || employmentId) ? {
    employmentId,
    leaveTypeId: typeId,
    days: effectiveDuration === 'full_day' && preview && preview.days > 0 ? preview.days : null,
    durationType: effectiveDuration,
    ...(datesDecideFlow && start && flowEnd >= start ? { startDate: start, endDate: flowEnd, ...(sentHalfDayEdge ? { halfDayEdge: sentHalfDayEdge } : {}) } : {}),
    ...(hourlyTotal != null ? { fromTime, toTime } : {}),
    ...(isDivided && reasonCategory === 'illness' ? { reasonCategory } : {}),
  } : null;

  // 559b2b0e — what the submission is known to refuse has no approvers: no active Emergency Leave, or a part of a day that would
  // become a divided one, which is taken in whole days.
  const flowRefused = conversion && !to ? t('submittedAs.none')
    : to?.splits && (effectiveDuration !== 'full_day' || sentHalfDayEdge) ? t('errors.durationNotAllowed', { typeName: to.label }) : null;
  // 559b2b0e — a divided Emergency Leave cannot be sent from Edit & Resubmit, so its button does not say so.
  const submitName = to && !(opening && to.splits) ? to.label : null;
  useEffect(() => {
    onSubmittedAsChange?.(submitName);
  }, [submitName, onSubmittedAsChange]);
  // df384f3d, 559b2b0e — the Reason field asks what the leave type the application is submitted as asks.
  const reasonRule = to ? to.reasonRule : selected?.reasonRule;
  const reasonPart = reasonField?.(selected, reasonRule);
  // "Will be submitted as": Apply shows it for a leave type with the setting. A caller's own layout keeps its place for every
  // type as soon as one of them has it, so that choosing another moves nothing.
  const shortNoticeTypes = visibleTypes.flatMap(({ id, label, shortNotice: setting }) => (setting ? [{ id, label, shortNotice: setting }] : []));
  const submittedAsArea = selected && (shortNotice || conversion || (arrange && shortNoticeTypes.length > 0)) ? (
    <SubmittedAs
      chosen={selected}
      known={noticeKnown !== null}
      conversion={conversion}
      to={to}
      busy={isUpdating}
      detail={arrange ? (target) => balanceLine(t, target) : undefined}
      roomFor={arrange ? shortNoticeTypes : shortNoticeTypes.filter(({ id }) => id === typeId)}
    />
  ) : null;

  // c507f512 — the parts both layouts are made of: Apply for Leave below, and a caller's own (`arrange`).
  const chooseType = (id: string) => {
    setTypeId(id);
    setReasonCategory('personal'); // the box comes back unanswered with the leave type that shows it
    // A duration the new type has not falls back above; an opened form keeps the person's own where it can.
    if (!opening) setDuration('full_day');
  };
  const leaveTypeField = hasLeaveTypeOffers(types) ? (
    // c507f512 revision 5 — the same list with the days beside each type, in the order the server gave it.
    <LeaveTypeOfferField types={visibleTypes} figures={ownLeave} value={typeId} onChange={chooseType} placeholder={t('resubmit.chooseType')} />
  ) : (
    <Field label={t('fieldLeaveType')}>
      <select
        name="leaveTypeId"
        required
        value={typeId}
        onChange={(e) => chooseType(e.target.value)}
        className={inputCls}
      >
        {opening?.typeId === '' && <option value="">{t('resubmit.chooseType')}</option>}
        {/* ad965821 — `visibleTypes`, not `types`. A type the subject does not qualify for is simply not
            here: no disabled option, no greyed row, no caption under the select saying one was left out. */}
        {/* 76dbcaa1 — GROUPED. The reporter's "do not expose every database leave type as a flat list":
            types that share a pooled entitlement sit under that pool's name, so Special Leave reads as
            one thing with reasons under it rather than as six separate allowances. Ungrouped types keep
            their place and their order; the grouped ones move under their heading, and the ORDER WITHIN
            each set is untouched, so nothing an employee learned to find has moved relative to its
            neighbours. Still one posted `leaveTypeId` — this is a label, not a second control. */}
        {visibleTypes
          .filter((x) => !x.groupName)
          .map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        {[...new Set(visibleTypes.map((x) => x.groupName).filter(Boolean))].map((g) => (
          <optgroup key={g as string} label={g as string}>
            {visibleTypes
              .filter((x) => x.groupName === g)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </Field>
  );

  /* Feedback 9d8cf621: HR-authored custom message for the selected leave type, shown to the employee on
      the apply form. Rendered only when the selected type carries a non-empty applyNotice. */
  const applyNotice = selected?.applyNotice && (
    <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-foreground sm:col-span-2">
      {selected.applyNotice}
    </div>
  );

  const durationField = (
    <Field label={t('fieldDurationType')}>
      <select
        name="durationType"
        value={effectiveDuration}
        onChange={(e) => setDuration(e.target.value as Duration)}
        className={inputCls}
      >
        {ALL_DURATIONS.map((d) => (
          <option key={d} value={d} disabled={!allowed.has(d)}>
            {t(`duration.${d}`)}
          </option>
        ))}
      </select>
    </Field>
  );

  /* b19e17cd D2 — a half day on a date the type does not count: every such date is named before submission. */
  const halfDayNotice = preview?.halfDayEdgeNotWorkingDay?.length ? (
    <div role="alert" className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground sm:col-span-2">
      {preview.halfDayEdgeNotWorkingDay.map(({ date, edge }) => (
        <p key={edge}>
          {t(edge === 'first' ? 'halfDayEdge.firstNotWorkingDay' : 'halfDayEdge.lastNotWorkingDay', { date: halfDayDateText(date, locale) })}
        </p>
      ))}
    </div>
  ) : null;

  /* a57a182b — the approved Annual Leave on the same dates: the last thing before the buttons, so the employee reads it before
      sending and no field moves when it comes or goes. While other dates are being counted the last answer stays in its place, marked
      as being read. */
  const replacementNotice = replacement && (
    <div aria-busy={isUpdating} className={`sm:col-span-2 ${isUpdating ? 'opacity-60' : ''}`}>
      <AnnualReplacementBox preview={replacement.preview} typeName={replacement.typeName} audience={forSomeoneElse || !ownLeave ? 'other' : 'own'} />
    </div>
  );

  /* Allow Unpaid Leave (a7fab30b): tell the employee how many days will be UNPAID before they submit —
      the reporter's point is that this must not first appear on a payslip. Rendered only when the split
      is real (the server omits unpaidDays for a fully-covered request, and for every leave type that has
      not opted in), so no other type gains a line. The figures come straight from the same measurement
      the submission will make — nothing is recomputed here, so the notice and the outcome cannot drift. */
  const unpaidNotice = preview && (preview.unpaidDays ?? 0) > 0 && (
    <p className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-foreground sm:col-span-2">
      {t('unpaidSplit.notice', {
        paid: Math.round((preview.days - preview.unpaidDays!) * 100) / 100,
        unpaid: preview.unpaidDays!,
      })}
    </p>
  );

  /* ── Override Leave Application (56910869): TELL THE EMPLOYEE, THEN ASK ────────────────────────
      When the balance falls short and HR's rule takes the rest unpaid, the employee sees exactly how many
      days that is and must tick Yes before the form will submit. Ticking nothing submits nothing.

      THE TICK IS NOT THE GATE. The service re-evaluates every rule at submission and refuses this one while
      its token is missing (LeaveOverrideConsentRequiredError), so a client that skips the block cannot get
      unpaid days through. This is how the employee is ASKED; the server is what makes the answer binding.

      A `block` rule renders as an explanation with no tick — there is nothing to agree to, and saying
      so here saves the employee filling in the rest of a form that will be refused.

      559b2b0e — an application submitted as Emergency Leave for its short notice is asked nothing: that is
      `submittedAsArea` above. These are then the rules of Emergency Leave. */
  // c507f512 — Edit & Resubmit cannot send one that would be divided; the parts are sent by Apply for Leave only.
  const dividedElsewhere = !!opening && !!to?.splits;
  const otherRules = (preview?.overrides ?? []).filter((o) => o.action !== 'convert_to_emergency');
  const overrideNotice = (otherRules.length > 0 || dividedElsewhere) && (
    <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/40 sm:col-span-2">
      <p className="text-xs font-medium text-foreground">{t('override.title')}</p>
      {dividedElsewhere && <p className="text-xs font-medium text-foreground">{t('errors.resubmitSplit')}</p>}
      {otherRules.map((o) => (
        <div key={o.consentToken} className="space-y-1.5">
          <p className="text-xs text-foreground">
            {o.action === 'split_unpaid'
              ? t('override.splitNotice', { paid: o.paidDays ?? 0, unpaid: o.unpaidDays ?? 0 })
              : t('override.blockNotice', { typeName: o.fromTypeName ?? '' })}
          </p>
          {o.needsConsent && (
            <label className="flex items-start gap-2 text-xs text-foreground">
              <input
                type="checkbox"
                name="overrideConsent"
                value={o.consentToken}
                // required is the "No submits nothing and returns them to the form" half: the browser
                // refuses the submission until it is ticked, so an employee who does not agree simply
                // stays on the form with everything they typed intact.
                required
                className="mt-0.5 h-4 w-4 rounded border-border"
              />
              <span>{t('override.splitConfirm')}</span>
            </label>
          )}
        </div>
      ))}
    </div>
  );

  /* Employee apply-popup enhancement: day-by-day breakdown of the requested span. A native
      <details>/<summary> disclosure (the pattern components/leave/leave-date-outcome.tsx and 25+ other
      places already use) — collapsed by default for free, correct aria semantics from the platform, no
      useState. The rows ride along on the preview call above, so expanding costs no network round-trip
      and the "Leave applied" column can never contradict the deducted-days figure. */
  const dayByDay = shownDays && (
    <details className="sm:col-span-2">
      <summary className="cursor-pointer text-xs text-primary underline-offset-2 hover:underline">
        {t('applyDetails.toggle')}
      </summary>
      {/* Fixed max height + its own scrollbar so a two-month request cannot stretch the popup down the
          screen; the header row stays visible while scrolling. */}
      <div
        aria-busy={isUpdating}
        className={`mt-1.5 max-h-56 overflow-y-auto rounded-lg border border-border bg-muted/30 ${isUpdating ? 'opacity-60' : ''}`}
      >
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-muted text-muted-foreground">
            <tr>
              <th scope="col" className="px-2 py-1 text-left font-medium">{tAtt('colDate')}</th>
              <th scope="col" className="px-2 py-1 text-left font-medium">{tAtt('colDay')}</th>
              <th scope="col" className="px-2 py-1 text-left font-medium">{t('applyDetails.colStatus')}</th>
              <th scope="col" className="px-2 py-1 text-right font-medium">{t('applyDetails.colApplied')}</th>
            </tr>
          </thead>
          <tbody>
            {shownDays.rows.map((r) => (
              <tr key={r.date} className="border-t border-border">
                <td className="px-2 py-1 tabular-nums text-foreground">{fmtDate(r.date)}</td>
                <td className="px-2 py-1 text-muted-foreground">{fmtWeekday(r.date)}</td>
                <td className="px-2 py-1 text-muted-foreground">{t(`applyDayStatus.${r.status}`)}</td>
                <td className="px-2 py-1 text-right tabular-nums text-foreground">
                  {r.days > 0
                    ? r.days < 1
                      ? `${t('applyDetails.yes')} (${formatDays(r.days)})`
                      : t('applyDetails.yes')
                    : t('applyDetails.no')}
                  {/* b19e17cd — which half of the start or end date is on leave. */}
                  {r.days > 0 && shownDays.halves.start && r.date === shownDays.start && ` · ${t('halfDayEdge.startPm')}`}
                  {r.days > 0 && shownDays.halves.end && r.date === shownDays.end && ` · ${t('halfDayEdge.endAm')}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Closes the panel with the total, which MUST equal the deduction line above. Note a half working
          day is a counted row worth 0.5, so counting "yes" rows will NOT equal this total. */}
      <p className="mt-1 text-right text-xs font-medium tabular-nums text-foreground">
        {preview ? t('applyDetails.total', { days: preview.days }) : t('preview.loading')}
      </p>
    </details>
  );

  const eventQuotaFields = eventQuotaType && (
    <div data-testid="event-quota-apply" className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 sm:col-span-2">
      <p className="text-xs text-muted-foreground">
        {t('eventQuota.notice', { perEvent: eventQuotaType.daysPerEvent })}
        {eventQuotaType.maxEvents != null ? ` ${t('eventQuota.maxEvents', { maxEvents: eventQuotaType.maxEvents })}` : ''}
        {eventQuotaType.maxTotalDays != null ? ` ${t('eventQuota.maxTotalDays', { maxDays: eventQuotaType.maxTotalDays })}` : ''}
      </p>
      <Field label={t('eventQuota.eventDateLabel')}>
        <input
          name="eventDate"
          type="date"
          required
          value={eventDate}
          onChange={(e) => setEventDate(e.target.value)}
          className={inputCls}
        />
      </Field>
      {summary?.eventQuota ? (
        <p data-testid="event-quota-used" className="text-xs text-muted-foreground">
          {t('eventQuota.used', {
            usedThisEvent: summary.eventQuota.usedThisEvent,
            eventsUsed: summary.eventQuota.eventsUsed,
            daysUsed: summary.eventQuota.daysUsed,
            available: summary.eventQuota.available,
          })}
        </p>
      ) : null}
    </div>
  );

  const maternityFields = isMaternity && (
    <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
      <p className="text-xs text-muted-foreground">{t('maternity.allowanceNotice')}</p>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('maternity.confinementDateLabel')}>
          <input name="confinementDate" type="date" defaultValue={opening?.confinementDate} className={inputCls} />
        </Field>
        <Field label={t('maternity.survivingChildrenLabel')}>
          <input
            name="survivingChildren"
            type="number"
            min="0"
            step="1"
            placeholder="0"
            defaultValue={opening?.survivingChildren}
            className={inputCls}
          />
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">{t('maternity.allowanceHint')}</p>
    </div>
  );

  /* c507f512 revision 5 — what the chosen type's days ask for: a line when there are none, the credits behind Replacement
     Leave. Always below the dates, so choosing another type moves no date box. */
  const offerDetails = (offer?.kind === 'none' || credits) && (
    <div className="space-y-2">
      {offer?.kind === 'none' && <NoLeaveDaysLine />}
      {credits && <ReplacementCreditList lines={credits} />}
    </div>
  );

  const fromTimeField = (
    <Field label={t('fieldFromTime')}>
      <input
        name="fromTime"
        type="time"
        step="900"
        required
        value={fromTime}
        onChange={(e) => setFromTime(e.target.value)}
        className={inputCls}
      />
    </Field>
  );

  const toTimeField = (
    <Field label={t('fieldToTime')}>
      <input
        name="toTime"
        type="time"
        step="900"
        required
        value={toTime}
        onChange={(e) => setToTime(e.target.value)}
        className={inputCls}
      />
    </Field>
  );

  const startDateField = (
    <Field label={t('fieldStartDate')}>
      <input
        name="startDate"
        type="date"
        required
        value={start}
        onChange={(e) => setStart(e.target.value)}
        className={inputCls}
      />
    </Field>
  );

  const endDateField = (
    <Field label={t('fieldEndDate')}>
      <input
        name="endDate"
        type="date"
        required
        value={end}
        onChange={(e) => setEnd(e.target.value)}
        className={inputCls}
      />
    </Field>
  );

  if (arrange) {
    const endsWithStart = <input type="hidden" name="endDate" value={start} readOnly />;
    const anyHalfDays = visibleTypes.some((x) => {
      const ends = halfDayEndsAllowed(x, 'full_day');
      return ends.start || ends.end;
    });
    // What is left is Available less the days the balance pays for, as the service's own preview counts it
    // (core/leave.ts previewLeaveDeduction, availableAfter); a figure HR hides stays hidden in both places.
    // `balanceAvailable - balanceAfter` is what it takes off: nothing for a No Balance type, paid or unpaid (d5444f97). The unpaid
    // days a rule would make are not in it yet, because the person has not agreed to them.
    const split = preview?.unpaidDays === undefined ? (preview?.overrides?.find((o) => o.action === 'split_unpaid')?.unpaidDays ?? 0) : 0;
    const left = preview && balance?.available != null
      ? Math.round((balance.available - (preview.balanceAvailable - preview.balanceAfter - split)) * 100) / 100
      : null;
    return arrange({
      leaveType: leaveTypeField,
      duration: durationField,
      startDate: startDateField,
      endDate: effectiveDuration === 'full_day' ? endDateField : effectiveDuration === 'hourly' ? (
        <>
          {endsWithStart}
          <div className="grid grid-cols-2 gap-2">
            {fromTimeField}
            {toTimeField}
          </div>
        </>
      ) : (
        <>
          {endsWithStart}
          <Field label={t('fieldEndDate')}>
            <input type="date" value={start} readOnly disabled className={`${inputCls} opacity-60`} />
          </Field>
        </>
      ),
      halfDays: anyHalfDays ? (
        <div className="grid grid-cols-2 gap-x-4">
          <HalfDayEndField keepPlace side="start" allowed={allowedHalfDayEnds} offered={offeredHalfDayEnds} chosen={halfDayEnds} onChange={setHalfDayEnds} />
          <HalfDayEndField keepPlace side="end" allowed={allowedHalfDayEnds} offered={offeredHalfDayEnds} chosen={halfDayEnds} onChange={setHalfDayEnds} />
        </div>
      ) : null,
      submittedAs: submittedAsArea,
      figures: (
        <LeaveFiguresStrip
          available={balance?.available}
          thisApplication={preview?.days}
          left={left}
          busy={isUpdating || balanceWaits}
        />
      ),
      reason: reasonPart,
      typeDetails: (
        <>
          {offerDetails && <div className="rounded-lg border border-border bg-muted/30 px-3 py-2">{offerDetails}</div>}
          {applyNotice}{eventQuotaFields}{maternityFields}
        </>
      ),
      notices: (
        <div
          ref={noticesRef}
          style={isUpdating ? { minHeight: noticesHeight } : undefined}
          className={isUpdating ? 'space-y-3' : 'space-y-3 empty:hidden'}
          data-testid="resubmit-notices"
        >
          {halfDayNotice}
          {replacementNotice}
          {unpaidNotice}
          {overrideNotice}
          {dayByDay}
        </div>
      ),
    });
  }

  return (
    <>
      {!employeeOptions&&ownEmploymentId&&<input type="hidden" name="employmentId" value={ownEmploymentId}/>}
      {employeeOptions && (
        // /leave only: rendered here (not the parent form) so the preview effect above can read the current
        // selection reactively. Field name matches the parent form's original <select name="employmentId">.
        <Field label={t('fieldEmployee')}>
          <select
            name="employmentId"
            required
            value={employmentId}
            onChange={(e) => setEmploymentId(e.target.value)}
            className={inputCls}
          >
            {employeeOptions.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </Field>
      )}

      {leaveTypeField}

      {durationField}

      {/* Compact leave summary (Request-Leave popup redesign): the deductible-day Total sits BESIDE the
          Start/End date fields, replacing the old wordy "This will deduct X / Balance A → B" box (the balance
          figure stays in the Pending approval / Available table below, so nothing is lost).
          Layout: the date grid is grid-cols-2 with NO sm prefix (two-up even on a phone) while the dialog form
          is grid-cols-1 sm:grid-cols-2, so this wrapper stacks the badge UNDER the dates on mobile and places
          it to their right from sm up — a plain flex at all breakpoints would squeeze the 2-col date row on a
          narrow screen. sm:col-span-2 because these are direct items of the dialog's 2-column form grid.
          b19e17cd (revision 3): the badge has a fixed size and is always there, so the date boxes never change width;
          it lines up with the date boxes, not with the bottom of the row.
          c507f512 (revision 5): nothing that depends on the leave type stands above this row, so choosing another type
          never moves a date box. HR's notice and the From and To of hourly leave are below it, and the badge keeps its
          place for hourly leave too, with the hours in it. */}
      <div className="flex flex-col gap-2 sm:col-span-2 sm:flex-row sm:items-start sm:gap-3">
        <div className="grid flex-1 grid-cols-2 gap-2">
          {startDateField}
          {effectiveDuration === 'full_day' ? endDateField : (
            // Half/hourly is single-day: force end = start, no visible End-date field.
            <input type="hidden" name="endDate" value={start} readOnly />
          )}
          {/* b19e17cd — under each date of a full-day leave, whether that end is a half day. Shown when the type allows
              it and usable once the end date is later; the preview counts each half day as 0.5. */}
          <HalfDayEndField side="start" allowed={allowedHalfDayEnds} offered={offeredHalfDayEnds} chosen={halfDayEnds} onChange={setHalfDayEnds} />
          <HalfDayEndField side="end" allowed={allowedHalfDayEnds} offered={offeredHalfDayEnds} chosen={halfDayEnds} onChange={setHalfDayEnds} />
        </div>
        {/* Hourly leave reads its own live "Total: N hours" here (display-only; the server counts it again on submit).
            For every other duration the figure is
            preview.days, the SAME fully-ruled deductible count (half-days, rest/off days, public holidays,
            work schedule, eligibility) the day-by-day panel footer totals; reusing applyDetails.total means
            the badge and that footer can never read differently, in any locale. Never recomputed here. */}
        {previewAction && (
          <div
            data-testid="leave-total"
            aria-live="polite"
            aria-busy={isUpdating}
            className="flex min-h-9 shrink-0 items-center rounded-lg border border-border bg-muted/30 px-3 py-1.5 text-xs font-medium tabular-nums text-foreground sm:mt-[1.375rem] sm:w-40"
          >
            {effectiveDuration === 'hourly' ? (hourlyTotal != null ? t('hourlyTotal', { hours: hourlyTotal }) : DAY_DASH)
              : preview ? t('applyDetails.total', { days: preview.days }) : isUpdating ? t('preview.loading') : DAY_DASH}
          </div>
        )}
      </div>

      {effectiveDuration === 'hourly' && (
        // Hourly-leave time window (0129): pick a From + To time (both required); the server derives the
        // deducted hours from the elapsed span. step="900" constrains the picker to 15-minute granularity so
        // deductions stay sane (the derived `days` is still re-rounded to 2 dp after hours/8). The live total
        // beside the date is display-only — the server recomputes authoritatively on submit.
        <div className="grid grid-cols-2 gap-2 sm:col-span-2">
          {fromTimeField}
          {toTimeField}
        </div>
      )}

      {/* 559b2b0e — what it will be submitted as, and that leave type's two figures, before the approvers it asks. */}
      {submittedAsArea}
      {submittedAsArea && (
        <SubmittedAsFigures
          days={daysValue(preview?.days)}
          available={daysValue(balance?.available)}
          pending={daysValue(balance?.pending)}
          expiringSoon={balance?.expiringSoon != null ? daysValue(balance.expiringSoon) : null}
          chosen={selected?.label ?? ''}
          to={to}
          possible={shortNotice?.to ?? null}
          busy={isUpdating || balanceWaits}
        />
      )}

      {/* 4ba2e127 (decision D2) — below the dates, so that another leave type with other approvers moves no date box. */}
      {approvalFlowAction && <ApprovalFlow action={approvalFlowAction} question={flowQuestion} waiting={isUpdating} submittedAs={to?.label ?? null} possible={shortNotice?.to?.label ?? null} refused={flowRefused} />}

      {applyNotice}

      {halfDayNotice}

      {unpaidNotice}

      {overrideNotice}

      {/* Employee apply-popup enhancement: compact Pending approval / Available for the selected leave type,
          refreshed on every type change. Suppressed for EMERGENCY — EL keeps no ledger of its own (it is
          drawn from annual/sick/unpaid at approval), so it would render a row of zeroes directly above a real
          day count.

          r76 (feedback 082fa566, same reporter, follow-up): this table used to carry four columns — Taken /
          Pending approval / Balance / Available — because r74 had put the word Available over the GROSS
          ledger figure (the reporter read 13.5 where their Leave Summary said 8.5), and r75 answered by
          showing the whole subtraction, Balance − Pending approval = Available, so the number was checkable
          rather than taken on trust. With Available now correct, the reporter asked for the derivation to
          come back OFF the apply form: while applying, only what is already spoken for (Pending approval) and
          what can still be applied for (Available) are decisions-relevant; Taken is history and Balance is an
          intermediate. Both remain in full on the leave balance screens (the entitlement side panel still
          renders leave.breakdown.field.taken / .balance — those keys are NOT orphans).

          This is DISPLAY-ONLY. leaveApplySummaryAction and LeaveApplySummary still compute and carry taken
          and balance exactly as before; two cells simply stopped being rendered. In particular `pending` and
          `available` are still PICKED verbatim from the same server action — `available` is
          availableLeaveBalance, the figure the submit-time guard measures against (the r72 cdf9ca48
          invariant), so the popup and the guard still cannot diverge. Nothing is recomputed here. */}
      {/* 559b2b0e — with "Will be submitted as" on the form, the two figures stand there and only what the days ask for is here. */}
      {submittedAsArea ? offerDetails && (
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs sm:col-span-2">{offerDetails}</div>
      ) : !isEmergency && offer?.kind !== 'other_leave' && (summary || isSummarizing || offerDetails) && (
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs sm:col-span-2">
          {summary ? (
            <table className="w-full">
              <thead>
                <tr className="text-muted-foreground">
                  <th scope="col" className={figureHeadCls}>
                    {t('breakdown.field.pendingApproval')}
                  </th>
                  <th scope="col" className={figureHeadCls}>
                    {/* "Available" is the leave type's own Leave Summary figure — balance minus the days this
                        employee has already applied for. r74 put the word here over the GROSS balance, which
                        is what the reporter saw as 13.5 vs 8.5; it reads summary.available, never
                        summary.balance. */}
                    {t('breakdown.field.available')}
                  </th>
                  {/* 3fb1a611 (r299) — Replacement Leave's third figure: the credit that runs out soonest
                      (within 30 days). The approved plan's Apply form shows Available, Pending and Expiring soon
                      so the employee uses the credit before it is lost. Rendered only for that type. */}
                  {summary.expiringSoon != null && (
                    <th scope="col" className={figureHeadCls}>
                      {t('breakdown.field.expiringSoon')}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                <tr className="font-medium tabular-nums text-foreground">
                  <td className="pl-2 text-right">{daysValue(summary.pending)}</td>
                  <td className="pl-2 text-right">{daysValue(summary.available)}</td>
                  {summary.expiringSoon != null && <td className="pl-2 text-right">{daysValue(summary.expiringSoon)}</td>}
                </tr>
              </tbody>
            </table>
          ) : isSummarizing ? (
            <p className="text-muted-foreground">{tCommon('loading')}</p>
          ) : null}
          {offerDetails && <div className={summary || isSummarizing ? 'mt-2 border-t border-border pt-2' : undefined}>{offerDetails}</div>}
        </div>
      )}

      {dayByDay}

      {/* The old "This will deduct X day(s) / Balance A → B" preview box lived here. It is replaced by the
          compact Total badge beside the dates above: the balance figure is already in the Pending approval /
          Available table, and the two contextual notes it carried are deliberately not re-hosted — the
          half-day-schedule detail stays visible inside the day-by-day panel (half rows read 0.5) and the
          emergency split reminder is already rendered in full by the isEmergency block below. */}

      {isDivided && (
        <div data-testid="divided-emergency" className={`space-y-3 rounded-lg border border-border bg-muted/30 p-3${isEmergency ? '' : ' sm:col-span-2'}`}>
          <Field label={t('emergency.reasonCategoryLabel')}>
            <select name="reasonCategory" value={reasonCategory} onChange={(e) => setReasonCategory(e.target.value)} className={inputCls}>
              <option value="illness">{t('emergency.reasonCategory.illness')}</option>
              <option value="personal">{t('emergency.reasonCategory.personal')}</option>
              <option value="other">{t('emergency.reasonCategory.other')}</option>
            </select>
            <p className="mt-1 text-xs text-muted-foreground">{t('emergency.reasonCategoryHint')}</p>
          </Field>
          {/* The computed split (paid days vs unpaid days) is resolved server-side at submit; this notice +
              acknowledgement is required because any AL/SICK shortfall becomes UNPAID (no-work-no-pay). */}
          <p className="text-xs text-muted-foreground">{t('emergency.splitNotice')}</p>
          <label className="flex items-start gap-2 text-xs text-foreground">
            <input type="checkbox" name="unpaidConsent" className="mt-0.5 h-4 w-4 rounded border-border" />
            <span>{t('emergency.unpaidConsentLabel')}</span>
          </label>
        </div>
      )}

      {eventQuotaFields}

      {maternityFields}

      {/* Supporting-document config (Leave-Tab standardization): the same attach + remark fields the /me form
          offers. Hidden for EMERGENCY — EL auto-decomposes into ANNUAL+UNPAID child rows that never carry a
          document or remark, so attaching one would dangle a file on a hidden child. The /leave action
          backstops this server-side (it ignores any posted file/remark when the type is EMERGENCY). */}
      {showDocumentFields && !isEmergency && (
        <Field label={t('documentLabel')}>
          <input
            type="file"
            name="document"
            accept="image/jpeg,image/png,application/pdf"
            className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground hover:file:bg-muted/70"
          />
          <p className="mt-1 text-xs text-muted-foreground">{t('documentHint')}</p>
        </Field>
      )}

      {/* df384f3d — the Reason field, then the remark, which no leave type requires here any more. */}
      {reasonPart}

      {showDocumentFields && !isEmergency && (
        <Field label={t('employeeRemarkOptionalLabel')}>
          <textarea name="employeeRemark" rows={2} className={inputCls} />
        </Field>
      )}

      {replacementNotice}
    </>
  );
}
