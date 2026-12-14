/** AI-native S8 review: when AI HR's provider account cannot run the AI Centre chat (a direct provider AI HR has not
 * attested for zero retention and no training), no screen may call the chat "on", and the chat's own refusal must not
 * send customers to an administrator who can do nothing about it. Rendered with the real message catalogues. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import viMessages from '../messages/vi.json';
import th from '../messages/th.json';
import ta from '../messages/ta.json';
import { withAiCentre } from './helpers/ai-centre-messages';

vi.mock('next/link', () => ({ default: ({ children, ...props }: any) => <a {...props}>{children}</a> }));
vi.mock('../app/control-tower/agents/actions', () => ({ setAiFeatureAction: vi.fn() }));
import { WorkerRegistry } from '../app/control-tower/agents/worker-registry';

type Catalogue = typeof en & { aiCentre: { registry: Record<string, string>; conversation: { errors: Record<string, string> } } };
const catalogues = Object.fromEntries(Object.entries({ en, ms, zh, vi: viMessages, th, ta })
  .map(([locale, base]) => [locale, withAiCentre(locale, base as never) as Catalogue])) as Record<'en' | 'ms' | 'zh' | 'vi' | 'th' | 'ta', Catalogue>;

const conversationRow = (on: boolean) => ({
  // As core/agent-registry/workers.ts declares the conversation worker.
  id: 'conversation', label: 'Conversation', family: 'preparer', trigger: { kind: 'request', detail: 'fixture' }, readScope: [], effect: 'prepare',
  authority: { kind: 'tenant_switch', actsAs: 'requester' }, owners: [], switch: { on, owner: 'worker_control', detail: on ? 'on' : 'off' },
  stopped: false, stopHonoured: true, stopPending: null, gate: { run: on, reasons: on ? [] : ['switched_off'] }, lastRunAt: null,
  metrics: { measured: false, acceptanceRate: null, reversalRate: null, decided: 0, reason: 'fixture' }, mandates: null,
}) as never;

function show(locale: keyof typeof catalogues, on: boolean, chatHeld: boolean) {
  return render(<NextIntlClientProvider locale={locale} messages={catalogues[locale] as never} timeZone="Asia/Kuala_Lumpur">
    <WorkerRegistry rows={[conversationRow(on)]} summary={null} detail={null} chatHeld={chatHeld} />
  </NextIntlClientProvider>);
}
afterEach(cleanup);

describe('AI Centre conversation switch when AI HR has not turned chat on', () => {
  it('does not say "On" while the chat cannot run, keeps the company switch, and explains it', () => {
    const { container } = show('en', true, true);
    const row = container.querySelector<HTMLElement>('#worker-conversation')!;
    const status = row.querySelector('[data-worker-status]');
    expect(status?.getAttribute('data-worker-status')).toBe('chat_held');
    expect(status?.textContent).toBe('Chat not turned on by AI HR');
    expect(within(row).queryByText('On')).toBeNull();
    expect(within(row).getByText(/AI HR has not turned on the AI Centre chat for this installation yet, so it does not run/)).toBeTruthy();
    // The company's own switch is still there and still posts its own change.
    const form = row.querySelector('form[data-worker-switch="conversation"]')!;
    expect(form.querySelector('input[name="enabled"]')).toHaveValue('false');
  });

  it('says the same when the company switch is off, and shows On again once chat can run', () => {
    const held = show('en', false, true);
    expect(held.container.querySelector('[data-worker-status]')?.textContent).toBe('Chat not turned on by AI HR');
    expect(screen.getByText(/Turning your switch on takes effect once AI HR turns chat on/)).toBeTruthy();
    cleanup();
    const running = show('en', true, false);
    expect(running.container.querySelector('[data-worker-status]')).toBeNull();
    expect(within(running.container.querySelector<HTMLElement>('#worker-conversation')!).getByText('On')).toBeTruthy();
  });

  it.each(Object.keys(catalogues) as (keyof typeof catalogues)[])('renders the held state in %s from its own catalogue', locale => {
    const { container } = show(locale, true, true);
    const registry = catalogues[locale].aiCentre.registry;
    expect(container.querySelector('[data-worker-status]')?.textContent).toBe(registry.chatHeld);
    expect(screen.getByText(registry.chatHeldOn)).toBeTruthy();
    expect(screen.queryByText(registry.on)).toBeNull();
  });

  it.each(Object.keys(catalogues) as (keyof typeof catalogues)[])('words the chat refusal in %s as AI HR’s setting, not an administrator’s', locale => {
    const errors = catalogues[locale].aiCentre.conversation.errors;
    for (const code of ['provider_not_compliant', 'not_configured']) {
      expect(errors[code], code).toContain('AI HR');
      expect(errors[code], code).not.toMatch(/Noveri/);
    }
    expect(catalogues.en.aiCentre.conversation.errors.provider_not_compliant).toBe('AI HR has not turned on the AI Centre chat for this installation yet.');
    expect(catalogues.en.aiCentre.conversation.errors.provider_not_compliant).not.toMatch(/administrator/i);
    expect(catalogues.en.aiCentre.conversation.errors.not_configured).not.toMatch(/administrator/i);
  });
});
