/**
 * Tour registry (ADR-0018, extended for per-guide walkthroughs).
 *
 * The shell "welcome" tour orients a first-time user. Each module also has its own walkthrough that a
 * Knowledge Base guide can launch (ADR-0017) — these navigate to the module (`route`) and spotlight the
 * real controls there. Steps are data: a `data-tour` anchor (or null for a centered card), translated keys
 * or explicitly English guide copy, a placement, an optional role filter, and an optional `route` to
 * navigate to before the step shows.
 * The server resolves each tour for the caller's roles and hands the set to the client tour component.
 */
export type TourPlacement = 'center' | 'top' | 'bottom' | 'left' | 'right';

type TourStepBase = {
  id: string;
  /** CSS selector for the anchor element, or null for a centered card. */
  target: string | null;
  placement: TourPlacement;
  /** If set, the step shows only when the user holds one of these roles. */
  roles?: string[];
  /** If set, navigate here before showing this step (cross-page walkthroughs). */
  route?: string;
  /** If set, the step is left out when its target is not on screen as the tour starts (no centred fallback). */
  ifPresent?: boolean;
};

/** Older tours use translated keys; the refreshed English guides carry explicitly English copy. */
export type TourStep = TourStepBase & (
  | { titleKey: string; bodyKey: string }
  | { text: { title: string; body: string; lang: 'en' } }
);

export type Tour = { id: string; steps: TourStep[] };

export const WELCOME_TOUR_ID = 'welcome';
export const YEAR_END_TOUR_ID = 'yearEnd';

/**
 * The window event that (re)starts a tour (`detail.tourId` selects which one). It lives HERE, in the leaf data module, and not on the tour
 * COMPONENT that listens for it — r256, and the reason is a real import edge: every launcher that
 * dispatches it (components/tour-launcher.tsx, components/guide-tour-button.tsx) had to import
 * components/onboarding-tour.tsx for one string, which drags in `@/app/onboarding-actions` — a server
 * action, so `lib/session` → `db/client` → postgres. Harmless while only the shell used it; the moment
 * the account menu did, a component test importing the menu was importing a database driver (and in a
 * real browser, dying on `Buffer is not defined`). A shared constant belongs below both sides.
 */
export const START_TOUR_EVENT = 'aihr:start-tour';

const MANAGER_UP = ['manager', 'hr_admin', 'super_admin'];
const ADMIN = ['hr_admin', 'super_admin'];

const WELCOME_STEPS: TourStep[] = [
  { id: 'welcome', target: null, titleKey: 'welcomeTitle', bodyKey: 'welcomeBody', placement: 'center' },
  { id: 'nav', target: '[data-tour="nav"]', titleKey: 'navTitle', bodyKey: 'navBody', placement: 'right' },
  { id: 'workspace', target: '[data-tour="nav-me"]', titleKey: 'workspaceTitle', bodyKey: 'workspaceBody', placement: 'right' },
  { id: 'knowledgeBase', target: '[data-tour="nav-knowledge-base"]', titleKey: 'kbTitle', bodyKey: 'kbBody', placement: 'right' },
  { id: 'approvals', target: '[data-tour="nav-approvals"]', titleKey: 'approvalsTitle', bodyKey: 'approvalsBody', placement: 'right', roles: MANAGER_UP },
  { id: 'admin', target: '[data-tour="nav-admin"]', titleKey: 'adminTitle', bodyKey: 'adminBody', placement: 'right', roles: ADMIN },
  { id: 'language', target: '[data-tour="language"]', titleKey: 'languageTitle', bodyKey: 'languageBody', placement: 'bottom' },
  { id: 'theme', target: '[data-tour="theme"]', titleKey: 'themeTitle', bodyKey: 'themeBody', placement: 'bottom' },
  { id: 'finish', target: null, titleKey: 'finishTitle', bodyKey: 'finishBody', placement: 'center' },
];

// Module walkthroughs are maintained alongside the real pages (anchors + steps) in module-tours.json.
// Older steps use onboarding.tour.* keys; refreshed guides can carry explicitly English copy.
import moduleTours from './module-tours.json';

export const TOURS: Record<string, Tour> = {
  [WELCOME_TOUR_ID]: { id: WELCOME_TOUR_ID, steps: WELCOME_STEPS },
  ...(moduleTours as Record<string, Tour>),
};

/** Steps for one tour, filtered to the caller's roles. */
export function tourSteps(tourId: string, roles: string[] | undefined): TourStep[] {
  const have = new Set(roles ?? []);
  const tour = TOURS[tourId];
  if (!tour) return [];
  return tour.steps.filter((s) => !s.roles || s.roles.some((r) => have.has(r)));
}

/** All tours, each role-filtered — the bundle handed to the client tour component. */
export function toursForRoles(roles: string[] | undefined): Record<string, TourStep[]> {
  const out: Record<string, TourStep[]> = {};
  for (const id of Object.keys(TOURS)) {
    const steps = tourSteps(id, roles);
    if (steps.length) out[id] = steps;
  }
  return out;
}

/** Which walkthrough a Knowledge Base guide launches (by seeded guide slug). */
const GUIDE_TOUR: Record<string, string> = {
  'performance-faq-kpi-justification': 'performanceJourney',
  'performance-faq-good-360-comment': 'performanceJourney',
  'performance-faq-star-justification': 'performanceJourney',
  'performance-faq-smart-development-goal': 'performanceJourney',
  'performance-faq-mobility-preference': 'performanceJourney',
  'performance-faq-review-overview': 'performanceJourney',
  'performance-faq-kpi-check-in': 'performanceJourney',
  'performance-faq-performance-band': 'performanceJourney',
  'performance-faq-360-feedback-about': 'performanceJourney',
  'performance-faq-competency-assessment-about': 'performanceJourney',
  'performance-faq-potential-band': 'performanceJourney',
  'performance-faq-calibration-about': 'performanceJourney',
  'performance-faq-development-plan-about': 'performanceJourney',
  'performance-faq-career-profile-about': 'performanceJourney',
  'performance-faq-after-submit': 'performanceJourney',
  'performance-faq-confidentiality': 'performanceJourney',
  'performance-faq-rating-scale': 'performanceJourney',
  'performance-faq-rating-distribution': 'performanceJourney',
  'getting-started-admin': 'people',
  'admin-people-org': 'people',
  'admin-leave-attendance': 'leave',
  'admin-payroll-statutory': 'payroll',
  'admin-compliance-reporting': 'payroll',
  'admin-performance': 'performance',
  'admin-users-roles-audit': 'admin',
  'manager-overview': 'welcome',
  'manager-approvals': 'approvals',
  'manager-team-org': 'org',
  'manager-performance': 'performance',
  'employee-overview': 'welcome',
  'employee-leave': 'leave',
  'employee-attendance': 'attendance',
  'employee-payslips': 'me',
  'employee-profile-performance': 'me',
  'admin-attendance-engine': 'attendanceCalculation',
  'employee-claims': 'claimsEmployee',
  'admin-claims-loans': 'claimsAdmin',
  'employee-lifecycle': 'lifecycleEmployee',
  'admin-lifecycle': 'lifecycleAdmin',
  'admin-rewards': 'rewardsAdmin',
  'manager-rewards': 'rewardsReviewer',
  'admin-ai-reporting': 'intelligence',
  // AI v2 Phase 2 (wave 1 integration): the payroll-cycle loops guide offers the AI Centre walkthrough, as the AI Centre guides do.
  'admin-ai-payroll-loops': 'intelligence',
  // AI v2 Phase 2 P2-6: the AI quality guide offers the same AI Centre walkthrough.
  'admin-ai-quality': 'intelligence',
  'admin-mobile-app': 'mobileDesign',
  'employee-notifications': 'notifications',
  'admin-communications': 'communications',
  // ADR-0173: the private cases guide offers the My Profile walkthrough, the person's own pages. No step shows private
  // cases: they have no card or menu row since 28 Dec 2026 (07c1e459).
  'private-cases': 'me',
  // AI v2 W8: the loops guide offers the AI Centre walkthrough, as the AI Centre operations guide does.
  'admin-ai-loops': 'intelligence',
  // Board 773bab8f: the Support Tickets guide (every audience) offers its own walkthrough; the desk step is for administrators.
  'support-tickets': 'supportTickets',
  // Board 4972accf: the API Builder guide offers the administration walkthrough, where its permissions are granted.
  'admin-api-builder': 'admin',
  'operator-provisioning': 'operatorProvisioning',
  'operator-identity-email': 'operatorIdentity',
  'operator-tenant-operations': 'operatorTenantOperations',
  'operator-maintenance': 'operatorMaintenance',
};

/** The tour id a guide should offer, or null if there isn't one (e.g. a user-uploaded doc). */
export function guideTourId(slug: string | null | undefined): string | null {
  if (!slug) return null;
  const id = GUIDE_TOUR[slug];
  return id && TOURS[id] ? id : null;
}
