'use client';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';

/** Choosing an organization is presentation, not authentication. Board 9a318f96: the code is checked on Continue
 * (onContinue resolves to an error key, or null to go on) so a wrong code is said before a username is typed, and this
 * browser can remember it (or forget a remembered one). startLogin still resolves the organization itself. */
export function LoginWorkspaceStep({ organization, onChange, onContinue, focusOnMount = false, remember, onRememberChange, remembered = false, onForget }: {
  organization: string; onChange: (value: string) => void; onContinue: (code: string) => Promise<string | null> | string | null | void; focusOnMount?: boolean;
  remember: boolean; onRememberChange: (value: boolean) => void;
  /** A code this browser already remembers: offers "Forget this code". */
  remembered?: boolean; onForget?: () => void;
}) {
  const t = useTranslations('loginEditorial'), errors = useTranslations('internalAuth.errors');
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [ready,setReady]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[forgotten,setForgotten]=useState(false);
  useEffect(()=>setReady(true),[]);
  useEffect(() => { if (ready&&focusOnMount) input.current?.focus({ preventScroll: true }); }, [ready,focusOnMount]);
  async function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready||busy||!organization.trim()) return;
    const code = organization.trim(); onChange(code); setBusy(true); setError('');
    try { const refused = await onContinue(code); if (refused) { setError(refused); input.current?.focus(); } }
    finally { setBusy(false); }
  }
  return <section className="login-workspace-step" aria-labelledby={`${id}-title`}>
    <h1 id={`${id}-title`} className="login-editorial-title"><span>{t('headlineOne')}</span><span>{t('headlineTwo')}</span></h1>
    <p className="login-editorial-intro">{t('intro')}</p>
    <form method="post" onSubmit={next} aria-busy={!ready||busy} className="login-workspace-form">
      <label htmlFor={id}>{t('workspaceLabel')}</label>
      <div className="login-workspace-entry">
        <input ref={input} id={id} name="organization" disabled={!ready} required maxLength={64} value={organization} onChange={event => { onChange(event.target.value); setError(''); }}
          autoComplete="organization" autoCapitalize="none" spellCheck={false} placeholder={t('workspacePlaceholder')} aria-invalid={!!error} aria-describedby={`${id}-help${error ? ` ${id}-error` : ''}`} />
        <button type="submit" disabled={!ready||busy||!organization.trim()} aria-label={t('continueLabel')}><ArrowRight aria-hidden size={23}/></button>
      </div>
      {error && <p id={`${id}-error`} role="alert" className="login-notice">{errors(error)}</p>}
      <p id={`${id}-help`} className="login-workspace-note">{t('workspaceNote')}</p>
      <div className="login-workspace-options">
        <label className="login-workspace-remember"><input type="checkbox" name="rememberOrganization" checked={remember} disabled={!ready} aria-describedby={`${id}-remember`} onChange={event => onRememberChange(event.target.checked)}/>{t('rememberCode')}</label>
        {remembered && onForget && <button type="button" className="login-workspace-forget" onClick={() => { onForget(); setForgotten(true); }}>{t('forgetCode')}</button>}
      </div>
      {/* Board 9a318f96 plan: say what is kept, and when to untick. */}
      <p id={`${id}-remember`} className="login-workspace-note login-workspace-remember-note">{t('rememberNote')}</p>
      {forgotten && <p role="status" className="login-workspace-note">{t('forgotten')}</p>}
    </form>
    <p className="login-next-step">{t('nextStep')}</p>
  </section>;
}
