/** Grade H results: what each level set, the band that stands, and a person's result row, the same for the page and the file. No database. */
import { gradehDeemedDeadline, gradehTalentLabel, type GradehDeemedSettings } from './gradeh-model';
import type { GradehListedRow, GradehRow } from './gradeh-people-model';

type Pair = { perf: string | null; pot: string | null };
type Move = { stage: 'hod' | 'bu' | 'final'; axis: 'perf' | 'pot'; from: string | null; to: string; remark: string | null; by: string | null; behalf: boolean };
/** One person as the database gives them. The line manager's own part is there only once submitted. */
export interface GradehFacts {
  released: string | null; signed: string | null; submitted: string | null;
  kept: Partial<Pair> | null; lm: Pair; hod: Pair; bu: Pair; final: Pair;
  perfRating: number | null; potScore: number | null;
  achievements: string | null; strengths: string | null; development: string | null;
  promo: boolean | null; promoReason: string | null;
  ackSelf: string | null; ackPerson: string | null; title: string | null; moves: Move[];
}
export type GradehLevel = 'lm' | 'hod' | 'bu' | 'final';

const each = (pick: (axis: 'perf' | 'pot') => string | null | undefined): Pair => ({ perf: pick('perf') ?? null, pot: pick('pot') ?? null });
/** The band that stands: what was kept at the release, else the highest level that set one. */
export const standingBands = (f: GradehFacts): Pair => each((x) => f.kept?.[x] ?? f.final[x] ?? f.bu[x] ?? f.hod[x] ?? f.lm[x]);

/** One person's page: a level shows only what it set itself, and the final shows once the unit is signed off, set by Group People or released. */
export function personLevels(f: GradehFacts) {
  const now = standingBands(f);
  const at = (x: 'perf' | 'pot'): GradehLevel | null =>
    f.kept?.[x] || f.final[x] ? 'final' : f.bu[x] ? 'bu' : f.hod[x] ? 'hod' : f.lm[x] ? 'lm' : null;
  return {
    lm: f.lm, hod: f.hod, bu: f.bu, now, at: { perf: at('perf'), pot: at('pot') },
    final: each((x) => (f.signed || f.released || f.final[x] ? now[x] : null)),
  };
}

const MYT = { timeZone: 'Asia/Kuala_Lumpur' } as const;
const dayOf = (at: string) => new Date(at).toLocaleDateString('en-GB', { ...MYT, day: 'numeric', month: 'short', year: 'numeric' });
export const mytStamp = (at: string | Date | null) => (at ? new Date(at).toLocaleString('sv-SE', MYT).slice(0, 16) : null);
const utc = (at: string | Date) => new Date(at).toISOString().slice(0, 19).replace('T', ' ');

export type AckState = 'person' | 'self' | 'deemed' | 'waiting';
export const ACK_LABEL: Record<AckState, string> = {
  person: 'Acknowledged in person', self: 'Acknowledged', deemed: 'Deemed acknowledged', waiting: 'Waiting',
};
/** Asked only once the line manager has submitted: in person, on their own page, or counted as done once the time is up. */
export function ackOf(f: Pick<GradehFacts, 'submitted' | 'ackPerson' | 'ackSelf'>, deemed: GradehDeemedSettings, now: Date): { state: AckState; on: string | null } | null {
  if (!f.submitted) return null;
  if (f.ackPerson) return { state: 'person', on: dayOf(f.ackPerson) };
  if (f.ackSelf) return { state: 'self', on: dayOf(f.ackSelf) };
  const deadline = gradehDeemedDeadline(utc(f.submitted), deemed);
  return deadline && deadline <= utc(now) ? { state: 'deemed', on: dayOf(`${deadline.replace(' ', 'T')}Z`) } : { state: 'waiting', on: null };
}

const STAGE = { hod: 'HOD', bu: 'BU CEO', final: 'Group People final band' } as const;
const AXIS = { perf: 'performance', pot: 'potential' } as const;
const movesText = (moves: readonly Move[]) =>
  moves.map((m) => `${STAGE[m.stage]}${m.behalf ? ', for them by Group People' : ''} ${AXIS[m.axis]} ${m.from ?? '?'} -> ${m.to} (${m.by ?? '?'})${m.remark ? `: ${m.remark}` : ''}`).join('; ');

/** Who the person reports to and who appraises them, from the people link. */
export interface GradehResultPerson extends GradehListedRow {
  jobGrade: string | null;
  manager: { name: string; employeeNo: string } | null;
  appraiserNo: string | null;
}

export function resultRow(p: GradehResultPerson, f: GradehFacts, deemed: GradehDeemedSettings, now: Date) {
  const sent = !!f.submitted, final = standingBands(f);
  // In the list and the file a level nobody changed reads as the level below it.
  const hod = each((x) => (sent ? f.hod[x] ?? f.lm[x] : null)), bu = each((x) => (sent ? f.bu[x] ?? hod[x] : null));
  return {
    ...p, title: f.title, submitted: sent, lm: f.lm, hodBand: hod, bu, final,
    talent: final.perf && final.pot ? gradehTalentLabel(final.perf, final.pot) : null,
    perfRating: f.perfRating, potScore: f.potScore,
    comments: [['Achievements', f.achievements], ['Strengths', f.strengths], ['To develop', f.development]]
      .flatMap(([label, text]) => (text?.trim() ? [`${label}: ${text.trim()}`] : [])).join('\n'),
    moves: movesText(f.moves), ack: ackOf(f, deemed, now),
    promo: sent ? (f.promo ? 'Yes' : 'No') : null, promoReason: sent && f.promo ? f.promoReason : null,
    signed: mytStamp(f.signed), released: mytStamp(f.released),
  };
}
export type GradehResultRow = ReturnType<typeof resultRow>;

export interface GradehResultFilter { group?: string; company?: string }
/** Someone rated on paper: the bands that stand, who rated them and when. No level, release or acknowledgement. */
export interface GradehOfflineResultRow extends GradehRow {
  jobGrade: string | null; title: string | null; manager: { name: string; employeeNo: string } | null;
  final: { perf: string; pot: string }; talent: string | null; remark: string | null; ratedBy: string | null; ratedOn: string | null;
}
export const filterResults = <R extends GradehRow>(rows: readonly R[], f: GradehResultFilter) =>
  rows.filter((r) => (!f.group || r.businessGroup === f.group) && (!f.company || r.company === f.company));

/** The figures above the list, counted from the same rows as the file. */
export const resultTotals = (rows: readonly GradehResultRow[]) => ({
  people: rows.length,
  submitted: rows.filter((r) => r.submitted).length,
  released: rows.filter((r) => r.released).length,
  acknowledged: rows.filter((r) => r.ack && r.ack.state !== 'waiting').length,
});
