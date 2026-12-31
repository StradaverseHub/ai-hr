'use client';
/** One person's Grade H HODs: picked, never typed, and confirmed by name before they are saved. */
import { useTranslations } from 'next-intl';
import { useActionState, useState } from 'react';
import { Card } from '@/components/ui';
import type { ComboboxOption } from '@/components/ui/combobox';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { GradehRow } from '@/packs/performance/onehr/gradeh-people-model';
import { setHodsAction, type HodsState } from '../actions';
import { HodFields } from '../hod-fields';

export function GradehHods({ cycleId, row, options }: { cycleId: string; row: GradehRow; options: ComboboxOption[] }) {
  const t = useTranslations('gradehHods');
  const [state, action, pending] = useActionState<HodsState, FormData>(setHodsAction, {});
  const [picks, setPicks] = useState({ hod: '', second: '', split: '', clear: false });
  const label = (id: string) => options.find((o) => o.value === id)?.label;
  const first = label(picks.hod) ?? row.hod ?? '-', second = label(picks.second) ?? row.hod2;
  const split = Number(picks.split) || row.split || 50;
  const who = `${row.name} (${row.employeeNo})`;
  const changed = picks.hod || picks.second || picks.split || picks.clear;
  const says = picks.clear ? `${t('confirmOne', { first, who })} ${t('confirmClear', { who })}`
    : second && (picks.second || row.hod2Id) ? t('confirmTwo', { first, second, who, split, rest: 100 - split })
      : t('confirmOne', { first, who });
  return (
    <Card className="space-y-3 p-5">
      <h2 className="text-base font-semibold">{t('title')}</h2>
      <form action={action} className="space-y-3">
        <input type="hidden" name="cycleId" value={cycleId} />
        <input type="hidden" name="employmentId" value={row.employmentId} />
        <input type="hidden" name="seen" value={JSON.stringify({ hod: row.seenHod, hod2: row.hod2Id, split: row.split })} />
        <HodFields value={picks} onChange={setPicks} options={options.filter((o) => o.value !== row.employmentId)}
          hasSecond={!!row.hod2Id} clearLabel={row.hod2Id ? t('clear') : null} />
        {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
        {state.message && <p role="status" className="text-sm">{state.message}</p>}
        <div className="flex justify-end">
          <ConfirmSubmit variant="default" size="sm" disableWhilePending disabled={pending || !changed}
            title={t('confirmTitle')} confirmLabel={t('save')} description={says}>
            {t('save')}
          </ConfirmSubmit>
        </div>
      </form>
    </Card>
  );
}
