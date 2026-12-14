import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { InternalAuthForm } from '../app/login/internal-form';
import { REMEMBERED_WORKSPACE_KEY, forgetWorkspace, rememberedWorkspace, rememberWorkspace } from '../lib/internal-auth/remembered-workspace';
import enBase from '../messages/en.json';
import enEditorial from '../messages/login-editorial/en.json';
const en = { ...enBase, loginEditorial: enEditorial };
vi.mock('next/image', () => ({ default: ({ unoptimized: _unoptimized, ...props }: Record<string, unknown>) => <img {...props}/> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
const fetcher = vi.fn<typeof fetch>();
const availability = vi.fn<typeof fetch>();
const organizationCheck = vi.fn<typeof fetch>(async () => Response.json({ known: true }));
function mount(props: Parameters<typeof InternalAuthForm>[0] = {}) {
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).startsWith('/login/entra/options?') ? availability(input, init) : String(input) === '/login/api/organization' ? organizationCheck(input, init) : fetcher(input, init));
  return render(<NextIntlClientProvider locale="en" messages={enBase}><InternalAuthForm returnTo="/me" {...props}/></NextIntlClientProvider>);
}
const workspace = () => screen.getByLabelText(en.loginEditorial.workspaceLabel);
beforeEach(() => { window.localStorage.clear(); availability.mockImplementation(async () => Response.json({ microsoft: false })); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); fetcher.mockReset(); availability.mockReset(); organizationCheck.mockClear(); window.localStorage.clear(); });

describe('remembered login workspace', () => {
  it('starts empty when the browser has nothing remembered and the installation sets no default', async () => {
    mount();
    await waitFor(() => expect(workspace()).toBeEnabled());
    expect(workspace()).toHaveValue('');
  });

  it("opens straight on username and password with this browser's remembered code, without checking it again (board 9a318f96)", async () => {
    window.localStorage.setItem(REMEMBERED_WORKSPACE_KEY, 'fictional-co');
    mount({ organization: 'operator' });
    expect(await screen.findByLabelText(en.internalAuth.username)).toHaveValue('');
    expect(screen.getByText('fictional-co').closest('.login-workspace-context')).toHaveTextContent(`${en.loginEditorial.organizationLabel} fictional-co`);
    expect(screen.getByRole('button', { name: en.loginEditorial.changeOrganization })).toBeInTheDocument();
    expect(organizationCheck).not.toHaveBeenCalled();
  });

  it('keeps an explicit link workspace over the remembered one, on the Organization Code step', async () => {
    window.localStorage.setItem(REMEMBERED_WORKSPACE_KEY, 'fictional-co');
    mount({ organization: 'new-customer', organizationFromLink: true });
    await waitFor(() => expect(workspace()).toBeEnabled());
    expect(workspace()).toHaveValue('new-customer');
    expect(screen.queryByLabelText(en.internalAuth.username)).toBeNull();
  });

  it('ignores a malformed remembered value and falls back to the installation default', async () => {
    window.localStorage.setItem(REMEMBERED_WORKSPACE_KEY, '//other.test');
    mount({ organization: 'installation' });
    await waitFor(() => expect(workspace()).toBeEnabled());
    expect(workspace()).toHaveValue('installation');
  });

  it('still renders the form when browser storage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    expect(rememberedWorkspace()).toBe('');
    expect(() => rememberWorkspace('fictional-co')).not.toThrow();
    expect(() => forgetWorkspace()).not.toThrow();
    mount({ organization: 'installation' });
    await waitFor(() => expect(workspace()).toBeEnabled());
    expect(workspace()).toHaveValue('installation');
  });

  it('remembers the workspace (ticked by default) only after a successful sign-in, not after a refusal', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    fetcher.mockResolvedValueOnce(Response.json({ error: 'invalidLogin' }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ step: 'complete' }));
    mount(); const user = userEvent.setup();
    await waitFor(() => expect(workspace()).toBeEnabled());
    expect(screen.getByRole('checkbox', { name: en.loginEditorial.rememberCode })).toBeChecked();
    // Board 9a318f96 plan: the tickbox says only the code is kept, and to untick on a shared computer.
    expect(screen.getByRole('checkbox', { name: en.loginEditorial.rememberCode })).toHaveAccessibleDescription(en.loginEditorial.rememberNote);
    expect(screen.queryByRole('button', { name: en.loginEditorial.forgetCode })).toBeNull();
    await user.type(workspace(), ' Fictional-Co ');
    await user.keyboard('{Enter}');
    await user.type(await screen.findByLabelText(en.internalAuth.username), 'employee');
    await user.type(screen.getByLabelText(en.internalAuth.password), 'Wrong fixture password');
    await user.click(screen.getByRole('button', { name: en.internalAuth.signIn }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.internalAuth.errors.invalidLogin);
    expect(window.localStorage.getItem(REMEMBERED_WORKSPACE_KEY)).toBeNull();
    await user.clear(screen.getByLabelText(en.internalAuth.password));
    await user.type(screen.getByLabelText(en.internalAuth.password), 'Private fixture password');
    await user.click(screen.getByRole('button', { name: en.internalAuth.signIn }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/me'));
    expect(window.localStorage.getItem(REMEMBERED_WORKSPACE_KEY)).toBe('fictional-co');
    // Only the code is stored: never the username or the password.
    expect(JSON.stringify({ ...window.localStorage })).not.toMatch(/employee|fixture password/);
  });

  it('unticked: signing in saves nothing and removes a code saved earlier (board 9a318f96)', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    window.localStorage.setItem(REMEMBERED_WORKSPACE_KEY, 'old-co');
    fetcher.mockResolvedValueOnce(Response.json({ step: 'complete' }));
    mount(); const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: en.loginEditorial.changeOrganization }));
    expect(workspace()).toHaveValue('old-co');
    await user.click(screen.getByRole('checkbox', { name: en.loginEditorial.rememberCode }));
    await user.clear(workspace()); await user.type(workspace(), 'shared-kiosk');
    await user.keyboard('{Enter}');
    await user.type(await screen.findByLabelText(en.internalAuth.username), 'employee');
    await user.type(screen.getByLabelText(en.internalAuth.password), 'Private fixture password');
    await user.click(screen.getByRole('button', { name: en.internalAuth.signIn }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/me'));
    expect(window.localStorage.getItem(REMEMBERED_WORKSPACE_KEY)).toBeNull();
  });

  it('"Forget this code" removes the remembered code at once (board 9a318f96)', async () => {
    window.localStorage.setItem(REMEMBERED_WORKSPACE_KEY, 'old-co');
    mount(); const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: en.loginEditorial.changeOrganization }));
    await user.click(screen.getByRole('button', { name: en.loginEditorial.forgetCode }));
    expect(window.localStorage.getItem(REMEMBERED_WORKSPACE_KEY)).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(en.loginEditorial.forgotten);
    expect(screen.queryByRole('button', { name: en.loginEditorial.forgetCode })).toBeNull();
  });

  it('remembers the workspace when Microsoft sign-in starts, unless unticked', async () => {
    availability.mockImplementation(async () => Response.json({ microsoft: true }));
    mount({ organization: 'fictional-co' }); const user = userEvent.setup();
    await waitFor(() => expect(workspace()).toBeEnabled());
    await user.click(screen.getByRole('button', { name: en.loginEditorial.continueLabel }));
    const microsoft = (await screen.findByRole('button', { name: en.internalAuth.microsoft })).closest('form')!;
    microsoft.addEventListener('submit', event => event.preventDefault());
    await user.click(screen.getByRole('button', { name: en.internalAuth.microsoft }));
    expect(window.localStorage.getItem(REMEMBERED_WORKSPACE_KEY)).toBe('fictional-co');
    await user.click(screen.getByRole('button', { name: en.loginEditorial.changeOrganization }));
    await user.click(screen.getByRole('checkbox', { name: en.loginEditorial.rememberCode }));
    await user.click(screen.getByRole('button', { name: en.loginEditorial.continueLabel }));
    const again = (await screen.findByRole('button', { name: en.internalAuth.microsoft })).closest('form')!;
    again.addEventListener('submit', event => event.preventDefault());
    await user.click(screen.getByRole('button', { name: en.internalAuth.microsoft }));
    expect(window.localStorage.getItem(REMEMBERED_WORKSPACE_KEY)).toBeNull();
  });

  it('offers the remembered workspace on the password reset request too', async () => {
    window.localStorage.setItem(REMEMBERED_WORKSPACE_KEY, 'fictional-co');
    mount({ mode: 'recovery', organization: 'operator' });
    await waitFor(() => expect(screen.getByLabelText(en.internalAuth.organization)).toHaveValue('fictional-co'));
  });
});
