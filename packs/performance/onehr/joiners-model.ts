/** OneHR's new joiners: who counts as new and what each one still needs. */
export const JOINER_DAYS = 120;
export const JOINER_PAGE_SIZE = 50;

/** In the order the row names them. */
export const joinerGaps = ['noLm', 'noJob', 'noKpi', 'noCompetency', 'noPanel'] as const;
export type JoinerGap = (typeof joinerGaps)[number];
export const joinerTabs = ['taking', 'out', 'all', ...joinerGaps] as const;
export type JoinerTab = (typeof joinerTabs)[number];

const daysBefore = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

/** Confirmed since the active cycle opened, up to today. */
export const newlyConfirmed = (confirmedOn: string | null, openedOn: string | null, today: string) =>
  !!openedOn && !!confirmedOn && openedOn < confirmedOn && confirmedOn <= today;

/** New by the day the record was made, not the hire date. */
export const isJoiner = (p: { recordedOn: string; confirmedOn: string | null }, openedOn: string | null, today: string) =>
  p.recordedOn >= daysBefore(today, JOINER_DAYS) || newlyConfirmed(p.confirmedOn, openedOn, today);

/** An empty list is the only "all set". The line manager and the job are needed by everyone, the rest by people taking part. */
export function joinerMissing(f: {
  takingPart: boolean; rated: boolean; lm: boolean; job: boolean;
  kpis: number; competencies: number; panel: number; minRaters: number;
}): JoinerGap[] {
  const needs: Record<JoinerGap, boolean> = {
    noLm: !f.lm,
    noJob: !f.job,
    noKpi: f.takingPart && !f.kpis,
    noCompetency: f.takingPart && !f.competencies,
    noPanel: f.takingPart && f.rated && f.panel < f.minRaters,
  };
  return joinerGaps.filter((g) => needs[g]);
}

export const inJoinerTab = (tab: JoinerTab, row: { takingPart: boolean; missing: readonly JoinerGap[] }) =>
  tab === 'all' ? true : tab === 'taking' ? row.takingPart : tab === 'out' ? !row.takingPart
    : row.missing.includes(tab) && (tab === 'noLm' || row.takingPart);
