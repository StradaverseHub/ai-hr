import type { ReactNode } from 'react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { publicErrorMessage } from '@/lib/public-error';
import { scopedSession } from '@/lib/scope';
import { checkGroupLabels, closeRefusal, cycleReady, NOT_CHECKED, type CheckGroup } from '@/packs/performance/onehr/cycle-readiness-model';
import { getCycleReadiness } from '@/packs/performance/onehr/cycle-readiness-service';
import { isCycleSuper } from '@/packs/performance/onehr/cycle-start-model';
import { closeAction } from '../actions';
import { ReadinessPeople } from './cycle-readiness-people';

/** The ready list on the cycle's admin page, and the close button that reads the same blockers as the server. */
export async function CycleReadiness({ cycleId, name, closable, fields }: { cycleId: string; name: string; closable: boolean; fields: ReactNode }) {
  const t = await getTranslations('onehr.cycleReadiness');
  const { s } = await scopedSession();
  let view: Awaited<ReturnType<typeof getCycleReadiness>>;
  try {
    view = await getCycleReadiness(s, cycleId);
  } catch (e) {
    return <p role="alert" className="text-sm text-destructive">{publicErrorMessage(e)}</p>;
  }
  const { checks, blockers, names } = view;
  const refusal = closeRefusal(blockers.blocking);
  const people = (label: string, ids: string[], count: number) =>
    ids.length ? <ReadinessPeople label={t('people', { count })} title={label} names={ids.map((id) => names[id] ?? id)} /> : null;
  const groups = Object.keys(checkGroupLabels) as CheckGroup[];

  return (
    <div className="space-y-4">
      <h3 className="font-semibold">
        {t('title')} · {cycleReady(checks) ? t('ready') : t('notReady')}
      </h3>
      {groups.map((group) => {
        const rows = checks.filter((c) => c.group === group);
        return rows.length ? (
          <div key={group}>
            <h4 className="text-sm font-medium">{checkGroupLabels[group]}</h4>
            <ul className="divide-y">
              {rows.map((c) => (
                <li key={c.key} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <span className="min-w-0 flex-1" title={c.why}>
                    {c.href ? <Link className="text-primary" href={c.href}>{c.label}</Link> : c.label}
                  </span>
                  <span className="text-sm text-muted-foreground">{c.detail}</span>
                  <span className="text-sm">{t(`state_${c.state}`)}</span>
                  {people(c.label, c.people, c.people.length)}
                </li>
              ))}
            </ul>
          </div>
        ) : null;
      })}
      {([['blockers', blockers.blocking], ['notes', blockers.info]] as const).map(([heading, rows]) =>
        rows.length ? (
          <div key={heading}>
            <h4 className="text-sm font-medium">{t(heading)}</h4>
            <ul className="divide-y">
              {rows.map((b) => (
                <li key={b.kind} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <span className="min-w-0 flex-1">{b.label}</span>
                  <span className="text-sm text-muted-foreground">{b.count === null ? NOT_CHECKED : `${b.count} ${b.unit}`}</span>
                  {people(b.label, b.people, b.people.length)}
                  {b.href ? <Link className="text-sm text-primary" href={b.href}>{b.linkLabel}</Link> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
      {closable && isCycleSuper(s) ? (
        <form action={closeAction} className="flex flex-wrap items-center justify-end gap-3">
          {fields}
          {refusal ? <p className="min-w-0 flex-1 text-sm text-destructive">{refusal}</p> : null}
          <ConfirmSubmit title={t('confirmTitle', { name })} description={t('confirmBody')} confirmLabel={t('close')} variant="secondary" disabled={!!refusal}>
            {t('close')}
          </ConfirmSubmit>
        </form>
      ) : null}
    </div>
  );
}
