/** Board 9a318f96 — the sign-in page's password rules and clearer refusals. Real form and messages, synthetic
 * replies (the server side is proven in test/internal-auth.test.ts). It proves:
 *  - the first-time password step lists the organisation's rules from the reply, ticks them off as the person types,
 *    keeps Continue disabled until every rule the page can check is met, and lists history and expiry;
 *  - the next screen says the new password was saved; a reused password is said as such;
 *  - the reset page reads its link's rules by POST body only, and the invitation page gets its rules as a prop;
 *  - the legacy contract (no saved requirements) is shown as what the server enforces;
 *  - a suspended/locked account and an expired first-time password get their own messages;
 *  - the shared rule owner gives the same answer as the server check and the legacy validator. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { InternalAuthForm } from '../app/login/internal-form';
import { DEFAULT_PASSWORD_POLICY, LEGACY_PASSWORD_REQUIREMENTS, NEW_PASSWORD_REQUIREMENTS, passwordMeetsRequirements, passwordRuleResults, passwordRulesView, type PasswordRulesView } from '../lib/password-policy';
import { validatePassword } from '../lib/internal-auth/crypto';
import enBase from '../messages/en.json';
import enEditorial from '../messages/login-editorial/en.json';
vi.mock('next/image', () => ({ default: (props: Record<string, unknown>) => <img {...props}/> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
const r = enBase.internalAuth.rules, e = enBase.internalAuth.errors;
const fetcher = vi.fn<typeof fetch>();
const resetRules = vi.fn<typeof fetch>();
function view(props: Parameters<typeof InternalAuthForm>[0] = {}) {
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => String(input).startsWith('/login/entra/options?') ? Promise.resolve(Response.json({ microsoft: false }))
    : String(input) === '/login/api/organization' ? Promise.resolve(Response.json({ known: true }))
    : String(input) === '/login/api/reset-rules' ? resetRules(input, init) : fetcher(input, init));
  return render(<NextIntlClientProvider locale="en" messages={enBase}><InternalAuthForm organization="alpha" {...props}/></NextIntlClientProvider>);
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); fetcher.mockReset(); resetRules.mockReset(); window.localStorage.clear(); window.history.replaceState(null, '', '/'); });
const custom: PasswordRulesView = {
  requirements: { ...NEW_PASSWORD_REQUIREMENTS, minLength: 10, maxLength: 20, uppercase: true, numbers: true, special: true, historyEnabled: true, historyCount: 3 },
  history: 3, expiry: { interval: 90, unit: 'days' }, username: 'employee', email: 'employee@example.test',
};
const checklist = () => screen.getByText(r.title).closest('[data-password-checklist]') as HTMLElement;
// The rules box sits under the new password; "Passwords match" sits under the confirmation (approved mockup).
const met = (rule: string) => document.querySelector(`[data-rule="${rule}"]`)?.getAttribute('data-met');
const waiting = () => screen.queryByText(r.waiting);
async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: enEditorial.continueLabel }));
  await user.type(await screen.findByLabelText(enBase.internalAuth.username), 'employee');
  await user.type(screen.getByLabelText(enBase.internalAuth.password), 'Temporary fixture password');
  await user.click(screen.getByRole('button', { name: enBase.internalAuth.signIn }));
}

describe('first-time password rules (board 9a318f96)', () => {
  it('lists the Security Center rules, ticks them off while typing, and enables Continue only when all are met', async () => {
    fetcher.mockResolvedValueOnce(Response.json({ step: 'password', challenge: 'p'.repeat(43), passwordRules: custom }))
      .mockResolvedValueOnce(Response.json({ step: 'enroll', challenge: 'e'.repeat(43), secret: 'JBSWY3DPEHPK3PXP', qr: 'data:image/png;base64,fixture', passwordSaved: true }));
    view(); const user = userEvent.setup();
    await signIn(user);
    expect(await screen.findByText(r.title)).toBeInTheDocument();
    expect(within(checklist()).getAllByRole('listitem').map(li => li.getAttribute('data-rule')).filter(Boolean))
      .toEqual(['minLength', 'maxLength', 'uppercase', 'numbers', 'special', 'notIdentifier']);
    expect(within(checklist()).getByText(r.source)).toBeInTheDocument();
    // Order on the page: new password, its rules, confirmation, then "Passwords match".
    const order = [screen.getByLabelText(enBase.internalAuth.newPassword), checklist(), screen.getByLabelText(enBase.internalAuth.confirmation), document.querySelector('[data-password-match]')!];
    for (let i = 1; i < order.length; i++) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy();
    expect(within(checklist()).getByText(r.minLength.replace('{count}', '10'), { exact: false })).toBeInTheDocument();
    expect(within(checklist()).getByText('Cannot be one of your last 3 passwords')).toBeInTheDocument();
    expect(within(checklist()).getByText('Must be changed every 90 days')).toBeInTheDocument();
    expect(screen.queryByText(enBase.internalAuth.passwordHelp)).toBeNull();
    const submit = screen.getByRole('button', { name: enBase.internalAuth.continue });
    expect(submit).toBeDisabled(); expect(waiting()).toBeInTheDocument();
    const password = screen.getByLabelText(enBase.internalAuth.newPassword), confirmation = screen.getByLabelText(enBase.internalAuth.confirmation);
    await user.type(password, 'short');
    expect(met('minLength')).toBe('false'); expect(met('uppercase')).toBe('false'); expect(met('maxLength')).toBe('true');
    expect(within(checklist()).getAllByText(r.notMet).length).toBeGreaterThan(0);
    await user.clear(password); await user.type(password, 'Employee 2026!');
    expect(met('notIdentifier')).toBe('false');
    await user.clear(password); await user.type(password, 'Bright River 42!');
    for (const rule of ['minLength', 'maxLength', 'uppercase', 'numbers', 'special', 'notIdentifier']) expect(met(rule), rule).toBe('true');
    expect(met('match')).toBe('false'); expect(submit).toBeDisabled();
    await user.type(confirmation, 'Bright River 42!');
    expect(met('match')).toBe('true'); expect(submit).toBeEnabled(); expect(waiting()).toBeNull();
    await user.click(submit);
    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(enBase.internalAuth.passwordSaved);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/login/api/login', '/login/api/password']);
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toMatchObject({ password: 'Bright River 42!', challenge: 'p'.repeat(43) });
  });

  it('says a reused password as such (only the server can check history)', async () => {
    fetcher.mockResolvedValueOnce(Response.json({ step: 'password', challenge: 'p'.repeat(43), passwordRules: custom }))
      .mockResolvedValueOnce(Response.json({ error: 'historyReused' }, { status: 400 }));
    view(); const user = userEvent.setup();
    await signIn(user);
    await user.type(await screen.findByLabelText(enBase.internalAuth.newPassword), 'Bright River 42!');
    await user.type(screen.getByLabelText(enBase.internalAuth.confirmation), 'Bright River 42!');
    await user.click(screen.getByRole('button', { name: enBase.internalAuth.continue }));
    expect(await screen.findByRole('alert')).toHaveTextContent(e.historyReused);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('gives a locked or suspended account and an expired first-time password their own messages', async () => {
    for (const code of ['accountUnavailable', 'temporaryExpired'] as const) {
      fetcher.mockResolvedValueOnce(Response.json({ error: code }, { status: code === 'accountUnavailable' ? 403 : 401 }));
      view(); const user = userEvent.setup();
      await signIn(user);
      expect(await screen.findByRole('alert')).toHaveTextContent(e[code]);
      cleanup(); window.localStorage.clear();
    }
    expect(e.invalidLogin).toBe('The username or password is incorrect. Please try again.');
  });

  it('offers "Forgot password?" inside the one username-or-password refusal only', async () => {
    fetcher.mockResolvedValueOnce(Response.json({ error: 'invalidLogin' }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ error: 'accountUnavailable' }, { status: 403 }));
    view(); const user = userEvent.setup();
    await signIn(user);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(e.invalidLogin);
    expect(within(alert).getByRole('link', { name: enBase.internalAuth.forgot })).toHaveAttribute('href', '/reset-password');
    await user.click(screen.getByRole('button', { name: enBase.internalAuth.signIn }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(e.accountUnavailable));
    expect(within(screen.getByRole('alert')).queryByRole('link')).toBeNull();
  });

  it('reads a reset link\'s rules by POST body only, and shows the legacy contract the server enforces', async () => {
    const token = 'r'.repeat(43); window.history.replaceState(null, '', '/reset-password#token=' + token);
    resetRules.mockResolvedValueOnce(Response.json({ passwordRules: passwordRulesView(DEFAULT_PASSWORD_POLICY, 'employee', 'employee@example.test') }));
    view({ mode: 'recovery' });
    expect(await screen.findByText(r.title)).toBeInTheDocument();
    expect(resetRules.mock.calls[0][0]).toBe('/login/api/reset-rules');
    expect(JSON.parse(String(resetRules.mock.calls[0][1]?.body))).toEqual({ token });
    expect(within(checklist()).getByText(r.minLength.replace('{count}', '14'), { exact: false })).toBeInTheDocument();
    expect(within(checklist()).getByText(r.historyAll)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: enBase.internalAuth.resetSubmit })).toBeDisabled();
  });

  it('keeps the general help, and an enabled button, when a reset link\'s rules cannot be read', async () => {
    window.history.replaceState(null, '', '/reset-password#token=' + 's'.repeat(43));
    resetRules.mockResolvedValueOnce(Response.json({ error: 'invalidChallenge' }, { status: 400 }));
    view({ mode: 'recovery' });
    await waitFor(() => expect(resetRules).toHaveBeenCalledOnce());
    expect(await screen.findByText(enBase.internalAuth.passwordHelp)).toBeInTheDocument();
    expect(screen.queryByText(r.title)).toBeNull();
    expect(screen.getByRole('button', { name: enBase.internalAuth.resetSubmit })).toBeEnabled();
  });

  it('checks the typed username on the invitation page', async () => {
    view({ mode: 'invite', invitation: 'i'.repeat(43), passwordRules: { ...custom, username: '' } }); const user = userEvent.setup();
    await user.type(screen.getByLabelText(enBase.internalAuth.username), 'new.person');
    await user.type(screen.getByLabelText(enBase.internalAuth.newPassword), 'New.Person 42!');
    expect(met('notIdentifier')).toBe('false');
    await user.clear(screen.getByLabelText(enBase.internalAuth.newPassword)); await user.type(screen.getByLabelText(enBase.internalAuth.newPassword), 'Bright River 42!');
    expect(met('notIdentifier')).toBe('true');
  });
});

describe('one rule owner for the page and the server (board 9a318f96)', () => {
  const samples = ['', 'short', 'Bright River 42!', 'employee rocks 1!', 'x'.repeat(129), 'nul\u0000inside password', 'ÄÖÜ unicode 12345 !', '😀'.repeat(20)];
  it('passwordMeetsRequirements is exactly every rule met', () => {
    for (const requirements of [NEW_PASSWORD_REQUIREMENTS, LEGACY_PASSWORD_REQUIREMENTS, custom.requirements]) for (const value of samples)
      expect(passwordMeetsRequirements(value, requirements, 'employee', 'employee@example.test'), value).toBe(passwordRuleResults(value, requirements, 'employee', 'employee@example.test').every(rule => rule.met));
  });
  it('the legacy view matches the legacy validator the server uses when no requirements are saved', () => {
    const view = passwordRulesView(DEFAULT_PASSWORD_POLICY, 'employee', 'employee@example.test');
    expect(view).toMatchObject({ history: 'all', expiry: null });
    for (const value of [...samples, 'a fourteen char', 'thirteen char']) {
      let legacy = true; try { validatePassword(value, 'employee', 'employee@example.test'); } catch { legacy = false; }
      expect(passwordMeetsRequirements(value, view.requirements, 'employee', 'employee@example.test'), value).toBe(legacy);
    }
  });
  it('lists history and expiry exactly as saved', () => {
    expect(passwordRulesView({ enabled: true, interval: 3, unit: 'months', requirements: { ...NEW_PASSWORD_REQUIREMENTS, historyEnabled: false } }, 'a', 'b'))
      .toMatchObject({ history: null, expiry: { interval: 3, unit: 'months' } });
  });
});
