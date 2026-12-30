/**
 * OneHR's profile-change engine, read side: `_profile_change_plan` with `_bg_move_refusals_many`,
 * `_profile_org_refusals_many` and `_profile_flags`. Pure: the caller reads every fact once and passes it in.
 * Refusals come first, in OneHR's order and words; `auto` is what the follower will do.
 * Not ported: `asks` and `notes` (the questions a change puts to the admin) and the `left_out` line that depends on them.
 */

export interface ProfileFacts {
  businessGroup: string | null;
  company: string | null;
  department: string | null;
  jobTitle: string | null;
  jobGrade: string | null;
}
const FIELDS = ['businessGroup', 'company', 'department', 'jobTitle', 'jobGrade'] as const;
export type ProfileField = (typeof FIELDS)[number];

const val = (v: string | null | undefined): string => (v ?? '').trim();

export interface ProfileFlags {
  changed: ProfileField[];
  groupMoved: boolean;
  unitMoved: boolean;
  departmentChanged: boolean;
  gradeChanged: boolean;
}

/** `_profile_flags`: a move from a person with no group is a unit change, never a group move. Grades are text (H, GM). */
export function profileFlags(old: ProfileFacts, next: ProfileFacts): ProfileFlags {
  const changed = FIELDS.filter((k) => val(old[k]) !== val(next[k]));
  const groupMoved = changed.includes('businessGroup') && !!val(old.businessGroup) && !!val(next.businessGroup);
  return {
    changed,
    groupMoved,
    unitMoved: !groupMoved && changed.includes('company'),
    departmentChanged: changed.includes('department'),
    gradeChanged: changed.includes('jobGrade'),
  };
}

/** What is already decided or held about the person. Names are the display names the words quote. */
export interface ProfileState {
  /** BU CEO seats held, ordered by group and unit. */
  buCeoSeatUnits: readonly string[];
  /** The group they are BG CEO of, else null. */
  bgCeoOfGroup: string | null;
  calibrationGroupNames: readonly string[];
  groupChiefNames: readonly string[];
  /** People still employed, not admins, whose HOD they are. */
  hodOfCount: number;
  /** Tiers with a calibrated band set on them in the active cycle. */
  bandTiers: readonly string[];
  released: boolean;
  /** `_profile_scope_keys` before differs from after (picks the move drops not counted). */
  buScopeChanges: boolean;
  /** Grade H results signed off or released in the unit left / the unit joined. */
  oldUnit: { name: string; gradeHLocked: boolean };
  newUnit: { name: string; gradeHLocked: boolean };
  oldIsGradeH: boolean;
  newIsGradeH: boolean;
}

/** The active cycle's answers; null when no cycle is active. */
export interface ProfileCycle {
  oldTier: number;
  newTier: number;
  /** `participation(..., 'tm_rated')` before and after, leaving ignored. */
  tookPart: boolean;
  takesPart: boolean;
  buKpiOn: boolean;
}

export interface ProfileItem { key: string; words: string }
export interface ProfilePlan { flags: ProfileFlags; refusals: ProfileItem[]; auto: ProfileItem[] }

function refusalsOf(old: ProfileFacts, next: ProfileFacts, flags: ProfileFlags, s: ProfileState, hasCycle: boolean): ProfileItem[] {
  const out: ProfileItem[] = [];
  const add = (key: string, words: string) => out.push({ key, words });
  const tiers = [...s.bandTiers].sort().join(', ');
  // A band or a result on a review is this cycle's even where no Year-End cycle was imported.
  const inCycle = hasCycle || s.bandTiers.length > 0 || s.released;
  if (flags.groupMoved) {
    if (s.buCeoSeatUnits.length) add('buceo_seat', `BU CEO of ${s.buCeoSeatUnits.join(', ')}. A seat stays with its group: give it to someone else first.`);
    if (val(s.bgCeoOfGroup)) add('bgceo_seat', `BG CEO of ${s.bgCeoOfGroup}. A seat stays with its group: give it to someone else first.`);
    if (s.calibrationGroupNames.length) add('calibrator', `Calibrates a BU calibration group (${s.calibrationGroupNames.join(', ')}).`);
    if (s.groupChiefNames.length) add('group_chief', `Group Chief of ${s.groupChiefNames.join(', ')}.`);
    if (s.hodOfCount) add('hod', `HOD of ${s.hodOfCount} ${s.hodOfCount === 1 ? 'person' : 'people'}.`);
    if (s.bandTiers.length) add('band_set', `A calibrated band has already been set on them this cycle (${tiers}).`);
    if (s.released) add('released', 'Their result for this cycle is released: it stays with the group that calibrated it.');
  }
  if (!inCycle) return out;
  const unitDiffers = val(old.company) !== val(next.company);
  if (val(old.businessGroup) === val(next.businessGroup) && (unitDiffers || val(old.department) !== val(next.department)) && s.buScopeChanges) {
    const what = unitDiffers ? 'business unit' : 'department';
    if (s.bandTiers.length) add('scope_band', `Changing their ${what} changes who calibrates them at BU level, and a calibrated band has already been set on them this cycle (${tiers}): it would be read under another calibrator.`);
    if (s.released) add('scope_released', `Their result for this cycle is released: it stays with the ${what} that calibrated it.`);
  }
  if (hasCycle && (s.oldIsGradeH || s.newIsGradeH) && unitDiffers) {
    for (const [unit, verb] of [[s.oldUnit, 'leave'], [s.newUnit, 'join']] as const) {
      if (unit.gradeHLocked) add('gradeh_unit', `They are on Grade H Appraisal and ${unit.name}'s Grade H results are signed off or released: they can't ${verb} it now.`);
    }
  }
  return out;
}

/**
 * `_profile_change_plan`. `pickDropNames` = BU calibration groups that name them but do not hold the new unit.
 * No HOD, dashboard scope or calibration unit line: OneHR's plan states none (the calibration unit setting is only
 * cleared on apply, see the follower).
 */
export function profileChangePlan(
  old: ProfileFacts, next: ProfileFacts, state: ProfileState, cycle: ProfileCycle | null, pickDropNames: readonly string[],
): ProfilePlan {
  const flags = profileFlags(old, next);
  const plan: ProfilePlan = { flags, refusals: [], auto: [] };
  if (!flags.changed.length) return plan;
  plan.refusals = refusalsOf(old, next, flags, state, !!cycle);
  const auto = (key: string, words: string) => plan.auto.push({ key, words });
  const { groupMoved, unitMoved, departmentChanged, gradeChanged } = flags;
  if (cycle) {
    if (gradeChanged && (old.jobGrade ?? '') !== (next.jobGrade ?? '') && cycle.oldTier !== cycle.newTier) {
      auto('retier360', `Their pending 360 ratings move onto tier ${cycle.newTier}'s statements; a submitted one stays as it is.`);
    }
    if (cycle.tookPart !== cycle.takesPart) {
      auto('participation', cycle.tookPart
        ? 'They stop taking part in this cycle: their 360 ratings as the person rated are archived (they come back if they take part again).'
        : 'They take part in this cycle again: their archived 360 ratings as the person rated come back.');
    }
    if (groupMoved) {
      auto('bg_move', 'Their KPI lines, BU KPI lines and BU calibration picks follow the business group move (a line someone has acted on stays).');
    } else if (unitMoved || departmentChanged) {
      auto('kpi_lines', `Their KPI lines follow the new ${unitMoved ? 'unit and department' : 'department'}.`);
      if (cycle.buKpiOn) {
        auto('bu_kpi', (unitMoved
          ? "The BU KPIs of their old unit come off their lines nobody has acted on and the new unit's go on."
          : "Their unit's BU KPIs are worked out again for their new department.") + ' A line someone has acted on stays.');
      }
    }
    if (gradeChanged && !(groupMoved || unitMoved || departmentChanged) && cycle.buKpiOn) {
      auto('bu_kpi_grade', 'Their BU KPI lines follow their new grade (a weight set by grade band, coverage by grade range); a line someone has acted on stays.');
    }
  }
  if (unitMoved && pickDropNames.length) {
    const one = pickDropNames.length === 1;
    auto('cal_picks', `Taken out of the BU calibration group${one ? '' : 's'} that name${one ? 's' : ''} them but ${one ? "doesn't hold" : "don't hold"} the new unit: ${pickDropNames.join(', ')}.`);
  }
  if (cycle) auto('rating_record', 'Their rating record is refreshed, so the admins who see them now see their new details.');
  return plan;
}
