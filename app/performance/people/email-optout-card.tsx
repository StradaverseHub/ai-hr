'use client';
/** Stops the reminder or leader progress email for one person, or turns them back on. The super admin's. */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { BellOff, BellRing } from 'lucide-react';
import { Button, Card, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { Drawer } from '@/components/ui/drawer';
import type { OptOut } from '@/packs/performance/service';
import { restartEmails, stopEmails } from './actions';

const KINDS = ['reminder', 'leader_progress'] as const;
type Kind = (typeof KINDS)[number];
const button = 'w-32 justify-center gap-1.5';

export function EmailOptOutCard({ employmentId, person, left, rows, today }: {
  employmentId: string; person: string; left: boolean; rows: OptOut[]; today: string;
}) {
  const t = useTranslations('onehr.personPage.optOut');
  const format = useFormatter();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<'stop' | 'restart' | null>(null);
  const [kinds, setKinds] = useState<Kind[]>([]);
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, start] = useTransition();

  const day = (iso: string) => format.dateTime(new Date(`${iso}T00:00:00+08:00`), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' });
  const time = (iso: string) => format.dateTime(new Date(iso), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kuala_Lumpur' });
  const names = (list: readonly Kind[]) => format.list(list.map((k) => t(`kind.${k}`)));
  const fresh = () => { setError(''); setReason(''); };
  const show = () => { fresh(); setKinds(rows.map((r) => r.kind)); setUntil(rows[0]?.until ?? ''); setOpen(true); };

  const send = () => {
    const what = confirm;
    setConfirm(null);
    start(async () => {
      const expected = rows.map((r) => r.id);
      const r = what === 'stop' ? await stopEmails({ employmentId, expected, kinds, until, reason })
        : await restartEmails({ employmentId, expected, reason });
      if ('error' in r) { setError(r.error); router.refresh(); return; }
      setOpen(false);
      router.refresh();
    });
  };

  return <Card>
    <h2 className="border-b border-border px-4 py-3 text-sm font-medium">{t('title')}</h2>
    <div className="space-y-3 p-4">
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('none')}</p> : rows.map((r) => <div key={r.id} className="text-sm [overflow-wrap:anywhere]">
        <p>{r.until ? t('stoppedUntil', { email: t(`kind.${r.kind}`), date: day(r.until) }) : t('stopped', { email: t(`kind.${r.kind}`) })}</p>
        <p className="mt-1 text-muted-foreground">{r.reason}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t('by', { name: r.by ?? t('superAdmin'), time: time(r.at) })}</p>
      </div>)}
      {error && !open && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {rows.length > 0 && <Button type="button" variant="outline" size="sm" className={button} disabled={busy}
          onClick={() => { fresh(); setConfirm('restart'); }}><BellRing aria-hidden className="size-4" />{t('restart')}</Button>}
        {!left && <Button type="button" size="sm" className={button} disabled={busy} onClick={show}>
          <BellOff aria-hidden className="size-4" />{t('stop')}</Button>}
      </div>
    </div>
    <Drawer open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }} title={t('formTitle', { person })}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setError(''); setConfirm('stop'); }}>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('which')}</legend>
          {KINDS.map((k) => <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={kinds.includes(k)} onChange={(e) => setKinds(e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k))} />
            {t(`kind.${k}`)}
          </label>)}
        </fieldset>
        <label className="block text-sm">{t('until')}
          <input type="date" value={until} min={today} onChange={(e) => setUntil(e.target.value)} className={inputCls} /></label>
        <label className="block text-sm">{t('reason')}
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required rows={3} className={inputCls} /></label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end">
          <Button type="submit" size="sm" className={button} disabled={busy || !kinds.length || !reason.trim()}>
            <BellOff aria-hidden className="size-4" />{t('stop')}</Button>
        </div>
      </form>
    </Drawer>
    {confirm && <ConfirmDialog variant="default" title={t(confirm === 'stop' ? 'confirmStopTitle' : 'confirmRestartTitle')}
      description={confirm === 'restart' ? t('confirmRestart', { person, emails: names(rows.map((r) => r.kind)) })
        : until ? t('confirmStopUntil', { person, emails: names(kinds), date: day(until) }) : t('confirmStop', { person, emails: names(kinds) })}
      confirmLabel={t(confirm)} onConfirm={send} onCancel={() => setConfirm(null)}>
      {confirm === 'restart' && <label className="block text-sm">{t('restartReason')}
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} className={inputCls} /></label>}
    </ConfirmDialog>}
  </Card>;
}
