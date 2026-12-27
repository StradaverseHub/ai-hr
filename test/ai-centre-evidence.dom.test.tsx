/** AI centre: CI component evidence of every new or regrouped screen, from the real components with
 * fictional data owners (no database, no authenticated server journey). Each case also asserts what the
 * screen must show, so the screenshots are not the only check. Screenshots are written only on the selected
 * GitHub Actions runner (test/helpers/ai-review-screenshots.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createFormatter, createTranslator, NextIntlClientProvider } from 'next-intl';
import { aiReviewDomHtml, captureAiReviewScreenshots } from './helpers/ai-review-screenshots';
import { withAiCentre } from './helpers/ai-centre-messages';
import en from '../messages/en.json'; import ms from '../messages/ms.json'; import zh from '../messages/zh.json';
import th from '../messages/th.json'; import ta from '../messages/ta.json'; import viCopy from '../messages/vi.json';
import { AI_FEATURES } from '../lib/ai/features';

const copies = typedCatalogues({ en, ms, zh, th, ta, vi: viCopy });
type Locale = keyof typeof copies;
const state = vi.hoisted(() => ({ locale: 'en' as string, tasks: [] as unknown[], reduce: true }));
const messagesFor = (locale: string) => withAiCentre(locale, copies[locale as Locale] as Record<string, unknown>) as Record<string, any>;

vi.mock('next/link', () => ({ default: ({ children, ...props }: any) => <a {...props}>{children}</a> }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: any) => createTranslator({ locale: state.locale, messages: messagesFor(state.locale), namespace }),
  getFormatter: async () => createFormatter({ locale: state.locale, timeZone: 'Asia/Kuala_Lumpur' }),
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), usePathname: () => '/leave', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('../lib/authz', () => ({ isGroupAdmin: () => true, isAdmin: () => true, requireAdmin: async () => ({}) }));
vi.mock('../core/entitlements', () => ({ isModuleEnabledOrFalse: () => true, isModuleEnabled: () => true }));
vi.mock('../core/read', () => ({ allowedCompanies: async () => [{ id: 'fictional-company' }] }));
vi.mock('../lib/scope', () => ({ getScopeIds: async (ids: string[]) => ids }));
vi.mock('../core/approvals-inbox', () => ({ listPendingTasks: async () => state.tasks }));
vi.mock('../core/payroll-anomaly', () => ({ openExceptionsAcrossRuns: async () => ({ total: 3, cappedOut: false, rows: [{ disposition: 'block' }, { disposition: 'review' }, { disposition: 'review' }] }) }));
vi.mock('../core/agent-actions', () => ({ proposeActions: async () => [{ type: 'fictional', subjects: [], count: 2, overCap: false }] }));
vi.mock('../core/record-readiness', () => ({ recordReadiness: async () => ({ employees: 40, ready: 36, gaps: [] }) }));
vi.mock('../core/ai-management', () => ({
  AI_RUN_STATE_FILTERS: ['blocked', 'failed'],
  aiManagementPageView: async(_ctx:unknown,section:string)=>{const full=await (async () => ({ provider: { provider: 'fictional', model: 'fictional/model' }, mayWriteUsers: true,
    features: AI_FEATURES.map(feature => ({ ...feature, enabled: feature.setting === null, state: feature.setting === null ? 'ready' : 'paused', mayWrite: feature.kind !== 'platform' })),
    agentSwitches: {}, usage: [], policies: [], userDefault: null, companies: [], companyUsage: [], users: [], moreUsers: false, matching: 0, groups: [],
    attention: { companies: [], users: [], blocked: [] }, runs: [], runFilter: {}, legacyBudget: null, spend: null }))();if(!full||typeof full!=='object'||!('users' in full)||!('moreUsers' in full)||!('legacyBudget' in full)||!('runs' in full)||!('runFilter' in full))throw new Error('AI management page fixture is missing');const {users,moreUsers,legacyBudget,runs:_runs,runFilter:_filter,...common}=full;return {...common,section,allowances:section==='allowances'?{users,moreUsers,legacyBudget}:null};},
  bulkAssistantDepartments: async () => [], previewBulkAssistantAccess: async () => ({ matched: 0, changing: 0 }),
}));
vi.mock('../core/agent-registry/controls',()=>({SWITCHES_ON_SETTINGS:['conversation','explainers','approver_recommendation'],workerSwitchesOn:async()=>new Set()}));
vi.mock('../core/ai-inventory', () => ({ aiInventoryView: async () => ({ scope: 'registry', rows: [] }), aiManagementAlerts: async () => ({ status: 'ok', alerts: [] }), aiRunHistory: async () => null }));
vi.mock('../core/hr-orchestrator', () => ({ orchestrationQueue: async () => ({}) }));
vi.mock('../app/control-tower/work-queue', () => ({ OrchestrationWorkQueue: () => null }));
vi.mock('../app/control-tower/agents/actions', () => ({ applyBulkAssistantAction: vi.fn(), clearGroupAllowanceAction: vi.fn(), setGroupAllowanceAction: vi.fn(), clearUserAllowanceAction: vi.fn(), setAiSpendBudgetAction: vi.fn(), setAiAllowanceAction: vi.fn(), setAiFeatureAction: vi.fn(), setAiFeatureCapAction: vi.fn(), setAssistantPermissionAction: vi.fn() }));
vi.mock('../lib/session', () => ({ getSession: async () => ({ tenantId: 'fictional', userId: 'fictional', roles: ['hr_admin'] }) }));
vi.mock('../core/assistant-grant', () => ({ mayUseAssistant: async () => ({ allowed: false, reason: 'no_grant' }) }));
vi.mock('../components/assistant/bank-maintenance-panel', () => ({ BankMaintenancePanel: () => null }));
vi.mock('../app/assistant/launcher-actions', () => ({ askFromLauncherAction: vi.fn() }));
vi.mock('../core/digest/daily-digest', () => ({ digestPreview: async () => { throw Error('fixture: digest not part of this screen'); }, latestDailyDigest: async () => null }));
vi.mock('../app/assistant/centre/recommendation', () => ({ readLeaveRecommendation: vi.fn() }));
vi.mock('../core/agent-registry/views', () => ({ listWorkers: async () => [], workerDetail: async () => null }));
vi.mock('../core/agent-registry/export', () => ({ outcomeSummary: async () => null }));
vi.mock('../core/ai-config', () => ({ getAiConfigView: async () => ({ operator: { provider: 'fictional', label: 'Fictional', model: 'fictional/model', chatAvailable: true }, legacyKeyStored: false }) }));
vi.mock('../core/ai-provider-snapshot', () => ({ operatorChatAvailable: () => true }));
vi.mock('../core/ai-workspace', () => ({ loadAiGovernance: async () => ({ access: { allowed: false, reason: 'no_grant' } }) }));
vi.mock('../core/control-domains', () => ({ agentStatuses: async () => [
  { id: 'detectors', kind: 'deterministic', active: true, reasonKey: 'detectorsOn' }, { id: 'sweep', kind: 'deterministic', active: true, reasonKey: 'sweepOn' },
  { id: 'actions', kind: 'deterministic', active: true, reasonKey: 'actionsOn' }, { id: 'autonomy', kind: 'deterministic', active: false, reasonKey: 'autonomyByDesign', offByDesign: true }] }));
vi.mock('../core/teras-chats', () => ({ readChatRetention: async () => ({ keepDays: 30, version: null, changedAt: null }) }));
// The floating chat test below renders the launcher itself; only its settings are read here.
vi.mock('../core/assistant-launcher', async original => ({ ...(await original<object>()), readLauncherSettings: () => ({ enabled: true, position: 'bottom-right', hiddenAreas: [] }) }));
vi.mock('../components/ai-centre/chat-retention-control', () => ({ ChatRetentionControl: () => null }));
vi.mock('../components/assistant/module-agent-review', () => ({ ModuleAgentReview: () => null }));
vi.mock('../components/assistant/module-specialist-review', () => ({ ModuleSpecialistReview: () => null }));
vi.mock('../components/assistant/module-plan', () => ({ HumanPlannerEvaluation: () => null }));
vi.mock('../components/ai-centre/centre-tabs-scroll', () => ({ ScrollCurrentTabIntoView: () => null }));
vi.mock('../app/control-tower/agents/launcher-actions', () => ({ setAssistantLauncherAction: vi.fn() }));
vi.mock('../app/control-tower/agents/centre-controls', () => ({ AiStopControl: async () => null, AiRecurringWork: async () => null, AiCentreFunctions: async () => null }));
vi.mock('../app/control-tower/agents/disclosure-control', () => ({ AiStrictDisclosureControl: async () => null }));
vi.mock('../app/control-tower/agents/helpers-section', () => ({ AiHelpersAdminCards: async () => null, AiHelperRunsSection: async () => null }));

import { AiCentreTabs } from '../components/ai-centre/centre-tabs';
import { AiCentreDelegatedJobs } from '../components/ai-centre/delegated-jobs';
import { HowItWorks } from '../components/ai-centre/how-it-works';
import { AiSettingsScreen } from '../app/control-tower/agents/screen';
import AssistantBankPage from '../app/assistant/bank/page';
import { AssistantLauncher } from '../components/assistant/assistant-launcher';
import {typedCatalogues} from './helpers/message-catalogues';

const session = { tenantId: 'fictional', userId: 'fictional', roles: ['hr_admin'] } as never;
const FICTION = 'real components; fictional data owners; no authenticated server journey';
const wrap = (locale: string, node: React.ReactNode) =>
  render(<NextIntlClientProvider locale={locale} messages={messagesFor(locale) as never} timeZone="Asia/Kuala_Lumpur">{node}</NextIntlClientProvider>);
beforeEach(() => {
  state.tasks = [
    { id: 'a1', kind: 'leave', subjectName: 'Fictional Person A', createdAt: '2026-10-31T02:00:00.000Z', linkPath: '/approvals?kind=leave&id=a1' },
    { id: 'b2', kind: 'claim', subjectName: 'Fictional Person B', createdAt: '2026-10-30T02:00:00.000Z', linkPath: '/approvals?kind=claim&id=b2' },
  ];
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({ matches: state.reduce && query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn() }));
});
afterEach(cleanup);

describe('AI centre screens', () => {
  // Issue 6's Inbox screen is retired (AI v2 Phase 1): Today at / lists the same decisions and findings, with the same
  // Review links carrying the allow-listed origin (test/today-home.dom.test.tsx); /assistant?view=inbox moves there (308).
  it.each(['en', 'zh'] as const)('%s: the administrator tab row has no Inbox; what waited there is on Today', async locale => {
    state.locale = locale;
    const view = wrap(locale, <div className="mx-auto max-w-6xl space-y-6"><AiCentreTabs active="ask" isAdmin /></div>);
    const nav = view.container.querySelector('nav[data-ai-centre-tabs]') as HTMLElement;
    // AI Centre restructure (owner decisions 27 and 29): Ask · Operations ▾ · Insights · Policies · AI settings · How it works.
    expect(within(nav).getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['/assistant', '/control-tower/teams', '/assistant?view=insights', '/policies', '/control-tower/agents', '/assistant?view=how']);
    expect(within(nav).queryByRole('link', { name: new RegExp(messagesFor(locale).aiCentre.tabs.inbox) })).toBeNull();
    expect(within(nav).getByRole('link', { current: 'page' })).toHaveAttribute('href', '/assistant');
    await captureAiReviewScreenshots(aiReviewDomHtml(view.container), locale, 'ai-centre-tabs-without-inbox', FICTION, 'atelier');
  }, 120000);

  it('employees see no administrator tabs and no findings', async () => {
    state.locale = 'en';
    const tabs = <AiCentreTabs active="ask" isAdmin={false} />;
    const view = wrap('en', tabs);
    expect(screen.queryByRole('link', { name: messagesFor('en').aiCentre.tabs.operations })).toBeNull();
    expect(screen.queryByRole('link', { name: messagesFor('en').aiCentre.tabs.administration })).toBeNull();
    // Employees see Policies (their own company's approved policies, P2-5); Insights is for administrators (owner decision
    // 27: their own payroll readiness is its own page), and Delegated jobs is hidden until it works.
    expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['/assistant', '/policies', '/assistant?view=how']);
    view.unmount();
  });

  it('AI settings shows what is on, one line for each AI feature by what it does, each with its own switch', async () => {
    state.locale = 'en';
    const view = wrap('en', await AiSettingsScreen({ session, searchParams: Promise.resolve({ show: 'on' }) }));
    const m = messagesFor('en').aiCentre.workers.families, changeable = AI_FEATURES.filter(feature => feature.kind !== 'platform');
    for (const family of ['watcher', 'chaser', 'preparer', 'explainer', 'platform']) expect(screen.getByRole('heading', { level: 2, name: m[family] })).toBeInTheDocument();
    for (const feature of changeable) expect(view.container.querySelector(`#ai-feature-${feature.id}`), feature.id).not.toBeNull();
    // Every switch posts one feature and the opposite of what it is now; what nobody here can change is in the technical list.
    expect([...view.container.querySelectorAll('input[name=feature]')].map(input => (input as HTMLInputElement).value).sort()).toEqual(changeable.map(feature => feature.id).sort());
    expect(changeable.length).toBeGreaterThan(10);
    await captureAiReviewScreenshots(aiReviewDomHtml(view.container), 'en', 'ai-centre-settings-on', FICTION, 'atelier');
  }, 120000);

  it('the full technical list shows the built-in checks, and leads to the scheduled jobs and the build list', async () => {
    state.locale = 'en';
    const view = wrap('en', await AiSettingsScreen({ session, searchParams: Promise.resolve({ show: 'list' }) }));
    const checks = view.container.querySelector('details#ai-built-in') as HTMLElement;
    expect(checks.querySelectorAll('li')).toHaveLength(4);
    expect(checks).toHaveTextContent(messagesFor('en').aiCentre.workers.byDesign);
    for (const href of ['/admin/scheduled-actions', '/control-tower/agents/build-list']) expect(view.container.querySelector(`a[href="${href}"]`), href).not.toBeNull();
    await captureAiReviewScreenshots(aiReviewDomHtml(view.container), 'en', 'ai-centre-settings-technical-list', FICTION, 'atelier');
  }, 120000);

  // Hidden until it works (AI Centre restructure): no tab, and its view forwards to Ask; the screen itself is kept.
  it('Delegated jobs (hidden, kept for when it works) says nothing is delegated and lists what never can be', async () => {
    state.locale = 'en';
    const view = wrap('en', <div className="mx-auto max-w-6xl space-y-6"><AiCentreTabs active={null} isAdmin={false} />{await AiCentreDelegatedJobs()}</div>);
    expect(screen.getByText(messagesFor('en').aiCentre.jobs.leadStrong)).toBeInTheDocument();
    expect(view.container.querySelector('a[href="/delegations"]')).not.toBeNull();
    await captureAiReviewScreenshots(aiReviewDomHtml(view.container), 'en', 'ai-centre-jobs', FICTION, 'atelier');
  }, 120000);

  it.each(Object.keys(copies) as Locale[])('%s How it works renders the clockwork figure and steps', async locale => {
    state.locale = locale;
    const how = messagesFor(locale).aiCentre.how;
    const view = wrap(locale, <div className="mx-auto max-w-6xl space-y-6"><AiCentreTabs active="how" isAdmin /><HowItWorks /></div>);
    const step = within(screen.getByRole('tablist', { name: how.stepsLabel })).getAllByRole('tab').find(tab => tab.getAttribute('aria-selected') === 'true')!;
    step.focus(); fireEvent.keyDown(step, { key: 'ArrowRight' }); fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' }); fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(screen.getByRole('heading', { level: 2, name: how.steps.s3 })).toBeInTheDocument();
    const figure = view.container.querySelector('[data-clockwork-figure]')!;
    expect(figure.querySelector('[data-part="model"]')).not.toBeNull();
    expect(within(figure as HTMLElement).getByText(how.parts.model)).toBeInTheDocument();
    expect(figure.querySelector('[data-face-label]')).toHaveTextContent('Noveri OS');
    expect(screen.getByText(how.titleNamed.replace('{name}', 'Noveri'))).toBeInTheDocument();
    await captureAiReviewScreenshots(aiReviewDomHtml(view.container), locale, 'ai-centre-how', FICTION, 'atelier');
  }, 120000);

  it('a review page renders inside the shared shell, with the way back to Today and its own refusal', async () => {
    state.locale = 'en';
    const page = await AssistantBankPage({ searchParams: Promise.resolve({}) });
    const view = wrap('en', page);
    const shell = view.container.querySelector('[data-review-shell]')!;
    expect(shell).not.toBeNull();
    const back = shell.querySelector('nav a[href="/"]');
    expect(back).toHaveTextContent(messagesFor('en').aiCentre.backToToday);
    expect(shell.querySelector('a[href*="view=inbox"]')).toBeNull();
    expect(screen.getByText(en.assistant.denied_no_grant)).toBeInTheDocument();
    expect(shell.querySelector('a[href="/control-tower/agents?show=people#user-limits"]')).not.toBeNull();
    await captureAiReviewScreenshots(aiReviewDomHtml(view.container), 'en', 'ai-centre-review-shell', FICTION, 'atelier');
  }, 120000);

  it('the floating chat links to Today with the decision count', async () => {
    state.locale = 'en';
    const view = wrap('en', <AssistantLauncher position="bottom-right" hiddenAreas={[]} inboxCount={2} />);
    fireEvent.click(screen.getByRole('button', { name: messagesFor('en').aiCentre.launcher.open.replace('{name}', messagesFor('en').aiCentre.genericName) }));
    const link = screen.getByRole('link', { name: new RegExp(`^${messagesFor('en').aiCentre.launcher.today}`) });
    expect(link).toHaveAttribute('href', '/');
    expect(link).toHaveTextContent('2');
    await captureAiReviewScreenshots(aiReviewDomHtml(view.container), 'en', 'ai-centre-floating-chat', FICTION, 'atelier');
  }, 120000);
});
