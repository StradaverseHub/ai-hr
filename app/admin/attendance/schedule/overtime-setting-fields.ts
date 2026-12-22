import 'server-only';
import { parseScheduleOvertimeSetting, type ScheduleOvertimeSetting } from '@/lib/schedule-overtime-setting';

/** 2f803985 — the Overtime Setting section's posted fields, or null when this submission did not carry
 * the section. The marker is read by VALUE ('1'), never by presence (see rule-actions.ts `allowedShiftIds`). */
export function readScheduleOvertimeSettingFields(fd: FormData): { setting: ScheduleOvertimeSetting; token: string } | null {
  if (fd.get('otSettingEditor') !== '1') return null;
  return { setting: parseScheduleOvertimeSetting(fd), token: String(fd.get('otSettingToken') ?? '') };
}
