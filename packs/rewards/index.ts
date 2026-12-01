import { Gift } from 'lucide-react';
import { registerPack, type ModulePack } from '../registry';

export const rewardsPack: ModulePack = {
  id: 'rewards', kind: 'module', serviceFacade: 'packs/rewards/service',
  // Board f25224d0 (Reward Desk v42): two groups in v42's order. Managing rewards: Home, Approvals, Off-Cycle, Analytics,
  // Activity. Configuration: Cycle readiness, Organisation & route, Data Centre, Rules, Matrices, Budgets & limits, Access.
  // v42 lines whose page is built in a later stage (Eligibility & dates, Exemptions, Approval Matrix) appear with their page.
  // Stages 2-5: every v42 line opens its v42 page; earlier pages are owned subpaths of the line that absorbed them and
  // stay reachable from Quick actions (commandEntries below). Who sees each line is
  // rewardMenuDestinations (access-policy.ts); every page keeps its own guard.
  navLinks: [
    { group: 'manage', href: '/rewards', ownedSubpaths: ['/rewards/reviews', '/admin/rewards'], labelKey: 'rewardDeskHome', icon: Gift },
    { group: 'manage', href: '/rewards/approvals', labelKey: 'rewardDeskApprovals', icon: Gift },
    { group: 'manage', href: '/rewards/offcycle', labelKey: 'rewardDeskOffCycle', icon: Gift },
    { group: 'manage', href: '/rewards/analytics', labelKey: 'rewardDeskAnalytics', icon: Gift },
    { group: 'manage', href: '/rewards/activity', ownedSubpaths: ['/admin/rewards/change-log'], labelKey: 'rewardDeskActivity', icon: Gift },
    { group: 'admin', href: '/admin/rewards/cycle-readiness', ownedSubpaths: ['/admin/rewards/review-setup'], labelKey: 'rewardDeskCycleReadiness', icon: Gift },
    { group: 'admin', href: '/admin/rewards/organisation', ownedSubpaths: ['/admin/rewards/review-plans', '/admin/rewards/shared', '/admin/rewards/plans', '/admin/rewards/earlier-plans', '/admin/rewards/pat-inputs'], labelKey: 'rewardDeskOrganisation', icon: Gift },
    { group: 'admin', href: '/admin/rewards/data-centre', ownedSubpaths: ['/admin/rewards/salary-structures', '/rewards/history-upload', '/rewards/promotions', '/admin/rewards/uploaded'], labelKey: 'rewardDeskDataCentre', icon: Gift },
    { group: 'admin', href: '/rewards/rules', labelKey: 'rewardDeskRules', icon: Gift },
    { group: 'admin', href: '/admin/rewards/matrices', ownedSubpaths: ['/admin/rewards/bonus-matrices'], labelKey: 'rewardDeskMatrices', icon: Gift },
    { group: 'admin', href: '/admin/rewards/budgets-limits', ownedSubpaths: ['/admin/rewards/limit-controls'], labelKey: 'rewardDeskBudgetsLimits', icon: Gift },
    { group: 'admin', href: '/admin/rewards/eligibility', labelKey: 'rewardDeskEligibility', icon: Gift },
    { group: 'admin', href: '/admin/rewards/exemptions', labelKey: 'rewardDeskExemptions', icon: Gift },
    { group: 'admin', href: '/admin/rewards/approval-matrix', labelKey: 'rewardDeskApprovalMatrix', icon: Gift },
    { group: 'admin', href: '/admin/rewards/access', ownedSubpaths: ['/admin/rewards/setup-access'], labelKey: 'rewardDeskAccess', icon: Gift },
  ],
  // Board f25224d0: Quick actions (Ctrl/Cmd + K) entries. Shown only when rewardMenuDestinations includes the href, so
  // the palette never offers a page the viewer cannot open. Budget is not a menu line in v42; it opens from here.
  commandEntries: [
    { section: 'apps', href: '/rewards/budget', labelKey: 'rewardDeskBudget', subtitleKey: 'rewardDeskBudgetSubtitle', keywords: ['budget', 'pool', 'pools', 'bonus', 'multiplier'] },
    { section: 'apps', href: '/rewards/reviews', labelKey: 'rewardDeskAllReviews', subtitleKey: 'rewardDeskAllReviewsSubtitle', keywords: ['reviews', 'all reviews', 'review list'] },
    { section: 'apps', href: '/rewards/promotions', labelKey: 'rewardDeskPromotions', subtitleKey: 'rewardDeskPromotionsSubtitle', keywords: ['promotion', 'nomination', 'business case'] },
    { section: 'apps', href: '/rewards/history-upload', labelKey: 'rewardDeskHistoryUpload', subtitleKey: 'rewardDeskHistoryUploadSubtitle', keywords: ['history', 'upload', 'past rewards'] },
    { section: 'apps', href: '/admin/rewards/pat-inputs', labelKey: 'rewardDeskPatInputs', subtitleKey: 'rewardDeskPatInputsSubtitle', keywords: ['pat', 'profit', 'target', 'achieved'] },
    { section: 'apps', href: '/admin/rewards/review-setup', labelKey: 'rewardDeskReviewSetup', subtitleKey: 'rewardDeskReviewSetupSubtitle', keywords: ['set-up', 'setup', 'snapshot', 'release', 'preparation'] },
    { section: 'rules', href: '/rewards/rules', labelKey: 'rewardDeskRuleMerit', subtitleKey: 'rewardDeskRuleMeritSubtitle', keywords: ['merit', 'matrix', 'rating'], queryOnly: true },
    { section: 'rules', href: '/rewards/rules', labelKey: 'rewardDeskRuleCatchUp', subtitleKey: 'rewardDeskRuleCatchUpSubtitle', keywords: ['cr', 'catch up', 'star', 'sstar'], queryOnly: true },
    { section: 'rules', href: '/rewards/rules', labelKey: 'rewardDeskRuleLimit', subtitleKey: 'rewardDeskRuleLimitSubtitle', keywords: ['10%', 'limit', 'warning'], queryOnly: true },
    { section: 'rules', href: '/rewards/rules', labelKey: 'rewardDeskRuleBonusBudget', subtitleKey: 'rewardDeskRuleBonusBudgetSubtitle', keywords: ['bonus', 'budget', 'pat', 'cap'], queryOnly: true },
  ],
  satelliteTables: ['reward_cycle', 'reward_unit', 'reward_member', 'reward_entry', 'reward_decision', 'reward_calendar', 'reward_plan_year', 'reward_plan_year_company', 'reward_person_history', 'reward_history_post_read_lease', 'app.reward_review_plan_write_lease', 'app.reward_review_plan_company_outbox'].map(table => ({ table })),
};
registerPack(rewardsPack);

// Public client-safe calendar contract; canonical validation and values stay pack-owned.
export {rewardCalendarSchema,emptyRewardCalendar,rewardCalendarStages,rewardOffcycleSlaStages} from './calendar';
export type {RewardCalendarValues} from './calendar';
// Board f25224d0 / 2a0572ae: the Reward Desk v42 due chip (pure, client-safe), shared by Home and the bell.
export {rewardDue,rewardDueDay,REWARD_DUE_TONE_CLASS} from './due-model';
export type {RewardDue,RewardDueTone} from './due-model';
