/** Adding a library competency to one person's list by hand (OneHR `_tc_add_level_rule`): one rule, read by the search
 * list and the writer. No database here. */
import type { Competency, Statement } from './model';

/** `both` = as a current competency, with the same competency one level up as their next level. */
export const competencyAddKinds = ['current', 'next', 'both'] as const;
export type CompetencyAddKind = (typeof competencyAddKinds)[number];
export const COMPETENCY_FIND_LIMIT = 50;

type Skill = Pick<Statement, 'id' | 'text' | 'skillTitle' | 'skillLevel' | 'skillCode'>;
type Held = Skill & Pick<Competency, 'future'>;
export const competencyName = (s: Skill) => s.skillTitle ?? s.text;
export const competencyLevel = (s: Skill) => s.skillLevel ?? 0;

/** A competency's identity across its levels: its code without the level digit and version, or its title when it has no
 * such code. Not the title alone: two different competencies may share one. */
export function competencyKey(s: Skill): string {
  const m = /^([A-Z]+-[A-Z0-9]+)-\d(\d{3})/.exec((s.skillCode ?? '').toUpperCase());
  return m ? `${m[1]}-${m[2]}` : `T:${competencyName(s).toLowerCase().split(/\s+/).filter(Boolean).join(' ')}`;
}

const heldLevels = (held: readonly Held[], skill: Skill) => {
  const same = held.filter((h) => competencyKey(h) === competencyKey(skill));
  const top = (future: boolean) => same.filter((h) => h.future === future).reduce<number | null>((n, h) => Math.max(n ?? 0, competencyLevel(h)), null);
  return { current: top(false), next: top(true) };
};

/** Why this one cannot be added, or null. */
export function competencyAddProblem(held: readonly Held[], skill: Skill, future: boolean, name: string): string | null {
  const title = competencyName(skill), level = competencyLevel(skill);
  if (held.some((h) => h.id === skill.id)) return `${name} already has ${title} L${level}.`;
  const { current, next } = heldLevels(held, skill);
  if (!future) {
    if (current === null) return null;
    return level > current ? `${name} already holds ${title} at L${current}. Add L${level} as their next level instead.`
      : `${name} already holds ${title} at L${current} as a current competency.`;
  }
  if (next !== null) return `${name} already has ${title} L${next} as their next level.`;
  return current !== null && current >= level ? `A next level must be above their current L${current} of ${title}.` : null;
}

/** The same competency one level up in the library. */
export const nextLevelOf = <T extends Skill>(library: readonly T[], skill: Skill): T | null =>
  library.find((s) => competencyLevel(s) === competencyLevel(skill) + 1 && competencyKey(s) === competencyKey(skill)) ?? null;

/** What to add for this choice, or why not: both or neither. */
export function competencyAddPlan(
  library: readonly Statement[], held: readonly Held[], skillId: string, kind: CompetencyAddKind, name: string,
): { add: Statement[] } | { problem: string } {
  const skill = library.find((s) => s.id === skillId);
  if (!skill) return { problem: 'Choose a competency from the library.' };
  const first = { ...skill, future: kind === 'next' };
  const problem = competencyAddProblem(held, first, first.future, name);
  if (problem) return { problem };
  if (kind !== 'both') return { add: [first] };
  const up = nextLevelOf(library, skill), title = competencyName(skill), level = competencyLevel(skill);
  if (!up) return { problem: `${title} has no next level in the library, so ${title} L${level} can only be added on its own.` };
  const second = { ...up, future: true };
  const why = competencyAddProblem([...held, first], second, true, name);
  return why ? { problem: why } : { add: [first, second] };
}

export type CompetencyFind = {
  id: string; title: string; level: number; code: string | null; type: string | null;
  /** What may be added from this row; none = `held` says what they have. */
  kinds: CompetencyAddKind[];
  /** The level that comes with it when both are added. */
  nextLevel: number | null;
  held: { current: number | null; next: number | null };
};

/** Library entries whose name or code holds the typed letters (two or more): the first of them, and how many in all. */
export function findCompetencies(library: readonly Statement[], held: readonly Held[], query: string): { total: number; rows: CompetencyFind[] } {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return { total: 0, rows: [] };
  const hits = library.filter((s) => competencyName(s).toLowerCase().includes(q) || (s.skillCode ?? '').toLowerCase().includes(q))
    .sort((a, b) => competencyName(a).localeCompare(competencyName(b)) || competencyLevel(a) - competencyLevel(b) || (a.skillCode ?? '').localeCompare(b.skillCode ?? ''));
  return {
    total: hits.length,
    rows: hits.slice(0, COMPETENCY_FIND_LIMIT).map((s) => {
      const can = (kind: CompetencyAddKind) => 'add' in competencyAddPlan(library, held, s.id, kind, '');
      const kinds = competencyAddKinds.filter(can);
      return {
        id: s.id, title: competencyName(s), level: competencyLevel(s), code: s.skillCode ?? null, type: s.skillType ?? null,
        kinds, nextLevel: kinds.includes('both') ? competencyLevel(s) + 1 : null, held: heldLevels(held, s),
      };
    }),
  };
}
