'use client';
/** A line manager's direct reports with ticks and one box, confirmed by a box naming how many people and which parts. */
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card, Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { TeamPart, TeamPlan } from '@/packs/performance/onehr/late-pass-service';
import { teamOpenAgainAction } from './late-pass-actions';

export function LatePassTeam({ cycleId, plan, parts }: { cycleId: string; plan: TeamPlan; parts: { key: TeamPart; name: string }[] }) {
  const t = useTranslations('onehr.latePass');
  const [people, setPeople] = useState<string[]>([]);
  const [ticked, setTicked] = useState<string[]>([]);
  const [why, setWhy] = useState('');
  const flip = (list: string[], key: string, on: boolean) => on ? [...list, key] : list.filter((k) => k !== key);
  const names = parts.filter((p) => ticked.includes(p.key)).map((p) => p.name).join(', ');
  return (
    <Card className="p-5">
      <form action={teamOpenAgainAction} className="space-y-4">
        <input type="hidden" name="cycleId" value={cycleId} />
        <input type="hidden" name="managerId" value={plan.manager.id} />
        <h2 className="font-semibold">{t('teamTitle', { name: plan.manager.name })}</h2>
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-left text-sm">
            <thead><tr>
              <th className="whitespace-nowrap p-3">{t('person')}</th>
              {parts.map((p) => <th key={p.key} className="whitespace-nowrap p-3">{p.name}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-border">
              {plan.people.map((m) => (
                <tr key={m.id}>
                  <td className="p-3">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" name="person" value={m.id} disabled={m.released || !m.takingPart} checked={people.includes(m.id)}
                        onChange={(e) => setPeople(flip(people, m.id, e.target.checked))} />
                      {m.name} ({m.employeeNo})
                    </label>
                  </td>
                  {parts.map((p) => (
                    <td key={p.key} className="whitespace-nowrap p-3">{t(m.released ? 'released' : !m.takingPart ? 'notTakingPart' : `state_${m.parts[p.key]}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <fieldset className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {parts.map((p) => (
            <label key={p.key} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="part" value={p.key} checked={ticked.includes(p.key)}
                onChange={(e) => setTicked(flip(ticked, p.key, e.target.checked))} />
              {p.name}
            </label>
          ))}
        </fieldset>
        <Field label={t('days')}><input className={inputCls} type="number" name="days" min={1} max={14} defaultValue={2} /></Field>
        <Field label={t('reason')}><input className={inputCls} name="reason" maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} required /></Field>
        <div className="flex justify-end">
          <ConfirmSubmit variant="default" disabled={!people.length || !ticked.length || !why.trim()} confirmLabel={t('openButton')}
            title={t('teamConfirm', { count: people.length, parts: names })}>{t('openButton')}</ConfirmSubmit>
        </div>
      </form>
    </Card>
  );
}
