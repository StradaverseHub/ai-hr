import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { onehrCycle, onehrReview, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadAccess } from './access-store';
import type { CoreRole } from './core-permissions';
import { policySchema } from './model';
import { getOnehrReview } from './service';
import { helpItems, type HelpFacts, type HelpItem } from './midyear-help-model';
import { loadTalentPoolRow } from './talent-pool-service';
import source from './midyear-help-source.json';

// Help's quick answers: fixed words, never a model. Which lists a person reads
// is decided here, from their roles and the parts that are switched on. A part
// that is off, or that nothing here can show is on, leaves the list.

export type HelpList = { name: string; label: string; items: HelpItem[] };

const lists = source.lists as Record<string, { label: string; keys: string[] }>;

// A leader with a talent pool, in every season: here it is a page of its own, so the words say where it opens.
const TALENT_POOL: HelpList = {
  name: 'talent_pool',
  label: 'Talent pool',
  items: [{
    key: 'talent_pool',
    q: 'Where do I see my top talents?',
    a: 'On the Talent pool page, opened from Performance. It lists your top talents in your own unit or group, all year, from released results. Open a person to read about them.',
  }],
};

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
  // No review of their own (a leader's seat, or neither): the parts come from the cycle that is running.
  const policy = review?.policy ?? await withPerformanceTenant(ctx, async (tx) => {
    const [row] = await tx.select({ policy: onehrCycle.policy }).from(onehrCycle)
      .innerJoin(reviewCycle, eq(reviewCycle.id, onehrCycle.cycleId))
      .where(inArray(reviewCycle.status, ['open', 'calibration']))
      .orderBy(desc(reviewCycle.periodEnd), asc(reviewCycle.id)).limit(1);
    return row ? policySchema.parse(row.policy) : null;
  });
  const pool = (await loadTalentPoolRow(ctx)) ? [TALENT_POOL] : [];
  if (!policy) return pool;
  const { modules, kind } = policy;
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
  const roles = access.link.roles;
  // Production: a BG CEO's own side holds the 360 only.
  const bgCeo = roles.includes('bg_ceo');
  // Leaders' views, by seat, whether or not they are assessed themselves.
  // KPI setting has none; before the year end only the HOD has one.
  const yearEnd = kind === 'year_end';
  const seat = (...held: CoreRole[]) => held.some((role) => roles.includes(role));
  const unit = yearEnd && seat('bu_ceo', 'calibrator');
  const shown: [string, boolean][] = [
    ['mine_kpi', pm && !bgCeo],
    ['mine_tm', tm || competency],
    ['mine_idp', idp && !bgCeo],
    ['team_kpi', manages && pm],
    ['team_tm', manages && (tm || competency)],
    ['team_idp', manages && idp],
    ['team_s27_kpi', manages && setting],
    ['team_s27_plan', manages && setting && idp],
    ['dept_perf', seat('hod') && modules.pm],
    ['dept_pot', seat('hod') && modules.tm],
    ['bu_perf', unit && modules.pm],
    ['bu_pot', unit && modules.tm],
    ['bg', yearEnd && bgCeo && (modules.pm || modules.tm)],
    ['group', yearEnd && seat('group_chief') && (modules.pm || modules.tm)],
  ];
  const facts = { readyOn: false } as HelpFacts;
  const answers = shown.flatMap(([name, on]) => {
    const list = lists[name];
    if (!on || !list) return [];
    const items = helpItems(
      facts,
      list.keys.filter((key) => needs[key] ?? true),
    );
    return items.length ? [{ name, label: list.label, items }] : [];
  });
  return [...answers, ...pool];
}
