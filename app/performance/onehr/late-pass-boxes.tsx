'use client';
/** The two boxes on one person: a late pass and a reopen, each confirmed by a box naming who and what. */
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card, Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { LateScreen } from '@/packs/performance/onehr/late-pass-screen';
import { giveLatePassAction, reopenAction } from './late-pass-actions';

type Props = { cycleId: string; person: { id: string; name: string }; lateParts: LateScreen['lateParts']; reopenParts: LateScreen['reopenParts'] };

export function LatePassBoxes({ cycleId, person, lateParts, reopenParts }: Props) {
  const t = useTranslations('onehr.latePass');
  const [ticked, setTicked] = useState<string[]>([]);
  const [until, setUntil] = useState('');
  const [why, setWhy] = useState('');
  const [part, setPart] = useState<string>(reopenParts[0]?.key ?? '');
  const [reopenWhy, setReopenWhy] = useState('');
  const hidden = <><input type="hidden" name="cycleId" value={cycleId} /><input type="hidden" name="personId" value={person.id} /></>;
  const parts = lateParts.filter((p) => ticked.includes(p.key)).map((p) => p.name).join(', ');
  return (
    <div className="grid items-stretch gap-6 lg:grid-cols-2">
      {!!lateParts.length && (
        <Card className="p-5">
          <form action={giveLatePassAction} className="space-y-4">
            {hidden}
            <h2 className="font-semibold">{t('giveTitle')}</h2>
            <fieldset className="grid gap-2 sm:grid-cols-2">
              {lateParts.map((p) => (
                <label key={p.key} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="part" value={p.key} checked={ticked.includes(p.key)}
                    onChange={(e) => setTicked(e.target.checked ? [...ticked, p.key] : ticked.filter((k) => k !== p.key))} />
                  {p.name}
                </label>
              ))}
            </fieldset>
            <Field label={t('until')}><input className={inputCls} type="datetime-local" name="until" value={until} onChange={(e) => setUntil(e.target.value)} required /></Field>
            <Field label={t('managerUntil')}><input className={inputCls} type="datetime-local" name="managerUntil" /></Field>
            <Field label={t('reason')}><input className={inputCls} name="reason" maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} required /></Field>
            <div className="flex justify-end">
              <ConfirmSubmit variant="default" disabled={!ticked.length || !until || !why.trim()} confirmLabel={t('give')}
                title={t('giveConfirm', { name: person.name, parts, until: until.replace('T', ' ') })}>{t('give')}</ConfirmSubmit>
            </div>
          </form>
        </Card>
      )}
      {!!reopenParts.length && (
        <Card className="p-5">
          <form action={reopenAction} className="space-y-4">
            {hidden}
            <h2 className="font-semibold">{t('reopenTitle')}</h2>
            <Field label={t('part')}>
              <select className={inputCls} name="part" value={part} onChange={(e) => setPart(e.target.value)}>
                {reopenParts.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
              </select>
            </Field>
            <Field label={t('days')}><input className={inputCls} type="number" name="days" min={1} max={14} /></Field>
            <Field label={t('reason')}><input className={inputCls} name="reason" maxLength={500} value={reopenWhy} onChange={(e) => setReopenWhy(e.target.value)} required /></Field>
            <div className="flex justify-end">
              <ConfirmSubmit disabled={!reopenWhy.trim()} confirmLabel={t('reopen')}
                title={t('reopenConfirm', { name: person.name, part: reopenParts.find((p) => p.key === part)?.name ?? '' })}>{t('reopen')}</ConfirmSubmit>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
