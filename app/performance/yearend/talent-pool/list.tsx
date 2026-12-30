'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { inputCls } from '@/components/ui';
import { NoSearchResults } from '@/components/ui/no-search-results';
import {
  NO_FILTERS, TALENT_POOL_FILTERS_FROM, TALENT_POOL_STATUSES, TALENT_POOL_STATUS_WORD, talentPoolChoices, talentPoolCount, talentPoolRows,
  type TalentPoolFilters, type TalentPoolList,
} from '@/packs/performance/onehr/talent-pool-model';

const ANY = { unit: 'anyUnit', department: 'anyDepartment', grade: 'anyGrade' } as const;

export function TalentPoolTable({ pool }: { pool: TalentPoolList }) {
  const t = useTranslations('onehr.talentPool');
  const [f, setF] = useState<TalentPoolFilters>(NO_FILTERS);
  const { people, noPlan } = pool;
  const rows = useMemo(() => talentPoolRows(people, f, noPlan ?? []), [people, noPlan, f]);
  if (pool.year === null || !people.length) {
    return <div className="rounded-md border border-border p-5 text-sm">
      <p className="font-medium">{pool.year === null ? t('noResults') : t('none')}</p>
      <p className="mt-1 text-muted-foreground">{pool.year === null ? t('noResultsHint') : t('noneHint', { year: String(pool.year) })}</p>
    </div>;
  }
  const units = talentPoolChoices(people, 'unit');
  const selects = ([['unit', units], ['department', talentPoolChoices(people, 'department')], ['grade', talentPoolChoices(people, 'grade')]] as const)
    .filter(([key, values]) => key !== 'unit' || values.length > 1);
  const th = 'px-3 py-2 text-left font-medium', td = 'px-3 py-2 align-top';
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-xs ${on ? 'border-primary bg-primary/10 text-primary' : 'border-border'}`;
  return <div className="space-y-4">
    {people.length >= TALENT_POOL_FILTERS_FROM && <>
      <div role="group" aria-label={t('status')} className="flex flex-wrap items-center gap-2">
        {(['', ...TALENT_POOL_STATUSES] as const).map((s) => <button key={s || 'all'} type="button" aria-pressed={!f.noPlan && f.status === s} onClick={() => setF({ ...f, status: s, noPlan: false })} className={chip(!f.noPlan && f.status === s)}>
          {s ? t(TALENT_POOL_STATUS_WORD[s]) : t('all')} <b>{talentPoolCount(people, s)}</b></button>)}
        {!!noPlan?.length && <button type="button" aria-pressed={f.noPlan} title={t('noPlanHint')} onClick={() => setF({ ...NO_FILTERS, noPlan: !f.noPlan })} className={chip(f.noPlan)}>{t('noPlan')} <b>{noPlan.length}</b></button>}
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <input type="search" aria-label={t('search')} placeholder={t('search')} value={f.words} onChange={(e) => setF({ ...f, words: e.target.value })} className={`${inputCls} max-w-xs`} />
        {selects.map(([key, values]) => <select key={key} aria-label={t(key)} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} className={`${inputCls} !w-auto`}>
          <option value="">{t(ANY[key])}</option>
          {values.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>)}
      </div>
    </>}
    {rows.length === 0 ? <NoSearchResults message={t('noMatch')} /> : <div className="max-h-[32rem] overflow-auto border-y border-border">
      <table className="w-full min-w-[48rem] table-fixed text-sm">
        <thead className="sticky top-0 bg-card"><tr>
          <th scope="col" className={`${th} w-1/4`}>{t('name')}</th>
          {pool.byUnit && <th scope="col" className={th}>{t('unit')}</th>}
          <th scope="col" className={th}>{t('department')}</th>
          <th scope="col" className={`${th} w-20`}>{t('grade')}</th>
          <th scope="col" className={`${th} w-32`}>{t('performance')}</th>
          <th scope="col" className={`${th} w-32`}>{t('potential')}</th>
          <th scope="col" className={`${th} w-32`}>{t('status')}</th>
        </tr></thead>
        <tbody>{rows.map((p) => <tr key={p.id} className="border-t border-border hover:bg-muted/20">
          <td className={td}><Link href={`/performance/yearend/talent-pool/${p.id}`} prefetch={false} className="font-medium hover:text-primary">{p.name}</Link>{p.title && <span className="block text-xs text-muted-foreground">{p.title}</span>}</td>
          {pool.byUnit && <td className={td}>{p.unit}</td>}
          <td className={td}>{p.department}</td>
          <td className={td}>{p.grade}</td>
          <td className={td}>{p.performance ?? <span className="text-muted-foreground">{t('notReleased')}</span>}</td>
          <td className={td}>{p.potential ?? <span className="text-muted-foreground">{t('notReleased')}</span>}</td>
          <td className={td}>{t(TALENT_POOL_STATUS_WORD[p.status])}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </div>;
}
