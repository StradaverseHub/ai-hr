import 'server-only';
import { getTranslations } from 'next-intl/server';
import { parseScheduleOvertimeSetting, type ScheduleOvertimeSetting } from '@/lib/schedule-overtime-setting';
import { ScheduleOvertimeExcessItemUnfit, ScheduleOvertimePatternMissing } from '@/packs/attendance/service';

/** 2f803985 — the Overtime Setting section's posted fields, or null when this submission did not carry
 * the section. The marker is read by VALUE ('1'), never by presence (see rule-actions.ts `allowedShiftIds`). */
export function readScheduleOvertimeSettingFields(fd: FormData): { setting: ScheduleOvertimeSetting; token: string } | null {
  if (fd.get('otSettingEditor') !== '1') return null;
  return { setting: parseScheduleOvertimeSetting(fd), token: String(fd.get('otSettingToken') ?? '') };
}

/** 94b2edd0 — company names for one sentence: the message travels in the address, so a long list is cut and counted. */
const SHOWN_NAMES = 10;
export async function overtimeCompanyNames(companies: readonly { name: string }[]): Promise<string> {
  const t = await getTranslations('scheduleOvertimeSetting');
  const names = companies.slice(0, SHOWN_NAMES).map((row) => row.name).join(', ');
  return companies.length > SHOWN_NAMES ? t('namesMore', { names, n: companies.length - SHOWN_NAMES }) : names;
}

/** 94b2edd0 — a refused Auto save in the reader's language, naming the companies without a usable pattern; e51a0471 — or a pay item
 * that cannot take the overtime above the monthly maximum, naming both. Any other error is unchanged. */
export async function overtimeSettingSaveError(e: unknown): Promise<unknown> {
  if (!(e instanceof ScheduleOvertimePatternMissing) && !(e instanceof ScheduleOvertimeExcessItemUnfit)) return e;
  const t = await getTranslations('scheduleOvertimeSetting');
  if (e instanceof ScheduleOvertimeExcessItemUnfit) {
    const item = e.item ? `${e.item.code} · ${e.item.name}` : t('limitItemUnavailable');
    return new Error(t(e.dayLength ? 'limitItemDayLength' : 'limitItemRefused', { item, names: await overtimeCompanyNames(e.companies) }));
  }
  return new Error(t('autoRefused', { names: await overtimeCompanyNames(e.companies) }));
}
