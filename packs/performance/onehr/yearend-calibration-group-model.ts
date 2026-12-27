/**
 * Year-End slice 2 — pure rules for BU calibration groups, the Group Chief's group and the blend (the split).
 *
 * Mirrors OneHR app.py at cc994df2 (Chris 7 Dec 2026: "everything follows our setting in OneHR"); each rule cites its line.
 * Held to OneHR's Python by scripts/onehr-parity/yearend_2.py and test/onehr-yearend-2.test.ts.
 */
import { BU_GROUP_PREFIX } from './yearend-permissions';

/** GROUP_MODES (L105265): how a Group Chief group's two calls combine. */
export const GROUP_MODES = ['replace', 'after', 'blend'] as const;
export type GroupModeName = (typeof GROUP_MODES)[number];
export interface GroupMode { mode: GroupModeName; bg: number; chief: number; nobgceo?: true }
/** BU_KEEP_SELF_LOCKED_BEFORE (L11467): a group locked on both axes before this keeps its calibrator in their own group. UTC. */
export const BU_KEEP_SELF_LOCKED_BEFORE = '2026-11-23 10:00:00';
/** CALIB_NOBGCEO_KEY (L105324). */
export const calibNobgceoKey = (gid: number) => `calib_group_nobgceo:${gid}`;
export const calibGroupModeKey = (gid: number) => `calib_group_mode:${gid}`;

/** Python int(): whole decimal text only (a sign allowed, spaces trimmed); null when Python would raise ValueError. */
export function pyIntText(v: unknown): number | null {
  if (typeof v === 'number') return Number.isInteger(v) ? v : Math.trunc(v);
  if (typeof v !== 'string' || !/^\s*[+-]?\d+\s*$/.test(v)) return null;
  return Number.parseInt(v, 10);
}

/** calib_group_mode (L105290): the stored JSON, default "after" (the Group Chief comes after the BG CEO); bg clamped to 0..100. */
export function calibGroupMode(stored: string | null | undefined): GroupMode {
  let m: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(stored || '{}');
    m = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch { m = {}; }
  const mode = (GROUP_MODES as readonly unknown[]).includes(m.mode) ? (m.mode as GroupModeName) : 'after';
  const raw = m.bg === undefined ? 50 : pyIntText(typeof m.bg === 'number' ? m.bg : String(m.bg));
  const bg = raw === null ? 50 : Math.max(0, Math.min(100, raw));
  return { mode, bg, chief: 100 - bg };
}
/** calib_group_mode_word (L105305). */
export function calibGroupModeWord(m: GroupMode): string {
  if (m.mode === 'blend') return `Both count, BG CEO ${m.bg} : Group Chief ${m.chief}`;
  return { replace: 'Replaces the BG CEO', after: 'After the BG CEO', blend: 'Both count' }[m.mode];
}
/** gc_chief_share (L107094): the Group Chief's share of 100; Replaces / After the BG CEO = 100 (the BG CEO reads only). */
export function gcChiefShare(m: GroupMode): number {
  return m.mode === 'replace' || m.mode === 'after' ? 100 : m.chief;
}
/**
 * calib_group_mode_for (L105363): THE person-level mode. Only a blend changes: with the group's "No BG CEO" tick on and this
 * person having no BG CEO for calibration (calib_has_no_bgceo, L105339) it is Replaces (100 : 0).
 */
export function calibGroupModeFor(gid: number | null, m: GroupMode, nobgceoOn: boolean, noBgceo: boolean): GroupMode {
  if (!gid || m.mode !== 'blend' || !nobgceoOn || !noBgceo) return m;
  return { mode: 'replace', bg: 0, chief: 100, nobgceo: true };
}
/** calib_has_no_bgceo (L105339): nobody but the person holds an active BG CEO seat for their calibration business group. */
export function calibHasNoBgceo(seatsByBg: ReadonlyMap<string, ReadonlySet<number>>, bg: string, personId: number | null): boolean {
  const s = seatsByBg.get((bg || '').trim());
  if (!s) return true;
  return [...s].every((x) => x === personId);
}
/** calib_group_mode_words (L105384): the mode words, plus the count the tick moves to 100 : 0. */
export function calibGroupModeWords(m: GroupMode, n: number): string {
  return calibGroupModeWord(m) + (n ? ` · 100 : 0 for ${n} with no BG CEO` : '');
}

export type Suggest = [band: string | null, tie: string | null, why: string];
/** calib_suggest (L105470): replace / after = the Group Chief's call, else the BG CEO's; blend = places weighted and rounded, halfway is a tie. */
export function calibSuggest(bgBand: string | null, chiefBand: string | null, m: GroupMode, order: readonly string[]): Suggest {
  if (!chiefBand) return [bgBand, null, "only the BG CEO's call is in"];
  if (!bgBand || m.mode === 'replace' || m.mode === 'after') return [chiefBand, null, `the Group Chief's call${bgBand ? '' : ' (no BG CEO call)'}`];
  if (bgBand === chiefBand) return [bgBand, null, 'both calls agree'];
  const a = order.indexOf(bgBand);
  const b = order.indexOf(chiefBand);
  if (a < 0 || b < 0) throw new Error('ValueError: band not in order');
  const x = (a * m.bg + b * m.chief) / 100;
  const lo = Math.floor(x);
  if (Math.abs(x - lo - 0.5) < 1e-9) return [null, `${order[lo]} or ${order[lo + 1]}`, 'halfway between the two calls'];
  return [order[Math.round(x)] ?? null, null, 'the blend of the two calls']; // a tie is caught above, so no half reaches round()
}

/** The split's validation in admin_pm_calibration_groups' set_mode (L107206): [mode, bg weight] or an error. */
export type SetModeResult = { ok: true; mode: GroupModeName; bg: number } | { ok: false; error: string } | { ok: false; abort: 400 };
export function setModeFromForm(form: Readonly<Record<string, string | undefined>>): SetModeResult {
  let mode: GroupModeName;
  let bgW: number;
  if ('chief_share' in form) {
    const sh = pyIntText(form.chief_share || '100') ?? -1;
    if (!(sh >= 1 && sh <= 100)) return { ok: false, error: "The Group Chief's share is between 1 and 100 (the BG CEO has the rest)." };
    [mode, bgW] = sh === 100 ? ['replace', 50] : ['blend', 100 - sh];
  } else {
    if (!(GROUP_MODES as readonly (string | undefined)[]).includes(form.mode)) return { ok: false, abort: 400 };
    mode = form.mode as GroupModeName;
    bgW = pyIntText(form.bg_weight || '50') ?? -1;
  }
  if (mode === 'blend' && !(bgW > 0 && bgW < 100)) return { ok: false, error: "A blend needs the BG CEO's share between 1 and 99 (the Group Chief has the rest)." };
  return { ok: true, mode, bg: mode === 'blend' ? bgW : 50 };
}

/** _seat_scope_error (L128207): None when this admin may give or take the seat. Group Chief: the super admin only. */
export interface SeatActor { isSuper: boolean; isSubAdmin: boolean; hasTick: boolean; canAccessBg: boolean; canAccessUnit: boolean }
export function seatScopeError(a: SeatActor, kind: string, label: string, clear = false, hasCompany = false): string | null {
  if (a.isSuper) return null;
  if (kind === 'gc') return 'Only the super admin can assign Group Chiefs.';
  if (!a.hasTick) return `Your admin role doesn't include ${clear ? 'taking a CEO seat away' : 'appointing a BU or BG CEO'}.`;
  if (kind === 'buceo' && a.isSubAdmin) return 'Only the super admin or the business group\'s admin can assign a BU CEO.';
  if (kind === 'bgceo') {
    if (a.isSubAdmin) return 'Only the super admin or the business group\'s admin can assign its BG CEO.';
    return a.canAccessBg ? null : `${label} is outside the data you manage.`;
  }
  if (hasCompany && a.canAccessUnit) return null;
  return `${label} is outside the data you manage.`;
}

/** The "Ready for you" notice kinds (L7252: hod, buceo, cg). A Group Chief gets none (OneHR CLAUDE.md, Chris 3 Nov). */
export const READY_NOTICE_KINDS = ['hod', 'buceo', 'cg'] as const;
export const groupScopeKey = (id: number) => `${BU_GROUP_PREFIX}${id}`;
