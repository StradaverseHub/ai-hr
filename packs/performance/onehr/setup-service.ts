import { listHolidayYears } from '../../../core/admin';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { SessionContext } from '../../../db/client';
import { loadSeatAuthority } from './access-store';
import { adminHomeTx } from './admin-agent-service';
import { adminPageHref } from './admin-sections';
import { assessmentAdminReadCycleTx } from './admin-report-service';
import { readChairBox } from './chair-service';
import { emailWaves } from './email-schedule';
import { panelRulesTx } from './panel-rules';
import { gradehSwitchedOn } from './gradeh-people-service';
import { feedbackWhereSetting } from './journey-feedback-report';
import { SETUP_ROWS, setupSight, type SetupKey } from './setup-model';

/** What one row shows now: a message key and its values, worded by the page. */
export type SetupNow = { say: string; values?: Record<string, string | number> };

/** Each value comes from the reader the setting's own page uses. A row with no page to open is not listed. */
export async function readSetup(ctx: SessionContext) {
  const chair = await readChairBox(ctx);
  const read = await withPerformanceTenant(ctx, async (tx) => {
    const access = await loadSeatAuthority(tx, ctx);
    const home = await adminHomeTx(tx);
    // The open cycle, else the one being prepared (its rules can still change), else the latest.
    const picked = home.active ?? home.cycles.find((c) => c.status === 'draft') ?? home.cycles[0] ?? null;
    const sight = SETUP_ROWS.map((row) => ({ row, sees: setupSight(row, access.isSuper, (item) => access.items.has(item)) }));
    const listed = sight.filter((s) => s.sees);
    const cycle = picked && listed.length ? await assessmentAdminReadCycleTx(tx, picked.id) : null;
    return {
      isSuper: access.isSuper,
      running: !!home.active && picked?.id === home.active.id,
      listed,
      picked: cycle ? picked : null,
      policy: cycle?.policy ?? null,
      panel: cycle && listed.some((s) => s.row.key === 'panelRules') ? await panelRulesTx(tx, picked!.id) : null,
      waves: access.isSuper ? await emailWaves(tx, ctx.tenantId) : null,
    };
  });
  const asked = read.isSuper ? await feedbackWhereSetting(ctx) : null;
  const years = read.isSuper ? await listHolidayYears(ctx) : [];
  const { policy, picked, panel, waves } = read;
  const calendar = picked ? adminPageHref(picked.id, 'cycle', 'calendar') : '';
  const framework = picked ? adminPageHref(picked.id, 'feedback', 'settings') : '';
  const list = (numbers: readonly number[]) => numbers.map(round).join(', ');
  const round = (n: number) => Math.round(n * 100) / 100;

  const value = (key: SetupKey): { href: string; now: SetupNow[] } | null => {
    if (key === 'keyPeople') {
      if (!chair) return null;
      const count = chair.direct.length + chair.added.filter((p) => p.state === 'in').length;
      return { href: '/performance/leaders?tab=chair', now: [{ say: 'people', values: { count } }] };
    }
    if (key === 'waves') {
      if (!waves) return null;
      return { href: '/performance/emails', now: [waves.on ? { say: 'waves', values: { size: waves.size, gap: waves.gap } } : { say: 'off' }] };
    }
    if (key === 'holidays') return { href: '/admin/holidays', now: [{ say: 'years', values: { count: years.length } }] };
    if (key === 'feedbackWhere') {
      if (!asked) return null;
      const ticks = Object.values(asked.where);
      return { href: '/admin/audit/feedback/where', now: [{ say: 'finishes', values: { on: ticks.filter(Boolean).length, total: ticks.length } }] };
    }
    if (!policy) return null;
    switch (key) {
      case 'modules':
        return { href: `${calendar}#modules`, now: Object.entries(policy.modules).filter(([, on]) => on !== false).map(([name]) => ({ say: `module.${name}` })) };
      case 'scoring':
        return { href: `${calendar}#policy`, now: [{ say: 'byAchievement', values: { count: policy.bBands.length } }] };
      case 'achievement':
        return { href: `${calendar}#policy`, now: [policy.bBands.length === 1 ? { say: 'minima', values: { list: list(policy.bBands[0]!.minima) } } : { say: 'scales', values: { count: policy.bBands.length } }] };
      case 'panelRules':
        return panel && { href: `${framework}#panel-rules`, now: [
          panel.size === null ? { say: 'sizeNone' } : { say: 'size', values: { count: panel.size } },
          panel.cap === null ? { say: 'capNone' } : { say: 'cap', values: { count: panel.cap } },
        ] };
      case 'tiers':
        return { href: `${framework}#framework`, now: policy.framework.map((t) => ({ say: 'grades', values: { from: String(t.gradeMin), to: String(t.gradeMax) } })) };
      case 'correction':
        return { href: `${calendar}#policy`, now: [policy.extremes.enabled ? { say: 'correction', values: { bonus: policy.extremes.bonus, penalty: policy.extremes.penalty } } : { say: 'off' }] };
      case 'weighting':
        return { href: `${calendar}#policy`, now: Object.entries(policy.weights).map(([grade, bps]) => ({ say: 'weight', values: { grade, f360: bps / 100, competency: (10000 - bps) / 100 } })) };
      case 'thresholds':
        return { href: `${calendar}#policy`, now: [{ say: 'thresholds', values: { mid: round(policy.lowMaxPct), high: round(policy.midMaxPct) } }] };
      case 'curve':
        return { href: `${calendar}#policy`, now: [
          policy.curveToleranceMode === 'people' ? { say: 'curvePeople', values: { count: policy.curveTolerancePeople } } : { say: 'curvePercent', values: { percent: policy.curveTolerancePct } },
          ...(policy.curveStrict ? [{ say: 'curveStrict' }] : []),
        ] };
      case 'gradeh':
        // Its page is the running year-end cycle's.
        if (!gradehSwitchedOn() || !picked || policy.kind !== 'year_end' || !read.running) return null;
        return { href: adminPageHref(picked.id, 'cycle', 'gradeh'), now: [{ say: policy.modules.gradeh ? 'on' : 'off' }] };
      case 'planRules':
        return { href: `${calendar}#policy`, now: [
          { say: 'goals', values: { min: policy.idpMinGoals, max: policy.idpMaxGoals } },
          ...(policy.idpRequireAllActions ? [{ say: 'allActions' }] : []),
        ] };
    }
  };

  const rows = read.listed.flatMap(({ row, sees }) => {
    const found = value(row.key);
    if (!found) return [];
    return [{ key: row.key, area: row.area, applies: row.applies, href: sees === 'full' ? found.href : null, now: sees === 'full' ? found.now : [] }];
  });
  return { rows, cycleName: picked?.name ?? null };
}
