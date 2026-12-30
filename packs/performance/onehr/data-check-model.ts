/** OneHR's own data checks: facts about people, seats and panels that core personnel quality does not look at. */
export const DATA_CHECK_PAGE_SIZE = 50;

/** In the order the page lists them. */
export const dataCheckRules = ['noHod', 'hodLeft', 'managerLeft', 'seatLeft', 'noPanel', 'raterLeft', 'selfRater', 'twoManagers',
  'overSize', 'overCap', 'adminRater', 'releasedLow', 'buKpiRange', 'buKpiWeight', 'noCompetencies', 'competencyOffJob'] as const;
export type DataCheckRule = (typeof dataCheckRules)[number];
export type DataCheckFix = 'hod' | 'lines' | 'bu' | 'bg' | 'panels' | 'release' | 'buKpis' | 'competencies';

export type DataCheckFinding = Readonly<{
  rule: DataCheckRule; employmentId: string; name: string; code: string | null; unit: string; dept: string | null;
  /** The other person named by the finding (who left), and how many places or managers it is about. */
  other: string | null; count: number; need: number; note: string | null; fix: DataCheckFix;
}>;

/** A panel place with a rater who left and nothing filled in: the only kind "Clear panels" removes. */
export type EmptyPlace = Readonly<{ reviewId: string; requestId: string }>;

/** What the confirm box showed, so a list that moved since is not cleared. */
export const emptyPlacesKey = (places: readonly EmptyPlace[]) => places.map((p) => p.requestId).sort().join(',');
