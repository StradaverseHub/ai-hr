import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { onehrReview, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadAccess } from './access-store';
import { getOnehrReview } from './service';
import { helpItems, type HelpFacts, type HelpItem } from './midyear-help-model';
import source from './midyear-help-source.json';

// Help's quick answers: fixed words, never a model. Which lists a person reads
// is decided here, from their roles and the parts that are switched on. A part
// that is off, or that nothing here can show is on, leaves the list.

export type HelpList = { name: string; label: string; items: HelpItem[] };

const lists = source.lists as Record<string, { label: string; keys: string[] }>;

export async function loadHelpLists(ctx: SessionContext): Promise<HelpList[]> {
  const { access, reviewId } = await withPerformanceTenant(ctx, async (tx) => {
    // The person's own current review says which parts the cycle runs.
    const [row] = await tx
      .select({ reviewId: onehrReview.reviewId })
      .from(onehrReview)
      .innerJoin(reviewCycle, eq(reviewCycle.id, onehrReview.cycleId))
      .where(
        and(
          inArray(reviewCycle.status, ['open', 'calibration']),
          sql`exists(select 1 from employment e where e.id=${onehrReview.employmentId} and app.is_self_person(e.person_id))`,
          sql`app.assessment_review_participates(${onehrReview.reviewId})`,
        ),
      )
      .orderBy(desc(reviewCycle.periodEnd), asc(onehrReview.reviewId))
      .limit(1);
    return { access: await loadAccess(tx, ctx), reviewId: row?.reviewId ?? null };
  });
  const review = reviewId ? await getOnehrReview(ctx, reviewId) : null;
  if (!review) return [];
  const { modules, kind } = review.policy;

  const manages = access.link.reports().length > 0;
  const pm = modules.pm && access.module('pm');
  const tm = modules.tm && (access.module('tm_rated') || access.module('tm_rate'));
  const competency = modules.tm && access.module('competency');
  const idp = modules.idp && access.module('idp');
  // 2027 KPI setting: the policy has no "setting year" mark, so it is read as
  // a cycle that is not the year end. Listed as a question in HELP.md.
  const setting = pm && kind !== 'year_end';

  // Answers that need a part of their own inside a mixed list.
  const needs: Record<string, boolean> = {
    tm_anon: tm,
    tm_unknown: tm,
    tm_remark: tm && competency,
    tm_levels: competency,
    write_ai: tm || competency,
    team_360: tm,
    team_change_comp: competency,
  };
  const shown: [string, boolean][] = [
    ['mine_kpi', pm],
    ['mine_tm', tm || competency],
    ['mine_idp', idp],
    ['team_kpi', manages && pm],
    ['team_tm', manages && (tm || competency)],
    ['team_idp', manages && idp],
    ['team_s27_kpi', manages && setting],
    ['team_s27_plan', manages && setting && idp],
  ];
  const facts = { readyOn: false } as HelpFacts;
  return shown.flatMap(([name, on]) => {
    const list = lists[name];
    if (!on || !list) return [];
    const items = helpItems(
      facts,
      list.keys.filter((key) => needs[key] ?? true),
    );
    return items.length ? [{ name, label: list.label, items }] : [];
  });
}
