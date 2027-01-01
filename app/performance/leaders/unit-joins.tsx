'use client';
/** Units calibrated together for one cycle: tick the units, pick whose BU CEO calibrates and whose PAT curve counts. */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Card, Field, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { joinUnitsAction, separateUnitsAction } from './actions';
import type { ActionResult, UnitJoinCycle } from './model';

type Ask = { text: string; label: string; run: () => Promise<ActionResult<unknown>> };

export function UnitJoins({ cycles }: { cycles: UnitJoinCycle[] }) {
  const t = useTranslations('onehr.leaders');
  const router = useRouter();
  const [busy, start] = useTransition();
  const [ask, setAsk] = useState<Ask | null>(null);
  const [error, setError] = useState('');
  const [cycleId, setCycle] = useState('');
  const [group, setGroup] = useState('');
  const [ticked, setTicked] = useState<string[]>([]);
  const [lead, setLead] = useState('');
  const [curve, setCurve] = useState('');
  const cycle = cycles.find((c) => c.id === cycleId) ?? cycles[0];
  if (!cycle) return null;
  const groups = [...new Map(cycle.units.map((u) => [u.businessGroupId, u.businessGroup]))];
  const groupId = groups.some(([id]) => id === group) ? group : groups[0]?.[0] ?? '';
  const units = cycle.units.filter((u) => u.businessGroupId === groupId);
  const picked = units.filter((u) => ticked.includes(u.id));
  const nameOf = (id: string) => picked.find((u) => u.id === id)?.name ?? '';
  const clear = () => { setTicked([]); setLead(''); setCurve(''); };
  const run = (a: Ask) => {
    setAsk(null);
    start(async () => {
      setError('');
      const r = await a.run();
      if ('error' in r) { setError(r.error); return; }
      clear();
      router.refresh();
    });
  };
  const choose = (label: string, value: string, set: (v: string) => void) => (
    <Field label={label}>
      <select value={value} onChange={(e) => set(e.target.value)} className={inputCls}>
        <option value="" />
        {picked.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
      </select>
    </Field>
  );

  return (
    <Card className="space-y-3">
      <h3 className="font-medium">{t('joins.title')}</h3>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Field label={t('joins.cycle')}>
        <select value={cycle.id} onChange={(e) => { setCycle(e.target.value); clear(); }} className={inputCls}>
          {cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <ul className="space-y-1">
        {cycle.joins.map((j) => (
          <li key={j.leadId} className="flex items-center justify-between gap-3 text-sm">
            <span>{t('joins.row', { units: j.units.join(' + '), lead: j.lead, curve: j.curve })}</span>
            <Button type="button" size="sm" variant="outline" disabled={busy || j.made} onClick={() => setAsk({ text: t('joins.confirmSeparate', { units: j.units.join(', '), cycle: cycle.name }), label: t('joins.separate'), run: () => separateUnitsAction(cycle.id, j.leadId) })}>{t('joins.separate')}</Button>
          </li>
        ))}
      </ul>
      <Field label={t('joins.group')}>
        <select value={groupId} onChange={(e) => { setGroup(e.target.value); clear(); }} className={inputCls}>
          {groups.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Field>
      <div className="max-h-48 space-y-1 overflow-y-auto">
        {units.map((u) => (
          <label key={u.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={u.joined || !!u.blocked} checked={ticked.includes(u.id)}
              onChange={(e) => { setTicked(e.target.checked ? [...ticked, u.id] : ticked.filter((id) => id !== u.id)); setLead(''); setCurve(''); }} />
            <span>{u.name}</span>
            {u.blocked && <span className="text-muted-foreground">{u.blocked}</span>}
          </label>
        ))}
      </div>
      {choose(t('joins.lead'), lead, setLead)}
      {choose(t('joins.curve'), curve, setCurve)}
      <div className="flex justify-end">
        <Button type="button" disabled={busy || picked.length < 2 || !lead || !curve}
          onClick={() => setAsk({ text: t('joins.confirmJoin', { units: picked.map((u) => u.name).join(', '), cycle: cycle.name, lead: nameOf(lead), curve: nameOf(curve) }), label: t('groups.join'), run: () => joinUnitsAction(cycle.id, picked.map((u) => u.id), lead, curve) })}>{t('groups.join')}</Button>
      </div>
      {ask && <ConfirmDialog title={ask.label} description={ask.text} confirmLabel={ask.label} variant="default" onConfirm={() => run(ask)} onCancel={() => setAsk(null)} />}
    </Card>
  );
}
