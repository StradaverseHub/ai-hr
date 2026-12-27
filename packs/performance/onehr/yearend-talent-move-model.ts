/**
 * Year-End slice 1 — pure rules for moving a band in the Talent Box and the super admin's band remark.
 *
 * Mirrors OneHR app.py at cc994df2 (Chris 7 Dec 2026, "Yes, everything follows our setting in OneHR"). Every constant
 * and message is OneHR's own, word for word; each cites its line. Held to OneHR's Python by
 * scripts/onehr-parity/yearend_1.py and test/onehr-yearend-1.test.ts.
 */

/** PM_BAND_ORDER (L40585). */
export const PM_BAND_ORDER = ['UA', 'BE', 'ME', 'AE', 'OU'] as const;
/** TALENT_POTENTIAL_ORDER (L40859). */
export const TALENT_POTENTIAL_ORDER = ['Low', 'Mid', 'High'] as const;
/** _CALIB_AXIS_TIERS (L31057): the tiers that move a band before every KPI line is final. */
export const CALIB_AXIS_TIERS = ['hod', 'buceo'] as const;
/** CALIB_REMARK_MAX_CHARS (L17554), _REVIEW_REMARK_MAX_WORDS (L66576), SUPER_BAND_REMARK_MAX (L46458). */
export const CALIB_REMARK_MAX_CHARS = 1000;
export const REVIEW_REMARK_MAX_WORDS = 300;
export const SUPER_BAND_REMARK_MAX = 1000;

/** TALENT_BOX_CATEGORIES (L40861), read by talent_category (L41022). Keyed `${perf}|${pot}`. */
const TALENT_BOX_CATEGORIES: Readonly<Record<string, string>> = {
  'UA|High': 'PIP/Improvement', 'UA|Mid': 'PIP/Improvement', 'UA|Low': 'PIP/Improvement',
  'BE|High': 'Solid Core', 'BE|Mid': 'PIP/Improvement', 'BE|Low': 'PIP/Improvement',
  'ME|High': 'Star', 'ME|Mid': 'Solid Core', 'ME|Low': 'Solid Core',
  'AE|High': 'Super Star', 'AE|Mid': 'Star', 'AE|Low': 'Solid Core',
  'OU|High': 'Super Star', 'OU|Mid': 'Star', 'OU|Low': 'Solid Core',
};
/** talent_category (L41022): the Talent Box category for a pair; null when either band is missing or unknown. */
export function talentCategory(perf: string | null | undefined, pot: string | null | undefined): string | null {
  if (!perf || !pot) return null;
  return TALENT_BOX_CATEGORIES[`${perf}|${pot}`] ?? null;
}

// ---- messages (OneHR's words) ----
export const STORE_TEXT_REFUSAL = "Part of that reads like an instruction to the AI rather than a note, so it wasn't saved. Please reword it."; // L67476
export const GP_ROW_REMARK_MSG = 'Group People set this band: give a remark to move it.'; // L30814
export const LOCKED_MSG = 'This calibration is locked.'; // _talent_box_apply L108375
export const NOT_IN_SCOPE_MSG = "That person isn't in this scope.";
export const CHOOSE_PERF_MSG = 'Choose a performance band.';
export const CHOOSE_POT_MSG = 'Choose a potential band.';
export const NOTHING_MSG = 'Nothing to change.';
export const NO_CHANGE_MSG = 'No change.';
/** GC_READS_ONLY_MSG (L107100), "%s … (%s)". */
export function gcReadsOnlyMsg(name: string, chief: string): string {
  return `${name} is calibrated by their Group Chief (${chief}): you see their band, and the group's split gives the whole call to the Group Chief.`;
}

/** _calib_self_msg (L17534): every band-moving path refuses a self-move with this. */
export function calibSelfMsg(tier: string): string {
  if (tier === 'hod') return "You can't review your own band -- your BU CEO does that.";
  if (tier === 'chair') return "You can't place yourself: your own band isn't in your Talent Box.";
  return `You can't calibrate your own band -- ${tier === 'buceo' ? 'your BG CEO' : 'the tier above you'} does that.`;
}

/** Python str.split() word count. */
function pyWords(t: string): string[] {
  return t.split(/\s+/).filter(Boolean);
}

/**
 * _calib_remark_over (L17557): the BU CEO tiers count characters (code points, as Python len), every other tier words.
 */
export function calibRemarkOver(tier: string, text: string | null | undefined): string | null {
  const t = (text ?? '').trim();
  if (tier === 'buceo' || tier === 'bugrp') {
    const n = [...t].length;
    return n > CALIB_REMARK_MAX_CHARS
      ? `That remark is ${n} characters, over the 1,000 limit (about 100 words). Shorten it and try again.` : null;
  }
  const n = pyWords(t).length;
  return n > REVIEW_REMARK_MAX_WORDS ? `That remark is ${n} words, over the 300-word limit. Shorten it and try again.` : null;
}

/** is_super (L11231): an admin with no business-group restriction. */
export function isSuper(u: { role?: string | null; admin_bg?: string | null } | null | undefined): boolean {
  return !!u && u.role === 'admin' && !u.admin_bg;
}

// ---- the super admin's band remark (L46267 .. L46576) ----
const ALL = null;
/** SUPER_BAND_ENDPOINTS (L46505): endpoint → the actions that move a band (null = every action). */
export const SUPER_BAND_ENDPOINTS: Readonly<Record<string, ReadonlySet<string> | null>> = (() => {
  const m: Record<string, ReadonlySet<string> | null> = {
    pm_calibration_override: ALL, pm_calibration_override_clear: ALL, admin_person_final_band: ALL,
    pm_calibration_group_lock_people: ALL,
    calibration_bugroup_lock: ALL, calibration_bugroup_unlock: ALL, calibration_bugroup_reset: ALL,
    admin_tb_round_actual: ALL, admin_tb_round_open: ALL, admin_tb_round_lock: ALL, tb_round_apply: ALL,
    admin_tb_r1_revert: ALL, admin_tb_lock_for_bgceo: ALL,
    admin_gradeh_final: ALL, admin_gradeh_tbox_move: ALL, admin_gradeh_tbox_lock: ALL, admin_gradeh_unlock: ALL,
    admin_person_split_year: ALL, admin_person_split_year_remove: ALL, admin_gradeh_person_confirm: ALL,
    admin_gradeh_offline_change: ALL, admin_gradeh_offline_take_back: ALL,
    admin_calib_offline_change: ALL, admin_calib_offline_take_back: ALL, admin_calib_offline_set: ALL,
    admin_final_bands: new Set(['decide', 'accept_agreed', 'clear', 'reopen']),
    admin_pm_calibration_groups: new Set(['set_mode', 'set_nobgceo', 'unlock']),
    admin_performance_config: new Set(['set_mechanism', 'set_bands', 'set_five', 'rule_save', 'rule_remove']),
    admin_settings: new Set(['cycle_cutoffs', 'thresholds', 'band_weights', 'extremes', 'rules', 'tb_limits', 'points_360', 'points_tc']),
    admin_bu_kpis: new Set(['bring_held', 'save_kpi_late']),
    admin_performance_bu_fill: new Set(['apply_calibrated']),
    admin_gradeh_settings: new Set(['perf_cuts', 'pot', 'points']),
    admin_person_kpi: new Set(['conf_rate']),
  };
  for (const t of ['hod', 'buceo', 'bgceo', 'group']) for (const a of ['adjust', 'reset', 'lock', 'unlock']) m[`pm_calibration_${t}_${a}`] = ALL;
  for (const t of ['hod', 'company', 'bg']) for (const a of ['adjust', 'reset', 'lock', 'unlock']) m[`calibration_${t}_${a}`] = ALL;
  for (const t of ['buceo', 'bgceo', 'group']) for (const a of ['move', 'lock']) m[`talent_box_${t}_${a}`] = ALL;
  return m;
})();
/** SUPER_BAND_DEFAULT_ACTION (L46557). */
export const SUPER_BAND_DEFAULT_ACTION: Readonly<Record<string, string>> = { admin_performance_config: 'set_mechanism', admin_settings: 'thresholds' };
/** TB_ROUND_REMARK_ENDPOINTS (L46559): an empty remark takes the open round's remark. */
export const TB_ROUND_REMARK_ENDPOINTS: ReadonlySet<string> = new Set(['talent_box_bgceo_move', 'talent_box_bgceo_lock', 'admin_tb_round_lock', 'tb_round_apply']);
/** GRADEH_PATHS (L172207): with Grade H off these paths skip the gate. */
export const GRADEH_PATHS = ['/my-appraisal', '/review/gradeh', '/calibration/gradeh', '/admin/gradeh'] as const;

/** _super_band_action (L46563). */
export function superBandAction(endpoint: string, form: Readonly<Record<string, string | undefined>>): boolean {
  if (!(endpoint in SUPER_BAND_ENDPOINTS)) return false;
  const acts = SUPER_BAND_ENDPOINTS[endpoint];
  return acts === null || acts.has(form.action || SUPER_BAND_DEFAULT_ACTION[endpoint] || '');
}

/**
 * _super_band_remark (L46461): whitespace-normalised remark, or [null, error]. `storedTextRefusal` is the store-text
 * screen (`stored_text_refusal(remark, "manager")`).
 */
export function superBandRemark(
  raw: string | null | undefined, storedTextRefusal: (t: string, who: string) => unknown,
): [string | null, string | null] {
  const remark = pyWords(raw ?? '').join(' ');
  if (!remark) return [null, "Write your remark first: a change to someone's final band needs one, and it goes in the audit trail."];
  if ([...remark].length > SUPER_BAND_REMARK_MAX) return [null, `Keep the remark under ${SUPER_BAND_REMARK_MAX} characters.`];
  if (storedTextRefusal(remark, 'manager')) return [null, 'Reword the remark: it reads like an instruction rather than a reason.'];
  return [remark, null];
}

/** _with_super_remark (L46576): appends the super admin's remark to an audit line unless it is already there. */
export function withSuperRemark(detail: string | null, remark: string | null): string | null {
  if (!remark || (detail && detail.includes(remark))) return detail;
  return detail ? `${detail} · remark: ${remark}` : `remark: ${remark}`;
}

/** Python int() on a form string: optional sign, digits (underscores between digits), surrounding whitespace. */
export function pyInt(v: unknown): number | null {
  if (typeof v === 'number' && Number.isInteger(v)) return v;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!/^[+-]?\d+(_\d+)*$/.test(s)) return null;
  return parseInt(s.replace(/_/g, ''), 10);
}

// ---- Group People (GP) rows ----
/** _gp_remark_is_new (L30872): a non-empty remark that differs from the row's stored one. */
export function gpRemarkIsNew(remark: string | null | undefined, row: { justification?: string | null } | null): boolean {
  const r = (remark ?? '').trim();
  return !!r && r !== ((row ? row.justification : '') ?? '').trim();
}

/** Python json.dumps (default separators, ensure_ascii) for a flat object of strings, ints and nulls. */
export function pyJsonDumps(obj: Readonly<Record<string, string | number | null | undefined>>): string {
  const esc = (s: string) => JSON.stringify(s).replace(/[^\x20-\x7e]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `{${Object.entries(obj).map(([k, v]) => `${esc(k)}: ${v == null ? 'null' : typeof v === 'number' ? String(v) : esc(v)}`).join(', ')}}`;
}

export interface GpPrevSource {
  adjusted_band: string | null; justification: string | null; adjusted_by: number | null;
  adjusted_at: string | null; pinned: string | null; gp_set: number | null; gp_prev: string | null;
}
/** _gp_prev_keep (L30923): the band a GP set replaced, kept so a revert can put it back. */
export function gpPrevKeep(existing: GpPrevSource, gp: boolean, gpSet: number | null): string | null {
  if (gp) {
    if (existing.gp_set === 1) return existing.gp_prev;
    return pyJsonDumps({
      adjusted_band: existing.adjusted_band, justification: existing.justification, adjusted_by: existing.adjusted_by,
      adjusted_at: existing.adjusted_at, pinned: existing.pinned,
    });
  }
  return gpSet === 1 ? existing.gp_prev : null;
}
