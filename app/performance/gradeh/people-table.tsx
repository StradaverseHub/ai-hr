'use client';
/** The people list. With the Grade H people tick, rows are ticked and given the same HODs together. */
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useActionState, useState } from 'react';
import { tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import type { ComboboxOption } from '@/components/ui/combobox';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { hodWords, routeWords, type GradehRow } from '@/packs/performance/onehr/gradeh-people-model';
import { setHodsBulkAction, type HodsState } from './actions';
import { HodFields } from './hod-fields';

const COLUMNS = ['Employee ID', 'Name', 'Company', 'Department', 'Route', 'Appraiser', 'HOD'];

export function GradehPeopleTable({ cycleId, rows, options, canSet }: {
  cycleId: string; rows: GradehRow[]; options: ComboboxOption[]; canSet: boolean;
}) {
  const t = useTranslations('gradehHods');
  const [state, action, pending] = useActionState<HodsState, FormData>(setHodsBulkAction, {});
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [picks, setPicks] = useState({ hod: '', second: '', split: '', clear: false });
  // Someone rated on paper has no HOD to set.
  const settable = rows.filter((r) => r.route);
  const chosen = settable.filter((r) => ticked.has(r.employmentId));
  const toggle = (id: string) => setTicked((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
  const label = (id: string) => options.find((o) => o.value === id)?.label ?? '-';
  const names = chosen.slice(0, 8).map((r) => r.name).join(', ') + (chosen.length > 8 ? `, ${t('more', { count: chosen.length - 8 })}` : '');
  const who = t('confirmMany', { count: chosen.length, names });
  const first = label(picks.hod), split = Number(picks.split) || 50;
  const says = (picks.second ? t('confirmTwo', { first, second: label(picks.second), who, split, rest: 100 - split })
    : t('confirmOne', { first, who })) + (picks.clear ? ` ${t('confirmClear', { who })}` : '');
  return (
    <div className="space-y-4">
      <div className={tableWrapCls}>
        <table className="w-full text-sm">
          <thead className={theadCls}>
            <tr>
              {canSet && (
                <th className={thCls}>
                  <input type="checkbox" aria-label={t('tickAll')} checked={settable.length > 0 && chosen.length === settable.length}
                    onChange={(e) => setTicked(new Set(e.target.checked ? settable.map((r) => r.employmentId) : []))} />
                </th>
              )}
              {COLUMNS.map((c) => <th key={c} className={thCls}>{c}</th>)}
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {rows.map((r) => (
              <tr key={r.employmentId}>
                {canSet && (
                  <td className="px-3 py-2">
                    {r.route && <input type="checkbox" aria-label={t('tick', { name: r.name })} checked={ticked.has(r.employmentId)} onChange={() => toggle(r.employmentId)} />}
                  </td>
                )}
                <td className="px-3 py-2">{r.employeeNo}</td>
                <td className="px-3 py-2"><Link href={`/performance/gradeh/${r.employmentId}`} className="text-primary">{r.name}</Link></td>
                <td className="px-3 py-2">{r.company}</td>
                <td className="px-3 py-2">{r.department}</td>
                <td className="px-3 py-2">{routeWords(r.route)}</td>
                <td className="px-3 py-2">{r.appraiser}</td>
                <td className="px-3 py-2">{hodWords(r)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={COLUMNS.length + (canSet ? 1 : 0)} className="px-3 py-4 text-muted-foreground">Nobody to show.</td></tr>}
          </tbody>
        </table>
      </div>
      {state.message && <p role="status" className="text-sm">{state.message}</p>}
      {canSet && settable.length > 0 && (
        <form action={action} className="space-y-3">
          <input type="hidden" name="cycleId" value={cycleId} />
          <input type="hidden" name="people" value={JSON.stringify(chosen.map((r) => ({ employmentId: r.employmentId, seen: { hod: r.seenHod, hod2: r.hod2Id, split: r.split } })))} />
          <HodFields value={picks} onChange={setPicks} options={options} hasSecond={false} clearLabel={t('clearAll')} />
          {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
          <div className="flex justify-end">
            <ConfirmSubmit variant="default" size="sm" disableWhilePending disabled={pending || !picks.hod || !chosen.length}
              title={t('confirmTitle')} confirmLabel={t('save')} description={says}>
              {t('bulk', { count: chosen.length })}
            </ConfirmSubmit>
          </div>
        </form>
      )}
    </div>
  );
}
