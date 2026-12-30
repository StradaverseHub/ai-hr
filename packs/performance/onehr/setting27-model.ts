/**
 * The one-way KPI setting round (live OneHR's 2027 flow): the line manager sets each person's KPIs and presses Done; the
 * person has no step and reads them once they are final. Pure rules only.
 */
import { scaleError } from './kpi-scale';
import { settingNumbersComplete } from './setting-default-model';
import type { KPI } from './model';

/** A KPI's figure as a reader sees it: a dash where the line has none. */
export const kpiFigure = (n: number | null, unit: string) => n === null ? '—' : unit === '%' ? `${n}%` : `${n} ${unit}`.trim();

export const ONE_WAY_REFUSAL = 'Your line manager sets your KPIs, so there is nothing for you to change here.';
export const ONE_WAY_FINAL = 'These KPIs are final.';

/** What still stops the KPIs being set, one line each. Empty means they may be marked done. */
export function kpisSetProblems(kpis: readonly KPI[]): string[] {
  if (!kpis.length) return ['Add at least one KPI first.'];
  const out: string[] = [];
  const total = kpis.reduce((sum, k) => sum + k.weightBp, 0);
  if (total !== 10000) out.push(`Weightages must total exactly 100% — these total ${total / 100}%.`);
  for (const k of kpis) {
    if (!k.weightBp) out.push(`'${k.title}' has no weight yet.`);
    if (!settingNumbersComplete(k.scoring)) out.push(`'${k.title}' is missing ${k.scoring.mechanism === 'A' ? 'its Rate 1–5 thresholds' : 'its Threshold, Target or Excellence value'}.`);
    else { const wrong = scaleError(k.scoring, k.title); if (wrong) out.push(wrong); }
    if (k.mid) {
      if (!settingNumbersComplete(k.mid)) out.push(`'${k.title}' has Mid-Year figures that are not all filled in.`);
      else { const wrong = scaleError(k.mid, `${k.title} (Mid-Year)`); if (wrong) out.push(wrong); }
    }
  }
  return out;
}

export const settingDone = (kpis: readonly KPI[]) => kpis.length > 0 && kpis.every(k => k.setting === 'approved');

/** What Check KPIs looked at. Any later change to a line gives another value, so the check is void without a writer having to say so. */
export function kpiFingerprint(kpis: readonly KPI[]): string {
  const text = JSON.stringify(kpis.map(k => [k.id, k.title, k.description, k.unit, k.weightBp, k.scoring, k.mid ?? null]));
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${text.length.toString(36)}-${hash.toString(36)}`;
}

export function kpisChecked(kpis: readonly KPI[]): boolean {
  const now = kpiFingerprint(kpis);
  return kpis.length > 0 && kpis.every(k => k.checked === now);
}

export type SettingState = 'to_set' | 'kpis_set' | 'done';
export const settingState = (kpis: readonly KPI[]): SettingState => settingDone(kpis) ? 'done' : kpisChecked(kpis) ? 'kpis_set' : 'to_set';

export const SETTING_REMARK_WORDS = 300;
export const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
