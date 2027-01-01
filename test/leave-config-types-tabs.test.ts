/**
 * a6fe37fc ROUND 2 — the NEW leave type screen (`/admin/leave-config/types`), five tabs, built
 * ALONGSIDE `/admin/leave/entitlements` and replacing nothing yet.
 *
 * ⚠️ THE FIRST CASE IN THIS FILE IS THE TRIPWIRE THAT DID NOT EXIST, AND THE ROUND HAD TO WRITE IT.
 * `test/leave-type-config-categories.test.ts` asserted that the retired accordion keys `approval`,
 * `display` and `calculation` never reappear as storage keys — re-using one makes an administrator's
 * stored `leaveTypeCards:<id>` payload hydrate onto the WRONG tab — and it was DELETED in `c9e18c7e`.
 * Of the 29 test files that read `components/leave-type-panel.tsx`, none carries its case. So nothing
 * would have caught a wrong key on the new screen: `tsc`, the targeted tests, `next build` and the full
 * gate all pass with one. That is what the first describe block is, written against the new file.
 *
 * The rest pins the three rules the rewrite obeys (migration order, Round 2):
 *   1. every sub-form keeps its tri-state marker and its hidden `name` — a form that posts
 *      `updateLeaveTypeAction` without its marker does not fail to save, it saves and WIPES the columns
 *      a neighbouring form owns;
 *   2. no server action changed signature and no new action was written;
 *   3. the left rail is re-created, not dropped.
 * …plus the two settings that move in, the old screens that keep their copy for one round, and the six
 * locales the r127 lesson says must be pinned somewhere (these files are multi-namespace, which is
 * exactly what i18n-coverage's static-key check skips).
 *
 * Static source guard — the repo convention for this DOM-runner-less feature area (the same shape as
 * leave-type-config-active-section.test.ts). Browser verification covers the interactive behaviour.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEAVE_CONFIG_MAP } from '../components/leave-config-map';
import { REGISTERED_ROUTES } from '../lib/permissions';
import { leavePack, LEAVE_ADMIN_DESTINATIONS } from '../packs/leave';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(resolve(here, '..', rel), 'utf8');

const TABS = 'app/admin/leave-config/types/leave-type-tabs.tsx';
const FORMS = 'app/admin/leave-config/types/leave-type-sub-forms.tsx';
const LIMITS = 'app/admin/leave-config/types/application-limits.tsx';
/** acf8325b: Application Fields with the document rules under Attachment, and Cancel Approved Leave. */
const FIELDS = 'app/admin/leave-config/types/application-fields.tsx';
const PAGE = 'app/admin/leave-config/types/page.tsx';
/** d5444f97: the pay items on Leave Policy, with Unpaid Leave and Negative Balance on their cards. */
const PAY_ITEMS = 'app/admin/leave-config/types/pay-item-cards.tsx';
/** df384f3d: the Reason setting the Application Fields form mounts. */
const REASON_SETTING = 'app/admin/leave-config/types/leave-reason-setting.tsx';

/**
 * 3ac01b97 (owner-approved plan, one Save per tab) — a card that takes part in its tab's one Save renders
 * <TabCardForm kind=…> (app/admin/leave-config/types/tab-save.tsx), which renders the <form> it replaced: the same
 * action, the same fields, the same marker. The form-body checks below read each one as the form it renders, so they
 * go on pinning what every card posts; the raw source is kept for the 3ac01b97 cases at the end.
 */
const asForms = (src: string) =>
  src
    .replace(/<TabCardForm\s+kind="(?:type|rules|defaultTable|unpaidLeave|negativeBalance|resignationPayItems)"(?:\s+confirmFields=\{[A-Z_]+\})?/g, '<form')
    .replaceAll('</TabCardForm>', '</form>');
const rawTabsSrc = read(TABS);
/** 54667f1a, acf8325b, d5444f97: the forms that are in files of their own are read with the other sub-forms. */
const rawFormsSrc = [FORMS, LIMITS, FIELDS, PAY_ITEMS].map(read).join('\n');
const tabsSrc = asForms(rawTabsSrc);
const formsSrc = asForms(rawFormsSrc);
const pageSrc = read(PAGE);
/** 10581fd1 — what the first three steps show, prepared beside the page; and the frame that draws every opened step under the one bar. */
const settingsSrc = read('app/admin/leave-config/types/leave-type-settings.tsx');
const frameSrc = read('app/admin/leave-config/types/leave-type-frame.tsx');
const screenSrc = read('app/admin/leave-config/types/leave-type-screen.tsx');
/** a32e894e revision 4 — the list the page opens on, and the controls the list and the leave type's header share. */
const listSrc = read('app/admin/leave-config/types/leave-type-list-screen.tsx');
const controlsSrc = read('app/admin/leave-config/types/leave-type-controls.tsx');
const newScreen = `${tabsSrc}\n${formsSrc}`;
/** The screens that keep their copy of a moved setting for exactly one round. */
/**
 * a6fe37fc ROUND 5 (cutover) — THE OLD PANEL IS DELETED, so the pair-wise comparisons below have nothing
 * to compare against and become one-sided assertions about the surviving screen.
 *
 * Round 2 built this screen ALONGSIDE `components/leave-type-panel.tsx` and several cases here pinned
 * that the two agreed — a field rendered on one and not the other would have been a setting that saved
 * differently depending on which screen you used. That risk is gone with the second screen: there is one
 * editor now. The assertions are kept and narrowed rather than deleted, because what they really pin is
 * "this screen renders no editor for a field the action treats as absent", which is still true and still
 * worth failing on.
 */
const OLD_PANEL_DELETED = true;
const payrollPageSrc = read('app/admin/leave/payroll/page.tsx');

const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;

/** The tab keys as the shipped file declares them, read from source (this is a client component; the
 *  repo's convention for it is a static scan, not an import that would pull React in). */
function tabKeysFromSource(): string[] {
  const m = tabsSrc.match(/export const TAB_KEYS = \[([^\]]*)\] as const;/);
  expect(m, 'TAB_KEYS literal not found in the tabs file').not.toBeNull();
  return [...m![1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

describe('a6fe37fc R2 · storage-key tripwire — the guard c9e18c7e deleted, re-written for the new screen', () => {
  it('never names a tab after a RETIRED accordion key (approval · display · calculation)', () => {
    const keys = tabKeysFromSource();
    for (const retired of ['approval', 'display', 'calculation']) {
      expect(
        keys,
        `'${retired}' is a retired accordion key: a stored leaveTypeCards:<id> payload naming it would hydrate onto the wrong tab`,
      ).not.toContain(retired);
      // The literal must not appear as a storage key anywhere in the file either — a remap entry or a
      // persisted sub-key would reintroduce the collision without touching TAB_KEYS.
      expect(tabsSrc.includes(`'${retired}'`), `the literal '${retired}' appears in ${TABS}`).toBe(false);
    }
  });

  it('names the tabs the design specifies, in the order the decisions are made (ea12f4c1 removed eligibility)', () => {
    expect(tabKeysFromSource()).toEqual([
      'identity',
      'entitlement',
      'application',
      'approvers',
    ]);
  });

  // 69d66f90 Stage 1 — no step buttons on any tab: every section of a tab is drawn at once, under its heading, gated
  // only by whether the tab (view) draws that section. Nothing is hidden behind a button. 565e61c4 — there is no review: not
  // a section, not a page.
  it('draws every section its tab owns, each on its own key, and hides none', () => {
    expect(tabsSrc).toContain('const drawn = (key: TabKey) => (steps as readonly string[]).includes(key);');
    for (const key of tabKeysFromSource()) {
      expect(tabsSrc.includes(`{drawn('${key}') && (`), `section for '${key}' drawn on its own key`).toBe(true);
    }
    expect(tabsSrc).not.toContain("drawn('review')");
    expect(pageSrc).not.toContain('LeaveTypeReviewScreen');
    expect(tabsSrc).not.toContain('hiddenStep');
    expect(tabsSrc).not.toContain('const [activeTab');
    // `aria-hidden` keeps the place of a note that does not apply; nothing is taken off the page with `hidden`.
    expect(tabsSrc).not.toMatch(/(?<!aria-)hidden=\{/);
  });
});

describe('69d66f90 · no step is remembered in the browser any more', () => {
  it('neither reads nor writes the old leaveTypeCards payload, and keeps no retired-key remap', () => {
    expect(tabsSrc).not.toContain('localStorage');
    expect(tabsSrc).not.toContain('RETIRED_');
    expect(tabsSrc).not.toContain('selectTab');
  });
});

/**
 * Rule 1. Every marker `app/admin/actions.ts` reads for a leave type, and the sub-form that owns it.
 * IA §1.2 counts 26 markers across the old panel's 23 forms plus one on the Payroll impact screen; all
 * 27 are re-rendered here, none merged and none split.
 */
const MARKERS = [
  // TAB 1 — the leave type
  // 5dce39eb — `leaveUnit` is DELIBERATELY GONE with the Leave Unit field: a marker left on the identity form
  // without its select would make every identity save write 'day' over an Hour type. Existing Hour types keep
  // Hour because nothing on the screen touches the column any more.
  'identity',
  'yearCycle',
  // bcf3c0ce — `visibility`, `placement`, `essView` and `formula` are DELIBERATELY GONE with Employee Visibility,
  // Employee Tab Placement and Employee Leave View Configuration. The action ignores them (pinned below), so a
  // stale form posting one changes nothing.
  'visual',
  // e0a606e2 — `aiSensitivity` is DELIBERATELY GONE with "Keep this type's name from the AI": the box, its line under
  // Name and its card form left the screen, and the action no longer reads the marker (pinned below), so a stale
  // post from an old tab keeps the stored mark.
  // d5444f97 revision 2 — `payrollImpact` is DELIBERATELY GONE with "Send to payroll module": nothing read the notice it sent. The
  // action does not read it and refuses a page that still posts it (pinned below).
  // a32e894e Stage 1 — Paid left Basic Information, so an identity save leaves it exactly as stored. d5444f97 revision 5:
  // `paidSetting` ("This leave type is unpaid") and `allowUpl` are DELIBERATELY GONE. One box, Allow Unpaid Leave, decides, and its
  // card's marker is `allowUnpaidUnder`: the Entitlement Type the page was drawn for, so its value is not 1 (pinned below).
  // 0a9934e0 stage 1 — Step 1's application-rule sections. Three NEW markers, none merged into a neighbour:
  // `minDays` (the new Minimum days per application), `counting` (Leave Duration Calculation, now HR-writable)
  // and `applicationFields` (Attachment / Reason Required or Optional, which left the document card on tab 4).
  // The moved forms (carry, maximum consecutive, backdating, advance notice, day types) keep their own markers.
  'minDays',
  'counting',
  'applicationFields',
  // TAB 2, who is eligible, is DELIBERATELY GONE with its marker (ea12f4c1, owner-approved plan): the saved conditions stay in
  // force and are read, not edited. The action no longer reads its fields and refuses an older page that still posts them
  // (pinned below).
  // TAB 3 — what they are entitled to
  // 80f9d462: `annualLeaveRendered` (r299) is DELIBERATELY GONE with the "Annual Leave" switch of the Earning Method form. The action
  // does not read it, so every leave type keeps the mark it has. The scheduler and Allow proration, beside that form, have no marker:
  // each is a card of a kind of its own in the tab's one Save (core/leave-type-tab-save.ts).
  'earningRendered',
  // 54667f1a — HR chose, on this card, that the leave type earns over the year. A NEW marker, not a merge: posted only then, so a
  // save that merely shows a method nobody chose does not put it in use (test/leave-earning-method-card-54667f1a.dom.test.tsx).
  'earningChosen',
  // a76bbe93 — `roundingMethodRendered` is GONE, deliberately: the Rounding method and its table left the
  // earning form, which now shows the stored Earned to Date rule read-only. With no form posting the marker,
  // the action leaves `rounding_*` exactly as stored on every save — the tri-state's PRESERVE branch, which
  // is the point. Pinned as absent below.
  // 845903a3 (r313) — ENTITLEMENT rounding, with its OWN marker: a form that ever renders the rule must be
  // the only thing that can clear it. a76bbe93: the one rounding setting on the screen.
  'entitlementRoundingMethodRendered',
  'carryBlockRendered',
  'negativeBalance',
  // TAB 4 — how it is applied for
  // 54667f1a (owner-approved plan) — `durations`, `balanceSource`, `overrideRules` and `duplicatePolicy` are DELIBERATELY GONE with
  // their cards: the action reads none of them and refuses a page that still posts one (pinned below). `minDaysDurations` says
  // that the page's minimum decides the durations; `offerEmergencyShown` that the Emergency Leave box was drawn.
  'minDaysDurations',
  'offerEmergencyShown',
  // c3d7050f: "Allow Full-Day Deduction for Half-Day Shifts" has a form and a marker of its own, sent only while the box is
  // shown (test/half-shift-deduction-card-c3d7050f.dom.test.tsx).
  'halfShift',
  'document',
  'applicationLimits',
  // a57a182b — "Replace approved Annual Leave on the same dates" in Application Rules. A NEW marker, not a merge: posted only while the
  // box is drawn, so a leave type that cannot have it keeps what is stored.
  'replacesAnnual',
  'maxConsecutive',
  'backdating',
  'minAdvance',
  'dayTypeInclusion',
  'applyNotice',
  // r301 (83511d3b) — Cancel Approved Leave. A NEW card with its own marker, not a merge into a neighbour.
  'cancelApproved',
  // TAB 5 — who approves it
  'partialApproval',
] as const;

describe('a6fe37fc R2 · rule 1 — every sub-form keeps its tri-state marker and its hidden name', () => {
  it.each(MARKERS)('posts the %s marker', (marker) => {
    expect(newScreen).toContain(`<input type="hidden" name="${marker}" value="1" />`);
  });

  it('renders the listed markers and no more — nothing was merged into a neighbour (80f9d462 removed annualLeaveRendered, r301 added cancelApproved, r313 entitlementRoundingMethodRendered; a76bbe93 removed roundingMethodRendered, 5dce39eb removed leaveUnit, bcf3c0ce removed visibility/placement/essView/formula, 0a9934e0 added minDays/counting/applicationFields, a32e894e added paidSetting, e0a606e2 removed aiSensitivity, c3d7050f added halfShift, ea12f4c1 removed eligibility, 54667f1a added earningChosen, minDaysDurations and offerEmergencyShown and removed durations, balanceSource, overrideRules and duplicatePolicy, d5444f97 removed payrollImpact)', () => {
    const count = [...newScreen.matchAll(/name="[a-zA-Z]+" value="1"/g)].length;
    expect(count, 'a marker was added, dropped or merged').toBe(MARKERS.length);
  });

  it('every form posting a leave-type action carries a marker, an id and the name', () => {
    // Split on the form openings; each chunk up to its </form> is one form body (no nesting here).
    const bodiesOf = (src: string) =>
      src
        .split('<form')
        .slice(1)
        .map((chunk) => chunk.slice(0, chunk.indexOf('</form>')));
    const configForms = bodiesOf(tabsSrc).filter((b) => b.includes('updateTypeAction'));
    // acf8325b — the forms of Application Fields and Cancel Approved Leave are in a file of their own. The id and the name of every
    // one of them are drawn by one component, read here in its place.
    const fieldsSrc = read(FIELDS);
    const ofLeaveType = fieldsSrc.slice(fieldsSrc.indexOf('function OfLeaveType('), fieldsSrc.indexOf('/** The supporting document rules as stored. */'));
    expect(ofLeaveType).toContain('name="id" value={leaveType.id}');
    const fieldForms = bodiesOf(asForms(fieldsSrc)).map((body) => body.replace('<OfLeaveType leaveType={leaveType} />', ofLeaveType));
    expect(fieldForms, 'attachment, its document rules, reason, message, cancellation').toHaveLength(5);
    // d5444f97 — Unpaid Leave and Negative Balance too. The pay items for a resignation post no column of the leave type.
    const payItemForms = bodiesOf(asForms(read(PAY_ITEMS))).map((body) => body.replace('<OfLeaveType leaveType={leaveType} />', ofLeaveType));
    expect(payItemForms.map((body) => body.includes('name="id"'))).toEqual([true, true, false]);
    fieldForms.push(...payItemForms.slice(0, 2));
    // The tabs file writes leave-type CONFIGURATION through updateTypeAction; the archive / delete forms
    // post their own actions and deliberately carry no marker (they touch no configuration column).
    expect([...configForms, ...fieldForms].length, 'expected the configuration forms to be found').toBeGreaterThan(10);
    for (const body of [...configForms, ...fieldForms]) {
      // df384f3d — the Reason setting is a marker of its own: its card posts no other. d5444f97 — so is `allowUnpaidUnder`.
      if (!body.includes('<LeaveReasonSettingField') && !body.includes('name="allowUnpaidUnder"')) expect(body).toContain('value="1"');
      expect(body).toContain('name="id"');
      // The hidden `name` is half of the contract: updateLeaveTypeAction always writes it, so a form
      // that omits it renames the leave type to an empty string on every save.
      expect(body).toContain('name="name"');
    }
    // The rules forms post the OTHER action and identify the type by leaveTypeId instead.
    for (const body of formsSrc
      .split('<form')
      .slice(1)
      .map((c) => c.slice(0, c.indexOf('</form>')))
      .filter((b) => b.includes('name="leaveTypeId"'))) {
      expect(body).toContain('value="1"');
    }
  });
});

/**
 * Rule 1, ONE LEVEL DOWN — and this is the level the defect lives at.
 *
 * ⚠️ THE FIRST DRAFT OF THIS FILE STOPPED ONE LEVEL ABOVE THE FAILURE IT EXISTS TO CATCH. It pinned that
 * every form posts its marker, its `id` and its hidden `name` — but not that the form still posts the
 * FIELDS the marker's branch in `updateLeaveTypeAction` reads. That gap is not academic: renaming the
 * shipped `name="hrRemarkRequired"` to `hrRemarkRequiredXX` left this suite 87/87 GREEN and `tsc` clean,
 * while every save of the document form would have written `hr_remark_required = false` — the marker is
 * present, so the branch runs, and an absent checkbox reads as OFF. "It saves, and it wipes its own
 * column", which is precisely the class the round was briefed to make impossible.
 *
 * So: for each marker, the fields its branch actually reads, checked against the FORM THAT CARRIES IT
 * rather than against the two files as a whole — a field that drifts into a neighbouring form is posted
 * on the wrong save and is exactly as lost.
 *
 * The table is kept honest in BOTH directions: every entry must also be a field `app/admin/actions.ts`
 * really reads (second case), and every marker on the screen must appear in the table (third case), so
 * neither a stale row nor a new marker with no row can sit here unnoticed.
 */
const actionsSrc = read('app/admin/actions.ts');

/** A field one marker's branch reads: how it appears in the form, and how the action reads it. */
type PostedField = { label: string; inForm: RegExp; inAction: RegExp };

/** `name="x"`, read as `fd.get('x')` / `formData.getAll('x')` / the rules action's `num('x')`. */
const posted = (name: string): PostedField => ({
  label: `name="${name}"`,
  inForm: new RegExp(`name="${name}"`),
  inAction: new RegExp(`(?:\\.get(?:All)?|num)\\('${name}'\\)`),
});

/**
 * 845903a3 (r313) — a field posted under a PARAMETERISED name. The rounding table is rendered by one
 * shared editor whose posted name is a prop, so there is no name="..." literal to find in the JSX; the
 * literal lives where the name is decided (the prop default, or the value passed at the mount). Matching
 * that is what actually pins the wire format — and it is stricter than the attribute was, because it
 * catches somebody changing the DEFAULT, which would silently repoint every existing save.
 */
const postedAs = (name: string, decidedBy: RegExp): PostedField => ({
  label: `fieldName for ${name}`,
  inForm: decidedBy,
  inAction: new RegExp(`(?:\\.get(?:All)?|num)\\('${name}'\\)`),
});

/** A field rendered once per key — `name={`prefix_${k}suffix`}`, read the same way in the action. */
const postedPerKey = (prefix: string, suffix = ''): PostedField => ({
  label: `name={\`${prefix}\${…}${suffix}\`}`,
  inForm: new RegExp('name=\\{`' + prefix + '\\$\\{[^}]+\\}' + suffix + '`\\}'),
  inAction: new RegExp('\\.get\\(`' + prefix + '\\$\\{[^}]+\\}' + suffix + '`\\)'),
});

/** Marker → every field its branch reads. Derived from app/admin/actions.ts, branch by branch. */
const MARKER_FIELDS: Record<(typeof MARKERS)[number], PostedField[]> = {
  // updateLeaveTypeAction — `identityFields`. 5dce39eb removed the optional audit `reason` input: the action
  // still reads it (an absent reason ⇒ the event carries none), but no form here posts it any more.
  // a32e894e Stage 1 — Description and Paid left Basic Information. The action now forwards `description` only when
  // a form posts it (none does here: stored descriptions are kept), and Paid is written with Allow Unpaid Leave.
  identity: [posted('code')],
  yearCycle: [posted('yearCycleValue')],
  visual: [posted('color'), posted('icon')],
  // setLeaveTypeRulesAction — the earning half and the rounding half ride two markers on ONE form.
  earningRendered: [posted('method'), posted('accrualDay')],
  // 54667f1a — that HR chose a method which earns over the year, and the method HR confirmed the legal minimum warning for.
  earningChosen: [posted('earningConfirmed')],
  // 845903a3 (r313) — the Entitlement rule's own branch. `entitlementRoundingBands` posts through the
  // SHARED RoundingBandsEditor under a parameterised name, so the literal is asserted here rather than
  // as a hardcoded attribute in the component.
  entitlementRoundingMethodRendered: [posted('entitlementRoundingMethod'), postedAs('entitlementRoundingBands', /fieldName="entitlementRoundingBands"/)],
  carryBlockRendered: [
    posted('carryForwardEnabled'),
    posted('carryForwardMax'),
    posted('carryForwardPercent'),
    posted('carryForwardExpiryMode'),
    posted('carryForwardExpiryMonths'),
    posted('carryForwardExpiryMonth'),
    posted('carryForwardExpiryDay'),
    posted('carryForwardIncludeEarned'),
  ],
  negativeBalance: [posted('allowNegativeBalanceValue'), posted('maxNegativeBalance')],
  halfShift: [posted('halfShiftFullDeduction')],
  // 0a9934e0 stage 1 — the attachment and reason Required / Optional switches LEFT this card for Step 1's
  // Application Fields (below); the card keeps the attachment details and the HR remark.
  document: [
    posted('mandatoryAfterDays'),
    posted('allowedMimeType'),
    posted('maxFileSizeMb'),
    posted('hrRemarkRequired'),
  ],
  // acf8325b: the reason left this card for one of its own (REASON_FIELDS below); the action reads either.
  applicationFields: [posted('requiresDocumentValue')],
  minDays: [posted('minDaysPerApplication'), posted('customMessageMinDays')],
  minDaysDurations: [posted('minDaysPerApplication')],
  counting: [posted('countingValue')],
  applicationLimits: [posted('maxDaysPerLeaveYear'), posted('maxDaysPeriod')],
  maxConsecutive: [posted('maxConsecutiveDays'), posted('maxConsecutiveUnit')],
  // Each rule's custom message rides ITS OWN rule's marker — one sub-form, one atomic save.
  // a32e894e Stage 1 — the backdating and advance-notice custom message inputs are gone: the action forwards those
  // two keys only when posted, so the stored text is kept, and core/leave.ts no longer delivers it.
  backdating: [posted('backdatingLimitDays')],
  minAdvance: [posted('minAdvanceDays'), posted('minAdvanceDayType')],
  offerEmergencyShown: [posted('offerEmergencyLeave')],
  dayTypeInclusion: [postedPerKey('dayType_')],
  applyNotice: [posted('enableApplyNotice'), posted('customMessageApplyNotice')],
  // r301 (83511d3b) — the switch, and the three settings the card posts only while the switch is ticked.
  cancelApproved: [
    posted('employeeCancelApproved'),
    posted('cancelNoticeDays'),
    posted('cancelApproval'),
    posted('cancelNotify'),
  ],
  partialApproval: [posted('perDateApproval')],
};

/**
 * df384f3d: Required or Optional, and the reasons ticked for the leave type. The setting is a marker of its own: a page
 * without it (an older one) leaves both as stored. acf8325b: they are a card of their own.
 */
const REASON_FIELDS = [posted('leaveReasonSetting'), posted('leaveTypeReasonIds')];

/**
 * A form's SCOPE is its body plus the source of every component it mounts (transitively). Three of these
 * forms render their fields through a local helper — RoundingBandsEditor, CarryExpiryFields,
 * ViewConfigExplanationFields — and a body-only scan would call those fields missing.
 */
const COMPONENT_SOURCE = new Map<string, string>(
  [tabsSrc, formsSrc, read(REASON_SETTING)].flatMap((src) => {
    const decls = [...src.matchAll(/^(?:export )?function ([A-Z][A-Za-z0-9]*)\s*\(/gm)];
    return decls.map(
      (d, i) =>
        [d[1], src.slice(d.index!, i + 1 < decls.length ? decls[i + 1].index! : src.length)] as [string, string],
    );
  }),
);

function withMountedComponents(body: string, seen = new Set<string>()): string {
  let out = body;
  for (const m of body.matchAll(/<([A-Z][A-Za-z0-9]*)/g)) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    const block = COMPONENT_SOURCE.get(m[1]);
    if (block) out += `\n${withMountedComponents(block, seen)}`;
  }
  return out;
}

/**
 * 808b50ea — a control drawn OUTSIDE a form that posts with it through the HTML `form` attribute. It belongs to that
 * form's scope, and only to it. (The AI name box that first needed this left the screen with e0a606e2; kept so a
 * future associated control is still scoped correctly.)
 */
function associatedControls(body: string): string {
  const id = body.match(/\sid=\{(\w+)\}/)?.[1];
  if (!id) return '';
  return [tabsSrc, formsSrc]
    .flatMap((src) => [...src.matchAll(new RegExp(`<input[^>]*?\\sform=\\{${id}\\}[^>]*?/>`, 'g'))].map((m) => m[0]))
    .join('\n');
}

/** Every `<form>` in the two new files, each with its mounted components (and 808b50ea's associated controls) folded in. */
const FORM_SCOPES = [tabsSrc, formsSrc].flatMap((src) =>
  src
    .split('<form')
    .slice(1)
    .map((chunk) => chunk.slice(0, chunk.indexOf('</form>')))
    .map((body) => ({ body, scope: `${withMountedComponents(body)}\n${associatedControls(body)}` })),
);

const scopeCarrying = (marker: string): string | null =>
  FORM_SCOPES.find((f) => f.body.includes(`name="${marker}" value="1"`))?.scope ?? null;

describe('a6fe37fc R2 · rule 1 one level down — the marker’s form still posts the fields its branch READS', () => {
  it.each(Object.entries(MARKER_FIELDS))('the %s form posts every field its branch reads', (marker, fields) => {
    const scope = scopeCarrying(marker);
    expect(scope, `no form in the new screen carries the ${marker} marker`).not.toBeNull();
    for (const field of fields) {
      expect(
        field.inForm.test(scope!),
        `the form carrying '${marker}' no longer posts ${field.label}, and updateLeaveTypeAction/` +
          `setLeaveTypeRulesAction still READS it under that marker — every save through this form would ` +
          `write the absent reading (false / null / cleared) over whatever is stored`,
      ).toBe(true);
    }
  });

  it('df384f3d, acf8325b — the reason has one form, which posts the setting and the reasons ticked for it', () => {
    const forms = FORM_SCOPES.filter((f) => f.body.includes('<LeaveReasonSettingField'));
    expect(forms).toHaveLength(1);
    for (const field of REASON_FIELDS) {
      expect(field.inForm.test(forms[0].scope), field.label).toBe(true);
      expect(field.inAction.test(actionsSrc), `${field.label} is read by the action`).toBe(true);
    }
  });

  it('every field in the table is one app/admin/actions.ts actually reads', () => {
    for (const [marker, fields] of Object.entries(MARKER_FIELDS)) {
      for (const field of fields) {
        expect(
          field.inAction.test(actionsSrc),
          `${marker} · ${field.label} is not read by app/admin/actions.ts — the table has gone stale, which ` +
            `makes the case above assert a field nothing consumes`,
        ).toBe(true);
      }
    }
  });

  it('the table covers every marker on the screen — a new marker cannot arrive without its fields', () => {
    expect(Object.keys(MARKER_FIELDS).sort()).toEqual([...MARKERS].sort());
  });

  it('the two fields the action reads and NO editor renders are absent HERE exactly as they are there', () => {
    // `roundingThreshold` (8fec719e retired the control) and `maxBalanceDays` (never had one on this
    // screen) are read by setLeaveTypeRulesAction but rendered by neither editor: absence means CLEAR for
    // the first and PRESERVE for the second, and that is today's behaviour on both screens. Pinned as an
    // equality so the pair cannot drift apart while the two screens are live side by side.
    expect(OLD_PANEL_DELETED).toBe(true);
    for (const field of ['roundingThreshold', 'maxBalanceDays']) {
      expect(
        newScreen.includes(`name="${field}"`),
        `${field} has grown an editor on the leave type screen — absence means CLEAR for roundingThreshold ` +
          `and PRESERVE for maxBalanceDays, so adding a control changes what a save does to a stored value`,
      ).toBe(false);
    }
  });

  it('a76bbe93 — the Earned to Date rule (rounding_*) has no editor and no marker, so every save preserves it', () => {
    // The action still reads the three fields behind `roundingMethodRendered`; a screen that posts neither
    // the marker nor the fields leaves them exactly as stored. A control reappearing here would let the
    // earning form write the Earned to Date rule again.
    for (const literal of ['name="roundingMethodRendered"', 'name="roundingMethod"', "'roundingBands'", '"roundingBands"']) {
      expect(newScreen.includes(literal), `${literal} is back on the leave type screen`).toBe(false);
    }
    expect(actionsSrc).toContain("if (fd.get('roundingMethodRendered') == null) return undefined;");
  });
});

describe('a6fe37fc R2 · rule 2 — no new server action, no changed signature', () => {
  it('posts only the existing leave-type actions (3ac01b97 added the tab save to app/admin/actions.ts, not here)', () => {
    for (const action of [
      'updateLeaveTypeAction',
      'archiveLeaveTypeAction',
      'deleteLeaveTypeAction',
      'setLeaveTypeRulesAction',
      'createLeaveTypeAction',
      // 3ac01b97 (owner-approved plan) — the tab's one Save. It applies the cards through the four actions'
      // own readers and services, whose signatures are unchanged; they stay for their other callers.
      'saveLeaveTypeTabAction',
    ]) {
      expect([pageSrc, settingsSrc, listSrc, controlsSrc].join('\n')).toContain(action);
    }
    // Nothing under the new route defines a server action of its own.
    for (const src of [pageSrc, settingsSrc, listSrc]) expect(src.includes("'use server'"), 'the page must not declare server actions').toBe(false);
    expect(tabsSrc.includes("'use server'")).toBe(false);
  });
});

describe('a6fe37fc R2 · rule 3 — every leave type stays reachable from this page', () => {
  // a32e894e revision 4 — the rail became the list the page opens on; one leave type is a screen of its own.
  it('mounts the leave type list with the add form, or one leave type\'s tabs', () => {
    expect(pageSrc).toContain('<LeaveTypeListScreen');
    // 10581fd1 — its steps are one screen, which keeps every opened one.
    expect(pageSrc).toContain('<LeaveTypeScreen\n');
    expect(screenSrc).toContain('<LeaveTypeStep {...step.draw.props} view={view} />');
    expect(listSrc).toContain('<LeaveTypeList');
    const addFormIdx = listSrc.indexOf('<LeaveTypeAddButton');
    expect(addFormIdx).toBeGreaterThan(-1);
    expect(listSrc.indexOf('action={createLeaveTypeAction}', addFormIdx)).toBeGreaterThan(addFormIdx);
  });

  it('does not import the old panel — the file Round 5 deletes', () => {
    // An IMPORT, not a mention: the doc comments name that file deliberately, and a source scan does not
    // strip comments (the pack-drift ratchet's documented false positive, generalised).
    const imports = (src: string) => [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    for (const [file, src] of [
      [PAGE, pageSrc],
      [TABS, tabsSrc],
      [FORMS, formsSrc],
    ] as const) {
      expect(
        imports(src).filter((p) => p.includes('leave-type-panel')),
        `${file} must not depend on the panel Round 5 deletes`,
      ).toEqual([]);
    }
  });
});

describe('a6fe37fc R2 · the setting that moves onto the leave type', () => {
  // d5444f97 revision 2 — Send to payroll module, the other one, is removed. Unpaid leave and the pay items are what is left.
  it('Send to payroll module is on no screen, no code writes or reads it, and Unpaid Leave is on Leave Policy with the pay items (revision 3)', () => {
    for (const [file, src] of [[TABS, newScreen], [PAGE, pageSrc], ['app/admin/leave/payroll/page.tsx', payrollPageSrc]] as const) {
      for (const gone of ['name="payrollImpact"', 'name="sendToPayroll"', 'sendToPayroll', 'payroll-send-section']) expect(src, `${file}: ${gone}`).not.toContain(gone);
    }
    // The column stays for a later clean-up: declared in the schema, and named by no action, service or list.
    expect(read('db/schema.ts')).toContain("sendToPayroll: boolean('send_to_payroll')");
    for (const file of ['app/admin/actions.ts', 'core/admin.ts', 'core/read.ts', 'core/leave.ts', 'localization/my/leave.ts', 'localization/my/provision.ts']) {
      expect(read(file), file).not.toContain('sendToPayroll');
    }
    // Drawn once, on Leave Policy, in this order; there is no Payroll Impact section any more.
    expect(rawTabsSrc).not.toContain("drawn('payroll')");
    const policy = rawTabsSrc.slice(rawTabsSrc.indexOf("{drawn('entitlement') && ("), rawTabsSrc.indexOf("{drawn('application') && ("));
    expect(policy.length).toBeGreaterThan(500);
    const cards = ['<NegativeBalanceCard', '<UnpaidLeaveCard', '<ResignationPayItemsCard'];
    for (const card of cards) expect(rawTabsSrc.split(card), card).toHaveLength(2);
    const at = cards.map((card) => policy.indexOf(card));
    expect(at.every((x) => x > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    const card = read(PAY_ITEMS);
    // d5444f97 revision 5 — one box, whose answer and whose marker (the Entitlement Type it was drawn for) are always posted, and
    // both are read by the action. No page posts the two former boxes.
    expect(card).toContain('<input type="hidden" name="allowUnpaidUnder" value={under} />');
    expect(card).toContain("<input type=\"hidden\" name=\"allowUnpaid\" value={ticked ? 'yes' : 'no'} />");
    for (const field of ['allowUnpaidUnder', 'allowUnpaid']) expect(posted(field).inAction.test(actionsSrc), field).toBe(true);
    for (const gone of ['name="paidSetting"', 'name="unpaid"', 'name="allowUpl"', 'name="allowUnpaidLeaveValue"']) expect(newScreen, gone).not.toContain(gone);
  });

  it('Per-date approval is on tab 5, with its marker and its field', () => {
    const tab5 = tabsSrc.slice(tabsSrc.indexOf("{drawn('approvers') && ("));
    expect(tab5).toContain('name="partialApproval" value="1"');
    expect(tab5).toContain('name="perDateApproval"');
  });

  it('Per-date approval has exactly ONE editor, and it is on this screen', () => {
    // ROUND 2: "NEITHER old screen loses its copy this round" — a setting editable in two places for one
    // round was the deliberate price of "something works at every point". ROUND 5 closes that window, and
    // the case is inverted rather than deleted, because the property that matters is the one it was
    // buying time against: ONE marker, ONE column, ONE editor. Per-date approval's other copy went with
    // the leave type panel. The old Payroll impact screen holds no setting at all: it only sends a bookmark on.
    expect(OLD_PANEL_DELETED).toBe(true);
    expect(newScreen.match(/name="partialApproval" value="1"/g)).toHaveLength(1);
    expect(payrollPageSrc).toContain('redirect(');
    expect(payrollPageSrc).not.toContain('<form');
  });
});

describe('a6fe37fc R2 · nothing on the leave type screen was dropped in the move', () => {
  // IA §3.1 maps the old screen's functions onto the new one; every one of them writes or reads a named
  // field, so the field is what a rewrite can silently lose. One representative field per function.
  //
  // ⚠️ THIS LIST IS ONLY AS COMPLETE AS THE TABLE IT IS KEYED TO, AND THE TABLE WAS NOT COMPLETE. F47 and
  // F48 below are on the old screen today and were missing from §3.1 — both landed BEFORE the design's
  // baseline (main@0c01befc) — so the first draft of this guard could not see the new screen drop them.
  // They are in §3.1 now, and they are pinned here. A function absent from the table is invisible to a
  // table-keyed guard: when a surface is found missing, the DOCUMENT is half the fix.
  it.each([
    // a32e894e Stage 1 — F6 Description left Basic Information (stored values kept); pinned as absent below.
    ['F8 leave year type', 'name="yearCycleValue"'],
    ['F9 earning method', 'name="method"'],
    ['F9 accrual day', 'name="accrualDay"'],
    // a76bbe93 — F9's Rounding method and its table left the screen (one rounding setting); what stays of
    // it is the read-only Earned to Date line for an earned type that has a stored rule.
    ['F9 Earned to Date rounding (read-only)', "t('subStep.earnedToDateRoundingLine'"],
    // 845903a3 (r313) — the table's posted name is a PARAMETER of the shared RoundingBandsEditor, so the
    // literal is the value passed at the mount: it must post under its OWN name.
    ['F9 entitlement rounding table', 'fieldName="entitlementRoundingBands"'],
    ['F9 entitlement rounding', 'name="entitlementRoundingMethod"'],
    ['F10 carry forward', 'name="carryForwardMax"'],
    ['F10 carry expiry', 'name="carryForwardExpiryMode"'],
    // ea12f4c1 — F13, who is eligible, left the screen on purpose; pinned as absent below.
    // 54667f1a — F14 durations, F21 balance source, F23 duplicate policy and F25 override rules left it too; pinned as absent below.
    // 0a9934e0 stage 1 — the Required / Optional switch moved to Step 1's Application Fields.
    ['F15 document', 'name="requiresDocumentValue"'],
    ['F15 file types', 'name="allowedMimeType"'],
    ['F16 backdating', 'name="backdatingLimitDays"'],
    ['F17 advance notice', 'name="minAdvanceDays"'],
    ['F17 notice unit', 'name="minAdvanceDayType"'],
    ['F18 year cap', 'name="maxDaysPerLeaveYear"'],
    ['F18 cap period', 'name="maxDaysPeriod"'],
    ['F19 consecutive cap', 'name="maxConsecutiveDays"'],
    ['F20 negative balance', 'name="allowNegativeBalanceValue"'],
    ['F20 negative floor', 'name="maxNegativeBalance"'],
    ['F22 unpaid leave', 'name="allowUnpaid"'],
    ['F24 day types', 'name={`dayType_${k}`}'],
    ['54667f1a the Emergency Leave offer (was one of the override rules)', 'name="offerEmergencyLeave"'],
    // a32e894e Stage 1 — the backdating and advance-notice messages were removed (owner-approved); the minimum-days
    // message and the apply-time notice stay.
    ['F29 minimum days message', 'name="customMessageMinDays"'],
    ['F29 apply-time message', 'name="customMessageApplyNotice"'],
    ['F32 visual', 'name="icon"'],
  ])('%s survived the move (%s)', (_fn, field) => {
    expect(newScreen).toContain(field);
  });

  it('a32e894e Stage 1 — Description, Paid (as a box) and the two timing messages are off the screen on purpose', () => {
    for (const gone of ['name="description"', 'name="paid"', 'name="customMessageBackdating"', 'name="customMessageMinAdvance"'])
      expect(newScreen, gone).not.toContain(gone);
  });

  it('F11 the entitlement tables have one home, the Entitlement Table step; F12 run accrual left a pointer behind', () => {
    // IA §2.3: a second implementation of the tables is what this item exists to remove. 4a310717 — the second MOUNT is gone
    // too: Leave Policy says how the leave type works, and the step after it says who receives which table.
    expect(pageSrc).not.toContain('<EntitlementTablesBlock');
    expect(tabsSrc).not.toContain('entitlementTablesSection');
    expect(settingsSrc).not.toContain('<EntitlementTablesBlock');
    expect(read('app/admin/leave-config/entitlement-tables/leave-type-tables-step.tsx').match(/<EntitlementTablesBlock/g)).toHaveLength(1);
    expect(read('app/admin/leave-config/entitlement-tables/page.tsx')).toContain('<EntitlementTablesBlock');
    // 10b59703 — F12 moved OFF the leave type (it runs a calculation over employees); the tab keeps a
    // one-line pointer in the slot the button occupied, resolved through the map. IA §3.1 F12 carries the
    // dates. r281 (09386e29) — UPDATED, NOT LOOSENED: the tool moved once more, from Generate Entitlement
    // to a page of its own, because that screen CREATES a leave year's entitlement and this one tops up
    // what was already earned. This case's property — the tab has no dialog and DOES have a live pointer
    // to wherever the tool is — is unchanged; the target is re-derived through the map, as before.
    for (const src of [pageSrc, settingsSrc]) expect(src).not.toContain('<EarnedAccrualDialog');
    expect(settingsSrc).toContain("leaveConfigScreenHref('earnedAccrual')");
    expect(settingsSrc).toContain("t('entitlementStep.accrualMovedPointer')");
    expect(settingsSrc).toMatch(/\n      accrualPointer,\n/);
    expect(tabsSrc).toContain('{accrualPointer}');
    expect(tabsSrc).not.toContain('{accrualSection}');
    // THE SCREEN IT MOVED TO — asserted here so this case can never go green on a tab that simply lost
    // its pointer's destination.
    expect(read('app/admin/leave-config/earned-accrual/page.tsx')).toContain('<EarnedAccrualDialog');
    expect(read('app/admin/leave-config/generate/page.tsx')).not.toContain('<EarnedAccrualDialog');
  });

  it('F2 the health derivation is read, not recomputed — and the full LISTING is on its own screen now', () => {
    // r279 (3fbf7a02) — UPDATED, NOT DELETED, and the subject of this case is unchanged: the health facts
    // this screen shows are READ from `leaveConfigHealthAll`, never recomputed. What moved is the full
    // traffic-light CARD. It was drawn at page level here and named nowhere in the menu, so the screen
    // that explains a 0.00 balance could only be found by already knowing it was here and scrolling; it
    // has its own fly-out row and its own page now. What stays on this screen is the derivation and the
    // two SCOPED surfaces it feeds — the rail's per-type "reaches nobody" badge, and the per-type
    // `LeaveConfigHealthNotice` beside each type's own tables — because a warning shown away from the
    // thing it is about gets ignored. So the assertion follows the property: the derivation is still
    // read here, and the card is asserted GONE, so a half-done move that leaves two copies fails.
    expect(listSrc).toContain('leaveConfigHealthAll(');
    expect(listSrc).toContain('filter(tablesReachNobody)');
    expect(pageSrc, 'the full listing moved to its own page; two copies of one list drift').not.toContain(
      '<LeaveConfigHealthCard',
    );
    // THE SCREEN IT MOVED TO — asserted here so this case can never go green on a page that simply lost
    // its card with nothing put in its place.
    const moved = read('app/admin/leave-config/balance-health/page.tsx');
    expect(moved).toContain('<LeaveConfigHealthCard');
    expect(LEAVE_ADMIN_DESTINATIONS.children.map((c) => c.href)).toContain(
      '/admin/leave-config/balance-health',
    );
  });

  it('F47 the Employee Balances way in (r242) is a Leave Config SUBMENU ROW now, at its unchanged address', () => {
    // r242 3a3f5a2d exists because an HR admin looking one person's balances up came to Leave Config and
    // found nothing pointing at Leave Inquiry. Dropping the way in re-creates that exact complaint.
    //
    // 5ca446db (r269) — UPDATED, NOT DELETED, because the DECISION being reversed is only WHERE the way in
    // lives, not whether there is one. r242 answered F47 with a single underlined link in this page's
    // header; the reporter came back and asked (for the second time) for a menu row instead. A permanent
    // row on every Leave Config screen serves F47 strictly better than one link on one page, so the
    // assertion follows the property onto the row — and the link is asserted GONE, so a half-done change
    // that removes the link without adding the row fails here.
    // r281 (a73d1e14) — UPDATED, NOT LOOSENED. This resolved the row as `children.at(-1)`, which was a
    // spelling of "the row exists" that happened to work while it was last. A later, unrelated item
    // appended Special Setting below it (the reporter drew it at the very bottom), so the row is resolved
    // BY NAME here and its position is pinned where positions belong — test/leave-flyout-nav.test.ts,
    // which owns the fly-out's exact order. F47's property is about there being a way in at all.
    const ROW = LEAVE_ADMIN_DESTINATIONS.children.find(
      (c) => c.labelKey === 'employeeLeaveInquiry',
    )!;
    expect(ROW, 'the way in F47 promised is gone from the menu').toBeTruthy();
    expect(ROW.href, 'the address r242 promised would not move').toBe('/leave/employee-balances');
    expect(ROW.ownedSubpaths).toEqual(['/leave/employee-records']);
    expect(pageSrc).not.toContain('href="/leave/employee-balances"');
    expect(pageSrc).not.toContain("t('employeeBalancesAction')");
    expect(read('app/admin/leave-config/types/page.tsx')).not.toContain('href="/leave/employee-balances"');
  });

  it('F48 the negative-balance-needs-a-limit list (r126) survived, predicate and all', () => {
    // 9861b8a4's list of types set to allow a negative balance with NO floor: the permission the switch
    // unlocks is inert on them, and the half-made decision has to be visible somewhere page-level.
    // a32e894e revision 4 — it is on the list, where every leave type is in view.
    expect(listSrc).toContain("t('negativeBalanceNeedsLimitTitle')");
    expect(listSrc).toContain("t('negativeBalanceNeedsLimitHelp')");
    // The PREDICATE, not just the card: a list built on a different rule is a different list.
    expect(listSrc).toContain('type.allowNegativeBalance === true && type.maxNegativeBalance == null && !type.archivedAt');
    // Rendered only when non-empty — a permanent empty banner is furniture, and furniture stops being read.
    expect(listSrc).toContain('negativeBalanceNeedsLimit.length > 0 &&');
  });

  it('F6 the identity form is ALWAYS shown (73cbffa1), saved by the tab bar (3ac01b97), with no Archive/Delete beside it', () => {
    // r258 restored a Rename toggle and this case pinned it "so the toggle cannot be dropped a second time
    // without saying so". 73cbffa1 is that explicit decision (owner-approved plan): the fields are always
    // shown, and the toggle's safety moved to a Save / Discard pair that is disabled until something
    // changes, an "Unsaved changes" marker and the existing "Save changes?" confirmation.
    expect(tabsSrc).not.toContain('editingName');
    expect(tabsSrc).not.toContain("t('rename')");
    expect(tabsSrc).toContain('<LeaveTypeIdentityForm');
    const start = tabsSrc.indexOf('function LeaveTypeIdentityForm(');
    expect(start).toBeGreaterThan(-1);
    const formOpen = tabsSrc.indexOf('<form', start);
    const formClose = tabsSrc.indexOf('</form>', formOpen);
    const identityForm = tabsSrc.slice(formOpen, formClose);
    // TWO markers on ONE submit: identity and visual — plus the id and the name. 5dce39eb took leaveUnit off
    // with the Leave Unit field; e0a606e2 removed the AI box, so an identity save posts neither leave_unit nor the
    // AI mark.
    expect(identityForm).toContain('<input type="hidden" name="identity" value="1" />');
    expect(identityForm).toContain('<input type="hidden" name="visual" value="1" />');
    expect(identityForm).not.toContain('name="leaveUnit"');
    expect(identityForm).not.toContain('name="leaveUnitValue"');
    expect(identityForm).not.toContain('name="aiSensitivity"');
    // e0a606e2 — the AI box under Name is gone (808b50ea had drawn it here, joined to its own card by `form=`).
    expect(identityForm).not.toContain('name="aiSensitive"');
    expect(identityForm).not.toContain('aiFormId');
    expect(identityForm).not.toContain('name="reason"');
    expect(identityForm).toContain('name="id" value={id}');
    // 5bd47b9c stage 2 — the Name input gained the live-preview onChange, so its attributes sit on separate lines.
    expect(identityForm).toMatch(/name="name"\s+defaultValue=\{name\}/);
    // The pickers live inside the form (they post `icon` / `color`).
    expect(identityForm).toContain('<LeaveIconPicker');
    expect(identityForm).toContain('<LeaveColourPicker');
    // 3ac01b97 — the dirty-gated Save + Discard moved to the tab's one save bar (tab-save.tsx), and a change to the
    // Name or Code still asks "Save changes?" there, and so does the Entitlement Type (d5444f97: with what it means for pay).
    expect(identityForm).not.toContain('<ConfirmSubmit');
    expect(identityForm).not.toContain("{t('discardChanges')}");
    expect(rawTabsSrc).toContain(
      '<TabCardForm kind="type" confirmFields={IDENTITY_CONFIRM_FIELDS} ask={ask} action={updateTypeAction}',
    );
    expect(rawTabsSrc).toContain("const IDENTITY_CONFIRM_FIELDS = ['code', 'name', 'entitlementType'];");
    // a32e894e revision 4, 10581fd1 — the Status switch, Duplicate and Delete are on the leave type's row in the list; no form
    // of this tab carries them.
    expect(tabsSrc).not.toContain('archiveTypeAction');
    expect(tabsSrc).not.toContain('deleteTypeAction');
    // 69d66f90 — the title carries the section's unsaved / failed dots.
    const header = tabsSrc.slice(tabsSrc.indexOf("{tTabs('tab.identity')}\n                <SectionMarker section=\"identity\" />"));
    expect(header.length).toBeGreaterThan(1000);
    expect(header.slice(0, header.indexOf('</CardHeader>'))).not.toContain('<form');
  });

  it('the sibling navigation and the tour anchor came across with the screen', () => {
    // Without the map this screen cannot reach any other leave-config screen at all; `current="leaveTypes"`
    // because it IS that screen — the map names screens, not addresses.
    // a32e894e revision 4 — the leave type's screen draws the map as its steps; the list has the way back to Leave Settings.
    expect(read('app/admin/leave-config/types/page.tsx')).toContain('steps={await leaveTypeStepsOf(type, view)}');
    expect(listSrc).toContain("LeaveSettingsBackLink({ current: 'leaveTypes' })");
    // lib/module-tours.json → leave · config anchors on this attribute, and carrying the anchor from
    // Round 2 is what made the cutover's repoint a ONE-LINE change to that file rather than a re-scripted
    // tour. A tour step whose route no longer resolves to a screen is a tour that opens on a redirect.
    expect(listSrc).toContain('data-tour="leave-config"');
    const tours = JSON.parse(read('lib/module-tours.json')) as Record<
      string,
      { id: string; steps: { id: string; route: string; target: string | null }[] }
    >;
    const step = Object.values(tours)
      .flatMap((m) => m.steps)
      .find((x) => x.target === '[data-tour="leave-config"]');
    expect(step, 'the leave-config tour step no longer anchors on this attribute').toBeTruthy();
    expect(step!.route).toBe('/admin/leave-config/types');
  });
});

/**
 * 5dce39eb (owner-approved plan) — Step 1 loses "Reason for change" and "Leave Unit", and three rarely-changed
 * settings move into one collapsed "More settings" section at the bottom of the tab. Only their PLACE changed:
 * each keeps its own form, its own marker and its own Save. Rendered behaviour (closed by default, the saves
 * still post) is pinned in test/5dce39eb-leave-type-more-settings.dom.test.tsx; what the action then writes
 * (an Hour type stays Hour, a save with no reason still records its event) in
 * test/5dce39eb-leave-type-identity-save.test.ts.
 */
describe('5dce39eb → 808b50ea → e0a606e2 · tab 1 — no Reason, no Leave Unit, no More settings, no AI box', () => {
  const tab1 = tabsSrc.slice(
    tabsSrc.indexOf("{drawn('identity') && ("),
    tabsSrc.indexOf("{drawn('approvers') && ("),
  );
  const outside = tab1;

  it('the screen renders no Reason input and no Leave Unit control anywhere', () => {
    expect(newScreen).not.toContain('name="reason"');
    expect(newScreen).not.toContain('name="leaveUnitValue"');
    expect(newScreen).not.toContain("t('reasonLabel')");
    expect(newScreen).not.toContain("t('leaveUnitLabel')");
  });

  it('808b50ea — More settings is gone: no section, no heading, no hint', () => {
    expect(tabsSrc).not.toContain('data-testid="more-settings"');
    expect(tabsSrc).not.toContain("tTabs('moreSettings.title')");
    expect(tabsSrc).not.toContain("tTabs('moreSettings.hint')");
  });

  it('e0a606e2 — the AI box, its card form, its form id and its props are gone; the page no longer reads the mark', () => {
    for (const gone of ['name="aiSensitivity"', 'name="aiSensitive"', 'aiFormId', 'data-testid="ai-sensitive-line"', 'data-testid="ai-sensitive-card"', "t('aiSensitiveLabel')", "t('aiSensitiveHelp')", 'aiSensitive']) {
      expect(tabsSrc, gone).not.toContain(gone);
    }
    expect(pageSrc).not.toContain('readTypeSensitivity');
    expect(pageSrc).not.toContain('aiSensitive');
    // The action no longer reads the marker or the box: a stale post from an old tab keeps the stored mark.
    const typeAction = actionsSrc.slice(actionsSrc.indexOf("const leaveTypeId = String(fd.get('id'));"));
    expect(typeAction.slice(0, 2000)).not.toContain("fd.get('aiSensitivity')");
    expect(typeAction.slice(0, 2000)).not.toContain("fd.get('aiSensitive')");
  });

  it('the removed settings appear nowhere on the screen, and the others keep their own forms', () => {
    expect(outside).not.toContain('name="aiSensitivity"');
    for (const gone of ['name="placement"', 'name="placementValue"', 'name="visibility"', 'name="employeeCanApply"', 'ViewConfigSection', 'essView_', 'formula_']) {
      expect(newScreen, gone).not.toContain(gone);
    }
    // 69d66f90 — the Leave Cycle (yearCycle) left it for Leave Policy, where it keeps its own form.
    expect(outside).not.toContain('name="yearCycle"');
    const policy = tabsSrc.slice(tabsSrc.indexOf("{drawn('entitlement') && ("), tabsSrc.indexOf("{drawn('application') && ("));
    expect(policy).toContain('<input type="hidden" name="yearCycle" value="1" />');
    // The one line of help that replaces them (not a setting).
    expect(outside).toContain('data-testid="employee-access-note"');
    expect(outside).toContain("'employeeAccessNote')}");
  });

  it('ea12f4c1 — Who is eligible is gone: no form posts its fields, the action reads none of them, and an older page that posts them is refused', () => {
    for (const gone of ['name="eligibility"', 'name="minServiceMonths"', 'name="minServiceUnit"', 'name="probation"', 'ORG_ASSIGNMENT_CRITERIA', 'orgAssignmentOptions']) expect(newScreen, gone).not.toContain(gone);
    const reader = actionsSrc.slice(actionsSrc.indexOf('function leaveTypeUpdateFromForm('), actionsSrc.indexOf('const REMOVED_LEAVE_TYPE_CARDS'));
    expect(reader.length).toBeGreaterThan(5000);
    for (const gone of ["fd.get('eligibility')", "fd.getAll('gender')", "fd.getAll('maritalStatus')", "fd.get('minServiceMonths')", "fd.get('probation')", 'eligibility,', 'probationEligibility']) expect(reader, gone).not.toContain(gone);
    expect(actionsSrc).toContain("posted('eligibility') === '1'\n    ? 'eligibilityRemoved'");
    // Entitlement Type stands in the identity form, in a field that is its own marker.
    expect(tabsSrc).toContain('<EntitlementTypeChoice');
    expect(read('app/admin/leave-config/types/entitlement-type.tsx')).toContain('<input type="hidden" name="entitlementType" value={choice} />');
    expect(reader).toContain("fd.get('entitlementType')");
  });

  // 54667f1a (owner-approved plan, D3 and CHANGE 4) — what is saved stays in force; only the screen is gone.
  it('54667f1a — four cards are gone: no form posts their fields, the action reads none of them, and an older page that posts one is refused', () => {
    for (const gone of ['name="durations"', 'name="duration"', 'name="balanceSource"', 'name="balanceSourceMode"', 'name="balanceSourceTypeId"', 'name="duplicatePolicy"', 'name="duplicatePolicyValue"', 'name="overrideRules"', 'name={`override_', 'name={`overrideOn_']) {
      expect(newScreen, gone).not.toContain(gone);
    }
    const reader = actionsSrc.slice(actionsSrc.indexOf('function leaveTypeUpdateFromForm('), actionsSrc.indexOf('const REMOVED_LEAVE_TYPE_CARDS'));
    expect(reader.length).toBeGreaterThan(5000);
    for (const gone of ["fd.get('durations')", "fd.getAll('duration')", "fd.get('balanceSource')", "fd.get('balanceSourceTypeId')", "fd.get('duplicatePolicy')", "fd.get('overrideRules')", 'balanceSourceTypeId:', 'duplicateApplicationPolicy:', 'overrideRules:', 'durations:']) {
      expect(reader, gone).not.toContain(gone);
    }
    // Both doors ask the same question before anything is read into a command: the one card's action, and the tab's Save.
    // d5444f97 revision 2 — "Send to payroll module" is one more removed card, refused by the same question.
    expect(actionsSrc).toContain("const REMOVED_LEAVE_TYPE_CARDS = ['durations', 'balanceSource', 'duplicatePolicy', 'overrideRules', 'payrollImpact'] as const;");
    const single = actionsSrc.slice(actionsSrc.indexOf('export async function updateLeaveTypeAction('));
    expect(single.indexOf('postsRemovedCard((name) => fd.get(name))')).toBeGreaterThan(-1);
    expect(single.indexOf('postsRemovedCard((name) => fd.get(name))')).toBeLessThan(single.indexOf('await updateLeaveType(s, params)'));
    const tab = actionsSrc.slice(actionsSrc.indexOf('export async function saveLeaveTypeTabAction('));
    expect(tab.indexOf('cardPostsRemovedCard(card)')).toBeGreaterThan(-1);
    expect(tab.indexOf('cardPostsRemovedCard(card)')).toBeLessThan(tab.indexOf('leaveTypeTabCommandFrom(card, leaveTypeId)'));
  });

  it('bcf3c0ce — the action ignores the four retired markers and no longer forwards their settings', () => {
    for (const gone of ["fd.get('essView')", "fd.get('formula')", "fd.get('visibility')", "fd.get('placement')", 'essViewConfig:', 'formulaExplanations:', 'employeeCanApply:', 'essPlacement: (']) {
      expect(actionsSrc, gone).not.toContain(gone);
    }
  });

  it('the Add Leave Type dialog has no Leave Unit field, so the column default (day) applies', () => {
    const marker = listSrc.indexOf('action={createLeaveTypeAction}');
    const form = listSrc.slice(listSrc.lastIndexOf('<form', marker), listSrc.indexOf('</form>', marker));
    expect(form).not.toContain('name="leaveUnit"');
    expect(actionsSrc).toContain("leaveUnit: formData.get('leaveUnit') === 'hour' ? 'hour' : 'day'");
  });
});

describe('a6fe37fc R2 · the route is registered and deliberately off the menu', () => {
  it('is a declared route, so it can be granted and revoked like any screen', () => {
    expect(REGISTERED_ROUTES.has('/admin/leave-config/types')).toBe(true);
  });

  it('IS on the leave config map now — the cutover moved the menu, one entry per commit', () => {
    // ROUND 2 asserted the opposite ("the menu moves at the Round 5 cutover, not now"), which was the
    // whole point of building this screen alongside the old one. Round 5 IS that cutover, so the case is
    // inverted rather than dropped and both directions still fail loudly: a menu that never moved, and a
    // menu still naming an address that renders a redirect stub.
    const hrefs = LEAVE_CONFIG_MAP.flatMap((g) => g.items).map((i) => i.href);
    expect(hrefs).toContain('/admin/leave-config/types');
    expect(hrefs).not.toContain('/admin/leave/entitlements');
  });
});

describe('a6fe37fc R2 · every new label ships in all six locales (the r127 lesson)', () => {
  // r127 shipped this very screen with two label sets that did not exist: MISSING_MESSAGE renders behind
  // a 200 and passes tsc, the suite and next build. These files call three namespaces, so
  // i18n-coverage's static-key case skips them entirely and this is the pinning site.
  const KEYS = [
    // 10b59703 — `pageDescription` ("One leave type, five tabs…") became `rowDescription`: the heading is
    // the submenu ROW (Entitlements) now and this sentence describes the row, for all three of its tabs.
    'rowDescription',
    // `previewNote` STOOD HERE and is DELIBERATELY GONE (a6fe37fc Round 5): the paragraph saying "a
    // save made here returns you to the current screen" came off in the cutover commit, because the
    // constants now return here, and the key is pruned in all six catalogues with it.
    'tabsLabel',
    'tab.identity',
    'tab.entitlement',
    'tab.application',
    'tab.approvers',
    'tabHint.identity',
    'tabHint.entitlement',
    'tabHint.application',
    // ea12f4c1 — Entitlement Type, and the line of help for each kind of leave type.
    'entitlementType.title', 'entitlementType.balance', 'entitlementType.balanceHelp', 'entitlementType.none', 'entitlementType.noneHelp', 'entitlementType.checkFailed',
    'entitlementType.refusedTitle', 'entitlementType.close', 'entitlementType.confirmTitle', 'entitlementType.confirmBody', 'entitlementType.confirmButton',
    'entitlementType.result.balance.ticked', 'entitlementType.result.balance.notTicked', 'entitlementType.result.none.ticked', 'entitlementType.result.none.notTicked',
    'payrollItems.unpaidAllowLabel', 'payrollItems.unpaidAllowMore', 'payrollItems.unpaidAllowMoreNone', 'payrollItems.unpaidHelp.balance', 'payrollItems.unpaidHelp.none',
    'payrollItems.unpaidHelp.older', 'payrollItems.unpaidSentStay',
    'entitlementType.refused.statutory', 'entitlementType.refused.balance_used', 'entitlementType.refused.follows_credit', 'entitlementType.refused.emergency_unpaid',
    'entitlementType.refused.source_has_no_balance', 'entitlementType.refused.balance_held', 'saveBar.eligibilityRemoved',
    // 54667f1a — the message for a page from before the change, and the limits card with its table.
    'saveBar.pageChanged', 'step1Rules.keptDurations', 'step1Rules.attachmentOptional', 'step1Rules.choiceCaption', 'step1Rules.choiceMinimum', 'step1Rules.choiceDurations', 'step1Rules.choiceNow',
    'step1Rules.choiceRow.full', 'step1Rules.choiceRow.half', 'step1Rules.choiceRow.hours', 'step1Rules.choice.full', 'step1Rules.choice.half', 'step1Rules.choice.hours',
    'step1Rules.minDaysMessageLabel', 'step1Rules.durationCount',
    'employeeAccessNote', 'employeeAccessNoteNone', 'employeeAccessNoteConditions',
    // 5dce39eb's `moreSettings.title` / `moreSettings.hint` STOOD HERE: 808b50ea removed the section, and the two keys
    // are retired in place in all six catalogues (nothing renders them).
  ];
  it.each(LOCALES)('%s carries every admin.leaveConfigTypes key with real text', async (loc) => {
    const messages = (await import(`../messages/${loc}.json`)).default as Record<string, unknown>;
    const ns = (messages.admin as Record<string, unknown>).leaveConfigTypes as Record<string, unknown>;
    expect(ns, `admin.leaveConfigTypes missing from ${loc}.json`).toBeTruthy();
    for (const key of KEYS) {
      const value = key
        .split('.')
        .reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), ns);
      expect(typeof value, `${loc} · ${key}`).toBe('string');
      expect((value as string).trim().length, `${loc} · ${key} is blank`).toBeGreaterThan(0);
    }
  });

  it('the tab keys and the message keys are the same names', () => {
    const en = JSON.parse(read('messages/en.json')) as {
      admin: { leaveConfigTypes: { tab: Record<string, string>; tabHint: Record<string, string> } };
    };
    const keys = tabKeysFromSource();
    expect(Object.keys(en.admin.leaveConfigTypes.tab).sort()).toEqual([...keys].sort());
    // ba72bef2 — Approval has no hint line: its field says what it does.
    expect(Object.keys(en.admin.leaveConfigTypes.tabHint).sort()).toEqual(keys.filter((key) => key !== 'approvers').sort());
  });
});

/**
 * 3ac01b97 (owner-approved plan) — ONE SAVE PER TAB. Rendered behaviour is pinned in
 * test/3ac01b97-leave-type-tab-save-bar.dom.test.tsx and what the save writes in test/3ac01b97-leave-type-tab-save.test.ts;
 * this pins the shape: every step stands under the one bar and in the one Save (10581fd1), and no card form keeps a submit button of its own.
 */
describe('3ac01b97 · one Save per tab', () => {
  // 69d66f90 Stage 1 gave each tab one save panel. 10581fd1 — one panel and one bar for all the steps, in the frame that draws them: a
  // step has neither of its own.
  it('all the steps are in ONE save panel under the one save bar', () => {
    expect(frameSrc.match(/<TabSavePanel /g)).toHaveLength(1);
    expect(frameSrc.match(/<TabSaveBar \/>/g)).toHaveLength(1);
    expect(frameSrc.indexOf('<TabSaveBar />')).toBeGreaterThan(frameSrc.indexOf('<TabSavePanel '));
    for (const src of [rawTabsSrc, screenSrc, pageSrc]) expect(src).not.toMatch(/<TabSave(Panel|Bar)\b/);
    expect(rawTabsSrc).not.toContain('StepPanel');
    expect(rawTabsSrc).not.toContain('StackedPanel');
  });

  it('no card form on the screen has a submit button of its own', () => {
    const cards = [rawTabsSrc, rawFormsSrc].flatMap((src) =>
      src
        .split('<TabCardForm')
        .slice(1)
        .map((chunk) => chunk.slice(0, chunk.indexOf('</TabCardForm>'))),
    );
    expect(cards.length, 'non-vacuous: the card forms are found').toBeGreaterThan(15);
    for (const body of cards) {
      expect(body).not.toContain('type="submit"');
      expect(body).not.toContain('<ConfirmSubmit');
    }
    // a32e894e revision 4 — no other <form> is left on the tabs: Status, Duplicate and Delete are in the screen's header.
    const plainForms = [...rawTabsSrc.matchAll(/<form action=\{(\w+)\}/g), ...rawFormsSrc.matchAll(/<form action=\{(\w+)\}/g)].map((m) => m[1]);
    expect(plainForms).toEqual([]);
  });

  it('tab 4 says the tab saves together, in every locale', () => {
    for (const loc of LOCALES) {
      const hint = (JSON.parse(read(`messages/${loc}.json`)) as { admin: { leaveConfigTypes: { tabHint: { application: string } } } })
        .admin.leaveConfigTypes.tabHint.application;
      expect(hint.trim(), loc).toBeTruthy();
    }
    expect(
      (JSON.parse(read('messages/en.json')) as { admin: { leaveConfigTypes: { tabHint: { application: string } } } }).admin
        .leaveConfigTypes.tabHint.application,
    ).toBe('What an application for this leave type has to satisfy. Save saves every changed card on this tab.');
  });
});
