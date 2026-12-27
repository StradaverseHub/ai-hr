/** AI centre step 5: rendered evidence per role, from the real components with fictional data owners
 * (no database, no authenticated server journey). Each case asserts what that role must and must not see:
 *  - employee and manager or approver: moved to Today (test/today-home.dom.test.tsx) with the Inbox's retirement in
 *    AI v2 Phase 1, including the recommendation that names the failed rule with its version label, never a reject;
 *  - company HR administrator: AI settings' full technical list without the registry or any worker switch (the registry is
 *    group administrators' only), and the refusal shown if a worker switch is posted anyway;
 *  - group administrator: the worker registry in that list, with the two registry-controlled switches, a worker's detail
 *    and the outcome summary.
 * Screenshots are written only on the selected GitHub Actions runner. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { createFormatter, createTranslator, NextIntlClientProvider } from 'next-intl';
import { aiReviewDomHtml, captureAiReviewScreenshots } from './helpers/ai-review-screenshots';
import { enWithAiCentre } from './helpers/ai-centre-messages';
import { AI_FEATURES } from '../lib/ai/features';

const state = vi.hoisted(() => ({ admin: false, group: false, tasks: [] as unknown[], recommendation: null as unknown, recommender: true, workers: [] as unknown[], summary: null as unknown, detail: null as unknown }));
// The recommender's own gate, as the Inbox reads it; the rest of the registry stays real.
vi.mock('../core/agent-registry/controls', async original => ({ ...(await original<typeof import('../core/agent-registry/controls')>()), workerRunGate: async () => ({ run: state.recommender, reasons: state.recommender ? [] : ['switched_off'] }) }));
vi.mock('next/link', () => ({ default: ({ children, ...props }: any) => <a {...props}>{children}</a> }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: any) => createTranslator({ locale: 'en', messages: enWithAiCentre as never, namespace }),
  getFormatter: async () => createFormatter({ locale: 'en', timeZone: 'Asia/Kuala_Lumpur' }),
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), usePathname: () => '/assistant', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('../lib/authz', () => ({ isAdmin: () => state.admin, isGroupAdmin: () => state.group, requireAdmin: async () => ({}) }));
vi.mock('../core/entitlements', () => ({ isModuleEnabledOrFalse: () => true, isModuleEnabled: () => true }));
vi.mock('../core/read', () => ({ allowedCompanies: async () => [{ id: 'fictional-company' }] }));
vi.mock('../lib/scope', () => ({ getScopeIds: async (ids: string[]) => ids }));
vi.mock('../core/approvals-inbox', () => ({ listPendingTasks: async () => state.tasks }));
vi.mock('../core/payroll-anomaly', () => ({ openExceptionsAcrossRuns: async () => ({ total: 1, cappedOut: false, rows: [{ disposition: 'review' }] }) }));
vi.mock('../core/agent-actions', () => ({ proposeActions: async () => [] }));
vi.mock('../core/record-readiness', () => ({ recordReadiness: async () => ({ employees: 12, ready: 12, gaps: [] }) }));
vi.mock('../core/digest/daily-digest', () => ({
  digestPreview: async () => ({ kind: 'teras.daily_digest', version: 1, asOf: '2026-11-02',
    approvals: { total: state.tasks.length, byKind: [], page: '/approvals' },
    setup: state.admin ? { blocked: 1, attention: 2, companies: 1, unknown: 0, page: '/control-tower/readiness' } : null,
    deadlines: state.admin ? { overdue: 0, dueSoon: 1, page: '/payroll/statutory-forms' } : null, text: 'fixture' }),
  latestDailyDigest: async () => (state.admin ? { recordId: 'fictional', preparedAt: new Date('2026-11-02T00:30:00Z'), digest: {} } : null),
}));
vi.mock('../app/assistant/centre/recommendation', () => ({ readLeaveRecommendation: async () => state.recommendation }));
vi.mock('../core/ai-management', () => ({
  AI_RUN_STATE_FILTERS: ['blocked', 'failed'],
  aiManagementPageView: async(_ctx:unknown,section:string)=>{const full=await (async () => ({ provider: { provider: 'fictional', model: 'fictional/model' }, mayWriteUsers: true,
    features: AI_FEATURES.map(feature => ({ ...feature, enabled: feature.setting === null, state: feature.setting === null ? 'ready' : 'paused', mayWrite: feature.kind !== 'platform' })),
    agentSwitches: {}, usage: [], policies: [], userDefault: null, companies: [], companyUsage: [], users: [], moreUsers: false, matching: 0, groups: [],
    attention: { companies: [], users: [], blocked: [] }, runs: [], runFilter: {}, legacyBudget: null, spend: null }))();if(!full||typeof full!=='object'||!('users' in full)||!('moreUsers' in full)||!('legacyBudget' in full)||!('runs' in full)||!('runFilter' in full))throw new Error('AI management page fixture is missing');const {users,moreUsers,legacyBudget,runs:_runs,runFilter:_filter,...common}=full;return {...common,section,allowances:section==='allowances'?{users,moreUsers,legacyBudget}:null};},
  bulkAssistantDepartments: async () => [], previewBulkAssistantAccess: async () => ({ matched: 0, changing: 0 }),
}));
vi.mock('../core/ai-inventory', () => ({ aiInventoryView: async () => ({ scope: 'registry', rows: [] }), aiManagementAlerts: async () => ({ status: 'ok', alerts: [] }), aiRunHistory: async () => null }));
vi.mock('../core/hr-orchestrator', () => ({ orchestrationQueue: async () => ({}) }));
vi.mock('../app/control-tower/work-queue', () => ({ OrchestrationWorkQueue: () => null }));
vi.mock('../app/control-tower/agents/actions', () => ({ applyBulkAssistantAction: vi.fn(), clearGroupAllowanceAction: vi.fn(), setGroupAllowanceAction: vi.fn(), clearUserAllowanceAction: vi.fn(), setAiSpendBudgetAction: vi.fn(), setAiAllowanceAction: vi.fn(), setAiFeatureAction: vi.fn(), setAiFeatureCapAction: vi.fn(), setAssistantPermissionAction: vi.fn() }));
vi.mock('../core/agent-registry/views', () => ({ listWorkers: async () => state.workers, workerDetail: async () => state.detail }));
vi.mock('../core/agent-registry/export', () => ({ outcomeSummary: async () => state.summary }));
vi.mock('../core/ai-config', () => ({ getAiConfigView: async () => ({ operator: { provider: 'fictional', label: 'Fictional', model: 'fictional/model', chatAvailable: true }, legacyKeyStored: false }) }));
vi.mock('../core/ai-provider-snapshot', () => ({ operatorChatAvailable: () => true }));
vi.mock('../core/ai-workspace', () => ({ loadAiGovernance: async () => ({ access: { allowed: false, reason: 'no_grant' } }) }));
vi.mock('../core/control-domains', () => ({ agentStatuses: async () => [
  { id: 'detectors', kind: 'deterministic', active: true, reasonKey: 'detectorsOn' }, { id: 'sweep', kind: 'deterministic', active: true, reasonKey: 'sweepOn' },
  { id: 'actions', kind: 'deterministic', active: true, reasonKey: 'actionsOn' }, { id: 'autonomy', kind: 'deterministic', active: false, reasonKey: 'autonomyByDesign', offByDesign: true }] }));
vi.mock('../core/teras-chats', () => ({ readChatRetention: async () => ({ keepDays: 30, version: null, changedAt: null }) }));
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

import { AiSettingsScreen } from '../app/control-tower/agents/screen';
import type { WorkerRow } from '../core/agent-registry/views';

const FICTION = 'real components; fictional data owners; no authenticated server journey';
const session = { tenantId: 'fictional', userId: 'fictional', roles: ['hr_admin'] } as never;
const wrap = (node: React.ReactNode) => render(<NextIntlClientProvider locale="en" messages={enWithAiCentre as never} timeZone="Asia/Kuala_Lumpur">{node}</NextIntlClientProvider>);
afterEach(cleanup);

function worker(id: string, overrides: Partial<WorkerRow>): WorkerRow {
  return { id, label: id, family: 'chaser', trigger: { kind: 'schedule', detail: 'fixture' }, readScope: [], effect: 'notify', authority: { kind: 'tenant_switch', actsAs: 'agent_principal' }, owners: [],
    switch: { on: false, owner: 'tenant_setting', detail: 'off' }, stopped: false, stopHonoured: true, stopPending: null, gate: { run: false, reasons: ['switched_off'] },
    lastRunAt: null, metrics: { measured: false, acceptanceRate: null, reversalRate: null, decided: 0, reason: 'fixture' }, mandates: null, ...overrides } as WorkerRow;
}
const ROWS: WorkerRow[] = [
  worker('approver_recommendation', { family: 'explainer', trigger: { kind: 'request', detail: 'fixture' }, effect: 'none', authority: { kind: 'tenant_switch', actsAs: 'requester' },
    switch: { on: true, owner: 'worker_control', detail: 'on' }, gate: { run: true, reasons: [] }, lastRunAt: new Date('2026-11-02T02:15:00Z'),
    metrics: { measured: true, acceptanceRate: 0.82, reversalRate: 0.04, decided: 50, reason: null } }),
  worker('explainers', { family: 'explainer', trigger: { kind: 'request', detail: 'fixture' }, effect: 'none', authority: { kind: 'tenant_switch', actsAs: 'requester' },
    switch: { on: false, owner: 'worker_control', detail: 'off' } }),
  worker('claims_triage', { family: 'watcher' }),
  worker('payroll_anomaly_narrator', { family: 'explainer', trigger: { kind: 'request', detail: 'fixture' }, effect: 'none', switch: { on: true, owner: 'ai_provider', detail: 'on' }, gate: { run: true, reasons: [] }, stopHonoured: false, stopPending: 'fixture' }),
  worker('daily_digest', { family: 'preparer', effect: 'prepare', authority: { kind: 'mandate', jobType: 'daily_digest' } as never, switch: { on: true, owner: 'job_type', detail: 'on' }, gate: { run: true, reasons: [] }, mandates: { active: 3, total: 4 } }),
];

describe('AI centre step 5, rendered per role', () => {
  it('company HR administrator: the technical list without the registry or a worker switch', async () => {
    Object.assign(state, { admin: true, group: false });
    const view = wrap(await AiSettingsScreen({ session, searchParams: Promise.resolve({ show: 'list' }) }));
    expect(view.container.querySelector('#ai-registry')).toBeNull();
    expect(view.container.querySelector('[data-worker-switch], input[name="worker"]')).toBeNull();
    expect(view.container.querySelector('#ai-built-in')).not.toBeNull();
    expect(view.container.querySelector('#ai-provider')).toBeNull();
    await captureAiReviewScreenshots(aiReviewDomHtml(view.container), 'en', 'ai-centre-step5-company-admin-workers', FICTION, 'atelier');
  }, 120000);

  it('company HR administrator: a worker switch posted anyway is refused, beside the error banner', async () => {
    Object.assign(state, { admin: true, group: false });
    const refusal = enWithAiCentre.aiCentre.registry.switchRefused;
    // The action redirects a refused post here with the translated refusal (test/ai-centre-worker-switch-action.test.ts).
    const view = wrap(await AiSettingsScreen({ session, searchParams: Promise.resolve({ show: 'list', refused: refusal }) }));
    expect(screen.getByText(refusal)).toBeInTheDocument();
    expect(view.container.querySelector('#ai-registry')).toBeNull();
    expect(view.container.querySelector('[data-worker-switch]')).toBeNull();
    await captureAiReviewScreenshots(aiReviewDomHtml(view.container), 'en', 'ai-centre-step5-company-admin-switch-refused', FICTION, 'atelier');
  }, 120000);

  it('group administrator: the registry, a worker detail and the outcome summary', async () => {
    Object.assign(state, { admin: true, group: true });
    Object.assign(state, { workers: ROWS,
      summary: { tenantId: 'fictional', since: null, records: 128, byWorker: [], byFamily: { watcher: 40, chaser: 30, preparer: 18, decider: 0, explainer: 40 }, mandates: [] },
      detail: { worker: ROWS[3], recentRuns: [{ at: new Date('2026-11-02T00:30:00Z'), runId: 'r1', outcomeKind: 'prepared', humanInvolvement: 'none', decision: null, mandateId: 'm1' }],
        mandates: [{ id: 'm1', grantorUserId: 'u', grantorPersonId: 'p', agentIdentity: 'agent.daily_digest', state: 'active', validUntil: new Date('2027-01-31T00:00:00Z'), revokedBy: null, version: 1 }] } });
    const view = wrap(await AiSettingsScreen({ session, searchParams: Promise.resolve({ show: 'list', worker: 'daily_digest' }) }));
    const copy = enWithAiCentre.aiCentre.registry;
    const registry = view.container.querySelector('#ai-registry') as HTMLElement;
    expect(within(registry).getByText(copy.workers.approver_recommendation)).toBeInTheDocument();
    expect(within(registry).getByText('82% accepted')).toBeInTheDocument();
    expect(within(registry).getAllByText(copy.notMeasured.replace('{count}', '0')).length).toBeGreaterThan(0);
    expect(within(registry).queryByText('0% accepted')).toBeNull();
    // Only the two registry-controlled workers are switched here, each with one form posting its own worker id
    // and the opposite state; every other worker links to where its switch lives.
    const forms = [...registry.querySelectorAll('form')];
    expect(forms.map(form => form.getAttribute('data-worker-switch'))).toEqual(['approver_recommendation', 'explainers']);
    expect(forms.map(form => [(form.querySelector('input[name="worker"]') as HTMLInputElement).value, (form.querySelector('input[name="enabled"]') as HTMLInputElement).value]))
      .toEqual([['approver_recommendation', 'false'], ['explainers', 'true']]);
    expect(registry.querySelectorAll('button')).toHaveLength(2);
    expect(within(registry).getByRole('button', { name: `${copy.turnOff} · ${copy.workers.approver_recommendation}` })).toBeInTheDocument();
    expect(within(registry).getByRole('button', { name: `${copy.turnOn} · ${copy.workers.explainers}` })).toBeInTheDocument();
    expect(registry.querySelector('#worker-approver_recommendation')).toHaveTextContent(copy.switchOwner.worker_control);
    for (const id of ['claims_triage', 'payroll_anomaly_narrator', 'daily_digest']) expect(registry.querySelector(`#worker-${id} form`), id).toBeNull();
    expect(within(registry).getByText(copy.stopPending)).toBeInTheDocument();
    expect(view.container.querySelector('#worker-detail')).toHaveTextContent(copy.mandateState.active);
    expect(view.container.querySelector('#ai-outcomes')).toHaveTextContent('128');
    await captureAiReviewScreenshots(aiReviewDomHtml(view.container), 'en', 'ai-centre-step5-group-admin-workers', FICTION, 'atelier');
  }, 120000);
});
