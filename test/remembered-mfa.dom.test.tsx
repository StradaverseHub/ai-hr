import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import editorial from '../messages/login-editorial/en.json';
import { rememberedMfaCopy } from '../lib/remembered-mfa-copy';
import { RememberedMfaForm } from '../app/admin/settings/login/remembered-mfa-form';
import { InternalAuthForm } from '../app/login/internal-form';
vi.mock('../app/i18n-actions', () => ({ setLocale: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('next/image', () => ({ default: ({ unoptimized: _u, ...props }: Record<string, unknown>) => <img {...props}/> }));
const saved = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ status: 'saved', revision: 1 })));
vi.mock('../app/admin/settings/login/remembered-mfa-actions', () => ({ saveRememberedMfaAction: (...args: unknown[]) => saved(...args) }));
const wrap = (child: React.ReactNode) => render(<NextIntlClientProvider locale="en" messages={en}>{child}</NextIntlClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); saved.mockClear(); });
const copy = rememberedMfaCopy('en');
describe('remembered MFA controls', () => {
  it('saves an administrator interval with its concurrency revision', async () => {
    const user = userEvent.setup(); wrap(<RememberedMfaForm policy={{ enabled: true, rememberDays: 30 }} revision={0}/>);
    const days = screen.getByRole('spinbutton', { name: copy.days });
    expect(days).toHaveAttribute('min', '1'); expect(days).toHaveAttribute('max', '90');
    await user.clear(days); await user.type(days, '7'); await user.click(screen.getByRole('button', { name: copy.save }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(copy.saved));
    const form = (saved.mock.calls[0] as unknown as [unknown, FormData])[1];
    expect(form.get('rememberDays')).toBe('7'); expect(form.get('revision')).toBe('0'); expect(form.get('enabled')).toBe('on');
    expect(days).toHaveValue(7);
    await user.click(screen.getByRole('button', { name: copy.save }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(2));
    const again = (saved.mock.calls[1] as unknown as [unknown, FormData])[1];
    expect(again.get('rememberDays')).toBe('7'); expect(again.get('revision')).toBe('1');
  });
  it('switches remembering off without losing the days, and back on restores them', async () => {
    const user = userEvent.setup(); wrap(<RememberedMfaForm policy={{ enabled: true, rememberDays: 45 }} revision={2}/>);
    const toggle = screen.getByRole('switch', { name: new RegExp(copy.enabled) }), days = screen.getByRole('spinbutton', { name: copy.days });
    expect(toggle).toBeChecked(); expect(screen.queryByText(copy.offHelp)).toBeNull();
    await user.click(toggle);
    expect(toggle).not.toBeChecked(); expect(days).toBeDisabled(); expect(days).toHaveValue(45);
    expect(screen.getByText(copy.offHelp)).toBeVisible();
    await user.click(screen.getByRole('button', { name: copy.save }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    const off = (saved.mock.calls[0] as unknown as [unknown, FormData])[1];
    expect(off.get('enabled')).toBeNull(); expect(off.getAll('rememberDays')).toEqual(['45']); expect(off.get('revision')).toBe('2');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(copy.saved));
    expect(toggle).not.toBeChecked(); expect(days).toBeDisabled(); expect(days).toHaveValue(45);
    await user.click(toggle);
    expect(toggle).toBeChecked(); expect(days).toBeEnabled(); expect(days).toHaveValue(45);
  });
  it('renders a saved off policy greyed out with its kept days', () => {
    wrap(<RememberedMfaForm policy={{ enabled: false, rememberDays: 90 }} revision={5}/>);
    expect(screen.getByRole('switch', { name: new RegExp(copy.enabled) })).not.toBeChecked();
    const days = screen.getByRole('spinbutton', { name: copy.days }); expect(days).toBeDisabled(); expect(days).toHaveValue(90);
  });
  it('offers remembering only after a server MFA challenge and sends opt-in with the code', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ step: 'mfa', challenge: 'c'.repeat(43), rememberDays: 7 }))
      .mockResolvedValueOnce(Response.json({ error: 'invalidCode' }, { status: 400 }));
    // Board 9a318f96: Continue first checks the Organization Code (its own route); sign-in replies stay in order.
    const organizationCheck = vi.fn(async () => Response.json({ known: true }));
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => String(input) === '/login/api/organization' ? organizationCheck() : fetcher(input, init));
    const user = userEvent.setup(); wrap(<InternalAuthForm organization="alpha"/>);
    expect(screen.queryByRole('checkbox', { name: copy.rememberWeb.replace('{days}', '7') })).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: editorial.continueLabel }));
    await user.type(await screen.findByLabelText(en.internalAuth.username), 'employee');
    await user.type(screen.getByLabelText(en.internalAuth.password), 'Private test password');
    await user.click(screen.getByRole('button', { name: en.internalAuth.signIn }));
    const choice = await screen.findByRole('checkbox', { name: copy.rememberWeb.replace('{days}', '7') });
    expect(choice).not.toBeChecked(); await user.click(choice);
    await user.type(screen.getByLabelText(en.internalAuth.codeOrRecovery), '123456');
    await user.click(screen.getByRole('button', { name: en.internalAuth.continue }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(organizationCheck).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][0]).toBe('/login/api/login');
    expect(fetcher.mock.calls[1][0]).toBe('/login/api/mfa');
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toMatchObject({ code: '123456', rememberDevice: 'on' });
  });
});
