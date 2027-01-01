'use client';
import { ActionButton } from '@/components/ui/action-button';
import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import Image from 'next/image';
import { authenticatorSetupUri } from '@/lib/authenticator-setup';
import { useRouter } from 'next/navigation';
import { rememberedMfaCopy } from '@/lib/remembered-mfa-copy';
import { activationLoginHref } from '@/lib/internal-auth/login-navigation';
import { forgetWorkspace, rememberedWorkspace, rememberWorkspace } from '@/lib/internal-auth/remembered-workspace';
import type { PasswordRulesView } from '@/lib/password-policy';
import { PasswordChecklist, PasswordMatch, passwordChecklistMet } from './password-checklist';
import { Eye, EyeOff } from 'lucide-react';
import { LoginShell } from './login-shell';
import { useMicrosoftLogin } from '@/lib/entra/use-microsoft-login';
import type { LoginPresentation } from '@/lib/login-presentation';
import { useTranslations,useLocale } from 'next-intl';
import { LoginWorkspaceStep } from './workspace-step';
import { LoginEditorialMessages } from './editorial-messages';

type Reply = { step: string; organization?: string; challenge?: string; secret?: string; qr?: string; account?: string; recoveryCodes?: string[]; rememberDays?: number; error?: string; passwordRules?: PasswordRulesView; passwordSaved?: boolean };
function InternalAuthFields({ organization = '', organizationFromLink = false, returnTo = '/', mode = 'login', invitation = '', presentation, entraError = false, idleSignedOut = false, passwordRules }: {
  presentation?: LoginPresentation; entraError?:boolean; idleSignedOut?:boolean; organization?: string;
  /** Board 9a318f96: the invitation's organisation password rules (the invite page reads them server-side). */
  passwordRules?: PasswordRulesView;
  /** True when `organization` came from an explicit link; it then wins over this browser's remembered workspace. */
  organizationFromLink?: boolean; returnTo?: string; mode?: 'login' | 'recovery' | 'invite' | 'accept'; invitation?: string;
}) {
  const t = useTranslations('internalAuth'),locale=useLocale();
  const [microsoftOrganization,setMicrosoftOrganization]=useState(organization);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const visitedWorkspace = useRef(false);
  const router = useRouter();
  const rememberedCopy = rememberedMfaCopy(locale);
  const copy = useTranslations('loginPresentation');
  const editorial = useTranslations('loginEditorial');const help = useTranslations('signinHelp');
  const passwordId = useId();
  const [showPassword, setShowPassword] = useState(false);
  const [state, setState] = useState<Reply>({ step: mode });
  const microsoftEnabled = useMicrosoftLogin(state.step === 'login' && workspaceReady ? microsoftOrganization : '');
  const [resetToken, setResetToken] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  // Board 9a318f96: remember the Organization Code (ticked by default, today's behaviour), the password rules for the
  // live checklist, and whether the previous step saved a new password.
  const [remember, setRemember] = useState(true), [rememberedCode, setRememberedCode] = useState('');
  const [rules, setRules] = useState<PasswordRulesView | undefined>(passwordRules);
  const [newPassword, setNewPassword] = useState(''), [confirmation, setConfirmation] = useState(''), [inviteUsername, setInviteUsername] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (workspaceReady) heading.current?.focus({ preventScroll: true }); }, [workspaceReady, state.step]);
  // The workspace this browser last signed in with replaces the installation default, never an explicit link.
  // Board 9a318f96: on sign-in it also skips the Organization Code step (read after mount, so the server render and
  // hydration agree); "Change" returns to it.
  useEffect(() => {
    if (organizationFromLink || (mode !== 'login' && mode !== 'recovery')) return;
    const remembered = rememberedWorkspace();
    if (!remembered) return;
    setMicrosoftOrganization(remembered); setRememberedCode(remembered);
    if (mode === 'login') setWorkspaceReady(true);
  }, [organizationFromLink, mode]);
  useEffect(() => {
    if (mode !== 'recovery') return;
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (token) {
      window.history.replaceState(null, '', '/reset-password');
      if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
        setResetToken(token); setState({ step: 'reset' });
        // The rules for this link's account; without them the form still works and the server still checks.
        void fetch('/login/api/reset-rules', { method: 'POST', credentials: 'same-origin', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) })
          .then(async response => { if (response.ok) { const value = await response.json() as { passwordRules?: PasswordRulesView }; if (value.passwordRules) setRules(value.passwordRules); } }).catch(() => undefined);
      }
      else setError('invalidChallenge');
    }
  }, [mode]);
  /** Board 9a318f96: say a wrong Organization Code before a username is typed. Only a definite "unknown" or a rate
   * limit stops here; if the check itself fails, sign-in goes on and startLogin decides as before. */
  async function continueWithOrganization(code: string): Promise<string | null> {
    try {
      const response = await fetch('/login/api/organization', { method: 'POST', credentials: 'same-origin', redirect: 'error',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ organization: code }) });
      if (response.status === 429) return 'rateLimited';
      if (response.ok && (await response.json() as { known?: boolean }).known === false) return 'organizationUnknown';
    } catch { /* the check is a convenience; sign-in still verifies the organization */ }
    visitedWorkspace.current = true; setWorkspaceReady(true); return null;
  }
  const choosingPassword = state.step === 'password' || state.step === 'reset' || state.step === 'invite';
  const checklistBlocks = choosingPassword && !!rules && !passwordChecklistMet(rules, newPassword, confirmation, inviteUsername);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const form = event.currentTarget, data = new FormData(form);
    if (state.step === 'password' || state.step === 'reset' || state.step === 'invite') {
      if (data.get('password') !== data.get('confirmation')) { setError('passwordMismatch'); return; }
      if (checklistBlocks) return;
    }
    setBusy(true); setError('');
    try {
      const operation = state.step === 'enroll' || state.step === 'mfa' ? 'mfa' : state.step === 'accept' ? 'accept-invite' : state.step;
      const response = await fetch(`/login/api/${operation}`, { method: 'POST', credentials: 'same-origin', redirect: 'error',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({
          ...Object.fromEntries(data.entries()),...(operation==='recovery'?{locale}:{}), ...(state.challenge ? { challenge: state.challenge } : {}),
          ...(resetToken ? { token: resetToken } : {}), ...(invitation ? { token: invitation } : {}),
        }) });
      const reply: Reply = await response.json();
      if (!response.ok) { setError(reply.error || 'unavailable'); return; }
      form.reset(); setShowPassword(false); setNewPassword(''); setConfirmation('');
      if (reply.passwordRules) setRules(reply.passwordRules);
      setSaved(!!reply.passwordSaved);
      // 8e830f17 — a finished sign-in or activation has nothing left to submit. Rendering the reply itself fell
      // through to the generic form ("Sign in" + Continue → /login/api/complete, which does not exist) while the
      // next page loaded, so the terminal steps show a status with no form instead.
      const terminal = (reply.step === 'complete' || reply.step === 'activated') && !reply.recoveryCodes?.length;
      setState(terminal ? { step: 'signing-in' } : reply);
      if (reply.step === 'complete' && mode === 'login') { if (remember) rememberWorkspace(microsoftOrganization); else forgetWorkspace(); }
      else if (reply.step === 'complete') rememberWorkspace(microsoftOrganization);
      if (reply.step === 'activated' && !reply.recoveryCodes?.length) router.replace(activationLoginHref(reply.organization));
      // The submit button opts out of the shared leave guard (guardNavigation={false}): this assign runs while
      // `busy` is still true, so the guard would show "Leave site?" on every successful sign-in. Nothing typed
      // here is unsaved work, and the disabled button still refuses a second submit.
      if (reply.step === 'complete' && !reply.recoveryCodes?.length) window.location.assign(returnTo);
    } catch { setError('unavailable'); } finally { setBusy(false); }
  }
  const field = 'h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const button = 'login-submit';
  const errors = ['invalidLogin', 'invalidChallenge', 'invalidCode', 'passwordPolicy', 'passwordMismatch', 'rateLimited', 'unavailable', 'conflict', 'forbidden', 'accountUnavailable', 'temporaryExpired', 'historyReused'];
  const title = state.step === 'signing-in' ? 'signingInTitle' : ['complete', 'activated'].includes(state.step) && state.recoveryCodes ? 'codesTitle' : `${['login','recovery','invite','accept','password','enroll','mfa','sent','reset','resetDone'].includes(state.step) ? state.step : 'login'}Title`;
  if (state.step === 'login' && !workspaceReady) return <LoginShell presentation={presentation}>
    <div className="login-workspace-container">
      {idleSignedOut && <p role="status" data-idle-signed-out className="login-notice">{t('idleSignedOut')}</p>}
      {entraError && <p role="alert" className="login-notice">{t('microsoftError')}</p>}
      <LoginWorkspaceStep organization={microsoftOrganization} onChange={setMicrosoftOrganization} focusOnMount={visitedWorkspace.current} onContinue={continueWithOrganization}
        remember={remember} onRememberChange={setRemember} remembered={!!rememberedCode} onForget={() => { forgetWorkspace(); setRememberedCode(''); }}/>
    </div>
  </LoginShell>;
  return <LoginShell presentation={presentation}>
    <section aria-labelledby="internal-auth-title" className="login-auth space-y-8">
      <header className="space-y-3">
        <h1 ref={heading} tabIndex={-1} className="outline-none" id="internal-auth-title">{state.step === 'login' ? editorial('accountTitle') : t(title)}</h1>
        {state.step === 'login' && <><p>{editorial('accountSubtitle')}</p><div className="login-workspace-context"><span>{editorial('organizationLabel')} <strong>{microsoftOrganization}</strong></span><button type="button" onClick={() => setWorkspaceReady(false)}>{editorial('changeOrganization')}</button></div></>}
      </header>
      {idleSignedOut && state.step === 'login' && !error && <p role="status" data-idle-signed-out className="rounded-lg border border-border bg-muted/40 p-3 text-sm">{t('idleSignedOut')}</p>}
      {entraError && state.step==='login' && <p role="alert" className="text-sm text-destructive">{t('microsoftError')}</p>}
      {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{t(`errors.${errors.includes(error) ? error : 'unavailable'}`)}
        {/* Board 9a318f96: "Forgot password?" beside the one username-or-password refusal. */}
        {state.step === 'login' && error === 'invalidLogin' && <> <a href="/reset-password" className="font-medium underline">{t('forgot')}</a></>}</p>}
      {saved && !choosingPassword && !error && <p role="status" data-password-saved className="rounded-lg border border-border bg-muted/40 p-3 text-sm">{t('passwordSaved')}</p>}
      {state.step === 'signing-in' ? <p role="status" aria-live="polite" className="text-sm text-muted-foreground">{t('signingInHelp')}</p>
      : state.step === 'resetDone' ? <div className="space-y-4"><p role="status" className="text-sm">{t('resetDoneHelp')}</p><a href="/login" className="text-sm underline">{t('back')}</a></div> : state.step === 'sent' ? <div className="space-y-4"><p role="status" className="text-sm leading-relaxed">{t('sentHelp')}</p><a className="text-sm underline" href="/login">{t('back')}</a></div>
      : state.step === 'reset' && !resetToken ? <a href="/login" className="text-sm underline">{t('back')}</a>
      : ['complete', 'activated'].includes(state.step) && state.recoveryCodes?.length ? <div className="space-y-4">
        <p className="text-sm leading-relaxed text-muted-foreground">{t('codesHelp')}</p>
        <pre className="overflow-x-auto rounded-lg bg-muted p-4 text-xs leading-7" aria-label={t('codesTitle')}>{state.recoveryCodes.join('\n')}</pre>
        <button type="button" className="text-sm underline" onClick={() => {
          const file = new Blob([`AI HR recovery codes\n${state.recoveryCodes!.join('\n')}\n`], { type: 'text/plain' });
          const url = URL.createObjectURL(file), link = document.createElement('a'); link.href = url; link.download = 'aihr-recovery-codes.txt'; link.click(); URL.revokeObjectURL(url);
        }}>{t('download')}</button>
        <form method="post" onSubmit={event => { event.preventDefault();
          if (state.step === 'activated') router.replace(activationLoginHref(state.organization));
          else window.location.assign(returnTo); }} className="space-y-4">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" required className="mt-1"/>{t('codesSaved')}</label>
          <button className={button}>{t(state.step === 'activated' ? 'signIn' : 'continue')}</button>
        </form>
      </div> : <form method="post" onSubmit={submit} className="space-y-4">
        {['login','recovery'].includes(state.step) && <>
          {state.step === 'login' ? <input type="hidden" name="organization" value={microsoftOrganization}/> : <label className="block space-y-1.5"><span className="text-sm font-medium">{t('organization')}</span><input className={field} name="organization" required value={microsoftOrganization} onChange={e=>setMicrosoftOrganization(e.target.value)} maxLength={64} autoCapitalize="none" spellCheck={false} autoComplete="organization"/></label>}
          <label className="block space-y-1.5"><span className="text-sm font-medium">{t('username')}</span><input className={field} name="username" required maxLength={64} autoCapitalize="none" spellCheck={false} autoComplete="username"/></label>
        </>}
        {state.step === 'invite' && <label className="block space-y-1.5"><span className="text-sm font-medium">{t('username')}</span><input name="username" required minLength={3} maxLength={64} autoComplete="username" autoCapitalize="none" spellCheck={false} className={field} value={inviteUsername} onChange={event => setInviteUsername(event.target.value)}/></label>}
        {['login','password','reset','invite'].includes(state.step) && <div className="space-y-1.5"><label htmlFor={passwordId} className="block text-sm font-medium">{t(state.step === 'login' ? 'password' : 'newPassword')}</label><div className="login-password"><input key={choosingPassword ? 'new-password' : 'current-password'} id={passwordId} className={field} name="password" type={showPassword ? 'text' : 'password'} required minLength={1} maxLength={128} autoComplete={state.step === 'login' ? 'current-password' : 'new-password'}
          {...(choosingPassword ? { value: newPassword, onChange: (event: ChangeEvent<HTMLInputElement>) => setNewPassword(event.target.value) } : {})}/><button type="button" className="login-password-toggle" aria-label={copy(showPassword ? 'hidePassword' : 'showPassword')} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={20}/> : <Eye size={20}/>}</button></div></div>}
        {choosingPassword && rules && <PasswordChecklist rules={rules} password={newPassword} username={inviteUsername}/>}
        {['password','reset','invite'].includes(state.step) && <>
          <label className="block space-y-1.5"><span className="text-sm font-medium">{t('confirmation')}</span><input className={field} name="confirmation" type="password" required minLength={1} maxLength={128} autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)}/></label>
          {rules ? <PasswordMatch password={newPassword} confirmation={confirmation}/> : <p className="text-xs leading-relaxed text-muted-foreground">{t('passwordHelp')}</p>}
        </>}
        {state.step === 'enroll' && <div className="space-y-4">
          <p className="text-sm leading-relaxed text-muted-foreground">{t('enrollHelp')}</p>
          {state.secret && <div className="space-y-2">
            <p id="authenticator-handoff-help" className="text-sm leading-relaxed text-muted-foreground">{t('samePhoneHelp')}</p>
            <a className="login-authenticator" href={authenticatorSetupUri(state.secret, state.account)} aria-describedby="authenticator-handoff-help" referrerPolicy="no-referrer">{t('openAuthenticator')}</a>
          </div>}
          {state.qr && <Image src={state.qr} alt={t('qrAlt')} width={224} height={224} unoptimized className="mx-auto rounded-lg bg-white"/>}
          <p className="text-xs font-medium text-muted-foreground">{t('manualKey')}</p><code className="block break-all rounded-lg bg-muted p-3 text-sm">{state.secret}</code>
        </div>}
        {['enroll','mfa','reset'].includes(state.step) && <label className="block space-y-1.5"><span className="text-sm font-medium">{t(state.step === 'enroll' ? 'code' : 'codeOrRecovery')}</span><input className={field} name="code" required={state.step !== 'reset'} maxLength={64} autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false}/>{state.step === 'reset' && <span className="block text-xs text-muted-foreground">{t('resetMfaHelp')}</span>}</label>}
        {['enroll', 'mfa'].includes(state.step) && !!state.rememberDays && <div className="space-y-2"><label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" name="rememberDevice" aria-describedby="remembered-device-help"/>{rememberedCopy.rememberWeb.replace('{days}', String(state.rememberDays))}</label><p id="remembered-device-help" className="text-xs leading-relaxed text-muted-foreground">{rememberedCopy.personalOnly}</p></div>}
        {state.step === 'accept' && <p className="text-sm leading-relaxed">{t('acceptHelp')}</p>}
        <ActionButton aria-busy={busy} type="submit" disabled={busy || checklistBlocks} guardNavigation={false} className={button}>{busy ? t('working') : t(state.step === 'login' ? 'signIn' : state.step === 'recovery' ? 'sendLink' : state.step === 'reset' ? 'resetSubmit' : 'continue')}</ActionButton>
        {checklistBlocks && <p className="text-center text-xs text-muted-foreground" data-password-waiting>{t('rules.waiting')}</p>}
        {state.step === 'login' && <a href="/reset-password" className="block text-sm font-medium underline">{t('forgot')}</a>}
        {state.step === 'login' && <a href={`/login/help?organization=${encodeURIComponent(microsoftOrganization)}`} className="block text-sm font-medium underline">{help('link')}</a>}
        {state.step === 'invite' && <a href={`/login?returnTo=${encodeURIComponent(`/invite/${invitation}/activate`)}`} className="block text-center text-sm underline">{t('existingLogin')}</a>}
        {!['login','invite','accept'].includes(state.step) && <a href="/login" className="block text-center text-sm underline">{t('back')}</a>}
      </form>}
      {state.step==='login'&&microsoftEnabled&&<form action="/login/entra/start" method="get" className="login-microsoft-form" onSubmit={() => { if (remember) rememberWorkspace(microsoftOrganization); else forgetWorkspace(); }}><input type="hidden" name="organization" value={microsoftOrganization}/><input type="hidden" name="returnTo" value={returnTo}/><ActionButton aria-busy={busy} className="login-microsoft" disabled={busy||!microsoftOrganization.trim()}><svg aria-hidden viewBox="0 0 20 20" width={18} height={18}><path fill="#f25022" d="M1 1h8v8H1z"/><path fill="#7fba00" d="M11 1h8v8h-8z"/><path fill="#00a4ef" d="M1 11h8v8H1z"/><path fill="#ffb900" d="M11 11h8v8h-8z"/></svg>{t('microsoft')}</ActionButton></form>}
    </section>
  </LoginShell>;
}

export function InternalAuthForm(props: Parameters<typeof InternalAuthFields>[0]) {
  return <LoginEditorialMessages><InternalAuthFields {...props}/></LoginEditorialMessages>;
}
