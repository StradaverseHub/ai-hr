/** One KPI line on or off one person's card, by hand (OneHR `_admin_kpi_check`, `_kpe_method_unit`, `admin_person_kpi`,
 * `_bu_add_refusal`, `_bu_remove_refusal`): one rule, read by the card's list and the writer. No database here. */
import { totalOf } from './bu-kpi-carry-model';
import { scaleError } from './kpi-scale';
import { KPI_UNITS } from './kpi-unit-model';
import { completeScoring, type KPI, type Scoring } from './model';

export const KPI_FOCUS_MAX = 60;
export const KPI_FIND_LIMIT = 50;
const tidy = (s: string) => s.split(/\s+/u).filter(Boolean).join(' ');
const same = (a: string, b: string) => tidy(a).toLowerCase() === tidy(b).toLowerCase();
/** The KPI, then what this line is about when the same KPI is held more than once. */
export const kpiLineName = (base: string, focus: string) => (tidy(focus) ? `${tidy(base)} · ${tidy(focus)}` : tidy(base));

export type LibraryPick = { title: string; unit: string };
export type NewLine = { focus: string; weight: number; unit: string; scoring: Scoring };

/** Why this library KPI cannot go on with these figures, or null. */
export function kpiAddProblem(kpis: readonly Pick<KPI, 'title'>[], pick: LibraryPick, line: NewLine, person: string): string | null {
  if (tidy(line.focus).length > KPI_FOCUS_MAX) return `Keep the Focus to a few words (${KPI_FOCUS_MAX} characters at most).`;
  const name = kpiLineName(pick.title, line.focus), s = line.scoring;
  if (!line.unit && pick.unit) return "Pick the unit from the list: a KPI that has one can't be left without.";
  if (line.unit && line.unit !== pick.unit && !KPI_UNITS.includes(line.unit)) return `'${line.unit}' isn't a standard unit: pick the unit from the list.`;
  if (!Number.isFinite(line.weight) || Math.round(line.weight * 100) <= 0) return `'${name}' Weightage must be a positive number.`;
  if (line.weight > 100) return `'${name}' Weightage can't be more than 100%.`;
  if (s.mechanism === 'A') {
    if (s.rates.some((r) => r === null)) return `'${name}' needs Rate 1-5.`;
    if (line.unit === 'Rating' && s.rates.some((r, i) => r !== (s.method === 'more' ? i + 1 : 5 - i))) return `'${name}' is measured as a Rating, so its rates are 1 to 5.`;
  } else {
    if (s.threshold === null || s.target === null) return `'${name}' needs a Threshold and a Target.`;
    if (s.variant === 'excellence' && s.excellence === null) return `'${name}' needs an Excellence figure.`;
  }
  const scale = scaleError(s, name);
  if (scale) return scale;
  try { completeScoring(s); } catch { return `Check the figures for '${name}'.`; }
  return kpis.some((k) => same(k.title, name)) ? `${person} already has a KPI called '${name}'.` : null;
}

export const kpiModerated = (k: KPI) => k.locked || k.approvedActual !== null || !!k.moderationRemark || !!k.approvalChain?.some((a) => a.at);

/** Why a person's own line cannot come off, or null. */
export function kpiOffProblem(k: KPI): string | null {
  if (k.hrOwned) return `Group People filled in '${k.title}' for the unit, so it is final.`;
  return kpiModerated(k) ? `'${k.title}' has been moderated, so it is locked. Reopen it with its moderator first.` : null;
}

export type UnitSetup = { id: string; carriers: string; weightMode: string; people: readonly string[] };
export const EARLY_YEAR_UNIT = 'In an Early Year, who carries a BU KPI is set on BU KPI setup.';

/** Why this person cannot be put on their unit's KPI at this weight, or null. No weight = asked before one is typed. */
export function unitOnProblem(setup: UnitSetup, kpis: readonly KPI[], title: string, weight: number | null): string | null {
  if (setup.carriers !== 'holders' || setup.weightMode !== 'own') return 'It goes on by department, grade or a pick, or at one weight, so it is set on BU KPI setup.';
  if (kpis.some((k) => k.buKpiId === setup.id || same(k.title, title))) return 'They already carry it.';
  const total = totalOf([...kpis]);
  if (total >= 10000) return 'Their KPIs already add up to 100%. Lower a weight first.';
  if (weight === null) return null;
  if (!Number.isFinite(weight) || Math.round(weight * 100) <= 0) return 'Give their weight.';
  return total + Math.round(weight * 100) > 10000 ? `Their KPIs hold ${total / 100}%, so at most ${(10000 - total) / 100}% more.` : null;
}

/** Why this person cannot be taken off their unit's KPI, or null. `acted` = someone has acted on the line. */
export function unitOffProblem(setup: UnitSetup | undefined, code: string | null, linked: number, acted: boolean): string | null {
  if (!setup) return 'That line is not on a BU KPI of their unit.';
  if (setup.carriers !== 'holders') return 'It goes on by department, grade or a pick, so taking someone off is set on BU KPI setup.';
  if (acted) return 'Their line has a result, a check-in or a moderation, so it stays.';
  return linked <= 1 || !setup.people.some((c) => c !== code) ? "They're the only one who carries it: take the KPI off on BU KPI setup." : null;
}
