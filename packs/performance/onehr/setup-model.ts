import type { AdminItem } from './access-admin-items';

/** The one table of settings Setup gathers. Each is edited only on its own page: this list holds no writer. */
export const SETUP_AREAS = ['cycle', 'performance', 'feedback', 'potential', 'calibration', 'career', 'gradeh', 'ai', 'messages'] as const;
export const SETUP_APPLIES = ['thisCycle', 'byGroup', 'everyCycle', 'everyone'] as const;
export type SetupArea = (typeof SETUP_AREAS)[number];
export type SetupApplies = (typeof SETUP_APPLIES)[number];

export const SETUP_ROWS = [
  { key: 'modules', area: 'cycle', applies: 'thisCycle', read: null },
  { key: 'scoring', area: 'performance', applies: 'byGroup', read: 'pm.read' },
  { key: 'achievement', area: 'performance', applies: 'byGroup', read: 'pm.read' },
  { key: 'panelRules', area: 'feedback', applies: 'thisCycle', read: 'f360.read' },
  { key: 'tiers', area: 'feedback', applies: 'thisCycle', read: 'f360.read' },
  { key: 'correction', area: 'feedback', applies: 'thisCycle', read: 'f360.read' },
  { key: 'weighting', area: 'potential', applies: 'thisCycle', read: 'competency.read' },
  { key: 'thresholds', area: 'potential', applies: 'thisCycle', read: 'competency.read' },
  { key: 'curve', area: 'calibration', applies: 'thisCycle', read: 'calibration.read' },
  { key: 'keyPeople', area: 'calibration', applies: 'everyCycle', read: null },
  { key: 'planRules', area: 'career', applies: 'thisCycle', read: 'idp.read' },
  { key: 'gradeh', area: 'gradeh', applies: 'thisCycle', read: null },
  { key: 'feedbackWhere', area: 'ai', applies: 'everyone', read: null },
  { key: 'waves', area: 'messages', applies: 'everyone', read: null },
  { key: 'holidays', area: 'messages', applies: 'everyone', read: null },
] as const satisfies readonly { key: string; area: SetupArea; applies: SetupApplies; read: AdminItem | null }[];
export type SetupKey = (typeof SETUP_ROWS)[number]['key'];

/** A 360 reader sees these two named, with no value. */
const ALSO_360: readonly SetupKey[] = ['weighting', 'thresholds'];

/** 'full': name and value; 'name': name only; null: not listed. A row with no read tick is the super admin's. */
export function setupSight(row: (typeof SETUP_ROWS)[number], isSuper: boolean, has: (item: AdminItem) => boolean): 'full' | 'name' | null {
  if (isSuper || (row.read && has(row.read))) return 'full';
  return ALSO_360.includes(row.key) && has('f360.read') ? 'name' : null;
}

/** Plain words: every word typed must appear somewhere in the row. */
export function setupMatches(words: string, ...text: readonly string[]): boolean {
  const hay = text.join(' ').toLowerCase();
  return words.toLowerCase().split(/\s+/).filter(Boolean).every((word) => hay.includes(word));
}
