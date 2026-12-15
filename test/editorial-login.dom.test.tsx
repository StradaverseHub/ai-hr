import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { InternalAuthForm } from '../app/login/internal-form';
import { loginStoryAt, loginSwirlPoint, LOGIN_STORY } from '../lib/login-story';
import enBase from '../messages/en.json';
import enEditorial from '../messages/login-editorial/en.json';
const en = { ...enBase, loginEditorial: enEditorial };
import msBase from '../messages/ms.json';
import msEditorial from '../messages/login-editorial/ms.json';
const ms = { ...msBase, loginEditorial: msEditorial };
import zhBase from '../messages/zh.json';
import zhEditorial from '../messages/login-editorial/zh.json';
const zh = { ...zhBase, loginEditorial: zhEditorial };
import taBase from '../messages/ta.json';
import taEditorial from '../messages/login-editorial/ta.json';
const ta = { ...taBase, loginEditorial: taEditorial };
import thBase from '../messages/th.json';
import thEditorial from '../messages/login-editorial/th.json';
const th = { ...thBase, loginEditorial: thEditorial };
import viCopyBase from '../messages/vi.json';
import viCopyEditorial from '../messages/login-editorial/vi.json';
const viCopy = { ...viCopyBase, loginEditorial: viCopyEditorial };
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('next/image', () => ({ default: ({ unoptimized: _unoptimized, ...props }: Record<string, unknown>) => <img {...props}/> }));
vi.mock('../app/i18n-actions', () => ({ setLocale: vi.fn() }));
const fetcher = vi.fn<typeof fetch>();
const availability = vi.fn<typeof fetch>();
// Board 9a318f96: the Organization Code step's check (/login/api/organization) is its own port here.
const organizationCheck = vi.fn<typeof fetch>(async () => Response.json({ known: true }));
function mount(organization = '') {
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).startsWith('/login/entra/options?') ? availability(input, init) : String(input) === '/login/api/organization' ? organizationCheck(input, init) : fetcher(input, init));
  return render(<NextIntlClientProvider locale="en" messages={enBase}><InternalAuthForm organization={organization} returnTo="/me"/></NextIntlClientProvider>);
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); fetcher.mockReset(); availability.mockReset(); organizationCheck.mockClear(); });
describe('Editorial workspace entrance', () => {
  it('checks only the Organization Code (no identity lookup) before exposing credentials (board 9a318f96)', async () => {
    mount(); const user = userEvent.setup();
    expect(screen.queryByLabelText(en.internalAuth.password)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.internalAuth.microsoft })).not.toBeInTheDocument();
    const next = screen.getByRole('button', { name: en.loginEditorial.continueLabel });
    expect(next).toBeDisabled();
    await user.type(screen.getByLabelText(en.loginEditorial.workspaceLabel), '   ');
    expect(next).toBeDisabled();
    await user.clear(screen.getByLabelText(en.loginEditorial.workspaceLabel));
    await user.type(screen.getByLabelText(en.loginEditorial.workspaceLabel), '  customer-a  ');
    expect(availability).not.toHaveBeenCalled();expect(organizationCheck).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(await screen.findByLabelText(en.internalAuth.password)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: en.loginEditorial.accountTitle })).toHaveFocus();
    expect(screen.getByText('customer-a')).toBeInTheDocument();
    expect(organizationCheck).toHaveBeenCalledOnce();
    expect(JSON.parse(String(organizationCheck.mock.calls[0][1]?.body))).toEqual({ organization: 'customer-a' });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('says a wrong Organization Code before a username is typed, and a failed check never blocks sign-in (board 9a318f96)', async () => {
    organizationCheck.mockImplementationOnce(async () => Response.json({ known: false }));
    mount('no-such-code'); const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: en.loginEditorial.continueLabel }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.internalAuth.errors.organizationUnknown);
    expect(screen.queryByLabelText(en.internalAuth.password)).toBeNull();
    expect(screen.getByLabelText(en.loginEditorial.workspaceLabel)).toHaveAttribute('aria-invalid', 'true');
    organizationCheck.mockImplementationOnce(async () => Response.json({ error: 'rateLimited' }, { status: 429 }));
    await user.click(screen.getByRole('button', { name: en.loginEditorial.continueLabel }));
    expect(await screen.findByText(en.internalAuth.errors.rateLimited)).toBeInTheDocument();
    organizationCheck.mockImplementationOnce(async () => { throw new TypeError('offline'); });
    await user.click(screen.getByRole('button', { name: en.loginEditorial.continueLabel }));
    expect(await screen.findByLabelText(en.internalAuth.password)).toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('changing workspace removes old credentials and binds both sign-in methods to the new workspace', async () => {
    availability.mockImplementation(async input => Response.json({ microsoft: String(input).endsWith('organization=customer-b') }));
    mount('customer-a'); const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: en.loginEditorial.continueLabel }));
    await user.type(await screen.findByLabelText(en.internalAuth.username), 'first-user');
    await user.type(screen.getByLabelText(en.internalAuth.password), 'Private first password');
    await user.click(screen.getByRole('button', { name: en.loginEditorial.changeOrganization }));
    expect(screen.getByLabelText(en.loginEditorial.workspaceLabel)).toHaveFocus();
    await user.clear(screen.getByLabelText(en.loginEditorial.workspaceLabel));
    await user.type(screen.getByLabelText(en.loginEditorial.workspaceLabel), 'customer-b');
    await user.click(screen.getByRole('button', { name: en.loginEditorial.continueLabel }));
    expect(await screen.findByLabelText(en.internalAuth.password)).toHaveValue('');
    expect(screen.getByLabelText(en.internalAuth.username)).toHaveValue('');
    const microsoft = (await screen.findByRole('button', { name: en.internalAuth.microsoft })).closest('form')!;
    expect(availability).toHaveBeenLastCalledWith('/login/entra/options?organization=customer-b', expect.objectContaining({ credentials: 'omit' }));
    expect(Object.fromEntries(new FormData(microsoft))).toEqual({ organization: 'customer-b', returnTo: '/me' });
    fetcher.mockResolvedValue(Response.json({ error: 'invalidLogin' }, { status: 401 }));
    await user.type(screen.getByLabelText(en.internalAuth.username), 'second-user');
    await user.type(screen.getByLabelText(en.internalAuth.password), 'Private second password');
    await user.click(screen.getByRole('button', { name: en.internalAuth.signIn }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    expect(fetcher.mock.calls[0][0]).toBe('/login/api/login');
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ organization: 'customer-b', username: 'second-user', password: 'Private second password' });
    expect(screen.getByRole('alert')).toHaveTextContent(en.internalAuth.errors.invalidLogin);
  });
  it('cannot advance an all-whitespace workspace through a programmatic submit', () => {
    mount('  '); fireEvent.submit(screen.getByLabelText(en.loginEditorial.workspaceLabel).closest('form')!);
    expect(screen.queryByLabelText(en.internalAuth.password)).toBeNull(); expect(fetcher).not.toHaveBeenCalled();
  });
  it('provides the complete presentation vocabulary, without changing authentication copy, in all six languages', () => {
    const keys = (value: Record<string, unknown>): string[] => Object.entries(value).flatMap(([key, v]) => typeof v === 'object' && v ? keys(v as Record<string, unknown>).map(nested => `${key}.${nested}`) : [key]).sort();
    for (const messages of [ms, zh, ta, th, viCopy]) expect(keys(messages.loginEditorial)).toEqual(keys(en.loginEditorial));
  });
});
describe('AI centre to Interfaces vortex', () => {
  it('shows a brief introduction, then gives most of the running time to the clockwork', () => {
    expect(LOGIN_STORY.intro).toBeLessThanOrEqual(3000);
    expect(loginStoryAt(0)).toMatchObject({ clock: false, swirl: 0, finished: false });
    expect(loginStoryAt(LOGIN_STORY.intro)).toMatchObject({ clock: true, swirl: 0, active: 'interfaces' });
    expect(loginStoryAt(LOGIN_STORY.intro + LOGIN_STORY.swirl)).toMatchObject({ clock: true, swirl: 1 });
    expect(loginStoryAt(LOGIN_STORY.end)).toMatchObject({ finished: true });
  });
  it('preserves the initial UI rectangle and sends every corner into the actual interface sink', () => {
    expect(loginSwirlPoint(0, 0, 0, [380, 170])).toMatchObject({ x: 23, y: 7 });
    expect(loginSwirlPoint(1, 1, 0, [380, 170])).toMatchObject({ x: 827, y: 519 });
    for (const sink of [[380, 170], [450, 300]] as const) for (const [u, v] of [[0, 0], [0, 1], [1, 0], [1, 1], [.5, .5]]) {
      expect(loginSwirlPoint(u, v, 1, sink)).toMatchObject({ x: sink[0], y: sink[1] });
    }
  });
});
