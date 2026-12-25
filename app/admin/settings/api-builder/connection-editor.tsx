'use client';

import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Field, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import type { SignInSettings } from '@/lib/outbound/sign-in';

/**
 * Board 4972accf — the connection editor: the receiving system's HTTPS address, who receives the data, in which
 * country and why, the companies that may use it, and one sign-in method (none, fixed token or API key, username and
 * password, OAuth 2.0 client credentials, or a custom token API). A secret field is always empty: typing a value
 * replaces the stored one, leaving it empty keeps it. Secrets are never sent back to the page. Posted as one JSON field
 * to saveConnectionAction; the service checks every value.
 */
export type ConnectionDraft = {
  id: string | null; expectedVersionId: string | null; name: string; companyIds: string[]; baseUrl: string; receiverName: string;
  receiverCountry: string; purpose: string; signIn: SignInSettings;
};
type Custom = Extract<SignInSettings, { kind: 'custom' }>;
const DEFAULTS: { [K in SignInSettings['kind']]: Extract<SignInSettings, { kind: K }> } = {
  none: { kind: 'none' },
  fixed: { kind: 'fixed', headerName: 'X-Api-Key', prefix: null },
  basic: { kind: 'basic', username: '' },
  oauth2: { kind: 'oauth2', tokenUrl: '', clientId: '', scope: null, clientAuth: 'basic' },
  custom: { kind: 'custom', tokenUrl: '', method: 'POST', headers: [], body: null, bodySecret: false, bodyType: 'json', tokenPath: 'access_token',
    expiry: { kind: 'path', path: 'expires_in' }, sendHeader: 'Authorization', sendPrefix: 'Bearer' },
};

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" className={btnPrimary} disabled={pending} aria-busy={pending}>{label}</button>;
}

export function ConnectionEditor({ initial, companies, setSlots, save, cancelHref }: {
  initial: ConnectionDraft; companies: { id: string; name: string }[]; setSlots: string[]; save: (fd: FormData) => Promise<void>; cancelHref: string;
}) {
  const t = useTranslations('apiBuilder');
  const [draft, setDraft] = useState<ConnectionDraft>(initial);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const set = <K extends keyof ConnectionDraft>(key: K, value: ConnectionDraft[K]) => setDraft(current => ({ ...current, [key]: value }));
  const signIn = draft.signIn;
  const setSignIn = (change: Partial<SignInSettings>) => set('signIn', { ...signIn, ...change } as SignInSettings);
  const custom = signIn.kind === 'custom' ? signIn : null;
  const setCustom = (change: Partial<Custom>) => setSignIn(change as Partial<SignInSettings>);
  // A saved secret stays only while the addresses and the method stay the same (the service refuses otherwise).
  const tokenUrl = (settings: SignInSettings) => settings.kind === 'oauth2' || settings.kind === 'custom' ? settings.tokenUrl : null;
  const keepsSecrets = draft.baseUrl === initial.baseUrl && signIn.kind === initial.signIn.kind && tokenUrl(signIn) === tokenUrl(initial.signIn);
  const kept = (slot: string) => keepsSecrets && setSlots.includes(slot);
  const nullable = (value: string) => value.trim() ? value : null;

  const secretInput = (slot: string, label: string) => (
    <Field label={label}>
      <input type="password" className={inputCls} autoComplete="new-password" maxLength={8192} value={secrets[slot] ?? ''}
        placeholder={kept(slot) ? t('connection.secretKept') : t('connection.secretRequired')}
        onChange={event => setSecrets(current => ({ ...current, [slot]: event.target.value }))} />
    </Field>
  );

  return (
    <form action={save} className="space-y-6" autoComplete="off">
      <input type="hidden" name="payload" value={JSON.stringify({ ...draft, secrets })} />
      <section className="grid gap-4 sm:grid-cols-2" aria-label={t('connection.receiverSection')}>
        <Field label={t('connection.name')} required><input className={inputCls} value={draft.name} maxLength={120} required onChange={event => set('name', event.target.value)} /></Field>
        <Field label={t('connection.baseUrl')} required><input className={inputCls} type="url" inputMode="url" value={draft.baseUrl} required placeholder="https://" onChange={event => set('baseUrl', event.target.value)} /></Field>
        <Field label={t('connection.receiverName')} required><input className={inputCls} value={draft.receiverName} maxLength={200} required onChange={event => set('receiverName', event.target.value)} /></Field>
        <Field label={t('connection.receiverCountry')} required><input className={inputCls} value={draft.receiverCountry} maxLength={2} required placeholder="MY" onChange={event => set('receiverCountry', event.target.value.toUpperCase())} /></Field>
        <Field label={t('connection.purpose')} required className="sm:col-span-2"><textarea className={inputCls} rows={2} value={draft.purpose} maxLength={2000} required onChange={event => set('purpose', event.target.value)} /></Field>
      </section>
      <p className="text-xs text-muted-foreground">{t('connection.baseUrlHelp')}</p>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('editor.companies')}</legend>
        <p className="text-xs text-muted-foreground">{t('connection.companiesHelp')}</p>
        <div className="grid max-h-56 gap-1 overflow-y-auto rounded-md border border-border p-3 sm:grid-cols-2">
          {companies.map(company => (
            <label key={company.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={draft.companyIds.includes(company.id)}
                onChange={event => set('companyIds', event.target.checked ? [...draft.companyIds, company.id] : draft.companyIds.filter(id => id !== company.id))} />{company.name}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-sm font-medium">{t('connection.signIn')}</legend>
        <Field label={t('connection.method')}>
          <select className={inputCls} value={signIn.kind} onChange={event => set('signIn', DEFAULTS[event.target.value as SignInSettings['kind']])}>
            {(['none', 'fixed', 'basic', 'oauth2', 'custom'] as const).map(kind => <option key={kind} value={kind}>{t(`signIn.${kind}`)}</option>)}
          </select>
        </Field>
        <p className="text-xs text-muted-foreground">{t(`signInHelp.${signIn.kind}`)}</p>
        {signIn.kind === 'fixed' && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t('connection.headerName')}><input className={inputCls} value={signIn.headerName} maxLength={100} onChange={event => setSignIn({ headerName: event.target.value })} /></Field>
            <Field label={t('connection.prefix')}><input className={inputCls} value={signIn.prefix ?? ''} maxLength={40} placeholder="Bearer" onChange={event => setSignIn({ prefix: nullable(event.target.value) })} /></Field>
            {secretInput('value', t('connection.secret.value'))}
          </div>
        )}
        {signIn.kind === 'basic' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('connection.username')}><input className={inputCls} value={signIn.username} maxLength={200} autoComplete="off" onChange={event => setSignIn({ username: event.target.value })} /></Field>
            {secretInput('password', t('connection.secret.password'))}
          </div>
        )}
        {signIn.kind === 'oauth2' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('connection.tokenUrl')}><input className={inputCls} type="url" value={signIn.tokenUrl} placeholder="https://" onChange={event => setSignIn({ tokenUrl: event.target.value })} /></Field>
            <Field label={t('connection.clientId')}><input className={inputCls} value={signIn.clientId} maxLength={500} onChange={event => setSignIn({ clientId: event.target.value })} /></Field>
            {secretInput('clientSecret', t('connection.secret.clientSecret'))}
            <Field label={t('connection.scope')}><input className={inputCls} value={signIn.scope ?? ''} maxLength={1000} onChange={event => setSignIn({ scope: nullable(event.target.value) })} /></Field>
            <Field label={t('connection.clientAuth')}>
              <select className={inputCls} value={signIn.clientAuth} onChange={event => setSignIn({ clientAuth: event.target.value as 'basic' | 'body' })}>
                <option value="basic">{t('connection.clientAuthBasic')}</option><option value="body">{t('connection.clientAuthBody')}</option>
              </select>
            </Field>
          </div>
        )}
        {custom && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
              <Field label={t('editor.method')}><select className={inputCls} value={custom.method} onChange={event => setCustom({ method: event.target.value as Custom['method'] })}><option>POST</option><option>GET</option></select></Field>
              <Field label={t('connection.tokenUrl')}><input className={inputCls} type="url" value={custom.tokenUrl} placeholder="https://" onChange={event => setCustom({ tokenUrl: event.target.value })} /></Field>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">{t('connection.tokenHeaders')}</p>
              {custom.headers.map((header, index) => (
                <div key={index} className="grid items-center gap-2 sm:grid-cols-[12rem_1fr_auto_auto]">
                  <input className={inputCls} aria-label={t('editor.headerName')} value={header.name} maxLength={100} onChange={event => setCustom({ headers: custom.headers.map((row, i) => i === index ? { ...row, name: event.target.value } : row) })} />
                  {header.secret
                    ? <input type="password" className={inputCls} aria-label={t('editor.headerValue')} autoComplete="new-password" maxLength={8192} value={secrets[`header:${index}`] ?? ''}
                        placeholder={kept(`header:${index}`) ? t('connection.secretKept') : t('connection.secretRequired')} onChange={event => setSecrets(current => ({ ...current, [`header:${index}`]: event.target.value }))} />
                    : <input className={inputCls} aria-label={t('editor.headerValue')} value={header.value} maxLength={1000} onChange={event => setCustom({ headers: custom.headers.map((row, i) => i === index ? { ...row, value: event.target.value } : row) })} />}
                  <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={header.secret} onChange={event => setCustom({ headers: custom.headers.map((row, i) => i === index ? { ...row, secret: event.target.checked, value: '' } : row) })} />{t('connection.isSecret')}</label>
                  <button type="button" className={btnGhost} onClick={() => setCustom({ headers: custom.headers.filter((_, i) => i !== index) })}>{t('editor.remove')}</button>
                </div>
              ))}
              {custom.headers.length < 10 && <button type="button" className={btnGhost} onClick={() => setCustom({ headers: [...custom.headers, { name: '', value: '', secret: false }] })}>{t('editor.addHeader')}</button>}
            </div>
            <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
              <Field label={t('connection.bodyType')}>
                <select className={inputCls} value={custom.bodyType} onChange={event => setCustom({ bodyType: event.target.value as Custom['bodyType'] })}>
                  <option value="json">JSON</option><option value="form">{t('connection.bodyForm')}</option><option value="text">{t('connection.bodyText')}</option>
                </select>
              </Field>
              {custom.bodySecret
                ? secretInput('body', t('connection.tokenBody'))
                : <Field label={t('connection.tokenBody')}><textarea className={`${inputCls} font-mono text-xs`} rows={3} maxLength={8192} value={custom.body ?? ''} onChange={event => setCustom({ body: nullable(event.target.value) })} /></Field>}
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={custom.bodySecret} onChange={event => setCustom({ bodySecret: event.target.checked, body: null })} />{t('connection.bodyIsSecret')}</label>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('connection.tokenPath')}><input className={inputCls} value={custom.tokenPath} maxLength={200} placeholder="data.access_token" onChange={event => setCustom({ tokenPath: event.target.value })} /></Field>
              <Field label={t('connection.expiry')}>
                <select className={inputCls} value={custom.expiry.kind} onChange={event => setCustom({ expiry: event.target.value === 'fixed' ? { kind: 'fixed', seconds: 3600 } : { kind: 'path', path: 'expires_in' } })}>
                  <option value="path">{t('connection.expiryPath')}</option><option value="fixed">{t('connection.expiryFixed')}</option>
                </select>
              </Field>
              {custom.expiry.kind === 'path'
                ? <Field label={t('connection.expiryPathField')}><input className={inputCls} value={custom.expiry.path} maxLength={200} onChange={event => setCustom({ expiry: { kind: 'path', path: event.target.value } })} /></Field>
                : <Field label={t('connection.expirySeconds')}><input className={inputCls} type="number" min={30} max={86400} value={custom.expiry.seconds} onChange={event => setCustom({ expiry: { kind: 'fixed', seconds: Number(event.target.value) } })} /></Field>}
              <Field label={t('connection.sendHeader')}><input className={inputCls} value={custom.sendHeader} maxLength={100} onChange={event => setCustom({ sendHeader: event.target.value })} /></Field>
              <Field label={t('connection.prefix')}><input className={inputCls} value={custom.sendPrefix ?? ''} maxLength={40} onChange={event => setCustom({ sendPrefix: nullable(event.target.value) })} /></Field>
            </div>
          </div>
        )}
        {signIn.kind !== 'none' && <p className="text-xs text-muted-foreground">{t('connection.secretHelp')}</p>}
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <Submit label={t(draft.id ? 'editor.saveChanges' : 'connection.create')} />
        <a href={cancelHref} className={btnGhost}>{t('editor.cancel')}</a>
      </div>
    </form>
  );
}
