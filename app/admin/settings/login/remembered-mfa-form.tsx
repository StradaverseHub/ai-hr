'use client';
import { ActionButton } from '@/components/ui/action-button';
import { Switch } from '@/components/monolith/field';
import { startTransition, useActionState, useState } from 'react';
import { useLocale } from 'next-intl';
import { inputCls, btnPrimary } from '@/components/ui';
import { rememberedMfaCopy } from '@/lib/remembered-mfa-copy';
import { MAX_REMEMBERED_MFA_DAYS, type RememberedMfaPolicyState } from '@/lib/remembered-mfa-policy';
import { saveRememberedMfaAction, type RememberedMfaResult } from './remembered-mfa-actions';
/**
 * Board fb2641b9: the switch turns remembering devices on or off. Off never turns the authenticator off; it asks for the
 * code at every sign-in. The days box is kept (greyed) while off and posted through a hidden field, because a disabled
 * input is not submitted, so switching back on restores the saved number.
 */
export function RememberedMfaForm({ policy, revision }: RememberedMfaPolicyState) {
  const copy = rememberedMfaCopy(useLocale());
  const [enabled, setEnabled] = useState(policy.enabled);
  const [rememberDays, setRememberDays] = useState(String(policy.rememberDays));
  const [state, action, pending] = useActionState(saveRememberedMfaAction, { status: 'idle' } as RememberedMfaResult);
  // Submitted through onSubmit, not <form action>: React resets a form after an action, which would put the
  // switch's DOM state back to its first render while the component state says otherwise.
  return <form onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); startTransition(() => action(data)); }}
    className="space-y-5" aria-labelledby="remembered-mfa-title">
    <header className="space-y-2"><h2 id="remembered-mfa-title" className="text-lg font-semibold">{copy.title}</h2><p className="text-sm text-muted-foreground">{copy.description}</p></header>
    <input type="hidden" name="revision" value={state.revision ?? revision}/>
    <Switch name="enabled" value="on" checked={enabled} onCheckedChange={setEnabled} aria-describedby="remembered-mfa-switch-help" className="max-w-sm"
      label={<>{copy.enabled} <span aria-hidden="true" className="text-muted-foreground">· {enabled ? copy.on : copy.off}</span></>}/>
    {!enabled && <p id="remembered-mfa-switch-help" className="text-sm text-muted-foreground">{copy.offHelp}</p>}
    <label className="block space-y-2"><span className="text-sm font-medium">{copy.days}</span><input name="rememberDays" type="number" inputMode="numeric" required={enabled} disabled={!enabled} min={1} max={MAX_REMEMBERED_MFA_DAYS} step={1} value={rememberDays} onChange={event => setRememberDays(event.target.value)} className={`${inputCls} min-h-11 w-32 disabled:opacity-50`} aria-describedby="remembered-mfa-help"/></label>
    {!enabled && <input type="hidden" name="rememberDays" value={rememberDays}/>}
    <p id="remembered-mfa-help" className="text-sm text-muted-foreground">{copy.help}</p><p className="text-sm text-muted-foreground">{copy.effect}</p>
    <div className="flex flex-wrap items-center gap-4"><ActionButton aria-busy={pending} type="submit" disabled={pending} className={`${btnPrimary} min-h-11`}>{pending ? copy.saving : copy.save}</ActionButton>
      {state.status !== 'idle' && <p role={state.status === 'saved' ? 'status' : 'alert'} className="text-sm">{copy[state.status]}</p>}
    </div>
  </form>;
}
