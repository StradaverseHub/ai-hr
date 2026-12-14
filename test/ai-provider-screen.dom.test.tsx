/** AI-native S8 (ADR-0023 addendum, 14 December 2026): AI Centre › Provider asks for no key. It says the AI is
 * provided by AI HR (or plainly that AI is unavailable) and links to the company's own controls. Rendered from the
 * real server component with the real message catalogues; only the session and the configuration read are fixtures. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import viMessages from '../messages/vi.json';
import th from '../messages/th.json';
import ta from '../messages/ta.json';
import type { AiConfigView } from '../core/ai-config';
import { typedCatalogues } from './helpers/message-catalogues';

const catalogues = typedCatalogues({ en, ms, zh, vi: viMessages, th, ta });
const state = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'ms' | 'zh' | 'vi' | 'th' | 'ta',
  view: null as unknown,
  read: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/link', () => ({ default: ({ children, ...props }: any) => <a {...props}>{children}</a> }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: any) => createTranslator({ locale: state.locale, messages: catalogues[state.locale], namespace }),
  getLocale: async () => state.locale,
}));
vi.mock('../lib/authz', () => ({ requireAdmin: async () => ({ tenantId: 'fixture-tenant', userId: 'fixture-user', personId: null, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] }) }));
vi.mock('../core/ai-config', () => ({ getAiConfigView: async (session: unknown) => { state.read(session); return state.view; } }));
import { AiProviderScreen } from '../app/admin/ai/provider-screen';

const available: AiConfigView = { operator: { provider: 'openrouter', label: 'OpenRouter', model: 'fictional/operator-model', chatAvailable: true }, legacyKeyStored: false };
/** A direct provider account AI HR has not attested: every other AI feature runs, the AI Centre chat cannot. */
const chatOff: AiConfigView = { operator: { provider: 'anthropic', label: 'Anthropic (Claude)', model: 'fictional-operator-model', chatAvailable: false }, legacyKeyStored: false };
const unavailable: AiConfigView = { operator: null, legacyKeyStored: false };
async function show(view: AiConfigView, locale: typeof state.locale = 'en') {
  state.locale = locale; state.view = view;
  return render(await AiProviderScreen({ searchParams: Promise.resolve({}) }));
}
const noKeyField = (container: HTMLElement) => {
  expect(container.querySelectorAll('form, input, textarea, select, button')).toHaveLength(0);
  expect(screen.queryByLabelText(/key/i)).toBeNull();
  expect(screen.queryByPlaceholderText(/key/i)).toBeNull();
};
afterEach(() => { cleanup(); state.read.mockReset(); });

describe('AI Centre › Provider after S8', () => {
  it('says the AI is provided by AI HR, names the model, and renders no key field', async () => {
    const { container } = await show(available);
    noKeyField(container);
    expect(screen.getByText('AI in AI Centre is provided by AI HR. Your organization does not need its own AI provider account or API key.')).toBeTruthy();
    expect(screen.getByText('Provided by AI HR')).toBeTruthy();
    expect(screen.getByText('Current model: fictional/operator-model (OpenRouter)')).toBeTruthy();
    expect(container.querySelector('[data-ai-provider-status]')?.getAttribute('data-ai-provider-status')).toBe('available');
    expect(screen.queryByText(/no longer used/)).toBeNull();
    expect(container.querySelector('[data-ai-chat-status]')).toBeNull();
    expect(state.read).toHaveBeenCalledOnce();
    expect(state.read.mock.calls[0][0]).toMatchObject({ tenantId: 'fixture-tenant', userId: 'fixture-user' });
  });

  it('says plainly that AI HR has not turned on the chat when its account cannot run it, while the account still serves', async () => {
    const { container } = await show(chatOff);
    noKeyField(container);
    expect(screen.getByText('Provided by AI HR')).toBeTruthy();
    const notice = container.querySelector<HTMLElement>('[data-ai-chat-status]')!;
    expect(notice.getAttribute('data-ai-chat-status')).toBe('off');
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toBe('AI HR has not turned on the AI Centre chat for this installation yet, so the chat does not run. Other AI features work as usual.');
    expect(notice.textContent).not.toMatch(/administrator/i);
  });

  it('keeps the company’s own controls one step away', async () => {
    await show(available);
    const controls = screen.getByRole('heading', { name: 'Your company’s controls' }).parentElement!;
    expect(within(controls).getByRole('link', { name: 'AI features and switches' }).getAttribute('href')).toBe('/control-tower/agents/features');
    expect(within(controls).getByRole('link', { name: 'Allowances' }).getAttribute('href')).toBe('/control-tower/agents/allowances');
    expect(within(controls).getByText(/monthly spending limit/)).toBeTruthy();
  });

  it('says plainly that AI is unavailable when AI HR has not set up the account, still with no key field', async () => {
    const { container } = await show(unavailable);
    noKeyField(container);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('AI is not available right now. AI HR has not finished setting up the AI service, so AI features stay off and nothing is sent to an AI provider.');
    expect(status.getAttribute('data-ai-provider-status')).toBe('unavailable');
    expect(screen.queryByText('Provided by AI HR')).toBeNull();
    expect(screen.queryByText(/Current model/)).toBeNull();
  });

  it('tells the administrator that a key saved earlier is no longer used, without showing any of it', async () => {
    const { container } = await show({ ...available, legacyKeyStored: true });
    noKeyField(container);
    expect(screen.getByText('An API key your organization saved earlier is no longer used for any AI request.')).toBeTruthy();
    expect(container.textContent).not.toMatch(/•|last4|sk-/);
  });

  it.each(Object.keys(catalogues) as (keyof typeof catalogues)[])('renders no key field and the AI HR copy in %s', async locale => {
    const { container } = await show(available, locale);
    noKeyField(container);
    const copy = catalogues[locale].admin.ai;
    expect(screen.getByText(copy.providedBy)).toBeTruthy();
    expect(screen.getByText(copy.subtitle)).toBeTruthy();
    expect(screen.getByText(copy.privacyNote)).toBeTruthy();
    cleanup();
    await show(chatOff, locale);
    expect(screen.getByText(copy.chatOff)).toBeTruthy();
    expect(copy.chatOff).toContain('AI HR');
    expect(copy.subtitle).toContain('AI HR');
    expect(copy.subtitle).toContain('AI Centre');
    expect(JSON.stringify(copy)).not.toContain('Noveri');
  });
});
