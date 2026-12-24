import 'server-only';
import type { SessionContext } from '@/db/client';
import type { ScheduleOvertimeOwnSettingProps, ScheduleOvertimeSettingIslandProps } from '@/components/schedule-overtime-setting';
import { defaultScheduleOvertimeSetting } from '@/lib/schedule-overtime-setting';
import { OvertimeRulesSwitchRefused, overtimeRulesSwitchView, scheduleGroupOvertimeSetting, type OvertimeRulesRefusal, type OvertimeRulesSwitchView } from '@/packs/attendance/service';
import { overtimeSwitchHref } from './sections';

/** 2f803985 — the Overtime Setting section's data for Add (ruleId null) and Edit/View Schedule. One
 * owner read with set-based statements; no per-company query, however many companies use the group.
 * 94b2edd0 — `fields` is null when every company that uses the group still holds its own rules (`own`). */
export async function scheduleOvertimeSettingProps(s: SessionContext, ruleId: string | null, editing: boolean): Promise<{
  fields: ScheduleOvertimeSettingIslandProps | null; own: ScheduleOvertimeOwnSettingProps[];
}> {
  const view = await scheduleGroupOvertimeSetting(s, { ruleId });
  return {
    fields: view.companies.length ? {
      editing,
      initial: view.saved?.setting ?? defaultScheduleOvertimeSetting(view.withoutPattern.length ? 'manual' : 'auto'),
      companies: view.companies,
      startsOn: view.startsOn,
      token: view.token,
      saved: view.saved ? { effectiveFrom: view.saved.effectiveFrom, differingCount: view.saved.differingCompanyIds.length } : null,
      scheduled: view.scheduled,
      withoutPattern: view.withoutPattern,
      used: view.used,
      excessPayItems: view.excessPayItems,
    } : null,
    own: ruleId === null ? [] : view.own.map(({ companies, ...rest }) => ({ ...rest,
      companies: companies.map(company => ({ ...company, href: overtimeSwitchHref(ruleId, company.id) })) })),
  };
}

/** The switch-over panel of one company (`?switch=`), or a refusal: the person does not administer it, or its patterns are more than one check can read. */
export async function overtimeSwitchView(s: SessionContext, companyId: string): Promise<{ state: 'ready'; view: OvertimeRulesSwitchView } | { state: 'refused'; code: OvertimeRulesRefusal }> {
  try {
    return { state: 'ready', view: await overtimeRulesSwitchView(s, companyId) };
  } catch (e) {
    if (e instanceof OvertimeRulesSwitchRefused) return { state: 'refused', code: e.code };
    throw e;
  }
}
