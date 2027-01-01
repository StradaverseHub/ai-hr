/**
 * The person's competency card, as OneHR draws it today (app.py and static/journey_chat.js at 30b0b8e3): one competency
 * a page with its two levels side by side, the to-do marks, the remark's wording and the payload the server sends.
 *
 * The rules that decide anything (who may edit, what is answered, what may be submitted) are
 * midyear-competency-model.ts. This file only shapes what they answer. Parity: scripts/onehr-parity/competency_card.mjs
 * runs OneHR's own functions on invented cases; test/onehr-competency-card.test.ts asserts this file equals them.
 */
import type { Id, TcContext, TcPoints } from './midyear-competency-model';
import { pyStrip } from './midyear-py-text';

export type CardAnswer = 'yes' | 'no';
export type CardItem = {
  assignmentId: string; title: string; detail: string; abilities: string[]; answer: CardAnswer | null;
  /** The next level up. Only for the agent's words about the remark; never shown. */
  future: boolean;
  /** What each answer earns. Only for the remark's wording; never shown, and no level is named to the person. */
  points: { yes: number; no: number };
};
export type CardGroup = { category: string; items: CardItem[] };
export type CardPage = { key: string; category: string; title: string; items: CardItem[] };
export type CompetencyCardData = {
  groups: CardGroup[]; total: number; answered: number; editable: boolean; addedOnly: boolean;
  status: 'pending' | 'submitted'; focusId: string | null; highPct: number; overallRemark: string;
};
/** Ticks made on the card and not saved yet, by assignment id. */
export type PendingAnswers = Readonly<Record<string, CardAnswer>>;
export type SkillDetail = { description: string | null; abilities: string | null };

/** TC_BAND_HIGH_PCT (app.py 79819). */
export const COMPETENCY_HIGH_PCT = 75;
/** TC_ABIL_SHOWN and TURN_MS (journey_chat.js 3242, 820). */
export const ABILITIES_SHOWN = 3;
export const PAGE_TURN_MS = 650;

const isAnswer = (a: string | null | undefined): a is CardAnswer => a === 'yes' || a === 'no';

/** The ability text as a clean list (_competency_overview): one line each, its leading dashes dropped. */
export function abilityLines(text: string | null): string[] {
  return (text ?? '').split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/)
    .filter((line) => pyStrip(line)).map((line) => pyStrip(pyStrip(line).replace(/^-+/, '')));
}

/** _competency_overview (app.py 79337). A reviewed assessment reads "submitted" until the result is released. */
export function competencyCardData(ctx: TcContext, detailOf: (skillId: Id) => SkillDetail, points: TcPoints): CompetencyCardData {
  const groups = ctx.groups.map((g) => ({
    category: g.name,
    items: g.rows.map((r): CardItem => {
      const detail = detailOf(r.skill.id);
      return {
        assignmentId: String(r.assignment.id), title: r.skill.title, detail: detail.description ?? '',
        abilities: abilityLines(detail.abilities), answer: isAnswer(r.answer) ? r.answer : null, future: !!r.assignment.isFuture,
        points: r.assignment.isFuture ? { yes: points.dn, no: points.vn } : { yes: points.dc, no: points.vc },
      };
    }),
  }));
  const open = groups.flatMap((g) => g.items).find((item) => item.answer === null);
  return {
    groups, total: ctx.total, answered: ctx.done, editable: ctx.editable, addedOnly: ctx.addedOnly,
    status: ctx.status === 'pending' ? 'pending' : 'submitted', focusId: open?.assignmentId ?? null,
    highPct: COMPETENCY_HIGH_PCT, overallRemark: pyStrip(ctx.assessment?.overallRemark ?? ''),
  };
}

/** _tc_comp_pages (app.py 79313) and tcPagesOf (journey_chat.js 3218): a page is a category's items with one title. */
export function competencyPages(groups: readonly CardGroup[]): CardPage[] {
  const pages = new Map<string, CardPage>();
  for (const g of groups) {
    for (const item of g.items) {
      const key = `${g.category}::${item.title}`;
      const page = pages.get(key);
      if (page) page.items.push(item);
      else pages.set(key, { key, category: g.category, title: item.title, items: [item] });
    }
  }
  return [...pages.values()];
}

/** The answer on screen: a tick not saved yet wins over the saved one. */
export const answerOf = (item: CardItem, pending: PendingAnswers): CardAnswer | null => pending[item.assignmentId] ?? item.answer;
export const pageFull = (page: CardPage, pending: PendingAnswers): boolean => page.items.every((i) => answerOf(i, pending) !== null);
export const pageBlank = (page: CardPage, pending: PendingAnswers): boolean => page.items.every((i) => answerOf(i, pending) === null);

/** The page holding the first unanswered competency (competencyFollow, 3275), or -1 once all are answered. */
export const focusPage = (pages: readonly CardPage[], focusId: string | null): number =>
  focusId === null ? -1 : pages.findIndex((p) => p.items.some((i) => i.assignmentId === focusId));

export type CardCounts = { answered: number; missing: number; missingHere: number };
export function cardCounts(pages: readonly CardPage[], at: number, pending: PendingAnswers): CardCounts {
  const open = (p: CardPage | undefined) => (p ? p.items.filter((i) => answerOf(i, pending) === null).length : 0);
  const total = pages.reduce((n, p) => n + p.items.length, 0);
  const missing = pages.reduce((n, p) => n + open(p), 0);
  return { answered: total - missing, missing, missingHere: open(pages[at]) };
}

export type RemarkTone = 'high' | 'all_developing' | null;
/** tcRemarkRule (3447): the remark's wording follows the ticks, once every competency has one. */
export function remarkTone(data: Pick<CompetencyCardData, 'groups' | 'highPct'>, pending: PendingAnswers): RemarkTone {
  const items = data.groups.flatMap((g) => g.items);
  const answers = items.map((i) => answerOf(i, pending));
  if (!items.length || answers.some((a) => a === null)) return null;
  const max = items.reduce((n, i) => n + i.points.yes, 0);
  const score = items.reduce((n, i, at) => n + (answers[at] === 'yes' ? i.points.yes : i.points.no), 0);
  if (max && (score / max) * 100 >= data.highPct) return 'high';
  return answers.every((a) => a === 'no') ? 'all_developing' : null;
}

/** The remark box's word-count band (cardRmPaint, 1771). */
export function remarkBand(words: number): 'none' | 'short' | 'good' | 'long' {
  if (words === 0) return 'none';
  if (words < 50) return 'short';
  return words <= 100 ? 'good' : 'long';
}
