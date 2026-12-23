import { AttendanceSettingsNavigation } from '@/components/attendance-settings-navigation';
import { getTranslations } from 'next-intl/server';
import { isGroupAdmin } from '@/lib/authz';
import { scopedAdmin } from '@/lib/scope';
import { scheduleClockCompanies } from '../clock-policy-options';
import { scheduleOvertimeSettingProps } from '../overtime-setting-props';
import { listAttendanceRules } from '@/core/attendance-rule';
import { listShiftsForTenant } from '@/core/roster';
import { workingShiftSchedule } from '@/packs/attendance/service';
import { PageHeader } from '@/components/ui';
import { SCHEDULE } from '../../../attendance-policy/schedule-panel';
import { RuleForm } from '../../../attendance-policy/rules/rule-form';
import { resolveSection } from '../sections';
import { ruleShiftChoices } from '../../../attendance-policy/rules/shift-choices';

/** 7500c083 supersedes the old reading-width cap. Schedule configuration uses the available width;
 * section-specific saves and the page's existing navigation/confirmation contracts remain intact. */

/**
 * ADD SCHEDULE — a new Schedule Group, on a page of its own (feedback 665de026, r331).
 *
 * "Add New Schedule opens its own page, titled Add Schedule", in the reporter's words. Until this round it
 * opened as a panel over the list (`?editGroup=new`, r301) and before that as its own route
 * (/admin/attendance-policy/rules/new, 88e94371) — which is now a redirect to here, so the old bookmarks
 * keep working.
 *
 * ── WHY THIS PAGE HAS ONE SECTION AND THE OTHER TWO HAVE SEVEN ─────────────────────────────────────────
 * THE OTHER SIX SECTIONS HAVE NOTHING TO ATTACH TO YET, and that is a fact about the data rather than a
 * decision about the layout. The grace periods, the per-band rounding and the working week are all columns
 * on an `attendance_rule` ROW; until the row exists there is nothing for them to be settings OF.
 * `createAttendanceRule` writes the group with its defaults — including the "declares no week" week that
 * every group starts with (07ebd04d) — and the operator's next stop is the group's own Edit Schedule page,
 * which is exactly where `createAttendanceRuleAction` sends them, with a confirmation. One hop, and every
 * section is then on one screen.
 *
 * Drawing seven sections here and holding six of them in hidden fields until the row existed would be a
 * second write path over one table, and it is the shape that produced the data-loss trap recorded at the
 * top of ../actions.ts.
 *
 * ── THE FORM IS rules/rule-form.tsx, UNCHANGED APART FROM ITS CHROME ───────────────────────────────────
 * The overtime-band editor, the continuous-ladder validation, the service-stamped deduction date and the
 * "Shifts allowed" marker contract all stay in one file with one writer. What this round took off it is
 * the `PageHeader` it used to draw for itself, which had been rendering a second `<h1>` inside r301's
 * panel and a back link pointing at a redirect stub.
 *
 * requireAdmin(), and registered in lib/permissions.ts on the `attendancePolicy` column in the SAME commit
 * as this file — test/function-access.test.ts fails in BOTH directions.
 */
export default async function AddScheduleGroupPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; section?:string }>;
}) {
  const {s,scopeIds} = await scopedAdmin();
  const t = await getTranslations('admin.scheduleConfig');
  const te = await getTranslations('scheduleGroupEditor');
  const tr = await getTranslations('admin.attendanceRule');
  const sp = await searchParams;

  const [rules, shifts, clockCompanies, overtimeSetting] = await Promise.all([listAttendanceRules(s), isGroupAdmin(s)?listShiftsForTenant(s):[], scheduleClockCompanies(s,scopeIds), scheduleOvertimeSettingProps(s,null,true)]);

  const shiftById=new Map(shifts.map(shift=>[shift.id,shift]));
  const choices=ruleShiftChoices(shifts,rules,null).map(choice=>{
    const shift=shiftById.get(choice.id)!;
    const input={type:shift.type,start:shift.startTime,end:shift.endTime,crosses:shift.crossesMidnight,
      breakMinutes:shift.breakMinutes,roundingMinutes:shift.normalHoursRoundingMinutes,normalMinutesOverride:shift.normalMinutesOverride};
    const full=workingShiftSchedule(input,'full'),half=workingShiftSchedule(input,'half');
    return {...choice,startTime:shift.startTime,endTime:full.shiftEnd,halfEnd:half.shiftEnd,
      fullMinutes:full.normalMinutes,halfMinutes:half.normalMinutes};
  });
  return (
    <div className="w-full min-w-0 space-y-6">
      <AttendanceSettingsNavigation />
      <PageHeader
        title={te('addTitle')}
        description={t('addSubtitle')}
        back={{ href: SCHEDULE, label: t('backToList') }}
      />
      {/* `rule` null ⇒ the Add form: nothing is ticked, but each "Shifts allowed" row still says which
          group the shift would be taken FROM, because that is the fact an administrator needs before they
          tick it (ruleShiftChoices, 870b79e2). */}
      <RuleForm
        rule={null}
        shifts={choices}
        error={sp.error}
        initialSection={resolveSection(sp.section)}
        clockCompanies={clockCompanies}
        overtimeSetting={overtimeSetting.fields ?? undefined}
        canEditShared={isGroupAdmin(s)}
        cancel={{ href: SCHEDULE, label: tr('cancel') }}
      />
    </div>
  );
}
