'use client';
/** The one box on one person: more time and reopening, confirmed by a box naming who and what. */
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card, Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { LateScreen } from '@/packs/performance/onehr/late-pass-screen';
import { openAgainAction } from './late-pass-actions';

type Props = { cycleId: string; person: { id: string; name: string }; lateParts: LateScreen['lateParts']; reopenParts: LateScreen['reopenParts'] };

export function LatePassBoxes({ cycleId, person, lateParts, reopenParts }: Props) {
  const t = useTranslations('onehr.latePass');
  const [ticked, setTicked] = useState<string[]>([]);
  const [why, setWhy] = useState('');
  const options = [...lateParts, ...reopenParts.filter((r) => !lateParts.some((l) => l.key === r.key))];
  const parts = options.filter((p) => ticked.includes(p.key)).map((p) => p.name).join(', ');
  return (
    <Card className="p-5">
      <form action={openAgainAction} className="space-y-4">
        <input type="hidden" name="cycleId" value={cycleId} />
        <input type="hidden" name="personId" value={person.id} />
        <h2 className="font-semibold">{t('openTitle')}</h2>
        <fieldset className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {options.map((p) => (
            <label key={p.key} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="part" value={p.key} checked={ticked.includes(p.key)}
                onChange={(e) => setTicked(e.target.checked ? [...ticked, p.key] : ticked.filter((k) => k !== p.key))} />
              {p.name}
            </label>
          ))}
        </fieldset>
        <Field label={t('days')}><input className={inputCls} type="number" name="days" min={1} max={14} defaultValue={2} /></Field>
        {!!lateParts.length && <Field label={t('managerUntil')}><input className={inputCls} type="datetime-local" name="managerUntil" /></Field>}
        <Field label={t('reason')}><input className={inputCls} name="reason" maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} required /></Field>
        <div className="flex justify-end">
          <ConfirmSubmit variant="default" disabled={!ticked.length || !why.trim()} confirmLabel={t('openButton')}
            title={t('openConfirm', { name: person.name, parts })}>{t('openButton')}</ConfirmSubmit>
        </div>
      </form>
    </Card>
  );
}
