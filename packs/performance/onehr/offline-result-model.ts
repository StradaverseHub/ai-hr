/** Results rated on paper (offline results), Grade H: what a band, a remark and a person must be. Pure; both doors use it. */
import { MAX_WORDS } from './gradeh-appraisal-model';
import { GRADEH_PERF_BANDS, GRADEH_POT_BANDS, gradehTalentLabel } from './gradeh-model';
import { isGradeH } from './gradeh-people-model';
import { storedTextRefusal } from './source-screen';

export const OFFLINE_SUPER_ONLY = 'Only the super admin records an offline result.';
export const OFFLINE_TAKE_BACK_SUPER_ONLY = 'Only the super admin can take back an offline result.';
export const OFFLINE_NOT_CURRENT = 'That offline result isn’t current any more: look again.';
export const OFFLINE_CHANGED = 'Their offline result changed just now: look again.';

const PERF_WORDS: Readonly<Record<string, string>> = {
  unacceptable: 'UA', 'below expectation': 'BE', 'below expectations': 'BE', 'meet expectation': 'ME', 'meet expectations': 'ME',
  'meets expectation': 'ME', 'meets expectations': 'ME', 'above expectation': 'AE', 'above expectations': 'AE', outstanding: 'OU',
};
const squash = (raw: string): string => raw.trim().replace(/\s+/g, ' ');

/** UA, BE, ME, AE or OU from the band itself, a rating of 1 to 5, or its words; null when it is none of them. */
export function offlinePerfBand(raw: string): string | null {
  const t = squash(raw);
  const code = t.toUpperCase();
  if ((GRADEH_PERF_BANDS as readonly string[]).includes(code)) return code;
  if (/^[1-5](\.0+)?$/.test(t)) return GRADEH_PERF_BANDS[Number(t) - 1]!;
  return PERF_WORDS[t.toLowerCase()] ?? null;
}
export function offlinePotBand(raw: string): string | null {
  const t = squash(raw).toLowerCase();
  return t === 'medium' ? 'Mid' : GRADEH_POT_BANDS.find((b) => b.toLowerCase() === t) ?? null;
}

export interface OfflineCurrent {
  id: string; perf: string; pot: string; raterId: string | null; raterName: string | null; on: string | null; remark: string | null;
}
export interface OfflinePerson {
  employmentId: string; personId: string; eid: string; name: string; grade: string | null; left: boolean;
  /** On the list and following the appraisal; `held` is on it but kept out by the confirmation cut-off. */
  listed: boolean; held: boolean; released: boolean; current: OfflineCurrent | null;
}
export interface OfflineValues { perf: string; pot: string; raterId: string | null; on: string | null; remark: string | null }

/** Why this person can have no offline result, or null. */
export function offlinePersonRefusal(p: OfflinePerson, viewerPersonId: string | null): string | null {
  if (p.left) return 'Marked as left in OneHR.';
  if (!isGradeH(p.grade)) return `Not at grade H in OneHR (their grade is ${p.grade || 'blank'}).`;
  if (p.personId === viewerPersonId) return 'This is you: another super admin records your result.';
  if (p.listed) return 'On the Grade H list: they follow the Grade H appraisal; change it at HOD or BU CEO calibration.';
  if (p.released) return 'Their unit’s Grade H results are released, so an offline rating can’t be added or changed for them.';
  return null;
}

/** Why this person's offline result can't be taken back, or null. Someone who has left, or changed grade, can still be. */
export function offlineTakeBackRefusal(p: OfflinePerson, viewerPersonId: string | null): string | null {
  if (p.personId === viewerPersonId) return 'This is you: another super admin takes back your result.';
  if (p.released) return 'Their unit’s Grade H results are released, so this offline rating stays as it is. Nothing was changed.';
  return null;
}

/** Why these bands, or the talent status typed beside them, can't be taken; null when they can. */
export function offlineBandRefusal(perfRaw: string, potRaw: string, talentRaw = ''): string | null {
  const perf = offlinePerfBand(perfRaw), pot = offlinePotBand(potRaw), talent = squash(talentRaw);
  if (!perf) return `A performance band OneHR can’t read (${squash(perfRaw) || 'blank'}).`;
  if (!pot) return `A potential band OneHR can’t read (${squash(potRaw) || 'blank'}).`;
  const label = gradehTalentLabel(perf, pot);
  if (talent && talent.toLowerCase() !== label.toLowerCase()) return `Talent status doesn’t match the bands (${perf} · ${pot} is ${label}).`;
  return null;
}
export const offlineDayRefusal = (day: string | null, today: string): string | null =>
  day && day > today ? 'The rating date is in the future.' : null;

export function offlineRemarkRefusal(raw: string): string | null {
  const words = squash(raw);
  if (!words) return null;
  const n = words.split(' ').length;
  if (n > MAX_WORDS || words.length > 5000) return `The remark is over ${MAX_WORDS} words (it is ${n}).`;
  return storedTextRefusal(words) ? 'The remark reads like an instruction rather than a remark: the text screen refused it.' : null;
}
export const offlineRemark = (raw: string): string | null => squash(raw) || null;

export const offlineSame = (now: OfflineCurrent, v: OfflineValues): boolean =>
  now.perf === v.perf && now.pot === v.pot && now.raterId === v.raterId && now.on === v.on && now.remark === v.remark;
export const offlineWords = (v: { perf: string; pot: string }): string => `${v.perf} · ${v.pot} (${gradehTalentLabel(v.perf, v.pot)})`;
