'use server';
import {ALLIANCE_FILE_CATEGORIES,type AlliancePaymentSettings} from '@/lib/alliance-payment-settings';
import { LeavePayrollBusyError, LeavePayrollClosedError } from '@/packs/payroll/service';

import { publicErrorMessage } from '@/lib/public-error';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getTranslations,getLocale } from 'next-intl/server';
import { getSession } from '@/lib/session';
// 9da61c86 — the Holiday master pages, so its row actions have to answer WHICH page a row is on.
import { pageOfIndex, parsePageSize } from '@/lib/pagination';
import { groupHolidaySets } from '@/lib/holiday-sets';
import { mergeEmploymentSelection } from '@/lib/employment-selection';
import { grantAssistant, revokeAssistant } from '@/core/assistant-grant';
import {
  archiveBusinessUnit,
  archiveCompany,
  archiveCostCenter,
  archiveDepartment,
  archiveLeaveType,
  duplicateLeaveType,
  archivePosition,
  assignRole,
  createBusinessUnit,
  createCompany,
  createCostCenter,
  createDepartment,
  createHoliday,
  createHolidayGroup,
  listHolidays,
  createLeaveType,
  createPosition,
  deleteHoliday,
  deleteHolidayGroup,
  updateHoliday,
  updateHolidayGroup,
  deleteCompany,
  CompanyDeleteForbiddenError,
  CompanyInUseError,
  CompanyNotFoundError,
  deleteCostCenter,
  deleteDepartment,
  deleteLeaveType,
  deletePosition,
  revokeRole,
  setCompanyParent,
  setCompanyDefaultPayrollCycle,
  setCompanyLogo,
  removeCompanyLogo,
  setLeaveHalfDayFullDeductionCompanies,
  updateBusinessUnit,
  updateCompany,
  updateCostCenter,
  updateDepartment,
  updateLeaveType,
  updatePosition,
  setLeaveTypeRules,
  LeaveTypeRuleError,
} from '@/core/admin';
import {
  accrueEarnedLeave,
  asOfForLeaveYear,
  // bc36c768 — the leave-type counterpart of the scheme cohort, fired after an earning-method save clears
  // the NOT-CONFIGURED marker.
  reprojectEntitlementForLeaveTypeCohort,
  todayInKualaLumpur,
  DAY_TYPE_INCLUSION_KEYS,
  type DayTypeInclusion,
  type EarnedAccrualGroup,
  type LeaveDurationType,
  type LeaveEligibility,
  // 8fec719e — one row of the custom rounding table, parsed out of the editor's single JSON field.
  type RoundingBand,
  type ServiceBand,
} from '@/core/leave';
import { ORG_ASSIGNMENT_CRITERIA } from '@/core/leave-org-criteria';
// 93249794 — the Generate Entitlement run. `openLeaveYear` is no longer imported here: this file reaches
// the grant sweep THROUGH core/leave-generation.ts, which calls it and writes the processing log, so the
// engine has one entry point from the app layer instead of two.
import type { LeaveGenerationRequest } from '@/packs/leave/service';
import { createEarnedAccrualJob, createLeaveGenerationJob, createLeaveRecalcJob, LEAVE_COHORT_ALREADY_RUNNING } from '@/core/leave-cohort-job';
import type { LeaveCohortJobProgress } from '@/lib/leave-cohort-job';
import { orgCriteriaFromFields } from '@/core/org-criteria';
// Override Leave Application (56910869): the trigger list the form iterates, so the card and the parser
// cannot disagree about which rows exist.
import { LEAVE_OVERRIDE_TRIGGERS, type LeaveOverrideAction } from '@/core/leave-override';
import { setAttendancePolicy } from '@/packs/attendance/service';
import {
  createLocation,
  updateLocation,
  archiveLocation,
  restoreLocation,
  LocationBranchTakenError,
  LocationCodeTakenError,
} from '@/core/location';
import {
  createClockingLocation,
  updateClockingLocation,
  archiveClockingLocation,
  restoreClockingLocation,
  deleteClockingLocation,
  ClockingLocationInUseError,
  ClockingLocationNameTakenError,
  ClockingLocationCompanyInUseError,
  ClockingLocationCompanyRequiredError,
  type ClockingLocationWriteResult,
  type RadiusAdvisory,
} from '@/packs/attendance/service';
import {
  CLOCKING_FIELDS,
  CLOCKING_LIST,
  CLOCKING_NEW_PAGE,
  COMPANY_FIELD,
  LOCATIONS_LIST,
  TYPED_COMPANY_IDS,
  UUID_RE,
  clockingEditPage,
  typedKey,
  type ClockingFormValues,
} from './work-locations/clocking/form-fields';
import {
  LOCATION_FIELDS,
  LOCATION_NEW_PAGE,
  locationEditPage,
  locationSavedHref,
  typedLocationKey,
  type LocationFormValues,
} from './work-locations/location-fields';
import { withQueryParam, workLocationsReturnTo } from '@/lib/return-to';
import { countEmployeesInScope, listEmployeePickOptions, listCompanies } from '@/core/read';
import { requireAdmin } from '@/lib/authz';
import { LeaveRuleError } from '@/lib/leave-approval-rules';
import type { LeaveCategory } from '@/lib/leave-category';
import { leaveTypeSetupHref } from '@/lib/leave-type-setup';
import { LeaveTypeTabError, saveLeaveTypeTab, type LeaveTypeTabCommand, type LeaveTypeTabOutcome } from '@/core/leave-type-tab-save';
import {
  createGradeGroup,
  updateGradeGroup,
  deleteGradeGroup,
} from '@/core/benefit-scheme';
// r88 1ef1cf95 — shared leave groups are tenant-level now, so their CRUD has its own module rather than
// riding on the benefit-scheme one.
import {
  createLeaveSharedGroup,
  updateLeaveSharedGroup,
  deleteLeaveSharedGroup,
  LeaveTypeAlreadyGroupedError,
  LeaveSharedGroupNameTakenError,
} from '@/core/leave-shared-group';
import { inviteUser, revokeInvitation, setAppUserArchived } from '@/core/auth';
import { setToilPolicy } from '@/core/toil';
import { createReplacementYearCloseJob, createToilExpiryJob, TOIL_SWEEP_ALREADY_RUNNING } from '@/core/toil-sweep-job';
import { REPLACEMENT_ELIGIBILITY_CRITERIA, type ReplacementRequestEligibility } from '@/core/replacement-eligibility';
import { setEncashmentPolicy } from '@/core/leave-encashment';
import { LeaveTeamMinimumError, OverlappingEntitlementSelectionError, setLeaveTeamMinimum } from '@/packs/leave/service';
import type { ToilAccrualBasis, ToilExpiryAction, ToilExpiryBasis, ToilExpiryUnit, ToilReplacementLeaveFrom } from '@/db/schema';
import { upsertCompanyBankProfile, removeCompanyBankProfile, type DisbursementBank } from '@/core/bank-profile';
import { isMyBankKey, myBankLabel } from '@/lib/my-banks';
import { accountLast4 } from '@/lib/bank-account-last4';
import { isCompanyPanelTab } from '@/lib/company-panel-tabs';
import { COMPANY_DELETE_REFUSAL_KEY } from '@/lib/company-delete';
// 65b22c00 — the consolidated General-tab Save. Both contracts live outside this file because a
// `'use server'` module may only export async functions.
import { COMPANY_GENERAL_TAB_SECTION_ORDER } from '@/lib/company-tab-sections';
import { SECTION_FIELD_PREFIX, SECTIONS_FIELD, type TabSaveResult } from '@/lib/tab-save-sections';
import {
  upsertCompanyStatutoryAuthority,
  removeCompanyStatutoryAuthority,
} from '@/core/statutory-authority';
// 15e5bd93 rev 2 (r353) — the controlled set, so the "<body> saved" confirmation resolves the posted
// authority through it rather than echoing a reader-supplied string into a redirect URL.
import { isStatutoryAuthority } from '@/lib/statutory-authorities';
import { packFor } from '@/localization/registry';
// 4e9a4d59 — the post-action redirect contract lives in a plain module so BOTH this file and
// app/admin/leave-approval/actions.ts share ONE okEntitlements (a 'use server' file can only export
// async functions, so these helpers could never be exported from here).
import {
  COMPANY_RULES,
  ENTITLEMENTS,
  GENERATE,
  ORGANIZATION,
  SHARED_GROUPS,
  SPECIAL_SETTING,
  SYSTEM_LABELS,
  fail,
  failCompany,
  // 15e5bd93 rev 2 (r353) — the dedicated Statutory Payment Setup screen's own refusal. See the note on
  // `fromStatutorySetupScreen` below for why the destination is chosen per FORM and not per action.
  // rev 4 (r372) — `failStatutoryBody` went with the per-body page: there is one statutory screen again,
  // it holds every body's form, and so it is the screen a refusal belongs on.
  failStatutorySetup,
  ok,
  okCompany,
  okStatutorySetup,
  okToast,
  okEntitlements,
  failEntitlements,
} from './_redirects';
import { LEAVE_POLICY_HREF, leaveConfigTabHref, leaveTypeIdFrom, leaveTypeScreenHref } from '@/lib/leave-configuration-tabs';
import { LeaveTypeGoneError } from '@/core/leave-type-delete';
import { leaveTypeRefusalText } from './leave-config/types/leave-type-refusals';

// One path, one owner. `ORGANIZATION` is the constant okCompany/failCompany build on; the short local
// alias is what the ~40 org-catalog actions below have always read, so nothing else in this file moves.
const ORG = ORGANIZATION;

/**
 * 65b22c00 — THE COMPANY PANEL'S OWN TAB, as a CLOSED LIST.
 *
 * components/company-panel.tsx injects its active tab into every form it hosts (the same capture-phase
 * trick components/personnel-tabs.tsx uses, and for the same reason feedback bd2f0bb2 gave: a redirect
 * back to a tab-less URL re-initialises the client tab state to the FIRST tab, so a statutory save that
 * stopped being thrown to the list would instead be thrown to the General tab).
 *
 * Closed list, never the posted string: this value goes into a redirect URL, and echoing an arbitrary
 * one back would be a query-injection hole in the one place a path and a query string meet.
 */
function companyTab(fd: FormData): string {
  const tab = fd.get('tab');
  return isCompanyPanelTab(tab) ? tab : '';
}

/**
 * 65b22c00 — "was this submitted from a company's OWN screen?", as a closed list.
 *
 * Needed by exactly ONE action, and the exception is the point. `archiveCompanyAction` is bound in TWO
 * places: the company panel, and the Archive / Unarchive button on every row of the company LIST
 * (app/admin/organization/page.tsx → components/company-rows.tsx). Repointing the action itself at
 * `/admin/organization/<id>` would have meant archiving a row from the list now opens that company —
 * a regression on a screen this item does not touch. So the destination comes from the FORM.
 *
 * It is an EXPLICIT hidden input in the panel's two archive forms rather than a client-injected marker,
 * so it does not depend on hydration; and it is a fixed value compared against a literal, never a path
 * echoed into a redirect. The other eleven company actions need no marker: the company detail page is
 * their only binding site (pinned by test/organization-stay-on-save.test.ts).
 */
function fromCompanyScreen(fd: FormData): boolean {
  return String(fd.get('returnTo') ?? '') === 'company';
}

/**
 * 15e5bd93 rev 2 (r353) — "was this submitted from the DEDICATED Statutory Payment Setup screen?"
 *
 * The second marker of exactly the shape above, and it exists for the same reason: two actions are now
 * bound in two places. `setCompanyStatutoryAuthorityAction` and `removeCompanyStatutoryAuthorityAction`
 * are reached from the company panel's Statutory tab (where the reader must return to that tab) and from
 * the dedicated Statutory Payment Setup flow (where the reader must stay inside it, which is the reporter's
 * fourth approved point in their own words: "Saving keeps the user on this page… Never redirected to the
 * Organization company list").
 *
 * ⚠️ ONE MARKER FOR ONE FLOW, AND AS OF 15e5bd93 rev 4 (r372) FOR ONE ROUTE AGAIN. r355 split the setup
 * into a LIST of rows (`…/statutory`) and a ONE-BODY screen (`…/statutory/<body>`), and recorded that the
 * marker did not gain a second value for the second route. The reporter contested that per-body page as
 * "an unnecessary intermediate page" and it is deleted: every body is a card on `…/statutory` itself.
 * So success and refusal now want the SAME screen — the one that holds the form — and both call sites
 * below route to it. The marker still means "this came from the statutory payment setup", which is the
 * only fact it ever carried.
 *
 * ⚠️ THE DESTINATION COMES FROM THE FORM, NOT FROM THE ACTION, and repointing the actions instead would
 * have been the wrong fix: the panel's list links into the flow rather than editing in place today, but any
 * future in-panel binding would then land on a screen the reader did not press a button on.
 *
 * A FIXED VALUE COMPARED AGAINST A LITERAL, never a path echoed into a redirect — the one rule
 * `companyTab` above exists to state. Both `okStatutorySetup` and `failStatutorySetup` build their
 * address from `companyId` alone; no posted body reaches a path from this flow any more.
 */
const STATUTORY_SETUP_RETURN = 'statutory-setup';
function fromStatutorySetupScreen(fd: FormData): boolean {
  return String(fd.get('returnTo') ?? '') === STATUTORY_SETUP_RETURN;
}

/**
 * The confirmation the dedicated screen shows, NAMING THE BODY THAT WAS SAVED.
 *
 * The reporter asked for "a confirmation naming what was saved", and on a screen showing eight cards at
 * once a bare "Saved" answers the wrong question — it cannot tell an operator who pressed Save on PTPTN
 * from one who pressed it on EPF. The body's name is the SAME catalogue string the card itself is headed
 * with (`authority_<key>`), so the toast and the card can never call one body two different things.
 *
 * ⚠️ RESOLVED THROUGH THE CONTROLLED SET, never from the posted string. `authority` is reader-supplied
 * and this value goes into a redirect URL; an unrecognised body falls back to the plain "Saved" rather
 * than echoing what was posted or throwing a MISSING_MESSAGE at the reader.
 */
async function statutoryBodySavedToast(authority: string): Promise<string> {
  const t = await getTranslations('admin.organization');
  if (!isStatutoryAuthority(authority)) return t('savedToast');
  return t('authoritySavedToast', { body: t(`authority_${authority}` as never) });
}

/** The session the company writers run under — named once rather than re-spelled at each helper. */
type Session = Awaited<ReturnType<typeof getSession>>;
// a6fe37fc ROUND 5 (cutover) — REPOINTED. This named `/admin/leave`, itself a redirect stub to the leave
// TYPE screen, so a leave-type archive/delete used to land after two hops; the type screen moved to
// `/admin/leave-config/types` in this commit and both stubs now point there, so the constant names the
// screen directly. It is deliberately NOT folded into ENTITLEMENTS: the two differ, and the difference is
// the leave type in the address — okEntitlements returns to ONE type's screen, this returns to the list, which is
// the right destination for an action that just archived or deleted the type that was selected.
const LEAVE = '/admin/leave-config/types';
// 4b0e76ae — the managed Leave-Year table and its five create/edit/open/close/delete/opening-rule actions
// are GONE (cc816207 → 1e4eb8af moved that section twice; this item removed it). The one surviving
// leave-year action is openLeaveYearAction, and it redirects to GENERATE, not here. LEAVE remains the
// redirect target of the leave TYPE master actions on /admin/leave.
const USERS = '/admin/users';
/** Board 0735d1b7: the role, assistant and archive forms moved to the account page, which posts its own address as
 * `returnTo` so a save returns there. Only that exact page shape is honoured; anything else returns to the Users list. */
const usersReturn = (fd: FormData) => {
  const to = String(fd.get('returnTo') ?? '');
  return /^\/admin\/users\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/account$/i.test(to) ? to : USERS;
};
const HOLIDAYS = '/admin/holidays';
// 66b8f5a8 — the Holiday Group tab + its dedicated add/edit pages.
const HOLIDAY_GROUPS = '/admin/holidays/groups';
// R33 f21d6eee → af7a8eb4 → e4471e3c (r287) → 6d091cc0 (r301): the per-company attendance policy form has moved
// four times. It lived on /admin/attendance-policy, then /admin/attendance-policy/schedule, then on BOTH that page
// and the Schedule General tab (a `returnTo` closed list picked between them). r301 folded the Work Schedule page
// into the Schedule screen — /admin/attendance-policy/schedule is a redirect stub — so the form has ONE home, the
// Edit panel of Company Policy Settings, and every save returns here. The `ATTENDANCE_POLICY` constant that named
// the old page went with it: a redirect constant naming an address that is no longer a screen is a statement
// about where the screen lives that has stopped being true. Only setAttendancePolicyAction reads this.
//
// ⚠️ A PLAIN PATH, AND IT HAS TO BE. `fail()` and `ok()` build `${path}?error=…` by concatenation, so a path that
// already carries a query string produced '/admin/attendance/schedule?tab=general?error=…' — `tab` read as
// 'general?error=…' and `error` never parsed, so a REFUSED save showed no banner and looked as though it had
// saved (r287 → r301). General is the default tab, so the plain path lands on it. Pinned by
// test/r301-schedule-general.test.ts, which runs the action.
const SCHEDULE_TAB = '/admin/attendance/settings/company-policy';
// 296fc027 split this route in two. /admin/toil kept the balance LEDGER and the two settlement sweeps
// (deliberately not entitlement-gated — see core/toil.ts); CONFIGURATION moved to Leave Config.
// 3fb1a611 (r299) — BOTH HALVES ARE ON LEAVE CONFIG › LEAVE CREDIT NOW: the sweeps and the ledger summary on
// its Credits tab (which stays reachable, read-only apart from the sweeps and Reverse, when the `toil`
// entitlement lapses with credits outstanding), the policy on its Rules tab. /admin/toil is a redirect stub.
// The constant keeps its name so the two sweep actions below read as they always did.
const TOIL_POLICY = '/admin/leave-config/leave-credit';
// a6fe37fc ROUND 5 (cutover) — REPOINTED at Company rules, and this is the line that turns three
// banners on that screen from dead markup into live UI. `setToilPolicyAction` returns through here with
// `?saved=`, `?warning=` or `?error=`, and the `warning=` one carries the Phase-B #14 premium-equivalent
// BANKING-RISK warning — produced on every qualifying save for months and silently dropped, because the
// screen it landed on never read the param. Company rules was built reading all three precisely so this
// repoint could not set that up to happen a second time.
//
// 3fb1a611 (r299) — REPOINTED AGAIN, at Leave Credit's Rules tab. The replacement-leave policy left Company
// rules entirely (not re-gated there); the three banners moved with the form, so `?saved=` / `?warning=` /
// `?error=` land on the screen the change was made on.
// 75bdb706 — the same address is Leave › Settings › Replacement Credit Configuration now (it left the HR row's tabs).
const LEAVE_REPLACEMENT = '/admin/leave-config/leave-credit/rules';
// 639bf4a5 (r336) — `/admin/locations` is a guarded redirect stub; read from the shared contract so the
// actions cannot land on the old address. rev 2 (r338): the register is Attendance › Locations again and
// the ADDRESS is deliberately unchanged, so this line is too. It is the FALLBACK every whitelisted
// `returnTo` collapses to (lib/return-to.ts workLocationsReturnTo).
const LOCATIONS = LOCATIONS_LIST;

function companyDisplayGroupFromForm(data: FormData) {
  return data.get('displayGroupingMethod') === 'field'
    ? { field: String(data.get('displayGroupField') ?? ''), id: String(data.get('displayGroupOptionId') ?? '') }
    : undefined;
}

export async function createCompanyAction(formData: FormData) {
  const s = await getSession();
  try {
    await createCompany(s, {
      displayGroup: companyDisplayGroupFromForm(formData),
      parentCompanyId: String(formData.get('parentCompanyId') ?? '') || undefined,
      legalName: String(formData.get('legalName') ?? '').trim(),
      country: String(formData.get('country') ?? 'MY'),
      currency: String(formData.get('currency') ?? 'MYR'),
      registrationNo: (formData.get('registrationNo') as string) || undefined,
      // 3783fd87 — the Company Code, posted from the create form under the SAME field name the General
      // tab's save uses (`companyLabel`, app/admin/actions.ts applyCompanyDetailsSection). One name, one
      // column, one normaliser: there is no second source for this value anywhere.
      companyLabel: String(formData.get('companyLabel') ?? '').trim(),
      // Organization Module (361e3b15): the Default Payroll Cycle picker (pre-set to Monthly). createCompany
      // resolves it against the standard catalog it seeds, defaulting to 'Monthly' for any unknown/blank value.
      defaultPayrollCycle: (formData.get('defaultPayrollCycle') as string) || undefined,
    });
  } catch (e) {
    fail(ORG, e);
  }
  ok(ORG);
}

/**
 * Organization Module — Automatic Payroll Cycle Assignment (361e3b15). Change a company's default payroll
 * cycle later from the company's General settings. The core validates the name resolves to an active cycle in
 * that company and audits the before→after change; a successful save confirms via a localised toast.
 */
/**
 * 65b22c00 — the WRITE half, so the per-card action and the General tab's one Save reach the SAME code
 * with the SAME payload. `runCompanyTabSave` hands each section a FormData indistinguishable from what
 * that card would have posted alone, so nothing here can tell which door it came through.
 */
async function applyDefaultCycleSection(s: Session, formData: FormData): Promise<void> {
  await setCompanyDefaultPayrollCycle(s, {
    companyId: String(formData.get('companyId')),
    cycleName: String(formData.get('defaultPayrollCycle') ?? ''),
  });
}

export async function updateCompanyDefaultCycleAction(formData: FormData) {
  const s = await getSession();
  const companyId = String(formData.get('companyId'));
  try {
    await applyDefaultCycleSection(s, formData);
  } catch (e) {
    failCompany(e, companyId, companyTab(formData));
  }
  const t = await getTranslations('admin.organization');
  // 65b22c00 — the toast is unchanged; where it is SHOWN is not. This was the only save on the screen
  // that already confirmed itself, and it confirmed itself on the list the reader had just been thrown to.
  okCompany(companyId, t('defaultPayrollCycleSaved'), companyTab(formData));
}

/**
 * Derive a TRUSTWORTHY image mime from the file's leading bytes (fail-closed: unknown signature → null). A
 * local 5-line copy — deliberately NOT the claims sniffMime (which trusts PDF) and NOT extracted into a
 * shared module, so the claims path stays byte-identical. PNG + JPEG only; SVG is never accepted (its
 * scriptable payload survives sniffing as a valid image).
 */
function sniffImageMime(bytes: Buffer): 'image/png' | 'image/jpeg' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return null;
}

const LOGO_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

export async function setCompanyLogoAction(formData: FormData) {
  const s = await getSession();
  const companyId = String(formData.get('companyId'));
  try {
    const file = formData.get('logo');
    if (!(file instanceof File) || file.size === 0) throw new Error('Choose a logo image to upload');
    // Check size BEFORE buffering, so a 50 MB upload is rejected without reading it all into memory.
    if (file.size > LOGO_MAX_BYTES) throw new Error('Logo exceeds 2 MB');
    const content = Buffer.from(await file.arrayBuffer());
    const mimeType = sniffImageMime(content);
    if (!mimeType) throw new Error('Only PNG or JPG images are allowed');
    await setCompanyLogo(s, {
      companyId,
      content,
      fileName: file.name,
      mimeType,
      sizeBytes: content.byteLength,
    });
  } catch (e) {
    failCompany(e, companyId, companyTab(formData));
  }
  const t = await getTranslations('admin.organization');
  okCompany(companyId, t('savedToast'), companyTab(formData));
}

export async function removeCompanyLogoAction(formData: FormData) {
  const s = await requireAdmin();
  const companyId = String(formData.get('companyId'));
  try {
    await removeCompanyLogo(s, { companyId });
  } catch (e) {
    failCompany(e, companyId, companyTab(formData));
  }
  const t = await getTranslations('admin.organization');
  okCompany(companyId, t('removedToast'), companyTab(formData));
}

/** 65b22c00 — see applyDefaultCycleSection. Empty ⇒ null, i.e. "this company is a group root". */
async function applyParentSection(s: Session, formData: FormData): Promise<void> {
  const grouping = companyDisplayGroupFromForm(formData);
  await setCompanyParent(s, {
    companyId: String(formData.get('companyId')),
    parentCompanyId: grouping ? undefined : String(formData.get('parentCompanyId') ?? '') || null,
    displayGroup: grouping ?? (formData.get('displayGroupingMethod') === 'parent' ? null : undefined),
  });
}

export async function setCompanyParentAction(formData: FormData) {
  const s = await getSession();
  const companyId = String(formData.get('companyId'));
  try {
    await applyParentSection(s, formData);
  } catch (e) {
    failCompany(e, companyId, companyTab(formData));
  }
  const t = await getTranslations('admin.organization');
  okCompany(companyId, t('savedToast'), companyTab(formData));
}

/**
 * r226 — read a statutory-identity field ONLY if the submitted form actually carried it.
 *
 * This tiny distinction is what lets the identity row be edited from five different forms without one
 * save blanking the others. `undefined` (the key is absent) means "this form does not own that field —
 * leave the stored value alone"; `''` (the key is present and empty) means "the operator cleared it".
 * `(formData.get(k) as string) || undefined` collapses those two into one, which is exactly the bug:
 * under the old full-row writer it blanked four columns, and under the new partial-patch writer it would
 * make a field impossible to CLEAR. See localization/my/company-statutory.ts.
 */
function postedField(formData: FormData, key: string): string | undefined {
  return formData.has(key) ? String(formData.get(key) ?? '') : undefined;
}

/** The HRDF rate as posted, or undefined when the form did not carry the select at all. */
function postedHrdfStatus(formData: FormData): 'not_registered' | 'mandatory' | 'optional' | undefined {
  const raw = String(formData.get('hrdfStatus') ?? '');
  return raw === 'not_registered' || raw === 'mandatory' || raw === 'optional' ? raw : undefined;
}

export async function setCompanyStatutoryAction(formData: FormData) {
  const s = await getSession();
  const country = String(formData.get('country') ?? 'MY');
  const companyId = String(formData.get('companyId'));
  try {
    const pack = packFor(country);
    if (!pack?.companyStatutory) throw new Error(`No statutory pack for ${country}`);
    // Compatibility saves may still update the filing bodies and contribution rate.
    // SSM and MyInvois values are owned by the stored filing record, outside these forms.
    await pack.companyStatutory.set(s, {
      companyId,
      epfEmployerNo: postedField(formData, 'epfEmployerNo'),
      socsoEmployerCode: postedField(formData, 'socsoEmployerCode'),
      lhdnEmployerNo: postedField(formData, 'lhdnEmployerNo'),
      hrdfStatus: postedHrdfStatus(formData),
    });
  } catch (e) {
    failCompany(e, companyId, companyTab(formData));
  }
  const t = await getTranslations('admin.organization');
  okCompany(companyId, t('savedToast'), companyTab(formData));
}

export async function setCompanyBankProfileAction(formData: FormData) {
  const s = await getSession();
  const bank = String(formData.get('bank') ?? '');
  const companyId = String(formData.get('companyId'));
  try {
    // R46 orgbank (84719377): the bank set is the shared Malaysian master (lib/my-banks.ts), not a
    // 4-value enum. The service re-validates — this is the early, friendlier rejection.
    if (!isMyBankKey(bank)) throw new Error('Select a bank from the Malaysian bank list');
    await upsertCompanyBankProfile(s, {
      // Present ⇒ edit that account; absent ⇒ add another (a company may hold several, incl. per bank).
      id: (formData.get('id') as string) || null,
      companyId,
      bank: bank as DisbursementBank,
      corporateId: String(formData.get('corporateId') ?? ''),
      debitAccountNo: String(formData.get('debitAccountNo') ?? ''),
      orgName: (formData.get('orgName') as string) || null,
      // R46: the Payment rail picker is hidden from the form, so this is normally absent and the service
      // keeps the 'IBG' default. The column stays — RENTAS matters for large single payments.
      txnType: (formData.get('txnType') as string) || null,
      accountLabel: (formData.get('accountLabel') as string) || null,
      accountName: (formData.get('accountName') as string) || null,
      accountType: (formData.get('accountType') as string) || null,
      branch: (formData.get('branch') as string) || null,
      swiftCode: (formData.get('swiftCode') as string) || null,
      currency: (formData.get('currency') as string) || null,
      ...(formData.get('maybankSettingsPresent')==='1'?{maybankPaymentSettings:formData.get('maybankVersion')==='7.4'?{version:'7.4' as const,hashMode:String(formData.get('maybankHashMode')??'not-required') as 'unconfirmed'|'not-required',zakatClassification:String(formData.get('maybankZakatClass')??'1') as '1'|'2'|'3'|'4'|'5'}:null,fileContactName:String(formData.get('fileContactName')??''),fileContactPhone:String(formData.get('fileContactPhone')??''),fileStateCode:String(formData.get('fileStateCode')??'')}:{}),
      // 6b7f4edf: Alliance BizSmart settings. An output left blank means that category is not produced for this account.
      ...(formData.get('allianceSettingsPresent')==='1'?{alliancePaymentSettings:{version:1 as const,salaryFileType:formData.get('allianceSalaryFileType')==='sbp'?'sbp' as const:'bp' as const,description:String(formData.get('allianceDescription')??'').trim()||null,
        formats:Object.fromEntries(ALLIANCE_FILE_CATEGORIES.map(category=>{const value=String(formData.get('allianceFormat_'+category)??'');return [category,value==='text'||value==='excel'?value:null];})) as AlliancePaymentSettings['formats']},
        fileContactName:String(formData.get('fileContactName')??''),fileContactPhone:String(formData.get('fileContactPhone')??''),requirePayeeIdCheck:formData.get('requirePayeeIdCheck')==='on'}:{}),
      ...(formData.get('bankFileSettingsPresent')==='1'?{fileContactName:String(formData.get('fileContactName')??''),fileContactPhone:String(formData.get('fileContactPhone')??''),fileStateCode:String(formData.get('fileStateCode')??''),requirePayeeIdCheck:formData.get('requirePayeeIdCheck')==='on'}:{}),
      isPrimary: formData.get('isPrimary') === 'on' || formData.get('isPrimary') === 'true',
    });
  } catch (e) {
    failCompany(e, companyId, companyTab(formData));
  }
  const t = await getTranslations('admin.organization');
  okCompany(companyId, t('savedToast'), companyTab(formData));
}

export async function removeCompanyBankProfileAction(formData: FormData) {
  const s = await getSession();
  // 65b22c00 — the form posts the ROW id (identity is the row, not the company), so the panel now also
  // carries the company id: without it this action cannot name the screen it was pressed on.
  const companyId = String(formData.get('companyId'));
  let removed: Awaited<ReturnType<typeof removeCompanyBankProfile>> = { id: null };
  try {
    removed = await removeCompanyBankProfile(s, { id: String(formData.get('id')), companyId });
  } catch (e) {
    failCompany(e, companyId, companyTab(formData));
  }
  const t = await getTranslations('admin.organization');
  // 48652e18 (r419) — the message names WHICH account went: its bank and the last four characters of
  // its number, read from the deleted ROW (not from anything the form posted), and never the whole
  // number — this string travels in the URL. A number of four characters or fewer is named by bank only.
  // ⚠️ The service refuses nothing and returns `{ id: null }` when no row matched (an unknown id, or RLS);
  // that case keeps the old bare "Removed" rather than naming an account nobody deleted.
  let msg = t('removedToast');
  if (removed.id !== null) {
    const bank = myBankLabel(removed.bank);
    const last4 = accountLast4(removed.debitAccountNo);
    msg = last4 ? t('bankRemovedToast', { bank, last4 }) : t('bankRemovedToastNoDigits', { bank });
  }
  okCompany(companyId, msg, companyTab(formData));
}

// R46 orgbank (84719377) — per-authority statutory payment configuration. One form per authority; the
// service validates the authority code, that the chosen bank account belongs to this company, and that a
// NEWLY chosen signatory is an active employee of it.
export async function setCompanyStatutoryAuthorityAction(formData: FormData) {
  const s = await getSession();
  const companyId = String(formData.get('companyId'));
  try {
    await upsertCompanyStatutoryAuthority(s, {
      companyId,
      authority: String(formData.get('authority') ?? ''),
      accountNo: (formData.get('accountNo') as string) || null,
      bankProfileId: (formData.get('bankProfileId') as string) || null,
      addressLine1: (formData.get('addressLine1') as string) || null,
      addressLine2: (formData.get('addressLine2') as string) || null,
      addressLine3: (formData.get('addressLine3') as string) || null,
      city: (formData.get('city') as string) || null,
      state: (formData.get('state') as string) || null,
      postcode: (formData.get('postcode') as string) || null,
      country: (formData.get('country') as string) || null,
      phone: (formData.get('phone') as string) || null,
      email: (formData.get('email') as string) || null,
      signatoryPersonId: (formData.get('signatoryPersonId') as string) || null,
      // Board 3c2cbc4e — "Keep this signatory for now" (posted only when ticked).
      keepInactiveSignatory: String(formData.get('keepInactiveSignatory') ?? '').trim() !== '',
    });

    // r226 — the card is ONE body, so it saves with ONE button, and that means this action writes the
    // body's two halves into their two tables: the payment setup above (company_statutory_authority) and
    // the number that goes on the body's FILED FORM below (company_statutory_my, via the country pack).
    //
    // `filingCountry` is a hidden input the card renders only when it actually has a filing field, and it
    // is deliberately NOT called `country` — that name is already taken on this form by the authority's
    // postal address. Nothing is written unless the form carried a filing field, and the identity write
    // is a PARTIAL PATCH, so saving the EPF card cannot touch SOCSO's, LHDN's, MyInvois's or SSM's number.
    const filingCountry = String(formData.get('filingCountry') ?? '');
    const filing = {
      epfEmployerNo: postedField(formData, 'epfEmployerNo'),
      socsoEmployerCode: postedField(formData, 'socsoEmployerCode'),
      lhdnEmployerNo: postedField(formData, 'lhdnEmployerNo'),
      hrdfStatus: postedHrdfStatus(formData),
    };
    if (filingCountry && Object.values(filing).some((v) => v !== undefined)) {
      const pack = packFor(filingCountry);
      if (!pack?.companyStatutory) throw new Error(`No statutory pack for ${filingCountry}`);
      await pack.companyStatutory.set(s, { companyId, ...filing });
    }
  } catch (e) {
    // 15e5bd93 rev 2 (r353) — a refusal returns to the screen that holds the form, never to the company
    // panel: `failCompany` would have shown "Choose a signatory who is an active employee of this company"
    // on a page with no such box on it.
    //
    // ⚠️ REV 4 (r372) — AND THE SCREEN THAT HOLDS THE FORM IS `…/statutory` ITSELF AGAIN. r355 sent this
    // refusal to `…/statutory/<body>?mode=edit` because that was the only page with the boxes on it; the
    // reporter contested that page and it is deleted. Every body's form is on the one statutory screen
    // now, so the rule is satisfied by the simpler address and no posted body reaches a path.
    if (fromStatutorySetupScreen(formData)) failStatutorySetup(e, companyId);
    failCompany(e, companyId, companyTab(formData));
  }
  // 15e5bd93 rev 2 — "Saving keeps the user on this page and shows a confirmation naming what was saved."
  // rev 4 — the page it keeps you on is the one statutory screen. This action is no longer the screen's
  // Save (that is `saveCompanyStatutoryTabAction`, which returns rather than redirects); it is still
  // bound to every body's form, because a form with no action POSTs to the current URL, and it is what
  // a browser with the bundle blocked would reach. The confirmation still NAMES the body, and on a
  // screen showing eight cards a bare "Saved" cannot say which one took.
  if (fromStatutorySetupScreen(formData)) {
    okStatutorySetup(companyId, await statutoryBodySavedToast(String(formData.get('authority') ?? '')));
  }
  const t = await getTranslations('admin.organization');
  okCompany(companyId, t('savedToast'), companyTab(formData));
}

export async function removeCompanyStatutoryAuthorityAction(formData: FormData) {
  const s = await getSession();
  // As with the bank profile above: the form posts the ROW id, so the company id rides alongside it.
  const companyId = String(formData.get('companyId'));
  try {
    await removeCompanyStatutoryAuthority(s, { id: String(formData.get('id')) });
  } catch (e) {
    // 15e5bd93 rev 4 (r372) — same as the save above: a refused Clear lands back on the statutory screen,
    // which is where the button was pressed and where the body's card still is. r355 sent it to the
    // per-body page; that page is deleted.
    if (fromStatutorySetupScreen(formData)) failStatutorySetup(e, companyId);
    failCompany(e, companyId, companyTab(formData));
  }
  const t = await getTranslations('admin.organization');
  // 15e5bd93 rev 2 — Clear is the one control on the setup screen that is NOT a field edit: it DELETES
  // the body's row, so it stays outside the screen-wide Save (bucket (b)). rev 4 — a SUCCESSFUL clear
  // returns to the statutory screen, where the body's card now reads "Not set up", which is the visible
  // proof the clear took. It keeps the generic "Removed": naming a body that no longer has a record
  // would read as a confirmation that it was saved.
  if (fromStatutorySetupScreen(formData)) okStatutorySetup(companyId, t('removedToast'));
  okCompany(companyId, t('removedToast'), companyTab(formData));
}

export async function createDepartmentAction(formData: FormData) {
  const s = await getSession();
  try {
    await createDepartment(s, {
      companyId: String(formData.get('companyId')),
      name: String(formData.get('name') ?? '').trim(),
      // Empty string = "— None —" → unassigned (the service treats blank as null).
      businessUnitId: String(formData.get('businessUnitId') ?? '').trim() || null,
    });
  } catch (e) {
    fail(ORG, e);
  }
  ok(ORG);
}

export async function updateDepartmentAction(formData: FormData) {
  const s = await getSession();
  // businessUnitId is present on the edit row (a select). Empty string clears the link; a value sets it.
  // If the field is absent entirely (undefined), leave the BU untouched (tri-state in the service).
  const buRaw = formData.get('businessUnitId');
  // 6fadb036: headEmploymentId is present on the edit row (a select). Absent field ⇒ untouched; empty ⇒ clear.
  const headRaw = formData.get('headEmploymentId');
  try {
    await updateDepartment(s, {
      id: String(formData.get('id')),
      name: String(formData.get('name') ?? '').trim(),
      businessUnitId: buRaw === null ? undefined : String(buRaw).trim() || null,
      headEmploymentId: headRaw === null ? undefined : String(headRaw).trim() || null,
    });
  } catch (e) {
    fail(ORG, e);
  }
  ok(ORG);
}

export async function archiveDepartmentAction(formData: FormData) {
  const s = await getSession();
  try {
    await archiveDepartment(s, {
      id: String(formData.get('id')),
      archived: formData.get('archived') === 'true',
    });
  } catch (e) {
    fail(ORG, e);
  }
  ok(ORG);
}

export async function deleteDepartmentAction(formData: FormData) {
  const s = await requireAdmin();
  try {
    await deleteDepartment(s, { id: String(formData.get('id')) });
  } catch (e) {
    fail(ORG, e);
  }
  ok(ORG);
}

export async function createPositionAction(formData: FormData) {
  const s = await getSession();
  try {
    await createPosition(s, {
      companyId: String(formData.get('companyId')),
      title: String(formData.get('title') ?? '').trim(),
      jobFamily: (formData.get('jobFamily') as string) || undefined,
    });
  } catch (e) {
    fail(ORG, e);
  }
  ok(ORG);
}

export async function createCostCenterAction(formData: FormData) {
  const s = await getSession();
  try {
    await createCostCenter(s, {
      companyId: String(formData.get('companyId')),
      code: String(formData.get('code') ?? '').trim(),
      name: String(formData.get('name') ?? '').trim(),
    });
  } catch (e) {
    fail(ORG, e);
  }
  ok(ORG);
}

export async function createLeaveTypeAction(formData: FormData) {
  const s = await getSession();
  let created: { id: string };
  try {
    created = await createLeaveType(s, {
      code: String(formData.get('code') ?? '').trim().toUpperCase(),
      name: String(formData.get('name') ?? '').trim(),
      paid: formData.get('paid') === 'on',
      // Leave Type master page (feedback 097de541): the add-type form now carries an optional Description and
      // a Status select (active|inactive, default active). The service trims the description (empty ⇒ null).
      description: String(formData.get('description') ?? '').trim(),
      active: formData.get('active') !== 'inactive',
      // Leave Unit Configuration (e4980382): the add-type form carries a Day/Hour select beside "Paid".
      // Anything other than 'hour' falls back to 'day' (default), so an absent field ⇒ Day.
      leaveUnit: formData.get('leaveUnit') === 'hour' ? 'hour' : 'day',
      // Leave type categories (030d6d8d): a category posted by the form is passed through as posted (createLeaveType
      // refuses a forged value; this cast names the field's intended type and checks nothing). a32e894e Stage 1: the
      // one "+ Add New Leave" posts none, so the field is absent and the database's rule fills the category.
      category: formData.has('category') ? (String(formData.get('category') ?? '') as LeaveCategory) : undefined,
    });
  } catch (e) {
    // 8cc268c4: the add form lives in the Entitlements workspace's "Add Leave Type" dialog now, so both
    // outcomes land back on the Entitlements tab (the old ok/fail(LEAVE) pointed at the read-only Types tab).
    // The ?error= banner is mirrored inside the still-open dialog by the page.
    fail(ENTITLEMENTS, e);
  }
  // 16282297 phase B — success continues into the new type's three-step set-up (Basic Leave Info → Entitlement
  // Tables → Review, app/admin/leave-config/types/setup). The step lives in the URL; leaving part-way keeps what was
  // saved, and the type is on the list from this moment. Complete opens it on its own screen.
  revalidatePath(ENTITLEMENTS);
  redirect(leaveTypeSetupHref(created.id, 'basic'));
}

/** ADR-0038 carry-forward expiry: an empty month/day field means "no expiry" → null. */
const carryExpiryField = (raw: FormDataEntryValue | null): number | null => {
  const n = Number(raw ?? '');
  return raw != null && String(raw) !== '' && Number.isFinite(n) ? n : null;
};

/** R4 Build #1: read the carry-expiry mode from the form, constrained to the two valid values (default
 *  'date' for back-compat when the field is absent). The 1..12 months range is validated in core/admin.ts. */
const carryExpiryMode = (fd: FormData): 'date' | 'months' =>
  fd.get('carryForwardExpiryMode') === 'months' ? 'months' : 'date';

/**
 * Carry-forward enhancement — only send a carry boolean when the carry block was actually rendered for
 * this policy (the ANNUAL-only block emits a hidden `carryBlockRendered=1` marker). With the marker we
 * map an unchecked checkbox to `false`; WITHOUT it we return undefined so the service omits the key and
 * the back-compat `carryForwardMax > 0` default is preserved — preventing a non-ANNUAL edit (which never
 * renders the block) from silently flipping carry off. */
const carryFlagField = (fd: FormData, name: string): boolean | undefined =>
  fd.get('carryBlockRendered') == null ? undefined : fd.get(name) === 'on';

/**
 * Feedback b81d3c52 — Rounding Method (Entitlements → leave type → General → Earning Method). TRI-STATE
 * (this ticket), mirroring `serviceBandsField` exactly, so the Rounding Method REMEMBERS itself on its own
 * instead of riding a hidden input on every unrelated form (the footgun the codebase itself flagged):
 *  - marker `roundingMethodRendered` ABSENT ⇒ `undefined` = PRESERVE (the form did not render the Rounding
 *    dropdown — Carry Forward / Eligibility inline edit — so the writer keeps the stored value);
 *  - marker present + a choosable method ⇒ that value = SET;
 *  - marker present + anything else (incl. 'none') ⇒ `null` = explicit CLEAR (omit the key).
 * Only the form that actually renders the dropdown (Earning Method) posts the marker.
 *
 * a76bbe93 — NO FORM RENDERS IT ANY MORE. The earning form shows the stored Earned to Date rule read-only and
 * edits only the Entitlement rounding, so it posts no `roundingMethodRendered`, and every save PRESERVES
 * `rounding_*`. The three parsers stay, unchanged, so a posted marker keeps its meaning and the service's
 * tri-state contract is untouched (test/leave-rounding-persistence.test.ts still drives it directly).
 *
 * 8fec719e narrowed the accepted set to the TWO the reporter now has: 'custom' = SET, anything else
 * (including 'none' and the three retired methods) = CLEAR. The add-entitlement form no longer renders a
 * rounding control at all, so the JSONB surface has no writer left — rounding is a leave-TYPE rule.
 */
const roundingMethodField = (fd: FormData): 'custom' | null | undefined => {
  if (fd.get('roundingMethodRendered') == null) return undefined;
  const v = String(fd.get('roundingMethod') ?? '');
  return v === 'custom' ? 'custom' : null;
};

/**
 * 8fec719e — the custom rounding table, posted as ONE JSON field and riding the SAME
 * `roundingMethodRendered` marker as the dropdown it belongs to (the `roundingThresholdField` precedent
 * directly below, for the same reason: the table is part of the rounding configuration, not a setting
 * that outlives it).
 *
 * Marker present + rows ⇒ the parsed array. Marker present + blank / `[]` ⇒ null = CLEAR. Marker absent ⇒
 * undefined = PRESERVE.
 *
 * A MALFORMED JSON STRING IS `undefined`, NOT `null` — the `serviceBandsField` precedent verbatim: a
 * client-side bug must not silently wipe a table an administrator spent time building. A table that DOES
 * parse but is self-contradictory is a different case and is refused loudly by `setLeaveTypeRules`.
 */
const roundingBandsField = (fd: FormData): RoundingBand[] | null | undefined => {
  if (fd.get('roundingMethodRendered') == null) return undefined;
  const raw = fd.get('roundingBands');
  if (raw == null || String(raw) === '') return null;
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return undefined;
    return parsed.length === 0 ? null : (parsed as RoundingBand[]);
  } catch {
    return undefined;
  }
};

/**
 * 845903a3 (r313) — the ENTITLEMENT rounding rule, the exact twin of the two parsers above with its OWN
 * marker (`entitlementRoundingMethodRendered`). A separate marker is not tidiness: the two rules are
 * rendered by the same form today, but a form that renders one and not the other must preserve the one
 * it did not show, and sharing a marker would silently clear it. That is the tri-state footgun
 * `roundingMethodField`'s own header describes.
 *
 * A malformed JSON string is `undefined` (PRESERVE), never `null` (CLEAR) — the serviceBandsField
 * precedent, for the same reason: a client-side bug must not wipe a table somebody spent time building.
 */
const entitlementRoundingMethodField = (fd: FormData): 'custom' | null | undefined => {
  if (fd.get('entitlementRoundingMethodRendered') == null) return undefined;
  return String(fd.get('entitlementRoundingMethod') ?? '') === 'custom' ? 'custom' : null;
};

const entitlementRoundingBandsField = (fd: FormData): RoundingBand[] | null | undefined => {
  if (fd.get('entitlementRoundingMethodRendered') == null) return undefined;
  const raw = fd.get('entitlementRoundingBands');
  if (raw == null || String(raw) === '') return null;
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return undefined;
    return parsed.length === 0 ? null : (parsed as RoundingBand[]);
  } catch {
    return undefined;
  }
};

/**
 * Feedback 9f5164d8 — the custom decimal threshold, riding the SAME `roundingMethodRendered` marker as the
 * dropdown it belongs to. It is not a second tri-state: the threshold is part of the rounding
 * configuration, so a form that does not render the rounding control preserves both, and a form that does
 * render it decides both together.
 *
 * Marker present + a parseable number ⇒ SET. Marker present + blank / unparseable ⇒ null = CLEAR, which is
 * exactly what "Customize decimal thresholds" being unticked means: use the standard rule. The bounds are
 * NOT enforced here — `setLeaveTypeRules` throws a readable, localizable error for an out-of-range value,
 * and silently swallowing it here would let a typo save as "standard rule" without telling anyone.
 */
const roundingThresholdField = (fd: FormData): number | null | undefined => {
  if (fd.get('roundingMethodRendered') == null) return undefined;
  const raw = String(fd.get('roundingThreshold') ?? '').trim();
  if (raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

/**
 * Leave Entitlement Rules Engine — the band editor always renders a hidden `serviceBandsRendered=1` marker
 * plus a `serviceBands` JSON field (exact carryBlockRendered/carryFlagField precedent above). Marker absent
 * ⇒ undefined (preserve on update; no-op on create). Marker present + empty array ⇒ null (clear). Marker
 * present + rows ⇒ the parsed array (service validates the shape). A malformed JSON string is treated as
 * undefined (preserve) so a client-side bug can't accidentally wipe existing bands — the replace path's own
 * validation catches a genuinely bad shape that DOES parse.
 */
const serviceBandsField = (fd: FormData): ServiceBand[] | null | undefined => {
  if (fd.get('serviceBandsRendered') == null) return undefined;
  const raw = fd.get('serviceBands');
  if (raw == null || String(raw) === '') return null;
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return undefined;
    if (parsed.length === 0) return null;
    return parsed as ServiceBand[];
  } catch {
    return undefined; // malformed JSON ⇒ preserve rather than silently clear
  }
};


/**
 * Feedback 9d8cf621 — "Employee Selection" fan-out. The add-entitlement form now offers MULTI-select
 * companies + grades (removable chips). On save we create one leave_policy per (company × grade) combination
 * so a single HR action can scope one entitlement to several companies/grades at once. An empty companies
 * axis ⇒ [null] (group default / all companies); an empty grades axis ⇒ [null] (all grades) — i.e. today's
 * single group-default row when nothing is selected. Each createLeavePolicy appends its OWN
 * `leave-policy.created` DomainEvent (substrate discipline — one event per created row, correct by
 * construction). The band editor's per-range Carry-Forward Days / Carry-Forward Expiry / Maximum Balance Days
 * ride the serviceBands JSON untouched.
 */

/**
 * Feedback 9d8cf621 — live "entitled employees" count next to the Employee-Selection chips. READ-ONLY
 * (no DomainEvent). Returns the number of active employees the currently-selected companies/grades cover.
 */
export async function countEmployeesInScopeAction(p: {
  companyIds: string[];
  gradeIds: string[];
}): Promise<number> {
  const s = await getSession();
  return countEmployeesInScope(s, { companyIds: p.companyIds, gradeIds: p.gradeIds });
}

/**
 * THE TYPE-LEVEL RULE EDITOR (9816a5ad step 2). Writes the five consolidated settings to the leave TYPE.
 *
 * This replaces what the Earning Method and Carry Forward Policy sub-steps used to do. They were "front
 * doors" onto a per-company/grade `leave_policy` row; once step 2 repoints the engines at `leave_type`,
 * writing a policy row changes nothing the calculation reads — a form that saves successfully and has no
 * effect, which is worse than no form at all.
 *
 * TRI-STATE, PER SUB-FORM. Earning Method and Carry Forward are separate forms editing disjoint halves of
 * one row, so each posts a marker naming the half it rendered and only that half is forwarded. Without
 * that, an earning-only save would clear the carry configuration. The old front doors solved this by
 * re-posting the other half as hidden inputs; markers are the same idea without the footgun of a stale
 * hidden value overwriting a concurrent edit.
 */
export async function setLeaveTypeRulesAction(formData: FormData) {
  const s = await getSession();
  const t = await getTranslations('admin');
  // 3ac01b97 — the form is read by `leaveTypeRulesFromForm` below, shared with the tab's one Save.
  const params = leaveTypeRulesFromForm(formData);
  const id = params.id;

  let saved = { unconfiguredCleared: false };
  try {
    saved = (await setLeaveTypeRules(s, params)) ?? { unconfiguredCleared: false };
  } catch (e) {
    // r303 (05db6aa7) — the ERROR, not its message. `fail()` reads `.message` off what it is given, so passing
    // the string put `?error=undefined` in the URL and every refusal of this form (the rounding table's
    // row-by-row sentences included) reached the operator as the word "undefined".
    if (e instanceof LeaveTypeRuleError) return failEntitlements(e, id);
    throw e;
  }
  // bc36c768 — THE CATCH-UP, AFTER THE CONFIG WRITE HAS COMMITTED, never inside it.
  //
  // This is the moment balances move, and it is the promise the NOT-CONFIGURED state is made of: an
  // employee hired while the type was unconfigured was credited +0.00 and lost nothing, because saving
  // the earning method credits everything owed as a single upward top-up, here and now. Without this the
  // under-credit would sit there indefinitely, waiting for some unrelated profile edit to fix it.
  //
  // ORDERING IS LOAD-BEARING, not stylistic: each per-employee recalc inside the cohort opens its OWN
  // transaction and reads the COMMITTED rules. Calling it inside setLeaveTypeRules would have every
  // employee reproject against the configuration this save just replaced. A test asserts the ordering.
  //
  // Best-effort, exactly like the scheme-cohort precedent at upsertSchemeEntitlementAction: the
  // configuration is saved and must stay saved; the recalc is idempotent and self-heals on the next
  // trigger, so a failure here must not turn a successful save into an error banner.
  if (saved.unconfiguredCleared) {
    try {
      // Bulk-job conversion: the same catch-up in the background (core/leave-follow-up-worker.ts), one employee per
      // step, admitted at the same moment with the same as-at date. Without a signed-in user it still runs here.
      if (s.userId) await createLeaveRecalcJob(s, { leaveTypeId: id, trigger: 'leave_type_rules', asOf: todayInKualaLumpur() });
      else await reprojectEntitlementForLeaveTypeCohort(s, { leaveTypeId: id, trigger: 'leave_type_rules' });
    } catch (e) {
      console.error(`leave-type cohort catch-up failed for leave type ${id}:`, e);
    }
  }
  // r299 render check — the key lives at admin.leave.entitlementUpdatedToast; `t` here is the `admin`
  // namespace, so the bare key threw MISSING_MESSAGE on every earning / carry save and the toast showed the
  // raw key path (pre-existing on main@60a40452, found by rendering the Annual Leave switch save).
  okEntitlements(t('leave.entitlementUpdatedToast'), id);
}

/**
 * 3ac01b97 — WHAT THE EARNING METHOD OR CARRY FORWARD CARD POSTED, AS THE `setLeaveTypeRules` CALL IT ASKS FOR. Shared by
 * `setLeaveTypeRulesAction` above and by the tab's one Save (`saveLeaveTypeTabAction`), so the markers mean the same
 * thing whichever button sent the card. Not exported: every export of a 'use server' module is a callable action.
 */
function leaveTypeRulesFromForm(formData: FormData): Parameters<typeof setLeaveTypeRules>[1] {
  const id = String(formData.get('leaveTypeId') ?? '');
  const num = (name: string): number | null | undefined => {
    if (formData.get(name) == null) return undefined;
    const raw = String(formData.get(name) ?? '');
    if (raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };
  const earningRendered = formData.get('earningRendered') != null;
  const carryRendered = formData.get('carryBlockRendered') != null;
  // r299 (3de1453a) — "This is our Annual Leave", on its OWN marker. The Earning Method form renders the
  // switch only where the administrator may change it; where it is locked (another type already is Annual
  // Leave, the type is classified as something else, or it is Annual Leave by its code) it posts NO marker,
  // so the role is untouched. The value is a hidden '1' / '0' rather than a checkbox's presence, because a
  // switch the form disables while an earned method is chosen would otherwise post nothing and read as OFF.
  const annualLeaveRendered = formData.get('annualLeaveRendered') != null;
  return {
    id,
    ...(annualLeaveRendered ? { isAnnualLeave: formData.get('isAnnualLeave') === '1' } : {}),
    // Earning half — method + rounding. roundingMethodField already carries its own tri-state marker.
    ...(earningRendered
      ? {
          accrualMethod: String(formData.get('method') ?? '') || null,
          // bc36c768 — the accrual day rides the earningRendered marker, like the method it belongs to.
          // `num` returns undefined when the FIELD IS ABSENT, and the editor renders it only for Monthly
          // Accrual — so `?? null` deliberately CLEARS the stored day whenever the earning form saves
          // any other choice. That is the intent: a credit day that belongs to a cadence this type no
          // longer uses must not linger, waiting to surprise whoever switches back to monthly.
          accrualDay: num('accrualDay') ?? null,
          // NOT `?? null`. roundingMethodField already carries its own tri-state: undefined means the
          // dropdown was not rendered, which the service reads as PRESERVE. Coercing that to null would
          // clear the stored rounding for any form that ever stops rendering the control.
          roundingMethod: roundingMethodField(formData),
          // 9f5164d8 — the threshold rides the same marker as the dropdown, for the same reason and with
          // the same NOT-`?? null` discipline. 8fec719e retired 'nearest_half' as a choice, so the editor
          // no longer renders the field and this now reads as a CLEAR whenever the rounding form saves —
          // deliberately: a threshold that belongs to a method nobody can pick must not linger.
          roundingThreshold: roundingThresholdField(formData),
          // 8fec719e — the custom rounding table, on the SAME marker as the method it belongs to.
          roundingBands: roundingBandsField(formData),
        }
      : {}),
    // 845903a3 (r313) — the ENTITLEMENT rounding rule, on its OWN marker rather than inside the
    // `earningRendered` block above. It is rendered by the same form today, but the two are separate
    // purposes and a form that ever renders one without the other must preserve the one it did not
    // show. Reading its own marker is what makes that true by construction instead of by arrangement.
    entitlementRoundingMethod: entitlementRoundingMethodField(formData),
    entitlementRoundingBands: entitlementRoundingBandsField(formData),
    // Carry half — enable flag, cap, expiry mode and both expiry shapes, plus the max-balance cap.
    ...(carryRendered
      ? {
          carryForwardEnabled: formData.get('carryForwardEnabled') === 'on',
          carryForwardMax: num('carryForwardMax') ?? null,
          // 7cd914b1 — an EMPTY string posts as null, which CLEARS the percentage. That is deliberate:
          // Fixed Maximum and None both post it empty, so a stored percentage cannot survive a switch
          // away from percentage mode and quietly keep winning the resolution.
          carryForwardPercent: num('carryForwardPercent') ?? null,
          carryForwardExpiryMode: carryExpiryMode(formData),
          carryForwardExpiryMonths: carryExpiryField(formData.get('carryForwardExpiryMonths')),
          carryForwardExpiryMonth: carryExpiryField(formData.get('carryForwardExpiryMonth')),
          carryForwardExpiryDay: carryExpiryField(formData.get('carryForwardExpiryDay')),
          carryForwardIncludeEarned: formData.get('carryForwardIncludeEarned') === 'on',
          maxBalanceDays: num('maxBalanceDays'),
        }
      : {}),
  };
}


/**
 * Restructure Service-Based Leave Entitlements — save one grade's three service-band figures for a company
 * from the company-driven Service Based Entitlements table. The first save for a company materialises the
 * whole company scope so the untouched grades never silently drop to zero (ADR-0066 short-circuit); the
 * edited grade is recalculated in place. Everything is orchestrated over the existing createLeavePolicy /
 * updateLeavePolicy writers in core (no new writer primitive) — see saveServiceEntitlement.
 *
 * 9816a5ad UNMOUNTED it: Service Based Entitlements maintains BENEFIT SCHEMES now, so no screen posts here.
 * Kept rather than deleted because it is the only writer that materialises a company's whole grade scope on
 * first save — the ADR-0066 short-circuit guard test/service-based-entitlement.test.ts pins — and grade-level
 * policies still resolve for anyone no scheme covers. Delete it together with core/saveServiceEntitlement if
 * a later round retires grade-level entitlement outright.
 */


/** feedback 2c7c6385 (Run Earned Accrual button): the scope the HR admin picked in the review card. An
 *  empty array on any axis ⇒ "all" on that axis (matches countEmployeesInScope). `year` selects the leave
 *  year → asOf (asOfForLeaveYear: current=to-date, past/future=full cycle). */
export type EarnedAccrualScope = {
  year: number;
  companyIds: string[];
  gradeIds: string[];
  leaveTypeIds: string[];
};

/**
 * feedback 2c7c6385 — PREVIEW (dry-run) for the "Run Earned Accrual" review card. Computes the EXACT same
 * grouped breakdown a real run would, WITHOUT writing anything (no ledger rows, no audit event). RLS scopes
 * the underlying reads to the session's visible companies, so a group admin cannot preview outside their
 * companies even if they hand-craft a companyId. READ-ONLY (the dryRun engine appends no event).
 */
export async function previewEarnedAccrualAction(
  scope: EarnedAccrualScope,
): Promise<{ rows?: EarnedAccrualGroup[]; asOf?: string; error?: string }> {
  // r301 (parent hand-fix) — requireAdmin, not getSession: the page is admin-only but a server action is its own
  // endpoint, and accrueEarnedLeave carries no admin check. The same hole 4b0e76ae closed on openLeaveYearAction.
  const s = await requireAdmin();
  try {
    const asOf = asOfForLeaveYear(scope.year, todayInKualaLumpur());
    const { breakdown } = await accrueEarnedLeave(s, {
      asOf,
      companyIds: scope.companyIds,
      gradeIds: scope.gradeIds,
      leaveTypeIds: scope.leaveTypeIds,
      dryRun: true,
    });
    return { rows: breakdown, asOf };
  } catch (e) {
    return { error: publicErrorMessage(e) };
  }
}

/** ADR-0040 (2D-1) + feedback 2c7c6385: top earned policies up to the accrued amount for the selected leave
 *  year, narrowed to the chosen scope. Idempotent — admins can run it any time; a re-run grants nothing more
 *  (the monthly cron scripts/accrue-earned.ts calls the same engine unscoped). Returns {granted, forfeits}
 *  so the review card can surface "N generated" (a 2nd run visibly shows 0). No redirect — the client card
 *  toasts + refreshes — the pattern grantAdHocLeaveAction used before 38f1fd40 retired it. */
export async function runEarnedAccrualAction(
  scope: EarnedAccrualScope,
): Promise<{ job?: LeaveCohortJobProgress; error?: string }> {
  const s = await requireAdmin();
  try {
    const asOf = asOfForLeaveYear(scope.year, todayInKualaLumpur());
    // Runs in the background (core/leave-cohort-worker.ts), one batch of employees per short transaction; the card
    // follows the job and shows the same "{granted} generated, {forfeits} forfeits" toast when it finishes.
    const job = await createEarnedAccrualJob(s, {
      asOf,
      companyIds: scope.companyIds,
      gradeIds: scope.gradeIds,
      leaveTypeIds: scope.leaveTypeIds,
    });
    return { job };
  } catch (e) {
    if (e instanceof Error && e.message === LEAVE_COHORT_ALREADY_RUNNING) return { error: (await getTranslations('admin.leave.processingJob'))('alreadyRunning') };
    return { error: publicErrorMessage(e) };
  }
}

// 1e4eb8af — setCompanyLeaveCycleAction is GONE with the Application Rules tab that hosted its only form.
// The per-COMPANY calendar-vs-anniversary card was a second place to decide the same thing the per-TYPE
// Leave Year Type override decides (Custom Settings → Leave Year Configuration), and that override's three
// explicit choices (a2a / a2c / c2c) cover every shape the company card offered. Nothing posts the action
// any more, so it is removed rather than left dangling; core/admin.setCompanyLeaveCycle is UNCHANGED and
// still the write path — stored company cycles keep driving types left on "Company default".

/** Feedback request 31474452 / R64 08bc6841: the half-day-deduction toggle, one company per post.
 *  RETIRED BY 10e96227 — the card is now ONE multi-select plus ONE Save, so nothing posts a single
 *  company any more and the action is removed rather than left dangling (the r100
 *  saveLeaveApprovalPolicyAction precedent: a server action retires WITH the screen that was its only
 *  caller). `core/admin.setLeaveHalfDayFullDeduction` is UNCHANGED and deliberately kept — it is the
 *  single-company primitive the behavioural tests drive directly; only its form wrapper is gone.
 *  Replaced by setLeaveHalfDayFullDeductionCompaniesAction below. */

/**
 * 10e96227 — the half-day-deduction card saves the WHOLE company set in one post.
 *
 * The reporter's complaint was arithmetic: eight companies meant eight rows and eight Saves to express
 * one decision. The multi-select posts every selected company under the same `companyIds` field (the
 * house convention — cf. the festive-grant company picker above), so the whole rule arrives as one
 * statement of intent and the core write turns the ones NOT posted off.
 *
 * `getAll` with no selection yields `[]`, which is a MEANINGFUL value here, not a missing one: it means
 * "applies nowhere", the same thing every box unticked meant before. That is why there is no guard
 * rejecting an empty post — treating empty as "nothing to do" would make it impossible to turn the last
 * company off, which is exactly the state the old per-row UI could reach trivially.
 */
export async function setLeaveHalfDayFullDeductionCompaniesAction(formData: FormData) {
  const s = await getSession();
  try {
    await setLeaveHalfDayFullDeductionCompanies(s, {
      companyIds: formData.getAll('companyIds').map(String).filter(Boolean),
    });
  } catch (e) {
    // a6fe37fc ROUND 5 (cutover) — RETURNS TO WHERE THE CARD IS, not to the leave type screen. This is a
    // COMPANY decision that used to be drawn once per leave type on the Leave types page; returning to
    // ENTITLEMENTS would drop the administrator on a screen that no longer shows the setting they just
    // changed — and, on the error path, would show a message about a form they can no longer see.
    // r281 (a73d1e14) — SPECIAL_SETTING, not COMPANY_RULES. The card moved to a heading of its own (the
    // reporter's "Special Setting" row) and the return address moves WITH it, for exactly the reason it
    // moved off ENTITLEMENTS in the first place.
    fail(SPECIAL_SETTING, e);
  }
  ok(SPECIAL_SETTING);
}

// b1b81a08 — createJobGradeAction / updateJobGradeAction / archiveJobGradeAction / deleteJobGradeAction and
// their gradeReturnAnchor helper are GONE. Grade master data is no longer maintained from Leave Config, so
// there is no leave-type panel to return to: the grid on Settings → System Labels → Organisation Labels
// calls saveJobGradesGridAction / removeJobGradeGridAction (app/admin/settings/actions.ts), which are
// value-returning (per-row errors) rather than redirecting, and which gate on requireAdmin. The core
// mutations in core/admin.ts are unchanged and are what both surfaces have always called.


// ── Public holidays ──
/** Preserve the active country/year/group filter across the redirect so the admin stays in context.
 *  (R18 a519a96e: `group` keeps the per-group effective-calendar view open across row edits.)
 *
 *  9da61c86 — and the PAGE with them. The list pages now, and every row's Save and Delete post through
 *  here; without the page in the redirect, editing the third holiday on page 4 drops the admin back on
 *  page 1 and they have to find their place again. The page rides as `filterPage` / `filterSize` for the
 *  same reason country and year do: a server action reads the form, never the address it was posted
 *  from. The page's hidden fields are the other half of this contract — neither half works alone. */
function holidaysPath(
  formData: FormData,
  /** Where the row the admin just touched actually IS — see holidayFollowPath. */
  over: { country?: string; year?: string; page?: number } = {},
): string {
  const sp = new URLSearchParams();
  const country = over.country ?? String(formData.get('filterCountry') ?? '').trim();
  const year = over.year ?? String(formData.get('filterYear') ?? '').trim();
  const group = String(formData.get('filterGroup') ?? '').trim();
  const page = over.page !== undefined ? String(over.page) : String(formData.get('filterPage') ?? '').trim();
  const size = String(formData.get('filterSize') ?? '').trim();
  if (country) sp.set('country', country);
  if (year) sp.set('year', year);
  if (group) sp.set('group', group);
  // page 0 is the bare screen, so it is written only when it is not the first page — the same rule the
  // pager's own links follow.
  if (page && page !== '0') sp.set('page', page);
  // The size is written only when the READER chose one. The hidden field always carries the resolved
  // default, so echoing it unconditionally turned a bare /admin/holidays into ?size=25 on the first Save —
  // an address that says a choice was made when none was, and (on the client pager's rule) an arrival that
  // is no longer bare. The page therefore posts filterSize only when the address already carries a size.
  if (size) sp.set('size', size);
  const qs = sp.toString();
  return qs ? `${HOLIDAYS}?${qs}` : HOLIDAYS;
}

/**
 * The address that PUTS THE ROW THE ADMIN JUST SAVED IN FRONT OF THEM (9da61c86 fix pass).
 *
 * holidaysPath alone returns you to the page you posted from, which is right for a Save that changes a
 * name and wrong for the two writes that MOVE a row. The master is ordered by date and now sliced at 25:
 * add a holiday for next year from page 1 and it lands on the last page, edit a date and the row jumps
 * pages. Both looked like "the product did nothing" — the reporter's Add New requirement is that "the new
 * record should be reflected in the list automatically", and a success toast over an unchanged table is
 * the opposite of that.
 *
 * So the row is looked up in the SAME list the screen builds (core listHolidays under the same filter,
 * same order) and its index becomes the page. Two consequences worth stating:
 *   · A FILTER THAT EXCLUDES THE ROW IS DROPPED, because no page number can show a row the filter hides.
 *     Only the filter that actually excludes it: adding a 2027 holiday while filtered to 2026 clears the
 *     year and keeps the country.
 *   · The lookup costs one extra query per create/edit — a list this screen already runs on every render.
 * A row that cannot be found at all (deleted from another tab between the write and the read) answers
 * page one rather than a negative page, exactly as pageOfIndex does for the client grids.
 */
async function holidayFollowPath(
  s: Awaited<ReturnType<typeof getSession>>,
  formData: FormData,
  id: string,
  /** The row's country — omitted by update, where scope is immutable and cannot leave the filter. */
  rowCountry: string | undefined,
  /** The row's date as posted (YYYY-MM-DD); its year is what the year filter is checked against. */
  rowDate: string,
): Promise<string> {
  const filterCountry = String(formData.get('filterCountry') ?? '').trim();
  const filterYear = String(formData.get('filterYear') ?? '').trim();
  const size = parsePageSize(String(formData.get('filterSize') ?? '') || undefined);
  const rowYear = /^(\d{4})-/.exec(rowDate)?.[1] ?? '';
  const country = rowCountry && filterCountry && filterCountry !== rowCountry ? '' : filterCountry;
  const year = rowYear && filterYear && filterYear !== rowYear ? '' : filterYear;
  const rows = await listHolidays(s, {
    country: country || undefined,
    year: year ? Number(year) : undefined,
  });
  // 2f9fa1de — the screen pages over SETS (one line per multi-state holiday), so the row is found in the same grouping.
  const page = pageOfIndex(
    groupHolidaySets(rows).findIndex((r) => r.ids.includes(id)),
    size,
  );
  return holidaysPath(formData, { country, year, page });
}

/** What a holiday save tells the dialog (def44f29). Returned, never redirected — see saveHolidayAction. */
export type HolidaySaveResult = { ok: true; path: string } | { ok: false; error: string };

/**
 * def44f29 — Add or Edit a holiday from the dialog over the list (app/admin/holidays/holiday-dialog.tsx).
 * One action for both: no `id` posted means an insert, an `id` means an update of that row. It REPLACED
 * createHolidayAction + updateHolidayAction, which redirected — the shape the movement-type dialog
 * (1b87e8a0) retired for the same reason: a redirect navigates the route out from under an open dialog,
 * and on a REFUSAL (a duplicate date, a state the pack does not know, a scope the row cannot take) it
 * would close the dialog and throw away everything the admin had typed. Returning `{ ok: false, error }`
 * keeps the dialog open with the typing intact and paints the reason inside it.
 *
 * ON SUCCESS THE PATH COMES BACK instead of being redirected to, and the island navigates there itself.
 * It is the same holidayFollowPath the redirect used to carry (9da61c86: land on the page that SHOWS the
 * row, dropping only a filter that would hide it), so adding next year's holiday from page 1 still puts
 * the new row in front of the admin. The hidden filter fields (filterCountry / filterYear / filterPage /
 * filterSize) travel inside the dialog's form for that reason — holidaysPath reads them from formData.
 *
 * NATIONAL / STATE. `state` posted as '' means national; a state label means that state. NOT POSTED AT ALL
 * means "leave it alone": the edit dialog omits the field on a business-group / holiday-group row, whose
 * scope is fixed — and updateHoliday refuses a change on such a row independently, so a forged field
 * cannot get past this presence check. On an insert an absent field is simply national.
 *
 * 66b8f5a8 / 3e831868 — Holiday Code + Description are not collected: omitting them makes the service
 * PRESERVE their stored values (updateHoliday treats undefined as "leave unchanged").
 *
 * `requireAdmin()` stays OUTSIDE the try: a caller with no admin role is not a message to paint in a
 * dialog, it is a request that must fail.
 */
export async function saveHolidayAction(
  _prev: HolidaySaveResult | null,
  formData: FormData,
): Promise<HolidaySaveResult> {
  const s = await requireAdmin();
  const id = String(formData.get('id') ?? '').trim();
  const country = String(formData.get('country') ?? 'MY');
  const holidayDate = String(formData.get('holidayDate') ?? '');
  const state = formData.has('state') ? String(formData.get('state') ?? '').trim() || null : undefined;
  // 2f9fa1de — National / State is a multi-select. `statesPosted` says the picker was on the form, so no `states`
  // at all means National; without it the older single `state` field (or nothing: leave the scope alone) applies.
  //
  // 66b9acc6 (stage 3) — NATIONAL IS CHOSEN, NOT LEFT BLANK. The picker posts `statesNational` (and no `states`) when
  // every state is ticked ("Select all (National)") or the country has no states; that is one National row. The
  // marker with NO state and no National is refused here, in the dialog, before the service refuses it too
  // (core/admin.ts holidayScopeStates).
  const states: (string | null)[] | undefined = formData.has('statesPosted')
    ? formData.get('statesNational') === '1'
      ? [null]
      : formData.getAll('states').map((v) => String(v).trim()).filter(Boolean)
    : undefined;
  if (states && states.length === 0) {
    const t = await getTranslations('admin.holidays');
    return { ok: false, error: t('statesRequired') };
  }
  // 2f9fa1de — "Gazetted Public Holiday" is the stored `tentative` flag inverted (gazetted = !tentative). The box
  // shows for Public Holidays only; when it was not on the form, an edit leaves the flag alone and an add is gazetted.
  const tentative = formData.has('gazettedPosted')
    ? formData.get('gazetted') !== 'on'
    : formData.has('tentative')
      ? formData.get('tentative') === 'on'
      : id
        ? undefined
        : false;
  // 2f9fa1de — a Company Holiday belongs to a Holiday Group, chosen as `group:<id>` on Add (an existing row's scope
  // is fixed). The service refuses a Company Holiday with no company or group. The dialog offers no company: a
  // company-scoped row replaces that company's whole calendar for the year (core/holidays.ts Step 1).
  const owner = String(formData.get('scopeOwner') ?? '').trim();
  const holidayGroupId = owner.startsWith('group:') ? owner.slice('group:'.length) : null;
  const fields = {
    holidayDate,
    name: String(formData.get('name') ?? ''),
    holidayType: String(formData.get('holidayType') ?? 'public'),
    active: formData.get('active') === 'on',
    // ADR-0063: a provisional date for a not-yet-gazetted holiday (still counts as a holiday).
    tentative,
  };
  let rowId = id;
  try {
    if (id) {
      await updateHoliday(s, { id, ...fields, state, states });
    } else {
      // 66b9acc6 (stage 2) — the Holiday Groups ticked in the dialog's "Add to Holiday Groups" list (same transaction).
      const addToGroupIds = formData.getAll('addToGroups').map((v) => String(v).trim()).filter(Boolean);
      const created = await createHoliday(s, { country, ...fields, tentative: tentative ?? false, state: state ?? null, states, holidayGroupId, addToGroupIds });
      rowId = created.id;
    }
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
  revalidatePath(HOLIDAYS);
  // Editing a DATE moves the row: the master is ordered by date, so a corrected holiday can leave the page
  // it was saved from (and, with a year filter on, the view entirely). Follow it — an edit that appears to
  // delete the row is the same failure as an Add that appears to do nothing. Country is fixed on update,
  // so the country filter cannot be the one that hides an edited row.
  return { ok: true, path: await holidayFollowPath(s, formData, rowId, id ? undefined : country, holidayDate) };
}

export async function deleteHolidayAction(formData: FormData) {
  // Holiday security hotfix — requireAdmin() rather than the bare session, on every holiday and holiday-group
  // action. Row security on holiday / holiday_group / holiday_group_holiday checks is_admin() only on rows WRITTEN,
  // never on rows DELETED, so an ordinary member who POSTed one of these actions directly could remove holidays,
  // groups or a group's ticks. The core writers now refuse a non-administrator too (assertHolidayAdmin in
  // core/admin.ts); this is the outer gate, outside the try so a refusal is a redirect, not a message.
  // test/holiday-admin-only-hotfix.test.ts pins both.
  const s = await requireAdmin();
  const path = holidaysPath(formData);
  try {
    await deleteHoliday(s, { id: String(formData.get('id')) });
  } catch (e) {
    fail(path, e);
  }
  ok(path);
}

// ── Holiday groups (66b8f5a8 — dedicated Holiday Group tab + add/edit pages) ──
// 66b9acc6 (stage 2) — a group is its master fields plus the holidays ticked for each year (holidayIds → the
// holiday_group_holiday junction). The screen no longer has Member States, Kind or Parent Group, so these actions
// never pass them: the service keeps what is stored (it only shapes a year the group has not saved, owner decision D1).
export async function createHolidayGroupAction(formData: FormData) {
  const s = await requireAdmin();
  try {
    await createHolidayGroup(s, {
      name: String(formData.get('name') ?? ''),
      code: String(formData.get('code') ?? '') || null,
      description: String(formData.get('description') ?? '') || null,
      active: formData.get('active') === 'on',
      // 66b8f5a8: the ticked holidays from the master list.
      holidayIds: formData.getAll('holidayIds').map(String),
    });
  } catch (e) {
    fail(`${HOLIDAY_GROUPS}/new`, e);
  }
  ok(HOLIDAY_GROUPS);
}

export async function updateHolidayGroupAction(formData: FormData) {
  const s = await requireAdmin();
  const id = String(formData.get('id'));
  try {
    await updateHolidayGroup(s, {
      id,
      name: String(formData.get('name') ?? ''),
      code: String(formData.get('code') ?? '') || null,
      description: String(formData.get('description') ?? '') || null,
      active: formData.get('active') === 'on',
      holidayIds: formData.getAll('holidayIds').map(String),
    });
  } catch (e) {
    fail(`${HOLIDAY_GROUPS}/${id}`, e);
  }
  ok(HOLIDAY_GROUPS);
}

export async function deleteHolidayGroupAction(formData: FormData) {
  const s = await requireAdmin();
  try {
    await deleteHolidayGroup(s, { id: String(formData.get('id')) });
  } catch (e) {
    fail(HOLIDAY_GROUPS, e);
  }
  ok(HOLIDAY_GROUPS);
}

// 4b0e76ae — GENERATE ENTITLEMENT. The one surviving leave-year action, re-homed onto
// /admin/leave/generate: pick a year, press Generate, and the shipped openLeaveYear grant sweep posts that
// year's entitlement for every eligible employment. The engine is untouched — what never existed was a way
// to reach it. Until this item, the ONLY caller was the Leave Year Configuration screen's Start button
// (through setLeaveYearStatusAction's draft→open transition), and deleting that screen without giving the
// sweep a new home is how a year-end silently fails to open. test/leave-generate-page.test.ts pins that
// this action has exactly ONE caller and that the caller is the Generate page.
//
// ⚠️ requireAdmin(), NOT getSession() — THIS WAS A REAL HOLE, FIXED HERE. Until 4b0e76ae this action opened
// with `const s = await getSession()`, openLeaveYear carries no admin assertion anywhere in its body, and
// leave_ledger RLS gates on can_see_employment rather than on admin. So an ordinary member who POSTed this
// server action directly would have posted accrual grants for every employment they can see. Same
// correction dcd8e32f made on the sibling delete action, for the same reason. The redirect below is a UX
// gate, not authority — the guard is.
//
// Idempotent by construction: openLeaveYear's dedupe set is built from the ledger's existing accrual rows
// at the year start, NOT from any configuration table, so pressing Generate twice never double-grants and
// clearing leave_year_config (migration 0385) cannot cause one either.
// 93249794 GREW THIS ACTION RATHER THAN MINTING A SECOND ONE, and that is a deliberate choice about the
// guard above it. `test/leave-generate-page.test.ts` asserts this action has EXACTLY ONE caller, because
// losing its last caller is a year-end failure discovered in January. A new `runLeaveGenerationAction`
// beside it would have left this one uncalled and the guard asserting a fiction — the wizard would work
// and the assertion protecting the year-open would be protecting nothing. So the wizard posts HERE, the
// unscoped post is byte-identical to the plain button it replaces (no types picked, no criteria ⇒ the
// whole-tenant sweep), and there is still exactly one route from a browser to `openLeaveYear`.
//
// The body delegates to `runLeaveGeneration` (core/leave-generation.ts), which calls the SAME
// `openLeaveYear` and then writes the processing log. It does not re-derive a single day.
export async function openLeaveYearAction(formData: FormData) {
  const s = await requireAdmin();
  const t = await getTranslations('admin.leave');
  const year = Number(formData.get('year'));
  const targetMode = formData.get('targetMode') === 'individual' ? 'individual' : 'criteria';
  let job: LeaveCohortJobProgress;
  try {
    if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new Error('Invalid year');
    // r289 — THE POPULATION A PASTED EMPLOYEE ID RESOLVES AGAINST, read here rather than trusted from the
    // post: the same list step ③'s picker was filled from, so `EMP-0008` names the same person on submit
    // as it did in the live preview. Read ONLY in individual mode — the criteria path resolves nobody by
    // reference and must not pay for a list it will not look at.
    const pickPopulation = targetMode === 'individual' ? await listEmployeePickOptions(s) : [];
    // The run itself happens in the background (core/leave-cohort-worker.ts runs `runLeaveGeneration`'s phases in
    // batches of employees); this request only checks authority and enqueues. The page follows the job.
    const request: LeaveGenerationRequest = {
      year,
      // Empty ⇒ every type this sweep grants, exactly as the bare button did.
      leaveTypeIds: formData.getAll('leaveTypeIds').map(String).filter(Boolean),
      targetMode,
      // THE SHARED READER (core/org-criteria.ts). The hand-rolled alternative lists the field names itself,
      // so every axis added there has to be remembered in a second place — and the one that gets forgotten
      // posts fine, resolves to nothing, and narrows nobody.
      criteria:
        targetMode === 'criteria'
          ? orgCriteriaFromFields(
              (name) => formData.getAll(name).map(String),
              (name) => {
                const v = formData.get(name);
                return v == null ? null : String(v);
              },
            )
          : undefined,
      // r287 (ff1c935f) — TWO WAYS IN, ONE LIST OUT. Step ③ now offers a picker (hidden `employmentIds`
      // inputs, the MultiSelectPopover form contract) BESIDE the pasted block, which is kept: it is how a
      // bulk run is set up today. `mergeEmploymentSelection` is the SAME function the screen's live
      // preview calls on the SAME two fields, so the population confirmed on screen cannot differ from
      // the one this run grants to. Do not inline either half.
      //
      // r289 — …and over the SAME POPULATION the screen resolved against, which is what makes a pasted
      // Employee ID mean one person rather than two different things on the two sides of the submit. An
      // unresolved token is NOT dropped: it goes on to `resolveOrgCriteriaTargets` exactly as typed, so a
      // typo covers nobody instead of quietly making a twelve-person run into a ten-person one.
      employmentIds:
        targetMode === 'individual'
          ? mergeEmploymentSelection(
              formData.getAll('employmentIds').map(String),
              String(formData.get('employmentIdsRaw') ?? ''),
              pickPopulation,
            )
          : undefined,
    };
    job = await createLeaveGenerationJob(s, request);
  } catch (e) {
    fail(GENERATE, e instanceof Error && e.message === LEAVE_COHORT_ALREADY_RUNNING ? new Error(t('processingJob.alreadyRunning')) : e);
  }
  // r301 (e5018593) — the ONE message for both halves of the run is still composed from the result by
  // lib/leave-generation-message.ts, now by the page's progress panel when the job finishes (a failed earned
  // accrual still shows as its own error beside the success toast).
  redirect(`${GENERATE}?job=${job.id}`);
}

export async function assignRoleAction(formData: FormData) {
  const s = await getSession();
  try {
    await assignRole(s, {
      appUserId: String(formData.get('appUserId')),
      role: String(formData.get('role')) as
        | 'employee'
        | 'manager'
        | 'hr_admin'
        | 'super_admin'
        | 'payroll_partner'
        | 'performance_comp_partner'
        | 'performance_partner'
        | 'recruiting_partner',
      companyId: (formData.get('companyId') as string) || undefined,
    });
  } catch (e) {
    fail(usersReturn(formData), e);
  }
  ok(usersReturn(formData));
}

export async function revokeRoleAction(formData: FormData) {
  const s = await getSession();
  try {
    await revokeRole(s, { roleAssignmentId: String(formData.get('roleAssignmentId')) });
  } catch (e) {
    fail(usersReturn(formData), e);
  }
  ok(usersReturn(formData));
}

// ADR-0072 — invitation-only account creation. Invite by email + role (+ optional company scope);
// revoke a still-pending invitation. Group-admin gated in the service; RLS is the backstop.
export async function inviteUserAction(formData: FormData) {
  const s = await getSession();
  try {
    const standalone=formData.get('accountType')==='standalone';
    const personId=String(formData.get('personId')??'').trim();
    const fullName=String(formData.get('fullName')??'').trim();
    if(!standalone&&!personId)throw new Error('Select the person this invitation is for.');
    if(standalone&&!fullName)throw new Error('Enter the new user’s full name.');
    await inviteUser(s, {
      email: String(formData.get('email') ?? '').trim(),
      emailLocale:String(formData.get('emailLocale')??await getLocale()),
      role: String(formData.get('role') ?? 'employee'),
      companyId: formData.get('companyId')==='group'?null:(formData.get('companyId') as string)||null,
      ...(standalone?{fullName}:{personId}),
    });
  } catch (e) {
    fail('/admin/users/invite', e);
  }
  revalidatePath(USERS);
  revalidatePath('/admin/users/invite');
  redirect('/admin/users/invite?saved=1');
}

/** Archive (switch off) or restore a login — group-admin only, guarded in the service, RLS backstop. */
export async function archiveUserAction(formData: FormData) {
  const s = await getSession();
  try {
    await setAppUserArchived(s, {
      appUserId: String(formData.get('appUserId')),
      archived: archived(formData),
    });
  } catch (e) {
    fail(usersReturn(formData), e);
  }
  ok(usersReturn(formData));
}

/**
 * ADR-0082 §2.8 — give or take away one person's access to the assistant.
 *
 * A per-user grant ON TOP of the billable module, and both gates fail closed. It lives on the Users
 * screen rather than getting one of its own because "who may use this" is the same question that screen
 * already answers for roles — and a second screen for one toggle is a menu row nobody would find.
 */
export async function setAssistantGrantAction(formData: FormData) {
  const s = await getSession();
  const appUserId = String(formData.get('appUserId'));
  try {
    if (String(formData.get('granted')) === 'true') await grantAssistant(s, { appUserId });
    else await revokeAssistant(s, { appUserId });
  } catch (e) {
    fail(usersReturn(formData), e);
  }
  ok(usersReturn(formData));
}

export async function revokeInvitationAction(formData: FormData) {
  const s = await getSession();
  try {
    await revokeInvitation(s, { invitationId: String(formData.get('invitationId')) });
  } catch (e) {
    fail(USERS, e);
  }
  ok(USERS);
}

// ── Edit + state-aware remove actions (department actions are above) ──
const archived = (fd: FormData) => fd.get('archived') === 'true';

export async function updatePositionAction(fd: FormData) {
  const s = await getSession();
  try {
    await updatePosition(s, { id: String(fd.get('id')), title: String(fd.get('title') ?? '').trim(), jobFamily: (fd.get('jobFamily') as string) || undefined });
  } catch (e) { fail(ORG, e); }
  ok(ORG);
}
export async function archivePositionAction(fd: FormData) {
  const s = await getSession();
  try { await archivePosition(s, { id: String(fd.get('id')), archived: archived(fd) }); } catch (e) { fail(ORG, e); }
  ok(ORG);
}
export async function deletePositionAction(fd: FormData) {
  const s = await requireAdmin();
  try { await deletePosition(s, { id: String(fd.get('id')) }); } catch (e) { fail(ORG, e); }
  ok(ORG);
}

export async function updateCostCenterAction(fd: FormData) {
  const s = await getSession();
  try {
    await updateCostCenter(s, { id: String(fd.get('id')), code: String(fd.get('code') ?? '').trim(), name: String(fd.get('name') ?? '').trim() });
  } catch (e) { fail(ORG, e); }
  ok(ORG);
}
export async function archiveCostCenterAction(fd: FormData) {
  const s = await getSession();
  try { await archiveCostCenter(s, { id: String(fd.get('id')), archived: archived(fd) }); } catch (e) { fail(ORG, e); }
  ok(ORG);
}
export async function deleteCostCenterAction(fd: FormData) {
  const s = await requireAdmin();
  try { await deleteCostCenter(s, { id: String(fd.get('id')) }); } catch (e) { fail(ORG, e); }
  ok(ORG);
}

export async function createBusinessUnitAction(fd: FormData) {
  const s = await getSession();
  try {
    await createBusinessUnit(s, {
      companyId: String(fd.get('companyId')),
      code: String(fd.get('code') ?? '').trim(),
      name: String(fd.get('name') ?? '').trim(),
    });
  } catch (e) { fail(ORG, e); }
  ok(ORG);
}
export async function updateBusinessUnitAction(fd: FormData) {
  const s = await getSession();
  // 6fadb036: headEmploymentId tri-state (absent ⇒ untouched; empty ⇒ clear).
  const headRaw = fd.get('headEmploymentId');
  try {
    await updateBusinessUnit(s, {
      id: String(fd.get('id')),
      code: String(fd.get('code') ?? '').trim(),
      name: String(fd.get('name') ?? '').trim(),
      headEmploymentId: headRaw === null ? undefined : String(headRaw).trim() || null,
    });
  } catch (e) { fail(ORG, e); }
  ok(ORG);
}
export async function archiveBusinessUnitAction(fd: FormData) {
  const s = await getSession();
  try { await archiveBusinessUnit(s, { id: String(fd.get('id')), archived: archived(fd) }); } catch (e) { fail(ORG, e); }
  ok(ORG);
}

/**
 * 65b22c00 — see applyDefaultCycleSection.
 *
 * Enhance Company General Tab (bc5d4891): read each field, trim, and treat empty as an explicit clear
 * (empty string -> the service normalizes to null). Website format is validated in the service.
 */
async function applyCompanyDetailsSection(s: Session, fd: FormData): Promise<void> {
  const str = (k: string) => String(fd.get(k) ?? '').trim();
  await updateCompany(s, {
      id: String(fd.get('id')),
      legalName: String(fd.get('legalName') ?? '').trim(),
      registrationNo: (fd.get('registrationNo') as string) || undefined,
      country: (fd.get('country') as string) || undefined,
      currency: (fd.get('currency') as string) || undefined,
      // Company Information
      companyLabel: str('companyLabel'),
      industry: str('industry'),
      website: str('website'),
      businessType: str('businessType'),
      // Contact Information
      addressLine1: str('addressLine1'),
      addressLine2: str('addressLine2'),
      addressLine3: str('addressLine3'),
      city: str('city'),
      state: str('state'),
      addressCountry: str('addressCountry'),
      postcode: str('postcode'),
      phone: str('phone'),
      fax: str('fax'),
  });
}

/**
 * 65b22c00 — ONE "Save Changes" for Organization → a company → General.
 *
 * WHAT IT IS NOT. It is not a blanket write. Each General section reaches its owner service with a
 * different payload, so this unpacks each card's OWN FormData — the same fields, the same hidden inputs,
 * the same absences — and hands it to that card's own `apply*Section` helper, the very same one the
 * per-card action calls, in the DECLARED order. Nothing here writes a table.
 *
 * ONLY DIRTY SECTIONS ARE WRITTEN. The client names them in `sections`; a card the administrator did not
 * touch is not in the list, its service is never called, and no event is appended for it.
 *
 * A SECTION NAME THIS TAB DOES NOT OWN IS REFUSED OUTRIGHT, before anything is written. That is the
 * bucket (b) fence expressed on the server: `COMPANY_GENERAL_TAB_SECTION_ORDER` is the whole vocabulary,
 * so a crafted payload naming `delete` or `bank` cannot reach a writer through this door.
 *
 * IT RETURNS RATHER THAN REDIRECTS, unlike every per-card action on this screen. A redirect cannot say
 * WHICH write failed, and the classification requires a per-section failure rather than one
 * all-or-nothing error. It is also what makes "stay on the screen" free for these field edits: there is no
 * redirect to stay on the right side of — `revalidatePath` plus the client's own `router.refresh()` is
 * the whole of it.
 */
export async function saveCompanyGeneralTabAction(formData: FormData): Promise<TabSaveResult> {
  const s = await getSession();
  const companyId = String(formData.get('companyId'));
  const requested = String(formData.get(SECTIONS_FIELD) ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

  const order: readonly string[] = COMPANY_GENERAL_TAB_SECTION_ORDER;
  const unknown = requested.filter((x) => !order.includes(x));
  if (unknown.length > 0) {
    return { ok: false, saved: [], failedSection: unknown[0], error: `Unknown section: ${unknown[0]}` };
  }

  const writers: Record<string, (s: Session, fd: FormData) => Promise<void>> = {
    company: applyCompanyDetailsSection,
    cycle: applyDefaultCycleSection,
    parent: applyParentSection,
  };

  const saved: string[] = [];
  for (const section of order) {
    if (!requested.includes(section)) continue;
    const write = writers[section];
    // Unreachable while the map covers the order list (pinned by test/organization-general-tab-save.test.ts);
    // refusing rather than skipping means a section that lost its writer can never report itself saved.
    if (!write) {
      return { ok: false, saved, failedSection: section, error: `No writer for section: ${section}` };
    }
    try {
      await write(s, companySectionFormData(formData, section, companyId));
      saved.push(section);
    } catch (e) {
      if (saved.length > 0) revalidateCompany(companyId);
      return { ok: false, saved, failedSection: section, error: publicErrorMessage(e) };
    }
  }

  revalidateCompany(companyId);
  return { ok: true, saved };
}

/** The list carries the company's name and archived badge, so both paths are invalidated (okCompany). */
function revalidateCompany(companyId: string): void {
  revalidatePath(ORGANIZATION);
  if (companyId) revalidatePath(`${ORGANIZATION}/${companyId}`);
}

/**
 * Rebuild one card's own FormData out of the consolidated payload.
 *
 * THE COMPANY IS FORCED FROM THE ONE TRUSTED TOP-LEVEL VALUE, never taken from a section's own hidden
 * copy: three hidden copies of the same id are three chances for a crafted payload to point one write at
 * another company. Both spellings are dropped and re-set, because this screen calls it `id` on the
 * details card and `companyId` on the other two, and all three sections mean the same company.
 *
 * Everything else is taken verbatim, INCLUDING absences — an unpacked section must be indistinguishable
 * from what that card would have posted alone, or the "absent means leave as-is" contract breaks.
 */
function companySectionFormData(formData: FormData, section: string, companyId: string): FormData {
  const prefix = `${SECTION_FIELD_PREFIX}.${section}.`;
  const out = new FormData();
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith(prefix)) continue;
    const field = key.slice(prefix.length);
    if (field === 'companyId' || field === 'id') continue;
    out.append(field, value);
  }
  out.set('companyId', companyId);
  out.set('id', companyId);
  return out;
}

export async function updateCompanyAction(fd: FormData) {
  const s = await getSession();
  // 65b22c00 — this form posts the company as `id`, not `companyId`; the destination reads the same one
  // the write does, so a save and its confirmation can never name different companies.
  const id = String(fd.get('id'));
  try {
    await applyCompanyDetailsSection(s, fd);
  } catch (e) {
    failCompany(e, id, companyTab(fd));
  }
  const t = await getTranslations('admin.organization');
  okCompany(id, t('savedToast'), companyTab(fd));
}

/**
 * 65b22c00 — THE ONE COMPANY ACTION WITH TWO HOMES, so the destination comes from the form.
 *
 * This is bound on the company's own screen AND on every row of the company list
 * (components/company-rows.tsx). Pressed on the list it must leave the reader on the list — opening a
 * company because they archived its row would be a regression on a screen this item does not touch.
 * `fromCompanyScreen` reads the closed-list marker the panel's two archive forms carry explicitly.
 *
 * Both destinations revalidate the list, so the row's Active/Archived badge is right either way.
 */
export async function archiveCompanyAction(fd: FormData) {
  const s = await getSession();
  const id = String(fd.get('id'));
  const toArchive = archived(fd);
  const stay = fromCompanyScreen(fd);
  try {
    await archiveCompany(s, { id, archived: toArchive });
  } catch (e) {
    if (stay) failCompany(e, id, companyTab(fd));
    fail(ORG, e);
  }
  if (!stay) ok(ORG);
  const t = await getTranslations('admin.organization');
  okCompany(id, t(toArchive ? 'archivedToast' : 'unarchivedToast'), companyTab(fd));
}

/**
 * 65b22c00 — THE ONE SAVE ON THIS SCREEN THAT MUST NOT STAY, and finding 2 of
 * docs/audits/65b22c00-organization-save-classification.md is why: after a successful delete the row the
 * detail page reads is gone, `listCompanies` no longer contains it, and that page's own scope guard
 * answers a missing id with notFound(). "Staying" would hand the reader a 404 for the company they just
 * deleted. So success returns to the LIST, with the confirmation there.
 *
 * A REFUSAL is the opposite case and returns to the company, where Archive is the next thing to press.
 *
 * f00bd1eb — ADMIN-ONLY, AND EVERY REFUSAL IN WORDS. This read the session with getSession, so any signed-in
 * member could post it; requireAdmin now turns them away before anything runs, `deleteCompany` checks the
 * caller administers this company, and migration 0511 refuses the row at the database if both were bypassed.
 * The three refusals and the authority refusal are typed and become the reader's language here. Anything
 * else goes through publicErrorMessage: never a driver message, never SQL in the address bar.
 */
export async function deleteCompanyAction(fd: FormData) {
  const s = await requireAdmin();
  const id = String(fd.get('id'));
  const t = await getTranslations('admin.organization');
  try {
    await deleteCompany(s, { id });
  } catch (e) {
    const message =
      e instanceof CompanyInUseError
        ? t(COMPANY_DELETE_REFUSAL_KEY[e.reason])
        : e instanceof CompanyDeleteForbiddenError
          ? t('deleteForbidden')
          : e instanceof CompanyNotFoundError
            ? t('deleteNotFound')
            : publicErrorMessage(e);
    failCompany(new Error(message), id, companyTab(fd));
  }
  okToast(ORG, t('deletedToast'));
}

/**
 * 3ac01b97 — WHAT ONE LEAVE TYPE CARD POSTED, AS THE SERVICE CALL IT ASKS FOR. Shared by the card's own action
 * (`updateLeaveTypeAction` below) and by the tab's one Save (`saveLeaveTypeTabAction`), so a card means exactly the
 * same thing whichever button sent it: one translation, never two that drift. Not exported: every export of a
 * 'use server' module is a callable action.
 */
function leaveTypeUpdateFromForm(fd: FormData): { touchIdentity: boolean; params: Parameters<typeof updateLeaveType>[1] } {
  // Leave Type master page (feedback 097de541): the identity sub-form posts `identity=1` (marker) and edits
  // the free-text description alongside the name. OWN tri-state (mirrors backdating): only when the marker is
  // present do we forward `description`, so any other sub-form save leaves the description column untouched.
  // Empty string ⇒ null (service trims + treats blank as cleared).
  const touchIdentity = fd.get('identity') === '1';
  // Edit Paid/Unpaid on rename (feedback 75953777): the identity/rename sub-form now also carries the
  // Paid/Unpaid checkbox. The `identity=1` marker guarantees the form was submitted, so an unchecked box is a
  // genuine "unpaid" choice (checkbox absent ⇒ 'on' missing ⇒ false), not "untouched". Any OTHER sub-form
  // omits the marker and thus leaves `paid` undefined ⇒ the column stays untouched (tri-state). No new marker.
  // Edit Leave Type Code (feedback a7194511): the identity/rename form now also carries the Code input — but
  // ONLY for NON-statutory types. Statutory (and EMERGENCY) codes keep the field readOnly with NO `name` attr,
  // so `fd.get('code')` is null for them ⇒ newCode stays undefined ⇒ the code column is untouched (tri-state).
  // A non-statutory type always posts its code (even unchanged); the service no-ops when it equals the current
  // code and otherwise normalizes / shape-validates / uniqueness-checks / statutory-guards before persisting.
  //
  // a32e894e Stage 1 (owner-approved plan) — Basic Information no longer shows Description or Paid:
  //   · description is forwarded only when the form CARRIES the field, so the details card (which no longer has it)
  //     leaves every saved description exactly as it is; a form that still posts it (blank ⇒ cleared) works as before;
  //   · paid LEFT this marker. It is the Payroll Impact tab's "Unpaid leave" box now, on its own card with its own
  //     `paidSetting=1` marker (below), so an identity save can never read a missing checkbox as "unpaid".
  const rawCode = fd.get('code');
  const identityFields = touchIdentity
    ? {
        ...(fd.has('description')
          ? { description: String(fd.get('description') ?? '').trim() === '' ? null : String(fd.get('description')).trim() }
          : {}),
        ...(rawCode !== null ? { newCode: String(rawCode) } : {}),
      }
    : {};
  // a32e894e Stage 1 — "Unpaid leave" (Payroll Impact tab, and the set-up's Basic Leave Info): the SAME paid column,
  // shown the way round the reporter asked for. Its card posts `paidSetting=1`, so an unticked box is a real "paid"
  // choice and any other card leaves the column untouched (tri-state). Ticked ⇒ paid = false ⇒ payroll counts the days
  // as unpaid exactly as before (core/payroll.ts unpaidDaysByEmployment); the service's payroll lock checks still run.
  const paidFields = fd.get('paidSetting') === '1' ? { paid: fd.get('unpaid') !== 'on' } : {};
  // #25 visibility: the eligibility form posts `eligibility=1` (a marker hidden input) so a name-only
  // rename — which doesn't carry that marker — leaves the rule untouched (tri-state in updateLeaveType).
  const touchEligibility = fd.get('eligibility') === '1';
  const minRaw = String(fd.get('minServiceMonths') ?? '').trim();
  // Min-service unit (#f88f0a63): the eligibility form posts minServiceUnit ('months' | 'days') beside the
  // duration. Absent/blank ⇒ undefined so cleanEligibility defaults it to 'months' (legacy compat). The unit
  // is only persisted alongside a surviving positive minServiceMonths.
  const unitRaw = String(fd.get('minServiceUnit') ?? '').trim();
  // Multi-select (#badc5966): the gender / marital checkbox groups post repeated inputs → getAll yields the
  // selected values as arrays. cleanEligibility de-dupes, validates, and collapses an empty array to "no
  // restriction".
  let eligibility: LeaveEligibility | undefined;
  if (touchEligibility) {
    eligibility = {
      gender: fd.getAll('gender').map(String),
      maritalStatus: fd.getAll('maritalStatus').map(String),
      minServiceMonths: minRaw === '' ? undefined : Number(minRaw),
      minServiceUnit: unitRaw === '' ? undefined : (unitRaw as 'months' | 'days'),
    };
    // Organisation Assignment criteria (Enhance Leave Criteria Configuration): each org field's ChipMultiSelect
    // posts one repeated input per selected value → getAll yields the list. cleanEligibility de-dupes, drops
    // blanks and collapses an empty array to "no restriction" (no catalogue hard-validation, so a value later
    // deactivated still re-saves cleanly). Iterating the single descriptor keeps the action in lock-step.
    for (const c of ORG_ASSIGNMENT_CRITERIA) {
      eligibility[c.key] = fd.getAll(c.key).map(String);
    }
  }
  // Probation eligibility (d6bdbd55): the eligibility sub-form also posts a `probation` select ('' | confirmed_only
  // | probation_only). It rides the SAME `eligibility=1` marker, so an unrelated save leaves the column untouched
  // (undefined). Blank ⇒ null (clears the restriction); a concrete value sets it. The service re-validates against
  // the closed set. Stored in leave_type.probation_eligibility (its own column), not the eligibility jsonb.
  const probationRaw = String(fd.get('probation') ?? '').trim();
  const probationEligibility = touchEligibility
    ? probationRaw === ''
      ? null
      : (probationRaw as 'confirmed_only' | 'probation_only')
    : undefined;
  // ADR-0048: the durations form posts `durations=1` (marker) plus a `duration` checkbox per allowed slot,
  // so a name/eligibility edit that doesn't carry that marker leaves the allow-list untouched (same tri-state).
  const touchDurations = fd.get('durations') === '1';
  const durations = touchDurations
    ? (fd.getAll('duration').map(String) as LeaveDurationType[])
    : undefined;
  // Supporting-document config: the document sub-form posts `document=1` (marker) so a rename / eligibility
  // / durations edit that omits it leaves the doc columns untouched (same tri-state guard).
  const touchDocument = fd.get('document') === '1';
  let docFields: {
    requiresDocument?: boolean;
    mandatoryAfterDays?: number | null;
    allowedMimeTypes?: string[];
    maxDocBytes?: number;
    employeeRemarkRequired?: boolean;
    hrRemarkRequired?: boolean;
  } = {};
  // 0a9934e0 stage 1 — the two Required / Optional switches (attachment, reason) MOVED to Step 1's Application
  // Fields, under their own `applicationFields=1` marker. The `document=1` card on tab 4 keeps the attachment
  // details and the HR remark, and no longer posts the two switches, so it must not read them as off.
  if (touchDocument) {
    const afterRaw = String(fd.get('mandatoryAfterDays') ?? '').trim();
    const mbRaw = String(fd.get('maxFileSizeMb') ?? '').trim();
    docFields = {
      mandatoryAfterDays: afterRaw === '' ? null : Number(afterRaw),
      allowedMimeTypes: fd.getAll('allowedMimeType').map(String),
      maxDocBytes: mbRaw === '' ? 10 * 1024 * 1024 : Math.round(Number(mbRaw) * 1024 * 1024),
      hrRemarkRequired: fd.get('hrRemarkRequired') === 'on',
    };
  }
  if (fd.get('applicationFields') === '1') {
    docFields = {
      ...docFields,
      requiresDocument: fd.get('requiresDocumentValue') === 'required',
      employeeRemarkRequired: fd.get('employeeRemarkRequiredValue') === 'required',
    };
  }
  // Unpaid payroll-impact: the sub-form posts `payrollImpact=1` (marker) so a rename / eligibility / durations
  // / document edit that omits it leaves send_to_payroll untouched (same tri-state guard). "Affects payroll
  // deduction" is display-only (derived from !paid) and is NOT read/forwarded here.
  const touchPayroll = fd.get('payrollImpact') === '1';
  const payrollFields = touchPayroll ? { sendToPayroll: fd.get('sendToPayroll') === 'on' } : {};
  // Configurable backdated-leave restriction (0133): its own sub-form posts `backdating=1` (marker) so a
  // rename / eligibility / durations / document / payroll edit that omits it leaves backdating_limit_days
  // untouched (same tri-state guard). Empty input ⇒ null (clears the limit ⇒ unrestricted); a number sets it.
  const touchBackdating = fd.get('backdating') === '1';
  const backdatingRaw = String(fd.get('backdatingLimitDays') ?? '').trim();
  const backdatingFields = touchBackdating
    ? { backdatingLimitDays: backdatingRaw === '' ? null : Number(backdatingRaw) }
    : {};
  // Application Limits (feedback c6ffa725): its own sub-form posts `applicationLimits=1` (marker),
  // mirroring the backdating tri-state guard above. Empty input ⇒ null (Unlimited, which is what every
  // existing leave type means and how it behaves today); a number sets the annual application ceiling.
  // ad9cb5c5 adds the PERIOD to the same sub-form and the same marker: the ceiling and the window it is
  // counted over are one decision, and a period posted without a ceiling is refused by the database.
  const touchApplicationLimits = fd.get('applicationLimits') === '1';
  const maxDaysPerLeaveYearRaw = String(fd.get('maxDaysPerLeaveYear') ?? '').trim();
  const maxDaysPeriodRaw = String(fd.get('maxDaysPeriod') ?? '').trim();
  const applicationLimitFields = touchApplicationLimits
    ? {
        maxDaysPerLeaveYear: maxDaysPerLeaveYearRaw === '' ? null : Number(maxDaysPerLeaveYearRaw),
        // Clearing the ceiling clears the period with it — "Unlimited, per calendar year" is not a state.
        maxDaysPeriod: maxDaysPerLeaveYearRaw === '' || maxDaysPeriodRaw === '' ? null : maxDaysPeriodRaw,
      }
    : {};
  // Maximum Consecutive Leave (c6ffa725 rev 2): its own sub-form posts `maxConsecutive=1` (marker), separate
  // from `applicationLimits` above — the two rules answer different questions ("in a year" vs "in one go")
  // and a shared marker would let a save of one silently clear the other. Blank maximum ⇒ Unlimited, and the
  // UNIT IS ONLY FORWARDED WHEN A MAXIMUM IS PRESENT, so a blank save reliably clears BOTH columns as the
  // all-or-nothing pair the DB CHECK requires (leave_type_max_consecutive_pair_ck).
  const touchMaxConsecutive = fd.get('maxConsecutive') === '1';
  const maxConsecutiveRaw = String(fd.get('maxConsecutiveDays') ?? '').trim();
  const maxConsecutiveUnitRaw = String(fd.get('maxConsecutiveUnit') ?? '').trim();
  const maxConsecutiveFields = touchMaxConsecutive
    ? maxConsecutiveRaw === ''
      ? { maxConsecutiveDays: null, maxConsecutiveUnit: null }
      : {
          maxConsecutiveDays: Number(maxConsecutiveRaw),
          maxConsecutiveUnit: (maxConsecutiveUnitRaw === 'working_days' ? 'working_days' : 'calendar_days') as
            | 'calendar_days'
            | 'working_days',
        }
    : {};
  // Minimum advance-notice rule (0159): its own sub-form posts `minAdvance=1` (marker), mirroring the
  // backdating tri-state guard above. Empty input ⇒ null (clears the requirement); a number sets it.
  //
  // Advance Notice — calendar days or working days (7daac043): the Day Type select lives in the SAME
  // sub-form and rides the SAME marker, so the requirement and the unit it is read in save together and a
  // save of any OTHER card can never reset either. THE UNIT IS ONLY FORWARDED WITH A REQUIREMENT: a blank
  // number clears both, because a unit with no figure is inert configuration that looks set. An
  // unrecognised value falls back to 'calendar_days' — today's reading — and the service re-validates it
  // against the closed set behind the DB CHECK.
  const touchMinAdvance = fd.get('minAdvance') === '1';
  const minAdvanceRaw = String(fd.get('minAdvanceDays') ?? '').trim();
  const minAdvanceDayTypeRaw = String(fd.get('minAdvanceDayType') ?? '').trim();
  const minAdvanceFields = touchMinAdvance
    ? minAdvanceRaw === ''
      ? { minAdvanceDays: null, minAdvanceDayType: null }
      : {
          minAdvanceDays: Number(minAdvanceRaw),
          minAdvanceDayType: (minAdvanceDayTypeRaw === 'working_days' ? 'working_days' : 'calendar_days') as
            | 'calendar_days'
            | 'working_days',
        }
    : {};
  // The three REQUEST-VALIDATION rules, pre-merged into one fragment. They stay three independent
  // tri-states; only the assembly is flattened, because the updateLeaveType call below is already at
  // TypeScript's union-complexity ceiling (TS2590) and one more conditional spread tips it over.
  // The ANNOTATION is load-bearing: each `touchX ? {…} : {}` fragment is a two-member union, and spreading
  // enough of them into one literal multiplies out until TypeScript refuses with TS2590. Declaring the
  // merged shape collapses these three to one member.
  const requestRuleFields: {
    backdatingLimitDays?: number | null;
    maxDaysPerLeaveYear?: number | null;
    maxDaysPeriod?: string | null;
    maxConsecutiveDays?: number | null;
    maxConsecutiveUnit?: 'calendar_days' | 'working_days' | null;
    minAdvanceDays?: number | null;
    minAdvanceDayType?: 'calendar_days' | 'working_days' | null;
  } = { ...backdatingFields, ...applicationLimitFields, ...maxConsecutiveFields, ...minAdvanceFields };
  // Partial Leave Approval (ADR-0068): its own sub-form posts `partialApproval=1` (marker) so a rename /
  // eligibility / durations / document / payroll / backdating edit that omits it leaves per_date_approval
  // untouched (same tri-state guard). Unchecked-when-rendered ⇒ false; the marker distinguishes that from
  // "block not shown at all" ⇒ leave column.
  const touchPartial = fd.get('partialApproval') === '1';
  const partialFields = touchPartial ? { perDateApproval: fd.get('perDateApproval') === 'on' } : {};
  // Duplicate Leave Application Restriction (d5e51c34): its own sub-form posts `duplicatePolicy=1` (marker)
  // plus a `duplicatePolicyValue` radio (allow | restrict_same | restrict_any). Any other sub-form save omits
  // the marker ⇒ duplicate_application_policy stays untouched (same tri-state guard as partialApproval). An
  // unrecognised value falls back to 'allow' (the safe, behaviour-preserving default); the service re-validates.
  const touchDuplicatePolicy = fd.get('duplicatePolicy') === '1';
  const duplicatePolicyRaw = String(fd.get('duplicatePolicyValue') || '');
  const duplicatePolicyFields = touchDuplicatePolicy
    ? {
        duplicateApplicationPolicy: (['allow', 'restrict_same', 'restrict_any'].includes(duplicatePolicyRaw)
          ? duplicatePolicyRaw
          : 'allow') as 'allow' | 'restrict_same' | 'restrict_any',
      }
    : {};
  // Configurable Negative Leave Balance Validation (0ef0defd): its own sub-form posts `negativeBalance=1`
  // (marker) plus a Yes/No radio `allowNegativeBalanceValue` (yes ⇒ permit going negative; no ⇒ block over-
  // application). Any other sub-form save omits the marker ⇒ allow_negative_balance stays untouched (same
  // tri-state guard as duplicatePolicy). Forwarded as a concrete boolean; the service persists it.
  // bc512dc3 adds the FLOOR to the same sub-form and the same marker: one switch, one floor, one decision.
  // A blank figure means unbounded (today's behaviour), and turning the switch to No clears any floor —
  // the database refuses a floor with no permission to go negative, so this cannot post that pair.
  const touchNegativeBalance = fd.get('negativeBalance') === '1';
  const allowNegativeBalanceValue = fd.get('allowNegativeBalanceValue') === 'yes';
  const maxNegativeBalanceRaw = String(fd.get('maxNegativeBalance') ?? '').trim();
  const negativeBalanceFields: { allowNegativeBalance?: boolean; maxNegativeBalance?: number | null } =
    touchNegativeBalance
      ? {
          allowNegativeBalance: allowNegativeBalanceValue,
          maxNegativeBalance:
            allowNegativeBalanceValue && maxNegativeBalanceRaw !== '' ? Number(maxNegativeBalanceRaw) : null,
        }
      : {};
  // Balance Deduction Source (cdf9ca48): its own sub-form posts `balanceSource=1` (marker) plus a mode radio
  // (`balanceSourceMode` = own | other) and, for 'other', the chosen `balanceSourceTypeId`. Mode 'own' — and
  // 'other' with nothing picked — both clear the column, so the dropdown can never leave a half-configured
  // "deduct from another type, but which one?" state. Any other sub-form save omits the marker ⇒ the column
  // stays untouched (same tri-state guard as negativeBalance). The service validates self-reference + chains.
  // Both are annotated with an OPTIONAL-property type rather than left to inference: an un-annotated
  // `cond ? {k: v} : {}` is a two-member union, and this call site already spreads ~18 of them — two more
  // doubled the union twice over and tipped tsc into TS2590 ("union type too complex"). One declared type
  // per field object keeps the spread a single shape.
  const touchBalanceSource = fd.get('balanceSource') === '1';
  const balanceSourceModeRaw = String(fd.get('balanceSourceMode') ?? '');
  const balanceSourceIdRaw = String(fd.get('balanceSourceTypeId') ?? '').trim();
  const balanceSourceFields: { balanceSourceTypeId?: string | null } = touchBalanceSource
    ? {
        balanceSourceTypeId:
          balanceSourceModeRaw === 'other' && balanceSourceIdRaw !== '' ? balanceSourceIdRaw : null,
      }
    : {};
  // Allow Unpaid Leave (a7fab30b): its own sub-form posts `allowUpl=1` (marker) plus a Yes/No radio
  // (`allowUnpaidLeaveValue`). Forwarded as a concrete boolean; mirrors negativeBalance exactly.
  const touchAllowUpl = fd.get('allowUpl') === '1';
  const allowUplFields: { allowUnpaidLeave?: boolean } = touchAllowUpl
    ? { allowUnpaidLeave: fd.get('allowUnpaidLeaveValue') === 'yes' }
    : {};
  // bcf3c0ce (owner-approved plan): the `essView=1`, `formula=1`, `visibility=1` and `placement=1` markers are
  // IGNORED. Employee Leave View Configuration, Employee Visibility and Employee Tab Placement left the leave
  // type screen and the service no longer accepts those settings, so a stale form or hand-made POST that still
  // carries one changes nothing.
  // Day Type Inclusion (feedback ef6d7146): the "Day Type Inclusion" sub-form posts `dayTypeInclusion=1`
  // (marker) plus one checkbox per day type (`dayType_<key>`). An unchecked box does not post, so we build the
  // COMPLETE five-key vector (checked ⇒ true/counted, absent ⇒ false/skipped) and hand it to the service,
  // which normalises an all-false vector to null (inert). Any other sub-form save omits the marker ⇒
  // day_type_inclusion stays untouched (same tri-state guard as essView).
  const touchDayTypeInclusion = fd.get('dayTypeInclusion') === '1';
  const dayTypeInclusionFields = touchDayTypeInclusion
    ? {
        dayTypeInclusion: Object.fromEntries(
          DAY_TYPE_INCLUSION_KEYS.map((key) => [key, fd.get(`dayType_${key}`) === 'on']),
        ) as unknown as DayTypeInclusion,
      }
    : {};
  // Override Leave Application (feedback 56910869): the "Override Leave Application" sub-form posts
  // `overrideRules=1` (marker) plus one row per (trigger, action) pair the card offers — an `override_<t>`
  // select naming the chosen action and an `overrideOn_<t>` checkbox. Any other sub-form save omits the
  // marker ⇒ override_rules stays untouched (same tri-state guard as dayTypeInclusion).
  //
  // ONE ROW PER TRIGGER is what the form collects, which is why the whole set is rebuilt and REPLACED on
  // every save rather than merged: a partial write is how a rule HR believes they turned off stays on. An
  // unticked box does not post, so absent ⇒ enabled:false — the DEFAULT-OFF reading, and the only reading
  // that cannot turn a rule nobody enabled into behaviour. The service validates the vocabulary.
  const touchOverrideRules = fd.get('overrideRules') === '1';
  const overrideRulesFields = touchOverrideRules
    ? {
        overrideRules: LEAVE_OVERRIDE_TRIGGERS.flatMap((trigger) => {
          const action = String(fd.get(`override_${trigger}`) ?? '').trim();
          if (action === '') return [];
          return [
            {
              trigger,
              action: action as LeaveOverrideAction,
              enabled: fd.get(`overrideOn_${trigger}`) === 'on',
            },
          ];
        }),
      }
    : {};
  // Leave Type Visual Configuration Enhancement (639fdf77): the visual sub-form posts `visual=1` (marker) plus
  // `color` (one of the 7 palette tokens, or '' to clear) + `icon` (an icon-registry key, or '' to clear).
  // OWN tri-state (mirrors essView) — any other sub-form save omits the marker ⇒ color/icon stay untouched.
  // Empty string ⇒ null (the service trims + treats blank as cleared). The service rejects out-of-allow-list
  // values. Display-only; never read for entitlement / eligibility / workflow / calculation.
  const touchVisual = fd.get('visual') === '1';
  const visualFields = touchVisual
    ? {
        color: String(fd.get('color') ?? '').trim() === '' ? null : String(fd.get('color')).trim(),
        icon: String(fd.get('icon') ?? '').trim() === '' ? null : String(fd.get('icon')).trim(),
      }
    : {};
  // Leave Unit Configuration (e4980382): its own sub-form posts `leaveUnit=1` (marker) plus a Day/Hour select,
  // so any other sub-form save that omits the marker leaves leave_unit untouched (same tri-state guard). The
  // value is constrained to 'hour' else 'day' (default) — the service also validates against the closed set.
  const touchLeaveUnit = fd.get('leaveUnit') === '1';
  const leaveUnitFields = touchLeaveUnit
    ? { leaveUnit: (fd.get('leaveUnitValue') === 'hour' ? 'hour' : 'day') as 'day' | 'hour' }
    : {};
  // Leave Year Type override (e1a51aea): the General step's "Leave Year Type" sub-step posts `yearCycle=1`
  // (marker) plus a `yearCycleValue` select (a2a | c2c | a2c | event — all LIVE). The raw value is forwarded
  // UNSANITISED so the service rejects any unknown value loudly against its closed set — silently coercing here
  // would store nothing and hide the error. Any other sub-form save omits the marker ⇒ tri-state untouched.
  // 2e1666ba rev 4 — "Company default" is no longer offered, so a blank is forwarded as '' (not null) and the
  // service refuses it: the card's required field is the first guard, this is the one a hand-made POST meets.
  const touchYearCycle = fd.get('yearCycle') === '1';
  const yearCycleRaw = String(fd.get('yearCycleValue') ?? '').trim();
  // 2e1666ba Part 3 — the Event / Lifetime Quota's three numbers post with the same sub-form. Forwarded raw (blank ⇒
  // null) only when 'event' is chosen; the service validates them and clears all three for any other cycle.
  const eventNumber = (key: string): number | null => {
    const raw = String(fd.get(key) ?? '').trim();
    return raw === '' ? null : Number(raw);
  };
  const yearCycleFields = touchYearCycle
    ? {
        yearCycleOverride: yearCycleRaw,
        ...(yearCycleRaw === 'event'
          ? { eventDaysPerEvent: eventNumber('eventDaysPerEvent'), eventMaxEvents: eventNumber('eventMaxEvents'), eventMaxTotalDays: eventNumber('eventMaxTotalDays') }
          : {}),
      }
    : {};
  // Custom validation messages (custom-messages migration): each rule's "Custom system message" textarea
  // lives in the SAME sub-form as its rule config (backdating ⇒ `backdating=1`; min-advance ⇒ `minAdvance=1`),
  // so each key is read/forwarded only when its own sub-form saved — one sub-form, one atomic save. The
  // service trims + treats blank as "not configured" (removes the key) and MERGES the forwarded keys onto
  // what is stored (read-then-patch-then-write), so saving one rule's message never clobbers the other's.
  // Custom apply-time message (feedback 9d8cf621): its own sub-form posts `applyNotice=1` (marker) plus an
  // "Enable custom message" checkbox + the message textarea. When the checkbox is unchecked the textarea is
  // hidden and we forward an empty string ⇒ the merge in updateLeaveType removes the key (message disabled);
  // a non-empty string stores the notice shown to employees on the leave apply form. Rides the SAME shared
  // customMessages JSONB + merge convention as the two block messages, so saving one never clobbers the others.
  const touchApplyNotice = fd.get('applyNotice') === '1';
  // 0a9934e0 stage 1 — Minimum days per application posts `minDays=1` (marker) with the figure (blank ⇒ no
  // minimum) and its own custom message; any other card leaves both untouched.
  const touchMinDays = fd.get('minDays') === '1';
  const applyNoticeEnabled = fd.get('enableApplyNotice') === 'on';
  const customMessageFields =
    touchBackdating || touchMinAdvance || touchApplyNotice || touchMinDays
      ? {
          customMessages: {
            ...(touchMinDays ? { minDaysPerApplication: String(fd.get('customMessageMinDays') ?? '').trim() } : {}),
            // a32e894e Stage 1 — the backdating and advance notice cards no longer show their custom message box, so the
            // key is forwarded only when a form still carries the field: a save of either rule keeps any saved text in
            // the database (no longer shown to employees, core/leave.ts) instead of clearing it.
            ...(touchBackdating && fd.has('customMessageBackdating')
              ? { backdatingLimitDays: String(fd.get('customMessageBackdating') ?? '').trim() }
              : {}),
            ...(touchMinAdvance && fd.has('customMessageMinAdvance')
              ? { minAdvanceDays: String(fd.get('customMessageMinAdvance') ?? '').trim() }
              : {}),
            ...(touchApplyNotice
              ? { applyNotice: applyNoticeEnabled ? String(fd.get('customMessageApplyNotice') ?? '').trim() : '' }
              : {}),
          },
        }
      : {};
  // r301 (board 83511d3b) — Cancel Approved Leave: its own card posts `cancelApproved=1` (marker), the
  // `employeeCancelApproved` switch and — ONLY while the switch is ticked, because the card renders them only
  // then — the notice days, the approval choice and the notify box. So: marker absent ⇒ nothing forwarded (any
  // other card's save leaves all four columns alone); switch off ⇒ only the switch is written, and the three
  // settings stay as they were (a checkbox or select the card did not render is NOT read as off); switch on ⇒
  // all four. A blank notice means 0 (no minimum notice). The service validates the figure and refuses
  // automatic approval on Replacement Leave.
  const touchCancelApproved = fd.get('cancelApproved') === '1';
  const cancelApprovedOn = fd.get('employeeCancelApproved') === 'on';
  const cancelNoticeRaw = String(fd.get('cancelNoticeDays') ?? '').trim();
  const cancelApprovedFields: {
    employeeCancelApproved?: boolean;
    cancelNoticeDays?: number;
    cancelAutoApprove?: boolean;
    cancelNotify?: boolean;
  } = !touchCancelApproved
    ? {}
    : cancelApprovedOn
      ? {
          employeeCancelApproved: true,
          cancelNoticeDays: cancelNoticeRaw === '' ? 0 : Number(cancelNoticeRaw),
          cancelAutoApprove: fd.get('cancelApproval') === 'auto',
          cancelNotify: fd.get('cancelNotify') === 'on',
        }
      : { employeeCancelApproved: false };
  const leaveTypeId = String(fd.get('id'));
  // AI-native S6b: "Keep this type's name from the AI" posts its own `aiSensitivity=1` marker, so an unticked box is
  // a real choice and any other sub-form leaves the mark untouched (tri-state).
  const aiSensitiveFields = fd.get('aiSensitivity') === '1' ? { aiSensitive: fd.get('aiSensitive') === 'on' } : {};
  return {
    touchIdentity,
    params: {
      id: leaveTypeId,
      a2cInBackground: true,
      name: String(fd.get('name') ?? '').trim(),
      ...identityFields,
      ...paidFields,
      ...aiSensitiveFields,
      eligibility,
      probationEligibility,
      durations,
      ...docFields,
      ...payrollFields,
      ...requestRuleFields,
      ...partialFields,
      ...duplicatePolicyFields,
      ...negativeBalanceFields,
      ...balanceSourceFields,
      ...allowUplFields,
      ...dayTypeInclusionFields,
      // 0a9934e0 stage 1 — the minimum (blank ⇒ null) and the Leave Duration Calculation choice, each on its marker.
      ...(touchMinDays
        ? {
            minDaysPerApplication: String(fd.get('minDaysPerApplication') ?? '').trim() === ''
              ? null
              : Number(String(fd.get('minDaysPerApplication')).trim()),
          }
        : {}),
      ...(fd.get('counting') === '1'
        ? { counting: (fd.get('countingValue') === 'working_days' ? 'working_days' : 'calendar_days') as 'calendar_days' | 'working_days' }
        : {}),
      ...overrideRulesFields,
      ...visualFields,
      ...leaveUnitFields,
      ...yearCycleFields,
      ...customMessageFields,
      ...cancelApprovedFields,
      // 4ec5a940 — optional "why the change was made" note, recorded on the audit event.
      reason: String(fd.get('reason') || '') || null,
    },
  };
}

export async function updateLeaveTypeAction(fd: FormData) {
  const s = await getSession();
  const { touchIdentity, params } = leaveTypeUpdateFromForm(fd);
  const leaveTypeId = params.id;
  try {
    await updateLeaveType(s, params);
  } catch (e) {
    // Stay-on-page keystone (a7194511, b9dac2d1): a refused save returns to the leave type's own screen with the
    // error, so HR reads it where the form is. a32e894e revision 4 — the leave type is named in the address.
    //
    // 464b58e6 — A DRIVER ERROR IS NOT A MESSAGE FOR HR. fail() puts (e as Error).message straight into
    // ?error=, and drizzle wraps a failed statement as `Failed query: <the entire SQL>\nparams: …`
    // (node_modules/drizzle-orm/errors.js) — which is the "Failed to query" banner the reporter photographed.
    // There is nothing in it HR can act on, and a SQL statement has no business in a URL or on a screen.
    // Domain refusals are UNTOUCHED and still surface verbatim: the statutory-apply guard, the duplicate
    // name/code messages and the closed-set validations are all written for HR to read. Only a driver-shaped
    // message is swapped, and it is logged in full server-side first, so nothing is lost — least of all the
    // failure itself, which still stops the save and still says so.
    if (e instanceof LeavePayrollBusyError || e instanceof LeavePayrollClosedError) {
      const payroll = await getTranslations('payrollLeaveFollowup');
      failEntitlements(new Error(payroll(e instanceof LeavePayrollBusyError ? 'busy' : 'closed')), leaveTypeId);
    }
    const raw = e instanceof Error ? e.message : String(e);
    if (raw.startsWith('Failed query:')) {
      console.error('updateLeaveTypeAction — database error while saving a leave type:', e);
      const tErr = await getTranslations('admin.leave');
      failEntitlements(new Error(tErr('saveDatabaseError')), leaveTypeId);
    }
    failEntitlements(e, leaveTypeId);
  }
  // Stay-on-page keystone (b9dac2d1): on ANY successful sub-form save, stay on the Entitlements config panel,
  // surface a success toast, and name the leave type in the address so its own screen is drawn again
  // (requirement: "display a success message and remain on the current page without redirecting"). The
  // identity/rename save keeps its own leave-type-specific toast; all other sub-forms get the generic "saved".
  const t = await getTranslations('admin.leave');
  revalidatePath(ENTITLEMENTS);
  redirect(leaveTypeScreenHref(leaveTypeId, 'type', { toast: t(touchIdentity ? 'codeSavedToast' : 'savedToast') }));
}
/**
 * 3ac01b97 (owner-approved plan) — THE ONE SAVE OF A LEAVE TYPE TAB.
 *
 * The tab's save bar sends every card the administrator changed, in screen order, exactly as each card's form would
 * have posted it (the approval rules editor sends its list and the versions it loaded). Each card is read by the
 * same translation its own action uses (`leaveTypeUpdateFromForm` / `leaveTypeRulesFromForm`), and
 * core/leave-type-tab-save.ts applies them through the same services in ONE transaction: one audit event per card,
 * and if any card is refused nothing on the tab is saved. Cards nobody changed are not sent, so nothing of theirs is
 * written.
 *
 * It answers with a value and never redirects, so the administrator stays on the same tab; the bar redraws the page
 * below the frame (lib/action-navigation.ts) and shows "Saved", or names each refused card's problem on that card.
 * Same guard as the page (`requireAdmin`); the per-card actions stay for every other caller.
 */
export type LeaveTypeTabCard =
  | { kind: 'type' | 'rules' | 'defaultTable'; entries: [string, string][] }
  | { kind: 'approvalRules'; rules: unknown; basis: { lineageId: string; version: number }[] };
export type LeaveTypeTabCardError = { index: number; error: string; code?: string; row?: number | null };
export type SaveLeaveTypeTabResult = { ok: true; saved: number } | { ok: false; errors: LeaveTypeTabCardError[] };

/** The most fields one card posts is the view configuration's; the bound only refuses a hand-made request. */
const LEAVE_TYPE_TAB_MAX_FIELDS = 400;

/** One card as the service command it asks for; null when the request is not something a card can post. */
function leaveTypeTabCommandFrom(card: LeaveTypeTabCard, leaveTypeId: string): LeaveTypeTabCommand | null {
  if (!card || typeof card !== 'object') return null;
  if (card.kind === 'approvalRules') {
    const basis = Array.isArray(card.basis) ? card.basis.map((b) => ({ lineageId: String(b?.lineageId), version: Number(b?.version) })) : [];
    return { kind: 'approvalRules', rules: card.rules, basis };
  }
  if (!Array.isArray(card.entries) || card.entries.length > LEAVE_TYPE_TAB_MAX_FIELDS) return null;
  const form = new FormData();
  for (const entry of card.entries) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    form.append(String(entry[0]), String(entry[1]));
  }
  // Every card is applied to the tab's leave type; whatever id a card carried is replaced, never trusted.
  if (card.kind === 'type') {
    form.set('id', leaveTypeId);
    const { touchIdentity, params } = leaveTypeUpdateFromForm(form);
    return { kind: 'type', identity: touchIdentity, params };
  }
  if (card.kind === 'rules') {
    form.set('leaveTypeId', leaveTypeId);
    return { kind: 'rules', params: leaveTypeRulesFromForm(form) };
  }
  if (card.kind === 'defaultTable') {
    // The same reading as setLeaveTypeDefaultTemplateAction (app/admin/leave/entitlements/templates/actions.ts):
    // an empty choice is the real instruction "no default".
    return { kind: 'defaultTable', templateLineageId: String(form.get('defaultTemplateLineageId') ?? '').trim() || null };
  }
  return null;
}

export async function saveLeaveTypeTabAction(input: { leaveTypeId: string; cards: LeaveTypeTabCard[]; tab?: string }): Promise<SaveLeaveTypeTabResult> {
  const s = await requireAdmin();
  const t = await getTranslations('admin.leaveConfigTypes.saveBar');
  const leaveTypeId = String(input?.leaveTypeId ?? '');
  const cards = Array.isArray(input?.cards) ? input.cards : [];
  const commands = cards.map((card) => leaveTypeTabCommandFrom(card, leaveTypeId));
  if (commands.length === 0 || commands.some((c) => c === null)) return { ok: false, errors: [{ index: -1, error: t('invalid') }] };
  let outcome: LeaveTypeTabOutcome;
  try {
    outcome = await saveLeaveTypeTab(s, {
      leaveTypeId,
      commands: commands as LeaveTypeTabCommand[],
      tab: typeof input?.tab === 'string' ? input.tab : undefined,
    });
  } catch (e) {
    if (e instanceof LeaveTypeTabError) return { ok: false, errors: [{ index: -1, error: t(e.code === 'notFound' ? 'notFound' : 'invalid') }] };
    console.error('saveLeaveTypeTabAction — unexpected failure:', e);
    return { ok: false, errors: [{ index: -1, error: publicErrorMessage(e) }] };
  }
  if (!outcome.ok) {
    // Each refusal worded as the card's own Save worded it (updateLeaveTypeAction, setLeaveTypeRulesAction,
    // setLeaveTypeDefaultTemplateAction, saveLeaveTypeApprovalRulesAction), on the card that was refused.
    const payroll = await getTranslations('payrollLeaveFollowup');
    const leave = await getTranslations('admin.leave');
    const rules = await getTranslations('leaveApprovalRules.errors');
    const selection = await getTranslations('admin.entitlementSelection');
    const overlapMessage = (e: OverlappingEntitlementSelectionError) =>
      selection('overlapRefused', {
        count: e.conflictCount,
        names: e.conflicts
          .slice(0, 3)
          .map((c) => `${c.name}${c.employeeCode ? ` (${c.employeeCode})` : ''}: ${c.tables.map((x) => x.name).join(' + ')}`)
          .join('; '),
      });
    const errors = outcome.failures.map(({ index, error: e }): LeaveTypeTabCardError => {
      // 16282297 — the Entitlement tab's overlap guard: named employees and tables, worded for the tab.
      if (e instanceof OverlappingEntitlementSelectionError) {
        return { index, error: overlapMessage(e), code: 'overlap' };
      }
      if (commands[index]?.kind === 'approvalRules') {
        if (e instanceof LeaveRuleError) return { index, error: rules(e.code, { row: e.row ?? 0 }), code: e.code, row: e.row };
        console.error('saveLeaveTypeTabAction — approval rules card failed:', e);
        return { index, error: rules('failed'), code: 'failed', row: null };
      }
      if (e instanceof LeavePayrollBusyError || e instanceof LeavePayrollClosedError) {
        return { index, error: payroll(e instanceof LeavePayrollBusyError ? 'busy' : 'closed') };
      }
      const raw = e instanceof Error ? e.message : String(e);
      if (raw.startsWith('Failed query:')) {
        console.error('saveLeaveTypeTabAction — database error while saving a leave type card:', e);
        return { index, error: leave('saveDatabaseError') };
      }
      return { index, error: publicErrorMessage(e) };
    });
    return { ok: false, errors };
  }
  // After the commit, never inside it: the same catch-up the per-card actions start, and for the same reason — each
  // employee's recalculation reads the COMMITTED configuration (see setLeaveTypeRulesAction). Best effort, as there.
  const asOf = todayInKualaLumpur();
  if (outcome.unconfiguredCleared) {
    try {
      if (s.userId) await createLeaveRecalcJob(s, { leaveTypeId, trigger: 'leave_type_rules', asOf });
      else await reprojectEntitlementForLeaveTypeCohort(s, { leaveTypeId, trigger: 'leave_type_rules' });
    } catch (e) {
      console.error(`leave-type cohort catch-up failed for leave type ${leaveTypeId}:`, e);
    }
  }
  if (outcome.defaultTableSaved) {
    try {
      if (s.userId) await createLeaveRecalcJob(s, { leaveTypeId, trigger: 'leave_type_default_table', asOf });
      else await reprojectEntitlementForLeaveTypeCohort(s, { leaveTypeId, trigger: 'leave_type_default_table' });
    } catch (e) {
      console.error(`entitlement recompute after leave_type_default_table failed for leave type ${leaveTypeId}:`, e);
    }
  }
  return { ok: true, saved: commands.length };
}

/** What the leave type's switch, Duplicate and Delete get back: they stay where they are and say what happened. */
export type LeaveTypeActionResult = { ok: true; navigate?: string } | { ok: false; error: string };

/**
 * The Active / Inactive switch of a leave type (a32e894e revision 4), on the list and in the leave type's header.
 *
 * It answers with a value and never redirects: the switch moves when the save is accepted and stays, with the reason, when
 * it is refused. The one caller that navigates is "Make active" on Leave Policy › Review & Activate (`returnTo=policy`,
 * 9fc1a7ab), a plain form: it returns to the same leave type there, so a refusal is read beside the checks that explain it.
 */
export async function archiveLeaveTypeAction(fd: FormData): Promise<LeaveTypeActionResult> {
  const s = await requireAdmin();
  const id = leaveTypeIdFrom(fd.get('id'));
  let error: string | null = null;
  try {
    if (!id) throw new LeaveTypeGoneError();
    await archiveLeaveType(s, { id, archived: archived(fd) });
  } catch (e) {
    error = await leaveTypeRefusalText(e);
  }
  if (fd.get('returnTo') === 'policy') redirect(leaveConfigTabHref(LEAVE_POLICY_HREF, id, error ? { error } : undefined));
  return error ? { ok: false, error } : { ok: true };
}
/**
 * 9fc1a7ab (Stage 1) — DUPLICATE. Copies the source type's settings and entitlement tables (never balances or history)
 * into a new, INACTIVE type and opens it on its Leave Policy tab, where Review & Activate says what is left to do before
 * it is made active. requireAdmin, like every other leave type command here; the service runs under the session's tenant
 * and row-level security. a32e894e revision 4: it answers with where to go, so a refused code or name is read in the
 * dialog that asked for it.
 */
export async function duplicateLeaveTypeAction(fd: FormData): Promise<LeaveTypeActionResult> {
  const s = await requireAdmin();
  let created: { id: string; tablesCopied: number };
  try {
    created = await duplicateLeaveType(s, {
      sourceId: String(fd.get('sourceId') ?? ''),
      code: String(fd.get('code') ?? ''),
      name: String(fd.get('name') ?? ''),
    });
  } catch (e) {
    return { ok: false, error: await leaveTypeRefusalText(e) };
  }
  const t = await getTranslations('admin.leaveConfigTypes.duplicate');
  return { ok: true, navigate: leaveTypeScreenHref(created.id, 'policy', { toast: t('done', { tables: created.tablesCopied }) }) };
}
/** Delete, after its prompt (a32e894e revision 4). The service asks the delete rule again under the configuration lock. */
export async function deleteLeaveTypeAction(fd: FormData): Promise<LeaveTypeActionResult> {
  const s = await requireAdmin();
  const id = leaveTypeIdFrom(fd.get('id'));
  try {
    if (!id) throw new LeaveTypeGoneError();
    await deleteLeaveType(s, { id });
  } catch (e) {
    return { ok: false, error: await leaveTypeRefusalText(e) };
  }
  return { ok: true, navigate: LEAVE };
}

// ADR-0033 33-4 — run the TOIL expiry sweep for today (manual; a scheduled job will do this later).
//
// requireAdmin(), not getSession() (ADR-0077 slice 3 review). Until slice 3 the service's first line was
// `if (!toilEnabled()) throw`, which was doing duty as the only check on this path — and since
// TOIL_ENABLED is set in no tracked env file it refused everyone. Slice 3 removed that gate deliberately
// (a lapsed entitlement must not strand a settlement the employer already owes), which left a mutating
// statutory sweep behind a bare session on a directly-POSTable server action. Same correction as
// openLeaveYearAction above. The service asserts it too — a redirect is a UX gate, not authority.
//
// IN THE BACKGROUND (core/toil-sweep-worker.ts): the sweep used to be one request transaction holding the tenant's
// Access lock and leave configuration lock for every employee. The action now checks the same authority and enqueues
// it; the page follows the job (components/leave/toil-sweep-job-panel.tsx) and, when it finishes, opens the address
// this action used to redirect to, `?processed=…&converted=…&lapsed=…&skipped=…` (lib/toil-sweep-job.ts
// `toilSweepResultHref`). `skipped` still carries core/toil.ts's `skippedOutOfScope` to the banner: dropping it would
// put the partial-sweep signal back where it was, the same success banner whether nothing was due or another
// company's statutory settlements were silently left behind.
export async function runToilExpiryAction() {
  const s = await requireAdmin();
  const today = todayInKualaLumpur();
  let job;
  try {
    job = await createToilExpiryJob(s, { today });
  } catch (e) {
    fail(TOIL_POLICY, e instanceof Error && e.message === TOIL_SWEEP_ALREADY_RUNNING ? new Error((await getTranslations('admin.toilPolicy.sweepJob'))('alreadyRunning')) : e);
  }
  revalidatePath(TOIL_POLICY);
  redirect(`${TOIL_POLICY}?job=${job!.id}`);
}

// RL Control Engine (0113) — year-end rollover: expire (or carry-forward, per each accrual's frozen flag) the
// replacement-leave balance at the year boundary. Supervised admin click; no cron. `asOf` defaults to this
// year's 31 Dec for calendar tenants (the service recomputes per-employment boundaries for anniversary).
// requireAdmin() for the reason given on runToilExpiryAction, and more sharply here: this writes a
// `replacement-leave-year.closed` marker, and `domain_event` has UPDATE/DELETE REVOKEd from ai_hr_app, so
// a marker written by the wrong caller cannot be undone through the product.
// In the background like runToilExpiryAction; the finished job opens the address this action used to redirect to,
// `?closed=1&closedAlready=…&closedProcessed=…&closedConverted=…&closedLapsed=…&closedCarried=…`.
export async function closeReplacementLeaveYearAction() {
  const s = await requireAdmin();
  const asOf = `${new Date().getUTCFullYear()}-12-31`;
  let job;
  try {
    job = await createReplacementYearCloseJob(s, { asOf });
  } catch (e) {
    fail(TOIL_POLICY, e instanceof Error && e.message === TOIL_SWEEP_ALREADY_RUNNING ? new Error((await getTranslations('admin.toilPolicy.sweepJob'))('alreadyRunning')) : e);
  }
  revalidatePath(TOIL_POLICY);
  redirect(`${TOIL_POLICY}?job=${job!.id}`);
}

// ADR-0033 33-5 — upsert one company's TOIL (leave-in-lieu) policy. Checkboxes ⇒ presence test.
//
// 296fc027: the form this serves MOVED to /admin/leave/replacement, so every redirect target moved with
// it. The action itself did not move — it stays here beside the two sweep actions it is related to, and
// beside `fail`/`ok`, which is what the plan asked for ("move the policy editor form and its
// setToilPolicyAction TARGET"). Redirecting to the old page would have landed the admin on a screen that
// no longer shows the form they just submitted, with their validation error invisible.
//
// 20e759a0 — THE PAGE IS NOW FILTERED TO ONE COMPANY (`?company=`), so every return path out of this
// action has to carry that selection back. It did not, and all three targets dropped it: `saved=1`, the
// premium-equivalent `warning=`, and `fail(LEAVE_REPLACEMENT, e)` on the error path. The consequence is
// worst on the error path — the admin is thrown onto the DEFAULT company's form, where the `?error=`
// banner describes a validation failure in a form that is no longer on screen.
//
// The id comes off the FormData, from the hidden `companyId` input the form already posts, so there is
// nothing new for the page to send. Saving from the "All companies" view therefore lands on the company
// whose Save was pressed rather than back on the stacked list — that is the company being edited, and it
// is where the saved/error banner belongs.
//
// `fail()` cannot be used any more: it appends `?error=` to whatever path it is given, so passing it a
// path that already carries `?company=` would produce two `?`. The redirect is built here instead.
export async function setToilPolicyAction(fd: FormData) {
  const s = await getSession();
  const companyId = String(fd.get('companyId') ?? '');
  const back = (params: string) =>
    `${LEAVE_REPLACEMENT}?${params}${companyId ? `&company=${encodeURIComponent(companyId)}` : ''}`;
  let warning: string | undefined;
  try {
    // 296fc027 — the eligibility criteria, read the way every other multi-select criteria form in this
    // codebase is read: one repeated hidden input per selected value, under the criterion's own key,
    // pulled back with getAll. No JSON round-trip. The key IS the stored JSONB key by construction
    // (core/replacement-eligibility.ts), so this loop needs no per-field wiring and cannot drift from the
    // picker. `setToilPolicy` normalises the result (dedupe, drop blanks, all-empty ⇒ NULL).
    const requestEligibility: ReplacementRequestEligibility = {};
    for (const c of REPLACEMENT_ELIGIBILITY_CRITERIA) {
      requestEligibility[c.key] = fd.getAll(c.key).map(String);
    }
    // Phase-B #14: premium_equivalent + allowing First-Schedule staff returns a banking-risk warning.
    const r = await setToilPolicy(s, {
      companyId,
      enabled: fd.get('enabled') === 'on',
      accrualBasis: String(fd.get('accrualBasis') ?? 'hours_worked') as ToilAccrualBasis,
      expiryDays: Number(fd.get('expiryDays') ?? 90),
      onExpiry: String(fd.get('onExpiry') ?? 'convert_to_pay') as ToilExpiryAction,
      allowFirstScheduleEligible: fd.get('allowFirstScheduleEligible') === 'on',
      autoAccrueOnApproval: fd.get('autoAccrueOnApproval') === 'on',
      carryForwardAtYearEnd: fd.get('carryForwardAtYearEnd') === 'on',
      // Both counts are posted on every save regardless of which unit is selected, so flipping the unit
      // and flipping back does not lose the other count — see the two-column note in migration 0380.
      expiryUnit: String(fd.get('expiryUnit') ?? 'days') as ToilExpiryUnit,
      expiryMonths: Number(fd.get('expiryMonths') ?? 3),
      // 29246f3d stage 2 — Expiry Date Basis. Read by PRESENCE like replacementLeaveFrom: a form that does not post
      // it leaves the stored basis alone (setToilPolicy validates the value).
      expiryBasis: fd.has('expiryBasis') ? (String(fd.get('expiryBasis')) as ToilExpiryBasis) : undefined,
      employeeRequestEnabled: fd.get('employeeRequestEnabled') === 'on',
      // 3fb1a611 (r299) — NOT POSTED ANY MORE: the Rules tab dropped "Replacement leave from" (nothing reads
      // it), so an absent field is passed as undefined and setToilPolicy keeps the stored value rather than
      // resetting it to the default on every save. A form that still posts it still sets it.
      replacementLeaveFrom: fd.has('replacementLeaveFrom')
        ? (String(fd.get('replacementLeaveFrom')) as ToilReplacementLeaveFrom)
        : undefined,
      requestEligibility,
      // r334 928f0454 — the extended-hours block. A checkbox is read by PRESENCE (the form posts nothing when
      // it is off), and the four numbers are read with the same defaults `setToilPolicy` and the column
      // defaults use, so a caller that somehow omits them writes the pre-r334 policy rather than NaN.
      extendedHoursEnabled: fd.get('extendedHoursEnabled') === 'on',
      extendedHalfDayMinutes: Number(fd.get('extendedHalfDayMinutes') ?? 240),
      extendedFullDayMinutes: Number(fd.get('extendedFullDayMinutes') ?? 480),
      extendedBreakMinutes: Number(fd.get('extendedBreakMinutes') ?? 0),
      extendedGraceMinutes: Number(fd.get('extendedGraceMinutes') ?? 0),
    });
    warning = r.premiumEquivalentWarning;
  } catch (e) {
    redirect(back(`error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(LEAVE_REPLACEMENT);
  // The warning has been produced since Phase-B #14 but the old target never read the param, so it was
  // dropped on every save. The new page renders it.
  redirect(warning ? back(`warning=${encodeURIComponent(warning)}`) : back('saved=1'));
}

// ADR-0069 — upsert one company's leave encashment policy (Company Leave Settings -> Encashment Policy).
// Checkboxes ⇒ presence test (mirrors setToilPolicyAction).
export async function setLeaveEncashmentPolicyAction(fd: FormData) {
  const s = await getSession();
  try {
    await setEncashmentPolicy(s, {
      companyId: String(fd.get('companyId') ?? ''),
      enabled: fd.get('enabled') === 'on',
      autoFreeze: fd.get('autoFreeze') === 'on',
    });
  } catch (e) {
    // a6fe37fc ROUND 5 (cutover) — RETURNS TO COMPANY RULES. The encashment policy was on Payroll impact
    // and is on Company rules now (IA §2.0.3, F40); returning to the leave TYPE screen would leave the
    // administrator looking at a list that does not contain what they just saved.
    fail(COMPANY_RULES, e);
  }
  ok(COMPANY_RULES);
}

/** Owner decision 12 November 2026 — one company's "minimum people present" for the leave recommendation, from Company
 *  rules. The service authorizes (administrator of that company), changes the value and records the audit event in one
 *  transaction; an empty box clears the minimum. A refusal returns to the same screen in the reader's language. */
export async function setLeaveTeamMinimumAction(fd: FormData) {
  const s = await getSession();
  try {
    await setLeaveTeamMinimum(s, { companyId: fd.get('companyId'), minimum: fd.get('minimum') ?? '' });
  } catch (e) {
    if (e instanceof LeaveTeamMinimumError) {
      const t = await getTranslations('admin.leaveConfigCompanyRules.teamMinimum.error');
      fail(COMPANY_RULES, new Error(t(e.code)));
    }
    fail(COMPANY_RULES, e);
  }
  ok(COMPANY_RULES);
}

// ADR-0032 C7 — upsert one company's attendance policy (the no-roster default schedule).
// Feedback 31474452: the page posts one dayType_<1..7> select ("full" | "half" | "rest") per ISO weekday
// instead of a plain workingDays checkbox list — decode those into the two arrays the service expects.
export async function setAttendancePolicyAction(fd: FormData) {
  const s = await getSession();
  /**
   * 6d091cc0 (r301) — WHERE THE SAVE LANDS: the Schedule screen, always, as a PLAIN path.
   *
   * r287 mapped a hidden `returnTo` through a two-entry closed list, because the form had two mounts. It has one
   * now (see SCHEDULE_TAB above), so there is nothing left to choose between and nothing is read from the request
   * body to decide it — which also closes the open-redirect question for good. The General tab is the default
   * tab, so no `?tab=` is needed; adding one is exactly the defect that hid every refusal (see SCHEDULE_TAB).
   */
  const backTo = SCHEDULE_TAB;
  const workingDays: number[] = [];
  const halfWorkingDays: number[] = [];
  for (let d = 1; d <= 7; d++) {
    const v = fd.get(`dayType_${d}`);
    if (v === 'full') workingDays.push(d);
    else if (v === 'half') halfWorkingDays.push(d);
  }
  // ADR-0069 + 7c834696: how an approved overtime request's minutes are resolved
  // (requested | system_calculated | smaller_of | greater_of). Anything unrecognised falls back to the
  // default rather than throwing — this is a select, not free text.
  const otRaw = String(fd.get('otApprovalCalculation') ?? 'system_calculated');
  const otApprovalCalculation = (
    otRaw === 'requested' || otRaw === 'smaller_of' || otRaw === 'greater_of' ? otRaw : 'system_calculated'
  ) as 'requested' | 'system_calculated' | 'smaller_of' | 'greater_of';
  try {
    await setAttendancePolicy(s, {
      companyId: String(fd.get('companyId') ?? ''),
      workStart: String(fd.get('workStart') ?? ''),
      workEnd: String(fd.get('workEnd') ?? ''),
      breakMinutes: Number(fd.get('breakMinutes') ?? 0),
      lateAfter: String(fd.get('lateAfter') ?? ''),
      halfDayBefore: String(fd.get('halfDayBefore') ?? ''),
      workingDays,
      halfWorkingDays,
      otApprovalCalculation,
      // Feedback 5249d43f: registered-device enforcement checkbox (absent when unchecked ⇒ false).
      requireRegisteredDevice: fd.get('requireRegisteredDevice') != null,
      geofenceMaximumAccuracyM:!fd.has('geofenceMaximumAccuracyM')?undefined:String(fd.get('geofenceMaximumAccuracyM')??'').trim()===''?null:Number(fd.get('geofenceMaximumAccuracyM')),
    });
  } catch (e) {
    fail(backTo, e);
  }
  ok(backTo);
}

// ADR-0054 — Location master data CRUD. requireAdmin gates the route; RLS gates the write per company.
/**
 * 639bf4a5 rev 2 (r338) — EVERY WAY OUT OF A LOCATION SCREEN, and the two that a refusal takes.
 *
 * The four writes below used to be posted from strips on the register itself, so "where does this land"
 * had one answer: the register. The register is a COMPANY LISTING now and carries no form at all — Add,
 * View and Edit each open a screen of their own — so each write has to land somewhere the operator can
 * see the result of it:
 *   saved   → THE LISTING, as they left it, landed on the row they just saved and highlighted
 *             (`?saved=1&focus=<id>#row-<id>`, the r265 idiom the clocking screens already use).
 *   refused → THE SCREEN THE FORM WAS ON, `error=<reason>` beside the fields, plus everything typed
 *             echoed under the `typed*` keys of ./work-locations/location-fields.ts — so the screen
 *             re-renders the operator's own values rather than what is on file.
 *
 * ⚠️ THE SCREEN IS DERIVED FROM A POSTED ID, NEVER FROM A POSTED URL. A refusal on Add goes to
 * `LOCATION_NEW_PAGE?companyId=<posted companyId>` and one on Edit to `locationEditPage(<posted
 * locationId>)`, each shape-checked as a uuid FIRST — junk gets the plain listing with the reason, the
 * same rule the clocking actions are held to (test/clocking-location-page.test.ts).
 *
 * ⚠️ `returnTo` IS POSTED AND IS UNTRUSTED, and it is the ONE thing here that comes from the browser as
 * a path. It is whitelisted BY SHAPE through lib/return-to.ts `workLocationsReturnTo`: a value that is
 * not `/admin/work-locations` or a path under it falls back to the listing, so no scheme, host or
 * protocol-relative form survives. It carries the listing's own `saved` / `focus` so Cancel and Back
 * land the operator back exactly where they were standing.
 */
function locationReturnTo(fd: FormData): string {
  return workLocationsReturnTo(fd.get('returnTo'));
}

/** A refusal onto a screen that may already carry a query — `fail()` concatenates `?error=` and cannot. */
function failLocationTo(page: string, message: string): never {
  redirect(withQueryParam(page, 'error', message));
}

/** The four fields as posted, raw strings — what the service is given AND what a refusal echoes back. */
function locationFieldsOf(fd: FormData): LocationFormValues {
  const out = {} as LocationFormValues;
  for (const field of LOCATION_FIELDS) out[field] = String(fd.get(field) ?? '');
  return out;
}

/**
 * 1fff489c — the duplicate banner. core/location.ts turns a 23505 on either partial unique index into a
 * typed error (the shiftUniqueError pattern); the SENTENCE is composed here, because only this layer can
 * reach getTranslations. Without it the admin saw drizzle's "Failed query: update "location" set "code" =
 * $1 … params: TWO,Two,MY,,BUKIT JALIL,…" — SQL and parameter values — which is what the reporter's
 * screen actually showed.
 */
async function locationRefusalMessage(e: unknown): Promise<string> {
  if (e instanceof LocationCodeTakenError) {
    const t = await getTranslations('admin.locations');
    return t('codeTaken', { code: e.code });
  }
  if (e instanceof LocationBranchTakenError) {
    const t = await getTranslations('admin.locations');
    // conflictCode is null only if the holding row vanished between the failure and the follow-up read.
    return e.conflictCode
      ? t('branchTaken', { branch: e.branch, code: e.conflictCode })
      : t('branchTakenNoCode', { branch: e.branch });
  }
  return publicErrorMessage(e);
}

/** Refused: back onto the screen the form was on, the reason beside the fields, everything typed echoed. */
async function locationRefused(page: string, typed: LocationFormValues, returnTo: string, e: unknown): Promise<never> {
  const params = new URLSearchParams();
  params.set('error', await locationRefusalMessage(e));
  params.set('from', returnTo);
  for (const field of LOCATION_FIELDS) params.set(typedLocationKey(field), typed[field]);
  redirect(`${page.includes('?') ? page + '&' : page + '?'}${params.toString()}`);
}

export async function createLocationAction(fd: FormData) {
  const user = await requireAdmin();
  const typed = locationFieldsOf(fd);
  const returnTo = locationReturnTo(fd);
  const companyId = String(fd.get('companyId') ?? '').trim();
  // The Add screen for a company that is not one — there is no such screen, so the reason lands on the
  // listing instead of a path built out of whatever was posted.
  const refusalPage = UUID_RE.test(companyId) ? `${LOCATION_NEW_PAGE}?companyId=${companyId}` : returnTo;
  let created: { id: string } | null = null;
  try {
    created = await createLocation(user, {
      companyId,
      code: typed.code,
      name: typed.name,
      country: typed.country || undefined,
      // ADR-0086 (0fe1ca2e, r331) — a `state` field was posted here too. `location.state` is no longer read
      // by anything, so the register stopped offering the control; a new site simply has no state. The
      // service still accepts and validates one (core/location.ts `cleanState`) for its own callers.
      // ADR-0086 — a `holidayGroupId` field was posted here and is retired with
      // `location.holiday_group_id` (migration 0484). A site is no longer one of the ways a holiday
      // calendar is chosen; `employment.holiday_group_id` is.
      // 1fff489c — the Branch this location serves. Blank = not mapped (the field is optional).
      branch: typed.branch || null,
    });
  } catch (e) {
    await locationRefused(refusalPage, typed, returnTo, e);
  }
  revalidatePath(LOCATIONS);
  redirect(locationSavedHref(returnTo, created!.id));
}

export async function updateLocationAction(fd: FormData) {
  const user = await requireAdmin();
  const typed = locationFieldsOf(fd);
  const returnTo = locationReturnTo(fd);
  const locationId = String(fd.get('locationId') ?? '').trim();
  if (!UUID_RE.test(locationId)) failLocationTo(returnTo, 'Location not found');
  try {
    await updateLocation(user, {
      locationId,
      code: typed.code,
      name: typed.name,
      country: typed.country || undefined,
      // ⚠️ ADR-0086 — `state` is DELIBERATELY NOT PASSED, not passed as null. The form no longer has the
      // field, so `fd.get('state')` is null, and `|| null` turned "the operator did not touch it" into
      // "clear it" — wiping the stored state on the first unrelated rename. `updateLocation` reads an
      // absent `state` as "keep"; see the note on that line for why the column is worth keeping.
      branch: typed.branch || null,
    });
  } catch (e) {
    await locationRefused(locationEditPage(locationId), typed, returnTo, e);
  }
  revalidatePath(LOCATIONS);
  redirect(locationSavedHref(returnTo, locationId));
}

export async function archiveLocationAction(fd: FormData) {
  const user = await requireAdmin();
  const returnTo = locationReturnTo(fd);
  try {
    await archiveLocation(user, { locationId: String(fd.get('locationId') ?? '') });
  } catch (e) {
    failLocationTo(returnTo, publicErrorMessage(e));
  }
  revalidatePath(LOCATIONS);
  redirect(returnTo);
}

export async function restoreLocationAction(fd: FormData) {
  const user = await requireAdmin();
  const returnTo = locationReturnTo(fd);
  try {
    await restoreLocation(user, { locationId: String(fd.get('locationId') ?? '') });
  } catch (e) {
    failLocationTo(returnTo, publicErrorMessage(e));
  }
  revalidatePath(LOCATIONS);
  redirect(returnTo);
}

// ADR-0070 — Clocking Location Management CRUD. requireAdmin gates the route. f9afd1ce (0459): a clocking
// location is a SHARED, tenant-level record, and the WRITE is a group administrator's — the service's
// assertGroupAdmin throws a plain-English refusal that reaches the banner, and RLS (app.is_group_admin() on
// INSERT/UPDATE/DELETE) says the same thing underneath.
//
// r423 (83c0d3c8) — THE LOCATION IS OPENED TO COMPANIES (`companyIds`, one entry per tick, at least one),
// carries an optional STATE and a STATUS (Active / Inactive — the existing archive stamp), and EVERY way out
// lands on Attendance › Locations, the clocking list (CLOCKING_LIST), never on a work location's screen:
//   saved   → the list with `saved=1`, `focus=<id>` and `#row-<id>`; a radius advisory rides along as `toast=`.
//   refused → the PAGE the form was on, `error=<reason>`, plus EVERYTHING typed echoed under the `typed*` keys
//             of app/admin/work-locations/clocking/form-fields.ts (the ticked companies comma-joined under
//             `typedCompanyIds`), so the page re-renders the operator's own values.
// THE PAGE IS DERIVED FROM THE POSTED ID, NEVER FROM A POSTED URL. `clockingLocationId` is shape-checked
// BEFORE any query; no redirect below can leave the Locations screens (test/clocking-location-page.test.ts).

/** The single-valued fields as posted, raw strings — what the service is given AND what a refusal echoes. */
function clockingFieldsOf(fd: FormData): ClockingFormValues {
  const out = {} as ClockingFormValues;
  for (const field of CLOCKING_FIELDS) out[field] = String(fd.get(field) ?? '');
  return out;
}

/** r423 — the ticked companies, one entry per tick. Nothing ticked posts nothing, which the service refuses. */
const companyIdsOf = (fd: FormData): string[] => fd.getAll(COMPANY_FIELD).map(String).filter(Boolean);

/** A posted coordinate: blank must reach the service's "must be a number", not become 0 (Number('') is 0). */
const coord = (v: string): number => (v.trim() === '' ? NaN : Number(v));

/**
 * The refusal, in the admin's language where the service has a typed error for it. The service's other
 * refusals already read as sentences and are shown verbatim.
 */
async function clockingRefusalMessage(e: unknown): Promise<string> {
  const t = await getTranslations('admin.locations');
  if (e instanceof ClockingLocationNameTakenError) return t('clockingNameTaken', { name: e.siteName });
  if (e instanceof ClockingLocationCompanyRequiredError) return t('companiesRequired');
  if (e instanceof ClockingLocationCompanyInUseError) {
    return t('companyInUse', { count: e.count, companies: e.companyNames.join(', ') });
  }
  return publicErrorMessage(e);
}

/**
 * r428 (83c0d3c8 contest) — the posted `returnCompany`, shape-checked. It arrives in a FormData, so it is
 * UNTRUSTED the same way every other posted id here is: a malformed value is simply dropped rather than
 * built into a redirect target. The page that posted it has already re-validated it against a real
 * record (the location's own companies, or the admin's own option set) BEFORE rendering the hidden field,
 * but this layer never relies on that — it only ever appends a syntactically valid uuid to a query.
 */
function returnCompanyOf(fd: FormData): string | undefined {
  const raw = String(fd.get('returnCompany') ?? '').trim();
  return UUID_RE.test(raw) ? raw : undefined;
}

/** The clocking list, or a company's own view of it when `returnCompany` names one. */
function clockingListHref(returnCompany?: string): string {
  return returnCompany ? `${CLOCKING_LIST}?company=${returnCompany}` : CLOCKING_LIST;
}

/** Refused: back onto the page the form was on, the reason beside the fields, everything typed echoed. */
async function clockingRefused(
  page: string,
  typed: ClockingFormValues,
  companyIds: string[],
  e: unknown,
  returnCompany?: string,
): Promise<never> {
  const params = new URLSearchParams();
  params.set('error', await clockingRefusalMessage(e));
  for (const field of CLOCKING_FIELDS) params.set(typedKey(field), typed[field]);
  params.set(TYPED_COMPANY_IDS, companyIds.filter((id) => UUID_RE.test(id)).join(','));
  // r428 — carried through so the page re-renders knowing which company it was opened from.
  if (returnCompany) params.set('company', returnCompany);
  redirect(`${page}?${params.toString()}`);
}

/** Saved: the clocking list (or a company's own view of it), landed on the row, highlighted; a radius
 *  advisory rides along as the toast. */
async function clockingSaved(id: string, warning: RadiusAdvisory | null, returnCompany?: string): Promise<never> {
  const dest = clockingListHref(returnCompany);
  revalidatePath(dest);
  const params = new URLSearchParams({ saved: '1', focus: id });
  if (warning) {
    const t = await getTranslations('admin.locations');
    params.set(
      'toast',
      warning.code === 'tight'
        ? t('radiusWarningTight', { radius: warning.radiusM })
        : t('radiusWarningWide', { radius: warning.radiusM }),
    );
  }
  redirect(`${dest}${dest.includes('?') ? '&' : '?'}${params.toString()}#row-${id}`);
}

export async function createClockingLocationAction(fd: FormData) {
  const user = await requireAdmin();
  const typed = clockingFieldsOf(fd);
  const companyIds = companyIdsOf(fd);
  const returnCompany = returnCompanyOf(fd);
  let saved: ClockingLocationWriteResult | null = null;
  try {
    saved = await createClockingLocation(user, {
      name: typed.name,
      lat: coord(typed.lat),
      lng: coord(typed.lng),
      // 1fff489c — the radius is REQUIRED by the service, passed as the raw form string so a blank field
      // reaches the "Radius is required" message rather than becoming NaN.
      radiusM: typed.radiusM,
      locationId: typed.locationId,
      address: typed.address || null,
      remarks: typed.remarks || null,
      reportLabel: typed.reportLabel || null,
      companyIds,
      state: typed.state || null,
      active: typed.status !== 'inactive',
    });
  } catch (e) {
    await clockingRefused(CLOCKING_NEW_PAGE, typed, companyIds, e, returnCompany);
  }
  // clockingRefused never returns; a refusal has already redirected.
  await clockingSaved(saved!.id, saved!.warning, returnCompany);
}

export async function updateClockingLocationAction(fd: FormData) {
  const user = await requireAdmin();
  const clockingLocationId = String(fd.get('clockingLocationId') ?? '').trim();
  if (!UUID_RE.test(clockingLocationId)) fail(CLOCKING_LIST, new Error('Clocking location not found'));
  const typed = clockingFieldsOf(fd);
  const companyIds = companyIdsOf(fd);
  const returnCompany = returnCompanyOf(fd);
  let saved: ClockingLocationWriteResult | null = null;
  try {
    saved = await updateClockingLocation(user, {
      clockingLocationId,
      name: typed.name,
      lat: coord(typed.lat),
      lng: coord(typed.lng),
      radiusM: typed.radiusM,
      locationId: typed.locationId,
      address: typed.address || null,
      remarks: typed.remarks || null,
      reportLabel: typed.reportLabel || null,
      companyIds,
      state: typed.state || null,
      // The radio always posts one of the two; anything else leaves the status as it is.
      active: typed.status === 'active' ? true : typed.status === 'inactive' ? false : undefined,
    });
  } catch (e) {
    await clockingRefused(clockingEditPage(clockingLocationId), typed, companyIds, e, returnCompany);
  }
  await clockingSaved(clockingLocationId, saved!.warning, returnCompany);
}

/**
 * r423 — Deactivate / Activate (the archive stamp) and Delete, from the list's row actions and the View
 * page. All land on the clocking list. The list asks for confirmation before Deactivate, with the number of
 * employees assigned.
 */
export async function archiveClockingLocationAction(fd: FormData) {
  const user = await requireAdmin();
  const dest = clockingListHref(returnCompanyOf(fd));
  try {
    await archiveClockingLocation(user, { clockingLocationId: String(fd.get('clockingLocationId') ?? '') });
  } catch (e) {
    redirect(withQueryParam(dest, 'error', publicErrorMessage(e)));
  }
  ok(dest);
}

export async function restoreClockingLocationAction(fd: FormData) {
  const user = await requireAdmin();
  const dest = clockingListHref(returnCompanyOf(fd));
  try {
    await restoreClockingLocation(user, { clockingLocationId: String(fd.get('clockingLocationId') ?? '') });
  } catch (e) {
    redirect(withQueryParam(dest, 'error', publicErrorMessage(e)));
  }
  ok(dest);
}

export async function deleteClockingLocationAction(fd: FormData) {
  const user = await requireAdmin();
  const t = await getTranslations('admin.locations');
  try {
    await deleteClockingLocation(user, { clockingLocationId: String(fd.get('clockingLocationId') ?? '') });
  } catch (e) {
    if (e instanceof ClockingLocationInUseError) {
      fail(CLOCKING_LIST, new Error(t('clockingInUse', { count: e.refs })));
    }
    fail(CLOCKING_LIST, e);
  }
  ok(CLOCKING_LIST);
}

// ── Benefit Scheme & Leave Entitlement Configuration (feedback b83c6a3b) ──────────────────────────────
// All redirect to the Entitlements tab (where the Benefit Scheme subsection lives). requireAdmin gates the
// route; RLS additionally gates the write (WITH CHECK app.is_admin()).

/**
 * ae5b84d5 — after a scheme-side configuration write COMMITS, true up every covered employee's
 * current-cycle balance (reprojectEntitlementForSchemeCohort loops the idempotent per-employee recalc).
 * Best-effort, following the recalcAfterProfileChange pattern in the personnel actions: the config save
 * has already committed and the recalc self-heals on the next trigger, so a hiccup here must never fail
 * the save the admin just made. Runs AFTER the service's own transaction — never inside it.
 */

function parseBands(fd: FormData): import('@/core/leave-compute').ServiceBand[] {
  const raw = String(fd.get('serviceBands') ?? '[]');
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/* 9a65f808 — ALL THREE GRADE-GROUP WRITES NOW RETURN TO SYSTEM_LABELS.
 *
 * The editor is on Settings → System Labels → Organisation, beside Job Grades (it was on
 * /admin/leave/approval under f12d77e5, and on the Entitlements screen before that). A redirect left
 * behind is not a cosmetic mismatch: the save would have worked and then thrown the admin onto a screen
 * with no grade-group card to show the result. A failure is worse — `fail()` carries the message in
 * `?error=`, so "this grade group is used by one or more leave approval rules" would surface on a page
 * with no grade-group form to attach it to, while the screen the admin was actually looking at silently
 * reloaded unchanged. The services and the FormData contract are untouched; only where the redirect lands
 * moved, with the card. */
export async function createGradeGroupAction(fd: FormData) {
  const s = await requireAdmin();
  try {
    await createGradeGroup(s, {
      name: String(fd.get('name') ?? ''),
      gradeIds: fd.getAll('gradeIds').map((v) => String(v)).filter(Boolean),
    });
  } catch (e) {
    fail(SYSTEM_LABELS, e);
  }
  ok(SYSTEM_LABELS);
}

export async function updateGradeGroupAction(fd: FormData) {
  const s = await requireAdmin();
  try {
    const { gradeIds } = await updateGradeGroup(s, {
      id: String(fd.get('id') ?? ''),
      name: String(fd.get('name') ?? ''),
      gradeIds: fd.getAll('gradeIds').map((v) => String(v)).filter(Boolean),
    });
    // 6e9a126e release three — the scheme-cohort true-up is GONE with benefit schemes, and NOTHING here
    // reprojects a balance. That conclusion SURVIVES 9a65f808, but its old reason does not, so do not read
    // the old one back in: a grade group is now an Employee Eligibility axis as well as an approval-routing
    // scope. The reason there is still nothing to reproject is the STORAGE, not the absence of a consumer —
    // an eligibility rule stores the group's member grades, expanded at pick time
    // (lib/grade-group-coverage.ts), never the group. So moving a grade between groups changes approval
    // routing immediately and changes no saved rule's criteria at all: there is no cohort to true up.
    // What it does change is whether a saved rule still covers a WHOLE group, and that is surfaced as
    // drift on the eligibility screen rather than silently rewritten from here. `gradeIds` is still
    // returned by the writer and still used by its own event payload.
  } catch (e) {
    fail(SYSTEM_LABELS, e);
  }
  ok(SYSTEM_LABELS);
}

export async function deleteGradeGroupAction(fd: FormData) {
  const s = await requireAdmin();
  try {
    await deleteGradeGroup(s, { id: String(fd.get('id') ?? '') });
  } catch (e) {
    // The refusal an admin is most likely to meet here — "used by one or more leave approval rules" — is
    // shown on the screen the card now lives on. It names a consequence on ANOTHER screen deliberately:
    // a grade group is shared vocabulary (approval routing AND entitlement eligibility since 9a65f808),
    // so its delete guard cannot be explained without naming a consumer.
    fail(SYSTEM_LABELS, e);
  }
  ok(SYSTEM_LABELS);
}






// SHARED LEAVE GROUPS (r88, feedback 1ef1cf95) — CRUD for the tenant-level groups that pool several leave
// types under one shared allowance. These replace the scheme-level combined-limit actions (create / update /
// delete / move / group-from-drag), which are gone with the tables they wrote: the reporter rejected the
// Benefit Scheme shape outright, so there is no scheme id on any of these forms and no drag-to-group path.

/** r82a 1ef1cf95 — read the OPTIONAL per-application cap out of a form. An empty box means "no cap", which
 *  is a real answer here and must arrive as null: `Number('')` is 0, so the usual Number(fd.get(...)) shape
 *  would turn "left blank" into a zero-day cap that refuses every application. Trim first so whitespace
 *  reads as blank too. A non-blank, non-numeric value stays NaN and the core validator rejects it loudly. */
function maxDaysPerApplicationFrom(fd: FormData): number | null {
  const raw = String(fd.get('maxDaysPerApplication') ?? '').trim();
  return raw === '' ? null : Number(raw);
}

/** The clash a leave type in two groups would be, rendered as a sentence naming BOTH — the plan's promise
 *  that we "tell you which one rather than silently moving it". Localized here, at the action boundary, the
 *  same way every other typed core error is (the core throws structured data, never a display string). */
async function sharedGroupFailure(e: unknown): Promise<never> {
  const t = await getTranslations('admin.leave.sharedGroup');
  // a6fe37fc ROUND 5 (cutover) — a shared leave group is a TENANT catalogue, not a property of one leave
  // type; it sat at the foot of the Leave types screen and moved to Company rules with the other three
  // company/tenant settings (IA §2.0.3, F3). These messages name the clashing group by name, so landing
  // them on a screen with no group editor on it would show an administrator a sentence about a form they
  // can no longer see.
  //
  // r281 (cdd7500b) — ENTITLEMENTS, not COMPANY_RULES. The reporter asked for the catalogue back on the
  // Leave types screen; it is drawn there at PAGE level, above the per-type workspace and outside it, so
  // it still reads as spanning several types rather than as a property of the selected one. The return
  // address follows the editor, exactly as it did at the cutover and for the same reason.
  //
  // 50d9b809 — SHARED_GROUPS, not ENTITLEMENTS. The editor left the Entitlements screen for its own
  // Shared Leave Groups page under Leave Settings, so every success and every refusal of the three actions
  // below returns there — the `?error=` banner lands on the page that holds the form it is about.
  if (e instanceof LeaveTypeAlreadyGroupedError) {
    return fail(SHARED_GROUPS, t('errorAlreadyGrouped', { type: e.leaveTypeName, group: e.groupName }));
  }
  if (e instanceof LeaveSharedGroupNameTakenError) {
    return fail(SHARED_GROUPS, t('errorNameTaken', { name: e.groupName }));
  }
  return fail(SHARED_GROUPS, e);
}

export async function createLeaveSharedGroupAction(fd: FormData) {
  const s = await requireAdmin();
  try {
    await createLeaveSharedGroup(s, {
      name: String(fd.get('name') ?? ''),
      totalLimitDays: Number(fd.get('totalLimitDays') ?? ''),
      maxDaysPerApplication: maxDaysPerApplicationFrom(fd),
      // 46afcc48 — the group's placement on the employee Leave tab. Read BY VALUE from a <select> that is
      // always submitted: reading it by presence would be trap 17 (an always-sent field cannot answer a
      // yes/no question). An absent or tampered value is narrowed to Hidden by the service, not here.
      essPlacement: String(fd.get('essPlacement') ?? ''),
      leaveTypeIds: fd.getAll('leaveTypeIds').map((v) => String(v)).filter(Boolean),
    });
  } catch (e) {
    await sharedGroupFailure(e);
  }
  ok(SHARED_GROUPS);
}

export async function updateLeaveSharedGroupAction(fd: FormData) {
  const s = await requireAdmin();
  try {
    await updateLeaveSharedGroup(s, {
      id: String(fd.get('id') ?? ''),
      name: String(fd.get('name') ?? ''),
      totalLimitDays: Number(fd.get('totalLimitDays') ?? ''),
      maxDaysPerApplication: maxDaysPerApplicationFrom(fd),
      // 46afcc48 — the group's placement on the employee Leave tab. Read BY VALUE from a <select> that is
      // always submitted: reading it by presence would be trap 17 (an always-sent field cannot answer a
      // yes/no question). An absent or tampered value is narrowed to Hidden by the service, not here.
      essPlacement: String(fd.get('essPlacement') ?? ''),
      leaveTypeIds: fd.getAll('leaveTypeIds').map((v) => String(v)).filter(Boolean),
    });
  } catch (e) {
    await sharedGroupFailure(e);
  }
  ok(SHARED_GROUPS);
}

export async function deleteLeaveSharedGroupAction(fd: FormData) {
  const s = await requireAdmin();
  try {
    await deleteLeaveSharedGroup(s, { id: String(fd.get('id') ?? '') });
  } catch (e) {
    fail(SHARED_GROUPS, e);
  }
  ok(SHARED_GROUPS);
}
