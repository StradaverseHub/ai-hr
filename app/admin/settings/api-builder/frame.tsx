import Link from 'next/link';
import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { ErrorBanner, PageHeader } from '@/components/ui';
import { secretBoxReady } from '@/lib/outbound/secret-box';
import { cn } from '@/lib/utils';

export type ApiBuilderTab = 'actions' | 'connections' | 'runs';
const TABS: { id: ApiBuilderTab; href: string }[] = [
  { id: 'actions', href: '/admin/settings/api-builder' },
  { id: 'connections', href: '/admin/settings/api-builder/connections' },
  { id: 'runs', href: '/admin/settings/api-builder/runs' },
];

/**
 * Board 4972accf — what every API Builder page shows above its content: the title, the three tabs (API actions,
 * Connections, Run history), the notice when secret storage is off on this installation, and a refusal returned by a
 * save (?error=). Server component; the tabs are plain links.
 */
export async function ApiBuilderFrame({ tab, title, description, back, actions, error, children }: {
  tab: ApiBuilderTab; title?: string; description?: string; back?: { href: string; label: string }; actions?: ReactNode; error?: string; children: ReactNode;
}) {
  const t = await getTranslations('apiBuilder');
  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <PageHeader title={title ?? t('title')} description={description ?? t('description')} back={back} actions={actions} />
      <nav aria-label={t('tabs.label')} className="max-w-full overflow-x-auto">
        <ul className="inline-flex w-max gap-0.5 rounded-[9px] border border-border bg-secondary p-[3px]">
          {TABS.map(item => (
            <li key={item.id}>
              <Link href={item.href} aria-current={item.id === tab ? 'page' : undefined}
                className={cn('inline-flex min-h-9 items-center whitespace-nowrap rounded-md px-4 py-1.5 text-sm pointer-coarse:min-h-11',
                  item.id === tab ? 'bg-background font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                {t(`tabs.${item.id}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {!secretBoxReady() && <p role="status" className="rounded-md border border-amber-500/40 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">{t('secretStorageOff')}</p>}
      <ErrorBanner message={error} />
      {children}
    </div>
  );
}

export function formatWhen(locale: string, value: Date | null | undefined): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' }).format(value);
}
