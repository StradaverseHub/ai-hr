/** AI-native S8 (ADR-0023 addendum, 14 December 2026): AI HR's one provider account serves every company, so no screen asks
 * for a key. Owner, 27 December 2026: the Provider page is one heading in the full technical list of AI settings. It says the
 * AI is provided by AI HR (or plainly that AI is unavailable) and what each feature sends, to group administrators only, as
 * the page did. Rendered from the real list with the real message catalogues; the reads are fixtures. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { createFormatter, createTranslator } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import viMessages from '../messages/vi.json';
import th from '../messages/th.json';
import ta from '../messages/ta.json';
import type { AiConfigView } from '../core/ai-config';
import { withAiCentre } from './helpers/ai-centre-messages';
import { typedCatalogues } from './helpers/message-catalogues';

const catalogues = typedCatalogues({ en, ms, zh, vi: viMessages, th, ta });
type Locale = keyof typeof catalogues;
const state = vi.hoisted(() => ({ locale: 'en' as string, view: null as unknown, group: true, read: vi.fn() }));
const messagesOf = (locale: string) => withAiCentre(locale, catalogues[locale as Locale] as Record<string, unknown>);
vi.mock('server-only', () => ({}));
vi.mock('next/link', () => ({ default: ({ children, ...props }: any) => <a {...props}>{children}</a> }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: any) => createTranslator({ locale: state.locale, messages: messagesOf(state.locale) as never, namespace }),
  getFormatter: async () => createFormatter({ locale: state.locale, timeZone: 'Asia/Kuala_Lumpur' }),
}));
vi.mock('../lib/authz', () => ({ isAdmin: () => true, isGroupAdmin: () => state.group }));
vi.mock('../core/ai-config', () => ({ getAiConfigView: async (session: unknown) => { state.read(session); if (state.view === null) throw Error('PRIVATE secret SQL/provider cause'); return state.view; } }));
vi.mock('../core/ai-provider-snapshot', () => ({ operatorChatAvailable: () => true }));
vi.mock('../core/agent-registry/views', () => ({ listWorkers: async () => { throw Error('not part of this test'); }, workerDetail: vi.fn() }));
vi.mock('../core/agent-registry/export', () => ({ outcomeSummary: async () => null }));
vi.mock('../core/ai-inventory', () => ({ aiInventoryView: async () => { throw Error('not part of this test'); } }));
vi.mock('../core/ai-workspace', () => ({ loadAiGovernance: async () => ({ access: { allowed: false, reason: 'no_grant' } }) }));
vi.mock('../core/control-domains', () => ({ agentStatuses: async () => null }));
vi.mock('../core/entitlements', () => ({ isModuleEnabledOrFalse: () => false }));
vi.mock('../components/assistant/module-agent-review', () => ({ ModuleAgentReview: () => null }));
vi.mock('../components/assistant/module-specialist-review', () => ({ ModuleSpecialistReview: () => null }));
vi.mock('../components/assistant/module-plan', () => ({ HumanPlannerEvaluation: () => null }));
vi.mock('../app/control-tower/agents/centre-controls', () => ({ AiCentreFunctions: async () => null }));
vi.mock('../app/control-tower/agents/inventory-section', () => ({ AiInventorySection: async () => null }));
vi.mock('../app/control-tower/agents/worker-registry', () => ({ WorkerRegistry: () => null }));
import { ListPart } from '../app/control-tower/agents/list-part';
import { settingsWords, type PartInput } from '../app/control-tower/agents/parts';

const available: AiConfigView = { operator: { provider: 'openrouter', label: 'OpenRouter', model: 'fictional/operator-model', chatAvailable: true }, legacyKeyStored: false };
const unavailable: AiConfigView = { operator: null, legacyKeyStored: false };
const session = { tenantId: 'fixture-tenant', userId: 'fixture-user', personId: null, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] };
async function show(view: AiConfigView | null, locale: Locale = 'en') {
  state.locale = locale; state.view = view;
  const { container } = render(await ListPart({ session, view: {}, search: { show: 'list' }, words: await settingsWords() } as unknown as PartInput));
  return container.querySelector('details#ai-provider') as HTMLElement;
}
const noKeyField = (part: HTMLElement) => {
  expect(part.querySelectorAll('form, input, textarea, select, button')).toHaveLength(0);
  expect(part.textContent).not.toMatch(/•|last4|sk-/);
};
afterEach(() => { cleanup(); state.read.mockReset(); state.group = true; });

describe('AI settings › full technical list › AI provider and data', () => {
  it('says the AI is provided by AI HR and has no key field', async () => {
    const part = await show(available);
    noKeyField(part);
    expect(part.querySelector('summary')!.textContent).toBe('AI provider and data · Provided by AI HR');
    expect(within(part).getByText('AI in AI Centre is provided by AI HR. Your organization does not need its own AI provider account or API key.')).toBeTruthy();
    expect(within(part).queryByText(/no longer used/)).toBeNull();
    expect(state.read).toHaveBeenCalledExactlyOnceWith(session);
  });

  it('says plainly that AI is unavailable when AI HR has not set up the account, still with no key field', async () => {
    const part = await show(unavailable);
    noKeyField(part);
    expect(within(part).getByText('AI is not available right now. AI HR has not finished setting up the AI service, so AI features stay off and nothing is sent to an AI provider.')).toBeTruthy();
    expect(part.textContent).not.toContain('Provided by AI HR');
  });

  it('tells the administrator that a key saved earlier is no longer used, without showing any of it', async () => {
    const part = await show({ ...available, legacyKeyStored: true });
    noKeyField(part);
    expect(within(part).getByText('An API key your organization saved earlier is no longer used for any AI request.')).toBeTruthy();
  });

  it('is read and shown for a group administrator only, and a failed read leaves it out without its cause', async () => {
    state.group = false;
    expect(await show(available)).toBeNull();
    expect(state.read).not.toHaveBeenCalled();
    cleanup(); state.group = true;
    expect(await show(null)).toBeNull();
    expect(state.read).toHaveBeenCalledOnce();
    expect(document.body.textContent).not.toMatch(/PRIVATE|SQL/);
    expect(screen.getByRole('heading', { level: 2, name: 'Full technical list' })).toBeTruthy();
  });

  it.each(Object.keys(catalogues) as Locale[])('says who provides the AI and what is sent, in %s', async locale => {
    const part = await show(available, locale), copy = catalogues[locale].admin.ai;
    noKeyField(part);
    for (const text of [copy.subtitle, copy.privacyNote]) expect(within(part).getByText(text)).toBeTruthy();
    expect(part.querySelector('summary')!.textContent).toContain(copy.providedBy);
    expect(copy.subtitle).toContain('AI HR');
    expect(copy.subtitle).toContain('AI Centre');
    expect(JSON.stringify(copy)).not.toContain('Noveri');
  });

  // The note covers every AI feature (owner, 28 October 2026). It must not promise that names are removed: the masking helper
  // (`redactPII`, lib/ai/index.ts) hides only emails, IC numbers and phone numbers, and several features send names or images.
  it('states what is sent without promising that names are removed', () => {
    const note = en.admin.ai.privacyNote;
    expect(note).toContain('names');
    expect(note).toContain('none mask names');
    expect(note).not.toMatch(/no names/i);
    expect(note).not.toContain('Draft with AI');
    expect(note).toContain('the AI provider used by AI HR');
    expect(note).not.toContain('your chosen provider');
  });
});
