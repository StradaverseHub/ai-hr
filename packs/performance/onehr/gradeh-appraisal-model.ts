// The line manager's Grade H draft: what may be saved, what is still missing and where the draft stands.
// Words are the Python app's (app.py, the review/gradeh route and its save functions). Pure: no database, no clock.
import {
  GRADEH_ATTRIBUTES, GRADEH_STATEMENTS, gradehComputed, type GradehLine, type GradehPerson,
} from './gradeh-model';
import { storedTextRefusal } from './source-screen';

export const MAX_WORDS = 300;
export const ADDED_UP = 'That does not belong to this person\'s route.';

export interface DraftLine {
  id: string; kpiName: string; weight: number; groupScale: string; shared: boolean; buPct: number | null; buRating: number | null;
  targetText: string | null; multiple: number | null;
  staffPct: number | null; lmPct: number | null; lmRating: number | null; lmReason: string | null; checkedAt: string | null;
}
export interface DraftRecord {
  staffSubmittedAt: string | null; achievements: string | null; strengths: string | null; development: string | null;
  promo: 'no' | 'yes' | null; promoReason: string | null; conversationHeld: boolean; lmSubmittedAt: string | null; version: number;
}
export interface Draft {
  route: 'A' | 'B'; lines: DraftLine[]; ratings: Record<string, number>; answers: Record<string, 'yes' | 'not_yet'>; record: DraftRecord;
}

export const gradehLineInput = (l: Omit<DraftLine, 'id' | 'targetText' | 'lmReason' | 'checkedAt'>): GradehLine => ({
  kpiName: l.kpiName, weight: l.weight, groupScale: l.groupScale, multiple: l.multiple, buKpiId: l.shared ? 1 : null,
  buPct: l.buPct, buRating: l.buRating, staffPct: l.staffPct, lmPct: l.lmPct, lmRating: l.lmRating,
});

/** Every score from the stored answers, by the one set of rules. The page never sends one. */
export function draftScores(d: Draft, settings: Parameters<typeof gradehComputed>[1]) {
  const person: GradehPerson = { route: d.route, lines: d.lines.map(gradehLineInput), attributeRatings: d.ratings, answers: d.answers };
  return gradehComputed(person, settings);
}

const squash = (v: string) => v.split(/\s+/).filter(Boolean).join(' ');

/** One remark: whitespace collapsed, over the word limit or reading as an instruction is refused, never trimmed. */
export function remark(raw: string, name: string, required = false): string {
  const words = squash(raw);
  if (!words) {
    if (required) throw new Error(`Write the ${name} first.`);
    return '';
  }
  const count = words.split(' ').length;
  if (count > MAX_WORDS) throw new Error(`Keep the ${name} to ${MAX_WORDS} words or fewer (it is ${count}).`);
  if (storedTextRefusal(words)) throw new Error(`Reword the ${name}: it reads like an instruction rather than a remark.`);
  return words;
}

export function ratingsIn(sent: Readonly<Record<string, string | number>>): Array<[string, number]> {
  return Object.entries(sent).map(([key, v]) => {
    if (!GRADEH_ATTRIBUTES.includes(key)) throw new Error('That is not one of the 8 attributes.');
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 5) throw new Error('Pick a rating from 1 to 5.');
    return [key, n];
  });
}

export function answersIn(sent: Readonly<Record<string, string>>): Array<{ lp: number; stmt: number; answer: 'yes' | 'not_yet' }> {
  return Object.entries(sent).map(([key, answer]) => {
    const found = GRADEH_STATEMENTS.find(([lp, stmt]) => `${lp}.${stmt}` === key);
    if (!found || (answer !== 'yes' && answer !== 'not_yet')) throw new Error('Answer each statement Yes or Not yet.');
    return { lp: found[0], stmt: found[1], answer };
  });
}

export interface LineSent { pct?: string; rating?: string; reason?: string }
export interface LineSaved { lineId: string; lmPct: number | null; lmReason: string | null; lmRating: number | null }
export const MAX_PCT = 500;

/** One KPI line the manager checked. A blank figure takes the staff member's; a changed figure needs a reason. */
export function lineIn(line: DraftLine, sent: LineSent): LineSaved {
  if (line.shared) throw new Error(`${line.kpiName} is filled by Group People, so you can't change it.`);
  if (line.groupScale === 'OTHER') {
    const rating = Number(sent.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error(`Rate ${line.kpiName} from 1 to 5.`);
    return { lineId: line.id, lmPct: null, lmReason: null, lmRating: rating };
  }
  const typed = (sent.pct ?? '').trim().replace(/%$/, '').trim();
  let pct = line.staffPct;
  if (typed) {
    const n = Number(typed);
    if (!Number.isFinite(n) || n < 0 || n > MAX_PCT) throw new Error(`Enter a number from 0 to ${MAX_PCT} for ${line.kpiName}.`);
    pct = n;
  }
  if (pct === null) throw new Error(`Enter your figure for ${line.kpiName}: they have not entered one.`);
  const changed = line.staffPct === null || Math.abs(pct - line.staffPct) > 1e-9;
  const reason = squash(sent.reason ?? '');
  if (changed && line.staffPct !== null && !reason) {
    throw new Error(`Say why you changed ${line.kpiName}: their figure is ${line.staffPct}%.`);
  }
  return { lineId: line.id, lmPct: changed ? pct : null, lmReason: changed && reason ? remark(reason, 'reason') : null, lmRating: null };
}

export function draftProgress(d: Draft) {
  const checked = d.lines.filter((l) => l.shared
    || (l.checkedAt !== null && (l.groupScale === 'OTHER' ? l.lmRating !== null : l.lmPct !== null || l.staffPct !== null)));
  const r = d.record;
  return {
    attributes: [Object.keys(d.ratings).length, GRADEH_ATTRIBUTES.length] as const,
    kpis: [checked.length, d.lines.length] as const,
    statements: [Object.keys(d.answers).length, GRADEH_STATEMENTS.length] as const,
    comments: [[r.achievements, r.strengths, r.development].filter((v) => v?.trim()).length, 3] as const,
  };
}

const steps = (route: 'A' | 'B') => [route === 'A' ? 'kpis' : 'attributes', 'statements', 'comments'] as const;

/** "Before you submit", in the Python's order. Computed problems show only once nothing else is missing. */
export function draftBlockers(d: Draft, settings: Parameters<typeof gradehComputed>[1]): string[] {
  const p = draftProgress(d), out: string[] = [];
  if (d.route === 'B' && p.attributes[0] < p.attributes[1]) out.push(`Rate all 8 attributes (${p.attributes[0]} of 8 done)`);
  if (d.route === 'A' && (p.kpis[0] < p.kpis[1] || !p.kpis[1])) out.push(`Check every KPI line: ${p.kpis[0]} of ${p.kpis[1]} checked`);
  if (p.statements[0] < p.statements[1]) out.push(`Answer all 14 statements (${p.statements[0]} of 14 done)`);
  if (p.comments[0] < p.comments[1]) out.push(`Write all three comments (${p.comments[0]} of 3 done)`);
  if (d.record.promo === 'yes' && !d.record.promoReason?.trim()) out.push('Say why you nominate them');
  if (!d.record.conversationHeld) out.push('Tick that you have had the performance conversation');
  return out.length ? out : draftScores(d, settings).problems.map((x) => x.replace(/\.$/, ''));
}

export function draftStatus(d: Draft, ready: boolean, date: string | null = null): string {
  if (d.record.lmSubmittedAt) return 'Submitted';
  if (!ready) return `Waiting for their KPI achievement${date ? ` · ${date}` : ''}`;
  const p = draftProgress(d), r = d.record;
  const started = Object.keys(d.ratings).length > 0 || Object.keys(d.answers).length > 0 || p.comments[0] > 0 || d.lines.some((l) => l.checkedAt !== null);
  if (!started && !r.conversationHeld) return d.route === 'A' ? 'Achievement in · ready for you' : 'Ready for you';
  for (const step of steps(d.route)) {
    const [done, of] = p[step];
    if (done < of) return `Draft · ${done} of ${of} ${step === 'kpis' ? 'KPIs' : step}`;
  }
  return 'Draft · ready to submit';
}
