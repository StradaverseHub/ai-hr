'use client';
/** A count that opens its list in the shared panel. */
import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ListPanel } from '@/components/list-panel';
import { coreSearchFields, type PeopleSearchField } from '@/lib/people-search';
import type { AdminListArgs } from '@/packs/performance/onehr/admin-lists';
import { loadAdminList } from './actions';

const fields: readonly PeopleSearchField[] = [...coreSearchFields, 'unit', 'dept'];

export function AdminListButton({ listKey, args = {}, label, className, children }: {
  listKey: string; args?: AdminListArgs; label: string; className?: string; children: ReactNode;
}) {
  const t = useTranslations('onehr.adminLists');
  const ts = useTranslations('onehr.peopleSearch');
  const [result, setResult] = useState<Awaited<ReturnType<typeof loadAdminList>> | 'loading' | null>(null);
  const open = async () => { setResult('loading'); setResult(await loadAdminList(listKey, args)); };

  const list = result && result !== 'loading' && 'list' in result ? result.list : null;
  const ok = list?.status === 'ok' ? list : null;
  const status = result === 'loading' ? t('loading') : result && 'error' in result ? result.error
    : !list ? t('notFound') : list.status === 'unavailable' ? t('unavailable') : undefined;
  const plain = ok ? t(`title.${ok.key}`, { subject: ok.subject }) : label;
  const intro = !ok ? undefined : ok.key === 'bu-people'
    ? ok.ceos.length ? t('buCeo', { names: ok.ceos.join(', ') }) : t('vacant')
    : t(`sub.${ok.key}`, { subject: ok.subject });

  return <>
    <button type="button" className={className} onClick={open}>{children}</button>
    {result && <ListPanel
      title={ok?.narrowed ? t('titleNarrowed', { title: plain }) : plain}
      intro={intro} status={status} total={ok?.total} fields={fields}
      rows={(ok?.rows ?? []).map((r) => ({
        id: r.id, name: r.name, code: r.code, unit: r.unit, dept: r.dept, title: r.title, grade: r.grade, email: r.email,
        note: r.note ? r.note.kind === 'words' ? r.note.text : r.note.kind === 'seats' ? t('note.seats', { done: r.note.done, total: r.note.total }) : t(`note.${r.note.kind}`) : null,
      }))}
      searchLabel={ts('searchList')} emptyText={ok ? t(`empty.${ok.key}`, { subject: ok.subject }) : ''}
      noMatchText={ts('noMatch')} onClose={() => setResult(null)} />}
  </>;
}
