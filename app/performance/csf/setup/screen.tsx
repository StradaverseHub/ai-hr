'use client';
import { CalendarPlus, Save, UserMinus, UserPlus } from 'lucide-react';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { inputCls } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { Input } from '@/components/ui/input';
import { SectionCard } from '@/components/ui/section-card';
import { cn } from '@/lib/utils';
import type { SetupChange, SetupView } from '@/packs/strategy-scorecard/onehr/csf-setup-store';
import type { Answer } from '../signing/actions';
import { askCsfSetup, saveCsfSetup } from './actions';

type Ask = (change: SetupChange) => void;
const YEARS = Array.from({ length: 21 }, (_, i) => String(2020 + i));

export function SetupScreen({ fy, view }: { fy: number; view: SetupView }) {
  const t = useTranslations('csfSetup');
  const router = useRouter();
  const [asking, setAsking] = useState<{ change: SetupChange; what: string } | null>(null); // while the confirm box is open: what it names is what is sent
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, start] = useTransition();
  const ask: Ask = (change) => start(async () => {
    const res = await askCsfSetup(change);
    setAnswer(res.ok ? null : res);
    if (res.ok) setAsking({ change, what: res.message });
  });
  const run = () => {
    if (!asking) return;
    setAsking(null);
    start(async () => setAnswer(await saveCsfSetup(asking.change)));
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t('title', { fy })}</h1>
        <ChoiceSelect aria-label={t('year')} className={cn(inputCls, 'w-auto')} options={YEARS.map((y) => ({ value: y, label: y }))} value={String(fy)}
          onChange={(y) => router.push(`/performance/csf/setup?fy=${y}`)} />
      </div>
      {answer && <p role="status" className="text-sm">{answer.message}</p>}
      {view.year && (
        <SectionCard title={t('calendar')}>
          <div className="space-y-3 text-sm">
            <p>{t(view.year.made ? 'calendarMade' : 'calendarNone', { fy })}</p>
            {!view.year.made && (
              <div className="flex justify-end">
                <Button type="button" className="min-w-28 gap-2" disabled={busy} onClick={() => ask({ kind: 'year', fy })}>
                  <CalendarPlus className="size-4" aria-hidden />{t('make')}
                </Button>
              </div>
            )}
          </div>
        </SectionCard>
      )}
      {view.dates && (
        <SectionCard title={t('dates')}>
          <div className="space-y-4 text-sm">
            {view.dates.length === 0 && <p className="text-muted-foreground">{t('noPlans')}</p>}
            {view.dates.map((u) => (
              <fieldset key={`${u.id}:${u.open}:${u.close}`} className="space-y-2">
                <legend className="font-medium">{u.name}</legend>
                {view.opens ? <DateRow fy={fy} unit={u.id} which="open" was={u.open} busy={busy} ask={ask} /> : <p className="text-muted-foreground">{t('opensOn', { day: u.open || t('notSet') })}</p>}
                <DateRow fy={fy} unit={u.id} which="close" was={u.close} busy={busy} ask={ask} />
              </fieldset>
            ))}
          </div>
        </SectionCard>
      )}
      {view.units && (
        <SectionCard title={t('coordinators')}>
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground">{t('coordinatorsNote')}</p>
            {view.units.length === 0 && <p className="text-muted-foreground">{t('noFrozen')}</p>}
            {view.units.map((u) => {
              const seen = u.people.map((p) => p.id);
              return (
                <fieldset key={`${u.id}:${seen.join()}`} className="space-y-2">
                  <legend className="font-medium">{u.name}</legend>
                  {u.people.length === 0 && <p className="text-muted-foreground">{t('nobody')}</p>}
                  {u.people.map((p) => (
                    <div key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span>{p.name} ({p.code})</span>
                      {view.names && (
                        <Button type="button" variant="outline" className="min-w-28 gap-2" disabled={busy} onClick={() => ask({ kind: 'coordinator', op: 'remove', unit: u.id, code: p.code, seen })}>
                          <UserMinus className="size-4" aria-hidden />{t('remove')}
                        </Button>
                      )}
                    </div>
                  ))}
                  {view.names && <AddPerson busy={busy} onAdd={(code) => ask({ kind: 'coordinator', op: 'add', unit: u.id, code, seen })} />}
                </fieldset>
              );
            })}
          </div>
        </SectionCard>
      )}
      {view.roles && (
        <SectionCard title={t('roles')}>
          <div className="space-y-4 text-sm">
            {(['coord', 'owner'] as const).map((role) => {
              const held = view.roles!.filter((r) => r.role === role);
              return (
                <fieldset key={`${role}:${held.map((r) => r.code).join()}`} className="space-y-2">
                  <legend className="font-medium">{t(role)}</legend>
                  {held.length === 0 && <p className="text-muted-foreground">{t('nobody')}</p>}
                  {held.map((p) => (
                    <div key={p.code} className="flex flex-wrap items-center justify-between gap-2">
                      <span>{p.name} ({p.code})</span>
                      <Button type="button" variant="outline" className="min-w-28 gap-2" disabled={busy} onClick={() => ask({ kind: 'role', op: 'remove', role, code: p.code })}>
                        <UserMinus className="size-4" aria-hidden />{t('remove')}
                      </Button>
                    </div>
                  ))}
                  <AddPerson busy={busy} onAdd={(code) => ask({ kind: 'role', op: 'add', role, code })} />
                </fieldset>
              );
            })}
          </div>
        </SectionCard>
      )}
      {asking && <ConfirmDialog title={t('confirm')} description={asking.what} confirmLabel={t('confirmYes')} onConfirm={run} onCancel={() => setAsking(null)} />}
    </div>
  );
}

function DateRow({ fy, unit, which, was, busy, ask }: { fy: number; unit: string; which: 'open' | 'close'; was: string; busy: boolean; ask: Ask }) {
  const t = useTranslations('csfSetup');
  const [day, setDay] = useState(was);
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <label className="space-y-1">
        <span className="block">{t(which === 'open' ? 'openDate' : 'closeDate')}</span>
        <Input type="date" value={day} disabled={busy} onChange={(e) => setDay(e.target.value)} />
      </label>
      <Button type="button" className="min-w-28 gap-2" disabled={busy || day === was} onClick={() => ask({ kind: 'date', fy, unit, which, day, seen: was })}>
        <Save className="size-4" aria-hidden />{t('save')}
      </Button>
    </div>
  );
}

function AddPerson({ busy, onAdd }: { busy: boolean; onAdd: (code: string) => void }) {
  const t = useTranslations('csfSetup');
  const [code, setCode] = useState('');
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <label className="space-y-1">
        <span className="block">{t('employeeId')}</span>
        <Input value={code} maxLength={40} disabled={busy} onChange={(e) => setCode(e.target.value)} />
      </label>
      <Button type="button" className="min-w-28 gap-2" disabled={busy || !code.trim()} onClick={() => onAdd(code.trim())}>
        <UserPlus className="size-4" aria-hidden />{t('add')}
      </Button>
    </div>
  );
}
