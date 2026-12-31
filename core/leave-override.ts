/**
 * Override Leave Application (feedback 56910869) — the RULE VOCABULARY.
 *
 * THE ONE PLACE HR CONFIGURES WHAT THE SYSTEM DOES WHEN A LEAVE RULE IS NOT MET. Until this item every
 * such answer was hard-coded: an application that missed the notice period was refused, and an application
 * the balance could not cover was refused (or, if `allow_unpaid_leave` happened to be on, silently split).
 * Neither answer was HR's to change, and the two absorbed items (65f466e2 "short notice becomes Emergency"
 * and fef49b9a "insufficient balance splits into Unpaid") each asked for exactly one of them to change in
 * one fixed way. Building them as branches would have meant taking both apart again the moment a third
 * exception arrived, so they ship as the FIRST TWO RULES of this engine instead.
 *
 * ## The shape, and why it is a (trigger, action) PAIR rather than a mode per rule
 *
 * A rule is `{ trigger, action, enabled }`. The trigger is the condition the engine already detects and
 * already throws on; the action is what happens instead of the throw. Splitting the two is what lets ONE
 * leave type carry SEVERAL rules — the reporter's own example is Annual Leave that BOTH converts on short
 * notice AND splits on insufficient balance — without either rule knowing the other exists. A single
 * "override mode" column could only ever have expressed one exception per type.
 *
 * `enabled` is stored per rule rather than inferred from presence, so HR can switch a rule off and keep its
 * configuration. EVERY RULE SHIPS OFF: an unconfigured type has a NULL column, a configured-but-off rule
 * changes nothing, and `resolveLeaveOverrideRule` returns null for both. Nothing about any leave type moves
 * until somebody ticks a box — the r82 lesson (a silently-defaulted rule starts refusing real applications
 * the moment it deploys) applies with double force to a rule that CHANGES an application rather than
 * refusing it.
 *
 * ## BLOCK IS A FIRST-CLASS ACTION, NOT THE ABSENCE OF A RULE
 *
 * "Convert it to something else" is not always kinder than a clear refusal, and the two are different
 * facts. An enabled `block` rule says HR looked at this exception and chose to refuse it; no rule at all
 * says nobody has decided yet. They currently produce the same refusal, deliberately — the point is that
 * the screen can say which one it is, and that a future action (notify, escalate) has somewhere to attach.
 *
 * ## What is NOT here
 *
 * No database access, no `today`, no balance. This module is pure vocabulary + resolution so the client
 * panel, the write validator and the engine all read one definition of what a rule IS. WHEN a trigger
 * fires is the engine's business (core/leave.ts), because only the engine knows the dates, the balance and
 * the acting session.
 */

import { leaveTypeIs } from '../lib/leave-type-role';

/** The conditions the engine can hand to an override rule. Each one is a place core/leave.ts ALREADY
 *  detects and throws — the rule replaces the throw, it never adds a new check.
 *   - `advance_notice_not_met`  → the LeaveAdvanceNoticeRequiredError site (65f466e2's trigger).
 *   - `insufficient_balance`    → the submit-time balance guard (fef49b9a's trigger). */
export const LEAVE_OVERRIDE_TRIGGERS = ['advance_notice_not_met', 'insufficient_balance'] as const;
export type LeaveOverrideTrigger = (typeof LEAVE_OVERRIDE_TRIGGERS)[number];

/** What happens instead of the refusal.
 *   - `convert_to_emergency` — the application is submitted as an Emergency Leave application, for everybody and
 *     without asking (559b2b0e). It goes through the ordinary engine, so the DEDUCTION SOURCE configured on
 *     Emergency Leave (the whole point of 65f466e2: Emergency is a CATEGORY, not an entitlement) resolves
 *     exactly as it does for a directly-filed Emergency application. No second deduction path is invented.
 *   - `split_unpaid`        — the part the balance cannot cover becomes unpaid days on the SAME single
 *     application, through the existing `leave_request.unpaid_days` measurement (a7fab30b). No second
 *     splitter is written.
 *   - `block`               — refuse, with today's error. */
export const LEAVE_OVERRIDE_ACTIONS = ['convert_to_emergency', 'split_unpaid', 'block'] as const;
export type LeaveOverrideAction = (typeof LEAVE_OVERRIDE_ACTIONS)[number];

/** Which actions each trigger admits. A pair outside this map is meaningless — "split the remainder into
 *  unpaid days because the notice period was missed" describes no arithmetic — so it is refused at the
 *  write boundary AND dropped on read, rather than being carried as configuration the engine ignores. */
export const LEAVE_OVERRIDE_ACTIONS_BY_TRIGGER: Record<LeaveOverrideTrigger, readonly LeaveOverrideAction[]> = {
  advance_notice_not_met: ['convert_to_emergency', 'block'],
  insufficient_balance: ['split_unpaid', 'block'],
};

/** One configured exception. Stored as an ordered array in `leave_type.override_rules` (JSONB). */
export type LeaveOverrideRule = {
  trigger: LeaveOverrideTrigger;
  action: LeaveOverrideAction;
  /** DEFAULT OFF. A rule that exists but is off is configuration, not behaviour. */
  enabled: boolean;
  /**
   * 65f466e2 — WHICH leave type `convert_to_emergency` converts INTO, chosen by HR.
   *
   * Previously the target was found by looking up the hardcoded code literal 'EMERGENCY'. Production's
   * Emergency Leave type is coded `EL`, so that lookup returned nothing and every conversion threw
   * before any entitlement was consulted — the reported bug. The target is configuration, not something
   * the software may assume about a tenant's catalogue.
   *
   * NULL/absent is meaningful and must stay supported: it means "fall back to the code lookup", so
   * rules written before this field existed keep their exact current behaviour on deploy rather than
   * changing shape underneath the tenant.
   */
  targetLeaveTypeId?: string | null;
};

/** The actions the employee must agree to before anything is submitted: unpaid days are about their pay. `block` is
 *  absent on purpose: refusing needs no consent, and asking for one would be theatre. `convert_to_emergency` is absent
 *  since 559b2b0e: HR's setting decides it, the form says so, and there is no way to keep the original leave type. This
 *  set is the single definition the service gate, the preview and the form all read. */
const CONSENT_REQUIRING_ACTIONS: ReadonlySet<LeaveOverrideAction> = new Set<LeaveOverrideAction>(['split_unpaid']);

export function leaveOverrideNeedsConsent(action: LeaveOverrideAction): boolean {
  return CONSENT_REQUIRING_ACTIONS.has(action);
}

export function isLeaveOverrideTrigger(v: unknown): v is LeaveOverrideTrigger {
  return typeof v === 'string' && (LEAVE_OVERRIDE_TRIGGERS as readonly string[]).includes(v);
}

export function isLeaveOverrideAction(v: unknown): v is LeaveOverrideAction {
  return typeof v === 'string' && (LEAVE_OVERRIDE_ACTIONS as readonly string[]).includes(v);
}

/** At most one rule per (trigger, action) pair, which with the pair map above caps a type at four rules.
 *  The cap is not a storage worry — it is a guard against a write loop appending duplicates forever. */
export const LEAVE_OVERRIDE_RULES_MAX = 8;

/**
 * Read a stored `override_rules` value into rules the engine can act on.
 *
 * DEFENSIVE ON EVERY FIELD, and deliberately silent about what it drops. A JSONB column is writable by
 * hand, by a restore and by a future migration, and the failure mode of a half-understood rule is an
 * application that silently becomes something else. So anything that is not a recognised (trigger, action)
 * pair with a real boolean is simply NOT A RULE — which lands on the safe side, because absence means
 * "today's refusal", never "convert it".
 *
 * Duplicates are collapsed to the FIRST occurrence, so a hand-edited column carrying the same pair twice
 * cannot make resolution depend on which copy the reader happened to see.
 */
export function normalizeLeaveOverrideRules(v: unknown): LeaveOverrideRule[] {
  if (!Array.isArray(v)) return [];
  const out: LeaveOverrideRule[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    if (out.length >= LEAVE_OVERRIDE_RULES_MAX) break;
    if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const r = raw as Record<string, unknown>;
    if (!isLeaveOverrideTrigger(r.trigger) || !isLeaveOverrideAction(r.action)) continue;
    if (!LEAVE_OVERRIDE_ACTIONS_BY_TRIGGER[r.trigger].includes(r.action)) continue;
    const key = `${r.trigger}:${r.action}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // A non-boolean `enabled` reads as OFF. "Absent means on" is the one reading that could turn a rule
    // nobody configured into behaviour, so it is the one reading this must never take.
    //
    // 65f466e2 — the conversion target. Defensive in the same spirit as every other field here: only a
    // non-empty string survives, and anything else becomes null, which the engine reads as "fall back to
    // the code lookup" (today's behaviour). A malformed target must never become a conversion into some
    // OTHER leave type; null is the safe landing, exactly as an unrecognised trigger is simply not a rule.
    // The id is NOT verified to exist here — this function is pure and has no database. The engine
    // resolves it, and refuses the application while that leave type is archived or deleted (559b2b0e).
    // THE KEY IS OMITTED WHEN THERE IS NO TARGET, not stored as null. This column is written back
    // wholesale on every save, so emitting `targetLeaveTypeId: null` would add a key to every existing
    // rule the first time anything is saved — a data change nobody asked for, on a JSONB column whose
    // whole safety argument is that it is read defensively. It follows `roundingMethod`'s precedent in
    // core/leave-compute.ts: an unset option omits its key so an untouched row round-trips byte-identical.
    const target = typeof r.targetLeaveTypeId === 'string' && r.targetLeaveTypeId.trim() !== '' ? r.targetLeaveTypeId.trim() : null;
    out.push({
      trigger: r.trigger,
      action: r.action,
      enabled: r.enabled === true,
      ...(target != null ? { targetLeaveTypeId: target } : {}),
    });
  }
  return out;
}

/**
 * The ENABLED rule for a trigger, or null.
 *
 * FIRST ENABLED WINS, in stored order. Order is the HR-visible precedence: the panel writes the rules in
 * the order its rows appear, so "which one applies" is answerable by looking at the screen. A trigger with
 * two enabled actions is refused at the write boundary (`validateLeaveOverrideRules`) precisely so this
 * resolution is never the thing deciding — but it must still be TOTAL, because the column is hand-editable.
 */
export function resolveLeaveOverrideRule(
  rules: readonly LeaveOverrideRule[],
  trigger: LeaveOverrideTrigger,
): LeaveOverrideRule | null {
  return rules.find((r) => r.trigger === trigger && r.enabled) ?? null;
}

/** Any rule at all, enabled or not — the "is this type configured" question the admin screen asks. */
export function hasLeaveOverrideRules(rules: readonly LeaveOverrideRule[]): boolean {
  return rules.length > 0;
}

/** The token the employee's confirmation is expressed as, on the wire. A token names the EXACT rule consented to, so
 *  agreeing to one is never read as agreeing to another. For an action that asks nothing (a conversion since 559b2b0e)
 *  it only names the rule: posting it, or leaving it out, changes nothing. */
export function leaveOverrideConsentToken(trigger: LeaveOverrideTrigger, action: LeaveOverrideAction): string {
  return `${trigger}:${action}`;
}

/** Normalise whatever the action layer forwarded (one token, several, or nothing) into a token set. */
export function parseLeaveOverrideConsent(v: string | readonly string[] | null | undefined): Set<string> {
  if (v == null) return new Set();
  const parts = Array.isArray(v) ? v : String(v).split(',');
  return new Set(parts.map((s) => String(s).trim()).filter((s) => s !== ''));
}

/** Write-boundary validation. Returns the first problem, or null. Kept beside the vocabulary so the admin
 *  service and any future importer refuse the same shapes for the same reasons. */
export function validateLeaveOverrideRules(rules: readonly LeaveOverrideRule[]): string | null {
  if (rules.length > LEAVE_OVERRIDE_RULES_MAX) return 'Too many override rules.';
  const enabledByTrigger = new Map<LeaveOverrideTrigger, number>();
  for (const r of rules) {
    if (!LEAVE_OVERRIDE_ACTIONS_BY_TRIGGER[r.trigger]?.includes(r.action)) {
      return `Override action "${r.action}" is not available for trigger "${r.trigger}".`;
    }
    if (r.enabled) {
      const n = (enabledByTrigger.get(r.trigger) ?? 0) + 1;
      enabledByTrigger.set(r.trigger, n);
      // TWO ENABLED ACTIONS FOR ONE TRIGGER IS A CONTRADICTION, not a precedence question: "convert it"
      // and "refuse it" cannot both be what happens when the notice period is missed. Refused here so the
      // resolver above never has to pick, and so HR sees the contradiction at the moment they create it.
      if (n > 1) return `Only one action can be enabled for trigger "${r.trigger}".`;
    }
  }
  return null;
}

// ── 54667f1a, 559b2b0e — THE TICK BOX "When the minimum advance notice is not met, submit as Emergency Leave" (Application
// Rules, Minimum Advance Notice) ──
//
// It is one of the rules above, stored as it always was: an application with too little notice is submitted as Emergency Leave,
// whoever sends it. Pure: the settings page draws the box with it and `updateLeaveType` saves the box with it. What one
// application is submitted as is decided in core/leave.ts `submittedLeaveTypeTx`.

/**
 * The rule that turns an application of this leave type into another one when it lacks the advance notice (56910869, 65f466e2),
 * or null: the setting is off, or no converting rule applies. One answer for the submission, everything the forms show before
 * it, and a waiting application that is edited.
 *
 * A conversion out of Emergency Leave is meaningless (it is where conversions GO), and a type converting to itself would loop.
 * Both are refused by the vocabulary, but the guard is cheap and the failure would be an infinite re-entry rather than a wrong
 * answer. 65f466e2 — the self-conversion guard compares ids, not codes: production codes its Emergency Leave `EL`. A rule whose
 * target IS this very type is no rule at all, the same safe landing normalizeLeaveOverrideRules takes for anything it cannot
 * make sense of.
 */
export function noticeConversionRule(
  type: { code?: string | null; role?: string | null; overrideRules: unknown } | undefined,
  leaveTypeId: string,
): LeaveOverrideRule | null {
  const rule = resolveLeaveOverrideRule(normalizeLeaveOverrideRules(type?.overrideRules), 'advance_notice_not_met');
  const convertsToSelf = rule?.targetLeaveTypeId != null && rule.targetLeaveTypeId === leaveTypeId;
  return rule?.action === 'convert_to_emergency' && !convertsToSelf && !leaveTypeIs(type, 'emergency') ? rule : null;
}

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

/** Among leave types already read, the one such a rule leads to, or null while it is not active: the type HR chose, or without
 *  one the organisation's Emergency Leave. What a form shows before anything is asked; core/leave.ts decides the submission. */
export function noticeConversionTargetOf<T extends { id: string; role?: string | null; code?: string | null; archivedAt?: Date | string | null }>(
  rule: LeaveOverrideRule,
  types: readonly T[],
): T | null {
  if (!rule.targetLeaveTypeId) return activeEmergencyTypeOf(types);
  return types.find((type) => type.id === rule.targetLeaveTypeId && type.archivedAt == null) ?? null;
}

/** Why the box cannot be saved. The page draws no box in either case, so whoever posts one has a page from before a change. */
export class LeaveEmergencyOfferError extends Error {
  constructor(readonly reason: 'noEmergencyType' | 'emergencyItself') {
    super(
      reason === 'noEmergencyType'
        ? 'Applications cannot be submitted as Emergency Leave: this organisation has no active Emergency Leave type. Reload the page.'
        : 'Emergency Leave itself is not submitted as Emergency Leave. Reload the page.',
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
