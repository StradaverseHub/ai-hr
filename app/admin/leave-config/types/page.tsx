import { redirect } from 'next/navigation';
import { ENTITLEMENT_TEMPLATES } from '@/app/admin/_redirects';
import { LeaveTypeUnsavedGuard } from '@/components/leave-type-unsaved-guard';
import { LeaveFollowUpJobs } from '@/components/leave/leave-follow-up-jobs';
import { ErrorBanner } from '@/components/ui';
import { entitlementTableForRuleLineage } from '@/core/entitlement-template';
import { requireAdmin } from '@/lib/authz';
import {
  LEAVE_VIEW_PARAM,
  entitlementSelectionHref,
  entitlementTableHref,
  leaveConfigTabHref,
  leavePayrollMovedHref,
  leaveReviewMovedHref,
  leaveTypeDuplicateHref,
  leaveTypeIdFrom,
  leaveTypeScreenHref,
  leaveTypeSetupMovedHref,
  leaveTypeViewFrom,
  leaveWorkspaceMovedHref,
  tableCarryCardHref,
} from '@/lib/leave-configuration-tabs';
import { saveLeaveTypeTabAction } from '../../actions';
import { leaveTypeTablesDraw, type LeaveTypeTablesSearch } from '../entitlement-tables/leave-type-tables-step';
import { leaveTypeMetadata, leaveTypeOfAddress } from './leave-type-identity';
import { LeaveTypeListScreen } from './leave-type-list-screen';
import { LeaveTypeScreen } from './leave-type-screen';
import { LeaveTypeScreenHeader } from './leave-type-screen-header';
import { leaveTypeSettingsDraw } from './leave-type-settings';
import { leaveTypeStepsOf } from './leave-type-steps';
import { LEAVE_TYPE_WORKSPACE_ATTR, WORKSPACE_CLS, WORKSPACE_FOOT_CLS } from './leave-type-workspace';

/**
 * a6fe37fc — LEAVE TYPES (`/admin/leave-config/types`). The screen this whole item is about.
 *
 * ⚠️ ROUND 5 (cutover) HAS HAPPENED: this IS the screen, and the one it replaced is GONE.
 * `app/admin/leave/entitlements/page.tsx` (731 lines) is an unguarded redirect stub pointing here and
 * `components/leave-type-panel.tsx` (3,367 lines) was DELETED with it — the four steps, the two
 * `SubStepBar` mountings and the six sub-step keys IA §1.2 names as the real subject of the complaint.
 * The leaveConfig screen key's canonical `href`, the sidebar fly-out's first row, the area map's
 * `leaveTypes` entry and the `ENTITLEMENTS` redirect constant all name this address now; the KEY itself
 * is untouched, so no tenant's stored grant for the area was dropped.
 *
 * WHAT IS DIFFERENT, and it is the whole item: the four steps and six sub-steps of the old panel are
 * FIVE TABS in the order the decisions are made — what the leave type is · who is eligible · what they
 * are entitled to · how it is applied for · who approves it (IA §2). *Per-date approval* moved onto the type
 * from General setting, because that is what it is. (*Send to payroll module* moved with it, and is gone since
 * d5444f97: nothing read the notice it sent.)
 *
 * a32e894e revision 4 — TWO SCREENS, ONE ADDRESS. Without a leave type in the address this page is the LIST
 * (leave-type-list-screen.tsx), and nothing of the tabs is read. `?leaveType=<id>` is that leave type's own screen, with one header
 * (leave-type-screen-header.tsx). The rail that listed every leave type beside the tabs, and loaded all their panels, is gone.
 *
 * 10581fd1 (owner-approved plan, revision 4) — THE FOUR STEPS OF A LEAVE TYPE ARE THIS ONE PAGE (leave-type-screen.tsx), so what HR typed
 * on one is kept while another is open, and one Save sends all of it. `?view=` says which step an address opens. The server draws
 * what that step needs: the settings of the first three, read once (leave-type-settings.tsx), or Entitlement Table
 * (../entitlement-tables/leave-type-tables-step.tsx). Leave Policy's and Entitlement Table's older addresses forward here.
 *
 * ⚠️ A SAVE MADE HERE LANDS HERE. The actions return to this leave type by its id in the address
 * (lib/leave-configuration-tabs.ts `leaveTypeScreenHref`; `okEntitlements` / `failEntitlements` in app/admin/_redirects.ts), so the screen that was being
 * configured is drawn again, with its message.
 *
 * ⚠️ TWO PAGE-LEVEL SURFACES IA §3.1's TABLE NEVER LISTED, AND THIS SCREEN NEARLY LOST (r258 fix pass).
 * Both landed BEFORE the design's baseline (main@0c01befc) and the 32-function table was written without
 * them, so the anti-drop guard — which is keyed to that table — could not see them go. They are carried
 * here and the table now lists them as F47 / F48:
 *   · the Employee Balances link (r242 3a3f5a2d), the way in the reporter went looking for;
 *   · the "allowing a negative balance with no limit" list (r126 9861b8a4), on the list of leave types.
 * The area map and the tour anchor came across with them, for the reasons at their sites below.
 *
 * WHAT IS NOT HERE, and where it IS (IA §3.1, none of it dropped):
 *   · nothing company-wide. Half-day deduction, the last company rule here, is gone (54667f1a): the tick in Leave Duration
 *     Calculation decides for every company.
 *
 * ⚠️ WHAT CAME BACK, AND WHY IT IS DRAWN WHERE IT IS (r281, cdd7500b). SHARED LEAVE GROUPS is on this
 * screen again, at PAGE level, above the per-type workspace. It was taken off this screen at the cutover
 * because it sat INSIDE that workspace, where it read as a property of the selected leave type while a
 * group spans several; the reporter has since asked for it back here, and that reasoning decides the
 * mount POINT rather than the answer. Page level, not inside the workspace. The three actions moved with
 * it unchanged and return to this screen.
 *   · tab 5's read-only chain read-out is here, and the chain EDITOR is Approval chains.
 */
export const generateMetadata = ({ searchParams }: { searchParams: Promise<{ leaveType?: string }> }) => leaveTypeMetadata(searchParams);

type Search = LeaveTypeTablesSearch & {
  error?: string;
  /** With `view=tables` the table open in the drawer there, read in the browser (`openTableOf`). `editTemplate` / `editRule` without it
   *  are older addresses that opened a table or a benefit scheme here. */
  editTemplate?: string;
  editRule?: string;
  setup?: string;
  step?: string;
  edit?: string;
  /** a32e894e revision 4 — the leave type whose screen this is; without one the page is the list of leave types. */
  leaveType?: string;
  /** 9fc1a7ab — an older link that opens the Duplicate prompt of this leave type; over the list since 10581fd1. */
  duplicate?: string;
  /** 9fc1a7ab — open this section of this leave type: older saved addresses. */
  openStep?: string;
  openType?: string;
  /** Which step (lib/leave-configuration-tabs.ts `leaveTypeViewFrom`). d5444f97 — `?view=payroll` is a saved address of the removed
   *  Payroll Impact step. */
  view?: string;
};

export default async function LeaveConfigTypesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const s = await requireAdmin();
  const sp = await searchParams;
  // 565e61c4, 10581fd1 — the steps are views of this page, picked by `?view=` (no route of their own: the same requireAdmin above, the
  // same leaveConfig permission). It only chooses what is drawn; it grants nothing.
  const view = leaveTypeViewFrom(sp[LEAVE_VIEW_PARAM]);
  /*
   * 9fc1a7ab — OLD ADDRESSES KEPT AS REDIRECTS. `?editTemplate=` / `?editRule=` opened a table, and a benefit scheme, where
   * the tables were drawn on the leave type (its "What they are entitled to" step, then Leave Policy). 4a310717: the tables
   * are on the Entitlement Table step only, so both open there: the table's own row, and for a scheme the employee
   * selection of the table it gives. A scheme that is gone opens the step, or every leave type's tables.
   */
  if (sp.editTemplate && view !== 'tables') {
    const row = encodeURIComponent(sp.editTemplate);
    const id = leaveTypeIdFrom(sp.leaveType);
    redirect(id ? entitlementTableHref(id, sp.editTemplate) : `${ENTITLEMENT_TEMPLATES}?table=${row}#table-${row}`);
  }
  if (sp.editRule && view !== 'tables') {
    const table = leaveTypeIdFrom(sp.editRule) ? await entitlementTableForRuleLineage(s, sp.editRule) : null;
    redirect(table ? entitlementSelectionHref(table.leaveTypeId, table.lineageId) : leaveConfigTabHref(ENTITLEMENT_TEMPLATES, sp.leaveType));
  }
  // 69d66f90 Stage 1 — AN OLD STEP ADDRESS OPENS THE PAGE THAT DRAWS THAT SECTION NOW, same leave type, and scrolls to it:
  // a section that moved to Leave Policy, and those that left it (4a310717: the tables and carry forward; 565e61c4: the
  // application rules). Nothing is read before this, and the destination is guarded by the same requireAdmin.
  const placeType = leaveTypeIdFrom(sp.openType ?? sp.leaveType);
  if (placeType && sp.openStep === 'carry') redirect(tableCarryCardHref(placeType));
  const moved = leaveWorkspaceMovedHref(view, placeType, sp.openStep);
  if (moved) redirect(moved);
  // 565e61c4 — Review & Activate is gone: its saved addresses open Basic Information.
  const reviewMoved = leaveReviewMovedHref({ view: sp[LEAVE_VIEW_PARAM], leaveType: placeType, error: sp.error });
  if (reviewMoved) redirect(reviewMoved);
  // d5444f97 — so is Payroll Impact: its saved addresses open Unpaid Leave on Leave Policy.
  const payrollMoved = leavePayrollMovedHref({ view: sp[LEAVE_VIEW_PARAM], leaveType: placeType, error: sp.error });
  if (payrollMoved) redirect(payrollMoved);
  // ef42c78b — the three-step set-up of a new leave type (16282297 phase B) is retired: a new leave type opens on these
  // same screens. An address of the old set-up opens the screen that holds its step now.
  const setupMoved = view === 'type' ? leaveTypeSetupMovedHref(sp) : null;
  if (setupMoved) redirect(setupMoved);
  // a32e894e revision 4 — WHICH LEAVE TYPE. `openType` names one on older links. Asked for before anything else is read: an
  // address that names none, or one that no longer exists, is the list, which reads its own rows only.
  const asked = [sp.leaveType, sp.openType].find((value) => leaveTypeIdFrom(value));
  // 10581fd1 — Duplicate is on the list alone: an older `?duplicate=` link opens it there, with that leave type's prompt.
  const duplicate = leaveTypeIdFrom(sp.duplicate);
  if (duplicate && (asked || view !== 'type')) redirect(leaveTypeDuplicateHref(duplicate));
  if (duplicate) return <LeaveTypeListScreen s={s} error={sp.error} duplicateNow={duplicate} />;
  const type = await leaveTypeOfAddress(asked);
  if (!type) return <LeaveTypeListScreen s={s} error={sp.error} notFound={!!(sp.leaveType || asked)} />;
  // ea12f4c1 — a No Balance leave type has no Entitlement Table step: the address opens Basic Information, before the tables
  // are read.
  if (view === 'tables' && type.noBalance) redirect(leaveTypeScreenHref(type.id, 'type', { error: sp.error }));

  const tables = view === 'tables' ? await leaveTypeTablesDraw(s, type, sp) : null;
  const settings = view === 'tables' ? null : await leaveTypeSettingsDraw(s, type);
  // Deleted between the reads: the list says so.
  if (!tables && !settings) return <LeaveTypeListScreen s={s} notFound />;
  const message = sp.error ?? tables?.message;

  // 10581fd1 — one frame on every step (leave-type-workspace.ts): the name, the bar with the buttons and the steps stay, and only the
  // cards scroll. a32e894e revision 4 — the guard wraps all of it, so the two ways back, the menu and the browser's Back button all
  // ask before unsaved changes are lost. It and the screen in it last as long as the leave type does, whichever step is opened.
  return (
    <LeaveTypeUnsavedGuard key={type.id} name={type.name}>
      <div {...{ [LEAVE_TYPE_WORKSPACE_ATTR]: '' }} className={WORKSPACE_CLS}>
        <LeaveTypeScreenHeader type={type} />
        <LeaveTypeScreen
          leaveTypeId={type.id}
          steps={await leaveTypeStepsOf(type, view)}
          settings={settings}
          tables={tables?.draw ?? null}
          notice={message ? <ErrorBanner message={message} /> : null}
          noticeOn={view}
          saveTabAction={saveLeaveTypeTabAction}
        />
        <div className={WORKSPACE_FOOT_CLS}><LeaveFollowUpJobs session={s} compact /></div>
      </div>
    </LeaveTypeUnsavedGuard>
  );
}
