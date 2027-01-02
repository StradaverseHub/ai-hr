/**
 * 10581fd1 (owner-approved plan, D4) — WHICH STORED SETTINGS A CARD OF THE LEAVE TYPE SCREEN WRITES.
 *
 * Two administrators can have the same leave type open. Each changed card sends what its settings were when it was drawn, and the
 * save (core/leave-type-tab-save.ts) compares them with what is stored now, under the lock and before it writes anything: a card
 * whose settings somebody else changed meanwhile is refused, and nothing of the other administrator's work is written over.
 *
 * A card is known by the markers it posts, the same that say which columns its save touches (app/admin/actions.ts), so one kind
 * of card can stand for many. This file is the one list of marker and setting: the screen reads it to know what to send, the
 * save to know what to compare. A setting is a column of `leave_type`, or a name of core/leave-type-drawn.ts for what is stored
 * elsewhere (`reasons`, `schedule`, `proration`, `year_cycle`, one custom message, one entitlement table).
 *
 * Pure and dependency-free, for the browser and the server.
 */

/** Every card a leave type's one Save takes. */
export const LEAVE_TYPE_CARD_KINDS = [
  'type', 'rules', 'defaultTable', 'unpaidLeave', 'negativeBalance', 'resignationPayItems', 'negativePayItem', 'schedule', 'proration', 'table', 'selection',
] as const;
export type LeaveTypeCardKind = (typeof LEAVE_TYPE_CARD_KINDS)[number];

/**
 * The most cards one leave type's screen holds, all steps together: Annual Leave's. Basic Information 3 (the details, the approval
 * workflow, its partial approval), Leave Policy 7 (80f9d462: the scheduler with Allow proration), Application Rules 11, the default
 * table and one table open for editing with its employees (45febbb2). test/leave-one-save-10581fd1-cards.dom.test.tsx counts them on the drawn screens, so that a new card fails that test and
 * not somebody's Save. The Save refuses a request with more, which no screen sends; it never trims one.
 */
export const LEAVE_TYPE_TAB_MAX_CARDS = 24;

/** Each setting as it was stored when the page was drawn, by name. The text is only ever compared, never shown or read. */
export type LeaveTypeDrawn = Readonly<Record<string, string>>;

/** The custom messages of an application rule, by the key the rule keeps them under. */
export const DRAWN_MESSAGE_KEYS = ['backdatingLimitDays', 'minAdvanceDays', 'applyNotice', 'minDaysPerApplication'] as const;
const messageField = (key: (typeof DRAWN_MESSAGE_KEYS)[number]) => `message:${key}`;
export const tableField = (lineageId: string) => `table:${lineageId}`;

type Posted = (name: string) => string | undefined;

/** The settings of a leave type card, by the marker that says it writes them. */
const TYPE_MARKERS: readonly (readonly [marker: string, fields: readonly string[]])[] = [
  ['identity', ['name']],
  ['document', ['mandatory_after_days', 'allowed_mime_types', 'max_doc_bytes', 'hr_remark_required']],
  ['applicationFields', ['requires_document']],
  ['backdating', ['backdating_limit_days']],
  ['applicationLimits', ['max_days_per_leave_year', 'max_days_period']],
  ['maxConsecutive', ['max_consecutive_days', 'max_consecutive_unit']],
  ['minAdvance', ['min_advance_days', 'min_advance_day_type']],
  ['partialApproval', ['per_date_approval']],
  ['negativeBalance', ['allow_negative_balance', 'max_negative_balance']],
  ['allowUpl', ['paid', 'allow_unpaid_leave']],
  ['paidSetting', ['paid']],
  ['dayTypeInclusion', ['day_type_inclusion']],
  ['visual', ['color', 'icon']],
  ['leaveUnit', ['leave_unit']],
  ['yearCycle', ['year_cycle', 'event_days_per_event', 'event_max_events', 'event_max_total_days']],
  ['applyNotice', [messageField('applyNotice')]],
  ['minDays', ['min_days_per_application', 'durations']],
  ['counting', ['counting']],
  ['cancelApproved', ['employee_cancel_approved', 'cancel_notice_days', 'cancel_auto_approve', 'cancel_notify']],
  ['followRlCredit', ['follow_replacement_credit']],
  ['halfShift', ['half_shift_full_deduction']],
  ['replacesAnnual', ['replaces_annual_leave']],
  ['approvalWorkflow', ['approval_template_id']],
];
/** The settings a card writes only when it also posted this field. */
const TYPE_FIELDS: readonly (readonly [field: string, fields: readonly string[]])[] = [
  ['leaveReasonSetting', ['employee_remark_required', 'reasons']],
  ['offerEmergencyShown', ['override_rules']],
  ['allowUnpaidUnder', ['paid', 'allow_unpaid_leave']],
  ['customMessageMinDays', [messageField('minDaysPerApplication')]],
  ['customMessageBackdating', [messageField('backdatingLimitDays')]],
  ['customMessageMinAdvance', [messageField('minAdvanceDays')]],
];

const RULES_FIELDS: readonly (readonly [marker: string, fields: readonly string[]])[] = [
  ['earningRendered', ['accrual_method', 'accrual_day']],
  ['roundingMethodRendered', ['rounding_method', 'rounding_threshold', 'rounding_bands']],
  ['entitlementRoundingMethodRendered', ['entitlement_rounding_method', 'entitlement_rounding_bands']],
  ['carryBlockRendered', [
    'carry_forward_enabled', 'carry_forward_max', 'carry_forward_percent', 'carry_forward_expiry_mode', 'carry_forward_expiry_months',
    'carry_forward_expiry_month', 'carry_forward_expiry_day', 'carry_forward_include_earned', 'max_balance_days',
  ]],
];

function typeFields(posted: Posted, drawn: LeaveTypeDrawn | undefined): string[] {
  const fields = TYPE_MARKERS.flatMap(([marker, own]) => (posted(marker) === '1' ? own : []));
  for (const [field, own] of TYPE_FIELDS) if (posted(field) !== undefined) fields.push(...own);
  if (posted('identity') === '1') {
    for (const field of ['code', 'description']) if (posted(field) !== undefined) fields.push(field);
    const entitlementType = posted('entitlementType');
    if (entitlementType !== undefined) {
      fields.push('entitlement_type');
      // Another Entitlement Type also writes what Allow Unpaid Leave means for it.
      if (drawn && drawn.entitlement_type !== JSON.stringify(entitlementType)) fields.push('paid', 'allow_unpaid_leave');
    }
  }
  return fields;
}

/**
 * The stored settings this card would write, by name. `posted` answers a field the card sends, undefined when it does not;
 * `drawn` is what the card was drawn with. Empty for a card that writes nothing this list knows.
 */
export function leaveTypeCardFields(kind: LeaveTypeCardKind, posted: Posted, drawn?: LeaveTypeDrawn): string[] {
  const fields = ((): readonly string[] => {
    switch (kind) {
      case 'type':
        return typeFields(posted, drawn);
      case 'unpaidLeave':
        return [...typeFields(posted, drawn), ...(posted('unpaidPayItemId') !== undefined ? ['unpaid_pay_item_id'] : [])];
      case 'negativeBalance':
        return [...typeFields(posted, drawn), ...(posted('negativePayItemId') !== undefined ? ['negative_pay_item_id'] : [])];
      case 'negativePayItem':
        return ['negative_pay_item_id'];
      case 'resignationPayItems':
        return ['encashment_pay_item_id', 'overtaken_pay_item_id'];
      case 'rules':
        return RULES_FIELDS.flatMap(([marker, own]) => (posted(marker) !== undefined ? own : []));
      case 'defaultTable':
        return ['default_entitlement_template_lineage_id'];
      case 'schedule':
      case 'proration':
        return [kind];
      case 'table':
        return [tableField(posted('lineageId') ?? '')];
      // 45febbb2 — who is in a table is no setting of this list: the card sends the basis of the figures HR saw, which the save compares.
      case 'selection':
      default:
        return [];
    }
  })();
  return [...new Set(fields)];
}

/** The columns of `leave_type` these cards write, for the read that remembers them. */
export const DRAWN_COLUMNS: readonly string[] = [
  ...new Set([
    ...TYPE_MARKERS.flatMap(([, own]) => own), ...TYPE_FIELDS.flatMap(([, own]) => own), ...RULES_FIELDS.flatMap(([, own]) => own),
    'code', 'description', 'entitlement_type', 'unpaid_pay_item_id', 'negative_pay_item_id', 'encashment_pay_item_id', 'overtaken_pay_item_id',
    'default_entitlement_template_lineage_id',
  ]),
].filter((field) => !field.includes(':') && !['reasons', 'schedule', 'proration', 'year_cycle'].includes(field));

/** What of a card's drawn settings goes with it: its own fields only. A setting the page did not know is left out, and the save
 *  then refuses the card rather than writing over something it cannot compare. */
export function drawnOfCard(fields: readonly string[], drawn: LeaveTypeDrawn): LeaveTypeDrawn {
  return Object.fromEntries(fields.flatMap((field) => (Object.hasOwn(drawn, field) ? [[field, drawn[field]!] as const] : [])));
}

/** Whether the settings a card was drawn with are still the stored ones. False where either side does not know one of them. */
export function cardStillAsDrawn(fields: readonly string[], drawn: LeaveTypeDrawn, stored: LeaveTypeDrawn): boolean {
  return fields.every((field) => Object.hasOwn(drawn, field) && Object.hasOwn(stored, field) && drawn[field] === stored[field]);
}
