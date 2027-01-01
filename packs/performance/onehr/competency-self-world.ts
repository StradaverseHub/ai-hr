/**
 * One employee's review row as the working set OneHR's competency rules run on (midyear-competency-model.ts), and back.
 * The row keeps each assigned competency with its answers in one list; the rules want assignments, skills and scores.
 * The rules read an assignment's id as a whole number, so each competency is numbered by its place in the list here and
 * given its own id again on the way out.
 */
import type { Competency, Policy } from './model';
import { competencyCardData, type CompetencyCardData } from './competency-card-model';
import { partTimes } from './cycle-window-model';
import type { CompetencyJourney } from './competency-journey-model';
import { tcContext, type TcHooks, type TcPoints, type TcUser, type TcWorld } from './midyear-competency-model';
import { myt, whenDisp } from './midyear-checkin-model';
import { storedTextRefusal } from './source-screen';

export type CompetencyRow = {
  competencies: readonly Competency[];
  competencyStatus: string;
  competencySelfRemark: string;
};
/** One review is one person in one cycle, so every row of its working set carries the same ids. */
const CYCLE = 1, ASSESSMENT = 1;
export const SELF: TcUser = { id: 1 };
/** A Demonstrate earns 1 on the current level and 1.5 on the next; a Developing earns nothing (scoreAnswers, model.ts). */
export const SELF_POINTS: TcPoints = { dc: 1, dn: 1.5, vc: 0, vn: 0 };
const PART_OFF = "Talent Management isn't running this cycle."; // _module_off_msg

export function worldOf(row: CompetencyRow): TcWorld {
  const listed = row.competencies.map((c, i) => ({ c, id: i + 1 }));
  return {
    cycle: CYCLE, sectionRemarks: [],
    skills: listed.map(({ c, id }) => ({ id, title: c.skillTitle ?? c.text, level: c.skillLevel ?? null, category: c.principle, ability: c.ability ?? null })),
    assignments: listed.map(({ c, id }) => ({ id, cycleId: CYCLE, subjectId: SELF.id, skillId: id, isFuture: c.future, seq: id, addedOpen: !!c.addedOpen })),
    assessments: [{
      id: ASSESSMENT, cycleId: CYCLE, subjectId: SELF.id, status: row.competencyStatus, onBehalf: false,
      overallRemark: row.competencySelfRemark || null, managerOverallRemark: null, reviewedBy: null,
    }],
    scores: listed.map(({ c, id }) => ({ assessmentId: ASSESSMENT, assignmentId: id, answer: c.self, managerAnswer: null, remark: c.selfRemark || null, managerRemark: null })),
  };
}

/** What the rules changed, put back on the row. The manager's answers and words are never part of the working set. */
export function rowOf(world: TcWorld, row: CompetencyRow): CompetencyRow {
  const [assessment] = world.assessments;
  return {
    competencyStatus: assessment.status,
    competencySelfRemark: assessment.overallRemark ?? '',
    competencies: row.competencies.map((c, i) => {
      const score = world.scores.find((s) => s.assignmentId === i + 1);
      const kept = { ...c }, open = world.assignments[i].addedOpen;
      delete kept.addedOpen;
      return { ...kept, self: score?.answer === 'yes' || score?.answer === 'no' ? score.answer : null, selfRemark: score?.remark ?? '', ...(open ? { addedOpen: true } : {}) };
    }),
  };
}

/** The number the rules know a competency by, or null when it is not on this person's list. */
export function assignmentNumber(row: CompetencyRow, id: string): number | null {
  const at = row.competencies.findIndex((c) => c.id === id);
  return at < 0 ? null : at + 1;
}

/** window_closed (app.py 18927) for this part: shut or not, and the sentence that says so, in Malaysia time. */
export function selfWindow(policy: Pick<Policy, 'windows' | 'opensByDate'>, now: Date): CompetencyJourney['window'] {
  const dates = partTimes(policy, 'tc_self', now);
  const said = (at: string) => whenDisp(myt(new Date(at).toISOString().slice(0, 16)));
  if (dates.state === 'before') return { state: 'not_open', note: dates.opensAt ? `The competency self-assessment opens on ${said(dates.opensAt)}.` : "The competency self-assessment isn't open yet." };
  if (dates.state === 'closed' && dates.closesAt) return { state: 'closed', note: `The competency self-assessment closed on ${said(dates.closesAt)}.` };
  return null;
}

/** The rules' questions about the outside, answered for a person working on their own review. The manager's side is not
 * reachable from here: its hooks refuse. */
export function selfHooks(policy: Pick<Policy, 'windows' | 'modules'>, now: Date): TcHooks {
  return {
    windowClosed: (cell) => (cell === 'tc_self' ? selfWindow(policy, now)?.note ?? null : 'Not yours to review.'),
    refuses: (text, who) => storedTextRefusal(text, who) !== null,
    moduleOff: () => (policy.modules.tm ? null : PART_OFF),
    ownBeforeRelease: () => true,
    points: SELF_POINTS,
    takesPart: () => false, abilityOff: () => 'Not yours to review.', reportIds: () => [], selfClosed: () => false, bandMove: () => null,
  };
}

/** The card: this person's own answers and words only. A shut window leaves it to read, not to change. */
export function selfCard(row: CompetencyRow, policy: Pick<Policy, 'windows' | 'modules'>, now: Date): CompetencyCardData | null {
  const world = worldOf(row), ctx = tcContext(world, selfHooks(policy, now), SELF);
  if (!ctx) return null;
  const own = (id: string | null) => (id === null ? null : row.competencies[Number(id) - 1].id);
  const card = competencyCardData(ctx, (skillId) => {
    const c = row.competencies[Number(skillId) - 1];
    return { description: c.skillTitle ? c.text : null, abilities: c.ability ?? null };
  }, SELF_POINTS);
  return {
    ...card, editable: card.editable && (row.competencyStatus === 'submitted' || !selfWindow(policy, now)), focusId: own(card.focusId),
    groups: card.groups.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, assignmentId: own(i.assignmentId)! })) })),
  };
}
