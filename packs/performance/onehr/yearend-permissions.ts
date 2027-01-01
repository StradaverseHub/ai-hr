/**
 * Year-End — the pack-local permission table for the Year-End cycle's leader actions (one section per slice; see
 * YEAREND-ACCESS.md). Same shape as core-permissions.ts: one row per (role, ability) with the scope it reaches.
 *
 * Standing rule: each grant mirrors OneHR's current
 * setting and cites the OneHR code it mirrors (app.py at cc994df2).
 *
 * Leader roles come from seats (core-seats.ts), never a tick. A leader ability is ON unless the super admin switched it
 * off for the role (OneHR LEADER_ABILITIES, "no row = on"; `_leader_off` L14646, `leader_can` L14682). The tick check
 * itself lives in yearend-talent-move-service.ts (`leaderCan`, `leaderAbilityOff`), over the store's
 * leader_role_access rows.
 */
import type { CoreScope } from './core-permissions';

export const YEAREND_ROLES = ['super_admin', 'bg_admin', 'bu_admin', 'bg_ceo', 'bu_ceo', 'calibrator', 'group_chief', 'hod'] as const;
export type YearendRole = (typeof YEAREND_ROLES)[number];

/** Slice 1: moving a band in a calibration tier (Talent Box move, HOD band move). */
export type YearendAbility = 'hod.move' | 'bu.move' | 'cg.move' | 'bg.move' | 'gc.move' | 'gc.view' | 'gc.lock' | 'cg.lock' | 'cg.view' | 'yearend.band_move.super';

export const YEAREND_ABILITIES: readonly YearendAbility[] = ['hod.move', 'bu.move', 'cg.move', 'bg.move', 'gc.move', 'gc.view', 'gc.lock', 'cg.lock', 'cg.view', 'yearend.band_move.super'];

export const YEAREND_PERMISSIONS: Readonly<Record<YearendRole, ReadonlyArray<readonly [YearendAbility, CoreScope]>>> = {
  // is_super (L11231) passes every leader gate (leader_can L14682: role admin) and may move anyone in any tier, with
  // the mandatory band remark (_super_band_remark_gate L46267).
  super_admin: [['yearend.band_move.super', 'tenant']],
  // BG / BU admins are view only (OneHR's default). Note: OneHR's
  // leader_can still lets any role='admin' through (quirk ported as-is in the service); this table grants nothing.
  bg_admin: [],
  bu_admin: [],
  // LEADER_ABILITIES "bg.move" (L13654), via leader_tier_ability('bgceo','move') (L14762): the BG CEO's Talent Box.
  bg_ceo: [['bg.move', 'business_group']],
  // LEADER_ABILITIES "bu.move": leader_tier_ability('buceo','move') on a plain unit scope.
  bu_ceo: [['bu.move', 'unit']],
  // LEADER_ABILITIES "cg.move": a BU calibration group's scope (_scope_is_group L14744) picks cg.* (_bu_tier_ability).
  // Slice 2c: "cg.lock" (LEADER_ABILITIES, 'Lock the group': calibration_bugroup_lock L111820) and "cg.view" ("See the group's curve"): the view check of
  // _pm_calib_resolve L100105 (leader_tier_ability(tier,'view',kw)), which a BU calibration group's scope answers with cg.view.
  // cg.fit / cg.progress / gc.progress (L13688-13701) are listed in OneHR but no 2c code gates on them: not granted here.
  calibrator: [['cg.move', 'calibration_group'], ['cg.lock', 'calibration_group'], ['cg.view', 'calibration_group']],
  // LEADER_ABILITIES "gc.move": leader_tier_ability('group','move') — a Group Chief's group.
  // Slice 2: "gc.view" (L13698; checked at L36958: the seat's view) and "gc.lock" (L13700, "Lock a batch": the Group Chief's
  // one-by-one lock, group_lock_people L105396). A Group Chief gets no Ready-for-you notice (L7252: hod, buceo, cg only).
  group_chief: [['gc.move', 'calibration_group'], ['gc.view', 'calibration_group'], ['gc.lock', 'calibration_group']],
  // LEADER_ABILITIES "hod.move" (Department Review band move; slice 2 covers its own gates).
  hod: [['hod.move', 'department']],
};

export function scopesFor(role: YearendRole, ability: YearendAbility): CoreScope[] {
  return YEAREND_PERMISSIONS[role].filter(([a]) => a === ability).map(([, s]) => s);
}
export function can(role: YearendRole, ability: YearendAbility): boolean {
  return scopesFor(role, ability).length > 0;
}

/** LEADER_ABILITIES labels for the move keys (L13654); used in "… is switched off for your role in OneHR." */
export const LEADER_ABILITY_LABEL: Readonly<Record<string, string>> = {
  'hod.move': 'Move a band with a remark, and submit',
  'bu.move': 'Move a band within the curve rule',
  'cg.move': 'Move a band within the curve rule',
  'bg.move': 'Move someone in the Talent Box',
  'gc.move': 'Move someone in it',
  'gc.view': "See the calibration group's Talent Box",
  'gc.lock': 'Lock a batch',
  'cg.lock': 'Lock the group',
  'cg.view': "See the group's curve",
  'csf.commit_bu': "Sign the unit's FY Budget and CSF plan",
  'csf.commit_bg': "Sign the group's FY Budget and CSF plan",
  'csf.commit_bm': "Sign the unit's FY Budget and CSF plan for their branch",
};

/** LEADER_TIER_ROLE (L13805) and CHAIR_TIER_ROLE. */
export const LEADER_TIER_ROLE: Readonly<Record<string, string>> = { hod: 'hod', buceo: 'bu', bugrp: 'cg', bgceo: 'bg', group: 'gc' };
export const CHAIR_TIER_ROLE: Readonly<Record<string, string>> = { chair: 'ec' };
/** BU_GROUP_PREFIX (L11452). */
export const BU_GROUP_PREFIX = 'grp:';

/** _scope_is_group (L14744): a "grp:" key, a context with `grp`, or a 3+ element scope tuple. */
export function scopeIsGroup(scope: unknown): boolean {
  if (typeof scope === 'string') return scope.startsWith(BU_GROUP_PREFIX);
  if (Array.isArray(scope)) return scope.length > 2;
  if (scope && typeof scope === 'object') return !!(scope as Record<string, unknown>).grp;
  return false;
}

/** leader_tier_ability (L14762): the LEADER_ABILITIES key that gates `kind` in `tier`; null for a tier with no role. */
export function leaderTierAbility(tier: string, kind: string, scope: unknown): string | null {
  const role = LEADER_TIER_ROLE[tier] ?? CHAIR_TIER_ROLE[tier];
  if (!role) return null;
  if (role === 'bu') return `${scopeIsGroup(scope) ? 'cg' : 'bu'}.${kind}`;
  if (role === 'hod' && kind === 'lock') return 'hod.move';
  return `${role}.${kind}`;
}
