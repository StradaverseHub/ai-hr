// A Grade H staff member's own page: where they are, what they may type, and the fixed answers. Pure: no database.
import { MAX_PCT } from './gradeh-appraisal-model';
import { GRADEH_BU_RATED_SCALES, gradehCountedPct, gradehWeightedAchievement } from './gradeh-model';

export type SelfLine = {
  id: string; kpiName: string; weight: number; groupScale: string; shared: boolean; buPct: number | null; buRating: number | null;
  targetText: string | null; multiple: number | null; staffPct: number | null;
  /** Present only once the line manager has submitted. */
  lmPct?: number | null; lmRating?: number | null; lmReason?: string | null;
};
export type SelfResult = {
  perfValue: number | null; perfRating: number | null; perfBand: string | null; potBand: string | null; yes: number;
  ratings: Record<string, number>; achievements: string | null; strengths: string | null; development: string | null;
};
export type SelfStored = {
  route: 'A' | 'B'; lines: SelfLine[]; note: string | null; sentAt: string | null; submittedAt: string | null;
  result: SelfResult | null;
  /** The final bands, once their unit is released. */
  final: { perf: string; pot: string } | null; acknowledgedAt: string | null; talkedOn: string | null;
};
export type SelfStep = 'kpi' | 'wait' | 'ack' | 'done';
export type AckKind = 'self' | 'person' | 'deemed';

export function selfStep(s: SelfStored, deemed: boolean): { step: SelfStep; kind: AckKind | null } {
  if (s.submittedAt) {
    const kind = s.acknowledgedAt ? 'self' : s.talkedOn ? 'person' : deemed ? 'deemed' : null;
    return { step: kind ? 'done' : 'ack', kind };
  }
  return { step: s.route === 'A' && !s.sentAt ? 'kpi' : 'wait', kind: null };
}

/** "96", "96.5", "96,5" or "96%"; blank is null. */
export function achievementIn(raw: string, kpiName: string): number | null {
  const text = raw.trim().replaceAll(',', '.').replace(/%$/, '').trim();
  if (!text) return null;
  const value = /^\d{1,4}(\.\d{1,2})?$/.test(text) ? Number(text) : NaN;
  if (!(value <= MAX_PCT)) throw new Error(`${kpiName}: enter a number from 0 to ${MAX_PCT}, with at most 2 decimals.`);
  return value;
}

/** What is typed over what is stored. A line that is not theirs, or one Group People fill, refuses the whole request. */
export function mergeLines(lines: readonly SelfLine[], typed: Readonly<Record<string, string>>): SelfLine[] {
  const own = new Map(lines.map((l) => [l.id, l]));
  const ids = Object.keys(typed);
  if (ids.some((id) => !own.has(id))) throw new Error('Not found.');
  const shared = ids.map((id) => own.get(id)).find((l) => l?.shared);
  if (shared) throw new Error(`Group People fill in ${shared.kpiName}.`);
  return lines.map((l) => {
    const raw = typed[l.id];
    return raw === undefined ? l : { ...l, staffPct: achievementIn(raw, l.kpiName) };
  });
}

const counted = (l: SelfLine) => gradehCountedPct({ groupScale: l.groupScale, multiple: l.multiple }, l.staffPct);
export function countedAs(l: SelfLine): number | null {
  if (l.shared || l.staffPct === null) return null;
  const value = Number(counted(l));
  return value === l.staffPct ? null : value;
}

export type SelfWeighted = { value: number } | { waiting: 'own' | 'shared' | 'rated' | 'weights' };
/** The weighted achievement, or why there is none yet. Never a partial total. */
export function selfWeighted(lines: readonly SelfLine[]): SelfWeighted {
  const rated = (l: SelfLine) => l.shared && GRADEH_BU_RATED_SCALES.includes(l.groupScale);
  if (lines.some((l) => l.shared && (rated(l) ? l.buRating : l.buPct) === null)) return { waiting: 'shared' };
  if (lines.some(rated)) return { waiting: 'rated' };
  if (lines.some((l) => !l.shared && l.staffPct === null)) return { waiting: 'own' };
  try {
    return { value: gradehWeightedAchievement(lines.map((l) => [l.weight, l.shared ? l.buPct : counted(l)])) };
  } catch {
    return { waiting: 'weights' };
  }
}

export function sendCheck(lines: readonly SelfLine[]): void {
  const blank = lines.filter((l) => !l.shared && l.staffPct === null).map((l) => l.kpiName);
  if (blank.length) throw new Error(`Fill in every KPI first: ${blank.join(', ')}.`);
  try {
    gradehWeightedAchievement(lines.map((l) => [l.weight, l.shared ? 0 : l.staffPct]));
  } catch {
    throw new Error('The KPI weights do not add up to 100. Tell your line manager.');
  }
}

// ---- the fixed questions, loaded from the database; no model reads or answers them
export type HelpItem = { id: string; question: string; answer: string; steps: readonly string[]; keywords: readonly string[] };
export function helpItems(text: Readonly<Record<string, string>>): HelpItem[] {
  const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  return Object.keys(text).flatMap((key) => {
    const id = /^question\.([a-z_]+)\.text$/.exec(key)?.[1];
    const question = text[key], answer = id && text[`question.${id}.answer`];
    return id && question && answer
      ? [{ id, question, answer, steps: list(text[`question.${id}.steps`]), keywords: list(text[`question.${id}.keywords`]) }] : [];
  });
}
/** The page of someone rated on paper has its own questions; neither page answers the other's. */
export const helpOn = (items: readonly HelpItem[], page: 'form' | 'offline'): HelpItem[] =>
  items.filter((x) => (page === 'offline' ? x.steps.includes('offline') : x.steps.some((s) => s !== 'offline')));
/** This step's own question first, then its keywords, then the exact words of another step's question. */
export function helpFor(items: readonly HelpItem[], step: SelfStep | 'offline', message: string): HelpItem | null {
  const bare = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[ ?.!]+$/, '');
  const said = bare(message.slice(0, 300)), here = items.filter((x) => x.steps.includes(step));
  if (!said) return null;
  return here.find((x) => bare(x.question) === said) ?? here.find((x) => x.keywords.some((k) => said.includes(k)))
    ?? items.find((x) => bare(x.question) === said) ?? null;
}
