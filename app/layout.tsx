import { webSessionChannel } from '@/lib/internal-auth/web-session';
import type { Metadata } from 'next';
import { publicLoginPresentation } from '@/lib/login-presentation-server';
import { canConfigureIdentityEmail } from '@/lib/identity/email-settings';
import { Plus_Jakarta_Sans, Geist_Mono, DM_Mono } from 'next/font/google';
import localFont from 'next/font/local';
import { cookies, headers } from 'next/headers';
import {NextIntlClientProvider} from 'next-intl';
import {CatalogClientProvider} from '@/i18n/client-provider';
import {organisationNamesForDisplay} from './organisation-names-display';
import {organisationNameOverridesFor} from '@/lib/organisation-names';
import {isLocale} from '@/i18n/config';
import { getLocale } from 'next-intl/server';
import './globals.css';
import './action-feedback.css';
import './login/login.css';
import './onboarding-workspace.css';
// Atelier is loaded HERE, not as an `@import` in globals.css. On the box a warm Turbopack build cache kept the
// old @import graph of globals.css and shipped a stylesheet without one Atelier rule (round atelier-shell-r1,
// 2026-10-20); a module import is an explicit edge the cache cannot miss. All its rules are scoped to
// :root[data-ui-theme='atelier'], so loading it for every theme changes nothing for the others.
import './atelier.css';
import './atelier-action-feedback.css';
import './operational-layout.css';
// The Performance & Talent area theme (D-P1-32 D3): every rule is scoped to [data-area-theme='performance']
// (app/performance/layout.tsx). Imported after atelier.css so its layer is declared after Tailwind's, as an explicit
// module edge for the same cache reason as above.
import './performance/area-theme.css';
import { Suspense } from 'react';
import { Providers } from './providers';
import { OperatorShell } from '@/components/operator-shell';
import { Sidebar } from '@/components/sidebar';
import { ThemeToggle } from '@/components/theme-toggle';
import { LanguageSwitcher } from '@/components/language-switcher';
import { Toaster } from '@/components/ui/sonner';
import { ToastFromQuery } from '@/components/ui/toast-trigger';
import { SessionLifecycle } from '@/components/session-lifecycle';
import { INTERNAL_SESSION_COOKIE, internalSelected } from '@/lib/internal-auth/config';
import { idleTimeoutMinutesFor } from '@/lib/session-policy-server';
import { DevIdentitySwitcher } from '@/components/dev-identity-switcher';
import { UserMenu } from '@/components/user-menu';
import { CompanySwitcher } from '@/components/company-switcher';
import { OnboardingTour } from '@/components/onboarding-tour';
import { AssistantLauncher } from '@/components/assistant/assistant-launcher';
import {AssistantReplyClientEntry} from '@/components/assistant/chat-reply-boundary';
import { assistantShellFor } from '@/core/assistant-launcher';
import { NoticePopupSlot, viewerPopupNotice } from '@/components/notice/notice-surfaces';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { OneHrBar } from '@/app/performance/onehr/onehr-bar';
import {AssistantImportHandoffProvider} from '@/components/assistant/import-handoff';
import {personnelImportBrowserKey} from '@/lib/personnel-import-browser-key';
import { viewerIdentity } from '@/lib/viewer';
import { visibleModuleCodes } from '@/lib/nav-entitlements';
import { AuthRequiredError } from '@/lib/auth-errors';
import { isAuthRoute as isAuthRoutePath } from '@/lib/auth-routes';
import { canAdminOnehr, canAdminRecruitment, canManagePayroll, canManagePerfComp, hasTeamAccess, isAdmin, isGroupAdmin, isOperator, requireAdmin, requireModule } from '@/lib/authz';
import { listPrincipals } from '@/lib/principals';
import { demoSwitcherEnabled, isDemoDeployment } from '@/lib/demo-mode';
import { companyContextForPage } from '@/lib/scope';
import {pendingTaskSummary} from '@/core/approvals-inbox';
import {requestReadJoinEnabled,withBackgroundReadWork,withSharedReadSnapshot} from '@/db/client';
// Registers the request preamble every carrier of this render's read scope reads (decision 12).
import '@/core/home-request-preamble';
import {requestReadScope} from '@/lib/request-read-scope';
import {EMPTY_LIFECYCLE_MODULE_INBOX,lifecycleModuleInbox,type LifecycleModuleInbox} from './lifecycle/module-inbox';
import { onboardingTasks, onboardingNavigation } from '@/packs/lifecycle/service';
import { adminSectionHref, latestOnehrAdminCycleId } from '@/packs/performance/service';
import { recruitmentTeamPresence, referralEligible } from '@/packs/recruitment/service';
import type { NotificationTaskItem } from '@/components/notification-center';
import { ShellNotificationCenter } from './shell-notification-center';
import { bellNotificationScope } from './bell-notifications';
import { shellApprovalResult, shellCanApprove, shellPendingTaskSources } from './shell-approval-facts-read';
import { viewerAccessVersion, viewerLetterDestinations, viewerMenuProfile } from './viewer-menu-profile';
import { refreshShellApprovalFactsAction } from './shell-facts-actions';
import { onboardingNotificationTask } from '@/lib/onboarding-notification-task';
import { CommandBar } from '@/components/command-bar';
import { toursForRoles, WELCOME_TOUR_ID } from '@/lib/onboarding-tour';
import { isModuleEnabledOrFalse, settingEnabledOrDefault } from '@/core/entitlements';
import { currentUiTheme } from '@/lib/ui-theme-server';
import { TEXT_SIZE_COOKIE, resolveTextSize } from '@/lib/text-size';
import { UiThemeProvider } from '@/components/ui-theme-context';
import { NavIndexProvider } from '@/components/nav-index-context';
import {ShellApprovalFactsProvider,type ShellApprovalResult} from '@/components/shell-approval-facts';
import { AiAskAvailability } from '@/components/ai-centre/ask-availability';
import { BackToInbox } from '@/components/ai-centre/back-to-inbox';
import { LEAVE_CONFIGURATION_RAIL_COOKIE } from '@/lib/leave-configuration-tabs';
import { IntentBar } from '@/components/intent-bar';
import { ShellRoutePath, ShellLiveClock, ShellStatusLine } from '@/components/shell-top-line';
import { handlesPrivateCases } from '@/core/private-cases';

// r396: Classic's faces are no longer the default, so they are not preloaded on every page (they still load,
// on demand, for a Classic user). Monolith's two faces preload.
const jakarta = Plus_Jakarta_Sans({ variable: '--font-jakarta', subsets: ['latin'], display: 'swap', preload: false });
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'], preload: false });
// r396 — Monolith's faces (docs/design/monolith/README.md §2), loaded BESIDE Classic's. Both sets of
// variables are always on <html>; app/globals.css maps --font-jakarta / --font-geist-mono onto these two
// only under `:root[data-ui-theme="monolith"]`, so Classic keeps Jakarta + Geist Mono untouched and the
// CJK / Thai / Tamil fallback chain in --font-sans is shared by both themes.
// Same official face, self-hosted to avoid Next 16.3's extensionless Google-font URL parser failure.
// The unmodified variable file supplies exactly the three previously requested normal weights.
const schibsted = localFont({
  src: [
    { path: './fonts/schibsted-grotesk/SchibstedGrotesk-Variable.ttf', weight: '400', style: 'normal' },
    { path: './fonts/schibsted-grotesk/SchibstedGrotesk-Variable.ttf', weight: '500', style: 'normal' },
    { path: './fonts/schibsted-grotesk/SchibstedGrotesk-Variable.ttf', weight: '600', style: 'normal' },
  ],
  variable: '--font-schibsted',
  display: 'swap',
  preload: true,
});
const dmMono = DM_Mono({ variable: '--font-dm-mono', subsets: ['latin'], weight: ['400', '500'] });
const fontVariables = `${jakarta.variable} ${geistMono.variable} ${schibsted.variable} ${dmMono.variable}`;

// Public appearance uses the same installation-selected projection as the login page.
// Keep the fallback in public/: a file-convention app/favicon.ico would take precedence over this setting.
export async function generateMetadata(): Promise<Metadata> {
  const presentation = await publicLoginPresentation();
  return { title: 'AIHR', description: 'AI-native HR platform',
    icons: { icon: presentation.iconUrl || '/login/favicon.svg' } };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Auth routes (ADR-0072) render WITHOUT the app shell and WITHOUT the getSession gate — otherwise
  // the redirect-to-/login would loop on /login itself. The prefix list lives in lib/auth-routes.ts
  // because middleware.ts needs the same list; keeping two copies is what let them drift apart.
  const pathname = (await headers()).get('x-pathname') ?? '';
  const isAuthRoute = isAuthRoutePath(pathname);
  const locale = await getLocale();
  // r396 — the UI theme, from the `ui_theme` cookie, written onto <html> so the FIRST paint is already in
  // the chosen theme (no flash). Absent or unknown → Atelier (lib/ui-theme.ts). Read before the auth
  // branch so /login is themed too. Light/dark is a separate axis (next-themes' `.dark` class).
  // r401 — read through lib/ui-theme-server.ts, the ONE reader, so a page that branches on the theme (the
  // Dashboard, My Profile) gets the very value written here.
  const uiTheme = await currentUiTheme();
  const textSize = resolveTextSize((await cookies()).get(TEXT_SIZE_COOKIE)?.value);

  if (isAuthRoute) {
    // Bare shell for the login flow: fonts + theme + intl, no sidebar / topbar / session.
    return (
      <html
        lang={locale}
        data-ui-theme={uiTheme}
        data-text={textSize}
        className={`${fontVariables} h-full antialiased`}
        suppressHydrationWarning
      >
        <body className="h-dvh overflow-auto bg-canvas font-sans">
          <NextIntlClientProvider messages={null}><CatalogClientProvider locale={locale}>
            <Providers>{children}</Providers>
          </CatalogClientProvider></NextIntlClientProvider>
        </body>
      </html>
    );
  }

  // ADR-0072: resolve the session; an unauthenticated / offboarded principal (AuthRequiredError from
  // the WorkOS path) redirects to /login rather than 500-ing the whole app.
  let session;
  try {
    session = await getSession();
  } catch (e) {
    if (e instanceof AuthRequiredError) redirect('/login');
    throw e;
  }
  // Board 0364a272: the tenant's renamed organisation levels for this language (usually none), so the client catalogue
  // reads the same names the server rendered. From the memoised session snapshot: no statement of its own.
  const organisationNames = isLocale(locale) ? organisationNameOverridesFor(await organisationNamesForDisplay(), locale) : {};
  const usesOperatorShell = isOperator(session) && !isDemoDeployment();
  // These exact admin entry pages have loading boundaries. Refuse before rendering the shell so
  // a direct request can return HTTP 307 before a loading response starts streaming. Keep the
  // page and service checks for client navigation and the narrower rules on child routes.
  if (!usesOperatorShell && (pathname === '/payroll' || pathname === '/analytics')) {
    if (pathname === '/payroll') await requireModule('payroll', session);
    await requireAdmin(session);
  }
  // ADR-0171: the shell shows the idle limit only where the embedded sign-in service enforces it.
  const idleTimeoutSeconds = internalSelected() ? await idleTimeoutMinutesFor(session.tenantId) * 60 : null;
  const idleSessionChannel = idleTimeoutSeconds ? webSessionChannel((await cookies()).get(INTERNAL_SESSION_COOKIE)?.value) : undefined;
  if (usesOperatorShell) {
    if (pathname !== '/operator' && !pathname.startsWith('/operator/') && pathname !== '/admin/scheduled-actions') redirect('/operator');
    const viewer = await viewerIdentity(session);
    return <html lang={locale} data-ui-theme={uiTheme} data-text={textSize} className={`${fontVariables} h-full antialiased`} suppressHydrationWarning>
      <body className="h-dvh overflow-hidden font-sans">
        <NextIntlClientProvider messages={null}><CatalogClientProvider locale={locale} organisationNames={organisationNames}><Providers><UiThemeProvider theme={uiTheme}>
          <OperatorShell name={viewer.name}>{children}</OperatorShell>
          <SessionLifecycle idleTimeoutSeconds={idleTimeoutSeconds} sessionChannel={idleSessionChannel} />
          <OnboardingTour tours={toursForRoles(session.roles)} autoStartTourId={null}/>
          <Toaster/>
        </UiThemeProvider></Providers></CatalogClientProvider></NextIntlClientProvider>
      </body>
    </html>;
  }
  // ADR 0181 decision 3 (package 1.2): the frame's facts are read in ONE pass. Every independent read starts at once;
  // only the letter navigation waits for the company context it filters by. With the read join on, the pass joins one
  // REPEATABLE READ READ ONLY carrier for this login (lib/request-read-scope.ts). An owner whose
  // transaction contract the carrier cannot honour still runs in its own transaction (db/shared-read.ts). The
  // lifecycle inbox starts in the same pass but streams: the bell and the badge read it, and nothing above waits on it.
  // `…OrFalse`, not `isModuleEnabled`: this is the ROOT layout, so a throw here 500s every
  // authenticated route — and lib/session.ts deliberately degrades a snapshot-resolution failure into
  // `entitlementsError` on the session precisely so the app stays navigable. See the helper: it
  // swallows ONLY EntitlementsResolutionFailedError (the infrastructure state), and still throws for a
  // malformed or mis-attributed context, which is a wiring bug and must stay loud.
  const lifecycleEnabled=isModuleEnabledOrFalse(session,'lifecycle');
  // r292 — the two optional-module queues inside the inbox. Resolved HERE, with the quiet form, for the
  // same reason as above: `listPendingTasks` takes the answer rather than asking, so the loud/quiet choice
  // belongs to whichever surface calls it.
  const claimsEnabled = isModuleEnabledOrFalse(session, 'claims');
  const canApprove = shellCanApprove(session);
  const showNoticePopup=pathname!=='/'||isAdmin(session);
  // Every independent read starts at once either way; inside the render's snapshot only while the read join is on
  // (AIHR_DEFAULT_REQUEST_READ_JOIN=on, db/shared-read.ts). Off, each owner keeps its own transaction, in parallel.
  const readFrame=async()=>{
    const context=companyContextForPage(session);
    // ADR 0181 Phase 3, decision 3: menu visibility comes from the viewer's cached menu profile (app/viewer-menu-profile.ts),
    // keyed by the session claims and the tenant's access version, and never older than 60 s. Work queues and counts below
    // are read live on every draw.
    const accessVersion=viewerAccessVersion(session);
    const menu=viewerMenuProfile(session,accessVersion);
    const lifecycleNavigation=menu.then(profile=>profile.lifecycleNavigation);
    // D-P1-32 PT-X5 — where the sidebar's Performance admin entry opens: the admin area's first tab for the latest
    // cycle this OneHR administrator administers. No cycle, a viewer who is not a OneHR administrator, the module off
    // or a failed read all leave the pack's /performance.
    const performanceAdminHref = canAdminOnehr(session) && isModuleEnabledOrFalse(session, 'performance')
      ? latestOnehrAdminCycleId(session).then(id => (id ? adminSectionHref(id, 'cycle') : undefined), () => undefined)
      : Promise.resolve(undefined);
    // The after-login notice popup's one owner read (the viewer's employment, then its live notices), started here so
    // it overlaps the frame; the slot below renders it.
    const noticePopup=showNoticePopup?viewerPopupNotice(session):null;
    noticePopup?.catch(()=>undefined);
    // The passive badge and task preview stream separately from navigation. Reserve
    // interactive database capacity for the active page and the user's explicit actions.
    // It starts in the frame's pass and joins the page render's read-only snapshot (lib/request-read-scope.ts), so
    // the owners it shares with the page's own sections are read once; another identity or an incompatible owner
    // keeps its own transaction.
    const approvalSummary=context.then(({scopeIds})=>withBackgroundReadWork(session.tenantId,() => withSharedReadSnapshot(session,() => pendingTaskSummary(session, scopeIds, shellPendingTaskSources(session), { deferClaimPreview: true }),undefined,requestReadScope())));
    approvalSummary.catch(()=>undefined);
    // A failed inbox read leaves its rows out of the bell and the badge (logged); it no longer fails the page.
    const lifecycleInbox:Promise<LifecycleModuleInbox>=lifecycleNavigation.then(navigation=>lifecycleModuleInbox(session,navigation))
      .catch((error):LifecycleModuleInbox=>{console.error('Lifecycle module inbox unavailable',error);return EMPTY_LIFECYCLE_MODULE_INBOX;});
    const [principals,{allowed,scopeIds},viewer,shellAccess,letterDestinations,rewardDestinations,
      onboardingNav,onboardingQueue,scopedLifecycleNavigation,offboardingPostingsAccess,
      {launcher,allowed:assistantAccess},privateCaseHandler,recruitmentTeam,referralPortal,identityEmailAvailable,performanceAdminPath]=await Promise.all([
      listPrincipals(),
      context,
      // fbf6abd0 — WHO IS SIGNED IN. The name + Employee ID shown in the top right, read from the viewer's
      // own EMPLOYMENT and PERSON (lib/viewer.ts), never from lib/principals.ts: that list is the dev/demo
      // switcher and is empty on a real deployment. Memoised, so the notice popup shares the employment row.
      viewerIdentity(session),
      menu.then(profile=>profile.shellAccess),
      isModuleEnabledOrFalse(session,'employees')?context.then(({scopeIds})=>viewerLetterDestinations(session,scopeIds,accessVersion)):Promise.resolve([]),
      menu.then(profile=>profile.rewardDestinations),
      lifecycleEnabled?onboardingNavigation(session):Promise.resolve({module:false,v9:false,v9Navigation:{onboarding:false,offboarding:false,administration:false},master:false,requisitions:false,joiners:0,checklists:0}),
      lifecycleEnabled?onboardingTasks(session):Promise.resolve([]),
      lifecycleNavigation,
      menu.then(profile=>profile.offboardingPostingsAccess),
      // Navigation and the floating launcher share the current Assistant grant read.
      assistantShellFor(session),
      handlesPrivateCases(session).catch(() => false),
      // Recruitment slice 2 — the menu also shows for a job-team member, an interviewer or a pending approver who does
      // not administer recruitment. The database answers from the viewer's own membership rows; a failure hides the row.
      isModuleEnabledOrFalse(session, 'recruitment') && !canAdminRecruitment(session)
        ? recruitmentTeamPresence(session).catch((e) => { console.error('recruitment team presence failed', e); return false; })
        : Promise.resolve(false),
      // Recruitment slice 7 — "Refer a candidate" shows for a person with an active employment in a company with
      // Recruitment (a tenant-wide grant, as for every HR screen). Failure hides it.
      referralEligible(session).catch(() => false),
      canConfigureIdentityEmail(session),
      performanceAdminHref,
    ]);
    return {principals,allowed,scopeIds,viewer,shellAccess,letterDestinations,rewardDestinations,onboardingNav,onboardingQueue,
      scopedLifecycleNavigation,offboardingPostingsAccess,launcher,assistantAccess,privateCaseHandler,recruitmentTeam,referralPortal,
      identityEmailAvailable,performanceAdminPath,lifecycleInbox,noticePopup,approvalSummary};
  };
  // Pooled: the frame's owners are independent reads (each its own transaction with the join off), grouped only to bound
  // their transactions, so they may spread over the request's carrier pool (AIHR_DEFAULT_REQUEST_READ_CARRIERS); the
  // page's own reads then get a carrier of their own rather than queueing behind the frame's.
  const frame=requestReadJoinEnabled()?await withSharedReadSnapshot(session,readFrame,undefined,requestReadScope(),{pooled:true}):await readFrame();
  const {principals,allowed,scopeIds,viewer,letterDestinations,rewardDestinations,onboardingNav,onboardingQueue,scopedLifecycleNavigation,
    offboardingPostingsAccess,launcher,assistantAccess,privateCaseHandler,recruitmentTeam,referralPortal,identityEmailAvailable,
    performanceAdminPath,lifecycleInbox,noticePopup}=frame;
  // 6e7d2d2f — two entries: Payroll › Transaction Submission (HR review) for payroll administrators, and Payroll › My
  // Payroll Transaction Submission for a login with something of its own there (the cached menu profile's one navigation
  // statement, core/shell-navigation-access.ts). Pages recheck.
  const payrollSubmissionAccess=isModuleEnabledOrFalse(session,'payroll')&&canManagePayroll(session);
  const myPayrollSubmissionAccess=isModuleEnabledOrFalse(session,'payroll')&&frame.shellAccess.myPayrollSubmissionAvailable===true;
  const {accessConfigurationAvailable,workforceAvailable,onboarded,peopleGeneralConfigurable,supportDeskAvailable,apiBuilderAvailable}=frame.shellAccess;
  // Dev identity switcher: developers, plus the gated consultant demo (ALLOW_DEMO_SESSION; see lib/demo-mode).
  const showDevSwitcher = demoSwitcherEnabled();
  const cookieStore = await cookies();
  const railCollapsed = cookieStore.get('rail_collapsed')?.value === '1';
  // 10581fd1 — Leave Configuration's own choice: icons only until somebody widens the menu there.
  const railCollapsedOnLeaveConfiguration = cookieStore.get(LEAVE_CONFIGURATION_RAIL_COOKIE)?.value !== '0';
  // fdc20776: the per-group nav_*_open cookies are gone — flyout panels are show-on-demand, so
  // there is no open/closed state to persist (stale cookies in existing browsers are unused and
  // harmless). rail_collapsed handling is unchanged.
  const tours = toursForRoles(session.roles);
  const canOpenAdminRail=isAdmin(session)||canManagePayroll(session)||canManagePerfComp(session);
  const shellScopeKey=personnelImportBrowserKey(session,scopeIds);
  // ADR-0034 34-3: when notifications are on, the bell shows the viewer's own notifications (everyone), not
  // just the approvals queue. ADR 0181 decision 3 (package 1.3): a page load never dispatches — the minute
  // notification sweep (scripts/notification-email-sweep.ts) owns projection, so an admin's new notification
  // appears within the sweep interval. Every role only reads here.
  // The bell's mark-read actions read the same scope (app/bell-notifications.ts), so their refreshed bell matches this one.
  const notificationScope = bellNotificationScope(session, scopeIds);
  // 3-tab bell (feedback 1514d366) — one notification framework for every role, role-scoped by the reads:
  //   • Notification tab: unread informational (non-action) notifications + their unread badge.
  //   • Task tab: the live approvals queue (listPendingTasks — replaces the retired count-only legacy
  //     bell; self-short-circuits to [] for plain employees) + unread severity-'action' notifications.
  //   • History tab: read notifications + recent approval decisions (canApprove only) — never counted.
  const onboardingAccess=onboardingNav.module;
  const onboardingTaskItems:NotificationTaskItem[]=onboardingQueue.map(onboardingNotificationTask);
  // 0696 — an operator can hide the Feedback menu for this customer. Nav fails open; /feedback fails closed.
  const feedbackAccess = settingEnabledOrDefault(session, 'feedback.menu_enabled');
  // One composition with the refresh a frame-keeping save asks for (app/shell-approval-facts-read.ts).
  const approvalFacts:Promise<ShellApprovalResult> = frame.approvalSummary.then(approvalSummary=>lifecycleInbox.then(lifecycle=>
    shellApprovalResult(approvalSummary,lifecycle,canApprove))).then(result=>result,():ShellApprovalResult=>{
    console.error('Shared shell approval facts unavailable');
    return {state:'unavailable'};
  });
  return (
    <html
      lang={locale}
      data-ui-theme={uiTheme}
      data-text={textSize}
      className={`${fontVariables} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="h-dvh overflow-hidden bg-canvas p-3 font-sans lg:p-4 monolith:bg-background! monolith:p-0!">
        <NextIntlClientProvider messages={null}><CatalogClientProvider locale={locale} organisationNames={organisationNames}>
        <Providers>
        {/* r398 — the theme the shell's structural branches render on the server (components/ui-theme-context.tsx);
            on the client they follow <html data-ui-theme> itself. */}
        <UiThemeProvider theme={uiTheme}>
          {/* Detached floating layout: the rail, the top bar, and each content card
              float separately on the canvas with gutters between them. */}
          {/* Atelier round 1 — the rail publishes its visible destinations here for the command bar's "Go to"
              list and the Atelier breadcrumb (components/nav-index-context.tsx). */}
          <ShellApprovalFactsProvider source={approvalFacts} canOpenApprovalsWithoutAssignment={canOpenAdminRail||canApprove} refreshAction={refreshShellApprovalFactsAction}>
          <NavIndexProvider>
          {/* AI v2 W4 — the command bar offers "Ask AI Centre" only to a login with Assistant access (presentation only). */}
          <AiAskAvailability available={assistantAccess}>
          <div data-app-shell className="flex h-full gap-3 lg:gap-4 monolith:gap-0! max-sm:flex-col">
            <Sidebar
              letterDestinations={letterDestinations}
              rewardDestinations={rewardDestinations}
              canConfigureLoginPresentation={isGroupAdmin(session)}
              canConfigurePasswordPolicy={isGroupAdmin(session)&&internalSelected()}
              // ADR-0049: a partner is an admin who sees a subset, so it gets the admin nav group;
              // each page's route guard (requirePayrollAccess / requirePerfCompAccess) 403/redirects
              // the pages it can't enter. The cap ORs isAdmin into every partner capability so a user
              // who is BOTH hr_admin and a partner is never narrower than a plain admin (union rule).
              canConfigureIdentityEmail={identityEmailAvailable}
              canPreviewIdentityEmail={isAdmin(session)}
              isAdmin={canOpenAdminRail}
              canApprove={(session.roles ?? []).includes('manager')}
              canReviewProfileChanges={isAdmin(session)}
              canAdministerAi={isAdmin(session)}
              canAdministerSecurity={isAdmin(session)}
              canConfigureAccess={accessConfigurationAvailable}
              canProvisionUsers={isGroupAdmin(session)}
              canConfigureAiProvider={isGroupAdmin(session)}
              canAccessTeam={hasTeamAccess(session)}
              // ADR-0142 — the OneHR performance partner gets the Performance admin entry only, NOT the admin rail:
              // it is deliberately absent from isAdmin above, because it can enter no admin screen.
              canAdministerOnehr={canAdminOnehr(session)}
              // ADR-0049 — Recruitment administration: HR administrators and the company-scoped Recruiting Partner; and,
              // since slice 2, job-team members, interviewers and pending approvers (their pages admit them per job).
              canAdministerRecruitment={canAdminRecruitment(session) || recruitmentTeam}
              // D-P1-32 PT-X5 — Performance & Talent needs no flag (the module gate is its gate); calibration,
              // talent and development are tabs inside the area, so the rail no longer reads the worklist.
              performanceAdminHref={performanceAdminPath}
              taskCount={onboardingQueue.length}
              onboardingAccess={onboardingAccess}
              probationAccess={scopedLifecycleNavigation.probation}
              contractStaffAccess={scopedLifecycleNavigation.contractStaff}
              offboardingPostingsAccess={offboardingPostingsAccess}
              onboardingV9Access={onboardingNav.v9}
              onboardingV9Navigation={onboardingNav.v9Navigation}
              onboardingJoinerCount={onboardingNav.joiners}
              onboardingChecklistCount={onboardingNav.checklists}
              onboardingMaster={onboardingNav.master}
              onboardingRequisitionsAccess={onboardingNav.requisitions}
              // ADR-0077 slice 4 — which module-owned rows the rail may advertise. A plain string array
              // (or null), never the snapshot itself: Sidebar is a client component, and passing the
              // entitlement context would drag the resolver into the client bundle. null means "no
              // opinion, show everything" and is what a degraded session produces on purpose — see
              // lib/nav-entitlements.ts for why nav fails OPEN while every service gate fails closed.
              enabledModules={visibleModuleCodes(session)}
              assistantAccess={assistantAccess}
              feedbackAccess={feedbackAccess}
              privateCaseHandler={privateCaseHandler}
              // Board 132ddc4b — "Answer support tickets" for any company (the shell's one navigation statement).
              supportDeskAccess={supportDeskAvailable===true}
              // Board 4972accf — "View API actions" for any company (the same navigation statement).
              apiBuilderAccess={apiBuilderAvailable===true}
              referralPortal={referralPortal}
              payrollSubmissionAccess={payrollSubmissionAccess}
              myPayrollSubmissionAccess={myPayrollSubmissionAccess}
              // 82748f92 — the People › Settings General search alias only (command bar). Same function as the page guard.
              canConfigurePeopleGeneral={peopleGeneralConfigurable===true}
              defaultCollapsed={railCollapsed}
              defaultLeaveConfigurationCollapsed={railCollapsedOnLeaveConfiguration}
              // r398 — the Monolith rail's user line. Display only, the same identity the header shows.
              viewerName={viewer.name}
              viewerCode={viewer.employeeCode}
            />
            <div data-app-content className="flex min-w-0 max-sm:min-h-0 flex-1 flex-col gap-3 lg:gap-4 monolith:gap-5! monolith:px-4 monolith:pt-4 min-[900px]:monolith:pr-12 min-[900px]:monolith:pl-11 min-[900px]:monolith:pt-[22px]">
              {/* Three-zone grid: equal minmax(0,1fr) side tracks keep the centre search geometrically
                  centred regardless of what each cluster contains (dev switcher hidden in production,
                  bell variants, …). The centre track is bounded from sm up so the w-full trigger has a
                  real track to fill — a bare `auto` track would size to content and never widen it.

                  ⚠️ THE CENTRE TRACK'S MAX IS A BUDGET TAKEN FROM BOTH SIDE TRACKS, and r256 measured
                  what that cost. The shell is body p-4 + a 232px rail + gap-4, so the header is
                  `viewport − 280`: 1000px at 1280, 1160px at 1440. A 28rem centre left each side track
                  243px / 323px, and the account corner's name and Employee ID rendered at ZERO width on
                  both — the identification this header exists to carry was invisible on exactly the
                  laptop sizes most people use. 20rem below 2xl hands each side track +64px (the search
                  TRIGGER is an icon + a placeholder + a ⌘K hint, nowhere near 448px of content); 28rem
                  returns at 2xl, where there is room for both. Measured in a real engine at 1280 and
                  1440 by test/topbar-identity-width.browser.test.tsx — change these numbers and that
                  test re-measures them.

                  ⚠️⚠️ r374 — AND BELOW 1024 THAT BUDGET WAS BIGGER THAN THE HEADER, which is where the
                  reported sideways scrolling came from. A FIXED `minmax(0,20rem)` centre is taken FIRST,
                  before the fr side tracks get anything, so from the sm breakpoint (where the 232px rail
                  appears and the header gets 232px NARROWER while the centre gets 278px WIDER) the side
                  tracks collapsed: measured on the dev server at an 820px viewport, header 552px, side
                  tracks 83px each. The right cluster cannot shrink below 206px (1px divider + 3 × 36px
                  icon buttons + 4 × 8px gaps + the account trigger's irreducible avatar + chevron +
                  padding = 65px), so the account control was handed a 0-width box and its shrink-0
                  avatar and chevron spilled out of it to the RIGHT: documentElement.scrollWidth 856 vs
                  clientWidth 820, and window.scrollTo(500,0) moved the canvas 36px. Identical on all 13
                  routes measured, i.e. the shell, and identical with the dev chrome removed, i.e. it
                  shipped. (Not a visible scrollbar — body's overflow-hidden propagates to the viewport —
                  but a programmatic one, which is exactly the "page is cut off" shape of
                  test/layout-scroll-containment.ts.)

                  SO THE CENTRE NOW YIELDS INSTEAD OF THE SIDES: `min(20rem, 100% − 27.75rem)`. 27.75rem
                  is 444px = 2 × the 206px cluster floor + the two 16px grid gaps — the width the centre
                  must leave alone before it takes anything for itself. `100%` resolves against the
                  header's content box, so this is self-balancing and needs no breakpoint per viewport:
                  the centre gets 74px at 820, 266px at 1024, the full 320px from ~1090 up, and 1120 /
                  1280 / 1440 / 1512 / 1600 / 1920 are byte-identical to before the change (307/320/307
                  at 1280 — the r256 budget is untouched).

                  AND BELOW md THE SIDES STOP BEING EQUAL. Two 206px side tracks plus two gaps need a
                  444px header, i.e. a 776px viewport with the rail out; below that no centre width at
                  all can make equal tracks fit. So from 0 to 767 the right track is `minmax(0,max-content)`
                  — it is served before the left one, which is the compressible side (a static group
                  label and a switcher that already truncates) — and the search is no longer centred
                  there. Nothing was centred there before either: the left cluster was overflowing its
                  own track. From md up the equal tracks and the exact centring return (measured: the
                  centre's midpoint is 0px off the header's midpoint at every width ≥ 768). */}
              {/* r416 — `monolith:relative monolith:z-30` is load-bearing. `monolith-rv`'s reveal animation keeps a
                  transform on the header, which makes it a STACKING CONTEXT: the company menu and the account
                  menu (z-50 inside it) could not rise above anything outside it, and <main>, later in the
                  document, painted over them — the page showed through the company list and "Customize
                  Dashboard" covered "Log out" (reported: "can't log out or change company after new theme").
                  Raising the header's own context above <main> puts its menus back on top.
                  test/r416-monolith-header-menus.browser.test.tsx measures it in Chromium. */}
              {/* Narrow Monolith uses separate context/action rows so the company and notification count stay reachable. */}
              <header className="grid h-16 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,max-content)] items-center gap-4 rounded-[1.25rem] border border-border bg-card px-4 shadow-[var(--shadow-card)] sm:grid-cols-[minmax(0,1fr)_minmax(0,min(20rem,max(0px,100%_-_27.75rem)))_minmax(0,max-content)] md:grid-cols-[minmax(0,1fr)_minmax(0,min(20rem,max(0px,100%_-_27.75rem)))_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,min(28rem,max(0px,100%_-_27.75rem)))_minmax(0,1fr)] monolith:flex monolith:h-auto monolith:min-h-9 monolith:gap-[22px] monolith:max-lg:flex-col monolith:max-lg:items-stretch monolith:max-lg:gap-2 monolith:rounded-none monolith:border-0 monolith:bg-transparent monolith:px-0 monolith:shadow-none monolith-rv monolith:relative monolith:z-30" data-app-header>
                {/* Left cluster = WHERE you are working. The CompanySwitcher MOVED here from the right
                    cluster (r256): this track is a full 1fr — 243px at 1280, 563px at 1920 — carrying
                    one static group label, while the switcher was being crushed to 27px on the right
                    (its label gone entirely at 1280) by six other controls. Group name and company
                    scope are the same question and now sit together; the right cluster is now only
                    "you". `Demo Group` is shrink-0 so the switcher stays the one compressible child
                    here, exactly as it was on the right. */}
                {/* r398 — in Monolith this cluster is the board's top line: the route path in mono, a hairline
                    tick, the company switcher as mono text, and (pushed right) the live dot + clock. It takes
                    the whole row there (`flex-1`); the centre track is hidden, so the right cluster keeps
                    every control it has in Classic and gets MORE room, not less. */}
                <div className="flex min-w-0 items-center gap-2.5 text-sm text-muted-foreground monolith:flex-1 monolith:gap-[22px] monolith:font-mono monolith:text-[11px] monolith:uppercase monolith:tracking-[0.12em]">
                  <ShellRoutePath />
                  <span data-shell-group-label className="shrink-0 font-medium text-foreground/80 monolith:hidden">Demo Group</span>
                  <CompanySwitcher companies={allowed} selected={scopeIds} />
                  {showDevSwitcher && (
                    <>
                      <span
                        className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400"
                        title="Dev session"
                      >
                        dev
                      </span>
                      {/* ⚠️ NOT ON THE GATED DEMO. The demo now signs a tester in at /login as a chosen
                          identity so they can experience the product with exactly that person's access;
                          a header control that swaps identity mid-session defeats that — you would stop
                          testing an access level and start browsing with all of them. Local `pnpm dev`
                          keeps it, where switching quickly between roles is the point. */}
                      {!isDemoDeployment() && (
                        <DevIdentitySwitcher principals={principals} current={session.userId ?? ''} />
                      )}
                    </>
                  )}
                  <ShellLiveClock />
                </div>
                {/* r398 — hidden, NOT unmounted, in Monolith: the command bar keeps its ⌘K listener and its dialog
                    (portalled to <body>), and the intent bar below opens that same dialog. */}
                <div className="flex min-w-0 items-center justify-center monolith:hidden atelier:hidden">
                  <CommandBar />
                </div>
                {/* Right cluster (overlap guard d9b81f8d): min-w-0 lets the 1fr track constrain the
                    cluster, and every child must stay shrink-capable or fixed-size — the UserMenu is
                    the one compressible child left (min-w-0 + truncate in its component); a
                    non-shrinkable child re-introduces the leftward spill over the centre search
                    track that justify-end produces on overflow. The divider drops below md so
                    less-important chrome trims before anything collides.

                    ⚠️ THIS CLUSTER IS A FIXED BUDGET AND IT IS FULL. Measured at a 1280 viewport: the
                    track is 307px, the divider + three 36px icon buttons + four 8px gaps take 141px,
                    and the account trigger gets the remaining 166 — against the 161 it needs to show
                    "Aisyah Rahman" over "EMP-0001". FIVE PIXELS. Two controls had to leave in r256 to
                    buy even that (CompanySwitcher to the left cluster, TourLauncher into the account
                    menu) and the centre track gave back 64px. ADDING A CONTROL HERE TAKES THE NAME
                    AWAY AGAIN, and does it SILENTLY: the cluster does not overflow, the name truncates
                    to nothing. test/topbar-overlap-guard.test.ts pins this child list — it fails on a
                    new control rather than letting one land unmeasured — and
                    test/topbar-identity-width.browser.test.tsx re-measures the result at 1280/1440. */}
                <div className="flex min-w-0 items-center justify-end gap-2 2xl:gap-2.5">
                  <div className="hidden h-5 w-px shrink-0 bg-border md:block" />
                  {/* 3-tab bell for EVERY role (1514d366). The legacy count-only bell is retired — the
                      Task tab covers its purpose (and works even with NOTIFICATIONS_ENABLED off, where
                      only the notification reads are dark). */}
                  <Suspense fallback={<span aria-hidden="true" className="size-9 min-h-11 shrink-0 max-sm:min-w-11" />}>
                    <ShellNotificationCenter
                      key={shellScopeKey}
                      session={session}
                      scope={notificationScope}
                      lifecycleEnabled={lifecycleEnabled}
                      onboardingTasks={onboardingTaskItems}
                      lifecycleInbox={lifecycleInbox}
                      claimPreviewRevision={claimsEnabled ? crypto.randomUUID() : undefined}
                      canApprove={canApprove}
                    />
                  </Suspense>
                  <span data-tour="language">
                    <LanguageSwitcher />
                  </span>
                  <span data-tour="theme">
                    <ThemeToggle />
                  </span>
                  {/* Log out and "Take a tour" live INSIDE this menu now (fbf6abd0, r256). Each is one
                      extra click, and together they are what buys the corner room to say who you are on
                      a 1280px laptop. The tour launcher was also the control the cluster was already
                      squeezing: measured at 20px wide instead of 36, its icon clipped. */}
                  <UserMenu name={viewer.name} employeeCode={viewer.employeeCode} employed={viewer.employed} canConfigureAccess={accessConfigurationAvailable} canViewWorkforce={workforceAvailable}/>
                </div>
              </header>
              <IntentBar />
              {/* `relative` is load-bearing: sr-only helpers are position:absolute, and with no
                  positioned ancestor they escape main's scroll clipping and pile up scrollable
                  overflow on <html> itself. body's overflow-hidden propagates to the viewport, which
                  still allows PROGRAMMATIC scrolling — so any focus/scrollIntoView deep in a long
                  page shifted the whole canvas (header + sidebar off-screen) with no wheel recovery.
                  Making main the containing block keeps that overflow inside the scroller. */}
              <main className="relative min-w-0 flex-1 overflow-y-auto pb-1"><div className="atelier-filter-feedback" aria-hidden="true" /><Suspense fallback={null}><OneHrBar session={session} pathname={pathname} /></Suspense><Suspense fallback={null}><BackToInbox /></Suspense><AssistantImportHandoffProvider key={personnelImportBrowserKey(session,scopeIds??allowed.map(company=>company.id))}>{children}</AssistantImportHandoffProvider></main>
              <ShellStatusLine companies={allowed} selected={scopeIds} />
              {/* Keep the reply entry registered even when this login has no launcher. */}
              <AssistantReplyClientEntry>{launcher && <div data-assistant-dock data-position={launcher.position}><AssistantLauncher key={shellScopeKey} position={launcher.position} hiddenAreas={launcher.hiddenAreas} streamReplies /></div>}</AssistantReplyClientEntry>
            </div>
          </div>
          </AiAskAvailability>
          </NavIndexProvider>
          <OnboardingTour tours={tours} autoStartTourId={onboarded || (pathname==='/'&&!isAdmin(session)) ? null : WELCOME_TOUR_ID} />
          </ShellApprovalFactsProvider>
          {/* 6e122302 — the after-login notice popup, mounted beside the onboarding tour because that is
              the existing "show something once after login and remember the dismissal" surface. At most
              ONE notice, chosen server-side; the slot renders null when nothing is due, so this costs an
              already-cached employment lookup and nothing else on the overwhelming majority of loads. */}
          {/* Personal Home opens directly; its Notice card, full reader and canonical assigned work
              retain explicit acknowledgement. The path is set by trusted middleware. */}
          {noticePopup&&<NoticePopupSlot s={session} due={noticePopup} />}
          <Suspense fallback={null}>
            <ToastFromQuery />
          </Suspense>
          <Toaster />
          <SessionLifecycle idleTimeoutSeconds={idleTimeoutSeconds} sessionChannel={idleSessionChannel} />
        </UiThemeProvider>
        </Providers>
        </CatalogClientProvider></NextIntlClientProvider>
      </body>
    </html>
  );
}
