'use client';
/** What each leader role can do. One switch at a time, confirmed by role and switch name; the service decides. */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Card } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { LeadersData } from './model';
import { setLeaderSwitchAction } from './actions';

type Switch = NonNullable<LeadersData['switches']>[number];
const ROLES: Switch['role'][] = ['lm', 'mx', 'hod', 'bu', 'bg', 'gc'];
type Pending = Switch;

export function SwitchesTab({ switches }: { switches: Switch[] }) {
  const t = useTranslations('onehr.leaders.switches');
  const router = useRouter();
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const apply = (p: Pending) => start(async () => {
    const r = await setLeaderSwitchAction({ ability: p.ability, on: p.on });
    setPending(null);
    setError('error' in r ? r.error : null);
    router.refresh();
  });
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('note')}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {ROLES.map((role) => (
        <Card key={role} className="p-4">
          <h2 className="text-sm font-medium">{t(`roles.${role}`)}</h2>
          <ul className="divide-y divide-border">
            {switches.filter((s) => s.role === role).map((s) => {
              const { ability, label, on: isOn } = s;
              return (
                <li key={ability} className="flex items-center justify-between gap-4 py-2 text-sm">
                  <span>{label}</span>
                  <span className="flex shrink-0 items-center gap-4">
                    <span className="text-muted-foreground">{isOn ? t('on') : t('off')}</span>
                    <Button type="button" disabled={busy} onClick={() => setPending({ ...s, on: !isOn })}>{isOn ? t('turnOff') : t('turnOn')}</Button>
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
      {pending && (
        <ConfirmDialog
          title={pending.on ? t('confirmOnTitle') : t('confirmOffTitle')}
          description={t(pending.on ? 'confirmOn' : 'confirmOff', { role: t(`roles.${pending.role}`), name: pending.label })}
          confirmLabel={pending.on ? t('turnOn') : t('turnOff')}
          variant={pending.on ? 'default' : 'destructive'}
          onConfirm={() => apply(pending)}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
